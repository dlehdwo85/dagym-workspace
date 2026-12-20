// 대표 12/21 "상업화했을 때도 이런 일이 발생되지 않도록 공고를 확인하고 가져올 수 있도록":
// ① 규칙이 관련으로 본 열린 본공고를 회사 기준(관심 사업·프로필) AI 가 한 번 더 확인 — 관련 없음이면 입찰 목록·아침 메일에서 빠지고, 검색하면 '관련 아님(AI 판단)'과 까닭
// ② 같은 공고·같은 회사 기준이면 다시 부르지 않음(지문) · 사용량 이름 sales_bid_ai · 사전규격·마감 지난 공고는 부르지 않음
// ③ 끄면(SALES_BID_AI 없음) 부르지 않음 — 기본 꺼짐(대표 승인 뒤 켬)
// (구조 시험 — 가짜 AI 답. 실제 판단 품질·원가는 운영에서 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, FAKE, bootstrap, resetDb, startServer, testDb, seoulToday, addDays } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

const today = seoulToday();
const d = (n) => addDays(today, n);
const at = (day, hm = '18:00') => `${day}T${hm}:00+09:00`;
let srv, ctx, sql, fakeAi;
const put = (id, o) => sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('global', 'procurement_notices', ${id}, ${sql.json({ id, related: true, fit_business: '다짐', matched_keywords: ['국민체육센터'], notice_kind: 'new', current_status: '진행중', source_type: 'g2b_bid', source_external_id: `R26BK1221${id}`, source_url: `https://www.g2b.go.kr/x/${id}`, issuer: '시험시', posted_date: d(-1), first_seen_at: at(d(-1), '09:00'), updated_at: at(d(-1), '09:00'), ...o })}, 'test')`;
const tick = async () => { const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(r.status, 200); };
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn', usage: { input_tokens: 1200, output_tokens: 80 } });
const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const aiReqs = async () => (await (await fetch(`${FAKE}/__state`)).json()).anthropic.filter((x) => JSON.stringify(x.body.system ?? '').includes('입찰 공고(본공고)'));
const used = async () => (await sql`select count(*)::int n from ai_usage where purpose = 'sales_bid_ai'`)[0].n;
const titles = async (tab = 'all') => (await ctx.owner.ok('GET', `/api/sales/src?view=bids&tab=${tab}`)).items.map((x) => x.title);

before(async () => {
  await resetDb(); fakeAi = await startFakeGoogle();
  srv = await startServer({ SALES_BID_AI: 'on', SALES_ELIGIBILITY: 'off', MAIL_DEV: '1' });
  sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await put('B1', { title: '시험시 국민체육센터 통근차량 임차 운행 용역', deadline_at: at(d(3)) }); // 낱말 규칙이 놓친 부대 용역(가정) — AI 가 관련 없음
  await put('B5', { title: '시험시 국민체육센터 통근차량 임차 운행 용역', source_external_id: 'R26BK1221B1', deadline_at: at(d(3)), origin_copy: true }); // 같은 공고의 다른 줄(원본 복사) — 한 번만 부르고 결과는 두 줄 모두(Codex PR #41 지적)
  await put('B2', { title: '시험시 국민체육센터 헬스장 위탁운영 용역', deadline_at: at(d(4)) }); // AI 관련 있음
  await put('B3', { title: '시험시 국민체육센터 위탁운영 사전규격', source_type: 'g2b_prespec', notice_type: '사전규격', deadline_at: at(d(5)) }); // 사전규격 — 본공고 확인 대상 아님
  await put('B4', { title: '시험시 체육센터 운영 위탁 지난 공고', deadline_at: at(d(-2)) }); // 마감 지남 — 대상 아님
});
after(async () => { srv?.proc.kill(); fakeAi?.server.close(); await sql?.end(); });

test('① 정기 실행: 열린 본공고만 회사 기준 AI 로 확인 · 관련 없음은 목록·메일에서 빠지고 검색하면 까닭', async () => {
  assert.ok((await titles()).includes('시험시 국민체육센터 통근차량 임차 운행 용역'), '확인 전에는 규칙 판정대로 보임');
  await queue([say({ related: false, biz: null, reason: '통근 차량 임차 — 시설 운영과 다른 업종' }), say({ related: true, biz: '다짐', reason: '체육센터 헬스장 운영 — 관심 사업과 맞음' })]);
  const n0 = (await aiReqs()).length; const u0 = await used();
  await tick();
  const reqs = (await aiReqs()).slice(n0);
  assert.equal(reqs.length, 2, '열린 본공고 2건만(같은 공고의 다른 줄·사전규격·마감 지난 공고는 안 부름)');
  assert.ok(JSON.stringify(reqs[0].body.messages).includes('통근차량'), '마감 가까운 순');
  assert.ok(JSON.stringify(reqs[0].body.system).includes('시설 부대 용역') || JSON.stringify(reqs[0].body.system).includes('부대 용역'), '부대 용역 판단 기준을 줌');
  assert.equal(await used(), u0 + 2, '사용량 이름 sales_bid_ai');
  const sys = await sql`select count(*)::int n from ai_usage where purpose = 'sales_bid_ai'`; assert.ok(sys[0].n >= 2);
  const ai = await sql`select notice_id, related, reason from sales_notice_ai where tenant = 'default' order by notice_id`;
  assert.deepEqual(ai.map((r) => [r.notice_id, r.related]), [['B1', false], ['B2', true], ['B5', false]], '같은 공고의 다른 줄에도 같은 결과');
  const all = await titles();
  assert.ok(!all.includes('시험시 국민체육센터 통근차량 임차 운행 용역'), 'AI 관련 없음 → 입찰 목록에서 빠짐');
  assert.ok(all.includes('시험시 국민체육센터 헬스장 위탁운영 용역'));
  const found = await ctx.owner.ok('GET', `/api/sales/src?view=bids&tab=all&q=${encodeURIComponent('통근차량')}`);
  const o = found.outside.find((x) => x.title.includes('통근차량'));
  assert.deepEqual([o?.where, o?.why], ['관련 아님(AI 판단)', 'AI 판단: 통근 차량 임차 — 시설 운영과 다른 업종'], JSON.stringify(found.outside));
  const dg = await ctx.owner.ok('GET', '/api/sales/digest');
  assert.ok(!dg.items.some((x) => String(x.title).includes('통근차량')), '아침 메일에서도 빠짐(같은 공고의 다른 줄도)');
});

test('② 같은 공고·같은 회사 기준이면 다시 부르지 않음(지문)', async () => {
  await queue([]); const n0 = (await aiReqs()).length;
  await tick();
  assert.equal((await aiReqs()).length, n0, '지문이 같으면 안 부름');
});
