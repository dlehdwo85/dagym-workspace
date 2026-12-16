import { z } from 'zod';
import { db } from './db';
import { loadTaskForUser } from './access';
import { loadTaskOrBatchMate } from './taskBatch';
import { loadEvent } from './events';
import { badRequest, forbidden, notFound } from './errors';
import { activity } from './log';
import { assertFileSize, uploadTargetFor } from './storage';
import { tenantOf, type SessionUser } from './types';
import { zDate, zUuid } from './api';

export const attachmentInput = z.object({
  taskId: zUuid.optional(),
  eventId: zUuid.optional(),
  kind: z.enum(['file', 'link']),
  url: z.string().url().max(2000).optional(),
  fileName: z.string().trim().min(1).max(200).optional(),
  mimeType: z.string().max(100).optional(),
  size: z.number().int().positive().optional(),
  docTitle: z.string().max(200).optional(),
  docVersion: z.string().max(50).optional(),
  docBaseDate: zDate.optional(),
  docOwner: z.string().max(100).optional(),
  source: z.enum(['upload', 'google_drive', 'chatgpt', 'notion', 'web', 'other']).optional(),
  capturedAt: z.string().datetime({ offset: true }).optional(),
  /** 332차(대표 11/02 16:1x ⑤): 같은 업무·일정에 같은 이름·크기 파일이 이미 있으면 올리지 않고 그 첨부를 돌려줌(duplicate: true) */
  skipDuplicate: z.boolean().optional(),
});

const BLOCKED_EXT = /\.(exe|bat|cmd|com|msi|scr|ps1|vbs|jar|apk|ipa|dll|sh)$/i;

export async function assertAttachTarget(u: SessionUser, taskId?: string | null, eventId?: string | null, need: 'view' | 'edit' = 'edit') {
  if (!!taskId === !!eventId) throw badRequest('업무 또는 일정 중 하나에 첨부해야 합니다');
  if (taskId) {
    // #794 '각자 1건씩' 묶음: 같이 받은 다른 업무를 볼 수 있으면 첨부 보기·내려받기만(올리기·지우기·고치기는 그 업무 사람만)
    if (need === 'view') { const r = await loadTaskOrBatchMate(u, taskId); if (r.mate) return { perms: { edit: false, manage: false } }; }
    const { perms } = await loadTaskForUser(u, taskId);
    // V14 50: 업무를 볼 수 있는 사람은 첨부 올리기 가능, 남이 올린 첨부 삭제는 요청자·담당자만
    void need;
    return { perms: { edit: true, manage: perms.edit } };
  }
  const { perms } = await loadEvent(u, eventId!);
  if (need === 'edit' && !(perms.edit || perms.attendee)) throw forbidden();
  return { perms: { edit: perms.edit || perms.attendee, manage: perms.edit } };
}

export function detectSource(url: string): 'google_drive' | 'chatgpt' | 'notion' | 'web' {
  const h = new URL(url).hostname;
  if (/(^|\.)drive\.google\.com$|(^|\.)docs\.google\.com$/.test(h)) return 'google_drive';
  if (/(^|\.)chatgpt\.com$|(^|\.)openai\.com$/.test(h)) return 'chatgpt';
  if (/(^|\.)notion\.(so|site)$/.test(h)) return 'notion';
  return 'web';
}

export async function createAttachment(u: SessionUser, i: z.infer<typeof attachmentInput>) {
  await assertAttachTarget(u, i.taskId, i.eventId);
  const sql = db();
  if (i.kind === 'link') {
    if (!i.url || !/^https?:\/\//i.test(i.url)) throw badRequest('http(s) 링크만 첨부할 수 있습니다');
    const source = i.source && i.source !== 'upload' ? i.source : detectSource(i.url);
    const [a] = await sql<{ id: string }[]>`insert into attachments (task_id, event_id, kind, url, doc_title, doc_version, doc_base_date, doc_owner, source, created_by)
      values (${i.taskId ?? null}, ${i.eventId ?? null}, 'link', ${i.url}, ${i.docTitle ?? i.url}, ${i.docVersion ?? null},
        ${i.docBaseDate ?? null}, ${i.docOwner ?? null}, ${source}, ${u.id}) returning id`;
    await activity(sql, i.taskId ? 'task' : 'event', (i.taskId ?? i.eventId)!, u.id, 'link_attached', { title: i.docTitle ?? i.url, url: i.url });
    if (i.taskId) await (await import('./taskBatch')).notifyTaskFile(sql, u, i.taskId, i.docTitle ?? i.url, a.id).catch(() => {}); // #794
    return { id: a.id };
  }
  if (!i.fileName || !i.size) throw badRequest('파일 이름과 크기가 필요합니다');
  await assertFileSize(tenantOf(u), i.size); // #1128: 회사 설정(기본 2GB, 영상 포함 같은 값)
  if (BLOCKED_EXT.test(i.fileName)) throw badRequest('실행 파일은 첨부할 수 없습니다');
  // 332차(대표 11/02 16:1x ⑤ · 로컬: 30장 제한으로 나눠 올리다 같은 사진 21장이 두 번 올라감): 같은 이름·크기 파일이 이미 있으면 다시 안 올림
  if (i.skipDuplicate) {
    const [dup] = await sql<{ id: string }[]>`select id from attachments where ${i.taskId ? sql`task_id = ${i.taskId}` : sql`event_id = ${i.eventId!}`} and deleted_at is null
      and kind = 'file' and upload_status = 'ready' and file_name = ${i.fileName} and size_bytes = ${i.size} order by created_at limit 1`;
    if (dup) return { id: dup.id, duplicate: true as const };
  }
  await (await import('./plans')).assertStorage(u, i.size); // V10 회사 저장공간 한도
  const safe = i.fileName.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-120);
  const mime = i.mimeType || 'application/octet-stream';
  const [a] = await sql<{ id: string }[]>`insert into attachments (task_id, event_id, kind, file_name, mime_type, size_bytes, upload_status,
      doc_title, doc_version, doc_base_date, doc_owner, source, created_by, captured_at)
    values (${i.taskId ?? null}, ${i.eventId ?? null}, 'file', ${i.fileName}, ${mime}, ${i.size}, 'pending',
      ${i.docTitle ?? i.fileName}, ${i.docVersion ?? null}, ${i.docBaseDate ?? null}, ${i.docOwner ?? null}, ${i.source ?? 'upload'}, ${u.id}, ${i.capturedAt ?? null})
    returning id`;
  const key = `att/${new Date().toISOString().slice(0, 7)}/${a.id}/${safe}`;
  await sql`update attachments set storage_key = ${key} where id = ${a.id}`;
  return { id: a.id, upload: await uploadTargetFor(key, mime, i.size) }; // #109: 20MB 넘으면 조각 업로드
}

/** 이 첨부가 자료실 인사 자료에서 왔는가 — 판정은 DB 함수 attach_from_hr(334) 한 곳: 고친 판·PDF 원본·같은 파일을 다시 붙인 첨부까지 따라감, 지운 원본도 봄 */
export async function attachFromHr(tenant: string, a: { id: string }) {
  const [r] = await db()<{ hr: boolean }[]>`select attach_from_hr(${tenant}, ${a.id}::uuid) as hr`;
  return !!r?.hr;
}
/** 자료실 행이 인사 첨부에서 왔는가 — 편집 문서(doc_id)·자료실에 등록한 첨부 사본(같은 파일). 판정은 DB 함수 lib_from_hr_attach(334) */
export async function libFromHrAttach(tenant: string, f: { id: string; source?: string | null; storage_key?: string | null }) {
  const [r] = await db()<{ hr: boolean }[]>`select lib_from_hr_attach(${tenant}, ${f.id}::uuid, ${f.source ?? null}, ${f.storage_key ?? null}) as hr`;
  return !!r?.hr;
}
export async function hrAttachBlocked(u: SessionUser, a: { id: string; pdf_of?: string | null }) {
  if (!(await attachFromHr(tenantOf(u), a))) return false;
  return !(await (await import('./library')).canSeeHrFiles(u));
}
export async function loadAttachment(u: SessionUser, id: string, need: 'view' | 'edit' = 'view') {
  const [a] = await db()`select * from attachments where id = ${id} and deleted_at is null`;
  if (!a) throw notFound('첨부가 없습니다');
  const t = await assertAttachTarget(u, a.task_id, a.event_id, need === 'edit' ? 'view' : 'view');
  // 대표 12/17(Codex PR 리뷰): 자료실 인사 자료에서 온 첨부는 업무를 볼 수 있어도 인사 권한(보기 이상)이 있어야 엶·내려받음(권한을 거두면 바로 막힘)
  if (await hrAttachBlocked(u, a as { id: string; pdf_of?: string | null })) throw notFound('첨부가 없습니다');
  return { a, perms: t.perms };
}
