// #1178 레퍼런스 보드 1단계(대표 결정 11/29: 표준 모델 · 월 10/30/100 · 90일 뒤 그림 삭제 · 남의 브랜드색은 경고만):
// 올리기(참고용 확인·형식·3장 · 비공개 저장) → [분석](가짜 AI · 스타일 카드 · AI 사용 기록 원가 · 우리 틀 이름만) → [이 스타일로 만들기](서버 그리기 · AI 안 씀)
// → 베끼기 검사(그림 지문·문구 겹침·남의 상호 = 막힘 / 남의 주 색 = 경고, 관리자가 이유 적고 넘김) → 승인함(자료실 '마케팅/자동 시안' + 승인 대기 글)
// 월 상한 429 · 다른 회사 404 · 지우기(올린 사람·관리자) · 정기 실행 90일 삭제(카드는 남김) — 구조 시험(가짜 AI·시험 저장소). 실제 원가는 운영 10건으로 확인
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { BASE, FAKE, bootstrap, ensureTls, resetDb, startServer, testDb, tick } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const STYLE = { summary: '큰 제목 위 · 아래 사진', layouts: ['title', 'nope'], textAmount: 'low', titleScale: 'large', mood: 'light', photoUse: 'none', photoSubject: '',
  decoration: ['밑줄'], tone: '질문형', visibleText: '오늘만 반값 등록 이벤트 진행합니다 지금 바로 문의하세요', brandNames: ['남의헬스'], logo: true, faces: false,
  typography: { weight: 'medium', ratio: 'huge', tracking: 'wide', align: 'center', accent: false } }; // #271 (라) 글씨 — 없는 값(huge)은 기본(mid)
const stored = (key) => existsSync(path.join(tmpdir(), 'workos-test', 'uploads', key));
/** 왼쪽이 밝고 오른쪽이 어두운 그림(지문이 우리 시안과 멀게) — from·to 는 [r,g,b] */
async function gradient(from, to, w = 600, h = 750) {
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const t = x / (w - 1); for (let c = 0; c < 3; c++) px[(y * w + x) * 3 + c] = Math.round(from[c] + (to[c] - from[c]) * t); }
  const png = await sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}
const up = (who, body) => who.req('POST', '/api/marketing/references', body);
const make = (who, id, body) => who.req('POST', `/api/marketing/references/${id}/make`, body);

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'basic' });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '참고시험' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed: { templates: ['title', 'list', 'statement'], palette: { bg: '#152037', accent: '#F0B038' } } });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('올리기: 참고용 확인·형식·3장 · 비공개 저장(긴 변 1568 JPEG) · 보드 목록', async () => {
  const img = await gradient([235, 235, 235], [120, 120, 120]);
  assert.equal((await up(ctx.staffA.client, { images: [img] })).status, 400, "'참고용 · 게시하지 않음' 확인 없으면 400");
  assert.equal((await up(ctx.staffA.client, { confirm: true, images: ['data:text/html;base64,PGI+'] })).status, 400, '그림 아닌 것');
  assert.equal((await up(ctx.staffA.client, { confirm: true, images: [img, img, img, img] })).status, 400, '4장');
  const big = await gradient([235, 235, 235], [120, 120, 120], 2400, 3000);
  const r = await ctx.staffA.client.ok('POST', '/api/marketing/references', { confirm: true, images: [big], sourceNote: '경쟁 게시물 캡처', brandId: P.brand });
  P.ref = r.id;
  const [row] = await sql`select tenant, image_keys, status, expires_at from mkt_references where id = ${P.ref}`;
  assert.equal(row.status, 'new'); assert.match(row.image_keys[0], new RegExp(`^mktref/default/${P.ref}/0\\.jpg$`)); assert.ok(stored(row.image_keys[0]));
  assert.ok(Math.abs(Date.parse(row.expires_at) - Date.now() - 90 * 864e5) < 864e5, '90일 뒤 지울 날');
  const b = await ctx.staffA.client.ok('GET', '/api/marketing/references');
  assert.equal(b.items.length, 1); assert.deepEqual([b.items[0].status, b.items[0].images.length, b.month.cap], ['new', 1, 10], '요금제 베이직 = 월 10회');
  const raw = await fetch(BASE + b.items[0].images[0], { headers: { cookie: ctx.staffA.client.cookie, origin: BASE } });
  assert.equal(raw.status, 200); assert.equal(raw.headers.get('content-type'), 'image/jpeg');
  const meta = await sharp(Buffer.from(await raw.arrayBuffer())).metadata();
  assert.equal(meta.format, 'jpeg'); assert.ok(Math.max(meta.width, meta.height) <= 1568, '긴 변 1568 이하로 줄여 저장');
  const anon = await fetch(BASE + b.items[0].images[0]);
  assert.ok([401, 403, 404].includes(anon.status), '로그인 없이 그림 못 봄(공개 주소 없음)');
  const aud = await sql`select action from audit_logs where target_id = ${P.ref}::text and action = 'mkt.reference_upload'`;
  assert.equal(aud.length, 1);
});

test('분석: 표준 모델 1회 → 스타일 카드(우리 틀 이름만) · AI 사용 기록 원가 · 감사 기록', async () => {
  await ctl({ anthropicReset: true, anthropicQueue: [say(STYLE)] });
  const r = await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/analyze`, {});
  assert.deepEqual(r.style.layouts, ['title'], '없는 틀 이름은 버림');
  assert.deepEqual(r.style.type, { weight: 'medium', ratio: 'mid', tracking: 'wide', align: 'center', accent: false }, '#271 (라) 제목 글씨 읽음');
  assert.equal(r.style.mood, 'light'); assert.equal(r.style.logo, true); assert.deepEqual(r.style.brandNames, ['남의헬스']);
  assert.equal(r.style.images.length, 1); assert.match(r.style.images[0].hash, /^[0-9a-f]{16}$/);
  assert.ok(r.costKrw >= 0); assert.equal(r.month.used, 1);
  const [u] = await sql`select purpose, cost_usd, model from ai_usage where purpose = 'marketing_reference'`;
  assert.ok(u && Number(u.cost_usd) > 0, 'AI 사용 기록에 원가'); assert.ok(u.model);
  const [row] = await sql`select status, cost_usd, analyzed_at from mkt_references where id = ${P.ref}`;
  assert.equal(row.status, 'analyzed'); assert.ok(Number(row.cost_usd) > 0); assert.ok(row.analyzed_at);
  assert.equal((await sql`select 1 from audit_logs where target_id = ${P.ref}::text and action = 'mkt.reference_analyze'`).length, 1);
});

test('만들기·베끼기 검사: 우리 틀로 서버 그림(AI 안 씀) · 문구 겹침·남의 상호 = 막힘 · 승인함은 막힘이면 409', async () => {
  const before = (await sql`select count(*)::int n from ai_usage`)[0].n;
  const ok = await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/make`, { title: '회원 등록 절차가 바뀌었습니다', body: '관리사무소 방문 없이 앱에서 신청합니다.' });
  assert.match(ok.image, /^data:image\/jpeg;base64,/); assert.equal(ok.template, 'title'); assert.equal(ok.checks.blocked, false);
  assert.deepEqual(ok.checks.items.map((c) => [c.kind, c.level]), [['image', 'ok'], ['text', 'ok'], ['name', 'ok'], ['color', 'ok']]);
  assert.equal((await sql`select count(*)::int n from ai_usage`)[0].n, before, '만들기는 AI 를 쓰지 않음');
  // 칩: 바탕 진하게 · 다른 틀
  const dark = await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/make`, { title: '회원 등록 절차가 바뀌었습니다', tone: 'dark', template: 'statement' });
  assert.equal(dark.tone, 'dark'); assert.equal(dark.template, 'statement');
  // 문구 겹침(같은 구간 12자 이상) → 막힘
  const copy = await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/make`, { title: '오늘만 반값 등록 이벤트 진행합니다', body: '지금 바로 문의하세요' });
  assert.equal(copy.checks.blocked, true); assert.equal(copy.checks.items.find((c) => c.kind === 'text').level, 'block');
  // 남의 상호 → 막힘
  const name = await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/make`, { title: '새 회원 안내', body: '남의헬스 보다 편하게' });
  assert.equal(name.checks.items.find((c) => c.kind === 'name').level, 'block');
  const rej = await ctx.staffA.client.req('POST', `/api/marketing/references/${P.ref}/submit`, { title: '오늘만 반값 등록 이벤트 진행합니다', body: '지금 바로 문의하세요' });
  assert.equal(rej.status, 409); assert.equal(rej.body.error.code, 'ref_blocked');
  assert.equal((await make(ctx.staffA.client, P.ref, { title: 'x' })).status, 400, '제목 2자 이상');
});

test('승인함에 올리기: 자료실 마케팅/자동 시안 + 승인 대기 글 · quality.reference · 감사 기록', async () => {
  const r = await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/submit`, { title: '회원 등록 절차가 바뀌었습니다', body: '관리사무소 방문 없이 앱에서 신청합니다.' });
  const [c] = await sql`select status, quality, brand_id from mkt_contents where id = ${r.contentId}`;
  assert.equal(c.quality.reference.id, P.ref); assert.equal(c.quality.reference.template, 'title'); assert.equal(c.brand_id, P.brand);
  assert.ok(['pending', 'draft', 'changes'].includes(c.status), c.status);
  const [f] = await sql`select folder, space, mime_type, tags from library_files where id = ${r.fileId}`;
  assert.deepEqual([f.folder, f.space, f.mime_type], ['마케팅/자동 시안', 'marketing', 'image/jpeg']); assert.ok(f.tags.includes('레퍼런스 보드'));
  assert.equal((await sql`select 1 from audit_logs where action = 'mkt.reference_submit' and target_id = ${r.contentId}::text`).length, 1);
});

test('그림이 너무 비슷하면 막힘(우리 시안을 그대로 레퍼런스로) · 남의 주 색과 같으면 경고 — 직원은 못 넘김, 관리자는 이유 적고 넘김', async () => {
  // ① 우리 시안을 그대로 올림 → 그림 지문 차이 10 이하 → 막힘
  const mine = await ctx.staffA.client.ok('POST', `/api/marketing/references/${P.ref}/make`, { title: '회원 등록 절차가 바뀌었습니다', tone: null });
  const same = await ctx.staffA.client.ok('POST', '/api/marketing/references', { confirm: true, images: [mine.image] });
  await ctl({ anthropicReset: true, anthropicQueue: [say({ ...STYLE, brandNames: [], logo: false, visibleText: '' })] });
  await ctx.staffA.client.ok('POST', `/api/marketing/references/${same.id}/analyze`, {});
  const m1 = await ctx.staffA.client.ok('POST', `/api/marketing/references/${same.id}/make`, { title: '회원 등록 절차가 바뀌었습니다', tone: null });
  assert.equal(m1.checks.items.find((c) => c.kind === 'image').level, 'block', m1.checks.items[0].text);
  // ② 우리 키트 바탕(#152037)과 같은 남색 + 로고 있는 레퍼런스 → 색 경고
  const navy = await ctx.staffA.client.ok('POST', '/api/marketing/references', { confirm: true, images: [await gradient([31, 45, 70], [11, 19, 40])], brandId: P.brand });
  await ctl({ anthropicReset: true, anthropicQueue: [say({ ...STYLE, brandNames: [], visibleText: '', logo: true })] });
  await ctx.staffA.client.ok('POST', `/api/marketing/references/${navy.id}/analyze`, {});
  const body = { title: '회원 등록 절차가 바뀌었습니다', tone: null };
  const m2 = await ctx.staffA.client.ok('POST', `/api/marketing/references/${navy.id}/make`, body);
  assert.deepEqual([m2.checks.blocked, m2.checks.warned], [false, true], JSON.stringify(m2.checks.items));
  let r = await ctx.staffA.client.req('POST', `/api/marketing/references/${navy.id}/submit`, body);
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'ref_warn_admin');
  r = await ctx.owner.req('POST', `/api/marketing/references/${navy.id}/submit`, body);
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'ref_warn_reason');
  const okr = await ctx.owner.ok('POST', `/api/marketing/references/${navy.id}/submit`, { ...body, reason: '우리 브랜드 기본색이 남색입니다' });
  const [c] = await sql`select quality from mkt_contents where id = ${okr.contentId}`;
  assert.equal(c.quality.reference.overrideReason, '우리 브랜드 기본색이 남색입니다');
});

test('월 상한(베이직 10회) 429 · 다른 회사 404 · 지우기(올린 사람·관리자) · 정기 실행 90일 그림 삭제(카드는 남김)', async () => {
  // 지금 3회 분석 → 7건 더 채워 10회 → 다음 분석 429
  for (let i = 0; i < 7; i++) await sql`insert into mkt_references (tenant, image_keys, status, analyzed_at, created_by) values ('default', '{}', 'analyzed', now(), ${ctx.ownerId})`;
  const n = await ctx.staffA.client.ok('POST', '/api/marketing/references', { confirm: true, images: [await gradient([200, 220, 240], [60, 80, 100])] });
  const cap = await ctx.staffA.client.req('POST', `/api/marketing/references/${n.id}/analyze`, {});
  assert.equal(cap.status, 429); assert.equal(cap.body.error.code, 'ref_cap');
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'standard' });
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/references')).month.cap, 30, '스탠다드 30회');
  // 다른 회사
  await sql`insert into tenants (id, name) values ('t_ref', '남의회사') on conflict do nothing`;
  const [o] = await sql`insert into mkt_references (tenant, image_keys, status) values ('t_ref', ${['mktref/t_ref/x/0.jpg']}, 'new') returning id`;
  for (const [m, p] of [['GET', `/api/marketing/references/${o.id}/image/0`], ['POST', `/api/marketing/references/${o.id}/analyze`], ['POST', `/api/marketing/references/${o.id}/make`], ['DELETE', `/api/marketing/references/${o.id}`]]) {
    assert.equal((await ctx.owner.req(m, p, m === 'POST' ? { title: '다른 회사 시험' } : undefined)).status, 404, `${m} ${p}`);
  }
  assert.ok(!(await ctx.owner.ok('GET', '/api/marketing/references')).items.some((x) => x.id === o.id), '보드에 안 보임');
  // 지우기: 남이 올린 것은 직원 403 · 관리자는 지움(그림 파일도)
  const mineRef = (await ctx.owner.ok('POST', '/api/marketing/references', { confirm: true, images: [await gradient([250, 240, 230], [90, 80, 70])] })).id;
  assert.equal((await ctx.staffA.client.req('DELETE', `/api/marketing/references/${mineRef}`)).status, 403);
  const [k] = await sql`select image_keys from mkt_references where id = ${n.id}`;
  await ctx.owner.ok('DELETE', `/api/marketing/references/${n.id}`);
  assert.equal(stored(k.image_keys[0]), false, '그림 파일도 지움');
  // 정기 실행: 90일 지난 그림만 지우고 카드는 남김 → 분석은 400
  const [p0] = await sql`select image_keys from mkt_references where id = ${P.ref}`;
  await sql`update mkt_references set expires_at = now() - interval '1 day' where id = ${P.ref}`;
  await tick();
  const [p1] = await sql`select image_keys, purged_at, style from mkt_references where id = ${P.ref}`;
  assert.deepEqual(p1.image_keys, []); assert.ok(p1.purged_at); assert.ok(p1.style?.summary, '스타일 카드는 남김');
  assert.equal(stored(p0.image_keys[0]), false);
  const item = (await ctx.owner.ok('GET', '/api/marketing/references')).items.find((x) => x.id === P.ref);
  assert.deepEqual([item.purged, item.images.length], [true, 0]);
  assert.equal((await ctx.owner.req('POST', `/api/marketing/references/${P.ref}/analyze`, {})).status, 400);
  // 카드는 남아 있으므로 만들기는 그대로 됨
  assert.equal((await make(ctx.owner, P.ref, { title: '그림 지운 뒤에도 만들기' })).status, 200);
});
