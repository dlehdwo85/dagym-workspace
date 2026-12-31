'use client';
import { ChatBubble } from '@/components/ChatBubble';
import { RoleBadge } from '@/components/RoleBadge';
import { areaLabel, areaOf, DOT_AREAS, HUB_AREA, menuArea, spaceBreakdown } from '@/lib/notifAreas';
import { aiName } from '@/lib/aiNames';
import { TitleBar } from '@/components/TitleBar';
import { IOS_ADMIN_NOTE, billingNote, useInApp } from './inApp';
import { SITE_HOME } from './AuthCard';
import { TaskPanelHost } from './TaskPanelHost';
import { EventPreviewHost } from './EventPanel';
import { ADMIN_PAGES, groupAdmin } from '@/lib/adminPages';
import Link, { useLinkStatus } from 'next/link';
import { Fragment, Suspense } from 'react';
import { AiDock } from './AiDock';
import { AlarmBar, type AlarmItem } from './AlarmBar';
import { NewAssigned, type NewAssignedItem, type TaskInbox } from './NewAssigned';
import { BioLock } from './BioLock';
import { MessengerDock } from './MessengerDock';
import { VersionWatch } from './VersionWatch';
import { PerfBeacon } from './PerfBeacon';
import { CaptureGuard } from './CaptureGuard';
import { Onboarding } from './Onboarding';
import { TourHost, restartTours } from './Tour';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent as RTouchEvent, type MouseEvent as RMouseEvent } from 'react';
import { Activity, Images, Lock, NotebookPen, BarChart3, Bell, Briefcase, Building2, CalendarCheck, CalendarClock, CalendarDays, CalendarHeart, CalendarPlus, Camera, Check, ChevronDown, ChevronsUpDown, CircleCheck, ClipboardCheck, Compass, Contact, FileBarChart, FileSignature, FileText, FolderClock, FolderKanban, FolderPlus, Gauge, Globe, HelpCircle, History, House, Keyboard, Landmark, LayoutTemplate, Library, Link2, ListTodo, LogOut, Mail, Megaphone, MessageCircle, MessageSquareText, Network, PanelLeftClose, PanelLeftOpen, PenTool, Phone, Plus, QrCode, Rocket, ScrollText, Search, Send, Settings, SlidersHorizontal as SlidersIcon, SquarePen, Stamp, Star, Target, TrendingUp, type LucideIcon, Users, Workflow, X } from 'lucide-react';
import { Video } from 'lucide-react'; // 12/04 화상회의 메뉴 아이콘(위 긴 줄과 따로 — 합칠 때 충돌 줄이기)
import { SessionCtx, canManage, isAdminRole, type Sess } from './session';
import { SPACE_META, spaceOfPath, type SpaceKey } from './spaceMeta';
import { MKT_GROUPS, mktGroupPaths, mktTabsFor } from './marketing/mktGroups';
import { api, flushOutbox, useOutboxCount, broadcastRefresh, useApi } from './client';
import { Avatar, ConfirmHost, Kbd, Modal, Toaster, toast, cx } from './ui';
import { AiConsentGate } from './AiConsent';
import { TERMS_BASE } from '@/lib/terms';
import { clearReminders, enableNativePush, initNative, onAppActive, refreshWidget, setNativeBadge } from './native';
import { PushRehome } from './PushRehome';
import { restoreScroll, useSheetBack } from './backClose';
import { lastOfSpace, noteScroll, rememberView, restoreFor, type ViewRec } from './lastView';
import { QuickAddTask } from './QuickAddTask';
import { QuickCreate, draftToCalendar } from './QuickEventCreate';
import { nextHour } from './DateTimePickers';
import { DailyWelcome } from './DailyWelcome';
import { PermissionIntro } from './PermissionIntro';
import { CommandPalette } from './CommandPalette';
import { VoiceAddTask } from './VoiceAddTask';

type NavItem = { href: string; label: string; icon: LucideIcon; group?: string; /** 나1: 새 고객사 마케팅 메뉴 — '더 보기'로 접힌 줄 */ more?: boolean; /** 대표 12/16 마케팅 메뉴 묶음: 이 경로들 아래면 켜짐(묶음 안 화면) */ match?: string[] };
/** 대표 12/16 마케팅 메뉴 묶음 아이콘 */
const MKT_ICON: Record<string, LucideIcon> = { plan: Target, make: PenTool, approve: ClipboardCheck, calendar: CalendarDays, ads: BarChart3, settings: SlidersIcon };
/** 워크인(WORKIN_V2) 사이드바: 홈 · 업무(본사 전체) · 프로젝트 · 캘린더 · 알림 + 관리 묶음. 숨긴 화면(현장 신고 QR·자동화·현장 비교 등)은 코드·주소는 남겨 둔다 */
/** 대표 10/24 저녁(#567): 업무 공간에만 딸린 화면 — 여기로 갈 때만 업무 공간으로 바뀜('/' 홈 포함). 공통(업무·캘린더·알림·메시지·자료실·연락처·공지·AI)·관리·설정·견적서 등 나머지는 지금 공간 유지 */
const WORK_PATHS = ['/projects', '/reports', '/branch-reports', '/approvals', '/templates', '/workload', '/automations', '/insights', '/forms', '/teams'];
const NAV: NavItem[] = [
  { href: '/', label: '홈', icon: House },
  { href: '/tasks', label: '업무', icon: CircleCheck },
  { href: '/projects', label: '프로젝트', icon: FolderKanban },
  { href: '/calendar', label: '캘린더', icon: CalendarDays },
  { href: '/messages', label: '메시지', icon: MessageCircle }, // V13 10번 사내 메신저
  { href: '/meetings', label: '화상회의', icon: Video }, // 12/04 화상회의 메뉴 — 켠 회사만(아래 commonV3 의 features.meetings 조건 한 곳)
  { href: '/notifications', label: '알림', icon: Bell },
  { href: '/mail/outbox', label: '보낸 메일', icon: Send }, // 375차 #997 보낸 메일 모아 보기(공통 — 어느 공간에서나, 휴대폰은 프로필 시트)
  { href: '/reports/mine', label: '내 주간 보고', icon: FileText },
  { href: '/notices', label: '공지', icon: Megaphone }, // V30 ② 공지(게시판)
  { href: '/check', label: '점검', icon: ClipboardCheck }, // 점검 1단계(대표 11/19): 점검 가이드 — 권한이 없는 직원은 공유된 양호 기준만 봄
  { href: '/approvals', label: '결재', icon: Stamp }, // V30 ④ 결재 양식(휴가·지출결의·품의)
  { href: '/contacts', label: '연락처', icon: Contact }, // V31 회사 공용 연락처
];
/** 사이드바 "관리" 묶음 — 주소·이름·메뉴 키는 lib/adminPages(V36 3 한 곳), 여기는 아이콘만 */
const ADMIN_ICON: Record<string, NavItem['icon']> = { '/reports': FileBarChart, '/revenue': BarChart3, '/admin/users': Users, '/contracts': FileSignature, '/agreements': FolderClock, '/admin/ops': Activity, '/admin/audit': ScrollText, '/admin/company': Building2, '/admin/mail': Mail, '/admin/usage': Gauge, '/admin/ai-logs': ScrollText, '/admin/approval-settings': Stamp };
const ADMIN_MENU: NavItem[] = ADMIN_PAGES.filter((p) => p.sidebar).map((p) => ({ href: p.href, label: p.label, icon: ADMIN_ICON[p.href] ?? Activity }));
/** #185: 사이드바 소분류 머리 글씨 — 공간 묶음(영업·마케팅)과 공통 묶음(내 일·소통·자료·현장·결재)이 같은 모양 */
const GROUP_HEAD = 'px-2.5 pb-1 pt-2.5 text-[12px] font-semibold text-slate-500';
/** V14 7번: 관리 메뉴 ↔ 메뉴 권한 키 (꺼진 메뉴는 숨김) */
const ADMIN_KEY: Record<string, string> = Object.fromEntries(ADMIN_PAGES.map((p) => [p.href, p.sideGate ?? p.gate ?? p.menu]));
const SHORTCUTS: [string, string][] = [
  ['Ctrl K', '검색·명령 열기'], ['N', '새 업무 만들기'], ['?', '단축키 도움말'], ['Esc', '패널·창 닫기'],
  ['G 다음 H', '홈'], ['G 다음 M', '업무'], ['G 다음 C', '캘린더'],
  ['S', '(업무 상세) 하위 업무 추가'], ['D · W · M · A', '(캘린더) 일 · 주 · 월 · 일정목록'], ['T', '(캘린더) 오늘로'], ['C', '(캘린더) 새 일정'],
];

function readPref(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function writePref(k: string, v: string) { try { localStorage.setItem(k, v); } catch {} }

export function AppShell({ session, children }: { session: Sess; children: ReactNode }) {
  const path = usePathname();
  const query = useSearchParams().toString(); // #481: ?tab= 메뉴(제작의뢰실·영업기회 입찰) 강조가 주소 칸만 바뀌어도 따라가게
  const inApp = useInApp(); // 스토어 심사: 앱 안에서는 결제 링크·버튼 없음
  const router = useRouter();
  // 302차 #862: 관리자가 휴대폰 브라우저·PC 에서 결제한 뒤 앱으로 돌아오면 다시 열지 않아도 읽기 전용 띠·체험 상태가 풀리게 — 앱이 앞으로 올 때 화면 정보 새로 읽기(20초에 한 번까지)
  useEffect(() => { let last = Date.now(); onAppActive(() => { if (Date.now() - last < 20_000) return; last = Date.now(); router.refresh(); void pollRef.current(); /* 12/18: 앱을 다시 열면 새 배정도 바로 */ }); }, [router]);
  // #205(대표 12/05 '사용자를 추가했는데 업무 직원별에 안 보임'): 사람 목록(dir)은 처음 열 때 한 번만 받아 와서 새로 고침 전까지 옛 목록이었다 →
  //   사람·부서·팀을 바꾸는 요청이 성공하면(client.ts dirChanged) 이 탭은 바로, 다른 탭은 BroadcastChannel 로 다시 불러오고(가려진 탭은 다음 포커스 때),
  //   다른 사람이 바꾼 것은 포커스 때(5분에 한 번까지) 다시 불러온다
  const [dir, setDir] = useState(session.dir);
  useEffect(() => { setDir(session.dir); }, [session.dir]);
  useEffect(() => {
    let alive = true; let last = Date.now(); let stale = false;
    const load = async () => { last = Date.now(); stale = false; try { const d = await api('/api/org'); if (alive && Array.isArray(d?.users)) setDir((cur) => ({ ...cur, ...d })); } catch { /* 다음 기회에 */ } };
    const onDir = () => { if (document.visibilityState === 'hidden') { stale = true; return; } load(); };
    const onFocus = () => { if (document.visibilityState !== 'hidden' && (stale || Date.now() - last > 300_000)) load(); };
    let bc: BroadcastChannel | null = null;
    try { bc = new BroadcastChannel('wos'); bc.onmessage = (e) => { if (e.data === 'dir') onDir(); }; } catch { /* 옛 브라우저 */ }
    window.addEventListener('wos-dir', onDir); window.addEventListener('focus', onFocus); document.addEventListener('visibilitychange', onFocus);
    return () => { alive = false; bc?.close(); window.removeEventListener('wos-dir', onDir); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, []);
  const sessionLive = useMemo<Sess>(() => (dir === session.dir ? session : { ...session, dir }), [session, dir]);
  const [unread, setUnread] = useState(0);
  // 394차(대표 11/13 '각 페이지별 알람이 보일 수 있도록'): 화면별 안 읽은 알림 수 — 메뉴·하단 탭 숫자, 화면 위 '이 화면 새 알림' 줄
  const [areas, setAreas] = useState<Record<string, number>>({});
  // #1171(대표 11/26): 메뉴 숫자(counts — 허브 = 안 본 오늘 공고, 결재·승인함 = 할 것)·설정 경고 점(dots)·공간 전환 숫자(sums = 그 공간 메뉴 숫자 합) — 서버 navCounts 한 곳에서 셈
  const [navC, setNavC] = useState<{ counts: Record<string, number>; dots: string[]; sums: Record<string, number>; why: Record<string, string> } | null>(null);
  const pollRef = useRef<() => Promise<void> | void>(() => {});
  const [readyPath, setReadyPath] = useState(''); // 394차: 이 화면 자동 읽음(V32 0)이 끝난 주소 — 그 뒤에 남은 것만 화면 위 줄로(떴다 사라지지 않게)
  const [newAssigned, setNewAssigned] = useState<{ items: NewAssignedItem[]; count: number } | null>(null); // 대표 12/18: 남이 배정했는데 확인 전인 업무
  const [taskInbox, setTaskInbox] = useState<TaskInbox | null>(null); // 대표 12/22: 댓글·검토 요청·마감 연장도 같은 띠·창에
  const [alarms, setAlarms] = useState<AlarmItem[]>([]); // 로컬 10/20(대표): 웹 알람 띠(알람처럼 울리는 알림, 해제 전)
  const [approvalsTodo, setApprovalsTodo] = useState(0); // #114 ⑦ 휴대폰 상단 '결재할 것 n건'(알림 폴링에 실려 옴)
  const [chatUnread, setChatUnread] = useState(0);
  const [aiDock, setAiDock] = useState(false); // V14 11번 모든 화면 AI 비서
  // #429 '← 이전 화면': 앱 안에서 화면을 옮겨 다닌 횟수(처음 연 화면 = 1) — 1이면 뒤로 갈 앱 화면이 없으니 정해 둔 화면으로
  useEffect(() => { const w = window as any; w.__wosNav = (w.__wosNav ?? 0) + 1; }, [path]);
  // #242 2단계: 다른 화면에 갔다 뒤로가기로 돌아오면 보던 위치로 — 누르는 순간(다른 화면으로 가기 직전) 위치를 주소별로 적어 두고, 뒤로·앞으로 가기 때 그 주소의 위치로.
  // 대화방(자기 위치 기억)·캘린더(주소 y·st 로 복원)는 각자 처리
  useEffect(() => {
    const at = new Map<string, number>(); const key = () => location.pathname + location.search;
    const save = () => { at.set(key(), window.scrollY); };
    const onPop = () => { if (!/^\/(messages|calendar)(\/|$)/.test(location.pathname)) restoreScroll(at.get(key()) ?? 0); };
    document.addEventListener('click', save, true);
    window.addEventListener('popstate', onPop);
    return () => { document.removeEventListener('click', save, true); window.removeEventListener('popstate', onPop); };
  }, []);
  // 메시지 화면을 오가면 메시지 배지를 바로 새로
  useEffect(() => { api('/api/chat/unread').then((c) => setChatUnread(c.unread)).catch(() => {}); }, [path]);
  // 메신저 3차 C12: 대화방에서 읽거나 방 알림 단계를 바꾸면(wos-chat-read) 메시지 배지·앱 아이콘 배지를 곧바로
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const h = () => { clearTimeout(t); t = setTimeout(() => api('/api/chat/unread').then((c) => setChatUnread(c.unread)).catch(() => {}), 400); };
    window.addEventListener('wos-chat-read', h);
    return () => { clearTimeout(t); window.removeEventListener('wos-chat-read', h); };
  }, []);
  const [online, setOnline] = useState(true);
  const [more, setMore] = useState(false);
  const [quick, setQuick] = useState(false);
  const [quickDue, setQuickDue] = useState<string | undefined>(undefined); // 신호로 받은 업무 마감일(없으면 업무 창 기본)
  // 대표 12/26 '다른 탭으로 넘어가지 않게': 일정 빠른 만들기도 업무처럼 지금 화면 위에(예전: 캘린더 화면으로 이동). 홈 빠른 만들기 등은 'wos-quick-create' 신호로 엶
  const [quickEv, setQuickEv] = useState<{ date: string; meeting?: boolean } | null>(null);
  const evCals = useApi<{ calendars: any[] }>(quickEv ? '/api/calendars' : null, [!!quickEv]);
  const seoulToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent<{ kind?: string; date?: string; meeting?: boolean }>).detail ?? {};
      if (d.kind === 'event') setQuickEv({ date: d.date && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : seoulToday(), meeting: !!d.meeting }); else if (d.kind === 'task') { setQuickDue(d.date && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : undefined); setQuick(true); } };
    window.addEventListener('wos-quick-create', h); return () => window.removeEventListener('wos-quick-create', h);
  }, []);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [createMenu, setCreateMenu] = useState(false);
  // #290 로컬 확인(12/11): [만들기] 메뉴도 Esc 로 닫힘
  useEffect(() => { if (!createMenu) return; const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setCreateMenu(false); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [createMenu]);
  const [userMenu, setUserMenu] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  // 359차: PC 체험 띠(오른쪽 위 고정)가 [+ 만들기]·알림·내 계정을 가리지 않게 — 띠 너비만큼 머리줄 오른쪽을 비움
  // 418차 2부(대표 11/19): 휴대폰에서는 맨 위 띠(체험 D-n · 읽기 전용)가 머리줄을 덮어 로고·아이콘 윗부분이 잘렸다 → 띠 높이를 --band 로 넣어 머리줄이 띠 아래에서 시작(globals.css --sat)
  const bandRef = useRef<HTMLDivElement>(null);
  const roBandRef = useRef<HTMLDivElement>(null);
  const [bandW, setBandW] = useState(0);
  useEffect(() => {
    const el = bandRef.current, ro0 = roBandRef.current; const root = document.documentElement;
    if (!el && !ro0) { setBandW(0); root.style.removeProperty('--band'); return; }
    const fit = () => {
      const wide = window.innerWidth >= 640;
      setBandW(wide && el ? el.offsetWidth : 0);
      const h = Math.max(ro0?.offsetHeight ?? 0, wide ? 0 : el?.offsetHeight ?? 0); // PC 의 체험 띠는 오른쪽 위 알약 모양이라 높이를 밀지 않음
      if (h > 0) root.style.setProperty('--band', `${h}px`); else root.style.removeProperty('--band');
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    if (el) ro?.observe(el); if (ro0) ro?.observe(ro0); window.addEventListener('resize', fit);
    return () => { ro?.disconnect(); window.removeEventListener('resize', fit); root.style.removeProperty('--band'); };
  }, [session.tenant?.trial?.readOnly, session.tenant?.trial?.daysLeft, session.tenant?.billingLock, inApp]);
  // 위쪽 체험 알약(768px 부터)과 머리줄 아래 띠(640~767px)가 같은 글자·색을 쓴다
  const trial = session.tenant?.trial;
  const trialOn = !!trial && !(inApp && !trial.readOnly); /* 298차 #861: 두 앱 모두 체험 D-day 띠 없음(끝나기 전 안내는 관리자 이메일) — 읽기 전용일 때만 관리자 문의 */
  const trialTone = !trial ? '' : trial.readOnly ? 'bg-red-600 text-white' : trial.daysLeft <= 3 ? 'bg-warm-500 text-white' : 'bg-brand-50 text-brand-800';
  const trialName = !trial ? '' : trial.partner ? '설계 파트너 기간' : inApp ? '이용 기간' : '무료 체험'; /* #667 */
  const trialText = !trial ? null : (<>
    {trial.readOnly ? `${trialName}이 끝나 읽기 전용입니다` : trial.daysLeft === 0 ? `${trialName} 오늘 종료` : `${trialName} D-${trial.daysLeft}`}
    {inApp ? <span className="font-normal">· {billingNote()}</span> : <Link prefetch={false} href="/admin/usage" className="underline">요금제 선택</Link>}
  </>);
  const [adminOpen, setAdminOpen] = useState(true);
  const [mktMore, setMktMore] = useState(false); // 나1: 새 고객사 마케팅 메뉴 '더 보기' 펼침(기기마다 기억)
  const [search, setSearch] = useState('');
  const [pushAsk, setPushAsk] = useState(false);
  useEffect(() => { const h = () => setPushAsk(true); window.addEventListener('wos-push-ask', h); return () => window.removeEventListener('wos-push-ask', h); }, []);
  useEffect(() => { setCollapsed(readPref('wos_nav_collapsed') === '1'); setAdminOpen(readPref('wos_nav_admin') !== '0'); setMktMore(readPref('wos_nav_mkt_more') === '1'); }, []);
  const pending = useOutboxCount();
  const admin = isAdminRole(session.user.role);
  // V41 공간: 지금 공간(주소로) · 들어갈 수 있는 공간 · 전환(마지막 공간 기억)
  const spaces = (session.spaces ?? ['work']) as SpaceKey[];
  const locked = (session.lockedSpaces ?? []).filter((x) => x === 'sales' || x === 'marketing') as ('sales' | 'marketing')[]; // #1139
  // 대표 지적(10/18): 영업·마케팅 공간에서 공통 메뉴(업무·캘린더·메시지·자료실·AI 비서)로 가도 그 공간에 머묾 — 공간 메뉴 아래 '공통' 묶음
  // 대표 10/24 저녁(#567): 연락처·공지·관리(사용자 관리·사용량 등)·설정에서도 상단 공간·사이드바·하단 탭 유지 — 업무 전용 화면(WORK_PATHS)으로 갈 때만 업무.
  // 마지막 공간은 탭마다 기억(sessionStorage), 새 탭·앱을 공통 화면으로 바로 열면 마지막으로 고른 공간(localStorage wos_space)
  const pathSpace = spaceOfPath(path);
  const workOnly = path === '/' || WORK_PATHS.some((c) => path === c || path.startsWith(c + '/'));
  const [ctxSpace, setCtxSpace] = useState<SpaceKey>('work');
  useEffect(() => {
    const keep = (sp: SpaceKey) => { setCtxSpace(sp); try { sessionStorage.setItem('wos_space_ctx', sp); } catch {} };
    if (pathSpace !== 'work') keep(pathSpace);
    else if (workOnly) keep('work');
    else { let c: string | null = null; try { c = sessionStorage.getItem('wos_space_ctx') ?? localStorage.getItem('wos_space'); } catch {} if (c && spaces.includes(c as SpaceKey)) setCtxSpace(c as SpaceKey); }
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  const space: SpaceKey = pathSpace !== 'work' ? pathSpace : !workOnly && spaces.includes(ctxSpace) ? ctxSpace : 'work';
  // #169(대표 12/03 '절충안'): 같은 날 다른 공간·메뉴를 다녀와도 보던 화면(메뉴·탭·거르기·스크롤) 그대로 — 공간·메뉴마다 마지막 화면을 적어 두고(lastView),
  // 공간 탭·왼쪽 메뉴·하단 탭·더보기 시트 메뉴로 돌아오면 그 화면으로. 다음 날 처음·지금 공간 탭을 다시 누르면 공간 홈, 지금 메뉴를 다시 누르면 그 메뉴 첫 모습
  const spaceRef = useRef(space); spaceRef.current = space; // Ctrl 1·2·3(한 번 건 키 처리)도 지금 공간으로 판단
  const pendingView = useRef<ViewRec | null>(null);
  useEffect(() => {
    const pv = pendingView.current; pendingView.current = null;
    if (pv && pv.u === path + (query ? `?${query}` : '')) restoreScroll(pv.y);
    let sp: SpaceKey = pathSpace;
    if (pathSpace === 'work' && !workOnly) { let c: string | null = null; try { c = sessionStorage.getItem('wos_space_ctx') ?? localStorage.getItem('wos_space'); } catch {} if (c && spaces.includes(c as SpaceKey)) sp = c as SpaceKey; }
    rememberView(sp, path, query);
  }, [path, query]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      noteScroll(window.scrollY); // 다른 화면으로 가기 직전 위치
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!a || !a.closest('[data-menu-restore]') || a.getAttribute('target')) return;
      const r = restoreFor(a.getAttribute('href') ?? '', location.pathname);
      if (!r) return;
      e.preventDefault(); // 링크(Next Link)는 막고 보던 모습으로
      pendingView.current = r; router.push(r.u);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [router]);
  const sm = SPACE_META[space];
  // 로컬 10/19(대표): 공간 강조색을 화면 전체(머리줄·하단 탭·강조 버튼·모달)에 — html[data-space] 로 brand 색 변수를 바꿈. 공간을 바꾸면 바로 바뀜
  useEffect(() => { const h = document.documentElement; h.dataset.space = space; return () => { delete h.dataset.space; }; }, [space]);
  const [spaceMenu, setSpaceMenu] = useState(false);
  const [spaceSheet, setSpaceSheet] = useState(false); // 휴대폰 머리줄 로고·공간 이름 → 공간 전환 시트
  useSheetBack(spaceSheet, () => setSpaceSheet(false)); // #242 2단계: 앱 뒤로 버튼 = 시트만 닫힘(화면 그대로)
  useSheetBack(more, () => setMore(false));
  const v3 = session.features.sidebar3 !== false; // ⑦ 사이드바 3구역(대표 승인 10/20 오후). FEATURE_SIDEBAR3=0 → 예전 모양
  const atSpaceHome = space !== 'work' && path === sm.home; // 246차 #774: 공간 첫 화면 맨 위 '배지 숫자 = 무엇' 한 줄
  const spaceInfo = useApi<{ summary: Record<string, { text: string; badge: number; label?: string; href?: string }> }>(spaces.length > 1 && (v3 || spaceMenu || more || spaceSheet || space === 'marketing' || atSpaceHome) ? '/api/spaces' : null, [space]);
  /** #1171: 메뉴 숫자 — 서버가 센 counts(공간 전환 숫자와 같은 기준). 설정 경고 화면은 숫자 대신 점(menuDot) */
  const menuBadge1 = (href: string) => { const a = menuArea(areaOf(href)); if (!a || DOT_AREAS.has(a) || /[?&]tab=/.test(href)) return 0; /* 같은 화면의 탭 메뉴(제작의뢰실 = 자동 제작 ?tab=studio)는 숫자를 한 번만 */ return navC ? navC.counts[a] ?? 0 : areas[a] ?? 0; };
  const menuDot1 = (href: string) => { const a = menuArea(areaOf(href)); return !!a && DOT_AREAS.has(a) && ((navC ? navC.counts[a] ?? 0 : areas[a] ?? 0) > 0); };
  // 대표 12/16 마케팅 메뉴 묶음: 묶음 메뉴 숫자 = 묶음 안 화면 숫자의 합(같은 영역은 한 번만) · 점도 묶음 안 어느 화면이든
  const mktGroupHrefs = (href: string) => { const g = MKT_GROUPS.find((x) => mktTabsFor(x, admin)[0]?.href === href); return g ? mktGroupPaths(g) : null; };
  const menuBadge = (href: string) => { const ps = mktGroupHrefs(href); if (!ps) return menuBadge1(href); const seen = new Set<string>(); let n = 0; for (const p of ps) { const a = menuArea(areaOf(p)); if (!a || seen.has(a)) continue; seen.add(a); n += menuBadge1(p); } return n; };
  const menuDot = (href: string) => { const ps = mktGroupHrefs(href); return ps ? ps.some((p) => menuDot1(p)) : menuDot1(href); };
  /** #1173: 숫자 설명(마우스를 올리면 · 휴대폰은 길게 누르면) */
  const menuWhy = (href: string) => { const a = menuArea(areaOf(href)); return a ? navC?.why[a] : undefined; };
  /** 공간 전환 칸 숫자 = 그 공간 메뉴 숫자의 합(점 제외) — 폴링 전에는 /api/spaces 값 */
  const spaceBadgeN = (sp: SpaceKey) => navC?.sums[sp] ?? spaceInfo.data?.summary[sp]?.badge ?? 0;
  /** 공간 전환 칸 설명 = '업무 41 + 보고 2 = 43'(숫자와 같은 기준 · 로컬 11/26) — 서버 글(괄호 설명 포함)이 지금 숫자와 같으면 그것, 아니면 지금 숫자로 만듦 */
  const spaceText = (sp: SpaceKey) => { const info = spaceInfo.data?.summary[sp]; const live = navC ? spaceBreakdown(navC.counts, sp) : ''; return info && info.badge === spaceBadgeN(sp) ? info.text : live || info?.text || ''; };
  const goSpace = (sp: SpaceKey) => {
    setSpaceMenu(false); try { localStorage.setItem('wos_space', sp); } catch {}
    noteScroll(window.scrollY);
    const r = sp === spaceRef.current ? null : lastOfSpace(sp); // #169: 지금 공간 탭을 다시 누르면·오늘 처음이면 공간 홈
    if (!r) { router.push(SPACE_META[sp].home); return; }
    try { sessionStorage.setItem('wos_space_ctx', sp); } catch {} setCtxSpace(sp); // 공통 화면(캘린더 등)을 보던 중이었어도 그 공간으로
    if (r.u === location.pathname + location.search) { restoreScroll(r.y); return; }
    pendingView.current = r; router.push(r.u);
  };
  useEffect(() => { // 앱을 처음 열 때 마지막으로 쓴 공간으로
    if (path !== '/') return;
    let last: string | null = null; try { last = localStorage.getItem('wos_space'); } catch {}
    if (last && last !== 'work' && spaces.includes(last as SpaceKey)) router.replace(SPACE_META[last as SpaceKey].home);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const favs = useApi<{ projects: { id: string; name: string; color: string; favorite: boolean }[] }>('/api/projects');
  const favorites = (favs.data?.projects ?? []).filter((p) => p.favorite);
  // V9: 자료실(체험 계정 제외) · AI 비서(플랫폼 API 키가 있을 때만)
  // V13 메뉴 권한: 매출·주간 보고는 권한 있는 사람만(관리 묶음이 없는 사람도 매출 권한이 있으면 주 메뉴에)
  const menus = session.menus ?? {};
  // #1118(대표 11/22): 지점 보고를 쓰는 회사(다짐)는 보고 이름을 나눔 — 사내 업무 보고(대표에게) / 고객사 보고(지점) / 회사 주간 요약(자동)
  // #1119(대표 11/22): 사이드바에는 '보고' 하나 — 누르면 위 탭(사내 업무 보고 · 고객사 보고(지점) · 회사 주간 요약). 지점 작성 담당은 고객사 보고부터
  const relabel = (n: NavItem): NavItem => (n.href === '/reports/mine' ? { ...n, label: '보고', href: session.features.branchWriter ? '/branch-reports' : '/reports/mine' } : n);
  const adminMenu = ADMIN_MENU.filter((n) => n.href !== '/reports' && (menus[ADMIN_KEY[n.href]] ?? 'none') !== 'none').map((n) => (inApp && n.href === '/admin/usage' ? { ...n, label: '사용량' } : n)); // 앱 안: 요금제 글자 없이
  const nav: NavItem[] = [...NAV.filter((n) => n.href !== '/meetings' || session.features.meetings).map(relabel), ...(!admin && (menus.revenue ?? 'none') !== 'none' ? [{ href: '/revenue', label: '매출', icon: BarChart3 }] : []), ...(session.features.library ? [{ href: '/library', label: '자료실', icon: Library }] : []),
    ...(session.features.aiChat ? [{ href: '/assistant', label: 'AI 비서', icon: MessageSquareText }] : []), // 대표 12/31 'AI 대화 기본 꺼짐': AI 대화 입구(메뉴·머리줄 단추·옆 창·말풍선)는 aiChat 으로
    ...((menus.memos ?? 'use') !== 'none' ? [{ href: '/memos', label: '메모', icon: NotebookPen }] : [])]; // #1135 메모·주요 메모(메모마다 볼 사람)
  // V41: 영업·마케팅 공간 메뉴(단계 2·4에서 채움) — 업무·일정·자료·AI 는 업무 공간 것을 함께 씀
  // 대표 10/21 12:00 영업 재편 3): 홈 → 영업 기회 허브(모든 원천 입구: 신규 현장·시설·협력사·계약만료·공공데이터·지역별) → 입찰·공고 → 리드·거래처(진행 단계 포함) → 제안·계약 → 데이터 설정. '파이프라인' 메뉴 없음(리드 안 단계별 보기)
  const spaceNav0: NavItem[] = space === 'sales' ? [{ href: '/s/sales', label: '홈', icon: TrendingUp }, { href: '/s/sales/hub', label: '영업 기회 허브', icon: Building2 } /* #611(대표 10/25): '입찰·공고' 메뉴는 허브 '입찰' 탭으로 합침(옛 주소는 넘김) */, { href: '/s/sales/leads', label: '영업 진행', icon: Users } /* #614 대표 결정 10/25 19:00: '리드·거래처' → '영업 진행' */, { href: '/s/sales/deals', label: '제안·계약', icon: FileText }, { href: '/s/sales/support', label: '지원사업', icon: Landmark } /* #450 — 하단 탭에는 안 넣음(#438) */, { href: '/s/sales/sources', label: '데이터 설정', icon: SlidersIcon }] : space === 'marketing' ? [
    // 대표 12/16 확정 '마케팅 메뉴 17 → 7'(GPT 안 · CHAT_REQUEST_2026-12-16 C절): 홈 / 마케팅 계획 / 콘텐츠 제작 / 승인·요청 / 게시 일정 / 광고·성과 / [관리자] 마케팅 설정.
    // 묶인 화면은 주소 그대로 화면 위 탭(MktGroupTabs)으로 오감 — 메뉴는 묶음의 첫 화면으로 가고, 묶음 안 어느 화면에서나 켜짐(match). 표는 marketing/mktGroups 하나
    { href: '/s/marketing', label: '홈', icon: Megaphone },
    ...MKT_GROUPS.filter((g) => admin || !g.admin).map((g): NavItem => ({ href: mktTabsFor(g, admin)[0].href, label: g.label, icon: MKT_ICON[g.key] ?? Megaphone, match: mktGroupPaths(g), ...(g.admin ? { group: '관리자' } : {}) })),
    ...(session.user.platformAdmin ? [{ href: '/s/marketing/history', label: '이전 요청 기록', icon: History, group: '관리자' }] : []) /* 로컬 10/19: 예전 운영실 이관 기록은 플랫폼 관리자만(고객 화면에 없음) */] : [];
  // #185(대표 12/04 메뉴 대/소분류): 영업 메뉴 소분류 — [영업] 홈…지원사업 / [영업 설정] 데이터 설정. 마케팅은 #481 묶음(계획·제작·게시·성과·설정) 그대로
  // 나1(새 고객사 마케팅 메뉴 4개 + '더 보기')는 대표 12/16 메뉴 묶음(7개)으로 대신함 — 모든 회사 같은 7개
  const spaceNav: NavItem[] = space === 'sales' ? spaceNav0.map((n) => ({ ...n, group: n.href === '/s/sales/sources' ? '영업 설정' : '영업' })) : spaceNav0;

  const commonNav: NavItem[] = [{ href: '/tasks', label: '업무', icon: CircleCheck }, { href: '/calendar', label: '캘린더', icon: CalendarDays }, { href: '/messages', label: '메시지', icon: MessageCircle }, { href: '/mail/outbox', label: '보낸 메일', icon: Send },
    ...(session.features.library ? [{ href: `/library?space=${space}`, label: '자료실', icon: Library }] : []), ...(session.features.aiChat ? [{ href: `/assistant?space=${space}`, label: aiName(space), icon: MessageSquareText }] : [])];

  // ⑦ 사이드바 3구역(시안 DESIGN_HOME_SIDEBAR 10/20, 대표 승인): ① 공간 전환 탭 ② '○○ 메뉴'(공간마다 바뀜 — 업무: 홈·업무·프로젝트·내 주간 보고·결재(·매출)) ③ '공통'(캘린더·알림·메시지·자료실·연락처·공지·AI 비서 — 어느 공간에서나 같은 자리) + 관리(접힘)
  // 영업·마케팅에서는 공통 맨 위에 '업무'(대표 지적 10/18: 공통 메뉴로 가도 그 공간에 머묾)
  const byHref = (h: string) => relabel(NAV.find((n) => n.href === h)!);
  const spaceMenuV3: NavItem[] = space === 'work' ? [byHref('/'), byHref('/tasks'), byHref('/projects'), byHref('/reports/mine'), byHref('/approvals'), ...(!admin && (menus.revenue ?? 'none') !== 'none' ? [{ href: '/revenue', label: '매출', icon: BarChart3 }] : [])] : spaceNav;
  const sp_ = space === 'work' ? '' : `?space=${space}`;
  // #1171·#1173: 공간 첫 화면 맨 위 한 줄 — 공간 전환 숫자 = 이 공간 메뉴 숫자들의 합(어느 메뉴에서 왔는지 · 점은 합계 밖)
  const homeParts = atSpaceHome ? spaceMenuV3.filter((n, i, all) => menuBadge(n.href) > 0 && all.findIndex((m) => menuArea(areaOf(m.href)) === menuArea(areaOf(n.href))) === i).map((n) => ({ href: n.href, label: n.label, n: menuBadge(n.href), why: menuWhy(n.href) })) : [];
  const homeSum = homeParts.reduce((a, b) => a + b.n, 0);
  const homeDotItems = atSpaceHome ? spaceMenuV3.filter((n) => menuDot(n.href)) : [];
  const homeDots = homeDotItems.map((n) => n.label);
  const commonV3: NavItem[] = [...(space !== 'work' ? [byHref('/tasks')] : []), byHref('/calendar'), byHref('/notifications'), byHref('/messages'), ...(session.features.meetings ? [byHref('/meetings')] : []), byHref('/mail/outbox'),
    ...(session.features.library ? [{ href: `/library${sp_}`, label: '자료실', icon: Library }] : []), byHref('/contacts'), ...((menus.memos ?? 'use') !== 'none' ? [{ href: '/memos', label: '메모', icon: NotebookPen }] : []) /* #1135 */, byHref('/notices'), ...(session.features.check !== false ? [byHref('/check')] : []) /* #1181 회사별 기능 켜기 */, ...(session.features.aiChat ? [{ href: `/assistant${sp_}`, label: aiName(space), icon: MessageSquareText }] : [])];
  // #185(대표 12/04 메뉴 대/소분류): 사이드바와 휴대폰 더보기가 함께 쓰는 소분류 — 내 일 · 소통 · 자료 · 현장·결재.
  // 영업·마케팅 공간은 업무 전용 줄(홈·프로젝트·결재·보고)만 빠지고 머리·순서는 같다. 켜고 끄는 조건(기능·권한)은 위 commonV3 한 곳
  const cm = (h: string) => commonV3.filter((n) => n.href.split('?')[0] === h);
  const wk = (h: string) => (space === 'work' ? [byHref(h)] : []);
  const menuGroups: { key: string; label: string; items: NavItem[] }[] = [
    { key: 'mine', label: '내 일', items: [...wk('/'), byHref('/tasks'), ...wk('/projects'), ...cm('/calendar'), ...cm('/notifications')] },
    { key: 'talk', label: '소통', items: [...cm('/messages'), ...cm('/meetings'), ...cm('/notices'), ...cm('/mail/outbox')] },
    { key: 'docs', label: '자료', items: [...cm('/library'), ...cm('/memos'), ...cm('/contacts'), ...cm('/assistant')] },
    { key: 'field', label: '현장·결재', items: [...cm('/check'), ...wk('/approvals'), ...wk('/reports/mine')] },
  ].filter((g) => g.items.length > 0);
  // 관리 메뉴 소분류(사람·조직 / 계약·매출 / 회사 설정) — 줄은 메뉴 권한 표가 정한다(PC·휴대폰 같은 목록)
  const adminGroups: { key: string; label: string; items: NavItem[] }[] = [...groupAdmin(adminMenu), ...(session.user.platformAdmin ? [{ key: 'platform', label: '플랫폼', items: [{ href: '/platform', label: '플랫폼 운영', icon: Building2 }] }] : [])];

  // 단축키: Ctrl K, N, ?, g h / g m / g c
  const gPressed = useRef(0);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); return; }
      // V41 공간 전환 단축키 Ctrl 1·2·3 (들어갈 수 있는 공간만)
      if ((e.ctrlKey || e.metaKey) && ['1', '2', '3'].includes(e.key)) { const sp = (['work', 'sales', 'marketing'] as SpaceKey[])[Number(e.key) - 1]; if (spaces.includes(sp)) { e.preventDefault(); goSpace(sp); } return; }
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || document.querySelector('[role=dialog]')) return;
      if (e.key === '?') { e.preventDefault(); setHelp(true); return; }
      if (e.key === 'n' || e.key === 'N') { e.preventDefault(); setQuick(true); return; }
      if (e.key === 'g') { gPressed.current = Date.now(); return; }
      if (Date.now() - gPressed.current < 1200) {
        const to = { h: '/', m: '/tasks', c: '/calendar' }[e.key];
        if (to) { e.preventDefault(); router.push(to); }
        gPressed.current = 0;
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [router]);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; // 10/21 DB 쿼터 장애: 가려진 탭은 폴링하지 않음
      try { const r = await api('/api/notifications?unread=1'); if (alive) { setUnread(r.unread); setAlarms(r.alarms ?? []); setNewAssigned(r.newAssigned ?? null); setTaskInbox(r.taskInbox ?? null); setApprovalsTodo(r.approvalsTodo ?? 0); setAreas(r.areas ?? {}); setNavC(r.counts ? { counts: r.counts, dots: r.dots ?? [], sums: r.sums ?? {}, why: r.why ?? {} } : null); } } catch {}
      try { const c = await api('/api/chat/unread'); if (alive) setChatUnread(c.unread); } catch {}
    };
    poll(); pollRef.current = poll;
    const t = setInterval(poll, 120_000); // 10/21: 60초 → 120초(탭 포커스·wos-refresh 때는 바로)
    const onFocus = () => { poll(); };
    window.addEventListener('focus', onFocus);
    // V32 0: 읽음 즉시 배지 반영(알림 화면이 보내는 값) + 다른 화면에서 바뀌면 다시 셈
    const onUnread = (e: Event) => { const d = (e as CustomEvent<{ delta?: number; value?: number }>).detail ?? {}; setUnread((u) => Math.max(0, d.value ?? u + (d.delta ?? 0)));
      if (d.value === 0) setAreas({}); clearTimeout(rt); rt = setTimeout(poll, 400); }; // 394차: 화면별 숫자도 다시 셈(#1171 결재·승인함·허브 숫자는 알림이 아니라 다시 셈)
    let rt: ReturnType<typeof setTimeout> | undefined;
    const onRefresh = () => { clearTimeout(rt); rt = setTimeout(poll, 400); };
    window.addEventListener('wos-unread', onUnread);
    window.addEventListener('wos-refresh', onRefresh);
    const sync = async () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) {
        const n = await flushOutbox();
        if (n) { toast.ok(`오프라인 중 저장한 ${n}건을 전송했습니다`); broadcastRefresh(); }
      }
    };
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    let bc: BroadcastChannel | null = null;
    try { bc = new BroadcastChannel('wos'); bc.onmessage = () => window.dispatchEvent(new Event('wos-refresh')); } catch {}
    initNative(router).catch(() => {});
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    return () => { alive = false; clearInterval(t); clearTimeout(rt); window.removeEventListener('focus', onFocus); window.removeEventListener('wos-unread', onUnread); window.removeEventListener('wos-refresh', onRefresh); window.removeEventListener('online', sync); window.removeEventListener('offline', sync); bc?.close(); };
  }, [router]);
  // #110: 앱 아이콘 숫자(PWA 설치·지원 브라우저) — 안 읽은 알림 수와 같이, 0이면 지움. 네이티브 앱 배지는 앱(로컬) 쪽
  // 메신저 3차 C12: 앱 아이콘 배지 = 안 읽은 알림 + 안 읽은 메시지(방별 알림 단계 반영) — 설치한 웹 앱은 브라우저 배지, 휴대폰 앱은 배지를 맞출 줄 아는 앱만(native.ts)
  useEffect(() => {
    const n = unread + chatUnread;
    try { const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> }; if (n > 0) nav.setAppBadge?.(n).catch(() => {}); else nav.clearAppBadge?.().catch(() => {}); } catch { /* 미지원 */ }
    setNativeBadge(n).catch(() => {});
  }, [unread, chatUnread]);
  const reloadFavs = favs.reload;
  useEffect(() => { const h = () => reloadFavs(); window.addEventListener('wos-favorites', h); return () => window.removeEventListener('wos-favorites', h); }, [reloadFavs]);
  useEffect(() => { setCreateMenu(false); setUserMenu(false); setMore(false); setSpaceMenu(false); }, [path]);
  // V32 0: 업무·일정 등 화면을 열면 그 화면으로 가는 안 읽은 알림을 자동 읽음(앱 푸시로 들어온 경우 포함)
  const hasUnread = unread > 0;
  const readTried = useRef('');
  useEffect(() => {
    // 화면을 처음 열 때는 안 읽은 수를 아직 모를 수 있어(0 으로 시작) 한 번은 늘 확인 — 그 뒤엔 안 읽은 게 있을 때만
    if (path === '/notifications' || path === '/' || (!hasUnread && readTried.current === path)) { setReadyPath(path); return; }
    readTried.current = path;
    api<{ changed: number; unread: number }>('/api/notifications/read', { body: { link: path } })
      .then(async (r) => { if (r.changed) { setUnread(r.unread); await pollRef.current(); } }).catch(() => {}) // 394차: 화면별 숫자도
      .finally(() => setReadyPath(path));
  }, [path, hasUnread]);

  // 공간별 하단 탭 4개(+ 더보기) — 배지: 메시지 안 읽음 · 마케팅 승인 대기
  // 대표 10/24 저녁(#567): 하단 탭도 사이드바와 같은 지금 공간 기준 — 영업 하단 '메시지'·공통·관리 화면으로 가도 영업 탭 유지(로컬 검수 10/19 '공통 화면 = 업무 탭'을 바꿈)
  const tabSpace = space;
  // #207: 메시지 화면 위 [메시지 | 화상회의] 전환으로 간 화상회의 화면에서도 하단 '메시지' 탭이 켜져 있게
  const msgMatch = session.features.meetings ? ['/messages', '/meetings'] : undefined;
  const mobileTabs: (NavItem & { badge?: number; match?: string[] })[] = tabSpace === 'sales'
    // 대표 확정 10/24(#537·#518 로컬 추천 A): 영업 하단 = 홈 · 영업기회(오늘 새 공고 배지) · 리드 · 제안·계약 · 메시지. 입찰은 하단 칸이 아니라 영업기회 안 '입찰' 탭(켠 회사만, #438)
    // — 영업기회 칸은 허브·입찰·계약만료·공공데이터·지원사업 화면에서도 켜짐
    ? [{ href: '/s/sales', label: '홈', icon: TrendingUp },
        { href: session.features.salesBids ? '/s/sales/hub?tab=bids&bt=today' : '/s/sales/hub', label: '영업기회', icon: Building2, /* #613: 허브 입찰 기본은 '진행 중'이지만 앱 하단 칸은 그대로 오늘 새 공고로 */ badge: menuBadge(HUB_AREA), match: ['/s/sales/hub', '/s/sales/bids', '/s/sales/contracts', '/s/sales/prospects', '/s/sales/support', '/s/sales/regions'] },
        { href: '/s/sales/leads', label: '영업 진행', icon: Users } /* 대표 10/25 22:20 결정 15-14(#642): '리드' → '영업 진행' — 5탭 통일(#630)은 대표 확인 뒤 */, { href: '/s/sales/deals', label: '제안·계약', icon: FileText }, { ...byHref('/messages'), badge: chatUnread, match: msgMatch }]
    : tabSpace === 'marketing'
      // 대표 12/16 메뉴 묶음: 하단 = 홈 · 승인·요청 · 게시 일정 · 광고·성과(묶음 안 화면에서도 켜짐)
      ? [{ href: '/s/marketing', label: '홈', icon: Megaphone }, { href: '/s/marketing/approvals', label: '승인·요청', icon: ClipboardCheck, badge: menuBadge('/s/marketing/approvals'), match: ['/s/marketing/approvals', '/s/marketing/materials'] },
        { href: '/s/marketing/calendar', label: '게시 일정', icon: CalendarDays }, { href: '/s/marketing/ad-ops', label: '광고·성과', icon: BarChart3, match: mktGroupPaths(MKT_GROUPS.find((g) => g.key === 'ads')!) }]
      // 대표 핫픽스 10/20 19:10(앱 캡처): 업무 공간 하단 = 홈 · 업무 · 캘린더 · 결재 · 더보기 — 프로젝트는 더보기 › 업무 메뉴로. 탭 구성 변경은 앞으로 대표 확인 뒤에만
      // 대표 확정 10/22(#422): 업무 공간 하단 = 홈 · 업무 · 캘린더 · 메시지 · 결재, 더보기 없음 — 나머지 메뉴는 오른쪽 위 프로필 버튼 시트로
      : v3 ? [byHref('/'), byHref('/tasks'), byHref('/calendar'), { ...byHref('/messages'), badge: chatUnread, match: msgMatch }, { ...byHref('/approvals'), badge: approvalsTodo }] : [NAV[0], NAV[1], NAV[3], { ...NAV[4], badge: chatUnread }];
  const tabHrefs = new Set(mobileTabs.map((n) => n.href.split('?')[0]));
  // 프로필 시트: 하단 탭·머리줄(알림·AI)과 겹치는 메뉴는 빼고, 남은 공통 메뉴 + 설정만(#422 b·d)
  const sheetLinks: NavItem[] = [...commonV3.filter((n) => !tabHrefs.has(n.href.split('?')[0]) && n.href !== '/notifications' && !n.href.startsWith('/assistant')), { href: '/settings', label: '설정·알림', icon: Settings }];
  // #422 c: 업무 공간 메뉴 칸은 '내 주간 보고'(+ 매출 권한)만 — 홈·업무·결재는 하단 탭, 프로젝트는 업무 화면 안에서
  const sheetSpaceMenu: NavItem[] = (v3 ? spaceMenuV3 : spaceNav).filter((n) => !tabHrefs.has(n.href.split('?')[0]) && !(space === 'work' && n.href === '/projects'));
  // #185: 더보기 = 사이드바와 같은 소분류 머리·순서. 하단 탭·머리줄(알림·AI 비서)과 겹치는 줄, 업무 공간의 프로젝트(#422 c)는 뺀다. 맨 끝 '설정'
  const sheetGroups: { key: string; label: string; items: NavItem[] }[] = [...menuGroups.map((g) => ({ ...g, items: g.items.filter((n) => !tabHrefs.has(n.href.split('?')[0]) && n.href !== '/notifications' && !n.href.startsWith('/assistant') && !(space === 'work' && n.href === '/projects')) })).filter((g) => g.items.length > 0),
    { key: 'me', label: '설정', items: [{ href: '/settings', label: '설정·알림', icon: Settings }] }];
  // 영업·마케팅 메뉴 칸: 그 공간 묶음 머리(영업·영업 설정 / 계획·제작·게시·성과·설정)로 나눔
  const sheetSpaceGroups = sheetSpaceMenu.reduce<{ label: string; items: NavItem[] }[]>((acc, n) => { const l = n.group ?? `${sm.short} 메뉴`; const last = acc[acc.length - 1]; if (last && last.label === l) last.items.push(n); else acc.push({ label: l, items: [n] }); return acc; }, []);
  const matchOf = new Map(spaceNav.filter((n) => n.match).map((n) => [n.href, n.match!]));
  const active = (href: string) => {
    const m = matchOf.get(href); if (m) return m.some((x) => path === x || path.startsWith(`${x}/`)); // 대표 12/16 마케팅 메뉴 묶음
    const [p, q] = href.split('?');
    if (p === '/reports/mine' || p === '/branch-reports') return path === '/reports' || path.startsWith('/reports/') || path.startsWith('/branch-reports'); // #1119 '보고' 하나
    if (p === '/') return path === '/';
    if (/^\/s\/[a-z]+$/.test(p)) return path === p; // 로컬 검수 10/17: 공간 첫 화면(영업 홈 등)은 하위 메뉴에 있을 때 같이 강조하지 않음
    if (q) return path === p && query.includes(q);
    // #481: 같은 주소에 ?tab= 메뉴(제작의뢰실)가 따로 있으면 그 탭을 보는 동안 상위 메뉴(자동 제작)는 강조하지 않음
    if (path === p && spaceNav.some((o) => o.href !== href && o.href.startsWith(p + '?') && query.includes(o.href.split('?')[1]))) return false;
    return path.startsWith(p);
  };

  async function logout() {
    let pushEndpoint: string | undefined;
    try { pushEndpoint = localStorage.getItem('wos_push_endpoint') ?? undefined; } catch {}
    await clearReminders().catch(() => {});
    await api('/api/auth/logout', { body: { pushEndpoint } }).catch(() => {});
    try { localStorage.setItem('wos_oauth_fresh', '1'); } catch {} // #1114: 로그아웃 뒤 첫 소셜 로그인은 계정 다시 확인
    await refreshWidget(); // #194 바탕화면 위젯이 앞 사람의 할 일을 계속 보이지 않게(로그인 안내로)
    location.href = '/login';
  }
  // #1087 필수 AI 동의 화면의 [로그아웃] — 메뉴의 로그아웃과 같은 정리(알림 끊기·위젯)
  const logoutRef = useRef(logout); logoutRef.current = logout;
  useEffect(() => { const h = () => { void logoutRef.current(); }; window.addEventListener('wos-logout', h); return () => window.removeEventListener('wos-logout', h); }, []);
  const toggleCollapsed = () => setCollapsed((c) => { writePref('wos_nav_collapsed', c ? '0' : '1'); return !c; });
  const create = (what: 'task' | 'event' | 'project') => {
    setCreateMenu(false);
    if (what === 'task') setQuick(true);
    else if (what === 'event') setQuickEv({ date: seoulToday() });
    else router.push('/projects?new=1');
  };

  /** 394차: 메뉴·하단 탭 주소 → 그 화면 안 읽은 알림 수(홈·공간 첫 화면은 없음) */
  const areaBadge = (href: string) => { const a = areaOf(href); return a ? areas[a] ?? 0 : 0; };
  const pageArea = areaOf(path);
  const pageAlarms = pageArea && path !== '/notifications' && readyPath === path ? areas[pageArea] ?? 0 : 0;
  /** quiet = 394차 화면별 알림 숫자(링크 이름에 섞지 않음 — '업무'를 '업무 3'으로 바꾸지 않게, 전체 수는 알림 종의 이름에) */
  const navLink = (n: NavItem, badge?: number, quiet = false, dot = false) => {
    const on = active(n.href);
    const why = (badge || dot) && n.href !== '/notifications' && n.href !== '/messages' ? menuWhy(n.href) : undefined;
    return (
      <Link key={n.href} href={n.href} prefetch={NAV_PREFETCH.has(n.href) ? undefined : false} aria-current={on ? 'page' : undefined} title={collapsed ? `${n.label}${why ? ` — ${why}` : ''}` : why} data-nav-why={why} {...pressHint(why)} style={on && space !== 'work' ? { background: sm.color } : undefined}
        className={cx('group relative flex h-9 items-center gap-2.5 rounded-input px-2.5 text-sm transition-colors', on ? 'bg-brand-600 font-semibold text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-ink', collapsed && 'justify-center px-0')}>
        <NavPending className="inset-x-2 bottom-0.5" />
        <n.icon className={cx('size-[18px] shrink-0', on ? 'text-white' : 'text-slate-500 group-hover:text-slate-600')} aria-hidden />
        {!collapsed && <span className="flex-1 truncate">{n.label}</span>}
        {!!badge && <span aria-hidden={quiet || undefined} data-nav-badge={quiet ? 'area' : undefined} className={cx('rounded-full bg-red-500 text-[11px] font-semibold leading-4 text-white tabular-nums', collapsed ? 'absolute ml-5 -mt-5 px-1' : 'px-1.5')}>{badge > 99 ? '99+' : badge}</span>}
        {!badge && dot && <span role="img" aria-label="확인할 것 있음" title="확인할 것이 있습니다" data-nav-dot className={cx('size-2 rounded-full bg-red-500', collapsed && 'absolute ml-5 -mt-5')} />}
      </Link>
    );
  };
  /** 사이드바 한 줄 — 알림·메시지는 안 읽은 수, 나머지는 그 메뉴 영역 숫자(#1171) */
  // 나1: '더 보기' 접힘 — 접힌 메뉴의 숫자 합을 머리에 · 지금 연 화면이 접힌 메뉴면 펼쳐 보임
  const moreItems = spaceNav.filter((n) => n.more);
  const moreBadge = moreItems.reduce((a, n) => a + menuBadge(n.href), 0);
  const mktOpen = mktMore || moreItems.some((n) => active(n.href));
  const navRow = (n: NavItem) => (n.href === '/notifications' ? navLink(n, unread) : n.href === '/messages' ? navLink(n, chatUnread) : navLink(n, menuBadge(n.href), true, menuDot(n.href)));

  return (
    <SessionCtx.Provider value={sessionLive}>
      <div className="app-shell min-h-screen bg-canvas text-ink sm:flex" data-space={space} style={sm.bg ? { background: sm.bg } : undefined}>
        {/* 사이드바 (데스크톱) */}
        <aside className={cx('hidden shrink-0 flex-col border-r border-line bg-white text-slate-700 transition-[width] duration-150 sm:sticky sm:top-0 sm:flex sm:h-screen', collapsed ? 'w-[60px]' : 'w-60')} aria-label="사이드바">
          {spaces.length > 1 && v3 ? (
            // ⑦ ① 공간 전환 탭(공간 색) — 요약은 title, 다른 공간 배지
            <div className={cx('px-2 pt-2', collapsed && 'px-1')} data-testid="space-tabs">
              <div className={cx('grid gap-1 rounded-[10px] bg-slate-100 p-1', collapsed ? 'grid-cols-1' : spaces.length >= 3 ? 'grid-cols-3' : 'grid-cols-2')} role="tablist" aria-label="공간 전환">
                {spaces.map((sp, i) => { const on = sp === space; const info = spaceInfo.data?.summary[sp]; return (
                  <button key={sp} role="tab" aria-selected={on} onClick={() => goSpace(sp)} data-testid={`space-tab-${sp}`} title={`${SPACE_META[sp].label}${spaceText(sp) ? ` · ${spaceText(sp)}` : ''} (Ctrl ${i + 1})`}
                    className={cx('relative flex h-8 items-center justify-center gap-1 rounded-[8px] text-xs font-semibold transition-colors', on ? 'text-white shadow-sm' : 'text-slate-500 hover:text-ink')} style={on ? { background: SPACE_META[sp].color } : undefined}>
                    <SpaceIcon s={sp} />{!collapsed && <span>{SPACE_META[sp].short}</span>}
                    {!on && spaceBadgeN(sp) > 0 && <SpaceBadge sp={sp} n={spaceBadgeN(sp)} label={`${SPACE_META[sp].short} 메뉴 숫자 합`} className="absolute -right-0.5 -top-1 min-w-[16px] px-1 text-[11px] leading-4" />}
                  </button>); })}
              </div>
              {!collapsed && <div className="truncate px-1 pt-1.5 text-[12px] text-slate-500"><span data-testid="space-current">{sm.label}</span>{session.tenant?.name && session.tenant.name !== '워크인' && <span> · {session.tenant.name}</span>}</div>}
            </div>
          ) : spaces.length > 1 ? (
            // V41 공간 카드 → 드롭다운(공간·요약·단축키)
            <div className="relative px-2 pt-2">
              <button onClick={() => setSpaceMenu((v) => !v)} aria-haspopup="menu" aria-expanded={spaceMenu} aria-label="공간 전환" data-testid="space-switch"
                className={cx('flex w-full items-center gap-2.5 rounded-[10px] border p-2 text-left', collapsed && 'justify-center border-transparent p-1')} style={{ background: sm.soft, borderColor: collapsed ? 'transparent' : sm.border }}>
                <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] text-white" style={{ background: sm.color }}><SpaceIcon s={space} /></span>
                {!collapsed && <span className="min-w-0 flex-1 leading-tight"><span className="block truncate text-sm font-bold text-ink" data-testid="space-current">{sm.label}</span><span className="block truncate text-[12px] text-slate-500">{session.tenant?.name ?? '워크인'}</span></span>}
                {!collapsed && <ChevronsUpDown className="size-4 shrink-0" style={{ color: sm.color }} />}
              </button>
              {spaceMenu && (<>
                <div className="fixed inset-0 z-40" onClick={() => setSpaceMenu(false)} />
                <div role="menu" aria-label="공간 전환 메뉴" className="absolute left-2 top-full z-50 mt-1 w-80 rounded-card border border-line bg-white p-2 shadow-pop" data-testid="space-menu">
                  <div className="px-2 py-1.5 text-xs text-ink-3">공간</div>
                  {spaces.map((sp, i) => (
                    <button key={sp} role="menuitem" onClick={() => goSpace(sp)} data-testid={`space-go-${sp}`} className="flex w-full items-center gap-2.5 rounded-[10px] p-2.5 text-left hover:bg-slate-50" style={sp === space ? { background: SPACE_META[sp].soft } : undefined}>
                      <span className="size-3 shrink-0 rounded-full" style={{ background: SPACE_META[sp].color }} />
                      <span className="min-w-0 flex-1"><span className={cx('block text-sm', sp === space ? 'font-bold' : 'font-medium')}>{SPACE_META[sp].label}</span>{!!spaceText(sp) && <span className="block truncate text-[12px] text-ink-3" data-testid={`space-text-${sp}`}>{spaceText(sp)}</span>}</span>
                      {sp === space ? <span className="text-xs" style={{ color: SPACE_META[sp].color }}>지금</span> : <Kbd>Ctrl {i + 1}</Kbd>}
                    </button>
                  ))}
                  <div className="my-1 h-px bg-slate-100" />
                  <p className="px-2 py-1.5 text-[12px] text-ink-3">{admin ? '관리자는 켠 공간을 모두 봅니다 · 공간 켜기와 직원 배정은 관리 › 사용자 › 공간' : '배정된 공간만 보입니다'}</p>
                </div>
              </>)}
            </div>
          ) : (
          <div className={cx('flex h-14 items-center gap-2.5 px-4', collapsed && 'justify-center px-0')}>
            <img src="/icon.svg" alt="" className="size-7" />
            {!collapsed && <div className="min-w-0 leading-tight"><div className="truncate text-sm font-bold text-ink">워크인</div><div className="truncate text-[12px] text-slate-500">{session.tenant?.name ?? '워크인'}</div></div>}
          </div>
          )}
          {locked.length > 0 && ( // #1139(대표 11/24 '영업·마케팅 페이지가 잠겨 보이게, 잠금 표시는 사이드바에서'): 회사가 켜지 않은 공간 = 자물쇠 + 상담 후 사용
            <div className={cx('space-y-0.5 px-2 pb-1 pt-1.5', collapsed && 'px-1')} data-testid="space-locked">
              {locked.map((sp) => (
                <Link key={sp} href={`/spaces/locked?space=${sp}`} prefetch={false} data-testid={`space-locked-${sp}`} title={`${SPACE_META[sp].label} — 상담 후 사용`}
                  className={cx('flex items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-[13px] text-slate-500 hover:bg-slate-50 hover:text-ink', collapsed && 'justify-center px-0')}>
                  <span className="relative flex shrink-0 opacity-60"><SpaceIcon s={sp} />{collapsed && <Lock className="absolute -bottom-1 -right-1.5 size-3 rounded-full bg-white" aria-hidden />}</span>
                  {!collapsed && <><span className="min-w-0 flex-1 truncate">{SPACE_META[sp].short}</span><span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-slate-500"><Lock className="size-3" aria-hidden />상담 후 사용</span></>}
                </Link>
              ))}
            </div>
          )}
          <nav className="scrollbar-thin flex-1 space-y-0.5 overflow-y-auto px-2 pb-3" aria-label="주 메뉴" data-menu-restore>
            {v3 ? <div className={cx('mb-0.5 flex items-center gap-1.5 px-2.5 pb-1 pt-1 text-[12px] font-semibold text-slate-500', collapsed && 'sr-only')} data-testid="nav-space-head"><span className="h-3 w-1 shrink-0 rounded-full" style={{ background: sm.color }} aria-hidden />{sm.short} 메뉴</div>
              : space !== 'work' && !collapsed && <div className="px-2.5 pb-1 pt-0.5 text-[12px] font-semibold text-slate-500">{sm.short}</div>}
            {(v3 ? (space === 'work' ? [] : spaceNav) : space === 'work' ? nav : [...spaceNav, ...commonNav]).map((n, k) => (
              <div key={n.href}>
                {/* 로컬 검수 10/19 → #481(대표 10/23): 마케팅 메뉴 묶음 계획·제작·게시·성과·설정 · #185: 영업 묶음 영업·영업 설정 */}
                {n.more && !spaceNav[k - 1]?.more && !collapsed && <button type="button" onClick={() => setMktMore((v) => { writePref('wos_nav_mkt_more', v ? '0' : '1'); return !v; })} aria-expanded={mktOpen} data-testid="nav-mkt-more"
                  className="mt-1 flex h-8 w-full items-center gap-1.5 rounded-input px-2.5 text-[13px] text-ink-2 hover:bg-slate-100 hover:text-ink">
                  <ChevronDown className={cx('size-3.5 shrink-0 transition-transform', !mktOpen && '-rotate-90')} aria-hidden /><span className="flex-1 text-left">더 보기 <span className="text-slate-500">{moreItems.length}</span></span>
                  {!mktOpen && moreBadge > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-[12px] font-semibold text-white" data-testid="nav-mkt-more-badge">{moreBadge}</span>}</button>}
                {n.more && !mktOpen && !collapsed ? null : <>
                {k < spaceNav.length && n.group && n.group !== spaceNav[k - 1]?.group && <div className={cx(GROUP_HEAD, collapsed && 'sr-only')} data-testid="nav-group">{n.group}</div>}
                {!v3 && space !== 'work' && k === spaceNav.length && <div className={cx('px-2.5 pb-1 pt-3 text-[12px] font-semibold text-slate-500', collapsed && 'sr-only')} data-testid="nav-common">공통</div>}
                {navRow(n)}</>}
                {/* 즐겨찾는 프로젝트는 "프로젝트" 바로 아래 */}
                {n.href === '/projects' && !collapsed && favorites.length > 0 && (
                  <div className="mb-1 ml-4 mt-0.5 space-y-0.5 border-l border-line pl-2">
                    {favorites.map((p) => (
                      <Link prefetch={false} key={p.id} href={`/projects/${p.id}`} className={cx('flex h-7 items-center gap-2 rounded-input px-2 text-[13px]', path === `/projects/${p.id}` ? 'bg-brand-50 font-semibold text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-ink')}>
                        <span className="size-2 shrink-0 rounded-[3px]" style={{ background: p.color }} /><span className="truncate">{p.name}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {/* #185(대표 12/04 메뉴 대/소분류): 업무 공간은 소분류 네 묶음이 곧 메뉴, 영업·마케팅은 그 공간 메뉴 아래에 같은 머리·순서로 */}
            {v3 && (<div className={cx(space !== 'work' && 'pt-2')} data-testid="nav-common-v3">
              {space !== 'work' && <div className="my-1.5 border-t border-line" />}
              {menuGroups.map((g) => (
                <div key={g.key} data-testid="nav-cgroup-box" data-group={g.key}>
                  <div className={cx(GROUP_HEAD, collapsed && 'sr-only')} data-testid="nav-cgroup">{g.label}</div>
                  {g.items.map((n) => (
                    <div key={n.href}>
                      {navRow(n)}
                      {n.href === '/projects' && !collapsed && favorites.length > 0 && (
                        <div className="mb-1 ml-4 mt-0.5 space-y-0.5 border-l border-line pl-2">
                          {favorites.map((p) => (
                            <Link prefetch={false} key={p.id} href={`/projects/${p.id}`} className={cx('flex h-7 items-center gap-2 rounded-input px-2 text-[13px]', path === `/projects/${p.id}` ? 'bg-brand-50 font-semibold text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-ink')}>
                              <span className="size-2 shrink-0 rounded-[3px]" style={{ background: p.color }} /><span className="truncate">{p.name}</span>
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>)}
            {(adminMenu.length > 0 || session.user.platformAdmin) && (
              <div className="pt-3" data-testid="nav-admin">
                <div className="my-2 border-t border-line" />
                {!collapsed && <button onClick={() => setAdminOpen((v) => { writePref('wos_nav_admin', v ? '0' : '1'); return !v; })} aria-expanded={adminOpen}
                  className="flex w-full items-center gap-1 px-2.5 pb-1 text-[12px] font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-700">관리<ChevronDown className={cx('size-3 transition-transform', !adminOpen && '-rotate-90')} />{!adminOpen && adminGroups.reduce((n, g) => n + g.items.reduce((m, x) => m + menuBadge(x.href), 0), 0) > 0 && <span className="ml-auto rounded-full bg-red-500 px-1.5 text-[11px] font-semibold leading-4 text-white tabular-nums" data-testid="nav-admin-badge">{adminGroups.reduce((n, g) => n + g.items.reduce((m, x) => m + menuBadge(x.href), 0), 0)}</span>}</button>}
                {/* #185: 관리 소분류(사람·조직 / 계약·매출 / 회사 설정) */}
                {(adminOpen || collapsed) && adminGroups.map((g) => (
                  <div key={g.key} data-testid="nav-admin-group" data-group={g.key}>
                    <div className={cx('px-2.5 pb-0.5 pt-1.5 text-[12px] font-semibold text-slate-500', collapsed && 'sr-only')}>{g.label}</div>
                    {g.items.map((n) => navRow(n))}{/* 대표 12/17: 관리 메뉴도 숫자(계약 관리 = 손쓸 계약 수) */}
                  </div>
                ))}
              </div>
            )}
          </nav>
          <div className={cx('border-t border-line p-2', collapsed && 'flex justify-center')}>
            <button onClick={toggleCollapsed} className={cx('flex h-8 items-center gap-2 rounded-input px-2.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-ink', !collapsed && 'w-full')} aria-label={collapsed ? '사이드바 펼치기' : '사이드바 접기'}>
              {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" />사이드바 접기</>}
            </button>
          </div>
        </aside>

        {/* 대표 16:30 핫픽스: 휴대폰 대화방(?room=)이 열려 있으면(html[data-chat-room]) 하단 탭·아래 여백을 없애 키보드가 열려도 입력창이 보이게 */}
        <div className="min-w-0 flex-1 pb-[calc(6rem+var(--sab))] sm:pb-0 [[data-chat-room]_&]:pb-0">
          <TitleBar title={sm.label} />
          {/* 상단 바 (데스크톱) */}
          <header className="sticky top-0 z-30 hidden h-14 items-center gap-3 border-b border-line bg-white px-5 sm:flex" style={bandW ? { paddingRight: bandW + 28 } : undefined}>
            <button onClick={() => setPalette(true)} data-testid="open-palette"
              className="mx-auto flex h-9 w-full max-w-md items-center gap-2 rounded-input border border-line bg-canvas px-3 text-sm text-ink-3 transition-colors hover:border-slate-300 hover:bg-white">
              <Search className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate text-left">{/* 점검 ⑧: 좁은 PC(768)에서 두 줄로 꺾이지 않게 */}<span className="lg:hidden">검색</span><span className="hidden lg:inline">{/* 대표 12/30: 입찰을 쓰는 사람(영업 공간 + 회사가 입찰·공고 사용)에게만 '입찰'을 적음 — 단추는 그대로, 글자만 */}{session.features.salesBids ? '업무·프로젝트·사람·일정·입찰 검색' : '업무·프로젝트·사람·일정 검색'}</span></span><span className="hidden lg:inline"><Kbd>Ctrl K</Kbd></span>
            </button>
            <div className="relative">
              <button onClick={() => setCreateMenu((v) => !v)} aria-haspopup="menu" aria-expanded={createMenu} data-testid="create-menu"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-input bg-brand-600 px-3.5 text-sm font-semibold text-white shadow-card hover:bg-brand-700">
                <Plus className="size-4" />만들기
              </button>
              {createMenu && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setCreateMenu(false)} />
                  <div role="menu" className="absolute right-0 z-50 mt-1.5 w-52 animate-fade-up rounded-card border border-line bg-white p-1 shadow-pop">
                    {([['task', '업무', SquarePen, 'N'], ['event', '일정', CalendarPlus, '']] as const).map(([k, l, I, key]) => (
                      (
                        <button key={k} role="menuitem" onClick={() => create(k)} className="flex w-full items-center gap-2.5 rounded-input px-2.5 py-2 text-sm hover:bg-slate-50">
                          <I className="size-4 text-ink-2" /><span className="flex-1 text-left">{l}</span>{key && <Kbd>{key}</Kbd>}
                        </button>
                      )
                    ))}
                  </div>
                </>
              )}
            </div>
            <Link prefetch={false} href="/notifications" aria-label={`알림${unread ? ` ${unread}건` : ''}`} className="relative inline-flex size-9 items-center justify-center rounded-input text-ink-2 hover:bg-slate-100">
              <Bell className="size-[18px]" />{unread > 0 && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-red-500 px-1 text-center text-[11px] font-semibold leading-4 text-white">{unread > 99 ? '99+' : unread}</span>}
            </Link>
            <div className="relative">
              <button onClick={() => setUserMenu((v) => !v)} aria-haspopup="menu" aria-expanded={userMenu} aria-label="내 계정 메뉴" className="flex items-center gap-2 rounded-full p-0.5 pr-2 hover:bg-slate-100">
                <Avatar id={session.user.id} name={session.user.name} size={30} /><ChevronDown className="size-3.5 text-ink-3" />
              </button>
              {userMenu && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setUserMenu(false)} />
                  <div role="menu" className="absolute right-0 z-50 mt-1.5 w-60 animate-fade-up rounded-card border border-line bg-white p-1 shadow-pop">
                    <div className="flex items-center gap-2.5 px-2.5 py-2.5">
                      <Avatar id={session.user.id} name={session.user.name} size={36} />
                      <div className="min-w-0"><div className="flex items-center gap-1.5 truncate text-sm font-semibold">{session.user.name}<RoleBadge role={session.user.role} /></div><div className="truncate text-xs text-ink-2">{(session.terms ?? TERMS_BASE).role[session.user.role]} · {session.user.email}</div></div>
                    </div>
                    <div className="my-1 border-t border-line" />
                    <Link prefetch={false} role="menuitem" href="/settings" className="flex items-center gap-2.5 rounded-input px-2.5 py-2 text-sm hover:bg-slate-50"><Settings className="size-4 text-ink-2" />설정·알림</Link>
                    <Link prefetch={false} role="menuitem" href="/help" className="flex items-center gap-2.5 rounded-input px-2.5 py-2 text-sm hover:bg-slate-50"><HelpCircle className="size-4 text-ink-2" />도움말·문의</Link>
                    {!inApp && <a role="menuitem" href={SITE_HOME} className="flex items-center gap-2.5 rounded-input px-2.5 py-2 text-sm hover:bg-slate-50" data-testid="menu-site"><Globe className="size-4 text-ink-2" />워크인 소개</a>}{/* 362차 #978 app. → www */}
                    <button role="menuitem" onClick={() => { setUserMenu(false); restartTours(); }} className="flex w-full items-center gap-2.5 rounded-input px-2.5 py-2 text-sm hover:bg-slate-50" data-testid="tour-restart"><Compass className="size-4 text-ink-2" />사용 안내 다시 보기</button>
                    <button role="menuitem" onClick={() => { setUserMenu(false); setHelp(true); }} className="flex w-full items-center gap-2.5 rounded-input px-2.5 py-2 text-sm hover:bg-slate-50"><Keyboard className="size-4 text-ink-2" /><span className="flex-1 text-left">단축키</span><Kbd>?</Kbd></button>
                    <button role="menuitem" onClick={logout} className="flex w-full items-center gap-2.5 rounded-input px-2.5 py-2 text-sm text-red-600 hover:bg-red-50"><LogOut className="size-4" />로그아웃</button>
                  </div>
                </>
              )}
            </div>
          </header>

          {trialOn && <div className={cx('hidden items-center justify-center gap-2 px-3 py-1 text-xs font-medium sm:flex md:hidden', trialTone)} data-testid="trial-banner-mid">{trialText}</div>}
          {(!online || pending > 0) && (
            <div className={cx('px-4 py-1.5 text-center text-xs', online ? 'bg-amber-100 text-amber-900' : 'bg-slate-800 text-white')} role="status">
              {online ? `전송 대기 ${pending}건 — 다시 보내는 중` : `오프라인 상태입니다${pending ? ` · 전송 대기 ${pending}건` : ''}. 연결되면 자동 전송합니다.`}
            </div>
          )}
          {/* 상단 바 (모바일) */}
          {/* 머리줄은 상태바 높이만큼 아래로 (고정 높이 안에서 눌리지 않게 높이는 내용 줄에만) */}
          <header className="sticky top-0 z-30 border-b border-line bg-white pt-[var(--sat)] sm:hidden" data-testid="mobile-header">
            <div className="flex h-12 items-center justify-between px-3">
              {/* 대표(10/19): 앱도 PC 처럼 로고·공간 이름을 누르면 공간 전환 시트 */}
              {spaces.length > 1 ? (
                <button type="button" onClick={() => setSpaceSheet(true)} aria-haspopup="dialog" aria-label={`공간 전환 — 지금 ${sm.label}`} data-testid="mobile-space-switch"
                  className="-ml-1 flex min-h-[44px] items-center gap-2 rounded-xl px-1 text-[15px] font-bold text-brand-700 active:bg-slate-100">{space === 'work' ? <img src="/icon.svg" alt="" className="size-7" /> : <span className="flex size-7 items-center justify-center rounded-[8px] text-white" style={{ background: sm.color }} data-testid="mobile-space-logo"><SpaceIcon s={space} /></span>}<span className="max-[380px]:sr-only" style={{ color: sm.color }}>워크인</span>
                  <span className="inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-xs font-medium" style={{ color: sm.color, background: sm.soft, borderColor: sm.border }} data-testid="mobile-space-chip">{sm.short}<ChevronDown className="size-3.5" aria-hidden /></span></button>
              ) : <span className="flex items-center gap-2 text-[15px] font-bold text-brand-700"><img src="/icon.svg" alt="" className="size-7" />워크인</span>}
              {/* 대표(10/19): 아이콘마다 44px·사이 8px, 알림 배지는 아이콘 칸 안에서(프로필과 겹치지 않게) */}
              <span className="flex items-center gap-2" data-testid="mobile-header-actions">
                <button onClick={() => setPalette(true)} className="inline-flex size-11 items-center justify-center rounded-full text-ink-2 active:bg-slate-100" aria-label="검색"><Search className="size-[22px]" /></button>
                {session.features.aiChat && <button onClick={() => setAiDock(true)} className="inline-flex size-11 items-center justify-center rounded-full text-ink-2 active:bg-slate-100" aria-label={aiName(space)} data-testid="mobile-ai"><MessageSquareText className="size-[22px]" /></button>}
                <Link prefetch={false} href="/notifications" className="relative inline-flex size-11 items-center justify-center rounded-full text-ink-2 active:bg-slate-100" aria-label={`알림${unread ? ` ${unread}건` : ''}`} data-testid="mobile-bell">
                  <Bell className="size-[22px]" />{unread > 0 && <span className="absolute right-1.5 top-1.5 min-w-4 rounded-full bg-red-500 px-1 text-center text-[11px] font-semibold leading-4 text-white">{unread > 99 ? '99+' : unread}</span>}
                </Link>
                <button onClick={() => setMore(true)} className="relative inline-flex size-11 items-center justify-center rounded-full active:bg-slate-100" aria-label="프로필·메뉴" data-testid="profile-menu"><Avatar id={session.user.id} name={session.user.name} size={30} /></button>
              </span>
            </div>
          </header>
          {/* #114 ⑦ 휴대폰 상단 '결재할 것 n건' — 내 결재 차례가 있을 때만, 누르면 결재 › 내가 결재할 것 */}
          {approvalsTodo > 0 && !path.startsWith('/approvals') && (
            <Link prefetch={false} href="/approvals?view=todo" className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 sm:hidden" data-testid="approvals-todo-bar">
              <span className="inline-flex items-center gap-1.5"><Stamp className="size-4 text-amber-700" aria-hidden />결재할 것 {approvalsTodo}건</span><span className="text-amber-700">결재하기 ›</span>
            </Link>
          )}
          {/* 대표(10/19): 휴대폰 상단 공간 메뉴 칩 줄은 없앰 — 하단 탭 + 더보기 › 공간 메뉴로(하단 탭과 겹치고 깔끔하지 않음) */}
          <PushRehome appHost={session.features.appHost} />{/* 198차 주소 분리: app. 에서 브라우저 알림 다시 켜기 안내(스위치 켰을 때만) */}
          <AlarmBar items={alarms} onChange={(id) => { setAlarms((a) => a.filter((x) => x.id !== id)); window.dispatchEvent(new Event('wos-refresh')); }} />
          <NewAssigned data={newAssigned} inbox={taskInbox} ready={readyPath === path} blocked={!!session.tenant?.onboarding} onChange={() => pollRef.current()} />
          <main className="mx-auto max-w-7xl p-3 sm:p-6 sm:pb-24">{/* 12/18 대표 '어지러운 정리'(12/16 정리 표·GPT 화면 검수): '공간 전환 칸의 n 숫자 = …' 설명 줄은 뺌(숫자 뜻은 공간 칸 숫자에 마우스를 올리면) — 확인할 것이 있을 때만 한 줄 */}{atSpaceHome && homeDots.length > 0 && <div data-testid="space-badge-line"
            className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border px-3 py-2 text-xs text-ink-2" style={{ borderColor: sm.border, background: sm.soft }}>
            
            <span className="min-w-0 flex-1">
              {/* #264 B2: 고객 화면에 내부 설명('숫자에 넣지 않음') 대신 한 문장 + 바로 가기 */}
              {homeDots.length > 0 && <span data-testid="space-badge-dots"><span className="mr-1 inline-block size-2 rounded-full bg-red-500 align-middle" aria-hidden />{homeDots.join('·')}에서 확인할 것이 있습니다 <Link href={homeDotItems[0].href} prefetch={false} className="font-medium text-accent underline-offset-2 hover:underline" data-testid="space-badge-dots-go">확인하기 ›</Link></span>}</span></div>}
            {pageAlarms > 0 && pageArea && <PageAlarms area={pageArea} n={pageAlarms} onRead={(u) => { setUnread(u); setAreas((a) => ({ ...a, [pageArea]: 0 })); pollRef.current(); }} />}
            {children}</main>{/* 점검 ⑧: PC 오른쪽 아래 떠 있는 메신저·AI 버튼이 마지막 줄을 가리지 않게 */}
        </div>

        {session.tenant?.onboarding && <Onboarding />}
        {/* #77 처음 사용 안내 — 회사 첫 안내 창·결제 잠금 동안은 기다림 */}
        {session.tours && <TourHost userId={session.user.id} seen={session.tours.seen} auto={session.tours.auto} admin={admin} blocked={!!session.tenant?.onboarding || !!session.tenant?.billingLock || !!session.tenant?.signup} features={session.features as Record<string, unknown>} />}
        <BioLock />
        {session.features.aiChat && <Suspense><AiDock open={aiDock} onOpenChange={setAiDock} name={aiName(space)} /></Suspense>}
        <MessengerDock aiOpen={aiDock} />
        <VersionWatch />
        {/* #626 캡처 차단(외부 고객사만 켜짐): 워터마크·인쇄 차단·창 이탈 가림·자동화 차단, 앱은 FLAG_SECURE */}
        <DailyWelcome userId={session.user.id} name={session.user.name} />{/* #483 하루 첫 진입 인사 0.8초 */}
        <PermissionIntro userId={session.user.id} />{/* #528 앱 처음 시작 휴대폰 알림 맞추기(권한 안내) */}
        <TaskPanelHost />{/* 300차 #850 업무는 어디서 눌러도 오른쪽 패널 */}
        <EventPreviewHost />{/* 대표 12/27 일정도 어디서 눌러도 그 자리 미리보기(캘린더로 안 넘어감) */}
        <PerfBeacon />{/* #948 실제 사용자 화면 속도(첫 표시·목록 표시) */}
        <CaptureGuard on={!!session.tenant?.captureBlock} watermark={session.tenant?.captureWatermark !== false} automation={!!session.tenant?.captureAutomation} company={session.tenant?.name ?? '워크인'} userName={session.user.name} />
        {/* V28-3 지원 모드: 빨간 띠(읽기 전용·남은 시간) + 끝내기 */}
        {session.support && (
          <div className="fixed inset-x-0 top-0 z-[60] flex flex-wrap items-center justify-center gap-2 bg-red-600 px-3 py-1.5 text-xs font-semibold text-white" data-testid="support-banner">
            지원 모드 — {session.support.tenantName} (읽기 전용 · {new Date(session.support.until).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}까지 · 모든 조회 기록)
            <button type="button" className="rounded bg-white/20 px-2 py-0.5 hover:bg-white/30" data-testid="support-end"
              onClick={async () => { await api('/api/platform/support', { method: 'DELETE' }).catch(() => {}); window.location.href = '/platform'; }}>지원 모드 끝내기</button>
          </div>
        )}
        {/* 359차 승인제 가입: 승인 대기 = '24시간 안에 연락' 안내 · 거절 = 사유 — 데이터 만들기·초대는 서버에서도 막힘 */}
        {session.tenant?.signup && (
          <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/70 p-4" data-testid={session.tenant.signup.status === 'pending' ? 'signup-pending' : 'signup-rejected'}>
            <div className="w-full max-w-sm rounded-card bg-white p-5 text-center shadow-pop">
              {session.tenant.signup.status === 'pending' ? <>
                <p className="text-lg font-bold">가입 신청이 접수됐습니다</p>
                <p className="mt-2 text-sm text-ink-2">24시간 안에 연락드립니다. 승인되면 메일로 알려 드리고, 그때부터 14일 무료 체험이 시작됩니다.</p>
                <p className="mt-3 rounded-input bg-slate-50 px-3 py-2 text-xs text-ink-2">{session.tenant.name} · {session.user.email}</p>
              </> : <>
                <p className="text-lg font-bold">가입 신청이 승인되지 않았습니다</p>
                {session.tenant.signup.reason && <p className="mt-2 text-sm text-ink-2" data-testid="signup-reject-reason">사유: {session.tenant.signup.reason}</p>}
                <p className="mt-2 text-xs text-ink-3">궁금한 점은 워크인 소개 사이트의 [문의하기]로 남겨 주세요.</p>
              </>}
              <button type="button" onClick={logout} className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-input border border-line px-4 py-2 text-sm font-medium text-ink-2 hover:bg-slate-50" data-testid="signup-logout">로그아웃</button>
            </div>
          </div>
        )}
        {/* V28 B2 미납: 7일 읽기 전용 띠 · 30일 이용 중지(결제 안내만) */}
        {session.tenant?.billingLock === 'read_only' && (
          <div className="fixed inset-x-0 top-[var(--sat0)] z-[36] bg-red-600 px-3 py-1 text-center text-xs font-medium text-white" data-testid="billing-ro-banner" ref={roBandRef}>
            {inApp ? `지금은 읽기 전용입니다 — ${IOS_ADMIN_NOTE}` : <>결제가 7일 넘게 밀려 읽기 전용입니다 — {<><a href="/admin/usage" className="underline">결제하면 바로 복구</a> (30일 미납이면 이용 중지)</>}</>}
          </div>
        )}
        {session.tenant?.billingLock === 'suspended' && path !== '/admin/usage' && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/70 p-4" data-testid="billing-suspended">
            <div className="max-w-sm rounded-card bg-white p-5 text-center shadow-pop">
              <p className="text-lg font-bold">워크인 이용이 중지되었습니다</p>
              <p className="mt-2 text-sm text-ink-2">{inApp ? `데이터는 그대로 남아 있습니다. ${billingNote()}` : <>결제가 30일 넘게 밀렸습니다. {['owner', 'admin'].includes(session.user.role) ? '결제하면 바로 다시 쓸 수 있어요. 데이터는 그대로 남아 있습니다.' : '회사 관리자에게 결제를 요청해 주세요. 데이터는 그대로 남아 있습니다.'}</>}</p>
              {!inApp && ['owner', 'admin'].includes(session.user.role) && <a href="/admin/usage" className="mt-4 inline-block rounded-input bg-brand-600 px-4 py-2 text-sm font-medium text-white">결제하러 가기</a>}
            </div>
          </div>
        )}
        {/* 17차: 무료 체험 D-n · 끝나면 읽기 전용 안내 */}
        {/* 대표 12/29(GPT 화면 검수): 640~767px 은 옆 메뉴 때문에 머리줄이 좁아 알약이 알림 종·프로필을 가렸다 → 그 폭은 알약을 숨기고(sm:hidden md:flex — 숨으면 너비 0 이라 머리줄 오른쪽도 안 비움) 머리줄 아래 띠(trial-banner-mid)로 */}
        {trialOn && session.tenant?.trial && (
          <div className={cx('fixed inset-x-0 top-[var(--sat0)] z-[35] flex items-center justify-center gap-2 px-3 py-1 text-xs font-medium sm:hidden md:left-auto md:right-4 md:top-4 md:flex md:rounded-full md:shadow-card', trialTone)} data-testid="trial-banner" ref={bandRef}>
            {trialText}
          </div>
        )}
        {/* 하단 탭 (모바일): 홈 · 업무 · [+] · 캘린더 · 메시지 (+ 정중앙) */}
        {/* 대표 결정(10/19): 가운데 + 버튼 없이 공간마다 같은 크기 5칸 — 4개 메뉴 + 더보기(그 공간 나머지 메뉴·공통·공간 전환·만들기) */}
        <nav className={cx('fixed bottom-0 left-0 right-0 z-40 grid border-t border-line bg-white pb-[var(--sab)] sm:hidden [[data-chat-room]_&]:hidden', mobileTabs.length >= 5 ? 'grid-cols-5' : 'grid-cols-4')} aria-label="하단 메뉴" data-menu-restore data-testid="mobile-tabs" data-space={tabSpace}>
          {mobileTabs.map((n) => <TabLink key={n.href} n={n} on={n.match ? n.match.some((m) => path.startsWith(m)) : active(n.href)} badge={n.badge || menuBadge(n.href)} quiet={!n.badge && !!menuBadge(n.href)} why={(n.badge || menuBadge(n.href)) && n.href !== '/messages' ? menuWhy(n.href) : undefined} />)}
        </nav>
        {/* 대표 10/20 16:20 (#106) 휴대폰 오른쪽 아래 말풍선 — 최근 대화방 바로·안 읽은 수·길게 누르면 AI 비서, 대화방·키보드·알람 띠에서 숨김 */}
        <ChatBubble unread={chatUnread} ai={!!session.features.aiChat} alarm={alarms.length > 0} />

        {spaceSheet && spaces.length > 1 && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 sm:hidden" onClick={() => setSpaceSheet(false)}>
            <div role="dialog" aria-label="공간 전환" className="absolute bottom-0 left-0 right-0 max-h-[90dvh] animate-fade-up overflow-y-auto overscroll-contain rounded-t-card bg-white p-3 pb-[calc(var(--sab)+16px)]" onClick={(e) => e.stopPropagation()} data-testid="space-sheet">
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-200" />
              <div className="flex items-center gap-2 px-2 pb-2"><div className="min-w-0 flex-1"><div className="text-base font-bold">공간 전환</div><div className="truncate text-xs text-ink-2">{session.tenant?.name ?? '워크인'}</div></div>
                <button onClick={() => setSpaceSheet(false)} className="rounded-full p-2 text-ink-3" aria-label="닫기"><X className="size-5" /></button></div>
              <div className="space-y-1">{spaces.map((sp) => (
                <button key={sp} onClick={() => { setSpaceSheet(false); goSpace(sp); }} data-testid={`sheet-space-${sp}`} className="flex min-h-[60px] w-full items-center gap-3 rounded-xl border-[1.5px] px-3 py-2 text-left"
                  style={sp === space ? { background: SPACE_META[sp].soft, borderColor: SPACE_META[sp].color } : { borderColor: 'transparent' }}>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] text-white" style={{ background: SPACE_META[sp].color }}><SpaceIcon s={sp} /></span>
                  <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{SPACE_META[sp].label}</span>{!!spaceText(sp) && <span className="block truncate text-xs text-ink-2" data-testid={`space-text-${sp}`}>{spaceText(sp)}</span>}</span>
                  {sp === space && <Check className="size-5" style={{ color: SPACE_META[sp].color }} aria-label="지금 공간" />}
                  {sp !== space && spaceBadgeN(sp) > 0 && <SpaceBadge sp={sp} n={spaceBadgeN(sp)} label={`${SPACE_META[sp].short} 메뉴 숫자 합`} className="min-w-[22px] px-1.5 text-xs leading-[22px]" />}
                </button>))}</div>
              <p className="px-2 pt-2 text-[12px] text-ink-3">{admin ? '관리자는 켠 공간을 모두 봅니다' : '배정된 공간만 보입니다'}</p>
            </div>
          </div>
        )}
        {/* V14 51: 메뉴 항목을 누르면 화면이 바뀔 때(경로 변경 effect) 닫는다 — 누르는 순간 닫으면 iOS 가 눌림 효과를 뒤 화면 요소에 남긴다 */}
        {more && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 sm:hidden" onClick={() => setMore(false)}>
            {/* 로컬 검수 10/17: 공간 카드가 더해져 화면보다 길어짐 → 화면 90% 까지만, 안에서 스크롤(맨 위 프로필·공간부터 보임) */}
            <div className="absolute bottom-0 left-0 right-0 max-h-[90dvh] animate-fade-up overflow-y-auto overscroll-contain rounded-t-card bg-white p-3 pb-[calc(var(--sab)+16px)]" onClick={(e) => e.stopPropagation()} data-testid="more-sheet" data-menu-restore>
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-200" />
              <div className="flex items-center gap-3 px-3 py-2">
                <Avatar id={session.user.id} name={session.user.name} size={40} />
                {/* 대표 결정 15-25(10/26 15:50, #462): 휴대폰 프로필 시트에서만 직책 배지를 뺌 — PC 메뉴·목록·메신저는 그대로 */}
                <div className="min-w-0 flex-1"><div className="flex items-center gap-1.5 font-semibold" data-testid="more-sheet-name">{session.user.name}</div><div className="truncate text-xs text-ink-2">{(session.terms ?? TERMS_BASE).role[session.user.role]} · {session.user.email}</div></div>
                <button onClick={() => setMore(false)} className="rounded-full p-2 text-ink-3" aria-label="닫기"><X className="size-5" /></button>
              </div>
              {/* 대표 확정 10/22(#422 b): 하단 '더보기'를 없애고 이 시트는 오른쪽 위 프로필 버튼으로 연다 — '만들기' 줄은 뺌(업무 화면 [업무 추가]·캘린더·리드 화면에 있음, 음성은 업무 등록 창 안 [음성]) */}
              {locked.length > 0 && ( // #1139 휴대폰: 프로필 시트에도 잠긴 공간(자물쇠 + 상담 후 사용)
                <div className="space-y-1 border-t border-line px-1 pb-1 pt-2" data-testid="mobile-space-locked">
                  {locked.map((sp) => (
                    <Link key={sp} href={`/spaces/locked?space=${sp}`} prefetch={false} onClick={() => setMore(false)} data-testid={`mobile-space-locked-${sp}`}
                      className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-ink-2 hover:bg-slate-50">
                      <span className="opacity-60"><SpaceIcon s={sp} /></span><span className="min-w-0 flex-1 text-[15px]">{SPACE_META[sp].label}</span>
                      <span className="inline-flex items-center gap-1 text-xs text-ink-3"><Lock className="size-3.5" aria-hidden />상담 후 사용</span>
                    </Link>
                  ))}
                </div>
              )}
              {spaces.length > 1 && (
                <div className="space-y-1 border-t border-line px-1 pb-1 pt-2" data-testid="mobile-spaces">
                  <div className="px-2 text-xs text-ink-3">공간 전환</div>
                  {spaces.map((sp) => (
                    <button key={sp} onClick={() => goSpace(sp)} data-testid={`mobile-space-${sp}`} className="flex min-h-[60px] w-full items-center gap-3 rounded-xl border-[1.5px] px-3 py-2 text-left"
                      style={sp === space ? { background: SPACE_META[sp].soft, borderColor: SPACE_META[sp].color } : { borderColor: 'transparent' }}>
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] text-white" style={{ background: SPACE_META[sp].color }}><SpaceIcon s={sp} /></span>
                      <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{SPACE_META[sp].label}</span>{!!spaceText(sp) && <span className="block truncate text-xs text-ink-2" data-testid={`space-text-${sp}`}>{spaceText(sp)}</span>}</span>
                      {sp === space && <Check className="size-5" style={{ color: SPACE_META[sp].color }} aria-label="지금 공간" />}
                      {sp !== space && spaceBadgeN(sp) > 0 && <SpaceBadge sp={sp} n={spaceBadgeN(sp)} label={`${SPACE_META[sp].short} 메뉴 숫자 합`} className="min-w-[22px] px-1.5 text-xs leading-[22px]" />}
                    </button>
                  ))}
                </div>
              )}
              {/* #185(대표 12/04): 더보기 = PC 사이드바와 같은 소분류 머리·순서 · 관리 줄은 등급이 아니라 메뉴 권한 표 그대로(PC 와 같은 목록) */}
              {v3 ? (<>
                {space !== 'work' && sheetSpaceGroups.length > 0 && (
                  <div className="border-t border-line px-1 pb-1 pt-2" data-testid="mobile-space-menu">
                    {sheetSpaceGroups.map((g) => (<div key={g.label} className="pb-1.5">
                      <div className="px-2 text-xs text-ink-3" data-testid="mobile-group-head">{g.label}</div>
                      <div className="mt-1 grid grid-cols-2 gap-1.5">{g.items.map((n) => (
                        <Link prefetch={false} key={n.href} href={n.href} onClick={() => setMore(false)} className="flex min-h-[44px] items-center gap-2 rounded-xl border border-line px-3 text-sm" style={active(n.href) ? { background: sm.soft, borderColor: sm.color } : undefined}>
                          <n.icon className="size-4 shrink-0" style={{ color: sm.color }} aria-hidden /><span className="truncate">{n.label}</span></Link>))}</div>
                    </div>))}
                  </div>
                )}
                <div className="border-t border-line px-1 pb-1 pt-2" data-testid="profile-links">
                  {sheetGroups.map((g) => (<div key={g.key} className="pb-1.5" data-group={g.key}>
                    <div className="px-2 text-xs text-ink-3" data-testid="mobile-group-head">{g.label}</div>
                    <div className="mt-1 grid grid-cols-2 gap-1.5">{g.items.map((n) => { const b = n.href === '/messages' ? chatUnread : 0; return (
                      <Link prefetch={false} key={n.href} href={n.href} onClick={() => setMore(false)} className="flex min-h-[44px] items-center gap-2 rounded-xl border border-line px-3 text-sm" style={active(n.href) ? { background: sm.soft, borderColor: sm.color } : undefined}>
                        <n.icon className="size-4 shrink-0 text-ink-2" aria-hidden /><span className="truncate">{n.label}</span>{!!b && <span className="ml-auto rounded-full bg-red-500 px-1.5 text-[11px] font-semibold leading-4 text-white">{b}</span>}</Link>); })}</div>
                  </div>))}
                </div>
                {adminGroups.length > 0 && (
                  <div className="border-t border-line pb-1 pt-1" data-testid="mobile-admin">
                    {adminGroups.map((g) => (<div key={g.key} data-group={g.key}>
                      <div className="px-3 pt-2 text-xs text-ink-3" data-testid="mobile-admin-head">관리 · {g.label}</div>
                      {g.items.map((n) => (<Link prefetch={false} key={n.href} href={n.href} onClick={() => { if (path === n.href) setMore(false); }} className="flex items-center gap-3 rounded-input px-3 py-3 text-sm active:bg-slate-100"><n.icon className="size-5 shrink-0 text-ink-2" />{n.label}</Link>))}
                    </div>))}
                  </div>
                )}
                <div className="my-1 border-t border-line" />
                {([['/help', '도움말·문의', HelpCircle], ...(session.features.googleSync ? [['/settings/google', 'Google Calendar 연동(선택)', CalendarDays]] : [])] as [string, string, LucideIcon][]).map(([h, l, I]) => (
                  <Link prefetch={false} key={h} href={h} onClick={() => { if (path === h) setMore(false); }} className="flex items-center gap-3 rounded-input px-3 py-3 text-sm active:bg-slate-100"><I className="size-5 text-ink-2" />{l}</Link>))}
              </>) : (<>
              {sheetSpaceMenu.length > 0 && (
                <div className="border-t border-line px-1 pb-1 pt-2" data-testid="mobile-space-menu">
                  <div className="px-2 text-xs text-ink-3">{sm.short} 메뉴</div>
                  <div className="mt-1 grid grid-cols-2 gap-1.5">{sheetSpaceMenu.map((n) => (
                    <Link prefetch={false} key={n.href} href={n.href} onClick={() => setMore(false)} className="flex min-h-[44px] items-center gap-2 rounded-xl border border-line px-3 text-sm" style={active(n.href) ? { background: sm.soft, borderColor: sm.color } : undefined}>
                      <n.icon className="size-4 shrink-0" style={{ color: sm.color }} aria-hidden /><span className="truncate">{n.label}</span></Link>))}</div>
                </div>
              )}
              {/* #422 d: 하단 탭·머리줄(알림·AI 비서)과 겹치지 않는 공통 메뉴 + 설정 */}
              <div className="border-t border-line px-1 pb-1 pt-2" data-testid="profile-links">
                <div className="mt-1 grid grid-cols-2 gap-1.5">{sheetLinks.map((n) => { const b = n.href === '/messages' ? chatUnread : 0; return (
                  <Link prefetch={false} key={n.href} href={n.href} onClick={() => setMore(false)} className="flex min-h-[44px] items-center gap-2 rounded-xl border border-line px-3 text-sm" style={active(n.href) ? { background: sm.soft, borderColor: sm.color } : undefined}>
                    <n.icon className="size-4 shrink-0 text-ink-2" aria-hidden /><span className="truncate">{n.label}</span>{!!b && <span className="ml-auto rounded-full bg-red-500 px-1.5 text-[11px] font-semibold leading-4 text-white">{b}</span>}</Link>); })}</div>
              </div>
              <div className="my-1 border-t border-line" />
              {(v3 ? [['/help', '도움말·문의', HelpCircle], ...(session.features.googleSync ? [['/settings/google', 'Google Calendar 연동(선택)', CalendarDays]] : []),
                ...(admin ? adminMenu.map((n) => [n.href, n.label, n.icon]) : nav.filter((n) => n.href === '/revenue').map((n) => [n.href, n.label, n.icon])), ...(session.user.platformAdmin ? [['/platform', '플랫폼 운영', Building2]] : [])] as [string, string, LucideIcon][]
              : [['/projects', '프로젝트', FolderKanban], ...nav.filter((n) => n.href === '/library' || n.href === '/assistant').map((n) => [n.href, n.label, n.icon]), ['/settings', '설정·알림', Settings], ['/help', '도움말·문의', HelpCircle],
                ...(session.features.googleSync ? [['/settings/google', 'Google Calendar 연동(선택)', CalendarDays]] : []),
                ...(admin ? adminMenu.map((n) => [n.href, n.label, n.icon]) : nav.filter((n) => n.href === '/revenue').map((n) => [n.href, n.label, n.icon])), ...(session.user.platformAdmin ? [['/platform', '플랫폼 운영', Building2]] : [])] as [string, string, LucideIcon][]).map(([h, l, I], i) => (<Fragment key={h}>
                {v3 && admin && i === 1 + (session.features.googleSync ? 1 : 0) && adminMenu.length > 0 && <div className="px-3 pt-2 text-xs text-ink-3" data-testid="mobile-admin-head">관리</div>}
                <Link prefetch={false} href={h} onClick={() => { if (path === h) setMore(false); }} className="flex items-center gap-3 rounded-input px-3 py-3 text-sm active:bg-slate-100"><I className="size-5 text-ink-2" />{l}</Link>
              </Fragment>))}
              </>)}
              <button onClick={() => { setMore(false); restartTours(); }} className="flex w-full items-center gap-3 rounded-input px-3 py-3 text-left text-sm active:bg-slate-100" data-testid="tour-restart-m"><Compass className="size-5 text-ink-2" />사용 안내 다시 보기</button>
              <button onClick={logout} className="flex w-full items-center gap-3 rounded-input px-3 py-3 text-left text-sm text-red-600 active:bg-red-50"><LogOut className="size-5" />로그아웃</button>
            </div>
          </div>
        )}
        <VoiceAddTask />
        <Modal open={help} onClose={() => setHelp(false)} title="단축키">
          <ul className="divide-y divide-line text-sm">
            {SHORTCUTS.map(([k, l]) => <li key={k} className="flex items-center justify-between py-2"><span>{l}</span><span className="flex gap-1">{k.split(' ').filter((x) => x !== '다음' && x !== '·').map((x) => <Kbd key={x}>{x}</Kbd>)}</span></li>)}
          </ul>
          <p className="mt-3 text-xs text-ink-2">업무 목록에서는 ↑↓ 로 이동하고 Enter 로 엽니다.</p>
        </Modal>
        <Modal open={pushAsk} onClose={() => { try { localStorage.setItem('wos_push_asked', '1'); } catch {} setPushAsk(false); }} title="알림 받기">
          <div className="space-y-3 text-sm" data-testid="push-ask">
            <p>워크인은 다음 경우에 휴대폰으로 알려 드립니다. 앱이 닫혀 있어도 받을 수 있습니다.</p>
            <ul className="list-disc space-y-1 pl-5 text-ink-2">
              <li>일정 시작 전 (기본 30분 전, 설정·일정마다 변경)</li>
              <li>업무 배정 · 멘션 · 마감 임박 · 검토 요청</li>
            </ul>
            <p className="text-xs text-ink-3">알림을 누르면 해당 업무·일정 화면이 열립니다. 언제든 설정에서 끄거나 종류별로 고를 수 있습니다.</p>
            <div className="flex justify-end gap-2 pt-1">
              <button className="h-9 rounded-input px-3 text-sm text-ink-2 hover:bg-slate-100" onClick={() => { try { localStorage.setItem('wos_push_asked', '1'); } catch {} setPushAsk(false); }}>나중에</button>
              <button className="h-9 rounded-input bg-brand-600 px-4 text-sm font-semibold text-white" onClick={async () => { setPushAsk(false); try { await enableNativePush(); toast.ok('이 기기에서 알림을 받습니다'); } catch (e: any) { toast.error(e.message); } }}>알림 받기</button>
            </div>
          </div>
        </Modal>
        <QuickAddTask key={quickDue ?? 'd'} open={quick} onClose={() => { setQuick(false); setQuickDue(undefined); }} defaults={quickDue ? { dueDate: quickDue } : undefined} />
        {quickEv && (() => { const d = quickEv.date; const s = d === seoulToday() ? nextHour() : { start: '09:00', end: '10:00' };
          const touchUi = window.innerWidth < 640 || !!window.matchMedia?.('(pointer: coarse)').matches;
          return <QuickCreate key={d} x={Math.max(8, Math.round(window.innerWidth / 2 - 160))} y={96} date={d} start={s.start} end={s.end} endDate={d} allDay={false} sheet={touchUi} meeting={!!quickEv.meeting}
            calendars={evCals.data?.calendars ?? []} onClose={() => setQuickEv(null)} onSaved={() => { setQuickEv(null); broadcastRefresh(); }}
            // 자세한 일정 창은 캘린더 화면에만 있어 [옵션 더보기]만 그쪽으로(적던 내용 그대로)
            onMore={(draft) => { if (draftToCalendar(draft, (h) => router.push(h))) setQuickEv(null); }}
            onSwitchTask={() => { setQuickEv(null); setQuickDue(d); setQuick(true); }} />; })()}
        <CommandPalette open={palette} onClose={() => setPalette(false)} onQuickAdd={() => setQuick(true)} withBids={!!session.features.salesBids && (!session.features.salesHubTabs || session.features.salesHubTabs.includes('bids')) /* 대표 12/30: 검색 창에서 입찰 공고도 찾기(입찰을 쓰는 사람만) */} />
        <AiConsentGate off={!!session.support || !!session.tenant?.signup} />{/* 로컬 11/21 #1092: 승인 대기·거절 회사는 '가입 신청이 접수됐습니다' 창만(AI 창이 겹쳐 뜨지 않게) */}
        <Toaster />
        <ConfirmHost />
      </div>
    </SessionCtx.Provider>
  );
}

/** 로컬 10/28 17:45(238차 되돌림 뒤 운영 측정): 첫 화면 직후 사이드바 링크 자동 미리 받기로 서버 요청이 19~33개 몰려 그동안 누르면 느려짐 — 자주 쓰는 다섯 곳만 미리 받음(나머지는 누를 때) */
const NAV_PREFETCH = new Set(['/', '/tasks', '/calendar', '/messages', '/approvals']);
// 241차(로컬 10/28 19:20 '다섯 곳으로 줄인 뒤에도 첫 화면 요청 19개'): 홈 목록(업무·일정·공지·팀)·알림·설정·프로젝트·더보기 링크도 자동 미리 받기 끔 — 누를 때 받음

/** 243차 #763(대표 '앱에서는 아직 화면이 바로바로 넘어가지 않는다'): 누른 메뉴·탭에 바로 '받는 중' 표시 — 238차 교훈대로 이전 화면은 그대로 두고 그 메뉴 위에만 얇은 막대 */
function NavPending({ className }: { className?: string }) {
  const { pending } = useLinkStatus();
  return <span aria-hidden data-pending={pending ? '1' : undefined} className={cx('pointer-events-none absolute h-0.5 rounded-full bg-brand-600 transition-opacity duration-100', pending ? 'animate-pulse opacity-100' : 'opacity-0', className)} />;
}

/** 394차(대표 11/13 '각 페이지별 알람이 보일 수 있도록'): 화면 위 한 줄 — 이 화면으로 가는 안 읽은 알림 수 · [보기](알림 화면에서 이 화면 알림만) · [모두 읽음](이 화면 것만) */
function PageAlarms({ area, n, onRead }: { area: string; n: number; onRead: (unread: number) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="mb-3 flex items-center gap-2 rounded-input border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-900" data-testid="page-alarms" data-area={area}>
      <Bell className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{areaLabel(area)}</b> 새 알림 <b className="font-semibold tabular-nums" data-testid="page-alarms-count">{n > 99 ? '99+' : n}</b>건</span>
      <Link prefetch={false} href={`/notifications?area=${encodeURIComponent(area)}`} className="inline-flex min-h-[32px] shrink-0 items-center rounded-input bg-white px-2.5 text-xs font-semibold text-red-800 ring-1 ring-red-200" data-testid="page-alarms-open">보기</Link>
      <button type="button" disabled={busy} className="inline-flex min-h-[32px] shrink-0 items-center px-1 text-xs text-red-800 underline disabled:opacity-50" data-testid="page-alarms-read"
        onClick={async () => { setBusy(true); try { const r = await api<{ unread: number }>('/api/notifications/read', { body: { area } }); onRead(r.unread); window.dispatchEvent(new CustomEvent('wos-unread', { detail: { value: r.unread } })); } catch (e: any) { toast.error(e?.message || '읽음 처리를 못 했습니다'); } setBusy(false); }}>모두 읽음</button>
    </div>
  );
}

/** #1173(대표 11/26 '어떤 숫자를 근거로 알림이 표시되는지 모르겠다'): 휴대폰에서 메뉴를 길게 누르면 숫자 설명(마우스는 title) — 길게 누른 뒤에는 이동하지 않음 */
function pressHint(text?: string) {
  if (!text) return {};
  let t: ReturnType<typeof setTimeout> | undefined; let fired = false;
  return {
    onTouchStart: () => { fired = false; clearTimeout(t); t = setTimeout(() => { fired = true; toast.info(text); }, 550); },
    onTouchMove: () => clearTimeout(t),
    onTouchEnd: (e: RTouchEvent) => { clearTimeout(t); if (fired) e.preventDefault(); },
    onContextMenu: (e: RMouseEvent) => { if (fired || 'ontouchstart' in window) e.preventDefault(); },
    onClick: (e: RMouseEvent) => { if (fired) { e.preventDefault(); fired = false; } },
  };
}

function TabLink({ n, on, badge, quiet, why }: { n: NavItem; on: boolean; badge?: number; quiet?: boolean; why?: string }) {
  return (
    <Link href={n.href} title={why} data-nav-why={why} {...pressHint(why)} className={cx('relative flex min-h-[52px] flex-col items-center justify-center gap-0.5 py-1.5 text-xs active:bg-slate-100', on ? 'font-bold text-brand-700' : 'font-medium text-ink-2')}>
      <NavPending className="inset-x-4 top-0" />
      <n.icon className="size-6" strokeWidth={on ? 2.4 : 1.8} aria-hidden />{n.label}
      {!!badge && <span aria-hidden={quiet || undefined} data-nav-badge={quiet ? 'area' : undefined} className="absolute left-1/2 top-1 ml-2 min-w-4 rounded-full bg-red-500 px-1 text-center text-[11px] font-semibold leading-4 text-white">{badge > 99 ? '99+' : badge}</span>}
    </Link>
  );
}

/** V41 공간 아이콘(업무 체크 달력 · 영업 상승 · 마케팅 확성기) */
function SpaceIcon({ s }: { s: SpaceKey }) {
  const I = s === 'sales' ? TrendingUp : s === 'marketing' ? Megaphone : CalendarCheck;
  return <I className="size-[18px]" aria-hidden />;
}

/** 246차 #774(대표 '영업 16 · 마케팅 4 가 알림 수와 다름'): 공간 배지는 알림(빨간 동그라미)과 다른 모양 — 공간 색 네모, 무엇을 센 숫자인지 이름표 */
function SpaceBadge({ sp, n, label, className }: { sp: SpaceKey; n: number; label?: string; className?: string }) {
  return <span className={cx('rounded-[5px] text-center font-bold text-white', className)} style={{ background: SPACE_META[sp].color }} title={`${label ?? '확인할 것'} ${n}건`} aria-label={`${label ?? '확인할 것'} ${n}건`} data-testid={`space-badge-${sp}`}>{n}</span>;
}
