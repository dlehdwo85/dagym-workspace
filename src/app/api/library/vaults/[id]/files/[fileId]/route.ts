import { handler, body, clientIp } from '@/lib/api';
import { deleteVaultFile, renameVaultFile, vaultFilePatch } from '@/lib/vault';

export const PATCH = handler<{ id: string; fileId: string }>(async ({ req, user, params }) => renameVaultFile(user, params.id, params.fileId, await body(req, vaultFilePatch)));
export const DELETE = handler<{ id: string; fileId: string }>(async ({ req, user, params }) => deleteVaultFile(user, params.id, params.fileId, clientIp(req)));
