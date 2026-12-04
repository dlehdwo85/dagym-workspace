import { body, handler } from '@/lib/api';
import { consentInput, myMinutesConsent } from '@/lib/meetings/deviceMinutes';

/** #217 내 말 회의록에 넣기·빼기(직원은 기본 넣기 · 빼면 받아 적은 내 줄도 지움) */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => myMinutesConsent(user, params.id, await body(req, consentInput)));
