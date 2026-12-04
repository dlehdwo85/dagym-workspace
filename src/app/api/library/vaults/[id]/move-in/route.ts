import { handler, body, clientIp } from '@/lib/api';
import { moveIntoVault, vaultMoveInInput } from '@/lib/vault';

export const maxDuration = 120;
// 자료실에 있던 내 파일을 보관함으로 옮겨 넣기(관리자만)
export const POST = handler<{ id: string }>(async ({ req, user, params }) => moveIntoVault(user, params.id, (await body(req, vaultMoveInInput)).fileId, clientIp(req)));
