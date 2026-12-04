import { handler, clientIp } from '@/lib/api';
import { undoFolderMove } from '@/lib/libraryFolderMove';

/** #191 폴더 옮기기 되돌리기 — 그 뒤 다른 곳으로 옮기지 않은 자료만 원래 뿌리·등급으로 */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => undoFolderMove(user, params.id, clientIp(req)));
