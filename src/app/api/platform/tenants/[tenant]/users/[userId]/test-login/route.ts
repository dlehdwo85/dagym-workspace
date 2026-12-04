import { handler, clientIp } from '@/lib/api';
import { createTestLoginLink } from '@/lib/testLogin';

/** #192 플랫폼 운영 › 검수용 시험 회사 상세 › 직원 줄 [로그인 링크] — 30분·1회용 주소(플랫폼 운영자만, 시험 회사 직원만, 감사 기록) */
export const POST = handler<{ tenant: string; userId: string }>(async ({ req, user, params }) => createTestLoginLink(user, params.tenant, params.userId, clientIp(req)));
