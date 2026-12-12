// #245(데스크톱 12/08 #243 확인 뒤 — 워크인 피드 '오늘 켜 둔 프로그램, 몇 개였나요?'):
// (가) 카드뉴스 장이 모자라면 서버가 장을 더 그림(면 배치형 [다른 틀로 다시 그리기]도) · 그래도 모자라면 '지금 n장 — m장 더 필요' 한 말로
// (나) 표지 제목 줄바꿈 — '몇'·'두' 같은 말은 뒤 낱말과 한 칸(줄 끝에 홀로 남지 않게)
// (다) 캡처는 표지 글 + 본문과 맞는 기능 화면 먼저 — 글에 없는 기능(화상 회의 등) 화면은 낱말 하나 겹친 정도로는 안 씀
// (라) 자동 제작 순서 = 같은 날 칸은 브랜드 홍보 순위(광고 순위) 먼저
// 구조 시험(가짜 AI) — 실제 캡처·디자인 품질은 운영에서 데스크톱 검수
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

const R = await import('../../src/lib/mktMediaRules.ts');
const D = await import('../../src/lib/mktCarouselDraw.ts');

let srv, ctx, sql, fake; const P = {};
const UP = path.join(tmpdir(), 'workos-test', 'uploads');
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const V = (o = {}) => ({ v: 1, at: new Date().toISOString(), caption: '시설 사진', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', ...o });
async function img(w, h, color) { return sharp({ create: { width: w, height: h, channels: 3, background: color } }).jpeg().toBuffer(); }
async function lib(name, data, { vision = V(), folder = '마케팅/시안 바탕', tags = [] } = {}) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision, tags, scope)
    values ('default', 'marketing', ${folder}, ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${sql.json(vision)}, ${tags}, 'company') returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(UP, key)), { recursive: true }); await writeFile(path.join(UP, key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const shot = async (name, caption, wide, brand) => lib(name, await img(wide ? 1600 : 900, wide ? 1000 : 1800, wide ? '#dfe7f5' : '#eef2f8'), { folder: '마케팅/영상 화면 캡처', tags: [brand, '화면 캡처'], vision: V({ kind: 'screen', caption }) });
async function content(brand, title, body, pages) {
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${brand}, ${sql.json({ passed: true, issues: [], pages })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${body}, ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
const now = async (id) => (await sql`select c.status, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { quietStart: 0, quietEnd: 0 });
  P.work = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '워크시험' })).id;
  P.hi = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '하이시험' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.work}`, { video: { photoSource: 'screen' }, feed: { templates: ['photo_fade', 'title', 'list'], palette: { bg: '#10243f', accent: '#2f6fe4' } } });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.hi}`, { video: { photoSource: 'scenes' }, feed: { style: 'panel', templates: ['panel'], palette: { bg: '#162339', accent: '#1848D0' }, header: 'HI-TEST', contact: '문의 1555-2564' } });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('(가) 장 수 말: 붙은 장 수를 알면 \'지금 n장 — m장 더 필요\' 한 말 · 빈 칸 줄과 같이 쓰는 pagesShort', () => {
  const c = { status: 'changes', channel: 'instagram', kind: 'feed', quality: { issues: [R.FEED_PAGE_RULE] } };
  assert.equal(R.photoNeedLabel(c), '피드는 카드뉴스 3~5장(표지 포함) 필요', '장 수를 모르면 예전 말');
  assert.equal(R.photoNeedLabel({ ...c, media_count: 2 }), '카드뉴스 지금 2장 — 1장 더 필요(표지 포함 3~5장)');
  assert.deepEqual(R.pagesShort({ ...c, media_count: 2 }), { have: 2, more: 1, unit: '장' });
  assert.equal(R.pagesShort({ ...c, media_count: 3 }), null, '3장이면 모자람 없음');
  const s = { ...c, kind: 'story', quality: { issues: [R.STORY_FRAME_RULE] }, media_count: 1 };
  assert.equal(R.photoNeedLabel(s), '스토리 지금 1프레임 — 2프레임 더 필요(표지 포함 3~5프레임)');
  assert.equal(R.pagesShort({ ...c, quality: { issues: [R.PLAIN_ISSUE] }, media_count: 2 }), null, '장 수 사유가 아니면 없음');
});

test('(나) 표지 줄바꿈: \'몇\'·\'두\' 같은 말은 뒤 낱말과 한 칸 — 줄 세기·그리기가 같은 칸', () => {
  assert.deepEqual(D.words('오늘 켜 둔 프로그램, 몇 개였나요?'), ['오늘', '켜', '둔', '프로그램,', '몇 개였나요?']);
  assert.deepEqual(D.words('두 번 누르면 또 한 번'), ['두 번', '누르면', '또 한 번']);
  assert.deepEqual(D.words('업무 등록을 한 번에'), ['업무', '등록을', '한 번에'], '예전 한 글자 꾸밈말 규칙 그대로');
  assert.deepEqual(D.words('몇'), ['몇'], '뒤 낱말이 없으면 그대로');
});

test('(다) 캡처: 표지 글과 낱말 하나 겹친 다른 기능(화상 회의) 화면보다 본문과 맞는 화면(업무 보드) 먼저', async () => {
  P.meet = await shot('워크시험 화상 회의 프로그램 화면.jpg', '워크시험 화상 회의 프로그램 화면', false, '워크시험');
  P.board = await shot('워크시험 업무 보드 홈 화면.jpg', '워크시험 업무 보드 홈 화면 — 할 일 일정 결재를 한곳에 모아 봄', false, '워크시험');
  const title = '오늘 켜 둔 프로그램, 몇 개였나요?';
  const body = `${title}\n메신저, 엑셀, 메일을 따로 켜 두면 일이 흩어집니다.\n업무 보드 홈에서 할 일과 일정을 한곳에 모아 보세요.\n문의는 1555-2564 로 주세요.`;
  const id = await content(P.work, title, body, [
    { role: 'problem', title: '창을 오가다 하루가 가요', body: '메신저와 엑셀을 번갈아 봅니다.' },
    { role: 'solution', title: '한곳에 모아 보기', body: '할 일과 일정을 한 화면에서 봅니다.' },
    { role: 'cta', title: '지금 문의해 보세요', body: '문의 1555-2564' },
  ]);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const c = await now(id);
  assert.equal(c.quality.visual.screenId, P.board, `본문과 맞는 업무 보드 화면 — ${c.note}`);
  assert.notEqual(c.quality.visual.screenId, P.meet);
  assert.ok(c.quality.pages.every((p) => p.screen !== P.meet), '글에 없는 화상 회의 화면은 장에도 안 씀');
  // 글이 회의 이야기면 화상 회의 화면이 맞음
  const id2 = await content(P.work, '화상 회의 프로그램 하나로', '화상 회의 프로그램 하나로\n회의 링크를 따로 보내지 않아도 됩니다.', [
    { role: 'solution', title: '회의 링크 없이 바로', body: '일정에서 바로 화상 회의를 엽니다.' }, { role: 'cta', title: '지금 문의해 보세요', body: '문의 1555-2564' },
  ]);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id2}/visual`, {});
  assert.equal((await now(id2)).quality.visual.screenId, P.meet, '회의 글 = 화상 회의 화면');
});

test('(가) 면 배치형 [다른 틀로 다시 그리기]: 옛 장이 1장뿐인 피드도 본문 줄·행동 장으로 채워 3장 이상', async () => {
  const body = '앱으로 예약 확인\n예약 확인 전화가 하루 종일 울립니다.\n앱에서 예약 현황을 바로 봅니다.\n관리사무소 일이 줄어듭니다.\n입주민도 기다리지 않습니다.\n문의는 1555-2564 로 주세요.';
  const id = await content(P.hi, '앱으로 예약 확인', body, [{ role: 'problem', title: '예약 확인 전화가 많아요', body: '관리사무소 전화가 하루 종일 울립니다.' }]);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  // 예전 규칙으로 그려진 2장 시안처럼: 표지 + 장 1장
  const c0 = await now(id);
  const two = c0.media_ids.slice(0, 2);
  await sql`update mkt_versions set media_ids = ${two} where content_id = ${id} and version = 1`;
  await sql`update mkt_contents set quality = jsonb_set(quality, '{pages}', ${sql.json([c0.quality.pages[0]])}::jsonb) where id = ${id}`;
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, { redraw: true });
  const c1 = await now(id);
  assert.ok(c1.media_ids.length >= 3, `표지 + 장 2장 이상 — ${c1.media_ids.length}장 · ${c1.note}`);
  assert.ok(c1.quality.pages.length >= 2, JSON.stringify(c1.quality.pages.map((p) => p.title)));
  assert.match(c1.note, /장 \d장도 다시 그림/);
});

test('(라) 자동 제작 순서: 같은 날 칸은 브랜드 홍보 순위(광고 순위) 먼저', async () => {
  const lo = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '순위둘' })).id;
  const top = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '순위하나' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${lo}`, { adPriority: 2 });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${top}`, { adPriority: 1 });
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where auto and status = 'draft' and produced_at is null`;
  const slot = async (brand, title, ago) => (await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, brand_id, produce_at, quality)
    values ('default', ${title}, 'threads', null, now() + interval '3 days', 'draft', 0, ${ctx.ownerId}, true, ${brand}, now() - ${`${ago} seconds`}::interval, ${sql.json({ topic: '이번 주 단지 안내' })}) returning id`)[0].id;
  const a = await slot(lo, '순위둘 칸', 90); const b = await slot(top, '순위하나 칸', 30);
  await ctl({ anthropicReset: true, anthropicQueue: Array.from({ length: 4 }, (_, i) => say({ title: `순서 시험 ${i + 1}`, body: `순서 시험 글 ${i + 1}입니다. 이번 주 안내를 드립니다.`, brief: '' })) });
  const run = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const [ra, rb] = await Promise.all([a, b].map(async (id) => (await sql`select produced_at from mkt_contents where id = ${id}`)[0].produced_at));
  assert.ok(ra && rb, `둘 다 만듦 — ${JSON.stringify(run.produced ?? run).slice(0, 400)}`);
  assert.ok(rb <= ra, `순위 1 브랜드 칸을 먼저 만듦(먼저 정한 칸이어도 순위 2는 뒤) — ${rb.toISOString()} / ${ra.toISOString()}`);
});
