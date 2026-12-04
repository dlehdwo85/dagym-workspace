import { handler, body, clientIp } from '@/lib/api';
import { bundleAction, bundleInput } from '@/lib/menuPerms';

/** #216 2단계 권한 묶음(대표만): 만들기 · 고치기 · 보관 · 부서·팀에 붙이기 — dryRun 이면 '바뀌는 사람(전 → 후)'만 */
export const POST = handler(async ({ req, user }) => bundleAction(user, await body(req, bundleInput), clientIp(req)));
