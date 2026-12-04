import { body, handler } from '@/lib/api';
import { consentInput, guestMinutesConsent } from '@/lib/meetings/deviceMinutes';

/** #217 손님: 내 말도 회의록에 넣는 데 동의(체크한 때만 포함 · 끄면 받아 적은 내 줄도 지움) — 헤더 x-guest-secret */
export const POST = handler<{ code: string; pid: string }>(async ({ req, params }) => guestMinutesConsent(params.code, params.pid, req.headers.get('x-guest-secret'), await body(req, consentInput)), { public: true });
