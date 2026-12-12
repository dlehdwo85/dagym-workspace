import { handler } from '@/lib/api';
import { db } from '@/lib/db';
import { loadTaskForUser } from '@/lib/access';
import { taskStamp } from '@/lib/taskBatch';

/**
 * 대표 #794: 열려 있는 업무 상세가 15초마다 묻는 가벼운 '바뀜 표시' — 댓글·반응·첨부·체크리스트·업무 수정(같이 받은 업무 포함)이
 * 바뀌었을 때만 화면이 상세를 다시 읽는다(전체 상세를 15초마다 읽지 않게).
 */
export const GET = handler<{ id: string }>(async ({ user, params }) => {
  const sql = db();
  await loadTaskForUser(user, params.id, sql);
  return { stamp: await taskStamp(sql, params.id) };
});
