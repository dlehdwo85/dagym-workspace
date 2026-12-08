import { body, clientIp, handler } from '@/lib/api';
import { companyToHqInput, moveCompanyToHq } from '@/lib/library';

/** #251: 업무 공간 '회사 전체' 자료를 본사로 한 번에 옮김(대표·관리자) — { dryRun } 숫자만 · { undo: batch } 되돌리기 */
export const POST = handler(async ({ req, user }) => moveCompanyToHq(user, await body(req, companyToHqInput), clientIp(req)));
