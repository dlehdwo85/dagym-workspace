// 12/03 03:50 데스크톱(대표 '비교 시험 승인' 뒤 Grok 3장도 모두 'AI·CG 티'로 걸림 — 통째로 새로는 두 편집 모델 모두 실사 느낌이 안 남) → 방향 재검토:
//  ① '현장 그대로 다듬기' = 사진마다 AI 가 지울 물건만 위치와 함께 고름 → 편집 모델에 '이것들만 지우고 나머지는 그대로' → 서버 색 보정(0원) · 지울 것이 없으면 편집 모델 없이 색 보정만
//  ② '색 보정만'(서버, 0원) = 비교 기준 · ③ 시험 칸 모델 후보 Seedream 5.0 Pro·Kling Image 4.0(Higgsfield 문서 확인 — 모델마다 받는 칸 따로)
//  ④ '사진 보정 결과' 카드 대표 판단 [쓸 만함]/[안 됨] — 쓸 만함 = 검사 걸림·시험 칸 결과여도 시안 사진 후보, 안 됨 = 검사 통과여도 뺌 · AI 검사와 다른 판단 수
//  ⑤ 시험 한도 $5(대표 승인) — 가짜 Higgsfield·가짜 AI 로만, 실제 생성·과금 없음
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
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', pose: 'none', facing: 'none', light: 'bright', ...o });
const upPath = (key) => path.join(tmpdir(), 'workos-test', 'uploads', key);
async function lib(name, vision = null, { width = 900, height = 1200 } = {}) {
  // 아래 반은 어두운 바닥, 위 띠는 밝은 벽, 가운데 새하얀 조명(빛번짐) 칸
  const data = await sharp({ create: { width, height, channels: 3, background: { r: 70, g: 95, b: 120 } } })
    .composite([{ input: { create: { width, height: 500, channels: 3, background: { r: 215, g: 205, b: 185 } } }, left: 0, top: 0 },
      { input: { create: { width: 200, height: 120, channels: 3, background: { r: 255, g: 255, b: 255 } } }, left: 350, top: 40 }]).jpeg({ quality: 95 }).toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision)
    values ('default', 'marketing', '마케팅/사진', ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${vision ? sql.json(vision) : null}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(upPath(key)), { recursive: true });
  await writeFile(upPath(key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const trial = (b, c = ctx.owner) => c.req('POST', '/api/marketing/retouch-trial', b);
const bytesOf = async (id) => { const [f] = await sql`select storage_key from library_files where id = ${id}`; return (await import('node:fs/promises')).readFile(upPath(f.storage_key)); };
const photoIds = async () => (await ctx.owner.ok('GET', '/api/marketing/photos')).items.map((x) => x.id);

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`, models: s0.models });
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true });
  P.photo = await lib('하이링크 커뮤니티 헬스장.jpg', V({ caption: '헬스장' }));
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('색 보정만(서버, 0원): 편집 모델·예상 금액 요청 없음 · 밝은 곳을 눌러 하얗게 날아간 칸도 255 아래로 · 결과 = 자료실 새 파일(원본 그대로) + 광고 품질 검사 + 원본|결과 비교 사진 · 한도 $5', async () => {
  await ctl({ hfReset: true, anthropicReset: true });
  const v0 = await ctx.owner.ok('GET', '/api/marketing/retouch-trial');
  assert.equal(v0.capUsd, 5, '12/03 대표 승인 $5');
  assert.ok(v0.methods.some((m) => m.key === 'clean') && v0.methods.some((m) => m.key === 'tone'), JSON.stringify(v0.methods));
  assert.ok(v0.models.some((m) => m.key === 'bytedance/seedream/v5.0/pro/edit') && v0.models.some((m) => m.key === 'kling-image/v4.0/edit'));
  const looks0 = (await st()).looks.length;
  const r = await trial({ action: 'image', fileId: P.photo, method: 'tone', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const run = r.body.run;
  assert.deepEqual([run.status, run.model, run.estUsd], ['done', 'server', 0], JSON.stringify(run));
  assert.match(run.tone, /밝기 .*밝은 곳 눌러 빛번짐 줄임/);
  const s = await st();
  assert.deepEqual([s.hf.length, (s.hfEstimates ?? []).length], [0, 0], '편집 모델·예상 금액 요청 없음');
  assert.equal(s.looks.length - looks0, 1, '광고 품질 검사 한 번');
  assert.equal(r.body.spentUsd, v0.spentUsd, '시험 누적 금액 그대로');
  assert.ok(run.check?.ok && run.compareId, JSON.stringify(run));
  const [out] = await sql`select tags, meta, source, folder from library_files where id = ${run.resultId}`;
  assert.deepEqual([out.meta.retouch.method, out.meta.retouch.from, out.source, out.folder], ['tone', P.photo, 'ai_ref', '마케팅/AI 보정']);
  assert.ok(out.tags.includes('색 보정') && !out.tags.includes('연출 컷'));
  // 실제로 색이 바뀜 · 새하얀 조명 칸이 눌림
  const before = await sharp(await bytesOf(P.photo)).stats(); const after = await sharp(await bytesOf(run.resultId)).stats();
  assert.notDeepEqual(before.channels.map((c) => Math.round(c.mean)), after.channels.map((c) => Math.round(c.mean)), '색이 바뀜');
  // stats() 는 extract 를 무시하고 사진 전체를 잼(JPEG 모서리 울림 포함) — 잘라 낸 뒤 다시 읽어서 잰다
  const hi = await sharp(await sharp(await bytesOf(run.resultId)).extract({ left: 400, top: 70, width: 100, height: 60 }).png().toBuffer()).stats();
  assert.ok(hi.channels.every((c) => c.max < 252), `날아간 칸 눌림 ${hi.channels.map((c) => c.max)}`);
  assert.equal((await sql`select count(*)::int as n from library_files where id = ${P.photo} and deleted_at is null`)[0].n, 1, '원본 그대로');
});

test('현장 그대로 다듬기: AI 가 고른 물건만 지우라는 지시(번호·위치) — 영어가 아닌 줄은 버림 · 원본 비율 · 다른 업체 지우기·화면 끄기 줄 없음 · 결과에 서버 색 보정·지운 것 기록', async () => {
  await ctl({ hfReset: true, hfPolls: 1, hfMode: null, hfEstimateUsd: '0.05', anthropicReset: true,
    clutterQueue: [{ items: [{ en: 'the white water dispenser at the right edge of the room', ko: '오른쪽 흰 정수기' }, { en: '정수기', ko: '정수기' },
      { en: 'the paper notice taped on the glass door', ko: '유리문 종이 안내문' }] }] });
  const v0 = (await ctx.owner.ok('GET', '/api/marketing/retouch-trial')).spentUsd;
  const r = await trial({ action: 'image', fileId: P.photo, method: 'clean', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const s = await st();
  assert.equal(s.clutters.length, 1); assert.match(s.clutters[0].system, /^MKT_CLUTTER/); assert.match(s.clutters[0].system, /지우지 말 것: 이 시설의 기구·기기/);
  assert.equal(s.hf.length, 1); assert.equal(s.hf[0].path, 'alibaba/qwen-image-3/edit');
  const pr = s.hf[0].body.prompt;
  assert.match(pr, /^Edit this real photograph minimally\. Remove only the following, nothing else: \(1\) the white water dispenser at the right edge of the room; \(2\) the paper notice taped on the glass door\. /);
  assert.match(pr, /Everything else stays exactly as in the original photo/); assert.match(pr, /Do not restyle, relight, retouch/);
  // 12/03 16:40 데스크톱 2): 기구·단말 제조사 상표·모델명 글자는 늘 함께 지움(같은 재질 민무늬 면) · 단말 화면은 꺼진 검은 화면
  assert.match(pr, /\. Also erase every manufacturer brand name, model name, logo and printed lettering on the fitness equipment, machines, gates, terminals and kiosks, leaving a plain clean surface of the same material and color in its place; every terminal and kiosk screen is switched off and plain black\./);
  assert.doesNotMatch(pr, /정수기|\(3\)|Erase every third-party|Create a brand-new/, '고른 것만 · 다른 줄 없음');
  assert.equal(s.hf[0].body.aspect_ratio, '3:4', '원본 비율');
  let run = r.body.run;
  for (let k = 0; k < 5 && run.status === 'generating'; k++) run = (await trial({ action: 'check', runId: run.id })).body.run;
  assert.equal(run.status, 'done', JSON.stringify(run));
  assert.deepEqual([run.remove, run.brands], [['오른쪽 흰 정수기', '유리문 종이 안내문'], true]);
  assert.match(run.tone, /밝기/);
  const [out] = await sql`select tags, meta, description from library_files where id = ${run.resultId}`;
  assert.deepEqual([out.meta.retouch.method, out.meta.retouch.removed, !!out.meta.retouch.staged], ['clean', ['오른쪽 흰 정수기', '유리문 종이 안내문'], false], '연출 컷 아님(현장 그대로)');
  assert.match(out.meta.retouch.tone, /밝기/); assert.ok(out.tags.includes('현장 그대로')); assert.match(out.description, /지운 것: 오른쪽 흰 정수기·유리문 종이 안내문·기구·단말 상표·모델명 글자/);
  assert.equal(Math.round(((await ctx.owner.ok('GET', '/api/marketing/retouch-trial')).spentUsd - v0) * 1000), 50, '예상 금액만큼 누적');
  P.clean = run.resultId;
});

test('현장 그대로 다듬기: 지울 물건도 상표 글자도 없으면 편집 모델 없이 색 보정만(0원) · 사람이 보이는 사진은 사람도 지울 목록에 · AI 비서가 답을 못 하면 실행 안 함', async () => {
  await ctl({ hfReset: true, anthropicReset: true });
  const r = await trial({ action: 'image', fileId: P.photo, method: 'clean', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.run.status, r.body.run.model, r.body.run.estUsd, r.body.run.remove], ['done', 'server', 0, []]);
  assert.equal((await st()).hf.length, 0, '편집 모델 안 부름');
  const crowd = await lib('하이링크 게이트 사람.jpg', V({ people: 2, faces: true }));
  await ctl({ hfReset: true, hfPolls: 0, hfEstimateUsd: '0.05' });
  const r2 = await trial({ action: 'image', fileId: crowd, method: 'clean', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.match((await st()).hf[0].body.prompt, /nothing else: \(1\) every person in the photo\./);
  assert.deepEqual(r2.body.run.remove, ['사람']);
  await ctl({ hfReset: true, clutterQueue: [{ httpError: 400, errorType: 'invalid_request_error', message: 'bad' }] });
  const r3 = await trial({ action: 'image', fileId: P.photo, method: 'clean', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r3.status, 400); assert.match(r3.body.error.message, /지울 물건을 찾지 못해 실행하지 않았습니다/);
  assert.equal((await st()).hf.length, 0);
});

test('시험 칸 모델 후보: Seedream 5.0 Pro edit(추가 칸 없음) · Kling Image 4.0 edit(입력 사진 = @image_1) — 둘 다 image_urls·2k·고른 비율', async () => {
  await ctl({ hfReset: true, hfPolls: 0, hfMode: null, hfEstimateUsd: '0.06', anthropicReset: true });
  const a = await trial({ action: 'image', fileId: P.photo, method: 'premium', model: 'bytedance/seedream/v5.0/pro/edit', aspect: '4:3' });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const b = await trial({ action: 'image', fileId: P.photo, method: 'premium', model: 'kling-image/v4.0/edit' });
  assert.equal(b.status, 200, JSON.stringify(b.body));
  const s = await st();
  assert.deepEqual(s.hf.map((x) => x.path), ['bytedance/seedream/v5.0/pro/edit', 'kling-image/v4.0/edit']);
  assert.deepEqual(Object.keys(s.hf[0].body).sort(), ['aspect_ratio', 'image_urls', 'prompt', 'resolution'], '받는 칸만(추가 칸 거절 모델)');
  assert.deepEqual([s.hf[0].body.aspect_ratio, s.hf[0].body.resolution, s.hf[1].body.aspect_ratio], ['4:3', '2k', '3:4']);
  assert.match(s.hf[1].body.prompt, /^The photo to edit is @image_1\. Keep the same place and design/);
  assert.equal(s.hf[1].body.quality, undefined);
  assert.deepEqual(s.hfEstimates.slice(-2).map((x) => x.path), ['bytedance/seedream/v5.0/pro/edit', 'kling-image/v4.0/edit'], '실행 전 예상 금액');
});

test('사진 보정 결과 대표 판단: 쓸 만함 = 검사 걸림·시험 칸 결과여도 사진 후보에 · 안 됨 = 검사 통과여도 뺌 · 다시 누르면 지움 · AI 검사와 다른 판단 수 · 관리자만', async () => {
  // 시험 칸 결과(현장 그대로 다듬기) — 원래 후보 밖
  assert.ok(!(await photoIds()).includes(P.clean), '시험 칸 결과는 원래 후보 밖');
  let v = await ctx.owner.ok('POST', '/api/marketing/retouch-results', { resultId: P.clean, ok: true });
  assert.ok((await photoIds()).includes(P.clean), '대표가 쓸 만함 → 후보');
  const it = v.items.find((x) => x.resultId === P.clean);
  assert.deepEqual([it.owner.ok, it.removed, /밝기/.test(it.tone)], [true, ['오른쪽 흰 정수기', '유리문 종이 안내문'], true], JSON.stringify(it));
  assert.deepEqual([v.judged, v.differ], [1, 0], '검사 통과 + 쓸 만함 = 같은 판단');
  // 글 보정본(ai_retouch): 검사 통과 → 후보, 안 됨 → 뺌 / 검사 걸림 → 후보 밖, 쓸 만함 → 후보
  const pass = await lib('하이링크 로비 — 프리미엄 리뉴얼.jpg'); const fail = await lib('하이링크 게이트 — 광고 리뉴얼(강).jpg');
  await sql`update library_files set source = 'ai_retouch', folder = '마케팅/AI 보정', meta = ${sql.json({ retouch: { from: P.photo, kind: 'image', method: 'premium', pv: 4, check: 'pass' } })} where id = ${pass}`;
  await sql`update library_files set source = 'ai_retouch', folder = '마케팅/AI 보정', meta = ${sql.json({ retouch: { from: P.photo, kind: 'image', method: 'premium_strong', pv: 4, check: 'fail' } })} where id = ${fail}`;
  let ids = await photoIds();
  assert.ok(ids.includes(pass) && !ids.includes(fail), '처음: 통과만 후보');
  await ctx.owner.ok('POST', '/api/marketing/retouch-results', { resultId: pass, ok: false });
  await ctx.owner.ok('POST', '/api/marketing/retouch-results', { resultId: fail, ok: true });
  ids = await photoIds();
  assert.ok(!ids.includes(pass) && ids.includes(fail), '대표 판단이 검사보다 먼저');
  await ctx.owner.ok('POST', '/api/marketing/retouch-results', { resultId: fail, ok: null });
  assert.ok(!(await photoIds()).includes(fail), '판단 지우면 검사대로');
  // 시험 칸 결과에 '안 됨' → 검사 통과와 다른 판단 1
  v = await ctx.owner.ok('POST', '/api/marketing/retouch-results', { resultId: P.clean, ok: false });
  assert.deepEqual([v.judged, v.differ], [1, 1]);
  assert.ok(!(await photoIds()).includes(P.clean));
  assert.equal((await sql`select count(*)::int as n from audit_logs where action = 'mkt.retouch_verdict'`)[0].n, 5);
  assert.equal((await ctx.staffA.client.req('POST', '/api/marketing/retouch-results', { resultId: P.clean, ok: true })).status, 403, '관리자만');
  assert.equal((await ctx.owner.req('POST', '/api/marketing/retouch-results', { resultId: P.photo, ok: true })).status, 404, '보정 사진이 아니면 없음');
});
