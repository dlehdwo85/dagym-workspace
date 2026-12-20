'use client';
/** 대표 12/16 '이 시안대로 진행'(docs/handoff/CHAT_REQUEST_2026-12-16_SALES_MKT_PAGE_CLEANUP.md D절) — 영업기회 찾기 공통 틀
 *  밑줄 탭 · 빠른 숫자 4칸(누르면 거르기) · 나눔 단추 · 왼쪽 표 + 오른쪽 상세(좁은 화면은 아래에서 올라오는 창) · 30건씩 쪽 나눔.
 *  색: 공간 색(영업 파랑) — 대표 12/18 '배경과 버튼색 통일'(12/16 '틀만 공간 색'·화면 안 남색은 폐기). 글자 본문 14 · 보조 13 · 칩·열 머리만 11~12. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { Modal, cx, toast } from '@/components/ui';

export const NAVY = 'rgb(var(--brand-600))';
export const PAGE = 30;
export const MAX_SEL = 100;

export function PageHead({ title, sub, action }: { title: string; sub?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-3" data-testid="hub-head">
      <div className="min-w-0 flex-1"><h1 className="text-[22px] font-bold leading-tight text-ink">{title}</h1>
        {sub && <p className="mt-1 text-[13px] text-ink-3">{sub}</p>}</div>
      {action}
    </div>
  );
}

export type TabItem = { key: string; label: string; n?: number | null; href?: string; testId?: string };
/** 밑줄 탭 — 휴대폰은 한 줄 가로 밀기 */
export function UTabs({ items, value, onChange, testId, tail }: { items: TabItem[]; value: string; onChange: (k: string) => void; testId?: string; tail?: React.ReactNode }) {
  const cls = (on: boolean) => cx('-mb-px inline-flex shrink-0 items-baseline gap-1.5 whitespace-nowrap border-b-2 px-2 pb-2.5 pt-1 text-[13px] sm:px-3 sm:text-sm', on ? 'font-semibold text-ink' : 'border-transparent text-ink-2 hover:text-ink');
  const st = (on: boolean) => (on ? { borderColor: NAVY } : undefined);
  const num = (n?: number | null) => (n === null || n === undefined ? null : <span className="text-xs font-normal tabular-nums text-ink-3">{n.toLocaleString('ko-KR')}</span>);
  return (
    <div className="flex flex-wrap items-end gap-x-1 border-b border-line lg:flex-nowrap" data-testid={testId}>
      <div className="-mb-px flex min-w-0 items-end gap-0.5 overflow-x-auto [scrollbar-width:none] sm:gap-1">
      {items.map((t) => t.href
        ? <Link key={t.key} href={t.href} prefetch={false} className={cls(false)} data-testid={t.testId}>{t.label}{num(t.n)}</Link>
        : <button key={t.key} type="button" onClick={() => onChange(t.key)} aria-pressed={value === t.key} className={cls(value === t.key)} style={st(value === t.key)} data-testid={t.testId}>{t.label}{num(t.n)}</button>)}
      </div>
      {tail && <span className="order-first ml-auto flex w-full shrink-0 items-center justify-end gap-3 pb-1.5 lg:order-none lg:w-auto lg:gap-2 lg:pb-2 lg:pl-2">{tail}</span>}
    </div>
  );
}

export type Stat = { key: string; label: string; n: number | null | undefined; tone?: 'red' | 'amber' | 'blue' | 'ink'; on?: boolean; onClick?: () => void; title?: string };
const TONE: Record<string, string> = { red: 'text-red-600', amber: 'text-amber-700', blue: 'text-brand-600', ink: 'text-ink' };
/** 빠른 숫자 4칸 — 누르면 그 조건으로 거르기(다시 누르면 풀림) */
export function QuickStats({ items }: { items: Stat[] }) {
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3" data-testid="hub-quick">
      {items.map((s) => (
        <button key={s.key} type="button" onClick={s.onClick} disabled={!s.onClick} aria-pressed={!!s.on} title={s.title}
          className={cx('flex min-w-0 items-center justify-between gap-2 rounded-card border bg-white px-4 py-3 text-left shadow-card transition-colors', s.on ? 'border-brand-600 ring-1 ring-brand-600' : 'border-line hover:border-slate-300', !s.onClick && 'cursor-default')}
          data-testid={`hub-quick-${s.key}`}>
          <span className="min-w-0 truncate text-[13px] text-ink-2">{s.label}</span>
          <span className={cx('shrink-0 text-xl font-bold tabular-nums', TONE[s.tone ?? 'ink'])}>{s.n === null || s.n === undefined ? '–' : s.n.toLocaleString('ko-KR')}</span>
        </button>))}
    </div>
  );
}

/** 나눔 단추(전체·본공고·사전규격 / 기본 목록·보관함) */
export function Seg({ items, value, onChange, testId }: { items: { key: string; label: string; n?: number | null }[]; value: string; onChange: (k: string) => void; testId?: string }) {
  return (
    <div className="inline-flex shrink-0 rounded-input bg-slate-100 p-0.5 text-[13px]" role="group" data-testid={testId}>
      {items.map((it) => <button key={it.key} type="button" onClick={() => onChange(it.key)} aria-pressed={value === it.key}
        className={cx('whitespace-nowrap rounded-[6px] px-3 py-1', value === it.key ? 'bg-white font-semibold text-ink shadow-card' : 'text-ink-2 hover:text-ink')} data-testid={testId ? `${testId}-${it.key || 'all'}` : undefined}>
        {it.label}{it.n !== undefined && it.n !== null && <span className="ml-1 tabular-nums text-ink-3">{it.n.toLocaleString('ko-KR')}</span>}</button>)}
    </div>
  );
}

/** 거르기 칸(선택 상자) — 한 줄에 같은 높이 */
export const selCls = 'h-9 min-w-0 rounded-input border border-line bg-white px-2.5 text-[13px] text-ink';
export function Sel({ value, onChange, label, options, testId, className }: { value: string; onChange: (v: string) => void; label: string; options: [string, string][]; testId?: string; className?: string }) {
  return <select className={cx(selCls, className)} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} data-testid={testId}>
    {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}{value && !options.some(([k]) => k === value) && <option value={value}>{value}</option>}</select>;
}

/** 거르기 한 줄 — 휴대폰(640 미만)은 찾기 칸만 두고 나머지는 [거르기 n]으로 접음 */
export function FilterRow({ lead, rest, active, testId }: { lead: React.ReactNode; rest: React.ReactNode; active: number; testId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={testId}>
      {lead}
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={cx(selCls, 'lg:hidden', (open || active > 0) && 'border-brand-600 font-semibold')} data-testid="hub-filter-toggle">거르기{active ? ` ${active}` : ''}</button>
      <div className={cx(open ? 'grid' : 'hidden', 'w-full grid-cols-2 items-center gap-2 lg:contents [&>*]:w-full lg:[&>*]:w-auto')}>{rest}</div>
    </div>
  );
}

export function useWide(px = 1280) { // 오른쪽 상세(380px)를 붙여도 공고명이 넉넉한 폭부터
  const [wide, setWide] = useState(false);
  useEffect(() => { const m = window.matchMedia(`(min-width: ${px}px)`); const f = () => setWide(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [px]);
  return wide;
}

/** 왼쪽 표 + 오른쪽 상세. 좁은 화면(1024 미만)은 상세를 아래에서 올라오는 창으로 */
export function Split({ list, detail, title, onClose, empty }: { list: React.ReactNode; detail: React.ReactNode | null; title: string; onClose: () => void; empty?: string }) {
  const wide = useWide();
  if (!wide) return <>{list}{detail && <Modal open onClose={onClose} title={title} wide>{detail}</Modal>}</>;
  // 12/18 가독성 2차(GPT 화면 검수): 고르기 전에는 빈 상세 칸(380px) 없이 표를 넓게 — 이름·기관이 덜 잘림
  if (!detail) return <div className="min-w-0" data-testid="hub-split" data-empty="1">{list}</div>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-4" data-testid="hub-split">
      <div className="min-w-0">{list}</div>
      <aside className="sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto overscroll-contain rounded-card border border-line bg-white p-4 shadow-card" aria-label={title || '상세'} data-testid="hub-side">
        {detail ?? <p className="py-10 text-center text-[13px] text-ink-3">{empty ?? '왼쪽 목록에서 하나를 고르면 여기에 자세히 나옵니다'}</p>}
      </aside>
    </div>
  );
}

export type Col<T> = { key: string; head: React.ReactNode; cls?: string; cell: (r: T) => React.ReactNode; wide?: boolean /* 1024 미만(휴대폰·옆 창을 연 PC)에서는 숨기고 이름 아래 한 줄로 — 12/18 대표 '영업 가독성 떨어짐'(660px 폭에서 열이 찌그러짐) */ };
/** 표 — 행을 누르면 상세. 행에는 선택칸만(행동 단추는 상세에) */
export function Table<T>({ rows, cols, rowKey, rowLabel, active, onRow, sel, onSel, canSel, noSel, rowTestId, rowAttrs, rowStripe, empty, foot }: {
  rowLabel?: (r: T) => string; rows: T[]; cols: Col<T>[]; rowKey: (r: T) => string; active?: string | null; onRow: (r: T) => void;
  sel?: string[]; onSel?: (next: string[]) => void; canSel?: (r: T) => boolean;
  /** 대표 12/21 '얘는 왜 체크박스가 안 보임': 고를 수 없는 줄의 빈칸 대신 까닭 표시(예: 이미 입찰 업무로 넘긴 공고 = '업무 있음') */ noSel?: (r: T) => string | null | undefined; rowTestId?: string; rowAttrs?: (r: T) => Record<string, string | undefined>; rowStripe?: (r: T) => 'red' | 'amber' | null | undefined; empty?: React.ReactNode; foot?: React.ReactNode;
}) {
  const pickable = onSel ? rows.filter((r) => !canSel || canSel(r)).map(rowKey) : [];
  const allOn = pickable.length > 0 && pickable.every((k) => sel?.includes(k));
  const full = (sel?.length ?? 0) >= MAX_SEL; // 한꺼번에 넘기기·취소는 서버가 100건까지
  return (
    <div className="overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="hub-table">
      <table className="w-full table-fixed border-collapse text-sm">
        <thead><tr className="border-b border-line bg-slate-50/70 text-left text-xs text-ink-3">
          {onSel && <th className="w-10 px-3 py-2.5 font-normal"><input type="checkbox" className="size-4 align-middle" checked={allOn} disabled={!pickable.length} onChange={(e) => { if (!e.target.checked) { onSel((sel ?? []).filter((k) => !pickable.includes(k))); return; } const next = [...new Set([...(sel ?? []), ...pickable])]; if (next.length > MAX_SEL) toast.info(`한 번에 ${MAX_SEL}건까지 고를 수 있습니다`); onSel(next.slice(0, MAX_SEL)); }} aria-label="이 쪽 모두 고르기" data-testid="hub-select-all" /></th>}
          {cols.map((c) => <th key={c.key} className={cx('px-3 py-2.5 font-medium', c.cls, c.wide && 'hidden lg:table-cell')}>{c.head}</th>)}
        </tr></thead>
        <tbody>
          {rows.map((r) => { const k = rowKey(r); const on = active === k; return (
            <tr key={k} onClick={() => onRow(r)} tabIndex={0} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onRow(r); } }} aria-label={rowLabel ? `${rowLabel(r)} 자세히` : undefined} className={cx('cursor-pointer border-b border-line align-middle outline-none last:border-b-0 hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600/40', on && 'bg-slate-50')} style={on ? { boxShadow: `inset 3px 0 0 ${NAVY}` } : (() => { const t = rowStripe?.(r); return t ? { boxShadow: `inset 3px 0 0 ${t === 'red' ? '#EF4444' : '#FCD34D'}` } : undefined; })()} aria-selected={on} data-testid={rowTestId} data-id={k} {...(rowAttrs?.(r) ?? {})}>
              {onSel && <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>{!(!canSel || canSel(r)) && noSel?.(r) && <span className="-mx-2 flex flex-col items-center gap-0.5 text-center text-[10px] leading-tight text-ink-3" title={`${noSel(r)} — 이미 넘겨서 다시 고르지 않습니다`} data-testid="hub-sel-done"><Check className="size-4 rounded-[4px] bg-slate-200 p-0.5 text-ink-2" aria-hidden />{noSel(r)}</span>}{(!canSel || canSel(r)) && <input type="checkbox" className="size-4 align-middle" checked={!!sel?.includes(k)} disabled={full && !sel?.includes(k)} title={full && !sel?.includes(k) ? `한 번에 ${MAX_SEL}건까지` : undefined} onChange={(e) => onSel(e.target.checked ? [...(sel ?? []), k] : (sel ?? []).filter((x) => x !== k))} aria-label={rowLabel ? `${rowLabel(r)} 고르기` : '고르기'} data-testid="hub-select" />}</td>}
              {cols.map((c) => <td key={c.key} className={cx('px-3 py-3', c.cls, c.wide && 'hidden lg:table-cell')}>{c.cell(r)}</td>)}
            </tr>); })}
          {!rows.length && <tr><td colSpan={cols.length + (onSel ? 1 : 0)} className="px-3 py-10 text-center text-[13px] text-ink-3">{empty ?? '조건에 맞는 것이 없습니다'}</td></tr>}
        </tbody>
      </table>
      {foot && <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2.5 text-[13px] text-ink-3">{foot}</div>}
    </div>
  );
}

/** 쪽 번호(남색) */
export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  const from = Math.max(1, Math.min(page - 2, pages - 4)); const nums = Array.from({ length: Math.min(5, pages) }, (_, i) => from + i);
  const b = 'inline-flex size-8 items-center justify-center rounded-input border text-[13px] tabular-nums';
  return (
    <span className="ml-auto inline-flex items-center gap-1" data-testid="hub-pager">
      <button type="button" className={cx(b, 'border-line bg-white text-ink-2 disabled:opacity-40')} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="앞 쪽"><ChevronLeft className="size-4" aria-hidden /></button>
      {nums.map((p) => <button key={p} type="button" onClick={() => onPage(p)} aria-current={p === page ? 'page' : undefined} className={cx(b, p === page ? 'border-transparent font-semibold text-white' : 'border-line bg-white text-ink-2')} style={p === page ? { background: NAVY } : undefined}>{p}</button>)}
      <button type="button" className={cx(b, 'border-line bg-white text-ink-2 disabled:opacity-40')} disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="다음 쪽"><ChevronRight className="size-4" aria-hidden /></button>
    </span>
  );
}
export function usePaged<T>(rows: T[], reset: unknown[]) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), reset); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(rows.length / PAGE)); const p = Math.min(page, pages);
  return { page: p, pages, setPage, slice: rows.slice((p - 1) * PAGE, p * PAGE) };
}

/** 상태 칩 — 검토 전 회색 · 검토 중 노랑 · 영업 진행 파랑 · 끝남 초록 · 뺌 연회색 */
export function StateChip({ label, tone, testId }: { label: string; tone: 'gray' | 'amber' | 'blue' | 'green' | 'mute' | 'red' | 'hot'; testId?: string }) {
  const c = { gray: 'bg-slate-100 text-ink-2', amber: 'bg-amber-100 text-amber-900', blue: 'bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-600/15', green: 'bg-emerald-50 text-emerald-800', mute: 'bg-slate-100 text-ink-3', red: 'bg-red-50 text-red-700', hot: 'bg-red-600 font-semibold text-white' }[tone];
  return <span className={cx('inline-block max-w-full truncate whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', c)} data-testid={testId ?? 'hub-state'}>{label}</span>;
}
/** 사업(브랜드) 점 + 이름 */
export function BizDot({ items }: { items?: { key: string; name: string; color: string }[] | null }) {
  if (!items?.length) return <span className="text-ink-3">—</span>;
  return <span className="flex min-w-0 items-center gap-1.5" title={items.map((b) => b.name).join(' · ')} data-testid="bid-business"><span className="size-2 shrink-0 rounded-full" style={{ background: items[0].color }} aria-hidden /><span className="truncate">{items[0].name}{items.length > 1 ? ` 외 ${items.length - 1}` : ''}</span></span>;
}
/** 금액 → '9,008만 원' · '7억 2,000만 원'(1만 원 아래는 반올림 · 원 단위 정확한 값은 상세) */
export function man(v: unknown): string | null {
  const n = Number(v); if (!Number.isFinite(n) || n <= 0) return null;
  const m = Math.round(n / 1e4); if (m < 1) return `${n.toLocaleString('ko-KR')}원`;
  const eok = Math.floor(m / 1e4), rest = m % 1e4;
  return eok ? `${eok}억${rest ? ` ${rest.toLocaleString('ko-KR')}만` : ''} 원` : `${m.toLocaleString('ko-KR')}만 원`;
}
/** 상세 칸 표(값 없는 칸은 숨김) */
export function DL({ rows, testId }: { rows: [string, React.ReactNode][]; testId?: string }) {
  const r = rows.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false);
  if (!r.length) return null;
  return <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm" data-testid={testId}>{r.flatMap(([k, v]) => [<dt key={k} className="text-ink-3">{k}</dt>, <dd key={k + 'v'} className="min-w-0 break-words text-ink">{v}</dd>])}</dl>;
}
/** 상세 맨 아래 주 단추 줄 */
export function ActionBar({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3" data-testid="hub-actions">{children}</div>;
}
