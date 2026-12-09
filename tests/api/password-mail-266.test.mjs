// #266(데스크톱 12/09): 카카오·네이버·구글로 가입해 비밀번호가 없는 직원 → 스스로 [비밀번호 만들기·재설정 메일 받기] → 아이폰 앱(이메일 로그인만)에 로그인
// ① 계정이 있든 없든 같은 답 ② 링크로 비밀번호 만들고 이메일 로그인 · 소셜 연결은 그대로 ③ 마지막 메일 링크만 유효 ④ 메일·IP 횟수 제한 ⑤ 감사 기록(client)
// ⑥ 로그인 실패 감사 기록에 client · 비밀번호 없는 계정 표시 ⑦ 승인 메일 링크(소셜 합류 신청 승인 → 비밀번호 만들기 링크 생김)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
before(async () => { await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('소셜로만 가입한 직원이 스스로 비밀번호를 만들어 이메일로 로그인', async () => {
  const s = ctx.staffA;
  await sql`update users set password_hash = null where id = ${s.id}`;
  await sql`insert into user_identities (provider, subject, user_id, email) values ('kakao', 'kakao-266', ${s.id}, ${s.email})`;
  const app = new Client('ios266');
  // ⑥ 로그인 실패 — client·비밀번호 없음 기록
  assert.equal((await app.req('POST', '/api/auth/login', { email: s.email, password: 'whatever-1234', client: 'ios' })).status, 401);
  const [lf] = await sql`select detail from audit_logs where action = 'auth.login_failed' and detail->>'email' = ${s.email.toLowerCase()} order by id desc limit 1`;
  assert.equal(lf.detail.client, 'ios'); assert.equal(lf.detail.noPassword, true);

  // ① 같은 답
  const pub = new Client('pub266');
  const a = await pub.ok('POST', '/api/auth/password-mail', { email: s.email, client: 'ios' });
  const b = await pub.ok('POST', '/api/auth/password-mail', { email: 'nobody@none-266.test', client: 'ios' });
  assert.equal(a.message, b.message, '계정이 있든 없든 같은 문구');
  assert.ok(a.devLink?.startsWith('/reset/'), '개발 환경 링크'); assert.equal(b.devLink, undefined);
  // ③ 다시 받으면 예전 링크는 못 씀
  const a2 = await pub.ok('POST', '/api/auth/password-mail', { email: s.email.toUpperCase() });
  const old = a.devLink.split('/reset/')[1]; const tok = a2.devLink.split('/reset/')[1];
  assert.equal((await pub.req('POST', `/api/password-reset/${old}`, { password: 'new-pass-266!' })).status, 400, '예전 링크 끔');
  // ② 비밀번호 만들기 → 이메일 로그인 · 소셜 연결 그대로
  await pub.ok('POST', `/api/password-reset/${tok}`, { password: 'new-pass-266!' });
  assert.equal((await app.req('POST', '/api/auth/login', { email: s.email, password: 'new-pass-266!', client: 'ios' })).status, 200, '이메일·비밀번호 로그인');
  assert.equal((await sql`select count(*)::int n from user_identities where user_id = ${s.id}`)[0].n, 1, '카카오 연결 유지');
  // ⑤ 감사 기록
  const logs = await sql`select detail, actor_id from audit_logs where action = 'auth.password_mail' order by id`;
  assert.equal(logs.length, 3);
  assert.deepEqual(logs.map((x) => [x.detail.client, x.detail.sent]), [['ios', true], ['ios', false], ['web', true]]);
  // ④ 같은 메일 1시간 3번까지
  assert.equal((await pub.req('POST', '/api/auth/password-mail', { email: s.email })).status, 200, '세 번째까지는 됨');
  assert.equal((await pub.req('POST', '/api/auth/password-mail', { email: s.email })).status, 429, '메일당 횟수 제한');
  assert.equal((await pub.req('POST', '/api/auth/password-mail', { email: 'bad' })).status, 400);
});

test('설정·시작 안내: 비밀번호 없는 계정 표시 · 소셜 합류 승인 메일 링크', async () => {
  const s = ctx.staffB;
  await sql`update users set password_hash = null where id = ${s.id}`;
  assert.equal((await s.client.ok('GET', '/api/account/identities')).hasPassword, false);
  assert.equal((await ctx.owner.ok('GET', '/api/onboarding')).noPassword, false, '대표는 비밀번호 있음');
  assert.equal((await s.client.ok('GET', '/api/onboarding')).noPassword, true);
  // ⑦ 소셜 합류 신청(비밀번호 없음) 승인 → 본인용 비밀번호 만들기 링크(7일)
  const mk = await ctx.owner.ok('POST', '/api/admin/join', { action: 'link', days: 30, maxUses: 5 });
  const [link] = await sql`select id from join_links where disabled_at is null`;
  const [{ id: rid }] = await sql`insert into join_requests (tenant, link_id, email, name, via, provider, subject, status, email_verified_at, agree)
    values ('default', ${link.id}, 'kakao266@join.test', '카카오직원', 'kakao', 'kakao', 'kakao-266-b', 'pending', now(), ${sql.json({ terms: true, privacy: true, age14: true })}) returning id`;
  assert.ok(mk.url);
  const ap = await ctx.owner.ok('POST', `/api/admin/join/${rid}`, { action: 'approve', role: 'staff' });
  const r = await sql`select created_by, expires_at > now() + interval '6 days' as week from password_resets where user_id = ${ap.userId}`;
  assert.equal(r.length, 1, '승인 메일에 비밀번호 만들기 링크'); assert.equal(r[0].created_by, null); assert.equal(r[0].week, true);
});
