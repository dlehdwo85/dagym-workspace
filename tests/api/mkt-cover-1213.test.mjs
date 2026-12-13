// 로컬 12/13(마케팅 운영 — 대표 '승인 대기물 디자인·글꼴이 마음에 들지 않다'): 시안 표지 손질
// ① 표지(1장) 제목 110~170px(1080 폭)·2줄 · ② 진한 키트는 밝은 판(바탕·글자 뒤집기)과 번갈아(밝기 기록 tone) · ③ 번호 목록형은 표지로 안 씀(단색 표지로 봄 → 수정 요청 + 자료 요청)
// ④ 휴대폰 틀 기울임·그림자·겹친 두 대(그림 모양은 운영 [다시 그리기]로 확인) · ⑤ 표지 제목만 Pretendard Black(900)
// 구조 시험(시험 저장소·가짜 AI 없음) — 레퍼런스와 나란히 본 디자인 판정은 운영 마케팅 대화에서
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

const D = await import('../../src/lib/mktCarouselDraw.ts');
let srv, ctx, sql, fake; const P = {};
const cur = async (id) => (await sql`select c.status, c.quality from mkt_contents c where c.id = ${id}`)[0];
const CARD = { kicker: '', points: ['출입 기록 자동 정리', '시설 예약 한 화면', '공지 읽음 확인'], left: '', right: '', keyword: '', period: '', prices: [] };
async function content(title, days) {
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + make_interval(days => ${days}), 'pending', 1, ${ctx.ownerId}, true, now(), ${P.brand}, ${sql.json({ passed: true, issues: [], card: CARD })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${`${title}\n출입 기록이 자동으로 정리됩니다.`}, ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
/** 진한 바탕 위 밝은 글자 줄 묶음 중 가장 높은 것(px, 540 폭 미리보기) — 제목 글자 높이 */
async function tallestBand(src) {
  const { data, info } = await sharp(Buffer.from(src.replace(/^data:image\/jpeg;base64,/, ''), 'base64')).raw().toBuffer({ resolveWithObject: true });
  let best = 0, run = 0;
  for (let y = 0; y < info.height; y++) {
    let n = 0; for (let x = 0; x < info.width; x++) { const k = (y * info.width + x) * info.channels; if (data[k] > 200 && data[k + 1] > 200 && data[k + 2] > 200) n++; }
    if (n > 6) { run++; best = Math.max(best, run); } else run = 0;
  }
  return best;
}

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '덮개짐' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { intro: '동네 헬스장', products: '회원권', feed: { templates: ['title', 'list', 'statement'], palette: { bg: '#152037', accent: '#F0B038' } } });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('⑤ 표지 제목 글꼴 = Pretendard Black(900, OFL — 같은 집안 정적 TTF) · 본문·작은 글 굵기는 그대로', async () => {
  assert.equal(D.HW, 900); assert.deepEqual([D.TW, D.SW, D.BW], [800, 500, 400]);
  const f = await D.cardFonts();
  assert.ok(f.bk.length > 1_000_000 && !f.bk.equals(f.xb), 'Black 글꼴 파일(ExtraBold 와 다른 파일)');
  const plans = await D.cardFontPlans({ font: null });
  assert.ok(plans.at(-1).fonts.some((x) => x.name === 'Pretendard' && x.weight === 900), '그리기 글꼴 목록에 900');
});

test('① 표지 제목 = 큰 글씨(110px 이상·2줄) — 안쪽 장 틀(목록형)보다 확실히 큼', async () => {
  const pv = await ctx.owner.ok('POST', `/api/marketing/auto/brands/${P.brand}/feed-preview`, { feed: { templates: ['title', 'list'], palette: { bg: '#152037', accent: '#F0B038' } } });
  const [title, list] = [pv.images.find((i) => i.template === 'title'), pv.images.find((i) => i.template === 'list')];
  const tb = await tallestBand(title.src), lb = await tallestBand(list.src);
  // 540 폭 미리보기에서 한 줄 글자 높이 ≈ 글자 크기 × 0.8 ÷ 2 — 110px 이면 약 44px
  assert.ok(tb >= 44, `표지 제목 글자 높이 ${tb}px(540 폭)`);
  assert.ok(tb >= lb + 8, `표지 제목(${tb}) > 목록형 제목(${lb})`);
});

test('③ 번호 목록형은 표지로 안 씀 → 단색 표지(수정 요청 + 자료 요청) · ② 진한 키트는 가까운 글과 번갈아 밝은 판·진한 판(tone 기록)', async () => {
  const a = await content('덮개짐 출입 기록 정리', 30);
  await ctx.owner.ok('POST', `/api/marketing/contents/${a}/visual`, {});
  const ca = await cur(a); const va = ca.quality.visual;
  assert.notEqual(va.template, 'list', `목록형 표지 아님: ${va.template}`);
  assert.ok(va.plain, `글자뿐 표지 = 단색으로 봄: ${JSON.stringify(va)}`);
  assert.equal(ca.status, 'changes', '승인함 대신 수정 요청');
  assert.ok((await sql`select count(*)::int as n from mkt_material_requests where brand_id = ${P.brand}`)[0].n > 0, '자료 요청');
  assert.equal(va.tone, 'dark', '첫 표지 = 진한 판(키트 그대로)');
  const b = await content('덮개짐 시설 예약 안내', 31);
  await ctx.owner.ok('POST', `/api/marketing/contents/${b}/visual`, {});
  const vb = (await cur(b)).quality.visual;
  assert.notEqual(vb.template, 'list');
  assert.equal(vb.tone, 'light', `가까운 글이 진한 판이면 밝은 판: ${JSON.stringify(vb)}`);
  const c = await content('덮개짐 공지 읽음 확인', 32);
  await ctx.owner.ok('POST', `/api/marketing/contents/${c}/visual`, {});
  assert.equal((await cur(c)).quality.visual.tone, 'dark', '그다음은 다시 진한 판(번갈아)');
});
