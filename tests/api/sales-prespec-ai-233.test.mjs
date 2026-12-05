// #233(데스크톱 12/05 — 대표 "사전규격도 AI가 판단해서 우리와 관련이 있는지 확인 해주세요"):
// ① 정기 실행이 규격서를 읽은 뒤, 규칙이 '할 수 있는 일·검토 필요'로 본 사전규격만 AI 로 한 번 더(관련 있음/없음 + 까닭 한 줄) — 먼 일은 부르지 않음
// ② 규칙과 AI 가 갈리면 AI 쪽을 보여 주고 근거에 '규칙은 ○○' · AI 가 관련 없음으로 본 것은 먼 일(관련도 0)로 접힘 · 카드 머리 'AI 판단'
// ③ 같은 공고는 다시 부르지 않음(지문) · 사용량 이름 sales_prespec_ai(회사 한도 밖 시스템 몫) · 건당 원가 기록
// ④ 아침 메일 '사전규격 — 의견 받는 중' 줄에도 같은 판단 · 다른 회사에는 AI 판단·기본 회사 관심 사업이 보이지 않음
// ⑤ 규격서 앞부분(AI 재료)을 저장하기 전에 읽은 줄은 한 번 다시 읽음 · 화면으로 보내는 원본 줄에는 앞부분을 싣지 않음
// (구조 시험 — 가짜 AI 답. 실제 AI 판단 품질·원가는 운영에서 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { BASE, FAKE, Client, bootstrap, resetDb, startServer, testDb, seoulToday, addDays } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

const PORT = 3293;
const today = seoulToday();
const d = (n) => addDays(today, n);
const at = (day, hm = '18:00') => `${day}T${hm}:00+09:00`;
const SPEC_A = `과업지시서\n1. 사업명: 시험시 국민체육센터 헬스장 위탁운영 용역\n2. 사업 목적: 국민체육센터 체력단련실의 위탁 운영\n3. 계약기간: 계약일로부터 24개월`;
const SPEC_B = `과업지시서\n1. 사업명: 시험군 생활체육 홍보 용역\n2. 과업 내용: 생활체육 행사 SNS 홍보물 제작·게시, 보도자료 배포\n3. 계약기간: 6개월`;
const SPEC_C = `과업지시서\n1. 사업명: 시험시 체력단련장 관리자 교육 용역\n2. 과업 내용: 관리자 대상 안전 교육 과정 운영`;
const files = { '/pre/a.txt': ['과업지시서.txt', SPEC_A], '/pre/b.txt': ['과업지시서.txt', SPEC_B], '/pre/c.txt': ['과업지시서.txt', SPEC_C] };
let srv, ctx, sql, fake, fakeAi;
const put = (row) => sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('global', 'procurement_notices', ${row.id}, ${sql.json({ related: true, notice_kind: 'new', current_status: '진행중', ...row })}, 'test')`;
const pre = (id, o) => put({ id, source_type: 'g2b_prespec', source_external_id: `R26BD233${id}`, notice_type: '사전규격', posted_date: d(-2), first_seen_at: at(d(-2), '09:00'), ...o });
const url = (p) => `http://127.0.0.1:${PORT}${p}`;
const rowOf = async (id) => (await sql`select row from sales_src_rows where tbl = 'procurement_notices' and src_id = ${id}`)[0]?.row;
const tick = async () => { const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(r.status, 200); };
const bids = (q, c = ctx.owner) => c.ok('GET', `/api/sales/src?view=bids&${q}`);
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn', usage: { input_tokens: 1800, output_tokens: 90 } });
const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const aiReqs = async () => (await (await fetch(`${FAKE}/__state`)).json()).anthropic.filter((x) => JSON.stringify(x.body.system ?? '').includes('사전규격'));
const used = async () => (await sql`select count(*)::int n, coalesce(sum(cost_usd), 0)::float8 usd from ai_usage where purpose = 'sales_prespec_ai'`)[0];

before(async () => {
  fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); for await (const _ of req) { /* 본문 버림 */ }
    const f = files[decodeURIComponent(u.pathname)];
    if (f) { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f[0])}` }); return res.end(Buffer.from(f[1])); }
    res.writeHead(404); res.end('nope');
  }).listen(PORT);
  await resetDb(); fakeAi = await startFakeGoogle();
  srv = await startServer({ SALES_ELIGIBILITY: 'on', SALES_ELIGIBILITY_MAX: '10', SALES_PRESPEC_AI: 'on', MAIL_DEV: '1', PUBLIC_SIGNUP: '1' });
  sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await pre('QA', { title: '시험시 국민체육센터 헬스장 위탁운영 용역', fit_business: '다짐', issuer: '시험시', deadline_at: at(d(3)), attachment_urls: [url('/pre/a.txt')] }); // 규칙 '할 수 있는 일'
  await pre('QB', { title: '시험군 생활체육 홍보 용역', fit_business: '다짐', issuer: '시험군', deadline_at: at(d(4)), attachment_urls: [url('/pre/b.txt')] }); // 규칙 '검토 필요' — 낱말만 겹침
  await pre('QC', { title: '시험시 체력단련장 관리자 교육 용역', fit_business: '다짐', issuer: '시험시', deadline_at: at(d(5)), attachment_urls: [url('/pre/c.txt')] }); // 규칙 '검토 필요'
  await pre('QD', { title: '시험구 셔틀버스 임차 용역', issuer: '시험구', deadline_at: at(d(6)) }); // 첨부 없음 — 제목으로만
  await pre('QF', { title: '시험시 통합보안관제 용역', fit_business: '하이링크', issuer: '시험시', deadline_at: at(d(7)) }); // 규칙 '먼 일' — AI 안 부름
});
after(async () => { srv?.proc.kill(); fake?.close(); fakeAi?.server.close(); await sql?.end(); });

test('① 정기 실행: 규격서 읽기 뒤 규칙이 할 수 있는 일·검토 필요로 본 것만 AI 로(먼 일은 안 부름) · 회사 기준·규격서 앞부분을 보냄 · 사용량 이름', async () => {
  await queue([
    say({ related: true, biz: '다짐', reason: '체육센터 헬스장 운영 — 시설 운영 관심 사업과 맞음' }),
    say({ related: false, biz: '다짐', reason: 'SNS 홍보물 제작 — 홍보 대행 업종' }),
    say({ related: true, biz: '없는 사업', reason: '체력단련장 관리자 교육 — 운영 인력 교육' }),
    say({ related: false, biz: null, reason: '버스 임차 — 차량 임차 업종' }),
  ]);
  const u0 = await used(); const n0 = (await aiReqs()).length;
  await tick();
  const qa = await rowOf('QA'), qb = await rowOf('QB'), qc = await rowOf('QC'), qd = await rowOf('QD'), qf = await rowOf('QF');
  assert.ok(qa.pre_spec?.head?.includes('체력단련실의 위탁 운영'), '규격서 앞부분 저장');
  assert.equal(qd.pre_spec?.error, '첨부 없음');
  assert.deepEqual([qa.pre_ai?.related, qa.pre_ai?.biz], [true, '다짐'], JSON.stringify(qa.pre_ai));
  assert.deepEqual([qb.pre_ai?.related, qb.pre_ai?.biz, qb.pre_ai?.reason], [false, null, 'SNS 홍보물 제작 — 홍보 대행 업종'], '관련 없음이면 사업 이름 버림');
  assert.deepEqual([qc.pre_ai?.related, qc.pre_ai?.biz], [true, null], '목록에 없는 사업 이름은 버림');
  assert.equal(qd.pre_ai?.related, false);
  assert.equal(qf.pre_ai, undefined, '규칙이 먼 일로 본 공고는 AI 를 부르지 않음');
  const reqs = (await aiReqs()).slice(n0);
  assert.equal(reqs.length, 4, '4건만 부름');
  const sys = JSON.stringify(reqs[0].body.system); const msg = JSON.stringify(reqs[0].body.messages);
  assert.ok(sys.includes("관심 사업 '다짐'") && sys.includes("관심 사업 '하이링크'"), '회사 기준 = 관심 사업 목록(DB)');
  assert.ok(msg.includes('규격서 앞부분') && msg.includes('체력단련실의 위탁 운영'), '규격서 앞부분을 줌');
  assert.ok(JSON.stringify(reqs[3].body.messages).includes('사업명·분류로만 판단'), '첨부 없는 공고는 제목으로');
  const u1 = await used();
  assert.equal(u1.n, u0.n + 4, '사용량 이름 sales_prespec_ai');
  assert.ok(u1.usd > u0.usd && qa.pre_ai.usd > 0, '건당 원가 기록');
  const [run] = await sql`select detail from job_runs where job = 'tick' and detail ? 'salesEligibility' order by id desc limit 1`;
  const pa = run.detail.salesEligibility.prespecAi;
  assert.deepEqual([pa.done, pa.related, pa.unrelated], [4, 2, 2], JSON.stringify(pa));
  const { aiPurposeLabel } = await import('../../src/components/aiPurpose.ts');
  assert.equal(aiPurposeLabel('sales_prespec_ai'), '사전규격 관련 판단(회사 한도 밖)');
});

test('② 카드: 규칙과 AI 가 갈리면 AI 쪽 + 근거 \'규칙은 ○○\' · 관련 없음은 먼 일로 접힘 · AI 판단 표시 · 원본 줄에 앞부분 안 실음', async () => {
  const r = await bids('tab=prespec');
  const by = Object.fromEntries(r.items.map((n) => [n.id, n]));
  const ja = by.QA.pre.judge;
  assert.equal(ja.can, 'yes'); assert.deepEqual(ja.ai, { related: true, reason: '체육센터 헬스장 운영 — 시설 운영 관심 사업과 맞음' });
  assert.equal(ja.rule, null, '규칙과 같으면 규칙 줄 없음'); assert.match(ja.basis, /^규격서 읽음\(과업지시서\.txt\) · AI: 체육센터 헬스장 운영/);
  const jb = by.QB.pre.judge;
  assert.equal(jb.can, 'far'); assert.equal(jb.canLabel, '관련 없음(AI 판단)'); assert.equal(jb.biz, null);
  assert.equal(jb.cardLine, '관련 없음(AI 판단) · SNS 홍보물 제작 — 홍보 대행 업종');
  assert.match(jb.basis, /규칙은 '(검토 필요|우리가 할 수 있는 일)'$/, jb.basis);
  assert.equal(by.QB.pre.rank, 0, '관련 없음 → 관련도 0(먼 일로 접음)'); assert.equal(by.QB.near, 0);
  const jc = by.QC.pre.judge;
  assert.equal(jc.can, 'yes', 'AI 관련 있음 → 검토 필요를 할 수 있는 일로'); assert.equal(jc.rule, '검토 필요'); assert.match(jc.basis, /AI: 체력단련장 관리자 교육 .* · 규칙은 '검토 필요'$/);
  assert.equal(by.QD.pre.judge.can, 'far'); assert.match(by.QD.pre.judge.basis, /^규격서 첨부 없음 — 제목·분류로 판단 · 규칙은 '검토 필요'$/);
  assert.equal(by.QF.pre.judge.can, 'far'); assert.equal(by.QF.pre.judge.ai, null, '먼 일은 규칙 그대로'); assert.equal(by.QF.pre.judge.canLabel, '먼 일(관련 낮음)');
  assert.equal(by.QA.raw.pre_spec.head, undefined, '화면으로 보내는 원본 줄에는 규격서 앞부분을 싣지 않음');
  // 진행 중 띠: 관련 있는 것 먼저, 관련 없음(AI)은 뒤
  const o = await bids('tab=open');
  const ids = o.prespecSoon.items.map((n) => n.id);
  assert.ok(ids.indexOf('QA') < ids.indexOf('QB') && ids.indexOf('QC') < ids.indexOf('QB'), ids.join(','));
});

test('③ 같은 공고는 다시 부르지 않음 · 규격서 앞부분이 없는 예전 줄은 한 번 다시 읽음(AI 는 안 부름 — 글이 같으면 지문 그대로)', async () => {
  await queue([]); const u0 = await used();
  await sql`update sales_src_rows set row = row #- '{pre_spec,head}' where src_id = 'QA'`;
  await tick();
  assert.ok((await rowOf('QA')).pre_spec?.head?.includes('체력단련실'), '앞부분을 다시 저장');
  assert.equal((await used()).n, u0.n, 'AI 다시 안 부름');
  // 회사 기준(관심 사업 낱말)이 바뀌면 지문이 바뀌어 다시 봄
  await sql`update sales_business_categories set keywords = keywords || array['시험233낱말'] where tenant = 'default' and key = 'dagym'`;
  await queue([say({ related: true, biz: '다짐', reason: '다시 봄' }), say({ related: false, biz: null, reason: '다시 봄' }), say({ related: true, biz: null, reason: '다시 봄' }), say({ related: false, biz: null, reason: '다시 봄' })]);
  await tick();
  assert.equal((await used()).n, u0.n + 4, '회사 기준이 바뀌면 다시 판단');
  assert.equal((await rowOf('QB')).pre_ai.reason, '다시 봄');
});

test('④ 아침 메일 줄에도 AI 판단 · 다른 회사에는 AI 판단·기본 회사 관심 사업이 안 보임', async () => {
  const html = (await ctx.owner.req('GET', '/api/sales/digest?preview=html')).body;
  const rows = [...html.matchAll(/data-digest-prespec-row="1">.*?<\/div>/g)].map((m) => m[0]);
  const rb = rows.find((x) => x.includes('시험군 생활체육 홍보 용역')); assert.ok(rb, rows.join('\n'));
  assert.match(rb, /관련 없음\(AI 판단\)/);
  // QA(의견 마감 3일 안)는 메일 '마감 임박' 구역에 있어 이 줄 목록에서 빠짐 — QC(규칙 '검토 필요' → AI 관련 있음)가 QB(관련 없음) 앞
  assert.ok(!rows.some((x) => x.includes('시험시 국민체육센터 헬스장 위탁운영 용역')), '메일 다른 구역에 있는 공고는 사전규격 줄에 다시 안 씀');
  const rc = rows.find((x) => x.includes('시험시 체력단련장 관리자 교육 용역')); assert.ok(rc, rows.join('\n'));
  assert.match(rc, /우리가 할 수 있는 일/);
  assert.ok(rows.indexOf(rc) < rows.indexOf(rb), '관련 있는 것 먼저');
  // 다른 회사 — 검색어로 같은 사전규격을 봐도 AI 판단·기본 회사 규격서 판정은 떼어짐
  await sql`delete from signup_attempts`;
  const c = new Client('ceo@prespec-233.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@prespec-233.test', password: 'signup-pass-1234', name: '새대표', mode: 'team', company: '시험상회', industry: '외식·카페', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  await c.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await c.ok('PUT', '/api/sales/options', { bids: true });
  await c.ok('PUT', '/api/sales/digest/prefs', { keywords: ['생활체육 홍보'] });
  const v = await c.ok('GET', '/api/sales/src?view=bids&tab=prespec');
  const qb = v.items.find((n) => n.id === 'QB'); assert.ok(qb, '다른 회사도 자기 검색어로 같은 사전규격을 봄');
  assert.equal(qb.pre.judge.ai, null); assert.notEqual(qb.pre.judge.canLabel, '관련 없음(AI 판단)'); assert.equal(qb.pre.rank, 1, '기본 회사 AI 판단으로 접지 않음');
  assert.equal(qb.raw.pre_ai, null); assert.equal(qb.raw.pre_spec.fit, null, '기본 회사 규칙으로 본 관심 사업은 뗌');
  assert.ok(!/AI 판단|홍보 대행 업종|다시 봄/.test(JSON.stringify(v)), '다른 회사에는 AI 판단이 새지 않음');
});
