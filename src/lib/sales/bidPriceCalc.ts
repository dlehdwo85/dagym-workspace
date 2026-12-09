// B3(MKT_START_BIDPRICE_DESIGN 2-3·2-4, 대표 D-57 "추천 방식대로"): 비슷한 과거 공고로 본 참고값 — 계산만(가져오기 없음, 시험에서 바로 부름).
// 적격심사·최저가에만 참고 투찰 범위 숫자 · 협상(제안서)·그 밖 방식은 분포만 · 근거 10건 미만은 '자료 부족 (n건)'.

export const MIN_SAMPLES = 10;
export type AwardKind = 'qual' | 'lowest' | 'nego' | 'other';
export const KIND_LABEL: Record<AwardKind, string> = { qual: '적격심사', lowest: '최저가', nego: '협상·제안', other: '기타 방식' };
export const PRICE_NOTE = '과거 비슷한 공고의 결과로 본 참고값입니다. 낙찰을 보장하지 않습니다.';

/** 낙찰 방법 글 → 갈래(비면 null) */
export function awardKind(t: unknown): AwardKind | null {
  const s = String(t ?? '').replace(/\s/g, ''); if (!s) return null;
  if (/협상|제안|2단계|종합심사|종합평가|설계공모|기술제안|품질/.test(s)) return 'nego';
  if (/적격/.test(s)) return 'qual';
  if (/최저/.test(s)) return 'lowest';
  return 'other';
}

/** 정렬된 값의 분위(선형 보간) */
export function quantile(sorted: number[], q: number) {
  if (!sorted.length) return null; const p = (sorted.length - 1) * q; const lo = Math.floor(p), hi = Math.ceil(p);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo);
}
const num = (v: unknown) => { if (v == null || v === '') return null; const x = Number(String(v).replace(/[,원%\s]/g, '')); return Number.isFinite(x) && x > 0 ? x : null; };
const r1 = (x: number | null) => (x == null ? null : Math.round(x * 10) / 10);
const r2 = (x: number | null) => (x == null ? null : Math.round(x * 100) / 100);

export type PastRow = { id?: number | string; bid_no?: string; bid_ord?: string; title?: string | null; cat?: string | null; award_method?: string | null; region?: string | null; demand_agency?: string | null; agency?: string | null;
  opened_at?: string | Date | null; bidders?: number | string | null; estimated_amount?: number | string | null; base_amount?: number | string | null; planned_price?: number | string | null;
  assessed_rate?: number | string | null; lower_rate?: number | string | null; winner_amount?: number | string | null; winner_rate?: number | string | null };
export type Target = { cat: string | null; method: string | null; amount: number | string | null; region: string | null; agency: string | null };

/** 금액대 열쇠 — 추정가격, 없으면 예정가격, 없으면 낙찰금액 ÷ 낙찰률 */
export function amountOf(r: PastRow) {
  const est = num(r.estimated_amount); if (est) return est; const pl = num(r.planned_price); if (pl) return pl;
  const w = num(r.winner_amount), wr = num(r.winner_rate); return w && wr ? (w / wr) * 100 : null;
}
const sidoKey = (v: unknown) => String(v ?? '').replace(/\s/g, '').slice(0, 2) || null;
const agencyKey = (v: unknown) => String(v ?? '').replace(/\s|\(.*?\)/g, '') || null;

/** 비슷한 과거 공고 — 같은 분류 + 같은 낙찰 방식 갈래 + 금액대 ±50% + 참가 2곳 이상 + 낙찰률 있음. 좁은 단계(같은 수요기관 → 같은 지역 → 전체)부터 10건이 차는 첫 단계 */
export function pickSimilar(t: Target, rows: PastRow[]) {
  const kind = awardKind(t.method); const amt = num(t.amount);
  const base = rows.filter((r) => (!t.cat || r.cat === t.cat) && (num(r.bidders) ?? 0) >= 2 && num(r.winner_rate) != null
    && (kind == null || awardKind(r.award_method) === kind)
    && (amt == null || (() => { const a = amountOf(r); return a != null && a >= amt * 0.5 && a <= amt * 1.5; })()));
  const ag = agencyKey(t.agency), rg = sidoKey(t.region);
  const steps: [('agency' | 'region' | 'all'), PastRow[]][] = [];
  if (ag) steps.push(['agency', base.filter((r) => agencyKey(r.demand_agency) === ag || agencyKey(r.agency) === ag)]);
  if (rg) steps.push(['region', base.filter((r) => sidoKey(r.region) === rg)]);
  steps.push(['all', base]);
  const hit = steps.find(([, xs]) => xs.length >= MIN_SAMPLES) ?? steps[steps.length - 1];
  return { kind, step: hit[0], rows: hit[1] };
}
export const STEP_LABEL = { agency: '같은 수요기관', region: '같은 지역', all: '전체 지역' } as const;

export type PriceRef = { n: number; enough: boolean; kind: AwardKind | null; kindLabel: string | null; step: keyof typeof STEP_LABEL; stepLabel: string;
  bidders: { avg: number | null; median: number | null } | null; rate: { q25: number; q50: number; q75: number; min: number; max: number } | null;
  assessed: { q25: number; q75: number } | null; lowerRate: number | null;
  range: { lo: number; hi: number; basis: string } | null; rangeWhy: string | null; line: string | null;
  samples: { title: string | null; agency: string | null; opened: string | null; rate: number | null; bidders: number | null; bidNo: string | null; ord: string | null }[] };

/** 비슷한 공고 n건 → 화면 숫자. 근거 10건 미만이면 숫자 없이 n 만 */
export function priceRef(t: Target, rows: PastRow[]): PriceRef {
  const { kind, step, rows: xs } = pickSimilar(t, rows); const n = xs.length; const enough = n >= MIN_SAMPLES;
  const base: PriceRef = { n, enough, kind, kindLabel: kind ? KIND_LABEL[kind] : null, step, stepLabel: STEP_LABEL[step], bidders: null, rate: null, assessed: null, lowerRate: null, range: null, rangeWhy: null, line: null, samples: [] };
  if (!enough) return { ...base, rangeWhy: `자료 부족 (${n}건) — 비슷한 과거 공고가 ${MIN_SAMPLES}건 넘게 모이면 보입니다` };
  const sortN = (a: (number | null)[]) => (a.filter((x) => x != null) as number[]).sort((p, q) => p - q);
  const rates = sortN(xs.map((r) => num(r.winner_rate))); const bids = sortN(xs.map((r) => num(r.bidders)));
  const ass = sortN(xs.map((r) => num(r.assessed_rate))); const lows = sortN(xs.map((r) => num(r.lower_rate)));
  const q = (a: number[], p: number) => quantile(a, p) as number;
  const rate = { q25: r2(q(rates, 0.25))!, q50: r2(q(rates, 0.5))!, q75: r2(q(rates, 0.75))!, min: r2(rates[0])!, max: r2(rates[rates.length - 1])! };
  const bidders = { avg: r1(bids.reduce((a, b) => a + b, 0) / bids.length), median: r1(q(bids, 0.5)) };
  const assessed = ass.length >= MIN_SAMPLES ? { q25: r2(q(ass, 0.25))!, q75: r2(q(ass, 0.75))! } : null;
  const lowerRate = lows.length >= MIN_SAMPLES ? r2(q(lows, 0.5)) : null;
  // 참고 투찰 범위 = 과거 1순위 투찰금액 ÷ 추정가격의 분포 × 이 공고 추정가격 — 적격심사는 가운데 50%(하한율 바로 위가 모이는 곳), 최저가는 25~50%
  let range: PriceRef['range'] = null; let rangeWhy: string | null = null; const amt = num(t.amount);
  if (kind === 'nego') rangeWhy = '협상·제안 방식은 가격 비중이 작아 금액 범위를 보이지 않습니다(분포만)';
  else if (kind !== 'qual' && kind !== 'lowest') rangeWhy = kind ? '적격심사·최저가 공고에만 금액 범위를 보입니다' : '낙찰 방식을 몰라 금액 범위를 보이지 않습니다';
  else if (!amt) rangeWhy = '이 공고의 추정가격이 없어 금액 범위를 보이지 않습니다';
  else {
    const ratio = sortN(xs.map((r) => { const w = num(r.winner_amount), e = num(r.estimated_amount); return w && e ? w / e : null; }));
    if (ratio.length < MIN_SAMPLES) rangeWhy = `추정가격이 있는 과거 공고가 ${ratio.length}건이라 금액 범위를 보이지 않습니다`;
    else { const [a, b] = kind === 'qual' ? [0.25, 0.75] : [0.25, 0.5]; range = { lo: Math.round(amt * q(ratio, a) / 1000) * 1000, hi: Math.round(amt * q(ratio, b) / 1000) * 1000, basis: '추정가격' }; }
  }
  const line = `비슷한 공고 평균 참가 ${Math.round(bidders.avg ?? 0)}곳 · 낙찰률 ${fmtRate(rate.q25)}~${fmtRate(rate.q75)}%`;
  const time = (v: PastRow['opened_at']) => (v == null ? null : (v instanceof Date ? v.toISOString() : String(v)));
  const samples = [...xs].sort((p, q2) => String(time(q2.opened_at) ?? '').localeCompare(String(time(p.opened_at) ?? ''))).slice(0, 5)
    .map((r) => ({ title: r.title ?? null, agency: r.demand_agency ?? r.agency ?? null, opened: time(r.opened_at)?.slice(0, 10) ?? null, rate: num(r.winner_rate), bidders: num(r.bidders), bidNo: r.bid_no ?? null, ord: r.bid_ord ? String(r.bid_ord).split('-')[0] : null }));
  return { ...base, bidders, rate, assessed, lowerRate, range, rangeWhy, line, samples };
}
export const fmtRate = (x: number) => (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, '');
