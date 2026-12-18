// 대표 12/18 "다른 사람이 나한테 업무 배정할 때 알람이나 앱이나 웹 켰을 때 확실하게 알 수 있도록":
// ① 남이 배정한 업무는 확인 전이면 알림 폴링(newAssigned)에 실림 — 내가 나에게 만든 업무·협업자·완료 업무는 안 실림
// ② 업무를 열면(확인) 빠짐 ③ 2시간 넘게 확인 전이면 정기 실행이 한 번 더 알림(같은 업무는 한 번만), 확인했으면 안 보냄
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
const tick = async () => { const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(r.status, 200); return r.json(); };
const na = async (c) => (await c.ok('GET', '/api/notifications?unread=1')).newAssigned;
before(async () => { await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('남이 배정한 업무만 확인 전 목록에 · 열면 빠짐', async () => {
  const a = ctx.staffA.client;
  const t1 = await ctx.owner.ok('POST', '/api/tasks', { title: '새 배정 시험 1', assigneeId: ctx.staffA.id, approvalRequired: false });
  const t2 = await ctx.owner.ok('POST', '/api/tasks', { title: '새 배정 시험 2', assigneeId: ctx.staffA.id, dueDate: '2027-01-05', dueTime: '18:00', approvalRequired: false });
  await a.ok('POST', '/api/tasks', { title: '내가 만든 내 업무', assigneeId: ctx.staffA.id, approvalRequired: false });
  await ctx.owner.ok('POST', '/api/tasks', { title: '협업만', assigneeId: ctx.ownerId, collaboratorIds: [ctx.staffA.id], approvalRequired: false });
  let r = await na(a);
  assert.equal(r.count, 2, JSON.stringify(r.items.map((x) => x.title)));
  assert.deepEqual(r.items.map((x) => x.title).sort(), ['새 배정 시험 1', '새 배정 시험 2']);
  const it2 = r.items.find((x) => x.id === t2.id);
  assert.equal(it2.due_date, '2027-01-05'); assert.equal(it2.due_time, '18:00'); assert.ok(it2.from_name, '배정한 사람 이름');
  assert.equal((await na(ctx.owner)).count, 0, '배정한 사람에게는 안 뜸');
  await a.ok('POST', `/api/tasks/${t1.id}/ack`, {});
  r = await na(a);
  assert.deepEqual(r.items.map((x) => x.id), [t2.id], '확인한 업무는 빠짐');
});

test('2시간 넘게 확인 전 → 한 번 더 알림(한 번만) · 확인했으면 안 보냄 · 다시 알림은 목록에 따로 안 셈', async () => {
  const a = ctx.staffA.client;
  const t3 = await ctx.owner.ok('POST', '/api/tasks', { title: '오래 확인 안 함', assigneeId: ctx.staffA.id, approvalRequired: false });
  const t4 = await ctx.owner.ok('POST', '/api/tasks', { title: '오래됐지만 확인함', assigneeId: ctx.staffA.id, approvalRequired: false });
  await a.ok('POST', `/api/tasks/${t4.id}/ack`, {});
  await sql`update notifications set created_at = now() - interval '3 hours' where type = 'task_assigned' and entity_id = any(${[t3.id, t4.id]}::uuid[])`;
  await tick();
  const nudge = await sql`select entity_id, title from notifications where user_id = ${ctx.staffA.id} and dedupe_key like 'assign-nudge:%'`;
  assert.deepEqual(nudge.map((x) => x.entity_id), [t3.id]);
  assert.match(nudge[0].title, /^확인 전 업무: 오래 확인 안 함/);
  await tick();
  assert.equal((await sql`select count(*)::int n from notifications where user_id = ${ctx.staffA.id} and dedupe_key like 'assign-nudge:%'`)[0].n, 1, '같은 업무는 한 번만');
  const r = await na(a);
  assert.equal(r.items.filter((x) => x.id === t3.id).length, 1, '목록에는 업무 하나로');
});

test('여러 건이면 사람마다 1건으로 묶음 · 담당이 바뀐 업무는 옛 담당에게 안 감 · 다시 배정되면 그때부터 다시 셈', async () => {
  const b = ctx.staffB;
  const ts = [];
  for (const n of [1, 2, 3]) ts.push(await ctx.owner.ok('POST', '/api/tasks', { title: `묶음 시험 ${n}`, assigneeId: b.id, approvalRequired: false }));
  await sql`update notifications set created_at = now() - interval '3 hours' where type = 'task_assigned' and entity_id = any(${ts.map((t) => t.id)}::uuid[])`;
  // 3번은 다른 사람에게 넘김(옛 담당 staffB 에게는 다시 알림 안 감)
  const cur = await ctx.owner.ok('GET', `/api/tasks/${ts[2].id}`);
  await ctx.owner.ok('PATCH', `/api/tasks/${ts[2].id}`, { assigneeId: ctx.managerA.id, version: (cur.task ?? cur).version });
  await sql`update notifications set created_at = now() - interval '3 hours' where type = 'task_assigned' and entity_id = ${ts[2].id}`;
  await tick();
  const mine = await sql`select title, meta from notifications where user_id = ${b.id} and dedupe_key like 'assign-nudge:%'`;
  assert.equal(mine.length, 1, '한 사람에게 1건');
  assert.equal(mine[0].title, '확인 전 업무 2건');
  assert.deepEqual([...mine[0].meta.taskIds].sort(), [ts[0].id, ts[1].id].sort(), '넘긴 업무는 빠짐');
  // 1번을 다른 사람에게 넘겼다가 방금 다시 staffB 에게 → 2시간 전이므로 아직 다시 알림 없음
  const c1 = await ctx.owner.ok('GET', `/api/tasks/${ts[0].id}`);
  await ctx.owner.ok('PATCH', `/api/tasks/${ts[0].id}`, { assigneeId: ctx.managerA.id, version: (c1.task ?? c1).version });
  const c2 = await ctx.owner.ok('GET', `/api/tasks/${ts[0].id}`);
  await ctx.owner.ok('PATCH', `/api/tasks/${ts[0].id}`, { assigneeId: b.id, version: (c2.task ?? c2).version });
  await tick();
  assert.equal((await sql`select count(*)::int n from notifications where user_id = ${b.id} and dedupe_key like 'assign-nudge:%'`)[0].n, 1, '방금 다시 배정된 업무는 2시간 뒤에');
});
