'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/components/client';
import { Button, cx, inputCls, toast } from '@/components/ui';
import { useSalesTerms } from '@/components/session';

/** #264 B7(12/09 상용화 검수): 새 회사 영업 첫 화면 — 데이터 설정(칸 133개) 대신 3단계(업종 → 지역 → 관심 사업) → [수집 시작].
 *  안에서는 데이터 설정의 'AI 자동 세팅'과 같은 길(/api/sales/sources/suggest → apply)을 쓴다 — 추천 원천은 모두 켜고, 지역은 고른 시·도 전부.
 *  자세히 고르고 싶으면 [데이터 설정에서 직접 고르기](예전 화면 그대로). */
const SIDO = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];
const words = (s: string) => s.split(/[,，\n]/).map((x) => x.trim()).filter((x) => x && x.length <= 20);
type Sug = { keywords: string[]; regions: string[]; items: { code: string; name: string }[]; bids: { recommend: boolean } };

export function SalesSetupWizard({ onDone }: { onDone: () => void }) {
  const T = useSalesTerms();
  const [step, setStep] = useState(1);
  const [industry, setIndustry] = useState(''); const [regions, setRegions] = useState<string[]>([]); const [product, setProduct] = useState('');
  const [busy, setBusy] = useState(false); const [done, setDone] = useState<{ n: number; names: string[]; bids: boolean } | null>(null);
  const toggle = (r: string) => setRegions((x) => (x.includes(r) ? x.filter((y) => y !== r) : [...x, r]));
  async function start() {
    setBusy(true);
    try {
      const sug = await api<Sug>('/api/sales/sources/suggest', { body: { industry: industry.trim(), region: regions[0], product: product.trim() || undefined } });
      const keywords = [...new Set([...words(product), ...sug.keywords])].slice(0, 12);
      await api('/api/sales/sources/apply', { body: { sources: sug.items.map((x) => x.code), keywords, regions, bids: sug.bids.recommend } });
      setDone({ n: sug.items.length, names: sug.items.map((x) => x.name), bids: sug.bids.recommend });
      toast.ok('수집을 시작했습니다');
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  const dot = (n: number, label: string) => <li className={cx('flex items-center gap-1.5', step === n ? 'font-semibold text-[#1D4ED8]' : step > n || done ? 'text-ink-2' : 'text-ink-3')}>
    <span className={cx('inline-flex size-5 items-center justify-center rounded-full text-[11px]', step > n || done ? 'bg-[#2563EB] text-white' : step === n ? 'border-2 border-[#2563EB]' : 'border border-line')}>{n}</span>{label}</li>;
  return (
    <section className="rounded-card border-2 border-[#93C5FD] bg-[#EFF6FF] p-4" data-testid="sales-setup-prompt">
      <h2 className="text-base font-bold text-[#1D4ED8]">영업 시작 준비 — 3단계면 끝납니다</h2>
      <p className="mt-1 text-sm text-ink-2">업종·지역·관심 사업을 고르면 맞는 공고·공공데이터를 매일 아침 모아 드립니다.</p>
      <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="단계">{dot(1, '업종')}{dot(2, '지역')}{dot(3, '관심 사업')}</ol>
      {done ? <div className="mt-3 rounded-input bg-white p-3 text-sm" data-testid="setup-done">
        <p className="font-semibold">수집을 시작했습니다 — 내일 아침부터 영업 기회 허브에 들어옵니다</p>
        <p className="mt-1 text-xs text-ink-2">켠 출처 {done.n}개: {done.names.join(' · ')}{done.bids ? ' · 입찰·공고(나라장터)' : ''}</p>
        <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" onClick={onDone} data-testid="setup-done-go">영업 첫 화면 보기</Button><Link href="/s/sales/sources" className="self-center text-xs underline">출처·검색어 고치기</Link></div>
      </div> : <div className="mt-3 rounded-input bg-white p-3 text-sm">
        {step === 1 && <label className="block" data-testid="setup-step-1"><span className="mb-1 block text-xs text-ink-2">하는 일(사업자등록증의 업태·종목)</span>
          <input className={inputCls} value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder={T.examples.industry} maxLength={200} autoFocus aria-label="업종" data-testid="setup-industry" /></label>}
        {step === 2 && <div data-testid="setup-step-2"><p className="mb-1 text-xs text-ink-2">영업하는 지역(여러 곳 고를 수 있음, 안 고르면 전국)</p>
          <div className="flex flex-wrap gap-1.5">{SIDO.map((r) => { const on = regions.includes(r); return <button key={r} type="button" onClick={() => toggle(r)} aria-pressed={on} className={cx('rounded-full border px-2.5 py-1 text-xs', on ? 'border-[#2563EB] bg-[#2563EB] text-white' : 'border-line bg-white text-ink-2')} data-testid={`setup-region-${r}`}>{r}</button>; })}</div></div>}
        {step === 3 && <label className="block" data-testid="setup-step-3"><span className="mb-1 block text-xs text-ink-2">파는 것·관심 사업(쉼표로 여러 개) — 공고 검색어가 됩니다</span>
          <input className={inputCls} value={product} onChange={(e) => setProduct(e.target.value)} placeholder={T.examples.product} maxLength={200} autoFocus aria-label="관심 사업" data-testid="setup-product" /></label>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {step > 1 && <Button size="sm" variant="secondary" onClick={() => setStep(step - 1)} disabled={busy}>이전</Button>}
          {step < 3 ? <Button size="sm" onClick={() => setStep(step + 1)} disabled={step === 1 && !industry.trim()} data-testid="setup-next">다음</Button>
            : <Button size="sm" onClick={start} disabled={busy || !industry.trim()} data-testid="setup-start">{busy ? '고르는 중…' : '수집 시작'}</Button>}
          <Link href="/s/sales/sources" className="ml-auto text-xs text-ink-3 underline" data-testid="sales-setup-go">데이터 설정에서 직접 고르기</Link>
        </div>
        <p className="mt-2 text-[11px] text-ink-3" data-testid="sales-setup-template">화면 용어는 <b>{T.label}</b> 기준입니다({T.kind.building}·{T.kind.facility}) — 데이터 설정에서 바꿀 수 있습니다.</p>
      </div>}
    </section>
  );
}
