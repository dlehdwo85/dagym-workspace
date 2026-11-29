import { handler, clientIp } from '@/lib/api';
import { analyzeReference } from '@/lib/mktReference';

export const maxDuration = 60;
/** [분석] 한 번 — 표준 모델이 구조·분위기만 스타일 카드로(회사 월 상한 · AI 동의 · 사용 기록에 원가) */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => analyzeReference(user, params.id, clientIp(req)));
