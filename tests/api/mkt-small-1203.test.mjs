// #174 데스크톱 12/03 19:20 — '시안 사진 후보에 원본 긴 변 1,600px 미만은 낮은 순위·표시, 같은 장면의 큰 원본이 있으면 그것 우선'
// (예: 카카오톡으로 줄여 받은 960×1280 사진과 같은 장면의 4032×3024 원본). 서버 계산(AI 호출 없음): 원본 크기(방향 맞춤)·같은 장면 지문(9×8 차이 해시)
// 구조 시험(가짜 AI 설명). 실제 운영 사진의 지문 일치는 운영 자료로 확인
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { BASE, FAKE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake, br; const P = {};
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const V = (o) => ({ caption: '매장 안 사진', scene: '매장 안 모습입니다.', tags: ['매장'], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', ...o });
/** 9×8 칸 밝기 무늬(장면) + 잔무늬(선명도) — up/down 은 지문이 정반대, zig/zag 도 정반대 */
const LV = { up: (r, c) => 40 + c * 20 + r * 3, down: (r, c) => 220 - c * 20 - r * 3, zig: (r, c) => 60 + ((r + c) % 2) * 120, zag: (r, c) => 60 + ((r + c + 1) % 2) * 120 };
async function scene(pat, w, h) {
  const noise = randomBytes(w * h); const b = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = Math.max(0, Math.min(255, LV[pat](Math.min(7, Math.floor((y * 8) / h)), Math.min(8, Math.floor((x * 9) / w))) + (noise[y * w + x] % 61) - 30));
    const i = (y * w + x) * 3; b[i] = v; b[i + 1] = v; b[i + 2] = v;
  }
  return sharp(b, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
}
let minutes = 90;
async function libFile(name, data) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, created_at)
    values ('default', 'marketing', '마케팅/사진', ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${[]}, now() - ${`${minutes--} minutes`}::interval) returning id`;
  const key = `lib/default/${f.id}/${name}`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const describe = async (id, answer) => { await ctl({ visionQueue: [answer] }); return ctx.owner.ok('POST', '/api/marketing/photos/describe', { ids: [id], redo: true }); };
const vis = async (id) => (await sql`select vision from library_files where id = ${id}`)[0].vision;
const dist = (a, b) => { let d = 0; for (let i = 0; i < 16; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } } return d; };
async function slot(brandId, title, { day = 3, ago = 1 } = {}) {
  const at = new Date(Date.now() + day * 864e5); at.setUTCHours(1, 0, 0, 0);
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produce_at)
    values ('default', ${brandId}, ${title}, 'instagram', 'feed', ${at}, 'draft', 0, ${ctx.ownerId}, true, now() - ${`${ago} minutes`}::interval) returning id`;
  return c.id;
}
const visual = async (id) => (await sql`select quality from mkt_contents where id = ${id}`)[0].quality?.visual ?? {};
const made = async (id) => (await sql`select current_version from mkt_contents where id = ${id}`)[0].current_version >= 1;

before(async () => {
  await resetDb(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { leadDays: 3, remindHours: 72, quietStart: 0, quietEnd: 0, autoHold: false });
  br = await ctx.owner.ok('POST', '/api/marketing/brands', { name: '크기짐' });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${br.id}`, { intro: '동네 헬스장', products: '1개월 회원권' });
  // 휴대폰 원본: 가로로 저장 + 방향 정보 6(세로로 돌려 보임) · 카카오톡 사본: 세로 720×960 으로 줄이고 방향 정보 없음(더 최근)
  const portrait = await scene('zig', 1800, 2400);
  P.orig = await libFile('크기짐 매장 러닝머신 원본.jpg', await sharp(portrait).rotate(270).withMetadata({ orientation: 6 }).jpeg({ quality: 92 }).toBuffer());
  P.kakao = await libFile('KakaoTalk_크기짐 매장 러닝머신.jpg', await sharp(portrait).resize(720, 960).jpeg({ quality: 85 }).toBuffer());
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('① 사진 설명 때 원본 크기(방향 맞춤)·같은 장면 지문 저장 — 카카오톡으로 줄인 사본과 원본의 지문이 같음', async () => {
  await describe(P.orig, V({ caption: '러닝머신이 놓인 매장 안', tags: ['러닝머신', '매장'] }));
  await describe(P.kakao, V({ caption: '러닝머신이 놓인 매장 안', tags: ['러닝머신', '매장'] }));
  const a = await vis(P.orig), b = await vis(P.kakao);
  assert.equal(a.w, 1800, JSON.stringify(a)); assert.equal(a.h, 2400, '방향 정보대로 세로');
  assert.equal(b.w, 720); assert.equal(b.h, 960);
  assert.match(a.ph, /^[0-9a-f]{16}$/); assert.match(b.ph, /^[0-9a-f]{16}$/);
  assert.ok(dist(a.ph, b.ph) <= 6, `같은 장면 지문 차이 ${dist(a.ph, b.ph)}`);
  assert.ok(a.sharp >= 40 && b.sharp >= 40, '선명도는 예전처럼');
  // 사진 AI 설명 목록(시안 사진 후보 화면)에도 크기가 감(화면이 '작은 원본 960px' 표시)
  const list = await ctx.owner.ok('GET', '/api/marketing/photos');
  assert.equal(list.items.find((x) => x.id === P.kakao)?.vision?.h, 960);
});

test('② 표지: 같은 장면의 큰 원본이 있으면 작은 사본(더 최근)은 고르지 않음', async () => {
  const c = await slot(br.id, '러닝머신 처음 쓰는 법', { ago: 5 });
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.equal((await visual(c)).photoId, P.orig, JSON.stringify(await visual(c)));
  const q = (await sql`select quality from mkt_contents where id = ${c}`)[0].quality;
  assert.ok(!JSON.stringify(q).includes(P.kakao), '카드 장에도 같은 장면의 작은 사본은 안 씀');
});

test('③ 큰 원본을 다른 글에 쓴 뒤에는 같은 장면의 작은 사본도 다시 안 씀(같은 사진 두 번 금지)', async () => {
  const c = await slot(br.id, '러닝머신 둘째 이야기', { day: 2, ago: 4 });
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.ok(await made(c), '글은 만들어짐');
  const v = await visual(c);
  assert.notEqual(v.photoId ?? null, P.kakao, JSON.stringify(v));
});

test('④ 작은 원본은 뒤로 — 같은 점수면 표지는 큰 사진(작은 사진이 더 최근이어도) · 남은 장에는 작은 사진도 씀 · 사진 기록에 표시', async () => {
  const b2 = await ctx.owner.ok('POST', '/api/marketing/brands', { name: '작은짐' });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${b2.id}`, { intro: '동네 헬스장', products: '1개월 회원권' });
  const big = await libFile('작은짐 매장 덤벨.jpg', await scene('up', 2000, 1500));
  const small = await libFile('작은짐 매장 덤벨 2.jpg', await scene('down', 960, 720)); // 다른 장면(지문 정반대) · 더 최근
  await describe(big, V({ caption: '덤벨이 놓인 매장', tags: ['덤벨', '매장'] }));
  await describe(small, V({ caption: '덤벨이 놓인 매장', tags: ['덤벨', '매장'] }));
  const c1 = await slot(b2.id, '덤벨 운동 시작하기', { ago: 3 });
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.equal((await visual(c1)).photoId, big, '같은 점수면 표지는 큰 사진');
  const q = (await sql`select quality from mkt_contents where id = ${c1}`)[0].quality;
  assert.ok((q.pages ?? []).some((p) => p.photoId === small), `남은 장에는 작은 사진도 씀(빼지는 않음) ${JSON.stringify(q.pages)}`);
  const det = await ctx.owner.ok('GET', `/api/marketing/contents/${c1}`);
  const row = (det.photoRecord ?? []).find((r) => r.id === small);
  assert.equal(row?.small, 960, JSON.stringify(det.photoRecord));
  assert.equal((det.photoRecord ?? []).find((r) => r.id === big)?.small, undefined);
});

test('⑤ 예전에 설명한 사진(크기 없음)은 정기 실행이 크기·지문만 채움 — AI 호출 없음·선명도·설명 그대로', async () => {
  const old = await libFile('크기짐 예전 사진.jpg', await scene('zag', 1200, 900));
  await sql`update library_files set vision = ${sql.json({ v: 1, at: new Date().toISOString(), ...V({ caption: '예전 설명' }), sharp: 77, sharpMed: 12 })} where id = ${old}`;
  const v0 = fake.state.vision.length;
  for (let i = 0; i < 20 && (await vis(old)).w === undefined; i++) {
    await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } });
    await new Promise((r) => setTimeout(r, 500));
  }
  const v = await vis(old);
  assert.equal(v.w, 1200, JSON.stringify(v)); assert.equal(v.h, 900); assert.match(v.ph, /^[0-9a-f]{16}$/);
  assert.equal(v.sharp, 77, '선명도는 다시 재지 않음'); assert.equal(v.caption, '예전 설명');
  assert.equal(fake.state.vision.length, v0, 'AI 사진 설명은 다시 부르지 않음');
});
