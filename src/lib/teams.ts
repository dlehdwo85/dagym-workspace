import { z } from 'zod';
import { db, type Sql } from './db';
import { badRequest, forbidden, notFound } from './errors';
import { audit } from './log';
import { requireMenu } from './menuPerms';
import { todaySeoul } from './time';
import { GENERIC_ORG, KIND_LABEL, LEAD_TITLE, ORG_KINDS, ORG_SHAPES, PARENT_KINDS, canParent, eulReul, topAllowed, type OrgKind, type OrgShapeKey } from './orgKinds';
import { applyShape } from './termsServer';
import type { SessionUser } from './types';

/**
 * V14 8번 팀: 조직 구성(org_units — 본사·지점·현장, 데이터 접근 범위)과 별개인 업무 묶음(마케팅팀·운영팀…).
 * 한 사람이 여러 팀, 팀장 1명 이상. 팀을 만들면 팀 대화방이 자동으로 생기고 팀원이 바뀌면 대화방 멤버도 맞춘다.
 * 팀 관리 = 메뉴 권한 "사용자 관리"(조회/편집). 팀 업무 열람·편집 = "팀 업무"·"다른 팀 업무 보기"(access.ts).
 */
import { tenantOf } from './types';

export async function listTeams(u: SessionUser) {
  const sql = db();
  // 대표 10/20 15:15 재정비: 트리(부서 › 하위 부서 › 팀) — path(경로 "영업부 › 영업1팀")·depth 로 들여쓰기, 경로순 정렬
  const teams = await sql`with recursive tr as (
      select t.id, t.name::text as path, 0 as depth, t.name::text as sort_key from teams t where t.tenant = ${tenantOf(u)} and not t.archived and t.parent_id is null
      union all select c.id, tr.path || ' › ' || c.name, tr.depth + 1, tr.sort_key || '/' || c.name from teams c join tr on c.parent_id = tr.id where not c.archived)
    select t.id, t.name, t.color, t.parent_id, t.kind, t.isolated, t.default_spaces, (select p.name from teams p where p.id = t.parent_id) as parent_name, tr.path, tr.depth,
      t.bundle_id, (select b.name from perm_bundles b where b.id = t.bundle_id and not b.archived) as bundle_name, -- #216 2단계 권한 묶음
      nullif(left(tr.path, greatest(length(tr.path) - length(t.name) - 3, 0)), '') as parent_path,
      coalesce(json_agg(json_build_object('id', us.id, 'name', us.name, 'title', us.title, 'lead', m.is_lead, 'primary', m.is_primary) order by m.is_lead desc, us.name) filter (where us.id is not null), '[]') as members,
      bool_or(m.user_id = ${u.id}) as mine, bool_or(m.user_id = ${u.id} and m.is_lead) as i_lead,
      (select id from chat_rooms r where r.team_id = t.id) as room_id
    from teams t join tr on tr.id = t.id left join team_members m on m.team_id = t.id left join users us on us.id = m.user_id and us.status = 'active'
    where t.tenant = ${tenantOf(u)} and not t.archived group by t.id, tr.path, tr.depth, tr.sort_key order by tr.sort_key`;
  // 대표 10/20 4): 업무 화면 팀 칩 — 이 사람이 업무를 볼 수 있는 팀(관리자 전체 · 자기 팀(팀 업무 조회 이상) · 하위 팀 · 격리 아니면 다른 팀 전체 권한 또는 지정 팀)
  const { isAdmin } = await import('./access');
  let visible: Set<string> | null = null;
  if (!isAdmin(u)) {
    const { menuLevel } = await import('./menuPerms');
    const { teamScope, subTeamsSql } = await import('./access');
    const sc = await teamScope(u, sql);
    const own = await menuLevel(u, 'team_tasks', sql), all = sc.isolated ? 'none' : await menuLevel(u, 'team_tasks_all', sql);
    const sub = new Set((await sql<{ id: string }[]>`select id from (${subTeamsSql(sql, u)}) s`).map((r) => r.id));
    const grants = sc.isolated ? new Set<string>() : new Set((await sql<{ team_id: string }[]>`select team_id from team_view_grants where user_id = ${u.id}`).map((r) => r.team_id));
    visible = new Set(teams.filter((t: any) => all !== 'none' || sub.has(t.id) || grants.has(t.id) || (t.mine && own !== 'none')).map((t: any) => t.id));
  }
  // #193 '부서는 묶음만'(켠 회사만): 묶음 부서 표시 — 업무의 부서·팀 고르기에서 숨김
  const groups = await (await import('./deptGroup')).groupUnitIds(sql, tenantOf(u));
  return { teams: teams.map((t: any) => ({ ...t, visible: visible ? visible.has(t.id) : true, ...(groups.has(t.id) ? { group: true } : {}) })), deptGroupOnly: groups.size > 0 || undefined };
}

export const teamInput = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#0F766E'),
  /** 구성원(장 1명). 비우면 '장 없음'으로 남는다(조직도 틀을 먼저 만들고 사람은 나중에) */
  members: z.array(z.object({ userId: z.string().uuid(), lead: z.boolean().default(false) })).max(200),
  /** 위 단위. 종류마다 올 수 있는 위 단위가 정해져 있다(orgKinds PARENT_KINDS) */
  parentId: z.string().uuid().nullable().optional(),
  /** P2 조직 개편(대표 10/26): hq 본사 · division 사업부 · dept 부서 · team 팀. 비우면 위 단위가 있으면 팀, 없으면 부서 */
  kind: z.enum(ORG_KINDS).optional(),
  /** 격리('회사 안의 작은 회사'): 비우면 팀은 켜짐·그 밖은 꺼짐 */
  isolated: z.boolean().optional(),
  /** 이 부서·팀으로 초대할 때 제안하는 공간 */
  defaultSpaces: z.array(z.enum(['work', 'sales', 'marketing'])).max(3).optional(),
  /** 본사로 만들거나 바꿀 때: 지금 맨 위에 있는 사업부·부서를 본사 아래로 옮긴다 */
  adoptTopLevel: z.boolean().optional(),
});
const kindOf = (i: { kind?: OrgKind; parentId?: string | null }): OrgKind => i.kind ?? (i.parentId ? 'team' : 'dept');
/**
 * #680 위 단위·종류 검사: 같은 회사 · 종류별로 올 수 있는 위 단위(본사 › 사업부 › 부서 › 팀, 부서 아래 부서 가능) · 본사는 회사에 1곳·맨 위 ·
 * 팀 아래 조직 없음(아래 단위와 맞는지) · 자기 자신·자기 하위로 옮기기 금지
 */
async function checkPlacement(sql: Sql, u: SessionUser, teamId: string | null, parentId: string | null | undefined, kind: OrgKind) {
  const tn = tenantOf(u);
  const [hq] = await sql<{ name: string }[]>`select name from teams where tenant = ${tn} and kind = 'hq' and not archived and id is distinct from ${teamId}::uuid`;
  if (kind === 'hq') {
    if (parentId) throw badRequest('본사는 맨 위에만 둡니다 — 위 단위를 비우세요');
    if (hq) throw badRequest(`본사는 회사에 1곳만 둡니다 — 지금 본사: ${hq.name}`);
  }
  if (!parentId) {
    if (!topAllowed(kind, !!hq)) throw badRequest(kind === 'team' ? '팀은 부서(또는 본사·사업부) 아래에 만듭니다 — 먼저 부서를 만들거나 위 단위를 고르세요' : `본사가 있으면 ${KIND_LABEL[kind]}는 본사 아래에 둡니다 — 위 단위를 고르세요`);
  } else {
    const [p] = await sql<{ kind: OrgKind; name: string }[]>`select kind, name from teams where id = ${parentId} and tenant = ${tn} and not archived`;
    if (!p) throw badRequest('위 단위가 없습니다');
    if (!canParent(p.kind, kind)) throw badRequest(p.kind === 'team' ? '팀 아래에는 조직을 둘 수 없습니다 — 위 단위로 본사·사업부·부서를 고르세요'
      : `${KIND_LABEL[kind]}는 ${PARENT_KINDS[kind].map((k) => KIND_LABEL[k]).join('·')} 아래에 둡니다`);
    if (teamId) {
      const cyc = await sql`with recursive d as (select id from teams where id = ${teamId} union select c.id from teams c join d on c.parent_id = d.id) select 1 from d where id = ${parentId}`;
      if (cyc.length) throw badRequest('자기 자신이나 자기 아래 단위를 위 단위로 정할 수 없습니다');
    }
  }
  if (teamId) {
    const kids = await sql<{ name: string; kind: OrgKind }[]>`select name, kind from teams where parent_id = ${teamId} and not archived order by name`;
    const bad = kids.find((c) => !canParent(kind, c.kind));
    if (bad) throw badRequest(kind === 'team' ? `팀 아래에는 조직을 둘 수 없습니다 — 먼저 '${bad.name}'${eulReul(bad.name)} 다른 곳으로 옮기세요`
      : `${KIND_LABEL[kind]} 아래에는 ${KIND_LABEL[bad.kind]}${eulReul(KIND_LABEL[bad.kind])} 둘 수 없습니다 — 먼저 '${bad.name}'${eulReul(bad.name)} 옮기세요`);
  }
}
async function syncMembers(sql: Sql, u: SessionUser, teamId: string, members: z.infer<typeof teamInput>['members'], kind: OrgKind) {
  // #681: 구성원이 있으면 장 1명은 정한다(비워 두면 '장 없음' — 조직도 틀만 먼저 만들 때)
  if (members.length && !members.some((m) => m.lead)) throw badRequest(`${LEAD_TITLE[kind]}${eulReul(LEAD_TITLE[kind])} 1명 정하세요`);
  const ids = [...new Set(members.map((m) => m.userId))];
  const ok = ids.length ? await sql<{ id: string }[]>`select id from users where id = any(${ids}::uuid[]) and status = 'active' and tenant = ${tenantOf(u)}` : [];
  if (ok.length !== ids.length) throw badRequest('넣을 수 없는 사람이 있습니다');
  await sql`delete from team_members where team_id = ${teamId} and not (user_id = any(${ids}::uuid[]))`;
  for (const m of members) await sql`insert into team_members (team_id, user_id, is_lead) values (${teamId}, ${m.userId}, ${m.lead})
    on conflict (team_id, user_id) do update set is_lead = excluded.is_lead`;
  // 재정비: 소속이 하나뿐인 사람은 그곳이 주 소속
  await sql`update team_members m set is_primary = true where m.team_id = ${teamId} and not exists (select 1 from team_members x where x.user_id = m.user_id and x.is_primary)`;
  await (await import('./deptGroup')).assertGroupMembers(sql, tenantOf(u), { teamId }); // #193 '부서는 묶음만': 묶음 부서에는 장만
  await syncRoom(sql, u, teamId, ids);
}
/** 팀 대화방: 없으면 만들고 멤버를 구성원과 같게 */
async function syncRoom(sql: Sql, u: SessionUser, teamId: string, ids: string[]) {
  await sql`insert into chat_rooms (tenant, kind, name, team_id, created_by) select ${tenantOf(u)}, 'team', t.name, t.id, ${u.id} from teams t where t.id = ${teamId}
    on conflict (team_id) where team_id is not null do update set name = excluded.name`;
  const [room] = await sql<{ id: string }[]>`select id from chat_rooms where team_id = ${teamId}`;
  await sql`delete from chat_members where room_id = ${room.id} and not (user_id = any(${ids}::uuid[]))`;
  for (const id of ids) await sql`insert into chat_members (room_id, user_id) values (${room.id}, ${id}) on conflict do nothing`;
}
/** 본사로 만들거나 바꿀 때 맨 위에 있던 사업부·부서를 본사 아래로(이관) — 옮긴 이름 목록 */
async function adoptTop(sql: Sql, u: SessionUser, hqId: string) {
  const moved = await sql<{ name: string }[]>`update teams set parent_id = ${hqId} where tenant = ${tenantOf(u)} and parent_id is null and id <> ${hqId} and not archived
    and kind in ('division', 'dept') returning name`;
  return moved.map((r) => r.name);
}
/** 단위 하나 만들기(만들기 화면·조직도 틀 공용): 행 + 팀 일정(캘린더) + 구성원·대화방 */
async function insertUnit(tx: Sql, u: SessionUser, i: { name: string; color: string; parentId: string | null; kind: OrgKind; isolated: boolean; defaultSpaces: string[]; members: z.infer<typeof teamInput>['members'] }) {
  const [t] = await tx<{ id: string }[]>`insert into teams (tenant, name, color, created_by, parent_id, kind, isolated, default_spaces)
    values (${tenantOf(u)}, ${i.name}, ${i.color}, ${u.id}, ${i.parentId}, ${i.kind}, ${i.isolated}, ${i.defaultSpaces}) returning id`
    .catch((e: any) => { throw e?.code === '23505' ? badRequest(e?.constraint_name === 'teams_one_hq_uq' ? '본사는 회사에 1곳만 둡니다' : `같은 이름의 조직이 있습니다: ${i.name}`) : e; });
  // 팀 일정(팀 캘린더): 장 편집·구성원 조회·위 단위 구성원 편집·본사 전체
  await tx`insert into calendars (tenant, type, team_id, name, color) values (${tenantOf(u)}, 'team', ${t.id}, ${i.name + ' 일정'}, ${i.color})`;
  await syncMembers(tx, u, t.id, i.members, i.kind);
  return t.id;
}
/** #216 팀 기본 공간은 그 팀 사람의 실제 공간이 된다 — 영업·마케팅을 기본으로 주는 것은 대표·관리자만(예전 '직원별 공간'과 같은 경계) */
async function assertSpaceGrant(u: SessionUser, next: string[] | undefined, cur: string[]) {
  if (!next) return;
  const { isAdmin } = await import('./access');
  const extra = (a: string[]) => ['sales', 'marketing'].filter((s) => a.includes(s)).join(',');
  if (!isAdmin(u) && extra(next) !== extra(cur)) throw forbidden('팀 기본 공간(영업·마케팅)은 대표·관리자만 바꿉니다');
}
/** 관리자가 아니면 구성원을 바꿔도 그 사람들의 공간은 그대로(개인 예외로 고정) */
async function spacesKept<T>(tx: Sql, u: SessionUser, userIds: string[], fn: () => Promise<T>): Promise<T> {
  const { isAdmin } = await import('./access');
  if (isAdmin(u) || !userIds.length) return fn();
  return (await import('./spaces')).keepSpaces(tx, tenantOf(u), userIds, u.id, fn);
}
export async function createTeam(u: SessionUser, i: z.infer<typeof teamInput>, ip: string | null) {
  await requireMenu(u, 'admin_users', 'edit');
  await assertSpaceGrant(u, i.defaultSpaces, ['work']);
  const sql = db();
  return sql.begin(async (tx) => {
    const kind = kindOf(i);
    await checkPlacement(tx as unknown as Sql, u, null, i.parentId, kind);
    const id = await spacesKept(tx as unknown as Sql, u, i.members.map((m) => m.userId), () => insertUnit(tx as unknown as Sql, u, { name: i.name, color: i.color, parentId: i.parentId ?? null, kind, isolated: kind === 'team' ? i.isolated ?? true : false, defaultSpaces: i.defaultSpaces ?? ['work'], members: i.members }));
    const moved = kind === 'hq' && i.adoptTopLevel ? await adoptTop(tx as unknown as Sql, u, id) : [];
    await audit(tx as unknown as Sql, u.id, 'team.create', 'team', id, { name: i.name, kind, members: i.members.length, ...(moved.length ? { moved } : {}) }, ip);
    return { id, moved };
  });
}
export async function updateTeam(u: SessionUser, id: string, i: Partial<z.infer<typeof teamInput>> & { archived?: boolean }, ip: string | null) {
  await requireMenu(u, 'admin_users', 'edit');
  const sql = db();
  const [t] = await sql<{ id: string; name: string; color: string; kind: OrgKind; parent_id: string | null; archived: boolean; default_spaces: string[] }[]>`select id, name, color, kind, parent_id, archived, default_spaces from teams where id = ${id} and tenant = ${tenantOf(u)}`;
  if (!t) throw notFound('팀이 없습니다');
  await assertSpaceGrant(u, i.defaultSpaces, t.default_spaces ?? ['work']);
  const touched = [...(await sql<{ user_id: string }[]>`select user_id from team_members where team_id = ${id}`).map((r) => r.user_id), ...(i.members ?? []).map((m) => m.userId)];
  return sql.begin((tx) => spacesKept(tx as unknown as Sql, u, touched, async () => {
    const kind = i.kind ?? t.kind;
    const parentId = i.parentId === undefined ? t.parent_id : i.parentId;
    // 이름·색·구성원만 고칠 때는 위치 검사를 다시 하지 않는다(예전 규칙으로 만든 조직도 그대로 고칠 수 있게) — 종류·위 단위가 실제로 바뀔 때만
    if (kind !== t.kind || parentId !== t.parent_id) {
      await checkPlacement(tx as unknown as Sql, u, id, parentId, kind);
      await tx`update teams set parent_id = ${parentId}, kind = ${kind}, isolated = case when ${kind} = 'team' then isolated else false end where id = ${id}`;
    }
    if (i.archived && !t.archived) {
      const [kid] = await tx<{ name: string }[]>`select name from teams where parent_id = ${id} and not archived order by name limit 1`;
      if (kid) throw badRequest(`아래 단위('${kid.name}')가 있어 보관할 수 없습니다 — 먼저 옮기거나 보관하세요`);
    }
    // #175 되살리기: 위 단위가 보관 중이면 조직도에 안 보이므로 위 단위부터
    if (t.archived && !i.archived && parentId) {
      const [p] = await tx<{ name: string; archived: boolean }[]>`select name, archived from teams where id = ${parentId}`;
      if (p?.archived) throw badRequest(`위 단위('${p.name}')가 보관 중입니다 — 위 단위를 먼저 되살리거나 [편집]에서 위 단위를 바꾸세요`);
    }
    await tx`update teams set name = ${i.name ?? t.name}, color = ${i.color ?? t.color}, archived = ${i.archived ?? false},
      isolated = case when kind = 'team' then coalesce(${i.isolated ?? null}, isolated) else false end, default_spaces = coalesce(${i.defaultSpaces ?? null}, default_spaces) where id = ${id}`
      .catch((e: any) => { throw e?.code === '23505' ? badRequest(e?.constraint_name === 'teams_one_hq_uq' ? '본사는 회사에 1곳만 둡니다' : `같은 이름의 조직이 있습니다: ${i.name ?? t.name}`) : e; });
    await tx`update calendars set name = ${(i.name ?? t.name) + ' 일정'}, color = ${i.color ?? t.color} where type = 'team' and team_id = ${id}`;
    if (i.members) await syncMembers(tx as unknown as Sql, u, id, i.members, kind);
    else if (i.name) await tx`update chat_rooms set name = ${i.name} where team_id = ${id}`;
    const moved = kind === 'hq' && i.adoptTopLevel ? await adoptTop(tx as unknown as Sql, u, id) : [];
    await audit(tx as unknown as Sql, u.id, i.archived ? 'team.archive' : t.archived ? 'team.restore' : 'team.update', 'team', id, { name: i.name, kind: kind !== t.kind ? kind : undefined, parentId: parentId !== t.parent_id ? parentId : undefined, members: i.members?.length, ...(moved.length ? { moved } : {}) }, ip);
    return { ok: true, moved };
  }));
}

/**
 * #175(대표 12/04 '부서·팀을 만들어 둔 걸 없애려는데 보관밖에 없음'): 삭제·합치기.
 *  - 걸려 있는 것(구성원·맡은 업무·함께하는 업무·자료·자료 폴더·일정·대화·보기 권한·결재선)을 먼저 보여 주고
 *  - 하나도 없으면 바로 삭제 · 있으면 옮길 부서·팀(= 합치기)을 고른 뒤 삭제(구성원만 있으면 '구성원은 빼기'로도 됨)
 *  - 아래 단위가 있으면 먼저 처리 · 본사는 삭제 금지 · 관리자만 · 감사 기록. 대화가 있던 대화방은 지우지 않고 일반 대화방으로 남김
 */
export type TeamUsage = { members: number; children: { id: string; name: string; archived: boolean }[]; tasks: number; collabTasks: number; files: number; folders: number; events: number; messages: number; grants: number; approvals: number };
async function usageOf(sql: Sql, id: string): Promise<TeamUsage> {
  const [r] = await sql<Omit<TeamUsage, 'children'>[]>`select
    (select count(*)::int from team_members m join users us on us.id = m.user_id where m.team_id = ${id} and us.status in ('active', 'invited')) as members,
    (select count(*)::int from tasks where team_id = ${id} and deleted_at is null) as tasks,
    (select count(*)::int from task_teams tt join tasks t on t.id = tt.task_id where tt.team_id = ${id} and t.deleted_at is null) as "collabTasks",
    (select count(*)::int from library_files where team_id = ${id} and deleted_at is null) as files,
    (select count(*)::int from library_scope_folders where team_id = ${id}) as folders,
    (select count(*)::int from events e join calendars c on c.id = e.calendar_id where c.team_id = ${id} and e.deleted_at is null) as events,
    (select count(*)::int from chat_messages m join chat_rooms r on r.id = m.room_id where r.team_id = ${id} and m.deleted_at is null) as messages,
    (select count(*)::int from team_view_grants where team_id = ${id}) as grants,
    (select count(*)::int from approval_line_assignments where team_id = ${id}) as approvals`;
  const children = await sql<TeamUsage['children']>`select id, name, archived from teams where parent_id = ${id} order by archived, name`;
  return { ...r, children };
}
/** 옮길 곳이 있어야 하는 것(대화는 대화방째 남기므로 빼고, 구성원은 '빼기'로도 됨) */
const needsTarget = (x: TeamUsage) => x.tasks + x.collabTasks + x.files + x.folders + x.events + x.grants + x.approvals;
export const usageLine = (x: TeamUsage) => [
  x.members && `구성원 ${x.members}명`, x.tasks && `맡은 업무 ${x.tasks}건`, x.collabTasks && `함께하는 업무 ${x.collabTasks}건`, x.files && `자료 ${x.files}개`,
  x.folders && `자료 폴더 ${x.folders}개`, x.events && `일정 ${x.events}건`, x.grants && `보기 권한 ${x.grants}명`, x.approvals && `결재선 ${x.approvals}개`,
].filter(Boolean).join(' · ');
async function unitOf(u: SessionUser, id: string) {
  const [t] = await db()<{ id: string; name: string; kind: OrgKind; archived: boolean; parent_id: string | null }[]>`select id, name, kind, archived, parent_id from teams where id = ${id} and tenant = ${tenantOf(u)}`;
  if (!t) throw notFound('부서·팀이 없습니다');
  return t;
}
export async function teamUsage(u: SessionUser, id: string) {
  await requireMenu(u, 'admin_users', 'view');
  const t = await unitOf(u, id);
  return { team: t, usage: await usageOf(db(), id) };
}
/** 보관한 부서·팀 — 되살리기·삭제하는 곳(예전에는 보관하면 어디에도 안 보였음) */
export async function listArchivedTeams(u: SessionUser) {
  await requireMenu(u, 'admin_users', 'view');
  const teams = await db()`select t.id, t.name, t.color, t.kind, t.parent_id, p.name as parent_name, p.archived as parent_archived,
      (select count(*)::int from team_members m join users us on us.id = m.user_id where m.team_id = t.id and us.status in ('active', 'invited')) as members,
      (select count(*)::int from tasks x where x.team_id = t.id and x.deleted_at is null) as tasks,
      (select max(a.created_at) from audit_logs a where a.target_type = 'team' and a.target_id = t.id::text and a.action = 'team.archive') as archived_at
    from teams t left join teams p on p.id = t.parent_id where t.tenant = ${tenantOf(u)} and t.archived order by t.name`;
  return { teams };
}
export const teamDeleteInput = z.object({
  /** 옮길(합칠) 부서·팀 — 구성원·업무·자료·일정·권한을 여기로 */
  moveTo: z.string().uuid().nullable().optional(),
  /** 구성원은 옮기지 않고 이 부서·팀에서만 뺀다(다른 소속은 그대로) */
  dropMembers: z.boolean().optional(),
});
export async function deleteTeam(u: SessionUser, id: string, i: z.infer<typeof teamDeleteInput>, ip: string | null) {
  await requireMenu(u, 'admin_users', 'edit');
  const { isAdmin } = await import('./access');
  if (!isAdmin(u)) throw forbidden('부서·팀 삭제는 관리자만 할 수 있습니다 — 보관은 그대로 쓸 수 있습니다');
  const t = await unitOf(u, id);
  if (t.kind === 'hq') throw badRequest('본사는 삭제할 수 없습니다 — 이름을 바꾸거나 다른 단위를 본사로 바꾸세요');
  return db().begin(async (txx) => {
    const tx = txx as unknown as Sql;
    await tx`select id from teams where id = ${id} for update`;
    const x = await usageOf(tx, id);
    if (x.children.length) {
      const c = x.children[0];
      throw badRequest(`아래 단위('${c.name}'${c.archived ? ' · 보관 중' : ''}${x.children.length > 1 ? ` 외 ${x.children.length - 1}곳` : ''})가 있어 삭제할 수 없습니다 — 먼저 다른 곳으로 옮기거나 삭제하세요`);
    }
    const memberMove = x.members > 0 && !i.dropMembers;
    if (!i.moveTo && (needsTarget(x) || memberMove)) throw badRequest(`걸려 있는 것: ${usageLine(x)} — 옮길 부서·팀을 고르거나(합치기) 보관하세요`);
    let to: { id: string; name: string } | null = null;
    if (i.moveTo) {
      if (i.moveTo === id) throw badRequest('같은 부서·팀으로는 옮길 수 없습니다');
      [to] = await tx<{ id: string; name: string }[]>`select id, name from teams where id = ${i.moveTo} and tenant = ${tenantOf(u)} and not archived`;
      if (!to) throw badRequest('옮길 부서·팀이 없습니다(보관한 곳으로는 옮길 수 없습니다)');
    }
    const users = (await tx<{ user_id: string; is_primary: boolean }[]>`select user_id, is_primary from team_members where team_id = ${id}`);
    if (to) {
      if (memberMove) {
        const primary = users.filter((m) => m.is_primary).map((m) => m.user_id);
        await tx`update team_members set is_primary = false where team_id = ${id}`;
        await tx`insert into team_members (team_id, user_id, is_lead, is_primary) select ${to.id}, m.user_id, false, false from team_members m join users us on us.id = m.user_id
          where m.team_id = ${id} and us.status in ('active', 'invited') on conflict (team_id, user_id) do nothing`;
        if (primary.length) await tx`update team_members m set is_primary = true where m.team_id = ${to.id} and m.user_id = any(${primary}::uuid[])
          and not exists (select 1 from team_members y where y.user_id = m.user_id and y.is_primary)`;
        const [room] = await tx<{ id: string }[]>`select id from chat_rooms where team_id = ${to.id}`;
        if (room) await tx`insert into chat_members (room_id, user_id) select ${room.id}, m.user_id from team_members m where m.team_id = ${to.id} on conflict do nothing`;
        await (await import('./deptGroup')).assertGroupMembers(tx as unknown as Sql, tenantOf(u), { teamId: to.id }); // #193: 묶음 부서로는 사람을 옮기지 않음
      }
      await tx`update tasks set team_id = ${to.id} where team_id = ${id}`;
      await tx`insert into task_teams (task_id, team_id, added_by, created_at) select tt.task_id, ${to.id}, tt.added_by, tt.created_at from task_teams tt join tasks k on k.id = tt.task_id
        where tt.team_id = ${id} and k.team_id is distinct from ${to.id} on conflict (task_id, team_id) do nothing`;
      await tx`update library_files set team_id = ${to.id} where team_id = ${id}`;
      await tx`delete from library_scope_folders a where a.team_id = ${id} and exists (select 1 from library_scope_folders b where b.team_id = ${to.id} and b.tenant = a.tenant and b.scope = a.scope
        and b.owner_id is not distinct from a.owner_id and b.path = a.path)`;
      await tx`update library_scope_folders set team_id = ${to.id} where team_id = ${id}`;
      let [cal] = await tx<{ id: string }[]>`select id from calendars where type = 'team' and team_id = ${to.id} order by created_at limit 1`;
      if (!cal) [cal] = await tx<{ id: string }[]>`insert into calendars (tenant, type, team_id, name, color) select tenant, 'team', id, name || ' 일정', color from teams where id = ${to.id} returning id`;
      await tx`update events set calendar_id = ${cal.id} where calendar_id in (select id from calendars where team_id = ${id})`;
      await tx`insert into team_view_grants (user_id, team_id, updated_by) select user_id, ${to.id}, ${u.id} from team_view_grants where team_id = ${id} on conflict do nothing`;
      await tx`update approval_line_assignments a set team_id = ${to.id} where a.team_id = ${id}
        and not exists (select 1 from approval_line_assignments b where b.tenant = a.tenant and b.kind = a.kind and b.team_id = ${to.id})`;
    }
    // 남은 일정 연결: 지운 일정(휴지통)만 남아 있을 수 있음 — 팀 일정과 함께 정리 · 구글 일정 잇기(선택 기능)도 끊음
    await tx`delete from events where calendar_id in (select id from calendars where team_id = ${id}) and deleted_at is not null`;
    await tx`delete from google_calendar_links where local_calendar_id in (select id from calendars where team_id = ${id})`;
    // 대화가 있던 팀 대화방은 지우지 않고 일반 대화방으로 남긴다(기록 보존)
    const keptRoom = x.messages > 0
      ? (await tx<{ id: string }[]>`update chat_rooms set kind = 'group', team_id = null, name = left(name, 60) || ' (삭제된 부서·팀)' where team_id = ${id} returning id`)[0]?.id ?? null
      : null;
    await tx`delete from teams where id = ${id}`;
    // 주 소속이 없어진 사람: 남은 소속 중 하나를 주 소속으로(재정비 규칙과 같음)
    const ids = users.map((m) => m.user_id);
    if (ids.length) await tx`update team_members m set is_primary = true from (select distinct on (user_id) user_id, team_id from team_members where user_id = any(${ids}::uuid[]) order by user_id, added_at) f
      where m.user_id = f.user_id and m.team_id = f.team_id and not exists (select 1 from team_members y where y.user_id = m.user_id and y.is_primary)`;
    const { children: _c, ...counts } = x;
    await audit(tx, u.id, 'team.delete', 'team', id, { name: t.name, kind: t.kind, archived: t.archived, moveTo: to ? { id: to.id, name: to.name } : null, dropMembers: !!i.dropMembers && x.members > 0, counts, keptRoom }, ip);
    return { ok: true, moveTo: to?.name ?? null, usage: counts, keptRoom };
  });
}

/**
 * [일반 기업 조직도로 시작](대표 10/26 16:40 ⑧): 조직이 하나도 없는 회사에만 — 본사(만든 사람이 대표) › 경영지원부(회계팀·총무팀) · 영업부(영업1팀·영업2팀) · 마케팅부.
 * 업종과 상관없는 기본 틀이라 이름·구성은 만든 뒤 바로 고친다. 팀은 격리 꺼짐(회사 안의 작은 회사는 필요한 팀만 켬)
 */
export async function startGenericOrg(u: SessionUser, ip: string | null, shape?: OrgShapeKey) {
  await requireMenu(u, 'admin_users', 'edit');
  const sql = db();
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${'org-template:' + tenantOf(u)}))`; // 두 번 눌러도 한 번만
    const [has] = await tx`select 1 from teams where tenant = ${tenantOf(u)} and not archived limit 1`;
    if (has) throw badRequest('이미 조직도가 있습니다 — 조직도 틀은 조직이 하나도 없을 때만 쓸 수 있습니다');
    const COLORS = ['#0F766E', '#2563EB', '#EA580C', '#7C3AED', '#DB2777', '#16a34a', '#475569'];
    let n = 0;
    type Node = { name: string; kind: OrgKind; children?: Node[] };
    const make = async (node: Node, parentId: string | null): Promise<number> => {
      const id = await insertUnit(tx as unknown as Sql, u, { name: node.name, color: COLORS[n++ % COLORS.length], parentId, kind: node.kind, isolated: false, defaultSpaces: ['work'],
        members: node.kind === 'hq' ? [{ userId: u.id, lead: true }] : [] });
      let c = 1;
      for (const ch of node.children ?? []) c += await make(ch, id);
      return c;
    };
    // #190: 틀을 고르면(현장 운영형·사무직형·소규모) 조직도와 함께 쓰지 않는 역할 단계·역할 이름도 정한다. 틀 없이 부르면 예전 '일반 기업 조직도'만
    const created = await make(shape ? ORG_SHAPES[shape].org : GENERIC_ORG, null);
    const terms = shape ? await applyShape(tx as unknown as Sql, tenantOf(u), ORG_SHAPES[shape], u.id) : null;
    await audit(tx as unknown as Sql, u.id, 'team.template', 'team', null, { template: shape ?? 'generic', created, hide: terms?.hide ?? [] }, ip);
    return { ok: true, created, shape: shape ?? null, hidden: terms?.hide ?? [] };
  });
}

/** 홈 "우리 팀 오늘의 일정": 내가 속한 팀의 오늘 마감·기한 지남·진행 중 업무 (볼 수 있는 것만) */
export async function myTeamToday(u: SessionUser) {
  const sql = db();
  const teams = await sql<{ id: string; name: string; color: string }[]>`select t.id, t.name, t.color from teams t join team_members m on m.team_id = t.id
    where m.user_id = ${u.id} and not t.archived order by t.name`;
  if (!teams.length) return { teams: [], tasks: [] };
  const { listTasks, listQuery } = await import('./tasks');
  const today = todaySeoul();
  const out: any[] = [];
  for (const t of teams) {
    const r: any[] = await listTasks(u, listQuery.parse({ teamId: t.id, includeDone: '0', limit: 100 })).catch(() => []);
    for (const x of r) if (!x.due_date || x.due_date <= today || x.status === 'in_progress') out.push(x);
  }
  return { teams, tasks: out.slice(0, 50) };
}

/**
 * 대표 10/20 15:15 재정비: 사람의 소속 = 주 소속 1개 + 겸직 n개 (초대·사용자 편집에서 '소속' 하나로). 팀 대화방 멤버도 맞춘다.
 * primaryTeamId 를 비우면 첫 번째(기존 주 소속이 남아 있으면 그것)가 주 소속.
 */
export async function setUserTeams(sql: Sql, tenant: string, userId: string, teamIds: string[], primaryTeamId?: string | null) {
  const ids = [...new Set(teamIds)];
  if (primaryTeamId && !ids.includes(primaryTeamId)) ids.unshift(primaryTeamId);
  if (ids.length) {
    const ok = await sql<{ id: string }[]>`select id from teams where id = any(${ids}::uuid[]) and tenant = ${tenant} and not archived`;
    if (ok.length !== ids.length) throw badRequest('없는 부서·팀이 포함되어 있습니다');
  }
  const removed = await sql<{ team_id: string }[]>`delete from team_members where user_id = ${userId} and not (team_id = any(${ids}::uuid[])) returning team_id`;
  for (const id of ids) await sql`insert into team_members (team_id, user_id, is_lead) values (${id}, ${userId}, false) on conflict (team_id, user_id) do nothing`;
  const primary = primaryTeamId ?? (await sql<{ team_id: string }[]>`select team_id from team_members where user_id = ${userId} and is_primary`)[0]?.team_id ?? ids[0] ?? null;
  await sql`update team_members set is_primary = (team_id = ${primary}) where user_id = ${userId}`;
  for (const r of removed) await sql`delete from chat_members cm using chat_rooms r where cm.room_id = r.id and r.team_id = ${r.team_id} and cm.user_id = ${userId}`;
  if (ids.length) await sql`insert into chat_members (room_id, user_id) select id, ${userId} from chat_rooms where team_id = any(${ids}::uuid[]) on conflict do nothing`;
  return { teamIds: ids, primaryTeamId: primary };
}
