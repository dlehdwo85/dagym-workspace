'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/components/client';
import { Button, cx, inputCls, toast } from '@/components/ui';

/** #264-2 M1(대표 12/09): 새 고객사 마케팅 시작 — 참고 업체 · 만들 자료 · 원하는 방향 3칸 → [시작]. 브랜드가 없는 회사에만 보임 */
const KINDS = [['feed', '인스타 카드뉴스'], ['reels', '릴스(짧은 영상)'], ['blog', '블로그 글']] as const;
const PURPOSES = [['inquiry', '문의·예약 늘리기'], ['awareness', '우리를 알리기'], ['event', '행사·혜택 알리기']] as const;
const TONES = [['friendly', '친근하게'], ['expert', '전문적으로'], ['calm', '차분하게'], ['lively', '활기차게']] as const;
export type StartRes = { brandId: string; brandName: string; ai: 'filled' | 'skipped'; aiWhy: string | null; rules: number; linked: number; kinds: string[] };

const chip = (on: boolean) => cx('min-h-[36px] rounded-full border px-3 text-sm', on ? 'border-violet-500 bg-violet-50 font-semibold text-violet-800' : 'border-line bg-white text-ink-2 hover:border-violet-300');

export function MktStart({ brandName, onDone }: { brandName: string; onDone: (r: StartRes) => void }) {
  const [refs, setRefs] = useState(['', '', '']);
  const [kinds, setKinds] = useState<string[]>(['feed']);
  const [purpose, setPurpose] = useState<string>('inquiry');
  const [tone, setTone] = useState<string>('friendly');
  const [line, setLine] = useState('');
  const [name, setName] = useState(brandName);
  const [busy, setBusy] = useState(false);
  const toggle = (k: string) => setKinds((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]));
  async function go() {
    setBusy(true);
    try {
      const r = await api<Omit<StartRes, 'kinds'>>('/api/marketing/start', { body: { refs: refs.map((x) => x.trim()).filter(Boolean), kinds, purpose, tone, line: line.trim(), brandName: name.trim() || undefined } });
      toast.ok('시작 준비를 마쳤습니다');
      onDone({ ...r, kinds });
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <section className="rounded-card border-2 border-violet-300 bg-white p-4 shadow-card" data-testid="mkt-start">
      <h2 className="text-base font-bold">마케팅 시작하기</h2>
      <p className="text-xs text-ink-2">세 가지만 넣으면 브랜드 설정과 게시 일정(주 2회)을 만들어 둡니다. 나머지는 나중에 고칠 수 있습니다.</p>
      <ol className="mt-3 space-y-4">
        <li>
          <div className="text-sm font-semibold">1. 참고할 업체 <span className="font-normal text-ink-3">(선택, 3곳까지)</span></div>
          <p className="text-xs text-ink-3">닮고 싶은 업체의 인스타 계정이나 누리집 주소. 분위기만 참고하고 글·사진은 옮겨 오지 않습니다.</p>
          <div className="mt-1 grid gap-1.5 sm:grid-cols-3">{refs.map((v, k) => (
            <input key={k} className={inputCls} value={v} maxLength={300} placeholder={k === 0 ? '예: @계정이름 또는 www.example.com' : ''} aria-label={`참고 업체 ${k + 1}`}
              onChange={(e) => setRefs(refs.map((x, j) => (j === k ? e.target.value : x)))} data-testid="mkt-start-ref" />))}</div>
        </li>
        <li>
          <div className="text-sm font-semibold">2. 만들 자료</div>
          <div className="mt-1 flex flex-wrap gap-1.5">{KINDS.map(([k, l]) => (
            <button key={k} type="button" className={chip(kinds.includes(k))} aria-pressed={kinds.includes(k)} onClick={() => toggle(k)} data-testid="mkt-start-kind" data-kind={k}>{l}</button>))}</div>
        </li>
        <li>
          <div className="text-sm font-semibold">3. 원하는 방향</div>
          <div className="mt-1 flex flex-wrap gap-1.5">{PURPOSES.map(([k, l]) => (
            <button key={k} type="button" className={chip(purpose === k)} aria-pressed={purpose === k} onClick={() => setPurpose(k)} data-testid="mkt-start-purpose" data-purpose={k}>{l}</button>))}</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">{TONES.map(([k, l]) => (
            <button key={k} type="button" className={chip(tone === k)} aria-pressed={tone === k} onClick={() => setTone(k)} data-testid="mkt-start-tone">{l}</button>))}</div>
          <textarea className={cx(inputCls, 'mt-1.5 min-h-[64px]')} value={line} maxLength={200} onChange={(e) => setLine(e.target.value)} aria-label="무엇을 하는 곳인지 한 줄"
            placeholder="무엇을 하는 곳이고 무엇을 바라는지 한두 줄 — 예: 동네 필라테스 학원입니다. 처음 오는 분 체험 수업 문의를 늘리고 싶어요." data-testid="mkt-start-line" />
        </li>
      </ol>
      <details className="mt-3 text-xs text-ink-2"><summary className="cursor-pointer">자세히</summary>
        <label className="mt-1 flex items-center gap-2">브랜드 이름 <input className={cx(inputCls, 'h-8 w-48')} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} data-testid="mkt-start-name" /></label>
        <p className="mt-1">AI 가 켜져 있으면 회사 소개와 위 내용으로 브랜드 키트(상품·말투·주제)를 채웁니다. 시안은 다음 단계에서 직접 눌러 만듭니다.</p>
      </details>
      <div className="mt-3 flex items-center gap-2">
        <Button onClick={go} disabled={busy || !kinds.length || line.trim().length < 4} data-testid="mkt-start-go">{busy ? '준비하는 중…' : '시작'}</Button>
        {line.trim().length < 4 && <span className="text-xs text-ink-3">3번 한 줄을 적어 주세요</span>}
      </div>
    </section>
  );
}

/** 시작 뒤 다음 할 일: 첫 시안 → SNS 연결 → 승인·게시 */
export function MktStartNext({ r, onClose }: { r: StartRes; onClose: () => void }) {
  const [busy, setBusy] = useState(false); const [made, setMade] = useState(false);
  async function drafts() {
    setBusy(true);
    try {
      await api('/api/marketing/auto/sample', { body: { brandIds: [r.brandId], blogBrandIds: r.kinds.includes('blog') ? [r.brandId] : [], kinds: ['feed', 'story'] } });
      setMade(true); toast.ok('시안을 만들기 시작했습니다 — 몇 분 뒤 승인함에 올라옵니다');
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <section className="rounded-card border-2 border-violet-300 bg-white p-4 shadow-card" data-testid="mkt-start-next">
      <h2 className="text-base font-bold">준비됐습니다 — 다음 할 일</h2>
      <p className="text-xs text-ink-2">브랜드 「{r.brandName}」 · 게시 일정 {r.rules}개{r.ai === 'filled' ? ' · 브랜드 키트는 AI 가 채웠습니다' : ' · 브랜드 키트는 기본값입니다(자세히 고치기는 자동 제작 › 브랜드)'}</p>
      <ol className="mt-2 space-y-2 text-sm">
        <li className="flex flex-wrap items-center gap-2" data-testid="mkt-start-step-draft"><b>1.</b> 첫 시안 보기
          {made ? <Link href="/s/marketing/approvals" className="text-sm font-medium underline">승인함 열기</Link>
            : <Button size="sm" onClick={drafts} disabled={busy} data-testid="mkt-start-drafts">{busy ? '만드는 중…' : '첫 시안 만들기'}</Button>}
          <span className="text-xs text-ink-3">제작 크레딧을 씁니다</span></li>
        <li data-testid="mkt-start-step-connect"><b>2.</b> SNS 연결 — 아래 &lsquo;채널 연결&rsquo;에서. 연결 전에는 [올리기 도우미]로 글 복사·사진 받기 후 직접 올립니다.</li>
        <li><b>3.</b> 승인함에서 [승인] → [게시]</li>
      </ol>
      <button type="button" className="mt-2 text-xs text-ink-3 underline" onClick={onClose} data-testid="mkt-start-close">닫기</button>
    </section>
  );
}
