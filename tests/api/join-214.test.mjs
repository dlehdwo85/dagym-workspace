// #214(데스크톱 12/05 · 대표 "계정은 sns 혹은 일반아이디 중 하나만 생성 · 일반아이디로 만들었어도 sns 연결") — 사람 이름은 지어낸 이름
// ① 같은 회사에 같은 이름의 계정·초대·대기 신청이 있으면 409 same_name(방법·상태만, 메일 주소는 안 보임) · '저는 다른 사람입니다'(notMe)면 신청됨 · 다른 회사 이름은 안 봄
// ② 같은 기기: 신청하면 서명한 쿠키(wi_join)에 신청 번호 → 같은 회사 링크를 다시 열면 mine(방법·상태) · 위조·다른 회사·거절은 mine 없음
// ③ 소셜 신청: 같은 이름이면 그 초대 링크 화면으로 돌려보냄(code=same_name, 메일 주소 없음) · notMe=1 이면 신청 · 승인되면 '카카오로 가입된 계정'
// ④ 관리자: 메일 확인 전 + 같은 이름이 최근 가입·신청 → dup_suspect · '다른 사람입니다'·확인된 신청은 아님 · [거절] 사유 '중복 신청'
// ⑤ 합류 신청 횟수 제한(같은 IP 시간당) 429 — #1176 부터 주석에 묻혀 있던 것 고침 · 직원은 관리 화면 403
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Client, BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const FPORT = 3395, FAKE = `http://localhost:${FPORT}`;
let fake, srv, sql, ctx, token, otherToken;
const agree = { terms: true, age14: true, privacy: true, ai: true };
const PW = 'join214-pass-1234';
const tokenOf = (url) => url.split('/join/')[1];

function fakeProvider() {
  return http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      const j = (o, s = 200) => { res.statusCode = s; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
      const [, , p, step] = req.url.split('?')[0].split('/');
      if (step === 'token') return j({ access_token: new URLSearchParams(body).get('code'), token_type: 'bearer' });
      if (step === 'me') {
        const prof = JSON.parse(Buffer.from((req.headers.authorization ?? '').slice(7), 'base64url').toString());
        if (p === 'google') return j({ sub: prof.sub, email: prof.email, email_verified: true, name: prof.name });
        if (p === 'kakao') return j({ id: Number(prof.sub), kakao_account: { email: prof.email, is_email_valid: true, is_email_verified: true, profile: { nickname: prof.name } } });
        return j({ resultcode: '00', response: { id: prof.sub, email: prof.email, name: prof.name } });
      }
      j({ error: 'nope' }, 404);
    });
  }).listen(FPORT);
}
const code = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jarOf = (res) => (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]);
const wiJoin = (res) => jarOf(res).find((c) => c.startsWith('wi_join='));

/** 초대 링크에서 소셜로 신청: 시작 → (제공자 화면 건너뜀) → 콜백. 돌아온 곳·심은 wi_join 쿠키 */
async function socialJoin(p, prof, q = '', cookie = '') {
  const s = await fetch(`${BASE}/api/auth/oauth/${p}/start?join=${token}${q}`, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  assert.equal(s.status, 303);
  const auth = new URL(s.headers.get('location'));
  const st = jarOf(s).find((x) => x.startsWith('wos_oauth='));
  const r = await fetch(`${BASE}/api/auth/oauth/${p}/callback?code=${code(prof)}&state=${auth.searchParams.get('state')}`, { redirect: 'manual', headers: { cookie: [st, cookie].filter(Boolean).join('; ') } });
  assert.equal(r.status, 303);
  return { to: new URL(r.headers.get('location'), BASE), raw: r.headers.get('location'), cookie: wiJoin(r) };
}
/** 브라우저처럼 쿠키를 붙여 신청(이메일) */
async function apply(body, cookie = '', extra = {}) {
  const r = await fetch(`${BASE}/api/join/${extra.token ?? token}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}), ...(extra.headers ?? {}) }, body: JSON.stringify({ password: PW, agree, ...body }) });
  return { status: r.status, body: await r.json(), cookie: wiJoin(r) };
}
const info = async (cookie = '', t = token) => (await (await fetch(`${BASE}/api/join/${t}`, { headers: cookie ? { cookie } : {} })).json());
const reqRow = async (email) => (await sql`select id, status, not_me, email_verified_at from join_requests where email = ${email} order by created_at desc limit 1`)[0];
const adminReq = async (id) => (await ctx.owner.ok('GET', '/api/admin/join')).requests.find((r) => r.id === id);
async function verify(devVerify) { const r = await fetch(BASE + devVerify, { redirect: 'manual' }); assert.equal(r.status, 303); }

before(async () => {
  fake = fakeProvider();
  await resetDb();
  srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1', OAUTH_TEST_BASE: FAKE, GOOGLE_LOGIN_CLIENT_ID: 'g-id', GOOGLE_LOGIN_CLIENT_SECRET: 'g-secret', KAKAO_REST_KEY: 'k-id', NAVER_CLIENT_ID: 'n-id', NAVER_CLIENT_SECRET: 'n-secret', JOIN_IP_PER_HOUR: '60' });
  sql = testDb(); ctx = await bootstrap();
  token = tokenOf((await ctx.owner.ok('POST', '/api/admin/join', { action: 'link', days: 30 })).url);
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

test('① 같은 이름: 재직 계정·초대·대기 신청이면 409 same_name(방법만, 메일 없음) · 다른 사람입니다면 신청 · 같은 메일은 그대로 · 다른 회사 이름은 안 봄', async () => {
  // 재직 계정(초대 메일로 비밀번호를 만든 이직원) — 띄어쓰기만 달라도 같은 이름
  for (const name of ['이직원', '이 직원']) {
    const r = await apply({ email: 'other1@join-214.test', name });
    assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.error.code, 'same_name');
    assert.match(r.body.error.message, /이메일로 가입된 계정이 있습니다[\s\S]*그 방법으로 로그인하세요[\s\S]*저는 다른 사람입니다/);
    assert.deepEqual(r.body.error.detail, { method: '이메일', state: 'joined' });
    assert.doesNotMatch(JSON.stringify(r.body), /staffA@dagym\.test/i, '그 사람 메일 주소는 안 보임');
    assert.equal(r.cookie, undefined, '막힌 신청은 쿠키도 없음');
  }
  assert.equal((await sql`select count(*)::int n from join_requests where email = 'other1@join-214.test'`)[0].n, 0, '막히면 신청 안 생김');
  // 같은 이름의 다른 사람 → 신청됨, 관리자 화면에 not_me
  const ok = await apply({ email: 'other1@join-214.test', name: '이직원', notMe: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.ok(ok.body.requestId);
  const row = await reqRow('other1@join-214.test');
  assert.equal(row.not_me, true);
  const a = await adminReq(row.id);
  assert.equal(a.not_me, true); assert.equal(a.dup_suspect, false, "'다른 사람입니다'면 중복 의심 아님"); assert.ok(a.same_name >= 1);

  // 대기 중인 신청과 같은 이름 → '승인을 기다리고'
  assert.equal((await apply({ email: 'wait-a@join-214.test', name: '새사람214' })).status, 200);
  const w = await apply({ email: 'wait-b@join-214.test', name: '새 사람214' });
  assert.equal(w.status, 409); assert.match(w.body.error.message, /이메일로 보낸 합류 신청이 승인을 기다리고 있습니다/);
  // 같은 사람이 같은 메일로 다시 신청(대기 중 갱신)은 같은 이름 검사에 걸리지 않음
  assert.equal((await apply({ email: 'wait-a@join-214.test', name: '새사람214' })).status, 200);
  assert.equal((await sql`select count(*)::int n from join_requests where email = 'wait-a@join-214.test'`)[0].n, 1, '한 건 그대로');

  // 관리자가 초대만 보낸 사람(아직 안 들어옴) → '초대 메일의 링크로'
  await ctx.owner.ok('POST', '/api/admin/users', { email: 'inv@join-214.test', name: '초대214', role: 'staff', orgUnitIds: [ctx.hq] });
  const iv = await apply({ email: 'inv-self@join-214.test', name: '초대214' });
  assert.equal(iv.status, 409); assert.match(iv.body.error.message, /관리자가 보낸 초대가 있습니다/); assert.equal(iv.body.error.detail.state, 'invited');

  // 다른 회사 링크: 우리 회사 사람 이름(이직원)으로 신청해도 막지 않음(다른 회사 재직 여부를 알리지 않음)
  const other = new Client('ceo214');
  const s = await other.ok('POST', '/api/auth/signup', { email: 'ceo@other-214.test', password: 'signup-pass-1234', name: '다른대표214', mode: 'team', company: '다른상사214', agree });
  await other.ok('POST', '/api/auth/verify', { token: s.devLink.split('/').pop() });
  const ot = otherToken = tokenOf((await other.ok('POST', '/api/admin/join', { action: 'link', days: 30 })).url);
  const x = await apply({ email: 'cross@join-214.test', name: '이직원' }, '', { token: ot });
  assert.equal(x.status, 200, JSON.stringify(x.body));
  // 그 회사 대표는 우리 회사 신청을 못 봄
  assert.equal((await other.ok('GET', '/api/admin/join')).requests.some((r) => r.email.endsWith('@join-214.test') && r.email !== 'cross@join-214.test'), false);
});

test('② 같은 기기: 신청하면 쿠키 → 다시 열면 이미 신청함(방법·상태) · 위조·다른 회사 링크는 없음 · 승인되면 승인됨 · 거절된 신청은 다시 신청 가능', async () => {
  assert.equal((await info()).mine, null, '쿠키 없으면 없음');
  const r = await apply({ email: 'dev1@join-214.test', name: '기기214' });
  assert.equal(r.status, 200); assert.ok(r.cookie, 'wi_join 쿠키');
  assert.doesNotMatch(r.cookie, /dev1|join-214|%40/, '쿠키에 메일·이름 없음');
  let m = (await info(r.cookie)).mine;
  assert.deepEqual([m.method, m.status, m.verified], ['이메일', 'pending', false]);
  // 서명이 틀린 쿠키 → 무시
  const bad = r.cookie.slice(0, -2) + (r.cookie.endsWith('AA') ? 'BB' : 'AA');
  assert.equal((await info(bad)).mine, null, '위조 쿠키 무시');
  // 다른 회사 링크에서는 우리 신청이 안 보임
  assert.ok(otherToken, '① 에서 만든 다른 회사 링크');
  const oi = await info(r.cookie, otherToken);
  assert.equal(oi.ok, true); assert.equal(oi.mine, null, '다른 회사 링크');

  // 메일 확인 → 승인 → 승인됨
  await verify(r.body.devVerify);
  const row = await reqRow('dev1@join-214.test');
  await ctx.owner.ok('POST', `/api/admin/join/${row.id}`, { action: 'approve', role: 'staff' });
  m = (await info(r.cookie)).mine;
  assert.deepEqual([m.status, m.verified], ['approved', true]);

  // 같은 기기에서 다른 사람이 신청(이 기기로 다른 사람이 신청하기) → 쿠키에 두 건, 최근 것이 보임 → 거절되면 앞 건(승인됨)이 보임
  const r2 = await apply({ email: 'dev2@join-214.test', name: '기기둘214' }, r.cookie);
  assert.equal(r2.status, 200);
  assert.equal(decodeURIComponent(r2.cookie.split('=')[1]).split('.')[0].split('~').length, 2, '신청 번호 두 개');
  assert.equal((await info(r2.cookie)).mine.status, 'pending');
  await ctx.owner.ok('POST', `/api/admin/join/${(await reqRow('dev2@join-214.test')).id}`, { action: 'reject', reason: '중복 신청' });
  assert.equal((await info(r2.cookie)).mine.status, 'approved');
});

test('③ 소셜 신청: 쿠키·방법 표시 · 같은 이름이면 링크 화면으로 돌려보냄(메일 없음) · notMe=1 이면 신청 · 승인 뒤 같은 이름은 카카오로 가입된 계정 · 이미 있는 메일도 링크 화면으로', async () => {
  const k = await socialJoin('kakao', { sub: '214001', email: 'kakao214@join-214.test', name: '카카오214' });
  assert.equal(k.to.pathname, '/join/sent'); assert.equal(k.to.searchParams.get('via'), 'kakao');
  assert.ok(k.cookie, '소셜 신청도 이 기기에 남김');
  const m = (await info(k.cookie)).mine;
  assert.deepEqual([m.method, m.status, m.verified], ['카카오', 'pending', true]);

  // 다른 소셜(다른 메일)로 같은 이름 → 링크 화면 + same_name, 메일 주소는 주소창에 없음
  const g = await socialJoin('google', { sub: 'g-214', email: 'google214@join-214.test', name: '카카오214' });
  assert.equal(g.to.pathname, `/join/${token}`); assert.equal(g.to.searchParams.get('code'), 'same_name');
  assert.match(g.to.searchParams.get('oauth_error'), /카카오로 보낸 합류 신청이 승인을 기다리고/);
  assert.doesNotMatch(g.raw, /join-214\.test|%40/, '주소창에 메일 없음');
  assert.equal(g.cookie, undefined);
  assert.equal((await sql`select count(*)::int n from join_requests where email = 'google214@join-214.test'`)[0].n, 0);
  // 같은 이름의 다른 사람이면 notMe=1
  const g2 = await socialJoin('google', { sub: 'g-214', email: 'google214@join-214.test', name: '카카오214' }, '&notMe=1');
  assert.equal(g2.to.pathname, '/join/sent', g2.raw);
  assert.equal((await reqRow('google214@join-214.test')).not_me, true);

  // 카카오 신청 승인 → 그 이름으로 이메일 신청하면 '카카오로 가입된 계정 — 그 방법으로 로그인'
  await ctx.owner.ok('POST', `/api/admin/join/${(await reqRow('kakao214@join-214.test')).id}`, { action: 'approve', role: 'staff' });
  const e = await apply({ email: 'mail214@join-214.test', name: '카카오214' });
  assert.equal(e.status, 409); assert.match(e.body.error.message, /카카오로 가입된 계정이 있습니다/);

  // 이미 계정이 있는 메일로 소셜 신청 → 링크 화면으로(메일 없이)
  const ex = await socialJoin('google', { sub: 'g-214-ex', email: ctx.staffA.email, name: '아무개214' });
  assert.equal(ex.to.pathname, `/join/${token}`); assert.match(ex.to.searchParams.get('oauth_error'), /이미 같은 메일로 가입된 워크인 계정/);
  assert.doesNotMatch(ex.raw, /staffA|dagym\.test|%40/i, '주소창에 메일 없음');
});

test('④ 관리자: 메일 확인 전 + 같은 이름이 최근 가입 → 중복 신청으로 보임 · 확인된 신청·다른 사람입니다는 아님 · [거절] 사유 중복 신청', async () => {
  const a = await apply({ email: 'dup-a@join-214.test', name: '중복214' });
  await verify(a.body.devVerify);
  await ctx.owner.ok('POST', `/api/admin/join/${(await reqRow('dup-a@join-214.test')).id}`, { action: 'approve', role: 'staff' });
  // 같은 사람이 다른 메일로 또 신청(메일 확인 안 함) — 화면에서는 막히니 '다른 사람입니다'로 들어온 뒤 표시를 지운 경우와 같게
  const b = await apply({ email: 'dup-b@join-214.test', name: '중복 214', notMe: true });
  assert.equal(b.status, 200);
  const rb = await reqRow('dup-b@join-214.test');
  assert.equal((await adminReq(rb.id)).dup_suspect, false, "'다른 사람입니다'면 아님");
  await sql`update join_requests set not_me = false where id = ${rb.id}`;
  assert.equal((await adminReq(rb.id)).dup_suspect, true, '메일 확인 전 + 같은 이름이 최근 승인됨');
  // 메일을 확인한 신청은 중복 의심 아님(관리자가 보고 판단)
  await sql`update join_requests set email_verified_at = now() where id = ${rb.id}`;
  assert.equal((await adminReq(rb.id)).dup_suspect, false);
  await sql`update join_requests set email_verified_at = null where id = ${rb.id}`;
  // 같은 이름이 오래전(14일 넘게)에 가입했으면 아님
  await sql`update users set created_at = now() - interval '30 days' where email = 'dup-a@join-214.test'`;
  await sql`update join_requests set created_at = now() - interval '30 days' where email = 'dup-a@join-214.test'`;
  assert.equal((await adminReq(rb.id)).dup_suspect, false, '오래된 같은 이름은 아님');
  await sql`update users set created_at = now() where email = 'dup-a@join-214.test'`;
  assert.equal((await adminReq(rb.id)).dup_suspect, true);
  // [거절] — 사유 '중복 신청'
  await ctx.owner.ok('POST', `/api/admin/join/${rb.id}`, { action: 'reject', reason: '중복 신청' });
  const [x] = await sql`select status, reject_reason from join_requests where id = ${rb.id}`;
  assert.deepEqual([x.status, x.reject_reason], ['rejected', '중복 신청']);
  assert.equal((await adminReq(rb.id)).dup_suspect, false, '거절된 신청은 표시 없음');
});

test('⑤ 같은 IP 시간당 신청 횟수 제한 429(고침) · 직원은 관리 화면 403', async () => {
  const ip = '10.214.0.9';
  await sql`insert into signup_attempts (ip, email, ok, reason) select ${ip}, 'flood@join-214.test', true, 'join' from generate_series(1, 60)`;
  const r = await apply({ email: 'flood@join-214.test', name: '홍수214' }, '', { headers: { 'x-forwarded-for': ip } });
  assert.equal(r.status, 429, JSON.stringify(r.body));
  assert.equal((await sql`select count(*)::int n from join_requests where email = 'flood@join-214.test'`)[0].n, 0);
  // 다른 IP 는 그대로
  assert.equal((await apply({ email: 'calm@join-214.test', name: '차분214' }, '', { headers: { 'x-forwarded-for': '10.214.0.10' } })).status, 200);
  assert.equal((await ctx.staffA.client.req('GET', '/api/admin/join')).status, 403);
});
