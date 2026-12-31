'use client';
import { dtf } from '@/lib/dtf';
import Link from 'next/link';
import { MediaThumb } from '@/components/MediaView';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, MessageSquareText, Moon, Play, Plus, Settings2 } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { useInApp } from '@/components/inApp';
import { useSession } from '@/components/session';
import { Button, Modal, Skeleton, cx, inputCls, toast } from '@/components/ui';
import { NaverForm } from './Ads';
import { AssignDialog } from '@/components/AssigneePicker';
import { CH_DOT, CH_STATE, ChannelSetup, ConnectButton, ContentDetail, NewContent, type HomeCh } from './Marketing';
import { newTabClick } from './inPlace';
import { channelLabel, formatLabel, whenLabel, type CardContent } from './ApprovalCard';
import { MktStart, MktStartNext, type StartRes, type StartTrial } from './MktStart';

const C = 'rgb(var(--brand-600))';
/** 대표(10/20 오후): 홈 맨 위 입력창 문구는 'AI 비서' — 이름을 붙이는 안은 검토 중이라 라벨 하나만 바꾸면 되게 */
export const HOME_AI_LABEL = 'AI 마케터'; // 대표 10/21 12:20: 마케팅 = AI 마케터
const CH_COLOR: Record<string, string> = { instagram: '#DB2777', facebook: '#2563EB', threads: '#111827', blog: '#16A34A', youtube: '#DC2626', naver_place: '#059669', other: '#64748B' };
const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const n0 = (n: number) => Math.round(n).toLocaleString('ko-KR');
const dayShort = (d: string) => { const x = new Date(`${d}T00:00:00+09:00`); return `${x.getMonth() + 1}/${x.getDate()}`; };
const dnum = (d: string) => Number(d.slice(8, 10));
const wd = (d: string) => '일월화수목금토'[new Date(`${d}T00:00:00+09:00`).getDay()];
const kstPart = (at: string, o: Intl.DateTimeFormatOptions) => dtf('ko-KR', { timeZone: 'Asia/Seoul', ...o }).format(new Date(at));
/** '12월 17일(목) 18:00' */
const whenFull = (at: string | null) => (at ? `${kstPart(at, { month: 'long', day: 'numeric' })}(${kstPart(at, { weekday: 'short' })}) ${kstPart(at, { hour: '2-digit', minute: '2-digit', hour12: false })}` : '게시 시각 미정');

type Home = {
  start?: { show: boolean; brandName?: string; next?: StartRes; trial?: StartTrial }; // next: 시작 뒤 첫 시안 전까지 다음 할 일(#264-2 M1c)
  canEdit: boolean; canApprove?: boolean; cards: { cards: string[]; mine: boolean; company: string[] | null }; cardLabels: Record<string, string>;
  kpi: { approvals: number; approvalsDetail: { contents: number; adPlans: number }; today: { id: string; channel: string; kind: string | null; at: string; status: string }[]; week: { done: number; planned: number }; ads: { cost7: number; clicks7: number; today: number } | null; calls7: number };
  approve: (CardContent & { media: string | null })[]; approvalHour: number;
  production?: { leftCredits: number | null; monthlyCredits: number | null; images: number | null; videos: number | null; over: boolean; overMessage: string | null; planLabel: string | null } | null;
  goal: { id: string; month: string; status: string; posts: { done: number; planned: number; target: number | null }; inquiries: { done: number; target: number | null }; adCost: { spent: number; budget: number | null }; objectives: string[]; message: string | null; weekTopic: string | null; week: number | null } | null;
  queue: { kind: string; id: string; title: string; state: 'waiting' | 'running' | 'done'; at: string | null; href: string; night: boolean; canRun: boolean; canNight: boolean; note?: string }[];
  night: { id: string; title: string; kind: string }[]; nightScope: Record<string, boolean>;
  week: { day: string; posts: { id: string; channel: string; kind?: string | null; brand?: string | null; status: string; title: string }[] }[];
  perf: { day: string; cost: number; clicks: number; calls: number }[];
  ads: { accounts: number; on: number; off: number; monthlyCap: number | null; stopped: boolean; today: number; suggestions: number; campaigns: { id: string; name: string; ctr: number | null; cpc: number | null; cost: number }[] } | null;
  recent: { id: string; title: string; channel: string; kind: string | null; published_at: string | null; published_url: string | null; media: string | null }[];
  suggestions: { key: string; title: string; detail: string; href: string }[];
  channels: HomeCh[];
};
/** 사업별 광고(광고 관리의 사업별 한 장 요약과 같은 계산 — /api/marketing/ad-ops/brief) */
type BriefRow = { brandId: string | null; name: string; color: string | null; cost: number; plan: number | null; planPct: number | null; clicks: number; leads: number; todos: string[] };
type Brief = { month: string; day: string; tracked: boolean; brands: BriefRow[]; unbranded: BriefRow | null };

/** AI 마케터 입력창(폴시아 1): 기존 AI 비서 대화를 그대로 — 입력창 + 마지막 답 카드 1개. 대표 12/16 시안: 홈 오른쪽 위 [AI 마케터에게 묻기] 창 */
function HomeChat({ inModal }: { inModal?: boolean }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ q: string; a: string; threadId?: string } | null>(null);
  useEffect(() => { try { const v = localStorage.getItem('wos_mkt_home_ai'); if (v) setLast(JSON.parse(v)); } catch {} }, []);
  const ctl = useRef<AbortController | null>(null);
  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q = text.trim(); if (!q || busy) return;
    setBusy(true); ctl.current = new AbortController();
    try {
      const r = await api('/api/ai/chat', { body: { text: q, space: 'marketing', context: { page: 'home' } }, signal: ctl.current.signal });
      const next = { q, a: r.reply || (r.blocked ? '업무와 무관한 질문은 답하지 않습니다' : '(답 없음)'), threadId: r.threadId };
      setLast(next); setText(''); try { localStorage.setItem('wos_mkt_home_ai', JSON.stringify(next)); } catch {}
    } catch (er: any) { if (er?.name !== 'AbortError') toast.error(er.message); } finally { setBusy(false); }
  }
  return (
    <section className={cx(!inModal && 'rounded-card border border-line bg-white p-3 shadow-card')} data-testid="mkt-home-chat">
      <form onSubmit={ask} className="flex items-center gap-2">
        <MessageSquareText className="size-5 shrink-0 text-ink-3" aria-hidden />
        <input className={cx(inputCls, 'min-w-0 flex-1')} value={text} onChange={(e) => setText(e.target.value)} placeholder="예: 이번 주 인스타 게시 뭐 남았어?" aria-label={HOME_AI_LABEL} data-testid="mkt-home-ask" maxLength={2000} autoFocus={inModal} />
        <Button type="submit" size="sm" disabled={busy || !text.trim()} data-testid="mkt-home-ask-send">{busy ? '생각 중…' : '묻기'}</Button>
      </form>
      {last && (
        <div className="mt-2 rounded-input bg-slate-50 p-2 text-sm" data-testid="mkt-home-answer">
          <div className="text-xs text-ink-3">Q. {last.q}</div>
          <div className="mt-1 max-h-72 overflow-y-auto whitespace-pre-wrap">{last.a}</div>
          <Link href="/assistant?space=marketing" className="mt-1 inline-block text-xs font-medium" style={{ color: C }}>{HOME_AI_LABEL}에서 이어서</Link>
        </div>
      )}
    </section>
  );
}

/** 화면 설정(폴시아 5): 카드 켜기/끄기·순서 — 사람별 덮어쓰기, 관리자는 회사 기본으로도. 대표 12/16 시안 뒤: 위 4개(숫자·승인·확인 필요·이번 주)는 자리가 정해져 있고, 순서는 아래 추가 카드에만 */
/** 자리가 정해진 카드(대표 12/16 시안) — 순서 단추 없음 */
const FIXED = ['kpi', 'approve', 'brief', 'week'];
function CardSettings({ home, onClose, onDone }: { home: Home; onClose: () => void; onDone: () => void }) {
  const { features } = useSession();
  const all = Object.keys(home.cardLabels).filter((k) => k !== 'chat' || !!features.aiChat); // 대표 12/31 'AI 대화 기본 꺼짐': 끈 회사는 입력창 카드를 고를 수 없음
  const [list, setList] = useState<string[]>([...home.cards.cards.filter((k) => all.includes(k)), ...all.filter((k) => !home.cards.cards.includes(k))]);
  const [on, setOn] = useState<Set<string>>(new Set(home.cards.cards));
  const move = (i: number, d: -1 | 1) => { const n = [...list]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; setList(n); };
  async function save(company: boolean) {
    try { await api('/api/marketing/home', { body: { action: 'cards', cards: [...list, ...Object.keys(home.cardLabels).filter((k) => !all.includes(k)) /* 가려 둔 카드 설정은 지우지 않음 */].filter((k) => on.has(k)), company } }); toast.ok(company ? '회사 기본으로 저장했습니다' : '내 홈 구성으로 저장했습니다'); onDone(); }
    catch (e: any) { toast.error(e.message); }
  }
  return (
    <Modal open onClose={onClose} title="화면 설정">
      <p className="mb-2 text-[13px] text-ink-3">보일 카드를 고릅니다. 숫자·승인할 콘텐츠·확인 필요·이번 주 게시는 자리가 정해져 있고, 나머지는 그 아래에 이 순서로 붙습니다.</p>
      <ul className="divide-y divide-line text-sm" data-testid="mkt-home-cards">
        {list.map((k, i) => (
          <li key={k} className="flex items-center gap-2 py-1.5">
            <input type="checkbox" checked={on.has(k)} onChange={(e) => { const s = new Set(on); if (e.target.checked) s.add(k); else s.delete(k); setOn(s); }} aria-label={home.cardLabels[k]} data-testid={`mkt-card-${k}`} />
            <span className="flex-1">{home.cardLabels[k]}</span>
            {FIXED.includes(k) ? <span className="text-xs text-ink-3">자리 고정</span> : <>
              <button type="button" onClick={() => move(i, -1)} className="rounded p-1 text-ink-3 hover:bg-slate-100" aria-label="위로"><ArrowUp className="size-4" /></button>
              <button type="button" onClick={() => move(i, 1)} className="rounded p-1 text-ink-3 hover:bg-slate-100" aria-label="아래로"><ArrowDown className="size-4" /></button></>}
          </li>))}
      </ul>
      <p className="mt-2 text-[13px] text-ink-3">{home.cards.mine ? '지금은 내 구성을 쓰고 있습니다' : home.cards.company ? '지금은 회사 기본 구성을 쓰고 있습니다' : '지금은 기본 구성입니다'}</p>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {home.cards.mine && <Button variant="secondary" onClick={async () => { await api('/api/marketing/home', { body: { action: 'cards', cards: [] } }); onDone(); }}>회사 기본으로 되돌리기</Button>}
        {home.canEdit && <Button variant="secondary" onClick={() => save(true)} data-testid="mkt-cards-company">회사 기본으로 저장</Button>}
        <Button onClick={() => save(false)} data-testid="mkt-cards-save">내 홈에 저장</Button>
      </div>
    </Modal>
  );
}

const Thumb = ({ media, mime, channel, size = 'size-14' }: { media: string | null; mime?: string | null; channel: string; size?: string }) => media
  ? <MediaThumb src={`/api/library/${media}/download?inline=1`} mime={mime} className={cx(size, 'shrink-0 rounded-input object-cover')} />
  : <span className={cx(size, 'flex shrink-0 items-center justify-center rounded-input border text-[12px] font-semibold')} style={{ background: `${CH_COLOR[channel] ?? CH_COLOR.other}12`, borderColor: `${CH_COLOR[channel] ?? CH_COLOR.other}33`, color: CH_COLOR[channel] ?? CH_COLOR.other }}>{channelLabel(channel).slice(0, 4)}</span>;

const STATE: Record<string, [string, string]> = { waiting: ['대기', 'bg-slate-100 text-ink-2'], running: ['실행 중', 'bg-blue-50 text-blue-800'], done: ['완료', 'bg-emerald-50 text-emerald-800'] };
/** '확인 필요' 줄마다 단추 하나(대표 12/16 시안) — 제안 종류별 단추 이름 */
const CHECK_BTN: [RegExp, string][] = [[/^media$/, '게시 일정 보기'], [/^drop:/, '광고 보기'], [/^calls$/, '전화 문의 보기'], [/^broken:/, '다시 연결하기'], [/^topic$/, '주제 적기']];
const checkBtn = (key: string) => CHECK_BTN.find(([r]) => r.test(key))?.[1] ?? '열기';
/** 이번 주 게시 상태: 게시 완료(초록 ✓) · 예약(승인됨, 회색) · 승인 전(승인 대기·수정 요청·보류, 주황) — 숫자 칸과 같은 기준 */
const weekState = (st: string): 'done' | 'planned' | 'before' => (st === 'published' ? 'done' : st === 'approved' ? 'planned' : 'before');
const WEEK_CHIP = { done: 'bg-emerald-50 text-emerald-800', planned: 'bg-slate-100 text-ink-2', before: 'bg-amber-50 text-amber-800' } as const;
const kstToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const Card = ({ children, className, ...p }: React.HTMLAttributes<HTMLElement>) => <section className={cx('rounded-card border border-line bg-white p-4 shadow-card', className)} {...p}>{children}</section>;
const CardHead = ({ title, href, link }: { title: React.ReactNode; href?: string; link?: string }) => (
  <h2 className="flex flex-wrap items-baseline justify-between gap-2 text-base font-bold"><span>{title}</span>{href && link && <Link href={href} className="text-sm font-medium hover:underline" style={{ color: C }}>{link}</Link>}</h2>);

/** 숫자 칸(대표 12/16 시안 '숫자 4칸') — 누르면 그 화면 */
function Kpi({ label, value, unit, sub, href, testid }: { label: string; value: string; unit?: string; sub: string; href: string; testid?: string }) {
  return (
    <Link href={href} className="block rounded-card border border-line bg-white p-4 shadow-card transition-colors hover:border-slate-300" data-testid="mkt-kpi" data-kpi={testid}>
      <div className="text-sm text-ink-2">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums text-ink">{value}{unit && <span className="ml-1 text-base font-semibold text-ink-3">{unit}</span>}</div>
      <div className="mt-1 line-clamp-2 text-[13px] text-ink-3" title={sub}>{sub}</div>
    </Link>
  );
}

/**
 * 마케팅 홈 — 대표 12/16 확정 시안(docs/handoff/mockups/2026-12-16/mkt-home.png, "이 시안대로 진행"). 위 → 아래:
 * 제목 + 이달 게시 목표 막대 · [화면 설정][AI 마케터에게 묻기] → 숫자 4칸(승인 대기 · 이번 주 게시 · 이번 달 광고비 · 이번 달 광고 문의)
 * → 왼쪽 '승인할 콘텐츠'(홈에서 바로 승인하지 않고 [검토하기]로 승인 화면) · 오른쪽 '확인 필요'(할 일마다 단추 하나) + 사업별 광고 표(합계 줄 = 위 '이번 달 광고비')
 * → 이번 주 게시 7칸(완료 초록 · 예약 회색). 예전 설명 띠·AI 작업 큐·매출 목표 빈 칸은 기본에서 뺌(화면 설정에서 다시 켤 수 있는 카드는 맨 아래).
 * 채널 0개면 '채널 연결 3단계', 끊긴 채널은 빨간 띠(로컬 10/19 그대로). 휴대폰(390)은 같은 순서를 한 열로.
 */
export function MarketingHome() {
  const { data, error, reload } = useApi<Home>('/api/marketing/home');
  const brief = useApi<Brief>('/api/marketing/ad-ops/brief');
  const aiChat = !!useSession().features.aiChat; // 대표 12/31 'AI 대화 기본 꺼짐': 묻기 카드·단추·창은 켠 회사만
  const inApp = useInApp(); // 298차 #861: 앱 안에서는 추가 구매 금액·'요금제를 올려 주세요' 없이 관리자 문의만
  const [naver, setNaver] = useState(false); const [cfg, setCfg] = useState(false); const [ask, setAsk] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set()); const [busy, setBusy] = useState<string | null>(null); const [assignOpen, setAssignOpen] = useState(false);
  const [started, setStarted] = useState<StartRes | null>(null); // #264-2 M1 시작 3칸 뒤 다음 할 일
  const [nextClosed, setNextClosed] = useState(false); // [닫기]는 이 화면에서만 — 첫 시안 전이면 다시 들어올 때 또 보임
  // 대표 12/27: 다른 화면으로 넘어가지 않게 — [검토하기]·이번 주 게시 칩은 콘텐츠 상세를, 칸의 [+]는 새 콘텐츠를 홈 위 창으로(바뀌면 홈 데이터만 다시 읽음)
  const [detail, setDetail] = useState<string | null>(null); const [newDay, setNewDay] = useState<string | null>(null);
  // 상세를 연 채 새로 고침하면 주소의 ?c=<id> 로 같은 상세를 다시 엶(승인함·캘린더와 같은 방식)
  useEffect(() => { const c = new URLSearchParams(window.location.search).get('c'); if (c) setDetail(c); }, []);
  if (error) return <div className="mx-auto max-w-6xl text-sm text-red-700" data-testid="space-home-marketing">{error.message}</div>;
  if (!data) return <div className="mx-auto max-w-6xl" data-testid="space-home-marketing"><Skeleton className="h-40" /></div>;
  const chs = data.channels;
  const linked = chs.filter((c) => c.kind !== 'helper' && (c.state === 'connected' || c.state === 'broken')).length;
  const broken = chs.filter((c) => c.state === 'broken');
  const on = (k: string) => data.cards.cards.includes(k);
  async function act(body: Record<string, unknown>, key: string, okMsg: string) {
    setBusy(key);
    try { await api('/api/marketing/home', { body }); toast.ok(okMsg); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  }
  // 사업별 광고 — 표 합계 = 숫자 칸 '이번 달 광고비'(같은 이름 = 같은 숫자, CHAT_REQUEST 12/16 B절)
  const b = brief.data;
  const allRows = b ? [...b.brands, ...(b.unbranded ? [b.unbranded] : [])] : [];
  const adRows = allRows.filter((r) => r.cost > 0 || (r.plan ?? 0) > 0 || r.clicks > 0 || r.leads > 0); // 표는 실적·예산 있는 사업만, 합계는 전체
  const sum = allRows.reduce((a, r) => ({ cost: a.cost + r.cost, plan: a.plan + (r.plan ?? 0), clicks: a.clicks + r.clicks, leads: a.leads + r.leads }), { cost: 0, plan: 0, clicks: 0, leads: 0 });
  const pct = (cost: number, plan: number) => (plan > 0 ? `${Math.round((cost / plan) * 100)}%` : '—');
  const month = Number((b?.month ?? new Date().toISOString().slice(0, 7)).slice(5, 7));
  // 확인 필요: 서버 제안(승인 대기는 왼쪽 목록과 같아 뺌) + 사업별 광고 할 일 첫 줄
  const checks = [
    ...data.suggestions.filter((s) => s.key !== 'approve').map((s) => ({ key: s.key, title: s.title, detail: s.detail, href: s.href, btn: checkBtn(s.key) })),
    ...adRows.filter((r) => r.todos[0]).map((r) => ({ key: `brief:${r.brandId ?? 'none'}`, title: `${r.name} — ${r.todos[0]}`, detail: '', href: r.brandId ? `/s/marketing/ads?brand=${r.brandId}` : '/s/marketing/ads', btn: '광고 보기' })),
  ];
  const weekCount = (k: 'done' | 'planned' | 'before') => data.week.reduce((a, d) => a + d.posts.filter((p) => weekState(p.status) === k).length, 0);
  const weekTotal = data.week.reduce((a, d) => a + d.posts.length, 0);
  const weekDone = weekCount('done'), weekPlanned = weekCount('planned'), weekBefore = weekCount('before');
  const today = kstToday(); const both = on('approve') && on('brief');
  const briefErr = !b && brief.error ? '광고 집계를 불러오지 못했습니다' : null;
  const g = data.goal; const gt = g?.posts.target ?? null; const gp = g && gt ? Math.min(100, Math.round((g.posts.done / gt) * 100)) : 0;
  // AI 대화를 끈 회사: 예전에 맡긴 문서는 대화 화면 대신 파일을 바로 받고, 보낼 수 없는 대화 제안 줄은 뺌
  const queue = aiChat ? data.queue : data.queue.filter((q) => q.kind !== 'proposal');
  const docLink = (id: string, title: string, ready: boolean, cls: string) => (ready ? <a href={`/api/ai/doc-jobs/${id}/file`} className={cx(cls, 'hover:underline')}>{title}</a> : <span className={cls}>{title}</span>);
  const extras: Record<string, React.ReactNode> = {
    chat: aiChat ? <HomeChat key="chat" /> : null,
    queue: <Card key="queue" data-testid="mkt-home-queue">
      <CardHead title={<>AI 작업 진행 <span className="text-sm font-normal text-ink-3">대기 → 실행 중 → 완료</span></>} href="/s/marketing/automation" link="AI 콘텐츠 만들기" />
      {queue.length ? <ul className="mt-1 divide-y divide-line text-sm">{queue.map((q) => (
        <li key={`${q.kind}:${q.id}`} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="mkt-queue-row" data-state={q.state}>
          <span className={cx('rounded-full px-2 py-0.5 text-[12px] font-medium', STATE[q.state][1])}>{STATE[q.state][0]}</span>
          {q.night && <Moon className="size-3.5 text-ink-3" aria-label="야간 실행" />}
          {q.kind === 'doc' && !aiChat ? docLink(q.id, q.title, q.state === 'done' && !q.note, 'min-w-0 flex-1 truncate') : <Link href={q.href} className="min-w-0 flex-1 truncate hover:underline">{q.title}</Link>}
          {q.note && <span className="text-xs text-ink-3">{q.note}</span>}
          {q.at && <span className="text-xs text-ink-3">{whenLabel(q.at)}</span>}
          {q.canRun && <Button size="sm" variant="secondary" disabled={busy === q.id} onClick={() => act({ action: 'run', kind: q.kind, id: q.id }, q.id, '실행했습니다')} data-testid="mkt-queue-run"><Play className="size-3.5" />지금 실행</Button>}
          {q.canNight && <Button size="sm" variant="secondary" disabled={busy === q.id} onClick={() => act({ action: 'night', kind: q.kind, id: q.id }, q.id, '오늘 밤 22시에 실행합니다')} data-testid="mkt-queue-night"><Moon className="size-3.5" />야간 실행 예약</Button>}
        </li>))}</ul>
        : <p className="mt-1 text-sm text-ink-3">기다리는 AI 작업이 없습니다.</p>}
      {data.night.length > 0 && <div className="mt-3 rounded-input bg-slate-50 p-2 text-sm" data-testid="mkt-home-night">
        <div className="font-semibold"><Moon className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />밤사이 결과 <span className="font-normal text-ink-3">{data.night.length}건</span></div>
        <ul className="mt-1 space-y-0.5 text-[13px]">{data.night.map((n) => <li key={n.id}>{n.kind === 'doc' && !aiChat ? docLink(n.id, n.title, true, '') : <Link href={n.kind === 'doc' ? '/assistant?space=marketing' : `/s/marketing/approvals?c=${n.id}`} className="hover:underline">{n.title}</Link>}</li>)}</ul>
      </div>}
    </Card>,
    perf: <Card key="perf" data-testid="mkt-home-perf">
      <CardHead title={<>최근 7일 성과 <span className="text-sm font-normal text-ink-3">광고·문의</span></>} href="/s/marketing/ads" link="광고 성과 열기" />
      {(() => { const cost7 = data.perf.reduce((a, p) => a + p.cost, 0), calls7 = data.perf.reduce((a, p) => a + p.calls, 0); const maxCost = Math.max(1, ...data.perf.map((p) => p.cost)); return <>
        <dl className="mt-2 grid grid-cols-3 divide-x divide-line text-sm">{([['광고비', won(cost7)], ['전화·문의', `${calls7}건`], ['문의 1건당', calls7 ? won(cost7 / calls7) : '—']] as [string, string][]).map(([l, v]) => <div key={l} className="px-3 first:pl-0" data-testid="mkt-perf-card"><dt className="text-xs text-ink-2">{l}</dt><dd className="text-base font-semibold tabular-nums">{v}</dd></div>)}</dl>
        <div className="mt-2 grid h-12 grid-cols-7 items-end gap-2" role="img" aria-label="최근 7일 광고비" data-testid="mkt-perf-chart">{data.perf.map((p) => <span key={p.day} className="rounded-t bg-slate-300" style={{ height: `${Math.max(4, (p.cost / maxCost) * 100)}%` }} title={`${dayShort(p.day)} ${won(p.cost)} · 문의 ${p.calls}`} />)}</div>
        <div className="mt-0.5 grid grid-cols-7 gap-2 text-center text-xs tabular-nums text-ink-3" aria-hidden>{data.perf.map((p) => <span key={p.day}>{dayShort(p.day)}</span>)}</div></>; })()}
      <div className="mt-3 border-t border-line pt-2 text-[13px] text-ink-2" data-testid="mkt-home-ads">{data.ads
        ? <>광고 켜짐 {data.ads.on} · 꺼짐 {data.ads.off}{data.ads.monthlyCap !== null && <> · 월 상한 {won(data.ads.monthlyCap)}{data.ads.stopped && <span className="ml-1 rounded-full bg-red-50 px-1.5 text-xs text-red-700">상한 도달</span>}</>} · 오늘 지출 {won(data.ads.today)}{data.ads.suggestions ? ` · 개선안 ${data.ads.suggestions}건 승인 대기` : ''}</>
        : '광고 계정을 연결하면 광고 상태와 오늘 지출이 여기에 보입니다.'}</div>
    </Card>,
    recent: <section key="recent" className="grid gap-3 md:grid-cols-2" data-testid="mkt-home-recent">
      <Card>
        <CardHead title="최근 게시물" href="/s/marketing/calendar" link="게시 일정 열기" />
        {data.recent.length ? <div className="mt-2 grid grid-cols-3 gap-1.5">{data.recent.map((r) => <a key={r.id} href={r.published_url ?? `/s/marketing/approvals?c=${r.id}`} target={r.published_url ? '_blank' : undefined} rel="noopener noreferrer" className="block" title={r.title} data-testid="mkt-recent"><Thumb media={r.media} mime={(r as any).mediaMime} channel={r.channel} size="aspect-square w-full" /><div className="mt-0.5 truncate text-xs text-ink-2">{r.title}</div></a>)}</div>
          : <p className="mt-1 text-sm text-ink-3">아직 게시한 글이 없습니다.</p>}
      </Card>
      <Card data-testid="mkt-home-suggest">
        <CardHead title={<>할 일을 업무로 <span className="text-sm font-normal text-ink-3">{data.suggestions.length}개</span></>} />
        {data.suggestions.length ? <ul className="mt-1 space-y-1 text-sm">{data.suggestions.map((s) => (
          <li key={s.key} className="flex items-start gap-2" data-testid="mkt-suggest-row">
            <input type="checkbox" className="mt-1" checked={picked.has(s.key)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(s.key); else n.delete(s.key); setPicked(n); }} aria-label={s.title} />
            <span className="min-w-0 flex-1"><Link href={s.href} className="font-medium hover:underline">{s.title}</Link><span className="block text-[13px] text-ink-3">{s.detail}</span></span>
          </li>))}</ul> : <p className="mt-1 text-sm text-ink-3">지금 당장 할 일이 없습니다</p>}
        {/* #1124(대표 11/22): 담당 고르기 — 처음 고른 사람이 주 담당 */}
        <AssignDialog open={assignOpen} onClose={() => setAssignOpen(false)} title="할 일 → 업무로 만들기" note={`고른 할 일 ${picked.size}개를 업무로 만듭니다. 담당을 고르세요.`} space="marketing" busy={busy === 'task'} okLabel="업무 만들기"
          onOk={async (ids) => { await act({ action: 'task', keys: [...picked], assigneeIds: ids }, 'task', '업무로 만들었습니다'); setPicked(new Set()); setAssignOpen(false); }} />
        {data.suggestions.length > 0 && <Button size="sm" className="mt-2" disabled={!picked.size || busy === 'task'} onClick={() => setAssignOpen(true)} data-testid="mkt-suggest-task">업무로 만들기{picked.size ? ` (${picked.size})` : ''}</Button>}
      </Card>
    </section>,
    channels: <section key="channels" className="rounded-card border border-line bg-white px-4 py-3 shadow-card" data-testid="mkt-home-channels">
      <Link href="/s/marketing/connections" className="flex flex-wrap gap-x-3 gap-y-1.5 text-[13px]" data-testid="mkt-channel-line">
        <span className="font-semibold">채널 연결</span>
        {chs.map((c) => <span key={c.key} className="inline-flex items-center gap-1" data-testid="mkt-channel-dot" data-state={c.state} title={`${c.label}: ${CH_STATE[c.state]}`}>
          <span className="size-2 rounded-full" style={{ background: CH_DOT[c.state] }} />{c.label}{c.state !== 'connected' ? <span className="text-ink-3">· {CH_STATE[c.state]}</span> : null}</span>)}
      </Link>
    </section>,
  };
  const CORE = ['kpi', 'approve', 'brief', 'week'];
  return (
    <div className="mx-auto max-w-6xl space-y-4" data-testid="space-home-marketing">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-ink">마케팅 홈</h1>
          {g && gt ? <Link href="/s/marketing/goals" className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2 hover:text-ink" data-testid="mkt-home-goal">
            <span>{Number(g.month.slice(5, 7))}월 게시 목표 <b className="tabular-nums text-ink" data-testid="mkt-goal-게시">{g.posts.done}/{gt}건</b>{g.status === 'pending' && <span className="ml-1 rounded-full bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-800">초안 — 승인 필요</span>}</span>
            <span className="h-2 w-40 overflow-hidden rounded-full bg-slate-100" aria-hidden><span className="block h-full rounded-full" style={{ width: `${gp}%`, background: C }} /></span>
            <span className="tabular-nums text-ink-3">{gp}%</span><span className="font-medium" style={{ color: C }}>마케팅 계획 보기</span>
          </Link> : data.canEdit ? <Link href="/s/marketing/goals" className="mt-1 inline-block text-sm font-medium hover:underline" style={{ color: C }} data-testid="mkt-home-goal-none">이번 달 게시 목표 정하기</Link> : null}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="secondary" size="sm" onClick={() => setCfg(true)} data-testid="mkt-home-config"><Settings2 className="size-4" />화면 설정</Button>
          {aiChat && <Button variant="secondary" size="sm" onClick={() => setAsk(true)} data-testid="mkt-home-ask-open"><MessageSquareText className="size-4" />{HOME_AI_LABEL}에게 묻기</Button>}
        </div>
      </header>
      {broken.map((c) => (
        <div key={c.key} className="flex flex-wrap items-center gap-2 rounded-card border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="mkt-broken-banner">
          <span className="min-w-0 flex-1"><b>{c.label}</b> — <span data-testid="mkt-broken-reason">{c.plain ?? '연결이 끊겼습니다'}</span></span>
          {data.canEdit && <ConnectButton ch={c} onNaver={() => setNaver(true)} label="다시 연결" />}
        </div>))}
      {started ? <MktStartNext r={started} onClose={() => { setStarted(null); setNextClosed(true); }} />
        : data.start?.show ? <MktStart brandName={data.start.brandName ?? ''} trial={data.start.trial} onDone={(r) => { setStarted(r); reload(); }} />
        : data.start?.next && !nextClosed && <MktStartNext r={data.start.next} onClose={() => setNextClosed(true)} />}
      {linked === 0 && data.canEdit && <ChannelSetup channels={chs} onNaver={() => setNaver(true)} />}
      {/* 대표 10/20 15:40 (#103): 이번 달 제작이 다 떨어졌을 때만 안내 */}
      {data.production?.over && <Link href="/s/marketing/automation" className="block rounded-card border border-red-200 bg-red-50/40 p-3 text-sm text-red-800" data-testid="mkt-home-production">{inApp ? '이번 달 제작 가능량을 모두 썼습니다 — 회사 관리자에게 문의하세요.' : data.production.overMessage ?? '이번 달 제작 가능량을 모두 썼습니다'}</Link>}

      {on('kpi') && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="mkt-home-kpi">
        <Kpi label="승인 대기" value={String(data.kpi.approvals)} sub={`콘텐츠 ${data.kpi.approvalsDetail.contents} · 광고 ${data.kpi.approvalsDetail.adPlans}`} href="/s/marketing/approvals" testid="approvals" />
        <Kpi label="이번 주 게시" value={String(weekDone)} unit={`/ ${weekTotal}건`} sub={`완료 ${weekDone} · 예약 ${weekPlanned}${weekBefore ? ` · 승인 전 ${weekBefore}` : ''}`} href="/s/marketing/calendar" testid="week" />
        <Kpi label="이번 달 광고비" value={b ? won(sum.cost) : '—'} sub={!b ? briefErr ?? '불러오는 중' : sum.plan > 0 ? `월 예산 ${won(sum.plan)}의 ${pct(sum.cost, sum.plan)}` : adRows.length ? '이번 달 예산 없음' : '이번 달 광고 집행 없음'} href="/s/marketing/ad-ops" testid="adcost" />
        <Kpi label="이번 달 광고 문의" value={!b ? '—' : b.tracked ? n0(sum.leads) : '확인 필요'} unit={b?.tracked ? '건' : undefined} sub={!b ? briefErr ?? '불러오는 중' : `클릭 ${n0(sum.clicks)}${b.tracked ? '' : ' · 문의 추적이 꺼져 있어 셀 수 없음'}`} href="/s/marketing/ads" testid="leads" />
      </div>}

      {(on('approve') || on('brief')) && <div className={cx('grid grid-cols-1 gap-4', both && 'lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]')}>
        {on('approve') && <Card data-testid="mkt-home-now" className={cx('order-2 min-w-0 self-start', both && 'lg:order-none lg:col-start-1 lg:row-span-2 lg:row-start-1')}>
          <CardHead title={<>승인할 콘텐츠 <span className="tabular-nums">{data.kpi.approvalsDetail.contents}</span></>} href="/s/marketing/approvals" link="승인·요청에서 모두 보기" />
          {data.approve.length ? <ul className="mt-2 divide-y divide-line">{data.approve.map((c, i) => (
            <li key={c.id} className={cx('items-center gap-3 py-3', i >= 3 ? 'hidden sm:flex' : 'flex')} data-testid="mkt-home-approve">
              <Thumb media={c.media} mime={(c as any).mediaMime} channel={c.channel} size="size-10 sm:size-12" />
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 text-[15px] font-semibold sm:line-clamp-1" title={c.title}>{c.title}</div>
                <div className="mt-0.5 text-[13px] text-ink-2 sm:truncate">{[c.brand, channelLabel(c.channel, c.kind), `${whenFull(c.scheduled_at)} 게시`].filter(Boolean).join(' · ')}</div>
              </div>
              <Link href={`/s/marketing/approvals?c=${c.id}`} onClick={(e) => { if (newTabClick(e)) return; e.preventDefault(); setDetail(c.id); }} className="shrink-0 rounded-input border border-line bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50" data-testid="mkt-home-preview">검토하기</Link>
            </li>))}</ul>
            : <p className="mt-2 text-sm text-ink-3">승인할 콘텐츠가 없습니다. 새 시안이 올라오면 게시가 가까운 순서로 여기에 보입니다.</p>}
        </Card>}
        {on('brief') && <>
          <Card data-testid="mkt-home-check" className={cx('order-1 min-w-0', both && 'lg:order-none lg:col-start-2 lg:row-start-1')}>
            <CardHead title={<>확인 필요 <span className="tabular-nums">{checks.length}</span></>} />
            {checks.length ? <ul className="mt-1 divide-y divide-line">{checks.map((x) => (
              <li key={x.key} className="flex items-center gap-3 py-2.5" data-testid="mkt-check-row">
                <div className="flex min-w-0 flex-1 gap-2 text-sm"><span className="mt-1.5 size-2 shrink-0 rounded-full bg-amber-500" aria-hidden /><span className="min-w-0">{x.title}{x.detail && <span className="block text-[13px] text-ink-2">{x.detail}</span>}</span></div>
                <Link href={x.href} className="shrink-0 rounded-input border border-line bg-white px-2.5 py-1 text-[13px] font-medium hover:bg-slate-50">{x.btn}</Link>
              </li>))}</ul>
              : <p className="mt-1 text-sm text-ink-3">지금 확인할 것이 없습니다.</p>}
          </Card>
          {briefErr && <Card data-testid="mkt-home-brief-error" className={cx('order-3 min-w-0 self-start text-sm', both && 'lg:order-none lg:col-start-2 lg:row-start-2')}>
            <CardHead title="사업별 광고" />
            <p className="mt-1 text-ink-2">{briefErr}. 잠시 뒤 다시 불러오세요.</p>
            <Button size="sm" variant="secondary" className="mt-2" onClick={() => brief.reload()}>다시 불러오기</Button>
          </Card>}
          {b && <Card data-testid="mkt-home-brief" className={cx('order-3 min-w-0 self-start', both && 'lg:order-none lg:col-start-2 lg:row-start-2')}>
            <CardHead title={`사업별 광고 (${month}월)`} href="/s/marketing/ads" link="광고·성과 열기" />
            {adRows.length ? <div className="-mx-1 mt-2 overflow-x-auto px-1"><table className="w-full min-w-[300px] text-[13px] tabular-nums sm:text-sm">
              <thead><tr className="border-b border-line text-left text-xs text-ink-2"><th className="py-2 font-medium">사업</th><th className="py-2 pl-3 text-right font-medium">광고비</th><th className="py-2 pl-3 text-right font-medium">예산 대비</th><th className="py-2 pl-3 text-right font-medium">클릭</th><th className="py-2 pl-3 text-right font-medium">문의</th></tr></thead>
              <tbody className="divide-y divide-line">{adRows.map((r) => (
                <tr key={r.brandId ?? 'none'} data-testid="mkt-home-brief-row" data-brand={r.name}>
                  <td className="py-2"><span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: r.color ?? '#94A3B8' }} aria-hidden />{r.brandId ? <Link href={`/s/marketing/ads?brand=${r.brandId}`} className="hover:underline">{r.name}</Link> : r.name}</span></td>
                  <td className="py-2 pl-3 text-right">{won(r.cost)}</td><td className="py-2 pl-3 text-right text-ink-2">{r.plan ? pct(r.cost, r.plan) : '—'}</td>
                  <td className="py-2 pl-3 text-right text-ink-2">{n0(r.clicks)}</td><td className={cx('py-2 pl-3 text-right', !b.tracked && 'text-ink-3')}>{b.tracked ? `${n0(r.leads)}건` : '확인 필요'}</td>
                </tr>))}</tbody>
              {adRows.length > 1 && <tfoot><tr className="border-t border-line font-semibold" data-testid="mkt-home-brief-sum"><td className="py-2">합계</td><td className="py-2 pl-3 text-right">{won(sum.cost)}</td><td className="py-2 pl-3 text-right">{pct(sum.cost, sum.plan)}</td><td className="py-2 pl-3 text-right">{n0(sum.clicks)}</td><td className="py-2 pl-3 text-right">{b.tracked ? `${n0(sum.leads)}건` : '확인 필요'}</td></tr></tfoot>}
            </table></div>
              : <p className="mt-1 text-sm text-ink-3">이번 달 광고 집행이 없습니다. <Link href="/s/marketing/ad-ops" className="font-medium hover:underline" style={{ color: C }}>광고 관리</Link></p>}
          </Card>}
        </>}
      </div>}

      {on('week') && <Card data-testid="mkt-home-week">
        <CardHead title={<>이번 주 게시 <span className="tabular-nums">{weekTotal}건</span></>} href="/s/marketing/calendar" link="게시 일정 열기" />
        {/* 넓은 화면: 7칸 가로 · 휴대폰: 하루 한 줄(가로로 밀지 않게) */}
        <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-7 sm:gap-2">{data.week.map((d) => (
          <div key={d.day} className={cx('flex min-w-0 items-start gap-3 rounded-input border px-2.5 py-2 sm:block sm:min-h-[92px] sm:p-2', d.day === today ? 'border-brand-600 bg-slate-50' : d.day < today ? 'border-line bg-slate-50/60' : 'border-line hover:border-slate-300')} data-testid="mkt-week-day" data-day={d.day}>
            {/* 대표 12/27: 칸 머리는 그 날짜 주로 콘텐츠 캘린더(?w=), [+]는 그 날짜 새 콘텐츠를 이 자리 창으로 */}
            <div className="flex w-16 shrink-0 items-start justify-between gap-1 pt-0.5 sm:w-auto sm:pt-0">
              <Link href={`/s/marketing/calendar?w=${d.day}&m=${d.day.slice(0, 7)}`} className={cx('text-[13px] hover:underline', d.day === today ? 'font-semibold text-ink' : 'text-ink-2')} data-testid="mkt-week-day-link">{dnum(d.day)} {wd(d.day)}{d.day === today && ' 오늘'}</Link>
              {d.day >= today && <button type="button" onClick={() => setNewDay(d.day)} className="hidden rounded p-0.5 text-ink-3 hover:bg-white hover:text-ink sm:block" aria-label={`${dayShort(d.day)} 새 콘텐츠`} title="이 날짜에 새 콘텐츠" data-testid="mkt-week-add"><Plus className="size-3.5" aria-hidden /></button>}
            </div>
            <div className="flex min-w-0 flex-1 flex-wrap gap-1 sm:mt-1.5 sm:block sm:space-y-1">{d.posts.map((p) => (
              <button type="button" key={p.id} onClick={() => setDetail(p.id)} className={cx('block max-w-full truncate rounded px-1.5 py-0.5 text-left text-xs hover:ring-1 hover:ring-slate-300 sm:w-full', WEEK_CHIP[weekState(p.status)])} data-state={weekState(p.status)} title={`${p.title} — ${[p.brand, formatLabel(p.channel, p.kind ?? null)].filter(Boolean).join(' · ')}`} data-testid="mkt-week-row">
                {weekState(p.status) === 'done' && '✓ '}{[p.brand, formatLabel(p.channel, p.kind ?? null)].filter(Boolean).join(' · ')}</button>))}
              {!d.posts.length && <span className="pt-0.5 text-xs text-ink-3 sm:hidden">게시 없음</span>}
              {d.day >= today && <button type="button" onClick={() => setNewDay(d.day)} className="rounded px-1.5 py-0.5 text-xs text-ink-3 hover:bg-white hover:text-ink sm:hidden" aria-label={`${dayShort(d.day)} 새 콘텐츠`} data-testid="mkt-week-add-m">+ 추가</button>}</div>
          </div>))}</div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2" data-testid="mkt-week-legend"><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-emerald-100" aria-hidden />✓ 게시 완료 {weekDone}</span><span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-slate-200" aria-hidden />예약 {weekPlanned}</span>{weekBefore > 0 && <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-amber-100" aria-hidden />승인 전 {weekBefore}</span>}</div>
      </Card>}

      {data.cards.cards.filter((k) => !CORE.includes(k) && on(k)).map((k) => extras[k])}
      {aiChat && <Modal open={ask} onClose={() => setAsk(false)} title={`${HOME_AI_LABEL}에게 묻기`}><HomeChat inModal /></Modal>}
      {naver && <NaverForm onClose={() => setNaver(false)} onDone={() => { setNaver(false); reload(); }} />}
      {cfg && <CardSettings home={data} onClose={() => setCfg(false)} onDone={() => { setCfg(false); reload(); }} />}
      {detail && <ContentDetail id={detail} onClose={() => setDetail(null)} onChange={reload} />}
      {newDay && <NewContent date={newDay} onClose={() => setNewDay(null)} onDone={reload} />}
    </div>
  );
}
