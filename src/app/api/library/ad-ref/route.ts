import { handler, body } from '@/lib/api';
import { adRefFiles, adRefInput } from '@/lib/library';
/** #230 자료실에서 고른 사진 여러 장에 '광고참고' 표시 넣기·빼기 */
export const POST = handler(async ({ req, user }) => adRefFiles(user, await body(req, adRefInput)));
