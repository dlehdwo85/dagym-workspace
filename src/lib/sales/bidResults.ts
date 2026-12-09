// B1 2부(MKT_START_BIDPRICE_DESIGN 2절): 나라장터 개찰 결과를 낙찰 결과 표(db/migrations/322)에 담음 — 하루 단위.
// 개찰결과 목록(용역·물품·공사) 전부를 한 줄씩 담고, 참가 2곳 이상인 공고만 개찰 완료(업체별 투찰)·예비가격 상세를 받음(하루 한도 아끼기).
// 업체 이름·대표자·사업자번호·연락처는 담지 않음(투찰률 분포 계산에만 씀). 비용 0원(공공데이터 무료 · AI 안 씀).
import { db } from '../db';
import { dataGoKey } from './collect';
import { AWARD_PRICE_DETAIL, AWARD_RESULT_LISTS, G2B_WORDS, PUB_WORDS, isQuotaError, pagedList as pagedListRaw, type DataGoStats } from './collectors/g2b';
import { dataGoUseToday, flushDataGoUse } from './dataGoUse';
import { SIDO_ALIASES } from './collectors/prospects';
import { sidoIn } from './region';
import { likePatterns, normText, tenantSearchWords } from './tenantJudge';

// 데스크톱 12/09 2차 ①: 개찰결과 목록에는 낙찰 방법·추정가격·낙찰하한율이 없음 — 입찰공고 조회(공고번호)로 채움(공고당 1회, 분류가 여럿이어도 한 번)
const NOTICE_OP: Record<string, string> = { 용역: 'ad/BidPublicInfoService/getBidPblancListInfoServc', 물품: 'ad/BidPublicInfoService/getBidPblancListInfoThng', 공사: 'ad/BidPublicInfoService/getBidPblancListInfoCnstwk' };

// 데스크톱 12/09 하루 한도(기능마다 1,000회): 한도 넘김 응답을 받은 기능은 이번 실행에서 더 부르지 않음(오늘 이미 넘긴 기능도) — 실패가 아니라 '오늘 끝'
const OPENG_COMPT = 'as/ScsbidInfoService/getOpengResultListInfoOpengCompt';
const opKey = (op: string) => op.split('/').filter(Boolean).slice(-2).join('/');
class QuotaStop extends Error { constructor(op: string) { super(`호출 한도 넘김(오늘 끝): ${opKey(op)}`); } }
type Quota = { stopped: Set<string>; hit: Set<string> };
const quotaOf = async (): Promise<Quota> => ({ stopped: new Set((await dataGoUseToday().catch(() => ({ limited: [] as string[] }))).limited), hit: new Set() });
const pagedList = (q: Quota, key: string, op: string, p: Record<string, string>, st: DataGoStats, maxPages?: number) => {
  const k = opKey(op); if (q.stopped.has(k)) { q.hit.add(k); return Promise.reject(new QuotaStop(op)); }
  return pagedListRaw(key, op, p, st, maxPages).catch((e) => { if (isQuotaError(e)) { q.stopped.add(k); q.hit.add(k); throw new QuotaStop(op); } throw e; });
};
const s = (v: unknown) => { if (v == null) return null; const t = String(v).trim(); return t ? t : null; };
/** 숫자 칸(쉼표·% 허용) → numeric 에 넣을 글자, 아니면 null */
export const numText = (v: unknown) => { const t = s(v)?.replace(/[,%\s]/g, ''); return t && /^-?\d+(\.\d+)?$/.test(t) ? t : null; };
const intOf = (v: unknown) => { const t = numText(v); return t == null ? null : Math.trunc(Number(t)); };
const first = (it: any, ...keys: string[]) => { for (const k of keys) { const v = s(it?.[k]); if (v) return v; } return null; };
/** '2026-12-05 11:00:00' · '202612051100' → 한국 시간 ISO */
const kst = (v: unknown) => {
  const t = s(v); if (!t) return null;
  const m = t.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:[ T]?(\d{2}):?(\d{2})(?::?(\d{2}))?)?/); if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}+09:00`;
};
const rate = (a: string | null, b: string | null) => { const x = Number(a), y = Number(b); return a && b && y > 0 ? (Math.round((x / y) * 100 * 100000) / 100000).toString() : null; };

export type BidResultRow = { bid_no: string; bid_ord: string; base_ord: string; bid_clsfc: string | null; rbid_no: string | null; cat: string; title: string | null; agency: string | null; demand_agency: string | null; opened_at: string | null;
  award_method: string | null; region: string | null; bidders: number | null; estimated_amount: string | null; lower_rate: string | null; winner_amount: string | null; winner_rate: string | null };
// 데스크톱 12/09 ②: 같은 공고 번호에 분류(bidClsfcNo)·재입찰(rbidNo)이 다른 줄 = 서로 다른 개찰 결과. 기본(분류 1·첫 입찰)은 차수 그대로, 아니면 '차수-분류-재입찰'
const normCl = (v: unknown) => (s(v) ?? '1').replace(/^0+/, '') || '1';
const normRb = (v: unknown) => (s(v) ?? '0').replace(/^0+/, '') || '0';
export const lotOrd = (ord: string, cl: unknown, rb: unknown) => (normCl(cl) === '1' && normRb(rb) === '0' ? ord : `${ord}-${normCl(cl)}-${normRb(rb)}`);
/** 상세 줄이 이 분류·재입찰 것인지(상세 줄에 그 칸이 없으면 그대로 씀) */
const sameLot = (it: any, r: { bid_clsfc: string | null; rbid_no: string | null }) => (s(it?.bidClsfcNo) == null || normCl(it.bidClsfcNo) === normCl(r.bid_clsfc)) && (s(it?.rbidNo) == null || normRb(it.rbidNo) === normRb(r.rbid_no));
/** 개찰결과 목록 한 줄 → 표 한 줄(상세 전) */
export function resultRow(it: any, cat: string): BidResultRow | null {
  const no = s(it?.bidNtceNo); if (!no) return null; const ord = s(it.bidNtceOrd) ?? '000';
  return { bid_no: no, bid_ord: lotOrd(ord, it.bidClsfcNo, it.rbidNo), base_ord: ord, bid_clsfc: s(it.bidClsfcNo), rbid_no: s(it.rbidNo), cat, title: first(it, 'bidNtceNm'), agency: first(it, 'ntceInsttNm'), demand_agency: first(it, 'dminsttNm'), opened_at: kst(first(it, 'opengDt', 'rlOpengDt')),
    award_method: first(it, 'sucsfbidMthdNm'), region: first(it, 'prtcptLmtRgnNm', 'rgnNm') ?? sidoIn(first(it, 'dminsttNm'), first(it, 'ntceInsttNm'), first(it, 'bidNtceNm')), bidders: intOf(it.prtcptCnum), estimated_amount: numText(first(it, 'presmptPrce')),
    lower_rate: numText(first(it, 'sucsfbidLwltRate')), winner_amount: numText(first(it, 'sucsfbidAmt')), winner_rate: numText(first(it, 'sucsfbidRate')) };
}
/** 개찰 완료 줄들 → 업체별 투찰(이름·사업자번호는 버림) */
export function bidLines(list: any[]) {
  return list.map((it, i) => ({ n: i + 1, rank: intOf(it?.opengRank), amount: numText(it?.bidprcAmt), rate: numText(it?.bidprcrt), draw_no1: s(it?.drwtNo1), draw_no2: s(it?.drwtNo2), note: first(it, 'rmrk', 'opengRsltDivNm')?.slice(0, 100) ?? null }));
}
/** 예비가격 줄들 → 번호별 금액·뽑힌 횟수 + 기초금액·예정가격(줄마다 같음) */
export function priceLines(list: any[]) {
  const seen = new Map<number, { seq: number; amount: string | null; drawn: number | null }>();
  for (const it of list) { const seq = intOf(it?.compnoRsrvtnPrceSno); if (seq == null || seq < 1 || seq > 99 || seen.has(seq)) continue; seen.set(seq, { seq, amount: numText(it?.bsisPlnprc), drawn: intOf(it?.drwtNum) }); }
  const base = numText(list.map((x) => x?.bssamt).find((v) => numText(v))); const planned = numText(list.map((x) => x?.plnprc).find((v) => numText(v)));
  return { base, planned, prices: [...seen.values()].sort((a, b) => a.seq - b.seq) };
}

const CATS = ['용역', '물품', '공사'] as const;
type DayOpts = { day: string; dryRun?: boolean; focus?: 'fit' | 'all'; maxDetail?: number; maxInfo?: number; deadlineMs?: number; cats?: string[]; by?: 'posted' | 'opened'; concurrency?: number };
/** 하루치 개찰 결과 담기. dryRun(기본) 이면 받기만 하고 세어 돌려줌(저장 안 함 · 상세는 받지 않음).
 *  by: posted(기본) = 그날 '게시된 공고'의 개찰 결과(개찰이 뒤에 있으면 다시 부를 때 더 담김 · 날짜끼리 겹치지 않음) · opened = 조회 구분 2 + 개찰일이 그날인 줄만(실제 칸 뜻은 운영 확인 필요)
 *  상세는 cats 순서(기본 용역 → 물품 → 공사) 먼저, 같은 갈래 안에서는 참가 많은 순 — 데스크톱 12/09 ①: 참가 수만 보면 공사가 다 차지함 */
export async function saveBidResultsDay(o: DayOpts) {
  const key = dataGoKey(); const t0 = Date.now(); const dryRun = o.dryRun !== false; const maxDetail = Math.max(0, Math.min(200, o.maxDetail ?? 40)); const deadline = o.deadlineMs ?? 45000;
  const by = o.by === 'opened' ? 'opened' : 'posted'; const cats = (o.cats?.length ? o.cats : [...CATS]).filter((c) => (CATS as readonly string[]).includes(c));
  if (!key) return { day: o.day, dryRun, error: 'DATA_GO_KR_SERVICE_KEY 미설정' };
  if (!/^\d{8}$/.test(o.day)) return { day: o.day, dryRun, error: '날짜는 YYYYMMDD' };
  const st: DataGoStats = { calls: 0, codes: {}, total: 0, raw: 0 }; const errors: string[] = []; const quota = await quotaOf();
  const dayIso = `${o.day.slice(0, 4)}-${o.day.slice(4, 6)}-${o.day.slice(6)}`;
  const openedOn = (r: BidResultRow) => r.opened_at != null && new Date(new Date(r.opened_at).getTime() + 9 * 3600e3).toISOString().slice(0, 10) === dayIso;
  const lists = await Promise.all(AWARD_RESULT_LISTS.filter(([, cat]) => cats.includes(cat)).map(async ([op, cat]) => {
    try {
      const r = await pagedList(quota, key, op, { inqryDiv: by === 'opened' ? '2' : '1', inqryBgnDt: `${o.day}0000`, inqryEndDt: `${o.day}2359` }, st);
      const rows = r.list.map((x) => resultRow(x, cat)).filter((x): x is BidResultRow => !!x);
      return { cat, total: r.total, raw: rows.length, rows: by === 'opened' ? rows.filter(openedOn) : rows };
    } catch (e) { if (!(e instanceof QuotaStop)) errors.push(`${cat}: ${(e instanceof Error ? e.message : String(e)).split(key).join('***').slice(0, 150)}`); return { cat, total: 0, raw: 0, rows: [] as BidResultRow[], quota: e instanceof QuotaStop }; }
  }));
  // 같은 공고·분류·재입찰이 두 번 오면 참가 수가 많은 줄
  const byKey = new Map<string, BidResultRow>();
  for (const l of lists) for (const r of l.rows) { const k = `${r.bid_no}-${r.bid_ord}`; const had = byKey.get(k); if (!had || (r.bidders ?? 0) > (had.bidders ?? 0)) byKey.set(k, r); }
  const rows = [...byKey.values()];
  const multi = rows.filter((r) => (r.bidders ?? 0) >= 2);
  const opened = rows.map((r) => r.opened_at).filter((x): x is string => !!x).sort();
  const summary = { day: o.day, by, basis: by === 'opened' ? '개찰일(조회 구분 2, 그날 개찰만 남김)' : '공고 게시일(개찰이 뒤면 다시 부를 때 더 담김)', dryRun, calls: st.calls, codes: st.codes, errors,
    byCat: Object.fromEntries(lists.map((l) => [l.cat, { total: l.total, raw: l.raw, rows: new Set(l.rows.map((r) => `${r.bid_no}-${r.bid_ord}`)).size, lots: l.rows.filter((r) => r.bid_ord !== r.base_ord).length, multi: l.rows.filter((r) => (r.bidders ?? 0) >= 2).length }])),
    rows: rows.length, multi: multi.length, bidders10: rows.filter((r) => (r.bidders ?? 0) >= 10).length, openedRange: opened.length ? { first: opened[0], last: opened[opened.length - 1] } : null };
  const listQuota = lists.some((l) => 'quota' in l && l.quota);
  if (dryRun || listQuota) { await flushDataGoUse(); return { ...summary, quota: [...quota.hit], ...(listQuota ? { stopped: 'quota' as const } : {}) }; }

  const sql = db();
  // 목록에 낙찰 방법이 없으면 이미 받아 둔 공고(영업 DB)의 낙찰 방법·지역으로 채움
  const ext = [...new Set(rows.filter((r) => !r.award_method || !r.region).map((r) => `${r.bid_no}-${r.base_ord}`))];
  const known = new Map<string, { m: string | null; g: string | null }>();
  for (let i = 0; i < ext.length; i += 500) {
    const got = await sql<{ e: string; m: string | null; g: string | null }[]>`select row->>'source_external_id' as e, row->>'award_method' as m, row->>'region' as g from sales_src_rows
      where scope = 'global' and tbl = 'procurement_notices' and row->>'source_type' = 'g2b_bid' and row->>'source_external_id' = any(${ext.slice(i, i + 500)})`;
    for (const x of got) known.set(x.e, { m: x.m, g: x.g });
  }
  for (const r of rows) { const k = known.get(`${r.bid_no}-${r.base_ord}`); if (k) { r.award_method ??= k.m; r.region ??= k.g; } }
  // 한 줄씩 담기 — 이미 상세를 받은 줄(done)은 상태를 지키고, 참가 1곳은 one
  const ids = new Map<string, { id: number; state: string | null; method: string | null }>();
  for (let i = 0; i < rows.length; i += 300) {
    const chunk = rows.slice(i, i + 300).map(({ base_ord: _b, ...r }) => ({ source: 'g2b', ...r, detail_state: (r.bidders ?? 0) >= 2 ? 'wait' : 'one', fetched_at: new Date() }));
    const got = await sql<{ id: number; bid_no: string; bid_ord: string; detail_state: string | null; award_method: string | null }[]>`insert into sales_bid_results ${sql(chunk as never)}
      on conflict (source, bid_no, bid_ord) do update set cat = excluded.cat, title = coalesce(excluded.title, sales_bid_results.title), agency = coalesce(excluded.agency, sales_bid_results.agency),
        bid_clsfc = coalesce(excluded.bid_clsfc, sales_bid_results.bid_clsfc), rbid_no = coalesce(excluded.rbid_no, sales_bid_results.rbid_no),
        demand_agency = coalesce(excluded.demand_agency, sales_bid_results.demand_agency), opened_at = coalesce(excluded.opened_at, sales_bid_results.opened_at),
        award_method = coalesce(excluded.award_method, sales_bid_results.award_method), region = coalesce(excluded.region, sales_bid_results.region), bidders = coalesce(excluded.bidders, sales_bid_results.bidders),
        estimated_amount = coalesce(excluded.estimated_amount, sales_bid_results.estimated_amount), lower_rate = coalesce(excluded.lower_rate, sales_bid_results.lower_rate),
        winner_amount = coalesce(sales_bid_results.winner_amount, excluded.winner_amount), winner_rate = coalesce(sales_bid_results.winner_rate, excluded.winner_rate),
        detail_state = case when sales_bid_results.detail_state = 'done' then 'done' else excluded.detail_state end, fetched_at = excluded.fetched_at
      returning id, bid_no, bid_ord, detail_state, award_method`;
    for (const g of got) ids.set(`${g.bid_no}-${g.bid_ord}`, { id: Number(g.id), state: g.detail_state, method: g.award_method });
  }
  // 데스크톱 12/09 2차 ④: 분류를 나누기 전(c08bb42)에 받은 줄은 다른 분류의 투찰이 섞였을 수 있음 — 투찰 줄이 참가 수보다 많으면 다시 받음
  const mixed = await sql<{ id: number }[]>`update sales_bid_results r set detail_state = 'wait' where r.id = any(${[...ids.values()].map((x) => x.id)}) and r.detail_state = 'done' and r.bidders is not null
    and (select count(*) from sales_bid_result_bids b where b.result_id = r.id) > r.bidders returning r.id`;
  const mixedIds = new Set(mixed.map((m) => Number(m.id))); for (const v of ids.values()) if (mixedIds.has(v.id)) v.state = 'wait';
  // 데스크톱 12/09 3차 ③: 하루 728건을 다 상세로 받으면 날이 안 넘어감 — focus 'fit' 이면 상세·공고 조회는 영업 검색어(공용 + 입찰 켠 회사 낱말)가 제목에 든 공고만(목록 한 줄은 모두 담음)
  const focus = o.focus === 'fit' ? await bidDetailScope() : null; // B2 2부: 영업 검색어 + 업종 낱말·금액·지역
  const notDone = multi.filter((r) => ids.get(`${r.bid_no}-${r.bid_ord}`)?.state !== 'done');
  const want = focus ? notDone.filter((r) => mixedIds.has(ids.get(`${r.bid_no}-${r.bid_ord}`)!.id) || focus.test(r)) : notDone;
  const item = (r: BidResultRow): Item => { const v = ids.get(`${r.bid_no}-${r.bid_ord}`)!; return { ...r, id: v.id, method: v.method }; };
  // 상세: 갈래 순서(기본 용역 먼저) → 참가 많은 순, 아직 안 받은 줄만, maxDetail 건·시간 안에서 동시에 4건씩(데스크톱 12/09 ⑤: 한 건씩이면 45초에 7~14건)
  const byOrder = (a: BidResultRow, b: BidResultRow) => cats.indexOf(a.cat) - cats.indexOf(b.cat) || (b.bidders ?? 0) - (a.bidders ?? 0);
  const todo = [...want].sort(byOrder).slice(0, maxDetail);
  // 이미 상세가 있는데 낙찰 방법이 빈 줄(앞서 받은 줄)은 공고 조회만 — maxInfo 건(기본 maxDetail 과 같음)
  const infoTodo = multi.filter((r) => ids.get(`${r.bid_no}-${r.bid_ord}`)?.state === 'done' && !r.award_method && !ids.get(`${r.bid_no}-${r.bid_ord}`)?.method && !todo.includes(r) && (!focus || focus.test(r)))
    .sort(byOrder).slice(0, Math.max(0, Math.min(200, o.maxInfo ?? maxDetail)));
  const res = await runDetail({ key, st, errors, t0, deadline, workers: Math.max(1, Math.min(8, o.concurrency ?? 4)), quota }, todo.map(item), infoTodo.map(item));
  await flushDataGoUse();
  // 남은 양(데스크톱 12/09 ④) = 이번 목록에서 참가 2곳 이상인데 아직 상세가 없는 줄(이미 받은 줄은 빠짐 · focus 'fit' 이면 관련 공고만)
  const remainingByCat = Object.fromEntries(cats.map((c) => [c, 0])); for (const r of want) remainingByCat[r.cat]++;
  for (const [c, n] of Object.entries(res.doneByCat)) remainingByCat[c] -= n;
  return { ...summary, saved: ids.size, detail: { asked: todo.length, done: res.done, empty: res.empty, failed: res.failed, left: res.left, alreadyDone: multi.length - notDone.length, remaining: want.length - res.done, remainingByCat,
    doneByCat: res.doneByCat, mixedRedo: mixedIds.size, focus: focus ? 'fit' : 'all', skipped: notDone.length - want.length, quotaLeft: res.quotaLeft }, info: res.info, calls: st.calls, codes: st.codes, quota: [...quota.hit], ms: Date.now() - t0 };
}

type Item = BidResultRow & { id: number; method: string | null };
/** 상세(개찰 완료·예비가격) 받기 + 낙찰 방법이 빈 줄 공고 조회 — 하루 담기·날짜 상관없는 상세 받기가 같이 씀 */
async function runDetail(c: { key: string; st: DataGoStats; errors: string[]; t0: number; deadline: number; workers: number; quota: Quota }, todo: Item[], infoTodo: Item[]) {
  const { key, st, errors, t0, deadline, quota } = c; const sql = db();
  // 분류·재입찰이 여럿인 공고는 상세를 한 번만 받아 나눠 씀
  const fetched = new Map<string, Promise<[any[], any[]]>>();
  const fetchFor = (r: Item) => { const k = `${r.bid_no}-${r.base_ord}`; let p = fetched.get(k);
    if (!p) { const q = { bidNtceNo: r.bid_no, bidNtceOrd: r.base_ord };
      p = Promise.all([pagedList(quota, key, OPENG_COMPT, q, st), pagedList(quota, key, AWARD_PRICE_DETAIL[r.cat as keyof typeof AWARD_PRICE_DETAIL], { inqryDiv: '2', ...q }, st, 1)]).then(([a, b]) => [a.list, b.list] as [any[], any[]]);
      fetched.set(k, p); }
    return p; };
  const notices = new Map<string, Promise<any | null>>();
  const noticeFor = (r: Item) => { const k = `${r.bid_no}-${r.base_ord}`; let p = notices.get(k);
    if (!p) { p = pagedList(quota, key, NOTICE_OP[r.cat], { inqryDiv: '2', bidNtceNo: r.bid_no }, st, 1)
      .then((x) => { const mine = x.list.filter((it) => s(it?.bidNtceNo) === r.bid_no); return mine.find((it) => s(it?.bidNtceOrd) === r.base_ord) ?? mine[mine.length - 1] ?? null; })
      .catch((e) => { if (e instanceof QuotaStop) return null; if (errors.length < 5) errors.push(`공고 ${r.bid_no}: ${(e instanceof Error ? e.message : String(e)).split(key).join('***').slice(0, 120)}`); return null; });
      notices.set(k, p); }
    return p; };
  const info = { asked: 0, filled: 0, notFound: 0, quota: 0 };
  /** 공고 조회로 낙찰 방법·추정가격·낙찰하한율·참가 제한 지역 채움(빈 칸만) */
  const fillNotice = async (r: Item) => {
    if (quota.stopped.has(opKey(NOTICE_OP[r.cat]))) { info.quota++; return; }
    info.asked++; const it = await noticeFor(r); if (!it) { if (quota.stopped.has(opKey(NOTICE_OP[r.cat]))) { info.asked--; info.quota++; } else info.notFound++; return; }
    const m = first(it, 'sucsfbidMthdNm'), est = numText(first(it, 'presmptPrce')), low = numText(first(it, 'sucsfbidLwltRate')), rg = first(it, 'prtcptLmtRgnNm');
    await sql`update sales_bid_results set award_method = coalesce(award_method, ${m}), estimated_amount = coalesce(estimated_amount, ${est}::numeric), lower_rate = coalesce(lower_rate, ${low}::numeric),
      region = coalesce(region, ${sidoIn(rg)}) where id = ${r.id}`;
    if (m || est || low) info.filled++; else info.notFound++;
  };
  let done = 0, empty = 0, failed = 0, left = 0, quotaLeft = 0; const doneByCat: Record<string, number> = {};
  const one = async (r: Item) => {
    if (Date.now() - t0 > deadline) { left++; return; }
    const id = r.id;
    try {
      const [bl, pl] = await fetchFor(r); if (!r.award_method && !r.method) await fillNotice(r).catch(() => { info.notFound++; });
      const b = bidLines(bl.filter((x) => sameLot(x, r))); const p = priceLines(pl.filter((x) => sameLot(x, r)));
      if (!b.length && !p.prices.length) { empty++; await sql`update sales_bid_results set detail_state = 'empty', fetched_at = now() where id = ${id}`; return; }
      const top = b.filter((x) => x.rank != null).sort((x, y) => x.rank! - y.rank!)[0] ?? null;
      await sql.begin(async (tx) => {
        await tx`delete from sales_bid_result_bids where result_id = ${id}`; await tx`delete from sales_bid_result_prices where result_id = ${id}`;
        if (b.length) await tx`insert into sales_bid_result_bids ${tx(b.map((x) => ({ result_id: id, ...x })) as never)}`;
        if (p.prices.length) await tx`insert into sales_bid_result_prices ${tx(p.prices.map((x) => ({ result_id: id, ...x })) as never)}`;
        await tx`update sales_bid_results set base_amount = coalesce(${p.base}::numeric, base_amount), planned_price = coalesce(${p.planned}::numeric, planned_price),
          assessed_rate = coalesce(${rate(p.planned, p.base)}::numeric, assessed_rate), winner_amount = coalesce(${top?.amount ?? null}::numeric, winner_amount),
          winner_rate = coalesce(${top?.rate ?? rate(top?.amount ?? null, p.planned)}::numeric, winner_rate), detail_state = 'done', fetched_at = now() where id = ${id}`;
      });
      done++; doneByCat[r.cat] = (doneByCat[r.cat] ?? 0) + 1;
    } catch (e) {
      if (e instanceof QuotaStop) { left++; quotaLeft++; return; } // 오늘 한도 끝 — 상태는 그대로(내일 이어 받기)
      failed++; if (errors.length < 5) errors.push(`${r.bid_no}: ${(e instanceof Error ? e.message : String(e)).split(key).join('***').slice(0, 150)}`);
      await sql`update sales_bid_results set detail_state = 'error', fetched_at = now() where id = ${id}`.catch(() => {});
    }
  };
  const queue = [...todo];
  await Promise.all(Array.from({ length: c.workers }, async () => { for (let r = queue.shift(); r; r = queue.shift()) await one(r); }));
  const iq = [...infoTodo];
  await Promise.all(Array.from({ length: c.workers }, async () => { for (let r = iq.shift(); r; r = iq.shift()) { if (Date.now() - t0 > deadline) continue; await fillNotice(r).catch(() => { info.notFound++; }); } }));
  return { done, empty, failed, left, quotaLeft, doneByCat, info };
}

/** 데스크톱 12/09 3차 ③: '관련 공고' = 제목에 영업 검색어(공용 G2B·공공 위탁 낱말 + 입찰을 켠 회사의 맞춤 낱말)가 든 공고. 띄어쓰기·대소문자 무시 */
export async function bidFocus() {
  const extra = await tenantSearchWords([...G2B_WORDS, ...PUB_WORDS], { max: 400 }).catch(() => ({ words: [] as string[] }));
  const words = [...new Set([...G2B_WORDS, ...PUB_WORDS, ...extra.words].map(normText).filter((w) => w.length >= 2))];
  return { words, test: (title: string | null) => { const t = normText(title ?? ''); return !!t && words.some((w) => t.includes(w)); } };
}
const relSql = (pats: string[] | null) => (pats ? db()`upper(regexp_replace(coalesce(r.title, ''), '\\s+', '', 'g')) like any(${pats}::text[])` : db()`true`);

// B2 2부(데스크톱 12/09 3차 ③ · 하루 한도 기능당 1,000회): 상세를 받을 '관련 공고'를 더 좁힘 — 업종 낱말·금액대·지역. app_settings 'bid_results_scope'
// 목록 한 줄은 그대로 모두 담고(비슷한 공고 세기에 씀), 상세(투찰·예비가격)·공고 조회만 이 범위 안에서. auto = 정기 실행(tick)이 하루 한도 안에서 이어 받기
export const BID_SIDO = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'] as const;
export type BidScope = { auto: boolean; cats: string[]; words: string[]; minAmount: number | null; maxAmount: number | null; regions: string[]; unknownRegion: boolean; unknownAmount: boolean; budget: number };
export const BID_SCOPE_DEFAULT: BidScope = { auto: false, cats: ['용역'], words: [], minAmount: null, maxAmount: null, regions: [], unknownRegion: true, unknownAmount: true, budget: 700 };
export async function bidScopeGet(): Promise<BidScope> {
  const [r] = await db()<{ value: Partial<BidScope> }[]>`select value from app_settings where key = 'bid_results_scope'`;
  return { ...BID_SCOPE_DEFAULT, ...(r?.value ?? {}) };
}
export async function bidScopeSet(p: Partial<BidScope>) {
  const v: BidScope = { ...(await bidScopeGet()), ...Object.fromEntries(Object.entries(p).filter(([, x]) => x !== undefined)) };
  v.words = [...new Set(v.words.map((w) => w.trim()).filter((w) => normText(w).length >= 2))].slice(0, 50);
  v.regions = BID_SIDO.filter((x) => v.regions.includes(x)); v.cats = CATS.filter((x) => v.cats.includes(x)); if (!v.cats.length) v.cats = ['용역'];
  await db()`insert into app_settings (key, value) values ('bid_results_scope', ${db().json(v as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return v;
}
const amountOf = (r: { estimated_amount?: string | null; winner_amount?: string | null }) => { const t = r.estimated_amount ?? r.winner_amount; return t == null ? null : Number(t); };
/** 상세를 받을 공고인지 — 제목(업종 낱말이 있으면 그것만, 없으면 영업 검색어) + 금액(추정가격, 없으면 낙찰금액) + 지역(시·도). 모르는 금액·지역은 설정대로 */
export async function bidDetailScope() {
  const sc = await bidScopeGet();
  const words = sc.words.length ? [...new Set(sc.words.map(normText).filter((w) => w.length >= 2))] : (await bidFocus()).words;
  const amtOk = (a: number | null) => (a == null || !Number.isFinite(a) ? sc.unknownAmount || (sc.minAmount == null && sc.maxAmount == null) : (sc.minAmount == null || a >= sc.minAmount) && (sc.maxAmount == null || a <= sc.maxAmount));
  const rgOk = (g: string | null) => { if (!sc.regions.length) return true; const x = g ? (sidoIn(g) ?? g) : null; return x == null ? sc.unknownRegion : sc.regions.includes(x); };
  const test = (r: { title: string | null; region?: string | null; estimated_amount?: string | null; winner_amount?: string | null }) => {
    const t = normText(r.title ?? ''); return !!t && words.some((w) => t.includes(w)) && amtOk(amountOf(r)) && rgOk(r.region ?? null); };
  // 같은 뜻을 SQL 로(표에 담긴 줄) — 지역은 짧은 이름·긴 이름(서울특별시 등) 모두
  const regionNames = sc.regions.length ? [...sc.regions, ...Object.entries(SIDO_ALIASES).filter(([, s]) => sc.regions.includes(s)).map(([l]) => l)] : [];
  const where = () => { const q = db(); const amt = q`coalesce(r.estimated_amount, r.winner_amount)`; const ranged = sc.minAmount != null || sc.maxAmount != null;
    return q`(${relSql(likePatterns(words))}) and (${!ranged} or (case when ${amt} is null then ${sc.unknownAmount} else (${sc.minAmount}::numeric is null or ${amt} >= ${sc.minAmount}::numeric) and (${sc.maxAmount}::numeric is null or ${amt} <= ${sc.maxAmount}::numeric) end))
      and (${!regionNames.length} or (case when r.region is null then ${sc.unknownRegion} else r.region = any(${regionNames}::text[]) end))`; };
  return { scope: sc, words, test, where };
}
/** 투찰 줄이 참가 수보다 많은 줄(분류 나누기 전에 받아 다른 분류 투찰이 섞였을 수 있음) */
const mixedSql = () => db()`r.detail_state = 'done' and r.bidders is not null and (select count(*) from sales_bid_result_bids b where b.result_id = r.id) > r.bidders`;

/** 데스크톱 12/09 3차 ①②: 날짜와 상관없이 — 섞인 줄 다시 받기 → 상세를 기다리는 관련 공고(최근 개찰 먼저) → 상세는 있는데 낙찰 방법이 빈 관련 줄 공고 조회.
 *  dryRun(기본)이면 세기만. 하루 담기(awards·awardsBackfill)는 그날 줄만 보므로, 앞서 담은 날의 빈칸은 이것으로 채움 */
export async function detailPendingBidResults(o: { cats?: string[]; focus?: 'fit' | 'all'; maxDetail?: number; maxInfo?: number; concurrency?: number; deadlineMs?: number; dryRun?: boolean }) {
  const key = dataGoKey(); const t0 = Date.now(); const dryRun = o.dryRun !== false; const sql = db();
  const cats = (o.cats?.length ? o.cats : [...CATS]).filter((c) => (CATS as readonly string[]).includes(c));
  const focus = o.focus === 'all' ? null : await bidDetailScope(); const rel = focus ? focus.where() : sql`true`;
  const [n] = await sql<{ mixed: number; waiting: number; skipped: number; noMethod: number }[]>`select count(*) filter (where ${mixedSql()})::int as mixed,
    count(*) filter (where r.bidders >= 2 and r.detail_state in ('wait', 'error') and ${rel})::int as waiting,
    count(*) filter (where r.bidders >= 2 and r.detail_state in ('wait', 'error') and not (${rel}))::int as skipped,
    count(*) filter (where r.detail_state = 'done' and r.award_method is null and ${rel})::int as "noMethod" from sales_bid_results r where r.cat = any(${cats})`;
  const before = { mixed: n.mixed, waiting: n.waiting, skipped: n.skipped, noMethod: n.noMethod };
  if (dryRun) return { dryRun, cats, focus: focus ? 'fit' : 'all', before };
  if (!key) return { dryRun, cats, error: 'DATA_GO_KR_SERVICE_KEY 미설정' };
  const maxDetail = Math.max(0, Math.min(200, o.maxDetail ?? 40)); const maxInfo = Math.max(0, Math.min(200, o.maxInfo ?? maxDetail));
  const mixed = (await sql<{ id: number }[]>`update sales_bid_results r set detail_state = 'wait' where r.cat = any(${cats}) and ${mixedSql()} returning r.id`).map((x) => Number(x.id));
  type Db = { id: number; bid_no: string; bid_ord: string; bid_clsfc: string | null; rbid_no: string | null; cat: string; title: string | null; award_method: string | null; bidders: number | null };
  const pend = await sql<Db[]>`select r.id, r.bid_no, r.bid_ord, r.bid_clsfc, r.rbid_no, r.cat, r.title, r.award_method, r.bidders from sales_bid_results r
    where r.cat = any(${cats}) and r.bidders >= 2 and r.detail_state in ('wait', 'error') and (r.id = any(${mixed}) or ${rel})
    order by (r.id = any(${mixed})) desc, array_position(${cats}::text[], r.cat), r.opened_at desc nulls last, r.bidders desc limit ${maxDetail}`;
  const inf = await sql<Db[]>`select r.id, r.bid_no, r.bid_ord, r.bid_clsfc, r.rbid_no, r.cat, r.title, r.award_method, r.bidders from sales_bid_results r
    where r.cat = any(${cats}) and r.detail_state = 'done' and r.award_method is null and ${rel}
    order by array_position(${cats}::text[], r.cat), r.opened_at desc nulls last, r.bidders desc limit ${maxInfo}`;
  const item = (x: Db): Item => ({ bid_no: x.bid_no, bid_ord: x.bid_ord, base_ord: x.bid_ord.split('-')[0], bid_clsfc: x.bid_clsfc, rbid_no: x.rbid_no, cat: x.cat, title: x.title, agency: null, demand_agency: null, opened_at: null,
    award_method: x.award_method, region: null, bidders: x.bidders, estimated_amount: null, lower_rate: null, winner_amount: null, winner_rate: null, id: Number(x.id), method: x.award_method });
  const st: DataGoStats = { calls: 0, codes: {}, total: 0, raw: 0 }; const errors: string[] = []; const quota = await quotaOf();
  const res = await runDetail({ key, st, errors, t0, deadline: o.deadlineMs ?? 45000, workers: Math.max(1, Math.min(8, o.concurrency ?? 4)), quota }, pend.map(item), inf.map(item));
  await flushDataGoUse();
  return { dryRun, cats, focus: focus ? 'fit' : 'all', before, mixedRedo: mixed.length, detail: { asked: pend.length, done: res.done, empty: res.empty, failed: res.failed, left: res.left, doneByCat: res.doneByCat,
    remaining: Math.max(0, before.waiting + mixed.length - res.done), quotaLeft: res.quotaLeft }, info: res.info, calls: st.calls, codes: st.codes, quota: [...quota.hit], errors, ms: Date.now() - t0 };
}

/** 표에 담긴 양 — 갈래별 줄 수·상세 받은 수·칸이 찬 수(데스크톱 12/09: 낙찰 방법·사정률 등이 실제로 채워졌는지)·가장 이른/늦은 개찰일
 *  데스크톱 12/09 3차: mixed = 날짜 상관없이 투찰 줄이 참가 수보다 많은 줄 · fitWaiting/otherWaiting = 상세를 기다리는 관련/그 밖 공고 · methods = 낙찰 방법 값별 줄 수 */
export async function bidResultsCounts() {
  const sql = db();
  const [b] = await sql<{ value: any }[]>`select value from app_settings where key = 'bid_results_backfill'`;
  const scope = await bidDetailScope(); const rel = scope.where();
  const byCat = await sql<{ cat: string | null; rows: number; done: number; multi: number; waiting: number; lots: number; noMethod: number; noRegion: number; estimated: number; assessed: number; lowerRate: number; winnerRate: number; first: string | null; last: string | null;
    mixed: number; fitWaiting: number; otherWaiting: number }[]>`select r.cat,
    count(*)::int as rows, count(*) filter (where r.detail_state = 'done')::int as done, count(*) filter (where r.bidders >= 2)::int as multi,
    count(*) filter (where r.bidders >= 2 and r.detail_state is distinct from 'done')::int as waiting, count(*) filter (where r.bid_ord like '%-%')::int as lots,
    count(*) filter (where r.award_method is null)::int as "noMethod", count(*) filter (where r.region is null)::int as "noRegion",
    count(r.estimated_amount)::int as estimated, count(r.assessed_rate)::int as assessed, count(r.lower_rate)::int as "lowerRate", count(r.winner_rate)::int as "winnerRate",
    min(r.opened_at)::text as first, max(r.opened_at)::text as last, count(*) filter (where ${mixedSql()})::int as mixed,
    count(*) filter (where r.bidders >= 2 and r.detail_state in ('wait', 'error') and ${rel})::int as "fitWaiting",
    count(*) filter (where r.bidders >= 2 and r.detail_state in ('wait', 'error') and not (${rel}))::int as "otherWaiting"
    from sales_bid_results r group by r.cat order by r.cat`;
  const methods = await sql<{ cat: string | null; method: string | null; rows: number; done: number }[]>`select cat, award_method as method, count(*)::int as rows, count(*) filter (where detail_state = 'done')::int as done
    from sales_bid_results group by cat, award_method order by cat, rows desc, method`;
  return { byCat, methods, backfill: b?.value ?? null, scope: scope.scope, today: await dataGoUseToday() };
}

/** B2 이어 받기(데스크톱 12/09 2차 ③ 권고: 개찰일 기준이라 하루가 하루로 끝남) — 운영자가 부를 때마다 '다음 날' 하루를 담고, 그날 상세가 다 끝나면 하루 앞(평일만)으로.
 *  시작은 어제(한국 시간) · 앞으로 갈 끝은 untilDay(기본 3년 전). 상태는 app_settings 'bid_results_backfill'. 정기 실행은 하루 호출 한도 확인 뒤(데스크톱·대표) */
export async function backfillBidResults(o: { cats?: string[]; maxDetail?: number; maxInfo?: number; concurrency?: number; untilDay?: string; dryRun?: boolean; focus?: 'fit' | 'all' }) {
  const sql = db(); const fmtD = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d).replace(/-/g, '');
  const [st] = await sql<{ value: any }[]>`select value from app_settings where key = 'bid_results_backfill'`;
  const prevDay = (d: string) => { let t = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T12:00:00+09:00`);
    for (;;) { t = new Date(t.getTime() - 864e5); const w = t.getUTCDay(); if (w !== 0 && w !== 6) return fmtD(t); } };
  const until = o.untilDay && /^\d{8}$/.test(o.untilDay) ? o.untilDay : fmtD(new Date(Date.now() - 3 * 365 * 864e5));
  const day: string = st?.value?.next ?? prevDay(fmtD(new Date()));
  if (day < until) return { done: true, day, until, note: '끝 날짜까지 다 담음' };
  // 데스크톱 12/09: 오늘 목록·개찰 완료 조회 한도를 이미 넘겼으면 부르지 않고 내일 이어 받음
  const listOps = AWARD_RESULT_LISTS.filter(([, c]) => (o.cats ?? ['용역']).includes(c)).map(([op]) => opKey(op));
  const lim = (await dataGoUseToday()).limited.filter((x) => [...listOps, opKey(OPENG_COMPT)].includes(x));
  if (o.dryRun !== true && lim.length) return { day, until, stopped: 'quota' as const, limited: lim, note: '오늘 호출 한도를 다 써서 내일(한국 시간 0시 뒤) 이어 받음' };
  const r = await saveBidResultsDay({ day, by: 'opened', dryRun: o.dryRun === true ? true : false, cats: o.cats ?? ['용역'], maxDetail: o.maxDetail, maxInfo: o.maxInfo, concurrency: o.concurrency, focus: o.focus ?? 'fit' });
  if (r.dryRun || 'error' in r) return { day, until, result: r };
  if ((r as any).stopped === 'quota') return { day, until, stopped: 'quota' as const, result: r, note: '오늘 호출 한도를 다 써서 내일 이어 받음(이 날짜 그대로)' };
  const d = (r as any).detail; const finished = d.remaining <= 0 && d.left === 0 && d.failed === 0 && !(r as any).errors?.length;
  const next = finished ? prevDay(day) : day;
  const value = { next, until, last: { day, at: new Date().toISOString(), rows: (r as any).rows, multi: (r as any).multi, done: d.done, remaining: d.remaining, skipped: d.skipped, focus: d.focus, info: (r as any).info, calls: (r as any).calls, quota: (r as any).quota }, days: (st?.value?.days ?? 0) + (finished ? 1 : 0) };
  await sql`insert into app_settings (key, value) values ('bid_results_backfill', ${sql.json(value as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return { day, until, finished, next, ...(d.quotaLeft ? { stopped: 'quota' as const, note: '오늘 호출 한도를 다 써서 남은 상세는 내일 이어 받음' } : {}), result: r };
}

/** B2 2부(데스크톱 12/09 3차 ③): 서버 정기 실행 — 범위 설정의 auto 가 켜져 있을 때만, 한국 시간 1시 뒤 한 번에 하루치 한 조각(45초)씩 이어 받기.
 *  이 일이 부르는 기능 중 하나라도 오늘 budget 회(기본 700 — 한도 1,000 중 영업 공고 수집 몫을 남김)를 넘었거나 한도 넘김이면 내일로. 응답 뒤에 돌림(runLater) */
export async function bidResultsTick(now = new Date()) {
  const sc = await bidScopeGet(); if (!sc.auto) return 'off';
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', hourCycle: 'h23' }).format(now));
  if (hour < 1) return 'wait';
  const [st] = await db()<{ value: any }[]>`select value from app_settings where key = 'bid_results_backfill'`;
  if (st?.value?.next && st.value.until && st.value.next < st.value.until) return 'done';
  const ops = new Set([...AWARD_RESULT_LISTS.filter(([, c]) => sc.cats.includes(c)).map(([op]) => op), OPENG_COMPT, ...sc.cats.map((c) => AWARD_PRICE_DETAIL[c as keyof typeof AWARD_PRICE_DETAIL]), ...sc.cats.map((c) => NOTICE_OP[c])].map(opKey));
  const use = await dataGoUseToday();
  const over = use.ops.filter((x) => ops.has(x.op) && x.calls >= sc.budget).map((x) => x.op); const lim = use.limited.filter((x) => ops.has(x));
  if (over.length || lim.length) return { stopped: lim.length ? 'quota' : 'budget', ops: [...lim, ...over] };
  const { runLater, withLock } = await import('../later');
  return runLater('bidResultsBackfill', () => withLock('bid_results_backfill', () => backfillBidResults({ cats: sc.cats, focus: 'fit' })));
}
