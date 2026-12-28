'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, ChevronLeft, ChevronRight, CircleCheck, ExternalLink, MapPin, Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { broadcastRefresh, useApi } from './client';
import { QuickCreate, draftToCalendar } from './QuickEventCreate';
import { QuickAddTask } from './QuickAddTask';
import { nextHour } from './DateTimePickers';
import { useSession } from './session';
import { type CalColors, eventColorOf, useCalColors } from './calColors';
import { cx } from './ui';
import { assignedTo } from './CoAssignees';
import { showTask } from './TaskPanelHost';

/**
 * 12/21 대표: 업무 화면 오른쪽에 캘린더 — 업무를 보면서 일정도 같이(캘린더 화면은 그대로 둠).
 * 넓은 화면(1280px↑)은 업무 목록 옆 칸, 좁은 화면은 오른쪽에서 열리는 창. 좁은 칸에서도 잘 읽히게 시간표 대신 시간 순 목록(일·주).
 * 보이는 일정 = 서버가 이 사람에게 주는 일정 그대로(/api/events, 남의 비공개 일정은 '바쁨'), 캘린더 화면에서 숨긴 캘린더는 여기서도 숨김.
 * 12/23 대표 '업무 스케줄은 우측에 안 보임': 마감일이 그 날인 업무도 함께(캘린더 화면 '업무'와 같은 기준 — 끝나지 않은 업무, 내 일정 = 내가 담당·공동 담당,
 *   캘린더에 안 보이게 한 업무·일정과 연결된 업무는 뺌, 캘린더 화면에서 업무를 숨겼으면 여기서도 숨김). 시각 있는 업무는 그 시각 자리, 없으면 맨 위 '마감' 줄. 누르면 업무 창.
 * 12/26 대표 '여기서 추가하면 캘린더 탭으로 넘어감 → 요일별로 바로 추가': 날짜마다 [+] — 캘린더 화면과 같은 일정 빠른 만들기 창(위 '업무 | 일정'으로 바꿈)을
 *   이 화면 위에 띄움. 업무로 바꾸면 그 날을 마감으로 업무 등록 창. 저장하면 옆 캘린더·업무 목록이 바로 새로 고침, 업무 화면은 그대로.
 */
const PREF = 'wos_task_cal';
const PREF_BASE = 'wos_task_cal_base'; // 기본값을 다시 잡은 표시(한 번만)
const XL = '(min-width: 1280px)';
const DAY = ['일', '월', '화', '수', '목', '금', '토'];
const seoulDay = (d: Date | string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(d));
const hm = (d: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d));
const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const dayLabel = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))} (${DAY[dow(d)]})`;

function Item({ e, colors, me, who, now, openId, setOpenId }: { e: any; colors: CalColors; me: string; who: 'mine' | 'all'; now: number; openId: string | null; setOpenId: (v: string | null) => void }) {
  const key = `${e.id}|${e.originalStart ?? e.start}`;
  const past = !e.allDay && new Date(e.end).getTime() < now;
  const live = !e.allDay && new Date(e.start).getTime() <= now && now < new Date(e.end).getTime();
  const color = eventColorOf(e, colors, me);
  const opened = openId === key;
  return (
    <li>
      <button type="button" onClick={() => setOpenId(opened ? null : key)} aria-expanded={opened} data-testid="task-cal-event"
        className={cx('flex w-full items-start gap-2 rounded-input px-2 py-1.5 text-left hover:bg-slate-50', past && 'opacity-55', live && 'bg-brand-50 ring-1 ring-brand-200')}>
        <span className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
        <span className="w-[5.6rem] shrink-0 pt-px text-[13px] tabular-nums text-ink-2">{e.allDay ? '종일' : `${hm(e.start)}–${hm(e.end)}`}</span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-medium leading-snug text-ink">{e.title || '(제목 없음)'}</span>
          {(e.location?.trim() || (who === 'all' && e.ownerName && e.ownerId !== me)) && (
            <span className="mt-0.5 flex flex-wrap gap-x-2 text-[12px] text-ink-3">
              {who === 'all' && e.ownerName && e.ownerId !== me && <span>{e.ownerName}</span>}
              {e.location?.trim() && <span className="inline-flex min-w-0 items-center gap-0.5"><MapPin className="size-3 shrink-0" aria-hidden /><span className="truncate">{e.location}</span></span>}
            </span>
          )}
        </span>
      </button>
      {opened && (
        <div className="mb-1 ml-[1.6rem] space-y-1 rounded-input bg-slate-50 px-2 py-1.5 text-[12px] text-ink-2" data-testid="task-cal-detail">
          {(e.attendees?.length ?? 0) > 0 && <div>참석 {e.attendees.map((a: any) => a.name).filter(Boolean).slice(0, 6).join(', ')}{e.attendees.length > 6 ? ` 외 ${e.attendees.length - 6}명` : ''}</div>}
          {e.description?.trim() && <div className="line-clamp-3 whitespace-pre-line">{e.description}</div>}
          {!e.masked && <Link data-full-event href={`/calendar?event=${e.id}&date=${seoulDay(e.start)}`} className="inline-flex items-center gap-0.5 font-medium text-brand-700 hover:underline">캘린더에서 열기<ExternalLink className="size-3" aria-hidden /></Link>}
        </div>
      )}
    </li>
  );
}

function TaskItem({ t, me, who, today, onOpen }: { t: any; me: string; who: 'mine' | 'all'; today: string; onOpen: (id: string) => void }) {
  const late = t.due_date < today || (t.due_date === today && !!t.due_time && Date.now() > Date.parse(`${t.due_date}T${t.due_time.slice(0, 5)}:00+09:00`));
  const other = who === 'all' && t.assignee_id && t.assignee_id !== me && t.assignee_name;
  return (
    <li>
      <button type="button" onClick={() => onOpen(t.id)} data-testid="task-cal-task" title="업무 열기"
        className="flex w-full items-start gap-2 rounded-input px-2 py-1.5 text-left hover:bg-slate-50">
        <CircleCheck className={cx('mt-0.5 size-3.5 shrink-0', late ? 'text-red-500' : 'text-indigo-500')} aria-hidden />
        <span className={cx('w-[5.6rem] shrink-0 pt-px text-[13px] tabular-nums', late ? 'font-medium text-red-600' : 'text-ink-2')}>{t.due_time ? `${t.due_time.slice(0, 5)} 마감` : '업무 마감'}</span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-medium leading-snug text-ink">{t.title}</span>
          {(other || t.status === 'review') && <span className="mt-0.5 flex flex-wrap gap-x-2 text-[12px] text-ink-3">{other && <span>{t.assignee_name}</span>}{t.status === 'review' && <span>검토 대기</span>}</span>}
        </span>
      </button>
    </li>
  );
}

/** 업무 화면 머리의 [캘린더] 단추 + 열림 상태(넓은 화면에서만 기억) */
export function useTaskCalToggle() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let v: string | null = null;
    try {
      // 대표 12/29 '우측에 캘린더 표기도 기본으로': 이 기기에 남은 예전 '닫음' 기록을 한 번만 지워 넓은 화면은 켠 채로 시작 — 그 뒤에 닫으면 지금처럼 기억
      if (localStorage.getItem(PREF_BASE) !== 'on-1229') { localStorage.removeItem(PREF); localStorage.setItem(PREF_BASE, 'on-1229'); }
      v = localStorage.getItem(PREF);
    } catch {}
    if (window.matchMedia(XL).matches && v !== '0') setOpen(true); // 넓은 화면은 기본으로 켬
  }, []);
  const set = (o: boolean) => { setOpen(o); if (window.matchMedia(XL).matches) { try { localStorage.setItem(PREF, o ? '1' : '0'); } catch {} } };
  // 넓은 화면에서 옆 칸으로 열어 둔 채 창을 좁히면 업무를 덮는 창이 되므로 닫는다(기억한 설정은 그대로)
  useEffect(() => {
    const mq = window.matchMedia(XL);
    const on = (e: MediaQueryListEvent) => { if (!e.matches) setOpen(false); };
    mq.addEventListener('change', on); return () => mq.removeEventListener('change', on);
  }, []);
  const button = (
    <button type="button" onClick={() => set(!open)} aria-pressed={open} data-testid="task-cal-toggle" title={open ? '옆 캘린더 닫기' : '업무 옆에 캘린더 보기'}
      className={cx('inline-flex items-center gap-1 rounded-input border px-2.5 py-1.5 text-xs font-medium shadow-card', open ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-2 hover:border-brand-600 hover:text-brand-700')}>
      <CalendarDays className="size-3.5" aria-hidden />캘린더
    </button>
  );
  return { open, close: () => set(false), button };
}

export function TaskSideCalendar({ onClose }: { onClose: () => void }) {
  const { user } = useSession();
  const router = useRouter();
  const { colors } = useCalColors();
  const today = seoulDay(new Date());
  const [day, setDay] = useState(today);
  const [view, setView] = useState<'day' | 'week'>(() => { try { return localStorage.getItem('wos_task_cal_view') === 'week' ? 'week' : 'day'; } catch { return 'day'; } });
  const [who, setWho] = useState<'mine' | 'all'>(() => { try { return localStorage.getItem('wos_task_cal_who') === 'all' ? 'all' : 'mine'; } catch { return 'mine'; } });
  const [openId, setOpenId] = useState<string | null>(null);
  // 날짜별 추가: 일정 창(위치 = 누른 [+] 왼쪽, 좁은 화면은 아래에서 올라오는 시트) / 업무 등록 창(그 날 마감)
  const [add, setAdd] = useState<{ kind: 'event' | 'task'; date: string; x: number; y: number } | null>(null);
  const sheet = typeof window !== 'undefined' && (window.innerWidth < 640 || !!window.matchMedia?.('(pointer: coarse)').matches);
  const cals = useApi<{ calendars: any[] }>(add ? '/api/calendars' : null, [!!add]);
  const openAdd = (date: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setAdd({ kind: 'event', date, x: Math.max(8, r.left - 328), y: Math.max(8, r.top - 8) });
  };
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  useEffect(() => { try { localStorage.setItem('wos_task_cal_view', view); localStorage.setItem('wos_task_cal_who', who); } catch {} }, [view, who]);
  // 넓은 화면에서 옆 칸이 열려 있는 동안은 본문 폭을 넓혀 업무 목록이 좁아지지 않게(globals.css html[data-task-cal])
  useEffect(() => { document.documentElement.dataset.taskCal = '1'; return () => { delete document.documentElement.dataset.taskCal; }; }, []);
  // 좁은 화면(덮는 창)일 때 Esc 로 닫기
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !window.matchMedia(XL).matches) onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const start = view === 'week' ? addDays(day, -((dow(day) + 6) % 7)) : day; // 주 = 월요일부터
  const days = view === 'week' ? 7 : 1;
  const from = `${start}T00:00:00+09:00`, to = `${addDays(start, days)}T00:00:00+09:00`;
  const { data, error, loading, reload } = useApi<{ events: any[] }>(`/api/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, [from, to]);
  const tasksOn = useMemo(() => { try { return localStorage.getItem('wos_cal_tasks') !== '0'; } catch { return true; } }, []); // 캘린더 화면에서 업무를 숨겼으면 불러오지도 않음
  // 내 일정 = 서버에서 먼저 내 업무만(view=my), 전체 = 보이는 업무 전부 — 한 번에 1000건까지
  const tk = useApi<{ tasks: any[] }>(tasksOn ? `/api/tasks?view=${who === 'mine' ? 'my' : 'all'}&includeDone=0&from=${start}&to=${addDays(start, days - 1)}&limit=1000` : null, [start, days, who, tasksOn]);
  const tkMany = (tk.data?.tasks.length ?? 0) >= 1000; // 서버 한도(1000건)에 닿으면 더 있을 수 있다고 알림(조용히 빠지지 않게)
  const reloadTasks = tk.reload;
  useEffect(() => { const h = () => { reload(); reloadTasks(); }; window.addEventListener('wos-refresh', h); return () => window.removeEventListener('wos-refresh', h); }, [reload, reloadTasks]);
  const hidden = useMemo<string[]>(() => { try { return JSON.parse(localStorage.getItem('wos_cal_hidden') ?? '[]'); } catch { return []; } }, []);

  const mine = (e: any) => e.ownerId === user.id || (!e.assignedBy && e.createdBy === user.id) || (e.attendees ?? []).some((a: any) => a.user_id === user.id && a.response !== 'declined');
  // 연결 업무가 끝난 일정(입찰 일정·업무 시간 블록 등)은 캘린더 화면 기본처럼 뺌(Codex PR #52 지적)
  const evDone = (e: any) => (e.linkedTask ?? e.blockTask)?.status === 'done' || !!e.tasksDone;
  const evs = (data?.events ?? []).filter((e) => !hidden.includes(e.calendarId) && !evDone(e) && (who === 'all' || mine(e)));
  // 일정과 연결된 업무는 일정 줄로 이미 보이므로 따로 안 그림 — 여기 실제로 보이는 일정 기준(숨긴 일정에 묶인 업무는 업무로 보임)
  // 날짜별로: 그 날 보이는 일정에 묶인 업무만 뺌(주 보기·하루 보기가 같게 — 월요일 일정에 묶인 금요일 마감 업무는 금요일에 보임)
  const synced = new Set(evs.flatMap((e) => [e.linkedTask?.id, ...(e.linkedTaskIds ?? [])].filter(Boolean).map((id) => `${id}|${seoulDay(e.start)}`)));
  const tks = tasksOn ? (tk.data?.tasks ?? []).filter((t) => t.due_date && t.status !== 'done' && t.show_on_calendar !== false && !synced.has(`${t.id}|${t.due_date}`) && !synced.has(`${t.recurrence_source_id}|${t.due_date}`) && (who === 'all' || assignedTo(t, user.id))) : [];
  // 좁은 화면(덮는 창)에서는 캘린더를 닫고 업무 창을 연다 — 캘린더가 업무 창을 가리지 않게
  const openTask = (id: string) => { if (!window.matchMedia(XL).matches) onClose(); showTask(id, (h) => router.push(h)); };
  const at = (x: { kind: 'ev'; e: any } | { kind: 'task'; t: any }) => (x.kind === 'ev' ? +new Date(x.e.start) : Date.parse(`${x.t.due_date}T${x.t.due_time.slice(0, 5)}:00+09:00`));
  const byDay = Array.from({ length: days }, (_, i) => addDays(start, i)).map((d) => {
    const list = evs.filter((e) => (e.allDay ? seoulDay(e.start) <= d && d < seoulDay(e.end) : seoulDay(e.start) <= d && d <= seoulDay(new Date(new Date(e.end).getTime() - 1))));
    const dayTasks = tks.filter((t) => t.due_date === d);
    const timed = [...list.filter((e) => !e.allDay).map((e) => ({ kind: 'ev' as const, e })), ...dayTasks.filter((t) => t.due_time).map((t) => ({ kind: 'task' as const, t }))].sort((a, b) => at(a) - at(b));
    return { d, allDay: list.filter((e) => e.allDay), dueAllDay: dayTasks.filter((t) => !t.due_time), timed };
  });
  // '없음' 안내는 불러오기에 성공한 것만(실패한 쪽은 위 빨간 줄로 알림)
  const slot = (d: string) => (d === today ? nextHour() : { start: '09:00', end: '10:00' }); // 오늘은 다음 정각 1시간, 다른 날은 9시
  const added = () => { setAdd(null); broadcastRefresh(); }; // 옆 캘린더·업무 목록 모두 wos-refresh 로 새로 고침
  const addBtn = (d: string, label?: string) => (
    <button type="button" onClick={(e) => openAdd(d, e.currentTarget)} data-testid="task-cal-add" aria-label={`${dayLabel(d)}에 일정·업무 추가`} title="이 날에 일정·업무 추가(이 화면에서)"
      className={cx('inline-flex shrink-0 items-center gap-0.5 rounded-input px-1.5 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50', label ? '' : 'ml-auto')}><Plus className="size-3.5" aria-hidden />{label ?? '추가'}</button>
  );
  const okWhat = [!error && '일정', tasksOn && !tk.error && '업무'].filter(Boolean).join('·');
  const move = (n: number) => setDay(addDays(day, view === 'week' ? n * 7 : n));
  const title = view === 'week' ? `${dayLabel(start)} ~ ${dayLabel(addDays(start, 6))}` : `${dayLabel(day)}${day === today ? ' · 오늘' : ''}`;

  return (
    <>
      <div className="fixed inset-0 z-30 bg-black/20 xl:hidden" onClick={onClose} aria-hidden />
      <aside data-testid="task-side-calendar" aria-label="업무 옆 캘린더" role="complementary"
        className="fixed inset-y-0 right-0 z-40 flex w-[min(380px,92vw)] flex-col border-l border-line bg-white shadow-pop xl:sticky xl:inset-auto xl:top-3 xl:z-auto xl:h-[calc(100vh-1.5rem)] xl:w-[360px] xl:shrink-0 xl:rounded-card xl:border xl:shadow-card">
        <div className="flex items-center gap-1 border-b border-line px-3 py-2">
          <CalendarDays className="size-4 text-brand-700" aria-hidden />
          <h2 className="text-sm font-semibold">캘린더</h2>
          <div className="ml-auto flex items-center gap-1">
            {view === 'day' && addBtn(day, '추가')}
            <Link href={`/calendar?date=${day}`} className="rounded-input px-1.5 py-1 text-xs text-ink-2 hover:bg-slate-100" data-testid="task-cal-full">크게 보기</Link>
            <button type="button" onClick={onClose} aria-label="옆 캘린더 닫기" className="rounded-input p-1 text-ink-3 hover:bg-slate-100 hover:text-ink"><X className="size-4" /></button>
          </div>
        </div>
        <div className="space-y-2 border-b border-line px-3 py-2">
          <div className="flex items-center gap-1">
            <button type="button" aria-label={view === 'week' ? '이전 주' : '이전 날'} onClick={() => move(-1)} className="rounded-input p-1 hover:bg-slate-100"><ChevronLeft className="size-4" /></button>
            <span className="min-w-0 flex-1 truncate text-center text-sm font-semibold tabular-nums" data-testid="task-cal-title">{title}</span>
            <button type="button" aria-label={view === 'week' ? '다음 주' : '다음 날'} onClick={() => move(1)} className="rounded-input p-1 hover:bg-slate-100"><ChevronRight className="size-4" /></button>
          </div>
          <div className="flex items-center gap-1 text-xs">
            {day !== today && <button type="button" onClick={() => setDay(today)} className="rounded-full border border-line px-2 py-0.5 font-medium hover:border-brand-600">오늘</button>}
            <div className="flex rounded-full border border-line p-0.5" role="group" aria-label="보기">
              {(['day', 'week'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cx('rounded-full px-2 py-0.5 font-medium', view === v ? 'bg-brand-600 text-white' : 'text-ink-2')}>{v === 'day' ? '하루' : '한 주'}</button>)}
            </div>
            <div className="ml-auto flex rounded-full border border-line p-0.5" role="group" aria-label="누구 일정">
              {(['mine', 'all'] as const).map((v) => <button key={v} type="button" aria-pressed={who === v} onClick={() => setWho(v)} className={cx('rounded-full px-2 py-0.5 font-medium', who === v ? 'bg-slate-800 text-white' : 'text-ink-2')}>{v === 'mine' ? '내 일정' : '전체'}</button>)}
            </div>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {tkMany && <p className="mx-2 mb-1 rounded-input bg-amber-50 px-2 py-1 text-[12px] text-amber-800">업무를 1000건까지만 불러왔습니다 — 더 있을 수 있으니 ‘내 일정’이나 ‘하루’로 좁혀 보세요</p>}
          {/* 일정·업무 중 하나만 실패해도 나머지는 그대로 보여 줌 */}
          {error && <p className="mx-2 mb-1 rounded-input bg-rose-50 px-2 py-1 text-[12px] text-rose-700">일정을 불러오지 못했습니다 <button type="button" onClick={reload} className="ml-1 underline">다시</button></p>}
          {tasksOn && tk.error && <p className="mx-2 mb-1 rounded-input bg-rose-50 px-2 py-1 text-[12px] text-rose-700">업무를 불러오지 못했습니다 <button type="button" onClick={reloadTasks} className="ml-1 underline">다시</button></p>}
          {error && (!tasksOn || tk.error) ? null
            : (loading && !data) || (tasksOn && tk.loading && !tk.data) ? <p className="px-2 py-4 text-center text-sm text-ink-3">불러오는 중…</p>
            : byDay.map(({ d, allDay, dueAllDay, timed }) => (
              <section key={d} className={cx(view === 'week' && 'mb-2')}>
                {view === 'week' && <h3 className={cx('sticky top-0 z-[1] flex items-center bg-white px-2 py-1 text-[12px] font-semibold', d === today ? 'text-brand-700' : dow(d) === 0 ? 'text-rose-600' : 'text-ink-2')}><span>{dayLabel(d)}{d === today ? ' · 오늘' : ''}</span>{addBtn(d)}</h3>}
                {allDay.length + dueAllDay.length + timed.length === 0 ? <p className="px-2 py-2 text-[13px] text-ink-3">{tasksOn && tk.loading ? '불러오는 중…' : view === 'week' ? `${okWhat} 없음` : `이 날 ${okWhat}${okWhat.endsWith('무') ? '가' : '이'} 없습니다`}</p> : (
                  <ul className="space-y-0.5">
                    {allDay.map((e) => <Item key={`${e.id}|${e.originalStart ?? e.start}`} e={e} colors={colors} me={user.id} who={who} now={now} openId={openId} setOpenId={setOpenId} />)}
                    {dueAllDay.map((t) => <TaskItem key={`task|${t.id}`} t={t} me={user.id} who={who} today={today} onOpen={openTask} />)}
                    {timed.map((x) => x.kind === 'task' ? <TaskItem key={`task|${x.t.id}`} t={x.t} me={user.id} who={who} today={today} onOpen={openTask} />
                      : <Item key={`${x.e.id}|${x.e.originalStart ?? x.e.start}`} e={x.e} colors={colors} me={user.id} who={who} now={now} openId={openId} setOpenId={setOpenId} />)}
                  </ul>
                )}
              </section>
            ))}
        </div>
      </aside>
      {add?.kind === 'event' && (() => { const s = slot(add.date); return (
        <QuickCreate key={`ev|${add.date}`} x={add.x} y={add.y} date={add.date} start={s.start} end={s.end} endDate={add.date} allDay={false} sheet={sheet}
          calendars={cals.data?.calendars ?? []} onClose={() => setAdd(null)} onSaved={added}
          // '옵션 더보기'는 자세한 일정 창이 캘린더 화면에만 있어 그쪽으로(적은 것은 그대로 넘김) — 기본 저장은 이 화면에서 끝남
          onMore={(draft) => { if (draftToCalendar(draft, (h) => router.push(h))) setAdd(null); }}
          onSwitchTask={() => setAdd({ ...add, kind: 'task' })} />); })()}
      {add?.kind === 'task' && (
        <QuickAddTask open onClose={() => setAdd(null)} defaults={{ dueDate: add.date }} onCreated={added}
          switchTo={{ label: '일정', onClick: () => setAdd({ ...add, kind: 'event' }) }} />
      )}
    </>
  );
}
