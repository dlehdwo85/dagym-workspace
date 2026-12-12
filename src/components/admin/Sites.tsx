'use client';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { useSession } from '@/components/session';
import { Button, cx, inputCls, refreshBadges, toast } from '@/components/ui';
import { suggestShort } from '@/lib/siteLabel';

type Site = { id: string; name: string; short_name: string | null; short: string; hidden: boolean; reports: number; userIds: string[]; writerUserId?: string | null; reviewerUserId?: string | null };
type Person = { id: string; name: string; title: string | null };
type Row = { key: string; id?: string; name: string; short: string; hidden: boolean; reports: number; userIds: string[]; writer: string; reviewer: string };
const toRows = (sites: Site[]): Row[] => sites.map((x) => ({ key: x.id, id: x.id, name: x.name, short: x.short_name ?? '', hidden: x.hidden, reports: x.reports, userIds: x.userIds, writer: x.writerUserId ?? '', reviewer: x.reviewerUserId ?? '' }));

/**
 * #219(대표 12/05 '담당자별 운영 현장을 고르는 게 보고에서 진행되면 안 됨 — 사용자 관리에서'): 사용자 관리 › 부서·팀 › 현장.
 * 현장 추가·이름·줄임 이름·숨김·순서·지우기 + 현장마다 담당 직원. 현장(지점 보고)을 쓰는 회사에만 보임.
 * 담당 현장은 이름 옆 표시·담당자 고르기 순서에만 쓰고 보는 권한과는 상관없음.
 * #297(대표 12/12 승인 '옮겨 주세요'): 지점 보고 작성 담당(자기 지점만 봄)·검토 담당(모든 지점)도 현장 줄에서 — 보고 화면 [보고 지점]은 읽기만. 작성 담당 후보는 그 현장 담당 직원이 맨 위.
 */
export function SitesSection() {
  const { features } = useSession();
  const on = !!features.branchReport;
  const s = useApi<{ sites: Site[]; users: Person[] }>(on ? '/api/admin/sites' : null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (s.data && !dirty) setRows(toRows(s.data.sites)); }, [s.data, dirty]);
  // 보고 화면의 '사용자 관리 › 현장' 링크(#sites)로 들어오면 이 칸으로
  const ready = !!rows;
  useEffect(() => { if (ready && window.location.hash === '#sites') box.current?.scrollIntoView({ block: 'start' }); }, [ready]);
  if (!on || !rows || !s.data) return null;
  const users = s.data.users;
  const edit = (next: Row[]) => { setRows(next); setDirty(true); };
  const set = (key: string, p: Partial<Row>) => edit(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const move = (k: number, d: number) => { const j = k + d; if (j < 0 || j >= rows.length) return; const n = [...rows]; [n[k], n[j]] = [n[j], n[k]]; edit(n); };
  const addNames = () => {
    const have = new Set(rows.map((r) => r.name.replace(/\s+/g, '')));
    const fresh = Array.from(new Set(add.split(/\n|,|·/).map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean))).filter((n) => !have.has(n.replace(/\s+/g, '')));
    if (!fresh.length) { toast.error('새로 넣을 이름이 없습니다(이미 있음)'); return; }
    edit([...rows, ...fresh.map((name, k) => ({ key: `n${Date.now()}${k}`, name, short: '', hidden: false, reports: 0, userIds: [], writer: '', reviewer: '' }))]); setAdd('');
  };
  const save = async () => {
    setBusy(true);
    try {
      const d = await api<{ sites: Site[]; users: Person[] }>('/api/admin/sites', { method: 'PUT', body: { sites: rows.map((r) => ({ id: r.id, name: r.name.trim(), shortName: r.short.trim() || null, hidden: r.hidden, userIds: r.userIds, writerUserId: r.writer || null, reviewerUserId: r.reviewer || null })) } });
      s.setData(d); setRows(toRows(d.sites)); setDirty(false); refreshBadges(); toast.ok('현장을 저장했습니다');
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const nameOf = (id: string) => users.find((p) => p.id === id)?.name;
  const label = (p: Person) => `${p.name}${p.title ? ` ${p.title}` : ''}`;
  /** #297 지점 보고 작성·검토 담당 1명(비워 둘 수 있음) — first(그 현장 담당 직원)가 맨 위 묶음. 퇴사 등으로 목록에 없는 사람이 들어 있으면 그 이름도 보임 */
  const pick = (r: Row, k: 'writer' | 'reviewer', title: string, first: string[]) => {
    const top = users.filter((p) => first.includes(p.id)); const rest = users.filter((p) => !first.includes(p.id));
    return (
      <label className="flex min-w-0 items-center gap-1.5 text-xs text-ink-2"><span className="shrink-0 whitespace-nowrap">{title}</span>
        <select className={cx(inputCls, 'h-8 w-40 py-0 text-xs')} value={r[k]} onChange={(e) => set(r.key, { [k]: e.target.value } as Partial<Row>)} aria-label={`${r.name} ${title}`} data-testid={`site-${k}`}>
          <option value="">없음</option>
          {r[k] && !users.some((p) => p.id === r[k]) && <option value={r[k]}>(목록에 없는 사람)</option>}
          {top.length > 0 ? <><optgroup label="이 현장 담당">{top.map((p) => <option key={p.id} value={p.id}>{label(p)}</option>)}</optgroup>
            <optgroup label="그 밖">{rest.map((p) => <option key={p.id} value={p.id}>{label(p)}</option>)}</optgroup></>
            : rest.map((p) => <option key={p.id} value={p.id}>{label(p)}</option>)}
        </select>
      </label>
    );
  };
  return (
    <section ref={box} id="sites" className="mt-4 scroll-mt-20 rounded-card border border-line bg-white p-3 shadow-card" data-testid="sites-admin">
      <h2 className="text-base font-semibold">현장</h2>
      <p className="mt-0.5 text-xs text-ink-3">현장마다 담당 직원과 지점 보고 작성·검토 담당을 고릅니다. 담당 현장은 이름 옆 표시와 담당자 고르기 순서에만 쓰고, 보는 권한은 부서·팀 그대로입니다. 보고 작성 담당은 자기 지점 보고만, 검토 담당은 모든 지점 보고를 봅니다.</p>
      {!rows.length ? <p className="mt-3 text-sm text-ink-3">아직 현장이 없습니다. 아래에서 추가하세요.</p> : (
        <ul className="mt-3 divide-y divide-line rounded-input border border-line">
          {rows.map((r, k) => {
            const people = r.userIds.map(nameOf).filter(Boolean) as string[];
            const isOpen = open === r.key;
            return (
              <li key={r.key} className="px-2 py-2" data-testid="site-row" data-name={r.name}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex flex-col text-[10px] text-ink-3">
                    <button type="button" className="h-4 w-6 leading-4" onClick={() => move(k, -1)} aria-label={`${r.name} 위로`} disabled={k === 0}>▲</button>
                    <button type="button" className="h-4 w-6 leading-4" onClick={() => move(k, 1)} aria-label={`${r.name} 아래로`} disabled={k === rows.length - 1}>▼</button>
                  </span>
                  <input className={cx(inputCls, 'h-9 min-w-[140px] flex-1 py-1 text-sm', r.hidden && 'text-ink-3')} value={r.name} maxLength={60} onChange={(e) => set(r.key, { name: e.target.value })} aria-label="현장 이름" data-testid="site-name" />
                  <input className={cx(inputCls, 'h-9 w-24 py-1 text-sm')} value={r.short} maxLength={12} placeholder={suggestShort(r.name) || '줄임 이름'} onChange={(e) => set(r.key, { short: e.target.value })}
                    aria-label="줄임 이름" title="이름 옆·묶음 줄에 보이는 짧은 이름 — 비우면 회색 글자(자동 제안)를 씁니다" data-testid="site-short" />
                  <label className="flex min-h-9 items-center gap-1 text-xs text-ink-2"><input type="checkbox" checked={r.hidden} onChange={(e) => set(r.key, { hidden: e.target.checked })} data-testid="site-hidden" />숨김</label>
                  <button type="button" onClick={() => setOpen(isOpen ? null : r.key)} disabled={r.hidden} aria-expanded={isOpen} data-testid="site-people-toggle"
                    title={r.hidden ? '숨긴 현장은 담당을 바꿀 수 없습니다(배정은 남아 있음)' : undefined}
                    className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-full border border-line px-2.5 text-xs text-ink-2 hover:bg-slate-50 disabled:opacity-50">
                    담당 {people.length}명<ChevronDown className={cx('size-3.5 transition-transform', isOpen && 'rotate-180')} />
                  </button>
                  {r.reports ? <span className="whitespace-nowrap text-[11px] text-ink-3" title="보고서가 있는 현장은 지울 수 없습니다 — 숨김으로 두세요">보고서 {r.reports}</span>
                    : <button type="button" onClick={() => edit(rows.filter((x) => x.key !== r.key))} aria-label={`${r.name} 빼기`} className="inline-flex size-9 items-center justify-center text-ink-3 hover:text-red-600" data-testid="site-delete"><Trash2 className="size-4" /></button>}
                </div>
                {!isOpen && people.length > 0 && <p className="mt-1 truncate pl-8 text-xs text-ink-3" data-testid="site-people-names">{people.join(', ')}</p>}
                <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-8" data-testid="site-report-people">
                  {pick(r, 'writer', '보고 작성 담당', r.userIds)}
                  {pick(r, 'reviewer', '보고 검토 담당', [])}
                </div>
                {isOpen && (
                  <div className="mt-2 flex flex-wrap gap-1.5 pl-8" data-testid="site-people">
                    {users.map((p) => { const on2 = r.userIds.includes(p.id); return (
                      <label key={p.id} className={cx('inline-flex min-h-8 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-2.5 text-xs', on2 ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line text-ink-2')} data-testid="site-person" data-name={p.name}>
                        <input type="checkbox" className="sr-only" checked={on2} onChange={() => set(r.key, { userIds: on2 ? r.userIds.filter((x) => x !== p.id) : [...r.userIds, p.id] })} />{p.name}{p.title ? <span className="text-ink-3"> · {p.title}</span> : null}
                      </label>); })}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input className={cx(inputCls, 'h-9 min-w-[160px] flex-1 text-sm')} value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (add.trim()) addNames(); } }}
          placeholder="새 현장 이름(여러 곳은 쉼표로)" aria-label="새 현장 이름" data-testid="site-add-name" />
        <Button size="sm" variant="secondary" onClick={addNames} disabled={!add.trim()} data-testid="site-add"><Plus />추가</Button>
        <Button size="sm" onClick={save} disabled={busy || !dirty || rows.some((r) => !r.name.trim())} className="ml-auto" data-testid="sites-save">저장</Button>
      </div>
      {dirty && <p className="mt-1 text-right text-[11px] text-amber-700">바꾼 내용은 [저장]을 눌러야 반영됩니다</p>}
    </section>
  );
}
