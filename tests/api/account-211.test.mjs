// #211(데스크톱 12/05 · 대표 확정 순서) 잘못 만든 계정 정리
// ③-1 같은 이름 두 계정 경고: 합류 신청 목록 '같은 이름 계정 수' · 승인 창 같은 이름 계정 목록 · 확인(sameNameOk) 없이 승인하면 409 · 다른 회사 같은 이름은 안 셈
// ① 계정 삭제: 남긴 자료 0만 · 대표·관리자만 · 다른 회사 404 · 지우면 로그인 막힘·이메일 비움·목록에서 빠짐·감사 기록
// ② 퇴사자 목록 칸: 인수인계 받은 사람·처리한 사람 이름
// ③-2 이 계정에 이메일 바꿔 넣기: 메일 확인 전·이름 다름·대표 계정·직원 막힘 · 바꾸면 새 이메일로 로그인·업무 그대로·예전 로그인 끊김
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
before(async () => { await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

const agree = { terms: true, age14: true, privacy: true, ai: true };
const tokenOf = (url) => url.split('/join/')[1];
async function verify(devVerify) { const r = await fetch(BASE + devVerify, { redirect: 'manual' }); assert.equal(r.status, 303); }

test('③-1 같은 이름 계정 경고 — 목록 표시 · 승인 창 목록 · 확인 없이 승인 409 · 동명이인 확인 뒤 승인', async () => {
  const [old] = await sql`select id, name, email from users where tenant = 'default' and status = 'active' and role = 'staff' and not is_demo order by created_at limit 1`;
  assert.ok(old, '이미 있는 직원');
  // 다른 회사에 같은 이름(세지 않아야 함)
  const c = new Client('ceo@other-211.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@other-211.test', password: 'signup-pass-1234', name: old.name, mode: 'team', company: '다른상사211', agree });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });

  const mk = await ctx.owner.ok('POST', '/api/admin/join', { action: 'link', days: 30, maxUses: null });
  const pub = new Client();
  // 띄어쓰기만 다른 같은 이름 · 다른 이메일
  const spaced = `${old.name.slice(0, 1)} ${old.name.slice(1)}`;
  const j1 = await pub.ok('POST', `/api/join/${tokenOf(mk.url)}`, { email: 'dup1@join-211.test', name: spaced, password: 'join-pass-1234', agree, notMe: true }); // #214 같은 이름이면 '다른 사람·그 방법으로 못 들어감'을 골라야 신청됨
  await verify(j1.devVerify);
  const j2 = await pub.ok('POST', `/api/join/${tokenOf(mk.url)}`, { email: 'uniq1@join-211.test', name: '겹치지않는이름211', password: 'join-pass-1234', agree, notMe: true }); // #214 같은 이름이면 '다른 사람·그 방법으로 못 들어감'을 골라야 신청됨
  await verify(j2.devVerify);

  const v = await ctx.owner.ok('GET', '/api/admin/join');
  const q1 = v.requests.find((x) => x.email === 'dup1@join-211.test'); const q2 = v.requests.find((x) => x.email === 'uniq1@join-211.test');
  assert.equal(q1.same_name, 1, '같은 이름 계정 1개(다른 회사 같은 이름은 안 셈)');
  assert.equal(q2.same_name, 0);

  const pv = await ctx.owner.ok('GET', `/api/admin/join/${q1.id}`);
  assert.deepEqual(pv.sameName.map((x) => [x.email, x.status]), [[old.email, 'active']], '승인 창에 같은 이름 계정');
  assert.deepEqual((await ctx.owner.ok('GET', `/api/admin/join/${q2.id}`)).sameName, []);

  const no = await ctx.owner.req('POST', `/api/admin/join/${q1.id}`, { action: 'approve', role: 'staff' });
  assert.equal(no.status, 409, '확인 없이 승인 막힘');
  assert.match(no.body.error.message, /같은 이름의 계정이 이미 있습니다/);
  assert.equal((await sql`select status from join_requests where id = ${q1.id}`)[0].status, 'pending', '신청은 그대로');
  const ok = await ctx.owner.ok('POST', `/api/admin/join/${q1.id}`, { action: 'approve', role: 'staff', sameNameOk: true });
  assert.ok(ok.userId, '동명이인 확인 뒤 승인');
  await ctx.owner.ok('POST', `/api/admin/join/${q2.id}`, { action: 'approve', role: 'staff' }); // 같은 이름 없으면 지금처럼
  // 승인한 뒤에는 같은 이름 계정이 2개 — 다음 신청에는 2로 보임
  const j3 = await pub.ok('POST', `/api/join/${tokenOf(mk.url)}`, { email: 'dup2@join-211.test', name: old.name, password: 'join-pass-1234', agree, notMe: true }); // #214 같은 이름이면 '다른 사람·그 방법으로 못 들어감'을 골라야 신청됨
  await verify(j3.devVerify);
  assert.equal((await ctx.owner.ok('GET', '/api/admin/join')).requests.find((x) => x.email === 'dup2@join-211.test').same_name, 2);
  // 직원은 못 봄
  assert.equal((await ctx.staffA.client.req('GET', `/api/admin/join/${q1.id}`)).status, 403);
});

const login = async (email, password) => { const c = new Client(email); const r = await c.req('POST', '/api/auth/login', { email, password }); return { c, status: r.status }; };

test('① 계정 삭제 — 남긴 자료 0만 · 대표·관리자만 · 다른 회사 404 · 지운 뒤 로그인 막힘·이메일 비움·목록에서 빠짐 · ② 퇴사자 칸', async () => {
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'wrong1@del-211.test', name: '잘못만든211', role: 'staff', orgUnitIds: [ctx.hq] });
  const c1 = new Client('wrong1'); await c1.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'wrong1-pass-1234', ai: true });
  const id = inv.userId;
  await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E 211 삭제 막힘 업무', assigneeId: id, orgUnitId: ctx.hq, approvalRequired: false });

  // 남긴 자료가 있으면 못 지움 → '퇴사로 처리하세요'
  let ck = await ctx.owner.ok('GET', `/api/admin/users/${id}/delete`);
  assert.equal(ck.canDelete, false);
  assert.deepEqual(ck.items.map((x) => [x.key, x.count]), [['tasks', 1]]);
  assert.match(ck.hint, /퇴사로 처리하세요/);
  const no = await ctx.owner.req('POST', `/api/admin/users/${id}/delete`, {});
  assert.equal(no.status, 400); assert.match(no.body.error.message, /먼저 퇴사 처리하세요/); // #215 재직 중이면 퇴사 먼저
  // 직원·현장 관리자는 못 봄·못 지움(사용자 관리 메뉴가 없으면 404, 조회만이면 403) · 다른 회사 대표는 404
  const denied = (st) => assert.ok([403, 404].includes(st), `막혀야 함: ${st}`);
  denied((await ctx.staffA.client.req('GET', `/api/admin/users/${id}/delete`)).status);
  denied((await ctx.staffA.client.req('POST', `/api/admin/users/${id}/delete`, {})).status);
  denied((await ctx.managerA.client.req('POST', `/api/admin/users/${id}/delete`, {})).status);
  assert.equal((await sql`select deleted_at from users where id = ${id}`)[0].deleted_at, null, '직원 요청으로 지워지지 않음');
  const other = new Client('ceo@other-211.test'); await other.ok('POST', '/api/auth/login', { email: 'ceo@other-211.test', password: 'signup-pass-1234' });
  assert.equal((await other.req('GET', `/api/admin/users/${id}/delete`)).status, 404, '다른 회사 계정은 없는 것처럼');
  assert.equal((await other.req('POST', `/api/admin/users/${id}/delete`, {})).status, 404);
  // 본인·대표 계정은 막는 까닭
  assert.ok((await ctx.owner.ok('GET', `/api/admin/users/${ctx.ownerId}/delete`)).blockers.some((b) => /본인/.test(b)));

  // 퇴사 처리(넘기지 않음) → '인수인계로 넘긴 뒤' · 넘기면 지울 수 있음
  await ctx.owner.ok('POST', `/api/admin/users/${id}/leave`, {});
  ck = await ctx.owner.ok('GET', `/api/admin/users/${id}/delete`);
  assert.equal(ck.canDelete, false); assert.match(ck.hint, /인수인계/);
  await ctx.owner.ok('POST', `/api/admin/users/${id}/handover`, { toUserId: ctx.staffA.id, items: ['tasks'] });
  // ② 퇴사자 칸: 인수인계 받은 사람 · 처리한 사람
  const row = (await ctx.owner.ok('GET', '/api/admin/users')).users.find((u) => u.id === id);
  assert.deepEqual([row.status, row.handover_name, row.left_by_name], ['left', '이직원', '김대표']);
  ck = await ctx.owner.ok('GET', `/api/admin/users/${id}/delete`);
  assert.equal(ck.canDelete, true); assert.deepEqual(ck.items, []);

  await ctx.owner.ok('POST', `/api/admin/users/${id}/delete`, {});
  const [u] = await sql`select name, email, status, deleted_at, password_hash, rejoin_until from users where id = ${id}`;
  assert.equal(u.name, '삭제된 계정'); assert.match(u.email, /^deleted\+.+@deleted\.invalid$/); assert.equal(u.status, 'left');
  assert.ok(u.deleted_at); assert.equal(u.password_hash, null); assert.equal(u.rejoin_until, null);
  assert.equal((await c1.req('GET', '/api/auth/me')).status, 401, '로그인 끊김');
  assert.notEqual((await login('wrong1@del-211.test', 'wrong1-pass-1234')).status, 200, '예전 이메일로 로그인 안 됨');
  assert.ok(!(await ctx.owner.ok('GET', '/api/admin/users')).users.some((x) => x.id === id), '목록에서 빠짐');
  assert.equal((await sql`select count(*)::int c from memberships where user_id = ${id}`)[0].c, 0);
  assert.equal((await sql`select count(*)::int c from team_members where user_id = ${id}`)[0].c, 0);
  const [a] = await sql`select actor_id, detail from audit_logs where action = 'user.delete' and target_id = ${id}`;
  assert.equal(a.actor_id, ctx.ownerId); assert.equal(a.detail.name, '잘못만든211'); assert.equal(a.detail.email, 'wrong1@del-211.test');
  assert.equal((await ctx.owner.req('GET', `/api/admin/users/${id}/delete`)).status, 404, '지운 계정은 다시 못 찾음');
  assert.ok((await sql`select 1 from tasks where title = 'E2E 211 삭제 막힘 업무' and assignee_id = ${ctx.staffA.id}`).length, '넘긴 업무는 그대로');
  // 같은 이메일로 다시 초대 가능
  const again = await ctx.owner.ok('POST', '/api/admin/users', { email: 'wrong1@del-211.test', name: '다시초대211', role: 'staff', orgUnitIds: [ctx.hq] });
  assert.notEqual(again.userId, id);

  // 초대만 하고 들어오지 않은 계정도 바로 지움(이메일 비움)
  const inv2 = await ctx.owner.ok('POST', '/api/admin/users', { email: 'invonly@del-211.test', name: '초대만211', role: 'staff', orgUnitIds: [ctx.hq] });
  assert.equal((await ctx.owner.ok('GET', `/api/admin/users/${inv2.userId}/delete`)).canDelete, true);
  await ctx.owner.ok('POST', `/api/admin/users/${inv2.userId}/delete`, {});
  assert.equal((await sql`select count(*)::int c from invitations where user_id = ${inv2.userId} and accepted_at is null and revoked_at is null`)[0].c, 0, '초대 링크도 끊김');
  assert.equal((await sql`select count(*)::int c from users where lower(email) = 'invonly@del-211.test'`)[0].c, 0);
});

test('③-2 이 계정에 이메일 바꿔 넣기 — 막는 경우 · 바꾸면 새 이메일로 로그인·업무 그대로·예전 로그인 끊김', async () => {
  // 예전 메일로 잘못 초대해 둔 계정(초대만 — 들어온 적 없음)
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'old-mail@merge-211.test', name: '바꿔넣기211', role: 'staff', orgUnitIds: [ctx.hq] });
  const mk = await ctx.owner.ok('POST', '/api/admin/join', { action: 'link', days: 30, maxUses: null });
  const pub = new Client();
  const j = await pub.ok('POST', `/api/join/${tokenOf(mk.url)}`, { email: 'new-mail@merge-211.test', name: '바꿔 넣기211', password: 'merge-pass-1234', agree, notMe: true }); // #214 같은 이름이면 '다른 사람·그 방법으로 못 들어감'을 골라야 신청됨
  const q = (await ctx.owner.ok('GET', '/api/admin/join')).requests.find((x) => x.email === 'new-mail@merge-211.test');
  const nv = await ctx.owner.req('POST', `/api/admin/join/${q.id}`, { action: 'merge', userId: inv.userId });
  assert.equal(nv.status, 400); assert.match(nv.body.error.message, /메일 확인/);
  await verify(j.devVerify);
  const pv = await ctx.owner.ok('GET', `/api/admin/join/${q.id}`);
  assert.deepEqual(pv.sameName.map((x) => [x.id, x.status, x.role]), [[inv.userId, 'invited', 'staff']]);
  // 막는 경우: 대표 계정 · 이름이 다른 계정 · 직원 · 다른 회사
  assert.equal((await ctx.owner.req('POST', `/api/admin/join/${q.id}`, { action: 'merge', userId: ctx.ownerId })).status, 403, '대표·관리자 계정은 막음');
  const dn = await ctx.owner.req('POST', `/api/admin/join/${q.id}`, { action: 'merge', userId: ctx.staffA.id });
  assert.equal(dn.status, 400); assert.match(dn.body.error.message, /이름이 같은 계정/);
  assert.equal((await ctx.staffA.client.req('POST', `/api/admin/join/${q.id}`, { action: 'merge', userId: inv.userId })).status, 403);
  const other = new Client('ceo2@other-211.test'); await other.ok('POST', '/api/auth/login', { email: 'ceo@other-211.test', password: 'signup-pass-1234' });
  assert.equal((await other.req('POST', `/api/admin/join/${q.id}`, { action: 'merge', userId: inv.userId })).status, 404);

  const ok = await ctx.owner.ok('POST', `/api/admin/join/${q.id}`, { action: 'merge', userId: inv.userId });
  assert.equal(ok.userId, inv.userId, '새 계정 안 만듦');
  const [u] = await sql`select email, status, email_verified_at from users where id = ${inv.userId}`;
  assert.deepEqual([u.email, u.status, !!u.email_verified_at], ['new-mail@merge-211.test', 'active', true]);
  assert.equal((await sql`select count(*)::int c from users where lower(email) like '%@merge-211.test'`)[0].c, 1, '계정은 하나');
  const [jr] = await sql`select status, user_id, password_hash from join_requests where id = ${q.id}`;
  assert.deepEqual([jr.status, jr.user_id, jr.password_hash], ['approved', inv.userId, null]);
  assert.equal((await sql`select count(*)::int c from invitations where user_id = ${inv.userId} and accepted_at is null and revoked_at is null`)[0].c, 0, '예전 초대 링크 끊김');
  const [a] = await sql`select detail from audit_logs where action = 'join.merge' and target_id = ${inv.userId}`;
  assert.deepEqual([a.detail.oldEmail, a.detail.newEmail], ['old-mail@merge-211.test', 'new-mail@merge-211.test']);
  const nl = await login('new-mail@merge-211.test', 'merge-pass-1234'); assert.equal(nl.status, 200, '새 이메일·신청 비밀번호로 로그인');
  assert.equal((await nl.c.ok('GET', '/api/auth/me')).user.id, inv.userId);

  // 이미 쓰던(사용 중) 계정: 예전 로그인 끊김 · 예전 이메일 로그인 안 됨
  const inv2 = await ctx.owner.ok('POST', '/api/admin/users', { email: 'act-old@merge-211.test', name: '사용중211', role: 'staff', orgUnitIds: [ctx.hq] });
  const ca = new Client('actold'); await ca.ok('POST', `/api/invitations/${inv2.path.split('/').pop()}/accept`, { password: 'actold-pass-1234', ai: true });
  const tid = (await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E 211 바꿔 넣기 업무', assigneeId: inv2.userId, orgUnitId: ctx.hq, approvalRequired: false })).id;
  const j2 = await pub.ok('POST', `/api/join/${tokenOf(mk.url)}`, { email: 'act-new@merge-211.test', name: '사용중211', password: 'actnew-pass-1234', agree, notMe: true }); // #214 같은 이름이면 '다른 사람·그 방법으로 못 들어감'을 골라야 신청됨
  await verify(j2.devVerify);
  const q2 = (await ctx.owner.ok('GET', '/api/admin/join')).requests.find((x) => x.email === 'act-new@merge-211.test');
  await ctx.owner.ok('POST', `/api/admin/join/${q2.id}`, { action: 'merge', userId: inv2.userId });
  assert.equal((await ca.req('GET', '/api/auth/me')).status, 401, '로그인돼 있던 기기 로그아웃');
  assert.notEqual((await login('act-old@merge-211.test', 'actold-pass-1234')).status, 200, '예전 이메일 로그인 안 됨');
  const nl2 = await login('act-new@merge-211.test', 'actnew-pass-1234'); assert.equal(nl2.status, 200);
  assert.equal((await nl2.c.ok('GET', '/api/auth/me')).user.id, inv2.userId, '같은 계정');
  assert.equal((await sql`select count(*)::int c from tasks where id = ${tid} and assignee_id = ${inv2.userId}`)[0].c, 1, '업무 그대로(같은 계정)');
  assert.equal((await nl2.c.req('GET', `/api/tasks/${tid}`)).status, 200, '새 이메일로 들어와 자기 업무를 봄');
  // 퇴사한 계정에는 못 넣음(먼저 복직)
  const inv3 = await ctx.owner.ok('POST', '/api/admin/users', { email: 'left-old@merge-211.test', name: '퇴사211', role: 'staff', orgUnitIds: [ctx.hq] });
  const cl = new Client('leftold'); await cl.ok('POST', `/api/invitations/${inv3.path.split('/').pop()}/accept`, { password: 'leftold-pass-1234', ai: true });
  await ctx.owner.ok('POST', `/api/admin/users/${inv3.userId}/leave`, {});
  const j3 = await pub.ok('POST', `/api/join/${tokenOf(mk.url)}`, { email: 'left-new@merge-211.test', name: '퇴사211', password: 'leftnew-pass-1234', agree, notMe: true }); // #214 같은 이름이면 '다른 사람·그 방법으로 못 들어감'을 골라야 신청됨
  await verify(j3.devVerify);
  const q3 = (await ctx.owner.ok('GET', '/api/admin/join')).requests.find((x) => x.email === 'left-new@merge-211.test');
  const lf = await ctx.owner.req('POST', `/api/admin/join/${q3.id}`, { action: 'merge', userId: inv3.userId });
  assert.equal(lf.status, 400); assert.match(lf.body.error.message, /복직/);
});
