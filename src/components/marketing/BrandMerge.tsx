'use client';
import { useState } from 'react';
import { api } from '@/components/client';
import { Button, cx, inputCls, toast } from '@/components/ui';

/** #754(대표 10/28 '다짐과 DAGYM 은 같은 브랜드'): 이 브랜드를 다른 브랜드로 합치기 — 시안·콘텐츠·광고 연결·목표·주간 규칙을 옮기고 이 브랜드 이름은 남길 브랜드의 '찾는 낱말'로. 되돌리기 없음 */
/** 대표 12/18 '[시험] 워크인 지워 주세요': 시험 브랜드만 지우기(실제 브랜드는 합치기) — 주간 규칙·목표는 함께 지워지고, 시험 글은 브랜드 없이 남음 */
function TestBrandDelete({ brand, onDone }: { brand: { id: string; name: string }; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function go() {
    if (!confirm(`시험 브랜드 '${brand.name}'을(를) 지울까요?\n\n이 브랜드의 주간 규칙·월 목표·AI 팀 기록·채널 연결·캠페인 지정은 함께 지워지고, 이미 만든 시험 글은 브랜드 없이 남습니다. 되돌릴 수 없습니다.`)) return;
    setBusy(true);
    try { await api(`/api/marketing/auto/brands/${brand.id}`, { method: 'DELETE' }); toast.ok(`시험 브랜드 '${brand.name}'을(를) 지웠습니다`); onDone(); }
    catch (e: any) {
      // 광고 예산 계획에만 걸렸으면(실제 글·광고 계정 0) 한 번 더 묻고 그 줄을 빼고 지움 — 대표 12/18 '빼고 지우기'
      const m = String(e.message ?? '').match(/실제 글 0건 · 광고 계정 0개 · 광고 예산 계획 (\d+)건/);
      if (m && confirm(`광고 예산 계획 ${m[1]}건에 '${brand.name}' 줄이 있습니다.\n\n그 줄을 예산 계획에서 빼고 브랜드를 지울까요? 다른 브랜드 금액과 총액은 그대로이고, 뺀 줄은 기록에 남습니다.`)) {
        try { const r = await api<{ budgetLinesRemoved: number }>(`/api/marketing/auto/brands/${brand.id}?budgets=remove`, { method: 'DELETE' }); toast.ok(`시험 브랜드 '${brand.name}'을(를) 지웠습니다 — 예산 계획 줄 ${r.budgetLinesRemoved}개 뺌`); onDone(); }
        catch (e2: any) { toast.error(e2.message); }
      } else toast.error(e.message);
    } finally { setBusy(false); }
  }
  return <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={go} data-testid="brand-delete-test">{busy ? '지우는 중…' : '시험 브랜드 지우기'}</Button>;
}

export function BrandMerge({ brand, brands, onDone }: { brand: { id: string; name: string; test_mode?: boolean | null }; brands: { id: string; name: string }[]; onDone: () => void }) {
  const [into, setInto] = useState(''); const [busy, setBusy] = useState(false);
  const others = brands.filter((b) => b.id !== brand.id && !(b as { test_mode?: boolean | null }).test_mode); // 시험 브랜드로는 합치지 않음
  if (brand.test_mode) return <div className="text-xs sm:col-span-4 sm:pl-[8.5rem]"><TestBrandDelete brand={brand} onDone={onDone} /></div>;
  if (!others.length) return null;
  async function go() {
    const t = others.find((b) => b.id === into); if (!t) return;
    if (!confirm(`'${brand.name}' 브랜드를 '${t.name}' 브랜드로 합칠까요?\n\n'${brand.name}'의 시안·콘텐츠·광고 계정·캠페인 연결·광고 계획·목표·주간 규칙이 '${t.name}'(으)로 옮겨지고 '${brand.name}' 브랜드는 지워집니다. '${brand.name}'은 '${t.name}'의 찾는 낱말이 되어, 광고 캠페인 이름에 있으면 '${t.name}'(으)로 셉니다. 되돌릴 수 없습니다.`)) return;
    setBusy(true);
    try {
      const r = await api<{ moved: Record<string, number> }>(`/api/marketing/auto/brands/${brand.id}/merge`, { body: { into } });
      const n = Object.values(r.moved ?? {}).reduce((a, b) => a + b, 0);
      toast.ok(`'${brand.name}' 브랜드를 '${t.name}'(으)로 합쳤습니다 — 옮긴 항목 ${n}건`); onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <details className="text-xs sm:col-span-4 sm:pl-[8.5rem]" data-testid={`brand-merge-${brand.name}`}>
      <summary className="cursor-pointer text-ink-3">같은 브랜드면 합치기</summary>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <span>이 브랜드를</span>
        <select className={cx(inputCls, 'h-8 w-auto py-0 text-xs')} value={into} onChange={(e) => setInto(e.target.value)} aria-label={`${brand.name} 합칠 브랜드`}>
          <option value="">남길 브랜드 고르기</option>{others.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <span>(으)로</span>
        <Button type="button" size="sm" variant="secondary" disabled={!into || busy} onClick={go} data-testid="brand-merge-go">합치기</Button>
      </div>
    </details>
  );
}
