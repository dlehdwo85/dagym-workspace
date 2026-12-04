import { handler, clientIp } from '@/lib/api';
import { vaultPreview } from '@/lib/vault';

export const GET = handler<{ id: string; fileId: string }>(async ({ req, user, params }) => vaultPreview(user, params.id, params.fileId, clientIp(req)));
