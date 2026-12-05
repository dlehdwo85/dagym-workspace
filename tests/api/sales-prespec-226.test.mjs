// #226(로컬 12/05): 입찰 사전규격이 기본 화면(진행 중)에 안 보임 — 진행 중·오늘 탭 위 '사전규격 — 곧 입찰' 띠(prespecSoon, 의견 마감 임박순),
// 목록 예산 = 수집기 칸(배정예산 budget_amount·추정가격 estimated_amount), 지역 = 원천 지역이 비면 수요기관·발주처·제목에서 찾은 시·도,
// 사전규격 공고문에서 참가자격 절을 못 찾으면 오류 대신 '사전규격 — 참가자격은 본공고 때 확인'. 다른 회사에는 띠·공고가 보이지 않음.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb, seoulToday, addDays } from '../helpers.mjs';

let srv, ctx, sql;
const today = seoulToday();
const d = (n) => addDays(today, n);
const at = (day, hm = '09:00') => `${day}T${hm}:00+09:00`;
const put = (row) => sql`insert into sales_src_rows (scope, tbl, src_id, row) values ('global', 'procurement_notices', ${row.id}, ${sql.json({ related: true, fit_business: '다짐', notice_kind: 'new', current_status: '진행중', ...row })})`;
const pre = (id, o) => put({ id, source_type: 'g2b_prespec', source_external_id: `R26BD${id}`, notice_type: '사전규격', posted_date: d(-2), first_seen_at: at(d(-2)), ...o });
const bids = (q) => ctx.owner.ok('GET', `/api/sales/src?view=bids&${q}`);
const ids = (list) => list.map((n) => n.id);
const PRE_LINE = '사전규격 — 참가자격은 본공고 때 확인';
const missed = (tries) => ({ error: '참가자격 절 없음', tries, readAt: new Date().toISOString(), file: { name: '규격서.hwp' } });

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  // 의견 마감이 늦은 것을 먼저 넣음(정렬 확인) · 원천 지역 칸 없음 · 배정예산만
  await pre('P2', { title: '2027년 시험 공공체육시설 관리용역', issuer: '인천광역시 남동구', demand_agency: '인천광역시 남동구', deadline_at: at(d(2), '23:59'), budget_amount: '120000000', eligibility: missed(3) });
  await pre('P1', { title: '시험연구단지 체력단련실 위탁운영 용역', issuer: '시험연구회', demand_agency: '세종특별자치시 시험연구원', deadline_at: at(d(1), '23:59'), budget_amount: '350000000', eligibility: missed(1) });
  await pre('P3', { title: '시험시 헬스장 위탁운영 사전규격(의견 마감 지남)', issuer: '시험시', deadline_at: at(d(-1), '18:00') });
  await pre('P4', { title: '시험군 체육센터 위탁운영 용역', issuer: '시험군', deadline_at: at(d(3), '18:00'), eligibility: { text: '1. 입찰참가자격\n가. 체육시설업 신고를 마친 업체', readAt: new Date().toISOString() } });
  // 본 공고(진행 중): 원천 지역 없음 · 배정예산 + 추정가격 / 원천 지역 있음
  await put({ id: 'B1', source_type: 'g2b_bid', source_external_id: 'R26BK0001-000', title: '시험구 국민체육센터 헬스장 위탁운영', issuer: '부산광역시 시험구청', posted_date: d(-1), first_seen_at: at(d(-1)), deadline_at: at(d(5), '10:00'), budget_amount: '99000000', estimated_amount: '90000000' });
  await put({ id: 'B2', source_type: 'g2b_bid', source_external_id: 'R26BK0002-000', title: '시험시 체육관 헬스장 위탁운영', issuer: '시험시', region: '경기', posted_date: d(-1), first_seen_at: at(d(-1)), deadline_at: at(d(6), '10:00'), amount: '50000000' });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('진행 중 탭: 위 띠에 의견 마감이 남은 사전규격(임박순) — 배정예산·지역·자격 안내 · #228 목록에도 사전규격 카드', async () => {
  const r = await bids('tab=open');
  // #228(로컬 12/05): 진행 중 목록 = 입찰 + 사전규격(의견 마감을 마감일처럼, 임박순) · 의견 마감이 지난 P3(본공고 없음)는 '본공고 대기'로 맨 뒤
  assert.deepEqual(ids(r.items), ['P1', 'P2', 'P4', 'B1', 'B2', 'P3']);
  assert.deepEqual(r.openSplit, { bids: 2, prespec: 4, wait: 1, low: 0 }, "개수 '입찰 2 + 사전규격 4'");
  const p3 = r.items.find((n) => n.id === 'P3'); assert.equal(p3.pre.wait, true); assert.equal(p3.pre.main, null);
  assert.equal(r.items.find((n) => n.id === 'P1').pre.wait, false);
  assert.equal(r.items.find((n) => n.id === 'B1').pre, null, '입찰 카드는 pre 없음');
  assert.equal(r.prespecCount, 3, '[사전규격] 칩 숫자(의견 마감 지난 P3 빼고)');
  assert.equal(r.prespecSoon.n, 3);
  assert.deepEqual(ids(r.prespecSoon.items), ['P1', 'P2', 'P4'], '의견 마감 임박순');
  const [p1, p2, p4] = r.prespecSoon.items;
  assert.equal(String(p1.amount), '350000000', '목록 예산 = 배정예산');
  assert.equal(p1.region, '세종', '수요기관에서 시·도');
  assert.equal(p2.region, '인천');
  assert.equal(p1.elig.line, PRE_LINE); assert.equal(p1.elig.error, null); assert.equal(p1.elig.prespec, true);
  assert.equal(p2.elig.line, PRE_LINE, '3번 실패해도 사전규격은 실패 표시 대신 안내'); assert.equal(p2.elig.failed, false);
  assert.ok(p4.elig.text && p4.elig.line !== PRE_LINE, '참가자격 절을 찾은 사전규격은 그대로');
  const b1 = r.items.find((n) => n.id === 'B1'); const b2 = r.items.find((n) => n.id === 'B2');
  assert.equal(String(b1.amount), '99000000', '본 공고도 배정예산(추정가격보다 먼저)');
  assert.equal(String(b1.estimated), '90000000', '추정가격 칸은 그대로');
  assert.equal(b1.region, '부산', '발주처에서 시·도');
  assert.equal(b2.region, '경기', '원천 지역 칸은 그대로'); assert.equal(String(b2.amount), '50000000');
});

test('오늘 탭에도 띠 · [사전규격]·전체 탭은 띠 없음 · 지역·검색·사업 조건을 띠에도', async () => {
  assert.deepEqual(ids((await bids('tab=today')).prespecSoon.items), ['P1', 'P2', 'P4']);
  const ps = await bids('tab=prespec'); assert.equal(ps.prespecSoon, undefined); assert.deepEqual(ids(ps.items), ['P1', 'P2', 'P4']);
  assert.equal(ps.items[0].region, '세종', '[사전규격] 탭 목록에도 지역');
  assert.equal((await bids('tab=all')).prespecSoon, undefined);
  assert.deepEqual(ids((await bids('tab=open&region=' + encodeURIComponent('인천'))).prespecSoon.items), ['P2'], '지역 칩');
  const qs = await bids('tab=open&q=' + encodeURIComponent('체력단련실'));
  assert.deepEqual(ids(qs.prespecSoon.items), ['P1'], '검색어');
  assert.ok(!qs.outside.some((o) => o.id === 'P1'), "띠에 보인 사전규격은 '이 목록 밖'에 다시 안 나옴");
  assert.equal((await bids('tab=open&biz=none')).prespecSoon, undefined, '미분류만 보면 띠 없음');
  // 메일 줄 [상세]는 ?id= → 전체 탭에서 그 공고 한 건(사전규격 포함)
  const one = await bids('tab=all&q=P1'); assert.ok(ids(one.items).includes('P1'));
  // 의견 마감이 모두 지나면 띠 없음
  await sql`update sales_src_rows set row = jsonb_set(row, '{deadline_at}', ${sql.json(at(d(-1)))}) where src_id in ('P1', 'P2', 'P4')`;
  const r = await bids('tab=open'); assert.equal(r.prespecSoon, undefined); assert.equal(r.prespecCount, 0);
  await sql`update sales_src_rows set row = jsonb_set(row, '{deadline_at}', ${sql.json(at(d(1), '23:59'))}) where src_id in ('P1', 'P2', 'P4')`;
});

test('다른 회사에는 띠도 사전규격도 보이지 않음(검색어 없는 회사)', async () => {
  await sql`delete from signup_attempts`;
  const c = new Client('ceo@prespec-226.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@prespec-226.test', password: 'signup-pass-1234', name: '새대표', mode: 'team', company: '시험상회', industry: '외식·카페', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  await c.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  assert.equal((await c.req('GET', '/api/sales/src?view=bids&tab=open')).status, 404, '입찰·공고를 안 켠 회사는 404(그대로)');
  await c.ok('PUT', '/api/sales/options', { bids: true });
  for (const tab of ['open', 'today', 'prespec']) {
    const o = await c.ok('GET', `/api/sales/src?view=bids&tab=${tab}`);
    assert.equal(o.prespecSoon, undefined, tab); assert.equal(o.prespecCount, 0, tab);
    assert.ok(!/체력단련실|시험연구회|R26BDP1/.test(JSON.stringify(o)), `${tab}: 다짐 공고가 새지 않음`);
  }
});
