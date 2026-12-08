// #260(데스크톱 12/09 — 대표 '블로그 본문 사진과 피드 빈장을 레퍼런스를 넣어 새로 · 지금 사진들은 실사랑 거리가 너무 멉니다'):
// ① [모델 비교 3장]: 같은 칸·같은 장면·같은 참고 사진으로 모델마다 1장(글로 새로 그리는 모델 + 실사 편집 모델 2개) — 시안에는 안 붙이고 자료실 «마케팅/AI 생성 비교»에 '쓰지않음' · 원장 줄
// ② 브랜드 키트 '빈 칸 생성 모델'(실사 편집 모델): 그 브랜드 실제 시설 사진을 참고 이미지로 넣어 글 장면을 새로(장소 종류 줄) · 장당 크레딧 = 예상 달러 × 환율 ÷ 1크레딧 최고 단가
// ③ [사진 전부 새로 만들기]: 빈 칸 생성 표시가 없는 예전 AI 사진(예전 생성·AI 보정·제작의뢰실)까지 시안에서 빼고 '쓰지않음' → 1장 먼저 새로
// ④ 화면 브랜드(워크인) 블로그: AI 사진을 빼고 빈 본문 자리를 소제목 단락과 낱말이 맞는 화면 캡처로(생성 없음 · 아무 캡처나 안 넣음)
// 가짜 생성 서버(tests/fake-google.mjs /hf)·가짜 사진 검사로만 시험 — 실제 생성·과금 없음. 실제 결과 품질·비교는 운영(데스크톱)에서
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const QWEN = 'alibaba/qwen-image-3/edit'; const IDEO = 'ideogram/v4.0'; const SEED = 'bytedance/seedream/v5.0/pro/edit'; const KLING = 'kling-image/v4.0/edit';
const UP = path.join(tmpdir(), 'workos-test', 'uploads');
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const st = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', pose: 'none', facing: 'none', light: 'bright', ...o });
const img = (w = 1200, h = 1500, c = { r: 200, g: 200, b: 200 }) => sharp({ create: { width: w, height: h, channels: 3, background: c } })
  .composite([{ input: { create: { width: w, height: Math.round(h / 2), channels: 3, background: { r: 80, g: 80, b: 80 } } }, left: 0, top: 0 }]).jpeg({ quality: 95 }).toBuffer();
async function lib(name, data, { folder = '마케팅/사진', vision = null, source = 'upload', tags = [], meta = {} } = {}) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision, meta)
    values ('default', 'marketing', ${folder}, ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', ${source}, ${tags}, ${vision ? sql.json(vision) : null}, ${sql.json(meta)}) returning id::text`;
  const key = `lib/default/${f.id}/${name.replace(/[^\p{L}\p{N}._-]+/gu, '_')}`;
  await mkdir(path.dirname(path.join(UP, key)), { recursive: true });
  await writeFile(path.join(UP, key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const day = (n) => new Date(Date.now() + n * 864e5);
const cur = async (id) => (await sql`select c.status, c.current_version, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
async function blogRow(brand, title, body, quality, media) {
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by, auto, is_test, cross_channels, mode, quality)
    values ('default', ${brand}, ${title}, 'blog', 'blog', ${day(9)}, 'pending', 1, ${ctx.ownerId}, true, false, ${[]}, 'content', ${sql.json(quality)}) returning id::text`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${body}, ${media}, '시험', ${ctx.ownerId})`;
  return c.id;
}
const act = (id, body = {}) => ctx.owner.ok('POST', `/api/marketing/contents/${id}/fill`, body);
async function settle(id, done = (f) => f.status !== 'generating') { let f; for (let i = 0; i < 10; i++) { f = await act(id, { action: 'check' }); if (done(f)) return f; } return f; }
const tagsOf = async (ids) => Object.fromEntries((await sql`select id::text, tags from library_files where id = any(${ids}::uuid[])`).map((r) => [r.id, r.tags]));
const GYM = ['맨브랜드 근력 운동 안내를 모았습니다.', '■ 근력 기구 이용', '헬스장 근력 기구를 새로 들였습니다.', '■ 운동 공간', '기구 사이가 넓어졌습니다.', '■ 상담 안내', '궁금한 점은 전화로 물어보세요.'].join('\n');

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', quietStart: 0, quietEnd: 0, leadDays: 3, autoHold: false, weeklyCredits: 500 });
  P.bare = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '맨브랜드' })).id;
  P.work = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '워크시험' })).id;
  for (const b of [P.bare, P.work]) await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${b}`, { intro: b === P.bare ? '동네 운동 공간' : '업무 관리 앱', products: '1개월 이용권', facts: { phone: '032-111-2222' } });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.work}`, { video: { photoSource: 'screen' } });
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`,
    models: [...s0.models.map((m) => ({ ...m, ref: null })), { id: QWEN, kind: 'image', name: 'Qwen 이미지 편집', credits: 6.5, enabled: true, ref: 'image_urls[]' }] });
  assert.equal((await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true })).enabled, true);
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('#260 ③② 블로그 [사진 전부 새로 만들기]: 예전 AI 사진(생성·보정·제작의뢰실)까지 빼고 쓰지않음 → 브랜드 키트 실사 편집 모델로 실제 시설 사진 참고 새 장면 1장 먼저', async () => {
  const cover = await lib('맨브랜드 블로그 표지.jpg', await img(), { source: 'ai' });
  const old1 = await lib('맨브랜드 11월 생성 사진.jpg', await img(), { source: 'ai_ref', folder: '마케팅/AI 생성(실사 참고)', tags: ['AI 생성', '맨브랜드'], meta: { gen: { kind: 'regen' } } });
  const old2 = await lib('맨브랜드 보정 사진.jpg', await img(), { source: 'ai_retouch', tags: ['AI 보정', '맨브랜드'] });
  const old3 = await lib('맨브랜드 의뢰 사진.jpg', await img(), { tags: ['제작의뢰실', '맨브랜드'] });
  const real = await lib('맨브랜드 운동 공간.jpg', await img(), { vision: V({ caption: '기구 사이가 넓은 운동 공간', tags: ['운동'] }) });
  const gym = await lib('맨브랜드 헬스장 근력 기구.jpg', await img(1600, 1200), { vision: V({ caption: '근력 기구가 놓인 헬스장', tags: ['헬스장', '근력'] }) });
  const id = await blogRow(P.bare, '맨브랜드 근력 운동 안내', GYM, { passed: true, issues: [], visual: { by: 'server', fileId: cover, photoId: real, at: new Date().toISOString(), bodyIds: [old1, old2, old3] } }, [cover, old1, old2, old3]);
  const d0 = (await ctx.owner.ok('GET', `/api/marketing/contents/${id}`)).fill;
  assert.deepEqual([d0.canRedo, d0.ai, d0.canRenew, d0.screen], [false, 3, true, false], `예전엔 뺄 단추가 없던 시안 — ${JSON.stringify(d0)}`);
  assert.equal((await ctx.staffA.client.req('POST', `/api/marketing/contents/${id}/fill`, { action: 'renew' })).status, 403, '관리자만');
  assert.equal((await ctx.owner.req('POST', `/api/marketing/contents/${id}/fill`, { action: 'renew', model: 'nope/model' })).status, 400, '없는 모델');
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.bare}`, { feed: { genModel: SEED } });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, anthropicReset: true });
  const r = await act(id, { action: 'renew' });
  assert.equal(r.removed, 3, JSON.stringify(r));
  assert.deepEqual([r.status, r.total], ['generating', 1], `한 시안에 1장 먼저 — ${JSON.stringify(r)}`);
  const s = await st();
  assert.equal(s.hf.length, 1); const h = s.hf[0];
  assert.equal(h.path, SEED, '브랜드 키트 빈 칸 생성 모델');
  assert.equal(h.body.image_urls.length, 1, '실제 시설 사진을 참고 이미지로');
  assert.equal(s.hfUploads.length, 1);
  assert.match(h.body.prompt, /^Create a new photo taken inside the same real facility as the reference photo/, h.body.prompt.slice(0, 200));
  assert.match(h.body.prompt, /Place: the gym/, '장소 종류 고정');
  assert.equal(h.body.aspect_ratio, '4:3', '본문 사진 4:3');
  const t = await tagsOf([old1, old2, old3, real, gym]);
  for (const x of [old1, old2, old3]) assert.ok(t[x].includes('쓰지않음'), `${x}: ${t[x]}`);
  assert.ok(!t[real].includes('쓰지않음') && !t[gym].includes('쓰지않음'));
  const v = await cur(id);
  assert.equal(v.current_version, 2); assert.equal(v.media_ids[0], cover, '표지는 실사라 그대로');
  assert.ok(![old1, old2, old3].some((x) => v.media_ids.includes(x)), JSON.stringify(v.media_ids));
  assert.match(v.note, /^사진 전부 새로 — .* · AI 사진 3장을 시안에서 뺌/, v.note);
  const f = await settle(id);
  assert.deepEqual([f.status, f.made], ['done', 1], JSON.stringify(f));
  const v2 = await cur(id);
  assert.match(v2.note, /실제 시설 사진을 참고해 글 장면을 새로 만든 사진 1장/, v2.note);
  const [g] = await sql`select tags, meta, description from library_files where meta->'gen'->>'contentId' = ${id} and meta->'gen'->>'kind' = 'fill'`;
  assert.ok(g.tags.includes('새 장면') && g.meta.gen.scene === true && g.meta.gen.model === SEED, JSON.stringify(g));
  assert.match(g.description, /^실제 시설 사진 참고 새 장면 — 참고: 맨브랜드 헬스장 근력 기구/);
  const [led] = await sql`select credits::float as c, note from mkt_credit_ledger where content_id = ${id} and kind = 'generate_image' and credits > 0`;
  assert.deepEqual([led.c, /^실제 시설 사진 참고 새 장면\(본문 사진 1\)/.test(led.note)], [1, true], JSON.stringify(led)); // 가짜 예상 $0.05 × 1400 ÷ 70
  const d1 = (await ctx.owner.ok('GET', `/api/marketing/contents/${id}`)).fill;
  assert.equal(d1.genModel, 'Seedream 5.0 Pro', '우리 회사에는 브랜드 키트 모델 이름');
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.bare}`, { feed: {} });
});

test('#260 ① [모델 비교 3장]: 같은 칸·같은 참고 사진으로 모델마다 1장 — 시안에는 안 붙임 · 비교 폴더에 쓰지않음 · 원장 · 잘못된 모델 400', async () => {
  const cover = await lib('맨브랜드 비교 표지.jpg', await img(), { source: 'ai' });
  const real = await lib('맨브랜드 운동 공간 2.jpg', await img(), { vision: V({ caption: '기구 사이가 넓은 운동 공간', tags: ['운동'] }) });
  const id = await blogRow(P.bare, '맨브랜드 근력 기구 비교 글', GYM, { passed: true, issues: [], visual: { by: 'server', fileId: cover, photoId: real, at: new Date().toISOString(), bodyIds: [] } }, [cover]);
  const d0 = (await ctx.owner.ok('GET', `/api/marketing/contents/${id}`)).fill;
  assert.equal(d0.canCompare, true, JSON.stringify(d0));
  assert.equal((await ctx.owner.req('POST', `/api/marketing/contents/${id}/fill`, { action: 'compare', models: ['nope/model'] })).status, 400);
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, anthropicReset: true });
  const r = await act(id, { action: 'compare' });
  assert.equal(r.compare?.status, 'generating', JSON.stringify(r.compare));
  const s = await st();
  assert.deepEqual(s.hf.map((x) => x.path), [IDEO, SEED, KLING], '글로 새로 그리는 모델 + 실사 편집 모델 2개');
  const ed = s.hf.filter((x) => x.path !== IDEO);
  assert.equal(ed[0].body.image_urls[0], ed[1].body.image_urls[0], '같은 참고 사진');
  assert.match(ed[1].body.prompt, /^The photo to edit is @image_1\. Create a new photo taken inside the same real facility/);
  assert.equal(ed[0].body.prompt.replace(/^The photo to edit is @image_1\. /, ''), ed[1].body.prompt.replace(/^The photo to edit is @image_1\. /, ''), '같은 지시문');
  const busy = await ctx.owner.req('POST', `/api/marketing/contents/${id}/fill`, { action: 'compare' });
  assert.equal(busy.status, 400, '만드는 중에는 다시 안 됨');
  const f = await settle(id, (x) => x.compare?.status !== 'generating');
  assert.equal(f.compare.status, 'done', JSON.stringify(f.compare));
  assert.equal(f.compare.items.length, 3); assert.ok(f.compare.items.every((x) => x.fileId), JSON.stringify(f.compare.items));
  assert.equal(f.compare.where, '본문 사진 1');
  const files = await sql`select folder, tags, meta from library_files where meta->'gen'->>'contentId' = ${id} and meta->'gen'->>'kind' = 'compare'`;
  assert.equal(files.length, 3);
  for (const x of files) { assert.equal(x.folder, '마케팅/AI 생성 비교'); assert.ok(x.tags.includes('쓰지않음') && x.tags.includes('모델 비교'), x.tags); }
  const v = await cur(id);
  assert.equal(v.current_version, 1, '시안은 그대로'); assert.deepEqual(v.media_ids.map(String), [cover]);
  const led = await sql`select note from mkt_credit_ledger where content_id = ${id} and kind = 'generate_image' and credits > 0`;
  assert.equal(led.filter((x) => /^사진 모델 비교 생성\(본문 사진 1\)/.test(x.note)).length, 3, JSON.stringify(led));
});

test('#260 ④ 화면 브랜드(워크인) 블로그 [본문을 화면 캡처로]: AI 사진 빼고 소제목과 맞는 화면 캡처만 · 생성 없음 · 비교 단추 없음', async () => {
  const cover = await lib('워크시험 블로그 표지.jpg', await img(), { source: 'ai' });
  const ai = [];
  for (const k of [1, 2, 3]) ai.push(await lib(`워크시험 사무실 생성 ${k}.jpg`, await img(), { source: 'ai_ref', folder: '마케팅/AI 생성(실사 참고)', tags: ['AI 생성', '워크시험'], meta: { gen: { kind: 'fill' } } }));
  const shot = (name, caption) => img(900, 1800, { r: 230, g: 236, b: 245 }).then((d) => lib(name, d, { folder: '마케팅/영상 화면 캡처', tags: ['워크시험', '화면 캡처'], vision: V({ kind: 'screen', caption }) }));
  const list = await shot('워크시험 업무 목록 화면.jpg', '담당자별 업무 목록 화면');
  const cal = await shot('워크시험 일정 캘린더 화면.jpg', '팀 일정 캘린더 화면');
  const pay = await shot('워크시험 결제 화면.jpg', '카드 결제 수단 등록 화면');
  const body = ['워크시험으로 팀 일을 정리하는 법입니다.', '■ 업무 목록 정리', '담당자별 업무 목록을 한눈에 봅니다.', '■ 일정 캘린더', '팀 일정을 캘린더에서 같이 봅니다.', '■ 문의', '궁금한 점은 전화로 물어보세요.'].join('\n');
  const id = await blogRow(P.work, '워크시험 팀 업무 정리', body, { passed: true, issues: [], visual: { by: 'server', fileId: cover, photoId: null, at: new Date().toISOString(), bodyIds: ai } }, [cover, ...ai]);
  const d0 = (await ctx.owner.ok('GET', `/api/marketing/contents/${id}`)).fill;
  assert.deepEqual([d0.screen, d0.canRenew, d0.canCompare, d0.ai], [true, true, false, 3], JSON.stringify(d0));
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, anthropicReset: true });
  const r = await act(id, { action: 'renew' });
  assert.deepEqual([r.removed, r.shots], [3, 2], JSON.stringify(r));
  assert.equal((await st()).hf.length, 0, '생성 없음');
  const v = await cur(id); const media = v.media_ids.map(String);
  assert.deepEqual(media, [cover, list, cal], `소제목과 맞는 캡처만(결제 화면은 안 넣음) — ${JSON.stringify(media)}`);
  assert.match(v.note, /화면 캡처 2장으로 본문 채움/);
  const t = await tagsOf([...ai, pay]);
  for (const x of ai) assert.ok(t[x].includes('쓰지않음'));
  assert.ok(!t[pay].includes('쓰지않음'));
  assert.notEqual(v.quality.fill?.status, 'generating');
  assert.equal((await ctx.owner.req('POST', `/api/marketing/contents/${id}/fill`, { action: 'compare' })).status, 400, '화면 브랜드는 비교 생성 안 함');
});

// #263(데스크톱 12/09 모델 비교 — '밤 11시 상담·등록' 글에 운동실 실사·아이가 든 실사가 참고로, 낮 사진): ① 글 장면과 장소 종류가 맞는 실사만 ③ 사람(특히 아이)이 든 실사는 안 씀
// ② 지시문 = 참고 사진 속 사람·안내문·글자는 따라 그리지 않음 + 밤이면 창밖 어둡게·실내등 ④ 비교 결과에 참고 실사 파일 id · 맞는 실사가 없으면 생성하지 않고 '맞는 실사 없음'
test('#263 모델 비교 참고 실사: 상담 장면엔 안내 데스크 실사만 · 아이·사람 든 실사 제외 · 밤 지시문 · 참고 파일 id · 없으면 맞는 실사 없음', async () => {
  const cover = await lib('맨브랜드 상담 표지.jpg', await img(), { source: 'ai' });
  const room = await lib('맨브랜드 운동실 전경.jpg', await img(), { vision: V({ caption: '러닝머신과 근력 기구가 있는 운동실', tags: ['운동실'] }) });
  const kid = await lib('맨브랜드 안내 데스크 앞.jpg', await img(), { vision: V({ caption: '안내 데스크 앞에 서 있는 아이', people: 1, tags: ['안내 데스크'] }) });
  const desk = await lib('맨브랜드 안내 데스크.jpg', await img(), { vision: V({ caption: '밝은 안내 데스크와 상담 자리', tags: ['안내 데스크', '상담'] }) });
  const body = ['맨브랜드 밤 상담 안내입니다.', '■ 밤 11시 상담·등록', '퇴근 뒤 밤 11시에도 안내 데스크에서 상담과 등록을 합니다.', '■ 상담 예약', '전화로 상담 시간을 잡아 주세요.'].join('\n');
  const id = await blogRow(P.bare, '맨브랜드 밤 11시 상담·등록', body, { passed: true, issues: [], visual: { by: 'server', fileId: cover, photoId: null, at: new Date().toISOString(), bodyIds: [] } }, [cover]);
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, anthropicReset: true });
  const r = await act(id, { action: 'compare' });
  assert.equal(r.compare?.status, 'generating', JSON.stringify(r.compare));
  const f = await settle(id, (x) => x.compare?.status !== 'generating');
  assert.equal(f.compare.ref, desk, `안내 데스크 실사(운동실·아이 사진 아님) — room ${room} kid ${kid} desk ${desk} → ${f.compare.ref}`);
  assert.equal(f.compare.refKind, 'real');
  const ed = (await st()).hf.filter((x) => x.path === SEED)[0];
  assert.match(ed.body.prompt, /Leave out every person in it \(adults and children\), and every notice, sign/, '참고 사진 속 사람·안내문은 따라 그리지 않음');
  assert.match(ed.body.prompt, /It is night: the windows are dark outside/, '밤 글 = 밤 사진');
  assert.doesNotMatch(ed.body.prompt, /Daylight from windows|during opening hours/);
  // 안내 데스크 실사를 빼면 맞는 실사가 없음 — 운동실·아이 사진으로 대신하지 않고 생성 안 함
  await sql`update library_files set tags = array_append(tags, '쓰지않음') where id = ${desk}`;
  await ctl({ hfReset: true });
  const none = await ctx.owner.req('POST', `/api/marketing/contents/${id}/fill`, { action: 'compare' });
  assert.equal(none.status, 400); assert.match(JSON.stringify(none.body), /맞는 실사 없음/);
  assert.equal((await st()).hf.length, 0, '생성 요청 없음');
});
