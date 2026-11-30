import { handler, body } from '@/lib/api';
import { trialAct, trialInput, trialView } from '@/lib/mktRetouch';

export const maxDuration = 120;
/** 12/01 재변환 시험(관리자·우리 회사): 누적 비용·기록 · 사진 보정/영상 실행·상태 확인 — 누적 $3 넘으면 거절 */
export const GET = handler(async ({ user }) => trialView(user));
export const POST = handler(async ({ req, user }) => trialAct(user, await body(req, trialInput)));
