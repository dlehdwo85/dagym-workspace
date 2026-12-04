// #211(데스크톱 12/05 · 대표 확정 순서) 잘못 만든 계정 정리
// ③-1 같은 이름 두 계정 경고: 합류 신청 목록 '같은 이름 계정 수' · 승인 창 같은 이름 계정 목록 · 확인(sameNameOk) 없이 승인하면 409 · 다른 회사 같은 이름은 안 셈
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
  const j1 = await pub.ok('POST', `/api/join/${tokenOf(mk.url)}`, { email: 'dup1@join-211.test', name: spaced, password: 'join-pass-1234', agree });
  await verify(j1.devVerify);
  const j2 = await pub.ok('POST', `/api/join/${tokenOf(mk.url)}`, { email: 'uniq1@join-211.test', name: '겹치지않는이름211', password: 'join-pass-1234', agree });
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
  const j3 = await pub.ok('POST', `/api/join/${tokenOf(mk.url)}`, { email: 'dup2@join-211.test', name: old.name, password: 'join-pass-1234', agree });
  await verify(j3.devVerify);
  assert.equal((await ctx.owner.ok('GET', '/api/admin/join')).requests.find((x) => x.email === 'dup2@join-211.test').same_name, 2);
  // 직원은 못 봄
  assert.equal((await ctx.staffA.client.req('GET', `/api/admin/join/${q1.id}`)).status, 403);
});
