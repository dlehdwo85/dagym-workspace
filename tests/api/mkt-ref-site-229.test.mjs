// #229(데스크톱 12/05 — 글만으로 그린 생성 사진이 골프 타석 등에서 실패 → 현장 사진 자체를 참고로):
// ① 맞는 같은 브랜드 실사가 없어 글 내용으로 새로 그리는 칸 = 같은 시설 종류의 현장 사진(부서·팀 자료 포함)을 Ideogram 4 의 image_url·image_weight(35)로 함께 넘김
//    · 격리 팀·기밀 자료·얼굴 자리를 모르는 사진은 안 씀 · 얼굴 자리를 아는 사진은 가려서 넘김 · 결과에 얼굴·원본 그대로 게시 없음(참고로만)
// ③ 참고로 쓴 사진 id 를 자료실 생성 사진(meta.gen.look)·사진 기록(ref.kind 'look')에 남김 — 볼 권한 없는 사람에게는 이름·id 없이 '볼 권한 없음'
// ④ 참고 사진 설명에서 바닥·천장·조명·기구 묘사만 지시문에(사람 문장은 뺌) · 참고 사진을 받지 않으면(422) 글로만 다시 요청
// ② 제작의뢰실 참고 사진 칸: 이미지 의뢰만 · 볼 수 있는 사진만(다른 회사·볼 권한 없는 팀 자료 404) · 얼굴 자리를 모르는 사진 400 · 고른 모델이 참고 사진을 안 받으면 400
//    · 생성 = Ideogram 4 에 image_url·image_weight(고른 세기) · 지시문 끝 '생김새만 따름' 한 줄 · 무엇을 보고 만들었는지 result.ref
// 가짜 생성 서버(tests/fake-google.mjs /hf)로만 시험 — 실제 생성·과금 없음. 실제 결과 품질은 운영(데스크톱)에서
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
async function lib(name, data, { tenant = 'default', folder = '운영/시설 현황', space = 'work', scope = 'company', team = null, security = 'internal', mime = 'image/jpeg', vision = null, tags = [] } = {}) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision, meta, scope, team_id, security)
    values (${tenant}, ${space}, ${folder}, ${name}, ${name}, ${mime}, ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${tags}, ${vision ? sql.json(vision) : null}, ${sql.json({})}, ${scope}, ${team}, ${security}) returning id`;
  const key = `lib/${tenant}/${f.id}/${name.replace(/[^\p{L}\p{N}._-]+/gu, '_')}`;
  await mkdir(path.dirname(path.join(UP, key)), { recursive: true });
  await writeFile(path.join(UP, key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
async function slot(brand, title) {
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, scheduled_at, status, current_version, created_by, kind, auto, produce_at, is_test, cross_channels, mode)
    values ('default', ${brand}, ${title}, 'instagram', ${new Date(Date.now() + 3 * 864e5)}, 'draft', 0, ${ctx.ownerId}, 'feed', true, now(), false, ${[]}, 'content') returning id`;
  return c.id;
}
const cur = async (id) => (await sql`select c.status, c.current_version, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
async function produce(id, title, see = null) {
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where tenant = 'default' and status = 'draft' and produced_at is null and id <> ${id}`;
  const slides = [{ role: 'cover', title, body: '' }, { role: 'problem', title: '새 기구 들어옴', body: '근력 기구가 늘었어요' }, { role: 'solution', title: '쓰는 법 안내', body: '처음이면 직원에게 물어보세요' },
    { role: 'proof', title: '넓어진 운동 공간', body: '기구 사이가 넓어졌어요' }, { role: 'cta', title: '궁금하면 물어보세요', body: '문의 032-111-2222' }];
  if (see) slides.forEach((x, i) => { if (see[i]) x.see = see[i]; }); // #280 ③ 장마다 사진 장면 한 줄
  await ctl({ anthropicReset: true, anthropicQueue: [say({ title, body: `${title}\n가볍게 들러 보세요.\n문의 032-111-2222`, brief: '', why: '', hooks: [], keyword: '', card: CARD, slides })] });
  const run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.ok(run.produced.some((p) => p.id === id && !p.error), JSON.stringify(run.produced));
  return cur(id);
}
const act = (id, body = {}) => ctx.owner.ok('POST', `/api/marketing/contents/${id}/fill`, body);
const fillOf = async (id) => (await sql`select quality->'fill' as f from mkt_contents where id = ${id}`)[0].f;
async function settle(id) { let f; for (let i = 0; i < 10; i++) { f = await act(id, { action: 'check' }); if (f.status !== 'generating') return f; } return f; }
const GYM = '바닥은 고무 매트이고 천장에 LED 조명이 줄지어 있다. 회원 두 명이 러닝머신에서 운동한다.';

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true }); await ctx.owner.ok('PUT', '/api/marketing/auto', { plainFill: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', quietStart: 0, quietEnd: 0, leadDays: 3, autoHold: false, weeklyCredits: 500 });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '현장브랜드' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { intro: '동네 운동 공간', products: '1개월 회원권', facts: { phone: '032-111-2222' } });
  // 운영과 같게: 참고 사진 칸이 있는 모델 = qwen 편집 하나 · 글 내용으로 새로 그리기 = Ideogram 4(모델 표의 참고 사진 칸은 비어 있어도 모델 문서의 image_url 칸으로 넘김)
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`,
    models: [...s0.models.map((m) => ({ ...m, ref: null })), { id: QWEN, kind: 'image', name: 'Qwen 이미지 편집', credits: 6.5, enabled: true, ref: 'image_urls[]' }] });
  assert.equal((await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true })).enabled, true);
  P.plain = s0.models.find((m) => m.kind === 'image' && m.id !== IDEO && m.id !== QWEN)?.id;
  // 부서·팀 현장 사진(같은 회사) — 브랜드 이름 없음. 격리 팀·기밀·얼굴 자리 모름은 후보가 아님
  [P.open] = (await sql`insert into teams (tenant, name, kind, isolated) values ('default', '운영팀', 'team', false) returning id`).map((r) => r.id);
  [P.closed] = (await sql`insert into teams (tenant, name, kind, isolated) values ('default', '격리팀', 'team', true) returning id`).map((r) => r.id);
  const img = await normal();
  P.t1 = await lib('헬스장 현장 1.jpg', img, { scope: 'team', team: P.open, vision: V({ caption: '헬스장 운동 구역', scene: GYM, people: 2, tags: ['헬스장'] }) });
  P.mask = await lib('헬스장 현장 가림.jpg', img, { scope: 'team', team: P.open, vision: V({ caption: '헬스장 거울 앞', scene: '바닥은 원목 마루이고 한쪽 벽이 거울이다. 한 명이 서 있다.', people: 1, faces: true, faceBoxes: [{ x: 0.4, y: 0.1, w: 0.2, h: 0.2 }] }) });
  P.iso = await lib('헬스장 현장 격리.jpg', img, { scope: 'team', team: P.closed, vision: V({ caption: '헬스장 빈 운동 구역', scene: '바닥은 회색 매트다.' }) });
  P.secret = await lib('헬스장 현장 기밀.jpg', img, { scope: 'team', team: P.open, security: 'confidential', vision: V({ caption: '헬스장 빈 운동 구역', scene: '바닥은 회색 매트다.' }) });
  P.noBox = await lib('헬스장 현장 얼굴.jpg', img, { scope: 'team', team: P.open, vision: V({ caption: '헬스장 빈 운동 구역', scene: '바닥은 회색 매트다.', faces: true }) });
  P.golf = await lib('골프 타석 현장.jpg', img, { scope: 'team', team: P.open, vision: V({ caption: '실내 골프 타석', scene: '바닥에 인조 잔디가 깔려 있다.' }) });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('#229 ①④ 맞는 실사가 없는 칸 = 같은 시설 종류의 부서·팀 현장 사진을 Ideogram image_url·image_weight 35 로 · 격리·기밀·얼굴 자리 모름 제외 · 얼굴은 가려 넘김 · 마감 묘사만 지시문에', async () => {
  const id = await slot(P.brand, '헬스장 새 운동 공간 소식'); P.a = id;
  const c1 = await produce(id, '헬스장 새 운동 공간 소식');
  assert.ok(!c1.quality.visual.photoId && c1.quality.pages.every((p) => !p.photoId), '같은 브랜드 실사가 없어 빈 사진 칸');
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, anthropicReset: true });
  // #235(대표 12/05 '한 시안에 1장 먼저'): 처음 누름 = 1장(표지) → 보고 다시 누르면 나머지
  const f1 = await act(id);
  assert.deepEqual([f1.status, f1.total], ['generating', 1], JSON.stringify(f1));
  const j1 = (await fillOf(id)).jobs;
  assert.deepEqual(j1.map((j) => [j.look, !!j.lookMask]), [[P.t1, false]], '사람 수는 있어도 얼굴 없는 사진이 먼저');
  const s1 = await st();
  assert.equal(s1.hfUploads.length, 1);
  assert.equal((await settle(id)).status, 'done');
  await ctl({ hfReset: true, hfPolls: 1 });
  const f1b = await act(id);
  assert.equal(f1b.status, 'generating', JSON.stringify(f1b));
  const j2 = (await fillOf(id)).jobs;
  assert.ok(j2.length >= 2, JSON.stringify(j2));
  const jobs = [...j1, ...j2];
  assert.ok(jobs.every((j) => !j.ref && j.model === IDEO && j.lookTeam === true), `글로 새로 그리는 칸 모두 부서·팀 현장 사진 참고 — ${JSON.stringify(jobs)}`);
  const looks = jobs.map((j) => j.look);
  assert.ok(j2.some((j) => j.look === P.mask), '한 글 안에서는 현장 사진을 돌려 씀 — 얼굴 자리를 아는 사진은 다음 칸에(가려 넘김)');
  for (const x of [P.iso, P.secret, P.noBox, P.golf]) assert.ok(!looks.includes(x), `격리 팀·기밀·얼굴 자리 모름·다른 시설 사진은 안 씀 — ${JSON.stringify(looks)}`);
  assert.ok(jobs.filter((j) => j.look === P.mask).every((j) => j.lookMask === true));
  assert.ok(jobs.filter((j) => j.look === P.t1).every((j) => !j.lookMask));
  const s = await st();
  assert.equal(s.hfUploads.length, 2, '같은 사진은 한 번만 올림(가린 사본은 따로)');
  const urls = [...s1.hfUploads, ...s.hfUploads].map((u) => `${FAKE}/hf-files/${u.id}.jpg`);
  assert.equal(s.hf.length, j2.length);
  const reqs = [...s1.hf, ...s.hf];
  for (const h of reqs) {
    assert.equal(h.path, IDEO);
    assert.ok(urls.includes(h.body.image_url), `현장 사진 = image_url — ${JSON.stringify(h.body)}`);
    assert.equal(h.body.image_weight, 35, '생김새만 따르는 낮은 세기');
    assert.equal(h.body.image_urls, undefined);
    assert.ok(h.body.prompt.length <= 2048, `Ideogram 지시문 2048자 안 — ${h.body.prompt.length}`);
    assert.match(h.body.prompt, /The reference photo is a real photo of this kind of place: follow its floor, ceiling, walls, lighting and equipment/);
    assert.match(h.body.prompt, /Reference photo \(Korean description, for the look of the place only\)/);
    assert.match(h.body.prompt, /never a visible face|No people\./);
  }
  const t1Req = reqs.filter((h, k) => jobs[k].look === P.t1); const mReq = reqs.filter((h, k) => jobs[k].look === P.mask);
  for (const h of t1Req) {
    assert.match(h.body.prompt, /고무 매트/, '참고 사진 설명의 바닥·조명 묘사가 지시문에');
    assert.doesNotMatch(h.body.prompt, /회원 두 명|러닝머신에서 운동/, '사람 문장은 넣지 않음');
    assert.doesNotMatch(h.body.prompt, /Pixelated blocks/);
  }
  for (const h of mReq) {
    assert.match(h.body.prompt, /Pixelated blocks in the reference only hide faces/, '가린 사진이면 모자이크를 그리지 말라는 줄');
    assert.doesNotMatch(h.body.prompt, /한 명이 서 있다/);
  }
  assert.ok(!JSON.stringify(reqs).includes('운영팀'), '팀 이름은 생성 요청에 안 보냄');

  const f = await settle(id);
  assert.equal(f.status, 'done', JSON.stringify(f));
  const c2 = await cur(id);
  assert.match(c2.note, /그중 현장 사진 참고 \d장/, c2.note);
  const files = await sql`select id::text, tags, meta, description from library_files where source = 'ai_ref' and meta->'gen'->>'contentId' = ${id}`;
  assert.equal(files.length, jobs.length);
  for (const g of files) {
    assert.ok([P.t1, P.mask].includes(g.meta.gen.look), JSON.stringify(g.meta.gen));
    assert.equal(g.meta.gen.lookTeam, true); assert.ok(g.tags.includes('현장 참고'), g.tags.join(','));
    assert.match(g.description, /^현장 사진 참고 생성 — .+참고: 부서·팀 자료 현장 사진/, g.description);
    assert.ok(!g.description.includes('헬스장 현장'), '자료실 설명에 팀 자료 이름을 쓰지 않음');
  }
  assert.ok(files.some((g) => g.meta.gen.look === P.mask && g.meta.gen.lookMask === true));
  for (const x of [P.t1, P.mask]) {
    const [o] = await sql`select tags from library_files where id = ${x}`;
    assert.ok(!o.tags.includes('쓰지않음'), '참고 원본은 그대로');
  }
  // 원본 현장 사진은 시안에 그대로 나가지 않음
  const used = [c2.quality.visual.photoId, ...c2.quality.pages.map((p) => p.photoId)].filter(Boolean);
  for (const x of [P.t1, P.mask]) assert.ok(!used.includes(x), '참고로만 — 시안에 원본 안 씀');

  // ③ 사진 기록: 무엇을 보고 만들었는지 — 대표(올린 사람)는 이름·링크, 팀 밖 직원은 '볼 권한 없음'
  const d = await ctx.owner.ok('GET', `/api/marketing/contents/${id}`);
  const rows = d.photoRecord.filter((x) => x.gen);
  assert.equal(rows.length, jobs.length, JSON.stringify(d.photoRecord));
  for (const r of rows) {
    assert.equal(r.ref?.kind, 'look', JSON.stringify(r)); assert.equal(r.ref.team, true); assert.ok([P.t1, P.mask].includes(r.ref.id));
    assert.ok(/^헬스장 현장 (1|가림)\.jpg$/.test(r.ref.title), r.ref.title);
    assert.match(r.why, /^맞는 실사가 없어 현장 사진을 참고해 새로 그림 — 참고 현장 사진: 헬스장 현장/, r.why);
  }
  const ds = await ctx.staffA.client.ok('GET', `/api/marketing/contents/${id}`);
  const srows = ds.photoRecord.filter((x) => x.gen);
  assert.equal(srows.length, rows.length);
  for (const r of srows) {
    assert.deepEqual([r.ref?.kind, r.ref?.id, r.ref?.title, r.ref?.hidden, r.ref?.team], ['look', null, null, true, true], JSON.stringify(r));
    assert.match(r.why, /참고 현장 사진: 부서·팀 자료\(볼 권한 없음\)/);
  }
  assert.ok(!/헬스장 현장 1|헬스장 현장 가림/.test(JSON.stringify(ds.photoRecord)), '볼 권한 없는 팀 자료 이름이 새지 않음');
});

test('#229 ④ 참고 사진을 받지 않으면(422) 그 칸은 글로만 다시 요청 · 까닭 기록 · 관리자 \'광고참고\' 표시 사진이 먼저', async () => {
  const id = await slot(P.brand, '헬스장 운동 공간 넓어짐');
  await produce(id, '헬스장 운동 공간 넓어짐');
  await ctl({ hfReset: true, hfPolls: 1, hfMode: 'ref422' });
  const f1 = await act(id);
  assert.equal(f1.status, 'generating', JSON.stringify(f1));
  const jobs = (await fillOf(id)).jobs; const s = await st();
  assert.equal(s.hfRejected.length, jobs.length, '현장 사진을 넣은 요청은 모두 거절됨');
  assert.ok(s.hfRejected.every((x) => x.path === IDEO && x.body.image_url && x.body.image_weight === 35));
  assert.equal(s.hf.length, jobs.length, '거절된 칸마다 글로만 한 번 더');
  for (const h of s.hf) {
    assert.equal(h.path, IDEO); assert.equal(h.body.image_url, undefined); assert.equal(h.body.image_weight, undefined);
    assert.doesNotMatch(h.body.prompt, /for the look of the place only|The reference photo is a real photo/, '참고 사진 없는 기본 문체');
    assert.match(h.body.prompt, /a modern, clean, well-kept place/);
  }
  assert.ok(jobs.every((j) => !j.look && /Extra inputs are not permitted|422/.test(j.lookErr ?? '')), JSON.stringify(jobs));
  await ctl({ hfMode: null });
  assert.equal((await settle(id)).status, 'done');

  // 관리자가 '광고참고' 표시를 준 사진이 먼저(얼굴 가림 사진이어도)
  await sql`update library_files set tags = array_append(tags, '광고참고') where id = ${P.mask}`;
  const id2 = await slot(P.brand, '헬스장 새 기구 안내');
  await produce(id2, '헬스장 새 기구 안내');
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null });
  await act(id2);
  assert.equal((await fillOf(id2)).jobs[0].look, P.mask, '광고참고 표시 사진 먼저');
  assert.equal((await settle(id2)).status, 'done');
  await sql`update library_files set tags = array_remove(tags, '광고참고') where id = ${P.mask}`;
});

test('#229 ② 제작의뢰실 참고 사진 칸: 이미지 의뢰만·볼 수 있는 사진만·얼굴 자리 모름 400 · 생성 = Ideogram image_url·image_weight(고른 세기) + 끝 한 줄 · result.ref', async () => {
  await ctl({ anthropicReset: true, hfReset: true, hfPolls: 1, hfMode: null });
  const b = await ctx.owner.ok('POST', '/api/marketing/studio', { brandId: P.brand, kind: 'feed', purpose: 'inquiry', message: '헬스장 새 운동 공간', quantity: 1 });
  const PROMPT = 'Phone photo of a clean gym floor during opening hours, real place in South Korea, no people.';
  const upd = (id, body, who = ctx.owner) => who.req('PATCH', `/api/marketing/studio/${id}`, { action: 'update', promptEn: PROMPT, ...body });
  const u1 = await upd(b.id, { genRef: { id: P.t1, weight: 60 } });
  assert.equal(u1.status, 200, JSON.stringify(u1.body));
  assert.deepEqual(u1.body.prompt.genRef, { id: P.t1, weight: 60, title: '헬스장 현장 1.jpg', masked: false });
  const def = await upd(b.id, { genRef: { id: P.mask } });
  assert.deepEqual(def.body.prompt.genRef, { id: P.mask, weight: 35, title: '헬스장 현장 가림.jpg', masked: true }, '세기 기본 35 · 얼굴 자리를 알면 가려서 넘김');
  const nb = await upd(b.id, { genRef: { id: P.noBox, weight: 50 } });
  assert.equal(nb.status, 400); assert.match(nb.body.error.message, /얼굴 자리를 찾지 못해 가릴 수 없습니다/);
  const pdf = await lib('시설 안내.pdf', Buffer.from('%PDF-1.4 test'), { space: 'marketing', folder: '마케팅/자료', mime: 'application/pdf' });
  const np = await upd(b.id, { genRef: { id: pdf } });
  assert.equal(np.status, 400); assert.match(np.body.error.message, /사진\(이미지\) 파일만/);
  await sql`insert into tenants (id, name) values ('other229', '남의 회사') on conflict do nothing`;
  const other = await lib('남의 헬스장.jpg', await normal(), { tenant: 'other229', space: 'marketing', folder: '마케팅/사진' });
  assert.equal((await upd(b.id, { genRef: { id: other } })).status, 404, '다른 회사 자료는 없는 것처럼');
  assert.equal((await upd(b.id, { genRef: { id: P.t1, weight: 0 } })).status, 400, '세기 1~100');
  assert.equal((await upd(b.id, { genRef: { id: P.t1, weight: 101 } })).status, 400);
  // 팀 밖 직원: 자기 의뢰에도 볼 권한 없는 팀 자료는 404
  const sb = await ctx.staffA.client.ok('POST', '/api/marketing/studio', { brandId: P.brand, kind: 'feed', purpose: 'inquiry', message: '헬스장 소개', quantity: 1 });
  assert.equal((await upd(sb.id, { genRef: { id: P.t1 } }, ctx.staffA.client)).status, 404, '볼 권한 없는 부서·팀 자료');
  // 영상 의뢰에는 참고 사진 칸 없음
  const vb = await ctx.owner.ok('POST', '/api/marketing/studio', { brandId: P.brand, kind: 'reels', purpose: 'inquiry', message: '헬스장 소개 영상', quantity: 1 });
  const vr = await upd(vb.id, { genRef: { id: P.t1 } });
  assert.equal(vr.status, 400); assert.match(vr.body.error.message, /이미지 의뢰에만/);
  // 고른 모델이 참고 사진을 받지 않으면 생성 전에 400(요청 안 보냄)
  assert.ok(P.plain, '참고 사진 칸 없는 이미지 모델이 기본 목록에 있음');
  assert.equal((await upd(b.id, { genRef: { id: P.t1, weight: 60 }, model: P.plain })).status, 200);
  const bad = await ctx.owner.req('PATCH', `/api/marketing/studio/${b.id}`, { action: 'generate' });
  assert.equal(bad.status, 400); assert.match(bad.body.error.message, /고른 모델은 참고 사진을 받지 않습니다/);
  assert.equal((await st()).hf.length, 0, '생성 요청을 보내지 않음');
  // [자동] 모델 → Ideogram 4 에 참고 사진 + 고른 세기
  assert.equal((await upd(b.id, { genRef: { id: P.t1, weight: 60 }, model: null })).status, 200);
  const g = await ctx.owner.ok('PATCH', `/api/marketing/studio/${b.id}`, { action: 'generate' });
  const s = await st();
  assert.equal(s.hf.length, 1, JSON.stringify(g)); assert.equal(s.hfUploads.length, 1);
  const h = s.hf[0];
  assert.equal(h.path, IDEO);
  assert.equal(h.body.image_url, `${FAKE}/hf-files/${s.hfUploads[0].id}.jpg`);
  assert.equal(h.body.image_weight, 60);
  assert.ok(h.body.prompt.length <= 2048, String(h.body.prompt.length));
  assert.ok(h.body.prompt.endsWith('Use the reference photo only for the look of the place: floor, ceiling, walls, lighting and equipment. Make a new composition; do not copy people, papers, signs or screens from it.'), h.body.prompt.slice(-300));
  const [br] = await sql`select result from mkt_briefs where id = ${b.id}`;
  assert.deepEqual(br.result.ref, { id: P.t1, title: '헬스장 현장 1.jpg', weight: 60, masked: false }, '무엇을 보고 만들었는지');
  // 얼굴 가린 사진은 모자이크를 그리지 말라는 줄까지
  await ctl({ anthropicReset: true, hfReset: true });
  const b2 = await ctx.owner.ok('POST', '/api/marketing/studio', { brandId: P.brand, kind: 'feed', purpose: 'inquiry', message: '헬스장 거울 공간', quantity: 1 });
  assert.equal((await upd(b2.id, { genRef: { id: P.mask, weight: 40 } })).status, 200);
  await ctx.owner.ok('PATCH', `/api/marketing/studio/${b2.id}`, { action: 'generate' });
  const h2 = (await st()).hf[0];
  assert.equal(h2.body.image_weight, 40);
  assert.ok(h2.body.prompt.endsWith('never draw pixelated blocks.'), h2.body.prompt.slice(-200));
  // 참고 사진 빼기(null) → 일반 생성(참고 칸 없음)
  await ctl({ anthropicReset: true, hfReset: true });
  const b3 = await ctx.owner.ok('POST', '/api/marketing/studio', { brandId: P.brand, kind: 'feed', purpose: 'inquiry', message: '헬스장 소식', quantity: 1 });
  await upd(b3.id, { genRef: { id: P.t1 } });
  const off = await upd(b3.id, { genRef: null });
  assert.equal(off.body.prompt.genRef, undefined);
  await ctx.owner.ok('PATCH', `/api/marketing/studio/${b3.id}`, { action: 'generate' });
  const h3 = (await st()).hf[0];
  assert.equal(h3.body.image_url, undefined); assert.doesNotMatch(h3.body.prompt, /Use the reference photo only for the look/);
});

// #280(데스크톱 12/10): 기본 새로 그리기 모델(Ideogram 4)이 'Generation failed' → 그 칸을 편집 모델(기본 Qwen 편집)로 현장 참고 사진을 넣어 한 번 다시 · 실패 까닭은 운영 화면 '자세히'에
test('#280 Ideogram 실패 → 편집 모델(현장 참고 사진)로 다시 · 까닭 기록 · 편집 모델로도 안 되면 칸 실패와 까닭', async () => {
  // #281 ⓐ(데스크톱 12/10 — 자막 든 영상 장면을 참고로 넘겨 자막 상자가 따라 그려짐): 글자 든 영상 장면·'확인필요' 사진은 '광고참고' 표시가 있어도 참고 사진에서 뺌
  const id = await slot(P.brand, '헬스장 운동 구역 새 소식');
  const c1 = await produce(id, '헬스장 운동 구역 새 소식');
  assert.ok(!c1.quality.visual.photoId, '빈 사진 칸');
  const img = await normal();
  const frame = await lib('헬스장 영상 장면 3.jpg', img, { folder: '마케팅/영상 장면', tags: ['광고참고'], vision: V({ caption: '헬스장 운동 구역, 아래에 한글 자막', scene: '바닥은 고무 매트다.', text: 'little' }) });
  await sql`update library_files set source = 'video_frame' where id = ${frame}`;
  const unsure = await lib('헬스장 운동 구역 사진.jpg', img, { tags: ['광고참고', '확인필요'], vision: V({ caption: '헬스장 운동 구역', scene: '바닥은 고무 매트다.' }) });
  await ctl({ hfReset: true, hfPolls: 1, hfMode: 'fail_ideogram', anthropicReset: true });
  const f1 = await act(id);
  assert.deepEqual([f1.status, f1.total], ['generating', 1], JSON.stringify(f1));
  const [j0] = (await fillOf(id)).jobs;
  assert.deepEqual([j0.model, j0.look, !!j0.gm], [IDEO, P.t1, false], '처음엔 Ideogram 4 + 현장 사진');
  assert.ok(![frame, unsure].includes(j0.look), '자막 든 영상 장면·확인필요 사진은 참고로 안 씀');
  const f2 = await act(id, { action: 'check' }); // Ideogram 상태 = failed('Generation failed') → 편집 모델로 다시 보냄
  assert.equal(f2.status, 'generating', JSON.stringify(f2));
  const [j1] = (await fillOf(id)).jobs;
  assert.deepEqual([j1.model, j1.gm, j1.look, j1.status], [QWEN, true, P.t1, 'queued'], JSON.stringify(j1));
  assert.equal(j1.fallback.from, IDEO); assert.match(j1.fallback.why, /Generation failed/);
  const s = await st();
  assert.deepEqual(s.hf.map((h) => h.path), [IDEO, QWEN], '두 번째 요청은 편집 모델');
  assert.equal(s.hf[1].body.image_urls.length, 1, '현장 참고 사진을 image_urls 로');
  assert.match(s.hf[1].body.image_urls[0], /\/hf-files\//);
  const f3 = await settle(id);
  assert.equal(f3.status, 'done', JSON.stringify(f3));
  const row = f3.detail.jobs[0];
  assert.equal(row.fallback.from, IDEO, '운영 화면 자세히에 넘긴 기록'); assert.equal(row.model, QWEN); assert.equal(row.where, '표지');
  const [g] = await sql`select meta from library_files where source = 'ai_ref' and meta->'gen'->>'contentId' = ${id}`;
  assert.equal(g.meta.gen.scene, true, '편집 모델로 만든 새 장면');
  const led = await sql`select note, credits from mkt_credit_ledger where content_id = ${id} and kind = 'generate_image' and credits > 0`;
  assert.equal(led.length, 1, `실패한 Ideogram 은 과금 기록 없음 · 편집 모델 1장만(0크레딧 시안 그리기 기록은 뺌) ${JSON.stringify(led)}`);
  await sql`update library_files set deleted_at = now() where id = any(${[frame, unsure]}::uuid[])`; // 아래 시험에 안 섞이게

  // 같은 시설 종류 현장 사진이 없는 칸(시설 낱말 없음) → 넘기지 못함 · 까닭을 칸에 남김
  const id2 = await slot(P.brand, '이번 달 운영 안내');
  await produce(id2, '이번 달 운영 안내');
  await ctl({ hfReset: true, hfPolls: 1, hfMode: 'fail_ideogram', anthropicReset: true });
  const g1 = await act(id2);
  if (g1.status === 'generating') {
    const [k0] = (await fillOf(id2)).jobs;
    if (k0.model === IDEO && !k0.look) {
      const g2 = await settle(id2);
      assert.equal(g2.status, 'failed', JSON.stringify(g2));
      const r0 = g2.detail.jobs[0];
      assert.match(r0.fallback.why, /Generation failed · 편집 모델로 넘기지 못함: 참고할 현장 사진/, JSON.stringify(r0));
      assert.equal(r0.error, 'Generation failed');
      assert.deepEqual((await st()).hf.map((h) => h.path), [IDEO], '편집 모델 요청 없음');
    }
  }
  await ctl({ hfMode: null });
});

test('#280 ③④ 원고의 장마다 사진 장면 한 줄 → 빈 칸 생성 지시문의 \'보여 줄 장면\' · 검사는 그 줄의 사물·행동 기준', async () => {
  const SEE = ['헬스장 러닝머신 앞에서 직원이 회원에게 속도 버튼을 알려 줌', '새로 들어온 근력 기구 옆에 수건과 물병이 놓인 운동 구역'];
  const id = await slot(P.brand, '헬스장 운동 구역 새 소식');
  const c1 = await produce(id, '헬스장 운동 구역 새 소식', SEE);
  assert.equal(c1.quality.coverSee, SEE[0], '표지 장면 한 줄은 quality.coverSee');
  assert.equal(c1.quality.pages[0].see, SEE[1], '장 장면 한 줄은 그 장(see)');
  assert.ok(!c1.quality.pages[1].see, '장면 한 줄이 없는 장은 비움');
  await ctl({ hfReset: true, hfPolls: 1, anthropicReset: true, fillQueue: [{ scene: false, why: '빈 러닝머신만 있음' }] });
  const f1 = await act(id);
  assert.equal(f1.status, 'generating', JSON.stringify(f1));
  const [j0] = (await fillOf(id)).jobs;
  assert.equal(j0.slot, 'cover'); assert.equal(j0.topic, `장면 한 줄: ${SEE[0]}`);
  const s = await st();
  const prompt = s.hf[0].body.prompt;
  assert.match(prompt, /one concrete photo scene written for this card page/, prompt);
  assert.ok(prompt.includes(SEE[0]), '지시문에 장면 한 줄 그대로');
  assert.ok(!/card page title and gist/.test(prompt), '제목·요지 줄은 쓰지 않음');
  const f2 = await settle(id);
  const fc = (await st()).fillChecks.at(-1);
  assert.ok(JSON.stringify(fc.messages).includes(`장면 한 줄: ${SEE[0]}`), '검사에도 장면 한 줄');
  assert.match(fc.system, /적힌 사물과 행동/);
  const row = f2.detail.jobs[0];
  assert.equal(row.status, 'failed', JSON.stringify(f2));
  assert.match(row.error, /장면 한 줄의 사물·행동이 안 보임/, JSON.stringify(row));
  // #281 ⓑ 검사에 걸려 버린 사진도 크레딧이 듦 — 상세 창 숫자·원장 줄에 '검사에 걸려 버림'
  assert.ok(f2.rejected >= 1 && f2.rejectedCredits > 0, JSON.stringify([f2.rejected, f2.rejectedCredits]));
  const led = await sql`select note from mkt_credit_ledger where content_id = ${id} and kind = 'generate_image' and credits > 0`;
  assert.ok(led.length >= 1 && led.every((l) => /검사에 걸려 버림$/.test(l.note)), JSON.stringify(led));
});
