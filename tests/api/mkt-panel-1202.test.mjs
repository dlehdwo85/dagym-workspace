// 12/02 대표 '둘 다 진행' ① — 12/01 디자인 시안(docs/handoff/design-ref/hilink-feed-1201) '면 배치': 브랜드 키트에서 '면 배치형'을 고른 브랜드의 자동 피드는
// 표지 = 진한 면 + 머리말 알약 + 큰 제목 + 둥근 사진 칸, 2장부터 = 사진 칸 장(앞 2장까지) · 말풍선 장 · 비교 장(left·right) · 문의 띠 장 — 흐린 사진 바탕 없음, 사진 없는 장도 빼지 않음.
// 다른 브랜드(키트를 안 고름)는 예전 그대로. 구조 시험(가짜 AI·시험 저장소) — 실제 모양은 PANEL_SHOTS 폴더에 그림을 남겨 눈으로 봄
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const UP = path.join(tmpdir(), 'workos-test', 'uploads');
const V = (o = {}) => ({ v: 1, at: new Date().toISOString(), caption: '시설 사진', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', ...o });
async function lib(name, file) {
  const data = await sharp(await readFile(file)).resize(1200, 900, { fit: 'cover' }).jpeg().toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision, tags)
    values ('default', 'marketing', '마케팅/시안 바탕', ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${sql.json(V())}, ${['글자없음', '하이링크']}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(UP, key)), { recursive: true }); await writeFile(path.join(UP, key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
async function content(title, brand, pages, card) {
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${brand}, ${sql.json({ passed: true, issues: [], pages, card })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${`${title}\n헬스장 카드 분실, 이번 주에도 창구로 옵니다.`}, ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
const PAGES = [
  { role: 'problem', title: '월요일 아침 관리사무소 창구', body: '헬스장 카드를 잃어버렸다는 입주민이 이번 주에만 세 번째입니다.' },
  { role: 'problem', title: '“카드를 잃어버렸어요.”', body: '새로 만들어 드리면 끝날까요? 분실 카드는 먼저 정지해야 합니다. 새 카드 발급과 등록이 또 남습니다.' },
  { role: 'solution', title: '무엇이 달라질까요', body: '관리사무소는 권한 정리가 단순해집니다' },
  { role: 'cta', title: '아닙니다.', body: '단지 상황에 맞게 함께 쓸 수 있습니다' },
];
const CARD = { kicker: '관리사무소 이야기', points: ['안면인식', '카드', 'QR'], left: '카드 출입', right: '얼굴 출입', keyword: '카드 대신 얼굴 출입', period: '', prices: [] };

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { quietStart: 0, quietEnd: 0 });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '하이링크' })).id;
  P.plain = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '바디랩' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { feed: { style: 'panel', templates: ['panel'], palette: { bg: '#162339', accent: '#1848D0' }, header: 'HI-LINK', contact: '문의 1555-2564 · hi-link.co.kr' } });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.plain}`, { feed: { templates: ['title', 'photo_dim'] } });
  P.gate = await lib('하이링크 얼굴 출입 게이트.jpg', 'public/ads/meta-collaboration-1080x1350.jpg');
  P.desk = await lib('하이링크 관리사무소 창구.jpg', 'public/ads/meta-task-management-1080x1350.jpg');
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('면 배치형 키트: 표지 = panel 틀(사진 칸) · 2장부터 사진 칸 장·말풍선 장·비교 장·문의 띠 장 · 흐린 사진 바탕 없음 · 사진 없는 장도 그대로', async () => {
  const kit = await ctx.owner.ok('GET', '/api/marketing/auto');
  assert.ok(JSON.stringify(kit).includes('면 배치형'), '스타일 목록에 면 배치형');
  const id = await content('헬스장 카드 대신 얼굴 출입', P.brand, PAGES, CARD);
  const r = await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  assert.equal(r.version, 2);
  const [c] = await sql`select c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`;
  assert.equal(c.quality.visual.template, 'panel', JSON.stringify(c.quality.visual));
  assert.equal(c.media_ids.length, 5, `표지 + 4장(사진 없는 장도 뺴지 않음) — ${c.note}`);
  assert.ok(c.quality.pages.every((p) => !p.back), '흐린 사진 바탕 없음');
  assert.ok(c.quality.pages.filter((p) => p.photoId).length <= 2, '사진 칸은 앞 2장까지');
  const files = await sql`select id::text, storage_key, description from library_files where id = any(${c.media_ids}::uuid[])`;
  const by = new Map(files.map((f) => [f.id, f]));
  for (const id2 of c.media_ids) {
    const m = await sharp(path.join(UP, by.get(id2).storage_key)).metadata();
    assert.deepEqual([m.width, m.height], [1080, 1350]);
  }
  if (process.env.PANEL_SHOTS) { await mkdir(process.env.PANEL_SHOTS, { recursive: true }); for (const [k, id2] of c.media_ids.entries()) await copyFile(path.join(UP, by.get(id2).storage_key), path.join(process.env.PANEL_SHOTS, `panel-${k + 1}.jpg`)); }
  // 같은 글을 면 배치 안 고른 브랜드로: 예전 틀(제목형·사진 덧칠형) 그대로
  const id3 = await content('헬스장 카드 대신 얼굴 출입 (다른 브랜드)', P.plain, PAGES, CARD);
  await sql`update mkt_settings set plain_fill = true where tenant = 'default'`;
  await ctx.owner.ok('POST', `/api/marketing/contents/${id3}/visual`, {});
  const [d] = await sql`select quality from mkt_contents where id = ${id3}`;
  assert.notEqual(d.quality.visual.template, 'panel');
  await sql`update mkt_settings set plain_fill = false where tenant = 'default'`;
});
