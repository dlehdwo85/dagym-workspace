// #253(데스크톱 12/08 "영상(쇼츠 4·릴스 4) 8건은 [AI 다시 만들기]만 있습니다 — 새 화면 캡처로 장면을 다시 채우는 단추(또는 장면 사진 바꾸기)를 영상 상세에도,
// 비용이 드는 동작이면 예상 크레딧 표시"): 영상 상세 창 [새 화면 캡처로 장면 다시 채우기 · 0크레딧] · [장면 화면 고르기]
//  - 기본 다시 채우기 = 이 글 앞 영상에 안 쓴 캡처 먼저(같은 줄은 새것 먼저) · 고르기 = 고른 차례대로 가운데 장면에(모두 먼저) · 캡처 폴더 밖 파일은 400
//  - 고를 목록 GET: 이 브랜드 캡처 먼저 · 지금 영상에 쓴 화면(now)·쓴 적 있음(used) · credits 0 · 관리자만 · 다른 회사 글은 404
// (구조 시험 — 실제 영상 화질·운영 캡처는 운영 확인 몫)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { BASE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
async function upload(name, data, folder, mime = 'image/png') {
  const lf = await ctx.owner.ok('POST', '/api/library', { fileName: name, mimeType: mime, size: data.length, folder, space: 'marketing' });
  await fetch(BASE + lf.upload.url, { method: 'PUT', headers: lf.upload.headers, body: data }); await ctx.owner.ok('POST', `/api/library/${lf.id}/complete`);
  return lf.id;
}
const shot = (fill) => sharp({ create: { width: 1080, height: 2200, channels: 3, background: fill } }).png().toBuffer();
const TITLE = '출입 명단, 아직 손으로 지우세요?';
const SCRIPT = [TITLE, '이사 가면 출입 권한이 자동으로 꺼집니다', '관리실은 한 화면에서 확인만 합니다', '예약·출입 기록도 한곳에서 봅니다', '지금 문의하세요 1555-2564'];
async function content(kind = 'shorts') {
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, status, current_version, created_by, quality)
    values ('default', ${P.brand}, ${TITLE}, 'youtube', ${kind}, 'changes', 1, ${ctx.ownerId}, ${sql.json({ script: SCRIPT })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, created_by) values (${c.id}, 1, ${`${TITLE}\n문의 1555-2564`}, ${[]}, ${ctx.ownerId})`;
  return c.id;
}
const screensOf = (r) => (r.variants?.[0]?.scenes ?? []).map((s) => s.screen?.mediaId).filter(Boolean);
async function settle(id) { await sql`update mkt_briefs set status = 'review' where content_id = ${id} and status = 'generating'`; }

before(async () => { await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '하이링크' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { video: { headline: '하이링크' }, facts: { phone: '1555-2564' } });
  P.cap = [];
  for (const [k, fill] of ['#f0f4f8', '#e8f0e8', '#f8f0e8', '#eef'].entries()) {
    P.cap.push(await upload(`하이링크 앱 화면 ${k + 1}.png`, await shot(fill), '마케팅/영상 화면 캡처/하이링크'));
    await sql`update library_files set created_at = now() - ${`${10 - k} minutes`}::interval where id = ${P.cap[k]}`; // 뒤에 올린 것이 새것
  }
  P.other = await upload('다른 곳 앱 화면.png', await shot('#ddd'), '마케팅/영상 화면 캡처');
  P.photo = await upload('하이링크 현장.png', await shot('#abc'), '마케팅/현장 사진');
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('고를 목록: 이 브랜드 캡처 먼저·새것 먼저 · 캡처 폴더 밖 사진은 없음 · credits 0', async () => {
  const id = await content();
  const r = await ctx.owner.ok('GET', `/api/marketing/studio/slideshow?contentId=${id}`);
  assert.equal(r.credits, 0);
  const ids = r.screens.map((x) => x.id);
  assert.deepEqual(ids.slice(0, 4), [...P.cap].reverse(), '이 브랜드 것, 새것 먼저');
  assert.equal(ids[4], P.other); assert.ok(!ids.includes(P.photo), '현장 사진은 목록에 없음');
  assert.deepEqual(r.screens.map((x) => x.mine), [true, true, true, true, false]);
  assert.deepEqual(r.now, []); assert.ok(r.screens.every((x) => !x.used && !x.now));
});

test('기본 다시 채우기: 앞 영상에 안 쓴 캡처로 바뀜 → 목록에 지금 영상·쓴 적 있음 표시', async () => {
  const id = await content();
  const a = await ctx.owner.ok('POST', '/api/marketing/studio/slideshow', { contentId: id });
  const [b1] = await sql`select result from mkt_briefs where id = ${a.briefId}`;
  const first = screensOf(b1.result);
  assert.deepEqual(first, [P.cap[3], P.cap[2], P.cap[1]], '처음엔 새것부터 가운데 장면 수(3)만큼 — #254 2장 제한 없앰');
  assert.equal(a.screens, 3);
  await settle(id);
  const b = await ctx.owner.ok('POST', '/api/marketing/studio/slideshow', { contentId: id });
  const [b2] = await sql`select result from mkt_briefs where id = ${b.briefId}`;
  assert.deepEqual(screensOf(b2.result), [P.cap[0], P.cap[3], P.cap[2]], '두 번째는 안 쓴 화면 먼저');
  await settle(id);
  const l = await ctx.owner.ok('GET', `/api/marketing/studio/slideshow?contentId=${id}`);
  assert.deepEqual([...l.now].sort(), [P.cap[0], P.cap[3], P.cap[2]].sort(), '지금 영상 = 마지막 의뢰');
  assert.ok(l.screens.filter((x) => P.cap.includes(x.id)).every((x) => x.used), '네 장 모두 쓴 적 있음');
  // 다 썼으면 다시 새것부터
  const c = await ctx.owner.ok('POST', '/api/marketing/studio/slideshow', { contentId: id });
  const [b3] = await sql`select result from mkt_briefs where id = ${c.briefId}`;
  assert.deepEqual(screensOf(b3.result), [P.cap[3], P.cap[2], P.cap[1]]);
  await settle(id);
});

test('장면 화면 고르기: 고른 차례대로 가운데 장면에 모두 · 기록 남김 · 캡처 폴더 밖·없는 파일은 400', async () => {
  const id = await content('reels');
  const pick = [P.other, P.cap[0], P.cap[2]];
  const r = await ctx.owner.ok('POST', '/api/marketing/studio/slideshow', { contentId: id, screenIds: pick });
  const [b] = await sql`select result from mkt_briefs where id = ${r.briefId}`;
  const sc = b.result.variants[0].scenes;
  assert.equal(sc.length, SCRIPT.length);
  assert.deepEqual(sc.slice(1, -1).map((x) => x.screen?.mediaId ?? null), pick, '가운데 장면 = 고른 차례');
  assert.equal(sc[0].screen, null); assert.equal(sc[sc.length - 1].screen, null, '첫·끝 장면은 그래픽 카드');
  assert.deepEqual(b.result.reuse.screens, pick); assert.equal(r.screens, 3);
  const [a] = await sql`select detail from audit_logs where action = 'mkt.video_slideshow' and target_id = ${id} order by created_at desc limit 1`;
  assert.equal(a.detail.screens, 3);
  await settle(id);
  for (const bad of [[P.photo], [P.cap[0], '00000000-0000-4000-8000-000000000000']]) {
    const e = await ctx.owner.req('POST', '/api/marketing/studio/slideshow', { contentId: id, screenIds: bad });
    assert.equal(e.status, 400); assert.match(e.body.error.message, /영상 화면 캡처/);
  }
});

test('권한: 직원은 403 · 영상 아닌 글은 400 · 없는 글은 404', async () => {
  const id = await content();
  const s = await ctx.staffA.client.req('GET', `/api/marketing/studio/slideshow?contentId=${id}`);
  assert.ok([403, 404].includes(s.status), String(s.status));
  const [f] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, status, current_version, created_by) values ('default', ${P.brand}, '피드 글', 'instagram', 'feed', 'changes', 1, ${ctx.ownerId}) returning id`;
  assert.equal((await ctx.owner.req('GET', `/api/marketing/studio/slideshow?contentId=${f.id}`)).status, 400);
  assert.equal((await ctx.owner.req('GET', '/api/marketing/studio/slideshow?contentId=00000000-0000-4000-8000-000000000000')).status, 404);
  assert.equal((await ctx.owner.req('GET', '/api/marketing/studio/slideshow?contentId=nope')).status, 404);
});
