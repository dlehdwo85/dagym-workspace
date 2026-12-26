'use client';
import { useRouter } from 'next/navigation';
import { showTask } from './TaskPanelHost';
import { startTransition, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { api, broadcastRefresh, useApi } from './client';
import { Button, Field, Modal, cx, fmtMinutes, inputCls, toast, todayStr } from './ui';
import { UserSelect } from './pickers';
import { OthersBtn, TeamPeopleCtx, useTeamScope, type TeamScope } from './teamScope';
import { BellChip, RepeatChip, defaultDueTime, ReviewChip, noteAway, quickDueChoices, voiceInput } from './TaskQuick';
import { LibraryPickModal } from './Attachments';
import { VoiceButton } from './voice';
import { parseTaskText } from '@/lib/nlparse';
import { PRIORITY_LABEL } from '@/lib/types';
import { CalendarCheck, Folder, Loader2, MapPin, Mic, Paperclip, PenLine, Users } from 'lucide-react';
import { AiMark } from '@/components/ui';
import { AI_ACCEPT, uploadToLibrary } from './libraryUpload';
import { DropZone } from './upload';
import { TimePick } from './DateTimePickers';
import { useSession, useTaskPeople, useTerms } from './session';
import { MEETING_WORDS } from './MeetingDialog';
import { LagInput } from './DebouncedInput';

export interface QuickDefaults { dueTime?: string; projectId?: string; orgUnitId?: string; dueDate?: string; parentId?: string; assigneeId?: string; sectionId?: string; title?: string; description?: string;
  /** #219: 업무 화면에서 고른 팀 — 만들기 창 팀 칸에 미리 채움 */
  teamId?: string }

type TeamRow = { id: string; name: string; mine: boolean; kind?: string; /** #193 '부서는 묶음만' 묶음 부서 — 업무 팀으로 못 고름 */ group?: boolean; members: { id: string; primary?: boolean; lead?: boolean }[] };
/** #219(대표 12/05): 만들기 창 팀 자동값 — 화면에서 고른 팀 → 남에게 주면 그 사람의 주 소속 → 내 팀(#218: 묶음 단계 뒤·주 소속·장 먼저).
 *  사람이 직접 고르지 않은 값이라 서버에 '권하는 팀'(teamHint)으로 보내고, 서버가 넣을 수 있는지 다시 본다(못 넣으면 조용히 기본 규칙) */
export function autoTeam(teams: TeamRow[], me: string, hint?: string | null, assignee?: string | null): string | null {
  if (hint && teams.some((t) => t.id === hint)) return hint;
  const group = (t: TeamRow) => (t.kind === 'dept' || t.kind === 'division' ? 1 : 0);
  const of = (who: string) => teams.filter((t) => t.members.some((m) => m.id === who)).map((t) => ({ t, m: t.members.find((x) => x.id === who)! }));
  if (assignee && assignee !== me) {
    const theirs = of(assignee).sort((a, b) => Number(!!b.m.primary) - Number(!!a.m.primary) || group(a.t) - group(b.t) || Number(!!b.m.lead) - Number(!!a.m.lead) || a.t.name.localeCompare(b.t.name));
    if (theirs[0]) return theirs[0].t.id;
  }
  const mine = of(me).sort((a, b) => group(a.t) - group(b.t) || Number(!!b.m.primary) - Number(!!a.m.primary) || Number(!!b.m.lead) - Number(!!a.m.lead) || a.t.name.localeCompare(b.t.name));
  return mine[0]?.t.id ?? teams.find((t) => t.mine)?.id ?? null;
}

/**
 * 업무 만들기 (HQ_SIMPLIFY): 제목 · 담당자 · 마감일 · 프로젝트 4칸.
 * 관리자 최종 확인은 기본 꺼짐, 소속·브랜드는 프로젝트/내 소속(본사)으로 자동. 자세한 항목은 만든 뒤 상세 패널에서.
 */
const DRAFT = 'wos_draft_quick';
export function QuickAddTask({ open, onClose, defaults, onCreated, switchTo }: { open: boolean; onClose: () => void; defaults?: QuickDefaults; onCreated?: (id: string) => void; switchTo?: { label: string; onClick: () => void } }) {
  const { user, dir, tenant } = useSession();
  const T = useTerms(); // 409차: 입력칸 예시는 회사별(다짐은 지금 예시 그대로)
  const router = useRouter();
  const projects = useApi<{ projects: any[] }>(open ? '/api/projects' : null);
  const teams = useApi<{ teams: TeamRow[] }>(open ? '/api/teams' : null); // V14 8번
  const lastSrv = useApi<{ last: any }>(open ? '/api/me/quick-last' : null); // 검수 20: 사용자 단위 기억
  const templates = useApi<{ templates: any[] }>(open && !defaults?.parentId ? '/api/templates' : null);
  // V8 3번: 위쪽 "템플릿에서 만들기" — 고르면 제목·마감(오프셋)·기본 담당·요청가 채워지고 체크리스트·하위 업무까지 만들어진다
  const pickTpl = (id: string) => {
    setTpl(id);
    const t = templates.data?.templates.find((x) => x.id === id);
    if (t) setF((x: any) => ({ ...x, title: x.title || t.payload.title || '', dueDate: t.payload.dueInDays !== undefined ? addDaysStr(todayStr(), t.payload.dueInDays) : x.dueDate, ...(t.payload.dueInDays !== undefined ? { autoDue: '' } : {}),
      assigneeId: t.payload.assigneeId ?? x.assigneeId, requestedById: t.payload.requestedById ?? x.requestedById }));
  };
  const [f, setF] = useState<any>({});
  const [busy, setBusy] = useState(false);
  const [tpl, setTpl] = useState('');
  // 모바일 바텀시트에서 연달아 등록: "계속 추가"면 저장 후 창을 닫지 않고 제목만 비운다
  const [keep, setKeep] = useState(false);
  useEffect(() => { try { setKeep(localStorage.getItem('wos_quick_keep') === '1'); } catch {} }, []);
  // R-16: 소속 팀 기본값 = 작성자의 팀(담당자는 그대로 — "소속 팀만"). 사람이 팀 칸·팀 방식을 건드리기 전까지만
  // #219: 업무 화면에서 고른 팀 먼저, 남에게 주면 그 사람의 주 소속 — 담당자를 바꾸면 따라 바뀜
  useEffect(() => {
    if (!open || !teams.data || f.teamTouched || defaults?.parentId) return;
    const auto = autoTeam(teams.data.teams.filter((t) => !t.group), user.id, defaults?.teamId, f.assigneeId); // #193 묶음 부서는 빼고
    if (auto && (f.teamId !== auto || f.teamMode !== 'tag')) setF((x: any) => (x.teamTouched ? x : { ...x, teamId: auto, teamMode: 'tag' }));
  }, [open, teams.data, f.teamTouched, f.teamId, f.teamMode, f.assigneeId, defaults?.parentId, defaults?.teamId, user.id]);
  const titleRef = useRef<HTMLInputElement>(null);
  // V37 3: 시트를 닫으면(바깥·✕·뒤로) 제목이 있을 때 자동 저장 — [취소]만 버린다. 자동 저장은 상세로 이동하지 않는다
  const formRef = useRef<HTMLFormElement>(null);
  const closing = useRef(false);
  const dismiss = () => { if (busy) return; if (f.title?.trim()) { closing.current = true; formRef.current?.requestSubmit(); } else onClose(); };
  const { features } = useSession();
  // V12 8번 "📎 자료로 채우기": 자료를 올리면 AI 가 제목·설명·체크리스트·마감을 채우고, 저장하면 그 자료가 업무에 첨부된다
  const fillRef = useRef<HTMLInputElement>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [filling, setFilling] = useState('');
  async function fillFrom(files: FileList | null) {
    if (!files?.length) return;
    try {
      const ups: { id: string; name: string }[] = [];
      for (const fl of Array.from(files).slice(0, 5)) { setFilling(`${fl.name} 올리는 중…`); ups.push(await uploadToLibrary(fl, undefined, (pct) => setFilling(`${fl.name} 올리는 중… ${pct}%`))); }
      setFilling('AI 가 자료를 읽는 중…');
      const r = await api('/api/ai/fill', { body: { fileIds: ups.map((u) => u.id), hint: f.title || undefined } });
      setF((x: any) => ({ ...x, title: r.title || x.title, description: r.description, checklist: r.checklist, ...(r.dueDate ? { dueDate: r.dueDate, autoDue: '' } : {}), ...(r.dueTime ? { dueTime: r.dueTime } : {}),
        fileIds: [...(x.fileIds ?? []), ...ups.map((u) => u.id)], fileNames: [...(x.fileNames ?? []), ...ups.map((u) => u.name)] }));
      toast.ok('자료 내용으로 채웠습니다 — 확인하고 저장하세요');
    } catch (e: any) { toast.error(e.message); } finally { setFilling(''); if (fillRef.current) fillRef.current.value = ''; }
  }

  // 창이 "새로 열릴 때"만 초기화 — 부모가 다시 그려져 defaults 객체가 바뀌어도 입력 중인 내용을 지우지 않게
  const wasOpen = useRef(false);
  useEffect(() => {
    const opening = open && !wasOpen.current;
    wasOpen.current = open;
    if (opening) {
      // V8 9번 · 검수 20: 마지막에 쓴 담당·요청·우선순위·프로젝트·알림을 사용자 단위로 기억(서버). 서버 값이 오기 전엔 이 기기 값
      let last: any = lastSrv.data?.last ?? {};
      if (!lastSrv.data?.last) try { last = JSON.parse(localStorage.getItem('wos_quick_last') ?? '{}'); } catch {}
      let draft = ''; // #292: 연결 몰림으로 화면이 다시 그려져도 쓰던 제목이 남게(이 탭 안에서만)
      if (!defaults?.title && !defaults?.parentId) try { draft = sessionStorage.getItem(DRAFT) ?? ''; } catch {}
      setF({ title: defaults?.title ?? draft, ...(defaults?.description ? { description: defaults.description } : {}), multi: false, more: [], dueTime: defaults?.dueTime /* 대표 12/26: 비어 있으면(undefined) 기본값 = 마감일 기준 12시(defaultDueTime) */, assigneeId: defaults?.assigneeId ?? last.assigneeId ?? user.id, requestedById: last.requestedById ?? user.id,
        dueDate: defaults?.dueDate ?? todayStr() /* 대표 12/23: 마감 기본 = 오늘(필요 없으면 [지우기]) */, autoDue: defaults?.dueDate ? '' : todayStr(), projectId: defaults?.projectId ?? last.projectId ?? '', priority: last.priority ?? 'normal', rrule: null, remind: last.remind ?? null });
      setTpl(''); setNoAuto(false);
    }
  }, [open, defaults, user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open || defaults?.title || defaults?.parentId) return; try { if (f.title?.trim()) sessionStorage.setItem(DRAFT, f.title); else sessionStorage.removeItem(DRAFT); } catch {} }, [open, f.title]); // eslint-disable-line react-hooks/exhaustive-deps
  // 서버의 마지막 설정이 늦게 오면, 아직 손대지 않은 칸만 채운다
  const lastApplied = useRef(false);
  useEffect(() => { if (!open) { lastApplied.current = false; return; } const l = lastSrv.data?.last; if (!l || lastApplied.current) return; lastApplied.current = true;
    setF((x: any) => ({ ...x, ...(defaults?.assigneeId || !l.assigneeId ? {} : { assigneeId: l.assigneeId }), ...(l.requestedById ? { requestedById: l.requestedById } : {}),
      ...(defaults?.projectId || l.projectId === undefined ? {} : { projectId: l.projectId ?? '' }), ...(l.priority ? { priority: l.priority } : {}), ...(l.remind !== undefined ? { remind: l.remind } : {}) }));
  }, [open, lastSrv.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: string) => (v: any) => setF((x: any) => ({ ...x, [k]: v, ...(k === 'dueDate' ? { autoDue: '' } : {}) })); // 날짜를 고르거나 지우면 그 값 그대로(저장 때 오늘로 바꾸지 않음)
  // 배정 경고: 담당자의 마감일 회의·남은 가용 시간
  const avail = useApi<{ days: any[] }>(open && f.assigneeId && f.dueDate ? `/api/availability?userId=${f.assigneeId}&date=${f.dueDate}` : null, [f.assigneeId, f.dueDate]);
  const day = avail.data?.days?.[0];
  const taskPeople = useTaskPeople(); // 대표 12/04: 담당자 고르기에는 본사 사람도(업무 요청)
  const who = taskPeople.find((x) => x.id === f.assigneeId)?.name;
  // #220(대표 12/05 '본사에서 업무 추가하려는데 다른 팀원들도 전부 다 보임'): 업무 화면에서 고른 팀(또는 이 창에서 직접 고른 팀)의 사람만 먼저 —
  //   담당·함께 맡을 사람 모두 [다른 팀 사람 보기]로 전원(본사 → 다른 팀장에게 내리는 길은 그대로). 팀을 안 고른 화면은 예전처럼 전원
  const tctx = useContext(TeamPeopleCtx);
  const scopeId: string | null = f.teamTouched ? (f.teamId || null) : (defaults?.teamId ?? null);
  const scope = useMemo<TeamScope | null>(() => {
    if (!scopeId) return null;
    if (tctx?.teamId === scopeId) return tctx; // 업무 화면의 '아래 팀 포함'까지 같게
    const t = teams.data?.teams.find((x) => x.id === scopeId);
    return t ? { teamId: t.id, name: t.name, ids: new Set(t.members.map((m) => m.id)) } : null;
  }, [scopeId, tctx, teams.data]);
  const multiTs = useTeamScope(taskPeople, [f.assigneeId, ...(f.more ?? [])], undefined, scope);
  // #293 2차: 제목이 바뀔 때만 인식(다른 칸을 고를 때마다 다시 돌리지 않음) — 제목 칸은 LagInput 이라 이 계산은 글자 입력을 막지 않음
  const projList = projects.data?.projects;
  // #294 C2(데스크톱 12/12 한글 제목 첫 인식 때 1.9초 멈춤): 인식은 뒤로 미룬 제목으로(치는 글자를 먼저 그림) — 창을 열 때 한 번 미리 돌려 둠
  const titleLate = useDeferredValue(f.title ?? '');
  const parsed = useMemo(() => (titleLate.trim().length > 3 ? parseTaskText(titleLate, dir.users, todayStr(), projList ?? []) : null), [titleLate, dir.users, projList]);
  useEffect(() => { if (open && dir.users.length) parseTaskText('내일 오후 3시 미리 보기', dir.users, todayStr(), projList ?? []); }, [open, dir.users, projList]);
  // 검수 20: 인식 결과는 "적용" 없이 바로 칩에 반영, 저장할 때 제목에서 그 말을 뺀다 (✕ 로 끌 수 있음)
  const [noAuto, setNoAuto] = useState(false);
  const autoKey = !noAuto && parsed && parsed.matched.length ? JSON.stringify([parsed.dueDate, parsed.dueTime, parsed.assigneeId, parsed.priority, parsed.projectId, parsed.rrule]) : '';
  useEffect(() => {
    if (!autoKey || !parsed) return;
    startTransition(() => setF((x: any) => ({ ...x, ...(parsed.dueDate ? { dueDate: parsed.dueDate, autoDue: '' } : {}), ...(parsed.dueTime ? { dueTime: parsed.dueTime } : {}), ...(parsed.assigneeId ? { assigneeId: parsed.assigneeId } : {}),
      ...(parsed.priority ? { priority: parsed.priority } : {}), ...(parsed.projectId ? { projectId: parsed.projectId } : {}), ...(parsed.rrule ? { rrule: parsed.rrule } : {}) })));
  }, [autoKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const finalTitle = () => { // #294 C2: 저장할 때는 지금 제목으로 다시 인식(미뤄 둔 인식이 덜 따라왔어도 마지막 글자까지)
    const p = titleLate === f.title ? parsed : ((f.title ?? '').trim().length > 3 ? parseTaskText(f.title, dir.users, todayStr(), projList ?? []) : null);
    return !noAuto && p && p.matched.length && p.title.trim() ? p.title.trim() : f.title.trim(); };
  const applyParsed = (p: NonNullable<typeof parsed>) => setF((x: any) => ({ ...x, title: p.title, ...(p.dueDate ? { dueDate: p.dueDate, autoDue: '' } : {}), ...(p.dueTime ? { dueTime: p.dueTime } : {}),
    ...(p.assigneeId ? { assigneeId: p.assigneeId } : {}), ...(p.priority ? { priority: p.priority } : {}), ...(p.projectId ? { projectId: p.projectId } : {}), ...(p.rrule ? { rrule: p.rrule } : {}) }));
  const [listening, setListening] = useState(false);
  const voice = () => voiceInput(setListening, (text) => {
    const p = parseTaskText(text, dir.users, todayStr(), projects.data?.projects ?? []); applyParsed(p); toast.info(`들은 내용: "${text}"`);
    if (features.ai && text.replace(/\s/g, '').length >= 12) { setAiText(text); aiFill(text); } // 길게 말하면 AI 비서가 업무명·담당·마감 정리
  });
  // 대표(10/16): 업무 등록 창에 AI 비서 — 말하거나 편하게 적으면 업무명·담당·마감·설명·체크리스트를 채운다(확인 후 저장)
  const [aiText, setAiText] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  // V37 8: 제목에 미팅·방문·현장 등이 있으면 "미팅 일정도 만들까요?" — 장소·시각을 넣으면 업무와 연결된 일정까지
  const [meet, setMeet] = useState({ location: '', start: '10:00' });
  async function aiFill(text = aiText) {
    if (!text.trim()) { toast.error('AI 비서에게 할 말을 적거나 마이크로 말해 주세요'); return; }
    setAiBusy(true);
    try {
      const r = await api<{ ok: boolean; title?: string; assigneeId?: string | null; dueDate?: string | null; dueTime?: string | null; description?: string; checklist?: string[]; priority?: string | null }>('/api/voice/structure', { body: { text } });
      if (!r.ok) { const p = parseTaskText(text, dir.users, todayStr(), projects.data?.projects ?? []); applyParsed(p); toast.info('AI 를 쓸 수 없어 기본 인식으로 채웠습니다'); return; }
      setNoAuto(true);
      setF((x: any) => ({ ...x, title: r.title || x.title, ...(r.assigneeId ? { assigneeId: r.assigneeId } : {}), ...(r.dueDate ? { dueDate: r.dueDate, autoDue: '' } : {}), ...(r.dueTime ? { dueTime: r.dueTime } : {}),
        ...(r.description ? { description: r.description } : {}), ...(r.checklist?.length ? { checklist: r.checklist } : {}), ...(r.priority ? { priority: r.priority } : {}) }));
      toast.ok('AI 비서가 채웠습니다 — 확인하고 저장하세요');
    } catch (e: any) { toast.error(e.message); } finally { setAiBusy(false); }
  }
  const count = f.multi ? new Set([f.assigneeId, ...(f.more ?? [])].filter(Boolean)).size : 1;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const auto = closing.current; closing.current = false;
    if (!f.title?.trim()) return toast.error('제목을 입력하세요');
    setBusy(true);
    // 대표 10/23 #475: 여러 명을 고르면 기본 = 한 업무를 함께 담당(공동 담당), '각자 1건씩'을 고르면 사람마다 따로
    const multiEach = count > 1 && f.multiMode === 'each' && f.teamMode !== 'each';
    const together = count > 1 && f.multiMode !== 'each';
    // 기본으로 넣은 오늘 날짜를 손대지 않았으면 저장 시점의 오늘로(창을 자정 넘겨 열어 둔 경우) — 손으로 고르거나 지운 값은 그대로
    const fd = f.autoDue && f.dueDate === f.autoDue ? todayStr() : f.dueDate;
    const fdFinal = fd || (f.rrule ? todayStr() : null); // 반복 업무는 마감 없으면 오늘 — 기본 시각도 이 날짜 기준
    try {
      let r: { id: string };
      if (tpl) {
        const unit = defaults?.orgUnitId ?? dir.users.find((u) => u.id === user.id)?.org_unit_ids?.[0] ?? dir.orgUnits[0]?.id;
        r = await api(`/api/templates/${tpl}/apply`, { body: { title: finalTitle(), orgUnitId: unit, projectId: f.projectId || null, assigneeId: f.assigneeId, requestedById: user.id, dueDate: fd || undefined } });
      } else {
        r = await api('/api/tasks', {
          queueOffline: `업무 등록: ${finalTitle()}`,
          body: {
            // 대표 확정(10/19): 영업·마케팅 화면에서 만든 업무는 그 공간 표시(같은 업무 표, 복사 없음)
            ...(typeof window !== 'undefined' && /^\/s\/(sales|marketing)/.test(window.location.pathname) ? { space: window.location.pathname.split('/')[2] } : {}),
            title: finalTitle(), assigneeId: f.assigneeId || null, requestedById: user.id, dueDate: fdFinal, dueTime: fdFinal ? (f.dueTime === undefined ? defaultDueTime(fdFinal) : f.dueTime || null) : null, projectId: f.projectId || null,
            priority: f.priority ?? 'normal', recurrenceRule: f.rrule ?? null, reminderMinutes: f.remind ?? null,
            ...(f.description ? { description: f.description } : {}), ...(f.checklist?.length ? { checklist: f.checklist } : {}),
            // 대표 10/22(본부장 사례): 팀 소속 직원은 열릴 때 '내 팀' 태그가 자동으로 붙어(teamId) 여러 명을 골라도 assigneeIds 가 빠지고 주 담당 1건만 생겼다
            //   → 여러 명이면 팀은 태그로만 두고 고른 사람 모두에게 각각(팀원 전체 '각각'은 팀 쪽이 정함)
            ...(multiEach ? { assigneeIds: [f.assigneeId, ...(f.more ?? [])].filter(Boolean) } : {}),
            // R-15 6번: "한 업무로 함께" — 첫 사람이 주 담당, 나머지는 협업자
            ...(together ? { coAssigneeIds: (f.more ?? []).filter((x: string) => x !== f.assigneeId) } : {}),
            // #475: '함께 담당'도 고른 사람이 담당 — 팀은 태그로만
            // #219: 자동으로 채운 팀(사람이 안 건드림)은 '권하는 팀' — 서버가 넣을 수 있으면 그 팀, 아니면 기본 규칙(403 없음)
            ...(f.teamId && !f.teamTouched && (f.teamMode ?? 'tag') === 'tag' ? { teamHint: f.teamId }
              : f.teamId ? { teamId: f.teamId, teamMode: multiEach || together ? 'tag' : f.teamMode ?? 'lead', ...(multiEach || together || f.teamMode === 'each' || f.teamMode === 'tag' ? {} : { assigneeId: null }) } : {}),
            parentId: defaults?.parentId, orgUnitId: defaults?.orgUnitId,
            sectionId: f.projectId && f.projectId === defaults?.projectId ? defaults?.sectionId ?? null : null,
            approvalRequired: false,
            // 대표 12/04 결정 2): 요청자가 켠 업무만 · 12/22: 칩을 안 건드렸으면 보내지 않음 → 서버가 지금 회사 설정(기본 켬)으로 정함
            ...(f.reviewRequired === undefined ? {} : { reviewRequired: !!f.reviewRequired && [f.assigneeId, ...(f.more ?? [])].some((x: string) => !!x && x !== user.id) }),
          },
        });
      }
      if (meet.location.trim() && MEETING_WORDS.test(f.title ?? '')) {
        const d = fd || todayStr(); const [h, m] = meet.start.split(':').map(Number);
        const end = `${String(Math.min(23, h + 1)).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
        await api(`/api/tasks/${r.id}/meeting`, { body: { location: meet.location.trim(), start: `${d}T${meet.start}:00+09:00`, end: `${d}T${end}:00+09:00`, title: finalTitle() } })
          .then(() => setMeet({ location: '', start: '10:00' })).catch((er: any) => toast.error(`업무는 만들었지만 미팅 일정은 못 만들었습니다: ${er.message}`));
      }
      // 자료로 채웠으면 그 자료를 만든 업무(여러 명이면 각각)에 첨부
      for (const tid of ((r as any).ids ?? [r.id]) as string[]) for (const fid of f.fileIds ?? []) await api(`/api/library/${fid}/attach`, { body: { taskId: tid } }).catch(() => {});
      const lastV = { assigneeId: f.assigneeId || null, requestedById: f.requestedById || null, priority: f.priority ?? 'normal', projectId: f.projectId || null, remind: f.remind ?? null };
      try { localStorage.setItem('wos_quick_last', JSON.stringify(lastV)); } catch {}
      api('/api/me/quick-last', { method: 'PUT', body: lastV }).catch(() => {});
      try { sessionStorage.removeItem(DRAFT); } catch {}
      toast.ok(f.teamId && !multiEach && !together && f.teamMode !== 'tag' ? (f.teamMode === 'each' ? `팀원 ${((r as any).ids ?? [r.id]).length}명에게 각각 만들었습니다` : '팀에 배정했습니다. 팀장에게 알렸습니다') : together ? `${count}명이 함께 담당하는 업무를 만들었습니다. 모두에게 알렸습니다` : count > 1 ? `${((r as any).ids ?? [r.id]).length}명에게 각각 만들었습니다. 각자에게 알렸습니다` : f.assigneeId && f.assigneeId !== user.id ? '업무를 등록했습니다. 담당자에게 알렸습니다' : '업무를 등록했습니다. 본인 업무는 마감 때 알려 드립니다');
      broadcastRefresh(); noteAway(r);
      if (keep && !auto && !defaults?.parentId) { setF((x: any) => ({ ...x, title: '' })); setNoAuto(false); setTpl(''); titleRef.current?.focus(); return; }
      onClose();
      // 자세한 항목은 만든 뒤 상세에서 — 목록 안(onCreated)이 아니면 상세로 이동
      if (onCreated) onCreated(r.id); else if (!auto) showTask(r.id, (h) => router.push(h)); // #1165: 만든 뒤에도 오른쪽 패널(이어서 자세히 적기 — 지금 화면은 뒤에 그대로)
    } catch (err: any) {
      if (err.code === 'queued') { try { sessionStorage.removeItem(DRAFT); } catch {} toast.info(err.message); onClose(); } else toast.error(err.message);
    } finally { setBusy(false); }
  }

  return (
    <Modal open={open} onClose={dismiss} title={defaults?.parentId ? '하위 업무 추가' : '업무 등록'}>
      {/* V14 35번: 캘린더 빠른 등록 — 업무(기본) ↔ 일정 전환 */}
      {switchTo && (
        <div className="mb-3 inline-flex rounded-full bg-slate-100 p-0.5 text-sm" data-testid="quick-kind">
          <span className="rounded-full bg-white px-3 py-1 font-semibold shadow-sm">업무</span>
          <button type="button" className="rounded-full px-3 py-1 text-ink-2 hover:text-ink" onClick={switchTo.onClick} data-testid="quick-switch-event">{switchTo.label}</button>
        </div>
      )}
      {!defaults?.parentId && (
        <button type="button" onClick={() => { onClose(); setTimeout(() => window.dispatchEvent(new Event('wos-voice-add')), 0); }} className="mb-3 flex w-full items-center justify-center gap-2 rounded-input border border-brand-600/30 bg-brand-50 py-3 text-base font-semibold text-brand-700" data-testid="quick-voice-add">
          <Mic className="size-5" />음성 등록
        </button>
      )}
      {!defaults?.parentId && features.ai && (
        <>
          <DropZone onFiles={(fl) => fillFrom(fl)} disabled={!!filling} label="여기에 놓으면 자료로 채웁니다">
          <button type="button" onClick={() => fillRef.current?.click()} disabled={!!filling} className="mb-3 flex w-full items-center justify-center gap-2 rounded-input border border-amber-300 bg-amber-50 py-2.5 text-sm font-semibold text-amber-800 disabled:opacity-60" data-testid="quick-fill">
            {filling ? <><Loader2 className="size-4 animate-spin" />{filling}</> : <><Paperclip className="size-4" />자료로 채우기 (사진·PDF·엑셀)</>}
          </button>
          </DropZone>
          <input ref={fillRef} type="file" multiple accept={AI_ACCEPT} className="hidden" onChange={(e) => fillFrom(e.target.files)} data-testid="quick-fill-input" />
        </>
      )}
      {/* 대표 10/20 23:55: 새 업무에도 자료실 파일을 바로 연결(저장하면 첨부) */}
      {!defaults?.parentId && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <button type="button" onClick={() => setLibOpen(true)} className="inline-flex h-8 items-center gap-1 rounded-input border border-line bg-white px-2.5 text-sm text-ink-2 hover:bg-slate-50" data-testid="quick-from-library"><Folder className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />자료실에서 첨부</button>
          {(f.fileNames?.length ?? 0) > 0 && <span className="text-ink-2"><Paperclip className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />{f.fileNames.length}개 — 저장하면 업무에 첨부</span>}
          {libOpen && <LibraryPickModal onClose={() => setLibOpen(false)} onPick={(files) => { setF((x: any) => ({ ...x, fileIds: [...new Set([...(x.fileIds ?? []), ...files.map((p) => p.id)])], fileNames: [...(x.fileNames ?? []), ...files.filter((p) => !(x.fileIds ?? []).includes(p.id)).map((p) => p.title)] })); setLibOpen(false); }} />}
        </div>
      )}
      <form ref={formRef} onSubmit={submit} className="space-y-3" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (e.currentTarget as HTMLFormElement).requestSubmit(); } }}>
        {!defaults?.parentId && (templates.data?.templates.length ?? 0) > 0 && (
          <div className="chip-row -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="group" aria-label="템플릿에서 만들기" data-testid="tpl-chips">
            <span className="shrink-0 self-center text-xs text-ink-2">템플릿</span>
            {templates.data!.templates.map((t) => (
              <button key={t.id} type="button" aria-pressed={tpl === t.id} onClick={() => (tpl === t.id ? setTpl('') : pickTpl(t.id))}
                className={cx('shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium', tpl === t.id ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink-2')}>{t.personal ? '★ ' : ''}{t.name}</button>
            ))}
          </div>
        )}
        {features.ai && !defaults?.parentId && (
          <div className="space-y-1.5 rounded-input border border-accent-200 bg-accent-50/50 p-2.5" data-testid="quick-ai">
            <p className="flex items-center gap-1 text-xs font-semibold text-ink-2"><AiMark />AI 비서 — 말하거나 편하게 적으면 아래 칸을 채워요</p>
            <textarea className={cx(inputCls, 'min-h-[56px] text-sm')} value={aiText} onChange={(e) => setAiText(e.target.value)} aria-label="AI 비서에게 업무 설명"
              placeholder={T.example.quickTask} />
            <div className="flex items-center gap-2">
              <VoiceButton value={aiText} onChange={setAiText} label="AI 비서에게 말하기" />
              <Button type="button" size="sm" variant="accent" className="ml-auto" disabled={aiBusy || !aiText.trim()} onClick={() => aiFill()} data-testid="quick-ai-fill">
                {aiBusy ? <><Loader2 className="animate-spin" />정리하는 중…</> : <><PenLine />AI로 채우기</>}</Button>
            </div>
          </div>
        )}
        <Field label="제목">
          <span className="flex items-center gap-1.5">
            <LagInput ref={titleRef} autoFocus className={cx(inputCls, 'h-11 text-base')} value={f.title ?? ''} onValue={set('title')} placeholder="무엇을 해야 하나요?" maxLength={200} />
            <button type="button" onClick={voice} aria-label={listening ? '녹음 멈추기' : '음성으로 입력'} aria-pressed={listening} className={cx('flex size-11 shrink-0 items-center justify-center rounded-input border border-line', listening ? 'animate-pulse bg-red-500 text-white' : 'text-ink-2 hover:bg-slate-50')} data-testid="quick-voice"><Mic className="size-5" /></button>
          </span>
        </Field>
        {!tpl && MEETING_WORDS.test(f.title ?? '') && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-input bg-rose-50 px-2.5 py-2 text-xs text-rose-900" data-testid="quick-meeting">
            <span className="font-medium"><MapPin className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />미팅 일정도 만들까요?</span>
            <input className={cx(inputCls, 'h-8 min-w-0 flex-1 py-1 text-xs')} value={meet.location} onChange={(e) => setMeet({ ...meet, location: e.target.value })} placeholder="장소(비우면 업무만)" maxLength={300} aria-label="미팅 장소" data-testid="quick-meeting-location" />
            <input type="time" step={900} className={cx(inputCls, 'h-8 w-28 py-1 text-xs')} value={meet.start} onChange={(e) => setMeet({ ...meet, start: e.target.value || '10:00' })} aria-label="미팅 시작 시각" data-testid="quick-meeting-start" />
            <span className="text-[12px] text-rose-800/80">{f.dueDate ? '마감일' : '오늘'} · 1시간</span>
          </div>
        )}
        {/* V8 9번: "내일 3시 @홍길동 !높음 #입찰 매주" 처럼 쓰면 알아봄 → 적용 */}
        {parsed && parsed.matched.length > 0 && (
          <div className={cx('-mt-1 inline-flex flex-wrap items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium', noAuto ? 'bg-slate-100 text-ink-3' : 'bg-accent-50 text-accent-700')} data-testid="quick-nl-apply">
            <CalendarCheck className="size-3.5" />{noAuto ? '자동 인식 꺼짐' : '자동 인식'}: {[parsed.dueDate && `${Number(parsed.dueDate.slice(5, 7))}/${Number(parsed.dueDate.slice(8))}`, parsed.dueTime, parsed.assigneeName, parsed.priority && PRIORITY_LABEL[parsed.priority], parsed.projectName && `#${parsed.projectName}`, parsed.rrule && '반복'].filter(Boolean).join(' · ')}
            {!noAuto && <span className="font-normal text-ink-2">→ 제목 “{parsed.title}”</span>}
            <button type="button" className="ml-1 underline" onClick={() => setNoAuto(!noAuto)}>{noAuto ? '다시 켜기' : '끄기'}</button>
          </div>
        )}
        {(f.description || f.checklist?.length || f.fileNames?.length) && (
          <div className="space-y-2 rounded-input border border-amber-200 bg-amber-50/50 p-2.5" data-testid="quick-filled">
            {f.fileNames?.length > 0 && <p className="text-xs text-ink-2"><Paperclip className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />{f.fileNames.join(', ')} — 저장하면 업무에 첨부</p>}
            <Field label="설명·메모"><textarea className={cx(inputCls, 'min-h-[80px] text-sm')} value={f.description ?? ''} onChange={(e) => set('description')(e.target.value)} /></Field>
            {f.checklist?.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-medium text-ink-2">체크리스트 {f.checklist.length}개</p>
                <ul className="space-y-1">{f.checklist.map((c: string, k: number) => (
                  <li key={k} className="flex items-center gap-1.5"><input className={cx(inputCls, 'h-8 py-1 text-sm')} value={c} onChange={(e) => set('checklist')(f.checklist.map((y: string, j: number) => (j === k ? e.target.value : y)))} aria-label={`체크리스트 ${k + 1}`} />
                    <button type="button" className="px-1 text-ink-3" onClick={() => set('checklist')(f.checklist.filter((_: string, j: number) => j !== k))} aria-label={`체크리스트 ${k + 1} 빼기`}>×</button></li>))}</ul>
              </div>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 rounded-input bg-slate-50 px-2 py-1.5" data-testid="quick-chips">
          <select className="min-h-8 rounded-md border border-line bg-white px-2 text-xs" value={f.priority ?? 'normal'} onChange={(e) => set('priority')(e.target.value)} aria-label="우선순위">
            {Object.entries(PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {/* 검수 20: 마감·담당·요청도 같은 칩 줄에 */}
          <label className="inline-flex items-center gap-1 text-[12px] text-ink-3">마감<input type="date" className="min-h-8 rounded-md border border-line bg-white px-1.5 text-xs text-ink" value={f.dueDate ?? ''} onChange={(e) => set('dueDate')(e.target.value)} aria-label="마감일" /></label>
          {f.dueDate && <TimePick className="min-h-8 rounded-md border border-line bg-white px-1.5 text-xs" value={f.dueTime === undefined ? defaultDueTime(f.dueDate) : f.dueTime} onChange={(v) => set('dueTime')(v ?? '')} ariaLabel="마감 시각" />}
          <label className="inline-flex items-center gap-1 text-[12px] text-ink-3">담당<UserSelect className="min-h-8 max-w-[8.5rem] rounded-md border border-line bg-white px-1.5 text-xs text-ink" ariaLabel="담당자" value={f.assigneeId} onChange={set('assigneeId')} ask scope={scope} /></label>
          {/* 대표(10/16): 요청자 = 로그인한 사람 고정(고르는 칸 없음) */}
          <RepeatChip value={f.rrule ?? null} anchorDate={f.dueDate || null} onChange={set('rrule')} />
          <BellChip value={f.remind ?? null} onChange={set('remind')} />
          {((f.assigneeId && f.assigneeId !== user.id) || (f.more ?? []).some((x: string) => x !== user.id)) && <ReviewChip value={!!(f.reviewRequired ?? tenant?.taskReview)} onChange={set('reviewRequired')} />}
        </div>
        {/* V6 13번: 다른 사람도 같은 업무를 각자 1건씩 (담당자별 묶음) → #475 여러 명 = 기본 함께 담당(공동 업무)
            327차(로컬 11/02 7 — 대표 '공동 업무를 만드는 길이 안 보인다'): 작은 글자 링크 대신 담당 칸 바로 아래 눈에 띄는 단추 + 2명 이상 고르면 '공동 업무 · n명이 함께 담당' 표시 */}
        {!defaults?.parentId && !tpl && (
          <div data-testid="multi-assignee" className={cx('rounded-input border border-dashed p-2', count > 1 ? 'border-violet-400 bg-violet-50/60' : 'border-violet-200 bg-violet-50/30')}>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => set('multi')(!f.multi)} aria-expanded={!!f.multi} data-testid="quick-collab-btn"
                className={cx('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold', f.multi ? 'border-violet-600 bg-violet-600 text-white' : 'border-violet-300 bg-white text-violet-800 hover:bg-violet-50')}>
                <Users className="size-3.5" aria-hidden />{f.multi ? '− 담당자 여러 명 닫기' : '공동 업무로 — 담당자 여러 명'}
              </button>
              {count > 1
                ? <span className="text-xs font-semibold text-violet-800" data-testid="quick-collab-badge">{f.multiMode === 'each' ? `${count}명에게 각자 1건씩` : `공동 업무 · ${count}명이 함께 담당`}</span>
                : <span className="text-xs text-ink-3">담당자를 2명 이상 고르면 한 업무를 함께 맡는 공동 업무가 됩니다</span>}
            </div>
            {f.multi && (
              <div className="mt-1.5 flex flex-wrap gap-1.5 rounded-input bg-white p-2">
                <div className="flex w-full flex-wrap gap-3 pb-1 text-xs" role="radiogroup" aria-label="여러 명 방식">
                  <label className="flex items-center gap-1"><input type="radio" name="multiMode" checked={f.multiMode !== 'each'} onChange={() => set('multiMode')('together')} data-testid="multi-together" />함께 담당(업무 1개 · 각자 완료, 모두 끝나면 완료)</label>
                  <label className="flex items-center gap-1"><input type="radio" name="multiMode" checked={f.multiMode === 'each'} onChange={() => set('multiMode')('each')} data-testid="multi-each" />각자 1건씩(사람마다 따로)</label>
                </div>
                {multiTs.list.map((x) => {
                  const on = (f.more ?? []).includes(x.id) || x.id === f.assigneeId;
                  return <button key={x.id} type="button" aria-pressed={on} disabled={x.id === f.assigneeId}
                    onClick={() => set('more')(on ? (f.more ?? []).filter((y: string) => y !== x.id) : [...(f.more ?? []), x.id])}
                    className={cx('rounded-full border px-2.5 py-1 text-xs font-medium', on ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink-2')}>{x.name}{x.ask ? ' (본사)' : ''}</button>;
                })}
                <OthersBtn ts={multiTs} />
                <button type="button" className="rounded-full px-2 py-1 text-xs text-ink-2 underline" onClick={() => set('more')((multiTs.scope ? multiTs.list : dir.users).filter((x) => x.id !== f.assigneeId).map((x) => x.id))}>{multiTs.scope && !multiTs.wide ? `${multiTs.scope.name} 전체 선택` : '전체 선택'}</button>
              </div>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-1.5" aria-label="마감 빠른 선택">
          {quickDueChoices().map(([l, d]) => (
            <button key={l} type="button" onClick={() => set('dueDate')(d)}
              className={cx('rounded-full border px-2.5 py-1 text-xs font-medium', f.dueDate === d ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink-2 hover:border-slate-300')}>{l}</button>
          ))}
          {f.dueDate && <button type="button" onClick={() => set('dueDate')('')} className="rounded-full px-2 py-1 text-xs text-ink-3 hover:text-ink-2">지우기</button>}
        </div>
        {/* V14 27번: 상세와 같은 기준 — 프로젝트·팀은 "더 입력"에 접어 둠(기본 닫힘) */}
        {!defaults?.parentId && (
          <details className="rounded-input border border-line px-2.5 py-1.5 text-sm" data-testid="quick-more" open={!!f.projectId && !defaults?.projectId ? true : undefined}>
            <summary className="cursor-pointer text-xs font-medium text-ink-2">더 입력 (프로젝트·팀){f.projectId ? ` · ${projects.data?.projects.find((p) => p.id === f.projectId)?.name ?? ''}` : ''}</summary>
            <div className="mt-2 space-y-2">
        {(
          <Field label="프로젝트">
            <select className={inputCls} value={f.projectId ?? ''} onChange={(e) => set('projectId')(e.target.value)}>
              <option value="">없음</option>
              {projects.data?.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}
        {/* V14 8번: 팀에 배정 — 팀원 모두에게 각각 / 팀장이 담당자 지정 */}
        {!tpl && (teams.data?.teams.filter((t) => !t.group).length ?? 0) > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="team-assign">
            <select className="h-8 rounded-input border border-line bg-white px-2 text-xs" value={f.teamId ?? ''} onChange={(e) => setF((x: any) => ({ ...x, teamId: e.target.value || null, teamTouched: true }))} aria-label="팀">
              <option value="">팀 없음</option>{teams.data!.teams.filter((t) => !t.group).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            {f.teamId && <>
              <label className="flex items-center gap-1"><input type="radio" name="teamMode" checked={f.teamMode === 'tag'} onChange={() => setF((x: any) => ({ ...x, teamMode: 'tag', teamTouched: true }))} />소속 팀만(담당 그대로)</label>
              <label className="flex items-center gap-1"><input type="radio" name="teamMode" checked={(f.teamMode ?? 'lead') === 'lead'} onChange={() => setF((x: any) => ({ ...x, teamMode: 'lead', teamTouched: true }))} />팀에 배정(팀장이 담당 지정)</label>
              <label className="flex items-center gap-1"><input type="radio" name="teamMode" checked={f.teamMode === 'each'} onChange={() => setF((x: any) => ({ ...x, teamMode: 'each', teamTouched: true }))} />팀원 모두에게 각각</label>
            </>}
          </div>
        )}
            </div>
          </details>
        )}
        {day && f.assigneeId !== user.id && (
          <p className={day.freeMinutes < 60 || day.away || day.holiday ? 'rounded-input bg-amber-50 p-2 text-xs text-amber-900' : 'rounded-input bg-slate-50 p-2 text-xs text-ink-2'} data-testid="assign-availability">
            {who ?? '담당자'} · {f.dueDate} {day.holiday ? `공휴일(${day.holiday})` : day.away ? '휴가·출장' : !day.workday ? '쉬는 날' : `회의 ${fmtMinutes(day.meetingMinutes) || '없음'}, 남은 가용 ${fmtMinutes(day.freeMinutes) || '0분'}`}
          </p>
        )}
        {/* 하단 고정 저장·취소 (휴대폰 키보드 위에서도 보이게), Ctrl+Enter 저장 */}
        <div className="sticky bottom-0 -mx-5 -mb-5 flex items-center justify-between gap-2 border-t border-line bg-white px-5 py-3 pb-[calc(var(--sab)+12px)] sm:pb-3">
          {defaults?.parentId ? <span className="text-xs text-ink-3">설명·하위 업무·첨부는 만든 뒤 상세에서</span> : (
            <label className="inline-flex items-center gap-1.5 text-xs text-ink-2"><input type="checkbox" className="size-4 accent-brand-600" checked={keep}
              onChange={(e) => { setKeep(e.target.checked); try { localStorage.setItem('wos_quick_keep', e.target.checked ? '1' : '0'); } catch {} }} />계속 추가 (등록 후 창 유지)</label>
          )}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>취소</Button>
            <Button type="submit" disabled={busy} className="min-w-[88px]" title="Ctrl+Enter">{busy ? '저장 중…' : count > 1 ? (f.multiMode === 'each' ? `${count}명에게 각각 만들기` : `${count}명이 함께 담당 · 저장`) : '저장'}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function addDaysStr(d: string, n: number) {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
