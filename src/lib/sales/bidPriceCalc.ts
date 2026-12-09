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
// 데스크톱 12/09 (a): 적격심사는 소수 셋째 자리에서 갈림 — 낙찰률·사정률·하한율은 소수 3자리까지
const r3 = (x: number | null) => (x == null ? null : Math.round(x * 1000) / 1000);

/** 데스크톱 12/09 (d): 공고 이름의 업종 갈래 — 하나라도 같으면 같은 업종(청소 공고 근거에 전기·기계 안전관리가 섞이지 않게) */
// #276(데스크톱 12/10: 청소 공고 근거에 '충청소방학교(전기, 기계) 안전관리' — 기관 이름 '충청소방'의 '청소'가 잡힘): 청소는 '충청' 뒤가 아닐 때만
export const INDUSTRY: [string, RegExp][] = [
  ['청소', /(?<!충)청소|미화|환경\s*정비/], ['경비', /경비|보안|경호|방범|무인\s*경비/], ['시설관리', /시설\s*(물\s*)?관리|종합\s*관리|건물\s*관리|시설\s*운영/],
  ['전기', /전기/], ['기계', /기계\s*설비|기계\s*안전|냉난방|공조|보일러/], ['소방', /소방/], ['승강기', /승강기|엘리베이터/],
  ['조경', /조경|수목|제초|잔디|녹지/], ['방역', /방역|소독|해충/], ['급식', /급식|식당|조리/], ['주차', /주차/],
  ['체육', /체육|헬스|피트니스|수영장|스포츠|생활\s*체육|커뮤니티\s*센터|주민\s*공동\s*시설/],
  ['정보통신', /정보\s*통신|전산|네트워크|CCTV|홈\s*네트워크|소프트웨어|정보\s*시스템|유지\s*보수/i], ['콜센터', /콜\s*센터|상담\s*센터/],
];
export function industryOf(title: unknown) { const t = String(title ?? ''); return INDUSTRY.filter(([, re]) => re.test(t)).map(([k]) => k); }

export type PastRow = { id?: number | string; bid_no?: string; bid_ord?: string; title?: string | null; cat?: string | null; award_method?: string | null; region?: string | null; demand_agency?: string | null; agency?: string | null;
  opened_at?: string | Date | null; bidders?: number | string | null; estimated_amount?: number | string | null; base_amount?: number | string | null; planned_price?: number | string | null;
  assessed_rate?: number | string | null; lower_rate?: number | string | null; winner_amount?: number | string | null; winner_rate?: number | string | null };
export type Target = { cat: string | null; method: string | null; amount: number | string | null; region: string | null; agency: string | null; title?: string | null };

/** 금액대 열쇠 — 추정가격, 없으면 예정가격, 없으면 낙찰금액 ÷ 낙찰률 */
export function amountOf(r: PastRow) {
  const est = num(r.estimated_amount); if (est) return est; const pl = num(r.planned_price); if (pl) return pl;
  const w = num(r.winner_amount), wr = num(r.winner_rate); return w && wr ? (w / wr) * 100 : null;
}
const sidoKey = (v: unknown) => String(v ?? '').replace(/\s/g, '').slice(0, 2) || null;
const agencyKey = (v: unknown) => String(v ?? '').replace(/\s|\(.*?\)/g, '') || null;

/** 비슷한 과거 공고 — 같은 분류 + 같은 낙찰 방식 갈래 + 금액대 ±50% + 참가 2곳 이상 + 낙찰률 있음.
 * 데스크톱 12/09 (d): 공고 이름에 업종 갈래가 있으면 같은 업종 안에서 먼저(같은 수요기관 → 같은 지역 → 전체), 10건이 안 차면 업종 구분 없이 같은 순서 */
export function pickSimilar(t: Target, rows: PastRow[]) {
  const kind = awardKind(t.method); const amt = num(t.amount);
  const pre = rows.filter((r) => (!t.cat || r.cat === t.cat) && (num(r.bidders) ?? 0) >= 2 && num(r.winner_rate) != null
    && (amt == null || (() => { const a = amountOf(r); return a != null && a >= amt * 0.5 && a <= amt * 1.5; })()));
  // (e): 같은 분류·금액대인데 낙찰 방식이 비어 있어 비교에서 빠진 결과 수
  const noMethod = kind == null ? 0 : pre.filter((r) => awardKind(r.award_method) == null).length;
  const base = pre.filter((r) => kind == null || awardKind(r.award_method) === kind);
  const ag = agencyKey(t.agency), rg = sidoKey(t.region); const ind = industryOf(t.title);
  const stepsOf = (xs: PastRow[]) => { const st: [('agency' | 'region' | 'all'), PastRow[]][] = [];
    if (ag) st.push(['agency', xs.filter((r) => agencyKey(r.demand_agency) === ag || agencyKey(r.agency) === ag)]);
    if (rg) st.push(['region', xs.filter((r) => sidoKey(r.region) === rg)]);
    st.push(['all', xs]); return st; };
  const same = ind.length ? base.filter((r) => industryOf(r.title).some((k) => ind.includes(k))) : [];
  const indHit = ind.length ? stepsOf(same).find(([, xs]) => xs.length >= MIN_SAMPLES) : undefined;
  if (indHit) return { kind, step: indHit[0], rows: indHit[1], industry: ind.join('·'), industryN: same.length, industryUsed: true, noMethod };
  const steps = stepsOf(base);
  const hit = steps.find(([, xs]) => xs.length >= MIN_SAMPLES) ?? steps[steps.length - 1];
  return { kind, step: hit[0], rows: hit[1], industry: ind.length ? ind.join('·') : null, industryN: same.length, industryUsed: false, noMethod };
}
export const STEP_LABEL = { agency: '같은 수요기관', region: '같은 지역', all: '전체 지역' } as const;

export type PriceRef = { n: number; enough: boolean; kind: AwardKind | null; kindLabel: string | null; step: keyof typeof STEP_LABEL; stepLabel: string;
  methodText: string | null; noMethod: number; industry: string | null; industryN: number; industryUsed: boolean; period: { from: string; to: string; n: number } | null;
  bidders: { avg: number | null; median: number | null } | null; rate: { q25: number; q50: number; q75: number; min: number; max: number } | null;
  assessed: { q25: number; q75: number } | null; lowerRate: number | null;
  range: { lo: number; hi: number; basis: string } | null; rangeWhy: string | null; line: string | null;
  samples: { title: string | null; agency: string | null; opened: string | null; rate: number | null; bidders: number | null; bidNo: string | null; ord: string | null }[] };

/** 비슷한 공고 n건 → 화면 숫자. 근거 10건 미만이면 숫자 없이 n 만 */
export function priceRef(t: Target, rows: PastRow[]): PriceRef {
  const { kind, step, rows: xs, industry, industryN, industryUsed, noMethod } = pickSimilar(t, rows); const n = xs.length; const enough = n >= MIN_SAMPLES;
  const time = (v: PastRow['opened_at']) => (v == null ? null : (v instanceof Date ? v.toISOString() : String(v)));
  // (c): '최근 3년'이라 적혀도 쌓인 자료가 며칠치일 수 있음 — 같은 분류의 낙찰 결과가 쌓인 기간을 함께
  const days = rows.filter((r) => !t.cat || r.cat === t.cat).map((r) => kstDay(time(r.opened_at))).filter((x): x is string => !!x).sort();
  const period = days.length ? { from: days[0], to: days[days.length - 1], n: days.length } : null;
  const methodText = t.method ? String(t.method).trim() || null : null;
  const base: PriceRef = { n, enough, kind, kindLabel: kind ? KIND_LABEL[kind] : null, step, stepLabel: STEP_LABEL[step], methodText, noMethod, industry, industryN, industryUsed, period,
    bidders: null, rate: null, assessed: null, lowerRate: null, range: null, rangeWhy: null, line: null, samples: [] };
  if (!enough) return { ...base, rangeWhy: `자료 부족 (${n}건) — 비슷한 과거 공고가 ${MIN_SAMPLES}건 넘게 모이면 보입니다`
    + (noMethod ? ` · 같은 분류·금액대 결과 중 낙찰 방식이 비어 있는 ${noMethod.toLocaleString('ko-KR')}건은 비교에서 뺐습니다` : '') };
  const sortN = (a: (number | null)[]) => (a.filter((x) => x != null) as number[]).sort((p, q) => p - q);
  const rates = sortN(xs.map((r) => num(r.winner_rate))); const bids = sortN(xs.map((r) => num(r.bidders)));
  const ass = sortN(xs.map((r) => num(r.assessed_rate))); const lows = sortN(xs.map((r) => num(r.lower_rate)));
  const q = (a: number[], p: number) => quantile(a, p) as number;
  const rate = { q25: r3(q(rates, 0.25))!, q50: r3(q(rates, 0.5))!, q75: r3(q(rates, 0.75))!, min: r3(rates[0])!, max: r3(rates[rates.length - 1])! };
  const bidders = { avg: r1(bids.reduce((a, b) => a + b, 0) / bids.length), median: r1(q(bids, 0.5)) };
  const assessed = ass.length >= MIN_SAMPLES ? { q25: r3(q(ass, 0.25))!, q75: r3(q(ass, 0.75))! } : null;
  const lowerRate = lows.length >= MIN_SAMPLES ? r3(q(lows, 0.5)) : null;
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
  const line = `비슷한 공고 평균 참가 ${fmtCount(bidders.avg ?? 0)}곳 · 낙찰률 ${fmtRate(rate.q25)}~${fmtRate(rate.q75)}%`;
  const samples = [...xs].sort((p, q2) => String(time(q2.opened_at) ?? '').localeCompare(String(time(p.opened_at) ?? ''))).slice(0, 5)
    .map((r) => ({ title: r.title ?? null, agency: r.demand_agency ?? r.agency ?? null, opened: kstDay(time(r.opened_at)), rate: num(r.winner_rate), bidders: num(r.bidders), bidNo: r.bid_no ?? null, ord: r.bid_ord ? String(r.bid_ord).split('-')[0] : null }));
  return { ...base, bidders, rate, assessed, lowerRate, range, rangeWhy, line, samples };
}
/** 낙찰률·사정률 — 소수 3자리까지(뒤 0 은 뺌): 87.995 · 88.12 · 88 */
export const fmtRate = (x: number) => (Math.round(x * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
/** 업체 수 — 정수 · 천 단위 쉼표(1,248) */
export const fmtCount = (x: number) => Math.round(x).toLocaleString('ko-KR');
/** 개찰 시각 → 한국 날짜(YYYY-MM-DD) */
function kstDay(v: string | null) { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? v.slice(0, 10) : new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10); }
