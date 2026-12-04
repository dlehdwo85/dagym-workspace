import { db, type Sql } from './db';
import { forbidden, notFound } from './errors';
import { ROLE_RANK, tenantOf, type SessionUser } from './types';
import type { CapacityKey } from './terms';

export const isAdmin = (u: SessionUser) => u.role === 'owner' || u.role === 'admin';
export const atLeast = (u: SessionUser, role: keyof typeof ROLE_RANK) => ROLE_RANK[u.role] >= ROLE_RANK[role];

export function requireAdmin(u: SessionUser) {
  if (!isAdmin(u)) throw forbidden('관리자만 사용할 수 있는 기능입니다');
}

/**
 * 사용자가 접근 가능한 조직 단위 id 목록. 소속 단위와 그 하위 단위 전체가 포함된다.
 * V15: 대표·본사 관리자도 "전체"(null)가 아니라 **자기 회사(tenant)의 조직 전체** 목록 — 공개 가입한 다른 회사 데이터가 절대 섞이지 않게.
 * (반환 타입의 null 은 예전 호출부 호환용으로만 남겨 둠 — 이제 돌려주지 않는다)
 */
/**
 * 로컬 10/19(대표) 팀 격리: 격리 팀(teams.isolated) 구성원(대표·관리자 제외)은 '회사 안의 작은 회사' —
 * 자기 팀(하위 팀 포함)과 자기에게 배정·요청·참여한 것만 보고, 본사(다른 부서)의 업무·일정·사람·자료는 404. mates = 같은 격리 팀 사람들.
 * 업무·일정·사람·자료·메시지·AI 도구가 모두 이 함수와 accessibleUnitIds(격리면 빈 목록)를 거친다.
 */
export type TeamScope = { isolated: boolean; teamIds: string[]; mates: string[] };
export async function teamScope(u: SessionUser, sql: Sql = db()): Promise<TeamScope> {
  if (isAdmin(u) || u.isDemo) return { isolated: false, teamIds: [], mates: [] };
  const teams = await sql<{ id: string }[]>`with recursive d as (
      select t.id from teams t join team_members m on m.team_id = t.id where m.user_id = ${u.id} and t.isolated and not t.archived and t.tenant = ${tenantOf(u)}
      union select c.id from teams c join d on c.parent_id = d.id where not c.archived
    ) select id from d`;
  if (!teams.length) return { isolated: false, teamIds: [], mates: [] };
  const ids = teams.map((r) => r.id);
  const mates = await sql<{ id: string }[]>`select distinct m.user_id as id from team_members m join users us on us.id = m.user_id
    where m.team_id = any(${ids}::uuid[]) and us.status = 'active' and us.id <> ${u.id}`;
  return { isolated: true, teamIds: ids, mates: mates.map((r) => r.id) };
}
/** 내가 속한 팀 + 하위 팀(관리자는 회사 모든 팀) — 팀 캘린더·팀 대화방 조건 */
export function myTeamsSql(sql: Sql, u: SessionUser) {
  if (isAdmin(u)) return sql`select id from teams where tenant = ${tenantOf(u)} and not archived`;
  // union 뒤에 with recursive 를 바로 쓸 수 없어 하위 팀은 괄호 안 서브쿼리로
  return sql`select m.team_id as id from team_members m join teams t0 on t0.id = m.team_id where m.user_id = ${u.id} and not t0.archived and t0.tenant = ${tenantOf(u)} union select s.id from (${subTeamsSql(sql, u)}) s`;
}

/** 소속 조직(하위 포함) — 쓰기(업무 만들 조직) 판단용. 격리와 무관 */
export async function membershipUnitIds(u: SessionUser, sql: Sql = db()): Promise<string[] | null> {
  if (isAdmin(u)) return (await sql<{ id: string }[]>`select id from org_units where tenant = ${tenantOf(u)}`).map((r) => r.id);
  const rows = await sql<{ id: string }[]>`
    with recursive t as (
      select o.id from org_units o join memberships m on m.org_unit_id = o.id where m.user_id = ${u.id} and o.tenant = ${tenantOf(u)}
      union
      select c.id from org_units c join t on c.parent_id = t.id where c.tenant = ${tenantOf(u)}
    ) select id from t`;
  return rows.map((r) => r.id);
}
/** 보이는 조직 — 격리 팀 구성원은 빈 목록(조직 단위로는 아무것도 안 보임, 팀·본인 것만) */
export async function accessibleUnitIds(u: SessionUser, sql: Sql = db()): Promise<string[] | null> {
  if (isAdmin(u)) return (await sql<{ id: string }[]>`select id from org_units where tenant = ${tenantOf(u)}`).map((r) => r.id);
  if ((await teamScope(u, sql)).isolated) return [];
  const rows = await sql<{ id: string }[]>`
    with recursive t as (
      select o.id from org_units o join memberships m on m.org_unit_id = o.id where m.user_id = ${u.id} and o.tenant = ${tenantOf(u)}
      union
      select c.id from org_units c join t on c.parent_id = t.id where c.tenant = ${tenantOf(u)}
    ) select id from t`;
  return rows.map((r) => r.id);
}

/**
 * 메뉴 권한 단계를 SQL 안에서 (사람별 예외 → 속한 부서·팀 권한 묶음 중 높은 쪽 → 등급 설정 → 기본값). 동기 함수(taskVisibleSql)에서 쓰려고.
 * #216 2단계: menuPerms.resolveLevel 과 같은 규칙 — 묶음 없는 팀·묶음에 없는 메뉴 = 역할 기본, 대표·관리자는 묶음을 타지 않는다
 */
function menuLevelSql(sql: Sql, u: SessionUser, menu: string, def: string) {
  const role = () => sql`coalesce((select level from menu_role_perms_t where tenant = ${tenantOf(u)} and menu = ${menu} and role = ${u.role}), ${def})`;
  if (u.role === 'owner' || u.role === 'admin') return sql`coalesce((select level from menu_user_perms where menu = ${menu} and user_id = ${u.id}), ${role()})`;
  return sql`coalesce((select level from menu_user_perms where menu = ${menu} and user_id = ${u.id}),
    (select mlx.lv from (select coalesce(mlb.levels->>${menu}, ${role()}) as lv from team_members mlm
        join teams mlt on mlt.id = mlm.team_id and not mlt.archived and mlt.tenant = ${tenantOf(u)}
        left join perm_bundles mlb on mlb.id = mlt.bundle_id and not mlb.archived where mlm.user_id = ${u.id}) mlx
      order by case mlx.lv when 'delete' then 3 when 'edit' then 2 when 'view' then 1 when 'use' then 1 else 0 end desc limit 1),
    ${role()})`;
}
const TEAM_DEF: Record<string, [string, string]> = { owner: ['edit', 'edit'], admin: ['edit', 'edit'], dept_lead: ['view', 'none'], site_manager: ['view', 'none'], staff: ['view', 'none'] };

/** 업무 조회 가능 조건 (tasks 별칭 t 기준)
 * V14 8번: 팀 업무(team_id)는 소속(현장)이 아니라 팀으로 — 팀원("팀 업무" 조회 이상) · "다른 팀 업무 보기" 권한자만. 본인이 담당·요청·만든·참여한 업무는 항상 */
/**
 * #1129(대표 11/23): 회사 공개 방식 — tenants.share_mode('team' 기본 = 지금 동작 · 'company' = 회사 전체 공유),
 * 항목마다 share(null = 회사 설정 따름 · 'team' · 'company'). 회사 전체 공유가 되는 업무: 같은 회사 부서 업무 또는 격리 아닌 팀 업무.
 * 격리 팀 구성원은 넓어지지 않는다(자기 팀만), 데모 조직 업무는 섞지 않는다.
 */
export function companyShareTaskSql(sql: Sql, u: SessionUser) {
  return sql`(coalesce(t.share, (select tn.share_mode from tenants tn where tn.id = ${tenantOf(u)})) = 'company'
    and not ${isolatedSql(sql, u)} and not ${ownOnlySql(sql, u)}
    and ((t.team_id is null and exists (select 1 from org_units cu where cu.id = t.org_unit_id and cu.tenant = ${tenantOf(u)} and not cu.is_demo))
      or (t.team_id is not null and exists (select 1 from teams ct where ct.id = t.team_id and ct.tenant = ${tenantOf(u)} and not ct.isolated and not ct.archived))))`;
}
/**
 * #184(대표 12/04) 회사 설정 '직원은 자기 부서·팀 업무만 봄(본사·상위는 아래를 봄)' — tenants.staff_own_only 가 켜져 있고 **내가 본사 사람이 아닐 때** 참.
 * 참이면 ① 본사 조직(type='hq')에 놓인 '팀 없는 업무'의 조직 단위 길(조직이 하나뿐인 회사는 전 직원에게 보이던 길) ② 회사 전체 공유 길이 닫힌다.
 * 그대로인 것: 자기 부서·팀(하위 포함) 업무, 자기 현장·지점 조직의 업무, 자기가 맡거나 요청·참여한 업무, 팀장 길, '모든 팀'·팀별 보기처럼 권한으로 준 보기.
 * 본사 사람 = 본사 부서(kind='hq') 구성원, 또는 조직이 둘 이상인 회사의 본사 조직 구성원(admin.hqPeople 과 같은 기준). 대표·관리자는 이 함수를 타지 않는다(전체).
 */
export function ownOnlySql(sql: Sql, u: SessionUser) {
  if (isAdmin(u)) return sql`false`; // 대표·관리자는 늘 회사 전체(조직 목록이 null 이 아니라 전체 목록으로 오므로 여기서 뺀다)
  const tn = tenantOf(u);
  return sql`(coalesce((select oo.staff_own_only from tenants oo where oo.id = ${tn}), false)
    and not exists (select 1 from team_members ohm join teams oht on oht.id = ohm.team_id where ohm.user_id = ${u.id} and oht.kind = 'hq' and not oht.archived and oht.tenant = ${tn})
    and not (exists (select 1 from memberships omh join org_units ooh on ooh.id = omh.org_unit_id where omh.user_id = ${u.id} and ooh.type = 'hq' and ooh.tenant = ${tn})
      and (select count(*) from org_units oo2 where oo2.tenant = ${tn} and oo2.active and not oo2.is_demo) > 1))`;
}
/** #184: 이 업무가 놓인 조직이 본사 조직인지(별칭 t = tasks) */
const hqUnitTaskSql = (sql: Sql) => sql`exists (select 1 from org_units hqo where hqo.id = t.org_unit_id and hqo.type = 'hq')`;
export function taskVisibleSql(sql: Sql, u: SessionUser, units: string[] | null) {
  // 대표·본사 관리자(전체)에게도 앱 심사용 데모 조직 업무는 섞지 않는다
  if (units === null) return sql`not exists (select 1 from org_units dz where dz.id = t.org_unit_id and dz.is_demo)`;
  return sql`(
    (t.team_id is null and t.org_unit_id = any(${units}::uuid[]) and not (${hqUnitTaskSql(sql)} and ${ownOnlySql(sql, u)}))
    or (t.team_id is not null and ${teamSeenSql(sql, u, sql`t.team_id`)})
    -- P2 조직 개편(대표 10/26): '함께하는 부서'(task_teams)를 붙인 업무는 그 부서(팀)를 볼 수 있는 사람(구성원·위 단위·전체/지정 보기)도 본다
    or exists (select 1 from task_teams ctt where ctt.task_id = t.id and ${teamSeenSql(sql, u, sql`ctt.team_id`)})
    or t.assignee_id = ${u.id}
    or exists (select 1 from task_assignees tas where tas.task_id = t.id and tas.user_id = ${u.id})
    or t.created_by = ${u.id}
    or ${leadOfInvolvedSql(sql, u)}
    or t.requested_by = ${u.id}
    or exists (select 1 from task_collaborators tc where tc.task_id = t.id and tc.user_id = ${u.id})
    or exists (select 1 from task_checklist_items ci where ci.task_id = t.id and ci.assignee_id = ${u.id})
    or ${companyShareTaskSql(sql, u)}
    or ${siteLeadSeesHqTaskSql(sql, u, units)}
  )`;
}
/**
 * 대표 12/04 '본사가 현장 직원에게 준 업무를 팀장이 볼 수 있게': 내가 관리자(현장 관리자 이상)로 있는 **본사 아닌 조직**의 구성원이 담당(공동 담당 포함)이고,
 * 요청자(없으면 만든 사람)가 본사 사람인 업무 — 업무가 본사 조직·본사 부서에 놓여 있어도 그 현장 관리자에게 보인다(보기·댓글만, 수정 권한은 그대로).
 * 본사 사람 = 본사 조직(type='hq')·본사 부서(kind='hq') 구성원 또는 대표·관리자. 조직이 하나뿐인 회사는 '본사 아닌 조직'이 없어 해당 없음. 격리 팀원에게는 넓어지지 않음.
 * (부서·팀 구조의 팀장은 leadOfInvolvedSql 로 이미 봄)
 */
export function siteLeadSeesHqTaskSql(sql: Sql, u: SessionUser, units: string[]) {
  if (!atLeast(u, 'site_manager') || !units.length) return sql`false`;
  const tn = tenantOf(u);
  return sql`(not ${isolatedSql(sql, u)}
    and exists (select 1 from memberships sm join org_units su on su.id = sm.org_unit_id
      where sm.org_unit_id = any(${units}::uuid[]) and su.type <> 'hq' and su.tenant = ${tn} and sm.user_id <> ${u.id}
        and (sm.user_id = t.assignee_id or exists (select 1 from task_assignees sx where sx.task_id = t.id and sx.user_id = sm.user_id)))
    and exists (select 1 from users ru where ru.id = coalesce(t.requested_by, t.created_by) and ru.tenant = ${tn} and (ru.role in ('owner', 'admin')
      or exists (select 1 from memberships rm join org_units ro on ro.id = rm.org_unit_id where rm.user_id = ru.id and ro.type = 'hq' and ro.tenant = ${tn})
      or exists (select 1 from team_members rt join teams rk on rk.id = rt.team_id where rt.user_id = ru.id and rk.kind = 'hq' and not rk.archived and rk.tenant = ${tn}))))`;
}

/**
 * 이 부서·팀(teamCol) 업무를 볼 수 있는지 — 같은 회사 · 구성원('팀 업무' 조회 이상) · 위 단위 구성원(위는 아래를 봄, 아래는 위를 못 봄) ·
 * '팀 업무 보기' 전체(team_tasks_all) 또는 지정 팀(team_view_grants) — 격리 팀원은 자기 팀만(넓어지지 않음)
 */
function teamSeenSql(sql: Sql, u: SessionUser, teamCol: ReturnType<Sql>) {
  const [dTeam, dAll] = TEAM_DEF[u.role] ?? ['view', 'none'];
  return sql`(exists (select 1 from teams tt where tt.id = ${teamCol} and tt.tenant = ${tenantOf(u)}) and (
      (${menuLevelSql(sql, u, 'team_tasks', dTeam)} <> 'none' and exists (select 1 from team_members tm where tm.team_id = ${teamCol} and tm.user_id = ${u.id}))
      or ${teamCol} in (${subTeamsSql(sql, u)})
      or (not ${isolatedSql(sql, u)} and (${menuLevelSql(sql, u, 'team_tasks_all', dAll)} <> 'none' or ${teamCol} in (select g.team_id from team_view_grants g where g.user_id = ${u.id})))))`;
}
/** 격리 팀('회사 안의 작은 회사') 구성원인지 — 동기 SQL 조건용 */
export function isolatedSql(sql: Sql, u: SessionUser) {
  return sql`exists (select 1 from teams ti join team_members mi on mi.team_id = ti.id where mi.user_id = ${u.id} and ti.isolated and not ti.archived and ti.tenant = ${tenantOf(u)})`;
}
/** 부서(팀) 업무 환경(대표 10/16): 부서장(팀장)은 자기 부서원(하위 부서 포함)이 담당·요청한 업무를 본다 — 부서 간 협업 업무는 참여자와 양쪽 부서장에게만 */
export function leadOfInvolvedSql(sql: Sql, u: SessionUser) {
  return sql`exists (
    with recursive lt as (
      select lm.team_id as id from team_members lm join teams lt0 on lt0.id = lm.team_id where lm.user_id = ${u.id} and lm.is_lead and not lt0.archived and lt0.tenant = ${tenantOf(u)}
      union select c.id from teams c join lt on c.parent_id = lt.id where not c.archived
    ) select 1 from team_members pm where pm.team_id in (select id from lt) and (pm.user_id in (t.assignee_id, t.requested_by)
      or exists (select 1 from task_assignees lta where lta.task_id = t.id and lta.user_id = pm.user_id)))`;
}
/** R-16: 내가 속한 팀의 하위 팀들(자식·손자…) — 상위 팀 구성원은 하위 팀 업무 전체 권한 */
export function subTeamsSql(sql: Sql, u: SessionUser) {
  return sql`with recursive d as (
      select c.id from teams c join team_members m on m.team_id = c.parent_id and m.user_id = ${u.id} where c.tenant = ${tenantOf(u)} and not c.archived
      union select c.id from teams c join d on c.parent_id = d.id where not c.archived
    ) select id from d`;
}
/** V14 8번: 이 사용자가 팀 업무에 갖는 단계 (none/view/edit) */
export async function teamTaskLevel(u: SessionUser, teamId: string, sql: Sql = db()) {
  const [tm] = await sql<{ tenant: string }[]>`select tenant from teams where id = ${teamId}`;
  if (!tm || tm.tenant !== tenantOf(u)) return 'none'; // 다른 회사 팀
  if (isAdmin(u)) return 'edit';
  if ((await sql`select 1 from (${subTeamsSql(sql, u)}) s where s.id = ${teamId}`).length) return 'edit'; // R-16 상위 팀
  const { menuLevel } = await import('./menuPerms');
  const [m] = await sql<{ is_lead: boolean }[]>`select is_lead from team_members where team_id = ${teamId} and user_id = ${u.id}`;
  const rank: Record<string, number> = { none: 0, view: 1, edit: 2 };
  const own = m ? await menuLevel(u, 'team_tasks', sql) : 'none';
  const mine = m?.is_lead && rank[own] >= 1 ? 'edit' : own; // 팀장은 조회 이상이면 자기 팀 편집
  if ((await teamScope(u, sql)).isolated) return mine; // 격리 팀원은 자기 팀만
  const all = await menuLevel(u, 'team_tasks_all', sql);
  const granted = (await sql`select 1 from team_view_grants where user_id = ${u.id} and team_id = ${teamId}`).length ? 'view' : 'none'; // 지정 팀은 조회
  const wide = rank[all] > rank[granted] ? all : granted;
  return rank[wide] > rank[mine] ? wide : mine;
}

export interface TaskAccessRow {
  id: string;
  org_unit_id: string;
  assignee_id: string | null;
  created_by: string;
  project_id: string | null;
  requested_by?: string | null;
  team_id?: string | null;
}

export interface TaskPerms {
  view: boolean;
  edit: boolean; // 내용·일정·담당자 변경
  approve: boolean; // 최종 완료 확인
  delete: boolean;
  /** #475 공동 담당(주 담당 외) — 보기·내용 수정·'내 몫 완료' */
  co?: boolean;
  /** 334차(대표 11/02 16:4x·17:0x '대표자 지시 혹은 팀장 등 관리자급'): 담당자 전원이 [내 몫 완료]를 누르기 전에도 [완료]로 끝낼 수 있는 자격 — 요청자(지시자)·관리자(현장 관리자 이상·대표)·부서장·팀장(팀 업무). 없으면 null */
  /* 범용화 2단계(G-68): 이 값은 '자격 키'(기록·알림에도 이 값으로 남음) — 화면에 보일 이름은 terms.capacity[키] */
  finish?: Extract<CapacityKey, '요청자' | '관리자' | '부서장' | '팀장'> | null;
  /** 365차 #988(대표 11/05): 승인 없이 마감을 바로 바꿀 수 있는 사람(사유 필수·기록·알림) — 요청자·대표·부서장(자기 부서원이 담당·요청)·팀장(팀 업무). 일반 관리자는 빠짐(대표 확인 중) */
  dueNow?: Extract<CapacityKey, '요청자' | '대표' | '부서장' | '팀장'> | null;
}

export async function taskPerms(u: SessionUser, t: TaskAccessRow, sql: Sql = db()): Promise<TaskPerms> {
  const units = await accessibleUnitIds(u, sql);
  // #184: '직원은 자기 부서·팀만'이 켜진 회사의 (본사 사람이 아닌) 직원에게 본사 조직의 팀 없는 업무는 조직 단위로 열리지 않는다(목록 기준 taskVisibleSql 과 같게)
  const ownHidden = units !== null && !t.team_id && units.includes(t.org_unit_id)
    && (await sql`select 1 from tasks t where t.id = ${t.id} and ${hqUnitTaskSql(sql)} and ${ownOnlySql(sql, u)}`).length > 0;
  const inUnit = units === null || (units.includes(t.org_unit_id) && !ownHidden);
  const isCollab =
    (await sql`select 1 from task_collaborators where task_id = ${t.id} and user_id = ${u.id}`).length > 0
    || (await sql`select 1 from task_checklist_items where task_id = ${t.id} and assignee_id = ${u.id} limit 1`).length > 0; // R-15 6번 항목 담당자도 참여자
  // #429 결재선 결재자(지정 사람·소속 장으로 정해진 사람·결재한 사람)와 그 대결 대리인(오늘 부재)은 다른 부서·격리 팀 업무여도 결재 업무를 본다
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  const isApprover = (await sql`select 1 from task_approvals a where a.task_id = ${t.id} and (a.approver_user_id = ${u.id} or a.decided_by = ${u.id}
      or exists (select 1 from user_settings s where s.user_id = a.approver_user_id and s.away_deputy_id = ${u.id} and s.away_from <= ${today} and s.away_to >= ${today})) limit 1`).length > 0;
  const isCo = t.assignee_id !== u.id && (await sql`select 1 from task_assignees where task_id = ${t.id} and user_id = ${u.id}`).length > 0; // #475 공동 담당
  const involved = t.assignee_id === u.id || isCo || t.created_by === u.id || isCollab || (!!t.requested_by && t.requested_by === u.id) || isApprover;
  // V14 50(대표 결정): 내용·일정 수정 = 요청자(없으면 만든 사람)·담당자 2명만(대표·관리자·협업자·같은 팀은 보기·댓글·첨부 올리기만),
  // 담당자 변경·삭제 = 요청자만, 상태·검토 승인은 tasks.updateTask 에서 담당자(검토는 검토 담당자)만
  const requester = t.requested_by ?? t.created_by;
  const edit = t.assignee_id === u.id || isCo || requester === u.id;
  const del = requester === u.id;
  // 부서장: 자기 부서원이 담당·요청한 업무(부서 간 협업 포함)
  const deptLead = (await sql`select 1 from tasks t where t.id = ${t.id} and ${leadOfInvolvedSql(sql, u)}`).length > 0;
  // 334차: 요청자·관리자급의 [완료] 자격(상태 '완료'만 — 내용·일정·다른 상태는 위 규칙 그대로)
  const finish: TaskPerms['finish'] = requester === u.id ? '요청자' : isAdmin(u) || (inUnit && atLeast(u, 'site_manager')) ? '관리자' : deptLead ? '부서장' : null;
  const dueNow: TaskPerms['dueNow'] = requester === u.id ? '요청자' : u.role === 'owner' ? '대표' : deptLead ? '부서장' : null;
  // P2 조직 개편: 함께하는 부서(task_teams)를 볼 수 있는 사람은 보기·댓글(수정은 위 규칙 그대로)
  let collabSeen = false;
  for (const r of await sql<{ team_id: string }[]>`select team_id from task_teams where task_id = ${t.id}`) {
    if ((await teamTaskLevel(u, r.team_id, sql)) !== 'none') { collabSeen = true; break; }
  }
  // #1129 회사 전체 공유(회사 설정 또는 이 업무만) — 보기·댓글만 넓어짐(수정은 위 규칙 그대로)
  // 대표 12/04: 본사가 내 현장 직원에게 준 업무는 현장 관리자도 봄(보기만)
  const companyShared = async () => (await sql`select 1 from tasks t where t.id = ${t.id} and (${companyShareTaskSql(sql, u)} or ${units === null ? sql`false` : siteLeadSeesHqTaskSql(sql, u, units)})`).length > 0;
  if (t.team_id) { // V14 8번 팀 업무: 보기는 팀 권한, 수정은 위 규칙
    const lv = await teamTaskLevel(u, t.team_id, sql);
    const [lead] = await sql`select 1 from team_members where team_id = ${t.team_id} and user_id = ${u.id} and is_lead`;
    const teamManager = isAdmin(u) || (!!lead && lv === 'edit');
    return { view: lv !== 'none' || involved || deptLead || collabSeen || (await companyShared()), edit, approve: teamManager || (inUnit && atLeast(u, 'site_manager')), delete: del, co: isCo, finish: finish ?? (lead ? '팀장' : null), dueNow: dueNow ?? (lead ? '팀장' : null) };
  }
  const manager = inUnit && atLeast(u, 'site_manager');
  return { view: inUnit || involved || deptLead || collabSeen || (await companyShared()), edit, approve: manager, delete: del, co: isCo, finish, dueNow };
}
/**
 * #182(12/04 보안): 업무 상세를 열 수 있는 기준(taskPerms.view)을 SQL 로 — 목록 기준(taskVisibleSql) + 결재선 결재자·대결 대리인(상세만 열리는 길). 별칭 t = tasks.
 * 업무 목록이 아닌 화면(연락처·견적·영업·대화방 목록·업무 상세의 상위·선행 업무)이 남의 업무 이름을 내보내기 전에 이 기준으로 거른다
 */
export function taskSeenSql(sql: Sql, u: SessionUser, units: string[] | null) {
  // 결재자 = 지정된 사람·결재한 사람·오늘 부재인 결재자의 대결 대리인(taskPerms 의 isApprover 와 같은 조건)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  return sql`(${taskVisibleSql(sql, u, units)} or exists (select 1 from task_approvals tap where tap.task_id = t.id and (tap.approver_user_id = ${u.id} or tap.decided_by = ${u.id}
    or exists (select 1 from user_settings tas2 where tas2.user_id = tap.approver_user_id and tas2.away_deputy_id = ${u.id} and tas2.away_from <= ${today} and tas2.away_to >= ${today}))))`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID_RE.test(s);

/** #182: 여러 업무 id 가운데 이 사용자가 볼 수 있는 것만(같은 회사 · 지운 것 빼고) */
export async function visibleTaskIds(u: SessionUser, ids: (string | null | undefined)[], sql: Sql = db()): Promise<Set<string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x && isUuid(x)))];
  if (!list.length) return new Set();
  const units = await accessibleUnitIds(u, sql);
  const rows = await sql<{ id: string }[]>`select t.id from tasks t join org_units vo on vo.id = t.org_unit_id
    where t.id = any(${list}::uuid[]) and t.deleted_at is null and vo.tenant = ${tenantOf(u)} and ${taskSeenSql(sql, u, units)}`;
  return new Set(rows.map((r) => r.id));
}

export async function loadTaskForUser(u: SessionUser, taskId: string, sql: Sql = db()) {
  if (!isUuid(taskId)) throw notFound('업무를 찾을 수 없습니다');
  const rows = await sql<TaskAccessRow[]>`
    select id, org_unit_id, assignee_id, created_by, project_id, requested_by, team_id from tasks where id = ${taskId} and deleted_at is null`;
  const t = rows[0];
  if (!t) throw notFound('업무를 찾을 수 없습니다');
  const perms = await taskPerms(u, t, sql);
  // 존재 여부를 노출하지 않기 위해 권한 없음도 404
  if (!perms.view) throw notFound('업무를 찾을 수 없습니다');
  return { task: t, perms };
}

export async function assertUnitAccess(u: SessionUser, unitId: string, sql: Sql = db()) {
  const units = await membershipUnitIds(u, sql); // 격리 팀 구성원도 자기 소속 조직에 업무는 만든다
  if (units !== null && !units.includes(unitId)) throw forbidden('해당 조직에 대한 권한이 없습니다');
}

/** 캘린더 접근: 회사(전원 조회, 관리자 편집) / 조직(소속 조회, 소속 관리자 이상 또는 소속원 편집) / 개인(본인) */
export interface CalendarRow {
  id: string;
  type: 'company' | 'org_unit' | 'personal' | 'team';
  org_unit_id: string | null;
  owner_user_id: string | null;
  team_id?: string | null;
}

export async function calendarPerms(u: SessionUser, c: CalendarRow, units?: string[] | null) {
  units = units === undefined ? await accessibleUnitIds(u) : units;
  if (c.type === 'company') { const mine = ((c as any).tenant ?? 'default') === tenantOf(u); return { view: mine, edit: mine && atLeast(u, 'dept_lead') }; }
  if (c.type === 'personal') return { view: c.owner_user_id === u.id, edit: c.owner_user_id === u.id };
  // 팀 일정(로컬 10/19): 팀장·부서(상위) 구성원·본사 = 편집, 팀원 = 조회
  if (c.type === 'team') { const lvl = c.team_id ? await teamTaskLevel(u, c.team_id) : 'none'; return { view: lvl !== 'none', edit: lvl === 'edit' }; }
  const inUnit = units === null || (c.org_unit_id !== null && units.includes(c.org_unit_id));
  return { view: inUnit, edit: inUnit };
}

export async function visibleCalendars(u: SessionUser, sql: Sql = db()) {
  const units = await accessibleUnitIds(u, sql);
  const sc = await teamScope(u, sql);
  const rows = await sql<(CalendarRow & { name: string; color: string; unit_name: string | null; brand_id: string | null })[]>`
    select c.id, c.type, c.org_unit_id, c.owner_user_id, c.team_id, c.name, c.color, coalesce(o.name, tm.name) as unit_name, o.brand_id, c.tenant
    from calendars c left join org_units o on o.id = c.org_unit_id left join teams tm on tm.id = c.team_id
    where (c.type = 'company' and c.tenant = ${tenantOf(u)} and ${sc.isolated ? sql`false` : sql`true`})
       or (c.type = 'personal' and c.owner_user_id = ${u.id})
       or (c.type = 'org_unit' and ${units === null ? sql`not exists (select 1 from org_units dz where dz.id = c.org_unit_id and dz.is_demo)` : sql`c.org_unit_id = any(${units}::uuid[])`})
       or (c.type = 'team' and c.team_id in (${myTeamsSql(sql, u)}))
    order by case c.type when 'personal' then 0 when 'company' then 1 else 2 end, c.name`;
  return Promise.all(rows.map(async (c) => ({ ...c, perms: await calendarPerms(u, c, units) })));
}

export async function ensurePersonalCalendar(userId: string, name: string, sql: Sql = db()) {
  const r = await sql<{ id: string }[]>`
    insert into calendars (type, owner_user_id, name, color, tenant) values ('personal', ${userId}, ${name + ' 개인 일정'}, '#7c3aed', coalesce((select tenant from users where id = ${userId}), 'default'))
    on conflict (owner_user_id) where type = 'personal' do update set name = calendars.name
    returning id`;
  return r[0].id;
}

/** 체험 계정이면 막는다 (설정 변경·초대·첨부·외부 연동 등) */
export function denyDemo(u: SessionUser) {
  if (u.isDemo) throw forbidden('체험 계정에서는 사용할 수 없는 기능입니다');
}
/** #192 시험 회사 1회용 로그인 링크로 들어온 세션이면 막는다 — 회사 내보내기·결제·회사/계정 삭제·로그인 수단(소셜 연결·2단계) 바꾸기 */
export function denyTestLink(u: SessionUser) {
  if (u.testLink) throw forbidden('시험 로그인 중에는 할 수 없습니다');
}
