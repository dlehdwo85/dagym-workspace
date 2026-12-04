import { z } from 'zod';
import { db } from './db';
import { HttpError, badRequest, forbidden, notFound } from './errors';
import { isAdmin, denyDemo, teamScope } from './access';
import { RANK, menuLevel, requireMenu } from './menuPerms';
import type { SessionUser } from './types';
import { tenantOf } from './types';
import { canSeeSec, cleanFolder, folderLevelOf, folderPerms, folderSec, maxSec, secCtx, visibleTeamIds, type FolderPerm, type SecCtx, type Security } from './library';

/**
 * #191 (12/04 데스크톱 요청 — 대표 12/04 급한 묶음): 자료실 폴더를 통째로 다른 뿌리(회사 공통 ↔ 부서·팀, 팀 ↔ 팀)로 옮기기.
 * - 대표·관리자만. 폴더 경로는 그대로, 뿌리(누가 보는지)만 바뀜. 하위 폴더·빈 폴더도 함께.
 * - 먼저 미리보기: 옮길 자료 수 · 남는 자료(업무 첨부·영업/마케팅 공간 자료는 회사 공통에 남음) · 등급을 올려 두는 자료 수 ·
 *   지금 보는 사람 → 옮긴 뒤 보는 사람(새로 보게 되는 사람·못 보게 되는 사람 이름 10명까지).
 * - 부서·팀 자료 목록은 폴더 등급을 읽지 않으므로(파일 등급만), 회사 폴더 등급(내부·기밀)이 걸린 자료는 옮기며 파일 등급을 그만큼 올려 둠(내리지 않음).
 * - 볼 수 없는 등급의 자료가 섞여 있으면 옮기지 않음(폴더 이름 바꾸기와 같은 규칙).
 * - [되돌리기]: 옮긴 뒤 다른 곳으로 다시 옮기지 않은 자료만 원래 뿌리·등급으로.
 */
const ROOT = /^(company|team:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export const folderMoveInput = z.object({
  from: z.string().regex(ROOT), to: z.string().regex(ROOT), folder: z.string().min(1).max(200), preview: z.boolean().optional(),
});
type Root = { key: string; scope: 'company' | 'team'; teamId: string | null; name: string; archived: boolean; isolated: boolean };
type FileRow = { id: string; folder: string; security: Security; created_by: string | null; share: string | null; task_id: string | null; space: string; title: string };
const MAX_FILES = 5000;
const likeUnder = (p: string) => p.replace(/[\\%_]/g, (c) => '\\' + c) + '/%';

async function requireMover(u: SessionUser) {
  denyDemo(u);
  if (!isAdmin(u)) throw forbidden('폴더를 통째로 부서·팀으로 옮기기는 대표·관리자만 할 수 있습니다');
  await requireMenu(u, 'library', 'edit');
}
async function rootOf(u: SessionUser, key: string, sql = db()): Promise<Root> {
  if (key === 'company') return { key, scope: 'company', teamId: null, name: '회사 공통', archived: false, isolated: false };
  const id = key.slice(5);
  const [t] = await sql<{ id: string; name: string; archived: boolean; isolated: boolean }[]>`select id, name, archived, isolated from teams where id = ${id} and tenant = ${tenantOf(u)}`;
  if (!t) throw notFound('부서·팀이 없습니다');
  return { key, scope: 'team', teamId: t.id, name: t.name, archived: t.archived, isolated: t.isolated };
}
const inRoot = (sql: ReturnType<typeof db>, r: Root) => (r.scope === 'company' ? sql`f.scope = 'company'` : sql`f.scope = 'team' and f.team_id = ${r.teamId}`);

type Person = { u: SessionUser; lib: string; internal: boolean; conf: boolean; teams: Set<string>; isolated: boolean; mates: Set<string> };
/** 회사의 활성 사용자별로 자료실 보기 조건(메뉴 단계·등급 권한·볼 수 있는 팀·격리 여부)을 한 번에 — 목록 화면(listLibrary)과 같은 규칙 */
async function people(u: SessionUser): Promise<Person[]> {
  const sql = db();
  const rows = await sql<any[]>`select id, email, name, role, status, tenant, is_demo as "isDemo" from users where tenant = ${tenantOf(u)} and status = 'active' order by name limit 2000`;
  const out: Person[] = [];
  for (let i = 0; i < rows.length; i += 10) {
    out.push(...(await Promise.all(rows.slice(i, i + 10).map(async (r) => {
      const p: SessionUser = { ...r, timezone: 'Asia/Seoul', sessionId: '' };
      const [lib, internal, conf, teams, ts] = await Promise.all([menuLevel(p, 'library'), menuLevel(p, 'library_internal'), menuLevel(p, 'confidential'), visibleTeamIds(p), teamScope(p)]);
      return { u: p, lib, internal: RANK[internal] >= RANK.view, conf: RANK[conf] >= RANK.view, teams: new Set(teams), isolated: ts.isolated, mates: new Set(ts.mates) };
    }))));
  }
  return out;
}
const secOk = (p: Person, s: Security) => s === 'public' || (s === 'internal' ? p.internal : p.conf);
/** 이 사람이 이 뿌리에 놓인 이 파일(등급 sec)을 자료실 목록에서 보는가 — listLibrary 의 companyOk / teamOk 와 같은 규칙 */
function sees(p: Person, f: FileRow, sec: Security, r: Root, c: { sc: SecCtx; perms: FolderPerm[]; shareMode: string }) {
  if (f.created_by === p.u.id) return true;
  if (RANK[p.lib] < RANK.view) return false;
  if (r.scope === 'company') {
    if (folderLevelOf(p.u.role, p.lib, c.perms, f.folder) === 'none') return false;
    if (!secOk(p, maxSec(folderSec(c.sc, f.folder), sec))) return false;
    return !p.isolated || (!!f.created_by && p.mates.has(f.created_by));
  }
  if (!secOk(p, sec)) return false;
  if (p.teams.has(r.teamId!)) return true;
  return (f.share ?? c.shareMode) === 'company' && !p.isolated && !r.isolated && !r.archived;
}

async function plan(u: SessionUser, i: z.infer<typeof folderMoveInput>, withPeople: boolean) {
  await requireMover(u);
  const sql = db(); const t = tenantOf(u);
  const folder = cleanFolder(i.folder);
  if (!folder) throw badRequest('옮길 폴더를 고르세요');
  if (i.from === i.to) throw badRequest('같은 곳으로는 옮길 수 없습니다');
  const [from, to] = await Promise.all([rootOf(u, i.from, sql), rootOf(u, i.to, sql)]);
  if (to.archived) throw badRequest(`"${to.name}"은(는) 보관한 부서·팀이라 옮길 수 없습니다`);
  const like = likeUnder(folder);
  const files = await sql<FileRow[]>`select f.id, f.folder, f.security, f.created_by, f.share, f.task_id, coalesce(f.space, 'work') as space, f.title from library_files f
    where f.tenant = ${t} and f.deleted_at is null and ${inRoot(sql, from)} and (f.folder = ${folder} or f.folder like ${like}) order by f.folder, f.title`;
  // 부서·팀 자료는 업무 공간에서 사람이 올린 자료만(옮기기 한 건과 같은 규칙) — 업무 첨부·영업/마케팅 공간 자료는 회사 공통에 남김
  const keepTask = to.scope === 'team' ? files.filter((f) => f.task_id) : [];
  const keepSpace = to.scope === 'team' ? files.filter((f) => !f.task_id && f.space !== 'work') : [];
  const moving = files.filter((f) => !keepTask.includes(f) && !keepSpace.includes(f));
  if (moving.length > MAX_FILES) throw badRequest(`한 번에 ${MAX_FILES.toLocaleString()}개까지 옮길 수 있습니다 — 하위 폴더로 나눠 옮기세요`);
  const folderRows = from.scope === 'company'
    ? await sql<{ path: string }[]>`select path from library_folders where tenant = ${t} and (path = ${folder} or path like ${like})`
    : await sql<{ path: string }[]>`select path from library_scope_folders where tenant = ${t} and scope = 'team' and team_id = ${from.teamId} and (path = ${folder} or path like ${like})`;
  if (!files.length && !folderRows.length) throw notFound('폴더가 없습니다');
  const sc = await secCtx(u);
  const hidden = moving.filter((f) => !canSeeSec(sc, u, f)).length;
  if (hidden) throw forbidden('이 폴더에 볼 수 없는 등급의 자료가 있어 옮길 수 없습니다 — 기밀 편집 권한자에게 요청하세요');
  // 부서·팀으로 갈 때: 회사 폴더 등급이 파일 등급보다 높으면 파일 등급을 그만큼 올려 둠(팀 자료 목록은 파일 등급으로 거름)
  const items = moving.map((f) => {
    const to2 = to.scope === 'team' ? maxSec(f.security, folderSec(sc, f.folder)) : f.security;
    return { f, sec: to2, raised: to2 !== f.security ? to2 : null };
  });
  const [{ n: permRules }] = await sql<{ n: number }[]>`select count(*)::int n from library_folder_perms where tenant = ${t} and (folder = ${folder} or folder like ${like})`;
  const destExisting = to.scope === 'company'
    ? await sql<{ n: number }[]>`select count(*)::int n from library_files f where f.tenant = ${t} and f.deleted_at is null and f.scope = 'company' and (f.folder = ${folder} or f.folder like ${like})`
    : await sql<{ n: number }[]>`select count(*)::int n from library_files f where f.tenant = ${t} and f.deleted_at is null and f.scope = 'team' and f.team_id = ${to.teamId} and (f.folder = ${folder} or f.folder like ${like})`;
  const subfolders = new Set([...moving.map((f) => f.folder), ...folderRows.map((r) => r.path)].filter((p) => p !== folder));
  let who: { before: number; after: number; gain: number; lose: number; gainNames: string[]; loseNames: string[] } | null = null;
  if (withPeople) {
    const [perms, [tn], ps] = await Promise.all([folderPerms(u), sql<{ share_mode: string }[]>`select share_mode from tenants where id = ${t}`, people(u)]);
    const c = { sc, perms, shareMode: tn?.share_mode ?? 'team' };
    let before = 0, after = 0; const gain: string[] = [], lose: string[] = [];
    for (const p of ps) {
      let b = false, a = false, g = false, l = false;
      for (const it of items) {
        const sb = sees(p, it.f, it.f.security, from, c), sa = sees(p, it.f, it.sec, to, c);
        b ||= sb; a ||= sa; g ||= !sb && sa; l ||= sb && !sa;
        if (b && a && g && l) break;
      }
      if (b) before++; if (a) after++; if (g) gain.push(p.u.name); if (l) lose.push(p.u.name);
    }
    who = { before, after, gain: gain.length, lose: lose.length, gainNames: gain.slice(0, 10), loseNames: lose.slice(0, 10) };
  }
  return {
    sql, t, folder, from, to, items, folderRows: folderRows.map((r) => r.path),
    summary: {
      folder, from: { key: from.key, name: from.name }, to: { key: to.key, name: to.name },
      files: moving.length, subfolders: subfolders.size, raised: items.filter((x) => x.raised).length,
      keptTask: keepTask.length, keptSpace: keepSpace.length, permRules: from.scope === 'company' || to.scope === 'company' ? permRules : 0,
      mergeInto: destExisting[0]?.n ?? 0, people: who,
      sample: moving.slice(0, 5).map((f) => f.title),
    },
  };
}

/** 미리보기 — 아무것도 바꾸지 않음 */
export async function previewFolderMove(u: SessionUser, i: z.infer<typeof folderMoveInput>) {
  return (await plan(u, i, true)).summary;
}

/** 옮기기 — 한 트랜잭션, 되돌리기 기록을 남김 */
export async function applyFolderMove(u: SessionUser, i: z.infer<typeof folderMoveInput>, ip: string | null = null) {
  const p = await plan(u, i, true);
  const { sql, t, folder, from, to, items } = p;
  const like = likeUnder(folder);
  const res = await sql.begin(async (tx) => {
    const moved: { id: string; security: Security; raised: Security | null }[] = [];
    // 등급별로 묶어 한 번에 — 그새 다른 곳으로 옮겨졌거나 지워진 자료는 건너뜀
    const groups = new Map<string, typeof items>();
    for (const it of items) groups.set(`${it.f.security}>${it.sec}`, [...(groups.get(`${it.f.security}>${it.sec}`) ?? []), it]);
    for (const g of groups.values()) {
      const ids = g.map((x) => x.f.id);
      const done = await tx<{ id: string }[]>`update library_files f set scope = ${to.scope}, team_id = ${to.teamId}, security = ${g[0].sec}, updated_at = now(), organize_preview = null
        where f.tenant = ${t} and f.id = any(${ids}::uuid[]) and f.deleted_at is null and ${inRoot(tx as any, from)} and f.security = ${g[0].f.security}
          and (f.folder = ${folder} or f.folder like ${like}) returning f.id`;
      const ok = new Set(done.map((r) => r.id));
      for (const x of g) if (ok.has(x.f.id)) moved.push({ id: x.f.id, security: x.f.security, raised: x.raised });
    }
    // 빈 폴더(하위 포함)도 함께 옮김 — 옮겨 간 곳에 원래 없던 폴더만 '새로 만든 폴더'로 기록(되돌릴 때 지움)
    const paths = [...new Set([...p.folderRows, folder])];
    let added: string[] = [];
    if (from.scope === 'company') await tx`delete from library_folders where tenant = ${t} and (path = ${folder} or path like ${like})`;
    else await tx`delete from library_scope_folders where tenant = ${t} and scope = 'team' and team_id = ${from.teamId} and (path = ${folder} or path like ${like})`;
    for (const path of paths) {
      const r = to.scope === 'company'
        ? await tx<{ path: string }[]>`insert into library_folders (tenant, path, created_by) values (${t}, ${path}, ${u.id}) on conflict do nothing returning path`
        : await tx<{ path: string }[]>`insert into library_scope_folders (tenant, scope, team_id, owner_id, path, created_by) values (${t}, 'team', ${to.teamId}, null, ${path}, ${u.id}) on conflict do nothing returning path`;
      if (r.length) added.push(path);
    }
    added = added.sort();
    const [row] = await tx<{ id: string }[]>`insert into library_folder_moves (tenant, created_by, folder, from_scope, from_team_id, to_scope, to_team_id, items, folders, counts)
      values (${t}, ${u.id}, ${folder}, ${from.scope}, ${from.teamId}, ${to.scope}, ${to.teamId}, ${tx.json(moved as any)}, ${tx.json({ removed: p.folderRows, added } as any)},
        ${tx.json({ ...p.summary, moved: moved.length } as any)}) returning id`;
    const { audit } = await import('./log');
    await audit(tx as any, u.id, 'library.folder_move', 'library_folder_move', row.id,
      { folder, from: from.key, to: to.key, moved: moved.length, raised: moved.filter((m) => m.raised).length, keptTask: p.summary.keptTask, keptSpace: p.summary.keptSpace }, ip);
    return { id: row.id, moved: moved.length, skipped: items.length - moved.length };
  });
  return { ...res, summary: p.summary };
}

/** 최근 폴더 옮기기 기록(되돌리기 단추용) */
export async function listFolderMoves(u: SessionUser) {
  await requireMover(u);
  const rows = await db()<any[]>`select m.id, m.folder, m.from_scope, m.to_scope, m.created_at, m.undone_at, jsonb_array_length(m.items)::int as moved,
      coalesce(ft.name, case when m.from_scope = 'company' then '회사 공통' else '(지운 팀)' end) as from_name,
      coalesce(tt.name, case when m.to_scope = 'company' then '회사 공통' else '(지운 팀)' end) as to_name, cu.name as created_by_name
    from library_folder_moves m left join teams ft on ft.id = m.from_team_id left join teams tt on tt.id = m.to_team_id left join users cu on cu.id = m.created_by
    where m.tenant = ${tenantOf(u)} order by m.created_at desc limit 20`;
  return { moves: rows };
}

/** 되돌리기 — 옮긴 뒤 그 뿌리에 그대로 있는 자료만 원래 뿌리로, 올려 둔 등급은 그 뒤 바꾸지 않았을 때만 원래 등급으로 */
export async function undoFolderMove(u: SessionUser, id: string, ip: string | null = null) {
  await requireMover(u);
  const sql = db(); const t = tenantOf(u);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('기록이 없습니다');
  return sql.begin(async (tx) => {
    const [m] = await tx<any[]>`select * from library_folder_moves where id = ${id} and tenant = ${t} for update`;
    if (!m) throw notFound('기록이 없습니다');
    if (m.undone_at) throw new HttpError(409, 'already_undone', '이미 되돌렸습니다');
    if (m.from_scope === 'team' && !m.from_team_id) throw badRequest('원래 부서·팀이 지워져 되돌릴 수 없습니다');
    if (m.to_scope === 'team' && !m.to_team_id) throw badRequest('옮겨 간 부서·팀이 지워져 되돌릴 수 없습니다');
    const items: { id: string; security: Security; raised: Security | null }[] = m.items ?? [];
    const ids = items.map((x) => x.id);
    const at = m.to_scope === 'company' ? tx`f.scope = 'company'` : tx`f.scope = 'team' and f.team_id = ${m.to_team_id}`;
    const back = ids.length ? await tx<{ id: string; security: Security }[]>`update library_files f set scope = ${m.from_scope}, team_id = ${m.from_team_id}, updated_at = now()
      where f.tenant = ${t} and f.id = any(${ids}::uuid[]) and f.deleted_at is null and ${at} returning f.id, f.security` : [];
    const backIds = new Map(back.map((r) => [r.id, r.security]));
    let secRestored = 0;
    for (const it of items) {
      if (!it.raised || backIds.get(it.id) !== it.raised) continue; // 그 뒤 사람이 등급을 바꿨으면 그대로
      await tx`update library_files set security = ${it.security} where id = ${it.id} and tenant = ${t}`;
      secRestored++;
    }
    const removed: string[] = m.folders?.removed ?? [], added: string[] = m.folders?.added ?? [];
    for (const path of removed) {
      if (m.from_scope === 'company') await tx`insert into library_folders (tenant, path, created_by) values (${t}, ${path}, ${u.id}) on conflict do nothing`;
      else await tx`insert into library_scope_folders (tenant, scope, team_id, owner_id, path, created_by) values (${t}, 'team', ${m.from_team_id}, null, ${path}, ${u.id}) on conflict do nothing`;
    }
    // 옮기며 새로 만든 빈 폴더는, 그 안에 남은 자료가 없을 때만 지움(그 뒤 사람이 그 폴더에 올린 자료가 있으면 둠)
    for (const path of added) {
      const [{ n }] = await tx<{ n: number }[]>`select count(*)::int n from library_files f where f.tenant = ${t} and f.deleted_at is null and ${at} and (f.folder = ${path} or f.folder like ${likeUnder(path)})`;
      if (n) continue;
      if (m.to_scope === 'company') await tx`delete from library_folders where tenant = ${t} and path = ${path}`;
      else await tx`delete from library_scope_folders where tenant = ${t} and scope = 'team' and team_id = ${m.to_team_id} and path = ${path}`;
    }
    await tx`update library_folder_moves set undone_at = now(), undone_by = ${u.id} where id = ${id}`;
    const { audit } = await import('./log');
    await audit(tx as any, u.id, 'library.folder_move_undo', 'library_folder_move', id, { folder: m.folder, restored: back.length, skipped: ids.length - back.length, secRestored }, ip);
    return { ok: true, restored: back.length, skipped: ids.length - back.length, secRestored };
  });
}
