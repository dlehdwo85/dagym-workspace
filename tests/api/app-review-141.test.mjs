// 로컬 37번 ④(대표 11/29 '워크인 검색 상위'): 앱 안 평점 요청 — 서버 조건(GET 물어도 되나 · POST 물어본 때 남기기)
// 완료 업무 10·30·100개째 · 가입 3일 뒤 · 120일 간격 · 승인 대기 계정 제외 · 공동 담당 '내 몫 완료'도 셈 · 지금 단계가 아니면 남기지 않음
// 실제 별점 창(WorkInReview.requestReview)은 앱 빌드 뒤 로컬이 실기기로 — 여기서는 서버 조건만
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
const ask = (c) => c.ok('GET', '/api/me/review-prompt');
async function doneTasks(n, who) {
  const ids = [];
  for (let i = 0; i < n; i++) ids.push((await ctx.owner.ok('POST', '/api/tasks', { title: `평점 시험 ${i}`, orgUnitId: ctx.siteA, assigneeId: who, approvalRequired: false })).id);
  await sql`update tasks set status = 'done', completed_at = now() where id = any(${ids}::uuid[])`;
  return ids;
}

before(async () => { await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('가입 3일 전·완료 10개 전에는 묻지 않음 → 10개째 = 물음 → 남기면 다음 단계(30)까지 안 물음 · 120일 간격', async () => {
  const me = ctx.staffA.client; const id = ctx.staffA.id;
  assert.equal((await fetch(`${BASE}/api/me/review-prompt`)).status, 401);
  await sql`update users set created_at = now() - interval '1 day' where id = ${id}`;
  let r = await ask(me); assert.deepEqual([r.ask, r.reason], [false, 'new_user']);
  await sql`update users set created_at = now() - interval '10 days' where id = ${id}`;
  r = await ask(me); assert.deepEqual([r.ask, r.reason, r.done], [false, 'no_milestone', 0]);
  await doneTasks(10, id);
  r = await ask(me); assert.deepEqual([r.ask, r.milestone, r.done], [true, 10, 10]);
  assert.equal((await me.req('POST', '/api/me/review-prompt', { milestone: 5 })).status, 400, '단계가 아닌 값');
  assert.deepEqual(await me.ok('POST', '/api/me/review-prompt', { milestone: 30 }), { ok: false, reason: 'not_this_step' }, '지금 단계가 아니면 남기지 않음');
  assert.equal((await me.ok('POST', '/api/me/review-prompt', { milestone: 10 })).ok, true);
  r = await ask(me); assert.deepEqual([r.ask, r.reason], [false, 'no_milestone'], '10 단계는 한 번만');
  await doneTasks(20, id);
  r = await ask(me); assert.deepEqual([r.ask, r.reason, r.done], [false, 'recent', 30], '30개째여도 120일 안이면 안 물음');
  await sql`update user_settings set review_asked_at = now() - interval '121 days' where user_id = ${id}`;
  r = await ask(me); assert.deepEqual([r.ask, r.milestone], [true, 30]);
  // 승인 대기 계정은 묻지 않음
  await sql`update users set signup_pending = true where id = ${id}`;
  r = await ask(me); assert.deepEqual([r.ask, r.reason], [false, 'pending']);
  await sql`update users set signup_pending = false where id = ${id}`;
});

test('공동 담당의 내 몫 완료도 셈 · 지워진 업무·미완료는 안 셈 · 다른 사람 기록과 섞이지 않음', async () => {
  const b = ctx.staffB; await sql`update users set created_at = now() - interval '30 days' where id = ${b.id}`;
  const ids = await doneTasks(10, ctx.staffA.id);
  await sql`insert into task_assignees (task_id, user_id, done_at) select unnest(${ids}::uuid[]), ${b.id}, now()`;
  let r = await ask(b.client); assert.deepEqual([r.ask, r.milestone, r.done], [true, 10, 10]);
  await sql`update tasks set deleted_at = now() where id = ${ids[0]}`;
  await sql`update tasks set status = 'in_progress' where id = ${ids[1]}`;
  r = await ask(b.client); assert.deepEqual([r.ask, r.done], [false, 8]);
  const [s] = await sql`select review_asked_at from user_settings where user_id = ${b.id}`;
  assert.equal(s?.review_asked_at ?? null, null, 'B 는 아직 물은 적 없음(A 기록과 따로)');
});
