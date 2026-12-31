'use client';
import { dtf } from '@/lib/dtf';
import { aiName } from '@/lib/aiNames';
import { useEffect, useRef, useState } from 'react';
import { useSheetBack } from '@/components/backClose';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarDays, Check, Folder, Headphones, Loader2, MessageSquarePlus, MessageSquareText, Mic, Paperclip, Pin, Search, Send, Trash2, X } from 'lucide-react';
import { AI_ACCEPT } from '@/components/libraryUpload';
import { AttachChips, askFor, useAiAttach } from '@/components/aiAttach';
import { DropZone } from '@/components/upload';
import { api, broadcastRefresh, useApi } from '@/components/client';
import { useSession, useTerms } from '@/components/session';
import { Button, Empty, PageHeader, cx, inputCls, toast } from '@/components/ui';
import { VoiceButton } from '@/components/voice';
import { hearOnce, keepScreenOn, speak, stopSpeaking, yesNo } from '@/components/speak';
import { AiBudgetBar, type Budget, type CompanyAi } from '@/components/AiBudget';
import { DocJobCard } from '@/components/DocJobCard';
import { ChatComposer, DoneSummary, FoundFiles, LiveAnswer, MsgTools, ReplyMeta, useAiConversation, type ChatMsg } from '@/components/aiChat';
import { AiText } from '@/components/AiText';
import { SpecialProposal } from '@/components/ProposalCard';

type Proposal = { id: string; kind: string; summary: string; state?: 'done' | 'cancelled' | 'busy'; replaced?: boolean; link?: string; preview?: Record<string, any> & { assignees?: string[]; due?: string | null; checklist?: string[]; description?: string; files?: number; when?: string; place?: string | null; attendees?: string[]; tasks?: string[]; taskDue?: string; calendar?: string; warnings?: string[]; moves?: string[]; folder?: string } };
type Msg = Omit<ChatMsg, 'proposals'> & { proposals?: Proposal[] };
type Thread = { id: string; title: string; task_id: string | null; task_title: string | null; pinned: boolean; updated_at: string; turns: number };

/** 대표 12/31 'AI 대화 기본 꺼짐': 끈 회사 사람이 직접 주소·앱 위젯·알림 링크로 들어왔을 때 — 빈 화면·오류 대신 안내 */
type AiStatus = { enabled: boolean; /** 회사 스위치(AI 대화) */ chat?: boolean; model?: string; overLimit?: boolean; canSetLimit?: boolean; usage?: { costUsd?: number; limitUsd: number; requests: number }; budget?: Budget; company?: CompanyAi; creditMessage?: string | null };
/** 회사 AI 월 한도 바꾸기(대표) — AI 대화를 끈 회사도 업무 채우기·초안이 같은 한도를 쓰므로 안내 화면에서도 부름 */
async function editCompanyLimit(company: CompanyAi | undefined, reload: () => void) {
  // 대표 10/24 ② → 351차 #939 ③: 원이 아니라 요금제 예산 대비 % — 100 보다 낮게 적으면 그 비율에서 멈춤, 비우면(또는 100) 요금제 예산 그대로
  const v = prompt('회사 AI 월 한도 — 요금제 예산의 %(비우면 요금제 예산 그대로, 100보다 낮게 적으면 그 비율에서 멈춥니다)', company?.capPct != null ? String(company.capPct) : '');
  if (v === null) return;
  const pct = Math.round(Number(v.replace(/[^0-9]/g, '')));
  if (v.trim() !== '' && (!Number.isFinite(pct) || pct < 1 || pct > 100)) { toast.error('1~100 사이 %로 적어 주세요'); return; }
  try { await api('/api/ai/limit', { method: 'PUT', body: v.trim() === '' ? { clear: true } : { pct } }); reload(); toast.ok('한도를 바꿨습니다'); } catch (e: any) { toast.error(e.message); }
}
/** 회사 이번 달 사용량 한 줄(관리자에게만 usedKrw 가 옴) + 대표의 [한도 바꾸기] */
function CompanyUsage({ status, reload }: { status: AiStatus | null | undefined; reload: () => void }) {
  if (status?.company?.usedKrw === undefined) return null;
  return <span className="text-xs text-ink-3" data-testid="ai-company-line">회사 이번 달 AI 사용량 {status.company.pct === null ? '제한 없음' : `${status.company.pct}%`} · {status.company.resetLabel} 초기화{status.canSetLimit && <button onClick={() => editCompanyLimit(status.company, reload)} className="ml-1 text-brand-600 underline">한도 바꾸기</button>}</span>;
}
function ChatOff() {
  // 메일·문자 초안·업무 채우기는 계속 되므로 남은 양·[추가 요청]·회사 한도는 여기 남김(AI 한도 알림이 이 주소로 옴)
  const status = useApi<AiStatus>('/api/ai/status');
  return (
    <div className="mx-auto max-w-2xl" data-testid="ai-chat-off">
      <Empty title="AI 대화가 꺼져 있습니다" icon={MessageSquareText}
        action={<Link href="/tasks" className="inline-flex min-h-[44px] items-center rounded-input bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700" data-testid="ai-chat-off-back">업무로 돌아가기</Link>}>필요하면 운영팀과 상담한 뒤 켜 드립니다. 업무 등록의 AI 채우기와 메일 초안은 아래 남은 양 안에서 쓸 수 있습니다.</Empty>
      {status.data?.enabled && <div className="mt-4 space-y-1"><p className="text-sm font-semibold">업무 채우기·초안에 쓰는 내 AI 양</p><AiBudgetBar budget={status.data.budget} company={status.data.company} creditMessage={status.data.creditMessage} onChanged={status.reload} /><CompanyUsage status={status.data} reload={status.reload} /></div>}
    </div>
  );
}
export default function AssistantPage() {
  const { features } = useSession();
  return features.ai && !features.aiChat ? <ChatOff /> : <AssistantChat />;
}

/** V9 AI 비서: 자료실·업무·일정·매출을 내 권한으로 찾아 답하고, 바꾸는 일은 제안 → [확인] 후 실행 */
function AssistantChat() {
  const { user } = useSession();
  const EXAMPLES = ['회사 로고 찾아서 이 업무에 첨부해줘', '이번 주 내 마감 업무 정리해줘', '내일 3시 회의 준비 업무 만들어줘', useTerms().example.aiChip]; // 409차: 마지막 예시는 회사별(매출 메뉴는 다른 회사에 없음)
  const sp = useSearchParams();
  const router = useRouter();
  const taskId = sp.get('task') ?? undefined;
  const space = ['sales', 'marketing'].includes(sp.get('space') ?? '') ? sp.get('space')! : undefined; // 대표 지적(10/18): 영업·마케팅 공간에서 열면 그 공간 맥락
  // V14 2번: 보관된 대화 — ?thread= 로 이어서, 업무에서 열면 그 업무의 최근 대화로
  const [threadId, setThreadId] = useState<string | null>(sp.get('thread'));
  const [tq, setTq] = useState('');
  const threads = useApi<{ threads: Thread[] }>(`/api/ai/threads?${new URLSearchParams({ ...(tq ? { q: tq } : {}) })}`, [tq]);
  const taskThreads = useApi<{ threads: Thread[] }>(taskId ? `/api/ai/threads?taskId=${taskId}` : null);
  const [listOpen, setListOpen] = useState(false);
  useSheetBack(listOpen, () => setListOpen(false)); // 로컬 11/27 33번(대표 "뒤로가기를 누르면 홈으로"): 앱 뒤로 버튼 = 이 창만 닫기(대화 목록)
  useEffect(() => { if (taskId && !sp.get('thread') && taskThreads.data?.threads[0] && !threadId) openThread(taskThreads.data.threads[0].id); }, [taskThreads.data]); // eslint-disable-line react-hooks/exhaustive-deps
  async function openThread(id: string | null) {
    setListOpen(false); setThreadId(id);
    router.replace(`/assistant?${new URLSearchParams({ ...(taskId ? { task: taskId } : {}), ...(id ? { thread: id } : {}) })}`);
    if (!id) { setMsgs([]); return; }
    try {
      const r = await api(`/api/ai/threads/${id}`);
      conv.cancelEdit();
      setMsgs(r.messages.map((m: any) => ({ role: m.role, text: m.status === 'stopped' && m.role === 'assistant' ? '멈춤' : m.text, stopped: m.status === 'stopped' && m.role === 'assistant', files: m.file_names?.length ? m.file_names : undefined, blocked: m.status === 'blocked', docJobs: m.doc_jobs?.length ? m.doc_jobs.map((j: any) => j.id) : undefined,
        proposals: m.proposals?.length ? m.proposals.map((p: any) => ({ id: p.id, kind: p.kind, summary: p.summary, preview: p.preview ?? undefined, state: p.status === 'done' ? 'done' : p.status === 'cancelled' ? 'cancelled' : undefined, replaced: !!p.result?.replaced, link: p.result?.link })) : undefined })));
    } catch (e: any) { toast.error(e.message); setThreadId(null); }
  }
  useEffect(() => { if (threadId && !msgs.length) openThread(threadId); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function threadAct(t: Thread, what: 'rename' | 'pin' | 'delete') {
    try {
      if (what === 'delete') { if (!confirm(`"${t.title}" 대화를 지울까요?`)) return; await api(`/api/ai/threads/${t.id}`, { method: 'DELETE' }); if (threadId === t.id) openThread(null); }
      else if (what === 'pin') await api(`/api/ai/threads/${t.id}`, { method: 'PATCH', body: { pinned: !t.pinned } });
      else { const v = prompt('대화 이름', t.title); if (!v?.trim()) return; await api(`/api/ai/threads/${t.id}`, { method: 'PATCH', body: { title: v.trim() } }); }
      threads.reload();
    } catch (e: any) { toast.error(e.message); }
  }
  const status = useApi<AiStatus>('/api/ai/status');
  const task = useApi<{ task: { title: string } }>(taskId ? `/api/tasks/${taskId}` : null);
  const threadRef = useRef(threadId); threadRef.current = threadId;
  // V19 부록 A: 줄바꿈·멈춤·수정 (패널과 같은 동작)
  const conv = useAiConversation<Msg>({
    body: (t, fileIds) => ({ text: t, ...(threadRef.current ? { threadId: threadRef.current } : {}), taskId, ...(space ? { space } : {}), ...(fileIds.length ? { fileIds } : {}) }),
    onReply: (r) => {
      if (r.threadId && r.threadId !== threadRef.current) { setThreadId(r.threadId); router.replace(`/assistant?${new URLSearchParams({ ...(taskId ? { task: taskId } : {}), thread: r.threadId })}`); }
      status.reload(); threads.reload();
    },
    toAssistant: (r) => ({ role: 'assistant', text: r.reply || '(답 없음)', proposals: r.proposals, blocked: r.blocked, docJobs: r.docJobs?.map((j: any) => j.id), costKrw: r.costKrw, found: r.files }),
  });
  const { msgs, setMsgs, busy } = conv;
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy, conv.live]); // #497 R44 답이 이어서 나오는 동안에도

  // V12 8번: 자료(사진·PDF·엑셀)를 붙여 요청 → 자료실 "AI 요청 첨부"에 저장하고 AI 가 내용을 읽음
  // 대표 요청(2026-10-14): 사진은 버튼·끌어 놓기·붙여넣기(Ctrl+V) 모두
  const att = useAiAttach();
  const { files, uploading, attach } = att;
  async function send(q: string) {
    const t = q.trim() || (files.length ? askFor(files) : ''); if (!t || busy || uploading) return;
    setText('');
    // 문맥(최근 20개 + 요약)은 서버가 보관된 대화에서 꺼낸다
    await conv.send(t, att.take());
  }
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const editLast = () => { const t = conv.editLast(); if (t !== null) { setText(t); requestAnimationFrame(() => inputRef.current?.focus()); } };
  const lastUserIdx = msgs.map((m) => m.role).lastIndexOf('user');
  const lastAiIdx = msgs.map((m) => (m.role === 'assistant' && !m.note ? 'a' : '')).lastIndexOf('a');
  useEffect(() => {
    const q0 = sp.get('q');
    if (q0 && !started.current && status.data?.enabled && status.data.chat !== false) { started.current = true; send(q0); }
  }, [status.data?.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  async function decide(mi: number, p: Proposal, accept: boolean, patch?: Record<string, unknown>) {
    const set = (patch: Partial<Proposal>) => setMsgs((m) => m.map((x, i) => (i === mi ? { ...x, proposals: x.proposals!.map((y) => (y.id === p.id ? { ...y, ...patch } : y)) } : x)));
    set({ state: 'busy' });
    try {
      const r = await api(`/api/ai/proposals/${p.id}`, { body: { accept, ...(patch ? { patch } : {}) } });
      set({ state: accept ? 'done' : 'cancelled', link: r.link });
      if (accept) { toast.ok('반영했습니다'); broadcastRefresh(); }
    } catch (e: any) { set({ state: undefined }); toast.error(e.message); }
  }
  // ---- V38 3 음성 모드(운전 중): 말로 묻기 → 답을 소리로(길면 앞부분만) → 제안은 "확인/취소" 음성으로 ----
  const [voice, setVoice] = useState(() => { try { return localStorage.getItem('wos_ai_voice') === '1'; } catch { return false; } });
  const [vState, setVState] = useState<'idle' | 'listen' | 'think' | 'confirm'>('idle');
  const msgsRef = useRef(msgs); msgsRef.current = msgs;
  const vBusy = useRef(false);
  const forSpeech = (t: string) => {
    const s = t.replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
    return s.length > 280 ? `${s.slice(0, 260)}… 자세한 내용은 화면에 있습니다` : s;
  };
  async function voiceAsk() {
    if (vBusy.current || busy) return;
    vBusy.current = true; stopSpeaking();
    try {
      setVState('listen');
      const q = await hearOnce();
      if (!q) { setVState('idle'); await speak('못 들었어요. 다시 눌러 말씀해 주세요'); return; }
      setVState('think');
      await conv.send(q, []);
      await new Promise((r) => setTimeout(r, 60)); // 화면에 답이 들어간 뒤
      const mi = msgsRef.current.length - 1; const last = msgsRef.current[mi];
      if (!last || last.role !== 'assistant') { setVState('idle'); return; }
      await speak(forSpeech(last.text));
      const pend = (last.proposals ?? []).filter((p) => !p.state);
      if (!pend.length) { setVState('idle'); return; }
      setVState('confirm');
      await speak(`${pend.map((p) => p.summary).join('. ')}. 실행할까요? 확인, 또는 취소라고 말해 주세요`);
      const a = yesNo(await hearOnce());
      if (a === true) { for (const p of pend) await decide(mi, p, true); await speak('반영했습니다'); }
      else if (a === false) { for (const p of pend) await decide(mi, p, false); await speak('취소했습니다'); }
      else await speak('화면에서 확인을 눌러 주세요');
      setVState('idle');
    } finally { vBusy.current = false; }
  }
  function toggleVoice() {
    const on = !voice; setVoice(on);
    try { localStorage.setItem('wos_ai_voice', on ? '1' : '0'); } catch {}
    keepScreenOn(on);
    if (on) speak('음성 모드를 켰습니다. 큰 마이크를 누르고 말씀하세요'); else { stopSpeaking(); setVState('idle'); }
  }
  useEffect(() => { if (voice) keepScreenOn(true); return () => { keepScreenOn(false); stopSpeaking(); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (status.data && !status.data.enabled) return <Empty title="AI 비서가 꺼져 있습니다" icon={MessageSquareText}>관리자가 AI 를 설정하면 사용할 수 있습니다.</Empty>;
  if (status.data?.chat === false) return <ChatOff />; // 열어 둔 화면에서 회사 스위치가 꺼진 경우
  return (
    <div className="mx-auto flex max-w-5xl gap-4">
    {/* V14 2번: 대화 목록 (휴대폰은 위 "대화 목록" 버튼) */}
    <aside className={cx('w-64 shrink-0 flex-col gap-2 lg:flex', listOpen ? 'fixed inset-0 z-50 flex bg-white p-3 pt-[calc(var(--sat)+12px)]' : 'hidden')} data-testid="ai-threads">
      <div className="flex gap-1.5">
        <Button className="flex-1" onClick={() => openThread(null)} data-testid="ai-new-thread"><MessageSquarePlus />새 대화</Button>
        {listOpen && <Button variant="secondary" onClick={() => setListOpen(false)} aria-label="닫기"><X /></Button>}
      </div>
      <label className="relative"><Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
        <input className={cx(inputCls, 'h-8 pl-8 text-sm')} placeholder="대화 검색" value={tq} onChange={(e) => setTq(e.target.value)} aria-label="대화 검색" /></label>
      <ul className="scrollbar-thin min-h-0 flex-1 space-y-0.5 overflow-y-auto">
        {threads.data?.threads.map((t) => (
          <li key={t.id} className={cx('group flex items-center gap-1 rounded-input px-2 py-1.5 text-sm', threadId === t.id ? 'bg-brand-50 font-medium' : 'hover:bg-slate-50')}>
            <button className="min-w-0 flex-1 text-left" onClick={() => openThread(t.id)}>
              <span className="flex items-center gap-1">{t.pinned && <Pin className="size-3 shrink-0 text-amber-600" />}<span className="truncate">{t.title}</span></span>
              <span className="block truncate text-[12px] text-ink-3">{t.task_title ? `업무: ${t.task_title} · ` : ''}{t.turns}번 · {dtf('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' }).format(new Date(t.updated_at))}</span>
            </button>
            <span className="flex shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
              <button className="rounded p-1 text-ink-3 hover:text-ink" onClick={() => threadAct(t, 'pin')} aria-label={t.pinned ? '고정 해제' : '고정'}><Pin className="size-3.5" /></button>
              <button className="rounded p-1 text-xs text-ink-3 hover:text-ink" onClick={() => threadAct(t, 'rename')} aria-label="이름 바꾸기">✎</button>
              <button className="rounded p-1 text-ink-3 hover:text-red-600" onClick={() => threadAct(t, 'delete')} aria-label="대화 지우기"><Trash2 className="size-3.5" /></button>
            </span>
          </li>
        ))}
        {threads.data && !threads.data.threads.length && <li className="px-2 py-3 text-xs text-ink-3">{tq ? '찾는 대화가 없습니다' : '아직 대화가 없습니다'}</li>}
      </ul>
    </aside>
    <div className="flex h-[calc(100dvh-9rem)] min-w-0 flex-1 flex-col sm:h-[calc(100dvh-6rem)]">
      <PageHeader title={aiName(space)} icon={MessageSquareText}
        sub={<>자료실·업무·일정{user.role === 'owner' || user.role === 'admin' ? '·매출' : ''}을 내 권한 안에서 찾아 답합니다. 업무 만들기·첨부·댓글은 <b>[확인]</b>을 눌러야 반영됩니다.
          {' '}<CompanyUsage status={status.data} reload={status.reload} /></>} />
      <div className="mb-2"><AiBudgetBar budget={status.data?.budget} company={status.data?.company} creditMessage={status.data?.creditMessage} onChanged={status.reload} /></div>
      <div className="mb-2 flex items-center gap-2 lg:hidden">
        <Button size="sm" variant="secondary" onClick={() => setListOpen(true)} data-testid="ai-threads-open">대화 목록</Button>
        <Button size="sm" variant="ghost" onClick={() => openThread(null)}><MessageSquarePlus />새 대화</Button>
      </div>
      {taskId && (taskThreads.data?.threads.length ?? 0) > 0 && <p className="mb-1 text-xs text-ink-3" data-testid="task-thread-count">이 업무 대화 {taskThreads.data!.threads.length}개</p>}
      {taskId && task.data && <div className="mb-2 rounded-input bg-brand-50 px-3 py-1.5 text-sm text-brand-800">이 업무 기준: <Link href={`/tasks/${taskId}`} className="font-semibold underline">{task.data.task.title}</Link></div>}
      <DropZone onFiles={(f) => attach(f)} disabled={att.full || !!uploading} label="여기에 놓으면 AI 요청에 첨부됩니다 (최대 5개)" className="flex min-h-0 flex-1 flex-col" testid="ai-drop">
      <div className="scrollbar-thin flex-1 space-y-3 overflow-y-auto rounded-card border border-line bg-white p-3 shadow-card" data-testid="ai-chat">
        {!msgs.length && (
          <div className="space-y-2 p-2">
            <p className="text-sm text-ink-2">이렇게 말해 보세요</p>
            <div className="flex flex-wrap gap-1.5">{EXAMPLES.map((e) => <button key={e} onClick={() => send(e)} className="rounded-full border border-line px-3 py-1 text-sm text-ink-2 hover:bg-slate-50">{e}</button>)}</div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={cx('flex flex-col', m.role === 'user' ? 'items-end' : 'items-start')}>
            {m.stopped ? <div className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-ink-3" data-testid="ai-stopped">■ 멈춤</div>
            : m.note ? <div className="rounded-input bg-green-50 px-2.5 py-1 text-xs text-green-800" data-testid="ai-kept">✓ {m.text}</div> : <>
            <div className={cx('max-w-[88%] whitespace-pre-wrap break-words rounded-card px-3 py-2 text-sm', m.role === 'user' ? 'bg-brand-600 text-white' : m.error ? 'bg-red-50 text-red-700' : m.blocked ? 'bg-amber-50 text-amber-900' : 'bg-slate-100 text-ink')} data-testid={m.blocked ? 'ai-blocked' : m.role === 'user' ? 'ai-user-msg' : 'ai-answer'}>
              {m.files?.length ? <div className="mb-1 text-xs opacity-80"><Paperclip className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />{m.files.join(', ')}</div> : null}
              {m.role === 'assistant' && !m.error ? <AiText text={m.text} /> : m.text}
              {!!m.proposals?.length && (
                <div className="mt-2 space-y-1.5">
                  {m.proposals.map((p) => (p.kind === 'draft_sms' || p.kind === 'draft_quote') ? <SpecialProposal key={p.id} p={p} onDecided={(a, patch) => decide(i, p, a, patch)} /> : (
                    <div key={p.id} className="rounded-input border border-amber-200 bg-white p-2 text-ink" data-testid="ai-proposal">
                      <div className="text-xs font-semibold text-amber-800">AI 제안</div>
                      <div className="text-sm">{p.summary}</div>
                      {p.preview && (
                        <div className="mt-1 space-y-1 text-xs text-ink-2" data-testid="ai-proposal-preview">
                          {p.preview.assignees && <div>담당: {p.preview.assignees.join(', ')}{p.preview.assignees.length > 1 && (p.preview.mode === 'together' ? ` (${p.preview.assignees.length}명 함께 담당 1건)` : ' (각자 1건씩)')}{p.preview.due && ` · 마감 ${p.preview.due}`}{p.preview.files ? ` · 첨부 ${p.preview.files}개` : ''}</div>}
                          {!!p.preview.checklist?.length && <details><summary className="cursor-pointer">체크리스트 {p.preview.checklist.length}개</summary><ul className="ml-4 list-disc">{p.preview.checklist.map((c, k) => <li key={k}>{c}</li>)}</ul></details>}
                          {p.preview.description && <p className="line-clamp-3 whitespace-pre-wrap rounded bg-slate-50 p-1.5">{p.preview.description}</p>}
                          {p.preview.when && <div data-testid="ai-event-preview"><CalendarDays className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />{p.preview.when}{p.preview.place && ` · 장소 ${p.preview.place}`}{p.preview.calendar && ` · ${p.preview.calendar}`}{!!p.preview.attendees?.length && <div>참석: {p.preview.attendees.join(', ')}</div>}{!!p.preview.tasks?.length && <div data-testid="ai-event-tasks">연결 업무: {p.preview.tasks.join(', ')} · 마감 {p.preview.taskDue} (일정과 날짜 연동)</div>}</div>}
                          {!!p.preview.moves?.length && <ul className="ml-4 list-disc" data-testid="ai-organize-preview">{p.preview.moves.map((x, k) => <li key={k}>{x}</li>)}</ul>}
                          {p.preview.folder && <div><Folder className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />저장 폴더: {p.preview.folder}</div>}
                          {!!p.preview.warnings?.length && <ul className="rounded bg-amber-50 p-1.5 text-amber-800" data-testid="ai-event-warnings">{p.preview.warnings.map((w, k) => <li key={k}>⚠ {w}</li>)}</ul>}
                        </div>
                      )}
                      {p.state === 'done' ? <div className="mt-1 text-xs text-green-700">✓ 반영됨 {p.link && <Link href={p.link} className="underline">열기</Link>}</div>
                        : p.state === 'cancelled' ? <div className="mt-1 text-xs text-ink-3" data-testid={p.replaced ? 'ai-replaced' : undefined}>{p.replaced ? '새 제안으로 바뀜' : '취소함'}</div> : (
                          <div className="mt-1.5 flex gap-1.5">
                            <Button size="sm" onClick={() => decide(i, p, true)} disabled={p.state === 'busy'}><Check />확인</Button>
                            <Button size="sm" variant="secondary" onClick={() => decide(i, p, false)} disabled={p.state === 'busy'}><X />취소</Button>
                          </div>
                        )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {m.role === 'assistant' && <DoneSummary proposals={m.proposals as any} />}
            {m.docJobs?.map((id) => <DocJobCard key={id} id={id} onRefine={(t) => { setText(t); inputRef.current?.focus(); }} />)}
            <FoundFiles files={m.found} onAttach={(t) => { setText(t); inputRef.current?.focus(); }} />
            {!m.error && <MsgTools text={m.text} right={m.role === 'user'} onEdit={i === lastUserIdx ? editLast : undefined} onRegenerate={i === lastAiIdx && i > lastUserIdx && !m.blocked ? conv.regenerate : undefined} />}
            <ReplyMeta m={m} />
            </>}
          </div>
        ))}
        {busy && <LiveAnswer live={conv.live} className="max-w-[88%] py-2" />}
        <div ref={end} />
      </div>
      </DropZone>
      <AttachChips files={files} uploading={uploading} onRemove={att.remove} />
      <input ref={att.inputRef} type="file" multiple accept={AI_ACCEPT} className="hidden" onChange={(e) => attach(e.target.files)} data-testid="ai-file-input" />
      <div className="mt-2">
        <div className="mb-1.5 flex justify-end">
          <button type="button" onClick={toggleVoice} aria-pressed={voice} data-testid="ai-voice-toggle"
            className={cx('inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-sm font-medium', voice ? 'border-accent-600 bg-accent-600 text-white' : 'border-line bg-white text-ink-2 hover:bg-slate-50')}>
            <Headphones className="size-4" />{voice ? '음성 모드 끄기' : '음성 모드(운전 중)'}</button>
        </div>
        {voice && (
          <div className="mb-2 flex flex-col items-center gap-2 rounded-card border border-accent-200 bg-accent-50/60 p-3" data-testid="ai-voice-panel">
            <button type="button" onClick={voiceAsk} disabled={vState !== 'idle' || busy} aria-label="음성으로 묻기" data-testid="ai-voice-talk"
              className={cx('flex size-20 items-center justify-center rounded-full text-white shadow-pop transition active:scale-95 disabled:opacity-80', vState === 'listen' ? 'animate-pulse bg-red-500' : 'bg-accent-600')}>
              {vState === 'think' ? <Loader2 className="size-9 animate-spin" /> : <Mic className="size-9" />}</button>
            <p className="text-sm font-medium text-ink-2" data-testid="ai-voice-state">{vState === 'listen' ? '듣고 있어요…' : vState === 'think' ? '답을 찾는 중…' : vState === 'confirm' ? '“확인” 또는 “취소”라고 말해 주세요' : '예: 오늘 남은 업무 알려 줘 · 3시 미팅 30분 미뤄 줘'}</p>
          </div>
        )}
        <ChatComposer value={text} onChange={setText} onSend={() => send(text)} onStop={() => conv.stop()} busy={busy} canSend={!uploading && (!!text.trim() || files.length > 0)} inputRef={inputRef}
          onPaste={att.onPaste} ariaLabel="AI 에게 요청" disabled={status.data?.overLimit} placeholder={status.data?.overLimit ? '이번 달 한도에 도달했습니다' : (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 'AI에게 요청' : 'AI에게 요청 · 사진 붙여넣기 가능')}
          leading={<Button type="button" variant="secondary" onClick={() => att.inputRef.current?.click()} aria-label="자료 첨부 (사진·영상·PDF·엑셀)" disabled={att.full || !!uploading}><Paperclip /></Button>}
          trailing={<VoiceButton value={text} onChange={setText} label="음성으로 요청" />} />
      </div>
      {/* V14 6번: 직원 고지 (상시) */}
      <p className="mt-1.5 text-center text-[12px] text-ink-3" data-testid="ai-notice">회사 업무용 AI 입니다. 대화는 보관되며 권한이 있는 관리자가 사용 내역을 볼 수 있습니다. 업무와 무관한 요청은 처리하지 않습니다.</p>
    </div>
    </div>
  );
}
