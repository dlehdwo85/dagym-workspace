import { handler, body, clientIp } from '@/lib/api';
import { downViewInput, setDownView } from '@/lib/library';

/** #244 C 8번: 부서·팀 뿌리 '아래 부서·팀도 이 자료 보기'(대표·관리자, 감사 기록) */
export const PUT = handler(async ({ req, user }) => setDownView(user, await body(req, downViewInput), clientIp(req)));
