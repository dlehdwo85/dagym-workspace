// B1 2부(MKT_START_BIDPRICE_DESIGN 2절): 나라장터 개찰 결과를 낙찰 결과 표(db/migrations/322)에 담음 — 하루 단위.
// 개찰결과 목록(용역·물품·공사) 전부를 한 줄씩 담고, 참가 2곳 이상인 공고만 개찰 완료(업체별 투찰)·예비가격 상세를 받음(하루 한도 아끼기).
// 업체 이름·대표자·사업자번호·연락처는 담지 않음(투찰률 분포 계산에만 씀). 비용 0원(공공데이터 무료 · AI 안 씀).
import { db } from '../db';
import { dataGoKey } from './collect';
import { AWARD_PRICE_DETAIL, AWARD_RESULT_LISTS, pagedList, type DataGoStats } from './collectors/g2b';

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

export type BidResultRow = { bid_no: string; bid_ord: string; cat: string; title: string | null; agency: string | null; demand_agency: string | null; opened_at: string | null;
  award_method: string | null; region: string | null; bidders: number | null; estimated_amount: string | null; lower_rate: string | null; winner_amount: string | null; winner_rate: string | null };
/** 개찰결과 목록 한 줄 → 표 한 줄(상세 전) */
export function resultRow(it: any, cat: string): BidResultRow | null {
  const no = s(it?.bidNtceNo); if (!no) return null;
  return { bid_no: no, bid_ord: s(it.bidNtceOrd) ?? '000', cat, title: first(it, 'bidNtceNm'), agency: first(it, 'ntceInsttNm'), demand_agency: first(it, 'dminsttNm'), opened_at: kst(first(it, 'opengDt', 'rlOpengDt')),
    award_method: first(it, 'sucsfbidMthdNm'), region: first(it, 'prtcptLmtRgnNm', 'rgnNm'), bidders: intOf(it.prtcptCnum), estimated_amount: numText(first(it, 'presmptPrce')),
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

type DayOpts = { day: string; dryRun?: boolean; maxDetail?: number; deadlineMs?: number };
/** 하루치 개찰 결과 담기. dryRun(기본) 이면 받기만 하고 세어 돌려줌(저장 안 함 · 상세는 받지 않음) */
export async function saveBidResultsDay(o: DayOpts) {
  const key = dataGoKey(); const t0 = Date.now(); const dryRun = o.dryRun !== false; const maxDetail = Math.max(0, Math.min(200, o.maxDetail ?? 40)); const deadline = o.deadlineMs ?? 45000;
  if (!key) return { day: o.day, dryRun, error: 'DATA_GO_KR_SERVICE_KEY 미설정' };
  if (!/^\d{8}$/.test(o.day)) return { day: o.day, dryRun, error: '날짜는 YYYYMMDD' };
  const st: DataGoStats = { calls: 0, codes: {}, total: 0, raw: 0 }; const errors: string[] = [];
  const lists = await Promise.all(AWARD_RESULT_LISTS.map(async ([op, cat]) => {
    try { const r = await pagedList(key, op, { inqryDiv: '1', inqryBgnDt: `${o.day}0000`, inqryEndDt: `${o.day}2359` }, st); return { cat, total: r.total, rows: r.list.map((x) => resultRow(x, cat)).filter((x): x is BidResultRow => !!x) }; }
    catch (e) { errors.push(`${cat}: ${(e instanceof Error ? e.message : String(e)).split(key).join('***').slice(0, 150)}`); return { cat, total: 0, rows: [] as BidResultRow[] }; }
  }));
  // 같은 공고 번호가 두 번 오면 참가 수가 많은 줄
  const byKey = new Map<string, BidResultRow>();
  for (const l of lists) for (const r of l.rows) { const k = `${r.bid_no}-${r.bid_ord}`; const had = byKey.get(k); if (!had || (r.bidders ?? 0) > (had.bidders ?? 0)) byKey.set(k, r); }
  const rows = [...byKey.values()];
  const multi = rows.filter((r) => (r.bidders ?? 0) >= 2);
  const summary = { day: o.day, dryRun, calls: st.calls, codes: st.codes, errors, byCat: Object.fromEntries(lists.map((l) => [l.cat, { total: l.total, rows: l.rows.length, multi: l.rows.filter((r) => (r.bidders ?? 0) >= 2).length }])),
    rows: rows.length, multi: multi.length, bidders10: rows.filter((r) => (r.bidders ?? 0) >= 10).length };
  if (dryRun) return summary;

  const sql = db();
  // 목록에 낙찰 방법이 없으면 이미 받아 둔 공고(영업 DB)의 낙찰 방법·지역으로 채움
  const ext = rows.filter((r) => !r.award_method || !r.region).map((r) => `${r.bid_no}-${r.bid_ord}`);
  const known = new Map<string, { m: string | null; g: string | null }>();
  for (let i = 0; i < ext.length; i += 500) {
    const got = await sql<{ e: string; m: string | null; g: string | null }[]>`select row->>'source_external_id' as e, row->>'award_method' as m, row->>'region' as g from sales_src_rows
      where scope = 'global' and tbl = 'procurement_notices' and row->>'source_type' = 'g2b_bid' and row->>'source_external_id' = any(${ext.slice(i, i + 500)})`;
    for (const x of got) known.set(x.e, { m: x.m, g: x.g });
  }
  for (const r of rows) { const k = known.get(`${r.bid_no}-${r.bid_ord}`); if (k) { r.award_method ??= k.m; r.region ??= k.g; } }
  // 한 줄씩 담기 — 이미 상세를 받은 줄(done)은 상태를 지키고, 참가 1곳은 one
  const ids = new Map<string, { id: number; state: string | null }>();
  for (let i = 0; i < rows.length; i += 300) {
    const chunk = rows.slice(i, i + 300).map((r) => ({ source: 'g2b', ...r, detail_state: (r.bidders ?? 0) >= 2 ? 'wait' : 'one', fetched_at: new Date() }));
    const got = await sql<{ id: number; bid_no: string; bid_ord: string; detail_state: string | null }[]>`insert into sales_bid_results ${sql(chunk as never)}
      on conflict (source, bid_no, bid_ord) do update set cat = excluded.cat, title = coalesce(excluded.title, sales_bid_results.title), agency = coalesce(excluded.agency, sales_bid_results.agency),
        demand_agency = coalesce(excluded.demand_agency, sales_bid_results.demand_agency), opened_at = coalesce(excluded.opened_at, sales_bid_results.opened_at),
        award_method = coalesce(excluded.award_method, sales_bid_results.award_method), region = coalesce(excluded.region, sales_bid_results.region), bidders = coalesce(excluded.bidders, sales_bid_results.bidders),
        estimated_amount = coalesce(excluded.estimated_amount, sales_bid_results.estimated_amount), lower_rate = coalesce(excluded.lower_rate, sales_bid_results.lower_rate),
        winner_amount = coalesce(sales_bid_results.winner_amount, excluded.winner_amount), winner_rate = coalesce(sales_bid_results.winner_rate, excluded.winner_rate),
        detail_state = case when sales_bid_results.detail_state = 'done' then 'done' else excluded.detail_state end, fetched_at = excluded.fetched_at
      returning id, bid_no, bid_ord, detail_state`;
    for (const g of got) ids.set(`${g.bid_no}-${g.bid_ord}`, { id: Number(g.id), state: g.detail_state });
  }
  // 상세: 참가 많은 공고부터, 아직 안 받은 줄만, maxDetail 건·시간 안에서
  const todo = multi.filter((r) => ids.get(`${r.bid_no}-${r.bid_ord}`)?.state !== 'done').sort((a, b) => (b.bidders ?? 0) - (a.bidders ?? 0)).slice(0, maxDetail);
  let done = 0, empty = 0, failed = 0, left = 0;
  for (const r of todo) {
    if (Date.now() - t0 > deadline) { left++; continue; }
    const id = ids.get(`${r.bid_no}-${r.bid_ord}`)!.id; const q = { bidNtceNo: r.bid_no, bidNtceOrd: r.bid_ord };
    try {
      const [bids, prices] = await Promise.all([pagedList(key, 'as/ScsbidInfoService/getOpengResultListInfoOpengCompt', q, st),
        pagedList(key, AWARD_PRICE_DETAIL[r.cat as keyof typeof AWARD_PRICE_DETAIL], { inqryDiv: '2', ...q }, st, 1)]);
      const b = bidLines(bids.list); const p = priceLines(prices.list);
      if (!b.length && !p.prices.length) { empty++; await sql`update sales_bid_results set detail_state = 'empty', fetched_at = now() where id = ${id}`; continue; }
      const top = b.filter((x) => x.rank != null).sort((x, y) => x.rank! - y.rank!)[0] ?? null;
      await sql.begin(async (tx) => {
        await tx`delete from sales_bid_result_bids where result_id = ${id}`; await tx`delete from sales_bid_result_prices where result_id = ${id}`;
        if (b.length) await tx`insert into sales_bid_result_bids ${tx(b.map((x) => ({ result_id: id, ...x })) as never)}`;
        if (p.prices.length) await tx`insert into sales_bid_result_prices ${tx(p.prices.map((x) => ({ result_id: id, ...x })) as never)}`;
        await tx`update sales_bid_results set base_amount = coalesce(${p.base}::numeric, base_amount), planned_price = coalesce(${p.planned}::numeric, planned_price),
          assessed_rate = coalesce(${rate(p.planned, p.base)}::numeric, assessed_rate), winner_amount = coalesce(${top?.amount ?? null}::numeric, winner_amount),
          winner_rate = coalesce(${top?.rate ?? rate(top?.amount ?? null, p.planned)}::numeric, winner_rate), detail_state = 'done', fetched_at = now() where id = ${id}`;
      });
      done++;
    } catch (e) {
      failed++; if (errors.length < 5) errors.push(`${r.bid_no}: ${(e instanceof Error ? e.message : String(e)).split(key).join('***').slice(0, 150)}`);
      await sql`update sales_bid_results set detail_state = 'error', fetched_at = now() where id = ${id}`.catch(() => {});
    }
  }
  return { ...summary, saved: ids.size, detail: { asked: todo.length, done, empty, failed, left, waiting: multi.length - todo.length }, calls: st.calls, codes: st.codes, ms: Date.now() - t0 };
}

/** 표에 담긴 양 — 갈래별 줄 수·상세 받은 수·가장 이른/늦은 개찰일 */
export async function bidResultsCounts() {
  const r = await db()<{ cat: string | null; rows: number; done: number; multi: number; first: string | null; last: string | null }[]>`select cat, count(*)::int as rows, count(*) filter (where detail_state = 'done')::int as done,
    count(*) filter (where bidders >= 2)::int as multi, min(opened_at)::text as first, max(opened_at)::text as last from sales_bid_results group by cat order by cat`;
  return r;
}
