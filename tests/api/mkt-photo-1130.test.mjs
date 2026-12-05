// 대표 11/30 B·C·G(데스크톱 전달): G 한 번 시안·게시에 쓴 실사는 다른 글에 다시 안 씀(휴지통 글은 셈에서 뺌) · 쓴 사진이 바닥나면 조용히 다시 쓰지 않고 '사진 모자람'
// B 카드가 모자라면 시안에 무엇이 모자란지(뺀 장 글·안 쓴 실사 수) · 자료 요청에 필요한 장면 · C 브랜드별 실사 재고(쓸 수 있는·안 쓴) 자동화 화면 숫자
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
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const CARD = { kicker: '소식', kickerAlts: [], points: [], left: '', right: '', keyword: '', period: '', prices: [] };
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', pose: 'none', facing: 'none', light: 'bright', ...o });
async function lib(name, vision, shade) {
  const data = await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 60 + shade * 25, g: 110, b: 150 - shade * 15 } } })
    .composite([{ input: { create: { width: 1200, height: 700, channels: 3, background: { r: 200, g: 200 - shade * 10, b: 190 } } }, left: 0, top: 0 }]).jpeg({ quality: 92 }).toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision)
    values ('default', 'marketing', '마케팅/사진', ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${sql.json(vision)}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
async function slot(title, days) {
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, scheduled_at, status, current_version, created_by, kind, auto, produce_at, is_test, cross_channels, mode)
    values ('default', ${P.brand}, ${title}, 'instagram', now() + make_interval(days => ${days}), 'draft', 0, ${ctx.ownerId}, 'feed', true, now(), false, ${[]}, 'content') returning id`;
  return c.id;
}
const cur = async (id) => (await sql`select c.status, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const SLIDES = [{ role: 'cover', title: '아침 운동', body: '' }, { role: 'problem', title: '러닝머신 자리 넉넉', body: '러닝머신이 여유 있어요' },
  { role: 'solution', title: '샤워실 늘 깨끗', body: '샤워실은 매일 정리해요' }, { role: 'proof', title: '넓은 기구 공간', body: '기구 사이가 넓어요' }, { role: 'cta', title: '문의', body: '문의 032-111-2222' }];
const draft = (t) => say({ title: t, body: `${t}\n아침에 가볍게 들러 보세요.\n문의 032-111-2222`, brief: '실사', why: '', hooks: [], keyword: '운동', card: CARD, slides: SLIDES });
const used = (c) => [c.quality.visual?.photoId, ...(c.quality.visual?.photoIds ?? []), ...(c.quality.pages ?? []).map((p) => p.photoId)].filter(Boolean);
async function produce(id, t) {
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where tenant = 'default' and status = 'draft' and produced_at is null and id <> ${id}`;
  await sql`update mkt_contents set produce_at = now() where id = ${id}`;
  await ctl({ anthropicReset: true, anthropicQueue: [draft(t), draft(t)] });
  const run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.ok(run.produced.some((p) => p.id === id && !p.error), JSON.stringify(run.produced));
  return cur(id);
}
const stock = async () => (await ctx.owner.ok('GET', '/api/marketing/auto')).brands.find((b) => b.id === P.brand).stock;

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', quietStart: 0, quietEnd: 0, leadDays: 3, autoHold: false, photoGen: false });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '반복짐' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { intro: '동네 헬스장', products: '1개월 회원권', facts: { phone: '032-111-2222' } });
  P.photos = [
    await lib('반복짐 입구 전경.jpg', V({ caption: '밝은 입구 전경', tags: ['입구', '전경'] }), 0),
    await lib('반복짐 러닝머신.jpg', V({ caption: '러닝머신이 줄지어 있음', tags: ['러닝머신'] }), 1),
    await lib('반복짐 샤워실.jpg', V({ caption: '깨끗한 샤워실', tags: ['샤워실'] }), 2),
    await lib('반복짐 기구 공간.jpg', V({ caption: '넓은 기구 공간', tags: ['기구', '공간'] }), 3),
  ];
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('G·C 첫 글이 쓴 실사는 다음 글에 다시 안 씀 · 자동화 화면 재고 숫자(쓸 수 있는 · 안 쓴)', async () => {
  const s0 = await stock();
  assert.deepEqual(s0, { usable: 4, unused: 4 });
  const a = await produce(await slot('반복짐 아침 운동', 3), '아침 운동');
  const ua = used(a);
  assert.ok(ua.length >= 2, `첫 글이 실사를 씀: ${JSON.stringify(ua)}`);
  const s1 = await stock();
  assert.deepEqual(s1, { usable: 4, unused: 4 - new Set(ua).size }, '쓴 만큼 안 쓴 수가 줄어듦');
  P.a = a; P.ua = ua;
  const b = await produce(await slot('반복짐 저녁 운동', 4), '저녁 운동');
  const ub = used(b);
  assert.deepEqual(ub.filter((x) => ua.includes(x)), [], `다른 글에 쓴 실사를 다시 안 씀: a=${JSON.stringify(ua)} b=${JSON.stringify(ub)}`);
  P.b = b;
});

// #235(대표 12/05 저녁): 맞는 실사가 없는 장은 빼지 않고 브랜드 색 글 카드로 — 장 수는 그대로, 판 메모에 '글 카드 n장', 자료 요청에 필요한 장면
test('B 쓸 실사가 바닥나면 다시 쓰지 않고 그 장은 글 카드로(빼지 않음) · 판 메모 글 카드 수 · 자료 요청에 필요한 장면', async () => {
  const id = await slot('반복짐 주말 운동', 5);
  const c = await produce(id, '주말 운동');
  const uc = used(c);
  assert.deepEqual(uc.filter((x) => [...P.ua, ...used(P.b)].includes(x)), [], '앞 글들 사진 안 씀');
  const pages = c.quality.pages ?? [];
  assert.ok(pages.length >= 3 && pages.some((p) => p.card && !p.photoId), `빼지 않고 글 카드 — ${JSON.stringify(pages.map((p) => [p.role, !!p.photoId, !!p.card]))}`);
  assert.equal(c.media_ids.length, 1 + pages.length, '표지 + 장 그대로');
  assert.ok(!(c.quality.issues ?? []).some((x) => x.startsWith('사진 모자람 — ')), JSON.stringify(c.quality.issues));
  assert.match(c.note, /글 카드 \d장/); assert.doesNotMatch(c.note, /사진 없는 장 \d장 뺌/);
  const [m] = await sql`select detail from mkt_material_requests where brand_id = ${P.brand} and status = 'requested' order by created_at desc limit 1`;
  assert.match(m?.detail ?? '', /글 카드로 그렸습니다 — 필요한 장면: 「/);
});

test('G 휴지통에 넣은 글이 쓴 사진은 다시 쓸 수 있음(재고에 돌아옴)', async () => {
  const before = await stock();
  const [row] = await sql`select id from mkt_contents where title like '%아침 운동%' and brand_id = ${P.brand} limit 1`;
  await sql`update mkt_contents set status = 'canceled' where id = ${row.id}`;
  const after = await stock();
  assert.ok(after.unused > before.unused, `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
});
