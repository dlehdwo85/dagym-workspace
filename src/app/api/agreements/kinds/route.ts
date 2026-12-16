import { handler, body, clientIp } from '@/lib/api';
import { kindsInput, kindsOf, saveKinds } from '@/lib/agreementKinds';
import { requireMenu } from '@/lib/menuPerms';
import { tenantOf } from '@/lib/types';

/** 대표 12/17: 계약 종류 정리 — 보기(계약 관리 보기) · 저장(계약 관리 쓰기, 목록 통째로) */
export const GET = handler(async ({ user }) => { await requireMenu(user, 'agreements', 'view'); return { kinds: await kindsOf(tenantOf(user)) }; });
export const PUT = handler(async ({ req, user }) => saveKinds(user, await body(req, kindsInput), clientIp(req)));
