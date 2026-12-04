// #218(데스크톱 12/05 · 대표) 새 업무 기본 부서 = 묶음 단계(부서·본부)보다 본사·팀 → 주 소속 → 장 · 대표·관리자는 남의 업무도 부서만 옮김(알림 없음·이력)
// 막힘: 관리자가 아니면 남의 업무 부서를 못 옮김 · 부서 옮기기에 다른 내용을 섞으면 그대로 403 · 다른 회사 팀으로는 못 옮김
// 부서·팀 이름은 모두 지어낸 이름
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx, other;
const agree = { terms: true, age14: true, privacy: true, ai: true };
let HQ, DEPT, TEAM, otherTeam;
before(async () => {
  await resetDb();
  srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1', SIGNUP_APPROVAL: '0', SIGNUP_IP_PER_DAY: '50' });
  sql = testDb(); ctx = await bootstrap();
  other = new Client('ceo@other-218.test');
  const r = await other.ok('POST', '/api/auth/signup', { email: 'ceo@other-218.test', password: 'signup-pass-1234', name: '다른대표218', mode: 'team', company: '다른상사218', size: '2-10', industry: '제조', agree });
  await other.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  otherTeam = (await other.ok('POST', '/api/teams', { name: '다른회사팀218', members: [] })).id;
  // 본사(주 소속 = 처음 넣은 곳) · 그 아래 묶음 부서(장) · 부서 아래 팀(현장 직원)
  HQ = (await ctx.owner.ok('POST', '/api/teams', { name: '본사218', kind: 'hq', members: [{ userId: ctx.ownerId, lead: true }, { userId: ctx.managerA.id, lead: false }] })).id;
  DEPT = (await ctx.owner.ok('POST', '/api/teams', { name: '운영부218', kind: 'dept', parentId: HQ, members: [{ userId: ctx.managerA.id, lead: true }] })).id;
  TEAM = (await ctx.owner.ok('POST', '/api/teams', { name: '운영팀218', kind: 'team', parentId: DEPT, members: [{ userId: ctx.staffA.id, lead: true }, { userId: ctx.staffB.id, lead: false }] })).id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const notes = async (uid) => Number((await sql`select count(*)::int n from notifications where user_id = ${uid}`)[0].n);
let mine, mine2;

test('새 업무 기본 부서: 본사가 주 소속이고 묶음 부서의 장이면 → 본사(예전: 장인 부서로 감)', async () => {
  const [p] = await sql`select t.name from team_members m join teams t on t.id = m.team_id where m.user_id = ${ctx.managerA.id} and m.is_primary`;
  assert.equal(p.name, '본사218', '처음 넣은 곳이 주 소속');
  mine = (await ctx.managerA.client.ok('POST', '/api/tasks', { title: '본부장 업무 218', orgUnitId: ctx.siteA, approvalRequired: false })).id;
  assert.equal((await sql`select team_id from tasks where id = ${mine}`)[0].team_id, HQ, '묶음 부서(장)가 아니라 본사');
  mine2 = (await ctx.managerA.client.ok('POST', '/api/tasks', { title: '본부장 업무 218-2', orgUnitId: ctx.siteA, assigneeId: ctx.managerA.id, approvalRequired: false })).id;
  assert.equal((await sql`select team_id from tasks where id = ${mine2}`)[0].team_id, HQ);
  // 팀 직원은 자기 팀 그대로
  const s = (await ctx.staffA.client.ok('POST', '/api/tasks', { title: '팀 직원 업무 218', orgUnitId: ctx.siteA, approvalRequired: false })).id;
  assert.equal((await sql`select team_id from tasks where id = ${s}`)[0].team_id, TEAM);
  // 부서를 직접 고르면 그대로
  const d = (await ctx.managerA.client.ok('POST', '/api/tasks', { title: '부서 지정 업무 218', orgUnitId: ctx.siteA, teamId: DEPT, approvalRequired: false })).id;
  assert.equal((await sql`select team_id from tasks where id = ${d}`)[0].team_id, DEPT);
});

test('대표는 남의 업무도 부서만 옮김 — 알림 없음 · 업무 이력에 남음 · 내용은 여전히 못 고침', async () => {
  await sql`update tasks set team_id = ${DEPT} where id = any(${[mine, mine2]}::uuid[])`; // 예전 규칙으로 잘못 들어간 상태
  const n0 = await notes(ctx.managerA.id);
  const t = await ctx.owner.ok('PATCH', `/api/tasks/${mine}`, { teamId: HQ });
  assert.equal((await sql`select team_id from tasks where id = ${mine}`)[0].team_id, HQ);
  assert.ok(t);
  assert.equal(await notes(ctx.managerA.id), n0, '부서 옮기기는 알림을 보내지 않음');
  const [a] = await sql`select actor_id, changes from activities where entity_type = 'task' and entity_id = ${mine} and changes ? 'teamId' order by id desc limit 1`;
  assert.equal(a.actor_id, ctx.ownerId, '누가 옮겼는지 이력에');
  assert.deepEqual(a.changes.teamId, { from: DEPT, to: HQ });
  // 부서 옮기기에 다른 내용을 섞으면 그대로 막힘
  const bad = await ctx.owner.req('PATCH', `/api/tasks/${mine}`, { teamId: DEPT, title: '대표가 바꾼 제목' });
  assert.equal(bad.status, 403);
  assert.equal((await sql`select title, team_id from tasks where id = ${mine}`)[0].title, '본부장 업무 218');
  assert.equal((await ctx.owner.req('PATCH', `/api/tasks/${mine}`, { title: '대표가 바꾼 제목' })).status, 403, '내용은 요청자·담당자만(그대로)');
  // 여러 건 한 번에(선택 → 부서 옮기기) · 되돌리기
  const r = await ctx.owner.ok('POST', '/api/tasks/bulk', { ids: [mine, mine2], action: 'patch', patch: { teamId: TEAM } });
  assert.deepEqual(r.done.sort(), [mine, mine2].sort());
  assert.deepEqual(r.skipped, []);
  assert.deepEqual((await sql`select distinct team_id from tasks where id = any(${[mine, mine2]}::uuid[])`).map((x) => x.team_id), [TEAM]);
  await ctx.owner.ok('POST', '/api/tasks/bulk', { ids: [mine, mine2], action: 'patch', each: { [mine]: { teamId: HQ }, [mine2]: { teamId: HQ } } });
  assert.deepEqual((await sql`select distinct team_id from tasks where id = any(${[mine, mine2]}::uuid[])`).map((x) => x.team_id), [HQ]);
  assert.equal(await notes(ctx.managerA.id), n0, '여러 건도 알림 없음');
});

test('막힘: 관리자가 아니면 남의 업무 부서를 못 옮김 · 다른 회사 팀으로는 못 옮김', async () => {
  const s = await ctx.staffB.client.req('PATCH', `/api/tasks/${mine}`, { teamId: TEAM });
  assert.ok([403, 404].includes(s.status), `직원 ${s.status}`);
  const m = await ctx.staffA.client.req('PATCH', `/api/tasks/${mine}`, { teamId: TEAM });
  assert.ok([403, 404].includes(m.status), `팀장(관리자 아님) ${m.status}`);
  const b = await ctx.staffB.client.ok('POST', '/api/tasks/bulk', { ids: [mine], action: 'patch', patch: { teamId: TEAM } });
  assert.deepEqual(b.done, []);
  assert.equal((await sql`select team_id from tasks where id = ${mine}`)[0].team_id, HQ, '그대로');
  const o = await ctx.owner.req('PATCH', `/api/tasks/${mine}`, { teamId: otherTeam });
  assert.equal(o.status, 400, '다른 회사 팀 = 없는 팀');
  assert.equal((await sql`select team_id from tasks where id = ${mine}`)[0].team_id, HQ);
  // 다른 회사 대표는 이 회사 업무를 못 봄
  assert.equal((await other.req('PATCH', `/api/tasks/${mine}`, { teamId: otherTeam })).status, 404);
});
