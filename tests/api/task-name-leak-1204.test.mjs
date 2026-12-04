// #182 데스크톱 12/04 '업무 보기 새는 길 5·6' — 볼 수 없는 업무의 이름이 다른 화면으로 새지 않게(이미 있는 보기 규칙을 지키게 하는 것, 동작을 넓히지 않음)
// ① 하위 업무만 맡은 사람에게 상위 업무 이름 ② 선행 업무 이름·마감(끝났는지만 남김) ③ 선행 업무 id 넣기로 이름 보기 ④ 연락처 상세의 연결 업무
// ⑤ 견적 목록의 업무 이름 ⑥ 대화방 목록의 업무 대화방 ⑦ 프로젝트 업무 수·완료 수 ⑧ 프로젝트 숫자 칸 합계 ⑨ 영업 거래처 상세의 업무·댓글
// 볼 수 있는 사람(대표·그 업무 관계자)에게는 그대로 보인다
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, A, secretParent, secretDep, child, mineT;
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); A = ctx.staffA.client;
  const mk = async (b) => (await ctx.owner.ok('POST', '/api/tasks', { approvalRequired: false, ...b })).id;
  // staffA 는 A 현장 소속 — B 현장 업무는 못 본다
  secretParent = await mk({ title: '비공개 상위 업무', orgUnitId: ctx.siteB, assigneeId: ctx.staffB.id });
  secretDep = await mk({ title: '비공개 선행 업무', orgUnitId: ctx.siteB, assigneeId: ctx.staffB.id, dueDate: '2026-12-31' });
  child = await mk({ title: '내가 맡은 하위 업무', orgUnitId: ctx.siteB, assigneeId: ctx.staffA.id, parentId: secretParent });
  mineT = await mk({ title: '내 업무(선행 있음)', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id, dependsOn: [secretDep] });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const hasText = (o, s) => JSON.stringify(o).includes(s);

describe('#182 볼 수 없는 업무 이름이 새는 길', () => {
  test('전제: staffA 는 두 업무 상세가 404', async () => {
    for (const id of [secretParent, secretDep]) assert.equal((await A.req('GET', `/api/tasks/${id}`)).status, 404);
  });

  test('① 상위 업무 이름 — 하위 업무만 맡은 사람에게는 숨김(상위가 있다는 것만), 볼 수 있는 사람은 그대로', async () => {
    const d = await A.ok('GET', `/api/tasks/${child}`);
    assert.equal(d.task.parent_id, secretParent); assert.equal(d.task.parent_title, null); assert.equal(d.task.parent_hidden, true);
    assert.ok(!hasText(d, '비공개 상위 업무'), '응답 어디에도 이름 없음');
    const o = await ctx.owner.ok('GET', `/api/tasks/${child}`);
    assert.equal(o.task.parent_title, '비공개 상위 업무'); assert.ok(!o.task.parent_hidden);
  });

  test('② 선행 업무 — 이름·마감 숨기고 끝났는지만 · 끝나면 done 으로 · 볼 수 있는 사람은 그대로', async () => {
    const d = await A.ok('GET', `/api/tasks/${mineT}`);
    assert.deepEqual(d.dependencies, [{ id: secretDep, title: null, status: 'todo', due_date: null, hidden: true }]);
    assert.ok(!hasText(d, '비공개 선행 업무'));
    assert.equal((await ctx.owner.ok('GET', `/api/tasks/${mineT}`)).dependencies[0].title, '비공개 선행 업무');
    await ctx.staffB.client.ok('PATCH', `/api/tasks/${secretDep}`, { status: 'in_progress' });
    assert.equal((await A.ok('GET', `/api/tasks/${mineT}`)).dependencies[0].status, 'todo', '진행 중 같은 자세한 상태는 안 알려 줌');
    await ctx.staffB.client.ok('PATCH', `/api/tasks/${secretDep}`, { status: 'done' });
    assert.equal((await A.ok('GET', `/api/tasks/${mineT}`)).dependencies[0].status, 'done', '끝났는지는 알아야 내 업무를 끝낼 수 있음');
  });

  test('③ 선행 업무 id 넣기 — 볼 수 없는 업무는 새로 못 건다(없는 업무와 같은 답) · 이미 걸린 것은 그대로 둘 수 있음', async () => {
    const neu = await A.req('POST', '/api/tasks', { title: '이름 캐내기', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id, approvalRequired: false, dependsOn: [secretParent] });
    assert.equal(neu.status, 400); assert.match(JSON.stringify(neu.body), /선행 업무를 찾을 수 없습니다/);
    const ghost = await A.req('POST', '/api/tasks', { title: '없는 업무', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id, approvalRequired: false, dependsOn: ['00000000-0000-0000-0000-00000000abcd'] });
    assert.deepEqual([ghost.status, JSON.stringify(ghost.body)], [neu.status, JSON.stringify(neu.body)], '없는 업무와 구별되지 않음');
    const own = (await A.ok('POST', '/api/tasks', { title: '내 다른 업무', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id, approvalRequired: false })).id;
    assert.equal((await A.req('PATCH', `/api/tasks/${own}`, { dependsOn: [secretParent] })).status, 400, '고치기로도 못 건다');
    // 이미 걸려 있던 숨은 선행은 그대로 두고 내가 볼 수 있는 것만 더할 수 있다
    const ok = await A.req('PATCH', `/api/tasks/${mineT}`, { dependsOn: [secretDep, own] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual((await sql`select depends_on_id from task_dependencies where task_id = ${mineT}`).map((r) => r.depends_on_id).sort(), [secretDep, own].sort());
    const boss = (await ctx.owner.ok('POST', '/api/tasks', { title: '대표 업무', orgUnitId: ctx.siteA, assigneeId: ctx.ownerId, approvalRequired: false })).id;
    assert.equal((await ctx.owner.req('PATCH', `/api/tasks/${boss}`, { dependsOn: [secretParent] })).status, 200, '볼 수 있는 사람은 건다');
  });

  test('④ 연락처 상세의 연결 업무 — 볼 수 있는 것만', async () => {
    const c = (await ctx.owner.ok('POST', '/api/contacts', { name: '홍고객', phone: '010-2222-3333' })).id;
    await sql`insert into contact_tasks (contact_id, task_id) values (${c}, ${secretParent}), (${c}, ${mineT})`;
    const a = await A.ok('GET', `/api/contacts/${c}`);
    assert.deepEqual(a.tasks.map((t) => t.title), ['내 업무(선행 있음)']); assert.ok(!hasText(a, '비공개 상위 업무'));
    assert.equal((await ctx.owner.ok('GET', `/api/contacts/${c}`)).tasks.length, 2);
  });

  test('⑤ 견적 목록 — 볼 수 없는 업무에 붙은 견적은 목록에서도 빠짐(상세는 원래 404)', async () => {
    await ctx.owner.ok('PUT', '/api/org/company-profiles', { key: 'dagym', name: '시험 회사', ceo: '김대표', bizNo: '123-45-67890', address: '서울 강남구 테헤란로 1', phone: '02-000-0000', email: 'hello@dagym.test', isDefault: true });
    const items = [{ name: '시험 품목', qty: 1, unitPrice: 10000 }];
    const q1 = await ctx.owner.ok('POST', '/api/quotes', { company: 'dagym', to: { name: '거래처 가' }, items, taskId: secretParent });
    const q2 = await ctx.owner.ok('POST', '/api/quotes', { company: 'dagym', to: { name: '거래처 나' }, items, taskId: mineT });
    const q3 = await ctx.owner.ok('POST', '/api/quotes', { company: 'dagym', to: { name: '거래처 다' }, items });
    const id = (q) => q.id ?? q.quote?.id;
    const a = await A.ok('GET', '/api/quotes');
    assert.deepEqual(a.quotes.map((q) => q.id).sort(), [id(q2), id(q3)].sort(), JSON.stringify(a.quotes.map((q) => q.to_name)));
    assert.ok(!hasText(a, '비공개 상위 업무'));
    assert.equal((await A.req('GET', `/api/quotes/${id(q1)}`)).status, 404);
    assert.equal((await ctx.owner.ok('GET', '/api/quotes')).quotes.length, 3);
  });

  test('⑥ 대화방 목록 — 업무 대화방은 그 업무를 지금 볼 수 있을 때만(권한이 없어진 뒤 이름·마지막 메시지가 남던 길)', async () => {
    const room = (await ctx.owner.ok('POST', '/api/chat/rooms', { kind: 'task', taskId: secretParent })).id;
    await ctx.owner.ok('POST', `/api/chat/rooms/${room}/messages`, { body: '비공개 대화 내용' }).catch(async () => { await sql`insert into chat_messages (room_id, author_id, body) values (${room}, ${ctx.ownerId}, '비공개 대화 내용')`; });
    await sql`insert into chat_members (room_id, user_id) values (${room}, ${ctx.staffA.id}) on conflict do nothing`; // 예전에 참여했던 사람(지금은 권한 없음)
    const a = await A.ok('GET', '/api/chat/rooms');
    assert.ok(!a.rooms.some((r) => r.id === room)); assert.ok(!hasText(a, '비공개 상위 업무')); assert.ok(!hasText(a, '비공개 대화 내용'));
    assert.ok((await ctx.owner.ok('GET', '/api/chat/rooms')).rooms.some((r) => r.id === room), '볼 수 있는 사람은 그대로');
    // 협업자가 되면 다시 보인다
    await ctx.owner.ok('PATCH', `/api/tasks/${secretParent}`, { collaboratorIds: [ctx.staffA.id] });
    assert.ok((await A.ok('GET', '/api/chat/rooms')).rooms.some((r) => r.id === room));
    await ctx.owner.ok('PATCH', `/api/tasks/${secretParent}`, { collaboratorIds: [] });
  });

  test('⑦ 프로젝트 업무 수·완료 수 ⑧ 숫자 칸 합계 — 내가 볼 수 있는 업무만 센다', async () => {
    const pid = (await ctx.owner.ok('POST', '/api/projects', { name: '합계 시험 프로젝트', orgUnitId: ctx.siteA })).id;
    const num = (await ctx.owner.ok('POST', `/api/projects/${pid}/fields`, { name: '비용', type: 'number' })).id;
    const t1 = (await ctx.owner.ok('POST', '/api/tasks', { title: '보이는 업무', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id, projectId: pid, approvalRequired: false })).id;
    const t2 = (await ctx.owner.ok('POST', '/api/tasks', { title: '안 보이는 업무', orgUnitId: ctx.siteA, assigneeId: ctx.ownerId, projectId: pid, approvalRequired: false })).id;
    await ctx.owner.ok('PUT', `/api/tasks/${t1}/fields/${num}`, { value: 100 });
    await ctx.owner.ok('PUT', `/api/tasks/${t2}/fields/${num}`, { value: 900 });
    await ctx.owner.ok('PATCH', `/api/tasks/${t2}`, { status: 'done' });
    await sql`update tasks set org_unit_id = ${ctx.siteB} where id = ${t2}`; // 같은 프로젝트의 다른 현장 업무(staffA 는 못 봄)
    const row = async (c) => (await c.ok('GET', '/api/projects')).projects.find((p) => p.id === pid);
    const a = await row(A);
    assert.deepEqual([a.task_count, a.done_count], [1, 0], '직원: 보이는 업무만');
    const o = await row(ctx.owner);
    assert.deepEqual([o.task_count, o.done_count], [2, 1], '대표: 전부');
    const sum = async (c) => (await c.ok('GET', `/api/projects/${pid}/field-summary`)).summary.find((f) => f.fieldId === num);
    assert.deepEqual([(await sum(A)).total, (await sum(A)).count], [100, 1]);
    assert.deepEqual([(await sum(ctx.owner)).total, (await sum(ctx.owner)).count], [1000, 2]);
  });

  test('⑨ 영업 거래처 상세 — 거래처에 걸린 업무·그 댓글은 볼 수 있는 것만', async () => {
    await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })}) on conflict (key) do nothing`;
    await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
    await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
    await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['sales'] });
    const [lead] = await sql`insert into sales_leads (tenant, name, status) values ('default', '시험 거래처', '연락중') returning id`;
    await sql`update tasks set lead_id = ${lead.id} where id in (${secretParent}, ${mineT})`;
    await ctx.owner.ok('POST', `/api/tasks/${secretParent}/comments`, { body: '비공개 댓글 내용' });
    const a = await A.req('GET', `/api/sales/src?view=lead&id=${lead.id}`);
    assert.equal(a.status, 200, JSON.stringify(a.body).slice(0, 300));
    assert.deepEqual(a.body.wTasks.map((t) => t.title), ['내 업무(선행 있음)']);
    assert.ok(!hasText(a.body, '비공개 상위 업무')); assert.ok(!hasText(a.body, '비공개 댓글 내용'));
    const o = await ctx.owner.ok('GET', `/api/sales/src?view=lead&id=${lead.id}`);
    assert.equal(o.wTasks.length, 2); assert.ok(hasText(o, '비공개 댓글 내용'), '볼 수 있는 사람은 그대로');
  });
});
