import { handler, body } from '@/lib/api';
import { decideInput, decideSuggestion } from '@/lib/adReview';

export const maxDuration = 60;
/** #239 수정 제안 [적용]·[보류]·[거절(사유)] — 적용은 광고 집행 길(변경 기록·되돌리기·월 상한 검사)로만 */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => decideSuggestion(user, params.id, await body(req, decideInput)));
