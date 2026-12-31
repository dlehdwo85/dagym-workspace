'use client';
import { maybeAskReview } from './appReview';
import { ItemShareSelect } from './ShareMode';
import { dtf } from '@/lib/dtf';
import { RoleBadge } from '@/components/RoleBadge';
import Link from 'next/link';
import { CarriedBadge } from './carried';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useSheetBack } from './backClose';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useInApp } from '@/components/inApp';
import { showTask } from '@/components/TaskPanelHost';
import { api, broadcastRefresh, typingInBox, useApi } from '@/components/client';
import { useSession, useTaskPeople } from '@/components/session';
import { AlertTriangle, BadgeCheck, Globe2, Bell, Building2, CalendarCheck, CalendarClock, CalendarDays, CalendarPlus, CalendarRange, Camera, Check, ChevronDown, ChevronRight, CircleCheck, Clock, Copy, CornerDownRight, Flag, FolderKanban, Hash, Hourglass, LayoutTemplate, Link2, ListFilter, Lock, Lock as LockIcon, MapPin, Maximize2, Megaphone, Merge, MessageCircle, MessageSquareText, MoreHorizontal, Paperclip, Percent, Plus, Repeat, Rows3, Shapes, ShieldCheck, SmilePlus, Stamp, Tag, Timer, Trash2, Type, type LucideIcon, UserRound, Users, X } from 'lucide-react';
import { Avatar, Button, personLabel, PriorityTag, DueChip, ErrorBox, Field, IconButton, Modal, Skeleton, STATUS_TONE, StatusBadge, cx, fmtDateTime, fmtMinutes, fmtNum, fmtTimeRange, inputCls, toast, todayStr } from '@/components/ui';
import { BrandSelect, MultiUserSelect, RecurSelect, UnitSelect, UserSelect } from '@/components/pickers';
import { Attachments, FileKindIcon, attKindSummary, uploadTaskFiles } from '@/components/Attachments';
import { TaskMail } from '@/components/TaskMail';
import { TaskAssist, type AssistDraft } from '@/components/TaskAssist';
import { DropZone, UploadProgress } from '@/components/upload';
import { BellChip, DuePicker, ExtendDialog, extendRole, warnAway } from '@/components/TaskQuick';
import { TimePick } from '@/components/DateTimePickers';
import { TaskDeleteDialog } from '@/components/TaskDeleteDialog';
import { QuickAddTask } from '@/components/QuickAddTask';
import { PRIORITY_LABEL, STATUS_LABEL, STATUSES, type TaskStatus } from '@/lib/types';
import { encodeMentions } from '@/lib/mentions';
import { MENTION_ALL, MentionList, useMention } from '@/components/MentionSuggest';
import { VoiceButton } from '@/components/voice';
import { MeetingDialog } from '@/components/MeetingDialog';
import { requestTour } from '@/components/Tour';
import { Assignees, PartBox, coOf, confirmFinishAll, multiOf, partMsg, partsOf } from '@/components/CoAssignees';
import { followUpMsg, useLeadFollowUp } from '@/components/sales/LeadFollowUp';
import { useResearchAsk } from '@/components/sales/ResearchAsk';
import { BidInfoBox } from '@/components/sales/BidInfoBox';
import { WhenNear } from '@/components/WhenNear';

const ACTION_LABEL: Record<string, string> = {
  created: '업무 생성', updated: '수정', review_requested: '검토 요청', approved: '최종 완료 확인', review_rejected: '보완 요청', review_skipped: '검토 없이 완료', completed: '완료',
  reopened: '다시 열기', deleted: '삭제', auto_spawned: '완료로 다음 업무 자동 생성', auto_removed: '완료 되돌리기 — 자동 생성 업무 정리', comment_edited: '댓글 수정', comment_deleted: '댓글 삭제', checklist_added: '체크리스트 추가',
  checklist_done: '체크리스트 완료', reassigned: '재배정', part_done: '내 몫 완료(공동 담당)', part_reopened: '내 몫 완료 취소(공동 담당)', closed_by: '완료 처리(남은 담당자 몫 포함)', notice_canceled: '공고 취소(발주처) — 확인 뒤 완료 처리 필요', assignee_added: '담당 추가', assignee_removed: '담당 빼기', handoff_requested: '넘기기 요청', handoff_rejected: '넘기기 거절', due_extended: '마감 연장', due_extension_requested: '마감 연장 요청', due_extension_rejected: '마감 연장 반려', due_extension_cancelled: '마감 연장 요청 취소', checklist_undone: '체크리스트 해제', checklist_removed: '체크리스트 삭제', checklist_edited: '체크리스트 수정',
  file_attached: '파일 첨부', file_edited: '파일 수정', file_opened_doc: '파일을 문서로 열어 편집', file_downloaded: '파일 내려받음', mail_queued: '메일 보내기 요청', mail_sent: '메일 보냄', mail_failed: '메일 발송 실패', share_created: '다운로드 링크 만듦', share_opened: '고객이 자료를 열어봄', link_attached: '문서 링크 연결', attachment_removed: '첨부 삭제', recurring_created: '반복 회차 생성',
};
const FIELD_LABEL: Record<string, string> = {
  title: '제목', description: '설명', assigneeId: '담당자', requestedById: '요청자', priority: '우선순위', startDate: '시작일', dueDate: '마감일', dueTime: '마감 시각', calMinutes: '캘린더 블록 길이(분)', status: '상태',
  tags: '태그', projectId: '프로젝트', sectionId: '섹션', brandId: '브랜드', orgUnitId: '소속', collaborators: '협업자', approvalRequired: '검토 필요', recurrenceRule: '반복', dependsOn: '선행 업무',
  coAssignees: '공동 담당', coAssigneeIds: '공동 담당', completeRule: '완료 규칙', collabTeams: '함께하는 부서',
};

/** 업무 상세. 전체 화면(/tasks/:id)과 목록 옆 오른쪽 패널(inPanel) 공용 */
export function TaskDetail({ id, onClose, inPanel, notice }: { id: string; onClose?: () => void; inPanel?: boolean; /** 도구 막대 바로 아래 띠([검토] 업무에서 연 원 업무 안내) */ notice?: React.ReactNode }) {
  const router = useRouter();
  const inApp = useInApp();
  // 300차 #850: 다른 업무로 = 패널 안이면 패널 내용만 바꿈(목록 패널·전역 패널), 전체 화면이면 그 업무 화면으로
  const go = (tid: string) => (inPanel ? showTask(tid, (h) => router.push(h)) : router.push(`/tasks/${tid}?full=1`)); // #1165: 넓은 화면([크게 보기])에서는 넓은 화면 그대로
  // #242(대표 10/24 '창 닫기·돌아가기를 누르면 다른 화면으로 넘어가지 않게'): 전체 화면 닫기 = 직전 화면(앱 안에서 옮겨 왔으면 뒤로가기), 새 탭·링크로 바로 연 경우만 업무 목록
  const closePage = () => { if (((window as any).__wosNav ?? 0) > 1 && window.history.length > 1) router.back(); else router.push('/tasks'); };
  const { user, dir, features, menus, spaces } = useSession();
  const taskPeople = useTaskPeople(); // 대표 12/04: 담당자 이름 찾기에는 본사 사람(업무 요청 전용)도
  const salesOn = (spaces ?? []).includes('sales'); // #1143: 영업 출처 정보·질문은 영업 공간을 쓰는 사람에게만
  const [mailDraft, setMailDraft] = useState<AssistDraft | null>(null); // V28-1 업무 AI 비서 초안 → 시안 창
  const { data, error, loading, reload, setData } = useApi<any>(`/api/tasks/${id}`);
  const fu = useLeadFollowUp(); // 197차(#460): 리드 업무 완료 때 다음 연락일·종결을 묻는 창
  const rs = useResearchAsk(); // 212차 #612: 후속조사 업무 완료 때 곳마다 조사한 값을 적는 창
  useEffect(() => { requestTour('task'); }, []); // #77 업무 상세를 처음 열 때 안내(본 사람은 안 뜸)
  const [cprog, setCprog] = useState<{ name: string; pct: number; error?: string }[]>([]);
  const projects = useApi<{ projects: any[] }>('/api/projects');
  const mentionable = useApi<{ users: { id: string; name: string; title: string | null }[] }>(`/api/tasks/${id}/mentionable`);
  const [sub, setSub] = useState(false);
  const [desc, setDesc] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [newItem, setNewItem] = useState('');
  const [blockOpen, setBlockOpen] = useState(false);
  const [depOpen, setDepOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  useSheetBack(menu, () => setMenu(false)); // 로컬 11/27 33번(대표 "뒤로가기를 누르면 홈으로"): 앱 뒤로 버튼 = 이 창만 닫기(더보기)
  const [meetOpen, setMeetOpen] = useState(false); // V37 8 미팅 일정 만들기
  const [delOpen, setDelOpen] = useState(false); // 361차 #977 업무 삭제 창
  const [tab, setTab] = useState<'comments' | 'history'>('comments'); // V14 23번: 활동 탭 철회 — 댓글(기본)·변경 이력
  const moreFields = true; // R-15 4번: "필드 더보기" 없앰 — 모든 항목을 기본으로 보여 준다
  // V14 19번 ⑤: 섹션 접기 기억(이 기기)
  const [fold, setFold] = useState<Record<string, boolean>>({});
  useEffect(() => { try { setFold(JSON.parse(localStorage.getItem('wos_td_fold') ?? '{}')); } catch {} }, []);
  const toggleFold = (k: string) => setFold((f) => { const n = { ...f, [k]: !f[k] }; try { localStorage.setItem('wos_td_fold', JSON.stringify(n)); } catch {} return n; });
  // 대표 12/27: 다른 화면으로 넘어가지 않게 — ⋯ 'AI 비서에게 요청'은 이 업무 창의 AI 비서 칸을 펼쳐 그 자리로(칸이 없으면 예전처럼 AI 비서 화면으로)
  const assistRef = useRef<HTMLDivElement>(null);
  const openAssist = () => {
    const el = assistRef.current;
    if (!el) { router.push(`/assistant?task=${id}`); return; }
    if (fold.ai) toggleFold('ai');
    setTimeout(() => el.scrollIntoView({ block: 'start', behavior: 'smooth' }), 0);
  };
  // 대표 12/27: 다른 화면으로 넘어가지 않게 — 대화방은 PC 면 오른쪽 아래 메신저 창에서 열고(창이 받아 주면), 휴대폰·창 없음이면 예전처럼 메시지 화면으로
  const openChat = async () => {
    try {
      const r = await api('/api/chat/rooms', { body: { kind: 'task', taskId: id } });
      if (window.innerWidth >= 640 && !window.dispatchEvent(new CustomEvent('wos-open-room', { detail: r.id, cancelable: true }))) return;
      router.push(`/messages?room=${r.id}`);
    } catch (e: any) { toast.error(e.message); }
  };
  const [mobile, setMobile] = useState(false);
  // V14 30번: 휴대폰에서 업무 상세가 열려 있으면 하단 탭(+ 버튼)을 숨겨 댓글 입력줄과 겹치지 않게
  useEffect(() => {
    if (!mobile) return;
    document.documentElement.classList.add('task-detail-open');
    return () => document.documentElement.classList.remove('task-detail-open');
  }, [mobile]);
  useEffect(() => { const m = () => setMobile(window.innerWidth < 640); m(); window.addEventListener('resize', m); return () => window.removeEventListener('resize', m); }, []);
  const [itemAssignee, setItemAssignee] = useState<string | null>(null);
  const wide = !inPanel; // V13 11번: 전체 화면(PC)은 2열
  const teamList = useApi<{ teams: { id: string; name: string }[] }>('/api/teams');
  const [details, setDetails] = useState(true);
  const [ext, setExt] = useState<string | null | false>(false); // V32 4 마감 연장 창(false = 닫힘, 문자열 = 고른 날짜)
  const [reviewMemo, setReviewMemo] = useState(''); // 12/22 검토 요청 메모(선택)
  useEffect(() => { if (window.innerWidth < 640) setDetails(false); }, []); // 휴대폰은 "세부 정보" 요약 한 줄로 시작
  const [subTitle, setSubTitle] = useState('');
  const [subAssignee, setSubAssignee] = useState<string | null>(null);
  const [subDue, setSubDue] = useState('');
  const [planOpen, setPlanOpen] = useState<'' | 'check' | 'sub'>('');
  const lines = useApi<{ lines: any[] }>('/api/approval-lines');
  const events = useApi<{ events: any[] }>(`/api/tasks/${id}/events`);

  // B-2: 담당자가 업무를 열면 '확인'으로 처리 → 내 업무의 '새로 배정됨'에서 빠진다
  useEffect(() => {
    const t = data?.task;
    if (t && ((t.assignee_id === user.id && !t.assignee_ack_at) || coOf(t).some((c) => c.id === user.id && !c.acked))) { // #475 공동 담당도 자기 확인
      api(`/api/tasks/${id}/ack`, { body: {} }).then(() => broadcastRefresh()).catch(() => {});
    }
  }, [data?.task?.id, data?.task?.assignee_ack_at]); // eslint-disable-line react-hooks/exhaustive-deps
  // B-17 단축키: S 하위 업무 추가, C 댓글 쓰기
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable || document.querySelector('[role=dialog]')) return;
      if (e.key === 's' || e.key === 'S') { e.preventDefault(); setSub(true); }
      else if (e.key === 'c' || e.key === 'C') { e.preventDefault(); const c = document.querySelector<HTMLTextAreaElement>('[data-testid="comment-input"]'); c?.focus(); c?.scrollIntoView({ block: 'center' }); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const sections = useApi<{ sections: { id: string; name: string }[] }>(data?.task?.project_id ? `/api/projects/${data.task.project_id}/sections` : null);

  // 주소의 #… 로는 처음 열 때 한 번만 이동 — 체크·단계·첨부 뒤 다시 읽을 때(data 바뀜) 또 내려가지 않게(로컬 실기기: 체크하면 댓글로 내려감)
  const hashDone = useRef<string | null>(null);
  useEffect(() => {
    if (!data) return;
    const h = location.hash;
    if (!h || hashDone.current === id + h) return;
    hashDone.current = id + h;
    setTimeout(() => { try { document.querySelector(h)?.scrollIntoView({ behavior: 'smooth' }); } catch { /* 잘못된 선택자 */ } }, 100);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // 대표 #794: 열어 둔 상세도 다른 담당자의 댓글·첨부·체크가 보이게 — 15초마다 가벼운 '바뀜 표시'만 묻고, 바뀌었을 때만 다시 읽기(가려진 탭은 묻지 않음)
  const stamp = useRef<string | null>(null);
  useEffect(() => {
    stamp.current = null;
    let alive = true;
    const tick = async () => {
      if (document.visibilityState === 'hidden' || typingInBox()) return; // #293 2차: 설명·댓글을 쓰는 중에는 묻지 않음(칸을 벗어난 뒤 다음 차례에)
      try {
        const r = await api<{ stamp: string }>(`/api/tasks/${id}/stamp`);
        if (!alive) return;
        if (stamp.current && r.stamp !== stamp.current) reload();
        stamp.current = r.stamp;
      } catch { /* 오프라인·권한 — 다음 차례에 */ }
    };
    // CI 12/12: 기준은 상세 응답의 stamp(아래 효과) — 예전처럼 열고 2.5초 뒤 처음 물어 기준을 잡으면 그 사이 달린 댓글을 끝내 못 봄
    const h = setInterval(tick, 15_000);
    const onVis = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; clearInterval(h); document.removeEventListener('visibilitychange', onVis); };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (data?.stamp) stamp.current = data.stamp; }, [data?.stamp]);

  // 저장 버튼 없이 자동 기록 (WORKIN_AUTOSAVE): 제목은 칸을 벗어나거나 Enter, 설명은 입력을 멈춘 3초 뒤(#293 2차, 예전 1초)·칸을 벗어날 때
  // #293 2차(대표 12/12 직원 영상 '설명 글자가 5~7초 뒤에 써짐'): 글자는 설명 칸(DescEditor)만 다시 그리고, 자동 저장 뒤에는
  //   이 업무 값만 고침(목록·다른 화면 새로 고침 없음) — 칸을 벗어날 때 한 번만 전체 새로 고침
  const descSent = useRef<string | null>(null);
  const descDirty = useRef(false);
  // 348차(대표 11/03 02:41 캡처 '길게 나와 있던 설명이 누르면 짧아짐 — 그 높이 그대로 두고 수정, 앱·웹'): 보던 칸 높이를 최소로, 글 길이에 맞춰 자동으로 늘어나고(최대 없음) 손으로도 늘릴 수 있게
  const descH = useRef(0);
  const descAt = useRef<DescAt | null>(null); // 12/18 대표 '설명을 스크롤해 내리다 누르면 보던 곳이 아니라 다른 곳이 눌림': 누른 자리(글자 위치·화면 높이)를 고치기 칸으로 넘김
  async function saveText(field: 'title' | 'description', value: string) {
    try {
      await api(`/api/tasks/${id}`, { method: 'PATCH', body: { [field]: value } }); // 글자 입력은 버전 비교 없이(연속 저장 충돌 방지)
      if (field === 'description') { descSent.current = value; descDirty.current = true; setData((d: any) => (d?.task ? { ...d, task: { ...d.task, description: value } } : d)); return; }
      reload(); broadcastRefresh();
    } catch (e: any) { toast.error(`${field === 'title' ? '제목' : '설명'}을 저장하지 못했습니다: ${e.message}`); throw e; }
  }
  const saveDesc = async (v: string | null) => { if (v !== null && v !== (descSent.current ?? data?.task?.description)) await saveText('description', v); };
  const flushDesc = (v: string | null) => saveDesc(v).catch(() => {});
  /** 칸을 벗어날 때: 남은 글 저장 → 저장한 적 있으면 이때 한 번만 상세·목록 새로 고침 */
  const closeDesc = (v: string) => { setDesc(null); descRef.current = null; flushDesc(v).then(() => { if (descDirty.current) { descDirty.current = false; broadcastRefresh(); } }); }; // broadcastRefresh 가 이 상세도 다시 읽음
  // 다른 화면으로 가거나 앱을 닫을 때도 입력 중인 설명을 저장(설명 칸이 지금 글을 여기에 적어 둠)
  const descRef = useRef<string | null>(null);
  useEffect(() => {
    const h = () => { if (document.visibilityState === 'hidden') flushDesc(descRef.current); };
    const leave = () => flushDesc(descRef.current);
    document.addEventListener('visibilitychange', h); window.addEventListener('pagehide', leave);
    return () => { document.removeEventListener('visibilitychange', h); window.removeEventListener('pagehide', leave); flushDesc(descRef.current); if (descDirty.current) broadcastRefresh(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const titleCancel = useRef(false);
  // 대표 12/17: 댓글 목록은 칸 안 스크롤 — 열 때·새 댓글이 달릴 때 맨 아래(최신)부터 보이게(멘션 알림 #c-… 로 열면 그 댓글로 — 아래 효과)
  const commentsBox = useRef<HTMLUListElement | null>(null);
  const cCount = data?.comments?.length ?? 0;
  const [olderC, setOlderC] = useState(false); // GPT 검수: 위에 이전 댓글이 더 있으면 윗부분을 흐리게(잘린 게 아니라 스크롤로 더 있음을 표시)
  useEffect(() => {
    const el = commentsBox.current;
    if (!el || tab !== 'comments' || (typeof window !== 'undefined' && location.hash.startsWith('#c-'))) return;
    el.scrollTop = el.scrollHeight; setOlderC(el.scrollTop > 4);
  }, [cCount, tab]);
  // V8 7번: 멘션 알림을 누르면 그 댓글로 (#c-…)
  useEffect(() => {
    if (!data || typeof window === 'undefined' || !location.hash.startsWith('#c-')) return;
    const el = document.getElementById(location.hash.slice(1));
    if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('ring-2', 'ring-amber-300', 'rounded'); setTimeout(() => el.classList.remove('ring-2', 'ring-amber-300'), 2500); }
  }, [!!data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading && !data) return <div className="p-5"><Skeleton rows={8} /></div>;
  if (!data) return null;
  // 12/22 대표 "검토요청 온 업무를 보면 설명·댓글·첨부파일 하나 없이 검토요청만 — 기존 업무와 같은 화면": [검토] 업무를 열면
  // 원 업무 상세를 그대로 보여 준다(설명·댓글·첨부·변경 이력 + 검토 담당자의 [완료 확인]·[보완 요청]). 원 업무를 볼 권한이 없으면 아래 요약 상자 그대로
  if (data.reviewTarget?.full && data.reviewTarget.id !== id) {
    const rt = data.reviewTarget;
    const notice = (
      <p className="flex flex-wrap items-center gap-1.5 border-b border-violet-200 bg-violet-50 px-4 py-2 text-sm text-violet-950" data-testid="review-of-banner">
        <ShieldCheck className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 break-keep"><b>검토 요청</b> · {rt.assignee_name ?? '담당자'}님이 맡은 원 업무 화면입니다. 내용·댓글·첨부를 확인하고 {rt.status === 'review' ? '아래 [완료 확인] 또는 [보완 요청]을 눌러 주세요.' : rt.status === 'done' ? '이 업무는 완료됐습니다.' : '지금은 검토 대기 상태가 아닙니다(담당자가 요청을 취소했거나 보완 중).'}</span>
      </p>
    );
    return <TaskDetail key={rt.id} id={rt.id} onClose={onClose} inPanel={inPanel} notice={notice} />;
  }
  const t = data.task;
  const perms = data.perms;
  const userName = (uid: string | null) => taskPeople.find((u) => u.id === uid)?.name ?? '';
  // 대표 #794: 같이 받은 업무(각자 1건씩)의 댓글도 한 흐름 — 다른 업무에서 쓴 댓글은 '○○ 업무에서' 꼬리
  const mateName = new Map<string, string>((data.batchMates ?? []).map((b: any) => [b.id, b.assignee_name ?? '담당자 없음']));
  const comments: any[] = data.comments.map((c: any) => (c.task_id && c.task_id !== id ? { ...c, from_name: mateName.get(c.task_id) ?? '같이 받은' } : c));

  // V32 4 마감 연장: 요청자 = 바로 · 365차 #988 대표·부서장·팀장 = 바로 · 378차 담당자·함께 담당도 바로(뒤로만) — 모두 사유 필수·알림·연장 기록
  const extRole = extendRole(t, user.id, perms.dueNow);
  const dueViaDialog = !!perms.dueNow && perms.dueNow !== '요청자'; // 요청자 아닌 바로 연장 자격 — 마감 바꾸기는 사유 창으로
  const md = (d: string | null) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '-');
  async function decideExt(approve: boolean | 'apply' | 'cancel') {
    const body = typeof approve === 'boolean' ? { approve } : { action: approve };
    const ok = approve === 'apply' ? '마감을 바로 연장했습니다 — 요청자에게 사유와 함께 알림' : approve === 'cancel' ? '연장 요청을 취소했습니다' : approve ? '마감 연장을 승인했습니다' : '연장 요청을 반려했습니다';
    try { await api(`/api/tasks/${id}/extend/${t.ext_pending.id}`, { body }); toast.ok(ok); reload(); broadcastRefresh(); }
    catch (e: any) { toast.error(e.message); reload(); }
  }
  // 대표 12/29 '1일 지남을 오늘 날짜로 마감 지으려 했는데 불가함': 지난 마감인데 시각만 바꾸면 날짜는 그대로라 계속 '지남' — 바로 알리고 [오늘로 바꾸기]
  //   (담당자가 뒤로 미루는 경우·대표가 남의 업무를 바꾸는 경우는 마감 칸과 같은 규칙으로 [마감 연장] 창)
  function lateTimeHint() {
    const today = todayStr();
    if (!t.due_date || t.due_date >= today || t.status === 'done') return;
    toast.info(`마감일은 ${md(t.due_date)} 그대로입니다(지남)`, { label: '오늘로 바꾸기', run: () => {
      if (extRole === 'request' || dueViaDialog) { setExt(today); return; }
      api(`/api/tasks/${id}`, { method: 'PATCH', body: { dueDate: today } }).then(() => { toast.ok('마감을 오늘로 바꿨습니다'); reload(); broadcastRefresh(); }).catch((e: any) => toast.error(e.message));
    } });
  }
  async function patch(body: Record<string, unknown>, okMsg?: string | ((r: any) => string)): Promise<boolean> {
    // 197차(#460): 리드 업무를 완료하면 먼저 '다음 연락일 또는 종결'을 묻는다([취소] = 완료하지 않음)
    if (body.status === 'done' && t.status !== 'done' && t.lead_id && !body.leadFollowUp) {
      const c = await fu.ask(t);
      if (c === null) return false;
      if (c !== 'skip') body = { ...body, leadFollowUp: c };
    }
    if (body.status === 'done' && t.status !== 'done' && t.sales_ref?.kind === 'research' && salesOn && (await rs.ask({ id, title: t.title, sales_ref: t.sales_ref })) === null) return false; // #1143 영업 공간이 없는 회사에서는 안 물음
    try {
      const r = await api(`/api/tasks/${id}`, { method: 'PATCH', body: { ...body, version: t.version } });
      if (body.status === 'done' && t.status !== 'done') maybeAskReview(); // 로컬 37번: 앱 안 평점 요청(앱·조건 맞을 때만, 1.5초 뒤)
      // 대표 10/24: 담당자가 여럿이면 [완료] = 내 몫 완료 — 남은 사람 안내(마지막 사람이면 원래 안내)
      if (r.part) toast.ok(partMsg(r)); else if (okMsg) toast.ok(typeof okMsg === 'function' ? okMsg(r) : okMsg);
      if (r.spawned) toast.info('반복 업무의 다음 회차가 생성되었습니다');
      const fm = followUpMsg(r); if (fm) toast.info(fm);
      if (r.leadReverted) toast.info(`거래처 단계도 '${r.leadReverted.to}'(으)로 되돌렸습니다`);
      // #508 후속: 완료를 되돌리면 그 완료 때 자동으로 생긴 다음 회차·리드 후속 업무 — 손대지 않은 것은 지움, 손댄 것은 그대로
      if (r.autoKept?.length) toast.info('다음 회차/후속 업무는 그대로 두었습니다', { label: '열기', run: () => go(r.autoKept[0].id) });
      else if (r.autoRemoved?.length) toast.info(`완료 때 자동으로 만든 다음 업무 ${r.autoRemoved.length}건도 지웠습니다(휴지통)`);
      reload(); broadcastRefresh();
      return true;
    } catch (e: any) { toast.error(e.message); if (e.status === 409) reload(); return false; }
  }
  /** 361차 #977: 기본 확인창 두 번 대신 앱 안 삭제 창 하나(연결 일정 함께 지우기·묶음 범위·되살리면 일정도) */
  function del() { setDelOpen(true); }
  // #1150·#1143(대표 11/24): '지원사업으로 회수'는 업무 화면에서 없앰 — 영업 › 지원사업 카드 [되돌리기]·상세 [업무 회수]에서만
  /** 280차 #821: '각자 1건씩' 묶음 → 공동 업무 1건(댓글·첨부·체크리스트를 모아 남길 업무로, 나머지는 휴지통) */
  async function mergeBatch() {
    const t0 = data?.task; if (!t0?.batch_id) return;
    if (!confirm(`같이 받은 ${t0.batch?.total ?? ''}건을 공동 업무 1건으로 합칠까요?\n댓글·첨부·체크리스트는 남는 업무로 모이고, 나머지 업무는 휴지통(30일 보관)으로 갑니다.`)) return;
    try {
      const r = await api<{ keep: string; merged: number }>(`/api/tasks/batch/${t0.batch_id}/merge`, { body: {} });
      toast.ok(`공동 업무로 합쳤습니다(${r.merged}건 합침)`); broadcastRefresh();
      if (r.keep !== id) go(r.keep); else reload();
    } catch (e: any) { toast.error(e.message); }
  }
  async function saveTemplate() {
    const name = prompt('템플릿 이름', t.title);
    if (!name) return;
    // V8 3번: 관리자는 공용(이 소속) 또는 개인, 직원은 개인 템플릿(나만 봄)
    const personal = !perms.approve || !confirm('이 소속 모두가 쓰는 공용 템플릿으로 저장할까요?\n취소를 누르면 나만 쓰는 개인 템플릿으로 저장합니다.');
    try { await api('/api/templates', { body: { name, fromTaskId: id, orgUnitId: t.org_unit_id, personal } }); toast.ok(personal ? '개인 템플릿으로 저장했습니다' : '공용 템플릿으로 저장했습니다'); } catch (e: any) { toast.error(e.message); }
  }

  // "필드 더보기" 안에 값이 들어 있는 항목 수
  const moreSet = [t.start_date, t.priority !== 'normal', t.estimate_minutes, t.task_type && t.task_type !== 'normal', t.tags?.length, t.approval_line_id,
    Number(t.photo_required ?? 0) > 0, data.collaborators?.length, data.dependencies?.length].filter(Boolean).length;
  const photoNeed = Number(t.photo_required ?? 0);
  const photoHave = Number(t.photo_count ?? 0);
  const photoShort = photoNeed > 0 && photoHave < photoNeed;
  const lastRound = data.approvals?.length ? data.approvals[0].round : null;
  const roundSteps = (data.approvals ?? []).filter((a: any) => a.round === lastRound).sort((a: any, b: any) => a.step - b.step);
  const checkDone = data.checklist.filter((c: any) => c.done || c.skipped_at).length; // 344차: 공고 취소로 건너뛴 항목도 진행률에서는 끝난 것으로
  const subDone = data.subtasks.filter((x: any) => x.status === 'done').length;
  const planEmpty = !planOpen && !data.checklist.length && !data.subtasks.length && !data.dependencies.length;
  // 대표 검수 10/20(체크리스트): 담당자가 한 명이면 항목별 담당 칩 숨기고 그 사람 몫으로. 담당 2명 이상(함께 하는 사람)·하위 업무로 나뉜 업무만 항목별 담당 선택
  const multiAssignee = (data.collaborators?.length ?? 0) > 0 || data.subtasks.length > 0;
  const itemOwner = (c: any) => c.assignee_id ?? (!multiAssignee ? t.assignee_id : null);
  // V14 19번 ③ 진행률: 체크리스트 + 하위 업무
  const progTotal = data.checklist.length + data.subtasks.length, progDone = checkDone + subDone;

  async function decide(decision: 'approve' | 'reject') {
    let comment: string | undefined;
    if (decision === 'reject') { comment = prompt('반려 사유를 입력하세요') ?? undefined; if (!comment?.trim()) return; }
    try {
      const r = await api(`/api/tasks/${id}/approval`, { body: { decision, comment } });
      toast.ok(decision === 'reject' ? '반려했습니다' : r.status === 'done' ? '최종 승인으로 완료되었습니다' : '승인했습니다 — 다음 결재자에게 넘어갑니다');
      reload(); broadcastRefresh();
    } catch (e: any) { toast.error(e.message); }
  }
  async function followUp() {
    try { const r = await api(`/api/tasks/${id}/follow-up`, { body: {} }); toast.ok('후속 업무를 만들었습니다', { label: '열기', run: () => go(r.id) }); broadcastRefresh(); } catch (e: any) { toast.error(e.message); }
  }
  async function duplicate() {
    try { const r = await api(`/api/tasks/${id}/duplicate`, { body: { withSubtasks: true } }); toast.ok('복제했습니다', { label: '열기', run: () => go(r.id) }); broadcastRefresh(); } catch (e: any) { toast.error(e.message); }
  }
  async function setField(fid: string, value: unknown) {
    try { await api(`/api/tasks/${id}/fields/${fid}`, { method: 'PUT', body: { value } }); reload(); broadcastRefresh(); } catch (e: any) { toast.error(e.message); }
  }

  // V14 20번: 상태는 담당자(없으면 만든 사람)만 — 요청자는 검토 요청 승인·반려와 완료 해지만
  // V14 50 + 점검 2026-10-16 ③: 검토 중에는 서버가 정한 검토 담당자(data.reviewer)가 있으면 담당자도 단계 변경 불가(검토 요청 취소만) — 서버와 같은 기준
  // 대표 10/24: 담당자가 여럿이면 모두 같은 무게 — 누구나 단계를 바꾸고 [완료] = 내 몫 완료
  const multi = multiOf(t);
  const myPart = partsOf(t).find((p) => p.id === user.id);
  const statusOwner = ((t.assignee_id ?? t.requested_by ?? t.created_by) === user.id || (multi && !!myPart)) && !(t.status === 'review' && data.reviewer && data.reviewer.id !== user.id);
  const isRequester = !!t.requested_by && t.requested_by === user.id;
  // 대표 피드백(10/15): 검토 중 — 승인·반려는 검토 담당자([검토] 업무 담당, 없으면 요청자), 담당자는 [검토 요청 취소]만. 막힐 땐 실제 권한자 이름
  const reviewer: { id: string; name: string } | null = data.reviewer ?? null;
  const isReviewer = t.status === 'review' && !!reviewer && reviewer.id === user.id;
  const isTaskOwner = (t.assignee_id ?? t.requested_by ?? t.created_by) === user.id || (multi && !!myPart);
  const reviewerLabel = reviewer ? `${reviewer.id === t.requested_by ? '요청자' : '검토 담당'} ${reviewer.name}님` : '검토자';
  // 393차(대표 11/13) + 대표 11/18 '검토는 담당자가 필요시에 요청하는 것이지 완료의 조건으로 두지는 않는다': 검토를 기다리는 중에도 담당자가 바로 [완료](서버와 같은 기준 — 결재선 업무만 예외)
  // 대표 12/04 확정 B: 업무별 '검토 필수'(review_required) — 켜진 업무는 담당자의 [완료]가 검토 요청으로(서버와 같은 기준). 켜는 칸은 대표 12/04 결정 2)로 속성 칸에 둠
  const reviewerOf: string | null = t.requested_by ?? t.created_by ?? null;
  const mustReview = !!t.review_required && !t.approval_line_id && !!reviewerOf && reviewerOf !== t.assignee_id && reviewerOf !== user.id;
  // 켜고 끄기 = 요청자(없으면 만든 사람)·관리자(서버 perms.approve 와 같은 기준). 끝난 업무에는 칸을 잠그지 않음(다시 열 때를 대비)
  const canSetReview = reviewerOf === user.id || !!perms.approve;
  // 12/22 대표 '마감기한 당일까지 확인을 안 하면 당사자가 완료할 수 있게': 검토 필수 업무도 마감일 다음 날부터 담당자가 직접 완료(서버 updateTask 와 같은 기준 · 지연으로 세지 않음)
  //   마감 뒤에 늦게 검토를 요청했으면 요청자에게 그날 하루는 줌(서버 selfFinishOpen 이 정함)
  const pastDue = !!data.selfFinish;
  const reviewFallback = mustReview && pastDue;
  const finishNoReview = t.status === 'review' && isTaskOwner && !isReviewer && !t.approval_line_id && (!mustReview || pastDue);
  const finishNoReviewMsg = reviewFallback ? '완료 처리했습니다 — 마감까지 검토가 없어 요청자에게 알렸습니다' : '완료 처리했습니다 — 검토 담당자에게 알렸습니다';
  // 검토 요청 메모(선택) — 요청자에게 알림·[검토] 업무에 그대로 보임
  const reviewBody = () => ({ status: 'review', ...(reviewMemo.trim() ? { reviewNote: reviewMemo.trim().slice(0, 2000) } : {}) });
  // 대표 12/04 확정 B(나): 요청자(없으면 만든 사람)는 담당자가 끝낸 업무를 [다시 열기] — 사유를 적으면 담당자에게 알림(서버 requesterReopen 과 같은 기준)
  const requesterOnly = reviewerOf === user.id && !!t.assignee_id && !isTaskOwner;
  const canReopen = statusOwner || isRequester || requesterOnly;
  async function reopenAsRequester() {
    const note = (prompt('다시 열 이유(보완할 내용)를 적어 주세요 — 담당자에게 알림이 갑니다') ?? '').trim();
    if (!note) return;
    await patch({ status: 'in_progress', reviewNote: note }, '다시 열었습니다 — 담당자에게 알렸습니다');
    await api(`/api/tasks/${id}/comments`, { body: { body: `[보완 요청] ${note}` } }).catch(() => {});
    reload();
  }
  const ownerLabel = t.assignee_id ? `담당자 ${t.assignee_name}님` : t.requested_by ? `요청자 ${t.requested_by_name}님` : `만든 사람 ${t.created_by_name}님`;
  const lockMsg = statusOwner ? null : t.status === 'review'
    ? (isReviewer ? '검토 중인 업무는 아래 [승인]·[반려]로 처리하세요' : finishNoReview ? `검토 요청 중 — ${reviewerLabel}의 승인을 기다리지 않고 아래 [완료]로 바로 끝낼 수 있어요` : isTaskOwner ? `검토 중에는 ${reviewerLabel}의 승인·반려를 기다립니다 — 고칠 게 있으면 [검토 요청 취소]` : `검토 중 — ${reviewerLabel}이 승인·반려합니다`)
    : `상태는 ${ownerLabel}만 바꿀 수 있어요`;
  // 예상 처리 기간: 1일 이상 · 완료 표본 3건 이상일 때만(0일·1건 기준은 의미 없음)
  const showSpeed = !!data.speed && data.speed.median_days != null && data.speed.median_days >= 1 && (data.speed.done ?? 0) >= 3;
  const editProp = (sel: string, click = false) => {
    setDetails(true);
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-testid="detail-aside"] ${sel}`);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus();
      if (click) el.click(); else try { (el as HTMLSelectElement).showPicker?.(); } catch { /* 지원 안 하는 브라우저는 초점만 */ }
    }, 50);
  };
  const reviewerCandidate0 = t.requested_by && t.requested_by !== t.assignee_id ? t.requested_by : (!t.assignee_id || t.created_by !== t.assignee_id) ? t.created_by : null;
  const primary0 = t.status === 'done' ? null
    : t.status === 'review' ? (data.approvals?.length && t.approval_line_id ? null : isReviewer ? { label: '승인(최종 완료)', run: () => patch({ status: 'done' }, '승인했습니다 — 최종 완료') } : null)
    : multi ? (myPart && !myPart.done ? { label: '완료', run: () => patch({ myPart: 'done' }, (r) => (r.status === 'review' ? '모두 마쳐 검토를 요청했습니다' : '모두 마쳐 업무를 완료했습니다')) } : null) // #989 글자는 [완료] 하나
    : t.approval_line_id ? { label: '결재 올리기', run: () => patch({ status: 'review' }, '결재를 요청했습니다') }
    : mustReview && isTaskOwner ? { label: '검토 요청', run: () => { void patch(reviewBody(), '검토를 요청했습니다').then((ok) => { if (ok) setReviewMemo(''); }); } }
    : { label: '완료', run: () => patch({ status: 'done' }, '완료 처리했습니다') };
  // 334차(대표 11/02 16:4x·17:0x): 요청자(지시자)·관리자급(관리자·부서장·팀장)은 담당자 전원이 [내 몫 완료]를 누르기 전에도 [완료 처리] — 남은 몫은 기록(closed_by)·알림. 서버 perms.finish 와 같은 기준
  const finishAs: string | null = t.status !== 'done' && t.status !== 'review' ? (perms.finish ?? null) : null;
  // #923(대표 그림: 단계 칸 폭 때문에 '완료 처리(남은 몫 포 / 함)'으로 글자 중간 줄바꿈): 단추 글자는 '완료 처리'로 짧게 — 남은 몫까지 간다는 말은 확인 창·도움말에
  // 365차 #989(대표 11/05 '완료 단추 하나'): 자격자의 [완료] = 바로 업무 완료 — 남은 담당이 있으면 '남은 담당 n명 몫도 함께 완료' 확인 창
  const othersLeft = multi ? partsOf(t).filter((p) => !p.done && p.id !== user.id) : [];
  const finishBtn = finishAs ? { label: '완료', finishAll: true, run: () => {
    if (multi && !confirmFinishAll(othersLeft)) return;
    patch({ status: 'done', finish: true }, '완료 처리했습니다');
  } } : null;
  // 자격자는 내 몫이 있어도 업무 완료(#989) — 검토 중 승인 등 다른 단계는 그대로
  const primary = finishBtn && multi && t.status !== 'review' ? finishBtn : primary0 && (statusOwner || isReviewer) ? primary0 : finishBtn;
  const closedBy = t.status === 'done' ? (data.history as any[]).find((h) => h.action === 'closed_by' && (!t.completed_at || Math.abs(new Date(h.created_at).getTime() - new Date(t.completed_at).getTime()) < 300000)) : null;
  // 대표 10/21 13:50 #410 ①: 모든 업무에서 담당자가 완료 대신 [검토 요청]을 누를 수 있다(요청자·없으면 만든 사람이 검토) — 결재선 업무는 기존 흐름 그대로. 대표 11/18: 검토는 고르는 것이지 완료의 조건이 아님
  const reviewerCandidate = reviewerCandidate0;
  const reviewAsk = !!primary && primary.label === '완료' && !multi && primary !== finishBtn && (t.status === 'todo' || t.status === 'in_progress') && !t.approval_line_id && !!reviewerCandidate && reviewerCandidate !== user.id
    ? { label: '검토 요청', run: () => { void patch(reviewBody(), '검토를 요청했습니다').then((ok) => { if (ok) setReviewMemo(''); }); } } : null;

  // V14 19번 ④: 휴대폰은 댓글 입력줄을 화면 아래에 고정(📎·📷) — 변형(transform)된 부모 영향 없게 body 로 띄운다
  // #294 C3(데스크톱 12/12): 댓글 칸을 따로 떼어 글자마다 업무 상세 전체를 다시 그리지 않음
  const commentForm = <CommentForm id={id} mobile={mobile} meId={user.id} users={mentionable.data?.users ?? []} reload={reload} setCprog={setCprog} />;
  return (
    <div className={cx(!inPanel && 'mx-auto max-w-4xl lg:max-w-6xl', 'pb-[calc(4.5rem+var(--sab))] sm:pb-6')} data-testid={inPanel ? 'task-panel-body' : 'task-page'}>
      {fu.node}{rs.node}
      {/* 상단 도구 막대 */}
      <div className={cx('sticky top-0 z-20 flex items-center gap-1.5 border-b border-line bg-white px-4 py-2', !inPanel && 'rounded-t-card border', inPanel && 'pt-[calc(var(--sat)+0.5rem)] sm:pt-2')}>
        {t.status === 'done' && <span className="inline-flex h-8 items-center gap-1.5 rounded-input bg-green-50 px-2.5 text-sm font-semibold text-green-700"><CircleCheck className="size-4" />완료됨</span>}
        <span className="flex-1" />
        {/* V13 10번: 업무별 대화방 */}
        <IconButton label="대화방 열기" data-testid="task-chat" onClick={openChat}><MessageCircle /></IconButton>
        <IconButton label="링크 복사" onClick={() => { navigator.clipboard?.writeText(location.origin + `/tasks/${id}`); toast.ok('링크를 복사했습니다'); }}><Link2 /></IconButton>
        {inPanel && !inApp && <IconButton label="크게 보기(새 탭)" className="max-sm:hidden" data-testid="task-open-tab" onClick={() => window.open(`/tasks/${id}?full=1`, '_blank', 'noopener')}><Maximize2 /></IconButton>}{/* 300차 #850: 전체 화면은 새 탭으로만 */}
        <div className="relative">
          <IconButton label="더보기" onClick={() => setMenu(!menu)} aria-expanded={menu}><MoreHorizontal /></IconButton>
          {menu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
              <div role="menu" className="absolute right-0 z-40 mt-1 w-56 animate-fade-up rounded-card border border-line bg-white p-1 shadow-pop" onClick={() => setMenu(false)}>
                <MenuItem icon={CornerDownRight} onClick={followUp}>후속 업무 만들기</MenuItem>
                <MenuItem icon={Copy} onClick={duplicate}>복제</MenuItem>
                <MenuItem icon={Merge} onClick={() => setMergeOpen(true)}>중복 업무로 통합</MenuItem>
                <MenuItem icon={Clock} onClick={() => setBlockOpen(true)}>실행 시간 배정</MenuItem>
                <MenuItem icon={ListFilter} onClick={() => setDepOpen(true)}>선행 업무 지정</MenuItem>
                <MenuItem icon={LayoutTemplate} onClick={saveTemplate}>템플릿으로 저장</MenuItem>
                {features.aiChat && <MenuItem icon={MessageSquareText} onClick={openAssist} testid="task-menu-assist">AI 비서에게 요청</MenuItem>}
                {t.batch_id && (t.batch?.total ?? 0) > 1 && (t.requested_by === user.id || t.created_by === user.id || ['owner', 'admin'].includes(user.role)) && <MenuItem icon={Merge} onClick={mergeBatch}>공동 업무로 합치기</MenuItem>}
                {perms.delete && <><div className="my-1 border-t border-line" /><MenuItem icon={Trash2} danger onClick={del}>삭제</MenuItem></>}
              </div>
            </>
          )}
        </div>
        {inPanel && <IconButton label="패널 닫기" onClick={onClose}><X /></IconButton>}
        {!inPanel && <IconButton label="닫기" data-testid="task-page-close" onClick={closePage}><X /></IconButton>}
      </div>
      {notice}

      <div className={cx('space-y-6 px-5 py-5', !inPanel && 'rounded-b-card border border-t-0 border-line bg-white')}>
        {/* 344차(대표 11/02 #925): 발주처가 공고를 취소한 입찰 업무 — 맨 위 빨간 경고 띠 + [공고 취소로 완료] */}
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-1 text-xs text-ink-2">
            <Link href="/tasks" className="hover:underline">업무</Link>
            {t.project_name && <><ChevronRight className="size-3" /><Link href={`/projects/${t.project_id}`} className="inline-flex items-center gap-1 hover:underline"><span className="size-2 rounded-[3px]" style={{ background: t.project_color ?? '#999' }} />{t.project_name}</Link></>}
            {t.parent_id && <><ChevronRight className="size-3" />{t.parent_hidden
              ? <span data-testid="parent-hidden" title="볼 권한이 없는 업무입니다">상위 업무 있음</span>
              : <Link replace href={`/tasks/${t.parent_id}`} className="hover:underline">상위: {t.parent_title}</Link>}</>}
            <span className="ml-1"><CarriedBadge t={t} /></span>
          </div>
          {title === null ? (
            <h1 className={cx('-mx-1.5 rounded-input px-1.5 py-0.5 text-[22px] font-bold leading-snug tracking-tight', perms.edit && 'cursor-text hover:bg-slate-50', t.status === 'done' && 'text-ink-2')}
              onClick={() => perms.edit && setTitle(t.title)} data-testid="task-title">{t.title}</h1>
          ) : (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); (e.currentTarget.elements.namedItem('title') as HTMLInputElement)?.blur(); }}>
              <input name="title" autoFocus enterKeyHint="done" className={cx(inputCls, 'text-lg font-bold')} value={title} onChange={(e) => setTitle(e.target.value)} aria-label="제목"
                onKeyDown={(e) => { if (e.key === 'Escape') { titleCancel.current = true; setTitle(null); } }}
                onBlur={() => { if (!titleCancel.current && title.trim() && title.trim() !== t.title) saveText('title', title.trim()); titleCancel.current = false; setTitle(null); }} />
            </form>
          )}
          {/* #1164(대표 11/24): 영업 출처 열린 업무에 현장설명회·미팅 일정이 없으면 제목 바로 아래 노란 띠 — 영업 공간을 쓰는 사람에게만(#1143). 일정을 잡으면 사라짐 */}
          {t.needs_schedule && salesOn && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-input border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="task-needs-schedule" data-kind={t.needs_schedule}>
              <CalendarPlus className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">{t.needs_schedule === 'meeting' ? '현장설명회 없음 — 필요하면 미팅 일정을 잡아 주세요' : '아직 잡힌 일정이 없습니다 — 현장설명회·미팅 일정을 잡아 주세요'}</span>
              {perms.edit && <Button size="sm" variant="secondary" onClick={() => setMeetOpen(true)} data-testid="task-needs-schedule-go">일정 잡기</Button>}
            </div>
          )}
          {/* 대표 피드백(10/15): 따로 있던 큰 [완료] 버튼 대신 진행 단계를 한 줄로 크게 — 단계를 눌러 바로 바꾸고, 현재 단계가 색으로 보인다 */}
          <div className="mt-3 space-y-2" data-testid="task-actions">
            {/* #410 ④: '검토' 칸은 항상 — 검토 없이 완료했으면 회색(생략) */}
            <StatusSteps status={t.status} reviewStep reviewSkipped={t.status === 'done' && !t.approved_at && !t.review_requested_at}
              canChange={statusOwner} canReopen={canReopen}
              locked={lockMsg}
              finish={primary && t.status !== 'review' ? primary : null} finishBlocked={photoShort ? `증빙 사진 ${photoNeed}장이 필요합니다 (현재 ${photoHave}장)` : null}
              onReview={reviewAsk ? () => { if (photoShort) return toast.error(`증빙 사진 ${photoNeed}장이 필요합니다 (현재 ${photoHave}장)`); reviewAsk.run(); } : undefined}
              onFinishInReview={finishNoReview ? () => { if (photoShort) return toast.error(`증빙 사진 ${photoNeed}장이 필요합니다 (현재 ${photoHave}장)`); patch({ status: 'done' }, finishNoReviewMsg); } : undefined}
              onSet={(v, msg) => (t.status === 'done' && requesterOnly ? void reopenAsRequester() : void (v === 'review' || (v === 'done' && mustReview && isTaskOwner && t.status !== 'review') ? patch(reviewBody(), v === 'review' ? msg : '검토를 요청했습니다').then((ok) => { if (ok) setReviewMemo(''); }) : patch({ status: v }, msg)))} />
            {mustReview && isTaskOwner && (t.status === 'todo' || t.status === 'in_progress') && <p className="text-xs text-ink-2" data-testid="review-required-note">검토 필수 업무입니다 — [검토 요청]을 누르면 {t.requested_by_name ?? t.created_by_name ?? '요청자'}님이 내용·첨부를 확인한 뒤 완료됩니다.{t.due_date ? ` 마감일(${md(t.due_date)})까지 검토를 요청하면 확인이 늦어져도 지연으로 세지 않고, 마감일까지 확인이 없으면 다음 날부터 직접 완료할 수 있어요.` : ''}</p>}
            {!multi && ((mustReview && isTaskOwner && (t.status === 'todo' || t.status === 'in_progress')) || reviewAsk) && (
              <input value={reviewMemo} onChange={(e) => setReviewMemo(e.target.value)} maxLength={2000} placeholder="검토 요청 메모(선택) — 무엇을 확인하면 되는지 적으면 요청자에게 같이 갑니다"
                className={cx(inputCls, 'h-9 w-full text-sm')} aria-label="검토 요청 메모" data-testid="review-memo" />
            )}
            {reviewAsk && <p className="flex flex-wrap items-center gap-2 text-xs text-ink-2"><span>바로 완료하지 않고 {t.requested_by_name ?? t.created_by_name ?? '요청자'}님에게 확인을 받으려면</span><Button size="sm" variant="secondary" onClick={() => { if (photoShort) return toast.error(`증빙 사진 ${photoNeed}장이 필요합니다 (현재 ${photoHave}장)`); reviewAsk.run(); }} data-testid="review-ask">검토 요청</Button></p>}
            {t.status === 'review' && isTaskOwner && !isReviewer && (
              <div className="flex flex-wrap items-center gap-2 rounded-input bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="review-wait">
                <Hourglass className="size-4 shrink-0" /><span className="flex-1">{reviewFallback ? `마감일(${md(t.due_date)})까지 ${reviewerLabel}의 완료 확인이 없어 직접 완료할 수 있어요 — 완료하면 ${reviewerLabel}에게 알림이 가고, 지연으로 세지 않습니다.`
                  : mustReview ? `${reviewerLabel}의 완료 확인을 기다립니다.${t.due_date ? ` 마감일(${md(t.due_date)})까지 확인이 없으면 다음 날부터 직접 완료할 수 있어요.` : ''}`
                  : finishNoReview ? `${reviewerLabel}의 검토를 기다리는 중입니다 — 승인을 기다리지 않고 바로 완료할 수도 있어요.` : `검토 중에는 ${reviewerLabel}의 승인·반려를 기다립니다.`}</span>
                {finishNoReview && <Button size="sm" onClick={() => { if (photoShort) return toast.error(`증빙 사진 ${photoNeed}장이 필요합니다 (현재 ${photoHave}장)`); patch({ status: 'done' }, finishNoReviewMsg); }} data-testid="review-finish"><CircleCheck />{reviewFallback ? '직접 완료' : '완료'}</Button>}
                <Button size="sm" variant="secondary" onClick={() => patch({ status: 'in_progress' }, '검토 요청을 취소했습니다 — 다시 진행 중')} data-testid="review-cancel">검토 요청 취소</Button>
              </div>
            )}
            {/* V32 4: 마감 연장 요청 — 세부 정보를 펼치지 않아도 머리에 보이고, 요청자는 바로 승인·반려 */}
            {t.ext_pending && (
              <div className="flex flex-wrap items-center gap-2 rounded-input border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="ext-pending">
                <CalendarDays className="size-4 shrink-0" />
                <span className="min-w-0 flex-1"><b>마감 연장 요청</b> {md(t.ext_pending.from)} → {md(t.ext_pending.to)} · {t.ext_pending.byName}<span className="block text-xs">“{t.ext_pending.reason}”</span></span>
                {/* 379차 #1012(대표 11/07 '연장 요청만 되고 내가 못 함'): 378차 전에 낸 내 요청 = [바로 적용](승인 없이·사유 그대로)·[요청 취소] */}
                {t.ext_pending.by === user.id ? <span className="flex gap-1.5">
                  <Button size="sm" onClick={() => decideExt('apply')} data-testid="ext-apply">바로 적용</Button>
                  <Button size="sm" variant="secondary" onClick={() => decideExt('cancel')} data-testid="ext-cancel">요청 취소</Button>
                </span> : extRole === 'boss' ? <span className="flex gap-1.5">
                  <Button size="sm" onClick={() => decideExt(true)} data-testid="ext-approve">승인</Button>
                  <Button size="sm" variant="secondary" onClick={() => decideExt(false)} data-testid="ext-reject">반려</Button>
                </span> : <span className="text-xs">요청자 승인을 기다리는 중</span>}
              </div>
            )}
            {/* 378차(대표 11/06 '사유를 남겨놓으면 지시자와 담당자가 해당 업무에서 사유를 확인'): 마감 연장 기록 — 최근 한 줄(사유)은 늘 보이고, 누르면 전부 */}
            {(t.ext_history?.length ?? 0) > 0 && (() => {
              const hs = t.ext_history as { id: string; status: string; from: string | null; fromTime: string | null; to: string; toTime: string | null; reason: string; byName: string; at: string; decidedByName: string | null }[];
              const w = (d: string | null, tm: string | null) => (d ? `${md(d)}${tm ? ` ${tm}` : ''}` : '없음');
              const line = (h: (typeof hs)[number]) => <>{w(h.from, h.fromTime)} → {w(h.to, h.toTime)} · {h.byName}{h.status === 'rejected' ? ` · 반려(${h.decidedByName ?? ''})` : ''} · <span className="text-ink-3">{fmtDateTime(h.at)}</span><span className="block text-xs text-ink-2">사유: {h.reason}</span></>;
              return (
                <details className="rounded-input border border-amber-200 bg-amber-50/60 px-3 py-2 text-sm text-amber-950" data-testid="ext-history">
                  <summary className="cursor-pointer list-none"><span className="inline-flex items-center gap-1 font-semibold"><CalendarDays className="size-4" />마감 연장 기록 {hs.length}건</span>
                    <span className="ml-1 text-xs text-ink-3">(누르면 전부)</span><span className="block" data-testid="ext-history-last">{line(hs[0])}</span></summary>
                  <ul className="mt-2 space-y-1.5 border-t border-amber-200 pt-2">{hs.slice(1).map((h) => <li key={h.id} data-testid="ext-history-row">{line(h)}</li>)}</ul>
                </details>
              );
            })()}
          </div>
          {/* V14 19번 ①⑧: 머리 요약 — 담당·마감 D-day(색)·우선순위 */}
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs" data-testid="task-summary">
            {/* V14 19번(검수 6): 요약 칩을 누르면 그 속성을 바로 고친다 */}
            <button type="button" onClick={() => editProp(perms.coAssign ? 'select[aria-label="담당자 추가"]' : '[data-testid="assignees"]')} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 hover:bg-slate-200" title="담당자" data-testid="sum-assignee"><Avatar id={t.assignee_id} name={t.assignee_name} size={16} badge={false} />{t.assignee_name ?? '담당 없음'}{coOf(t).length > 0 && <span className="font-medium" data-testid="sum-co">외 {coOf(t).length}명{multi && t.status !== 'done' && <span className="ml-1 tabular-nums text-ink-3" data-testid="sum-parts">· {partsOf(t).filter((p) => p.done).length}/{partsOf(t).length} 완료</span>}</span>}{data.collaborators?.length > 0 && <span className="text-ink-3">+{data.collaborators.length}</span>}</button>
            {/* 로컬 10/23 #475: 휴대폰(앱)에서도 담당자 칩 옆 [+]로 바로 담당자 추가 */}
            {perms.coAssign && t.status !== 'done' && <button type="button" onClick={() => editProp('select[aria-label="담당자 추가"]')} className="inline-flex size-6 items-center justify-center rounded-full border border-dashed border-line text-ink-2 hover:bg-slate-50" aria-label="담당자 추가" title="담당자 추가" data-testid="sum-assignee-add"><Plus className="size-3.5" /></button>}
            <button type="button" onClick={() => editProp('[data-testid="due-picker"]', true)} className="rounded-full hover:opacity-80" title="마감일 바꾸기" data-testid="sum-due"><DdayChip due={t.due_date} time={t.due_time} status={t.status} /></button>
            {/* 379차 #1012: 대기 요청이 있어도 [마감 연장](새로 바로 연장하면 대기 요청은 정리) */}
            {extRole && !t.review_of && <button type="button" onClick={() => setExt(null)} className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-semibold text-amber-900 hover:bg-amber-100" data-testid="sum-extend">
              <CalendarDays className="size-3.5" />마감 연장</button>}
            {!!t.due_extend_count && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-ink-2" data-testid="sum-ext-count">연장 {t.due_extend_count}회</span>}
            {extRole && <ExtendDialog task={t} boss={extRole === 'boss'} open={ext !== false} initial={ext || null} onClose={() => setExt(false)} onDone={reload} />}
            <button type="button" onClick={() => editProp('select[aria-label="우선순위"]')} className="rounded-full hover:opacity-80" title="우선순위 바꾸기" data-testid="sum-priority"><PriorityTag p={t.priority} /></button>
            {t.project_id && <Link href={`/projects/${t.project_id}`} className="inline-flex max-w-[12rem] items-center gap-1 truncate rounded-full bg-slate-100 px-2 py-0.5 text-ink-2 hover:bg-slate-200" data-testid="summary-project"><FolderKanban className="size-3 shrink-0" /><span className="truncate">{t.project_name ?? '프로젝트'}</span></Link>}
            {data.attachments.length > 0 && <button type="button" onClick={() => { if (fold.att) toggleFold('att'); setTimeout(() => document.getElementById('attach-section')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 0); }}
              className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 font-semibold text-sky-800 hover:bg-sky-200" data-testid="sum-attach"><Paperclip className="size-3" />첨부 {data.attachments.length}</button>}
            {photoNeed > 0 && <span className={cx('rounded-full px-2 py-0.5 font-medium tabular-nums', photoShort ? 'bg-amber-50 text-amber-700' : 'bg-green-50 text-green-700')}>사진 {photoHave}/{photoNeed}</span>}
            {showSpeed && t.status !== 'done' && <span className="text-ink-3" data-testid="speed-hint" title="담당자의 최근 90일 완료 업무 기준">예상 처리 ≈ {data.speed.median_days}일</span>}
          </div>
          {progTotal > 0 && (
            <div className="mt-2.5 flex items-center gap-2 text-xs text-ink-2" data-testid="task-progress">
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-green-500 transition-all" style={{ width: `${(progDone / progTotal) * 100}%` }} /></div>
              <span className="tabular-nums">{Math.round((progDone / progTotal) * 100)}% · {progDone}/{progTotal}</span>
            </div>
          )}
          {/* V14 20번: 완료 업무는 "다시 진행"을 크게 (권한 없으면 서버가 이유를 알려 줌) */}
 <PartBox t={t} onPatch={patch} finishAs={perms.finish ?? null} />
          {closedBy && closedBy.changes?.reason !== 'notice_canceled' && <p className="mt-3 rounded-input bg-violet-50 px-3 py-2 text-sm text-violet-950" data-testid="closed-by-note"><b>{closedBy.actor_name}({closedBy.changes?.as})</b>님이 완료 처리했습니다 — 내 몫 완료 전이던 담당자: {(closedBy.changes?.left ?? []).join(', ')}</p>}
          {closedBy && closedBy.changes?.reason === 'notice_canceled' && <p className="mt-3 rounded-input bg-slate-100 px-3 py-2 text-sm text-ink" data-testid="closed-by-note"><b>{closedBy.actor_name}</b>님이 공고 취소로 완료 처리했습니다{closedBy.changes?.skippedChecklist ? ` — 남은 체크리스트 ${closedBy.changes.skippedChecklist}개 건너뜀` : ''}</p>}
          {t.status !== 'done' && t.status !== 'review' && !primary && !myPart && (
            <p className="mt-3 rounded-input bg-slate-50 px-3 py-2 text-sm text-ink-2" data-testid="status-owner-note">{t.assignee_name ? `담당자 ${t.assignee_name}님이 진행합니다` : `만든 사람 ${t.created_by_name}님이 진행합니다`}</p>
          )}
          {t.status === 'done' && !canReopen && <p className="mt-3 rounded-input bg-slate-50 px-3 py-2 text-sm text-ink-2" data-testid="status-owner-note">완료됨 — 다시 진행은 담당자·요청자만 할 수 있습니다</p>}
          {t.status === 'done' && requesterOnly && !t.approved_at && (
            <p className="mt-3 flex flex-wrap items-center gap-2 rounded-input bg-slate-50 px-3 py-2 text-sm text-ink-2" data-testid="requester-reopen">
              <span className="min-w-0 flex-1 basis-48">{t.assignee_name ?? '담당자'}님이 완료했습니다. 고칠 게 있으면 다시 열어 주세요.</span>
              <Button size="sm" variant="secondary" onClick={() => void reopenAsRequester()} data-testid="requester-reopen-run">다시 열기(보완 요청)</Button>
            </p>
          )}
          {/* V14 19번 ②: 상태별 다음 행동 — 큰 버튼 하나 */}
          {/* 검토 요청을 받은 요청자: 최종 완료 확인 */}
          {/* 검토 담당자(요청자 또는 [검토] 업무 담당): 승인·반려를 바로 */}
          {/* 12/22 대표 '검토확인을 통해 피드백을 하며 기간을 늘리거나 업무완료': 검토 담당자 — 피드백 + [완료 확인] · [보완 요청](+마감 연장) */}
          {isReviewer && !t.approval_line_id && (
            <ReviewDecide taskId={id} request={data.reviewRequest ?? null} due={t.due_date} canExtend={extRole === 'boss'} onDone={reload} />
          )}
          {primary && t.status === 'review' && !!t.approval_line_id && (
            <div className="mt-3 flex flex-wrap gap-2" data-testid="review-decide">
              <Button onClick={primary.run} data-testid="next-action" className="h-11 flex-1 text-base sm:flex-none sm:px-6"><CircleCheck />{primary.label}</Button>
            </div>
          )}
          {t.status === 'review' && !roundSteps.length && !(isTaskOwner && !isReviewer) && <p className="mt-3 flex items-center gap-2 rounded-input bg-amber-50 px-3 py-2 text-sm text-amber-900"><Hourglass className="size-4 shrink-0" />검토 요청 중 — {fmtDateTime(t.review_requested_at)} · {reviewer ? `${reviewerLabel}의 승인·반려를 기다립니다.` : '최종 확인을 기다립니다.'}</p>}
          {t.status === 'done' && t.approved_by_name && <p className="mt-3 flex items-center gap-2 rounded-input bg-green-50 px-3 py-2 text-sm text-green-800"><BadgeCheck className="size-4 shrink-0" />{t.approved_by_name}님이 {fmtDateTime(t.approved_at)}에 최종 완료를 확인했습니다.</p>}
          {photoShort && t.status !== 'done' && <p className="mt-3 flex items-center gap-2 rounded-input bg-sky-50 px-3 py-2 text-sm text-sky-900"><Camera className="size-4 shrink-0" />완료하려면 증빙 사진 {photoNeed}장이 필요합니다 (현재 {photoHave}장). 아래 <b>사진 촬영</b>으로 올려 주세요.</p>}
        </div>

        {/* V14 28번: 검토 업무 — 원 업무로 가지 않고 여기서 승인·반려 */}
        {data.reviewTarget && (
          <section className="rounded-card border border-violet-200 bg-violet-50/60 p-3 text-sm" data-testid="review-target">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-violet-700">검토할 업무</span>
              <Link replace href={`/tasks/${data.reviewTarget.id}`} className="min-w-0 flex-1 truncate font-medium underline">{data.reviewTarget.title}</Link>
              <span className="text-xs text-ink-2">{data.reviewTarget.assignee_name ?? '담당 없음'} · {STATUS_LABEL[data.reviewTarget.status as TaskStatus] ?? data.reviewTarget.status}</span>
            </div>
            {/* 12/22 대표 '본인 업무에 검토요청이 들어와 내용이나 첨부자료 등이 그대로 공유': 원 업무의 마감·설명·검토 요청 메모·첨부를 여기서 그대로 */}
            <ReviewTargetBody rt={data.reviewTarget} meId={user.id} reload={reload} />
            {data.reviewTarget.status === 'review' && t.assignee_id !== user.id ? (
              <p className="mt-1 flex items-center gap-1 text-xs text-ink-2" data-testid="review-locked"><Lock className="size-3.5 shrink-0" aria-hidden />완료 확인·보완 요청은 검토 담당자{t.assignee_name ? ` ${t.assignee_name}님` : ''}만 할 수 있습니다</p>
            ) : data.reviewTarget.status === 'review' ? (
              <ReviewDecide taskId={id} request={null} due={data.reviewTarget.due_date ?? null} canExtend={data.reviewTarget.requested_by === user.id || (!data.reviewTarget.requested_by && data.reviewTarget.created_by === user.id)} onDone={reload} />
            ) : <p className="mt-1 text-xs text-ink-3">원 업무가 검토 대기 상태가 아닙니다</p>}
          </section>
        )}
        {/* B-9 결재 단계 */}
        {roundSteps.length > 0 && (
          <section className="rounded-card border border-line p-4" data-testid="approval-steps">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold"><Stamp className="size-4 text-amber-600" />결재 {lastRound && lastRound > 1 && <span className="text-xs font-normal text-ink-2">{lastRound}회차(다시 올림)</span>}</h2>
            <ol className="flex flex-wrap items-start gap-2">
              {roundSteps.map((a: any, i: number) => (
                <li key={a.id} className="flex items-center gap-2">
                  <div className={cx('min-w-[120px] rounded-input border px-3 py-2 text-xs',
                    a.status === 'approved' ? 'border-green-200 bg-green-50' : a.status === 'rejected' ? 'border-red-200 bg-red-50' : a.status === 'pending' ? 'border-amber-300 bg-amber-50' : 'border-line bg-slate-50')}>
                    {/* #429 단계는 1차·2차·3차로 */}
                    <div className="font-semibold text-ink" data-testid="approval-step-label">{a.step ?? i + 1}차 · {a.label}</div>
                    <div className="mt-0.5 text-ink-2">{a.status === 'approved' ? `승인 · ${a.decided_by_name}` : a.status === 'rejected' ? `반려 · ${a.decided_by_name}` : a.status === 'pending' ? `결재 대기${a.approver_name ? ` · ${a.approver_name}` : ''}` : `대기${a.approver_name ? ` · ${a.approver_name}` : ''}`}</div>
                    {a.comment && <div className="mt-1 text-red-700">“{a.comment}”</div>}
                  </div>
                  {i < roundSteps.length - 1 && <ChevronRight className="size-4 text-ink-3" />}
                </li>
              ))}
            </ol>
            {perms.decide && (
              <div className="mt-3 flex gap-2">
                <Button size="sm" onClick={() => decide('approve')} data-testid="appr-approve"><Check />승인</Button>
                <Button size="sm" variant="secondary" className="text-red-600" onClick={() => decide('reject')}>반려</Button>
              </div>
            )}
          </section>
        )}

        {/* V6 13번: 같이 받은 사람 (담당자별로 1건씩 만든 묶음) */}
        {data.batchMates?.length > 1 && (
          <section className="rounded-card border border-violet-200 bg-violet-50/50 p-3 text-sm" data-testid="batch-mates">
            <p className="mb-1.5 font-semibold text-violet-800">같이 받은 사람 {data.batchMates.length}명 · 완료 {data.batchMates.filter((b: any) => b.status === 'done').length}</p>
            <ul className="flex flex-wrap gap-1.5">
              {data.batchMates.map((b: any) => (
                <li key={b.id}><Link replace href={`/tasks/${b.id}`} className={cx('inline-flex items-center gap-1 rounded-full border bg-white px-2 py-0.5 text-xs', b.id === id ? 'border-violet-400 font-semibold' : 'border-line')}>
                  {b.assignee_name ?? '담당자 없음'} · {STATUS_LABEL[b.status as TaskStatus]}</Link></li>
              ))}
            </ul>
            {(t.requested_by === user.id || t.created_by === user.id) && (
              <button type="button" className="mt-2 text-xs font-medium text-violet-800 underline" data-testid="batch-apply"
                onClick={async () => { if (!confirm('이 업무의 제목·마감·우선순위·설명을 같이 받은 모든 업무에 똑같이 적용할까요?')) return;
                  try { const r = await api(`/api/tasks/batch/${t.batch_id}`, { method: 'PATCH', body: { title: t.title, dueDate: t.due_date, dueTime: t.due_time, priority: t.priority, description: t.description } }); toast.ok(`${r.updated}건에 적용했습니다`); reload(); broadcastRefresh(); } catch (e: any) { toast.error(e.message); } }}>
                같은 묶음 모두에 적용 (요청자)</button>
            )}
          </section>
        )}

        <div className={cx('flex flex-col gap-6', wide && 'lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-x-6')}>
        <section className={cx(wide && 'lg:col-start-1 lg:row-start-1')} data-testid="desc-section">
          {t.sales_ref?.bidInfo && salesOn && <BidInfoBox info={t.sales_ref.bidInfo} />}{/* 335차: 공고 업무 고정 칸(세대수·입찰 마감·현장설명회) */}
          <h2 className="mb-1.5 text-sm font-semibold">설명</h2>
          {desc === null ? (
            <div className="max-h-[min(50vh,560px)] min-h-[56px] cursor-text overflow-y-auto overscroll-contain rounded-card border border-line bg-slate-50/70 px-3 py-2.5 text-sm leading-relaxed hover:border-slate-300" onClick={(e) => { descH.current = e.currentTarget.offsetHeight; descAt.current = clickedAt(e, t.description ?? ''); descSent.current = t.description; descRef.current = t.description ?? ''; setDesc(t.description ?? ''); }} data-testid="desc-view">
              {t.description ? <RichText text={t.description} /> : <span className="text-ink-3">업무 내용·기준·참고 링크를 적어 주세요 (**굵게**, 링크 자동 연결)</span>}
            </div>
          ) : (
            <DescEditor initial={desc} minH={Math.max(descH.current, 144)} at={descAt.current} live={descRef} onSave={saveDesc} onDone={closeDesc} />
          )}
        </section>

        {/* 대표 12/17 '설명과 댓글로 업무를 주고받기 어려움': 댓글을 설명 바로 아래로 — 목록은 일정 높이를 넘으면 칸 안에서 스크롤(새 댓글이 보이게 맨 아래부터) */}
        <section id="comments" className={cx('scroll-mt-20 rounded-card border border-line bg-white p-3', wide && 'lg:col-start-1 lg:row-start-2')} data-testid="comments-section">
          <div className="mb-3 flex items-center gap-4 text-sm font-semibold" role="tablist">
            <button role="tab" aria-selected={tab === 'comments'} onClick={() => setTab('comments')} className={cx('border-b-2 pb-1', tab === 'comments' ? 'border-brand-600 text-ink' : 'border-transparent text-ink-3')}>댓글 {data.comments.length > 0 && data.comments.length}</button>
            <button role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')} className={cx('border-b-2 pb-1', tab === 'history' ? 'border-brand-600 text-ink' : 'border-transparent text-ink-3')}>변경 이력</button>
          </div>
          <ul ref={commentsBox} onScroll={(e) => setOlderC(e.currentTarget.scrollTop > 4)} className={cx('max-h-[min(55vh,520px)] space-y-4 overflow-y-auto overscroll-contain pr-1', olderC && '[mask-image:linear-gradient(to_bottom,transparent_0,black_36px)]', tab === 'history' && 'hidden')} data-testid="comments">
            {/* V13 8번: 댓글 + 들여쓴 답글(1단계) */}
            {comments.filter((c: any) => !c.parent_id).map((c: any) => (
              <CommentThread key={c.id} c={c} replies={comments.filter((r: any) => r.parent_id === c.id)} taskId={id} meId={user.id}
                mentionable={mentionable.data?.users ?? []} onChange={() => { reload(); broadcastRefresh(); }} />))}
            {!data.comments.length && tab === 'comments' && <li className="text-xs text-ink-3">아직 댓글이 없습니다. 진행 상황이나 질문을 남겨 주세요.</li>}
          </ul>
          <ul className={cx('max-h-[min(55vh,520px)] space-y-1.5 overflow-y-auto overscroll-contain pr-1 text-xs text-ink-2', tab !== 'history' && 'hidden')} data-testid="history">
            {data.history.map((h: any) => (
              <li key={h.id} className="flex gap-2">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-slate-300" />
                <span><HistLine h={h} userName={userName} /></span>
              </li>
            ))}
            <li className="pt-1 text-ink-3">작성: {t.created_by_name} · {fmtDateTime(t.created_at)}</li>
          </ul>
          {/* V12 9번: 댓글 칸에 파일을 끌어 놓으면 이 업무에 첨부 */}
          <DropZone onFiles={async (f) => { await uploadTaskFiles(Array.from(f), { taskId: id }, setCprog); reload(); broadcastRefresh(); }} label="놓으면 이 업무에 첨부됩니다" testid="comment-drop">
          {commentForm}
          <UploadProgress items={cprog} />
          </DropZone>
        </section>

        {/* V13 11-1: 설명 바로 아래 체크리스트·하위 업무. 둘 다 비어 있으면 한 줄만 */}
        <div className={cx('min-w-0 space-y-6', wide && 'lg:col-start-1 lg:row-start-3')} data-testid="plan-area">
        {planEmpty ? (
          <div className="flex flex-wrap gap-2" data-testid="plan-empty">
            <button type="button" className="rounded-input border border-dashed border-line px-3 py-2 text-sm text-ink-2 hover:border-slate-400 hover:text-ink" onClick={() => setPlanOpen('check')}>＋ 단계 추가 <span className="text-xs text-ink-3">(체크리스트)</span></button>
            <button type="button" className="rounded-input border border-dashed border-line px-3 py-2 text-sm text-ink-2 hover:border-slate-400 hover:text-ink" onClick={() => setPlanOpen('sub')}>＋ 하위 업무 나눠 맡기기</button>
          </div>
        ) : <>
        <section data-testid="checklist-section">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><FoldBtn open={!fold.check} onClick={() => toggleFold('check')} label="체크리스트" />{data.checklist.length > 0 && <span className="text-xs font-medium text-ink-2 tabular-nums">{checkDone}/{data.checklist.length}</span>}
            <HelpTip testid="help-checklist">이 업무를 하는 사람이 따라갈 단계입니다. 항목마다 담당자를 정할 수 있고, 내 몫은 &ldquo;내 업무&rdquo;에 보입니다.</HelpTip></h2>
          {!fold.check && <>
          {data.checklist.length > 0 && <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-green-500 transition-all" style={{ width: `${(checkDone / data.checklist.length) * 100}%` }} /></div>}
          <ul className="space-y-0.5" data-testid="checklist">
            {data.checklist.map((c: any) => (
              <li key={c.id} className="group flex items-center gap-2.5 rounded-input px-1 py-1 text-sm hover:bg-slate-50">
                <input type="checkbox" className="size-4 accent-green-600" checked={c.done} aria-label={c.text} onChange={async (e) => {
                  // 바로 체크 표시(서버 응답 기다리지 않음), 실패하면 되돌림 — 스크롤·포커스는 그대로
                  const done = e.target.checked;
                  setData((d: any) => d && { ...d, checklist: d.checklist.map((x: any) => (x.id === c.id ? { ...x, done } : x)) });
                  try { await api(`/api/checklist/${c.id}`, { method: 'PATCH', body: { done } }); } catch (er: any) { toast.error(er.message); }
                  reload();
                }} />
                <span className={cx('min-w-0 flex-1 break-words', (c.done || c.skipped_at) && 'text-ink-3 line-through', !c.done && !c.skipped_at && itemOwner(c) === user.id && multiAssignee && 'font-semibold')}>{c.text}{c.skipped_at && !c.done && <span className="ml-1 rounded bg-slate-100 px-1 text-[12px] font-medium text-ink-3" data-testid="checklist-skipped">건너뜀(공고 취소)</span>}{!c.done && c.assignee_id === user.id && multiAssignee && <span className="ml-1 rounded bg-amber-100 px-1 text-[12px] font-semibold text-amber-800">내 몫</span>}</span>
                {/* 대표 검수 10/20: 항목마다 붙던 '미팅 일정 만들기' 버튼 제거(글자 깨짐·아래 큰 [미팅 일정] 버튼과 중복) · 담당 칩은 담당 여럿일 때만, 이미 다른 사람이 지정된 항목은 이름만 */}
                {multiAssignee && perms.edit ? <UserSelect className="h-7 w-auto max-w-[7.5rem] rounded-full border border-line bg-white px-1.5 text-[12px] text-ink-2" placeholder="담당 없음" value={c.assignee_id}
                  ariaLabel={`${c.text} 담당`} onChange={async (v) => { await api(`/api/checklist/${c.id}`, { method: 'PATCH', body: { assigneeId: v } }).catch((er) => toast.error(er.message)); reload(); broadcastRefresh(); }} />
                  : c.assignee_name && (multiAssignee || c.assignee_id !== t.assignee_id) && <span className="shrink-0 text-[12px] text-ink-3" data-testid="checklist-assignee-name">{c.assignee_name}</span>}
                <button className="rounded p-0.5 text-ink-3 opacity-0 hover:text-red-600 group-hover:opacity-100 focus:opacity-100" onClick={async () => { await api(`/api/checklist/${c.id}`, { method: 'DELETE' }); reload(); }} aria-label="항목 삭제"><X className="size-3.5" /></button>
              </li>
            ))}
          </ul>
          <form className="mt-1.5 flex gap-1.5" onSubmit={async (e) => { e.preventDefault(); if (!newItem.trim()) return; await api(`/api/tasks/${id}/checklist`, { body: { text: newItem, assigneeId: multiAssignee ? itemAssignee : (t.assignee_id ?? null) } }).catch((er) => toast.error(er.message)); setNewItem(''); reload(); }}>
            <input autoFocus={planOpen === 'check'} className={cx(inputCls, 'h-8 min-w-0 flex-1')} placeholder="+ 단계 추가" value={newItem} onChange={(e) => setNewItem(e.target.value)} aria-label="체크리스트 항목 추가" />
            {multiAssignee && <UserSelect className="h-8 w-auto max-w-[8rem] rounded-input border border-line bg-white px-1.5 text-xs" placeholder="담당(선택)" value={itemAssignee} onChange={setItemAssignee} ariaLabel="새 항목 담당" />}
            <Button size="sm" variant="secondary">추가</Button>
          </form>
          </>}
        </section>

        <section>
          <div className="mb-1.5 flex items-center justify-between"><h2 className="flex items-center gap-2 text-sm font-semibold"><FoldBtn open={!fold.sub} onClick={() => toggleFold('sub')} label="하위 업무" />{data.subtasks.length > 0 && <span className="text-xs font-medium text-ink-2 tabular-nums" data-testid="subtask-progress">{subDone}/{data.subtasks.length} 완료</span>}
            <HelpTip testid="help-subtasks">다른 사람에게 나눠 맡기거나 마감이 따로 있는 작은 업무입니다. 하위 업무마다 목록·알림·상태가 따로 생깁니다.</HelpTip></h2>
            <Button size="sm" variant="ghost" onClick={() => setSub(true)}><Plus />자세히 추가</Button></div>
          {data.subtasks.length > 0 && <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-accent-600 transition-all" style={{ width: `${(subDone / data.subtasks.length) * 100}%` }} /></div>}
          {/* 모든 하위 업무 완료 → 상위도 완료할지 안내 (상태를 바꿀 수 있는 사람에게만) */}
          {data.subtasks.length > 0 && subDone === data.subtasks.length && t.status !== 'done' && t.status !== 'review' && (t.assignee_id ?? t.created_by) === user.id && (
            <p className="mb-2 flex flex-wrap items-center gap-2 rounded-input bg-green-50 px-3 py-2 text-sm text-green-900" data-testid="subtasks-all-done">
              <CircleCheck className="size-4 shrink-0" />하위 업무가 모두 끝났습니다 — 이 업무도 완료할까요?
              {primary && <Button size="sm" onClick={primary.run}>{primary.label}</Button>}
            </p>
          )}
          <ul className={cx('divide-y divide-line rounded-input border border-line', fold.sub && 'hidden')}>
            {data.subtasks.map((s: any) => (
              <li key={s.id} className="flex items-center gap-2.5 px-3 py-2 text-sm">
                <StatusBadge status={s.status} />
                <Link replace href={`/tasks/${s.id}`} className="flex-1 truncate hover:underline">{s.title}</Link>
                <DueChip due={s.due_date} status={s.status} />
                <Avatar id={s.assignee_id} name={s.assignee_name} size={22} />
              </li>
            ))}
            {!data.subtasks.length && <li className="px-3 py-2.5 text-xs text-ink-3">하위 업무가 없습니다</li>}
          </ul>
          {/* 한 줄 추가: 제목 + 담당·마감 칩 */}
          <form className="mt-1.5 flex flex-wrap items-center gap-1.5" data-testid="subtask-add" onSubmit={async (e) => {
            e.preventDefault(); if (!subTitle.trim()) return;
            try {
              await api('/api/tasks', { body: { title: subTitle.trim(), parentId: id, assigneeId: subAssignee ?? t.assignee_id ?? undefined, dueDate: subDue || undefined, approvalRequired: false } });
              setSubTitle(''); setSubDue(''); reload(); broadcastRefresh();
            } catch (er: any) { toast.error(er.message); }
          }}>
            <input className={cx(inputCls, 'h-8 min-w-0 flex-1 basis-40')} autoFocus={planOpen === 'sub'} placeholder="+ 하위 업무 추가 (담당·마감 지정)" value={subTitle} onChange={(e) => setSubTitle(e.target.value)} aria-label="하위 업무 제목" />
            <UserSelect className="h-8 w-auto max-w-[9rem] rounded-full border border-line bg-white px-2 text-xs" value={subAssignee ?? t.assignee_id} onChange={(v) => setSubAssignee(v)} />
            <input type="date" className="h-8 rounded-full border border-line bg-white px-2 text-xs" value={subDue} onChange={(e) => setSubDue(e.target.value)} aria-label="하위 업무 마감" />
            <Button size="sm" variant="secondary" disabled={!subTitle.trim()}>추가</Button>
          </form>
          {data.dependencies.length > 0 && <>
          <div className="mt-4 mb-1.5 flex items-center justify-between"><h2 className="text-sm font-semibold">선행 업무</h2><Button size="sm" variant="ghost" onClick={() => setDepOpen(true)}>편집</Button></div>
          <ul className="space-y-1 text-sm">
            {data.dependencies.map((d: any) => (
              <li key={d.id} className="flex items-center gap-2"><StatusBadge status={d.status} />{d.hidden
                ? <span className="text-ink-3" data-testid="dep-hidden">볼 권한이 없는 업무</span>
                : <Link replace className="hover:underline" href={`/tasks/${d.id}`}>{d.title}</Link>}</li>
            ))}
            {!data.dependencies.length && <li className="text-xs text-ink-3">없음 — 선행 업무가 끝나야 완료할 수 있게 하려면 추가하세요</li>}
          </ul>
          </>}
        </section>

        </>}
        {/* 대표 #794: 같이 받은 업무의 체크리스트 — 담당자별 칸, 보기만(체크는 각자 자기 업무에서) */}
        {data.batchChecklist?.length > 0 && <MateChecklists items={data.batchChecklist} />}
        </div>
        {/* V13 11번: PC 는 오른쪽 320px 고정 열, 휴대폰·좁은 패널은 "세부 정보" 요약 한 줄(누르면 펼침) */}
        <aside className={cx('relative z-10 min-w-0', wide && 'lg:sticky lg:top-16 lg:col-start-2 lg:row-span-5 lg:row-start-1 lg:self-start lg:rounded-card lg:border lg:border-line lg:p-2')} aria-label="세부 정보" data-testid="detail-aside">
          <button type="button" onClick={() => setDetails((v) => !v)} aria-expanded={details} data-testid="details-toggle"
            className={cx('flex w-full items-center gap-2 rounded-input border border-line bg-white px-3 py-2 text-left text-sm', wide && 'lg:hidden', details && 'mb-1')}>
            <span className="shrink-0 font-semibold">세부 정보</span>
            {/* 검수(10/16): 머리 요약 칩(담당·마감)과 같은 내용을 반복하던 이모지 줄 대신 무엇이 있는지만 */}
            <span className="min-w-0 flex-1 truncate text-xs text-ink-3">담당·요청·마감·알림·반복</span>
            <ChevronRight className={cx('size-4 shrink-0 transition-transform', details && 'rotate-90')} />
          </button>
          <div className={cx(!details && 'hidden', wide && 'lg:block')}>
        {data.handoff && (
          <section className="rounded-card border border-sky-200 bg-sky-50 p-3 text-sm" data-testid="handoff-pending">
            <p className="font-semibold text-sky-900">담당 넘기기 요청: {data.handoff.from_name} → {data.handoff.to_name}</p>
            {data.handoff.note && <p className="mt-0.5 text-sky-900">“{data.handoff.note}”</p>}
            {data.handoff.canDecide ? (
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={async () => { try { await api(`/api/tasks/${id}/handoff/${data.handoff.id}`, { body: { approve: true } }); toast.ok('넘기기를 승인했습니다'); reload(); broadcastRefresh(); } catch (e: any) { toast.error(e.message); } }}>승인</Button>
                <Button size="sm" variant="secondary" onClick={async () => { try { await api(`/api/tasks/${id}/handoff/${data.handoff.id}`, { body: { approve: false } }); reload(); } catch (e: any) { toast.error(e.message); } }}>거절</Button>
              </div>
            ) : <p className="mt-1 text-xs text-sky-800">요청자의 승인을 기다리는 중입니다</p>}
          </section>
        )}
        {/* 속성 */}
          <section className={cx('grid grid-cols-1 border-y border-line', wide && 'lg:border-y-0')} aria-label="업무 속성">
            {/* 대표 10/24 #475 후속 '담당자 칸 하나에 담당 직원을 모두 나란히': 첫 담당자·함께 맡은 사람 구분 없이 같은 칩 — 추가·빼기는 요청자·관리자,
                담당자 본인(재배정 권한 없음)은 [다른 사람에게 넘기기](요청자 승인). 담당자가 여럿이면 각자 [내 몫 완료] → 모두 끝나면 업무 완료 */}
            <Prop icon={UserRound} label="담당자" hint={multi ? '각자 완료 · 모두 끝나면 완료' : undefined} asDiv>
              <Assignees t={t} canEdit={!!perms.coAssign} onPatch={patch}
                onAdded={(v) => { if (v !== user.id && t.due_date) warnAway(v, t.due_date, taskPeople.find((x) => x.id === v)?.name ?? '담당자'); }}
                extra={!perms.coAssign && perms.handoff && t.assignee_id === user.id ? <UserSelect className={ghostCls} value={null} placeholder="다른 사람에게 넘기기" ariaLabel="다른 사람에게 넘기기" onChange={async (v) => {
                    if (!v || v === t.assignee_id) return;
                    const note = prompt(`${dir.users.find((x) => x.id === v)?.name ?? ''}님에게 넘기기를 요청자에게 요청할까요? (사유, 선택)`);
                    if (note === null) return;
                    try { await api(`/api/tasks/${id}/handoff`, { body: { toUserId: v, note: note || undefined } }); toast.ok('요청자에게 넘기기 요청을 보냈습니다'); reload(); } catch (e: any) { toast.error(e.message); }
                  }} /> : null} />
            </Prop>
            {/* R-15 6번: 1명 배정 뒤에도 협업자 추가 */}
            <Prop icon={Users} label="협업자" hint="보기·댓글 알림만" asDiv><MultiUserSelect value={data.collaborators.map((c: any) => c.id)} onChange={(v) => patch({ collaboratorIds: v })} /></Prop>
            {/* P2 조직 개편(대표 10/26): 부서 간 협업 — 붙이면 그 부서(팀)와 위 단위가 같이 봄. 바꾸기는 요청자·담당자 */}
            {(t.team_id || data.collabTeams?.length > 0 || data.orgHasTeams) && <Prop icon={Building2} label="함께하는 부서" hint="그 부서와 위 단위도 이 업무를 봅니다" asDiv>
              <CollabTeams value={data.collabTeams ?? []} ownerTeamId={t.team_id ?? null} canEdit={!!perms.edit} onChange={(ids) => patch({ collabTeamIds: ids }, '함께하는 부서를 바꿨습니다')} /></Prop>}
            {/* #1129 공개 범위: 회사 설정(자료실 › 공개 방식) 따름 / 회사 전체 / 이 부서·팀만 — 바꾸기는 요청자·담당자·대표·관리자 · #184 회사 설정이 '직원은 자기 부서·팀만'이면 칸을 내지 않음(회사 공유 길이 닫혀 있음) */}
            {!data.orgOwnOnly && <Prop icon={Globe2} label="공개 범위" hint="이 업무를 볼 수 있는 범위" asDiv><span className="pl-1"><ItemShareSelect url={`/api/tasks/${t.id}/share`} value={t.share ?? null} disabled={!perms.edit && !['owner', 'admin'].includes(user.role)} testid="detail-share" /></span></Prop>}
            <Prop icon={Megaphone} label="요청자">
              <span className="flex pl-2 items-center gap-1.5" data-testid="detail-requester"><Avatar id={t.requested_by} name={t.requested_by_name} size={22} /><UserSelect className={ghostCls} value={t.requested_by} onChange={(v) => patch({ requestedById: v })} /></span>
            </Prop>
            {/* 대표 12/04 결정 2): 업무별 '검토 필수' — 요청자(없으면 만든 사람)·관리자가 켜고 끔. 켜면 담당자의 [완료]가 요청자 검토 요청으로 간다. 결재선 업무는 결재로 가므로 칸 없음 */}
            {!t.approval_line_id && (canSetReview || t.review_required) && (
              <Prop icon={ShieldCheck} label="검토 필수" hint={t.review_required ? '완료 전 요청자 확인' : '켜면 완료 전 요청자 확인'} asDiv>
                <span className="flex items-center gap-2 pl-2" data-testid="detail-review-required">
                  {canSetReview
                    ? <button type="button" role="switch" aria-checked={!!t.review_required} aria-label={`검토 필수 ${t.review_required ? '끄기' : '켜기'}`} data-testid="review-required-toggle"
                        className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', t.review_required ? 'bg-brand-600' : 'bg-slate-300')}
                        onClick={() => patch({ reviewRequired: !t.review_required }, t.review_required ? '검토 필수를 껐습니다 — 담당자가 바로 완료할 수 있어요' : '검토 필수를 켰습니다 — 담당자의 완료는 요청자 확인 뒤에 끝납니다')}>
                        <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition-all', t.review_required ? 'left-[22px]' : 'left-0.5')} /></button>
                    : null}
                  <span className="text-[13px] text-ink-2" data-testid="review-required-state">{t.review_required ? '켜짐' : '꺼짐'}</span>
                </span>
              </Prop>
            )}
            <Prop icon={CalendarDays} label="마감일">
              {/* 값이 없으면 "마감일 없음" 칩 하나, 누르면 빠른 선택·달력. 시각은 날짜를 정한 뒤에만 */}
              <span className="flex pl-2 flex-wrap items-center gap-1.5" data-testid="detail-due" data-value={t.due_date ?? ''}>
                <DuePicker value={t.due_date} status={t.status} label="마감일" emptyText="마감일 없음" onExtend={extRole ? () => setExt(null) : undefined} extendLabel="마감 연장"
                  onChange={(v) => ((extRole === 'request' && t.due_date && (!v || v > t.due_date)) || (dueViaDialog && t.due_date && v && v !== t.due_date) ? setExt(v) : patch({ dueDate: v, ...(v ? {} : { dueTime: null }) }))} />
                {t.due_date && (
                  <TimePick className="h-8 rounded-input border border-line bg-white px-1.5 text-sm text-ink-2 hover:border-slate-300" value={t.due_time?.slice(0, 5) ?? ''} onChange={async (v) => { if (await patch({ dueTime: v })) lateTimeHint(); }} ariaLabel="마감 시각" emptyLabel="시각 없음" />
                )}
                {data.risk?.risk && <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700"><AlertTriangle className="size-3.5" />마감 위험</span>}
              </span>
            </Prop>
            {/* R-15 4번: 담당자의 처리 속도로 예상 처리 기간 */}
            {showSpeed && t.status !== 'done' && <p className="px-2 pb-1 text-xs text-ink-3" data-testid="speed-detail">예상 처리 기간: {t.assignee_name}님은 보통 {data.speed.median_days}일(최근 90일 {data.speed.done}건{data.speed.late_rate != null ? ` · 지연 ${data.speed.late_rate}%` : ''})</p>}
            <Prop icon={Bell} label="미리 알림" asDiv><span className="pl-1" data-testid="detail-remind"><BellChip value={t.reminder_minutes ?? null} onChange={(v) => patch({ reminderMinutes: v })} /><span className="ml-1 text-xs text-ink-3">{t.reminder_minutes?.length ? '' : t.due_time ? '기본(설정의 업무 알림)' : '기본(마감일 09시)'}</span>
              {/* 로컬 10/20(대표): 마감 알림을 알람처럼(전체 화면·소리·[해제]) — 기본값은 설정(높음·긴급은 켬) */}
              {perms.edit && <select className="ml-2 rounded-full border border-line bg-white px-1.5 py-0.5 text-[12px] text-ink-2" value={t.alarm === true ? 'on' : t.alarm === false ? 'off' : 'default'} onChange={(e) => patch({ alarm: e.target.value === 'on' ? true : e.target.value === 'off' ? false : null })} aria-label="알람처럼 울리기" data-testid="task-alarm">
                <option value="default">알람 기본{(t.priority === 'high' || t.priority === 'urgent') ? '(중요 → 켬)' : ''}</option><option value="on">알람처럼 울림</option><option value="off">알람 끔</option></select>}</span></Prop>
            {/* 대표 11/18: 검토는 담당자가 필요할 때 요청하는 것 — 완료의 조건으로 두지 않음. 요청자가 켜던 '검토 필수' 칸(#410 ②③)은 뺌 */}
            {/* R-15 5번: 우선순위는 마감일·미리 알림과 같은 묶음 */}
            <Prop icon={Flag} label="우선순위">
              <select className={ghostCls} value={t.priority} onChange={(e) => patch({ priority: e.target.value })} aria-label="우선순위">
                {Object.entries(PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Prop>
            <Prop icon={Repeat} label="반복" asDiv><div className="w-full [&_select]:border-transparent [&_select]:bg-transparent hover:[&_select]:border-line" data-testid="detail-repeat">{t.due_date || t.recurrence_rule ? <RecurSelect value={t.recurrence_rule} onChange={(v) => patch({ recurrenceRule: v })} anchorDate={t.due_date} /> : <span className="px-2 text-xs text-ink-3">마감일을 정하면 반복할 수 있습니다</span>}</div></Prop>
          </section>
          {/* 프로젝트에 사용자 지정 필드를 만들어 둔 경우에만 그 값 입력칸 */}
          {(data.fields ?? []).length > 0 && (
            <section className="mt-1 grid grid-cols-1 gap-y-0.5" aria-label="추가 필드">
              {(data.fields ?? []).map((f: any) => <CustomField key={f.id} f={f} value={t.fields?.[f.id]} onSave={(v) => setField(f.id, v)} />)}
            </section>
          )}
          {/* V14 27번: 기타 세부 정보(프로젝트·섹션·팀·태그·캘린더 표시·사용자 필드·결재선·예상 소요·유형·사진 필수 등)는 화면에서 뺌 — 데이터는 그대로 */}
          </div>
        </aside>
        {/* R-15 2번 · 검수 5: 첨부는 세부 정보 다음(휴대폰 순서: 설명 → 체크리스트·하위 → 세부 정보 → 첨부 → 댓글) */}
        <section id="attach-section" className={cx('min-w-0 scroll-mt-20', data.attachments.length > 0 && '-mx-2 rounded-card bg-sky-50/60 px-2 py-2', wide && 'lg:col-start-1 lg:row-start-4')} data-testid="attach-section">
          {/* V35 1: 접혀 있어도 머리에 파란 배지 + 파일 종류 색 아이콘 3개까지 */}
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><FoldBtn open={!fold.att} onClick={() => toggleFold('att')} label="자료·첨부" />{data.attachments.length > 0 && <>
            <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-600 px-1.5 text-[12px] font-bold tabular-nums text-white" data-testid="att-count"><Paperclip className="size-3" />{data.attachments.length}</span>
            <span className="flex gap-0.5">{data.attachments.slice(0, 3).map((a: any) => <FileKindIcon key={a.id} a={a} small />)}</span>
            <span className="truncate text-xs font-medium text-sky-800" data-testid="att-kinds">{attKindSummary(data.attachments)}</span>{/* 330차: 'HWP 2 · PDF 1' */}
          </>}</h2>
          {!fold.att && <Attachments items={data.attachments} taskId={id} canEdit={perms.edit} onChange={reload} meId={user.id} />}
          {/* 대표 #794: 같이 받은 업무(각자 1건씩)에 다른 담당자가 올린 첨부 — 보기·내려받기 */}
          {!fold.att && data.batchAttachments?.length > 0 && (
            <div className="mt-3 rounded-card border border-violet-200 bg-white/70 p-2" data-testid="mate-attachments">
              <p className="mb-1.5 text-xs font-semibold text-violet-900">함께 담당자 첨부 <span className="tabular-nums">{data.batchAttachments.length}</span></p>
              <Attachments items={data.batchAttachments} canEdit={false} readOnly onChange={reload} meId={user.id} />
            </div>
          )}
          {!fold.att && salesOn && <SourceFilesButton taskId={id} t={t} attachments={data.attachments} onDone={reload} />}
          {!fold.att && <WhenNear>{/* #292 보조 칸은 조금 뒤에(업무 열 때 한꺼번에 몰리는 요청 나눔) — 초안이 오면 바로 */}<TaskMail taskId={id} onChange={reload} draft={mailDraft} onDraftUsed={() => setMailDraft(null)} /></WhenNear>}
          {/* V28-1 이 업무의 AI 비서 — 자료·첨부 바로 아래(초안 → 메일·문자 시안 창). 대표 12/31 'AI 대화 기본 꺼짐': 이 칸과 ⋯ 메뉴는 회사 스위치(aiChat) — 메일 칸의 [AI 초안]은 그대로 */}
          {features.aiChat && menus?.assistant !== 'none' && (
            <div ref={assistRef} className="mt-4 scroll-mt-20" data-testid="assist-section">
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><FoldBtn open={!fold.ai} onClick={() => toggleFold('ai')} label="이 업무의 AI 비서" /></h2>
              {!fold.ai && <WhenNear><TaskAssist taskId={id} onDraft={(d) => { if (fold.att) toggleFold('att'); setMailDraft(d); }} /></WhenNear>}
            </div>
          )}
        </section>
        <div className={cx('min-w-0 space-y-6', wide && 'lg:col-start-1 lg:row-start-5')}>
        {/* V37 8: 업무에 장소 칸 대신 장소 있는 미팅 일정 */}
        {perms.edit && t.status !== 'done' && <button type="button" onClick={() => setMeetOpen(true)} className="inline-flex min-h-9 items-center gap-1.5 rounded-input bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-rose-700" data-testid="meeting-open"><MapPin className="size-4" />미팅 일정 만들기</button>}
        {meetOpen && <MeetingDialog taskId={id} title={t.title} defaultDate={t.due_date} onClose={() => setMeetOpen(false)} onDone={() => { reload(); events.reload?.(); }} />}
        {/* V14 27번: 연결 일정은 있을 때만 한 줄씩 (실행 시간 배정은 ⋯ 메뉴) */}
        {(events.data?.events.length ?? 0) > 0 && (
        <section data-testid="linked-events">
          <ul className="space-y-1">
            {events.data!.events.map((e: any) => (
              <li key={e.id}>
                <Link href={`/calendar?event=${e.id}`} className="flex items-center gap-2 rounded-input px-1 py-1 text-sm text-ink-2 hover:bg-slate-50">
                  <CalendarRange className="size-4 shrink-0 text-ink-3" aria-label="연결 일정" />
                  <span className="min-w-0 flex-1 truncate">{e.title.replace(/^(\[(업무|업무 시간)\]\s*)+/, '')}</span>
                  <span className="shrink-0 text-xs tabular-nums">{fmtTimeRange(e.occurrence_start ?? e.start_at, e.occurrence_start ? new Date(new Date(e.occurrence_start).getTime() + (new Date(e.end_at).getTime() - new Date(e.start_at).getTime())) : e.end_at, { allDay: e.all_day })}{e.rrule && !e.occurrence_start ? ' · 반복' : ''}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        )}

        </div>
        </div>
      </div>

      <QuickAddTask open={sub} onClose={() => setSub(false)} defaults={{ parentId: id, dueDate: t.due_date && t.due_date >= todayStr() ? t.due_date : undefined /* 대표 12/23: 하위 업무 마감 기본 = 상위 업무 마감(오늘 이후일 때), 마감 없음·이미 지남이면 오늘 */, assigneeId: t.assignee_id ?? undefined }} onCreated={() => reload()} />
      <TimeBlockModal open={blockOpen} onClose={() => setBlockOpen(false)} task={t} onDone={() => { reload(); events.reload(); }} />
      <DepsModal open={depOpen} onClose={() => setDepOpen(false)} taskId={id} current={data.dependencies.map((d: any) => d.id)} onSave={(ids) => { patch({ dependsOn: ids }); setDepOpen(false); }} />
      <TaskDeleteDialog open={delOpen} onClose={() => setDelOpen(false)} taskId={id} title={t.title}
        batch={t.batch_id && (t.batch?.total ?? 0) > 1 ? { id: t.batch_id, total: t.batch.total, canAll: t.requested_by === user.id || t.created_by === user.id } : null}
        onDeleted={() => { if (onClose) onClose(); else closePage(); }} />
      <MergeModal open={mergeOpen} onClose={() => setMergeOpen(false)} taskId={id} title={t.title} onMerged={(into) => { broadcastRefresh(); go(into); }} />
    </div>
  );
}

/** V14 19번 ⑤ 섹션 제목 = 접기 버튼 */
function FoldBtn({ open, onClick, label }: { open: boolean; onClick: () => void; label: string }) {
  return <button type="button" onClick={onClick} aria-expanded={open} className="inline-flex items-center gap-1 hover:text-ink-2"><ChevronRight className={cx('size-4 text-ink-3 transition-transform', open && 'rotate-90')} />{label}</button>;
}
/** V14 19번 ⑧ 마감 D-day 색: 지남 빨강 · 오늘 주황 · 3일 안 노랑 · 그 뒤 회색 */
function DdayChip({ due, time, status }: { due: string | null; time: string | null; status: string }) {
  if (!due) return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-ink-3">마감 없음</span>;
  const d = Math.round((new Date(due + 'T00:00:00Z').getTime() - new Date(todayStr() + 'T00:00:00Z').getTime()) / 86400000);
  // 349차(대표 #929): 목록 칩과 같은 순서 — 날짜(숫자) → 시간 → D-n(오늘 D-day) · 지남 '· n일 지남' · 완료는 날짜만
  const label = status === 'done' ? null : d === 0 ? 'D-day' : d > 0 ? `D-${d}` : `${-d}일 지남`;
  const cls = status === 'done' ? 'bg-slate-100 text-ink-3' : d < 0 ? 'bg-red-100 text-red-700' : d === 0 ? 'bg-orange-100 text-orange-700' : d <= 3 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-ink-2';
  return <span className={cx('inline-flex h-6 items-center rounded-full px-2 font-semibold tabular-nums', cls)} data-testid="dday">{fmtNum(due)}{time ? ' ' + time.slice(0, 5) : ''}{label ? (d < 0 ? ` · ${label}` : ` ${label}`) : ''}</span>;
}
function HistLine({ h, userName }: { h: any; userName: (id: string | null) => string }) {
  return <>
    <span className="text-ink-3">{fmtDateTime(h.created_at)}</span> · <b className="text-ink">{h.actor_name ?? '시스템'}</b> · {ACTION_LABEL[h.action] ?? h.action}
    {h.action !== 'created' && Object.entries(h.changes ?? {}).filter(([k, v]: any) => FIELD_LABEL[k] && v && typeof v === 'object' && 'to' in v).map(([k, v]: any) => (
      <span key={k} className="ml-1">[{FIELD_LABEL[k]}: {fmtVal(k, v?.from, userName)} → {fmtVal(k, v?.to, userName)}]</span>
    ))}
    {h.changes?.note && <span className="ml-1">“{h.changes.note}”</span>}
    {['mail_queued', 'mail_sent', 'mail_failed'].includes(h.action) && <span className="ml-1">“{h.changes?.subject}” → {(h.changes?.to ?? []).join(', ')}{h.changes?.error ? ` (${h.changes.error})` : ''}</span>}
    {['share_created', 'share_opened'].includes(h.action) && <span className="ml-1">{(h.changes?.files ?? []).join(', ')}</span>}
    {h.action === 'sms_sent' && h.changes?.files?.length > 0 && <span className="ml-1" data-testid="hist-sms-files">· 첨부 {(h.changes.files as string[]).join(', ')}</span>}
    {h.action === 'file_edited' && <span className="ml-1">{h.changes?.name} v{h.changes?.version}</span>}
    {['assignee_added', 'assignee_removed'].includes(h.action) && <span className="ml-1" data-testid="hist-co">{(h.changes?.users ?? []).map(userName).join(', ')}</span>}
    {h.action === 'file_attached' && h.changes?.from === 'library' && <span className="ml-1 rounded bg-slate-100 px-1 text-[12px] text-ink-2">자료실에서</span>}
    {h.files?.length > 1 ? <span className="ml-1" data-testid="hist-files">{h.files.length}개 — {h.files.slice(0, 3).join(', ')}{h.files.length > 3 ? ` 외 ${h.files.length - 3}개` : ''}</span>
      : ['file_attached', 'file_opened_doc', 'file_downloaded', 'link_attached', 'attachment_removed', 'checklist_added', 'checklist_done', 'checklist_undone', 'checklist_removed'].includes(h.action) && <span className="ml-1">{h.changes?.name ?? h.changes?.title ?? h.changes?.text}</span>}
  </>;
}
const TASK_TYPE_LABEL: Record<string, string> = { normal: '일반', milestone: '마일스톤', approval: '결재', inspection: '점검' };
const ghostCls = 'h-8 w-full min-w-0 rounded-input border border-transparent bg-transparent px-2 text-sm text-ink transition-colors hover:border-line hover:bg-white focus:border-accent-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent-500/20 disabled:cursor-not-allowed disabled:text-ink-2 disabled:hover:border-transparent';

/** "라벨: 값" 한 줄. 라벨을 누르면 값으로 이동(접근성: label 로 연결) */
/** P2 조직 개편: 업무의 '함께하는 부서' 칩 + [부서 추가](부서 목록은 누를 때만 불러옴) */
function CollabTeams({ value, ownerTeamId, canEdit, onChange }: { value: { id: string; name: string; color: string }[]; ownerTeamId: string | null; canEdit: boolean; onChange: (ids: string[]) => void }) {
  const [adding, setAdding] = useState(false);
  const teams = useApi<{ teams: { id: string; path: string }[] }>(adding ? '/api/teams' : null);
  const ids = value.map((v) => v.id);
  const opts = (teams.data?.teams ?? []).filter((x) => x.id !== ownerTeamId && !ids.includes(x.id));
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5 pl-2" data-testid="collab-teams">
      {value.map((v) => <span key={v.id} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium" style={{ background: `${v.color}1a`, color: v.color }} data-testid="collab-team">{v.name}
        {canEdit && <button type="button" onClick={() => onChange(ids.filter((x) => x !== v.id))} aria-label={`${v.name} 빼기`} className="rounded-full hover:bg-black/5"><X className="size-3" /></button>}</span>)}
      {!value.length && !adding && <span className="text-xs text-ink-3">없음</span>}
      {canEdit && (adding
        ? <select autoFocus className="h-7 max-w-[14rem] rounded-input border border-line bg-white px-1.5 text-xs" value="" onChange={(e) => { if (e.target.value) onChange([...ids, e.target.value]); setAdding(false); }} onBlur={() => setAdding(false)} aria-label="함께하는 부서 추가" data-testid="collab-team-pick">
            <option value="">{teams.data ? (opts.length ? '부서·팀 고르기' : '더 붙일 부서·팀이 없습니다') : '불러오는 중…'}</option>
            {opts.map((x) => <option key={x.id} value={x.id}>{x.path}</option>)}
          </select>
        : <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-line px-2 py-0.5 text-xs text-ink-2 hover:border-slate-400" data-testid="collab-team-add"><Plus className="size-3" />부서 추가</button>)}
    </span>
  );
}

function Prop({ icon: Icon, label, children, asDiv, className, hint }: { icon: LucideIcon; label: string; children: React.ReactNode; asDiv?: boolean; className?: string; hint?: string }) {
  const head = <><Icon className="size-4 shrink-0 text-ink-3" />{label}</>;
  const inner = (
    <>
      {hint
        ? <span className="flex min-h-8 w-24 shrink-0 flex-col justify-center text-[13px] text-ink-2 sm:w-[120px]"><span className="flex items-center gap-1.5 whitespace-nowrap sm:gap-2">{head}</span><span className="pl-[22px] text-[12px] leading-tight text-ink-3 sm:pl-6" data-testid="prop-hint">{hint}</span></span>
        : <span className="flex min-h-8 w-24 shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] text-ink-2 sm:w-[120px] sm:gap-2">{head}</span>}
      <span className="flex min-h-8 min-w-0 flex-1 items-center">{children}</span>
    </>
  );
  return asDiv
    ? <div className={cx('flex min-h-12 items-center gap-2 border-b border-line py-1.5 last:border-b-0', className)} role="group" aria-label={label}>{inner}</div>
    : <label className={cx('flex min-h-12 items-center gap-2 border-b border-line py-1.5 last:border-b-0', className)}>{inner}</label>;
}
/** 상태 칩 하나: 누르면 할 일·진행 중·검토·보류·완료 중 선택 (배지·버튼·select 중복 정리) */
/** 진행 단계: 진행 전 → 진행 중 → (검토) → 완료. 현재 단계는 색으로 채우고, 지난 단계는 ✓. 누르면 그 단계로(완료·검토는 결재·사진 규칙을 따름) */
function StatusSteps({ status, reviewStep, reviewSkipped, canChange, canReopen, locked, finish, finishBlocked, onReview, onFinishInReview, onSet }: {
  status: TaskStatus; reviewStep: boolean; reviewSkipped?: boolean; canChange: boolean; canReopen: boolean; locked: string | null;
  finish: { label: string; run: () => void } | null; finishBlocked: string | null; onReview?: () => void; onFinishInReview?: () => void; onSet: (v: TaskStatus, msg?: string) => void;
}) {
  const order: TaskStatus[] = reviewStep ? ['todo', 'in_progress', 'review', 'done'] : ['todo', 'in_progress', 'done'];
  const label: Partial<Record<TaskStatus, string>> = { todo: '진행 전', in_progress: '진행 중', review: '검토', done: '완료' };
  const cur = status === 'on_hold' ? -1 : order.indexOf(status);
  const ON: Partial<Record<TaskStatus, string>> = { todo: 'bg-slate-600 text-white', in_progress: 'bg-blue-600 text-white', review: 'bg-amber-500 text-white', done: 'bg-green-600 text-white' };
  const goesToReview = !!finish && finish.label !== '완료'; // 검토 요청·결재 올리기
  function click(s: TaskStatus) {
    if (s === status) return;
    if (status === 'done') { if (!canReopen) return toast.info('다시 진행은 담당자·요청자만 할 수 있어요'); if (s === 'todo' || s === 'in_progress') return onSet(s, s === 'in_progress' ? '다시 진행 중으로 바꿨습니다' : '진행 전으로 바꿨습니다'); return; }
    // 대표 11/18(휴대폰 화면: 검토 중 업무의 [완료] 칸을 눌러도 잠김): 검토를 기다리는 담당자가 [완료] 칸을 누르면 바로 완료 — 검토는 완료의 조건이 아님
    if (status === 'review' && s === 'done' && onFinishInReview) return onFinishInReview();
    if (locked) return toast.info(locked);
    if (s === 'todo') return onSet('todo', '진행 전으로 바꿨습니다');
    if (s === 'in_progress') return onSet('in_progress', '시작했습니다');
    if (!finish) return;
    if (finishBlocked) return toast.error(finishBlocked);
    if (s === 'review') return goesToReview ? finish.run() : onReview ? onReview() : toast.info('검토 요청은 담당자가 요청자에게 보낼 때 씁니다');
    if (s === 'done') return goesToReview ? toast.info('결재선이 지정된 업무예요 — [검토]를 눌러 결재를 올려 주세요') : finish.run();
  }
  return (
    <div data-testid="status-chip" data-status={status}>
      <div className="grid overflow-hidden rounded-card border border-line" style={{ gridTemplateColumns: `repeat(${order.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label="진행 단계">
        {order.map((s, k) => {
          const isCur = k === cur, past = cur >= 0 && k < cur && !(s === 'review' && reviewSkipped);
          const finishSeg = (s === 'done' && !goesToReview) || (s === 'review' && goesToReview);
          return (
            <button key={s} type="button" role="radio" aria-checked={isCur} onClick={() => click(s)} data-testid={finishSeg && finish && status !== 'done' ? 'next-action' : `step-${s}`}
              title={isCur ? '지금 단계' : locked ?? undefined}
              className={cx('flex h-11 items-center justify-center gap-1 border-l border-line text-[15px] font-semibold first:border-l-0 transition-colors',
                isCur ? ON[s] : past ? 'bg-slate-50 text-ink-2' : 'bg-white text-ink-3 hover:bg-slate-50',
                !isCur && (locked && status !== 'done') && 'cursor-default')}>
              {past ? <Check className="size-4 text-green-600" aria-hidden /> : isCur ? <span className="size-2 rounded-full bg-white/90" aria-hidden /> : null}
              {s === 'review' && goesToReview && !isCur && !past ? finish!.label.replace('완료 → ', '') : s === 'review' && reviewSkipped ? '검토 생략' : label[s]}
              {locked && status !== 'done' && isCur && <LockIcon className="size-3.5 opacity-70" aria-hidden />}
            </button>
          );
        })}
      </div>
      {status === 'on_hold'
        ? <p className="mt-1.5 flex items-center gap-2 rounded-input bg-amber-50 px-3 py-1.5 text-sm text-amber-800" data-testid="on-hold">보류 중{canChange && <button type="button" className="font-semibold underline" onClick={() => onSet('in_progress', '다시 진행합니다')}>다시 진행</button>}</p>
        : canChange && status !== 'done' && status !== 'review' && <button type="button" className="mt-1 text-xs text-ink-3 underline" onClick={() => onSet('on_hold', '보류로 두었습니다')} data-testid="step-hold">보류로 두기</button>}
    </div>
  );
}

function MenuItem({ icon: Icon, children, onClick, danger, testid }: { icon: LucideIcon; children: React.ReactNode; onClick: () => void; danger?: boolean; testid?: string }) {
  return (
    <button role="menuitem" onClick={onClick} data-testid={testid} className={cx('flex w-full items-center gap-2.5 rounded-input px-2.5 py-2 text-left text-sm', danger ? 'text-red-600 hover:bg-red-50' : 'hover:bg-slate-50')}>
      <Icon className={cx('size-4', danger ? '' : 'text-ink-2')} />{children}
    </button>
  );
}
/** B-11 프로젝트 사용자 지정 필드 값 편집 */
function CustomField({ f, value, onSave }: { f: any; value: any; onSave: (v: any) => void }) {
  const { dir } = useSession();
  const icon = f.type === 'percent' ? Percent : f.type === 'number' ? Hash : f.type === 'date' ? CalendarDays : f.type === 'person' ? UserRound : f.type === 'select' ? ListFilter : Type;
  const opt = f.type === 'select' ? (f.options ?? []).find((o: any) => o.id === value) : null;
  return (
    <Prop icon={icon} label={f.name}>
      {f.type === 'select' ? (
        <span className="flex w-full items-center gap-1.5">
          {opt && <span className="size-2.5 shrink-0 rounded-full" style={{ background: opt.color }} />}
          <select className={ghostCls} value={value ?? ''} onChange={(e) => onSave(e.target.value || null)}>
            <option value="">—</option>{(f.options ?? []).map((o: any) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </span>
      ) : f.type === 'person' ? (
        <select className={ghostCls} value={value ?? ''} onChange={(e) => onSave(e.target.value || null)}>
          <option value="">—</option>{dir.users.map((u) => <option key={u.id} value={u.id}>{u.name}{u.title ? ` · ${u.title}` : ''}</option>)}
        </select>
      ) : f.type === 'date' ? (
        <input type="date" className={cx(ghostCls, '!w-[140px]')} value={value ?? ''} onChange={(e) => onSave(e.target.value || null)} />
      ) : (
        <span className="flex w-full items-center gap-1">
          <input className={ghostCls} type={f.type === 'text' ? 'text' : 'number'} step="any" defaultValue={value ?? ''} key={String(value ?? '')}
            min={f.type === 'percent' ? 0 : undefined} max={f.type === 'percent' ? 100 : undefined}
            onBlur={(e) => { const raw = e.target.value.trim(); const v = raw === '' ? null : f.type === 'text' ? raw : Number(raw); if (v !== (value ?? null)) onSave(v); }} />
          {f.type === 'percent' && <span className="text-sm text-ink-2">%</span>}
        </span>
      )}
    </Prop>
  );
}

/** B-13 중복 업무 통합: 이 업무의 댓글·첨부·하위 업무를 대상 업무로 옮기고 이 업무는 닫는다 */
function MergeModal({ open, onClose, taskId, title, onMerged }: { open: boolean; onClose: () => void; taskId: string; title: string; onMerged: (into: string) => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState('');
  useEffect(() => { if (open) { setQ(title.slice(0, 20)); setSel(''); } }, [open, title]);
  const list = useApi<{ tasks: any[] }>(open ? `/api/tasks?includeDone=1&limit=50${q ? `&q=${encodeURIComponent(q)}` : ''}` : null, [q]);
  async function go() {
    try { await api(`/api/tasks/${taskId}/merge`, { body: { intoId: sel } }); toast.ok('통합했습니다'); onClose(); onMerged(sel); } catch (e: any) { toast.error(e.message); }
  }
  return (
    <Modal open={open} onClose={onClose} title="중복 업무로 통합">
      <p className="mb-3 rounded-input bg-slate-50 p-3 text-sm text-ink-2">이 업무의 댓글·첨부·하위 업무·협업자를 선택한 업무로 옮기고, 이 업무는 목록에서 사라집니다(이력은 남습니다).</p>
      <input className={inputCls} placeholder="통합할 업무 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="통합 대상 검색" />
      <ul className="mt-2 max-h-72 divide-y divide-line overflow-y-auto">
        {list.data?.tasks.filter((x) => x.id !== taskId).map((x) => (
          <li key={x.id}>
            <label className="flex cursor-pointer items-center gap-2.5 px-1 py-2 text-sm hover:bg-slate-50">
              <input type="radio" name="merge" checked={sel === x.id} onChange={() => setSel(x.id)} />
              <span className="flex-1 truncate">{x.title}</span><span className="text-xs text-ink-2">{x.org_unit_name}</span><StatusBadge status={x.status} />
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>취소</Button><Button disabled={!sel} onClick={go}><Merge />통합</Button></div>
    </Modal>
  );
}

function fmtVal(k: string, v: any, userName: (id: string | null) => string) {
  if (v === null || v === undefined || v === '') return '없음';
  if (k === 'assigneeId' || k === 'requestedById') return userName(v) || '알 수 없음';
  if (k === 'status') return STATUS_LABEL[v as keyof typeof STATUS_LABEL] ?? v;
  if (k === 'priority') return PRIORITY_LABEL[v as keyof typeof PRIORITY_LABEL] ?? v;
  if (k === 'completeRule') return v === 'all' ? '모두 내 몫 완료 뒤' : '주 담당 완료';
  if (Array.isArray(v)) return ['collaborators', 'coAssignees', 'coAssigneeIds'].includes(k) ? v.map(userName).join(', ') || '없음' : v.join(', ');
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  return String(v).slice(0, 40);
}

function renderMentions(body: string) {
  const parts = body.split(/(@\[[^\]]+\]\([0-9a-f-]{36}\))/g);
  return parts.map((p, i) => {
    const m = /^@\[([^\]]+)\]\(/.exec(p);
    return m ? <span key={i} className="rounded bg-brand-50 px-1 font-medium text-brand-700">@{m[1]}</span> : <span key={i}>{p}</span>;
  });
}

/**
 * 업무 실행 시간 배정 (S-3). 기본 캘린더: 담당자가 나면 내 개인 일정, 아니면 업무 소속 조직 캘린더(편집 가능할 때)에
 * 담당자를 참석자로 넣는다. 길이는 남은 예상 시간 기준, 그날 담당자의 회의·남은 가용 시간을 함께 보여 준다.
 */
function TimeBlockModal({ open, onClose, task, onDone }: { open: boolean; onClose: () => void; task: any; onDone: () => void }) {
  const { user } = useSession();
  const cals = useApi<{ calendars: any[] }>(open ? '/api/calendars' : null);
  const remaining = task.estimate_minutes ? Math.max(30, task.estimate_minutes - (task.scheduled_minutes ?? 0)) : 60;
  const endOf = (start: string, mins: number) => { const [h, m] = start.split(':').map(Number); const t = Math.min(23 * 60 + 59, h * 60 + m + mins); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
  const [f, setF] = useState({ date: '', start: '09:00', end: '10:00', calendarId: '' });
  const [conf, setConf] = useState<any[]>([]);
  const assignee = task.assignee_id as string | null;
  const forOther = !!assignee && assignee !== user.id;
  const editable = (cals.data?.calendars ?? []).filter((c) => c.perms.edit);
  const personal = editable.find((c) => c.type === 'personal');
  const unitCal = editable.find((c) => c.type === 'org_unit' && c.org_unit_id === task.org_unit_id);
  const defaultCal = forOther ? unitCal ?? personal : personal;
  const avail = useApi<{ days: any[] }>(open && f.date && assignee ? `/api/availability?userId=${assignee}&date=${f.date}` : null, [f.date]);
  useEffect(() => { if (open) { const d = task.due_date ?? dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()); setF({ date: d, start: '09:00', end: endOf('09:00', Math.min(remaining, 240)), calendarId: '' }); } }, [open, task.due_date]); // eslint-disable-line react-hooks/exhaustive-deps
  const calId = f.calendarId || defaultCal?.id || '';
  const chosen = editable.find((c) => c.id === calId);
  const addAttendee = forOther && !(chosen?.type === 'personal' && chosen?.owner_user_id === assignee);
  const iso = (d: string, t: string) => `${d}T${t}:00+09:00`;
  useEffect(() => {
    if (!open || !f.date) return;
    api(`/api/events/conflicts?start=${encodeURIComponent(iso(f.date, f.start))}&end=${encodeURIComponent(iso(f.date, f.end))}${assignee ? `&userIds=${assignee}` : ''}`).then((r) => setConf(r.conflicts)).catch(() => {});
  }, [open, f.date, f.start, f.end, assignee]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (f.end <= f.start) return toast.error('종료 시각이 시작보다 빨라요');
    try {
      await api('/api/events', { body: { calendarId: calId, title: task.title, start: iso(f.date, f.start), end: iso(f.date, f.end), taskId: task.id, kind: 'task_block', ...(addAttendee ? { attendeeIds: [assignee] } : {}) } });
      toast.ok(forOther ? `${task.assignee_name}님의 실행 시간을 배정했습니다` : '캘린더에 실행 시간을 배정했습니다'); onClose(); onDone(); broadcastRefresh();
    } catch (er: any) { toast.error(er.message); }
  }
  const day = avail.data?.days?.[0];
  return (
    <Modal open={open} onClose={onClose} title="업무 실행 시간 배정">
      <form onSubmit={save} className="space-y-3">
        <p className="text-xs text-ink-2">마감일과 별도로 실제로 일할 시간을 캘린더에 잡습니다.{task.estimate_minutes ? ` 예상 ${fmtMinutes(task.estimate_minutes)} 중 ${fmtMinutes(task.scheduled_minutes ?? 0)} 배정됨.` : ''}</p>
        <div className="grid grid-cols-3 gap-2">
          <Field label="날짜"><input type="date" className={inputCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></Field>
          <Field label="시작"><input type="time" className={inputCls} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value, end: endOf(e.target.value, Math.max(30, (() => { const [a, b] = f.start.split(':').map(Number); const [c, d] = f.end.split(':').map(Number); return c * 60 + d - (a * 60 + b); })())) })} required /></Field>
          <Field label="종료"><input type="time" className={inputCls} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} required /></Field>
        </div>
        <Field label="캘린더" hint={addAttendee ? `${task.assignee_name}님을 참석자로 넣어 그 사람 캘린더·업무량에도 보입니다` : undefined}>
          <select className={inputCls} value={calId} onChange={(e) => setF({ ...f, calendarId: e.target.value })}>
            {editable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        {day && (
          <p className={cx('rounded-input p-2 text-xs', day.freeMinutes < 60 ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-ink-2')} data-testid="block-availability">
            {task.assignee_name ?? '담당자'} · {day.holiday ? `공휴일(${day.holiday}) · ` : ''}{day.away ? '휴가·출장 · ' : ''}이날 회의 {fmtMinutes(day.meetingMinutes) || '없음'}, 업무 시간 {fmtMinutes(day.blockMinutes) || '없음'}, 남은 가용 {fmtMinutes(day.freeMinutes) || '0분'}
          </p>
        )}
        {conf.length > 0 && <p className="rounded-input bg-amber-50 p-2 text-xs text-amber-800">겹치는 일정: {conf.map((c) => `${c.title}(${fmtTimeRange(c.start, c.end)})`).join(', ')}</p>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>취소</Button><Button type="submit">배정</Button></div>
      </form>
    </Modal>
  );
}

function DepsModal({ open, onClose, taskId, current, onSave }: { open: boolean; onClose: () => void; taskId: string; current: string[]; onSave: (ids: string[]) => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>(current);
  useEffect(() => { if (open) setSel(current); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useApi<{ tasks: any[] }>(open ? `/api/tasks?includeDone=1&limit=200${q ? `&q=${encodeURIComponent(q)}` : ''}` : null, [q]);
  return (
    <Modal open={open} onClose={onClose} title="선행 업무 선택">
      <input className={inputCls} placeholder="업무 검색" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-2 max-h-72 divide-y overflow-y-auto">
        {list.data?.tasks.filter((x) => x.id !== taskId).map((x) => (
          <li key={x.id} className="flex items-center gap-2 py-1.5 text-sm">
            <input type="checkbox" checked={sel.includes(x.id)} onChange={(e) => setSel(e.target.checked ? [...sel, x.id] : sel.filter((s) => s !== x.id))} />
            <span className="flex-1 truncate">{x.title}</span><StatusBadge status={x.status} />
          </li>
        ))}
      </ul>
      <div className="mt-3 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>취소</Button><Button onClick={() => onSave(sel)}>저장</Button></div>
    </Modal>
  );
}

/** V13 12번: 제목 옆 (?) — 누르면 설명이 펼쳐짐 */
function HelpTip({ children, testid }: { children: React.ReactNode; testid?: string }) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0); // 대표 검수 10/20: 휴대폰에서 (?) 가 화면 가운데쯤이면 안내가 오른쪽으로 넘침 → 넘치는 만큼 왼쪽으로
  return (
    <span className="relative inline-flex font-normal">
      <button type="button" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setShift(Math.min(0, window.innerWidth - 16 - (r.left + 256))); setOpen(!open); }} aria-expanded={open} aria-label="도움말" data-testid={testid}
        className="inline-flex size-[18px] items-center justify-center rounded-full border border-line text-[12px] font-semibold text-ink-3 hover:border-slate-400 hover:text-ink">?</button>
      {/* 대표 검수 10/20: 휴대폰은 탭으로 열고(길게 누르기 아님) 화면 폭 안에 — 왼쪽 여백 기준 폭 제한 */}
      {open && <span role="note" className="absolute top-6 z-20 w-64 max-w-[calc(100vw-2rem)] rounded-card border border-line bg-white p-2.5 text-xs leading-relaxed text-ink-2 shadow-pop" style={{ left: shift }}>{children}</span>}
    </span>
  );
}

/** V13 11번 설명 보기: 줄바꿈·**굵게**·[이름](주소)·주소 자동 링크, 6줄 넘으면 접기 */
/** 16차: '| 항목 | 내용 |' 형식 줄 묶음은 표로 (머리줄·구분줄은 건너뜀) */
function blocks(text: string): (string | string[][])[] {
  const out: (string | string[][])[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (/^\|.*\|\s*$/.test(lines[i]) && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      const rows: string[][] = [];
      for (i += 2; i < lines.length && /^\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim()));
      i--; out.push(rows);
    } else out.push(lines[i]);
  }
  return out;
}

/** 주소 속 %EC%95… 를 읽을 수 있게(검색어 n_query 등 한글) — 깨진 인코딩은 그대로 */
const decodeUrlText = (t: string) => t.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
/**
 * #1133: 설명 표의 값 — 공백 없이 긴 주소·경로(유입 경로의 /resident-app?n_media=…&n_query=… 등)는 읽을 수 있게 풀어서 한 줄 말줄임 + [복사]·[열기](http 주소일 때만).
 * 나머지는 그대로(굵게·링크 자동 연결).
 */
function descValue(v: string, inline: (line: string) => React.ReactNode[]) {
  const long = v.split(/\s+/).find((w) => w.length > 40 && /[/?=&%]/.test(w));
  if (!long) return inline(v);
  const full = decodeUrlText(v);
  const http = /^https?:\/\//.test(long) ? long : null;
  return (
    <span className="flex min-w-0 items-center gap-1.5" data-testid="desc-long">
      <span className="min-w-0 flex-1 truncate" title={full}>{full}</span>
      <button type="button" className="shrink-0 rounded border border-line px-1.5 text-[12px] text-ink-2 hover:bg-slate-50" data-testid="desc-copy"
        onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(full).then(() => toast.ok('복사했습니다'), () => toast.error('복사하지 못했습니다')); }}>복사</button>
      {http && <a href={http} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="shrink-0 rounded border border-line px-1.5 text-[12px] text-ink-2 hover:bg-slate-50" data-testid="desc-open">열기</a>}
    </span>
  );
}

function RichText({ text }: { text: string }) {
  // 대표 12/17 '설명은 눌러야만 전체가 보임': 접지 않고 전부 보여 줌 — 긴 글은 설명 칸 안에서 스크롤
  const inline = (line: string, k: number) => {
    const out: React.ReactNode[] = [];
    const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)/g;
    let last = 0; let m: RegExpExecArray | null; let n = 0;
    while ((m = re.exec(line))) {
      if (m.index > last) out.push(line.slice(last, m.index));
      if (m[1]) out.push(<b key={`${k}-${n++}`}>{m[1]}</b>);
      else out.push(<a key={`${k}-${n++}`} href={m[3] ?? m[4]} target="_blank" rel="noreferrer" className="text-accent-600 underline break-all" onClick={(e) => e.stopPropagation()}>{m[2] ?? m[4]}</a>);
      last = m.index + m[0].length;
    }
    if (last < line.length) out.push(line.slice(last));
    return out;
  };
  return (
    <div>
      <div className={cx('min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere]')} data-testid="desc-rich">
        {blocks(text).map((b, i) => typeof b === 'string' ? <span key={i}>{inline(b, i)}{'\n'}</span> : (
          // #1133(대표 11/23 '사이드바 내용이 칸을 넘고 이름 칸 글씨 배치가 마음에 안 든다'): 두 칸 표(항목 | 내용)는 이름·값 목록으로 —
          // 이름 칸 고정 폭(7.5글자, 줄바꿈 없음, 작고 흐리게) · 값 칸은 어디서든 줄바꿈(긴 주소가 패널 밖으로 안 나감) · 좁은 패널은 이름 위·값 아래로 저절로 내려감
          b.every((r) => r.length === 2) ? (
            <div key={i} className="my-1 whitespace-normal text-[13px]" data-testid="desc-table">
              {b.map((r, j) => (
                <div key={j} className="flex flex-wrap gap-x-3 border-b border-line py-1.5 last:border-0" data-testid="desc-row">
                  <div className="w-[7.5em] shrink-0 self-start whitespace-nowrap pt-px text-xs leading-5 text-ink-3" data-testid="desc-key">{inline(r[0], i * 1000 + j)}</div>
                  <div className="min-w-[11em] flex-1 [overflow-wrap:anywhere]" data-testid="desc-val">{descValue(r[1], (line) => inline(line, i * 1000 + j * 10 + 1))}</div>
                </div>
              ))}
            </div>
          ) : (
          <div key={i} className="my-1 max-w-full overflow-x-auto"><table className="w-full border-collapse whitespace-normal text-[13px]" data-testid="desc-table"><tbody>
            {b.map((r, j) => <tr key={j} className="border-b border-line last:border-0">{r.map((c, k) => k === 0 ? <th key={k} className="w-32 whitespace-nowrap py-1 pr-2 text-left align-top text-xs font-medium text-ink-3">{inline(c, i * 1000 + j)}</th> : <td key={k} className="py-1 align-top [overflow-wrap:anywhere]">{inline(c, i * 1000 + j * 10 + k)}</td>)}</tr>)}
          </tbody></table></div>)
        ))}
      </div>
    </div>
  );
}

const REACTIONS = [['👍', '확인했습니다'], ['✅', '완료'], ['🙏', '감사합니다'], ['❤️', '좋아요'], ['😂', '웃음']] as const;
/** #294 C3(데스크톱 12/12 "댓글 칸도 설명칸과 같은 방식으로"): 입력 글은 이 칸만 가짐 — 글자마다 업무 상세 전체를 다시 그리지 않음 */
// 대표 12/23 '대댓글 달려고 할 때 휴대폰에서 아래쪽 댓글 입력창이 위를 가린다': 답글 칸을 쓰는 동안은 화면 아래 댓글 창을 숨김
//   초점을 가진 답글 칸(owner)만 숨김을 풀 수 있음 — 다른 묶음이 닫히거나 늦게 등록돼도 지금 쓰는 칸은 계속 보임
const replyFocus: { owner: object | null; subs: Set<() => void> } = { owner: null, subs: new Set() };
function setReplyFocus(owner: object, on: boolean) {
  const next = on ? owner : replyFocus.owner === owner ? null : replyFocus.owner;
  if (next === replyFocus.owner) return; replyFocus.owner = next; replyFocus.subs.forEach((f) => f());
}
function useReplyFocus() { return useSyncExternalStore((f) => { replyFocus.subs.add(f); return () => { replyFocus.subs.delete(f); }; }, () => replyFocus.owner !== null, () => false); }
function CommentForm({ id, mobile, meId, users, reload, setCprog }: { id: string; mobile: boolean; meId: string; users: { id: string; name: string; title: string | null }[]; reload: () => void; setCprog: React.Dispatch<React.SetStateAction<{ name: string; pct: number; error?: string }[]>> }) {
  const [comment, setComment] = useState('');
  const commentRef = useRef<HTMLTextAreaElement | null>(null);
  const sendingRef = useRef(false);
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([]); // 입력창에는 @이름만, 전송 때 내부 표기로 변환
  // 300차 #851: 댓글 @ 자동완성 하나로(↑↓·Enter·Tab·첫 줄 기본·한글 조합 중 안전·@전체)
  const cMention = useMention({ value: comment, set: setComment, users, meId, focus: () => commentRef.current?.focus(),
    onPick: (u) => { if (u.id !== MENTION_ALL.id) setPicked((p) => (p.some((x) => x.id === u.id) ? p : [...p, { id: u.id, name: u.name }])); } });
  const camRef = useRef<HTMLInputElement>(null);
  const clipRef = useRef<HTMLInputElement>(null);
  async function sendComment(e: React.FormEvent) {
    e.preventDefault();
    if (sendingRef.current) return;
    // 대표 실기기: "길면 두 개로 나뉘어 달림" — 휴대폰 한글 자판은 입력 중인 글자가 아직 확정 전이라, 그대로 보내면 마지막 말이 빠졌다가
    // 지운 입력칸에 다시 들어와 또 등록됨 → 먼저 입력칸에서 빠져 글자를 확정하고, 화면에 실제로 있는 글을 보낸다
    const el = commentRef.current;
    if (el && document.activeElement === el) { el.blur(); await new Promise((res) => setTimeout(res, 60)); }
    const raw = el?.value ?? comment;
    if (!raw.trim()) return;
    const body = encodeMentions(raw, picked);
    sendingRef.current = true;
    try {
      await api(`/api/tasks/${id}/comments`, { body: { body }, queueOffline: '댓글' });
      setComment(''); setPicked([]); reload();
    } catch (e: any) { if (e.code === 'queued') { toast.info(e.message); setComment(''); setPicked([]); } else toast.error(e.message); }
    finally { sendingRef.current = false; }
  }
  // #294 C3: 휴대폰 칸 높이는 브라우저가 맞춤(field-sizing) — 안 되는 브라우저만 글이 바뀐 뒤 한 번 잼(그릴 때마다 재지 않음)
  const native = useRef(typeof CSS !== 'undefined' && !!CSS.supports?.('field-sizing', 'content'));
  // #296(대표 12/12 "댓글 남기는 칸이 좁습니다"): PC 최소 3줄(84px)·쓰는 만큼 240px 까지, 휴대폰은 화면 높이 35% 까지 — 그다음은 칸 안 스크롤
  const frame = useRef(0);
  useEffect(() => { const el = commentRef.current; if (native.current || !el) return;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { const cap = mobile ? Math.round(window.innerHeight * 0.35) : 240; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, cap)}px`; });
    return () => cancelAnimationFrame(frame.current); }, [comment, mobile]);
  // #296: 휴대폰은 칸을 누르면 [파일]·[사진]·[음성]을 [+] 하나로 접어 칸을 넓힘([+]를 누르면 위 줄에 펼침)
  const [focused, setFocused] = useState(false);
  const [tools, setTools] = useState(false);
  const keep = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault(); // 단추를 눌러도 칸 초점 유지(키보드 안 내려감)
  const fileBtns = (
    <>
      <button type="button" onPointerDown={keep} onMouseDown={keep} onClick={() => clipRef.current?.click()} className="inline-flex size-9 shrink-0 items-center justify-center rounded-input text-ink-2 active:bg-slate-100" aria-label="파일 첨부"><Paperclip className="size-5" /></button>
      <button type="button" onPointerDown={keep} onMouseDown={keep} onClick={() => camRef.current?.click()} className="inline-flex size-9 shrink-0 items-center justify-center rounded-input text-ink-2 active:bg-slate-100" aria-label="사진 찍기"><Camera className="size-5" /></button>
      {/* 대표: 댓글도 음성으로 — 말한 글이 입력칸에 들어감(바로 보내지 않음) */}
      <span className="contents" onPointerDown={keep} onMouseDown={keep}><VoiceButton small value={comment} onChange={setComment} label="음성 입력" /></span>
    </>
  );
  const compact = mobile && focused;
  const replying = useReplyFocus();
  const commentFormEl = (
          <form onSubmit={sendComment} className={cx(!mobile && 'relative', 'mt-4 rounded-card border border-line bg-white focus-within:border-accent-500 focus-within:ring-2 focus-within:ring-accent-500/20',
            mobile && cx('fixed inset-x-0 mt-0 rounded-none border-x-0 border-b-0 bg-white shadow-[0_-4px_12px_rgba(15,23,42,0.08)]', 'bottom-0 z-[45] pb-[var(--sab)]', replying && 'hidden'))} data-testid="comment-form">
            {/* V8 7번·300차 #851: "@" 를 치면 이 업무를 볼 수 있는 사람 자동완성(첫 줄 기본 선택, ↑↓·Enter·Tab) */}
            <MentionList m={cMention} label="멘션 자동완성" testId="mention-suggest" className="left-2" />
            {/* V14 23번: 휴대폰은 한 줄 — [📎][📷][자동 높이 입력][등록], @ 는 입력 중 자동완성으로만 · #296: 칸을 누르면 [+] 하나로 접어 칸을 넓힘 */}
            {mobile ? (
            <>
            {compact && tools && <div className="flex items-center gap-1 border-b border-line px-1.5 py-1" data-testid="comment-tools">{fileBtns}</div>}
            <div className="flex items-end gap-1 px-1.5 py-1.5">
              {compact
                ? <button type="button" onPointerDown={keep} onMouseDown={keep} onClick={() => setTools((x) => !x)} aria-expanded={tools} aria-label="첨부·음성 단추 펼치기" data-testid="comment-more"
                    className={cx('inline-flex size-9 shrink-0 items-center justify-center rounded-input text-ink-2 active:bg-slate-100', tools && 'bg-slate-100')}><Plus className="size-5" /></button>
                : fileBtns}
              <input ref={clipRef} type="file" multiple className="hidden" onChange={async (e) => { if (e.target.files?.length) { await uploadTaskFiles(Array.from(e.target.files), { taskId: id }, setCprog); reload(); broadcastRefresh(); } e.target.value = ''; }} />
              <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={async (e) => { if (e.target.files?.length) { await uploadTaskFiles(Array.from(e.target.files), { taskId: id }, setCprog); reload(); broadcastRefresh(); } e.target.value = ''; }} />
              <textarea ref={commentRef} rows={1} style={native.current ? { fieldSizing: 'content' } as React.CSSProperties : undefined} className="block max-h-[35dvh] min-h-9 min-w-0 flex-1 resize-none overflow-y-auto rounded-input border border-line bg-slate-50 px-3 py-[7px] text-sm leading-5 focus:border-accent-500 focus:outline-none focus:ring-0" placeholder={compact ? '댓글 입력 · @로 사람 부르기' : '댓글 입력'}
                onFocus={() => setFocused(true)} onBlur={(e) => { if (!e.currentTarget.form?.contains(e.relatedTarget as Node | null)) { setFocused(false); setTools(false); } }}
                value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { cMention.onKeyDown(e); }} data-testid="comment-input" aria-label="댓글" />
              <Button size="sm" type="submit" className="h-9 shrink-0" disabled={!comment.trim()}>등록</Button>
            </div>
            </>
            ) : (<>
            <textarea ref={commentRef} className="block max-h-60 min-h-[84px] w-full resize-none overflow-y-auto rounded-t-card border-0 bg-transparent px-3 py-2.5 text-sm focus:outline-none focus:ring-0" rows={3} style={native.current ? { fieldSizing: 'content' } as React.CSSProperties : undefined} placeholder="댓글 입력 — @로 사람 부르기" value={comment} onChange={(e) => setComment(e.target.value)} data-testid="comment-input"
              onKeyDown={(e) => { if (cMention.onKeyDown(e)) return; if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} aria-label="댓글" />
            <div className="flex items-center gap-2 border-t border-line px-2 py-1.5">
              <VoiceButton small value={comment} onChange={setComment} label="음성 입력" />
              <span className="hidden text-[12px] text-ink-3 sm:inline" data-testid="mention-hint">@로 사람 부르기 · 이 업무를 볼 수 있는 사람만 · Ctrl+Enter 로 등록</span>
              <span className="flex-1" />
              <Button size="sm" type="submit" disabled={!comment.trim()}>등록</Button>
            </div>
            </>)}
          </form>
  );
  return mobile && typeof document !== 'undefined' ? createPortal(commentFormEl, document.body) : commentFormEl;
}

/** V13 8번 댓글 한 묶음: 원 댓글 + 답글(12/24부터 처음부터 펼침) + 답글 입력 */
function CommentThread({ c, replies, taskId, meId, mentionable, onChange }: { c: any; replies: any[]; taskId: string; meId: string; mentionable: { id: string; name: string }[]; onChange: () => void }) {
  // 대표 12/24 '대댓글은 기본적으로 가려져 있던데 가려져 있지 않게': 답글은 처음부터 펼쳐 둠(전에는 '답글 n개 보기'를 눌러야 보였다)
  const [open, setOpen] = useState(true);
  const [reply, setReply] = useState<string | null>(null);
  const [rPicked, setRPicked] = useState<{ id: string; name: string }[]>([]);
  const replyRef = useRef<HTMLTextAreaElement | null>(null);
  // 대표 12/23 '대댓글 입력창이 단락이 넘어가서 가려짐': 여러 줄로 늘어나는 칸(카톡처럼), 최대 화면 30%까지 그다음은 칸 안 스크롤
  useEffect(() => { const el = replyRef.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, Math.round(window.innerHeight * 0.3))}px`; }, [reply]);
  const me = useRef({});
  useEffect(() => { const o = me.current; return () => setReplyFocus(o, false); }, []);
  const coarse = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  const busy = useRef(false);
  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    // 휴대폰 한글 자판: 입력 중인 글자를 먼저 확정하고 화면에 있는 글을 보냄(두 번 나뉘어 달리지 않게)
    const el = replyRef.current;
    if (el && document.activeElement === el) { el.blur(); await new Promise((res) => setTimeout(res, 60)); }
    const raw = el?.value ?? reply ?? '';
    if (!raw.trim()) return;
    // 입력창의 @이름 → 내부 멘션 표기 (자동완성으로 고른 사람 + 이 업무를 볼 수 있는 사람 이름)
    let text = encodeMentions(raw, rPicked);
    for (const u of mentionable) text = text.split(`@${u.name} `).join(`@[${u.name}](${u.id}) `);
    busy.current = true;
    try { await api(`/api/tasks/${taskId}/comments`, { body: { body: text, parentId: c.id } }); setReply(null); setRPicked([]); setOpen(true); setReplyFocus(me.current, false); onChange(); } catch (er: any) { toast.error(er.message); }
    finally { busy.current = false; }
  }
  // 대표 실기기: 답글에서 사람 태그가 안 됨 → 본 댓글처럼 "@" 를 치면 자동완성 · 300차 #851 같은 자동완성(↑↓·Enter·Tab·@전체)
  const rMention = useMention({ value: reply ?? '', set: (v) => setReply(v), users: mentionable, meId, focus: () => replyRef.current?.focus(),
    onPick: (u) => { if (u.id !== MENTION_ALL.id) setRPicked((p) => (p.some((y) => y.id === u.id) ? p : [...p, u])); } });
  return (
    <li className="text-sm" data-testid="comment-thread">
      <CommentItem c={c} meId={meId} onChange={onChange} onReply={() => setReply((r) => (r === null ? '' : r))} />
      {(replies.length > 0 || reply !== null) && (
        <div className="ml-9 mt-2 space-y-3 border-l-2 border-line pl-3">
          {replies.length > 0 && !open && <button type="button" className="text-xs font-medium text-accent-600" onClick={() => setOpen(true)} data-testid="show-replies">답글 {replies.length}개 보기</button>}
          {open && replies.map((r) => <CommentItem key={r.id} c={r} meId={meId} onChange={onChange} onReply={() => setReply((x) => (x === null ? `@${r.author_name} ` : x))} small />)}
          {reply !== null && (
            <form onSubmit={sendReply} className="relative flex items-end gap-1.5" data-testid="reply-form">
              <MentionList m={rMention} label="답글 멘션 자동완성" testId="reply-mention-suggest" className="left-0" />
              <textarea ref={replyRef} autoFocus rows={1} className={cx(inputCls, 'block min-h-9 min-w-0 flex-1 resize-none overflow-y-auto py-[7px] leading-5')} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="답글 입력 — @로 사람 부르기" aria-label="답글"
                onFocus={(e) => { setReplyFocus(me.current, true); const el = e.currentTarget; setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300); }}
                onBlur={() => setReplyFocus(me.current, false)}
                onKeyDown={(e) => { if (rMention.onKeyDown(e)) return; if (e.key === 'Escape') { setReply(null); setReplyFocus(me.current, false); return; }
                  // PC: Enter = 등록(예전 한 줄 칸과 같게), Shift+Enter = 줄바꿈 · 휴대폰: Enter = 줄바꿈(등록 단추로 보냄)
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229 && !coarse()) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
              <VoiceButton small value={reply} onChange={(v) => setReply(v)} label="음성 입력" />
              <Button size="sm" className="h-9 shrink-0" disabled={!reply.trim()}>등록</Button>
            </form>
          )}
        </div>
      )}
    </li>
  );
}
/** #794 같이 받은 업무의 체크리스트(담당자별) — 보기만 */
function MateChecklists({ items }: { items: any[] }) {
  const groups = new Map<string, any[]>();
  for (const c of items) groups.set(c.task_id, [...(groups.get(c.task_id) ?? []), c]);
  return (
    <section className="rounded-card border border-violet-200 bg-violet-50/40 p-3" data-testid="mate-checklists">
      <h2 className="mb-1.5 text-sm font-semibold text-violet-900">같이 받은 사람 체크리스트</h2>
      <div className="space-y-2.5">
        {[...groups].map(([tid, list]) => (
          <div key={tid} data-testid="mate-checklist">
            <p className="mb-0.5 flex items-center gap-2 text-xs font-semibold text-ink-2">{list[0].from_name ?? '담당자 없음'}<span className="tabular-nums font-medium">{list.filter((c) => c.done).length}/{list.length}</span></p>
            <ul className="space-y-0.5">
              {list.map((c) => (
                <li key={c.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" disabled checked={c.done} className="size-4 accent-green-600" aria-label={`${c.from_name ?? ''} — ${c.text}`} />
                  <span className={cx('min-w-0 flex-1 break-words', c.done && 'text-ink-3 line-through')}>{c.text}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-[12px] text-ink-3">체크는 각자 자기 업무에서 합니다</p>
    </section>
  );
}

function CommentItem({ c, meId, onChange, onReply, small }: { c: any; meId: string; onChange: () => void; onReply: () => void; small?: boolean }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [pick, setPick] = useState(false);
  const { dir } = useSession(); // #101 댓글 작성자 권한 배지
  const mine = c.author_id === meId;
  async function react(emoji: string) {
    setPick(false);
    try { await api(`/api/comments/${c.id}/reactions`, { body: { emoji } }); onChange(); } catch (e: any) { toast.error(e.message); }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!edit?.trim()) return;
    try { await api(`/api/comments/${c.id}`, { method: 'PATCH', body: { body: edit } }); setEdit(null); onChange(); } catch (er: any) { toast.error(er.message); }
  }
  async function remove() {
    if (!confirm('이 댓글을 지울까요?')) return;
    try { await api(`/api/comments/${c.id}`, { method: 'DELETE' }); onChange(); } catch (e: any) { toast.error(e.message); }
  }
  if (c.deleted) return <div id={`c-${c.id}`} className="text-xs italic text-ink-3">삭제된 댓글입니다</div>;
  return (
    <div id={`c-${c.id}`} className="group rounded-input target:bg-amber-50" data-testid="comment">
      <div className="min-w-0">
        {/* 대표 실기기: 이름이 왼쪽(아바타·직책)과 위(이름)에 두 번 → 위 한 줄만: 색 원 + 직책 + 이름 · 시각 (다른 화면의 "직책 + 이름" 한 줄과 같은 모양) */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-ink-2" data-testid="comment-head">
          <Avatar id={c.author_id} name={c.author_name} size={small ? 20 : 22} /><b className="text-sm text-ink">{c.author_name}</b><RoleBadge role={dir.users.find((x) => x.id === c.author_id)?.role} guest={dir.users.find((x) => x.id === c.author_id)?.is_demo} /><span>· {fmtDateTime(c.created_at)}{c.edited_at && ' (수정됨)'}</span>
          {c.from_name && <span className="rounded-full bg-violet-50 px-1.5 text-[12px] font-medium text-violet-700" data-testid="comment-from">{c.from_name} 업무에서</span>}
        </div>
        {edit === null ? <div className="mt-0.5 whitespace-pre-wrap leading-relaxed">{renderMentions(c.body)}</div> : (
          <form onSubmit={save} className="mt-1 flex gap-1.5"><input autoFocus className={cx(inputCls, 'h-8')} value={edit} onChange={(e) => setEdit(e.target.value)} aria-label="댓글 수정" onKeyDown={(e) => { if (e.key === 'Escape') setEdit(null); }} /><Button size="sm">저장</Button></form>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-ink-3">
          {(c.reactions ?? []).map((r: any) => (
            <button key={r.emoji} type="button" onClick={() => react(r.emoji)} title={r.names.join(', ')} aria-pressed={r.mine} data-testid="reaction"
              className={cx('inline-flex h-6 items-center gap-1 rounded-full border px-1.5', r.mine ? 'border-accent-500 bg-accent-50 text-accent-700' : 'border-line bg-white text-ink-2')}>{r.emoji}<span className="tabular-nums">{r.n}</span></button>
          ))}
          <span className="relative">
            <button type="button" onClick={() => setPick(!pick)} className="rounded px-1.5 py-0.5 hover:bg-slate-100" aria-label="반응 추가" data-testid="react-open"><SmilePlus className="size-4" /></button>
            {pick && <span className="absolute left-0 top-6 z-20 flex gap-0.5 rounded-full border border-line bg-white p-1 shadow-pop">
              {REACTIONS.map(([e, l]) => <button key={e} type="button" onClick={() => react(e)} title={l} aria-label={l} className="size-7 rounded-full text-base hover:bg-slate-100">{e}</button>)}
            </span>}
          </span>
          <button type="button" onClick={onReply} className="rounded px-1.5 py-0.5 font-medium hover:bg-slate-100 hover:text-ink" data-testid="reply-open">답글</button>
          {mine && edit === null && <>
            <button type="button" onClick={() => setEdit(c.body.replace(/@\[([^\]]+)\]\([0-9a-f-]{36}\)/g, '@$1'))} className="rounded px-1.5 py-0.5 hover:bg-slate-100 hover:text-ink">수정</button>
            <button type="button" onClick={remove} className="rounded px-1.5 py-0.5 hover:bg-red-50 hover:text-red-600">삭제</button>
          </>}
        </div>
      </div>
    </div>
  );
}

/** #507 공고·지원사업에서 넘어온 업무: 원천 첨부를 받아 붙이기(자동으로 못 붙였거나 기능 전에 만든 업무) — 이미 붙은 파일은 건너뜀 */
/** #1142·#1143(대표 11/24): 공고 취소는 서버가 업무를 휴지통으로 정리하고 알림만 — 업무 화면의 빨간 띠·[공고 취소로 완료]는 없앰 */
function SourceFilesButton({ taskId, t, attachments, onDone }: { taskId: string; t: any; attachments: any[]; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const kind = t?.sales_ref?.kind;
  if (!t?.sales_ref?.id || (kind !== 'bid' && kind !== 'support')) return null;
  const has = attachments.some((a) => a.source === 'sales_auto'); const failed = /자동 첨부 실패/.test(String(t.description ?? ''));
  if (has && !failed) return null;
  return (
    <Button size="sm" variant="secondary" className="mt-2" disabled={busy} data-testid="task-source-files" onClick={async () => {
      setBusy(true);
      try {
        const r = await api<{ total: number; ok: number; failed: { name: string; reason: string }[] }>(`/api/tasks/${taskId}/source-files`, { body: {} });
        if (!r.total) toast.info('공고에 첨부 파일이 없습니다');
        else if (r.failed.length) toast.error(`공고 첨부 ${r.total}건 중 ${r.ok}건을 붙였습니다 — ${r.failed.map((x) => `${x.name}: ${x.reason}`).join(' · ')}`);
        else toast.ok(`공고 첨부 ${r.ok}건을 붙였습니다`);
        onDone(); broadcastRefresh();
      } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
    }}>{has ? '공고 파일 다시 받기' : '공고 파일 붙이기'}</Button>
  );
}

/** 12/18: 설명 보기 칸에서 누른 자리 — idx = 원문(마크다운) 안 글자 위치(못 찾으면 null), y = 칸 위쪽에서 누른 높이(px) */
type DescAt = { idx: number | null; y: number; ratio: number }; // ratio = 보기 칸 안 스크롤 비율(글자 위치를 못 찾을 때 쓰는 예비값)
function clickedAt(e: React.MouseEvent<HTMLElement>, raw: string): DescAt {
  const box = e.currentTarget; const y = e.clientY - box.getBoundingClientRect().top;
  const sr = box.scrollHeight > box.clientHeight ? box.scrollTop / (box.scrollHeight - box.clientHeight) : 0;
  const d = document as any; let node: Node | null = null; let off = 0;
  if (d.caretPositionFromPoint) { const p = d.caretPositionFromPoint(e.clientX, e.clientY); if (p) { node = p.offsetNode; off = p.offset; } }
  if (!node && d.caretRangeFromPoint) { const r = d.caretRangeFromPoint(e.clientX, e.clientY); if (r) { node = r.startContainer; off = r.startOffset; } }
  if (!raw || !node || node.nodeType !== 3 || !box.contains(node)) return { idx: null, y, ratio: sr };
  const before = document.createRange(); before.selectNodeContents(box); before.setEnd(node, off);
  const all = box.textContent ?? ''; const ratio = all.length ? before.toString().length / all.length : 0;
  // 화면 글(굵게·링크·표 기호를 뺀 것)과 원문은 위치가 다름 → 누른 글자 조각을 원문에서 찾되, 여러 번 나오면 비율이 가장 가까운 곳
  const s = node.textContent ?? ''; const a = Math.max(0, off - 12); const piece = s.slice(a, Math.min(s.length, off + 12));
  if (!piece.trim()) return { idx: Math.round(ratio * raw.length), y, ratio: sr };
  let best = -1; let bestD = Infinity;
  for (let i = raw.indexOf(piece); i !== -1; i = raw.indexOf(piece, i + 1)) { const dd = Math.abs((i + off - a) / raw.length - ratio); if (dd < bestD) { bestD = dd; best = i; } }
  return { idx: best === -1 ? Math.round(ratio * raw.length) : best + (off - a), y, ratio: sr };
}
/** 고치기 칸 안에서 i번째 글자가 있는 줄의 위쪽 높이(px, 칸 안 여백 포함) — 같은 글꼴·폭의 보이지 않는 상자로 잼 */
function caretTop(t: HTMLTextAreaElement, i: number) {
  const cs = getComputedStyle(t); const m = document.createElement('div');
  for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'paddingTop', 'paddingRight', 'paddingLeft', 'borderLeftWidth', 'borderRightWidth', 'borderTopWidth'] as const) (m.style as any)[k] = (cs as any)[k];
  Object.assign(m.style, { position: 'absolute', visibility: 'hidden', left: '-9999px', top: '0', boxSizing: 'border-box', width: `${t.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`, whiteSpace: 'pre-wrap', overflowWrap: 'break-word', borderStyle: 'solid' });
  m.textContent = t.value.slice(0, i); const mark = document.createElement('span'); mark.textContent = '\u200b'; m.appendChild(mark); m.appendChild(document.createTextNode(t.value.slice(i))); // 뒤 글자까지 넣어야 줄바꿈 자리가 같음
  document.body.appendChild(m); const top = mark.offsetTop; m.remove(); return top;
}

/** #293 2차: 설명 고치기 칸 — 글자는 이 칸만 다시 그림(업무 상세 전체 X). 멈춘 지 3초 뒤 자동 저장, 칸을 벗어나면 바로.
 *  높이는 글을 칠 때 한 번(다음 그리기 때) 맞춤 — 그릴 때마다 배치 계산을 강제하지 않음 */
function DescEditor({ initial, minH, at, live, onSave, onDone }: { initial: string; minH: number; at?: DescAt | null; live: React.MutableRefObject<string | null>; onSave: (v: string) => Promise<void>; onDone: (v: string) => void }) {
  const [v, setV] = useState(initial);
  const [state, setState] = useState<'' | 'saving' | 'saved' | 'error'>('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const el = useRef<HTMLTextAreaElement | null>(null);
  const frame = useRef(0);
  // #294 C1(데스크톱 12/12 "설명칸 글자마다 약 110ms"): 높이 맞춤을 글자마다 'auto'로 줄였다 다시 재면 큰 화면 전체를 두 번 다시 배치함
  // → 브라우저가 스스로 맞추는 field-sizing 을 쓰고, 안 되는 브라우저는 넘칠 때만 늘림(줄이는 것은 글이 줄었을 때만)
  const native = useRef(typeof CSS !== 'undefined' && !!CSS.supports?.('field-sizing', 'content'));
  const lastLen = useRef(initial.length);
  const grow = (full = false) => { const t = el.current; if (!t || native.current) return;
    const shrink = full || t.value.length < lastLen.current; lastLen.current = t.value.length;
    if (shrink) { t.style.height = 'auto'; t.style.height = `${Math.max(t.scrollHeight + 2, minH)}px`; }
    else if (t.scrollHeight > t.clientHeight) t.style.height = `${Math.max(t.scrollHeight + 2, minH)}px`; };
  useEffect(() => { grow(true); const t = el.current;
    // 12/18: 보던 자리 그대로 — 누른 글자에 커서를 두고, 그 줄이 누른 높이에 오도록 칸 안 스크롤을 맞춤(못 찾으면 맨 앞·맨 위)
    if (t) { t.focus({ preventScroll: true }); if (at && at.idx !== null) { const i = Math.min(at.idx, t.value.length); t.setSelectionRange(i, i); t.scrollTop = Math.max(0, caretTop(t, i) - at.y); }
      else if (at) t.scrollTop = at.ratio * Math.max(0, t.scrollHeight - t.clientHeight); }
    return () => { cancelAnimationFrame(frame.current); if (timer.current) clearTimeout(timer.current); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (x: string) => { setState('saving'); onSave(x).then(() => setState((s) => (s === 'saving' ? 'saved' : s)), () => setState('error')); };
  return (
    <div>
      <textarea rows={6} ref={el} className={cx(inputCls, 'resize-y leading-relaxed')} style={native.current ? { minHeight: minH, maxHeight: 'max(60vh, 240px)', fieldSizing: 'content' } as React.CSSProperties : { minHeight: minH, maxHeight: 'max(60vh, 240px)' }} value={v} aria-label="설명"
        onChange={(e) => { const x = e.target.value; setV(x); live.current = x; if (state) setState('');
          cancelAnimationFrame(frame.current); if (!native.current) frame.current = requestAnimationFrame(() => grow());
          if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { timer.current = null; save(x); }, 3000); }}
        onBlur={() => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } onDone(v); }} />
      <p className="mt-1 h-4 text-xs text-ink-3" aria-live="polite" data-testid="desc-state">{state === 'saving' ? '저장 중…' : state === 'saved' ? '저장됨' : state === 'error' ? <span className="text-red-600">저장하지 못했습니다. 칸을 벗어나면 다시 저장합니다</span> : '입력하면 자동으로 저장됩니다'}</p>
    </div>
  );
}

/** 12/22 대표 '검토확인을 통해 피드백을 하며 기간을 늘리거나 업무완료': 검토 담당자의 결정 한 번(서버 reviewDecision).
 *  피드백 = 원 업무 댓글·담당자 알림 · 보완 요청은 피드백 필수(비어 있으면 물어봄) · 마감 연장은 요청자(바로 연장 자격)만 — 연장 기록·사유 = 피드백 */
function ReviewDecide({ taskId, request, due, canExtend, onDone }: { taskId: string; request: { note: string | null; at: string; byName: string | null } | null; due: string | null; canExtend: boolean; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [ext, setExt] = useState(false);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  async function go(action: 'approve' | 'changes') {
    let n = note.trim();
    if (action === 'changes' && !n) { n = (prompt('보완할 내용을 적어 주세요 — 담당자에게 알림이 갑니다') ?? '').trim(); if (!n) return; }
    if (action === 'changes' && ext && !date) { toast.error('연장할 마감일을 고르세요'); return; }
    setBusy(true);
    try {
      const r = await api<{ extended: string | null }>(`/api/tasks/${taskId}/review-decision`, { body: { action, ...(n ? { note: n } : {}), ...(action === 'changes' && ext && date ? { dueDate: date } : {}) } });
      toast.ok(action === 'approve' ? '승인했습니다 — 업무 완료' : r.extended ? `보완을 요청했습니다 — 마감 ${r.extended}로 연장` : '보완을 요청했습니다');
      setNote(''); setExt(false); setDate('');
      onDone(); broadcastRefresh();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="mt-3 space-y-2 rounded-card border border-violet-200 bg-violet-50/60 p-3" data-testid="review-decide">
      <p className="text-sm font-semibold text-violet-950">검토하고 결정해 주세요 <span className="font-normal text-ink-2">— 완료를 확인하면 업무가 끝나고, 보완을 요청하면 담당자에게 돌아갑니다</span></p>
      {request?.note && <p className="whitespace-pre-wrap break-words rounded-input bg-white px-3 py-2 text-sm text-ink" data-testid="review-request-note"><b>{request.byName ?? '담당자'}님 검토 요청 메모</b> · {fmtDateTime(request.at)}{'\n'}{request.note}</p>}
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} aria-label="검토 피드백"
        placeholder="피드백 — 완료 확인은 선택, 보완 요청은 필수. 담당자에게 댓글과 알림으로 갑니다"
        className={cx(inputCls, 'w-full text-sm')} data-testid="review-feedback" />
      {!!due && due < todayStr() && <p className="text-xs text-amber-800" data-testid="review-past-due">마감({Number(due.slice(5, 7))}/{Number(due.slice(8, 10))})이 지났습니다 — 보완 요청 때 마감을 연장하지 않으면 담당자에게 지연으로 남습니다.</p>}
      {canExtend && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink">
          <label className="inline-flex min-h-9 items-center gap-1.5"><input type="checkbox" checked={ext} onChange={(e) => { setExt(e.target.checked); if (e.target.checked && !date) { const t = todayStr(); const n = due && due >= t ? new Date(Date.parse(`${due}T00:00:00Z`) + 864e5).toISOString().slice(0, 10) : t; setDate(n); } }} className="size-4" data-testid="review-extend" />보완 요청과 함께 마감 연장</label>
          {ext && <input type="date" value={date} min={todayStr()} onChange={(e) => setDate(e.target.value)} aria-label="새 마감일" className={cx(inputCls, 'h-9 w-auto')} data-testid="review-extend-date" />}
          {ext && due && <span className="text-xs text-ink-2">지금 마감 {Number(due.slice(5, 7))}/{Number(due.slice(8, 10))} · 연장 기록·사유(피드백)가 남습니다</span>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => go('approve')} disabled={busy} data-testid="next-action" className="h-11 flex-1 text-base sm:flex-none sm:px-6"><CircleCheck />완료 확인(승인)</Button>
        <Button variant="secondary" className="h-11" disabled={busy} onClick={() => go('changes')} data-testid="review-reject-here">{ext ? '보완 요청 + 마감 연장' : '보완 요청'}</Button>
      </div>
    </div>
  );
}

/** [검토] 업무 안에 원 업무의 마감·설명·검토 요청 메모·첨부를 그대로(서버가 원 업무를 볼 수 있는 사람에게만 실어 보냄) */
function ReviewTargetBody({ rt, meId, reload }: { rt: any; meId: string; reload: () => void }) {
  const due = rt.due_date ? `${Number(rt.due_date.slice(5, 7))}/${Number(rt.due_date.slice(8, 10))}${rt.due_time ? ` ${rt.due_time}` : ''}` : null;
  return (
    <div className="mt-2 space-y-2" data-testid="review-target-body">
      <p className="text-xs text-ink-2">{due ? `마감 ${due}` : '마감일 없음'}{rt.request ? ` · ${rt.request.byName ?? '담당자'}님이 ${fmtDateTime(rt.request.at)}에 검토 요청` : ''}</p>
      {rt.request?.note && <p className="whitespace-pre-wrap break-words rounded-input bg-white px-3 py-2 text-sm text-ink" data-testid="review-request-note"><b>검토 요청 메모</b>{'\n'}{rt.request.note}</p>}
      {!!rt.description && <div className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-input bg-white px-3 py-2 text-sm text-ink" data-testid="review-target-desc">{rt.description}</div>}
      {rt.attachments?.length > 0 && (
        <div data-testid="review-target-attachments">
          <p className="mb-1 text-xs font-semibold text-ink-2">원 업무 첨부 {rt.attachments.length}개</p>
          <Attachments items={rt.attachments} taskId={rt.id} canEdit={false} readOnly onChange={reload} meId={meId} />
        </div>
      )}
    </div>
  );
}
