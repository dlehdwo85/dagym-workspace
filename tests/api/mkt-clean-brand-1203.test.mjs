// 12/03 16:40 데스크톱(현장 그대로 다듬기 실제 시험 뒤) 보완 — 가짜 Higgsfield·가짜 AI 로만, 실제 생성·과금 없음
//  1) 과금 없던 실패(모델 미제공 'This model is temporarily unavailable'·응답 받은 거절 4xx·검수·취소)는 누적에서 뺌 — 예전 기록도 한 번만
//  2) 기구·단말 제조사 상표·모델명 글자는 지울 목록에 늘 넣음(같은 재질 민무늬 면 · 단말 화면은 꺼진 검은 화면)
//  3) 지운 뒤 검사에서 글자가 남으면 그 자리만 한 번 더(최대 1회, 시험 한도 안)
//  4) 제조사 글자가 가운데 큰 접사는 편집하지 않고(0원) 시안 사진 후보에서 뺌 — 사진 판정을 바꾸면 되돌림
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
async function lib(name, vision = null) {
  const data = await sharp({ create: { width: 900, height: 1200, channels: 3, background: { r: 70, g: 95, b: 120 } } })
    .composite([{ input: { create: { width: 900, height: 500, channels: 3, background: { r: 215, g: 205, b: 185 } } }, left: 0, top: 0 }]).jpeg({ quality: 92 }).toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision)
    values ('default', 'marketing', '마케팅/사진', ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${vision ? sql.json(vision) : null}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(upPath(key)), { recursive: true });
  await writeFile(upPath(key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const trial = (b) => ctx.owner.req('POST', '/api/marketing/retouch-trial', b);
const view = () => ctx.owner.ok('GET', '/api/marketing/retouch-trial');
const milli = (x) => Math.round(x * 1000);
const BRAND = /every manufacturer brand name, model name, logo and printed lettering on the fitness equipment, machines, gates, terminals and kiosks, leaving a plain clean surface of the same material and color in its place; every terminal and kiosk screen is switched off and plain black\./;

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  const s0 = await ctx.owner.ok('GET', '/api/platform/higgsfield');
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { apiKey: 'test-id:test-secret', base: `${FAKE}/hf`, models: s0.models });
  await ctx.owner.ok('PUT', '/api/platform/higgsfield', { enabled: true });
  P.photo = await lib('하이링크 커뮤니티 헬스장 전경.jpg', V({ caption: '헬스장' }));
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('2) 지울 물건이 없어도 기구·단말 상표 글자가 보이면 편집 모델로 그 글자만 지움(같은 재질 민무늬 면·화면은 꺼진 검은 화면) · 결과 설명에 상표 글자', async () => {
  await ctl({ hfReset: true, hfPolls: 0, hfMode: null, hfEstimateUsd: '0.05', anthropicReset: true, clutterQueue: [{ items: [], brand: true, closeup: false }] });
  const v0 = (await view()).spentUsd;
  const r = await trial({ action: 'image', fileId: P.photo, method: 'clean', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const s = await st();
  assert.match(s.clutters[0].system, /brand: 기구·기기·출입 게이트·단말·키오스크 몸체나 화면에/); assert.match(s.clutters[0].system, /closeup: 기기 한 대/);
  assert.doesNotMatch(s.clutters[0].system, /\$\{OURS\}/, '우리 표기 자리 모두 채움');
  assert.equal(s.hf.length, 1, '상표 글자만 있어도 편집 모델 부름');
  const pr = s.hf[0].body.prompt;
  assert.match(pr, /^Edit this real photograph minimally\. Erase only every manufacturer brand name/); assert.match(pr, BRAND);
  assert.doesNotMatch(pr, /Remove only the following|Fill each removed area/, '지울 물건 줄 없음');
  let run = r.body.run;
  for (let k = 0; k < 5 && run.status === 'generating'; k++) run = (await trial({ action: 'check', runId: run.id })).body.run;
  assert.equal(run.status, 'done', JSON.stringify(run));
  assert.deepEqual([run.remove, run.brands, run.retry ?? null], [[], true, null], '검사 통과 = 다시 지우기 없음');
  const [out] = await sql`select description from library_files where id = ${run.resultId}`;
  assert.match(out.description, /지운 것: 기구·단말 상표·모델명 글자/);
  assert.equal(milli((await view()).spentUsd - v0), 50);
});

test('3) 지운 뒤 검사에서 글자가 남으면 그 자리만 한 번 더(입력 = 첫 결과, 같은 모델·비율) · 다시 지운 결과는 또 다시 지우지 않음 · 누적 = 두 번 금액', async () => {
  await ctl({ hfReset: true, hfPolls: 0, hfMode: null, hfEstimateUsd: '0.05', anthropicReset: true,
    clutterQueue: [{ items: [{ en: 'the paper notice taped on the glass door', ko: '유리문 종이 안내문' }], brand: true }],
    lookQueue: [{ logo: true, texts: [{ en: 'the MATRIX lettering on the treadmill console at the left', ko: '왼쪽 러닝머신 MATRIX 글자' }, { en: '글자', ko: '한글만' }], why: '상표 글자 남음' },
      { logo: true, texts: [{ en: 'the brand lettering on the gate', ko: '게이트 글자' }], why: '또 남음' }] });
  const v0 = (await view()).spentUsd;
  const r = await trial({ action: 'image', fileId: P.photo, method: 'clean', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const first = r.body.run;
  assert.equal(first.status, 'done', JSON.stringify(first));
  assert.ok(first.retry?.runId, JSON.stringify(first.retry));
  let s = await st();
  assert.equal(s.hf.length, 2, '한 번 더 제출');
  const [a, b] = s.hf;
  assert.equal(b.path, a.path); assert.equal(b.body.aspect_ratio, a.body.aspect_ratio, '같은 모델·비율');
  assert.notEqual(b.body.image_urls[0], a.body.image_urls[0], '입력 = 첫 결과(새로 올린 사진)');
  assert.match(b.body.prompt, /^Edit this real photograph minimally\. Remove only the following, nothing else: \(1\) the remaining lettering: the MATRIX lettering on the treadmill console at the left\. /);
  assert.match(b.body.prompt, /\. Also erase every manufacturer brand name/); assert.doesNotMatch(b.body.prompt, /\(2\)|한글만|paper notice/, '남은 글자만');
  let v = await view();
  const retry = v.runs.find((x) => x.id === first.retry.runId);
  assert.deepEqual([retry.retryOf, retry.fileId, retry.remove, retry.status], [first.id, P.photo, ['왼쪽 러닝머신 MATRIX 글자'], 'generating']);
  assert.equal(milli(v.spentUsd - v0), 100, '두 번 금액');
  let rr = retry;
  for (let k = 0; k < 5 && rr.status === 'generating'; k++) rr = (await trial({ action: 'check', runId: rr.id })).body.run;
  assert.equal(rr.status, 'done', JSON.stringify(rr));
  assert.equal(rr.check?.logo, true, '두 번째도 글자가 남았다고 나옴');
  assert.equal(rr.retry ?? null, null, '다시 지운 결과는 또 다시 지우지 않음(최대 1회)');
  s = await st(); assert.equal(s.hf.length, 2);
  const [out] = await sql`select description, meta from library_files where id = ${rr.resultId}`;
  assert.match(out.description, /남은 글자·물건 다시 지움/); assert.equal(out.meta.retouch.from, P.photo, '비교·검사는 원본 기준');
  assert.equal((await sql`select count(*)::int as n from audit_logs where action = 'mkt.retouch_trial' and detail->>'retryOf' = ${first.id}`)[0].n, 1);
});

test('3) 한 번 더 지우면 시험 한도 $5 를 넘을 때는 안 함(까닭 표시·요청 없음)', async () => {
  await ctl({ hfReset: true, hfPolls: 0, hfMode: null, hfEstimateUsd: '0.05', anthropicReset: true, clutterQueue: [{ items: [], brand: true }], lookQueue: [{ logo: true, texts: [], why: '글자 남음' }] });
  const [{ value: keep }] = await sql`select value from app_settings where key = 'mkt_retouch_trial'`;
  await sql`update app_settings set value = jsonb_set(value, '{spentUsd}', '4.93'::jsonb) where key = 'mkt_retouch_trial'`;
  const r = await trial({ action: 'image', fileId: P.photo, method: 'clean', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.run.retry?.skipped ?? '', /다시 지우기 안 함 — 누적 한도 \$5\(지금 \$4\.980 \+ 약 \$0\.050\)/);
  assert.equal((await st()).hf.length, 1, '두 번째 요청 없음');
  assert.equal(milli((await view()).spentUsd), 4980);
  await sql`update app_settings set value = jsonb_set(value, '{spentUsd}', ${sql.json(keep.spentUsd)}) where key = 'mkt_retouch_trial'`;
});

test('1) 모델 미제공(제출 503 · 접수 뒤 실패 상태)은 과금 없음 → 누적에서 뺌 · 실행 줄에 뺀 금액·까닭', async () => {
  await ctl({ hfReset: true, hfPolls: 0, hfMode: 'unavailable', hfEstimateUsd: '0.108', anthropicReset: true });
  const v0 = (await view()).spentUsd;
  const r = await trial({ action: 'image', fileId: P.photo, method: 'premium', model: 'bytedance/seedream/v5.0/pro/edit' });
  assert.equal(r.status, 400); assert.match(r.body.error.message, /생성 요청 실패: HTTP 503 .*temporarily unavailable/);
  let v = await view();
  assert.equal(milli(v.spentUsd), milli(v0), '누적 그대로');
  assert.deepEqual([v.runs[0].status, v.runs[0].refundedUsd], ['failed', 0.108]); assert.match(v.runs[0].refundWhy, /모델 미제공/);
  assert.equal((await sql`select count(*)::int as n from audit_logs where action = 'mkt.retouch_trial' and detail->>'refunded' = 'true'`)[0].n, 1);
  // 접수는 됐는데 상태가 실패(모델 미제공)로 끝남 — 제출 때 넣은 예상 금액을 뺌
  await ctl({ hfMode: 'fail_unavail' });
  const r2 = await trial({ action: 'image', fileId: P.photo, method: 'premium', model: 'bytedance/seedream/v5.0/pro/edit' });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.deepEqual([r2.body.run.status, r2.body.run.error], ['failed', 'This model is temporarily unavailable']);
  assert.equal(milli(r2.body.spentUsd), milli(v0), '응답의 누적도 이미 뺀 값');
  v = await view();
  const run = v.runs.find((x) => x.id === r2.body.run.id);
  assert.equal(run.refundedUsd, 0.108); assert.match(run.refundWhy, /모델 미제공/);
  await ctl({ hfMode: null });
});

test('1) 예전 기록도 한 번만 바로잡음: 모델 미제공 실패는 뺌 · 연결 끊김처럼 접수됐는지 모르는 실패는 그대로', async () => {
  const [{ value: s0 }] = await sql`select value from app_settings where key = 'mkt_retouch_trial'`;
  const old = (estUsd, error) => ({ id: randomUUID(), kind: 'image', at: '2026-12-03T07:30:00.000Z', by: ctx.ownerId, fileId: P.photo, method: 'premium', model: 'bytedance/seedream/v5.0/pro/edit', estUsd, prompt: '', status: 'failed', error });
  const a = old(0.108, 'This model is temporarily unavailable'); const b = old(0.05, 'fetch failed');
  const before = s0.spentUsd + 0.158;
  await sql`update app_settings set value = ${sql.json({ ...s0, spentUsd: before, runs: [...s0.runs, a, b] })} where key = 'mkt_retouch_trial'`;
  const v = await view();
  assert.equal(milli(v.spentUsd), milli(before - 0.108), '모델 미제공만 뺌');
  assert.equal(v.runs.find((x) => x.id === a.id).refundedUsd, 0.108); assert.equal(v.runs.find((x) => x.id === b.id).refundedUsd, undefined);
  assert.equal(milli((await view()).spentUsd), milli(before - 0.108), '두 번 빼지 않음');
  const [{ value: s1 }] = await sql`select value from app_settings where key = 'mkt_retouch_trial'`;
  assert.equal(milli(s1.spentUsd), milli(before - 0.108), '저장도 됨');
});

test('4) 제조사 글자가 가운데 큰 접사: 편집 안 함(예상 금액·요청 없음, 0원) · 시안 사진 후보에서 뺌 표시 · 사진 판정을 바꾸면 되돌림', async () => {
  const close = await lib('하이링크 얼굴 인식 단말 접사.jpg', V({ caption: '단말' }));
  await ctl({ hfReset: true, hfMode: null, anthropicReset: true, clutterQueue: [{ items: [{ en: 'the sticker on the terminal', ko: '단말 스티커' }], brand: true, closeup: true }] });
  const est0 = ((await st()).hfEstimates ?? []).length; const v0 = (await view()).spentUsd;
  const r = await trial({ action: 'image', fileId: close, method: 'clean', model: 'alibaba/qwen-image-3/edit' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.run.status, r.body.run.closeup, r.body.run.estUsd, r.body.run.model], ['failed', true, 0, 'server']);
  assert.match(r.body.run.error, /접사 — 편집하지 않고\(0원\) 시안 사진 후보에서 뺌/);
  const s = await st();
  assert.deepEqual([s.hf.length, (s.hfEstimates ?? []).length - est0], [0, 0], '편집 모델·예상 금액 요청 없음');
  assert.equal(r.body.spentUsd, v0);
  let [f] = await sql`select meta from library_files where id = ${close}`;
  assert.ok(f.meta?.closeupBrand?.at, JSON.stringify(f.meta));
  // 사진 후보(자료실 전체 풀)에서 빠지는 조건 — 시안 그리기(loadPool)와 같은 식
  const pool = async () => (await sql`select id from library_files where id = ${close} and not coalesce(meta ? 'closeupBrand', false)`).length;
  assert.equal(await pool(), 0);
  await ctx.owner.ok('PATCH', `/api/marketing/photos/${close}`, { text: 'auto' });
  [f] = await sql`select meta from library_files where id = ${close}`;
  assert.equal(f.meta?.closeupBrand, undefined, '사람 판정 = 접사 제외 풂'); assert.equal(await pool(), 1);
});
