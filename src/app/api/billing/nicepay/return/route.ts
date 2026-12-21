import { NextResponse, type NextRequest } from 'next/server';
import { handleReturn } from '@/lib/billing';
import { logError } from '@/lib/log';

/** 나이스페이 결제창 인증 응답(브라우저 POST, 나이스페이 출처) → 승인 → 결제 화면으로 */
export async function POST(req: NextRequest) {
  const base = process.env.APP_URL || req.nextUrl.origin;
  try {
    const r = await handleReturn(await req.text());
    // V32 1: 결제 시험 회사 결제는 플랫폼 결제 시험 화면(자동 확인)으로
    if ('test' in r && r.test) return NextResponse.redirect(`${base}/platform?tab=paytest&check=${r.paymentId}${r.ok ? '' : `&payfail=${encodeURIComponent(r.msg ?? '결제 실패')}`}`, 303);
    return NextResponse.redirect(`${base}/admin/usage?${new URLSearchParams(r.ok ? ('vbank' in r && r.vbank ? { vbank: r.msg ?? '' } : { paid: '1' }) : { payfail: r.msg ?? '결제 실패' })}`, 303);
  } catch (e) {
    await logError('nicepay-return', e);
    return NextResponse.redirect(`${base}/admin/usage?payfail=${encodeURIComponent('결제 처리 중 오류가 났습니다. 결제 내역을 확인하거나 문의해 주세요.')}`, 303); // 12/21: 내부 오류 원문을 주소(방문 기록)에 싣지 않음 — 원문은 logError
  }
}
