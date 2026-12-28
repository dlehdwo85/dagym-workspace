// 대표 12/29 가입 화면 점검: 가입 화면을 연 시각(openedAt)은 방문자 기기 시계라, 기기 시계가 서버보다 빠르면 '너무 빨리 냈다'로 보고 진짜 신청을 조용히 버렸다.
// → 브라우저가 자기 시계끼리 뺀 '걸린 시간'(elapsedMs)을 함께 보내고, 서버는 그 값이 오면 그것으로만 판정. 없으면(예전 화면이 남아 있는 브라우저) 예전 방식 그대로.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql;
before(async () => { await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

const form = (o) => ({ password: 'signup-pass-1234', name: '신청자', mode: 'personal', agree: { terms: true, age14: true, privacy: true, ai: true, marketing: false }, ...o });
const made = async (email) => (await sql`select 1 from users where email = ${email}`).length;
const reasons = async (email) => (await sql`select ok, reason from signup_attempts where email = ${email} order by id`).map((x) => `${x.ok}:${x.reason}`);

test('걸린 시간(elapsedMs)이 오면 그것으로 판정 — 기기 시계가 10분 빨라도 신청됨 · 2.5초 안이면 아무것도 안 만듦 · 없으면 예전 방식', async () => {
  const fastClock = Date.now() + 10 * 60 * 1000; // 방문자 기기 시계가 서버보다 10분 빠름

  // 예전 화면(걸린 시간 없음): 예전 방식 그대로 — 성공처럼 답하지만 아무것도 안 만듦
  const old = await new Client().ok('POST', '/api/auth/signup', form({ email: 'old@elapsed.test', openedAt: fastClock }));
  assert.equal(old.ok, true); assert.ok(!old.devLink);
  assert.equal(await made('old@elapsed.test'), 0);
  assert.deepEqual(await reasons('old@elapsed.test'), ['false:bot']);

  // 새 화면: 같은 기기 시계(openedAt 은 서버보다 미래)여도 걸린 시간 40초 → 신청됨
  const real = await new Client().ok('POST', '/api/auth/signup', form({ email: 'real@elapsed.test', openedAt: fastClock, elapsedMs: 40000 }));
  assert.ok(real.devLink, '진짜 신청은 확인 링크가 나감');
  assert.equal(await made('real@elapsed.test'), 1);
  assert.deepEqual(await reasons('real@elapsed.test'), ['true:null']);

  // 걸린 시간이 2.5초 안이면 로봇으로 봄 — openedAt 이 오래전이어도 걸린 시간이 먼저(0 도 숫자)
  for (const [email, elapsedMs] of [['zero@elapsed.test', 0], ['quick@elapsed.test', 1200]]) {
    const r = await new Client().ok('POST', '/api/auth/signup', form({ email, openedAt: Date.now() - 60000, elapsedMs }));
    assert.equal(r.ok, true); assert.ok(!r.devLink);
    assert.equal(await made(email), 0);
    assert.deepEqual(await reasons(email), ['false:bot']);
  }

  // 숫자가 아닌 값은 입력 검사에서 막힘
  assert.equal((await new Client().post('/api/auth/signup', form({ email: 'bad@elapsed.test', elapsedMs: '40000' }))).status, 400);
  assert.equal(await made('bad@elapsed.test'), 0);
});
