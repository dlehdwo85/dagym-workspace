import { body, handler } from '@/lib/api';
import { resetTitles, resetTitlesInput } from '@/lib/library';

/** #288 고른 자료의 제목을 파일 이름(확장자 뺌)으로 되돌리기 — 고칠 수 있는 자료만 */
export const POST = handler(async ({ req, user }) => resetTitles(user, await body(req, resetTitlesInput)));
