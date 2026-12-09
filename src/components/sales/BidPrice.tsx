'use client';
// B3(설계 2-4, 대표 D-57): 공고 상세 '비슷한 과거 공고 n건' 접힌 상자 · 공고 카드 한 줄. 숫자는 '참고 범위' — 낙찰을 보장하지 않음.
import { createContext, useContext } from 'react';
import { useApi } from '@/components/client';
import { fmtCount, fmtRate, type PriceRef } from '@/lib/sales/bidPriceCalc';

type Ref = Omit<PriceRef, 'samples'> & { samples: (PriceRef['samples'][number] & { url: string | null })[] };
const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;

/** 목록이 한 번에 받아 둔 카드 한 줄(공고 id → 줄) */
export const BidPriceLines = createContext<Record<string, string>>({});
/** 나라장터 입찰 공고(사전규격 빼고)만 묻기 — 서버도 같은 기준으로 다시 거름 */
export function useBidPriceLines(items: { id: string; sourceLabel?: string | null; pre?: unknown }[] | undefined) {
  const ids = (items ?? []).filter((n) => n.sourceLabel === '나라장터' && !n.pre).map((n) => String(n.id)).slice(0, 100);
  const { data } = useApi<{ lines: Record<string, string> }>(ids.length ? `/api/sales/bid-price?ids=${encodeURIComponent(ids.join(','))}` : null, [ids.join(',')]);
  return data?.lines ?? {};
}
export function BidPriceLine({ id }: { id: string }) {
  const line = useContext(BidPriceLines)[id]; if (!line) return null;
  return <div className="mt-0.5 text-xs text-ink-2" data-testid="bid-price-line">{line}</div>;
}

/** 낙찰률 막대 — 전체(가장 낮은~가장 높은) 위에 가운데 50% 구간과 가운데값 */
function RateBar({ r }: { r: NonNullable<PriceRef['rate']> }) {
  const span = Math.max(r.max - r.min, 0.1); const at = (x: number) => `${Math.min(100, Math.max(0, ((x - r.min) / span) * 100))}%`;
  return (
    <div className="mt-1" data-testid="bid-price-bar" aria-label={`낙찰률 가운데 50% ${fmtRate(r.q25)}~${fmtRate(r.q75)}%, 가운데값 ${fmtRate(r.q50)}%`}>
      <div className="relative h-2.5 rounded-full bg-slate-100">
        <div className="absolute inset-y-0 rounded-full bg-blue-200" style={{ left: at(r.q25), right: `calc(100% - ${at(r.q75)})` }} />
        <div className="absolute inset-y-[-2px] w-0.5 rounded bg-blue-700" style={{ left: at(r.q50) }} />
      </div>
      <div className="mt-0.5 flex justify-between text-[11px] tabular-nums text-ink-3"><span>{fmtRate(r.min)}%</span><span>{fmtRate(r.max)}%</span></div>
    </div>);
}

export function BidPriceBox({ id }: { id: string }) {
  const { data } = useApi<{ ref: Ref | null; note: string }>(`/api/sales/bid-price?id=${encodeURIComponent(id)}`, [id]);
  const r = data?.ref; if (!r) return null;
  return (
    <details className="rounded-input border border-line p-2 text-sm" data-testid="bid-price" data-enough={r.enough ? '1' : '0'}>
      <summary className="cursor-pointer"><span className="font-medium">낙찰 예측 · 비슷한 과거 공고 {r.n}건</span>
        <span className="ml-1 text-xs text-ink-3">{r.enough ? r.line : `자료 부족 (${r.n}건)`}</span></summary>
      <div className="mt-2 space-y-2">
        <p className="text-xs text-ink-3" data-testid="bid-price-basis">{[r.kindLabel ? `낙찰 방식 ${r.kindLabel}${r.kind === 'other' && r.methodText ? `(공고 '${r.methodText}')` : ''}` : '낙찰 방식 모름(방식 구분 없이)',
          r.industryUsed ? `같은 업종(${r.industry})` : r.industry ? `업종 구분 없이(같은 업종 ${r.industry} ${fmtCount(r.industryN)}건뿐)` : null,
          r.stepLabel, '금액대 ±50%', r.period ? `최근 3년 — 쌓인 자료 ${r.period.from === r.period.to ? r.period.from : `${r.period.from} ~ ${r.period.to}`}` : '최근 3년', '참가 2곳 이상'].filter(Boolean).join(' · ')}</p>
        {!r.enough ? <p className="text-ink-2" data-testid="bid-price-short">{r.rangeWhy}</p> : <>
          {r.rate && <div><p>낙찰률 가운데 50% <b className="tabular-nums">{fmtRate(r.rate.q25)}~{fmtRate(r.rate.q75)}%</b> <span className="text-xs text-ink-3">(가운데값 {fmtRate(r.rate.q50)}%)</span></p><RateBar r={r.rate} /></div>}
          {r.bidders && <p>참가 업체 평균 <b className="tabular-nums">{fmtCount(r.bidders.avg ?? 0)}곳</b>{r.bidders.median != null && <span className="text-xs text-ink-3"> (가운데값 {fmtCount(r.bidders.median)}곳)</span>}</p>}
          {(r.assessed || r.lowerRate) && <p className="text-xs text-ink-2">{[r.assessed && `사정률(예정가격 ÷ 기초금액) 가운데 50% ${fmtRate(r.assessed.q25)}~${fmtRate(r.assessed.q75)}%`, r.lowerRate && `낙찰하한율 가운데값 ${fmtRate(r.lowerRate)}%`].filter(Boolean).join(' · ')}</p>}
          <div className="rounded-input bg-slate-50 px-2 py-1.5" data-testid="bid-price-range">
            {r.range ? <p>참고 범위 <b className="tabular-nums">{won(r.range.lo)} ~ {won(r.range.hi)}</b> <span className="text-xs text-ink-3">({r.range.basis} 기준 · 과거 1순위 투찰금액 ÷ 추정가격{r.kind === 'qual' ? ' 가운데 50%' : ' 25~50%'})</span></p>
              : <p className="text-ink-2">{r.rangeWhy}</p>}
          </div>
          {!!r.samples.length && <div><p className="text-xs font-medium text-ink-2">근거 공고(최근 {r.samples.length}건)</p>
            <ul className="mt-0.5 space-y-0.5 text-xs" data-testid="bid-price-samples">{r.samples.map((x, i) => <li key={i} className="break-words">
              {x.url ? <a href={x.url} target="_blank" rel="noopener noreferrer" className="underline">{x.title ?? x.bidNo}</a> : (x.title ?? x.bidNo)}
              <span className="text-ink-3"> · {[x.agency, x.opened, x.rate != null && `낙찰률 ${fmtRate(x.rate)}%`, x.bidders != null && `참가 ${fmtCount(x.bidders)}곳`].filter(Boolean).join(' · ')}</span></li>)}</ul></div>}
        </>}
        <p className="text-[11px] text-ink-3">{data?.note}</p>
      </div>
    </details>);
}
