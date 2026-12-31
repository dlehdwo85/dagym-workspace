// 대표 12/31 소개 메일 창구: 소개 화면에서 이메일 + 동의 두 개 → 소개 메일 1통((광고) 제목·전송자·수신 거부) · 같은 주소는 다시 안 보냄 · 못 보내면 다시 신청 가능 · 30일 뒤 주소 삭제
// (구조 시험 — 가짜 메일 서버로 받음. 실제 메일 도착은 운영에서 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const RESEND_PORT = 3288;
const BIZ = { COMPANY_NAME: '시험상사', COMPANY_PHONE: '1500-0000', COMPANY_ADDRESS: '시험시 시험로 1', SUPPORT_EMAIL: 'help@test.co' };
let srv, ctx, sql, fake, fail = false, cut = false; const sent = [];
const env = (biz) => ({ RESEND_API_KEY: 're_test_key', MAIL_FROM: '워크인 <no-reply@mail.work-in.test>', RESEND_API_BASE: `http://localhost:${RESEND_PORT}`, BID_ALERT_HOUR: '24', ...biz });
const post = (b, ip = '10.0.0.1') => fetch(`${BASE}/api/public/intro-mail`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(b) });
const ok = (email) => ({ email, privacy: true, ad: true });
const row = async (email) => (await sql`select * from intro_mail_requests where email = ${email}`)[0];
const link = (m) => decodeURIComponent(/unsubscribe\?t=([^\s"&<]+)/.exec(m.text)[1]);
const unsub = (t) => fetch(`${BASE}/api/public/intro-mail/unsubscribe?t=${encodeURIComponent(t)}`);

before(async () => {
  fake = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    if (fail) { res.statusCode = 500; res.end('{}'); return; }
    sent.push(JSON.parse(b)); if (cut) return void req.socket.destroy(); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id: `re_${sent.length}` })); }); }).listen(RESEND_PORT);
  await resetDb(); sql = testDb(); srv = await startServer(env(BIZ)); ctx = await bootstrap();
  sent.length = 0; // 준비 과정의 초대 메일은 뺌
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

test('소개 화면에 양식이 보이고, 두 동의가 모두 있어야 받음', async () => {
  const html = await (await fetch(`${BASE}/welcome`)).text();
  assert.match(html, /data-testid="intro-mail-form"/); assert.match(html, /광고성 정보/);
  assert.doesNotMatch(html, /<input[^>]*data-testid="intro-mail-(privacy|ad)"[^>]*checked/, '동의 칸은 처음에 비어 있음');
  assert.equal((await post({ email: 'nope', privacy: true, ad: true })).status, 400);
  for (const e of ['a1<victim@test.co>', 'a@b..co', 'a@test.co,b@test.co', '"a" <b@test.co>']) assert.equal((await post(ok(e))).status, 400, e);
  assert.equal((await post({ email: 'a@test.co', privacy: true, ad: false })).status, 400);
  assert.equal((await post({ email: 'a@test.co', privacy: false, ad: true })).status, 400);
  assert.equal((await post({ email: 'a@test.co' })).status, 400);
  assert.deepEqual([sent.length, await row('a@test.co')], [0, undefined]);
});

test('신청하면 바로 1통: (광고) 제목·전송자 네 가지·신청 길·동의한 날·수신 거부 · 같은 주소는 답은 같고 다시 안 보냄', async () => {
  const r = await post(ok('Lead@Test.co')); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true });
  assert.equal(sent.length, 1); const m = sent[0]; const s = await row('lead@test.co');
  assert.deepEqual(m.to, ['lead@test.co']); assert.ok(m.subject.startsWith('(광고) '), m.subject);
  for (const body of [m.text, m.html]) {
    for (const w of [...Object.values(BIZ), '14일 무료 체험 신청', 'utm_source=intro_mail', '전화로 도와드립니다', '수신 동의가 처리되어', '무료 수신 거부', 'Unsubscribe', '22,000원부터', '51인부터는 1인당 월 5,000원', `t=${encodeURIComponent(link(m))}`]) assert.ok(body.includes(w), w);
    assert.doesNotMatch(body, /입찰/, '입찰 기능은 쓰지 않음');
  }
  assert.ok(s.sent_at && s.consent.includes('시험상사에서 보내는'), '보낸 때·동의 문구 기록');
  const again = await post(ok('lead@test.co')); assert.deepEqual([again.status, await again.json(), sent.length], [200, { ok: true }, 1]);
  assert.equal((await post(ok('lead+2@test.co'))).status, 200); assert.equal(sent.length, 1, '별칭 주소도 같은 사람');
});

test('수신 거부는 로그인 없이 한 번 · 주소는 바로 지우고 다시 신청해도 안 보냄 · 줄이 지워진 뒤에 눌러도 남음', async () => {
  const t = link(sent[0]);
  const done = await (await unsub(t)).text(); assert.match(done, /data-intro-unsub="ok"/); assert.match(done, /시험상사에서 \d{4}년 \d{1,2}월 \d{1,2}일 요청하신/); assert.equal(await row('lead@test.co'), undefined, '주소는 바로 지움');
  const left = await sql`select * from intro_mail_requests where unsubscribed_at is not null`;
  assert.deepEqual([left.length, left[0].email, left[0].created_ip, left[0].consent], [1, null, null, '']); assert.ok(!JSON.stringify(left).includes('lead'));
  assert.match(await (await unsub(t)).text(), /data-intro-unsub="ok"/, '두 번 눌러도 같음');
  for (const bad of ['nope-token-xx', t.slice(0, -1), 'x' + t]) assert.match(await (await unsub(bad)).text(), /data-intro-unsub="no"/);
  assert.equal((await post(ok('lead@test.co'))).status, 200); assert.equal((await post(ok('lead+9@test.co'))).status, 200); assert.equal(sent.length, 1);
  await sql`delete from intro_mail_requests`; // 30일이 지나 줄이 없어진 뒤
  assert.match(await (await unsub(t)).text(), /data-intro-unsub="ok"/); await post(ok('lead@test.co')); assert.equal(sent.length, 1, '늦게 눌러도 계속 막음');
});

test('발송이 거절되면 알리고 바로 다시 신청 가능(한도에는 셈) · 응답만 끊긴 것은 두 번 보내지 않음', async () => {
  fail = true; const r = await post(ok('b@test.co'), '10.0.0.2'); assert.equal(r.status, 502); assert.ok((await row('b@test.co')).failed_at); fail = false;
  assert.equal((await post(ok('b@test.co'), '10.0.0.2')).status, 200); assert.equal(sent.length, 2);
  const b = await row('b@test.co'); assert.ok(b.sent_at && !b.failed_at && b.tries === 2); await post(ok('b@test.co'), '10.0.0.2'); assert.equal(sent.length, 2);
  cut = true; assert.equal((await post(ok('g@test.co'), '10.0.0.6')).status, 200); cut = false;
  await post(ok('g@test.co'), '10.0.0.6'); assert.equal(sent.length, 3);
  fail = true; const codes = []; for (let i = 0; i < 6; i++) codes.push((await post(ok('h@test.co'), '10.0.0.7')).status); fail = false;
  assert.deepEqual(codes, [502, 502, 502, 502, 502, 429], '실패를 되풀이해도 발송 서비스를 끝없이 부르지 않음');
});

test('한 곳에서 한 시간 5건까지 · 하루 200건까지', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await post(ok(`c${i}@test.co`), '10.0.0.3')).status, 200);
  assert.equal((await post(ok('c9@test.co'), '10.0.0.3')).status, 429);
  const many = await Promise.all(Array.from({ length: 9 }, (_, i) => post(ok(`e${i}@test.co`), '10.0.0.5'))); assert.equal(many.filter((r) => r.status === 200).length, 5, '한꺼번에 와도 5건까지');
  await sql`delete from intro_mail_requests where created_ip = '10.0.0.5'`;
  await sql`insert into intro_mail_requests (email, addr_key, consent, sent_at) select 'n' || g || '@test.co', 'tok-many-' || g, '시험', now() from generate_series(1, 200) g`;
  assert.equal((await post(ok('d@test.co'), '10.0.0.4')).status, 429);
  await sql`delete from intro_mail_requests where addr_key like 'tok-many-%'`;
});

test('운영 측정 · 신청 30일 지난 주소는 정기 실행이 지움', async () => {
  const f = await ctx.owner.ok('GET', '/api/platform/funnel');
  assert.deepEqual([f.introMail.sent, f.introMail.unsubscribed, f.introMail.signups], [7, 1, 0]);
  await sql`update intro_mail_requests set created_at = now() - interval '31 days' where email = 'c0@test.co' or unsubscribed_at is not null`;
  const t = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(t.status, 200);
  assert.equal(await row('c0@test.co'), undefined); assert.ok(await row('b@test.co'));
  assert.equal((await sql`select count(*)::int n from intro_mail_requests where unsubscribed_at is not null`)[0].n, 1, '수신 거부는 계속 막음');
});

test('처리방침에 신청자 정보가 적혀 있음', async () => {
  const h = await (await fetch(`${BASE}/privacy`)).text();
  for (const w of ['privacy-intro-mail', 'privacy-intro-keep', '신청한 날부터 30일 뒤 지우고']) assert.ok(h.includes(w), w);
});

test('전송자 정보가 비면 양식을 보이지 않고 받지도 않음', async () => {
  srv.proc.kill(); await new Promise((r) => setTimeout(r, 1500));
  srv = await startServer(env({ ...BIZ, COMPANY_PHONE: '' }));
  assert.doesNotMatch(await (await fetch(`${BASE}/welcome`)).text(), /data-testid="intro-mail/);
  assert.equal((await post(ok('z@test.co'), '10.0.0.9')).status, 503); assert.equal(await row('z@test.co'), undefined);
});
