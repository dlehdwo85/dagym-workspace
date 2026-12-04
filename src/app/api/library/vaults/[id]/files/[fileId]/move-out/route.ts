import { handler, clientIp } from '@/lib/api';
import { moveOutOfVault } from '@/lib/vault';

export const maxDuration = 120;
// 보관함에서 꺼내 자료실 '내 파일'로(관리자만)
export const POST = handler<{ id: string; fileId: string }>(async ({ req, user, params }) => moveOutOfVault(user, params.id, params.fileId, clientIp(req)));
