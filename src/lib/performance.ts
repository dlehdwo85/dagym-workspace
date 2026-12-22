import { db, type Sql } from './db';
import { accessibleUnitIds, isAdmin, taskVisibleSql } from './access';
import { badRequest } from './errors';
import { todaySeoul } from './time';
import { tenantOf, type SessionUser } from './types';

/**
 * 12/21 대표 '업무 성과표' — 월별(마감일이 그 달인 업무)로 사람·부서/팀의 업무 처리를 본다.
 * - 기준: 담당자가 있는 상위 업무(하위 업무 제외), 마감일이 있는 것.
 * - 지연: 마감일이 지났는데 안 끝났거나 마감 뒤에 끝낸 것. task_delays 에 (업무, 그때 마감일) 한 줄로 남고 지우지 않는다.
 *   적는 곳 = DB 트리거(마감일 변경·삭제·담당 변경·완료 순간, 337) + 정기 실행(놓친 것 보완). 지연은 처음 적힌 담당자 몫.
 * - 12/22 대표 '담당자 업무 지연율이 올라가면 안 됨': 검토를 거쳐 끝난 업무는 검토를 요청한 날(review_submitted_on)로 판단하고,
 *   마감 안에 검토를 요청해 요청자 확인을 기다리는 업무는 지연이 아니다(마감이 지나도 '진행 중'). 이미 적힌 기록도 이 기준에 맞지 않으면 세지 않음.
 * - 기한 안 완료 = 마감 안에 끝냈고 지연 이력이 한 번도 없는 업무. 기한 준수율 = 기한 안 완료 ÷ (기한 안 완료 + 그 달 지연 업무 수).
 * 볼 수 있는 범위(대표 지시 '하위는 상위를 못 봄'):
 *   대표·관리자 = 회사 전체(사람별까지)
 *   부서/팀의 장(team_members.is_lead) = 그 부서/팀과 아래 — 사람별 숫자·지연 업무까지
 *   위 부서의 일반 구성원 = 아래 부서/팀의 '부서·팀 합계'만(사람별은 안 보임)
 *   그 밖 = 본인 숫자만. 위 부서 사람(겸직 포함)·대표·관리자의 개인 숫자는 아래에서 보이지 않는다.
 */
export type Metrics = { total: number; done: number; onTime: number; lateDone: number; overdueOpen: number; inProgress: number; delays: number; delayedTasks: number; extensions: number; selfExtensions: number; rate: number | null };

const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const monthOf = (d: string) => d.slice(0, 7);
const nextMonth = (m: string) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
const prevMonth = (m: string, n = 1) => { let [y, mo] = m.split('-').map(Number); mo -= n; while (mo < 1) { mo += 12; y -= 1; } return `${y}-${String(mo).padStart(2, '0')}`; };
const empty = (): Metrics => ({ total: 0, done: 0, onTime: 0, lateDone: 0, overdueOpen: 0, inProgress: 0, delays: 0, delayedTasks: 0, extensions: 0, selfExtensions: 0, rate: null });
const finish = (m: Metrics): Metrics => ({ ...m, rate: m.onTime + m.delayedTasks > 0 ? Math.round((m.onTime / (m.onTime + m.delayedTasks)) * 100) : null });

type Team = { id: string; name: string; kind: string; parent_id: string | null };

/** 12/22: 검토 필수 업무를 마감 안에 검토 요청해 기다리는 중(검토 요청한 날 ≤ 마감일, 서울) — 지연 아님 */
const waitingSql = (sql: Sql) => sql`(t.status = 'review' and t.review_required and t.review_requested_at is not null and (t.review_requested_at at time zone 'Asia/Seoul')::date <= t.due_date)`; // 검토가 필수인 업무만(빈 검토 요청으로 지연을 피하지 못하게 — 검수 P2)
/** 12/22: 끝낸 날 = 검토를 거쳤으면 검토 요청한 날, 아니면 완료한 날(서울) */
const finishedOnSql = (sql: Sql) => sql`coalesce(t.review_submitted_on, (t.completed_at at time zone 'Asia/Seoul')::date)`;
/** 이미 적힌 지연 기록 가운데 12/22 기준으로 지연이 아닌 것(그 마감 안에 검토를 요청해 기다리는 중이거나, 그 마감 안에 검토를 요청해 끝남) */
const notLateLedgerSql = (sql: Sql) => sql`exists (select 1 from tasks x where x.id = d.task_id
  and ((x.review_submitted_on is not null and x.review_submitted_on <= d.due_date)
    or (x.status = 'review' and x.review_required and x.review_requested_at is not null and (x.review_requested_at at time zone 'Asia/Seoul')::date <= d.due_date)))`;

/** 정기 실행: 트리거가 놓친 지연을 보완 기록(지우지 않음)하고, 늦게라도 끝낸 것은 끝낸 시각을 채운다 */
export async function recordDelaysJob(sql: Sql = db()) {
  const ins = await sql`insert into task_delays (tenant, task_id, assignee_id, title, due_date, completed_at)
    select o.tenant, t.id, t.assignee_id, left(t.title, 300), t.due_date, t.completed_at
    from tasks t join org_units o on o.id = t.org_unit_id
    where t.deleted_at is null and t.parent_id is null and t.assignee_id is not null and t.due_date is not null
      and ((t.status <> 'done' and t.due_date < (now() at time zone 'Asia/Seoul')::date and not ${waitingSql(sql)})
        or (t.status = 'done' and t.completed_at > now() - interval '30 days' and ${finishedOnSql(sql)} > t.due_date))
    on conflict (task_id, due_date) do nothing`;
  const upd = await sql`update task_delays d set completed_at = t.completed_at from tasks t join org_units o on o.id = t.org_unit_id
    where d.task_id = t.id and o.tenant = d.tenant and d.completed_at is null and t.status = 'done' and t.completed_at is not null`;
  return { recorded: ins.count, completed: upd.count };
}

/** 이 사람이 볼 수 있는 범위 */
async function scopeOf(u: SessionUser, sql: Sql) {
  const t = tenantOf(u);
  const all = await sql<Team[]>`select id, name, kind, parent_id from teams where tenant = ${t} and not archived order by name`;
  const members = await sql<{ team_id: string; user_id: string; is_lead: boolean; role: string }[]>`
    select m.team_id, m.user_id, m.is_lead, us.role from team_members m join teams x on x.id = m.team_id join users us on us.id = m.user_id
    where x.tenant = ${t} and not x.archived and us.tenant = ${t} and us.status = 'active' and not coalesce(us.is_demo, false)`;
  const kids = new Map<string, string[]>(); for (const x of all) if (x.parent_id) kids.set(x.parent_id, [...(kids.get(x.parent_id) ?? []), x.id]);
  const down = (roots: Iterable<string>) => { const s = new Set<string>(roots); const q = [...s]; while (q.length) for (const c of kids.get(q.shift()!) ?? []) if (!s.has(c)) { s.add(c); q.push(c); } return s; };
  const admin = isAdmin(u);
  if (admin) return { all, members, kids, down, admin, teamVis: new Set(all.map((x) => x.id)), personVis: new Set(all.map((x) => x.id)), hidden: new Set<string>(), hiddenPerson: new Set<string>() };
  const mine = members.filter((m) => m.user_id === u.id);
  // 대표 12/21 2차: 직원끼리도 보이게(같은 부서·팀 동료 + 아래 부서·팀 사람별·합계). 다만 부서 줄기 안에서만 — 다른 부서·위 부서는 안 보임
  const personVis = down(mine.map((m) => m.team_id));
  const teamVis = new Set(personVis);
  // 아래에서 보면 안 되는 사람: 보이는 부서/팀의 '위'(조상) 부서/팀 구성원(겸직 포함)·대표·관리자
  const parentOf = new Map(all.map((x) => [x.id, x.parent_id]));
  const aboveOf = (vis: Set<string>) => { const a = new Set<string>(); for (const id of vis) { let p = parentOf.get(id) ?? null; let n = 0; while (p && n++ < 20) { if (!vis.has(p)) a.add(p); p = parentOf.get(p) ?? null; } } return a; };
  const hideBy = (above: Set<string>) => new Set(members.filter((m) => m.user_id !== u.id && (above.has(m.team_id) || m.role === 'owner' || m.role === 'admin')).map((m) => m.user_id));
  const hidden = hideBy(aboveOf(teamVis)); // 합계에서도 빼는 사람
  const hiddenPerson = hidden; // 사람별·합계 범위가 같아짐(2차) — 이름은 지연·연장 목록 권한 검사에서 그대로 씀
  return { all, members, kids, down, admin, teamVis, personVis, hidden, hiddenPerson };
}

type Row = { id: string; uid: string; due: string; status: string; cd: string | null; fin: string | null; waiting: boolean };
/** 사람별 · 달별 숫자 */
async function metricsFor(sql: Sql, tenant: string, ids: string[], from: string, to: string) {
  const out = new Map<string, Map<string, Metrics>>(); // 사람 → 달 → 숫자
  const delayed = new Map<string, Set<string>>(); // 사람|달 → 지연 업무(합계에서 같은 업무를 두 번 세지 않으려고)
  if (!ids.length) return { out, delayed };
  const today = todaySeoul();
  const base = await sql<Row[]>`
    select t.id, t.assignee_id as uid, t.due_date::text as due, t.status, ((t.completed_at at time zone 'Asia/Seoul')::date)::text as cd,
      (${finishedOnSql(sql)})::text as fin, ${waitingSql(sql)} as waiting
    from tasks t join org_units o on o.id = t.org_unit_id
    where o.tenant = ${tenant} and t.deleted_at is null and t.parent_id is null and t.assignee_id = any(${ids}::uuid[])
      and t.due_date >= ${from + '-01'}::date and t.due_date < ${to + '-01'}::date`;
  const baseIds = base.map((r) => r.id);
  const ledger = await sql<{ task_id: string; uid: string | null; due: string }[]>`
    select d.task_id, d.assignee_id as uid, d.due_date::text as due from task_delays d
    where d.tenant = ${tenant} and ((d.assignee_id = any(${ids}::uuid[]) and d.due_date >= ${from + '-01'}::date and d.due_date < ${to + '-01'}::date)
      ${baseIds.length ? sql`or d.task_id = any(${baseIds}::uuid[])` : sql``}) and not ${notLateLedgerSql(sql)}`;
  const get = (uid: string, m: string) => { let a = out.get(uid); if (!a) out.set(uid, (a = new Map())); let x = a.get(m); if (!x) a.set(m, (x = empty())); return x; };
  // 지연 한 건 = (업무, 그때 마감일). 처음 적힌 담당자 몫 — 담당이 바뀌어도 두 사람에게 겹쳐 세지 않음
  const owner = new Map<string, string | null>(); const ever = new Set<string>();
  for (const r of ledger) { owner.set(`${r.task_id}|${r.due}`, r.uid); ever.add(r.task_id); }
  for (const r of base) {
    const late = r.status === 'done' ? !!r.fin && r.fin > r.due : r.due < today && !r.waiting; // 12/22: 검토를 거친 업무는 검토 요청한 날로 · 마감 안에 검토 요청해 기다리는 중은 지연 아님
    if (late) { ever.add(r.id); if (!owner.has(`${r.id}|${r.due}`)) owner.set(`${r.id}|${r.due}`, r.uid); }
  }
  const inRange = (d: string) => d >= from + '-01' && d < to + '-01';
  for (const [k, uid] of owner) {
    const [tid, due] = k.split('|');
    if (!uid || !ids.includes(uid) || !inRange(due)) continue;
    const m = monthOf(due); get(uid, m).delays++;
    const dk = `${uid}|${m}`; let s = delayed.get(dk); if (!s) delayed.set(dk, (s = new Set())); s.add(tid);
  }
  for (const [dk, s] of delayed) { const [uid, m] = dk.split('|'); get(uid, m).delayedTasks = s.size; }
  for (const r of base) {
    const x = get(r.uid, monthOf(r.due)); x.total++;
    if (r.status === 'done') { x.done++; if (!r.cd) continue; /* 끝낸 시각이 없는 옛 업무는 준수율 계산에서 뺌 */ if (ever.has(r.id)) x.lateDone++; else x.onTime++; }
    else if (r.due < today && !r.waiting) x.overdueOpen++;
    else x.inProgress++;
  }
  // 대표 12/21 2차: 마감 연장(실제로 늦춘 것 — 바로 연장·승인된 요청). 원래 마감일이 든 달, 지금 담당자 몫. 본인이 늦춘 것은 따로
  const ext = await sql<{ uid: string; m: string; self: boolean }[]>`
    select t.assignee_id as uid, to_char(x.from_date, 'YYYY-MM') as m, x.requested_by = t.assignee_id as self
    from task_due_extensions x join tasks t on t.id = x.task_id join org_units o on o.id = t.org_unit_id
    where o.tenant = ${tenant} and t.parent_id is null and t.assignee_id = any(${ids}::uuid[]) and x.status in ('applied', 'approved') and x.from_date is not null
      and x.from_date >= ${from + '-01'}::date and x.from_date < ${to + '-01'}::date
      and (x.to_date + coalesce(x.to_time, time '23:59:59')) > (x.from_date + coalesce(x.from_time, time '23:59:59'))`;
  for (const r of ext) { const x = get(r.uid, r.m); x.extensions++; if (r.self) x.selfExtensions++; }
  for (const a of out.values()) for (const [m, x] of a) a.set(m, finish(x));
  return { out, delayed };
}
const sum = (xs: Metrics[], delayedTasks?: number) => { const t = xs.reduce((a, x) => ({ ...a, total: a.total + x.total, done: a.done + x.done, onTime: a.onTime + x.onTime, lateDone: a.lateDone + x.lateDone, overdueOpen: a.overdueOpen + x.overdueOpen, inProgress: a.inProgress + x.inProgress, delays: a.delays + x.delays, delayedTasks: a.delayedTasks + x.delayedTasks, extensions: a.extensions + x.extensions, selfExtensions: a.selfExtensions + x.selfExtensions }), empty()); return finish(delayedTasks === undefined ? t : { ...t, delayedTasks }); };

export async function performance(u: SessionUser, q: { month?: string | null; team?: string | null }) {
  const sql = db(); const tenant = tenantOf(u);
  const month = q.month ? q.month : todaySeoul().slice(0, 7);
  if (!MONTH.test(month)) throw badRequest('달 형식이 맞지 않습니다(예: 2026-12)');
  const from = prevMonth(month, 5), to = nextMonth(month); // 고른 달 포함 최근 6개월 추이
  const months = Array.from({ length: 6 }, (_, i) => prevMonth(month, 5 - i));
  const S = await scopeOf(u, sql);
  const canSeeOthers = S.admin || S.teamVis.size > 0;
  const team = q.team && S.teamVis.has(q.team) ? q.team : null; // 볼 수 없는 부서/팀 번호는 무시(하위가 상위를 못 봄)

  const usersIn = (id: string) => { const s = S.down([id]); return [...new Set(S.members.filter((m) => s.has(m.team_id) && !S.hidden.has(m.user_id)).map((m) => m.user_id))]; };
  const personIds = S.admin
    ? (await sql<{ id: string }[]>`select id from users where tenant = ${tenant} and status = 'active' and not coalesce(is_demo, false)`).map((r) => r.id)
    : [...new Set(S.members.filter((m) => S.personVis.has(m.team_id) && !S.hiddenPerson.has(m.user_id)).map((m) => m.user_id))];
  const teamIds = [...new Set([...S.teamVis].flatMap(usersIn))];
  const ids = [...new Set([u.id, ...personIds, ...teamIds])];
  const { out: M, delayed } = await metricsFor(sql, tenant, ids, from, to);
  const at = (uid: string, m: string) => M.get(uid)?.get(m) ?? finish(empty());
  /** 여러 사람 합계 — 지연 업무 수는 업무 기준으로 한 번만 */
  const total = (uids: string[], m: string) => { const s = new Set<string>(); for (const id of uids) for (const t of delayed.get(`${id}|${m}`) ?? []) s.add(t); return sum(uids.map((id) => at(id, m)), s.size); };

  const visible = S.all.filter((x) => S.teamVis.has(x.id));
  const depth = (x: Team) => { let d = 0; let p = x.parent_id; while (p && S.teamVis.has(p) && d < 8) { d++; p = S.all.find((y) => y.id === p)?.parent_id ?? null; } return d; };
  const teamsOut = visible.map((x) => { const us = usersIn(x.id); return { id: x.id, name: x.name, kind: x.kind, parentId: S.teamVis.has(x.parent_id ?? '') ? x.parent_id : null, depth: depth(x), people: us.length, personal: S.personVis.has(x.id), metrics: total(us, month) }; });
  const order: typeof teamsOut = []; const add = (pid: string | null) => { for (const x of teamsOut.filter((y) => y.parentId === pid).sort((a, b) => a.name.localeCompare(b.name, 'ko'))) { order.push(x); add(x.id); } }; add(null);

  const scopeIds = team ? usersIn(team) : S.admin ? personIds : teamIds;
  const canPerson = new Set(personIds);
  const names = canSeeOthers ? await sql<{ id: string; name: string; title: string | null }[]>`select id, name, title from users where id = any(${[...canPerson]}::uuid[]) and tenant = ${tenant} order by name` : [];
  const teamNames = (uid: string) => S.members.filter((m) => m.user_id === uid && S.teamVis.has(m.team_id)).map((m) => S.all.find((x) => x.id === m.team_id)?.name).filter(Boolean) as string[];
  const teamIdsOf = (uid: string) => S.members.filter((m) => m.user_id === uid && S.teamVis.has(m.team_id)).map((m) => m.team_id);
  const peopleOut = names.filter((p) => scopeIds.includes(p.id)).map((p) => ({ id: p.id, name: p.name, title: p.title, teams: teamNames(p.id), teamIds: teamIdsOf(p.id), metrics: at(p.id, month) }));
  return {
    month, months, today: todaySeoul(), canSeeOthers, admin: S.admin, team, teamPersonal: team ? S.personVis.has(team) : S.admin || S.personVis.size > 0,
    me: { metrics: at(u.id, month), trend: months.map((m) => ({ month: m, ...at(u.id, m) })) },
    scopeTrend: canSeeOthers ? months.map((m) => ({ month: m, ...total(scopeIds, m) })) : null,
    teams: order, people: peopleOut,
  };
}

/** 대표 12/21 2차: 마감 연장 목록(한 사람·한 달) — 몇 번, 누가, 왜. 볼 수 있는 사람·업무 기준은 지연 목록과 같음 */
export async function extensionList(u: SessionUser, userId: string, month: string) {
  if (!MONTH.test(month)) throw badRequest('달 형식이 맞지 않습니다');
  const sql = db(); const tenant = tenantOf(u);
  if (!(await canViewPerson(u, userId, sql))) return { items: [], capped: false };
  const rows = await sql<any[]>`
    select x.task_id, t.title, to_char(x.from_date, 'YYYY-MM-DD') as from_date, to_char(x.from_time, 'HH24:MI') as from_time,
      to_char(x.to_date, 'YYYY-MM-DD') as to_date, to_char(x.to_time, 'HH24:MI') as to_time, x.reason, x.status,
      x.requested_by = t.assignee_id as self, ru.name as by_name, du.name as decided_name, t.deleted_at is null as alive
    from task_due_extensions x join tasks t on t.id = x.task_id join org_units o on o.id = t.org_unit_id
      left join users ru on ru.id = x.requested_by and ru.tenant = ${tenant} left join users du on du.id = x.decided_by and du.tenant = ${tenant}
    where o.tenant = ${tenant} and t.parent_id is null and t.assignee_id = ${userId} and x.status in ('applied', 'approved') and x.from_date is not null
      and x.from_date >= ${month + '-01'}::date and x.from_date < ${nextMonth(month) + '-01'}::date
      and (x.to_date + coalesce(x.to_time, time '23:59:59')) > (x.from_date + coalesce(x.from_time, time '23:59:59'))
    order by x.from_date, x.created_at limit 301`;
  const capped = rows.length > 300; const list = rows.slice(0, 300);
  const tids = [...new Set(list.map((r) => r.task_id))];
  const canSee = new Set((tids.length ? await sql<{ id: string }[]>`select t.id from tasks t where t.id = any(${tids}::uuid[]) and ${taskVisibleSql(sql, u, await accessibleUnitIds(u, sql))}` : []).map((r) => r.id)); // 지운 업무도 원래 열람 권한으로
  const items = list.map((r) => {
    if (!canSee.has(r.task_id)) return { task_id: null, title: '(볼 권한이 없는 업무)', self: r.self, masked: true }; // 볼 수 없는 업무는 '연장 1회·본인 여부'만
    return { task_id: r.alive ? r.task_id : null, title: r.title, from: r.from_date, fromTime: r.from_time, to: r.to_date, toTime: r.to_time,
      reason: r.reason, self: r.self, by: r.by_name, approvedBy: r.status === 'approved' ? r.decided_name : null, alive: r.alive, masked: false };
  });
  return { items, capped };
}

/** 그 사람의 개인 숫자·목록을 볼 수 있나(본인·관리자·같은 부서 줄기 안 — 위 부서 사람·대표·관리자는 아래에서 안 보임) */
async function canViewPerson(u: SessionUser, userId: string, sql: Sql) {
  if (userId === u.id) return true;
  const S = await scopeOf(u, sql);
  if (S.admin) return (await sql`select 1 from users where id = ${userId} and tenant = ${tenantOf(u)} and status = 'active' and not coalesce(is_demo, false)`).length > 0;
  return S.members.some((m) => m.user_id === userId && S.personVis.has(m.team_id)) && !S.hiddenPerson.has(userId);
}

/** 지연 기록 목록(한 사람·한 달) — 본인, 또는 그 사람의 개인 숫자를 볼 수 있는 장·관리자만. 숫자와 같은 기준(저장된 기록 + 아직 안 적힌 지금 지연) */
export async function delayList(u: SessionUser, userId: string, month: string) {
  if (!MONTH.test(month)) throw badRequest('달 형식이 맞지 않습니다');
  const sql = db(); const tenant = tenantOf(u);
  if (!(await canViewPerson(u, userId, sql))) return { items: [], capped: false }; // 볼 수 없는 사람은 빈 목록(있는지도 알리지 않음)
  const lo = month + '-01', hi = nextMonth(month) + '-01', today = todaySeoul();
  const live = await sql<any[]>`select t.id as task_id, t.assignee_id, t.title, t.due_date::text as due, ((t.completed_at at time zone 'Asia/Seoul')::date)::text as completed_at
    from tasks t join org_units o on o.id = t.org_unit_id
    where o.tenant = ${tenant} and t.deleted_at is null and t.parent_id is null and t.assignee_id = ${userId} and t.due_date >= ${lo}::date and t.due_date < ${hi}::date
      and ((t.status <> 'done' and t.due_date < ${today}::date and not ${waitingSql(sql)}) or (t.status = 'done' and ${finishedOnSql(sql)} > t.due_date))`;
  const liveIds = live.map((r) => r.task_id);
  const ledger = await sql<any[]>`select d.task_id, d.assignee_id, d.title, d.due_date::text as due, ((d.completed_at at time zone 'Asia/Seoul')::date)::text as completed_at
    from task_delays d where d.tenant = ${tenant} and d.due_date >= ${lo}::date and d.due_date < ${hi}::date
      and (d.assignee_id = ${userId} ${liveIds.length ? sql`or d.task_id = any(${liveIds}::uuid[])` : sql``}) and not ${notLateLedgerSql(sql)}
    order by d.due_date limit 1000`;
  const seen = new Set(ledger.map((r) => `${r.task_id}|${r.due}`));
  const rows = [...ledger.filter((r) => r.assignee_id === userId), ...live.filter((r) => !seen.has(`${r.task_id}|${r.due}`))]
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
  const capped = rows.length > 300;
  const list = rows.slice(0, 300);
  const tids = [...new Set(list.map((r) => r.task_id))];
  const cur = tids.length ? await sql<any[]>`select t.id, t.deleted_at is null as alive, t.due_date::text as now_due, t.status, ((t.completed_at at time zone 'Asia/Seoul')::date)::text as done_on
    from tasks t join org_units o on o.id = t.org_unit_id where t.id = any(${tids}::uuid[]) and o.tenant = ${tenant}` : [];
  // 지연 업무 제목·지금 상태는 그 업무를 지금 볼 수 있을 때만(본인도 — 담당이 바뀌어 권한을 잃은 업무는 가림). 지운 업무 제목은 관리자만
  const canSee = new Set((tids.length ? await sql<{ id: string }[]>`select t.id from tasks t where t.id = any(${tids}::uuid[]) and ${taskVisibleSql(sql, u, await accessibleUnitIds(u, sql))}` : []).map((r) => r.id)); // 지운 업무도 원래 열람 권한으로
  const items = list.map((r) => {
    const c = cur.find((x) => x.id === r.task_id);
    const alive = !!c?.alive;
    const visible = canSee.has(r.task_id);
    if (!visible) return { task_id: null, title: '(볼 권한이 없는 업무)', due: r.due, masked: true }; // 그때 마감일만
    return { task_id: alive ? r.task_id : null, title: r.title, due: r.due, alive, now_due: alive ? c.now_due : null,
      done_on: alive ? (c.status === 'done' ? c.done_on : null) : r.completed_at };
  });
  return { items, capped };
}
