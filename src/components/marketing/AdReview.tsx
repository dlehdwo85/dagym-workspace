'use client';
import { useState } from 'react';
import { api, useApi } from '@/components/client';
import { Button, ErrorBox, Skeleton, cx, fmtDateTime, inputCls, toast } from '@/components/ui';

const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const num = (n: number) => Math.round(n).toLocaleString('ko-KR');
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
type Win = { key: string; from: string; to: string; label: string; partial: boolean };
type BCell = { cost: number; clicks: number; leads: number; calls: number; inquiries: number; signups: number; cpa: number | null; plan: number | null; planPct: number | null };
type CCell = { cost: number; clicks: number; conv: number; dailyBudget: number | null; on: boolean | null; read: boolean; bidMin: number | null; bidMax: number | null; groups: number; changes: number; byWorkin: number };
type Camp = { accountId: string; provider: string; campaignId: string; name: string; brandId: string | null; brandName: string; type: string | null; read: boolean; linked: { planId: string; kind: string } | null;
  trackingMode: string | null; status: string | null; statusReason: string | null; cells: CCell[] };
type Sug = { id: string; period: 'week' | 'month'; period_key: string; source: 'ai' | 'rule'; brand_name: string; campaign_id: string; campaign_name: string; plan_id: string | null; target: string; target_ids: string[];
  current_value: number | null; proposed_value: number | null; title: string; reason: string; evidence: string[]; expected: string; confidence: 'high' | 'mid' | 'low'; need_check: boolean; money_up: boolean;
  status: 'open' | 'held' | 'applied' | 'rejected'; decided_at: string | null; decided_by_name: string | null; reject_reason: string | null; change_id: string | null; result: any; created_at: string; applyable: boolean; manual: boolean; recalc?: boolean;
  options: Opt[] | null };
/** #242 ③ 한 카드 여러 고르기(하루 한도 소진) */
type Opt = { key: string; label: string; target: string; targetIds: string[]; current: number | null; proposed: number | null; moneyUp: boolean; bids?: Record<string, number>; detail: string; note?: string; applyable: boolean };
type Change = { id: string; day: string; level: string; campaign_name: string; adgroup_name: string; item_name: string; vals: Record<string, unknown>; prev: Record<string, unknown> | null; changed_by: string; actor_name: string | null; pre?: boolean };
type Data = { period: 'week' | 'month'; periods: Win[]; canDecide: boolean; canEdit: boolean; brands: { brandId: string | null; name: string; plan: number | null; cells: BCell[] }[]; campaigns: Camp[]; changes: Change[]; suggestions: Sug[];
  unlinked: { campaignId: string; name: string; on: boolean | null; cost7: number; brandName: string }[];
  tracking: { coverage: number | null; beacon: boolean; naverIds: boolean; calls: boolean; window: { from: string; to: string }; campaigns: { campaignId: string; name: string; mode: string | null; on: boolean | null }[] };
  tiers?: { label: string; text: string }[]; settingsOn: string | null; settingsFrom: string | null; naverAccounts: number; lastReview: any; usdKrw: number; review: { aiReview: boolean }; aiMonth: { usd: number; krw: number; runs: number }; schedule: string };

/** 데스크톱 12/08 가: 캠페인 종류·매체를 한국어로(네이버 검색광고 campaignTp) */
const TYPE: Record<string, string> = { WEB_SITE: '파워링크', PLACE: '플레이스', SHOPPING: '쇼핑검색', BRAND_SEARCH: '브랜드검색', POWER_CONTENTS: '파워콘텐츠' };
const PROV: Record<string, string> = { naver: '네이버', meta: '메타', google: '구글', kakao: '카카오' };
/** 데스크톱 12/08 나: AI 비용은 원으로(서버가 준 환율) */
const krwOf = (usd: number, rate: number) => { const v = usd * rate; return v <= 0 ? '0원' : v < 1 ? '1원 미만' : `약 ${won(v)}`; };
const TRACK: Record<string, string> = { TRACKING_DISABLED: '꺼짐', AUTO_TRACKING_MODE: '자동 추적', PASS_THROUGH_SITE_MODE: '사이트 추적' };
const LEVEL: Record<string, string> = { campaign: '캠페인', adgroup: '광고 그룹', keyword: '키워드', brand_plan: '사업 월 계획', company_cap: '회사 월 상한' };
const KEY: Record<string, string> = { dailyBudget: '하루 예산', on: '켜짐', bidAmt: '입찰가', status: '상태', statusReason: '상태 이유', trackingMode: '자동 추적', useGroupBidAmt: '그룹 입찰가 씀', qi: '품질지수', plan: '월 계획', cap: '월 상한', campaignTp: '종류' };
const BY: Record<string, string> = { workin: '워크인', media: '네이버 화면 등', settings: '워크인 설정', status: '네이버 상태' };
/** 고른 항목에서 값을 고쳐 적용할 수 있는 것: 하루 예산·월 계획·그룹 하나의 입찰가 */
const valueEditable = (o: Opt) => o.target === 'budget' || o.target === 'brand_plan' || (o.target === 'group_bid' && o.targetIds.length === 1);
const CONF: Record<string, string> = { high: '확신 높음', mid: '확신 보통', low: '확신 낮음' };
const show = (k: string, v: unknown) => v === null || v === undefined ? '읽지 못함' : typeof v === 'boolean' ? (v ? '예' : '아니오')
  : ['dailyBudget', 'bidAmt', 'plan', 'cap'].includes(k) ? (k === 'dailyBudget' && Number(v) === 0 ? '제한 없음' : won(Number(v))) : k === 'trackingMode' ? TRACK[String(v)] ?? String(v) : k === 'campaignTp' ? TYPE[String(v)] ?? String(v) : String(v);
const diff = (prev: Record<string, unknown> | null, vals: Record<string, unknown>) => Object.keys({ ...(prev ?? {}), ...vals }).filter((k) => (prev?.[k] ?? null) !== (vals[k] ?? null))
  .map((k) => `${KEY[k] ?? k} ${show(k, prev?.[k])} → ${show(k, vals[k])}`).join(' · ');
const valueOf = (s: { target: string }, v: number | null) => v == null ? '' : s.target === 'group_bid' ? `입찰가 ${won(v)}` : s.target === 'budget' ? (v === 0 ? '하루 예산 제한 없음' : `하루 예산 ${won(v)}`) : s.target === 'brand_plan' ? `월 계획 ${won(v)}` : won(v);

/**
 * #239(대표 12/07): 광고 반복 검수 — 사업·캠페인별 주·월 추적 표(설정값 포함) · 수정 제안 [적용]/[보류]/[거절(사유)] · 추적 상태 · 연결 안 된 캠페인.
 * 적용은 광고 집행 길(변경 기록·되돌리기·월 상한 검사)로만, 돈이 늘어나는 제안은 관리자만. AI·서버가 광고를 스스로 바꾸지 않음.
 */
export function AdReview() {
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const { data, error, reload } = useApi<Data>(`/api/marketing/ad-ops/review?period=${period}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [reject, setReject] = useState<{ id: string; reason: string } | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [pick, setPick] = useState<Record<string, number>>({}); // #242 ③ 카드마다 고른 항목
  const [done, setDone] = useState(false);
  const [info, setInfo] = useState(false); // #277 데스크톱: 설명은 한 줄, 언제 도는지는 눌러서
  const [more, setMore] = useState(false); // #277 표·바뀐 기록은 [보기]로 접어 둠(글이 너무 길었음)
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton rows={4} />;
  async function go(key: string, fn: () => Promise<unknown>, ok: string) { setBusy(key); try { await fn(); toast.ok(ok); reload(); } catch (e: any) { toast.error(e.message); reload(); /* #242 (가) 값이 바뀌어 멈춘 제안은 '지난 제안'으로 내려감 */ } finally { setBusy(null); } }
  const run = (p: 'week' | 'month') => confirm(`${p === 'week' ? '지난 7일' : '지난달'} 숫자로 지금 검수합니다${data.review.aiReview ? '(AI 를 한 번 씁니다 — 비용은 AI 사용 내역에 남음)' : '(AI 검수 꺼짐 — 규칙 제안만)'}. 광고는 바꾸지 않습니다. 할까요?`)
    && go(`run-${p}`, () => api('/api/marketing/ad-ops/review', { body: { period: p } }), '검수했습니다 — 아래 제안을 확인하세요');
  const decide = (s: Sug, action: 'apply' | 'hold' | 'reject', reason?: string) => {
    const raw = edit[s.id]; const o = s.options ? s.options[pick[s.id] ?? 0] : null;
    const value = raw != null && raw !== '' && (!o || valueEditable(o)) ? Number(raw.replace(/\D/g, '')) : undefined;
    const msg = o ? `${s.campaign_name || s.brand_name} — ${o.label}\n${value != null ? `${valueOf(o, o.current)} → ${valueOf(o, value)}` : o.detail}`
      : `${s.title}\n${s.current_value != null ? `${valueOf(s, s.current_value)} → ` : ''}${valueOf(s, value ?? s.proposed_value)}`;
    const up = o ? o.moneyUp || (value != null && o.current != null && value > o.current) : s.money_up;
    if (action === 'apply' && !s.manual && !confirm(`${msg}\n\n${o?.target === 'brand_plan' ? '광고 점검 기준의 사업 월 계획을 바꿉니다' : `광고 집행 길로 바꿉니다(변경 기록·되돌리기 가능${up ? ' · 돈이 늘어나는 바꿈이라 월 상한을 검사' : ''})`}. 적용할까요?`)) return;
    go(`${action}-${s.id}`, () => api(`/api/marketing/ad-ops/review/${s.id}`, { body: { action, ...(reason ? { reason } : {}), ...(action === 'apply' && value != null && Number.isFinite(value) ? { value } : {}),
      ...(action === 'apply' && o ? { option: pick[s.id] ?? 0 } : {}) } }),
      action === 'apply' ? (s.manual ? '확인함으로 표시했습니다' : '적용했습니다 — 광고 집행 변경 기록에 남았습니다') : action === 'hold' ? '보류했습니다' : '거절했습니다(다음 검수에 참고)').then(() => setReject(null));
  };
  const open = data.suggestions.filter((s) => s.status === 'open' || s.status === 'held');
  const closed = data.suggestions.filter((s) => s.status === 'applied' || s.status === 'rejected');
  const L = data.lastReview; const T = data.tracking; const W = data.periods;
  return (
    <section id="ad-review" className="scroll-mt-20 rounded-card border border-line bg-white p-3 shadow-card" data-testid="ad-review">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold">광고 반복 검수 · 주·월 추적과 수정 제안</h2>
        <div className="flex rounded-input border border-line text-xs" role="tablist" aria-label="기간 단위">
          {(['week', 'month'] as const).map((p) => <button key={p} role="tab" aria-selected={period === p} className={cx('px-2.5 py-1', period === p ? 'bg-slate-900 text-white' : 'text-ink-2 hover:bg-slate-50')} onClick={() => setPeriod(p)} data-testid={`review-period-${p}`}>{p === 'week' ? '주별' : '월별'}</button>)}
        </div>
        {data.canEdit && <div className="ml-auto flex flex-wrap gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => run('week')} disabled={!!busy} data-testid="review-run-week">지금 주간 검수</Button>
          <Button size="sm" variant="secondary" onClick={() => run('month')} disabled={!!busy} data-testid="review-run-month">지금 월간 검수</Button>
        </div>}
      </div>
      <p className="mt-1 text-xs text-ink-2">광고는 바꾸지 않고 제안만 합니다 — [적용]은 사람이 누릅니다. <button type="button" className="text-ink-3 underline" onClick={() => setInfo(!info)} aria-expanded={info} data-testid="review-info">{info ? '접기' : '언제 도나'}</button>
        {info && <span className="block text-ink-3">{data.schedule} · 돈이 늘어나는 바꿈은 대표·관리자만 적용합니다.</span>}</p>
      <p className="mt-1 text-[11px] text-ink-3" data-testid="review-last">
        {L ? <>마지막 검수 {fmtDateTime(L.at)} · {L.period === 'week' ? '주간' : '월간'}({L.from}~{L.to}) · 제안 {L.count}개(AI {L.ai} · 규칙 {L.rule}{L.dropped ? ` · 확인에서 뺀 AI 제안 ${L.dropped}` : ''})
          · AI 비용 {krwOf(Number(L.costUsd ?? 0), data.usdKrw)}{L.aiError ? ` · AI 안 씀: ${L.aiError}` : ''}</> : '아직 검수한 적이 없습니다.'}
        {' '}· 이번 달 AI 검수 {data.aiMonth.runs}번 {krwOf(data.aiMonth.usd, data.usdKrw)}{!data.review.aiReview && ' · AI 검수 꺼짐(광고 점검 기준에서 켬)'}
      </p>
      {/* 데스크톱 12/08 ②: 같은 순위 사업끼리 이번 달 지출 차이(대표: 순위 안에서는 비슷하게) */}
      {!!data.tiers?.length && <div className="mt-2 rounded-input border border-line p-2 text-xs" data-testid="review-tiers"><p className="font-semibold text-ink">같은 순위 사업끼리 이번 달 지출</p>
        <ul className="mt-0.5 space-y-0.5 text-ink-2">{data.tiers.map((x) => <li key={x.label}>{x.text}</li>)}</ul></div>}
      {L?.summary && <div className="mt-2 rounded-input bg-slate-50 p-2 text-xs" data-testid="review-summary"><p>{L.summary}</p>
        {(L.good?.length || L.bad?.length) ? <ul className="mt-1 space-y-0.5">{(L.good ?? []).map((x: string, i: number) => <li key={`g${i}`} className="text-emerald-800">좋은 점: {x}</li>)}{(L.bad ?? []).map((x: string, i: number) => <li key={`b${i}`} className="text-amber-800">볼 점: {x}</li>)}</ul> : null}</div>}

      {data.unlinked.length > 0 && <div className="mt-2 rounded-input border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900" data-testid="review-unlinked">
        <b>워크인에 연결 안 됨 {data.unlinked.length}개</b> — 켜져 있거나 최근 7일 비용이 있는 네이버 캠페인입니다. 설정값·비용은 추적하지만 [적용]은 가져온 뒤에 됩니다(아래 &lsquo;네이버 캠페인 가져오기&rsquo;).
        <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">{data.unlinked.map((c) => <li key={c.campaignId}>{c.name || c.campaignId}{c.brandName ? ` (${c.brandName})` : ''} · 7일 {won(c.cost7)}{c.on === false ? ' · 꺼짐' : ''}</li>)}</ul></div>}

      <div className="mt-2 text-xs" data-testid="review-tracking">
        <span className="font-medium">문의 추적</span> 광고 키워드를 아는 문의·신청 <b className={cx((T.coverage ?? 0) < 50 && 'text-amber-800')}>{T.coverage == null ? '기록 없음' : `${T.coverage}%`}</b>
        {(() => { const miss = [!T.beacon && '사이트 단추', !T.naverIds && '네이버 추적 주소', !T.calls && '키워드 적힌 전화'].filter(Boolean);
          return <span className="text-ink-3" title={`${T.window.from}~${T.window.to}`}>{miss.length ? ` · 이 기간 기록 없음: ${miss.join('·')}` : ''}</span>; })()}
        {T.campaigns.length > 0 && (() => { const off = T.campaigns.filter((c) => c.mode === 'TRACKING_DISABLED'); const unread = T.campaigns.filter((c) => !c.mode).length;
          return <div className="mt-0.5 text-ink-2" data-testid="review-track-camps">캠페인 자동 추적: 켬 {T.campaigns.length - off.length - unread}개
            {off.length > 0 && <span className="text-amber-800"> · 꺼짐 {off.length}개({off.slice(0, 3).map((c) => c.name || c.campaignId).join(' · ')}{off.length > 3 ? ` 외 ${off.length - 3}` : ''})</span>}
            {unread > 0 && ` · 읽지 못함 ${unread}개`}</div>; })()}
        {!data.settingsOn && !data.settingsFrom && data.naverAccounts > 0 && <div className="mt-0.5 text-ink-3">설정값 기록은 다음 광고 성과 읽기(하루 한 번 새벽)부터 쌓입니다 — 그 전 기간 칸은 비워 둡니다.</div>}
      </div>

      <div className="mt-3">
        <h3 className="text-xs font-semibold">수정 제안 {open.length}개</h3>
        {open.length ? <ul className="mt-1 space-y-2" data-testid="review-suggestions">
          {open.map((s) => <li key={s.id} className="rounded-input border border-line p-2 text-xs" data-testid="review-sug">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cx('rounded px-1.5 py-0.5 text-[11px] font-medium', s.source === 'ai' ? 'bg-indigo-50 text-indigo-800' : 'bg-slate-100 text-ink-2')}>{s.source === 'ai' ? 'AI' : '규칙'}</span>
              <span className="text-[11px] text-ink-3">{CONF[s.confidence]}</span>
              {s.recalc && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900" data-testid="review-recalc">계획 바뀜 — 다시 계산 필요</span>}
              {s.need_check && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">{s.evidence?.[0]?.includes('이 제안은 반대 방향') ? '확인 필요(사람이 정한 값과 반대)' : '확인 필요(추적 덜 됨)'}</span>}
              {s.money_up && !s.options && <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-800">돈 늘어남 · 관리자</span>}
              {s.status === 'held' && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-ink-2">보류 중</span>}
              <span className="font-medium">{s.title}</span>
            </div>
            {s.reason && <p className="mt-1 text-ink-2">{s.reason}</p>}
            {s.evidence?.length > 0 && <ul className="mt-0.5 list-disc pl-4 text-ink-3">{s.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>}
            {s.expected && <p className="mt-0.5 text-ink-3">기대: {s.expected}</p>}
            {s.options ? <fieldset className="mt-1.5 rounded-input border border-line p-1.5" data-testid="review-options"><legend className="px-1 text-[11px] text-ink-2">하나를 골라 [적용] · 그대로 두려면 [보류]</legend>
              {s.options.map((o, i) => <label key={o.key + i} className="flex cursor-pointer items-start gap-1.5 rounded px-1 py-1 hover:bg-slate-50" data-testid="review-option">
                <input type="radio" className="mt-0.5" name={`opt-${s.id}`} checked={(pick[s.id] ?? 0) === i} onChange={() => { setPick({ ...pick, [s.id]: i }); setEdit({ ...edit, [s.id]: '' }); }} disabled={!data.canDecide} />
                <span className="min-w-0"><span className="font-medium">{o.label}</span>
                  {o.moneyUp && <span className="ml-1 rounded bg-red-50 px-1 py-0.5 text-[11px] font-medium text-red-800">돈 늘어남 · 관리자</span>}
                  <span className="block break-words text-ink-2">{o.detail}</span>
                  {o.note && <span className="block text-ink-3">{o.note}</span>}
                  {!o.applyable && !s.recalc && <span className="block text-[11px] text-ink-3">{s.plan_id ? '이 캠페인에서는 워크인으로 바꿀 수 없음 — 네이버 광고 화면에서' : '워크인에 연결 안 됨 — 먼저 가져오기'}</span>}</span>
              </label>)}
            </fieldset>
            : s.proposed_value != null && !s.manual && <p className="mt-0.5">{s.current_value != null ? `${valueOf(s, s.current_value)} → ` : ''}<b>{valueOf(s, s.proposed_value)}</b></p>}
            {data.canDecide && <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {(() => { const o = s.options?.[pick[s.id] ?? 0]; const ok = o ? o.applyable && valueEditable(o) : ['budget', 'group_bid', 'brand_plan'].includes(s.target) && s.applyable; const ph = o ? o.proposed : s.proposed_value;
                return ok && <input className={cx(inputCls, 'h-7 !w-28 text-xs')} inputMode="numeric" placeholder={ph != null ? num(ph) : '금액'} value={edit[s.id] ?? ''} onChange={(e) => setEdit({ ...edit, [s.id]: e.target.value })} aria-label="적용할 값(원)" />; })()}
              {(s.options ? s.options[pick[s.id] ?? 0]?.applyable : s.applyable) ? <Button size="sm" onClick={() => decide(s, 'apply')} disabled={!!busy} data-testid="review-apply">{s.manual ? '확인함' : '적용'}</Button>
                : s.recalc ? <span className="text-[11px] text-amber-900">월 계획이 바뀌어 적용할 수 없음 — [지금 검수]로 다시 계산</span>
                : s.options ? <span className="text-[11px] text-ink-3">고른 항목은 여기서 바꿀 수 없음</span> : <span className="text-[11px] text-ink-3">{s.plan_id ? '이 캠페인에서는 워크인으로 바꿀 수 없음 — 네이버 광고 화면에서' : s.campaign_id ? '워크인에 연결 안 됨 — 먼저 가져오기' : ''}</span>}
              {s.status !== 'held' && <Button size="sm" variant="secondary" onClick={() => decide(s, 'hold')} disabled={!!busy} data-testid="review-hold">보류</Button>}
              {reject?.id === s.id ? <span className="flex items-center gap-1"><input className={cx(inputCls, 'h-7 !w-48 max-w-full text-xs')} value={reject.reason} onChange={(e) => setReject({ id: s.id, reason: e.target.value })} placeholder="거절 사유(다음 검수에 참고)" aria-label="거절 사유" autoFocus />
                <Button size="sm" variant="danger" onClick={() => decide(s, 'reject', reject.reason.trim())} disabled={!!busy || reject.reason.trim().length < 2} data-testid="review-reject-ok">거절</Button><Button size="sm" variant="ghost" onClick={() => setReject(null)}>취소</Button></span>
                : <Button size="sm" variant="ghost" onClick={() => setReject({ id: s.id, reason: '' })} disabled={!!busy} data-testid="review-reject">거절</Button>}
            </div>}
          </li>)}
        </ul> : <p className="mt-1 text-xs text-ink-3">열린 제안이 없습니다{data.canEdit ? ' — [지금 주간 검수]로 만들 수 있습니다' : ''}.</p>}
        {closed.length > 0 && <div className="mt-2"><button className="text-[11px] text-ink-2 underline" onClick={() => setDone(!done)}>처리한 제안 {closed.length}개 {done ? '접기' : '보기'}</button>
          {done && <ul className="mt-1 space-y-1" data-testid="review-closed">{closed.map((s) => <li key={s.id} className="text-[11px]">
            <span className={cx('mr-1 rounded px-1 py-0.5', s.status === 'applied' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-ink-2')}>{s.status === 'applied' ? (s.manual ? '확인함' : '적용') : '거절'}</span>
            {s.title}{s.decided_by_name ? ` · ${s.decided_by_name}` : ''}{s.decided_at ? ` · ${fmtDateTime(s.decided_at)}` : ''}{s.reject_reason ? ` · 사유: ${s.reject_reason}` : ''}
            {s.status === 'applied' && !s.manual && <span className="text-ink-3"> · {s.result?.summary ? `14일 결과: ${s.result.summary}` : '14일 뒤 결과를 붙입니다'}</span>}</li>)}</ul>}</div>}
      </div>

      <div className="mt-3"><button type="button" className="text-xs font-medium text-ink-2 underline" onClick={() => setMore(!more)} aria-expanded={more} data-testid="review-more">
        {more ? '표·바뀐 기록 접기' : `사업·캠페인 ${period === 'week' ? '주별' : '월별'} 표와 설정값 바뀐 기록 보기${data.changes.length ? ` (바뀜 ${data.changes.length}건)` : ''}`}</button></div>
      {more && <>
      {data.brands.length > 0 && <div className="mt-3 overflow-x-auto"><h3 className="text-xs font-semibold">사업별 {period === 'week' ? '주별' : '월별'} 추적</h3>
        <table className="mt-1 w-full min-w-[640px] text-[11px]" data-testid="review-brands">
          <thead><tr className="text-left text-ink-3"><th className="min-w-[7rem] py-1 pr-2 font-medium">사업</th>{W.map((w) => <th key={w.key} className="whitespace-nowrap py-1 pr-2 text-right font-medium">{w.label}{w.partial ? '(진행 중)' : ''}</th>)}</tr></thead>
          <tbody>{data.brands.map((b) => <tr key={b.brandId ?? 'none'} className="border-t border-line align-top">
            <td className="py-1 pr-2"><div className="font-medium">{b.name}</div>{b.plan ? <div className="text-ink-3">월 계획 {won(b.plan)}</div> : null}</td>
            {b.cells.map((c, i) => <td key={i} className="whitespace-nowrap py-1 pr-2 text-right" title={`전화 ${c.calls} · 문의 ${c.inquiries}${c.signups ? ` · 체험 신청 ${c.signups}` : ''}`}>
              <div>{won(c.cost)}</div><div className="text-ink-3">클릭 {num(c.clicks)} · 문의 {c.leads}</div><div className="text-ink-3">{c.cpa ? `전환당 ${won(c.cpa)}` : '-'}{c.plan ? ` · 계획 ${c.planPct}%` : ''}</div></td>)}
          </tr>)}</tbody></table></div>}

      {data.campaigns.length > 0 && <div className="mt-3 overflow-x-auto"><h3 className="text-xs font-semibold">캠페인별 {period === 'week' ? '주별' : '월별'} 비용과 그 기간 끝 설정값</h3>
        {data.settingsFrom && data.campaigns.some((c) => c.read && c.cells.some((x) => !x.read)) && <p className="mt-0.5 text-[11px] text-ink-3" data-testid="review-settings-from">설정값은 {md(data.settingsFrom)}부터 기록 — 그 전 기간은 비워 둡니다.</p>}
        <table className="mt-1 w-full min-w-[720px] text-[11px]" data-testid="review-campaigns">
          <thead><tr className="text-left text-ink-3"><th className="min-w-[9rem] py-1 pr-2 font-medium">캠페인</th>{W.map((w) => <th key={w.key} className="whitespace-nowrap py-1 pr-2 text-right font-medium">{w.label}</th>)}</tr></thead>
          <tbody>{data.campaigns.map((c) => <tr key={`${c.accountId}:${c.campaignId}`} className="border-t border-line align-top">
            <td className="py-1 pr-2"><div className="font-medium">{c.name || c.campaignId}</div>
              <div className="text-ink-3">{c.brandName || '사업 미지정'} · {PROV[c.provider] ?? c.provider}{c.type ? ` · ${TYPE[c.type] ?? c.type}` : ''}</div>
              <div className={cx(c.linked ? 'text-ink-3' : 'text-amber-800')}>{c.linked ? (c.linked.kind === 'imported' ? '가져온 캠페인' : '워크인 세팅안') : c.provider === 'naver' ? '연결 안 됨' : '설정값 읽지 않음(성과만)'}{c.statusReason === 'CAMPAIGN_LIMITED_BY_BUDGET' ? ' · 예산 소진' : ''}</div></td>
            {c.cells.map((x, i) => <td key={i} className="whitespace-nowrap py-1 pr-2 text-right">
              <div>{won(x.cost)} · 클릭 {num(x.clicks)}</div>
              {x.read ? <><div className="text-ink-3">{x.on === false ? '꺼짐 · ' : ''}하루 {x.dailyBudget == null ? '읽지 못함' : x.dailyBudget ? won(x.dailyBudget) : '제한 없음'}</div>
                <div className="text-ink-3">{x.groups ? `입찰가 ${x.bidMin === x.bidMax ? won(x.bidMin!) : `${won(x.bidMin!)}~${won(x.bidMax!)}`}` : '입찰가 읽지 못함'}</div></>
                : null}
              {x.changes > 0 && <div className="text-indigo-800">바뀜 {x.changes}{x.byWorkin ? `(워크인 ${x.byWorkin})` : ''}</div>}</td>)}
          </tr>)}</tbody></table></div>}

      <div className="mt-3"><h3 className="text-xs font-semibold">설정값 바뀐 기록</h3>
        {data.changes.length ? <ul className="mt-1 space-y-0.5 text-[11px]" data-testid="review-changes">{data.changes.slice(0, 30).map((x) => <li key={x.id}>
          <span className="text-ink-3">{x.day.slice(5).replace('-', '/')}</span> {LEVEL[x.level] ?? x.level} <b>{x.level === 'keyword' ? x.item_name : x.level === 'adgroup' ? `${x.campaign_name} › ${x.adgroup_name}` : x.level === 'brand_plan' ? x.item_name : x.level === 'company_cap' ? '' : x.campaign_name}</b> {diff(x.prev, x.vals)}
          <span className="text-ink-3"> · {BY[x.changed_by] ?? x.changed_by}{x.actor_name ? `(${x.actor_name})` : ''}{x.pre ? ' (설정값 기록 전)' : ''}</span></li>)}</ul>
          : <p className="mt-1 text-[11px] text-ink-3">이 기간 바뀐 설정값이 없습니다(처음 본 값은 기록만 하고 여기에 보이지 않습니다).</p>}
      </div>
      </>}
    </section>
  );
}
