'use client';
import { useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Gauge } from 'lucide-react';
import { useApi } from '@/components/client';
import { ReportTabs } from '@/components/ReportTabs';
import { ErrorBox, Modal, PageHeader, Skeleton, cx, fmtDate } from '@/components/ui';

/** 12/21 대표 '업무 성과표': 달별(마감일 기준) 업무 수·완료·기한 안 완료·지연(지우지 않는 기록)·기한 준수율.
 *  대표·관리자 = 회사 전체, 팀장·부서장 = 자기 부서/팀과 아래, 위 부서 구성원 = 아래 부서/팀, 그 밖 = 본인 숫자만 (서버 lib/performance 가 거름) */
type M = { total: number; done: number; onTime: number; lateDone: number; overdueOpen: number; inProgress: number; delays: number; delayedTasks: number; rate: number | null };
const ym = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit' }).format(d).slice(0, 7);
const shift = (m: string, n: number) => { let [y, mo] = m.split('-').map(Number); mo += n; while (mo < 1) { mo += 12; y--; } while (mo > 12) { mo -= 12; y++; } return `${y}-${String(mo).padStart(2, '0')}`; };
const label = (m: string) => `${Number(m.slice(0, 4))}년 ${Number(m.slice(5))}월`;
const tone = (r: number | null) => (r === null ? 'text-ink-3' : r >= 90 ? 'text-emerald-700' : r >= 70 ? 'text-amber-700' : 'text-rose-700');
const bar = (r: number | null) => (r === null ? 'bg-slate-200' : r >= 90 ? 'bg-emerald-500' : r >= 70 ? 'bg-amber-500' : 'bg-rose-500');

function Rate({ r }: { r: number | null }) {
  return <span className={cx('font-semibold tabular-nums', tone(r))}>{r === null ? '—' : `${r}%`}</span>;
}

const COLS: [keyof M, string, string][] = [
  ['total', '업무', '마감일이 이 달인 업무(하위 업무 제외)'],
  ['done', '완료', '끝낸 업무'],
  ['onTime', '기한 안 완료', '마감일 안에 끝냈고 한 번도 마감을 넘긴 적이 없는 업무'],
  ['delays', '지연 기록', '마감을 넘긴 업무 — 나중에 마감일을 옮기거나 지워도 남는 기록'],
  ['overdueOpen', '지금 지연 중', '마감이 지났는데 아직 안 끝난 업무'],
  ['inProgress', '기한 전 진행', '마감이 아직 안 온 진행 중 업무(준수율 계산에서 뺌)'],
];

function Cells({ m, onDelays }: { m: M; onDelays?: () => void }) {
  return (
    <>
      {COLS.map(([k]) => (
        <td key={k} className={cx('px-2 py-2 text-right tabular-nums', k === 'delays' && m.delays > 0 && 'font-semibold text-rose-700', k === 'overdueOpen' && m.overdueOpen > 0 && 'text-rose-700')}>
          {k === 'delays' && m.delays > 0 && onDelays ? <button type="button" onClick={onDelays} className="underline decoration-dotted underline-offset-2 hover:text-rose-900" data-testid="perf-delays-open">{m.delays}</button> : m[k]}
        </td>
      ))}
      <td className="px-2 py-2 text-right"><Rate r={m.rate} /></td>
    </>
  );
}

function Head({ first }: { first: string }) {
  return (
    <thead className="bg-slate-50 text-[12px] text-ink-2">
      <tr>
        <th className="px-2 py-2 text-left font-semibold">{first}</th>
        {COLS.map(([k, l, h]) => <th key={k} title={h} className="whitespace-nowrap px-2 py-2 text-right font-semibold">{l}</th>)}
        <th title="기한 안 완료 ÷ (기한 안 완료 + 그 달 지연 업무 수)" className="whitespace-nowrap px-2 py-2 text-right font-semibold">기한 준수율</th>
      </tr>
    </thead>
  );
}

function Trend({ rows }: { rows: ({ month: string } & M)[] }) {
  return (
    <div className="flex items-end gap-2" data-testid="perf-trend">
      {rows.map((r) => (
        <div key={r.month} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${label(r.month)} · 업무 ${r.total} · 지연 ${r.delays}`}>
          <span className={cx('text-[12px] tabular-nums', tone(r.rate))}>{r.rate === null ? '—' : `${r.rate}%`}</span>
          <div className="flex h-16 w-full max-w-[2.5rem] items-end rounded bg-slate-100"><div className={cx('w-full rounded', bar(r.rate))} style={{ height: `${r.rate ?? 0}%` }} /></div>
          <span className="text-[12px] text-ink-3">{Number(r.month.slice(5))}월</span>
        </div>
      ))}
    </div>
  );
}

export default function PerformancePage() {
  const [month, setMonth] = useState(ym());
  const [team, setTeam] = useState('');
  const [delaysOf, setDelaysOf] = useState<{ id: string; name: string } | null>(null);
  const { data, error, loading, reload } = useApi<any>(`/api/insights/performance?month=${month}${team ? `&team=${team}` : ''}`, [month, team]);
  const dl = useApi<{ items: any[]; capped?: boolean }>(delaysOf ? `/api/insights/performance?delaysOf=${delaysOf.id}&month=${month}` : null, [delaysOf?.id, month]);
  const thisMonth = ym();
  const me: M | undefined = data?.me?.metrics;
  const teamName = data?.teams?.find((t: any) => t.id === team)?.name;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <ReportTabs />
      <PageHeader title="업무 성과" icon={Gauge}
        sub="마감일이 그 달인 업무로 셉니다. 마감을 넘긴 업무는 '지연 기록'으로 남고, 나중에 마감일을 옮기거나 업무를 지워도 지워지지 않습니다." />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-label="이전 달" onClick={() => setMonth(shift(month, -1))} className="rounded-input border border-line bg-white p-1.5 hover:border-brand-600"><ChevronLeft className="size-4" /></button>
        <span className="min-w-[7rem] text-center text-base font-semibold" data-testid="perf-month">{label(month)}</span>
        <button type="button" aria-label="다음 달" disabled={month >= thisMonth} onClick={() => setMonth(shift(month, 1))} className="rounded-input border border-line bg-white p-1.5 hover:border-brand-600 disabled:opacity-40"><ChevronRight className="size-4" /></button>
        {month !== thisMonth && <button type="button" onClick={() => setMonth(thisMonth)} className="text-sm text-brand-700 hover:underline">이번 달</button>}
        {month === thisMonth && <span className="text-[12px] text-ink-3">이번 달은 아직 마감이 안 온 업무가 있어 달이 끝나야 숫자가 굳습니다</span>}
      </div>

      {error ? <ErrorBox error={error} retry={reload} /> : loading && !data ? <Skeleton rows={6} /> : data && (
        <>
          {/* 내 숫자 — 누구나 */}
          <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="perf-me">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">내 업무 · {label(month)}</h2>
              <span className="text-sm text-ink-2">기한 준수율 <span className="text-lg"><Rate r={me?.rate ?? null} /></span></span>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {COLS.map(([k, l, h]) => (
                <div key={k} title={h} className="rounded-input bg-slate-50 px-2 py-2 text-center">
                  <div className="text-[12px] text-ink-2">{l}</div>
                  <div className={cx('text-lg font-semibold tabular-nums', (k === 'delays' || k === 'overdueOpen') && (me?.[k] ?? 0) > 0 && 'text-rose-700')}>
                    {k === 'delays' && (me?.delays ?? 0) > 0 ? <button type="button" className="underline decoration-dotted underline-offset-2" onClick={() => setDelaysOf({ id: 'me', name: '내' })}>{me?.delays}</button> : me?.[k] ?? 0}
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4"><div className="mb-1 text-[12px] text-ink-2">최근 6개월 기한 준수율</div><Trend rows={data.me.trend} /></div>
          </section>

          {data.canSeeOthers && (
            <>
              {data.teams.length > 0 && (
                <section className="overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="perf-teams">
                  <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
                    <h2 className="text-sm font-semibold">부서·팀별 {data.admin ? '(회사 전체)' : '(내가 맡은 부서·팀과 그 아래)'}</h2>
                    {team && <button type="button" onClick={() => setTeam('')} className="text-sm text-brand-700 hover:underline">전체 보기</button>}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] text-sm">
                      <Head first="부서·팀" />
                      <tbody className="divide-y divide-line">
                        {data.teams.map((t: any) => (
                          <tr key={t.id} className={cx('hover:bg-slate-50', team === t.id && 'bg-brand-50')}>
                            <td className="px-2 py-2" style={{ paddingLeft: `${0.5 + t.depth * 1.1}rem` }}>
                              <button type="button" onClick={() => setTeam(team === t.id ? '' : t.id)} className="text-left font-medium hover:text-brand-700" data-testid="perf-team-pick">
                                {t.depth > 0 && <span className="text-ink-3">└ </span>}{t.name}
                              </button>
                              <span className="ml-1 text-[12px] text-ink-3">{t.people}명</span>
                            </td>
                            <Cells m={t.metrics} />
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              <section className="overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="perf-people">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
                  <h2 className="text-sm font-semibold">사람별 {teamName ? `· ${teamName}(아래 부서·팀 포함)` : ''}</h2>
                  <span className="text-[12px] text-ink-3">지연 기록 숫자를 누르면 어떤 업무였는지 봅니다</span>
                </div>
                {data.scopeTrend && <div className="border-b border-line px-4 py-3"><div className="mb-1 text-[12px] text-ink-2">{teamName ?? '보이는 사람 전체'} · 최근 6개월 기한 준수율</div><Trend rows={data.scopeTrend} /></div>}
                {data.people.length === 0 ? <p className="px-4 py-6 text-center text-sm text-ink-3">{data.teamPersonal ? '이 범위에 사람이 없습니다' : '사람별 숫자는 그 부서·팀의 장과 대표·관리자만 봅니다. 위 표의 합계를 보세요.'}</p> : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] text-sm">
                      <Head first="이름" />
                      <tbody className="divide-y divide-line">
                        {data.people.map((p: any) => (
                          <tr key={p.id} className="hover:bg-slate-50">
                            <td className="px-2 py-2"><div className="font-medium">{p.name}</div>{(p.title || p.teams.length > 0) && <div className="truncate text-[12px] text-ink-3">{[p.title, ...p.teams].filter(Boolean).join(' · ')}</div>}</td>
                            <Cells m={p.metrics} onDelays={() => setDelaysOf({ id: p.id, name: p.name })} />
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
          <p className="text-[12px] text-ink-3">기한 준수율 = 기한 안 완료 ÷ (기한 안 완료 + 그 달 지연 업무 수). 마감이 아직 안 온 업무와 마감일이 없는 업무는 빼고 계산합니다. 담당이 바뀌어도 지연은 처음 맡았던 사람 몫으로 남습니다. 팀원 개인 숫자는 대표·관리자와 그 부서·팀의 장만 봅니다. 위 부서 구성원은 아래 부서·팀의 합계만 보고, 아래 부서는 위 부서를 볼 수 없습니다.</p>
        </>
      )}

      <Modal open={!!delaysOf} onClose={() => setDelaysOf(null)} title={`${delaysOf?.name === '내' ? '내' : `${delaysOf?.name ?? ''}님`} 지연 기록 · ${label(month)}`}>
        {dl.error ? <ErrorBox error={dl.error} retry={dl.reload} /> : dl.loading || !dl.data ? <Skeleton rows={3} /> : dl.data.items.length === 0 ? <p className="py-4 text-center text-sm text-ink-3">기록이 없습니다</p> : (
          <ul className="divide-y divide-line text-sm" data-testid="perf-delay-list">
            {dl.data.items.map((d: any, i: number) => (
              <li key={i} className="py-2">
                {d.task_id ? <Link href={`/tasks/${d.task_id}`} className="font-medium hover:text-brand-700">{d.title || '(제목 없음)'}</Link> : <span className="font-medium text-ink-2">{d.title || '(제목 없음)'}</span>}
                <div className="mt-0.5 flex flex-wrap gap-x-3 text-[12px] text-ink-3">
                  <span>그때 마감 {fmtDate(d.due)}</span>
                  {d.done_on ? <span>끝냄 {fmtDate(d.done_on)}</span> : d.alive ? <span className="text-rose-700">아직 안 끝남</span> : null}
                  {!d.masked && !d.alive && <span className="text-amber-700">지운 업무</span>}
                  {d.alive && d.now_due && d.now_due !== d.due && <span className="text-amber-700">마감일 옮김 → {fmtDate(d.now_due)}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {dl.data?.capped && <p className="pt-2 text-[12px] text-amber-700">기록이 많아 앞의 300건만 보입니다</p>}
      </Modal>
    </div>
  );
}
