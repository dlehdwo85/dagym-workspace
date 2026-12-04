import { handler } from '@/lib/api';
import { badRequest } from '@/lib/errors';
import { minutesTodoToTask } from '@/lib/meetings/minutes';

/** #208 회의록 할 일 후보 → 업무(한 번만) */
export const POST = handler<{ id: string; mid: string; index: string }>(async ({ user, params }) => {
  const i = Number(params.index);
  if (!Number.isInteger(i) || i < 0 || i > 20) throw badRequest('할 일을 찾을 수 없습니다');
  return minutesTodoToTask(user, params.id, params.mid, i);
});
