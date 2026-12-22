import { handler, body } from '@/lib/api';
import { createTasksForAssignees, listQuery, listTasks, taskInput } from '@/lib/tasks';
import { after } from 'next/server';
import { dispatchPending, remindersChanged } from '@/lib/push';

export const GET = handler(async ({ req, user }) => {
  const q = listQuery.parse(Object.fromEntries(req.nextUrl.searchParams));
  return { tasks: await listTasks(user, q) };
});

export const POST = handler(async ({ req, user }) => {
  // 12/22 대표 '검토해야만 완료': 사람이 업무 추가 화면에서 맡기는 업무만 회사 설정의 '검토 필수' 기본값을 따름(서버 자동 업무는 예전 그대로)
  const out = await createTasksForAssignees(user, await body(req, taskInput), { reviewDefault: true }); // 담당자 여러 명이면 각자 1건씩
  after(() => dispatchPending().catch(() => {}));
  after(async () => { const ids: string[] = ('ids' in out && out.ids) ? out.ids as string[] : [out.id]; const sql = (await import('@/lib/db')).db(); await remindersChanged((await sql`select assignee_id from tasks where id = any(${ids}::uuid[])`).map((r: any) => r.assignee_id)).catch(() => {}); });
  return out;
}, { idempotent: true });
