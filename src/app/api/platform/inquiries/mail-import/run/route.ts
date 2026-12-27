import { handler } from '@/lib/api';
import { runMailImportNow } from '@/lib/mailInquiry';

/** [지금 확인] — 정기 실행과 같은 서울 지역 주소를 부른다 */
export const maxDuration = 60;
export const POST = handler(async ({ user }) => runMailImportNow(user));
