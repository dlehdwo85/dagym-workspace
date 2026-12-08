'use client';
// 12/01 대표 "자료실 문서 정리할 때 필터도 — 컴퓨터에서 정리하듯 이름·수정한 날짜·유형 등등":
// 윈도우 탐색기처럼 ① 열 머리(이름·수정한 날짜·유형·크기·올린 사람)를 눌러 정렬(한 번 더 누르면 반대로) ② 유형·수정한 날짜·올린 사람·크기 필터 ③ 하위 폴더 포함.
// 12/01 대표 "500개 넘어도 되게": 거르기·정렬은 서버가 자료 전체에서 하고(규칙은 src/lib/libraryKinds.ts 하나), 화면은 결과를 200개씩 받는다.
import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, X } from 'lucide-react';
import { Popover } from './TaskQuick';
import { cx, inputCls } from './ui';
import { DATES, KINDS, NO_FILTER, SIZES, SORT_FIRST, dateRange, filterOn, type LibFacets, type LibFilter, type Sort, type SortKey } from '@/lib/libraryKinds';
export * from '@/lib/libraryKinds';

// ---------- 화면 ----------
function Chip({ label, value, active, testId, children, width = 240 }: { label: string; value?: string; active: boolean; testId: string; children: React.ReactNode; width?: number }) {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={ref} type="button" onClick={() => setOpen(true)} aria-expanded={open} data-testid={testId}
        className={cx('inline-flex h-8 max-w-full items-center gap-1 rounded-full border px-3 text-xs', active ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-line bg-white text-ink-2 hover:border-slate-400')}>
        <span className="truncate">{label}{value ? `: ${value}` : ''}</span><ChevronDown className="size-3.5 shrink-0" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} title={label} width={width}>
        <div data-testid={`${testId}-menu`}>{children}</div>
      </Popover>
    </>
  );
}
const optCls = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50';

/** 필터 줄 — 유형(여러 개)·수정한 날짜·올린 사람(여러 개)·크기 + 하위 폴더 포함 + 필터 지우기. facets(개수) 는 서버가 지금 폴더(하위 포함 여부 반영) 전체로 센 값 */
export function LibFilterBar({ facets, f, set, inFolder, shown }: { facets: LibFacets; f: LibFilter; set: (f: LibFilter) => void; inFolder: boolean; shown: number }) {
  const kindCount = new Map(Object.entries(facets.kinds));
  const owners = facets.owners.map((o) => [o.id, o] as const);
  const toggle = <K extends 'kinds' | 'owners'>(k: K, v: LibFilter[K][number]) => set({ ...f, [k]: (f[k] as string[]).includes(v as string) ? (f[k] as string[]).filter((x) => x !== v) : [...f[k], v] });
  const kindVal = f.kinds.length ? `${KINDS.find((k) => k.key === f.kinds[0])!.label}${f.kinds.length > 1 ? ` 외 ${f.kinds.length - 1}` : ''}` : '';
  const dateVal = f.date === 'custom' ? (f.from || f.to ? `${f.from || '처음'} ~ ${f.to || '오늘'}` : '') : f.date ? DATES.find((d) => d.key === f.date)!.label : '';
  const ownerVal = f.owners.length ? `${owners.find(([id]) => id === f.owners[0])?.[1].name ?? '선택'}${f.owners.length > 1 ? ` 외 ${f.owners.length - 1}` : ''}` : '';
  const sizeVal = f.size ? SIZES.find((s) => s.key === f.size)!.label.replace(/ \(.*/, '') : '';
  const on = filterOn(f);
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="lib-filter-bar">
      <Chip label="유형" value={kindVal} active={!!f.kinds.length} testId="lib-filter-kind">
        {KINDS.filter((k) => kindCount.get(k.key) || f.kinds.includes(k.key)).map((k) => (
          <label key={k.key} className={optCls}><input type="checkbox" checked={f.kinds.includes(k.key)} onChange={() => toggle('kinds', k.key)} data-kind={k.key} />
            <span className="flex-1">{k.label}</span><span className="text-xs tabular-nums text-ink-3">{kindCount.get(k.key) ?? 0}</span></label>
        ))}
        {!kindCount.size && <p className="px-2 py-1.5 text-sm text-ink-3">이 폴더에 파일이 없습니다</p>}
      </Chip>
      <Chip label="수정한 날짜" value={dateVal} active={!!dateRange(f.date, new Date(), f)} testId="lib-filter-date" width={260}>
        {DATES.map((d) => (
          <label key={d.key} className={optCls}><input type="radio" name="lib-date" checked={f.date === d.key} onChange={() => set({ ...f, date: d.key })} data-date={d.key || 'all'} /><span>{d.label}</span></label>
        ))}
        {f.date === 'custom' && (
          <div className="grid grid-cols-2 gap-2 px-2 pb-2 pt-1 text-xs text-ink-3">
            <label>부터<input type="date" className={cx(inputCls, 'mt-0.5 h-8 px-2 py-1 text-xs')} value={f.from} max={f.to || undefined} onChange={(e) => set({ ...f, from: e.target.value })} data-testid="lib-filter-from" /></label>
            <label>까지<input type="date" className={cx(inputCls, 'mt-0.5 h-8 px-2 py-1 text-xs')} value={f.to} min={f.from || undefined} onChange={(e) => set({ ...f, to: e.target.value })} data-testid="lib-filter-to" /></label>
          </div>
        )}
      </Chip>
      <Chip label="올린 사람" value={ownerVal} active={!!f.owners.length} testId="lib-filter-owner">
        {owners.map(([id, o]) => (
          <label key={id} className={optCls}><input type="checkbox" checked={f.owners.includes(id)} onChange={() => toggle('owners', id)} /><span className="min-w-0 flex-1 truncate">{o.name}</span><span className="text-xs tabular-nums text-ink-3">{o.n}</span></label>
        ))}
        {!owners.length && <p className="px-2 py-1.5 text-sm text-ink-3">이 폴더에 파일이 없습니다</p>}
      </Chip>
      <Chip label="크기" value={sizeVal} active={!!f.size} testId="lib-filter-size">
        {SIZES.map((s) => (
          <label key={s.key} className={optCls}><input type="radio" name="lib-size" checked={f.size === s.key} onChange={() => set({ ...f, size: s.key })} data-size={s.key || 'all'} /><span>{s.label}</span></label>
        ))}
      </Chip>
      {inFolder && (
        <label className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-white px-3 text-xs text-ink-2" data-testid="lib-filter-sub">
          <input type="checkbox" checked={f.sub} onChange={(e) => set({ ...f, sub: e.target.checked })} />하위 폴더 포함
        </label>
      )}
      {on && <>
        <span className="text-xs text-ink-3" data-testid="lib-filter-count">{shown}개</span>
        <button type="button" onClick={() => set({ ...NO_FILTER, sub: f.sub })} className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-xs text-brand-700 hover:underline" data-testid="lib-filter-clear"><X className="size-3.5" />필터 지우기</button>
      </>}
    </div>
  );
}

/** 목록 열 머리(1280px 이상, 올린 사람은 1440px 이상) — 누르면 그 열로 정렬, 한 번 더 누르면 반대로. 열 폭은 FileRow 의 열과 같게 */
/** sort = null 은 #249 검색 중 '관련도' 순서(어느 열도 고르지 않음) — 열 머리를 누르면 그 정렬 */
export function LibSortHeader({ sort, onSort, allSel, someSel, onSelAll }: { sort: Sort | null; onSort: (s: Sort) => void; allSel: boolean; someSel: boolean; onSelAll: (on: boolean) => void }) {
  const col = (key: SortKey, label: string, cls: string) => {
    const on = !!sort && sort.key === key;
    return (
      <button type="button" onClick={() => onSort(on ? { key, dir: sort!.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: SORT_FIRST[key] })} aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
        className={cx('inline-flex items-center gap-0.5 rounded px-1 text-left hover:bg-slate-100', on ? 'font-semibold text-ink' : 'text-ink-3', cls)} data-testid={`lib-sort-${key}`}>
        {label}{on && (sort!.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
      </button>
    );
  };
  return (
    <div className="hidden items-center gap-3 border-b border-line px-3 py-1.5 text-xs xl:flex" data-testid="lib-sort-header">
      <input type="checkbox" checked={allSel} ref={(el) => { if (el) el.indeterminate = !allSel && someSel; }} onChange={(e) => onSelAll(e.target.checked)} aria-label="보이는 자료 모두 선택" data-testid="lib-select-all" />
      <span className="w-11 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{col('name', '이름', '')}</span>
      {col('updated', '수정한 날짜', 'w-32 shrink-0')}
      {col('type', '유형', 'w-20 shrink-0')}
      {col('size', '크기', 'w-16 shrink-0 justify-end')}
      {col('owner', '올린 사람', 'hidden w-20 shrink-0 min-[1440px]:inline-flex')}
      <span className="w-36 shrink-0" aria-hidden />
    </div>
  );
}
