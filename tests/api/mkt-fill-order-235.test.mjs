// #235(대표 12/05 저녁 — 데스크톱 전달) 빈 사진 칸 채우는 순서(브랜드별):
// 1) 화면 브랜드(앱·웹 화면 캡처만): 글에 나온 기능의 화면 캡처를 휴대폰·노트북 틀에 — 맞는 캡처가 없으면 생성하지 않고 '이 기능 화면 캡처 필요'(수정 요청 + 자료 요청)
// 2) 장면 브랜드: 앱·웹 기능 이야기(표지·장)는 캡처 먼저(면 배치는 사진 칸에 기기 틀째), 기기·현장 이야기는 실사
// 3) 그 밖: 맞는 실사가 없는 장은 빼지 않고 브랜드 색 글 카드 · '광고참고' 표시한 부서·팀 사진도 시안 후보
// 4) 생성은 맨 마지막(회사 설정을 켰을 때만), 화면 브랜드는 생성 안 함
// 구조 시험(가짜 AI) — 실제 캡처·디자인 품질은 운영에서 데스크톱·대표 검수
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake; const P = {};
const UP = path.join(tmpdir(), 'workos-test', 'uploads');
const V = (o = {}) => ({ v: 1, at: new Date().toISOString(), caption: '시설 사진', scene: '', tags: [], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', ...o });
async function img(w, h, color) { return sharp({ create: { width: w, height: h, channels: 3, background: color } }).jpeg().toBuffer(); }
async function lib(name, data, { vision = V(), folder = '마케팅/시안 바탕', tags = [], scope = 'company', team = null } = {}) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, vision, tags, scope, team_id)
    values ('default', 'marketing', ${folder}, ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload', ${sql.json(vision)}, ${tags}, ${scope}, ${team}) returning id`;
  const key = `lib/default/${f.id}/${f.id}.jpg`;
  await mkdir(path.dirname(path.join(UP, key)), { recursive: true }); await writeFile(path.join(UP, key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
const shot = async (name, caption, wide, brand) => lib(name, await img(wide ? 1600 : 900, wide ? 1000 : 1800, wide ? '#dfe7f5' : '#eef2f8'), { folder: '마케팅/영상 화면 캡처', tags: [brand, '화면 캡처'], vision: V({ kind: 'screen', caption }) });
async function content(brand, title, pages) {
  const [c] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produced_at, brand_id, quality)
    values ('default', ${title}, 'instagram', 'feed', now() + interval '3 days', 'pending', 1, ${ctx.ownerId}, true, now(), ${brand}, ${sql.json({ passed: true, issues: [], pages })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, 1, ${`${title}\n문의는 1555-2564 로 주세요.`}, ${[]}, 'AI 자동 제작', ${ctx.ownerId})`;
  return c.id;
}
const now = async (id) => (await sql`select c.status, c.quality, v.media_ids, v.note from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const CTA = { role: 'cta', title: '지금 문의해 보세요', body: '문의 1555-2564' };

before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { quietStart: 0, quietEnd: 0 });
  P.work = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '워크시험' })).id;
  P.hi = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '하이시험' })).id;
  P.body = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '바디시험' })).id;
  const kit = { templates: ['photo_fade', 'title', 'list'], palette: { bg: '#10243f', accent: '#2f6fe4' } };
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.work}`, { video: { photoSource: 'screen' }, feed: kit });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.hi}`, { video: { photoSource: 'scenes' }, feed: { style: 'panel', templates: ['panel'], palette: { bg: '#162339', accent: '#1848D0' }, header: 'HI-TEST', contact: '문의 1555-2564' } });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.body}`, { feed: { templates: ['photo_fade', 'title', 'list'], palette: { bg: '#1b1b1b', accent: '#ff5a1f' } } });
  P.wTask = await shot('워크시험 업무 등록 화면.jpg', '워크시험 업무 등록 화면', false, '워크시험');
  P.wCal = await shot('워크시험 캘린더 일정 화면.jpg', '워크시험 캘린더 일정 화면', true, '워크시험');
  P.hApp = await shot('하이시험 앱 예약 확인 화면.jpg', '하이시험 앱 예약 확인 화면', false, '하이시험');
  P.hGate = await lib('하이시험 출입 게이트 단말기.jpg', await img(1200, 900, '#8a8f99'), { tags: ['하이시험', '글자없음'], vision: V({ caption: '하이시험 얼굴 인식 출입 단말기', scene: '건물 로비 출입 게이트에 단말기가 서 있다.' }) });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('화면 브랜드: 표지 = 글에 나온 기능 화면 캡처(휴대폰 틀) · 기능 장은 맞는 캡처(노트북 틀) · 캡처 없는 기능 장은 \'이 기능 화면 캡처 필요\'(생성 안 함 → 수정 요청·자료 요청) · 기능이 아닌 장은 글 카드', async () => {
  const id = await content(P.work, '업무 등록을 한 번에', [
    { role: 'problem', title: '아침마다 단톡방에서 지시가 묻혀요', body: '누가 무엇을 맡았는지 다시 물어봐야 합니다.' },
    { role: 'solution', title: '캘린더로 팀 일정 공유', body: '캘린더에서 이번 주 일정을 함께 봅니다.' },
    { role: 'solution', title: '보고서 결재도 휴대폰으로', body: '결재 요청을 바로 확인합니다.' },
    CTA,
  ]);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const c = await now(id);
  const vis = c.quality.visual; const pages = c.quality.pages;
  assert.equal(vis.template, 'phone', `표지 휴대폰 틀 — ${c.note}`);
  assert.equal(vis.screenId, P.wTask, '표지 글(업무 등록)과 맞는 캡처');
  assert.ok(!vis.plain && !vis.need, '단색 표지·빈 칸 아님');
  assert.equal(pages.length, 4, '장을 빼지 않음'); assert.equal(c.media_ids.length, 5, '표지 + 4장');
  assert.equal(pages[1].screen, P.wCal, '캘린더 장 = 캘린더 캡처'); assert.equal(pages[1].shot, 'wide', '가로 캡처 → 노트북 틀');
  assert.equal(pages[2].need, 'capture', '결재 장은 캡처가 없어 캡처 필요'); assert.ok(!pages[2].photoId);
  assert.ok(pages[0].card && !pages[0].photoId && !pages[0].screen, '기능이 아닌 장 = 글 카드');
  assert.ok(pages.every((p) => !p.photoId), '화면 브랜드는 실사를 안 씀');
  assert.equal(c.status, 'changes', '캡처 필요 칸이 있으면 승인함 대신 수정 요청');
  assert.ok(c.quality.issues.some((x) => /이 기능 화면 캡처 필요 1장/.test(x)), JSON.stringify(c.quality.issues));
  const [m] = await sql`select detail from mkt_material_requests where brand_id = ${P.work} and status = 'requested' and detail like '%이 기능 화면 캡처 필요%'`;
  assert.ok(m, '자료 요청 카드'); assert.match(m.detail, /보고서 결재도 휴대폰으로/);
  // 생성은 안 함 — 회사 설정을 켜도 '화면 캡처 필요'로 끝(크레딧 0)
  await ctx.owner.ok('PUT', '/api/marketing/auto', { photoGen: true });
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/fill`, { action: 'start' }).finally(() => ctx.owner.ok('PUT', '/api/marketing/auto', { photoGen: false }));
  const f = (await now(id)).quality.fill;
  assert.equal(f?.status, 'none', JSON.stringify(f)); assert.match(f.reason, /화면 캡처 필요 — 이 브랜드는 앱·웹 화면 캡처만/);
  assert.equal((await sql`select count(*)::int n from mkt_credit_ledger where content_id = ${id} and credits > 0`)[0].n, 0, '생성 비용 없음(서버 그리기 0 크레딧 줄만)');
});

test('화면 브랜드: 표지 글과 맞는 캡처가 없으면 단색 표지 대신 \'캡처 필요\' 표지(생성 자리 아님)', async () => {
  const id = await content(P.work, '전자 서명으로 계약 끝내기', [
    { role: 'solution', title: '캘린더 일정에 계약일 넣기', body: '캘린더 일정으로 계약일을 챙깁니다.' },
    { role: 'solution', title: '서명 요청을 보내요', body: '계약 상대에게 서명 요청을 보냅니다.' },
    CTA,
  ]);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const c = await now(id);
  assert.equal(c.quality.visual.need, 'capture', c.note); assert.ok(!c.quality.visual.plain, '단색 표지로 보지 않음');
  assert.ok(!c.quality.visual.screenId);
  assert.match(c.note, /표지: 이 기능 화면 캡처 필요/);
  assert.equal(c.status, 'changes');
  assert.ok(c.quality.issues.some((x) => /이 기능 화면 캡처 필요 2장/.test(x)), `표지 + 서명 장 — ${JSON.stringify(c.quality.issues)}`);
  assert.equal(c.quality.pages[0].screen, P.wCal, '표지에 안 쓴 캘린더 캡처는 장에');
});

test('#259 화면 브랜드 [다시 그리기]: 장 수가 맞아도 예전 검정 행동 장은 브랜드 문의 카드로 다시 그림(흐릴 사진이 없어도) · 한 번 그린 카드는 다시 안 그림', async () => {
  const id = await content(P.work, '업무 등록을 한 번에 둘째', [
    { role: 'problem', title: '아침마다 단톡방에서 지시가 묻혀요', body: '누가 무엇을 맡았는지 다시 물어봐야 합니다.' },
    { role: 'solution', title: '캘린더로 팀 일정 공유', body: '캘린더에서 이번 주 일정을 함께 봅니다.' },
    CTA,
  ]);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const c0 = await now(id); const k = c0.quality.pages.findIndex((p) => p.role === 'cta');
  assert.ok(k >= 0 && c0.quality.pages[k].ctaCard, `처음 그릴 때 행동 장 = 브랜드 문의 카드 — ${JSON.stringify(c0.quality.pages[k])}`);
  // 예전(#258 전) 시안처럼: 행동 장에 카드 표시 없음(검정 단색으로 그려졌던 장)
  await sql`update mkt_contents set quality = jsonb_set(quality, ${['pages', String(k)]}::text[], (quality->'pages'->${k}::int) - 'ctaCard') where id = ${id}`;
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, { redraw: true });
  const c1 = await now(id);
  assert.match(c1.note, /행동 장 1장 다시 그림\(브랜드 문의 카드 1장\)/, c1.note);
  assert.notEqual(c1.media_ids[k + 1], c0.media_ids[k + 1], '행동 장 파일이 새로');
  assert.ok(c1.quality.pages[k].ctaCard && !c1.quality.pages[k].back);
  const [f] = await sql`select description from library_files where id = ${c1.media_ids[k + 1]}`;
  assert.match(f.description, /행동 장 · 브랜드 문의 카드/);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, { redraw: true });
  const c2 = await now(id);
  assert.doesNotMatch(c2.note, /행동 장 \d장/, '이미 카드인 행동 장은 그대로');
  assert.equal(c2.media_ids[k + 1], c1.media_ids[k + 1]);
});

test('장면 브랜드(면 배치): 앱 이야기 표지 = 캡처를 사진 칸에(면 배치 그대로) · 기기 장은 실사 · 생성 꺼짐이면 생성 자리 없음', async () => {
  const id = await content(P.hi, '앱으로 예약 확인', [
    { role: 'problem', title: '예약 확인 전화가 많아요', body: '관리사무소 전화가 하루 종일 울립니다.' },
    { role: 'solution', title: '얼굴 인식 출입 단말기 설치', body: '게이트에 단말기를 설치하면 카드가 필요 없습니다.' },
    CTA,
  ]);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const c = await now(id);
  const vis = c.quality.visual; const pages = c.quality.pages;
  assert.equal(vis.template, 'panel', `면 배치 그대로 — ${c.note}`);
  assert.equal(vis.screenId, P.hApp, '표지 = 앱 예약 확인 캡처');
  assert.ok(!vis.photoId && !(vis.photoIds ?? []).length, '표지에 실사 안 씀');
  assert.match(c.note, /표지: 글에 나온 기능 화면 캡처/);
  assert.equal(pages[1].photoId, P.hGate, '단말기 장 = 실사');
  assert.ok(!pages[0].screen, '표지에 쓴 캡처는 장에 다시 안 씀');
  assert.ok(pages.every((p) => p.need !== 'gen') && vis.need !== 'gen', '사진 생성 꺼짐 → 생성 사진 자리 없음');
});

test('글 카드: 맞는 실사가 없는 장을 빼지 않고 브랜드 색 글 카드로 · 자료 요청은 그대로 · \'광고참고\' 부서·팀 사진은 후보, 표시 없는 팀 사진은 아님', async () => {
  const [t] = await sql`insert into teams (tenant, name, kind, isolated) values ('default', '운영팀', 'team', false) returning id`;
  P.ref = await lib('바디시험 스피닝 수업.jpg', await img(1200, 900, '#556070'), { scope: 'team', team: t.id, tags: ['바디시험', '광고참고', '글자없음'], vision: V({ caption: '바디시험 스피닝 수업 장면' }) });
  P.noRef = await lib('바디시험 요가 수업.jpg', await img(1200, 900, '#605570'), { scope: 'team', team: t.id, tags: ['바디시험', '글자없음'], vision: V({ caption: '바디시험 요가 수업 장면' }) });
  const id = await content(P.body, '겨울 운동 루틴', [
    { role: 'problem', title: '추운 아침 운동이 힘들어요', body: '이불 밖이 너무 춥습니다.' },
    { role: 'solution', title: '스피닝 수업으로 땀 내기', body: '스피닝 수업 40분이면 몸이 데워집니다.' },
    { role: 'solution', title: '요가 수업으로 마무리', body: '요가 수업으로 몸을 풉니다.' },
    CTA,
  ]);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const c = await now(id); const pages = c.quality.pages;
  assert.equal(pages.length, 4, `장을 빼지 않음 — ${c.note}`); assert.equal(c.media_ids.length, 5);
  assert.equal(pages[1].photoId, P.ref, "'광고참고' 팀 사진은 후보");
  assert.ok(!pages[2].photoId && pages[2].card, "표시 없는 팀 사진은 안 씀 → 글 카드");
  assert.ok(pages[0].card, '맞는 실사 없는 장 = 글 카드');
  assert.doesNotMatch(c.note, /사진 없는 장 \d장 뺌/); assert.match(c.note, /글 카드 2장/);
  const [m] = await sql`select detail from mkt_material_requests where brand_id = ${P.body} and status = 'requested'`;
  assert.ok(m, '자료 요청 카드'); assert.match(m.detail, /글 카드로 그렸습니다/);
  const [f] = await sql`select description from library_files where id = ${c.media_ids[1]}`;
  assert.match(f.description, /글 카드/);
});

test('#234-3 표지 제목이 길면 자연스러운 곳에서 나눔(…로 자르지 않음)', async () => {
  const id = await content(P.body, '겨울에도 꾸준히 운동하는 방법 — 아침 스피닝 40분과 저녁 요가 20분으로 몸을 데우세요', [
    { role: 'solution', title: '스피닝 수업', body: '스피닝 수업 40분.' }, CTA,
  ]);
  await ctx.owner.ok('POST', `/api/marketing/contents/${id}/visual`, {});
  const c = await now(id);
  const head = c.quality.visual.coverText?.head ?? '';
  assert.ok(head && !head.endsWith('…'), `큰 글이 …로 잘리지 않음: ${head}`);
  assert.equal(head, '겨울에도 꾸준히 운동하는 방법');
});
