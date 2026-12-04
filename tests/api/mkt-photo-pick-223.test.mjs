// #223(데스크톱 12/04 · 대표 직접 지적 "블로그에 사람 원본 그대로, 청소 사진만 잔뜩, 글과 사진이 안 맞는다, 검수를 안 한 것 같다") — 시안·블로그 사진 고르기 구조 다시
// C 기본 = 사람이 [광고에 씀](태그 '광고사용')으로 고른 사진만 · 영상 장면은 원본 영상을 고르면 그 장면들도 · D 사람이 나오는 원본은 안 씀
// F 고르지 않은 작업 기록(청소·수리)·테이프·종이 안내문은 안 씀 · B 한 영상에서 1장·같은 행동 1장·단락마다 사진 1장 · E 표지 작은 글이 큰 제목을 되풀이하면 비움
// A 사진을 지적한 수정 요청 = 블로그 본문 사진을 단락마다 다시 고름(설명 줄도) · F 승인 대기 전 사진 검사에 걸리면 수정 요청 칸
// 구조 시험(가짜 AI). 실제 운영 사진·AI 원고 품질은 운영에서 — 이름은 모두 지어낸 이름
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FAKE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake, br; const P = {};
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const V = (o) => ({ v: 1, at: new Date().toISOString(), caption: '실내 사진', scene: '실내 모습입니다.', tags: ['헬스장'], kind: 'photo', text: 'none', promo: false, seen: '', people: 0, faces: false, quality: 'good', ...o });
let minutes = 300;
async function libFile(name, cap, { tags = ['헬스장'], vision = {}, source = 'upload', meta = null } = {}) {
  const data = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 40 + (minutes % 150), g: 120, b: 150 } } }).jpeg().toBuffer();
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision, meta, created_at)
    values ('default', 'marketing', '마케팅/사진', ${name}, ${name}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', ${source}, ${tags}, ${sql.json(V({ caption: cap, scene: `${cap}입니다.`, ...vision }))},
      ${meta ? sql.json(meta) : null}, now() - ${`${minutes--} minutes`}::interval) returning id`;
  const key = `lib/default/${f.id}/${name}`;
  await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
  await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
  await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
  return f.id;
}
async function video(name, tags) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, storage_key)
    values ('default', 'marketing', '마케팅/영상', ${name}, ${name}, 'video/mp4', 1000, ${ctx.ownerId}, 'ready', 'upload', ${tags}, ${`lib/default/v/${name}`}) returning id`;
  return f.id;
}
async function slot() {
  const at = new Date(Date.now() + 3 * 864e5); at.setUTCHours(4, 0, 0, 0);
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by, auto, produce_at)
    values ('default', ${br.id}, '자동 칸', 'blog', 'blog', ${at}, 'draft', 0, ${ctx.ownerId}, true, now() - interval '1 minute') returning id`;
  return c.id;
}
const cur = async (id) => (await sql`select c.status, c.quality, c.title, v.body, v.media_ids, v.version from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${id}`)[0];
const drafts = () => fake.state.anthropic.filter((x) => JSON.stringify(x.body.system ?? '').includes('네이버 블로그 원고'));
const photoLines = (body) => body.split('\n').filter((l) => /^\[사진/.test(l));
const candOf = (user) => Object.fromEntries([...user.matchAll(/^P(\d+): (.+?)(?: — .*)?$/gm)].map((m) => [Number(m[1]), m[2]]));
const gateLine = (q) => (q.issues ?? []).find((x) => x.startsWith('사진 검사: '));

const S = ['회원권은 기간이 길수록 한 달 값이 내려갑니다.', '처음에는 한 달 회원권으로 시작해도 괜찮습니다.', '운동이 몸에 붙으면 그때 기간을 늘리면 됩니다.', '등록하기 전에 하루 둘러보면 기구 배치를 직접 볼 수 있습니다.',
  '궁금한 점은 상담할 때 바로 물어보면 됩니다.', '퇴근 뒤 저녁 일곱 시 무렵이 가장 붐빕니다.', '아침 여섯 시부터 여덟 시 사이는 비교적 한가합니다.', '점심시간에 삼십 분만 운동하는 분도 꽤 있습니다.',
  '한가한 시간에는 기구를 천천히 익힐 수 있어 처음 오시는 분께 맞습니다.', '트레이너에게 사용법을 물어보면 자세를 바로 잡아 줍니다.', '운동화와 수건, 물 한 병이면 첫날 준비는 끝납니다.', '실내에서만 신는 운동화를 따로 챙기면 더 편합니다.',
  '옷은 땀이 잘 마르는 편한 옷이면 충분합니다.', '첫 주에는 무게를 올리기보다 동작을 익히는 데 시간을 씁니다.', '일주일에 세 번 오는 것을 첫 목표로 잡는 분이 많습니다.', '운동 기록을 짧게 남겨 두면 다음에 할 일이 분명해집니다.',
  '쉬는 날을 미리 정해 두면 꾸준히 다니기 쉽습니다.', '힘든 날에는 가볍게 걷기만 하고 돌아가도 괜찮습니다.', '스트레칭을 오 분만 해도 다음 날이 한결 가볍습니다.', '혼자 운동하기 어렵다면 수업 시간표를 먼저 확인해 보세요.'];
let si = 0; const para = (pre = '') => `${pre}${Array.from({ length: 6 }, () => S[si++ % S.length]).join(' ')}`; // 블로그 본문 1,800자 이상(막는 규칙)
const KW = '동네 헬스장';
const TITLE = `${KW} 처음 가기 전 알아둘 것`;
const FIRST = `${KW} 처음 가기 전 알아둘 것을 모았습니다.`; // 큰 글 = 첫 문장 · 작은 글(제목)이 이를 되풀이 → 비움(E)
function body() {
  si = 0;
  return [`${FIRST} 이사 온 지 얼마 안 된 직장인 분들이 가장 많이 묻는 내용입니다. 결론부터 말씀드리면 첫 주에는 시간대만 정해도 충분합니다.`,
    '[사진 P1]', `■ ${KW} 가격 확인하는 법`, para(`${KW} 회원권은 등록 방식이 단순합니다. `), '“처음 한 달은 시간대만 정해도 충분합니다.”', para(), '[사진 P2]',
    '■ 운동 시간대 고르기', para(), '[사진 P3]', para(), '[사진 P4]', '[사진 P5]', // P5 = 바로 앞이 사진 줄 → 지움(단락마다 1장)
    '■ 처음 오시는 날 준비물', para(), '[사진 P6]', para(), '“준비물은 운동화 한 켤레면 시작할 수 있습니다.”',
    '■ 꾸준히 다니는 요령', para(), '“일주일에 세 번이면 충분합니다.”', para(),
    '■ 마무리', para(`${KW}을 고를 때는 가격보다 내가 갈 수 있는 시간이 더 중요합니다. `), '“시간이 맞는 곳이 오래 다니는 곳입니다.”', para(`${KW} 상담은 아래 번호로 받습니다. `), '문의 032-111-2222'].join('\n\n');
}
const answer = (b, t = TITLE) => say({ title: t, body: b, brief: '', why: '', hooks: [], keyword: KW, persona: '이사 와 퇴근 뒤 운동할 곳을 찾는 직장인', subKeywords: ['가격', '시간대', '준비물'] });

before(async () => {
  await resetDb(); fake = await startFakeGoogle(); srv = await startServer({ MKT_PHOTO_PICK: 'approved' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { leadDays: 3, remindHours: 72, quietStart: 0, quietEnd: 0, autoHold: false });
  br = await ctx.owner.ok('POST', '/api/marketing/brands', { name: '고름짐' });
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${br.id}`, { intro: '동네 헬스장', products: '1개월 회원권', facts: { phone: '032-111-2222', keywords: [KW] } });
  const AD = ['헬스장', '광고사용'];
  // 사람이 고른 시설 사진 8장
  P.a = [];
  for (const [k, cap] of ['헬스장 러닝머신이 나란히 놓인 모습', '헬스장 덤벨 선반', '헬스장 샤워실 세면대', '헬스장 입구 안내 데스크', '헬스장 스트레칭 매트 구역', '헬스장 창가 사이클 자리', '헬스장 물품 보관함', '헬스장 바벨 원판 거치대'].entries())
    P.a.push(await libFile(`고름짐 시설 ${k + 1}.jpg`, cap, { tags: AD }));
  // 고르지 않은 좋은 사진 2장(예전 방식이면 썼을 사진)
  P.u = [await libFile('고름짐 기구 9.jpg', '헬스장 케틀벨 줄', {}), await libFile('고름짐 기구 10.jpg', '헬스장 로잉 머신', {})];
  // 고르지 않은 작업 기록·테이프 — 안 씀(F)
  P.work = await libFile('고름짐 기록 1.jpg', '헬스장 러닝머신을 걸레로 닦는 장면', {});
  P.tape = await libFile('고름짐 기록 2.jpg', '헬스장 러닝머신 앞을 노란 테이프로 막아 둔 모습', {});
  // 사람이 고른 청소 장면 2장 — 고른 것이면 쓰되 같은 행동은 1장만(B)
  P.clean = [await libFile('고름짐 관리 1.jpg', '헬스장 바닥을 청소기로 미는 모습', { tags: AD }), await libFile('고름짐 관리 2.jpg', '헬스장 거울을 닦는 모습', { tags: AD })];
  // 사람이 고른 사람 원본 — 보정 전이라 안 씀(D)
  P.people = await libFile('고름짐 수업.jpg', '헬스장에서 두 명이 운동하는 모습', { tags: AD, vision: { people: 2 } });
  // 영상: 고른 영상의 장면 2장(한 영상에서 1장만 — B) · 고르지 않은 영상의 장면(안 씀 — C)
  P.vid = await video('고름짐 소개.mp4', AD); P.vid2 = await video('고름짐 기타.mp4', ['헬스장']);
  const frame = (v, k, cap) => libFile(`고름짐 영상 장면 ${k}.jpg`, cap, { source: 'video_frame', meta: { video: { id: v, at: k, title: '고름짐 소개.mp4' } } });
  P.frames = [await frame(P.vid, 1, '헬스장 케이블 머신 장면'), await frame(P.vid, 2, '헬스장 레그 프레스 장면')];
  P.frame3 = await frame(P.vid2, 3, '헬스장 스텝 박스 장면');
  P.okIds = new Set([...P.a, ...P.clean, ...P.frames]);
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('C·D·F·B: 기본 = 사람이 고른 사진만 — 고르지 않은 사진·작업 기록·테이프·사람 원본·고르지 않은 영상 장면은 후보 아님 · 한 영상 1장·같은 행동 1장 · 단락마다 사진 1장 · E 표지 작은 글 비움 · 검사 통과', async () => {
  P.blog = await slot();
  await ctl({ anthropicReset: true, anthropicQueue: [answer(body())] });
  const n0 = drafts().length;
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const req = drafts()[n0];
  assert.ok(req, '블로그 원고 요청');
  const user = String(req.body.messages[0].content);
  const cand = candOf(user);
  const caps = Object.values(cand);
  const capOf = Object.fromEntries((await sql`select id, vision->>'caption' as cap from library_files where tenant = 'default' and vision is not null`).map((r) => [r.id, r.cap]));
  for (const id of [...P.u, P.work, P.tape, P.people, P.frame3]) assert.ok(!caps.includes(capOf[id]), `후보 아님: ${capOf[id]}\n${user}`);
  for (const id of P.a) assert.ok(caps.includes(capOf[id]), `고른 시설 사진은 후보: ${capOf[id]}`);
  assert.equal(P.frames.filter((id) => caps.includes(capOf[id])).length, 1, '고른 영상의 장면은 그 영상에서 1장만');
  assert.equal(P.clean.filter((id) => caps.includes(capOf[id])).length, 1, '고른 청소 장면도 같은 행동은 1장만');
  const c = await cur(P.blog);
  assert.equal(c.status, 'pending', JSON.stringify(c.quality.issues));
  assert.equal(gateLine(c.quality), undefined);
  // [사진 P4] 바로 뒤 [사진 P5] 는 지움(단락마다 1장) → 본문 사진 5장 = P1·P2·P3·P4·P6
  assert.deepEqual(photoLines(c.body), [1, 2, 3, 4, 6].map((p, k) => `[사진 ${k + 1}] ${cand[p]}`), c.body);
  const bodyIds = c.media_ids.slice(1).map(String);
  assert.equal(bodyIds.length, 5);
  assert.ok(bodyIds.every((id) => P.okIds.has(id)), '본문 사진 = 고른 사진');
  const cover = c.quality.visual.photoId;
  assert.ok(cover && P.okIds.has(cover) && !bodyIds.includes(cover), '표지 바탕도 고른 사진(본문과 안 겹침)');
  // E: 큰 글(첫 문장)과 작은 글(제목)이 같은 말이면 작은 글을 비움
  assert.equal(c.quality.visual.coverText?.head, FIRST, JSON.stringify(c.quality.visual.coverText));
  assert.equal(c.quality.visual.coverText?.sub, '');
  P.v1 = c;
});

test('[광고에 씀] 표시: 사진 목록에 고름·경고 표시 · 관리자만 바꿈(직원 막힘) · 감사 기록', async () => {
  const v = await ctx.owner.ok('GET', '/api/marketing/photos');
  const item = (id) => v.items.find((x) => x.id === id);
  assert.equal(item(P.a[0]).ad, true);
  assert.equal(item(P.u[0]).ad, false);
  assert.equal(item(P.work).warn, 'work');
  assert.equal(item(P.tape).warn, 'tape');
  assert.equal(item(P.clean[0]).warn, 'work', '고른 청소 사진도 표시는 남음(목록에서 알아보게)');
  assert.equal(v.ad, 11, '고른 사진 수(시설 8·청소 2·사람 1)');
  assert.equal(v.warned, 2, '고르지 않은 경고 사진 = 작업 기록·테이프');
  const s = await ctx.staffA.client.req('PATCH', `/api/marketing/photos/${P.u[0]}`, { ad: true });
  assert.ok([403, 404].includes(s.status), `직원은 못 바꿈: ${s.status}`);
  const [t0] = await sql`select tags from library_files where id = ${P.u[0]}`;
  assert.deepEqual(t0.tags, ['헬스장']);
  // 대표가 본문 사진 하나(시설 사진)를 [광고에서 뺌] — 다음 수정본에서 검사에 걸려야 함
  const bodyIds = P.v1.media_ids.slice(1).map(String);
  P.drop = bodyIds.find((id, k) => k !== 1 && P.a.includes(id)); // '사진 2'와 다른 자리
  assert.ok(P.drop, bodyIds.join(','));
  const r = await ctx.owner.ok('PATCH', `/api/marketing/photos/${P.drop}`, { ad: false });
  assert.deepEqual(r.tags, ['헬스장']);
  const [a] = await sql`select actor_id, detail from audit_logs where action = 'mkt.photo_ad' and target_id = ${P.drop}`;
  assert.ok(a && a.actor_id === ctx.ownerId && a.detail.ad === false, JSON.stringify(a));
});

test('F: 글만 고친 수정본도 승인 대기 전 사진 검사 — 고르지 않은 사진이 본문에 남아 있으면 수정 요청 칸', async () => {
  const v1 = await cur(P.blog);
  const rev = v1.body.replace(/^.*\n/, `${KW} 처음 가기 전 알아둘 것을 짧게 모았습니다.\n`);
  await ctl({ anthropicReset: true, anthropicQueue: [answer(rev)] });
  await ctx.owner.ok('POST', `/api/marketing/contents/${P.blog}/decide`, { version: v1.version, decision: 'changes', comment: '첫 문장을 조금 더 짧게 써 주세요' });
  const v2 = await cur(P.blog);
  assert.equal(v2.version, v1.version + 1);
  assert.deepEqual(v2.media_ids.slice(1).map(String), v1.media_ids.slice(1).map(String), '글만 고치면 본문 사진 그대로');
  assert.equal(v2.status, 'changes');
  const g = gateLine(v2.quality);
  assert.ok(g && g.includes('사람이 [광고에 씀]으로 고르지 않은 사진 1장') && g.includes('승인함에 올립니다'), JSON.stringify(v2.quality.issues));
});

test('A: 사진을 지적한 수정 요청 = 블로그 본문 사진을 단락마다 다시 고름 — 지적한 사진·검사에 걸린 사진을 고른 사진으로, 설명 줄도 새 사진으로 · 검사 통과 → 승인 대기', async () => {
  const v2 = await cur(P.blog);
  const old = v2.media_ids.slice(1).map(String); const oldLines = photoLines(v2.body);
  const n0 = drafts().length;
  await ctl({ anthropicReset: true, anthropicQueue: [] });
  await ctx.owner.ok('POST', `/api/marketing/contents/${P.blog}/decide`, { version: v2.version, decision: 'changes', comment: '사진 2 바꿔 주세요' });
  assert.equal(drafts().length, n0, '사진만 고치면 글 AI 는 안 부름');
  const v3 = await cur(P.blog);
  const now = v3.media_ids.slice(1).map(String);
  const capOf = Object.fromEntries((await sql`select id, vision->>'caption' as cap from library_files where id = any(${now}::uuid[])`).map((r) => [r.id, r.cap]));
  assert.equal(now.length, old.length, `${old.join(',')} → ${now.join(',')}`);
  assert.ok(!now.includes(old[1]), '지적한 사진 2는 뺌');
  assert.ok(!now.includes(P.drop), '고르지 않은 사진도 뺌');
  const okNow = new Set([...P.okIds].filter((id) => id !== P.drop));
  assert.ok(now.every((id) => okNow.has(id)), '새로 고른 사진도 사람이 고른 사진');
  assert.ok(now.filter((id) => P.frames.includes(id)).length <= 1 && now.filter((id) => P.clean.includes(id)).length <= 1, '한 영상·한 행동 1장');
  assert.equal(new Set(now).size, now.length);
  const lines = photoLines(v3.body);
  assert.deepEqual(lines, now.map((id, k) => (old.includes(id) ? oldLines[old.indexOf(id)].replace(/^\[사진 \d+\]/, `[사진 ${k + 1}]`) : `[사진 ${k + 1}] ${capOf[id]}`)), v3.body);
  assert.equal(gateLine(v3.quality), undefined, JSON.stringify(v3.quality.issues));
  assert.equal(v3.status, 'pending', JSON.stringify(v3.quality.issues));
  const [n] = await sql`select note from mkt_versions where content_id = ${P.blog} and version = ${v3.version}`;
  assert.match(n.note, /본문 사진 2자리 다시 고름/);
});

test('브랜드 키트 photoPick=auto(예전 방식): 고르지 않은 좋은 사진도 후보 · 작업 기록·테이프는 여전히 안 씀', async () => {
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${br.id}`, { feed: { photoPick: 'auto' } });
  const b = (await ctx.owner.ok('GET', '/api/marketing/auto')).brands?.find((x) => x.id === br.id);
  if (b) assert.equal(b.feed?.photoPick, 'auto');
  const id = await slot();
  await ctl({ anthropicReset: true, anthropicQueue: [answer(body())] });
  const n0 = drafts().length;
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const user = String(drafts()[n0].body.messages[0].content);
  const caps = Object.values(candOf(user));
  assert.ok(caps.includes('헬스장 케틀벨 줄') || caps.includes('헬스장 로잉 머신'), user);
  assert.ok(!caps.includes('헬스장 러닝머신을 걸레로 닦는 장면') && !caps.includes('헬스장 러닝머신 앞을 노란 테이프로 막아 둔 모습'), user);
  const c = await cur(id);
  assert.equal(gateLine(c.quality), undefined, JSON.stringify(c.quality.issues));
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${br.id}`, { feed: { photoPick: null } });
});
