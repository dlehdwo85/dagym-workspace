import { handler, body } from '@/lib/api';
import { startInput, startMarketing, startState } from '@/lib/mktStart';

export const maxDuration = 120; // 브랜드 키트 AI 채우기(글 모델 30~60초)를 한 번에
/** #264-2 M1 마케팅 시작 화면: 보일지(브랜드 0개·관리자) · [시작] 3칸 → 브랜드·키트·기본 규칙 */
export const GET = handler(async ({ user }) => startState(user));
export const POST = handler(async ({ req, user }) => startMarketing(user, await body(req, startInput)));
