'use client';
import { maybeAskReview } from './appReview';
import { DebouncedInput } from './DebouncedInput';
import { dtf } from '@/lib/dtf';
import { SPACE_META } from './spaceMeta';
import { PhoneInquiryButton } from './PhoneInquiry';
import { QuickMeetingButton } from './meet/QuickMeeting';
import { attKindSummaryCounts } from './Attachments';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRowOpen } from './rowOpen';
import { DndContext, MouseSensor, PointerSensor, TouchSensor, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import dynamic from 'next/dynamic';
import { api, broadcastRefresh, useApi } from './client';
import { useHqSet, useSalesTerms, useSession, type Dir } from './session';
import { Building2, CalendarDays as CalIcon, CalendarPlus, Camera, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, ClipboardCheck, CornerUpRight, Diamond, FileSpreadsheet, Flag, GanttChart, GripVertical, KanbanSquare, LayoutList, ListChecks, Lock, MapPin, MessageSquare, MoreHorizontal, Paperclip, Plus, Repeat, Search, ShieldCheck, SlidersHorizontal, Stamp, Trash2, Users, X } from 'lucide-react';
import { FOLLOWUP_TAG } from '@/lib/check/tags';
import { Avatar, BrandDot, Button, DueChip, Empty, ErrorBox, Modal, PriorityTag, STATUS_TONE, Skeleton, StatusBadge, cx, fmtDate, inputCls, toast, todayStr } from './ui';
import { ReviewBox } from './ReviewBox';
import { HIDDEN_BRANDS, ROLE_RANK, STATUSES, STATUS_LABEL, type Role, type TaskStatus } from '@/lib/types';
import { hourLabel } from '@/components/ui';
/** 380차 #1017: '11/9 11시' · '11/9 11:30' · 시각 없으면 '11/9' */
const hourShort = (iso: string) => { const m = iso.match(/^\d{4}-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/); return m ? `${Number(m[1])}/${Number(m[2])}${m[3] ? ` ${hourLabel(`${m[3]}:${m[4]}`)}` : ''}` : iso; };
const daysTo = (iso: string) => Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(todayStr())) / 864e5);
import { UnitSelect } from './pickers';
import { TaskDetail } from './TaskDetail';
import { PANEL_SWAP_EVENT } from './TaskPanelHost';
import { keepScroll, useEscClose, useSheetBack } from './backClose';
import { TeamPeopleCtx } from './teamScope';
import { AddTeamCtx, AssigneePicker, DuePicker, ExtendDialog, extendRole, InlineAddTask, OrderMenu, Popover, PriorityPicker, isFresh, quickDues } from './TaskQuick';
import { coOf, confirmFinishAll, multiOf, myPartDone, partMsg, partsOf, type Co } from './CoAssignees';
import { CollabFaces, collabSort, isCollab } from './CollabTasks';
import { QuickAddTask } from './QuickAddTask';
import { DupeMergeButton, useDupeSets } from './TaskDupes';
import { CarriedBadge } from './carried';
import { followUpMsg, useLeadFollowUp } from './sales/LeadFollowUp';
import { useResearchAsk } from './sales/ResearchAsk';
import { allFirst } from '@/lib/teamDefault';
import { NO_UP, UP_GROUP, UP_LABEL, assigneeGroupKeys, upperPeople } from '@/lib/taskUpper';

export type Task = {
  space?: 'sales' | 'marketing' | null; // 대표 확정(10/19) 만든 공간
  sales_ref?: { kind: string; id: string; name?: string; bidInfo?: { briefing?: { kind?: string | null; at?: string | null; required?: boolean; place?: string | null } | null; briefingNone?: boolean; deadline?: string | null } | null; cancel?: { day?: string | null; reason?: string | null } | null } | null; lead_id?: string | null; // 대표 10/20 14:15 영업 자동 업무 원천 · 335차 bidInfo
  assigned_by_rule?: string | null; // #100 담당자 지정 규칙으로 배정됨
  co_assignees?: Co[] | null; assignee_done?: boolean | null; complete_rule?: 'primary' | 'all'; // 대표 10/23 #475 함께 맡은 담당자 · 10/24 첫 담당자의 내 몫 완료
  id: string; title: string; status: TaskStatus; priority: any; project_id: string | null; project_name: string | null; project_color: string | null;
  team_id?: string | null; team_name?: string | null; team_color?: string | null; collab_teams?: string[];
  org_unit_id: string; org_unit_name: string; brand_id: string | null; assignee_id: string | null; assignee_name: string | null;
  start_date: string | null; due_date: string | null; due_time: string | null; version: number; subtask_count: number; subtask_done: number;
  checklist_total: number; checklist_done: number; comment_count: number; attachment_count: number; attachment_kinds?: { kind: string; ext: string | null; mime: string | null; n: number }[]; share_state?: 'sent' | 'opened' | null; blocked_by_count: number;
  recurrence_rule: string | null; approval_required: boolean; review_required?: boolean; tags: string[];
  section_id?: string | null; assignee_ack_at?: string | null; created_by?: string; sort_order?: number;
  task_type?: 'normal' | 'milestone' | 'approval' | 'inspection'; approval_line_id?: string | null; photo_required?: number; photo_count?: number;
  fields?: Record<string, unknown>;
  /** 348차: 검색 결과 — 어디에 맞았는지·그 둘레 한 줄(제목 일치는 글 없음) */
  match?: { in: string; text: string | null } | null;
  requested_by?: string | null; requested_by_name?: string | null; created_at?: string; completed_at?: string | null; prev_status?: string | null;
  assigned_at?: string | null;
  batch_id?: string | null; batch?: { total: number; done: number } | null; batch_people?: { id: string | null; name: string | null; status: string }[] | null; recurrence_source_id?: string | null;
  /** V32 4 마감 연장: 횟수 · 대기 중인 요청 */
  meeting?: { id: string; location: string; start: string } | null;
  /** #1164 영업 출처 열린 업무에 현장설명회·미팅 일정 없음 — any | meeting(현설 없음 공고) */
  needs_schedule?: 'any' | 'meeting' | null;
  due_extend_count?: number; ext_pending?: { id: string; from: string | null; to: string; reason: string; by: string; byName: string } | null;
};

/** B-1 업무를 목록 옆 오른쪽 패널로 연다. URL 은 /tasks/:id 로 바꿔 새로고침·공유가 가능하다. 새 탭(Ctrl/⌘/가운데 클릭)은 그대로 전체 화면 */
const OpenTaskCtx = createContext<(id: string) => void>(() => {});
/** V14 12번 다중 선택: 선택 모드·선택된 id·토글(Shift 는 화면 순서로 범위) */
type Sel = { on: boolean; sel: Set<string>; toggle: (id: string, range?: boolean) => void; enter: (id: string) => void };
const SelectCtx = createContext<Sel | null>(null);
/** 348차(대표 11/03 02:42 '아름베스트빌 검색해도 안 나옴'): 검색어 — 결과 줄에 일치한 곳·글을 보여 주고 완료 업무도 접지 않는다 */
const SearchCtx = createContext<string>('');
/** 대표 12/30 '운영팀에서는 본부장이 안 보여야 정상': 아래 직원에게 '위 사람'인 id(목록 보기에서만 채움 — 본사 사람·대표·관리자 화면과 보드·일정표는 빈 모음) */
const UpCtx = createContext<ReadonlySet<string>>(NO_UP);
/** 348차: 검색어와 같은 글자를 노랗게 */
function Hi({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const parts: React.ReactNode[] = []; const lo = text.toLowerCase(), ql = q.toLowerCase(); let i = 0;
  for (let j = lo.indexOf(ql); j >= 0; j = lo.indexOf(ql, i)) { if (j > i) parts.push(text.slice(i, j)); parts.push(<mark key={j} className="rounded-sm bg-yellow-200/70 text-inherit">{text.slice(j, j + q.length)}</mark>); i = j + q.length; }
  if (i < text.length) parts.push(text.slice(i));
  return <>{parts}</>;
}

function TaskLink({ id, className, children, touchToRow }: { id: string; className?: string; children: React.ReactNode; touchToRow?: boolean }) {
  const open = useContext(OpenTaskCtx);
  return (
    <a href={`/tasks/${id}`} className={className} data-open-task={id} onPointerDown={(e) => { if (!(touchToRow && e.pointerType === 'touch')) e.stopPropagation(); }} /* 12/18: 목록 줄은 제목이 줄 폭을 넓게 쓰게 된 뒤(#24) 휴대폰에서 제목을 꾹 누르면 선택 모드가 안 됐음 — 목록 줄만 터치를 줄까지 올려 보냄(꾹 누른 뒤 클릭은 줄이 버림) · 보드 카드는 그대로(끌기로 상태가 바뀌지 않게) */
      onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); open(id); }}>{children}</a>
  );
}
type Section = { id: string; name: string; sort: number };

type ViewMode = 'list' | 'board' | 'calendar' | 'timeline';
const VIEW_MODES: ViewMode[] = ['list', 'board', 'calendar', 'timeline'];
const LIST_VIEWS = ['all', 'my', 'today', 'overdue', 'week', 'review', 'risk', 'requested', 'done', 'extend'];
const cleanView = (v: string | null) => (v && LIST_VIEWS.includes(v) ? v : '');
/** #242(대표 10/24 '내 업무에서 업무를 열었다 닫으면 전체로'): 목록 거르기·검색어·보기 방식은 주소에 둔다(기록은 쌓지 않음) — 닫기·뒤로가기·새로 고침·링크 공유에도 같은 목록 */
const URL_KEYS = ['view', 'brandId', 'space', 'orgUnitId', 'assigneeId', 'status', 'from', 'to', 'teamId', 'hasAttach', 'carried', 'tag', 'noSchedule', 'teams'] as const;
/** #265(대표 12/09 '업무 열면 기본이 전체가 아니라 본인 주 소속 팀'): [전체] 팀 칩을 직접 고른 표시(teams=all) — 주소에 남아 열고 닫기·뒤로·새로 고침에도 전체 유지, 서버로는 보내지 않음 */
const ALL_TEAMS = { teamId: '', teams: 'all' };
const pickTeam = (f: Record<string, string>, id: string) => (id ? { ...f, teamId: id, teams: '' } : { ...f, ...ALL_TEAMS });
/** 내 주 소속 팀(볼 수 있는 팀 중) → 없으면 내가 속한 첫 팀 → 없으면 '' (= 전체) */
function myDefaultTeam(teams: { id: string; visible?: boolean; members?: { id: string; primary?: boolean }[] }[], me: string) {
  const mine = teams.filter((t) => t.visible !== false && t.members?.some((m) => m.id === me));
  return (mine.find((t) => t.members?.some((m) => m.id === me && m.primary)) ?? mine[0])?.id ?? '';
}
const PANEL_PATH = /^\/tasks\/([0-9a-f-]{36})$/;
function filtersOf(sp: { get: (k: string) => string | null }) {
  const f: Record<string, string> = {};
  for (const k of URL_KEYS) { const v = k === 'view' ? cleanView(sp.get(k)) : sp.get(k); if (v) f[k] = v; }
  return f;
}
const sameFilters = (a: Record<string, string>, b: Record<string, string>) => URL_KEYS.every((k) => (a[k] ?? '') === (b[k] ?? ''));
/** 목록 상태 → 주소 검색어. 주소에 있던 다른 값(group·done 등)은 그대로, 한 번 쓰고 마는 new 는 지움 */
function listSearch(cur: string, mode: string, filters: Record<string, string>, q: string) {
  const p = new URLSearchParams(cur);
  for (const k of [...URL_KEYS, 'q', 'mode', 'new']) p.delete(k);
  p.set('mode', mode);
  for (const k of URL_KEYS) if (filters[k]) p.set(k, filters[k]);
  if (q) p.set('q', q);
  return p.toString();
}

/** V14 40번: 진행 중·대기 중인 끌기(dnd-kit) 취소 — 센서는 창 resize 에 취소되며 문서 클릭 가로채기도 걷어 낸다 */
const NO_SENSORS: never[] = [];
/** V14 40번: 꾹 눌러 선택한 뒤 손을 뗄 때 오는 클릭 한 번은 어디에 떨어져도(행이 움직여 옆 행이어도) 버린다 */
/** 꾹 누른 손을 뗄 때 오는 클릭 하나를 버린다. 12/18: 안드로이드는 꾹 누른 뒤 클릭이 안 오는 경우가 있어, 0.9초 동안 켜 두면 손을 떼자마자 다른 줄을 누른 탭까지 먹었음(V14 40번 '1건 선택')
 *  → 돌려주는 함수로 손을 뗀 뒤 0.3초 또는 다음 터치가 닿는 순간 끈다(뗄 때 오는 클릭은 그 안에 옴). 손 떼기를 못 받으면 0.9초 뒤 저절로 꺼짐 */
function swallowNextClick() {
  const h = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
  document.addEventListener('click', h, { capture: true, once: true });
  const off = () => document.removeEventListener('click', h, { capture: true });
  const t = setTimeout(off, 900);
  return () => { clearTimeout(t); setTimeout(off, 300); document.addEventListener('pointerdown', off, { capture: true, once: true }); }; // 새 손가락이 닿으면 바로 끔(그 탭은 살림)
}
function cancelDrag() { try { window.dispatchEvent(new Event('resize')); } catch {} }

export function TaskViews({ fixed, title, defaultMode = 'list', extraActions }: { fixed?: Record<string, string>; title?: string; defaultMode?: ViewMode; /** 12/21: 업무 화면 머리 단추 줄에 더할 것(옆 캘린더 단추) */ extraActions?: ReactNode }) {
  const sp = useSearchParams();
  const sess = useSession(); const { dir } = sess;
  const [mode, setMode] = useState<ViewMode>(() => {
    // U-0a ?view=board 처럼 보기 이름이 view 로 들어와도 화면 보기로 해석, 모르는 값은 기본 보기
    const m = sp.get('mode') ?? sp.get('view');
    return VIEW_MODES.includes(m as ViewMode) ? (m as ViewMode) : defaultMode;
  });
  const [q, setQ] = useState(sp.get('q') ?? '');
  const sq = q.trim(); // 348차: 검색 중에는 보기(내 업무·지연…)를 떼고 완료 업무까지 전체에서 찾는다(서버도 댓글·체크리스트·첨부·하위 업무까지)
  // #265: 거르기·검색 없이 들어오면 이 기기에 기억한 내 주 소속 팀으로 바로 시작(팀 목록을 기다리지 않음 — 받은 뒤 다르면 고침)
  const autoTeam = useRef('');
  const [filters, setFilters] = useState<Record<string, string>>(() => {
    const f = filtersOf(sp);
    if (fixed || sp.get('q') || URL_KEYS.some((k) => f[k])) return f;
    if (allFirst()) return f;
    try { const t = localStorage.getItem(`wos_def_team:${sess.user.id}`) ?? ''; if (t) { autoTeam.current = t; return { ...f, teamId: t }; } } catch {}
    return f;
  });
  // V11 2번: "완료된 업무도 보기" 체크박스는 없앰(상단 "완료" 칩 = 완료 업무 월별). 주소 ?done=1 만 호환
  const [showDone] = useState(sp.get('done') === '1');
  // 334차: 완료 안내의 [완료 보기] → '완료' 칩 보기(목록에는 완료가 남지 않음)
  useEffect(() => { const on = () => setFilters((f) => ({ ...f, view: 'done', assigneeId: '' })); window.addEventListener('wos-done-open', on); return () => window.removeEventListener('wos-done-open', on); }, []);
  // 묶기: 담당자별(기본) · 마감일 · 프로젝트 · 묶지 않음. "내 업무"는 마감일 묶음(새로 배정됨 확인 포함)이 기본
  const [groupPick, setGroupPick] = useState<GroupBy | ''>(() => {
    const g = sp.get('group'); if (GROUPS.includes(g as GroupBy)) return g as GroupBy;
    try {
      // 대표 12/29 '묶기를 담당자별을 기본으로': 기기에 남은 예전 '팀별' 선택을 한 번만 지워 기본(담당자별)으로 시작 — 그 뒤에 고른 것(팀별 포함)은 지금처럼 기억
      if (localStorage.getItem('wos_task_group_base') !== 'assignee-1229') { if (localStorage.getItem('wos_task_group') === 'team') localStorage.removeItem('wos_task_group'); localStorage.setItem('wos_task_group_base', 'assignee-1229'); }
      const v = localStorage.getItem('wos_task_group'); return GROUPS.includes(v as GroupBy) ? (v as GroupBy) : '';
    } catch { return ''; }
  });
  const [adding, setAdding] = useState(false);
  // 정렬: 마감순(기본, V14 16번)·직접 순서·우선순위·최근 생성 … 사용자별(이 기기) 기억
  const [sortBy, setSortBy] = useState<SortKey>(() => { try { const v = localStorage.getItem('wos_task_sort2'); return SORTS.includes(v as SortKey) ? (v as SortKey) : 'due'; } catch { return 'due'; } });
  const pickSort = (k: SortKey) => { setSortBy(k); try { localStorage.setItem('wos_task_sort2', k); } catch {} };
  const [quickOpen, setQuickOpen] = useState(false);
  const fu = useLeadFollowUp(); // 197차(#460): 리드 업무 완료 때 다음 연락일·종결을 묻는 창
  const rs = useResearchAsk(); // 212차 #612: 후속조사 업무 완료 때 곳마다 조사한 값을 적는 창
  const kbProxy = useRef<HTMLInputElement>(null);
  const [moreMenu, setMoreMenu] = useState(false);
  useSheetBack(moreMenu, () => setMoreMenu(false)); // 로컬 11/27 33번(대표 "뒤로가기를 누르면 홈으로"): 앱 뒤로 버튼 = 이 창만 닫기(더보기 시트)
  const [exportOpen, setExportOpen] = useState(false);
  const [addKey, setAddKey] = useState(0);
  // V6 12번: 휴대폰은 업무 등록 시트(맨 위 줄이 화면 밖이거나 이미 열려 있어 반응 없던 문제), PC 는 맨 위 한 줄 추가(누를 때마다 새로 열고 초점)
  const openAdd = () => {
    const phone = window.innerWidth < 640;
    if (phone || mode !== 'list') { kbProxy.current?.focus(); setQuickOpen(true); return; }
    setAdding(true); setAddKey((k) => k + 1);
    setTimeout(() => document.querySelector<HTMLElement>('[data-testid="task-groups"] [aria-label="업무 추가 제목"]')?.scrollIntoView({ block: 'center' }), 50);
  };
  useEffect(() => { // #194 바탕화면 위젯 [+]·딥링크 workos://tasks?new=1 → 새 업무 등록 창(주소에서 new 를 지워 뒤로·새로고침에 다시 안 열림)
    if (sp.get('new') !== '1' || location.pathname !== '/tasks') return;
    setQuickOpen(true);
    const p = new URLSearchParams(location.search); p.delete('new');
    window.history.replaceState(null, '', `/tasks${p.size ? `?${p}` : ''}`);
  }, [sp]);
  // #242 주소 ↔ 목록 상태. 내가 쓴 주소(wrote)와 아직 따라오는 중인 주소(sp ≠ 실제 주소)는 무시하고, 메뉴·링크 이동이나 뒤로가기로 다른 목록 주소가 되면 그 주소대로
  // #265: 처음 그릴 때의 주소는 이미 거르기 초기값에 들어 있음 — 다시 읽으면 기억해 둔 주 소속 팀이 팀 목록을 받기 전 잠깐 '전체'로 풀림
  const wrote = useRef<string | null>(sp.toString());
  const adopt = useRef(false); // 패널 칸(/tasks/:id)에서 처음 그려진 목록 — 목록 주소로 돌아오면 그 주소의 거르기를 따른다
  const fromUrl = (u: URLSearchParams) => {
    const f = filtersOf(u);
    setFilters((cur) => (sameFilters(cur, f) ? cur : f));
    setQ(u.get('q') ?? '');
    const m = u.get('mode') ?? u.get('view');
    if (VIEW_MODES.includes(m as ViewMode)) setMode(m as ViewMode);
  };
  useEffect(() => {
    if (PANEL_PATH.test(location.pathname)) return; // 패널로 /tasks/:id 가 된 동안에는 목록 거르기를 그대로 둔다
    const s = sp.toString();
    if (s !== new URLSearchParams(location.search).toString() || s === wrote.current) return;
    fromUrl(new URLSearchParams(s));
  }, [sp]);

  const qs = useMemo(() => {
    const p = new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([k, v]) => v && k !== 'teams')), ...(fixed ?? {}) });
    if (sq) { p.set('q', sq); p.delete('view'); return p.toString(); } // 348차: 검색 = 보기·완료 여부와 상관없이 전체에서(서버가 완료 업무도 찾아 맨 아래에)
    // #508(대표 10/23): 목록은 완료하면 바로 빠지고 묶음 맨 아래 접힌 '완료됨 n건'(이번 주 완료) — 캘린더는 V6 16번 그대로(오늘 완료 취소선). "완료" 보기는 완료 업무 전체(월별)
    // 334차(대표 11/02 16:4x #917): 완료하면 전체·내 업무·담당자별 목록에서 바로 빠지고 '완료' 칩에서만(#508 '완료됨' 접힌 칸·오늘 완료 취소선 없음) — 캘린더는 V6 16번 그대로
    if (!showDone && mode !== 'board' && !filters.status && (fixed?.view ?? filters.view) !== 'done') p.set('includeDone', '0');
    if ((fixed?.view ?? filters.view) === 'done') { p.set('limit', '1000'); if (mode === 'list') p.set('doneMonth', todayStr().slice(0, 7)); } // V20: 목록은 이번 달만, 지난달은 펼칠 때
    return p.toString();
  }, [filters, fixed, sq, showDone, mode]);
  // #265: 거르기 없이 들어오면(메뉴·새로 열기) 내 주 소속 팀 칩을 켬 → 없으면 내가 속한 첫 팀 → 팀이 없으면 전체
  const teamList = useApi<{ teams: TeamRow[] }>('/api/teams'); // V14 8번 팀 필터
  const defTeam = useMemo(() => (teamList.data ? myDefaultTeam(teamList.data.teams, sess.user.id) : null), [teamList.data, sess.user.id]);
  const bare = !fixed && !sq && !URL_KEYS.some((k) => filters[k]);
  useEffect(() => {
    if (defTeam === null || allFirst()) return;
    try { if (defTeam) localStorage.setItem(`wos_def_team:${sess.user.id}`, defTeam); else localStorage.removeItem(`wos_def_team:${sess.user.id}`); } catch {}
    setFilters((f) => {
      const auto = autoTeam.current; // 기억해 둔 팀으로 시작했는데 지금 주 소속이 다르면(팀 바뀜·권한 빠짐) 고침
      if (auto && f.teamId === auto && URL_KEYS.every((k) => k === 'teamId' || !f[k])) { autoTeam.current = ''; return auto === defTeam ? f : defTeam ? { ...f, teamId: defTeam } : { ...f, teamId: '' }; }
      autoTeam.current = '';
      return bare && defTeam && !URL_KEYS.some((k) => f[k]) ? { ...f, teamId: defTeam } : f;
    });
  }, [bare, defTeam, sess.user.id]);
  const { data, error, loading, reload, setData } = useApi<{ tasks: Task[] }>(`/api/tasks?${qs}`);
  // 357차: 목록이 완료를 받지 않는 때(includeDone=0)는 아직 남은 앞 응답(검색 결과의 완료 업무)도 빼서 보임 — 검색어를 지운 직후 '완료됨' 칸이 잠깐 생기지 않게. 새 응답에는 원래 완료가 없음
  const noDone = useMemo(() => new URLSearchParams(qs).get('includeDone') === '0', [qs]);
  const tasks = useMemo(() => sortTasks((data?.tasks ?? []).filter((t) => !noDone || t.status !== 'done'), sortBy), [data, sortBy, noDone]);
  // V14 42번: 보기 칩 건수 — 목록과 같은 필터(보기·담당자 제외), 목록이 바뀔 때마다 다시
  const countQs = useMemo(() => { const p = new URLSearchParams(qs); ['view', 'assigneeId', 'limit', 'doneMonth', 'carried'].forEach((k) => p.delete(k)); return p.toString(); }, [qs]);
  const counts = useApi<{ counts: Record<string, number> }>(fixed?.view ? null : `/api/tasks/counts?${countQs}`);
  useEffect(() => { if (data) counts.reload(); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 모든 보기에서 같은 경로로 원본 업무를 수정 → 다른 보기에도 즉시 반영 */
  async function patch(t: Task, body: Record<string, unknown>) {
    // 197차(#460): 리드 업무를 완료하면 먼저 '다음 연락일 또는 종결'을 묻는다([취소] = 완료하지 않음, 리드가 닫혔으면 묻지 않음)
    if (body.status === 'done' && t.status !== 'done' && t.lead_id && !body.leadFollowUp) {
      const c = await fu.ask(t);
      if (c === null) return false;
      if (c !== 'skip') body = { ...body, leadFollowUp: c };
    }
    if (body.status === 'done' && t.status !== 'done' && t.sales_ref?.kind === 'research' && (sess.spaces ?? []).includes('sales') && (await rs.ask(t)) === null) return false; // #1143 영업 공간이 없으면 안 물음
    const before = data;
    // #508: 완료하면 목록에서 빠져 묶음 맨 아래 '완료됨'으로 — 되돌리기는 거기서(바로 전 상태 기억)
    if (body.status === 'done' && t.status !== 'done') PREV_STATUS.set(t.id, t.status);
    const { leadFollowUp: _fu, ...shown } = body;
    setData((d) => d && { tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, ...snake(shown), ...(body.status === 'done' && t.status !== 'done' ? { completed_at: new Date().toISOString() } : {}) } : x)) });
    try {
      const r = await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { ...body, version: t.version } });
      if (!r.part && r.status === 'done' && t.status !== 'done') PREV_STATUS.set(t.id, t.status); // 마지막 담당자가 내 몫을 끝내 업무 완료
      setData((d) => d && { tasks: d.tasks.map((x) => (x.id === t.id ? withPart({ ...x, version: r.version }, r, sess.user.id) : x)) });
      // 334차: 완료된 업무는 목록(완료 보기 밖)에서 바로 뺌 — 공동 업무 칸·사람별 건수도 같이
      if (!r.part && (r.status ?? body.status) === 'done' && !showDone && (fixed?.view ?? filters.view) !== 'done') setData((d) => d && { tasks: d.tasks.filter((x) => x.id !== t.id) });
      if (r.spawned) toast.info('반복 업무의 다음 회차가 생성되었습니다');
      const m = followUpMsg(r); if (m) toast.info(m);
      // 334차: 완료 되돌리기가 '완료' 칩 보기의 상태 칩으로 옮겨감 — 완료 때 자동으로 생긴 다음 회차·후속 업무 정리 안내도 여기서
      if (r?.autoKept?.length) toast.info('다음 회차/후속 업무는 그대로 두었습니다');
      else if (r?.autoRemoved?.length) toast.info(`완료 때 자동으로 만든 다음 업무 ${r.autoRemoved.length}건도 지웠습니다(휴지통)`);
      broadcastRefresh();
      return r ?? true; // #508 후속: 되돌리기 안내가 자동 후속 업무 정리 결과(autoRemoved·autoKept)를 씀
    } catch (e: any) {
      setData(before);
      toast.error(e.message);
      if (e.status === 409 || e.status === 403) reload();
      return false;
    }
  }

  /** 직접 순서 저장 (끌어 놓기). 화면에 바로 반영하고 서버에 보이는 순서대로 보낸다 */
  async function reorder(ids: string[]) {
    setData((d) => d && { tasks: d.tasks.map((x) => { const i = ids.indexOf(x.id); return i >= 0 ? { ...x, sort_order: i } : x; }) });
    try { await api('/api/tasks/reorder', { body: { ids } }); broadcastRefresh(); } catch (e: any) { toast.error(e.message); reload(); }
  }
  // 238차(#742): 줄(ListRow)에 늘 같은 함수를 넘겨, 건수·팀 목록이 도착해 화면이 다시 그려질 때 업무 줄 전체를 다시 그리지 않게
  const patchRef = useRef(patch); patchRef.current = patch;
  const onPatch = useCallback((t: Task, b: Record<string, unknown>) => patchRef.current(t, b), []);

  // 오른쪽 패널
  const [panelId, setPanelId] = useState<string | null>(null);
  const phone = usePhoneWidth();
  const listUrl = useRef<string | null>(null);
  const panelY = useRef(0); // #535: 휴대폰은 패널이 목록을 덮음 — 닫으면 목록을 연 자리로
  const openTask = useCallback((id: string) => {
    if (!listUrl.current && !PANEL_PATH.test(location.pathname)) listUrl.current = location.pathname + location.search;
    if (!window.history.state?.wosPanel) panelY.current = window.scrollY;
    // V12 4번: 패널이 열린 채 다른 업무를 누르면 닫지 않고 그 업무로 교체(기록은 한 칸만 — 닫으면 바로 목록). #242 패널 칸에 목록 주소도 적어 둠(다른 화면에 갔다 뒤로 오면 같은 거르기로 다시 그림)
    const st = { wosPanel: id, wosList: listUrl.current };
    if (window.history.state?.wosPanel) window.history.replaceState(st, '', `/tasks/${id}`);
    else window.history.pushState(st, '', `/tasks/${id}`);
    setPanelId(id);
  }, []);
  useEffect(() => { // #1165: 이 목록이 떠 있음을 알림 — 만들기 뒤 [열기] 등(showTask)이 이 목록의 오른쪽 패널로 열리게
    const w = window as any; w.__wosTaskViews = (w.__wosTaskViews ?? 0) + 1;
    return () => { w.__wosTaskViews = Math.max(0, (w.__wosTaskViews ?? 1) - 1); };
  }, []);
  useEffect(() => { // 300차 #850: 패널 안의 다른 업무 링크·[열기] = 이 패널 내용만 바꿈(TaskPanelHost)
    const onSwap = (e: Event) => { const v = (e as CustomEvent<string>).detail; if (typeof v === 'string') openTask(v); };
    window.addEventListener(PANEL_SWAP_EVENT, onSwap);
    return () => window.removeEventListener(PANEL_SWAP_EVENT, onSwap);
  }, [openTask]);
  const closePanel = useCallback(() => {
    if (window.history.state?.wosPanel) window.history.back();
    else { if (listUrl.current) { window.history.replaceState(null, '', listUrl.current); keepScroll(panelY.current, new URL(listUrl.current, location.origin).pathname); } setPanelId(null); }
  }, []);
  useEffect(() => { // 패널에서 다른 화면(대화방·AI 비서 등)에 갔다 뒤로가기로 패널 칸(/tasks/:id)에 돌아오면 그 업무를 다시 패널로, 뒤 목록은 적어 둔 거르기로 — 한 번 더 닫으면 목록
    const m = PANEL_PATH.exec(location.pathname);
    if (!m) return;
    const st = window.history.state;
    setPanelId(m[1]); // #1165: 주소로 바로 들어와도(새로 고침·메일·푸시·뒤로가기) 목록 + 오른쪽 패널 — 닫으면 업무 목록
    if (st?.wosPanel && typeof st.wosList === 'string') { listUrl.current = st.wosList; fromUrl(new URLSearchParams(st.wosList.split('?')[1] ?? '')); }
    else { adopt.current = true; listUrl.current = listUrl.current ?? '/tasks'; }
  }, []);
  useEffect(() => { // #242 목록 상태를 주소에(replaceState·기록 안 쌓임). 패널이 열린 동안(/tasks/:id)은 닫혀 목록 주소로 돌아온 뒤에 씀
    if (PANEL_PATH.test(location.pathname)) return;
    if (adopt.current) { adopt.current = false; fromUrl(new URLSearchParams(location.search)); return; }
    const s = listSearch(location.search, mode, filters, q);
    wrote.current = s;
    // data 에 Next 내부 값(__NA)을 넣지 않아야 라우터도 새 주소를 알아 useSearchParams 가 따라옴(넣으면 다음 라우터 갱신 때 옛 주소로 되돌아감)
    if (s !== new URLSearchParams(location.search).toString()) window.history.replaceState(null, '', `${location.pathname}?${s}`);
  }, [mode, filters, q, panelId]);
  useEffect(() => {
    const onPop = () => {
      const m = PANEL_PATH.exec(location.pathname);
      setPanelId(m && window.history.state?.wosPanel ? m[1] : null);
      if (!m) { if (listUrl.current) keepScroll(panelY.current); listUrl.current = null; }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && panelId && !document.querySelector('[role=dialog]')) closePanel(); };
    // V12 4번(PC): 패널 바깥(목록 빈 곳·사이드바 등)을 누르면 닫힘 — 업무 행·선택 창·대화상자·알림 띠는 제외. 입력 중이던 칸은 초점이 빠지며 자동 저장
    const onDown = (e: PointerEvent) => {
      if (!panelId || window.innerWidth < 640) return;
      const el = e.target as HTMLElement | null;
      if (!el?.closest || el.closest('[data-testid="task-panel"],[data-row],[data-open-task],[data-task-id],[role=dialog],[data-sheet],[role=status],[role=alert],.fixed.inset-0')) return;
      closePanel();
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [panelId, closePanel]);

  // B-3 프로젝트 섹션
  const projectId = fixed?.projectId;
  const sectionsApi = useApi<{ sections: Section[] }>(projectId ? `/api/projects/${projectId}/sections` : null);
  const sections = sectionsApi.data?.sections ?? [];
  const [boardBy, setBoardBy] = useState<'status' | 'section'>('status');

  const curView = sq ? '' : (fixed?.view ?? filters.view ?? ''); // 348차: 검색 중엔 전체 보기 규칙으로(완료는 줄에 그대로)
  // V14 34-보정: 기본 묶기는 PC·휴대폰 모두 담당자별(각 묶음 안은 마감 일시 오름차순 — 기본 정렬 'due'), 마감별은 묶기 메뉴에서 선택
  const group: GroupBy = groupPick || (curView === 'my' ? 'due' : 'assignee');
  const pickGroup = (g: GroupBy) => { setGroupPick(g); try { localStorage.setItem('wos_task_group', g); } catch {} };
  // 상단 칩: 전체 · 내 업무 · 사람별 · 내가 요청한 업무 · 지연 · 이번 주 · 검토 대기. 사람 칩은 본사 사람(없으면 회사 사람)
  // #205(대표 12/05 '본사에 추가한 팀장이 직원별에 안 보임'): 본사 판정을 서버 한 곳(dir.hqIds = 본사 부서 구성원 + 지점을 여러 곳 쓰는 회사의 본사 조직 + 대표·관리자)으로 맞추고,
  //   묶음은 본사 사람 전원(업무 0건이어도 — 예전 앞 5명 제한 없앰), 칩은 앞 5명 + [+n명] 펼치기
  const hqSet = useHqSet();
  const [peopleOpen, setPeopleOpen] = useState(false);
  // #218(대표 12/05 '운영팀을 눌렀는데 본사 직원만 보임'): 팀 칩을 고르면 사람 칩·빈 묶음 = 그 팀 사람 — 장 → 이름순
  //   #220: 그 팀에 직접 속한 사람만(하위 팀은 '아래 팀 포함'을 켤 때) · [전체]·본사 화면 = 본사 사람 + 다른 팀 장(본사 → 팀장 지시용), [+n명]을 누르면 나머지 전원
  const [withSub, setWithSub] = useState(false);
  const roster0 = useMemo(() => teamRoster(teamList.data?.teams ?? [], filters.teamId ?? '', dir.users, hqSet, hqSet.has(sess.user.id), withSub), [teamList.data, filters.teamId, dir.users, hqSet, sess.user.id, withSub]);
  // 대표 12/30 '운영팀에서는 본부장이 안 보여야 정상 — 다만 상위 부서에 업무를 요청할 수는 있어야': 아래 직원(본사 사람·대표·관리자가 아닌 사람)에게 '위 사람'인 id.
  //   직원별 칩·담당자별 묶음에서만 뺀다(화면 표시만) — 담당자 고르기(roster.scope·본사 사람 목록)와 업무 줄·상세의 이름은 그대로라 위 사람에게 요청하는 길은 안 바뀜.
  //   본사 사람·대표·관리자 화면은 팀 칩을 고른 화면에서만 같은 규칙(운영 12/30: 대표 계정 [운영팀] 화면에 본사 사람 묶음 3개) · 팀 칩 없이 보면 빈 모음(예전 그대로)
  const up = useMemo(() => upperPeople({ me: sess.user, hqIds: hqSet, people: [...dir.users, ...(dir.askUsers ?? [])], teams: teamList.data?.teams ?? [], teamId: filters.teamId || null, roster: roster0.scope?.ids }),
    [sess.user, hqSet, dir.users, dir.askUsers, teamList.data, filters.teamId, roster0]);
  //   고른 팀 명단은 위 사람으로 치지 않으니 그대로 · 팀 칩을 푼 [전체]는 위 사람을 뺀 내 사람 목록(묶음 앞 5명도 뺀 뒤에 셈)
  const roster = useMemo(() => (up.size && !roster0.scope ? teamRoster(teamList.data?.teams ?? [], '', dir.users.filter((u) => !up.has(u.id)), hqSet, false, withSub) : roster0), [up, roster0, teamList.data, dir.users, hqSet, withSub]);
  const peopleAll = peopleOpen ? roster.all : roster.base;
  const groupPeople = group === 'requester' ? roster0.groups : roster.groups; // 대표 12/30: 요청자별 묶기의 빈 묶음 명단은 예전 그대로
  const people = peopleOpen ? peopleAll : peopleAll.filter((u, i) => i < roster.show || u.id === filters.assigneeId);
  const peopleMore = roster.all.length - people.length;
  const views: [string, string][] = [['', '전체'], ['my', '내 업무'], ['requested', '내가 요청한 업무'], ['overdue', '지연'], ['week', '이번 주'], ['review', '검토 대기'], ['extend', '연장 요청'], ['done', '완료']];
  // 대표 10/20 4): 팀별 보기 칩 — 볼 수 있는 팀만 · 대표 12/24 '부서는 구분만 지을 뿐 업무를 내리는 공간이 아님': '부서는 묶음만'(#193)을 켠 회사는 묶음 부서 칩을 뺌(업무 등록·팀 옮기기와 같은 기준)
  const teamChips = (teamList.data?.teams ?? []).filter((t) => t.visible !== false && !t.group);
  // #265: 켜진 팀 칩이 가로 줄 밖(휴대폰 390 등)이면 그 칩이 보이게 줄만 옆으로 민다(화면은 위아래로 안 움직임)
  const teamRowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = teamRowRef.current, el = row?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!row || !el) return;
    const rb = row.getBoundingClientRect(), eb = el.getBoundingClientRect();
    if (eb.left < rb.left || eb.right > rb.right) row.scrollLeft = Math.max(0, row.scrollLeft + eb.left - rb.left - 8);
  }, [filters.teamId, teamChips.length]);
  // V14 12번 다중 선택
  const [selOn, setSelOn] = useState(false);
  const dupes = useDupeSets(mode === 'list' && !fixed?.view); // 327차(로컬 11/02 9): 사람마다 따로 만든 같은 업무 묶음 → [공동 업무로 합치기]
  const [selTip, setSelTip] = useState(false);
  useEffect(() => { try { setSelTip(localStorage.getItem('wos_sel_tip') !== '1'); } catch {} }, []);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const lastPick = useRef<string | null>(null);
  const selCtx = useMemo<Sel>(() => ({
    on: selOn, sel,
    toggle: (id, range) => setSel((cur) => {
      const n = new Set(cur);
      if (range && lastPick.current) { // 화면에 보이는 순서로 범위 선택
        const ids = Array.from(document.querySelectorAll<HTMLElement>('[data-row]')).map((e) => e.dataset.row!);
        const [a, b] = [ids.indexOf(lastPick.current), ids.indexOf(id)].sort((x, y) => x - y);
        if (a >= 0 && b >= 0) for (const x of ids.slice(a, b + 1)) n.add(x);
      } else if (n.has(id)) n.delete(id); else n.add(id);
      lastPick.current = id;
      return n;
    }),
    enter: (id) => { cancelDrag(); setSelOn(true); setSel(new Set([id])); lastPick.current = id; },
  }), [selOn, sel]);
  const exitSel = () => { cancelDrag(); setSelOn(false); setSel(new Set()); };
  // 대표 신고: 켜진 보기 칩(완료·내 업무·지연·이번 주…)을 다시 누르면 해제 → 전체
  const setView = (v: string) => setFilters((f) => ({ ...f, view: v && (f.view ?? '') === v && !f.assigneeId ? '' : v, assigneeId: '' }));
  const [filterOpen, setFilterOpen] = useState(false);
  const unitName = (id: string) => dir.orgUnits.find((o) => o.id === id)?.name ?? '';
  const chips: [string, string][] = [
    ...(filters.space ? [['space', `공간: ${({ work: '업무', sales: '영업', marketing: '마케팅' } as Record<string, string>)[filters.space] ?? filters.space}`]] : []),
    ...(filters.brandId ? [['brandId', `브랜드: ${dir.brands.find((b) => b.id === filters.brandId)?.name ?? filters.brandId}`]] : []),
    ...(filters.orgUnitId ? [['orgUnitId', `소속: ${unitName(filters.orgUnitId)}`]] : []),
    ...(filters.assigneeId ? [['assigneeId', `담당: ${dir.users.find((u) => u.id === filters.assigneeId)?.name ?? ''}`]] : []),
    // 12/18 정리(GPT 검수 반영): 고른 팀이 팀별 줄에 보이면 거기서 거기서 진하게 보이므로 '팀: 본사 ×' 칩을 또 띄우지 않음(같은 내용 두 번)
    ...(filters.teamId && (fixed?.teamId || !teamChips.some((t) => t.id === filters.teamId)) ? [['teamId', `팀: ${teamList.data?.teams.find((t) => t.id === filters.teamId)?.name ?? ''}`]] : []),
    ...(filters.status ? [['status', `상태: ${filters.status.split(',').map((x) => STATUS_LABEL[x as TaskStatus] ?? x).join('·')}`]] : []),
    ...(filters.carried ? [['carried', '이월만']] : []),
    ...(filters.hasAttach ? [['hasAttach', '첨부 있음']] : []),
    ...(filters.noSchedule ? [['noSchedule', '일정 없음(영업)']] : []),
    ...(filters.tag ? [['tag', filters.tag === FOLLOWUP_TAG ? '점검 보완만' : `꼬리표: ${filters.tag}`]] : []),
    ...(filters.from || filters.to ? [['period', `기간: ${filters.from ? fmtDate(filters.from) : '처음'} ~ ${filters.to ? fmtDate(filters.to) : '끝'}`]] : []),
  ] as [string, string][];
  const clearChip = (k: string) => setFilters((f) => (k === 'period' ? { ...f, from: '', to: '' } : k === 'teamId' ? pickTeam(f, '') : { ...f, [k]: '' }));
  const MODES: [ViewMode, string, typeof LayoutList][] = [['list', '목록', LayoutList], ['board', '보드', KanbanSquare], ['calendar', '캘린더', CalIcon], ['timeline', '타임라인', GanttChart]];

  return (
    <OpenTaskCtx.Provider value={openTask}>
    {/* #293 2차(데스크톱 12/12 휴대폰 CPU 1/6 '설명 글자 최대 4.7초'): 휴대폰 폭은 상세가 화면 전체를 덮으므로 뒤 목록을 화면에서 빼고(display:none)
        상세가 열린 동안 목록 다시 그리기를 멈춤 — 닫으면 그때 한 번 그리고 보던 자리로(#535 keepScroll) */}
    <div className={panelId ? 'max-sm:hidden' : undefined} data-testid="task-list-wrap">
    <FreezeWhile frozen={!!panelId && phone}>
    {/* V12 4번: 넓은 화면에서는 패널만큼 목록을 좁혀 칩·마감 열이 가려지지 않게 */}
    <div className="space-y-3">{/* 상세 패널은 늘 목록 위 덮개 — 목록 열·업무 이름이 눌리지 않게(로컬 검수 81·82: 1280~1720px) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight">{title ?? '업무'}</h1>
        {/* 대표 11/19 #1070: 일정 없이 바로 회의 — 작은 단추(화상회의가 켜진 회사만). 오른쪽 단추 줄의 맨 앞이라 여기가 ml-auto 를 가짐 */}
        {!fixed?.view && <QuickMeetingButton className="ml-auto" />}
        {sess.tenant?.inquiries && !fixed?.view && <PhoneInquiryButton className={sess.features.meetings ? undefined : 'ml-auto'} />}
        {!fixed?.view && <Link href="/tasks/import" className={cx('inline-flex items-center gap-1 rounded-input border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-ink-2 shadow-card hover:border-brand-600 hover:text-brand-700', !sess.tenant?.inquiries && !sess.features.meetings && 'ml-auto', 'max-lg:hidden')} data-testid="task-import-open"><FileSpreadsheet className="size-4" />엑셀로 가져오기</Link>}
        {extraActions}
        <div className="flex rounded-input border border-line bg-white p-0.5 text-sm shadow-card" role="tablist" aria-label="보기 방식">
          {MODES.map(([m, l, I]) => (
            <button key={m} role="tab" aria-selected={mode === m} aria-label={l} title={l} onClick={() => setMode(m)}
              className={cx('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium', mode === m ? 'bg-brand-600 text-white shadow-card' : 'text-ink-2 hover:bg-slate-100')}>
              <I className="size-4" aria-hidden /><span className={cx(mode !== m && 'hidden lg:inline')}>{l}</span>
            </button>
          ))}
        </div>
      </div>
      {!fixed?.view && (
        // V14 42번: 보기 칩 7개는 휴대폰에서도 스크롤 없이 한눈에(4칸 격자 2줄, PC 는 한 줄) + 건수, 사람 칩은 둘째 줄 가로 스크롤
        <div className="space-y-1.5 text-sm" data-testid="view-chips">
        <div className="grid grid-cols-4 gap-1.5 lg:flex lg:flex-wrap lg:items-center">
          {views.filter(([v]) => v !== 'done').map(([v, l]) => {
            const n = counts.data?.counts?.[v] ?? 0;
            return (
              <ViewChip key={v} on={(filters.view ?? '') === v && !filters.assigneeId} onClick={() => setView(v)} label={l} grid>
                {(v === 'overdue' || v === 'review' || v === 'extend') && n > 0 && <span className={cx('size-1.5 shrink-0 rounded-full', v === 'overdue' ? 'bg-red-500' : 'bg-amber-500')} aria-hidden />}
                <span className="truncate">{v === 'requested' || v === 'review' ? <><span className="lg:hidden">{v === 'review' ? '검토' : '내가 요청'}</span><span className="hidden lg:inline">{l}</span></> : l}</span>
                {n > 0 && <span className={cx('absolute -right-1 -top-1.5 min-w-[18px] rounded-full border px-1 text-center text-[11px] font-bold leading-4 tabular-nums lg:static lg:min-w-0 lg:border-0 lg:bg-transparent lg:px-0 lg:text-[12px] lg:font-semibold lg:opacity-80', (filters.view ?? '') === v && !filters.assigneeId ? 'border-white bg-brand-700 text-white' : v === 'overdue' ? 'border-red-200 bg-red-50 text-red-700 lg:text-inherit' : 'border-line bg-white text-ink-2')} data-count={v}>{n}</span>}
              </ViewChip>
            );
          })}
          {/* V11 2번: "완료" 칩 — 다시 누르면 해제 */}
          <span className="contents lg:block" data-testid="done-chip"><ViewChip on={filters.view === 'done' && !filters.assigneeId} onClick={() => setView("done")} label="완료" grid><CircleCheck className="size-3.5 shrink-0" />완료</ViewChip></span>
          {!views.some(([v]) => v === (filters.view ?? '')) && <ViewChip on onClick={() => setView('')} grid>{({ today: '오늘의 일정', risk: '마감 위험' } as Record<string, string>)[filters.view ?? ''] ?? filters.view}</ViewChip>}
        </div>
        {/* 대표 10/20 4): 팀별 보기 — 전체 · 부서 › 팀 칩(볼 수 있는 팀만), 누르면 그 팀 업무만(목록·보드 같은 필터). 권한은 사용자 관리 › 메뉴 권한 '팀 업무 보기'. #219 ④: 고른 칩(진한 바탕)의 '부서 ›' 글자는 흰색 계열 — 회색이면 안 보임 */}
        {/* 대표 12/24 시안 확정: 부서는 누를 수 없는 회색 이름표, 칩은 팀만 · 팀 9개 이상이면 전체·본사·내 팀·최근 고른 팀만 칩 + [모든 팀 보기 ▾] · 휴대폰은 [팀: ○○ ▾] 하나 → 아래 목록 */}
        {!fixed?.teamId && teamChips.length > 0 && (
          <TeamFilter chips={teamChips} all={teamList.data?.teams ?? []} value={filters.teamId ?? ''} rowRef={teamRowRef} onPick={(id) => setFilters((f) => pickTeam(f, id))} />
        )}
        {/* 대표(10/16): 보기 버튼과 직원 이름이 섞여 보임 → 직원 줄은 구분선·"직원별" 머리·둥근 이름표로 따로 */}
        {(people.length > 0 || roster.hasSub) && (
          <div className="flex items-center gap-2 border-t border-line pt-2" data-testid="people-row">
            <span className="w-11 shrink-0 text-xs font-semibold text-ink-3">직원별</span>
            <div className="chip-row -mr-3 flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-0.5 pr-3 sm:mr-0 sm:pr-0" data-testid="people-chips" aria-label="사람별 업무">
              {people.map((u) => {
                const on = filters.assigneeId === u.id;
                return (
                  <button key={u.id} type="button" aria-pressed={on} aria-label={`${u.name} 업무`} onClick={() => setFilters((f) => ({ ...f, view: '', assigneeId: f.assigneeId === u.id ? '' : u.id }))}
                    className={cx('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-3 text-[13px] transition', on ? 'bg-ink text-white' : 'bg-slate-100 text-ink-2 hover:bg-slate-200')}>
                    <Avatar id={u.id} name={u.name} size={24} badge={false} />{u.name}
                  </button>
                );
              })}
              {(peopleOpen ? roster.all.length > roster.show : peopleMore > 0) && (
                <button type="button" data-testid="people-more" aria-expanded={peopleOpen} onClick={() => setPeopleOpen(!peopleOpen)}
                  className="inline-flex h-8 shrink-0 items-center rounded-full bg-slate-100 px-3 text-[13px] text-ink-2 transition hover:bg-slate-200">{peopleOpen ? '접기' : `+${peopleMore}명`}</button>
              )}
              {!people.length && <span className="self-center whitespace-nowrap text-xs text-ink-3">이 부서에 직접 속한 사람이 없습니다</span>}
            </div>
            {/* #220: 아래 팀이 있는 부서·팀을 고르면 '아래 팀 포함'(기본 꺼짐 — 그 부서에 직접 속한 사람만) */}
            {roster.hasSub && (
              <label className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap text-xs text-ink-2" data-testid="roster-sub">
                <input type="checkbox" checked={withSub} onChange={(e) => setWithSub(e.target.checked)} className="size-3.5" />아래 팀 포함
              </label>
            )}
          </div>
        )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={openAdd} data-testid="add-task-top"><Plus />업무 추가</Button>
        {/* 휴대폰 키보드: 누른 그 순간(클릭 처리 안)에 입력칸에 초점이 가야 WebView 가 키보드를 띄운다 → 임시 칸에 먼저 초점, 시트가 열리면 제목 칸으로 넘김 */}
        <input ref={kbProxy} aria-hidden tabIndex={-1} className="pointer-events-none fixed left-0 top-0 h-0 w-0 opacity-0" />
        <div className="relative min-w-[160px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <DebouncedInput className={cx(inputCls, 'h-9 pl-8')} placeholder="제목·설명·댓글·첨부 검색" value={q} onValue={setQ} aria-label="업무 검색" />
        </div>
        <div className="relative">
          <Button variant="secondary" onClick={() => setMoreMenu(!moreMenu)} aria-expanded={moreMenu} aria-label="업무 더보기 메뉴" data-testid="tasks-more"><MoreHorizontal /></Button>
          {moreMenu && (
            // V7 3번: 휴대폰은 아래에서 올라오는 시트(잘리지 않게), PC 는 버튼 아래 — 화면 오른쪽을 넘으면 오른쪽 맞춤(가장자리 8px)
            <>
              <div className="fixed inset-0 z-40 bg-slate-900/30 sm:z-30 sm:bg-transparent" onClick={() => setMoreMenu(false)} />
              <div role="menu" aria-label="업무 더보기" ref={(el) => {
                if (!el || window.innerWidth < 640) return;
                const r = el.getBoundingClientRect();
                if (r.right > window.innerWidth - 8) { el.style.left = 'auto'; el.style.right = '0'; }
              }}
                className="fixed inset-x-0 bottom-0 z-50 animate-fade-up rounded-t-card border-t border-line bg-white p-2 pb-[calc(var(--sab)+12px)] shadow-pop sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-0 sm:z-40 sm:mt-1 sm:w-60 sm:rounded-card sm:border sm:p-1 sm:pb-1">
                <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-200 sm:hidden" aria-hidden />
                <button role="menuitem" className="flex min-h-11 w-full items-center gap-2 rounded-input px-3 text-left text-sm hover:bg-slate-50" onClick={() => { setMoreMenu(false); setExportOpen(true); }}><FileSpreadsheet className="size-4 text-green-700" />엑셀로 내려받기</button>
                {!fixed?.view && <Link role="menuitem" href="/tasks/import" className="flex min-h-11 w-full items-center gap-2 rounded-input px-3 text-sm hover:bg-slate-50 lg:hidden" onClick={() => setMoreMenu(false)}><FileSpreadsheet className="size-4 text-green-700" />엑셀로 가져오기</Link>}
                <Link role="menuitem" href="/tasks/trash" className="flex min-h-11 w-full items-center gap-2 rounded-input px-3 text-sm hover:bg-slate-50" onClick={() => setMoreMenu(false)}><Trash2 className="size-4 text-ink-2" />휴지통 (30일 복원)</Link>
              </div>
            </>
          )}
        </div>
        {(mode === 'list' || mode === 'board') && <Button variant={selOn ? 'primary' : 'secondary'} onClick={() => (selOn ? exitSel() : setSelOn(true))} aria-pressed={selOn} data-testid="select-mode">{selOn ? '선택 끝내기' : '선택'}</Button>}
        {mode === 'list' && !fixed?.view && <DupeMergeButton sets={dupes.sets} onDone={() => dupes.reload()} />}
        <Button variant="secondary" className="lg:ml-auto" onClick={() => setFilterOpen(!filterOpen)} aria-expanded={filterOpen} data-testid="filter-toggle">
          <SlidersHorizontal />필터{chips.length > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-[12px] leading-4 text-white">{chips.length}</span>}
          <ChevronDown className={cx('!size-3.5 transition-transform', filterOpen && 'rotate-180')} />
        </Button>
        {/* 로컬 검수 10/17: 휴대폰은 목록 위 버튼 줄을 줄임 — 묶기·정렬은 [필터]를 열 때만 */}
        {mode === 'list' && !projectId && (
          <label className={cx('inline-flex h-9 items-center gap-1.5 text-sm text-ink-2', !filterOpen && 'max-lg:hidden')}>묶기
            <select className="h-9 rounded-input border border-line bg-white px-2 text-sm" value={group} onChange={(e) => pickGroup(e.target.value as GroupBy)} aria-label="묶기 기준" data-testid="group-by">
              <option value="assignee">담당자별</option><option value="requester">요청자별</option><option value="due">마감일</option><option value="project">프로젝트</option><option value="status">상태별</option><option value="team">팀별</option><option value="none">묶지 않음</option>
            </select>
          </label>
        )}
        {mode === 'list' && (
          <label className={cx('inline-flex h-9 items-center gap-1.5 text-sm text-ink-2', !filterOpen && 'max-lg:hidden')}>정렬
            <select className="h-9 rounded-input border border-line bg-white px-2 text-sm" value={sortBy} onChange={(e) => pickSort(e.target.value as SortKey)} aria-label="정렬" data-testid="sort-by">
              {SORTS.map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
            </select>
          </label>
        )}
        {chips.map(([k, l]) => (
          <span key={k} className="inline-flex h-7 items-center gap-1 rounded-full bg-brand-50 pl-2.5 pr-1 text-xs font-medium text-brand-700" data-testid="filter-chip">
            {l}<button onClick={() => clearChip(k)} className="rounded-full p-0.5 hover:bg-brand-100" aria-label={`${l} 필터 해제`}><X className="size-3" /></button>
          </span>
        ))}
        {chips.length > 1 && <button className="text-xs font-medium text-ink-2 underline" onClick={() => setFilters((f) => ({ view: f.view ?? '' }))}>모두 지우기</button>}
        {sq && <p className="basis-full text-xs text-ink-3" data-testid="search-scope">{`‘${sq}’ 검색: 제목·설명·태그·댓글·체크리스트·첨부·하위 업무에서 찾고, 완료 업무와 모든 보기의 업무를 함께 보여 줍니다`}</p>}
      </div>
      {filterOpen && (
        <div className="grid grid-cols-2 gap-2 rounded-card border border-line bg-white p-3 shadow-card sm:grid-cols-3 xl:grid-cols-6" data-testid="filter-panel">
{dir.brands.length > 0 && (
          <select className={inputCls} value={filters.brandId ?? ''} onChange={(e) => setFilters((f) => ({ ...f, brandId: e.target.value }))} aria-label="브랜드">
            <option value="">모든 브랜드</option>{dir.brands.filter((b) => !HIDDEN_BRANDS.includes(b.id)).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>)}
          {/* 대표 확정(10/19): 영업·마케팅에서 만든 업무도 같은 목록 — 공간으로 거르기 */}
          {(sess.spaces?.length ?? 0) > 1 && (
          <select className={inputCls} value={filters.space ?? ''} onChange={(e) => setFilters((f) => ({ ...f, space: e.target.value }))} aria-label="공간" data-testid="filter-space">
            <option value="">모든 공간</option><option value="work">업무</option>{sess.spaces!.includes('sales') && <option value="sales">영업</option>}{sess.spaces!.includes('marketing') && <option value="marketing">마케팅</option>}
          </select>)}
          <UnitSelect value={filters.orgUnitId ?? ''} onChange={(v) => setFilters((f) => ({ ...f, orgUnitId: v }))} allowEmpty="모든 현장·부서" />
          <select className={inputCls} value={filters.assigneeId ?? ''} onChange={(e) => setFilters((f) => ({ ...f, assigneeId: e.target.value }))} aria-label="담당자">
            <option value="">모든 담당자</option>{dir.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.title ? ` · ${u.title}` : ''}</option>)}
          </select>
          {/* 로컬 검수 10/17: 부서·팀이 없으면 팀 필터 숨김 */}
          {(teamList.data?.teams.length ?? 0) > 0 && <select className={inputCls} value={filters.teamId ?? ''} onChange={(e) => setFilters((f) => pickTeam(f, e.target.value))} aria-label="팀">
            <option value="">모든 부서·팀</option>{(teamList.data?.teams ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>}
          <select className={inputCls} value={filters.status ?? ''} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))} aria-label="상태">
            <option value="">모든 상태</option>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          <input type="date" className={inputCls} value={filters.from ?? ''} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} aria-label="기간 시작" />
          <input type="date" className={inputCls} value={filters.to ?? ''} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} aria-label="기간 끝" />
          {/* V20 이월만 보기 (담당자 묶음 안에서도) */}
          <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-input border border-line px-3 text-sm"><input type="checkbox" checked={filters.carried === '1'} onChange={(e) => setFilters((f) => ({ ...f, carried: e.target.checked ? '1' : '' }))} data-testid="filter-carried" />이월만 보기</label>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-input border border-line px-3 text-sm"><input type="checkbox" checked={filters.hasAttach === '1'} onChange={(e) => setFilters((f) => ({ ...f, hasAttach: e.target.checked ? '1' : '' }))} data-testid="filter-attach" /><Paperclip className="size-3.5 text-sky-700" />첨부 있음</label>
          {/* #1164: 영업 출처 업무 중 현장설명회·미팅 일정이 없는 것만 — 영업 공간을 쓰는 사람에게만(주소로 들어온 경우는 누구에게나) */}
          {((sess.spaces ?? []).includes('sales') || filters.noSchedule === '1') && (
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-input border border-line px-3 text-sm"><input type="checkbox" checked={filters.noSchedule === '1'} onChange={(e) => setFilters((f) => ({ ...f, noSchedule: e.target.checked ? '1' : '' }))} data-testid="filter-no-schedule" /><CalendarPlus className="size-3.5 text-amber-700" />일정 없음(영업)</label>
          )}
          {/* 점검 2단계: 점검에서 만든 보완 요청 업무만 — 점검을 하는 사람(점검하기 권한)에게만 보이고, 주소로 들어온 경우에는 누구에게나 */}
          {((sess.menus?.check_run ?? 'none') !== 'none' || filters.tag === FOLLOWUP_TAG) && (
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-input border border-line px-3 text-sm"><input type="checkbox" checked={filters.tag === FOLLOWUP_TAG} onChange={(e) => setFilters((f) => ({ ...f, tag: e.target.checked ? FOLLOWUP_TAG : '' }))} data-testid="filter-check" /><ClipboardCheck className="size-3.5 text-brand-700" />점검 보완만</label>)}
        </div>
      )}
      {error ? <ErrorBox error={error} retry={reload} /> : loading && !data ? <Skeleton /> : (
        <>
          {mode === 'list' && projectId && adding && <div className="overflow-hidden rounded-card border border-line bg-white shadow-card"><InlineAddTask autoFocus projectId={projectId} onEscape={() => setAdding(false)} /></div>}
          {selOn && <BulkBar ids={[...sel]} tasks={tasks} onClear={exitSel} onDone={(action, done) => {
            // V14 40번: 완료·삭제 뒤에는 선택 모드를 끝내고(남아 있으면 다음 터치가 "선택"으로 먹힘), 지운 업무의 상세 패널은 닫는다
            if (action === 'patch') setSel(new Set()); else exitSel();
            if (action === 'delete' && panelId && done.includes(panelId)) closePanel();
            reload(); broadcastRefresh();
          }} />}
          {/* #219: 팀 칩을 고른 화면의 '업무 추가' 줄 = 그 팀 업무 */}
          <AddTeamCtx.Provider value={filters.teamId || null}><TeamPeopleCtx.Provider value={roster.scope}><SearchCtx.Provider value={sq}><SelectCtx.Provider value={mode === 'list' || mode === 'board' ? selCtx : null}><UpCtx.Provider value={mode === 'list' ? up : NO_UP}>{/* 대표 12/30: 줄의 '상위 부서에 요청' 표시는 목록에서만(보드·일정표는 그대로) */}
          {/* 대표 12/04 확정 B: '내가 요청한 업무' 맨 위 — 검토할 것 · 최근 완료(바로 끝낸 것) */}
          {mode === 'list' && !projectId && curView === 'requested' && <ReviewBox onOpen={openTask} />}
          {mode === 'list' && (projectId ? <SectionedList projectId={projectId} sections={sections} tasks={tasks} onPatch={onPatch} reloadSections={sectionsApi.reload} reloadTasks={reload} />
            : curView === 'done' ? <DoneArchive up={filters.assigneeId ? NO_UP : up} people={groupPeople} thisMonth={tasks} filterQs={new URLSearchParams(Object.entries({ assigneeId: filters.assigneeId, teamId: filters.teamId, projectId: fixed?.projectId }).filter(([, v]) => v) as [string, string][]).toString()} onPatch={onPatch} />
            : <GroupedTasks tasks={tasks} group={group} view={curView} assigneeFilter={filters.assigneeId || null} onPatch={onPatch} onAcked={reload}
                people={groupPeople} up={up} teamPicked={!!filters.teamId} sortBy={sortBy} onSort={pickSort} onReorder={reorder} teams={teamList.data?.teams ?? []}
                top={adding ? <InlineAddTask key={addKey} autoFocus defaultAssignee={filters.assigneeId || undefined} onEscape={() => setAdding(false)} placeholder="업무 이름 입력 후 Enter — 저장하고 다음 줄, Esc 로 끝내기" /> : null} />)}
          {mode === 'board' && projectId && (
            <div className="flex items-center gap-2 text-sm text-ink-2">열 기준
              <select className="h-8 rounded-input border border-line bg-white px-2 text-sm" value={boardBy} onChange={(e) => setBoardBy(e.target.value as any)} aria-label="보드 열 기준">
                <option value="status">상태</option><option value="section">섹션</option>
              </select>
            </div>
          )}
          {mode === 'board' && (boardBy === 'section' && projectId ? <SectionBoard sections={sections} tasks={tasks} onPatch={onPatch} /> : <BoardView tasks={tasks} onPatch={onPatch} />)}
          </UpCtx.Provider></SelectCtx.Provider></SearchCtx.Provider></TeamPeopleCtx.Provider></AddTeamCtx.Provider>
          {/* V14 20번: 처음 쓰는 사람에게 "선택" 안내 (목록 아래 — 늦게 떠도 행이 밀리지 않게) */}
          {!selOn && selTip && (mode === 'list' || mode === 'board') && (
            <p className="mt-2 flex items-center gap-2 rounded-input border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-800" data-testid="select-tip">
              <span className="flex-1">여러 업무를 한 번에 옮기거나 지우려면 위의 <b>선택</b>을 누르세요. PC 는 행에 마우스를 올리면 체크칸, 휴대폰은 행을 길게 누르면 선택됩니다.</span>
              <button className="shrink-0 text-xs underline" onClick={() => { setSelTip(false); try { localStorage.setItem('wos_sel_tip', '1'); } catch {} }}>알겠어요</button>
            </p>
          )}

          {mode === 'calendar' && <CalendarView tasks={tasks} onPatch={onPatch} />}
          {mode === 'timeline' && <TimelineView tasks={tasks} onPatch={onPatch} />}
        </>
      )}
    </div>
    </FreezeWhile>
    </div>
    {exportOpen && <ExportTasks qs={qs} onClose={() => setExportOpen(false)} />}
    <TeamPeopleCtx.Provider value={roster.scope}><QuickAddTask open={quickOpen} onClose={() => setQuickOpen(false)} defaults={{ projectId, assigneeId: filters.assigneeId || undefined, teamId: filters.teamId || undefined }} onCreated={() => { setQuickOpen(false); reload(); }} /></TeamPeopleCtx.Provider>
    {fu.node}{rs.node}
    {panelId && (
      <aside className="fixed inset-0 z-40 animate-slide-in overflow-y-auto bg-white shadow-pop sm:inset-y-0 sm:left-auto sm:right-0 sm:w-[min(560px,100vw-240px)] sm:border-l sm:border-line" data-testid="task-panel" aria-label="업무 상세 패널">
        <TaskDetail key={panelId} id={panelId} inPanel onClose={closePanel} />
      </aside>
    )}
    </OpenTaskCtx.Provider>
  );
}

/** 대표 10/24: 내 몫 완료 응답을 목록에 바로(내 칩 ✓ · k/n) — 마지막 사람이면 업무 상태까지 */
function withPart(x: Task, r: { part?: string; status?: string }, uid: string): Task {
  if (r.part) { // 업무 상태는 서버 그대로(밀어서·칩으로 '완료'를 눌러도 다른 담당자가 남았으면 목록에 남음)
    const done = r.part === 'done';
    const y = { ...x, ...(r.status ? { status: r.status as TaskStatus, completed_at: r.status === 'done' ? x.completed_at : null } : {}) };
    return y.assignee_id === uid ? { ...y, assignee_done: done } : { ...y, co_assignees: coOf(y).map((c) => (c.id === uid ? { ...c, done } : c)) };
  }
  if (r.status && r.status !== x.status) return { ...x, status: r.status as TaskStatus, ...(r.status === 'done' ? { completed_at: new Date().toISOString() } : {}) };
  return x;
}

function snake(b: Record<string, unknown>) {
  const m: Record<string, string> = { dueDate: 'due_date', startDate: 'start_date', assigneeId: 'assignee_id', sectionId: 'section_id', sortOrder: 'sort_order' };
  return Object.fromEntries(Object.entries(b).map(([k, v]) => [m[k] ?? k, v]));
}

/** 미팅 시각: 오늘이면 시:분, 아니면 월/일 시:분 (서울) */
function meetingWhen(iso: string) {
  const d = new Date(iso);
  const ymd = (x: Date) => dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(x);
  const hm = dtf('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  const day = ymd(d);
  return day === ymd(new Date()) ? hm : `${Number(day.slice(5, 7))}/${Number(day.slice(8))} ${hm}`;
}

function Meta({ t, compact, onPatch, collab }: { t: Task; compact?: boolean; onPatch?: (t: Task, b: any) => any; collab?: boolean }) {
  const salesOn = (useSession().spaces ?? []).includes('sales'); // #1164 '일정 없음' 배지는 영업 공간을 쓰는 사람에게만
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-ink-2">
      {/* 로컬 검수 10/17: 휴대폰 둘째 줄은 상태·연장 요청·열람·첨부·경고만, 프로젝트·하위·체크리스트·댓글 수는 숨김(상세에 있음). 2차: 그래도 넘치면 잘리지 않게 줄바꿈 */}
      {/* V11 1번: 휴대폰은 제목 아래 줄에 상태 칩(누르면 바로 변경) — PC 는 상태 열 */}
      {onPatch && <span className="inline-flex shrink-0 items-center lg:hidden"><StatusChip t={t} onPatch={onPatch} plain={collab} /></span>}
      {/* V32 4: 연장 요청 대기(요청자가 목록에서 바로 알아봄). 로컬 검수 10/17: 휴대폰 둘째 줄이 넘치면 잘리므로 상태 칩 바로 다음·짧게("연장→10/20") */}
      {t.ext_pending && <span className="max-w-full shrink-0 truncate rounded-full bg-amber-100 px-1.5 text-[12px] font-semibold text-amber-900" title={`${t.ext_pending.byName}: ${t.ext_pending.reason}`} data-testid="ext-chip">연장<span className="max-lg:hidden"> 요청</span> → {Number(t.ext_pending.to.slice(5, 7))}/{Number(t.ext_pending.to.slice(8))}</span>}
      {/* 381차(로컬 11/07 운영 확인 — #1017 '본사' 표기 39곳 남음): 팀 칩(본사·운영팀 등)도 줄에서 뺌 — 팀은 상세·팀 필터에 있음 */}
      {(t.collab_teams?.length ?? 0) > 0 && <span className="inline-flex min-w-0 max-w-[8rem] truncate rounded-full bg-slate-100 px-1.5 text-[12px] font-medium text-ink-2 max-lg:hidden" title={`함께하는 부서: ${t.collab_teams!.join(', ')}`} data-testid="collab-chip">+{t.collab_teams![0]}{t.collab_teams!.length > 1 ? ` 외 ${t.collab_teams!.length - 1}` : ''}</span>}
      {/* 검수(10/16): 휴대폰 둘째 줄은 상태·진행·경고만 — 요청자→담당·소속·브랜드·반복·일괄·연장 횟수는 숨김(오른쪽 아바타·상세에 있음) */}
      {/* 380차 #1017: 요청 ○○·본사(소속)·프로젝트(웹사이트 문의)·사업(다짐·하이링크) 표기는 줄에서 뺌 — 상세에 있음 */}
      {/* 308차 #866: 공동 업무 줄은 요청자 칸 대신 — 남이 요청했으면 '요청 이름' 한 마디(내가 요청했으면 안 보임) · 소속 이름(본사)은 뺌 */}
      {/* 395차 #1020(대표 11/08 '할 일 개수는 뺍니다 · 댓글과 첨부 표시만'): 업무 줄의 '할 일 n/m'(체크리스트)·하위 업무 n/m 칩은 뺌 — 개수는 상세에 */}
      {t.comment_count > 0 && <span className="inline-flex items-center max-lg:hidden gap-0.5 tabular-nums" title="댓글"><MessageSquare className="size-3.5" />{t.comment_count}</span>}
      {/* V35 1: 첨부는 파란 칩으로 눈에 띄게, 고객에게 보냄 = 초록 · 고객이 열어 봄 = 진한 초록 */}
      {/* 대표 11/26 겹침 금지: 칩은 칸보다 넓어지지 않게(max-w-full) 하고 글자는 말줄임 — 옆 마감 칸 위로 넘쳐 그려지지 않게 */}
      {/* 330차(대표 11/02 15:2x): 개수 대신 종류 — 'PDF' · 'HWP 2 · PDF 1'(휴대폰 폭에서도 줄 바꿈 없이) */}
      {t.attachment_count > 0 && <span className="inline-flex min-w-0 max-w-full shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-sky-100 px-1.5 text-[12px] font-semibold tabular-nums text-sky-800" title={`첨부 ${t.attachment_count}개${t.attachment_kinds?.length ? ` · ${attKindSummaryCounts(t.attachment_kinds)}` : ''}`} data-testid="att-chip" data-att-count={t.attachment_count}><Paperclip className="size-3 shrink-0" /><span className="min-w-0 truncate">{t.attachment_kinds?.length ? attKindSummaryCounts(t.attachment_kinds) : t.attachment_count}</span></span>}
      {t.share_state && <span className={cx('max-w-full shrink-0 truncate rounded-full px-1.5 text-[12px] font-semibold', t.share_state === 'opened' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700')} title={t.share_state === 'opened' ? '고객이 자료를 열어 봄' : '고객에게 자료를 보냄'} data-testid="share-chip">{t.share_state === 'opened' ? '열람' : '보냄'}</span>}
      {!!t.photo_required && <span className={cx('inline-flex items-center gap-0.5 tabular-nums', (t.photo_count ?? 0) >= t.photo_required ? 'text-green-600' : 'text-amber-700')} title="완료 증빙 사진"><Camera className="size-3.5" />{t.photo_count ?? 0}/{t.photo_required}</span>}
      {t.recurrence_rule && <span title="반복 업무" className="max-lg:hidden"><Repeat className="size-3.5" /></span>}
      {!collab && t.batch && t.batch.total > 1 && <span className="max-lg:hidden rounded-full bg-violet-50 px-1.5 text-[12px] font-medium text-violet-700" title="담당자별로 같이 만든 업무 — 완료/전체" data-batch>일괄 {t.batch.total}건 · {t.batch.done}/{t.batch.total}</span>}
      {t.blocked_by_count > 0 && <span className="max-w-full shrink-0 truncate font-medium text-amber-700">선행 대기 {t.blocked_by_count}</span>}
      {/* V37 8: 연결 미팅 일정 📍장소·시간 (장소는 일정에 한 번만) */}
      {t.meeting && <span className="inline-flex min-w-0 max-w-[12rem] shrink items-center gap-0.5 overflow-hidden rounded-full bg-rose-50 px-1.5 text-[12px] font-medium text-rose-800" title={`미팅 ${t.meeting.location} · ${meetingWhen(t.meeting.start)}`} data-testid="meeting-chip"><MapPin className="size-3 shrink-0" aria-hidden /><span className="min-w-0 truncate">{t.meeting.location}</span><span className="min-w-0 shrink-[0.1] truncate tabular-nums">· {meetingWhen(t.meeting.start)}</span></span>}{/* 대표 11/26 겹침 금지: 칸이 아주 좁으면 장소 먼저, 그다음 시각도 … 로 — 칩 밖으로 넘치지 않음 */}
      {t.needs_schedule && salesOn && <span className="inline-flex min-w-0 max-w-full shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-amber-100 px-1.5 text-[12px] font-semibold text-amber-900" title={t.needs_schedule === 'meeting' ? '현장설명회 없음 — 필요하면 미팅 일정을 잡아 주세요' : '현장설명회·미팅 일정을 잡아 주세요'} data-testid="no-schedule-chip"><CalendarPlus className="size-3 shrink-0" aria-hidden /><span className="min-w-0 truncate">일정 없음</span></span>}
      {!t.ext_pending && !!t.due_extend_count && <span className="max-lg:hidden max-w-full shrink-0 truncate rounded-full bg-slate-100 px-1.5 text-[12px] font-medium text-ink-2" data-testid="ext-count">연장 {t.due_extend_count}회</span>}
    </span>
  );
}

/** #508(대표 10/23): 완료하면 목록에서 바로 빼고 묶음 맨 아래 접힌 '완료됨 n건' — 되돌리기는 거기서. 이 화면에서 완료한 업무의 바로 전 상태 */
const PREV_STATUS = new Map<string, TaskStatus>();
/** 되돌릴 상태: 이 화면에서 완료했으면 그 전 상태, 아니면 서버 활동 기록의 완료 직전 상태(진행 전·진행 중·보류만), 모르면 진행 중 */
const undoTo = (t: Task): TaskStatus => PREV_STATUS.get(t.id) ?? (t.prev_status === 'todo' || t.prev_status === 'in_progress' || t.prev_status === 'on_hold' ? t.prev_status : 'in_progress');
/** 안내 [완료됨 보기] → 그 업무가 든 '완료됨'을 펼치고 그 자리로(id 없으면 모두 펼침) */
export const openDoneFold = (id?: string) => window.dispatchEvent(new CustomEvent('wos-done-open', { detail: { id } }));
const toastDone = (id: string) => { toast.ok('완료로 옮겼습니다', { label: '완료 보기', run: () => openDoneFold(id) }); maybeAskReview(); }; // 334차: 완료는 목록에 안 남고 '완료' 칩에서 · 로컬 37번: 앱 안 평점 요청(앱·조건 맞을 때만)
const seoulDay = (iso?: string | null) => (iso ? dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(iso)) : '');
const doneWhen = (iso?: string | null) => { const d = seoulDay(iso); if (!d) return ''; return d === todayStr() ? dtf('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso!)) : `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`; };
/** 묶음 맨 아래 접힌 '완료됨 n건 (오늘 a · 이번 주 n)' — 줄마다 [되돌리기](담당자만), [완료 전체 보기 →]. 펼침은 이 기기에 기억 */
function DoneFold({ tasks, onPatch }: { tasks: Task[]; onPatch: (t: Task, b: any) => any }) {
  const { user } = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const ids = tasks.map((t) => t.id).join(',');
  useEffect(() => { try { if (localStorage.getItem('wos_done_fold') === '1' || new URLSearchParams(location.search).get('openDone') === '1') setOpen(true); } catch {} }, []);
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (id && !ids.split(',').includes(id)) return;
      setOpen(true);
      if (id) setTimeout(() => ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
    };
    window.addEventListener('wos-done-open', on); return () => window.removeEventListener('wos-done-open', on);
  }, [ids]);
  if (!tasks.length) return null;
  const toggle = () => setOpen((v) => { try { localStorage.setItem('wos_done_fold', v ? '0' : '1'); } catch {} return !v; });
  const nToday = tasks.filter((t) => seoulDay(t.completed_at) === todayStr()).length;
  const sorted = [...tasks].sort((a, b) => String(b.completed_at ?? '').localeCompare(String(a.completed_at ?? '')));
  return (
    <div ref={ref} className="mt-1" data-testid="done-fold">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex min-h-9 items-center gap-1.5 px-2 text-xs font-medium text-ink-2 hover:text-ink" data-testid="done-fold-toggle">
        <ChevronDown className={cx('size-3.5 transition-transform', !open && '-rotate-90')} /><CircleCheck className="size-3.5 text-green-600" />완료됨 {tasks.length}건
        <span className="font-normal text-ink-3">(오늘 {nToday} · 이번 주 {tasks.length})</span>
      </button>
      {open && (
        <ul className="divide-y divide-line overflow-hidden rounded-input border border-line bg-white" data-testid="done-fold-list">
          {sorted.map((t) => {
            const back = undoTo(t);
            return (
              <li key={t.id} className="flex min-h-[44px] min-w-0 items-center gap-2 px-3 py-1" data-testid="done-fold-row" data-done-id={t.id}>
                <CircleCheck className="size-4 shrink-0 text-green-600" aria-hidden />
                <TaskLink id={t.id} className="min-w-0 flex-1 truncate text-sm text-ink-2 hover:text-accent-600 hover:underline">{t.title}</TaskLink>
                <span className="shrink-0 text-xs tabular-nums text-ink-3" title="완료한 때">{doneWhen(t.completed_at)}</span>
                {canSetStatus(t, user.id, back) && <Button size="sm" variant="secondary" data-testid="done-fold-undo" onClick={async () => {
                  const r = await onPatch(t, { status: back }); if (r === false) return;
                  PREV_STATUS.delete(t.id);
                  // #508 후속(로컬 10/23): 완료 때 자동으로 생긴 다음 회차·리드 후속 업무 — 손대지 않은 것은 서버가 같이 지움, 손댄 것은 그대로 두고 [열기]
                  const removed: { id: string }[] = r?.autoRemoved ?? []; const kept: { id: string; title: string }[] = r?.autoKept ?? [];
                  const tail = kept.length ? ' · 다음 회차/후속 업무는 그대로 두었습니다' : removed.length ? ` · 완료 때 자동으로 만든 다음 업무 ${removed.length}건도 지웠습니다` : '';
                  toast.ok(`되돌렸습니다 — ${STATUS_LABEL[back]}${tail}`, kept.length ? { label: '열기', run: () => window.dispatchEvent(new CustomEvent(PANEL_SWAP_EVENT, { detail: kept[0].id })) } : undefined);
                }}>되돌리기</Button>}
              </li>
            );
          })}
          <li className="flex justify-end px-3 py-1.5"><Link href="/tasks?view=done" className="text-xs font-medium text-accent-600 hover:underline" data-testid="done-fold-all">완료 전체 보기</Link></li>
        </ul>
      )}
    </div>
  );
}

/** V14 50(대표 결정): 상태는 담당자만(없으면 요청자·만든 사람). 검토 중인 업무의 승인·반려는 검토 담당자(요청자)만 — 서버와 같은 규칙 */
export function canSetStatus(t: Task, uid: string, to: TaskStatus, role?: string) {
  if (to === t.status) return true;
  const owner = t.assignee_id ?? t.requested_by ?? t.created_by;
  // 점검 2026-10-16 ②: [검토] 업무는 "완료"(= 원 업무 승인)만
  if ((t as Task & { review_of?: string | null }).review_of) return to === 'done' && owner === uid;
  const reviewer = t.requested_by && t.requested_by !== t.assignee_id ? t.requested_by : null;
  const mine = owner === uid || (multiOf(t) && coOf(t).some((c) => c.id === uid)); // 대표 10/24: 담당자가 여럿이면 모두 같은 무게
  // 검토 중: 검토 담당자는 승인(완료)·반려(진행 중), 담당자는 검토 요청 취소(진행 중)만
  // 393차 + 대표 11/18: 검토를 기다리는 중에도 담당자가 바로 완료(서버 updateTask 와 같은 기준 — 결재선 업무만 예외)
  const optional = !(t as Task & { approval_line_id?: string | null }).approval_line_id;
  if (t.status === 'review' && reviewer) return (reviewer === uid && (to === 'done' || to === 'in_progress')) || (mine && (to === 'in_progress' || (to === 'done' && optional)));
  // 334차(대표 11/02 16:4x): 요청자·관리자급(현장 관리자 이상)은 [완료]만은 담당자가 아니어도(남은 몫은 서버가 기록·알림) — 팀장·부서장은 상세 화면(서버 권한 perms.finish)에서
  if (to === 'done' && t.status !== 'review' && (t.requested_by === uid || (!!role && (ROLE_RANK[role as Role] ?? 0) >= ROLE_RANK.site_manager))) return true;
  return mine;
}
const NOT_MINE = '상태는 담당자만 바꿀 수 있어요 (검토 중인 업무는 검토 담당자만 승인·반려)';
/** 진행 전 업무는 담당자 확인 여부를 뒤에 — V14 43번: "확인 완료"가 "완료"와 헷갈려 "진행 전 · 확인함/확인 전" */
export function statusText(t: Task) {
  if (t.status === 'todo' && t.assignee_id) return `진행 전 · ${t.assignee_ack_at ? '확인함' : '확인 전'}`;
  return STATUS_LABEL[t.status];
}
/** 원형 완료 체크: 결재선 업무만 "결재 올리기", 아니면 완료(대표 11/18: 검토는 완료의 조건이 아님). 완료 상태에서 누르면 다시 진행 중 */
function nextStatusOnCheck(t: Task, _role: string): TaskStatus {
  if (t.status === 'done') return 'in_progress';
  if (t.status === 'review') return 'done';
  if (t.approval_line_id) return 'review';
  return 'done';
}
/**
 * 대표 12/04 '업무에서 표기를 다르게' — 업무 줄 작은 표시(글자 칩은 줄당 최대 2개, 휴대폰은 아이콘만, 겹침 금지):
 *  ① 검토 필수(끝나기 전까지) ② 요청 방향: 본사 → 현장 '본사 요청'(본사 사람에게는 흔한 일이라 숨김) · 현장 → 본사 '본사에 요청' ③ 부서·팀만 보는 업무 = 자물쇠(아이콘만).
 * tight: 입찰 칩 등으로 이미 칩이 많은 줄은 아이콘만.
 */
function RowMarks({ t, tight }: { t: any; tight?: boolean }) {
  const { user } = useSession();
  const hq = useHqSet();
  const from = t.requested_by ?? t.created_by;
  const dir = !hq.size || !from || !t.assignee_id || from === t.assignee_id ? null
    : hq.has(from) && !hq.has(t.assignee_id) ? (hq.has(user.id) ? null : 'down')
    : !hq.has(from) && hq.has(t.assignee_id) ? 'up' : null;
  // 대표 12/30 '상위 부서에 업무를 요청하게끔은 되어 있어야': 위 사람이 본사 사람 목록에 없는 경우(위 부서 구성원 등)에도 아래 직원 화면에서는 요청 방향을 보여 줌 — '본사에 요청'과 같은 칩
  const up = useContext(UpCtx);
  //   요청자가 본사 사람이면 표시하지 않음 — 팀 구성원이기도 한 대표·본사 겸직자가 본사 동료에게 맡긴 업무가 '위로 올린 요청'처럼 보이지 않게
  const upAsk = !dir && up.size > 0 && !!from && !!t.assignee_id && from !== t.assignee_id && up.has(t.assignee_id) && !up.has(from) && !hq.has(from);
  const review = !!t.review_required && !t.approval_line_id && t.status !== 'done';
  const lock = t.share === 'team';
  if (!dir && !upAsk && !review && !lock) return null;
  const chip = 'inline-flex h-[18px] shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[12px] font-medium';
  const txt = tight ? 'sr-only' : 'max-sm:sr-only';
  return (
    <>
      {review && <span className={cx(chip, 'bg-amber-50 text-amber-800')} data-testid="row-mark-review" title="검토 필수 — 담당자가 끝내면 요청자가 확인해야 완료됩니다"><ShieldCheck className="size-3 shrink-0" aria-hidden /><span className={txt}>검토 필수</span></span>}
      {dir === 'down' && <span className={cx(chip, 'bg-slate-100 text-ink-2')} data-testid="row-mark-dir" data-dir="down" title="본사에서 요청한 업무"><Building2 className="size-3 shrink-0" aria-hidden /><span className={txt}>본사 요청</span></span>}
      {dir === 'up' && <span className={cx(chip, 'bg-sky-50 text-sky-800')} data-testid="row-mark-dir" data-dir="up" title="현장에서 본사에 요청한 업무"><CornerUpRight className="size-3 shrink-0" aria-hidden /><span className={txt}>본사에 요청</span></span>}
      {upAsk && <span className={cx(chip, 'bg-sky-50 text-sky-800')} data-testid="row-mark-dir" data-dir="up" title="상위 부서에 요청한 업무"><CornerUpRight className="size-3 shrink-0" aria-hidden /><span className={txt}>상위 부서에 요청</span></span>}
      {lock && <span className="inline-flex shrink-0 text-ink-3" data-testid="row-mark-lock" title="부서·팀만 보는 업무"><Lock className="size-3" aria-hidden /><span className="sr-only">부서·팀만 보는 업무</span></span>}
    </>
  );
}
function TypeIcon({ t }: { t: Task }) {
  if (t.task_type === 'milestone') return <span title="마일스톤"><Diamond className="size-3.5 shrink-0 fill-violet-500 text-violet-500" /></span>;
  if (t.task_type === 'approval') return <span title="결재 업무"><Stamp className="size-3.5 shrink-0 text-amber-600" /></span>;
  if (t.task_type === 'inspection') return <span title="점검 업무"><Camera className="size-3.5 shrink-0 text-sky-600" /></span>;
  return null;
}
/** V14 43번 상태 칩 색: 진행 전 회색·진행 중 파랑·검토 요청 주황·보류 노랑·완료 초록 */
const CHIP_TONE: Record<TaskStatus, string> = {
  todo: 'border-slate-300 bg-white text-slate-700', in_progress: 'border-blue-300 bg-blue-50 text-blue-700', review: 'border-orange-300 bg-orange-50 text-orange-700',
  on_hold: 'border-yellow-300 bg-yellow-50 text-yellow-800', done: 'border-green-300 bg-green-50 text-green-700',
};
const CHIP_DOT: Record<TaskStatus, string> = { todo: 'bg-slate-400', in_progress: 'bg-blue-500', review: 'bg-orange-500', on_hold: 'bg-yellow-500', done: 'bg-green-500' };
let tipClaimed = false; // 한 화면에 말풍선은 하나만
/**
 * V11 1번·V14 43번: 상태 칩 = 누르는 버튼(테두리 알약 + ▾, 터치 44px, 눌림 효과) — 누르면 메뉴 맨 위 [✓ 완료](결재가 필요하면 [검토 요청]) 다음 나머지 상태.
 * 바꿀 수 없는 사람에게는 ▾ 없는 평평한 표시 + 자물쇠(누르면 이유 안내). 처음 3번은 "눌러서 상태 바꾸기" 말풍선(칩 오른쪽 — 제목을 가리지 않게).
 */
function StatusChip({ t, onPatch, plain }: { t: Task; onPatch: (t: Task, b: any) => any; plain?: boolean }) {
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const quick = nextStatusOnCheck(t, user.role); // 완료(또는 검토 요청, 완료 상태면 다시 진행 중)
  const can = STATUSES.some((s) => s !== t.status && canSetStatus(t, user.id, s, user.role));
  const ack = t.status === 'todo' && t.assignee_id ? (t.assignee_ack_at ? '확인함' : '확인 전') : null;
  // 대표 10/24: 담당자가 여럿이면 [완료] = 내 몫 완료 — 내 몫을 끝냈으면 '내 몫 완료 · k/n'(흐리게, 누르면 취소), 모두 끝나면 업무 완료
  const parts = partsOf(t); const multi = parts.length > 1;
  const mine = multi ? parts.find((p) => p.id === user.id) : undefined;
  const k = parts.filter((p) => p.done).length;
  const [partDone, setPartDone] = useState(!!mine?.done);
  useEffect(() => { setPartDone(!!mine?.done); }, [mine?.done]);
  const coMode = !!mine && partDone && t.status !== 'done' && t.status !== 'review';
  // 365차 #989: 자격자(요청자·현장 관리자 이상 — 부서장·팀장은 상세에서)의 [완료] = 바로 업무 완료(남은 담당 확인 창)
  const finisher = (t.requested_by ?? (t as Task & { created_by?: string }).created_by) === user.id || (ROLE_RANK[user.role as Role] ?? 0) >= ROLE_RANK.site_manager;
  useEffect(() => {
    if (!can || tipClaimed) return;
    try { const n = Number(localStorage.getItem('wos_status_tip') ?? 0); if (n < 3) { tipClaimed = true; setTip(true); localStorage.setItem('wos_status_tip', String(n + 1)); } } catch {}
    return () => { tipClaimed = false; };
  }, [can]);
  async function go(s: TaskStatus) {
    setOpen(false); setTip(false);
    if (s === t.status) return;
    if (mine && s === 'done' && finisher && t.status !== 'review') { // #989 자격자 = 남은 몫까지 업무 완료
      if (!confirmFinishAll(parts.filter((p) => !p.done && p.id !== user.id))) return;
      const ok = await onPatch(t, { status: 'done', finish: true });
      if (ok !== false) toastDone(t.id);
      return;
    }
    if (mine && (s === 'done' || s === 'review') && t.status !== 'review') { // 내 몫 완료(마지막 사람이면 업무 완료)
      setPartDone(true);
      const r = await onPatch(t, { myPart: 'done' });
      if (r === false) setPartDone(false); else if (r?.part) toast.ok(partMsg(r)); else toastDone(t.id);
      return;
    }
    const before = t.status;
    const ok = await onPatch(t, { status: s });
    if (ok !== false && s === 'done') toastDone(t.id); // #508 되돌리기는 '완료됨'에서
    else if (ok !== false && s === quick) toast.ok(s === 'review' ? '검토를 요청했습니다' : '다시 진행 중으로 바꿨습니다', { label: '되돌리기', run: () => onPatch({ ...t, status: s, version: t.version + 1 }, { status: before }) });
  }
  // 휴대폰은 "확인 전"만(검수 10/16). 로컬 검수 10/19: PC 목록 상태 칸(112px)에 '진행 전 · 확인함'이 넘쳐 마감일과 겹침 → '확인함'은 넓은 화면(2xl)에서만 글자, 그 밖에는 툴팁
  // 대표 10/22(#427): PC 에서 '진행 전 · 확인 전'도 마감일 달력 아이콘 위로 넘쳤다 → PC 는 2xl 이상에서만 글자, 그 밖에는 빨간 점 + 툴팁(휴대폰은 그대로 글자)
  // 308차 #866(대표 '표기를 통합해서 깔끔하게'): 공동 업무 줄은 상태만(몫 완료 수·확인함은 사람 칸 얼굴로)
  const sub = ack && !plain && <span className={cx('text-[12px] font-normal', ack === '확인 전' ? 'text-red-600 lg:hidden 2xl:inline' : 'hidden text-ink-3 2xl:inline')}>· {ack}</span>;
  if (coMode) return (
    <button type="button" onClick={async (e) => { e.stopPropagation(); setPartDone(false);
        const r = await onPatch(t, { myPart: 'open' });
        if (r === false) setPartDone(true); else toast.ok('내 몫 완료를 취소했습니다'); }}
      onPointerDown={(e) => e.stopPropagation()} aria-pressed aria-label={`${t.title} 내 몫 완료 ${k}/${parts.length} — 누르면 취소`} title={`내 몫 완료 — 담당 ${parts.length}명 중 ${k}명 완료, 모두 끝나면 업무 완료`} data-testid="row-part-chip" data-done="1"
      className="hit inline-flex h-6 min-w-0 items-center gap-1 whitespace-nowrap rounded-full border border-green-200 bg-green-50/60 px-1.5 text-[12px] font-semibold text-green-800/80 transition active:scale-95 lg:h-7 lg:text-[12px]">
      <Check className="size-3 shrink-0" aria-hidden />내 몫 완료{!plain && <> · {k}/{parts.length}</>}
    </button>
  );
  if (!can) return (
    <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); toast.info(NOT_MINE); }} onPointerDown={(e) => e.stopPropagation()} aria-label={`${t.title} 상태: ${statusText(t)} (담당자만 변경)`} title={statusText(t)} data-testid="row-status-locked"
      className="inline-flex h-8 min-w-0 items-center gap-1 whitespace-nowrap px-1 text-[12px] font-medium text-ink-2">
      <span className={cx('size-1.5 shrink-0 rounded-full', CHIP_DOT[t.status])} aria-hidden />{STATUS_LABEL[t.status]}{sub}<Lock className="size-3 shrink-0 text-ink-3" aria-hidden />
    </span>
  );
  return (
    <span className="relative inline-flex min-w-0">
      <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setTip(false); setOpen(true); }} onPointerDown={(e) => e.stopPropagation()} aria-haspopup="dialog" aria-label={`${t.title} 상태: ${statusText(t)}`} title={statusText(t)} data-testid="row-status-chip"
        // 대표(10/16): 휴대폰에서 상태 버튼이 너무 큼 → 보이는 크기 24px·글자 11px(누르는 범위는 hit 로 44px 유지)
        className={cx('hit inline-flex h-6 min-w-0 items-center gap-1 whitespace-nowrap rounded-full border pl-1.5 pr-1 text-[12px] font-semibold transition active:scale-95 lg:h-7 lg:text-[12px]', CHIP_TONE[t.status])}>
        <span className={cx('size-1.5 shrink-0 rounded-full', ack === '확인 전' && !plain ? 'bg-red-500' : CHIP_DOT[t.status])} aria-hidden />{STATUS_LABEL[t.status]}{multi && !plain && t.status !== 'done' && <span className="font-normal tabular-nums opacity-80" data-testid="row-parts">· {k}/{parts.length}</span>}{sub}<ChevronDown className="size-3 shrink-0 opacity-70" aria-hidden />
      </button>
      {tip && <span className="pointer-events-none absolute left-full top-1/2 z-10 ml-2 -translate-y-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-[12px] text-white shadow-pop after:absolute after:right-full after:top-1/2 after:-translate-y-1/2 after:border-4 after:border-transparent after:border-r-ink" data-testid="status-tip">눌러서 상태 바꾸기</span>}
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} title="상태 바꾸기" width={200}>
        {canSetStatus(t, user.id, quick, user.role) && quick !== t.status && (
          <button type="button" onClick={() => go(quick)} data-testid="status-quick"
            className="mb-1 flex w-full items-center gap-2 rounded-input bg-green-50 px-2.5 py-2 text-left text-sm font-bold text-green-800 hover:bg-green-100">
            <Check className="size-4" />{mine && quick !== 'in_progress' && t.status !== 'review' ? '완료' : quick === 'done' ? '완료' : quick === 'review' ? '검토 요청' : '다시 진행 중'}
          </button>
        )}
        {(['in_progress', 'todo', 'review', 'on_hold', 'done'] as TaskStatus[]).filter((s) => s !== quick).map((s) => (
          <button key={s} type="button" disabled={!canSetStatus(t, user.id, s, user.role)} onClick={() => go(s)} aria-pressed={s === t.status}
            className="flex w-full items-center gap-2 rounded-input px-2.5 py-1.5 text-left text-sm hover:bg-slate-50 disabled:opacity-40">
            <span className={cx('size-2 rounded-full', CHIP_DOT[s])} />{STATUS_LABEL[s]}{s === t.status && <Check className="ml-auto size-3.5 text-accent-600" />}
          </button>
        ))}
      </Popover>
    </span>
  );
}
/** 마감일 칩 + 그 위의 투명 날짜 입력 (눌러서 바로 변경) */
function DueEdit({ t, onPatch }: { t: Task; onPatch: (t: Task, b: any) => void }) {
  const { user } = useSession();
  const [ext, setExt] = useState<string | null | false>(false); const [extT, setExtT] = useState<string | null | undefined>(undefined);
  const ownerDue = user.role === 'owner'; // 365차 #988: 대표는 요청자가 아니어도 바로(사유 창)
  const ex = extendRole(t, user.id, ownerDue);
  const requester = (t.requested_by ?? (t as Task & { created_by?: string }).created_by) === user.id;
  // V32 4: 담당자가 마감을 뒤로 미루면 바로 바꾸지 않고 연장 요청 창(사유 필수)으로 · #988 대표(요청자 아님)는 마감 바꾸기 = 사유 창(바로 반영)
  // 로컬 11/27 18번(대표 '마감일자 고르고 시간 선택하는게 없네요'): 목록 마감 칩에서도 시각 — 날짜와 같은 규칙(담당자가 뒤로 미루면·대표가 남의 업무를 바꾸면 [마감 연장] 창, 그 밖은 바로).
  // true 를 돌려주면 팝오버를 닫음(연장 창이 열림) · 마감일 지우기 = 시각도 지움(한 번에)
  const viaExt = ex === 'request' || (ownerDue && !requester);
  const cleared = useRef(false);
  const change = (v: string | null): boolean => {
    if (viaExt && t.due_date && v && (ex === 'boss' ? v !== t.due_date : v > t.due_date)) { setExtT(undefined); setExt(v); return true; }
    if (ex === 'request' && t.due_date && !v) { setExtT(undefined); setExt(null); return true; }
    if (!v) cleared.current = true;
    onPatch(t, v ? { dueDate: v } : { dueDate: null, dueTime: null }); return false;
  };
  const changeTime = (v: string | null): boolean => {
    if (cleared.current) { cleared.current = false; return false; } // 마감일 지우기에서 이어 온 호출 — 위에서 함께 지움
    const cur = t.due_time?.slice(0, 5) ?? null; if ((v ?? null) === cur) return false;
    if (!t.due_date) { onPatch(t, { dueDate: todayStr(), dueTime: v }); return false; } // 날짜 없이 시각만 고르면 오늘
    const k = (x: string | null) => x ?? '24:00'; // 시각 없음 = 그날 끝(서버와 같은 비교)
    if (viaExt && (ex === 'boss' || k(v) > k(cur))) { setExtT(v); setExt(t.due_date); return true; }
    onPatch(t, { dueTime: v }); return false;
  };
  // 대표 12/29: 지난 마감(또는 마감 없음) 칩에서 시각을 고르면 날짜 칸에 보이는 날짜도 함께 — 날짜·시각을 한 번에(같은 규칙: 담당자가 뒤로 미루면·대표가 남의 업무를 바꾸면 [마감 연장] 창)
  const changeBoth = (d: string, v: string | null): boolean => {
    const cur = t.due_time?.slice(0, 5) ?? null; const k = (x: string | null) => x ?? '24:00';
    if (d === t.due_date && (v ?? null) === cur) return false;
    if (viaExt && t.due_date && (ex === 'boss' || `${d} ${k(v)}` > `${t.due_date} ${k(cur)}`)) { setExtT(v); setExt(d); return true; }
    onPatch(t, { dueDate: d, dueTime: v }); return false;
  };
  // 로컬 검수 10/17(390폭): 마감 칩이 92px 보다 넓으면(시간 포함 등) 왼쪽으로 넘쳐 둘째 줄 칩을 덮음 → 휴대폰은 칩 폭 그대로·줄 흐름 안에서
  return (
    // 308차 #866: 마감 칸은 고정 폭·왼쪽 맞춤(칩 길이가 달라도 줄마다 왼쪽 끝이 세로로 맞게)
    <span className="inline-flex w-[136px] shrink-0 justify-start max-lg:w-auto" data-testid="due-cell">
      {/* 378차(대표 11/06 '업무 D-day 옆에는 시간'): 목록 마감 칩에도 시각(11/9 18:00 D-3) */}
      <DuePicker value={t.due_date} time={t.due_time} status={t.status} onChange={change} onTime={changeTime} onDateTime={changeBoth} label={`${t.title} 마감일`} onExtend={ex ? () => { setExtT(undefined); setExt(null); } : undefined} extendLabel="마감 연장" />
      {ex && <ExtendDialog task={t} boss={ex === 'boss'} open={ext !== false} initial={ext || null} initialTime={extT} onClose={() => { setExt(false); setExtT(undefined); }} />}
    </span>
  );
}

type GroupBy = 'assignee' | 'requester' | 'due' | 'project' | 'status' | 'team' | 'none';
const GROUPS: GroupBy[] = ['assignee', 'requester', 'due', 'project', 'status', 'team', 'none'];
type SortKey = 'manual' | 'due' | 'priority' | 'created' | 'title' | 'assignee' | 'requester' | 'status';
const SORTS: SortKey[] = ['manual', 'due', 'priority', 'created', 'title', 'assignee', 'requester', 'status'];
const SORT_LABEL: Record<SortKey, string> = { manual: '직접 순서', due: '마감일순', priority: '우선순위순', created: '최근 생성순', title: '이름순', assignee: '담당자순', requester: '요청자순', status: '상태순' };
const PRI_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const ko = (a?: string | null, b?: string | null) => (a ?? '\uffff').localeCompare(b ?? '\uffff', 'ko');
/** 마감 일시 오름차순: 기한 지남 → 오늘 → 이후, 시간 없는 마감은 그날 끝, 마감 없는 업무는 맨 아래 */
const dueKey = (t: Task) => (t.due_date ? `${t.due_date} ${t.due_time ?? '24:00'}` : '9999-12-31 99');
const byDue = (x: Task, y: Task) => dueKey(x).localeCompare(dueKey(y));
function sortTasks(ts: Task[], k: SortKey) {
  const cmp: Record<SortKey, (x: Task, y: Task) => number> = {
    manual: (x, y) => (x.sort_order ?? 0) - (y.sort_order ?? 0) || ko(x.created_at, y.created_at),
    due: (x, y) => byDue(x, y) || PRI_RANK[x.priority] - PRI_RANK[y.priority],
    priority: (x, y) => PRI_RANK[x.priority] - PRI_RANK[y.priority] || byDue(x, y),
    created: (x, y) => (y.created_at ?? '').localeCompare(x.created_at ?? ''),
    title: (x, y) => ko(x.title, y.title),
    assignee: (x, y) => ko(x.assignee_name, y.assignee_name) || byDue(x, y),
    requester: (x, y) => ko(x.requested_by_name, y.requested_by_name) || byDue(x, y),
    status: (x, y) => STATUSES.indexOf(x.status) - STATUSES.indexOf(y.status) || byDue(x, y),
  };
  return [...ts].sort(cmp[k]);
}

/** #255(대표 12/08 '필터랑 이름이랑 위치가 안 맞음'): 오른쪽 열 폭 — 열 제목(ListHeader)과 줄(ListRow)이 같은 값을 쓰고 둘 다 왼쪽 맞춤.
 *  예전엔 제목은 오른쪽 맞춤·상태 136·마감 176·담당 48, 줄은 왼쪽 맞춤·상태 132·마감 136·담당 72/148 이라 줄 칸이 제목보다 57px 왼쪽에서 시작 */
const COL = { req: 'w-[104px]', pri: 'w-[60px]', st: 'w-[132px]', due: 'w-[136px]' } as const;
const peopleW = (siteCo: boolean) => (siteCo ? 'w-[148px]' : 'w-[72px]'); // #212 담당 현장을 쓰는 회사는 현장 표시만큼 넓게
/** PC 열 머리: 누르면 그 기준으로 정렬 */
function ListHeader({ sortBy, onSort, compact, stuck, headRef }: { sortBy: SortKey; onSort: (k: SortKey) => void; compact?: boolean; stuck?: boolean; headRef?: React.Ref<HTMLDivElement> }) {
  // V14 48: 맨 위 줄은 스크롤해도 붙어 있음(정렬 버튼). 로컬 검수 10/19: 모든 묶음이 같은 자리(묶음 이름 아래)에 열 제목 — 맨 위 줄은 스크롤해 묶음 제목이 가려질 때만 보임.
  // 열 폭은 줄(ListRow)과 같은 COL 값. 줄은 테두리(1px) 있는 상자 안이라 머리도 같은 1px 를 띄움(묶음 머리 border-x 투명 · 맨 위 줄 -mx-1+px-[17px])
  const siteCo = (useSession().dir.sites?.length ?? 0) > 0;
  const H = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <button type="button" onClick={() => onSort(sortBy === k ? 'due' : k)} aria-pressed={sortBy === k} data-col={k}
      className={cx('truncate text-left hover:text-ink', sortBy === k ? 'font-semibold text-accent-600' : '', className)}>{children}{sortBy === k ? ' ↓' : ''}</button>
  );
  return (
    <div ref={headRef} className={cx('hidden items-center gap-3 lg:flex', compact ? 'border-x border-transparent px-3 pb-0.5 text-[12px] text-ink-3' : cx('sticky top-14 z-20 -mx-1 -mb-[29px] h-[29px] border-b border-line bg-canvas px-[17px] py-1.5 text-xs text-ink-3 transition-opacity', stuck ? 'opacity-100' : 'pointer-events-none opacity-0'))}
      data-testid={compact ? 'group-col-header' : 'list-header'} aria-hidden={(!compact && !stuck) || undefined}>
      <span className="w-4 shrink-0" /><span className="w-[22px] shrink-0" />
      <H k="title" className="min-w-0 flex-1">업무 이름</H>
      <H k="requester" className={cx('hidden shrink-0 min-[1600px]:block', COL.req)}>요청자</H>
      <H k="priority" className={cx('shrink-0', COL.pri)}>우선순위</H>
      <H k="status" className={cx('shrink-0', COL.st)}>상태</H>
      <H k="due" className={cx('shrink-0', COL.due)}>마감일</H>
      <H k="assignee" className={cx('shrink-0', peopleW(siteCo))}>담당자</H>
    </div>
  );
}
/** 마감 묶음 끝 "업무 추가" 줄의 기본 마감일 */
const DUE_DEFAULT: Record<string, () => string | null> = {
  over: () => todayStr(), today: () => todayStr(), tomorrow: () => quickDues()[1][1], week: () => quickDues()[2][1], next: () => quickDues()[3][1], later: () => null, none: () => null, new: () => null,
};
/** 대표 12/24: 칩 위 부서 이름표 — 팀의 상위 경로(맨 위 본사는 뺌). 본사·맨 위 팀은 '' */
function teamSection(t: TeamRow, byId: Map<string, TeamRow>) {
  if (!t.parent_id) return '';
  let root = t;
  for (let i = 0; root.parent_id && byId.has(root.parent_id) && i < 20; i++) root = byId.get(root.parent_id)!;
  const segs = (t.parent_path ?? '').split(' › ').filter(Boolean);
  if (root.kind === 'hq') segs.shift();
  return segs.join(' › ');
}
const RECENT_TEAMS = 'wos_recent_teams';
const MANY_TEAMS = 8;
/** 업무 화면 '팀별' 줄 — PC: 칩(부서는 이름표) · 팀이 많으면 [모든 팀 보기 ▾] · 휴대폰: [팀: ○○ ▾] → 아래 목록 */
function TeamFilter({ chips, all, value, onPick, rowRef }: { chips: TeamRow[]; all: TeamRow[]; value: string; onPick: (id: string) => void; rowRef: React.RefObject<HTMLDivElement | null> }) {
  const byId = useMemo(() => new Map(all.map((t) => [t.id, t])), [all]);
  const sec = useCallback((t: TeamRow) => teamSection(t, byId), [byId]);
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(RECENT_TEAMS) ?? '[]'); if (Array.isArray(v)) setRecent(v.filter((x) => typeof x === 'string').slice(0, 3)); } catch {} }, []);
  const [more, setMore] = useState(false);
  const [sheet, setSheet] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useEscClose(more, () => setMore(false));
  useEffect(() => {
    if (!more) return;
    const h = (e: MouseEvent) => { if (!moreRef.current?.contains(e.target as Node)) setMore(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [more]);
  const pick = (id: string) => {
    if (id) { const r = [id, ...recent.filter((x) => x !== id)].slice(0, 3); setRecent(r); try { localStorage.setItem(RECENT_TEAMS, JSON.stringify(r)); } catch {} }
    setMore(false); setSheet(false); onPick(id);
  };
  const many = chips.length > MANY_TEAMS;
  const recent2 = recent.filter((id) => id !== value && chips.some((t) => t.id === id)).slice(0, 2);
  const shown = many ? chips.filter((t) => t.kind === 'hq' || t.mine || t.id === value || recent2.includes(t.id)) : chips;
  const cur = chips.find((t) => t.id === value);
  const chip = (t: TeamRow) => (
    <ViewChip key={t.id} on={value === t.id} onClick={() => pick(value === t.id ? '' : t.id)} label={`팀 ${t.name}`}>
      <span className="size-2 shrink-0 rounded-full" style={{ background: t.color ?? '#0F766E' }} aria-hidden />{t.name}
      {many && t.id !== value && (t.mine ? <span className="text-[11px] text-ink-2">내 팀</span> : recent2.includes(t.id) ? <span className="text-[11px] text-ink-2">최근</span> : null)}
    </ViewChip>
  );
  let prev = '';
  const row = shown.flatMap((t) => {
    const s = many ? '' : sec(t);
    const head = s && s !== prev ? [<span key={`s-${t.id}`} className="ml-1 flex shrink-0 items-center gap-1.5"><span className="h-5 w-px bg-slate-300" aria-hidden /><span className="whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-ink-2" data-testid="team-dept-label">{s}</span></span>] : [];
    prev = s;
    return [...head, chip(t)];
  });
  return (
    <>
      <div className="hidden items-center gap-2 border-t border-line pt-2 sm:flex" data-testid="team-chips">
        <span className="w-11 shrink-0 text-xs font-semibold text-ink-3">팀별</span>
        <div ref={rowRef} className="chip-row scrollbar-none flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          <ViewChip on={!value} onClick={() => pick('')} label="모든 팀">전체</ViewChip>
          {row}
        </div>
        {many && (
          <div ref={moreRef} className="relative shrink-0">
            <button type="button" onClick={() => setMore((o) => !o)} aria-expanded={more} data-testid="team-more"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-slate-300 bg-white px-3 py-1 font-medium text-ink-2 hover:border-slate-400">
              모든 팀 보기<ChevronDown className={cx('size-3.5 transition-transform', more && 'rotate-180')} />
            </button>
            {more && <div className="absolute right-0 top-full z-40 mt-1.5 w-80 rounded-card border border-line bg-white p-2 shadow-pop"><TeamPickList chips={chips} sec={sec} value={value} onPick={pick} /></div>}
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-line pt-2 sm:hidden">
        <button type="button" onClick={() => setSheet(true)} data-testid="team-picker" aria-label={`팀 고르기 — 지금 ${cur?.name ?? '전체'}`}
          className={cx('inline-flex h-9 max-w-full items-center gap-1.5 rounded-full border px-3 text-sm font-semibold', value ? 'border-brand-600 text-brand-700' : 'border-line text-ink-2')}>
          {cur && <span className="size-2 shrink-0 rounded-full" style={{ background: cur.color ?? '#0F766E' }} aria-hidden />}
          <span className="truncate">팀: {cur?.name ?? '전체'}</span><ChevronDown className="size-3.5 shrink-0" />
        </button>
      </div>
      <Modal open={sheet} onClose={() => setSheet(false)} title="팀 고르기"><TeamPickList chips={chips} sec={sec} value={value} onPick={pick} /></Modal>
    </>
  );
}
/** 모든 팀 목록 — 부서별 제목(누를 수 없음) + 이름 찾기 */
function TeamPickList({ chips, sec, value, onPick }: { chips: TeamRow[]; sec: (t: TeamRow) => string; value: string; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const k = q.trim().toLowerCase();
  const list = k ? chips.filter((t) => t.name.toLowerCase().includes(k) || sec(t).toLowerCase().includes(k)) : chips;
  let prev = '';
  return (
    <div data-testid="team-pick-list">
      <input className={cx(inputCls, 'mb-2')} value={q} onChange={(e) => setQ(e.target.value)} placeholder="팀 이름 찾기" aria-label="팀 이름 찾기" />
      <div className="max-h-[55vh] overflow-y-auto overscroll-contain sm:max-h-80">
        {!k && <button type="button" onClick={() => onPick('')} aria-label="모든 팀" aria-pressed={!value} className={cx('flex w-full items-center gap-2 rounded-input px-2 py-2 text-left text-sm', !value ? 'bg-brand-50 font-semibold text-brand-700' : 'hover:bg-slate-50')}>전체 팀{!value && <Check className="ml-auto size-4" />}</button>}
        {list.map((t) => {
          const s = sec(t); const head = s && s !== prev ? s : ''; prev = s;
          return (
            <div key={t.id}>
              {head && <div className="px-2 pb-1 pt-2.5 text-xs font-semibold text-ink-2" data-testid="team-pick-dept">{head}</div>}
              <button type="button" onClick={() => onPick(t.id)} aria-label={`팀 ${t.name}`} aria-pressed={value === t.id}
                className={cx('flex w-full items-center gap-2 rounded-input px-2 py-2 text-left text-sm', value === t.id ? 'bg-brand-50 font-semibold text-brand-700' : 'hover:bg-slate-50')}>
                <span className="size-2 shrink-0 rounded-full" style={{ background: t.color ?? '#0F766E' }} aria-hidden /><span className="truncate">{t.name}</span>
                {value === t.id && <Check className="ml-auto size-4 shrink-0" />}
              </button>
            </div>
          );
        })}
        {!list.length && <p className="px-2 py-3 text-sm text-ink-3">찾는 팀이 없습니다</p>}
      </div>
    </div>
  );
}
function ViewChip({ on, onClick, children, label, grid }: { on: boolean; onClick: () => void; children: React.ReactNode; label?: string; grid?: boolean }) {
  return (
    <button onClick={onClick} aria-pressed={on} aria-label={label}
      className={cx('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 font-medium transition-colors', grid && 'relative min-w-0 justify-center gap-1 px-1.5 text-[13px] lg:justify-start lg:gap-1.5 lg:px-3 lg:text-sm', on ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink-2 hover:border-slate-300')}>{children}</button>
  );
}

/**
 * 업무 화면 목록 (Asana "팀 작업"): 담당자별(기본)·요청자별·마감일·프로젝트로 묶고, 묶음마다 끝에 "업무 추가" 줄 — 그 묶음 값이 자동으로 들어간다.
 * 담당자별은 본사 사람 전원을 업무 0건이어도 묶음으로 보여 준다(바로 그 사람에게 배정).
 * 직접 순서일 때는 손잡이로 끌어 순서를 바꾸고, 다른 묶음으로 끌면 그 묶음 값(담당자·요청자·마감·프로젝트)으로 바뀐다.
 */
function GroupedTasks({ tasks: given, group, view, assigneeFilter, onPatch, onAcked, top, people, up = NO_UP, teamPicked, sortBy, onSort, onReorder, teams = [] }: {
  tasks: Task[]; group: GroupBy | 'month'; view: string; assigneeFilter: string | null; onPatch: (t: Task, b: any) => any; onAcked: () => void; top: React.ReactNode;
  people: { id: string; name: string }[]; teamPicked?: boolean; sortBy: SortKey; onSort: (k: SortKey) => void; onReorder: (ids: string[]) => void; teams?: TeamRow[];
  /** 대표 12/30: 아래 직원에게 '위 사람'인 id(없으면 예전 그대로) — 담당자별 묶기에서 이 사람들 묶음은 만들지 않음 */
  up?: ReadonlySet<string>;
}) {
  const { user, dir } = useSession();
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  // PC: 손잡이를 마우스로 끌기 · 휴대폰: 행을 0.4초 꾹 누르면 들어 올려 위아래로
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 400, tolerance: 8 } }));
  const selOnCtx = !!useContext(SelectCtx)?.on;
  const searching = !!useContext(SearchCtx); // 348차
  // 맨 위 열 제목(붙는 줄)은 스크롤해서 첫 묶음 열 제목이 화면 위로 지나간 뒤에만 보임
  const [stuck, setStuck] = useState(false);
  const headRef = useRef<HTMLDivElement>(null);
  // 327차(로컬 11/02 6 — 대표 화면 캡처: 공동 업무 칸과 사람별 묶음 사이에 열 이름 줄이 애매하게 떠 있음): 예전엔 220px 넘게 스크롤하면 보이게 했는데 맨 위 공동 업무 칸이 길면
  //   아직 제자리(묶음 사이)에 있는 줄이 그대로 나타났다 → 실제로 머리 아래(56px)에 붙었을 때만 보임
  useEffect(() => { const on = () => setStuck(!!headRef.current && headRef.current.getBoundingClientRect().top <= 57); on(); window.addEventListener('scroll', on, { passive: true }); return () => window.removeEventListener('scroll', on); }, []); // V14 40번: 선택 모드·순서를 바꿀 수 없는 정렬에서는 끌기 꺼짐 — 꾹 누르면 행이 들려 옆 행이 눌리던 문제
  if (group === 'due' && view === 'my') return <MyGroupedList tasks={given} onPatch={onPatch} onAcked={onAcked} top={top} />;
  // 281차(로컬 11:28 운영 확인 — 대표 계정은 사람별 묶음이라 '공동 업무' 칸이 안 보임): 묶음 방식·탭에 상관없이 내가 들어간 공동 업무를 맨 위에.
  // '내 업무' 탭은 아래 묶음에서 빼고(내 업무 마감별과 같게), 팀·프로젝트 묶음과 사람 필터는 묶음에도 그대로 둠(팀 전체 보기)
  // 328차(대표 11/02 12:4x '공동 업무에 있는 작업물들은 개인 업무 목록에서 안 보이게 — 지금 겹쳐 보입니다'): 담당자별 묶기(사람 필터 없음)에서는 공동 업무를 전부 맨 위 '공동 업무' 칸에만 두고
  //   사람별 묶음에서는 뺌(건수·지연 수도 그에 맞게) · 사람별 묶음 머리줄에 '공동 업무 n건은 위 묶음에' 한 줄
  const byPerson = group === 'assignee' && !assigneeFilter;
  const collabTop = group === 'month' ? [] : given.filter((t) => isCollab(t) && (byPerson || t.assignee_id === user.id || coOf(t).some((c) => c.id === user.id))).sort(collabSort);
  const tasks = (view === 'my' || byPerson) && collabTop.length ? given.filter((t) => !collabTop.includes(t)) : given;
  const today = todayStr();
  const nameOf = (id: string) => dir.users.find((u) => u.id === id)?.name ?? null;
  type G = { key: string; label: string; head?: React.ReactNode; items: Task[]; add: { defaultAssignee?: string | null; defaultRequester?: string | null; defaultDue?: string | null; projectId?: string | null }; tone?: string; note?: string; /** 팀별 묶기: 위 부서 이름(머리줄) */ dept?: string; /** 대표 12/30 받는 묶음('상위 부서에 요청한 업무'): 추가 줄·끌어 넣기 없음 */ fixed?: boolean };
  let groups: G[] = [];
  if (group === 'assignee' || group === 'requester') {
    const isReq = group === 'requester';
    const m = new Map<string, G>();
    const ensure = (id: string | null, name: string | null) => {
      const k = id ?? 'none';
      if (!m.has(k)) {
        const nm = id ? (name ?? nameOf(id) ?? '알 수 없음') : isReq ? '요청자 없음' : '담당자 없음';
        m.set(k, { key: k, label: nm, head: <Avatar id={id} name={id ? nm : null} size={24} wide />, items: [], add: isReq ? { defaultRequester: id } : { defaultAssignee: id } });
      }
      return m.get(k)!;
    };
    // 본사 사람 전원(업무 0건이어도) → 나 먼저. 사람 필터가 있으면 그 사람만
    // #219(대표 12/05 '운영팀 화면에 내 이름 묶음'): 팀 칩을 골랐고 내가 그 팀(하위 팀 포함) 사람이 아니면 '나' 묶음을 앞에 만들지 않음 — 그 팀에 내 업무가 있을 때만 아래에서 생김
    // 대표 12/30 '운영팀에서는 본부장이 안 보여야 정상': 아래 직원이 보는 담당자별 묶기는 위 사람(up) 묶음을 만들지 않음 — 요청자별 묶기·사람 필터를 건 화면·본사 사람 화면(up 빈 모음)은 예전 그대로
    const cut = !isReq && !assigneeFilter ? up : NO_UP;
    if (!isReq && assigneeFilter) ensure(assigneeFilter, null);
    else { if (!teamPicked || people.some((p) => p.id === user.id)) ensure(user.id, user.name); for (const p of people) if (!cut.has(p.id)) ensure(p.id, p.name); }
    //   업무는 사라지지 않게 늘 한 묶음에: 위 사람만 맡은 업무는 요청자(없으면 만든 사람)가 '나'이거나 이 화면에 묶음이 있는 사람이면 그 묶음(줄에 '본사에 요청'·'상위 부서에 요청' 표시), 아니면 맨 아래 받는 묶음 하나
    const hasBox = new Set(m.keys());
    const cutOther = (id: string) => cut.has(id) && id !== user.id; // 보는 사람 자신은 위 사람이어도 자기 업무는 자기 묶음에(taskUpper)
    if (cut.size) for (const t of [...tasks, ...collabTop]) for (const id of [t.assignee_id, ...coOf(t).map((c) => c.id)]) if (id && !cutOther(id)) hasBox.add(id);
    const upBox = () => { if (!m.has(UP_GROUP)) m.set(UP_GROUP, { key: UP_GROUP, label: UP_LABEL, head: <CornerUpRight className="size-4 shrink-0 text-sky-700" aria-hidden />, items: [], add: {}, fixed: true }); return m.get(UP_GROUP)!; };
    const nameIn = (t: Task, id: string) => (id === t.assignee_id ? t.assignee_name : coOf(t).find((c) => c.id === id)?.name ?? (id === user.id ? user.name : id === t.requested_by ? t.requested_by_name ?? null : null));
    for (const t of tasks) {
      if (isReq) ensure(t.requested_by ?? null, t.requested_by_name ?? null).items.push(t);
      else if (assigneeFilter) ensure(assigneeFilter, null).items.push(t); // 사람 필터: 그 사람이 주·공동 담당인 업무를 그 사람 묶음에
      else for (const k of assigneeGroupKeys(t, coOf(t).map((c) => c.id), cut, user.id, (id) => hasBox.has(id))) (k === UP_GROUP ? upBox() : k === 'none' ? ensure(null, null) : ensure(k, nameIn(t, k))).items.push(t); // #475 공동 담당 묶음에도 · 대표 12/30 위 사람 묶음은 빼고(taskUpper)
    }
    // 328차: 공동 업무만 맡은 사람도 묶음은 남김(업무 없음 + 안내 한 줄) — 묶음에서 사라지면 왜 빠졌는지 알 수 없음
    //   대표 12/30: 위 사람에게는 빈 묶음('업무 없음 · 공동 업무 n건은 위 묶음에')도 만들지 않음 — 그 공동 업무는 맨 위 '공동 업무' 칸에 그대로 있음
    if (byPerson) for (const t of collabTop) { if (t.assignee_id && !cutOther(t.assignee_id)) ensure(t.assignee_id, t.assignee_name); for (const c of coOf(t)) if (!cutOther(c.id)) ensure(c.id, c.name); }
    const rank = (g: G) => (g.key === user.id ? 0 : g.key === UP_GROUP ? 3 : g.key === 'none' ? 2 : 1); // 나 → 사람(이름순) → 담당자 없음 → (대표 12/30) 받는 묶음은 맨 아래
    groups = [...m.values()].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'ko'));
    if (byPerson) for (const g of groups) { const n = collabTop.filter((t) => t.assignee_id === g.key || coOf(t).some((c) => c.id === g.key)).length; if (n) g.note = `공동 업무 ${n}건은 위 '공동 업무' 묶음에`; } // 328차
  } else if (group === 'due') {
    const d = new Date(today + 'T00:00:00Z');
    const weekEnd = new Date(d.getTime() + (6 - ((d.getUTCDay() + 6) % 7)) * 86400000).toISOString().slice(0, 10);
    const nextEnd = new Date(new Date(weekEnd + 'T00:00:00Z').getTime() + 7 * 86400000).toISOString().slice(0, 10);
    const tomorrow = new Date(d.getTime() + 86400000).toISOString().slice(0, 10);
    // V14 34번: 마감이 가까운 순 — 기한 지남·오늘·내일·이번 주·다음 주·이후·마감 없음 (묶음 안은 날짜·시각순)
    const defs: [string, string, string?][] = [['over', '기한 지남', 'text-red-600'], ['today', '오늘'], ['tomorrow', '내일'], ['week', '이번 주'], ['next', '다음 주'], ['later', '이후'], ['none', '마감 없음']];
    groups = defs.map(([k, l, tone]) => ({ key: k, label: l, tone, items: [], add: { defaultDue: DUE_DEFAULT[k]() } }));
    const g = (k: string) => groups.find((x) => x.key === k)!.items;
    for (const t of tasks) g(!t.due_date ? 'none' : t.due_date < today ? 'over' : t.due_date === today ? 'today' : t.due_date === tomorrow ? 'tomorrow' : t.due_date <= weekEnd ? 'week' : t.due_date <= nextEnd ? 'next' : 'later').push(t);
    if (sortBy === 'due') for (const x of groups) x.items.sort((a, b) => `${a.due_date ?? '9'}${a.due_time ?? '99'}`.localeCompare(`${b.due_date ?? '9'}${b.due_time ?? '99'}`));
    groups = groups.filter((x) => x.items.length || x.key === 'today');
  } else if (group === 'project') {
    const m = new Map<string, G>();
    for (const t of tasks) {
      const k = t.project_id ?? 'none';
      if (!m.has(k)) m.set(k, { key: k, label: t.project_name ?? '프로젝트 없음', head: <span className="size-2.5 rounded-[3px]" style={{ background: t.project_color ?? '#cbd5e1' }} />, items: [], add: { projectId: t.project_id } });
      m.get(k)!.items.push(t);
    }
    groups = [...m.values()].sort((a, b) => (a.key === 'none' ? 1 : b.key === 'none' ? -1 : a.label.localeCompare(b.label, 'ko')));
    if (!groups.length) groups = [{ key: 'none', label: '프로젝트 없음', items: [], add: {} }];
  } else if (group === 'team') { // V14 8번 팀별 묶기 · 대표 12/24: 조직 순서대로, 부서는 작은 회색 머리줄(업무는 팀에만)
    const m = new Map<string, G>();
    const byId = new Map(teams.map((x) => [x.id, x])), order = new Map(teams.map((x, i) => [x.id, i]));
    for (const t of tasks) {
      const k = t.team_id ?? 'none';
      const tr = t.team_id ? byId.get(t.team_id) : undefined;
      if (!m.has(k)) m.set(k, { key: k, label: t.team_name ?? '팀 없음', head: <span className="size-2.5 rounded-full" style={{ background: t.team_color ?? '#cbd5e1' }} />, items: [], add: {}, dept: tr ? teamSection(tr, byId) : '' });
      m.get(k)!.items.push(t);
    }
    const rank = (g: G) => (g.key === 'none' ? Infinity : order.get(g.key) ?? teams.length);
    groups = [...m.values()].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, 'ko'));
    if (!groups.length) groups = [{ key: 'none', label: '팀 없음', items: [], add: {} }];
  } else if (group === 'status') {
    // V11 1번: 진행 전 → 진행 중 → 검토 요청 → 보류 (완료는 각 묶음 끝 "오늘 완료" 줄)
    const order: TaskStatus[] = ['todo', 'in_progress', 'review', 'on_hold'];
    groups = order.map((st) => ({ key: st, label: STATUS_LABEL[st], head: <span className={cx('size-2.5 rounded-full', STATUS_TONE[st].dot)} />, items: [], add: {} }));
    if (tasks.some((t) => t.status === 'done')) groups.push({ key: 'done', label: STATUS_LABEL.done, head: <span className={cx('size-2.5 rounded-full', STATUS_TONE.done.dot)} />, items: [], add: {} });
    for (const t of tasks) groups.find((g) => g.key === t.status)?.items.push(t);
  } else if (group === 'month') {
    // V6 5번 완료 보관: 완료일 기준 월별 (최신 달 먼저)
    const m = new Map<string, G>();
    for (const t of tasks) {
      const k = (t.completed_at ? dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(t.completed_at)) : '0000-00').slice(0, 7);
      if (!m.has(k)) m.set(k, { key: k, label: k === '0000-00' ? '완료일 없음' : `${k.slice(0, 4)}년 ${Number(k.slice(5))}월`, items: [], add: {} });
      m.get(k)!.items.push(t);
    }
    groups = [...m.values()].sort((a, b) => b.key.localeCompare(a.key));
    if (!groups.length) groups = [{ key: 'none', label: '완료한 업무 없음', items: [], add: {} }];
  } else groups = [{ key: 'all', label: '', items: tasks, add: {} }];

  const draggable = sortBy === 'manual' && group !== 'month';
  // 다른 묶음으로 옮길 때 바뀌는 값
  const moveBody = (g: G): Record<string, unknown> | null => {
    if (group === 'assignee') return { assigneeId: g.add.defaultAssignee ?? null };
    if (group === 'requester') return g.add.defaultRequester ? { requestedById: g.add.defaultRequester } : null;
    if (group === 'due') return { dueDate: g.add.defaultDue ?? null };
    if (group === 'project') return { projectId: g.add.projectId ?? null };
    if (group === 'status') return { status: g.key }; // 권한 없으면 아래 end 에서 막음
    return null;
  };
  const end = (e: DragEndEvent) => {
    const a = String(e.active.id), o = e.over ? String(e.over.id) : null;
    if (!o || a === o) return;
    const src = groups.find((g) => g.items.some((t) => t.id === a));
    const dst = o.startsWith('group:') ? groups.find((g) => `group:${g.key}` === o) : groups.find((g) => g.items.some((t) => t.id === o));
    if (!src || !dst) return;
    // 대표 12/30: '그 밖에 상위 부서가 맡은 업무'는 사람 묶음이 아니라 끌어 넣을 수 없음(넣으면 담당자가 비워짐) — 같은 묶음 안 순서 바꾸기는 아래에서 담당자를 건드리지 않음(요청자 묶음에 든 위 사람 담당 업무도 그대로)
    if (src !== dst && dst.fixed) { toast.info('이 묶음으로는 옮길 수 없습니다. 담당자는 업무 줄의 담당 칸에서 바꾸세요'); return; }
    let order: string[];
    if (src === dst) {
      const ids = src.items.map((t) => t.id);
      order = arrayMove(ids, ids.indexOf(a), o.startsWith('group:') ? ids.length - 1 : ids.indexOf(o));
    } else {
      order = dst.items.map((t) => t.id);
      const at = o.startsWith('group:') ? order.length : order.indexOf(o);
      order.splice(at < 0 ? order.length : at, 0, a);
      const body = moveBody(dst);
      const t = src.items.find((x) => x.id === a)!;
      if (body && 'status' in body && !canSetStatus(t, user.id, body.status as TaskStatus, user.role)) { toast.info(NOT_MINE); return; }
      if (body) onPatch(t, body);
    }
    onReorder(order);
  };

  return (
    <DndContext sensors={selOnCtx || !draggable ? NO_SENSORS : sensors} collisionDetection={rowsFirst} onDragEnd={draggable ? end : undefined} onDragStart={(_e: DragStartEvent) => { try { navigator.vibrate?.(15); } catch {} }}>
      <div className="space-y-4" data-testid="task-groups" data-group-by={group}>
        {top && <div className="overflow-hidden rounded-card border border-accent-500/40 bg-white shadow-card ring-2 ring-accent-500/10">{top}</div>}
        {collabTop.length > 0 && <CollabSection tasks={collabTop} onPatch={onPatch} />}
        {group === 'month' ? (() => {
          // V11 2번: 완료 보기 머리 요약
          const ym = today.slice(0, 7), d = new Date(today.slice(0, 7) + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1);
          const prev = d.toISOString().slice(0, 7);
          const n = (k: string) => groups.find((g) => g.key === k)?.items.length ?? 0;
          return <p className="px-1 text-sm text-ink-2" data-testid="done-summary">이번 달 <b className="text-ink">{n(ym)}건</b> · 지난달 <b className="text-ink">{n(prev)}건</b> 완료</p>;
        })() : <ListHeader sortBy={sortBy} onSort={onSort} stuck={stuck} headRef={headRef} />}
        {groups.map((x, gi) => {
          const open = x.items.filter((t) => t.status !== 'done').length;
          // #508: 완료 업무는 목록에서 빼고 묶음 맨 아래 접힌 '완료됨 n건(오늘·이번 주)'
          const archive = group === 'month';
          const showAll = archive || searching; // 348차: 검색 결과는 완료 업무도 줄에 그대로(접지 않음)
          const shown = showAll ? x.items : x.items.filter((t) => t.status !== 'done');
          const doneFold = showAll ? [] : x.items.filter((t) => t.status === 'done');
          const late = x.items.filter((t) => t.status !== 'done' && t.due_date && t.due_date < today).length;
          const isFolded = folded[x.key];
          const who = x.label === '담당자 없음' ? '담당자 없이' : `${x.label}님에게`;
          const addRow = x.fixed ? undefined : <InlineAddTask key={x.key} muted defaultAssignee={x.add.defaultAssignee} defaultRequester={x.add.defaultRequester} defaultDue={x.add.defaultDue} projectId={x.add.projectId}
            placeholder={group === 'assignee' ? `${who} 업무 추가` : group === 'requester' ? `${x.label} 요청으로 업무 추가` : x.label ? `${x.label}에 업무 추가` : '업무 추가'} />;
          const deptHead = x.dept && x.dept !== groups[gi - 1]?.dept ? x.dept : '';
          return (
            <GroupDrop key={x.key} id={`group:${x.key}`} groupKey={x.key} off={x.fixed}>
              {deptHead && <div className="mb-1 px-1 pt-1 text-xs font-semibold tracking-wide text-ink-2" data-testid="group-dept">{deptHead}</div>}
              {/* 348차(대표 11/03 02:39 휴대폰 캡처 '글자 깨짐·정렬'): 이름이 '이동\n재' 로 쪼개지고 안내문이 두 줄로 밀림 → 이름·건수·지연은 줄바꿈 없이, 안내문은 좁은 화면에서 아래 줄 */}
              {x.label && (
                <button onClick={() => setFolded((f) => ({ ...f, [x.key]: !f[x.key] }))} aria-expanded={!isFolded}
                  className={cx('mb-1.5 flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-left text-sm font-semibold', x.tone ?? 'text-ink')}>
                  <ChevronDown className={cx('size-4 shrink-0 text-ink-3 transition-transform', isFolded && '-rotate-90')} />
                  <span className="flex shrink-0 items-center gap-2" data-testid="group-label">{x.head}<span className="whitespace-nowrap">{x.label}</span></span>
                  <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-xs font-medium text-ink-2 tabular-nums" title="진행 중">{open}</span>
                  {late > 0 && <span className="shrink-0 rounded-full bg-red-50 px-1.5 text-xs font-medium text-red-600 tabular-nums">지연 {late}</span>}
                  {!x.items.length && <span className="shrink-0 text-xs font-normal text-ink-3">업무 없음</span>}
                  {x.note && <span className="basis-full pl-6 text-xs font-normal text-violet-700 sm:basis-auto sm:pl-0" data-testid="group-collab-note">{x.note}</span>}
                </button>
              )}
              {!isFolded && !archive && shown.length > 0 && <ListHeader sortBy={sortBy} onSort={onSort} compact />}
              {/* 12/03 대표 "업무 추가가 맨 하단에 있는데 맨 상단이 어떨까요": 묶음 추가 줄은 맨 위(긴 묶음도 내리지 않고, 새 업무도 위에서 바로 보임) */}
              {!isFolded && (!x.fixed || shown.length > 0) && <ListView tasks={shown} onPatch={onPatch} hint={gi === 0} add={showAll || !shown.length ? undefined : addRow} tail={showAll || shown.length ? undefined : addRow} sortable={draggable} dragHint={!draggable && !archive} onMove={draggable ? (t, to) => {
                const ids = shown.map((i) => i.id); const from = ids.indexOf(t.id);
                const at = to === 'top' ? 0 : to === 'bottom' ? ids.length - 1 : Math.max(0, Math.min(ids.length - 1, from + (to === 'up' ? -1 : 1)));
                if (at !== from) onReorder(arrayMove(ids, from, at));
              } : undefined} />}
              {!isFolded && <DoneFold tasks={doneFold} onPatch={onPatch} />}
            </GroupDrop>
          );
        })}
      </div>
    </DndContext>
  );
}
/** #285: 완료한 업무 중 여러 명이 함께 맡았던 것(공동 담당 · 같이 받은 묶음) — isCollab 은 진행 중만 봄 */
const wasCollab = (t: Task) => multiOf(t) || (t.batch?.total ?? 0) > 1;
function GroupDrop({ id, groupKey, off, children }: { id: string; groupKey: string; /** 대표 12/30: 끌어 넣을 수 없는 묶음(받는 묶음) */ off?: boolean; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !!off });
  return <section ref={setNodeRef} data-group={groupKey} className={cx('rounded-card', isOver && 'ring-2 ring-accent-500/30')}>{children}</section>;
}
/**
 * V20 완료 보관: 완료일(서울) 달별 — 이번 달만 펼치고 지난달들은 접힘(개수 표시). 펼칠 때 그 달만 불러온다(doneMonth).
 * 맨 위 ◀ 2026년 10월 ▶ 로 달 이동. 달 안에서는 담당자별 → 완료일 최신순.
 */
function DoneArchive({ thisMonth, filterQs, onPatch, up = NO_UP, people = [] }: { thisMonth: Task[]; filterQs: string; onPatch: (t: Task, b: any) => any;
  /** 대표 12/30: 아래 직원에게 '위 사람'인 id · 이 화면 명단 — 진행 중 목록과 같은 규칙으로 위 사람 묶음을 만들지 않음 */
  up?: ReadonlySet<string>; people?: { id: string }[] }) {
  const { user, dir } = useSession();
  const ym = todayStr().slice(0, 7);
  const months = useApi<{ months: { month: string; n: number }[] }>(`/api/tasks/done-months${filterQs ? `?${filterQs}` : ''}`);
  const list = useMemo(() => {
    const m = [...(months.data?.months ?? [])];
    if (!m.some((x) => x.month === ym)) m.unshift({ month: ym, n: thisMonth.length });
    return m.map((x) => (x.month === ym ? { ...x, n: thisMonth.filter((t) => t.status === 'done').length } : x)).sort((a, b) => b.month.localeCompare(a.month));
  }, [months.data, thisMonth, ym]);
  const [open, setOpen] = useState<Record<string, boolean>>({ [ym]: true });
  const [cache, setCache] = useState<Record<string, Task[] | 'loading'>>({});
  useEffect(() => { setCache({}); }, [filterQs]);
  async function load(m: string) {
    if (m === ym || cache[m]) return;
    setCache((c) => ({ ...c, [m]: 'loading' }));
    try { const r = await api<{ tasks: Task[] }>(`/api/tasks?view=done&doneMonth=${m}&limit=1000${filterQs ? `&${filterQs}` : ''}`); setCache((c) => ({ ...c, [m]: r.tasks })); }
    catch (e: any) { toast.error(e.message); setCache((c) => { const n = { ...c }; delete n[m]; return n; }); }
  }
  const toggle = (m: string) => { const next = !open[m]; setOpen((o) => ({ ...o, [m]: next })); if (next) void load(m); };
  const [focus, setFocus] = useState(ym);
  const jump = (dir: -1 | 1) => {
    const i = list.findIndex((x) => x.month === focus);
    const nx = list[i - dir]; // 목록은 최신 달이 앞
    if (!nx) return;
    setFocus(nx.month); setOpen((o) => ({ ...o, [nx.month]: true })); void load(nx.month);
    setTimeout(() => document.querySelector(`[data-done-month="${nx.month}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
  };
  const label = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;
  const prevYm = (() => { const d = new Date(ym + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  const cnt = (m: string) => list.find((x) => x.month === m)?.n ?? 0;
  return (
    <div className="space-y-3" data-testid="task-groups" data-group-by="month">
      <div className="flex flex-wrap items-center gap-2 px-1">
        <p className="text-sm text-ink-2" data-testid="done-summary">이번 달 <b className="text-ink">{cnt(ym)}건</b> · 지난달 <b className="text-ink">{cnt(prevYm)}건</b> 완료</p>
        <span className="ml-auto inline-flex items-center gap-1 text-sm" data-testid="done-month-nav">
          <button type="button" onClick={() => jump(-1)} className="rounded p-1 text-ink-2 hover:bg-slate-100 disabled:opacity-30" disabled={list.findIndex((x) => x.month === focus) >= list.length - 1} aria-label="이전 달"><ChevronLeft className="size-4" /></button>
          <span className="min-w-[6.5rem] text-center font-semibold tabular-nums">{label(focus)}</span>
          <button type="button" onClick={() => jump(1)} className="rounded p-1 text-ink-2 hover:bg-slate-100 disabled:opacity-30" disabled={list.findIndex((x) => x.month === focus) <= 0} aria-label="다음 달"><ChevronRight className="size-4" /></button>
        </span>
      </div>
      {list.map(({ month: m, n }) => {
        const isOpen = !!open[m];
        const rows = m === ym ? thisMonth.filter((t) => t.status === 'done') : cache[m];
        const byWho = new Map<string, { name: string; items: Task[] }>();
        // #285(대표 12/10 '완료에서 공동 업무는 보이지 않음'): 진행 중 목록처럼 달마다 맨 위 '공동 업무' 묶음 — 여러 명이 함께 맡았던 업무(공동 담당·같이 받은 묶음)는
        //   여기에만 두고 사람별 묶음에서는 뺀다(사람 칩을 고르면 그 사람이 함께 맡았던 업무도 서버가 같이 줌)
        const sorted = Array.isArray(rows) ? [...rows].sort((a, b) => String(b.completed_at ?? '').localeCompare(String(a.completed_at ?? ''))) : [];
        const collab = sorted.filter(wasCollab);
        // 대표 12/30 '운영팀에서는 본부장이 안 보여야 정상': 아래 직원 화면은 위 사람 묶음 대신 요청자 묶음(이 화면 명단·나·이 달에 묶음이 있는 사람) 또는 맨 아래 '상위 부서에 요청한 업무' — up 이 비면 예전 그대로
        const solo = sorted.filter((x) => !wasCollab(x));
        const hasBox = new Set(people.map((p) => p.id));
        if (up.size) for (const t of solo) if (t.assignee_id && (t.assignee_id === user.id || !up.has(t.assignee_id))) hasBox.add(t.assignee_id);
        if (Array.isArray(rows)) for (const t of solo) {
          const [k] = assigneeGroupKeys(t, [], up, user.id, (id) => hasBox.has(id));
          if (!byWho.has(k)) byWho.set(k, { name: k === UP_GROUP ? UP_LABEL : k === 'none' || k === t.assignee_id ? t.assignee_name ?? '담당자 없음'
            : k === user.id ? user.name : (k === t.requested_by ? t.requested_by_name : null) ?? dir.users.find((u) => u.id === k)?.name ?? '알 수 없음', items: [] });
          byWho.get(k)!.items.push(t);
        }
        const rank = (k: string) => (k === user.id ? 0 : k === UP_GROUP ? 3 : k === 'none' ? 2 : 1); // 나 → 사람(이름순) → 담당자 없음 → 받는 묶음
        const groups = [...byWho.entries()].sort(([a, x], [b, y]) => rank(a) - rank(b) || x.name.localeCompare(y.name, 'ko'));
        return (
          <section key={m} data-done-month={m} data-open={isOpen ? '1' : undefined}>
            <button type="button" onClick={() => toggle(m)} aria-expanded={isOpen} className="mb-1.5 flex w-full items-center gap-2 px-1 text-left text-sm font-semibold text-ink">
              <ChevronDown className={cx('size-4 text-ink-3 transition-transform', !isOpen && '-rotate-90')} />{label(m)}
              <span className="rounded-full bg-slate-100 px-1.5 text-xs font-medium text-ink-2 tabular-nums">{n}건</span>
            </button>
            {isOpen && (rows === 'loading' || rows === undefined ? <p className="px-3 py-2 text-sm text-ink-3">불러오는 중…</p>
              : !groups.length && !collab.length ? <p className="px-3 py-2 text-sm text-ink-3">이 달에 완료한 업무가 없습니다</p>
              : <div className="space-y-2">
                {collab.length > 0 && <div data-done-who="collab" data-testid="done-collab">
                  <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-2 pb-1 text-xs font-semibold text-violet-800"><Users className="size-3.5 shrink-0" aria-hidden /><span className="whitespace-nowrap">공동 업무</span>
                    <span className="shrink-0 rounded-full bg-violet-100 px-1.5 font-medium tabular-nums" data-testid="done-collab-count">{collab.length}</span>
                    <span className="font-normal text-ink-3 max-sm:basis-full max-sm:pl-5">여러 명이 함께 맡았던 업무</span></p>
                  <div className="rounded-card ring-1 ring-violet-200"><ListView tasks={collab} onPatch={onPatch} hint={false} /></div>
                </div>}
                {groups.map(([k, g]) => {
                  const nCo = collab.filter((t) => t.assignee_id === k || coOf(t).some((c) => c.id === k)).length;
                  return (
                  <div key={k} data-done-who={k}>
                    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-2 pb-1 text-xs font-semibold text-ink-2"><span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">{k === UP_GROUP ? <CornerUpRight className="size-3.5 shrink-0 text-sky-700" aria-hidden /> : <Avatar id={k === 'none' ? null : k} name={k === 'none' ? null : g.name} size={18} />}{g.name}</span><span className="font-normal text-ink-3">{g.items.length}</span>
                      {nCo > 0 && <span className="font-normal text-violet-700 max-sm:basis-full max-sm:pl-6" data-testid="done-collab-note">공동 업무 {nCo}건은 위 묶음에</span>}</p>
                    <ListView tasks={g.items} onPatch={onPatch} hint={false} />
                  </div>
                ); })}</div>)}
          </section>
        );
      })}
    </div>
  );
}

/** 놓을 곳: 업무 줄과 겹치면 그 줄, 없을 때만 묶음(빈 묶음·끝으로) — 휴대폰 두 줄 행은 묶음 전체와 겹치는 비율이 커서 순서가 안 바뀌던 문제 */
const rowsFirst: CollisionDetection = (args) => {
  const rows = rectIntersection({ ...args, droppableContainers: args.droppableContainers.filter((c) => !String(c.id).startsWith('group:')) });
  return rows.length ? rows : rectIntersection(args);
};

/** 끌어서 순서 바꾸는 행 (손잡이는 PC 에서만 — 휴대폰은 밀기 동작과 겹치지 않게) */
function SortableRow({ t, onPatch, onAck, onMove }: { t: Task; onPatch: (t: Task, b: any) => any; onAck?: (t: Task) => void; onMove?: (t: Task, to: 'top' | 'up' | 'down' | 'bottom') => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: t.id });
  const { onMouseDown, onTouchStart } = (listeners ?? {}) as Record<string, any>;
  // V14 40번: 끌던 행이 사라지면(완료·삭제로 목록에서 빠짐) 끌기 상태를 정리 — 남으면 다음 터치(클릭)를 먹는다
  const dragging = useRef(false); dragging.current = isDragging;
  useEffect(() => () => { if (dragging.current) cancelDrag(); }, []);
  return (
    // 삼성 WebView: 꾹 누르는 동안 글자 선택·길게 누르기 메뉴가 먼저 잡혀 끌기가 취소되던 문제 → 선택·메뉴 막기,
    // 끌기가 시작된 뒤에만 touch-action:none (그 전에는 세로 스크롤 그대로)
    <div ref={setNodeRef} onTouchStart={onTouchStart} onContextMenu={(e) => e.preventDefault()}
      style={{ transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined, transition, touchAction: isDragging ? 'none' : 'pan-y', WebkitTouchCallout: 'none' }}
      className={cx('select-none', isDragging && 'relative z-50 scale-[1.02] opacity-95 shadow-pop ring-2 ring-accent-500/40')} data-sortable-row={t.id} data-dragging={isDragging ? '1' : undefined}>
      <ListRow t={t} onPatch={onPatch} onAck={onAck} onMove={onMove} handle={
        <button type="button" {...attributes} onMouseDown={onMouseDown} className="hidden w-4 shrink-0 cursor-grab touch-none text-slate-300 hover:text-slate-500 sm:inline-flex" aria-label={`${t.title} 끌어서 순서 바꾸기`} data-testid="drag-handle"><GripVertical className="size-4" /></button>
      } />
    </div>
  );
}

/** 내 업무: 최근 배정 → 기한 지남 → 오늘 → 이번 주 → 나중 → 날짜 없음 (Asana '내 작업' 참고) */
function MyGroupedList({ tasks: all, onPatch, onAcked, top }: { tasks: Task[]; onPatch: (t: Task, b: any) => void; onAcked: () => void; top?: React.ReactNode }) {
  const { user } = useSession();
  const add = top ? <div className="overflow-hidden rounded-card border border-line bg-white shadow-card">{top}</div> : null;
  // #508: 이번 주 완료는 마감 묶음이 아니라 맨 아래 접힌 '완료됨 n건' 하나로
  const open = all.filter((t) => t.status !== 'done'); const done = all.filter((t) => t.status === 'done');
  // 대표 #799 → 280차 #824: 함께 담당·같이 받은 업무는 맨 위 '공동 업무' 칸에(입찰·프로젝트 먼저 → 마감 순) — 아래 개인 업무 묶음에는 다시 안 나옴
  const collab = open.filter(isCollab).sort(collabSort);
  const tasks = open.filter((t) => !isCollab(t));
  const collabBox = collab.length ? <CollabSection tasks={collab} onPatch={onPatch} /> : null;
  if (!tasks.length && collab.length) return <div className="space-y-3" data-testid="my-groups">{add}{collabBox}<DoneFold tasks={done} onPatch={onPatch} /></div>;
  if (!tasks.length) return <div className="space-y-3" data-testid="my-groups">{add}<Empty title="내 업무가 없습니다" icon={CircleCheck}>맡은 업무가 모두 끝났습니다. 아래 줄이나 <b>+ 업무 추가</b>로 바로 추가하세요.</Empty>
    <div className="overflow-hidden rounded-card border border-line bg-white shadow-card"><InlineAddTask muted /></div><DoneFold tasks={done} onPatch={onPatch} /></div>;
  const today = todayStr();
  const d = new Date(today + 'T00:00:00Z');
  const weekEnd = new Date(d.getTime() + ((7 - ((d.getUTCDay() + 6) % 7)) - 1) * 86400000).toISOString().slice(0, 10); // 이번 주 일요일
  const groups: { key: string; label: string; items: Task[] }[] = [
    { key: 'new', label: '새로 배정됨 (확인 전)', items: [] }, { key: 'over', label: '기한 지남', items: [] }, { key: 'today', label: '오늘', items: [] },
    { key: 'week', label: '이번 주', items: [] }, { key: 'later', label: '나중', items: [] }, { key: 'none', label: '마감일 없음', items: [] },
  ];
  const g = (k: string) => groups.find((x) => x.key === k)!.items;
  for (const t of tasks) {
    const anyT = t as any;
    if (t.status !== 'done' && t.assignee_id === user.id && !anyT.assignee_ack_at) g('new').push(t);
    else if (!t.due_date) g('none').push(t);
    else if (t.due_date < today) g('over').push(t);
    else if (t.due_date === today) g('today').push(t);
    else if (t.due_date <= weekEnd) g('week').push(t);
    else g('later').push(t);
  }
  return (
    <div className="space-y-3" data-testid="my-groups">
      {add}
      {collabBox}
      {groups.filter((x) => x.items.length).map((x, gi) => (
        <section key={x.key} data-group={x.key}>
          <h2 className={cx('mb-1.5 flex items-center gap-2 px-1 text-sm font-semibold', x.key === 'over' ? 'text-red-600' : 'text-ink')}>
            {x.label}<span className="rounded-full bg-slate-100 px-1.5 text-xs font-medium text-ink-2 tabular-nums">{x.items.length}</span>
          </h2>
          <ListView tasks={x.items} onPatch={onPatch} hint={gi === 0} add={<InlineAddTask muted defaultDue={DUE_DEFAULT[x.key]?.() ?? null} placeholder="업무 추가" />} onAck={x.key === 'new' ? async (t) => { try { await api(`/api/tasks/${t.id}/ack`, { body: {} }); onAcked(); } catch (e: any) { toast.error(e.message); } } : undefined} />
        </section>
      ))}
      <DoneFold tasks={done} onPatch={onPatch} />
    </div>
  );
}

/** 대표 #799 → 280차 #824·#826(대표 10/31): '공동 업무' 칸 — 함께하는 사람 이름표는 같은 줄 · 더 보기 없이 전부
 *  327차(로컬 11/02 6 — 대표 화면 캡처 '공동 업무도 사람별 묶음처럼 위에 접는 머리줄'): 사람별 묶음과 같은 모양의 접는 머리줄(▾ 이름 · 진행 수 · 지연 수), 기본 펼침 */
function CollabSection({ tasks, onPatch }: { tasks: Task[]; onPatch: (t: Task, b: any) => void }) {
  const [folded, setFolded] = useState(false);
  const today = todayStr();
  const late = tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date < today).length;
  return (
    <section data-group="collab" data-testid="my-collab">
      <h2 className="mb-1.5">
        <button type="button" onClick={() => setFolded((f) => !f)} aria-expanded={!folded} data-testid="my-collab-fold"
          className="flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-1 text-left text-sm font-semibold text-violet-800">
          <ChevronDown className={cx('size-4 shrink-0 text-ink-3 transition-transform', folded && '-rotate-90')} />
          <span className="flex shrink-0 items-center gap-2 whitespace-nowrap"><Users className="size-4" aria-hidden />공동 업무</span>
          <span className="shrink-0 rounded-full bg-violet-100 px-1.5 text-xs font-medium text-violet-800 tabular-nums" title="진행 중" data-testid="my-collab-count">{tasks.length}</span>
          {late > 0 && <span className="shrink-0 rounded-full bg-red-50 px-1.5 text-xs font-medium text-red-600 tabular-nums">지연 {late}</span>}
          <span className="text-xs font-normal text-ink-3 max-sm:basis-full max-sm:pl-6">여러 명이 함께 맡은 업무</span>
        </button>
      </h2>
      {!folded && <div className="overflow-hidden rounded-card border border-violet-200 bg-white shadow-card" data-testid="task-list">
        {/* 308차 #866: 열 이름 한 줄(PC) — 줄의 [상태 132][마감 136][함께 132] 열과 같은 폭·간격 */}
        <div className="hidden items-center gap-3 border-b border-line bg-slate-50/60 px-3 py-1 text-[12px] font-medium text-ink-3 lg:flex" data-testid="collab-head" aria-hidden>
          <span className="min-w-0 flex-1">업무</span><span className="w-[132px] shrink-0">상태</span><span className="w-[136px] shrink-0">마감</span><span className="w-[132px] shrink-0">함께</span>
        </div>
        {/* 12/03 대표 "워크인 공동 업무 → 업무 추가 칸이 안 보임": 공동 업무 묶음에도 추가 줄(맨 위) — 함께 맡을 사람 2명 이상 */}
        <InlineAddTask muted collab placeholder="공동 업무 추가 — 2명 이상 함께 담당" />
        {tasks.map((t) => <div key={t.id} className="border-b border-line last:border-b-0 [&>div]:border-b-0" data-testid="collab-row">
          <ListRow t={t} onPatch={onPatch} handle={NO_HANDLE} collab /></div>)}
      </div>}
    </section>
  );
}

function ListView({ tasks, onPatch, onAck, empty, hint = true, add, tail, sortable, onMove, dragHint }: { tasks: Task[]; onPatch: (t: Task, b: any) => any; onAck?: (t: Task) => void; empty?: React.ReactNode; hint?: boolean; add?: React.ReactNode; tail?: React.ReactNode; sortable?: boolean; onMove?: (t: Task, to: 'top' | 'up' | 'down' | 'bottom') => void; dragHint?: boolean }) {
  const openTask = useContext(OpenTaskCtx);
  if (!tasks.length && tail) return <div className="overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="task-list">{add}{tail}</div>;
  if (!tasks.length && add) return <div className="overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="task-list">{add}<p className="px-4 py-6 text-center text-sm text-ink-3">조건에 맞는 업무가 없습니다</p></div>;
  if (!tasks.length) return <>{empty ?? <Empty title="조건에 맞는 업무가 없습니다" icon={Search}>필터를 바꾸거나 <b>만들기</b>(단축키 N)로 업무를 등록하세요.</Empty>}</>;
  // ↑↓ 로 행 이동, Enter 로 열기
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) || (e.target as HTMLElement).tagName === 'SELECT' || (e.target as HTMLElement).tagName === 'INPUT') return;
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-row]'));
    const i = rows.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Enter' && i >= 0) { e.preventDefault(); openTask(rows[i].dataset.row!); return; }
    if (e.key === 'Enter') return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  return (
    <div className="overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="task-list" onKeyDown={onKey}>
      {add}
      {hint && <SwipeHint sortable={!!sortable} />}
      {sortable ? (
        <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((t) => <SortableRow key={t.id} t={t} onPatch={onPatch} onAck={onAck} onMove={onMove} />)}
        </SortableContext>
      ) : tasks.map((t) => <ListRow key={t.id} t={t} onPatch={onPatch} onAck={onAck} dragHint={dragHint} handle={NO_HANDLE} />)}
      {tail}
    </div>
  );
}

const NO_HANDLE = <span className="hidden w-4 shrink-0 sm:inline-flex" />; // 끌기 손잡이 없는 줄의 같은 폭 빈 자리(238차: 줄 memo 가 깨지지 않게 상수)
/** 목록 행. 모바일에서는 오른쪽으로 밀면 완료(또는 검토 요청), 왼쪽으로 밀면 보류. 238차(#742): memo — 같은 업무·같은 함수면 다시 그리지 않음 */
const ListRow = memo(function ListRow({ t, onPatch, onAck, handle, onMove, dragHint, collab }: { t: Task; onPatch: (t: Task, b: any) => any; onAck?: (t: Task) => void; handle?: React.ReactNode; onMove?: (t: Task, to: 'top' | 'up' | 'down' | 'bottom') => void; dragHint?: boolean; collab?: boolean }) {
  const ST = useSalesTerms(); // #408 영업 원천 배지 이름은 회사 업종 템플릿
  // 방금 추가한 업무는 2초 강조
  const [fresh, setFresh] = useState(() => isFresh(t.id));
  useEffect(() => { if (!fresh) return; const h = setTimeout(() => setFresh(false), 2000); return () => clearTimeout(h); }, [fresh]);
  const { user, dir } = useSession();
  const siteCo = (dir.sites?.length ?? 0) > 0; // #212 담당 현장을 쓰는 회사 — 담당자 옆 현장 표시가 들어갈 만큼 칸을 넓힘(모든 줄 같은 폭)
  const start = useRef<{ x: number; y: number; lock: 'x' | 'y' | null; w: number } | null>(null);
  const [dx, setDx] = useState(0);
  // 밀어서 완료: 기본 꺼짐(설정에서 켬). 켜도 오른쪽으로 행 너비 45% 이상 밀고 손을 뗄 때만, 세로 스크롤 중엔 무시. 보류 밀기는 없앰(실수로 업무가 사라지던 원인)
  // V12 11번: 상태를 바꿀 수 없는 업무는 밀어서 완료도 끔
  const swipeOn = useSwipeSetting() && canSetStatus(t, user.id, nextStatusOnCheck(t, user.role), user.role);
  const rowOpen0 = useRowOpen(t.id, useContext(OpenTaskCtx));
  const selc = useContext(SelectCtx);
  const sq = useContext(SearchCtx); // 348차: 검색 중이면 제목은 두 줄까지 다 보이고(잘린 뒤에 이름이 있을 수 있음) 일치한 줄을 아래에
  const picked = !!selc?.sel.has(t.id);
  // 선택 모드에서는 행을 누르면 선택/해제 (Shift = 범위)
  const rowOpen = selc?.on ? { onClick: (e: React.MouseEvent) => { e.preventDefault(); selc.toggle(t.id, e.shiftKey); } } : rowOpen0;
  const lp = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 정렬이 "직접 순서"가 아니면 끌 수 없음 → 꾹 누르면 안내
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintStart = (e: React.PointerEvent) => {
    // V14 12번: 휴대폰에서 길게 누르면 선택 모드
    // V14 34번: 길게 누르기 = 선택 모드만(진동, 화면 이동 없음). 손을 뗄 때 오는 클릭은 버린다
    lpFired.current = false; // 지난 꾹 누르기 뒤 클릭이 안 와도(안드로이드) 다음 터치를 먹지 않게
    if (e.pointerType === 'touch' && selc && !selc.on) lp.current = setTimeout(() => {
      // 꾹 눌러 끌기(0.4초)가 이미 시작됐으면 선택 모드로 바꾸지 않는다 — 바꾸면 목록이 다시 그려져 끌기가 취소됨
      if (document.querySelector('[data-dragging]')) return;
      selc.enter(t.id); lpFired.current = true; swallowOff.current = swallowNextClick(); try { navigator.vibrate?.(20); } catch {} }, 550);
  };
  const lpFired = useRef(false);
  const swallowOff = useRef<(() => void) | null>(null);
  const hintStop = () => { if (swallowOff.current) { swallowOff.current(); swallowOff.current = null; } if (hintTimer.current) { clearTimeout(hintTimer.current); hintTimer.current = null; } if (lp.current) { clearTimeout(lp.current); lp.current = null; } };
  const right = nextStatusOnCheck(t, user.role);
  const swipe = async (to: TaskStatus) => {
    const before = t.status;
    const r = await onPatch(t, { status: to });
    if (r === false) return;
    if (r?.part) { toast.ok(partMsg(r)); return; } // 대표 10/24: 담당자가 여럿이면 내 몫 완료
    if (to === 'done') toastDone(t.id); // #508 되돌리기는 '완료됨'에서
    else toast.ok(to === 'on_hold' ? '보류로 바꿨습니다' : to === 'review' ? '검토를 요청했습니다' : '다시 진행 중으로 바꿨습니다', { label: '되돌리기', run: () => onPatch({ ...t, status: to, version: t.version + 1 }, { status: before }) });
  };
  return (
    <div className="relative overflow-hidden border-b border-line last:border-b-0">
      {dx !== 0 && (
        <div className={cx('absolute inset-0 flex items-center px-5 text-sm font-semibold text-white', dx > 0 ? 'justify-start bg-green-500' : 'justify-end bg-zinc-500')} aria-hidden>
          {right === 'review' ? '검토 요청' : right === 'done' ? '완료' : '다시 진행'}
        </div>
      )}
      <div tabIndex={0} data-row={t.id} data-task-id={t.id} {...rowOpen}
        onPointerDown={hintStart} onPointerUp={hintStop} onPointerCancel={hintStop} onPointerLeave={hintStop}
        onClickCapture={(e) => { if (lpFired.current) { lpFired.current = false; e.preventDefault(); e.stopPropagation(); } }}
        onContextMenu={(e) => { if (lpFired.current || selc?.on) e.preventDefault(); }}
        style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        onTouchStart={(e) => { if (!swipeOn) return; start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, lock: null, w: (e.currentTarget as HTMLElement).offsetWidth }; }}
        onTouchMove={(e) => {
          const st = start.current; if (!st) return;
          const mx = e.touches[0].clientX - st.x, my = e.touches[0].clientY - st.y;
          if (!st.lock && (Math.abs(mx) > 12 || Math.abs(my) > 12)) st.lock = Math.abs(mx) > Math.abs(my) * 2 ? 'x' : 'y';
          if (st.lock === 'x') setDx(Math.max(0, Math.min(st.w * 0.6, mx)));
        }}
        onTouchEnd={() => {
          const st = start.current; const d = dx; start.current = null; setDx(0);
          if (st?.lock === 'x' && d >= st.w * 0.45) swipe(right);
        }}
        onTouchCancel={() => { start.current = null; setDx(0); }}
        data-fresh={fresh ? '1' : undefined}
        className={cx('group relative flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2 max-lg:flex-wrap max-lg:gap-x-2 max-lg:gap-y-1 hover:bg-slate-50 focus:bg-accent-50 focus:outline-none', picked ? 'bg-brand-50' : fresh ? 'bg-amber-50 ring-2 ring-inset ring-amber-300' : 'bg-white', !dx && 'transition-[transform,background-color]')}>
        {handle}
        {/* V14 44번: 선택 체크박스 홈 — PC 는 줄 왼쪽에 고정 폭(24px) 자리를 늘 비워 두고(제목이 안 움직이게) 그 안 세로 가운데에 16px 체크박스,
            마우스 올림·선택 모드에서만 보임. 휴대폰은 길게 눌러 선택 모드일 때만 자리. (V14 43번: 왼쪽 완료 동그라미 없음) */}
        {selc && (
          <span className={cx('-mr-1 w-6 shrink-0 items-center justify-center', selc.on ? 'flex' : 'hidden md:flex')} data-testid="row-select-slot">
            {selc.on
              ? <input type="checkbox" className="size-5 shrink-0 accent-brand-600 md:size-4" checked={picked} readOnly onClick={(e) => { e.stopPropagation(); selc.toggle(t.id, e.shiftKey); }} aria-label={`${t.title} 선택`} data-testid="row-select" />
              : <input type="checkbox" checked={false} readOnly onClick={(e) => { e.stopPropagation(); selc.enter(t.id); }} aria-label={`${t.title} 선택 시작`} data-testid="row-hover-select"
                  className="size-4 accent-brand-600 opacity-0 group-hover:opacity-100 focus:opacity-100" />}
          </span>
        )}
        {/* 점검 2026-10-16 ①: 1024px 미만(태블릿·좁은 창)은 휴대폰처럼 제목 두 줄 + 아래 줄에 상태·정보 — 고정 열에 제목이 눌리지 않게 */}
        {/* 대표 실기기(10/16): 휴대폰은 오른쪽 마감·담당 칸 때문에 제목이 절반 폭에서 줄바꿈 → 제목은 한 줄 전체 폭, 마감·담당은 아래 줄(상태 칩 옆) */}
        {/* #256(대표 12/08 '노트북 화면에서 업무 이름이 안 보임'): 1024~1599(노트북 1280·1366·1440·1536)는 칩 칸(Meta)을 제목 아래 둘째 줄로 — 제목 줄은 칸 폭 전부.
            1600 이상은 예전처럼 한 줄(제목 → 칩). 요청자 열도 1600부터(#258 데스크톱 12/08: 1440 이 한 줄 + 요청자 열이라 20/83 잘림·가장 좁은 제목 128px)
            #258(1280 입찰 칩이 '현설 …'·'입찰 …' 낱말 하나만 남게 잘림): 1600 미만 제목 줄은 높이 한 줄 고정 + 줄바꿈 — 제목 다음에 다 들어가지 않는 칩은 잘리지 않고 숨은 둘째 줄로(전체는 상세에서) */}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 max-lg:contents min-[1600px]:flex-row min-[1600px]:items-center min-[1600px]:gap-3" data-testid="row-main">
          <span className={cx('flex min-w-0 items-center gap-1.5 max-lg:basis-full max-lg:flex-wrap max-lg:gap-y-1 lg:overflow-hidden min-[1600px]:min-w-[10rem] min-[1600px]:flex-1', sq ? 'flex-wrap' : 'lg:max-[1599px]:h-5 lg:max-[1599px]:flex-wrap lg:max-[1599px]:content-start')} data-testid="row-title">{/* #255(대표 12/08 '업무 이름이 잘 안 보임'): 제목 칸이 남는 폭을 다 씀(예전 55% 상한 → 제목 잘리고 요청자 앞 빈칸). 오른쪽 칩 칸(Meta)은 제 폭만 쓰고 모자라면 줄바꿈 · 대표 11/26 겹침 금지: 넘치는 건 이 칸 안에서 잘림 — 제목은 최소 8rem */}
            {/* 308차 #866: 공동 업무 줄은 우선순위 열 대신 높음·긴급만 제목 앞 깃발(보통·낮음은 안 보임) */}
            {collab && (t.priority === 'urgent' || t.priority === 'high') && <Flag className={cx('size-3.5 shrink-0', t.priority === 'urgent' ? 'fill-red-500 text-red-600' : 'fill-orange-400 text-orange-500')} aria-label={t.priority === 'urgent' ? '긴급' : '높음'} data-testid="row-pri-flag" />}
            <TypeIcon t={t} />
            {/* 대표(10/16): 제목은 한 줄 전체 폭·길면 … (두 줄은 목록이 길어져 눈이 피로) — 전체 제목은 줄을 눌러 상세에서 */}
            {/* 대표 12/18 '공동업무에 글자가 안보입니다': 깃발 뒤 긴 제목이 글자 폭 그대로 줄바꿈 판정을 받아 둘째 줄(높이 h-5 밖)로 밀려 안 보였음 → 제목 기본 폭을 칸의 72%로 잡아 깃발 옆 첫 줄에 남게 */}
            <TaskLink touchToRow id={t.id} className={cx('min-w-0 text-sm font-medium text-ink hover:text-accent-600 hover:underline max-lg:min-w-[min(100%_-_1.5rem,15rem)] max-lg:flex-[1_1_15rem] lg:min-w-[min(16rem,72%)] lg:flex-[1_1_min(16rem,72%)] min-[1600px]:min-w-[8rem]', sq ? 'line-clamp-2 whitespace-normal break-words' : 'truncate', t.status === 'done' && 'text-ink-3 line-through', myPartDone(t, user.id) && 'text-ink-3')}>{sq ? <Hi text={t.title} q={sq} /> : t.title}</TaskLink>
            <CarriedBadge t={t} />
            <RowMarks t={t} tight={!!(t.sales_ref?.bidInfo || t.sales_ref?.kind === 'bid')} />
            {/* 380차 #1017(대표 11/07 '입찰과 본사 그리고 요청, 웹사이트, 문의, 다짐 표기를 없애고 현설과 입찰 마감'): 출처 칩(입찰·리드) 뺌 — 상세에 있음 */}
            {/* 344차(대표 11/02 #925): 발주처가 취소한 공고의 열린 업무 — '공고 취소' 빨간 칩(상세에서 [공고 취소로 완료]) */}
            {/* 380차 #1017: 입찰 업무 줄 = '현설 11/9 11시'(필수면 '필수', 3일 안 빨강, 지나면 회색) · '입찰 마감 11/16 17시' — 정시는 'n시', 분이 있으면 '11:30'(폭이 좁아서) */}
            {/* 395차 #1020(대표 11/08 '현설 표기'): 입찰 업무 줄은 늘 현설 칩 — '현설 11/9 11시 필수'(일시) · '현설 없음' · '현설 공고문 참조' · '현설 필수/임의'(일시 미정) ·
                원천 목록에 정보가 없으면 '현설 공고문 확인'(396차 — K-apt 아닌 공고, 노트북 11/13 다올이음터). 예전엔 일시가 있을 때만 보여 '없음'·'공고문 참조' 업무는 칩이 없었음 */}
            {(t.sales_ref?.bidInfo || t.sales_ref?.kind === 'bid') && (() => { const bi = t.sales_ref.bidInfo; const b = bi?.briefing;
              if (b?.at) { const dd = daysTo(String(b.at)); return (
                <span className={cx('shrink-0 rounded-full px-1.5 text-[11px] font-medium min-[1600px]:min-w-[2.5rem] min-[1600px]:shrink-[4] min-[1600px]:truncate', dd < 0 ? 'bg-slate-100 text-ink-3' : dd <= 3 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800')} data-testid="row-bid-briefing" data-kind="at" data-past={dd < 0 || undefined}
                  title={`현장설명회${b.required ? '(필수)' : ''}${b.place ? ` · ${b.place}` : ''}`}>현설 {hourShort(String(b.at))}{b.required ? ' 필수' : ''}</span>); }
              const [label, kind, tone, tip] = bi?.briefingNone ? ['현설 없음', 'none', 'bg-slate-100 text-ink-2', '현장설명회 없음(원천 공고)']
                : b?.kind === '공고문 참조' ? ['현설 공고문 참조', 'ref', 'bg-amber-50 text-amber-800', '현장설명회 여부·일시는 공고문에 — 공고문을 확인하세요']
                : b?.kind === '필수' || b?.kind === '임의' ? [`현설 ${b.kind}`, 'kind', 'bg-amber-50 text-amber-800', `현장설명회 ${b.kind} — 일시는 공고문 확인`]
                : ['현설 공고문 확인', 'unknown', 'bg-white text-ink-2 ring-1 ring-line', '원천 공고 목록에 현장설명회 정보가 없습니다(나라장터 등) — 공고문(첨부)에서 확인하세요. K-apt·KG2B 공고는 정기 실행이 다시 읽으면 바뀝니다'];
              return <span className={cx('shrink-0 rounded-full px-1.5 text-[11px] font-medium min-[1600px]:min-w-[2.5rem] min-[1600px]:shrink-[4] min-[1600px]:truncate', tone)} data-testid="row-bid-briefing" data-kind={kind} title={tip}>{label}</span>; })()}
            {t.sales_ref?.bidInfo?.deadline && (() => { const dd = daysTo(String(t.sales_ref.bidInfo.deadline)); return (
              <span className={cx('shrink-0 rounded-full px-1.5 text-[11px] font-medium min-[1600px]:min-w-[2.5rem] min-[1600px]:shrink-[4] min-[1600px]:truncate', dd < 0 ? 'bg-slate-100 text-ink-3' : 'bg-slate-100 text-ink-2')} data-testid="row-bid-close" title="입찰 마감(서류 제출)">입찰 마감 {hourShort(String(t.sales_ref.bidInfo.deadline))}</span>); })()}
            {t.assigned_by_rule && <span className="shrink-0 rounded-full bg-violet-50 px-1.5 text-[12px] font-medium min-[1600px]:min-w-[2.5rem] min-[1600px]:shrink-[4] min-[1600px]:truncate text-violet-800" title="담당자 지정 규칙으로 배정됨" data-testid="row-rule-badge">규칙 배정</span>}
            {t.space && SPACE_META[t.space as 'sales' | 'marketing'] && !(collab && t.sales_ref?.kind) && <span className="shrink-0 rounded-full px-1.5 text-[12px] font-medium min-[1600px]:min-w-[2.5rem] min-[1600px]:shrink-[4] min-[1600px]:truncate" style={{ background: SPACE_META[t.space as 'sales' | 'marketing'].soft, color: SPACE_META[t.space as 'sales' | 'marketing'].color }} data-testid="row-space">{SPACE_META[t.space as 'sales' | 'marketing'].short}</span>}
            {/* 348차(대표 '아름까지만 검색해도 풀네임 다 보이게'): 어디에 맞았는지 한 줄 — 설명·댓글·체크리스트·첨부·하위 업무, 낱말 전체 */}
            {sq && t.match?.text && <span className="line-clamp-2 basis-full text-xs text-ink-2" data-testid="row-match">{t.match.in}: <Hi text={t.match.text} q={sq} /></span>}
          </span>
          {/* CI 12/10(390 겹침): 마감·담당 칸이 자리를 차지하면 이 칸이 0 가까이 줄어 상태 칩(줄바꿈 안 함)이 마감 칩 위로 넘침 → 휴대폰은 최소 폭 = 가장 넓은 칩, 모자라면 마감·담당이 다음 줄로 */}
          <span className="min-w-0 max-lg:min-w-min max-lg:flex-1 lg:contents"><Meta t={t} onPatch={onPatch} collab={collab} /></span>
        </div>
        {onAck && <Button size="sm" variant="secondary" onClick={() => onAck(t)} aria-label={`${t.title} 확인`}>확인</Button>}
        {/* 308차 #866(대표 '마감일·진행상황 위아래 정렬이 좌우로 깨져 보인다'): 오른쪽 열은 고정 폭·왼쪽 맞춤 — 공동 업무 줄은 요청자·우선순위 열 없이 [상태][마감][함께] */}
        {/* #255(대표 12/08 '요청자에 이름 직함만'): 얼굴·직함 배지 없이 '홍길동 팀장' 글자만, 길면 칸 안에서 … · 누르면 바꾸기 그대로 */}
        {!collab && <span className={cx('hidden min-w-0 shrink-0 justify-start min-[1600px]:flex', COL.req)} data-testid="requester-cell"><AssigneePicker role="요청자" value={t.requested_by} name={t.requested_by_name} textOnly onChange={(v) => v && onPatch(t, { requestedById: v })} /></span>}
        {!collab && <span className={cx('hidden shrink-0 justify-start lg:flex', COL.pri)} data-testid="priority-cell"><PriorityPicker value={t.priority} label={`${t.title} 우선순위`} onChange={(v) => onPatch(t, { priority: v })} /></span>}
        <span className={cx('hidden shrink-0 justify-start overflow-hidden lg:inline-flex', COL.st)} data-testid="status-cell"><StatusChip t={t} onPatch={onPatch} plain={collab} /></span>
        <DueEdit t={t} onPatch={onPatch} />
        {collab
          ? <span className="inline-flex shrink-0 items-center lg:w-[132px] lg:justify-start" data-testid="people-cell" data-batch={t.batch && t.batch.total > 1 ? `${t.batch.done}/${t.batch.total}` : undefined} title={t.batch && t.batch.total > 1 ? `담당자별로 같이 만든 업무 — 완료 ${t.batch.done}/${t.batch.total}` : undefined}><CollabFaces t={t} uid={user.id} /></span>
          : <span className={cx('inline-flex shrink-0 items-center lg:justify-start', siteCo ? 'lg:w-[148px]' : 'lg:w-[72px]')} data-testid="people-cell">{/* 폭은 열 제목 peopleW 와 같음 */}<AssigneePicker value={t.assignee_id} name={t.assignee_name} onChange={(v) => onPatch(t, { assigneeId: v })} /><CoBadge t={t} /></span>}
        {onMove && <OrderMenu title={t.title} onMove={(to) => onMove(t, to)} />}
      </div>
    </div>
  );
});

function BoardCard({ t }: { t: Task }) {
  const selc = useContext(SelectCtx);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: t.id, data: t, disabled: !!selc?.on });
  const cardOpen0 = useRowOpen(t.id, useContext(OpenTaskCtx));
  // V14 20번: 보드에서도 선택 모드 — 카드를 누르면 선택/해제
  const cardOpen = selc?.on ? { onClick: (e: React.MouseEvent) => { e.preventDefault(); selc.toggle(t.id, e.shiftKey); } } : cardOpen0;
  const picked = !!selc?.sel.has(t.id);
  const stripe = t.priority === 'urgent' ? 'before:bg-red-500' : t.priority === 'high' ? 'before:bg-orange-400' : 'before:bg-transparent';
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} {...cardOpen} data-task-id={t.id}
      style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      className={cx('relative cursor-grab touch-none overflow-hidden rounded-input border border-line bg-white p-3 shadow-card transition-shadow before:absolute before:inset-y-0 before:left-0 before:w-[3px] hover:border-slate-300 hover:shadow-pop',
        stripe, isDragging && 'z-50 rotate-1 cursor-grabbing opacity-90 shadow-pop ring-2 ring-accent-500/40', picked && 'ring-2 ring-brand-600')}>
      <div className="flex items-start gap-1.5">
        {selc?.on && <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand-600" checked={picked} readOnly aria-label={`${t.title} 선택`} data-testid="card-select" />}
        <TypeIcon t={t} />
        <TaskLink id={t.id} className={cx('line-clamp-2 text-sm font-medium leading-snug text-ink hover:text-accent-600 hover:underline', t.status === 'done' && 'text-ink-3 line-through')}>{t.title}</TaskLink>
        <CarriedBadge t={t} />
        <RowMarks t={t} tight />
      </div>
      <div className="mt-1.5"><Meta t={t} compact /></div>
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          {t.due_date ? <DueChip due={t.due_date} status={t.status} /> : <span className="text-xs text-ink-3">마감 없음</span>}
          <PriorityTag p={t.priority} label={false} />
        </span>
        <span className="inline-flex items-center"><Avatar id={t.assignee_id} name={t.assignee_name} size={24} /><CoBadge t={t} /></span>
      </div>
      <span className="sr-only">{t.due_date ? fmtDate(t.due_date) : ''}</span>
    </div>
  );
}
function Column({ status, tasks }: { status: TaskStatus; tasks: Task[] }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <div ref={setNodeRef} className={cx('flex w-72 shrink-0 flex-col rounded-card border-t-[3px] bg-slate-100/70 p-2 transition-colors sm:w-auto', isOver && 'bg-accent-50 ring-2 ring-accent-500/30')}
      style={{ borderTopColor: STATUS_TONE[status].bar }} data-column={status}>
      <div className="mb-2 flex items-center justify-between px-1 pt-0.5">
        <span className="text-sm font-semibold text-ink">{STATUS_LABEL[status]}</span>
        <span className="rounded-full bg-white px-2 text-xs font-medium text-ink-2 tabular-nums shadow-card">{tasks.length}</span>
      </div>
      <div className="flex min-h-[96px] flex-col gap-2">
        {tasks.map((t) => <BoardCard key={t.id} t={t} />)}
        {!tasks.length && <div className={cx('flex flex-1 items-center justify-center rounded-input border-2 border-dashed text-xs', isOver ? 'border-accent-500 text-accent-600' : 'border-slate-200 text-ink-3')}>여기로 끌어 놓기</div>}
      </div>
    </div>
  );
}
function BoardView({ tasks, onPatch }: { tasks: Task[]; onPatch: (t: Task, b: any) => void }) {
  const { user } = useSession();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }));
  const end = (e: DragEndEvent) => {
    const t = e.active.data.current as Task;
    const to = e.over?.id as TaskStatus | undefined;
    if (!t || !to || to === t.status) return;
    if (!canSetStatus(t, user.id, to, user.role)) { toast.info(NOT_MINE); return; } // V12 11번
    onPatch(t, { status: to });
  };
  return (
    <DndContext sensors={sensors} onDragEnd={end}>
      <div className="flex gap-3 overflow-x-auto pb-2 sm:grid sm:grid-cols-5" data-testid="board">
        {STATUSES.map((s) => <Column key={s} status={s} tasks={tasks.filter((t) => t.status === s)} />)}
      </div>
    </DndContext>
  );
}

function addDays(d: string, n: number) {
  const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10);
}
function diffDays(a: string, b: string) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }

// 238차(#742): 달력 보기는 누를 때 받음(FullCalendar 를 목록 화면 코드에서 뺌)
const TaskMonthCalendar = dynamic(() => import('./TaskMonthCalendar').then((m) => m.TaskMonthCalendar), { ssr: false, loading: () => <Skeleton rows={6} /> });
function CalendarView({ tasks, onPatch }: { tasks: Task[]; onPatch: (t: Task, b: any) => void }) {
  const openTask = useContext(OpenTaskCtx);
  return <TaskMonthCalendar tasks={tasks} onPatch={onPatch} onOpen={openTask} />;
}

/**
 * 타임라인 (V12 12번): 시작일이 없으면 배정일(없으면 만든 날)→마감을 옅은 기간으로, 진한 막대는 실제 시작~마감.
 * 막대가 좁으면 제목을 막대 오른쪽 바깥에 전체로, 마우스를 올리면 툴팁. 왼쪽 업무 열 280px·끌어서 폭 조절,
 * 2주(기본)·6주·3달 확대/축소, 오늘 세로선, 상태별 색·범례. 휴대폰은 기간 목록.
 */
const ZOOMS = { '2w': { days: 14, label: '2주' }, '6w': { days: 42, label: '6주' }, '3m': { days: 91, label: '3달' } } as const;
type Zoom = keyof typeof ZOOMS;
const TL_TONE: Record<TaskStatus, string> = { todo: '#94a3b8', in_progress: '#3b82f6', review: '#8b5cf6', on_hold: '#f97316', done: '#22c55e' };
function TimelineView({ tasks, onPatch }: { tasks: Task[]; onPatch: (t: Task, b: any) => void }) {
  const monday = () => { const d = new Date(todayStr() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const [anchor, setAnchor] = useState(monday);
  const [zoom, setZoom] = useState<Zoom>(() => { try { const z = localStorage.getItem('wos_tl_zoom'); return z && z in ZOOMS ? (z as Zoom) : '2w'; } catch { return '2w'; } });
  const [leftW, setLeftW] = useState(() => { try { return Math.min(560, Math.max(180, Number(localStorage.getItem('wos_tl_left')) || 280)); } catch { return 280; } });
  const DAYS = ZOOMS[zoom].days;
  const step = zoom === '3m' ? 28 : 7;
  const days = Array.from({ length: DAYS }, (_, i) => addDays(anchor, i));
  const rows = tasks.filter((t) => t.due_date || t.start_date);
  const gridRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; kind: 'move' | 'end'; x0: number; dx: number } | null>(null);
  const [resize, setResize] = useState<{ x0: number; w0: number } | null>(null);
  const colW = () => (gridRef.current ? gridRef.current.clientWidth / DAYS : 30);
  const today = todayStr();
  const pickZoom = (z: Zoom) => { setZoom(z); try { localStorage.setItem('wos_tl_zoom', z); } catch {} };
  const dayOf = (iso?: string | null) => (iso ? dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(iso)) : null);
  function span(t: Task) {
    const s = t.start_date && (!t.due_date || t.start_date <= t.due_date) ? t.start_date : (t.due_date ?? t.start_date)!;
    const e = t.due_date ?? s;
    // 시작일이 없으면 배정일(없으면 만든 날)부터 옅은 기간
    const implied = !t.start_date ? dayOf((t as any).assigned_at ?? t.created_at) : null;
    return { s, e, implied: implied && implied < s ? implied : null };
  }
  function finish() {
    if (resize) { setResize(null); try { localStorage.setItem('wos_tl_left', String(leftW)); } catch {} }
    if (!drag) return;
    const t = rows.find((r) => r.id === drag.id)!;
    const n = Math.round(drag.dx / colW());
    setDrag(null);
    if (!n) return;
    const due = t.due_date ?? t.start_date!;
    if (drag.kind === 'move') onPatch(t, { dueDate: addDays(due, n), ...(t.start_date ? { startDate: addDays(t.start_date, n) } : {}) });
    else {
      const nd = addDays(due, n);
      if (t.start_date && nd < t.start_date) return toast.error('마감일은 시작일보다 빠를 수 없습니다');
      onPatch(t, { dueDate: nd });
    }
  }
  const pct = (i: number) => `${(i / DAYS) * 100}%`;
  const todayIdx = diffDays(anchor, today);
  const label = (d: string) => (zoom === '3m' ? (Number(d.slice(8)) === 1 || d === days[0] ? `${Number(d.slice(5, 7))}/${Number(d.slice(8))}` : new Date(d + 'T00:00:00Z').getUTCDay() === 1 ? String(Number(d.slice(8))) : '') : String(Number(d.slice(8))));
  return (
    <div className="overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="timeline"
      onPointerMove={(e) => { if (resize) setLeftW(Math.min(560, Math.max(180, resize.w0 + e.clientX - resize.x0))); else if (drag) setDrag({ ...drag, dx: e.clientX - drag.x0 }); }}
      onPointerUp={finish} onPointerLeave={finish}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-sm">
        <div className="flex gap-1">
          <Button size="sm" variant="secondary" onClick={() => setAnchor(addDays(anchor, -step))}>‹ 이전</Button>
          <Button size="sm" variant="secondary" onClick={() => setAnchor(monday())}>오늘</Button>
          <Button size="sm" variant="secondary" onClick={() => setAnchor(addDays(anchor, step))}>다음 ›</Button>
        </div>
        <span className="font-medium text-ink-2 tabular-nums">{fmtDate(days[0])} ~ {fmtDate(days[DAYS - 1])}</span>
        <div className="flex rounded-input border border-line p-0.5 text-xs" role="tablist" aria-label="타임라인 범위">
          {(Object.keys(ZOOMS) as Zoom[]).map((z) => <button key={z} role="tab" aria-selected={zoom === z} onClick={() => pickZoom(z)} className={cx('rounded px-2 py-1', zoom === z ? 'bg-brand-600 font-semibold text-white' : 'text-ink-2 hover:bg-slate-100')}>{ZOOMS[z].label}</button>)}
        </div>
      </div>
      <div className="flex flex-wrap gap-3 border-b border-line px-3 py-1.5 text-[12px] text-ink-2" data-testid="timeline-legend">
        {STATUSES.map((st) => <span key={st} className="inline-flex items-center gap-1"><i className="inline-block size-2.5 rounded-sm" style={{ background: TL_TONE[st] }} />{STATUS_LABEL[st]}</span>)}
        <span className="inline-flex items-center gap-1"><i className="inline-block h-2.5 w-4 rounded-sm bg-slate-300/60" />배정~마감(시작일 없음)</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm ring-2 ring-red-500" />기한 지남</span>
      </div>
      {/* 휴대폰: 기간 목록 */}
      <ul className="divide-y divide-line sm:hidden" data-testid="timeline-list">
        {!rows.length && <li className="p-6 text-center text-sm text-ink-2">날짜가 있는 업무가 없습니다</li>}
        {rows.map((t) => { const { s, e, implied } = span(t); return (
          <li key={t.id} className="flex items-center gap-2 px-3 py-2 text-sm" data-task-id={t.id}>
            <span className="w-1 self-stretch rounded" style={{ background: TL_TONE[t.status] }} />
            <span className="min-w-0 flex-1"><TaskLink id={t.id} className="block truncate font-medium">{t.title}</TaskLink>
              <span className={cx('text-xs tabular-nums', t.status !== 'done' && e < today ? 'font-semibold text-red-600' : 'text-ink-2')}>{fmtDate(implied ?? s)}{(implied ?? s) !== e ? ` ~ ${fmtDate(e)}` : ''} · {STATUS_LABEL[t.status]}{t.assignee_name ? ` · ${t.assignee_name}` : ''}</span></span>
          </li>); })}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <div style={{ minWidth: leftW + Math.max(560, DAYS * (zoom === '2w' ? 56 : zoom === '6w' ? 22 : 10)) }}>
          <div className="flex border-b border-line bg-slate-50 text-[12px] text-ink-2">
            <div className="relative shrink-0 px-3 py-1.5 font-medium" style={{ width: leftW }}>업무
              <span role="separator" aria-label="업무 열 폭 조절" className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-accent-500/40"
                onPointerDown={(e) => { e.preventDefault(); setResize({ x0: e.clientX, w0: leftW }); }} />
            </div>
            <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${DAYS}, 1fr)` }}>
              {days.map((d) => <div key={d} className={cx('border-l border-line py-1.5 text-center tabular-nums', [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay()) && 'bg-slate-100/70 text-ink-3', d === today && '!bg-accent-600 font-bold !text-white')}>{label(d)}</div>)}
            </div>
          </div>
          {!rows.length && <div className="p-8 text-center text-sm text-ink-2">날짜가 있는 업무가 없습니다</div>}
          {rows.map((t) => {
            const { s, e, implied } = span(t);
            let from = diffDays(anchor, s), to = diffDays(anchor, e);
            const imFrom = implied ? Math.max(0, diffDays(anchor, implied)) : null;
            const dx = drag?.id === t.id ? drag.dx : 0;
            const visible = to >= 0 && from < DAYS;
            from = Math.max(0, from); to = Math.min(DAYS - 1, to);
            const narrow = (to - from + 1) * (zoom === '2w' ? 56 : zoom === '6w' ? 22 : 10) < 110; // 좁으면 제목을 막대 밖에
            const late = t.status !== 'done' && e < today;
            const tip = `${t.title}\n${implied ? `배정 ${implied} → ` : ''}${s === e ? `마감 ${e}` : `${s} ~ ${e}`} · ${STATUS_LABEL[t.status]}${t.assignee_name ? ` · ${t.assignee_name}` : ''}`;
            return (
              <div key={t.id} className="flex border-b border-line text-xs last:border-b-0 hover:bg-slate-50" data-task-id={t.id}>
                <span className="flex shrink-0 items-center gap-2 px-3 py-2" style={{ width: leftW }}>
                  <Avatar id={t.assignee_id} name={t.assignee_name} size={20} />
                  <TaskLink id={t.id} className="truncate font-medium text-ink hover:underline">{t.title}</TaskLink>
                </span>
                <div ref={gridRef} className="relative min-h-[36px] flex-1">
                  {todayIdx >= 0 && todayIdx < DAYS && <span className="pointer-events-none absolute inset-y-0 w-px bg-accent-500/70" style={{ left: pct(todayIdx + 0.5) }} aria-hidden data-today-line />}
                  {visible && imFrom !== null && imFrom < from && (
                    <div className="pointer-events-none absolute top-1/2 h-4 -translate-y-1/2 rounded-l-md" style={{ left: pct(imFrom), width: pct(from - imFrom), background: TL_TONE[t.status], opacity: 0.22 }} data-implied />
                  )}
                  {visible && t.task_type === 'milestone' && (
                    <div className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] bg-violet-500 shadow-card"
                      style={{ left: `calc(${((to + 0.5) / DAYS) * 100}% + ${drag?.id === t.id ? dx : 0}px)`, cursor: 'grab' }}
                      onPointerDown={(ev) => { (ev.target as HTMLElement).setPointerCapture?.(ev.pointerId); setDrag({ id: t.id, kind: 'move', x0: ev.clientX, dx: 0 }); }}
                      title={`${s} ~ ${e}`} aria-label={`마일스톤 ${t.title}`} />
                  )}
                  {visible && t.task_type !== 'milestone' && (
                    <div className={cx('absolute top-1/2 flex h-6 -translate-y-1/2 select-none items-center rounded-md px-1.5 text-[12px] font-medium text-white shadow-card touch-none', late && 'ring-2 ring-red-500')}
                      data-bar style={{ background: TL_TONE[t.status], left: `calc(${pct(from)} + ${drag?.id === t.id && drag.kind === 'move' ? dx : 0}px)`, width: `calc(${pct(to - from + 1)} + ${drag?.id === t.id && drag.kind === 'end' ? dx : 0}px)`, cursor: 'grab' }}
                      onPointerDown={(ev) => { (ev.target as HTMLElement).setPointerCapture?.(ev.pointerId); setDrag({ id: t.id, kind: 'move', x0: ev.clientX, dx: 0 }); }}
                      title={tip} data-range={`${s} ~ ${e}`} aria-label={tip}>
                      {!narrow && <span className="truncate">{t.title}</span>}
                      {narrow && <span className="pointer-events-none absolute left-full top-1/2 ml-1.5 -translate-y-1/2 whitespace-nowrap font-medium text-ink" data-outside-title>{t.title}</span>}
                      <span className="absolute right-0 top-0 h-full w-2 cursor-ew-resize rounded-r bg-black/20"
                        onPointerDown={(ev) => { ev.stopPropagation(); setDrag({ id: t.id, kind: 'end', x0: ev.clientX, dx: 0 }); }} aria-label="마감일 조정" />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** B-3 프로젝트 목록: 섹션별 묶음, 섹션 추가·이름 변경·순서·삭제, 업무를 끌어 다른 섹션으로 이동, 섹션마다 업무 추가 */
function SectionedList({ projectId, sections, tasks, onPatch, reloadSections, reloadTasks }: {
  projectId: string; sections: Section[]; tasks: Task[]; onPatch: (t: Task, b: any) => void; reloadSections: () => void; reloadTasks: () => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }));
  const [adding, setAdding] = useState<string | null | undefined>(undefined); // 업무 추가할 섹션 (null = 섹션 없음)
  const groups = [...sections.map((s) => ({ id: s.id as string | null, name: s.name })), { id: null, name: '섹션 없음' }];
  async function call(fn: () => Promise<unknown>) { try { await fn(); reloadSections(); reloadTasks(); } catch (e: any) { toast.error(e.message); } }
  const end = (e: DragEndEvent) => {
    const t = e.active.data.current as Task;
    const to = e.over?.id as string | undefined;
    if (!t || !to) return;
    const sec = to === 'section:none' ? null : to.slice(8);
    if ((t.section_id ?? null) !== sec) onPatch(t, { sectionId: sec });
  };
  return (
    <DndContext sensors={sensors} onDragEnd={end}>
      <div className="space-y-3" data-testid="sectioned-list">
        {groups.map((g, i) => {
          const all = tasks.filter((t) => (t.section_id ?? null) === g.id);
          const items = all.filter((t) => t.status !== 'done'); const done = all.filter((t) => t.status === 'done'); // #508 완료는 섹션 맨 아래 '완료됨'
          if (g.id === null && !all.length && sections.length) return null;
          return (
            <SectionGroup key={g.id ?? 'none'} id={g.id} name={g.name} count={items.length}
              onRename={g.id ? (name) => call(() => api(`/api/sections/${g.id}`, { method: 'PATCH', body: { name } })) : undefined}
              onDelete={g.id ? () => confirm(`'${g.name}' 섹션을 삭제할까요? 업무는 '섹션 없음'으로 옮겨집니다.`) && call(() => api(`/api/sections/${g.id}`, { method: 'DELETE' })) : undefined}
              onMove={g.id ? (dir) => {
                const j = i + dir; if (j < 0 || j >= sections.length) return;
                const a = sections[i], b = sections[j];
                call(async () => { await api(`/api/sections/${a.id}`, { method: 'PATCH', body: { sort: b.sort } }); await api(`/api/sections/${b.id}`, { method: 'PATCH', body: { sort: a.sort } }); });
              } : undefined}
              onAdd={() => setAdding(g.id)}>
              {items.map((t) => <DraggableRow key={t.id} t={t} onPatch={onPatch} />)}
              {!items.length && <div className="px-4 py-3 text-center text-xs text-ink-3">업무를 여기로 끌어 오거나 아래에 바로 추가하세요</div>}
              <InlineAddTask projectId={projectId} sectionId={g.id} placeholder={`${g.name}에 업무 추가 — 제목 입력 후 Enter`} />
              {done.length > 0 && <div className="px-1 pb-1"><DoneFold tasks={done} onPatch={onPatch} /></div>}
            </SectionGroup>
          );
        })}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const f = e.currentTarget; const name = (f.elements.namedItem('sec') as HTMLInputElement).value.trim(); if (name) call(() => api(`/api/projects/${projectId}/sections`, { body: { name } })).then(() => f.reset()); }}>
          <input name="sec" className={cx(inputCls, 'max-w-xs')} placeholder="새 섹션 이름 (예: 준비, 진행, 마감)" aria-label="새 섹션 이름" />
          <Button type="submit" variant="secondary" size="sm">+ 섹션 추가</Button>
        </form>
      </div>
      <QuickAddTask open={adding !== undefined} onClose={() => setAdding(undefined)} defaults={{ projectId, sectionId: adding ?? undefined }} onCreated={() => { setAdding(undefined); reloadTasks(); }} />
    </DndContext>
  );
}

function SectionGroup({ id, name, count, children, onRename, onDelete, onMove, onAdd }: {
  id: string | null; name: string; count: number; children: React.ReactNode;
  onRename?: (n: string) => void; onDelete?: () => void; onMove?: (d: -1 | 1) => void; onAdd: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: id ? `section:${id}` : 'section:none' });
  const [edit, setEdit] = useState(false);
  return (
    <section ref={setNodeRef} className={cx('overflow-hidden rounded-card border border-line bg-white shadow-card', isOver && 'ring-2 ring-accent-500/40')} data-section={id ?? 'none'}>
      <div className="flex items-center gap-1 border-b border-line bg-slate-50/60 px-3 py-1.5">
        {edit && onRename ? (
          <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); (e.currentTarget.elements.namedItem('n') as HTMLInputElement).blur(); }}>
            {/* 저장 버튼 없이: Enter 또는 칸을 벗어나면 저장, Esc 취소 */}
            <input name="n" defaultValue={name} autoFocus enterKeyHint="done" className="rounded border px-2 py-0.5 text-sm" aria-label="섹션 이름"
              onKeyDown={(e) => { if (e.key === 'Escape') { (e.currentTarget as HTMLInputElement).dataset.cancel = '1'; setEdit(false); } }}
              onBlur={(e) => { const v = e.currentTarget.value.trim(); if (e.currentTarget.dataset.cancel !== '1' && v && v !== name) onRename(v); setEdit(false); }} />
          </form>
        ) : <h2 className="flex items-center gap-2 text-sm font-semibold" onDoubleClick={() => onRename && setEdit(true)}>{name} <span className="rounded-full bg-white px-1.5 text-xs font-medium text-ink-2 shadow-card tabular-nums">{count}</span></h2>}
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={onAdd}>+ 업무 추가</Button>
        {onRename && !edit && <Button size="sm" variant="ghost" onClick={() => setEdit(true)}>이름 변경</Button>}
        {onMove && <><Button size="sm" variant="ghost" onClick={() => onMove(-1)} aria-label={`${name} 위로`}>↑</Button><Button size="sm" variant="ghost" onClick={() => onMove(1)} aria-label={`${name} 아래로`}>↓</Button></>}
        {onDelete && <Button size="sm" variant="ghost" className="text-red-600" onClick={onDelete}>삭제</Button>}
      </div>
      <div className="divide-y divide-line">{children}</div>
    </section>
  );
}

function DraggableRow({ t, onPatch }: { t: Task; onPatch: (t: Task, b: any) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: t.id, data: t });
  return (
    <div ref={setNodeRef} style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      className={cx('group flex min-h-[44px] items-center gap-2.5 bg-white px-2 py-2 hover:bg-slate-50', isDragging && 'relative z-50 opacity-90 shadow-pop')} data-task-id={t.id}>
      <span {...listeners} {...attributes} className="cursor-grab touch-none select-none px-0.5 text-slate-300 group-hover:text-slate-500" aria-label={`${t.title} 끌어서 이동`}><GripVertical className="size-4" /></span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-3">
        <span className="flex min-w-0 items-center gap-1.5 sm:max-w-[55%] sm:shrink-0">
          <TypeIcon t={t} />
          <TaskLink id={t.id} className={cx('truncate text-sm font-medium text-ink hover:text-accent-600 hover:underline', t.status === 'done' && 'text-ink-3 line-through')}>{t.title}</TaskLink>
        </span>
        <Meta t={t} compact />
      </div>
      <span className="hidden w-[60px] justify-end sm:flex"><PriorityTag p={t.priority} /></span>
      <StatusChip t={t} onPatch={onPatch} />
      <span className="hidden sm:inline-flex"><DueEdit t={t} onPatch={onPatch} /></span>
      <span className="inline-flex items-center"><AssigneePicker value={t.assignee_id} name={t.assignee_name} onChange={(v) => onPatch(t, { assigneeId: v })} /><CoBadge t={t} /></span>
    </div>
  );
}
/** #475 함께 맡은 담당자 수(+n) — 첫 담당자 아바타 옆, 이름·내 몫 완료는 툴팁 */
function CoBadge({ t }: { t: Task }) {
  const co = coOf(t);
  if (!co.length) return null;
  return <span className="ml-0.5 shrink-0 rounded-full bg-slate-100 px-1 text-[12px] font-semibold tabular-nums text-ink-2" title={`담당: ${partsOf(t).map((c) => `${c.name}${c.done ? '(완료)' : ''}`).join(', ')}`} data-testid="row-co">+{co.length}</span>;
}

/** 보드 열 = 섹션 */
function SectionBoard({ sections, tasks, onPatch }: { sections: Section[]; tasks: Task[]; onPatch: (t: Task, b: any) => void }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }));
  const cols = [...sections.map((s) => ({ id: s.id as string | null, name: s.name })), { id: null, name: '섹션 없음' }];
  const end = (e: DragEndEvent) => {
    const t = e.active.data.current as Task;
    const to = e.over?.id as string | undefined;
    if (!t || !to) return;
    const sec = to === 'section:none' ? null : to.slice(8);
    if ((t.section_id ?? null) !== sec) onPatch(t, { sectionId: sec });
  };
  return (
    <DndContext sensors={sensors} onDragEnd={end}>
      <div className="flex gap-3 overflow-x-auto pb-2" data-testid="section-board">
        {cols.map((c) => <SectionColumn key={c.id ?? 'none'} id={c.id} name={c.name} tasks={tasks.filter((t) => (t.section_id ?? null) === c.id)} />)}
      </div>
    </DndContext>
  );
}
function SectionColumn({ id, name, tasks }: { id: string | null; name: string; tasks: Task[] }) {
  const { setNodeRef, isOver } = useDroppable({ id: id ? `section:${id}` : 'section:none' });
  return (
    <div ref={setNodeRef} className={cx('flex w-72 shrink-0 flex-col rounded-lg p-2', isOver ? 'bg-brand-100' : 'bg-slate-100')} data-column={`section:${id ?? 'none'}`}>
      <div className="mb-2 flex items-center justify-between px-1 text-sm font-semibold">{name}<span className="text-xs font-normal text-slate-500">{tasks.length}</span></div>
      <div className="flex min-h-[80px] flex-col gap-2">{tasks.map((t) => <BoardCard key={t.id} t={t} />)}</div>
    </div>
  );
}

/** 밀어서 완료 설정(이 기기): 기본 꺼짐 */
export function useSwipeSetting() {
  const [on, setOn] = useState(false);
  useEffect(() => { try { setOn(localStorage.getItem('wos_swipe_done') === '1'); } catch {} }, []);
  return on;
}
function SwipeHint({ sortable }: { sortable: boolean }) {
  const on = useSwipeSetting();
  // V14 34번: 순서 바꾸기 안내는 "직접 순서"일 때만(⇅ 로 이동). 마감일순(기본)에서는 길게 누르면 선택
  const text = sortable ? (on ? '행을 오른쪽 끝까지 밀면 완료 · ⇅ 로 순서 바꾸기' : '⇅ 버튼으로 순서 바꾸기 · 꾹 누르면 선택') : on ? '행을 오른쪽 끝까지 밀면 완료 · 꾹 누르면 선택' : null;
  return text ? <p className="border-b border-line bg-slate-50 px-3 py-1 text-[12px] text-ink-3 sm:hidden">{text}</p> : null;
}

/** V6 6번 엑셀 내려받기: 화면 필터 그대로 + 기간(마감일·완료일·생성일 기준) */
function ExportTasks({ qs, onClose }: { qs: string; onClose: () => void }) {
  const today = todayStr();
  const ym = today.slice(0, 7);
  const lastM = (() => { const d = new Date(ym + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  const endOf = (m: string) => { const d = new Date(m + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
  const [basis, setBasis] = useState<'due' | 'done' | 'created'>('due');
  const [range, setRange] = useState<'this' | 'last' | 'year' | 'all' | 'custom'>('this');
  const [start, setStart] = useState(ym + '-01'); const [end, setEnd] = useState(endOf(ym));
  const [split, setSplit] = useState(false);
  const period = range === 'this' ? [ym + '-01', endOf(ym)] : range === 'last' ? [lastM + '-01', endOf(lastM)] : range === 'year' ? [today.slice(0, 4) + '-01-01', today.slice(0, 4) + '-12-31'] : range === 'custom' ? [start, end] : [null, null];
  const p = new URLSearchParams(qs); p.delete('includeDone'); p.delete('limit');
  p.set('basis', basis); if (period[0]) p.set('start', period[0]); if (period[1]) p.set('end', period[1]); if (split) p.set('split', '1');
  const url = `/api/export/tasks?${p}`;
  return (
    <Modal open onClose={onClose} title="업무 엑셀로 내려받기">
      <div className="space-y-3 text-sm" data-testid="export-tasks">
        <p className="text-ink-2">지금 화면의 사람·상태·검색 조건이 그대로 적용됩니다. 삭제한 업무는 빠집니다.</p>
        <label className="flex items-center gap-2">기준<select className={inputCls} value={basis} onChange={(e) => setBasis(e.target.value as typeof basis)} aria-label="기간 기준"><option value="due">마감일</option><option value="done">완료일</option><option value="created">만든 날</option></select></label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="기간">
          {([['this', '이번 달'], ['last', '지난달'], ['year', '올해'], ['all', '전체'], ['custom', '직접']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={range === k} onClick={() => setRange(k)} className={cx('rounded-full border px-3 py-1 text-xs font-medium', range === k ? 'border-brand-600 bg-brand-600 text-white' : 'border-line')}>{l}</button>
          ))}
        </div>
        {range === 'custom' && <div className="flex items-center gap-2"><input type="date" className={inputCls} value={start} onChange={(e) => setStart(e.target.value)} aria-label="시작" />~<input type="date" className={inputCls} value={end} onChange={(e) => setEnd(e.target.value)} aria-label="끝" /></div>}
        <label className="flex items-center gap-2"><input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />완료 업무를 월별 시트로도 나누기</label>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>닫기</Button>
          <a href={url} onClick={() => setTimeout(onClose, 300)} className="inline-flex h-9 items-center gap-1.5 rounded-input bg-brand-600 px-4 font-semibold text-white" data-testid="export-download"><FileSpreadsheet className="size-4" />내려받기 (.xlsx)</a>
        </div>
      </div>
    </Modal>
  );
}

type TeamRow = { id: string; name: string; color?: string; kind?: string; parent_id?: string | null; parent_path?: string | null; parent_name?: string | null; path?: string; visible?: boolean; /** #193 묶음 부서(업무 팀 아님) */ group?: boolean; mine?: boolean;
  members?: { id: string; lead: boolean; primary?: boolean }[] };
type DirUser = Dir['users'][number];
/** #218 업무 화면 사람 명단(사람 칩·빈 담당자 묶음).
 *  #220(대표 12/05 '본사에서 업무 추가하려는데 다른 팀원들도 전부 다 보임'): 팀을 고르면 그 팀에 직접 속한 사람만(장 → 이름순, 겸직이면 양쪽 팀에 다 나옴).
 *  아래 팀이 있는 부서는 '아래 팀 포함'(withSub)을 켜야 하위 팀 사람까지 · 본사 화면 [전체] = 본사 사람 + 다른 팀 장, 펼치면 나머지 전원 · 그 밖은 예전처럼.
 *  scope = 담당자·함께 맡을 사람 고르기의 기본 명단(구성원 id — 내 사람 목록 밖의 본사 사람도 포함되게 dir 로 거르지 않음) */
function teamRoster(teams: TeamRow[], teamId: string, users: DirUser[], hq: Set<string>, iAmHq: boolean, withSub: boolean) {
  const byId = new Map(users.map((u) => [u.id, u]));
  const pick = (ids: string[]) => [...new Set(ids)].map((id) => byId.get(id)).filter((u): u is DirUser => !!u);
  const ms = (x: TeamRow) => x.members ?? [];
  const t = teamId ? teams.find((x) => x.id === teamId) : null;
  if (t) {
    const ids = new Set([t.id]);
    for (let grew = true; grew;) { grew = false; for (const x of teams) if (x.parent_id && ids.has(x.parent_id) && !ids.has(x.id)) { ids.add(x.id); grew = true; } }
    const sub = teams.filter((x) => ids.has(x.id) && x.id !== t.id);
    const units = withSub ? [t, ...sub] : [t];
    const leads = pick(units.flatMap((x) => ms(x).filter((m) => m.lead).map((m) => m.id)));
    const lead = new Set(leads.map((u) => u.id));
    const list = [...leads, ...pick(units.flatMap((x) => ms(x).map((m) => m.id))).filter((u) => !lead.has(u.id)).sort((a, b) => a.name.localeCompare(b.name, 'ko'))];
    const scope = { teamId: t.id, name: t.name, ids: new Set(units.flatMap((x) => ms(x).map((m) => m.id))) };
    return { base: list, all: list, groups: list, show: 10, hasSub: sub.length > 0, scope };
  }
  if (iAmHq) {
    const base = [...users.filter((u) => hq.has(u.id)), ...pick(teams.flatMap((x) => ms(x).filter((m) => m.lead).map((m) => m.id)).filter((id) => !hq.has(id)))];
    const seen = new Set(base.map((u) => u.id));
    return { base, all: [...base, ...users.filter((u) => !seen.has(u.id))], groups: base, show: 10, hasSub: false, scope: null };
  }
  return { base: users, all: users, groups: users.slice(0, 5), show: 5, hasSub: false, scope: null }; // 현장 직원 화면·본사 구분 없는 회사는 예전처럼
}

/** V14 12번 선택한 업무 작업 막대: 담당자·마감·프로젝트 변경, (본인 업무만) 완료, 휴지통. 권한 없는 건 건너뛰고 안내, 되돌리기 */
function BulkBar({ ids, tasks, onClear, onDone }: { ids: string[]; tasks: Task[]; onClear: () => void; onDone: (action: 'patch' | 'done' | 'delete' | 'undo', done: string[]) => void }) {
  const { dir } = useSession();
  const projects = useApi<{ projects: { id: string; name: string }[] }>('/api/projects');
  const teamsApi = useApi<{ teams: { id: string; name: string; path?: string; visible?: boolean; group?: boolean }[] }>('/api/teams'); // #218 부서 옮기기 — 볼 수 있는 부서·팀만
  const teams = { data: teamsApi.data ? { teams: teamsApi.data.teams.filter((t) => t.visible !== false && !t.group) } : undefined }; // #193 '부서는 묶음만': 묶음 부서로는 못 옮김
  const [busy, setBusy] = useState(false);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  async function run(action: 'patch' | 'done' | 'delete', patch?: Record<string, unknown>, label?: string) {
    if (!ids.length) return;
    // 361차 #977: 이 업무가 주인인 연결 일정(업무에도 추가·업무에서 만든 미팅)은 함께 지움 — 되돌리면 같이 돌아옴
    let withEvents = false;
    if (action === 'delete') {
      const pl = await api<{ events: { title: string; attendees: number }[] }>('/api/tasks/bulk', { body: { ids, action: 'plan' } }).catch(() => ({ events: [] }));
      const n = pl.events.length; const att = pl.events.reduce((a, e) => a + e.attendees, 0);
      const evLine = n ? `\n연결 일정 ${n}개도 함께 지웁니다: ${pl.events.slice(0, 3).map((e) => `'${e.title}'`).join(', ')}${n > 3 ? ' 외' : ''}${att ? ` (참석자 ${att}명에게 취소 알림)` : ''}\n되돌리면 일정도 함께 돌아옵니다.` : '';
      if (!confirm(`${ids.length}건을 휴지통으로 옮길까요?${evLine}`)) return;
      withEvents = n > 0;
    }
    setBusy(true);
    // 되돌리기용 이전 값
    const key = patch ? Object.keys(patch)[0] : 'status';
    const col: Record<string, keyof Task> = { assigneeId: 'assignee_id', dueDate: 'due_date', projectId: 'project_id', status: 'status', teamId: 'team_id' };
    const before = Object.fromEntries(ids.map((id) => [id, { [key]: (byId.get(id) as any)?.[col[key]] ?? null }]));
    try {
      const r = await api('/api/tasks/bulk', { body: { ids, action, ...(patch ? { patch } : {}), ...(withEvents ? { events: 'default' } : {}) } });
      const msg = `${r.done.length}건 ${label ?? '바꿨습니다'}${r.eventsDeleted ? ` · 연결 일정 ${r.eventsDeleted}개도 지웠습니다` : ''}${action === 'done' && r.done.length ? ' — 완료됨으로 옮겼습니다' : ''}${r.skipped.length ? ` · ${r.skipped.length}건 건너뜀` : ''}`;
      if (action === 'done') for (const id of r.done as string[]) { const st = byId.get(id)?.status; if (st && st !== 'done') PREV_STATUS.set(id, st); }
      const undo = r.done.length ? { label: '되돌리기', run: async () => {
        const back = action === 'delete' ? { ids: r.done, action: 'restore' } : { ids: r.done, action: 'patch', each: Object.fromEntries(r.done.map((id: string) => [id, before[id]])) };
        try { await api('/api/tasks/bulk', { body: back }); onDone('undo', []); toast.ok('되돌렸습니다'); } catch (e: any) { toast.error(e.message); }
      } } : undefined;
      toast.ok(msg, action === 'done' && r.done.length ? { label: '완료됨 보기', run: () => openDoneFold() } : undo); // #508 완료 되돌리기는 '완료됨'에서
      if (r.skipped.length) toast.info(`건너뜀: ${r.skipped.slice(0, 3).map((s: any) => `${s.title}(${s.reason})`).join(', ')}${r.skipped.length > 3 ? ' 외' : ''}`);
      onDone(action, r.done);
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  // V14 40번(휴대폰): "n건 완료 · 되돌리기" 안내가 이 막대의 삭제·완료 버튼을 덮어 터치를 가로채던 문제 → 막대가 떠 있는 동안 안내를 막대 위로
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const fit = () => { const el = bar.current; root.style.setProperty('--toast-lift', el && window.innerWidth < 640 ? `${el.offsetHeight}px` : '0px'); };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    if (bar.current) ro?.observe(bar.current);
    return () => { ro?.disconnect(); root.style.removeProperty('--toast-lift'); };
  }, []);
  return (
    <div ref={bar} className="fixed inset-x-2 bottom-[calc(4.5rem+var(--sab))] z-40 flex flex-wrap items-center gap-2 rounded-card border border-line bg-white p-2 shadow-pop sm:inset-x-auto sm:bottom-4 sm:left-1/2 sm:-translate-x-1/2" role="toolbar" aria-label="선택한 업무" data-testid="bulk-bar">
      <b className="px-1 text-sm" data-testid="bulk-count">{ids.length}건 선택</b>
      <select className="h-8 max-w-[9rem] rounded-input border border-line bg-white px-1.5 text-xs" value="" disabled={busy || !ids.length} onChange={(e) => e.target.value && run('patch', { assigneeId: e.target.value === '-' ? null : e.target.value }, '담당자 변경')} aria-label="담당자 바꾸기">
        <option value="">담당자…</option><option value="-">담당자 없음</option>{dir.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.title ? ` · ${u.title}` : ''}</option>)}
      </select>
      <input type="date" className="h-8 rounded-input border border-line bg-white px-1.5 text-xs" disabled={busy || !ids.length} onChange={(e) => e.target.value && run('patch', { dueDate: e.target.value }, '마감 변경')} aria-label="마감 바꾸기" />
      <select className="h-8 max-w-[9rem] rounded-input border border-line bg-white px-1.5 text-xs" value="" disabled={busy || !ids.length} onChange={(e) => e.target.value && run('patch', { projectId: e.target.value === '-' ? null : e.target.value }, '프로젝트 변경')} aria-label="프로젝트 바꾸기">
        <option value="">프로젝트…</option><option value="-">프로젝트 없음</option>{projects.data?.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {(teams.data?.teams.length ?? 0) > 0 && (
        <select className="h-8 max-w-[9rem] rounded-input border border-line bg-white px-1.5 text-xs" value="" disabled={busy || !ids.length} onChange={(e) => e.target.value && run('patch', { teamId: e.target.value === '-' ? null : e.target.value }, '부서 옮김')} aria-label="부서·팀 옮기기" title="고른 업무를 다른 부서·팀으로 옮깁니다(알림 없음, 업무 이력에 남음)" data-testid="bulk-team">
          <option value="">부서 옮기기…</option><option value="-">부서 없음</option>{teams.data?.teams.map((t) => <option key={t.id} value={t.id}>{t.path ?? t.name}</option>)}
        </select>
      )}
      <Button size="sm" variant="secondary" disabled={busy || !ids.length} onClick={() => run('done', undefined, '완료')} data-testid="bulk-done">완료</Button>
      <Button size="sm" variant="danger" disabled={busy || !ids.length} onClick={() => run('delete', undefined, '휴지통으로')} data-testid="bulk-delete">삭제</Button>
      <Button size="sm" variant="ghost" onClick={onClear}>취소</Button>
    </div>
  );
}

/** #293 2차: 휴대폰 폭(640px 미만)인지 — 화면 모양이 아니라 다시 그리기 멈춤에만 씀(첫 그림은 늘 false, 서버 그림과 같음) */
function usePhoneWidth() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const on = () => setPhone(mq.matches);
    on(); mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

/** #293 2차: frozen 인 동안은 다시 그리지 않음(마지막 그림 유지) — 풀리면 그때 최신으로 한 번 */
const FreezeWhile = memo(function FreezeWhile({ children }: { frozen: boolean; children: React.ReactNode }) { return <>{children}</>; }, (_prev, next) => next.frozen);
