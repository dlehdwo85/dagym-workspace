// #224(데스크톱 12/05 #223 운영 확인 — 시안 3건에 '사진만 바꿔 주세요, 글은 그대로'를 남겼는데 고른 사진 0장·글도 바뀜 · 사진 화면 최근 60장뿐 · 팀 자료 404):
// ① 키트 장면 규칙(현장·시설 사진 안 씀 — 출입·업무 장면만)이어도 사람이 [광고에 씀]으로 고른 사진은 표지에 씀 · 고르지 않은 같은 사진은 안 씀
// ② 사진만 바꾸라는 요청(글은 그대로) = 글을 다시 쓰지 않음(AI 호출 없음·본문 그대로) · 바꿀 사진이 없으면 반영 확인에 까닭(고른 사진을 못 쓴 까닭)
// ③ 사진 AI 설명 목록: 검색·폴더·거르기·쪽 넘기기 · '광고에 씀' 숫자는 상한 없이 전체 · 브랜드가 둘 이상인 회사에서 브랜드 이름 없는 고른 사진 = 표시·거르기·브랜드 지정
// ④ 팀 자료 [광고에 씀] = 400 + 까닭(회사 전체로 바꾸라는 안내) · 다른 회사 사진 = 404(있는지도 안 알림)
// 구조 시험(가짜 AI) — 실제 운영 사진·시안은 데스크톱이 운영에서 확인. 이름은 모두 지어낸 이름
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FAKE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const CARD = { kicker: '소식', kickerAlts: [], points: [], left: '', right: '', keyword: '', period: '', prices: [] };
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '실내 사진', scene: '실내 모습입니다.', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', pose: 'none', facing: 'none', light: 'bright', ...o });
let minutes = 500;
async function lib(name, cap, { tenant = 'default', folder = '마케팅/사진', tags = [], vision = {}, scope = 'company', by = null, file = true } = {}) {
  const data = await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 60 + (minutes % 120), g: 110, b: 140 } } }).jpeg().toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision, scope, created_at)
    values (${tenant}, 'marketing', ${folder}, ${name}, ${name}, 'image/jpeg', ${data.length}, ${by ?? ctx.ownerId}, 'ready', 'upload', ${tags}, ${sql.json(V({ caption: cap, scene: `${cap}입니다.`, ...vision }))},
      ${scope}, now() - ${`${minutes--} minutes`}::interval) returning id`;
  if (file) {
    const key = `lib/${tenant}/${f.id}/${name}`;
    await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
    await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
    await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  }
  return f.id;
}
async function slot(brand, title) {
  const at = new Date(Date.now() + 5 * 864e5); at.setUTCHours(4, 0, 0, 0);
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produce_at, is_test, cross_channels, mode)
    values ('default', ${brand}, ${title}, 'instagram', 'feed', ${at}, 'draft', 0, ${ctx.ownerId}, true, now() - interval '1 minute', false, ${[]}, 'content') returning id`;
  return c.id;
}
const cur = async (id) => (await sql`select c.status, c.current_version, c.quality, v.body, v.media_ids, v.revision from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const SLIDES = (cover) => [{ role: 'cover', title: cover, body: '' }, { role: 'problem', title: '쉴 곳이 없던 로비', body: '기다리는 자리가 모자랐어요' }, { role: 'solution', title: '라운지를 새로', body: '소파와 테이블을 들였어요' },
  { role: 'cta', title: '들러 보세요', body: '문의 032-111-2222' }];
async function produce(id, title) {
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where tenant = 'default' and status = 'draft' and produced_at is null and id <> ${id}`;
  await ctl({ anthropicReset: true, anthropicQueue: [say({ title, body: `${title}\n가볍게 들러 보세요.\n문의 032-111-2222`, brief: '', why: '', hooks: [], keyword: '', card: CARD, slides: SLIDES(title) })] });
  const run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.ok(run.produced.some((p) => p.id === id && !p.error), JSON.stringify(run.produced));
  return cur(id);
}

before(async () => {
  await resetDb(); fake = await startFakeGoogle(); srv = await startServer({ MKT_PHOTO_PICK: 'approved' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', leadDays: 3, quietStart: 0, quietEnd: 0, autoHold: false });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '장면짐' })).id;
  P.other = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '다른짐' })).id; // 브랜드 둘 → 이 브랜드 이름이 든 사진만(엄격)
  for (const b of [P.brand, P.other]) await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${b}`, { intro: '동네 운동 공간', products: '1개월 회원권', facts: { phone: '032-111-2222' } });
  // 하이링크식 키트: 실사는 출입·업무 장면만(현장·시설 사진 안 씀)
  await sql`update mkt_brands set video = coalesce(video, '{}'::jsonb) || '{"photoSource":"scenes"}'::jsonb where id = ${P.brand}`;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('#224 ① 키트 장면 규칙이어도 사람이 [광고에 씀]으로 고른 사진은 표지에 씀', async () => {
  P.lounge = await lib('장면짐 라운지 소파.jpg', '라운지 소파와 낮은 테이블', { tags: ['장면짐', '광고사용'] });
  P.loungeNo = await lib('장면짐 라운지 창가.jpg', '라운지 창가 의자', { tags: ['장면짐'] }); // 고르지 않음 — 안 씀
  const id = await slot(P.brand, '장면짐 라운지 새 단장');
  const c = await produce(id, '장면짐 라운지 새 단장');
  P.a = id;
  assert.equal(c.quality.visual.photoId, P.lounge, `고른 사진이 표지(장면 규칙과 상관없이) — ${JSON.stringify(c.quality.visual)}`);
  const d = await ctx.owner.ok('GET', `/api/marketing/contents/${id}`);
  const cover = d.photoRecord.find((r) => r.where === '표지');
  assert.equal(cover.id, P.lounge);
  assert.ok(!JSON.stringify(c.quality).includes(P.loungeNo), '고르지 않은 사진은 안 씀');
  // 사진 AI 설명 숫자: 장면 규칙 브랜드도 고른 사진은 '쓸 수 있는 사진'으로 셈
  const ph = await ctx.owner.ok('GET', '/api/marketing/photos');
  const b = ph.brands.list.find((x) => x.id === P.brand);
  assert.ok(b && b.photos >= 1, JSON.stringify(ph.brands));
});

test('#224 ② 사진만 바꾸라는 요청 = 글은 그대로(다시 쓰지 않음) · 바꿀 사진이 없으면 까닭', async () => {
  const before = await cur(P.a);
  await ctl({ anthropicReset: true, anthropicQueue: [] });
  const n0 = fake.state.anthropic.length; // anthropicReset 은 줄만 비움(호출 기록은 남음)
  const r = await ctx.owner.ok('POST', `/api/marketing/contents/${P.a}/decide`, { version: before.current_version, decision: 'changes', comment: '표지 사진만 다른 걸로 바꿔 주세요, 글은 그대로 두세요' });
  assert.ok(r.revision && !r.revision.error, JSON.stringify(r));
  const after = await cur(P.a);
  assert.equal(after.current_version, before.current_version + 1, '새 버전 1개');
  assert.equal(after.body, before.body, '본문 그대로');
  assert.equal(fake.state.anthropic.length, n0, '글을 다시 쓰는 AI 호출 없음');
  const chk = after.revision?.check;
  assert.ok(chk, JSON.stringify(after.revision));
  assert.ok(!/글이 바뀌지 않음/.test(chk.detail ?? ''), `사진만 바꾸라는 요청에 '글이 바뀌지 않음'을 걸지 않음 — ${chk.detail}`);
  assert.match(chk.detail, /바꿀 바탕 사진이 없어 같은 바탕으로 다시 그림 — (고른 사진 1장|광고에 쓸 사진)/, chk.detail);
  assert.notEqual(after.quality.visual.photoId ?? null, P.lounge, '써 본 사진은 다시 안 씀');
});

test('#224 ③ 사진 목록: 검색·폴더·거르기·쪽 넘기기 · 광고에 씀 숫자는 전체 · 브랜드 이름 없는 고른 사진', async () => {
  for (let k = 1; k <= 64; k++) await lib(`장면짐 묶음 ${k}.jpg`, `라운지 묶음 사진 ${k}`, { folder: '마케팅/사진/묶음', tags: ['장면짐', '광고사용'], file: false });
  P.noName = await lib('이름없는 기구.jpg', '덤벨 선반', { tags: ['광고사용'], file: false });
  const all = await ctx.owner.ok('GET', '/api/marketing/photos');
  assert.ok(all.total >= 67, `전체 ${all.total}`);
  assert.equal(all.items.length, 60, '한 쪽 60장');
  assert.ok(all.ad >= 66, `광고에 씀 숫자는 상한 없이(${all.ad})`);
  assert.ok(all.folders.some((f) => f.folder === '마케팅/사진/묶음' && f.n === 64), JSON.stringify(all.folders.slice(0, 5)));
  const p2 = await ctx.owner.ok('GET', '/api/marketing/photos?offset=60');
  assert.equal(p2.items.length, all.total - 60, '두 번째 쪽 = 나머지');
  assert.equal(new Set([...all.items, ...p2.items].map((x) => x.id)).size, all.total, '쪽끼리 겹치지 않음');
  const fo = await ctx.owner.ok('GET', `/api/marketing/photos?folder=${encodeURIComponent('마케팅/사진/묶음')}&limit=200`);
  assert.deepEqual([fo.shown, fo.items.length], [64, 64]);
  assert.equal(fo.total, all.total, '전체 숫자는 거르기와 상관없이');
  const q = await ctx.owner.ok('GET', `/api/marketing/photos?q=${encodeURIComponent('덤벨')}`);
  assert.deepEqual(q.items.map((x) => x.id), [P.noName]);
  const notad = await ctx.owner.ok('GET', '/api/marketing/photos?only=notad');
  assert.ok(notad.items.length >= 1 && notad.items.every((x) => !x.ad), '광고에 안 쓰는 사진만');
  // 브랜드 이름 없는 고른 사진 = 표시 · 거르기 · 브랜드 지정하면 풀림
  const nb = await ctx.owner.ok('GET', '/api/marketing/photos?only=nobrand');
  assert.deepEqual(nb.items.map((x) => x.id), [P.noName], JSON.stringify(nb.items.map((x) => x.title)));
  assert.equal(nb.noBrand, 1);
  assert.deepEqual(nb.brandList.map((b) => b.name).sort(), ['다른짐', '장면짐']);
  const named = all.items.find((x) => x.title.startsWith('장면짐 묶음'));
  assert.deepEqual([named.brands, named.noBrand], [['장면짐'], false]);
  await ctx.owner.ok('POST', '/api/marketing/photos/assign', { ids: [P.noName], brandId: P.brand });
  const nb2 = await ctx.owner.ok('GET', '/api/marketing/photos?only=nobrand');
  assert.deepEqual([nb2.items.length, nb2.noBrand], [0, 0]);
  assert.equal((await ctx.owner.req('GET', '/api/marketing/photos?only=nope')).status, 400, '모르는 거르기 = 400');
});

test('#224 ④ 팀 자료 [광고에 씀] = 400 + 까닭 · 다른 회사 사진 = 404', async () => {
  const [team] = await sql`select id from teams where tenant = 'default' limit 1`;
  P.team = await lib('장면짐 팀 사진.jpg', '라운지 테이블', { scope: 'team', file: false });
  if (team) await sql`update library_files set team_id = ${team.id} where id = ${P.team}`;
  const r = await ctx.owner.req('PATCH', `/api/marketing/photos/${P.team}`, { ad: true });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.match(r.body.error.message, /팀 자료라 광고 사진 후보에 넣지 않습니다 — 자료실에서 공개 범위를 「회사 전체」로 바꾼 뒤/);
  await sql`insert into tenants (id, name) values ('t_224', '남의회사224') on conflict do nothing`;
  const [u] = await sql`insert into users (email, name, role, status, tenant) values ('boss@t224.test', '남대표', 'owner', 'active', 't_224') returning id`;
  const theirs = await lib('남의 사진.jpg', '남의 라운지', { tenant: 't_224', by: u.id, file: false });
  const o = await ctx.owner.req('PATCH', `/api/marketing/photos/${theirs}`, { ad: true });
  assert.equal(o.status, 404, '다른 회사 사진은 있는지도 안 알림');
  assert.ok(!JSON.stringify(o.body).includes('남의'), '이름도 안 보임');
  // 회사 전체로 바꾸면 [광고에 씀]이 됨
  await sql`update library_files set scope = 'company', team_id = null where id = ${P.team}`;
  await ctx.owner.ok('PATCH', `/api/marketing/photos/${P.team}`, { ad: true });
  const [t] = await sql`select tags from library_files where id = ${P.team}`;
  assert.ok(t.tags.includes('광고사용'), JSON.stringify(t.tags));
});
