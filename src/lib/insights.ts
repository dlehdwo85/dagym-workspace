import { db, type Sql } from './db';
import { accessibleUnitIds, atLeast, isAdmin, taskVisibleSql } from './access';
import { forbidden, notFound } from './errors';
import { notify } from './notifications';
import { addDays, seoulMidnight, todaySeoul, weekRangeSeoul } from './time';
import { tenantOf, type SessionUser } from './types';
import { DateTime } from 'luxon';

const TZ = 'Asia/Seoul';
const r1 = (n: number | null) => (n === null || Number.isNaN(n) ? null : Math.round(n * 10) / 10);

/**
 * B-14 현장 비교: 최근 N주 현장(지점·위탁현장)별 기한 준수율·평균 처리 일수·지연·미해결 민원·점검 수행률 + 주별 추이.
 * 현장 관리자 이상, 자기 권한 범위의 현장만.
 */
export async function siteComparison(u: SessionUser, weeks = 4, brand?: string | null) {
  if (!atLeast(u, 'site_manager')) throw forbidden(`현장 비교는 ${(await (await import('./termsServer')).termsOfUser(u)).role.site_manager} 이상이 봅니다`);
  const sql = db();
  const units = await accessibleUnitIds(u, sql);
  const today = todaySeoul();
  const thisMonday = weekRangeSeoul().start;
  const from = addDays(thisMonday, -7 * (weeks - 1));
  const fromTs = seoulMidnight(from);
  const unitFilter = units === null ? sql`true` : sql`o.id = any(${units}::uuid[])`;
  const complaintTag = tenantOf(u) === 'default' ? '회원 민원' : '고객 민원'; // 412차 G-24: QR 민원 신고가 붙이는 태그(다짐은 '회원 민원' 그대로 — lib/forms.formWordsFor)
  const brandFilter = brand ? sql`and o.brand_id = ${brand}` : sql``;
  const sites = await sql<{ id: string; name: string; type: string; brand_id: string | null }[]>`
    select o.id, o.name, o.type, o.brand_id from org_units o where o.active and o.type in ('branch','site') and ${unitFilter} ${brandFilter} order by o.name`;
  if (!sites.length) return { from, to: today, weeks: [] as string[], sites: [] };
  const ids = sites.map((s) => s.id);
  const stats = await sql<any[]>`
    select t.org_unit_id,
      count(*) filter (where t.status = 'done' and t.completed_at >= ${fromTs} and t.due_date is not null)::int as done_with_due,
      count(*) filter (where t.status = 'done' and t.completed_at >= ${fromTs} and t.due_date is not null
        and coalesce(t.review_submitted_on, (t.completed_at at time zone ${TZ})::date) <= t.due_date)::int as done_on_time, -- 12/22: 검토를 거친 업무는 검토 요청한 날로
      count(*) filter (where t.status = 'done' and t.completed_at >= ${fromTs})::int as done,
      avg(extract(epoch from t.completed_at - t.created_at) / 86400) filter (where t.status = 'done' and t.completed_at >= ${fromTs})::float8 as avg_days,
      count(*) filter (where t.status <> 'done')::int as open,
      count(*) filter (where t.status <> 'done' and t.due_date < ${today} and not (t.status = 'review' and t.review_required and t.review_requested_at is not null and (t.review_requested_at at time zone ${TZ})::date <= t.due_date))::int as overdue, -- 12/22: 마감 안에 검토 요청해 기다리는 업무는 지연 아님
      count(*) filter (where t.status <> 'done' and ${complaintTag} = any(t.tags))::int as open_complaints,
      count(*) filter (where t.task_type = 'inspection' and t.due_date between ${from} and ${today})::int as insp_total,
      count(*) filter (where t.task_type = 'inspection' and t.due_date between ${from} and ${today} and t.status = 'done')::int as insp_done
    from tasks t where t.deleted_at is null and t.parent_id is null and t.org_unit_id = any(${ids}::uuid[]) group by t.org_unit_id`;
  const trend = await sql<{ org_unit_id: string; wk: string; done: number; on_time: number; with_due: number }[]>`
    select t.org_unit_id, to_char(date_trunc('week', t.completed_at at time zone ${TZ}), 'YYYY-MM-DD') as wk,
      count(*)::int as done,
      count(*) filter (where t.due_date is not null and coalesce(t.review_submitted_on, (t.completed_at at time zone ${TZ})::date) <= t.due_date)::int as on_time,
      count(*) filter (where t.due_date is not null)::int as with_due
    from tasks t where t.deleted_at is null and t.parent_id is null and t.status = 'done' and t.completed_at >= ${fromTs}
      and t.org_unit_id = any(${ids}::uuid[]) group by 1, 2`;
  const weekList = Array.from({ length: weeks }, (_, i) => addDays(from, i * 7));
  return {
    from, to: today, weeks: weekList,
    sites: sites.map((s) => {
      const st = stats.find((x) => x.org_unit_id === s.id) ?? {};
      return {
        ...s,
        done: st.done ?? 0, open: st.open ?? 0, overdue: st.overdue ?? 0, openComplaints: st.open_complaints ?? 0,
        onTimeRate: st.done_with_due ? Math.round((st.done_on_time / st.done_with_due) * 100) : null,
        avgDays: r1(st.avg_days ?? null),
        inspectionRate: st.insp_total ? Math.round((st.insp_done / st.insp_total) * 100) : null,
        inspection: { done: st.insp_done ?? 0, total: st.insp_total ?? 0 },
        trend: weekList.map((w) => {
          const x = trend.find((r) => r.org_unit_id === s.id && r.wk === w);
          return { week: w, done: x?.done ?? 0, onTimeRate: x?.with_due ? Math.round((x.on_time / x.with_due) * 100) : null };
        }),
      };
    }),
  };
}

/**
 * B-16 업무량: 사람별 그 주의 마감 업무 수·지연·일정 시간 합계·휴가/출장 일수, 과부하 표시.
 * 직원은 자기 것만, 현장 관리자 이상은 권한 범위 조직의 사람. 다른 사람의 개인 일정은 제목 없이 시간만 합산.
 */
export async function workload(u: SessionUser, weekStart?: string) {
  const sql = db();
  const start = weekStart && /^\d{4}-\d{2}-\d{2}$/.test(weekStart) ? weekRangeSeoul(seoulMidnight(weekStart)).start : weekRangeSeoul().start;
  const end = addDays(start, 6);
  const units = await accessibleUnitIds(u, sql);
  const people = !atLeast(u, 'site_manager')
    ? await sql<any[]>`select id, email, name, role, status, title from users where id = ${u.id}`
    : await sql<any[]>`select distinct u.id, u.email, u.name, u.role, u.status, u.title from users u left join memberships m on m.user_id = u.id
        where u.status = 'active' and ${units === null ? sql`true` : sql`m.org_unit_id = any(${units}::uuid[])`} order by u.name`;
  const ids = people.map((p) => p.id);
  const holidays = await (await import('./holidays')).holidaysBetween(tenantOf(u), start, end, sql);
  const tasks = ids.length ? await sql<any[]>`
    select t.assignee_id, count(*) filter (where t.due_date between ${start} and ${end})::int as due_week,
      count(*) filter (where t.due_date < ${todaySeoul()} and not (t.status = 'review' and t.review_required and t.review_requested_at is not null and (t.review_requested_at at time zone 'Asia/Seoul')::date <= t.due_date))::int as overdue, -- 12/22: 검토 기다리는 업무 제외
      count(*) filter (where t.priority in ('urgent','high') and t.due_date between ${start} and ${end})::int as hot
    from tasks t where t.deleted_at is null and t.status <> 'done' and t.assignee_id = any(${ids}::uuid[]) group by t.assignee_id` : [];
  const { dayLoads } = await import('./availability');
  const out = [];
  for (const p of people) {
    // S-7 가용 시간: 근무 시간(하루 8시간) - 회의 - 업무 시간 블록, 공휴일·휴가·출장 반영
    const days = await dayLoads(p.id, start, end, {}, sql);
    const t = tasks.find((x) => x.assignee_id === p.id) ?? { due_week: 0, overdue: 0, hot: 0 };
    const weekdays = days.filter((d) => DateTime.fromISO(d.date).weekday <= 5);
    const awayDays = weekdays.filter((d) => d.away).length;
    const availableDays = weekdays.filter((d) => d.workday).length;
    const meetingMin = days.reduce((a, d) => a + d.meetingMinutes, 0);
    const blockMin = days.reduce((a, d) => a + d.blockMinutes, 0);
    const capacity = days.reduce((a, d) => a + d.capacity, 0);
    const free = days.reduce((a, d) => a + d.freeMinutes, 0);
    const eventHours = r1((meetingMin + blockMin) / 60) ?? 0;
    // 과부하: 마감 업무가 가용 근무일×2 를 넘거나, 회의·업무 블록이 근무 시간의 70% 초과, 또는 지연 3건 이상
    const overloaded = t.due_week > Math.max(2, availableDays * 2) || (capacity > 0 && (meetingMin + blockMin) / capacity > 0.7) || t.overdue >= 3;
    out.push({ id: p.id, name: p.name, title: p.title, dueThisWeek: t.due_week, overdue: t.overdue, hot: t.hot, eventHours,
      meetingHours: r1(meetingMin / 60) ?? 0, blockHours: r1(blockMin / 60) ?? 0, freeHours: r1(free / 60) ?? 0, capacityHours: r1(capacity / 60) ?? 0,
      awayDays, availableDays, overloaded,
      days: days.map((d) => ({ date: d.date, workday: d.workday, away: d.away, holiday: d.holiday, busy: d.meetingMinutes + d.blockMinutes, capacity: d.capacity })) });
  }
  return { weekStart: start, weekEnd: end, holidays, people: out };
}

/**
 * B-15 지난주(월~일) 전사 주간 보고 데이터.
 * 408차 범용화 G-17: 회사별(tenant). 기본 회사(다짐)는 예전 모양·숫자 그대로. 다른 회사는 회사 이름(company)·plain 표시가 붙고
 * '미해결 민원'(다짐의 '회원 민원' 태그 집계) 숫자는 넣지 않는다.
 */
export async function buildWeeklyReport(weekStart: string, tenant = 'default') {
  const sql = db();
  const end = addDays(weekStart, 6);
  const from = seoulMidnight(weekStart), to = seoulMidnight(addDays(end, 1));
  const sites = await sql<any[]>`
    select o.id, o.name, o.type, o.brand_id,
      count(t.id) filter (where t.status = 'done' and t.completed_at >= ${from} and t.completed_at < ${to})::int as done,
      count(t.id) filter (where t.created_at >= ${from} and t.created_at < ${to})::int as created,
      count(t.id) filter (where t.status <> 'done' and t.due_date <= ${end})::int as overdue,
      count(t.id) filter (where t.status = 'review')::int as review,
      count(t.id) filter (where t.status <> 'done' and '회원 민원' = any(t.tags))::int as open_complaints
    from org_units o left join tasks t on t.org_unit_id = o.id and t.deleted_at is null and t.parent_id is null
    where o.active and o.tenant = ${tenant} group by o.id order by done desc, o.name`;
  const issues = await sql<any[]>`
    select t.id, t.title, t.priority, t.due_date, o.name as org_unit_name, u.name as assignee_name
    from tasks t join org_units o on o.id = t.org_unit_id left join users u on u.id = t.assignee_id
    where t.deleted_at is null and o.tenant = ${tenant} and t.status <> 'done' and (t.priority in ('urgent','high') or t.due_date <= ${end})
    order by t.priority = 'urgent' desc, t.due_date nulls last limit 10`;
  const photos = await sql<any[]>`
    select a.id, a.file_name, t.id as task_id, t.title as task_title, o.name as org_unit_name, a.captured_at
    from attachments a join tasks t on t.id = a.task_id join org_units o on o.id = t.org_unit_id
    where a.deleted_at is null and a.upload_status = 'ready' and a.kind = 'file' and a.mime_type like 'image/%'
      and a.created_at >= ${from} and a.created_at < ${to} and t.deleted_at is null and o.tenant = ${tenant}
    order by a.created_at desc limit 8`;
  const tot = sites.reduce((a, s) => ({ done: a.done + s.done, created: a.created + s.created, overdue: a.overdue + s.overdue, review: a.review + s.review, complaints: a.complaints + s.open_complaints }),
    { done: 0, created: 0, overdue: 0, review: 0, complaints: 0 });
  // 202차(#461 ⑤): 영업 진행(회사 전체) — 진행 중·연락일 지남·다음 행동 없음·오래 쉼(14일 넘게 연락 없음)·담당 없음 + 오래 쉼 거래처 10곳
  const sales = await (await import('./sales/leadList')).salesReportBlock(sql, tenant, todaySeoul()).catch(() => null);
  if (tenant === 'default') return { weekStart, weekEnd: end, totals: tot, sites: sites.filter((s) => s.done || s.created || s.overdue || s.review || s.open_complaints), issues, photos, sales };
  const [co] = await sql<{ name: string }[]>`select name from tenants where id = ${tenant}`;
  const { complaints: _c, ...totals } = tot; void _c;
  return { weekStart, weekEnd: end, company: co?.name ?? null, plain: true, totals,
    sites: sites.filter((s) => s.done || s.created || s.overdue || s.review).map(({ open_complaints: _o, ...s }) => { void _o; return s; }), issues, photos, sales };
}
/** 한 회사의 지난주 보고 1건 만들고 그 회사 대표·관리자에게 알림(이미 있으면 건너뜀) */
async function weeklyReportFor(sql: Sql, tenant: string, lastMonday: string) {
  const [exists] = await sql`select 1 from weekly_reports where week_start = ${lastMonday} and tenant = ${tenant}`;
  if (exists) return { skipped: 'exists' as const };
  const data: any = await buildWeeklyReport(lastMonday, tenant);
  const [r] = await sql<{ id: string }[]>`insert into weekly_reports (week_start, tenant, data) values (${lastMonday}, ${tenant}, ${sql.json(data as never)})
    on conflict (tenant, week_start) do nothing returning id`;
  if (!r) return { skipped: 'race' as const };
  const admins = (await sql<{ id: string }[]>`select id from users where role in ('owner','admin') and status = 'active' and tenant = ${tenant}`).map((x) => x.id);
  const base = tenant === 'default';
  await notify(sql, { userIds: admins, type: 'weekly_report', title: `주간 보고 (${lastMonday.slice(5).replace('-', '/')} 주)`,
    body: `완료 ${data.totals.done} · 새 업무 ${data.totals.created} · 지연 ${data.totals.overdue}${base ? ` · 미해결 민원 ${data.totals.complaints}` : ''}${data.sales ? ` · 영업 오래 쉼 ${data.sales.stale} · 다음 행동 없음 ${data.sales.none}` : ''}`,
    link: `/reports/${r.id}`, entityType: 'weekly_report', entityId: r.id, actorId: null, dedupeKey: base ? `weekly:${lastMonday}` : `weekly:${tenant}:${lastMonday}` });
  return { created: r.id };
}

/** 정기 실행: 월요일 08:00(서울) 이후 지난주 보고가 없으면 1번 만들고 대표·본사 관리자에게 알림 */
export async function weeklyReportJob(now = new Date()) {
  const d = DateTime.fromJSDate(now).setZone(TZ);
  if (d.weekday === 1 && d.hour < 8) return { skipped: 'before Monday 08:00' };
  const lastMonday = addDays(weekRangeSeoul(now).start, -7);
  const sql = db();
  const base = await weeklyReportFor(sql, 'default', lastMonday); // 기본 회사: 예전과 같음(움직임이 없어도 매주 1건)
  // 408차 G-17 다른 회사: 지난주에 움직임(새 업무·완료·지연·검토 대기)이 있던 회사만 — 안 쓰는 회사에 빈 보고·알림이 쌓이지 않게. 심사용 체험 조직·개인 공간은 뺌
  const from = seoulMidnight(lastMonday), to = seoulMidnight(addDays(lastMonday, 7)), end = addDays(lastMonday, 6);
  const others = await sql<{ id: string }[]>`select t.id from tenants t
    where t.id not in ('default', 'demo') and t.status = 'active' and t.kind = 'company' and t.deleted_at is null
      and not exists (select 1 from weekly_reports w where w.tenant = t.id and w.week_start = ${lastMonday})
      and exists (select 1 from tasks k join org_units o on o.id = k.org_unit_id where o.tenant = t.id and o.active and k.deleted_at is null and k.parent_id is null
        and ((k.created_at >= ${from} and k.created_at < ${to}) or (k.status = 'done' and k.completed_at >= ${from} and k.completed_at < ${to}) or (k.status <> 'done' and k.due_date <= ${end}) or k.status = 'review'))
    order by t.id limit 30`;
  let made = 0;
  for (const t of others) { const r = await weeklyReportFor(sql, t.id, lastMonday).catch(() => null); if (r && 'created' in r) made++; }
  return others.length ? { ...base, others: made } : base;
}

export async function listReports(u: SessionUser) {
  if (!isAdmin(u)) throw forbidden(`주간 보고는 ${await adminsWord(u)} 봅니다`);
  return db()`select id, week_start, created_at, data->'totals' as totals from weekly_reports where tenant = ${tenantOf(u)} order by week_start desc limit 52`; // 408차 G-17: 내 회사 보고만
}
export async function getReport(u: SessionUser, id: string) {
  if (!isAdmin(u)) throw forbidden(`주간 보고는 ${await adminsWord(u)} 봅니다`);
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound();
  const [r] = await db()`select id, week_start, created_at, data from weekly_reports where id = ${id} and tenant = ${tenantOf(u)}`; // 다른 회사 보고는 없는 것으로
  if (!r) throw notFound('보고서가 없습니다');
  return r;
}

/** 범용화 2단계: "대표·본사 관리자" — 그 회사의 역할 이름으로 */
const adminsWord = async (u: SessionUser) => { const t = await (await import('./termsServer')).termsOfUser(u); return `${t.role.owner}·${t.role.admin}${(await import('./terms')).josaIGa(t.role.admin)}`; };
export async function listHolidays(from: string, to: string, tenant?: string | null) {
  return (await import('./holidays')).holidaysBetween(tenant, from, to);
}

/**
 * R-15 4번 직원별 업무 처리 속도(최근 90일 완료 업무, 하위 업무 제외): 만든 뒤 완료까지(중앙값·평균 일), 시작(진행 중) 뒤 완료까지, 지연 비율(마감일 지나 완료),
 * 체크리스트 항목 완료까지 평균 시간. 볼 수 있는 업무만 센다.
 */
export async function speedStats(u: SessionUser, userIds?: string[]) {
  const sql = db();
  const units = await accessibleUnitIds(u, sql);
  const vis = taskVisibleSql(sql, u, units);
  const rows = await sql<any[]>`
    with done as (
      select t.id, t.assignee_id, t.created_at, t.completed_at, t.due_date, t.review_submitted_on,
        (select min(a.created_at) from activities a where a.entity_type = 'task' and a.entity_id = t.id and a.changes->'status'->>'to' = 'in_progress') as started_at
      from tasks t
      where t.deleted_at is null and t.parent_id is null and t.status = 'done' and t.completed_at > now() - interval '90 days' and t.assignee_id is not null and ${vis}
        ${userIds?.length ? sql`and t.assignee_id = any(${userIds}::uuid[])` : sql``}
    )
    select d.assignee_id as user_id, us.name, count(*)::int as done,
      round((percentile_cont(0.5) within group (order by extract(epoch from d.completed_at - d.created_at)) / 86400)::numeric, 1)::float8 as median_days,
      round((avg(extract(epoch from d.completed_at - d.created_at)) / 86400)::numeric, 1)::float8 as avg_days,
      round((avg(extract(epoch from d.completed_at - d.started_at)) filter (where d.started_at is not null) / 86400)::numeric, 1)::float8 as work_days,
      count(*) filter (where d.due_date is not null)::int as with_due,
      count(*) filter (where d.due_date is not null and coalesce(d.review_submitted_on, (d.completed_at at time zone 'Asia/Seoul')::date) > d.due_date)::int as late -- 12/22: 검토를 거친 업무는 검토 요청한 날로
    from done d join users us on us.id = d.assignee_id
    group by d.assignee_id, us.name order by us.name`;
  const cl = await sql<{ user_id: string; hours: number; n: number }[]>`
    select ci.assignee_id as user_id, count(*)::int n, round((avg(extract(epoch from ci.done_at - t.created_at)) / 3600)::numeric, 1)::float8 as hours
    from task_checklist_items ci join tasks t on t.id = ci.task_id
    where ci.done and ci.done_at > now() - interval '90 days' and ci.assignee_id is not null and t.deleted_at is null and ${vis}
      ${userIds?.length ? sql`and ci.assignee_id = any(${userIds}::uuid[])` : sql``}
    group by ci.assignee_id`;
  return rows.map((r) => ({ ...r, late_rate: r.with_due ? Math.round((r.late / r.with_due) * 100) : null, checklist: cl.find((c) => c.user_id === r.user_id) ?? null }));
}
