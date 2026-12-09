// B3(설계 2-4): 공고 상세 '비슷한 과거 공고 n건' 상자 · 카드 한 줄 — 낙찰 결과 표(sales_bid_results, 나라장터 공용 자료)에서 계산. 비용 0원(AI 안 씀).
import { db } from '../db';
import { forbidden, notFound } from '../errors';
import { assertSpace } from '../spaces';
import { type SessionUser, tenantOf } from '../types';
import { salesBidsOn } from './options';
import { PRICE_NOTE, priceRef, type PastRow, type Target } from './bidPriceCalc';
import { g2bBidUrl } from './sourceLink';

const CATS = ['용역', '물품', '공사'];
const pick = (r: Record<string, unknown>, ...ks: string[]) => { for (const k of ks) { const v = r?.[k]; if (v != null && String(v).trim() !== '') return String(v).trim(); } return null; };
/** 공고 줄 → 계산 대상(나라장터 입찰 공고만 — 사전규격·K-apt 등은 낙찰 결과 표가 없음) */
export function targetOf(row: Record<string, unknown>): Target | null {
  if (String(row?.source_type ?? '') !== 'g2b_bid') return null;
  const cat = pick(row, 'bid_category', 'notice_type'); if (!cat || !CATS.includes(cat)) return null;
  return { cat, method: pick(row, 'award_method'), amount: pick(row, 'estimated_amount', 'presumed_price', 'budget_amount'), region: pick(row, 'region'), agency: pick(row, 'demand_agency', 'issuer'), title: pick(row, 'title', 'notice_title', 'bid_name') };
}

/** 최근 3년 · 참가 2곳 이상 · 낙찰률 있음 · 분류가 섞인 예전 상세(투찰 줄 > 참가 수)는 뺌 — 분류마다 금액대 안의 줄만 */
async function pastRows(cats: string[], lo: number | null, hi: number | null) {
  if (!cats.length) return [] as PastRow[];
  const sql = db();
  return sql<PastRow[]>`select r.id, r.bid_no, r.bid_ord, r.title, r.cat, r.award_method, r.region, r.demand_agency, r.agency, r.opened_at, r.bidders, r.estimated_amount, r.base_amount, r.planned_price, r.assessed_rate, r.lower_rate, r.winner_amount, r.winner_rate
    from sales_bid_results r where r.cat = any(${cats}) and r.opened_at >= now() - interval '3 years' and r.bidders >= 2 and r.winner_rate is not null
      and (${lo}::numeric is null or coalesce(r.estimated_amount, r.planned_price, r.winner_amount / nullif(r.winner_rate, 0) * 100) between ${lo}::numeric and ${hi}::numeric)
      and not (r.detail_state = 'done' and (select count(*) from sales_bid_result_bids b where b.result_id = r.id) > r.bidders)
    order by r.opened_at desc limit 20000`;
}

async function guard(u: SessionUser) {
  await assertSpace(u, 'sales'); if (!(await salesBidsOn(tenantOf(u)))) throw forbidden('입찰·공고를 쓰지 않는 회사입니다');
}
async function noticeRows(ids: string[]) {
  return db()<{ id: string; row: Record<string, unknown> }[]>`select src_id as id, row from sales_src_rows where scope = 'global' and tbl = 'procurement_notices' and src_id = any(${ids}) and not gone`;
}

/** 공고 한 건 — 상세 상자 */
export async function bidPriceOne(u: SessionUser, id: string) {
  await guard(u);
  const [n] = await noticeRows([id]); if (!n) throw notFound('공고를 찾을 수 없습니다');
  const t = targetOf(n.row); if (!t) return { ref: null, note: PRICE_NOTE };
  const amt = Number(String(t.amount ?? '').replace(/[,\s]/g, '')) || null;
  const ref = priceRef(t, await pastRows([t.cat!], amt ? amt * 0.5 : null, amt ? amt * 1.5 : null));
  return { ref: { ...ref, samples: ref.samples.map((x) => ({ ...x, url: x.bidNo && x.ord ? g2bBidUrl(x.bidNo, x.ord) : null })) }, note: PRICE_NOTE };
}

/** 카드 여러 장 — 근거 10건 넘는 공고만 한 줄(자료 부족이면 안 보임) */
export async function bidPriceLines(u: SessionUser, ids: string[]) {
  await guard(u);
  const ts = (await noticeRows(ids.slice(0, 100))).map((n) => ({ id: n.id, t: targetOf(n.row) })).filter((x): x is { id: string; t: Target } => !!x.t);
  const lines: Record<string, string> = {};
  for (const cat of CATS) {
    const mine = ts.filter((x) => x.t.cat === cat); if (!mine.length) continue;
    const amts = mine.map((x) => Number(String(x.t.amount ?? '').replace(/[,\s]/g, '')) || null);
    const all = amts.every((a) => a != null); // 금액 없는 공고가 섞이면 금액대 없이 그 분류 전체
    const rows = await pastRows([cat], all ? Math.min(...(amts as number[])) * 0.5 : null, all ? Math.max(...(amts as number[])) * 1.5 : null);
    for (const x of mine) { const r = priceRef(x.t, rows); if (r.enough && r.line) lines[x.id] = r.line; }
  }
  return { lines };
}
