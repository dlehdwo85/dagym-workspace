import { z } from 'zod';
import { db } from './db';
import { HttpError, badRequest, forbidden, notFound } from './errors';
import { isAdmin, denyDemo, teamScope } from './access';
import { RANK, menuLevel, requireMenu } from './menuPerms';
import type { SessionUser } from './types';
import { tenantOf } from './types';
import { COMPANY_ROOT_NAME } from './libraryKinds';
import { canSeeSec, cleanFolder, companyRootLocked, folderLevel, teamFor, folderLevelOf, folderPerms, folderSec, maxSec, secCtx, spaceForFolder, visibleTeamIds, type FolderPerm, type SecCtx, type Security } from './library';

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
/** #287(대표 12/10 "내 파일에서 본사 파일로 옮기는 방법이 보이지 않습니다"): 내 파일에서 꺼내 옮기기 — 내가 올린 자료만, 내가 올릴 수 있는 부서·팀(본사 포함)으로 */
const FROM = /^(mine|company|team:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * #197 (대표 12/04 "회사 공통 → 본사 파일로 전환") · #194 · ③: 옮기는 방식 셋
 * - folder: 폴더 하나 통째로(#191) — exclude 로 하위 폴더를, skipDirect 로 폴더 바로 안 자료를 빼고 옮길 수 있음(#194)
 * - whole : 뿌리 전체(회사 공통 → 본사 한 번에, 폴더 밖 낱개 자료 포함) — exclude 로 맨 위 폴더를 빼고, skipDirect 로 폴더 밖 낱개 자료를 두고
 * - ids   : 자료실에서 여러 개 골라 다른 부서·팀으로(③) — 고른 자료는 폴더 경로 그대로
 */
export const folderMoveInput = z.object({
  mode: z.enum(['folder', 'whole', 'ids']).optional(),
  from: z.string().regex(FROM), to: z.string().regex(ROOT),
  /** #287: 고른 자료(ids)를 옮겨 갈 곳의 이 폴더에 넣음('' = 맨 위) — 없으면 지금 폴더 경로 그대로 */
  toFolder: z.string().max(200).optional(),
  folder: z.string().max(200).optional(),
  ids: z.array(z.string().regex(UUID)).min(1).max(500).optional(),
  exclude: z.array(z.string().min(1).max(200)).max(300).optional(),
  skipDirect: z.boolean().optional(),
  preview: z.boolean().optional(),
});
type MoveIn = z.infer<typeof folderMoveInput>;
type Root = { key: string; scope: 'company' | 'team' | 'mine'; teamId: string | null; ownerId?: string; name: string; archived: boolean; isolated: boolean; unit: string | null };
type FileRow = { id: string; folder: string; security: Security; created_by: string | null; share: string | null; task_id: string | null; space: string; title: string };
const MAX_FILES = { folder: 5000, whole: 20000, ids: 500 } as const;
const likeUnder = (p: string) => p.replace(/[\\%_]/g, (c) => '\\' + c) + '/%';
const under = (path: string, base: string) => path === base || path.startsWith(base + '/');

async function requireMover(u: SessionUser, from?: string) {
  denyDemo(u);
  if (from === 'mine') { await requireMenu(u, 'library', 'edit'); return; } // #287 내 파일은 올린 사람이 스스로 꺼내 옮김(받는 곳 권한은 plan 에서)
  if (!isAdmin(u)) throw forbidden('폴더를 통째로 부서·팀으로 옮기기는 대표·관리자만 할 수 있습니다');
  await requireMenu(u, 'library', 'edit');
  await (await import('./library')).requireLibraryManage(u); // #221 자료 정리를 끈 관리자는 못 옮김
}
async function rootOf(u: SessionUser, key: string, sql = db()): Promise<Root> {
  if (key === 'company') return { key, scope: 'company', teamId: null, name: COMPANY_ROOT_NAME, archived: false, isolated: false, unit: null };
  if (key === 'mine') return { key, scope: 'mine', teamId: null, ownerId: u.id, name: '내 파일', archived: false, isolated: false, unit: null };
  const id = key.slice(5);
  const [t] = await sql<{ id: string; name: string; archived: boolean; isolated: boolean; kind: string }[]>`select id, name, archived, isolated, kind from teams where id = ${id} and tenant = ${tenantOf(u)}`;
  if (!t) throw notFound('부서·팀이 없습니다');
  return { key, scope: 'team', teamId: t.id, name: t.name, archived: t.archived, isolated: t.isolated, unit: t.kind };
}
const inRoot = (sql: ReturnType<typeof db>, r: Root) => (r.scope === 'company' ? sql`f.scope = 'company'` : r.scope === 'mine' ? sql`f.scope = 'mine' and f.created_by = ${r.ownerId!}` : sql`f.scope = 'team' and f.team_id = ${r.teamId}`);

/** 부서·팀·내 파일 빈 폴더 행(library_scope_folders, 별칭 sf) 중 이 뿌리 것 */
const scopeRowOf = (sql: ReturnType<typeof db>, r: Root) => (r.scope === 'mine' ? sql`sf.scope = 'mine' and sf.owner_id = ${r.ownerId!}` : sql`sf.scope = 'team' and sf.team_id = ${r.teamId}`);
const backIds0 = (back: { id: string }[], id: string) => back.some((r) => r.id === id);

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
  if (r.scope === 'mine') return false; // 내 파일 = 올린 사람만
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

async function plan(u: SessionUser, i: MoveIn, withPeople: boolean) {
  await requireMover(u, i.from);
  const sql = db(); const t = tenantOf(u);
  const mode = i.mode ?? 'folder';
  const fromMine = i.from === 'mine';
  if (fromMine && mode === 'whole') throw badRequest('내 파일은 고른 자료나 폴더 단위로 옮기세요');
  const folder = mode === 'folder' ? cleanFolder(i.folder) : '';
  if (mode === 'folder') await (await import('./library')).requireHrPathEdit(u, folder); // 대표 12/17: '인사' 폴더 옮기기 = 인사 쓰기
  if (mode === 'folder' && !folder) throw badRequest('옮길 폴더를 고르세요');
  if (mode === 'ids' && !i.ids?.length) throw badRequest('옮길 자료를 고르세요');
  if (i.from === i.to) throw badRequest('같은 곳으로는 옮길 수 없습니다');
  const [from, to] = await Promise.all([rootOf(u, i.from, sql), rootOf(u, i.to, sql)]);
  if (to.archived) throw badRequest(`"${to.name}"은(는) 보관한 부서·팀이라 옮길 수 없습니다`);
  // #287 받는 곳 = 내가 올릴 수 있는 곳(자료 올리기와 같은 규칙): 부서·팀은 그 구성원(대표·관리자는 전부), 회사 전체는 본사가 있으면 대표·관리자만
  if (fromMine && to.scope === 'team') await teamFor(u, to.teamId!, sql);
  if (fromMine && to.scope === 'company' && await companyRootLocked(u, 'work', sql)) throw forbidden('회사 전체로는 대표·관리자만 옮길 수 있습니다 — 본사로 옮기세요');
  const toFolder = mode === 'ids' && i.toFolder !== undefined ? cleanFolder(i.toFolder) : null;
  const like = likeUnder(folder);
  // #194: 빼고 옮길 하위 폴더 — 폴더 옮기기는 그 폴더 아래 경로만, 전체 옮기기는 아무 폴더나
  const exclude = mode === 'ids' ? [] : [...new Set((i.exclude ?? []).map((x) => cleanFolder(x)).filter(Boolean))];
  if (mode === 'folder' && exclude.some((x) => !x.startsWith(folder + '/'))) throw badRequest('빼고 옮길 폴더는 옮기는 폴더 안의 하위 폴더여야 합니다');
  const skipDirect = mode !== 'ids' && !!i.skipDirect;
  const ids = mode === 'ids' ? [...new Set(i.ids!)] : [];
  const files = await sql<FileRow[]>`select f.id, f.folder, f.security, f.created_by, f.share, f.task_id, coalesce(f.space, 'work') as space, f.title from library_files f
    where f.tenant = ${t} and f.deleted_at is null and ${inRoot(sql, from)}
      ${mode === 'folder' ? sql`and (f.folder = ${folder} or f.folder like ${like})` : mode === 'ids' ? sql`and f.id = any(${ids}::uuid[])` : sql``}
    order by f.folder, f.title`;
  if (mode === 'ids' && files.length < ids.length) throw notFound('고른 자료 중 이 자료실에 없는 것이 있습니다 — 새로 고친 뒤 다시 고르세요');
  // 대표 12/17 · Codex 지적: 고른 자료 옮기기도 '인사' 폴더에서 꺼내거나 넣으면 인사 쓰기 필요(폴더 옮기기·한 건 옮기기와 같은 규칙)
  if (mode === 'ids') await (await import('./library')).requireHrPathEdit(u, ...files.map((f) => f.folder), ...(toFolder !== null ? [toFolder] : []));
  // 부서·팀 자료는 업무 공간에서 사람이 올린 자료만(옮기기 한 건과 같은 규칙) — 업무 첨부·영업/마케팅 공간 자료는 회사 공통에 남김
  const keepTask = to.scope === 'team' ? files.filter((f) => f.task_id) : [];
  const keepSpace = to.scope === 'team' ? files.filter((f) => !f.task_id && f.space !== 'work') : [];
  const movable = files.filter((f) => !keepTask.includes(f) && !keepSpace.includes(f));
  const out = (path: string) => exclude.some((x) => under(path, x)) || (skipDirect && path === folder);
  const moving = movable.filter((f) => !out(f.folder));
  if (moving.length > MAX_FILES[mode]) throw badRequest(`한 번에 ${MAX_FILES[mode].toLocaleString()}개까지 옮길 수 있습니다 — 하위 폴더로 나눠 옮기세요`);
  const allRows = mode === 'ids' ? [] : from.scope === 'company'
    ? await sql<{ path: string }[]>`select path from library_folders where tenant = ${t} ${mode === 'folder' ? sql`and (path = ${folder} or path like ${like})` : sql``}`
    : await sql<{ path: string }[]>`select path from library_scope_folders sf where tenant = ${t} and ${scopeRowOf(sql, from)} ${mode === 'folder' ? sql`and (path = ${folder} or path like ${like})` : sql``}`;
  // 전체 옮기기: 영업·마케팅 공간 폴더(맨 위 '영업'·'마케팅')의 빈 폴더 행은 그 공간 것이라 그대로 둠
  const folderRows = allRows.map((r) => r.path).filter((p) => p && !(mode === 'whole' && spaceForFolder(p)));
  if (mode === 'folder' && !files.length && !folderRows.length) throw notFound('폴더가 없습니다');
  if (mode === 'whole' && !movable.length && !folderRows.length && !keepTask.length && !keepSpace.length) throw notFound('옮길 자료가 없습니다'); // 체크를 모두 끈 미리보기는 0개로 보여 줌(다시 켤 수 있게)
  // 옮길 빈 폴더 행 — 뺀 폴더와 그 위 폴더(뺀 것이 남아 있으니)는 원래 곳에 둠
  const partial = exclude.length > 0 || skipDirect;
  // 업무 첨부·영업/마케팅 자료만 남는 폴더(옮길 자료 없음)도 원래 곳에 둠 — 옮겨 간 곳에 빈 폴더로 생기지 않게
  const kept = [...keepTask, ...keepSpace];
  const onlyKept = (p: string) => kept.some((f) => under(f.folder, p)) && !moving.some((f) => under(f.folder, p));
  const keepRow = (p: string) => out(p) || exclude.some((x) => x.startsWith(p + '/')) || (partial && p === folder) || (mode === 'whole' && onlyKept(p));
  const removed = folderRows.filter((p) => !keepRow(p)).sort();
  const addPaths = mode === 'folder' ? [...new Set([...folderRows.filter((p) => !out(p)), folder])].sort() : toFolder ? [toFolder] : removed;
  // #287 회사 전체로 갈 때 그 폴더에 올릴 권한(폴더 권한 표) — 대표·관리자는 통과
  if (fromMine && to.scope === 'company') for (const p of [...new Set(toFolder !== null ? [toFolder] : moving.map((f) => f.folder))].slice(0, 50)) {
    if (RANK[await folderLevel(u, p)] < RANK.edit) throw forbidden(`회사 전체 "${p || '최상위'}" 폴더에 올릴 권한이 없습니다`);
  }
  const sc = await secCtx(u);
  const hidden = moving.filter((f) => !canSeeSec(sc, u, f)).length;
  if (hidden) throw forbidden(mode === 'ids' ? '고른 자료 중 볼 수 없는 등급의 자료가 있어 옮길 수 없습니다' : '이 폴더에 볼 수 없는 등급의 자료가 있어 옮길 수 없습니다 — 기밀 편집 권한자에게 요청하세요');
  // 부서·팀으로 갈 때: 회사 폴더 등급이 파일 등급보다 높으면 파일 등급을 그만큼 올려 둠(팀 자료 목록은 파일 등급으로 거름) — 지금 보는 등급 그대로, 일괄로 올리는 것 아님
  const items = moving.map((f) => {
    const to2 = to.scope === 'team' && from.scope === 'company' ? maxSec(f.security, folderSec(sc, f.folder)) : f.security;
    return { f, sec: to2, raised: to2 !== f.security ? to2 : null, folder: toFolder !== null && toFolder !== f.folder ? toFolder : null };
  });
  const [{ n: permRules }] = mode === 'ids' || (from.scope !== 'company' && to.scope !== 'company') ? [{ n: 0 }]
    : await sql<{ n: number }[]>`select count(*)::int n from library_folder_perms where tenant = ${t} ${mode === 'folder' ? sql`and (folder = ${folder} or folder like ${like})` : sql``}`;
  const [{ n: mergeInto }] = mode === 'ids' || to.scope === 'mine' ? [{ n: 0 }] : await sql<{ n: number }[]>`select count(*)::int n from library_files f where f.tenant = ${t} and f.deleted_at is null and ${inRoot(sql, to)}
    ${mode === 'folder' ? sql`and (f.folder = ${folder} or f.folder like ${like})` : sql``}`;
  const subfolders = new Set([...moving.map((f) => f.folder), ...addPaths].filter((p) => p && p !== folder));
  // #194 미리보기: 바로 아래 하위 폴더별 자료 수(빼기 칸) + 폴더 바로 안(전체 옮기기는 폴더 밖 낱개) 자료 수
  let parts: { path: string; name: string; files: number; out: boolean }[] | null = null; let direct = 0;
  if (mode !== 'ids') {
    const childOf = (p: string) => { const rest = folder ? p.slice(folder.length + 1) : p; const seg = rest.split('/')[0]; return folder ? `${folder}/${seg}` : seg; };
    const m = new Map<string, number>();
    for (const f of movable) { if (f.folder === folder) direct++; else { const c = childOf(f.folder); m.set(c, (m.get(c) ?? 0) + 1); } }
    for (const p of folderRows) if (p !== folder && !(mode === 'whole' && onlyKept(p))) { const c = childOf(p); if (!m.has(c)) m.set(c, 0); } // 업무 첨부만 든 폴더는 남으므로 빼기 칸에 없음
    parts = [...m].map(([path, n]) => ({ path, name: path.split('/').pop()!, files: n, out: exclude.some((x) => under(path, x)) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })).slice(0, 300);
  }
  const cand = mode === 'whole' && to.scope === 'team' ? items.filter((x) => x.sec !== 'confidential').length : 0;
  let who: { before: number; after: number; gain: number; lose: number; gainNames: string[]; loseNames: string[] } | null = null;
  if (withPeople) {
    const [perms, [tn], ps] = await Promise.all([folderPerms(u), sql<{ share_mode: string }[]>`select share_mode from tenants where id = ${t}`, people(u)]);
    const c = { sc, perms, shareMode: tn?.share_mode ?? 'team' };
    // 보는 사람 계산은 (폴더·등급·올린 사람·공개 방식)이 같은 자료끼리 한 번만 — 전체 옮기기(수천 개)도 빠르게
    const uniq = [...new Map(items.map((it) => [`${it.f.folder}\u0000${it.f.security}\u0000${it.sec}\u0000${it.f.created_by}\u0000${it.f.share}`, it])).values()];
    let before = 0, after = 0; const gain: string[] = [], lose: string[] = [];
    for (const p of ps) {
      let b = false, a = false, g = false, l = false;
      for (const it of uniq) {
        const sb = sees(p, it.f, it.f.security, from, c), sa = sees(p, it.f, it.sec, to, c);
        b ||= sb; a ||= sa; g ||= !sb && sa; l ||= sb && !sa;
        if (b && a && g && l) break;
      }
      if (b) before++; if (a) after++; if (g) gain.push(p.u.name); if (l) lose.push(p.u.name);
    }
    who = { before, after, gain: gain.length, lose: lose.length, gainNames: gain.slice(0, 10), loseNames: lose.slice(0, 10) };
  }
  return {
    sql, t, mode, folder, from, to, items, removed, addPaths, toFolder,
    summary: {
      mode, folder, from: { key: from.key, name: from.name }, to: { key: to.key, name: to.name, unit: to.unit },
      files: moving.length, subfolders: subfolders.size, raised: items.filter((x) => x.raised).length,
      keptTask: keepTask.length, keptSpace: keepSpace.length, permRules, mergeInto, people: who,
      sample: moving.slice(0, 5).map((f) => f.title), toFolder,
      parts, direct, excluded: movable.length - moving.length, exclude, skipDirect, cand,
    },
  };
}

/** 미리보기 — 아무것도 바꾸지 않음 */
export async function previewFolderMove(u: SessionUser, i: MoveIn) {
  return (await plan(u, i, true)).summary;
}

/** 옮기기 — 한 트랜잭션, 되돌리기 기록을 남김 */
export async function applyFolderMove(u: SessionUser, i: MoveIn, ip: string | null = null) {
  const p = await plan(u, i, true);
  const { sql, t, mode, folder, from, to, items } = p;
  if (!items.length && !p.removed.length && (mode !== 'folder' || p.summary.exclude.length > 0 || p.summary.skipDirect)) throw badRequest('옮길 것이 없습니다 — 체크를 하나 이상 켜세요'); // 모두 끈 채 [옮기기]
  const like = likeUnder(folder);
  const res = await sql.begin(async (tx) => {
    const moved: { id: string; security: Security; raised: Security | null; folder?: string }[] = [];
    // 등급별로 묶어 한 번에 — 그새 다른 곳으로 옮겨졌거나 지워진 자료는 건너뜀
    const groups = new Map<string, typeof items>();
    for (const it of items) groups.set(`${it.f.security}>${it.sec}`, [...(groups.get(`${it.f.security}>${it.sec}`) ?? []), it]);
    const toF = p.toFolder;
    for (const g of groups.values()) {
      const ids = g.map((x) => x.f.id);
      const done = await tx<{ id: string }[]>`update library_files f set scope = ${to.scope}, team_id = ${to.teamId}, security = ${g[0].sec}, updated_at = now(), organize_preview = null
          ${toF !== null ? tx`, folder = ${toF}` : tx``}
        where f.tenant = ${t} and f.id = any(${ids}::uuid[]) and f.deleted_at is null and ${inRoot(tx as any, from)} and f.security = ${g[0].f.security}
          ${mode === 'folder' ? tx`and (f.folder = ${folder} or f.folder like ${like})` : tx``} returning f.id`;
      const ok = new Set(done.map((r) => r.id));
      for (const x of g) if (ok.has(x.f.id)) moved.push({ id: x.f.id, security: x.f.security, raised: x.raised, ...(x.folder !== null ? { folder: x.f.folder } : {}) }); // folder = 옮기기 전 폴더(되돌리기용)
    }
    // 빈 폴더(하위 포함)도 함께 옮김 — 옮겨 간 곳에 원래 없던 폴더만 '새로 만든 폴더'로 기록(되돌릴 때 지움)
    let added: string[] = [];
    if (p.removed.length) {
      if (from.scope === 'company') await tx`delete from library_folders where tenant = ${t} and path = any(${p.removed}::text[])`;
      else await tx`delete from library_scope_folders sf where tenant = ${t} and ${scopeRowOf(tx as any, from)} and path = any(${p.removed}::text[])`;
    }
    for (const path of p.addPaths) {
      const r = to.scope === 'company'
        ? await tx<{ path: string }[]>`insert into library_folders (tenant, path, created_by) values (${t}, ${path}, ${u.id}) on conflict do nothing returning path`
        : await tx<{ path: string }[]>`insert into library_scope_folders (tenant, scope, team_id, owner_id, path, created_by) values (${t}, 'team', ${to.teamId}, null, ${path}, ${u.id}) on conflict do nothing returning path`;
      if (r.length) added.push(path);
    }
    added = added.sort();
    const [row] = await tx<{ id: string }[]>`insert into library_folder_moves (tenant, created_by, folder, from_scope, from_team_id, to_scope, to_team_id, items, folders, counts)
      values (${t}, ${u.id}, ${folder}, ${from.scope}, ${from.teamId}, ${to.scope}, ${to.teamId}, ${tx.json(moved as any)}, ${tx.json({ removed: p.removed, added } as any)},
        ${tx.json({ ...p.summary, people: undefined, parts: undefined, moved: moved.length } as any)}) returning id`;
    // #197 대표 12/04: 전체를 본사(부서·팀)로 옮기면 등급은 그대로 두고 '기밀 후보' 표시만 — 대표가 하나씩 기밀로 정하거나 [표시 지우기]
    let cand = 0;
    if (mode === 'whole' && to.scope === 'team' && moved.length) {
      cand = (await tx`update library_files set conf_candidate = ${row.id} where tenant = ${t} and id = any(${moved.map((m) => m.id)}::uuid[]) and security <> 'confidential'`).count;
      if (cand) await tx`update library_folder_moves set counts = counts || ${tx.json({ cand } as any)} where id = ${row.id}`;
    }
    const { audit } = await import('./log');
    await audit(tx as any, u.id, 'library.folder_move', 'library_folder_move', row.id,
      { mode, folder, from: from.key, to: to.key, moved: moved.length, raised: moved.filter((m) => m.raised).length, keptTask: p.summary.keptTask, keptSpace: p.summary.keptSpace,
        ...(p.summary.excluded ? { excluded: p.summary.excluded } : {}), ...(cand ? { cand } : {}) }, ip);
    return { id: row.id, moved: moved.length, skipped: items.length - moved.length, cand };
  });
  return { ...res, summary: p.summary };
}

/** 최근 폴더 옮기기 기록(되돌리기 단추용) */
export async function listFolderMoves(u: SessionUser) {
  // #287 대표·관리자가 아니면 내가 내 파일에서 꺼내 옮긴 기록만
  const own = !isAdmin(u);
  await requireMover(u, own ? 'mine' : undefined);
  const rows = await db()<any[]>`select m.id, m.folder, m.from_scope, m.to_scope, m.created_at, m.undone_at, jsonb_array_length(m.items)::int as moved,
      coalesce(m.counts->>'mode', 'folder') as mode, coalesce((m.counts->>'cand')::int, 0) as cand,
      coalesce(ft.name, case when m.from_scope = 'company' then ${COMPANY_ROOT_NAME}::text when m.from_scope = 'mine' then '내 파일' else '(지운 팀)' end) as from_name,
      coalesce(tt.name, case when m.to_scope = 'company' then ${COMPANY_ROOT_NAME}::text else '(지운 팀)' end) as to_name, cu.name as created_by_name
    from library_folder_moves m left join teams ft on ft.id = m.from_team_id left join teams tt on tt.id = m.to_team_id left join users cu on cu.id = m.created_by
    where m.tenant = ${tenantOf(u)} ${own ? db()`and m.created_by = ${u.id} and m.from_scope = 'mine'` : db()``} order by m.created_at desc limit 20`;
  return { moves: rows };
}

/** 되돌리기 — 옮긴 뒤 그 뿌리에 그대로 있는 자료만 원래 뿌리로, 올려 둔 등급은 그 뒤 바꾸지 않았을 때만 원래 등급으로 */
export async function undoFolderMove(u: SessionUser, id: string, ip: string | null = null) {
  const sql = db(); const t = tenantOf(u);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('기록이 없습니다');
  // #287 내 파일에서 꺼낸 것은 옮긴 본인만(내 파일은 대표·관리자도 못 봄) — 그 밖은 대표·관리자
  const [m0] = await sql<{ from_scope: string; created_by: string | null }[]>`select from_scope, created_by from library_folder_moves where id = ${id} and tenant = ${t}`;
  if (!m0) throw notFound('기록이 없습니다');
  if (m0.from_scope === 'mine') { await requireMover(u, 'mine'); if (m0.created_by !== u.id) throw notFound('기록이 없습니다'); }
  else await requireMover(u);
  return sql.begin(async (tx) => {
    const [m] = await tx<any[]>`select * from library_folder_moves where id = ${id} and tenant = ${t} for update`;
    if (!m) throw notFound('기록이 없습니다');
    if (m.undone_at) throw new HttpError(409, 'already_undone', '이미 되돌렸습니다');
    if (m.from_scope === 'team' && !m.from_team_id) throw badRequest('원래 부서·팀이 지워져 되돌릴 수 없습니다');
    if (m.to_scope === 'team' && !m.to_team_id) throw badRequest('옮겨 간 부서·팀이 지워져 되돌릴 수 없습니다');
    const items: { id: string; security: Security; raised: Security | null; folder?: string }[] = m.items ?? [];
    const ids = items.map((x) => x.id);
    await tx`update library_files set conf_candidate = null where tenant = ${t} and conf_candidate = ${id}`; // #197 기밀 후보 표시도 함께 지움
    const at = m.to_scope === 'company' ? tx`f.scope = 'company'` : tx`f.scope = 'team' and f.team_id = ${m.to_team_id}`;
    // #287 내 파일로 되돌릴 때는 그 사람이 올린 자료만(다른 사람 자료가 남의 내 파일로 가지 않게)
    const back = ids.length ? await tx<{ id: string; security: Security }[]>`update library_files f set scope = ${m.from_scope}, team_id = ${m.from_team_id}, updated_at = now()
      where f.tenant = ${t} and f.id = any(${ids}::uuid[]) and f.deleted_at is null and ${at} ${m.from_scope === 'mine' ? tx`and f.created_by = ${m.created_by}` : tx``} returning f.id, f.security` : [];
    // #287 넣을 폴더를 골라 옮긴 자료는 원래 폴더로(그 뒤 사람이 폴더를 바꿨으면 그대로 — 옮겨 간 폴더에 있을 때만)
    const toF: string | null = m.counts?.toFolder ?? null;
    for (const it of items) if (it.folder !== undefined && backIds0(back, it.id) && toF !== null) await tx`update library_files set folder = ${it.folder} where id = ${it.id} and tenant = ${t} and folder = ${toF}`;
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
      else if (m.from_scope === 'mine') await tx`insert into library_scope_folders (tenant, scope, team_id, owner_id, path, created_by) values (${t}, 'mine', null, ${m.created_by}, ${path}, ${u.id}) on conflict do nothing`;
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

/** #197 '기밀 후보' 표시 지우기 — 대표·관리자. 그 부서·팀 자료 전체, 또는 고른 자료만 */
export const candClearInput = z.object({ team: z.string().regex(UUID), ids: z.array(z.string().regex(UUID)).min(1).max(500).optional() });
export async function clearConfCandidates(u: SessionUser, i: z.infer<typeof candClearInput>, ip: string | null = null) {
  await requireMover(u);
  const sql = db(); const t = tenantOf(u);
  const [tm] = await sql`select 1 from teams where id = ${i.team} and tenant = ${t}`;
  if (!tm) throw notFound('부서·팀이 없습니다');
  const r = await sql`update library_files set conf_candidate = null where tenant = ${t} and scope = 'team' and team_id = ${i.team} and conf_candidate is not null
    ${i.ids ? sql`and id = any(${i.ids}::uuid[])` : sql``}`;
  const { audit } = await import('./log');
  await audit(sql, u.id, 'library.conf_candidate_clear', 'team', i.team, { cleared: r.count, ...(i.ids ? { ids: i.ids.length } : {}) }, ip);
  return { cleared: r.count };
}
