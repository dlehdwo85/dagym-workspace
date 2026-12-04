import { handler, body, clientIp } from '@/lib/api';
import { createVault, listVaults, vaultInput } from '@/lib/vault';

// #189 주요 자료 보관함 — 내가 볼 수 있는 보관함 + (대표·관리자) 내용을 볼 수 없는 보관함의 이름·관리자·사람 수
export const GET = handler(async ({ user }) => listVaults(user));
export const POST = handler(async ({ req, user }) => createVault(user, await body(req, vaultInput), clientIp(req)), { idempotent: true });
