import { body, handler } from '@/lib/api';
import { linesInput, postLines } from '@/lib/meetings/deviceMinutes';

/** #217 기기 받아쓰기: 내 기기가 받아 적은 내 말(5초마다 묶어서) — 회의 안 · 회의록 켜짐 · [빼기] 안 고른 직원 */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => postLines(user, params.id, await body(req, linesInput)));
