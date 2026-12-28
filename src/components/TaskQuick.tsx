'use client';
import { RoleBadge } from '@/components/RoleBadge';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useSheetBack } from './backClose';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ArrowUpDown, Bell, CalendarCheck, CalendarDays, Check, Mic, Plus, Repeat, ShieldCheck, UserRound, X } from 'lucide-react';
import { recurPresets } from './pickers';
import { parseTaskText } from '@/lib/nlparse';
import { correctVoice, learnVoice, listen, voiceAvailable, voiceErrorToast } from './voice';
import { TimePick } from './DateTimePickers';
import { api, broadcastRefresh, useApi } from './client';
import { useSession, useTaskPeople, type TaskPerson } from './session';
import { Avatar, Button, DueChip, Modal, cx, inputCls, toast, todayStr } from './ui';
import { showTask } from './TaskPanelHost';
import { OthersBtn, useTeamScope } from './teamScope';

const addDays = (d: string, n: number) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
/** 마감 빠른 선택: 오늘 · 내일 · 이번 주 금요일 · 다음 주 월요일 */
/** 로컬 11/27 19번(대표 화면 '오늘 11/27'·'이번 주 금요일 11/27' — 금요일): 고르기 목록은 같은 날짜를 두 번 보이지 않게 — 이번 주 금요일이 오늘·내일이면 다음 주 금요일, 그래도 겹치면 뺌.
 *  quickDues() 는 목록 거르기(이번 주 등)가 자리로 쓰므로 그대로 */
export function quickDueChoices(): [string, string][] {
  const q = quickDues(); const t = q[0][1];
  const fixed = q.map(([l, d]) => (l === '이번 주 금요일' && d <= addDays(t, 1) ? ['다음 주 금요일', addDays(d, 7)] : [l, d]) as [string, string]);
  const seen = new Set<string>(); return fixed.filter(([, d]) => (seen.has(d) ? false : (seen.add(d), true)));
}
export function quickDues() {
  const t = todayStr();
  const dow = new Date(t + 'T00:00:00Z').getUTCDay(); // 0=일
  const fri = addDays(t, (5 - dow + 7) % 7);
  const nextMon = addDays(t, ((1 - dow + 7) % 7) || 7);
  return [['오늘', t], ['내일', addDays(t, 1)], ['이번 주 금요일', fri], ['다음 주 월요일', nextMon]] as [string, string][];
}

/**
 * 작은 떠 있는 창: 문서 맨 위(포털)에 고정 위치로 띄워 목록 행의 overflow 에 잘리지 않게. 바깥 클릭·Esc 로 닫힘.
 * V11 3번: 휴대폰(<640px)에서는 아래에서 올라오는 시트 — 키보드를 내리고, 상태바·하단 탭·키보드에 가리지 않게(안전 영역), 맨 아래 "완료".
 */
export function Popover({ open, onClose, anchor, children, width = 224, title, doneLabel }: { open: boolean; onClose: () => void; anchor: React.RefObject<HTMLElement | null>; children: React.ReactNode; width?: number; title?: string; doneLabel?: string }) {
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | 'sheet' | null>(null);
  const closeRef = useRef(onClose); closeRef.current = onClose; // 부모가 매번 새 함수를 넘겨도 위치 계산을 다시 돌리지 않게
  useSheetBack(open, onClose); // 로컬 11/27 33번(대표 "뒤로가기를 누르면 홈으로"): 앱 뒤로 버튼 = 이 창만 닫기(휴대폰 아래 시트·PC 떠 있는 창 모두 — 마감일·담당·상태·우선순위·꼬리표 칩)
  useEffect(() => {
    if (!open) { setPos(null); return; }
    // V14 45번: 칩 바로 아래(공간이 모자라면 위)에, 칩 왼쪽에 맞춰 화면 안쪽 8px 안으로. 높이는 그쪽 남은 공간까지 — 넘치면 창 안에서 스크롤
    const place = () => {
      if (window.innerWidth < 640) { setPos('sheet'); return; }
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left));
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
      const down = below >= 360 || below >= above;
      const maxHeight = Math.max(160, Math.min(520, down ? below : above));
      const next = down ? { left, top: r.bottom + 4, maxHeight } : { left, bottom: window.innerHeight - r.top + 4, maxHeight };
      setPos((p) => (p && p !== 'sheet' && p.left === next.left && p.top === next.top && p.bottom === next.bottom && p.maxHeight === next.maxHeight ? p : next));
    };
    if (window.innerWidth < 640) (document.activeElement as HTMLElement | null)?.blur?.(); // 키보드 내림
    place();
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); } };
    window.addEventListener('keydown', h, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('keydown', h, true); window.removeEventListener('resize', place); };
  }, [open, anchor, width]);
  if (!open || !pos || typeof document === 'undefined') return null;
  if (pos === 'sheet') return createPortal(
    <>
      <div className="fixed inset-0 z-[70] bg-slate-900/40" onClick={(e) => { e.stopPropagation(); onClose(); }} />
      <div role="dialog" aria-label={title} data-sheet className="fixed inset-x-0 bottom-0 z-[71] flex max-h-[min(80dvh,calc(100dvh-var(--sat,0px)-24px))] animate-fade-up flex-col rounded-t-card bg-white shadow-pop"
        onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-slate-200" aria-hidden />
        {title && <p className="px-4 pt-2 text-sm font-semibold">{title}</p>}
        <div className="min-h-0 flex-1 overflow-y-auto p-2 [&_button]:min-h-11 [&_button]:text-[15px]">{children}</div>
        <div className="shrink-0 border-t border-line p-2 pb-[calc(var(--sab,0px)+8px)]">
          {/* 대표 12/29: 고른 것이 아직 저장되지 않은 창(지난 마감의 날짜 미리 보기)은 [완료]가 저장처럼 보이지 않게 — 테두리 단추 + 글자(doneLabel) */}
          <button type="button" onClick={onClose} className={cx('h-12 w-full rounded-input text-base font-semibold', doneLabel ? 'border border-line bg-white text-ink-2' : 'bg-brand-600 text-white')} data-testid="sheet-done">{doneLabel ?? '완료'}</button>
        </div>
      </div>
    </>,
    document.body,
  );
  return createPortal(
    <>
      <div className="fixed inset-0 z-[70]" onClick={(e) => { e.stopPropagation(); onClose(); }} />
      <div role="dialog" aria-label={title} data-popover className="fixed z-[71] animate-fade-up overflow-y-auto overscroll-contain rounded-card border border-line bg-white p-1 shadow-pop" style={{ ...pos, width }} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>{children}</div>
    </>,
    document.body,
  );
}

/** #220 ③: 고르기 목록 이름은 자르지도 꺾지도 않는다 — 직함·현장은 아래 줄에서 줄여 보인다 */
function PersonLabel({ u, me }: { u: { name: string; role?: string | null; is_demo?: boolean | null; title?: string | null }; me: boolean }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-1"><span className="whitespace-nowrap" data-testid="option-name">{u.name}{me ? ' (나)' : ''}</span><RoleBadge role={u.role} guest={u.is_demo} /></span>
      {u.title && <span className="block truncate text-xs text-ink-3" title={u.title}>{u.title}</span>}
    </span>
  );
}

/** V11 3번: 시각은 큰 버튼 격자(09:00~18:00, 30분) + "직접"(15분 목록) */
const GRID_TIMES = Array.from({ length: 19 }, (_, i) => `${String(9 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
function TimeGrid({ value, onChange, label }: { value: string | null | undefined; onChange: (v: string | null) => void; label: string }) {
  return (
    <div className="px-1.5 py-1">
      <div className="mb-1 text-xs text-ink-2">시각</div>
      <div className="grid grid-cols-4 gap-1" role="group" aria-label={`시각 빠른 선택 (${label})`}>
        <button type="button" onClick={() => onChange(null)} aria-pressed={!value} className={cx('rounded-input border px-1 py-1.5 text-xs', !value ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-line')}>없음</button>
        {GRID_TIMES.map((t) => (
          <button key={t} type="button" onClick={() => onChange(t)} aria-pressed={value === t} className={cx('rounded-input border px-1 py-1.5 text-xs tabular-nums', value === t ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-line')}>{t}</button>
        ))}
      </div>
      <label className="mt-1.5 flex items-center gap-2 text-sm"><span className="shrink-0 text-xs text-ink-2">직접</span>
        <TimePick className="min-w-0 flex-1 rounded border border-line px-1.5 py-1 text-sm" value={value} onChange={onChange} ariaLabel={`${label} 직접 시각`} />
      </label>
    </div>
  );
}

/** 마감일 칩: 누르면 빠른 선택 + 날짜 선택 */
export function DuePicker({ value, onChange, status, label = '마감일', compact, emptyText, time, onTime, onDateTime, onExtend, extendLabel }: { value: string | null | undefined; onChange: (v: string | null) => unknown; status?: string; label?: string; compact?: boolean; emptyText?: string; time?: string | null; onTime?: (v: string | null) => unknown; onDateTime?: (d: string, v: string | null) => unknown; onExtend?: () => void; extendLabel?: string }) {
  const [open, setOpen] = useState(false);
  // 대표 12/23 '마감일 다시 설정하려고 눌렀는데 오늘 날짜로 안 바뀌어 있었음': 달력 칸의 시작 날짜 = 지금 마감(오늘 이후일 때), 마감 없음·이미 지남이면 오늘
  //   (칸에 날짜만 미리 보여 줄 뿐 — 고르기 전에는 바뀌지 않음, 오늘로 바로 바꾸려면 위 '오늘')
  const today = todayStr();
  const [draft, setDraft] = useState('');
  useEffect(() => { if (open) setDraft(value && value >= today ? value : today); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // 로컬 11/27 18번: 고른 값이 [마감 연장] 창으로 가면(onChange·onTime 이 true) 팝오버를 닫음 — 시각이 있으면 날짜를 고른 뒤에도 열어 둬 시각을 이어서 고름
  // 대표 12/29 '1일 지남을 오늘 날짜로 마감 지으려 했는데 불가함': 지난 마감(또는 마감 없음)이면 날짜 칸에 오늘이 미리 보이지만 저장된 값은 아니다.
  //   그 상태에서 ① 달력에서 같은 날을 다시 눌러도 브라우저가 알리지 않고 ② 시각을 고르면 시각만 저장돼 계속 '지남'으로 남았다
  //   → 시각을 고르면 칸에 보이는 날짜도 함께 저장(onDateTime: 한 번에, 없으면 날짜 → 시각 순서로) · 아래 '○/○로 바꾸기' 단추를 크게
  const unsaved = !value || value < today; // 날짜 칸에 보이는 날짜(draft)가 아직 저장되지 않은 상태
  const [picked, setPicked] = useState(false); // 이번에 연 뒤 날짜를 골랐는지 — 고른 뒤에는 '바꾸기' 단추를 숨김(이미 보냄)
  useEffect(() => { if (open) setPicked(false); }, [open]);
  const pickDate = (d: string | null) => { setDraft(d ?? today); setPicked(true); if (onChange(d) === true || !onTime) setOpen(false); };
  const pickTime = (v: string | null) => {
    if (unsaved && draft && onDateTime) { setPicked(true); if (onDateTime(draft, v) === true) setOpen(false); return; }
    if (unsaved && draft && value) { setPicked(true); if (onChange(draft) === true) { setOpen(false); return; } } // 한 번에 받는 곳이 없으면 날짜부터(지난 마감일 때만 — 마감 없음은 예전 그대로)
    if (onTime?.(v) === true) setOpen(false);
  };
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <span className="relative inline-flex min-w-0 max-w-full">{/* #256 겹침 금지: 마감 칸(136px)보다 긴 칩은 칸 안에서 … */}
      <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} onPointerDown={(e) => e.stopPropagation()} aria-label={label} aria-haspopup="dialog" aria-expanded={open} data-testid="due-picker"
        /* 대표 10/20 23:40: 날짜 버튼이 시각 칩보다 작음 → 최소 높이 32px(터치 40px), 달력 아이콘 + 날짜, 비어 있으면 테두리 버튼 */
        className={cx('hit inline-flex min-h-8 max-w-full min-w-0 items-center rounded-input hover:bg-slate-100', !value && 'gap-1.5 border border-line bg-white text-sm text-ink-2', !value && (compact ? 'w-9 justify-center px-0' : 'px-2.5'), value && 'gap-1 px-1.5')}>
        {value ? <span className="inline-flex min-w-0 max-w-full items-center gap-1">{/* 로컬 10/22(#427): 마감 칩에 달력 아이콘이 이미 있어 바깥 아이콘은 뺌(기한 지남 줄이 칸 밖으로 넘쳤다) */}<DueChip due={value} status={status} time={time} />{/* 349차 #929: 시간은 칩 안(날짜 → 시간 → D-n 순서) */}</span> : <><CalendarDays className="size-4" />{compact ? '' : emptyText ?? '마감일'}</>}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} title={label} width={onTime ? 300 : 260} doneLabel={value && unsaved && !picked ? '바꾸지 않고 닫기' : undefined}>
        {/* V32 4: 마감 연장(담당자 = 요청자에게 요청, 요청자 = 바로) — 목록에서도 상세에 들어가지 않고 */}
        {onExtend && <button type="button" onClick={() => { setOpen(false); onExtend(); }} data-testid="due-extend-open"
          className="mb-1 flex w-full items-center gap-2 rounded-input bg-amber-50 px-2.5 py-2 text-left text-sm font-semibold text-amber-900 hover:bg-amber-100"><CalendarDays className="size-4" />{extendLabel ?? '마감 연장'}</button>}
        {quickDueChoices().map(([l, d]) => (
          <button key={l} type="button" onClick={() => pickDate(d)} className="flex w-full items-center justify-between rounded-input px-2.5 py-1.5 text-left text-sm hover:bg-slate-50">
            <span>{l}</span><span className="text-xs text-ink-3 tabular-nums">{Number(d.slice(5, 7))}/{Number(d.slice(8))}</span>
          </button>
        ))}
        {/* 대표 10/20 23:40: 날짜(넓게)·시각(좁게) 한 줄 두 칸, 둘 다 높이 40px */}
        <div className="flex items-center gap-1.5 px-1.5 py-1.5" data-testid="due-date-row">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-input border border-line bg-white px-2.5 text-sm hover:border-slate-300 focus-within:border-brand-500"><CalendarDays className="size-4 shrink-0 text-ink-3" />
            <input type="date" className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none" value={draft} onChange={(e) => pickDate(e.target.value || null)} aria-label={`${label} 날짜 선택`} data-testid="due-date-input" /></label>
          {onTime && <TimePick className="h-10 w-24 shrink-0 rounded-input border border-line bg-white px-1.5 text-sm text-ink-2 hover:border-slate-300" value={time?.slice(0, 5) ?? ''} onChange={pickTime} ariaLabel={`${label} 시각`} emptyLabel="시각" />}
        </div>
        {/* 날짜 칸에 미리 보인 날짜를 그대로 쓰려면 달력에서 같은 날을 다시 눌러도 바뀌지 않으므로(브라우저 동작) '이 날짜로 정하기' 단추를 함께 둠 */}
        {unsaved && !picked && <div className="px-1.5 pb-1.5" data-testid="due-now">
          <p className={cx('px-1 pb-1 [text-wrap:balance]', value ? 'text-[13px] font-medium text-red-700' : 'text-[12px] text-ink-3')}>{value ? `지난 마감 ${Number(value.slice(5, 7))}/${Number(value.slice(8))} · 아직 바뀌지 않음` : '지금 마감 없음'}</p>
          {draft && <button type="button" onClick={() => pickDate(draft)} className="flex min-h-10 w-full items-center justify-center rounded-input bg-brand-600 px-2 text-sm font-semibold text-white hover:bg-brand-700" data-testid="due-apply-draft">마감을 {Number(draft.slice(5, 7))}/{Number(draft.slice(8))}{draft === today ? '(오늘)' : ''}로 {value ? '바꾸기' : '정하기'}</button>}
        </div>}
        {/* V6 10번: 날짜 다음에 시각(15분, 기본 없음) */}
        {value && onTime && <TimeGrid value={time?.slice(0, 5) ?? null} onChange={pickTime} label={label} />}
        {value && <button type="button" data-testid="due-clear" onClick={() => { onChange(null); onTime?.(null); setOpen(false); }} className="flex w-full items-center gap-1.5 rounded-input px-2.5 py-1.5 text-left text-sm text-ink-2 hover:bg-slate-50"><X className="size-3.5" />마감일 지우기</button>}
      </Popover>
    </span>
  );
}

const byMeThenName = (me: string) => (a: { id: string; name: string }, b: { id: string; name: string }) => (a.id === me ? -1 : b.id === me ? 1 : a.name.localeCompare(b.name, 'ko'));
/**
 * #212 담당 현장(대표 12/05 '본사에서 팀장들에게 업무 내릴 때'): 담당자 고르기에서 현장을 고르면 그 현장 담당이 맨 위(나머지는 그대로 아래).
 * 회사에 현장 목록이 있고 담당 현장을 정한 사람이 있을 때만 보인다 · 이름 검색에 현장 이름도 맞춘다 · 보는 권한과는 상관없음
 */
function useSiteSort(people: TaskPerson[]) {
  const { dir } = useSession();
  const [site, setSite] = useState('');
  const sites = dir.sites ?? [];
  const on = sites.length > 0 && people.some((p) => p.site_ids?.length);
  const names = (p: TaskPerson) => (p.site_ids ?? []).map((id) => sites.find((x) => x.id === id)).filter(Boolean).map((x) => `${x!.name} ${x!.short}`).join(' ');
  const sorted = on && site ? [...people.filter((p) => p.site_ids?.includes(site)), ...people.filter((p) => !p.site_ids?.includes(site))] : people;
  const hit = (p: TaskPerson) => !!site && !!p.site_ids?.includes(site);
  const el = on ? (
    <select className="mb-1 h-8 w-full rounded-input border border-line bg-white px-2 text-[13px] text-ink-2" value={site} onChange={(e) => setSite(e.target.value)} aria-label="현장 고르기 — 그 현장 담당이 맨 위" data-testid="assignee-site">
      <option value="">현장 고르기 — 그 현장 담당이 맨 위</option>
      {sites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </select>
  ) : null;
  return { sorted, el, hit, match: (p: TaskPerson, q: string) => !q || p.name.includes(q) || (p.title ?? '').includes(q) || (on && names(p).includes(q)) };
}
/** 고른 현장의 담당 표시(담당자 고르기 줄) */
const SiteHit = () => <span className="shrink-0 rounded bg-brand-50 px-1 text-[12px] font-medium text-brand-700" data-testid="site-hit">현장 담당</span>;
/** 대표 12/04: 내 사람 목록 밖의 본사 사람(업무 요청 전용)에 붙는 작은 표시 — 이 사람의 다른 업무·일정은 보이지 않는다 */
export function HqTag({ p }: { p: TaskPerson }) {
  return p.ask ? <span className="shrink-0 rounded bg-slate-100 px-1 text-[12px] font-medium text-ink-2" data-testid="hq-tag" title="본사 직원 — 업무를 요청할 수 있어요(이 사람의 다른 업무는 보이지 않습니다)">본사</span> : null;
}
/** 담당자 칩: 아바타를 누르면 사람 선택. role="요청자"면 요청자(업무를 부여한 사람) 선택 — 이름이 함께 보이는 작은 칩 */
export function AssigneePicker({ value, name, onChange, size = 24, role = '담당자', withName, textOnly }: { value: string | null | undefined; name?: string | null; onChange: (id: string | null) => void; size?: number; role?: '담당자' | '요청자'; withName?: boolean; textOnly?: boolean }) {
  const { dir, user } = useSession();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const all = useTaskPeople(); // 대표 12/04: 담당자 고르기에는 본사 사람도(업무 요청) — 요청자 고르기는 내 사람 목록 그대로
  const ss = useSiteSort([...(role === '담당자' ? all : dir.users)].sort(byMeThenName(user.id)));
  const ts = useTeamScope(ss.sorted, [value], (u) => ss.match(u, q), role === '담당자' ? undefined : null); // #220 고른 팀 사람 먼저
  const shown = ts.list.filter((u) => ss.match(u, q));
  const cur = all.find((u) => u.id === value);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <span className={textOnly ? 'relative inline-flex min-w-0 max-w-full' : 'relative inline-flex'}>
      {textOnly ? (() => { const who = cur ?? dir.users.find((u) => u.id === value); const txt = `${who?.name ?? name ?? '없음'}${who?.title ? ` ${who.title}` : ''}`; return (
        // #255 업무 목록 요청자 칸: '이름 직함' 글자만(얼굴·배지 없음) — 칸보다 길면 …, 전체는 마우스 올림 글
        <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); setQ(''); }} onPointerDown={(e) => e.stopPropagation()} aria-label={`${role}: ${txt}`} aria-haspopup="dialog" aria-expanded={open} title={txt}
          className="hit block min-w-0 max-w-full truncate rounded py-0.5 text-left text-xs text-ink-2 hover:bg-slate-100 hover:text-ink" data-testid={role === '요청자' ? 'requester-picker' : 'assignee-picker'}>{txt}</button>); })() :
      <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); setQ(''); }} onPointerDown={(e) => e.stopPropagation()} aria-label={`${role}: ${cur?.name ?? name ?? '없음'}`} aria-haspopup="dialog" aria-expanded={open}
        className={withName ? 'hit inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pl-0.5 pr-2 text-xs text-ink-2 hover:bg-slate-100' : 'hit rounded-full hover:ring-2 hover:ring-accent-500/30'} data-testid={role === '요청자' ? 'requester-picker' : 'assignee-picker'}>
        <Avatar id={value} name={cur?.name ?? name ?? null} size={size} />{withName && <span className="truncate">{cur?.name ?? name ?? '없음'}{cur?.title && <span className="hidden text-ink-3 sm:inline"> · {cur.title}</span>}</span>}
      </button>}
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} title={`${role} 선택`}>
        {role === '담당자' && ss.el}
        <input autoFocus={typeof window !== 'undefined' && window.innerWidth >= 640} className="mb-1 w-full rounded-input border border-line px-2 py-1 text-sm" placeholder="이름·직책 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="담당자 검색" />
        <div className="max-h-60 overflow-y-auto">
          {shown.map((u) => (
            <button key={u.id} type="button" onClick={() => { onChange(u.id); setOpen(false); }} className="flex w-full items-center gap-2 rounded-input px-2 py-1.5 text-left text-sm hover:bg-slate-50" data-testid="assignee-option">
              <Avatar id={u.id} name={u.name} size={22} badge={false} /><PersonLabel u={u} me={u.id === user.id} />{ss.hit(u) && <SiteHit />}<HqTag p={u} />{u.id === value && <Check className="size-4 text-accent-600" />}
            </button>
          ))}
          {!shown.length && <p className="px-2 py-1.5 text-xs text-ink-3">찾는 사람이 없습니다</p>}
        </div>
        <div className="px-1 pt-1 empty:hidden"><OthersBtn ts={ts} q={q} /></div>
        {value && role === '담당자' && <button type="button" onClick={() => { onChange(null); setOpen(false); }} className="flex w-full items-center gap-2 rounded-input px-2 py-1.5 text-left text-sm text-ink-2 hover:bg-slate-50"><UserRound className="size-4" />담당자 없음</button>}
      </Popover>
    </span>
  );
}

/** V12 5번: 담당자 여러 명(체크). 대표 10/23 #475: 2명 이상이면 기본 = 한 업무를 함께 담당(첫 사람 = 주 담당), '각자 1건씩'도 고를 수 있음. 빈 배열 = 담당자 없음 */
export function MultiAssigneePicker({ values, onChange, mode = 'together', onMode }: { values: string[]; onChange: (ids: string[]) => void; mode?: 'together' | 'each'; onMode?: (m: 'together' | 'each') => void }) {
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLButtonElement>(null);
  const all = useTaskPeople();
  const ss = useSiteSort([...all].sort(byMeThenName(user.id)));
  const ts = useTeamScope(ss.sorted, values, (u) => ss.match(u, q)); // #220
  const shown = ts.list.filter((u) => ss.match(u, q));
  const names = values.map((id) => all.find((u) => u.id === id)?.name ?? '').filter(Boolean);
  const label = !values.length ? '없음' : values.length === 1 ? names[0] : `${names[0]} 외 ${values.length - 1}명`;
  return (
    <span className="relative inline-flex">
      <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); setQ(''); }} onPointerDown={(e) => e.stopPropagation()} aria-label={`담당자: ${label}`} aria-haspopup="dialog" aria-expanded={open}
        className="inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pl-0.5 pr-2 text-xs text-ink-2 hover:bg-slate-100" data-testid="assignee-picker">
        <Avatar id={values[0] ?? null} name={names[0] ?? null} size={20} /><span className="truncate">{label}{values.length === 1 && all.find((u) => u.id === values[0])?.title && <span className="hidden text-ink-3 sm:inline"> · {all.find((u) => u.id === values[0])!.title}</span>}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} title="담당자 선택 (여러 명 가능)">
        <p className="px-2 pb-1 text-[12px] text-ink-3">여러 명 선택 — 처음 고른 사람이 주 담당{onMode ? ', 기본은 한 업무를 함께 담당' : ''}</p>
        {onMode && values.length > 1 && <div className="mb-1 flex flex-wrap gap-2 px-2 text-xs" role="radiogroup" aria-label="여러 명 방식">
          <label className="flex items-center gap-1"><input type="radio" name="inlineMultiMode" checked={mode === 'together'} onChange={() => onMode('together')} data-testid="inline-multi-together" />함께 담당(1건)</label>
          <label className="flex items-center gap-1"><input type="radio" name="inlineMultiMode" checked={mode === 'each'} onChange={() => onMode('each')} data-testid="inline-multi-each" />각자 1건씩</label></div>}
        {ss.el}
        <input autoFocus={typeof window !== 'undefined' && window.innerWidth >= 640} className="mb-1 w-full rounded-input border border-line px-2 py-1 text-sm" placeholder="이름·직책 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="담당자 검색" />
        <div className="max-h-60 overflow-y-auto">
          {shown.map((u) => { const on = values.includes(u.id); return (
            <button key={u.id} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => onChange(on ? values.filter((x) => x !== u.id) : [...values, u.id])} className="flex w-full items-center gap-2 rounded-input px-2 py-1.5 text-left text-sm hover:bg-slate-50" data-testid="assignee-option">
              <span className={cx('flex size-4 items-center justify-center rounded border', on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300')}>{on && <Check className="size-3" />}</span>
              <Avatar id={u.id} name={u.name} size={22} badge={false} /><PersonLabel u={u} me={u.id === user.id} />{ss.hit(u) && <SiteHit />}<HqTag p={u} />
            </button>); })}
          {!shown.length && <p className="px-2 py-1.5 text-xs text-ink-3">찾는 사람이 없습니다</p>}
        </div>
        <div className="px-1 pt-1 empty:hidden"><OthersBtn ts={ts} q={q} /></div>
        {values.length > 0 && <button type="button" onClick={() => onChange([])} className="flex w-full items-center gap-2 rounded-input px-2 py-1.5 text-left text-sm text-ink-2 hover:bg-slate-50"><UserRound className="size-4" />담당자 없음</button>}
      </Popover>
    </span>
  );
}

/** #170(대표 12/03 '공동 업무 묶음 추가 줄 — 담당자 여러 명 고르기가 열린 상태로'): 함께 맡을 사람 칩이 처음부터 펼쳐져 있음.
 *  누르면 고름·다시 누르면 뺌, 처음 고른 사람 = 주 담당. 사람이 많으면 이름 검색, 칸은 높이 제한(안에서 스크롤) */
function CollabPeople({ values, onChange, nudge }: { values: string[]; onChange: (ids: string[]) => void; nudge: number }) {
  const { user } = useSession();
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const people = [...useTaskPeople()].sort(byMeThenName(user.id));
  const ss = useSiteSort(people);
  const ts = useTeamScope(ss.sorted, values, (u) => ss.match(u, q)); // #220 고른 팀 사람만, [다른 팀 사람 보기]로 전원
  const shown = ts.list.filter((u) => ss.match(u, q));
  // 한 명만 고르고 저장을 누르면: 칸을 보이게 하고 아직 안 고른 첫 사람에 초점
  useEffect(() => { if (!nudge || !box.current) return; box.current.scrollIntoView({ block: 'nearest' }); (box.current.querySelector('button[aria-pressed="false"]') as HTMLButtonElement | null)?.focus(); }, [nudge]);
  return (
    <div className="px-3 pb-2 pl-12" data-testid="collab-people">
      <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-xs font-semibold text-ink">함께 맡을 사람</span>
        <span className={cx('text-[12px]', values.length < 2 ? 'text-violet-700' : 'text-ink-3')} data-testid="collab-people-count">{values.length}명 선택 · 2명 이상, 처음 고른 사람이 주 담당</span>
        {people.length > 8 && <input className="h-7 w-32 rounded-input border border-line px-2 text-xs" placeholder="이름·직책 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="함께 맡을 사람 검색" />}
        {ss.el && <span className="w-44 [&>select]:mb-0 [&>select]:h-7 [&>select]:text-xs">{ss.el}</span>}
      </div>
      <div ref={box} className="flex max-h-[7.5rem] flex-wrap gap-1.5 overflow-y-auto" role="group" aria-label="함께 맡을 사람">
        {shown.map((u) => { const on = values.includes(u.id); const i = values.indexOf(u.id); return (
          <button key={u.id} type="button" aria-pressed={on} onClick={() => onChange(on ? values.filter((x) => x !== u.id) : [...values, u.id])} data-testid="collab-person" data-name={u.name}
            title={[i === 0 ? '주 담당' : '', u.name, u.title].filter(Boolean).join(' · ')}
            className={cx('inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border pl-1 pr-2.5 text-xs sm:h-8', on ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-line bg-white text-ink-2 hover:bg-slate-50')}>
            {/* #220(대표 12/05 '칩 이름이 잘려 누구인지 안 보임'): 이름은 자르지 않고, 직함·현장 글자는 칩에서 뺌(누르고 있으면·마우스를 올리면 전체) */}
            <Avatar id={u.id} name={u.name} size={22} badge={false} /><span className="whitespace-nowrap" data-testid="collab-person-name">{u.name}{u.id === user.id ? ' (나)' : ''}</span><HqTag p={u} />
            {on && <Check className="size-3.5 shrink-0" aria-hidden />}
          </button>); })}
        {!shown.length && <span className="text-xs text-ink-3">찾는 사람이 없습니다</span>}
        <OthersBtn ts={ts} q={q} />
      </div>
    </div>
  );
}

/** V5 반복 칩: 안 함·매일·평일·매주·매월… (반복은 마감일 기준 — 마감이 없으면 오늘을 마감으로) */
/** V8 4번 음성 받아쓰기: 지원 안 되면(일부 앱 WebView) 키보드의 마이크로 말하도록 안내 — 날짜·담당자 인식은 입력한 문장에도 적용됨 */
// 365차 #985·#986(대표 갤럭시 업무 녹음): 멈춤을 다시 눌러도 멈추지 않고 새 녹음이 또 켜졌다(멈추는 손잡이를 버리고 있었음) →
// 듣는 중에 다시 누르면 지금 녹음을 멈추고 화면을 바로 멈춤 상태로 바꾼다(들은 글은 그대로 넣음)
let voiceStop: (() => void) | null = null;
export function voiceInput(setListening: (v: boolean) => void, onText: (t: string) => void) {
  if (voiceStop) { const s = voiceStop; voiceStop = null; setListening(false); s(); return; }
  if (!voiceAvailable()) { voiceErrorToast('unsupported'); return; }
  setListening(true);
  let over = false;
  const my = listen({ onEnd: async (r, e) => {
    over = true; if (voiceStop === my) voiceStop = null;
    if (!r) { setListening(false); voiceErrorToast(e); return; }
    const c = await correctVoice(r); // V24 회사 단어장 보정
    setListening(false);
    if (c.fixes.length) learnVoice(c.fixes, true);
    if (c.text.trim()) onText(c.text.trim());
  } });
  if (!over) voiceStop = my;
}

/** V8 6번: 담당자가 그날 연차·출장·공휴일이면 알려 준다(배정은 그대로) */
/** V36 2: 배정은 그대로 하고, 지금 휴가·출장 중인 담당자는 "복귀 후 확인" 안내만 */
export function noteAway(r: any) {
  const away: { name: string; label: string }[] = r?.away ?? [];
  if (away.length) toast.info(`${away.map((a) => `${a.name}님 ${a.label}`).join(', ')} — 배정은 했고, 복귀 후 확인합니다`);
}
export function warnAway(userId: string, date: string, name: string) {
  api(`/api/availability?userId=${userId}&date=${date}`).then((r: any) => {
    const d = r?.days?.[0];
    if (d?.away || d?.holiday) toast.info(`${name}님은 ${date.slice(5).replace('-', '/')}에 ${d.holiday ? `공휴일(${d.holiday})` : '연차·출장(부재)'}입니다 — 마감일을 확인하세요`);
  }).catch(() => {});
}

/** V8 8번 🔔 미리 알림 칩: 업무마다 최대 3개, 비우면 각자 기본(시간 있는 업무 60분 전·날짜만은 당일 09시) */
const REMIND_OPTS: [number, string][] = [[0, '마감 시각'], [10, '10분 전'], [30, '30분 전'], [60, '1시간 전'], [120, '2시간 전'], [1440, '하루 전'], [4320, '3일 전']];
export const remindLabel = (m: number) => REMIND_OPTS.find((x) => x[0] === m)?.[1] ?? (m >= 1440 ? `${Math.round(m / 1440)}일 전` : m >= 60 ? `${Math.round(m / 60)}시간 전` : `${m}분 전`);
export function BellChip({ value, onChange, label = '미리 알림' }: { value: number[] | null; onChange: (v: number[] | null) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const cur = value ?? [];
  return (
    <span className="relative inline-flex">
      <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} onPointerDown={(e) => e.stopPropagation()} aria-label={`${label}: ${cur.length ? cur.map(remindLabel).join(', ') : '기본'}`} aria-haspopup="dialog" aria-expanded={open} data-testid="bell-chip"
        className={cx('hit inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-xs', cur.length ? 'border-accent-500/40 bg-accent-50 font-medium text-accent-700' : 'border-line bg-white text-ink-2 hover:bg-slate-50')}>
        <Bell className="size-3.5" />{cur.length ? `알림 ${cur.map(remindLabel).join('·')}` : '알림 기본'}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} title="미리 알림">
        <p className="px-2.5 py-1 text-[12px] text-ink-3">최대 3개 — 안 고르면 각자 기본 알림</p>
        {REMIND_OPTS.map(([m, l]) => { const on = cur.includes(m); return (
          <button key={m} type="button" disabled={!on && cur.length >= 3} onClick={() => { const n = on ? cur.filter((x) => x !== m) : [...cur, m].sort((a, b) => a - b); onChange(n.length ? n : null); }}
            className="flex w-full items-center justify-between rounded-input px-2.5 py-1.5 text-left text-sm hover:bg-slate-50 disabled:opacity-40" aria-pressed={on}>
            {l}{on && <Check className="size-3.5 text-accent-600" />}
          </button>); })}
        {cur.length > 0 && <button type="button" onClick={() => { onChange(null); setOpen(false); }} className="flex w-full items-center gap-1.5 rounded-input px-2.5 py-1.5 text-left text-sm text-ink-2 hover:bg-slate-50"><X className="size-3.5" />기본 알림으로</button>}
      </Popover>
    </span>
  );
}

export function RepeatChip({ value, anchorDate, onChange }: { value: string | null; anchorDate: string | null; onChange: (v: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const presets = recurPresets(anchorDate ?? todayStr());
  const cur = presets.find((p) => p.rule === value);
  return (
    <span className="relative inline-flex">
      <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} onPointerDown={(e) => e.stopPropagation()} aria-label={`반복: ${value ? cur?.label ?? '사용자 지정' : '안 함'}`} aria-haspopup="dialog" aria-expanded={open} data-testid="repeat-chip"
        className={cx('hit inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-xs', value ? 'border-accent-500/40 bg-accent-50 font-medium text-accent-700' : 'border-line bg-white text-ink-2 hover:bg-slate-50')}>
        <Repeat className="size-3.5" />{value ? cur?.label ?? '반복' : '반복 안 함'}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} title="반복">
        {presets.map((p) => (
          <button key={p.label} type="button" onClick={() => { onChange(p.rule); setOpen(false); }} className="flex w-full items-center justify-between rounded-input px-2.5 py-1.5 text-left text-sm hover:bg-slate-50">
            {p.label}{p.rule === value && <Check className="size-3.5 text-accent-600" />}
          </button>
        ))}
      </Popover>
    </span>
  );
}

/** #219(대표 12/05 '운영팀 화면에서 만든 업무가 본사로 감'): 업무 화면에서 고른 팀 — 그 화면의 '업무 추가' 줄로 만든 업무를 이 팀에.
 *  서버가 넣을 수 있는 팀인지 다시 보고, 못 넣는 팀이면 조용히 기본 규칙(오류 없음) */
export const AddTeamCtx = createContext<string | null>(null);
/** 대표 12/26: 업무를 배정할 때 마감 시각 기본 = 정오 12시(예전 기본은 '시간 없음'). 고르면 그 값, [시간 없음]도 고를 수 있음.
 *  오늘 마감인데 이미 12시가 지났으면 만들자마자 '기한 지남'이 되므로 18시, 18시도 지났으면 시간 없음(그날 끝까지) */
export const DEFAULT_DUE_TIME = '12:00';
export function defaultDueTime(date: string | null | undefined): string | null {
  if (!date || date !== todayStr()) return DEFAULT_DUE_TIME;
  const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  return now < DEFAULT_DUE_TIME ? DEFAULT_DUE_TIME : now < '18:00' ? '18:00' : null;
}

/**
 * Asana 형 한 줄 업무 추가: 제목 입력 → Enter 로 즉시 생성(담당 = 나), 연속 입력.
 * 같은 줄의 담당자·마감일 칩으로 바로 지정. 관리자 최종 확인은 기본 꺼짐, 소속은 프로젝트/내 소속(본사)으로 자동.
 */
export function InlineAddTask({ projectId, sectionId, defaultDue, defaultAssignee, defaultRequester, onCreated, onEscape, autoFocus, muted, collab, placeholder = '업무 추가 — 제목 입력 후 Enter' }: {
  projectId?: string | null; sectionId?: string | null; defaultDue?: string | null; defaultAssignee?: string | null; defaultRequester?: string | null; onCreated?: (id: string) => void;
  onEscape?: () => void; autoFocus?: boolean; muted?: boolean; placeholder?: string;
  /** 12/03 대표 "공동 업무 묶음에 업무 추가 칸이 안 보임": 공동 업무 묶음의 추가 줄 — 담당 칩이 늘 보이고, 함께 맡을 사람이 2명 미만이면 저장 대신 고르기 창 */
  collab?: boolean;
}) {
  const { user, tenant } = useSession();
  const teamHint = useContext(AddTeamCtx);
  const [title, setTitle] = useState('');
  // #292: 연결이 몰려 화면이 다시 그려져도 쓰던 제목이 남게(이 탭 안에서만). 저장·Esc 하면 지움
  const draftKey = `wos_draft_add:${projectId ?? ''}:${sectionId ?? ''}:${defaultAssignee ?? ''}:${defaultDue ?? ''}:${collab ? 1 : 0}`;
  useEffect(() => { try { const d = sessionStorage.getItem(draftKey); if (d) setTitle((cur) => cur || d); } catch {} }, [draftKey]);
  // 묶음 끝 줄은 그 묶음 값(담당자·마감·프로젝트)이 자동으로 들어간다. 지정이 없으면 담당 = 나
  const initAssignee = defaultAssignee === undefined ? user.id : defaultAssignee;
  const [assignees, setAssignees] = useState<string[]>(initAssignee ? [initAssignee] : []);
  const [multiMode, setMultiMode] = useState<'together' | 'each'>('together'); // #475 여러 명 = 기본 함께 담당
  const assignee = assignees[0] ?? null;
  const setAssignee = (v: string | null) => setAssignees(v ? [v] : []);
  // 대표 12/23 '업무 배정할 때 날짜 선택되어 있는 건 항상 오늘 날짜 기준으로': 마감 기본 = 오늘(묶음이 정한 값이 있으면 그 값, '마감 없음'·'나중에' 묶음은 비움)
  // 예전엔 화면을 처음 연 날의 값이 굳고, 한 번 고른 날짜가 다음 업무에도 남았음 → 손으로 고른 값만 기억하고, 저장하면 다시 오늘 기준(날이 바뀌어도 따라감)
  const [duePick, setDuePick] = useState<{ v: string | null } | null>(null);
  const due = duePick ? duePick.v : defaultDue === undefined ? todayStr() : defaultDue;
  const [rrule, setRrule] = useState<string | null>(null);
  // 시각도 손으로 고른 값만 기억(null = 기본값: 마감일 기준 12시, 위 defaultDueTime). 마감이 없다가 날짜를 고르면(마감일 지우기 뒤 포함) 다시 기본값으로
  const [timePick, setTimePick] = useState<{ v: string | null } | null>(null);
  const dueTime = timePick ? timePick.v : defaultDueTime(due);
  const setDueTime = (v: string | null) => setTimePick({ v });
  const setDue = (v: string | null) => { if (v && !due) setTimePick(null); setDuePick({ v }); };
  const [remind, setRemind] = useState<number[] | null>(null);
  const [priority, setPriority] = useState<string>('normal');
  // 대표 12/04 결정 2): 업무별 '검토 필수' 칩 · 12/22 대표 '검토해야만 완료': 기본값 = 회사 설정(기본 켬) — 칩을 누르면 그 값
  const [reviewPick, setReviewReq] = useState<boolean | null>(null);
  const reviewReq = reviewPick ?? tenant?.taskReview ?? false;
  const [proj, setProj] = useState<{ id: string; name: string } | null>(null); // 검수 20: "#프로젝트" 인식
  const projList = useApi<{ projects: { id: string; name: string }[] }>(projectId === undefined ? '/api/projects' : null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { try { if (title) sessionStorage.setItem(draftKey, title); else if (!busyRef.current) sessionStorage.removeItem(draftKey); } catch {} }, [title, draftKey]);
  const [pickKey, setPickKey] = useState(0);
  const needMore = !!collab && assignees.length < 2;
  const { dir } = useSession();
  const taskPeople = useTaskPeople();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  // 한글 입력: 조합 중 Enter 는 글자만 확정되고 다시 Enter 가 오지 않는 브라우저(Chrome)가 있어, 조합이 끝나면 대신 저장
  const enterWhileComposing = useRef(false);
  async function submit(raw?: string, refocus = true) {
    const t = (raw ?? input.current?.value ?? title).trim();
    if (!t || busyRef.current) return;
    if (needMore) { setPickKey((k) => k + 1); return; } // 공동 업무: 함께 맡을 사람부터(제목은 그대로) — 펼쳐 둔 칸으로 초점
    busyRef.current = true; setBusy(true); setErr(null);
    // 속도: 누르는 즉시 입력칸을 비워 다음 업무를 바로 쓸 수 있게(실패하면 되돌림)
    const keepRrule = rrule;
    // 반복 업무는 마감 없으면 오늘. 기본 시각은 저장하는 순간에 다시 계산(11:59에 쓰고 12:01에 저장해도 바로 '기한 지남'이 되지 않게)
    const finalDue = keepRrule && !due ? todayStr() : due;
    setTitle(''); setRrule(null);
    try {
      const multi = assignees.length > 1;
      const each = multi && multiMode === 'each';
      const r = await api('/api/tasks', { body: { title: autoTitle(t), priority, assigneeId: assignee, ...(each ? { assigneeIds: assignees } : multi ? { coAssigneeIds: assignees.slice(1) } : {}), requestedById: user.id, ...(teamHint ? { teamHint } : {}), dueDate: finalDue, dueTime: finalDue ? (timePick ? timePick.v : defaultDueTime(finalDue)) : null, recurrenceRule: keepRrule, reminderMinutes: remind, projectId: projectId ?? proj?.id ?? null, sectionId: sectionId ?? null, approvalRequired: false /* 대표 11/18: 검토는 완료의 조건이 아님(옛 칸) */, ...(reviewPick === null ? {} : { reviewRequired: reviewPick && assignees.some((a) => a !== user.id) }) /* 대표 12/04: 요청자가 켠 업무만 · 12/22: 칩을 안 건드렸으면 보내지 않음 → 서버가 지금 회사 설정으로 */ } });
      try { if (!input.current?.value) sessionStorage.removeItem(draftKey); } catch {}
      markNew(r.id); setRemind(null); setPriority('normal'); setProj(null); setReviewReq(null); setDuePick(null); setTimePick(null);
      const who = each ? `${assignees.length}명 각각` : multi ? `${assignees.length}명 함께 담당으로` : assignee ? (assignee === user.id ? '나' : `${taskPeople.find((u) => u.id === assignee)?.name ?? ''}님`) : '담당자 없이';
      toast.ok(`${who}에게 추가됨: ${t}${assignee && assignee !== user.id ? '. 담당자에게 알렸습니다' : assignee ? '. 본인 업무는 마감 때 알려 드립니다' : ''}`, { label: '보기', run: () => showTask(r.id, (h) => router.push(h)) });
      broadcastRefresh(); onCreated?.(r.id); noteAway(r);
      if (!r.away?.length && assignee && assignee !== user.id && due) warnAway(assignee, due, taskPeople.find((u) => u.id === assignee)?.name ?? '담당자');
    } catch (e: any) {
      // 저장 실패: 입력값을 되살리고 이유를 줄 아래에 표시 (조용히 사라지지 않게)
      setTitle((cur) => cur || t); setRrule(keepRrule);
      setErr(e.message ?? '저장하지 못했습니다');
    } finally { busyRef.current = false; setBusy(false); if (refocus) input.current?.focus(); }
  }
  // 검수(10/16): 홈은 마감 기본값(오늘)이 있어 입력 전부터 칩 6개가 늘 펼쳐져 있었음 → 입력칸을 누르거나 값을 바꿨을 때만
  const [touched, setTouched] = useState(false);
  const showChips = !!(collab || touched || title || due !== (defaultDue ?? null) || rrule || assignees.join() !== (initAssignee ?? '') || autoFocus);
  // 업무 "생성"은 저장 버튼·Enter 로만 (WORKIN_SAVE_AND_SPEED, 대표 지시). 바깥을 눌러도 저장하지 않고 입력한 초안은 남긴다.
  // 칩(마감·담당·요청·반복)을 고른 뒤에는 입력칸으로 돌아온다
  const back = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setTimeout(() => input.current?.focus(), 0); };
  // V8 4번 · 검수 20: 문장 속 날짜·시각·담당자·!우선순위·#프로젝트·반복을 바로 칩에 반영(적용 버튼 없음). 저장할 때 제목에서 그 말을 뺀다
  const parsed = title.trim().length > 3 ? parseTaskText(title, dir.users, todayStr(), projList.data?.projects ?? []) : null;
  const autoTitle = (t: string) => { const p = t.trim().length > 3 ? parseTaskText(t, dir.users, todayStr(), projList.data?.projects ?? []) : null; return p && p.matched.length && p.title.trim() ? p.title.trim() : t; };
  const autoKey = parsed && parsed.matched.length ? JSON.stringify([parsed.dueDate, parsed.dueTime, parsed.assigneeId, parsed.priority, parsed.projectId, parsed.rrule]) : '';
  useEffect(() => {
    if (!parsed || !autoKey) return;
    if (parsed.dueDate) setDue(parsed.dueDate); if (parsed.dueTime) setDueTime(parsed.dueTime); if (parsed.assigneeId) setAssignee(parsed.assigneeId);
    if (parsed.rrule) setRrule(parsed.rrule); if (parsed.priority) setPriority(parsed.priority);
    if (parsed.projectId) setProj({ id: parsed.projectId, name: parsed.projectName ?? '' });
  }, [autoKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const applyParsed = (p: NonNullable<typeof parsed>) => {
    setTitle(p.title); if (p.dueDate) setDue(p.dueDate); if (p.dueTime) setDueTime(p.dueTime); if (p.assigneeId) setAssignee(p.assigneeId); if (p.rrule) setRrule(p.rrule);
    setTimeout(() => input.current?.focus(), 0);
  };
  const [listening, setListening] = useState(false);
  const voice = () => voiceInput(setListening, (text) => { const p = parseTaskText(text, dir.users, todayStr()); applyParsed(p); toast.info(`들은 내용: "${text}"${p.matched.length ? ` — ${p.matched.join(' · ')} 인식` : ''}`); });
  // 작성 중에 창을 닫거나 새로고침하면 브라우저가 "작성 중인 내용" 확인
  useEffect(() => {
    if (!title.trim()) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '작성 중인 업무가 있습니다'; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [title]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} className={cx('border-b border-line last:border-b-0 focus-within:bg-accent-50/40', muted ? 'bg-transparent' : 'bg-white')} data-testid="inline-add" data-collab={collab ? '1' : undefined}>
      <div className="flex min-h-[44px] items-center gap-2 px-3 py-1.5 sm:gap-3">
        <span className="flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-dashed border-slate-300 text-slate-500"><Plus className="size-3.5" /></span>
        {/* 휴대폰 키보드의 "완료/이동" 은 form 제출로 확실히 저장 (Enter 가 keyCode 229 로 오는 키보드 대비) */}
        <input ref={input} autoFocus={autoFocus} value={title} onChange={(e) => { setTitle(e.target.value); if (err) setErr(null); }} placeholder={placeholder} aria-label="업무 추가 제목" maxLength={200}
          enterKeyHint="done" autoComplete="off"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.nativeEvent.isComposing) { e.preventDefault(); enterWhileComposing.current = true; }
            if (e.key === 'Escape') { e.stopPropagation(); setTitle(''); setErr(null); onEscape?.(); }
          }}
          onCompositionEnd={() => { if (enterWhileComposing.current) { enterWhileComposing.current = false; setTimeout(() => submit(input.current?.value), 0); } }}
          className="min-w-0 flex-1 bg-transparent py-1 text-sm placeholder:text-ink-3 focus:outline-none" />
        {/* V11 4번: 음성은 입력칸 오른쪽 큰 마이크 버튼 */}
        <button type="button" onClick={voice} aria-label={listening ? '녹음 멈추기' : '음성으로 업무 추가'} aria-pressed={listening} data-testid="voice-btn"
          className={cx('flex size-11 shrink-0 items-center justify-center rounded-full sm:size-9', listening ? 'animate-pulse bg-red-500 text-white' : 'bg-accent-50 text-accent-700 hover:bg-accent-100')}><Mic className="size-5" /></button>
        {title.trim() && <button type="submit" className="h-11 shrink-0 rounded-input bg-brand-600 px-4 text-sm font-semibold text-white shadow-card active:scale-95 sm:h-8 sm:px-3" data-testid="inline-save">{needMore ? '함께 맡을 사람 고르기' : assignees.length > 1 ? (multiMode === 'each' ? `${assignees.length}명에게 각각 만들기` : `${assignees.length}명 함께 담당 · 저장`) : '저장'}</button>}
        {busy && <span className="shrink-0 text-xs text-ink-3" data-testid="inline-saving">저장 중…</span>}
      </div>
      {collab && <CollabPeople values={assignees} onChange={setAssignees} nudge={pickKey} />}
      {showChips && (
        // V11 4번: 글자 있는 칩, 길면 2줄로 감김(가로 스크롤 없음)
        <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2 pl-12" data-testid="inline-chips">
          {/* 대표(10/16): 요청자 = 로그인한 사람 고정 — 만들 때 고르는 칸 없음(바꾸려면 업무 상세에서) */}
          <DuePicker value={due} onChange={back(setDue)} label="새 업무 마감일" time={dueTime} onTime={setDueTime} emptyText="마감 없음" />
          {!collab && <span className="inline-flex items-center gap-1"><span className="text-[12px] text-ink-3">담당</span><MultiAssigneePicker values={assignees} onChange={setAssignees} mode={multiMode} onMode={setMultiMode} /></span>}
          {needMore && !!title.trim() && <span className="text-[12px] text-violet-700" data-testid="inline-collab-hint">함께 맡을 사람을 2명 이상 고르세요</span>}
          <RepeatChip value={rrule} anchorDate={due} onChange={back(setRrule)} />
          <BellChip value={remind} onChange={setRemind} />
          <PriorityPicker value={priority} onChange={back(setPriority)} />
          {assignees.some((a) => a !== user.id) && <ReviewChip value={reviewReq} onChange={back(setReviewReq)} />}
          {proj && <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs" data-testid="inline-project">#{proj.name}<button type="button" aria-label="프로젝트 빼기" onClick={() => setProj(null)}>×</button></span>}
        </div>
      )}
      {parsed && parsed.matched.length > 0 && (
        <p className="mx-3 mb-2 ml-12 inline-flex items-center gap-1.5 text-xs text-accent-700" data-testid="nl-apply">
          <CalendarCheck className="size-3.5" />자동 인식: {parsed.matched.join(' · ')} — 칩에 반영, 저장하면 제목은 “{parsed.title}”
        </p>
      )}
      {err && <p className="px-3 pb-2 pl-12 text-xs font-medium text-red-600" role="alert">{err} — 입력한 내용은 그대로 있습니다. 저장(Enter)을 다시 눌러 주세요.</p>}
    </form>
  );
}

/** 대표 12/04 결정 2): '검토 필수' 켜기 칩 — 켜면 담당자의 [완료]가 요청자 검토 요청으로 간다(요청자가 [완료 확인]하면 끝). 남에게 주는 업무에만 보임 */
export function ReviewChip({ value, onChange, className }: { value: boolean; onChange: (v: boolean) => void; className?: string }) {
  return (
    <button type="button" role="switch" aria-checked={value} aria-label={`검토 필수 ${value ? '끄기' : '켜기'}`} data-testid="review-chip" title="켜면 담당자가 끝냈을 때 내가 확인해야 완료됩니다"
      onClick={() => onChange(!value)}
      className={cx('inline-flex min-h-7 items-center gap-1 rounded-full px-2 py-0.5 text-xs ring-1', value ? 'bg-brand-50 font-semibold text-brand-700 ring-brand-200' : 'bg-white text-ink-2 ring-slate-200 hover:bg-slate-50', className)}>
      <ShieldCheck className="size-3.5 shrink-0" aria-hidden />검토 필수{value && <Check className="size-3 shrink-0" aria-hidden />}
    </button>
  );
}

/** 방금 추가한 업무: 목록에 나타날 때 2초 강조 */
const freshIds = new Map<string, number>();
export function markNew(id: string) { freshIds.set(id, Date.now()); }
export function isFresh(id: string) { const t = freshIds.get(id); return !!t && Date.now() - t < 4000; }

const PRI: [string, string, string][] = [['urgent', '긴급', 'bg-red-50 text-red-700 ring-red-200'], ['high', '높음', 'bg-orange-50 text-orange-700 ring-orange-200'], ['normal', '보통', 'bg-slate-50 text-ink-2 ring-slate-200'], ['low', '낮음', 'bg-sky-50 text-sky-700 ring-sky-200']];
/** 우선순위 칩: 눌러서 긴급·높음·보통·낮음 */
export function PriorityPicker({ value, onChange, label = '우선순위' }: { value: string | null | undefined; onChange: (v: string) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const cur = PRI.find((p) => p[0] === (value ?? 'normal')) ?? PRI[2];
  return (
    <span className="relative inline-flex">
      <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} onPointerDown={(e) => e.stopPropagation()} aria-label={`${label}: ${cur[1]}`} aria-haspopup="dialog" aria-expanded={open} data-testid="priority-picker"
        className={cx('inline-flex h-6 items-center rounded-full px-2 text-xs font-medium ring-1 ring-inset', cur[0] === 'normal' ? 'bg-transparent text-ink-3 ring-transparent hover:bg-slate-100' : cur[2])}>
        {cur[0] === 'normal' ? '보통' : cur[1]}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} width={140}>
        {PRI.map(([k, l, c]) => (
          <button key={k} type="button" onClick={() => { onChange(k); setOpen(false); }} className="flex w-full items-center justify-between rounded-input px-2.5 py-1.5 text-left text-sm hover:bg-slate-50">
            <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', c)}>{l}</span>{k === (value ?? 'normal') && <Check className="size-4 text-accent-600" />}
          </button>
        ))}
      </Popover>
    </span>
  );
}

/** 휴대폰 순서 메뉴: 맨 위로 · 위로 · 아래로 · 맨 아래로 (손잡이 끌기가 어려운 화면용) */
export function OrderMenu({ title, onMove }: { title: string; onMove: (to: 'top' | 'up' | 'down' | 'bottom') => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <span className="relative inline-flex sm:hidden">
      <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} onTouchStart={(e) => e.stopPropagation()} aria-label={`${title} 순서 바꾸기`} aria-haspopup="dialog" aria-expanded={open} data-testid="order-menu"
        className="inline-flex size-9 items-center justify-center rounded-full text-ink-3 active:bg-slate-100"><ArrowUpDown className="size-4" /></button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} width={150}>
        {([['top', '맨 위로'], ['up', '위로'], ['down', '아래로'], ['bottom', '맨 아래로']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => { onMove(k); setOpen(false); }} className="flex w-full items-center rounded-input px-3 py-2.5 text-left text-sm hover:bg-slate-50">{l}</button>
        ))}
      </Popover>
    </span>
  );
}


/** V32 4 마감 연장 대화창: +1일·+3일·+1주·날짜 고르기 + 사유(필수).
 *  378차(대표 11/06): 담당자도 승인 없이 바로 연장(뒤로만) · 날짜와 함께 시각도 고름(지금 시각이 기본, '시간 없음' = 종일) · 사유는 업무 '마감 연장 기록'에 남음
 *  boss = 앞당기기도 되는 사람(요청자·대표·부서장·팀장) */
export function ExtendDialog({ task, boss, open, onClose, initial, initialTime, onDone }: { task: { id: string; title: string; due_date: string | null; due_time?: string | null }; boss: boolean; open: boolean; onClose: () => void; initialTime?: string | null; initial?: string | null; onDone?: () => void }) {
  const base = task.due_date ?? todayStr();
  const baseTime = task.due_time?.slice(0, 5) ?? null;
  // 대표 12/23: 연장 기본 날짜 = 지금 마감 다음 날, 이미 지난 마감이면 오늘(지난 날짜로 연장되지 않게)
  const nextDue = () => { const n = addDays(base, 1), t = todayStr(); return n < t ? t : n; };
  const [to, setTo] = useState<string>(initial ?? nextDue());
  const [time, setTime] = useState<string | null>(baseTime);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // 365차 #988: 바로 바꾸는 사람(요청자·대표·부서장·팀장)은 앞당기기도 이 창에서(사유 기록·알림)
  // 로컬 11/27 18번: 목록에서 같은 날 시각만 바꿔 온 경우(initialTime)는 그 날짜·시각 그대로
  useEffect(() => { if (open) { setTo(initial && (initialTime !== undefined || (boss ? initial !== base : initial >= base)) ? initial : nextDue()); setTime(initialTime !== undefined ? initialTime : baseTime); setReason(''); } }, [open, initial, initialTime, base, baseTime, boss]);
  const key = (d: string, t: string | null) => `${d} ${t ?? '24:00'}`; // 시각 없음 = 그날 끝(서버와 같은 비교)
  const same = key(to, time) === key(base, baseTime);
  const earlier = key(to, time) < key(base, baseTime);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) { toast.error('연장 사유를 적어 주세요'); return; }
    setBusy(true);
    try {
      await api<{ applied: boolean }>(`/api/tasks/${task.id}/extend`, { body: { toDate: to, toTime: time, reason: reason.trim() } });
      toast.ok(`마감을 ${when(to, time)}로 ${earlier ? '바꿨습니다' : '연장했습니다'} — 요청자·담당자에게 사유와 함께 알림`);
      broadcastRefresh(); onDone?.(); onClose();
    } catch (err: any) { toast.error(err.message); } finally { setBusy(false); }
  };
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  const when = (d: string, t: string | null) => `${md(d)}${t ? ` ${t}` : ''}`;
  return (
    <Modal open={open} onClose={onClose} title={boss && earlier ? '마감 변경' : '마감 연장'}>
      <form onSubmit={send} className="space-y-3 text-sm" data-testid="extend-dialog">
        <p className="text-ink-2"><b className="text-ink">{task.title}</b><br />지금 마감 {task.due_date ? when(task.due_date, baseTime) : '없음'} → <b className="text-amber-800" data-testid="extend-to">{when(to, time)}</b></p>
        <div className="grid grid-cols-3 gap-2">
          {([['+1일', 1], ['+3일', 3], ['+1주', 7]] as const).map(([l, n]) => (
            <button key={l} type="button" onClick={() => setTo(addDays(base, n))} aria-pressed={to === addDays(base, n)}
              className={cx('h-11 rounded-input border text-sm font-medium', to === addDays(base, n) ? 'border-brand-600 bg-brand-50 text-brand-700 ring-1 ring-brand-600' : 'border-line hover:bg-slate-50')}>{l}</button>
          ))}
        </div>
        {/* 378차: 날짜(넓게) · 시각(좁게) — 같은 날 시각만 늦추는 연장도 됨
            379차 #1011(대표 PC 크롬 '날짜 칸이 좁은 빈 네모'): inputCls 의 w-full 이 시각 칸 w-28 을 이겨 시각 칸이 줄을 다 차지하고 날짜 칸(min-w-0)이 0으로 줄었다 → 칸 나눔(그리드)으로 */}
        <div className="grid grid-cols-[minmax(10rem,1fr)_8rem] gap-2">
          <label className="block min-w-0"><span className="text-ink-2">날짜</span>
            <input type="date" className={cx(inputCls, 'mt-1 h-11')} min={boss ? undefined : base} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="연장할 마감일" data-testid="extend-date" /></label>
          <label className="block min-w-0"><span className="text-ink-2">시각</span>
            <TimePick className={cx(inputCls, 'mt-1 h-11')} value={time} onChange={setTime} ariaLabel="연장할 마감 시각" emptyLabel="시간 없음" testid="extend-time" /></label>
        </div>
        <label className="block"><span className="text-ink-2">{boss && earlier ? '변경' : '연장'} 사유 <span className="text-red-600">*</span></span>
          <input className={cx(inputCls, 'mt-1 h-11')} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="예: 거래처 자료 회신이 늦어짐" aria-label="연장 사유" data-testid="extend-reason" /></label>
        <p className="text-xs text-ink-3" data-testid="extend-note">승인 없이 바로 바뀝니다. 요청자·담당자에게 사유와 함께 알림이 가고, 업무의 &lsquo;마감 연장 기록&rsquo;에 남습니다.{!boss && ' 앞당기기는 마감일 칸에서 바꿀 수 있습니다.'}</p>
        <Button type="submit" className="h-11 w-full" disabled={busy || same || (!boss && earlier)} data-testid="extend-submit">{boss && earlier ? '바꾸기' : '연장하기'}</Button>
      </form>
    </Modal>
  );
}

/** V32 4: 연장 가능 — 요청자(없으면 만든 사람) = 바로 'boss', 담당자 = 'request'. 마감 있고 미완료일 때만
 *  365차 #988: 대표·부서장·팀장도 바로('boss') — 상세는 서버 perms.dueNow, 목록은 대표(role owner)만 알 수 있음 */
export function extendRole(t: { due_date: string | null; status: string; assignee_id: string | null; requested_by?: string | null; created_by?: string; co_assignees?: { id: string }[] | null }, uid: string, dueNow?: string | null | boolean): 'boss' | 'request' | null {
  if (!t.due_date || t.status === 'done') return null;
  if ((t.requested_by ?? t.created_by) === uid || dueNow) return 'boss';
  // 378차: 'request' = 담당자·함께 담당 — 이제 승인 없이 바로 연장(뒤로만). 이름은 예전 그대로
  return t.assignee_id === uid || (t.co_assignees ?? []).some((c) => c.id === uid) ? 'request' : null;
}
