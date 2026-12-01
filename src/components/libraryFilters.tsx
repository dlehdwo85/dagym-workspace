'use client';
// 12/01 대표 "자료실 문서 정리할 때 필터도 — 컴퓨터에서 정리하듯 이름·수정한 날짜·유형 등등":
// 윈도우 탐색기처럼 ① 열 머리(이름·수정한 날짜·유형·크기·올린 사람)를 눌러 정렬(한 번 더 누르면 반대로) ② 유형·수정한 날짜·올린 사람·크기 필터 ③ 하위 폴더 포함.
// 목록은 이미 받아 둔 자료로 화면에서 거름(서버를 다시 부르지 않음). 수정한 날짜 = 자료의 마지막 수정 시각(updated_at), 날짜 구간은 서울 시간·월요일 시작.
import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, X } from 'lucide-react';
import { Popover } from './TaskQuick';
import { cx, inputCls } from './ui';

export type LibFile = { id: string; title: string; file_name: string; mime_type: string; size_bytes: number; updated_at: string; created_by: string; created_by_name: string; folder: string };

// ---------- 유형 ----------
export const KINDS = [
  { key: 'doc', label: '워크인 문서' }, { key: 'pdf', label: 'PDF' }, { key: 'hwp', label: '한글' }, { key: 'word', label: '워드' },
  { key: 'sheet', label: '엑셀·CSV' }, { key: 'slide', label: '파워포인트' }, { key: 'image', label: '사진·그림' }, { key: 'video', label: '영상' },
  { key: 'audio', label: '소리' }, { key: 'zip', label: '압축' }, { key: 'text', label: '텍스트' }, { key: 'etc', label: '기타' },
] as const;
export type KindKey = (typeof KINDS)[number]['key'];
const extOf = (name: string) => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? '').toLowerCase();
export function kindOf(f: Pick<LibFile, 'mime_type' | 'file_name' | 'title'>): KindKey {
  const m = f.mime_type ?? ''; const e = extOf(f.file_name || f.title);
  if (m === 'application/x-workin-doc') return 'doc';
  if (m === 'application/pdf' || e === 'pdf') return 'pdf';
  if (/hwp|haansoft/.test(m) || ['hwp', 'hwpx', 'hwt'].includes(e)) return 'hwp';
  if (/msword|wordprocessing|opendocument\.text|rtf/.test(m) || ['doc', 'docx', 'rtf', 'odt'].includes(e)) return 'word';
  if (/sheet|excel|csv/.test(m) || ['xls', 'xlsx', 'xlsm', 'csv', 'ods', 'tsv'].includes(e)) return 'sheet';
  if (/presentation|powerpoint/.test(m) || ['ppt', 'pptx', 'key', 'odp'].includes(e)) return 'slide';
  if (/^image\//.test(m)) return 'image';
  if (/^video\//.test(m)) return 'video';
  if (/^audio\//.test(m)) return 'audio';
  if (/zip|compressed|x-7z|x-rar|x-tar|gzip/.test(m) || ['zip', '7z', 'rar', 'tar', 'gz', 'alz', 'egg'].includes(e)) return 'zip';
  if (/^text\//.test(m) || ['txt', 'md'].includes(e)) return 'text';
  return 'etc';
}
/** 유형 칸 글 — 기타는 확장자를 대문자로(탐색기처럼 'DWG 파일') */
export function kindLabel(f: Pick<LibFile, 'mime_type' | 'file_name' | 'title'>) {
  const k = kindOf(f);
  if (k !== 'etc') return KINDS.find((x) => x.key === k)!.label;
  const e = extOf(f.file_name || f.title);
  return e ? `${e.toUpperCase()} 파일` : '파일';
}

// ---------- 수정한 날짜(서울 시간) ----------
export const DATES = [
  { key: '', label: '전체' }, { key: 'today', label: '오늘' }, { key: 'yesterday', label: '어제' }, { key: 'week', label: '이번 주' }, { key: 'lastweek', label: '지난주' },
  { key: 'month', label: '이번 달' }, { key: 'lastmonth', label: '지난달' }, { key: 'year', label: '올해' }, { key: 'lastyear', label: '작년' }, { key: 'older', label: '그 이전' },
  { key: 'custom', label: '날짜 직접 고르기' },
] as const;
const kst = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d); // YYYY-MM-DD
const addDays = (ymd: string, n: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** 그 날짜 구간 [from, to] (YYYY-MM-DD, 양쪽 포함) — 없으면 null */
export function dateRange(key: string, now = new Date(), custom?: { from: string; to: string }): [string, string] | null {
  const t = kst(now); const dow = (new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7; // 월=0
  const mon = addDays(t, -dow); const y = t.slice(0, 4); const m1 = `${t.slice(0, 7)}-01`;
  const lm1 = (() => { const d = new Date(`${m1}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 10); })();
  switch (key) {
    case 'today': return [t, t];
    case 'yesterday': return [addDays(t, -1), addDays(t, -1)];
    case 'week': return [mon, t];
    case 'lastweek': return [addDays(mon, -7), addDays(mon, -1)];
    case 'month': return [m1, t];
    case 'lastmonth': return [lm1, addDays(m1, -1)];
    case 'year': return [`${y}-01-01`, t];
    case 'lastyear': return [`${Number(y) - 1}-01-01`, `${Number(y) - 1}-12-31`];
    case 'older': return ['0000-01-01', `${Number(y) - 2}-12-31`];
    case 'custom': return custom && (custom.from || custom.to) ? [custom.from || '0000-01-01', custom.to || '9999-12-31'] : null;
    default: return null;
  }
}

// ---------- 크기 ----------
const MB = 1048576;
export const SIZES = [
  { key: '', label: '전체', min: 0, max: Infinity }, { key: 's', label: '작음 (1MB 미만)', min: 0, max: MB }, { key: 'm', label: '보통 (1~10MB)', min: MB, max: 10 * MB },
  { key: 'l', label: '큼 (10~100MB)', min: 10 * MB, max: 100 * MB }, { key: 'xl', label: '아주 큼 (100MB 이상)', min: 100 * MB, max: Infinity },
] as const;

// ---------- 필터 · 정렬 ----------
export type LibFilter = { kinds: KindKey[]; date: string; from: string; to: string; owners: string[]; size: string; sub: boolean };
export const NO_FILTER: LibFilter = { kinds: [], date: '', from: '', to: '', owners: [], size: '', sub: false };
export const filterOn = (f: LibFilter) => f.kinds.length > 0 || !!dateRange(f.date, new Date(), f) || f.owners.length > 0 || !!f.size;
export function applyFilter<T extends LibFile>(list: T[], f: LibFilter, now = new Date()): T[] {
  const r = dateRange(f.date, now, f); const sz = SIZES.find((s) => s.key === f.size);
  return list.filter((x) => (!f.kinds.length || f.kinds.includes(kindOf(x)))
    && (!r || (() => { const d = kst(new Date(x.updated_at)); return d >= r[0] && d <= r[1]; })())
    && (!f.owners.length || f.owners.includes(x.created_by))
    && (!sz || !sz.key || (Number(x.size_bytes) >= sz.min && Number(x.size_bytes) < sz.max)));
}

export type SortKey = 'name' | 'updated' | 'type' | 'size' | 'owner';
export type Sort = { key: SortKey; dir: 'asc' | 'desc' };
export const SORT_FIRST: Record<SortKey, 'asc' | 'desc'> = { name: 'asc', updated: 'desc', type: 'asc', size: 'desc', owner: 'asc' };
/** 저장된 정렬 — 예전 값(name·updated·size)도 읽음 */
export function parseSort(v: string | null | undefined): Sort {
  const [k, d] = String(v ?? '').split(':');
  const key = (['name', 'updated', 'type', 'size', 'owner'].includes(k) ? k : 'name') as SortKey;
  return { key, dir: d === 'asc' || d === 'desc' ? d : SORT_FIRST[key] };
}
const coll = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' }); // 탐색기처럼 숫자는 크기대로(파일2 < 파일10)
export function sortFiles<T extends LibFile>(list: T[], s: Sort): T[] {
  const name = (a: T, b: T) => coll.compare(a.title, b.title);
  const cmp: Record<SortKey, (a: T, b: T) => number> = {
    name, updated: (a, b) => a.updated_at.localeCompare(b.updated_at) || name(a, b),
    type: (a, b) => coll.compare(kindLabel(a), kindLabel(b)) || name(a, b), size: (a, b) => Number(a.size_bytes) - Number(b.size_bytes) || name(a, b),
    owner: (a, b) => coll.compare(a.created_by_name ?? '', b.created_by_name ?? '') || name(a, b),
  };
  const sign = s.dir === 'asc' ? 1 : -1;
  return [...list].sort((a, b) => sign * cmp[s.key](a, b));
}
export const SORT_OPTIONS: { v: string; label: string }[] = [
  { v: 'name:asc', label: '이름 (가→하)' }, { v: 'name:desc', label: '이름 (하→가)' }, { v: 'updated:desc', label: '수정한 날짜 (최근 순)' }, { v: 'updated:asc', label: '수정한 날짜 (오래된 순)' },
  { v: 'type:asc', label: '유형' }, { v: 'size:desc', label: '크기 (큰 순)' }, { v: 'size:asc', label: '크기 (작은 순)' }, { v: 'owner:asc', label: '올린 사람' },
];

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

/** 필터 줄 — 유형(여러 개)·수정한 날짜·올린 사람(여러 개)·크기 + 하위 폴더 포함 + 필터 지우기. counts 는 지금 폴더(하위 포함 여부 반영) 기준 */
export function LibFilterBar({ files, f, set, inFolder, shown }: { files: LibFile[]; f: LibFilter; set: (f: LibFilter) => void; inFolder: boolean; shown: number }) {
  const kindCount = useMemo(() => { const m = new Map<string, number>(); for (const x of files) { const k = kindOf(x); m.set(k, (m.get(k) ?? 0) + 1); } return m; }, [files]);
  const owners = useMemo(() => { const m = new Map<string, { name: string; n: number }>(); for (const x of files) { const o = m.get(x.created_by) ?? { name: x.created_by_name || '알 수 없음', n: 0 }; o.n++; m.set(x.created_by, o); } return [...m.entries()].sort((a, b) => coll.compare(a[1].name, b[1].name)); }, [files]);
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
export function LibSortHeader({ sort, onSort, allSel, someSel, onSelAll }: { sort: Sort; onSort: (s: Sort) => void; allSel: boolean; someSel: boolean; onSelAll: (on: boolean) => void }) {
  const col = (key: SortKey, label: string, cls: string) => {
    const on = sort.key === key;
    return (
      <button type="button" onClick={() => onSort(on ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: SORT_FIRST[key] })} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
        className={cx('inline-flex items-center gap-0.5 rounded px-1 text-left hover:bg-slate-100', on ? 'font-semibold text-ink' : 'text-ink-3', cls)} data-testid={`lib-sort-${key}`}>
        {label}{on && (sort.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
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

/** 수정한 날짜 칸(탐색기처럼 연도까지) — 2026-12-01 14:25 (서울 시간) */
export function fmtModified(iso: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
