import { handler } from '@/lib/api';
import { notFound } from '@/lib/errors';
import { referenceImage } from '@/lib/mktReference';

/** 비공개 레퍼런스 그림(이 회사 마케팅 공간 사람만) — 공개 주소 없음 */
export const GET = handler<{ id: string; n: string }>(async ({ user, params }) => {
  const n = Number(params.n); if (!Number.isInteger(n) || n < 0 || n > 2) throw notFound('그 그림이 없습니다');
  const jpg = await referenceImage(user, params.id, n);
  return new Response(new Uint8Array(jpg), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=600' } });
});
