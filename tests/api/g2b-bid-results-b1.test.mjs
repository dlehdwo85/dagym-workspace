// B1 2부(MKT_START_BIDPRICE_DESIGN 2절): 낙찰 결과 표(322) — 하루치 개찰결과 목록을 한 줄씩 담고, 참가 2곳 이상만 개찰 완료·예비가격 상세를 받아
// 기초금액·예정가격·사정률·1순위 투찰률을 채움. dryRun 기본(저장 안 함) · 업체 이름·대표자·사업자번호는 담지 않음 · 이미 받은 상세는 다시 안 받음 — 구조 시험(실제 값은 운영 키로만 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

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
// 데스크톱 12/09 ②: 물품 한 공고에 분류 2개(서로 다른 개찰 결과) + 다른 날 개찰된 줄(게시일 기준 목록에 섞임)
const LOT = { bidNtceNo: 'R26BK0098103', bidNtceOrd: '000', bidNtceNm: '시험 운동기구 구매', opengDt: '2026-12-05 15:00:00', prtcptCnum: '4' };
const LATE = { bidNtceNo: 'R26BK0098104', bidNtceOrd: '000', bidNtceNm: '시험 늦은 개찰', opengDt: '2026-12-08 10:00:00', prtcptCnum: '2' };
const LOT_COMPT = [{ bidNtceNo: LOT.bidNtceNo, bidClsfcNo: '1', rbidNo: '000', opengRank: '1', bidprcAmt: '5000000', bidprcrt: '88.1' },
  { bidNtceNo: LOT.bidNtceNo, bidClsfcNo: '2', rbidNo: '000', opengRank: '1', bidprcAmt: '7000000', bidprcrt: '89.2' }, { bidNtceNo: LOT.bidNtceNo, bidClsfcNo: '2', rbidNo: '000', opengRank: '2', bidprcAmt: '7100000', bidprcrt: '90.5' }];
let srv, ctx, sql, fake; const calls = []; const allCalls = []; const limitOps = new Set();
before(async () => {
  fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); for await (const _ of req) { /* 본문 없음 */ }
    const op = u.pathname.split('/').pop(); calls.push([op, u.searchParams.get('inqryDiv'), u.searchParams.get('bidNtceNo')]); allCalls.push(calls.at(-1));
    res.setHeader('content-type', 'application/json');
    if (limitOps.has(op)) { res.setHeader('content-type', 'application/xml'); return res.end('<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</returnAuthMsg><returnReasonCode>22</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>'); }
    if (op === 'getOpengResultListInfoCnstwkPPSSrch') return res.end(dataGo([ONE, OPEN, { ...OPEN, prtcptCnum: '3' }]));
    if (op === 'getOpengResultListInfoServcPPSSrch') return res.end(dataGo([SV]));
    if (op === 'getOpengResultListInfoThngPPSSrch') return res.end(dataGo(u.searchParams.get('inqryDiv') === '2' ? [LOT, LATE] : [{ ...LOT, bidClsfcNo: '1', rbidNo: '000' }, { ...LOT, bidClsfcNo: '2', rbidNo: '000', prtcptCnum: '3' }, LATE]));
    if (op === 'getOpengResultListInfoOpengCompt') return res.end(dataGo(u.searchParams.get('bidNtceNo') === OPEN.bidNtceNo ? COMPT : u.searchParams.get('bidNtceNo') === LOT.bidNtceNo ? LOT_COMPT
      : u.searchParams.get('bidNtceNo') === 'R26BK0098105' ? [{ bidNtceNo: 'R26BK0098105', opengRank: '1', bidprcAmt: '9000000', bidprcrt: '88.5' }, { bidNtceNo: 'R26BK0098105', opengRank: '2', bidprcAmt: '9100000', bidprcrt: '89.4' }] : []));
    // B2: 입찰공고 조회(공고번호) — 낙찰 방법·추정가격·낙찰하한율·참가 제한 지역
    if (/^getBidPblancListInfo(Servc|Thng|Cnstwk)$/.test(op)) { const no = u.searchParams.get('bidNtceNo');
      return res.end(dataGo(no === SV.bidNtceNo ? [{ bidNtceNo: no, bidNtceOrd: '001', sucsfbidMthdNm: '협상에의한계약', presmptPrce: '50,000,000', prtcptLmtRgnNm: '경기도' }]
        : no === LOT.bidNtceNo ? [{ bidNtceNo: no, bidNtceOrd: '000', sucsfbidMthdNm: '최저가낙찰제', presmptPrce: '12000000', sucsfbidLwltRate: '87.745' }]
        : /^R26BK009810[57]$/.test(no) ? [{ bidNtceNo: no, bidNtceOrd: '000', sucsfbidMthdNm: '적격심사', presmptPrce: '10000000' }] : [])); }
    if (op === 'getOpengResultListInfoCnstwkPreparPcDetail') return res.end(dataGo(u.searchParams.get('bidNtceNo') === OPEN.bidNtceNo ? PREPAR : []));
    return res.end(dataGo([]));
  }).listen(PORT);
  await resetDb(); srv = await startServer({ SALES_COLLECT_TEST_BASE: `http://localhost:${PORT}`, DATA_GO_KR_SERVICE_KEY: 'test-key-b1r', SALES_COLLECTORS_TICK: 'off' }); sql = testDb(); ctx = await bootstrap(); // SALES_COLLECTORS_TICK off: B2 2부 정기 실행 시험 — 다른 수집기는 끔
  // 이미 받아 둔 입찰공고(영업 DB) — 낙찰 방법·지역을 여기서 채움
  await sql`insert into sales_src_rows (scope, tbl, src_id, row) values ('global', 'procurement_notices', 'b1r-1', ${sql.json({ source_type: 'g2b_bid', source_external_id: `${OPEN.bidNtceNo}-000`, award_method: '적격심사', region: '서울특별시' })})`;
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

test('dryRun 기본: 목록만 받아 갈래별·참가 2곳 이상 수를 셈 · 저장 안 함 · 상세 안 받음', async () => {
  const r = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awards: { day: '20261205' } })).bidResults;
  assert.equal(r.dryRun, true); assert.deepEqual([r.rows, r.multi, r.bidders10], [6, 5, 1], '같은 번호·분류 두 줄은 하나로(참가 많은 줄) · 분류가 다르면 따로');
  assert.deepEqual(r.byCat['공사'], { total: 3, raw: 3, rows: 2, lots: 0, multi: 2 }); assert.deepEqual(r.byCat['용역'], { total: 1, raw: 1, rows: 1, lots: 0, multi: 1 });
  assert.deepEqual(r.byCat['물품'], { total: 3, raw: 3, rows: 3, lots: 1, multi: 3 }, '분류 2 는 따로 한 줄');
  assert.equal(r.by, 'posted'); assert.deepEqual(r.openedRange, { first: '2026-12-05T10:00:00+09:00', last: '2026-12-08T10:00:00+09:00' }, '게시일 기준이라 뒤 날 개찰도 섞임');
  const o = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awards: { day: '20261205', by: 'opened', cats: ['물품'] } })).bidResults;
  assert.deepEqual([o.by, o.rows, Object.keys(o.byCat)], ['opened', 1, ['물품']], '개찰일 기준: 조회 구분 2 · 그날 개찰만 · 고른 갈래만');
  assert.ok(calls.some((c) => c[0] === 'getOpengResultListInfoThngPPSSrch' && c[1] === '2'));
  calls.splice(0, calls.length, ...calls.filter((c) => c[1] !== '2'));
  assert.ok(!calls.some((c) => c[0] === 'getOpengResultListInfoOpengCompt'), '상세 안 받음');
  assert.ok(calls.filter((c) => /PPSSrch$/.test(c[0])).every((c) => c[1] === '1'));
  assert.equal((await sql`select count(*)::int as n from sales_bid_results`)[0].n, 0);
});

test('저장: 3줄 · 참가 1곳은 one · 상세 받은 공고는 기초금액·예정가격·사정률·1순위 투찰률 · 업체 이름·대표자·사업자번호 없음 · 낙찰 방법은 영업 DB 에서', async () => {
  calls.length = 0;
  const r = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awards: { day: '20261205', dryRun: false } })).bidResults;
  assert.equal(r.saved, 6); assert.deepEqual(r.detail, { asked: 5, done: 3, empty: 2, failed: 0, left: 0, alreadyDone: 0, remaining: 2, remainingByCat: { 용역: 1, 물품: 1, 공사: 0 }, doneByCat: { 물품: 2, 공사: 1 }, mixedRedo: 0, focus: 'all', quotaLeft: 0, skipped: 0 });
  assert.equal(calls.filter((c) => c[0] === 'getOpengResultListInfoOpengCompt' && c[2] === LOT.bidNtceNo).length, 1, '분류가 여럿인 공고는 상세를 한 번만');
  const lots = await sql`select r.bid_ord, r.bid_clsfc, r.winner_amount, (select count(*)::int from sales_bid_result_bids b where b.result_id = r.id) as n from sales_bid_results r where bid_no = ${LOT.bidNtceNo} order by bid_ord`;
  assert.deepEqual(lots.map((x) => [x.bid_ord, x.bid_clsfc, Number(x.winner_amount), x.n]), [['000', '1', 5000000, 1], ['000-2-0', '2', 7000000, 2]], '분류별로 투찰 줄을 나눔');
  assert.ok(calls.filter((c) => /PreparPcDetail$/.test(c[0])).every((c) => c[1] === '2'), '예비가격은 inqryDiv=2');
  assert.deepEqual(calls.filter((c) => /PreparPcDetail$/.test(c[0])).map((c) => c[0]).sort(), ['getOpengResultListInfoCnstwkPreparPcDetail', 'getOpengResultListInfoServcPreparPcDetail', 'getOpengResultListInfoThngPreparPcDetail', 'getOpengResultListInfoThngPreparPcDetail'], '공고 갈래의 예비가격만(분류 둘인 물품 공고는 한 번)');
  const rows = await sql`select * from sales_bid_results order by bid_no`;
  assert.deepEqual(rows.filter((x) => x.cat !== '물품').map((x) => [x.bid_no, x.bid_ord, x.cat, x.detail_state, x.bidders]), [[ONE.bidNtceNo, '000', '공사', 'one', 1], [OPEN.bidNtceNo, '000', '공사', 'done', 37], [SV.bidNtceNo, '001', '용역', 'empty', 5]]);
  const o = rows.find((x) => x.bid_no === OPEN.bidNtceNo);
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
  const txt = JSON.stringify(await sql`select * from sales_bid_result_bids`) + JSON.stringify(rows.filter((x) => x.cat !== '물품'));
  for (const bad of ['홍길동', '김시험', '1234567890', '시험건설', '다른건설', '무효건설', 'test-key-b1r']) assert.ok(!txt.includes(bad), bad);
});

test('다시 담기: 상세 받은 공고는 다시 안 받음(done 유지) · 비어 있던 공고만 다시 · 담긴 양 조회 · 운영자 아니면 404', async () => {
  calls.length = 0;
  const r = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awards: { day: '20261205', dryRun: false, maxDetail: 1 } })).bidResults;
  assert.deepEqual([r.detail.asked, r.detail.alreadyDone, r.detail.remaining, r.detail.remainingByCat], [1, 3, 2, { 용역: 1, 물품: 1, 공사: 0 }], '이미 받은 3건은 남은 양에서 빠짐');
  assert.deepEqual(calls.filter((c) => c[0] === 'getOpengResultListInfoOpengCompt').map((c) => c[2]), [SV.bidNtceNo], '용역 먼저(참가 수가 더 많은 공사·물품보다)');
  assert.equal((await sql`select detail_state from sales_bid_results where bid_no = ${OPEN.bidNtceNo}`)[0].detail_state, 'done');
  assert.equal((await sql`select count(*)::int as n from sales_bid_result_bids`)[0].n, 6, '투찰 줄이 겹쳐 쌓이지 않음');
  const g = (await ctx.owner.ok('GET', '/api/platform/sales-notices?g2b=results')).bidResults.byCat;
  assert.deepEqual(g.map((x) => [x.cat, x.rows, x.done, x.multi, x.waiting, x.lots, x.noMethod, x.assessed, x.estimated]), [['공사', 2, 1, 1, 0, 0, 1, 1, 1], ['물품', 3, 2, 3, 1, 1, 1, 0, 2], ['용역', 1, 0, 1, 1, 0, 0, 0, 1]], '공고 조회로 낙찰 방법·추정가격이 채워짐(물품 두 분류·용역)');
  assert.equal((await ctx.staffA.client.req('POST', '/api/platform/sales-notices', { awards: { day: '20261205', dryRun: false } })).status, 404);
  assert.equal((await ctx.owner.req('POST', '/api/platform/sales-notices', { awards: { day: '2026-12-05' } })).status, 400);
  const audits = await sql`select count(*)::int as n from audit_logs where action = 'platform.sales_notices.bid_results'`;
  assert.equal(audits[0].n, 2, 'dryRun 은 감사 기록 안 남김');
});

test('B2: 공고 조회로 낙찰 방법·추정가격·낙찰하한율 채움(공고당 한 번) · 투찰 줄이 참가 수보다 많은 줄은 다시 받음 · 이어 받기는 하루씩 거꾸로(평일)', async () => {
  const rows = await sql`select bid_no, bid_ord, award_method, estimated_amount, lower_rate, region from sales_bid_results where bid_no in (${SV.bidNtceNo}, ${LOT.bidNtceNo}) order by bid_ord`;
  assert.deepEqual(rows.map((x) => [x.bid_ord, x.award_method, x.estimated_amount == null ? null : Number(x.estimated_amount), x.lower_rate == null ? null : Number(x.lower_rate)]),
    [['000', '최저가낙찰제', 12000000, 87.745], ['000-2-0', '최저가낙찰제', 12000000, 87.745], ['001', '협상에의한계약', 50000000, null]], '분류 두 줄 모두 · 상세가 빈 용역도');
  assert.equal(rows.find((x) => x.bid_no === SV.bidNtceNo).region, '경기', '참가 제한 지역 → 시도 짧은 이름');
  assert.equal(allCalls.filter((c) => /^getBidPblancListInfo/.test(c[0]) && c[2] === LOT.bidNtceNo).length, 1, '분류가 여럿이어도 공고 조회는 한 번');
  // 섞인 줄: OPEN 에 다른 분류 투찰 40줄이 들어간 것처럼
  const [o] = await sql`select id from sales_bid_results where bid_no = ${OPEN.bidNtceNo}`;
  await sql`insert into sales_bid_result_bids (result_id, n, amount) select ${o.id}, g, 1 from generate_series(4, 43) g`;
  calls.length = 0;
  const r = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awards: { day: '20261205', dryRun: false, cats: ['공사'] } })).bidResults;
  assert.equal(r.detail.mixedRedo, 1); assert.equal(r.detail.doneByCat['공사'], 1);
  assert.equal((await sql`select count(*)::int as n from sales_bid_result_bids where result_id = ${o.id}`)[0].n, 3, '다시 받아 3줄로');
  // 이어 받기: 어제(한국 시간)부터 평일만 거꾸로 — 그날 상세가 다 끝나면 하루 앞으로
  const b1 = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsBackfill: { maxDetail: 5 } })).bidResultsBackfill;
  assert.equal(b1.finished, true); assert.equal(b1.result.by, 'opened'); assert.deepEqual(Object.keys(b1.result.byCat), ['용역'], '기본은 용역만');
  const b2 = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsBackfill: {} })).bidResultsBackfill;
  assert.equal(b2.day, b1.next); assert.ok(b2.day < b1.day);
  const wd = (d) => new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T12:00:00+09:00`).getUTCDay();
  assert.ok(![0, 6].includes(wd(b1.day)) && ![0, 6].includes(wd(b2.day)));
  const g = (await ctx.owner.ok('GET', '/api/platform/sales-notices?g2b=results')).bidResults;
  assert.equal(g.backfill.next, b2.next); assert.equal(g.backfill.days, 2);
  assert.equal((await ctx.staffA.client.req('POST', '/api/platform/sales-notices', { awardsBackfill: {} })).status, 404);
});

test('데스크톱 12/09 3차: 날짜 상관없이 상세 받기 — 섞인 줄 먼저·관련 공고(영업 검색어)만·낙찰 방법 빈 줄 공고 조회 · 담긴 양에 섞인 줄·관련/그 밖 대기·낙찰 방법 값별 수', async () => {
  const add = (no, title, state, bidders = 3) => sql`insert into sales_bid_results (source, bid_no, bid_ord, cat, title, bidders, detail_state, opened_at) values ('g2b', ${no}, '000', '용역', ${title}, ${bidders}, ${state}, '2026-11-20T10:00:00+09:00')`;
  await add('R26BK0098105', '시험 아파트 피트니스 위탁운영', 'wait'); await add('R26BK0098106', '시험 도로 포장 설계', 'wait'); await add('R26BK0098107', '시험 헬스장 운영', 'done', 2);
  const [lot] = await sql`select id from sales_bid_results where bid_no = ${LOT.bidNtceNo} and bid_ord = '000'`;
  await sql`insert into sales_bid_result_bids (result_id, n, amount) select ${lot.id}, g, 1 from generate_series(10, 19) g`;
  const d0 = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsDetail: {} })).bidResultsDetail;
  assert.equal(d0.dryRun, true); assert.equal(d0.focus, 'fit');
  assert.deepEqual([d0.before.mixed, d0.before.waiting, d0.before.noMethod], [1, 1, 1], '섞인 줄 1 · 관련 대기 1(피트니스) · 낙찰 방법 빈 관련 줄 1(헬스)'); assert.ok(d0.before.skipped >= 1);
  calls.length = 0;
  const d = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsDetail: { dryRun: false } })).bidResultsDetail;
  assert.equal(d.mixedRedo, 1); assert.deepEqual([d.detail.asked, d.detail.done], [2, 2]);
  assert.deepEqual(calls.filter((c) => c[0] === 'getOpengResultListInfoOpengCompt').map((c) => c[2]).sort(), [LOT.bidNtceNo, 'R26BK0098105'], '섞인 줄·관련 공고 · 관련 없는 도로 공고는 안 받음');
  assert.equal((await sql`select count(*)::int as n from sales_bid_result_bids where result_id = ${lot.id}`)[0].n, 1, '섞인 줄은 제 분류 1줄로');
  const st = Object.fromEntries((await sql`select bid_no, detail_state, award_method, winner_rate from sales_bid_results where bid_no like 'R26BK009810_' and bid_no > 'R26BK0098104'`).map((x) => [x.bid_no, [x.detail_state, x.award_method, x.winner_rate == null ? null : Number(x.winner_rate)]]));
  assert.deepEqual(st, { R26BK0098105: ['done', '적격심사', 88.5], R26BK0098106: ['wait', null, null], R26BK0098107: ['done', '적격심사', null] });
  assert.ok(d.info.asked >= 2 && d.info.filled >= 2, JSON.stringify(d.info));
  const g = (await ctx.owner.ok('GET', '/api/platform/sales-notices?g2b=results')).bidResults;
  const sv = g.byCat.find((x) => x.cat === '용역');
  assert.deepEqual([sv.mixed, sv.fitWaiting], [0, 0]); assert.ok(sv.otherWaiting >= 1);
  assert.deepEqual(g.methods.find((x) => x.cat === '용역' && x.method === '적격심사'), { cat: '용역', method: '적격심사', rows: 2, done: 2 });
  assert.ok(g.methods.some((x) => x.cat === '물품' && x.method === '최저가낙찰제' && x.rows === 2));
  const audits = await sql`select count(*)::int as n from audit_logs where action = 'platform.sales_notices.bid_results_detail'`;
  assert.equal(audits[0].n, 1, 'dryRun 은 감사 기록 안 남김');
  assert.equal((await ctx.staffA.client.req('POST', '/api/platform/sales-notices', { awardsDetail: {} })).status, 404);
});

test('데스크톱 12/09 하루 한도(기능마다 1,000회): 한도 넘김 응답 = 실패가 아니라 오늘 끝 · 상태 그대로 · 같은 날 다시 부르지 않음 · 기능별 오늘 부른 횟수', async () => {
  await sql`insert into sales_bid_results (source, bid_no, bid_ord, cat, title, bidders, detail_state, opened_at) values ('g2b', 'R26BK0098108', '000', '용역', '시험 체육시설 위탁운영', 3, 'wait', '2026-11-21T10:00:00+09:00')`;
  limitOps.add('getOpengResultListInfoOpengCompt'); calls.length = 0;
  const d = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsDetail: { dryRun: false } })).bidResultsDetail;
  assert.deepEqual([d.detail.done, d.detail.failed], [0, 0], JSON.stringify(d.detail)); assert.ok(d.detail.quotaLeft >= 1);
  assert.deepEqual(d.quota, ['ScsbidInfoService/getOpengResultListInfoOpengCompt']); assert.deepEqual(d.errors, []);
  assert.equal(calls.filter((c) => c[0] === 'getOpengResultListInfoOpengCompt').length, 1, '한도 넘김을 받으면 그 기능은 더 부르지 않음');
  assert.equal((await sql`select detail_state from sales_bid_results where bid_no = 'R26BK0098108'`)[0].detail_state, 'wait', '오류로 바꾸지 않음(내일 이어 받기)');
  const g = (await ctx.owner.ok('GET', '/api/platform/sales-notices?g2b=results')).bidResults;
  assert.equal(g.today.limit, 1000); assert.deepEqual(g.today.limited, ['ScsbidInfoService/getOpengResultListInfoOpengCompt']);
  const oc = g.today.ops.find((x) => x.op === 'ScsbidInfoService/getOpengResultListInfoOpengCompt'); assert.ok(oc.calls >= 1 && oc.limitedAt, JSON.stringify(g.today.ops));
  assert.ok(g.today.ops.some((x) => /PPSSrch$/.test(x.op) && x.calls >= 1), '앞 시험의 목록 조회도 셈');
  calls.length = 0;
  const d2 = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsDetail: { dryRun: false } })).bidResultsDetail;
  assert.equal(calls.filter((c) => c[0] === 'getOpengResultListInfoOpengCompt').length, 0, '오늘 이미 넘긴 기능은 부르지 않음'); assert.equal(d2.detail.failed, 0);
  const [b0] = await sql`select value from app_settings where key = 'bid_results_backfill'`;
  calls.length = 0;
  const b = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsBackfill: {} })).bidResultsBackfill;
  assert.equal(b.stopped, 'quota'); assert.deepEqual(calls.map((c) => c[0]), [], '이어 받기도 부르지 않음');
  const [b1] = await sql`select value from app_settings where key = 'bid_results_backfill'`; assert.equal(b1.value.next, b0.value.next, '날짜 그대로');
  limitOps.clear(); await sql`delete from app_settings where key = 'datago_use'`;
});

test('B2 2부: 상세 범위(업종 낱말·금액대·지역) — 범위 밖 공고는 상세 안 받음 · 담긴 양에 범위 · 정기 실행은 켰을 때만·기능별 하루 몫을 넘기면 멈춤', async () => {
  const add = (no, title, region, est) => sql`insert into sales_bid_results (source, bid_no, bid_ord, cat, title, bidders, detail_state, opened_at, region, estimated_amount)
    values ('g2b', ${no}, '000', '용역', ${title}, 3, 'wait', '2026-11-22T10:00:00+09:00', ${region}, ${est})`;
  await add('R26BK0098110', '시험 주민 체육시설 위탁운영', '경기도', 30000000); await add('R26BK0098111', '시험 주민 체육시설 위탁운영 둘', '부산', 30000000);
  await add('R26BK0098112', '시험 주민 체육시설 위탁운영 셋', '경기', 900000000); await add('R26BK0098113', '시험 주민 체육시설 위탁운영 넷', null, null);
  await add('R26BK0098114', '시험 주민 체육시설 청소 용역', '경기', 30000000);
  assert.equal((await ctx.staffA.client.req('POST', '/api/platform/sales-notices', { awardsScope: { auto: true } })).status, 404);
  assert.equal((await ctx.owner.req('POST', '/api/platform/sales-notices', { awardsScope: { minAmount: 5, maxAmount: 1 } })).status, 400);
  const s = await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsScope: { words: ['위탁운영'], regions: ['경기'], minAmount: 10000000, maxAmount: 100000000, unknownRegion: false } });
  assert.deepEqual([s.bidResultsScope.auto, s.bidResultsScope.cats, s.bidResultsScope.words, s.bidResultsScope.regions, s.bidResultsScope.budget], [false, ['용역'], ['위탁운영'], ['경기'], 700]);
  assert.deepEqual(s.bidResults.scope.regions, ['경기']);
  const d0 = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsDetail: {} })).bidResultsDetail;
  assert.equal(d0.before.waiting, 1, '경기도(긴 이름)·금액 안·업종 낱말 1건만 — 부산·9억·지역 모름·청소는 뺌'); assert.ok(d0.before.skipped >= 4);
  calls.length = 0;
  await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsDetail: { dryRun: false } });
  assert.deepEqual(calls.filter((c) => c[0] === 'getOpengResultListInfoOpengCompt').map((c) => c[2]), ['R26BK0098110']);
  // 지역 모름도 받기 · 금액 조건 풀기 → 9억·지역 모름도 범위 안
  const s2 = await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsScope: { unknownRegion: true, minAmount: null, maxAmount: null } });
  assert.deepEqual([s2.bidResultsScope.words, s2.bidResultsScope.minAmount], [['위탁운영'], null], '안 보낸 칸은 그대로');
  const d1 = (await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsDetail: {} })).bidResultsDetail;
  assert.ok(d1.before.waiting >= 3, JSON.stringify(d1.before)); // 셋·넷(+앞 시험의 지역 모름 위탁운영)
  // 정기 실행: 꺼져 있으면 안 돎 · 켜면 하루 몫(budget)을 넘긴 기능이 있으면 멈춤 · 아니면 응답 뒤에 이어 받기
  const tick = async () => { const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(r.status, 200); return (await r.json()).detail ?? {}; };
  assert.equal((await tick()).bidResults, 'off');
  await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsScope: { auto: true, budget: 50 } });
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  await sql`insert into app_settings (key, value) values ('datago_use', ${sql.json({ day, ops: { 'ScsbidInfoService/getOpengResultListInfoOpengCompt': 60 }, limited: {} })}) on conflict (key) do update set value = excluded.value`;
  const t1 = (await tick()).bidResults;
  if (t1 !== 'wait') assert.deepEqual(t1, { stopped: 'budget', ops: ['ScsbidInfoService/getOpengResultListInfoOpengCompt'] }); // 한국 시간 0시대는 'wait'
  await sql`delete from app_settings where key = 'datago_use'`; await sql`delete from job_runs where job = 'bidResultsBackfill'`;
  const t2 = (await tick()).bidResults;
  if (t2 !== 'wait') {
    assert.equal(t2, 'later');
    let run; for (let i = 0; i < 60 && !run; i++) { [run] = await sql`select status, detail from job_runs where job = 'bidResultsBackfill'`; if (!run) await new Promise((r) => setTimeout(r, 500)); }
    assert.equal(run?.status, 'ok', JSON.stringify(run?.detail)); assert.ok(run.detail.day && run.detail.result, JSON.stringify(run.detail));
  }
  await ctx.owner.ok('POST', '/api/platform/sales-notices', { awardsScope: { auto: false } });
});
