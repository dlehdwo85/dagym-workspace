import { handler, body } from '@/lib/api';
import { makeMeetingMinutes, meetingMinutes, meetingMinutesInput } from '@/lib/meetings/minutes';

/** #208 이 회의의 AI 회의록(들어갔던 직원·주최자) · 녹음 → 회의록 만들기 */
export const GET = handler<{ id: string }>(async ({ user, params }) => meetingMinutes(user, params.id));
export const POST = handler<{ id: string }>(async ({ req, user, params }) => makeMeetingMinutes(user, params.id, await body(req, meetingMinutesInput)));
