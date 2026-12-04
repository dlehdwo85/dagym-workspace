import { handler } from '@/lib/api';
import { startMinutesRec, stopMinutesRec } from '@/lib/meetings/minutes';

/** #208 AI 회의록 녹음 켜기(참가자 모두에게 '녹음 중') · 끄기(회의록 없이) */
export const POST = handler<{ id: string }>(async ({ user, params }) => startMinutesRec(user, params.id));
export const DELETE = handler<{ id: string }>(async ({ user, params }) => stopMinutesRec(user, params.id));
