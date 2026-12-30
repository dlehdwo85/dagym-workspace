'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleCheck, ClipboardList, ExternalLink, MapPin, Pencil, Timer, Trash2, Users, Video, X } from 'lucide-react';
import { api, broadcastRefresh, useApi } from './client';
import { useSession } from './session';
import { MeetingRecordLine, isWorkinMeet } from './meet/EventMeeting';
import { Avatar, AvatarStack, Button, DueChip, Modal, StatusBadge, fmtTimeRange, toast } from './ui';
import { LinkedTaskList } from './EventWork';
import { useBackClose } from './backClose';
import { showTask } from './TaskPanelHost';
import { useRouter } from 'next/navigation';

/** 캘린더 화면에서 꺼낸 일정 미리보기·반복 범위 묻기(대표 12/27) — 캘린더 화면과 다른 화면(EventPreviewHost)이 같이 씀 */
export type Scope = 'this' | 'following' | 'all';

/** V5 연결된 업무가 있는 일정을 지울 때: 업무도 지울지 (반복 일정은 전체 삭제일 때만 물음) */
export function askAlsoTask(task: { title?: string } | null | undefined, scope: Scope, recurring: boolean) {
  if (!task || (recurring && scope !== 'all')) return false;
  return confirm(`연결된 업무${task.title ? ` '${task.title}'` : ''}도 함께 삭제할까요?\n취소를 누르면 일정만 삭제하고 업무는 남깁니다.`);
}

/** 반복 일정 수정·삭제 범위 선택 */
export function askScope(): Promise<Scope | null> {
  return new Promise((resolve) => {
    const ev = new CustomEvent('wos-scope', { detail: resolve });
    window.dispatchEvent(ev);
  });
}
export function ScopeDialog() {
  const [resolver, setResolver] = useState<((s: Scope | null) => void) | null>(null);
  const [scope, setScope] = useState<Scope>('this');
  useEffect(() => {
    const h = (e: Event) => { setScope('this'); setResolver(() => (e as CustomEvent).detail); };
    window.addEventListener('wos-scope', h);
    return () => window.removeEventListener('wos-scope', h);
  }, []);
  const close = (v: Scope | null) => { resolver?.(v); setResolver(null); };
  return (
    <Modal open={!!resolver} onClose={() => close(null)} title="반복 일정 적용 범위">
      <div className="space-y-2" role="radiogroup">
        {([['this', '이번 일정만'], ['following', '이번 및 이후 일정'], ['all', '모든 일정']] as [Scope, string][]).map(([v, l]) => (
          <label key={v} className="flex items-center gap-2 text-sm"><input type="radio" name="scope" checked={scope === v} onChange={() => setScope(v)} />{l}</label>
        ))}
      </div>
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={() => close(null)}>취소</Button><Button onClick={() => close(scope)}>확인</Button></div>
    </Modal>
  );
}


/** 업무 시간 블록 제목의 옛 접두어 정리 ("[업무] …") — 화면에서는 아이콘으로 구분 */
export function cleanTitle(t: string) { return t.replace(/^(\[(업무|업무 시간)\]\s*)+/, ''); }

/** 일정 미리보기: 시간·장소·참석자·연결 업무, 업무 시간 블록이면 그 업무의 상태·완료 */
export function EventPreview({ ev, folded = [], x, y, calendarName, onClose, onEdit, onChanged, onOpenTask, host = false, noOccurrence = false }: { ev: any; folded?: any[]; x: number; y: number; calendarName?: string; onClose: () => void; onEdit: () => void; onChanged: () => void; onOpenTask: (id: string) => void;
  /** 다른 화면 위(EventPreviewHost): 업무 링크는 TaskPanelHost 가 받아 미리보기를 닫은 뒤 업무 창을 엶 */ host?: boolean;
  /** 반복 일정인데 회차를 못 찾음: 시간은 첫 회차라 안내하고, 회차가 필요한 삭제는 막음(캘린더의 [편집]에서) */ noOccurrence?: boolean }) {
  // #242 2단계: 업무 시간 블록의 업무는 캘린더 위 업무 패널로(예전엔 페이지를 새로 불러와 닫으면 업무 목록으로 감). Ctrl·⌘·가운데 클릭은 새 탭
  const openIn = (e: React.MouseEvent, id: string) => { if (host || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); onOpenTask(id); };
  const occ = ev.recurring && !ev.exception && ev.originalStart ? `?occurrenceStart=${encodeURIComponent(new Date(ev.originalStart).toISOString())}` : '';
  const linked = useApi<{ tasks: any[] }>(ev.masked || ev.limited ? null : `/api/events/${ev.id}/tasks${occ}`);
  const tasks = linked.data?.tasks ?? [];
  const block = ev.kind === 'task_block' ? tasks.find((t) => t.link_role === 'block') ?? tasks[0] : null;
  const going = (ev.attendees ?? []).filter((a: any) => a.response !== 'declined');
  const { user, features } = useSession(); const meetOn = !!features.meetings;
  // 다른 사람의 개인 일정: 보기만 (참석자면 편집 창에서 참석 여부만 응답)
  const othersPersonal = ev.calendarType === 'personal' && ev.ownerId !== user.id && ev.createdBy !== user.id && !(ev.attendees ?? []).some((a: any) => a.user_id === user.id);
  async function remove() {
    let scope: Scope = 'all';
    if (ev.exception) scope = 'this';
    else if (ev.recurring) { const sc = await askScope(); if (!sc) return; scope = sc; }
    else if (!confirm('일정을 삭제할까요?')) return;
    const alsoTask = askAlsoTask(ev.linkedTask, scope, !!ev.recurring);
    try {
      await api(`/api/events/${ev.id}?scope=${scope}${ev.originalStart ? `&occurrenceStart=${encodeURIComponent(new Date(ev.originalStart).toISOString())}` : ''}${alsoTask ? '&alsoTask=1' : ''}`, { method: 'DELETE' });
      toast.ok('삭제했습니다', scope === 'all' ? undoDelete(ev.id) : undefined); onChanged();
    } catch (e: any) { toast.error(e.message); }
  }
  const [doneIds, setDoneIds] = useState<string[]>([]);
  async function complete(t: any) {
    const to = t.status === 'review' ? 'done' : t.approval_line_id ? 'review' : 'done';
    try {
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: to, version: t.version } });
      toast.ok(to === 'review' ? '검토를 요청했습니다' : '업무를 완료했습니다'); setDoneIds((xs) => [...xs, t.id]); linked.reload(); onChanged();
    } catch (e: any) {
      if (e.status === 403 && to === 'done') {
        try { await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: 'review', version: t.version } }); toast.ok('검토를 요청했습니다'); linked.reload(); onChanged(); return; } catch (e2: any) { toast.error(e2.message); return; }
      }
      toast.error(e.message);
    }
  }
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} data-sheet />
      <div role="dialog" aria-label="일정 미리보기" data-event-host={host ? '' : undefined} className="fixed z-50 w-[360px] max-w-[calc(100vw-32px)] animate-fade-up rounded-card border border-line bg-white p-4 pt-2 shadow-pop" style={{ left: x, top: Math.max(16, y) }} data-testid="event-preview">
        <div className="-mr-2 mb-1 flex justify-end gap-0.5">
          {!othersPersonal && <button type="button" onClick={onEdit} className="rounded-full p-2 text-ink-2 hover:bg-slate-100" aria-label="일정 편집" title="편집"><Pencil className="size-4" /></button>}
          {!othersPersonal && !noOccurrence && <button type="button" onClick={remove} className="rounded-full p-2 text-ink-2 hover:bg-red-50 hover:text-red-600" aria-label="일정 삭제" title="삭제"><Trash2 className="size-4" /></button>}
          <button type="button" onClick={onClose} className="rounded-full p-2 text-ink-2 hover:bg-slate-100" aria-label="미리보기 닫기" title="닫기"><X className="size-4" /></button>
        </div>
        <div className="flex items-start gap-2.5">
          <span className="mt-1 size-3 shrink-0 rounded" style={{ background: ev.eventColor || ev.color }} />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 font-semibold leading-snug">{ev.kind === 'task_block' && <Timer className="size-4 shrink-0 text-ink-2" aria-label="업무 시간" />}{cleanTitle(ev.title)}</p>
            <p className="mt-1 text-sm text-ink-2" data-testid="preview-time">{fmtTimeRange(ev.start, ev.end, { allDay: ev.allDay })}</p>
            {ev.location && <p className="mt-0.5 flex items-center gap-1 text-sm text-ink-2"><MapPin className="size-3.5" />{ev.location}</p>}
            {ev.meetingUrl && !ev.masked && <a href={ev.meetingUrl} target="_blank" rel="noreferrer" className="mt-1.5 inline-flex h-8 items-center gap-1 rounded-input bg-brand-600 px-2.5 text-xs font-medium text-white hover:bg-brand-700" data-testid="ev-join"><Video className="size-3.5" />회의 참여</a>}
            {meetOn && !ev.masked && isWorkinMeet(ev.meetingUrl) && <MeetingRecordLine eventId={ev.id} />}
            <p className="mt-1 text-xs text-ink-3">{ev.calendarType === 'personal' && ev.ownerName ? `${ev.ownerName}님 일정` : calendarName}{ev.assignedBy ? <span data-testid="preview-assigned-by"> · {ev.assignedBy.id === user.id ? '내가 배정' : `${ev.assignedBy.name}님이 배정`}</span> : ''}{ev.recurring ? ' · 반복 일정' : ''}{ev.isPrivate ? ' · 비공개' : ''}</p>
            {ev.masked && <p className="mt-1 text-xs text-ink-2" data-testid="masked-note">비공개 일정이라 시간만 보입니다</p>}
            {ev.limited && <p className="mt-1 text-xs text-ink-2" data-testid="limited-note">회사 전체에 공개된 일정입니다. 첨부·회의 메모는 보이지 않습니다</p>}
            {noOccurrence && <p className="mt-1 text-xs text-amber-700" data-testid="preview-no-occurrence">반복 일정 — 위 시간은 첫 회차입니다. 회차별 시간·삭제는 [편집]에서</p>}
          </div>
        </div>
        {going.length > 0 && (
          <div className="mt-3 flex items-center gap-2 text-sm text-ink-2"><Users className="size-4 text-ink-3" /><AvatarStack people={going.map((a: any) => ({ id: a.user_id, name: a.name }))} max={5} /><span className="truncate">{going.map((a: any) => a.name).join(', ')}</span></div>
        )}
        {ev.description && <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm text-ink-2">{ev.description}</p>}
        {block ? (
          <div className="mt-3 rounded-input border border-line p-2.5" data-testid="block-task">
            <div className="flex items-center gap-2 text-sm">
              <StatusBadge status={block.status} />
              <a href={`/tasks/${block.id}`} onClick={(e) => openIn(e, block.id)} className="min-w-0 flex-1 truncate font-medium hover:underline">{block.title}</a>
              <DueChip due={block.due_date} status={block.status} />
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <Avatar id={block.assignee_id} name={block.assignee_name} size={20} /><span className="flex-1 text-xs text-ink-2">{block.assignee_name ?? '담당자 없음'}</span>
              <a href={`/tasks/${block.id}`} onClick={(e) => openIn(e, block.id)} data-testid="block-task-open"><Button type="button" size="sm" variant="ghost"><ExternalLink />업무 열기</Button></a>
              {block.status !== 'done' && <Button type="button" size="sm" onClick={() => complete(block)}><CircleCheck />{block.status === 'review' ? '최종 완료' : '완료'}</Button>}
            </div>
          </div>
        ) : tasks.length > 0 && (
          <div className="mt-3">
            <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-ink-2"><ClipboardList className="size-3.5" />연결 업무 {tasks.length}건{tasks.some((t) => t.status !== 'done' && t.due_date && t.due_date < new Date().toISOString().slice(0, 10)) ? ' · 지연 있음' : ''}</p>
            <LinkedTaskList tasks={tasks.slice(0, 4)} compact />
          </div>
        )}
        {folded.length > 0 && (
          <div className="mt-3 space-y-1.5" data-testid="preview-folded">
            <p className="flex items-center gap-1 text-xs font-semibold text-ink-2"><ClipboardList className="size-3.5" />같은 건 업무 {folded.length}건 — 이 일정 줄에 함께 보입니다</p>
            {folded.map((t) => { const done = t.status === 'done' || doneIds.includes(t.id); return (
              <div key={t.id} className="rounded-input border border-line p-2.5" data-testid="preview-folded-task">
                <div className="flex items-center gap-2 text-sm">
                  <StatusBadge status={done ? 'done' : t.status} />
                  <a href={`/tasks/${t.id}`} onClick={(e) => openIn(e, t.id)} className="min-w-0 flex-1 truncate font-medium hover:underline">{cleanTitle(t.title)}</a>
                  <span className="shrink-0 text-xs text-ink-2">{t.due_time ? `마감 ${t.due_time.slice(0, 5)}` : ''}</span>
                </div>
                <div className="mt-2 flex items-center gap-1.5">
                  <Avatar id={t.assignee_id} name={t.assignee_name} size={20} /><span className="flex-1 truncate text-xs text-ink-2">{t.assignee_name ?? '담당자 없음'}</span>
                  <a href={`/tasks/${t.id}`} onClick={(e) => openIn(e, t.id)} data-testid="preview-folded-open"><Button type="button" size="sm" variant="ghost"><ExternalLink />업무 열기</Button></a>
                  {!done && <Button type="button" size="sm" onClick={() => complete(t)} data-testid="preview-folded-done"><CircleCheck />{t.status === 'review' ? '최종 완료' : '완료'}</Button>}
                </div>
              </div>); })}
          </div>
        )}
        <div className="mt-3 flex justify-end">
          <Button size="sm" variant="secondary" onClick={onEdit}>{ev.kind === 'task_block' ? '시간 편집' : ev.limited || ev.masked ? '자세히 보기' : '회의 메모·연결 업무'}</Button>
        </div>
      </div>
    </>
  );
}


/** 241차: 통째로 지운 일정은 안내의 [되돌리기]로 바로 되살림(나중에는 캘린더 › 지운 일정) */
export function undoDelete(id: string) {
  return { label: '되돌리기', run: () => { api(`/api/events/${id}/restore`, { method: 'POST' }).then(() => { toast.ok('일정을 되살렸습니다'); broadcastRefresh(); }, (e: Error) => toast.error(e.message)); } };
}


/* ───────────── 어느 화면에서나 일정 보기(대표 12/27: "일정 줄을 누르면 캘린더로 넘어가지 않게") ─────────────
 * - 앱 어디서든 일정 링크(/calendar?event=<id>)를 누르면 캘린더로 가지 않고 지금 화면 위에 일정 미리보기(캘린더와 같은 창)
 * - [편집]·[회의 메모·연결 업무]만 캘린더 화면의 자세한 일정 창으로(그 창은 캘린더 화면에만 있음) · 연결 업무는 업무 옆 창
 * - 캘린더 화면 안에서는 지금처럼(캘린더가 직접 처리) · Ctrl/⌘·가운데 클릭·새 탭 링크·data-full-event 링크는 그대로 이동 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN = 'wos-open-event';
let hostMounted = false;
/** '/calendar?event=<id>(&date=YYYY-MM-DD)' 이면 { id, date } */
export function eventLinkOf(href: string): { id: string; date?: string } | null {
  try {
    const u = new URL(href, typeof window !== 'undefined' ? window.location.href : 'https://x.invalid');
    if (typeof window !== 'undefined' && u.origin !== window.location.origin) return null;
    if (u.pathname.replace(/\/$/, '') !== '/calendar') return null;
    const id = u.searchParams.get('event'); if (!id || !UUID.test(id)) return null;
    const d = u.searchParams.get('date'); return { id, date: d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined };
  } catch { return null; }
}
const onCalendar = () => typeof window !== 'undefined' && window.location.pathname.replace(/\/$/, '') === '/calendar';
/** 코드에서 일정 보기(알림·계획 시간표 등) — 미리보기를 띄울 수 없으면(앱 밖·캘린더 화면) 캘린더로 이동 */
export function showEvent(id: string, opt: { date?: string; anchor?: { left: number; top: number; bottom: number } } = {}, push?: (href: string) => void) {
  const href = `/calendar?${opt.date ? `date=${opt.date}&` : ''}event=${id}`;
  if (hostMounted && !onCalendar() && UUID.test(id)) { window.dispatchEvent(new CustomEvent(OPEN, { detail: { id, date: opt.date, anchor: opt.anchor } })); return; }
  if (push) push(href); else window.location.href = href;
}

const seoulDay = (d: Date | string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(d));
const plusDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const kstStart = (d: string) => new Date(`${d}T00:00:00+09:00`).toISOString();
/** 한 건 API(/api/events/:id, DB 칸 이름) → 캘린더 목록과 같은 모양(미리보기가 쓰는 칸) */
function fromDetail(r: any) {
  const e = r.event ?? {}; const cal = r.calendar ?? {};
  return {
    id: e.id, title: e.title ?? '', description: e.description ?? '', location: e.location ?? '', meetingUrl: e.meeting_url ?? null,
    start: e.start_at, end: e.end_at, allDay: !!e.all_day, kind: e.kind, color: cal.color ?? e.color ?? '#64748b', eventColor: e.color ?? null,
    calendarId: e.calendar_id, calendarName: cal.name ?? '', calendarType: cal.type, ownerId: r.owner?.id ?? cal.owner_user_id ?? e.created_by, ownerName: r.owner?.name ?? null,
    createdBy: e.created_by, attendees: r.attendees ?? [], isPrivate: !!e.is_private, masked: !!e.masked, limited: !!e.limited,
    assignedBy: r.assignedBy ?? null, taskId: e.task_id ?? null, linkedTask: r.syncTask ? { id: r.syncTask.id, status: r.syncTask.status, title: r.syncTask.title } : null,
    recurring: !!(e.rrule || e.recurring_event_id), exception: !!e.recurring_event_id, originalStart: e.original_start ?? null, version: e.version,
  };
}

export function EventPreviewHost() {
  const router = useRouter();
  const [cur, setCur] = useState<{ ev: any; x: number; y: number; noOcc?: boolean } | null>(null);
  const seq = useRef(0);
  const close = useCallback(() => setCur(null), []);
  useBackClose(!!cur, close);
  const open = useCallback(async (id: string, date?: string, anchor?: { left: number; top: number; bottom: number }) => {
    const my = ++seq.current;
    const narrow = window.innerWidth < 640;
    const x = narrow ? 16 : Math.min(window.innerWidth - 376, Math.max(16, anchor ? anchor.left : window.innerWidth / 2 - 180));
    const y = narrow ? 72 : Math.min(window.innerHeight - 420, Math.max(16, anchor ? anchor.bottom + 6 : 120));
    try {
      const r = await api<any>(`/api/events/${id}`);
      let ev: any = fromDetail(r); let noOcc = false;
      // 반복 일정: 그 날(없으면 오늘부터 90일 안 가장 가까운) 회차의 시간으로 — 첫 회차 시간이 보이지 않게
      if (r.event?.rrule && !r.event?.recurring_event_id) {
        const from = date ?? seoulDay(new Date()), to = plusDays(from, date ? 1 : 90);
        const l = await api<{ events: any[] }>(`/api/events?from=${encodeURIComponent(kstStart(from))}&to=${encodeURIComponent(kstStart(to))}`).catch(() => null);
        const occ = l?.events.find((x) => x.id === id || x.seriesId === id);
        if (occ) ev = { ...ev, ...occ, calendarName: occ.calendarName || ev.calendarName }; else noOcc = true;
      }
      if (my === seq.current) setCur({ ev, x, y, noOcc });
    } catch (e: any) {
      if (my !== seq.current) return;
      toast.error(e?.status === 404 ? '일정을 찾을 수 없습니다(삭제되었거나 볼 수 없는 일정)' : e?.message || '일정을 불러오지 못했습니다');
    }
  }, []);
  useEffect(() => {
    hostMounted = true; (window as any).__wosEventHost = true; // TaskPanelHost.goLink(알림 등)이 일정 링크를 여기로 보냄
    const onOpen = (e: Event) => { const d = (e as CustomEvent<{ id: string; date?: string; anchor?: any }>).detail; if (d && UUID.test(d.id)) void open(d.id, d.date, d.anchor); };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || onCalendar()) return;
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.hasAttribute('data-full-event')) return;
      const m = eventLinkOf(a.href); if (!m) return;
      e.preventDefault(); // 기본 이동만 막음 — 링크에 달린 동작(알림 읽음·메뉴 닫기)은 그대로
      const r = a.getBoundingClientRect();
      void open(m.id, m.date, { left: r.left, top: r.top, bottom: r.bottom });
    };
    window.addEventListener(OPEN, onOpen);
    window.addEventListener('click', onClick, true);
    return () => { hostMounted = false; (window as any).__wosEventHost = false; window.removeEventListener(OPEN, onOpen); window.removeEventListener('click', onClick, true); };
  }, [open]);
  // 미리보기 안 업무 링크(TaskPanelHost 가 가로채 'wos-preview-task' 로 넘김) → 미리보기를 닫고 기록 되돌리기가 끝난 뒤 업무 옆 창
  const taskRef = useRef<(id: string) => void>(() => {});
  useEffect(() => { const h = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (typeof id === 'string') taskRef.current(id); }; window.addEventListener('wos-preview-task', h); return () => window.removeEventListener('wos-preview-task', h); }, []);
  useEffect(() => {
    if (!cur) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[role=dialog][aria-modal=true]')) close(); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [cur, close]);
  if (!cur) return null;
  // 미리보기를 닫으면(useBackClose) 쌓았던 기록 한 칸을 비동기로 되돌림 — 그 되돌리기가 끝난 뒤에 다음 화면·업무 창을 열어야 새로 연 것이 같이 걷히지 않음(#648 과 같은 문제)
  const afterClose = (fn: () => void) => {
    let ran = false; const go = () => { if (ran) return; ran = true; window.removeEventListener('popstate', go); setTimeout(fn, 0); };
    window.addEventListener('popstate', go); setTimeout(go, 450); setCur(null);
  };
  taskRef.current = (tid) => afterClose(() => showTask(tid));
  const toCalendar = () => { const ev = cur.ev; afterClose(() => router.push(`/calendar?date=${seoulDay(ev.start)}&event=${ev.id}`)); };
  return (
    <>
      <ScopeDialog />{/* 반복 일정 삭제 범위 묻기 — 미리보기가 떠 있을 때만(캘린더 화면의 것과 겹치지 않게) */}
      <EventPreview ev={cur.ev} x={cur.x} y={cur.y} calendarName={cur.ev.calendarName} host noOccurrence={!!cur.noOcc}
        onClose={close} onEdit={toCalendar} onChanged={() => { setCur(null); broadcastRefresh(); }}
        onOpenTask={(tid) => afterClose(() => showTask(tid))} />
    </>
  );
}
