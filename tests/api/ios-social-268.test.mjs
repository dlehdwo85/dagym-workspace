// #268(대표 12/09, 11/19 '이메일 로그인만' 뒤집음): 아이폰·아이패드 앱 로그인 화면에 카카오 + Apple(심사 지침 4.8)
// 앱은 운영 사이트를 불러오므로 켜는 즉시 설치된 앱에 보임 → 플랫폼 운영자 스위치(기본 꺼짐)
// ① 기본 꺼짐 = 아이폰 앱 단추 없음 · 웹·안드로이드 그대로 ② 운영자만(그 밖 404) ③ 켜면 아이폰·아이패드 앱에 안드로이드와 같은 목록(#280) ④ 끄면 다시 없음 · 감사 기록
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { exportPKCS8, generateKeyPair } from 'jose';
import { bootstrap, resetDb, startServer, testDb, Client } from '../helpers.mjs';

let srv, sql, ctx;
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WorkInApp';
const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) WorkInApp';
const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36 WorkInApp';
const prov = async (ua) => (await new Client().ok('GET', '/api/auth/oauth/providers', undefined, ua ? { 'user-agent': ua } : undefined)).providers;

before(async () => {
  const ec = await generateKeyPair('ES256', { extractable: true });
  await resetDb();
  srv = await startServer({ MAIL_DEV: '1', KAKAO_REST_KEY: 'k-id', NAVER_CLIENT_ID: 'n-id', NAVER_CLIENT_SECRET: 'n-secret', GOOGLE_LOGIN_CLIENT_ID: 'g-id', GOOGLE_LOGIN_CLIENT_SECRET: 'g-secret',
    APPLE_TEAM_ID: 'TEAM123456', APPLE_SERVICES_ID: 'dev.work-in.signin.test', APPLE_KEY_ID: 'KEY1234567', APPLE_PRIVATE_KEY: (await exportPKCS8(ec.privateKey)).replace(/\n/g, '\\n') });
  sql = testDb(); ctx = await bootstrap();
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('#268·#280 아이폰 앱 간편 로그인 스위치: 기본 꺼짐 · 운영자만 · 켜면 안드로이드와 같은 목록 · 끄면 다시 없음', async () => {
  const all = await prov();
  for (const p of ['kakao', 'apple']) assert.ok(all.includes(p), `웹: ${p}`);
  assert.deepEqual(await prov(iphone), [], '기본 꺼짐: 아이폰 앱 단추 없음(11/19 그대로)');
  assert.deepEqual(await prov(ipad), [], '아이패드 앱도');
  assert.deepEqual(await prov(android), all, '안드로이드 앱은 그대로');

  await sql`update users set platform_admin = false where id = ${ctx.ownerId}`; // 설정 때 첫 대표는 운영자가 됨 — 이 시험에선 끔
  assert.equal((await ctx.staffA.client.get('/api/platform/ios-login')).status, 404, '운영자가 아니면 404');
  assert.equal((await ctx.owner.req('PUT', '/api/platform/ios-login', { on: true })).status, 404, '회사 대표도 플랫폼 운영자가 아니면 404');
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  try {
    const v0 = await ctx.owner.ok('GET', '/api/platform/ios-login');
    assert.deepEqual([v0.on, v0.kakao, v0.apple, v0.shown, v0.appleFails30d], [false, true, true, [], 0]);
    const v1 = await ctx.owner.ok('PUT', '/api/platform/ios-login', { on: true });
    assert.deepEqual([v1.on, v1.shown, v1.enabled], [true, all, all]);
    for (const p of ['kakao', 'naver', 'google', 'apple']) assert.ok(all.includes(p), `키 있음: ${p}`);
    assert.deepEqual(await prov(iphone), all, '#280 켜면 아이폰 앱: 안드로이드와 같은 목록(네이버·구글 포함)');
    assert.deepEqual(await prov(ipad), all);
    assert.deepEqual(await prov(android), all, '안드로이드 앱은 그대로');
    const [a] = await sql`select detail from audit_logs where action = 'platform.ios_social_login' order by created_at desc limit 1`;
    assert.equal(a.detail.on, true, '감사 기록');
    const v2 = await ctx.owner.ok('PUT', '/api/platform/ios-login', { on: false });
    assert.equal(v2.on, false);
    assert.deepEqual(await prov(iphone), [], '끄면 다시 이메일 로그인만');
  } finally { await sql`update users set platform_admin = false where id = ${ctx.ownerId}`; await sql`delete from app_settings where key = 'ios_social_login'`; }
});
