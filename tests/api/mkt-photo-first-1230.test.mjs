// 12/30(대표 '22건 전부' — 다짐·하이링크·바디랩 글이 사진 없는 장면으로 쓰여 승인함까지 못 감 · 하이링크 04e8e706 은 하루 100번쯤 다시 그림)
// ① 인스타 피드 원고 재료 = 주제와 맞는 사진 목록(최근에 올린 순서가 아니라) + '사진 먼저' 안내 · 이미 다른 글에 쓴 사진은 목록에서 빠짐 · '앱 화면 캡처만' 브랜드는 예전처럼 실사 목록 없음
// ② 정기 '시안 다시 그리기': 뒤쪽 사진만 바꾼 판은 그 자리에서 검사 끝(rv 8) — 사진이 또 안 맞아도 되풀이하지 않음
// 구조 시험(가짜 AI). 실제 원고가 사진에 맞게 나오는지는 운영에서
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FAKE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake, br; const P = {};
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '실내 사진', scene: '실내 모습입니다.', tags: ['실내'], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', ...o });
let minutes = 90;
async function libFile(name, vision) {
  const w = 320, h = 240; const data = await sharp(randomBytes(w * h * 3), { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision, created_at)
    values ('default', 'marketing', '마케팅/사진', ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${[]}, ${sql.json(vision)}, now() - ${`${minutes--} minutes`}::interval) returning id`;
  const key = `lib/default/${f.id}/${name}`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
async function slot(brandId, title, kind = 'feed') {
  const at = new Date(Date.now() + 3 * 864e5); at.setUTCHours(1, 0, 0, 0);
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produce_at)
    values ('default', ${brandId}, ${title}, 'instagram', ${kind}, ${at}, 'draft', 0, ${ctx.ownerId}, true, now() - interval '1 minute') returning id`;
  return c.id;
}
const feedReq = () => fake.state.anthropic.filter((x) => JSON.stringify(x.body).includes('인스타그램 피드 캡션'));
const lastUser = (n0) => fake.state.anthropic.slice(n0).map((x) => String(x.body.messages?.[0]?.content ?? '')).find((t) => t.includes('상담실 미리 보기') && t.includes('쓸 수 있는 실사 사진')) ?? '';
const draft = say({ title: '골프 타석 안내', body: '골프 타석이 비어 있는 시간을 알려 드립니다.\n평일 오전이 한가합니다.\n문의 032-111-2222', brief: '', why: '', aim: { who: '', what: '', act: '' }, hooks: [], keyword: '골프', card: {},
  slides: [{ role: 'cover', title: '골프 타석 안내', body: '', see: '골프 타석' }, { role: 'solution', title: '평일 오전', body: '한가한 시간입니다', see: '골프 타석' }, { role: 'cta', title: '문의', body: '전화로 물어보세요', see: '' }] });

before(async () => {
  await resetDb(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { leadDays: 3, remindHours: 72, quietStart: 0, quietEnd: 0, autoHold: false });
  br = await ctx.owner.ok('POST', '/api/marketing/brands', { name: '사진먼저짐' });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${br.id}`, { intro: '아파트 커뮤니티 운영', products: '위탁운영' });
  P.golfUsed = await libFile('사진먼저짐 골프 타석 1.jpg', V({ caption: '골프 타석이 줄지어 있는 연습장', scene: '골프 타석 세 칸이 보입니다.', tags: ['골프', '타석'] }));
  P.golf = await libFile('사진먼저짐 골프 타석 2.jpg', V({ caption: '골프 타석과 초록 매트', scene: '골프 타석 하나가 가까이 보입니다.', tags: ['골프', '타석'] }));
  P.talk = await libFile('사진먼저짐 상담실.jpg', V({ caption: '상담 테이블이 놓인 상담실', scene: '상담 테이블과 의자가 보입니다.', tags: ['상담', '상담실'] }));
  for (let k = 1; k <= 9; k++) await libFile(`사진먼저짐 복도 ${k}.jpg`, V({ caption: `복도 장면 ${k}`, scene: `복도 ${k}의 모습입니다.`, tags: ['복도'] })); // 더 최근 9장 — 예전엔 이 가운데 8장만 원고에 감
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('① 피드 원고 재료: 주제와 맞는 사진 먼저(최근 순 아님) · 다른 글에 쓴 사진은 빠짐 · 사진 먼저 안내', async () => {
  const [o] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by, auto)
    values ('default', ${br.id}, '지난 글', 'instagram', 'feed', now() + interval '1 day', 'pending', 1, ${ctx.ownerId}, true) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${o.id}, 1, '지난 글', ${[P.golfUsed]}, '', ${ctx.ownerId})`;
  await slot(br.id, '골프 타석은 언제 비어 있나요');
  await ctl({ anthropicReset: true, anthropicQueue: [draft] });
  const n0 = feedReq().length;
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const req = feedReq()[n0]; assert.ok(req, '피드 원고 요청');
  const user = String(req.body.messages[0].content);
  assert.match(user, /쓸 수 있는 실사 사진/); assert.match(user, /사진 먼저:/);
  assert.ok(user.includes('골프 타석과 초록 매트'), user);
  assert.ok(!user.includes('골프 타석이 줄지어 있는 연습장'), '다른 글에 쓴 사진은 목록에 없음');
  assert.ok(!user.includes('복도 장면'), '최근에 올린 상관없는 사진은 목록에 없음');
  // 스토리도 같은 방식 — 먼저 올린 상담실 사진(주제)만, 최근 복도 사진은 아님
  await slot(br.id, '상담실 미리 보기', 'story');
  await ctl({ anthropicReset: true });
  const n1 = fake.state.anthropic.length;
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const st = lastUser(n1); assert.match(st, /사진 먼저:/, st); assert.ok(st.includes('상담 테이블이 놓인 상담실') && !st.includes('복도 장면'), st);
});

test('① 앱 화면 캡처만 쓰는 브랜드는 예전처럼 실사 목록 없음', async () => {
  const s = await ctx.owner.ok('POST', '/api/marketing/brands', { name: '화면만앱' });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${s.id}`, { intro: '업무 앱', products: '업무 앱', video: { photoSource: 'screen' } });
  const cap = await libFile('화면만앱 골프 타석 예약 화면.jpg', V({ caption: '골프 타석 예약 화면 캡처', scene: '예약 화면입니다.', tags: ['골프', '예약'], kind: 'screen' }));
  await sql`update library_files set folder = '마케팅/영상 화면 캡처' where id = ${cap}`;
  await slot(s.id, '골프 타석 예약을 앱에서');
  await ctl({ anthropicReset: true, anthropicQueue: [draft] });
  const n0 = feedReq().length;
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const user = String(feedReq()[n0]?.body.messages[0].content ?? ''); assert.ok(user);
  assert.ok(!/사진 먼저:/.test(user) && !/쓸 수 있는 실사 사진[^\n]*\n[^\n]*예약 화면 캡처/.test(user), user);
});

test('② 정기 다시 그리기: 뒤쪽 사진만 바꾼 판은 바로 검사 끝(rv 8) — 바꾼 사진이 또 안 맞고 남은 사진이 있어도 되풀이하지 않음', async () => {
  const b = await ctx.owner.ok('POST', '/api/marketing/brands', { name: '되풀이짐' });
  const mk = (n, caption, tags, sharpness) => libFile(n, V({ caption, scene: caption + '입니다.', tags, sharp: sharpness, sharpMed: sharpness }));
  const coverPh = await mk('되풀이짐 매장 입구.jpg', '매장 입구', ['입구'], 200);
  const shaky = await mk('되풀이짐 스트레칭 1.jpg', '스트레칭 하는 공간', ['스트레칭'], 5);
  const s2 = await mk('되풀이짐 스트레칭 2.jpg', '스트레칭 매트가 깔린 공간', ['스트레칭', '매트'], 200);
  const s3 = await mk('되풀이짐 스트레칭 3.jpg', '스트레칭 밴드가 걸린 공간', ['스트레칭', '밴드'], 200);
  const cover = await libFile('되풀이짐 블로그 표지.jpg', V({}));
  await sql`update library_files set source = 'ai', folder = '마케팅/자동 시안', meta = ${sql.json({ photoId: coverPh })} where id = ${cover}`;
  const body = '스트레칭 공간을 소개합니다.\n\n[사진 1] 스트레칭 하는 공간\n\n스트레칭 자리가 넉넉합니다.';
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by, auto, quality)
    values ('default', ${b.id}, '스트레칭 공간 소개', 'blog', 'blog', now() + interval '2 days', 'pending', 1, ${ctx.ownerId}, true, ${sql.json({ visual: { by: 'server', fileId: cover, photoId: coverPh, rv: 5, tried: [coverPh] } })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${body}, ${[cover, shaky]}, '시안 자동 그리기', ${ctx.ownerId})`;
  const cur = async () => (await sql`select c.current_version, c.quality, v.media_ids from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${c.id}`)[0];
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const a = await cur();
  assert.equal(a.current_version, 2, JSON.stringify(a.quality)); assert.ok([s2, s3].includes(a.media_ids[1]), '맞는 다른 사진으로 바꿈');
  assert.equal(a.quality.visual.rv, 8, '뒤쪽만 바꾼 판은 바로 검사 끝');
  // 바꾼 사진이 나중에 '흔들림'으로 판정돼도(예전엔 rv 5 라 정기 실행마다 새 판) 정기 실행이 다시 그리지 않음 — 사람이 봄
  await sql`update library_files set vision = vision || '{"sharp":5,"sharpMed":5}'::jsonb where id = ${a.media_ids[1]}`;
  for (let k = 0; k < 3; k++) await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.equal((await cur()).current_version, 2, '되풀이하지 않음');
});

test('② 표지를 다시 그린 횟수: 한 번 다시 그린 시안의 표지가 또 안 맞으면 한 번만 더 그리고 끝(rv 8)', async () => {
  const b = await ctx.owner.ok('POST', '/api/marketing/brands', { name: '표지짐' });
  const mk = (n, sharpness) => libFile(n, V({ caption: '러닝머신이 놓인 매장', scene: '러닝머신이 보입니다.', tags: ['러닝머신'], sharp: sharpness, sharpMed: sharpness }));
  const bad = await mk('표지짐 러닝머신 1.jpg', 5); for (let k = 2; k <= 5; k++) await mk(`표지짐 러닝머신 ${k}.jpg`, 200);
  const cover = await libFile('표지짐 피드 표지.jpg', V({}));
  await sql`update library_files set source = 'ai', folder = '마케팅/자동 시안', meta = ${sql.json({ photoId: bad })} where id = ${cover}`;
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by, auto, quality)
    values ('default', ${b.id}, '러닝머신 소개', 'instagram', 'feed', now() + interval '2 days', 'pending', 1, ${ctx.ownerId}, true, ${sql.json({ visual: { by: 'server', fileId: cover, photoId: bad, rv: 3, redrawn: 1, tried: [bad] } })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, '러닝머신을 소개합니다.', ${[cover]}, '시안 자동 그리기', ${ctx.ownerId})`;
  const cur = async () => (await sql`select current_version, quality from mkt_contents where id = ${c.id}`)[0];
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const a = await cur();
  assert.equal(a.current_version, 2, JSON.stringify(a.quality)); assert.equal(a.quality.visual.redrawn, 2); assert.equal(a.quality.visual.rv, 8);
  if (a.quality.visual.photoId) await sql`update library_files set vision = vision || '{"sharp":5,"sharpMed":5}'::jsonb where id = ${a.quality.visual.photoId}`;
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.equal((await cur()).current_version, 2, '더 그리지 않음');
});
