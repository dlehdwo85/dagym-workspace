import { handler, body } from '@/lib/api';
import { reviewQuery, reviewRun, reviewView, runReviewNow } from '@/lib/adReview';

/** #239 광고 반복 검수 — 주·월 추적 표·설정값 변경·수정 제안·추적 상태·연결 안 된 캠페인 */
export const GET = handler(async ({ req, user }) => reviewView(user, reviewQuery.parse({ period: req.nextUrl.searchParams.get('period') ?? undefined })));
export const maxDuration = 120; // AI 검수 한 번(재료가 길면 30~60초)
/** [지금 검수](관리자) — 광고는 바꾸지 않고 제안만 만듦 */
export const POST = handler(async ({ req, user }) => runReviewNow(user, await body(req, reviewRun)));
