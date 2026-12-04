/**
 * #189 대표 12/04 확정 — 주요 자료 보관함.
 *  · 보관함 = 이름 + 볼 사람 목록(한 명씩 초대·빼기, 역할·팀 무관) + 관리자(만든 사람).
 *  · 기본은 만든 사람만 봄. 대표·관리자·'기밀 자료' 권한자도 초대되지 않았으면 내용을 못 봄(직접 열기 = 404).
 *    대표·관리자에게는 '있다는 것'(이름·관리자·사람 수·열람 기록 — 파일 이름·내용 없음)만.
 *  · 내려받기는 보관함마다 고름(기본 허용). 막으면 관리자가 아닌 사람은 미리보기만 — 내려받기 응답을 서버가 403 으로 막는다.
 *
 * 보관함 안 파일은 library_files 가 아니라 library_vault_files 에 둔다(db/migrations/307).
 * 그래서 자료실 목록·검색·조직 폴더·AI 비서·자동 분류·사진 후보·업무/메일 첨부 고르기·회사 전체 내보내기처럼
 * library_files 를 읽는 길에는 처음부터 나오지 않는다. **이 표를 읽는 길은 이 파일뿐이고, 모두 vaultAccess() 를 거친다.**
 * 열람 기록에는 파일 번호만 남긴다(제목은 볼 수 있는 사람이 읽을 때만 붙임 — 감사 기록으로 제목이 새지 않게).
 */
import { z } from 'zod';
import { db } from './db';
import { badRequest, forbidden, notFound } from './errors';
import { denyDemo, isAdmin, isUuid } from './access';
import { audit } from './log';
import { RANK, menuLevel, requireMenu } from './menuPerms';
import { BIG_FILE_NOTE, CONTENT_READ_MAX, assertFileSize, completeMultipart, deleteKeys, downloadUrl, getObject, objectSize, putObject, uploadTargetFor } from './storage';
import { extractTextResult } from './textExtract';
import { tenantOf, type SessionUser } from './types';

const BLOCKED_EXT = /\.(exe|bat|cmd|com|msi|scr|ps1|vbs|jar|apk|ipa|dll|sh)$/i;
/** 창 안에서 바로 보여 줄 수 있는 형식(사진·영상·PDF) — 내려받기를 막은 보관함에서도 이 형식은 화면에 띄움 */
const INLINE_RE = /^(image\/(png|jpe?g|gif|webp)|video\/.+|application\/pdf)$/;
const MAX_VAULTS_PER_PERSON = 100;
const PREVIEW_CHARS = 1500;
const safeName = (n: string) => n.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-120);
const vaultKey = (tenant: string, fileId: string, fileName: string) => `lib/${tenant}/v-${fileId}/${safeName(fileName)}`;
const likeOf = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export type VaultAccess = { id: string; tenant: string; name: string; created_by: string; allow_download: boolean; created_at: string; manager: boolean };
type VaultFile = { id: string; vault_id: string; tenant: string; title: string; file_name: string; mime_type: string; size_bytes: number; storage_key: string | null; upload_status: string;
  text_content: string | null; text_error: string | null; created_by: string | null };

/**
 * 보관함으로 들어가는 유일한 문. 관리자(만든 사람)이거나 볼 사람 목록에 있어야 통과한다.
 * 그 밖에는 대표·관리자·'기밀 자료' 권한자·지원 모드(운영자 대신 보기)·다른 회사 모두 404(있는지도 알려 주지 않음).
 */
export async function vaultAccess(u: SessionUser, vaultId: string, need: 'view' | 'manage' = 'view'): Promise<VaultAccess> {
  if (u.support || !isUuid(vaultId)) throw notFound();
  const [v] = await db()<(Omit<VaultAccess, 'manager'> & { ok: boolean })[]>`
    select v.id, v.tenant, v.name, v.created_by, v.allow_download, v.created_at,
      (v.created_by = ${u.id} or exists (select 1 from library_vault_members m where m.vault_id = v.id and m.user_id = ${u.id})) as ok
    from library_vaults v where v.id = ${vaultId} and v.tenant = ${tenantOf(u)} and v.deleted_at is null`;
  if (!v || !v.ok) throw notFound();
  await requireMenu(u, 'library', 'view'); // 자료실 메뉴가 꺼진 사람은 보관함도 못 엶
  const manager = v.created_by === u.id;
  if (need === 'manage' && !manager) throw forbidden('보관함 관리자만 할 수 있습니다');
  return { id: v.id, tenant: v.tenant, name: v.name, created_by: v.created_by, allow_download: v.allow_download, created_at: v.created_at, manager };
}

async function vaultFile(u: SessionUser, vaultId: string, fileId: string, need: 'view' | 'manage' = 'view') {
  const v = await vaultAccess(u, vaultId, need);
  if (!isUuid(fileId)) throw notFound();
  const [f] = await db()<VaultFile[]>`select id, vault_id, tenant, title, file_name, mime_type, size_bytes::float8 as size_bytes, storage_key, upload_status, text_content, text_error, created_by
    from library_vault_files where id = ${fileId} and vault_id = ${v.id} and tenant = ${v.tenant} and deleted_at is null`;
  if (!f) throw notFound();
  return { v, f };
}

// ---------------- 목록 ----------------
/**
 * 내가 볼 수 있는 보관함(vaults) + 대표·관리자에게만 '내용을 볼 수 없는 보관함'(locked: 이름·관리자·사람 수).
 * locked 줄에는 파일 수·파일 이름을 싣지 않는다.
 */
export async function listVaults(u: SessionUser) {
  await requireMenu(u, 'library', 'view');
  if (u.support) return { vaults: [], locked: [], canCreate: false };
  const admin = isAdmin(u);
  const rows = await db()<{ id: string; name: string; created_by: string; allow_download: boolean; created_at: string; manager_name: string | null; manager_status: string | null; people: number; files: number; mine: boolean }[]>`
    select v.id, v.name, v.created_by, v.allow_download, v.created_at, x.name as manager_name, x.status as manager_status,
      1 + (select count(*)::int from library_vault_members m where m.vault_id = v.id and m.user_id <> v.created_by) as people,
      (select count(*)::int from library_vault_files f where f.vault_id = v.id and f.deleted_at is null and f.upload_status = 'ready') as files,
      (v.created_by = ${u.id} or exists (select 1 from library_vault_members m where m.vault_id = v.id and m.user_id = ${u.id})) as mine
    from library_vaults v left join users x on x.id = v.created_by
    where v.tenant = ${tenantOf(u)} and v.deleted_at is null
      and (${admin} or v.created_by = ${u.id} or exists (select 1 from library_vault_members m where m.vault_id = v.id and m.user_id = ${u.id}))
    order by v.name, v.created_at`;
  const gone = (s: string | null) => s !== 'active';
  return {
    vaults: rows.filter((r) => r.mine).map((r) => ({ id: r.id, name: r.name, manager: r.created_by === u.id, manager_name: r.manager_name ?? '(알 수 없음)', people: r.people, files: r.files, allow_download: r.allow_download })),
    locked: rows.filter((r) => !r.mine).map((r) => ({ id: r.id, name: r.name, manager_name: r.manager_name ?? '(알 수 없음)', people: r.people, manager_gone: gone(r.manager_status),
      can_takeover: u.role === 'owner' && gone(r.manager_status) })),
    canCreate: !u.isDemo && RANK[await menuLevel(u, 'library')] >= RANK.edit,
  };
}

// ---------------- 보관함 만들기·바꾸기·삭제 ----------------
export const vaultInput = z.object({ name: z.string().trim().min(1, '보관함 이름을 적어 주세요').max(60) });
export const vaultPatch = z.object({ name: z.string().trim().min(1).max(60).optional(), allowDownload: z.boolean().optional() });

export async function createVault(u: SessionUser, i: z.infer<typeof vaultInput>, ip: string | null) {
  denyDemo(u);
  await requireMenu(u, 'library', 'edit');
  const sql = db();
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int n from library_vaults where tenant = ${tenantOf(u)} and created_by = ${u.id} and deleted_at is null`;
  if (n >= MAX_VAULTS_PER_PERSON) throw badRequest(`보관함은 한 사람이 ${MAX_VAULTS_PER_PERSON}개까지 만들 수 있습니다`);
  const [v] = await sql<{ id: string }[]>`insert into library_vaults (tenant, name, created_by) values (${tenantOf(u)}, ${i.name}, ${u.id}) returning id`;
  await audit(sql, u.id, 'library.vault_create', 'library_vault', v.id, { name: i.name }, ip);
  return { id: v.id };
}

export async function updateVault(u: SessionUser, id: string, i: z.infer<typeof vaultPatch>, ip: string | null) {
  denyDemo(u);
  const v = await vaultAccess(u, id, 'manage');
  const sql = db();
  if (i.name !== undefined && i.name !== v.name) {
    await sql`update library_vaults set name = ${i.name}, updated_at = now() where id = ${v.id}`;
    await audit(sql, u.id, 'library.vault_rename', 'library_vault', v.id, { from: v.name, to: i.name }, ip);
  }
  if (i.allowDownload !== undefined && i.allowDownload !== v.allow_download) {
    await sql`update library_vaults set allow_download = ${i.allowDownload}, updated_at = now() where id = ${v.id}`;
    await audit(sql, u.id, 'library.vault_download_policy', 'library_vault', v.id, { allow: i.allowDownload }, ip);
  }
  return { ok: true };
}

/** 보관함 삭제(관리자) — 보관함과 안의 파일이 모두 목록에서 사라짐. 저장 파일은 자료실 삭제와 같이 회사 영구 삭제(파기) 때 함께 지워짐 */
export async function deleteVault(u: SessionUser, id: string, ip: string | null) {
  denyDemo(u);
  const v = await vaultAccess(u, id, 'manage');
  const sql = db();
  const n = await sql.begin(async (tx) => {
    const r = await tx`update library_vault_files set deleted_at = now() where vault_id = ${v.id} and deleted_at is null`;
    await tx`update library_vaults set deleted_at = now(), updated_at = now() where id = ${v.id}`;
    return r.count;
  });
  await audit(sql, u.id, 'library.vault_delete', 'library_vault', v.id, { name: v.name, files: n }, ip);
  return { ok: true, files: n };
}

// ---------------- 보관함 안 ----------------
export async function getVault(u: SessionUser, id: string, q?: string) {
  const v = await vaultAccess(u, id);
  const sql = db();
  const like = q?.trim() ? likeOf(q.trim()) : null;
  const files = await sql`select f.id, f.title, f.file_name, f.mime_type, f.size_bytes::float8 as size_bytes, f.created_at, f.updated_at, x.name as created_by_name,
      (f.text_content is not null and f.text_content <> '') as has_text
    from library_vault_files f left join users x on x.id = f.created_by
    where f.vault_id = ${v.id} and f.tenant = ${v.tenant} and f.deleted_at is null and f.upload_status = 'ready'
      ${like ? sql`and (f.title ilike ${like} or f.file_name ilike ${like} or f.text_content ilike ${like})` : sql``}
    order by f.title, f.created_at limit 500`;
  const members = await sql`select x.id, x.name, x.title, x.status, true as manager, null::timestamptz as added_at from users x where x.id = ${v.created_by}
    union all
    select x.id, x.name, x.title, x.status, false as manager, m.added_at from library_vault_members m join users x on x.id = m.user_id
      where m.vault_id = ${v.id} and m.user_id <> ${v.created_by}
    order by manager desc, name`;
  return { vault: { id: v.id, name: v.name, allow_download: v.allow_download, manager: v.manager, can_download: v.manager || v.allow_download, created_at: v.created_at }, files, members };
}

// ---------------- 사람 넣기·빼기 ----------------
export const vaultMemberInput = z.object({ userId: z.string().uuid() });

export async function addVaultMember(u: SessionUser, id: string, userId: string, ip: string | null) {
  denyDemo(u);
  const v = await vaultAccess(u, id, 'manage');
  if (userId === v.created_by) throw badRequest('관리자는 이미 볼 수 있습니다');
  const sql = db();
  const [t] = await sql<{ id: string }[]>`select id from users where id = ${userId} and tenant = ${v.tenant} and status = 'active'`;
  if (!t) throw notFound('넣을 사람을 찾을 수 없습니다'); // 다른 회사 사람·그만둔 사람
  const made = await sql`insert into library_vault_members (vault_id, user_id, added_by) values (${v.id}, ${userId}, ${u.id}) on conflict do nothing returning user_id`;
  if (made.length) await audit(sql, u.id, 'library.vault_member_add', 'library_vault', v.id, { userId }, ip);
  return { ok: true, added: made.length > 0 };
}

export async function removeVaultMember(u: SessionUser, id: string, userId: string, ip: string | null) {
  denyDemo(u);
  const v = await vaultAccess(u, id, 'manage');
  if (!isUuid(userId)) throw notFound();
  if (userId === v.created_by) throw badRequest('관리자는 뺄 수 없습니다');
  const sql = db();
  const gone = await sql`delete from library_vault_members where vault_id = ${v.id} and user_id = ${userId} returning user_id`;
  if (gone.length) await audit(sql, u.id, 'library.vault_member_remove', 'library_vault', v.id, { userId }, ip);
  return { ok: true, removed: gone.length > 0 };
}

// ---------------- 파일 올리기 ----------------
export const vaultFileInput = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().max(100).optional(),
  size: z.number().int().positive(),
  title: z.string().trim().max(200).optional(),
});
export const vaultFilePatch = z.object({ title: z.string().trim().min(1).max(200) });

/** 올리기는 관리자만. 자동 분류(AI)·매출 자료 읽기·사진 설명 같은 자료실의 올린 뒤 처리는 하지 않는다 */
export async function createVaultFile(u: SessionUser, id: string, i: z.infer<typeof vaultFileInput>) {
  denyDemo(u);
  const v = await vaultAccess(u, id, 'manage');
  const mime = i.mimeType || 'application/octet-stream';
  await assertFileSize(v.tenant, i.size);
  if (BLOCKED_EXT.test(i.fileName)) throw badRequest('실행 파일은 올릴 수 없습니다');
  await (await import('./plans')).assertStorage(u, i.size);
  const sql = db();
  const [f] = await sql<{ id: string }[]>`insert into library_vault_files (vault_id, tenant, title, file_name, mime_type, size_bytes, created_by)
    values (${v.id}, ${v.tenant}, ${i.title || i.fileName.replace(/\.[^.]+$/, '')}, ${i.fileName}, ${mime}, ${i.size}, ${u.id}) returning id`;
  const key = vaultKey(v.tenant, f.id, i.fileName);
  await sql`update library_vault_files set storage_key = ${key} where id = ${f.id}`;
  return { id: f.id, upload: await uploadTargetFor(key, mime, i.size) };
}

export async function completeVaultFile(u: SessionUser, id: string, fileId: string, uploadId: string | undefined, ip: string | null) {
  denyDemo(u);
  const { v, f } = await vaultFile(u, id, fileId, 'manage');
  if (f.upload_status === 'ready') return { ok: true, id: f.id };
  if (!f.storage_key) throw notFound();
  if (uploadId) await completeMultipart(f.storage_key, uploadId).catch((e) => { throw badRequest(`조각 합치기 실패: ${(e as Error).message}`); });
  const size = await objectSize(f.storage_key);
  if (size === null) throw badRequest('업로드된 파일을 찾을 수 없습니다. 다시 올려 주세요.');
  // 본문 글자는 서버 안에서만 뽑는다(바깥 AI 로 보내지 않음) — 보관함 안 미리보기·검색에만 씀
  const tx = size > CONTENT_READ_MAX ? { text: null, error: BIG_FILE_NOTE }
    : await getObject(f.storage_key).then((b) => extractTextResult(b, f.file_name, f.mime_type)).catch((e) => ({ text: null, error: `파일 읽기 실패: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) }));
  const sql = db();
  await sql`update library_vault_files set upload_status = 'ready', size_bytes = ${size}, text_content = ${tx.text}, text_error = ${tx.error}, updated_at = now() where id = ${f.id}`;
  await audit(sql, u.id, 'library.vault_upload', 'library_vault', v.id, { fileId: f.id }, ip);
  return { ok: true, id: f.id, hasText: !!tx.text };
}

export async function renameVaultFile(u: SessionUser, id: string, fileId: string, i: z.infer<typeof vaultFilePatch>) {
  denyDemo(u);
  const { f } = await vaultFile(u, id, fileId, 'manage');
  await db()`update library_vault_files set title = ${i.title}, updated_at = now() where id = ${f.id}`;
  return { ok: true };
}

export async function deleteVaultFile(u: SessionUser, id: string, fileId: string, ip: string | null) {
  denyDemo(u);
  const { v, f } = await vaultFile(u, id, fileId, 'manage');
  const sql = db();
  await sql`update library_vault_files set deleted_at = now() where id = ${f.id}`;
  await audit(sql, u.id, 'library.vault_file_delete', 'library_vault', v.id, { fileId: f.id }, ip);
  return { ok: true };
}

// ---------------- 열기·미리보기·내려받기 ----------------
/**
 * 내려받기·화면에 띄우기 주소(120초). inline = 창 안에서 보기(사진·영상·PDF 만).
 * 내려받기를 막은 보관함: 관리자가 아닌 사람에게는 내려받기 응답을 주지 않는다(403) — 창 안에서 볼 수 있는 형식의 미리보기만 줌.
 */
export async function vaultDownload(u: SessionUser, id: string, fileId: string, inline: boolean, ip: string | null) {
  const { v, f } = await vaultFile(u, id, fileId);
  if (f.upload_status !== 'ready' || !f.storage_key) throw notFound();
  const inl = inline && INLINE_RE.test(f.mime_type);
  if (!inl && !v.manager && !v.allow_download) throw forbidden('이 보관함은 내려받기를 막아 두었습니다 — 미리보기만 할 수 있습니다');
  await audit(db(), u.id, inl ? 'library.vault_open' : 'library.vault_download', 'library_vault', v.id, { fileId: f.id }, ip);
  return downloadUrl(f.storage_key, f.file_name, inl, 120, inl ? f.mime_type : undefined);
}

/** 본문 앞부분(올릴 때 뽑아 둔 글자 1,500자) — 창 안에 못 띄우는 문서를 내려받지 않고 확인 */
export async function vaultPreview(u: SessionUser, id: string, fileId: string, ip: string | null) {
  const { v, f } = await vaultFile(u, id, fileId);
  const text = f.text_content ? String(f.text_content).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
  await audit(db(), u.id, 'library.vault_open', 'library_vault', v.id, { fileId: f.id, text: true }, ip);
  return { id: f.id, title: f.title, file_name: f.file_name, mime_type: f.mime_type, size_bytes: f.size_bytes, inline: INLINE_RE.test(f.mime_type), can_download: v.manager || v.allow_download,
    text: text ? text.slice(0, PREVIEW_CHARS) : null, more: text.length > PREVIEW_CHARS,
    text_error: text ? null : (f.text_error && !/추출 오류/.test(f.text_error) ? f.text_error : '본문 글자를 뽑지 못한 파일입니다') };
}

// ---------------- 열람 기록 ----------------
const LOG_LABEL: Record<string, string> = {
  'library.vault_create': '보관함 만듦', 'library.vault_rename': '이름 바꿈', 'library.vault_download_policy': '내려받기 허용 바꿈', 'library.vault_delete': '보관함 삭제',
  'library.vault_member_add': '사람 넣음', 'library.vault_member_remove': '사람 뺌', 'library.vault_upload': '파일 올림', 'library.vault_file_delete': '파일 삭제',
  'library.vault_open': '미리보기', 'library.vault_download': '내려받기', 'library.vault_move_in': '자료실에서 옮겨 넣음', 'library.vault_move_out': '자료실로 꺼냄', 'library.vault_takeover': '관리자 넘겨받음',
};
/**
 * 누가 언제 무엇을 했는지. 관리자와 대표·관리자(회사)가 본다.
 * 볼 사람이 아닌 대표·관리자에게는 **파일 이름을 싣지 않는다**(누가·언제·무슨 일까지만).
 */
export async function vaultLog(u: SessionUser, id: string) {
  if (u.support || !isUuid(id)) throw notFound();
  const sql = db();
  const [v] = await sql<{ id: string; created_by: string; member: boolean }[]>`select v.id, v.created_by,
      exists (select 1 from library_vault_members m where m.vault_id = v.id and m.user_id = ${u.id}) as member
    from library_vaults v where v.id = ${id} and v.tenant = ${tenantOf(u)} and v.deleted_at is null`;
  if (!v) throw notFound();
  const manager = v.created_by === u.id;
  if (!manager && !isAdmin(u)) throw notFound(); // 초대받은 사람(관리자 아님)·그 밖의 사람
  await requireMenu(u, 'library', 'view');
  const inside = manager || v.member; // 내용을 볼 수 있는 사람에게만 파일 이름
  const rows = await sql<{ id: string; action: string; detail: Record<string, unknown>; created_at: string; user_name: string | null }[]>`
    select a.id::text as id, a.action, a.detail, a.created_at, x.name as user_name from audit_logs a left join users x on x.id = a.actor_id
    where a.target_type = 'library_vault' and a.target_id = ${v.id} and a.action like 'library.vault_%' order by a.id desc limit 300`;
  const fileIds = inside ? [...new Set(rows.map((r) => String(r.detail?.fileId ?? '')).filter(isUuid))] : [];
  const userIds = [...new Set(rows.map((r) => String(r.detail?.userId ?? '')).filter(isUuid))];
  const titles = new Map((fileIds.length ? await sql<{ id: string; title: string }[]>`select id, title from library_vault_files where vault_id = ${v.id} and id = any(${fileIds}::uuid[])` : []).map((f) => [f.id, f.title]));
  const names = new Map((userIds.length ? await sql<{ id: string; name: string }[]>`select id, name from users where tenant = ${tenantOf(u)} and id = any(${userIds}::uuid[])` : []).map((x) => [x.id, x.name]));
  return { inside, rows: rows.map((r) => ({ id: r.id, action: r.action, label: LOG_LABEL[r.action] ?? r.action, at: r.created_at, user_name: r.user_name ?? '(알 수 없음)',
    file_title: inside ? titles.get(String(r.detail?.fileId ?? '')) ?? null : null, target_name: names.get(String(r.detail?.userId ?? '')) ?? null })) };
}

// ---------------- 관리자가 회사를 떠난 보관함 넘겨받기 ----------------
/**
 * 관리자(만든 사람) 계정이 그만둠·중지 상태가 된 보관함만, 대표가 관리자를 넘겨받는다(기록 남김).
 * 관리자가 일하고 있는 동안에는 대표도 넘겨받을 수 없다 — '대표 자동 열람 없음'을 지키는 선.
 */
export async function takeoverVault(u: SessionUser, id: string, ip: string | null) {
  denyDemo(u);
  if (u.support || !isUuid(id)) throw notFound();
  if (u.role !== 'owner') throw notFound();
  const sql = db();
  const [v] = await sql<{ id: string; created_by: string; status: string | null }[]>`select v.id, v.created_by, x.status from library_vaults v left join users x on x.id = v.created_by
    where v.id = ${id} and v.tenant = ${tenantOf(u)} and v.deleted_at is null`;
  if (!v) throw notFound();
  if (v.created_by === u.id) return { ok: true };
  if (v.status === 'active') throw forbidden('관리자가 일하고 있는 보관함은 넘겨받을 수 없습니다 — 관리자에게 초대를 요청하세요');
  await sql.begin(async (tx) => {
    await tx`update library_vaults set created_by = ${u.id}, updated_at = now() where id = ${v.id}`;
    await tx`delete from library_vault_members where vault_id = ${v.id} and user_id = ${u.id}`;
  });
  await audit(sql, u.id, 'library.vault_takeover', 'library_vault', v.id, { from: v.created_by }, ip);
  return { ok: true };
}

// ---------------- 자료실 ↔ 보관함 옮기기(관리자만) ----------------
export const vaultMoveInInput = z.object({ fileId: z.string().uuid() });
const MOVE_NOTE = '50MB 넘는 파일은 옮길 수 없습니다 — 보관함에 새로 올려 주세요';

/**
 * 자료실에 있던 내 파일을 보관함으로 옮겨 넣음. 다른 곳에 흔적이 남지 않게 **자료실 줄을 지우고 저장 파일도 새 자리로 옮긴다**.
 * 그래서 옮길 수 있는 것은: 내가 직접 올린 파일 · 업무 첨부로 쓰이지 않는 파일 · 워크인 문서(공동 편집)가 아닌 파일 · 50MB 이하.
 */
export async function moveIntoVault(u: SessionUser, id: string, fileId: string, ip: string | null) {
  denyDemo(u);
  const v = await vaultAccess(u, id, 'manage');
  const { loadLibraryFile } = await import('./library');
  const f = await loadLibraryFile(u, fileId, 'meta'); // 자료실 쪽 권한(조직 폴더·보안 등급·다른 회사 404) 그대로
  if (f.created_by !== u.id || f.source !== 'upload') throw forbidden('내가 직접 올린 파일만 보관함으로 옮길 수 있습니다');
  if (f.upload_status !== 'ready' || !f.storage_key) throw badRequest('아직 올리는 중인 파일입니다');
  if ((await import('./libDocs')).isDocMime(f.mime_type)) throw badRequest('워크인 문서(공동 편집)는 옮길 수 없습니다');
  if (Number(f.size_bytes) > CONTENT_READ_MAX) throw badRequest(MOVE_NOTE);
  const sql = db();
  const [used] = await sql<{ n: number }[]>`select (select count(*)::int from attachments a where a.storage_key = ${f.storage_key})
    + (select count(*)::int from announcements n where ${fileId}::uuid = any(n.file_ids)) as n`;
  if (f.task_id || used.n > 0) throw badRequest('업무 첨부나 공지에 쓰인 파일은 옮길 수 없습니다 — 보관함에 새로 올려 주세요');
  const buf = await getObject(f.storage_key, CONTENT_READ_MAX).catch(() => { throw badRequest(MOVE_NOTE); });
  const [nf] = await sql<{ id: string }[]>`select gen_random_uuid() as id`;
  const key = vaultKey(v.tenant, nf.id, f.file_name);
  await putObject(key, buf, f.mime_type);
  try {
    await sql.begin(async (tx) => {
      await tx`insert into library_vault_files (id, vault_id, tenant, title, file_name, mime_type, size_bytes, storage_key, upload_status, text_content, text_error, created_by)
        values (${nf.id}, ${v.id}, ${v.tenant}, ${f.title}, ${f.file_name}, ${f.mime_type}, ${buf.length}, ${key}, 'ready', ${f.text_content ?? null}, ${f.text_error ?? null}, ${u.id})`;
      await tx`delete from library_files where id = ${fileId} and tenant = ${v.tenant}`;
    });
  } catch (e) {
    await deleteKeys([key]).catch(() => {});
    throw e;
  }
  await deleteKeys([f.storage_key]).catch(() => {}); // 옛 자리의 저장 파일을 지움(옛 주소로는 더 못 엶)
  await audit(sql, u.id, 'library.vault_move_in', 'library_vault', v.id, { fileId: nf.id }, ip);
  return { ok: true, id: nf.id };
}

/** 보관함에서 꺼내 자료실 '내 파일'로(나만 봄 · 기밀 등급) — 그 뒤 어디에 둘지는 자료실에서 정함 */
export async function moveOutOfVault(u: SessionUser, id: string, fileId: string, ip: string | null) {
  denyDemo(u);
  const { v, f } = await vaultFile(u, id, fileId, 'manage');
  await requireMenu(u, 'library', 'edit');
  if (f.upload_status !== 'ready' || !f.storage_key) throw badRequest('아직 올리는 중인 파일입니다');
  if (Number(f.size_bytes) > CONTENT_READ_MAX) throw badRequest('50MB 넘는 파일은 꺼낼 수 없습니다 — 내려받아 자료실에 올려 주세요');
  const buf = await getObject(f.storage_key, CONTENT_READ_MAX).catch(() => { throw badRequest('파일을 읽지 못했습니다. 잠시 뒤 다시 해 주세요'); });
  const sql = db();
  const [nf] = await sql<{ id: string }[]>`select gen_random_uuid() as id`;
  const key = `lib/${v.tenant}/${nf.id}/${safeName(f.file_name)}`;
  await putObject(key, buf, f.mime_type);
  try {
    await sql.begin(async (tx) => {
      await tx`insert into library_files (id, tenant, scope, space, folder, title, file_name, mime_type, size_bytes, tags, created_by, source, security, security_confirmed, storage_key, upload_status, text_content, text_error, text_tried_at)
        values (${nf.id}, ${v.tenant}, 'mine', 'work', '', ${f.title}, ${f.file_name}, ${f.mime_type}, ${buf.length}, ${[] as string[]}, ${u.id}, 'upload', 'confidential', true, ${key}, 'ready', ${f.text_content}, ${f.text_error}, now())`;
      await tx`delete from library_vault_files where id = ${f.id}`;
    });
  } catch (e) {
    await deleteKeys([key]).catch(() => {});
    throw e;
  }
  await deleteKeys([f.storage_key]).catch(() => {});
  await audit(sql, u.id, 'library.vault_move_out', 'library_vault', v.id, { fileId: f.id }, ip);
  return { ok: true, id: nf.id };
}
