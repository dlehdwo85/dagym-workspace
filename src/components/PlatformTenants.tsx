'use client';
import { dtf } from '@/lib/dtf';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Copy, Download, Eye, KeyRound, Lock, LockOpen, LogIn, Plus, Search, ShieldOff, Trash2 } from 'lucide-react';
import { INDUSTRIES } from '@/lib/industries';
import { PARTNER } from '@/lib/partner';
import { api, useApi } from './client';
import { PaymentDetail } from './Billing';
import { fmtBytes } from './usage';
import { Button, Field, Modal, askConfirm, cx, fmtDateTime, inputCls, toast } from './ui';
const SIZE_LABEL: Record<string, string> = { '1': '혼자', '2-10': '2~10명', '11-30': '11~30명', '31-100': '31~100명', '100+': '100명 넘게' };
const SPACE_LABEL: Record<string, string> = { sales: '영업', marketing: '마케팅' };

const cell = 'px-2 py-1.5';
const STATUS: Record<string, string> = { active: '사용 중', blocked: '정지', deleted: '삭제' };
const SUB: Record<string, string> = { trial: '체험', expired: '체험 끝(읽기 전용)', active: '사용', suspended: '중지' };
// #656 고객사 단계(체험/유료/보류/해지)·구분(설계 파트너 체험단/일반)·연락 종류
const STAGE: Record<string, string> = { trial: '체험', paid: '유료', hold: '보류', churned: '해지' };
const STAGE_CLS: Record<string, string> = { trial: 'bg-sky-50 text-sky-800', paid: 'bg-emerald-50 text-emerald-800', hold: 'bg-amber-50 text-amber-800', churned: 'bg-slate-200 text-ink-2' };
const SEGMENT_LABEL: Record<string, string> = { partner: '설계 파트너', customer: '일반' };
const KIND_LABEL: Record<string, string> = { call: '전화', mail: '메일', meeting: '미팅', kakao: '카카오톡', memo: '메모' };
const todayKst = () => dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const kstDate = (v: string | Date) => dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(v));

/** V28-3 슈퍼 계정: 회사 목록(검색·필터) → 상세(요금제·정지·체험·읽기 전용·삭제 예약·한도·사용자·지원 모드) */
export function PlatformTenants() {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [segment, setSegment] = useState(''); // #656 구분(설계 파트너/일반)
  const [stage, setStage] = useState(''); // #656 단계(체험/유료/보류/해지)
  const [sort, setSort] = useState<'' | 'paid' | 'next' | 'overdue' | 'risk'>(''); // #1163 ① 정렬(화면에서 — 목록은 최대 300곳)
  const [picked, setPicked] = useState<Set<string>>(new Set()); // #1163 ④ 메일·공지 받을 회사(체크)
  const [bcast, setBcast] = useState(false);
  const qs = `q=${encodeURIComponent(query)}&status=${status}&segment=${segment}&stage=${stage}`;
  const list = useApi<{ tenants: any[]; summary?: { month: string; aiCostKrw: number; customerAiCostKrw: number; revenueKrw: number; marginKrw: number; marginPct: number | null; customers: number; paying: number; contactDue?: number; monthPaidKrw?: number; risky?: number; overdue?: number } }>(`/api/platform/tenants?${qs}`, [qs]);
  const rows = useMemo(() => {
    const all = list.data?.tenants ?? []; if (!sort) return all;
    const key = (t: any): number => sort === 'paid' ? -Number(t.month_paid ?? 0) : sort === 'next' ? (t.next_billing_on ? new Date(t.next_billing_on).getTime() : Infinity)
      : sort === 'overdue' ? -(t.overdue_days ?? -1) : -(t.risks?.length ?? 0);
    return [...all].sort((a, b) => key(a) - key(b) || String(b.created_at).localeCompare(String(a.created_at)));
  }, [list.data, sort]);
  const sm = list.data?.summary;
  const [open, setOpen] = useState<string | null>(null);
  const sp = useSearchParams(); // 208차 #667: 알림 링크(?tenant=)로 오면 그 회사 관리 창을 바로 연다
  useEffect(() => { const id = sp.get('tenant'); if (id) setOpen(id); }, [sp]);
  const [adding, setAdding] = useState(false); // 대표 10/20 ① [고객사 추가]
  const today = todayKst();
  return (
    <section className="rounded-card border border-line bg-white shadow-card" data-testid="platform-company-list">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <h2 className="text-sm font-semibold">고객사 관리 {list.data && <span className="text-xs font-normal text-ink-3">{list.data.tenants.length}곳</span>}</h2>
        <Button size="sm" onClick={() => setAdding(true)} data-testid="platform-add-company" title="실제 고객사는 공개 가입으로만 받습니다(#1139)"><Plus />검수용 시험 회사 만들기</Button>
        <Button size="sm" variant="secondary" onClick={() => setBcast(true)} data-testid="platform-broadcast">메일·공지 보내기{picked.size ? ` (${picked.size}곳)` : ''}</Button>
        <a className="inline-flex h-8 items-center gap-1 rounded-input border border-line bg-white px-2.5 text-xs font-medium text-ink-2 hover:bg-slate-50" href={`/api/platform/tenants/export?${qs}`} data-testid="platform-export-companies" title="지금 보이는 목록을 엑셀로 내려받습니다 (?format=csv 로 CSV)"><Download className="size-3.5" />내보내기</a>
        <form className="ml-auto flex gap-1.5" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <input className={cx(inputCls, 'h-8 w-48 py-1 text-xs')} value={q} onChange={(e) => setQ(e.target.value)} placeholder="회사·대표 이메일·id" aria-label="회사 찾기" />
          <Button size="sm" type="submit" variant="secondary"><Search />찾기</Button>
        </form>
        <select className={cx(inputCls, 'h-8 w-auto py-1 text-xs')} value={segment} onChange={(e) => setSegment(e.target.value)} aria-label="구분" data-testid="platform-filter-segment">
          <option value="">구분: 전체</option><option value="partner">설계 파트너 체험단</option><option value="customer">일반 고객</option>
        </select>
        <select className={cx(inputCls, 'h-8 w-auto py-1 text-xs')} value={stage} onChange={(e) => setStage(e.target.value)} aria-label="단계" data-testid="platform-filter-stage">
          <option value="">단계: 전체</option>{Object.entries(STAGE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className={cx(inputCls, 'h-8 w-auto py-1 text-xs')} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="상태">
          <option value="">전체</option><option value="active">사용 중</option><option value="blocked">정지</option><option value="trial">체험·체험 끝</option><option value="deleting">삭제 예약</option>
        </select>
      </div>
      {sm && (
        <p className="border-b border-line bg-slate-50 px-3 py-1.5 text-xs text-ink-2" data-testid="platform-ai-margin">
          {sm.month} AI 원가(고객사) <b>{sm.customerAiCostKrw.toLocaleString('ko-KR')}원</b>{sm.aiCostKrw !== sm.customerAiCostKrw && <span className="text-ink-3"> (우리 회사·시험 포함 {sm.aiCostKrw.toLocaleString('ko-KR')}원)</span>}
          {' '}vs 요금 합계(월 환산·VAT 제외) <b>{sm.revenueKrw.toLocaleString('ko-KR')}원</b> → 마진 <b className={sm.marginKrw < 0 ? 'text-red-600' : 'text-emerald-700'}>{sm.marginKrw.toLocaleString('ko-KR')}원{sm.marginPct !== null ? ` (${sm.marginPct}%)` : ''}</b>
          <span className="text-ink-3"> · 고객사 {sm.customers}곳 중 결제 {sm.paying}곳</span>
          {sm.monthPaidKrw !== undefined && <span className="text-ink-2" data-testid="platform-month-paid"> · 이번 달 결제 합계 <b>{sm.monthPaidKrw.toLocaleString('ko-KR')}원</b>(부가세 포함, 환불 뺌)</span>}
          {!!sm.overdue && <span className="ml-1 rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-700">미납 {sm.overdue}곳</span>}
          {!!sm.risky && <button type="button" className="ml-1 rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-700 underline-offset-2 hover:underline" onClick={() => setSort('risk')} data-testid="platform-risky">해지 위험 {sm.risky}곳</button>}
          {!!sm.contactDue && <span className="ml-1 rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-700" data-testid="platform-contact-due">오늘까지 연락할 곳 {sm.contactDue}곳</span>}
        </p>
      )}
      <div className="max-h-[28rem] overflow-auto">
        <table className="w-full min-w-[1320px] text-sm">
          <thead><tr className="text-left text-xs text-ink-3"><th className={cell}><input type="checkbox" aria-label="보이는 회사 모두 고르기" data-testid="platform-pick-all"
            checked={rows.length > 0 && rows.filter((t) => !['default', 'demo'].includes(t.id)).every((t) => picked.has(t.id))}
            onChange={(e) => setPicked(e.target.checked ? new Set(rows.filter((t) => !['default', 'demo'].includes(t.id)).map((t) => t.id)) : new Set())} /></th><th className={cell}>회사</th><th className={cell}>단계</th><th className={cell}>담당자</th><th className={cell}>요금제</th><th className={cell}>상태</th><th className={cell}>인원</th><th className={cell}>저장</th><th className={cell}>AI(이번 달)</th>
            {([['paid', '이번 달 결제'], ['next', '다음 결제'], ['overdue', '미납']] as const).map(([k, l]) => <th key={k} className={cell}><button type="button" className={cx('underline-offset-2 hover:underline', sort === k && 'font-semibold text-ink-1')} onClick={() => setSort(sort === k ? '' : k)} data-testid={`platform-sort-${k}`}>{l}{sort === k ? ' ↓' : ''}</button></th>)}<th className={cell}>연락</th><th className={cell}>최근 접속</th><th className={cell}>가입</th><th className={cell} /></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className={cx('border-t border-line', t.status !== 'active' && 'bg-slate-50 text-ink-3')} data-tenant={t.id}>
                <td className={cell}>{!['default', 'demo'].includes(t.id) && <input type="checkbox" aria-label={`${t.name} 고르기`} checked={picked.has(t.id)} data-testid={`platform-pick-${t.id}`}
                  onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(t.id); else n.delete(t.id); return n; })} />}</td>
                <td className={cell}><div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 font-medium">{/* CI 12/10(1366): 줄 안 칩(위아래 여백)이 다음 줄로 넘어가면 윗줄 칩과 겹침 → 칩을 한 덩어리로 줄바꿈 */}<span>{t.name}</span>{t.segment === 'partner' && <span className="whitespace-nowrap rounded-full bg-violet-50 px-1.5 py-0.5 text-[10px] font-normal text-violet-800" data-testid={`company-partner-${t.id}`}>파트너</span>}{t.owner_invited && <span className="whitespace-nowrap rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-normal text-amber-800">초대 대기</span>}{!!t.risks?.length && <span className="whitespace-nowrap rounded-full bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700" title={t.risks.map((r: any) => r.label).join('\n')} data-testid={`company-risk-${t.id}`}>해지 위험 {t.risks.length}</span>}</div><div className="text-[11px] text-ink-3">{t.id} · {t.owner_email ?? '-'}</div></td>
                <td className={cell}><span className={cx('rounded-full px-2 py-0.5 text-xs', STAGE_CLS[t.stage] ?? 'bg-slate-100')} data-testid={`company-stage-${t.id}`}>{STAGE[t.stage] ?? t.stage}</span>{t.lifecycle && <div className="text-[11px] text-ink-3" title={t.lifecycle_note ?? ''}>직접 정함{t.lifecycle_note ? ` · ${t.lifecycle_note}` : ''}</div>}</td>
                <td className={cell}>{t.contact_name || t.contact_phone ? <><div>{t.contact_name ?? '-'}{t.contact_title ? <span className="text-[11px] text-ink-3"> {t.contact_title}</span> : null}</div><div className="text-[11px] text-ink-3">{t.contact_phone ?? ''}</div></> : <span className="text-ink-3">-</span>}{t.source && <div className="text-[11px] text-ink-3">경로 {t.source}</div>}</td>
                <td className={cell}>{t.plan_code ?? '-'}<div className="text-[11px] text-ink-3" data-testid={`company-sub-${t.id}`}>{t.signup_status === 'rejected' ? '해당 없음(가입 거절)' : t.signup_status === 'pending' ? '체험 전(승인 대기)' : SUB[t.sub_status] ?? ''}{t.signup_status === 'approved' && t.sub_status === 'trial' && t.trial_ends_at ? ` ~${String(t.trial_ends_at).slice(0, 10)}` : ''}{t.discount_pct ? ` · 할인 ${t.discount_pct}%` : ''}</div></td>
                <td className={cell}>{STATUS[t.status] ?? t.status}{t.delete_scheduled_at && <div className="text-[11px] text-red-600">삭제 예정 {String(t.delete_scheduled_at).slice(0, 10)}</div>}{t.support_consent_at && <div className="text-[11px] text-emerald-700">지원 허용</div>}</td>
                <td className={cell}>{t.users}명<div className="text-[11px] text-ink-3">7일 접속 {t.active7 ?? 0}명</div></td>
                <td className={cell}>{t.storage_bytes != null ? fmtBytes(Number(t.storage_bytes)) : '-'}</td>
                <td className={cell} data-testid={`company-ai-${t.id}`}>{t.ai_requests}회{t.ai_limit_requests !== null && t.ai_limit_requests !== undefined ? ` / ${t.ai_limit_requests}회` : ''} · {Math.round(Number(t.ai_krw)).toLocaleString()}원
                  <div className="text-[11px] text-ink-3">{t.ai_left_requests === null || t.ai_left_requests === undefined ? 'AI 요청 무제한' : `남은 ${t.ai_left_requests}회`}{t.mkt_credits_limit !== null && t.mkt_credits_limit !== undefined ? ` · 마케팅 ${t.mkt_credits_left}/${t.mkt_credits_limit}크레딧` : ''}</div>
                  {t.ai_budget && t.ai_budget.source !== 'legacy' && <div className={cx('text-[11px]', t.ai_budget.over ? 'font-semibold text-red-600' : (t.ai_budget.pct ?? 0) >= 80 ? 'text-amber-700' : 'text-ink-3')} data-testid={`company-ai-budget-${t.id}`}>
                    월 AI 예산 {t.ai_budget.limitKrw === null ? '무제한' : `${Number(t.ai_budget.limitKrw).toLocaleString()}원 중 ${t.ai_budget.pct}%`}{t.ai_budget.over ? ' · 멈춤' : ''}</div>}</td>
                <td className={cx(cell, 'tabular-nums')} data-testid={`company-month-paid-${t.id}`}>{Number(t.month_paid) ? `${Number(t.month_paid).toLocaleString()}원` : '-'}
                  {t.billing_amount ? <div className="text-[11px] text-ink-3">정기 {Number(t.billing_amount).toLocaleString()}원/{t.billing_cycle === 'annual' ? '년' : '월'}</div> : null}
                  {t.last_payment && <div className="text-[11px] text-ink-3">최근 {String(t.last_payment.at).slice(0, 10)} {t.last_payment.status === 'paid' ? '성공' : t.last_payment.status}</div>}</td>
                <td className={cx(cell, 'whitespace-nowrap')} data-testid={`company-next-bill-${t.id}`}>{t.next_billing_on ? String(t.next_billing_on).slice(0, 10) : '-'}{t.cancel_at_period_end && <div className="text-[11px] text-amber-700">해지 예약</div>}</td>
                <td className={cx(cell, 'whitespace-nowrap')} data-testid={`company-overdue-${t.id}`}>{t.overdue_days !== null && t.overdue_days !== undefined
                  ? <><span className="font-medium text-red-600">{t.overdue_days}일</span><div className="text-[11px] text-red-600">{String(t.past_due_since).slice(0, 10)}부터{t.billing_lock === 'suspended' ? ' · 이용 중지' : t.billing_lock === 'read_only' ? ' · 읽기 전용' : ''}</div></>
                  : <span className="text-ink-3">-</span>}</td>
                <td className={cell} data-testid={`company-contact-${t.id}`}>{t.next_contact_at ? <div className={cx('text-xs', t.next_contact_at <= today ? 'font-medium text-red-600' : 'text-ink-2')}>다음 {t.next_contact_at}</div> : null}{t.last_contact_at ? <div className="text-[11px] text-ink-3">마지막 {String(t.last_contact_at).slice(0, 10)}</div> : !t.next_contact_at ? <span className="text-ink-3">-</span> : null}</td>
                <td className={cell}>{t.last_login_at ? fmtDateTime(t.last_login_at) : '-'}</td>
                <td className={cell}>{String(t.created_at).slice(0, 10)}</td>
                <td className={cell}><Button size="sm" variant="secondary" onClick={() => setOpen(t.id)} data-testid={`company-open-${t.id}`}>관리</Button></td>
              </tr>
            ))}
            {list.data && !list.data.tenants.length && <tr><td className={cx(cell, 'text-ink-3')} colSpan={16}>찾는 회사가 없습니다</td></tr>}
          </tbody>
        </table>
      </div>
      {open && <TenantDetail id={open} onClose={() => { setOpen(null); list.reload(); }} />}
      {bcast && <BroadcastModal picked={[...picked]} filtered={rows.filter((t) => !['default', 'demo'].includes(t.id)).map((t) => t.id)} onClose={() => setBcast(false)} />}
      {adding && <NewTenant onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); list.reload(); setOpen(id); }} />}
    </section>
  );
}

/** #1163 ④ 여러 고객사에 메일·공지 — 받는 회사(체크한 곳 / 지금 거른 결과 전체) → 미리 보기(받는 사람 수·실제 문구) → 보내기.
 *  받는 사람 = 그 회사 대표·관리자. 공지는 앱 알림함만(금액·결제 이야기 금지) · 광고성 메일은 (광고) 표기 + 수신 동의한 사람만 · 하루 상한 */
function BroadcastModal({ picked, filtered, onClose }: { picked: string[]; filtered: string[]; onClose: () => void }) {
  const [target, setTarget] = useState<'picked' | 'filtered'>(picked.length ? 'picked' : 'filtered');
  const [f, setF] = useState({ channel: 'mail' as 'mail' | 'notice', ad: false, title: '', body: '' });
  const [pv, setPv] = useState<any>(null); const [busy, setBusy] = useState(false);
  const tenants = target === 'picked' ? picked : filtered;
  const body = { tenants, channel: f.channel, ad: f.channel === 'mail' && f.ad, title: f.title.trim(), body: f.body.trim() };
  const edit = (x: Partial<typeof f>) => { setF({ ...f, ...x }); setPv(null); };
  async function preview() {
    setBusy(true);
    try { setPv((await api<any>('/api/platform/broadcast', { body })).preview); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function send() {
    if (!(await askConfirm(`${pv.companies}곳 · ${pv.recipients}명에게 ${f.channel === 'mail' ? '메일' : '앱 공지'}를 보냅니다. 보낸 뒤에는 되돌릴 수 없습니다.`, { title: '보내기', ok: '보내기' }))) return;
    setBusy(true);
    try { const r = await api<any>('/api/platform/broadcast', { body: { ...body, send: true } }); toast.ok(`${r.sent}명에게 ${f.channel === 'mail' ? '메일을 보내는 중입니다' : '공지를 보냈습니다'}`); onClose(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="여러 고객사에 메일·공지" wide>
      <div className="space-y-3 text-sm" data-testid="broadcast-modal">
        <div className="flex flex-wrap gap-3 text-xs">
          <label className="flex items-center gap-1"><input type="radio" checked={target === 'picked'} disabled={!picked.length} onChange={() => { setTarget('picked'); setPv(null); }} data-testid="broadcast-target-picked" />체크한 회사 {picked.length}곳</label>
          <label className="flex items-center gap-1"><input type="radio" checked={target === 'filtered'} onChange={() => { setTarget('filtered'); setPv(null); }} data-testid="broadcast-target-filtered" />지금 거른 결과 전체 {filtered.length}곳</label>
        </div>
        <div className="flex flex-wrap gap-3 text-xs">
          <label className="flex items-center gap-1"><input type="radio" checked={f.channel === 'mail'} onChange={() => edit({ channel: 'mail' })} data-testid="broadcast-mail" />메일(대표·관리자)</label>
          <label className="flex items-center gap-1"><input type="radio" checked={f.channel === 'notice'} onChange={() => edit({ channel: 'notice', ad: false })} data-testid="broadcast-notice" />앱 공지(알림함만 — 금액·결제 이야기 금지)</label>
          {f.channel === 'mail' && <label className="flex items-center gap-1"><input type="checkbox" checked={f.ad} onChange={(e) => edit({ ad: e.target.checked })} data-testid="broadcast-ad" />광고성(새 기능·혜택 소개) — (광고) 표기·수신 동의한 사람만</label>}
        </div>
        <Field label="제목"><input className={inputCls} value={f.title} onChange={(e) => edit({ title: e.target.value })} maxLength={80} data-testid="broadcast-title" /></Field>
        <Field label="내용"><textarea className={cx(inputCls, 'min-h-32')} value={f.body} onChange={(e) => edit({ body: e.target.value })} maxLength={4000} data-testid="broadcast-body" /></Field>
        {pv && (
          <div className="space-y-1 rounded-input border border-line bg-slate-50 p-3 text-xs" data-testid="broadcast-preview">
            <p><b>{pv.companies}곳 · {pv.recipients}명</b>{pv.noConsent ? ` (수신 동의 안 한 ${pv.noConsent}명 뺌)` : ''}{pv.skippedTenants ? ` · 시험·우리 회사 ${pv.skippedTenants}곳 뺌` : ''}{pv.cap ? ` · 오늘 ${pv.todaySent}/${pv.cap}통 보냄` : ''}</p>
            <pre className="whitespace-pre-wrap font-sans text-ink-2">{f.channel === 'mail' ? `${pv.sample.subject}

${pv.sample.text}` : `${pv.sample.title}
${pv.sample.body}`}</pre>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>닫기</Button>
          <Button variant="secondary" disabled={busy || !tenants.length || f.title.trim().length < 2 || f.body.trim().length < 2} onClick={preview} data-testid="broadcast-preview-btn">미리 보기</Button>
          <Button disabled={busy || !pv || !pv.recipients} onClick={send} data-testid="broadcast-send">보내기</Button>
        </div>
      </div>
    </Modal>
  );
}

/** #1163 ③ 회사 타임라인 — 결제·환불·상담 신청·공간·연락·메모·요금제·해지 예약을 시간순 한 줄씩, 종류 거르기(처음엔 접힘) */
const TL_KINDS: [string, string][] = [['pay', '결제'], ['refund', '환불'], ['consult', '상담 신청'], ['space', '공간'], ['contact', '연락'], ['memo', '메모'], ['plan', '요금제'], ['cancel', '해지 예약']];
const TL_CLS: Record<string, string> = { pay: 'bg-emerald-50 text-emerald-800', refund: 'bg-red-50 text-red-700', consult: 'bg-amber-50 text-amber-800', space: 'bg-violet-50 text-violet-800',
  contact: 'bg-sky-50 text-sky-800', memo: 'bg-slate-100 text-ink-2', plan: 'bg-brand-50 text-brand-800', cancel: 'bg-orange-50 text-orange-800' };
function CompanyTimeline({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [kinds, setKinds] = useState<string[]>([]);
  const tl = useApi<{ items: { at: string; kind: string; title: string; by: string | null }[] }>(open ? `/api/platform/tenants/${id}/timeline?kinds=${kinds.join(',')}` : null, [id, open, kinds.join(',')]);
  const toggle = (k: string) => setKinds((v) => (v.includes(k) ? v.filter((x) => x !== k) : [...v, k]));
  return (
    <section className="rounded-input border border-line p-3 text-xs" data-testid="company-timeline">
      <button type="button" className="text-sm font-semibold underline-offset-2 hover:underline" onClick={() => setOpen((v) => !v)} data-testid="company-timeline-toggle">회사 타임라인 {open ? '접기' : '보기'}</button>
      {open && (
        <>
          <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="종류 거르기">
            {TL_KINDS.map(([k, l]) => <button key={k} type="button" aria-pressed={kinds.includes(k)} onClick={() => toggle(k)} data-testid={`timeline-kind-${k}`}
              className={cx('rounded-full border px-2 py-0.5', kinds.includes(k) ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-line text-ink-2')}>{l}</button>)}
            {!!kinds.length && <button type="button" className="px-1 text-ink-3 underline" onClick={() => setKinds([])}>전체</button>}
          </div>
          <ul className="mt-2 max-h-72 divide-y divide-line overflow-y-auto" data-testid="company-timeline-list">
            {(tl.data?.items ?? []).map((x, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-2 py-1">
                <span className="w-28 shrink-0 tabular-nums text-ink-3">{fmtDateTime(x.at)}</span>
                <span className={cx('shrink-0 rounded-full px-1.5', TL_CLS[x.kind] ?? 'bg-slate-100')}>{TL_KINDS.find(([k]) => k === x.kind)?.[1] ?? x.kind}</span>
                <span className="min-w-0 flex-1">{x.title}{x.by ? <span className="text-ink-3"> · {x.by}</span> : null}</span>
              </li>
            ))}
            {tl.data && !tl.data.items.length && <li className="py-1 text-ink-3">기록이 없습니다</li>}
          </ul>
        </>
      )}
    </section>
  );
}

/** 로컬 11/24: 운영자 [정기결제 멈추기] — 자동 결제 일정을 지우고, 고르면 카드(정기결제 키) 삭제·체험으로 되돌리기(검수 회사는 10년 체험). 사유 필수 · 감사 기록 */
function BillingStop({ id, test, run }: { id: string; test: boolean; run: (fn: () => Promise<any>, ok: string) => Promise<any> }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ removeCard: true, toTrial: test, reason: test ? '검수 회사 실결제 시험 뒤 정리' : '' });
  if (!open) return <div><Button size="sm" variant="ghost" onClick={() => setOpen(true)} data-testid="company-billing-stop">정기결제 멈추기</Button></div>;
  const go = async () => {
    if (f.reason.trim().length < 2) return toast.error('사유를 적어 주세요');
    const msg = `자동 결제 일정을 지웁니다(다음 결제 없음)${f.removeCard ? ' · 등록 카드(정기결제 키)도 지웁니다' : ''}${f.toTrial ? ` · 요금제를 체험으로 되돌립니다${test ? '(검수 회사 10년)' : '(14일)'}` : ''}. 이미 한 결제·환불은 그대로입니다.`;
    if (!(await askConfirm(msg, { title: '정기결제 멈추기', ok: '멈추기', danger: true }))) return;
    await run(() => api(`/api/platform/tenants/${id}/billing`, { body: { action: 'stop', ...f, reason: f.reason.trim() } }), '정기결제를 멈췄습니다');
    setOpen(false);
  };
  return (
    <div className="space-y-2 rounded-input border border-line p-3 text-xs" data-testid="company-billing-stop-form">
      <p className="font-semibold text-ink-1">정기결제 멈추기 <span className="font-normal text-ink-3">— 결제 기록·환불은 그대로(환불은 결제 내역 줄을 눌러서)</span></p>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.removeCard} onChange={(e) => setF({ ...f, removeCard: e.target.checked })} data-testid="company-billing-stop-card" />등록 카드(나이스페이 정기결제 키)도 지우기</label>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.toTrial} onChange={(e) => setF({ ...f, toTrial: e.target.checked })} data-testid="company-billing-stop-trial" />요금제를 체험으로 되돌리기{test ? '(검수 회사 10년)' : '(14일)'}</label>
      <input className={inputCls} placeholder="사유(필수)" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={200} aria-label="정기결제 멈추는 사유" data-testid="company-billing-stop-reason" />
      <div className="flex gap-1.5"><Button size="sm" variant="danger" onClick={go} data-testid="company-billing-stop-go">멈추기</Button><Button size="sm" variant="ghost" onClick={() => setOpen(false)}>닫기</Button></div>
    </div>
  );
}

function TenantDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const d = useApi<any>(`/api/platform/tenants/${id}/detail`, [id]);
  const [ov, setOv] = useState<{ users: string; storageGb: string; aiRequests: string; tasksTotal: string; aiBudgetKrw: string } | null>(null);
  const [wt, setWt] = useState<string | null>(null); // 대표 10/24 추가 ① 마케팅 글 모델(고른 값, 저장 전)
  const [payOpen, setPayOpen] = useState<string | null>(null); // #1160 결제 상세·환불 창
  const t = d.data?.tenant;
  const run = async (fn: () => Promise<any>, ok: string) => { try { const r = await fn(); toast.ok(ok); d.reload(); return r; } catch (e: any) { toast.error(e.message); } };
  if (!d.data) return <Modal open onClose={onClose} title="회사 관리" wide><p className="text-sm text-ink-3">불러오는 중…</p></Modal>;
  const internal = id === 'default' || id === 'demo';
  const o = d.data.subscription.overrides ?? {};
  const cur = ov ?? { users: o.users === undefined ? '' : String(o.users ?? ''), storageGb: o.storageGb === undefined ? '' : String(o.storageGb ?? ''), aiRequests: o.aiRequests === undefined ? '' : String(o.aiRequests ?? ''), tasksTotal: o.tasksTotal === undefined ? '' : String(o.tasksTotal ?? ''),
    aiBudgetKrw: o.aiBudgetKrw === undefined ? '' : o.aiBudgetKrw === null ? '무제한' : String(o.aiBudgetKrw) };
  const ab = d.data.aiBudget as { source: string; limitKrw: number | null; usedKrw: number; pct: number | null; over: boolean; resetLabel: string; parts: { planKrw: number | null; perSeatKrw: number | null; seats: number | null; mktKrw: number; packKrw: number; ownerCapKrw: number | null } } | undefined;
  const n = (v: string) => (v.trim() === '' ? undefined : v.trim() === '무제한' ? null : Number(v));
  return (
    <Modal open onClose={onClose} title={`회사 관리 — ${t.name}`} wide>
      <div className="space-y-4 text-sm" data-testid="company-detail">
        {payOpen && <PaymentDetail id={payOpen} onClose={() => setPayOpen(null)} onChanged={() => d.reload()} />}
        <p className="text-xs text-ink-2">{t.id} · 대표 {t.owner_email ?? '-'} · 요금제 {d.data.subscription.planCode}({SUB[d.data.subscription.status] ?? d.data.subscription.status}) · {STATUS[t.status] ?? t.status}
          {' '}· 사용 {d.data.usage.users}명 / 저장 {fmtBytes(d.data.usage.storageBytes)} / AI {d.data.usage.aiRequests}회{d.data.usage.tasks !== undefined && ` / 업무 ${d.data.usage.tasks.toLocaleString('ko-KR')}개`}</p>
        {!internal && (
          <div className="flex flex-wrap gap-1.5">
            {t.status === 'active'
              ? <Button size="sm" variant="secondary" onClick={() => confirm('이 회사를 정지할까요? 모든 구성원이 바로 로그아웃됩니다.') && run(() => api(`/api/platform/tenants/${id}/status`, { method: 'PUT', body: { status: 'blocked' } }), '정지했습니다')}>정지</Button>
              : t.status === 'blocked' && <Button size="sm" variant="secondary" onClick={() => run(() => api(`/api/platform/tenants/${id}/status`, { method: 'PUT', body: { status: 'active' } }), '정지를 풀었습니다')}>정지 해제</Button>}
            {[7, 14].map((x) => <Button key={x} size="sm" variant="ghost" onClick={() => run(() => api(`/api/platform/tenants/${id}/trial`, { body: { action: 'extend', days: x } }), `체험 ${x}일 연장`)}>체험 +{x}일</Button>)}
            <Button size="sm" variant="ghost" onClick={() => confirm('읽기 전용으로 바꿀까요? (체험 종료와 같음)') && run(() => api(`/api/platform/tenants/${id}/trial`, { body: { action: 'end' } }), '읽기 전용으로 바꿨습니다')}>읽기 전용</Button>
            <Button size="sm" variant="ghost" onClick={() => { const code = prompt('바꿀 요금제 코드 (예: personal · team · business · trial)', d.data.subscription.planCode); if (code) run(() => api(`/api/platform/tenants/${id}`, { method: 'PUT', body: { planCode: code, addons: d.data.subscription.addons ?? {}, status: code === 'trial' ? 'trial' : 'active' } }), '요금제를 바꿨습니다'); }}>요금제 변경</Button>
          </div>
        )}
        {!internal && ( // #1160 고객사 한눈에: 구독 · 결제 수단 · 공간 · 상담 · 담당자(자세한 칸은 아래)
          <div className="grid gap-2 rounded-input bg-slate-50 p-3 text-xs sm:grid-cols-2" data-testid="company-glance">
            <p><span className="text-ink-3">구독 </span>{d.data.subscription.planName ?? d.data.subscription.planCode} · {SUB[d.data.subscription.status] ?? d.data.subscription.status}{d.data.billing?.billing_cycle ? ` · ${d.data.billing.billing_cycle === 'annual' ? '연간' : '월'} 자동 결제 · 다음 ${String(d.data.billing.next_billing_on ?? '').slice(0, 10)} ${Number(d.data.billing.billing_amount ?? 0).toLocaleString()}원` : ''}{d.data.billing?.cancel_at_period_end ? ' · 해지 예약' : ''}{d.data.billing?.billing_lock ? ` · ${d.data.billing.billing_lock === 'suspended' ? '이용 중지' : '읽기 전용'}` : ''}</p>
            <p data-testid="company-card"><span className="text-ink-3">결제 수단 </span>{d.data.card ? `${d.data.card.card_name ?? '카드'} ····${d.data.card.card_last4 ?? ''} · 등록 ${String(d.data.card.created_at).slice(0, 10)}` : '등록 카드 없음'}</p>
            <p><span className="text-ink-3">공간 </span>업무{(t.spaces ?? []).filter((x: string) => x !== 'work').map((x: string) => ` · ${x === 'sales' ? '영업' : '마케팅'}${d.data.spaceBilling?.grants?.[x] ? `(${d.data.spaceBilling.grants[x] === 'plan' ? '결제로 엶' : '운영자가 엶'})` : ''}`).join('')}</p>
            <p><span className="text-ink-3">상담 신청 </span>{(d.data.consults ?? []).filter((c: any) => c.status === 'requested').length}건 대기 · <span className="text-ink-3">연락처 </span>{t.contact_name ?? '-'}{t.contact_phone ? ` ${t.contact_phone}` : ''}</p>
          </div>
        )}
        {!internal && !!d.data.risks?.length && ( // #1163 ② 해지 위험 사유
          <div className="rounded-input border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" data-testid="company-risks">
            <b>해지 위험</b> — {d.data.risks.map((r: any) => r.label).join(' · ')}
          </div>
        )}
        {!internal && (d.data.billing?.billing_cycle || d.data.card) && <BillingStop id={id} test={!!t.is_test} run={run} />}
        {!internal && <CompanyTimeline id={id} />}
        {!internal && d.data.partner && <PartnerBox id={id} p={d.data.partner} aiKrw={o.aiBudgetKrw} run={run} />}
        {d.data.billing && (
          <div className="rounded-input border border-line p-3" data-testid="company-billing">
            <p className="text-xs font-medium text-ink-2">요금·결제</p>
            <p className="mt-1">이번 달 청구 예정 <b>{Number(d.data.billing.expectedThisMonth ?? 0).toLocaleString()}원</b>{d.data.billing.next_billing_on && ` · 다음 결제 ${String(d.data.billing.next_billing_on).slice(0, 10)}`}
              {' '}· AI 원가 {Number(d.data.billing.aiCostKrw ?? 0).toLocaleString()}원{d.data.billing.aiCostRate != null && ` (매출 대비 ${d.data.billing.aiCostRate}%)`}</p>
            {d.data.billing.past_due_since && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-red-700">
                <span>미납 {Number(d.data.billing.unpaid ?? 0).toLocaleString()}원 · {String(d.data.billing.past_due_since).slice(0, 10)}부터{d.data.billing.billing_lock === 'suspended' ? ' · 이용 중지' : d.data.billing.billing_lock === 'read_only' ? ' · 읽기 전용' : ''}
                  {d.data.billing.billing_grace_until && new Date(d.data.billing.billing_grace_until) > new Date() && ` · 유예 ${String(d.data.billing.billing_grace_until).slice(0, 10)}까지`}</span>
                {[7, 14].map((x) => <Button key={x} size="sm" variant="secondary" onClick={() => run(() => api(`/api/platform/tenants/${id}/billing`, { body: { action: 'grace', days: x } }), `유예 ${x}일`)} data-testid={`grace-${x}`}>유예 +{x}일</Button>)}
                {d.data.billing.billing_lock && <Button size="sm" variant="ghost" onClick={() => run(() => api(`/api/platform/tenants/${id}/billing`, { body: { action: 'unlock' } }), '잠금을 풀었습니다')}>잠금 해제</Button>}
              </div>
            )}
            {!!d.data.payments?.length && (
              <ul className="mt-2 max-h-32 overflow-y-auto text-xs text-ink-2">
                {d.data.payments.map((p: any) => <li key={p.id}><button type="button" className="w-full text-left hover:underline" onClick={() => setPayOpen(p.id)} data-testid={`company-payment-${p.id}`}>{String(p.paid_at ?? p.created_at).slice(0, 16).replace('T', ' ')} · {p.kind} {p.plan_code ?? ''} · {Number(p.amount).toLocaleString()}원{p.settlement && <span className={p.settlement === 'settled' ? 'text-emerald-700' : p.settlement === 'mismatch' ? 'text-red-600' : 'text-ink-3'}> · 정산 {p.settlement === 'settled' ? `완료 ${p.settled_on ?? ''}` : p.settlement === 'mismatch' ? '차이' : `예정 ${p.expected_on ?? ''}`}</span>} · <b className={p.status === 'paid' ? 'text-emerald-700' : p.status === 'failed' ? 'text-red-600' : ''}>{p.status}</b>{p.result_msg && ` · ${p.result_msg}`}{p.via ? ` · ${({ window: '일반 결제', first: '정기결제 첫 결제', renewal: '정기결제(자동)' } as Record<string, string>)[p.via]}` : ''}{p.canceled_amount ? ` · 환불 ${Number(p.canceled_amount).toLocaleString()}원` : ''}</button></li>)}
              </ul>
            )}
          </div>
        )}
        <div className="rounded-input border border-line p-3">
          <p className="mb-2 text-xs font-medium text-ink-2">한도 개별 조정 (비우면 요금제 값, ‘무제한’ 입력 가능) — AI 크레딧 지급은 AI 예산(원)을 올려 주세요</p>
          {ab && (
            <p className={cx('mb-2 text-xs', ab.over ? 'font-medium text-red-600' : 'text-ink-2')} data-testid="company-ai-budget">
              이번 달 AI 예산 {ab.limitKrw === null ? '무제한' : `${ab.limitKrw.toLocaleString('ko-KR')}원`} 중 {ab.usedKrw.toLocaleString('ko-KR')}원{ab.pct !== null && ` (${ab.pct}%)`}{ab.over && ' — AI 멈춤'} · {ab.resetLabel} 초기화
              <span className="text-ink-3"> · {ab.source === 'legacy' ? '요금제에 원 예산 없음(예전 회사 월 한도 $)' : ab.source === 'override' ? '회사별 조정 값' : ab.source === 'unlimited' ? '회사별 조정: 무제한' : [
                ab.parts.perSeatKrw !== null ? `1인 ${ab.parts.perSeatKrw.toLocaleString('ko-KR')}원 × ${ab.parts.seats}명` : `요금제 ${Number(ab.parts.planKrw ?? 0).toLocaleString('ko-KR')}원`,
                ab.parts.mktKrw ? `마케팅 요금제 ${ab.parts.mktKrw.toLocaleString('ko-KR')}원` : '', ab.parts.packKrw ? `AI 팩 ${ab.parts.packKrw.toLocaleString('ko-KR')}원` : '',
                ab.parts.ownerCapKrw !== null ? `대표 한도 ${ab.parts.ownerCapKrw.toLocaleString('ko-KR')}원` : ''].filter(Boolean).join(' + ')}</span>
            </p>
          )}
          <div className="flex flex-wrap items-end gap-2">
            {([['users', '인원(명)'], ['storageGb', '저장(GB)'], ['aiRequests', 'AI(회/월)'], ['tasksTotal', '업무 총량(개)'], ['aiBudgetKrw', 'AI 예산(원/월)']] as const).map(([k, l]) => (
              <label key={k} className="text-xs">{l}<input className={cx(inputCls, 'mt-0.5 h-8 w-28 py-1 text-xs')} value={cur[k]} placeholder={k === 'aiBudgetKrw' ? (ab?.limitKrw === null || ab?.limitKrw === undefined ? '요금제 값' : String(ab.limitKrw)) : String(d.data.limits[k] ?? '무제한')} onChange={(e) => setOv({ ...cur, [k]: e.target.value })} data-testid={`ov-${k}`} /></label>
            ))}
            <Button size="sm" onClick={() => run(() => api(`/api/platform/tenants/${id}/limits`, { method: 'PUT', body: { users: n(cur.users), storageGb: n(cur.storageGb), aiRequests: n(cur.aiRequests), tasksTotal: n(cur.tasksTotal), aiBudgetKrw: n(cur.aiBudgetKrw),
              clear: (['users', 'storageGb', 'aiRequests', 'tasksTotal', 'aiBudgetKrw'] as const).filter((k) => cur[k].trim() === '') } }), '한도를 바꿨습니다')} data-testid="ov-save">저장</Button>
          </div>
        </div>
        {d.data.mktWrite && <MktWriteBox id={id} w={d.data.mktWrite} pick={wt} setPick={setWt} run={run} />}
        {!internal && <TestMarkBox id={id} on={!!d.data.tenant?.is_test} run={run} />}
        {!internal && !d.data.partner && !d.data.tenant?.is_test && ( // #1139 2부: 설계 파트너는 공개 가입한 회사의 상세에서 지정
          <div className="flex flex-wrap items-center gap-2 rounded-input border border-violet-200 p-3 text-xs" data-testid="company-partner-set">
            <span className="min-w-0 flex-1 text-ink-2">설계 파트너 — 체험으로 시작하고 AI 월 예산 {PARTNER.aiBudgetKrw.toLocaleString('ko-KR')}원 · 마케팅 크레딧 {PARTNER.mktCredits}(파트너 기본값). 기간(일)은 꼭 정합니다.</span>
            <Button size="sm" variant="secondary" data-testid="company-partner-set-go" onClick={() => { const v = prompt(`설계 파트너 기간(일, ${PARTNER.maxDays}일까지)`, ''); const n = Number(v); if (!v || !Number.isInteger(n) || n < 1 || n > PARTNER.maxDays) return;
              void run(() => api(`/api/platform/tenants/${id}/partner`, { method: 'PUT', body: { days: n } }), `설계 파트너로 지정했습니다(${n}일)`); }}>설계 파트너로 지정</Button>
          </div>
        )}{/* D-08 검수용 시험 회사 표시(로컬 11/24) */}
        {!internal && <CaptureBox id={id} t={d.data.tenant} trial={d.data.subscription?.status === 'trial'} events={d.data.captureEvents30d ?? 0} run={run} />}
        <FeatureBox id={id} />{/* #1181 상업화 마감 4번 · #1175 회사별 기능 켜기·베타 */}{/* #626 캡처 차단 스위치(외부 고객사만) */}
        <div>
          <p className="mb-1 text-xs font-medium text-ink-2">사용자 {d.data.users.length}명 — 비밀번호는 보거나 정할 수 없고 재설정 메일만 보냅니다</p>
          <ul className="divide-y divide-line rounded-input border border-line" data-testid="company-users">
            {d.data.users.map((u: any) => (
              <li key={u.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5" data-user={u.id}>
                <span className="min-w-0 flex-1"><b className="font-medium">{u.name}</b> <span className="text-xs text-ink-3">{u.email} · {u.role}{u.status !== 'active' && ` · ${u.status === 'disabled' ? '잠김' : u.status}`}{u.totp && ' · 2단계'}{u.last_login_at && ` · 최근 ${fmtDateTime(u.last_login_at)}`}</span></span>
                {u.status === 'active' ? <Button size="sm" variant="ghost" onClick={() => confirm(`${u.name} 계정을 잠글까요?`) && run(() => api(`/api/platform/users/${u.id}`, { body: { action: 'lock' } }), '잠갔습니다')}><Lock />잠금</Button>
                  : <Button size="sm" variant="ghost" onClick={() => run(() => api(`/api/platform/users/${u.id}`, { body: { action: 'unlock' } }), '잠금을 풀었습니다')}><LockOpen />해제</Button>}
                <Button size="sm" variant="ghost" onClick={() => run(() => api(`/api/platform/users/${u.id}`, { body: { action: 'reset_password' } }), `${u.email} 로 재설정 메일을 보냈습니다`)}><KeyRound />재설정 메일</Button>
                {u.totp && <Button size="sm" variant="ghost" onClick={() => confirm('2단계 인증을 초기화할까요?') && run(() => api(`/api/platform/users/${u.id}`, { body: { action: 'reset_2fa' } }), '2단계 인증을 초기화했습니다')}><ShieldOff />2단계 초기화</Button>}
                {d.data.tenant?.is_test && !u.platform_admin && (u.status === 'active' || u.status === 'invited') && <TestLoginLink tenant={id} userId={u.id} />}{/* #192 검수용 시험 회사만 */}
              </li>
            ))}
          </ul>
        </div>
        {!internal && <TenantOps consults={d.data.consults} spaceBilling={d.data.spaceBilling} id={id} t={t} ownerInvite={d.data.ownerInvite} run={run} />}
        {!internal && <CrmBox key={`${t.lifecycle ?? ''}:${t.contact_phone ?? ''}:${d.data.billing?.discount_pct ?? 0}`} id={id} t={t} stage={d.data.stage} contacts={d.data.contacts ?? []} billing={d.data.billing} run={run} />}
        {!internal && (
          <div className="flex flex-wrap items-center gap-2 rounded-input border border-line p-3">
            <span className="min-w-0 flex-1 text-xs text-ink-2">지원 모드(읽기 전용 30분, 모든 조회 기록) — {t.support_consent_at ? <b className="text-emerald-700">고객 허용됨</b> : <b>고객이 허용하지 않음</b>}</span>
            <Button size="sm" variant="secondary" disabled={!t.support_consent_at} data-testid="support-start" onClick={async () => {
              const reason = prompt('지원 사유(고객 문의 번호 등)'); if (!reason) return;
              const r = await run(() => api(`/api/platform/tenants/${id}/support`, { body: { reason } }), '지원 모드를 시작합니다'); if (r) window.location.href = '/';
            }}><Eye />지원 모드로 보기</Button>
          </div>
        )}
        {!!d.data.support.length && <p className="text-xs text-ink-3">최근 지원: {d.data.support.map((s: any) => `${fmtDateTime(s.created_at)} ${s.admin_name}(${s.reason ?? ''})`).join(' · ')}</p>}
        {!internal && (
          <div className="flex flex-wrap items-center gap-2 rounded-input border border-red-200 p-3">
            <span className="min-w-0 flex-1 text-xs text-red-700">{t.delete_scheduled_at ? `삭제 예정 ${String(t.delete_scheduled_at).slice(0, 10)} — 그 뒤 [영구 삭제 실행] 가능` : '삭제 예약: 30일 유예 뒤 영구 삭제(고객 대표에게 메일·알림)'}</span>
            {!t.delete_scheduled_at
              ? <Button size="sm" variant="danger" onClick={() => { const name = prompt(`확인을 위해 회사 이름 "${t.name}" 을 그대로 입력하세요`); if (name) run(() => api(`/api/platform/tenants/${id}/delete`, { body: { action: 'schedule', confirmName: name } }), '삭제를 예약했습니다'); }}><Trash2 />삭제 예약</Button>
              : <>
                <Button size="sm" variant="secondary" onClick={() => run(() => api(`/api/platform/tenants/${id}/delete`, { body: { action: 'cancel' } }), '삭제 예약을 취소했습니다')}>예약 취소</Button>
                <Button size="sm" variant="danger" disabled={new Date(t.delete_scheduled_at) > new Date()} onClick={() => { const name = prompt(`영구 삭제합니다. 회사 이름 "${t.name}" 을 다시 입력하세요`); if (name) run(() => api(`/api/platform/tenants/${id}/delete`, { body: { action: 'execute', confirmName: name } }), '영구 삭제했습니다'); }}>영구 삭제 실행</Button>
              </>}
          </div>
        )}
      </div>
    </Modal>
  );
}

type PartnerInfo = { trial: { trial: boolean; readOnly: boolean; daysLeft: number; endsAt: string | null; chosenPlan: string | null } | null; mktCredits: number | null };
/** 208차 #667 설계 파트너(결정 15-30): 기간·기본값(AI 월 예산·마케팅 크레딧) 상태 + [기간 연장]·[유료 전환]·[지금 종료] — 끝나기 3일 전 슈퍼관리자 알림이 이 창으로 온다 */
function PartnerBox({ id, p, aiKrw, run }: { id: string; p: PartnerInfo; aiKrw: number | null | undefined; run: (fn: () => Promise<any>, ok: string) => Promise<any> }) {
  const tr = p.trial;
  const period = !tr ? '유료 사용 중' : tr.readOnly ? `끝남 — 읽기 전용${tr.endsAt ? ` (${kstDate(tr.endsAt)})` : ''}` : `~${tr.endsAt ? kstDate(tr.endsAt) : '-'} · ${tr.daysLeft === 0 ? '오늘 끝' : `D-${tr.daysLeft}`}`;
  const preset = aiKrw === PARTNER.aiBudgetKrw && p.mktCredits === PARTNER.mktCredits;
  return (
    <div className={cx('space-y-2 rounded-input border p-3', tr && (tr.readOnly || tr.daysLeft <= PARTNER.alertDays) ? 'border-amber-300 bg-amber-50/60' : 'border-violet-200 bg-violet-50/50')} data-testid="company-partner">
      <p className="text-xs text-ink-2"><span className="font-medium text-violet-900">설계 파트너 기간</span> <b className="text-ink" data-testid="company-partner-period">{period}</b></p>
      <p className="text-xs text-ink-2" data-testid="company-partner-preset">AI 월 예산 {aiKrw === undefined ? '요금제 값' : aiKrw === null ? '무제한' : `${aiKrw.toLocaleString('ko-KR')}원`} · 마케팅 월 크레딧 {p.mktCredits ?? '요금제 값'}{preset ? ' (파트너 기본값)' : ''}
        <span className="text-ink-3"> · 끝나기 {PARTNER.alertDays}일 전 슈퍼관리자 알림 · 끝나면 읽기 전용</span></p>
      {tr && (
        <div className="flex flex-wrap gap-1.5">
          {[30, 90].map((x) => <Button key={x} size="sm" variant="secondary" data-testid={`partner-extend-${x}`} onClick={() => run(() => api(`/api/platform/tenants/${id}/trial`, { body: { action: 'extend', days: x } }), `파트너 기간을 ${x}일 늘렸습니다`)}>기간 +{x}일</Button>)}
          <Button size="sm" variant="secondary" data-testid="partner-convert" onClick={() => { const code = prompt('전환할 유료 요금제 코드 (예: team · business)', tr.chosenPlan ?? ''); if (code?.trim()) run(() => api(`/api/platform/tenants/${id}/trial`, { body: { action: 'convert', planCode: code.trim() } }), '유료로 전환했습니다 — 파트너 기본값을 걷고 요금제 한도를 따릅니다'); }}>유료 전환</Button>
          {!tr.readOnly && <Button size="sm" variant="ghost" data-testid="partner-end" onClick={() => confirm('파트너 기간을 지금 끝낼까요? 바로 읽기 전용(보기·내보내기만)이 됩니다.') && run(() => api(`/api/platform/tenants/${id}/trial`, { body: { action: 'end' } }), '파트너 기간을 끝냈습니다 — 읽기 전용')}>지금 종료</Button>}
        </div>
      )}
    </div>
  );
}

/** 대표 10/20 ① 고객사 상세 — 대표 초대 상태·공간·메모·감사 기록 (대신 보기 없음) */
type SpaceBilling = { grants: Record<string, string>; mktPlanCode: string | null; mktBilled: { code: string; label: string; krw: number } | null; mktPlans: { code: string; label: string; price: number | null }[]; trial?: boolean };
const GRANT_LABEL: Record<string, string> = { plan: '결제로 열림', operator: '운영자가 엶' };
function TenantOps({ id, t, ownerInvite, consults, spaceBilling, run }: { id: string; t: any; ownerInvite: { pending: boolean; expiresAt?: string | null; expired?: boolean }; consults?: any[]; spaceBilling?: SpaceBilling; run: (fn: () => Promise<any>, ok: string) => Promise<any> }) {
  const [memo, setMemo] = useState<string>(t.platform_memo ?? '');
  const [showAudit, setShowAudit] = useState(false);
  const [mktOpening, setMktOpening] = useState(false); const [mktUse, setMktUse] = useState('basic'); // 상업화 마감 F4: 마케팅을 열 때 한도 요금제(기본 베이직)
  const audit = useApi<{ logs: any[] }>(showAudit ? `/api/platform/tenants/${id}/audit` : null, [showAudit]);
  const spaces: string[] = (t.spaces ?? []).filter((x: string) => x !== 'work');
  const [link, setLink] = useState<string | null>(null);
  return (
    <div className="space-y-2 rounded-input border border-line p-3" data-testid="company-ops">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-ink-2">업종 {(t.industries ?? []).length ? (t.industries as string[]).join('·') : '-'} · 규모 {SIZE_LABEL[t.size_band] ?? '-'}</span>
        {ownerInvite.pending && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800" data-testid="company-invite-pending">대표 초대 대기{ownerInvite.expired ? '(기한 지남)' : ownerInvite.expiresAt ? ` ~${String(ownerInvite.expiresAt).slice(0, 10)}` : ''}</span>}
        {ownerInvite.pending && <Button size="sm" variant="secondary" data-testid="company-reinvite" onClick={async () => { const r = await run(() => api(`/api/platform/tenants/${id}/reinvite`, { body: {} }), '새 초대 링크를 만들었습니다'); if (r?.inviteLink) setLink(r.inviteLink); }}>초대 메일 다시 보내기</Button>}
        {link && <a className="underline" href={link} data-testid="company-invite-link">{link}</a>}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs" data-testid="company-spaces">
        <span className="text-ink-2">공간: 업무(항상)</span>
        {(['sales', 'marketing'] as const).map((sp) => <label key={sp} className="flex items-center gap-1"><input type="checkbox" checked={spaces.includes(sp)} data-testid={`company-space-${sp}`}
          onChange={(e) => { if (sp === 'marketing' && e.target.checked && spaceBilling && !spaceBilling.mktPlanCode && id !== 'default') { setMktOpening(true); if (spaceBilling.trial) setMktUse('trial'); return; }
            run(() => api(`/api/platform/tenants/${id}/spaces`, { method: 'PUT', body: { spaces: e.target.checked ? [...spaces, sp] : spaces.filter((x) => x !== sp) } }), `${SPACE_LABEL[sp]} 공간을 ${e.target.checked ? '켰' : '껐'}습니다`); }} />{SPACE_LABEL[sp]}
          {spaces.includes(sp) && spaceBilling?.grants?.[sp] && <span className="text-ink-3" data-testid={`company-space-grant-${sp}`}>({GRANT_LABEL[spaceBilling.grants[sp]] ?? spaceBilling.grants[sp]})</span>}
          {sp === 'marketing' && spaces.includes(sp) && spaceBilling?.mktPlanCode && <span className="text-ink-3" data-testid="company-mkt-use">· {spaceBilling.mktPlans.find((p) => p.code === spaceBilling.mktPlanCode)?.label ?? spaceBilling.mktPlanCode} 한도</span>}</label>)}
      </div>
      {spaceBilling && id !== 'default' && (mktOpening || (spaces.includes('marketing') && !spaceBilling.mktPlanCode)) && ( // 상업화 마감 F4: 요금제 미정이면 고객 화면에 '제한 없음'이 보이고 사진·영상 생성 한도가 없었음
        <div className="flex flex-wrap items-center gap-2 rounded-input border border-amber-200 bg-amber-50/60 px-2 py-1.5 text-xs text-amber-900" data-testid="company-mkt-plan-pick">
          <span>{mktOpening ? (spaceBilling.trial ? '14일 체험 중 — 요금제 없이 열면 시안 3건까지 사진 생성 무료, 그 뒤는 요금제(결제에 합치는 것은 아래에서 따로)' : '마케팅을 열면서 한도 요금제를 정합니다(결제에 합치는 것은 아래에서 따로)') : spaceBilling.trial ? '체험 중 요금제 미정 — 시안 3건까지 사진 생성 무료, 그 뒤 사진·영상 생성은 요금제를 정한 뒤' : '마케팅 요금제 미정 — 글은 회사 AI 예산 안에서, 사진·영상 생성은 요금제를 정한 뒤'}</span>
          <select className={cx(inputCls, 'h-8 w-auto py-0 text-xs')} aria-label="마케팅 한도 요금제" data-testid="company-mkt-plan-use" value={mktUse} onChange={(e) => setMktUse(e.target.value)}>
            {mktOpening && spaceBilling.trial && <option value="trial">체험 시안 3건만(요금제는 체험 뒤)</option>}
            {spaceBilling.mktPlans.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
          </select>
          <Button size="sm" data-testid="company-mkt-open" onClick={async () => {
            const opening = !spaces.includes('marketing');
            await run(() => api(`/api/platform/tenants/${id}/spaces`, { method: 'PUT', body: { spaces: opening ? [...spaces, 'marketing'] : spaces, mktPlan: mktUse } }), mktUse === 'trial' ? '마케팅 공간을 열었습니다(체험 시안 3건 무료, 요금제는 체험 뒤)' : opening ? '마케팅 공간을 열고 한도 요금제를 정했습니다' : '마케팅 한도 요금제를 정했습니다');
            setMktOpening(false); if (mktUse === 'trial') setMktUse('basic');
          }}>{spaces.includes('marketing') ? '요금제 정하기' : '마케팅 열기'}</Button>
          {mktOpening && <Button size="sm" variant="ghost" data-testid="company-mkt-open-cancel" onClick={() => { setMktOpening(false); setMktUse('basic'); }}>취소</Button>}
        </div>
      )}
      {spaceBilling && ( // 상용화 A4: 업무 + 영업 결제는 영업을 자동으로 엶(해지·30일 미납이면 잠금, 자료는 그대로) · 마케팅은 상담 뒤 여기서 요금제를 정하면 결제 금액에 합침
        <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="company-mkt-billing">
          <span className="text-ink-2">마케팅 요금제(결제에 합침)</span>
          <select className={cx(inputCls, 'h-8 w-auto py-0 text-xs')} aria-label="마케팅 요금제(결제에 합침)" data-testid="company-mkt-plan"
            value={spaceBilling.grants?.marketing === 'plan' ? spaceBilling.mktPlanCode ?? '' : ''}
            onChange={(e) => run(() => api(`/api/platform/tenants/${id}/mkt-billing`, { method: 'PUT', body: { planCode: e.target.value || null } }), e.target.value ? '마케팅 요금제를 정했습니다 — 다음 결제부터 합쳐 청구합니다' : '마케팅을 결제에서 뺐습니다(공간은 그대로)')}>
            <option value="">결제에 넣지 않음</option>
            {spaceBilling.mktPlans.filter((p) => p.price).map((p) => <option key={p.code} value={p.code}>{p.label} · 월 {Number(p.price).toLocaleString('ko-KR')}원(부가세 포함)</option>)}
          </select>
          {spaceBilling.mktBilled && <span className="text-ink-3" data-testid="company-mkt-billed">다음 결제부터 {spaceBilling.mktBilled.label} 월 {spaceBilling.mktBilled.krw.toLocaleString('ko-KR')}원을 합칩니다</span>}
        </div>
      )}
      {(consults ?? []).length > 0 && ( // #1139 영업·마케팅 상담 신청 — 상담 뒤 위 체크로 열면 '열림'으로 바뀌고 회사 관리자에게 알림
        <ul className="space-y-1 rounded-input bg-slate-50 p-2 text-xs" data-testid="company-consults">
          {(consults ?? []).map((c: any) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5" data-testid="company-consult">
              <span className={cx('rounded-full px-1.5 py-0.5 font-medium', c.status === 'requested' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-emerald-800')}>{c.status === 'requested' ? '상담 신청' : c.status === 'opened' ? '열림' : '닫음'}</span>
              <span>{(c.spaces as string[]).map((x) => SPACE_LABEL[x as 'sales' | 'marketing'] ?? x).join('·')}</span>
              <span className="text-ink-2">{c.name}{c.phone ? ` · ${c.phone}` : ''} · {c.email}</span>
              <span className="text-ink-3">{String(c.created_at).slice(0, 10)}{c.handled_by_name ? ` · ${c.handled_by_name} 처리` : ''}</span>
              {c.memo && <span className="basis-full text-ink-2">{c.memo}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-start gap-2">
        <textarea className={cx(inputCls, 'min-h-[56px] flex-1 text-xs')} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="운영 메모(계약·담당자·특이사항) — 운영자만 봅니다" aria-label="운영 메모" data-testid="company-memo" />
        <Button size="sm" variant="secondary" onClick={() => run(() => api(`/api/platform/tenants/${id}/memo`, { method: 'PUT', body: { memo } }), '메모를 저장했습니다')} data-testid="company-memo-save">메모 저장</Button>
      </div>
      <div>
        <button type="button" className="text-xs text-ink-2 underline" onClick={() => setShowAudit((v) => !v)} data-testid="company-audit-toggle">{showAudit ? '감사 기록 닫기' : '감사 기록 보기(최근 100건)'}</button>
        {showAudit && (
          <ul className="mt-1 max-h-48 divide-y divide-line overflow-y-auto rounded-input border border-line text-xs" data-testid="company-audit">
            {(audit.data?.logs ?? []).map((l) => <li key={l.id} className="flex gap-2 px-2 py-1"><span className="shrink-0 text-ink-3">{fmtDateTime(l.created_at)}</span><span className="shrink-0 font-medium">{l.actor_name ?? '-'}{l.by_platform ? '(운영)' : ''}</span><span className="min-w-0 flex-1 truncate">{l.action}{l.target_type ? ` · ${l.target_type}` : ''}{l.detail && Object.keys(l.detail).length ? ` · ${JSON.stringify(l.detail).slice(0, 120)}` : ''}</span></li>)}
            {audit.data && !audit.data.logs.length && <li className="px-2 py-2 text-ink-3">기록이 없습니다</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

/** 대표 10/20 ① [고객사 추가]: 회사명·업종(여러 개)·규모·대표 이름/이메일 → 대표에게 초대 메일, 요금제(비우면 체험)·체험 기간·시작 공간·메모 */
function NewTenant({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const plans = useApi<{ plans: { code: string; name: string; active: boolean }[] }>('/api/platform');
  const [f, setF] = useState({ company: '', industries: [] as string[], size: '2-10', ownerName: '', ownerEmail: '', planCode: 'trial', trialDays: '14', spaces: [] as string[], memo: '',
    contactName: '', contactPhone: '', contactTitle: '', segment: 'customer', source: '', isTest: true }); // #656 담당자·소개 경로 · #1139 2부(대표 11/24): 여기서는 검수용 시험 회사만 — 실제 고객사는 공개 가입, 설계 파트너는 회사 상세에서 지정
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tenant: string; inviteLink: string; mail: 'sent' | 'dev' | 'failed' | 'skipped' } | null>(null);
  const toggle = (k: 'industries' | 'spaces', v: string) => setF({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] });
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api('/api/platform/tenants', { body: { ...f, planCode: f.planCode || 'trial', trialDays: f.planCode === 'trial' ? Number(f.trialDays) || undefined : undefined, memo: f.memo || undefined,
        contactName: f.contactName || undefined, contactPhone: f.contactPhone || undefined, contactTitle: f.contactTitle || undefined, source: f.source || undefined, isTest: true } });
      setResult(r); toast.ok(r.mail === 'sent' ? `${f.company} 회사를 만들고 ${f.ownerEmail} 로 초대 메일을 보냈습니다` : `${f.company} 회사를 만들었습니다 — 초대 링크를 직접 전달하세요`);
    } catch (er: any) { toast.error(er.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="검수용 시험 회사 만들기">
      {result ? (
        <div className="space-y-2 text-sm" data-testid="new-company-done">
          <p><b>{f.company}</b> 회사가 만들어졌습니다 (id {result.tenant}). 대표 {f.ownerName}({f.ownerEmail})이 초대 링크에서 비밀번호를 정하면 바로 시작합니다 — 운영자가 대신 로그인하는 기능은 없습니다.</p>
          <p className="text-xs">{result.mail === 'sent' ? '초대 메일을 보냈습니다. 같은 링크를 직접 전달해도 됩니다: ' : result.mail === 'failed' ? '초대 메일 발송에 실패했습니다(메일 설정 확인) — 아래 링크를 직접 전달하세요: ' : result.mail === 'skipped' ? '시험용 주소(.test 등)라 메일은 보내지 않았습니다 — 아래 링크를 직접 전달하세요: ' : '메일이 설정되지 않아 링크를 직접 전달해야 합니다: '}<a className="underline" href={result.inviteLink} data-testid="new-company-link">{result.inviteLink}</a></p>
          {f.isTest
            ? <p className="rounded-input bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="new-company-test-done">검수용 시험 회사로 만들었습니다 — 고객 목록에는 보이지 않습니다(회사 관리는 아래 단추로).</p>
            : <p className="text-xs text-ink-3" data-testid="new-company-test-hint">배포 확인용 시험 회사라면 회사 관리에서 [검수용 시험 회사로 표시]를 누르세요.</p>}
          <div className="flex justify-end"><Button onClick={() => onDone(result.tenant)} data-testid="new-company-open">회사 관리 열기</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3 text-sm" data-testid="new-company">
          <p className="rounded-input bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="new-company-test-only">여기서는 <b>검수용 시험 회사</b>만 만듭니다(고객 목록·통계에서 빠지고 체험 10년). 실제 고객사는 공개 가입으로만 받고, 설계 파트너는 가입한 회사의 회사 관리에서 [설계 파트너로 지정]합니다.</p>
          <Field label="회사명"><input className={inputCls} value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} required maxLength={60} data-testid="new-company-name" /></Field>
          <Field label="업종(여러 개 가능 · 첫 번째가 주 업종)">
            <div className="flex flex-wrap gap-1" data-testid="new-company-industries">{INDUSTRIES.map((k) => <button key={k} type="button" onClick={() => toggle('industries', k)} aria-pressed={f.industries.includes(k)}
              className={cx('rounded-full border px-2.5 py-0.5 text-xs', f.industries.includes(k) ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink-2')}>{k}{f.industries[0] === k && f.industries.length > 1 ? ' · 주' : ''}</button>)}</div>
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="규모"><select className={inputCls} value={f.size} onChange={(e) => setF({ ...f, size: e.target.value })} data-testid="new-company-size">{Object.entries(SIZE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="시작 공간(업무는 항상)"><div className="flex items-center gap-3 py-2 text-xs">{(['sales', 'marketing'] as const).map((sp) => <label key={sp} className="flex items-center gap-1"><input type="checkbox" checked={f.spaces.includes(sp)} onChange={() => toggle('spaces', sp)} data-testid={`new-company-space-${sp}`} />{SPACE_LABEL[sp]}</label>)}</div></Field>
            <Field label="대표 이름"><input className={inputCls} value={f.ownerName} onChange={(e) => setF({ ...f, ownerName: e.target.value })} required maxLength={50} data-testid="new-company-owner" /></Field>
            <Field label="대표 이메일(초대 메일 받을 주소)"><input type="email" className={inputCls} value={f.ownerEmail} onChange={(e) => setF({ ...f, ownerEmail: e.target.value })} required data-testid="new-company-email" /></Field>
            <Field label="소개 경로(선택)"><input className={inputCls} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} maxLength={100} placeholder="지인·하이링크 고객·홈페이지 문의·광고" data-testid="new-company-source" /></Field>
            <Field label="담당자 이름(비우면 대표)"><input className={inputCls} value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} maxLength={50} data-testid="new-company-contact-name" /></Field>
            <Field label="담당자 연락처(선택)"><input className={inputCls} value={f.contactPhone} onChange={(e) => setF({ ...f, contactPhone: e.target.value })} maxLength={30} placeholder="010-0000-0000" data-testid="new-company-contact-phone" /></Field>
            <Field label="담당자 직책(선택)"><input className={inputCls} value={f.contactTitle} onChange={(e) => setF({ ...f, contactTitle: e.target.value })} maxLength={30} data-testid="new-company-contact-title" /></Field>
          </div>
          <Field label="운영 메모(선택)"><textarea className={cx(inputCls, 'min-h-[56px]')} value={f.memo} onChange={(e) => setF({ ...f, memo: e.target.value })} maxLength={2000} data-testid="new-company-memo" /></Field>
          <p className="text-xs text-ink-3">만들면 대표에게 초대 메일(7일 유효)이 갑니다. 비밀번호는 대표가 직접 정하고, 운영자가 대신 들어가 보는 기능은 없습니다(지원 모드는 고객사가 허용한 때만).</p>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>취소</Button><Button type="submit" disabled={busy} data-testid="new-company-go">회사 만들기 · 초대 메일</Button></div>
        </form>
      )}
    </Modal>
  );
}

/** 대표 10/24 추가 ①: 회사별 마케팅 자동 제작 글 모델(원고·약한 첫 줄 다시 쓰기·수정본·블로그). 비우면 마케팅 요금제 값(없으면 빠른 모델) */
type Tier = 'fast' | 'default' | 'deep';
const TIER: Record<Tier, string> = { fast: '빠른 모델', default: '표준 모델', deep: '최상 모델' };
function MktWriteBox({ id, w, pick, setPick, run }: { id: string; w: { company: Tier | null; plan: { label: string; tier: Tier | null } | null; tier: Tier; source: string; model: string; perDraftKrw: number; byTier: Record<Tier, number>; blog?: { tier: Tier; perDraftKrw: number; upgraded: boolean; extraKrw: number } }; pick: string | null; setPick: (v: string) => void; run: (fn: () => Promise<any>, ok: string) => Promise<any> }) {
  const v = pick ?? w.company ?? '';
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-input border border-line p-3 text-xs" data-testid="company-mkt-write">
      <span className="min-w-0 flex-1 text-ink-2">마케팅 자동 제작 글 모델(원고·수정본) — 지금 <b className="text-ink" data-testid="company-mkt-write-now">{TIER[w.tier]}</b> ({w.model}) · 글 1건 약 {w.perDraftKrw.toLocaleString('ko-KR')}원 · {w.source === 'company' ? '회사 지정' : w.source === 'plan' ? `마케팅 요금제(${w.plan?.label ?? ''})` : '기본값'} · 품질 검사는 빠른 모델
        {w.blog && <> · 네이버 블로그는 {TIER[w.blog.tier]}(1건 약 {w.blog.perDraftKrw.toLocaleString('ko-KR')}원{w.blog.upgraded ? `, 빠른 모델보다 약 ${w.blog.extraKrw.toLocaleString('ko-KR')}원 더` : ''})</>}</span>
      <select className={cx(inputCls, 'h-8 w-auto py-1 text-xs')} value={v} onChange={(e) => setPick(e.target.value)} aria-label="마케팅 글 모델" data-testid="company-mkt-write-tier">
        <option value="">요금제 값({w.plan ? `${w.plan.label}: ${TIER[w.plan.tier ?? 'fast']}` : '빠른 모델'})</option>
        {(['fast', 'default', 'deep'] as const).map((k) => <option key={k} value={k}>{TIER[k]} · 글 1건 약 {w.byTier[k].toLocaleString('ko-KR')}원</option>)}
      </select>
      <Button size="sm" variant="secondary" onClick={() => run(() => api(`/api/platform/tenants/${id}/mkt-write`, { method: 'PUT', body: { tier: v || null } }), '글 모델을 바꿨습니다')} data-testid="company-mkt-write-save">저장</Button>
    </div>
  );
}

/** D-08(로컬 11/24): 이미 만든 회사를 검수용 시험 회사로 — 만들 때 체크한 것과 같은 효과(고객 목록·통계 제외·자동화 차단 끔·체험 10년) */
/** #192 검수용 시험 회사 직원 줄 [로그인 링크] — 30분·1회용 주소를 만들어 보여 줌(비밀번호 없이 그 직원으로 들어감). 주소는 다시 볼 수 없어 새로 만들면 예전 것은 끝 */
function TestLoginLink({ tenant, userId }: { tenant: string; userId: string }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try { setLink(await api(`/api/platform/tenants/${tenant}/users/${userId}/test-login`, { body: {} })); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const copy = () => {
    const p = link ? navigator.clipboard?.writeText(link.url) : undefined;
    if (!p) { toast.error('복사하지 못했습니다 — 주소 칸을 눌러 직접 복사하세요'); return; }
    p.then(() => toast.ok('주소를 복사했습니다'), () => toast.error('복사하지 못했습니다 — 주소 칸을 눌러 직접 복사하세요'));
  };
  return <>
    <Button size="sm" variant="ghost" onClick={make} disabled={busy} data-testid="test-login-make"><LogIn />로그인 링크</Button>
    {link && (
      <div className="basis-full space-y-1.5 rounded-input border border-amber-300 bg-amber-50 p-2 text-xs" data-testid="test-login-box">
        <div className="flex items-center gap-1.5">
          <input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} className={cx(inputCls, 'h-8 min-w-0 flex-1 py-1 text-xs')} aria-label="1회용 로그인 주소" data-testid="test-login-url" />
          <Button size="sm" variant="secondary" className="shrink-0" onClick={copy} data-testid="test-login-copy"><Copy />복사</Button>
        </div>
        <p className="text-ink-2">30분 안에 한 번만 · 시크릿 창에서 여세요 · {fmtDateTime(link.expiresAt)}까지</p>
      </div>
    )}
  </>;
}

function TestMarkBox({ id, on, run }: { id: string; on: boolean; run: (fn: () => Promise<any>, ok: string) => Promise<any> }) {
  const mark = async (v: boolean) => {
    const msg = v ? '이 회사를 검수용 시험 회사로 표시할까요? 고객 목록·가입 통계에서 빠지고, 자동화 차단이 꺼지고, 체험 기간이 10년으로 늘어납니다. 실제 고객사에는 쓰지 마세요.'
      : '검수용 시험 회사 표시를 풀까요? 고객 목록에 다시 보이고, 이 표시로 꺼 둔 자동화 차단은 기본값(켬)으로 돌아갑니다(체험 기간은 그대로).';
    if (!(await askConfirm(msg, { title: '검수용 시험 회사', ok: v ? '표시' : '풀기', danger: !v }))) return;
    await run(() => api(`/api/platform/tenants/${id}/test-mark`, { method: 'PUT', body: { on: v } }), v ? '검수용 시험 회사로 표시했습니다' : '시험 회사 표시를 풀었습니다');
  };
  return (
    <div className={cx('flex flex-wrap items-center gap-2 rounded-input border p-3 text-xs', on ? 'border-amber-300 bg-amber-50' : 'border-line')} data-testid="company-test-mark">
      <span className="min-w-0 flex-1 text-ink-2">{on ? <><b className="text-ink">검수용 시험 회사</b> — 고객 목록·가입 통계에서 빠지고, 자동화 차단이 꺼져 배포 자동 확인이 로그인합니다.</> : '배포 확인용 시험 회사라면 표시하세요(고객 목록·통계 제외 · 자동화 차단 끔 · 체험 10년).'}</span>
      {on ? <Button size="sm" variant="secondary" onClick={() => mark(false)} data-testid="company-test-unmark">표시 풀기</Button>
        : <Button size="sm" variant="secondary" onClick={() => mark(true)} data-testid="company-test-mark-on">검수용 시험 회사로 표시</Button>}
    </div>
  );
}

/** #626 캡처 차단 스위치(외부 고객사만 보임): 기본 켬 — 끌 때 사유 한 줄(감사 기록). 최근 30일 사건 = 인쇄 시도·캡처키·자동화 감지·아이폰 캡처 기록 */
function CaptureBox({ id, t, trial, events, run }: { id: string; t: any; trial?: boolean; events: number; run: (fn: () => Promise<any>, ok: string) => Promise<any> }) {
  const on = t?.capture_block !== false;
  const forced = t?.capture_block === true; // 스위치를 일부러 켠 회사 — 체험 중에도 물표시가 보임
  const [note, setNote] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-input border border-line p-3 text-xs" data-testid="company-capture">
      <span className="min-w-0 flex-1 text-ink-2">화면 캡처 차단(워터마크·인쇄 차단·창 이탈 가림·자동화 차단, 앱은 캡처 검정) — 지금 <b className="text-ink" data-testid="company-capture-now">{on ? '켬' : '끔'}</b>{!on && t?.capture_note ? ` · 사유: ${t.capture_note}` : ''} · 최근 30일 사건 <b data-testid="company-capture-events">{events}</b>건</span>
      {on ? <>
        <input className={cx(inputCls, 'h-8 w-44 py-1 text-xs')} value={note} onChange={(e) => setNote(e.target.value)} placeholder="끄는 사유(화면 공유 회의 등)" maxLength={200} data-testid="company-capture-note" />
        <Button size="sm" variant="secondary" disabled={!note.trim()} onClick={() => run(() => api(`/api/platform/tenants/${id}/capture`, { method: 'PUT', body: { on: false, note: note.trim() } }), '캡처 차단을 껐습니다')} data-testid="company-capture-off">끄기</Button>
      </> : <Button size="sm" variant="secondary" onClick={() => run(() => api(`/api/platform/tenants/${id}/capture`, { method: 'PUT', body: { on: true } }), '캡처 차단을 켰습니다')} data-testid="company-capture-on">다시 켜기</Button>}
      {/* 대표 11/20: 체험 중인 회사는 물표시만 꺼 둠(인쇄 차단·창 이탈 가림·자동화 차단·앱 캡처 검정은 그대로) — 일부러 켠 회사는 체험 중에도 보임 */}
      {trial && on && (
        <p className="basis-full text-ink-2" data-testid="company-capture-trial">
          {forced ? '체험 중인 회사지만 스위치를 직접 켠 회사라 화면 물표시가 보입니다.' : <>체험 중이라 화면 물표시(사선 글자)는 꺼 둡니다 — 체험이 끝나면 자동으로 켜집니다.{' '}
            <button type="button" className="font-medium text-brand-700 underline" onClick={() => run(() => api(`/api/platform/tenants/${id}/capture`, { method: 'PUT', body: { on: true } }), '체험 중에도 물표시를 켰습니다')} data-testid="company-capture-trial-on">체험 중에도 켜기</button></>}
        </p>
      )}
    </div>
  );
}

/** #1181 상업화 마감 4번 · #1175: 회사별 기능 켜기(기본값 = 지금 동작, 바꾼 것만 표시) · 회사별 베타 기능(beta:이름) — 바꿀 때마다 감사 기록 */
function FeatureBox({ id }: { id: string }) {
  const f = useApi<{ features: { key: string; label: string; desc: string; customer: boolean; on: boolean; def: boolean; changed: boolean; by: string | null; at: string | null }[] }>(`/api/platform/tenants/${id}/features`);
  const [beta, setBeta] = useState('');
  const put = async (key: string, on: boolean | null, ok: string) => { try { await api(`/api/platform/tenants/${id}/features`, { method: 'PUT', body: { key, on } }); toast.ok(ok); f.reload(); } catch (e) { toast.error((e as Error).message); } };
  return (
    <div className="space-y-2 rounded-input border border-line p-3 text-xs" data-testid="company-features">
      <p className="font-medium text-ink">기능 <span className="font-normal text-ink-2">— 이 회사에서 켜고 끄는 기능(기본값은 지금 동작). 고객이 끌 수 있는 기능은 회사 설정에도 보입니다.</span></p>
      <ul className="divide-y divide-line">
        {(f.data?.features ?? []).map((x) => (
          <li key={x.key} className="flex flex-wrap items-center gap-2 py-1.5" data-testid={`company-feature-${x.key}`}>
            <span className="min-w-0 flex-1"><b className="text-ink">{x.label}</b> <span className="text-ink-2">{x.desc}</span>{x.changed && <span className="ml-1 text-ink-3">· 바꿈{x.by ? ` ${x.by}` : ''}{x.at ? ` ${fmtDateTime(x.at)}` : ''}</span>}</span>
            <span className={cx('rounded-full px-2 py-0.5 font-medium', x.on ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-ink-2')} data-testid="company-feature-state">{x.on ? '켬' : '끔'}</span>
            <Button size="sm" variant="secondary" onClick={() => put(x.key, !x.on, `${x.label} ${x.on ? '끔' : '켬'}`)} data-testid="company-feature-toggle">{x.on ? '끄기' : '켜기'}</Button>
            {x.changed && !x.key.startsWith('beta:') && <button type="button" className="text-brand-700 underline" onClick={() => put(x.key, null, `${x.label} 기본값으로`)} data-testid="company-feature-reset">기본값으로</button>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <input className={cx(inputCls, 'h-8 w-48 py-1 text-xs')} value={beta} onChange={(e) => setBeta(e.target.value.replace(/[^a-z0-9_-]/g, '').slice(0, 40))} placeholder="베타 기능 이름(영문 소문자)" data-testid="company-beta-key" />
        <Button size="sm" variant="secondary" disabled={beta.length < 2} onClick={() => { void put(`beta:${beta}`, true, `베타 ${beta} 켬`); setBeta(''); }} data-testid="company-beta-on">베타 켜기</Button>
      </div>
    </div>
  );
}

/** #656 고객사 관리 확장(대표 10/26 00:40) — 담당자·구분·소개 경로, 단계(체험/유료/보류/해지, 직접 정하거나 자동), 할인(다음 결제부터), 연락 기록(다음 연락일) */
function CrmBox({ id, t, stage, contacts, billing, run }: { id: string; t: any; stage: string; contacts: any[]; billing: any; run: (fn: () => Promise<any>, ok: string) => Promise<any> }) {
  const [p, setP] = useState({ contactName: t.contact_name ?? '', contactPhone: t.contact_phone ?? '', contactTitle: t.contact_title ?? '', segment: t.segment ?? 'customer', source: t.source ?? '' });
  const [st, setSt] = useState({ stage: t.lifecycle ?? '', note: t.lifecycle_note ?? '' });
  const [dc, setDc] = useState({ pct: String(billing?.discount_pct ?? 0), until: billing?.discount_until ?? '', note: billing?.discount_note ?? '' });
  const [log, setLog] = useState({ kind: 'call', summary: '', nextAt: '' });
  const today = todayKst();
  const small = cx(inputCls, 'mt-0.5 h-8 py-1 text-xs');
  return (
    <div className="space-y-3 rounded-input border border-line p-3" data-testid="company-crm">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium text-ink-2">고객사 관리</span>
        <span className={cx('rounded-full px-2 py-0.5', STAGE_CLS[stage] ?? 'bg-slate-100 text-ink-2')} data-testid="company-stage-badge">{STAGE[stage] ?? stage}{t.lifecycle ? ' · 직접 정함' : ' · 자동'}</span>
        {t.segment === 'partner' && <span className="rounded-full bg-violet-50 px-2 py-0.5 text-violet-800">설계 파트너 체험단</span>}
        {t.lifecycle_note && <span className="text-ink-3">{t.lifecycle_note}</span>}
      </div>
      <div className="grid gap-2 sm:grid-cols-5">
        <label className="text-xs">담당자 이름<input className={small} value={p.contactName} onChange={(e) => setP({ ...p, contactName: e.target.value })} placeholder="비우면 대표" maxLength={50} data-testid="company-contact-name" /></label>
        <label className="text-xs">연락처<input className={small} value={p.contactPhone} onChange={(e) => setP({ ...p, contactPhone: e.target.value })} placeholder="010-0000-0000" maxLength={30} data-testid="company-contact-phone" /></label>
        <label className="text-xs">직책<input className={small} value={p.contactTitle} onChange={(e) => setP({ ...p, contactTitle: e.target.value })} maxLength={30} data-testid="company-contact-title" /></label>
        <label className="text-xs">구분<select className={small} value={p.segment} onChange={(e) => setP({ ...p, segment: e.target.value })} data-testid="company-segment"><option value="customer">일반 고객</option><option value="partner">설계 파트너 체험단</option></select></label>
        <label className="text-xs">소개 경로<input className={small} value={p.source} onChange={(e) => setP({ ...p, source: e.target.value })} placeholder="지인·하이링크 고객·문의·광고" maxLength={100} data-testid="company-source" /></label>
      </div>
      <div className="flex justify-end"><Button size="sm" variant="secondary" data-testid="company-profile-save" onClick={() => run(() => api(`/api/platform/tenants/${id}/profile`, { method: 'PUT', body: { contactName: p.contactName, contactPhone: p.contactPhone, contactTitle: p.contactTitle, segment: p.segment || 'customer', source: p.source } }), '담당자 정보를 저장했습니다')}>담당자 저장</Button></div>
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label>단계<select className={cx(small, 'w-auto')} value={st.stage} onChange={(e) => setSt({ ...st, stage: e.target.value })} data-testid="company-stage"><option value="">자동(구독 상태 따라)</option>{Object.entries(STAGE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="min-w-[200px] flex-1">사유<input className={small} value={st.note} onChange={(e) => setSt({ ...st, note: e.target.value })} placeholder="예: 11월 결제 협의 중" maxLength={300} data-testid="company-stage-note" /></label>
        <Button size="sm" variant="secondary" data-testid="company-stage-save" onClick={() => run(() => api(`/api/platform/tenants/${id}/lifecycle`, { method: 'PUT', body: { stage: st.stage || null, note: st.note || undefined } }), st.stage ? `단계를 '${STAGE[st.stage]}'로 정했습니다` : '단계를 자동으로 돌렸습니다')}>단계 저장</Button>
      </div>
      <div className="flex flex-wrap items-end gap-2 text-xs" data-testid="company-discount">
        <label>할인(%)<input type="number" min={0} max={100} className={cx(small, 'w-20')} value={dc.pct} onChange={(e) => setDc({ ...dc, pct: e.target.value })} data-testid="company-discount-pct" /></label>
        <label>기한(비우면 계속)<input type="date" className={cx(small, 'w-auto')} value={dc.until} onChange={(e) => setDc({ ...dc, until: e.target.value })} data-testid="company-discount-until" /></label>
        <label className="min-w-[160px] flex-1">사유<input className={small} value={dc.note} onChange={(e) => setDc({ ...dc, note: e.target.value })} placeholder="예: 설계 파트너 3개월 30%" maxLength={200} data-testid="company-discount-note" /></label>
        <Button size="sm" variant="secondary" data-testid="company-discount-save" onClick={() => run(() => api(`/api/platform/tenants/${id}/discount`, { method: 'PUT', body: { pct: Number(dc.pct) || 0, until: dc.until || null, note: dc.note || null } }), Number(dc.pct) ? '할인을 걸었습니다 — 다음 결제부터 적용' : '할인을 풀었습니다')}>할인 저장</Button>
        {billing?.discountApplied ? <span className="text-emerald-700" data-testid="company-discount-now">지금 {billing.discountApplied}% 적용 중{billing.billing_cycle ? ` · 다음 결제 ${Number(billing.expectedThisMonth ?? 0).toLocaleString('ko-KR')}원` : ' (정기 결제가 시작되면 반영)'}</span> : null}
      </div>
      <div>
        <p className="mb-1 text-xs font-medium text-ink-2">연락 기록 {contacts.length}건 — 전화·메일·미팅을 남기고 다음 연락일을 적으면 목록과 ‘오늘 볼 것’에 뜹니다</p>
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <label>종류<select className={cx(small, 'w-auto')} value={log.kind} onChange={(e) => setLog({ ...log, kind: e.target.value })} data-testid="company-log-kind">{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="min-w-[200px] flex-1">내용<input className={small} value={log.summary} onChange={(e) => setLog({ ...log, summary: e.target.value })} placeholder="예: 대표와 통화 — 11/3 데모 약속" maxLength={1000} data-testid="company-log-summary" /></label>
          <label>다음 연락<input type="date" className={cx(small, 'w-auto')} value={log.nextAt} onChange={(e) => setLog({ ...log, nextAt: e.target.value })} data-testid="company-log-next" /></label>
          <Button size="sm" data-testid="company-log-add" disabled={!log.summary.trim()} onClick={async () => { const r = await run(() => api(`/api/platform/tenants/${id}/contacts`, { body: { kind: log.kind, summary: log.summary, nextAt: log.nextAt || null } }), '연락 기록을 남겼습니다'); if (r) setLog({ ...log, summary: '', nextAt: '' }); }}>기록</Button>
        </div>
        <ul className="mt-2 max-h-48 divide-y divide-line overflow-y-auto rounded-input border border-line text-xs" data-testid="company-logs">
          {contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 px-2 py-1" data-log={c.id}>
              <span className="shrink-0 text-ink-3">{fmtDateTime(c.at)}</span><span className="shrink-0 rounded-full bg-slate-100 px-1.5">{KIND_LABEL[c.kind] ?? c.kind}</span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap">{c.summary}</span>
              {c.next_at && <span className={cx('shrink-0', c.next_at <= today ? 'font-medium text-red-600' : 'text-ink-3')}>다음 {c.next_at}</span>}
              {c.by_name && <span className="shrink-0 text-ink-3">{c.by_name}</span>}
              <button type="button" className="text-ink-3 hover:text-red-600" aria-label="기록 지우기" data-testid={`company-log-delete-${c.id}`} onClick={() => confirm('이 연락 기록을 지울까요?') && run(() => api(`/api/platform/tenants/${id}/contacts/${c.id}`, { method: 'DELETE' }), '지웠습니다')}><Trash2 className="size-3.5" /></button>
            </li>
          ))}
          {!contacts.length && <li className="px-2 py-2 text-ink-3">아직 기록이 없습니다</li>}
        </ul>
      </div>
    </div>
  );
}
