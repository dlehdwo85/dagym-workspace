import { handler, body, clientIp } from '@/lib/api';
import { applyFolderMove, folderMoveInput, listFolderMoves, previewFolderMove } from '@/lib/libraryFolderMove';

/** #191 폴더 통째로 부서·팀(또는 회사 공통)으로 옮기기 — GET 최근 기록 · POST { from, to, folder, preview? } (preview = 숫자만, 바꾸지 않음) */
export const GET = handler(async ({ user }) => listFolderMoves(user));
export const POST = handler(async ({ req, user }) => {
  const i = await body(req, folderMoveInput);
  return i.preview ? previewFolderMove(user, i) : applyFolderMove(user, i, clientIp(req));
});
