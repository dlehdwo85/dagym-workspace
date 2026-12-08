// B1(MKT_START_BIDPRICE_DESIGN 2절): 플랫폼 공고 조회 g2b=awards — 낙찰 목록 용역·물품·공사 + 개찰결과 목록을 하루 기간으로, 고른 공고의 개찰 완료·예비가격 상세를
// 한 번씩 물어 칸 이름·건수·숫자 칸만 돌려줌(저장 안 함 · 키 가림 · 대표자명·사업자번호·전화 같은 칸은 값 대신 길이) — 구조 시험(실제 칸은 운영 키로만 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const PORT = 3279;
const dataGo = (items, total = items.length) => JSON.stringify({ response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE' }, body: { items, numOfRows: 999, pageNo: 1, totalCount: total } } });
const BIG = 'R26BK0099199'; // 로컬 12/09 2차: 개찰 완료 1,003줄(2쪽) · 개찰결과 물품 1,001줄 중 2쪽에 참가 60곳
const ONE = { bidNtceNo: 'R26BK0099100', bidNtceOrd: '000', bidNtceNm: '시험 수의 공사', opengDt: '2026-12-05 10:00:00', prtcptCnum: '1' };
const OPEN = { bidNtceNo: 'R26BK0099101', bidNtceOrd: '000', bidNtceNm: '시험 체육관 보수 공사', opengDt: '2026-12-05 11:00:00', prtcptCnum: '37', presmptPrce: '123,456,000' };
const COMPT = [{ bidNtceNo: OPEN.bidNtceNo, opengRank: '1', prcbdrNm: '시험건설(주)', prcbdrCeoNm: '홍길동', prcbdrBizno: '1234567890', bidprcAmt: '118000000', bidprcrt: '87.745' },
  { bidNtceNo: OPEN.bidNtceNo, opengRank: '2', prcbdrNm: '다른건설', prcbdrCeoNm: '김시험', prcbdrBizno: '2345678901', bidprcAmt: '118200000', bidprcrt: '87.9' }];
const PREPAR = [{ bidNtceNo: OPEN.bidNtceNo, bssamt: '125000000', plnprc: '123456000', compnoRsrvtnPrceSno: '1', bsisPlnprc: '124100000', drwtNum: '3' }];
let srv, ctx, sql, fake; const calls = [];
before(async () => {
  fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); for await (const _ of req) { /* 본문 없음 */ }
    const op = u.pathname.split('/').pop(); calls.push([op, u.searchParams.get('inqryDiv'), u.searchParams.get('bidNtceNo'), u.searchParams.get('inqryBgnDt')]);
    res.setHeader('content-type', 'application/json');
    if (op === 'getScsbidListSttusThngPPSSrch') return res.end(JSON.stringify({ response: { header: { resultCode: '12', resultMsg: 'NO_OPENAPI_SERVICE_ERROR' } } }));
    if (op === 'getOpengResultListInfoCnstwkPPSSrch') return res.end(dataGo([ONE, OPEN]));
    if (op === 'getOpengResultListInfoServcPPSSrch') return res.end(dataGo([{ ...ONE, bidNtceNo: 'R26BK0099102', prtcptCnum: '5' }]));
    const pg = Number(u.searchParams.get('pageNo')); const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
    if (op === 'getOpengResultListInfoThngPPSSrch' && u.searchParams.get('inqryBgnDt') === '202612040000') return res.end(pg === 1 ? dataGo(many(999, (i) => ({ bidNtceNo: `R26BK1${String(i).padStart(5, '0')}`, bidNtceOrd: '000', prtcptCnum: '1' })), 1001) : dataGo([{ bidNtceNo: BIG, bidNtceOrd: '000', prtcptCnum: '60' }, { bidNtceNo: 'R26BK0099198', bidNtceOrd: '000', prtcptCnum: '2' }], 1001));
    if (op === 'getOpengResultListInfoOpengCompt' && u.searchParams.get('bidNtceNo') === BIG) return res.end(dataGo(many(pg === 1 ? 999 : 4, (i) => ({ bidNtceNo: BIG, opengRank: String((pg - 1) * 999 + i + 1), bidprcAmt: '1000' })), 1003));
    if (op === 'getOpengResultListInfoOpengCompt') return res.end(dataGo(u.searchParams.get('bidNtceNo') === OPEN.bidNtceNo ? COMPT : []));
    if (op === 'getOpengResultListInfoCnstwkPreparPcDetail') return res.end(dataGo(PREPAR));
    return res.end(dataGo([]));
  }).listen(PORT);
  await resetDb(); srv = await startServer({ SALES_COLLECT_TEST_BASE: `http://localhost:${PORT}`, DATA_GO_KR_SERVICE_KEY: 'test-key-b1' }); sql = testDb(); ctx = await bootstrap();
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

test('g2b=awards: 목록 6가지 하루 기간 · 개찰결과 공사 첫 줄을 골라 개찰 완료·예비가격(공사만) · 칸 이름과 숫자만 · 개인정보 칸은 길이만 · 저장 안 함', async () => {
  const n0 = (await sql`select count(*)::int as n from sales_src_rows`)[0].n;
  const r = (await ctx.owner.ok('GET', '/api/platform/sales-notices?g2b=awards&day=20261205')).g2bAwards;
  assert.equal(r.day, '20261205'); assert.equal(r.no, `${OPEN.bidNtceNo}-000`); assert.equal(r.picked, '개찰결과 공사 참가 37곳(가장 많은 줄)', '첫 줄(참가 1곳)이 아니라 참가 업체가 가장 많은 줄');
  assert.deepEqual(r.candidates.map((c) => [c.kind, c.no, c.bidders]), [['개찰결과 용역', 'R26BK0099102-000', 5], ['개찰결과 공사', `${OPEN.bidNtceNo}-000`, 37], ['개찰결과 공사', 'R26BK0099100-000', 1]]);
  assert.deepEqual(r.lists.map((l) => l.label), ['낙찰 용역', '낙찰 물품', '낙찰 공사', '개찰결과 용역', '개찰결과 물품', '개찰결과 공사']);
  assert.ok(calls.filter((c) => /PPSSrch$/.test(c[0])).every((c) => c[1] === '1' && c[3] === '202612050000'), JSON.stringify(calls));
  assert.match(r.lists[1].error, /12|NO_OPENAPI/, '활용신청 안 된 서비스는 오류 줄로');
  const open = r.lists[5]; assert.equal(open.shape.bidNtceNo, 'R26BK0099100', '공고번호는 값 그대로'); assert.deepEqual([open.total, open.raw, open.more[0].presmptPrce, open.more[0].opengDt, open.more[0].bidNtceNm], [2, 2, '123,456,000', '2026-12-05 11:00:00', '글자 12자']);
  assert.ok(open.keys.includes('prtcptCnum'));
  assert.deepEqual(r.details.map((d) => d.label), ['개찰 완료(업체별 투찰·순위)', '예비가격 공사'], '고른 공고 종류의 예비가격만');
  const c = r.details[0]; assert.deepEqual([c.raw, c.shape.opengRank, c.shape.bidprcAmt, c.shape.bidprcrt], [2, '1', '118000000', '87.745']);
  assert.deepEqual([c.shape.prcbdrCeoNm, c.shape.prcbdrBizno, c.shape.prcbdrNm], ['글자 3자', '글자 10자', '글자 7자'], '대표자명·사업자번호·업체명은 값 대신 길이');
  assert.equal(c.more.length, 1); assert.equal(c.more[0].bidprcAmt, '118200000');
  assert.deepEqual([r.details[1].shape.plnprc, r.details[1].shape.bsisPlnprc, r.details[1].shape.drwtNum], ['123456000', '124100000', '3']);
  const txt = JSON.stringify(r); for (const bad of ['test-key-b1', '홍길동', '김시험', '1234567890', '시험건설']) assert.ok(!txt.includes(bad), bad);
  assert.equal((await sql`select count(*)::int as n from sales_src_rows`)[0].n, n0, '저장 안 함');
});

test('g2b=awards 기본 날짜: 사흘 전부터 거슬러 첫 평일(주말이면 건수가 적음)', async () => {
  calls.length = 0;
  const r = (await ctx.owner.ok('GET', '/api/platform/sales-notices?g2b=awards')).g2bAwards;
  const d = new Date(`${r.day.slice(0, 4)}-${r.day.slice(4, 6)}-${r.day.slice(6)}T12:00:00+09:00`);
  assert.ok(![0, 6].includes(d.getUTCDay()), r.day); assert.ok(Date.now() - d.getTime() >= 2.4 * 864e5, r.day);
});

test('g2b=awards&no=: 준 번호로 개찰 완료·예비가격 3종 · 이상한 번호는 진단 없음 · 운영자 아니면 404', async () => {
  calls.length = 0;
  const r = (await ctx.owner.ok('GET', `/api/platform/sales-notices?g2b=awards&no=${OPEN.bidNtceNo}-000`)).g2bAwards;
  assert.equal(r.picked, 'given'); assert.deepEqual(r.details.map((d) => d.label), ['개찰 완료(업체별 투찰·순위)', '예비가격 용역', '예비가격 물품', '예비가격 공사']);
  assert.ok(calls.filter((c) => /PreparPcDetail$/.test(c[0])).every((c) => c[1] === '2' && c[2] === OPEN.bidNtceNo));
  assert.equal((await ctx.owner.ok('GET', `/api/platform/sales-notices?g2b=awards&no=${encodeURIComponent('../x')}`)).g2bAwards, undefined);
  assert.equal((await ctx.staffA.client.req('GET', '/api/platform/sales-notices?g2b=awards')).status, 404);
});

test('g2b=awards 쪽 넘김: 목록 전체(2쪽)에서 참가 업체가 가장 많은 공고 · 개찰 완료도 전체 줄(1,003줄 = 2쪽)', async () => {
  calls.length = 0;
  const r = (await ctx.owner.ok('GET', '/api/platform/sales-notices?g2b=awards&day=20261204')).g2bAwards;
  assert.equal(r.no, `${BIG}-000`); assert.equal(r.picked, '개찰결과 물품 참가 60곳(가장 많은 줄)', '2쪽에 있는 줄도 봄');
  assert.deepEqual(r.candidates.filter((c) => c.kind === '개찰결과 물품').slice(0, 2).map((c) => c.bidders), [60, 2]);
  const thng = r.lists.find((l) => l.label === '개찰결과 물품'); assert.deepEqual([thng.total, thng.raw, thng.pages], [1001, 1001, 2]);
  const c = r.details[0]; assert.deepEqual([c.total, c.raw, c.pages], [1003, 1003, 2]);
  assert.ok(calls.filter((x) => x[0] === 'getOpengResultListInfoOpengCompt').length === 2, '개찰 완료 2쪽');
});
