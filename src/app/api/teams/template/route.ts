import { z } from 'zod';
import { handler, body, clientIp } from '@/lib/api';
import { startGenericOrg } from '@/lib/teams';

/** P2 조직 개편(대표 10/26 ⑧): [일반 기업 조직도로 시작] — 조직이 하나도 없는 회사만(사용자 관리 편집). #190: 틀 3가지(shape) — 조직도 + 쓰지 않는 역할 단계 */
export const POST = handler(async ({ req, user }) => {
  const i = await body(req, z.object({ shape: z.enum(['field', 'office', 'small']).optional() }));
  return startGenericOrg(user, clientIp(req), i.shape);
});
