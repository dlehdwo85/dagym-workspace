import { NextResponse, type NextRequest } from 'next/server';
import { createSession, sessionCookie } from '@/lib/auth';
import { clientIp } from '@/lib/api';
import { HttpError } from '@/lib/errors';
import { exchangeHandoff, exchangeInput } from '@/lib/oauth';

/** 앱 소셜 로그인 복귀: 1회용 표 + 앱이 보관한 검증값 → 이 WebView 에 세션 쿠키 */
export async function POST(req: NextRequest) {
  // 12/21 보안 강화(로그인 바꿔치기 막기): 남의 사이트가 몰래 보낸 양식으로 공격자 계정 세션을 심지 못하게 — 같은 사이트 화면의 JSON 요청만
  const origin = req.headers.get('origin'); const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  let sameSite = false; try { sameSite = !!origin && (new URL(origin).host === host || (!!process.env.APP_URL && new URL(origin).host === new URL(process.env.APP_URL).host)); } catch { /* 이상한 Origin */ }
  if (!sameSite || !(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return NextResponse.json({ error: { code: 'forbidden', message: '허용되지 않은 요청입니다' } }, { status: 403 });
  try {
    const i = exchangeInput.parse(await req.json());
    const r = await exchangeHandoff(i);
    const { token, maxAge } = await createSession(r.userId, r.client, req.headers.get('user-agent'), { ip: clientIp(req), mfaPending: r.mfa });
    const res = NextResponse.json({ ok: true, mfa: r.mfa });
    res.cookies.set(sessionCookie(token, r.mfa ? 600 : maxAge));
    console.info('[oauth] 앱 넘겨받기 성공', r.client); // #1107: 앱이 표를 받았는지(사람 정보 없음)
    return res;
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : '로그인 정보를 확인하지 못했습니다. 다시 시도해 주세요.';
    console.warn('[oauth] 앱 넘겨받기 실패', e instanceof HttpError ? e.code : 'error', msg.slice(0, 60)); // 만료·검증값 다름·한 번 쓴 표
    return NextResponse.json({ error: { code: 'bad_request', message: msg } }, { status: 400 });
  }
}
