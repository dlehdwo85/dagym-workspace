import { handler, body, clientIp } from '@/lib/api';
import { addVaultMember, vaultMemberInput } from '@/lib/vault';

export const POST = handler<{ id: string }>(async ({ req, user, params }) => addVaultMember(user, params.id, (await body(req, vaultMemberInput)).userId, clientIp(req)));
