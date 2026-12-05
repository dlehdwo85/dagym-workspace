// #237(데스크톱 12/05 — #233 운영 확인 '사전규격 64건 중 AI 판단 4건 · 규격서를 읽은 것이 5건에서 하룻밤 지나도 그대로 · 할 수 있는 일 7건이 규격서 읽기 전'):
// 원인: 진행 중 목록은 의견 마감이 지난 사전규격도 '본공고 대기'(60일 안)로 보여 주는데, 규격서 읽기(정기 실행·수집 직후)와 AI 판단은 의견 마감이 오늘 이후인 것만 봤음
// ① 정기 실행이 본공고 대기 사전규격도 규격서를 읽음 — 열린 공고 뒤에(마감 임박 공고 차례를 뺏지 않음) · 60일 지난 것은 안 읽음 · 앞부분을 저장하기 전에 읽은 예전 줄도 다시
// ② AI 는 규격서를 읽기 전이면 사업명·분류로 먼저 판단 → 규격서를 읽으면 한 번 더(공고당 최대 두 번) · 못 읽어도(첨부 없음) 글이 같아 다시 안 부름 · 다 읽고 다 본 뒤에는 0번
// ③ 카드: 본공고 대기 사전규격에 규격서 읽음·AI 판단이 붙음
// ④ 같은 공고를 15분마다 다시 읽던 것(자료실 사본 5개 이상 — 본 문서 id 를 4개만 저장) 막음
// (구조 시험 — 가짜 AI 답·가짜 첨부 서버. 실제 운영 공고 수·AI 판단 품질은 운영 정기 실행 기록으로 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { BASE, FAKE, bootstrap, resetDb, startServer, testDb, seoulToday, addDays } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

const PORT = 3397;
const today = seoulToday();
const d = (n) => addDays(today, n);
const at = (day, hm = '18:00') => `${day}T${hm}:00+09:00`;
const SPEC_W1 = `과업지시서\n1. 사업명: 시험시 국민체육센터 헬스장 위탁운영 용역\n2. 과업 내용: 국민체육센터 체력단련실의 위탁 운영\n3. 계약기간: 24개월`;
const SPEC_WH = `과업지시서\n1. 사업명: 시험시 체력단련장 관리자 교육 용역\n2. 과업 내용: 관리자 대상 안전 교육 과정 운영`;
const SPEC_W2 = `과업지시서\n1. 사업명: 시험구 셔틀버스 임차 용역\n2. 과업 내용: 45인승 버스 2대 임차·운전원 포함`;
const DOC = `입찰공고\n1. 입찰에 부치는 사항\n가. 사업명: 주민공동시설 위탁운영\n4. 입찰방법\n가. 적격심사 제한경쟁입찰\n5. 참가자격\n가. 사업자선정지침 제26조제1항 각호에 해당하지 않는 사업자\n나. 공고일 현재 주민운동시설 위탁운영 등록업체로서 자본금 5억 이상인 업체\n6. 제출서류\n가. 입찰참가신청서\n나. 사업자등록증`;
const files = { '/w1.txt': SPEC_W1, '/wh.txt': SPEC_WH, '/w2.txt': SPEC_W2, '/w3.txt': SPEC_W1 };
let srv, ctx, sql, fake, fakeAi; const hits = new Map();
const put = (row) => sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('global', 'procurement_notices', ${row.id}, ${sql.json({ related: true, notice_kind: 'new', current_status: '진행중', posted_date: d(-20), first_seen_at: at(d(-20), '09:00'), ...row })}, 'test')`;
const pre = (id, o) => put({ id, source_type: 'g2b_prespec', source_external_id: `R26BD237${id}`, notice_type: '사전규격', ...o });
const url = (p) => `http://127.0.0.1:${PORT}${p}`;
const rowOf = async (id) => (await sql`select row from sales_src_rows where tbl = 'procurement_notices' and src_id = ${id}`)[0]?.row;
const tick = async () => {
  const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(r.status, 200);
  const [run] = await sql`select detail from job_runs where job = 'tick' and detail ? 'salesEligibility' order by id desc limit 1`;
  return run.detail.salesEligibility;
};
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn', usage: { input_tokens: 1500, output_tokens: 80 } });
const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const aiReqs = async () => (await (await fetch(`${FAKE}/__state`)).json()).anthropic.filter((x) => JSON.stringify(x.body.system ?? '').includes('사전규격'));
const msgOf = (req) => JSON.stringify(req.body.messages);
const used = async () => (await sql`select count(*)::int n from ai_usage where purpose = 'sales_prespec_ai'`)[0].n;

before(async () => {
  fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); for await (const _ of req) { /* 본문 버림 */ }
    const p = decodeURIComponent(u.pathname); hits.set(p, (hits.get(p) ?? 0) + 1);
    const f = files[p];
    if (f) { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('과업지시서.txt')}` }); return res.end(Buffer.from(f)); }
    res.writeHead(404); res.end('nope');
  }).listen(PORT);
  await resetDb(); fakeAi = await startFakeGoogle();
  srv = await startServer({ SALES_ELIGIBILITY: 'on', SALES_ELIGIBILITY_MAX: '2', SALES_PRESPEC_AI: 'on' });
  sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  // 열린 공고(의견·입찰 마감 전) 둘 — 먼저 읽음
  await pre('O1', { title: '시험군 생활체육 홍보 용역', fit_business: '다짐', issuer: '시험군', deadline_at: at(d(2)) }); // 첨부 없음
  await put({ id: 'B1', source_type: 'g2b_bid', source_external_id: 'R26BK2370001-000', title: '시험시 체육센터 위탁운영 입찰공고', fit_business: '다짐', issuer: '시험시', deadline_at: at(d(3)) }); // 첨부 없음
  // 본공고 대기(의견 마감 지남 · 60일 안) — 예전에는 영영 '규격서 읽기 전'
  await pre('W1', { title: '시험시 국민체육센터 헬스장 위탁운영 용역', fit_business: '다짐', issuer: '시험시', deadline_at: at(d(-1)), attachment_urls: [url('/w1.txt')] });
  await pre('WH', { title: '시험시 체력단련장 관리자 교육 용역', fit_business: '다짐', issuer: '시험시', deadline_at: at(d(-3)), attachment_urls: [url('/wh.txt')],
    pre_spec: { at: at(d(-4)), sig: '', files: [], fit: null, words: [], direct: false, quals: [], qualText: null, qualFrom: null, budget: null, period: null, error: null } }); // 앞부분(head) 저장 전에 읽은 예전 줄
  await pre('W2', { title: '시험구 셔틀버스 임차 용역', issuer: '시험구', deadline_at: at(d(-10)), attachment_urls: [url('/w2.txt')] });
  await pre('W3', { title: '시험시 체육관 위탁운영 용역', fit_business: '다짐', issuer: '시험시', deadline_at: at(d(-61)), attachment_urls: [url('/w3.txt')] }); // 60일 지남 — 안 읽음
});
after(async () => { srv?.proc.kill(); fake?.close(); fakeAi?.server.close(); await sql?.end(); });

test('① 첫 정기 실행: 열린 공고를 먼저 읽고(한 번에 2건) 본공고 대기는 다음 차례 · ② 규격서를 읽기 전 사전규격은 사업명·분류로 AI 판단', async () => {
  await queue([
    say({ related: true, biz: '다짐', reason: '체육 행사 홍보 — 제목으로 판단' }),
    say({ related: true, biz: '다짐', reason: '헬스장 위탁운영 — 제목으로 판단' }),
    say({ related: true, biz: '다짐', reason: '관리자 교육 — 제목으로 판단' }),
    say({ related: false, biz: null, reason: '버스 임차 — 차량 임차 업종' }),
  ]);
  const n0 = (await aiReqs()).length; const u0 = await used();
  const e = await tick();
  assert.equal(e.done, 2, JSON.stringify(e)); assert.equal(e.open, 2, '열린 공고 수에는 본공고 대기를 세지 않음');
  assert.ok(e.tried.some((x) => x.startsWith('R26BD237O1')) && e.tried.some((x) => x.startsWith('R26BK2370001')), `열린 공고 먼저 — ${e.tried.join(' ; ')}`);
  assert.equal(e.due, 5, '열린 2 + 본공고 대기 3(60일 지난 W3 빼고)');
  assert.deepEqual(e.waiting, ['R26BD237W1', 'R26BD237WH', 'R26BD237W2'], '본공고 대기는 최근 것부터 다음 차례');
  assert.equal((await rowOf('W1')).pre_spec, undefined, '이번 차례에는 아직 안 읽음');
  assert.equal((await rowOf('O1')).pre_spec?.error, '첨부 없음');
  const reqs = (await aiReqs()).slice(n0);
  assert.equal(reqs.length, 4, `O1·W1·WH·W2 — W3 은 60일 지나 안 부름 (${reqs.length})`);
  assert.ok(msgOf(reqs[0]).includes('시험군 생활체육 홍보 용역'), '의견 받는 중인 것 먼저');
  for (const r of reqs) assert.ok(msgOf(r).includes('규격서 본문 없음 — 사업명·분류로만 판단'), msgOf(r).slice(0, 200));
  assert.equal((await rowOf('W2')).pre_ai.related, false, '제목만으로 버스 임차를 걸러 냄');
  assert.equal((await rowOf('W1')).pre_ai.related, true);
  assert.equal((await rowOf('W3')).pre_ai, undefined);
  assert.equal(await used(), u0 + 4, '사용량 sales_prespec_ai');
  assert.equal(e.prespecAi.done, 4, JSON.stringify(e.prespecAi));
});

test('① 다음 정기 실행: 본공고 대기 규격서 읽음(앞부분 저장 전 예전 줄 포함) → ② 읽은 것만 AI 한 번 더(규격서 앞부분으로) · 첨부 없는 O1 은 다시 안 부름', async () => {
  await queue([
    say({ related: true, biz: '다짐', reason: '체육센터 헬스장 운영 — 규격서로 확인' }),
    say({ related: false, biz: null, reason: '관리자 교육 대행 — 교육 업종' }),
  ]);
  const n0 = (await aiReqs()).length;
  const e = await tick();
  assert.deepEqual(e.tried.map((x) => x.split(' ')[0]), ['R26BD237W1', 'R26BD237WH'], e.tried.join(' ; '));
  const w1 = await rowOf('W1'), wh = await rowOf('WH');
  assert.ok(w1.pre_spec?.head?.includes('체력단련실의 위탁 운영'), JSON.stringify(w1.pre_spec));
  assert.ok(wh.pre_spec?.head?.includes('안전 교육'), '앞부분 저장 전에 읽은 예전 줄도 다시 읽음');
  const reqs = (await aiReqs()).slice(n0);
  assert.equal(reqs.length, 2, '규격서를 새로 읽은 W1·WH 만 다시');
  assert.ok(msgOf(reqs[0]).includes('규격서 앞부분') && msgOf(reqs[0]).includes('체력단련실의 위탁 운영'), msgOf(reqs[0]).slice(0, 300));
  assert.deepEqual([w1.pre_ai.related, w1.pre_ai.reason], [true, '체육센터 헬스장 운영 — 규격서로 확인']);
  assert.equal(wh.pre_ai.related, false, '규격서를 보고 판단이 바뀜');
});

test('① 세 번째: 남은 W2 읽고 AI 한 번 더 → 네 번째: 읽을 것·판단할 것 0(같은 공고를 다시 부르지 않음) · W3(60일 지남)은 끝까지 안 읽음', async () => {
  await queue([say({ related: false, biz: null, reason: '버스 임차 — 차량 임차 업종' })]);
  const n0 = (await aiReqs()).length;
  let e = await tick();
  assert.deepEqual(e.tried.map((x) => x.split(' ')[0]), ['R26BD237W2']);
  assert.equal((await aiReqs()).length - n0, 1);
  await queue([]);
  const u0 = await used(); const h0 = [...hits.values()].reduce((a, b) => a + b, 0);
  e = await tick();
  assert.deepEqual([e.due, e.done, e.prespecAi.due, e.prespecAi.done], [0, 0, 0, 0], JSON.stringify(e));
  assert.equal(await used(), u0, 'AI 안 부름');
  assert.equal([...hits.values()].reduce((a, b) => a + b, 0), h0, '첨부를 다시 받지 않음');
  assert.equal(hits.get('/w3.txt') ?? 0, 0, '60일 지난 사전규격은 안 읽음');
  assert.equal((await rowOf('W3')).pre_spec, undefined);
});

test('③ 진행 중 카드: 본공고 대기 사전규격에 규격서 읽음 · AI 판단', async () => {
  const r = await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=open');
  const by = Object.fromEntries(r.items.map((n) => [n.id, n]));
  assert.ok(by.W1, `본공고 대기 카드 — ${Object.keys(by).join(',')}`);
  assert.equal(by.W1.pre.wait, true);
  const j = by.W1.pre.judge;
  assert.equal(j.read, true); assert.match(j.basis, /^규격서 읽음\(과업지시서\.txt\) · AI: 체육센터 헬스장 운영/, j.basis);
  assert.equal(by.W2.pre.judge.canLabel, '관련 없음(AI 판단)');
  assert.equal(by.W3, undefined, '60일 지난 사전규격은 진행 중에 없음(읽지 않는 범위와 같음)');
});

test('④ 자료실 사본이 5개 이상인 공고도 한 번 읽으면 다음 정기 실행에서 다시 안 읽음(본 문서 id 를 다 저장)', async () => {
  await put({ id: 'N5', source_type: 'g2b_bid', source_external_id: 'R26BK2370005-000', title: '시험시 주민공동시설 위탁운영 입찰공고', fit_business: '다짐', issuer: '시험시', deadline_at: at(d(6)) });
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push((await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, ext_ref, meta, text_content)
    values ('default', 'sales', '영업/공고/시험', ${`첨부 ${i}`}, ${i === 5 ? '입찰공고문.hwp' : `과업지시서 ${i}.hwp`}, 'application/x-hwp', 1234, ${ctx.ownerId}, 'ready', 'sales_auto', '{}', ${`salesfile:test237-${i}`}, ${sql.json({ kind: 'bid', id: 'N5' })}, ${i === 5 ? DOC : '과업 내용 안내'}) returning id`)[0].id); // 읽기는 최근 5개 중 공고문 먼저 — 저장은 6개 모두
  await queue([]);
  let e = await tick();
  assert.ok(e.tried.some((x) => x.startsWith('R26BK2370005') && x.includes('절 찾음')), e.tried.join(' ; '));
  const el = (await rowOf('N5')).eligibility;
  assert.deepEqual([...el.ldocs].sort(), ids.map(String).sort(), '본 문서 id 6개 모두 저장');
  e = await tick();
  assert.ok(!e.tried.some((x) => x.startsWith('R26BK2370005')), `다시 안 읽음 — ${e.tried.join(' ; ')}`);
  assert.equal(e.due, 0, JSON.stringify(e));
  // 새 문서가 생기면 그때는 다시 읽음(#938 그대로)
  await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, ext_ref, meta, text_content)
    values ('default', 'sales', '영업/공고/시험', '정정 공고문', '정정 입찰공고문.hwp', 'application/x-hwp', 1234, ${ctx.ownerId}, 'ready', 'sales_auto', '{}', 'salesfile:test237-new', ${sql.json({ kind: 'bid', id: 'N5' })}, ${DOC})`;
  e = await tick();
  assert.ok(e.tried.some((x) => x.startsWith('R26BK2370005')), `새 문서 → 다시 읽음 — ${e.tried.join(' ; ')}`);
});

test('⑤ 운영 첫 실행 \'빈 답\' 3건: 빠른 모델은 생각이 기본으로 켜져 있어 답 길이를 넉넉히(2000) · 빈 답이면 멈춘 까닭을 남김 · 같은 차례에 다시 부르지 않음', async () => {
  await pre('W4', { title: '시험읍 체육관 셔틀버스 임차 용역', issuer: '시험읍', deadline_at: at(d(-2)) }); // 첨부 없음 → 제목으로
  await queue([{ content: [], stop_reason: 'max_tokens', usage: { input_tokens: 1500, output_tokens: 2000 } }]);
  const n0 = (await aiReqs()).length;
  await tick();
  const reqs = (await aiReqs()).slice(n0);
  assert.equal(reqs.length, 1, '새 줄 W4 만');
  assert.ok(reqs[0].body.max_tokens >= 2000, `답 길이 ${reqs[0].body.max_tokens}`);
  const w4 = await rowOf('W4');
  assert.match(String(w4.pre_ai?.error), /빈 답 · max_tokens/, JSON.stringify(w4.pre_ai));
  assert.equal(w4.pre_ai.tries, 1);
  await queue([]); const u0 = await used();
  await tick();
  assert.equal(await used(), u0, '실패는 20시간 뒤 다시(정기 실행마다 부르지 않음)');
});
