import { NextResponse } from 'next/server';
import { handler, body, clientIp } from '@/lib/api';
import { JOIN_COOKIE, joinCookie, joinCookieIds, joinInfo, joinInput, requestJoin } from '@/lib/joinLinks';

/** #1176 회사 초대 링크(로그인 없이) — GET 회사 이름·쓸 수 있는지(+#214 이 기기에서 한 신청) · POST 이메일로 합류 신청(확인 메일 → 관리자 승인) */
export const GET = handler<{ token: string }>(async ({ req, params }) => joinInfo(params.token, joinCookieIds(req.cookies.get(JOIN_COOKIE)?.value)), { public: true });
export const POST = handler<{ token: string }>(async ({ req, params }) => {
  const out = await requestJoin(params.token, await body(req, joinInput), clientIp(req));
  const res = NextResponse.json(out);
  // #214 같은 기기에서 다시 열면 '이미 신청했습니다' — 신청 번호만 서명해 남김
  if ('requestId' in out && out.requestId) res.cookies.set(joinCookie(req.cookies.get(JOIN_COOKIE)?.value, out.requestId));
  return res;
}, { public: true });
