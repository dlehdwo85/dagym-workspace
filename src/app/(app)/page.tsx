'use client';
import { dtf } from '@/lib/dtf';
import Link from 'next/link';
import { useEffect, useState, type CSSProperties } from 'react';
import { useSheetBack } from '@/components/backClose';
import { CalendarClock, CalendarPlus, Plus, Radio, SquarePen, Stamp, Video } from 'lucide-react';
import { api, broadcastRefresh, useApi } from '@/components/client';
import { ClockCard } from '@/components/ClockCard';
import { useSession, useTerms } from '@/components/session';
import { allFirst } from '@/lib/teamDefault';
import { isMyEvent } from '@/lib/myEvent';
import { Button, ErrorBox, cx, fmtDate, toast } from '@/components/ui';
import { useCalColors, type CalColors } from '@/components/calColors';
import { SPACE_META } from '@/components/spaceMeta';
import { ABSENCE_KINDS } from '@/lib/types';
import type { EventKind } from '@/lib/terms';
import { useRowOpen } from '@/components/rowOpen';
import { showTask } from '@/components/TaskPanelHost';
import { ConnectCard } from '@/components/ConnectCard';
import { QuickMeetingButton } from '@/components/meet/QuickMeeting';
import { useRouter } from 'next/navigation';

/**
 * #1110(대표 11/22 시안 승인) 홈 — 한 화면 반 안에 '지금 할 일'만.
 * 머리(인사·날짜·출근 상태 + [새로 만들기](태블릿 폭만)[출근하기]) → 오늘 처리할 것(숫자 칸, 0이면 숨김) → 회사 현황(대표·관리자만)
 * 대표 11/26(웹 홈 구성): 데스크톱은 숫자 칸 두 줄이 칸 수와 관계없이 전체 폭을 채움(빈 칸 없이 늘어나고 많으면 다음 줄) — 세 줄 오른쪽 끝이 같은 선
 * → 이번 주 일정·업무(목록 하나, 7줄) + 오른쪽(휴대폰은 아래) 빠른 만들기·공지 2개. 숫자는 /api/home 한 번.
 */
const seoulDay = (d: Date | string) => dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(d));
const fmtHM = (d: Date | string) => dtf('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d));
const addDays = (d: string, n: number) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const dow = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay();
const cleanTitle = (t: string) => t.replace(/^(\[(업무|업무 시간)\]\s*)+/, '');
const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
/** 일정이 걸친 서울 날짜들 (종일 일정의 끝은 다음 날 0시라 하루 빼서 계산) */
function eventDays(e: any): string[] {
  const s = seoulDay(e.start);
  const end = seoulDay(new Date(new Date(e.end).getTime() - 1));
  const out: string[] = [];
  for (let d = s; d <= end && out.length < 62; d = addDays(d, 1)) out.push(d);
  return out.length ? out : [s];
}

type Summary = {
  today: string; admin: boolean;
  todo: { overdue: number; overdueOldestDays: number | null; dueToday: number; approvals: number; marketing: number | null; marketingSplit?: { drafts: number; ops: number } | null; bids: number | null; unread: number };
  company: null | {
    sales: { dueThisWeek: number; earliestDays: number | null } | null;
    branch: { submitted: number; total: number; day: string } | null;
    check: { acting: number; waiting: number } | null;
    agreement: { earliestDays: number; soon: number } | null;
    ads: { spend: number; cap: number | null } | null;
  };
  /** 대표 12/17: 계약 관리 권한이 있으면(아니면 null) — 손쓸 계약(챙길 것·만료 임박)과 가장 가까운 만료 */
  agreement?: null | { attention: number; soon: number; total: number; next: null | { id: string; title: string; endDate: string; daysLeft: number; basisKind: 'notice' | 'end' | null; left: string } };
  notices: { id: string; title: string; important: boolean; read: boolean; at: string }[];
  review: null | { count: number; items: { id: string; title: string; requested_by: string | null; requested_by_name: string | null; mine?: boolean }[] }; me: string;
};

/** #207 홈 화상회의 입구 — GET /api/meetings?today=1 */
type MeetToday = {
  live: { id: string; path: string; title: string; kindLabel: string; inside: number }[];
  today: { id: string; path: string; title: string; start: string; end: string; allDay: boolean; live: boolean; soon: boolean }[];
  count: number; soonMin: number;
};

/** #207(대표 승인 12/05) 진행 중 회의 띠 — 지금 진행 중이거나 10분 안에 시작하는 회의를 홈 맨 위에. 많으면 2줄까지 + [화상회의] */
function MeetBand({ d }: { d: MeetToday }) {
  const now = Date.now();
  const rows = [
    ...d.live.map((m) => ({ key: `l${m.id}`, state: 'live' as const, path: m.path, title: m.title, sub: `지금 진행 중 · ${m.inside}명 참여 중` })),
    ...d.today.filter((m) => m.soon).map((m) => {
      const t = new Date(m.start).getTime(); const left = Math.ceil((t - now) / 60_000);
      return { key: `s${m.id}${m.start}`, state: 'soon' as const, path: m.path, title: m.title, sub: left > 0 ? `${fmtHM(m.start)} 시작 · ${left}분 뒤` : `${fmtHM(m.start)} 시작 · 아직 들어온 사람 없음` };
    }),
  ];
  if (!rows.length) return null;
  const shown = rows.slice(0, 2);
  return (
    <section className="space-y-2" aria-label="진행 중인 회의" data-testid="home-meet-band">
      {shown.map((r) => (
        <div key={r.key} className={cx('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-card border px-3 py-2.5', r.state === 'live' ? 'border-emerald-200 bg-emerald-50' : 'border-brand-200 bg-brand-50')}
          data-testid="home-meet-band-row" data-state={r.state} data-title={r.title}>
          {r.state === 'live' ? <Radio className="size-4 shrink-0 text-emerald-600" aria-hidden /> : <CalendarClock className="size-4 shrink-0 text-brand-600" aria-hidden />}
          <div className="min-w-0 flex-1 basis-40">
            <p className="truncate text-sm font-semibold text-ink" title={r.title}>{r.title}</p>
            <p className="truncate text-xs text-ink-2">{r.sub}</p>
          </div>
          <a href={r.path} className={cx('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-input px-3 text-sm font-semibold text-white', r.state === 'live' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-brand-600 hover:bg-brand-700')}
            data-testid="home-meet-band-join"><Video className="size-4" aria-hidden />{r.state === 'live' ? '참여' : '들어가기'}</a>
        </div>
      ))}
      {rows.length > shown.length && <Link prefetch={false} href="/meetings" className="block text-right text-xs font-medium text-accent-600 hover:underline" data-testid="home-meet-band-more">회의 {rows.length - shown.length}건 더 · 화상회의</Link>}
    </section>
  );
}

type WeekItem = { key: string; time: string; title: string; personal: boolean; tag: string; href: string; task: any | null; kind?: 'event' | 'task' | 'space' | 'overdue'; space?: 'sales' | 'marketing' };
/** V14 47: 같은 날·같은 제목의 일정과 업무(연결 안 된 것 포함)는 한 줄로 — 시각은 일정 기준, 꼬리표 "업무 n · 일정 m" */
function mergeSameTitle(items: WeekItem[]): WeekItem[] {
  const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();
  const groups = new Map<string, WeekItem[]>();
  for (const it of items) { const k = norm(it.title); groups.set(k, [...(groups.get(k) ?? []), it]); }
  const out: WeekItem[] = [];
  for (const g of groups.values()) {
    const evs = g.filter((x) => x.kind === 'event'); const tks = g.filter((x) => x.kind === 'task');
    if (g.length === 1 || !evs.length || !tks.length) { out.push(...g); continue; }
    const base = evs[0];
    const linkedTasks = evs.filter((e) => e.task).length;
    out.push({ ...base, key: base.key + ':m', tag: `업무 ${tks.length + linkedTasks} · 일정 ${evs.length}`, task: base.task ?? (tks.length === 1 ? tks[0].task : null) });
  }
  return out;
}
/** 숫자 칸 하나 — 누르면 걸러진 목록 */
type CellProps = { k: string; label: string; value: string | number; sub?: string; href: string; tone?: 'red' | 'amber' };
function Cell({ k, label, value, sub, href, tone, className, style }: CellProps & { className?: string; style?: CSSProperties }) {
  return (
    <Link prefetch={false} href={href} data-testid={`home-cell-${k}`} style={style}
      className={cx('min-w-0 rounded-input border border-line bg-white px-3 py-2.5 hover:border-slate-300 hover:bg-slate-50', className)}>
      <span className="block truncate text-xs text-ink-2">{label}</span>
      <span className={cx('block text-2xl font-bold tabular-nums leading-tight', tone === 'red' ? 'text-red-600' : tone === 'amber' ? 'text-amber-700' : 'text-ink')}>{value}</span>
      {sub && <span className="block truncate text-[12px] text-ink-3">{sub}</span>}
    </Link>
  );
}

/** 이번 주 목록 한 줄 — 업무는 줄을 눌러 상세(휴대폰은 전체 시트), 일정은 캘린더 */
/** 대표 11/26(앱 홈 빈 칸): n칸을 한 줄 최대 max칸으로 고르게 나눔 — 각 칸이 든 줄의 칸 수(예: 휴대폰 4 → [2,2], 5 → [3,2], 7 → [3,2,2] · 데스크톱 7 → [4,3]) */
function rowSizes(n: number, max: number): number[] {
  if (n <= 0) return [];
  const rows = Math.ceil(n / max); const base = Math.floor(n / rows); const extra = n % rows; const out: number[] = [];
  for (let r = 0; r < rows; r++) { const k = base + (r < extra ? 1 : 0); for (let j = 0; j < k; j++) out.push(k); }
  return out;
}
/** 줄마다 칸 수대로 폭을 나눠 빈 자리 없이(휴대폰 최대 mobileMax · 데스크톱 lg~ 최대 deskMax) — flex 줄바꿈 + 칸 폭 = (줄 폭 - 사이 간격) / 그 줄 칸 수 */
function BalancedCells({ cells, mobileMax, deskMax, testid, className }: { cells: CellProps[]; mobileMax: number; deskMax: number; testid: string; className?: string }) {
  const m = rowSizes(cells.length, mobileMax), d = rowSizes(cells.length, deskMax);
  const w = (k: number) => `calc((100% - ${(k - 1) * 0.5}rem) / ${k} - 0.5px)`; // 0.5px 여유 = 반올림으로 줄이 일찍 넘어가지 않게(남는 폭은 grow 가 채움)
  return (
    <div className={cx('flex flex-wrap gap-2', className)} data-testid={testid}>
      {cells.map((x, i) => <Cell key={x.k} {...x} className="shrink-0 grow basis-[var(--wm)] lg:basis-[var(--wd)]" style={{ '--wm': w(m[i]), '--wd': w(d[i]) } as CSSProperties} />)}
    </div>
  );
}

function ListRow({ r, colors, today }: { r: WeekItem & { day: string }; colors: CalColors; today: string }) {
  const router = useRouter();
  const rowOpen = useRowOpen(r.task?.id ?? '', (id) => showTask(id, (h) => router.push(h)));
  const isTask = !!r.task && (r.kind === 'task' || r.kind === 'overdue');
  const dayLabel = r.kind === 'overdue' ? '' : r.day === today ? '오늘' : r.day === addDays(today, 1) ? '내일' : `${Number(r.day.slice(5, 7))}/${Number(r.day.slice(8))}(${DOW[dow(r.day)]})`;
  const sm = r.space ? SPACE_META[r.space] : null;
  const dot = sm ? (colors.cals?.[`space:${r.space}`] ?? sm.color) : r.personal ? colors.personal : colors.company;
  return (
    <li {...(isTask ? rowOpen : {})} className={cx('flex min-w-0 items-center gap-2 px-2 py-2 text-sm hover:bg-slate-50', isTask && 'cursor-pointer')}
      data-day={r.day} data-week-item={r.tag} {...(r.task ? { 'data-week-task': r.task.id } : {})} {...(isTask ? { 'data-home-task': r.task.id } : {})} {...(r.space ? { 'data-week-space': r.space } : {})}>
      {/* 대표 11/26(앱): 기한 지난 줄은 시각 칸이 비어 제목이 일찍 잘림 → 휴대폰은 빈 시각 칸을 접음(오른쪽 '지남 날짜' 꼬리표가 알려 줌) */}
      <span className={cx('w-[3.25rem] shrink-0 text-xs tabular-nums', r.day === today || r.kind === 'overdue' ? 'font-semibold text-ink' : 'text-ink-2', !dayLabel && !r.time && 'max-sm:hidden')}>{dayLabel}{dayLabel && r.time ? <span className="block font-normal text-ink-2">{r.time}</span> : !dayLabel ? r.time : ''}</span>
      {isTask ? <span className="h-3.5 w-1 shrink-0 rounded-full" style={{ background: dot }} aria-hidden data-week-bar /> : <span className="size-2.5 shrink-0 rounded-full" style={{ background: dot }} aria-hidden />}
      <Link prefetch={false} href={r.href} className="min-w-0 flex-1 truncate font-medium hover:underline">{r.title}</Link>
      {sm ? <span className="shrink-0 rounded px-1.5 text-[12px] font-medium" style={{ background: sm.soft, color: sm.color }}>{sm.short}</span>
        : <span className={cx('shrink-0 rounded px-1.5 text-[12px] font-medium', r.kind === 'overdue' ? 'bg-red-50 text-red-700' : 'bg-slate-100 text-ink-2')}>{r.tag}</span>}
    </li>
  );
}

export default function Dashboard() {
  const T = useTerms(); // 범용화 2단계: 회사별 용어(다짐은 지금 표현 그대로)
  const { user, features } = useSession();
  const { data, error, reload } = useApi<Summary>('/api/home');
  // #207 오늘 회의 칸·진행 중 띠(화상회의가 켜진 회사만) — 1분마다 새로(화면이 보일 때만)
  const meet = useApi<MeetToday>(features.meetings ? '/api/meetings?today=1' : null);
  const meetReload = meet.reload;
  useEffect(() => { if (!features.meetings) return; const t = setInterval(() => { if (document.visibilityState === 'visible') meetReload(); }, 60_000); return () => clearInterval(t); }, [features.meetings, meetReload]);
  const { colors: calColors } = useCalColors();
  const [newMenu, setNewMenu] = useState(false);
  useSheetBack(newMenu, () => setNewMenu(false)); // 로컬 11/27 33번(대표 "뒤로가기를 누르면 홈으로"): 앱 뒤로 버튼 = 이 창만 닫기(만들기 메뉴)
  const [allRows, setAllRows] = useState(false);
  const d0 = seoulDay(new Date());
  const today = data?.today ?? d0;
  const myOpen = useApi<{ tasks: any[] }>('/api/tasks?view=my&limit=300');
  const agenda = useApi<{ items: { date: string; time: string | null; title: string; kind: string; space: 'sales' | 'marketing'; href: string }[] }>(`/api/spaces/agenda?from=${d0}&to=${addDays(d0, 6)}`, [d0]);
  const week7 = useApi<{ events: any[] }>(`/api/events?from=${encodeURIComponent(`${d0}T00:00:00+09:00`)}&to=${encodeURIComponent(`${addDays(d0, 7)}T00:00:00+09:00`)}`, [d0]);

  const hour = Number(dtf('en-US', { timeZone: 'Asia/Seoul', hour: 'numeric', hour12: false }).format(new Date()));
  const greet = hour < 11 ? '좋은 아침입니다' : hour < 17 ? '안녕하세요' : '오늘도 수고 많으셨습니다';

  // 이번 주 일정·업무 — 목록 하나: 기한 지남 → 오늘 → 이번 주(날짜·시각 순). 같은 날 같은 제목의 일정·업무는 한 줄, 연결된 일정·업무도 한 줄
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const open = (myOpen.data?.tasks ?? []).filter((t) => t.status !== 'done');
  const blockDone = (e: any) => e.blockTask?.status === 'done' || !!e.tasksDone; // 완료된 업무의 '업무 시간' 블록·연결 업무가 모두 끝난 입찰 일정은 숨김(캘린더와 같은 규칙, #1141)
  const evsByDay = new Map<string, any[]>(weekDays.map((d) => [d, []]));
  // 대표 12/29 '스케줄을 볼 때 각 계정 내 일정을 기본으로': 일정도 내 것만(업무는 원래 내 업무만) — 동료 개인 일정이 이름 없이 내 일정처럼 섞여 보이던 것을 뺌. 회사·내 팀 공용 캘린더의 참석자 없는 일정(전사 일정)은 그대로 보임.
  //   기준은 캘린더 '내 일정'과 같고 불참으로 답한 일정은 뺀다. 이 기기 설정 wos_team_default=all(공용 PC·화면 시험용 브라우저)이면 예전처럼 전부
  const showAllEvents = allFirst();
  for (const e of (week7.data?.events ?? []).filter((x: any) => !blockDone(x) && (showAllEvents || isMyEvent(x, user.id, true)))) for (const d of eventDays(e)) evsByDay.get(d)?.push(e);
  const rows: (WeekItem & { day: string })[] = [];
  rows.push(...open.filter((t) => t.due_date && t.due_date < today).sort((a, b) => a.due_date.localeCompare(b.due_date))
    .map((t) => ({ key: `o${t.id}`, day: t.due_date, time: '', title: t.title, personal: !t.project_id, tag: `지남 ${fmtDate(t.due_date)}`, href: `/tasks/${t.id}`, task: t, kind: 'overdue' as const })));
  for (const d of weekDays) {
    const evs = evsByDay.get(d) ?? [];
    const linked = new Set(evs.flatMap((e) => [e.linkedTask?.id, ...(e.linkedTaskIds ?? [])]).filter(Boolean));
    const items: WeekItem[] = [
      ...evs.map((e) => ({ key: `e${e.id}${e.start}`, time: e.allDay || seoulDay(e.start) !== d ? '' : fmtHM(e.start), title: cleanTitle(e.title), personal: e.calendarType === 'personal',
        tag: e.linkedTask ? '일정·업무' : (ABSENCE_KINDS as readonly string[]).includes(e.kind) ? T.event[e.kind as EventKind] : '일정', href: `/calendar?date=${d}&event=${e.id}`,
        task: e.linkedTask ? { id: e.linkedTask.id, status: e.linkedTask.status } : null, kind: 'event' as const })),
      ...open.filter((t) => t.due_date === d && !linked.has(t.id)).map((t) => ({ key: `t${t.id}`, time: t.due_time ?? '', title: t.title, personal: !t.project_id, tag: '업무', href: `/tasks/${t.id}`, task: t, kind: 'task' as const })),
      ...(agenda.data?.items ?? []).filter((x) => x.date === d).map((x, i) => ({ key: `s${x.space}${i}${x.title}`, time: x.time ?? '', title: x.title, personal: false, tag: x.space, href: x.href, task: null, kind: 'space' as const, space: x.space })),
    ];
    rows.push(...mergeSameTitle(items.filter((x) => x.task?.status !== 'done')).sort((x, y) => (x.time || '00:00').localeCompare(y.time || '00:00')).map((x) => ({ ...x, day: d })));
  }
  const seen = new Set<string>(); const list = rows.filter((r) => { const k = r.task?.id ? `t${r.task.id}` : r.key; if (seen.has(k)) return false; seen.add(k); return true; });
  const shown = allRows ? list : list.slice(0, 7); // 대표 시안: 7줄 — 넘으면 [외 n건 더 보기]
  const listLoading = !myOpen.data || !week7.data;

  const td = data?.todo; const c = data?.company; const agr = data?.agreement ?? null;
  const cells = td ? [
    td.overdue > 0 && { k: 'overdue', label: '기한 지남', value: td.overdue, sub: td.overdueOldestDays ? `최대 ${td.overdueOldestDays}일 지남` : '내 업무', href: `/tasks?view=overdue&assigneeId=${user.id}`, tone: 'red' as const },
    !!data?.review?.count && { k: 'review', label: '검토 대기', value: data.review.count, sub: '완료 확인', href: '/tasks?view=review', tone: 'amber' as const },
    td.approvals > 0 && { k: 'approvals', label: '결재 대기', value: td.approvals, sub: '내 차례', href: '/approvals?view=todo', tone: 'amber' as const },
    td.dueToday > 0 && { k: 'today', label: '오늘 마감', value: td.dueToday, sub: '내 업무', href: '/tasks?view=today' },
    !!meet.data?.count && { k: 'meetings', label: '오늘 회의', value: meet.data.count, href: '/meetings',
      sub: meet.data.live.length ? `진행 중 ${meet.data.live.length}` : ((n) => (n ? (n.allDay ? '종일 회의' : `다음 ${fmtHM(n.start)}`) : '화상회의'))(meet.data.today.find((x) => !x.live)) },
    !!td.marketing && { k: 'marketing', label: '마케팅 승인', value: td.marketing, sub: td.marketingSplit ? `시안 ${td.marketingSplit.drafts} · 운영 ${td.marketingSplit.ops}` : '승인할 것', href: '/s/marketing/approvals' },
    !!td.bids && { k: 'bids', label: '새 입찰 공고', value: td.bids, sub: '오늘 아침 메일', href: '/s/sales/hub?tab=bids&bt=today' },
    td.unread > 0 && { k: 'unread', label: '안 읽은 메시지', value: td.unread, sub: '메시지', href: '/messages' },
    // 대표 12/17: 손쓸 계약(챙길 것·만료 임박)이 있으면 '오늘 처리할 것' 줄에 — 계약 관리 권한이 있는 사람만
    agr && agr.attention + agr.soon > 0 && { k: 'agreements', label: '계약 만료 챙기기', value: agr.attention + agr.soon,
      sub: agr.attention ? `챙길 것 ${agr.attention}${agr.soon ? ` · 임박 ${agr.soon}` : ''}` : agr.next ? `${agr.next.left} · ${agr.next.title}` : `만료 임박 ${agr.soon}`,
      href: agr.attention && agr.soon ? '/agreements?state=todo' : agr.attention ? '/agreements?state=attention' : '/agreements?state=soon', tone: agr.attention || (agr.next && agr.next.daysLeft <= 30) ? 'red' as const : 'amber' as const },
  ].filter(Boolean) as CellProps[] : [];
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  const companyCells = c ? [
    c.sales && { k: 'sales', label: '영업 · 이번 주 입찰 마감', value: `${c.sales.dueThisWeek}건`, sub: c.sales.earliestDays !== null ? `가장 빠른 마감 D-${c.sales.earliestDays}` : '이번 주 마감 없음', href: '/s/sales/hub?tab=bids' },
    c.branch && { k: 'branch', label: '지점 보고 · 이번 주 제출', value: `${c.branch.submitted}/${c.branch.total}`, sub: c.branch.total > c.branch.submitted ? `미제출 ${c.branch.total - c.branch.submitted}곳 · ${md(c.branch.day)}(금) 마감` : `모두 제출 · ${md(c.branch.day)}(금)`, href: '/branch-reports', tone: c.branch.total > c.branch.submitted ? 'amber' as const : undefined },
    c.check && { k: 'check', label: '점검', value: `조치 중 ${c.check.acting}`, sub: c.check.waiting ? `확인 대기 ${c.check.waiting}` : '보완 요청 처리', href: '/check' },
    // 대표 12/17: 계약은 점검과 따로 — 손쓸 계약이 없을 때도 가장 가까운 만료일을 보이게(있으면 위 '오늘 처리할 것' 줄에)
    agr?.next && agr.attention + agr.soon === 0 && { k: 'agreement', label: '계약 · 다음 만료', value: agr.next.basisKind === 'notice' ? `통보 D-${agr.next.daysLeft}` : `D-${agr.next.daysLeft}`, sub: `${agr.next.title} · ${md(agr.next.endDate)}`, href: `/agreements?open=${agr.next.id}` },
    c.ads && { k: 'ads', label: '이번 달 광고비(전체 매체)', value: won(c.ads.spend), sub: c.ads.cap ? `월 상한 ${won(c.ads.cap)}` : '월 상한 없음', href: '/s/marketing/ad-ops', tone: c.ads.cap && c.ads.spend > c.ads.cap * 0.9 ? 'amber' as const : undefined },
  ].filter(Boolean) as CellProps[] : [];

  async function decide(id: string, ok: boolean) { // 예전 홈과 같은 동작: 완료 = done, 보완 = 진행 중 + 보완 요청 댓글
    try {
      if (ok) await api(`/api/tasks/${id}`, { method: 'PATCH', body: { status: 'done' } });
      else {
        const note = prompt('보완 요청 내용을 입력하세요') ?? ''; if (!note) return;
        await api(`/api/tasks/${id}`, { method: 'PATCH', body: { status: 'in_progress', reviewNote: note } });
        await api(`/api/tasks/${id}/comments`, { body: { body: `[보완 요청] ${note}` } });
      }
      toast.ok(ok ? '최종 완료 처리했습니다' : '보완을 요청했습니다'); reload(); broadcastRefresh();
    } catch (e: any) { toast.error(e.message); }
  }
  if (error) return <ErrorBox error={error} retry={reload} />;
  return (
    <div className="space-y-4" data-testid="home">
      {/* 1) 머리: 인사·날짜·출근 상태 + [새로 만들기][출근하기] */}
      {/* 대표 12/29(휴대폰 캡처 "인사말이 세로로 너무 깁니다"): 휴대폰은 첫 줄 = 날짜 + 출근 상태·단추, 둘째 줄 = 인사말(화면 폭 전체 → 한 줄).
          예전에는 인사말이 [출근하기] 옆 좁은 칸에서 세 줄로 접혀 아래 칸을 밀어냈다. 태블릿 폭(~1023px)도 옆 메뉴 때문에 본문이 좁아 같은 배치를 쓰고,
          넓은 화면(lg~)은 그대로(왼쪽 날짜·인사말, 오른쪽 출근) — 다만 인사말 칸은 줄어들지 않고, 자리가 모자라면 출근 묶음이 아랫줄로 내려간다 */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 lg:flex lg:flex-wrap lg:items-end lg:gap-x-4 lg:gap-y-2" data-testid="home-head">
        <div className="contents lg:block lg:min-w-0 lg:max-w-full">
          <p className="mt-1.5 whitespace-nowrap text-sm text-ink-2 lg:mt-0" data-testid="home-date">{fmtDate(today)}</p>
          <h1 className="col-span-2 row-start-2 text-xl font-bold tracking-tight sm:text-2xl lg:mt-0.5" data-testid="home-greet">{greet}, <span className="whitespace-nowrap">{user.name}님</span></h1>{/* 대표 11/26: 이름은 한 덩어리('홍길 / 동님' 끊김 금지) */}
        </div>
        <div className="col-start-2 row-start-1 flex min-h-8 min-w-0 flex-wrap items-center justify-end gap-2 lg:ml-auto lg:min-h-0">
          <ClockCard inline />
          {/* 대표 11/26(웹 홈 구성): 데스크톱(lg~)은 상단 바 [+ 만들기]·오른쪽 빠른 만들기와 겹쳐 뺌 — 태블릿 폭은 그대로 */}
          <div className="relative hidden sm:block lg:hidden">
            <button type="button" onClick={() => setNewMenu((v) => !v)} aria-haspopup="menu" aria-expanded={newMenu} data-testid="home-new"
              className="inline-flex h-8 items-center gap-1 rounded-input border border-line bg-white px-3 text-sm font-medium hover:bg-slate-50"><Plus className="size-4" />새로 만들기</button>
            {newMenu && <>
              <div className="fixed inset-0 z-40" onClick={() => setNewMenu(false)} />
              <div role="menu" className="absolute right-0 z-50 mt-1 w-44 rounded-input border border-line bg-white p-1 shadow-pop">
                {QUICK.map((q) => <Link key={q.key} role="menuitem" prefetch={false} href={q.href(today)} onClick={quickClick(q, today, () => setNewMenu(false))} className="flex items-center gap-2 rounded px-2.5 py-2 text-sm hover:bg-slate-50"><q.icon className="size-4 text-ink-2" />{q.label}</Link>)}
              </div>
            </>}
          </div>
        </div>
      </div>
      {meet.data && <MeetBand d={meet.data} />}
      <ConnectCard />

      {/* 2) 오늘 처리할 것 — 모든 직원, 0인 칸은 숨김 */}
      <section data-testid="home-todo">
        <h2 className="mb-1.5 text-sm font-semibold">오늘 처리할 것</h2>
        {!data ? <div className="flex gap-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-[74px] flex-1 rounded-input" />)}</div>
          : cells.length ? <BalancedCells cells={cells} mobileMax={3} deskMax={6} testid="home-todo-grid" />
          : <p className="rounded-input border border-line bg-white px-3 py-2.5 text-sm text-ink-2" data-testid="home-todo-empty">지금 처리할 것이 없습니다.</p>}
        {/* 검토 대기 — 요청자는 홈에서 바로 [완료 확인]·[보완 요청](#1110 개편 때 빠진 것 되살림) */}
        {!!data?.review?.items.length && <ul className="mt-2 divide-y divide-line rounded-input border border-line bg-white" data-testid="home-review">
          {data.review.items.map((t) => <li key={t.id} className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2 text-sm">
            <Link prefetch={false} href={`/tasks/${t.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">{t.title}</Link>
            {(t.mine ?? t.requested_by === data.me) ? <span className="flex gap-1"><Button size="sm" onClick={() => void decide(t.id, true)}>완료 확인</Button><Button size="sm" variant="secondary" onClick={() => void decide(t.id, false)}>보완 요청</Button></span>
              : <span className="text-xs text-ink-3">요청자 확인 대기{t.requested_by_name ? ` · ${t.requested_by_name}` : ''}</span>}
          </li>)}
        </ul>}
      </section>

      {/* 3) 회사 현황 — 대표·관리자만 */}
      {companyCells.length > 0 && (
        <section data-testid="home-company">
          <h2 className="mb-1.5 text-sm font-semibold">회사 현황</h2>
          {/* 대표 11/26: 휴대폰·태블릿(lg 미만)은 카드 하나 안의 목록 줄(빈 자리 없음) · 데스크톱은 한 줄 칸(최대 4칸, 고르게) */}
          <ul className="divide-y divide-line rounded-input border border-line bg-white lg:hidden" data-testid="home-company-list">
            {companyCells.map((x) => <li key={x.k}><Link prefetch={false} href={x.href} className="flex min-w-0 items-center gap-3 px-3 py-2.5 hover:bg-slate-50" data-testid={`home-company-row-${x.k}`}>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm text-ink">{x.label}</span>{x.sub && <span className="block truncate text-[12px] text-ink-3">{x.sub}</span>}</span>
              <span className={cx('shrink-0 text-lg font-bold tabular-nums', x.tone === 'red' ? 'text-red-600' : x.tone === 'amber' ? 'text-amber-700' : 'text-ink')}>{x.value}</span></Link></li>)}
          </ul>
          <BalancedCells cells={companyCells} mobileMax={2} deskMax={4} testid="home-company-grid" className="hidden lg:flex" />
        </section>
      )}

      <div className="grid min-w-0 gap-4 lg:grid-cols-3" data-testid="home-lower">
        {/* 4) 이번 주 일정·업무 — 목록 하나, 7줄 */}
        <section className="min-w-0 rounded-card border border-line bg-white lg:col-span-2" data-testid="home-week">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
            <h2 className="text-sm font-semibold">이번 주 일정·업무</h2>
            {!listLoading && <span className="text-xs text-ink-3 tabular-nums">{list.length}건</span>}
            <Link prefetch={false} href="/calendar" className="ml-auto text-xs text-ink-2 hover:underline">캘린더</Link>
          </div>
          {listLoading ? <div className="space-y-2 p-3">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-6 rounded" />)}</div>
            : shown.length ? <ul className="divide-y divide-line">{shown.map((r) => <ListRow key={r.key} r={r} colors={calColors} today={today} />)}</ul>
            : <p className="px-3 py-6 text-center text-sm text-ink-3">이번 주 일정·업무가 없습니다.</p>}
          <div className="flex items-center gap-3 border-t border-line px-3 py-2 text-sm">
            {list.length > shown.length && <button type="button" onClick={() => setAllRows(true)} className="text-xs text-ink-2 hover:underline" data-testid="home-week-more">외 {list.length - shown.length}건 더 보기</button>}
            <Link prefetch={false} href="/tasks?view=my" className="ml-auto font-medium text-accent-600 hover:underline" data-testid="home-all-tasks">전체 업무 보기</Link>
          </div>
        </section>

        {/* 5) 오른쪽(휴대폰은 아래): 빠른 만들기 · 공지 */}
        <div className="min-w-0 space-y-4">
          <section className="rounded-card border border-line bg-white p-3" data-testid="home-quick">
            <h2 className="mb-2 text-sm font-semibold">빠른 만들기</h2>
            <div className="grid grid-cols-3 gap-2">
              {QUICK.map((q) => <Link key={q.label} prefetch={false} href={q.href(today)} onClick={quickClick(q, today)} data-testid={`home-quick-${q.key}`}
                className="flex flex-col items-center gap-1 rounded-input border border-line px-2 py-2.5 text-xs font-medium hover:bg-slate-50"><q.icon className="size-5 text-ink-2" />{q.label}</Link>)}
              {/* #207 일정 없이 바로 회의 — 칸 폭 전체 한 줄(화상회의가 켜진 회사만) */}
              <QuickMeetingButton variant="tile" className="col-span-3" />
            </div>
          </section>
          <section className="rounded-card border border-line bg-white p-3" data-testid="home-notices">
            <div className="mb-1 flex items-center gap-2"><h2 className="text-sm font-semibold">공지</h2><Link prefetch={false} href="/notices" className="ml-auto text-xs text-ink-2 hover:underline">전체</Link></div>
            {!data ? <div className="skeleton h-10 rounded" /> : data.notices.length ? (
              <ul className="divide-y divide-line text-sm">{data.notices.map((n) => (
                <li key={n.id}><Link prefetch={false} href={`/notices/${n.id}`} className="flex items-center gap-1.5 py-1.5 hover:underline">
                  {n.important && <span className="shrink-0 rounded bg-red-50 px-1.5 text-[12px] font-semibold text-red-700">중요</span>}
                  <span className={cx('min-w-0 flex-1 truncate', !n.read && 'font-semibold')}>{n.title}</span>
                  {!n.read && <span className="shrink-0 text-[12px] text-accent-600">새 공지</span>}</Link></li>))}</ul>
            ) : <p className="py-1.5 text-sm text-ink-3">공지가 없습니다.</p>}
          </section>
        </div>
      </div>
    </div>
  );
}

/** 빠른 만들기(머리 [새로 만들기]와 같은 세 가지).
 *  대표 12/26 '다른 탭으로 넘어가지 않게': 업무·일정은 홈을 떠나지 않고 지금 화면 위에 만들기 창(AppShell 이 'wos-quick-create' 신호로 엶) — 결재는 결재 화면 그대로 */
const QUICK = [
  { key: 'task', label: '업무', icon: SquarePen, href: () => '/tasks?new=1', open: 'task' },
  { key: 'event', label: '일정', icon: CalendarPlus, href: (d: string) => `/calendar?quick=1&date=${d}`, open: 'event' },
  { key: 'approval', label: '결재 올리기', icon: Stamp, href: () => '/approvals?view=mine', open: null },
] as const;
/** 업무·일정은 링크 대신 그 자리 창(주소는 남겨 새 탭으로 열기·검색엔 그대로) */
const quickClick = (q: (typeof QUICK)[number], date: string, after?: () => void) => (e: React.MouseEvent) => {
  if (!q.open || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault(); after?.();
  window.dispatchEvent(new CustomEvent('wos-quick-create', { detail: { kind: q.open, date } }));
};
