import { handler, body } from '@/lib/api';
import { createVaultFile, vaultFileInput } from '@/lib/vault';

// 올리기는 보관함 관리자만
export const POST = handler<{ id: string }>(async ({ req, user, params }) => createVaultFile(user, params.id, await body(req, vaultFileInput)), { idempotent: true });
