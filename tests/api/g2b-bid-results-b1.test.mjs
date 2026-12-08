// B1 2부(MKT_START_BIDPRICE_DESIGN 2절): 낙찰 결과 표(322) — 하루치 개찰결과 목록을 한 줄씩 담고, 참가 2곳 이상만 개찰 완료·예비가격 상세를 받아
// 기초금액·예정가격·사정률·1순위 투찰률을 채움. dryRun 기본(저장 안 함) · 업체 이름·대표자·사업자번호는 담지 않음 · 이미 받은 상세는 다시 안 받음 — 구조 시험(실제 값은 운영 키로만 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const PORT = 3307;
const dataGo = (items, total = items.length) => JSON.stringify({ response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE' }, body: { items, numOfRows: 999, pageNo: 1, totalCount: total } } });
const ONE = { bidNtceNo: 'R26BK0098100', bidNtceOrd: '000', bidNtceNm: '시험 수의 공사', opengDt: '2026-12-05 10:00:00', prtcptCnum: '1', ntceInsttNm: '시험시청' };
const OPEN = { bidNtceNo: 'R26BK0098101', bidNtceOrd: '000', bidNtceNm: '시험 체육관 보수 공사', opengDt: '2026-12-05 11:00:00', prtcptCnum: '37', presmptPrce: '123,456,000', ntceInsttNm: '시험구청', dminsttNm: '시험 체육회' };
const SV = { bidNtceNo: 'R26BK0098102', bidNtceOrd: '001', bidNtceNm: '시험 위탁 용역', opengDt: '2026-12-05 14:00', prtcptCnum: '5' };
const COMPT = [{ bidNtceNo: OPEN.bidNtceNo, opengRank: '2', prcbdrNm: '다른건설', prcbdrCeoNm: '김시험', prcbdrBizno: '2345678901', bidprcAmt: '118200000', bidprcrt: '87.9', drwtNo1: '03', drwtNo2: '11' },
  { bidNtceNo: OPEN.bidNtceNo, opengRank: '1', prcbdrNm: '시험건설(주)', prcbdrCeoNm: '홍길동', prcbdrBizno: '1234567890', bidprcAmt: '118000000', bidprcrt: '87.745', drwtNo1: '07', drwtNo2: '14', rmrk: '적격' },
  { bidNtceNo: OPEN.bidNtceNo, opengRank: '', prcbdrNm: '무효건설', bidprcAmt: '90000000', rmrk: '낙찰하한율미만' }];
const PREPAR = [{ bidNtceNo: OPEN.bidNtceNo, bssamt: '125000000', plnprc: '123456000', compnoRsrvtnPrceSno: '2', bsisPlnprc: '124100000.5', drwtNum: '3' },
  { bidNtceNo: OPEN.bidNtceNo, bssamt: '125000000', plnprc: '123456000', compnoRsrvtnPrceSno: '1', bsisPlnprc: '123900000', drwtNum: '0' }];
let srv, ctx, sql, fake; const calls = [];
before(async () => {
  fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); for await (const _ of req) { /* 본문 없음 */ }
    const op = u.pathname.split('/').pop(); calls.push([op, u.searchParams.get('inqryDiv'), u.searchParams.get('bidNtceNo')]);
    res.setHeader('content-type', 'application/json');
    if (op === 'getOpengResultListInfoCnstwkPPSSrch') return res.end(dataGo([ONE, OPEN, { ...OPEN, prtcptCnum: '3' }]));
    if (op === 'getOpengResultListInfoServcPPSSrch') return res.end(dataGo([SV]));
    if (op === 'getOpengResultListInfoOpengCompt') return res.end(dataGo(u.searchParams.get('bidNtceNo') === OPEN.bidNtceNo ? COMPT : []));
    if (op === 'getOpengResultListInfoCnstwkPreparPcDetail') return res.end(dataGo(u.searchParams.get('bidNtceNo') === OPEN.bidNtceNo ? PREPAR : []));
    return res.end(dataGo([]));
  }).listen(PORT);
  await resetDb(); srv = await startServer({ SALES_COLLECT_TEST_BASE: `http://localhost:${PORT}`, DATA_GO_KR_SERVICE_KEY: 'test-key-b1r' }); sql = testDb(); ctx = await bootstrap();
  // 이미 받아 둔 입찰공고(영업 DB) — 낙찰 방법·지역을 여기서 채움
  await sql`insert into sales_src_rows (scope, tbl, src_id, row) values ('global', 'procurement_notices', 'b1r-1', ${sql.json({ source_type: 'g2b_bid', source_external_id: `${OPEN.bidNtceNo}-000`, award_method: '적격심사', region: '서울특별시' })})`;
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

test('dryRun 기본: 목록만 받아 갈래별·참가 2곳 이상 수를 셈 · 저장 안 함 · 상세 안 받음', async () => {
  const r = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awards: { day: '20261205' } })).bidResults;
  assert.equal(r.dryRun, true); assert.deepEqual([r.rows, r.multi, r.bidders10], [3, 2, 1], '같은 번호 두 줄은 하나로(참가 많은 줄)');
  assert.deepEqual(r.byCat['공사'], { total: 3, rows: 3, multi: 2 }); assert.deepEqual(r.byCat['용역'], { total: 1, rows: 1, multi: 1 });
  assert.ok(!calls.some((c) => c[0] === 'getOpengResultListInfoOpengCompt'), '상세 안 받음');
  assert.ok(calls.filter((c) => /PPSSrch$/.test(c[0])).every((c) => c[1] === '1'));
  assert.equal((await sql`select count(*)::int as n from sales_bid_results`)[0].n, 0);
});

test('저장: 3줄 · 참가 1곳은 one · 상세 받은 공고는 기초금액·예정가격·사정률·1순위 투찰률 · 업체 이름·대표자·사업자번호 없음 · 낙찰 방법은 영업 DB 에서', async () => {
  calls.length = 0;
  const r = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awards: { day: '20261205', dryRun: false } })).bidResults;
  assert.equal(r.saved, 3); assert.deepEqual(r.detail, { asked: 2, done: 1, empty: 1, failed: 0, left: 0, waiting: 0 });
  assert.ok(calls.filter((c) => /PreparPcDetail$/.test(c[0])).every((c) => c[1] === '2'), '예비가격은 inqryDiv=2');
  assert.deepEqual(calls.filter((c) => /PreparPcDetail$/.test(c[0])).map((c) => c[0]).sort(), ['getOpengResultListInfoCnstwkPreparPcDetail', 'getOpengResultListInfoServcPreparPcDetail'], '공고 갈래의 예비가격만');
  const rows = await sql`select * from sales_bid_results order by bid_no`;
  assert.deepEqual(rows.map((x) => [x.bid_no, x.bid_ord, x.cat, x.detail_state, x.bidders]), [[ONE.bidNtceNo, '000', '공사', 'one', 1], [OPEN.bidNtceNo, '000', '공사', 'done', 37], [SV.bidNtceNo, '001', '용역', 'empty', 5]]);
  const o = rows[1];
  assert.deepEqual([o.title, o.agency, o.demand_agency, o.award_method, o.region], ['시험 체육관 보수 공사', '시험구청', '시험 체육회', '적격심사', '서울특별시']);
  assert.equal(new Date(o.opened_at).toISOString(), '2026-12-05T02:00:00.000Z', '개찰 일시는 한국 시간');
  assert.deepEqual([o.estimated_amount, o.base_amount, o.planned_price, o.assessed_rate, o.winner_amount, o.winner_rate].map(Number), [123456000, 125000000, 123456000, 98.7648, 118000000, 87.745]);
  const bids = await sql`select n, rank, amount, rate, draw_no1, draw_no2, note from sales_bid_result_bids where result_id = ${o.id} order by n`;
  assert.deepEqual(bids.map((b) => [b.n, b.rank, Number(b.amount), b.rate == null ? null : Number(b.rate), b.draw_no1, b.draw_no2, b.note]),
    [[1, 2, 118200000, 87.9, '03', '11', null], [2, 1, 118000000, 87.745, '07', '14', '적격'], [3, null, 90000000, null, null, null, '낙찰하한율미만']]);
  const prices = await sql`select seq, amount, drawn from sales_bid_result_prices where result_id = ${o.id} order by seq`;
  assert.deepEqual(prices.map((p) => [p.seq, p.amount, p.drawn]), [[1, '123900000', 0], [2, '124100000.5', 3]], '금액 소수점 그대로(numeric)');
  const cols = (await sql`select table_name, column_name from information_schema.columns where table_name like 'sales_bid_result%'`).map((c) => c.column_name);
  assert.ok(!cols.some((c) => /name|nm$|biz|ceo|tel/i.test(c) && c !== 'demand_agency'), cols.join(','));
  const txt = JSON.stringify(await sql`select * from sales_bid_result_bids`) + JSON.stringify(rows);
  for (const bad of ['홍길동', '김시험', '1234567890', '시험건설', '다른건설', '무효건설', 'test-key-b1r']) assert.ok(!txt.includes(bad), bad);
});

test('다시 담기: 상세 받은 공고는 다시 안 받음(done 유지) · 비어 있던 공고만 다시 · 담긴 양 조회 · 운영자 아니면 404', async () => {
  calls.length = 0;
  const r = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awards: { day: '20261205', dryRun: false } })).bidResults;
  assert.deepEqual(r.detail, { asked: 1, done: 0, empty: 1, failed: 0, left: 0, waiting: 1 });
  assert.deepEqual(calls.filter((c) => c[0] === 'getOpengResultListInfoOpengCompt').map((c) => c[2]), [SV.bidNtceNo]);
  assert.equal((await sql`select detail_state from sales_bid_results where bid_no = ${OPEN.bidNtceNo}`)[0].detail_state, 'done');
  assert.equal((await sql`select count(*)::int as n from sales_bid_result_bids`)[0].n, 3, '투찰 줄이 겹쳐 쌓이지 않음');
  const g = (await ctx.owner.ok('GET', '/api/platform/sales-notices?g2b=results')).bidResults;
  assert.deepEqual(g.map((x) => [x.cat, x.rows, x.done, x.multi]), [['공사', 2, 1, 1], ['용역', 1, 0, 1]]);
  assert.equal((await ctx.staffA.client.req('POST', '/api/platform/sales-notices', { awards: { day: '20261205', dryRun: false } })).status, 404);
  assert.equal((await ctx.owner.req('POST', '/api/platform/sales-notices', { awards: { day: '2026-12-05' } })).status, 400);
  const audits = await sql`select count(*)::int as n from audit_logs where action = 'platform.sales_notices.bid_results'`;
  assert.equal(audits[0].n, 2, 'dryRun 은 감사 기록 안 남김');
});
