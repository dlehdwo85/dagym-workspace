import { body, handler } from '@/lib/api';
import { createMeeting, meetingInput } from '@/lib/meetings';

/** 218차 화상회의(FEATURE_MEETINGS): 즉석 회의 · 내 고정 회의실 · 메시지방 통화 만들기 */
export const POST = handler(async ({ req, user }) => createMeeting(user, await body(req, meetingInput)));
/** 12/04 화상회의 메뉴(/meetings): 진행 중 · 예정 · 지난 회의 — 내가 볼 수 있는 것만, 꺼진 회사는 404
 *  #207 ?today=1: 홈 '오늘 회의' 칸·진행 중 띠(진행 중 + 오늘 남은 일정 회의만, 가볍게) */
export const GET = handler(async ({ req, user }) => {
  const M = await import('@/lib/meetings/menu');
  return new URL(req.url).searchParams.get('today') === '1' ? M.meetingsToday(user) : M.meetingsOverview(user);
});
