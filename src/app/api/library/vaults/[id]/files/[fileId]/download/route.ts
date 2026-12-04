import { NextResponse } from 'next/server';
import { handler, clientIp } from '@/lib/api';
import { vaultDownload } from '@/lib/vault';

/** ?inline=1 창 안에서 보기(사진·영상·PDF) · ?json=1 이동 대신 주소만. 내려받기를 막은 보관함은 관리자 말고는 403 */
export const GET = handler<{ id: string; fileId: string }>(async ({ req, user, params }) => {
  const p = req.nextUrl.searchParams;
  const abs = new URL(await vaultDownload(user, params.id, params.fileId, p.get('inline') === '1', clientIp(req)), req.nextUrl.origin).toString();
  return p.get('json') === '1' ? { url: abs } : NextResponse.redirect(abs, 302);
});
