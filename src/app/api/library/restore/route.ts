import { handler, body } from '@/lib/api';
import { restoreInput, restoreLibraryFiles } from '@/lib/library';

/** #289 방금 지운 자료 되돌리기(지운 본인 · 하루 안) */
export const POST = handler(async ({ req, user }) => restoreLibraryFiles(user, await body(req, restoreInput)));
