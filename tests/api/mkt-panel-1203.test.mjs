// 12/03 데스크톱 전달(대표 검수) — "내용과 맞는 사진과 함께 · 다른 업체 이름이 보이지 않도록":
// A. 면 배치: 장마다 그 장 글(제목·본문)과 맞는 사진만 — 맞는 사진이 없는 장은 사진 칸 없이 글·구조 장(상황 장은 생성 사진 자리 표시만) ·
//    표지도 머리말·부제와 맞는 사진만 — 없으면 사진 칸 없는 면 배치 표지(단색 표지로 보류하지 않음) + 생성 사진 자리 표시
// B. 브랜드 키트 '사진 속 다른 업체 이름·로고 안 보이게'(hideBrands): 다른 업체 이름이 보이는 사진은 원본으로 안 씀 → 보정 대기(hold) 자리 ·
//    [보정본으로 다시 만들기]가 그 원본도 보정(지시문에 다른 업체 이름 지우기 + 우리 이름은 그대로) → 다시 읽어 깨끗하면 그 자리에 넣음 · 원본|보정 비교 한 장 ·
//    예전(다른 업체 이름 지우기 전) 보정본은 원본에서 다시
// 구조 시험(가짜 AI·가짜 Higgsfield) — 실제 지움 품질·사진 고르기는 운영에서 데스크톱·대표 검수
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, copyFile, access } from 'node:fs/promises';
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
async function lib(name, file, { vision = V(), source = 'upload', folder = '마케팅/시안 바탕', meta = null } = {}) {
  const data = await sharp(await readFile(file)).resize(1200, 900, { fit: 'cover' }).jpeg().toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision, tags, meta)
    values ('default', 'marketing', ${folder}, ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', ${source}, ${sql.json(vision)}, ${['글자없음', '하이링크']}, ${meta ? sql.json(meta) : null}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(UP, key)), { recursive: true }); await writeFile(path.join(UP, key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
async function content(title, pages, card) {
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${P.brand}, ${sql.json({ passed: true, issues: [], pages, card })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${`${title}\n관리사무소 문의는 1555-2564 로 주세요.`}, ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
const now = async (id) => (await sql`select c.status, c.current_version, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const PAGES = () => [
  { role: 'problem', title: '월요일 아침 관리사무소 창구', body: '카드를 잃어버렸다는 입주민이 이번 주에만 세 번째입니다.' },
  { role: 'problem', title: '“카드를 잃어버렸어요.”', body: '분실 카드는 먼저 정지하고 새로 발급해야 합니다.' },
  { role: 'solution', title: '얼굴 등록 한 번이면 끝', body: '출입할 때 카드를 꺼낼 필요가 없습니다.' },
  { role: 'cta', title: '함께 바꿔 보세요', body: '관리사무소 문의 1555-2564 · 단지 상황에 맞게 함께 쓸 수 있습니다' },
];
const CARD = { kicker: '관리사무소 이야기', points: [], left: '', right: '', keyword: '카드 대신 얼굴 출입', period: '', prices: [] };

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { quietStart: 0, quietEnd: 0 });
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`, models: s0.models });
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '하이링크' })).id;
  await ctx.owner.ok('POST', '/api/marketing/brands', { name: '바디랩' });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed: { style: 'panel', templates: ['panel'], palette: { bg: '#162339', accent: '#1848D0' }, header: 'HI-LINK', contact: '문의 1555-2564 · hi-link.co.kr' } });
  P.desk = await lib('하이링크 관리사무소 창구.jpg', 'public/ads/meta-task-management-1080x1350.jpg');
  // 다른 업체(단말기 만든 회사) 이름이 화면에 보이는 얼굴 출입 단말기 사진
  P.gate = await lib('하이링크 얼굴 출입 게이트.jpg', 'public/ads/meta-collaboration-1080x1350.jpg', { vision: V({ caption: '얼굴 인식 출입 단말기', seen: 'Acme-X Face', text: 'little', brands: ['Acme'] }) });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('키트 hideBrands 꺼짐(기본): 다른 업체 이름이 보여도 예전처럼 씀 — 켜는 것은 브랜드마다', async () => {
  const [b] = await sql`select feed from mkt_brands where id = ${P.brand}`;
  assert.notEqual(b.feed?.hideBrands, true, '기본 꺼짐');
  const id = await content('카드 대신 얼굴 출입', PAGES(), CARD);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const c = await now(id);
  const used = [c.quality.visual.photoId, ...(c.quality.visual.photoIds ?? []), ...c.quality.pages.map((p) => p.photoId)].filter(Boolean);
  assert.ok(used.includes(P.gate), `꺼져 있으면 게이트 사진(다른 업체 이름)도 씀 — ${c.note}`);
  assert.ok(!c.quality.visual.hold && c.quality.pages.every((p) => !p.hold), '보정 대기 표시 없음');
  await sql`delete from mkt_versions where content_id = ${id}`; await sql`delete from mkt_contents where id = ${id}`; // 다음 시험이 '최근에 쓴 사진'으로 빼지 않게
});

test('A·B: 장마다 그 장 글과 맞는 사진 · 맞는 사진 없는 장 = 글·구조 장(상황 장은 생성 사진 자리) · 다른 업체 이름이 보이는 사진은 원본 안 씀(보정 대기) · 사진 기록에 사유', async () => {
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed: { style: 'panel', templates: ['panel'], palette: { bg: '#162339', accent: '#1848D0' }, header: 'HI-LINK', contact: '문의 1555-2564 · hi-link.co.kr', hideBrands: true } });
  const id = await content('카드 대신 얼굴 출입', PAGES(), CARD);
  P.id = id;
  const r = await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  assert.equal(r.version, 2);
  const c = await now(id);
  const vis = c.quality.visual;
  assert.equal(vis.template, 'panel', JSON.stringify(vis));
  // 표지: 머리말과 맞는 사진은 게이트뿐 → 원본은 안 쓰고 보정 대기 · 사진 칸 없는 면 배치 표지(단색 보류 아님)
  assert.ok(!vis.photoId && !(vis.photoIds ?? []).length, `표지에 원본 안 씀 — ${JSON.stringify(vis)}`);
  assert.equal(vis.hold, P.gate, '표지 보정 대기 = 게이트');
  assert.notEqual(vis.plain, true, '단색 표지로 보지 않음');
  assert.ok(!c.quality.issues?.some((x) => /단색/.test(String(x))), JSON.stringify(c.quality.issues));
  assert.match(c.note, /표지 사진: 다른 업체 이름이 보여 원본은 안 씀/);
  // 장: 1장 = 창구 사진(그 장 글과 맞음) · 2장(상황, 맞는 사진 없음) = 글·구조 장(#235 생성 자리는 회사 설정 '사진 생성'이 켜졌을 때만) · 3장 = 게이트는 표지가 이미 잡아 둬 글·구조 장 · 행동 장 = 문의 띠
  const pg = c.quality.pages;
  assert.equal(pg[0].photoId, P.desk, JSON.stringify(pg));
  assert.ok(!pg[1].photoId && pg[1].need !== 'gen' && pg[1].text, `상황 장 = 글·구조 장(사진 생성 꺼짐) — ${JSON.stringify(pg[1])}`);
  assert.ok(!pg[2].photoId && !pg[2].hold && pg[2].text, `같은 사진을 두 자리에 잡지 않음 — ${JSON.stringify(pg[2])}`);
  assert.ok(pg.every((p) => p.photoId !== P.gate), '게이트 원본은 어느 장에도 안 씀');
  assert.equal(c.media_ids.length, 5, `표지 + 4장 — ${c.note}`);
  for (const f of await sql`select storage_key from library_files where id = any(${c.media_ids}::uuid[])`) {
    const m = await sharp(path.join(UP, f.storage_key)).metadata();
    assert.deepEqual([m.width, m.height], [1080, 1350]);
  }
  assert.doesNotMatch(c.note, /생성 사진 자리/); assert.match(c.note, /글·구조 장 \d장/);
  if (process.env.PANEL_SHOTS) {
    await mkdir(process.env.PANEL_SHOTS, { recursive: true });
    const files = new Map((await sql`select id::text, storage_key from library_files where id = any(${c.media_ids}::uuid[])`).map((f) => [f.id, f.storage_key]));
    for (const [k, id2] of c.media_ids.entries()) await copyFile(path.join(UP, files.get(id2)), path.join(process.env.PANEL_SHOTS, `hold-${k + 1}.jpg`));
  }
  // 사진 기록(승인 카드 '사진 어디서 왔나'): 보정 대기·생성 사진 자리·글·구조 장 사유
  const det = await ctx.owner.ok('GET', `/api/marketing/contents/${id}`);
  const txt = JSON.stringify(det.photoRecord);
  assert.match(txt, /다른 업체 이름이 보여 원본은 안 씀\(하이링크 얼굴 출입 게이트/);
  assert.doesNotMatch(txt, /생성 사진 자리\(회사 설정 '사진 생성'/, '#235 사진 생성이 꺼져 있으면 생성 자리 없음');
  assert.match(txt, /사진 칸 없이 글·구조 장/);
});

test('B: [보정본으로 다시 만들기] — 보정 대기 원본도 보정(다른 업체 이름 지우기 · 우리 이름 그대로) → 깨끗하면 그 자리에 · 원본|보정 비교 한 장', async () => {
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08' });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { costCapKrw: 100000 });
  const r = await ctx.owner.req('POST', `/api/marketing/contents/${P.id}/retouch`, { action: 'start' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  const items = r.body.retouch.items;
  assert.deepEqual(items.map((x) => [x.where, x.src]).sort(), [['2장', P.desk], ['표지(업체명)', P.gate]].sort());
  const s = await st();
  assert.equal(s.hf.length, 2);
  assert.ok(s.hf.every((h) => /Erase every manufacturer or third-party company name/.test(h.body.prompt) && !/Keep these own brand marks/.test(h.body.prompt) && !/하이링크/.test(h.body.prompt) && /not even a brand name/.test(h.body.prompt)), s.hf[0].body.prompt);
  assert.ok(s.hf.every((h) => /Keep the exact camera position/.test(h.body.prompt) && /Do not add any new text/.test(h.body.prompt)));
  const c = await now(P.id);
  const gateNew = items.find((x) => x.src === P.gate).resultId;
  assert.equal(c.quality.visual.photoId, gateNew, `표지 = 지운 사본 — ${JSON.stringify(c.quality.visual)}`);
  assert.ok(!c.quality.visual.hold && !c.quality.visual.need, '보정 대기 표시 지움');
  assert.equal(c.quality.pages[0].photoId, items.find((x) => x.src === P.desk).resultId);
  assert.match(c.note, /다른 업체 이름·로고 지움/);
  assert.match(c.note, /다른 업체 이름을 지운 사본 1장을 비워 둔 자리에 넣음/);
  const [g] = await sql`select vision, meta from library_files where id = ${gateNew}`;
  assert.equal(g.meta.retouch.pv, 5, '지시문 판(pv) 기록 — 12/03 18:40 브랜드 이름을 뺀 5판');
  assert.ok(!(g.vision.brands ?? []).length, `다시 읽은 설명에 다른 업체 이름 없음 — ${JSON.stringify(g.vision)}`);
  // 원본|보정 비교 한 장: AI 보정 폴더 · 사진 풀에는 안 들어감(source ai)
  for (const it of items) {
    assert.ok(it.compareId, JSON.stringify(it));
    const [cmp] = await sql`select folder, source, mime_type, storage_key, meta from library_files where id = ${it.compareId}`;
    assert.deepEqual([cmp.folder, cmp.source, cmp.mime_type], ['마케팅/AI 보정', 'ai', 'image/jpeg']);
    assert.equal(cmp.meta.retouchCompare.result, it.resultId);
    await access(path.join(UP, cmp.storage_key));
    const m = await sharp(path.join(UP, cmp.storage_key)).metadata();
    assert.ok(m.width > m.height, `가로로 나란히 — ${m.width}x${m.height}`);
  }
  // 원본은 그대로
  assert.equal((await sql`select count(*)::int as n from library_files where id in (${P.gate}, ${P.desk}) and deleted_at is null`)[0].n, 2);
});

test('B: 지운 뒤에도 다른 업체 이름이 보이면 그 자리에 넣지 않음 · 예전(pv 1) 보정본은 원본에서 다시', async () => {
  // 예전 보정본(다른 업체 이름 지우기 전, pv 없음)을 표지로 쓴 시안 → 다시 누르면 원본에서 다시
  const old = await lib('하이링크 관리사무소 창구 — AI 보정.jpg', 'public/ads/meta-task-management-1080x1350.jpg', { source: 'ai_retouch', folder: '마케팅/AI 보정', meta: { retouch: { from: P.desk, kind: 'image', method: 'premium', model: 'x', estUsd: 0.08 } } });
  const gate2 = await lib('하이링크 얼굴 출입 단말기.jpg', 'public/ads/meta-collaboration-1080x1350.jpg', { vision: V({ caption: '얼굴 인식 출입 단말기', seen: 'Acme-X Face', text: 'little', brands: ['Acme'] }) });
  const drawn = async () => lib('장 그림.jpg', 'public/ads/meta-task-management-1080x1350.jpg', { source: 'ai', folder: '마케팅/자동 시안' });
  const cover = await drawn();
  const pages = [{ role: 'problem', title: '창구', body: '', photoId: old }, { role: 'solution', title: '얼굴 출입', body: '', hold: gate2 }, { role: 'cta', title: '문의', body: '' }];
  const [c0] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', '얼굴 출입 단말기 안내', 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${P.brand},
      ${sql.json({ passed: true, issues: [], visual: { by: 'server', fileId: cover, template: 'panel', rv: 3, need: 'gen' }, pages })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c0.id}, 1, '얼굴 출입 단말기 안내\n문의 1555-2564', ${[cover, await drawn(), await drawn(), await drawn()]}, 'AI 자동 제작', ${ctx.ownerId})`;
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08' });
  // 보정본을 다시 읽으면 여전히 다른 업체 이름이 보임(가짜 AI 가 그렇게 답함)
  await ctl({ anthropicReset: true, visionQueue: [{ seen: 'Acme-X Face', brands: ['Acme'] }] });
  const r = await ctx.owner.req('POST', `/api/marketing/contents/${c0.id}/retouch`, { action: 'start' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  assert.deepEqual(r.body.retouch.items.map((x) => [x.where, x.src]), [['2장', P.desk], ['3장(업체명)', gate2]], '예전 보정본 → 원본에서 다시 · 보정 대기 원본');
  const c = await now(c0.id);
  assert.ok(!c.quality.pages[1].photoId && c.quality.pages[1].hold === gate2, `깨끗하지 않으면 넣지 않고 보정 대기 그대로 — ${JSON.stringify(c.quality.pages[1])}`);
  assert.match(c.note, /1장은 지운 뒤에도 다른 업체 이름이 보여 넣지 않음/);
});

test('A: [다시 그리기](면 배치형) — 글은 그대로, 장까지 새 규칙으로 다시 그림(예전엔 표지만)', async () => {
  const id = await content('카드 대신 얼굴 출입 — 다시 그리기', PAGES(), CARD);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const a = await now(id);
  // 예전 규칙으로 그린 것처럼: 장 표시를 지운 상태
  await sql`update mkt_contents set quality = jsonb_set(quality, '{pages}', ${sql.json(PAGES())}::jsonb) where id = ${id}`;
  const [body0] = await sql`select body from mkt_versions where content_id = ${id} and version = ${a.current_version}`;
  const r = await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, { redraw: true });
  const c = await now(id);
  assert.equal(c.current_version, a.current_version + 1, JSON.stringify(r));
  const [body1] = await sql`select body from mkt_versions where content_id = ${id} and version = ${c.current_version}`;
  assert.equal(body1.body, body0.body, '글 그대로');
  assert.match(c.note, /장 4장도 다시 그림\(글 그대로/);
  assert.equal(c.media_ids.length, 5);
  assert.ok(c.media_ids.slice(1).every((m) => !a.media_ids.slice(1).includes(m)), '장 그림도 새로');
  assert.deepEqual(c.quality.pages.map((p) => p.title), PAGES().map((p) => p.title), '장 글 그대로');
  assert.ok(c.quality.pages.every((p) => p.photoId || p.hold || p.need || p.text || p.role === 'cta'), `장마다 사진·보정 대기·생성 자리·글·구조 표시 — ${JSON.stringify(c.quality.pages)}`);
  assert.ok(c.quality.pages.every((p) => p.photoId !== P.gate), '다른 업체 이름이 보이는 원본은 장에도 안 씀');
});
test('#276 [다시 그리기] 면 배치형이 아닌 브랜드도 사진 없는 글 카드 장·문의 카드를 지금 글 규칙으로 다시 그림(데스크톱 12/10: 3·4·5장 그대로였음)', async () => {
  const other = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '본사시험' })).id;
  const [c0] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', '제안서 비교, 네 가지 질문이면 됩니다', 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${other}, ${sql.json({ passed: true, issues: [], pages: [
      { role: 'problem', title: '제안서가 다 비슷해 보일 때', body: '운영사마다 말이 비슷합니다.' },
      { role: 'solution', title: '이 네 가지를 물으세요', body: '1. 운영 단계와 본사 부서\n2. 점검 주기와 시설 범위\n3. 제안서 답이 구체적인지' },
      { role: 'cta', title: '함께 비교해 보세요', body: '본사시험' }], card: CARD })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c0.id}, 1, '제안서 비교, 네 가지 질문이면 됩니다\n운영사마다 말이 비슷합니다.', ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  await ctx.owner.ok('POST', `/api/marketing/contents/${c0.id}/visual`, {});
  const a = await now(c0.id);
  const cards = a.quality.pages.map((p, k) => (!p.photoId && !p.screen && (p.card || p.ctaCard || p.need) ? k : -1)).filter((k) => k >= 0);
  assert.ok(cards.length >= 1, `글 카드 장이 있어야 시험이 됨 — ${JSON.stringify(a.quality.pages)}`);
  assert.ok(cards.every((k) => a.quality.pages[k].tr), '새로 그린 글 카드 = 지금 규칙 판 표시');
  // 옛 시안(#276 전)처럼: 규칙 판 표시 없음
  await sql`update mkt_contents set quality = jsonb_set(quality, '{pages}', (select jsonb_agg(p - 'tr') from jsonb_array_elements(quality->'pages') p)) where id = ${c0.id}`;
  await ctx.owner.ok('POST', `/api/marketing/contents/${c0.id}/visual`, { redraw: true });
  const c = await now(c0.id);
  assert.equal(c.current_version, a.current_version + 1);
  assert.equal(c.media_ids.length, a.media_ids.length, '장 수 그대로');
  for (const k of cards) assert.notEqual(c.media_ids[k + 1], a.media_ids[k + 1], `${k + 2}장(글 카드)도 새로 그림 — ${c.note}`);
  assert.deepEqual(c.quality.pages.map((p) => p.title), a.quality.pages.map((p) => p.title), '장 글 그대로');
  assert.match(c.note, /글 카드 장 \d장 지금 규칙으로 다시 그림|행동 장 \d장/, c.note);
  await ctx.owner.ok('POST', `/api/marketing/contents/${c0.id}/visual`, { redraw: true });
  const d = await now(c0.id);
  for (const k of cards) assert.equal(d.media_ids[k + 1], c.media_ids[k + 1], `${k + 2}장: 이미 지금 규칙이면 다시 안 그림`);
});

test('#245 후속(로컬 12/13 v8): 키트 틀 [다시 그리기]도 제목이 \'…\'로 잘려 저장된 장은 다시 그림 — 게시 글의 온 줄로', async () => {
  const other = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '본사시험셋' })).id;
  const full = '업무는 메신저로 받고, 결재는 종이로 올리고 계신가요';
  const [c0] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', '오늘 켜 둔 프로그램, 몇 개였나요?', 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${other}, ${sql.json({ passed: true, issues: [], pages: [
      { role: 'problem', title: '업무는 메신저로 받고, 결재는 종이로…', body: '프로그램을 몇 개씩 오갑니다.' },
      { role: 'cta', title: '한 화면에서 끝내 보세요', body: '본사시험셋' }], card: CARD })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c0.id}, 1, ${`오늘 켜 둔 프로그램, 몇 개였나요?\n${full}\n프로그램을 몇 개씩 오갑니다.`}, ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  await ctx.owner.ok('POST', `/api/marketing/contents/${c0.id}/visual`, {});
  const a = await now(c0.id);
  const k = a.quality.pages.findIndex((x) => x.role === 'problem');
  assert.equal(a.quality.pages[k].title, full, '처음 그릴 때도 게시 글의 온 줄로');
  // 예전 시안처럼: 저장된 제목이 잘려 있고 다른 장은 지금 규칙 판(다시 그릴 것 없음)
  await sql`update mkt_contents set quality = jsonb_set(quality, ${sql.array(['pages', String(k), 'title'])}, ${sql.json('업무는 메신저로 받고, 결재는 종이로…')}) where id = ${c0.id}`;
  await ctx.owner.ok('POST', `/api/marketing/contents/${c0.id}/visual`, { redraw: true });
  const c = await now(c0.id);
  assert.equal(c.quality.pages[k].title, full, `다시 그리기에서 잘린 제목 되살림 — ${c.note}`);
  assert.notEqual(c.media_ids[k + 1], a.media_ids[k + 1], `${k + 2}장 새로 그림 — ${c.note}`);
  assert.equal(c.media_ids.length, a.media_ids.length, '장 수 그대로');
});

test('#277 글 카드 장 목록이 제목 개수보다 적으면 게시 글 목록으로 되살려 그림(제목 그대로) · 2장 짧은 본문 장도 그려짐', async () => {
  const other = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '본사시험둘' })).id;
  const [c0] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', '제안서가 비슷할 때 던질 질문 넷', 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${other}, ${sql.json({ passed: true, issues: [], pages: [
      { role: 'problem', title: '제안서가 다 비슷해 보일 때', body: '운영사마다 말이 비슷합니다.' },
      { role: 'solution', title: '이 네 가지를 물으세요', body: '1. 운영 단계와 본사 부서\n2. 점검 주기와 시설 범위\n3. 제안서 답이 구체적인지' },
      { role: 'proof', title: '본사는 이렇게 답합니다', body: '1. 본사 부서가 단계마다 붙습니다\n2. 주 1회 점검 기록을 드립니다\n3. 교육은 본사 강사가 맡습니다' },
      { role: 'cta', title: '함께 비교해 보세요', body: '자료가 필요하면 댓글로 남겨 주세요.' }], card: CARD })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c0.id}, 1, ${'제안서가 비슷할 때 던질 질문 넷\n제안서를 나란히 펴면 말이 다 같습니다.\n\n1. 운영 단계와 본사 부서는 어떻게 나뉘나요?\n2. 점검 주기와 시설 범위는요?\n3. 직원 교육은 누가 맡나요?\n4. 제안서 답이 구체적인지 보세요.\n\n본사는 이렇게 답합니다\n- 본사 부서가 단계마다 붙습니다\n- 주 1회 점검 기록을 드립니다\n- 교육은 본사 강사가 맡습니다\n- 독서실·GX까지 운영합니다'}, ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  await ctx.owner.ok('POST', `/api/marketing/contents/${c0.id}/visual`, {});
  const a = await now(c0.id);
  const p = a.quality.pages.find((x) => /물으세요/.test(x.title));
  assert.equal(p.title, '이 네 가지를 물으세요', '제목 숫자를 내리지 않음');
  assert.equal(p.body.split('\n').filter((l) => /^\d\./.test(l)).length, 4, `목록 4칸으로 되살림 — ${p.body}`);
  assert.match(p.body, /직원 교육은 누가 맡나요/);
  const q = a.quality.pages.find((x) => /답합니다/.test(x.title)); // #278 개수 없는 답 장도 글 전체 개수(넷)만큼
  assert.equal(q.body.split('\n').filter((l) => /^\d\./.test(l)).length, 4, `답 목록 4칸 — ${q.body}`);
  assert.match(q.body, /독서실·GX까지 운영합니다/);
});
