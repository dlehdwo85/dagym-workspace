import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handler, body, clientIp } from '@/lib/api';
import { sessionCookie } from '@/lib/auth';
import { consumeTestLoginLink } from '@/lib/testLogin';

/** #192 시험 회사 1회용 로그인 링크 쓰기(로그인 안 한 사람도 부름) — 토큰은 화면이 주소 # 조각에서 읽어 본문으로 보냄. 세션은 '로그인 유지 끔'(브라우저를 닫으면 끝) */
export const POST = handler(async ({ req }) => {
  const { token } = await body(req, z.object({ token: z.string().trim().min(20, '링크가 올바르지 않습니다').max(200) }));
  const { token: session, maxAge } = await consumeTestLoginLink(token, clientIp(req), req.headers.get('user-agent'));
  const res = NextResponse.json({ ok: true });
  res.cookies.set(sessionCookie(session, maxAge));
  return res;
}, { public: true });
