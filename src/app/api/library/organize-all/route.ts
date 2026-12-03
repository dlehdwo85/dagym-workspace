import { z } from 'zod';
import { handler, body } from '@/lib/api';
import { applyOrganizePreviews, organizeAll, undoOrganizeBatch } from '@/lib/library';

export const maxDuration = 300;
/** V14 3번 관리자 "전체 정리" (10개씩, 화면이 남은 수만큼 반복). V14 18번: preview → 고른 것만 apply
 *  #166 다시 분류: review 'estimate'(남은 수·건당 비용) → 'run'(10개씩 제안만) → 'list'(바꾸기 전 → 후) → apply + confirmed → undo(한 번에 되돌리기) */
export const POST = handler(async ({ req, user }) => {
  const ids = z.array(z.string().uuid()).max(1000);
  const i = await body(req, z.object({ preview: z.boolean().optional(), apply: ids.optional(), confirmed: z.boolean().optional(), undo: ids.optional(),
    review: z.enum(['estimate', 'run', 'list']).optional() }));
  if (i.undo) return undoOrganizeBatch(user, i.undo);
  if (i.apply) return applyOrganizePreviews(user, i.apply, { confirmed: i.confirmed });
  return organizeAll(user, { preview: i.preview, review: i.review });
});
