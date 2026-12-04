// #192 (대표 12/04 ⓑ) 검수용 시험 회사 1회용 로그인 링크 — 비밀번호 없이 시험 회사 직원으로 들어가기
// - 만들기: 플랫폼 운영자만(다른 사람 404) · 시험 회사(is_test) 직원만(고객사 404) · 플랫폼 운영자 계정 거절 · 토큰은 sha256 만 저장, 감사 기록에 원문 없음
// - 쓰기: 한 번만 · 30분 · 새로 만들면 예전 것 끝 · 초대만 받은 직원은 사용 중으로 · 브라우저 세션 쿠키(Max-Age 없음) · 같은 IP 실패 20회면 429
// - 그 세션: 업무 만들기 등 평소 일은 됨 · 회사 내보내기·결제·요금제 요청·탈퇴·회사 삭제·2단계·소셜 연결 풀기는 403 · 시험 표시를 풀면 바로 로그아웃
// - 메일: 예약 주소(.test·.invalid 등)는 보내지 않음(skipped, 확인 링크도 안 돌려줌) — 다른 주소는 그대로(가짜 Resend 로 확인)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx, mailSrv, T, plain, owner; const mails = [];
const sha = (s) => createHash('sha256').update(s).digest('hex');
const mailsTo = (addr) => mails.filter((m) => [].concat(m.to).some((x) => String(x).toLowerCase() === addr));
const mk = (tenant, userId, c = ctx.owner) => c.req('POST', `/api/platform/tenants/${tenant}/users/${userId}/test-login`, {});
const tokenOf = (url) => url.split('#')[1];
const use = (token, c = new Client('tl'), headers) => c.req('POST', '/api/auth/test-link', { token }, headers).then((r) => ({ ...r, c }));

before(async () => {
  mailSrv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { mails.push(JSON.parse(b)); } catch { /* 무시 */ } res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"id":"m"}'); }); });
  await new Promise((r) => mailSrv.listen(0, '127.0.0.1', r));
  await resetDb();
  // 이 시험만 예약 주소 거름을 켬(시험 서버 기본은 MAIL_RESERVED_SEND=1) — 메일은 가짜 Resend 로
  srv = await startServer({ MAIL_RESERVED_SEND: '0', RESEND_API_KEY: 'test-key', MAIL_FROM: '워크인 <no-reply@mail.work-in.kr>', RESEND_API_BASE: `http://127.0.0.1:${mailSrv.address().port}` });
  sql = testDb(); ctx = await bootstrap();
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  T = await ctx.owner.ok('POST', '/api/platform/tenants', { company: '검수 시험 1204', ownerName: '검수대표', ownerEmail: 'qa@t1204.test', isTest: true });
  plain = await ctx.owner.ok('POST', '/api/platform/tenants', { company: '보통 고객 1204', ownerName: '보대표', ownerEmail: 'boss@plain1204.kr' });
  [owner] = await sql`select id, status from users where tenant = ${T.tenant} and role = 'owner'`;
});
after(async () => { srv?.proc.kill(); await sql?.end(); mailSrv?.close(); });

describe('#192 시험 회사 1회용 로그인 링크', () => {
  test('메일 거름: 시험 회사 대표(qa@…test) 초대 메일은 보내지 않음(skipped) · 보통 주소는 그대로 보냄', async () => {
    assert.equal(T.mail, 'skipped', '예약 주소 → skipped');
    assert.equal(mailsTo('qa@t1204.test').length, 0, '가짜 Resend 에도 안 감');
    assert.equal(plain.mail, 'sent');
    assert.equal(mailsTo('boss@plain1204.kr').length, 1, '보통 주소는 보냄');
    assert.equal(owner.status, 'invited');
  });

  test('만들기 권한: 플랫폼 운영자만(직원 404) · 고객사 직원 404 · 주소의 회사와 다른 직원 404 · 플랫폼 운영자 계정 403', async () => {
    assert.equal((await mk(T.tenant, owner.id, ctx.staffA.client)).status, 404, '플랫폼 운영자 아님');
    const [po] = await sql`select id from users where tenant = ${plain.tenant} and role = 'owner'`;
    assert.equal((await mk(plain.tenant, po.id)).status, 404, '시험 회사가 아닌 고객사');
    assert.equal((await mk(T.tenant, po.id)).status, 404, '다른 회사 직원을 시험 회사 주소로');
    assert.equal((await mk(T.tenant, 'not-a-uuid')).status, 404);
    assert.equal((await mk('default', ctx.ownerId)).status, 404, '우리 회사(시험 회사 아님) · 본인');
    await sql`update users set platform_admin = true where id = ${owner.id}`;
    assert.equal((await mk(T.tenant, owner.id)).status, 403, '플랫폼 운영자 계정에는 안 만듦');
    await sql`update users set platform_admin = false where id = ${owner.id}`;
    assert.equal(Number((await sql`select count(*)::int n from test_login_links`)[0].n), 0, '거절된 요청은 링크를 남기지 않음');
  });

  test('초대만 받은 대표 → 링크로 로그인(사용 중으로 바뀜) · 업무 만들기 됨 · 토큰은 sha256 만 저장·감사 기록에 원문 없음 · 브라우저 세션 쿠키', async () => {
    const r = await ctx.owner.ok('POST', `/api/platform/tenants/${T.tenant}/users/${owner.id}/test-login`, {});
    assert.match(r.url, /\/test-login#[A-Za-z0-9_-]{30,}$/);
    const token = tokenOf(r.url);
    assert.ok(new Date(r.expiresAt).getTime() - Date.now() <= 30 * 60_000 + 5_000, '30분');
    assert.equal((await sql`select count(*)::int n from test_login_links where id = ${token}`)[0].n, 0, '원문은 저장 안 함');
    assert.equal((await sql`select count(*)::int n from test_login_links where id = ${sha(token)} and created_by = ${ctx.ownerId}`)[0].n, 1);
    const made = await sql`select detail from audit_logs where action = 'platform.test_login_link' and target_id = ${owner.id}`;
    assert.equal(made.length, 1); assert.ok(!JSON.stringify(made[0].detail).includes(token), '감사 기록에 토큰 없음');

    const u = await use(token);
    assert.equal(u.status, 200, JSON.stringify(u.body));
    const cookie = (u.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('wos_session='));
    assert.ok(cookie && !/max-age/i.test(cookie), `로그인 유지 끔(브라우저 세션 쿠키): ${cookie}`);
    const me = await u.c.ok('GET', '/api/auth/me');
    assert.deepEqual([me.user.id, me.user.tenant, me.user.role, me.user.testLink], [owner.id, T.tenant, 'owner', true]);
    assert.equal((await sql`select status from users where id = ${owner.id}`)[0].status, 'active', '초대 → 사용 중');
    assert.equal((await sql`select count(*)::int n from invitations where user_id = ${owner.id} and accepted_at is null and revoked_at is null`)[0].n, 0, '열린 초대는 수락 처리');
    assert.equal((await sql`select count(*)::int n from calendars where owner_user_id = ${owner.id} and type = 'personal'`)[0].n, 1, '개인 캘린더');
    assert.equal((await sql`select count(*)::int n from sessions where user_id = ${owner.id} and test_link and not persistent`)[0].n, 1);
    const [a] = await sql`select actor_id, detail from audit_logs where action = 'auth.test_login'`;
    assert.deepEqual([a.actor_id, a.detail.by, a.detail.tenant], [owner.id, ctx.ownerId, T.tenant]);
    const task = await u.c.ok('POST', '/api/tasks', { title: '시험 로그인으로 만든 업무' });
    assert.ok(task.id);
    assert.deepEqual(Object.values((await sql`select u.id, u.tenant from tasks k join users u on u.id = k.created_by where k.id = ${task.id}`)[0]), [owner.id, T.tenant], '그 직원 이름으로 그 회사에');
    owner.client = u.c;

    const again = await use(token);
    assert.equal(again.status, 410, '한 번만'); assert.match(again.body.error.message, /쓸 수 없습니다/);
    assert.equal(again.c.cookie, '', '두 번째는 쿠키 없음');
  });

  test('시험 로그인 세션에서 막히는 것: 회사 내보내기·결제·요금제 요청·세금계산서·탈퇴·회사 삭제·2단계·소셜 연결 풀기 (403)', async () => {
    const c = owner.client;
    const blocked = [
      ['POST', '/api/export/company', {}],
      ['POST', '/api/billing/autorenew', { renew: false }],
      ['POST', '/api/billing/card', { cardNo: '1234567812345678', expYear: '30', expMonth: '01' }],
      ['DELETE', '/api/billing/card', undefined],
      ['POST', '/api/billing/subscribe', { planCode: 'team', consent: true }],
      ['POST', '/api/billing/window', { kind: 'annual', planCode: 'team' }],
      ['POST', '/api/billing/tax-invoice', { paymentId: '00000000-0000-0000-0000-000000000000', companyName: '검수', bizNo: '123-45-67890', email: 'qa@t1204.test' }],
      ['POST', '/api/usage/request', { planCode: 'team' }],
      ['POST', '/api/account/delete', { password: '', confirm: '탈퇴합니다' }],
      ['DELETE', '/api/account/space', { password: '', confirmName: '검수 시험 1204' }],
      ['POST', '/api/auth/2fa', {}],
      ['DELETE', '/api/account/identities?provider=google', undefined],
    ];
    for (const [m, p, b] of blocked) {
      const r = await c.req(m, p, b);
      assert.equal(r.status, 403, `${m} ${p} → ${r.status} ${JSON.stringify(r.body)}`);
      assert.match(r.body.error.message, /시험 로그인 중에는 할 수 없습니다/, `${m} ${p}`);
    }
    assert.equal((await sql`select status from tenants where id = ${T.tenant}`)[0].status, 'active', '회사는 그대로');
    assert.equal((await c.req('GET', '/api/billing')).status, 200, '결제 화면 보기는 됨');
  });

  test('시험 회사 직원 초대 → 예약 주소는 메일 안 감(skipped, 확인 링크 없음) · 초대만 받은 직원도 링크로 들어감', async () => {
    const before = mails.length;
    const inv = await owner.client.ok('POST', '/api/admin/users', { email: 'x@test.invalid', name: '시험직원', role: 'staff' });
    assert.equal(inv.mail, 'skipped');
    assert.equal(mails.length, before, '가짜 Resend 에 아무것도 안 감');
    assert.equal(mailsTo('x@test.invalid').length, 0);
    assert.equal((await sql`select mail_status from invitations where user_id = ${inv.userId}`)[0].mail_status, 'skipped');
    const r = await ctx.owner.ok('POST', `/api/platform/tenants/${T.tenant}/users/${inv.userId}/test-login`, {});
    const u = await use(tokenOf(r.url));
    assert.equal(u.status, 200);
    const me = await u.c.ok('GET', '/api/auth/me');
    assert.deepEqual([me.user.id, me.user.role], [inv.userId, 'staff']);
    assert.equal((await sql`select status from users where id = ${inv.userId}`)[0].status, 'active');
  });

  test('30분 지난 링크 410 · 새로 만들면 예전 링크 끝 · 만든 뒤 운영자가 되면 410 · 잠긴 직원은 만들기 400', async () => {
    const [st] = await sql`select id from users where tenant = ${T.tenant} and role = 'staff'`;
    const a = tokenOf((await ctx.owner.ok('POST', `/api/platform/tenants/${T.tenant}/users/${st.id}/test-login`, {})).url);
    await sql`update test_login_links set expires_at = now() - interval '1 minute' where id = ${sha(a)}`;
    assert.equal((await use(a)).status, 410, '만료');
    const b = tokenOf((await ctx.owner.ok('POST', `/api/platform/tenants/${T.tenant}/users/${st.id}/test-login`, {})).url);
    const c2 = tokenOf((await ctx.owner.ok('POST', `/api/platform/tenants/${T.tenant}/users/${st.id}/test-login`, {})).url);
    assert.equal((await use(b)).status, 410, '새 링크를 만들면 예전 링크는 끝');
    assert.equal((await use(c2)).status, 200, '새 링크는 됨');
    const d = tokenOf((await ctx.owner.ok('POST', `/api/platform/tenants/${T.tenant}/users/${st.id}/test-login`, {})).url);
    await sql`update users set platform_admin = true where id = ${st.id}`;
    assert.equal((await use(d)).status, 410, '만든 뒤 운영자가 된 계정은 거절');
    await sql`update users set platform_admin = false, status = 'disabled' where id = ${st.id}`;
    assert.equal((await mk(T.tenant, st.id)).status, 400, '잠긴 계정');
    await sql`update users set status = 'active' where id = ${st.id}`;
    assert.equal((await use('x'.repeat(43))).status, 410, '없는 토큰');
    assert.equal((await use('short')).status, 400, '모양이 틀린 토큰');
  });

  test('시험 회사 표시를 풀면 그 회사의 링크 세션은 바로 끝(운영자 세션은 그대로) · 다시 켜도 되살아나지 않음 → 새 링크로', async () => {
    assert.equal((await owner.client.get('/api/auth/me')).status, 200);
    await ctx.owner.ok('PUT', `/api/platform/tenants/${T.tenant}/test-mark`, { on: false });
    assert.equal((await owner.client.get('/api/auth/me')).status, 401, '링크 세션 끝');
    assert.equal((await ctx.owner.get('/api/auth/me')).status, 200, '운영자 세션은 그대로');
    assert.equal((await mk(T.tenant, owner.id)).status, 404, '시험 회사가 아니면 못 만듦');
    await ctx.owner.ok('PUT', `/api/platform/tenants/${T.tenant}/test-mark`, { on: true });
    assert.equal((await owner.client.get('/api/auth/me')).status, 401, '다시 켜도 끝난 세션은 그대로 끝');
    assert.ok((await sql`select count(*)::int n from sessions where user_id = ${owner.id} and test_link and revoked_at is not null`)[0].n >= 1);
    const u = await use(tokenOf((await ctx.owner.ok('POST', `/api/platform/tenants/${T.tenant}/users/${owner.id}/test-login`, {})).url));
    assert.equal(u.status, 200, '새 링크로는 다시 들어감');
  });

  test('무차별 대입: 같은 IP 에서 15분 안 실패 20번이면 429(다른 IP 는 그대로)', async () => {
    const ip = { 'x-forwarded-for': '203.0.113.77' };
    for (let i = 0; i < 20; i++) assert.equal((await use(`nope-${i}-${'z'.repeat(40)}`, new Client(), ip)).status, 410);
    assert.equal((await use(`nope-x-${'z'.repeat(40)}`, new Client(), ip)).status, 429);
    assert.equal((await use(`nope-y-${'z'.repeat(40)}`, new Client(), { 'x-forwarded-for': '203.0.113.78' })).status, 410);
  });
});
