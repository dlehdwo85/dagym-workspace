// #236(대표 12/05 밤 '레퍼런스 보드를 이미지를 클릭하거나 url 로 들어가 볼 수 있게 · 브랜드별로 정리'):
// 업체 이름(company)·출처 주소(source_url) 저장(올리기 = 데스크톱 수집도 같은 길) · http/https 만 · 목록에 업체·주소·고칠 수 있는지
// 고치기(PATCH) = 올린 사람·관리자만(다른 직원 403 · 다른 회사 404 · 다른 회사 브랜드 404) · 빈 칸이면 지움 · 감사 기록
// DB 317: 예전 '출처 메모'에 적힌 주소를 출처 주소 칸으로 옮김(메모는 그대로) · 적어 둔 업체 이름도 베끼기 검사(남의 상호) · 출처 주소는 분석 AI 로 안 보냄
// 구조 시험(가짜 AI·시험 DB) — 실제 운영 자료 옮김 결과는 운영 DB 317 적용 뒤 데스크톱 확인
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const STYLE = { summary: '큰 제목 위', layouts: ['title'], textAmount: 'low', titleScale: 'large', mood: 'light', photoUse: 'none', photoSubject: '',
  decoration: [], tone: '질문형', visibleText: '', brandNames: [], logo: false, faces: false };
async function img(rgb) {
  const png = await sharp({ create: { width: 300, height: 375, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}
const URL1 = 'https://example.test/p/abc?x=1';

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  for (const k of ['staffA', 'staffB']) await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx[k].id, spaces: ['marketing'] });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'basic' });
  P.b1 = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '참고시험가' })).id;
  P.b2 = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '참고시험나' })).id;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('올리기: 업체 이름·출처 주소 저장 · http/https 만(javascript:·ftp: 400) · 목록에 업체·주소·고칠 수 있는지', async () => {
  for (const bad of ['javascript:alert(1)', 'ftp://example.test/a.jpg', 'example.test/no-scheme', 'data:text/html,x']) {
    const r = await ctx.staffA.client.req('POST', '/api/marketing/references', { confirm: true, images: [await img([200, 200, 200])], sourceUrl: bad });
    assert.equal(r.status, 400, bad);
  }
  assert.equal((await ctx.staffA.client.req('POST', '/api/marketing/references', { confirm: true, images: [await img([200, 200, 200])], company: '가'.repeat(81) })).status, 400, '업체 이름 80자까지');
  const r = await ctx.staffA.client.ok('POST', '/api/marketing/references', { confirm: true, images: [await img([210, 220, 230])], brandId: P.b1, company: '참고시험 피트니스', sourceUrl: URL1, sourceNote: '피드 캡처' });
  P.ref = r.id;
  const [row] = await sql`select company, source_url, source_note from mkt_references where id = ${P.ref}`;
  assert.deepEqual([row.company, row.source_url, row.source_note], ['참고시험 피트니스', URL1, '피드 캡처']);
  const list = await ctx.staffA.client.ok('GET', '/api/marketing/references');
  const it = list.items.find((x) => x.id === P.ref);
  assert.deepEqual([it.company, it.sourceUrl, it.brandId, it.canEdit], ['참고시험 피트니스', URL1, P.b1, true]);
  const other = (await ctx.staffB.client.ok('GET', '/api/marketing/references')).items.find((x) => x.id === P.ref);
  assert.deepEqual([other.sourceUrl, other.canEdit], [URL1, false], '같은 회사 마케팅 직원은 주소는 보지만 고치지 못함');
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/references')).items.find((x) => x.id === P.ref).canEdit, true, '관리자는 고칠 수 있음');
});

test('고치기: 올린 사람·관리자만 · 빈 칸이면 지움 · 다른 직원 403 · 다른 회사 404 · 다른 회사 브랜드 404 · 감사 기록', async () => {
  const p = (who, body, id = P.ref) => who.req('PATCH', `/api/marketing/references/${id}`, body);
  assert.equal((await p(ctx.staffB.client, { company: '바꿔치기' })).status, 403, '다른 직원');
  assert.equal((await p(ctx.staffA.client, {})).status, 400, '고칠 칸 없음');
  assert.equal((await p(ctx.staffA.client, { sourceUrl: 'javascript:alert(1)' })).status, 400);
  const e1 = await ctx.staffA.client.ok('PATCH', `/api/marketing/references/${P.ref}`, { brandId: P.b2, company: '참고시험 짐', sourceUrl: 'http://example.test/q' });
  assert.deepEqual([e1.brandId, e1.company, e1.sourceUrl, e1.sourceNote], [P.b2, '참고시험 짐', 'http://example.test/q', '피드 캡처'], '안 보낸 칸(메모)은 그대로');
  const e2 = await ctx.owner.ok('PATCH', `/api/marketing/references/${P.ref}`, { brandId: null, company: '', sourceUrl: '', sourceNote: '' });
  assert.deepEqual([e2.brandId, e2.company, e2.sourceUrl, e2.sourceNote], [null, null, null, null], '빈 칸 = 지움(브랜드 미지정)');
  await ctx.staffA.client.ok('PATCH', `/api/marketing/references/${P.ref}`, { brandId: P.b1, company: '참고시험 피트니스', sourceUrl: URL1 });
  const aud = await sql`select detail from audit_logs where target_id = ${P.ref}::text and action = 'mkt.reference_edit' order by id`;
  assert.equal(aud.length, 3); assert.deepEqual([...aud[0].detail.fields].sort(), ['brand_id', 'company', 'source_url']);
  // 다른 회사
  await sql`insert into tenants (id, name) values ('t_ref236', '남의회사') on conflict do nothing`;
  const [ob] = await sql`insert into mkt_brands (tenant, name) values ('t_ref236', '남의브랜드') returning id`;
  const [o] = await sql`insert into mkt_references (tenant, image_keys, status, company, source_url) values ('t_ref236', '{}', 'new', '남의업체', 'https://example.test/other') returning id`;
  assert.equal((await p(ctx.owner, { company: 'x' }, o.id)).status, 404, '다른 회사 레퍼런스');
  assert.equal((await p(ctx.owner, { brandId: ob.id })).status, 404, '다른 회사 브랜드로 옮기기');
  const ours = (await ctx.owner.ok('GET', '/api/marketing/references')).items;
  assert.ok(!ours.some((x) => x.id === o.id) && !JSON.stringify(ours).includes('example.test/other'), '다른 회사 주소 안 보임');
  // 마케팅 공간 밖 직원(managerA) — 공간 없음
  assert.ok([403, 404].includes((await ctx.managerA.client.req('PATCH', `/api/marketing/references/${P.ref}`, { company: 'x' })).status));
  assert.ok([403, 404].includes((await ctx.managerA.client.req('GET', '/api/marketing/references')).status));
});

test('DB 317: 예전 출처 메모의 주소를 출처 주소 칸으로(메모 그대로 · 이미 있으면 안 덮음 · 끝 괄호·마침표 뺌)', async () => {
  const ins = async (note, url = null) => (await sql`insert into mkt_references (tenant, image_keys, status, source_note, source_url) values ('default', '{}', 'new', ${note}, ${url}) returning id`)[0].id;
  const a = await ins('보세요 (https://example.test/p/1?a=b), 참고');
  const b = await ins('https://example.test/p/2.');
  const c = await ins('주소 없음 메모');
  const d = await ins('https://example.test/old', 'https://example.test/keep');
  await sql.unsafe(readFileSync(new URL('../../db/migrations/317_mkt_reference_source.sql', import.meta.url), 'utf8'));
  const rows = Object.fromEntries((await sql`select id, source_url, source_note from mkt_references where id in ${sql([a, b, c, d])}`).map((r) => [r.id, r]));
  assert.equal(rows[a].source_url, 'https://example.test/p/1?a=b'); assert.equal(rows[a].source_note, '보세요 (https://example.test/p/1?a=b), 참고');
  assert.equal(rows[b].source_url, 'https://example.test/p/2');
  assert.equal(rows[c].source_url, null);
  assert.equal(rows[d].source_url, 'https://example.test/keep', '이미 있는 주소는 그대로');
  await sql`delete from mkt_references where id in ${sql([a, b, c, d])}`;
});

test('분석 AI 에는 출처 주소를 안 보냄(메모 속 주소도 뺌) · 적어 둔 업체 이름이 우리 글에 있으면 막힘', async () => {
  await ctx.staffA.client.ok('PATCH', `/api/marketing/references/${P.ref}`, { sourceNote: '피드 캡처 https://example.test/secret-note 끝' });
  await ctl({ anthropicReset: true, anthropicQueue: [say(STYLE)] });
  await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/analyze`, {});
  const st = await (await fetch(`${FAKE}/__state`)).json();
  const sent = JSON.stringify(st.anthropic.at(-1).body);
  assert.ok(!sent.includes('example.test'), '주소가 AI 요청에 없음');
  assert.ok(sent.includes('피드 캡처'), '메모 글은 그대로');
  assert.ok(!sent.includes('참고시험 피트니스'), '업체 이름도 AI 로 안 보냄');
  const bad = await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/make`, { title: '참고시험 피트니스 보다 편하게', tone: null });
  const nm = bad.checks.items.find((c) => c.kind === 'name');
  assert.equal(nm.level, 'block', nm.text); assert.equal(bad.checks.blocked, true);
  const ok = await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/make`, { title: '회원 등록 절차가 바뀌었습니다', tone: null });
  assert.equal(ok.checks.items.find((c) => c.kind === 'name').level, 'ok');
});
