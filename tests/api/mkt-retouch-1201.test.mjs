// 12/01 대표 승인 '재변환 시험'(하이링크 실사 3장 + 영상 1편, 합계 $3 안): 관리자 전용 수동 길 —
// 사진 → 방식(사람 지우기·시설 채우기·프리미엄 리뉴얼) + 편집 모델(Qwen Image 3 Edit·Grok Image 2.0, image_urls) → '마케팅/AI 보정' 새 파일(원본 보존·기록)
// → 그 사진으로 영상(Kling 3.0 Turbo 이미지→영상, 1080p 5초) · 실행 전 예상 금액(/estimate)으로 누적 $3 넘으면 거절(실패 포함) · 시설 채우기 = '연출 컷' 꼬리표
// D-29: 글 내용과 관련 없는 사진은 표지에도 안 씀 · 회원 신체 사진(비포·애프터)은 자동 사용 제외
// 가짜 Higgsfield 로만 — 실제 생성·과금 없음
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
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', pose: 'none', facing: 'none', light: 'bright', ...o });
async function lib(name, vision = null, { width = 900, height = 1200 } = {}) {
  const data = await sharp({ create: { width, height, channels: 3, background: { r: 90, g: 130, b: 170 } } }).composite([{ input: { create: { width, height: 500, channels: 3, background: { r: 210, g: 205, b: 190 } } }, left: 0, top: 0 }]).jpeg().toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision)
    values ('default', 'marketing', '마케팅/사진', ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${vision ? sql.json(vision) : null}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const trial = (b, c = ctx.owner) => c.req('POST', '/api/marketing/retouch-trial', b);

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`, models: s0.models });
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true });
  P.photo = await lib('하이링크 커뮤니티 헬스장.jpg');
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('재변환 시험: 관리자만 · 사람 지우기(Qwen Edit, image_urls·3:4) → AI 보정 새 파일(원본 보존·기록) · 시설 채우기(Grok) = 연출 컷 · 그 사진으로 영상(Kling 3.0 Turbo 1080p 5초)', async () => {
  assert.equal((await ctx.staffA.client.req('GET', '/api/marketing/retouch-trial')).status, 403, '관리자만');
  let v = await ctx.owner.ok('GET', '/api/marketing/retouch-trial');
  assert.deepEqual([v.capUsd, v.spentUsd, v.runs.length], [5, 0, 0], '12/03 대표 승인: 비교 시험용 $3 → $5');
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.04' });
  const r1 = await trial({ action: 'image', fileId: P.photo, method: 'remove_people', model: 'alibaba/qwen-image-3/edit', aspect: '3:4' });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.run.status, 'done', JSON.stringify(r1.body.run));
  const s1 = await st();
  assert.equal(s1.hf[0].path, 'alibaba/qwen-image-3/edit');
  assert.match(s1.hf[0].body.image_urls[0], /\/hf-files\//, '자료실 사진을 올린 주소');
  assert.deepEqual([s1.hf[0].body.aspect_ratio, s1.hf[0].body.resolution], ['3:4', '2k']);
  assert.match(s1.hf[0].body.prompt, /^Remove every person/);
  assert.equal(s1.hfEstimates[0].path, 'alibaba/qwen-image-3/edit', '실행 전에 예상 금액 확인');
  const [out] = await sql`select folder, tags, source, meta, mime_type from library_files where id = ${r1.body.run.resultId}`;
  assert.deepEqual([out.folder, out.mime_type, out.meta.retouch.from, out.meta.retouch.method], ['마케팅/AI 보정', 'image/jpeg', P.photo, 'remove_people']);
  assert.ok(!out.tags.includes('연출 컷'));
  assert.equal((await sql`select count(*)::int as n from library_files where id = ${P.photo} and deleted_at is null`)[0].n, 1, '원본 그대로');
  const r2 = await trial({ action: 'image', fileId: P.photo, method: 'fill', model: 'xai/grok-imagine-image-2.0', aspect: '9:16' });
  assert.equal(r2.body.run.status, 'done');
  const [o2] = await sql`select tags, meta from library_files where id = ${r2.body.run.resultId}`;
  assert.ok(o2.tags.includes('연출 컷') && o2.meta.retouch.staged, '시설 채우기 = 연출 컷 꼬리표(막지 않음)');
  assert.equal((await st()).hf[1].body.quality, 'medium');
  const r3 = await trial({ action: 'video', fileId: r1.body.run.resultId, seconds: 5 });
  assert.equal(r3.status, 200, JSON.stringify(r3.body));
  const s3 = await st(); const vreq = s3.hf[2];
  assert.equal(vreq.path, 'kling-video/v3.0-turbo/image-to-video');
  assert.deepEqual([vreq.body.duration, vreq.body.resolution, /\/hf-files\//.test(vreq.body.image_url)], [5, '1080p', true]);
  let run = r3.body.run;
  for (let k = 0; k < 5 && run.status === 'generating'; k++) run = (await trial({ action: 'check', runId: run.id })).body.run;
  assert.equal(run.status, 'done', JSON.stringify(run));
  assert.equal((await sql`select mime_type from library_files where id = ${run.resultId}`)[0].mime_type, 'video/mp4');
  v = await ctx.owner.ok('GET', '/api/marketing/retouch-trial');
  assert.equal(Math.round(v.spentUsd * 1000), 120, '0.04 × 3');
  const [a] = await sql`select count(*)::int as n from audit_logs where action = 'mkt.retouch_trial'`;
  assert.equal(a.n, 3);
});

test('재변환 시험 안전장치: 예상 금액으로 누적 $5(12/03 대표 승인, 처음 $3) 넘으면 실행 안 함(요청 0건) · 응답 받은 거절(403 크레딧 부족)은 과금 없음 = 누적에 안 넣음(12/03 #167) · 서버 오류(접수됐는지 모름)는 예상 금액을 누적에 넣음', async () => {
  await ctl({ hfReset: true, hfEstimateUsd: '4.95' });
  const r = await trial({ action: 'image', fileId: P.photo, method: 'premium', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r.status, 400); assert.match(r.body.error.message, /누적 한도 \$5 를 넘습니다/);
  assert.equal((await st()).hf.length, 0, '생성 요청 없음');
  await ctl({ hfEstimateUsd: '0.5', hfMode: 'credits' });
  const r2 = await trial({ action: 'image', fileId: P.photo, method: 'premium', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r2.status, 400); assert.match(r2.body.error.message, /생성 요청 실패/);
  let v = await ctx.owner.ok('GET', '/api/marketing/retouch-trial');
  assert.equal(Math.round(v.spentUsd * 1000), 120, '403 거절 = 과금 없음 → 누적 그대로');
  assert.deepEqual([v.runs[0].status, v.runs[0].refundedUsd], ['failed', 0.5]); assert.match(v.runs[0].refundWhy, /요청 거절\(HTTP 403\)/);
  await ctl({ hfMode: 'server500' });
  const r3 = await trial({ action: 'image', fileId: P.photo, method: 'premium', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r3.status, 400); assert.match(r3.body.error.message, /생성 요청 실패: HTTP 500/);
  v = await ctx.owner.ok('GET', '/api/marketing/retouch-trial');
  assert.equal(Math.round(v.spentUsd * 1000), 620, '서버 오류는 접수됐는지 몰라 예상 금액 누적(보수적으로)');
  assert.deepEqual([v.runs[0].status, v.runs[0].refundedUsd ?? null], ['failed', null]);
  await ctl({ hfMode: null });
});

// 12/01 로컬 시험 결과(사진 3장 $0.24 콘솔 일치 · 영상은 예상 금액을 못 읽어 실행 안 됨 · 가로 원본에 3:4 → 장소가 달라 보임)
test('12/01 보완: 영상 예상 금액이 다른 모양이면 넓게 읽음({estimate:{usd}}) · 그래도 못 읽으면 보수 단가($0.125/초)로 세고 응답 원문 기록 · 비율 기본 = 원본에 가장 가까운 비율 · 구도·고정물 유지 지시', async () => {
  await ctl({ hfReset: true, hfPolls: 0, hfMode: null, hfEstimateUsd: '0.04', hfEstimateVideoRaw: { estimate: { usd: '0.61' } } });
  const v0 = (await ctx.owner.ok('GET', '/api/marketing/retouch-trial')).spentUsd;
  // 가로 사진(1600×1200) + 비율을 안 고르면 = 4:3 · 지시문에 구도·문·입간판 유지
  const wide = await lib('하이링크 로비 가로.jpg', null, { width: 1600, height: 1200 });
  const r1 = await trial({ action: 'image', fileId: wide, method: 'premium', model: 'xai/grok-imagine-image-2.0' });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const s1 = await st();
  assert.equal(s1.hf[0].body.aspect_ratio, '4:3', '원본에 가장 가까운 비율');
  assert.match(s1.hf[0].body.prompt, /Keep the exact camera position, angle, framing and composition/);
  assert.match(s1.hf[0].body.prompt, /standing signboards/);
  assert.equal(r1.body.run.aspect, '4:3');
  // 영상: 예상 금액이 { estimate: { usd } } 모양이어도 읽음
  const r2 = await trial({ action: 'video', fileId: wide, seconds: 5 });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.deepEqual([r2.body.run.estUsd, r2.body.run.estFrom], [0.61, 'api']);
  // 12/02 로컬(3:4 사진 → 3:4 영상): 영상 모델은 비율 칸이 없고 시작 사진 비율을 따름 → 기본 9:16 으로 가운데 자른 사진을 보냄
  const up2 = (await st()).hfUploads.at(-1);
  assert.deepEqual([up2.contentType, up2.width, up2.height], ['image/jpeg', 675, 1200], '1600×1200 → 가운데 675×1200(9:16)');
  assert.equal(r2.body.run.aspect, '9:16 가운데 자르기');
  assert.equal((await st()).hf.at(-1).body.aspect_ratio, undefined, '영상 요청에는 비율 칸을 안 넣음(문서에 없음)');
  // 못 읽는 모양(크레딧만) → 보수 단가 $0.125 × 5초 = $0.625 로 세고 실행(12/02 콘솔 실측 $0.104/초 × 1.2) · 응답 원문 기록
  await ctl({ hfEstimateVideoRaw: { cost: { credits: 6 }, note: 'per request' } });
  const r3 = await trial({ action: 'video', fileId: wide, seconds: 5, aspect: 'auto' });
  assert.equal(r3.status, 200, JSON.stringify(r3.body));
  const up3 = (await st()).hfUploads.at(-1);
  assert.deepEqual([up3.width, up3.height, r3.body.run.aspect], [1600, 1200, '원본 비율'], '원본 비율 = 자르지 않음');
  assert.deepEqual([r3.body.run.estUsd, r3.body.run.estFrom], [0.625, 'fallback']);
  assert.match(r3.body.run.estRaw, /"credits":6/);
  assert.equal((await st()).hf.filter((x) => /video/.test(x.path)).length, 2, '영상 두 번 다 제출');
  const v = await ctx.owner.ok('GET', '/api/marketing/retouch-trial');
  assert.equal(Math.round((v.spentUsd - v0) * 1000), 40 + 610 + 625, '사진 0.04 + 영상 0.61 + 보수 단가 0.625');
  // 사진도 예상 금액 응답을 못 읽으면 보수 단가($0.15)로 셈
  await ctl({ hfEstimateVideoRaw: null, hfReset: true, hfMode: null });
  await ctl({ hfEstimateUsd: 'abc' });
  const r4 = await trial({ action: 'image', fileId: wide, method: 'premium', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r4.status, 200, '사진도 못 읽으면 보수 단가($0.15)로 실행');
  assert.deepEqual([r4.body.run.estUsd, r4.body.run.estFrom], [0.15, 'fallback']);
  await ctl({ hfEstimateUsd: '0.04' });
});

test('D-29 글과 관련 없는 사진은 표지에도 안 씀(맞는 사진이 없으면 단색 표지 → 수정 요청) · 회원 신체 사진(비포·애프터)은 관련 있어도 안 씀', async () => {
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', quietStart: 0, quietEnd: 0, leadDays: 3, autoHold: false, photoGen: false });
  const brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '관련짐' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${brand}`, { intro: '동네 헬스장', products: '회원권', facts: { phone: '032-111-2222' } });
  const unrelated = await lib('관련짐 주차장.jpg', V({ caption: '지하 주차장 입구', tags: ['주차장'] }));
  const body = await lib('관련짐 러닝머신 비포 애프터.jpg', V({ caption: '러닝머신 회원 비포 애프터 비교', tags: ['러닝머신'] }));
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, scheduled_at, status, current_version, created_by, kind, auto, produce_at, is_test, cross_channels, mode)
    values ('default', ${brand}, '관련짐 러닝머신', 'instagram', now() + interval '3 days', 'draft', 0, ${ctx.ownerId}, 'feed', true, now(), false, ${[]}, 'content') returning id`;
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where tenant = 'default' and status = 'draft' and produced_at is null and id <> ${c.id}`;
  const CARD = { kicker: '소식', kickerAlts: [], points: [], left: '', right: '', keyword: '', period: '', prices: [] };
  const d = say({ title: '러닝머신 새로 들어왔어요', body: '러닝머신 새로 들어왔어요\n아침에 가볍게 걸어 보세요.\n문의 032-111-2222', brief: '', why: '', hooks: [], keyword: '', card: CARD,
    slides: [{ role: 'cover', title: '러닝머신 새로 들어왔어요', body: '' }, { role: 'solution', title: '러닝머신 10대', body: '기다리지 않아요' }, { role: 'cta', title: '문의', body: '문의 032-111-2222' }] });
  await ctl({ anthropicReset: true, anthropicQueue: [d, d] });
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const [r] = await sql`select c.quality, v.media_ids from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${c.id}`;
  const used = [r.quality.visual?.photoId, ...(r.quality.visual?.photoIds ?? []), ...(r.quality.pages ?? []).map((p) => p.photoId)].filter(Boolean);
  assert.ok(!used.includes(unrelated), '글과 관련 없는 주차장 사진은 표지에도 안 씀');
  assert.ok(!used.includes(body), '회원 신체 사진은 안 씀');
  assert.deepEqual(used, [], `맞는 사진이 없으면 사진 없이(관련 없는 사진으로 채우지 않음): ${JSON.stringify(r.quality.visual)}`);
  const stockOf = async () => (await ctx.owner.ok('GET', '/api/marketing/auto')).brands.find((b) => b.id === brand).stock;
  const s1 = await stockOf();
  await lib('관련짐 교정 전후 사진.jpg', V({ caption: '회원 교정 전후', tags: ['교정'] }));
  assert.equal((await stockOf()).usable, s1.usable, '재고에도 회원 신체 사진은 안 셈');
});
