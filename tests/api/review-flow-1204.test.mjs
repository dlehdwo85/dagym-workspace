// #180 대표 12/04 확정 B 검토 흐름 — 바로 완료가 기본, 요청자가 놓치지 않게
// (가) 내가 확인할 검토는 역할과 상관없이(직원도) '검토 요청' 보기·홈에 — 서버가 실제로 완료 확인을 받아 주는 사람에게만 '내 것'
// (나) 담당자가 검토 없이 바로 끝낸 업무는 요청자의 '최근 완료'에 3일 · 요청자는 [다시 열기](보완 요청) → 담당자에게 알림
// (다) 업무별 '검토 필수'(화면은 대표 답 뒤) — 켜진 업무는 담당자의 [완료]가 검토 요청으로 바뀌고, 담당자는 끄지도 바로 끝내지도 못함
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, A;
before(async () => { await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); A = ctx.staffA.client; });
after(async () => { srv?.proc.kill(); await sql?.end(); });

const mk = async (c, b) => { const t = await c.ok('POST', '/api/tasks', { approvalRequired: false, orgUnitId: ctx.siteA, ...b }); return t.id ?? t.task?.id; };
const st = async (id) => (await sql`select status from tasks where id = ${id}`)[0].status;
const box = (c) => c.ok('GET', '/api/tasks/review-box');
const titles = (rows) => rows.map((r) => r.title);

describe('#180 검토 흐름', () => {
  test('(나) 바로 완료 → 요청자의 최근 완료 → [다시 열기] = 진행 중 + 담당자 알림 · 남은 못 연다', async () => {
    const id = await mk(ctx.owner, { title: '주간 보고서 작성', assigneeId: ctx.staffA.id });
    await A.ok('PATCH', `/api/tasks/${id}`, { status: 'done' });
    assert.equal(await st(id), 'done', '검토 필수가 아니면 담당자가 바로 끝낸다');
    const b = await box(ctx.owner);
    assert.deepEqual(titles(b.recentDone), ['주간 보고서 작성']); assert.deepEqual(b.review, []);
    assert.equal(b.recentDone[0].assignee_name, '이직원');
    assert.deepEqual(titles((await box(A)).recentDone), [], '담당자 본인에게는 안 나옴');
    assert.deepEqual(titles((await box(ctx.managerA.client)).recentDone), [], '요청자가 아닌 관리자에게도 안 나옴');
    assert.equal((await ctx.staffB.client.req('PATCH', `/api/tasks/${id}`, { status: 'in_progress' })).status, 404, '볼 수 없는 사람은 못 연다');
    const r = await ctx.owner.req('PATCH', `/api/tasks/${id}`, { status: 'in_progress', reviewNote: '표 3 숫자 다시 확인' });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(await st(id), 'in_progress');
    const [n] = await sql`select title, body from notifications where user_id = ${ctx.staffA.id} and type = 'review_result' and entity_id = ${id}`;
    assert.equal(n.title, '보완 요청: 주간 보고서 작성'); assert.match(n.body, /김대표님이 완료된 업무를 다시 열었습니다: 표 3 숫자 다시 확인/);
    assert.deepEqual(titles((await box(ctx.owner)).recentDone), [], '다시 열면 최근 완료에서 빠짐');
  });

  test('(나) 요청자가 직접 끝낸 것·내가 나에게 준 것·3일 지난 것은 최근 완료에 안 나옴', async () => {
    const self = await mk(ctx.owner, { title: '내가 내게 준 업무', assigneeId: ctx.ownerId });
    await ctx.owner.ok('PATCH', `/api/tasks/${self}`, { status: 'done' });
    const byMe = await mk(ctx.owner, { title: '요청자가 대신 끝낸 업무', assigneeId: ctx.staffA.id });
    await ctx.owner.ok('PATCH', `/api/tasks/${byMe}`, { status: 'done' });
    const old = await mk(ctx.owner, { title: '나흘 전 끝난 업무', assigneeId: ctx.staffA.id });
    await A.ok('PATCH', `/api/tasks/${old}`, { status: 'done' });
    await sql`update tasks set completed_at = now() - interval '4 days' where id = ${old}`;
    const fresh = await mk(ctx.owner, { title: '방금 끝난 업무', assigneeId: ctx.staffA.id });
    await A.ok('PATCH', `/api/tasks/${fresh}`, { status: 'done' });
    assert.deepEqual(titles((await box(ctx.owner)).recentDone), ['방금 끝난 업무']);
  });

  test('(가) 직원이 요청자여도 검토 요청이 보인다 — 검토 요청 보기·홈·검토할 것 묶음 · [완료 확인]', async () => {
    const id = await mk(A, { title: '직원이 요청한 업무', assigneeId: ctx.managerA.id });
    await ctx.managerA.client.ok('PATCH', `/api/tasks/${id}`, { status: 'review' });
    assert.equal(await st(id), 'review');
    const list = await A.ok('GET', '/api/tasks?view=review');
    assert.ok((list.tasks ?? list.items ?? []).some((t) => t.id === id), '직원의 검토 요청 보기에 나옴');
    const h = await A.ok('GET', '/api/home');
    assert.equal(h.review.count, 1); assert.equal(h.review.items[0].id, id); assert.equal(h.review.items[0].mine, true); assert.equal(h.review.items[0].requested_by_name, '이직원');
    assert.deepEqual(titles((await box(A)).review), ['직원이 요청한 업무']);
    // 관계없는 직원에게는 안 나옴
    assert.equal((await ctx.staffB.client.ok('GET', '/api/home')).review.count, 0);
    assert.deepEqual((await box(ctx.staffB.client)).review, []);
    await A.ok('PATCH', `/api/tasks/${id}`, { status: 'done' });
    assert.equal(await st(id), 'done'); assert.deepEqual((await box(A)).review, []);
  });

  test('(가) [검토] 업무를 다른 사람에게 넘기면 — 넘겨받은 사람의 것, 원 요청자에게는 내 것이 아님(서버가 완료 확인을 받는 사람과 같게)', async () => {
    const id = await mk(ctx.owner, { title: '검토 넘긴 업무', assigneeId: ctx.staffA.id });
    await A.ok('PATCH', `/api/tasks/${id}`, { status: 'review' });
    const [rv] = await sql`select id, assignee_id from tasks where review_of = ${id} and deleted_at is null`;
    assert.equal(rv.assignee_id, ctx.ownerId, '[검토] 업무는 요청자에게');
    assert.deepEqual(titles((await box(ctx.owner)).review), ['검토 넘긴 업무']);
    await sql`update tasks set assignee_id = ${ctx.managerA.id} where id = ${rv.id}`;
    assert.deepEqual(titles((await box(ctx.managerA.client)).review), ['검토 넘긴 업무']);
    assert.deepEqual(titles((await box(ctx.owner)).review), [], '넘긴 뒤 원 요청자의 검토할 것에서는 빠짐');
    const hm = (await ctx.managerA.client.ok('GET', '/api/home')).review.items.find((x) => x.id === id);
    assert.equal(hm.mine, true);
  });

  test('(다) 검토 필수 업무 — 담당자의 [완료]는 검토 요청으로 · 기다리는 중 바로 끝내기·끄기 금지 · 요청자가 [완료 확인]', async () => {
    const id = await mk(ctx.owner, { title: '검토 필수 업무', assigneeId: ctx.staffA.id, reviewRequired: true });
    assert.equal((await sql`select review_required from tasks where id = ${id}`)[0].review_required, true);
    assert.equal((await A.ok('GET', `/api/tasks/${id}`)).task.review_required, true);
    await A.ok('PATCH', `/api/tasks/${id}`, { status: 'done' });
    assert.equal(await st(id), 'review', '완료 대신 검토 요청');
    const again = await A.req('PATCH', `/api/tasks/${id}`, { status: 'done' });
    assert.equal(again.status, 403); assert.match(JSON.stringify(again.body), /검토 필수 업무입니다/);
    const off = await A.req('PATCH', `/api/tasks/${id}`, { reviewRequired: false });
    assert.equal(off.status, 403); assert.match(JSON.stringify(off.body), /요청자·관리자만/);
    assert.equal(await st(id), 'review');
    assert.deepEqual(titles((await box(ctx.owner)).review), ['검토 필수 업무']);
    await ctx.owner.ok('PATCH', `/api/tasks/${id}`, { status: 'done' });
    assert.equal(await st(id), 'done');
    assert.deepEqual(titles((await box(ctx.owner)).recentDone).includes('검토 필수 업무'), false, '요청자가 확인해 끝낸 것은 최근 완료에 안 나옴');
    // 요청자가 끄면 다시 바로 완료
    const id2 = await mk(ctx.owner, { title: '검토 필수 껐다', assigneeId: ctx.staffA.id, reviewRequired: true });
    await ctx.owner.ok('PATCH', `/api/tasks/${id2}`, { reviewRequired: false });
    await A.ok('PATCH', `/api/tasks/${id2}`, { status: 'done' });
    assert.equal(await st(id2), 'done');
    // 기본은 꺼짐
    const id3 = await mk(ctx.owner, { title: '기본 업무', assigneeId: ctx.staffA.id });
    assert.equal((await sql`select review_required from tasks where id = ${id3}`)[0].review_required, false);
  });
});
