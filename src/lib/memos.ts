// #1135 메모 · 주요 메모(대표 11/23 · 설계 docs/research/SECURE_MEMO_DESIGN_2026-11-23.md)
// - 메모마다 볼 사람(사람·부서 + 보기/고치기). 기본 = 만든 사람만. 대표·관리자도 자동으로 보지 못함(권한 없으면 404)
// - 주요 메모의 아이디·비밀번호·참고는 암호문으로만 저장(memoVault). 목록·상세 응답에는 절대 넣지 않고, [보기]·[복사] 때만 따로(본인 확인 10분 안)
// - 모든 보기·복사·고치기·볼 사람 바꾸기를 감사 기록(값은 기록하지 않음). AI·알림·메일·내보내기·검색에는 넣지 않는다(이 파일 밖에서 memos 를 읽지 않음)
import { z } from 'zod';
import { db, type Sql } from './db';
import { badRequest, forbidden, HttpError, notFound } from './errors';
import { audit } from './log';
import { isUuid } from './access';
import { requireMenu } from './menuPerms';
import { decrypt, verifyPassword } from './crypto';
import { verifyTotp } from './totp';
import { openSecret, sealSecret, vaultReady, VAULT_VER, type MemoSecret } from './memoVault';
import { tenantOf, type SessionUser } from './types';
import { zUuid } from './api';
import { superAdmin } from './superAdmin';

const UNLOCK_MIN = 10;
type Level = 'view' | 'edit';
type MemoRow = { id: string; kind: 'note' | 'secret'; title: string; body: string | null; site_url: string | null; secret_ct: string | null; created_by: string; level: Level | null; deleted_at: Date | null };

/** 대표 12/28: 슈퍼관리자는 우리 회사 모든 메모의 볼 사람을 바꿀 수 있고, 휴지통 메모를 되살리는 것도 슈퍼관리자만.
 *  내용·아이디·비밀번호는 여전히 볼 사람에 들어가야(주요 메모는 본인 확인까지) 볼 수 있다 — 바꾼 기록은 그 메모 기록에 '슈퍼관리자'로 남음 */
// 다른 회사(고객사)에는 플랫폼 슈퍼관리자가 없으므로 그 회사 대표(owner)가 자기 회사 안의 메모 슈퍼관리자 — 없으면 고객사에선 아무도 못 되살림(Claude 검토 지적)
//  우리 회사(default)는 대표 지시대로 슈퍼관리자 계정만(대표 권한 계정이 여럿이어도 넓히지 않음)
export const isMemoSuper = (u: SessionUser) => !u.support && (!!u.platformAdmin || (tenantOf(u) !== 'default' && u.role === 'owner'));

async function gate(u: SessionUser) {
  if (u.support) throw notFound(); // 지원 모드(플랫폼 운영자가 고객사 화면을 보는 중)에는 메모를 아예 보이지 않음
  await requireMenu(u, 'memos', 'use');
}

/** 나의 부서와 그 위 부서들 — 부서에 공유된 메모는 그 부서와 아래 부서 사람 모두가 받는다.
 *  #193: 팀(본사·사업부·부서·팀)도 같은 규칙 — 내가 속한 팀과 그 위 팀들 */
const myUnits = (sql: Sql, u: SessionUser) => sql`with recursive my_units as (
    select o.id, o.parent_id from org_units o join memberships mb on mb.org_unit_id = o.id where mb.user_id = ${u.id} and o.tenant = ${tenantOf(u)}
    union select p.id, p.parent_id from org_units p join my_units c on p.id = c.parent_id
  ), my_teams as (
    select t.id, t.parent_id from teams t join team_members tm on tm.team_id = t.id where tm.user_id = ${u.id} and t.tenant = ${tenantOf(u)} and not t.archived
    union select p.id, p.parent_id from teams p join my_teams c on p.id = c.parent_id
  )`;
// only_this(대표 12/28 '본사만'): 그 부서·팀에 직접 속한 사람만 — 아래 부서·팀 사람은 빠짐
const mine = (sql: Sql, u: SessionUser) => sql`(a.user_id = ${u.id}
    or (not a.only_this and (a.org_unit_id in (select id from my_units) or a.team_id in (select id from my_teams)))
    or (a.only_this and (a.org_unit_id in (select mb.org_unit_id from memberships mb where mb.user_id = ${u.id})
      or a.team_id in (select tm.team_id from team_members tm join teams t on t.id = tm.team_id and not t.archived where tm.user_id = ${u.id}))))`;
/** 이 메모에서 나의 단계(없으면 null) — 만든 사람은 늘 '고치기'.
 *  대표 12/28 "팀단위에서 메모한게 슈퍼관리자 계정에서 보이지 않음": 대표 12/28 "슈퍼관리자 계정은 모든 메모를 다 볼 수 있도록": 슈퍼관리자는 회사의 모든 메모를 '보기'로 본다(주요 메모 포함 — 아이디·비밀번호는 본인 확인 뒤·열 때마다 기록).
 *  고치기·지우기·볼 사람 바꾸기는 그대로 만든 사람·고치기 권한(볼 사람 바꾸기·되살리기는 슈퍼관리자 별도 기능) */
const levelOf = (sql: Sql, u: SessionUser) => sql`(case when m.created_by = ${u.id} then 'edit'
    when exists (select 1 from memo_access a where a.memo_id = m.id and a.level = 'edit' and ${mine(sql, u)}) then 'edit'
    when exists (select 1 from memo_access a where a.memo_id = m.id and ${mine(sql, u)}) then 'view'
    when ${isMemoSuper(u)}::boolean then 'view' end)`;

async function loadMemo(u: SessionUser, id: string, need: Level = 'view', opts: { deleted?: boolean } = {}) {
  if (!isUuid(id)) throw notFound();
  const sql = db();
  const [m] = await sql<MemoRow[]>`${myUnits(sql, u)}
    select m.id, m.kind, m.title, m.body, m.site_url, m.secret_ct, m.created_by, m.deleted_at, ${levelOf(sql, u)} as level
    from memos m where m.id = ${id} and m.tenant = ${tenantOf(u)}`;
  if (!m || !m.level || (!!m.deleted_at !== !!opts.deleted)) throw notFound();
  if (need === 'edit' && m.level !== 'edit') throw forbidden('이 메모를 고칠 권한이 없습니다 — 만든 사람이나 고치기 권한을 받은 사람에게 요청하세요');
  return m;
}

/** 슈퍼관리자: 볼 사람이 아니어도 그 메모의 머리(제목·종류·만든 사람)만 — 내용·암호문은 꺼내지 않음 */
async function loadForSuper(u: SessionUser, id: string, opts: { deleted?: boolean } = {}) {
  if (!isMemoSuper(u)) throw notFound();
  if (!isUuid(id)) throw notFound();
  const [m] = await db()<{ id: string; kind: 'note' | 'secret'; title: string; created_by: string; deleted_at: Date | null }[]>`select id, kind, title, created_by, deleted_at from memos where id = ${id} and tenant = ${tenantOf(u)}`;
  if (!m || (!!m.deleted_at !== !!opts.deleted)) throw notFound();
  return m;
}

/** 사이트 주소: http(s) 만(자바스크립트 주소 등 막음). 'example.com' 처럼 적으면 그대로 두고 화면이 https:// 를 붙여 연다 */
function cleanUrl(s: string | undefined | null) {
  const v = (s ?? '').trim();
  if (!v) return null;
  const m = v.match(/^([a-z][a-z0-9+.-]*):/i);
  if (m && !/^https?$/i.test(m[1])) throw badRequest('사이트 주소는 http:// 또는 https:// 로 시작하거나 example.com 처럼 적어 주세요');
  return v;
}

const accessItem = z.object({ userId: zUuid.optional(), unitId: zUuid.optional(), teamId: zUuid.optional(), level: z.enum(['view', 'edit']), onlyThis: z.boolean().optional() })
  .refine((x) => [x.userId, x.unitId, x.teamId].filter(Boolean).length === 1, '사람·부서·팀 중 하나를 고르세요');
type AccessItem = z.infer<typeof accessItem>;
const secretFields = { username: z.string().max(300).optional(), password: z.string().max(500).optional(), note: z.string().max(5000).optional() };
export const memoInput = z.object({
  kind: z.enum(['note', 'secret']),
  title: z.string().trim().min(1, '제목을 적어 주세요').max(120),
  body: z.string().max(20000).optional(),
  siteUrl: z.string().trim().max(500).optional(),
  ...secretFields,
  access: z.array(accessItem).max(200).default([]),
});
export const memoUpdateInput = z.object({
  title: z.string().trim().min(1, '제목을 적어 주세요').max(120).optional(),
  body: z.string().max(20000).optional(),
  siteUrl: z.string().trim().max(500).optional(),
  ...secretFields,
});
export const memoAccessInput = z.object({ access: z.array(accessItem).max(200) });
export const revealInput = z.object({ fields: z.array(z.enum(['username', 'password', 'note'])).min(1).max(3), purpose: z.enum(['view', 'copy']).default('view') });
export const unlockInput = z.object({ password: z.string().max(200).optional(), code: z.string().trim().max(8).optional() });

/** 볼 사람 목록 검사: 같은 회사의 사용 중인 사람·부서만, 만든 사람은 빼고(늘 고치기), 같은 대상이 두 번이면 높은 단계 */
async function cleanAccess(sql: Sql, u: SessionUser, creatorId: string, list: AccessItem[]) {
  const t = tenantOf(u);
  const users = [...new Set(list.filter((x) => x.userId && x.userId !== creatorId).map((x) => x.userId!))];
  const units = [...new Set(list.filter((x) => x.unitId).map((x) => x.unitId!))];
  const teams = [...new Set(list.filter((x) => x.teamId).map((x) => x.teamId!))];
  if (users.length) {
    const ok = await sql<{ id: string }[]>`select id from users where id = any(${users}) and tenant = ${t} and status in ('active', 'invited') and deleted_at is null`;
    if (ok.length !== users.length) throw badRequest('같은 회사의 사용 중인 사람만 고를 수 있습니다');
  }
  if (units.length) {
    const ok = await sql<{ id: string }[]>`select id from org_units where id = any(${units}) and tenant = ${t}`;
    if (ok.length !== units.length) throw badRequest('같은 회사의 부서만 고를 수 있습니다');
  }
  if (teams.length) {
    const ok = await sql<{ id: string }[]>`select id from teams where id = any(${teams}) and tenant = ${t} and not archived`;
    if (ok.length !== teams.length) throw badRequest('같은 회사의 부서·팀만 고를 수 있습니다');
  }
  const out = new Map<string, AccessRow>();
  for (const x of list) {
    if (x.userId === creatorId) continue;
    const key = x.userId ? `u:${x.userId}` : x.teamId ? `t:${x.teamId}` : `o:${x.unitId}`;
    const prev = out.get(key);
    const only = !x.userId && !!x.onlyThis; // 사람에게는 의미 없음
    if (!prev) out.set(key, { userId: x.userId ?? null, unitId: x.unitId ?? null, teamId: x.teamId ?? null, level: x.level, onlyThis: only });
    else out.set(key, { ...prev, level: prev.level === 'edit' || x.level === 'edit' ? 'edit' : 'view', onlyThis: prev.onlyThis && only }); // 같은 대상이 두 번이면 넓은 쪽
  }
  return [...out.values()];
}
type AccessRow = { userId: string | null; unitId: string | null; teamId: string | null; level: Level; onlyThis?: boolean };
async function writeAccess(sql: Sql, memoId: string, rows: AccessRow[]) {
  await sql`delete from memo_access where memo_id = ${memoId}`;
  for (const r of rows) await sql`insert into memo_access (memo_id, user_id, org_unit_id, team_id, level, only_this) values (${memoId}, ${r.userId}, ${r.unitId}, ${r.teamId}, ${r.level}, ${!r.userId && !!r.onlyThis})`;
}
/** #196: 이 볼 사람 목록이면 만든 사람 말고 몇 명이 보는지(사용 중인 사람) — 주요 메모 저장 전 'n명이 볼 수 있음' 안내 */
async function audienceOf(sql: Sql, tenant: string, creatorId: string, rows: AccessRow[]) {
  const users = rows.filter((r) => r.userId).map((r) => r.userId!);
  const units = rows.filter((r) => r.unitId && !r.onlyThis).map((r) => r.unitId!), teams = rows.filter((r) => r.teamId && !r.onlyThis).map((r) => r.teamId!);
  const unitsOnly = rows.filter((r) => r.unitId && r.onlyThis).map((r) => r.unitId!), teamsOnly = rows.filter((r) => r.teamId && r.onlyThis).map((r) => r.teamId!);
  if (!rows.length) return 0;
  const [{ n }] = await sql<{ n: number }[]>`with recursive su as (select id from org_units where id = any(${units}::uuid[]) and tenant = ${tenant}
      union select o.id from org_units o join su on o.parent_id = su.id),
    st as (select id from teams where id = any(${teams}::uuid[]) and tenant = ${tenant} and not archived
      union select t.id from teams t join st on t.parent_id = st.id where not t.archived)
    select count(distinct x.id)::int n from users x where x.tenant = ${tenant} and x.status = 'active' and x.deleted_at is null and x.id <> ${creatorId}
      and (x.id = any(${users}::uuid[]) or exists (select 1 from memberships mb where mb.user_id = x.id and (mb.org_unit_id in (select id from su) or mb.org_unit_id = any(${unitsOnly}::uuid[])))
        or exists (select 1 from team_members tm join teams tt on tt.id = tm.team_id and not tt.archived and tt.tenant = ${tenant} where tm.user_id = x.id and (tm.team_id in (select id from st) or tm.team_id = any(${teamsOnly}::uuid[]))))`;
  return n;
}

/** 대표 12/28 '본사는 4명인데 7명': 이름이 같은 '본사' 조직(전 직원 소속)과 '본사' 부서·팀이 헷갈림 → 볼 사람 줄마다 몇 명인지(사람 이름은 내지 않음) */
const accessKey = (r: AccessRow) => r.userId ? `u:${r.userId}` : r.teamId ? `t:${r.teamId}` : `o:${r.unitId}`;
const NOBODY = '00000000-0000-0000-0000-000000000000';
async function audienceBy(sql: Sql, tenant: string, rows: AccessRow[]) {
  const out: Record<string, number> = {};
  for (const r of rows.filter((x) => !x.userId)) out[accessKey(r)] = await audienceOf(sql, tenant, NOBODY, [r]); // 부서·팀·조직 줄 모두(저장 상한 200), 아무도 빼지 않은 인원 — GPT MEMO-3
  return out;
}

async function unlockedUntil(sql: Sql, u: SessionUser) {
  const [s] = await sql<{ until: Date | null }[]>`select case when memo_unlocked_until > now() then memo_unlocked_until end as until from sessions where id = ${u.sessionId ?? ''} and revoked_at is null`;
  return s?.until ?? null;
}
async function authMethod(sql: Sql, u: SessionUser) {
  const [r] = await sql<{ pw: boolean; totp: boolean }[]>`select password_hash is not null as pw, (totp_enabled_at is not null and totp_secret is not null) as totp from users where id = ${u.id}`;
  return r?.totp ? 'totp' as const : r?.pw ? 'password' as const : 'relogin' as const;
}

/** 메모 화면 첫 정보: 주요 메모를 쓸 수 있는지(키), 본인 확인이 언제까지인지, 확인 방법 */
export async function memoStatus(u: SessionUser) {
  await gate(u);
  const sql = db();
  return { secretReady: vaultReady(), unlockedUntil: await unlockedUntil(sql, u), method: await authMethod(sql, u), unlockMinutes: UNLOCK_MIN, superAdmin: isMemoSuper(u) };
}

const PAGE = 300;
export async function listMemos(u: SessionUser, q: { kind?: string | null; q?: string | null; deleted?: boolean; manage?: boolean; page?: number; owner?: string | null; team?: string | null }) {
  await gate(u);
  const sql = db();
  const sup = isMemoSuper(u);
  if (q.manage && !sup) throw notFound();
  const all = sup && (q.manage || q.deleted); // 슈퍼관리자: 전체 관리·휴지통은 회사의 모든 메모(볼 사람이 아닌 메모는 내용 미리보기 없이 제목만)
  const kind = q.kind === 'note' || q.kind === 'secret' ? q.kind : '';
  const term = (q.q ?? '').trim().slice(0, 100);
  const page = Math.min(Math.max(0, Math.floor(q.page ?? 0) || 0), 200);
  const like = `%${term.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  // 대표 12/28 계정별·팀별 보기: 만든 사람(계정) / 공유된 부서·팀 — 보이는 메모 안에서만 거름
  const owner = q.owner === 'me' ? u.id : q.owner && isUuid(q.owner) ? q.owner : null;
  const team = q.team && isUuid(q.team) ? q.team : null;
  const rows = await sql<any[]>`${myUnits(sql, u)}
    select * from (
      select m.id, m.kind, m.title, case when m.kind = 'note' then left(m.body, 160) end as preview_raw,
        (${term} <> '' and m.kind = 'note' and coalesce(m.body, '') ilike ${like}) as body_hit, m.site_url, m.created_at, m.updated_at, m.deleted_at,
        m.created_by, cu.name as creator_name, du.name as deleted_by_name, ${levelOf(sql, u)} as level,
        (select count(*) filter (where a.user_id is not null) from memo_access a where a.memo_id = m.id)::int as share_users,
        (select count(*) filter (where a.org_unit_id is not null) from memo_access a where a.memo_id = m.id)::int as share_units,
        (select count(*) filter (where a.team_id is not null) from memo_access a where a.memo_id = m.id)::int as share_teams
      from memos m left join users cu on cu.id = m.created_by left join users du on du.id = m.deleted_by
      where m.tenant = ${tenantOf(u)} and ${q.deleted ? sql`m.deleted_at is not null` : sql`m.deleted_at is null`}
        and (${kind} = '' or m.kind = ${kind})
        and (${owner}::uuid is null or m.created_by = ${owner}::uuid)
        and (${team}::uuid is null or exists (select 1 from memo_access ta where ta.memo_id = m.id and ta.team_id = ${team}::uuid))
    ) x where ${all ? sql`true` : q.deleted ? sql`x.level = 'edit'` : sql`x.level is not null`}
      and (${term} = '' or x.title ilike ${like} or (x.level is not null and (coalesce(x.site_url, '') ilike ${like} or x.body_hit)))
    order by ${q.deleted ? sql`x.deleted_at desc` : sql`x.updated_at desc`}, x.id limit ${PAGE + 1} offset ${page * PAGE}`; // 300건씩(전체 관리·휴지통이 많아도 넘겨 볼 수 있게 — GPT MEMO-01)
  // 본문은 볼 사람일 때만 미리보기로(슈퍼관리자라도 볼 사람이 아니면 내용·본문 검색 없음)
  const more = rows.length > PAGE;
  const memos = rows.slice(0, PAGE).map(({ preview_raw, body_hit: _h, ...r }) => ({ ...r, preview: r.level ? preview_raw : null, site_url: r.level ? r.site_url : null, // 사이트 주소도 볼 사람만(Claude 검토 지적)
    ...(r.deleted_at ? { purge_at: new Date(+new Date(r.deleted_at) + 30 * 864e5) } : {}) }));
  return { memos, secretReady: vaultReady(), superAdmin: sup, page, more };
}

const accessRows = (sql: Sql, memoId: string) => sql<any[]>`select a.user_id, a.org_unit_id, a.team_id, a.level, a.only_this, x.name as user_name, x.status as user_status, o.name as unit_name, tm.name as team_name
    from memo_access a left join users x on x.id = a.user_id left join org_units o on o.id = a.org_unit_id left join teams tm on tm.id = a.team_id
    where a.memo_id = ${memoId} order by a.level desc, coalesce(x.name, tm.name, o.name)`;
const accessView = (access: any[]) => access.map((a) => ({ userId: a.user_id, unitId: a.org_unit_id, teamId: a.team_id, level: a.level, name: a.user_name ?? a.team_name ?? a.unit_name ?? '(지워짐)', kind: a.user_id ? 'user' : a.team_id ? 'team' : 'unit', inactive: a.user_id ? a.user_status !== 'active' : false, onlyThis: !!a.only_this }));
const toRows = (access: any[]): AccessRow[] => access.map((a) => ({ userId: a.user_id, unitId: a.org_unit_id, teamId: a.team_id, level: a.level, onlyThis: !!a.only_this }));

export async function getMemo(u: SessionUser, id: string) {
  await gate(u);
  const m = await loadMemo(u, id);
  const sql = db();
  const access = await accessRows(sql, m.id);
  const [c] = await sql<{ name: string; updated_at: Date; created_at: Date; updater: string | null }[]>`select cu.name, m.updated_at, m.created_at, uu.name as updater from memos m
    left join users cu on cu.id = m.created_by left join users uu on uu.id = m.updated_by where m.id = ${m.id}`;
  return {
    memo: { id: m.id, kind: m.kind, title: m.title, body: m.kind === 'note' ? m.body : null, siteUrl: m.site_url, createdBy: m.created_by, creatorName: c?.name ?? null, createdAt: c?.created_at, updatedAt: c?.updated_at, updaterName: c?.updater ?? null, level: m.level, isCreator: m.created_by === u.id },
    access: accessView(access),
    audience: await audienceOf(sql, tenantOf(u), m.created_by, toRows(access)),
    audienceBy: await audienceBy(sql, tenantOf(u), toRows(access)),
    unlockedUntil: m.kind === 'secret' ? await unlockedUntil(sql, u) : null,
  };
}

/** 슈퍼관리자 [전체 관리]: 그 메모의 제목·종류·만든 사람·볼 사람만(내용·아이디·비밀번호 없음) */
export async function memoAdminView(u: SessionUser, id: string) {
  await gate(u);
  const m = await loadForSuper(u, id);
  const sql = db();
  const access = await accessRows(sql, m.id);
  const [c] = await sql<{ name: string | null; updated_at: Date }[]>`select cu.name, m.updated_at from memos m left join users cu on cu.id = m.created_by where m.id = ${m.id}`;
  return { memo: { id: m.id, kind: m.kind, title: m.title, createdBy: m.created_by, creatorName: c?.name ?? null, updatedAt: c?.updated_at },
    access: accessView(access), audience: await audienceOf(sql, tenantOf(u), m.created_by, toRows(access)), audienceBy: await audienceBy(sql, tenantOf(u), toRows(access)) };
}

export async function createMemo(u: SessionUser, i: z.infer<typeof memoInput>, ip: string | null) {
  await gate(u);
  const sql = db();
  const t = tenantOf(u);
  const access = await cleanAccess(sql, u, u.id, i.access);
  if (i.kind === 'secret' && !vaultReady()) throw new HttpError(503, 'vault_off', '주요 메모 암호화 키가 아직 설정되지 않았습니다 — 플랫폼 관리자 설정이 필요합니다(일반 메모는 쓸 수 있습니다)');
  const id = await sql.begin(async (tx) => {
    const [m] = await tx<{ id: string }[]>`insert into memos (tenant, kind, title, body, site_url, created_by, updated_by)
      values (${t}, ${i.kind}, ${i.title}, ${i.kind === 'note' ? (i.body ?? '') : null}, ${i.kind === 'secret' ? cleanUrl(i.siteUrl) : null}, ${u.id}, ${u.id}) returning id`;
    if (i.kind === 'secret') {
      const ct = sealSecret(t, m.id, { username: i.username ?? '', password: i.password ?? '', note: i.note ?? '' });
      await tx`update memos set secret_ct = ${ct}, key_ver = ${VAULT_VER} where id = ${m.id}`;
    }
    await writeAccess(tx as unknown as Sql, m.id, access);
    return m.id;
  });
  await audit(sql, u.id, 'memo.create', 'memo', id, { kind: i.kind, title: i.title, shares: access.length }, ip);
  return { id, audience: await audienceOf(sql, t, u.id, access) };
}

export async function updateMemo(u: SessionUser, id: string, i: z.infer<typeof memoUpdateInput>, ip: string | null) {
  await gate(u);
  const m = await loadMemo(u, id, 'edit');
  const sql = db();
  const t = tenantOf(u);
  const touchesSecret = i.username !== undefined || i.password !== undefined || i.note !== undefined;
  const changed: string[] = [];
  let ct: string | null = null;
  if (m.kind === 'secret' && touchesSecret) {
    if (!(await unlockedUntil(sql, u))) throw new HttpError(403, 'memo_locked', '아이디·비밀번호를 바꾸려면 먼저 본인 확인을 해 주세요');
    const cur = openSecret(t, m.id, m.secret_ct);
    const next: MemoSecret = { ...cur };
    for (const k of ['username', 'password', 'note'] as const) if (i[k] !== undefined && i[k] !== cur[k]) { next[k] = i[k]; changed.push(k); }
    if (changed.length) ct = sealSecret(t, m.id, next);
  }
  if (i.title !== undefined && i.title !== m.title) changed.push('title');
  if (m.kind === 'note' && i.body !== undefined && i.body !== m.body) changed.push('body');
  const url = m.kind === 'secret' && i.siteUrl !== undefined ? cleanUrl(i.siteUrl) : m.site_url;
  if (url !== m.site_url) changed.push('siteUrl');
  if (!changed.length) return { ok: true, changed };
  await sql`update memos set title = ${i.title ?? m.title}, body = ${m.kind === 'note' ? (i.body ?? m.body) : null}, site_url = ${url},
    secret_ct = ${ct ?? m.secret_ct}, key_ver = ${ct ? VAULT_VER : sql`key_ver`}, updated_by = ${u.id}, updated_at = now() where id = ${m.id}`;
  await audit(sql, u.id, 'memo.update', 'memo', m.id, { fields: changed }, ip); // 무엇을 바꿨는지만(값 없음)
  return { ok: true, changed };
}

export async function setMemoAccess(u: SessionUser, id: string, i: z.infer<typeof memoAccessInput>, ip: string | null) {
  await gate(u);
  // 고치기 권한이 있으면 그대로, 없으면 슈퍼관리자만(대표 12/28) — 그 외는 지금처럼 404/403
  const m = await loadMemo(u, id, 'edit').catch(async (e) => { if (isMemoSuper(u)) return { ...(await loadForSuper(u, id)), bySuper: true as const }; throw e; });
  const bySuper = 'bySuper' in m;
  const sql = db();
  const before = await sql<{ user_id: string | null; org_unit_id: string | null; team_id: string | null; level: string; only_this: boolean }[]>`select user_id, org_unit_id, team_id, level, only_this from memo_access where memo_id = ${m.id}`;
  const rows = await cleanAccess(sql, u, m.created_by, i.access);
  // 고치기 권한을 받은 사람이 자기 자신을 빼면 더 이상 고칠 수 없음 — 그래도 허용(본인 선택), 만든 사람은 늘 남음
  await sql.begin((tx) => writeAccess(tx as unknown as Sql, m.id, rows));
  const key = (x: { user_id?: string | null; org_unit_id?: string | null; team_id?: string | null; userId?: string | null; unitId?: string | null; teamId?: string | null }) =>
    (x.user_id ?? x.userId) ? `u:${x.user_id ?? x.userId}` : (x.team_id ?? x.teamId) ? `t:${x.team_id ?? x.teamId}` : `o:${x.org_unit_id ?? x.unitId}`;
  const b = new Map(before.map((x) => [key(x), x.only_this ? `${x.level}:only` : x.level])), a = new Map(rows.map((x) => [key(x), x.onlyThis ? `${x.level}:only` : x.level])); // ':only' = 아래 제외
  const added = [...a].filter(([k]) => !b.has(k)).map(([k, l]) => `${k}:${l}`), removed = [...b.keys()].filter((k) => !a.has(k)), changedLv = [...a].filter(([k, l]) => b.has(k) && b.get(k) !== l).map(([k, l]) => `${k}:${l}`);
  await audit(sql, u.id, 'memo.share', 'memo', m.id, { added, removed, changed: changedLv, ...(bySuper ? { bySuper: true } : {}) }, ip);
  return { ok: true, count: rows.length, audience: await audienceOf(sql, tenantOf(u), m.created_by, rows) };
}

/** 본인 확인: 2단계 인증을 켠 사람은 코드, 아니면 비밀번호, 비밀번호가 없는 소셜 계정은 '10분 안에 다시 로그인한 화면' */
export async function unlockMemos(u: SessionUser, i: z.infer<typeof unlockInput>, ip: string | null) {
  await gate(u);
  const sql = db();
  const [{ c }] = await sql<{ c: number }[]>`select count(*)::int c from audit_logs where action = 'memo.unlock_failed' and actor_id = ${u.id} and created_at > now() - interval '15 minutes'`;
  if (c >= 5) throw new HttpError(429, 'too_many', '본인 확인을 여러 번 틀렸습니다 — 15분 뒤 다시 해 주세요');
  const [r] = await sql<{ password_hash: string | null; totp_secret: string | null; totp_enabled_at: Date | null }[]>`select password_hash, totp_secret, totp_enabled_at from users where id = ${u.id}`;
  const method = await authMethod(sql, u);
  let ok = false;
  if (method === 'totp') ok = !!i.code && verifyTotp(decrypt(r.totp_secret!), i.code);
  else if (method === 'password') ok = !!i.password && (await verifyPassword(i.password, r.password_hash));
  else {
    const [s] = await sql<{ ok: boolean }[]>`select created_at > now() - interval '10 minutes' as ok from sessions where id = ${u.sessionId ?? ''}`;
    ok = !!s?.ok;
  }
  if (!ok) {
    await audit(sql, u.id, 'memo.unlock_failed', 'user', u.id, { method }, ip);
    throw new HttpError(400, 'bad_auth', method === 'totp' ? '2단계 인증 코드가 맞지 않습니다 — OTP 앱의 최신 6자리를 입력하세요'
      : method === 'password' ? '비밀번호가 맞지 않습니다' : '소셜 계정은 로그아웃 후 다시 로그인하고 10분 안에 열어 주세요');
  }
  const [s] = await sql<{ until: Date }[]>`update sessions set memo_unlocked_until = now() + ${UNLOCK_MIN} * interval '1 minute' where id = ${u.sessionId ?? ''} returning memo_unlocked_until as until`;
  await audit(sql, u.id, 'memo.unlock', 'user', u.id, { method }, ip);
  return { unlockedUntil: s?.until ?? null };
}
/** 본인 확인 끝내기([잠그기]) */
export async function lockMemos(u: SessionUser) {
  await gate(u);
  await db()`update sessions set memo_unlocked_until = null where id = ${u.sessionId ?? ''}`;
  return { ok: true };
}

/** [보기]·[복사]: 본인 확인 10분 안에만, 고른 칸만 돌려줌. 누가·언제·어느 칸을 열었는지 기록(값은 기록하지 않음) */
export async function revealMemo(u: SessionUser, id: string, i: z.infer<typeof revealInput>, ip: string | null) {
  await gate(u);
  const m = await loadMemo(u, id);
  if (m.kind !== 'secret') throw badRequest('주요 메모가 아닙니다');
  const sql = db();
  const until = await unlockedUntil(sql, u);
  if (!until) throw new HttpError(403, 'memo_locked', '본인 확인이 필요합니다');
  const data = openSecret(tenantOf(u), m.id, m.secret_ct);
  const values: MemoSecret = {};
  for (const f of i.fields) values[f] = data[f] ?? '';
  await audit(sql, u.id, 'memo.reveal', 'memo', m.id, { fields: i.fields, purpose: i.purpose }, ip);
  return { values, unlockedUntil: until };
}

export async function deleteMemo(u: SessionUser, id: string, ip: string | null) {
  await gate(u);
  const m = await loadMemo(u, id, 'edit');
  const sql = db();
  await sql`update memos set deleted_at = now(), deleted_by = ${u.id} where id = ${m.id}`;
  await audit(sql, u.id, 'memo.delete', 'memo', m.id, { title: m.title }, ip);
  return { ok: true };
}
/** 휴지통 메모 되살리기 — 슈퍼관리자만(대표 12/28: 다른 사람이 실수·고의로 지운 메모 복구). 만든 사람·볼 사람·내용은 지우기 전 그대로 돌아옴 */
export async function restoreMemo(u: SessionUser, id: string, ip: string | null) {
  await gate(u);
  if (!isMemoSuper(u)) throw forbidden('지운 메모 되살리기는 슈퍼관리자만 할 수 있습니다 — 슈퍼관리자에게 요청하세요');
  const m = await loadForSuper(u, id, { deleted: true });
  const sql = db();
  // 동시에 두 명이 눌러도 실제로 되살린 한 번만 성공·기록(GPT MEMO-02)
  const [d] = await sql<{ deleted_by: string | null; deleted_at: Date }[]>`update memos n set deleted_at = null, deleted_by = null from memos o
    where n.id = ${m.id} and o.id = n.id and n.deleted_at is not null returning o.deleted_by, o.deleted_at`;
  if (!d) throw notFound();
  await audit(sql, u.id, 'memo.restore', 'memo', m.id, { title: m.title, deletedBy: d?.deleted_by ?? null, deletedAt: d?.deleted_at ?? null, bySuper: true }, ip);
  return { ok: true };
}

/** 그 메모의 기록(만들기·고치기·볼 사람 바꾸기·보기·복사·지우기) — 고치기 권한자만 */
export async function memoLog(u: SessionUser, id: string) {
  await gate(u);
  const m = await loadMemo(u, id, 'edit').catch(async (e) => {
    if (!isMemoSuper(u)) throw e;
    return loadForSuper(u, id).catch(() => loadForSuper(u, id, { deleted: true })); // 슈퍼관리자: 누가 지웠는지 보려고 휴지통 메모 기록도
  });
  const rows = await db()<any[]>`select a.id, a.action, a.detail, a.created_at, x.name as actor_name from audit_logs a left join users x on x.id = a.actor_id
    where a.target_type = 'memo' and a.target_id = ${m.id} order by a.id desc limit 200`;
  return { log: rows.map((r) => ({ id: r.id, action: r.action, at: r.created_at, actor: r.actor_name, fields: r.detail?.fields ?? null, purpose: r.detail?.purpose ?? null, added: r.detail?.added?.length ?? 0, removed: r.detail?.removed?.length ?? 0, bySuper: !!r.detail?.bySuper })) };
}

/** 볼 사람 고르기용: 같은 회사 사람·부서(메모 화면 안에서만 씀) */
export async function memoPeople(u: SessionUser, opts: { includeMe?: boolean } = {}) {
  await gate(u);
  const sql = db();
  const t = tenantOf(u);
  const me = opts.includeMe && isMemoSuper(u) ? null : u.id; // 슈퍼관리자 [전체 관리]에서는 자기 자신도 볼 사람에 넣을 수 있음
  const [users, units, teams, [mine], [myUnit]] = await Promise.all([
    sql<{ id: string; name: string; email: string }[]>`select id, name, email from users where tenant = ${t} and status = 'active' and deleted_at is null and (${me}::uuid is null or id <> ${me}::uuid) order by name limit 1000`,
    sql<{ id: string; name: string; parent_id: string | null }[]>`select id, name, parent_id from org_units where tenant = ${t} and active order by sort, name limit 500`,
    sql<{ id: string; name: string; parent_id: string | null; kind: string }[]>`select id, name, parent_id, kind from teams where tenant = ${t} and not archived order by name limit 500`,
    // #196 새 메모 기본 공개 = 쓴 사람의 주 소속 팀(없으면 첫 소속 팀 → 부서·조직 단위)
    sql<{ team_id: string }[]>`select tm.team_id from team_members tm join teams x on x.id = tm.team_id and not x.archived where tm.user_id = ${u.id} and x.tenant = ${t} order by tm.is_primary desc, tm.added_at limit 1`,
    sql<{ org_unit_id: string }[]>`select mb.org_unit_id from memberships mb join org_units o on o.id = mb.org_unit_id and o.active where mb.user_id = ${u.id} and o.tenant = ${t} order by o.sort limit 1`,
  ]);
  // 로컬 12/13(대표처럼 주 소속이 맨 위 '본사'이고 그 아래에 모든 팀이 있으면 기본이 사실상 전 직원): 기본 단위가 회사 전체를 덮으면 미리 넣지 않음 → '나만 보기'로 시작
  //  (defaultWide = 그 단위 이름 — 화면이 '기본 소속이 회사 전체라 나만 보기로 시작' 안내). 주 소속이 팀·부서면 #196 그대로
  const coversAll = <R extends { id: string; parent_id: string | null }>(rows: R[], id: string | null | undefined) => {
    const top = id ? rows.find((r) => r.id === id) : undefined; if (!top || top.parent_id || rows.length < 2) return false;
    const by = new Map(rows.map((r) => [r.id, r])); const under = (r: R) => { for (let x: R | undefined = r, n = 0; x && n < 50; x = x.parent_id ? by.get(x.parent_id) : undefined, n++) if (x.id === top.id) return true; return false; };
    return rows.every(under);
  };
  const teamId = mine?.team_id ?? null; const unitId = mine ? null : (myUnit?.org_unit_id ?? null);
  const wideTeam = coversAll(teams, teamId); const wideUnit = coversAll(units, unitId);
  const defaultWide = wideTeam ? teams.find((x) => x.id === teamId)?.name ?? null : wideUnit ? units.find((x) => x.id === unitId)?.name ?? null : null;
  // 대표 12/28 "본사가 본사 4명이고 본사+팀이 7명": 고를 때 '본사만 n명 / 본사 + 아래 부서·팀 n명'을 바로 보이게(이름은 안 냄, 숫자만)
  // 인원은 실제 열람 기준(audienceOf)과 똑같이: 목록 상한(500)·사용 안 하는 조직과 상관없이 전체 계층으로 센다(GPT MEMO-2)
  const [tm, mb, allTeams, allUnits] = await Promise.all([
    sql<{ team_id: string; user_id: string }[]>`select tm.team_id, tm.user_id from team_members tm join users x on x.id = tm.user_id and x.status = 'active' and x.deleted_at is null and x.tenant = ${t}
      join teams y on y.id = tm.team_id and not y.archived and y.tenant = ${t}`,
    sql<{ org_unit_id: string; user_id: string }[]>`select mb.org_unit_id, mb.user_id from memberships mb join users x on x.id = mb.user_id and x.status = 'active' and x.deleted_at is null and x.tenant = ${t}
      join org_units o on o.id = mb.org_unit_id and o.tenant = ${t}`,
    sql<{ id: string; parent_id: string | null }[]>`select id, parent_id from teams where tenant = ${t} and not archived`,
    sql<{ id: string; parent_id: string | null }[]>`select id, parent_id from org_units where tenant = ${t}`,
  ]);
  const counts = <R extends { id: string; parent_id: string | null }>(rows: R[], links: { g: string; u: string }[], tree: { id: string; parent_id: string | null }[]) => {
    const kids = new Map<string, string[]>(); for (const r of tree) if (r.parent_id) kids.set(r.parent_id, [...(kids.get(r.parent_id) ?? []), r.id]);
    const direct = new Map<string, Set<string>>(); for (const l of links) { if (!direct.has(l.g)) direct.set(l.g, new Set()); direct.get(l.g)!.add(l.u); }
    return rows.map((r) => {
      const all = new Set<string>(); const stack = [r.id]; const seen = new Set<string>();
      while (stack.length) { const id = stack.pop()!; if (seen.has(id)) continue; seen.add(id); for (const x of direct.get(id) ?? []) all.add(x); stack.push(...(kids.get(id) ?? [])); }
      return { ...r, only: direct.get(r.id)?.size ?? 0, all: all.size, sub: (kids.get(r.id)?.length ?? 0) > 0 };
    });
  };
  return { users, units: counts(units, mb.map((x) => ({ g: x.org_unit_id, u: x.user_id })), allUnits), teams: counts(teams, tm.map((x) => ({ g: x.team_id, u: x.user_id })), allTeams),
    defaultTeamId: wideTeam ? null : teamId, defaultUnitId: wideUnit ? null : unitId, defaultWide };
}

/** #196 볼 사람을 고르는 동안 '저장하면 n명이 볼 수 있음'(사람 이름은 내지 않음) */
export const audienceInput = z.object({ access: z.array(accessItem).max(200), memoId: zUuid.optional() });
export async function memoAudience(u: SessionUser, i: z.infer<typeof audienceInput>) {
  await gate(u);
  const sql = db();
  // 있는 메모의 볼 사람을 바꾸는 중이면 '만든 사람 말고'로 센다(슈퍼관리자가 남의 메모를 바꿀 때 만든 사람이 숫자에 섞이지 않게) — 고칠 수 있는 메모만
  const creator = i.memoId ? (await loadMemo(u, i.memoId, 'edit').catch(async (e) => { if (isMemoSuper(u)) return loadForSuper(u, i.memoId!); throw e; })).created_by : u.id;
  const rows = await cleanAccess(sql, u, creator, i.access);
  return { audience: await audienceOf(sql, tenantOf(u), creator, rows) };
}

/** 정기 실행: 휴지통 30일 지난 메모를 완전히 지움(암호문까지) */
export async function memoPurge(sql: Sql = db()) {
  const r = await sql`delete from memos where deleted_at < now() - interval '30 days'`;
  return r.count;
}

// ---------------- #1135 2단계: 퇴사 처리 연동 ----------------
/** 퇴사 처리 전에: 그 사람이 볼 수 있던 주요 메모(만든 것·사람 공유·부서 공유) — 인수인계로 만든 사람이 바뀌기 전에 모은다 */
export async function secretMemosSeenBy(tenant: string, userId: string) {
  // 대표 12/28: 슈퍼관리자는 모든 메모를 볼 수 있으므로, 슈퍼관리자가 나가면 회사의 모든 주요 메모가 비밀번호 바꾸기 대상
  const [w] = await db()<{ email: string; platform_admin: boolean; role: string }[]>`select email, platform_admin, role from users where id = ${userId} and tenant = ${tenant}`;
  const sup = !!w && (superAdmin(w.email, w.platform_admin) || (tenant !== 'default' && w.role === 'owner'));
  return db()<{ id: string; title: string; site_url: string | null; created_by: string }[]>`with recursive lu as (
      select o.id, o.parent_id from org_units o join memberships mb on mb.org_unit_id = o.id where mb.user_id = ${userId} and o.tenant = ${tenant}
      union select p.id, p.parent_id from org_units p join lu c on p.id = c.parent_id
    ), lt as (
      select t.id, t.parent_id from teams t join team_members tm on tm.team_id = t.id where tm.user_id = ${userId} and t.tenant = ${tenant} and not t.archived
      union select p.id, p.parent_id from teams p join lt c on p.id = c.parent_id
    ) select m.id, m.title, m.site_url, m.created_by from memos m
    where m.tenant = ${tenant} and m.kind = 'secret' and m.deleted_at is null
      and (m.created_by = ${userId} or ${sup}::boolean or exists (select 1 from memo_access a where a.memo_id = m.id and (a.user_id = ${userId}
        or (not a.only_this and (a.org_unit_id in (select id from lu) or a.team_id in (select id from lt)))
        -- '이 부서·팀 사람만'(12/28)은 직접 속한 경우만 — 볼 수 없던 메모로 비밀번호 바꾸기 업무를 만들지 않음 · 팀 공유도 포함(Claude 검토 지적)
        or (a.only_this and (a.org_unit_id in (select mb.org_unit_id from memberships mb where mb.user_id = ${userId})
          or a.team_id in (select tm.team_id from team_members tm join teams t on t.id = tm.team_id and not t.archived where tm.user_id = ${userId}))))))
    order by m.title`;
}

/**
 * 퇴사 처리 뒤: 그 사람이 볼 수 있던 주요 메모마다 '비밀번호 바꾸기' — 맡을 사람(메모를 만든 사람 → 인수자 → 퇴사 처리한 관리자)별로 업무 1건, 메모는 체크리스트 한 줄씩.
 * 업무에는 메모 제목·사이트 주소만(아이디·비밀번호 값은 넣지 않음).
 */
type SeenMemo = { id: string; title: string; site_url: string | null; created_by: string };
export async function passwordChangeTasks(actor: SessionUser, leaver: { id: string; name: string }, memos: SeenMemo[], handoverTo: string | null, ip: string | null) {
  if (!memos.length) return { tasks: 0, memos: 0 };
  const sql = db();
  const ids = memos.map((m) => m.id);
  const now = await sql<{ id: string; created_by: string; active: boolean }[]>`select m.id, m.created_by, (u.status = 'active') as active from memos m join users u on u.id = m.created_by where m.id = any(${ids})`;
  const owner = new Map(now.map((r) => [r.id, r.active && r.created_by !== leaver.id ? r.created_by : null]));
  const groups = new Map<string, SeenMemo[]>();
  for (const m of memos) {
    const to = owner.get(m.id) ?? handoverTo ?? actor.id;
    groups.set(to, [...(groups.get(to) ?? []), m]);
  }
  const { createTask, taskInput } = await import('./tasks');
  const due = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() + 3 * 864e5));
  let n = 0;
  for (const [assigneeId, list] of groups) {
    await createTask(actor, taskInput.parse({
      title: `[보안] 퇴사한 ${leaver.name}님이 볼 수 있던 주요 메모 ${list.length}건 — 비밀번호 바꾸기`,
      description: '퇴사한 사람이 볼 수 있던 사이트 계정입니다. 각 사이트에서 비밀번호를 바꾼 뒤 워크인 › 메모 › 주요 메모의 비밀번호 칸도 고쳐 주세요. 다 바꾼 줄은 체크하세요.',
      assigneeId, priority: 'high', dueDate: due, tags: ['보안'],
      checklist: list.slice(0, 100).map((m) => `${m.title}${m.site_url ? ` (${m.site_url})` : ''}`.slice(0, 300)),
    }), { quiet: false, skipQuota: true });
    n++;
  }
  await audit(sql, actor.id, 'memo.leave_password_tasks', 'user', leaver.id, { memos: memos.length, tasks: n }, ip);
  return { tasks: n, memos: memos.length };
}
