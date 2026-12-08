// #264-2 M2(데스크톱 12/09 마케팅 시안 글 검수 라1·라2·라3·라5): 글마다 누구에게·무엇을·읽고 할 일(aim) · 회사 게시 건수는 근거에 안 넣음 ·
// 다른 브랜드 문장이 든 회사 목표·핵심 메시지는 재료·근거에서 뺌 · 다른 브랜드 이름이 원고에 나오면 한 번 고쳐 쓰게 함 · '…' 제목·'01' 장·되풀이 장 없음
// (구조 시험 — 가짜 AI. 실제 AI 원고 품질은 데스크톱이 시안을 다시 만들어 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, ctx, sql, fake;
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()).slice(0, 7);
const P = {};
const AIM = { who: '퇴근이 늦은 입주민', what: '아침 7시 개장 시간', act: '프로필 링크로 시간표 확인' };
const draft = (o) => say({ title: '아침 운동 안내', body: '아침 7시에 문을 엽니다.\n출근 전 30분이면 충분합니다.\n프로필 링크에서 시간표를 확인하세요.', brief: '실사 사진 + 글자', why: '1주 주제 아침 운동 안내', aim: AIM, hooks: [], keyword: '', card: '', ...o });

before(async () => { await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer({ MKT_PREFLIGHT_RETRY: '1' }) /* 다른 브랜드 이름 고쳐 쓰기·올리기 전 검사 다시 쓰기 켬 */; sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', quietStart: 0, quietEnd: 0, leadDays: 3 });
  P.brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '다짐' })).id;
  P.other = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '바디랩' })).id;
  await ctx.owner.ok('PATCH', `/api/marketing/auto/brands/${P.brand}`, { intro: '아파트 커뮤니티 운영', products: 'PT·GX', weeklyTopic: '아침 운동' });
  // 회사 공통 이달 목표 — 핵심 메시지·목표 하나가 다른 브랜드(바디랩) 문장
  await ctl({ anthropicReset: true });
  const g = await ctx.owner.ok('POST', '/api/marketing/goals', { month });
  await ctx.owner.ok('PATCH', `/api/marketing/goals/${g.id}`, { action: 'update', goals: { ...g.goals, objectives: ['신규 회원 문의 늘리기', '바디랩 PT 체험 알리기', '재등록 안내'], message: '바디랩 가을 PT 30% 할인', targets: { posts: 12, inquiries: 6, adBudget: 300000 } }, weekly: g.weekly });
  await ctx.owner.ok('PATCH', `/api/marketing/goals/${g.id}`, { action: 'approve' });
  P.goal = g.id;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

/** 규칙 하나 만들고 첫 칸만 지금 만들게 */
async function one(kind) {
  const rule = await ctx.owner.ok('POST', '/api/marketing/auto/rules', { brandId: P.brand, channel: 'instagram', kind, weekdays: [0, 1, 2, 3, 4, 5, 6], postTime: '23:00' });
  const [c] = await sql`select id from mkt_contents where rule_id = ${rule.id} order by scheduled_at limit 1`;
  await sql`update mkt_contents set produce_at = now(), scheduled_at = least(scheduled_at, (date_trunc('month', now() at time zone 'Asia/Seoul') + interval '1 month' - interval '1 minute') at time zone 'Asia/Seoul') where id = ${c.id}`;
  await sql`update mkt_contents set produce_at = now() + interval '30 days' where rule_id = ${rule.id} and id <> ${c.id}`;
  return c.id;
}

test("라1·라2·라3·라5: aim 저장 · 게시 건수·다른 브랜드 목표 빠짐 · '…' 제목·'01' 장·되풀이 장 없음", async () => {
  const id = await one('feed');
  await ctl({ anthropicReset: true, anthropicQueue: [draft({ title: '아침 운동 안내…', slides: [
    { role: 'cover', title: '아침 7시 개장', body: '' },
    { role: 'problem', title: '01', body: '저녁엔 운동을 자꾸 미루게 됩니다' },
    { role: 'solution', title: '출근 전 30분이면 충분한 커뮤니티 헬스장 아침 이용 안내', body: '샤워실도 아침부터 씁니다' },
    { role: 'proof', title: '01', body: '저녁엔 운동을 자꾸 미루게 됩니다' },
    { role: 'cta', title: '시간표 확인', body: '프로필 링크에서 확인하세요' },
  ] })] });
  const sent0 = fake.state.anthropic.length;
  await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const [c] = await sql`select title, rationale, quality from mkt_contents where id = ${id}`;
  assert.equal(c.title, '아침 운동 안내', "제목 끝 '…' 뺌");
  assert.deepEqual(c.rationale.aim, AIM, '글마다 누구에게·무엇을·읽고 할 일');
  assert.equal(c.rationale.metric, null, '라1: 회사 게시 건수 목표는 근거에 없음');
  assert.equal(c.rationale.message, null, '라2: 다른 브랜드 핵심 메시지는 근거에서 뺌');
  const pages = c.quality?.pages ?? [];
  assert.ok(pages.length >= 2, JSON.stringify(c.quality));
  for (const p of pages) { assert.ok(!/…/.test(p.title + p.body), `'…' 없음: ${JSON.stringify(p)}`); assert.ok(/[가-힣A-Za-z]/.test(p.title), `숫자만 제목 아님: ${p.title}`); }
  assert.equal(pages.filter((p) => (p.title + p.body).includes('저녁엔 운동을')).length, 1, '같은 말 되풀이 장은 한 번만');
  const long = pages.find((p) => p.title.startsWith('출근 전'));
  assert.ok(long && [...long.title].length <= 24 && long.body.split('\n')[0].length > 0, `긴 제목은 낱말 경계에서 나눠 남은 말은 본문 첫 줄로: ${JSON.stringify(long)}`);
  const reqs = fake.state.anthropic.slice(sent0).map((x) => JSON.stringify(x?.body ?? {}));
  const first = reqs[0] ?? '';
  assert.ok(first.includes('이달 운영 목표'), '재료에 이달 목표 줄');
  assert.ok(!first.includes('바디랩 가을 PT') && !first.includes('바디랩 PT 체험'), '다른 브랜드 목표·핵심 메시지는 재료에서 뺌');
  assert.ok(!/이달 운영 목표[^\n"]*게시 \d+건/.test(first), '게시 건수 목표는 재료에 없음');
});

test('다른 브랜드 이름이 원고에 나오면 한 번 고쳐 쓰게 함 · 게시 건수가 든 aim 은 버림', async () => {
  const id = await one('photo');
  await ctl({ anthropicReset: true, anthropicQueue: [
    draft({ title: '바디랩과 함께 아침 운동', aim: AIM }),
    draft({ title: '아침 운동 함께해요', aim: { who: '입주민', what: '이번 달 게시 12건 목표', act: '문의' } }),
    draft({ title: '아침 운동 함께해요', aim: { who: '입주민', what: '이번 달 게시 12건 목표', act: '문의' } }), // 올리기 전 검사 다시 쓰기(켜 둠)가 한 번 더 부르면 같은 답
  ] });
  const sent0 = fake.state.anthropic.length;
  const r = await ctx.owner.ok('POST', '/api/marketing/auto/run', {});
  const [c] = await sql`select title, status, rationale, quality from mkt_contents where id = ${id}`;
  assert.equal(c.title, '아침 운동 함께해요', `고쳐 쓴 원고: ${JSON.stringify({ r, status: c.status, q: c.quality?.issues, n: fake.state.anthropic.length - sent0 })}`);
  const reqs = fake.state.anthropic.slice(sent0).map((x) => JSON.stringify(x?.body ?? {}));
  assert.ok(reqs.some((t) => t.includes('수정 요청') && t.includes('바디랩')), '고쳐 쓰기 요청에 걸린 이름');
  assert.equal(c.rationale.aim, undefined, '회사 게시 건수가 든 aim 은 안 씀');
});
