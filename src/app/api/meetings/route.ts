import { body, handler } from '@/lib/api';
import { createMeeting, meetingInput } from '@/lib/meetings';

/** 218차 화상회의(FEATURE_MEETINGS): 즉석 회의 · 내 고정 회의실 · 메시지방 통화 만들기 */
export const POST = handler(async ({ req, user }) => createMeeting(user, await body(req, meetingInput)));
/** 12/04 화상회의 메뉴(/meetings): 진행 중 · 예정 · 지난 회의 — 내가 볼 수 있는 것만, 꺼진 회사는 404 */
export const GET = handler(async ({ user }) => (await import('@/lib/meetings/menu')).meetingsOverview(user));
