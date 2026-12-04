import { handler, body, clientIp } from '@/lib/api';
import { candClearInput, clearConfCandidates } from '@/lib/libraryFolderMove';

/** #197 '기밀 후보' 표시 지우기 — POST { team, ids? } (대표·관리자) */
export const POST = handler(async ({ req, user }) => clearConfCandidates(user, await body(req, candClearInput), clientIp(req)));
