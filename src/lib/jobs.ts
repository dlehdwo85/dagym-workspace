import { createHash, randomUUID } from 'node:crypto';
import { db } from './db';
import { notify, type NotifyInput } from './notifications';
import type { Sql } from './db';
import { dispatchPending } from './push';
import { RECUR_BASE_SQL, spawnNextRecurrence } from './tasks';
import { nextDate, occurrences } from './recurrence';
import { addDays, todaySeoul } from './time';
import { STATUS_LABEL, type TaskStatus } from './types';
import { logError } from './log';
import { googleConfigured } from './google/client';
import { syncAllDue } from './google/sync';

const RECUR_LEAD_DAYS = 7;

/** 묶음 알림 본문: 업무 이름 3개 + 외 n건 (대표 12/17 알림 줄이기) */
const titlesOf = (ts: { title: string }[]) => `${ts.slice(0, 3).map((t) => t.title).join(' · ')}${ts.length > 3 ? ` 외 ${ts.length - 3}건` : ''}`;

/** 대표 12/17 알림 줄이기(GPT 검수 반영): 그날 이미 보낸 것(개별 키·묶음 meta.taskIds)을 빼고 남은 업무만 —
 *  2건 이상이면 묶음 1건(키 = 묶인 업무 목록), 1건이면 예전 개별 알림. 묶은 뒤 업무가 바뀌어도 같은 업무를 두 번 보내거나 새 업무를 빠뜨리지 않음 */
type Bundled = { id: string; title: string };
type NoteBody = Omit<NotifyInput, 'userIds' | 'dedupeKey'>;
async function sendBundled<T extends Bundled>(sql: Sql, uid: string, ts: T[], o: { singleKey: (t: T) => string; prefix: string; single: (t: T) => NoteBody; bundle: (rest: T[]) => NoteBody }) {
  if (!ts.length) return 0;
  const keys = ts.map(o.singleKey);
  const sent = await sql<{ dedupe_key: string; ids: string[] | null }[]>`select dedupe_key,
      case when jsonb_typeof(meta->'taskIds') = 'array' then array(select jsonb_array_elements_text(meta->'taskIds')) end as ids
    from notifications where user_id = ${uid} and (dedupe_key = any(${keys}) or dedupe_key like ${o.prefix + '%'})`;
  const done = new Set<string>();
  for (const r of sent) { const i = keys.indexOf(r.dedupe_key); if (i >= 0) done.add(ts[i].id); for (const x of r.ids ?? []) done.add(x); }
  const rest = ts.filter((t) => !done.has(t.id));
  if (!rest.length) return 0;
  if (rest.length === 1) return (await notify(sql, { userIds: [uid], dedupeKey: o.singleKey(rest[0]), ...o.single(rest[0]) })).length;
  const b = o.bundle(rest);
  const h = createHash('sha1').update(rest.map((t) => t.id).sort().join(',')).digest('hex').slice(0, 16);
  return (await notify(sql, { userIds: [uid], dedupeKey: `${o.prefix}${h}`, ...b, meta: { ...(b.meta ?? {}), bundle: rest.length, taskIds: rest.map((t) => t.id) } })).length;
}

/** GPT 2차 검수: 묶음으로 이미 보낸 업무는 뒤에 중요도·알람을 바꿔도 그날 개별로 다시 보내지 않음 */
async function bundledIds(sql: Sql, uid: string, prefix: string) {
  const rows = await sql<{ ids: string[] | null }[]>`select case when jsonb_typeof(meta->'taskIds') = 'array' then array(select jsonb_array_elements_text(meta->'taskIds')) end as ids
    from notifications where user_id = ${uid} and dedupe_key like ${prefix + '%'}`;
  return new Set(rows.flatMap((r) => r.ids ?? []));
}

async function dueNotifications() {
  const sql = db();
  // 마감 임박: 사용자별 설정 시간(기본 24시간) 이내
  // 로컬 10/20 알림 다이어트: 개별 마감 예고 푸시는 높음·긴급 업무만, 나머지는 목록 + 아침 브리핑에 모아서
  const important = (p: string) => p === 'high' || p === 'urgent';
  // 로컬 10/20(대표): 알람처럼 울리기 — 업무별 alarm 또는 사람별 기본값(업무 끔·중요 켬) → meta.alarm (푸시 payload·웹 띠·[해제][10분 뒤])
  const { alarmOn } = await import('./alarm');
  const AD = new Map((await sql<{ user_id: string; e: boolean; t: boolean; i: boolean }[]>`select user_id, coalesce(alarm_events, false) e, coalesce(alarm_tasks, false) t, coalesce(alarm_important, true) i from user_settings`).map((r) => [r.user_id, { events: r.e, tasks: r.t, important: r.i }]));
  const adOf = (uid: string) => AD.get(uid) ?? { events: false, tasks: false, important: true };
  const alarmMeta = (t: { assignee_id: string; alarm: boolean | null; priority: string }) => (alarmOn('task', t.alarm, adOf(t.assignee_id), t.priority) ? { alarm: true } : {});
  // 대표 10/21 22:00 ⑦(#420): 알람은 사람별 'N분 전'(alarm_minutes, 기본 10) 시점에만 전체 화면으로 — 다른 시점(1시간 전 등) 알림은 보통 푸시
  const alarmAt = (t: { assignee_id: string; alarm: boolean | null; priority: string; m: number; alarm_m: number }) => (t.m === t.alarm_m ? alarmMeta(t) : {});
  const soon = await sql<{ id: string; title: string; assignee_id: string; due_date: string; due_time: string | null; priority: string; alarm: boolean | null; pdone: boolean }[]>`
    select t.id, t.title, t.assignee_id, t.due_date, to_char(t.due_time,'HH24:MI') due_time, t.priority, t.alarm, t.assignee_done_at is not null as pdone
    from tasks t join users u on u.id = t.assignee_id left join user_settings s on s.user_id = u.id
    where t.deleted_at is null and t.status not in ('done','on_hold') and u.status = 'active' and t.due_date is not null
      and ((t.due_date + coalesce(t.due_time, time '23:59')) at time zone 'Asia/Seoul') between now() and now() + make_interval(hours => coalesce(s.due_soon_hours, 0))
      -- V14 10번: 같은 업무·같은 날 알림은 가장 구체적인 1건 — 마감 당일은 "오늘 마감", 업무별 🔔 를 정했으면 그 알림만
      and t.due_date > (now() at time zone 'Asia/Seoul')::date and t.reminder_minutes is null`;
  let n = 0;
  // 대표 10/23 #475: 마감 알림·리마인더·알람은 함께 맡은 담당자(내 몫 완료 전)에게도 — 같은 시각, 알람 여부는 각자 설정. 10/24: 첫 담당자도 내 몫을 끝냈으면 빠짐
  const { coMap } = await import('./taskAssignees');
  const coOf = await coMap(sql, soon.map((t) => t.id));
  const who = (t: { id: string; assignee_id: string; pdone?: boolean }, m: Map<string, string[]>) => [...(t.pdone ? [] : [t.assignee_id]), ...(m.get(t.id) ?? [])];
  for (const t of soon) for (const uid of who(t, coOf)) {
    const tt = { ...t, assignee_id: uid };
    n += (await notify(sql, { userIds: [uid], type: 'due_soon', title: `마감 임박: ${t.title}`,
      body: `마감 ${t.due_date}${t.due_time ? ' ' + t.due_time : ''}`, link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id,
      dedupeKey: `due_soon:${t.id}:${t.due_date}:${t.due_time ?? ''}`, push: important(t.priority) || alarmOn('task', t.alarm, adOf(uid), t.priority), meta: { kind: 'due', ...alarmMeta(tt) } })).length;
  }
  // 매일 오전 9시(서울) 이후 첫 실행에서 하루 1회: 기한 지남 → 담당자·요청자, 오늘 마감 → 담당자 (완료·보류되면 멈춤)
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', hour: 'numeric', hour12: false }).format(now));
  const today = todaySeoul(now);
  let over: { id: string; title: string; assignee_id: string | null; requested_by: string | null; created_by: string; due_date: string; days: number; priority: string }[] = [];
  let dueToday: { id: string; title: string; assignee_id: string; due_time: string | null; pdone?: boolean }[] = [];
  if (hour >= Number(process.env.DUE_DIGEST_HOUR ?? 9)) {
    over = await sql`
      select t.id, t.title, t.assignee_id, t.requested_by, t.created_by, t.due_date, (${today}::date - t.due_date)::int as days, t.priority from tasks t
      -- 2026-10-15 대표: 기한 초과는 첫날(마감 다음 날) 1번만 — 그 뒤는 홈 "지연" 목록으로
      where t.deleted_at is null and t.status not in ('done','on_hold') and t.due_date is not null and t.due_date = ${today}::date - 1`;
    const coOver = await coMap(sql, over.map((t) => t.id));
    // 대표 12/17 '업무 알림이 너무 많다': 받는 사람마다 하루 1건으로 묶음(그날 1건뿐이면 예전처럼 그 업무 알림)
    const overBy = new Map<string, (typeof over)[number][]>();
    for (const t of over) for (const uid of new Set([t.assignee_id, ...(coOver.get(t.id) ?? []), t.requested_by ?? t.created_by].filter((x): x is string => !!x))) overBy.set(uid, [...(overBy.get(uid) ?? []), t]);
    // 높음·긴급 업무는 묶지 않고 한 건씩(GPT 검수 P1)
    for (const [uid, all] of overBy) {
      const single = (t: (typeof over)[number]): NoteBody => ({ type: 'overdue', title: `기한 지남: ${t.title}`, body: `마감일 ${t.due_date} · ${t.days}일 지났습니다`, link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id, push: false, meta: { kind: 'due' } });
      const was = await bundledIds(sql, uid, `overdue_all:${today}:`);
      for (const t of all.filter((x) => important(x.priority) && !was.has(x.id))) n += (await notify(sql, { userIds: [uid], dedupeKey: `overdue:${t.id}:${today}`, ...single(t) })).length;
      n += await sendBundled(sql, uid, all.filter((x) => !important(x.priority)), { singleKey: (t) => `overdue:${t.id}:${today}`, prefix: `overdue_all:${today}:`, single,
        bundle: (ts) => ({ type: 'overdue', title: `기한 지난 업무 ${ts.length}건`, body: titlesOf(ts), link: '/tasks?view=overdue', push: false, meta: { kind: 'due' } }) });
    }
    dueToday = await sql`
      select t.id, t.title, t.assignee_id, to_char(t.due_time,'HH24:MI') due_time, t.alarm, t.priority, t.assignee_done_at is not null as pdone from tasks t join users u on u.id = t.assignee_id
        left join user_settings s on s.user_id = t.assignee_id
      where t.deleted_at is null and t.status not in ('done','on_hold') and t.due_date = ${today}::date and u.status = 'active'
        -- V14 10번(검수 3): 같은 업무·수신자·날짜당 1건 — 오늘 울리는 시각 알림(🔔 또는 기본 n분 전)이 있으면 "오늘 마감"은 생략
        and not exists (select 1 from unnest(coalesce(t.reminder_minutes, case when t.due_time is not null then array[coalesce(s.task_reminder_minutes, 60)] else array[]::int[] end)) r(m)
          where ((t.due_date + coalesce(t.due_time, time '09:00')) - make_interval(mins => r.m))::date = t.due_date)`;
    const coToday = await coMap(sql, dueToday.map((t) => t.id));
    // 대표 12/17: 알람(전체 화면)·높음·긴급 업무는 따로, 나머지 '오늘 마감'은 사람마다 묶음(아직 안 보낸 것 1건뿐이면 예전 그대로)
    const todayBy = new Map<string, (typeof dueToday)[number][]>();
    for (const t of dueToday) for (const uid of who(t, coToday)) {
      const tt = { ...(t as any), assignee_id: uid };
      if (alarmMeta(tt).alarm || important((t as any).priority)) {
        if ((await bundledIds(sql, uid, `due_today_all:${today}:`)).has(t.id)) continue;
        n += (await notify(sql, { userIds: [uid], type: 'due_soon', title: `오늘 마감: ${t.title}`,
          body: t.due_time ? `오늘 ${t.due_time}까지` : '오늘까지 마감입니다', link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id,
          dedupeKey: `due_today:${t.id}:${today}`, push: !!alarmMeta(tt).alarm, meta: { kind: 'due', ...alarmMeta(tt) } })).length; // 푸시는 알람만(휴대폰 로컬 알림과 겹치지 않게 — 예전 그대로)
      } else todayBy.set(uid, [...(todayBy.get(uid) ?? []), t]);
    }
    for (const [uid, ts] of todayBy) n += await sendBundled(sql, uid, ts, { singleKey: (t) => `due_today:${t.id}:${today}`, prefix: `due_today_all:${today}:`,
      single: (t) => ({ type: 'due_soon', title: `오늘 마감: ${t.title}`, body: t.due_time ? `오늘 ${t.due_time}까지` : '오늘까지 마감입니다', link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id, push: false, meta: { kind: 'due' } }),
      bundle: (rest) => ({ type: 'due_soon', title: `오늘 마감 업무 ${rest.length}건`, body: titlesOf(rest), link: '/tasks?view=today', push: false, meta: { kind: 'due' } }) });
  }
  // V8 8번 미리 알림: 시간 있는 업무는 업무별 알림(최대 3개) 또는 각자 기본값(60분 전), 날짜만 있는 업무는 업무별 알림을 정했을 때만(당일 09시 기준)
  // 정기 실행 사이에 지나간 알림도 마감 전이면 보낸다(분 단위 정확도는 정기 실행 주기에 따름 — NEXT_ACTION 참고)
  const hourLeft = await sql<{ id: string; title: string; assignee_id: string; due_date: string; due_time: string | null; m: number; priority: string; alarm: boolean | null; alarm_m: number; pdone: boolean; dflt: boolean }[]>`
    select t.id, t.title, t.assignee_id, to_char(t.due_date,'YYYY-MM-DD') due_date, to_char(t.due_time,'HH24:MI') due_time, r.m, t.priority, t.alarm, coalesce(s.alarm_minutes, 10) as alarm_m, t.assignee_done_at is not null as pdone,
      (t.due_time is null and t.reminder_minutes is null) as dflt
    from tasks t join users u on u.id = t.assignee_id left join user_settings s on s.user_id = t.assignee_id
    -- #420: 알람이 켜진 업무는 'N분 전'(alarm_minutes) 시점을 알림 시각에 더한다(그 시점만 전체 화면 알람)
    cross join lateral unnest(array_cat(coalesce(t.reminder_minutes, array[coalesce(s.task_reminder_minutes, 60)]),
      case when t.alarm is true or (t.alarm is null and (coalesce(s.alarm_tasks, false) or (t.priority in ('high', 'urgent') and coalesce(s.alarm_important, true)))) then array[coalesce(s.alarm_minutes, 10)] else array[]::int[] end)) as r(m)
    -- 기준 시각: 마감 시각 / 날짜만 있는 업무는 업무별 🔔 면 09시, 기본 알림이면 18시(퇴근 기준) → 기본 1시간 전 = 17시 (2026-10-15 대표: 모든 업무 1시간 전)
    cross join lateral (select (t.due_date + coalesce(t.due_time, case when t.reminder_minutes is null then time '18:00' else time '09:00' end)) at time zone 'Asia/Seoul' as at) b
    where t.deleted_at is null and t.status not in ('done','on_hold') and u.status = 'active' and t.due_date is not null
      and b.at > now() and b.at - make_interval(mins => r.m) <= now()`;
  const coLeft = await coMap(sql, hourLeft.map((t) => t.id));
  // 대표 12/17: 날짜만 있는 업무의 기본 미리 알림(18시 기준 n분 전 — 같은 시각에 한꺼번에 울림)은 사람·날짜·시점마다 1건으로 묶음.
  // 시각을 정한 업무·업무별 🔔·알람·중요(높음·긴급)는 지금처럼 한 건씩
  const leftOf = (m: number) => (m >= 1440 ? `${Math.round(m / 1440)}일 뒤` : m >= 60 ? `${Math.round(m / 60)}시간 뒤` : m > 0 ? `${m}분 뒤` : '지금');
  // GPT 검수: 알람을 켠 업무는 시점과 상관없이 묶지 않음 · 마감 당일에 울리는 것만 묶음(하루 이상 앞선 알림은 한 건씩 — 묶음은 '오늘' 목록으로 열림)
  const groupBy = new Map<string, { uid: string; m: number; date: string; ts: (typeof hourLeft)[number][] }>();
  for (const t of hourLeft) for (const uid of who(t, coLeft)) {
    if (!t.dflt || important(t.priority) || alarmOn('task', t.alarm, adOf(uid), t.priority) || t.m >= 18 * 60) continue;
    const k = `${uid}|${t.m}|${t.due_date}`; const g = groupBy.get(k) ?? { uid, m: t.m, date: t.due_date, ts: [] }; g.ts.push(t); groupBy.set(k, g);
  }
  const grouped = new Set<string>();
  for (const g of groupBy.values()) {
    // 1건이어도 sendBundled 로 — 앞서 묶음으로 보낸 업무를 개별로 다시 보내지 않게
    for (const t of g.ts) grouped.add(`${g.uid}|${t.id}|${g.m}`);
    n += await sendBundled(sql, g.uid, g.ts, { singleKey: (t) => `due_rem:${t.id}:${t.due_date}::${t.m}`, prefix: `due_rem_all:${g.date}:${g.m}:`,
      single: (t) => ({ type: 'due_soon', title: `${leftOf(t.m)} 마감: ${t.title}`, body: `${t.due_date === today ? '오늘' : t.due_date}까지`, link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id, push: false, meta: { kind: 'due' } }),
      bundle: (rest) => ({ type: 'due_soon', title: `${leftOf(g.m)} 마감 업무 ${rest.length}건`, body: titlesOf(rest), link: '/tasks?view=today', push: false, meta: { kind: 'due' } }) });
  }
  for (const t of hourLeft) for (const uid of who(t, coLeft)) {
    if (grouped.has(`${uid}|${t.id}|${t.m}`)) continue;
    if (!t.due_time && (await bundledIds(sql, uid, `due_rem_all:${t.due_date}:${t.m}:`)).has(t.id)) continue;
    const left = leftOf(t.m);
    const tt = { ...t, assignee_id: uid };
    n += (await notify(sql, { userIds: [uid], type: 'due_soon', title: `${left} 마감: ${t.title}`,
      body: `${t.due_date === today ? '오늘' : t.due_date} ${t.due_time ?? ''}까지`.trim(), link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id,
      dedupeKey: `due_rem:${t.id}:${t.due_date}:${t.due_time ?? ''}:${t.m}`, push: important(t.priority) || alarmOn('task', t.alarm, adOf(uid), t.priority), meta: { kind: 'due', ...alarmAt(tt) } })).length;
  }
  // V13 6번: 같은 알림을 요청자에게도 (담당자 이름·상태로 구분, 요청자 = 담당자면 생략, 일괄 업무는 묶음 1건)
  const kinds = [
    ...soon.map((t) => ({ id: t.id, kind: 'soon', label: '마감 임박', when: `마감 ${t.due_date}${t.due_time ? ' ' + t.due_time : ''}`, key: `${t.due_date}:${t.due_time ?? ''}` })),
    ...dueToday.map((t) => ({ id: t.id, kind: 'today', label: '오늘 마감', when: t.due_time ? `오늘 ${t.due_time}까지` : '오늘까지', key: today })),
    ...hourLeft.map((t) => { const left = t.m >= 1440 ? `${Math.round(t.m / 1440)}일 뒤` : t.m >= 60 ? `${Math.round(t.m / 60)}시간 뒤` : t.m > 0 ? `${t.m}분 뒤` : '지금';
      return { id: t.id, kind: `rem${t.m}`, label: `${left} 마감`, when: `${t.due_date === today ? '오늘' : t.due_date} ${t.due_time ?? ''}까지`.trim(), key: `${t.due_date}:${t.due_time ?? ''}` }; }),
  ];
  if (kinds.length) {
    const info = await sql<{ id: string; title: string; status: TaskStatus; requested_by: string; batch_id: string | null; assignee_name: string }[]>`
      select t.id, t.title, t.status, t.requested_by, t.batch_id, a.name assignee_name from tasks t
        join users a on a.id = t.assignee_id join users r on r.id = t.requested_by left join user_settings rs on rs.user_id = r.id
      where t.id = any(${[...new Set(kinds.map((k) => k.id))]}::uuid[]) and t.requested_by is not null and t.requested_by <> t.assignee_id
        and r.status = 'active' and coalesce(rs.requester_due_alerts, false) and t.status not in ('done','on_hold')`;
    type Info = (typeof info)[number];
    const groups = new Map<string, { k: (typeof kinds)[number]; ts: Info[] }>();
    for (const k of kinds) {
      const t = info.find((x) => x.id === k.id); if (!t) continue;
      const g = `${t.requested_by}|${t.batch_id ?? t.id}|${k.kind}|${k.key}`;
      const cur = groups.get(g) ?? { k, ts: [] }; if (!cur.ts.some((x) => x.id === t.id)) cur.ts.push(t); groups.set(g, cur);
    }
    for (const [g, { k, ts }] of groups) {
      const t = ts[0];
      const who = ts.length > 1 ? `${t.assignee_name} 외 ${ts.length - 1}명` : t.assignee_name;
      const states = ts.length > 1 ? Object.entries(ts.reduce((a, x) => ({ ...a, [STATUS_LABEL[x.status]]: (a[STATUS_LABEL[x.status]] ?? 0) + 1 }), {} as Record<string, number>)).map(([s, c]) => `${s} ${c}`).join('·') : STATUS_LABEL[t.status];
      n += (await notify(sql, { userIds: [t.requested_by], type: 'due_soon', title: `[요청] ${k.label}: ${t.title}`,
        body: `담당 ${who} · ${states} · ${k.when}`, link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id,
        dedupeKey: `req_${g.split('|').slice(1).join(':')}`, push: false, meta: { kind: 'due' } })).length;
    }
  }
  return { dueSoon: soon.length, overdue: over.length, dueToday: dueToday.length, dueHour: hourLeft.length, created: n };
}

async function recurringTasks() {
  const sql = db();
  const today = todaySeoul();
  // 대표 12/24: 연장한 회차도 원래 마감 기준으로 다음 회차(spawnNextRecurrence 와 같은 기준)
  const rows = await sql<{ id: string; recurrence_rule: string; base: string }[]>`
    select t.id, t.recurrence_rule, ${RECUR_BASE_SQL(sql, 't')} as base from tasks t where t.recurrence_rule is not null and not t.recurrence_stopped and t.deleted_at is null and t.due_date is not null`;
  let spawned = 0;
  for (const r of rows) {
    const next = nextDate(r.recurrence_rule, r.base, r.base);
    if (!next || next > addDays(today, RECUR_LEAD_DAYS)) continue;
    const id = await sql.begin((tx) => spawnNextRecurrence(tx, r.id, null));
    if (id) spawned++;
  }
  return { candidates: rows.length, spawned };
}

async function cleanup() {
  const sql = db();
  const a = await sql`delete from idempotency_keys where created_at < now() - interval '3 days'`;
  const b = await sql`delete from sessions where expires_at < now() - interval '7 days' or revoked_at < now() - interval '30 days'`;
  const c = await sql`delete from google_oauth_states where created_at < now() - interval '1 hour'`;
  const d = await sql`update attachments set deleted_at = now() where upload_status = 'pending' and created_at < now() - interval '1 day' and deleted_at is null`;
  const e = await sql`delete from job_runs where started_at < now() - interval '60 days'`;
  // B-8 현장 신고자 이름·연락처: 처리 완료 1년 뒤 파기 (신고 양식 동의 문구와 개인정보처리방침에 적은 기준)
  const expired = await sql<{ task_id: string }[]>`update form_submissions s set reporter_name = null, reporter_phone = null, purged_at = now()
    from tasks t where t.id = s.task_id and s.purged_at is null and (s.reporter_name is not null or s.reporter_phone is not null)
      and t.status = 'done' and t.completed_at < now() - interval '1 year' returning s.task_id`;
  if (expired.length) {
    await sql`update tasks set description = regexp_replace(description, E'\n신고자: [^\n]*', E'\n신고자: (보관 기간 경과로 삭제)')
      where id = any(${expired.map((r) => r.task_id)}::uuid[])`;
  }
  return { idempotency: a.count, sessions: b.count, oauthStates: c.count, staleUploads: d.count, jobRuns: e.count, reporterPurged: expired.length };
}

/** 서버 정기 실행 (GitHub Actions 스케줄러가 5~15분마다 호출). 대표 PC 와 무관하게 동작 */
export async function runTick(trigger: string, opt: { forceDigest?: boolean } = {}) {
  const sql = db();
  const holder = randomUUID();
  const got = await sql`insert into job_locks (name, locked_until, holder) values ('tick', now() + interval '4 minutes', ${holder})
    on conflict (name) do update set locked_until = excluded.locked_until, holder = excluded.holder where job_locks.locked_until < now() returning 1`;
  const [run] = await sql<{ id: number }[]>`insert into job_runs (job, trigger, status) values ('tick', ${trigger}, ${got.length ? 'running' : 'skipped'}) returning id`;
  if (!got.length) {
    await sql`update job_runs set finished_at = now(), detail = ${sql.json({ reason: '이전 실행이 진행 중' })} where id = ${run.id}`;
    return { skipped: true };
  }
  const detail: Record<string, unknown> = {};
  let failed = false;
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { detail[name] = await fn(); } catch (e) { failed = true; detail[name] = { error: (e as Error).message }; await logError(`tick:${name}`, e); }
  };
  await step('recurring', recurringTasks);
  await step('due', dueNotifications);
  await step('eventReminders', () => eventReminders());
  await step('assignNudge', async () => (await import('./newAssigned')).assignNudgeJob(db())); // 대표 12/18: 배정받고 2시간 넘게 확인 전이면 한 번 더 알림
  await step('automations', async () => (await import('./automation')).dueSoonAutomations());
  await step('seriesTasks', async () => (await import('./eventtasks')).seriesTasksJob());
  await step('deadlineRisk', async () => (await import('./availability')).riskNotifyJob());
  await step('taskDelays', async () => (await import('./performance')).recordDelaysJob()); // 12/21 업무 성과표: 마감 넘긴 기록(지우지 않음)
  await step('weeklyReport', async () => (await import('./insights')).weeklyReportJob());
  await step('briefing', async () => (await import('./briefing')).briefingJob());
  await step('personalReport', async () => (await import('./briefing')).personalReportJob());
  await step('usage', async () => (await import('./plans')).usageJob());
  await step('trial', async () => (await import('./plans')).trialJob());
  await step('billing', async () => (await import('./billing')).billingJob()); // 18차 정기 결제·재시도
  await step('tenantPurge', async () => (await import('./tenantPurge')).tenantPurgeTick()); // 상용화 B4: 영구 삭제한 회사 자료·파일 파기 이어서
  await step('salesWatch', async () => (await import('./sales/watch')).watchTick());
  await step('appStore', async () => (await import('./appStore')).appStoreWatchJob()); // #1177: App Store 에 올라오면 단추 자동·운영자 알림(1시간마다) // #1181 상업화 마감 3번: 내 수집 원천(09·15시 KST)
  await step('mktRefPurge', async () => (await import('./mktReference')).referencePurgeJob()); // 레퍼런스 보드: 90일 지난 그림 삭제(스타일 카드는 남김)
  await step('companyExport', async () => { // 상용화 B4 회사 전체 내보내기: 만들 것·기간 지난 것이 있을 때만 응답 뒤에(정기 실행 한 번에 압축 파일 한 개)
    const X = await import('./companyExport');
    return (await X.companyExportPending()) ? (await import('./later')).runLater('companyExport', () => X.companyExportTick()) : 'idle';
  });
  await step('locationRetention', async () => (await import('./attendance')).locationRetentionTick()); // D-18 ①: 6개월 지난 출퇴근 좌표 파기 · 1년 지난 위치 확인자료 삭제
  await step('settlement', async () => (await import('./billing/settlement')).fillExpected()); // V32 2 정산 예정일 채우기
  await step('docJobs', async () => (await import('./ai/docEngine')).docJobsJob()); // V22 끊긴 문서 작업 다시
  await step('monthClose', async () => (await import('./monthClose')).monthCloseJob()); // V20 월 마감 기록(매월 1일)
  await step('aiCreditAlerts', async () => (await import('./ai/forecast')).aiCreditAlertsJob()); // V23 5장 확보 크레딧 70·90% 알림
  await step('salesCollect', async () => (await import('./sales/collect')).collectDue()); // V41 단계 3 공공데이터(하루 한 번, 원천 하나씩 · 일시 장애는 같은 날 다시)
  await step('salesCollectMissed', async () => (await import('./sales/collect')).unrecoveredAlert()); // 대표 12/31: 다시 받아도 끝내 못 받은 공공데이터 → 플랫폼 운영자 알림 한 건(자료마다 하루 한 번)
  await step('adsSync', async () => (await import('./marketingAds')).adsSyncDue()); // V41 4-2 광고 성과(회사별 연결, 하루 한 번 최근 7일)
  await step('adsStatus', async () => (await import('./marketingAds')).adsStatusDue()); // #242 ④ 네이버 캠페인 상태(예산 소진)를 오후 3시·저녁 8시 뒤 한 번씩 더(캠페인 목록 1번 요청)
  await step('adCapGuard', async () => (await import('./adOps')).adCapGuard()); // V44 ① 월 광고비 상한 넘으면 워크인이 켠 광고 자동 중지
  await step('metaAutoGuard', async () => (await import('./metaAuto')).metaAutoTick()); // #494 메타 자동 세팅 광고: 리드당·클릭당 비용 기준 넘으면 자동 일시정지(2시간마다)
  await step('metaLeads', async () => (await import('./metaLeads')).metaLeadsTick()); // 광고 2차 ① 리드 광고: 남은 처리·놓친 리드 불러오기·5분 넘게 연락 전이면 재알림
  await step('metaCapi', async () => (await import('./metaCapi')).capiTick()); // #499-3 리드 광고로 들어온 영업 리드 단계 → Meta 전환 API(켠 회사만, 메타: 하루 한 번 이상)
  await step('salesSync', async () => (await import('./sales/migrate')).salesSyncDaily()); // V41 단계 2 전환일까지 매일 영업관리 차이분
  await step('salesCollectors', async () => (await import('./sales/collectors')).collectorsTick()); // 대표 10/21 08:45: 영업 수집기 12개(KST 시각 이후 하루 1회, tick 당 하나)
  await step('salesCollectorAlerts', async () => (await import('./sales/collectors')).collectorAlertTick()); // #522 하루 한 번 누락 점검(24시간 넘게 성공 없음·2회 연속 실패 → 관리자 알림)
  await step('supportAuto', async () => (await import('./sales/support')).supportAutoTick()); // #785 지원사업 새 공고·예전 프로필 기준 판단 → AI 판단(자동 판단 켠 회사, 회사 AI 예산 안, 한 번에 10건·25초)
  await step('supportDeadlines', async () => (await import('./sales/support')).supportTick()); // #450 지원사업: 관심·신청 준비 공고 마감 7일·3일 전 담당자 알림(KST 08~20시)
  await step('supportWeekly', async () => (await import('./sales/support')).supportWeeklyTick()); // #568 지원사업 주간 묶음(월요일 KST 08시 뒤 첫 tick): 1차 ✅ 공고 자동 AI 판단 → 맞는 공고 묶어 관리자·담당 알림
  await step('salesResearch', async () => (await import('./sales/research')).researchWeeklyTick()); // 212차 #612 후속조사 주간 묶음(월요일 KST 08시 뒤 첫 tick): 준공·입주 시설의 미확인 값(현 위탁사·계약만료일·관리사무소 번호) n곳 → 업무 하나
  await step('salesKwMonthly', async () => (await import('./sales/kwSuggest')).kwSuggestMonthlyTick()); // 224차 #457 관심 검색어 추천(매달 1일 KST 09시 뒤 첫 tick, AI 없이 낱말 세기 + 놓친 공고 후보 — 있을 때만 관리자 알림)
  await step('meetings', async () => (await import('./meetings')).meetingsTick()); // 218차 화상회의(FEATURE_MEETINGS 일 때만): 신호 끊긴 참가자 퇴장 처리 · 하루 넘게 빈 회의 끝내기
  await step('salesDigest', async () => (await import('./sales/digest')).salesDigestTick()); // 당일 입찰 다이제스트(회사 설정 시각, 메일·알림·푸시)
  await step('signupNotifyCatchUp', async () => (await import('./signupApproval')).signupNotifyCatchUp()); // 360차 후속: 알림 못 받은 승인 대기 신청
  await step('signupRemind', async () => (await import('./signupApproval')).signupRemindTick()); // 362차 #980: 답 없는 승인 대기 신청 24시간 뒤 한 번 더
  await step('marketingReconfirm', async () => (await import('./marketingConsent')).marketingReconfirmTick()); // 360차 #976 정보통신망법 50조: 광고성 정보 수신 동의 2년마다 확인 안내(2년 30일 전, 한 사람 한 번)
  await step('introMail', async () => (await import('./introMail')).introMailCleanup()); // 대표 12/31 소개 메일: 신청 30일 지난 주소 지움
  await step('bidAlerts', async () => (await import('./bidAlerts')).bidAlertTick()); // #949 입찰 공고 아침 메일 무료 구독(로그인 없는 구독자, KST 7시부터 하루 1통·새 공고 있는 날만)
  await step('perfProbe', async () => (await import('./perf')).perfProbeTick()); // #948 속도 정기 검침(30분마다 핵심 API 7곳 자기 호출·기준 초과 2번 연속 알림)
  await step('perfWeekly', async () => (await import('./perf')).perfWeeklyTick()); // #948 주간 속도 요약 메일(월요일 KST 08시 뒤 첫 tick)
  await step('bidResults', async () => (await import('./sales/bidResults')).bidResultsTick()); // B2 2부: 낙찰 결과 이어 받기(범위 설정 auto 를 켰을 때만, KST 1시 뒤, 기능별 하루 700회 안)
  await step('datagoTerms', async () => (await import('./sales/dataGoTerms')).dataGoTermsTick()); // #269 공공데이터 활용기간 90·30·7일 전 알림(같은 단계는 한 번)
  // 388차(대표 11/10 '아직도 그 공고가 일정에 맞게 스케줄링 안 됨 · 담당자 체크된 모든 인원에게'): 넘긴 공고의 원천 마감·현장설명 다시 읽기 → 일정 참석자 = 담당자 전원 → 아래 bidTasks 가 일정·업무 마감을 옮김
  await step('bidDatesVerify', async () => (await import('./sales/bidVerify')).bidDatesVerifyTick());
  await step('bidAttendees', async () => (await import('./sales/bidVerify')).bidAttendeeSyncTick());
  await step('bidTasks', async () => (await import('./sales/bidTasks')).bidTasksTick()); // 결정 15-35 입찰 업무: 공고 취소 → 업무·일정 취소 · 정정 → 기한·일정 · 개찰 결과 → 낙찰이면 계약
  await step('taskBatchMerge', async () => (await import('./taskMerge')).mergeAllBatchesOnce()); // 280차 #821 기존 '각자 1건씩' 묶음 → 공동 업무 1건(한 번만, 안 끝난 묶음)
  await step('bidPrefixFix', async () => (await import('./sales/bidTasks')).bidPrefixFixOnce()); // 328차(대표 11/02 결정 ⓒ): 공고에서 온 열린 [영업] 업무 제목 → [입찰] 한 번
  await step('bidDueAlign', async () => (await import('./sales/bidTasks')).bidDueAlignTick()); // 331차(대표 11/02 '업무 마감일 = 입찰 마감일'): 공고에서 온 열린 업무 마감을 공고 마감 일시에 맞춤(첫 실행 = 전수 보정)
  await step('bidCancelSweep', async () => (await import('./sales/bidTasks')).canceledBidTaskSweep()); // 278차 #817·#830 취소된 공고에 남은 열린 입찰 업무(진행 기록 없이 만든 것·합쳐진 줄) → 휴지통 + 알림
  await step('contractCare', async () => (await import('./sales/bidTasks')).contractCareTick()); // 결정 15-35 재계약 사후관리: 계약 종료 120일 전 '재계약 준비' 업무 1건
  await step('branchReport', async () => (await import('./branchReport')).branchReportTick()); // #1096 지점 주간보고(다짐 전용): 제출 30일 뒤 근거(대화·붙여 넣은 글) 지움 · 금요일 11시 작성 차례 알림
  await step('trash', async () => (await import('./trash')).trashTick()); // D-01(대표 11/23): 30일 지난 휴지통 기록(지운 지점 보고·점검 회차·계약) 비우기
  await step('agreements', async () => (await import('./agreements')).agreementTick()); // 계약 관리 1단계: 만료·해지 통보 기한 90·60·30·7일 전 알림(가장 가까운 단계 하나) + 담당자 '[계약 갱신 검토]' 업무 1건
  await step('leadNext', async () => (await import('./sales/bidTasks')).leadNextTick()); // 결정 15-35 업무가 없던 리드의 가까운 다음 연락 → '다음 연락' 업무(알림 없이)
  await step('leadRevisit', async () => (await import('./sales/leadList')).leadRevisitTick()); // 197차(#461): 보류·실패로 닫으며 고른 '다시 볼 날' → 담당자 업무 1건 + 알림
  await step('mailInquiry', async () => (await import('./mailInquiry')).mailInquiryTick()); // 대표 12/28: 회사 메일함(네이버)에서 새 문의 메일 → 문의 업무(서울 지역에서 읽기 전용)
  await step('inquiryLeads', async () => (await import('./inquiries')).inquiryLeadsTick()); // 대표 10/27 ③: 끝나지 않은 다짐·하이링크 문의 업무도 영업 진행(리드)에 연결 — 완료 때 다음 연락·종결
  await step('salesKg2bDetail', async () => (await import('./sales/collectors/kg2b')).kg2bDetailTick()); // 377차(로컬 11/06): K-apt 수집 시간 안에 못 읽은 kg2b_ 공고 KG2B 상세 5건씩(서울 중계) — 공고문이 붙으면 아래 참가자격 읽기
  await step('salesEligibility', async () => (await import('./sales/eligibility')).eligibilityTick()); // 252차 #786 열린 관련 입찰 공고의 첨부 공고문 '참가자격' 절 읽기(AI 없음, 마감 가까운 순 한 번에 6건·25초, 정정으로 첨부가 바뀌면 다시) — 첨부 받기가 느려도 당일 메일·입찰 업무를 늦추지 않게 그 뒤에
  await step('salesBidAi', async () => (await import('./sales/bidAi')).bidAiTick()); // 대표 12/21 "상업화했을 때도 … 공고를 확인하고 가져올 수 있도록": 규칙이 관련으로 본 열린 본공고를 회사 기준 AI 로 한 번 더(SALES_BID_AI=on 일 때만, 한 번에 8건)
  await step('salesBodyFit', async () => (await import('./sales/bodyFit')).bodyFitTick()); // 대표 11/27(로컬 6): '관련 아님' K-apt 운영 공고(분류 사업자-용역·마감 전)의 첨부 공고문 본문으로 다시 판정 — 한 번에 4건·20초, AI 없음
  await step('notices', async () => (await import('./announcements')).noticesJob()); // V30 ② 예약 게시
  await step('textExtract', async () => (await import('./library')).textExtractJob()); // V14 32: HWP·PDF 본문 재추출(기존 파일, 한 번에 15개)
  await step('revenueAuto', async () => (await import('./revenueAuto')).revenueAutoTick()); // #161 V25 매출 자료: 끊긴 숫자 읽기 이어서 · 10분 모은 같은 달 분석
  await step('contacts', async () => (await import('./contacts')).contactsJob()); // V31 연락처 휴지통 30일 정리
  await step('docVersions', async () => (await import('./libDocs')).docVersionsJob()); // 10/19 공동 편집 문서: 10분·모두 나가면 변경 기록·조각 합치기·검색 글자
  await step('mktAuto', async () => (await import('./mktAuto')).mktAutoTick());
  await step('mktPhotoAudit', async () => (await import('./mktPhotoAudit')).auditPendingTick()); // 329차(대표 11/02 결정 ⓑ): '대조 중' 글·대조 안 한 승인 대기 글 → AI 사진·글 대조 → 통과면 승인할 시안, 안 맞으면 수정 요청
  await step('mktSharp', async () => (await import('./mktPhotos')).sharpTick()); // 282차 #818 ①: 예전에 설명한 사진의 선명도(흔들림·초점) — 서버 계산만 // V41 4-3 마케팅 주간 규칙 → 제작 → 승인함 → 알림
  await step('mktGoals', async () => (await import('./mktGoals')).goalTickAll());
  await step('hfPoll', async () => (await import('./mktStudio')).hfPollTick()); // 로컬 10/22 Higgsfield 비동기 생성 결과 이어받기(완료분 자료실 저장 → 승인 대기)
  await step('mktRender', async () => (await import('./mktVideo')).renderTick()); // #454 영상: 장면 다 만든 의뢰 → 검수·합성 함수(/api/marketing/studio/render, ffmpeg)
  await step('mktScenes', async () => (await import('./mktScenes')).scenesTick()); // 188차: 자료실 영상 → 장면 사진 2~3장(합성 함수의 ffmpeg) → 사진 AI 설명 → 시안 실사 후보
  await step('mktVideoRetry', async () => (await import('./mktSlideshow')).videoRetryTick()); // 301차 #865: '영상 시안 제작 중'으로 멈춘 영상 글 — 사진 영상·녹화·장면 사진으로 다시(6시간에 한 번)
  await step('mktVideoRemake', async () => (await import('./mktSlideshow')).videoRemakeTick()); // 398차 #1024: 승인함의 옛 기준 사진 영상 시안을 새 기준(대본 자막·소재 거름·그래픽 카드)으로 한 번씩 다시
  await step('mktPhotoFill', async () => (await import('./mktPhotoGen')).photoFillTick({ budgetMs: 40000 })); // 189차: 실사가 모자란 시안 칸 → 같은 브랜드 실사를 참고로 실사풍 생성(회사 설정 photo_gen·크레딧 한도) · 진행 중 생성·[AI로 다시 만들기] 결과 이어받기
  await step('mktPublish', async () => (await import('./mktPublish')).publishTick()); // 대표 10/20 22:30 ② M1 서버 게시 실행기(승인된 글 → 인스타·페북·스레드·유튜브, 자동 게시 켠 회사는 예정 시각에)
  await step('mktPublishDeleted', async () => (await import('./mktPublish')).publishDeletedTick()); // 로컬 10/21 11:45: 게시 뒤 삭제 감지(30일·6시간마다) → 작업 deleted·콘텐츠 '게시 삭제됨'·알림
  await step('mktOps', async () => (await import('./mktOps')).opsTickAll()); // 대표 10/20 20:00 ①②: 월요일 AI 마케터 분석·방향 카드 · 매일 광고 소진율 '충전 필요' · 25일 다음 달 예산 초안 // 대표 10/20 18:00 ②: 25일 다음 달 목표 초안 · 월요일 주간 리뷰 · 월초 결산
  await step('adWatch', async () => (await import('./adWatch')).adWatchTick()); // 363차 #981 서버 광고 점검: 서울 9시 뒤 매일 이상 알림(키워드·사업별 하루 비용·월 상한 %) + 월요일 주간 보고 — 제안만, 바꾸지 않음
  await step('checkFollowups', async () => (await import('./check/rounds')).checkTick()); // 점검 2단계: 담당자가 조치를 끝낸 보완 요청 → 점검자에게 확인 요청 · 외부 연락 회신 기한 지남
  await step('nightAssistant', async () => (await import('./mktHome')).nightAssistantTick()); // ⑥ 밤사이 비서(22~06시, 회사 AI 설정에서 켠 범위만 — 지금은 원고 초안)
  await step('mktReport', async () => (await import('./mktReport')).monthlyReportJob()); // 상용화 ⑧ 매월 1일 지난달 마케팅 보고 알림·메일
  await step('awayReturn', async () => (await import('./away')).awayReturnTick()); // #76 부재 끝난 사람에게 '부재 중 알림 n건' 1건
  await step('mktTrash', async () => (await import('./mktTrash')).purgeTrash()); // 183차 #177 마케팅 콘텐츠 휴지통 30일 뒤 영구 삭제(이 글에만 쓰인 자동 시안 그림은 자료실 휴지통으로)
  await step('purgeAccounts', async () => (await import('./account')).purgeDeletedAccounts()); // #279 탈퇴 30일 뒤 개인정보 잔여 정리
  await step('opsPii', async () => (await import('./opsImport')).purgeOpsPii()); // V41 4-2 가져온 전화 기록 보관 기간
  await step('aiRetention', async () => ({ purged: await (await import('./ai/threads')).purgeOldThreads() })); // V14 2번 AI 대화 보관 기간
  await step('outbox', async () => (await import('./mailbox')).outboxTick()); // V21 메일 보관함 재시도(서울 지역)
  await step('notifDigest', async () => (await import('./spaceNotify')).digestTick(new Date(), { force: !!opt.forceDigest })); // #104 ②: 담당 아닌 사람 1시간 묶음 · 담당 미지정 관리자 1명 하루 묶음
  await step('push', () => dispatchPending(200, { tick: true })); // #542 이번 실행이 만든 묶음 알림은 여기서 한꺼번에
  if (googleConfigured()) await step('google', () => syncAllDue());
  await step('cleanup', cleanup);
  await sql`update job_runs set finished_at = now(), status = ${failed ? 'error' : 'ok'}, detail = ${sql.json(detail as never)} where id = ${run.id}`;
  await sql`delete from job_locks where name = 'tick' and holder = ${holder}`;
  return { ok: !failed, detail };
}

/**
 * 일정 시작 전 알림: 참석자·개인 캘린더 주인·작성자에게 사용자별 설정 시간(기본 30분) 전에 1회.
 * 정기 실행이 10분 주기라 최대 10분 이르게 도착할 수 있다. 반복 일정은 회차마다 따로 보낸다.
 */
export async function eventReminders(now = new Date()) {
  const sql = db();
  const MAX_LEAD_MIN = 40320; // 최대 4주 전 알림
  const until = new Date(now.getTime() + (MAX_LEAD_MIN + 15) * 60000);
  const masters = await sql<any[]>`
    select e.*, c.type as cal_type, c.owner_user_id from events e join calendars c on c.id = e.calendar_id
    where e.deleted_at is null and e.recurring_event_id is null and not e.all_day and not e.cancelled
      and (e.rrule is not null or (e.start_at > ${now} and e.start_at < ${until}))`;
  let sent = 0;
  for (const m of masters) {
    const dur = m.end_at.getTime() - m.start_at.getTime();
    const exs = await sql<any[]>`select * from events where recurring_event_id = ${m.id} and deleted_at is null`;
    const skip = new Set([...(m.exdates ?? []).map((d: Date) => new Date(d).getTime()), ...exs.map((x) => x.original_start.getTime())]);
    const occ: { id: string; start: Date; title: string }[] = [];
    const starts = m.rrule ? occurrences(m.rrule, m.start_at, now, until) : [m.start_at];
    for (const s of starts) if (!skip.has(s.getTime()) && s > now) occ.push({ id: m.id, start: s, title: m.title });
    for (const x of exs) if (!x.cancelled && x.start_at > now && x.start_at < until) occ.push({ id: x.id, start: x.start_at, title: x.title });
    if (!occ.length) continue;
    const att = (await sql<{ user_id: string; response: string }[]>`select user_id, response from event_attendees where event_id = ${m.id}`)
      .filter((a) => a.response !== 'declined').map((a) => a.user_id);
    const people = [...new Set([...att, m.created_by, ...(m.cal_type === 'personal' && m.owner_user_id ? [m.owner_user_id] : [])])];
    const leads = await sql<{ id: string; lead: number; alarm_events: boolean; alarm_m: number }[]>`
      select u.id, coalesce(s.event_reminder_minutes, 60) as lead, coalesce(s.alarm_events, false) as alarm_events, coalesce(s.alarm_minutes, 10) as alarm_m from users u left join user_settings s on s.user_id = u.id
      where u.id = any(${people}::uuid[]) and u.status = 'active'`;
    const custom: number[] | null = m.reminder_minutes ?? null; // 일정별 알림이 있으면 사용자 기본값 대신 적용
    // S-10 연결 업무 맥락 (제목 없이 건수만)
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(now);
    const linked = await sql<{ status: string; due_date: string | null; occurrence_start: Date | null }[]>`
      select t.status, to_char(t.due_date, 'YYYY-MM-DD') as due_date, et.occurrence_start from event_tasks et join tasks t on t.id = et.task_id
      where et.event_id = ${m.id} and t.deleted_at is null`;
    for (const o of occ) {
      const mine = linked.filter((l) => !l.occurrence_start || l.occurrence_start.getTime() === o.start.getTime());
      const late = mine.filter((l) => l.status !== 'done' && l.due_date && l.due_date < today).length;
      const open = mine.filter((l) => l.status !== 'done').length;
      const ctx = mine.length ? ` · 연결 업무 ${mine.length}건${open ? ` 중 미완료 ${open}건` : ' 모두 완료'}${late ? `(지연 ${late}건)` : ''}` : '';
      for (const p of leads) {
        // 아직 시각이 안 된 알림은 건너뛰고, 지난 알림 중 가장 가까운 것 하나만 보낸다(정기 실행 지연 시 몰아서 여러 번 보내지 않음)
        // V36 4: 장소가 있는 일정(이동) = 사용자 기본 알림 + 30분 전 기본(일정별 알림을 정했으면 그대로)
        // #420: 알람이 켜진 일정은 사람별 'N분 전' 시점을 더하고, 그 시점만 전체 화면 알람
        const alarmFor = m.alarm === true || (m.alarm == null && p.alarm_events);
        const all = [...new Set([...(custom ?? [...(p.lead ? [p.lead] : []), ...(String(m.location ?? '').trim() ? [30] : [])]), ...(alarmFor ? [p.alarm_m] : [])])];
        const due = all.filter((l) => o.start.getTime() - l * 60000 <= now.getTime());
        if (!due.length) continue;
        const lead = Math.min(...due);
        const hm = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' }).format(o.start);
        const mins = Math.max(1, Math.round((o.start.getTime() - now.getTime()) / 60000));
        sent += (await notify(sql, { userIds: [p.id], type: 'event_reminder', title: `일정 ${fmtLeft(mins)} 전: ${o.title}`, body: `${hm} 시작${m.location ? ` · 장소 ${m.location}. 이동 시간을 확인하세요` : ''}${ctx}`,
          // 로컬 10/20(대표): 일정별 alarm 또는 사람별 기본값(일정 끔) → 알람처럼
          link: `/calendar?event=${o.id}`, entityType: 'event', entityId: o.id, dedupeKey: `evrem:${m.id}:${o.start.toISOString()}:${lead}`, meta: { kind: 'event', eventId: o.id, ...((alarmFor && lead === p.alarm_m) ? { alarm: true } : {}) } })).length;
      }
    }
  }
  return { candidates: masters.length, created: sent };
}

function fmtLeft(mins: number) {
  if (mins >= 1440) return `${Math.round(mins / 1440)}일`;
  if (mins >= 60) return `${Math.round(mins / 60)}시간`;
  return `${mins}분`;
}
