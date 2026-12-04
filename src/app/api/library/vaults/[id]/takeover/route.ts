import { handler, clientIp } from '@/lib/api';
import { takeoverVault } from '@/lib/vault';

// 관리자가 회사를 떠난 보관함만 대표가 넘겨받음
export const POST = handler<{ id: string }>(async ({ req, user, params }) => takeoverVault(user, params.id, clientIp(req)));
