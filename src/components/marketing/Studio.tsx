'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Copy, Play } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { Button, ErrorBox, Field, Modal, Skeleton, cx, fmtDateTime, inputCls, toast } from '@/components/ui';
import { MediaPick } from './MediaPick';
import { ScoreChip, TimingTable, designUsed } from './QualityPanel';
import { MODE_HINT, ModeChip, ModeToggle, type Mode } from './ModeToggle';

/**
 * 대표 10/20 19:00 제작의뢰실: 의뢰 폼(브랜드·채널/종류·목적·핵심 메시지·참고·톤·수량·마감) → AI 30년차 마케터 프롬프트(영문 + 한글 요약 + 참고 사진 + 자막) → [수정]/[생성]
 * → 생성(Higgsfield 연동 전엔 제작 요청 카드로 로컬 도우미에) → 승인 대기. 월 운영 목표 주간 달력에서 오면(?brand=&message=&kind=) 의뢰가 미리 채워짐.
 */
const C = 'rgb(var(--brand-600))';
/** #534 프롬프트 검사(필수 칸 8개): 점수 · 칸별 ✓/✗ · 처음 점수와 보강한 칸(AI 가 쓴 칸 또는 기본값) */
type PCheck = { score: number; before: number; items: { key: string; label: string; ok: boolean; note?: string }[]; fixed: string[]; by: 'ai' | 'default' | null };
const ITEM_SHORT: Record<string, string> = { scene: '장면', korean: '한국인·한국 배경', camera: '카메라', light: '빛·키트 색', composition: '구도', props: '소품', negative: '금지', refs: '참고 사진' };
function PromptCheckBox({ c }: { c: PCheck }) {
  const cls = c.score >= 88 ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : c.score >= 63 ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-red-200 bg-red-50 text-red-800';
  return (
    <div className="mt-1.5 rounded-input border border-line bg-white p-2" data-testid="studio-prompt-check">
      <div className="flex flex-wrap items-center gap-1.5"><span className={cx('rounded-full border px-2 py-0.5 text-[12px] font-semibold', cls)} data-testid="studio-prompt-score">프롬프트 검사 {c.score}점</span>
        {c.fixed.length > 0 && <span className="text-[12px] text-ink-2" data-testid="studio-prompt-fixed">처음 {c.before}점 → 빠진 칸 {c.fixed.map((k) => ITEM_SHORT[k] ?? k).join('·')} {c.by === 'ai' ? 'AI 가 쓴 칸으로 보강' : '기본값으로 보강'}</span>}</div>
      <ul className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[12px]">{c.items.map((i) => <li key={i.key} className={i.ok ? 'text-emerald-800' : 'text-red-700'} title={i.note ?? i.label} data-testid="studio-prompt-item" data-ok={i.ok || undefined}>{i.ok ? '✓' : '✗'} {i.label}{!i.ok && i.note ? ` — ${i.note}` : ''}</li>)}</ul>
    </div>
  );
}
/** 로컬 10/20 22:30 ⑤: 표시 단위가 달러면 장당·초당 USD × 수량(영상 15초) + 원 환산 */
function estLabel(m: { kind: string; credits: number; usd?: number | null }, quantity: number, v: { pricing?: string; usdKrw?: number }) {
  if (v.pricing === 'usd' && m.usd != null) { const usd = Math.round(m.usd * (m.kind === 'video' ? 15 : 1) * quantity * 1000) / 1000; return `약 $${usd} (≈${Math.round(usd * (v.usdKrw ?? 1400)).toLocaleString('ko-KR')}원)`; }
  return `${m.credits * quantity}크레딧`;
}
type Brief = { id: string; brand: string | null; brand_id: string | null; channel: string; kind: string; purpose: string; mode?: string | null; message: string; refs: any; tone: string | null; quantity: number; due_date: string | null; status: string; prompt: any; content_id: string | null; est_credits: number; result: any; error: string | null; created_by_name: string | null; created_at: string; content_status: string | null; open_requests: number ; progress?: Progress | null };
type View = { briefs: Brief[]; brands: { id: string; name: string; tone: string | null }[]; recent: { id: string; title: string; channel: string }[]; kinds: Record<string, { label: string; aspect: string; px: string; media: string }>; purposes: Record<string, string>; canGenerate: boolean; pricing?: 'credits' | 'usd'; usdKrw?: number; provider: 'higgsfield' | 'card'; models: { id: string; kind: string; name: string; credits: number; ref?: boolean }[] ; video?: { tts: { ready: boolean; provider: string | null }; captures: number; bgm: number } };
const STATUS: Record<string, [string, string]> = { queued: ['대기', 'bg-slate-100 text-ink-2'], prompting: ['프롬프트 작성 중', 'bg-blue-50 text-blue-800'], ready: ['프롬프트 준비', 'bg-brand-50 text-brand-800'], generating: ['생성 중', 'bg-amber-50 text-amber-800'], review: ['승인 대기', 'bg-orange-50 text-orange-800'], published: ['게시됨', 'bg-emerald-50 text-emerald-800'], rejected: ['반려', 'bg-red-50 text-red-800'], failed: ['실패', 'bg-red-50 text-red-800'] };
const labelOf = (b: Brief) => (b.content_status === 'published' ? STATUS.published : b.content_status === 'changes' && b.status === 'review' ? ['수정 요청', 'bg-slate-100 text-ink-2'] : STATUS[b.status] ?? [b.status, 'bg-slate-100 text-ink-2']);

type SceneP = { k: number; seconds: number; line: string; status: string; screen: boolean; regens: number; qa: { checked: boolean; ok: boolean; issues: string[] } | null; beat?: string | null; kf?: string | null; castOff?: boolean };
/** 209차 #666 ⑦ 하이링크 검수 기준(정면 컷·실제 화면·어두운 장면·자막 크기·끝 화면) */
type Checks = { front: { n: number; need: number; known: boolean }; screens: { n: number; need: number }; dark: number; subPct: number | null; end: { logo: boolean; headline: boolean; phone: boolean }; fails: string[] };
type Progress = { stage: string; label: string; done: number; total: number; review: string[]; checkFails?: string[]; notes: string[]; audio: { narration: string | null; bgm: string | null } | null; reuse?: boolean; cast?: 'ref' | 'text' | null; checks?: Checks | null;
  variants: { n: number; mediaId: string | null; duration: number | null; error: string | null; renderError: string | null; scenes: SceneP[] }[] };
const SC: Record<string, string> = { completed: 'bg-emerald-50 text-emerald-800', queued: 'bg-slate-100 text-ink-2', in_progress: 'bg-amber-50 text-amber-800', pending: 'bg-slate-100 text-ink-2', keyframe: 'bg-amber-50 text-amber-800' };
/** 209차 ① 광고 문법 자리(훅 → 상황 → 해결 → 결과) */
const BEAT: Record<string, string> = { hook: '훅', situation: '상황', solution: '해결', result: '결과' };
function CheckChips({ c }: { c: Checks }) {
  const end = [c.end.logo && '로고', c.end.headline && '한 줄', c.end.phone && '전화'].filter(Boolean).join('·');
  const rows: [string, string, boolean | null][] = [['주인공 정면', c.front.known ? `${c.front.n}/${c.front.need}` : '못 봄', c.front.known ? c.front.n >= c.front.need : null],
    ['실제 화면', `${c.screens.n}/${c.screens.need}`, c.screens.n >= c.screens.need], ['어두운 장면', String(c.dark), c.dark === 0],
    ['자막', c.subPct === null ? '없음' : `${c.subPct}%`, c.subPct === null || c.subPct >= 5], ['끝 화면', end || '없음', c.end.logo && c.end.headline && c.end.phone]];
  return (<div className="flex flex-wrap items-center gap-1" data-testid="studio-checks"><span className="text-ink-3">검수 기준</span>
    {rows.map(([l, v, ok]) => <span key={l} className={cx('rounded-full px-2 py-0.5', ok === null ? 'bg-slate-100 text-ink-2' : ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')} data-ok={ok === null ? 'unknown' : String(ok)}>{ok === null ? '·' : ok ? '✓' : '✕'} {l} {v}</span>)}</div>);
}
/** #454 영상 진행: 단계 · 장면 칩(상태·검수) · 사람 검수 필요 · 알림(내레이션 키·배경음) · 완성 영상 */
function VideoProgress({ p }: { p: Progress }) {
  return (
    <div className="mt-2 space-y-1.5 rounded-input border border-brand-100 bg-brand-50/30 p-2 text-xs" data-testid="studio-video" data-stage={p.stage}>
      <div className="font-semibold text-brand-900" data-testid="studio-video-stage">{p.label}{p.cast === 'ref' && <span className="ml-1.5 rounded-full bg-brand-100 px-2 py-0.5 text-[12px] font-normal text-brand-800" data-testid="studio-cast">출연진 고정</span>}</div>
      {p.reuse && <div className="text-ink-2">이미 만든 영상을 새로 만들지 않고 다시 합성합니다(영상 생성 비용 없음)</div>}
      {p.variants.map((v) => <div key={v.n} className="flex flex-wrap items-center gap-1">{p.variants.length > 1 && <span className="text-ink-3">{v.n + 1}편</span>}
        {v.scenes.map((s) => <span key={s.k} title={s.line} className={cx('rounded-full px-2 py-0.5', s.qa && !s.qa.ok ? 'bg-red-50 text-red-800' : SC[s.status] ?? 'bg-red-50 text-red-800')} data-testid="studio-scene" data-status={s.status} data-beat={s.beat ?? ''}>
          장면 {s.k + 1}{s.beat && BEAT[s.beat] ? ` ${BEAT[s.beat]}` : ''} · {s.seconds}초{s.status === 'keyframe' ? ' · 첫 사진' : ''}{s.screen ? ' · 실제 화면' : ''}{s.castOff ? ' · 글 묘사' : ''}{s.regens ? ' · 다시 만듦' : ''}{s.qa ? (s.qa.ok ? ' · 검수 ✓' : ' · 검수 ✕') : ''}</span>)}
        {v.duration ? <span className="text-ink-3">완성 {v.duration.toFixed(1)}초</span> : null}{v.error ? <span className="text-red-700">{v.error}</span> : v.renderError ? <span className="text-amber-800">합성 다시 시도: {v.renderError}</span> : null}</div>)}
      {p.checks && <CheckChips c={p.checks} />}
      {(p.review.length > 0 || !!p.checkFails?.length) && <div className="rounded-input bg-red-50 px-2 py-1 text-red-900" data-testid="studio-review"><b>사람 검수 필요</b> — {[...p.review, ...(p.checkFails ?? [])].join(' · ')}</div>}
      {p.notes.length > 0 && <ul className="list-disc pl-4 text-ink-2" data-testid="studio-video-notes">{p.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {p.variants.some((v) => v.mediaId) && <div className="flex flex-wrap gap-2">{p.variants.filter((v) => v.mediaId).map((v) => <video key={v.n} src={`/api/library/${v.mediaId}/download?inline=1`} controls playsInline preload="metadata" className="max-h-72 rounded-input bg-black" data-testid="studio-video-file" />)}</div>}
    </div>
  );
}

/** 187차 ⑦ 이번 달 만든 영상 다시 합성(관리자): 원장 줄마다 원래 영상·계획(장면 그대로 / 한 편 나누기)·자막 줄·끝 화면 문구 → [다시 합성] · [가능한 n편 모두] */
type ReuseRow = { ledgerId: number; contentId: string; title: string; brand: string | null; at: string; credits: number; status: 'ready' | 'failed' | 'working' | 'done' | 'published' | 'deleted' | 'missing';
  reason: string | null; plan: 'scenes' | 'clip' | null; videos: number; scenes: number | null; seconds: number | null; lines: string[]; fileId: string | null; endCta: string | null; reuseBriefId: string | null };
type ReuseView = { rows: ReuseRow[]; ready: number; narration: boolean; bgm: number };
const RS: Record<ReuseRow['status'], [string, string]> = { ready: ['다시 합성 가능', 'bg-brand-50 text-brand-800'], failed: ['지난번 실패', 'bg-red-50 text-red-800'], working: ['다시 합성 중', 'bg-amber-50 text-amber-800'],
  done: ['다시 합성됨', 'bg-emerald-50 text-emerald-800'], published: ['이미 게시', 'bg-slate-100 text-ink-2'], deleted: ['휴지통', 'bg-slate-100 text-ink-2'], missing: ['영상 없음', 'bg-slate-100 text-ink-2'] };
const planText = (r: ReuseRow) => r.plan === 'scenes' ? `장면 ${r.scenes}개를 그대로 다시 합성${r.videos > 1 ? ` · ${r.videos}편` : ''}${r.seconds ? ` · 약 ${r.seconds}초` : ''}`
  : r.plan === 'clip' ? `한 편을 장면 ${r.scenes ?? 1}개로 나눠 자막 한 줄씩${r.videos > 1 ? ` · ${r.videos}편` : ''}${r.seconds ? ` · 약 ${r.seconds}초` : ' · 길이는 합성 때 맞춤'}` : r.reason ?? '';
function ReuseBox({ onStarted, stamp }: { onStarted: () => void; stamp: unknown }) {
  const { data, reload } = useApi<ReuseView>('/api/marketing/studio/reuse');
  const [busy, setBusy] = useState<string | null>(null);
  const first = useRef(true); // 의뢰 목록을 다시 읽으면(상태 확인 등) 이 목록도 — 처음 그릴 때는 이미 읽었으니 건너뜀
  useEffect(() => { if (first.current) { first.current = false; return; } reload(); }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data?.rows.length) return null;
  async function start(ids: number[], key: string) {
    setBusy(key);
    try {
      const r = await api<{ started: number; skipped: { reason: string }[] }>('/api/marketing/studio/reuse', { body: { ledgerIds: ids } });
      if (r.started) toast.ok(`${r.started}편 다시 합성을 시작했습니다 — 끝나면 새 버전으로 승인함에 올라갑니다`); else toast.error(`시작한 영상이 없습니다${r.skipped[0] ? ` — ${r.skipped[0].reason}` : ''}`);
      reload(); onStarted();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  }
  const can = data.rows.filter((r) => r.status === 'ready' || r.status === 'failed');
  return (
    <details className="rounded-card border border-brand-200 bg-white p-3 text-sm shadow-card" data-testid="studio-reuse" open={can.length > 0}>
      <summary className="cursor-pointer font-semibold text-brand-900">이번 달 만든 영상 다시 합성 <span className="font-normal text-ink-2" data-testid="reuse-count">— {data.rows.length}편 중 {can.length}편 가능</span></summary>
      <p className="mt-1.5 text-xs text-ink-2">이미 만든 영상을 새로 만들지 않고 새 방식(한국어 자막 · 끝 화면 전화{data.narration ? ' · 내레이션' : ''}{data.bgm ? ' · 배경음' : ''})으로 다시 합성합니다. 생성 크레딧은 들지 않습니다. 결과는 새 버전으로 승인함에 올라가고 원래 영상은 이전 버전에 남습니다.</p>
      {!data.narration && <p className="mt-1 text-xs text-amber-800" data-testid="reuse-no-narration">내레이션 키가 없어 자막만 넣습니다(플랫폼 운영 › 영상 내레이션).</p>}
      <ul className="mt-2 divide-y divide-line">{data.rows.map((r) => {
        const [label, cls] = RS[r.status];
        return (
          <li key={r.ledgerId} className="flex flex-wrap items-start gap-x-2 gap-y-1 py-2" data-testid="reuse-row" data-status={r.status} data-plan={r.plan ?? ''}>
            {/* 원래 영상: 작은 고정 칸(휴대폰에서도 글 칸이 좁아지지 않게) — 누르면 새 탭에서 재생 */}
            {r.fileId ? <a href={`/api/library/${r.fileId}/download?inline=1`} target="_blank" rel="noreferrer" className="relative block h-24 w-14 shrink-0 overflow-hidden rounded-input bg-black" aria-label="원래 영상 보기" data-testid="reuse-preview">
                <video src={`/api/library/${r.fileId}/download?inline=1#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
                <Play size={18} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 fill-white text-white drop-shadow" aria-hidden /></a>
              : <span className="flex h-24 w-14 shrink-0 items-center justify-center rounded-input bg-slate-100 text-[12px] text-ink-3">없음</span>}
            <div className="min-w-0 flex-1 basis-[calc(100%-4rem)] space-y-0.5 sm:basis-0">
              <div className="flex flex-wrap items-center gap-1.5"><span className={cx('rounded-full px-2 py-0.5 text-[12px] font-semibold', cls)} data-testid="reuse-status">{label}</span>{r.brand && <span className="text-[12px] text-ink-3">{r.brand}</span>}<b className="min-w-0 break-words">{r.title}</b></div>
              <div className="text-xs text-ink-2" data-testid="reuse-plan">{planText(r)}</div>
              {r.lines.length > 0 && <div className="break-words text-[12px] text-ink-3" data-testid="reuse-lines">자막: {r.lines.join(' / ')}</div>}
              <div className="break-words text-[12px] text-ink-3">{fmtDateTime(r.at)} 생성 · {r.credits}크레딧{r.endCta ? ` · 끝 화면 '${r.endCta}'` : ''}{r.plan && r.reason ? ` · ${r.reason}` : ''}</div>
            </div>
            <div className="ml-16 shrink-0 sm:ml-0">{r.status === 'ready' || r.status === 'failed'
              ? <Button size="sm" onClick={() => start([r.ledgerId], String(r.ledgerId))} disabled={!!busy} data-testid="reuse-start">{busy === String(r.ledgerId) ? '시작 중…' : r.status === 'failed' ? '다시 시도' : '다시 합성'}</Button>
              : r.status === 'done' ? <Link href={`/s/marketing/approvals?c=${r.contentId}`} className="inline-block rounded-input border border-line px-2.5 py-1 text-xs" data-testid="reuse-open">승인함에서 보기</Link> : null}</div>
          </li>
        );
      })}</ul>
      {can.length > 1 && <div className="mt-2 flex justify-end"><Button size="sm" onClick={() => start(can.map((r) => r.ledgerId), 'all')} disabled={!!busy} data-testid="reuse-start-all">{busy === 'all' ? '시작 중…' : `가능한 ${can.length}편 모두 다시 합성`}</Button></div>}
    </details>
  );
}

/** M3 글 줄이기: 처음에 보이는 의뢰 수(진행 중인 의뢰는 수와 상관없이 모두) */
const BRIEFS_FIRST = 6;
const ACTIVE = new Set(['queued', 'prompting', 'ready', 'generating', 'failed']);
/** 제작 의뢰 폼에 미리 채울 값(월 목표 주간 달력·경쟁 광고 대본·주소 ?brand=&message=&kind= 등) */
export type BriefInit = { brandId?: string; kind?: string; purpose?: string; mode?: Mode; message?: string; dueDate?: string; goalWeek?: number };
export function Studio() {
  const sp = useSearchParams();
  const { data, error, reload } = useApi<View>('/api/marketing/studio');
  const [initial] = useState<BriefInit>(() => ({ brandId: sp.get('brand') ?? '', kind: sp.get('kind') ?? 'feed', purpose: sp.get('purpose') ?? 'inquiry', mode: sp.get('mode') === 'ad' ? 'ad' : 'content', message: sp.get('message') ?? '', dueDate: sp.get('due') ?? '', goalWeek: sp.get('week') ? Number(sp.get('week')) : undefined }));
  const [all, setAll] = useState(false);
  // 대표 12/27: 승인함 [프롬프트 보기·고치기] 등에서 ?brief=<id> 로 오면 그 의뢰 카드를 펼쳐 그 자리로 스크롤(전에는 값을 안 읽어 맨 위만 보였음)
  const focusId = sp.get('brief');
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton rows={5} />;
  const shown = all ? data.briefs : data.briefs.filter((b, i) => i < BRIEFS_FIRST || ACTIVE.has(b.status) || b.id === focusId); const hidden = data.briefs.length - shown.length;
  return (
    <div className="space-y-4" data-testid="mkt-studio">
      {/* M3 글 줄이기: 설명은 한 줄 + [어떻게 만들어지나요] 접기 — 의뢰 폼(핵심 동작)이 먼저 */}
      <details className="text-xs text-ink-2" data-testid="studio-intro"><summary className="cursor-pointer">핵심 메시지 한 줄을 적고 [의뢰하기] → 프롬프트 확인 → [생성] <span className="text-ink-3">· 어떻게 만들어지나요</span></summary>
        <p className="mt-1">AI 마케터가 <b>경력 30년 마케터·아트디렉터</b>로 생성 프롬프트(영문)·한글 의도 요약·참고 사진·자막을 씁니다. 확인한 뒤 [생성]을 누르면 {data.provider === 'higgsfield' ? 'Higgsfield 로 만들어 자료실에 저장하고' : '제작 요청 카드(프롬프트·참고 사진 포함)로 넘어가 만든 뒤'} 승인 대기에 올라갑니다. 크레딧은 월 한도 안에서.</p></details>
      <BriefForm view={data} initial={initial} onDone={reload} />
      {data.canGenerate && <ReuseBox onStarted={reload} stamp={data} />}
      {/* M3 글 줄이기: 진행 중 의뢰는 모두, 끝난 의뢰는 최근 것만 — 나머지는 [지난 의뢰 더 보기] */}
      <ul className="space-y-2" data-testid="studio-list">{shown.map((b) => <BriefCard key={b.id} b={b} view={data} onChange={reload} open={b.id === focusId} focus={b.id === focusId} />)}{!data.briefs.length && <li className="text-sm text-ink-3">아직 의뢰가 없습니다</li>}</ul>
      {hidden > 0 && <button type="button" className="w-full rounded-input border border-line bg-white py-2 text-xs text-ink-2" onClick={() => setAll(true)} data-testid="studio-more">지난 의뢰 {hidden}건 더 보기</button>}
    </div>
  );
}

/**
 * 제작 의뢰 입력 폼(제작의뢰실 화면과 그 자리 창이 같이 씀). 대표 12/27: 월 목표 [제작 의뢰]·경쟁 광고 [제작의뢰실로]는 화면을 옮기지 않고 이 폼을 창으로 띄움.
 * onDone(새 의뢰 id) — 제작의뢰실은 목록을 다시 읽고, 창은 방금 만든 의뢰 카드(프롬프트 확인·[생성])를 보여 줌.
 */
function BriefForm({ view: data, initial, onDone }: { view: View; initial?: BriefInit; onDone: (id: string) => void }) {
  const [f, setF] = useState({ brandId: initial?.brandId ?? '', kind: initial?.kind || 'feed', purpose: initial?.purpose || 'inquiry', mode: (initial?.mode === 'ad' ? 'ad' : 'content') as Mode, message: initial?.message ?? '', tone: '', quantity: 1, dueDate: initial?.dueDate ?? '', links: '', contentIds: [] as string[], goalWeek: initial?.goalWeek });
  const [media, setMedia] = useState<{ id: string; title: string }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!f.brandId && data.brands.length === 1) setF((x) => ({ ...x, brandId: data.brands[0].id })); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (f.message.trim().length < 2) return; setBusy(true);
    try {
      const r = await api<{ id: string; prompt: any }>('/api/marketing/studio', { body: { brandId: f.brandId || null, kind: f.kind, purpose: f.purpose, mode: f.mode, message: f.message.trim(), tone: f.tone || null, quantity: f.quantity, dueDate: f.dueDate || null, goalWeek: f.goalWeek,
        refs: { mediaIds: media.map((m) => m.id), contentIds: f.contentIds, links: f.links.split(/\s+/).filter((x) => /^https?:\/\//.test(x)).slice(0, 5) } } });
      toast.ok(r.prompt?.error ? '의뢰했습니다 — 프롬프트는 [다시 쓰기]로' : r.prompt?.source === 'ai' ? '의뢰했습니다 — AI 마케터가 프롬프트를 썼습니다' : '의뢰했습니다 — AI 없이 기본 프롬프트');
      setF({ ...f, message: '', links: '', contentIds: [] }); setMedia([]); onDone(r.id);
    } catch (er: any) { toast.error(er.message); } finally { setBusy(false); }
  }
  const spec = data.kinds[f.kind];
  const model = data.models.find((m) => m.kind === spec?.media);
  return (
      <form onSubmit={submit} className="space-y-3 rounded-card border border-brand-200 bg-brand-50/30 p-4" data-testid="studio-form">
        <div className="grid gap-2 sm:grid-cols-4">
          <Field label="브랜드"><select className={inputCls} value={f.brandId} onChange={(e) => setF({ ...f, brandId: e.target.value, tone: '' })} aria-label="브랜드" data-testid="studio-brand"><option value="">(없음)</option>{data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="채널 · 종류"><select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="종류" data-testid="studio-kind">{Object.entries(data.kinds).map(([k, v]) => <option key={k} value={k}>{v.label} ({v.px})</option>)}</select></Field>
          <Field label="수량"><input className={inputCls} type="number" min={1} max={5} value={f.quantity} onChange={(e) => setF({ ...f, quantity: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })} aria-label="수량" /></Field>
          <Field label="마감(게시 예정일)"><input className={inputCls} type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} aria-label="마감" /></Field>
        </div>
        <Field label="목적"><div className="flex flex-wrap gap-1.5">{Object.entries(data.purposes).map(([k, l]) => <button key={k} type="button" onClick={() => setF({ ...f, purpose: k })} className={cx('rounded-full border px-3 py-1 text-xs', f.purpose === k ? 'border-transparent text-white' : 'border-line bg-white')} style={f.purpose === k ? { background: C } : undefined} aria-pressed={f.purpose === k} data-testid={`studio-purpose-${k}`}>{l}</button>)}</div></Field>
        {/* #499-1 용도: 콘텐츠형(참여)·광고형(전환) — AI 마케터가 쓰는 첫 줄·장면 구성과 훅 채점이 다름 */}
        <Field label="용도"><span className="flex flex-wrap items-center gap-2 text-xs"><ModeToggle value={f.mode} onChange={(m) => setF({ ...f, mode: m })} testId="studio-mode" /><span className="text-ink-3">{MODE_HINT[f.mode]}</span></span></Field>
        <Field label="핵심 메시지 1줄"><input className={inputCls} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} maxLength={300} placeholder="예: 연말 신규 고객 첫 달 30% 할인 — 12월 말까지" required aria-label="핵심 메시지" data-testid="studio-message" /></Field>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="참고 사진(자료실)"><MediaPick value={media} onChange={setMedia} /></Field>
          <Field label="기존 게시물 참고"><select className={inputCls} multiple size={3} value={f.contentIds} onChange={(e) => setF({ ...f, contentIds: [...e.target.selectedOptions].map((o) => o.value).slice(0, 5) })} aria-label="기존 게시물">{data.recent.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</select></Field>
          <Field label="레퍼런스 링크(공백으로 구분)"><input className={inputCls} value={f.links} onChange={(e) => setF({ ...f, links: e.target.value })} placeholder="https://…" aria-label="레퍼런스 링크" /></Field>
          <Field label="톤(비우면 브랜드 키트)"><input className={inputCls} value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })} maxLength={200} placeholder={data.brands.find((b) => b.id === f.brandId)?.tone ?? '친절하고 담백하게'} aria-label="톤" /></Field>
        </div>
        {spec?.media === 'video' && data.provider === 'higgsfield' && data.video && <p className="rounded-input bg-white px-2 py-1.5 text-xs text-ink-2" data-testid="studio-video-ready">영상은 장면 3~5개(각 3~5초)를 따로 만들어 AI 가 검수(외국어 글자·외국인·깨진 화면)한 뒤 서버에서 합성합니다 — 한국어 자막·끝 화면{data.video.tts.ready ? ` · 내레이션 ${data.video.tts.provider}` : ' · 내레이션 키 필요(자막만)'} · 실제 화면 캡처 {data.video.captures}장(자료실 &apos;영상 화면 캡처&apos;) · 배경음 {data.video.bgm}곡(자료실 &apos;영상 배경음&apos;)</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2"><span>{spec ? `${spec.label} ${spec.aspect} · ${spec.px}` : ''}{model ? ` · ${model.name.match(/\((.+)\)/)?.[1] ?? '이미지'} · 예상 ${estLabel(model, f.quantity, data)}` : ''}{/* 12/18 정리 표: AI 모델 이름(SOUL 등)은 화면에서 빼고 종류만 */}</span><Button disabled={busy || f.message.trim().length < 2} data-testid="studio-submit">{busy ? 'AI 마케터가 쓰는 중…' : '의뢰하기'}</Button></div>
      </form>
  );
}

const STUDIO_HREF = '/s/marketing/automation?tab=studio';
/** 그 자리 창 아래 줄: 제작의뢰실 전체 화면(새 탭도 됨) · 닫기 */
function PeekFoot({ onClose }: { onClose: () => void }) {
  return <div className="mt-3 flex flex-wrap items-center justify-end gap-2"><Link href={STUDIO_HREF} className="text-xs text-ink-2 underline" data-testid="brief-peek-studio">제작의뢰실 전체 화면</Link><Button variant="secondary" size="sm" onClick={onClose}>닫기</Button></div>;
}

/**
 * 대표 12/27: 다른 화면으로 넘어가지 않게 — 월 목표 [제작 의뢰]·경쟁 광고 [제작의뢰실로]에서 의뢰 폼을 그 자리 창으로(값 미리 채움).
 * 의뢰하면 같은 창에서 방금 만든 의뢰 카드(프롬프트 확인·수정·[생성])로 바뀜. 서버 권한 검사는 제작의뢰실과 같은 API 그대로.
 */
export function BriefFormModal({ initial, onClose, onChange }: { initial?: BriefInit; onClose: () => void; onChange?: () => void }) {
  const { data, error, reload } = useApi<View>('/api/marketing/studio');
  const [created, setCreated] = useState<{ id: string; stamp: unknown } | null>(null);
  const b = created ? data?.briefs.find((x) => x.id === created.id) : undefined;
  return (
    <Modal open onClose={onClose} title={created ? '제작 의뢰 — 프롬프트 확인' : '제작 의뢰'} wide>
      <div data-testid="brief-form-modal">
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Skeleton rows={5} />
          : !created ? <BriefForm view={data} initial={initial} onDone={(id) => { setCreated({ id, stamp: data }); reload(); onChange?.(); }} />
          : b ? <><p className="mb-2 text-xs text-ink-2" data-testid="brief-form-done">의뢰했습니다. 아래 카드에서 프롬프트와 다음 단계를 확인해 주세요.</p>
            <ul><BriefCard b={b} view={data} onChange={() => { reload(); onChange?.(); }} open /></ul></>
          : data === created.stamp ? <Skeleton rows={3} />
          : <p className="text-sm text-ink-2" data-testid="brief-form-missing">의뢰는 올라갔지만 목록에서 바로 찾지 못했습니다 — 제작의뢰실에서 확인해 주세요.</p>}
        <PeekFoot onClose={onClose} />
      </div>
    </Modal>
  );
}

/**
 * 대표 12/27: 다른 화면으로 넘어가지 않게 — 승인함 제작 의뢰 [프롬프트 보기·고치기]·광고 컨셉 [제작 의뢰]·운영 제안 [제작의뢰실에서 진행]에서
 * 그 의뢰 카드(프롬프트·수정·[생성]·취소)를 그 자리 창으로. 한 건만 불러오는 API 가 없어 제작의뢰실 목록 API(회사 안 최근 60건)에서 찾음.
 */
export function BriefPeek({ ids, onClose, onChange }: { ids: string[]; onClose: () => void; onChange?: () => void }) {
  const { data, error, reload } = useApi<View>('/api/marketing/studio');
  const list = (data?.briefs ?? []).filter((b) => ids.includes(b.id));
  return (
    <Modal open onClose={onClose} title={ids.length > 1 ? `제작 의뢰 ${ids.length}건` : '제작 의뢰'} wide>
      <div data-testid="brief-peek">
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Skeleton rows={4} />
          : list.length ? <ul className="space-y-2">{list.map((b) => <BriefCard key={b.id} b={b} view={data} onChange={() => { reload(); onChange?.(); }} open />)}</ul>
          : <p className="text-sm text-ink-2" data-testid="brief-peek-missing">이 의뢰를 최근 60건 안에서 찾지 못했습니다(취소됐거나 오래된 의뢰) — <Link href={`/s/marketing/automation?tab=studio&brief=${ids[0]}`} className="underline">제작의뢰실에서 찾기</Link></p>}
        {data && list.length > 0 && list.length < ids.length && <p className="mt-2 text-xs text-ink-3">나머지 {ids.length - list.length}건은 최근 목록에 없습니다(취소됐거나 오래된 의뢰).</p>}
        <PeekFoot onClose={onClose} />
      </div>
    </Modal>
  );
}

function BriefCard({ b, view, onChange, open, focus }: { b: Brief; view: View; onChange: () => void; open?: boolean /* 프롬프트 칸 펼침 */; focus?: boolean /* ?brief= 로 온 카드 — 스크롤·테두리 */ }) {
  const [edit, setEdit] = useState(false); const [p, setP] = useState({ promptEn: b.prompt?.promptEn ?? '', negativeEn: b.prompt?.negativeEn ?? '', summaryKo: b.prompt?.summaryKo ?? '', caption: b.prompt?.caption ?? '', model: b.prompt?.model ?? '' });
  const [busy, setBusy] = useState(false);
  const li = useRef<HTMLLIElement>(null);
  useEffect(() => { if (focus) li.current?.scrollIntoView({ block: 'center' }); }, [focus]);
  // #229 생성 참고 사진 1장 + 참고 세기
  const refOf = (x: Brief) => (x.prompt?.genRef?.id ? [{ id: String(x.prompt.genRef.id), title: String(x.prompt.genRef.title ?? '참고 사진') }] : []);
  const [gref, setGref] = useState<{ id: string; title: string }[]>(refOf(b)); const [gw, setGw] = useState<number>(Number(b.prompt?.genRef?.weight) || 35);
  useEffect(() => { setP({ promptEn: b.prompt?.promptEn ?? '', negativeEn: b.prompt?.negativeEn ?? '', summaryKo: b.prompt?.summaryKo ?? '', caption: b.prompt?.caption ?? '', model: b.prompt?.model ?? '' }); setGref(refOf(b)); setGw(Number(b.prompt?.genRef?.weight) || 35); }, [b]);
  async function act(body: Record<string, unknown>, msg: string) {
    setBusy(true);
    try { const r = await api<any>(`/api/marketing/studio/${b.id}`, { method: 'PATCH', body }); toast.ok(r?.prompt?.check && body.action === 'update' ? `${msg} · 프롬프트 검사 ${r.prompt.check.score}점${r.prompt.check.fixed?.length ? '(빠진 칸 보강)' : ''}` : r?.status === 'generating' && r.requestIds ? `제작 요청 카드 ${r.requestIds.length}건으로 넘겼습니다` : r?.status === 'generating' ? 'Higgsfield 에 제출했습니다 — 끝나면 승인 대기로 올라갑니다' : r?.status === 'review' ? '시안을 만들어 승인 대기에 올렸습니다' : r?.status === 'failed' ? `생성 실패: ${(r.errors ?? []).join(' / ')}` : msg); setEdit(false); onChange(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  const [sl, sc] = labelOf(b); const spec = view.kinds[b.kind]; const pr = b.prompt;
  const copy = (t: string) => { navigator.clipboard?.writeText(t).then(() => toast.ok('복사했습니다')).catch(() => toast.error('복사 실패')); };
  return (
    <li ref={li} className={cx('rounded-card border bg-white p-3 text-sm shadow-card', focus ? 'border-brand-400 ring-2 ring-brand-200' : 'border-line')} data-testid="studio-brief" data-status={b.status} data-focus={focus || undefined}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cx('rounded-full px-2 py-0.5 text-[12px] font-semibold', sc)} data-testid="studio-status">{sl}</span>
        {b.brand && <span className="rounded-full bg-brand-600 px-2 py-0.5 text-[12px] font-semibold text-white">{b.brand}</span>}
        <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[12px] text-brand-800">{spec?.label ?? b.kind} · {view.purposes[b.purpose] ?? b.purpose}</span>
        <ModeChip mode={b.mode} />
        {b.result?.provider === 'reuse' && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] text-emerald-800" data-testid="studio-reuse-chip">기존 영상 다시 합성</span>}
        <b className="line-clamp-2 min-w-0 basis-full break-words sm:flex-1 sm:basis-auto" title={b.message}>{b.message}</b>
        <span className="text-[12px] text-ink-3">{b.created_by_name ?? ''} · {fmtDateTime(b.created_at)}{b.quantity > 1 ? ` · ${b.quantity}장` : ''}{b.due_date ? ` · 마감 ${b.due_date}` : ''}{Number(b.est_credits) ? ` · 예상 ${view.pricing === 'usd' && view.models.find((m) => m.id === (b.prompt?.model ?? '')) ? estLabel(view.models.find((m) => m.id === b.prompt?.model)!, b.quantity, view) : `${b.est_credits}크레딧`}` : ''}</span>
      </div>
      {b.error && <p className="mt-1 text-xs text-red-700">{b.error}</p>}
      {b.progress && <VideoProgress p={b.progress} />}
      {pr && !edit && b.result?.provider !== 'reuse' && <details className="mt-2 text-xs" open={ACTIVE.has(b.status) || open} data-testid="studio-prompt-box"><summary className="cursor-pointer text-ink-2">프롬프트·자막{ACTIVE.has(b.status) ? '' : ' 보기'}</summary><div className="mt-1 grid gap-2 md:grid-cols-2" data-testid="studio-prompt">
        <div className="rounded-input bg-slate-50 p-2"><div className="flex items-center justify-between font-semibold text-ink-2">생성 프롬프트(EN){pr.source === 'ai' ? <span className="font-normal text-ink-3">AI 마케터</span> : pr.source === 'user' ? <span className="font-normal text-ink-3">직접 고침</span> : <span className="font-normal text-ink-3">기본</span>}<button type="button" onClick={() => copy(pr.promptEn)} className="inline-flex items-center gap-0.5 text-brand-700" aria-label="프롬프트 복사"><Copy size={12} />복사</button></div>
          <p className="mt-1 whitespace-pre-wrap text-ink" data-testid="studio-prompt-en">{pr.promptEn}</p>{pr.negativeEn && <p className="mt-1 text-ink-3">피할 것: {pr.negativeEn}</p>}{pr.model && <p className="mt-1 text-ink-3">모델 {pr.model} · {pr.aspect}</p>}{designUsed(pr.design) && <p className="mt-1 text-brand-800" data-testid="studio-design-used">{designUsed(pr.design)}</p>}{pr.check && <PromptCheckBox c={pr.check as PCheck} />}
          {pr.genRef?.id && <GenRefLine id={pr.genRef.id} title={pr.genRef.title} weight={pr.genRef.weight} masked={pr.genRef.masked} used={b.result?.ref?.id === pr.genRef.id} />}</div>
        <div className="space-y-1.5"><div className="rounded-input bg-brand-50/50 p-2"><div className="font-semibold text-brand-800">한글 의도 요약</div><p className="mt-0.5 whitespace-pre-wrap">{pr.summaryKo || '—'}</p></div>
          <div className="rounded-input border border-line p-2"><div className="font-semibold text-ink-2">자막·카피</div><p className="mt-0.5 whitespace-pre-wrap">{pr.caption || '—'}</p>
            {pr.quality && <div className="mt-1 flex flex-wrap items-center gap-1.5" data-testid="studio-quality"><ScoreChip label="사람다움" score={pr.quality.human.score} pass={pr.quality.human.pass} />{pr.quality.hook && <ScoreChip label="훅" score={pr.quality.hook.score} pass={pr.quality.hook.pass} />}
              {(pr.quality.human.issues ?? []).length > 0 && <span className="text-ink-3">{pr.quality.human.issues.join(' · ')}</span>}{pr.quality.hook && !pr.quality.hook.pass && pr.quality.hook.fails?.length > 0 && <span className="text-amber-800">{pr.quality.hook.fails.join(' · ')}</span>}</div>}</div>
          {!!pr.refMediaIds?.length && <div className="flex gap-1.5">{pr.refMediaIds.map((m: string) => <img key={m} src={`/api/library/${m}/download?inline=1`} alt="" className="size-14 rounded-input object-cover" loading="lazy" />)}</div>}</div>
        {pr.timing && <div className="md:col-span-2"><TimingTable t={pr.timing} visuals={(pr.scenes ?? []).map((x: { visualEn: string }) => x.visualEn)} secs={(pr.scenes ?? []).map((x: { seconds?: number }) => x.seconds ?? 0)} beats={(pr.scenes ?? []).map((x: { beat?: string }) => (x.beat ? BEAT[x.beat] ?? null : null))} /></div>}
      </div></details>}
      {edit && <div className="mt-2 space-y-2 text-xs" data-testid="studio-edit">
        <Field label="생성 프롬프트(EN)"><textarea className={inputCls} rows={5} value={p.promptEn} onChange={(e) => setP({ ...p, promptEn: e.target.value })} aria-label="프롬프트" data-testid="studio-edit-prompt" /></Field>
        <div className="grid gap-2 sm:grid-cols-2"><Field label="피할 것(EN)"><input className={inputCls} value={p.negativeEn} onChange={(e) => setP({ ...p, negativeEn: e.target.value })} aria-label="피할 것" /></Field>
          <Field label="모델"><select className={inputCls} value={p.model} onChange={(e) => setP({ ...p, model: e.target.value })} aria-label="모델"><option value="">자동</option>{view.models.filter((m) => m.kind === spec?.media).map((m) => <option key={m.id} value={m.id} disabled={gref.length > 0 && !m.ref}>{m.name} · {m.credits}크레딧{gref.length > 0 && !m.ref ? ' · 참고 사진 못 받음' : ''}</option>)}</select></Field></div>
        {spec?.media === 'image' && <div className="grid gap-2 sm:grid-cols-[1fr_8rem]" data-testid="studio-genref-edit">
          <Field label="생성 참고 사진(자료실 사진 1장 — 바닥·천장·조명·기구 생김새만 따르고 구도는 새로)"><MediaPick value={gref} onChange={(v) => { setGref(v); if (v.length && p.model && !view.models.find((m) => m.id === p.model)?.ref) setP((q) => ({ ...q, model: '' })); }} max={1} accept="image" label={gref.length ? '다른 사진으로' : '자료실에서 고르기'} testId="studio-genref-pick" /></Field>
          <Field label="참고 세기(1~100)"><input className={inputCls} type="number" min={1} max={100} value={gw} onChange={(e) => setGw(Math.max(1, Math.min(100, Number(e.target.value) || 35)))} aria-label="참고 세기" data-testid="studio-genref-weight" disabled={!gref.length} /></Field>
        </div>}
        <Field label="한글 의도 요약"><textarea className={inputCls} rows={2} value={p.summaryKo} onChange={(e) => setP({ ...p, summaryKo: e.target.value })} aria-label="요약" /></Field>
        <Field label="자막·카피"><textarea className={inputCls} rows={2} value={p.caption} onChange={(e) => setP({ ...p, caption: e.target.value })} aria-label="자막" /></Field>
        <div className="flex gap-1.5"><Button size="sm" onClick={() => act({ action: 'update', promptEn: p.promptEn, negativeEn: p.negativeEn, summaryKo: p.summaryKo, caption: p.caption, model: p.model || null, ...(spec?.media === 'image' ? { genRef: gref.length ? { id: gref[0].id, weight: gw } : null } : {}) }, '저장했습니다')} disabled={busy || p.promptEn.trim().length < 5} data-testid="studio-edit-save">저장</Button><Button size="sm" variant="secondary" onClick={() => setEdit(false)}>취소</Button></div>
      </div>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {['ready', 'failed'].includes(b.status) && !edit && b.result?.provider !== 'reuse' && <><Button size="sm" variant="secondary" onClick={() => setEdit(true)} data-testid="studio-edit-open">수정</Button><Button size="sm" variant="secondary" onClick={() => act({ action: 'prompt' }, '프롬프트를 다시 썼습니다')} disabled={busy}>AI 다시 쓰기</Button>
          {view.canGenerate && <Button size="sm" onClick={() => act({ action: 'generate' }, '생성했습니다')} disabled={busy} data-testid="studio-generate">{view.provider === 'higgsfield' ? '생성' : '제작 요청 카드로 보내기'}</Button>}</>}
        {b.status === 'queued' && <Button size="sm" variant="secondary" onClick={() => act({ action: 'prompt' }, '프롬프트를 썼습니다')} disabled={busy} data-testid="studio-prompt-retry">프롬프트 쓰기</Button>}
        {b.status === 'generating' && <span className="text-xs text-ink-2" data-testid="studio-generating">{b.progress ? <>{b.progress.label} <button type="button" className="underline" onClick={onChange}>상태 확인</button></> : (b as any).result?.provider === 'higgsfield' ? <>Higgsfield 생성 중 {((b as any).result.jobs ?? []).filter((j: any) => j.status === 'completed').length}/{((b as any).result.jobs ?? []).length} <button type="button" className="underline" onClick={onChange}>상태 확인</button></> : <>제작 요청 카드 {b.open_requests}건 — 로컬 도우미가 만들어 붙이면 승인 대기로 <Link href="/s/marketing/automation#requests" className="underline">카드 보기</Link></>}</span>}
        {b.content_id && ['review', 'published'].includes(b.status) && <Link href={`/s/marketing/approvals?c=${b.content_id}`} className="rounded-input border border-line px-2.5 py-1 text-xs" data-testid="studio-open-content">승인함에서 보기</Link>}
        {!['review', 'published'].includes(b.status) && <Button size="sm" variant="secondary" onClick={() => act({ action: 'cancel' }, '취소했습니다')} disabled={busy}>취소</Button>}
      </div>
    </li>
  );
}

/** #229 생성 참고 사진 한 줄 — 무엇을 보고 만들지/만들었는지 · 얼굴이 나온 사진은 가려서 넘김 */
function GenRefLine({ id, title, weight, masked, used }: { id: string; title?: string; weight?: number; masked?: boolean; used?: boolean }) {
  return (
    <div className="mt-1.5 flex items-center gap-2 rounded-input border border-line bg-white p-1.5" data-testid="studio-genref">
      <img src={`/api/library/${id}/download?inline=1`} alt="" className="size-10 shrink-0 rounded-input object-cover" loading="lazy" />
      <span className="min-w-0 text-ink-2"><b className="text-ink">{used ? '참고로 쓴 사진' : '생성 참고 사진'}</b> <span className="break-all">{title ?? '참고 사진'}</span> · 세기 {weight ?? 35}{masked ? ' · 얼굴 가려 넘김' : ''}</span>
    </div>
  );
}
