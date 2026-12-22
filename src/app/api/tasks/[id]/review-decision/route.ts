import { handler, body } from '@/lib/api';
import { reviewDecision, reviewDecisionInput } from '@/lib/tasks';

/** 12/22 대표: 검토하는 사람의 결정 한 번 — 완료 확인(피드백 선택) · 보완 요청(피드백 필수 + 마감 연장 선택). id = 원 업무 또는 [검토] 업무 */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => reviewDecision(user, params.id, await body(req, reviewDecisionInput)));
