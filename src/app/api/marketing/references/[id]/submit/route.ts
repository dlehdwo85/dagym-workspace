import { handler, body, clientIp } from '@/lib/api';
import { submitFromReference, submitInput } from '@/lib/mktReference';

export const maxDuration = 30;
/** 승인함에 올리기 — 막힘이면 409, 경고는 관리자가 이유를 적어야 넘어감 */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => submitFromReference(user, params.id, await body(req, submitInput), clientIp(req)));
