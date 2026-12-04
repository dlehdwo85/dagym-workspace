import { handler, clientIp } from '@/lib/api';
import { deleteCheck, deleteUser } from '@/lib/offboard';

/** #211 ① 잘못 만든 계정 삭제 — GET 지울 수 있는지(남긴 자료·막는 까닭) · POST 지우기(되돌릴 수 없음, 대표·관리자만) */
export const GET = handler<{ id: string }>(async ({ user, params }) => deleteCheck(user, params.id));
export const POST = handler<{ id: string }>(async ({ req, user, params }) => deleteUser(user, params.id, clientIp(req)));
