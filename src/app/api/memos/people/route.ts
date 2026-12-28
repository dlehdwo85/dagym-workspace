import { handler } from '@/lib/api';
import { memoPeople } from '@/lib/memos';

/** #1135 볼 사람 고르기용 같은 회사 사람·부서 */
// ?all=1 — 슈퍼관리자 [전체 관리]에서 볼 사람을 바꿀 때 자기 자신도 목록에(대표 12/28)
export const GET = handler(async ({ req, user }) => memoPeople(user, { includeMe: req.nextUrl.searchParams.get('all') === '1' }));
