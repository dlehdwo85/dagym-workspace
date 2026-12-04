import { handler, clientIp } from '@/lib/api';
import { removeVaultMember } from '@/lib/vault';

export const DELETE = handler<{ id: string; userId: string }>(async ({ req, user, params }) => removeVaultMember(user, params.id, params.userId, clientIp(req)));
