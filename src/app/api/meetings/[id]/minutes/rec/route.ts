import { handler } from '@/lib/api';
import { badRequest } from '@/lib/errors';
import { recInput, startMinutesRec, stopMinutesRec } from '@/lib/meetings/minutes';

/** #208 AI 회의록 켜기(참가자 모두에게 '켜짐') · 끄기(회의록 없이) — #217 { mode: 'device'(기본) | 'audio' } */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => {
  const raw = await req.json().catch(() => ({}));
  const i = recInput.safeParse(raw && typeof raw === 'object' ? raw : {});
  if (!i.success) throw badRequest('회의록 방식을 확인해 주세요');
  return startMinutesRec(user, params.id, i.data);
});
export const DELETE = handler<{ id: string }>(async ({ user, params }) => stopMinutesRec(user, params.id));
