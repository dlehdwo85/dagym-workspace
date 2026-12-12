// #193 앞부분(데스크톱 12/04 ⓐ): 회사 설정 '부서는 묶음만'
// 켜면 — 아래에 팀이 있는 부서·사업부(= 묶음 부서)는 팀을 묶는 단위로만 쓴다.
//  ① 묶음 부서에는 부서장(장)만 둔다 — 장이 아닌 사람은 아래 팀에 넣는다
//  ② 업무는 팀에 배정한다 — 묶음 부서를 업무의 부서·팀으로 고를 수 없다(자동으로 고를 때는 건너뜀)
//  ③ 고르기 목록(업무의 부서·팀)에서 묶음 부서를 숨긴다(/api/teams 의 group 표시)
//  ④ 켜기 전 미리보기: 묶음 부서에 직접 있는 장 아닌 사람·묶음 부서에 걸린 업무 → 옮길 팀을 골라야 켜진다
// 아래에 팀이 없는 부서는 그 자체가 팀처럼 일하므로 묶음 부서가 아니다. 본사(hq)도 묶음 부서가 아니다.
// 끄면 예전과 똑같다(기본 꺼짐 — 다짐 포함 기존 회사 동작 그대로).
import { z } from 'zod';
import { db, type Sql } from './db';
import { badRequest, forbidden } from './errors';
import { audit } from './log';
import { tenantOf, type SessionUser } from './types';

const keyOf = (tenant: string) => `org:dept_group:${tenant}`;

export async function deptGroupOn(sql: Sql, tenant: string): Promise<boolean> {
  const [r] = await sql<{ value: { on?: boolean } }[]>`select value from app_settings where key = ${keyOf(tenant)}`;
  return !!r?.value?.on;
}
/** 묶음 부서 조건(SQL, 별칭 t) — 사업부·부서이면서 보관하지 않은 아래 단위가 있음 */
const groupCond = (sql: Sql) => sql`t.kind in ('division', 'dept') and not t.archived and exists (select 1 from teams c where c.parent_id = t.id and not c.archived)`;
/** 설정이 켜져 있을 때의 묶음 부서 id(꺼져 있으면 빈 집합) */
export async function groupUnitIds(sql: Sql, tenant: string, force = false): Promise<Set<string>> {
  if (!force && !(await deptGroupOn(sql, tenant))) return new Set();
  const rows = await sql<{ id: string }[]>`select t.id from teams t where t.tenant = ${tenant} and ${groupCond(sql)}`;
  return new Set(rows.map((r) => r.id));
}
export async function isGroupUnit(sql: Sql, tenant: string, teamId: string) {
  if (!(await deptGroupOn(sql, tenant))) return false;
  return (await sql`select 1 from teams t where t.id = ${teamId} and t.tenant = ${tenant} and ${groupCond(sql)}`).length > 0;
}
/** ② 업무의 부서·팀으로 묶음 부서를 고르면 막음 */
export async function assertTaskTeam(sql: Sql, tenant: string, teamId: string) {
  if (!(await isGroupUnit(sql, tenant, teamId))) return;
  const [t] = await sql<{ name: string }[]>`select name from teams where id = ${teamId}`;
  throw badRequest(`'${t?.name ?? ''}'은 팀을 묶는 부서입니다 — 업무는 아래 팀에 배정해 주세요(회사 설정 '부서는 묶음만')`);
}
/** ① 이 사람(또는 이 단위의 사람들)이 묶음 부서에 장이 아닌 채로 있으면 막음 — 바꾼 뒤 같은 거래 안에서 부름 */
export async function assertGroupMembers(sql: Sql, tenant: string, by: { userId?: string; teamId?: string }) {
  if (!(await deptGroupOn(sql, tenant))) return;
  const bad = await sql<{ team: string; name: string }[]>`select t.name as team, us.name from team_members m join teams t on t.id = m.team_id join users us on us.id = m.user_id and us.status in ('active', 'invited')
    where t.tenant = ${tenant} and ${groupCond(sql)} and not m.is_lead
      ${by.userId ? sql`and m.user_id = ${by.userId}` : sql``} ${by.teamId ? sql`and m.team_id = ${by.teamId}` : sql``} order by t.name, us.name limit 3`;
  if (bad.length) throw badRequest(`'${bad[0].team}'은 팀을 묶는 부서라 부서장만 둡니다 — ${bad.map((b) => b.name).join('·')}님은 아래 팀에 넣어 주세요(회사 설정 '부서는 묶음만')`);
}

type Child = { id: string; name: string };
/** ④ 켜기 전 미리보기 — 묶음 부서마다 아래 팀, 직접 있는 장 아닌 사람(이미 들어가 있는 아래 팀이 있으면 그 팀을 먼저 제안), 걸린 업무 수 */
export async function deptGroupPreview(u: SessionUser) {
  await assertAdmin(u);
  const sql = db(); const t = tenantOf(u);
  const units = await sql<{ id: string; name: string; kind: string; children: Child[] }[]>`select t.id, t.name, t.kind,
      (select json_agg(json_build_object('id', c.id, 'name', c.name) order by c.name) from teams c where c.parent_id = t.id and not c.archived) as children
    from teams t where t.tenant = ${t} and ${groupCond(sql)} order by t.name`;
  const ids = units.map((x) => x.id);
  const members = ids.length ? await sql<{ teamId: string; userId: string; name: string; primary: boolean; inChild: string | null }[]>`select m.team_id as "teamId", us.id as "userId", us.name, m.is_primary as primary,
      (select x.team_id::text from team_members x join teams c on c.id = x.team_id where x.user_id = m.user_id and c.parent_id = m.team_id and not c.archived order by x.is_primary desc, c.name limit 1) as "inChild"
    from team_members m join users us on us.id = m.user_id and us.status in ('active', 'invited')
    where m.team_id = any(${ids}::uuid[]) and not m.is_lead order by us.name` : [];
  const tasks = ids.length ? await sql<{ teamId: string; open: number; done: number }[]>`select team_id as "teamId", count(*) filter (where status <> 'done')::int as open, count(*) filter (where status = 'done')::int as done
    from tasks where team_id = any(${ids}::uuid[]) and deleted_at is null group by team_id` : [];
  const on = await deptGroupOn(sql, t);
  return {
    on,
    units: units.map((x) => ({
      id: x.id, name: x.name, children: x.children ?? [],
      members: members.filter((m) => m.teamId === x.id).map((m) => ({ userId: m.userId, name: m.name, primary: m.primary, suggestTeamId: m.inChild ?? x.children?.[0]?.id ?? null, alreadyInChild: !!m.inChild })),
      tasks: tasks.find((k) => k.teamId === x.id) ?? { open: 0, done: 0 },
    })),
  };
}

export const deptGroupInput = z.object({
  on: z.boolean(),
  /** 켤 때: 묶음 부서에 직접 있는 사람마다 옮길 아래 팀 */
  memberMoves: z.array(z.object({ fromTeamId: z.string().uuid(), userId: z.string().uuid(), toTeamId: z.string().uuid() })).max(1000).optional(),
  /** 켤 때: 묶음 부서에 걸린 업무(끝난 것 포함)를 옮길 아래 팀 */
  taskMoves: z.array(z.object({ fromTeamId: z.string().uuid(), toTeamId: z.string().uuid() })).max(500).optional(),
});
/** 켜기(미리보기에서 고른 대로 옮긴 뒤) · 끄기(그대로 둠) — 대표·관리자만 */
export async function setDeptGroup(u: SessionUser, i: z.infer<typeof deptGroupInput>, ip: string | null) {
  await assertAdmin(u);
  const sql = db(); const t = tenantOf(u);
  return sql.begin(async (tx) => {
    let moved = { members: 0, tasks: 0 };
    if (i.on) {
      const groups = await groupUnitIds(tx as unknown as Sql, t, true);
      const childOf = async (from: string, to: string) => (await tx`select 1 from teams c where c.id = ${to} and c.parent_id = ${from} and c.tenant = ${t} and not c.archived`).length > 0;
      for (const m of i.memberMoves ?? []) {
        if (!groups.has(m.fromTeamId) || !(await childOf(m.fromTeamId, m.toTeamId))) throw badRequest('옮길 팀은 그 부서 아래 팀이어야 합니다');
        const [cur] = await tx<{ is_primary: boolean; is_lead: boolean }[]>`select is_primary, is_lead from team_members where team_id = ${m.fromTeamId} and user_id = ${m.userId}`;
        if (!cur || cur.is_lead) continue;
        await tx`insert into team_members (team_id, user_id, is_lead, is_primary) values (${m.toTeamId}, ${m.userId}, false, false) on conflict (team_id, user_id) do nothing`;
        await tx`delete from team_members where team_id = ${m.fromTeamId} and user_id = ${m.userId}`;
        if (cur.is_primary) await tx`update team_members set is_primary = (team_id = ${m.toTeamId}) where user_id = ${m.userId}`;
        // 팀 대화방도 같게: 부서 방에서 빼고 팀 방에 넣음
        await tx`delete from chat_members cm using chat_rooms r where cm.room_id = r.id and r.team_id = ${m.fromTeamId} and cm.user_id = ${m.userId}`;
        await tx`insert into chat_members (room_id, user_id) select id, ${m.userId} from chat_rooms where team_id = ${m.toTeamId} on conflict do nothing`;
        moved.members++;
      }
      for (const k of i.taskMoves ?? []) {
        if (!groups.has(k.fromTeamId) || !(await childOf(k.fromTeamId, k.toTeamId))) throw badRequest('옮길 팀은 그 부서 아래 팀이어야 합니다');
        const r = await tx`update tasks set team_id = ${k.toTeamId}, updated_at = now() where team_id = ${k.fromTeamId} and deleted_at is null`;
        moved.tasks += r.count;
      }
      // 고르지 않고 남은 것이 있으면 켜지 않음(미리보기에서 모두 골라야 함)
      const left = await tx<{ n: number }[]>`select (select count(*) from team_members m join teams t on t.id = m.team_id join users us on us.id = m.user_id and us.status in ('active', 'invited') where t.tenant = ${t} and ${groupCond(tx as unknown as Sql)} and not m.is_lead)::int
        + (select count(*) from tasks k join teams t on t.id = k.team_id where t.tenant = ${t} and k.deleted_at is null and ${groupCond(tx as unknown as Sql)})::int as n`;
      if (left[0].n > 0) throw badRequest(`아직 옮길 팀을 고르지 않은 사람·업무가 ${left[0].n}건 있습니다 — 미리보기에서 모두 고른 뒤 켜 주세요`);
    }
    await tx`insert into app_settings (key, value, updated_by) values (${keyOf(t)}, ${tx.json({ on: i.on, at: new Date().toISOString() } as never)}, ${u.id})
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
    await audit(tx as unknown as Sql, u.id, 'org.dept_group', 'tenant', null, { on: i.on, ...moved }, ip);
    return { on: i.on, moved };
  });
}
async function assertAdmin(u: SessionUser) {
  const { isAdmin } = await import('./access');
  if (!isAdmin(u)) throw forbidden('회사 설정은 대표·관리자만 바꿉니다');
}
