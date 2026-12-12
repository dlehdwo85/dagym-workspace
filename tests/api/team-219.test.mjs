// #219(데스크톱 12/05 · 대표) 팀 화면에서 만든 업무 = 그 팀 · 남에게 주는 업무 = 담당자 주 소속 · 현장 관리는 사용자 관리에서
// ② teamHint(화면에서 고른 팀): 넣을 수 있으면 그 팀, 못 넣으면 조용히 기본 규칙(403 없음) · 다른 회사 팀은 무시 · 직접 고른 부서가 우선
// ③ /api/admin/sites: 대표·관리자만(직원 403·404, 다른 회사 404) · 현장마다 담당 직원 · 작성·검토 담당은 그대로 · 퇴사자 배정 기록은 남김 · #297 보고 작성·검토 담당도 현장 줄에서(같은 회사·재직만, 보낸 칸만 바꿈, 퇴사하면 비움·넘기기) ·
//    다른 회사 사람·심사용 계정 400 · 숨긴 현장 배정은 그대로 · 보고 화면 저장(줄임 이름 안 보냄)은 줄임 이름을 지우지 않음
// 보안(새는 길): 현장 담당이 돼도 다른 팀 업무가 열리지 않음 · teamHint 로 남의 팀에 끼워 넣을 수 없음
// 부서·팀·현장 이름은 모두 지어낸 이름
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx, other, otherTeam;
const agree = { terms: true, age14: true, privacy: true, ai: true };
let HQ, OPS, SALES;
before(async () => {
  await resetDb();
  srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1', SIGNUP_APPROVAL: '0', SIGNUP_IP_PER_DAY: '50' });
  sql = testDb(); ctx = await bootstrap();
  other = new Client('ceo@other-219.test');
  const r = await other.ok('POST', '/api/auth/signup', { email: 'ceo@other-219.test', password: 'signup-pass-1234', name: '다른대표219', mode: 'team', company: '다른상사219', size: '2-10', industry: '제조', agree });
  await other.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  otherTeam = (await other.ok('POST', '/api/teams', { name: '다른회사팀219', members: [] })).id;
  // 본사(대표·매니저) · 운영팀(이직원 장·박직원) · 영업팀(아무도 아님)
  HQ = (await ctx.owner.ok('POST', '/api/teams', { name: '본사219', kind: 'hq', members: [{ userId: ctx.ownerId, lead: true }, { userId: ctx.managerA.id, lead: false }] })).id;
  OPS = (await ctx.owner.ok('POST', '/api/teams', { name: '운영팀219', kind: 'team', parentId: HQ, members: [{ userId: ctx.staffA.id, lead: true }, { userId: ctx.staffB.id, lead: false }] })).id;
  SALES = (await ctx.owner.ok('POST', '/api/teams', { name: '영업팀219', kind: 'team', parentId: HQ, members: [] })).id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const teamOf = async (id) => (await sql`select team_id from tasks where id = ${id}`)[0].team_id;
const make = (c, body) => c.ok('POST', '/api/tasks', { approvalRequired: false, ...body });

test('② 팀 화면(teamHint)에서 만든 업무 = 그 팀 — 대표가 운영팀 화면에서 자기 이름으로 추가해도 운영팀', async () => {
  const mine = (await make(ctx.owner, { title: '팀화면 대표 업무 219', orgUnitId: ctx.hq })).id;
  assert.equal(await teamOf(mine), HQ, '팀을 안 고르면 예전대로 대표 소속(본사)');
  const a = (await make(ctx.owner, { title: '운영팀 화면 대표 업무 219', orgUnitId: ctx.hq, teamHint: OPS })).id;
  assert.equal(await teamOf(a), OPS, '②c 대표 이름이어도 운영팀 화면이면 운영팀');
  const b = (await make(ctx.owner, { title: '운영팀 화면 직원 업무 219', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id, teamHint: OPS })).id;
  assert.equal(await teamOf(b), OPS);
  const c = (await make(ctx.owner, { title: '영업팀 화면 업무 219', orgUnitId: ctx.hq, teamHint: SALES })).id;
  assert.equal(await teamOf(c), SALES, '대표는 구성원이 아닌 팀에도 넣을 수 있음');
  // 직접 고른 부서가 화면 팀보다 우선
  const d = (await make(ctx.owner, { title: '직접 고른 부서 219', orgUnitId: ctx.hq, teamId: HQ, teamHint: OPS })).id;
  assert.equal(await teamOf(d), HQ);
  // 하위 업무는 부모 업무 부서(화면 팀 무시)
  const sub = (await make(ctx.owner, { title: '하위 업무 219', orgUnitId: ctx.hq, parentId: a, teamHint: SALES })).id;
  assert.equal(await teamOf(sub), OPS);
  // teamHint 는 저장 칸이 아님 — 고칠 때 보내도 부서가 바뀌지 않음
  await ctx.owner.req('PATCH', `/api/tasks/${a}`, { teamHint: SALES });
  assert.equal(await teamOf(a), OPS);
});

test('② 남에게 주는 업무(팀을 안 고름) = 담당자의 주 소속 · 내 업무는 예전 규칙', async () => {
  const t = (await make(ctx.owner, { title: '대표가 이직원에게 219', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id })).id;
  assert.equal(await teamOf(t), OPS, '대표(본사) → 운영팀 직원 = 운영팀(예전: 본사)');
  const m = (await make(ctx.owner, { title: '대표가 매니저에게 219', orgUnitId: ctx.siteA, assigneeId: ctx.managerA.id })).id;
  assert.equal(await teamOf(m), HQ, '담당자 주 소속이 본사면 본사');
  const s = (await make(ctx.staffA.client, { title: '이직원 자기 업무 219', orgUnitId: ctx.siteA })).id;
  assert.equal(await teamOf(s), OPS);
});

test('보안: 넣을 수 없는 팀(teamHint)은 조용히 기본 규칙 — 남의 팀·다른 회사 팀에 끼워 넣을 수 없음, 직접 고르면 그대로 403', async () => {
  // 운영팀 직원이 영업팀 화면(볼 수 없는 팀)을 주소로 넣어 보냄 → 오류 없이 자기 팀
  const r = await ctx.staffB.client.req('POST', '/api/tasks', { title: '남의 팀 끼워넣기 219', orgUnitId: ctx.siteB, teamHint: SALES, approvalRequired: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await teamOf(r.body.id), OPS, '영업팀이 아니라 자기 팀');
  const r2 = await ctx.staffB.client.req('POST', '/api/tasks', { title: '본사 끼워넣기 219', orgUnitId: ctx.siteB, teamHint: HQ, approvalRequired: false });
  assert.equal(r2.status, 200);
  assert.equal(await teamOf(r2.body.id), OPS, '본사도 아님');
  const r3 = await ctx.owner.req('POST', '/api/tasks', { title: '다른 회사 팀 219', orgUnitId: ctx.hq, teamHint: otherTeam, approvalRequired: false });
  assert.equal(r3.status, 200);
  assert.equal(await teamOf(r3.body.id), HQ, '다른 회사 팀은 무시');
  assert.equal((await ctx.owner.req('POST', '/api/tasks', { title: '다른 회사 팀 직접 219', orgUnitId: ctx.hq, teamId: otherTeam, approvalRequired: false })).status >= 400, true, '직접 고르면 막힘(그대로)');
  assert.equal((await ctx.staffB.client.req('POST', '/api/tasks', { title: '영업팀 직접 219', orgUnitId: ctx.siteB, teamId: SALES, approvalRequired: false })).status, 403, '직원이 남의 팀을 직접 고르면 403(그대로)');
  // 영업팀 업무는 운영팀 직원에게 그대로 안 보임
  const sv = (await make(ctx.owner, { title: '영업팀 전용 업무 219', orgUnitId: ctx.hq, teamHint: SALES })).id;
  assert.equal((await ctx.staffB.client.req('GET', `/api/tasks/${sv}`)).status, 404, '다른 팀 업무는 열리지 않음');
  assert.equal((await ctx.staffA.client.req('GET', `/api/tasks/${sv}`)).status, 404);
});

// ── ③ 사용자 관리 › 현장
let A, B, C;
test('③ 현장 목록·담당 직원: 대표 저장 → 배정 · 작성·검토 담당은 그대로 · 1곳 = 줄임 이름', async () => {
  const s0 = await ctx.owner.ok('PUT', '/api/branch-reports/setup', { sites: [{ name: '가나 1단지' }, { name: '마바스테이트', shortName: '마바' }, { name: '사아센터' }] });
  [A, B, C] = s0.sites.map((x) => x.id);
  await ctx.owner.ok('PUT', '/api/branch-reports/setup', { sites: s0.sites.map((x) => ({ id: x.id, name: x.name, writerUserId: x.id === A ? ctx.staffA.id : null, reviewerUserId: ctx.managerA.id })) });
  const g = await ctx.owner.ok('GET', '/api/admin/sites');
  assert.deepEqual(g.sites.slice(0, 2).map((x) => [x.name, x.short]), [['가나 1단지', '가나1'], ['마바스테이트', '마바']], '줄임 이름(비우면 자동 제안)');
  assert.ok(g.users.some((u) => u.id === ctx.staffA.id));
  const d = await ctx.owner.ok('PUT', '/api/admin/sites', { sites: [
    { id: A, name: '가나 1단지', shortName: '가나', userIds: [ctx.staffA.id, ctx.managerA.id] },
    { id: B, name: '마바스테이트', shortName: '마바', userIds: [ctx.managerA.id] },
    { id: C, name: '사아센터', userIds: [] },
  ] });
  assert.deepEqual(d.sites.find((x) => x.id === A).userIds.sort(), [ctx.staffA.id, ctx.managerA.id].sort());
  assert.deepEqual((await sql`select site_id from user_sites where user_id = ${ctx.managerA.id}`).map((r) => r.site_id).sort(), [A, B].sort());
  const [sa] = await sql`select short_name, writer_user_id, reviewer_user_id from branch_sites where id = ${A}`;
  assert.deepEqual([sa.short_name, sa.writer_user_id, sa.reviewer_user_id], ['가나', ctx.staffA.id, ctx.managerA.id], '작성·검토 담당은 사용자 관리 저장에 지워지지 않음');
  const b = await ctx.owner.ok('GET', '/api/people/badges');
  assert.equal(b.sites[ctx.staffA.id], '가나', '1곳 = 줄임 이름');
  assert.equal(b.sites[ctx.managerA.id], '가나·마바');
  // 사람 편집 화면(siteIds)과 같은 배정을 봄
  assert.deepEqual((await ctx.owner.ok('GET', '/api/admin/users')).users.find((u) => u.id === ctx.staffA.id).site_ids, [A]);
  // 담당 빼기
  await ctx.owner.ok('PUT', '/api/admin/sites', { sites: [{ id: A, name: '가나 1단지', shortName: '가나', userIds: [ctx.staffA.id] }, { id: B, name: '마바스테이트', shortName: '마바', userIds: [ctx.managerA.id] }, { id: C, name: '사아센터' }] });
  assert.deepEqual((await sql`select site_id from user_sites where user_id = ${ctx.managerA.id}`).map((r) => r.site_id), [B]);
  assert.ok((await sql`select 1 from audit_logs where action = 'sites.assign'`).length >= 1, '감사 기록');
});

test('③ 보고 화면 저장(작성·검토 담당만, 줄임 이름 안 보냄)은 줄임 이름·담당 직원을 지우지 않음', async () => {
  const s = await ctx.owner.ok('GET', '/api/branch-reports/setup');
  await ctx.owner.ok('PUT', '/api/branch-reports/setup', { sites: s.sites.map((x) => ({ id: x.id, name: x.name, hidden: x.hidden, writerUserId: x.writer_user_id ?? null, reviewerUserId: ctx.ownerId })) });
  const rows = await sql`select id, short_name, reviewer_user_id from branch_sites where id = any(${[A, B, C]}::uuid[])`;
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.short_name])), { [A]: '가나', [B]: '마바', [C]: null }, '줄임 이름 그대로');
  assert.ok(rows.every((r) => r.reviewer_user_id === ctx.ownerId), '검토 담당은 바뀜');
  assert.equal((await sql`select count(*)::int n from user_sites where site_id = any(${[A, B]}::uuid[])`)[0].n, 2, '담당 직원 그대로');
});

test('③ 막힘: 직원 403·404 · 다른 회사 404 · 다른 회사 사람·없는 사람 400(바뀌지 않음) · 현장 관리자도 못 바꿈', async () => {
  const body = { sites: [{ id: A, name: '가나 1단지', userIds: [ctx.staffB.id] }, { id: B, name: '마바스테이트' }, { id: C, name: '사아센터' }] };
  for (const c of [ctx.staffA.client, ctx.staffB.client, ctx.managerA.client]) {
    assert.ok([403, 404].includes((await c.req('GET', '/api/admin/sites')).status), 'GET 막힘');
    assert.ok([403, 404].includes((await c.req('PUT', '/api/admin/sites', body)).status), 'PUT 막힘');
  }
  assert.equal((await other.req('GET', '/api/admin/sites')).status, 404, '다른 회사는 없는 것처럼');
  assert.equal((await other.req('PUT', '/api/admin/sites', body)).status, 404);
  const otherId = (await other.ok('GET', '/api/auth/me')).user.id;
  const bad = await ctx.owner.req('PUT', '/api/admin/sites', { sites: [{ id: A, name: '가나 1단지', userIds: [otherId] }, { id: B, name: '마바스테이트' }, { id: C, name: '사아센터' }] });
  assert.equal(bad.status, 400, '다른 회사 사람');
  assert.equal((await ctx.owner.req('PUT', '/api/admin/sites', { sites: [{ id: A, name: '가나 1단지', userIds: ['00000000-0000-4000-8000-000000000000'] }, { id: B, name: '마바스테이트' }, { id: C, name: '사아센터' }] })).status, 400, '없는 사람');
  assert.equal((await sql`select count(*)::int n from user_sites where user_id = ${otherId}`)[0].n, 0);
  assert.equal((await sql`select count(*)::int n from branch_sites where tenant = 'default'`)[0].n, 3, '막힌 요청은 현장 목록도 그대로');
  // 다른 회사 대표가 우리 현장 id 로 저장 시도 → 404(기능 꺼짐) · 우리 현장 그대로
  assert.equal((await sql`select short_name from branch_sites where id = ${A}`)[0].short_name, '가나');
  const [demo] = await sql`select id from users where tenant = 'default' and is_demo limit 1`;
  if (demo) assert.equal((await ctx.owner.req('PUT', '/api/admin/sites', { sites: [{ id: A, name: '가나 1단지', userIds: [demo.id] }, { id: B, name: '마바스테이트' }, { id: C, name: '사아센터' }] })).status, 400, '심사용 계정은 담당 불가');
});

test('③ 퇴사자 배정 기록은 남김 · 숨긴 현장 배정은 그대로 · 현장 담당이 돼도 다른 팀 업무는 안 열림', async () => {
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'left@site-219.test', name: '퇴사예정219', role: 'staff', orgUnitIds: [ctx.hq] });
  const c1 = new Client('left219'); await c1.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'left219-pass-1234', ai: true });
  await ctx.owner.ok('PUT', '/api/admin/sites', { sites: [{ id: A, name: '가나 1단지', shortName: '가나', userIds: [ctx.staffA.id, inv.userId] }, { id: B, name: '마바스테이트', shortName: '마바', userIds: [ctx.managerA.id] }, { id: C, name: '사아센터' }] });
  await ctx.owner.ok('POST', `/api/admin/users/${inv.userId}/leave`, {});
  const g = await ctx.owner.ok('GET', '/api/admin/sites');
  assert.deepEqual(g.sites.find((x) => x.id === A).userIds, [ctx.staffA.id], '퇴사자는 목록에 안 보임');
  await ctx.owner.ok('PUT', '/api/admin/sites', { sites: [{ id: A, name: '가나 1단지', shortName: '가나', userIds: [ctx.staffA.id] }, { id: B, name: '마바스테이트', shortName: '마바', userIds: [ctx.managerA.id] }, { id: C, name: '사아센터' }] });
  assert.equal((await sql`select count(*)::int n from user_sites where user_id = ${inv.userId}`)[0].n, 1, '퇴사자 배정 기록은 남음(복직 대비)');
  // 숨긴 현장: 담당을 비워 보내도 배정 그대로
  await ctx.owner.ok('PUT', '/api/admin/sites', { sites: [{ id: A, name: '가나 1단지', shortName: '가나', userIds: [ctx.staffA.id] }, { id: B, name: '마바스테이트', shortName: '마바', hidden: true, userIds: [] }, { id: C, name: '사아센터' }] });
  assert.equal((await sql`select count(*)::int n from user_sites where site_id = ${B}`)[0].n, 1, '숨긴 현장 배정은 그대로');
  assert.equal((await ctx.owner.ok('GET', '/api/people/badges')).sites[ctx.managerA.id], undefined, '숨긴 현장은 표시에서 빠짐');
  // 이직원을 모든 현장 담당으로 해도 영업팀 업무는 그대로 안 보임
  await ctx.owner.ok('PUT', '/api/admin/sites', { sites: [{ id: A, name: '가나 1단지', shortName: '가나', userIds: [ctx.staffA.id] }, { id: B, name: '마바스테이트', shortName: '마바', userIds: [ctx.staffA.id, ctx.managerA.id] }, { id: C, name: '사아센터', userIds: [ctx.staffA.id] }] });
  const sv = (await make(ctx.owner, { title: '영업팀 현장 무관 업무 219', orgUnitId: ctx.siteB, assigneeId: ctx.managerA.id, teamHint: SALES })).id;
  assert.equal((await ctx.staffA.client.req('GET', `/api/tasks/${sv}`)).status, 404, '현장 담당과 보는 권한은 상관없음');
  // 새 현장 추가 + 담당 한 번에
  const d = await ctx.owner.ok('PUT', '/api/admin/sites', { sites: [...g.sites.map((x) => ({ id: x.id, name: x.name, shortName: x.short_name, hidden: false })), { name: '새 현장219', userIds: [ctx.staffB.id] }] });
  const n = d.sites.find((x) => x.name === '새 현장219');
  assert.ok(n && n.userIds.includes(ctx.staffB.id), '새 현장과 담당을 한 번에');
});

test('#297 지점 보고 작성·검토 담당 = 사용자 관리 현장 줄에서 저장 · 보고 화면과 같은 값 · 보낸 칸만 · 막힘 · 퇴사하면 비움/넘기기', async () => {
  const g0 = await ctx.owner.ok('GET', '/api/admin/sites');
  const base = g0.sites.map((x) => ({ id: x.id, name: x.name, shortName: x.short_name, hidden: x.hidden, userIds: x.userIds }));
  const C0 = (await sql`select writer_user_id, reviewer_user_id from branch_sites where id = ${C}`)[0];
  const put = (c, ext) => c.req('PUT', '/api/admin/sites', { sites: base.map((x) => ({ ...x, ...(ext[x.id] ?? {}) })) });
  assert.equal((await put(ctx.owner, { [A]: { writerUserId: ctx.staffA.id, reviewerUserId: ctx.managerA.id }, [B]: { writerUserId: null, reviewerUserId: ctx.ownerId } })).status, 200);
  const g = await ctx.owner.ok('GET', '/api/admin/sites');
  const pick = (s, id) => s.find((x) => x.id === id);
  assert.deepEqual([pick(g.sites, A).writerUserId, pick(g.sites, A).reviewerUserId, pick(g.sites, B).writerUserId, pick(g.sites, B).reviewerUserId], [ctx.staffA.id, ctx.managerA.id, null, ctx.ownerId]);
  const rs = (await ctx.owner.ok('GET', '/api/branch-reports/setup')).sites;
  assert.deepEqual([pick(rs, A).writer_user_id, pick(rs, A).reviewer_user_id, pick(rs, B).reviewer_user_id], [ctx.staffA.id, ctx.managerA.id, ctx.ownerId], '보고 화면과 같은 값');
  assert.deepEqual((await sql`select writer_user_id, reviewer_user_id from branch_sites where id = ${C}`)[0], C0, '칸을 안 보낸 현장은 그대로');
  assert.ok((await sql`select 1 from audit_logs where action = 'branch_report.people'`).length >= 1, '감사 기록');
  // 막힘: 다른 회사 사람 · 직원·현장 관리자
  const otherId = (await other.ok('GET', '/api/auth/me')).user.id;
  assert.equal((await put(ctx.owner, { [A]: { writerUserId: otherId } })).status, 400, '다른 회사 사람은 담당 불가');
  for (const c of [ctx.staffA.client, ctx.managerA.client]) assert.ok([403, 404].includes((await put(c, { [A]: { writerUserId: ctx.staffB.id } })).status));
  assert.equal((await sql`select writer_user_id from branch_sites where id = ${A}`)[0].writer_user_id, ctx.staffA.id, '막힌 요청은 그대로');
  // 퇴사: 넘기지 않으면 비움 · 넘기기에 고르면 받는 사람에게
  const mk = async (email, name) => {
    const inv = await ctx.owner.ok('POST', '/api/admin/users', { email, name, role: 'staff', orgUnitIds: [ctx.hq] });
    await new Client(name).ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'pass-297-abcd', ai: true });
    return inv.userId;
  };
  const u1 = await mk('w1@site-297.test', '보고담당297'), u2 = await mk('w2@site-297.test', '보고검토297');
  assert.equal((await put(ctx.owner, { [B]: { writerUserId: u1, reviewerUserId: u2 }, [C]: { writerUserId: u2, reviewerUserId: u1 } })).status, 200);
  const ho = await ctx.owner.ok('GET', `/api/admin/users/${u1}/handover`);
  assert.ok(ho.items.some((x) => x.key === 'branch' && x.count === 2), `넘길 일 목록에 지점 보고 담당 2: ${JSON.stringify(ho.items)}`);
  assert.ok(!(await ctx.owner.ok('GET', `/api/admin/users/${ctx.staffB.id}/handover`)).items.some((x) => x.key === 'branch'), '안 맡은 사람은 항목 안 보임');
  await ctx.owner.ok('POST', `/api/admin/users/${u1}/leave`, {});
  const after1 = await sql`select id, writer_user_id, reviewer_user_id from branch_sites where id = any(${[B, C]}::uuid[])`;
  assert.ok(after1.every((r) => r.writer_user_id !== u1 && r.reviewer_user_id !== u1), '퇴사자는 작성·검토 담당에서 빠짐');
  assert.equal(after1.find((r) => r.id === B).reviewer_user_id, u2, '다른 사람 담당은 그대로');
  await ctx.owner.ok('POST', `/api/admin/users/${u2}/handover`, { toUserId: ctx.staffB.id, items: ['branch'] });
  await ctx.owner.ok('POST', `/api/admin/users/${u2}/leave`, {});
  const after2 = await sql`select id, writer_user_id, reviewer_user_id from branch_sites where id = any(${[B, C]}::uuid[])`;
  assert.equal(after2.find((r) => r.id === B).reviewer_user_id, ctx.staffB.id, '넘기기 = 받는 사람이 검토 담당');
  assert.equal(after2.find((r) => r.id === C).writer_user_id, ctx.staffB.id, '넘기기 = 받는 사람이 작성 담당');
});
