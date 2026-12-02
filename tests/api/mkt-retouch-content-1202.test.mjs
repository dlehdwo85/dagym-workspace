// 12/02 대표(데스크톱 전달) "실사가 그대로 쓰였던데 좀 보정좀 해주고 광고에 쓸만할 정도로 리뉴얼해달라":
// 승인함 카드 [보정본으로 다시 만들기](관리자) — 시안에 쓴 실사(표지·카드뉴스 장·블로그 본문)를 재변환(사람 보이면 사람 지우기, 그 밖 프리미엄 리뉴얼 · 구도 유지)한
// 사본으로 바꿔 같은 글로 새 판 · 원본 보존 · 결과는 '마케팅/AI 보정'(원본 제목·태그 이어받음) · 생성 비용 원장 · 월 비용 한도 없으면 안 함 · 이미 보정한 사진은 다시 안 함
// · 자동(F 정식): 회사 설정 retouch_auto(기본 꺼짐) — 켜면 정기 실행이 승인 대기 자동 시안을 보정본으로(진행 → 다음 실행에 새 판)
// 구조 시험(가짜 Higgsfield·가짜 AI) — 실제 보정 품질·비용은 운영에서 대표 검수
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const st = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '시설 사진', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', ...o });
let nth = 0;
async function lib(name, { vision = V({}), tags = ['하이링크'], folder = '마케팅/사진', source = 'upload', meta = null } = {}) {
  nth++;
  const data = await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 40 + (nth * 31) % 160, g: 120, b: 150 } } }).jpeg().toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision, tags, meta)
    values ('default', 'marketing', ${folder}, ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', ${source}, ${vision ? sql.json(vision) : null}, ${tags}, ${meta ? sql.json(meta) : null}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
/** 서버가 그린 시안이 붙은 승인 대기 자동 글(11/30 23:24 자동 수정본과 같은 모양) */
async function drafted(title, { channel = 'instagram', kind = 'feed', cover, pages = [], media }) {
  const drawn = await lib(`${title} 시안.jpg`, { folder: '마케팅/자동 시안', source: 'ai', vision: null, tags: ['자동 시안'] });
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, ${channel}, ${kind}, now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${P.brand},
      ${sql.json({ passed: true, issues: [], visual: { by: 'server', fileId: drawn, photoId: cover, rv: 3 }, ...(pages.length ? { pages } : {}) })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${`${title}\n입주민 커뮤니티 시설을 한 번에 예약하세요.`}, ${[drawn, ...(media ?? [])]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
const drawnPage = () => lib('장 그림.jpg', { folder: '마케팅/자동 시안', source: 'ai', vision: null, tags: ['자동 시안'] });
const now = async (id) => (await sql`select c.status, c.current_version, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const go = (id, action, c = ctx.owner, more = {}) => c.req('POST', `/api/marketing/contents/${id}/retouch`, { action, ...more }); // 12/03: 사람 기본 = 바꾸기 — 지우기 길은 people 'remove'

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { quietStart: 0, quietEnd: 0 });
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`, models: s0.models });
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '하이링크' })).id;
  P.people = await lib('하이링크 라운지 이용 모습.jpg', { vision: V({ people: 2, faces: true, faceBoxes: [{ x: 0.4, y: 0.2, w: 0.1, h: 0.1 }] }), tags: ['하이링크', '라운지'] });
  P.empty = await lib('하이링크 헬스장 전경.jpg', { tags: ['하이링크', '헬스장'] });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('피드: 관리자만 · 월 비용 한도 없으면 안 함 · 표지(사람 → 사람 지우기)·장(프리미엄 리뉴얼) 보정 → 같은 글 새 판(승인 대기) · 원본 보존 · 원장 · 다시 누르면 보정할 실사 없음', async () => {
  // 피드 사진 수 규칙(3~5장)에 맞게: 표지 + 사진 장 + 행동 장
  const id = await drafted('E2E 커뮤니티 라운지 예약', { cover: P.people, pages: [{ role: 'problem', title: '헬스장 예약', body: '앱에서 바로', photoId: P.empty }, { role: 'cta', title: '지금 예약해 보세요', body: '' }],
    media: [await drawnPage(), await drawnPage()] });
  assert.equal((await go(id, 'start', ctx.staffA.client)).status, 403, '관리자만');
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08' });
  const no = await go(id, 'start');
  assert.equal(no.status, 400); assert.match(no.body.error.message, /비용 한도/);
  assert.equal((await st()).hf.length, 0, '한도가 없으면 요청 안 보냄');
  await ctx.owner.ok('PUT', '/api/marketing/auto', { costCapKrw: 100000 });
  const v0 = (await st()).vision.length;
  const r = await go(id, 'start', ctx.owner, { people: 'remove' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  assert.equal(r.body.version, 2);
  const s = await st();
  assert.equal(s.hf.length, 2);
  assert.ok(s.hf.every((h) => h.path === 'alibaba/qwen-image-3/edit' && h.body.aspect_ratio === '3:4' && /Keep the exact camera position/.test(h.body.prompt)));
  assert.match(s.hf[0].body.prompt, /^Remove every person/, '사람 나온 표지 = 사람 지우기');
  assert.match(s.hf[1].body.prompt, /^Keep the same place and design/, '사람 없는 장 = 프리미엄 리뉴얼');
  assert.ok(s.vision.length > v0, '사람 지운 사진은 AI 로 다시 봄');
  const c = await now(id);
  assert.equal(c.status, 'pending', '새 판 = 다시 승인 대기');
  assert.match(c.note, /^보정본 — 실사 2장 AI 보정\(사람 지우기·프리미엄 리뉴얼/);
  const items = c.quality.retouch.items;
  const out = await sql`select id::text, folder, source, title, tags, meta, vision from library_files where id = any(${items.map((x) => x.resultId)}::uuid[])`;
  const cov = out.find((x) => x.meta.retouch.from === P.people); const pg = out.find((x) => x.meta.retouch.from === P.empty);
  assert.deepEqual([cov.folder, cov.source, cov.title], ['마케팅/AI 보정', 'ai_retouch', '하이링크 라운지 이용 모습 — AI 보정']);
  assert.ok(cov.tags.includes('라운지') && cov.tags.includes('AI 보정'), '원본 태그 이어받음');
  assert.equal(cov.vision.faces, false);
  assert.equal(c.quality.visual.photoId, cov.id, '표지 = 보정 사진');
  assert.equal(c.quality.pages[0].photoId, pg.id, '장 = 보정 사진');
  assert.equal(c.media_ids.length, 3); assert.equal(c.quality.visual.fileId, c.media_ids[0]);
  assert.equal((await sql`select count(*)::int as n from library_files where id in (${P.people}, ${P.empty}) and deleted_at is null`)[0].n, 2, '원본 그대로');
  const led = await sql`select kind, credits, note from mkt_credit_ledger where content_id = ${id} and note like '보정본%'`;
  assert.equal(led.length, 2); assert.ok(led.every((x) => x.kind === 'generate_image' && Number(x.credits) > 0));
  const again = await go(id, 'start', ctx.owner, { people: 'remove' });
  assert.equal(again.status, 400); assert.match(again.body.error.message, /보정할 실사가 없습니다/);
});

test('블로그: 표지·본문(모자이크 사본은 원본으로) 보정 · 서버가 그린 카드는 그대로 · 진행 중이면 [보정 확인]으로 이어서', async () => {
  const orig = await lib('하이링크 GX룸.jpg', { vision: V({ people: 1, faces: true, faceBoxes: [{ x: 0.5, y: 0.3, w: 0.1, h: 0.1 }] }), tags: ['하이링크', 'GX'] });
  const mosaic = await lib('하이링크 GX룸 — 얼굴 가림.jpg', { source: 'mosaic', meta: { of: orig }, folder: '마케팅/자동 시안' });
  const b2 = await lib('하이링크 독서실.jpg', { tags: ['하이링크', '독서실'] });
  const card = await lib('본문 카드 1.jpg', { folder: '마케팅/자동 시안', source: 'ai', vision: null, tags: ['자동 시안'], meta: { kind: 'blog_card' } });
  const cover = await lib('하이링크 로비.jpg', { tags: ['하이링크', '로비'] });
  const id = await drafted('E2E 커뮤니티 시설 안내', { channel: 'blog', kind: 'blog', cover, media: [mosaic, b2, card] });
  await ctl({ hfReset: true, hfPolls: 30, hfMode: null, hfEstimateUsd: '0.08' });
  await sql`update mkt_settings set cost_cap_krw = 100000 where tenant = 'default'`;
  // 오래 걸리는 생성: 25초 기다려도 안 끝나면 '진행 중'으로 돌려줌 → 끝나면 [보정 확인]
  const r = await go(id, 'start');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.retouch.status, 'running');
  assert.deepEqual(r.body.retouch.items.map((x) => x.where), ['표지', '본문 사진 1', '본문 사진 2'], '서버 카드는 빼고, 모자이크 사본은 원본으로');
  assert.deepEqual(r.body.retouch.items.map((x) => x.src), [cover, orig, b2]);
  assert.equal((await go(id, 'start')).body.retouch.status, 'running', '진행 중에 다시 누르면 새로 요청하지 않음');
  assert.equal((await st()).hf.length, 3);
  await ctl({ hfFinishAll: true });
  const done = await go(id, 'check');
  assert.equal(done.body.retouch.status, 'done', JSON.stringify(done.body.retouch));
  const c = await now(id);
  const res = new Map(c.quality.retouch.items.map((x) => [x.src, x.resultId]));
  assert.deepEqual(c.media_ids.slice(1), [res.get(orig), res.get(b2), card], '본문 = 보정 사진 · 카드 그대로');
  assert.equal(c.quality.visual.photoId, res.get(cover));
});

test('자동(F 정식): 기본 꺼짐 — 켜면 정기 실행이 승인 대기 자동 시안을 보정본으로(진행 → 다음 실행에 새 판) · 일시정지면 안 함', async () => {
  const p = await lib('하이링크 수영장.jpg', { tags: ['하이링크', '수영장'] });
  const id = await drafted('E2E 수영장 이용 안내', { cover: p, pages: [{ role: 'problem', title: '수영장 예약', body: '앱에서 바로', photoId: P.empty }, { role: 'cta', title: '지금 예약해 보세요', body: '' }], media: [await drawnPage(), await drawnPage()] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08' });
  let run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.equal((await now(id)).quality.retouch, undefined, '기본 꺼짐');
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/auto')).settings.retouch_auto, false);
  await ctx.owner.ok('PUT', '/api/marketing/auto', { retouchAuto: true, autoPause: true });
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.equal((await now(id)).quality.retouch, undefined, '자동 생성 일시정지면 안 함');
  await ctx.owner.ok('PUT', '/api/marketing/auto', { autoPause: false });
  run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.ok(run.retouch?.some((x) => x.id === id), JSON.stringify(run.retouch));
  assert.equal((await now(id)).quality.retouch.auto, true);
  run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const c = await now(id);
  assert.equal(c.quality.retouch.status, 'done', JSON.stringify(c.quality.retouch));
  assert.equal(c.current_version, 2); assert.match(c.note, /· 자동$/);
  await ctx.owner.ok('PUT', '/api/marketing/auto', { retouchAuto: false });
});

test('12/02 대표 승인 보정 강도: 강하게 = 모든 사진 광고 리뉴얼(강)(사람도 지움 · 구도 유지 지시문 그대로) + 서버 색 보정 · 기록에 강도', async () => {
  const p1 = await lib('하이링크 게이트 이용 모습.jpg', { vision: V({ people: 1, faces: true, faceBoxes: [{ x: 0.3, y: 0.2, w: 0.1, h: 0.1 }] }), tags: ['하이링크', '게이트'] });
  const p2 = await lib('하이링크 독서실 전경.jpg', { tags: ['하이링크', '독서실'] });
  const id = await drafted('E2E 게이트·독서실 안내', { cover: p1, pages: [{ role: 'problem', title: '독서실 예약', body: '앱에서 바로', photoId: p2 }, { role: 'cta', title: '지금 예약해 보세요', body: '' }], media: [await drawnPage(), await drawnPage()] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08' });
  const r = await ctx.owner.req('POST', `/api/marketing/contents/${id}/retouch`, { action: 'start', strength: 'strong', people: 'remove' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  assert.equal(r.body.retouch.strength, 'strong');
  const s = await st();
  assert.equal(s.hf.length, 2);
  assert.ok(s.hf.every((h) => /^Re-shoot this exact place/.test(h.body.prompt) && /Keep the exact camera position/.test(h.body.prompt) && /No people/.test(h.body.prompt)), '모두 강하게 + 구도 유지');
  assert.match((await now(id)).note, /광고 리뉴얼\(강\)/);
  const again = await ctx.owner.req('POST', `/api/marketing/contents/${id}/retouch`, { action: 'start', strength: 'strong', people: 'remove' });
  assert.equal(again.status, 400, '같은 강도로 이미 보정한 사진은 다시 안 함');
});

test('기본으로 보정한 시안을 강하게: 보정 사진(ai_retouch) 대신 원본에서 다시 · 새 판', async () => {
  const p = await lib('하이링크 사우나 전경.jpg', { tags: ['하이링크', '사우나'] });
  const id = await drafted('E2E 사우나 안내', { cover: p, pages: [{ role: 'problem', title: '사우나 예약', body: '앱에서 바로', photoId: P.empty }, { role: 'cta', title: '지금 예약해 보세요', body: '' }], media: [await drawnPage(), await drawnPage()] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08' });
  assert.equal((await go(id, 'start')).body.retouch.status, 'done');
  assert.equal((await go(id, 'start')).status, 400, '같은 기본 강도는 다시 안 함');
  const r = await ctx.owner.req('POST', `/api/marketing/contents/${id}/retouch`, { action: 'start', strength: 'strong' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.retouch.items.map((x) => x.src), [p, P.empty], '원본에서 다시');
  assert.ok(r.body.retouch.items.every((x) => x.method === 'premium_strong'));
  assert.equal((await now(id)).current_version, 3);
});
