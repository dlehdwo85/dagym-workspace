// B3(MKT_START_BIDPRICE_DESIGN 2-3·2-4, 대표 D-57 추천 방식): 비슷한 과거 공고 상자·카드 한 줄 — 적격심사·최저가만 금액 범위, 협상은 분포만, 근거 10건 미만은 '자료 부족'.
// 낙찰 결과 표(sales_bid_results)는 시험 자료로 채움 — 구조 시험(실제 공공데이터 값은 운영에서만 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';
import { awardKind, fmtCount, fmtRate, industryOf, priceRef, quantile } from '../../src/lib/sales/bidPriceCalc.ts';

let srv, ctx, sql;
const day = (i) => new Date(Date.now() - (10 + i) * 864e5).toISOString();
before(async () => {
  await resetDb(); srv = await startServer({ SALES_COLLECTORS_TICK: 'off' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  const rows = [];
  for (let i = 0; i < 12; i++) { const est = 90_000_000 + i * 2_000_000; const ratio = 0.86 + i * 0.002; // 1순위 투찰금액 ÷ 추정가격 0.860~0.882
    rows.push({ source: 'g2b', bid_no: `R26BK00B3${String(i).padStart(3, '0')}`, bid_ord: '000', cat: '용역', title: `시험 시설 관리 용역 ${i}`, agency: '시험시청', demand_agency: i < 4 ? '시험 체육회' : '다른 기관', opened_at: day(i),
      award_method: '적격심사', region: '서울', bidders: 5 + i, estimated_amount: String(est), winner_amount: String(Math.round(est * ratio)), winner_rate: String(87.5 + i * 0.15), assessed_rate: String(99.5 + i * 0.05), lower_rate: '87.75', detail_state: 'done' }); }
  for (let i = 0; i < 3; i++) rows.push({ source: 'g2b', bid_no: `R26BK00B3N${i}`, bid_ord: '000', cat: '용역', title: `시험 협상 용역 ${i}`, agency: '시험시청', demand_agency: '시험 체육회', opened_at: day(i), award_method: '협상에의한계약', region: '서울', bidders: 4, estimated_amount: '100000000', winner_amount: '95000000', winner_rate: '95', detail_state: 'wait' });
  rows.push({ source: 'g2b', bid_no: 'R26BK00B3ONE', bid_ord: '000', cat: '용역', title: '참가 1곳', opened_at: day(1), award_method: '적격심사', region: '서울', bidders: 1, estimated_amount: '100000000', winner_amount: '50000000', winner_rate: '50', detail_state: 'one' });
  rows.push({ source: 'g2b', bid_no: 'R26BK00B3OLD', bid_ord: '000', cat: '용역', title: '4년 전', opened_at: new Date(Date.now() - 4 * 365 * 864e5).toISOString(), award_method: '적격심사', region: '서울', bidders: 9, estimated_amount: '100000000', winner_amount: '50000000', winner_rate: '50', detail_state: 'wait' });
  const KEYS = Object.keys(rows[0]); const full = rows.map((r) => Object.fromEntries(KEYS.map((k) => [k, r[k] ?? null])));
  const got = await sql`insert into sales_bid_results ${sql(full)} returning id, bid_no`;
  // 분류가 섞인 예전 상세(투찰 줄 6 > 참가 2) — 계산에서 뺌
  const [mx] = await sql`insert into sales_bid_results ${sql({ source: 'g2b', bid_no: 'R26BK00B3MIX', bid_ord: '000', cat: '용역', title: '섞인 상세', opened_at: day(2), award_method: '적격심사', region: '서울', bidders: 2, estimated_amount: '100000000', winner_amount: '10000000', winner_rate: '10', detail_state: 'done' })} returning id`;
  await sql`insert into sales_bid_result_bids ${sql([1, 2, 3, 4, 5, 6].map((n) => ({ result_id: mx.id, n, rank: n, amount: '1', rate: '1' })))}`;
  assert.equal(got.length, 17);
  const notice = (id, row) => sql`insert into sales_src_rows (scope, tbl, src_id, row) values ('global', 'procurement_notices', ${id}, ${sql.json(row)})`;
  await notice('b3-qual', { source_type: 'g2b_bid', bid_category: '용역', title: '시험 체육시설 관리 용역', award_method: '적격심사', estimated_amount: '100,000,000', region: '서울', demand_agency: '시험 체육회' });
  await notice('b3-nego', { source_type: 'g2b_bid', bid_category: '용역', title: '시험 협상 공고', award_method: '협상에 의한 계약', estimated_amount: '100000000', region: '서울' });
  await notice('b3-noamt', { source_type: 'g2b_bid', bid_category: '용역', title: '추정가격 없는 공고', award_method: '적격심사', region: '서울' });
  await notice('b3-kapt', { source_type: 'kapt_bid', title: 'K-apt 공고', award_method: '적격심사', estimated_amount: '100000000' });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('계산: 낙찰 방식 갈래 · 분위 · 10건 미만 자료 부족', () => {
  assert.deepEqual(['적격심사', '최저가낙찰제', '제한적최저가', '협상에 의한 계약', '2단계 경쟁', '수의계약', ''].map(awardKind), ['qual', 'lowest', 'lowest', 'nego', 'nego', 'other', null]);
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  const row = (i) => ({ cat: '용역', award_method: '최저가', bidders: 3, estimated_amount: 1_000_000, winner_amount: 800_000 + i * 1000, winner_rate: 80 + i });
  const t = { cat: '용역', method: '최저가낙찰제', amount: 1_000_000, region: null, agency: null };
  const short = priceRef(t, Array.from({ length: 9 }, (_, i) => row(i)));
  assert.equal(short.enough, false); assert.equal(short.range, null); assert.equal(short.line, null); assert.match(short.rangeWhy, /자료 부족 \(9건\)/);
  const ok = priceRef(t, Array.from({ length: 10 }, (_, i) => row(i)));
  assert.equal(ok.enough, true); assert.deepEqual([ok.rate.q25, ok.rate.q75], [82.25, 86.75]);
  assert.deepEqual(ok.range, { lo: 802_000, hi: 805_000, basis: '추정가격' }, '최저가 = 비율 25~50%');
  assert.equal(priceRef({ ...t, method: '협상에의한계약' }, Array.from({ length: 10 }, (_, i) => ({ ...row(i), award_method: '협상' }))).range, null, '협상은 범위 없음');
});

test('상세 상자: 적격심사 — 같은 수요기관 4건뿐이라 같은 지역 12건 · 가운데 50% 범위 · 참가 1곳·3년 넘은 줄·섞인 상세 뺌', async () => {
  const { ref, note } = await ctx.owner.ok('GET', '/api/sales/bid-price?id=b3-qual');
  assert.match(note, /낙찰을 보장하지 않습니다/);
  assert.deepEqual([ref.n, ref.enough, ref.kind, ref.step], [12, true, 'qual', 'region']);
  assert.equal(ref.bidders.avg, 10.5); assert.deepEqual([ref.rate.min, ref.rate.max], [87.5, 89.15]);
  assert.ok(ref.range && ref.range.lo >= 86_000_000 && ref.range.hi <= 88_200_000 && ref.range.lo < ref.range.hi, JSON.stringify(ref.range));
  assert.ok(Math.abs(ref.assessed.q25 - 99.638) < 0.0015 && Math.abs(ref.assessed.q75 - 99.913) < 0.0015, JSON.stringify(ref.assessed)); assert.equal(ref.lowerRate, 87.75);
  assert.deepEqual([ref.industry, ref.industryUsed], ['시설관리·체육', true], '공고 이름 업종(체육시설 관리) = 근거 이름 업종(시설 관리)');
  assert.ok(ref.period && ref.period.from < ref.period.to, '쌓인 자료 기간');
  assert.equal(ref.samples.length, 5); assert.match(ref.samples[0].url, /bidPbancNo=R26BK00B3000&bidPbancOrd=000/);
  assert.match(ref.line, /^비슷한 공고 평균 참가 11곳 · 낙찰률 [\d.]+~[\d.]+%$/);
});

test('협상은 분포만(자료 부족 3건) · 추정가격 없으면 범위 없이 까닭 · K-apt 는 상자 없음', async () => {
  const nego = (await ctx.owner.ok('GET', '/api/sales/bid-price?id=b3-nego')).ref;
  assert.deepEqual([nego.n, nego.enough, nego.kind, nego.range], [3, false, 'nego', null]);
  const noamt = (await ctx.owner.ok('GET', '/api/sales/bid-price?id=b3-noamt')).ref;
  assert.deepEqual([noamt.enough, noamt.range], [true, null]); assert.match(noamt.rangeWhy, /추정가격이 없어/);
  assert.equal((await ctx.owner.ok('GET', '/api/sales/bid-price?id=b3-kapt')).ref, null);
  assert.equal((await ctx.owner.req('GET', '/api/sales/bid-price?id=nope')).status, 404);
});

test('카드 한 줄: 근거 10건 넘는 공고만 · 입찰 기능을 끈 회사는 403', async () => {
  const { lines } = await ctx.owner.ok('GET', '/api/sales/bid-price?ids=b3-qual,b3-nego,b3-noamt,b3-kapt');
  assert.deepEqual(Object.keys(lines).sort(), ['b3-noamt', 'b3-qual']);
  // 데스크톱 12/09 (f): 카드 한 줄과 상세 상자는 같은 계산 — 카드에 줄이 있으면 상자도 '충분', 줄 글자도 같음
  for (const id of ['b3-qual', 'b3-nego', 'b3-noamt']) { const { ref } = await ctx.owner.ok('GET', `/api/sales/bid-price?id=${id}`); assert.equal(lines[id] ?? null, ref.enough ? ref.line : null, id); }
  const [t] = await sql`select tenant from users where email = 'ceo@dagym.test'`;
  await sql`update tenants set sales_bids = false where id = ${t.tenant}`;
  try { assert.equal((await ctx.owner.req('GET', '/api/sales/bid-price?ids=b3-qual')).status, 403); } finally { await sql`update tenants set sales_bids = null where id = ${t.tenant}`; }
});

test('데스크톱 12/09: 소수 3자리·쉼표 · 업종 단계 · 쌓인 자료 기간 · 낙찰 방식 빈 결과 수', () => {
  assert.deepEqual([fmtRate(88), fmtRate(87.9954), fmtRate(87.8), fmtRate(88.1204)], ['88', '87.995', '87.8', '88.12']);
  assert.deepEqual([fmtCount(1247.8), fmtCount(5)], ['1,248', '5']);
  assert.deepEqual(industryOf('○○아파트 청소 용역'), ['청소']); assert.deepEqual(industryOf('전기·기계 안전관리 위탁'), ['전기', '기계']); assert.deepEqual(industryOf('물품 구매'), []);
  assert.deepEqual(industryOf('충청소방학교(전기, 기계) 안전관리 위탁 용역'), ['전기', '소방']); assert.deepEqual(industryOf('충청북도 ○○청사 청소 용역'), ['청소']); // #276 기관 이름 '충청소방'
  const r = (i, title, extra = {}) => ({ cat: '용역', title, award_method: '적격심사', bidders: 1200 + i, estimated_amount: 1e8, winner_amount: 8.8e7, winner_rate: 87.9 + i * 0.011, opened_at: `2026-12-0${8 + (i % 2)}T01:00:00Z`, ...extra });
  const t = { cat: '용역', method: '적격심사', amount: 1e8, region: null, agency: null, title: '○○아파트 청소 용역' };
  const mixed = [...Array.from({ length: 10 }, (_, i) => r(i, `시청 청소 용역 ${i}`)), ...Array.from({ length: 10 }, (_, i) => r(i, `전기·기계 안전관리 위탁 ${i}`))];
  const a = priceRef(t, mixed);
  assert.deepEqual([a.n, a.industryUsed, a.industry], [10, true, '청소']); assert.ok(a.samples.every((x) => /청소/.test(x.title)), '근거에 전기·기계가 섞이지 않음');
  assert.match(a.line, /^비슷한 공고 평균 참가 1,205곳 · 낙찰률 87\.9\d\d?~87\.9\d\d?%$/, a.line);
  assert.deepEqual(a.period, { from: '2026-12-08', to: '2026-12-09', n: 20 });
  const b = priceRef(t, [...mixed.slice(0, 5), ...mixed.slice(10)]);
  assert.deepEqual([b.n, b.industryUsed, b.industry, b.industryN], [15, false, '청소', 5], '같은 업종 5건뿐 → 업종 구분 없이(화면에 밝힘)');
  const c = priceRef({ ...t, method: '수의계약' }, mixed.map((x) => ({ ...x, award_method: null })));
  assert.deepEqual([c.n, c.kind, c.noMethod, c.methodText], [0, 'other', 20, '수의계약']); assert.match(c.rangeWhy, /낙찰 방식이 비어 있는 20건은 비교에서 뺐습니다/);
});
