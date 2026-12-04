import { handler } from '@/lib/api';
import { roomMeeting } from '@/lib/meetings/menu';

/** 12/04 대화방 머리 [회의]: 이 방의 화상회의를 열고 회의 주소를 방에 메시지로 올림(화상회의가 꺼진 회사·못 보는 방은 404) */
export const POST = handler<{ id: string }>(async ({ user, params }) => roomMeeting(user, params.id), { idempotent: true });
