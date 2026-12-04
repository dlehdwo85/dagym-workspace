import { body, handler } from '@/lib/api';
import { guestPostLines, linesInput } from '@/lib/meetings/deviceMinutes';

/** #217 손님 기기가 받아 적은 손님 말 — 동의한 손님만 · 헤더 x-guest-secret */
export const POST = handler<{ code: string; pid: string }>(async ({ req, params }) => guestPostLines(params.code, params.pid, req.headers.get('x-guest-secret'), await body(req, linesInput)), { public: true });
