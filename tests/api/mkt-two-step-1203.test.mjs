// 12/03 17:30 데스크톱(대표 "리뉴얼 수준이 약간 현장 보존율이 높은데 다른 시도는 안 해보나요") — 가짜 Higgsfield·가짜 AI 로만, 실제 생성·과금 없음
//  + 12/03 18:40 #172(대표 "다짐이라고 벽에다가 갑자기… 저런건 하지 맙시다"): 지시문에 브랜드 이름 없음 · 원본에 없던 글자·현수막 = 검사 걸림 · 원본보다 흐림 = 검사 걸림
//  (가) [보정본으로 다시 만들기]에서 모델을 고름 · 브랜드 키트 '보정 모델'·'2단계' 저장 → '키트대로'가 그 모델·2단계로
//  (나) 2단계: ① 지울 것(제조사 상표 글자·바닥 소화기·신발장·안내문 등)을 Qwen 으로 먼저 지우고 → ② 그 결과에 광고 리뉴얼(강)(고른 모델) ·
//       검사에서 남은 글자·물건은 그것만 한 번 더(1회) · 두 단계 합계로 한도 확인 · ① 중간 결과는 시안 사진 후보에서 뺌
//  (다) 소화기를 지우면 '연출 컷'으로 기록(막지 않음)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const QWEN = 'alibaba/qwen-image-3/edit'; const GROK = 'xai/grok-imagine-image-2.0';
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const st = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '헬스장', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', pose: 'none', facing: 'none', light: 'bright', ...o });
let nth = 0;
async function lib(name, { vision = V({}), tags = ['하이링크'], folder = '마케팅/사진', source = 'upload', texture = false } = {}) {
  nth++;
  const data = texture ? await textured() : await sharp({ create: { width: 900, height: 1200, channels: 3, background: { r: 40 + (nth * 31) % 160, g: 95, b: 120 } } })
    .composite([{ input: { create: { width: 900, height: 500, channels: 3, background: { r: 215, g: 205, b: 185 } } }, left: 0, top: 0 }]).jpeg({ quality: 92 }).toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision, tags)
    values ('default', 'marketing', ${folder}, ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', ${source}, ${vision ? sql.json(vision) : null}, ${tags}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
/** 윤곽이 많은 사진(바둑판 + 잔무늬) — 선명도 비교용. 가짜 결과(부드러운 색 띠)는 윤곽이 거의 없어 '원본보다 흐림' */
async function textured() {
  const W = 1200, H = 900; const raw = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; const v = ((x >> 4) + (y >> 4)) % 2 ? 200 : 60; raw[i] = raw[i + 1] = raw[i + 2] = Math.max(0, Math.min(255, v + Math.sin(x * 0.7) * Math.cos(y * 0.9) * 30)); }
  return sharp(raw, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}
async function drafted(title, { cover, pages }) {
  const drawn = await lib(`${title} 시안.jpg`, { folder: '마케팅/자동 시안', source: 'ai', vision: null, tags: ['자동 시안'] });
  const extra = [await lib('장 그림.jpg', { folder: '마케팅/자동 시안', source: 'ai', vision: null, tags: ['자동 시안'] }), await lib('장 그림.jpg', { folder: '마케팅/자동 시안', source: 'ai', vision: null, tags: ['자동 시안'] })];
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${P.brand},
      ${sql.json({ passed: true, issues: [], visual: { by: 'server', fileId: drawn, photoId: cover, rv: 3 }, pages })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${`${title}\n입주민 커뮤니티 시설을 한 번에 예약하세요.`}, ${[drawn, ...extra]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
const trial = (b) => ctx.owner.req('POST', '/api/marketing/retouch-trial', b);
const view = () => ctx.owner.ok('GET', '/api/marketing/retouch-trial');
const go = (id, more = {}) => ctx.owner.req('POST', `/api/marketing/contents/${id}/retouch`, { action: 'start', ...more });
const check = (id) => ctx.owner.req('POST', `/api/marketing/contents/${id}/retouch`, { action: 'check' });
const kit = (feed) => ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed });
const milli = (x) => Math.round(x * 1000);
const EXT = { en: 'the red fire extinguisher on the floor at the right', ko: '오른쪽 바닥 소화기' };
const RACK = { en: 'the movable shoe rack by the door', ko: '문 옆 신발장' };

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { quietStart: 0, quietEnd: 0 });
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`, models: s0.models });
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '하이링크' })).id;
  P.photo = await lib('하이링크 커뮤니티 헬스장 전경.jpg', { tags: ['하이링크', '헬스장'] });
  P.lobby = await lib('하이링크 로비 전경.jpg', { vision: V({ caption: '로비' }), tags: ['하이링크', '로비'] });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('(나)(다) 시험 칸 2단계: ① Qwen 지우기(소화기·신발장·상표 글자) → 중간 결과 저장 → ② 고른 모델(Grok)로 광고 리뉴얼(강) · 남은 물건은 ① 모델로 한 번 더 · 소화기 = 연출 컷', async () => {
  await ctl({ hfReset: true, hfPolls: 0, hfMode: null, hfEstimateUsd: '0.05', anthropicReset: true,
    clutterQueue: [{ items: [EXT, RACK], brand: true, closeup: false }],
    lookQueue: [{ glare: false, cheap: true, logo: false, broken: false, fake: false, texts: [], items: [{ en: 'the fire extinguisher by the left wall', ko: '왼쪽 벽 소화기' }], why: '소화기 남음' }] });
  const v0 = (await view()).spentUsd;
  const r = await trial({ action: 'image', fileId: P.photo, method: 'clean_strong', model: GROK });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.methods.some((m) => m.key === 'clean_strong' && /2단계/.test(m.label)), '방식 목록에 2단계');
  const first = r.body.run;
  assert.deepEqual([first.step, first.model, first.nextModel, first.status], ['erase', QWEN, GROK, 'done'], JSON.stringify(first));
  assert.deepEqual(first.remove, ['오른쪽 바닥 소화기', '문 옆 신발장']); assert.equal(first.brands, true);
  assert.match(first.stagedWhy ?? '', /소화기/); assert.ok(first.next?.runId, JSON.stringify(first.next));
  assert.equal(first.check ?? null, null, '① 중간 결과는 검사하지 않음(②에서)'); assert.equal(first.compareId ?? null, null);
  let s = await st();
  assert.match(s.clutters[0].system, /옮길 수 있는 신발장·신발 선반/, '지울 것 목록에 신발장');
  assert.equal(s.hf.length, 2, '① 제출 + ② 제출');
  const [a, b] = s.hf;
  assert.equal(a.path, QWEN);
  assert.match(a.body.prompt, /^Edit this real photograph minimally\. Remove only the following, nothing else: \(1\) the red fire extinguisher on the floor at the right; \(2\) the movable shoe rack by the door\. /);
  assert.match(a.body.prompt, /Also erase every manufacturer brand name/);
  for (const h of [a, b]) { assert.doesNotMatch(h.body.prompt, /하이링크|Keep these own brand marks/, '#172 지시문에 브랜드 이름 없음(우리 것 포함)'); assert.match(h.body.prompt, /banners, posters, flags, signboards or wall graphics that are not in the original photo — not even a brand name/); }
  assert.equal(b.path, GROK); assert.equal(b.body.quality, 'medium', 'Grok 몸체');
  assert.match(b.body.prompt, /^Re-shoot this exact place as a premium advertising photograph/);
  assert.match(b.body.prompt, /stay empty: do not add any new objects, devices, signs or lettering there\./, '지운 자리를 다시 채우지 않음');
  assert.notEqual(b.body.image_urls[0], a.body.image_urls[0], '② 입력 = ① 결과(새로 올린 사진)');
  // ① 중간 결과 — 자료실 '중간 단계', 시안 사진 후보에서 뺌
  const [mid] = await sql`select tags, meta, description from library_files where id = ${first.resultId}`;
  assert.ok(mid.tags.includes('중간 단계') && mid.tags.includes('연출 컷'), JSON.stringify(mid.tags));
  assert.equal(mid.meta.retouch.step, 'erase'); assert.match(mid.description, /2단계 중 ① 지우기/);
  let v = await view();
  assert.equal(milli(v.spentUsd - v0), 100, '① + ② 금액');
  let rn = v.runs.find((x) => x.id === first.next.runId);
  assert.deepEqual([rn.step, rn.chainOf, rn.model, rn.method, rn.status], ['renew', first.id, GROK, 'clean_strong', 'generating']);
  for (let k = 0; k < 5 && rn.status === 'generating'; k++) rn = (await trial({ action: 'check', runId: rn.id })).body.run;
  assert.equal(rn.status, 'done', JSON.stringify(rn));
  assert.equal(rn.check?.ok, false); assert.ok(rn.retry?.runId, '남은 물건 → 한 번 더');
  assert.ok(rn.compareId, '② 결과는 원본 | 결과 비교 사진');
  s = await st();
  assert.equal(s.hf.length, 3); assert.equal(s.hf[2].path, QWEN, '다시 지우기는 ① 모델로');
  assert.match(s.hf[2].body.prompt, /Remove only the following, nothing else: \(1\) the fire extinguisher by the left wall\. /);
  assert.doesNotMatch(s.hf[2].body.prompt, /remaining lettering/, '물건은 글자 표시 없이');
  assert.match(s.looks.at(-1).system, /items: 둘째 사진에 아직 남은/);
  const [out] = await sql`select tags, meta, description from library_files where id = ${rn.resultId}`;
  assert.ok(out.tags.includes('연출 컷') && !out.tags.includes('중간 단계'), JSON.stringify(out.tags));
  assert.deepEqual([out.meta.retouch.method, out.meta.retouch.step, out.meta.retouch.chainOf, out.meta.retouch.staged], ['clean_strong', 'renew', first.id, true]);
  assert.match(out.description, /연출 컷\(소화기를 지운 연출 컷/); assert.match(out.description, /2단계 ② — ① 지운 결과에서/);
  v = await view();
  let rt = v.runs.find((x) => x.id === rn.retry.runId);
  assert.deepEqual([rt.retryOf, rt.method, rt.step, rt.model, rt.remove], [rn.id, 'clean_strong', 'renew', QWEN, ['왼쪽 벽 소화기']]);
  for (let k = 0; k < 5 && rt.status === 'generating'; k++) rt = (await trial({ action: 'check', runId: rt.id })).body.run;
  assert.equal(rt.status, 'done', JSON.stringify(rt)); assert.equal(rt.retry ?? null, null, '다시 지우기는 1회');
  assert.equal(milli((await view()).spentUsd - v0), 150);
});

test('(나) 시험 칸 2단계: 지울 것이 없으면 ②(고른 모델 광고 리뉴얼(강))만 · 두 단계 합계가 한도를 넘으면 아무것도 보내지 않음', async () => {
  await ctl({ hfReset: true, hfPolls: 0, hfMode: null, hfEstimateUsd: '0.05', anthropicReset: true, clutterQueue: [{ items: [], brand: false, closeup: false }] });
  const r = await trial({ action: 'image', fileId: P.lobby, method: 'clean_strong', model: GROK });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.run.step, r.body.run.model, r.body.run.remove, r.body.run.next ?? null], ['renew', GROK, [], null]);
  const s = await st();
  assert.equal(s.hf.length, 1); assert.equal(s.hf[0].path, GROK); assert.match(s.hf[0].body.prompt, /^Re-shoot this exact place/);
  // 한도: 지금 쓴 금액 + ① + ② 가 $5 를 넘으면 시작하지 않음
  const left = (await view()).leftUsd;
  await ctl({ hfReset: true, hfEstimateUsd: String(Math.round((left / 2 + 0.01) * 1000) / 1000), anthropicReset: true, clutterQueue: [{ items: [RACK], brand: false }] });
  const no = await trial({ action: 'image', fileId: P.lobby, method: 'clean_strong', model: GROK });
  assert.equal(no.status, 400); assert.match(no.body.error.message, /2단계 합계: ① \$[\d.]+ \+ ② \$[\d.]+/);
  assert.equal((await st()).hf.length, 0, '한도를 넘으면 ①도 안 보냄');
});

test('(가)(나)(다) 콘텐츠 보정: 키트 보정 모델·2단계 저장 → 키트대로 = ① Qwen 지우기 → ② Grok 광고 리뉴얼(강) → 남은 물건 한 번 더 → 새 판 · 원장 3줄 · 연출 컷', async () => {
  await ctx.owner.ok('PUT', '/api/marketing/auto', { costCapKrw: 100000 });
  await kit({ photoUse: 'retouch', retouchModel: GROK, retouchTwoStep: true });
  const b = (await ctx.owner.ok('GET', '/api/marketing/auto')).brands.find((x) => x.id === P.brand);
  assert.deepEqual([b.feed.retouchModel, b.feed.retouchTwoStep], [GROK, true]);
  assert.equal((await ctx.owner.req('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed: { retouchModel: 'nope/model' } })).status, 400);
  const id = await drafted('E2E 헬스장 둘러보기', { cover: P.photo, pages: [{ role: 'problem', title: '로비', body: '앱에서 바로', photoId: P.lobby }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 0, hfMode: null, hfEstimateUsd: '0.06', anthropicReset: true,
    clutterQueue: [{ items: [EXT], brand: true, closeup: false }, { items: [], brand: false, closeup: false }],
    lookQueue: [{ glare: false, cheap: true, logo: false, broken: false, fake: false, texts: [], items: [RACK], why: '신발장 남음' }] });
  const r = await go(id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let rt = r.body.retouch;
  assert.deepEqual([rt.strength, rt.model], ['clean_strong', GROK], '키트대로 = 2단계·Grok');
  const ledger = () => sql`select note from mkt_credit_ledger where content_id = ${id} order by created_at, note`;
  for (let k = 0; k < 8 && rt.status === 'running'; k++) rt = (await check(id)).body.retouch;
  assert.equal(rt.status, 'done', JSON.stringify(rt));
  const s = await st();
  const paths = s.hf.map((h) => h.path);
  assert.deepEqual(paths.filter((p) => p === QWEN).length, 2, '① 지우기(표지) + 남은 물건 다시 지우기');
  assert.deepEqual(paths.filter((p) => p === GROK).length, 2, '② 표지 + 로비(지울 것 없어 ②만)');
  assert.ok(s.hf.filter((h) => h.path === GROK).every((h) => h.body.quality === 'medium' && /stay empty/.test(h.body.prompt)));
  const cover = rt.items.find((x) => x.src === P.photo); const lobby = rt.items.find((x) => x.src === P.lobby);
  assert.deepEqual([cover.method, cover.nextModel, cover.status, lobby.method, lobby.status], ['clean_strong', GROK, 'done', 'clean_strong', 'done'], JSON.stringify(rt.items));
  assert.match(cover.stagedWhy, /소화기/); assert.equal(lobby.stagedWhy ?? null, null, '지울 것 없던 로비는 연출 컷 아님');
  const again1 = rt.items.filter((x) => x.retried); // 검사 답(남은 신발장)은 먼저 끝난 장이 받음 — 어느 장이든 그 장만 한 번 더
  assert.equal(again1.length, 1, JSON.stringify(rt.items)); assert.equal(again1[0].step, 'retry');
  assert.ok(again1[0].firstId && again1[0].firstId !== again1[0].resultId, '다시 지우기 전 결과는 따로 남음');
  const notes = (await ledger()).map((x) => x.note).join(' / ');
  assert.match(notes, /2단계 ① 지우기/); assert.match(notes, /2단계 ② 광고 리뉴얼\(강\)/); assert.match(notes, /2단계 남은 글자·물건 다시 지우기/);
  assert.equal((await ledger()).filter((x) => /보정본 재변환/.test(x.note)).length, 4, `보정 원장 = ① 표지 + ② 로비 + ② 표지 + 다시 지우기(시안 다시 그리기는 0원 줄): ${notes}`);
  const [out] = await sql`select tags, description, meta from library_files where id = ${cover.resultId}`;
  assert.ok(out.tags.includes('연출 컷'));
  assert.deepEqual([out.meta.retouch.method, out.meta.retouch.model, out.meta.retouch.staged], ['clean_strong', GROK, true]);
  assert.match(out.description, /① Qwen Image 3 Edit 지우기 · ② Grok Image 2\.0/);
  const [out2] = await sql`select description, meta from library_files where id = ${again1[0].resultId}`;
  assert.equal(out2.meta.retouch.retried, true); assert.match(out2.description, /남은 글자·물건 다시 지움/);
  const [c] = await sql`select current_version from mkt_contents where id = ${id}`;
  assert.equal(c.current_version, 2, '새 판');
  assert.match(rt.note, /1장은 소화기를 지운 연출 컷\(기록\)/); assert.match(rt.note, /1장은 검사에서 남은 글자·물건을 한 번 더 지움/);
  // 손으로 고른 모델이 키트보다 먼저 · 같은 방식·같은 모델 보정본이 있으면 다시 안 함, 모델이 다르면 원본에서 다시
  await sql`update mkt_contents set quality = quality - 'retouch' where id = ${id}`;
  await ctl({ hfReset: true, anthropicReset: true });
  const again = await go(id, { strength: 'clean_strong', model: QWEN });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.retouch.model, QWEN);
  assert.ok((await st()).hf.every((h) => h.path === QWEN), '고른 모델(Qwen)로만');
});

test('#172 결과 검사: 원본에 없던 글자·현수막이 생기면(우리 브랜드라도) 걸림 · 원본보다 흐리면 걸림(0원 선명도 비교) · 지시문에 브랜드 이름 없음', async () => {
  // ① 새로 생긴 현수막 — 검사가 added 로 답함 → 걸림, 남은 글자로 넣은 현수막은 다시 지울 거리
  await ctl({ hfReset: true, hfPolls: 0, hfMode: null, hfEstimateUsd: '0.05', anthropicReset: true,
    lookQueue: [{ glare: false, cheap: false, logo: false, added: true, blur: false, broken: false, fake: false, texts: [{ en: 'the new vertical brand banner on the pillar', ko: '기둥 새 현수막' }], items: [], why: '원본에 없던 세로 현수막' }] });
  const r = await trial({ action: 'image', fileId: P.lobby, method: 'premium_strong', model: GROK });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let run = r.body.run;
  for (let k = 0; k < 5 && run.status === 'generating'; k++) run = (await trial({ action: 'check', runId: run.id })).body.run;
  assert.equal(run.check?.ok, false, JSON.stringify(run.check)); assert.match(run.check.why, /원본에 없던 글자·현수막 생김/);
  let s = await st();
  assert.doesNotMatch(s.hf[0].body.prompt, /하이링크/, '지시문에 우리 브랜드 이름도 없음');
  const look = s.looks.at(-1).system;
  assert.match(look, /added: 원본에 없던 글자·로고·현수막/); assert.match(look, /'하이링크' 이름이라도 원본에 없던 것이면 true/, '허용 목록은 검사에서만');
  assert.match(look, /blur: 둘째 사진이 원본보다 눈에 띄게 흐리거나 뿌옇다면/);
  // ② 원본보다 흐림 — 윤곽이 많은 원본 · 가짜 결과는 부드러운 색 띠 → 검사 답이 괜찮아도 선명도 비교로 걸림
  const tex = await lib('하이링크 헬스장 기구 전경.jpg', { texture: true });
  await ctl({ hfReset: true, hfPolls: 0, anthropicReset: true, hfSoftOut: true }); // 가짜 결과 = 무늬 없는 부드러운 띠
  const r2 = await trial({ action: 'image', fileId: tex, method: 'premium_strong', model: GROK });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  run = r2.body.run;
  for (let k = 0; k < 5 && run.status === 'generating'; k++) run = (await trial({ action: 'check', runId: run.id })).body.run;
  assert.equal(run.check?.ok, false, JSON.stringify(run.check)); assert.match(run.check.why, /원본보다 흐림/); assert.match(run.check.why, /선명도 원본의 \d+%/);
  const [f] = await sql`select meta from library_files where id = ${run.resultId}`;
  assert.ok(f.meta.trialCheck?.blur === true && f.meta.trialCheck.sharp < 0.5, JSON.stringify(f.meta.trialCheck));
  // ③ 밋밋한 원본은 선명도를 재지 않음(오탐 막기)
  await ctl({ hfReset: true, hfPolls: 0, anthropicReset: true });
  const r3 = await trial({ action: 'image', fileId: P.lobby, method: 'premium_strong', model: GROK });
  run = r3.body.run;
  for (let k = 0; k < 5 && run.status === 'generating'; k++) run = (await trial({ action: 'check', runId: run.id })).body.run;
  assert.equal(run.check?.ok, true, JSON.stringify(run.check)); assert.doesNotMatch(run.check.why, /선명도/);
});
