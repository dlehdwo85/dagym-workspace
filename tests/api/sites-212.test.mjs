// #212 담당 현장(데스크톱 12/05 · 대표 확정) — 현장 목록 = 지점 보고의 현장 목록(줄임 이름) · 사람마다 담당 현장 여러 곳 ·
// 표시 규칙(1곳 줄임 이름(#219 대표 12/05 '좁은 곳은 줄임 이름') · 2곳 'A·B' · 3곳 이상 'A·B 외 n', 줄임 이름 비우면 자동 제안) · 보는 권한과는 상관없음(표시·담당 후보 정렬용)
// 막힘: 직원은 못 바꿈 · 다른 회사 계정 404 · 다른 회사 현장 400 · 숨긴 현장은 표시·목록에서 빠지고 배정은 남음 · 현장 지우면 배정도 · 계정 삭제하면 배정도
// 현장 이름은 모두 지어낸 이름
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx, other, otherOwnerId;
const agree = { terms: true, age14: true, privacy: true, ai: true };
before(async () => {
  await resetDb();
  srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1', SIGNUP_APPROVAL: '0', SIGNUP_IP_PER_DAY: '50' });
  sql = testDb(); ctx = await bootstrap();
  other = new Client('ceo@other-212.test');
  const r = await other.ok('POST', '/api/auth/signup', { email: 'ceo@other-212.test', password: 'signup-pass-1234', name: '다른대표212', mode: 'team', company: '다른상사212', size: '2-10', industry: '제조', agree });
  await other.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  otherOwnerId = (await other.ok('GET', '/api/auth/me')).user.id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const badges = async (c = ctx.owner) => c.ok('GET', '/api/people/badges');
const patch = (c, id, body) => c.req('PATCH', `/api/admin/users/${id}`, body);
let A, B, C, D;

test('현장 목록 줄임 이름 저장 · 담당 현장 1곳 = 줄임 이름 · 2곳 = 줄임 이름 A·B · 3곳 = A·B 외 1 · 직책과 함께', async () => {
  const s = await ctx.owner.ok('PUT', '/api/branch-reports/setup', { sites: [
    { name: '가나포레 다라 1단지' }, { name: '마바스테이트 사아', shortName: '마바' }, { name: '자차카타센트럴아파트' }, { name: '파하지점' },
  ] });
  [A, B, C, D] = s.sites.map((x) => x.id);
  assert.deepEqual(s.sites.map((x) => x.short_name ?? null), [null, '마바', null, null], '줄임 이름은 적은 곳만 저장(비우면 자동 제안)');
  assert.equal((await ctx.owner.ok('GET', '/api/branch-reports/setup')).sites.find((x) => x.id === B).short_name, '마바');

  await ctx.owner.ok('PATCH', `/api/admin/users/${ctx.staffA.id}`, { title: '운영팀장', siteIds: [A] });
  await ctx.owner.ok('PATCH', `/api/admin/users/${ctx.managerA.id}`, { siteIds: [B, A] });
  await ctx.owner.ok('PATCH', `/api/admin/users/${ctx.staffB.id}`, { siteIds: [D, C, B] });
  const b = await badges();
  assert.equal(b.sites[ctx.staffA.id], '다라1', '1곳 = 줄임 이름(#219 — 좁은 곳)');
  assert.equal(b.siteNames[ctx.staffA.id], '가나포레 다라 1단지', '누르면 전체 이름');
  assert.equal(b.sites[ctx.managerA.id], '다라1·마바', '2곳 = 현장 목록 순서 · 줄임 이름(비우면 자동 제안)');
  assert.equal(b.sites[ctx.staffB.id], '마바·자차카타 외 1', '3곳 = A·B 외 1');
  assert.equal(b.siteNames[ctx.staffB.id], '마바스테이트 사아, 자차카타센트럴아파트, 파하지점', '누르면 전체 이름');
  assert.equal(b.people[ctx.staffA.id], '운영팀장', '직책 표시는 그대로');
  assert.equal(b.sites[ctx.ownerId], undefined, '담당 현장이 없으면 표시 없음');
  // 줄임 이름 고치면 바로 반영
  await ctx.owner.ok('PUT', '/api/branch-reports/setup', { sites: [{ id: A, name: '가나포레 다라 1단지', shortName: '다라' }, { id: B, name: '마바스테이트 사아', shortName: '마바' }, { id: C, name: '자차카타센트럴아파트' }, { id: D, name: '파하지점' }] });
  assert.equal((await badges()).sites[ctx.managerA.id], '다라·마바');
  // 같은 회사 직원도 표시는 봄(담당 후보 고르기용)
  assert.equal((await badges(ctx.staffA.client)).sites[ctx.managerA.id], '다라·마바');
});

test('사람 목록(/api/org): 현장 목록(숨김 빼고) · 사람별 site_ids · 관리 화면 목록에도', async () => {
  const d = await ctx.owner.ok('GET', '/api/org');
  assert.deepEqual(d.sites.map((x) => [x.name, x.short]), [['가나포레 다라 1단지', '다라'], ['마바스테이트 사아', '마바'], ['자차카타센트럴아파트', '자차카타'], ['파하지점', '파하']]);
  assert.deepEqual(d.users.find((u) => u.id === ctx.managerA.id).site_ids, [A, B], '현장 목록 순서');
  assert.deepEqual(d.users.find((u) => u.id === ctx.ownerId).site_ids, []);
  const s = await ctx.staffA.client.ok('GET', '/api/org');
  assert.equal(s.sites.length, 4, '직원 화면도 담당자 고르기 정렬에 씀');
  assert.deepEqual(s.users.find((u) => u.id === ctx.managerA.id)?.site_ids, [A, B], '같은 조직 사람의 담당 현장');
  assert.ok(!s.users.some((u) => u.id === ctx.staffB.id), '보이는 사람 범위는 그대로(다른 조직 직원은 목록에 없음)');
  const rows = (await ctx.owner.ok('GET', '/api/admin/users')).users;
  assert.deepEqual(rows.find((u) => u.id === ctx.staffB.id).site_ids, [B, C, D]);
});

test('막힘: 직원은 못 바꿈 · 다른 회사 대표는 404 · 다른 회사 현장·없는 현장 400 · 다른 회사에는 현장 목록이 안 보임', async () => {
  const st = (await patch(ctx.staffA.client, ctx.staffB.id, { siteIds: [A] })).status;
  assert.ok([403, 404].includes(st), `직원 막힘 ${st}`);
  assert.ok([403, 404].includes((await patch(ctx.managerA.client, ctx.managerA.id, { siteIds: [A, B, C] })).status), '현장 관리자도 자기 것을 못 바꿈');
  assert.equal((await patch(other, ctx.staffA.id, { siteIds: [] })).status, 404, '다른 회사 계정은 없는 것처럼');
  const [os] = await sql`insert into branch_sites (tenant, name, sort) values ((select tenant from users where id = ${otherOwnerId}), '다른회사현장212', 0) returning id`;
  assert.equal((await patch(ctx.owner, ctx.staffA.id, { siteIds: [os.id] })).status, 400, '다른 회사 현장');
  assert.equal((await patch(ctx.owner, ctx.staffA.id, { siteIds: [A, '00000000-0000-4000-8000-000000000000'] })).status, 400, '없는 현장');
  assert.equal((await patch(other, otherOwnerId, { siteIds: [A] })).status, 400, '다른 회사 대표가 우리 현장을 고를 수 없음');
  assert.deepEqual((await sql`select site_id from user_sites where user_id = ${ctx.staffA.id}`).map((r) => r.site_id), [A], '막힌 요청은 바꾸지 않음');
  const ob = await badges(other);
  assert.deepEqual([ob.sites, ob.siteNames], [{}, {}], '다른 회사 표시에는 우리 현장이 없음');
  assert.ok(!ob.people[ctx.staffA.id], '다른 회사 사람 직책도 안 보임(기존 그대로)');
  const od = await other.ok('GET', '/api/org');
  assert.deepEqual(od.sites.map((x) => x.name), ['다른회사현장212'], '다른 회사 사람 목록에는 자기 회사 현장만(우리 현장 없음)');
  await sql`delete from branch_sites where id = ${os.id}`;
});

test('보는 권한과 상관없음: 담당 현장을 정해도 다른 직원 업무가 열리지 않음', async () => {
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '현장212 권한 확인 업무', assigneeId: ctx.staffB.id, orgUnitId: ctx.siteB, approvalRequired: false });
  // staffA 는 A 현장 담당 · staffB 업무(다른 조직)는 그대로 404
  assert.equal((await ctx.staffA.client.req('GET', `/api/tasks/${t.id}`)).status, 404);
  await ctx.owner.ok('PATCH', `/api/admin/users/${ctx.staffA.id}`, { siteIds: [A, B, C, D] });
  assert.equal((await ctx.staffA.client.req('GET', `/api/tasks/${t.id}`)).status, 404, '같은 현장 담당이 돼도 보는 권한은 부서·팀 그대로');
  await ctx.owner.ok('PATCH', `/api/admin/users/${ctx.staffA.id}`, { siteIds: [A] });
});

test('숨긴 현장: 표시·목록에서 빠지고 배정은 남음(다시 보이면 돌아옴) · 현장을 지우면 배정도 지워짐', async () => {
  await ctx.owner.ok('PUT', '/api/branch-reports/setup', { sites: [{ id: A, name: '가나포레 다라 1단지', shortName: '다라' }, { id: B, name: '마바스테이트 사아', shortName: '마바' }, { id: C, name: '자차카타센트럴아파트', hidden: true }, { id: D, name: '파하지점' }] });
  let b = await badges();
  assert.equal(b.sites[ctx.staffB.id], '마바·파하', '숨긴 현장은 빼고 2곳');
  assert.ok(!(await ctx.owner.ok('GET', '/api/org')).sites.some((x) => x.id === C));
  // 숨긴 현장이 있는 사람을 편집해도 숨긴 배정은 남음
  await ctx.owner.ok('PATCH', `/api/admin/users/${ctx.staffB.id}`, { siteIds: [D] });
  assert.equal((await patch(ctx.owner, ctx.staffB.id, { siteIds: [C] })).status, 400, '숨긴 현장은 새로 고를 수 없음');
  await ctx.owner.ok('PUT', '/api/branch-reports/setup', { sites: [{ id: A, name: '가나포레 다라 1단지', shortName: '다라' }, { id: B, name: '마바스테이트 사아', shortName: '마바' }, { id: C, name: '자차카타센트럴아파트' }, { id: D, name: '파하지점' }] });
  b = await badges();
  assert.equal(b.sites[ctx.staffB.id], '자차카타·파하', '다시 보이면 숨겼던 배정이 돌아옴');
  // 보고서 없는 현장 지우기 → 배정도 지워짐
  await ctx.owner.ok('PUT', '/api/branch-reports/setup', { sites: [{ id: A, name: '가나포레 다라 1단지', shortName: '다라' }, { id: B, name: '마바스테이트 사아', shortName: '마바' }, { id: D, name: '파하지점' }] });
  assert.equal((await sql`select count(*)::int as n from user_sites where site_id = ${C}`)[0].n, 0);
  assert.equal((await badges()).sites[ctx.staffB.id], '파하', '1곳 = 줄임 이름');
});

test('계정 삭제하면 담당 현장 배정도 지워짐 · 퇴사자는 표시 안 됨', async () => {
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'site1@del-212.test', name: '현장지울212', role: 'staff', orgUnitIds: [ctx.hq] });
  const c1 = new Client('site1'); await c1.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'site1-pass-1234', ai: true });
  await ctx.owner.ok('PATCH', `/api/admin/users/${inv.userId}`, { siteIds: [A, D] });
  assert.equal((await badges()).sites[inv.userId], '다라·파하');
  await ctx.owner.ok('POST', `/api/admin/users/${inv.userId}/leave`, {});
  assert.equal((await badges()).sites[inv.userId], undefined, '퇴사자는 표시 목록에 없음');
  assert.equal((await sql`select count(*)::int as n from user_sites where user_id = ${inv.userId}`)[0].n, 2, '퇴사만으로는 배정 기록이 남음(복직 대비)');
  await ctx.owner.ok('POST', `/api/admin/users/${inv.userId}/delete`, {});
  assert.equal((await sql`select count(*)::int as n from user_sites where user_id = ${inv.userId}`)[0].n, 0, '계정 삭제 = 배정도 지움');
});

test('심사용(체험) 계정에는 담당 현장을 정하지 않음', async () => {
  const [demo] = await sql`select id from users where tenant = 'default' and coalesce(is_demo, false) limit 1`;
  if (!demo) return; // 시험 DB 에 심사용 계정이 없으면 건너뜀
  assert.equal((await patch(ctx.owner, demo.id, { siteIds: [A] })).status, 400);
});
