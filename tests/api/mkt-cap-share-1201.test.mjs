// 대표 12/01(데스크톱 02:50 전달): I 월 제작비 상한(사진·영상 합계, 글 비용 제외) — 제작의뢰실에서 바로 생성하는 길도 한도를 넘으면 멈춤 + 관리자 알림(한 달 한 번)
// J 릴스·쇼츠 같은 영상 공용 — 같은 브랜드·같은 날 짝이 이미 영상 제작 요청을 냈으면 이 글은 따로 요청하지 않고, 짝에 영상이 붙으면 같은 파일이 함께 붙어 승인 대기로
// 가짜 AI·가짜 생성 서버로만 — 실제 생성·과금 없음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const SCRIPT = ['아침 7시 문 여는 곳', '기구가 넉넉합니다', '상담은 전화로'];
const draft = (t) => say({ title: t, body: `${t}\n아침 7시에 문을 엽니다.\n문의 032-111-2222`, brief: '매장 장면', why: '', hooks: [], keyword: '운동', script: SCRIPT });
/** 묶음 규칙(릴스·쇼츠)으로 만든 같은 날 칸 한 쌍 */
async function bundlePair() {
  const b = await ctx.owner.ok('POST', '/api/marketing/auto/bundle', { brandId: P.brand, intervalDays: 2, kinds: ['reels', 'shorts'], topicHint: '아침 운동' });
  const rows = await sql`select c.id, c.kind, (c.scheduled_at at time zone 'Asia/Seoul')::date::text as day from mkt_contents c join mkt_rules r on r.id = c.rule_id
    where r.bundle_key = ${b.bundleKey} and c.produced_at is null and c.scheduled_at > now() + interval '1 day' order by c.scheduled_at`;
  for (const r of rows) { const o = rows.find((x) => x.day === r.day && x.kind !== r.kind); if (o) return r.kind === 'reels' ? { reels: r.id, shorts: o.id } : { reels: o.id, shorts: r.id }; }
  throw new Error('같은 날 릴스·쇼츠 칸 없음');
}
async function produce(id, t) {
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where tenant = 'default' and status = 'draft' and produced_at is null and id <> ${id}`;
  await sql`update mkt_contents set produce_at = now() where id = ${id}`;
  await ctl({ anthropicReset: true, anthropicQueue: [draft(t), draft(t)] });
  const run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  assert.ok(run.produced.some((p) => p.id === id && !p.error), JSON.stringify(run.produced));
}
const cur = async (id) => (await sql`select c.status, c.quality, c.current_version, v.media_ids from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', quietStart: 0, quietEnd: 0, leadDays: 3, autoHold: false, videoPause: false, allowSlideshow: false });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '공용짐' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { intro: '동네 헬스장', products: '1개월 회원권', facts: { phone: '032-111-2222' } });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('I 월 제작비 상한: 제작의뢰실 바로 생성도 한도를 넘으면 400(사유) · 관리자 알림 한 달 한 번 · 한도를 비우면 요금제 숫자', async () => {
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`, models: s0.models });
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { costCapKrw: 100 }); // 사진 1장(6.5크레딧 × 크레딧당 최대 70원) > 100원
  await ctl({ anthropicReset: true });
  const b = await ctx.owner.ok('POST', '/api/marketing/studio', { brandId: P.brand, kind: 'feed', purpose: 'inquiry', message: '겨울 회원 모집', quantity: 1 });
  const r = await ctx.owner.req('PATCH', `/api/marketing/studio/${b.id}`, { action: 'generate' });
  assert.equal(r.status, 400);
  assert.match(r.body.error.message, /이번 달 사진·영상 생성 비용 한도 100원을 넘습니다/);
  const r2 = await ctx.owner.req('PATCH', `/api/marketing/studio/${b.id}`, { action: 'generate' });
  assert.equal(r2.status, 400);
  const n = await sql`select dedupe_key from notifications where dedupe_key like 'mktcap:default:%' union all select dedupe_key from notification_digest_items where dedupe_key like 'mktcap:default:%'`;
  assert.ok(n.length >= 1, '관리자 알림');
  assert.equal(new Set(n.map((x) => x.dedupe_key)).size, 1, '한 달 한 번(같은 키)');
  await ctx.owner.ok('PUT', '/api/marketing/auto', { costCapKrw: null });
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: false });
});

test('J 같은 묶음 릴스가 먼저 영상 제작 요청 → 같은 날 쇼츠는 요청 없이 공용 대기(원고도 릴스와 같은 주제) · 릴스 카드에 공용 한 줄 · 릴스 영상이 붙으면 쇼츠에도 같은 파일 · 승인 대기', async () => {
  const { reels, shorts } = await bundlePair();
  await produce(reels, '아침 운동 릴스');
  const [card] = await sql`select id, status from mkt_production_requests where content_id = ${reels} and kind = 'video'`;
  assert.ok(card, '릴스 영상 제작 요청');
  await produce(shorts, '아침 운동 쇼츠');
  assert.equal((await sql`select count(*)::int as n from mkt_production_requests where content_id = ${shorts}`)[0].n, 0, '쇼츠는 따로 요청 안 함');
  const s1 = await cur(shorts);
  assert.equal(s1.quality.shareVideo?.from, reels);
  assert.equal((await sql`select rationale->>'topic' as t from mkt_contents where id = ${shorts}`)[0].t, '아침 운동 릴스', '쇼츠 원고 주제 = 릴스 제목');
  assert.ok(s1.quality.issues.some((x) => /릴스「[^」]+」와 같은 영상\(공용\)이 붙으면 승인 대기로/.test(x)), JSON.stringify(s1.quality.issues));
  assert.match((await sql`select brief from mkt_production_requests where id = ${card.id}`)[0].brief, /릴스·쇼츠 공용 — 같은 9:16 영상을 쇼츠「[^」]+」에도 씀/);
  // 영상 파일(자료실) → 릴스 카드 [제작 승인] → [제작 완료](파일 붙임)
  const data = Buffer.from('fake-mp4');
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source)
    values ('default', 'marketing', '마케팅/영상', '공용 영상.mp4', 'shared.mp4', 'video/mp4', ${data.length}, ${ctx.ownerId}, 'ready', 'upload') returning id`;
  const key = `lib/default/${f.id}/${f.id}.mp4`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  if (card.status === 'needs_approval') await ctx.owner.ok('PATCH', `/api/marketing/auto/requests/${card.id}`, { action: 'approve' });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/requests/${card.id}`, { action: 'done', mediaIds: [f.id], credits: 3 });
  assert.deepEqual((await cur(reels)).media_ids, [f.id], '릴스 새 판에 영상');
  const s2 = await cur(shorts);
  assert.deepEqual(s2.media_ids, [f.id], '쇼츠에도 같은 영상');
  assert.ok(!s2.quality.issues.some((x) => /영상 시안 제작 중/.test(x)), JSON.stringify(s2.quality.issues));
  assert.ok(s2.quality.shareVideo.attachedAt);
  assert.ok(['pending', 'changes'].includes(s2.status), s2.status);
});

test('J 묶음이 아닌(따로 만든 규칙·손으로 만든) 쇼츠는 같은 날 릴스가 있어도 공용 안 함 — 주제가 다를 수 있음', async () => {
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, scheduled_at, status, current_version, created_by, kind, auto, produce_at, is_test, cross_channels, mode)
    select 'default', ${P.brand}, '공용짐 따로 쇼츠', 'youtube', scheduled_at, 'draft', 0, ${ctx.ownerId}, 'shorts', true, now() + interval '30 days', false, ${[]}, 'content'
    from mkt_contents where brand_id = ${P.brand} and kind = 'reels' and current_version > 0 limit 1 returning id`;
  await produce(c.id, '저녁 스트레칭');
  assert.equal((await sql`select count(*)::int as n from mkt_production_requests where content_id = ${c.id} and kind = 'video'`)[0].n, 1, '따로 요청');
  assert.equal((await cur(c.id)).quality.shareVideo, undefined);
});

test('J 짝이 없거나(다른 날) 다른 브랜드면 따로 요청', async () => {
  const other = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '다른짐' })).id;
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, scheduled_at, status, current_version, created_by, kind, auto, produce_at, is_test, cross_channels, mode)
    values ('default', ${other}, '다른짐 쇼츠', 'youtube', now() + interval '2 days', 'draft', 0, ${ctx.ownerId}, 'shorts', true, now() + interval '30 days', false, ${[]}, 'content') returning id`;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${other}`, { intro: '다른 헬스장', products: '회원권' });
  await produce(c.id, '다른짐 쇼츠');
  assert.equal((await sql`select count(*)::int as n from mkt_production_requests where content_id = ${c.id} and kind = 'video'`)[0].n, 1, '다른 브랜드 = 짝 아님');
  assert.equal((await cur(c.id)).quality.shareVideo, undefined);
});
