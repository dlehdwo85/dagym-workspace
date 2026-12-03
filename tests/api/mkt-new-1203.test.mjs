// 12/03 대표(데스크톱 전달) "현장 인테리어를 그대로 쓰기보단 현장사진을 실사에 가까운 사진으로 리뉴얼하는건 어떨지 광고에 더 적합하게" — #161:
// ① 보정 방식 '광고 사진으로 새로(현장 참고)': 원본은 참고만 — 같은 종류 시설·핵심 기기는 지키고 배치·조명·각도는 새로, 글자·로고 없음, 실사처럼
//    → AI 가 원본과 나란히 보고(같은 종류·글자·깨진 곳·AI 티·같은 얼굴) 걸리면 그 사진만 '광고 리뉴얼(강)'으로 대신
// ③ 브랜드 키트 '시안 사진 쓰는 방식'(원본도 씀 · 원본 안 씀 → 강하게 · 새로 먼저 → 강하게) — 원본 안 씀이면 면 배치는 원본 자리를 보정 대기(원본)로, 보정이 모두 안 되면 원본을 빼고 보정 대기로
// 주의(대표): 새로 만든 사진은 '실제 설치 현장·○○단지 사례'로 소개하지 않음 — 그런 글이면 새로 만들지 않고 강하게 보정
// ④ 재변환 시험 칸에서도 고를 수 있음 + 원본 | 결과 비교 사진 · 데스크톱 12/03 02:30: 시험 칸 결과(사진·영상·영상 장면)는 시안 사진 후보에서 뺌
// 구조 시험(가짜 Higgsfield·가짜 AI) — 실제 새로 만든 사진의 품질은 운영에서 데스크톱·대표 검수
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const UP = path.join(tmpdir(), 'workos-test', 'uploads');
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const st = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const V = (o = {}) => ({ v: 1, at: new Date().toISOString(), caption: '시설 사진', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', ...o });
const FACE = (o = {}) => V({ people: 1, faces: true, faceBoxes: [{ x: 0.4, y: 0.2, w: 0.12, h: 0.12 }], ...o });
let nth = 0;
async function lib(name, { file = null, vision = V(), tags = ['하이링크'], folder = '마케팅/사진', source = 'upload', meta = null, mime = 'image/jpeg' } = {}) {
  nth++;
  const data = file ? await sharp(await readFile(file)).resize(1200, 900, { fit: 'cover' }).jpeg().toBuffer()
    : await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 40 + (nth * 31) % 160, g: 120, b: 150 } } }).jpeg().toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision, tags, meta)
    values ('default', 'marketing', ${folder}, ${name}, ${name}, ${mime}, ${data.length}, ${ctx.ownerId}, 'ready', ${source}, ${vision ? sql.json(vision) : null}, ${tags}, ${meta ? sql.json(meta) : null}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(UP, key)), { recursive: true }); await writeFile(path.join(UP, key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const drawnPage = () => lib('장 그림.jpg', { folder: '마케팅/자동 시안', source: 'ai', vision: null, tags: ['자동 시안'] });
/** 서버가 그린 시안이 붙은 승인 대기 자동 글(표지·장 사진을 정해 둠) */
async function drafted(title, { cover, pages, body = '입주민 커뮤니티 시설을 한 번에 예약하세요.' }) {
  const drawn = await drawnPage();
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${P.brand},
      ${sql.json({ passed: true, issues: [], visual: { by: 'server', fileId: drawn, photoId: cover, rv: 3 }, pages })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${`${title}\n${body}`}, ${[drawn, ...await Promise.all(pages.map(() => drawnPage()))]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
const now = async (id) => (await sql`select c.status, c.current_version, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const act = (id, body) => ctx.owner.req('POST', `/api/marketing/contents/${id}/retouch`, body);
/** 시작(8초만 기다림) → 아직 진행 중이면 [보정 확인]을 몇 번 더(12/03 데스크톱: 첫 응답이 30초를 넘으면 요청이 끊김) */
async function go(id, body = {}) {
  let r = await act(id, { action: 'start', ...body });
  for (let k = 0; k < 8 && r.status === 200 && r.body.retouch?.status === 'running'; k++) r = await act(id, { action: 'check' });
  return r;
}
const PAGES = () => [
  { role: 'problem', title: '월요일 아침 관리사무소 창구', body: '카드를 잃어버렸다는 입주민이 이번 주에만 세 번째입니다.' },
  { role: 'solution', title: '얼굴 등록 한 번이면 끝', body: '출입할 때 카드를 꺼낼 필요가 없습니다.' },
  { role: 'cta', title: '함께 바꿔 보세요', body: '관리사무소 문의 1555-2564 · 단지 상황에 맞게 함께 쓸 수 있습니다' },
];
const CARD = { kicker: '관리사무소 이야기', points: [], left: '', right: '', keyword: '카드 대신 얼굴 출입', period: '', prices: [] };
async function panelContent(title) {
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${P.brand}, ${sql.json({ passed: true, issues: [], pages: PAGES(), card: CARD })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${`${title}\n관리사무소 문의는 1555-2564 로 주세요.`}, ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
const usedIn = (c) => [c.quality.visual.photoId, ...(c.quality.visual.photoIds ?? []), ...c.quality.pages.map((p) => p.photoId)].filter(Boolean);
const holdsIn = (c) => [{ id: c.quality.visual.hold, why: c.quality.visual.holdWhy }, ...c.quality.pages.map((p) => ({ id: p.hold, why: p.holdWhy }))].filter((x) => x.id);
const PANEL = { style: 'panel', templates: ['panel'], palette: { bg: '#162339', accent: '#1848D0' }, header: 'HI-LINK', contact: '문의 1555-2564 · hi-link.co.kr' };
const kit = (feed) => ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed });
const NEW_HEAD = /^Use this photo only as a reference/;

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { quietStart: 0, quietEnd: 0, costCapKrw: 100000 });
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`, models: s0.models });
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '하이링크' })).id;
  P.empty = await lib('하이링크 헬스장 전경.jpg', { tags: ['하이링크', '헬스장'] });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('④ 재변환 시험 칸: 광고 사진으로 새로 — 참고만·같은 종류·글자 없음·사람 없음(구도 유지 문장 없음) · 새 사진 검사 · 원본|결과 비교 사진 · 결과·시험 영상 장면은 시안 사진 후보에서 빠짐', async () => {
  const gate = await lib('하이링크 얼굴 출입 게이트.jpg', { vision: V({ caption: '얼굴 인식 출입 게이트' }), tags: ['하이링크', '게이트'] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.075', anthropicReset: true });
  const n0 = (await st()).news.length;
  const r = await ctx.owner.req('POST', '/api/marketing/retouch-trial', { action: 'image', fileId: gate, method: 'ad_new', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const run = r.body.run;
  assert.equal(run.status, 'done', JSON.stringify(run));
  const s = await st(); const prompt = s.hf.at(-1).body.prompt;
  assert.match(prompt, NEW_HEAD); assert.match(prompt, /same type of facility/); assert.match(prompt, /Show no readable text/); assert.match(prompt, /\nNo people\.\n/);
  assert.doesNotMatch(prompt, /Keep the exact camera position/, '구도 유지 문장 없음(새로 만듦)');
  // 12/03 대표 검수(빛번짐·싼 집기·고급 광고 사진) → 03:20 데스크톱 실제 결과로 4판: 없앨 물건 이름을 적지 않고 바라는 모습만(적으면 원본에 없던 정수기가 그려짐)
  assert.match(prompt, /Soft, even, diffused light/); assert.match(prompt, /only the facility's own equipment/); assert.match(prompt, /true-to-life photograph/);
  assert.match(prompt, /switched off and shows a plain dark screen/, '단말 화면 = 꺼진 화면(글자 비슷한 것이 그려지지 않게)');
  assert.doesNotMatch(prompt, /\bwater\b|dispenser|cooler|extinguisher|trash|glare|lens flare|face outline/i);
  assert.equal(s.news.length - n0, 1, '새 사진 검사 한 번');
  assert.equal(s.news.at(-1).messages[0].content.filter((x) => x.type === 'image').length, 2, '원본·새 사진 두 장을 함께 보냄');
  assert.equal(run.check.ok, true, JSON.stringify(run.check)); assert.match(run.check.why, /같은 종류 시설·글자 없음/);
  const [f] = await sql`select tags, meta, source from library_files where id = ${run.resultId}`;
  assert.ok(f.tags.includes('광고용 새 사진') && f.tags.includes('연출 컷'), JSON.stringify(f.tags));
  assert.deepEqual([f.source, f.meta.retouch.method, f.meta.retouch.staged, f.meta.retouch.runId], ['ai_ref', 'ad_new', true, run.id]);
  assert.ok(run.compareId, '원본 | 결과 비교 사진');
  const [cmp] = await sql`select title, meta, source from library_files where id = ${run.compareId}`;
  assert.match(cmp.title, /원본·광고 사진으로 새로\(현장 참고\) 비교/); assert.deepEqual([cmp.source, cmp.meta.retouchCompare.result, cmp.meta.retouchCompare.runId], ['ai', run.resultId, run.id]);
  // 검사에 걸리면(다른 종류·글자) 시험 칸은 표시만
  await ctl({ newQueue: [{ kind: false, text: true, why: '게이트가 소파로 바뀌고 글자 보임' }] });
  const r2 = await ctx.owner.req('POST', '/api/marketing/retouch-trial', { action: 'image', fileId: gate, method: 'ad_new', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r2.body.run.check.ok, false); assert.match(r2.body.run.check.why, /다른 종류의 곳·기기로 바뀜·글자·로고/);
  // 데스크톱 12/03 02:30(c1d60e88 v6 표지 = 시험 영상 장면): 시험 칸 결과 사진·시험 영상에서 뽑은 장면은 시안 사진 후보에서 뺌 · 보통 영상 장면은 그대로
  const [tv] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, meta)
    values ('default', 'marketing', '마케팅/AI 보정', '게이트 — AI 보정 영상', 'g.mp4', 'video/mp4', 10, ${ctx.ownerId}, 'ready', 'ai_ref', ${['AI 보정', 'AI 영상']}, ${sql.json({ retouch: { from: gate, kind: 'video', runId: 'x1' } })}) returning id`;
  const [nv] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags)
    values ('default', 'marketing', '마케팅/영상', '헬스장 둘러보기', 'h.mp4', 'video/mp4', 10, ${ctx.ownerId}, 'ready', 'upload', ${['하이링크']}) returning id`;
  const trialScene = await lib('게이트 영상 장면 1.jpg', { source: 'video_frame', meta: { video: { id: tv.id, at: 1 } }, folder: '마케팅/영상 장면' });
  const okScene = await lib('헬스장 영상 장면 1.jpg', { source: 'video_frame', meta: { video: { id: nv.id, at: 1 } }, folder: '마케팅/영상 장면' });
  const ids = (await ctx.owner.ok('GET', '/api/marketing/photos')).items.map((x) => x.id);
  assert.ok(!ids.includes(run.resultId) && !ids.includes(r2.body.run.resultId), '시험 칸 결과 사진은 후보에서 뺌');
  assert.ok(!ids.includes(trialScene), '시험 영상에서 뽑은 장면은 후보에서 뺌');
  assert.ok(ids.includes(okScene) && ids.includes(gate), '보통 영상 장면·원본은 그대로');
});

test('① [보정본으로 다시 만들기] 광고 사진으로 새로: 지시문 · 새 사진 검사 통과 → 그 자리에 · 연출 컷·광고용 새 사진 · 판 메모 · 원장', async () => {
  const gate = await lib('하이링크 출입 게이트 현장.jpg', { vision: V({ caption: '아파트 커뮤니티 출입 게이트' }), tags: ['하이링크', '게이트'] });
  const id = await drafted('E2E 출입 게이트 안내', { cover: gate, pages: [{ role: 'problem', title: '헬스장 예약', body: '앱에서 바로', photoId: P.empty }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.075', anthropicReset: true });
  const n0 = (await st()).news.length;
  const r = await go(id, { strength: 'new' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  assert.equal(r.body.retouch.strength, 'new');
  const s = await st();
  assert.equal(s.hf.length, 2); assert.ok(s.hf.every((h) => NEW_HEAD.test(h.body.prompt)), s.hf.map((h) => h.body.prompt.slice(0, 40)).join(' | '));
  assert.ok(s.hf.every((h) => !/Keep the exact camera position/.test(h.body.prompt)));
  assert.equal(s.news.length - n0, 2, '새로 만든 사진마다 검사');
  const it = r.body.retouch.items.find((x) => x.src === gate);
  assert.equal(it.method, 'ad_new'); assert.equal(it.check.ok, true, JSON.stringify(it));
  const [f] = await sql`select title, tags, description, meta, vision from library_files where id = ${it.resultId}`;
  assert.ok(f.tags.includes('광고용 새 사진') && f.tags.includes('연출 컷'), JSON.stringify(f.tags));
  assert.match(f.description, /실제 설치 현장·사례로 소개하지 않음/);
  assert.deepEqual([f.meta.retouch.method, f.meta.retouch.staged, f.meta.retouch.check, f.meta.newCheck.ok], ['ad_new', true, 'pass', true]);
  assert.equal(f.vision.swapped, true);
  const [cmp] = await sql`select meta from library_files where id = ${it.compareId}`;
  assert.equal(cmp.meta.retouchCompare.result, it.resultId, '원본 | 새 사진 비교');
  const c = await now(id);
  assert.equal(c.current_version, 2);
  assert.equal(c.quality.visual.photoId, it.resultId, '표지 = 새로 만든 사진');
  assert.match(c.note, /2장은 현장 사진을 참고해 광고 사진으로 새로\(같은 종류 시설·글자 없음 검사 통과\)/);
  assert.doesNotMatch(c.note, /구도 유지/, '모두 새로 만들었으면 구도 유지 문구 없음');
  const led = await sql`select note from mkt_credit_ledger where content_id = ${id} and note like '보정본 재변환%'`;
  assert.equal(led.length, 2); assert.ok(led.every((x) => /광고 사진으로 새로\(현장 참고\)/.test(x.note)), JSON.stringify(led));
});

test('① 새 사진이 검사에 걸리면(다른 종류·글자) 그 사진만 강하게 보정으로 대신 → 그 자리에 · 사유 · 둘 다 안 되면 승인함에 안 올림', async () => {
  const gate = await lib('하이링크 얼굴 인식 단말기.jpg', { vision: V({ caption: '얼굴 인식 단말기' }), tags: ['하이링크', '단말기'] });
  const id = await drafted('E2E 얼굴 인식 단말기', { cover: gate, pages: [{ role: 'problem', title: '문의', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.075', anthropicReset: true, newQueue: [{ kind: false, text: true, why: '단말기가 냉장고로 바뀌고 글자 보임' }] });
  const r = await go(id, { strength: 'new' });
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  const [a, b] = r.body.retouch.items;
  assert.deepEqual([a.method, a.fellBack, a.check.ok], ['ad_new', true, false], JSON.stringify(a));
  assert.deepEqual([b.method, b.fallback, b.src, b.status], ['premium_strong', true, gate, 'done'], JSON.stringify(b));
  const s = await st();
  assert.match(s.hf[0].body.prompt, NEW_HEAD); assert.match(s.hf[1].body.prompt, /^Re-shoot this exact place/);
  const c = await now(id);
  assert.equal(c.current_version, 2); assert.equal(c.quality.visual.photoId, b.resultId, '표지 = 강하게 보정한 사진(원본 아님)');
  assert.match(c.note, /새로 만든 사진 1장은 표지: 다른 종류의 곳·기기로 바뀜·글자·로고/); assert.match(c.note, /강하게 보정으로 대신/);
  assert.match(c.note, /광고 리뉴얼\(강\)/);
  const [f] = await sql`select meta, deleted_at from library_files where id = ${a.resultId}`;
  assert.equal(f.meta.retouch.check, 'fail'); assert.equal(f.deleted_at, null, '걸린 새 사진도 자료실에는 남음');
  assert.equal((await sql`select count(*)::int as n from mkt_credit_ledger where content_id = ${id} and note like '보정본 재변환%'`)[0].n, 2, '대신 보낸 강하게 보정도 원장에');
  // 새 사진도·대신 보낸 강하게 보정도 실패 → 수정본 없음 + 사유
  const id2 = await drafted('E2E 얼굴 인식 단말기 둘째', { cover: gate, pages: [{ role: 'problem', title: '문의', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: 'nsfw', hfEstimateUsd: '0.075', anthropicReset: true });
  const r2 = await go(id2, { strength: 'new' });
  await ctl({ hfMode: null });
  assert.equal(r2.body.retouch.status, 'failed', JSON.stringify(r2.body.retouch));
  assert.equal(r2.body.retouch.items.length, 2, '새 사진 + 대신 보낸 강하게 보정');
  assert.match(r2.body.retouch.note, /승인함에 올리지 않았습니다/); assert.match(r2.body.retouch.note, /새로 만든 사진 1장은/);
  assert.equal((await now(id2)).current_version, 1);
});

test('주의(대표): 글에 "실제 설치 현장"·"○○단지 사례" 표현이 있으면 새로 만들지 않고 강하게 보정(현장 그대로) · 사유를 판 메모에', async () => {
  const gate = await lib('하이링크 게이트 설치 모습.jpg', { vision: V({ caption: '출입 게이트' }), tags: ['하이링크', '게이트'] });
  const id = await drafted('E2E 게이트 설치 이야기', { cover: gate, body: '실제 설치 현장에서 찍은 모습입니다. 관리사무소 일이 줄었습니다.',
    pages: [{ role: 'problem', title: '문의', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.075', anthropicReset: true });
  const r = await go(id, { strength: 'new' });
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  assert.equal(r.body.retouch.strength, 'strong'); assert.match(r.body.retouch.why, /글에 '실제 설치 현장' 표현이 있어/);
  const s = await st();
  assert.match(s.hf[0].body.prompt, /^Re-shoot this exact place/); assert.ok(!s.hf.some((h) => NEW_HEAD.test(h.body.prompt)));
  assert.match((await now(id)).note, /새로 만든 사진 대신 강하게 보정\(현장 그대로\)/);
  // 장 글에 '○○단지 사례'
  const id2 = await drafted('E2E 게이트 도입', { cover: gate, pages: [{ role: 'problem', title: '위례 단지 사례', body: '도입 뒤 달라진 점' }, { role: 'cta', title: '문의', body: '' }] });
  await ctl({ hfReset: true });
  const r2 = await go(id2, { strength: 'new' });
  assert.equal(r2.body.retouch.strength, 'strong', JSON.stringify(r2.body.retouch));
});

test('③ 브랜드 키트 "시안 사진 쓰는 방식": 저장 · 기본 강도 = 키트대로 · 새로 → 면 배치는 원본 실사를 보정 대기(원본)로 → 새로 만든 사진을 그 자리에 → 다음 글은 원본 대신 그 사진 · 원본도 씀은 예전처럼', async () => {
  await sql`update mkt_contents set status = 'canceled' where tenant = 'default'`;
  // 저장·읽기 — 원본도 씀은 저장하지 않음(기본)
  await kit({ photoUse: 'retouch' });
  let b = (await ctx.owner.ok('GET', '/api/marketing/auto')).brands.find((x) => x.id === P.brand);
  assert.equal(b.feed.photoUse, 'retouch');
  assert.equal((await ctx.owner.req('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed: { photoUse: 'nope' } })).status, 400);
  // 키트 retouch + 기본(키트대로) → 강하게
  const a1 = await drafted('E2E 헬스장 전경', { cover: P.empty, pages: [{ role: 'problem', title: '문의', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.075', anthropicReset: true });
  const r1 = await go(a1);
  assert.equal(r1.body.retouch.strength, 'strong', JSON.stringify(r1.body.retouch)); assert.match((await st()).hf[0].body.prompt, /^Re-shoot this exact place/);
  // 키트 retouch: 보정이 안 된(사람 바꾸기 검사에 걸린) 원본은 시안에 그대로 두지 않고 빼서 보정 대기(원본)로
  const face = await lib('하이링크 라운지 이용 모습.jpg', { vision: FACE(), tags: ['하이링크', '라운지'] });
  const a2 = await drafted('E2E 라운지 안내', { cover: face, pages: [{ role: 'problem', title: '헬스장', body: '앱에서 바로', photoId: P.empty }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, anthropicReset: true, swapQueue: [{ same: true, broken: false, fake: false, why: '원본과 같은 얼굴' }] });
  const r2 = await go(a2);
  assert.equal(r2.body.retouch.status, 'done', JSON.stringify(r2.body.retouch));
  const c2 = await now(a2);
  assert.ok(!usedIn(c2).includes(face), `걸린 원본은 시안에서 뺌 — ${JSON.stringify(c2.quality.visual)}`);
  assert.deepEqual([c2.quality.visual.hold, c2.quality.visual.holdWhy], [face, 'raw'], JSON.stringify(c2.quality.visual));
  assert.match(c2.note, /1장은 보정이 모두 안 돼 원본을 빼고 보정 대기로 둠\(브랜드 키트: 원본 안 씀\)/); assert.doesNotMatch(c2.note, /원본 그대로/);
  // 키트 original + 기본 → 예전처럼(프리미엄 리뉴얼)
  await kit({ photoUse: 'original' });
  b = (await ctx.owner.ok('GET', '/api/marketing/auto')).brands.find((x) => x.id === P.brand);
  assert.equal(b.feed.photoUse ?? null, null, '원본도 씀 = 저장 안 함(기본)');
  const a3 = await drafted('E2E 헬스장 전경 둘째', { cover: P.empty, pages: [{ role: 'problem', title: '문의', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true });
  const r3 = await go(a3);
  assert.equal(r3.body.retouch.strength, 'normal'); assert.match((await st()).hf[0].body.prompt, /^Keep the same place and design/);
  await sql`update mkt_contents set status = 'canceled' where tenant = 'default'`;
  // 키트 new + 면 배치: 원본 실사는 보정 대기(원본)로
  await kit({ ...PANEL, photoUse: 'new' });
  await sql`update library_files set deleted_at = now() where tenant = 'default' and deleted_at is null and space = 'marketing' and source in ('upload', 'ai_retouch') and not coalesce(meta->'retouch' ? 'runId', false)`;
  const gate = await lib('하이링크 얼굴 출입 단말기.jpg', { file: 'public/ads/meta-collaboration-1080x1350.jpg', folder: '마케팅/시안 바탕', tags: ['하이링크', '글자없음', '얼굴', '출입'],
    vision: V({ caption: '아파트 출입구의 얼굴 인식 출입 단말기' }) });
  const id = await panelContent('카드 대신 얼굴 출입');
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const d = await now(id);
  assert.ok(!usedIn(d).includes(gate), `원본은 안 씀 — ${JSON.stringify({ v: d.quality.visual, p: d.quality.pages })}`);
  assert.ok(holdsIn(d).some((x) => x.id === gate && x.why === 'raw'), `보정 대기(원본) — ${JSON.stringify(holdsIn(d))} · ${d.note}`);
  assert.match(d.note, /원본을? 안 씀/);
  const det = await ctx.owner.ok('GET', `/api/marketing/contents/${id}`);
  assert.match(JSON.stringify(det.photoRecord), /브랜드 키트가 원본을 안 씀/);
  // [보정본으로 다시 만들기](기본 = 키트대로 → 새로) → 검사 통과한 새 사진을 그 자리에
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.075', anthropicReset: true });
  const r = await go(id);
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  assert.equal(r.body.retouch.strength, 'new');
  const it = r.body.retouch.items.find((x) => x.src === gate);
  assert.ok(it && /\(원본\)$/.test(it.where), JSON.stringify(r.body.retouch.items));
  assert.deepEqual([it.method, it.hold], ['ad_new', true]);
  const e = await now(id);
  assert.ok(usedIn(e).includes(it.resultId), `새로 만든 사진을 그 자리에 — ${JSON.stringify(e.quality.pages)}`);
  assert.ok(!holdsIn(e).some((x) => x.id === gate), '보정 대기 표시 지움');
  assert.match(e.note, /원본 대신 보정한 사본 1장을 비워 둔 자리에 넣음/);
  // 다음 글: 검사 통과한 새 사진이 있는 원본은 사진 후보에서 빠지고(키트 new) 새 사진을 씀
  await sql`update mkt_contents set status = 'canceled' where tenant = 'default'`;
  await sql`update library_files set vision = vision - 'sharp' - 'sharpMed' where id = ${it.resultId}`; // 가짜 Higgsfield 결과는 민무늬라 '흔들림'으로 빠짐 — 선명도 값만 지움
  const id2 = await panelContent('카드 대신 얼굴 출입 둘째');
  await ctx.owner.ok('POST', `/api/marketing/contents/${id2}/visual`, {});
  const g = await now(id2);
  assert.ok(!usedIn(g).includes(gate) && !holdsIn(g).some((x) => x.id === gate), `원본은 후보에서 빠짐 — ${JSON.stringify(holdsIn(g))}`);
  assert.ok(usedIn(g).includes(it.resultId), `새로 만든 사진 사용 — ${g.note}`);
  // 원본도 씀으로 돌리면 예전처럼(보정 대기(원본) 없음)
  await kit({ ...PANEL, photoUse: 'original' });
  await sql`update mkt_contents set status = 'canceled' where tenant = 'default'`;
  const id3 = await panelContent('카드 대신 얼굴 출입 셋째');
  await ctx.owner.ok('POST', `/api/marketing/contents/${id3}/visual`, {});
  assert.ok(!holdsIn(await now(id3)).some((x) => x.why === 'raw'), '원본도 씀 = 보정 대기(원본) 없음');
});

test('주의(대표): 키트가 새로·보정이면 원고 지시문에 "실제 설치 현장·○○단지 사례로 소개하지 않음"', async () => {
  await kit({ photoUse: 'new' });
  const rule = await ctx.owner.ok('POST', '/api/marketing/auto/rules', { brandId: P.brand, channel: 'instagram', kind: 'feed', weekdays: [0, 1, 2, 3, 4, 5, 6], postTime: '23:00', topicHint: '얼굴 출입' });
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where rule_id = ${rule.id}`;
  const [c] = await sql`select id from mkt_contents where rule_id = ${rule.id} order by scheduled_at limit 1`;
  const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
  await ctl({ anthropicReset: true, anthropicQueue: Array.from({ length: 4 }, () => say({ title: '카드 대신 얼굴 출입', body: '카드를 꺼낼 필요 없이 얼굴로 출입합니다. 관리사무소 문의 1555-2564.', brief: '게이트 실사', why: '이번 주 주제', hooks: [], keyword: '' })) });
  await ctx.owner.ok('POST', `/api/marketing/auto/contents/${c.id}`, { action: 'regen' });
  const sys = (await st()).anthropic.map((x) => JSON.stringify(x.body.system)).find((x) => x.includes('회사 마케팅 담당 AI 비서'));
  assert.ok(sys?.includes('실제 설치 현장'), '새로 만든 사진을 현장 사례로 소개하지 않는 규칙');
  await kit({ photoUse: 'original' });
});

test('12/03 대표 검수: 강하게 보정 지시문에 빛번짐·싼 집기 · 보정 뒤 광고 품질 검사(빛번짐 남음 → 안 넣음) · 사진 보정 결과 목록(최근 순·검사·들어간 글)', async () => {
  const lobby = await lib('하이링크 로비 정수기.jpg', { vision: V({ caption: '로비와 정수기' }), tags: ['하이링크', '로비'] });
  const id = await drafted('E2E 로비 안내', { cover: lobby, pages: [{ role: 'problem', title: '문의', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.075', anthropicReset: true, lookQueue: [{ glare: true, cheap: true, why: '천장등 번짐 · 플라스틱 정수기 그대로' }] });
  const l0 = (await st()).looks.length;
  const r = await go(id, { strength: 'strong' });
  const h = (await st()).hf[0].body.prompt;
  assert.match(h, /^Re-shoot this exact place/); assert.match(h, /Soft, even, diffused light/); assert.match(h, /only the facility's own equipment/); assert.match(h, /high-end interior advertising photograph/);
  assert.doesNotMatch(h, /\bwater\b|dispenser|cooler|extinguisher|polished floors|glare/i, '4판: 없앨 물건 이름·번들거리는 바닥 없음');
  assert.equal((await st()).looks.length - l0, 1, '광고 품질 검사 한 번');
  assert.equal(r.body.retouch.status, 'failed', JSON.stringify(r.body.retouch));
  assert.match(r.body.retouch.note, /1장은 광고 품질 검사에서 걸려 넣지 않음/); assert.match(r.body.retouch.note, /빛번짐 남음·싸 보이는 집기 남음/);
  assert.equal((await now(id)).current_version, 1, '걸리면 승인함에 안 올림');
  const bad = r.body.retouch.items[0];
  const [f] = await sql`select meta from library_files where id = ${bad.resultId}`;
  assert.deepEqual([f.meta.retouch.check, f.meta.retouch.pv, f.meta.lookCheck.glare], ['fail', 4, true]);
  // 다시(검사 통과) → 새 판
  await ctl({ hfReset: true });
  const r2 = await go(id, { strength: 'strong' });
  assert.equal(r2.body.retouch.status, 'done', JSON.stringify(r2.body.retouch));
  assert.equal(r2.body.retouch.items[0].check.ok, true);
  // 사진 보정 결과 목록 — 우리 회사 관리자만 · 최근 순 · 검사 결과 · 들어간 글
  assert.equal((await ctx.staffA.client.req('GET', '/api/marketing/retouch-results')).status, 404, '관리자가 아니면 숨김');
  const v = await ctx.owner.ok('GET', '/api/marketing/retouch-results');
  assert.ok(v.items.length >= 3, `${v.items.length}`);
  const [top, next] = v.items;
  assert.deepEqual([top.resultId, top.srcTitle, top.method, top.check.ok, top.content.id], [r2.body.retouch.items[0].resultId, '하이링크 로비 정수기.jpg', '광고 리뉴얼(강)', true, id]);
  assert.deepEqual([next.resultId, next.check.ok], [bad.resultId, false]); assert.match(next.check.why, /빛번짐 남음/);
  const trial = v.items.find((x) => x.trial);
  assert.ok(trial && trial.method === '광고 사진으로 새로(현장 참고)' && trial.staged && trial.check, JSON.stringify(trial));
  // 12/03 03:20 데스크톱: 걸린 보정본은 사진 목록(시안·블로그·원고 후보)에서 빠지고 통과한 보정본은 그대로
  const ids = (await ctx.owner.ok('GET', '/api/marketing/photos')).items.map((x) => x.id);
  assert.ok(!ids.includes(bad.resultId), '걸린 보정본은 사진 목록에서 뺌'); assert.ok(ids.includes(r2.body.retouch.items[0].resultId), '통과한 보정본은 그대로');
});

test('12/03 03:20 데스크톱: [보정 확인] — 다른 곳이 결과를 받는 중이면 지금 상태만(두 번 받거나 강하게 보정을 두 번 보내지 않음) · 끝나면 맡아 둔 표시 지움', async () => {
  const hall = await lib('하이링크 커뮤니티 홀.jpg', { vision: V({ caption: '커뮤니티 홀' }), tags: ['하이링크', '홀'] });
  const id = await drafted('E2E 홀 안내', { cover: hall, pages: [{ role: 'problem', title: '문의', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 100, hfMode: null, hfEstimateUsd: '0.075', anthropicReset: true });
  const r = await act(id, { action: 'start', strength: 'new' });
  assert.equal(r.body.retouch.status, 'running', JSON.stringify(r.body.retouch));
  const busy = async () => (await sql`select quality->'retouch' ? 'busyUntil' as b from mkt_contents where id = ${id}`)[0].b;
  assert.equal(await busy(), false, '접수 뒤 맡아 둔 표시 지움');
  await ctl({ hfFinishAll: true });
  await sql`update mkt_contents set quality = jsonb_set(quality, '{retouch,busyUntil}', to_jsonb((now() + interval '60 seconds')::text)) where id = ${id}`;
  const n0 = (await st()).news.length;
  const r1 = await act(id, { action: 'check' });
  assert.deepEqual([r1.body.retouch.status, r1.body.retouch.items.map((x) => x.status)], ['running', ['generating']], '다른 곳이 받는 중 → 지금 상태만');
  assert.equal((await st()).news.length, n0, '검사도 안 함');
  await sql`update mkt_contents set quality = quality #- '{retouch,busyUntil}' where id = ${id}`;
  const r2 = await act(id, { action: 'check' });
  assert.equal(r2.body.retouch.status, 'done', JSON.stringify(r2.body.retouch));
  assert.equal((await st()).news.length - n0, 1, '새 사진 검사 한 번');
  assert.equal(await busy(), false, '끝나면 맡아 둔 표시 지움');
});
