import { handler } from '@/lib/api';
import { removeResult } from '@/lib/check/rounds';

/** #203: 적은 결과 빼기(점검이 끝나기 전, 점검자 본인) — 코스 항목은 '안 적음'으로, 더한 항목은 목록에서 빠짐 */
export const DELETE = handler<{ id: string; rid: string }>(async ({ user, params }) => removeResult(user, params.id, params.rid));
