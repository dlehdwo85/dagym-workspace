'use client';
import Link from 'next/link';
import { Lock } from 'lucide-react';
import { api, broadcastRefresh, useApi } from '@/components/client';
import { ErrorBox, Skeleton, cx, toast } from '@/components/ui';
import { SPACE_META } from '@/components/spaceMeta';
import { saleLabel } from '@/lib/spaceSale';

type Data = { enabled: string[]; free?: boolean };

/** V41 단계 1: 회사 공간 — 영업·마케팅 공간 켜기/끄기(관리자는 켠 공간 전부).
 *  #216(대표 12/05): [공간] 탭을 없애고 [부서·팀] 탭 맨 위로 — 누가 쓰는지는 부서·팀 기본 공간 + 사람 설정 ④(개인 예외)에서 정한다 */
export function SpacesTab() {
  const { data, error, reload } = useApi<Data>('/api/admin/spaces');
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton rows={4} />;
  const extra = (['sales', 'marketing'] as const);
  async function toggle(space: 'sales' | 'marketing', on: boolean) {
    try { await api('/api/admin/spaces', { method: 'PUT', body: { space, on } }); toast.ok(on ? `${SPACE_META[space].short} 공간을 켰습니다` : `${SPACE_META[space].short} 공간을 껐습니다`); reload(); broadcastRefresh(); location.reload(); } catch (e: any) { toast.error(e.message); }
  }
  return (
    <div className="space-y-4" data-testid="spaces-tab">
      <section className="rounded-card border border-line bg-white p-4 shadow-card">
        <h2 className="text-sm font-semibold">회사 공간</h2>
        <p className="mt-1 text-xs text-ink-2" data-testid="spaces-guide">업무 공간은 늘 켜져 있습니다. {data.free ? '영업·마케팅 공간을 켜면 대표·관리자에게 바로 보입니다.' : '영업은 상담 후 열어 드립니다(마케팅은 판매 준비 중). 열린 공간은 대표·관리자에게 바로 보입니다.'} 직원은 <b>부서·팀의 기본 공간</b>(아래 부서·팀 [편집])을 따르고, 한 사람만 다르게 하려면 [사람] 탭 › [편집] › ④ 쓰는 공간에서 정합니다.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div className="flex items-center gap-2 rounded-input border border-line px-3 py-2 text-sm"><span className="size-3 rounded-full" style={{ background: SPACE_META.work.color }} />{SPACE_META.work.label}<span className="ml-auto text-xs text-ink-3">늘 켜짐</span></div>
          {extra.map((s) => {
            const on = data.enabled.includes(s);
            return (
              <label key={s} className="flex items-center gap-2 rounded-input border border-line px-3 py-2 text-sm">
                <span className="size-3 rounded-full" style={{ background: SPACE_META[s].color }} />{SPACE_META[s].label}
                {data.free ? <input type="checkbox" className="ml-auto size-4" checked={on} onChange={(e) => toggle(s, e.target.checked)} aria-label={`${SPACE_META[s].short} 공간 켜기`} data-testid={`space-toggle-${s}`} />
                  : on ? <span className="ml-auto text-xs text-emerald-700" data-testid={`space-on-${s}`}>사용 중</span>
                    : <Link href={`/spaces/locked?space=${s}`} className="ml-auto inline-flex items-center gap-1 text-xs text-ink-2 underline" data-testid={`space-consult-${s}`}><Lock className="size-3" aria-hidden />{saleLabel(s)}</Link>}
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}
