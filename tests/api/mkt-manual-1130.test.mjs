// 대표 11/30(데스크톱 22:30 전달 — 마케팅 시안 품질 반려 후속):
// A 사람이 누른 다시 만들기·시안 세트는 자동 제작 일시정지와 상관없이 사진 생성 설정(photo_gen)을 따름 — 켜져 있으면 빈 장을 남기고 바로 생성 시작, 꺼져 있으면 예전처럼 뺌
// D 슬라이드쇼 허용이 꺼진 회사의 영상 글은 사진 + 확대 영상을 만들지 않고 처음부터 실제 영상 생성 요청(승인 대기) — 카드에 대본·참고 사진
// E 운영실 이전 요청 기록 한 건씩·전체 닫기(보관)와 되돌리기 — 관리자만, 지우지 않음
// 가짜 AI·가짜 생성 서버로만 시험 — 실제 생성·과금 없음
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
const st = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const CARD = { kicker: '소식', kickerAlts: [], points: [], left: '', right: '', keyword: '', period: '', prices: [] };
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', pose: 'none', facing: 'none', light: 'bright', ...o });
const bands = (top, bottom) => sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: bottom, g: bottom, b: bottom } } })
  .composite([{ input: { create: { width: 1200, height: 750, channels: 3, background: { r: top, g: top, b: top } } }, left: 0, top: 0 }]).jpeg({ quality: 95 }).toBuffer();
async function lib(name, vision) {
  const data = await bands(80, 200);
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision)
    values ('default', 'marketing', '마케팅/사진', ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${sql.json(vision)}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
async function slot(title, { kind = 'feed', days = 3 } = {}) {
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, scheduled_at, status, current_version, created_by, kind, auto, produce_at, is_test, cross_channels, mode)
    values ('default', ${P.brand}, ${title}, 'instagram', now() + make_interval(days => ${days}), 'draft', 0, ${ctx.ownerId}, ${kind}, true, now() + interval '30 days', false, ${[]}, 'content') returning id`;
  return c.id;
}
const cur = async (id) => (await sql`select c.status, c.current_version, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const SLIDES = (t) => [{ role: 'cover', title: t, body: '' }, { role: 'problem', title: '운동을 미루게 되죠', body: '아침엔 춥고' }, { role: 'solution', title: '30분부터', body: '가볍게' },
  { role: 'proof', title: '넓은 공간', body: '기구가 넉넉' }, { role: 'cta', title: '문의', body: '문의 032-111-2222' }];
const feedDraft = (t) => say({ title: t, body: `${t}\n가볍게 들러 보세요.\n문의 032-111-2222`, brief: '실사', why: '', hooks: [], keyword: '운동', card: CARD, slides: SLIDES(t) });
const SCRIPT = ['아침 7시 문 여는 곳', '기구가 넉넉합니다', '샤워실은 매일 청소합니다', '처음이면 둘러보기부터', '상담은 전화로'];
const reelsDraft = say({ title: '수동짐 아침', body: '아침 7시에 문을 엽니다.\n문의 032-111-2222', brief: '매장 실사 장면', why: '', hooks: [], keyword: '운동', script: SCRIPT });
const regen = (id) => ctx.owner.ok('POST', `/api/marketing/auto/contents/${id}`, { action: 'regen' });

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', quietStart: 0, quietEnd: 0, leadDays: 3, autoHold: false, videoPause: false });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '수동짐' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { intro: '동네 헬스장', products: '1개월 회원권', facts: { phone: '032-111-2222' }, video: { method: 'photos' } });
  P.ref = await lib('수동짐 매장 전경.jpg', V({ caption: '밝은 매장 전경', tags: ['매장', '전경'] }));
  P.face = await lib('수동짐 회원 인터뷰.jpg', V({ caption: '회원 인터뷰', tags: ['회원'], faces: true, people: 1 })); // 얼굴 보임 — 참고 사진으로 안 씀
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield'); // 생성 연동(가짜 서버): 이미지 모델 '참고 사진 칸' = image_url
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`, models: s0.models.map((m) => (m.id === 'higgsfield-ai/soul/v2/standard' ? { ...m, ref: 'image_url' } : m)) });
  assert.equal((await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true })).enabled, true);
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('A 자동 제작 일시정지 + 사진 생성 켬: [다시 만들기]는 빈 장을 빼지 않고 남겨 바로 생성 시작(사람이 누름) · 정기 실행은 그대로 멈춤', async () => {
  await ctx.owner.ok('PUT', '/api/marketing/auto', { photoGen: true, autoPause: true });
  const id = await slot('수동짐 아침 운동');
  await ctl({ anthropicReset: true, anthropicQueue: [feedDraft('아침 운동 시작'), feedDraft('아침 운동 시작')], hfReset: true, hfPolls: 1, hfMode: null });
  const r = await regen(id);
  assert.ok(r.id === id, JSON.stringify(r));
  const c = await cur(id);
  const pages = c.quality.pages ?? [];
  assert.ok(pages.length >= 3, `장이 남음: ${pages.length}`);
  assert.ok(pages.some((p) => !p.photoId && p.role !== 'cta'), '사진 없는 장을 빼지 않고 생성 자리로 남김');
  assert.doesNotMatch(c.note ?? '', /사진 없는 장 \d장 뺌/);
  assert.deepEqual([c.quality.fill?.status, c.quality.fill?.by], ['generating', 'manual'], JSON.stringify(c.quality.fill));
  const s = await st();
  assert.ok(s.hf.length >= 1, '생성 제출');
  // #227: 참고 실사는 글(장 제목·요지)과 맞는 사진만 — '매장 전경'은 어느 장과도 맞지 않아 참고 없이 글 내용으로 새로 그림(Ideogram) · 맞는 실사 편집은 mkt-photo-gen-227 에서
  assert.ok(s.hf.every((h) => h.path === 'ideogram/v4.0'), JSON.stringify(s.hf.map((h) => h.path)));
  // 정기 실행(자동)은 일시정지라 다른 칸을 만들지 않음
  const other = await slot('수동짐 저녁 운동', { days: 4 });
  await sql`update mkt_contents set produce_at = now() where id = ${other}`;
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.equal((await sql`select produced_at from mkt_contents where id = ${other}`)[0].produced_at, null, '일시정지 중 자동 제작 안 함');
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where id = ${other}`;
});

test('A 사진 생성 꺼짐이면 [다시 만들기]도 생성하지 않음 — 사진 없는 장은 글 카드(#235 빼지 않음)', async () => {
  await ctx.owner.ok('PUT', '/api/marketing/auto', { photoGen: false, autoPause: true });
  const id = await slot('수동짐 점심 운동', { days: 5 });
  await ctl({ anthropicReset: true, anthropicQueue: [feedDraft('점심 운동'), feedDraft('점심 운동')], hfReset: true });
  await regen(id);
  const c = await cur(id);
  assert.ok((c.quality.pages ?? []).every((p) => p.photoId || p.role === 'cta' || (p.card && p.need !== 'gen')), JSON.stringify((c.quality.pages ?? []).map((p) => [p.role, !!p.photoId, !!p.card])));
  assert.match(c.note, /글 카드 \d장/); assert.doesNotMatch(c.note, /사진 없는 장 \d장 뺌/);
  assert.equal(c.quality.fill, undefined, '생성 안 함');
  assert.equal((await st()).hf.length, 0);
});

test('D 슬라이드쇼 허용 꺼짐(기본): 릴스는 사진 영상을 만들지 않고 실제 영상 생성 요청(승인 대기) — 대본·참고 사진(얼굴 사진 뺌)·비용 · 관리자 승인 뒤 제작 대기', async () => {
  await ctx.owner.ok('PUT', '/api/marketing/auto', { photoGen: false, autoPause: false, allowSlideshow: false });
  const id = await slot('수동짐 릴스', { kind: 'reels', days: 2 });
  await sql`update mkt_contents set produce_at = now() where id = ${id}`;
  await ctl({ anthropicReset: true, anthropicQueue: [reelsDraft, reelsDraft] });
  const run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.ok(run.produced.some((p) => p.id === id && !p.error), JSON.stringify(run.produced));
  assert.equal((await sql`select count(*)::int as n from mkt_briefs where content_id = ${id}`)[0].n, 0, '사진 + 확대 영상(슬라이드쇼) 안 만듦');
  const c = await cur(id);
  assert.equal(c.media_ids.length, 0); assert.doesNotMatch(c.note ?? '', /사진 영상/);
  const [q] = await sql`select kind, status, reason, brief, est_credits::float8 as est, ref_ids from mkt_production_requests where content_id = ${id}`;
  assert.deepEqual([q.kind, q.status, q.est], ['video', 'needs_approval', 3]);
  assert.match(q.reason, /실제 영상 생성 약 3크레딧\(약 [\d,]+~[\d,]+원\) — 대본·참고 사진을 확인하고 승인하면 제작/);
  assert.match(q.brief, /^실제 영상 생성 요청/);
  assert.match(q.brief, /대본\n- 아침 7시 문 여는 곳\n- 기구가 넉넉합니다/);
  assert.deepEqual(q.ref_ids, [P.ref], '같은 브랜드 실사만(얼굴 보이는 사진 뺌)');
  const view = await ctx.owner.ok('GET', '/api/marketing/auto');
  const card = view.requests.find((x) => x.content_id === id);
  assert.deepEqual([card.status, card.ref_ids], ['needs_approval', [P.ref]], '승인 화면에 참고 사진');
  const rid = (await sql`select id from mkt_production_requests where content_id = ${id}`)[0].id;
  assert.equal((await ctx.staffA.client.req('PATCH', `/api/marketing/auto/requests/${rid}`, { action: 'approve' })).status, 403, '승인은 관리자만');
  assert.equal((await ctx.owner.ok('PATCH', `/api/marketing/auto/requests/${rid}`, { action: 'approve' })).status, 'open');
});

test('D 슬라이드쇼 허용 켬이면 예전처럼 사진 영상(비용 0) — 생성 요청은 승인 없이 열린 카드', async () => {
  await ctx.owner.ok('PUT', '/api/marketing/auto', { allowSlideshow: true });
  const id = await slot('수동짐 쇼츠', { kind: 'reels', days: 2 });
  await sql`update mkt_contents set produce_at = now() where id = ${id}`;
  await ctl({ anthropicReset: true, anthropicQueue: [reelsDraft, reelsDraft] });
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.equal((await sql`select count(*)::int as n from mkt_briefs where content_id = ${id}`)[0].n, 1, '사진 영상 의뢰');
  const [q] = await sql`select status, reason, ref_ids from mkt_production_requests where content_id = ${id}`;
  assert.notEqual(q.status, 'needs_approval', q.reason ?? ''); assert.deepEqual(q.ref_ids, []);
  await ctx.owner.ok('PUT', '/api/marketing/auto', { allowSlideshow: false });
});

test('E 운영실 이전 요청: 열린 요청 수 · 한 건 닫기 · 남은 기록 모두 닫기 · 되돌리기 · 관리자만 · 다른 회사 기록은 그대로', async () => {
  await sql`insert into mkt_ops_requests (tenant, src_id, text, status, created_at) values
    ('default', 'r1', '릴스 2개 만들어 주세요', 'delivered', now() - interval '3 days'),
    ('default', 'r2', '블로그 사진 바꿔 주세요', 'pending', now() - interval '2 days'),
    ('default', 'r3', '광고 문구 다시', 'claimed', now() - interval '1 day')`;
  const [ot] = await sql`select id from tenants where id <> 'default' limit 1`;
  if (ot) await sql`insert into mkt_ops_requests (tenant, src_id, text, status) values (${ot.id}, 'x1', '다른 회사 요청', 'pending')`;
  let g = await ctx.owner.ok('GET', '/api/marketing/ops-requests');
  assert.deepEqual(g.counts, { total: 3, live: 3, open: 2, archived: 0 }); assert.equal(g.canEdit, true);
  assert.equal((await ctx.staffA.client.ok('GET', '/api/marketing/ops-requests')).canEdit, false);
  assert.equal((await ctx.staffA.client.req('POST', '/api/marketing/ops-requests', { action: 'archive', all: true })).status, 403, '관리자만');
  assert.equal((await ctx.owner.req('POST', '/api/marketing/ops-requests', { action: 'archive' })).status, 400, '고를 것 없음');
  const r2 = g.requests.find((r) => r.text.startsWith('블로그')).id;
  assert.equal((await ctx.owner.ok('POST', '/api/marketing/ops-requests', { action: 'archive', ids: [r2] })).n, 1);
  g = await ctx.owner.ok('GET', '/api/marketing/ops-requests');
  assert.deepEqual(g.counts, { total: 3, live: 2, open: 1, archived: 1 });
  assert.equal((await ctx.owner.ok('POST', '/api/marketing/ops-requests', { action: 'archive', all: true })).n, 2, '남은 것 전체');
  g = await ctx.owner.ok('GET', '/api/marketing/ops-requests');
  assert.deepEqual(g.counts, { total: 3, live: 0, open: 0, archived: 3 });
  assert.equal((await ctx.owner.ok('POST', '/api/marketing/ops-requests', { action: 'restore', ids: [r2] })).n, 1);
  assert.deepEqual((await ctx.owner.ok('GET', '/api/marketing/ops-requests')).counts, { total: 3, live: 1, open: 1, archived: 2 });
  const rows = await sql`select tenant, archived_at, archived_by from mkt_ops_requests order by src_id`;
  assert.equal(rows.length, ot ? 4 : 3, '지우지 않음');
  if (ot) assert.equal(rows.find((r) => r.tenant === ot.id).archived_at, null, '다른 회사 기록은 그대로');
  assert.ok(rows.filter((r) => r.archived_at).every((r) => r.archived_by === ctx.ownerId));
  const [a] = await sql`select count(*)::int as n from audit_logs where action = 'mkt.ops_requests_archive'`.catch(() => [{ n: -1 }]);
  assert.ok(a.n === -1 || a.n >= 2, '감사 기록');
});
