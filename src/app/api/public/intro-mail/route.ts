import { handler, body, clientIp } from '@/lib/api';
import { introMailInput, requestIntroMail } from '@/lib/introMail';

/** 대표 12/31 소개 메일 신청 — 로그인 없이 이메일과 동의 두 개, 1통만 */
export const POST = handler(async ({ req }) => requestIntroMail(await body(req, introMailInput), clientIp(req)), { public: true });
