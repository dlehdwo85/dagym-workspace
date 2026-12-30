// 대표 12/30('아침 입찰 메일에 같은 공고가 두 줄'): 원천이 같은 공고를 번호 두 개로 내면 화면은 카드 한 장인데 메일 '진행 중(D-3 안)' 구역은 두 줄이었다.
// 진행 중 구역도 화면 카드와 같은 기준(noticeGroups — 번호가 같거나, 같은 원천 + [정정]·(긴급)·재공고 표시와 기호를 뺀 제목 + 기관 + 마감일)으로 한 줄.
//   ① 번호가 다른 같은 공고 2줄(전에 받은 것, 마감 D-2) → 1줄 ② 제목에 (긴급)만 붙은 같은 공고 → 1줄
//   ③ 버려지는 쪽 줄에 진행 기록(입찰 업무·진행 상태)이 걸려 있으면 그 공고는 이 구역에서 빠짐 ④ 제목·기관이 같아도 마감일이 다르면 2줄 그대로
//   ⑤ 오늘 번호만 바꿔 다시 올라온 공고가 오늘 구역에 있으면 예전 게시는 진행 중 구역에 또 안 나옴
// 기존 메일 시험(sales-digest-mail.test.mjs)의 건수 기대값은 건드리지 않게 따로 둔 파일 — 정정·취소 구역, 메일 제목 건수 계산은 그대로.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const kst = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
const today = kst(new Date());
const plus = (n) => kst(new Date(Date.parse(`${today}T12:00:00+09:00`) + n * 864e5));
const at = (d, hm) => `${d}T${hm}:00+09:00`;
const ago = (h) => new Date(Date.now() - h * 36e5).toISOString();
const ID = (n) => `00000000-0000-4000-8000-0000001230${String(n).padStart(2, '0')}`;
let srv, sql, ctx;

// 기본값 = 전에 받은 관련 공고(사흘 전 처음 봄) — 지난 메일(어제 08:00) 전이라 오늘 새 공고가 아님
const ins = (n, row) => sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('global', 'procurement_notices', ${ID(n)}, ${sql.json({ id: ID(n),
  source_url: `https://notice.example.test/${row.source_external_id}`, notice_kind: 'new', current_status: '진행중', related: true, fit_business: '시험사업', posted_date: plus(-3),
  first_seen_at: ago(72), updated_at: ago(72), ...row })}, 'workin')`;
const T = {
  lease: '시험 체육센터 부대시설 임대 입찰 공고',
  gym: '[서울] 시험 단지 주민운동시설 위탁운영 사업자 선정',
  pool: '[경기] 시험 단지 수영장 위탁관리 업체 선정',
  sauna: '[경기] 시험 단지 사우나 위탁관리 업체 선정',
  golf: '[인천] 시험 단지 골프연습장 위탁운영 업체 선정',
  cafe: '[대전] 시험 단지 북카페 위탁운영 사업자 선정',
  bar: '[부산] 시험 단지 독서실 위탁운영 사업자 선정',
  pp: '[세종] 시험 단지 참고낱말 탁구장 위탁운영 사업자 선정',
};
const digest = async () => ctx.owner.ok('GET', '/api/sales/digest');
const soonOf = (d, title) => d.items.filter((i) => i.section === 'soon' && i.title.includes(title));

before(async () => {
  await resetDb(); srv = await startServer({ MAIL_DEV: '1', SALES_COLLECT_TEST_BASE: 'http://127.0.0.1:9' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  // 지난 메일 = 어제 08:00 → 그 전에 처음 본 공고는 '이미 받은 공고'
  await sql`insert into sales_digests (tenant, day, items, counts, mailed, notified, created_at) values ('default', ${plus(-1)}, '[]', '{}', 1, 1, ${new Date(at(plus(-1), '08:00'))})`;
  // ① 같은 공고가 번호 두 개(온비드 임대) — 제목·기관·마감 같음, 둘 다 전에 받음, 마감 D-2
  const lease = { source_type: 'onbid_lease', title: T.lease, issuer: '시험 시설공단', deadline_at: at(plus(2), '15:00') };
  await ins(1, { ...lease, source_external_id: 'OB1230-0001', updated_at: ago(80) });
  await ins(2, { ...lease, source_external_id: 'OB1230-0002' });
  // ② 제목에 (긴급)만 붙어 다시 올라온 같은 공고(번호 다름)
  const gym = { source_type: 'kapt_bid', issuer: '시험 단지 가', deadline_at: at(plus(1), '17:00') };
  await ins(3, { ...gym, source_external_id: 'K1230-A', title: T.gym, updated_at: ago(90) });
  await ins(4, { ...gym, source_external_id: 'K1230-B', title: `(긴급) ${T.gym}` });
  // ③ 버려지는 쪽(더 예전에 고쳐진 줄)에 입찰 업무가 걸림 / 진행 상태(검토중)가 걸림 → 묶음째 빠짐
  const pool = { source_type: 'kapt_bid', title: T.pool, issuer: '시험 단지 나', deadline_at: at(plus(2), '17:00') };
  await ins(5, { ...pool, source_external_id: 'K1230-C', updated_at: ago(90) });
  await ins(6, { ...pool, source_external_id: 'K1230-D' });
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '수영장 위탁관리 입찰 준비', assigneeId: ctx.ownerId, orgUnitId: ctx.siteA, approvalRequired: false });
  await sql`update tasks set sales_ref = ${sql.json({ kind: 'bid', id: ID(5) })} where id = ${t.id}`;
  const sauna = { source_type: 'kapt_bid', title: T.sauna, issuer: '시험 단지 나', deadline_at: at(plus(3), '17:00') };
  await ins(7, { ...sauna, source_external_id: 'K1230-E', updated_at: ago(90) });
  await ins(8, { ...sauna, source_external_id: 'K1230-F' });
  await sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('default', 'opportunity_work', 'w1230-7', ${sql.json({ id: 'w1230-7', notice_id: ID(7), status: '검토중' })}, 'workin')`;
  // ④ 제목·기관이 같아도 마감일이 다르면 다른 공고
  const golf = { source_type: 'kapt_bid', title: T.golf, issuer: '시험 단지 다' };
  await ins(9, { ...golf, source_external_id: 'K1230-G', deadline_at: at(plus(1), '17:00') });
  await ins(10, { ...golf, source_external_id: 'K1230-H', deadline_at: at(plus(3), '17:00') });
  // ⑤ 예전 게시(D-2) + 오늘 번호만 바꿔 다시 올라온 같은 공고(지난 메일 뒤 처음 봄)
  const cafe = { source_type: 'kapt_bid', title: T.cafe, issuer: '시험 단지 라', classification: '검토', deadline_at: at(plus(2), '17:00') };
  await ins(11, { ...cafe, source_external_id: 'K1230-I' });
  await ins(12, { ...cafe, source_external_id: 'K1230-J', posted_date: today, first_seen_at: ago(2), updated_at: ago(2) });
  // ⑥ 예전 번호는 오늘 취소됨 + 번호를 바꿔 다시 올라온 같은 공고(전에 받음, 마감 D-2)
  const bar = { source_type: 'kapt_bid', title: T.bar, issuer: '시험 단지 마', deadline_at: at(plus(2), '17:00') };
  await ins(13, { ...bar, source_external_id: 'K1230-K', current_status: '취소', updated_at: ago(2) });
  await ins(14, { ...bar, source_external_id: 'K1230-L' });
  // ⑦ 예전 게시는 관련 공고(D-2) + 오늘 번호를 바꿔 다시 올라온 줄은 아직 관련 사업 판정이 없고 관심 검색어만 맞음(→ 맨 아래 '참고')
  await ctx.owner.ok('PUT', '/api/sales/digest/prefs', { keywords: ['참고낱말'] });
  const pp = { source_type: 'kapt_bid', title: T.pp, issuer: '시험 단지 바', deadline_at: at(plus(2), '17:00') };
  await ins(15, { ...pp, source_external_id: 'K1230-M' });
  await ins(16, { ...pp, source_external_id: 'K1230-N', related: undefined, fit_business: undefined, posted_date: today, first_seen_at: ago(2), updated_at: ago(2) });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('① 번호가 다른 같은 공고 2줄(전에 받은 것, 마감 D-2) → 진행 중(D-3 안) 구역 1줄 — 가장 최근에 고쳐진 줄', async () => {
  const d = await digest();
  assert.ok(d.preview, '오늘 메일을 아직 안 보냄 = 지금 기준 미리보기');
  const rows = soonOf(d, T.lease);
  assert.deepEqual(rows.map((i) => [i.id, i.noticeNo]), [[ID(2), 'OB1230-0002']], JSON.stringify(d.items.map((i) => [i.section, i.title])));
  assert.equal(d.items.filter((i) => i.title.includes(T.lease)).length, 1, '다른 구역에도 다시 안 나옴');
  const html = (await ctx.owner.req('GET', '/api/sales/digest?preview=html')).body;
  assert.equal(html.split(T.lease).length - 1, 1, '메일 본문에도 한 줄');
});

test('② 제목에 (긴급)만 붙은 같은 공고 → 1줄', async () => {
  const d = await digest();
  const rows = soonOf(d, '시험 단지 주민운동시설 위탁운영 사업자 선정');
  assert.deepEqual(rows.map((i) => i.id), [ID(4)], JSON.stringify(rows.map((i) => [i.id, i.title])));
  assert.ok(d.counts.merged >= 2, `합친 줄 수(①·②) — 메일 바닥줄 '같은 공고 n줄은 최신 차수 하나로': ${d.counts.merged}`);
});

test('③ 버려지는 쪽 줄에 진행 기록(입찰 업무·진행 상태)이 걸려 있으면 그 공고는 진행 중(D-3 안) 구역에서 빠짐', async () => {
  const d = await digest();
  assert.deepEqual(soonOf(d, T.pool).map((i) => i.id), [], '입찰 업무가 걸린 줄(예전 번호)과 같은 공고 — 남는 줄(새 번호)도 안 나옴');
  assert.deepEqual(soonOf(d, T.sauna).map((i) => i.id), [], '진행 상태(검토중)가 걸린 줄과 같은 공고');
  assert.equal(d.items.filter((i) => i.title.includes(T.pool) || i.title.includes(T.sauna)).length, 0);
});

test('④ 제목·기관이 같아도 마감일이 다르면 2줄 그대로', async () => {
  const d = await digest();
  assert.deepEqual(soonOf(d, T.golf).map((i) => i.id).sort(), [ID(9), ID(10)]);
});

test('⑤ 오늘 번호만 바꿔 다시 올라온 공고가 오늘 구역에 있으면 예전 게시는 진행 중(D-3 안)에 또 안 나옴 · 진행 중 구역 건수', async () => {
  const d = await digest();
  const rows = d.items.filter((i) => i.title.includes(T.cafe));
  assert.equal(rows.length, 1, JSON.stringify(rows.map((i) => [i.section, i.id])));
  assert.equal(rows[0].id, ID(12)); assert.ok(['now', 'review'].includes(rows[0].section), rows[0].section);
  // 진행 중 구역 = ① 1 + ② 1 + ④ 2 + ⑥ 1 + ⑦ 1 (③·⑤는 없음) — 구역 머리·메일 제목의 '마감 임박 n'이 줄 수와 같음
  assert.equal(d.counts.soon, 6, JSON.stringify(d.items.filter((i) => i.section === 'soon').map((i) => i.title)));
  assert.deepEqual([d.counts.total, d.counts.new, d.counts.amend, d.counts.cancel], [2, 1, 0, 1], '오늘 입찰 건수 계산은 그대로(오늘 새 공고 1건 + ⑥의 취소 1건)');
});

test('⑥ 예전 번호가 오늘 취소되고 번호를 바꿔 다시 올라온 공고(마감 D-2): 취소 1줄 + 진행 중(D-3 안) 1줄 — 취소 줄 때문에 살아 있는 공고가 빠지지 않음', async () => {
  const d = await digest();
  const rows = d.items.filter((i) => i.title.includes(T.bar));
  assert.deepEqual(rows.map((i) => [i.id, i.section === 'soon']).sort(), [[ID(13), false], [ID(14), true]], JSON.stringify(rows.map((i) => [i.section, i.id, i.kind])));
  assert.equal(rows.find((i) => i.id === ID(13)).kind, 'cancel');
});

test("⑦ 오늘 다시 올라온 줄이 '참고(검색어만 일치)'로 나가는 경우에는 예전 게시(관련 공고·마감 D-2)가 진행 중(D-3 안) 구역에 그대로 남음", async () => {
  const d = await digest();
  assert.deepEqual(soonOf(d, T.pp).map((i) => i.id), [ID(15)], JSON.stringify(d.items.filter((i) => i.title.includes(T.pp)).map((i) => [i.section, i.id])));
  assert.ok(d.items.filter((i) => i.title.includes(T.pp) && i.id === ID(16)).every((i) => i.section === 'ref'), '오늘 줄은 참고 구역(또는 건수만)');
});
