import { body, handler } from '@/lib/api';
import { markReviewAsked, reviewAskedInput, reviewPrompt } from '@/lib/appReview';

/** 로컬 37번 ④ 앱 안 평점 요청: 지금 물어도 되는가(GET) · 물어본 때 남기기(POST) — 앱(WorkInReview 플러그인)이 있을 때만 화면이 부름 */
export const GET = handler(async ({ user }) => reviewPrompt(user));
export const POST = handler(async ({ req, user }) => markReviewAsked(user, await body(req, reviewAskedInput)));
