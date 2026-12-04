import { z } from 'zod';
import { db, type Sql } from './db';
import { isAdmin, requireAdmin } from './access';
import { HttpError, badRequest, notFound } from './errors';
import { audit } from './log';
import { tenantOf, type SessionUser } from './types';

/** V41 단계 1 공간: 업무(지금 화면)·영업(/s/sales)·마케팅(/s/marketing) */
export const SPACES = ['work', 'sales', 'marketing'] as const;
export type Space = (typeof SPACES)[number];
export const isSpace = (s: string): s is Space => (SPACES as readonly string[]).includes(s);

/** 회사가 켠 공간(업무는 늘 켜짐) */
export async function tenantSpaces(tenant: string, sql: Sql = db()): Promise<Space[]> {
  const [t] = await sql<{ spaces: string[] | null }[]>`select spaces from tenants where id = ${tenant}`;
  return SPACES.filter((s) => s === 'work' || (t?.spaces ?? []).includes(s));
}

/** 이 사람이 들어갈 수 있는 공간: 관리자 = 회사가 켠 공간 전부, 직원 = 그중 배정된 공간(업무는 늘) */
export async function userSpaces(u: SessionUser, sql: Sql = db()): Promise<Space[]> {
  const on = await tenantSpaces(tenantOf(u), sql);
  if (isAdmin(u)) return on;
  // #216: 팀 기본 공간 + 개인 예외(space_members_eff 보기, 314)
  const [m] = await sql<{ spaces: string[] }[]>`select spaces from space_members_eff where user_id = ${u.id} and tenant = ${tenantOf(u)}`;
  const mine = new Set(m?.spaces ?? ['work']);
  return on.filter((s) => s === 'work' || mine.has(s));
}

/** 공간 밖 사람에게는 없는 화면처럼 404 */
export async function assertSpace(u: SessionUser, space: string, sql: Sql = db()) {
  if (!isSpace(space) || !(await userSpaces(u, sql)).includes(space)) throw notFound('찾을 수 없습니다');
}

/** 관리자 화면: 회사 공간 켜기/끄기 + 사람별 배정 */
export async function spaceSettings(u: SessionUser) {
  requireAdmin(u);
  const sql = db(); const t = tenantOf(u);
  const users = await sql<{ id: string; name: string; role: string; spaces: string[] | null }[]>`
    select u.id, u.name, u.role, m.spaces from users u left join space_members_eff m on m.user_id = u.id and m.tenant = u.tenant
    where u.tenant = ${t} and u.status in ('active', 'invited') and not coalesce(u.is_demo, false) order by u.name`;
  return { enabled: await tenantSpaces(t, sql), free: await (await import('./spaceConsult')).consultFree(t, sql) /* #1139 상담 없이 직접 켜는 회사 */, users: users.map((x) => ({ id: x.id, name: x.name, role: x.role, admin: ['owner', 'admin'].includes(x.role), spaces: x.spaces ?? ['work'] })) };
}
export const spaceToggleInput = z.object({ space: z.enum(['sales', 'marketing']), on: z.boolean() });
export async function setTenantSpace(u: SessionUser, i: z.infer<typeof spaceToggleInput>, ip: string | null) {
  requireAdmin(u);
  const sql = db(); const t = tenantOf(u);
  // #1139(대표 11/24): 영업·마케팅은 상담 후 플랫폼 운영자가 엶 — 회사 관리자는 직접 켜지 못함(끄기는 됨). 우리 회사·심사용 demo·검수용 시험 회사·결제 시험 test_* 는 예외
  if (i.on && !(await (await import('./spaceConsult')).consultFree(t, sql))) throw new HttpError(403, 'consult_required', '영업·마케팅은 상담 후 사용할 수 있습니다 — [상담 신청]을 보내 주세요');
  if (i.on) await sql`update tenants set spaces = (select array_agg(distinct x) from unnest(spaces || ${[i.space]}::text[]) x) where id = ${t}`;
  else await sql`update tenants set spaces = array_remove(spaces, ${i.space}) where id = ${t}`;
  await audit(sql, u.id, 'space.toggle', 'tenant', null, { space: i.space, on: i.on }, ip);
  return { enabled: await tenantSpaces(t, sql) };
}
export const memberSpacesInput = z.object({ userId: z.string().uuid(), spaces: z.array(z.enum(['sales', 'marketing'])).max(2) });
/** 예전 '직원별 공간' 표·시험이 쓰는 길 — 이제 개인 예외로 저장(팀 기본과 같으면 예외 없음) */
export async function setMemberSpaces(u: SessionUser, i: z.infer<typeof memberSpacesInput>, ip: string | null) {
  requireAdmin(u);
  const sql = db(); const t = tenantOf(u);
  const [target] = await sql<{ role: string }[]>`select role from users where id = ${i.userId} and tenant = ${t}`;
  if (!target) throw notFound('사용자를 찾을 수 없습니다');
  if (['owner', 'admin'].includes(target.role)) throw badRequest('관리자는 켠 공간을 모두 씁니다');
  const want = { sales: i.spaces.includes('sales'), marketing: i.spaces.includes('marketing') };
  const spaces = await sql.begin((tx) => setSpaceChoice(tx as unknown as Sql, t, i.userId, want, u.id));
  await audit(sql, u.id, 'space.member', 'user', i.userId, { spaces }, ip);
  return { spaces };
}

/**
 * #216(데스크톱 12/05 · 대표 '추천대로') 공간은 팀이 기본, 사람은 예외 — 쓰는 공간 = 업무 + (개인 예외 ?? 속한 팀 기본 공간의 합).
 * 관리자(owner·admin)는 이와 상관없이 회사가 켠 공간 전부.
 */
export const EXTRA_SPACES = ['sales', 'marketing'] as const;
export type ExtraSpace = (typeof EXTRA_SPACES)[number];
export type SpaceChoice = Partial<Record<ExtraSpace, boolean | null>>;

/** 이 사람이 속한(보관 안 한) 부서·팀 중 그 공간을 기본으로 주는 곳의 이름 */
export async function teamSpaceSources(sql: Sql, userIds: string[]): Promise<Record<string, Record<ExtraSpace, string[]>>> {
  if (!userIds.length) return {};
  const rows = await sql<{ user_id: string; space: ExtraSpace; names: string[] }[]>`select tm.user_id, s.space, array_agg(t.name order by tm.is_primary desc, t.name) as names
    from team_members tm join teams t on t.id = tm.team_id and not t.archived cross join unnest(array['sales', 'marketing']) as s(space)
    where tm.user_id = any(${userIds}::uuid[]) and s.space = any(t.default_spaces) group by tm.user_id, s.space`;
  const out: Record<string, Record<ExtraSpace, string[]>> = {};
  for (const r of rows) (out[r.user_id] ??= { sales: [], marketing: [] })[r.space] = r.names;
  return out;
}
/** 지금 쓰는 공간(업무 포함, 관리자 여부와 상관없이 예외·팀 기본만) */
export async function effectiveSpaces(sql: Sql, userIds: string[]): Promise<Record<string, string[]>> {
  if (!userIds.length) return {};
  const rows = await sql<{ user_id: string; spaces: string[] }[]>`select user_id, spaces from space_members_eff where user_id = any(${userIds}::uuid[])`;
  return Object.fromEntries(rows.map((r) => [r.user_id, r.spaces]));
}
/**
 * 공간 고르기 저장 — true/false = 그렇게 쓰게, null = 팀 기본 따르기. 팀 기본과 같은 값은 예외로 남기지 않는다(예외 수 = 정말 다른 것만).
 * 부서·팀을 바꾼 뒤에 부르면 바뀐 팀 기본으로 견준다. 돌려주는 값 = 저장 뒤 쓰는 공간
 */
export async function setSpaceChoice(sql: Sql, tenant: string, userId: string, want: SpaceChoice, by: string | null): Promise<string[]> {
  const src = (await teamSpaceSources(sql, [userId]))[userId];
  for (const s of EXTRA_SPACES) {
    if (!(s in want)) continue;
    const v = want[s];
    const team = (src?.[s]?.length ?? 0) > 0;
    if (v === null || v === undefined || v === team) await sql`delete from space_exceptions where user_id = ${userId} and space = ${s}`;
    else await sql`insert into space_exceptions (user_id, tenant, space, enabled, updated_by) values (${userId}, ${tenant}, ${s}, ${v}, ${by})
      on conflict (user_id, space) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now()`;
  }
  return (await effectiveSpaces(sql, [userId]))[userId] ?? ['work'];
}
/**
 * 관리자가 아닌 사람(사용자 관리 '편집' 권한만 받은 사람)이 부서·팀을 바꿀 때 — 팀 기본 공간이 따라 바뀌어 영업·마케팅 공간이 열리거나 닫히지 않게,
 * 바뀌기 전 공간을 개인 예외로 고정한다(공간을 바꾸는 것은 대표·관리자만 — 예전 '직원별 공간'과 같은 경계)
 */
export async function keepSpaces<T>(sql: Sql, tenant: string, userIds: string[], by: string, fn: () => Promise<T>): Promise<T> {
  const ids = [...new Set(userIds)];
  const before = await effectiveSpaces(sql, ids);
  const out = await fn();
  const after = await effectiveSpaces(sql, ids);
  for (const id of ids) {
    const b = before[id] ?? ['work']; const a = after[id] ?? ['work'];
    const want: SpaceChoice = {};
    for (const s of EXTRA_SPACES) if (b.includes(s) !== a.includes(s)) want[s] = b.includes(s);
    if (Object.keys(want).length) await setSpaceChoice(sql, tenant, id, want, by);
  }
  return out;
}
