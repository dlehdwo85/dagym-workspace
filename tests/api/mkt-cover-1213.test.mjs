// 로컬 12/13(마케팅 운영 — 대표 '승인 대기물 디자인·글꼴이 마음에 들지 않다'): 시안 표지 손질
// ① 표지(1장) 제목 110~170px(1080 폭)·2줄 · ② 진한 키트는 밝은 판(바탕·글자 뒤집기)과 번갈아(밝기 기록 tone) · ③ 번호 목록형은 표지로 안 씀(단색 표지로 봄 → 수정 요청 + 자료 요청)
// ④ 휴대폰 틀 기울임·그림자·겹친 두 대(그림 모양은 운영 [다시 그리기]로 확인) · ⑤ 표지 제목만 Pretendard Black(900)
// 로컬 12/14(a2e5e0b 다시 그리기 확인): 가 앱 캡처 상태 표시줄(시각·통신사·배터리) 가림 · 나 끝 장 흐린 사진 바탕 없음(문의 카드) · 다 문의 카드 소제목 전화번호는 아래 띠로 · 라 질문·행동 장뿐이면 내용 장 1장
// 구조 시험(시험 저장소·가짜 AI 없음) — 레퍼런스와 나란히 본 디자인 판정은 운영 마케팅 대화에서
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import jitiF from 'jiti';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

const D = await import('../../src/lib/mktCarouselDraw.ts');
{ const sh = createRequire(`${process.cwd()}/x.js`)('sharp'); sh.default ??= sh; } // jiti 로 읽는 그리기 모듈의 `import sharp from 'sharp'`(require 판에 default 없음)
const jiti = jitiF(`${process.cwd()}/x.js`, { alias: { '@': `${process.cwd()}/src` }, esmResolve: true, interopDefault: true });
const F = jiti('./src/lib/mktFeedTemplates.ts');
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

// 가짜 앱 캡처(1179×2556): 상태 표시줄 글자(시각·통신사) + 배터리 칸 → 그 아래 앱 제목
const shot = (statusTop, titleTop, bg) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1179" height="2556"><rect width="1179" height="2556" fill="${bg}"/>
${statusTop >= 0 ? `<rect x="60" y="${statusTop + 8}" width="200" height="44" fill="#000"/><rect x="1000" y="${statusTop + 10}" width="110" height="45" fill="#000"/>` : ''}
<rect x="60" y="${titleTop + 10}" width="640" height="80" fill="#111"/><rect x="40" y="${titleTop + 200}" width="1100" height="600" rx="30" fill="#3B82F6"/></svg>`)).png().toBuffer();
const inkRows = async (buf, y0, y1) => { const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true }); let n = 0;
  for (let y = y0; y < y1; y++) for (let x = 0; x < info.width; x++) { const k = (y * info.width + x) * info.channels; if (data[k] < 60 && data[k + 1] < 60 && data[k + 2] < 60) { n++; break; } } return n; };

test('가 앱 캡처 상태 표시줄(시각·통신사·배터리)은 바탕색으로 가림 — 바로 아래 앱 제목은 그대로 · 표시줄 없는 캡처는 손대지 않음', async () => {
  for (const [top, title, bg] of [[60, 230, '#F2F2F7'], [20, 140, '#FFFFFF']]) {
    const src = await shot(top, title, bg); const out = await F.hideStatusBar(src);
    assert.equal(await inkRows(out, top, top + 60), 0, `표시줄(${top}) 가림`);
    assert.ok(await inkRows(out, title + 10, title + 90) > 60, `앱 제목(${title}) 남음`);
  }
  const plain = await shot(-1, 40, '#FFFFFF');
  assert.ok((await F.hideStatusBar(plain)).equals(plain), '표시줄 없는 캡처 = 그대로');
  const wide = await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#FFFFFF' } }).png().toBuffer();
  assert.ok((await F.hideStatusBar(wide)).equals(wide), '가로 캡처(노트북) = 그대로');
});

test('다 문의 카드 소제목의 전화번호는 문장에서 떼어냄(아래 띠로)', () => {
  const s = '필요할 때 다시 꺼내 보세요 문의 1555-2564';
  assert.equal(s.replace(F.PHONE_TAIL, '').trim(), '필요할 때 다시 꺼내 보세요');
  assert.deepEqual('상담 02-123-4567 · 대표번호: 1588 1234'.match(F.PHONE_TAIL).map((x) => x.trim()), ['상담 02-123-4567', '대표번호: 1588 1234']);
});

test('라·나 질문·행동 장뿐인 3장 글 → [다시 그리기]에 본문 핵심으로 내용 장 1장(표지·질문·내용·행동) · 행동 장은 흐린 사진 바탕 없이 밝은 문의 카드', async () => {
  const id = await content('덮개짐 본사 점검 이야기', 40);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const [v] = await sql`select v.version, v.media_ids from mkt_versions v join mkt_contents c on c.id = v.content_id and v.version = c.current_version where c.id = ${id}`;
  const files = (await sql`select id from library_files where tenant = 'default' and deleted_at is null limit 2`).map((r) => r.id);
  const body = '덮개짐 본사 점검 이야기\n본사가 매주 시설 상태를 직접 점검합니다.\n5개 부서가 함께 운영 기록을 확인합니다.\n8단계 중 보고·분석 단계를 본사가 맡습니다.\n시설 관리가 궁금하신가요?\n필요할 때 다시 꺼내 보세요 문의 1555-2564';
  const pages = [{ role: 'problem', title: '시설 관리, 누가 챙기나요?', body: '매번 궁금하셨죠' }, { role: 'cta', title: '저장해 두세요', body: '필요할 때 다시 꺼내 보세요 문의 1555-2564', back: files[0] }];
  await sql`update mkt_versions set body = ${body}, media_ids = ${[v.media_ids[0], ...files]} where content_id = ${id} and version = ${v.version}`;
  await sql`update mkt_contents set quality = jsonb_set(quality, '{pages}', ${sql.json(pages)}::jsonb) where id = ${id}`;
  const r = await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, { redraw: true });
  assert.ok(!r.skipped, JSON.stringify(r));
  const c = await cur(id);
  const ps = c.quality.pages;
  assert.equal(ps[0].role, 'problem'); assert.equal(ps.at(-1).role, 'cta'); // 가운데 = 내용 장(+ 글 핵심 장 — M3 라4 규칙)
  const facts = ps.find((p) => p.role === 'solution' && /매주|5개 부서|8단계/.test(`${p.title}\n${p.body}`));
  assert.ok(facts, `본문 핵심이 내용 장에: ${JSON.stringify(ps)}`);
  assert.ok(!/1555/.test(`${facts.title}${facts.body}`), '내용 장에 전화번호 없음');
  const cta = ps.at(-1);
  assert.ok(cta.ctaCard && !cta.back, `행동 장 = 문의 카드(흐린 사진 바탕 없음): ${JSON.stringify(cta)}`);
  const [w] = await sql`select v.media_ids from mkt_versions v join mkt_contents c on c.id = v.content_id and v.version = c.current_version where c.id = ${id}`;
  assert.equal(w.media_ids.length, ps.length + 1, '표지 + 장');
  const [f] = await sql`select description from library_files where id = ${w.media_ids.at(-1)}`;
  assert.match(f.description, /브랜드 문의 카드/); assert.doesNotMatch(f.description, /흐린 사진 바탕/);
});

// 로컬 12/14 2차(e4d3938 다시 그리기 확인): ① 밝은 키트도 진한 판과 번갈아(게시 순서 짝·홀) ② 2장이 solution 이어도 본문 숫자 사실이 어느 장에도 없으면 내용 장 ③ 옛 판 캡처 장도 [다시 그리기]로 다시(상태 표시줄)
async function content2(brand, title, days, body) {
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + make_interval(days => ${days}), 'pending', 1, ${ctx.ownerId}, true, now(), ${brand}, ${sql.json({ passed: true, issues: [], card: CARD })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${body ?? `${title}\n출입 기록이 자동으로 정리됩니다.`}, ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
async function libImg(name, data) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source)
    values ('default', 'marketing', '마케팅/영상 화면 캡처', ${name}, ${name}, 'image/png', ${data.length}, ${ctx.ownerId}, 'ready', 'upload') returning id`;
  const key = `lib/default/${f.id}/${f.id}.png`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const curV = async (id) => (await sql`select v.media_ids, v.note from mkt_versions v join mkt_contents c on c.id = v.content_id and v.version = c.current_version where c.id = ${id}`)[0];

test('2차 ① 밝은 키트도 번갈아: 게시 순서 짝수 번째 = 키트 그대로(밝은 판) · 홀수 번째 = 진한 판(toneNo 기록)', async () => {
  const light = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '밝은짐' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${light}`, { intro: '동네 헬스장', products: '회원권', feed: { templates: ['title', 'list'], palette: { bg: '#F7F4EC', accent: '#1F3A5F' } } });
  const ids = [];
  for (const [k, t] of ['밝은짐 아침 운동', '밝은짐 시설 안내', '밝은짐 회원 혜택'].entries()) { const id = await content2(light, t, 50 + k); ids.push(id); await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {}); }
  const vs = await Promise.all(ids.map(async (id) => (await cur(id)).quality.visual));
  assert.deepEqual(vs.map((v) => v.tone), ['light', 'dark', 'light'], JSON.stringify(vs.map((v) => [v.template, v.tone, v.toneNo])));
  assert.deepEqual(vs.map((v) => v.toneNo), [0, 1, 2]);
  // 진한 판 그림: 바탕(모서리)이 어두움
  const [f] = await sql`select storage_key from library_files where id = ${vs[1].fileId}`;
  const { readFile } = await import('node:fs/promises');
  const px = await sharp(await readFile(path.join(tmpdir(), 'workos-test', 'uploads', f.storage_key))).extract({ left: 4, top: 4, width: 20, height: 20 }).stats();
  assert.ok(px.channels.slice(0, 3).every((ch) => ch.mean < 90), `진한 판 바탕: ${px.channels.map((ch) => Math.round(ch.mean))}`);
});

test('2차 ② 2장이 solution 역할이어도 본문 숫자 사실(5개 부서·8단계)이 어느 장에도 없으면 [다시 그리기]가 내용 장 1장을 넣음', async () => {
  const body = '덮개짐 처음 위탁 검토\n본사가 매주 시설 상태를 직접 점검합니다.\n5개 부서가 함께 운영 기록을 확인합니다.\n8단계 중 보고·분석 단계를 본사가 맡습니다.\n위탁 검토 자료로 쓰세요\n문의 1555-2564';
  const id = await content2(P.brand, '덮개짐 처음 위탁 검토', 60, body);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const v = await curV(id);
  const files = (await sql`select id from library_files where tenant = 'default' and deleted_at is null and mime_type like 'image/%' limit 2`).map((r) => r.id);
  const pages = [{ role: 'solution', title: '처음 위탁을 검토하는 관리사무소라면', body: '운영 방식이 궁금하셨죠' }, { role: 'cta', title: '저장해 두세요', body: '위탁 검토 자료로 쓰세요\n문의 1555-2564' }];
  await sql`update mkt_versions set media_ids = ${[v.media_ids[0], ...files]} where content_id = ${id} and version = (select current_version from mkt_contents where id = ${id})`;
  await sql`update mkt_contents set quality = jsonb_set(quality, '{pages}', ${sql.json(pages)}::jsonb) where id = ${id}`;
  const r = await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, { redraw: true });
  assert.ok(!r.skipped, JSON.stringify(r));
  const ps = (await cur(id)).quality.pages;
  const facts = ps.find((p) => p.role === 'solution' && /5개 부서|8단계/.test(`${p.title}\n${p.body}`));
  assert.ok(facts, `숫자 사실 내용 장: ${JSON.stringify(ps)}`);
  assert.equal(ps.at(-1).role, 'cta');
});

test('2차 ③ 옛 판 화면 캡처 장(상태 표시줄 그대로)은 [다시 그리기]가 다시 그림 — 그림 규칙 판 sr 기록 · 이미 지금 판이면 그대로', async () => {
  const cap = await libImg('덮개짐 앱 출입 기록 화면.png', await shot(60, 230, '#F2F2F7'));
  const id = await content2(P.brand, '덮개짐 출입 기록 화면', 70, '덮개짐 출입 기록 화면\n앱에서 출입 기록을 바로 봅니다.\n관리실 일이 줄어듭니다.');
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const v = await curV(id);
  const [f1] = (await sql`select id from library_files where tenant = 'default' and deleted_at is null and mime_type like 'image/%' and id <> ${cap} limit 1`).map((r) => r.id);
  const pages = [{ role: 'solution', title: '출입 기록을 앱에서', body: '관리실 일이 줄어듭니다', screen: cap, shot: 'tall' }, { role: 'cta', title: '저장해 두세요', body: '필요할 때 다시 보세요', ctaCard: true, tr: 284 }];
  await sql`update mkt_versions set media_ids = ${[v.media_ids[0], f1, f1]} where content_id = ${id} and version = (select current_version from mkt_contents where id = ${id})`;
  await sql`update mkt_contents set quality = jsonb_set(quality, '{pages}', ${sql.json(pages)}::jsonb) where id = ${id}`;
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, { redraw: true });
  const c = await cur(id); const w = await curV(id);
  assert.equal(c.quality.pages[0].sr, 1, JSON.stringify(c.quality.pages[0]));
  assert.notEqual(w.media_ids[1], f1, '캡처 장 새로 그림');
  assert.equal(w.media_ids[2], f1, '지금 판 문의 카드는 그대로');
  assert.match(w.note, /화면 캡처 장 1장 다시 그림\(상태 표시줄 가림\)/);
});
