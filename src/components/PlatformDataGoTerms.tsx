'use client';
import { useState } from 'react';
import { api, useApi } from './client';
import { Button, cx, toast } from './ui';

type Row = { id: string; agency: string; name: string; count: number; uses: string; end: string | null; defaultEnd: string | null; edited: boolean; left: number | null; lastFail: { day: string; at: string; msg: string } | null };
type D = { today: string; total: number; stages: number[]; rows: Row[] };

/** #269(대표 12/09) 공공데이터 활용기간 — 끝나기 90·30·7일 전·끝남에 운영자에게 앱 알림 + 메일, 호출이 기간 만료·권한 오류로 실패하면 그날 바로 */
export function PlatformDataGoTerms() {
  const { data, reload } = useApi<D>('/api/platform/datago-terms');
  const [edit, setEdit] = useState<Record<string, string>>({}); const [busy, setBusy] = useState('');
  if (!data) return null;
  async function save(r: Row, end: string | null) {
    setBusy(r.id);
    try { await api('/api/platform/datago-terms', { method: 'PUT', body: { id: r.id, end } }); toast.ok('저장했습니다'); setEdit((e) => { const n = { ...e }; delete n[r.id]; return n; }); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); }
  }
  const soon = data.rows.filter((r) => r.left != null && r.left <= 90).reduce((n, r) => n + r.count, 0);
  const unknown = data.rows.filter((r) => !r.end).reduce((n, r) => n + r.count, 0);
  return (
    <section id="datago-terms" className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="platform-datago-terms">
      <h2 className="text-base font-bold">공공데이터 활용기간 <span className="ml-1 text-xs font-normal text-ink-2">{data.total}건 · 90일 안 {soon}건{unknown ? ` · 날짜 모름 ${unknown}건` : ''}</span></h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-2">끝나기 {data.stages.join('·')}일 전과 끝난 날에 운영자에게 앱 알림과 메일을 보냅니다. 호출이 기간 만료·권한 오류로 실패하면 그날 바로 알립니다. 공공데이터포털에서 연장했으면 새 날짜로 고쳐 주세요.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="text-ink-2"><tr><th className="py-1 pr-2 font-medium">서비스</th><th className="py-1 pr-2 font-medium">끝나는 날</th><th className="py-1 pr-2 text-right font-medium">남은 날</th><th className="py-1 pr-2 font-medium">쓰는 곳</th><th className="py-1 font-medium">최근 실패</th></tr></thead>
          <tbody>
            {data.rows.map((r) => {
              const v = edit[r.id] ?? r.end ?? '';
              const warn = r.left != null && r.left <= 30; const late = r.left != null && r.left < 0;
              return (
                <tr key={r.id} className="border-t border-line align-top" data-testid={`datago-term-${r.id}`}>
                  <td className="py-1.5 pr-2"><span className="text-ink-2">{r.agency}</span> {r.name}{r.count > 1 && <span className="text-ink-2"> {r.count}종</span>}</td>
                  <td className="py-1.5 pr-2">
                    <div className="flex items-center gap-1">
                      <input type="date" value={v} onChange={(e) => setEdit((x) => ({ ...x, [r.id]: e.target.value }))} className="rounded-input border border-line-input px-1.5 py-0.5 text-xs" aria-label={`${r.name} 끝나는 날`} />
                      {edit[r.id] != null && edit[r.id] !== (r.end ?? '') && <Button size="sm" onClick={() => save(r, edit[r.id] || null)} disabled={busy === r.id}>저장</Button>}
                      {r.edited && edit[r.id] == null && <button type="button" className="text-[11px] text-ink-2 underline" onClick={() => save(r, r.defaultEnd)} disabled={busy === r.id}>처음 값</button>}
                    </div>
                  </td>
                  <td className={cx('py-1.5 pr-2 text-right tabular-nums', late ? 'font-semibold text-rose-700' : warn ? 'font-semibold text-amber-700' : '')} data-testid="datago-term-left">{r.left == null ? '모름' : late ? '끝남' : `${r.left}일`}</td>
                  <td className="py-1.5 pr-2 text-ink-2">{r.uses}</td>
                  <td className="py-1.5 text-ink-2">{r.lastFail ? <span className="text-rose-700" title={r.lastFail.msg}>{r.lastFail.day} · {r.lastFail.msg.slice(0, 40)}</span> : '없음'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
