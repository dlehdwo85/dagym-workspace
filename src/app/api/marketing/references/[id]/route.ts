import { handler, body, clientIp } from '@/lib/api';
import { deleteReference, referenceEditInput, updateReference } from '@/lib/mktReference';

/** #236 고치기(올린 사람 또는 관리자) — 브랜드·업체 이름·출처 주소·출처 메모 */
export const PATCH = handler<{ id: string }>(async ({ req, user, params }) => updateReference(user, params.id, await body(req, referenceEditInput), clientIp(req)));
/** 레퍼런스 지우기(올린 사람 또는 관리자) — 그림·카드 모두 */
export const DELETE = handler<{ id: string }>(async ({ req, user, params }) => deleteReference(user, params.id, clientIp(req)));
