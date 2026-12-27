'use client';
import { dtf } from '@/lib/dtf';
import { AiAsk, AI_ASK_EXAMPLES } from '@/components/AiAsk';
import { MediaThumb } from '@/components/MediaView';
import Link from 'next/link';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { useUrlState } from '@/components/urlState';
import { api, useApi } from '@/components/client';
import { useSession, useTerms } from '@/components/session';
import { useBackClose } from '@/components/backClose';
import { Button, ErrorBox, Field, Modal, Skeleton, cx, fmtDateTime, inputCls, toast } from '@/components/ui';
import { PublishHelper } from './PublishHelper';
import { ScrollX } from './ScrollX';
import { MediaPick } from './MediaPick';
import { ApprovalCard, BrandChip, CardMediaGate, canDrawVisual, decideMessage, needsVisual, StatusChip, channelLabel, deadlineLabel, formatLabel, whenLabel, type CardContent, type DecideRevision, WhyBox } from './ApprovalCard';
import { VersionCompare, requestLabel } from './VersionCompare';
import { ProposalCard, BudgetCard } from './Ops';
import { GoalCard, type Goal } from './Goals';
import { MetaDraftCard, type MetaPlanRow } from './MetaAuto';
import { ConceptSetCard, type ConceptSet } from './Concepts';
import { QualityPanel, type QReport } from './QualityPanel';
import { ChannelPreview } from './ChannelPreview';
import { AssignDialog } from '@/components/AssigneePicker';
import { MODE_HINT, MODE_LABEL, ModeChip, ModeToggle, type Mode } from './ModeToggle';
import { BriefPeek } from './Studio';
import { newTabClick } from './inPlace';
import { FEED_PAGE_RULE, pagesShort, photoNeeded, photoNeedLabel, STORY_FRAME_RULE, textOk } from '@/lib/mktMediaRules';

const C = 'rgb(var(--brand-600))';
export const CHANNELS: Record<string, string> = { instagram: '인스타그램', facebook: '페이스북', threads: '스레드', blog: '블로그', youtube: '유튜브', naver_place: '네이버 플레이스', other: '기타' };
const CH_COLOR: Record<string, string> = { instagram: '#DB2777', facebook: '#2563EB', threads: '#111827', blog: '#16A34A', youtube: '#DC2626', naver_place: '#059669', other: '#64748B' };
const STATUS: Record<string, string> = { pending: '승인 대기', approved: '승인됨', changes: '수정 요청', hold: '보류', published: '게시됨', draft: '초안' };
type Content = { id: string; title: string; channel: string; status: string; scheduled_at: string | null; current_version: number; approved_version: number | null; brand: string | null; body: string; media_count: number; created_by_name: string; deadline: string | null; published_url: string | null };

export type HomeCh = { key: string; label: string; kind: 'publish' | 'ads' | 'helper'; state: 'connected' | 'broken' | 'none' | 'helper'; account: string | null; error: string | null; plain?: string | null; connect: string | null; pending: string | null; signup: string; ask: string };
export type WeekPost = { id: string; title: string; channel: string; kind: string | null; status: string; scheduled_at: string; brand: string | null; failed: boolean; late: boolean };
export const CH_DOT: Record<HomeCh['state'], string> = { connected: '#16A34A', helper: '#16A34A', broken: '#DC2626', none: '#94A3B8' };
export const CH_STATE: Record<HomeCh['state'], string> = { connected: '연결됨', helper: '게시 도우미', broken: '끊김', none: '연결 안 함' };

/** 채널 [연결] 하나: OAuth 주소면 이동, 네이버 검색광고는 입력 창, 준비 중이면 사유 */
export function ConnectButton({ ch, onNaver, label }: { ch: HomeCh; onNaver: () => void; label?: string }) {
  if (ch.connect === 'naver_form') return <Button size="sm" onClick={onNaver} data-testid={`home-connect-${ch.key}`}>{label ?? '연결'}</Button>;
  if (ch.connect) return <a href={ch.connect} className="rounded-input px-3 py-1.5 text-xs font-medium text-white" style={{ background: C }} data-testid={`home-connect-${ch.key}`}>{label ?? '연결'}</a>;
  return <span className="text-[12px] text-ink-3" data-testid={`home-connect-${ch.key}`}>{ch.pending}</span>;
}

/** 처음 가입한 회사: 채널 고르기 → ① 계정 있나요? → ② 없으면 만들기 → ③ [연결] (연결 계정 화면으로 가지 않고 여기서) */
export function ChannelSetup({ channels, onNaver }: { channels: HomeCh[]; onNaver: () => void }) {
  const list = channels.filter((c) => c.kind !== 'helper');
  const [key, setKey] = useState(list[0]?.key ?? ''); const [has, setHas] = useState<boolean | null>(null);
  const ch = list.find((c) => c.key === key);
  return (
    <section className="rounded-card border-2 border-brand-300 bg-white p-4 shadow-card" data-testid="mkt-channel-setup">
      <h2 className="text-base font-bold">채널 연결 3단계</h2>
      <p className="text-xs text-ink-2">연결한 채널은 승인한 시안을 워크인에서 바로 게시하고, 연결 전에는 게시 도우미(복사·열기)로 올립니다.</p>
      <div className="mt-2 flex flex-wrap gap-1.5">{list.map((c) => <button key={c.key} type="button" onClick={() => { setKey(c.key); setHas(null); }} className={cx('rounded-full border px-2.5 py-1 text-xs', key === c.key ? 'border-brand-500 bg-brand-50 font-semibold text-brand-800' : 'border-line')} data-testid="setup-channel">{c.label}</button>)}</div>
      {ch && <ol className="mt-3 space-y-2 text-sm">
        <li data-testid="setup-step-1"><span className="font-semibold">1.</span> {ch.ask}
          <span className="ml-2 inline-flex gap-1"><Button size="sm" variant={has === true ? 'primary' : 'secondary'} onClick={() => setHas(true)} data-testid="setup-yes">있어요</Button><Button size="sm" variant={has === false ? 'primary' : 'secondary'} onClick={() => setHas(false)} data-testid="setup-no">없어요</Button></span></li>
        {has === false && <li data-testid="setup-step-2"><span className="font-semibold">2.</span> 먼저 계정을 만드세요 — <a href={ch.signup} target="_blank" rel="noopener" className="font-medium underline" style={{ color: C }} data-testid="setup-signup">{ch.label} 계정 만들기 ↗</a> <span className="text-xs text-ink-3">(만든 뒤 아래 [연결])</span></li>}
        {has !== null && <li className="flex flex-wrap items-center gap-2" data-testid="setup-step-3"><span className="font-semibold">{has ? '2.' : '3.'}</span> <ConnectButton ch={ch} onNaver={onNaver} label={`${ch.label} 연결`} /></li>}
      </ol>}
    </section>
  );
}

/** 지금 승인할 것 한 줄: 마감 시각 + 카드 안 [승인]/[수정 요청] */
export function ApproveRow({ c, canDecide, onDone }: { c: CardContent; canDecide: boolean; onDone: () => void }) {
  const [mode, setMode] = useState<'idle' | 'changes'>('idle'); const [memo, setMemo] = useState(''); const [busy, setBusy] = useState(false);
  async function decide(decision: 'approve' | 'changes') {
    setBusy(true);
    try { await api(`/api/marketing/contents/${c.id}/decide`, { body: { version: c.current_version, decision, comment: decision === 'changes' ? memo.trim() : undefined } }); toast.ok(decision === 'approve' ? '승인했습니다' : '수정을 요청했습니다'); onDone(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <li className="py-2 text-sm" data-testid="mkt-home-row">
      <div className="flex flex-wrap items-center gap-1.5">
        <Link href={`/s/marketing/approvals?c=${c.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">{c.title}</Link>
        {c.deadline && <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[12px] font-semibold text-orange-800" data-testid="mkt-home-deadline">{whenLabel(c.deadline)}까지</span>}
      </div>
      <p className="text-xs text-ink-2">{[c.brand, channelLabel(c.channel, c.kind)].filter(Boolean).join(' · ')} · {whenLabel(c.scheduled_at)} 게시{c.current_version > 1 ? ` · 수정본 v${c.current_version}` : ''}</p>
      {/* #516 (c): 시안 없는 글(홈은 첫 시안 id 만 받음)은 [승인] 대신 승인함 [지금 만들기]로 */}
      {!canDecide ? null : mode === 'idle' ? <div className="mt-1 flex flex-wrap items-center gap-1.5">{'media' in c && !(c as { media?: string | null }).media && !textOk(c.channel)
        ? <Link href={`/s/marketing/approvals?c=${c.id}`} className="text-xs font-semibold text-red-700 underline" data-testid="home-no-visual">시안 없음 — 승인함에서 [지금 만들기]</Link>
        : <Button size="sm" disabled={busy} onClick={() => decide('approve')} data-testid="home-approve">승인</Button>}<Button size="sm" variant="secondary" onClick={() => setMode('changes')} data-testid="home-changes">수정 요청</Button></div>
        : <div className="mt-1 flex flex-wrap gap-1.5"><input className={cx(inputCls, 'min-w-0 flex-1')} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="무엇을 고칠지(두 글자 이상)" aria-label="수정 요청 메모" data-testid="home-changes-memo" />
          <Button size="sm" disabled={busy || memo.trim().length < 2} onClick={() => decide('changes')} data-testid="home-changes-send">보내기</Button><Button size="sm" variant="secondary" onClick={() => setMode('idle')}>취소</Button></div>}
    </li>
  );
}

/** ⑥(대표 승인 10/20 오후): 마케팅 홈은 ./Home.tsx (MarketingHome) — 채널 연결 3단계·끊김 띠 부품은 여기 것을 그대로 씀 */

/** 새 콘텐츠 창 — 승인함·콘텐츠 캘린더·마케팅 홈(이번 주 게시 칸 [+], 대표 12/27)이 같이 씀 */
export function NewContent({ onClose, onDone, date }: { onClose: () => void; onDone: () => void; date?: string }) {
  const brands = useApi<{ brands: { id: string; name: string }[] }>('/api/marketing/brands');
  const [f, setF] = useState({ title: '', channel: 'instagram', brandId: '', date: date ?? '', time: '10:00', body: '', cross: [] as string[], purpose: '', metric: '', message: '', why: '', mode: 'content' as Mode }); // cross: 대표 10/20 '페이스북에도'·'스레드에도'(승인 1건) · purpose~why: 근거(대표 18:00 ①) · mode: #499-1 용도
  const [media, setMedia] = useState<{ id: string; title: string }[]>([]);
  const [ai, setAi] = useState<{ captions: string[]; hashtags: string[] } | null>(null); const [aiBusy, setAiBusy] = useState(false);
  async function draft() {
    const topic = [f.title, f.body].filter(Boolean).join('\n');
    if (topic.trim().length < 2) return toast.error('제목이나 본문에 알릴 것을 먼저 적어 주세요');
    setAiBusy(true);
    try { setAi(await api('/api/marketing/assist', { body: { channel: f.channel, topic, brandId: f.brandId || null } })); } catch (er: any) { toast.error(er.message); } finally { setAiBusy(false); }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/api/marketing/contents', { body: { title: f.title, channel: f.channel, brandId: f.brandId || null, scheduledAt: f.date ? `${f.date}T${f.time}:00+09:00` : null, body: f.body, mediaIds: media.map((m) => m.id), crossChannels: f.cross, mode: f.mode,
        rationale: { purpose: f.purpose || undefined, metric: f.metric || undefined, message: f.message || undefined, why: f.why || undefined } } });
      toast.ok('승인 대기에 올렸습니다'); onDone(); onClose();
    } catch (er: any) { toast.error(er.message); }
  }
  return (
    <Modal open onClose={onClose} title="새 콘텐츠" wide>
      <form onSubmit={save} className="grid gap-3" data-testid="mkt-new">
        <Field label="제목"><input className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required maxLength={200} data-testid="mkt-title" /></Field>
        <div className="grid gap-2 sm:grid-cols-4">
          <Field label="채널"><select className={inputCls} value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value, cross: [] })} data-testid="mkt-channel">{Object.entries(CHANNELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            {/* 대표 10/20 11:40 ②: 인스타 게시물에서 '페이스북에도'·'스레드에도' 체크 = 같은 승인 1건(M1 게시 실행기가 채널마다 올림) */}
            {['instagram', 'facebook', 'threads'].includes(f.channel) && <span className="mt-1 flex flex-wrap gap-3 text-xs" data-testid="mkt-cross">{(['facebook', 'threads', 'instagram'] as const).filter((k) => k !== f.channel).map((k) => (
              <label key={k} className="inline-flex items-center gap-1"><input type="checkbox" checked={f.cross.includes(k)} onChange={(e) => setF({ ...f, cross: e.target.checked ? [...f.cross, k] : f.cross.filter((x) => x !== k) })} data-testid={`mkt-cross-${k}`} />{CHANNELS[k]}에도</label>))}</span>}</Field>
          <Field label="브랜드"><select className={inputCls} value={f.brandId} onChange={(e) => setF({ ...f, brandId: e.target.value })}><option value="">(없음)</option>{(brands.data?.brands ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="게시일"><input type="date" className={inputCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} data-testid="mkt-date" /></Field>
          <Field label="시각"><input type="time" className={inputCls} value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
        </div>
        {/* #499-1 용도: 콘텐츠형(참여)·광고형(전환) — 첫 줄 훅 채점 기준이 다름 */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2" data-testid="mkt-mode"><span className="font-medium text-ink">용도</span><ModeToggle value={f.mode} onChange={(m) => setF({ ...f, mode: m })} testId="mkt-mode-toggle" /><span className="text-ink-3">{MODE_HINT[f.mode]}</span></div>
        <Field label="본문·캡션"><textarea className={inputCls} rows={5} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} data-testid="mkt-body" />
          {/* #95 스레드 500자 한도 — 스레드 채널이거나 '스레드에도' 체크면 글자 수 표시 */}
          {(f.channel === 'threads' || f.cross.includes('threads')) && <span className={cx('mt-1 block text-right text-[12px] tabular-nums', [...f.body].length > 500 ? 'font-semibold text-red-600' : 'text-ink-3')} data-testid="mkt-threads-count">스레드 {[...f.body].length}/500자{[...f.body].length > 500 ? ' — 넘침' : ''}</span>}</Field>
        <div className="space-y-1.5" data-testid="mkt-ai">
          <Button type="button" size="sm" variant="secondary" onClick={draft} disabled={aiBusy} data-testid="mkt-ai-draft">{aiBusy ? 'AI 가 쓰는 중…' : 'AI 로 캡션 초안 3개'}</Button>
          {ai && <ul className="space-y-1.5">{ai.captions.map((c, n) => (
            <li key={n}><button type="button" className="w-full whitespace-pre-wrap rounded-input border border-brand-200 bg-brand-50/40 p-2 text-left text-xs hover:border-brand-400" data-testid="mkt-ai-pick"
              onClick={() => { setF({ ...f, body: ai.hashtags.length ? `${c}\n\n${ai.hashtags.map((h) => `#${h}`).join(' ')}` : c }); setAi(null); }}>{c}</button></li>))}
            <li className="text-[12px] text-ink-3">초안을 누르면 본문에 넣습니다(해시태그 포함). 사실·가격은 꼭 확인하세요.</li></ul>}
        </div>
        <Field label="시안(승인하려면 1개 이상)"><MediaPick value={media} onChange={setMedia} /></Field>
        {/* 대표 10/20 18:00 ①: 근거 칸 — 승인함 카드·상세 '왜 이 글인가'에 보임 */}
        <details className="rounded-input border border-line p-2" data-testid="mkt-new-why"><summary className="cursor-pointer text-xs text-ink-2">근거 — 목적·목표 지표·핵심 메시지·왜 이 글인가(선택)</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <Field label="목적"><input className={inputCls} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} maxLength={200} placeholder="예: 신규 고객 문의 늘리기" data-testid="mkt-why-purpose" /></Field>
            <Field label="목표 지표"><input className={inputCls} value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value })} maxLength={200} placeholder="예: 전화 문의 5건" /></Field>
            <Field label="핵심 메시지"><input className={inputCls} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} maxLength={200} placeholder="예: 가을 이벤트 30% 할인" /></Field>
          </div>
          <Field label="왜 이 글인가" className="mt-2"><input className={inputCls} value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })} maxLength={300} placeholder="예: 이달 목표 신규 문의 — 2주 주제 이벤트 안내" data-testid="mkt-why-why" /></Field></details>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>취소</Button><Button type="submit" data-testid="mkt-save">승인 요청</Button></div>
      </form>
    </Modal>
  );
}

/** 콘텐츠 상세: 버전·시안·결정 기록 + (관리자) 승인·수정 요청·보류 + 수정본 올리기 + 게시 확인 — 승인함·캘린더·마케팅 홈(대표 12/27 그 자리 창)이 같이 씀. 승인함 탭·목록 상태에는 기대지 않음(id·닫기·바뀜 알림만) */
export function ContentDetail({ id, onClose, onChange }: { id: string; onClose: () => void; onChange: () => void }) {
  const { data, error, reload } = useApi<any>(`/api/marketing/contents/${id}`);
  const [comment, setComment] = useState(''); const [ver, setVer] = useState<{ body: string; media: { id: string; title: string }[]; note: string } | null>(null); const [url, setUrl] = useState(''); const [pubBusy, setPubBusy] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({}); const [fixOpen, setFixOpen] = useState(false); const [fixBrand, setFixBrand] = useState(''); const [fixAt, setFixAt] = useState('');
  const [qBusy, setQBusy] = useState(false); const [acting, setActing] = useState(false); const [cmp, setCmp] = useState(false);
  const brandsQ = useApi<{ brands: { id: string; name: string }[] }>(fixOpen ? '/api/marketing/brands' : null, [fixOpen]);
  // #535(대표 10/24 08:05 '승인 대기 상세 → 뒤로가기 → 마케팅 홈'): 열 때 ?c=<id> 를 방문 기록에 남김 — 뒤로가기(휴대폰·앱 버튼)는 이 창만 닫고 승인함·캘린더(탭·필터·스크롤)는 그대로
  useBackClose(true, onClose, ['c', id]);
  if (error) return <Modal open onClose={onClose} title="콘텐츠"><ErrorBox error={error} retry={reload} /></Modal>;
  if (!data) return <Modal open onClose={onClose} title="콘텐츠"><Skeleton rows={4} /></Modal>;
  const c = data.content, v = data.versions[0];
  const issuesLeft = ((c.quality?.issues ?? []) as string[]).filter((x) => !((data.qualityReport as QReport | null)?.preflight ?? []).includes(x));
  const titleOf = (mid: string) => data.media.find((m: any) => m.id === mid)?.title ?? '자료';
  const targetAccs: { id: string; label: string; channel: string; brand: string | null; shared: boolean }[] = (data.publish?.targets ?? []).flatMap((t: any) => t.accounts.map((a: any) => ({ ...a, channel: t.label })));
  const pickedIds = targetAccs.filter((a) => !(a.id in picked) || picked[a.id]).map((a) => a.id);
  async function fix(body: { brandId?: string | null; scheduledAt?: string | null; mode?: Mode }) {
    try { await api(`/api/marketing/contents/${id}`, { method: 'PATCH', body }); toast.ok(body.mode ? `${MODE_LABEL[body.mode]} 기준으로 다시 채점했습니다` : '바로잡았습니다'); setFixOpen(false); reload(); onChange(); } catch (e: any) { toast.error(e.message); }
  }
  async function act(decision: 'approve' | 'changes' | 'hold') {
    setActing(true);
    try { const r = await api<{ revision?: DecideRevision }>(`/api/marketing/contents/${id}/decide`, { body: { version: c.current_version, decision, comment: comment || undefined } }); toast.ok(decideMessage(decision, r.revision)); setComment(''); reload(); onChange(); } catch (e: any) { toast.error(e.message); reload(); }
    finally { setActing(false); }
  }
  async function newVersion() {
    try { await api(`/api/marketing/contents/${id}/versions`, { body: { body: ver!.body, mediaIds: ver!.media.map((m) => m.id), note: ver!.note || undefined } }); toast.ok('수정본을 올렸습니다 — 다시 승인 대기'); setVer(null); reload(); onChange(); } catch (e: any) { toast.error(e.message); }
  }
  async function auto(action: 'regen' | 'archive') {
    if (action === 'archive' && !confirm('이 콘텐츠를 보관할까요? 목록에서 숨겨지고 열린 제작 요청은 취소됩니다(지우지는 않음).')) return;
    try { const r = await api<any>(`/api/marketing/auto/contents/${id}`, { body: { action } });
      toast.ok(action === 'archive' ? '보관했습니다' : r.needsTopic ? '재료가 없어 주제 질문 카드를 만들었습니다' : r.passed ? '새 시안을 만들었습니다 — 다시 승인 대기' : `새 시안 품질 검사 미통과: ${r.issues.join(' · ')}`);
      if (action === 'archive') { onChange(); onClose(); } else { reload(); onChange(); } } catch (e: any) { toast.error(e.message); }
  }
  // 183차 #177: [휴지통으로](30일 뒤 영구 삭제, 되살리기 가능) · 휴지통 글 띠의 [되살리기]
  async function trashOne() {
    if (!confirm(`'${c.title}' 글을 휴지통으로 옮길까요? 30일 안에는 되살릴 수 있고, 그 뒤에는 자동으로 영구 삭제됩니다.`)) return;
    try { await api(`/api/marketing/contents/${id}`, { method: 'DELETE' }); toast.ok('휴지통으로 옮겼습니다 — 30일 안에 되살릴 수 있습니다'); onChange(); onClose(); } catch (e: any) { toast.error(e.message); }
  }
  async function restoreOne() {
    try { await api('/api/marketing/contents/restore', { body: { ids: [id] } }); toast.ok('되살렸습니다 — 원래 칸으로 돌아갑니다'); reload(); onChange(); } catch (e: any) { toast.error(e.message); }
  }
  // #426 [AI로 다듬기]: 상투어·과한 느낌표/이모지·약한 훅을 AI 가 고친 새 버전(같은 사진, 0크레딧) — 다시 승인 대기
  async function polish() {
    setQBusy(true);
    try { const r = await api<{ version: number }>(`/api/marketing/auto/contents/${id}`, { body: { action: 'polish' } }); toast.ok(`다듬은 수정본(v${r.version})을 만들었습니다 — 다시 승인 대기`); reload(); onChange(); }
    catch (e: any) { toast.error(e.message); } finally { setQBusy(false); }
  }
  /** 훅 후보로 바꾸기: 지금 훅 줄만 바꾼 수정본(같은 사진) */
  async function pickHook(text: string) {
    const cur: string | undefined = data.qualityReport?.hook?.text;
    if (!v || !cur || !v.body.includes(cur)) { toast.error('본문에서 지금 훅 줄을 찾지 못했습니다 — 수정본으로 직접 고쳐 주세요'); return; }
    setQBusy(true);
    try { await api(`/api/marketing/contents/${id}/versions`, { body: { body: v.body.replace(cur, () => text), mediaIds: v.media_ids, note: `훅 바꾸기: ${text.slice(0, 80)}` } }); toast.ok('훅을 바꾼 수정본을 올렸습니다 — 다시 승인 대기'); reload(); onChange(); }
    catch (e: any) { toast.error(e.message); } finally { setQBusy(false); }
  }
  async function publish() { try { await api(`/api/marketing/contents/${id}/publish`, { body: { url } }); toast.ok('게시 확인했습니다'); reload(); onChange(); } catch (e: any) { toast.error(e.message); } }
  // 대표 10/20 22:30 ② M1: [서버로 게시] — 연결 계정으로 워크인 서버가 올림(승인된 최신 버전, 시험 제외). 결과는 게시 기록 줄에
  async function serverPublish(atSchedule = false) {
    const chosen = targetAccs.filter((a) => pickedIds.includes(a.id));
    if (!chosen.length) { toast.error('게시할 계정을 하나 이상 고르세요'); return; }
    const names = chosen.map((a) => `${a.channel} ${a.label}`).join(' · ');
    if (!confirm(`${names} 에 ${atSchedule ? '예정 시각에' : '지금'} 게시할까요? 게시 뒤에는 워크인에서 지울 수 없습니다.`)) return;
    setPubBusy(true);
    try { const r = await api<any>(`/api/marketing/contents/${id}/publish/server`, { body: { atSchedule, accountIds: pickedIds } });
      const done = (r.ran ?? []).filter((x: any) => x.status === 'done').length, bad = (r.ran ?? []).filter((x: any) => ['failed', 'error'].includes(x.status));
      toast.ok(atSchedule ? `예정 시각에 게시합니다(${r.jobs.length}건)` : bad.length ? `게시 실패 ${bad.length}건: ${bad[0].error ?? ''}` : done ? `게시했습니다(${done}건)` : `게시 작업 ${r.jobs.length}건 — 처리 중`);
      reload(); onChange(); } catch (e: any) { toast.error(e.message); } finally { setPubBusy(false); }
  }
  async function retryJob(jobId: string) { try { await api(`/api/marketing/publish/jobs/${jobId}/retry`, { body: {} }); toast.ok('다시 시도했습니다'); reload(); onChange(); } catch (e: any) { toast.error(e.message); } }
  return (
    <Modal open onClose={onClose} title={c.title} wide>
      <div className="space-y-3 text-sm" data-testid="mkt-detail">
        {c.deleted_at && <div className="flex flex-wrap items-center gap-2 rounded-input border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" data-testid="mkt-trashed">휴지통에 있는 글 — {c.purgeAt ? fmtDateTime(c.purgeAt) : '30일 뒤'}에 자동으로 영구 삭제됩니다.{data.canDecide && <Button size="sm" variant="secondary" onClick={restoreOne} data-testid="mkt-restore-one">되살리기</Button>}</div>}
        <AiAsk space="marketing" examples={AI_ASK_EXAMPLES.mktContent} subject={`시안 ${String(c.title).slice(0, 40)}`} compact testId="ai-ask-content" />
        <p className="text-xs text-ink-2">{CHANNELS[c.channel]} · {c.brand ?? '브랜드 없음'} · {c.scheduled_at ? `게시 ${fmtDateTime(c.scheduled_at)}` : '게시일 미정'}{c.deadline && ` · 승인 마감 ${fmtDateTime(c.deadline)}`} · <b data-testid="mkt-status">{STATUS[c.status]}</b>{c.mode === 'ad' && <> · <ModeChip mode="ad" /></>} · v{c.current_version}{c.approved_version && c.approved_version !== c.current_version ? ` (v${c.approved_version} 승인은 무효)` : ''}</p>
        {data.canDecide && c.status !== 'published' && (fixOpen ? (
          <div className="flex flex-wrap items-end gap-2 rounded-input border border-line p-2 text-xs" data-testid="mkt-fix">
            <label className="grid gap-0.5">브랜드<select className={cx(inputCls, 'h-8 py-0 text-xs')} value={fixBrand} onChange={(e) => setFixBrand(e.target.value)} data-testid="mkt-fix-brand"><option value="">(없음)</option>{(brandsQ.data?.brands ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
            <label className="grid gap-0.5">게시 예정<input type="datetime-local" className={cx(inputCls, 'h-8 py-0 text-xs')} value={fixAt} onChange={(e) => setFixAt(e.target.value)} data-testid="mkt-fix-at" /></label>
            <Button size="sm" onClick={() => fix({ brandId: fixBrand || null, scheduledAt: fixAt ? new Date(fixAt).toISOString() : null })} data-testid="mkt-fix-save">저장</Button><Button size="sm" variant="secondary" onClick={() => setFixOpen(false)}>취소</Button>
            <span className="text-ink-3">승인 상태는 그대로 — 브랜드가 틀렸거나 마감이 지난 건을 바로잡을 때</span>
          </div>
        ) : <button type="button" className="text-xs underline text-ink-2" onClick={() => { setFixBrand(c.brand_id ?? ''); setFixAt(c.scheduled_at ? new Date(new Date(c.scheduled_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''); setFixOpen(true); }} data-testid="mkt-fix-open">브랜드·게시 예정 바로잡기</button>)}
        {/* 올리기 전 검사에 걸린 줄은 아래 글 품질 칸에 따로 — 여기선 나머지만 */}
        {c.quality?.passed === false && issuesLeft.length > 0 && <p className="rounded-input bg-amber-50 px-3 py-2 text-xs text-amber-800" data-testid="mkt-quality">{c.auto ? '품질 검사: ' : ''}{issuesLeft.map((x) => { const sh = (x === FEED_PAGE_RULE || x === STORY_FRAME_RULE) ? pagesShort({ ...c, media_count: v?.media_ids?.length ?? null }) : null; return sh ? `${x} — 지금 ${sh.have}${sh.unit}, ${sh.more}${sh.unit} 더 필요` : x; }).join(' · ')}</p>}
        {data.qualityReport && <QualityPanel r={data.qualityReport as QReport} channel={c.channel} busy={qBusy}
          onMode={data.canDecide && c.status !== 'published' ? (m) => fix({ mode: m }) : undefined}
          onPolish={data.canDecide && !['published', 'canceled', 'approved'].includes(c.status) && v?.body ? polish : undefined}
          onPickHook={data.canDecide && !['published', 'canceled'].includes(c.status) && c.kind !== 'blog' && v ? pickHook : undefined} />}
        <WhyBox r={c.rationale} />
        {v && <ChannelPreview channel={c.channel} kind={c.kind} brand={c.brand} handle={c.handle} logo={c.brand_logo} color={c.brand_color} title={c.title} body={v.body} media={v.media_ids} info={(data.media ?? []).map((m: any) => ({ id: m.id, mime: m.mime_type }))} />}
        {!v ? <p className="rounded-input bg-slate-50 p-3 text-xs text-ink-3">아직 만든 시안이 없습니다{c.auto && c.produce_at ? ` — 제작 예정 ${fmtDateTime(c.produce_at)}` : ''}</p> : <>
        <div className="rounded-input bg-slate-50 p-3"><p className="mb-1 text-xs text-ink-3">v{v.version} · {v.created_by_name}{v.note ? ` · ${v.note}` : ''}</p><p className="whitespace-pre-wrap">{v.body || '(본문 없음)'}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">{v.media_ids.length ? v.media_ids.map((m: string) => <a key={m} href={`/api/library/${m}/download?inline=1`} target="_blank" rel="noopener" className="rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-800 underline">{titleOf(m)}</a>) : <span className="text-xs text-amber-700">{textOk(c.channel) ? `사진 없음 — ${c.channel === 'threads' ? '스레드' : '기타(광고 문구 등)'}는 글만으로도 승인됩니다` : c.channel === 'blog' ? '사진 없음 — 블로그는 표지·본문 사진을 붙여야 승인됩니다' : '시안 없음 — 승인 불가'}</span>}</div>
          {(data.media ?? []).some((m: any) => m.faces && v.media_ids.includes(m.id)) && <p className="mt-2 rounded-input border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900" data-testid="content-face-warning">얼굴이 나온 실사 사진이 있습니다 — 촬영·게시 동의를 받은 사진인지 확인한 뒤 승인해 주세요.</p>}</div>
        {!!data.photoRecord?.length && <PhotoRecord rows={data.photoRecord} />}
        {data.fill && (data.fill.status || data.fill.empty > 0 || (data.fill as FillView).canRedo || (data.fill as FillView).canRenew || (data.fill as FillView).compare) && <FillBox id={id} f={data.fill as FillView} short={pagesShort({ ...c, media_count: v?.media_ids?.length ?? null })} onDone={() => { reload(); onChange(); }} />}
        {/* 로컬 QA 10/24 ⑥: 릴스·쇼츠 컷 대본 — 영상 만들 때만 쓰고 게시 글(캡션)에는 안 들어감 */}
        {!!c.quality?.script?.length && <div className="rounded-input border border-line p-3 text-xs" data-testid="mkt-script"><p className="font-medium text-ink-2">대본(컷) <span className="font-normal text-ink-3">영상 제작용 — 게시 글에는 안 들어감</span></p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">{(c.quality.script as string[]).map((l, k) => <li key={k}>{l}</li>)}</ol></div>}
        {/* #545: 수정본이면 이전 버전과 나란히(시안·글, 바뀐 줄 표시) — 열 때만 불러옴 */}
        {data.versions.length > 1 && <div data-testid="mkt-detail-compare">
          <button type="button" onClick={() => setCmp(!cmp)} className="text-xs font-medium text-brand-700 underline" aria-expanded={cmp} data-testid="mkt-detail-compare-toggle">{cmp ? '비교 접기' : `이전 버전(v${v.revision?.from ?? data.versions[1].version})과 나란히 비교`}{v.revision?.request ? ` — ${requestLabel(v.revision)}: ${v.revision.request}` : ''}</button>
          {cmp && <VersionCompare id={id} from={v.revision?.from ?? data.versions[1].version} to={v.version} />}</div>}
        {data.canDecide && !['published', 'canceled'].includes(c.status) && (
          <div className="space-y-2 rounded-input border border-brand-200 p-3" data-testid="mkt-decide">
            <input className={inputCls} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="수정 요청·보류는 이유를 적어 주세요" aria-label="결정 메모" />
            <div className="flex flex-wrap gap-2"><Button onClick={() => act('approve')} disabled={acting} data-testid="mkt-approve">승인</Button><Button variant="secondary" onClick={() => act('changes')} disabled={acting} data-testid="mkt-changes">{acting ? 'AI 가 고치는 중…' : '수정 요청'}</Button><Button variant="secondary" onClick={() => act('hold')} disabled={acting} data-testid="mkt-hold">보류</Button></div>
            {c.auto && <p className="text-[12px] text-ink-3">자동 제작 글은 수정 요청을 적으면 AI 가 글과 시안을 함께 고친 수정본을 바로 다시 올립니다(횟수 제한 없음 · 회사 월 AI 예산 안에서, 같은 요청이 2번 연속 반영 안 되면 멈춤 · 마케팅 크레딧 0 — AI 이미지·영상 다시는 제작 요청 카드).</p>}
          </div>
        )}
        {data.canDecide && !['published', 'canceled'].includes(c.status) && (
          <div className="flex flex-wrap gap-2 text-xs">
            {c.quality?.failed && c.status === 'draft' && <p className="basis-full text-red-700" data-testid="mkt-failed-note">제작 실패: {c.quality.failed.reason ?? '원고 형식 오류'} — 본문에 넣지 않았습니다{(c.quality.failed.n ?? 1) >= 2 ? '. 자동으로는 다시 만들지 않으니 [AI 다시 만들기]를 눌러 주세요' : '. 2시간 뒤 자동으로 한 번 더 만듭니다'}</p>}
            {photoNeeded(c) && <p className="basis-full text-amber-900" data-testid="mkt-detail-photo-need">사진 필요: {photoNeedLabel({ ...c, media_count: v?.media_ids?.length ?? null })} — {canDrawVisual(c) ? '[다시 그리기]·[지금 만들기]는 자료실 사진으로 서버가 다시 그립니다(크레딧 0). 쓸 사진이 없으면 ' : ''}아래 [수정본 올리기]에서 사진을 직접 붙이면 승인 대기로 올라갑니다.</p>}
            <DetailDraw c={c} mediaIds={v?.media_ids ?? []} onDone={() => { reload(); onChange(); }} />
            {VIDEO_KINDS.includes(c.kind ?? '') && !['approved', 'published', 'canceled'].includes(c.status) && <VideoRefill id={id} onDone={() => { reload(); onChange(); }} />}
            {c.auto && c.status !== 'approved' && <Button size="sm" variant="secondary" onClick={() => auto('regen')} data-testid="mkt-regen">AI 다시 만들기</Button>}
            <Button size="sm" variant="secondary" onClick={() => auto('archive')} data-testid="mkt-archive">보관(숨기기)</Button>
            <Button size="sm" variant="ghost" className="text-red-700" onClick={trashOne} data-testid="mkt-trash-one">휴지통으로</Button>
          </div>
        )}
        {data.canDecide && !c.deleted_at && (c.status === 'canceled' || (c.status === 'published' && c.published_deleted_at)) && <div className="text-xs"><Button size="sm" variant="ghost" className="text-red-700" onClick={trashOne} data-testid="mkt-trash-one">휴지통으로 (30일 뒤 영구 삭제)</Button></div>}
        {c.status !== 'published' && (ver ? (
          <div className="space-y-2 rounded-input border border-line p-3">
            <textarea className={inputCls} rows={4} value={ver.body} onChange={(e) => setVer({ ...ver, body: e.target.value })} aria-label="수정본 본문" />
            <MediaPick value={ver.media} onChange={(m) => setVer({ ...ver, media: m })} />
            <input className={inputCls} value={ver.note} onChange={(e) => setVer({ ...ver, note: e.target.value })} placeholder="무엇을 고쳤나요" aria-label="수정 메모" />
            <div className="flex gap-2"><Button onClick={newVersion} data-testid="mkt-version-save">수정본 올리기</Button><Button variant="secondary" onClick={() => setVer(null)}>취소</Button></div>
          </div>
        ) : <Button variant="secondary" onClick={() => setVer({ body: v.body, media: v.media_ids.map((m: string) => ({ id: m, title: titleOf(m) })), note: '' })} data-testid="mkt-version-open">수정본 올리기</Button>)}
        {((c.status === 'approved' && c.approved_version === c.current_version) || c.status === 'published') && <PublishHelper published={c.status === 'published'} brandId={c.brand_id ?? null} channel={c.channel} title={c.title} body={v.body} media={v.media_ids.map((m: string) => ({ id: m, title: titleOf(m) }))} />}
        {data.canDecide && c.brand_id && ['approved', 'published'].includes(c.status) && <ExampleSave id={id} saved={!!c.is_example} onDone={reload} />}
        {((c.status === 'approved') || (c.status === 'published' && c.published_deleted_at)) && c.approved_version === c.current_version && data.publish?.canServer && (
          <div className="rounded-input border border-brand-200 bg-brand-50/40 p-3" data-testid="mkt-server-publish">
            <p className="text-xs text-ink-2">연결된 계정으로 워크인 서버가 올립니다 — 대상 계정(기본: 이 브랜드 계정 + 공용){data.publish.targets.some((t: any) => !t.accounts.length) && <span className="ml-1 text-amber-800">· {data.publish.targets.filter((t: any) => !t.accounts.length).map((t: any) => t.label).join('·')}은 계정 없음</span>}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5" data-testid="mkt-publish-targets">{targetAccs.map((a) => <label key={a.id} className={cx('inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs', pickedIds.includes(a.id) ? 'border-brand-400 bg-white font-medium' : 'border-line bg-white text-ink-3')}>
              <input type="checkbox" className="size-4 accent-brand-600" checked={pickedIds.includes(a.id)} onChange={(e) => setPicked({ ...picked, [a.id]: e.target.checked })} data-testid="mkt-publish-target" />{a.channel} {a.label}{a.shared ? ' · 공용' : a.brand ? ` · ${a.brand}` : ''}</label>)}</div>
            <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" onClick={() => serverPublish(false)} disabled={pubBusy} data-testid="mkt-server-publish-now">지금 게시</Button>
              {c.scheduled_at && new Date(c.scheduled_at) > new Date() && <Button size="sm" variant="secondary" onClick={() => serverPublish(true)} disabled={pubBusy} data-testid="mkt-server-publish-at">예정 시각에 게시</Button>}
              {data.publish.autoPublish && <span className="self-center text-[12px] text-emerald-800">자동 게시 켜짐 — 예정 시각이 되면 올라갑니다</span>}</div>
          </div>
        )}
        {c.status === 'approved' && c.approved_version === c.current_version && data.canDecide && !c.is_test && !data.publish?.canServer && (data.publish?.targets ?? []).some((t: any) => t.reason && t.reason !== 'none') && (
          <p className="rounded-input bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="mkt-publish-blocked">
            {(data.publish.targets as any[]).some((t) => t.reason === 'unassigned') ? `계정에 브랜드를 지정하세요 — ${(data.publish.targets as any[]).flatMap((t) => t.unassigned).join('·')} 은 브랜드 미지정이라 게시 대상에서 빠져 있습니다.` : `이 브랜드(${c.brand ?? '브랜드 없음'})에 지정된 계정이 없습니다 — 다른 브랜드 계정으로는 나가지 않습니다.`}
            <Link href="/s/marketing/connections" className="ml-1 font-medium underline">연결 계정에서 지정</Link></p>
        )}
        {c.status === 'approved' && (
          <div className="flex gap-2"><input className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="직접 올렸다면 게시한 글 주소(https://…)" aria-label="게시 주소" /><Button onClick={publish} disabled={!url} data-testid="mkt-publish">게시 확인</Button></div>
        )}
        </>}
        {c.published_deleted_at && <p className="rounded-input bg-red-50 px-2 py-1 text-xs text-red-800" data-testid="mkt-published-deleted">매체에서 게시물이 삭제된 것으로 확인됐습니다({fmtDateTime(c.published_deleted_at)}). 다시 올리려면 아래 [서버로 게시]를 누르세요.</p>}
        {c.published_url && <p className="text-xs">게시됨: <a className="underline" href={c.published_url} target="_blank" rel="noopener">{c.published_url}</a></p>}
        {!!data.publishJobs?.length && <ul className="space-y-0.5 border-t border-line pt-2 text-xs text-ink-2" data-testid="mkt-publish-jobs">{data.publishJobs.map((j: any, i: number) => <li key={i} data-testid="mkt-publish-job" data-status={j.deleted_at ? 'deleted' : j.status}>게시 기록{j.is_test ? ' [시험]' : ''} v{j.version} · {({ naver_blog: '네이버 블로그(도우미)', manual: '직접 게시', meta_ig: '인스타그램', meta_fb: '페이스북 페이지', meta_threads: '스레드', youtube: '유튜브' } as any)[j.provider] ?? j.provider}{j.account ? ` ${j.account}` : ''} · <b className={j.deleted_at || j.status === 'failed' ? 'text-red-700' : j.status === 'done' ? 'text-emerald-800' : ''}>{j.deleted_at ? '게시 삭제됨' : ({ done: '완료', queued: '대기', running: '진행 중', verify: '확인 중', failed: '실패', canceled: '취소' } as any)[j.status]}</b>{j.deleted_at ? <span className="text-ink-3"> ({fmtDateTime(j.deleted_at)} 확인)</span> : null}{j.permalink && j.provider !== 'manual' && <> · <a className="underline" href={j.permalink} target="_blank" rel="noopener">열기</a></>}{j.last_error && <span className="text-red-700"> · {j.last_error}</span>}{j.note && <span className="text-amber-800" data-testid="mkt-publish-note"> · {j.note}</span>} · {j.requested_by_name ?? '자동'} · {fmtDateTime(j.created_at)}
          {data.canDecide && j.status === 'failed' && j.id && <button type="button" className="ml-1 underline" onClick={() => retryJob(j.id)} data-testid="mkt-publish-retry">다시 시도</button>}</li>)}</ul>}
        {!!data.decisions.length && <ul className="space-y-0.5 border-t border-line pt-2 text-xs text-ink-2">{data.decisions.map((d: any, i: number) => <li key={i}>v{d.version} {({ approve: '승인', changes: '수정 요청', hold: '보류' } as any)[d.decision]} · {d.decided_by_name} · {fmtDateTime(d.decided_at)}{d.comment ? ` — ${d.comment}` : ''}</li>)}</ul>}
      </div>
    </Modal>
  );
}

/**
 * 승인함(대표 02:30 ①): 콘텐츠 시안 + 운영실 승인 요청(운영 제안·광고 예산·월 목표·제작 의뢰)을 종류별 탭으로 한곳에. 탭마다 건수, 카드에서 바로 승인·반려.
 * 반려 사유를 적으면 AI 가 사유를 반영한 v2 를 다시 올림(최대 3회). 콘텐츠 탭은 기존 승인함 그대로(승인 대기·수정 요청·보류).
 */
type Inbox = { counts: { contents: number; proposals: number; budget: number; goals: number; briefs: number; ads: number; concepts: number }; total: number; proposals: any[]; budgets: any[]; goals: Goal[]; briefs: InboxBrief[]; ads: MetaPlanRow[]; concepts: ConceptSet[]; kinds: Record<string, string>; canEdit: boolean; today: string; maxRevisions: number; userId: string };
type InboxBrief = { id: string; kind: string; channel: string; purpose: string; message: string; status: string; quantity: number; due_date: string | null; created_at: string; brand: string | null; created_by_name: string | null; summary_ko: string | null; model: string | null };
/** 요청 C §3-5(대표 10/25 22:20 '운영 제안도 같은 승인함에'): 기본 탭 '전체' = 콘텐츠 + 운영 제안·광고·월 목표·제작 의뢰를 한 화면에(종류 배지 색으로 구분), 나머지 탭은 종류별 */
const INBOX_TABS: [string, string][] = [['all', '전체'], ['contents', '콘텐츠'], ['proposals', '운영 제안'], ['budget', '광고 예산'], ['concepts', '광고 컨셉'], ['ads', '광고 초안'], ['goals', '월 목표'], ['briefs', '제작 의뢰']];
const KIND_BADGE: Record<string, { badge: string; border: string }> = { contents: { badge: 'bg-emerald-100 text-emerald-800 border-emerald-300', border: 'border-emerald-400' }, proposals: { badge: 'bg-brand-100 text-brand-800 border-brand-300', border: 'border-brand-400' },
  budget: { badge: 'bg-orange-100 text-orange-800 border-orange-300', border: 'border-orange-400' }, concepts: { badge: 'bg-orange-100 text-orange-800 border-orange-300', border: 'border-orange-400' }, ads: { badge: 'bg-orange-100 text-orange-800 border-orange-300', border: 'border-orange-400' },
  goals: { badge: 'bg-blue-100 text-blue-800 border-blue-300', border: 'border-blue-400' }, briefs: { badge: 'bg-slate-100 text-ink-2 border-line', border: 'border-slate-300' } };
const KindBadge = ({ k, n }: { k: string; n?: number }) => <span className={cx('rounded-full border px-2 py-0.5 text-[12px] font-semibold', KIND_BADGE[k]?.badge)} data-testid={`mkt-kind-badge-${k}`}>{INBOX_TABS.find(([x]) => x === k)?.[1] ?? k}{n ? ` ${n}건` : ''}</span>;
export function Approvals() {
  const sp = useSearchParams();
  const [open, setOpen] = useState<string | null>(sp.get('c'));
  const [nw, setNw] = useState(sp.get('new') === '1'); // 앱 더보기 › 만들기 › 새 콘텐츠
  const day = sp.get('day') ?? ''; // 현황 '오늘' 카드: produced·soon·today·published
  const [tabQ, setTab] = useUrlState('tab', 'all'); const tab = INBOX_TABS.some(([k]) => k === tabQ) ? tabQ : 'all'; // #242 2단계: 종류 탭은 주소에 — 승인함에서 다른 화면에 갔다 와도 같은 탭 · 요청 C: 기본 '전체'
  const [ops, setOps] = useUrlState('ops', ''); // 요청 C §3-5: 대표(회사 소유자) 카드는 [승인]·[수정 요청] 두 단추만 — 운영 단추(다시 그리기·AI 이미지·버전 비교)는 [운영 단추 보기](?ops=1)로
  const DAY_LABEL: Record<string, string> = { produced: '오늘 제작된 시안', soon: '오늘 승인할 것(내일까지 게시 예정)', today: '오늘 게시 예정', published: '오늘 게시됨' };
  const { data, error, reload } = useApi<{ contents: Content[] }>(`/api/marketing/contents?view=approvals${DAY_LABEL[day] ? `&day=${day}` : ''}`);
  const inbox = useApi<Inbox>('/api/marketing/inbox');
  const reloadAll = () => { reload(); inbox.reload(); };
  const counts = inbox.data?.counts;
  return (
    <div className="space-y-3" data-testid="mkt-approvals">
      <div className="flex flex-wrap items-center gap-2"><h1 className="shrink-0 text-xl font-bold" style={{ color: C }}>{DAY_LABEL[day] ?? '승인함'}</h1>{DAY_LABEL[day] && <Link href="/s/marketing/approvals" className="text-xs underline" data-testid="mkt-day-clear">승인함 전체</Link>}
        <span className="ml-auto flex flex-wrap items-center gap-2">{inbox.data && <span className="text-xs text-ink-2" data-testid="mkt-inbox-total">승인할 것 <b className="text-orange-700">{inbox.data.total}건</b></span>}
          {!!(data as any)?.isOwner && <button type="button" onClick={() => setOps(ops === '1' ? '' : '1')} className="text-xs text-ink-3 underline" data-testid="mkt-ops-toggle" title="기본 화면은 [승인]·[수정 요청] 두 단추만 — 다시 그리기·AI 이미지·버전 비교 같은 운영 단추를 보려면 켜세요">{ops === '1' ? '운영 단추 숨기기' : '운영 단추 보기'}</button>}
          <AiAsk space="marketing" examples={AI_ASK_EXAMPLES.mktContents} compact /><Button onClick={() => setNw(true)} data-testid="mkt-new-open">새 콘텐츠</Button></span></div>
      {!DAY_LABEL[day] && <div className="chip-row flex gap-1 overflow-x-auto pb-0.5" role="tablist" data-testid="mkt-inbox-tabs">{INBOX_TABS.map(([k, l]) => { const n = k === 'all' ? inbox.data?.total ?? 0 : counts ? counts[k as keyof Inbox['counts']] : 0; return (
        <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`mkt-inbox-tab-${k}`} data-count={n}
          className={cx('shrink-0 rounded-full border px-3 py-1 text-xs', tab === k ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-line bg-white text-ink-2')}>{l}{n ? <span className={cx('ml-1 rounded-full px-1.5 text-[12px] font-semibold', tab === k ? 'bg-brand-600 text-white' : 'bg-orange-100 text-orange-800')} data-testid={`mkt-inbox-count-${k}`}>{n}</span> : null}</button>); })}</div>}
      {(data as any)?.paused && <p className="rounded-input border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" data-testid="mkt-paused-banner">자동 생성 일시정지 중 — 대표가 디벨롭한 방향을 승인할 때까지 정기 칸·자동 시안·운영 제안 카드를 만들지 않습니다(운영실 › 자동 제작 설정에서 끔).</p>}
      {(tab === 'contents' || tab === 'all' || DAY_LABEL[day]) && <>
        {/* 요청 C §3-5: 대표(회사 소유자) 화면은 카드에 [승인]·[수정 요청] 두 단추만(simple) · '전체' 탭에서는 콘텐츠 묶음에 초록 띠 */}
        <div className={cx(tab === 'all' && !DAY_LABEL[day] && 'border-l-2 border-line pl-3')} data-testid={tab === 'all' && !DAY_LABEL[day] ? 'mkt-inbox-all-contents' : undefined}>
          {tab === 'all' && !DAY_LABEL[day] && <div className="mb-2"><KindBadge k="contents" n={counts?.contents} /></div>}
          {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Skeleton rows={4} /> : <ApprovalList contents={data.contents as unknown as CardContent[]} rule={(data as any).deadlineRule ?? null} batchInfo={(data as any).batch ?? null} canDecide={!!(data as any).canDecide} simple={!!(data as any).isOwner && ops !== '1'} plain={!!DAY_LABEL[day]} onOpen={setOpen} onDone={reloadAll} trash={(data as any).trash ?? 0} />}
          <OpsRequests />
        </div>
        {tab === 'all' && !DAY_LABEL[day] && inbox.data && <InboxAll d={inbox.data} onChange={reloadAll} />}
      </>}
      {!DAY_LABEL[day] && tab !== 'contents' && tab !== 'all' && (inbox.error ? <ErrorBox error={inbox.error} retry={inbox.reload} /> : !inbox.data ? <Skeleton rows={4} /> : <InboxTab tab={tab} d={inbox.data} onChange={reloadAll} />)}
      {open && <ContentDetail id={open} onClose={() => setOpen(null)} onChange={reloadAll} />}
      {nw && <NewContent onClose={() => setNw(false)} onDone={reloadAll} />}
    </div>
  );
}
/** 요청 C §3-5 '전체' 탭: 콘텐츠 아래에 운영 제안·광고 예산·광고 컨셉·광고 초안·월 목표·제작 의뢰를 건수 있는 종류만 묶음(종류 배지 색 띠) — 카드는 종류별 탭과 같은 것 */
function InboxAll({ d, onChange }: { d: Inbox; onChange: () => void }) {
  // 400차 #1025: 시안이 있는 것(광고 초안·광고 컨셉)을 위로, 운영 제안·알림은 맨 아래
  const order = ['ads', 'concepts', 'budget', 'goals', 'briefs', 'proposals'];
  const kinds = INBOX_TABS.filter(([k]) => k !== 'all' && k !== 'contents' && (d.counts[k as keyof Inbox['counts']] ?? 0) > 0).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  if (!kinds.length) return null;
  return (
    <div className="space-y-3" data-testid="mkt-inbox-all">{kinds.map(([k]) => (
      <section key={k} className="border-l-2 border-line pl-3" data-testid={`mkt-inbox-all-${k}`}>
        <div className="mb-2"><KindBadge k={k} n={d.counts[k as keyof Inbox['counts']]} /></div>
        <InboxTab tab={k} d={d} onChange={onChange} />
      </section>))}</div>
  );
}
/**
 * 400차 #1025(노트북 11/13 "알림 카드(피드 톤 불일치 같은 것)가 4번 반복"): 운영 제안 칸 — 제안 카드 먼저, 운영 신호(알림)는 종류별로 가장 최근 1장만 펼치고
 * 같은 종류의 나머지(다른 브랜드 등)는 [같은 종류 알림 n건 더 보기]로 접는다. 같은 신호가 여러 번 올라온 것은 서버가 한 장으로 묶음(카드에 '같은 알림 n건 묶음').
 */
function ProposalGroups({ d, onChange }: { d: Inbox; onChange: () => void }) {
  const card = (p: Inbox['proposals'][number]) => <ProposalCard key={p.id} p={p} kinds={d.kinds} canEdit={d.canEdit} onChange={onChange} />;
  const plain = d.proposals.filter((p) => p.kind !== 'alert');
  const groups = new Map<string, Inbox['proposals']>();
  for (const p of d.proposals.filter((x) => x.kind === 'alert')) { const k = String(p.body?.signal ?? '').split(':')[0] || p.id; groups.set(k, [...(groups.get(k) ?? []), p]); }
  return (
    <div className="space-y-3" data-testid="mkt-inbox-proposals">
      {plain.length > 0 && <div className="grid gap-3 md:grid-cols-2">{plain.map(card)}</div>}
      {[...groups.entries()].map(([k, list]) => (
        <div key={k} className="space-y-2" data-testid="ops-alert-group" data-signal={k} data-count={list.length}>
          <div className="grid gap-3 md:grid-cols-2">{card(list[0])}</div>
          {list.length > 1 && <details className="rounded-card border border-line bg-white p-3 text-sm shadow-card" data-testid="ops-alert-more">
            <summary className="cursor-pointer font-medium">같은 종류 알림 {list.length - 1}건 더 보기</summary>
            <div className="mt-3 grid gap-3 md:grid-cols-2">{list.slice(1).map(card)}</div></details>}
        </div>))}
    </div>
  );
}
function InboxTab({ tab, d, onChange }: { tab: string; d: Inbox; onChange: () => void }) {
  const empty = (t: string, href: string, label: string) => <p className="rounded-card border border-dashed border-line bg-white p-6 text-center text-sm text-ink-3" data-testid="mkt-inbox-empty">{t} <Link href={href} className="underline">{label}</Link></p>;
  if (tab === 'proposals') return d.proposals.length ? <ProposalGroups d={d} onChange={onChange} />
    : empty('대기 중인 운영 제안 카드가 없습니다.', '/s/marketing/ops', '운영 계획에서 [AI 마케터 제안 받기]');
  if (tab === 'budget') return d.budgets.length ? <div className="space-y-3" data-testid="mkt-inbox-budget">{d.budgets.map((b) => <BudgetCard key={b.id} b={b} month={b.month} canEdit={d.canEdit} busy={false} onDraft={() => {}} onChange={onChange} compact />)}</div>
    : empty('승인 대기 중인 광고 예산 계획이 없습니다.', '/s/marketing/ops', '운영 계획에서 예산 계획 만들기');
  // #494 메타 광고 초안(Meta 에 꺼진 채로 만든 것) — 승인하면 서버가 상한을 다시 확인하고 켬
  if (tab === 'ads') return d.ads.length ? <div className="grid gap-3 xl:grid-cols-2" data-testid="mkt-inbox-ads">{d.ads.map((r) => <MetaDraftCard key={r.id} r={r} canEdit={d.canEdit} onChange={onChange} />)}</div>
    : empty('승인 대기 중인 광고 초안이 없습니다.', '/s/marketing/ad-ops?tab=meta', '광고 집행에서 메타 광고 세팅');
  // #499-4 상황 매트릭스: 1~4개 채택 → 광고형 제작 의뢰 · 반려 사유 → AI 고친 안
  if (tab === 'concepts') return d.concepts.length ? <div className="space-y-3" data-testid="mkt-inbox-concepts">{d.concepts.map((s) => <ConceptSetCard key={s.id} s={s} canDecide={d.canEdit} userId={d.userId} maxRevisions={d.maxRevisions} onChange={onChange} />)}</div>
    : empty('채택을 기다리는 광고 컨셉이 없습니다.', '/s/marketing/ops#concepts', '운영 계획에서 상황 매트릭스 만들기');
  if (tab === 'goals') return d.goals.length ? <div className="space-y-3" data-testid="mkt-inbox-goals">{d.goals.map((g) => <GoalCard key={g.id} g={g} canEdit={d.canEdit} today={d.today} onChange={onChange} />)}</div>
    : empty('승인 대기 중인 월 운영 목표 초안이 없습니다.', '/s/marketing/goals', '월 운영 목표');
  return d.briefs.length ? <div className="grid gap-3 md:grid-cols-2" data-testid="mkt-inbox-briefs">{d.briefs.map((b) => <BriefDecisionCard key={b.id} b={b} canEdit={d.canEdit} onChange={onChange} />)}</div>
    : empty('생성 결정을 기다리는 제작 의뢰가 없습니다.', '/s/marketing/automation?tab=studio', '제작의뢰실');
}
/** 제작 의뢰(프롬프트 준비됨): 관리자가 [생성](크레딧) 또는 [취소]. 프롬프트 수정은 제작의뢰실에서 */
function BriefDecisionCard({ b, canEdit, onChange }: { b: InboxBrief; canEdit: boolean; onChange: () => void }) {
  const [busy, setBusy] = useState(false); const [peek, setPeek] = useState(false);
  async function act(action: 'generate' | 'cancel', msg: string) {
    setBusy(true);
    try { await api(`/api/marketing/studio/${b.id}`, { method: 'PATCH', body: { action } }); toast.ok(msg); onChange(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <article className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="inbox-brief" data-status={b.status}>
      <div className="flex flex-wrap items-center gap-1.5 text-[12px]"><span className="rounded-full bg-brand-50 px-2 py-0.5 font-semibold text-brand-800">{b.status === 'failed' ? '생성 실패 — 다시' : '프롬프트 준비'}</span>{b.brand && <span className="text-ink-2">{b.brand}</span>}<span className="text-ink-3">{channelLabel(b.channel)} · {b.kind} · {b.quantity}건{b.due_date ? ` · 마감 ${b.due_date}` : ''} · {b.created_by_name ?? ''} {fmtDateTime(b.created_at)}</span></div>
      <h3 className="mt-1.5 text-sm font-bold">{b.message}</h3>
      {b.summary_ko && <p className="mt-1 whitespace-pre-wrap text-xs text-ink-2">{b.summary_ko.slice(0, 300)}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {/* 대표 12/27: 다른 화면으로 넘어가지 않게 — 프롬프트 카드를 승인함 위 창으로(새 탭은 제작의뢰실 ?brief= 로 그 카드) */}
        <Link href={`/s/marketing/automation?tab=studio&brief=${b.id}`} onClick={(e) => { if (newTabClick(e)) return; e.preventDefault(); setPeek(true); }} className="text-xs underline" data-testid="inbox-brief-prompt">프롬프트 보기·고치기</Link>
        {canEdit && <span className="ml-auto flex gap-1.5"><Button size="sm" onClick={() => act('generate', '생성을 시작했습니다 — 시안이 나오면 승인 대기로 올라옵니다')} disabled={busy} data-testid="inbox-brief-generate">생성</Button>
          <Button size="sm" variant="secondary" onClick={() => { if (confirm('이 의뢰를 취소할까요?')) void act('cancel', '취소했습니다'); }} disabled={busy} data-testid="inbox-brief-cancel">취소</Button></span>}
      </div>
      {peek && <BriefPeek ids={[b.id]} onClose={() => setPeek(false)} onChange={onChange} />}
    </article>
  );
}

/**
 * 승인함(운영실 명세 2-2): 게시 시각순 한 목록 · 처음 3장 펼침 + 'N건 더 보기' · 브랜드 탭.
 * 승인 가능 = 승인 대기(255차 #791: 게시일이 지난 것도 '게시일 지남' 띠와 함께 — 승인하면 가장 가까운 빈 게시 칸으로). 수정 요청·보류는 아래 '수정·보류' 묶음(새 버전 기다림)
 */
function ApprovalList({ contents, canDecide, plain, onOpen, onDone, simple = false, trash = 0, rule = null, batchInfo = null }: { contents: CardContent[]; canDecide: boolean; plain: boolean; onOpen: (id: string) => void; onDone: () => void; simple?: boolean; trash?: number;
  rule?: string | null; batchInfo?: { dow: string; hour: number; next: { at: string; label: string } | null } | null }) {
  const [brand, setBrand] = useState(''); const [more, setMore] = useState(false);
  // 대표 10/20 14:10 ②: 브랜드 탭은 회사 브랜드 전체(콘텐츠가 없는 브랜드도) · 예정(초안) 묶음 · 제작 예정이 없는 브랜드 안내
  const allBrands = useApi<{ brands: { id: string; name: string }[] }>('/api/marketing/brands');
  const brands = [...new Set([...(allBrands.data?.brands ?? []).map((b) => b.name), ...contents.map((c) => c.brand).filter(Boolean) as string[]])];
  const list = contents.filter((c) => !brand || c.brand === brand);
  const byWhen = (a: CardContent, b: CardContent) => String(a.scheduled_at ?? '9999').localeCompare(String(b.scheduled_at ?? '9999'));
  const batchWait = plain ? [] : list.filter((c) => c.status === 'draft' && c.quality?.batch && !c.quality.batch.released).sort(byWhen); // 267차 #795 묶음 올리는 때를 기다리는 원고
  const drafts = plain ? [] : list.filter((c) => c.status === 'draft' && !c.quality?.held && !(c.quality?.batch && !c.quality.batch.released)).sort(byWhen);
  // #245(대표 12/08 홍보 순위 1위 신규 브랜드·워크인·하이링크 > 2위 다짐·바디랩): 초안 보관은 브랜드 순위(광고 순위) 먼저, 같은 순위는 게시 시각 순
  const rankOf = (c: CardContent) => (typeof c.brand_priority === 'number' ? c.brand_priority : 1e9);
  const held = plain ? [] : list.filter((c) => c.status === 'draft' && c.quality?.held).sort((a, b) => rankOf(a) - rankOf(b) || byWhen(a, b)); // #544 브랜드 템플릿 전 자동 시안 = 초안 보관(승인 숫자·승인함 위쪽에 안 올림)
  const emptyBrands = plain ? [] : (allBrands.data?.brands ?? []).map((b) => b.name).filter((n) => !contents.some((c) => c.brand === n && ['draft', 'pending', 'changes', 'hold', 'approved'].includes(c.status)));
  // #516·#455: 시안 없이는 승인할 수 없는 글은 '승인할 시안' 수에서 빼고 따로(빨간 칸 — [지금 만들기])
  const ready = plain ? list : list.filter((c) => c.status === 'pending' && !needsVisual(c));
  const noVisual = plain ? [] : list.filter((c) => c.status === 'pending' && needsVisual(c));
  const postponed = plain ? [] : list.filter((c) => c.status === 'hold' && c.quality?.postponed); // 로컬 10/24 09:00: 옮길 날짜가 없어 멈춘 글(취소 아님)
  // #1181-2(대표 11/26 '4건이 아니라 3건'): 수정 요청 칸이지만 사진·시안만 붙이면 승인 대기로 올라가는 글은 위쪽 '사진 필요' 줄로 따로 보임
  const photoNeed = plain ? [] : list.filter((c) => photoNeeded(c)).sort(byWhen);
  const waiting = plain ? [] : list.filter((c) => (c.status === 'changes' && !photoNeeded(c)) || (c.status === 'hold' && !c.quality?.postponed));
  // 로컬 10/21 08:10·09:20: 승인됐지만 아직 게시 전 — 예정 시각 임박·미래 순, 지난 건은 '예정 지남' 접힘, 기본 10건 + 더보기(브랜드 필터 적용)
  const nowMs = Date.now(); const [moreApproved, setMoreApproved] = useState(false);
  const approvedAll = plain ? [] : list.filter((c) => c.status === 'approved').sort((a, b) => String(a.scheduled_at ?? '9999').localeCompare(String(b.scheduled_at ?? '9999')));
  const approvedWait = approvedAll.filter((c) => !c.scheduled_at || new Date(c.scheduled_at).getTime() >= nowMs - 864e5);
  const approvedPast = approvedAll.filter((c) => c.scheduled_at && new Date(c.scheduled_at).getTime() < nowMs - 864e5);
  const shown = more ? ready : ready.slice(0, 3);
  return (
    <div className="space-y-3">
      {brands.length > 1 && <div className="flex flex-wrap gap-1.5" data-testid="mkt-brand-tabs">{['', ...brands].map((b) => (
        <button key={b || 'all'} type="button" onClick={() => setBrand(b)} className={cx('rounded-full border px-3 py-1 text-xs', brand === b ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-line bg-white')}>
          {b || '전체'} {contents.filter((c) => (!b || c.brand === b) && c.status === 'pending' && !needsVisual(c)).length}</button>))}</div>}
      {!plain && <p className="text-sm" data-testid="mkt-approvable-count">승인할 시안 <b className="text-orange-700">{ready.length}건</b>{(photoNeed.length > 0 || noVisual.length > 0) && <span className="ml-1 text-ink-2" data-testid="mkt-approvable-more">· {[photoNeed.length ? `사진 필요 ${photoNeed.length}건` : '', noVisual.length ? `시안 없음 ${noVisual.length}건` : ''].filter(Boolean).join(' · ')} — 아래에서 사진·시안을 붙이면 승인할 수 있습니다</span>}{rule && <span className="ml-2 text-xs text-ink-2" data-testid="mkt-deadline-rule">승인 마감 {rule}</span>}</p>}
      {!plain && <BatchBoxes list={list} onOpen={onOpen} />}
      {!ready.length ? <p className="rounded-card border border-dashed border-line bg-white p-6 text-center text-sm text-ink-3">{plain ? '해당 콘텐츠가 없습니다' : '지금 승인할 최종 시안이 없습니다.'}</p> : (
        <div className="space-y-2">{shown.map((c) => <ApprovalCard key={c.id} c={c} canDecide={canDecide} simple={simple} onDone={onDone} onOpen={() => onOpen(c.id)} />)}
          {!more && ready.length > 3 && <Button variant="secondary" className="w-full" onClick={() => setMore(true)} data-testid="mkt-more">{ready.length - 3}건 더 보기</Button>}</div>
      )}
      {photoNeed.length > 0 && <details open className="rounded-card border border-amber-300 bg-amber-50/40 p-3 text-sm" data-testid="mkt-photo-need"><summary className="cursor-pointer font-medium text-amber-900">사진 필요 {photoNeed.length}건 — 사진·시안을 붙이면 승인 대기로 올라옵니다</summary>
        <ul className="mt-2 divide-y divide-amber-200 text-xs">{photoNeed.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="mkt-photo-need-row"><button type="button" className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={() => onOpen(c.id)}>{c.title}</button>
          <span className="text-amber-900">{photoNeedLabel(c)}</span><span className="text-ink-3">{[channelLabel(c.channel, c.kind), whenLabel(c.scheduled_at)].filter(Boolean).join(' · ')}</span>{c.brand && <BrandChip name={c.brand} color={c.brand_color ?? null} />}
          {canDecide && <Button size="sm" variant="secondary" onClick={() => onOpen(c.id)} data-testid="mkt-photo-need-open">{canDrawVisual(c) ? '열어서 다시 그리기·사진 붙이기' : '열어서 사진 붙이기'}</Button>}</li>)}</ul></details>}
      {noVisual.length > 0 && <details open className="rounded-card border border-red-300 bg-red-50/40 p-3 text-sm" data-testid="mkt-no-visual"><summary className="cursor-pointer font-medium text-red-800">시안 없음 — 시안을 붙여야 승인할 수 있습니다 {noVisual.length}건 (승인 숫자에서 뺌)</summary>
        <div className="mt-2 space-y-2">{noVisual.map((c) => <ApprovalCard key={c.id} c={c} canDecide={canDecide} simple={simple} onDone={onDone} onOpen={() => onOpen(c.id)} />)}</div></details>}
      {approvedWait.length > 0 && <details open className="rounded-card border border-emerald-200 bg-emerald-50/30 p-3 text-sm" data-testid="mkt-approved-wait"><summary className="cursor-pointer font-medium text-emerald-900">승인됨 · 게시 전 {approvedWait.length}건 — 열어서 [지금 게시] 또는 예정 시각에 자동</summary>
        <div className="mt-2 space-y-2">{(moreApproved ? approvedWait : approvedWait.slice(0, 10)).map((c) => <div key={c.id} className="space-y-1"><ApprovalCard c={c} canDecide={canDecide} simple={simple} onDone={onDone} onOpen={() => onOpen(c.id)} />
          {canDecide && <Button size="sm" variant="secondary" onClick={() => onOpen(c.id)} data-testid="mkt-approved-publish">열어서 게시</Button>}</div>)}
          {!moreApproved && approvedWait.length > 10 && <Button variant="secondary" className="w-full" onClick={() => setMoreApproved(true)} data-testid="mkt-approved-more">{approvedWait.length - 10}건 더 보기</Button>}</div></details>}
      {approvedPast.length > 0 && <Fold className="rounded-card border border-line bg-white p-3 text-sm" testId="mkt-approved-past"><summary className="cursor-pointer font-medium text-ink-2">승인됨 · 예정 지남 {approvedPast.length}건 — 열어서 “브랜드·게시 예정 바로잡기”로 재배치</summary>
        <div className="mt-2 space-y-2">{approvedPast.slice(0, 30).map((c) => <ApprovalCard key={c.id} c={c} canDecide={canDecide} simple={simple} onDone={onDone} onOpen={() => onOpen(c.id)} />)}</div></Fold>}
      {batchWait.length > 0 && <details className="rounded-card border border-blue-200 bg-blue-50/40 p-3 text-sm" data-testid="mkt-batch-wait"><summary className="cursor-pointer font-medium text-blue-900">묶음 준비 중 {batchWait.length}건 — {batchInfo ? `${batchInfo.dow}요일 ${batchInfo.hour}:00에` : '정해진 때에'} 한 주 게시분을 한 번에 승인함으로 올립니다</summary>
        <ul className="mt-2 divide-y divide-line text-xs">{batchWait.slice(0, 30).map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="mkt-batch-wait-row"><button type="button" className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={() => onOpen(c.id)}>{c.title}</button>
          <span className="text-ink-2">{whenLabel(c.scheduled_at)}</span>{c.brand && <BrandChip name={c.brand} color={c.brand_color ?? null} />}</li>)}</ul></details>}
      {drafts.length > 0 && <details className="rounded-card border border-line bg-white p-3 text-sm" data-testid="mkt-drafts"><summary className="cursor-pointer font-medium text-ink-2">예정(초안) {drafts.length}건 — 제작 예정, 시안이 오면 승인 대기로</summary>
        <ul className="mt-2 divide-y divide-line text-xs">{drafts.slice(0, 30).map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="mkt-draft"><button type="button" className="min-w-0 flex-1 truncate text-left font-medium hover:underline" onClick={() => onOpen(c.id)}>{c.title}</button><span className="text-ink-3">{[c.brand, channelLabel(c.channel, c.kind), whenLabel(c.scheduled_at), c.auto ? '자동 제작' : null].filter(Boolean).join(' · ')}</span>
          {c.quality?.failed && <span className="rounded bg-red-100 px-1.5 py-0.5 font-medium text-red-800" data-testid="mkt-draft-failed">제작 실패{(c.quality.failed.n ?? 1) >= 2 ? ' — 열어서 [AI 다시 만들기]' : ' — 2시간 뒤 다시 만듦'}</span>}</li>)}</ul></details>}
      {emptyBrands.length > 0 && <p className="rounded-card border border-dashed border-amber-300 bg-amber-50/40 px-3 py-2 text-xs text-amber-900" data-testid="mkt-brand-empty">제작 예정 없음: <b>{emptyBrands.join(' · ')}</b> — <Link href="/s/marketing/automation?view=rules" className="font-medium underline">자동 제작 규칙</Link>을 켜거나 <Link href="/s/marketing/ops" className="font-medium underline">운영실</Link>에서 제작을 의뢰하세요.</p>}
      {held.length > 0 && <Fold className="rounded-card border border-brand-200 bg-brand-50/30 p-3 text-sm" testId="mkt-held"><summary className="cursor-pointer font-medium text-brand-900">초안 보관 — 자동 시안 {held.length}건(승인함에 올리지 않음)</summary>
        <p className="mt-1 text-xs text-ink-2">자동 시안 초안 보관이 켜져 있어 정기·밤사이 자동 제작 시안은 초안으로 둡니다. 쓸 만한 것만 [승인 요청]으로 올리세요. 브랜드 키트에 피드 틀을 정한 브랜드는 [새 틀로 다시 그리기] 뒤 올리면 됩니다.</p>
        <TrashPicker list={held.slice(0, 20)} canDecide={canDecide} onDone={onDone} testId="mkt-held" render={(c) => <div className="space-y-1" data-testid="mkt-held-row"><ApprovalCard c={c} canDecide={canDecide} simple={simple} onDone={onDone} onOpen={() => onOpen(c.id)} />
          {canDecide && <div className="flex flex-wrap gap-2">{c.brand_templates && c.quality?.visual?.by === 'server' && <HeldRedraw id={c.id} onDone={onDone} />}<HeldSubmit id={c.id} onDone={onDone} /></div>}</div>} />
        {held.length > 20 && <p className="mt-1 text-xs text-ink-3">최근 20건만 보입니다 — 나머지는 콘텐츠 캘린더에서 초안으로 볼 수 있습니다.</p>}</Fold>}
      {postponed.length > 0 && <details open className="rounded-card border border-amber-300 bg-amber-50/60 p-3 text-sm" data-testid="mkt-postponed"><summary className="cursor-pointer font-medium text-amber-900">미뤄진 글 — 옮길 날짜가 없어 멈춘 글 {postponed.length}건(취소 아님)</summary>
        <p className="mt-1 text-xs text-amber-900">날짜를 골라 다시 올리면 승인 대기로 돌아가고, 버리면 취소됩니다. 같은 브랜드·채널·형식 글은 하루 2건까지 — 3시간 넘게 띄우고, 같은 주제·같은 사진이면 그날은 안 됩니다.</p>
        <ul className="mt-2 space-y-2">{postponed.map((c) => <PostponedRow key={c.id} c={c} canDecide={canDecide} onOpen={() => onOpen(c.id)} onDone={onDone} />)}</ul></details>}
      {waiting.length > 0 && <Fold className="rounded-card border border-line bg-white p-3 text-sm" testId="mkt-waiting"><summary className="cursor-pointer font-medium">수정 요청·보류 — 새 버전 기다림 {waiting.length}건</summary>
        <TrashPicker list={waiting} canDecide={canDecide} onDone={onDone} testId="mkt-waiting" render={(c) => <ApprovalCard c={c} canDecide={canDecide} simple={simple} onDone={onDone} onOpen={() => onOpen(c.id)} />} /></Fold>}
      {!plain && canDecide && trash > 0 && <TrashBox count={trash} onDone={onDone} />}
    </div>
  );
}

/** 267차(대표 #795): 주 단위 묶음으로 올린 한 주 게시분 — '11/2~11/8 게시 묶음 n건' 머리 + 게시일·브랜드·채널·상태 표(승인한 것까지, 지난 주 묶음은 안 보임) */
function BatchBoxes({ list, onOpen }: { list: CardContent[]; onOpen: (id: string) => void }) {
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  const end = (w: string) => new Date(Date.parse(`${w}T12:00:00+09:00`) + 6 * 864e5).toISOString().slice(0, 10);
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const weeks = [...new Set(list.filter((c) => c.quality?.batch?.released && ['pending', 'changes', 'hold', 'approved', 'published'].includes(c.status)).map((c) => c.quality!.batch!.week))].filter((w) => end(w) >= today).sort();
  if (!weeks.length) return null;
  const STATE: Record<string, string> = { pending: '승인 대기', changes: '수정 요청', hold: '보류', approved: '승인됨', published: '게시됨' };
  return <>{weeks.map((w) => { const rows = list.filter((c) => c.quality?.batch?.week === w && c.quality.batch.released && STATE[c.status]).sort((a, b) => String(a.scheduled_at ?? '').localeCompare(String(b.scheduled_at ?? '')));
    const done = rows.filter((c) => c.status === 'approved' || c.status === 'published').length;
    // 270차 #808(대표 10/29 '11월 3일(화) 게시 4건 · 11월 6일(금) 게시 4건'): 묶음 안을 게시 날짜(서울)별로
    const dayOf = (c: CardContent) => (c.scheduled_at ? new Date(new Date(c.scheduled_at).getTime() + 9 * 3600e3).toISOString().slice(0, 10) : '');
    const days = [...new Set(rows.map(dayOf))];
    const dayLabel = (d: string) => (d ? `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일(${'일월화수목금토'[new Date(`${d}T12:00:00+09:00`).getUTCDay()]})` : '날짜 없음');
    return (
      <details key={w} open className="rounded-card border border-brand-200 bg-brand-50/30 p-3 text-sm" data-testid="mkt-batch-box">
        <summary className="cursor-pointer font-medium text-brand-900">{md(w)}~{md(end(w))} 게시 묶음 {rows.length}건 · 승인 {done}/{rows.length}
          <span className="ml-1 font-normal text-brand-800" data-testid="mkt-batch-days">({days.map((d) => `${dayLabel(d)} ${rows.filter((c) => dayOf(c) === d).length}건`).join(' · ')})</span></summary>
        <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[22rem] text-left text-xs"><thead className="text-ink-3"><tr><th className="py-1 pr-2 font-normal">게시</th><th className="py-1 pr-2 font-normal">브랜드</th><th className="py-1 pr-2 font-normal">채널</th><th className="py-1 pr-2 font-normal">제목</th><th className="py-1 font-normal">상태</th></tr></thead>
          {days.map((d) => { const dr = rows.filter((c) => dayOf(c) === d); const dd = dr.filter((c) => c.status === 'approved' || c.status === 'published').length;
            return <tbody key={d} className="divide-y divide-line" data-testid="mkt-batch-day">
              <tr><th colSpan={5} className="bg-brand-100/60 px-1 py-1 text-left font-medium text-brand-900" data-testid="mkt-batch-day-head">{dayLabel(d)} 게시 {dr.length}건 · 승인 {dd}/{dr.length}</th></tr>
              {dr.map((c) => <tr key={c.id} data-testid="mkt-batch-row"><td className="whitespace-nowrap py-1 pr-2 tabular-nums">{whenLabel(c.scheduled_at)}</td><td className="py-1 pr-2">{c.brand ?? '-'}</td><td className="whitespace-nowrap py-1 pr-2">{channelLabel(c.channel)}</td>
                <td className="max-w-[14rem] truncate py-1 pr-2"><button type="button" className="truncate text-left hover:underline" onClick={() => onOpen(c.id)}>{c.title}</button></td><td className="whitespace-nowrap py-1">{STATE[c.status]}</td></tr>)}
            </tbody>; })}</table></div>
      </details>); })}</>;
}

/** #210: 승인함 접힌 묶음 — 펼치기 전에는 안 카드의 시안(사진·영상)을 그리지 않음(한 번 펼치면 계속 보임). 카드 글·단추는 그대로 */
function Fold({ className, testId, children }: { className: string; testId: string; children: ReactNode }) {
  const [seen, setSeen] = useState(false);
  return <details className={className} data-testid={testId} onToggle={(e) => { if (e.currentTarget.open) setSeen(true); }}><CardMediaGate.Provider value={seen}>{children}</CardMediaGate.Provider></details>;
}

/** 183차 #177(로컬 10/23 · 대표 "비슷한 글은 하나만 남기고 나머지 삭제"): 칸 안의 글을 여러 건 골라 한 번에 휴지통으로(관리자) — 30일 안에 아래 '휴지통' 칸에서 되살림 */
function TrashPicker({ list, canDecide, onDone, testId, render }: { list: CardContent[]; canDecide: boolean; onDone: () => void; testId: string; render: (c: CardContent) => ReactNode }) {
  const [on, setOn] = useState(false); const [sel, setSel] = useState<Record<string, boolean>>({}); const [busy, setBusy] = useState(false);
  const ids = list.filter((c) => sel[c.id]).map((c) => c.id);
  async function trash() {
    if (!ids.length) return;
    if (!confirm(`고른 ${ids.length}건을 휴지통으로 옮길까요? 30일 안에는 되살릴 수 있고, 그 뒤에는 자동으로 영구 삭제됩니다.`)) return;
    setBusy(true);
    try {
      const r = await api<{ count: number; skipped: { title: string; reason: string }[] }>('/api/marketing/contents/trash', { body: { ids } });
      toast.ok(`${r.count}건을 휴지통으로 옮겼습니다 — 30일 안에 되살릴 수 있습니다${r.skipped.length ? ` (${r.skipped.length}건은 못 지움: ${r.skipped[0].reason})` : ''}`);
      setSel({}); setOn(false); onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="mt-2 space-y-2">
      {canDecide && list.length > 0 && <div className="flex flex-wrap items-center gap-2 text-xs" data-testid={`${testId}-bar`}>
        {!on ? <Button size="sm" variant="ghost" onClick={() => setOn(true)} data-testid={`${testId}-pick`}>골라서 지우기</Button> : <>
          <label className="flex items-center gap-1.5"><input type="checkbox" className="h-4 w-4" checked={list.length > 0 && ids.length === list.length} onChange={(e) => setSel(e.target.checked ? Object.fromEntries(list.map((c) => [c.id, true])) : {})} data-testid={`${testId}-all`} /> 전체 {list.length}건</label>
          <span className="text-ink-3">{ids.length}건 고름</span>
          <Button size="sm" variant="danger" onClick={trash} disabled={busy || !ids.length} data-testid={`${testId}-trash`}>휴지통으로</Button>
          <Button size="sm" variant="ghost" onClick={() => { setOn(false); setSel({}); }} data-testid={`${testId}-cancel`}>그만</Button></>}
      </div>}
      {list.map((c) => on ? <div key={c.id} className="flex items-start gap-2" data-testid={`${testId}-pickrow`}>
        <input type="checkbox" className="mt-2 h-5 w-5 shrink-0" checked={!!sel[c.id]} onChange={(e) => setSel({ ...sel, [c.id]: e.target.checked })} aria-label={`${c.title} 고르기`} data-testid={`${testId}-check`} data-id={c.id} />
        <div className="min-w-0 flex-1">{render(c)}</div></div> : <Fragment key={c.id}>{render(c)}</Fragment>)}
    </div>
  );
}

type TrashItem = { id: string; title: string; channel: string; kind?: string | null; brand: string | null; brand_color?: string | null; deleted_at: string; deleted_from: string | null; deleted_by_name: string | null; purge_at: string; media_count: number };
const FROM_LABEL: Record<string, string> = { ...STATUS, canceled: '취소·보관' };
/** 183차 #177: 승인함 맨 아래 '휴지통' — 지운 글·누가 언제·원래 칸·며칠 뒤 영구 삭제 · [되살리기](원래 상태로). 관리자만, 열 때 불러옴 */
function TrashBox({ count, onDone }: { count: number; onDone: () => void }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState<string | null>(null);
  const { data, error, reload } = useApi<{ days: number; items: TrashItem[] }>(open ? '/api/marketing/contents/trash' : null, [open, count]);
  async function restore(it: TrashItem) {
    setBusy(it.id);
    try { await api('/api/marketing/contents/restore', { body: { ids: [it.id] } }); toast.ok(`'${it.title}' 글을 되살렸습니다 — ${FROM_LABEL[it.deleted_from ?? ''] ?? '원래'} 칸으로`); reload(); onDone(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  }
  const daysLeft = (p: string) => Math.max(0, Math.ceil((new Date(p).getTime() - Date.now()) / 864e5));
  return (
    <details className="rounded-card border border-line bg-slate-50/60 p-3 text-sm" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} data-testid="mkt-trash">
      <summary className="cursor-pointer font-medium text-ink-2">휴지통 {count}건 — 지운 글은 30일 뒤 자동으로 영구 삭제됩니다</summary>
      {open && (error ? <ErrorBox error={error} retry={reload} /> : !data ? <Skeleton rows={2} /> : !data.items.length ? <p className="mt-2 text-xs text-ink-3">휴지통이 비어 있습니다.</p> : (
        <ul className="mt-2 divide-y divide-line text-xs">{data.items.map((it) => <li key={it.id} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="mkt-trash-row">
          <span className="min-w-0 flex-1 truncate font-medium">{it.title}</span>
          <BrandChip name={it.brand} color={it.brand_color} />
          <span className="text-ink-3">{channelLabel(it.channel, it.kind)} · {FROM_LABEL[it.deleted_from ?? ''] ?? it.deleted_from ?? '-'}였음 · {it.deleted_by_name ?? '-'} {fmtDateTime(it.deleted_at)} · {daysLeft(it.purge_at)}일 남음</span>
          <Button size="sm" variant="secondary" onClick={() => restore(it)} disabled={busy === it.id} data-testid="mkt-trash-restore">되살리기</Button></li>)}</ul>))}
    </details>
  );
}

/** #544 초안 보관 자동 시안 → [승인 요청](관리자): 승인 대기로(검사 미통과면 수정 요청 칸) */
/** #235 ⓔ [좋은 예시로 저장]: 승인·게시한 글을 이 브랜드의 같은 형식 예시로 — 다음 원고가 구성·첫 줄·문단 흐름을 참고(문장은 베끼지 않음) */
function ExampleSave({ id, saved, onDone }: { id: string; saved: boolean; onDone: () => void }) {
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  async function go(remove: boolean) {
    setBusy(true);
    try {
      const r = await api<{ count: number }>(`/api/marketing/contents/${id}/example`, { body: remove ? { remove: true } : { note: note.trim() || undefined } });
      toast.ok(remove ? '좋은 예시에서 뺐습니다' : `좋은 예시로 저장했습니다 — 같은 형식 예시 ${r.count}개`); setNote(''); onDone();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  }
  return saved ? (
    <p className="flex flex-wrap items-center gap-2 text-xs text-emerald-800" data-testid="mkt-example" data-saved="1">좋은 예시로 저장됨 — 이 브랜드의 같은 형식 원고가 구성을 참고합니다
      <button type="button" className="text-ink-3 underline" onClick={() => go(true)} disabled={busy} data-testid="mkt-example-remove">예시에서 빼기</button></p>
  ) : (
    <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="mkt-example">
      <span className="min-w-48 flex-1"><input className={cx(inputCls, 'h-8 py-0 text-xs')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="좋은 점(선택) — 예: 첫 줄이 장면으로 시작" aria-label="좋은 점" data-testid="mkt-example-note" /></span>
      <Button size="sm" variant="secondary" onClick={() => go(false)} disabled={busy} data-testid="mkt-example-save">좋은 예시로 저장</Button>
    </div>);
}
function HeldSubmit({ id, onDone }: { id: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return <Button size="sm" variant="secondary" disabled={busy} data-testid="mkt-held-submit" onClick={async () => {
    setBusy(true);
    try { const r = await api<{ status: string }>(`/api/marketing/auto/contents/${id}`, { body: { action: 'submit' } }); toast.ok(r.status === 'pending' ? '승인 요청했습니다 — 승인 대기로 올렸습니다' : '승인 요청했습니다 — 검사 미통과라 수정 요청 칸으로 갔습니다'); onDone(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }}>승인 요청</Button>;
}
/** #544 초안 보관 시안을 브랜드 키트 피드 틀로 다시 그림(무료·새 버전·보관 그대로) — 그다음 [승인 요청] */
/** #243(데스크톱 12/08 '사진 필요(수정 요청) 글은 상세 창에 [다시 그리기]·[지금 만들기]가 없음'): 상세 창의 서버 그리기 단추(크레딧 0)
 *  시안 없음 → [지금 만들기] · 서버가 그린 시안 → [다시 그리기] — 서버 makeVisualOnce 와 같은 조건(승인·게시·취소 글 제외) */
function DetailDraw({ c, mediaIds, onDone }: { c: { id: string; status: string; channel: string; kind?: string | null; brand_templates?: boolean; quality?: any }; mediaIds: string[]; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  if (['approved', 'published', 'canceled'].includes(c.status) || !canDrawVisual(c)) return null;
  const vis = c.quality?.visual;
  const redraw = mediaIds.length > 0 && vis?.by === 'server' && String(mediaIds[0]) === vis?.fileId;
  // #250(데스크톱 12/08 15:50): 서버가 그리지 않은 표지(AI 생성·직접 붙인 것)도 승인 전이면 [자료실 사진으로 새로 그리기] — 지금 판은 이전 판으로 남음
  const force = mediaIds.length > 0 && !redraw;
  if (force && c.status === 'approved') return null;
  return <Button size="sm" variant="secondary" disabled={busy} data-testid={force ? 'mkt-detail-force' : redraw ? 'mkt-detail-redraw' : 'mkt-detail-draw'} onClick={async () => {
    if (force && !window.confirm('지금 붙은 시안 대신 자료실 사진으로 표지를 새로 그립니다(크레딧 0). 지금 시안은 이전 판으로 남습니다. 그릴까요?')) return;
    setBusy(true);
    try {
      const r = await api<{ version?: number; status?: string; template?: string | null; skipped?: boolean; coverKept?: boolean; message?: string }>(`/api/marketing/contents/${c.id}/visual`, { body: force ? { force: true } : redraw ? { redraw: true } : {} });
      if (r.skipped || r.coverKept) toast.info(r.message ?? '쓸 수 있는 사진이 없어 다시 그리지 않았습니다');
      else toast.ok(`${redraw || force ? '다시 그렸습니다' : '시안을 그렸습니다'}(v${r.version})${r.template ? ` — 틀: ${r.template}` : ''}${r.status === 'pending' ? ' — 승인 대기로 올라갔습니다' : r.status === 'changes' ? ' — 아직 사진이 더 필요합니다' : ''}`);
      onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }}>{busy ? '그리는 중…' : force ? '자료실 사진으로 새로 그리기' : redraw ? (c.brand_templates ? '다른 틀로 다시 그리기' : '브랜드 색으로 다시 그리기') : '지금 만들기(시안 그리기)'}</Button>;
}
const VIDEO_KINDS = ['reels', 'shorts', 'video'];
type ScreenPick = { id: string; title: string; mine: boolean; used: boolean; now: boolean };
/** #253(데스크톱 12/08 '영상(쇼츠·릴스)은 [AI 다시 만들기]만 — 새 화면 캡처로 장면을 다시 채우는 단추(또는 장면 사진 바꾸기)'):
 *  영상 상세 창 — 글·대본은 그대로, 장면 그림만 다시(서버 합성, 크레딧 0): [새 화면 캡처로 장면 다시 채우기] = 이 글 앞 영상에 안 쓴 캡처 먼저 ·
 *  [장면 화면 고르기] = 자료실 '영상 화면 캡처'에서 골라 고른 차례대로 가운데 장면에. 다 되면 새 버전으로 붙음 */
function VideoRefill({ id, onDone }: { id: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false); const [list, setList] = useState<ScreenPick[] | null>(null); const [pick, setPick] = useState<string[]>([]);
  async function go(screenIds?: string[]) {
    setBusy(true);
    try {
      const r = await api<{ photos: number; screens: number; seconds: number }>('/api/marketing/studio/slideshow', { body: { contentId: id, ...(screenIds?.length ? { screenIds } : {}) } });
      toast.ok(`화면 캡처 ${r.screens}장${r.photos ? `·사진 ${r.photos}장` : ''}으로 ${r.seconds}초 영상을 다시 만드는 중입니다(0크레딧). 다 되면 새 버전으로 올라옵니다`);
      setList(null); onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function open() {
    if (list) { setList(null); return; }
    try { const r = await api<{ screens: ScreenPick[]; now: string[] }>(`/api/marketing/studio/slideshow?contentId=${id}`); setList(r.screens); setPick(r.now.filter((x) => r.screens.some((s) => s.id === x)).slice(0, 6)); }
    catch (e: any) { toast.error(e.message); }
  }
  const toggle = (sid: string) => setPick((p) => p.includes(sid) ? p.filter((x) => x !== sid) : p.length >= 6 ? p : [...p, sid]);
  return <>
    <Button size="sm" variant="secondary" disabled={busy} onClick={() => go()} data-testid="mkt-video-refill" title="글·대본은 그대로 두고, 이 글 앞 영상에 안 쓴 화면 캡처를 먼저 넣어 장면을 다시 합성합니다(서버 합성 — AI 생성 없음)">{busy ? '만드는 중…' : '새 화면 캡처로 장면 다시 채우기 · 0크레딧'}</Button>
    <Button size="sm" variant="secondary" disabled={busy} onClick={open} aria-expanded={!!list} data-testid="mkt-video-screens">장면 화면 고르기</Button>
    {list && <div className="basis-full space-y-2 rounded-input border border-line p-2" data-testid="mkt-video-screen-list">
      <p className="text-[12px] text-ink-3">자료실 &apos;영상 화면 캡처&apos;에서 장면에 넣을 화면을 고르세요(최대 6장, 고른 차례대로 가운데 장면에 들어갑니다 · 남는 장면은 실사·그래픽 카드)</p>
      {list.length ? <ul className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:grid-cols-6">{list.map((f) => { const k = pick.indexOf(f.id); return <li key={f.id}>
        <button type="button" onClick={() => toggle(f.id)} aria-pressed={k >= 0} className={cx('relative block w-full overflow-hidden rounded-input border text-left', k >= 0 ? 'border-brand-500 ring-2 ring-brand-300' : 'border-line')} data-testid="mkt-video-screen-pick">
          <img src={`/api/library/${f.id}/download?inline=1`} alt="" loading="lazy" className="aspect-[9/16] w-full bg-slate-50 object-cover" />
          {k >= 0 && <span className="absolute left-1 top-1 rounded-full bg-brand-600 px-1.5 text-[12px] font-semibold text-white">{k + 1}</span>}
          <span className="block truncate px-1 py-0.5 text-[12px] text-ink-2" title={f.title}>{f.title}</span>
          <span className="flex flex-wrap gap-1 px-1 pb-1 text-[12px]">{f.mine && <span className="text-brand-700">이 브랜드</span>}{f.now ? <span className="text-ink-3">지금 영상</span> : f.used ? <span className="text-ink-3">쓴 적 있음</span> : null}</span>
        </button></li>; })}</ul>
        : <p className="text-[12px] text-amber-800" data-testid="mkt-video-screen-empty">자료실 &apos;영상 화면 캡처&apos; 폴더에 화면이 없습니다 — 화면을 올린 뒤 다시 열어 주세요</p>}
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || !pick.length} onClick={() => go(pick)} data-testid="mkt-video-screens-go">{busy ? '만드는 중…' : `고른 화면 ${pick.length}장으로 다시 만들기 · 0크레딧`}</Button>
        <Button size="sm" variant="ghost" onClick={() => setList(null)}>닫기</Button></div>
    </div>}
  </>;
}
function HeldRedraw({ id, onDone }: { id: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return <Button size="sm" variant="secondary" disabled={busy} data-testid="mkt-held-redraw" onClick={async () => {
    setBusy(true);
    try {
      const r = await api<{ version?: number; template?: string | null; photo?: string | null; skipped?: boolean; coverKept?: boolean; message?: string }>(`/api/marketing/contents/${id}/visual`, { body: { redraw: true } });
      if (r.skipped || r.coverKept) toast.info(r.message ?? '쓸 수 있는 사진이 없어 다시 그리지 않았습니다'); // 321차: 글자뿐 표지는 새로 붙이지 않음
      else toast.ok(`새 틀로 다시 그렸습니다(v${r.version})${r.template ? ` — 틀: ${r.template}` : ''}`);
      onDone();
    }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }}>{busy ? '그리는 중…' : '새 틀로 다시 그리기'}</Button>;
}
/** 로컬 10/24 09:00 '미뤄진 글' 한 줄: 원래 게시 시각 · [날짜 골라 다시 올리기](승인 대기로) · [버리기](취소) */
function PostponedRow({ c, canDecide, onOpen, onDone }: { c: CardContent; canDecide: boolean; onOpen: () => void; onDone: () => void }) {
  const from = c.quality?.postponed?.from ?? null;
  const [date, setDate] = useState(() => ymdK(new Date(Date.now() + 864e5)));
  const [time, setTime] = useState(() => (from ? hmK(from) : '10:00'));
  const [busy, setBusy] = useState(false);
  async function act(action: 'reschedule' | 'discard') {
    if (action === 'discard' && !confirm(`'${c.title}' 글을 버릴까요? 버린 글은 승인함에서 사라집니다.`)) return;
    setBusy(true);
    try {
      const r = await api<{ sameDay?: number }>(`/api/marketing/contents/${c.id}/postponed`, { body: action === 'discard' ? { action } : { action, date, time } });
      toast.ok(action === 'discard' ? '버렸습니다' : `${Number(date.slice(5, 7))}/${Number(date.slice(8))} ${time} 게시로 승인 대기에 다시 올렸습니다${r.sameDay ? ` — 그날 같은 브랜드·채널 글이 ${r.sameDay}건 더 있습니다` : ''}`);
      onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <li className="rounded-input border border-line bg-white p-2.5" data-testid="mkt-postponed-row" data-id={c.id}>
      <button type="button" className="block text-left font-medium hover:underline" onClick={onOpen}>{c.title}</button>
      <p className="text-xs text-ink-3">{[c.brand, channelLabel(c.channel, c.kind), from ? `원래 ${whenLabel(from)} 게시` : null].filter(Boolean).join(' · ')}</p>
      {canDecide && <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <input type="date" className={cx(inputCls, 'h-8 w-36 py-0 text-xs')} value={date} min={ymdK(new Date())} onChange={(e) => setDate(e.target.value)} aria-label="다시 올릴 날짜" data-testid="mkt-postponed-date" />
        <input type="time" className={cx(inputCls, 'h-8 w-28 py-0 text-xs')} value={time} onChange={(e) => setTime(e.target.value)} aria-label="게시 시각" data-testid="mkt-postponed-time" />
        <Button size="sm" onClick={() => act('reschedule')} disabled={busy || !date || !time} data-testid="mkt-postponed-reschedule">날짜 골라 다시 올리기</Button>
        <Button size="sm" variant="secondary" onClick={() => act('discard')} disabled={busy} data-testid="mkt-postponed-discard">버리기</Button>
      </div>}
    </li>
  );
}

/** 운영실에서 옮겨 온 이전 요청 기록(대표 요청 문장·처리 상태·결과) — 있을 때만, 접어서
 *  대표 11/30 E: 관리자는 한 건씩 [닫기] 또는 [남은 기록 모두 닫기] — 닫은 기록은 지우지 않고 아래 '닫은 기록 보기'에서 [되돌리기] */
type OpsReq = { id: string; text: string; route: string | null; status: string; status_note: string | null; result_summary: string | null; created_at: string | null; delivered_at: string | null; archived_at: string | null };
function OpsRequests() {
  const { data, reload } = useApi<{ requests: OpsReq[]; counts?: { total: number; live: number; open: number; archived: number }; canEdit?: boolean }>('/api/marketing/ops-requests');
  const [showClosed, setShowClosed] = useState(false); const [busy, setBusy] = useState(false);
  if (!data?.requests.length) return null;
  const live = data.requests.filter((r) => !r.archived_at); const closed = data.requests.filter((r) => r.archived_at);
  const act = async (action: 'archive' | 'restore', pick: { ids: string[] } | { all: true }, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    try { const r = await api<{ n: number }>('/api/marketing/ops-requests', { body: { action, ...pick } }); toast.ok(action === 'archive' ? `${r.n}건을 닫았습니다` : `${r.n}건을 되돌렸습니다`); reload(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const row = (r: OpsReq, closedRow: boolean) => (
    <li key={r.id} className="flex items-start gap-2 py-1.5" data-testid={closedRow ? 'ops-request-closed' : 'ops-request'}>
      <div className="min-w-0 flex-1 space-y-0.5"><p className={cx('whitespace-pre-wrap break-words', closedRow ? 'text-ink-3' : 'text-ink')}>{r.text}</p>
        <p className="text-ink-3">{r.created_at ? fmtDateTime(r.created_at) : ''} · <b>{r.status}</b>{r.route ? ` · ${r.route}` : ''}{r.delivered_at ? ` · 전달 ${fmtDateTime(r.delivered_at)}` : ''}{r.archived_at ? ` · 닫음 ${fmtDateTime(r.archived_at)}` : ''}</p>
        {(r.status_note || r.result_summary) && <p className="break-words text-ink-2">{[r.status_note, r.result_summary].filter(Boolean).join(' — ')}</p>}</div>
      {data.canEdit && <Button size="sm" variant="secondary" className="shrink-0" disabled={busy} onClick={() => act(closedRow ? 'restore' : 'archive', { ids: [r.id] })} data-testid={closedRow ? 'ops-request-restore' : 'ops-request-close'}>{closedRow ? '되돌리기' : '닫기'}</Button>}
    </li>);
  return (
    <details className="rounded-card border border-line bg-white p-3 text-sm shadow-card" data-testid="ops-requests">
      <summary className="cursor-pointer font-medium">이전 요청 기록(운영실) · {live.length}건{data.counts ? ` · 열린 요청 ${data.counts.open}건` : ''}{closed.length ? ` · 닫음 ${closed.length}건` : ''}</summary>
      {data.canEdit && live.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-2"><span>옛 운영실에서 옮겨 온 기록입니다. 이미 끝났거나 지금 할 일이 아니면 닫아 두세요(지우지 않음).</span>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => act('archive', { all: true }, `남은 이전 요청 기록 ${live.length}건을 모두 닫을까요? 닫은 기록은 '닫은 기록 보기'에서 되돌릴 수 있습니다.`)} data-testid="ops-requests-close-all">남은 기록 모두 닫기({live.length}건)</Button></div>}
      <ul className="mt-2 divide-y divide-line text-xs">{live.map((r) => row(r, false))}{!live.length && <li className="py-1.5 text-ink-3">열린 이전 요청이 없습니다</li>}</ul>
      {closed.length > 0 && <div className="mt-2 border-t border-line pt-2"><button type="button" className="text-xs text-ink-2 underline-offset-2 hover:underline" onClick={() => setShowClosed(!showClosed)} data-testid="ops-requests-show-closed">{showClosed ? '닫은 기록 접기' : `닫은 기록 ${closed.length}건 보기`}</button>
        {showClosed && <ul className="mt-1 divide-y divide-line text-xs">{closed.map((r) => row(r, true))}</ul>}</div>}
    </details>
  );
}

/** 콘텐츠 캘린더 — 대표 10/20 16:10 (#105): 주 보기(기본) = 요일 7열 × 브랜드(또는 채널) 행, 칸에 썸네일·상태·게시 시각, 끌어서 날짜 이동·[옮기기] 상자(날짜·시각), 오늘 열 강조, 브랜드 필터, 휴대폰은 가로 스크롤. 월 보기는 전과 같음 */
type CalContent = Content & { kind?: string | null; brand_color?: string | null; media_info?: { id: string; mime: string }[] | null; is_test?: boolean };
const KST = 'Asia/Seoul';
const ymdK = (d: Date) => dtf('en-CA', { timeZone: KST }).format(d);
const hmK = (iso: string) => dtf('en-GB', { timeZone: KST, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const addDaysYmd = (ymd: string, n: number) => ymdK(new Date(Date.parse(`${ymd}T12:00:00+09:00`) + n * 864e5));
/** 그 주(일요일 시작)의 7일 */
const weekOf = (ymd: string) => { const dow = new Date(`${ymd}T12:00:00+09:00`).getUTCDay(); /* KST 정오 = UTC 03시, 같은 날 */ const start = addDaysYmd(ymd, -dow); return Array.from({ length: 7 }, (_, i) => addDaysYmd(start, i)); };
const STATUS_TONE: Record<string, string> = { pending: 'bg-orange-50 text-orange-800', approved: 'bg-emerald-50 text-emerald-800', changes: 'bg-red-50 text-red-700', hold: 'bg-slate-100 text-ink-2', published: 'bg-blue-50 text-blue-800', draft: 'bg-slate-50 text-ink-3' };
export function ContentCalendar() {
  const base = useTerms().base; // 410차 P2: 줄 기준 안내의 브랜드 예시는 다짐에서만
  const today = ymdK(new Date());
  const [view, setView] = useState<'week' | 'month'>(() => { try { return localStorage.getItem('mkt-cal-view') === 'month' ? 'month' : 'week'; } catch { return 'week'; } });
  const [axis, setAxis] = useState<'brand' | 'channel'>(() => { try { return localStorage.getItem('mkt-cal-axis') === 'channel' ? 'channel' : 'brand'; } catch { return 'brand'; } });
  // #242 2단계: 보던 주(?w)·달(?m)·브랜드(?brand)는 주소에, 연 상세는 ?c= — 상세에서 연결 계정·업무로 갔다 뒤로 와도 같은 주·같은 상세
  const sp = useSearchParams();
  const [anchor, setAnchor] = useUrlState('w', today); // 주 보기 기준 날짜
  const [month, setMonth] = useUrlState('m', today.slice(0, 7));
  const [brand, setBrand] = useUrlState('brand', '');
  const [open, setOpen] = useState<string | null>(sp.get('c')); const [nw, setNw] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; date: string; time: string } | null>(null); const [dragOver, setDragOver] = useState<string | null>(null);
  useEffect(() => { try { localStorage.setItem('mkt-cal-view', view); localStorage.setItem('mkt-cal-axis', axis); } catch { /* 저장 못 해도 됨 */ } }, [view, axis]);
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const week = weekOf(anchor);
  const range = view === 'week' ? [week[0], week[6]] : [`${month}-01`, `${month}-${String(last).padStart(2, '0')}`];
  const { data, error, reload } = useApi<{ contents: CalContent[] }>(`/api/marketing/contents?from=${range[0]}&to=${range[1]}`, [range[0], range[1]]);
  const brands = useApi<{ brands: { id: string; name: string; color: string }[] }>('/api/marketing/brands');
  const sess = useSession(); const canEdit = sess.user.role === 'owner' || sess.user.role === 'admin';
  const all = (data?.contents ?? []).filter((c) => c.scheduled_at && (!brand || (brand === 'none' ? !c.brand : c.brand === brand)));
  const dayOf = (c: CalContent) => ymdK(new Date(c.scheduled_at!));
  const shift = (d: number) => { if (view === 'week') setAnchor(addDaysYmd(anchor, 7 * d)); else { const t = new Date(Date.UTC(y, m - 1 + d, 1)); setMonth(t.toISOString().slice(0, 7)); } };
  const goToday = () => { setAnchor(today); setMonth(today.slice(0, 7)); };
  async function move(id: string, date: string, time?: string) {
    const c = all.find((x) => x.id === id) ?? (data?.contents ?? []).find((x) => x.id === id); if (!c?.scheduled_at) return;
    if (c.status === 'published') return toast.error('게시된 콘텐츠는 옮길 수 없습니다');
    const hm = time ?? hmK(c.scheduled_at);
    try { await api(`/api/marketing/contents/${id}`, { method: 'PATCH', body: { scheduledAt: new Date(`${date}T${hm}:00+09:00`).toISOString() } }); toast.ok(`${date.slice(5).replace('-', '/')} ${hm} 로 옮겼습니다`); setMoving(null); reload(); }
    catch (e: any) { toast.error(e.message); }
  }
  // 행: 브랜드(등록된 브랜드 전부 + '브랜드 없음'이 있으면) 또는 채널(있는 채널만)
  const rows: { key: string; label: string; color: string }[] = axis === 'brand'
    ? [...(brands.data?.brands ?? []).filter((b) => !brand || b.name === brand).map((b) => ({ key: b.name, label: b.name, color: b.color })), ...(all.some((c) => !c.brand) && (!brand || brand === 'none') ? [{ key: '', label: '브랜드 없음', color: '#94A3B8' }] : [])]
    : Object.keys(CHANNELS).filter((k) => all.some((c) => c.channel === k)).map((k) => ({ key: k, label: CHANNELS[k], color: CH_COLOR[k] }));
  const inCell = (rk: string, d: string) => all.filter((c) => (axis === 'brand' ? (c.brand ?? '') === rk : c.channel === rk) && dayOf(c) === d).sort((a, b) => String(a.scheduled_at).localeCompare(String(b.scheduled_at)));
  const brandOptions = [...new Set(all.map((c) => c.brand).filter(Boolean) as string[]), ...(brands.data?.brands ?? []).map((b) => b.name)].filter((v, i, a) => a.indexOf(v) === i);
  const byDay = (d: number) => all.filter((c) => dayOf(c) === `${month}-${String(d).padStart(2, '0')}`);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const label = view === 'week' ? `${week[0].slice(5).replace('-', '/')} ~ ${week[6].slice(5).replace('-', '/')}` : `${y}.${String(m).padStart(2, '0')}`;
  return (
    <div className="space-y-3" data-testid="mkt-calendar" data-view={view}>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold" style={{ color: C }}>콘텐츠 캘린더</h1>
        <span className="inline-flex overflow-hidden rounded-input border border-line text-xs">{(['week', 'month'] as const).map((v) => <button key={v} type="button" onClick={() => setView(v)} className={cx('px-2.5 py-1', view === v ? 'bg-brand-600 font-semibold text-white' : 'bg-white text-ink-2')} data-testid={`mkt-cal-view-${v}`}>{v === 'week' ? '주' : '월'}</button>)}</span>
        {view === 'week' && <span className="inline-flex overflow-hidden rounded-input border border-line text-xs">{(['brand', 'channel'] as const).map((v) => <button key={v} type="button" onClick={() => setAxis(v)} className={cx('px-2.5 py-1', axis === v ? 'bg-slate-700 font-semibold text-white' : 'bg-white text-ink-2')} data-testid={`mkt-cal-axis-${v}`}
          title={v === 'brand' ? (base ? '줄마다 브랜드 하나(다짐·하이링크…) — 브랜드별로 한 주에 무엇이 나가는지 볼 때' : '줄마다 브랜드 하나 — 브랜드별로 한 주에 무엇이 나가는지 볼 때') : '줄마다 채널 하나(인스타그램·페이스북·블로그…) — 채널별로 빈 날을 찾을 때'} aria-label={v === 'brand' ? '줄 기준: 브랜드' : '줄 기준: 채널'}>{v === 'brand' ? '줄 = 브랜드' : '줄 = 채널'}</button>)}</span>}
        <select className={cx(inputCls, 'h-8 w-auto py-0 text-xs')} value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="브랜드" data-testid="mkt-cal-brand"><option value="">브랜드 전체</option>{brandOptions.map((b) => <option key={b} value={b}>{b}</option>)}<option value="none">브랜드 없음</option></select>
        <span className="ml-auto flex items-center gap-1"><Button size="sm" variant="secondary" onClick={() => shift(-1)} aria-label={view === 'week' ? '이전 주' : '이전 달'}>‹</Button><button type="button" onClick={goToday} className="min-w-24 text-center text-sm font-medium tabular-nums hover:underline" data-testid="mkt-cal-label" title="오늘로">{label}</button><Button size="sm" variant="secondary" onClick={() => shift(1)} aria-label={view === 'week' ? '다음 주' : '다음 달'}>›</Button></span>
      </div>
      {error ? <ErrorBox error={error} retry={reload} /> : view === 'week' ? (
        <div>
        <p className="mb-1 text-xs text-ink-2 sm:hidden" data-testid="mkt-week-scroll-hint">옆으로 밀면 나머지 요일이 보입니다</p>
        <ScrollX className="rounded-card border border-line bg-white shadow-card" data-testid="mkt-week">
          <div className="grid min-w-[560px] grid-cols-[5rem_repeat(7,minmax(0,1fr))] text-xs sm:min-w-[880px] sm:grid-cols-[7rem_repeat(7,minmax(0,1fr))]">
            <div className="sticky left-0 z-10 border-b border-r border-line bg-slate-50 p-1.5 text-[12px] text-ink-3">{axis === 'brand' ? '브랜드' : '채널'}</div>
            {week.map((d, i) => <div key={d} className={cx('border-b border-line p-1.5 text-center', d === today ? 'bg-brand-50 font-semibold text-brand-800' : 'bg-slate-50 text-ink-2')} data-testid={`mkt-week-col-${d}`} data-today={d === today ? '1' : undefined}>{'일월화수목금토'[i]} <span className="tabular-nums">{Number(d.slice(8))}</span>{d === today && <span className="ml-1 rounded bg-brand-600 px-1 text-[12px] text-white">오늘</span>}</div>)}
            {rows.map((r) => (
              <Fragment key={r.key || '__none'}>
                <div className="sticky left-0 z-10 flex items-start gap-1.5 border-b border-r border-line bg-white p-1.5 font-medium" data-testid={`mkt-week-row-${r.key || 'none'}`}><i className="mt-1 inline-block size-2 shrink-0 rounded-full" style={{ background: r.color }} /><span className="truncate">{r.label}</span></div>
                {week.map((d) => { const items = inCell(r.key, d); const cell = `${r.key || 'none'}|${d}`;
                  return (
                    <div key={d} className={cx('min-h-16 border-b border-line p-1', d === today && 'bg-brand-50/40', dragOver === cell && 'bg-brand-100 ring-2 ring-inset ring-brand-400')} data-testid={`mkt-week-cell-${r.key || 'none'}-${d}`}
                      onDragOver={(e) => { if (canEdit) { e.preventDefault(); setDragOver(cell); } }} onDragLeave={() => setDragOver((v) => (v === cell ? null : v))}
                      onDrop={(e) => { e.preventDefault(); setDragOver(null); const id = e.dataTransfer.getData('text/plain'); if (id) move(id, d); }}
                      onDoubleClick={(e) => { if (e.target === e.currentTarget) setNw(d); }} title={canEdit ? '빈 곳 두 번 클릭 = 새 콘텐츠 · 카드를 끌어다 놓으면 날짜 이동' : undefined}>
                      {items.map((c) => { const thumb = (c.media_info ?? [])[0]; const mv = moving?.id === c.id;
                        return (
                          <div key={c.id} className={cx('relative mb-1 rounded-input border border-line bg-white p-1 shadow-sm', c.status === 'published' && 'opacity-70', canEdit && c.status !== 'published' && 'cursor-grab')} draggable={canEdit && c.status !== 'published'}
                            onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.id); e.dataTransfer.effectAllowed = 'move'; }} data-testid="mkt-week-card" data-id={c.id} data-status={c.status}>
                            <button type="button" onClick={() => setOpen(c.id)} className="flex w-full items-start gap-1.5 text-left">
                              {thumb ? <MediaThumb src={`/api/library/${thumb.id}/download?inline=1`} mime={thumb.mime} className="hidden size-10 shrink-0 rounded object-cover sm:block" /> : <span className="hidden size-10 shrink-0 items-center justify-center rounded bg-slate-100 text-[12px] text-ink-3 sm:flex">{c.media_count ? '시안' : '없음'}</span>}
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12px] font-medium" title={c.title}>{c.is_test ? '[시험] ' : ''}{c.title}</span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[12px]"><span className="inline-block size-1.5 rounded-full" style={{ background: CH_COLOR[c.channel] }} /><span className={cx('rounded px-1', STATUS_TONE[c.status] ?? 'bg-slate-100')}>{STATUS[c.status] ?? c.status}</span></span>
                              </span>
                            </button>
                            {canEdit && c.status !== 'published'
                              ? <button type="button" onClick={() => setMoving(mv ? null : { id: c.id, date: dayOf(c), time: hmK(c.scheduled_at!) })} className="mt-0.5 text-[12px] tabular-nums text-brand-700 hover:underline" data-testid="mkt-card-move" title="날짜·시각 옮기기">{hmK(c.scheduled_at!)} ✎</button>
                              : <span className="mt-0.5 block text-[12px] tabular-nums text-ink-3">{hmK(c.scheduled_at!)}</span>}
                            {mv && moving && <div className="absolute left-0 top-full z-20 mt-0.5 flex w-56 flex-wrap items-center gap-1 rounded-input border border-line bg-white p-1.5 shadow-card" data-testid="mkt-move-box" onClick={(e) => e.stopPropagation()}>
                              <input type="date" className={cx(inputCls, 'h-7 flex-1 px-1 py-0 text-[12px]')} value={moving.date} onChange={(e) => setMoving({ ...moving, date: e.target.value })} aria-label="게시 날짜" data-testid="mkt-move-date" />
                              <input type="time" className={cx(inputCls, 'h-7 w-20 px-1 py-0 text-[12px]')} value={moving.time} onChange={(e) => setMoving({ ...moving, time: e.target.value })} aria-label="게시 시각" data-testid="mkt-move-time" />
                              <Button size="sm" onClick={() => move(c.id, moving.date, moving.time)} data-testid="mkt-move-save">옮기기</Button><Button size="sm" variant="secondary" onClick={() => setMoving(null)}>취소</Button>
                            </div>}
                          </div>);
                      })}
                    </div>);
                })}
              </Fragment>))}
            {!rows.length && <div className="col-span-8 p-6 text-center text-ink-3">이 주에 예정된 콘텐츠가 없습니다{canEdit ? ' — 빈 칸을 두 번 클릭하면 새 콘텐츠' : ''}</div>}
          </div>
        </ScrollX>
        </div>
      ) : (
        <div className="grid grid-cols-7 gap-px overflow-hidden rounded-card border border-line bg-line text-xs">
          {'일월화수목금토'.split('').map((d) => <div key={d} className="bg-slate-50 py-1 text-center font-medium text-ink-2">{d}</div>)}
          {Array.from({ length: first }, (_, i) => <div key={`b${i}`} className="min-h-20 bg-white" />)}
          {Array.from({ length: last }, (_, i) => i + 1).map((d) => (
            <div key={d} className={cx('min-h-20 bg-white p-1', `${month}-${String(d).padStart(2, '0')}` === today && 'bg-brand-50/40')} data-testid={`mkt-day-${d}`}>
              <button type="button" className="text-[12px] text-ink-3 hover:underline" onClick={() => setNw(`${month}-${String(d).padStart(2, '0')}`)} aria-label={`${m}월 ${d}일 새 콘텐츠`}>{d}</button>
              {byDay(d).map((c) => <button key={c.id} type="button" onClick={() => setOpen(c.id)} className={cx('mt-0.5 block w-full truncate rounded px-1 text-left text-[12px] text-white', c.status === 'published' && 'opacity-60')} style={{ background: CH_COLOR[c.channel] }} title={`${c.title} · ${STATUS[c.status]}`}>{c.status === 'approved' ? '✓ ' : c.status === 'pending' ? '… ' : ''}{c.title}</button>)}
            </div>))}
        </div>
      )}
      <p className="flex flex-wrap gap-2 text-xs text-ink-2">{Object.entries(CHANNELS).map(([k, l]) => <span key={k} className="inline-flex items-center gap-1"><span className="size-2 rounded-full" style={{ background: CH_COLOR[k] }} />{l}</span>)}{view === 'week' ? <span>· 카드를 끌어다 놓으면 날짜 이동(관리자) · 시각 ✎ 로 날짜·시각 옮기기 · 게시된 글은 못 옮김</span> : <span>· ✓ 승인 · … 승인 대기</span>}</p>
      {open && <ContentDetail id={open} onClose={() => setOpen(null)} onChange={reload} />}
      {nw && <NewContent date={nw} onClose={() => setNw(null)} onDone={reload} />}
    </div>
  );
}

/** 전화 문의: 입력·제외·[영업 리드로](영업 담당 업무 카드) */
export function Calls() {
  const { data, error, reload } = useApi<{ adKeywords?: string[]; calls: { id: string; phone: string; called_at: string; source: string | null; status: string; memo: string | null; task_id: string | null; brand: string | null; ad_keyword?: string | null }[] }>('/api/marketing/calls');
  const [f, setF] = useState({ phone: '', source: '', memo: '', adKeyword: '' });
  async function add(e: React.FormEvent) { e.preventDefault(); try { await api('/api/marketing/calls', { body: { phone: f.phone, source: f.source || undefined, memo: f.memo || undefined, adKeyword: f.adKeyword.trim() || undefined } }); setF({ phone: '', source: '', memo: '', adKeyword: '' }); reload(); } catch (er: any) { toast.error(er.message); } }
  const [conv, setConv] = useState<string | null>(null); const [convBusy, setConvBusy] = useState(false); // #1124 담당 고르기
  async function convert(id: string, assigneeIds?: string[]) { setConvBusy(true); try { const r = await api<{ taskId: string; leadId: string | null }>(`/api/marketing/calls/${id}/convert`, { body: assigneeIds ? { assigneeIds } : {} }); setConv(null); toast.ok(r.leadId ? '영업 진행(리드)에 올리고 업무를 만들었습니다 — 완료할 때 다음 연락일을 묻습니다' : '영업 업무로 만들었습니다'); reload(); return r; } catch (e: any) { toast.error(e.message); } finally { setConvBusy(false); } }
  async function exclude(id: string, status: string) { try { await api(`/api/marketing/calls/${id}`, { method: 'PATCH', body: { status } }); reload(); } catch (e: any) { toast.error(e.message); } }
  return (
    <div className="space-y-3" data-testid="mkt-calls">
      <h1 className="text-xl font-bold" style={{ color: C }}>전화 문의</h1>
      <AssignDialog open={!!conv} onClose={() => setConv(null)} title="전화 문의 → 영업 리드로" note="이 문의를 맡을 담당을 고르세요. 업무를 만들고, 영업 공간을 쓰면 영업 진행(리드)에도 올립니다." space="marketing" busy={convBusy} okLabel="업무 만들기"
        onOk={(ids) => { if (conv) void convert(conv, ids); }} />
      <form onSubmit={add} className="grid gap-2 rounded-card border border-line bg-white p-3 shadow-card sm:grid-cols-[10rem_1fr_1fr_1fr_auto]">
        <input className={inputCls} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="전화번호" required aria-label="전화번호" inputMode="tel" data-testid="call-phone" />
        <input className={inputCls} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder="들어온 곳(광고·페이지)" aria-label="들어온 곳" />
        {/* 광고 최적화 1차 ③ "어떻게 알고 전화하셨어요?" → 광고 키워드별 전환당 비용에 들어감 */}
        <input className={inputCls} value={f.adKeyword} onChange={(e) => setF({ ...f, adKeyword: e.target.value })} placeholder="광고 키워드(알면)" aria-label="광고 키워드" list="call-ad-keywords" maxLength={60} data-testid="call-ad-keyword" />
        <datalist id="call-ad-keywords">{(data?.adKeywords ?? []).map((k) => <option key={k} value={k} />)}</datalist>
        <input className={inputCls} value={f.memo} onChange={(e) => setF({ ...f, memo: e.target.value })} placeholder="메모" aria-label="메모" />
        <Button type="submit" data-testid="call-add">추가</Button>
      </form>
      {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Skeleton rows={3} /> : (
        <ul className="space-y-1.5">{data.calls.map((c) => (
          <li key={c.id} className={cx('flex flex-wrap items-center gap-2 rounded-card border border-line bg-white p-3 text-sm', c.status === 'excluded' && 'opacity-60')} data-testid="call-row">
            <span className="font-medium tabular-nums">{c.phone}</span><span className="text-xs text-ink-2">{fmtDateTime(c.called_at)}{c.source ? ` · ${c.source}` : ''}{c.ad_keyword ? ` · 광고: ${c.ad_keyword}` : ''}{c.memo ? ` · ${c.memo}` : ''}</span>
            <span className="ml-auto flex gap-1.5">
              {c.task_id ? <Link href={`/tasks/${c.task_id}`} className="text-xs underline" style={{ color: '#2563EB' }}>영업 업무 보기</Link>
                : c.status === 'excluded' ? <Button size="sm" variant="secondary" onClick={() => exclude(c.id, 'new')}>되살리기</Button>
                : <><Button size="sm" onClick={() => setConv(c.id)} data-testid="call-convert">영업 리드로</Button><Button size="sm" variant="secondary" onClick={() => exclude(c.id, 'excluded')}>제외</Button></>}
            </span>
          </li>))}{!data.calls.length && <li className="text-sm text-ink-3">아직 전화 문의가 없습니다</li>}</ul>
      )}
    </div>
  );
}

/** 188차 #621(대표 10/25 '시안 기록에 어떤 사진·왜·보정 내용'): 표지·카드뉴스 장·블로그 본문마다 쓴 실사(자료실 이름·폴더)·고른 까닭·보정 — 서버가 그린 시안만 */
type PhotoRow = { where: string; id: string | null; title: string | null; folder: string | null; space: string | null; scene: boolean; gen?: boolean; why: string; fix: string[]; face?: 'masked' | 'dropped'; small?: number; ref?: { id: string | null; title: string | null; kind: 'edit' | 'ref' | 'look'; team?: boolean; hidden?: boolean } };
const SPACE_KO: Record<string, string> = { work: '업무 공간', sales: '영업 공간', marketing: '마케팅 공간' };
/** 189차 빈 사진 칸 · 실사 참고 생성 상태(고객사엔 상태·까닭·장 수만, 우리 회사·슈퍼관리자는 detail) */
type FillView = { status: string | null; reason: string | null; total: number; made: number; credits: number | null; rejected?: number; rejectedCredits?: number; by: string | null; empty: number; canStart: boolean; detail?: { model: string | null; error: string | null; jobs?: { where?: string; status: string; model: string | null; error: string | null; fallback?: { from: string; why: string; at: string } | null }[] };
  edit?: boolean; flagged?: { where: string; why: string }[]; gens?: number; canRedo?: boolean; removed?: number; skip?: string;
  /** #260 지금 시안의 AI 사진 수·[사진 전부 새로]·워크인(화면 브랜드)·모델 비교 */ ai?: number; screen?: boolean; canRenew?: boolean; canCompare?: boolean; shots?: number; genModel?: string | null;
  compare?: { status: string; where: string; topic: string; credits: number | null; reason: string | null; refKind: string | null; ref?: string | null; items: { label: string; status: string; fileId: string | null; check: string | null; ok: boolean | null }[] } | null };
const FILL_KO: Record<string, string> = { generating: '만드는 중', done: '채움', failed: '못 만듦', skipped: '건너뜀', stale: '붙이지 않음', none: '빈 칸 없음' };
function FillBox({ id, f, short, onDone }: { id: string; f: FillView; short?: ReturnType<typeof pagesShort>; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function go(action: 'start' | 'check' | 'redo' | 'renew' | 'compare') {
    // #227 예전 방식 생성 사진은 자료실에 남고(쓰지 않음) 시안에서만 빠짐 — 새 사진은 크레딧이 듦
    if (action === 'redo' && !confirm(`이 시안에 붙은 생성 사진 ${f.gens ?? 0}장을 빼고 새 방식으로 다시 채웁니다.\n· 뺀 사진은 자료실에 '쓰지않음'으로 남습니다(다시 고르지 않음)\n· 새 방식: 글과 맞는 같은 브랜드 실사가 있으면 그대로 고쳐 씀(어둠·흐림·글자·사람만) — 없으면 글 내용으로 '영업시간에 찍은 깨끗한 실제 시설 사진'처럼 새로 그림\n· 붙이기 전 자동 검사(글자·얼굴·이상한 물체·앞에 끼어든 것·AI 티·낡고 지저분함·3D 조감도 같음·같은 색 소품 반복)에 걸리면 2번까지 다시 만듦\n· 마케팅 크레딧 한도 안에서 장당 크레딧이 듭니다\n진행할까요?`)) return;
    // #260 사진 전부 새로 — 예전 AI 사진(빈 칸 생성·예전 생성·AI 보정)은 자료실에 남고 시안에서만 빠짐
    if (action === 'renew' && !confirm(f.screen ? `이 시안의 AI 사진 ${f.ai ?? 0}장을 빼고, 빈 본문 자리는 글(소제목 단락)과 낱말이 맞는 앱·웹 화면 캡처로 채웁니다.\n· 뺀 사진은 자료실에 '쓰지않음'으로 남습니다\n· 맞는 캡처가 없는 자리는 비워 둡니다(아무 캡처나 넣지 않음) · 생성 없음(크레딧 0)\n진행할까요?`
      : `이 시안의 AI 사진 ${f.ai ?? 0}장을 모두 빼고 새로 만듭니다.\n· 뺀 사진은 자료실에 '쓰지않음'으로 남습니다(다시 고르지 않음)\n· 새 사진: 글 장면 + 그 브랜드 실제 시설 사진을 참고 이미지로 넣어 만듦(글자·간판·로고 없이, 얼굴 안 보이게, 깨끗한 실제 시설)\n· 이 시안은 먼저 1장 — 결과를 보고 [빈 칸 생성으로 채우기]로 나머지\n· 마케팅 크레딧 한도 안에서 장당 크레딧이 듭니다\n진행할까요?`)) return;
    if (action === 'compare' && !confirm(`첫 빈 칸(없으면 표지) 하나를 같은 지시문·같은 참고 사진으로 모델마다 1장씩(최대 3장) 만들어 나란히 보여 줍니다.\n· 시안에는 붙이지 않습니다(자료실 «마케팅/AI 생성 비교»에 '쓰지않음'으로 남음)\n· 장당 크레딧이 듭니다(한도 안)\n진행할까요?`)) return;
    setBusy(true);
    try {
      const r = await api<FillView>(`/api/marketing/contents/${id}/fill`, { body: { action } });
      const kind = r.edit ? '실사 편집' : '실사 참고 생성';
      if (action === 'compare') { toast.ok('모델 비교 사진을 만들기 시작했습니다 — 1~3분 뒤 [지금 확인]'); onDone(); return; }
      const head = r.removed ? `AI 사진 ${r.removed}장을 뺐습니다 · ` : '';
      if (action === 'renew' && r.screen) { toast.ok(`${head}${r.shots ? `화면 캡처 ${r.shots}장으로 본문을 채웠습니다` : '글과 맞는 화면 캡처가 없어 본문 자리는 비워 뒀습니다'}`); onDone(); return; }
      toast.ok(r.removed && r.skip ? `${head}${r.skip}` : r.status === 'generating' ? `${head}${kind}을 시작했습니다(${r.total}장) — 다 되면 그 칸만 다시 그려 새 버전으로 올립니다` : r.status === 'done' ? `생성 사진 ${r.made}장으로 빈 칸을 채웠습니다 — 다시 승인 대기` : `${head}${r.reason ?? '확인했습니다'}`);
      onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="rounded-input border border-line p-3 text-xs" data-testid="mkt-fill" data-status={f.status ?? ''}>
      <p className="text-ink-2"><b>빈 사진 칸 {f.empty}칸</b>{short && <span data-testid="mkt-fill-short"> · 장 수는 따로: 지금 {short.have}{short.unit} — {short.more}{short.unit} 더 필요(빈 칸이 아니라 장이 모자람)</span>}{f.status ? ` · ${f.edit ? '실사 편집' : '실사 참고 생성'}: ${FILL_KO[f.status] ?? f.status}` : ''}{f.status === 'generating' ? ` (${f.made}/${f.total}장)` : ''}{f.status === 'done' ? ` ${f.made}장${f.credits ? ` · 크레딧 ${f.credits}` : ''}` : ''}</p>
      {f.reason && <p className="mt-0.5 text-ink-3" data-testid="mkt-fill-reason">{f.reason}</p>}
      {/* #281 ⓑ 검사에 걸려 버린 생성 사진도 크레딧이 듦 */}
      {!!f.rejected && <p className="mt-0.5 text-ink-3" data-testid="mkt-fill-rejected">검사에 걸려 버린 사진 {f.rejected}장{f.rejectedCredits ? ` · 크레딧 ${f.rejectedCredits}` : ''} (자료실에 &apos;쓰지않음&apos;으로 남음)</p>}
      {!!f.flagged?.length && <ul className="mt-1 space-y-0.5 rounded-input bg-amber-50 px-2 py-1.5 text-amber-900" data-testid="mkt-fill-flagged">
        <li className="font-semibold">다시 만들기 필요 {f.flagged.length}장 — 예전 방식으로 검사에 걸린 사진을 붙였습니다(확인 뒤 바꾸거나 다시 채우기)</li>
        {f.flagged.map((x, k) => <li key={k} className="break-words"><b>{x.where}</b> · {x.why}</li>)}</ul>}
      {f.detail?.error && <p className="mt-0.5 break-all text-ink-3">자세히(운영): {f.detail.model ?? ''} {f.detail.error}</p>}
      {/* #280 새로 그리기 모델 실패 → 편집 모델로 넘긴 칸·칸별 실패 까닭(운영만) */}
      {!!f.detail?.jobs?.some((j) => j.fallback || j.error) && <ul className="mt-0.5 space-y-0.5 break-all text-ink-3" data-testid="mkt-fill-jobs">
        {f.detail.jobs.filter((j) => j.fallback || j.error).map((j, k) => <li key={k}><b>{j.where ?? ''}</b> {j.fallback ? `${j.fallback.from} 실패(${j.fallback.why}) → ${j.model ?? '편집 모델'}로 다시 · ` : ''}{j.error ? `${j.model ?? ''} ${j.error}` : ({ completed: '만듦', queued: '만드는 중', in_progress: '만드는 중' } as Record<string, string>)[j.status] ?? j.status}</li>)}</ul>}
      {f.compare && <CompareStrip c={f.compare} />}
      {(f.canStart || f.canRedo || f.canRenew || f.canCompare || f.status === 'generating' || f.compare?.status === 'generating') && <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {f.canStart && <Button size="sm" variant="secondary" disabled={busy} onClick={() => go('start')} data-testid="mkt-fill-start">{busy ? '요청하는 중…' : '빈 칸 생성으로 채우기'}</Button>}
        {f.canRedo && <Button size="sm" variant="secondary" disabled={busy} onClick={() => go('redo')} data-testid="mkt-fill-redo">{busy ? '요청하는 중…' : `생성 사진 ${f.gens}장 빼고 다시 채우기`}</Button>}
        {f.canRenew && <Button size="sm" variant="secondary" disabled={busy} onClick={() => go('renew')} data-testid="mkt-fill-renew">{busy ? '요청하는 중…' : f.screen ? '본문을 화면 캡처로' : '사진 전부 새로 만들기'}</Button>}
        {f.canCompare && <Button size="sm" variant="secondary" disabled={busy} onClick={() => go('compare')} data-testid="mkt-fill-compare">{busy ? '요청하는 중…' : '모델 비교 3장'}</Button>}
        {(f.status === 'generating' || f.compare?.status === 'generating') && <Button size="sm" variant="secondary" disabled={busy} onClick={() => go('check')} data-testid="mkt-fill-check">지금 확인</Button>}
        {f.genModel && <span className="text-ink-3">빈 칸 생성 모델: {f.genModel}(브랜드 키트)</span>}
        {(f.canStart || f.canRedo) && <span className="text-ink-3">글과 맞는 같은 브랜드 실사(얼굴 안 보이는 사진){f.edit ? '를 그대로 고쳐 씁니다(같은 장소·구도에서 어둠·흐림·글자·사람만)' : '를 참고로 실사풍 사진을 만들어 그 칸만 다시 그립니다'} — 맞는 실사가 없는 칸은 글 내용으로 영업시간에 찍은 깨끗한 실제 시설 사진처럼 새로 그립니다(얼굴은 보이지 않게, 회사 실사가 있으면 그 시설 마감·기구를 따름) · 한 번에 4장까지(블로그는 대표 이미지·본문 사진 3장까지) · 마케팅 크레딧 한도 안 · 글자·얼굴·이상한 물체·AI 티·낡고 지저분함·3D 조감도 같음·같은 색 소품 반복이 보이면 2번까지 다시 만들고, 그래도 걸리면 &apos;다시 만들기 필요&apos;로 표시 · 생성 사진은 자료실 «마케팅/AI 생성(실사 참고)»에 남습니다.</span>}
      </div>}
    </div>
  );
}
/** #260 모델 비교 — 같은 장면·같은 참고 사진으로 만든 후보를 나란히(시안에는 안 붙음) */
function CompareStrip({ c }: { c: NonNullable<FillView['compare']> }) {
  const ST: Record<string, string> = { generating: '만드는 중', done: '끝', failed: '못 만듦' };
  return (
    <div className="mt-2 rounded-input border border-line p-2" data-testid="mkt-fill-compare-box" data-status={c.status}>
      <p className="text-ink-2"><b>모델 비교</b> · {c.where} · {ST[c.status] ?? c.status}{c.credits ? ` · 크레딧 ${c.credits}` : ''}{c.refKind ? ` · 참고: ${c.refKind === 'look' ? '같은 시설 종류 현장 사진' : '같은 브랜드 실사'}` : ''}</p>
      <p className="mt-0.5 break-words text-ink-3">장면: {c.topic}</p>
      {c.ref && <p className="mt-0.5 break-words text-ink-3" data-testid="mkt-fill-compare-ref">참고 실사 파일: <a href={`/api/library/${c.ref}/download?inline=1`} target="_blank" rel="noreferrer" className="font-mono underline">{c.ref.slice(0, 8)}</a></p>}
      {c.reason && <p className="mt-0.5 text-ink-3">{c.reason}</p>}
      <ul className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {c.items.map((x, k) => (
          <li key={k} className="min-w-0 rounded-input border border-line p-1.5" data-testid="mkt-fill-compare-item">
            {x.fileId ? <a href={`/api/library/${x.fileId}/download?inline=1`} target="_blank" rel="noreferrer"><img src={`/api/library/${x.fileId}/download?inline=1`} alt={x.label} className="aspect-square w-full rounded-input object-cover" loading="lazy" /></a>
              : <div className="flex aspect-square w-full items-center justify-center rounded-input bg-canvas text-ink-3">{x.status === 'failed' || x.status === 'timeout' ? '못 만듦' : '만드는 중'}</div>}
            <p className="mt-1 break-words font-medium text-ink-2">{x.label}</p>
            {x.check && <p className={`break-words ${x.ok === false ? 'text-amber-800' : 'text-ink-3'}`}>{x.check}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
function PhotoRecord({ rows }: { rows: PhotoRow[] }) {
  const used = rows.filter((r) => r.face !== 'dropped'); const real = used.filter((r) => r.id && !r.gen).length; const gens = used.filter((r) => r.id && r.gen).length; const gone = rows.length - used.length;
  return (
    <details className="rounded-input border border-line p-3 text-xs" data-testid="mkt-photo-record">
      <summary className="cursor-pointer font-medium text-ink-2">사진 기록 <span className="font-normal text-ink-3">— 실사 {real}장{gens ? ` · 생성 ${gens}장` : ''} / {used.length}칸{gone ? ` · 얼굴 때문에 뺀 사진 ${gone}장` : ''} · 어떤 사진을 왜 골랐고 어떻게 보정했는지</span></summary>
      <ul className="mt-2 space-y-1">{rows.map((r, k) => (
        <li key={k} className="flex flex-wrap items-baseline gap-x-1.5" data-testid="mkt-photo-row" data-photo={r.id ?? ''}>
          <b className="shrink-0">{r.where}</b>
          {r.id ? <a href={`/api/library/${r.id}/download?inline=1`} target="_blank" rel="noopener" className="break-all text-brand-800 underline">{r.title ?? '(지워진 사진)'}</a> : <span className="text-ink-3">색 바탕</span>}
          {r.id && r.folder && <span className="text-ink-3">({r.folder}{r.space && r.space !== 'marketing' ? ` · ${SPACE_KO[r.space] ?? r.space}` : ''})</span>}
          {r.scene && <span className="rounded bg-blue-50 px-1 text-blue-800">영상 장면</span>}
          {r.gen && <span className="rounded bg-amber-50 px-1 text-amber-800" data-testid="mkt-photo-gen">AI 생성(실사 참고)</span>}
          {r.face === 'dropped' && <span className="rounded bg-red-50 px-1 text-red-800" data-testid="mkt-photo-face-dropped">뺌 — 얼굴</span>}
          {r.fix.length > 0 && <span className="rounded bg-emerald-50 px-1 text-emerald-800" data-testid="mkt-photo-fix">보정: {r.fix.join('·')}</span>}
          {!!r.small && <span className="rounded bg-amber-50 px-1 text-amber-800" title="원본 긴 변이 1,600px 보다 작은 사진(카카오톡으로 줄여 받은 사진 등) — 사진 고르기에서 뒤로 두고, 같은 장면의 큰 원본이 있으면 그것을 씁니다" data-testid="mkt-photo-small">작은 원본 {r.small.toLocaleString()}px</span>}
          <span className="basis-full pl-0.5 text-ink-3">{r.why}</span>
          {r.ref && <span className="basis-full pl-0.5" data-testid="mkt-photo-ref" data-kind={r.ref.kind}>
            <span className="text-ink-2">{r.ref.kind === 'edit' ? '고쳐 쓴 원본' : r.ref.kind === 'look' ? '참고한 현장 사진' : '참고한 실사'}: </span>
            {r.ref.id ? <a href={`/api/library/${r.ref.id}/download?inline=1`} target="_blank" rel="noopener" className="break-all text-brand-800 underline">{r.ref.title ?? '(지워진 사진)'}</a> : <span className="text-ink-3">{r.ref.hidden ? '부서·팀 자료(볼 권한 없음)' : '(지워진 사진)'}</span>}
            {r.ref.team && r.ref.id && <span className="ml-1 text-ink-3">(부서·팀 자료)</span>}
          </span>}
        </li>))}</ul>
    </details>
  );
}
