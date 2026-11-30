import { handler, body } from '@/lib/api';
import { actOpsRequests, opsRequests, opsRequestsAct } from '@/lib/opsConvert';

/** 운영실 이전 요청 기록(변환된 것) */
export const GET = handler(async ({ user }) => opsRequests(user));
/** 대표 11/30 E: 닫기(보관)·되돌리기 — 한 건씩 또는 전체 한 번에(관리자) */
export const POST = handler(async ({ req, user }) => actOpsRequests(user, await body(req, opsRequestsAct)));
