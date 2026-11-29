import { handler, clientIp } from '@/lib/api';
import { deleteReference } from '@/lib/mktReference';

/** 레퍼런스 지우기(올린 사람 또는 관리자) — 그림·카드 모두 */
export const DELETE = handler<{ id: string }>(async ({ req, user, params }) => deleteReference(user, params.id, clientIp(req)));
