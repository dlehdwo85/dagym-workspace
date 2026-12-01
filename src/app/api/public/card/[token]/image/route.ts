import { NextResponse, type NextRequest } from 'next/server';
import { cardPng, loadCard } from '@/lib/bizCard';

export const runtime = 'nodejs';

/** 12/01 문자 명함: 명함 그림(문자앱 미리보기·안드로이드 앱 문자 첨부) — 로그인 없음, 서명된 주소만 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  try {
    const png = await cardPng(await loadCard(token));
    return new NextResponse(new Uint8Array(png), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600', 'content-disposition': 'inline; filename="card.png"', 'x-robots-tag': 'noindex', 'access-control-allow-origin': '*' } }); // 앱(WebView)이 문자 첨부용으로 받아 감
  } catch { return new NextResponse('not found', { status: 404 }); }
}
