// #215(데스크톱 12/05 · 대표 "퇴사처리를 먼저 해야만 삭제 가능 · 삭제 안 하고 퇴사자 정보를 남겨둘 수도 · 퇴사자 관리도 정리")
// ① 계정 삭제는 퇴사자만(재직 중·사용 중지 = '먼저 퇴사 처리') · 예외: 한 번도 들어오지 않은 초대 계정(초대 중·초대 취소됨)
// ② 복직 기한(30일)이 지나도 대표·관리자는 [다시 들이기] — 같은 계정·기록 이어짐 · 관리자가 아니면 400 · 지운 계정은 못 되살림 · 다른 회사 404
//    퇴사자 이메일로 새 초대는 막고 [복직]·[다시 들이기] 안내(다른 회사에는 퇴사 사실을 알리지 않음)
// ③ 퇴사자 표: 퇴사 당시 팀(경로) · 아직 넘기지 않은 자료(항목·개수) · 감사 기록에 팀
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
before(async () => { await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

const agree = { terms: true, age14: true, privacy: true, ai: true };
const PW = 'leave215-pass-1234';
async function join(email, name) {
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email, name, role: 'staff', orgUnitIds: [ctx.hq] });
  const c = new Client(email); await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: PW, ai: true });
  return { id: inv.userId, c };
}
const check = (id, who = ctx.owner) => who.ok('GET', `/api/admin/users/${id}/delete`);
const row = async (id) => (await ctx.owner.ok('GET', '/api/admin/users')).users.find((u) => u.id === id);

test('① 재직 중은 남긴 자료가 없어도 삭제 막힘 · 사용 중지도 막힘 · 초대 중·초대 취소는 바로 삭제 · 퇴사하면 삭제 가능', async () => {
  const a = await join('active@leave-215.test', '재직215');
  let ck = await check(a.id);
  assert.equal(ck.canDelete, false); assert.deepEqual(ck.items, [], '남긴 자료 0');
  assert.ok(ck.blockers.some((b) => /먼저 퇴사 처리하세요/.test(b)), JSON.stringify(ck.blockers));
  const no = await ctx.owner.req('POST', `/api/admin/users/${a.id}/delete`, {});
  assert.equal(no.status, 400); assert.match(no.body.error.message, /먼저 퇴사 처리하세요/);
  assert.equal((await sql`select deleted_at from users where id = ${a.id}`)[0].deleted_at, null, '안 지워짐');
  assert.equal((await a.c.req('GET', '/api/auth/me')).status, 200, '로그인 그대로');

  // 사용 중지(한 번 들어온 사람)도 퇴사 먼저
  await sql`update users set status = 'disabled' where id = ${a.id}`;
  ck = await check(a.id);
  assert.equal(ck.canDelete, false); assert.ok(ck.blockers.some((b) => /먼저 퇴사 처리하세요/.test(b)));
  await sql`update users set status = 'active' where id = ${a.id}`;

  // 초대 중(한 번도 안 들어옴) → 바로 삭제 가능
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'inv@leave-215.test', name: '초대215', role: 'staff', orgUnitIds: [ctx.hq] });
  ck = await check(inv.userId);
  assert.equal(ck.canDelete, true, JSON.stringify(ck.blockers)); assert.deepEqual(ck.blockers, []);
  // 초대 취소됨(사용 중지 + 비밀번호·로그인 기록 없음) → 바로 삭제
  const inv2 = await ctx.owner.ok('POST', '/api/admin/users', { email: 'cancel@leave-215.test', name: '취소215', role: 'staff', orgUnitIds: [ctx.hq] });
  await ctx.owner.ok('POST', `/api/admin/users/${inv2.userId}/cancel-invite`, {});
  assert.equal((await sql`select status from users where id = ${inv2.userId}`)[0].status, 'disabled');
  assert.equal((await check(inv2.userId)).canDelete, true);
  await ctx.owner.ok('POST', `/api/admin/users/${inv2.userId}/delete`, {});
  assert.ok((await sql`select deleted_at from users where id = ${inv2.userId}`)[0].deleted_at, '초대 취소 계정 지워짐');

  // 퇴사 처리하면(남긴 자료 0) 지울 수 있음 — 지우지 않고 그대로 둘 수도 있음(자동 삭제 없음)
  await ctx.owner.ok('POST', `/api/admin/users/${a.id}/leave`, {});
  ck = await check(a.id);
  assert.equal(ck.canDelete, true, JSON.stringify(ck)); assert.deepEqual(ck.blockers, []);
  assert.equal((await row(a.id)).status, 'left', '퇴사자로 남아 있음');
});

test('③ 퇴사자 표: 퇴사 당시 팀(경로) · 아직 넘기지 않은 자료 · 감사 기록 · 다 넘기면 0', async () => {
  const b = await join('teamed@leave-215.test', '팀원215');
  const dept = (await ctx.owner.ok('POST', '/api/teams', { name: '운영부215', kind: 'dept', members: [] })).id;
  await ctx.owner.ok('POST', '/api/teams', { name: '운영팀215', parentId: dept, members: [{ userId: b.id, lead: true }] });
  await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E 215 남은 업무', assigneeId: b.id, orgUnitId: ctx.hq, approvalRequired: false });
  await ctx.owner.ok('POST', `/api/admin/users/${b.id}/leave`, {});
  let r = await row(b.id);
  assert.deepEqual(r.left_teams.map((t) => t.path), ['운영부215 › 운영팀215'], JSON.stringify(r.left_teams));
  assert.deepEqual(r.left_items.map((x) => [x.key, x.label, x.count]), [['tasks', '업무', 1]]);
  assert.equal(r.handover_name, null);
  assert.equal((await sql`select count(*)::int c from team_members where user_id = ${b.id}`)[0].c, 0, '팀 소속은 빠짐');
  const [au] = await sql`select detail from audit_logs where action = 'user.leave' and target_id = ${b.id}`;
  assert.deepEqual(au.detail.teams, ['운영부215 › 운영팀215'], '감사 기록에도 팀');
  assert.equal((await row(ctx.staffA.id)).left_items, undefined, '재직 중인 사람에게는 없음');
  // 다 넘기면 남은 자료 0 · 받은 사람 이름
  await ctx.owner.ok('POST', `/api/admin/users/${b.id}/handover`, { toUserId: ctx.staffA.id, items: ['tasks'] });
  r = await row(b.id);
  assert.deepEqual(r.left_items, []); assert.equal(r.handover_name, '이직원');
  // 직원은 사용자 목록을 못 봄(퇴사자 정보도)
  assert.ok([403, 404].includes((await ctx.staffA.client.req('GET', '/api/admin/users')).status));
});

test('② 기한 지나도 대표·관리자는 [다시 들이기] · 관리자가 아니면 400 · 직원·다른 회사 막힘 · 퇴사자 이메일 새 초대 409 · 지운 계정은 못 되살림', async () => {
  const c = await join('late@leave-215.test', '늦복직215');
  await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E 215 예전 업무', assigneeId: c.id, orgUnitId: ctx.hq, approvalRequired: false });
  await ctx.owner.ok('POST', `/api/admin/users/${c.id}/leave`, {});
  assert.equal((await c.c.req('GET', '/api/auth/me')).status, 401, '퇴사하면 로그인 끊김');

  // 퇴사자 계정이 쥔 이메일로 새 초대 → 막고 같은 계정을 되살리라고 안내
  const re = await ctx.owner.req('POST', '/api/admin/users', { email: 'late@leave-215.test', name: '새로215', role: 'staff', orgUnitIds: [ctx.hq] });
  assert.equal(re.status, 409); assert.match(re.body.error.message, /다시 들이기/);
  assert.equal((await sql`select name, status from users where id = ${c.id}`)[0].name, '늦복직215', '이름도 안 바뀜');

  await sql`update users set rejoin_until = '2000-01-01' where id = ${c.id}`;
  // 사용자 관리 '편집'을 받은 현장 관리자 — 기한 지난 다시 들이기는 대표·관리자만
  await sql`insert into menu_user_perms (menu, user_id, level) values ('admin_users', ${ctx.managerA.id}, 'edit')`;
  const m = await ctx.managerA.client.req('POST', `/api/admin/users/${c.id}/rejoin`, {});
  assert.equal(m.status, 400); assert.match(m.body.error.message, /대표·관리자가 \[다시 들이기\]/);
  await sql`delete from menu_user_perms where user_id = ${ctx.managerA.id}`;
  assert.ok([403, 404].includes((await ctx.staffA.client.req('POST', `/api/admin/users/${c.id}/rejoin`, {})).status), '직원 막힘');
  // 다른 회사 대표: 없는 것처럼(404) · 그 회사에서 이 이메일로 초대해도 퇴사 사실은 알리지 않음
  const other = new Client('ceo@other-215.test');
  const s = await other.ok('POST', '/api/auth/signup', { email: 'ceo@other-215.test', password: 'signup-pass-1234', name: '다른대표215', mode: 'team', company: '다른상사215', agree });
  await other.ok('POST', '/api/auth/verify', { token: s.devLink.split('/').pop() });
  assert.equal((await other.req('POST', `/api/admin/users/${c.id}/rejoin`, {})).status, 404);
  const oi = await other.req('POST', '/api/admin/users', { email: 'late@leave-215.test', name: '남의사람', role: 'staff', orgUnitIds: [] });
  assert.ok(oi.status >= 400, JSON.stringify(oi.body)); assert.doesNotMatch(JSON.stringify(oi.body), /퇴사/, '다른 회사에 퇴사 사실이 새지 않음');
  assert.equal((await sql`select status from users where id = ${c.id}`)[0].status, 'left', '막힌 요청으로 바뀌지 않음');

  // 대표: 기한이 지나도 다시 들이기 — 같은 계정, 예전 업무 그대로, 로그인 다시 됨
  const ok = await ctx.owner.ok('POST', `/api/admin/users/${c.id}/rejoin`, {});
  assert.equal(ok.late, true);
  const [u] = await sql`select status, left_at, rejoin_until, left_teams from users where id = ${c.id}`;
  assert.deepEqual([u.status, u.left_at, u.rejoin_until, u.left_teams], ['active', null, null, null]);
  assert.ok((await sql`select 1 from tasks where title = 'E2E 215 예전 업무' and assignee_id = ${c.id}`).length, '예전 업무가 그 계정에 그대로');
  const cl = new Client('late2'); await cl.ok('POST', '/api/auth/login', { email: 'late@leave-215.test', password: PW });
  assert.equal((await cl.req('GET', '/api/auth/me')).status, 200, '다시 로그인');
  const [a] = await sql`select detail from audit_logs where action = 'user.rejoin' and target_id = ${c.id}`;
  assert.equal(a.detail.late, true, '감사 기록에 기한 지남 표시');

  // 지운 계정은 어떤 길로도 되살리지 않음
  const d = await join('gone@leave-215.test', '지운215');
  await ctx.owner.ok('POST', `/api/admin/users/${d.id}/leave`, {});
  await ctx.owner.ok('POST', `/api/admin/users/${d.id}/delete`, {});
  const back = await ctx.owner.req('POST', `/api/admin/users/${d.id}/rejoin`, {});
  assert.equal(back.status, 404, JSON.stringify(back.body));
  const [g] = await sql`select status, deleted_at from users where id = ${d.id}`;
  assert.equal(g.status, 'left'); assert.ok(g.deleted_at);
});
