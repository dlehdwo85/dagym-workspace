import { handler, body } from '@/lib/api';
import { getScheduleShare, scheduleShareInput, setScheduleShare } from '@/lib/scheduleShare';

/** 대표 12/30 설정 › 내 일정 공개 범위: 본인 것만 읽고 바꾼다 */
export const GET = handler(async ({ user }) => getScheduleShare(user));
export const PUT = handler(async ({ req, user }) => setScheduleShare(user, await body(req, scheduleShareInput)));
