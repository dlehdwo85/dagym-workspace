import { handler } from '@/lib/api';
import { makeDeviceMinutes } from '@/lib/meetings/deviceMinutes';

/** #217 기기 받아쓰기 → 회의록(켠 사람·주최자, 회의가 끝나 남은 글은 들어갔던 직원) */
export const POST = handler<{ id: string }>(async ({ user, params }) => makeDeviceMinutes(user, params.id));
