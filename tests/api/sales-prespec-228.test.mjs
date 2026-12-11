// #228(로컬 12/05 — 대표 "2건 수집돼 있는데 사전규격이 '진행 중'에서 그 내용들이 보일 수 있어야 한다"):
// ① 진행 중 목록 안에 사전규격 카드(의견 마감을 마감일처럼 함께 임박순) · 개수 '입찰 n + 사전규격 n'
// ② 관심 사업에 맞는 것 먼저 — 공사·청소·경비·병원 같은 먼 일은 뒤로(화면은 접음) · 띠는 관련 높은 순, 모두 펼칠 수 있게(최대 50건)
// ③ 의견 마감이 지나도 본공고가 수집될 때까지 '본공고 대기' · 본공고가 수집되면(사전규격번호 ↔ 입찰공고번호, 없으면 같은 사업) 본공고 카드로 이어짐
// ④ 아침 메일 '사전규격 — 의견 받는 중' 줄(상세가 열리는 주소) · 다른 회사에는 아무것도 보이지 않음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb, seoulToday, addDays } from '../helpers.mjs';

let srv, ctx, sql;
const today = seoulToday();
const d = (n) => addDays(today, n);
const at = (day, hm = '09:00') => `${day}T${hm}:00+09:00`;
const put = (row) => sql`insert into sales_src_rows (scope, tbl, src_id, row) values ('global', 'procurement_notices', ${row.id}, ${sql.json({ related: true, fit_business: '다짐', notice_kind: 'new', current_status: '진행중', ...row })})`;
const pre = (id, o) => put({ id, source_type: 'g2b_prespec', source_external_id: `R26BD${id}`, notice_type: '사전규격', posted_date: d(-12), first_seen_at: at(d(-12)), ...o });
const bid = (id, no, o) => put({ id, source_type: 'g2b_bid', source_external_id: no, posted_date: d(-1), first_seen_at: at(d(-1)), ...o });
const bids = (q) => ctx.owner.ok('GET', `/api/sales/src?view=bids&${q}`);
const ids = (list) => list.map((n) => n.id);

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  // 사전규격번호로 이어짐: 본공고(prespec_no) — 의견 마감 지남
  await pre('PA', { title: '시험시 국민체육센터 헬스장 위탁운영 용역', issuer: '시험시', deadline_at: at(d(-3), '18:00') });
  await bid('BA', 'R26BK0101-000', { title: '2027년 시험시 체육센터 운영 위탁', issuer: '시험시', prespec_no: 'R26BDPA', deadline_at: at(d(8), '10:00') });
  // 사전규격 쪽 입찰공고번호 목록으로 이어짐 — 의견 마감 아직 남음
  await pre('PB', { title: '시험군 생활체육관 위탁운영', issuer: '시험군', bid_notice_nos: 'R26BK0202', deadline_at: at(d(2), '18:00') });
  await bid('BB', 'R26BK0202-000', { title: '시험군 생활체육관 위탁 운영 용역', issuer: '시험군', deadline_at: at(d(9), '10:00') });
  // 번호 없이 같은 사업(같은 제목·같은 기관, 사전규격 뒤 120일 안)
  await pre('PC', { title: '시험구 스포츠센터 헬스장 위탁운영', issuer: '시험구', deadline_at: at(d(-5), '18:00') });
  await bid('BC', 'R26BK0303-000', { title: '시험구 스포츠센터 헬스장 위탁운영', issuer: '시험구', deadline_at: at(d(7), '10:00') });
  // 본공고 대기(의견 마감 10일 지남, 본공고 없음) · 70일 지난 것은 진행 중에서 빠짐
  await pre('PW', { title: '시험읍 커뮤니티센터 피트니스 위탁운영', issuer: '시험읍', deadline_at: at(d(-10), '18:00') });
  await pre('PX', { title: '시험리 체육시설 위탁운영 용역', issuer: '시험리', posted_date: d(-80), first_seen_at: at(d(-80)), deadline_at: at(d(-70), '18:00') });
  // 의견 받는 중: 관련 높음(체육시설 + 위탁) · 보통 · 먼 일(병원 보안관제)
  await pre('PH', { title: '시험동 체육센터 위탁운영 용역', issuer: '시험동', deadline_at: at(d(4), '18:00'), budget_amount: '420000000' });
  await pre('PM', { title: '시험시 주민편의시설 통합 정보 시스템 구축', issuer: '시험시청', deadline_at: at(d(1), '18:00') });
  await pre('PL', { title: '시험병원 보안관제 용역', issuer: '시험의료원', deadline_at: at(d(1), '12:00') });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('① 진행 중 = 입찰 + 사전규격(의견 마감 임박순) · ③ 본공고가 있으면 본공고 카드로 이어짐 · 본공고 대기 · 먼 일은 맨 뒤', async () => {
  const r = await bids('tab=open');
  const got = ids(r.items);
  // 본공고가 수집된 사전규격(PA·PB·PC)은 진행 중에서 빠지고, 본공고 카드에 '사전규격에서 이어짐'
  for (const p of ['PA', 'PB', 'PC', 'PX']) assert.ok(!got.includes(p), `${p} 진행 중에서 빠짐: ${got}`);
  // 대표 12/12: 본 목록은 관심 사업 맞음·그 밖을 나누지 않고 마감 임박순 한 줄(PM d+1 → PH d+4 → BC → BA → BB) → 본공고 대기 → 먼 일
  assert.deepEqual(got, ['PM', 'PH', 'BC', 'BA', 'BB', 'PW', 'PL'], '마감 임박순 한 줄(사전규격은 의견 마감) → 본공고 대기 → 먼 일');
  assert.deepEqual(r.items.map((n) => n.near), [1, 2, 2, 2, 2, 2, 0], '입찰 카드에도 관련도(카드 표시로 남음)');
  const main = r.items.filter((n) => n.near !== 0 && !n.pre?.wait).map((n) => String(n.deadline));
  assert.deepEqual(main, [...main].sort(), `본 목록 마감 뒤집힘 0곳: ${main}`);
  assert.deepEqual(r.openSplit, { bids: 3, prespec: 4, wait: 1, low: 1 });
  const by = Object.fromEntries(r.items.map((n) => [n.id, n]));
  assert.equal(by.BA.fromPre?.noticeNo, 'R26BDPA', '사전규격번호(prespec_no)로 이어짐');
  assert.equal(by.BB.fromPre?.noticeNo, 'R26BDPB', '사전규격의 입찰공고번호 목록으로 이어짐');
  assert.equal(by.BC.fromPre?.noticeNo, 'R26BDPC', '번호가 없으면 같은 사업(제목·기관)');
  assert.equal(by.PW.pre.wait, true); assert.equal(by.PW.pre.main, null);
  assert.equal(by.PH.pre.rank, 2); assert.equal(by.PM.pre.rank, 1); assert.equal(by.PL.pre.rank, 0, '병원 보안관제 = 먼 일');
  assert.equal(String(by.PH.amount), '420000000', '배정예산');
});

test('② 띠 = 관련 높은 순(같으면 의견 마감 임박순) · 본공고가 올라온 사전규격은 띠에서 뺌 · [사전규격] 탭은 그대로(본공고 표시)', async () => {
  const r = await bids('tab=open');
  assert.deepEqual(ids(r.prespecSoon.items), ['PH', 'PM', 'PL'], '관련 높음 → 보통 → 먼 일 · PB(본공고 있음)는 띠에 없음');
  assert.equal(r.prespecSoon.items[2].pre.rank, 0);
  const ps = await bids('tab=prespec');
  assert.deepEqual(ids(ps.items).sort(), ['PB', 'PH', 'PL', 'PM'], '[사전규격] 탭 = 의견 마감 전 전부');
  assert.equal(ps.items.find((n) => n.id === 'PB').pre.main?.id, 'BB', '본공고 올라옴 표시');
  const all = await bids('tab=all&q=PA');
  assert.equal(all.items.find((n) => n.id === 'PA')?.pre?.main?.noticeNo, 'R26BK0101-000', '[전체]에서 사전규격 카드 → 본공고 번호');
});

test('본공고 대기 사전규격을 [미참여]로 넘기면 진행 중에서 빠짐', async () => {
  await ctx.owner.ok('POST', '/api/sales/work', { kind: 'bid', id: 'PW', status: '미참여', reason: '시험' });
  const r = await bids('tab=open');
  assert.ok(!ids(r.items).includes('PW'), ids(r.items).join(','));
  assert.equal(r.openSplit.wait, 0);
  await ctx.owner.ok('POST', '/api/sales/work/bid-skip', { id: 'PW', undo: true });
  assert.ok(ids((await bids('tab=open')).items).includes('PW'), '되돌리면 다시 본공고 대기');
});

test('④ 아침 메일: 사전규격 — 의견 받는 중(관련 높은 순, 줄마다 상세 주소) · 위 마감 임박 칸에 이미 나온 것은 다시 안 씀', async () => {
  // 의견 마감이 먼 사전규격 2건(관련 높음 · 먼 일) — 의견 마감 1~2일 남은 PB·PM·PL 은 메일의 마감 임박 칸에 이미 나옴
  await pre('PF', { title: '시험면 수영장 위탁운영 용역', issuer: '시험면', deadline_at: at(d(12), '18:00') });
  await pre('PG', { title: '시험병원 시설 보안관제 용역 2차', issuer: '시험의료원', deadline_at: at(d(11), '18:00') });
  const html = (await ctx.owner.req('GET', '/api/sales/digest?preview=html')).body;
  assert.match(html, /data-digest-section="prespec"/);
  assert.match(html, /사전규격 — 의견 받는 중/);
  const rows = [...html.matchAll(/data-digest-prespec-row="1"><a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1].replace(/&amp;/g, '&'), m[2]]);
  assert.deepEqual(rows.map((x) => x[1]), ['시험동 체육센터 위탁운영 용역', '시험면 수영장 위탁운영 용역', '시험병원 시설 보안관제 용역 2차'], '관련 높은 것 먼저(같으면 의견 마감 임박순) → 먼 일');
  assert.match(rows[0][0], /\/s\/sales\/hub\?tab=bids&bt=all&id=PH$/, '상세가 열리는 주소');
  assert.equal(html.split('시험군 생활체육관 위탁운영').length - 1, 1, '마감 임박 칸에 나온 사전규격은 한 번만');
  assert.match(html, /관련 낮음/);
  assert.match(html, /배정예산 4\.2억/);
  assert.match(html, /bt=prespec/, '[사전규격] 탭 모두 보기');
  const text = (await ctx.owner.req('GET', '/api/sales/digest?preview=text')).body;
  assert.match(text, /■ 사전규격 — 의견 받는 중/); assert.match(text, /보기: .*bt=all&id=PH/);
});

test('#228 보완: 먼 일은 수집기 즉시 검토보다 먼저(입찰 카드도 접음) · 원헬스·학술 연구 · 청소년·○○공사 기관 이름은 먼 일 아님 · 회사가 고른 즉시 검토는 그대로', async () => {
  await bid('BF', 'R26BK0404-000', { title: '시험동 국민체육센터 청소 위탁관리', issuer: '시험동', classification: '즉시 검토', deadline_at: at(d(3), '10:00') });
  await bid('BS', 'R26BK0505-000', { title: '시험시립병원 통합보안관제시스템 운영 및 유지보수', issuer: '시험시', deadline_at: at(d(2), '10:00') });
  await bid('BY', 'R26BK0606-000', { title: '시험청소년수련관 관리 위탁', issuer: '시험구', deadline_at: at(d(2), '11:00') });
  await bid('BL', 'R26BK0707-000', { title: '한국토지주택공사 시험단지 커뮤니티시설 위탁관리', issuer: '한국토지주택공사', deadline_at: at(d(5), '10:00') });
  await pre('PO', { title: '[학술] 시험 인수공통감염병 대응 원헬스 네트워크 고도화 연구', issuer: '시험연구원', deadline_at: at(d(2), '18:00') });
  const r = await bids('tab=open');
  const by = Object.fromEntries(r.items.map((n) => [n.id, n]));
  assert.equal(by.BF.near, 0, "수집기 '즉시 검토'여도 청소 위탁은 먼 일");
  assert.equal(by.BS.near, 0, '병원 보안관제 입찰 = 먼 일');
  assert.equal(by.PO.pre.rank, 0, "'원헬스'는 헬스가 아님 · 학술 연구 = 먼 일");
  assert.notEqual(by.BY.near, 0, '청소년수련관은 청소가 아님');
  assert.equal(by.BL.near, 2, '한국토지주택공사(기관 이름)는 공사가 아님 · 커뮤니티 위탁 = 맞음');
  const got = ids(r.items); const pos = (id) => got.indexOf(id);
  for (const far of ['BF', 'BS', 'PO', 'PL', 'PG']) for (const near of ['PH', 'BL', 'BC', 'PM', 'BY', 'PW']) assert.ok(pos(far) > pos(near), `${far}(먼 일)는 ${near} 뒤: ${got}`);
  // 대표 12/12: 맞는 것·보통을 나누지 않고 마감 임박순 한 줄(관심 사업은 카드 표시만)
  const mainDl = r.items.filter((n) => n.near !== 0 && !n.pre?.wait).map((n) => String(n.deadline));
  assert.deepEqual(mainDl, [...mainDl].sort(), `본 목록 마감 뒤집힘 0곳: ${got}`);
  assert.ok(pos('BY') < pos('BL'), `보통(BY, D-2)이 맞음(BL, D-5)보다 먼저 — 마감 임박순: ${got}`);
  assert.equal(r.openSplit.low, 5, '먼 일 = 입찰 2 + 사전규격 3(접음)');
  // 띠: 먼 일(PO·PL·PG)은 맞음·보통 뒤
  const band = ids(r.prespecSoon.items);
  assert.ok(band.indexOf('PO') > band.indexOf('PM'), band.join(','));
  // 회사가 직접 '즉시 검토'로 고른 공고는 먼 일 낱말이 있어도 맞음
  await sql`insert into sales_work_records (tenant, src_tbl, src_id, ref_id, data) values ('default', 'procurement_notices__progress', 'BF', 'BF', ${sql.json({ id: 'BF', classification: '즉시 검토' })})`;
  const r2 = await bids('tab=open');
  assert.equal(r2.items.find((n) => n.id === 'BF').near, 2, '회사가 고른 분류는 그대로');
  await sql`delete from sales_work_records where tenant = 'default' and src_tbl = 'procurement_notices__progress' and src_id = 'BF'`;
});

test('다른 회사에는 사전규격 카드·띠·메일 줄이 보이지 않음', async () => {
  await sql`delete from signup_attempts`;
  const c = new Client('ceo@prespec-228.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@prespec-228.test', password: 'signup-pass-1234', name: '새대표', mode: 'team', company: '시험상회', industry: '외식·카페', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  await c.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await c.ok('PUT', '/api/sales/options', { bids: true });
  const o = await c.ok('GET', '/api/sales/src?view=bids&tab=open');
  assert.equal(o.prespecSoon, undefined); assert.ok(!o.items.some((n) => n.pre), '사전규격 카드 없음');
  assert.ok(!/시험동 체육센터|R26BDP/.test(JSON.stringify(o)), '다짐 공고가 새지 않음');
  const html = (await c.req('GET', '/api/sales/digest?preview=html')).body ?? '';
  assert.ok(!/시험동 체육센터/.test(html), '메일 미리보기에도 없음');
});

test('#228 분류 보완(데스크톱 12/05): 하이링크 출입통제·키오스크·로비폰 공사는 협력 표시를 단 채 보이는 쪽 · 대기배출 자가측정·추모공원 위탁관리는 먼 일', async () => {
  const hl = (id, no, title, o = {}) => bid(id, no, { title, issuer: '시험시', fit_business: '하이링크', bid_category: '공사', deadline_at: at(d(4), '10:00'), ...o });
  await hl('HX', 'R26BK0801-000', '시험전시장 동관 출입통제장비 구매설치 공사');
  await hl('HK', 'R26BK0802-000', '[경기] 시험아파트 키오스크 추가 설치 공사업체 선정');
  await hl('HP', 'R26BK0803-000', '[경기] 시험마을 공용 로비폰 교체공사 업체 선정');
  await hl('HG', 'R26BK0804-000', '시험아파트 경비실 인터폰 교체 공사');
  await hl('HW', 'R26BK0805-000', '시험아파트 외벽 청소 공사');
  await bid('HC', 'R26BK0806-000', { title: '2027년 시험추모공원 대기배출시설 자가측정 위탁관리 용역', issuer: '시험시', classification: '즉시 검토', deadline_at: at(d(2), '10:00') });
  const r = await bids('tab=open');
  const by = Object.fromEntries(r.items.map((n) => [n.id, n]));
  for (const id of ['HX', 'HK', 'HP', 'HG']) {
    assert.notEqual(by[id].near, 0, `${id} 하이링크 공사 = 보이는 쪽 — ${by[id].title}`);
    assert.equal(by[id].partner, '면허 업체 협력 필요', `${id} 협력 표시는 그대로`);
  }
  assert.equal(by.HW.near, 0, '하이링크 공사여도 청소는 먼 일');
  assert.equal(by.HC.near, 0, "'위탁관리'·수집기 즉시 검토여도 대기배출 자가측정은 먼 일");
  const got = ids(r.items); const pos = (id) => got.indexOf(id);
  for (const id of ['HX', 'HK', 'HP', 'HG']) assert.ok(pos(id) < pos('HC') && pos(id) < pos('HW'), `${id} 는 먼 일 앞: ${got}`);
  await sql`delete from sales_src_rows where src_id in ('HX', 'HK', 'HP', 'HG', 'HW', 'HC')`;
});
