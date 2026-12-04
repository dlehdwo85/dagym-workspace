// #184 대표 12/04 설계 1): 회사 설정 '직원은 자기 부서·팀만'(own) — 기존 회사는 지금 그대로(부서·팀별), 새로 가입한 회사는 기본 켬
// 켜면: 본사가 아닌 직원은 ① 본사 조직에 놓인(팀 없는) 업무를 조직 길로 못 봄 ② '회사 전체' 공개 업무도 못 봄.
// 그대로: 내가 맡았거나 요청한 업무 · 내 부서·팀 업무 · 팀장 길 · 본사 사람(본사 팀 구성원)은 다 봄
// 새는 길 4: 캘린더 '업무 시간' 블록은 그 업무를 못 보는 사람에게 업무 이름 대신 '업무 시간'
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, Client, seoulToday } from '../helpers.mjs';

let srv, ctx, sql, A, B, HQ;
const invite = async (owner, key, email, name, role, unit) => {
  const inv = await owner.ok('POST', '/api/admin/users', { email, name, role, orgUnitIds: [unit] });
  const c = new Client(key);
  await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: `${key}-pass-1234`, ai: true });
  return { client: c, id: (await c.ok('GET', '/api/auth/me')).user.id };
};
before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  A = ctx.staffA.client; B = ctx.staffB.client;
  HQ = await invite(ctx.owner, 'hqstaff184', 'hqstaff184@dagym.test', '한본사', 'staff', ctx.hq);
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const mk = async (c, b) => { const t = await c.ok('POST', '/api/tasks', { approvalRequired: false, ...b }); return t.id ?? t.task?.id; };
const listed = async (c, qs = '') => { const r = await c.ok('GET', `/api/tasks${qs}`); return (r.tasks ?? r.items ?? []).map((t) => t.id); };
const st = async (c, id) => (await c.req('GET', `/api/tasks/${id}`)).status;
/** 못 보는 업무: 상세·수정 404, 목록(기본·전체·검색)에 없음 */
const hidden = async (c, id, word, why) => {
  assert.equal(await st(c, id), 404, `${why} — 상세 404`);
  assert.equal((await c.req('PATCH', `/api/tasks/${id}`, { title: 'x' })).status, 404, `${why} — 수정 404`);
  for (const qs of ['', '?view=all', `?q=${encodeURIComponent(word)}`]) assert.equal((await listed(c, qs)).includes(id), false, `${why} — 목록 ${qs || '(기본)'}`);
  const s = await c.ok('GET', `/api/search?q=${encodeURIComponent(word)}`);
  assert.equal(JSON.stringify(s).includes(id), false, `${why} — 통합 검색`);
};

describe('#184 기존 회사(여러 조직): 기본은 지금 그대로 · 켜면 회사 전체 공개 길만 닫힘', () => {
  const N = {};
  test('기본 = 부서·팀별(바뀐 것 없음) · 설정 보기는 누구나, 바꾸기는 대표만', async () => {
    const own = await ctx.owner.ok('GET', '/api/org/share-mode');
    assert.deepEqual([own.mode, own.canEdit], ['team', true]);
    assert.equal(typeof own.affected.ownTasks, 'number');
    assert.equal((await A.ok('GET', '/api/org/share-mode')).mode, 'team');
    for (const c of [A, ctx.managerA.client, HQ.client]) assert.equal((await c.req('PUT', '/api/org/share-mode', { mode: 'own' })).status, 403, '대표만');
    assert.equal((await sql`select staff_own_only from tenants where id = (select tenant from users where id = ${ctx.ownerId})`)[0].staff_own_only, false);
  });

  test("'자기 부서·팀만'으로 바꾸면: 현장 직원에게 다른 현장의 '회사 전체' 업무가 닫힘 · 본사 직원·대표는 그대로 · 자기 현장 업무는 그대로", async () => {
    N.open = await mk(ctx.owner, { title: '판교 회사전체184 공지 업무', orgUnitId: ctx.siteB, assigneeId: ctx.staffB.id });
    await ctx.owner.ok('PUT', `/api/tasks/${N.open}/share`, { share: 'company' });
    N.site = await mk(ctx.owner, { title: '강남 현장184 업무', orgUnitId: ctx.siteA, assigneeId: ctx.managerA.id });
    N.hq = await mk(ctx.owner, { title: '본사 내부184 업무', orgUnitId: ctx.hq, assigneeId: HQ.id });
    assert.equal(await st(A, N.open), 200, "부서·팀별에서는 '회사 전체'로 연 업무가 다른 현장 직원에게 보임(지금 동작)");
    assert.equal(await st(A, N.hq), 404, '본사 조직 업무는 현장 직원에게 원래 안 보임');

    const r = await ctx.owner.ok('PUT', '/api/org/share-mode', { mode: 'own' });
    assert.equal(r.changed, true);
    const [a] = await sql`select detail from audit_logs where action = 'org.share_mode' order by id desc limit 1`;
    assert.deepEqual([a.detail.from, a.detail.to], ['team', 'own']);
    assert.equal((await A.ok('GET', '/api/org/share-mode')).mode, 'own');

    await hidden(A, N.open, '회사전체184', '다른 현장 회사 전체 업무');
    await hidden(A, N.hq, '내부184', '본사 조직 업무');
    assert.equal(await st(A, N.site), 200, '자기 현장(조직) 업무는 그대로');
    assert.ok((await listed(A, '?view=all')).includes(N.site));
    assert.equal(await st(B, N.open), 200, '담당자는 그대로');
    // 본사 사람(본사 조직 구성원 · 조직이 여러 개인 회사)·대표는 전부 그대로
    for (const id of [N.open, N.site, N.hq]) { assert.equal(await st(HQ.client, id), 200, '본사 직원'); assert.equal(await st(ctx.owner, id), 200, '대표'); }
    const oall = await listed(ctx.owner, '?view=all'), hall = await listed(HQ.client, '?view=all');
    for (const id of [N.open, N.site, N.hq]) { assert.ok(oall.includes(id), '대표 목록'); assert.ok(hall.includes(id), '본사 직원 목록'); }
    // 업무마다 고르던 '공개 범위'는 이 설정에서는 쓰지 않음(상세가 알려 줌)
    assert.equal((await ctx.owner.ok('GET', `/api/tasks/${N.site}`)).orgOwnOnly, true);
  });

  test('현장 → 본사 요청·현장 관리자 길(#183)은 그대로', async () => {
    const up = await mk(A, { title: '본사에 요청184', orgUnitId: ctx.siteA, assigneeId: HQ.id });
    assert.equal(await st(HQ.client, up), 200); assert.equal(await st(A, up), 200);
    const down = await mk(HQ.client, { title: '본사가 준 업무184', orgUnitId: ctx.hq, assigneeId: ctx.staffA.id });
    assert.equal(await st(A, down), 200, '담당자');
    assert.equal(await st(ctx.managerA.client, down), 200, '담당 직원의 현장 관리자');
    assert.equal(await st(B, down), 404);
  });

  test('다시 부서·팀별로 돌리면 예전 그대로', async () => {
    await ctx.owner.ok('PUT', '/api/org/share-mode', { mode: 'team' });
    assert.equal(await st(A, N.open), 200);
    assert.equal((await ctx.owner.ok('GET', `/api/tasks/${N.site}`)).orgOwnOnly, false);
    assert.equal((await ctx.owner.ok('PUT', '/api/org/share-mode', { mode: 'team' })).changed, false, '같은 값이면 바뀐 것 없음');
  });
});

describe('#184 새로 가입한 회사(조직 하나): 기본 켬 — 직원은 자기 업무·자기 팀만', () => {
  let C, cid, unit, X, Y, Z, L; const N = {}; const T = {};
  before(async () => {
    C = new Client('ceo184');
    const r = await C.ok('POST', '/api/auth/signup', { email: 'ceo@own-1204.test', password: 'signup-pass-1234', name: '오대표', mode: 'team', company: '새로상사', industry: 'IT·소프트웨어', industries: ['IT·소프트웨어'], agree: { terms: true, age14: true, privacy: true, ai: true } });
    await C.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
    cid = (await C.ok('GET', '/api/auth/me')).user.id;
    const units = await sql`select id, type from org_units where tenant = (select tenant from users where id = ${cid}) and active`;
    assert.equal(units.length, 1, '새 회사는 조직 하나'); unit = units[0].id;
    X = await invite(C, 'x184', 'x@own-1204.test', '엑스', 'staff', unit);
    Y = await invite(C, 'y184', 'y@own-1204.test', '와이', 'staff', unit);
    Z = await invite(C, 'z184', 'z@own-1204.test', '제트', 'staff', unit);
    L = await invite(C, 'l184', 'l@own-1204.test', '엘팀장', 'staff', unit);
  });

  test('가입하면 기본이 자기 부서·팀만', async () => {
    assert.equal((await C.ok('GET', '/api/org/share-mode')).mode, 'own');
    assert.equal((await sql`select staff_own_only, share_mode from tenants where id = (select tenant from users where id = ${cid})`)[0].staff_own_only, true);
    assert.equal((await X.client.ok('GET', '/api/org/share-mode')).mode, 'own');
  });

  test('팀 없는 업무: 맡은 사람·요청자만 — 같은 회사 다른 직원에게는 404(상세·수정·목록·검색)', async () => {
    N.toX = await mk(C, { title: '엑스에게 준 견적184 정리', orgUnitId: unit, assigneeId: X.id });
    N.ceo = await mk(C, { title: '대표 혼자 보는 급여184 검토', orgUnitId: unit, assigneeId: cid });
    N.byY = await mk(Y.client, { title: '와이가 만든 메모184 업무', orgUnitId: unit, assigneeId: Y.id });
    assert.equal(await st(X.client, N.toX), 200, '담당자');
    assert.ok((await listed(X.client)).includes(N.toX));
    await hidden(Y.client, N.toX, '견적184', '다른 직원이 맡은 업무');
    await hidden(X.client, N.ceo, '급여184', '대표 업무');
    await hidden(X.client, N.byY, '메모184', '다른 직원이 만든 업무');
    for (const id of [N.toX, N.ceo, N.byY]) assert.equal(await st(C, id), 200, '대표는 전부');
    const all = await listed(C, '?view=all');
    for (const id of [N.toX, N.ceo, N.byY]) assert.ok(all.includes(id), '대표 목록에도 전부');
    // 직원이 자기 업무를 '회사 전체'로 열려고 해도 넓어지지 않음(회사 공유 길이 닫혀 있음)
    await X.client.req('PUT', `/api/tasks/${N.toX}/share`, { share: 'company' });
    assert.equal(await st(Y.client, N.toX), 404);
  });

  test('부서·팀 업무: 구성원만 · 팀장은 팀원이 맡은 업무도 봄 · 본사 팀 구성원은 전부 봄', async () => {
    T.dept = (await C.ok('POST', '/api/teams', { name: '개발부', kind: 'dept', members: [] })).id;
    T.dev = (await C.ok('POST', '/api/teams', { name: '개발팀', kind: 'team', parentId: T.dept, members: [{ userId: L.id, lead: true }, { userId: X.id, lead: false }] })).id;
    N.team = await mk(C, { title: '개발팀 배포184 점검', orgUnitId: unit, teamId: T.dev, assigneeId: L.id });
    assert.equal(await st(X.client, N.team), 200, '같은 팀');
    await hidden(Y.client, N.team, '배포184', '다른 팀 업무');
    assert.equal(await st(L.client, N.toX), 200, '팀장은 팀원(엑스)이 맡은 업무를 봄');
    assert.equal(await st(L.client, N.ceo), 404, '팀장도 대표 업무는 못 봄');
    assert.equal(await st(L.client, N.byY), 404, '팀장도 다른 팀 사람 업무는 못 봄');
    // 본사 팀(경영지원 같은 본사 조직) 구성원 = 본사 사람 → 팀 없는 회사 업무를 그대로 봄
    assert.equal(await st(Z.client, N.toX), 404, '본사 팀에 넣기 전');
    T.hq = (await C.ok('POST', '/api/teams', { name: '경영지원', kind: 'hq', members: [{ userId: cid, lead: true }, { userId: Z.id, lead: false }] })).id; // 구성원이 있으면 대표 1명 필수
    for (const id of [N.toX, N.ceo, N.byY]) assert.equal(await st(Z.client, id), 200, '본사 팀 구성원');
    assert.ok((await listed(Z.client, '?view=all')).includes(N.ceo));
  });

  test("대표가 '부서·팀별'로 바꾸면 조직 길이 열림(예전 동작) → 다시 켜면 닫힘", async () => {
    assert.equal((await Y.client.req('PUT', '/api/org/share-mode', { mode: 'team' })).status, 403);
    await C.ok('PUT', '/api/org/share-mode', { mode: 'team' });
    assert.equal(await st(Y.client, N.toX), 200, '조직이 하나인 회사 — 부서·팀별이면 팀 없는 업무는 모두 봄');
    assert.equal(await st(Y.client, N.team), 404, '격리 팀 업무는 그대로');
    await C.ok('PUT', '/api/org/share-mode', { mode: 'own' });
    assert.equal(await st(Y.client, N.toX), 404);
  });

  test('다른 회사와는 원래대로 서로 404', async () => {
    assert.equal(await st(ctx.owner, N.toX), 404);
    assert.equal(await st(X.client, (await mk(ctx.owner, { title: '다짐 업무', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id }))), 404);
  });
});

describe("#184 새는 길 4: 캘린더 '업무 시간' 블록의 업무 이름", () => {
  test('그 업무를 못 보는 사람에게는 제목이 업무 시간 · 연결 업무 없음 — 목록·상세·검색 모두', async () => {
    const d = seoulToday();
    const t = await mk(ctx.owner, { title: '판교 비공개 단가184 협상', orgUnitId: ctx.siteB, assigneeId: ctx.staffB.id });
    const cal = (await ctx.owner.ok('GET', '/api/calendars')).calendars.find((x) => x.type === 'company').id;
    const ev = (await ctx.owner.ok('POST', '/api/events', { calendarId: cal, title: '판교 비공개 단가184 협상', start: `${d}T09:00:00+09:00`, end: `${d}T10:00:00+09:00`, taskId: t, kind: 'task_block' })).id;
    const range = `?from=${encodeURIComponent(`${d}T00:00:00+09:00`)}&to=${encodeURIComponent(`${d}T23:59:00+09:00`)}`;
    const rowOf = async (c) => (await c.ok('GET', `/api/events${range}`)).events.find((e) => e.id === ev);
    // 못 보는 사람(다른 현장 직원)
    const a = await rowOf(A);
    assert.ok(a, '회사 캘린더 일정이라 시간은 보임');
    assert.equal(a.title, '업무 시간'); assert.equal(a.taskId, null); assert.equal(a.blockTask, null);
    assert.equal(JSON.stringify(a).includes('단가184'), false, '목록 어디에도 업무 이름 없음');
    const da = await A.ok('GET', `/api/events/${ev}`);
    assert.equal(da.event.title, '업무 시간'); assert.equal(da.task, null); assert.equal(da.event.task_id, null);
    assert.equal(JSON.stringify(da).includes('단가184'), false, '상세 어디에도 업무 이름 없음');
    assert.equal(JSON.stringify(await A.ok('GET', `/api/search?q=${encodeURIComponent('단가184')}`)).includes(ev), false, '검색에도 없음');
    // 볼 수 있는 사람(담당자·대표)은 그대로
    for (const c of [B, ctx.owner]) {
      const r = await rowOf(c);
      assert.equal(r.title, '판교 비공개 단가184 협상'); assert.equal(r.blockTask?.id, t);
      assert.equal((await c.ok('GET', `/api/events/${ev}`)).task?.id, t);
    }
  });
});
