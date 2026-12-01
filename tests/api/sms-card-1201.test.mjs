// 12/01 대표 "문자에 명함 첨부": 내 명함 주소(서명) · 로그인 없이 명함 화면(문자앱 미리보기 og:image = 명함 그림) · 명함 그림 PNG 1200×630 · 연락처 저장(.vcf)
// · 업무 문자 창 맥락에 회사별 명함 주소 · 위조·퇴사·비활성이면 404
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { bootstrap, resetDb, startServer, testDb, BASE } from '../helpers.mjs';

let srv, ctx, sql, taskId;
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/org/company-profiles', { key: 'workin', name: '시험상호 워크인', phone: '15550000', website: 'www.workin.test', address: '시험시 시험로 1, 3층', isDefault: true });
  await ctx.owner.ok('PUT', '/api/account/card', { title: '대표', phone: '01011112222', workEmail: 'ceo@workin.test' });
  taskId = (await ctx.owner.ok('POST', '/api/tasks', { title: '명함 문자 시험 업무', assigneeId: ctx.ownerId, approvalRequired: false })).id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const path = (u) => new URL(u).pathname;

test('내 명함 주소 → 로그인 없이 명함 화면(og:image = 명함 그림) · 그림 1200×630 PNG · 연락처 저장 vcf · 업무 문자 창에도 회사별 명함 주소', async () => {
  const link = await ctx.owner.ok('GET', '/api/account/card/link');
  assert.match(link.url, /\/c\/[A-Za-z0-9_-]{60}$/);
  assert.equal(link.company, 'workin');
  const token = link.url.split('/c/')[1];
  // 명함 화면(로그인 없음)
  const page = await fetch(BASE + path(link.url));
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('data-testid="card-name"') && html.includes('시험상호 워크인') && html.includes('010-1111-2222') && html.includes('ceo@workin.test'), '명함 내용');
  assert.match(html, new RegExp(`<meta property="og:image" content="[^"]*/api/public/card/${token}/image"`), '문자앱 미리보기 그림');
  assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
  // 명함 그림
  const img = await fetch(`${BASE}/api/public/card/${token}/image`);
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png');
  const meta = await sharp(Buffer.from(await img.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height], [1200, 630]);
  // 연락처 저장
  const v = await fetch(`${BASE}/api/public/card/${token}/vcf`);
  assert.equal(v.status, 200); assert.match(v.headers.get('content-type'), /text\/vcard/);
  const vcf = await v.text();
  for (const s of ['BEGIN:VCARD', 'ORG:시험상호 워크인', 'TITLE:대표', 'TEL;TYPE=CELL:010-1111-2222', 'TEL;TYPE=WORK:1555-0000', 'EMAIL;TYPE=WORK:ceo@workin.test', 'URL:https://www.workin.test']) assert.ok(vcf.includes(s), s);
  // 업무 메일·문자 창 맥락
  const c = await ctx.owner.ok('GET', `/api/tasks/${taskId}/mail`);
  const co = c.companies.find((x) => x.key === 'workin');
  assert.equal(co.card, link.url); assert.equal(co.cardImage, link.imageUrl);
});

test('위조·다른 사람 주소·퇴사(비활성)면 404 — 명함 화면은 "찾을 수 없음"', async () => {
  const { url } = await ctx.owner.ok('GET', '/api/account/card/link');
  const token = url.split('/c/')[1];
  const bad = token.slice(0, 44) + (token[44] === 'A' ? 'B' : 'A') + token.slice(45);
  assert.equal((await fetch(`${BASE}/api/public/card/${bad}/image`)).status, 404, '서명 위조');
  assert.ok((await (await fetch(`${BASE}/c/${bad}`)).text()).includes('data-testid="card-gone"'));
  assert.equal((await fetch(`${BASE}/api/public/card/short/vcf`)).status, 404);
  // 다른 직원 주소는 그 직원 명함
  const other = await ctx.staffA.client.ok('GET', '/api/account/card/link');
  assert.notEqual(other.url, url);
  // 비활성(퇴사 처리) 직원 명함은 404
  await sql`update users set status = 'disabled' where id = ${ctx.staffA.id}`;
  assert.equal((await fetch(`${BASE}/api/public/card/${other.url.split('/c/')[1]}/image`)).status, 404, '퇴사·비활성');
  await sql`update users set status = 'active' where id = ${ctx.staffA.id}`;
});
