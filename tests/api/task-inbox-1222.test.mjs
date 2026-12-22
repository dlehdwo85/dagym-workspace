// 대표 12/22 "업무 배정은 웹에 들어갈 때 잘 보이도록 알람이 뜹니다. 댓글이나 검토 요청, 마감기한 연장 요청도 잘 보이게":
// 알림 폴링(taskInbox)에 아직 확인 전인 ① 댓글 ② 검토 요청(바로 승인 가능) ③ 마감 연장이 실림 — 업무를 열거나(읽음) [확인]·[승인]하면 빠짐
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
const inbox = async (c) => (await c.ok('GET', '/api/notifications?unread=1')).taskInbox;
before(async () => { await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('댓글 → 요청자 확인함에 · 쓴 사람에겐 안 뜸 · 업무를 열면(링크 읽음) 빠짐', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '확인함 댓글 시험', assigneeId: ctx.staffA.id, approvalRequired: false });
  await a.ok('POST', `/api/tasks/${t.id}/comments`, { body: '자료 올렸습니다' });
  let r = await inbox(ctx.owner);
  const it = r.items.find((x) => x.task_id === t.id);
  assert.ok(it, JSON.stringify(r));
  assert.equal(it.kind, 'comment'); assert.equal(it.label, '새 댓글'); assert.equal(it.task_title, '확인함 댓글 시험');
  assert.match(it.body ?? '', /자료 올렸습니다/); assert.equal(it.can_approve, false);
  assert.ok(r.counts.comment >= 1 && r.count >= 1);
  assert.equal((await inbox(a)).items.filter((x) => x.task_id === t.id).length, 0, '댓글 쓴 사람에게는 안 뜸');
  await ctx.owner.ok('POST', '/api/notifications/read', { link: `/tasks/${t.id}` });
  r = await inbox(ctx.owner);
  assert.equal(r.items.filter((x) => x.task_id === t.id).length, 0, '업무를 열면 빠짐');
});

test('검토 요청 → 요청자에게 [승인] 가능으로 · 승인하면 업무 완료·목록에서 빠짐', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '확인함 검토 시험', assigneeId: ctx.staffA.id, approvalRequired: true });
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'review' });
  let r = await inbox(ctx.owner);
  const it = r.items.find((x) => x.task_id === t.id && x.kind === 'review');
  assert.ok(it, JSON.stringify(r.items.map((x) => [x.kind, x.task_title])));
  assert.equal(it.label, '검토 요청'); assert.equal(it.can_approve, true);
  assert.ok(r.counts.review >= 1);
  await ctx.owner.ok('POST', `/api/notifications/${it.id}/action`, { action: 'approve', only: true });
  assert.equal((await sql`select status from tasks where id = ${t.id}`)[0].status, 'done');
  r = await inbox(ctx.owner);
  assert.equal(r.items.filter((x) => x.task_id === t.id && x.kind === 'review').length, 0, '승인하면 빠짐');
});

test('검토 요청을 업무 화면에서 처리하면(검토 중 아님) 알림을 안 읽었어도 빠짐', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '확인함 검토 처리됨', assigneeId: ctx.staffA.id, approvalRequired: true });
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'review' });
  assert.ok((await inbox(ctx.owner)).items.some((x) => x.task_id === t.id && x.kind === 'review'));
  await sql`update tasks set status = 'in_progress' where id = ${t.id}`; // 다른 길(업무 화면·다른 승인권자)로 처리된 경우
  assert.equal((await inbox(ctx.owner)).items.filter((x) => x.task_id === t.id && x.kind === 'review').length, 0);
});

test('다시 검토 요청된 업무: 새 요청을 [확인]하면 안 읽은 옛 요청이 다시 뜨지 않음(Codex P2)', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '확인함 재검토 시험', assigneeId: ctx.staffA.id, approvalRequired: true });
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'review' });
  await sql`update tasks set status = 'in_progress' where id = ${t.id}`; // 반려 뒤 다시 하는 경우(옛 요청 알림은 안 읽은 채 남음)
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'review' });
  const notes = await sql`select id from notifications where user_id = ${ctx.ownerId} and entity_id = ${t.id} and type = 'review_requested' and read_at is null`;
  assert.ok(notes.length >= 2, `안 읽은 검토 요청 알림 2건 이상이어야 함: ${notes.length}`);
  let r = await inbox(ctx.owner);
  const mine = r.items.filter((x) => x.task_id === t.id && x.kind === 'review');
  assert.equal(mine.length, 1, '업무마다 한 줄');
  await ctx.owner.ok('POST', '/api/notifications/read', { ids: [mine[0].id] });
  r = await inbox(ctx.owner);
  assert.equal(r.items.filter((x) => x.task_id === t.id && x.kind === 'review').length, 0, '새 요청을 확인하면 옛 요청이 다시 뜨지 않음');
});

test('담당자가 마감 연장(사유) → 요청자 확인함에 마감 연장으로 · [확인](읽음)하면 빠짐', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '확인함 연장 시험', assigneeId: ctx.staffA.id, dueDate: '2027-03-02', approvalRequired: false });
  await a.ok('POST', `/api/tasks/${t.id}/extend`, { toDate: '2027-03-09', reason: '자재 입고 지연' });
  let r = await inbox(ctx.owner);
  const it = r.items.find((x) => x.task_id === t.id && x.kind === 'extension');
  assert.ok(it, JSON.stringify(r.items.map((x) => [x.kind, x.label, x.task_title])));
  assert.equal(it.label, '마감 연장'); assert.match(it.body ?? '', /자재 입고 지연/);
  assert.ok(r.counts.extension >= 1);
  await ctx.owner.ok('POST', '/api/notifications/read', { ids: [it.id] });
  r = await inbox(ctx.owner);
  assert.equal(r.items.filter((x) => x.task_id === t.id && x.kind === 'extension').length, 0, '[확인] 뒤 빠짐');
});

test('다른 사람의 확인함에는 남의 알림이 안 실림 · 지운 업무 알림은 빠짐', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '확인함 남의 알림', assigneeId: ctx.staffA.id, approvalRequired: false });
  await a.ok('POST', `/api/tasks/${t.id}/comments`, { body: '대표님 확인 부탁' });
  assert.equal((await inbox(ctx.staffB.client)).items.filter((x) => x.task_id === t.id).length, 0, '관계없는 직원에겐 안 뜸');
  assert.ok((await inbox(ctx.owner)).items.some((x) => x.task_id === t.id));
  await sql`update tasks set deleted_at = now() where id = ${t.id}`;
  assert.equal((await inbox(ctx.owner)).items.filter((x) => x.task_id === t.id).length, 0, '지운 업무는 빠짐');
});
