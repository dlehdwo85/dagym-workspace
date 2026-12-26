'use client';
import { enableEventMeeting } from './meet/EventMeeting';
/** 일정 빠른 만들기(캘린더 화면의 빈 칸 누르기·+ 일정) — 대표 12/26 '업무 화면 옆 캘린더에서 캘린더 탭으로 넘어가지 않고 바로 추가'로
 *  캘린더 화면(src/app/(app)/calendar/page.tsx)에서 꺼내 여러 화면이 같이 씀. 동작·모양은 캘린더 화면 그대로. */
import { dtf } from '@/lib/dtf';
import { useEffect, useRef, useState } from 'react';
import { Bell, Check, Clock } from 'lucide-react';
import { TimeSelect, nextHour, shiftEnd } from '@/components/DateTimePickers';
import { api } from '@/components/client';
import { useSession } from '@/components/session';
import { Button, cx, fmtTimeRange, inputCls, toast } from '@/components/ui';
import { useSheetBack } from '@/components/backClose';
import { RecurSelect, UserSelect } from '@/components/pickers';
import { PALETTE_NAMES } from '@/components/calColors';

/** 다른 화면의 [옵션 더보기]: 적던 내용을 넘겨 캘린더 화면의 자세한 일정 창으로. 임시 저장이 안 되면(사생활 보호 모드 등) false — 창을 닫지 말 것 */
export function draftToCalendar(draft: { date?: string } & Record<string, unknown>, push: (href: string) => void): boolean {
  try { sessionStorage.setItem('wos_event_draft', JSON.stringify(draft)); } catch { toast.error('이 브라우저에서는 적던 내용을 넘길 수 없습니다 — 여기서 저장하거나 캘린더 화면에서 만들어 주세요'); return false; }
  push(`/calendar?draft=1&date=${draft.date ?? ''}`); return true;
}
const seoulDate = (d: Date | string) => dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(d));
const addDays = (d: string, n: number) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

export function QuickCreate({ x, y, date, start: start0, end: end0, endDate, allDay: allDay0, calendars, onClose, onMore, onSaved, sheet, onSwitchTask, meeting = false }: {
  /** 화상회의 화면의 [회의 일정 만들기]: 저장한 뒤 워크인 화상회의 주소를 일정에 넣음(대표 12/27) */ meeting?: boolean;
  onSwitchTask?: () => void; x: number; y: number; date: string; start?: string; end?: string; endDate?: string; allDay: boolean; calendars: any[]; onClose: () => void; onMore: (draft: any) => void; onSaved: () => void; sheet?: boolean;
}) {
  const [start, setStart] = useState(start0);
  const [end, setEnd] = useState(end0);
  // #480(대표 10/23): 월 칸(종일)에서 만들 때도 시작·끝 시각을 고를 수 있게 — 기본은 종일, [시간 지정]을 누르면 시각 칸(연결 업무 마감 시각도 따라감)
  const [allDay, setAllDay] = useState(allDay0);
  const timeable = allDay0 && (endDate ?? date) === date; // 하루짜리 종일 칸만(여러 날 끌어 고른 칸은 종일 그대로)
  const setTimed = () => { const n = date === seoulDate(new Date()) ? nextHour() : { start: '09:00', end: '10:00' }; setStart(n.start); setEnd(n.end); setAllDay(false); };
  const setAllDayBack = () => { setAllDay(true); setStart(undefined); setEnd(undefined); };
  const [priv, setPriv] = useState(false);
  const [rrule, setRrule] = useState<string | null>(null);
  const [alsoTask, setAlsoTask] = useState(false);
  const [remind, setRemind] = useState<string>('default'); // 대표: 빠른 입력에 알림 설정이 안 보임 → 기본·없음·10분·30분·1시간·하루 전
  const [color, setColor] = useState<string | null>(null); // 로컬 10/20(대표): 색 고르기를 첫 화면에
  const quickForm = useRef<HTMLFormElement>(null);
  const { user } = useSession();
  const [taskWho, setTaskWho] = useState<string | null>(null);
  const [taskReq, setTaskReq] = useState<string | null>(null);
  const [taskPrio, setTaskPrio] = useState<'low' | 'normal' | 'high' | 'urgent'>('normal');
  const [title, setTitle] = useState('');
  const editable = calendars.filter((c) => c.perms?.edit);
  const [calendarId, setCalendarId] = useState(editable.find((c) => c.type === 'personal')?.id ?? editable[0]?.id ?? '');
  // 캘린더 목록이 늦게 오면(홈에서 바로 열 때) 그때 기본값(내 일정)으로
  useEffect(() => { if (!calendarId && editable.length) setCalendarId(editable.find((c) => c.type === 'personal')?.id ?? editable[0].id); }, [editable.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const when = allDay ? (endDate && endDate !== date ? `${fmtDateK(date)} ~ ${fmtDateK(endDate)} 종일` : `${fmtDateK(date)} 종일`) : fmtTimeRange(`${date}T${start}:00+09:00`, `${endDate ?? date}T${end}:00+09:00`);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      // 하나의 일정 양식 + "업무에도 추가" 스위치 (V6 3번)
      const s = allDay ? `${date}T00:00:00+09:00` : `${date}T${start}:00+09:00`;
      const en = allDay ? `${addDays(endDate ?? date, 1)}T00:00:00+09:00` : `${endDate ?? date}T${end}:00+09:00`;
      const made: any = await api('/api/events', { body: { calendarId: calendarId || undefined, title: title.trim(), start: s, end: en, allDay, isPrivate: priv, rrule, alsoTask, color, // 236차: 목록 전이면 서버가 내 개인 일정으로
        ...(remind !== 'default' ? { reminderMinutes: remind === 'none' ? [] : [Number(remind)] } : {}),
        ...(alsoTask ? { taskAssigneeId: taskWho ?? user.id, taskRequestedById: taskReq ?? user.id, taskPriority: taskPrio } : {}) } });
      pushRecentColor(color);
      // 화상회의 켜기 실패는 enableEventMeeting 이 '일정은 저장됨 · [편집]에서 켜기'로 따로 알림(일정은 이미 만들어져 다시 저장하면 중복)
      let meetOk = true; if (meeting) { const eid = String(made?.id ?? made?.event?.id ?? ''); meetOk = eid ? await enableEventMeeting(eid) : false; }
      if (meetOk) toast.ok(alsoTask ? `일정을 저장하고 업무에도 추가했습니다${(taskWho ?? user.id) === user.id ? '. 본인 업무는 마감 때 알려 드립니다' : '. 담당자에게 알렸습니다'}` : '일정을 저장했습니다');
      onSaved();
    } catch (er: any) { toast.error(er.message); } finally { setBusy(false); }
  }
  // V37 3: 닫기(Esc·앱 뒤로·바깥) = 제목이 있으면 저장, 없으면 그냥 닫기
  const dismiss = () => { if (busy) return; if (title.trim()) quickForm.current?.requestSubmit(); else onClose(); };
  useSheetBack(!!sheet, dismiss);
  return (
    <>
      {/* V37 3: [저장] 버튼 항상 보임 + Enter·바깥·닫기도 저장(제목이 없으면 그냥 닫기) */}
      <div className="fixed inset-0 z-40" onClick={dismiss} data-testid="quick-outside" />
      <form ref={quickForm} role="dialog" aria-label="빠른 입력" onSubmit={save} className={cx('fixed z-50 animate-fade-up border border-line bg-white p-4 shadow-pop', sheet ? 'inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-card pb-[calc(var(--sab)+16px)]' : 'w-80 overflow-y-auto rounded-card')}
        // "할 일로도 만들기" 칸이 펼쳐져도 [저장]이 화면 밖으로 나가지 않게 — 화면 높이 안에서 스크롤
        style={sheet ? undefined : { left: x, top: Math.max(8, Math.min(y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 420)), maxHeight: `calc(100dvh - ${Math.max(8, Math.min(y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 420)) + 8}px)` }} data-testid="quick-create"
        onKeyDown={(e) => { if (e.key === 'Escape') dismiss(); }}>
        {onSwitchTask && (
          <div className="mb-3 inline-flex rounded-full bg-slate-100 p-0.5 text-sm" data-testid="quick-kind">
            <button type="button" className="rounded-full px-3 py-1 text-ink-2 hover:text-ink" onClick={onSwitchTask} data-testid="quick-switch-task">업무</button>
            <span className="rounded-full bg-white px-3 py-1 font-semibold shadow-sm">일정</span>
          </div>
        )}
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="제목 추가" aria-label="빠른 입력 제목" enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); quickForm.current?.requestSubmit(); } }}
          className="w-full border-b-2 border-line pb-1.5 text-lg font-medium placeholder:text-ink-3 focus:border-accent-500 focus:outline-none" />
        <p className="mt-3 flex items-center gap-2 text-sm text-ink-2"><Clock className="size-4" /><span className="min-w-0 flex-1">{allDay ? when : fmtDateK(date)}</span>
          {timeable && (allDay
            ? <button type="button" className="shrink-0 rounded-full border border-line px-2 py-0.5 text-xs font-medium text-ink-2 hover:bg-slate-50" onClick={setTimed} data-testid="quick-set-time">시간 지정</button>
            : <button type="button" className="shrink-0 rounded-full border border-line px-2 py-0.5 text-xs font-medium text-ink-2 hover:bg-slate-50" onClick={setAllDayBack} data-testid="quick-all-day">종일로</button>)}
        </p>
        {!allDay && start && end && (endDate ?? date) === date && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="quick-times">
            <TimeSelect label="시작 시각" value={start} onChange={(v) => { setEnd(shiftEnd(start, end, v)); setStart(v); }} />
            <span className="text-ink-3">–</span><TimeSelect label="종료 시각" value={end} from={start} onChange={setEnd} />
          </div>
        )}
        <select className={cx(inputCls, 'mt-2 h-9')} value={calendarId} onChange={(e) => setCalendarId(e.target.value)} aria-label="캘린더">
          {!calendarId && <option value="">{editable.length ? '내 일정(기본)' : '캘린더 불러오는 중…'}</option>}
          {editable.map((c) => <option key={c.id} value={c.id}>{c.type === 'personal' ? '내 일정' : c.name}</option>)}
        </select>
        <div className="mt-2"><ColorRow value={color} onChange={setColor} testId="quick-color" /></div>
        {/* V5 반복(일정·업무 모두) — 반복 일정 + 업무에도 추가 = 같은 규칙의 반복 업무 */}
        <div className="mt-2" data-testid="quick-repeat"><RecurSelect value={rrule} onChange={setRrule} anchorDate={date} /></div>
        {!allDay && (
          <label className="mt-2 flex items-center gap-2 text-sm"><Bell className="size-4 shrink-0 text-ink-2" aria-hidden />
            <select className={cx(inputCls, 'h-9 flex-1')} value={remind} onChange={(e) => setRemind(e.target.value)} aria-label="알림" data-testid="quick-remind">
              <option value="default">알림: 기본(설정 시간)</option><option value="10">알림: 10분 전</option><option value="30">알림: 30분 전</option>
              <option value="60">알림: 1시간 전</option><option value="1440">알림: 하루 전</option><option value="none">알림 없음</option>
            </select></label>
        )}
        <label className="relative mt-2 flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
          <input type="checkbox" role="switch" className="peer absolute left-0 top-0.5 size-5 cursor-pointer opacity-0" checked={alsoTask} onChange={(e) => setAlsoTask(e.target.checked)} data-testid="quick-also-task" aria-label="업무 리스트에도 추가" />
          <span aria-hidden className="relative h-5 w-9 shrink-0 rounded-full bg-slate-300 transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-brand-600 peer-checked:after:translate-x-4" />
          <span className="min-w-0"><span className="whitespace-nowrap">업무 리스트에도 추가</span><span className="block text-xs font-normal text-ink-3">날짜를 바꾸면 서로 따라갑니다</span></span>
        </label>
        {alsoTask && (
          <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-input bg-slate-50 p-2 text-xs" data-testid="quick-task-fields">
            <label className="col-span-2 flex items-center gap-2"><span className="w-10 shrink-0 text-ink-2">담당</span><UserSelect className="h-8 flex-1" value={taskWho ?? user.id} onChange={setTaskWho} ariaLabel="업무 담당자" /></label>
            <label className="col-span-2 flex items-center gap-2"><span className="w-10 shrink-0 text-ink-2">지시</span><UserSelect className="h-8 flex-1" value={taskReq ?? user.id} onChange={setTaskReq} ariaLabel="업무 요청자" /></label>
            <label className="col-span-2 flex items-center gap-2"><span className="w-10 shrink-0 text-ink-2">우선</span>
              <select className="h-8 flex-1 rounded-input border border-line bg-white px-2" value={taskPrio} onChange={(e) => setTaskPrio(e.target.value as typeof taskPrio)} aria-label="업무 우선순위">
                <option value="low">낮음</option><option value="normal">보통</option><option value="high">높음</option><option value="urgent">긴급</option>
              </select></label>
          </div>
        )}
        {<label className="mt-2 flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" className="size-4" checked={priv} onChange={(e) => setPriv(e.target.checked)} />비공개 (다른 사람에게는 &ldquo;바쁨&rdquo;으로만)</label>}
        <div className="mt-4 flex items-center justify-between">
          {<button type="button" className="text-sm font-medium text-ink-2 hover:text-ink" onClick={() => onMore({ date, allDay, start: start ?? '09:00', end: end ?? '10:00', endDate: endDate ?? date, title, calendarId, isPrivate: priv, rrule, alsoTask, color })}>옵션 더보기</button>}
          <Button type="submit" size="sm" disabled={busy || !title.trim()} data-testid="quick-save">{busy ? '저장 중…' : '저장'}</Button>
        </div>
      </form>
    </>
  );
}
export const fmtDateK = (d: string) => { const dt = new Date(d + 'T00:00:00Z'); return `${dt.getUTCMonth() + 1}월 ${dt.getUTCDate()}일 (${'일월화수목금토'[dt.getUTCDay()]})`; };

/** 로컬 10/20(대표): 색 고르기를 '옵션 더보기' 안이 아니라 일정 만들기·편집 첫 화면에 — 캘린더 색 · 최근 쓴 색 6 · 팔레트 · 직접 선택. 최근 색은 이 기기(localStorage) */
const RECENT_KEY = 'wos_recent_event_colors';
const recentColors = (): string[] => { try { return (JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') as string[]).slice(0, 6); } catch { return []; } };
export const pushRecentColor = (c?: string | null) => { if (!c) return; try { localStorage.setItem(RECENT_KEY, JSON.stringify([c, ...recentColors().filter((x) => x !== c)].slice(0, 6))); } catch {} };
export function ColorRow({ value, onChange, testId }: { value: string | null; onChange: (v: string | null) => void; testId: string }) {
  const [recent] = useState(recentColors);
  const extra = recent.filter((c) => !(c in PALETTE_NAMES));
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="일정 색" data-testid={testId}>
      <span className="mr-1 text-xs text-ink-2">색</span>
      <button type="button" role="radio" aria-checked={!value} onClick={() => onChange(null)} className={cx('rounded-full border border-line px-2 py-0.5 text-xs', !value ? 'bg-slate-800 text-white' : 'text-ink-2')}>캘린더 색</button>
      {extra.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={`최근 색 ${c}`} title={`최근 ${c}`} onClick={() => onChange(c)}
          className={cx('flex size-5 items-center justify-center rounded-full ring-1 ring-line', value === c && 'ring-2 ring-ink ring-offset-1')} style={{ background: c }}>{value === c && <Check className="size-3 text-white" strokeWidth={3} />}</button>))}
      {Object.keys(PALETTE_NAMES).map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={PALETTE_NAMES[c]} title={PALETTE_NAMES[c]} onClick={() => onChange(c)}
          className={cx('flex size-5 items-center justify-center rounded-full', value === c && 'ring-2 ring-ink ring-offset-1')} style={{ background: c }}>{value === c && <Check className="size-3 text-white" strokeWidth={3} />}</button>
      ))}
      <input type="color" value={value ?? '#039be5'} onChange={(e) => onChange(e.target.value)} className="size-5 cursor-pointer border-0 bg-transparent p-0" aria-label="직접 선택" title="직접 선택" />
    </div>
  );
}
