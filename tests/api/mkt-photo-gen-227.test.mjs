// #227(데스크톱 12/05 — 대표 '생성 인물도 시설도 AI 티가 너무 난다, 실제 사진처럼' → 정정 '실사가 없으면 반드시 새로 만든다, 단 AI 느낌 없이'): 빈 칸 생성 새 방식
// ① 편집 모델(qwen 편집 · 참고 사진 칸 image_urls[]): 칸마다 글과 맞는 같은 브랜드 실사만(다른 시설 사진·이 시안에 이미 쓴 사진·다른 칸에 쓴 실사는 안 씀) — 실사가 있는 칸 먼저(자체 사진 우선)
//    → 실사 편집 지시문 · negative_prompt · 7:9 로 받아 칸 비율 4:5 로 잘라 저장 · 얼굴이 보이면 같은 실사로 다시(걸린 까닭을 지시문에) — 걸린 사진은 자료실에 '쓰지않음'
// ② [생성 사진 N장 빼고 다시 채우기]: 관리자만 · 생성 사진은 '쓰지않음'(다시 안 고름) · 그 장만 비워 다시 그린 새 버전 → 새 방식으로 채움 · 다른 회사 글 404
//    · #235(대표 12/05 '한 시안에 1장 먼저' · #234-1·6): 첫 채우기는 1장 · 다시 만들기는 1번까지 · 장면이 글과 다르면 다시 만들지 않음 · 끝까지 걸린 사진은 붙이지 않고 칸을 비워 둠
// ③ 블로그: 생성 표지·본문 생성 사진을 빼고 표지만 다시 그림(본문 실사는 그대로) · 맞는 실사가 없으면 Ideogram 4 로 깨끗한 실제 시설 사진 · 뺄 생성 사진이 없으면 400
// 가짜 생성 서버(tests/fake-google.mjs /hf)·가짜 사진 검사(MKT_FILL_CHECK)로만 시험 — 실제 생성·과금 없음. 실제 편집·생성 결과 품질은 운영(데스크톱)에서
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const QWEN = 'alibaba/qwen-image-3/edit'; const IDEO = 'ideogram/v4.0';
const UP = path.join(tmpdir(), 'workos-test', 'uploads');
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const st = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const CARD = { kicker: '소식', kickerAlts: [], points: [], left: '', right: '', keyword: '', period: '', prices: [] };
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', pose: 'none', facing: 'none', light: 'bright', ...o });
const normal = () => sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 200, g: 200, b: 200 } } })
  .composite([{ input: { create: { width: 1200, height: 750, channels: 3, background: { r: 80, g: 80, b: 80 } } }, left: 0, top: 0 }]).jpeg({ quality: 95 }).toBuffer();
async function lib(name, data, { tenant = 'default', folder = '마케팅/사진', vision = null, source = 'upload', tags = [], meta = {} } = {}) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision, meta)
    values (${tenant}, 'marketing', ${folder}, ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', ${source}, ${tags}, ${vision ? sql.json(vision) : null}, ${sql.json(meta)}) returning id`;
  const key = `lib/${tenant}/${f.id}/${name.replace(/[^\p{L}\p{N}._-]+/gu, '_')}`;
  await mkdir(path.dirname(path.join(UP, key)), { recursive: true });
  await writeFile(path.join(UP, key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
async function slot(brand, title, at) {
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, scheduled_at, status, current_version, created_by, kind, auto, produce_at, is_test, cross_channels, mode)
    values ('default', ${brand}, ${title}, 'instagram', ${at}, 'draft', 0, ${ctx.ownerId}, 'feed', true, now(), false, ${[]}, 'content') returning id`;
  return c.id;
}
const cur = async (id) => (await sql`select c.status, c.current_version, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const day = (n) => new Date(Date.now() + n * 864e5);
async function produce(id, title, slides) {
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where tenant = 'default' and status = 'draft' and produced_at is null and id <> ${id}`;
  await ctl({ anthropicReset: true, anthropicQueue: [say({ title, body: `${title}\n가볍게 들러 보세요.\n문의 032-111-2222`, brief: '', why: '', hooks: [], keyword: '', card: CARD, slides })] });
  const run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.ok(run.produced.some((p) => p.id === id && !p.error), JSON.stringify(run.produced));
  return cur(id);
}
const SLIDES = (cover) => [{ role: 'cover', title: cover, body: '' }, { role: 'problem', title: '새 기구 들어옴', body: '근력 기구가 늘었어요' }, { role: 'solution', title: '쓰는 법 안내', body: '처음이면 직원에게 물어보세요' },
  { role: 'proof', title: '넓어진 운동 공간', body: '기구 사이가 넓어졌어요' }, { role: 'cta', title: '궁금하면 물어보세요', body: '문의 032-111-2222' }];
const act = (id, body = {}) => ctx.owner.ok('POST', `/api/marketing/contents/${id}/fill`, body);
const gensOf = (q) => (q.pages ?? []).filter((p) => p.gen && p.photoId);
const fillOf = async (id) => (await sql`select quality->'fill' as f from mkt_contents where id = ${id}`)[0].f;
async function settle(id) { let f; for (let i = 0; i < 10; i++) { f = await act(id, { action: 'check' }); if (f.status !== 'generating') return f; } return f; }

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true }); await ctx.owner.ok('PUT', '/api/marketing/auto', { plainFill: true }); // 사진이 모자라면 단색 장(빈 사진 칸)으로 — mkt-photo-189 와 같음
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', quietStart: 0, quietEnd: 0, leadDays: 3, autoHold: false, weeklyCredits: 500 });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '편집브랜드' })).id;
  P.bare = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '맨브랜드' })).id;
  for (const b of [P.brand, P.bare]) await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${b}`, { intro: '동네 운동 공간', products: '1개월 회원권', facts: { phone: '032-111-2222' } });
  // 운영과 같게: 참고 사진 칸이 있는 이미지 모델 = qwen 편집(image_urls[] 배열) 하나 · 글 내용으로 새로 그리기 = Ideogram 4(기본 목록에 켜져 있음)
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`,
    models: [...s0.models.map((m) => ({ ...m, ref: null })), { id: QWEN, kind: 'image', name: 'Qwen 이미지 편집', credits: 6.5, enabled: true, ref: 'image_urls[]' }] });
  assert.equal((await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true })).enabled, true);
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('#227 ① 편집 모델: 칸마다 글과 맞는 같은 브랜드 실사만(실사 있는 칸 먼저) · 실사 편집 지시문·negative_prompt·7:9 → 4:5 잘라 저장 · 얼굴이 보이면 같은 실사로 다시 · #235 한 시안에 1장 먼저', async () => {
  const hf = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  assert.equal(hf.textGen, undefined, '#227 정정: 글만으로 만들기 끄고 켜기 칸 없음(늘 새로 그림)');
  assert.equal(hf.models.find((m) => m.id === QWEN)?.ref, 'image_urls[]', '배열 참고 사진 칸 저장');
  assert.equal(hf.models.find((m) => m.id === IDEO)?.enabled, true, 'Ideogram 4 켜짐');
  P.front = await lib('편집브랜드 매장 전경.jpg', await normal(), { vision: V({ caption: '밝은 매장 전경', tags: ['매장', '전경'] }) });
  const id = await slot(P.brand, '편집브랜드 매장 새 기구 소식', day(3)); P.a = id;
  const c1 = await produce(id, '매장 새 기구 소식', SLIDES('매장 새 기구 소식'));
  assert.equal(c1.status, 'pending', JSON.stringify(c1.quality.issues));
  assert.equal(c1.quality.visual.photoId, P.front, '표지 = 전경 실사');
  assert.ok(c1.quality.pages.every((p) => !p.photoId), '장은 빈 사진 칸');
  // 시안을 그린 뒤 들어온 실사 — 근력 기구 구역·넓은 운동 공간은 장 글과 맞음 · 카페 키오스크는 글에 없는 다른 시설(태그에 '기구'가 있어도 안 씀)
  P.rack = await lib('편집브랜드 근력 기구 구역.jpg', await normal(), { vision: V({ caption: '근력 기구가 놓인 구역', tags: ['근력', '기구'] }) });
  P.space = await lib('편집브랜드 넓은 운동 공간.jpg', await normal(), { vision: V({ caption: '넓은 운동 공간', tags: ['운동', '공간'] }) });
  P.cafe = await lib('편집브랜드 카페 키오스크.jpg', await normal(), { vision: V({ caption: '카페 계산대 옆 주문 키오스크', tags: ['카페', '근력', '기구'] }) });

  // #235(대표 12/05 '켜더라도 한 시안에 1장 먼저'): 이 시안에 생성 사진이 아직 없으면 사람이 눌러도 1장 — 글과 맞는 실사가 있는 첫 칸
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, anthropicReset: true });
  const f1 = await act(id);
  assert.deepEqual([f1.status, f1.total, f1.edit], ['generating', 1, true], JSON.stringify(f1));
  const j1 = (await fillOf(id)).jobs;
  assert.deepEqual(j1.map((j) => [j.slot, j.ref]), [[0, P.rack]], '글과 맞는 실사만 — 표지에 쓴 전경·카페 사진은 안 씀 · 맞는 실사가 있는 칸 먼저');
  assert.ok(j1.every((j) => j.model === QWEN && j.per === 6.5), JSON.stringify(j1));
  assert.equal(f1.flagged.length, 0); assert.equal(f1.shoot, undefined, "'촬영 필요'는 없어짐");
  const s1 = await st();
  assert.equal(s1.hf.length, 1); assert.equal(s1.hfUploads.length, 1);
  const urls = s1.hfUploads.map((u) => `${FAKE}/hf-files/${u.id}.jpg`);
  for (const h of s1.hf) {
    assert.equal(h.path, QWEN);
    assert.ok(Array.isArray(h.body.image_urls) && h.body.image_urls.length === 1 && urls.includes(h.body.image_urls[0]), `참고 사진 칸 = 배열 — ${JSON.stringify(h.body)}`);
    assert.equal(h.body.image_url, undefined);
    assert.deepEqual([h.body.aspect_ratio, h.body.resolution], ['7:9', '2k'], '피드 4:5 → 편집 모델 허용값 중 가까운 7:9 · 2k');
    assert.match(h.body.negative_prompt, /QR code/); assert.match(h.body.negative_prompt, /watermark/);
    assert.match(h.body.prompt, /^Edit the reference photo and keep it the same real photo/);
    for (const re of [/Remove people/, /never a visible face/, /Do not add any new object/, /QR codes/, /overly smooth/]) assert.match(h.body.prompt, re);
    assert.doesNotMatch(h.body.prompt, /Photo taken on a phone|new ordinary eye-level angle|Scene to show|Place:/, '편집은 새 장면을 만들지 않음');
  }

  // 결과에 얼굴 → 붙이지 않고 같은 실사로 1번 다시(까닭을 지시문에)
  await ctl({ fillQueue: [{ face: true, why: '앞모습 얼굴이 보임' }] });
  assert.equal((await act(id, { action: 'check' })).status, 'generating', '첫 확인은 아직 생성 중');
  const f2 = await act(id, { action: 'check' });
  assert.equal(f2.status, 'generating', `걸린 칸을 다시 만드는 중 — ${JSON.stringify(f2)}`);
  const s2 = await st();
  assert.equal(s2.hf.length, 2, '걸린 칸만 다시 요청');
  assert.equal(s2.fillChecks.length, 1, '완료된 사진마다 검사');
  const re = s2.hf[1];
  assert.equal(re.path, QWEN); assert.equal(re.body.image_urls.length, 1);
  assert.match(re.body.prompt, /^Edit the reference photo/);
  assert.match(re.body.prompt, /Second attempt — the previous result was rejected because \(Korean\): 얼굴이 보임/);
  assert.notEqual(re.idem, s1.hf[0].idem);
  const jf = (await fillOf(id)).jobs; const again = jf.find((j) => j.tries === 1);
  assert.ok(again && again.ref === P.rack && again.rejected.length === 1, `같은 실사로 다시 — ${JSON.stringify(jf)}`);
  assert.equal((await act(id, { action: 'check' })).status, 'generating');
  const f3 = await act(id, { action: 'check' });
  assert.deepEqual([f3.status, f3.made, f3.total, f3.credits, f3.empty], ['done', 1, 1, 13, 2], `1장 + 다시 만든 1장 = 크레딧 2장 — ${JSON.stringify(f3)}`);
  const c2 = await cur(id);
  assert.equal(c2.current_version, 2);
  assert.match(c2.note, /^실사 편집 1장으로 빈 사진 칸을 채웠습니다\(서버 그리기\)/, c2.note);
  assert.match(c2.note, /글자·얼굴·장면·AI 티 검사에 걸려 다시 만든 사진 1장/); assert.doesNotMatch(c2.note, /촬영 필요|다시 만들기 필요/);

  // 두 번째 누름 = 나머지(사진 장이 절반이 될 때까지 — 표지 + 2장) · 맞는 실사가 있는 칸 먼저(가운데 장은 다음에)
  await ctl({ hfReset: true, hfPolls: 1 });
  const f4 = await act(id);
  assert.deepEqual([f4.status, f4.total], ['generating', 1], JSON.stringify(f4));
  assert.deepEqual((await fillOf(id)).jobs.map((j) => [j.slot, j.ref]), [[2, P.space]], '칸마다 다른 실사');
  const s4 = await st();
  assert.equal(s4.hf.length, 1); assert.notEqual(s4.hf[0].idem, s1.hf[0].idem, '칸마다 다른 멱등 키');
  const f5 = await settle(id);
  assert.deepEqual([f5.status, f5.made, f5.total, f5.credits, f5.empty], ['done', 1, 1, 6.5, 1], JSON.stringify(f5));

  const c3 = await cur(id);
  assert.equal(c3.current_version, 3);
  const g = gensOf(c3.quality);
  assert.equal(g.length, 2); assert.deepEqual(g.map((p) => p.ref).sort(), [P.rack, P.space].sort());
  const files = await sql`select id::text, tags, meta, title, description, storage_key from library_files where source = 'ai_ref' and meta->'gen'->>'contentId' = ${id} order by created_at`;
  assert.equal(files.length, 3, '쓴 2장 + 얼굴로 걸린 1장');
  const used = files.filter((f) => g.some((p) => p.photoId === f.id)); const bad = files.find((f) => !used.includes(f));
  for (const f of used) {
    for (const t of ['AI 생성', '실사 편집', '실사 참고', '글자없음']) assert.ok(f.tags.includes(t), `${t}: ${f.tags}`);
    assert.equal(f.meta.gen.edit, true); assert.match(f.title, /AI 편집\(실사\)$/); assert.match(f.description, /^실사 편집 — 원본: 편집브랜드/);
    assert.equal(f.meta.gen.check.ok, true);
    const m = await sharp(path.join(UP, f.storage_key)).metadata();
    assert.deepEqual([m.width, m.height], [784, 980], '7:9(784×1008)로 받은 결과를 4:5 로 가운데 잘라 저장');
  }
  assert.ok(used.some((f) => f.meta.gen.tries === 1), '다시 만든 사진 표시');
  assert.ok(bad.tags.includes('쓰지않음') && !bad.tags.includes('글자없음'), bad.tags.join(','));
  assert.equal(bad.meta.gen.check.face, true); assert.match(bad.description, /검사에 걸려 쓰지 않음: 얼굴이 보임/);
  const led = await sql`select credits::float8 as credits, note from mkt_credit_ledger where content_id = ${id} and credits > 0 order by id`;
  assert.equal(led.length, 3); assert.ok(led.every((l) => /^실사 편집\(\d장\)/.test(l.note)), JSON.stringify(led));
  assert.equal(led.filter((l) => / — 다시 만듦$/.test(l.note)).length, 1);
  const d = await ctx.owner.ok('GET', `/api/marketing/contents/${id}`);
  assert.deepEqual([d.fill.gens, d.fill.canRedo, d.fill.edit, d.fill.flagged.length], [2, true, true, 0], JSON.stringify(d.fill));
  const rec = d.photoRecord.filter((x) => x.gen);
  assert.equal(rec.length, 2); assert.ok(rec.every((x) => /^글과 맞는 실사를 고쳐 씀\(실사 편집\) — 원본: 편집브랜드/.test(x.why)), JSON.stringify(rec));
  assert.equal((await ctx.staffA.client.ok('GET', `/api/marketing/contents/${id}`)).fill.canRedo, false, '직원에게는 다시 채우기 없음');
});

test('#227 ② [생성 사진 빼고 다시 채우기]: 관리자만 · 생성 사진 쓰지않음 · 그 장만 비워 다시 그림 → 새 방식으로 1장 먼저 · #235 다시 만들기는 1번까지 · 끝까지 걸리면 붙이지 않고 칸을 비워 둠 · 장면이 글과 다르면 다시 만들지 않음 · 다른 회사 404', async () => {
  const id = P.a;
  const c2 = await cur(id); const old = gensOf(c2.quality).map((p) => p.photoId);
  assert.equal(old.length, 2);
  assert.equal((await ctx.staffA.client.req('POST', `/api/marketing/contents/${id}/fill`, { action: 'redo' })).status, 403, '관리자만');
  await sql`insert into tenants (id, name) values ('other227', '남의 회사') on conflict do nothing`;
  const [o] = await sql`insert into mkt_contents (tenant, title, channel, kind, status, current_version, created_by, auto, is_test, cross_channels, mode)
    values ('other227', '다른 회사 글', 'instagram', 'feed', 'pending', 1, ${ctx.ownerId}, true, false, ${[]}, 'content') returning id`;
  assert.equal((await ctx.owner.req('POST', `/api/marketing/contents/${o.id}/fill`, { action: 'redo' })).status, 404, '다른 회사 글은 없는 것처럼');

  // #235(#234-1·6): 첫 결과 = AI 티 → 같은 실사로 1번만 다시 → 또 걸림(낡고 지저분함·같은 색 소품) = 붙이지 않고 칸을 비워 둠(예전: 2번 다시 + '다시 만들기 필요'로 붙임)
  const checks0 = (await st()).fillChecks.length; // 가짜 서버의 검사 기록은 시험 사이에 안 비움 — 이 시험에서 늘어난 수만 셈
  await ctl({ hfReset: true, hfPolls: 1, fillQueue: [{ fake: true, why: '바닥이 지나치게 매끈함' }, { old: true, accent: true, why: '바닥 얼룩·청록 소품 반복' }] });
  const r = await act(id, { action: 'redo' });
  assert.deepEqual([r.removed, r.status, r.total], [2, 'generating', 1], JSON.stringify(r));
  const c3 = await cur(id);
  assert.equal(c3.current_version, 4, '뺀 새 버전(v4)에서 다시 채움');
  const [v4] = await sql`select note, media_ids from mkt_versions where content_id = ${id} and version = 4`;
  assert.match(v4.note, /^생성 사진 빼고 다시 채우기 — .+ · 예전 방식 생성 사진 2장을 시안에서 뺌\(자료실에 '쓰지않음'으로 남김\) · 장 2장 비움$/, v4.note);
  assert.equal(String(v4.media_ids[0]), String(c2.media_ids[0]), '표지(실사)는 그대로');
  assert.ok(!old.some((x) => c3.quality.pages.some((p) => p.photoId === x)), '뺀 생성 사진은 장에서 빠짐');
  for (const f of await sql`select tags, description from library_files where id = any(${old}::uuid[])`) {
    assert.ok(f.tags.includes('쓰지않음'), f.tags.join(',')); assert.match(f.description, /새 방식으로 다시 채우며 시안에서 뺌/);
  }
  for (const f of await sql`select tags from library_files where id = any(${[P.rack, P.space, P.front]}::uuid[])`) assert.ok(!f.tags.includes('쓰지않음'), '실사 원본은 그대로');
  const [au] = await sql`select actor_id, detail from audit_logs where action = 'mkt.photo_fill_redo' and target_id = ${id}`;
  assert.equal(au?.actor_id, ctx.ownerId); assert.deepEqual([...au.detail.removed].sort(), [...old].sort());
  const s = await st();
  assert.equal(s.hf.length, 1); assert.ok(s.hf.every((h) => h.path === QWEN && h.body.image_urls.length === 1));
  assert.deepEqual((await fillOf(id)).jobs.map((j) => j.ref), [P.rack], '같은 실사를 새 방식(편집)으로 — 1장 먼저');
  const busy = await ctx.owner.req('POST', `/api/marketing/contents/${id}/fill`, { action: 'redo' });
  assert.equal(busy.status, 400); assert.match(busy.body.error.message, /이미 생성 중/);
  const f = await settle(id);
  assert.deepEqual([f.status, f.made, f.total, f.credits, f.flagged.length], ['failed', 0, 1, 13, 0], JSON.stringify(f));
  assert.match(f.reason, /^만든 사진 2장이 검사에 걸려 붙이지 않았습니다\(칸은 비워 둠\)/);
  const s2 = await st();
  assert.equal(s2.hf.length, 2, '걸린 칸을 1번만 다시'); assert.equal(s2.fillChecks.length - checks0, 2, '검사 2번');
  assert.equal(s2.hf[1].path, QWEN, 'AI 티로 걸리면 같은 실사로 다시 고침');
  assert.match(s2.hf[1].body.prompt, /Second attempt — the previous result was rejected because \(Korean\): AI 티\(매끈함·색 보정\)/);
  assert.notEqual(s2.hf[0].idem, s2.hf[1].idem, '다시 만들 때마다 다른 멱등 키');
  const [jb] = (await fillOf(id)).jobs;
  assert.ok(jb.status === 'failed' && jb.tries === 1 && jb.rejected.length === 2 && !jb.fileId && !jb.flag, JSON.stringify(jb));
  assert.match(jb.error, /^검사에 걸려 붙이지 않음\(칸은 비워 둠\) — 낡고 지저분해 보임·같은 색 소품 반복 — 바닥 얼룩·청록 소품 반복 · 다시 만들기는 1번까지/);
  const c4 = await cur(id);
  assert.equal(c4.current_version, 4, '붙인 사진이 없으니 새 버전 없음');
  assert.ok(c4.quality.pages.every((p) => !p.photoId), '걸린 사진은 시안에 안 붙음 — 칸은 비워 둠');
  const rej = await sql`select tags, meta from library_files where id = any(${jb.rejected}::uuid[])`;
  assert.equal(rej.length, 2); assert.ok(rej.every((x) => x.tags.includes('쓰지않음') && !x.tags.includes('다시 만들기 필요')), '걸린 사진은 모두 쓰지않음');
  assert.ok(rej.some((x) => x.meta.gen.check.fake === true) && rej.some((x) => x.meta.gen.check.old === true && x.meta.gen.check.accent === true));
  const led = await sql`select credits::float8 as credits, note from mkt_credit_ledger where content_id = ${id} and version = 4 and credits > 0 order by id`;
  assert.deepEqual(led.map((l) => l.note.replace(/\(\d장\)/, '')), ['실사 편집 — 검사에 걸려 버림', '실사 편집 — 다시 만듦 — 검사에 걸려 버림'], JSON.stringify(led)); // #281 ⓑ 걸려 버린 사진의 크레딧 줄
  const d = await ctx.owner.ok('GET', `/api/marketing/contents/${id}`);
  assert.deepEqual([d.fill.status, d.fill.gens, d.fill.canRedo, d.fill.canStart], ['failed', 0, false, true], JSON.stringify(d.fill));

  // 장면이 글과 다르면 다시 만들지 않음(같은 글로 또 다른 장면 — 크레딧만 듦) · 다시 눌러도 이 시안에 생성 사진이 아직 없으니 1장
  await ctl({ hfReset: true, hfPolls: 1, fillQueue: [{ scene: false, why: '카페 계산대 장면' }] });
  const g1 = await act(id);
  assert.deepEqual([g1.status, g1.total], ['generating', 1], JSON.stringify(g1));
  const g2 = await settle(id);
  assert.equal(g2.status, 'failed', JSON.stringify(g2)); assert.match(g2.reason, /^만든 사진 1장이 검사에 걸려 붙이지 않았습니다\(칸은 비워 둠\)/);
  assert.equal((await st()).hf.length, 1, '장면이 다르면 다시 요청하지 않음');
  const [jc] = (await fillOf(id)).jobs;
  assert.ok(!jc.tries && jc.rejected.length === 1, JSON.stringify(jc)); assert.match(jc.error, /장면이 글과 다름.* · 장면이 글과 달라 다시 만들지 않음$/);
  assert.equal((await cur(id)).current_version, 4);
  // #227 정정 2 ④: 글 내용으로 새로 그릴 때 시설(헬스장)의 실제 마감·기구는 회사 자체 실사 설명을 먼저 — 지시문 줄 모양(장면이 달라 다시 그리던 길은 #235 로 없어짐)
  const { placeLine } = await import('../../src/lib/mktFacilityLook.ts');
  assert.equal(placeLine(['근력 기구 구역 소개'], ['근력 기구가 놓인 구역', '넓은 운동 공간']).line, "Place: the gym. Follow this company's own photos of it for finishes and equipment (Korean descriptions): 근력 기구가 놓인 구역 / 넓은 운동 공간");
});

test('#227 ③ 블로그: 생성 표지·본문 생성 사진을 빼고 표지만 다시 그림(본문 실사는 그대로) · 맞는 실사가 없으면 Ideogram 4 로 깨끗한 실제 시설 사진 · 뺄 생성 사진이 없으면 400', async () => {
  const cover = await lib('맨브랜드 블로그 표지.jpg', await normal(), { source: 'ai' });
  const genCover = await lib('맨브랜드 생성 표지.jpg', await normal(), { source: 'ai_ref', folder: '마케팅/AI 생성(실사 참고)', tags: ['AI 생성', '맨브랜드'], meta: { gen: { kind: 'fill', ref: null } } });
  const gen1 = await lib('맨브랜드 생성 본문.jpg', await normal(), { source: 'ai_ref', folder: '마케팅/AI 생성(실사 참고)', tags: ['AI 생성', '맨브랜드'], meta: { gen: { kind: 'fill', ref: null } } });
  const regen = await lib('맨브랜드 다시 만든 사진.jpg', await normal(), { source: 'ai_ref', folder: '마케팅/AI 생성(실사 참고)', meta: { gen: { kind: 'regen' } } }); // [AI로 다시 만들기] 사진은 빼지 않음
  const real = await lib('맨브랜드 스트레칭 매트.jpg', await normal(), { vision: V({ caption: '스트레칭 매트가 깔린 공간', tags: ['스트레칭'] }) });
  const body = ['맨브랜드 겨울 운동 안내를 모았습니다.', '■ 아침 운동 시간', '아침 여섯 시부터 문을 엽니다.', '■ 스트레칭 공간', '스트레칭 매트를 새로 깔았습니다.', '■ 상담 안내', '궁금한 점은 전화로 물어보세요.'].join('\n');
  const blogRow = async (title, quality, media) => {
    const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by, auto, is_test, cross_channels, mode, quality)
      values ('default', ${P.bare}, ${title}, 'blog', 'blog', ${day(9)}, 'pending', 1, ${ctx.ownerId}, true, false, ${[]}, 'content', ${sql.json(quality)}) returning id`;
    await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${body}, ${media}, '시험', ${ctx.ownerId})`;
    return c.id;
  };
  // #257(대표 12/08 '레퍼런스를 안 하는 건지'): 이 브랜드 레퍼런스(분석 끝)의 느낌·구도를 생성 지시문에 넣고 visual.refBoard 에 기록 — 레퍼런스의 업체 이름은 지시문에 안 넣음
  const [rf] = await sql`insert into mkt_references (tenant, brand_id, style, status, analyzed_at, created_by) values ('default', ${P.bare},
    ${sql.json({ summary: '창가 햇빛이 드는 매트 공간을 넓게 찍은 장면 가나다짐', mood: 'light', photoSubject: '스트레칭 매트 공간', brandNames: ['가나다짐'], visibleText: '' })}, 'analyzed', now(), ${ctx.ownerId}) returning id::text`;
  // #257 블로그 규칙 꼬리표: 채우기로 본문이 3장이 되면 '표지 1 + 본문 3장' 사유·'사진 모자람' 줄이 남지 않음(예전엔 채운 뒤에도 남아 수정 요청에 머묾)
  const RULE = '블로그는 표지 1장 + 본문 사진 3장 이상(실사 또는 도표형 카드)이 붙어야 승인 요청됩니다';
  const id = await blogRow('맨브랜드 겨울 운동 안내', { passed: true, issues: [], visual: { by: 'server', fileId: cover, photoId: genCover, gen: true, at: new Date().toISOString(), bodyIds: [gen1, real, regen], bodyGen: { [gen1]: null } } }, [cover, gen1, real, regen]);
  const d0 = await ctx.owner.ok('GET', `/api/marketing/contents/${id}`);
  assert.deepEqual([d0.fill.gens, d0.fill.canRedo], [2, true], JSON.stringify(d0.fill));
  await ctl({ hfReset: true, hfPolls: 1, anthropicReset: true });
  const r = await act(id, { action: 'redo' });
  assert.equal(r.removed, 2, JSON.stringify(r));
  assert.equal(r.status, 'generating', `맞는 실사가 없어도 만들지 않고 끝내지 않음 — ${JSON.stringify(r)}`);
  const s = await st();
  assert.ok(s.hf.length >= 1 && s.hfUploads.length === 0, '본문에 이미 쓴 실사는 참고로 올리지 않음');
  for (const h of s.hf) { assert.equal(h.path, IDEO); assert.match(h.body.prompt, /^Photo taken on a phone during opening hours at a real place in South Korea that fits the scene below/);
    assert.match(h.body.prompt, /Match the overall feel of this brand's chosen reference posts/, '레퍼런스 느낌 줄'); assert.ok(!h.body.prompt.includes('가나다짐'), '레퍼런스 업체 이름은 지시문에 없음'); }
  assert.equal(s.hf[0].body.aspect_ratio, '1:1', '블로그 대표 이미지 정사각');
  const v = await cur(id);
  assert.equal(v.current_version, 2);
  const media = v.media_ids.map(String);
  assert.notEqual(media[0], cover, '표지는 다시 그림');
  assert.ok(!media.includes(gen1) && v.quality.visual.photoId !== genCover, JSON.stringify({ media, visual: v.quality.visual }));
  assert.ok(media.includes(real) && media.includes(regen), '본문 실사·다시 만든 사진은 그대로');
  assert.ok(!Object.keys(v.quality.visual.bodyGen ?? {}).includes(gen1), '본문 생성 표시 지움');
  for (const f of await sql`select id::text, tags from library_files where id = any(${[genCover, gen1, regen, real]}::uuid[])`)
    assert.equal(f.tags.includes('쓰지않음'), [genCover, gen1].includes(f.id), `${f.id}: ${f.tags}`);
  const d1 = await ctx.owner.ok('GET', `/api/marketing/contents/${id}`);
  assert.deepEqual([d1.fill.gens, d1.fill.canRedo], [0, false], `생성 중·뺀 직후 — ${JSON.stringify(d1.fill)}`);
  const f = await settle(id);
  assert.deepEqual([f.status, f.made, f.total], ['done', s.hf.length, s.hf.length], JSON.stringify(f));
  const v2 = await cur(id);
  assert.match(v2.note, /^사진 생성 \d장\(글과 맞는 같은 브랜드 실사가 없어 글 내용으로 \d장\)으로 빈 사진 칸을 채웠습니다/, v2.note);
  assert.ok(v2.quality.visual.gen && v2.quality.visual.photoId, '대표 이미지 = 새로 그린 사진');
  assert.deepEqual(v2.quality.visual.refBoard, [rf.id], '쓴 레퍼런스 기록');
  await sql`delete from mkt_references where id = ${rf.id}`;
  // #257 블로그 규칙 꼬리표: 표지 + 본문 2장(규칙 줄·'사진 모자람' 줄로 수정 요청) → 빈 본문 칸을 채워 4장이 되면 두 줄이 지워지고 승인 대기로(예전엔 줄이 남아 '사진 필요')
  const desk = await lib('맨브랜드 상담 데스크.jpg', await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 120, g: 90, b: 60 } } }).jpeg({ quality: 95 }).toBuffer(), { vision: V({ caption: '상담 데스크', tags: ['상담'] }) });
  const short = await blogRow('맨브랜드 스트레칭 공간 안내', { passed: false, issues: [RULE, '사진 모자람 — 본문 실사 2장'], visual: { by: 'server', fileId: cover, photoId: desk, at: new Date().toISOString(), bodyIds: [real, regen] } }, [cover, real, regen]);
  await sql`update mkt_contents set status = 'changes' where id = ${short}`;
  await ctl({ hfReset: true, hfPolls: 1, anthropicReset: true });
  const r2 = await act(short, {});
  assert.equal(r2.status, 'generating', JSON.stringify(r2));
  await settle(short);
  const v3 = await cur(short);
  assert.equal(v3.media_ids.length, 4, JSON.stringify(v3.media_ids));
  assert.ok(!(v3.quality.issues ?? []).some((x) => x === RULE || x.startsWith('사진 모자람')), `채운 뒤 블로그 규칙 줄 없음 — ${JSON.stringify(v3.quality.issues)}`);
  assert.equal(v3.status, 'pending', `규칙 줄만 있던 시안은 승인 대기로 — ${JSON.stringify({ i: v3.quality.issues, p: v3.quality.passed })}`);
  assert.ok((await ctx.owner.ok('GET', `/api/marketing/contents/${id}`)).fill.gens >= 1);
  // 생성 사진이 하나도 없는 시안 — [다시 채우기] 400
  const none = await blogRow('맨브랜드 실사만 쓴 글', { passed: true, issues: [], visual: { by: 'server', fileId: cover, photoId: real, at: new Date().toISOString(), bodyIds: [regen] } }, [cover, regen]);
  assert.equal((await ctx.owner.ok('GET', `/api/marketing/contents/${none}`)).fill.canRedo, false);
  const again = await ctx.owner.req('POST', `/api/marketing/contents/${none}/fill`, { action: 'redo' });
  assert.equal(again.status, 400); assert.match(again.body.error.message, /뺄 생성 사진이 없습니다/);
});

// #259(데스크톱 12/08: [다시 그리기] 3건 뒤 크레딧 +13 = 사진 2장 — 응답은 '크레딧 0'): 다시 그리기(무료)는 생성을 시작하지 않음 — 회사 설정 '사진 생성'을 켜 둬도
test('#259 [다시 그리기]는 사진 생성을 시작하지 않음(사진 생성 켜짐이어도) · 생성은 [빈 칸 채우기]로만', async () => {
  const id = await slot(P.brand, '편집브랜드 다시 그리기 생성 없음', day(4));
  const c1 = await produce(id, '다시 그리기 생성 없음', SLIDES('다시 그리기 생성 없음'));
  assert.equal(c1.quality.visual.by, 'server');
  await ctx.owner.ok('PUT', '/api/marketing/auto', { photoGen: true });
  try {
    await ctl({ hfReset: true, hfPolls: 1, hfMode: null, anthropicReset: true });
    const led0 = (await sql`select count(*)::int n from mkt_credit_ledger where content_id = ${id} and kind = 'generate_image' and credits > 0`)[0].n;
    await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, { redraw: true });
    assert.equal((await st()).hf.length, 0, '생성 요청 없음');
    assert.notEqual((await fillOf(id))?.status, 'generating', JSON.stringify(await fillOf(id)));
    assert.equal((await sql`select count(*)::int n from mkt_credit_ledger where content_id = ${id} and kind = 'generate_image' and credits > 0`)[0].n, led0, '생성 비용 원장 줄 없음(서버 그리기 0 크레딧 줄만)');
  } finally { await ctx.owner.ok('PUT', '/api/marketing/auto', { photoGen: false }); }
});
