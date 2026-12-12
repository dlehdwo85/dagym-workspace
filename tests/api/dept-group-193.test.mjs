// #193 앞부분(데스크톱 12/04 ⓐ): 회사 설정 '부서는 묶음만'
//  · 켜기 전 미리보기: 아래에 팀이 있는 부서(묶음 부서)에 직접 있는 장 아닌 사람·걸린 업무 → 옮길 팀(이미 들어가 있는 아래 팀 먼저 제안)
//  · 고르지 않고 켜면 400 · 고른 대로 옮긴 뒤 켜짐(주 소속·대화방도 따라감)
//  · 켜진 동안: 묶음 부서에 업무 배정 400 · 장 아닌 사람 넣기 400(부서·팀 편집·초대) · 자동으로 고르는 부서는 묶음 부서를 건너뜀 · /api/teams 에 group 표시
//  · 아래에 팀이 없는 부서·본사는 그대로 · 끄면 예전대로 · 대표·관리자만
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql;
before(async () => { await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('부서는 묶음만: 미리보기 → 옮기고 켜기 → 켜진 동안 막음 → 끄기', async () => {
  const S = ctx.staffA.id, M = ctx.managerA.id, B = ctx.staffB.id;
  const dept = (await ctx.owner.ok('POST', '/api/teams', { name: '묶음시험부', kind: 'dept', members: [{ userId: M, lead: true }, { userId: S, lead: false }, { userId: B, lead: false }] })).id;
  const t1 = (await ctx.owner.ok('POST', '/api/teams', { name: '묶음시험1팀', kind: 'team', parentId: dept, members: [{ userId: B, lead: true }] })).id;
  const t2 = (await ctx.owner.ok('POST', '/api/teams', { name: '묶음시험2팀', kind: 'team', parentId: dept, members: [] })).id;
  const solo = (await ctx.owner.ok('POST', '/api/teams', { name: '팀없는부', kind: 'dept', members: [{ userId: S, lead: true }] })).id; // 아래 팀 없음 → 묶음 아님
  const task = (await ctx.owner.ok('POST', '/api/tasks', { title: '묶음시험부 업무', teamId: dept, orgUnitId: ctx.hq, approvalRequired: false })).id;

  // 권한: 직원은 미리보기·켜기 못 함
  assert.equal((await ctx.staffA.client.req('GET', '/api/teams/dept-group')).status, 403);
  assert.equal((await ctx.staffA.client.req('PUT', '/api/teams/dept-group', { on: true })).status, 403);
  // 미리보기
  const pv = await ctx.owner.ok('GET', '/api/teams/dept-group');
  assert.equal(pv.on, false);
  assert.deepEqual(pv.units.map((u) => u.name), ['묶음시험부'], '아래 팀이 있는 부서만');
  const u = pv.units[0];
  assert.deepEqual(u.children.map((c) => c.name), ['묶음시험1팀', '묶음시험2팀']);
  assert.deepEqual(u.members.map((m) => [m.name, m.suggestTeamId, m.alreadyInChild]).sort(), [['박직원', t1, true], ['이직원', t1, false]].sort(), '부서장(최매니저)은 빠짐 · 이미 들어가 있는 아래 팀을 먼저 제안');
  assert.deepEqual([u.tasks.open, u.tasks.done], [1, 0]);
  // 고르지 않고 켜면 400 · 다른 부서 팀으로 옮기기 400
  assert.equal((await ctx.owner.req('PUT', '/api/teams/dept-group', { on: true })).status, 400);
  assert.equal((await ctx.owner.req('PUT', '/api/teams/dept-group', { on: true, memberMoves: [{ fromTeamId: dept, userId: S, toTeamId: solo }] })).status, 400);
  assert.equal((await ctx.owner.ok('GET', '/api/teams/dept-group')).on, false, '실패하면 아무것도 안 바뀜');
  // 옮기고 켜기
  const r = await ctx.owner.ok('PUT', '/api/teams/dept-group', { on: true,
    memberMoves: [{ fromTeamId: dept, userId: S, toTeamId: t2 }, { fromTeamId: dept, userId: B, toTeamId: t1 }], taskMoves: [{ fromTeamId: dept, toTeamId: t2 }] });
  assert.deepEqual([r.on, r.moved], [true, { members: 2, tasks: 1 }]);
  const mem = async (teamId) => (await sql`select user_id, is_lead from team_members where team_id = ${teamId} order by user_id`).map((x) => [x.user_id, x.is_lead]);
  assert.deepEqual(await mem(dept), [[M, true]], '부서에는 부서장만');
  assert.ok((await mem(t2)).some(([id]) => id === S));
  assert.equal((await sql`select team_id from tasks where id = ${task}`)[0].team_id, t2, '부서에 걸린 업무 → 고른 팀');
  const room = await sql`select 1 from chat_members cm join chat_rooms r on r.id = cm.room_id where r.team_id = ${dept} and cm.user_id = ${S}`;
  assert.equal(room.length, 0, '부서 대화방에서도 빠짐');
  // /api/teams group 표시
  const teams = await ctx.owner.ok('GET', '/api/teams');
  assert.deepEqual(teams.teams.filter((t) => t.group).map((t) => t.name), ['묶음시험부']);
  assert.equal(teams.deptGroupOnly, true);
  // 켜진 동안: 묶음 부서 업무 배정 400 · 팀·팀 없는 부서는 됨
  const no = await ctx.owner.req('POST', '/api/tasks', { title: '부서에 바로', teamId: dept, orgUnitId: ctx.hq, approvalRequired: false });
  assert.equal(no.status, 400); assert.match(no.body.error.message, /아래 팀에 배정/);
  await ctx.owner.ok('POST', '/api/tasks', { title: '팀에', teamId: t1, orgUnitId: ctx.hq, approvalRequired: false });
  await ctx.owner.ok('POST', '/api/tasks', { title: '팀 없는 부서에', teamId: solo, orgUnitId: ctx.hq, approvalRequired: false });
  const ver = (await sql`select version from tasks where id = ${task}`)[0].version;
  assert.equal((await ctx.owner.req('PATCH', `/api/tasks/${task}`, { teamId: dept, version: ver })).status, 400, '옮기기도 막음');
  // 자동으로 고를 때는 묶음 부서를 건너뜀: 부서장(묶음 부서만 소속)이 만든 업무 → 부서 없이
  const mine = await ctx.managerA.client.ok('POST', '/api/tasks', { title: '부서장이 만든 업무', orgUnitId: ctx.siteA, approvalRequired: false });
  assert.equal((await sql`select team_id from tasks where id = ${mine.id}`)[0].team_id, null);
  // 장 아닌 사람 넣기 400: 부서·팀 편집 · 초대
  const bad = await ctx.owner.req('PATCH', `/api/teams/${dept}`, { members: [{ userId: M, lead: true }, { userId: S, lead: false }] });
  assert.equal(bad.status, 400); assert.match(bad.body.error.message, /부서장만/);
  assert.equal((await ctx.owner.req('POST', '/api/admin/users', { email: 'g193@dagym.test', name: '묶음초대', role: 'staff', orgUnitIds: [ctx.hq], teamIds: [dept] })).status, 400);
  await ctx.owner.ok('POST', '/api/admin/users', { email: 'g193b@dagym.test', name: '팀초대', role: 'staff', orgUnitIds: [ctx.hq], teamIds: [t1] });
  // 끄기 → 예전대로
  await ctx.owner.ok('PUT', '/api/teams/dept-group', { on: false });
  assert.equal((await ctx.owner.ok('GET', '/api/teams')).teams.some((t) => t.group), false);
  await ctx.owner.ok('POST', '/api/tasks', { title: '끈 뒤 부서에', teamId: dept, orgUnitId: ctx.hq, approvalRequired: false });
  await ctx.owner.ok('PATCH', `/api/teams/${dept}`, { members: [{ userId: M, lead: true }, { userId: S, lead: false }] });
});
