import { z } from 'zod';
import { COMPANY_ROOT_NAME, applyFilter, facetsOf, programFile, sortFiles, type LibFacets, type LibFilter, type Sort } from './libraryKinds';
import { db, type Sql } from './db';
import { HttpError, badRequest, forbidden, notFound } from './errors';
import { isAdmin, denyDemo, accessibleUnitIds, isolatedSql, taskVisibleSql, teamScope } from './access';
import { activity } from './log';
import { BIG_FILE_NOTE, CONTENT_READ_MAX, assertFileSize, completeMultipart, downloadUrl, getObject, objectSize, putObject, uploadTargetFor } from './storage';
import { extractText, extractTextDeep, extractTextResult } from './textExtract';
import type { Role, SessionUser } from './types';
import { RANK, canUse, menuLevel, requireMenu, requireUse } from './menuPerms';

/**
 * V9 회사 자료실: 로고·소개서·단가표·보고서. 업무 첨부와 같은 저장소(S3 호환/로컬)를 쓰고, 저장 키에 고객 회사(tenant)가 들어간다.
 * V13 4번 권한: 메뉴 권한(자료실: 보기 / 올리기 / 삭제 — #221 폴더 만들기·옮기기·이름 바꾸기·새 문서는 '자료 정리' 따로) × 폴더 권한(가까운 상위 폴더 설정을 상속, 메뉴 권한보다 넓힐 수 없음).
 * 내려받기 주소 발급·AI 비서 검색·읽기 모두 listLibrary / loadLibraryFile 을 거치므로 같은 검사를 받는다.
 */
export { tenantOf } from './types';
import { tenantOf } from './types';
import { SCENE_FOLDER } from './mktScenes';
/** 앱·웹 화면 캡처 폴더(하위 폴더 포함) — mktAutoVisual isCapture 와 같은 규칙 */
const CAPTURE_FOLDER = /(^|\/)영상 화면 캡처(\/|$)/;
const BLOCKED_EXT = /\.(exe|bat|cmd|com|msi|scr|ps1|vbs|jar|apk|ipa|dll|sh)$/i;
export const cleanFolder = (f?: string | null) => (f ?? '').split('/').map((s) => s.trim()).filter(Boolean).join('/').slice(0, 200);

export const libraryInput = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().max(100).optional(),
  size: z.number().int().positive(),
  title: z.string().trim().max(200).optional(),
  folder: z.string().max(200).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).optional(),
  description: z.string().max(2000).optional(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(), // V13 3번 중복 감지
  allowDuplicate: z.boolean().optional(),
  purpose: z.enum(['revenue', 'ai_attach']).optional(),
  space: z.enum(['work', 'sales', 'marketing']).optional(), // 대표 지시(10/18): 공간별 자료실(저장소는 하나) // revenue: 매출 근거 폴더 / ai_attach: AI 에게 줄 첨부(자동 정리 생략 — AI 요청 1회 아낌)
  scope: z.enum(['company', 'team', 'mine']).optional(), teamId: z.string().uuid().optional(), // 292차 #804·#814 올릴 곳(비우면 회사 전체 — 화면은 주 팀을 기본으로 보냄)
});
export const libraryPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  folder: z.string().max(200).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).optional(),
  description: z.string().max(2000).nullable().optional(),
  security: z.enum(['public', 'internal', 'confidential']).optional(), // V14 15번 — 올리기는 편집자, 기밀을 내리거나 확인은 기밀 편집 권한
  space: z.enum(['work', 'sales', 'marketing']).optional(), // #615 ①(로컬 10/25 18:00): 공간 바꾸기 — 그 공간을 쓸 수 있는 사람만
  scope: z.enum(['company', 'team', 'mine']).optional(), teamId: z.string().uuid().optional(), // 292차 [옮기기: 회사 전체 / 팀 / 내 파일]
});
// ---------------- 292차 #804·#814 팀별 저장소·내 파일(대표 10/29 결정, docs/research/TEAM_STORAGE_804_2026-10-29.md 6절) ----------------
// company = 회사 전체(지금과 같음) · team = 그 팀 구성원 + 그 팀 위 단위(부서·사업부·본사) 구성원 + 대표·관리자 · mine = 올린 사람만(대표·관리자도 기본은 못 봄)
// 업무 공간 자료실에 사람이 직접 올리는 파일에만 — 영업·마케팅 공간, 업무 첨부 자동 등록, AI·제작 파일은 회사 전체 그대로. 기밀 등급은 그 위에 추가 잠금
export type Scope = 'company' | 'team' | 'mine';
/** '우리 팀' 파일을 볼 수 있는 팀 = 내가 속한 팀과 그 아래 단위 전부 · 대표·관리자는 회사의 모든 팀 */
export async function visibleTeamIds(u: SessionUser, sql = db()): Promise<string[]> {
  if (isAdmin(u)) return (await sql<{ id: string }[]>`select id from teams where tenant = ${tenantOf(u)}`).map((r) => r.id);
  return (await sql<{ id: string }[]>`with recursive down as (select m.team_id as id from team_members m join teams t on t.id = m.team_id where m.user_id = ${u.id} and t.tenant = ${tenantOf(u)}
      union select t.id from teams t join down on t.parent_id = down.id) select id from down`).map((r) => r.id);
}
/**
 * #244 C 8번: 아래 → 위 보기 — 내가 속한 팀의 위 단위(부모·조부모…) 가운데 '아래 부서·팀도 이 자료 보기'(teams.library_down_view)를 켠 곳.
 * 보기만 · 기밀 자료는 빠짐(teamOk·loadLibraryFile 에서) · 격리 팀 구성원·대표·관리자(이미 전체)는 빈 목록 · 보관한 단위는 빠짐 · 이미 보이는 팀(내 팀·아래)은 빼고
 */
export async function downViewTeamIds(u: SessionUser, sql = db()): Promise<string[]> {
  if (isAdmin(u)) return [];
  if ((await teamScope(u, sql)).isolated) return [];
  const rows = await sql<{ id: string }[]>`with recursive up as (
      select t.parent_id as id, 0 as d from teams t join team_members m on m.team_id = t.id where m.user_id = ${u.id} and t.tenant = ${tenantOf(u)} and t.parent_id is not null
      union select p.parent_id, up.d + 1 from up join teams p on p.id = up.id where p.parent_id is not null and up.d < 12)
    select t.id from teams t where t.id in (select id from up) and t.tenant = ${tenantOf(u)} and t.library_down_view and not t.archived and not t.isolated`;
  const mine = new Set(await visibleTeamIds(u, sql));
  return rows.map((r) => r.id).filter((id) => !mine.has(id));
}
/** 내가 속한 팀 — 맨 앞 = 주 팀(조직도에서 가장 위 단위, 같은 높이면 먼저 들어간 팀). 올리기 기본값·옮기기 대상 */
export async function myTeams(u: SessionUser, sql = db()): Promise<{ id: string; name: string }[]> {
  return sql<{ id: string; name: string }[]>`with recursive up as (select t.id as start, t.parent_id, 0 as d from teams t join team_members m on m.team_id = t.id where m.user_id = ${u.id} and t.tenant = ${tenantOf(u)} and not t.archived
      union all select up.start, p.parent_id, up.d + 1 from up join teams p on p.id = up.parent_id where up.d < 10)
    select t.id, t.name from teams t join team_members m on m.team_id = t.id and m.user_id = ${u.id} join (select start, max(d) as depth from up group by start) x on x.start = t.id
    order by x.depth, m.added_at, t.name`;
}
/** 팀 자료로 올리거나 옮길 수 있는 팀 — 그 팀 구성원, 대표·관리자는 회사의 모든 팀 */
export async function teamFor(u: SessionUser, teamId: string | undefined, sql = db()) {
  const mine = await myTeams(u, sql);
  const id = teamId ?? mine[0]?.id;
  if (!id) throw badRequest('소속 팀이 없어 팀 자료로 둘 수 없습니다 — 조직도에서 팀을 정한 뒤 다시');
  if (!mine.some((t) => t.id === id) && !(isAdmin(u) && (await visibleTeamIds(u, sql)).includes(id))) throw badRequest('그 팀 구성원만 팀 자료로 둘 수 있습니다');
  return id;
}
/** #251(대표 12/08 "지금 직원전체 파일은 비워둡니다 모든파일은 본사에만 보관합니다"): 업무 공간에서 저절로 '회사 전체'에 두던 자료의 새 기본 자리 = 본사 단위(회사에 하나).
 *  본사 단위가 없는 회사는 null — 지금처럼 회사 전체 */
export async function hqUnitId(tenant: string, sql = db()) {
  const [r] = await sql<{ id: string }[]>`select id from teams where tenant = ${tenant} and kind = 'hq' and not archived limit 1`;
  return r?.id ?? null;
}
/** #251: 업무에서 온 파일의 자리 — 그 업무의 부서·팀(#244 D 11번), 없으면 본사, 본사도 없으면 회사 전체 */
export async function taskFileHome(tenant: string, taskId: string | null, sql = db()): Promise<{ scope: Scope; teamId: string | null }> {
  const [t] = taskId ? await sql<{ team_id: string | null }[]>`select (select tm.id from teams tm where tm.id = t.team_id and tm.tenant = ${tenant} and not tm.archived) as team_id
    from tasks t where t.id = ${taskId}` : [];
  const teamId = t?.team_id ?? (await hqUnitId(tenant, sql));
  return teamId ? { scope: 'team', teamId } : { scope: 'company', teamId: null };
}
/** #251 C: 본사 단위가 있는 회사의 업무 공간 '회사 전체'에는 대표·관리자만 새로 올림 */
export async function companyRootLocked(u: SessionUser, space: string, sql = db()) {
  return space === 'work' && !isAdmin(u) && !!(await hqUnitId(tenantOf(u), sql));
}

/** #615 ①: 맨 위 폴더 이름이 공간 이름이면 그 공간 — '마케팅/…' → marketing, '영업/…' → sales (자동 제작 사진 고르기·영업 자료는 space 칸으로 봄) */
export const spaceForFolder = (folder: string): 'sales' | 'marketing' | null => { const top = folder.split('/')[0]?.trim(); return top === '마케팅' ? 'marketing' : top === '영업' ? 'sales' : null; };

const COLS = `f.id, f.scope, f.share, f.team_id, f.folder, f.security, f.security_suggested, f.security_confirmed, f.title, f.file_name, f.mime_type, f.size_bytes, f.tags, f.description, f.upload_status, f.created_at, f.updated_at, f.created_by,
  (f.text_content is not null) as has_text, f.text_error, f.text_tried_at, f.organized_by, f.ai_confidence, f.needs_review, (f.ai_prev is not null) as can_undo, f.organize_status, f.organize_error, f.task_id, f.source, f.vision,
  f.organize_preview->>'folder' as suggest_folder, (f.organize_preview->>'confidence')::float8 as suggest_confidence, f.organize_preview->>'note' as organize_note, f.ai_prev->>'folder' as prev_folder,
  (f.conf_candidate is not null) as conf_cand`;

// ---------------- V14 15번 보안 등급 (일반·내부·기밀) ----------------
export type Security = 'public' | 'internal' | 'confidential';
export const SEC_RANK: Record<Security, number> = { public: 0, internal: 1, confidential: 2 };
export const SEC_LABEL: Record<Security, string> = { public: '일반', internal: '내부', confidential: '기밀' };
export const maxSec = (a: Security, b: Security): Security => (SEC_RANK[a] >= SEC_RANK[b] ? a : b);
/** 대표 12/17 '인사 권한': 전자계약 완료본(source contract)과 '인사' 폴더(아래 폴더 포함)는 인사 권한(보기 이상)이 있는 사람만 — 올린 사람 본인은 그대로.
 *  목록·개수·검색(아래 secCond·teamOk)과 열기·내려받기·AI 읽기(loadLibraryFile)가 모두 이 조건을 거침 */
export const isHrFile = (f: { source?: string | null; folder?: string | null }) => f.source === 'contract' || f.folder === '인사' || (f.folder ?? '').startsWith('인사/');
export const canSeeHrFiles = async (u: SessionUser) => RANK[await menuLevel(u, 'hr')] >= RANK.view;
export const isHrPath = (folder: string) => folder === '인사' || folder.startsWith('인사/');
/** '인사' 폴더를 옮기거나 이름을 바꾸는 일(보호가 풀릴 수 있음) = 인사 쓰기 */
export async function requireHrPathEdit(u: SessionUser, ...folders: string[]) {
  if (!(await hrMoveOk(u, ...folders))) throw forbidden("'인사' 폴더를 옮기거나 이름을 바꾸려면 인사 쓰기 권한이 필요합니다");
}
/** '인사' 폴더 안팎으로 옮겨도 되는가(인사 쓰기) — AI 정리처럼 막지 않고 옮기지만 않을 때 씀 */
export async function hrMoveOk(u: SessionUser, ...folders: string[]) {
  return !folders.some((x) => isHrPath(x ?? '')) || (await menuLevel(u, 'hr')) === 'edit';
}
/** 별칭 없는 library_files 조건(정리·재분류 목록용) */
const hrPlainSql = (sql: Sql, u: SessionUser, ok: boolean) => (ok ? sql`true` : sql`((created_by = ${u.id} or not (source = 'contract' or folder = '인사' or folder like '인사/%'))
  and (source not in ('doc', 'task_attach') or not exists (select 1 from attachments xa where (xa.doc_id = library_files.id
    or (library_files.source = 'task_attach' and xa.task_id = library_files.task_id and xa.storage_key = library_files.storage_key)) and ${hrAttachExists(sql, u)})))`);
/** 첨부 xa 가 자료실 인사 자료에서 왔는가(attachments.attachFromHr 와 같은 기준 — 지운 자료 포함, 고친 판·PDF 원본까지) */
const hrAttachExists = (sql: Sql, u: SessionUser) => sql`exists (select 1 from library_files hf where hf.tenant = ${tenantOf(u)} and hf.source <> 'task_attach'
  and (hf.source = 'contract' or hf.folder = '인사' or hf.folder like '인사/%')
  and hf.storage_key in (select xb.storage_key from attachments xb where (xb.id = xa.id or xb.id = xa.pdf_of) and xb.storage_key is not null
    union select xv.storage_key from attachment_versions xv where xv.attachment_id = xa.id or xv.attachment_id = xa.pdf_of))`;
/** 인사 자료를 업무에 붙이려면 그 업무에 관계된 모든 사람이 인사 권한(보기 이상)이 있어야 함 */
export async function userSeesHr(userId: string) {
  const [r] = await db()<any[]>`select id, email, name, role, status, tenant, is_demo as "isDemo" from users where id = ${userId}`;
  if (!r || r.status !== 'active') return false;
  return RANK[await menuLevel({ ...r, timezone: 'Asia/Seoul', sessionId: '' }, 'hr')] >= RANK.view;
}
// Codex PR 리뷰 12/17: 인사 첨부를 '열어서 편집'으로 바꾼 문서(source doc)·자료실에 등록한 첨부 사본(source task_attach)도 목록·검색에서 숨김
const hrFileSql = (sql: Sql, u: SessionUser, ok: boolean) => (ok ? sql`true` : sql`((f.created_by = ${u.id} or not (f.source = 'contract' or f.folder = '인사' or f.folder like '인사/%'))
  and (f.source not in ('doc', 'task_attach') or not exists (select 1 from attachments xa where (xa.doc_id = f.id
    or (f.source = 'task_attach' and xa.task_id = f.task_id and xa.storage_key = f.storage_key)) and ${hrAttachExists(sql, u)})))`);
export type SecCtx = { folders: { folder: string; security: Security }[]; internal: boolean; confidential: boolean; confEdit: boolean };
/** 사람의 등급 열람 권한 + 회사의 폴더 등급 (서버 강제 — AI 도구도 이 검사를 거친다) */
export async function secCtx(u: SessionUser): Promise<SecCtx> {
  const [folders, internal, conf] = await Promise.all([
    db()<{ folder: string; security: Security }[]>`select folder, security from library_folder_security where tenant = ${tenantOf(u)}`,
    menuLevel(u, 'library_internal'), menuLevel(u, 'confidential')]);
  return { folders, internal: RANK[internal] >= RANK.view, confidential: RANK[conf] >= RANK.view, confEdit: RANK[conf] >= RANK.edit };
}
/** 폴더 등급: 자기와 모든 상위 폴더 설정 중 가장 높은 것 */
export function folderSec(c: SecCtx, folder: string): Security {
  const parts = folder.split('/').filter(Boolean);
  let s: Security = 'public';
  for (let n = 1; n <= parts.length; n++) { const p = c.folders.find((x) => x.folder === parts.slice(0, n).join('/')); if (p) s = maxSec(s, p.security); }
  return s;
}
export const effSec = (c: SecCtx, f: { folder: string; security: Security }) => maxSec(folderSec(c, f.folder), f.security);
const secAllowed = (c: SecCtx, s: Security) => s === 'public' || (s === 'internal' ? c.internal : c.confidential);
/** 이 사람이 이 파일을 볼 수 있는 등급인가 (올린 사람 본인은 항상) */
export const canSeeSec = (c: SecCtx, u: SessionUser, f: { folder: string; security: Security; created_by?: string | null }) => f.created_by === u.id || secAllowed(c, effSec(c, f));
/**
 * V34 C1·C2: 저장 파일(storage_key)의 자료실 등급(폴더 상속 포함). 자료실에서 온 파일이 아니면 null,
 * 자료실에서 모두 지웠으면 deleted — 업무 첨부 내려받기·공유 링크·외부 메일이 매번 이 값으로 다시 판단한다
 */
export async function storageSecurity(tenant: string, storageKey: string): Promise<{ security: Security; deleted: boolean } | null> {
  const sql = db();
  const all = await sql<{ folder: string; security: Security; deleted_at: Date | null; source: string }[]>`select folder, security, deleted_at, source from library_files where tenant = ${tenant} and storage_key = ${storageKey}`;
  // V38 4(로컬 검수 반영): 업무에서 자동 등록한 행(task_attach)은 업무 첨부·공유 링크 판단에 쓰지 않는다 — 업무 첨부는 기존 규칙 그대로,
  // 자료실에서 지워도(=자료실 목록에서만 숨김) 업무 첨부는 남음. 원래 자료실 파일을 붙인 경우는 V34-C2 대로 삭제·기밀이 첨부에도 적용
  const rows = all.filter((r) => r.source !== 'task_attach');
  if (!rows.length) return null;
  const folders = await sql<{ folder: string; security: Security }[]>`select folder, security from library_folder_security where tenant = ${tenant}`;
  const c: SecCtx = { folders, internal: false, confidential: false, confEdit: false };
  const live = rows.filter((r) => !r.deleted_at);
  const sec = (live.length ? live : rows).map((r) => effSec(c, r)).reduce((a, b) => maxSec(a, b), 'public' as Security);
  return { security: sec, deleted: !live.length };
}
/** 사람 id 로 기밀 열람 권한 확인 (업무 담당자 등) */
export async function userSeesConfidential(userId: string) {
  const [r] = await db()<any[]>`select id, email, name, role, status, tenant, is_demo as "isDemo" from users where id = ${userId}`;
  if (!r || r.status !== 'active') return false;
  return RANK[await menuLevel({ ...r, timezone: 'Asia/Seoul', sessionId: '' }, 'confidential')] >= RANK.view;
}
/** 이름·본문으로 기밀 후보 (AI 가 없거나 놓쳐도) */
/**
 * 기밀 이름 규칙(V38 4 로컬 검수): 내부 민감 단어 중심 — 견적·제안서·회사소개·브로슈어·카탈로그처럼 고객에게 보내는 문서는 넣지 않는다.
 * 회사 설정(회사 정보·디자인 화면)에서 관리자가 고칠 수 있고, 비우면 이 기본 목록. 주민등록번호 모양은 항상 기밀
 */
export const DEFAULT_CONF_WORDS = ['급여', '연봉', '월급', '상여', '인사평가', '인사기록', '인사카드', '평가표', '주민등록', '주민번호', '통장', '계좌', '비밀번호', '계약 원본', '계약서 원본', '근로계약', '로그인 정보', '로그인정보', '비번', '패스워드',
  '재무제표', '손익', '원가', '매입 단가', '매입단가', '매출 장부', '비밀', '기밀', 'confidential', 'salary', 'payroll'];
const RRN = /\d{6}-[1-4]\d{6}/;
const norm = (x: string) => x.toLowerCase().replace(/\s+/g, '');
function matchWords(text: string, words: string[]) { const t = norm(text); return RRN.test(text) || words.some((w) => w.trim() && t.includes(norm(w))); }
export function ruleSecurity(text: string, words: string[] = DEFAULT_CONF_WORDS): Security | null { return matchWords(text, words) ? 'confidential' : null; }
/** 회사별 기밀 단어(설정 없으면 기본) */
export async function confWords(tenant: string): Promise<string[]> {
  const [r] = await db()<{ w: string | null }[]>`select conf_words as w from tenants where id = ${tenant}`;
  const list = (r?.w ?? '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  return list.length ? list.slice(0, 200) : DEFAULT_CONF_WORDS;
}
async function secAudit(u: SessionUser, f: any, purpose: string) {
  const { audit } = await import('./log');
  await audit(db(), u.id, `library.confidential_${purpose}`, 'library_file', f.id, { title: f.title, folder: f.folder }, null);
}

// ---------------- V13 4번 폴더 권한 ----------------
export type FolderPerm = { folder: string; role: string; level: string };
export const folderPerms = (u: SessionUser) => db()<FolderPerm[]>`select folder, role, level from library_folder_perms where tenant = ${tenantOf(u)}`;
/** 폴더에 대한 실제 단계: 대표는 전부, 나머지는 min(메뉴 단계, 가장 가까운 상위 폴더 설정) */
export function folderLevelOf(role: Role, base: string, perms: FolderPerm[], folder: string) {
  if (role === 'owner') return base;
  const parts = folder.split('/').filter(Boolean);
  for (let n = parts.length; n >= 1; n--) {
    const p = perms.find((x) => x.role === role && x.folder === parts.slice(0, n).join('/'));
    if (p) return RANK[p.level] < RANK[base] ? p.level : base;
  }
  return base;
}
export async function folderLevel(u: SessionUser, folder: string) {
  const [base, perms] = await Promise.all([menuLevel(u, 'library'), folderPerms(u)]);
  return folderLevelOf(u.role, base, perms, cleanFolder(folder));
}
async function requireFolder(u: SessionUser, folder: string, need: 'view' | 'edit' | 'delete') {
  const lv = await folderLevel(u, folder);
  if (RANK[lv] >= RANK[need]) return lv;
  if (lv === 'none') throw notFound('자료가 없습니다');
  throw forbidden(`"${folder || '최상위'}" 폴더: ${need === 'delete' ? '삭제' : '올리기'} 권한이 없습니다`);
}

/** 대표 지시(10/18): 공간별 자료실 — 볼 수 있는 공간(업무 + 배정된 영업·마케팅)의 자료만, space 를 고르면 그 공간만 */
export async function librarySpaces(u: SessionUser) { return (await (await import('./spaces')).userSpaces(u)) as string[]; }
/** 12/01 '500개 넘어도': 자료실 목록 화면이 넘기는 값 — 지금 폴더(dir, null = 폴더 거르지 않음)·필터·정렬·방금 올린 파일(extra, 폴더가 달라도 보임) */
export type LibraryListQuery = { f: LibFilter; s: Sort; dir: string | null; extra: string[]; /** #249 검색 중 '관련도' 정렬(열 머리를 누르기 전 기본) */ rel?: boolean };
const LIST_SCAN_MAX = 50000; // 한 폴더(하위 포함)에서 거르고 정렬할 최대 자료 수 — 넘으면 최근 바뀐 것부터 이만큼
/** #179(대표 12/04 확정 A '자료실은 폴더 자체로 구분 — 공통·부서·팀별로만 조회'): 자료실 맨 위 뿌리 = 회사 공통 · 볼 수 있는 부서·팀(조직도 순서) · 내 파일 */
export type LibRoot = { key: string; kind: Scope; id?: string; name: string; unit?: string; parentKey: string | null; depth: number; path: string; n: number; write: boolean; /** 회사 공개 방식(#1129)으로 회사 전체가 보는 팀 자료인지 — 안내 문구용 */ shared?: boolean;
  /** #244 A 2·3번: 이 뿌리 자료를 보는 사람(본문 한 줄) · 짧은 범위 표시(전사 / 부서 이름 / 나만) */ who: string; tag: string;
  /** #244 C 8번: '아래 부서·팀도 이 자료 보기' 켜짐 · 내가 아래 부서라 보기만 하는 뿌리 */ downView?: boolean; viewOnly?: boolean };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function listLibrary(u: SessionUser, q: { q?: string; folder?: string; limit?: number; review?: boolean; space?: string; scope?: string; teamId?: string; list?: LibraryListQuery;
  /** #179 자료실 화면: 뿌리 목록을 함께 · 범위를 안 주면 회사 공통(?file= 이 있으면 그 파일이 있는 뿌리) · 검색은 볼 수 있는 뿌리 전체에서 */ roots?: boolean; hiFile?: string; searchAll?: boolean;
  /** #244 B 5번: 부서·팀 뿌리에서 아래 단위 자료도 함께(내가 볼 수 있는 아래 단위만 — 위 → 아래 규칙 그대로) */ withSub?: boolean }) {
  // 스토어 심사(10/19): 체험 계정도 자료실 보기는 됨(예시 파일) — 올리기·폴더 바꾸기는 막음
  const mySpaces = await librarySpaces(u);
  if (q.space && q.space !== 'all' && !mySpaces.includes(q.space)) throw notFound();
  const spaceList = q.space && q.space !== 'all' ? [q.space] : mySpaces;
  const base = await requireMenu(u, 'library', 'view'); // V13 메뉴 권한
  const sql = db();
  // 폴더 권한: 볼 수 있는 폴더만 (올린 사람 본인 파일은 항상 보임)
  const [perms, allFolders] = await Promise.all([folderPerms(u),
    sql<{ folder: string; n: number }[]>`select folder, sum(n)::int n from (
        select folder, 1 as n from library_files where tenant = ${tenantOf(u)} and deleted_at is null and upload_status = 'ready' and scope = 'company'
        union all select path, 0 from library_folders where tenant = ${tenantOf(u)}) x group by folder order by folder`]);
  const sc = await secCtx(u);
  const hrOk = hrFileSql(sql, u, await canSeeHrFiles(u));
  // 등급: 볼 수 있는 등급 목록 + 폴더 등급이 허용되는 폴더 (본인이 올린 파일은 항상)
  const secs = (['public', 'internal', 'confidential'] as Security[]).filter((s) => secAllowed(sc, s));
  const secFolders = allFolders.map((f) => f.folder).filter((f) => secAllowed(sc, folderSec(sc, f)));
  const units = await accessibleUnitIds(u, sql);
  const ts = await teamScope(u, sql); // 로컬 10/19: 격리 팀 구성원은 같은 팀 사람이 올린 자료·볼 수 있는 업무의 첨부만
  // V38 4: 업무 첨부에서 온 파일은 그 업무를 볼 수 있는 사람에게만(올린 사람 본인은 항상)
  const secCond = sql`f.space = any(${spaceList}::text[]) and (f.created_by = ${u.id} or (f.security = any(${secs}::text[]) and f.folder = any(${secFolders}::text[])
    and ${ts.isolated ? sql`(f.created_by = any(${ts.mates}::uuid[]) or f.task_id is not null)` : sql`true`}
    and (f.task_id is null or exists (select 1 from tasks t where t.id = f.task_id and t.deleted_at is null and ${taskVisibleSql(sql, u, units)})))) and ${hrOk}`;
  const counts = new Map((await sql<{ folder: string; n: number }[]>`select folder, count(*)::int n from library_files f where f.tenant = ${tenantOf(u)} and f.deleted_at is null
    and f.upload_status = 'ready' and f.scope = 'company' and ${secCond} group by folder`).map((r) => [r.folder, r.n]));
  // 빈 폴더(V14 18번)는 폴더 권한·등급만 맞으면 보이고, 파일이 있는 폴더는 볼 수 있는 파일이 있을 때만(기밀 파일만 있는 폴더의 존재를 숨김)
  const visible = allFolders.filter((f) => folderLevelOf(u.role, base, perms, f.folder) !== 'none' && (counts.has(f.folder) || (f.n === 0 && secAllowed(sc, folderSec(sc, f.folder)))))
    .map((f) => ({ folder: f.folder, n: counts.get(f.folder) ?? 0, security: folderSec(sc, f.folder), level: folderLevelOf(u.role, base, perms, f.folder) }));
  const visibleNames = visible.map((f) => f.folder);
  // 292차: 회사 전체 = 지금 규칙 · 우리 팀 = 볼 수 있는 팀(폴더 권한 대신 팀 구성원 여부) + 등급 · 내 파일 = 내가 올린 것만
  const teams = await visibleTeamIds(u, sql);
  const companyOk = sql`(f.scope = 'company' and (f.folder = any(${visibleNames}::text[]) or f.created_by = ${u.id}) and ${secCond})`;
  // #1129: 회사 전체 공유(회사 설정 또는 이 파일만)면 같은 회사 격리 아닌 팀의 '우리 팀' 자료도 봄 — 등급(기밀)·격리 팀 구성원은 그대로
  const shareTeam = sql`(coalesce(f.share, (select tn.share_mode from tenants tn where tn.id = ${tenantOf(u)})) = 'company' and not ${isolatedSql(sql, u)}
    and exists (select 1 from teams st where st.id = f.team_id and st.tenant = ${tenantOf(u)} and not st.isolated and not st.archived))`;
  // #222(데스크톱 12/05): 부서·팀 자료도 폴더 등급(그 폴더와 모든 상위 폴더 설정)을 따름 — 상세·내려받기(canSeeSec = effSec)와 같은 규칙.
  //   목록·개수·뿌리 숫자·전체 검색·AI 검색이 모두 이 조건을 거침 · 올린 사람 본인은 그대로 봄 · 폴더 등급 값은 바꾸지 않음
  const blockedFolders = sc.folders.filter((x) => x.folder && !secAllowed(sc, x.security)).map((x) => x.folder);
  const folderSecOk = blockedFolders.length ? sql`not exists (select 1 from unnest(${blockedFolders}::text[]) bf(p) where f.folder = bf.p or left(f.folder, length(bf.p) + 1) = bf.p || '/')` : sql`true`;
  // #244 C 8번: 위 단위가 '아래 부서·팀도 이 자료 보기'를 켰으면 아래 구성원도 봄 — 보기만, 기밀(파일·폴더 등급) 빠짐, 격리 팀원은 빈 목록
  const downTeams = await downViewTeamIds(u, sql);
  const confFolders = sc.folders.filter((x) => x.folder && x.security === 'confidential').map((x) => x.folder);
  const notConf = sql`f.security <> 'confidential' ${confFolders.length ? sql`and not exists (select 1 from unnest(${confFolders}::text[]) cf(p) where f.folder = cf.p or left(f.folder, length(cf.p) + 1) = cf.p || '/')` : sql``}`;
  const downOk = downTeams.length ? sql`or (f.team_id = any(${downTeams}::uuid[]) and ${notConf})` : sql``;
  // #244 급한 확인: 부서·팀 자료로 옮겨진 업무 첨부도 '그 업무를 볼 수 있는 사람만'(회사 공통 secCond 와 같은 규칙)
  const taskOk = sql`(f.task_id is null or exists (select 1 from tasks t where t.id = f.task_id and t.deleted_at is null and ${taskVisibleSql(sql, u, units)}))`;
  const teamOk = sql`(f.scope = 'team' and f.space = any(${spaceList}::text[]) and (f.created_by = ${u.id} or (f.security = any(${secs}::text[]) and ${folderSecOk} and ${taskOk} and (f.team_id = any(${teams}::uuid[]) or ${shareTeam} ${downOk}))) and ${hrOk})`;
  const mineOk = sql`(f.scope = 'mine' and f.created_by = ${u.id})`;
  const allOk = sql`(${companyOk} or ${teamOk} or ${mineOk})`;
  const live = sql`f.tenant = ${tenantOf(u)} and f.deleted_at is null and f.upload_status = 'ready'`;
  let scope = ['company', 'team', 'mine'].includes(q.scope ?? '') ? (q.scope as Scope) : null;
  let teamId = scope === 'team' && q.teamId && UUID.test(q.teamId) ? q.teamId : null;
  // #179: 자료실 화면이 범위 없이 열면 — ?file= 로 온 자료가 있는 뿌리(볼 수 있을 때만), 아니면 회사 공통
  const workSpace = !q.space || q.space === 'work' || q.space === 'all'; // 부서·팀·내 파일 뿌리는 업무 공간 자료에만(영업·마케팅 공간은 회사 공통 하나)
  if (q.roots && !workSpace && scope !== 'company') { scope = 'company'; teamId = null; }
  if (q.roots && !scope) {
    const [hf] = q.hiFile && UUID.test(q.hiFile) && workSpace ? await sql<{ scope: Scope; team_id: string | null }[]>`select f.scope, f.team_id from library_files f where f.id = ${q.hiFile} and ${live} and ${allOk}` : [];
    // #244 B 4번: 짚어 온 자료가 없으면 내 부서(주 소속 — 조직도에서 가장 위 단위)부터, 대표·관리자는 맨 위 부서(본사 먼저), 부서가 없으면 회사 전체
    // [전체] 공간은 공간 자료가 모이는 회사 전체부터
    const home = hf ? null : (!q.space || q.space === 'work') ? (isAdmin(u)
      ? (await sql<{ id: string }[]>`select id from teams where tenant = ${tenantOf(u)} and parent_id is null and not archived order by (kind = 'hq') desc, name limit 1`)[0]?.id
      : (await myTeams(u, sql))[0]?.id) ?? null : null;
    scope = hf?.scope ?? (home ? 'team' : 'company'); teamId = hf?.scope === 'team' ? hf.team_id : home;
  }
  // #179: 볼 수 없는 부서·팀 뿌리는 주소로 직접 불러도 없는 것으로(다른 팀·격리 팀·다른 회사) — 내 팀·아래 단위이거나, 회사 공개 방식으로 보이는 자료가 한 건이라도 있어야
  if (scope === 'team' && teamId && !teams.includes(teamId) && !downTeams.includes(teamId)
    && !(await sql`select 1 from library_files f where ${live} and f.team_id = ${teamId} and ${teamOk} limit 1`).length) throw notFound('자료가 없습니다');
  // #244 B 5번: '아래 부서 자료 함께 보기' — 이 단위 아래(자식·손자…) 가운데 내가 볼 수 있는 단위(visibleTeamIds)만 더함. 옆 부서·아래→위 보기 단위는 섞지 않음
  const subIds = teamId && q.withSub ? (await sql<{ id: string }[]>`with recursive d as (select id from teams where parent_id = ${teamId} and tenant = ${tenantOf(u)}
      union select c.id from teams c join d on c.parent_id = d.id) select id from d`).map((r) => r.id).filter((id) => teams.includes(id)) : [];
  const teamPick = teamId ? (subIds.length ? sql`and f.team_id = any(${[teamId, ...subIds]}::uuid[])` : sql`and f.team_id = ${teamId}`) : sql``;
  const scopeOk = scope === 'company' ? companyOk : scope === 'team' ? sql`(${teamOk} ${teamPick})` : scope === 'mine' ? mineOk : allOk;
  const terms = (q.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  const like = (t: string) => `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  // 12/01 '500개 넘어도': 목록 화면은 지금 폴더(하위 포함이면 그 아래까지)만 서버에서 고름 — 검색·'정리 필요' 보기는 폴더를 거르지 않음(전과 같음)
  const L = q.list;
  const dirCond = L && L.dir !== null && !terms.length && !q.review ? (() => {
    const d = cleanFolder(L.dir);
    const inDir = L.f.sub ? (d ? sql`(f.folder = ${d} or f.folder like ${d + '/%'})` : sql`true`) : sql`f.folder = ${d}`;
    return L.extra.length ? sql`and (${inDir} or f.id = any(${L.extra}::uuid[]))` : sql`and ${inDir}`; // 방금 올린 파일은 AI 가 다른 폴더로 정리해도 이 화면에 남김
  })() : sql``;
  const where = sql`f.tenant = ${tenantOf(u)} and f.deleted_at is null and f.upload_status = 'ready'
      and ${q.searchAll && terms.length ? allOk : scopeOk}
      ${q.review ? sql`and f.needs_review` : sql``}
      ${q.folder !== undefined && q.folder !== null && q.folder !== '*' ? sql`and (f.folder = ${cleanFolder(q.folder)} or f.folder like ${cleanFolder(q.folder) + '/%'})` : sql``}
      ${dirCond}
      ${terms.length ? sql`and ${terms.map((t) => sql`(f.title ilike ${like(t)} or f.file_name ilike ${like(t)} or f.folder ilike ${like(t)} or array_to_string(f.tags, ' ') ilike ${like(t)}
          or coalesce(f.description, '') ilike ${like(t)} or coalesce(f.text_content, '') ilike ${like(t)})`).reduce((a, b) => sql`${a} and ${b}`)}` : sql``}`;
  const snippet = terms.length ? sql`(case when strpos(lower(f.text_content), lower(${terms[0]})) > 0 then substring(f.text_content from greatest(1, strpos(lower(f.text_content), lower(${terms[0]})) - 60) for 200) end)` : sql`null`; // #249: 본문에 없으면 빈 칸(첫 200자를 보이지 않음)
  // #249(데스크톱 12/08 15:20 '검색하면 관련 없는 게 앞에'): 관련도 = 낱말마다 가장 앞선 칸(제목·파일명 5 > 태그 4 > 폴더 3 > 설명 2 > 본문 1).
  //   순서 = 본문 밖(제목·태그·폴더·설명)에 하나라도 있음 → 모든 낱말 중 가장 약한 칸 → 칸 합 → 최근 수정 · 줄마다 '어디서 찾았는지'(match_in)
  const fieldHit = {
    title: (t: string) => sql`(f.title ilike ${like(t)} or f.file_name ilike ${like(t)})`, tag: (t: string) => sql`array_to_string(f.tags, ' ') ilike ${like(t)}`,
    folder: (t: string) => sql`f.folder ilike ${like(t)}`, desc: (t: string) => sql`coalesce(f.description, '') ilike ${like(t)}`, body: (t: string) => sql`coalesce(f.text_content, '') ilike ${like(t)}`,
  };
  const anyTerm = (k: keyof typeof fieldHit) => terms.map((t) => fieldHit[k](t)).reduce((a, b) => sql`${a} or ${b}`);
  const levelOf = (t: string) => sql`(case when ${fieldHit.title(t)} then 5 when ${fieldHit.tag(t)} then 4 when ${fieldHit.folder(t)} then 3 when ${fieldHit.desc(t)} then 2 else 1 end)`;
  const relCols = terms.length ? sql`, least(${terms.map(levelOf).reduce((a, b) => sql`${a}, ${b}`)}) as rel_min, (${terms.map(levelOf).reduce((a, b) => sql`${a} + ${b}`)}) as rel_sum,
      (${anyTerm('title')} or ${anyTerm('tag')} or ${anyTerm('folder')} or ${anyTerm('desc')}) as rel_meta,
      array_remove(array[case when ${anyTerm('title')} then 'title' end, case when ${anyTerm('tag')} then 'tag' end, case when ${anyTerm('folder')} then 'folder' end,
        case when ${anyTerm('desc')} then 'desc' end, case when ${anyTerm('body')} then 'body' end], null) as match_in` : sql``;
  const relOrder = sql`rel_meta desc, rel_min desc, rel_sum desc, f.updated_at desc, f.id`;
  let rows: any[];
  let listInfo: { total: number; facets: LibFacets; capped: boolean } | null = null;
  let bodyOnly: number | undefined;
  if (L) {
    // 가벼운 칸만 폴더 전체를 받아 → 필터 칸 개수(facets) → 필터 → 정렬(화면과 같은 함수: 이름은 숫자 크기대로) → 이번 쪽 id 만 전체 칸으로 다시 받음
    const light = (await sql<{ id: string; title: string; file_name: string; mime_type: string; size_bytes: string; updated_at: Date; created_by: string; folder: string; created_by_name: string }[]>`
      select f.id, f.title, f.file_name, f.mime_type, f.size_bytes, f.updated_at, f.created_by, f.folder, u.name as created_by_name ${relCols}
      from library_files f left join users u on u.id = f.created_by where ${where} order by ${terms.length && L.rel ? relOrder : sql`f.updated_at desc`} limit ${LIST_SCAN_MAX}`)
      .map((r) => ({ ...r, size_bytes: Number(r.size_bytes), updated_at: new Date(r.updated_at).toISOString() }));
    // #249: 검색어가 있고 정렬을 '관련도'로 두면 서버가 고른 관련도 순서 그대로(열 머리를 누르면 그 정렬)
    const filtered = applyFilter(light, L.f);
    const hit = terms.length && L.rel ? filtered : sortFiles(filtered, L.s);
    if (terms.length && L.rel) bodyOnly = hit.filter((r: any) => !r.rel_meta).length;
    const ids = hit.slice(0, Math.min(Math.max(q.limit ?? 200, 1), 5000)).map((r) => r.id);
    const full = ids.length ? await sql`
      select ${sql.unsafe(COLS)}, u.name as created_by_name, tm.name as team_name, ${snippet} as snippet ${relCols}
      from library_files f left join users u on u.id = f.created_by left join teams tm on tm.id = f.team_id
      where f.tenant = ${tenantOf(u)} and f.id = any(${ids}::uuid[])` : [];
    const at = new Map(ids.map((id, i) => [id, i]));
    rows = [...full].sort((a: any, b: any) => at.get(a.id)! - at.get(b.id)!);
    listInfo = { total: hit.length, facets: facetsOf(light), capped: light.length >= LIST_SCAN_MAX };
  } else {
    rows = await sql`
    select ${sql.unsafe(COLS)}, u.name as created_by_name, tm.name as team_name, ${snippet} as snippet ${relCols}
    from library_files f left join users u on u.id = f.created_by left join teams tm on tm.id = f.team_id
    where ${where}
    order by ${terms.length ? relOrder : sql`f.updated_at desc`}
    limit ${Math.min(q.limit ?? 200, 500)}`;
  }
  const [{ review }] = await sql<{ review: number }[]>`select count(*)::int review from library_files f where f.tenant = ${tenantOf(u)} and f.deleted_at is null
    and f.upload_status = 'ready' and f.needs_review and ${scopeOk}`;
  // 292차: 우리 팀·내 파일 탭의 폴더 = 그 범위 파일의 폴더 + 그 범위 빈 폴더(library_scope_folders) — 회사 폴더 목록과 섞지 않음
  const scopeFolders = scope === 'team' || scope === 'mine' ? (await sql<{ folder: string; n: number }[]>`select folder, sum(n)::int n from (
        select f.folder, 1 as n from library_files f where f.tenant = ${tenantOf(u)} and f.deleted_at is null and f.upload_status = 'ready' and ${scope === 'team' ? sql`(${teamOk} ${teamPick})` : mineOk}
        union all select path, 0 from library_scope_folders sf where sf.tenant = ${tenantOf(u)} and sf.scope = ${scope}
          and ${scope === 'mine' ? sql`sf.owner_id = ${u.id}` : teamId ? sql`sf.team_id = ${teamId}` : sql`sf.team_id = any(${teams}::uuid[])`}) x where folder <> '' group by folder order by folder`)
      .filter((f) => scope !== 'team' || f.n > 0 || secAllowed(sc, folderSec(sc, f.folder))) // #222: 부서·팀의 볼 수 없는 등급 빈 폴더는 회사 공통처럼 숨김(내 자료가 있으면 보임, 내 파일은 그대로)
      .map((f) => ({ folder: f.folder, n: f.n, security: folderSec(sc, f.folder), level: base })) : null;
  const scopeLevel = (r: any) => (r.scope === 'company' ? (r.created_by === u.id && folderLevelOf(u.role, base, perms, r.folder) === 'none' ? 'view' : folderLevelOf(u.role, base, perms, r.folder)) : r.created_by === u.id || isAdmin(u) ? base : 'view');
  const mine = await myTeams(u, sql);
  // #179 뿌리 목록: 회사 공통 → 부서·팀(조직도처럼 위 단위 아래로 들여쓰기) → 내 파일. 부서·팀 = 지금 규칙으로 볼 수 있는 것만 —
  //   내 팀과 그 아래 단위(대표·관리자는 전부) + 회사 공개 방식(#1129)으로 보이는 자료가 있는 팀. 보관한 팀은 볼 자료가 남아 있을 때만. 숫자 = 그 뿌리에서 내가 볼 수 있는 자료 수
  let roots: LibRoot[] | undefined;
  if (q.roots) {
    const canWrite = RANK[base] >= RANK.edit;
    const cnt = await sql<{ scope: Scope; team_id: string | null; n: number }[]>`select f.scope, f.team_id, count(*)::int n from library_files f where ${live} and ${allOk} group by f.scope, f.team_id`;
    const nOf = (sc0: Scope) => cnt.filter((c) => c.scope === sc0).reduce((a, c) => a + c.n, 0);
    // #244 A 1번: 전 직원이 보는 뿌리는 부서 목록 맨 아래(내 파일 바로 위)로, 이름 '회사 전체'·'전 직원이 봄'
    const companyRoot: LibRoot = { key: 'company', kind: 'company', name: COMPANY_ROOT_NAME, parentKey: null, depth: 0, path: COMPANY_ROOT_NAME, n: nOf('company'), write: canWrite && !(workSpace && !isAdmin(u) && (await hqUnitId(tenantOf(u), sql))),
      who: '전 직원(폴더 권한·보안 등급대로, 업무 첨부는 그 업무를 볼 수 있는 사람만)', tag: '전 직원이 봄' };
    roots = [];
    if (workSpace) {
      const all = await sql<{ id: string; name: string; kind: string; parent_id: string | null; archived: boolean; isolated: boolean; library_down_view: boolean }[]>`select id, name, kind, parent_id, archived, isolated, library_down_view from teams where tenant = ${tenantOf(u)}`;
      const [tn] = await sql<{ share_mode: string }[]>`select share_mode from tenants where id = ${tenantOf(u)}`;
      const byId = new Map(all.map((t) => [t.id, t]));
      const teamN = new Map(cnt.filter((c) => c.scope === 'team' && c.team_id).map((c) => [c.team_id as string, c.n]));
      const seen = new Set([...teams, ...downTeams, ...teamN.keys()].filter((id) => byId.has(id) && (!byId.get(id)!.archived || teamN.has(id))));
      const upOf = (id: string) => { let p = byId.get(id)?.parent_id ?? null; for (let i = 0; p && i < 12; i++) { if (seen.has(p)) return p; p = byId.get(p)?.parent_id ?? null; } return null; };
      const kids = new Map<string | null, string[]>();
      for (const id of seen) { const p = upOf(id); kids.set(p, [...(kids.get(p) ?? []), id]); }
      const mineIds = new Set(mine.map((t) => t.id));
      const walk = (p: string | null, depth: number, path: string) => {
        for (const id of (kids.get(p) ?? []).sort((a, b) => byId.get(a)!.name.localeCompare(byId.get(b)!.name, 'ko'))) {
          const t = byId.get(id)!; const full = path ? `${path} › ${t.name}` : t.name;
          const shared = tn?.share_mode === 'company' && !t.isolated && !t.archived;
          // #244 A 2번: 보는 사람 = 이 단위 구성원 + 위 단위(이름) 구성원 + 대표·관리자 (+ 켜면 아래 부서·팀 보기만 · 공개 방식이 회사 전체면 모두)
          const ups: string[] = []; for (let q0 = t.parent_id, i = 0; q0 && i < 12; i++) { const pt = byId.get(q0); if (!pt) break; ups.unshift(pt.name); q0 = pt.parent_id; }
          const who = shared ? '전 직원(공개 방식이 회사 전체 공유 — 기밀 등급 제외)'
            : [`${t.name} 구성원`, ups.length ? `위 부서(${ups.join(' › ')}) 구성원` : '', '대표·관리자', t.library_down_view && !t.isolated ? '아래 부서·팀(보기만, 기밀 제외)' : ''].filter(Boolean).join(', ');
          roots!.push({ key: `team:${id}`, kind: 'team', id, name: t.name, unit: t.kind, parentKey: p ? `team:${p}` : null, depth, path: full, n: teamN.get(id) ?? 0,
            write: canWrite && !t.archived && (mineIds.has(id) || isAdmin(u)), // 올리기 = 그 팀 구성원·대표·관리자(teamFor 와 같은 규칙)
            shared, who, tag: t.name, downView: t.library_down_view, ...(downTeams.includes(id) ? { viewOnly: true } : {}) });
          if (depth < 12) walk(id, depth + 1, full);
        }
      };
      walk(null, 0, '');
      roots.push(companyRoot);
      roots.push({ key: 'mine', kind: 'mine', name: '내 파일', parentKey: null, depth: 0, path: '내 파일', n: nOf('mine'), write: canWrite, who: '나만(대표·관리자도 못 봄)', tag: '나만' });
    } else roots.push(companyRoot);
  }
  // #197 '기밀 후보'(회사 공통 전체 → 본사로 옮긴 자료, 등급은 그대로) — 정할 수 있는 대표·관리자·기밀 편집 권한자에게만 표시, 부서·팀 뿌리의 폴더별 수
  const canMark = isAdmin(u) || sc.confEdit;
  const candOf = (r: any) => canMark && !!r.conf_cand && r.scope === 'team' && r.security !== 'confidential';
  const cand = canMark && scope === 'team' && teamId ? await sql<{ folder: string; n: number }[]>`select f.folder, count(*)::int n from library_files f
      where f.tenant = ${tenantOf(u)} and f.deleted_at is null and f.scope = 'team' and f.team_id = ${teamId} and f.conf_candidate is not null and f.security <> 'confidential' group by f.folder` : [];
  return { secLevels: secs, confEdit: sc.confEdit, files: rows.map((r: any) => ({ ...r, conf_cand: candOf(r), effective_security: effSec(sc, r), level: scopeLevel(r) })), ...(listInfo ?? {}), ...(bodyOnly !== undefined ? { bodyOnly } : {}),
    ...(cand.length ? { cand: { total: cand.reduce((a, c) => a + c.n, 0), folders: cand } } : {}),
    ...(roots ? { roots, root: scope === 'team' ? (teamId ? `team:${teamId}` : null) : scope } : {}),
    folders: scopeFolders ?? visible, scope: scope ?? 'all', myTeams: mine, review, level: base, manage: !u.isDemo && RANK[base] >= RANK.edit && (await canManageLibrary(u)), spaces: mySpaces, spaceCounts: Object.fromEntries((await sql<{ space: string; n: number }[]>`select space, count(*)::int n from library_files f
      where f.tenant = ${tenantOf(u)} and f.deleted_at is null and f.upload_status = 'ready' and f.space = any(${mySpaces}::text[]) group by space`).map((r) => [r.space, r.n])), aiOrganize: (await import('./ai/provider')).aiEnabled() };
}

export async function createLibraryFile(u: SessionUser, i: z.infer<typeof libraryInput>) {
  denyDemo(u);
  // 매출 근거: 매출 입력 권한이 있으면 "매출 근거" 폴더에 올릴 수 있다(자료실 폴더 권한과 별개)
  const revenue = i.purpose === 'revenue' && RANK[await menuLevel(u, 'revenue')] >= RANK.edit;
  const folder = revenue ? '매출 근거' : cleanFolder(i.folder);
  const space = i.space ?? 'work';
  // 292차: 우리 팀·내 파일은 업무 공간 자료실에 사람이 직접 올리는 파일만(매출 근거·AI 첨부는 회사 전체 그대로) — 폴더 권한 대신 팀 구성원 여부
  let scope: Scope = !revenue && i.purpose !== 'ai_attach' && i.scope && i.scope !== 'company' ? i.scope : 'company';
  if (scope !== 'company' && space !== 'work') throw badRequest('우리 팀·내 파일은 업무 공간 자료실에서만 쓸 수 있습니다');
  // #251 C: 본사 단위가 있는 회사 — 업무 공간 '회사 전체'에 새로 올리기는 대표·관리자만, 올릴 곳을 안 정한 파일은 본사로(매출 근거·AI 첨부는 그대로)
  let hqHome: string | null = null;
  if (scope === 'company' && space === 'work' && !revenue && i.purpose !== 'ai_attach') {
    if (i.scope === 'company' && await companyRootLocked(u, space)) throw forbidden('회사 전체에는 대표·관리자만 올릴 수 있습니다 — 본사나 내 부서·팀에 올려 주세요');
    if (!i.scope && (hqHome = await hqUnitId(tenantOf(u)))) scope = 'team';
  }
  const teamId = scope === 'team' ? hqHome ?? await teamFor(u, i.teamId) : null;
  if (!revenue) { await requireMenu(u, 'library', 'edit'); if (scope === 'company') await requireFolder(u, folder, 'edit'); }
  if (space !== 'work' && !(await librarySpaces(u)).includes(space)) throw notFound();
  const mime = i.mimeType || 'application/octet-stream';
  await assertFileSize(tenantOf(u), i.size); // #1128: 회사 설정(기본 2GB, 영상 포함 같은 값)
  if (BLOCKED_EXT.test(i.fileName)) throw badRequest('실행 파일은 올릴 수 없습니다');
  await (await import('./plans')).assertStorage(u, i.size); // V10 회사 저장공간 한도
  const sql = db();
  if (i.contentHash && !i.allowDuplicate) { // V13 3번: 같은 파일이 이미 있으면 알려 준다(볼 수 있는 것만)
    const dups = await sql<{ id: string; title: string; folder: string; created_by: string }[]>`select id, title, folder, created_by, security from library_files
      where tenant = ${tenantOf(u)} and content_hash = ${i.contentHash} and deleted_at is null and upload_status = 'ready' and (scope = 'company' or created_by = ${u.id}) limit 5`; // 292차: 남의 팀·내 파일은 있다고도 안 알림
    const base = await menuLevel(u, 'library'); const perms = await folderPerms(u);
    const sc = await secCtx(u);
    const d = dups.find((x: any) => x.created_by === u.id || (folderLevelOf(u.role, base, perms, x.folder) !== 'none' && canSeeSec(sc, u, x)));
    if (d) throw new HttpError(409, 'duplicate', `이미 있는 파일입니다: ${d.folder ? d.folder + ' / ' : ''}${d.title}`, { duplicate: d });
  }
  // V14 15번: 매출 근거는 기밀(확정), 그 외는 내부(대표 지시: 확인 전 기본값) — 이름이 기밀 후보면 "기밀 제안"으로 표시해 확인을 받는다
  const ruled = revenue ? 'confidential' : ruleSecurity(`${i.fileName} ${i.title ?? ''} ${(i.tags ?? []).join(' ')}`, await confWords(tenantOf(u)));
  const [f] = await sql<{ id: string }[]>`insert into library_files (tenant, scope, team_id, space, folder, title, file_name, mime_type, size_bytes, tags, description, created_by, content_hash, source, security, security_suggested, security_confirmed)
    values (${tenantOf(u)}, ${scope}, ${teamId}, ${space}, ${folder}, ${i.title || i.fileName.replace(/\.[^.]+$/, '')}, ${i.fileName}, ${mime}, ${i.size}, ${i.tags ?? []}, ${i.description ?? null}, ${u.id},
      ${i.contentHash ?? null}, ${revenue ? 'revenue' : i.purpose === 'ai_attach' ? 'ai_attach' : 'upload'}, ${revenue ? 'confidential' : 'internal'}, ${ruled}, ${revenue}) returning id`;
  const safe = i.fileName.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-120);
  const key = `lib/${tenantOf(u)}/${f.id}/${safe}`;
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return { id: f.id, upload: await uploadTargetFor(key, mime, i.size) };
}

/** 서버가 만든 파일(AI 보고서 등)을 자료실에 바로 저장 */
export async function saveGeneratedFile(u: SessionUser, p: { fileName: string; mime: string; data: Buffer; title: string; folder: string; tags?: string[]; description?: string; source?: string; security?: Security; space?: 'work' | 'sales' | 'marketing'; extRef?: string; meta?: unknown }) {
  await (await import('./plans')).assertStorage(u, p.data.length);
  const sql = db();
  const hq = (p.space ?? 'work') === 'work' && !spaceForFolder(cleanFolder(p.folder)) ? await hqUnitId(tenantOf(u), sql) : null; // #251: 업무 공간에 서버가 만든 파일도 본사로(본사 단위가 없으면 회사 전체)
  const [f] = await sql<{ id: string }[]>`insert into library_files (tenant, space, ext_ref, meta, folder, title, file_name, mime_type, size_bytes, tags, description, source, created_by, upload_status, security, security_confirmed, scope, team_id)
    values (${tenantOf(u)}, ${p.space ?? 'work'}, ${p.extRef ?? null}, ${p.meta ? sql.json(p.meta as never) : null}, ${cleanFolder(p.folder)}, ${p.title}, ${p.fileName}, ${p.mime}, ${p.data.length}, ${p.tags ?? []}, ${p.description ?? null}, ${p.source ?? 'ai'}, ${u.id}, 'pending',
      ${p.security ?? 'internal'}, ${p.security === 'confidential'}, ${hq ? 'team' : 'company'}, ${hq}) returning id`;
  const key = `lib/${tenantOf(u)}/${f.id}/${p.fileName.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-120)}`;
  await putObject(key, p.data, p.mime);
  const tx = await extractTextResult(p.data, p.fileName, p.mime); // V19 견적서 PDF 도 본문 검색
  await sql`update library_files set storage_key = ${key}, upload_status = 'ready', text_content = ${tx.text}, text_error = ${tx.error}, text_tried_at = now() where id = ${f.id}`;
  return { id: f.id, storageKey: key };
}

/** #1129: 이 '우리 팀' 파일이 회사 전체 공유인지(회사 설정 또는 파일만) — 같은 회사 격리 아닌 팀, 보는 사람도 격리 팀이 아님 */
async function fileCompanyShared(u: SessionUser, f: { id: string; team_id: string | null }) {
  const sql = db();
  return (await sql`select 1 from library_files f where f.id = ${f.id}
    and coalesce(f.share, (select tn.share_mode from tenants tn where tn.id = ${tenantOf(u)})) = 'company' and not ${isolatedSql(sql, u)}
    and exists (select 1 from teams st where st.id = f.team_id and st.tenant = ${tenantOf(u)} and not st.isolated and not st.archived)`).length > 0;
}
/** purpose: open(보기·고치기) · download(내려받기) · ai(AI 가 읽음) — 기밀이면 누가·언제를 감사 기록에 남긴다 */
export async function loadLibraryFile(u: SessionUser, id: string, purpose: 'open' | 'download' | 'ai' | 'meta' = 'open') {
  if (purpose === 'ai') denyDemo(u); // 체험 계정: 보기·내려받기는 됨, AI 읽기는 막음
  if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound('자료가 없습니다');
  const [f] = await db()<any[]>`select * from library_files where id = ${id} and tenant = ${tenantOf(u)} and deleted_at is null`;
  if (!f) throw notFound('자료가 없습니다'); // 다른 회사 자료는 없는 것처럼
  const sc = await secCtx(u);
  f.effective_security = effSec(sc, f);
  if (f.created_by !== u.id && isHrFile(f) && !(await canSeeHrFiles(u))) throw notFound('자료가 없습니다'); // 대표 12/17: 인사 자료는 인사 권한자만(존재도 숨김)
  if ((f.source === 'doc' || f.source === 'task_attach') && f.task_id && !(await canSeeHrFiles(u)) && (await (await import('./attachments')).libFromHrAttach(tenantOf(u), f))) throw notFound('자료가 없습니다'); // 인사 첨부에서 만든 편집 문서·자료실 등록 사본도 인사 권한자만
  if (f.scope === 'mine' && f.created_by !== u.id) throw notFound('자료가 없습니다'); // 292차: 내 파일 = 올린 사람만(대표·관리자도 존재를 모름)
  if (f.scope === 'team' && f.created_by !== u.id) { // 292차: 팀 자료 = 그 팀·위 단위 구성원·대표·관리자 — 폴더 권한 대신 팀, 등급은 그대로
    // #244 C 8번: 위 단위가 '아래 부서·팀도 이 자료 보기'를 켰으면 아래 구성원도 봄 — 기밀(파일·폴더 등급)은 빠짐
    const down = !!f.team_id && f.effective_security !== 'confidential' && (await downViewTeamIds(u)).includes(f.team_id);
    const member = !!f.team_id && ((await visibleTeamIds(u)).includes(f.team_id) || (await fileCompanyShared(u, f)));
    // #251 B: 본사 등 부서·팀 자료실에 둔 업무 첨부 — 그 업무를 볼 수 있는 사람은 자리와 상관없이 열기·내려받기(보기만, 등급 검사는 아래 그대로). 자료실 목록에는 안 나옴
    const viaTask = !member && !down && !!f.task_id && (await (await import('./access')).loadTaskForUser(u, f.task_id).then(() => true, () => false));
    if (!f.team_id || (!member && !down && !viaTask)) throw notFound('자료가 없습니다');
    if (!member) f.view_only = true; // 아래 부서 보기만 — 고치기·지우기·정리는 viewOnlyGuard 에서 403
    await requireMenu(u, 'library', 'view');
    if (!canSeeSec(sc, u, f)) throw notFound('자료가 없습니다');
    if (f.task_id) { // #244 급한 확인: 부서·팀 자료로 옮긴 업무 첨부도 그 업무를 볼 수 있어야(회사 공통과 같은 규칙)
      const { loadTaskForUser } = await import('./access');
      await loadTaskForUser(u, f.task_id).catch(() => { throw notFound('자료가 없습니다'); });
    }
    if (f.effective_security === 'confidential' && purpose !== 'meta') await secAudit(u, f, purpose);
    return f;
  }
  if (f.created_by !== u.id && f.space !== 'work' && !(await librarySpaces(u)).includes(f.space)) throw notFound('자료가 없습니다'); // 공간 밖 자료는 존재도 숨김
  if (f.created_by !== u.id) { // 올린 사람 본인 (매출 근거처럼 다른 경로로 올린 파일 포함)은 항상
    const ts = await teamScope(u);
    if (ts.isolated && !ts.mates.includes(f.created_by) && !f.task_id) throw notFound('자료가 없습니다'); // 격리 팀: 본사 자료는 존재도 숨김
    await requireMenu(u, 'library', 'view');
    await requireFolder(u, f.folder, 'view'); // 폴더 권한 — 서명 주소 발급·AI 읽기 전에
    if (!canSeeSec(sc, u, f)) throw notFound('자료가 없습니다'); // V14 15번: 등급 밖이면 존재도 숨김
    if (f.task_id) { // V38 4: 업무 첨부에서 온 파일 = 그 업무를 볼 수 있어야
      const { loadTaskForUser } = await import('./access');
      await loadTaskForUser(u, f.task_id).catch(() => { throw notFound('자료가 없습니다'); });
    }
  }
  if (f.effective_security === 'confidential' && purpose !== 'meta') await secAudit(u, f, purpose);
  return f;
}
const canEdit = (u: SessionUser, f: { created_by?: string | null }) => f.created_by === u.id || isAdmin(u);
/** #244 C 8번: 아래 부서가 '보기만' 하는 위 부서 자료 — 고치기·지우기·옮기기·AI 정리는 막음 */
const viewOnlyGuard = (f: { view_only?: boolean }) => { if (f.view_only) throw forbidden('위 부서 자료는 보기만 할 수 있습니다'); };
/**
 * #221(대표 12/05 '직원도 올릴 수는 있어야 함, 지우거나 만들고 옮기는 건 관리자급 이상 — 그 권한은 별도로'):
 * 자료 정리 = 폴더 만들기·이름 바꾸기·지우기 · 파일 옮기기 · 새 문서 · 자료 정보(제목·태그·설명) 고치기 · AI 정리 확인·되돌리기. '올리기'만 가진 사람은 403
 */
export const canManageLibrary = (u: SessionUser) => canUse(u, 'library_manage');
export async function requireLibraryManage(u: SessionUser) { await requireUse(u, 'library_manage'); }
/** 이 자료를 정리할 수 있는지: 자료 정리 권한 + (올린 사람·대표·관리자 · 회사 공통(폴더 권한은 부른 곳에서) · 그 부서·팀 구성원) */
async function assertManageFile(u: SessionUser, f: { created_by?: string | null; scope?: string | null; team_id?: string | null }) {
  if (f.scope === 'mine' && f.created_by === u.id) return; // 내 파일(나만 보는 곳)은 자기 정리 — 회사·팀 자료만 '자료 정리' 권한
  await requireLibraryManage(u);
  if (canEdit(u, f) || (f.scope ?? 'company') === 'company') return;
  if (f.scope === 'team' && f.team_id && (await myTeams(u)).some((t) => t.id === f.team_id)) return;
  throw forbidden('이 부서·팀 구성원이나 관리자만 정리할 수 있습니다');
}

export async function completeLibraryFile(u: SessionUser, id: string, uploadId?: string, frames?: string[], inProgramFolder?: boolean) {
  const f = await loadLibraryFile(u, id);
  if (f.created_by !== u.id) throw forbidden();
  if (f.upload_status === 'ready') return { ok: true, id };
  if (uploadId) await completeMultipart(f.storage_key, uploadId).catch((e) => { throw badRequest(`조각 합치기 실패: ${(e as Error).message}`); }); // #109 영상 조각 업로드
  const size = await objectSize(f.storage_key);
  if (size === null) throw badRequest('업로드된 파일을 찾을 수 없습니다. 다시 올려 주세요.');
  // #1128: 50MB 넘는 파일은 글을 뽑지 않음(보관·내려받기만) — 2GB 까지 올릴 수 있게 되어 서버가 통째로 읽지 않게
  const prog = programFile(f.file_name, !!inProgramFolder); // #289 프로그램·시스템 파일(로그 등) — 글 읽기·AI 정리 건너뜀
  const tx = prog ? { text: null, error: PROGRAM_NOTE } : size > CONTENT_READ_MAX ? { text: null, error: BIG_FILE_NOTE } : await getObject(f.storage_key).then((b) => extractTextResult(b, f.file_name, f.mime_type)).catch((e) => ({ text: null, error: `파일 읽기 실패: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) })); // V14 32: HWP·HWPX·PDF 본문도
  await db()`update library_files set upload_status = 'ready', size_bytes = ${size}, text_content = ${tx.text}, text_error = ${tx.error}, text_tried_at = now(), updated_at = now() where id = ${id}`;
  // V13 3번: 올리자마자 자동 정리(AI, 한도 소진·AI 꺼짐이면 파일명 규칙). 정리 실패는 올리기 성공에 영향 없음
  if (prog) await db()`update library_files set organize_status = 'skipped', organize_error = ${PROGRAM_NOTE} where id = ${id}`; // 전체 정리도 다시 고르지 않음
  const organized = prog || f.source === 'revenue' || f.source === 'ai_attach' ? null : await organizeLibraryFile(u, id, { keepFolder: !!f.folder, frames }).catch(async (e: any) => {
    await db()`update library_files set organize_status = 'failed', organize_error = ${String(e?.message ?? '정리 오류').slice(0, 200)} where id = ${id}`;
    return { by: 'rule' as const, error: String(e?.message ?? '정리 오류') };
  });
  // V14 32-보정: 올린 직후 "○○ → 폴더로 정리했어요" — 알림 센터에는 한 시간에 1건으로 묶음(건수·마지막 파일 갱신)
  if (organized && 'folder' in organized && !organized.error && f.source !== 'revenue') await organizedNotice(u, id, organized.folder).catch(() => {});
  // #235 ⓒ 마케팅 사진은 응답 뒤에 AI 사진 설명(시안 바탕·블로그 사진 고르기·원고 사진 설명에 씀) — 한도·AI 꺼짐이면 건너뜀(정기 실행이 다시)
  const Ph = await import('./mktPhotos');
  if (Ph.isMarketingPhoto(f)) (await import('./later')).runLater('mktVision', async () => {
    try { // 한도·크레딧·AI 서버 불안정은 오류 알림 없이 건너뜀(설명이 비어 있으면 정기 실행이 다시)
      await (await import('./mktAuto')).assertMktAi(f.tenant);
      return { id, vision: await Ph.describePhoto(f.tenant, id, u.id) };
    } catch (e: any) { return { id, skipped: String(e?.message ?? e).slice(0, 160) }; }
  });
  return { ok: true, id, hasText: !!tx.text, textError: tx.error, organized, ...(prog ? { skipped: PROGRAM_NOTE } : {}) };
}
const PROGRAM_NOTE = '프로그램·시스템 파일이라 AI 정리·글 읽기를 하지 않음';
async function organizedNotice(u: SessionUser, id: string, folder: string) {
  const sql = db();
  const [f] = await sql<{ title: string }[]>`select title from library_files where id = ${id}`;
  const hour = new Date().toISOString().slice(0, 13);
  const key = `library_organized:${u.id}:${hour}`;
  const { notify } = await import('./notifications');
  const made = await notify(sql, { userIds: [u.id], type: 'library_organized', title: `자료 정리: ${f.title} → ${folder || '최상위'}`, body: '올린 파일을 AI 가 정리했습니다. 폴더가 맞지 않으면 자료실에서 바꿔 주세요.',
    link: `/library?folder=${encodeURIComponent(folder)}&file=${id}`, entityType: 'library_file', entityId: id, dedupeKey: key });
  if (!made.length) { // 같은 시간대 두 번째부터는 건수만 올린다
    const [n] = await sql<{ body: string }[]>`select body from notifications where user_id = ${u.id} and dedupe_key = ${key}`;
    const cnt = (Number(/^(\d+)개/.exec(n?.body ?? '')?.[1]) || 1) + 1;
    await sql`update notifications set title = ${`자료 정리 ${cnt}개 — 마지막: ${f.title} → ${folder || '최상위'}`}, body = ${`${cnt}개를 올렸고 AI 가 폴더를 정했습니다. 맞지 않으면 자료실에서 바꿔 주세요.`},
      link = ${`/library?folder=${encodeURIComponent(folder)}&file=${id}`}, read_at = null, created_at = now() where user_id = ${u.id} and dedupe_key = ${key}`;
  }
}
/** V14 32: 기존 파일 일괄 재추출 — 본문이 없고 아직 시도 안 한 HWP·HWPX·PDF 를 정기 실행마다 15개씩 */
export async function textExtractJob(limit = 15) {
  const sql = db();
  const rows = await sql<{ id: string; file_name: string; mime_type: string; storage_key: string | null }[]>`select id, file_name, mime_type, storage_key from library_files
    where deleted_at is null and upload_status = 'ready' and text_content is null and text_tried_at is null and storage_key is not null and coalesce(size_bytes, 0) <= ${CONTENT_READ_MAX}
      and (lower(file_name) ~ '\\.(hwp|hwpx|pdf)$' or mime_type in ('application/pdf', 'application/x-hwp', 'application/haansofthwp', 'application/hwp+zip'))
    order by created_at desc limit ${limit}`;
  let got = 0;
  for (const r of rows) {
    const tx = await getObject(r.storage_key!).then((b) => extractTextResult(b, r.file_name, r.mime_type)).catch((e) => ({ text: null, error: `파일 읽기 실패: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) }));
    await sql`update library_files set text_content = ${tx.text}, text_error = ${tx.error}, text_tried_at = now() where id = ${r.id}`;
    if (tx.text) got++;
  }
  return { tried: rows.length, got };
}
/** 로컬 10/21 11:05: 한 파일 바로 다시 추출(올린 사람·관리자) — 결과와 실패 사유를 돌려준다 */
export async function retextLibraryFile(u: SessionUser, id: string) {
  const f = await loadLibraryFile(u, id, 'meta');
  if (f.created_by !== u.id && !isAdmin(u)) throw forbidden();
  if (!f.storage_key) throw badRequest('아직 올라가지 않은 파일입니다');
  if (Number(f.size_bytes ?? 0) > CONTENT_READ_MAX) throw badRequest(BIG_FILE_NOTE); // #1128
  const tx = await getObject(f.storage_key).then((b) => extractTextResult(b, f.file_name, f.mime_type)).catch((e) => ({ text: null, error: `파일 읽기 실패: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300) }));
  await db()`update library_files set text_content = ${tx.text}, text_error = ${tx.error}, text_tried_at = now() where id = ${id}`;
  return { id, hasText: !!tx.text, chars: tx.text?.length ?? 0, error: tx.error };
}
/** 관리자: 본문 없는 HWP·HWPX·PDF 를 다시 시도 대기열로(정기 실행마다 15개) */
export async function resetTextRetry(u: SessionUser, limit = 300) {
  if (!isAdmin(u)) throw forbidden();
  const r = await db()`update library_files set text_tried_at = null where id in (select id from library_files where tenant = ${tenantOf(u)} and deleted_at is null and upload_status = 'ready' and text_content is null and storage_key is not null
    and (lower(file_name) ~ '\\.(hwp|hwpx|pdf)$' or mime_type in ('application/pdf', 'application/x-hwp', 'application/haansofthwp', 'application/hwp+zip')) order by created_at desc limit ${limit})`;
  return { queued: r.count };
}

/** #288: AI 정리가 제목을 새로 짓는지(회사 설정, 기본 꺼짐 = 올린 파일 이름 그대로) */
export async function autoTitleOn(tenant: string) {
  const [r] = await db()<{ on: boolean }[]>`select library_auto_title as on from tenants where id = ${tenant}`;
  return !!r?.on;
}
export async function getAutoTitle(u: SessionUser) {
  return { on: await autoTitleOn(tenantOf(u)), canEdit: isAdmin(u) && !u.isDemo };
}
export const autoTitleInput = z.object({ on: z.boolean() });
export async function setAutoTitle(u: SessionUser, i: z.infer<typeof autoTitleInput>) {
  if (!isAdmin(u) || u.isDemo) throw forbidden('자동 제목 짓기는 대표·관리자만 바꿀 수 있습니다');
  const sql = db();
  await sql`update tenants set library_auto_title = ${i.on} where id = ${tenantOf(u)}`;
  const { audit } = await import('./log');
  await audit(sql, u.id, 'library.auto_title', 'tenant', tenantOf(u), { on: i.on }, null);
  return { on: i.on };
}
/** 확장자를 뺀 파일 이름 = 올릴 때 정해지는 제목 */
export const titleOfFileName = (name: string) => (name.replace(/\.[^.]+$/, '') || name).slice(0, 200);
export const resetTitlesInput = z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) });
/** #288 (나): 고른 자료의 제목을 파일 이름으로 되돌리기 — 고칠 수 있는 자료만(고치기와 같은 권한 검사), 이미 같은 것은 건너뜀 */
export async function resetTitles(u: SessionUser, i: z.infer<typeof resetTitlesInput>) {
  let reset = 0, same = 0, denied = 0;
  for (const id of [...new Set(i.ids)]) {
    try {
      const f = await loadLibraryFile(u, id);
      const t = titleOfFileName(f.file_name);
      if (f.title === t) { same++; continue; }
      await updateLibraryFile(u, id, { title: t });
      reset++;
    } catch { denied++; }
  }
  return { reset, same, denied };
}
export async function updateLibraryFile(u: SessionUser, id: string, i: z.infer<typeof libraryPatch>) {
  const f = await loadLibraryFile(u, id);
  viewOnlyGuard(f);
  await requireMenu(u, 'library', 'edit');
  // #221: 보안 등급만 바꾸는 것(기밀로 올리기 등)은 예전 규칙(올린 사람·관리자, 내리기는 기밀 편집 권한) — 그 밖의 고치기·옮기기·[정리 맞음]은 자료 정리 권한
  const secOnly = i.security !== undefined && Object.entries(i).every(([k, v]) => k === 'security' || v === undefined);
  if (secOnly) { if (!canEdit(u, f)) throw forbidden('올린 사람 또는 관리자만 고칠 수 있습니다'); }
  else await assertManageFile(u, f);
  if (f.created_by !== u.id && f.scope === 'company') await requireFolder(u, f.folder, 'edit');
  const folder = i.folder !== undefined ? cleanFolder(i.folder) : f.folder;
  if (folder !== f.folder) await requireHrPathEdit(u, f.folder ?? '', folder ?? ''); // 대표 12/17(Codex PR 리뷰): 파일 하나·여러 개 옮기기도 '인사' 폴더 안팎이면 인사 쓰기
  // 292차 [옮기기: 회사 전체 / 팀 / 내 파일] — 업무 첨부·업무 공간 밖 파일은 회사 전체 그대로, 내 파일로는 올린 사람만
  let scope: Scope = f.scope ?? 'company'; let teamId: string | null = f.team_id ?? null;
  if (i.scope && (i.scope !== scope || (i.scope === 'team' && i.teamId && i.teamId !== teamId))) {
    // #251: 업무 첨부도 부서·팀(본사 등)으로 옮길 수 있음 — 어디에 두든 그 업무를 볼 수 있는 사람만 봄(목록 taskOk·상세 loadTaskForUser). 내 파일로는 안 옮김
    if (i.scope === 'mine' && f.task_id) throw badRequest('업무 첨부 파일은 내 파일로 옮길 수 없습니다(그 업무를 볼 수 있는 사람이 봄)');
    if (i.scope === 'company' && f.scope !== 'company' && await companyRootLocked(u, i.space ?? f.space ?? 'work')) throw forbidden('회사 전체로는 대표·관리자만 옮길 수 있습니다');
    if (i.scope !== 'company' && (i.space ?? f.space ?? 'work') !== 'work') throw badRequest('우리 팀·내 파일은 업무 공간 자료만 옮길 수 있습니다');
    if (i.scope === 'mine' && f.created_by !== u.id) throw forbidden('내 파일로는 올린 사람만 옮길 수 있습니다');
    teamId = i.scope === 'team' ? await teamFor(u, i.teamId) : null;
    await (await import('./log')).audit(db(), u.id, 'library.scope_set', 'library_file', id, { from: scope, to: i.scope, teamId }, null);
    scope = i.scope;
  }
  if (scope === 'company' && (folder !== f.folder || f.scope !== 'company')) await requireFolder(u, folder, 'edit');
  // #615 ①: 공간 — 명시하면 그 공간(쓸 수 있는 사람만), 폴더를 '마케팅/…'·'영업/…' 아래로 옮기면 그 공간으로(그 공간을 못 쓰면 그대로)
  let space: string = f.space ?? 'work';
  if (i.space && i.space !== space) { if (i.space !== 'work' && !(await librarySpaces(u)).includes(i.space)) throw notFound('자료가 없습니다'); space = i.space; }
  else if (folder !== f.folder) { const auto = spaceForFolder(folder); if (auto && auto !== space && (await librarySpaces(u)).includes(auto)) space = auto; }
  const tags = i.tags ?? f.tags;
  const sql = db();
  let security: Security = f.security, confirmed: boolean = f.security_confirmed;
  if (i.security && i.security !== f.security) {
    const sc = await secCtx(u);
    if (SEC_RANK[i.security] < SEC_RANK[f.security as Security] && f.security === 'confidential' && !sc.confEdit) throw forbidden('기밀 등급을 내리려면 "기밀 자료" 편집 권한이 필요합니다');
    if (i.security === 'confidential' && !sc.confidential && f.created_by !== u.id) throw forbidden('기밀 열람 권한이 없어 기밀로 지정할 수 없습니다');
    security = i.security; confirmed = sc.confEdit;
    const { audit } = await import('./log');
    await audit(sql, u.id, 'library.security_set', 'library_file', id, { from: f.security, to: i.security }, null);
  } else if (i.security && (await secCtx(u)).confEdit) confirmed = true; // 같은 등급 저장 = 확인
  const secTouched = !!i.security && i.security !== f.security; // #197 등급을 바꾸면 '기밀 후보' 표시는 지움(그대로 두려면 [후보 아님])
  // #191: 회사 공통 → 부서·팀·내 파일로 옮기면 회사 폴더 등급(내부·기밀)을 파일 등급에 남김 — 팀·내 파일 목록은 파일 등급으로 거르므로(내리지 않음)
  if (f.scope === 'company' && scope !== 'company') security = maxSec(security, folderSec(await secCtx(u), f.folder));
  await sql`update library_files set title = ${i.title ?? f.title}, folder = ${folder}, space = ${space}, scope = ${scope}, team_id = ${teamId}, tags = ${tags}, description = ${i.description !== undefined ? i.description : f.description},
    needs_review = false, security = ${security}, security_confirmed = ${confirmed}, updated_at = now(),
    organize_preview = null${secTouched ? sql`, conf_candidate = null` : sql``} where id = ${id}`; // #166: [정리 맞음]·직접 옮김·이름 바꿈 = 사람이 확인 → 남은 AI 제안은 지움
  if (space === 'marketing' && f.space !== 'marketing') { // 마케팅 공간으로 들어온 사진은 응답 뒤에 AI 사진 설명(올릴 때와 같게) — 한도·AI 꺼짐이면 건너뜀
    const Ph = await import('./mktPhotos');
    if (Ph.isMarketingPhoto({ ...f, space })) (await import('./later')).runLater('mktVision', async () => {
      try { await (await import('./mktAuto')).assertMktAi(f.tenant); return { id, vision: await Ph.describePhoto(f.tenant, id, u.id) }; }
      catch (e: any) { return { id, skipped: String(e?.message ?? e).slice(0, 160) }; }
    });
  }
  // 자동 정리된 파일을 사람이 고치면 회사별 학습 예시로 남긴다 → 다음 정리에 반영
  if (f.organized_by && (folder !== f.folder || String(tags) !== String(f.tags)))
    await sql`insert into library_rules (tenant, file_name, mime_type, folder, tags, created_by) values (${tenantOf(u)}, ${f.file_name}, ${f.mime_type}, ${folder}, ${tags}, ${u.id})`;
  return { ok: true };
}
/** 대기열 ②(AI 기밀 도구): 이름·본문 규칙이 "기밀 후보"로 표시했지만 아직 기밀로 확정되지 않은 자료 — 기밀 편집 권한(기밀 관리자)만 본다 */
export async function listConfidentialSuggestions(u: SessionUser, limit = 50) {
  const sc = await secCtx(u);
  if (!sc.confEdit) throw forbidden('"기밀 자료" 편집 권한이 있어야 기밀 후보를 볼 수 있습니다');
  const base = await menuLevel(u, 'library'); const perms = await folderPerms(u);
  const rows = await db()<{ id: string; title: string; folder: string; file_name: string; security: Security; created_by: string; created_at: Date; tags: string[] }[]>`
    select id, title, folder, file_name, security, created_by, created_at, tags from library_files
    where tenant = ${tenantOf(u)} and deleted_at is null and upload_status = 'ready' and security_suggested = 'confidential'
      and (security <> 'confidential' or security_confirmed = false) order by created_at desc limit ${limit * 2}`;
  return rows.filter((f) => folderLevelOf(u.role, base, perms, f.folder) !== 'none' && canSeeSec(sc, u, f)).slice(0, limit)
    .map((f) => ({ id: f.id, title: f.title, folder: f.folder, fileName: f.file_name, security: f.security, tags: f.tags, createdAt: f.created_at }));
}
export async function deleteLibraryFile(u: SessionUser, id: string) {
  const f = await loadLibraryFile(u, id);
  viewOnlyGuard(f);
  // #221(대표 12/05): 지우기는 '삭제' 단계만 — '올리기'는 내가 올린 파일도 지우지 못함(예전: 올리기·수정이면 내 파일은 지움)
  const lv = await folderLevel(u, f.folder);
  const ownMine = f.scope === 'mine' && f.created_by === u.id && RANK[await menuLevel(u, 'library')] >= RANK.edit; // 내 파일(나만 보는 곳)은 자기 정리
  if (!(RANK[lv] >= RANK.delete) && !ownMine)
    throw forbidden(`자료실: 삭제 권한이 없습니다(올리기 권한으로는 지울 수 없음) — ${await (await import('./termsServer')).ownerWord(u)}에게 요청하세요`);
  await db()`update library_files set deleted_at = now(), deleted_by = ${u.id} where id = ${id}`;
  return { ok: true };
}
export async function libraryDownload(u: SessionUser, id: string, inline: boolean) {
  const f = await loadLibraryFile(u, id, 'download');
  if (f.upload_status !== 'ready') throw notFound();
  const inl = inline && /^(image\/(png|jpe?g|gif|webp)|video\/.+|application\/pdf)$/.test(f.mime_type);
  return downloadUrl(f.storage_key, f.file_name, inl, 120, inl ? f.mime_type : undefined);
}

/** 336차(대표 11/02 17:3x ① 자료실 고르기 창에서 고르기 전 내용 확인): 본문 앞부분 — 올릴 때 뽑아 둔 글자(한글·워드·엑셀·PDF·발표·txt)의 앞 1,500자.
 *  사진·영상·PDF 는 화면에 바로 띄우고, 창 안에 못 여는 문서는 이 글과 파일 정보로 확인한다. 권한은 자료 열기와 같음(기밀은 열람 기록) */
export async function libraryPreview(u: SessionUser, id: string) {
  const f = await loadLibraryFile(u, id, 'open');
  const text = f.text_content ? String(f.text_content).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
  const LIMIT = 1500;
  return { id: f.id, ready: f.upload_status === 'ready', text: text ? text.slice(0, LIMIT) : null, more: text.length > LIMIT, chars: text.length,
    text_error: text ? null : friendlyTextError(f.text_error ?? (f.text_tried_at ? '본문을 찾지 못함' : (f.upload_status === 'ready' ? '아직 글자를 뽑지 않음' : '아직 올리는 중'))) };
}
/** 추출기 예외 문장(InvalidPDFException 같은 것)은 사람 말로 */
function friendlyTextError(e: string) {
  return /추출 오류/.test(e) ? '본문 글자를 뽑지 못한 파일입니다(손상되었거나 지원하지 않는 형식) — 내려받아 확인해 주세요' : e;
}

/** 자료를 업무에 첨부 (같은 저장 파일을 가리킴 — 복사하지 않음) */
export async function attachLibraryToTask(u: SessionUser, fileId: string, taskId: string) {
  const f = await loadLibraryFile(u, fileId, 'meta');
  if (f.upload_status !== 'ready') throw badRequest('아직 올리는 중인 자료입니다');
  const { assertAttachTarget } = await import('./attachments');
  await assertAttachTarget(u, taskId, null);
  const sql = db();
  if (f.effective_security === 'confidential') await assertConfidentialAudience(taskId); // V14 15번
  if (isHrFile(f)) { // 대표 12/17: 인사 자료는 업무를 보는 모든 사람이 인사 권한이 있어야
    const [t] = await sql<any[]>`select assignee_id, requested_by, created_by from tasks where id = ${taskId}`;
    const collab = (await sql<{ user_id: string }[]>`select user_id from task_collaborators where task_id = ${taskId}
      union select user_id from task_assignees where task_id = ${taskId}`).map((r) => r.user_id); // 공동 담당 포함 · 조회 실패면 첨부도 실패(검사를 건너뛰지 않게). 그 밖에 업무를 보는 사람은 첨부를 열 때 다시 막음(attachments.loadAttachment)
    for (const id of new Set([t?.assignee_id, t?.requested_by, t?.created_by, ...collab].filter(Boolean) as string[]))
      if (!(await userSeesHr(id))) throw forbidden('인사 자료 — 이 업무에 인사 권한이 없는 사람이 있어 붙일 수 없습니다');
  }
  const [a] = await sql<{ id: string }[]>`insert into attachments (task_id, kind, storage_key, file_name, mime_type, size_bytes, upload_status, doc_title, source, created_by)
    values (${taskId}, 'file', ${f.storage_key}, ${f.file_name}, ${f.mime_type}, ${f.size_bytes}, 'ready', ${f.title}, 'library', ${u.id}) returning id`; // 대표 10/20 23:55: 출처 자료실
  await activity(sql, 'task', taskId, u.id, 'file_attached', { name: f.file_name, size: Number(f.size_bytes), from: 'library', folder: f.folder });
  return { id: a.id };
}

/** 기밀 자료·기밀 근거 결과물: 업무에 관계된 모든 사람(담당·요청·만든 사람·협업자)이 기밀 열람 권한이 있어야 한다 */
export async function assertConfidentialAudience(taskId: string, extraUserIds: string[] = []) {
  const sql = db();
  const [t] = await sql<any[]>`select assignee_id, requested_by, created_by from tasks where id = ${taskId}`;
  const collab = (await sql<{ user_id: string }[]>`select user_id from task_collaborators where task_id = ${taskId}`.catch(() => [])).map((r) => r.user_id);
  const ids = [...new Set([t?.assignee_id, t?.requested_by, t?.created_by, ...collab, ...extraUserIds].filter(Boolean) as string[])];
  for (const id of ids) if (!(await userSeesConfidential(id))) throw forbidden('기밀 자료 — 이 업무에 기밀 열람 권한이 없는 사람이 있어 붙일 수 없습니다');
}

// ---------------- V13 3번 자료실 자동 정리 ----------------
/** 210차 #619: 이 확신 아래면 '정리 필요'(확인 대기) — 그 위는 바로 정리 */
export const REVIEW_BELOW = 0.7;
/** 12/03 대표 #166("러닝머신 청소 작업사진이 견적·제안서에 — 자료실 전체 정리 검수"): 이 확신 아래면 옮기지 않는다.
 *  폴더·제목·태그는 그대로 두고 '정리 필요'만 표시, AI 제안은 organize_preview 에 두어 사람이 [제안대로 옮기기]로 적용 */
export const MOVE_BELOW = 0.6;
/** 문서 폴더(견적·제안·재무·인사·계약…) — 폴더 경로의 어느 칸이든 이 말로 시작하면 문서 폴더 */
const DOC_SEG = /^(견적|제안|재무|인사|계약|회계|급여|세무|법무|정산|HR$|finance)/i;
export const isDocFolder = (folder: string) => !!folder && folder.split('/').some((s) => DOC_SEG.test(s.trim()));
/** 사진·영상이라도 문서 폴더에 넣어도 되는 것: 문서를 찍은 사진(스캔)·영수증·증빙 */
const PROOF = /(스캔|scan|영수증|receipt|증빙|세금계산서|거래명세|명세서|청구서|사업자등록증|계약서 사본)/i;
/** 카메라·메신저가 붙이는 이름 조각 — 파일명 규칙(회사가 고친 예시) 비교에서 뺀다(KakaoTalk_날짜 사진이 모두 같은 폴더로 가는 것 막기) */
const GENERIC = /^(kakaotalk|img|image|photo|pic|picture|dsc|dscn|dscf|dcim|pxl|mvimg|screenshot|screen|scan|capture|video|vid|mov|whatsapp|line|telegram|camera|cam|snapshot|사진|스크린샷|캡처|화면|동영상|영상|이미지|복사본|copy|final|최종|수정본|new)$/;
const meaningful = (t: string) => !GENERIC.test(t) && !/\d{3,}/.test(t) && !/^\d+$/.test(t);
/** 영상 장면 사진(화면이 뽑은 JPEG base64, 처음 쪽·가운데 2장) — 영상 자체는 AI 에 보내지 않음. 정리 단서일 뿐이라 형식이 틀리면 버리고(나머지 본문은 그대로) 진행 */
export const framesInput = z.array(z.string().max(400_000).regex(/^[A-Za-z0-9+/=]+$/)).max(2).optional().catch(undefined);
/** 회사 브랜드(마케팅 브랜드 이름·다른 표기 — brandAliases, 주소 이름 빼고)가 파일 이름·제목·사진 설명에 있으면 그 브랜드. 코드에 회사 낱말을 두지 않음.
 *  영문은 앞뒤에 영문·숫자가 붙지 않을 때(abc_로고 O · abcd X), 두 글자 한글은 앞뒤에 한글이 붙지 않을 때만(일반 낱말과 구분) */
type BrandFn = ((hay: string) => string[]) & { exact?: (seg: string) => boolean };
async function brandMatcher(tenant: string): Promise<BrandFn> {
  const { brandAliases } = await import('./mktQuality');
  const rows = await db()<{ name: string; facts: unknown; feed: unknown }[]>`select name, facts, feed from mkt_brands where tenant = ${tenant}`.catch(() => []);
  const re = (w: string) => {
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const g = /[A-Za-z]/.test(w) ? 'A-Za-z0-9' : [...w].length >= 3 ? '' : '가-힣';
    return new RegExp(g ? `(?<![${g}])${esc}(?![${g}])` : esc, 'i');
  };
  const sets = rows.map((b) => brandAliases(b, { site: false })).filter((all) => all.length).map((all) => ({ name: all[0], all: all.map((a) => a.toLowerCase()), res: all.map(re) }));
  const fn = (hay: string) => [...new Set(sets.filter((b) => b.res.some((r) => r.test(hay))).map((b) => b.name))];
  /** 폴더 이름 한 칸이 브랜드 이름(다른 표기) 그 자체인지 — '바디랩' 은 브랜드 폴더, '바디랩 두정점 자료' 는 사람이 이름 붙인 묶음 */
  return Object.assign(fn, { exact: (seg: string) => { const k = seg.trim().toLowerCase(); return sets.some((b) => b.all.includes(k)); } });
}
/**
 * #176(데스크톱 12/04 — '두정점 아크로텔 자료' 2건이 '운영실 자료/바디랩'으로 남음): 경로에 브랜드 이름이 없는 사람이 만든 폴더인데
 * 그 안 자료(이름·태그·사진 설명) 대부분이 한 브랜드면 그 브랜드의 자료 묶음 — 3개 이상·절반 이상
 */
const BUNDLE_MIN = 3;
async function bundleOf(tenant: string, folders: string[], brandsIn: BrandFn): Promise<Map<string, string[]>> {
  const want = [...new Set(folders)].filter((f) => f && !brandsIn(f).length);
  const out = new Map<string, string[]>();
  if (!want.length) return out;
  const rows = await db()<{ folder: string; hay: string }[]>`select folder, concat_ws(' ', file_name, title, array_to_string(tags, ' '), vision->>'caption',
      (select string_agg(x, ' ') from jsonb_array_elements_text(case when jsonb_typeof(vision->'tags') = 'array' then vision->'tags' else '[]'::jsonb end) x)) as hay
    from library_files where tenant = ${tenant} and folder = any(${want}::text[]) and deleted_at is null limit 20000`;
  const by = new Map<string, { n: number; b: Map<string, number> }>();
  for (const r of rows) {
    const g = by.get(r.folder) ?? { n: 0, b: new Map<string, number>() }; g.n++;
    for (const b of brandsIn(r.hay ?? '')) g.b.set(b, (g.b.get(b) ?? 0) + 1);
    by.set(r.folder, g);
  }
  for (const [f, g] of by) { const hit = [...g.b].filter(([, n]) => n >= BUNDLE_MIN && n * 2 >= g.n).map(([b]) => b); if (hit.length) out.set(f, hit); }
  return out;
}

/** 12/03 데스크톱 다시 분류 검토(보류 권고 ①~⑥): AI 가 옮기자고 해도 그대로 두는 경우 — 이유 한 줄(null = 옮겨도 됨).
 *  제안 만들 때(organizeLibraryFile)와 목록·적용 때(이미 만든 제안 — AI 를 다시 돌리지 않고) 둘 다 쓴다 */
const DATE_SEG = /^(\d{4}([-._/]\d{1,2}([-._/]\d{1,2})?)?|\d{6}|\d{8}|\d{4}년(\s*\d{1,2}월)?(\s*\d{1,2}일)?|\d{1,2}월(\s*\d{1,2}일)?)(\s|$|[_(\-])/;
const BUNDLE_SEG = /(고정|묶음|모음|보관)/;
const QUOTE_DOC = /(산출|견적|제안|내역서)/;
/** #176 입찰 자료(현장설명회 조사·위탁운영 공고 등) — 지원사업 폴더가 아니라 입찰 쪽 */
const BID_DOC = /(입찰|현장\s*설명|현설|위탁\s*운영|투찰|개찰|조달|나라장터)/;
type HoldFile = { folder: string; source: string | null; file_name: string; title: string | null; tags: string[] | null; vision?: { caption?: string; tags?: string[] } | null };
export function moveHold(f: HoldFile, to: string, confidence: number, brandsIn: BrandFn, bundle: string[] = []): string | null {
  if (!to || to === f.folder) return null;
  // ⑤ 업무에 붙은 파일(업무 첨부/…)은 업무 화면에서 찾으므로 옮기지 않는다
  if (f.source === 'task_attach') return '업무에 붙은 파일은 그대로(업무 첨부)';
  // ④ '영상 장면' 폴더는 영상에서 뽑은 장면 사진 자리 — 영상 원본·다른 사진은 넣지 않는다
  if ((to === SCENE_FOLDER || to.startsWith(`${SCENE_FOLDER}/`)) && f.source !== 'video_frame') return '영상 장면 폴더에는 영상에서 뽑은 장면 사진만';
  // ② 사람이 날짜·'상단 고정' 같은 묶음으로 나눈 폴더는 윗폴더로 합치거나 흩지 않는다(그 안의 하위 폴더로는 됨)
  if (!to.startsWith(`${f.folder}/`) && f.folder.split('/').some((s) => DATE_SEG.test(s.trim()) || BUNDLE_SEG.test(s))) return '사람이 나눈 날짜·묶음 폴더는 그대로';
  // ① 브랜드 묶음(폴더 경로에 브랜드) 자료는 그 브랜드 밖으로 흩지 않는다 · 태그로 브랜드가 정해진 자료는 다른 브랜드 폴더로 옮기지 않는다
  const toB = brandsIn(to);
  const lost = brandsIn(f.folder).filter((b) => !toB.includes(b));
  if (lost.length) return `${lost.join('·')} 묶음은 다른 곳으로 흩지 않음`;
  const tagB = brandsIn((f.tags ?? []).join(' '));
  if (tagB.length && toB.length && !toB.some((b) => tagB.includes(b))) return `${tagB.join('·')} 자료라 다른 브랜드 폴더로 옮기지 않음`;
  // ①-2(#176) 사람이 이름 붙인 브랜드 자료 묶음 폴더('○○ 두정점 자료' · 경로에 브랜드는 없어도 자료 대부분이 한 브랜드)는 같은 브랜드 폴더로도 흩지 않는다(그 안 하위 폴더로는 됨).
  //   그 묶음에 다른 브랜드 자료가 잘못 들어온 것만 옮길 수 있음
  const seg = f.folder.split('/').pop()?.trim() ?? '';
  const named = seg && brandsIn.exact && !brandsIn.exact(seg) ? brandsIn(seg) : [];
  const pack = named.length ? named : bundle;
  if (pack.length && !to.startsWith(`${f.folder}/`)) {
    const own = brandsIn(`${f.file_name} ${f.title ?? ''} ${(f.tags ?? []).join(' ')} ${f.vision?.caption ?? ''} ${(f.vision?.tags ?? []).join(' ')}`);
    if (!own.length || own.some((b) => pack.includes(b))) return `${pack.join('·')} 자료 묶음('${seg}')은 그대로 — 같은 브랜드 폴더로도 흩지 않음`;
  }
  // ③ 브랜드 단서(파일 이름·제목·태그·AI 사진 설명) 없이 브랜드 폴더로 옮기는 것은 확신이 높을 때만
  const evid = brandsIn(`${f.file_name} ${f.title ?? ''} ${(f.tags ?? []).join(' ')} ${f.vision?.caption ?? ''} ${(f.vision?.tags ?? []).join(' ')}`);
  const extra = toB.filter((b) => !evid.includes(b));
  if (extra.length && confidence < BRAND_MOVE_MIN) return `${extra.join('·')} 단서가 없고 확신 ${Math.round(confidence * 100)}% — 그 브랜드 폴더로 옮기지 않음`;
  // ⑥ 견적·산출내역·제안 자료는 재무 폴더가 아니라 견적·제안서 쪽
  if (QUOTE_DOC.test(`${f.file_name} ${f.title ?? ''}`) && /^(재무|회계|세무|정산|finance)/i.test(to.split('/')[0].trim())) return '견적·산출·제안 자료는 재무 폴더로 옮기지 않음(견적·제안서)';
  // ⑦(#176) 입찰·현장설명회 자료는 지원사업 폴더가 아님
  if (BID_DOC.test(`${f.file_name} ${f.title ?? ''}`) && to.split('/').some((x) => /지원\s*사업/.test(x))) return '입찰·현장설명 자료는 지원사업 폴더로 옮기지 않음(입찰 쪽)';
  return null;
}
/** ③ 브랜드 단서 없이 브랜드 폴더로 옮길 때 필요한 확신 */
export const BRAND_MOVE_MIN = 0.75;
const tokens = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase().split(/[\s_\-.()[\]]+/).filter((t) => t.length >= 2);
/** AI 없이: 회사가 고친 예시 중 파일명 낱말이 가장 많이 겹치는 것의 폴더·태그를 따른다 */
function ruleGuess(fileName: string, rules: { file_name: string; folder: string; tags: string[] }[]) {
  const mine = new Set(tokens(fileName).filter(meaningful)); // #166: 카메라·메신저 이름·날짜·번호는 단서가 아님
  let best: (typeof rules)[number] | null = null; let score = 0;
  for (const r of rules) { const s = tokens(r.file_name).filter((t) => meaningful(t) && mine.has(t)).length; if (s > score) { score = s; best = r; } }
  // #166: 낱말 1개만 겹치면 0.5(옮기지 않고 제안만) · 2개 0.7 · 3개 이상 0.9
  return best && score > 0 ? { folder: best.folder, tags: best.tags, confidence: Math.min(0.9, 0.3 + score * 0.2) } : null;
}
const ORG_SYSTEM = `회사 자료실 정리 담당입니다. 파일 하나의 이름·종류·본문 일부(또는 이미지)를 보고 폴더·태그·제목·한 줄 요약을 정해 JSON 으로 답하세요.
- 폴더는 "상위/하위" 형식. **이미 있는 폴더 목록에서 먼저 고르고**(같은 종류 문서는 늘 같은 폴더 — 손익분기점·관리비는 재무/…, 근로계약·프리랜서 계약은 인사/…, 업무 보고·회의록은 운영/…), 정말 맞는 폴더가 없을 때만 새로 만드세요. 예: 회사명_로고_가로형.png → 브랜드자료/회사명, 태그 로고·회사명·가로형.
- 본문이 있으면 파일명보다 본문을 믿으세요(파일명이 '업무보고'여도 본문이 근로계약이면 인사/근로계약).
- 회사가 직접 고친 예시가 있으면 그 규칙(같은 종류는 같은 폴더)을 우선 따르세요. 단, KakaoTalk_·IMG_·DSC·Screenshot·날짜·번호처럼 카메라·메신저가 붙인 이름은 단서가 아닙니다 — 이름 모양만 같은 예시를 따르지 말고 내용을 보세요.
- 사진·영상은 찍힌 것(현장·시설·장비·청소·행사·제품·사람)으로 폴더를 정하세요. 견적·제안서·재무·인사·계약 같은 문서 폴더에는 문서를 찍은 사진(스캔)·영수증·증빙 사진만 넣습니다. 예: 러닝머신 청소 작업 사진 → 운영/시설 같은 현장 폴더(견적·제안서 아님).
- '지금 폴더'는 올릴 때 열려 있던 폴더일 수 있어 참고만 하세요(내용과 맞지 않으면 따르지 마세요). 단, 사람이 나눈 날짜 폴더(2026-10-22 등)·'상단 고정' 같은 묶음 폴더·브랜드 이름이 든 묶음 폴더, 업무 첨부 폴더에 있으면 지금 폴더를 그대로 답하세요.
- 영상 원본은 '영상 장면' 폴더(영상에서 뽑은 장면 사진 자리)에 넣지 마세요. 견적·산출내역서·제안 자료는 재무가 아니라 견적·제안서 쪽입니다. 브랜드 단서(이름·글자·로고)가 없으면 브랜드 폴더로 옮기지 마세요. 입찰·현장설명회 공고 자료는 지원사업이 아니라 입찰 쪽입니다.
- 태그는 3~6개, # 없이 짧게. 제목은 사람이 읽기 좋게(확장자 없이). 요약은 한 문장.
- confidence 는 0~1, 내용을 확인하지 못했거나 애매하면 0.5 이하.
- security(보안 등급): 매출·급여·인사·계약서·주민번호·계좌·견적 단가·정산·손익 등 민감하면 "confidential", 회사 내부용이면 "internal", 누구에게 보여도 되는 홍보물·로고면 "public".`;
export async function organizeLibraryFile(u: SessionUser, id: string, opt: { keepFolder?: boolean; preview?: boolean; frames?: string[] } = {}) {
  const sql = db();
  const [f] = await sql<any[]>`select * from library_files where id = ${id} and tenant = ${tenantOf(u)} and deleted_at is null`;
  if (!f) throw notFound();
  const prev = { folder: f.folder, title: f.title, tags: f.tags, description: f.description };
  const [rules, folders] = await Promise.all([
    sql<{ file_name: string; folder: string; tags: string[] }[]>`select file_name, folder, tags from library_rules where tenant = ${tenantOf(u)} order by created_at desc limit 40`,
    sql<{ folder: string }[]>`select folder from (select distinct folder from library_files where tenant = ${tenantOf(u)} and deleted_at is null and folder <> ''
      union select path from library_folders where tenant = ${tenantOf(u)}) x order by folder limit 120`, // V14 32: 빈 폴더도 '이미 있는 폴더'
  ]);
  let out: { folder: string; tags: string[]; title?: string; summary?: string; confidence: number; security?: Security } | null = null;
  let by: 'ai' | 'rule' = 'rule';
  // 210차 #619: 사진은 AI 사진 설명(있으면) · 브랜드 규칙표(브랜드 이름·다른 이름)
  const vis = f.vision && !f.vision.error && f.vision.caption ? f.vision as { caption: string; scene?: string; tags?: string[]; kind?: string; text?: string } : null;
  // 영상: 화면이 장면 사진을 안 보냈으면(다시 정리가 저장소 주소를 못 읽음·관리자 전체 정리) 이미 뽑아 둔 장면 사진(188차)의 AI 설명
  const scenes = /^video\//.test(f.mime_type) && !opt.frames?.length ? (await sql<{ c: string }[]>`select vision->>'caption' as c from library_files where tenant = ${tenantOf(u)} and source = 'video_frame'
    and meta->'video'->>'id' = ${id} and deleted_at is null and vision->>'caption' is not null order by created_at limit 4`).map((r) => r.c) : [];
  const brandsIn = await brandMatcher(tenantOf(u));
  const brands = brandsIn(`${f.file_name} ${f.title ?? ''} ${vis ? `${vis.caption} ${(vis.tags ?? []).join(' ')}` : ''} ${scenes.join(' ')}`);
  let reason: string | null = null; // V14 3번: AI 로 정리하지 못한 이유(화면에 표시)
  if (!opt.preview) await sql`update library_files set organize_status = 'pending', organize_error = null where id = ${id}`;
  const { aiEnabled, anthropicProvider, costUsd } = await import('./ai/provider');
  const quota = aiEnabled() ? await (await import('./plans')).assertAiRequest(u).then(() => null, (e: any) => e?.message ?? '이번 달 AI 한도를 모두 썼습니다') : '내장 AI 가 꺼져 있습니다(운영자 설정)';
  if (quota) reason = quota;
  else {
    const provider = anthropicProvider({ tier: 'fast' });
    // 210차: 큰 사진(3.5MB 넘음)·다른 형식도 줄여서 보냄(25MB 까지) · 영상은 화면이 뽑은 장면 사진 2장
    const imgOk = /^image\/(png|jpe?g|gif|webp)$/.test(f.mime_type) && Number(f.size_bytes) <= 3_500_000;
    const imgBig = !imgOk && /^image\//.test(f.mime_type) && Number(f.size_bytes) <= 25_000_000;
    const isPdf = f.mime_type === 'application/pdf' && !f.text_content && Number(f.size_bytes) <= 8_000_000;
    let bin = imgOk || imgBig || isPdf ? await getObject(f.storage_key).catch(() => null) : null;
    let imgType: string = f.mime_type === 'image/jpg' ? 'image/jpeg' : f.mime_type;
    if (bin && imgBig) bin = await (await import('sharp')).default(bin).rotate().resize({ width: 1568, height: 1568, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer().then((b) => { imgType = 'image/jpeg'; return b; }, () => null);
    const isImg = imgOk || (imgBig && !!bin);
    const frames = /^video\//.test(f.mime_type) ? (opt.frames ?? []).slice(0, 2) : [];
    const info = `파일명: ${f.file_name}\n종류: ${f.mime_type}\n지금 폴더: ${f.folder || '(없음)'}\n이미 있는 폴더: ${folders.map((x) => x.folder).join(', ') || '(없음)'}\n` +
      `회사가 고친 예시: ${rules.filter((r) => tokens(r.file_name).some(meaningful)).slice(0, 20).map((r) => `${r.file_name} → ${r.folder} [${r.tags.join(',')}]`).join(' / ') || '(없음)'}\n` +
      (vis ? `사진 설명(AI): ${vis.caption}${vis.scene ? ` — ${vis.scene}` : ''}${vis.tags?.length ? ` [${vis.tags.join(',')}]` : ''}\n` : '') +
      (frames.length ? `영상 장면 사진 ${frames.length}장(처음 쪽·가운데)을 함께 보냅니다 — 무엇을 찍은 영상인지 보고 정하세요\n` : '') +
      (scenes.length ? `영상 장면 설명(AI): ${scenes.join(' / ')}\n` : '') +
      (brands.length ? `브랜드 단서: ${brands.join(', ')} — 이 브랜드 자료면 폴더 이름에 브랜드를 넣으세요(이미 있는 폴더 중 그 브랜드 이름이 든 곳 먼저)\n` : '') +
      (f.text_content ? `본문 일부:\n${String(f.text_content).slice(0, 2500)}` : '(본문 글자 없음)');
    const schema = { type: 'object', additionalProperties: false, required: ['folder', 'tags', 'title', 'summary', 'confidence', 'security'], properties: {
      folder: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, title: { type: 'string' }, summary: { type: 'string' }, confidence: { type: 'number' },
      security: { type: 'string', enum: ['public', 'internal', 'confidential'] } } };
    const content = [
      ...(bin && isImg ? [{ type: 'image', source: { type: 'base64', media_type: imgType, data: bin.toString('base64') } }] : []),
      ...frames.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
      ...(bin && isPdf ? [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: bin.toString('base64') } }] : []),
      { type: 'text', text: info }] as never;
    const ask = (format: boolean) => provider.chat({ system: ORG_SYSTEM + (format ? '' : '\n반드시 {"folder","tags","title","summary","confidence","security"} JSON 하나만 답하세요.'), tools: [], ...(format ? { format: schema } : {}), messages: [{ role: 'user', content }] });
    try {
      // 구조화 출력이 거절되면(400) 일반 답변 + JSON 추출로 한 번 더
      const r = await ask(true).catch((e: any) => (e?.status === 400 ? ask(false) : Promise.reject(e)));
      await sql`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
        values (${tenantOf(u)}, ${u.id}, ${crypto.randomUUID()}, ${provider.name}, ${r.model ?? provider.model}, ${r.usage.input_tokens}, ${r.usage.output_tokens},
          ${r.usage.cache_read_input_tokens ?? 0}, ${r.usage.cache_creation_input_tokens ?? 0}, ${costUsd(r.model ?? provider.model, r.usage)}, 'library_organize')`;
      const text = r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      const m = /\{[\s\S]*\}/.exec(text);
      if (!m) throw new Error('AI 답을 해석하지 못했습니다');
      const j = JSON.parse(m[0]);
      out = { folder: String(j.folder ?? ''), tags: (Array.isArray(j.tags) ? j.tags : []).map(String), title: String(j.title ?? ''), summary: String(j.summary ?? ''), confidence: Number(j.confidence) || 0,
        security: ['public', 'internal', 'confidential'].includes(j.security) ? j.security : undefined };
      by = 'ai';
    } catch (e: any) {
      out = null;
      reason = e?.status ? `AI 서버 오류(${e.status})${e?.error?.error?.message ? ': ' + String(e.error.error.message).slice(0, 120) : ''}` : String(e?.message ?? 'AI 오류').slice(0, 200);
      const { logError } = await import('./log');
      await logError('library.organize', e, { fileId: id });
    }
  }
  if (!out) { // AI 꺼짐·한도 소진·실패 → 파일명 규칙
    const g = ruleGuess(f.file_name, rules);
    out = g ? { ...g } : { folder: '', tags: tokens(f.file_name).filter(meaningful).slice(0, 4), confidence: 0.3 };
  }
  // #166: 사진·영상은 문서 스캔·영수증·증빙이 아니면 문서 폴더(견적·제안서·재무·인사 등)로 옮기지 않는다
  const media = /^(image|video)\//.test(f.mime_type);
  const docOk = vis ? vis.kind === 'document' || vis.text === 'much' : PROOF.test(`${f.file_name} ${out.title ?? ''} ${out.tags.join(' ')}`);
  let aiFolder = cleanFolder(out.folder) || f.folder;
  const notes: string[] = [];
  if (media && !docOk && isDocFolder(aiFolder) && aiFolder !== f.folder) { notes.push('사진·영상은 문서 폴더로 옮기지 않음(문서 스캔·영수증·증빙만)'); aiFolder = f.folder; }
  if (aiFolder !== f.folder && RANK[await folderLevel(u, aiFolder)] < RANK.edit) aiFolder = f.folder; // 권한 없는 폴더로는 옮기지 않는다
  const held = moveHold(f, aiFolder, Math.max(0, Math.min(1, out.confidence)), brandsIn, (await bundleOf(tenantOf(u), [f.folder], brandsIn)).get(f.folder)); // 12/03 보류 ①~⑥ · #176
  if (held) { notes.push(held); aiFolder = f.folder; }
  const misplaced = media && !docOk && isDocFolder(f.folder); // 이미(또는 올릴 때 열린) 문서 폴더에 든 사진·영상
  if (misplaced) notes.push('사진·영상이 문서 폴더에 있음 — 확인 필요');
  const tags = [...new Set([...f.tags, ...out.tags.map((t) => t.replace(/^#/, '').trim().slice(0, 30)).filter(Boolean), ...brands])].slice(0, 20); // 210차: 브랜드 이름은 AI 가 빠뜨려도 태그로
  // #243(데스크톱 12/08: 'AI 회의록' 캡처가 '판교 카페 3D 시안 리뷰 회의록'으로 바뀜): «영상 화면 캡처» 폴더는 올린 파일 이름이 곧 기능 이름 — 제목은 그대로 두고 폴더·태그·설명만
  // #288(대표 12/10 '기존 파일명 그대로 정리되길 희망'): 제목은 언제나 올린 이름 그대로 — AI 가 지은 이름은 설명 앞에 붙여 검색에만 걸리게.
  //   회사 설정 '자동 제목 짓기'(tenants.library_auto_title, 기본 꺼짐)를 켠 회사만 예전처럼 AI 이름으로 바꾼다
  const keepTitle = CAPTURE_FOLDER.test(f.folder ?? '') || CAPTURE_FOLDER.test(aiFolder ?? '') || !(await autoTitleOn(tenantOf(u)));
  const aiTitle = (out.title || '').trim().slice(0, 200);
  const title = keepTitle ? f.title : aiTitle || f.title;
  const aiName = keepTitle && aiTitle && aiTitle !== f.title ? aiTitle : '';
  const description = f.description || [aiName, (out.summary || '').trim()].filter(Boolean).join(' — ').slice(0, 500) || null;
  const confidence = Math.max(0, Math.min(1, out.confidence));
  const hold = !opt.preview && confidence < MOVE_BELOW; // 확신 낮으면 옮기지 않고 제안만
  if (hold) notes.push(`AI 확신 ${Math.round(confidence * 100)}% — 옮기지 않고 제안만`);
  let folder = opt.keepFolder || hold ? f.folder : aiFolder;
  if (folder !== f.folder && !(await hrMoveOk(u, f.folder ?? '', folder))) folder = f.folder; // 대표 12/17(Codex): 인사 쓰기 없으면 AI 정리도 '인사' 폴더 안팎으로 옮기지 않음
  if (misplaced && opt.keepFolder && isDocFolder(aiFolder)) aiFolder = f.folder; // 옮길 곳도 문서 폴더면 제안 없음
  const needsReview = confidence < REVIEW_BELOW || misplaced || notes.length > 0;
  // V14 15번 등급 제안: AI 답 + 이름·본문 규칙 중 높은 쪽. 등급 자체는 기밀 관리자가 확인할 때까지 그대로(기본 내부) — 화면에 "기밀 제안" 표시
  // V14 32-4: 인사·재무(급여·계약·손익) 폴더로 가면 기밀 제안(기밀 관리자 확인 뒤 적용)
  const hrFin = /^(인사|재무|급여|계약|회계|HR|finance)(\/|$)/i.test(folder);
  const suggested: Security = maxSec(maxSec(out.security ?? 'internal', hrFin ? 'confidential' : 'public'), ruleSecurity(`${f.file_name} ${title} ${tags.join(' ')} ${String(f.text_content ?? '').slice(0, 3000)}`, await confWords(tenantOf(u))) ?? 'public');
  const security: Security = f.security;
  const note = notes.join(' · ') || null;
  const result: OrgResult = { by, folder, tags, title, description, confidence, reason, suggested, note, review: needsReview };
  if (opt.preview) { // V14 18번: 관리자 전체 정리 미리보기 — 적용 전까지 아무것도 바꾸지 않는다
    await sql`update library_files set organize_preview = ${sql.json(result as never)} where id = ${id}`;
    return { by, folder, tags, title, description, confidence, needsReview, error: reason, note, security, suggestedSecurity: suggested, preview: true };
  }
  // 옮기지 않은 경우(확신 낮음·올릴 때 정한 폴더): 폴더·제목·태그(브랜드 태그만 더함)·설명은 그대로, AI 제안은 따로 둔다
  const keep = hold || (opt.keepFolder && aiFolder !== f.folder);
  const applied: OrgResult = hold ? { ...result, folder: f.folder, title: f.title, tags: [...new Set([...f.tags, ...brands])].slice(0, 20), description: f.description } : result;
  const sugg: OrgResult | null = (keep && (aiFolder !== f.folder || hold)) || note ? { ...result, folder: aiFolder } : null;
  await applyOrganize(id, { ...prev, ...restoreOf(f) }, applied, sugg);
  return { by, folder: applied.folder, tags: applied.tags, title: applied.title, description: applied.description, confidence, needsReview, error: reason, note, held: hold,
    suggestFolder: sugg && sugg.folder !== f.folder ? sugg.folder : null, security, suggestedSecurity: suggested };
}
/** #166: 되돌리기가 '정리하기 바로 전'으로 돌아가도록 AI 정리 상태도 함께 남긴다(한 단계 전 기록까지만) */
const restoreOf = (f: any) => ({ organized_by: f.organized_by ?? null, ai_confidence: f.ai_confidence ?? null, needs_review: !!f.needs_review,
  ai_prev: f.ai_prev ? { ...f.ai_prev, ai_prev: null } : null, restore: true });
export async function undoOrganize(u: SessionUser, id: string) {
  const f = await loadLibraryFile(u, id);
  viewOnlyGuard(f);
  await requireMenu(u, 'library', 'edit');
  await assertManageFile(u, f); // #221 되돌리기도 옮기기 — 자료 정리 권한
  if (!f.ai_prev) throw badRequest('되돌릴 자동 정리가 없습니다');
  const p = f.ai_prev;
  if (f.scope === 'company' && f.created_by !== u.id && (p.folder ?? '') !== f.folder) await requireFolder(u, p.folder ?? '', 'edit');
  if ((p.folder ?? '') !== (f.folder ?? '')) await requireHrPathEdit(u, f.folder ?? '', p.folder ?? ''); // 대표 12/17(Codex): 되돌리기도 '인사' 폴더 안팎이면 인사 쓰기
  const r = !!p.restore; // #166 뒤 기록: 정리 바로 전 상태(AI 정리됨·확인 필요 포함)로
  await db()`update library_files set folder = ${p.folder ?? ''}, title = ${p.title ?? f.title}, tags = ${p.tags ?? []}, description = ${p.description ?? null},
    organized_by = ${r ? p.organized_by ?? null : null}, ai_confidence = ${r ? p.ai_confidence ?? null : null}, needs_review = ${r ? !!p.needs_review : false},
    ai_prev = ${r && p.ai_prev ? db().json(p.ai_prev) : null}, organize_preview = null, updated_at = now() where id = ${id}`;
  return { ok: true };
}
export async function reorganize(u: SessionUser, id: string, frames?: string[]) {
  const f = await loadLibraryFile(u, id);
  viewOnlyGuard(f);
  await requireMenu(u, 'library', 'edit');
  await assertManageFile(u, f); // #221 다시 정리 = 옮길 수 있음 — 자료 정리 권한
  return organizeLibraryFile(u, id, { frames });
}

type OrgResult = { by: string; folder: string; tags: string[]; title: string; description: string | null; confidence: number; reason: string | null; suggested: Security; note?: string | null; review?: boolean };
/** keep = 옮기지 않은 AI 제안(정리 필요 목록의 [제안대로 옮기기]·다시 분류 미리보기에 씀) · confirmed = 사람이 보고 적용(정리 필요 해제) */
async function applyOrganize(id: string, prev: unknown, r: OrgResult, keep: OrgResult | null = null, confirmed = false) {
  const review = confirmed ? false : r.review ?? r.confidence < REVIEW_BELOW;
  await db()`update library_files set security_suggested = ${r.suggested}, folder = ${r.folder}, tags = ${r.tags}, title = ${r.title}, description = ${r.description}, organized_by = ${r.by},
    ai_confidence = ${r.confidence}, needs_review = ${review}, ai_prev = ${db().json(prev as never)}, updated_at = now(), organize_preview = ${keep ? db().json(keep as never) : null},
    organize_status = ${r.by === 'ai' ? 'done' : 'failed'}, organize_error = ${r.reason} where id = ${id}`;
}
/** 전체 정리 미리보기를 고른 것만 적용 · #166 confirmed: '다시 분류' 목록에서 사람이 보고 고른 것 = 정리 필요 해제 · 한 번에 되돌리기용 ids 를 감사 기록에 */
export async function applyOrganizePreviews(u: SessionUser, ids: string[], opt: { confirmed?: boolean } = {}) {
  if (!isAdmin(u)) { const t = (await (await import('./termsServer')).termsOfUser(u)); throw forbidden(`${t.role.owner}·${t.role.admin}만 전체 정리할 수 있습니다`); }
  await requireLibraryManage(u); // #221 관리자라도 자료 정리를 끈 사람은 못 함
  const rows = await db()<any[]>`select * from library_files where tenant = ${tenantOf(u)} and id = any(${ids}::uuid[]) and organize_preview is not null
    and organize_preview->>'folder' is not null and deleted_at is null`; // 제안을 못 만든 것(다시 분류 실패 표시)은 빼고
  const moved: { id: string; from: string; to: string }[] = [];
  const brandsIn = await brandMatcher(tenantOf(u));
  const auto = await autoTitleOn(tenantOf(u));
  const packs = await bundleOf(tenantOf(u), rows.map((r) => r.folder), brandsIn);
  for (const f of rows) {
    const p = f.organize_preview as OrgResult;
    let folder = p.folder;
    if (folder !== f.folder && RANK[await folderLevel(u, folder)] < RANK.edit) folder = f.folder; // 그사이 권한이 바뀌었으면 옮기지 않음
    if (folder !== f.folder && moveHold(f, folder, p.confidence ?? 0, brandsIn, packs.get(f.folder))) folder = f.folder; // 12/03 보류 ①~⑥ — 규칙 전에 만든 제안도
    if (folder !== f.folder && !(await hrMoveOk(u, f.folder ?? '', folder))) folder = f.folder; // 대표 12/17(Codex): 인사 쓰기 없으면 '인사' 폴더 안팎으로 안 옮김
    await applyOrganize(f.id, { folder: f.folder, title: f.title, tags: f.tags, description: f.description, ...restoreOf(f) }, { ...p, folder, title: auto ? p.title : f.title }, null, !!opt.confirmed); // #288 제목은 그대로(예전에 만든 제안도)
    if (folder !== f.folder) moved.push({ id: f.id, from: f.folder, to: folder });
  }
  if (opt.confirmed && rows.length) {
    const { audit } = await import('./log');
    await audit(db(), u.id, 'library.reorganize_batch', null, null, { applied: rows.length, ids: rows.map((r) => r.id), moved: moved.slice(0, 500) }, null);
  }
  return { applied: rows.length, moved: moved.length, ids: rows.map((r) => r.id) };
}
/** #166: 파일 하나의 AI 제안대로 옮기기(정리 필요 목록) — 올린 사람·관리자 */
export async function acceptOrganize(u: SessionUser, id: string) {
  const f = await loadLibraryFile(u, id);
  viewOnlyGuard(f);
  await requireMenu(u, 'library', 'edit');
  await assertManageFile(u, f); // #221 자료 정리 권한
  const [row] = await db()<any[]>`select * from library_files where id = ${id}`;
  if (row?.organize_preview?.folder == null) throw badRequest('AI 제안이 없습니다 — [다시 정리]를 눌러 보세요');
  const p = row.organize_preview as OrgResult;
  let folder = p.folder;
  if (folder !== row.folder && RANK[await folderLevel(u, folder)] < RANK.edit) throw forbidden('제안된 폴더에 올릴 권한이 없습니다');
  if (folder !== row.folder) await requireHrPathEdit(u, row.folder ?? '', folder); // 대표 12/17(Codex): 제안대로 옮기기도 '인사' 폴더 안팎이면 인사 쓰기
  await applyOrganize(id, { folder: row.folder, title: row.title, tags: row.tags, description: row.description, ...restoreOf(row) }, { ...p, folder, title: (await autoTitleOn(tenantOf(u))) ? p.title : row.title }, null, true); // #288
  return { ok: true, folder };
}
/** #166: 다시 분류로 적용한 것 한 번에 되돌리기(관리자) */
export async function undoOrganizeBatch(u: SessionUser, ids: string[]) {
  if (!isAdmin(u)) { const t = (await (await import('./termsServer')).termsOfUser(u)); throw forbidden(`${t.role.owner}·${t.role.admin}만 전체 정리할 수 있습니다`); }
  await requireLibraryManage(u);
  let undone = 0; const failed: string[] = [];
  for (const id of ids) { try { await undoOrganize(u, id); undone++; } catch { failed.push(id); } }
  const { audit } = await import('./log');
  await audit(db(), u.id, 'library.reorganize_undo', null, null, { undone, ids, failed }, null);
  return { undone, failed: failed.length };
}

// ---------------- V13 4번 폴더 권한 설정 (대표만) ----------------
export const folderPermInput = z.object({ folder: z.string().min(1).max(200), role: z.enum(['admin', 'dept_lead', 'site_manager', 'staff']), level: z.enum(['none', 'view', 'edit', 'delete']).nullable() });
export async function listFolderPerms(u: SessionUser) {
  if (u.role !== 'owner' || u.isDemo) throw forbidden('대표만 폴더 권한을 바꿀 수 있습니다');
  return { perms: await folderPerms(u) };
}
export async function setFolderPerm(u: SessionUser, i: z.infer<typeof folderPermInput>, ip: string | null) {
  if (u.role !== 'owner' || u.isDemo) throw forbidden('대표만 폴더 권한을 바꿀 수 있습니다');
  const sql = db(); const folder = cleanFolder(i.folder);
  if (!folder) throw badRequest('폴더를 고르세요');
  if (i.level === null) await sql`delete from library_folder_perms where tenant = ${tenantOf(u)} and folder = ${folder} and role = ${i.role}`;
  else await sql`insert into library_folder_perms (tenant, folder, role, level, updated_by) values (${tenantOf(u)}, ${folder}, ${i.role}, ${i.level}, ${u.id})
    on conflict (tenant, folder, role) do update set level = excluded.level, updated_by = excluded.updated_by, updated_at = now()`;
  const { audit } = await import('./log');
  await audit(sql, u.id, 'library_folder_perm.set', null, null, { folder, role: i.role, level: i.level }, ip);
  return { ok: true };
}

/** V14 3번: 관리자 "전체 정리" — 아직 정리하지 않았거나 실패한 파일을 한 번에 최대 10개씩(화면이 반복 호출) */
export async function organizeAll(u: SessionUser, opt: { preview?: boolean; review?: 'estimate' | 'run' | 'list' } = {}) {
  if (!isAdmin(u)) { const t = (await (await import('./termsServer')).termsOfUser(u)); throw forbidden(`${t.role.owner}·${t.role.admin}만 전체 정리할 수 있습니다`); }
  await requireMenu(u, 'library', 'edit');
  await requireLibraryManage(u);
  const sql = db();
  if (opt.review) return reclassify(u, opt.review);
  const rows = await sql<{ id: string }[]>`select id from library_files where tenant = ${tenantOf(u)} and deleted_at is null and upload_status = 'ready'
    and ${hrPlainSql(sql, u, await canSeeHrFiles(u))} and source not in ('revenue', 'ai_attach') and (organize_status is null or organize_status in ('failed', 'pending')) and organized_by is distinct from 'ai'
    ${opt.preview ? sql`and organize_preview is null` : sql``}
    order by (organize_status is null) desc, created_at desc limit 10`;
  let ai = 0, failed = 0;
  const previews: any[] = [];
  for (const r of rows) {
    const o: any = await organizeLibraryFile(u, r.id, { preview: opt.preview }).catch(() => null);
    if (o?.by === 'ai') ai++; else failed++;
    if (opt.preview && o) previews.push({ id: r.id, ...o });
  }
  if (opt.preview) { // 미리보기: 같은 파일을 다시 고르지 않게 이번 묶음 다음부터
    const before = await db()<{ id: string; title: string; folder: string }[]>`select id, title, folder from library_files where id = any(${rows.map((r) => r.id)}::uuid[])`;
    return { preview: previews.map((p) => ({ ...p, from: before.find((b) => b.id === p.id) })), ai, failed };
  }
  const [{ left }] = await sql<{ left: number }[]>`select count(*)::int left from library_files where tenant = ${tenantOf(u)} and deleted_at is null and upload_status = 'ready'
    and source not in ('revenue', 'ai_attach') and organize_status is null and organized_by is distinct from 'ai'`;
  return { done: rows.length, ai, failed, left };
}

/** #166 '정리 필요'(확신 낮음·사진이 문서 폴더 등) 다시 분류 — 옮기지 않고 제안(organize_preview)만 만든다. 적용은 사람이 목록을 보고 고른 것만(applyOrganizePreviews confirmed)
 *  estimate: 남은 수·건당 실제 평균 비용(최근 기록) · run: 10개씩 AI 제안(사진은 이미지·AI 사진 설명까지) · list: 바꾸기 전 → 후 전부 */
async function reclassify(u: SessionUser, mode: 'estimate' | 'run' | 'list') {
  const sql = db(); const t = tenantOf(u);
  const base = sql`tenant = ${t} and deleted_at is null and upload_status = 'ready' and source not in ('revenue', 'ai_attach') and needs_review and ${hrPlainSql(sql, u, await canSeeHrFiles(u))}`;
  if (mode === 'estimate') {
    const [[c], [a]] = await Promise.all([
      sql<{ total: number; todo: number; ready: number }[]>`select count(*)::int total, count(*) filter (where organize_preview is null)::int todo, count(*) filter (where organize_preview is not null)::int ready from library_files where ${base}`,
      sql<{ n: number; avg: number | null; max: number | null }[]>`select count(*)::int n, avg(cost_usd)::float8 avg, max(cost_usd)::float8 max from (select cost_usd from ai_usage where tenant = ${t} and purpose = 'library_organize' order by created_at desc limit 300) x`,
    ]);
    const per = a.n ? Number(a.avg) : 0.0006; // 기록이 없으면 이론값(빠른 모델 · 사진 1장 약 4천 토큰)
    const rate = (await import('./ai/provider')).usdKrw(); const est = per * c.todo;
    return { total: c.total, todo: c.todo, ready: c.ready, perUsd: per, maxUsd: a.n ? Number(a.max) : null, samples: a.n, estUsd: Math.round(est * 10000) / 10000,
      perKrw: Math.round(per * rate * 10) / 10, estKrw: Math.ceil(est * rate) };
  }
  if (mode === 'run') {
    const rows = await sql<{ id: string }[]>`select id from library_files where ${base} and organize_preview is null order by created_at desc limit 10`;
    let ai = 0, failed = 0;
    for (const r of rows) {
      const o: any = await organizeLibraryFile(u, r.id, { preview: true }).catch(async () => { // 실패해도 같은 파일을 계속 고르지 않게 빈 제안을 둔다
        await sql`update library_files set organize_preview = ${sql.json({ by: 'rule', folder: null, failed: true } as never)} where id = ${r.id}`; return null; });
      if (o?.by === 'ai') ai++; else failed++;
    }
    const [{ left }] = await sql<{ left: number }[]>`select count(*)::int left from library_files where ${base} and organize_preview is null`;
    return { done: rows.length, ai, failed, left };
  }
  const rows = await sql<any[]>`select id, title, folder, file_name, mime_type, ai_confidence, organized_by, organize_preview, source, tags, vision from library_files where ${base} and organize_preview is not null
    order by created_at desc limit 1000`;
  const brandsIn = await brandMatcher(t);
  const packs = await bundleOf(t, rows.map((r) => r.folder), brandsIn);
  return { items: rows.filter((r) => r.organize_preview?.folder != null).map((r) => {
    const p = r.organize_preview;
    const held = moveHold(r, p.folder, p.confidence ?? 0, brandsIn, packs.get(r.folder)); // 12/03 보류 ①~⑥ — 규칙 전에 만든 제안도 AI 를 다시 돌리지 않고 '그대로'
    return { id: r.id, by: p.by, folder: held ? r.folder : p.folder, title: p.title || r.title, tags: p.tags ?? [], confidence: p.confidence ?? 0,
      note: held ? [p.note, held].filter(Boolean).join(' · ') : p.note ?? null, held: held ?? null, error: p.reason ?? null, suggestedSecurity: p.suggested,
      from: { id: r.id, title: r.title, folder: r.folder, fileName: r.file_name, mime: r.mime_type, confidence: r.ai_confidence, by: r.organized_by } };
  }) };
}

// ---------------- V14 15번 폴더 등급 · 기밀 열람 기록 ----------------
export const folderSecInput = z.object({ folder: z.string().min(1).max(200), security: z.enum(['public', 'internal', 'confidential']).nullable() });
export async function listFolderSecurity(u: SessionUser) {
  const sc = await secCtx(u);
  return { folders: sc.folders, confEdit: sc.confEdit };
}
export async function setFolderSecurity(u: SessionUser, i: z.infer<typeof folderSecInput>, ip: string | null) {
  const sc = await secCtx(u);
  const folder = cleanFolder(i.folder);
  const cur = sc.folders.find((x) => x.folder === folder)?.security;
  // 기밀 편집 권한자는 모두, 그 외 대표·관리자는 올리기만(기밀 지정은 기밀 열람 권한 필요)
  if (!sc.confEdit) {
    if (!isAdmin(u)) throw forbidden('폴더 등급은 대표·관리자가 정합니다');
    if (cur === 'confidential' || i.security === null || (i.security === 'confidential' && !sc.confidential) || (cur && SEC_RANK[i.security] < SEC_RANK[cur]))
      throw forbidden('등급을 내리거나 기밀로 정하려면 "기밀 자료" 편집 권한이 필요합니다');
  }
  const sql = db();
  if (i.security === null) await sql`delete from library_folder_security where tenant = ${tenantOf(u)} and folder = ${folder}`;
  else await sql`insert into library_folder_security (tenant, folder, security, updated_by) values (${tenantOf(u)}, ${folder}, ${i.security}, ${u.id})
    on conflict (tenant, folder) do update set security = excluded.security, updated_by = excluded.updated_by, updated_at = now()`;
  const { audit } = await import('./log');
  await audit(sql, u.id, 'library.folder_security_set', null, null, { folder, from: cur ?? null, to: i.security }, ip);
  return { ok: true };
}
/** 기밀 자료 열람·내려받기·AI 참조 기록 (기밀 편집 권한자) */
export async function confidentialLog(u: SessionUser) {
  if (!(await secCtx(u)).confEdit) throw notFound();
  return db()`select a.id, a.action, a.target_id, a.detail, a.created_at, x.name as user_name from audit_logs a left join users x on x.id = a.actor_id
    where a.action like 'library.confidential_%' and a.actor_id in (select id from users where tenant = ${tenantOf(u)}) order by a.id desc limit 200`;
}

// ---------------- V14 18번 폴더 탐색기: 만들기·이름 바꾸기(옮기기)·삭제·여러 파일 옮기기 ----------------
const scopeIn = { scope: z.enum(['company', 'team', 'mine']).optional(), teamId: z.string().uuid().optional() }; // 292차 — 비우면 회사 폴더
export const folderInput = z.object({ path: z.string().min(1).max(200), ...scopeIn, withFiles: z.boolean().optional() }); // #289 withFiles = 안 자료까지 휴지통으로
export const folderRenameInput = z.object({ from: z.string().min(1).max(200), to: z.string().min(1).max(200), ...scopeIn });
export const moveInput = z.object({ ids: z.array(z.string().uuid()).min(1).max(200), folder: z.string().max(200), ...scopeIn });
/** 292차 우리 팀·내 파일 폴더 — 내 파일 = 나, 팀 = 그 팀(구성원·대표·관리자). 회사 폴더 권한은 안 씀 */
async function scopeFolderKey(u: SessionUser, i: { scope?: string; teamId?: string }) {
  if (i.scope === 'mine') return { scope: 'mine' as const, teamId: null, ownerId: u.id };
  if (i.scope === 'team') return { scope: 'team' as const, teamId: await teamFor(u, i.teamId), ownerId: null };
  return null;
}
export async function createFolder(u: SessionUser, i: z.infer<typeof folderInput>) {
  denyDemo(u);
  await requireMenu(u, 'library', 'edit');
  if (i.scope !== 'mine') await requireLibraryManage(u); // #221 폴더 만들기 = 자료 정리(팀 폴더도) — 내 파일(나만 보는 곳)은 자기 정리
  const path = cleanFolder(i.path);
  if (!path) throw badRequest('폴더 이름을 입력하세요');
  const k = await scopeFolderKey(u, i);
  if (k) { await db()`insert into library_scope_folders (tenant, scope, team_id, owner_id, path, created_by) values (${tenantOf(u)}, ${k.scope}, ${k.teamId}, ${k.ownerId}, ${path}, ${u.id}) on conflict do nothing`; return { ok: true, path }; }
  await requireFolder(u, path, 'edit');
  await db()`insert into library_folders (tenant, path, created_by) values (${tenantOf(u)}, ${path}, ${u.id}) on conflict do nothing`;
  return { ok: true, path };
}
const under = (path: string) => [path, path + '/%'];
export async function renameFolder(u: SessionUser, i: z.infer<typeof folderRenameInput>, ip: string | null) {
  denyDemo(u);
  await requireMenu(u, 'library', 'edit');
  if (i.scope !== 'mine') await requireLibraryManage(u); // #221 이름 바꾸기·폴더 옮기기 = 자료 정리(내 파일은 자기 정리)
  const from = cleanFolder(i.from), to = cleanFolder(i.to);
  await requireHrPathEdit(u, from, to);
  if (!from || !to) throw badRequest('폴더를 고르세요');
  if (to === from || to.startsWith(from + '/')) throw badRequest('자기 안으로는 옮길 수 없습니다');
  const k = await scopeFolderKey(u, i);
  if (k) { // 292차: 내 파일 폴더 = 내 파일만, 팀 폴더 = 그 팀 파일(팀장·대표·관리자만 — 다른 사람 파일도 옮겨지므로)
    if (k.scope === 'team' && !isAdmin(u) && !(await db()`select 1 from team_members where team_id = ${k.teamId} and user_id = ${u.id} and is_lead`).length) throw forbidden('팀 폴더 이름은 팀장·관리자만 바꿀 수 있습니다');
    const sql = db(); const t = tenantOf(u); const [eq, like] = under(from); const re = (p: string) => to + p.slice(from.length);
    const own = k.scope === 'mine' ? sql`created_by = ${u.id}` : sql`team_id = ${k.teamId}`;
    const n = await sql.begin(async (tx) => {
      const files = await tx<{ id: string; folder: string }[]>`select id, folder from library_files where tenant = ${t} and deleted_at is null and scope = ${k.scope} and ${own} and (folder = ${eq} or folder like ${like})`;
      for (const f of files) await tx`update library_files set folder = ${re(f.folder)}, updated_at = now() where id = ${f.id}`;
      const ownF = k.scope === 'mine' ? tx`owner_id = ${u.id}` : tx`team_id = ${k.teamId}`;
      for (const r of await tx<{ path: string }[]>`select path from library_scope_folders where tenant = ${t} and scope = ${k.scope} and ${ownF} and (path = ${eq} or path like ${like})`)
        await tx`update library_scope_folders set path = ${re(r.path)} where tenant = ${t} and scope = ${k.scope} and ${ownF} and path = ${r.path}`;
      return files.length;
    });
    return { ok: true, moved: n };
  }
  await requireFolder(u, from, 'delete'); await requireFolder(u, to, 'edit');
  const sql = db(); const t = tenantOf(u); const [eq, like] = under(from);
  // 보이지 않는(등급 밖) 파일이 있으면 옮기지 않는다 — 남의 기밀 파일을 모르게 옮기는 일 방지
  const sc = await secCtx(u);
  const files = await sql<any[]>`select id, folder, security, created_by from library_files where tenant = ${t} and deleted_at is null and (folder = ${eq} or folder like ${like})`;
  if (files.some((f) => !canSeeSec(sc, u, f))) throw forbidden('이 폴더에 볼 수 없는 등급의 자료가 있어 옮길 수 없습니다 — 기밀 편집 권한자에게 요청하세요');
  const re = (p: string) => to + p.slice(from.length);
  await sql.begin(async (tx) => {
    for (const f of files) await tx`update library_files set folder = ${re(f.folder)}, updated_at = now() where id = ${f.id}`;
    for (const r of await tx<{ path: string }[]>`select path from library_folders where tenant = ${t} and (path = ${eq} or path like ${like})`)
      await tx`insert into library_folders (tenant, path, created_by) values (${t}, ${re(r.path)}, ${u.id}) on conflict do nothing`;
    await tx`delete from library_folders where tenant = ${t} and (path = ${eq} or path like ${like})`;
    await tx`insert into library_folders (tenant, path, created_by) values (${t}, ${to}, ${u.id}) on conflict do nothing`;
    for (const r of await tx<{ folder: string }[]>`select distinct folder from library_folder_perms where tenant = ${t} and (folder = ${eq} or folder like ${like})`)
      await tx`update library_folder_perms set folder = ${re(r.folder)} where tenant = ${t} and folder = ${r.folder}`;
    for (const r of await tx<{ folder: string }[]>`select folder from library_folder_security where tenant = ${t} and (folder = ${eq} or folder like ${like})`)
      await tx`update library_folder_security set folder = ${re(r.folder)} where tenant = ${t} and folder = ${r.folder}`;
    const { audit } = await import('./log');
    await audit(tx, u.id, 'library.folder_rename', null, null, { from, to, files: files.length }, ip);
  });
  return { ok: true, moved: files.length };
}
export async function deleteFolder(u: SessionUser, i: z.infer<typeof folderInput>) {
  denyDemo(u);
  // #221 폴더 지우기 = 삭제 단계 + 자료 정리(예전엔 팀의 빈 폴더는 누구나) · 내 파일의 빈 폴더는 자기 정리
  if (i.scope === 'mine') await requireMenu(u, 'library', 'edit');
  else { await requireMenu(u, 'library', 'delete'); await requireLibraryManage(u); }
  const path = cleanFolder(i.path);
  const k = await scopeFolderKey(u, i);
  if (i.withFiles) { // #289 안 자료를 휴지통으로 보낸 뒤 빈 폴더 지우기 — 지운 id 는 늘 돌려줌([되돌리기])
    const r = await trashFolderFiles(u, path, k);
    if (r.left || r.skipped.length) return { ok: false, ...r };
    try { await deleteFolder(u, { ...i, withFiles: false }); return { ok: true, ...r }; }
    catch (e: any) { return { ok: false, ...r, folderError: String(e?.message ?? '폴더를 지우지 못함') }; }
  }
  if (k) { // 292차: 빈 팀·내 파일 폴더만
    const sql = db(); const t = tenantOf(u); const [eq, like] = under(path);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int n from library_files where tenant = ${t} and deleted_at is null and scope = ${k.scope}
      and ${k.scope === 'mine' ? sql`created_by = ${u.id}` : sql`team_id = ${k.teamId}`} and (folder = ${eq} or folder like ${like})`;
    if (n) throw new HttpError(409, 'not_empty', `폴더 안에 자료가 ${n}개 있습니다. 먼저 옮기거나 지우세요`);
    await sql`delete from library_scope_folders where tenant = ${t} and scope = ${k.scope} and ${k.scope === 'mine' ? sql`owner_id = ${u.id}` : sql`team_id = ${k.teamId}`} and (path = ${eq} or path like ${like})`;
    return { ok: true };
  }
  await requireFolder(u, path, 'delete');
  const sql = db(); const t = tenantOf(u); const [eq, like] = under(path);
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int n from library_files where tenant = ${t} and deleted_at is null and (folder = ${eq} or folder like ${like})`;
  if (n) throw new HttpError(409, 'not_empty', `폴더 안에 자료가 ${n}개 있습니다. 먼저 옮기거나 지우세요`);
  await sql`delete from library_folders where tenant = ${t} and (path = ${eq} or path like ${like})`;
  return { ok: true };
}
/**
 * #289(데스크톱 12/10 — 폴더째 올리기로 프로그램 폴더 283건이 딸려 옴): 폴더 안 자료(하위 폴더 포함)를 한 번에 휴지통으로.
 * 파일마다 지우기 권한 검사(deleteLibraryFile 그대로) · 한 번에 500개까지(남으면 화면이 다시 부름) · 지운 id 를 돌려줘 [되돌리기]
 */
async function trashFolderFiles(u: SessionUser, path: string, k: Awaited<ReturnType<typeof scopeFolderKey>>) {
  const sql = db(); const t = tenantOf(u); const [eq, like] = under(path);
  const where = k ? sql`scope = ${k.scope} and ${k.scope === 'mine' ? sql`created_by = ${u.id}` : sql`team_id = ${k.teamId}`}` : sql`scope = 'company'`;
  const rows = await sql<{ id: string }[]>`select id from library_files where tenant = ${t} and deleted_at is null and ${where} and (folder = ${eq} or folder like ${like}) order by created_at limit 500`;
  const ids: string[] = []; const skipped: { id: string; reason: string }[] = [];
  for (const r of rows) { try { await deleteLibraryFile(u, r.id); ids.push(r.id); } catch (e: any) { skipped.push({ id: r.id, reason: String(e?.message ?? '실패') }); } }
  const [{ left }] = await sql<{ left: number }[]>`select count(*)::int left from library_files where tenant = ${t} and deleted_at is null and ${where} and (folder = ${eq} or folder like ${like})`;
  if (ids.length) { const { audit } = await import('./log'); await audit(sql, u.id, 'library.folder_trash', null, null, { folder: path, scope: k?.scope ?? 'company', files: ids.length }); }
  return { trashed: ids.length, ids, skipped: skipped.slice(0, 20), skippedCount: skipped.length, left: Math.max(0, left - skipped.length) };
}
export const restoreInput = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });
/** #289 방금 지운 자료 되돌리기 — 지운 본인이 하루 안에만(지울 때 권한 검사를 했으므로). 폴더 이름은 그대로 돌아옴 */
export async function restoreLibraryFiles(u: SessionUser, i: z.infer<typeof restoreInput>) {
  denyDemo(u);
  const sql = db();
  const r = await sql`update library_files set deleted_at = null, deleted_by = null where tenant = ${tenantOf(u)} and id = any(${i.ids}::uuid[])
    and deleted_by = ${u.id} and deleted_at > now() - interval '1 day'`;
  if (r.count) { const { audit } = await import('./log'); await audit(sql, u.id, 'library.restore', null, null, { files: r.count }); }
  return { restored: r.count };
}
/** 여러 파일 한 번에 옮기기 — 파일마다 기존 권한 검사, 못 옮긴 것은 이유와 함께 */
export async function moveFiles(u: SessionUser, i: z.infer<typeof moveInput>) {
  await requireMenu(u, 'library', 'edit');
  if (i.scope !== 'mine') await requireLibraryManage(u); // #221 옮기기 = 자료 정리 — 파일마다 건너뛰지 않고 처음부터 403(내 파일 안 옮기기는 자기 정리)
  const folder = cleanFolder(i.folder);
  const done: string[] = []; const skipped: { id: string; reason: string }[] = [];
  for (const id of i.ids) {
    try { await updateLibraryFile(u, id, { folder, ...(i.scope ? { scope: i.scope, teamId: i.teamId } : {}) }); done.push(id); } catch (e: any) { skipped.push({ id, reason: String(e?.message ?? '실패') }); }
  }
  const k = done.length ? await scopeFolderKey(u, i).catch(() => null) : null;
  if (folder && k) await db()`insert into library_scope_folders (tenant, scope, team_id, owner_id, path, created_by) values (${tenantOf(u)}, ${k.scope}, ${k.teamId}, ${k.ownerId}, ${folder}, ${u.id}) on conflict do nothing`;
  else if (folder && (!i.scope || i.scope === 'company')) await db()`insert into library_folders (tenant, path, created_by) values (${tenantOf(u)}, ${folder}, ${u.id}) on conflict do nothing`;
  return { moved: done.length, skipped };
}
/**
 * #230(데스크톱 12/05 — 현장 사진이 팀 폴더에 수십 장이라 한 장씩 [수정]으로 태그 넣기는 어려움): 고른 사진 여러 장에 '광고참고' 표시 넣기·빼기.
 * 권한은 태그 고치기와 같음(자료실 편집 + 자료 정리 + 그 자료를 정리할 수 있는 사람 · 회사 공통은 폴더 편집). 태그와 바꾼 때만 고침 —
 * '정리 필요'·AI 정리 제안은 그대로(사람이 폴더·태그를 확인한 게 아니므로). 사진(jpg·png·webp)이 아닌 것·기밀·내 파일(광고 참고 후보가 아님)은 건너뜀
 * #231(데스크톱 12/05 운영 확인 뒤 권고 — '보이는 자료 모두 선택' 뒤 한 번에 넣으면 얼굴 나온 사진·기밀 후보·비밀번호 화면 사진이 함께 들어감):
 * 표시를 넣을 때(on)는 ① 얼굴 · 동의 확인 사진 ② 기밀 후보(#197 옮긴 자료 · 이름·본문 규칙 제안을 아직 확인 안 함) ③ 이름·설명·사진 속 글자에 기밀 단어가 있는 사진도
 * 건너뛰고, 건너뛴 까닭(kind)을 돌려줘 화면이 까닭별 장수를 알림. 동의를 확인한 얼굴 사진은 그 사진의 [수정]에서 하나씩 태그를 넣음(사람이 한 장씩 보고 고르므로 막지 않음). 빼기(off)는 언제나 됨
 */
export type AdRefSkip = 'type' | 'conf' | 'mine' | 'skipmark' | 'faces' | 'cand' | 'word' | 'perm';
export const adRefInput = z.object({ ids: z.array(z.string().uuid()).min(1).max(200), on: z.boolean() });
export async function adRefFiles(u: SessionUser, i: z.infer<typeof adRefInput>) {
  await requireMenu(u, 'library', 'edit');
  await requireLibraryManage(u); // 처음부터 403 — 파일마다 건너뛰지 않음
  const { PHOTO_MIME, markedSkip } = await import('./mktPhotos');
  const { LOOK_TAG } = await import('./mktAutoVisual');
  const sql = db();
  const isRef = (t: string) => String(t).replace(/\s+/g, '') === LOOK_TAG;
  const words = i.on ? await confWords(tenantOf(u)) : [];
  const skip = (kind: AdRefSkip, msg: string) => Object.assign(badRequest(msg), { kind });
  const done: string[] = []; const skipped: { id: string; kind: AdRefSkip; reason: string }[] = [];
  for (const id of [...new Set(i.ids)]) {
    try {
      const f = await loadLibraryFile(u, id, 'meta');
      if (!PHOTO_MIME.includes(String(f.mime_type))) throw skip('type', '사진(jpg·png·webp)만 광고 참고로 표시할 수 있습니다');
      if (f.effective_security === 'confidential' || f.security === 'confidential') throw skip('conf', '기밀 자료는 광고 참고로 쓰지 않습니다');
      if (f.scope === 'mine') throw skip('mine', '내 파일은 광고 참고 후보가 아닙니다 — 회사 전체이나 부서·팀 폴더로 옮긴 뒤 표시해 주세요');
      if (i.on && markedSkip(f.tags)) throw skip('skipmark', "'쓰지않음' 표시가 있는 사진입니다 — 그 표시를 먼저 빼 주세요");
      await assertManageFile(u, f);
      if (f.created_by !== u.id && (f.scope ?? 'company') === 'company') await requireFolder(u, f.folder, 'edit');
      if (i.on) { // #231 여러 장 한 번에 넣을 때만 — 사람이 한 장씩 볼 사진
        const v = (f.vision && typeof f.vision === 'object' ? f.vision : {}) as { faces?: boolean; text?: string; caption?: string };
        if (v.faces === true) throw skip('faces', "얼굴이 나온 사진입니다 — 촬영·게시 동의를 확인했다면 그 사진의 [수정]에서 '광고참고' 태그를 하나씩 넣어 주세요");
        // #235(대표 12/05 저녁 '현장사진은 허용합니다 — 검수 때 시안에서 보고 문제 있으면 얘기') = #231 1) (가): 옮기면서 붙은 '기밀 후보' 표시만 있는 사진은 넣음.
        // 이름·본문 규칙이 기밀로 제안한 것(아직 확인 안 함)·얼굴·기밀 단어는 그대로 건너뜀
        if (f.security_suggested === 'confidential' && !f.security_confirmed) throw skip('cand', "규칙이 '기밀'로 제안한 자료입니다 — 대표가 등급을 확인한 뒤 표시해 주세요");
        if (ruleSecurity(`${f.title ?? ''} ${f.file_name ?? ''} ${f.description ?? ''} ${v.text ?? ''} ${v.caption ?? ''}`, words)) throw skip('word', '이름·설명이나 사진 속 글자에 기밀 단어(비밀번호·계좌 등)가 있어 광고 참고로 쓰지 않습니다');
      }
      const cur: string[] = f.tags ?? [];
      const has = cur.some(isRef);
      if (i.on === has) { done.push(id); continue; } // 이미 그 상태
      const tags = i.on ? [...cur, LOOK_TAG] : cur.filter((t) => !isRef(t));
      await sql`update library_files set tags = ${tags}, updated_at = now() where id = ${id} and tenant = ${tenantOf(u)}`;
      await (await import('./log')).audit(sql, u.id, 'library.adref_set', 'library_file', id, { on: i.on }, null);
      done.push(id);
    } catch (e: any) { skipped.push({ id, kind: (e?.kind as AdRefSkip) ?? 'perm', reason: String(e?.message ?? '실패') }); }
  }
  return { done: done.length, skipped };
}

/**
 * V38 4: 업무에 올린 파일을 자료실에도 자동 등록 — 같은 파일 하나(storage_key 공유, 복사 없음), 폴더 = 프로젝트 이름 또는 "업무 첨부/연-월",
 * 등급은 이름 규칙(기밀 단어면 기밀, 아니면 내부), 그 업무를 볼 수 있는 사람만 자료실에서도 보임. 회사 설정으로 끌 수 있음(기본 켬).
 * 자료실에서 고른 파일을 첨부한 경우(이미 자료실에 있음)·링크는 건너뜀. 실패해도 첨부 자체는 그대로.
 */
export async function registerTaskAttachment(u: SessionUser, a: { id: string; task_id: string | null; storage_key: string | null; file_name: string; mime_type: string; source: string }, size: number, opt: { force?: boolean } = {}) {
  if (!a.task_id || !a.storage_key || a.source === 'library') return null;
  const sql = db();
  const t = tenantOf(u);
  const [ten] = await sql<{ on: boolean }[]>`select attach_to_library as on from tenants where id = ${t}`;
  if (ten && !ten.on && !opt.force) return null; // 332차 [자료실로]: 사람이 고른 것은 자동 등록이 꺼져 있어도 등록
  const [dup] = await sql`select 1 from library_files where tenant = ${t} and storage_key = ${a.storage_key} limit 1`;
  if (dup) return null;
  const [task] = await sql<{ title: string; project: string | null }[]>`select t.title, p.name as project from tasks t left join projects p on p.id = t.project_id where t.id = ${a.task_id}`;
  if (!task) return null;
  const home = await taskFileHome(t, a.task_id, sql); // #251: 업무의 부서·팀 → 없으면 본사 → 본사도 없으면 회사 전체
  const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit' }).format(new Date());
  const folder = cleanFolder(task.project ? `업무 첨부/${task.project}` : `업무 첨부/${month}`);
  const title = a.file_name.replace(/\.[^.]+$/, '').slice(0, 200) || a.file_name;
  // 등급(V34-C5): 이름 규칙이 기밀이면 기밀로 저장 → 기밀 권한 없는 사람은 자료실 목록에서 안 보임(관리자가 내리기).
  // 업무 화면 첨부는 이 행의 등급과 무관하게 기존 규칙(storageSecurity 가 task_attach 행을 보지 않음)
  const suggested = ruleSecurity(`${a.file_name} ${task.title}`, await confWords(t));
  const security = suggested ?? 'internal';
  // #244 D 11번(데스크톱 12/08): 부서·팀이 정해진 업무의 첨부는 그 부서·팀 자료실(뿌리)의 '업무 첨부' 폴더로 — 팀 없는 업무는 지금처럼 회사 전체.
  //   어느 쪽이든 그 업무를 볼 수 있는 사람만 봄(목록 taskOk·상세 loadTaskForUser)
  const [f] = await sql<{ id: string }[]>`insert into library_files (tenant, folder, title, file_name, mime_type, size_bytes, storage_key, upload_status, tags, description, source, created_by, task_id, security, security_suggested, scope, team_id)
    values (${t}, ${folder}, ${title}, ${a.file_name}, ${a.mime_type}, ${size}, ${a.storage_key}, 'ready', ${['업무 첨부']}, ${`업무: ${task.title}`}, 'task_attach', ${u.id}, ${a.task_id}, ${security}, ${suggested},
      ${home.scope}, ${home.teamId})
    returning id`;
  return f.id;
}
/** 회사 설정: 업무 첨부 자료실 자동 등록 켜기/끄기 */
export async function getAttachToLibrary(u: SessionUser) {
  const [r] = await db()<{ on: boolean; w: string | null }[]>`select attach_to_library as on, conf_words as w from tenants where id = ${tenantOf(u)}`;
  return { on: r?.on ?? true, confWords: await confWords(tenantOf(u)), confWordsDefault: !r?.w?.trim(), defaults: DEFAULT_CONF_WORDS };
}
/** 업무 첨부 자료실 자동 저장 켜기/끄기 · 기밀 이름 규칙 단어(빈 목록 = 기본) — 회사 정보·디자인 편집 권한 */
export async function setAttachToLibrary(u: SessionUser, i: { on?: boolean; confWords?: string[] | null }) {
  const { requireAnyMenu } = await import('./menuPerms');
  await requireAnyMenu(u, ['company', 'ops'], 'edit');
  const sql = db();
  if (i.on !== undefined) await sql`update tenants set attach_to_library = ${i.on} where id = ${tenantOf(u)}`;
  if (i.confWords !== undefined) {
    const list = (i.confWords ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 200);
    await sql`update tenants set conf_words = ${list.length ? list.join(', ') : null} where id = ${tenantOf(u)}`;
  }
  return getAttachToLibrary(u);
}

/**
 * #244 C 8번(데스크톱 12/08): 부서·팀 뿌리마다 '아래 부서·팀도 이 자료 보기' 켜고 끄기 — 대표·관리자만, 바꿀 때마다 감사 기록.
 * 기본 꺼짐(지금 동작). 켜도 보기만 · 기밀 자료·격리 팀·내 파일·보관함은 그대로 막힘 · 옆 부서는 안 보임(위 단위의 아래 구성원만)
 */
export const downViewInput = z.object({ teamId: z.string().uuid(), on: z.boolean() });
export async function setDownView(u: SessionUser, i: z.infer<typeof downViewInput>, ip: string | null) {
  denyDemo(u);
  if (!isAdmin(u)) throw forbidden('대표·관리자만 바꿀 수 있습니다');
  const sql = db();
  const [t] = await sql<{ id: string; name: string; isolated: boolean; archived: boolean; library_down_view: boolean }[]>`
    select id, name, isolated, archived, library_down_view from teams where id = ${i.teamId} and tenant = ${tenantOf(u)}`;
  if (!t) throw notFound('부서·팀이 없습니다');
  if (t.archived) throw badRequest('보관한 부서·팀은 바꿀 수 없습니다');
  if (t.isolated && i.on) throw badRequest('격리 팀(회사 안의 작은 회사) 자료는 아래 단위에도 열지 않습니다');
  if (t.library_down_view === i.on) return { ok: true, on: i.on, changed: false };
  const [{ n }] = await sql<{ n: number }[]>`with recursive d as (select id from teams where parent_id = ${t.id} union select c.id from teams c join d on c.parent_id = d.id)
    select count(distinct m.user_id)::int n from team_members m join teams x on x.id = m.team_id where m.team_id in (select id from d) and not x.archived`;
  await sql.begin(async (tx) => {
    await tx`update teams set library_down_view = ${i.on} where id = ${t.id}`;
    const { audit } = await import('./log');
    await audit(tx as unknown as typeof sql, u.id, 'library.down_view', 'team', t.id, { name: t.name, on: i.on, lowerPeople: n }, ip);
  });
  return { ok: true, on: i.on, changed: true, lowerPeople: n };
}

/**
 * #244 D 12번(데스크톱 12/08): 회사 전체에 있는 예전 업무 첨부를 업무의 부서·팀 자료실로 옮길 계획 — 숫자만(아무것도 바꾸지 않음).
 * 옮기기는 대표 승인(D-43) 뒤 따로. 대표·관리자만. 부서·팀 없는 업무의 첨부는 그대로 두는 수로 따로 셈.
 */
export async function attachMovePlan(u: SessionUser) {
  if (!isAdmin(u)) throw forbidden('대표·관리자만 볼 수 있습니다');
  const sql = db();
  const rows = await sql<{ team_id: string | null; name: string | null; archived: boolean | null; n: number }[]>`
    select tm.id as team_id, tm.name, tm.archived, count(*)::int n from library_files f join tasks t on t.id = f.task_id
      left join teams tm on tm.id = t.team_id and tm.tenant = ${tenantOf(u)}
    where f.tenant = ${tenantOf(u)} and f.deleted_at is null and f.scope = 'company' and f.source = 'task_attach'
    group by tm.id, tm.name, tm.archived order by n desc, tm.name`;
  const teams = rows.filter((r) => r.team_id && !r.archived).map((r) => ({ teamId: r.team_id!, name: r.name!, n: r.n }));
  const stay = rows.filter((r) => !r.team_id || r.archived).reduce((a, r) => a + r.n, 0);
  const [{ gone }] = await sql<{ gone: number }[]>`select count(*)::int gone from library_files f where f.tenant = ${tenantOf(u)} and f.deleted_at is null
    and f.scope = 'company' and f.source = 'task_attach' and not exists (select 1 from tasks t where t.id = f.task_id)`;
  // #244 후속(데스크톱 12/08 나): 위 숫자는 '업무에서 온 자료' 전체 — 사람이 다른 폴더로 옮긴 것도 있어 '업무 첨부' 폴더 수와 다를 수 있다. 폴더별로 나눠 보여 줌
  const byFolder = await sql<{ top: string; n: number }[]>`
    select case when f.folder = '업무 첨부' or f.folder like '업무 첨부/%' then '' else coalesce(nullif(split_part(f.folder, '/', 1), ''), '맨 위') end as top, count(*)::int n
      from library_files f where f.tenant = ${tenantOf(u)} and f.deleted_at is null and f.scope = 'company' and f.source = 'task_attach'
    group by 1 order by n desc, top`;
  const inFolder = byFolder.find((r) => r.top === '')?.n ?? 0;
  const others = byFolder.filter((r) => r.top !== '').map((r) => ({ folder: r.top, n: r.n }));
  return { total: teams.reduce((a, r) => a + r.n, 0) + stay + gone, move: teams, moveTotal: teams.reduce((a, r) => a + r.n, 0), stay, gone,
    inFolder, others, othersTotal: others.reduce((a, r) => a + r.n, 0) };
}

/**
 * #251(대표 12/08 "지금 직원전체 파일은 비워둡니다 모든파일은 본사에만 보관합니다"): 업무 공간 '회사 전체' 자료를 본사로 한 번에 옮김 — 대표·관리자만.
 * 폴더 이름은 그대로, 등급은 #191 규칙(회사 폴더 등급을 파일 등급에 남김 — 내리지 않음). 지운 자료(휴지통)도 함께 옮겨 되살려도 회사 전체로 돌아오지 않음.
 * 파일마다 감사 기록 library.scope_set(batch 번호·예전 등급) — 같은 batch 를 undo 로 넘기면 그대로 되돌림(그 사이 사람이 다시 옮긴 파일은 건드리지 않음).
 * dryRun = 숫자만(아무것도 안 바꿈).
 */
export const companyToHqInput = z.object({ dryRun: z.boolean().optional(), undo: z.string().uuid().optional() });
export async function moveCompanyToHq(u: SessionUser, i: z.infer<typeof companyToHqInput>, ip: string | null) {
  denyDemo(u);
  if (!isAdmin(u)) throw forbidden('대표·관리자만 옮길 수 있습니다');
  const sql = db();
  const t = tenantOf(u);
  const hq = await hqUnitId(t, sql);
  if (!hq) throw badRequest('본사 단위가 없습니다 — 조직도에서 본사를 먼저 정해 주세요');
  const count = async () => {
    const [r] = await sql<{ company: number; companyTrash: number; hq: number }[]>`select
      count(*) filter (where scope = 'company' and deleted_at is null)::int company, count(*) filter (where scope = 'company' and deleted_at is not null)::int "companyTrash",
      count(*) filter (where scope = 'team' and team_id = ${hq} and deleted_at is null)::int hq
      from library_files where tenant = ${t} and space = 'work' and upload_status = 'ready'`;
    return r;
  };
  const before = await count();
  if (i.undo) {
    const logs = await sql<{ id: string; prev: Security }[]>`select a.target_id as id, a.detail->>'prevSecurity' as prev from audit_logs a
      where a.action = 'library.scope_set' and a.detail->>'batch' = ${i.undo} and a.detail->>'to' = 'team' and a.tenant = ${t}`;
    if (!logs.length) throw notFound('되돌릴 옮기기 기록이 없습니다');
    if (i.dryRun) return { ok: true, dryRun: true, undo: true, n: logs.length, before };
    const batch = crypto.randomUUID();
    const done = await sql.begin(async (tx) => {
      const rows = await tx<{ id: string }[]>`update library_files f set scope = 'company', team_id = null, security = x.prev, updated_at = now()
        from unnest(${logs.map((l) => l.id)}::uuid[], ${logs.map((l) => l.prev ?? 'internal')}::text[]) as x(id, prev)
        where f.id = x.id and f.tenant = ${t} and f.scope = 'team' and f.team_id = ${hq} returning f.id`;
      if (rows.length) await tx`insert into audit_logs (actor_id, action, target_type, target_id, detail, ip, tenant)
        select ${u.id}, 'library.scope_set', 'library_file', x.id::text, jsonb_build_object('from', 'team', 'to', 'company', 'teamId', ${hq}::text, 'batch', ${batch}::text, 'undoOf', ${i.undo ?? null}::text), ${ip}, ${t}
        from unnest(${rows.map((r) => r.id)}::uuid[]) as x(id)`;
      return rows.length;
    });
    return { ok: true, undo: true, n: done, skipped: logs.length - done, batch, before, after: await count() };
  }
  const rows = await sql<{ id: string; folder: string; security: Security }[]>`select id, folder, security from library_files
    where tenant = ${t} and space = 'work' and scope = 'company'`;
  if (i.dryRun) return { ok: true, dryRun: true, n: rows.length, before, hqTeamId: hq };
  if (!rows.length) return { ok: true, n: 0, before, after: before };
  const sc = await secCtx(u);
  const next = rows.map((r) => maxSec(r.security, folderSec(sc, r.folder)));
  const batch = crypto.randomUUID();
  const n = await sql.begin(async (tx) => {
    const moved = await tx<{ id: string }[]>`update library_files f set scope = 'team', team_id = ${hq}, security = x.sec, updated_at = now()
      from unnest(${rows.map((r) => r.id)}::uuid[], ${next}::text[]) as x(id, sec)
      where f.id = x.id and f.tenant = ${t} and f.scope = 'company' returning f.id`;
    await tx`insert into audit_logs (actor_id, action, target_type, target_id, detail, ip, tenant)
      select ${u.id}, 'library.scope_set', 'library_file', x.id::text,
        jsonb_build_object('from', 'company', 'to', 'team', 'teamId', ${hq}::text, 'batch', ${batch}::text, 'prevSecurity', x.prev, 'security', x.sec, 'bulk', 'company_to_hq'), ${ip}, ${t}
      from unnest(${rows.map((r) => r.id)}::uuid[], ${rows.map((r) => r.security)}::text[], ${next}::text[]) as x(id, prev, sec)
      where x.id = any(${moved.map((m) => m.id)}::uuid[])`;
    return moved.length;
  });
  return { ok: true, n, batch, raised: rows.filter((r, k) => next[k] !== r.security).length, before, after: await count() };
}
