import { handler, body } from '@/lib/api';
import { badRequest } from '@/lib/errors';
import { handoffProspect, prospectHandoffInput } from '@/lib/sales/prospectHandoff';

/** #252: 공공데이터 카드 [넘기기] — 담당 고르기 → 리드·'영업 중'·담당 업무·알림(같은 단지가 있으면 먼저 { same }) */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => {
  const id = Number(params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw badRequest('영업기회 번호가 올바르지 않습니다');
  return handoffProspect(user, id, await body(req, prospectHandoffInput));
});
