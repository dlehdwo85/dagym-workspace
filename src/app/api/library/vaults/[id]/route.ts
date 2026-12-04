import { handler, body, clientIp } from '@/lib/api';
import { deleteVault, getVault, updateVault, vaultPatch } from '@/lib/vault';

// 볼 사람이 아니면(대표·관리자·기밀 자료 권한자 포함) 404
export const GET = handler<{ id: string }>(async ({ req, user, params }) => getVault(user, params.id, req.nextUrl.searchParams.get('q') ?? undefined));
export const PATCH = handler<{ id: string }>(async ({ req, user, params }) => updateVault(user, params.id, await body(req, vaultPatch), clientIp(req)));
export const DELETE = handler<{ id: string }>(async ({ req, user, params }) => deleteVault(user, params.id, clientIp(req)));
