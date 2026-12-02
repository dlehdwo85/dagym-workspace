// 12/03 대표(데스크톱 전달) "사람 나와도 됩니다 대신 우리 직원들 얼굴만 직접 나오지 않도록 실물사진을 리뉴얼 해서 다른 사람처럼 대신 ai 인물이 아닌 실제 인물처럼":
// ① 보정 방식 '사람 바꾸기'(기본) — 사람을 지우지 않고 알아볼 수 없는 다른 한국인으로 · 자세·옷·위치·구도 그대로 · 실제 사진처럼 · [보정본으로 다시 만들기]·시험 칸에서 '사람 지우기'와 고르기
// ② 얼굴이 보이는 원본은 보정 없이 시안에 안 씀 — '사진에 사람 허용'을 켠 우리 회사 면 배치는 모자이크 대신 보정 대기(얼굴) · 보정본이 있으면 원본 대신 보정본
// ③ 생성 사진에도 사람 허용(실존 인물·유명인 닮지 않게) ④ 설정 분리: 지어낸 후기 검사는 항상 켬
// ⑤ 보정 뒤 AI 가 원본과 다른 얼굴인지·깨진 곳(손가락 등)·AI 티가 없는지 다시 봄 → 걸리면 승인함에 넣지 않고 사유
// 구조 시험(가짜 Higgsfield·가짜 AI) — 실제 바꾼 얼굴·손 품질은 운영에서 데스크톱·대표 검수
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
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const V = (o = {}) => ({ v: 1, at: new Date().toISOString(), caption: '시설 사진', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', ...o });
const FACE = (o = {}) => V({ people: 1, faces: true, faceBoxes: [{ x: 0.4, y: 0.2, w: 0.12, h: 0.12 }], ...o });
let nth = 0;
async function lib(name, { file = null, vision = V(), tags = ['하이링크'], folder = '마케팅/사진', source = 'upload', meta = null } = {}) {
  nth++;
  const data = file ? await sharp(await readFile(file)).resize(1200, 900, { fit: 'cover' }).jpeg().toBuffer()
    : await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 40 + (nth * 31) % 160, g: 120, b: 150 } } }).jpeg().toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision, tags, meta)
    values ('default', 'marketing', ${folder}, ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', ${source}, ${vision ? sql.json(vision) : null}, ${tags}, ${meta ? sql.json(meta) : null}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(UP, key)), { recursive: true }); await writeFile(path.join(UP, key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const drawnPage = () => lib('장 그림.jpg', { folder: '마케팅/자동 시안', source: 'ai', vision: null, tags: ['자동 시안'] });
/** 서버가 그린 시안이 붙은 승인 대기 자동 글(표지·장 사진을 정해 둠) */
async function drafted(title, { cover, pages }) {
  const drawn = await drawnPage();
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${P.brand},
      ${sql.json({ passed: true, issues: [], visual: { by: 'server', fileId: drawn, photoId: cover, rv: 3 }, pages })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${`${title}\n입주민 커뮤니티 시설을 한 번에 예약하세요.`}, ${[drawn, ...await Promise.all(pages.map(() => drawnPage()))]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
const now = async (id) => (await sql`select c.status, c.current_version, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const go = (id, body = {}) => ctx.owner.req('POST', `/api/marketing/contents/${id}/retouch`, { action: 'start', ...body });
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

test('① 기본 = 사람 바꾸기(실제 사진처럼·실존 인물 닮지 않게) → ⑤ 다른 얼굴·깨진 곳 검사 통과 → 그 자리에 · 얼굴 없음 표시 · 사람 없는 사진은 리뉴얼', async () => {
  const people = await lib('하이링크 라운지 이용 모습.jpg', { vision: FACE({ people: 2 }), tags: ['하이링크', '라운지'] });
  const id = await drafted('E2E 라운지 예약', { cover: people, pages: [{ role: 'problem', title: '헬스장 예약', body: '앱에서 바로', photoId: P.empty }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08', anthropicReset: true });
  const s0 = (await st()).swaps.length;
  const r = await go(id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  assert.equal(r.body.retouch.people, 'swap');
  const s = await st();
  const swapPrompt = s.hf.find((h) => /^Replace every person/.test(h.body.prompt));
  assert.ok(swapPrompt, `사람 나온 표지 = 사람 바꾸기 — ${s.hf.map((h) => h.body.prompt.slice(0, 40)).join(' | ')}`);
  assert.match(swapPrompt.body.prompt, /pose, body position/); assert.match(swapPrompt.body.prompt, /five natural fingers/);
  assert.match(swapPrompt.body.prompt, /not resembling any real or famous person/); assert.match(swapPrompt.body.prompt, /Keep the exact camera position/);
  assert.ok(s.hf.some((h) => /^Keep the same place and design/.test(h.body.prompt)), '사람 없는 장 = 프리미엄 리뉴얼');
  assert.equal(s.swaps.length - s0, 1, '사람 바꾼 사진만 다시 봄');
  const imgs = s.swaps.at(-1).messages[0].content.filter((x) => x.type === 'image');
  assert.equal(imgs.length, 2, '원본·보정본 두 장을 함께 보냄');
  const it = r.body.retouch.items.find((x) => x.src === people);
  assert.equal(it.swap, true); assert.equal(it.check.ok, true, JSON.stringify(it));
  const [f] = await sql`select title, meta, vision from library_files where id = ${it.resultId}`;
  assert.equal(f.meta.retouch.swap, true); assert.equal(f.meta.retouch.check, 'pass'); assert.equal(f.meta.swapCheck.ok, true);
  assert.deepEqual([f.vision.faces, f.vision.swapped, f.vision.faceBoxes], [false, true, []], JSON.stringify(f.vision));
  assert.match(f.title, /— AI 보정$/);
  const c = await now(id);
  assert.equal(c.current_version, 2);
  assert.equal(c.quality.visual.photoId, it.resultId, '표지 = 사람 바꾼 사본');
  assert.match(c.note, /사람 바꾸기/); assert.match(c.note, /사람 1장은 다른 사람으로 바꿈\(원본과 다른 얼굴·깨진 곳 없음 검사 통과\)/);
  const [u] = await sql`select count(*)::int as n from ai_usage where purpose = 'marketing_retouch_check'`;
  assert.ok(u.n >= 1, '검사 AI 사용 기록');
});

test('⑤ 검사에 걸리면(원본과 같은 얼굴·깨진 손) 승인함에 넣지 않음 · 사유 · 보정 사진은 자료실에 남음 · 다시 누르면 새로', async () => {
  const p = await lib('하이링크 창구 응대 모습.jpg', { vision: FACE(), tags: ['하이링크', '창구'] });
  const id = await drafted('E2E 창구 응대', { cover: p, pages: [{ role: 'problem', title: '문의', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08', anthropicReset: true, swapQueue: [{ same: true, broken: true, fake: false, why: '얼굴이 원본과 같고 손가락이 여섯 개' }] });
  const r = await go(id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.retouch.status, 'failed', JSON.stringify(r.body.retouch));
  assert.match(r.body.retouch.note, /승인함에 올리지 않았습니다/); assert.match(r.body.retouch.note, /사람 바꾸기 검사에서 걸려/);
  assert.match(r.body.retouch.note, /원본과 같은 얼굴/); assert.match(r.body.retouch.note, /깨진 곳/);
  const c = await now(id);
  assert.equal(c.current_version, 1, '새 판 없음'); assert.equal(c.quality.visual.photoId, p, '원본 자리 그대로');
  const it = r.body.retouch.items[0];
  assert.equal(it.check.ok, false);
  const [f] = await sql`select meta, deleted_at from library_files where id = ${it.resultId}`;
  assert.equal(f.meta.retouch.check, 'fail'); assert.equal(f.deleted_at, null, '보정 사진은 자료실에 남음');
  // 다시 누르면(검사 통과) 새로 보정해서 새 판
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08' });
  const r2 = await go(id);
  assert.equal(r2.body.retouch.status, 'done', JSON.stringify(r2.body.retouch));
  assert.equal((await now(id)).current_version, 2);
});

test('① 사람 지우기를 고르면 예전처럼 지우기 · 검사 안 함', async () => {
  const p = await lib('하이링크 독서실 이용 모습.jpg', { vision: FACE(), tags: ['하이링크', '독서실'] });
  const id = await drafted('E2E 독서실 안내', { cover: p, pages: [{ role: 'problem', title: '독서실 예약', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08', anthropicReset: true });
  const s0 = (await st()).swaps.length;
  const r = await go(id, { people: 'remove' });
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  const s = await st();
  assert.match(s.hf[0].body.prompt, /^Remove every person/);
  assert.equal(s.swaps.length, s0, '지우기는 얼굴 비교 검사 안 함');
  assert.doesNotMatch((await now(id)).note, /사람 바꾸기/);
  // 강하게 + 바꾸기: 강한 리뉴얼 지시문의 '사람 지움' 자리가 '사람 바꾸기'로
  const p2 = await lib('하이링크 게이트 이용 모습.jpg', { vision: FACE(), tags: ['하이링크', '게이트'] });
  const id2 = await drafted('E2E 게이트 안내', { cover: p2, pages: [{ role: 'problem', title: '게이트', body: '앱에서 바로' }, { role: 'cta', title: '지금 예약해 보세요', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08' });
  const r2 = await go(id2, { strength: 'strong' });
  assert.equal(r2.body.retouch.status, 'done', JSON.stringify(r2.body.retouch));
  const h = (await st()).hf[0].body.prompt;
  assert.match(h, /^Re-shoot this exact place/); assert.match(h, /Replace every person/); assert.doesNotMatch(h, /Remove any people/);
});

test('② 사진에 사람 허용(우리 회사) 꺼짐 = 예전처럼 얼굴 모자이크 · 켜면 면 배치는 얼굴 원본을 보정 대기(얼굴)로 → 보정본(사람 바꾸기)을 그 자리에 → 다시 그려도 원본 대신 보정본', async () => {
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed: { style: 'panel', templates: ['panel'], palette: { bg: '#162339', accent: '#1848D0' }, header: 'HI-LINK', contact: '문의 1555-2564 · hi-link.co.kr' } });
  P.face = await lib('하이링크 관리사무소 창구.jpg', { file: 'public/ads/meta-task-management-1080x1350.jpg', vision: FACE({ caption: '관리사무소 창구에서 입주민을 응대하는 직원' }), tags: ['하이링크', '글자없음', '관리사무소', '창구'], folder: '마케팅/시안 바탕' });
  // 꺼짐(기본): 얼굴 자리를 아는 사진은 예전처럼 그릴 때 얼굴을 가려서 씀 · 보정 대기(얼굴) 없음
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/auto')).settings.allow_generated_people, false);
  const off = await panelContent('관리사무소 창구 이야기');
  await ctx.owner.ok('POST', `/api/marketing/contents/${off}/visual`, {});
  const a = await now(off);
  assert.ok(!holdsIn(a).some((x) => x.why === 'face'), `꺼져 있으면 얼굴 보정 대기 없음 — ${JSON.stringify(holdsIn(a))}`);
  assert.ok(usedIn(a).includes(P.face), `꺼져 있으면 예전처럼 씀(그릴 때 얼굴 가림) — ${a.note}`);
  await sql`delete from mkt_versions where content_id = ${off}`; await sql`delete from mkt_contents where id = ${off}`;
  // 켬
  await ctx.owner.ok('PUT', '/api/marketing/auto', { allowGeneratedPeople: true });
  const id = await panelContent('관리사무소 창구 이야기');
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const b = await now(id);
  const fh = holdsIn(b).filter((x) => x.why === 'face');
  assert.deepEqual(fh.map((x) => x.id), [P.face], `얼굴 원본 = 보정 대기(얼굴) — ${JSON.stringify(holdsIn(b))} · ${b.note}`);
  assert.ok(!usedIn(b).includes(P.face), '원본은 안 씀');
  assert.match(b.note, /직원 얼굴/);
  const det = await ctx.owner.ok('GET', `/api/marketing/contents/${id}`);
  assert.match(JSON.stringify(det.photoRecord), /직원 얼굴이 보여 원본은 안 씀/);
  // [보정본으로 다시 만들기] — 보정 대기(얼굴) 원본을 사람 바꾸기 → 검사 통과 → 그 자리에
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08', anthropicReset: true });
  const r = await go(id);
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  const it = r.body.retouch.items.find((x) => x.src === P.face);
  assert.ok(it && /\(얼굴\)$/.test(it.where), JSON.stringify(r.body.retouch.items));
  assert.equal(it.method, 'swap_people'); assert.equal(it.hold, true);
  const c = await now(id);
  assert.ok(usedIn(c).includes(it.resultId), `보정본을 그 자리에 — ${JSON.stringify(c.quality)}`);
  assert.ok(!holdsIn(c).some((x) => x.id === P.face), '보정 대기 표시 지움');
  assert.match(c.note, /직원 얼굴을 다른 사람으로 바꾼 사본 1장을 비워 둔 자리\(보정 대기\)에 넣음/);
  // 새 글: 얼굴 원본은 사진 풀에서 빠지고(검사 통과 보정본이 있음) 보정본을 씀 — (같은 글 [다시 그리기]는 이미 쓴 사진을 피하므로 새 글로 봄)
  // '한 번 쓴 실사'로 빼지 않게: 이 글 + 앞 시험 글은 취소로(가짜 Higgsfield 결과는 모두 같은 그림 = 같은 지문이라 앞 시험 보정본이 쓰였으면 이것도 빠짐)
  await sql`update mkt_contents set status = 'canceled' where tenant = 'default'`;
  await sql`update library_files set vision = vision - 'sharp' - 'sharpMed' where id = ${it.resultId}`; // 가짜 Higgsfield 결과는 민무늬 그림이라 '흔들림'으로 빠짐 — 선명도 값만 지움
  const id2 = await panelContent('관리사무소 창구 이야기 둘째');
  await ctx.owner.ok('POST', `/api/marketing/contents/${id2}/visual`, {});
  const d = await now(id2);
  assert.ok(!usedIn(d).includes(P.face) && !holdsIn(d).some((x) => x.id === P.face), `원본 대신 보정본 — ${JSON.stringify(d.quality.pages)}`);
  assert.ok(usedIn(d).includes(it.resultId), `보정본 사용 — ${d.note}`);
  await ctx.owner.ok('PUT', '/api/marketing/auto', { allowGeneratedPeople: false });
});

test('③ 생성 사진 지시문: 사람 허용이면 실제 사람처럼(실존 인물·유명인 닮지 않게) · ④ 지어낸 후기 검사는 사람 허용과 상관없이 항상', async () => {
  await ctx.owner.ok('PUT', '/api/marketing/auto', { allowGeneratedPeople: true, leadDays: 3, remindHours: 72 });
  const brand = await ctx.owner.ok('POST', '/api/marketing/brands', { name: '바디랩' });
  const rule = await ctx.owner.ok('POST', '/api/marketing/auto/rules', { brandId: brand.id, channel: 'instagram', kind: 'feed', weekdays: [0, 1, 2, 3, 4, 5, 6], postTime: '23:00', topicHint: '가을 이벤트' });
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where rule_id = ${rule.id}`;
  const [c] = await sql`select id from mkt_contents where rule_id = ${rule.id} order by scheduled_at limit 1`;
  const body = '가을 맞이 이벤트를 안내합니다. 회원 후기: 운동이 정말 즐거워졌어요. 이번 주 토요일까지 방문하시면 상담해 드립니다.';
  await ctl({ anthropicReset: true, anthropicQueue: Array.from({ length: 4 }, () => say({ title: '가을 이벤트', body, brief: '현관 실사', why: '이번 주 주제', hooks: [], keyword: '' })) });
  await ctx.owner.ok('POST', `/api/marketing/auto/contents/${c.id}`, { action: 'regen' });
  const [row] = await sql`select quality from mkt_contents where id = ${c.id}`;
  assert.ok((row.quality.issues ?? []).includes('생성 인물·후기를 실제 고객처럼 씀'), `사람 허용이어도 후기 검사 — ${JSON.stringify(row.quality.issues)}`);
  const sys = (await st()).anthropic.map((x) => JSON.stringify(x.body.system)).find((x) => x.includes('회사 마케팅 담당 AI 비서'));
  assert.ok(sys?.includes('생성 인물을 실제 고객처럼 쓰지 않음'), '원고 지시문에도 항상');
  await ctx.owner.ok('PUT', '/api/marketing/auto', { allowGeneratedPeople: false });
});

test('데스크톱 질문 3(c1d60e88): 예전(pv 1) 보정본은 원본을 다시 읽은 설명도 봄 — 다른 업체 이름이 나오면 원본처럼 보정 대기 · [보정본으로 다시 만들기] 결과가 예전 보정본 자리에 들어감', async () => {
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed: { style: 'panel', templates: ['panel'], palette: { bg: '#162339', accent: '#1848D0' }, header: 'HI-LINK', contact: '문의 1555-2564 · hi-link.co.kr', hideBrands: true } });
  await sql`update mkt_contents set status = 'canceled' where tenant = 'default'`;
  const gate = await lib('하이링크 얼굴 출입 단말기.jpg', { file: 'public/ads/meta-collaboration-1080x1350.jpg', folder: '마케팅/시안 바탕', tags: ['하이링크', '글자없음', '얼굴', '출입'],
    vision: V({ caption: '얼굴 인식 출입 단말기', seen: 'Acme-X Face', text: 'little', brands: ['Acme'] }) });
  // 12/02 에 만든 예전 보정본: 그때 설명을 이어받아 다른 업체 이름 칸이 없음(원본은 오늘 다시 읽어 Acme 가 나옴)
  const old = await lib('하이링크 얼굴 출입 단말기 — AI 보정.jpg', { file: 'public/ads/meta-collaboration-1080x1350.jpg', folder: '마케팅/AI 보정', source: 'ai_retouch', tags: ['하이링크', '글자없음', '얼굴', '출입', 'AI 보정'],
    vision: V({ caption: '얼굴 인식 출입 단말기', retouched: true }), meta: { retouch: { from: gate, kind: 'image', method: 'premium_strong', model: 'x', estUsd: 0.08 } } });
  const id = await panelContent('카드 대신 얼굴 출입');
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const c = await now(id);
  assert.ok(!usedIn(c).includes(old) && !usedIn(c).includes(gate), `예전 보정본·원본 모두 원본으로 안 씀 — ${JSON.stringify({ v: c.quality.visual, p: c.quality.pages })}`);
  assert.ok(holdsIn(c).some((x) => x.id === old || x.id === gate), `보정 대기 — ${c.note}`);
  // 예전 보정본이 이미 장에 들어간 시안(12/02 판) → 보정하면 원본에서 다시 하고 그 자리에 새 보정본
  const id2 = await drafted('E2E 얼굴 출입 안내', { cover: P.empty, pages: [{ role: 'solution', title: '얼굴 출입', body: '카드 없이', photoId: old }, { role: 'cta', title: '문의', body: '' }] });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.08', anthropicReset: true });
  const r = await go(id2);
  assert.equal(r.body.retouch.status, 'done', JSON.stringify(r.body.retouch));
  const it = r.body.retouch.items.find((x) => x.src === gate);
  assert.ok(it, `예전 보정본 → 원본에서 다시 — ${JSON.stringify(r.body.retouch.items)}`);
  const d = await now(id2);
  assert.equal(d.quality.pages[0].photoId, it.resultId, '새 보정본이 예전 보정본 자리에');
});
