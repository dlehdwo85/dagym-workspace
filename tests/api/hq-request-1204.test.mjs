// #183 대표 12/04: ① 업무별 '검토 필수' — 요청자가 켜고 끔(만들 때·만든 뒤) ② 현장 직원 → 본사 직원 업무 요청(본사 직원의 다른 업무는 안 보임)
// ③ 본사가 현장 직원에게 준 업무는 그 현장 관리자(팀장)가 봄 — 다른 현장·일반 직원에게는 404
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, Client, seoulToday } from '../helpers.mjs';

let srv, ctx, sql, A, HQ, MB;
const invite = async (key, name, role, unit) => {
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: `${key}@dagym.test`, name, role, orgUnitIds: [unit] });
  const c = new Client(key);
  await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: `${key}-pass-1234`, ai: true });
  return { client: c, id: (await c.ok('GET', '/api/auth/me')).user.id };
};
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); A = ctx.staffA.client;
  HQ = await invite('hqstaff', '한본사', 'staff', ctx.hq); // 본사 조직의 일반 직원(대표·관리자가 아님)
  MB = await invite('managerb', '정매니저', 'site_manager', ctx.siteB); // 다른 현장 관리자
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const mk = async (c, b) => { const t = await c.ok('POST', '/api/tasks', { approvalRequired: false, ...b }); return t.id ?? t.task?.id; };
const st = async (id) => (await sql`select status from tasks where id = ${id}`)[0].status;
const listed = async (c, qs = '') => { const r = await c.ok('GET', `/api/tasks${qs}`); return (r.tasks ?? r.items ?? []).map((t) => t.id); };

describe('#183 현장 → 본사 업무 요청', () => {
  test('사람 목록: 본사 직원은 내 목록(users)에는 없고 업무 요청 전용(askUsers)에만 — 이름·직책·역할만', async () => {
    const d = await A.ok('GET', '/api/org');
    assert.equal(d.users.some((x) => x.id === HQ.id), false, '메시지·일정 고르기에 쓰는 목록에는 그대로 없음');
    const row = d.askUsers.find((x) => x.id === HQ.id);
    assert.ok(row, '담당자 고르기 전용 목록에 본사 직원');
    assert.deepEqual(Object.keys(row).sort(), ['id', 'name', 'role', 'site_ids', 'title'], '메일·소속은 내려가지 않음(#212 담당 현장 id 는 담당자 고르기 정렬용)');
    assert.equal(d.askUsers.some((x) => x.id === ctx.staffB.id || x.id === MB.id), false, '다른 현장 사람은 여전히 안 보임');
    assert.ok(d.hqIds.includes(HQ.id) && d.hqIds.includes(ctx.ownerId), '본사 사람 표시');
    assert.equal(d.hqIds.includes(ctx.staffA.id), false);
    // 대표·본사 직원 쪽: 이미 다 보이므로 전용 목록은 비어 있음
    assert.deepEqual((await ctx.owner.ok('GET', '/api/org')).askUsers, []);
    assert.equal((await HQ.client.ok('GET', '/api/org')).askUsers.length, 0);
  });

  test('현장 직원이 본사 직원에게 업무 요청 → 둘 다 보고, 요청자가 계속 봄(진행 상태·댓글) · 본사 직원의 다른 업무는 404', async () => {
    const other = await mk(ctx.owner, { title: '본사 내부 업무(급여 정산)', orgUnitId: ctx.hq, assigneeId: HQ.id });
    const id = await mk(A, { title: '강남점 비품 구매 요청', orgUnitId: ctx.siteA, assigneeId: HQ.id });
    assert.equal((await A.ok('GET', `/api/tasks/${id}`)).task.title, '강남점 비품 구매 요청');
    assert.equal((await HQ.client.ok('GET', `/api/tasks/${id}`)).task.assignee_id, HQ.id);
    assert.ok((await listed(A, '?view=requested')).includes(id), "요청자의 '내가 요청한 업무'에");
    assert.ok((await listed(HQ.client, '?view=my')).includes(id) || (await listed(HQ.client)).includes(id), '본사 직원의 목록에');
    await HQ.client.ok('POST', `/api/tasks/${id}/comments`, { body: '이번 주 안에 처리하겠습니다' });
    await HQ.client.ok('PATCH', `/api/tasks/${id}`, { status: 'in_progress' });
    const seen = await A.ok('GET', `/api/tasks/${id}`);
    assert.equal(seen.task.status, 'in_progress');
    // 본사 직원의 다른 업무: 상세 404 · 목록·검색에 없음
    assert.equal((await A.req('GET', `/api/tasks/${other}`)).status, 404);
    assert.equal((await A.req('PATCH', `/api/tasks/${other}`, { title: 'x' })).status, 404);
    for (const qs of ['', '?view=all', `?assigneeId=${HQ.id}`, `?q=${encodeURIComponent('급여 정산')}`]) assert.equal((await listed(A, qs)).includes(other), false, `목록 ${qs || '(기본)'}에 없음`);
    // 업무량·일정도 안 보임
    assert.equal((await A.req('GET', `/api/availability?userId=${HQ.id}&date=${seoulToday()}`)).status, 403);
    // 관계없는 다른 현장 직원에게는 이 요청 업무도 안 보임
    assert.equal((await ctx.staffB.client.req('GET', `/api/tasks/${id}`)).status, 404);
  });
});

describe('#183 검토 필수 — 요청자가 켜고 끔', () => {
  test('만들 때 켬 → 담당자의 [완료]는 검토 요청 · 요청자(직원)가 끄고 켬 · 담당자는 못 바꿈', async () => {
    const id = await mk(A, { title: '견적 받아 주세요', orgUnitId: ctx.siteA, assigneeId: HQ.id, reviewRequired: true });
    assert.equal((await A.ok('GET', `/api/tasks/${id}`)).task.review_required, true);
    const no = await HQ.client.req('PATCH', `/api/tasks/${id}`, { reviewRequired: false });
    assert.equal(no.status, 403); assert.match(JSON.stringify(no.body), /요청자·관리자만/);
    await HQ.client.ok('PATCH', `/api/tasks/${id}`, { status: 'done' });
    assert.equal(await st(id), 'review', '완료 대신 검토 요청');
    await A.ok('PATCH', `/api/tasks/${id}`, { status: 'done' });
    assert.equal(await st(id), 'done', '요청자(직원)가 확인해 끝냄');
    // 만든 뒤 켜기·끄기
    const id2 = await mk(A, { title: '나중에 켜는 업무', orgUnitId: ctx.siteA, assigneeId: HQ.id });
    assert.equal((await sql`select review_required from tasks where id = ${id2}`)[0].review_required, false, '기본은 꺼짐');
    await A.ok('PATCH', `/api/tasks/${id2}`, { reviewRequired: true });
    await HQ.client.ok('PATCH', `/api/tasks/${id2}`, { status: 'done' });
    assert.equal(await st(id2), 'review');
    await A.ok('PATCH', `/api/tasks/${id2}`, { status: 'in_progress', reviewNote: '수량 다시' });
    await A.ok('PATCH', `/api/tasks/${id2}`, { reviewRequired: false });
    await HQ.client.ok('PATCH', `/api/tasks/${id2}`, { status: 'done' });
    assert.equal(await st(id2), 'done', '끄면 담당자가 바로 완료');
  });
});

describe('#183 본사가 현장 직원에게 준 업무 — 그 현장 관리자가 봄', () => {
  test('본사 조직에 놓인 업무여도 담당 직원의 현장 관리자는 보기(수정 불가) · 다른 현장 관리자·직원은 404', async () => {
    const id = await mk(HQ.client, { title: '본사 요청: 시설 점검표 제출', orgUnitId: ctx.hq, assigneeId: ctx.staffA.id });
    assert.equal((await sql`select org_unit_id from tasks where id = ${id}`)[0].org_unit_id, ctx.hq);
    const M = ctx.managerA.client;
    assert.equal((await M.ok('GET', `/api/tasks/${id}`)).task.title, '본사 요청: 시설 점검표 제출');
    assert.ok((await listed(M, '?view=all')).includes(id) || (await listed(M)).includes(id), '현장 관리자의 목록에');
    assert.equal((await M.req('PATCH', `/api/tasks/${id}`, { title: '바꿔 보기' })).status, 403, '보기만 — 내용 수정은 요청자·담당자');
    assert.equal((await MB.client.req('GET', `/api/tasks/${id}`)).status, 404, '다른 현장 관리자');
    assert.equal((await ctx.staffB.client.req('GET', `/api/tasks/${id}`)).status, 404, '다른 현장 직원');
    assert.equal((await listed(MB.client, '?view=all')).includes(id), false);
  });

  test('본사 사람이 준 업무만 — 다른 현장 직원이 준 업무·본사 직원끼리의 업무는 넓어지지 않음', async () => {
    const side = await mk(ctx.staffB.client, { title: '판교에서 강남 직원에게', orgUnitId: ctx.siteB, assigneeId: ctx.staffA.id });
    assert.equal((await ctx.managerA.client.req('GET', `/api/tasks/${side}`)).status, 404, '요청자가 본사 사람이 아니면 현장 관리자에게 안 열림');
    const inner = await mk(ctx.owner, { title: '본사 직원끼리', orgUnitId: ctx.hq, assigneeId: HQ.id });
    assert.equal((await ctx.managerA.client.req('GET', `/api/tasks/${inner}`)).status, 404);
    assert.equal((await ctx.managerA.client.req('GET', `/api/tasks/${inner}`)).status, 404);
    // 일반 직원(관리자 아님)은 같은 현장 동료가 본사에서 받은 업무를 못 봄
    const mine = await mk(HQ.client, { title: '본사 요청: 최매니저에게', orgUnitId: ctx.hq, assigneeId: ctx.managerA.id });
    assert.equal((await A.req('GET', `/api/tasks/${mine}`)).status, 404);
  });
});
