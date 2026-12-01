import { NextResponse, type NextRequest } from 'next/server';
import { cardVcf, loadCard } from '@/lib/bizCard';

/** 12/01 문자 명함: [연락처 저장] — vCard(.vcf) */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  try {
    const c = await loadCard(token);
    const name = encodeURIComponent(`${c.name}${c.company ? ` ${c.company}` : ''}.vcf`);
    return new NextResponse(cardVcf(c), { headers: { 'content-type': 'text/vcard; charset=utf-8', 'content-disposition': `attachment; filename="card.vcf"; filename*=UTF-8''${name}`, 'cache-control': 'private, max-age=300', 'x-robots-tag': 'noindex' } });
  } catch { return new NextResponse('not found', { status: 404 }); }
}
