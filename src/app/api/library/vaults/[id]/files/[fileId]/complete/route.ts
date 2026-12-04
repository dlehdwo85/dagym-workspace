import { z } from 'zod';
import { handler, body, clientIp } from '@/lib/api';
import { completeVaultFile } from '@/lib/vault';

export const maxDuration = 120; // 올린 뒤 본문 글자 뽑기(서버 안에서만 — AI 자동 분류는 하지 않음)
export const POST = handler<{ id: string; fileId: string }>(async ({ req, user, params }) => {
  const b = await body(req, z.object({ uploadId: z.string().max(400).optional() }).default({})).catch(() => ({ uploadId: undefined as string | undefined }));
  return completeVaultFile(user, params.id, params.fileId, b.uploadId, clientIp(req));
});
