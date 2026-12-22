// 대표 12/22 "검토요청을 하고 검토를 해야만 업무가 완료되도록 · 마감기한 당일날까지 확인을 안 하면 당사자가 완료할 수 있게 ·
//   담당자의 업무 지연율이 올라가면 안 되고 지시자는 완료 처리를 놓치면 안 된다 · 검토 요청이 본인 업무에 내용·첨부 그대로 공유되어
//   검토 확인을 통해 피드백을 하며 기간을 늘리거나 업무 완료":
// ① 회사 설정(기본 켬) → 남에게 맡긴 업무는 '검토 필수'로 만들어짐 ② 담당자 [완료] = 검토 요청, 마감 전엔 직접 완료 막힘
// ③ 마감일이 지나면(요청한 날도 지나면) 담당자가 직접 완료 — 요청자 알림·확인함 '완료 보고' ④ 마감 안에 요청했으면 늦게 확인해도 지연 아님
// ⑤ [검토] 업무에 원 업무 설명·첨부·요청 메모 ⑥ 검토 결정: 완료 확인(피드백) · 보완 요청(피드백 필수 + 마감 연장) ⑦ 반복 업무 다음 회차도 검토 필수
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
const inbox = async (c) => (await c.ok('GET', '/api/notifications?unread=1')).taskInbox;
/** 서울 날짜 기준 오늘에서 n일 */
const day = async (n) => (await sql`select (((now() at time zone 'Asia/Seoul')::date + ${n}::int))::text as d`)[0].d;
const task = async (id) => (await sql`select status, review_required, review_submitted_on::text as sub, due_date::text as due, due_extend_count, requested_by from tasks where id = ${id}`)[0];
/** 검토 요청한 때·마감일을 과거로(시험용 — 시간을 되돌릴 수 없어 DB 로 옮김) */
const backdate = async (id, dueOffset, requestedDaysAgo) => {
  await sql`update tasks set due_date = (now() at time zone 'Asia/Seoul')::date + ${dueOffset}::int, review_requested_at = now() - make_interval(days => ${requestedDaysAgo}::int) where id = ${id}`;
};

before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/org/task-review', { on: true }); // bootstrap 은 예전 시험을 위해 끔 — 이 파일은 켜서 시험
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('회사 설정: 대표는 바꿀 수 있고 직원은 보기만 · 켜면 남에게 맡긴 업무만 검토 필수(내 업무·직접 끈 업무는 아님)', async () => {
  assert.deepEqual(await ctx.owner.ok('GET', '/api/org/task-review'), { on: true, canEdit: true });
  const s = await ctx.staffA.client.ok('GET', '/api/org/task-review');
  assert.equal(s.on, true); assert.equal(s.canEdit, false);
  await ctx.staffA.client.req('PUT', '/api/org/task-review', { on: false }).then((r) => assert.ok([403, 404].includes(r.status), String(r.status))); // 회사 메뉴가 없으면 404(있는지도 숨김)
  const other = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 맡긴 업무', assigneeId: ctx.staffA.id });
  assert.equal((await task(other.id)).review_required, true, '남에게 맡기면 기본 검토 필수');
  const mine = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 내 업무', assigneeId: ctx.ownerId });
  assert.equal((await task(mine.id)).review_required, false, '내가 나에게 주는 업무는 아님');
  const off = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 칩 끔', assigneeId: ctx.staffA.id, reviewRequired: false });
  assert.equal((await task(off.id)).review_required, false, '업무별로 끌 수 있음');
  await ctx.owner.ok('PUT', '/api/org/task-review', { on: false });
  const offNew = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 설정 끔', assigneeId: ctx.staffA.id });
  assert.equal((await task(offNew.id)).review_required, false, '설정을 끄면 예전처럼');
  assert.ok((await sql`select 1 from audit_logs where action = 'org.task_review'`).length >= 1, '설정 변경 감사 기록');
  await ctx.owner.ok('PUT', '/api/org/task-review', { on: true });
});

test('담당자 [완료] = 검토 요청 · 마감 전엔 직접 완료 막힘 · 메모는 요청자 알림·[검토] 업무에 · [검토] 업무에 원 업무 설명·첨부', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 검토 요청', assigneeId: ctx.staffA.id, dueDate: await day(2), description: '견적서 3곳 비교해서 올려 주세요' });
  await ctx.owner.ok('POST', '/api/attachments', { taskId: t.id, kind: 'link', url: 'https://example.com/quote', docTitle: '견적 비교표' });
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done', reviewNote: '3곳 비교표 붙였습니다' });
  assert.equal((await task(t.id)).status, 'review', '[완료] → 검토 요청');
  const r = await a.req('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  assert.equal(r.status, 403); assert.match(r.body?.error?.message ?? JSON.stringify(r.body), /마감일\(\d+\/\d+\)까지 확인이 없으면 다음 날부터/);
  const [n] = await sql`select body from notifications where user_id = ${ctx.ownerId} and type = 'review_requested' and entity_id = ${t.id} order by created_at desc limit 1`;
  assert.match(n.body, /3곳 비교표 붙였습니다/, '요청 메모가 알림에');
  const [rv] = await sql`select id from tasks where review_of = ${t.id} and deleted_at is null`;
  assert.ok(rv, '[검토] 업무가 요청자에게');
  const d = await ctx.owner.ok('GET', `/api/tasks/${rv.id}`);
  assert.equal(d.reviewTarget.id, t.id); assert.equal(d.reviewTarget.full, true, '원 업무를 볼 수 있으면 화면은 원 업무 상세 그대로');
  assert.match(d.reviewTarget.description, /견적서 3곳 비교/, '원 업무 설명 그대로');
  assert.equal(d.reviewTarget.attachments.length, 1, '원 업무 첨부 그대로'); assert.equal(d.reviewTarget.attachments[0].doc_title, '견적 비교표');
  assert.equal(d.reviewTarget.request.note, '3곳 비교표 붙였습니다', '검토 요청 메모');
  const od = await ctx.owner.ok('GET', `/api/tasks/${t.id}`);
  assert.equal(od.reviewRequest.note, '3곳 비교표 붙였습니다', '원 업무에서도 요청 메모');
  assert.equal(od.selfFinish, false, '마감 전엔 담당자 직접 완료 불가');
});

test('마감일이 지나면 담당자가 직접 완료 — 요청자 알림·확인함 완료 보고 · 마감 안에 요청했으니 지연 아님', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 마감 뒤 직접 완료', assigneeId: ctx.staffA.id, dueDate: await day(3) });
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  await backdate(t.id, -2, 3); // 마감 이틀 전에 요청, 요청자는 마감까지 확인 안 함
  assert.equal((await a.ok('GET', `/api/tasks/${t.id}`)).selfFinish, true);
  // 지연 목록(아직 검토 중일 때도) — 마감 안에 요청했으니 없음
  const month = (await day(-2)).slice(0, 7);
  let dl = await a.ok('GET', `/api/insights/performance?delaysOf=me&month=${month}`);
  assert.equal(dl.items.filter((x) => x.task_id === t.id).length, 0, '검토 기다리는 중은 지연 아님');
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  const cur = await task(t.id);
  assert.equal(cur.status, 'done'); assert.equal(cur.sub, await day(-3), '낸 날 = 검토 요청한 날');
  assert.equal((await sql`select count(*)::int n from task_delays where task_id = ${t.id}`)[0].n, 0, '지연 기록 없음');
  const [n] = await sql`select title, body, meta from notifications where user_id = ${ctx.ownerId} and type = 'task_done_for_requester' and entity_id = ${t.id}`;
  assert.ok(n, '요청자에게 완료 알림'); assert.match(n.title, /마감까지 검토 없음/); assert.equal(n.meta.kind, 'review_fallback');
  const ib = await inbox(ctx.owner);
  const it = ib.items.find((x) => x.task_id === t.id && x.kind === 'done');
  assert.ok(it, '요청자 확인함에 완료 보고'); assert.equal(it.label, '마감 뒤 직접 완료'); assert.ok(ib.counts.done >= 1);
  assert.ok((await sql`select 1 from activities where entity_id = ${t.id} and action = 'review_skipped' and changes->>'fallback' = 'true'`).length);
  dl = await a.ok('GET', `/api/insights/performance?delaysOf=me&month=${month}`);
  assert.equal(dl.items.filter((x) => x.task_id === t.id).length, 0, '끝난 뒤에도 지연 아님');
  const perf = await ctx.owner.ok('GET', `/api/insights/performance?month=${month}`);
  assert.ok(perf, '성과표 계산(새 기준 SQL) 정상');
  // 다시 열면 확인함에서 빠지고 낸 날도 비움
  await ctx.owner.ok('PATCH', `/api/tasks/${t.id}`, { status: 'in_progress', reviewNote: '표 단가 다시 확인' });
  assert.equal((await task(t.id)).sub, null, '다시 열면 낸 날 비움');
  assert.equal((await inbox(ctx.owner)).items.filter((x) => x.task_id === t.id && x.kind === 'done').length, 0);
});

test('마감 뒤 늦게 요청 → 그날은 요청자 몫(직접 완료 불가) · 늦게 낸 건 지연', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 늦은 요청', assigneeId: ctx.staffA.id, dueDate: await day(1) });
  await sql`update tasks set due_date = (now() at time zone 'Asia/Seoul')::date - 1 where id = ${t.id}`;
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done' }); // 오늘 요청(마감 어제)
  assert.equal((await task(t.id)).status, 'review');
  const r = await a.req('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  assert.equal(r.status, 403, '요청한 날은 직접 완료 불가');
  await ctx.owner.ok('POST', `/api/tasks/${t.id}/review-decision`, { action: 'approve' });
  assert.equal((await task(t.id)).status, 'done');
  assert.equal((await sql`select count(*)::int n from task_delays where task_id = ${t.id}`)[0].n, 1, '마감 뒤에 낸 업무는 지연');
});

test('마감 안에 요청 → 요청자가 마감 뒤 [완료 확인](피드백) → 지연 아님 · 피드백은 댓글·알림으로', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 늦은 확인', assigneeId: ctx.staffA.id, dueDate: await day(2) });
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  await backdate(t.id, -1, 1); // 어제가 마감, 어제 요청
  const bad = await a.req('POST', `/api/tasks/${t.id}/review-decision`, { action: 'approve' });
  assert.equal(bad.status, 403, '담당자는 자기 검토를 확인할 수 없음');
  const r = await ctx.owner.ok('POST', `/api/tasks/${t.id}/review-decision`, { action: 'approve', note: '잘 정리됐네요' });
  assert.equal(r.status, 'done');
  const cur = await task(t.id);
  assert.equal(cur.status, 'done'); assert.equal(cur.sub, await day(-1));
  assert.equal((await sql`select count(*)::int n from task_delays where task_id = ${t.id}`)[0].n, 0, '요청자가 늦게 확인해도 담당자 지연 아님');
  assert.ok((await sql`select 1 from comments where task_id = ${t.id} and body like '[완료 확인] 잘 정리됐네요%'`).length, '피드백 댓글');
  const [n] = await sql`select body from notifications where user_id = ${ctx.staffA.id} and type = 'review_result' and entity_id = ${t.id} order by created_at desc limit 1`;
  assert.match(n.body, /완료를 확인했습니다: 잘 정리됐네요/);
  assert.ok((await sql`select 1 from activities where entity_id = ${t.id} and action = 'approved'`).length);
  const again = await ctx.owner.req('POST', `/api/tasks/${t.id}/review-decision`, { action: 'approve' });
  assert.equal(again.status, 409, '이미 완료');
});

test('보완 요청: 피드백 필수 · 마감 연장 함께(연장 기록·사유 = 피드백, 알림 한 통) · [검토] 업무에서도 같은 결정', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 보완 요청', assigneeId: ctx.staffA.id, dueDate: await day(1) });
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  const [rv] = await sql`select id from tasks where review_of = ${t.id} and deleted_at is null and status <> 'done'`;
  let r = await ctx.owner.req('POST', `/api/tasks/${rv.id}/review-decision`, { action: 'changes' });
  assert.equal(r.status, 400, '보완 요청은 피드백 필수');
  r = await ctx.owner.req('POST', `/api/tasks/${rv.id}/review-decision`, { action: 'approve', dueDate: await day(5) });
  assert.equal(r.status, 400, '완료 확인에는 연장 없음');
  const to = await day(5);
  const res = await ctx.owner.ok('POST', `/api/tasks/${rv.id}/review-decision`, { action: 'changes', note: '거래처 한 곳 더 받아 주세요', dueDate: to });
  assert.equal(res.id, t.id); assert.equal(res.status, 'in_progress'); assert.ok(res.extended);
  const cur = await task(t.id);
  assert.equal(cur.status, 'in_progress'); assert.equal(cur.due, to); assert.equal(cur.due_extend_count, 1);
  const [x] = await sql`select reason, status from task_due_extensions where task_id = ${t.id} order by created_at desc limit 1`;
  assert.equal(x.reason, '거래처 한 곳 더 받아 주세요'); assert.equal(x.status, 'applied');
  const notes = await sql`select type, body, dedupe_key from notifications where user_id = ${ctx.staffA.id} and entity_id = ${t.id} and type = 'review_result'`;
  assert.equal(notes.filter((n) => (n.dedupe_key ?? '').startsWith('extend_applied:')).length, 0, '연장 알림은 따로 안 감');
  assert.ok(notes.some((n) => /보완을 요청했습니다: 거래처 한 곳 더 받아 주세요 · 마감 \d+\/\d+로 연장/.test(n.body)), JSON.stringify(notes));
  assert.ok((await sql`select 1 from comments where task_id = ${t.id} and body like '[보완 요청] 거래처 한 곳 더%'`).length);
  assert.equal((await sql`select status from tasks where id = ${rv.id}`)[0].status, 'done', '[검토] 업무는 자동으로 닫힘');
  // 다시 요청 → 이번엔 바로 완료 확인
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  await ctx.owner.ok('POST', `/api/tasks/${t.id}/review-decision`, { action: 'approve' });
  assert.equal((await task(t.id)).status, 'done');
});

test('반복 업무 다음 회차도 요청자·검토 필수 그대로', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 주간 보고', assigneeId: ctx.staffA.id, dueDate: await day(0), recurrenceRule: 'FREQ=WEEKLY' });
  assert.equal((await task(t.id)).review_required, true);
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  await ctx.owner.ok('POST', `/api/tasks/${t.id}/review-decision`, { action: 'approve' });
  const [nx] = await sql`select review_required, requested_by from tasks where title = '정책 시험 — 주간 보고' and id <> ${t.id} and deleted_at is null and status <> 'done'`;
  assert.ok(nx, '다음 회차');
  assert.equal(nx.review_required, true, '다음 회차도 검토 필수');
  assert.equal(nx.requested_by, (await task(t.id)).requested_by, '요청자 그대로');
});

test('검토 우회 막기(검수 P1): 검토 중 마감 앞당기기 · 요청자 바꾸기 · [검토] 업무 넘기기 — 담당자는 못 함 · 필수 아닌 업무는 낸 날 안 남김', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 우회', assigneeId: ctx.staffA.id, dueDate: await day(5) });
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  assert.equal((await task(t.id)).status, 'review');
  assert.equal((await a.req('PATCH', `/api/tasks/${t.id}`, { dueDate: await day(-1) })).status, 403, '검토 중 마감 앞당기기 불가');
  assert.equal((await a.req('PATCH', `/api/tasks/${t.id}`, { requestedById: ctx.staffA.id })).status, 403, '요청자를 자기로 바꿔 검토 끄기 불가');
  const [rv] = await sql`select id from tasks where review_of = ${t.id} and deleted_at is null and status <> 'done'`;
  const moved = await a.req('PATCH', `/api/tasks/${rv.id}`, { assigneeId: ctx.staffB.id });
  assert.ok([403, 404].includes(moved.status), `[검토] 업무를 다른 사람에게 넘기기 불가(${moved.status})`);
  assert.equal((await sql`select assignee_id from tasks where id = ${rv.id}`)[0].assignee_id, ctx.ownerId);
  await ctx.owner.ok('POST', `/api/tasks/${t.id}/review-decision`, { action: 'approve' });
  // 검토가 필수가 아닌 업무: 검토 요청 뒤 담당자가 스스로 끝내면 '낸 날'은 안 남김(완료한 날로 지연 판단)
  const n = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 필수 아님', assigneeId: ctx.staffA.id, dueDate: await day(3), reviewRequired: false });
  await a.ok('PATCH', `/api/tasks/${n.id}`, { status: 'review' });
  await a.ok('PATCH', `/api/tasks/${n.id}`, { status: 'done' });
  const cur = await task(n.id);
  assert.equal(cur.status, 'done'); assert.equal(cur.sub, null, '필수 아닌 업무를 스스로 끝내면 낸 날 없음');
});

test('검토 우회 막기 2(확인 검수 P1): 검토 취소 뒤 마감 앞당기기 · 연장 절차로 앞당기기 · 검토 필수 끄기 — 담당자는 못 함', async () => {
  const a = ctx.staffA.client;
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '정책 시험 — 우회 2', assigneeId: ctx.staffA.id, dueDate: await day(5) });
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done' });
  assert.equal((await task(t.id)).status, 'review');
  await a.ok('PATCH', `/api/tasks/${t.id}`, { status: 'in_progress' }); // 검토 요청 취소
  assert.equal((await a.req('PATCH', `/api/tasks/${t.id}`, { dueDate: await day(0) })).status, 403, '검토 필수 업무의 마감 앞당기기 불가');
  const ex = await a.req('POST', `/api/tasks/${t.id}/extend`, { toDate: await day(0), reason: '앞당김' });
  assert.ok(ex.status >= 400, `연장 절차로도 앞당기기 불가(${ex.status})`);
  assert.equal((await a.req('PATCH', `/api/tasks/${t.id}`, { reviewRequired: false })).status, 403, '담당자는 검토 필수를 못 끔');
  const cur = await task(t.id);
  assert.equal(cur.due, await day(5)); assert.equal(cur.review_required, true);
});
