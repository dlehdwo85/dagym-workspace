'use client';
import { dtf } from '@/lib/dtf';
import { useState } from 'react';
import Link from 'next/link';
import { api, useApi } from '@/components/client';
import { Button, ErrorBox, Field, Skeleton, cx, fmtDateTime, inputCls, toast } from '@/components/ui';
import { useSalesTerms, useTerms } from '@/components/session';
import { PortalApplyLink, portalService } from './PortalApply';

type Src = { label: string; ok: boolean; calls: number; received: number; kept: number; total?: number; keys?: string[]; error?: string; note?: string; sent?: string; head?: string };
type Run = { id: number; slug: string; trigger: string; started_at: string; finished_at: string | null; status: string; inserted: number; updated: number; unchanged: number; errors: number; summary: string | null; error_log: string | null; detail?: { sources?: Record<string, Src> } | null };
export type CollectorAlert = { slug: string; source: string | null; label: string; lastOkAt: string | null; failStreak: number; reason: string; error: string | null; todo: string; action: string; service: string | null; link: string | null };
type C = { slug: string; label: string; hourKst: number; againKst?: number | number[] | null; hours?: number[]; source: string | null; bid: boolean; support?: boolean; needs: { key: string; present: boolean }[]; globalEnabled: boolean; enabled: boolean; lastRunAt: string | null; lastStatus: string | null; last: Run | null;
  /** #602 고객사에게만: 연결 상태 3가지 + 방법(키 이름·원천 주소·오류 원인 대신) */ state?: 'connected' | 'disconnected' | 'apply_needed' | 'off' | null; how?: string | null };
type Data = { full?: boolean; canEdit: boolean; platformAdmin: boolean; counts: Record<string, number>; collectors: C[]; runs: Run[]; alerts?: CollectorAlert[] };
const ST: Record<string, [string, string]> = { success: ['성공', 'bg-emerald-50 text-emerald-800'], partial: ['일부', 'bg-amber-50 text-amber-800'], failed: ['실패', 'bg-red-50 text-red-800'], running: ['실행 중', 'bg-blue-50 text-blue-800'], skipped: ['건너뜀', 'bg-slate-100 text-ink-3'] };
// #602 고객사 화면: 결과는 '받음/못 받음'으로(원인 없음), 연결 상태는 연결됨·신청 필요·연결 안 됨·잠시 중단
const ST_CUST: Record<string, [string, string]> = { success: ['받음', 'bg-emerald-50 text-emerald-800'], partial: ['일부 받음', 'bg-amber-50 text-amber-800'], failed: ['못 받음', 'bg-red-50 text-red-800'], running: ['받는 중', 'bg-blue-50 text-blue-800'], skipped: ['건너뜀', 'bg-slate-100 text-ink-3'] };
const STATE: Record<NonNullable<C['state']>, [string, string]> = { connected: ['연결됨', 'bg-emerald-50 text-emerald-800'], disconnected: ['연결 안 됨', 'bg-red-50 text-red-800'], apply_needed: ['신청 필요', 'bg-amber-50 text-amber-800'], off: ['잠시 중단', 'bg-slate-100 text-ink-3'] };
const SIDO = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];
const csv = (s: string) => s.split(/[,，]/).map((x) => x.trim()).filter(Boolean);

/** 대표 10/21 08:45 ①: 자동 수집(수집기 12개) — 켜기/끄기·마지막 실행·오류·[지금 수집](관리자) */
export function Collectors() {
  const { data, error, reload } = useApi<Data>('/api/sales/collectors');
  const [busy, setBusy] = useState<string | null>(null); const [open, setOpen] = useState<string | null>(null);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton rows={4} />;
  async function toggle(c: C, scope: 'tenant' | 'global') { try { await api('/api/sales/collectors', { method: 'PUT', body: { slug: c.slug, enabled: scope === 'tenant' ? !c.enabled : !c.globalEnabled, scope } }); reload(); } catch (e: any) { toast.error(e.message); } }
  async function run(c: C, full = false) { setBusy(c.slug); try { const r = await api<any>(`/api/sales/collectors/${c.slug}/run`, { body: full ? { full: true } : {} }); toast[r.status === 'failed' ? 'error' : 'ok'](`${c.label}: ${r.summary ?? r.status}`); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(null); } }
  const total = Object.values(data.counts).reduce((a, b) => a + b, 0);
  return (
    <section id="collectors" className="scroll-mt-16 rounded-card border border-line bg-white p-4 shadow-card" data-testid="sales-collectors">
      {!!data.alerts?.length && <CollectorAlerts alerts={data.alerts} />}
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-semibold">자동 수집(수집기 {data.collectors.length}개)</h2><span className="text-xs text-ink-2">공고 {total.toLocaleString('ko-KR')}건 보유 · 매일 KST 06~08시 순서대로 하루 한 번(지원사업은 08·14시 두 번)</span></div>
      <p className="mt-1 text-xs text-ink-2">영업관리에서 옮겨 온 수집기입니다. 끄면 이 회사의 당일 다이제스트·오늘 새 공고에서 그 출처가 빠집니다(수집 자체는 공용). {data.full === false ? '연결 상태는 연결됨 · 신청 필요 · 연결 안 됨으로 표시되고, 신청이 필요한 원천은 [방법 보기]에 순서가 있습니다.' : '필요한 키가 없는 수집기는 “키 필요”로 표시됩니다.'}</p>
      <ul className="mt-2 divide-y divide-line text-sm">{data.collectors.map((c) => { const st = c.last ? (data.full === false ? ST_CUST : ST)[c.last.status] ?? [c.last.status, 'bg-slate-100'] : null; const missing = c.needs.filter((n) => !n.present && !/선택/.test(n.key)); return (
        <li key={c.slug} className="py-2" data-testid="sales-collector" data-slug={c.slug} data-enabled={c.enabled} data-state={c.state ?? undefined}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{c.label}</span>
            <span className={cx('rounded-full px-2 py-0.5 text-[12px]', c.bid ? 'bg-violet-50 text-violet-800' : c.support ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-ink-2')}>{c.bid ? '입찰·공고' : c.support ? '지원사업' : '영업 DB'}</span>
            {c.state && <span className={cx('rounded-full px-2 py-0.5 text-[12px] font-medium', STATE[c.state][1])} data-testid="sales-collector-state">{STATE[c.state][0]}</span>}
            {st && <span className={cx('rounded-full px-2 py-0.5 text-[12px] font-medium', st[1])} data-testid="sales-collector-status">{st[0]}</span>}
            {missing.length > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[12px] text-amber-800">키 필요: {missing.map((m) => m.key).join(', ')}</span>}
            {!c.globalEnabled && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[12px] text-ink-3">플랫폼에서 꺼짐</span>}
            <span className="text-xs text-ink-3">{(c.hours ?? [c.hourKst]).map((h) => `${String(h).padStart(2, '0')}:00`).join('·')} · {c.lastRunAt ? `마지막 ${fmtDateTime(c.lastRunAt)}` : '아직 안 돌음'}</span>
            <span className="ml-auto flex items-center gap-1.5">
              {data.canEdit && <Button size="sm" variant="secondary" onClick={() => run(c)} disabled={busy === c.slug || !c.globalEnabled} data-testid="sales-collector-run">{busy === c.slug ? '수집 중…' : '지금 수집'}</Button>}
              {data.canEdit && c.bid && <Button size="sm" variant="secondary" onClick={() => run(c, true)} disabled={busy === c.slug || !c.globalEnabled} title="놓친 공고 채우기 — 최근 14일을 다시 받습니다(최대 2분쯤 걸립니다)" data-testid="sales-collector-run-full">14일 다시 받기</Button>}
              {data.canEdit && <label className={cx('inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium', c.enabled ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-3')}><input type="checkbox" className="size-4 accent-brand-600" checked={c.enabled} onChange={() => toggle(c, 'tenant')} aria-label={`${c.label} 사용`} data-testid="sales-collector-toggle" />{c.enabled ? '사용 중' : '사용 안 함'}</label>}
              {data.platformAdmin && <button type="button" className="text-[12px] underline text-ink-3" onClick={() => toggle(c, 'global')}>{c.globalEnabled ? '플랫폼 끄기' : '플랫폼 켜기'}</button>}
            </span>
          </div>
          {c.how && <details className="mt-0.5 text-xs text-ink-2"><summary className="cursor-pointer font-medium text-amber-800">방법 보기</summary><p className="mt-0.5" data-testid="sales-collector-how">{c.how}</p></details>}
          {/* 12/18 대표 '어지러운 정리'(12/16 정리 표: 데이터 설정의 서비스·주소·내부 상세): 원천 주소·실행 요약·원천별 줄·오류는 접힌 '진단 정보' 안 */}
          <details className="mt-0.5 text-xs" data-testid="sales-collector-diag"><summary className="cursor-pointer text-ink-3">진단 정보</summary>
          {c.source && <p className="mt-0.5 text-xs text-ink-3">{c.source}</p>}
          {c.last?.summary && <p className={cx('mt-0.5 text-xs', portalService(c.last.summary) ? 'text-amber-900' : 'text-ink-2')} data-testid="sales-collector-summary">{c.last.summary}<PortalApplyLink summary={c.last.summary} /></p>}
          {/* #522 원천별: 받은 줄·관련(저장) 줄·첫 줄 칸 이름(값 없이) — [지금 수집] 뒤 바로 확인 */}
          {c.last?.detail?.sources && <ul className="mt-0.5 space-y-0.5 text-[12px] text-ink-2" data-testid="sales-collector-sources">{Object.entries(c.last.detail.sources).map(([k, v]) => (
            <li key={k} className={cx(!v.ok && 'text-red-700')} data-source={k}><b className="font-medium">{v.label}</b>: {v.ok ? `받음 ${v.received.toLocaleString('ko-KR')}줄${v.total && v.total !== v.received ? `(전체 ${v.total.toLocaleString('ko-KR')})` : ''} · 관련 ${v.kept}` : `실패 — ${v.error ?? '오류'}`}{v.note ? ` · ${v.note}` : ''}
              {v.keys?.length ? <details className="text-ink-3"><summary className="cursor-pointer">첫 줄 칸 이름 {v.keys.length}개(값 없이)</summary><p className="break-all" data-testid="sales-collector-keys">{v.keys.join(', ')}</p></details> : null}
              {!v.ok && (v.sent || v.head) ? <details className="text-ink-3"><summary className="cursor-pointer">보낸 주소·응답 앞부분(키는 ***)</summary><p className="break-all font-mono" data-testid="sales-collector-sent">{v.sent}</p>{v.head && <pre className="whitespace-pre-wrap break-all font-mono" data-testid="sales-collector-head">{v.head}</pre>}</details> : null}</li>))}</ul>}
          {c.last?.error_log && <details className="mt-0.5 text-xs text-red-700"><summary className="cursor-pointer">오류 {c.last.errors}건</summary><pre className="whitespace-pre-wrap break-all">{c.last.error_log}</pre></details>}
          </details>
        </li>); })}</ul>
      {data.full !== false && <details className="mt-2 text-xs" open={open === 'runs'} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open ? 'runs' : null)}><summary className="cursor-pointer text-ink-2">최근 실행 {data.runs.length}건</summary>
        <ul className="mt-1 space-y-0.5" data-testid="sales-collector-runs">{data.runs.map((r) => <li key={r.id} className="text-ink-2">{fmtDateTime(r.started_at)} · {r.slug} · {ST[r.status]?.[0] ?? r.status} · 신규 {r.inserted} 갱신 {r.updated} 변화없음 {r.unchanged}{r.errors ? ` 오류 ${r.errors}` : ''} · {r.trigger === 'manual' ? '수동' : r.trigger === 'retry' ? '다시 시도(14일)' : '자동'}</li>)}</ul></details>}
    </section>
  );
}

type Prefs = { keywords: string[]; excludes: string[]; regions: string[]; issuers: string[]; item_codes: string[]; amount_min: number | null; amount_max: number | null; digest_enabled: boolean; digest_hour: number; digest_mail: boolean; digest_to: string[];
  digest_emails: string[]; digest_from_name: string | null; digest_reply_to: string | null; quals?: { sport1?: number | null; sport2?: number | null; capitalEok?: number | null } };
type MailRoute = { channel: 'email:workin' | 'email:smtp' | null; smtpFrom: string | null; fallback: 'resend' | 'dev' | null; fromName: string; replyTo: string | null };
type PD = { prefs: Prefs; people: { id: string; name: string; email: string; role: string }[]; last: { day: string; counts: any; items: any[]; mailed: number; notified: number; created_at: string } | null; canEdit: boolean; mail?: MailRoute };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const kstHourNow = () => Number(dtf('en-US', { timeZone: 'Asia/Seoul', hour: 'numeric', hour12: false }).format(new Date())) % 24;
const kstToday = () => dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const VIA: Record<string, string> = { 'email:smtp': '회사 메일 계정', 'email:workin': '워크인 발송', sent: '워크인 기본 발송', dev: '개발 모드' };
/** #509 d: 당일 메일이 어느 길로 나가는지 — 회사 SMTP 면 회사 메일함엔 보낸메일함에만 남는다는 안내 */
function MailRouteNote({ m }: { m: MailRoute }) {
  const [cls, text] = m.channel === 'email:workin' ? ['border-emerald-200 bg-emerald-50 text-emerald-900', '워크인 발송으로 보냅니다 — 받는 사람의 받은메일함으로 갑니다.']
    : m.channel === 'email:smtp' ? ['border-amber-200 bg-amber-50 text-amber-900', `회사 메일 계정(${m.smtpFrom ?? ''})으로 보냅니다. 회사 메일 계정으로 보내면 회사 메일함에는 보낸메일함에만 남습니다 — 워크인 발송을 켜면 받은메일함으로 옵니다. 보내는 회사 주소는 받는 사람에서 뺍니다.`]
    : m.fallback === 'resend' ? ['border-emerald-200 bg-emerald-50 text-emerald-900', '워크인 기본 발송으로 보냅니다 — 받는 사람의 받은메일함으로 갑니다.']
    : ['border-line bg-white text-ink-2', m.fallback === 'dev' ? '메일 발송이 아직 설정되지 않았습니다(개발 모드) — 지금은 워크인 알림·앱 푸시로만 갑니다.' : '메일 보낼 길이 없습니다 — 관리 › 메일 계정을 연결하거나 워크인 발송이 켜져야 합니다. 지금은 워크인 알림·앱 푸시로만 갑니다.'];
  return <p className={cx('mt-2 rounded-input border px-2.5 py-1.5 text-xs', cls)} data-testid="prefs-mail-route" data-channel={m.channel ?? m.fallback ?? 'none'}>{text}</p>;
}
/** 대표 10/21 08:45 ②③: 맞춤 설정(21라인 관심검색어·제외어·지역·발주처·물품 코드·금액) + 당일 다이제스트(시각·메일·받는 사람·지금 보내기) */
export function BidPrefs() {
  const base = useTerms().base; // 410차 P2: 발주처·코드 예시는 회사별
  const T = useSalesTerms(); // #408 업종 템플릿 예시 검색어
  const { data, error, reload } = useApi<PD>('/api/sales/digest/prefs');
  const [f, setF] = useState<Record<string, string> | null>(null); const [busy, setBusy] = useState(false); const [addr, setAddr] = useState('');
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton rows={4} />;
  const p = data.prefs; const emails = p.digest_emails ?? [];
  const form = f ?? { keywords: p.keywords.join(', '), excludes: p.excludes.join(', '), issuers: p.issuers.join(', '), item_codes: p.item_codes.join(', '), amount_min: p.amount_min == null ? '' : String(p.amount_min), amount_max: p.amount_max == null ? '' : String(p.amount_max), digest_hour: String(p.digest_hour),
    from_name: p.digest_from_name ?? '', reply_to: p.digest_reply_to ?? '', q_sport1: p.quals?.sport1 == null ? '' : String(p.quals.sport1), q_sport2: p.quals?.sport2 == null ? '' : String(p.quals.sport2), q_capital: p.quals?.capitalEok == null ? '' : String(p.quals.capitalEok) };
  const set = (k: string, v: string) => setF({ ...form, [k]: v });
  async function save(extra: Record<string, unknown> = {}) {
    setBusy(true);
    try { await api('/api/sales/digest/prefs', { method: 'PUT', body: { keywords: csv(form.keywords), excludes: csv(form.excludes), issuers: csv(form.issuers), itemCodes: csv(form.item_codes), amountMin: form.amount_min ? Number(form.amount_min) : null, amountMax: form.amount_max ? Number(form.amount_max) : null, digestHour: Number(form.digest_hour),
      digestFromName: form.from_name.trim() || null, digestReplyTo: form.reply_to.trim(), quals: { sport1: form.q_sport1 ? Number(form.q_sport1) : null, sport2: form.q_sport2 ? Number(form.q_sport2) : null, capitalEok: form.q_capital ? Number(form.q_capital) : null }, ...extra } }); toast.ok('저장했습니다'); setF(null); reload(); return true; }
    catch (e: any) { toast.error(e.message); return false; } finally { setBusy(false); }
  }
  // #509 b: 직원 말고 메일 주소 직접(회사 메일 등) — 최대 5개, 형식 확인
  async function addEmail() {
    const v = addr.trim().toLowerCase(); if (!v) return;
    if (!EMAIL_RE.test(v)) { toast.error('메일 주소 형식이 아닙니다(예: name@company.co.kr)'); return; }
    if (emails.includes(v)) { toast.info('이미 넣은 주소입니다'); setAddr(''); return; }
    if (emails.length >= 5) { toast.error('메일 주소는 5개까지 넣을 수 있습니다'); return; }
    if (await save({ digestEmails: [...emails, v] })) setAddr('');
  }
  // 215차(#530): 정기 시각 전(새벽)에는 시험 발송(누른 사람에게만 · 정기 메일은 그대로) — 예전엔 그날 정기 메일이 '이미 보냄'으로 건너뛰었음
  const hh = String(p.digest_hour).padStart(2, '0');
  const early = p.digest_enabled && kstHourNow() < p.digest_hour && data.last?.day !== kstToday();
  async function sendNow() { setBusy(true); try { const r = await api<any>('/api/sales/digest/send', { body: {} });
    if (r.test) toast.ok(`시험 발송 — 나에게 메일 ${r.mailed}통 · 오늘 ${hh}:00 정기 메일은 그대로 갑니다`);
    else toast.ok(`오늘 다이제스트 ${r.counts?.total ?? 0}건 — 메일 ${r.mailed} · 알림 ${r.notified}`); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); } }
  const toggleRegion = (s: string) => save({ regions: p.regions.includes(s) ? p.regions.filter((x) => x !== s) : [...p.regions, s] });
  const togglePerson = (id: string) => save({ digestTo: p.digest_to.includes(id) ? p.digest_to.filter((x) => x !== id) : [...p.digest_to, id] });
  return (
    <section className="rounded-card border border-[#BFDBFE] bg-brand-50/50 p-4" data-testid="sales-bid-prefs">
      <h2 className="text-sm font-semibold text-brand-600">맞춤 공고 설정 · 당일 다이제스트</h2>
      <p className="mt-1 text-xs text-ink-2">21라인 맞춤메일처럼 — 매일 정한 시각에 그날 새로 들어온 공고 중 관심 사업·관심 검색어에 맞는 것을 메일·알림·앱 푸시와 영업 홈 “오늘 새 공고”로 보냅니다. 정정·취소 공고는 따로 표시.</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <Field label="관심 검색어(쉼표)"><input className={inputCls} value={form.keywords} onChange={(e) => set('keywords', e.target.value)} placeholder={T.examples.keywords} disabled={!data.canEdit} data-testid="prefs-keywords" /></Field>
        <Field label="제외 검색어(쉼표)"><input className={inputCls} value={form.excludes} onChange={(e) => set('excludes', e.target.value)} placeholder={T.examples.excludes} disabled={!data.canEdit} data-testid="prefs-excludes" /></Field>
        <Field label="관심 발주처(쉼표, 비우면 전체)"><input className={inputCls} value={form.issuers} onChange={(e) => set('issuers', e.target.value)} placeholder={base ? 'LH, 시설관리공단' : '예: 조달청, ○○시청'} disabled={!data.canEdit} /></Field>
        <Field label="물품·업종 코드(쉼표, 비우면 전체)"><input className={inputCls} value={form.item_codes} onChange={(e) => set('item_codes', e.target.value)} placeholder={base ? '예: 1156, 위탁용역' : '예: 물품 분류 번호, 용역'} disabled={!data.canEdit} /></Field>
        <Field label="추정가격 최소(원)"><input className={inputCls} inputMode="numeric" value={form.amount_min} onChange={(e) => set('amount_min', e.target.value.replace(/\D/g, ''))} disabled={!data.canEdit} /></Field>
        <Field label="추정가격 최대(원)"><input className={inputCls} inputMode="numeric" value={form.amount_max} onChange={(e) => set('amount_max', e.target.value.replace(/\D/g, ''))} disabled={!data.canEdit} /></Field>
      </div>
      {/* 대표 11/27(로컬): 회사 자격 표 — 공고 참가자격과 대조해 카드에 '자격 부족' 표시(숨기지 않음). 빈 칸 = 모름(대조 안 함) */}
      <p className="mt-3 text-xs font-medium text-ink">우리 회사 자격 <span className="font-normal text-ink-2">— 공고 참가자격과 대조해 모자라면 카드에 ‘자격 부족’으로 표시합니다(공고는 그대로 보임). 모르면 비워 두세요.</span></p>
      <div className="mt-1 grid gap-2 sm:grid-cols-3" data-testid="prefs-quals">
        <Field label="생활스포츠지도사 1급(명)"><input className={inputCls} inputMode="numeric" value={form.q_sport1} onChange={(e) => set('q_sport1', e.target.value.replace(/\D/g, ''))} placeholder="모름" disabled={!data.canEdit} data-testid="prefs-q-sport1" /></Field>
        <Field label="생활스포츠지도사 2급(명)"><input className={inputCls} inputMode="numeric" value={form.q_sport2} onChange={(e) => set('q_sport2', e.target.value.replace(/\D/g, ''))} placeholder="모름" disabled={!data.canEdit} data-testid="prefs-q-sport2" /></Field>
        <Field label="자본금(억 원)"><input className={inputCls} inputMode="decimal" value={form.q_capital} onChange={(e) => set('q_capital', e.target.value.replace(/[^\d.]/g, ''))} placeholder="모름" disabled={!data.canEdit} data-testid="prefs-q-capital" /></Field>
      </div>
      <KwSuggest onApplied={() => { setF(null); reload(); }} />
      <div className="mt-2 flex flex-wrap gap-1 text-xs" data-testid="prefs-regions">{SIDO.map((s) => <button key={s} type="button" disabled={!data.canEdit} onClick={() => toggleRegion(s)} className={cx('rounded-full border px-2 py-0.5', p.regions.includes(s) ? 'border-brand-600 bg-white font-semibold text-brand-600' : 'border-line bg-white text-ink-2')}>{s}</button>)}<span className="self-center text-ink-3">{p.regions.length ? '' : '지역 제한 없음(전국)'}</span></div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">다이제스트</span>
        {data.canEdit && <label className="inline-flex items-center gap-1.5 text-xs"><input type="checkbox" className="size-4 accent-brand-600" checked={p.digest_enabled} onChange={() => save({ digestEnabled: !p.digest_enabled })} data-testid="prefs-digest-enabled" />매일 보내기</label>}
        <label className="inline-flex items-center gap-1 whitespace-nowrap text-xs">시각 <select className={cx(inputCls, 'h-8 w-auto py-0 text-xs')} value={form.digest_hour} onChange={(e) => set('digest_hour', e.target.value)} disabled={!data.canEdit} data-testid="prefs-digest-hour">{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h.toString().padStart(2, '0')}:00</option>)}</select></label>
        {data.canEdit && <label className="inline-flex items-center gap-1.5 text-xs"><input type="checkbox" className="size-4 accent-brand-600" checked={p.digest_mail} onChange={() => save({ digestMail: !p.digest_mail })} />메일도 보내기</label>}
        <span className="ml-auto flex gap-1.5">{data.canEdit && <Button size="sm" onClick={() => save()} disabled={busy} data-testid="prefs-save">저장</Button>}{data.canEdit && <Button size="sm" variant="secondary" onClick={sendNow} disabled={busy} title={early ? `정기 시각(${hh}:00) 전이라 나에게만 시험으로 보냅니다 — 정기 메일은 그대로 갑니다` : undefined} data-testid="prefs-send-now">{early ? '나에게 시험 발송' : '지금 보내기'}</Button>}</span>
      </div>
      <div className="mt-2 text-xs"><span className="text-ink-2">받는 사람(비우면 대표·관리자): </span>{data.people.map((u) => <button key={u.id} type="button" disabled={!data.canEdit} onClick={() => togglePerson(u.id)} className={cx('mr-1 rounded-full border px-2 py-0.5', p.digest_to.includes(u.id) ? 'border-brand-600 bg-white font-semibold text-brand-600' : 'border-line bg-white text-ink-2')}>{u.name}</button>)}</div>
      {data.canEdit && <div className="mt-2 flex flex-wrap items-center gap-1 text-xs" data-testid="prefs-emails">{/* 12/21 GPT 검수: 받는 메일 주소는 관리자만(서버도 관리자 아니면 안 내려보냄) */}<span className="text-ink-2">메일 주소 직접 추가({emails.length}/5): </span>
        {emails.map((e) => <span key={e} className="inline-flex max-w-full items-center gap-1 rounded-full border border-brand-600 bg-white px-2 py-0.5 font-semibold text-brand-600" data-testid="prefs-email-chip"><span className="truncate">{e}</span>{data.canEdit && <button type="button" onClick={() => save({ digestEmails: emails.filter((x) => x !== e) })} disabled={busy} className="text-ink-3 hover:text-red-600" aria-label={`${e} 빼기`}>×</button>}</span>)}
        {data.canEdit && emails.length < 5 && <span className="inline-flex items-center gap-1"><input className={cx(inputCls, 'h-8 w-56 max-w-full py-0 text-xs')} type="email" inputMode="email" value={addr} onChange={(e) => setAddr(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addEmail(); } }} placeholder="회사 메일 주소(예: name@company.co.kr)" data-testid="prefs-email-input" />
          <Button size="sm" variant="secondary" onClick={addEmail} disabled={busy || !addr.trim()} data-testid="prefs-email-add">추가</Button></span>}</div>}
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <Field label="보낸 사람 이름(비우면 회사 이름 + 영업실)"><input className={inputCls} value={form.from_name} onChange={(e) => set('from_name', e.target.value)} placeholder={data.mail?.fromName} maxLength={60} disabled={!data.canEdit} data-testid="prefs-from-name" /></Field>
        <Field label="답장 받을 주소(비우면 회사 메일 계정)"><input className={inputCls} type="email" inputMode="email" value={form.reply_to} onChange={(e) => set('reply_to', e.target.value)} placeholder={data.mail?.smtpFrom ?? 'name@company.co.kr'} disabled={!data.canEdit} data-testid="prefs-reply-to" /></Field>
      </div>
      {data.mail && <MailRouteNote m={data.mail} />}
      <p className="mt-2 text-xs"><a href="/api/sales/digest?preview=html" target="_blank" rel="noopener noreferrer" className="font-medium text-brand-600 underline" data-testid="prefs-preview">오늘 메일 미리보기</a><span className="text-ink-3"> — 지금 보내면 이렇게 갑니다(보내지 않음)</span></p>
      {data.last && <p className="mt-2 text-xs text-ink-2" data-testid="prefs-last-digest">마지막 다이제스트 {data.last.day}: 새 공고 {data.last.counts?.new ?? 0}{data.last.counts?.now != null ? `(즉시 검토 ${data.last.counts.now} · 검토 ${data.last.counts.review ?? 0})` : ''} · 정정 {data.last.counts?.amend ?? 0} · 취소 {data.last.counts?.cancel ?? 0}{data.last.counts?.soon ? ` · 마감 임박 ${data.last.counts.soon}` : ''} · 메일 {data.last.mailed}{data.last.counts?.mailVia ? <span className="text-ink-3"> ({VIA[String(data.last.counts.mailVia)] ?? String(data.last.counts.mailVia)})</span> : null}{data.last.counts?.mailError && <span className="text-red-600" title={String(data.last.counts.mailError)}> (메일 실패: {String(data.last.counts.mailError).slice(0, 60)})</span>} · 알림 {data.last.notified}</p>}
    </section>
  );
}

type KwItem = { word: string; why: string; pos: number; neg: number; more: number; hidden: number; risky?: boolean };
type KwSug = { at: string; via: 'ai' | 'rules'; add: KwItem[]; exclude: KwItem[]; remove: KwItem[]; missed: { id: string; title: string; word: string }[]; base: { pos: number; neg: number; pool: number } };
const KW_KIND: [keyof Pick<KwSug, 'add' | 'exclude' | 'remove'>, string][] = [['add', '넣을 관심 검색어'], ['exclude', '넣을 제외어'], ['remove', '뺄 관심 검색어']];
/** 224차 #457: 관심 검색어·제외어 추천 — 진행한 공고 ↔ 대상 아님 공고 근거와 숫자(서버가 셈) · 고른 것만 반영(관리자) · 월 1회는 AI 없이 놓친 공고 후보 알림 */
function KwSuggest({ onApplied }: { onApplied: () => void }) {
  const { data, reload, setData } = useApi<{ suggestion: KwSug | null; canEdit: boolean }>('/api/sales/kw-suggest');
  const [busy, setBusy] = useState(false); const [picked, setPicked] = useState<Record<string, boolean> | null>(null);
  const s = data?.suggestion ?? null;
  const pk = (kind: string, w: string) => `${kind}:${w}`;
  const chosen = picked ?? Object.fromEntries(s ? KW_KIND.flatMap(([k]) => s[k].filter((x) => !x.risky).map((x) => [pk(k, x.word), true])) : []);
  async function run() { setBusy(true); try { const r = await api<{ suggestion: KwSug; canEdit: boolean }>('/api/sales/kw-suggest', { body: {} }); setData(r); setPicked(null); toast.ok(r.suggestion.via === 'ai' ? 'AI 추천을 만들었습니다' : '추천을 만들었습니다(AI 없이 낱말 세기)'); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); } }
  async function apply() {
    if (!s) return; setBusy(true);
    try { const body = Object.fromEntries(KW_KIND.map(([k]) => [k, s[k].filter((x) => chosen[pk(k, x.word)]).map((x) => x.word)]));
      await api('/api/sales/kw-suggest/apply', { body }); toast.ok('고른 추천을 맞춤 설정에 반영했습니다'); setPicked({}); onApplied(); reload(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  if (!data) return null;
  const any = !!s && KW_KIND.some(([k]) => s[k].length > 0);
  return (
    <div className="mt-3 rounded-input border border-violet-200 bg-white p-3 text-xs" id="kw-suggest" data-testid="kw-suggest">
      <div className="flex flex-wrap items-center gap-2"><b className="text-sm text-violet-800">관심 검색어 추천</b>
        <span className="text-ink-3">진행한 공고와 &apos;대상 아님&apos; 공고를 비교해 넣을·뺄 낱말을 고릅니다 · 매달 1일 놓친 공고 후보도 알려 드립니다</span>
        {data.canEdit && <Button size="sm" variant="secondary" className="ml-auto" onClick={run} disabled={busy} data-testid="kw-run">{busy ? '만드는 중…' : s ? '다시 추천 받기' : '추천 받기'}</Button>}</div>
      {s && <p className="mt-1 text-ink-3" data-testid="kw-base">{fmtDateTime(s.at)} · {s.via === 'ai' ? 'AI 추천' : 'AI 없이 낱말 세기'} · 근거: 진행한 공고 {s.base.pos}건 · 대상 아님 {s.base.neg}건 · 지난 30일 공고 {s.base.pool}건</p>}
      {s && !any && <p className="mt-2 text-ink-2" data-testid="kw-empty">지금 넣거나 뺄 낱말이 없습니다{s.base.pos + s.base.neg < 5 ? ' — 공고를 [검토중]·[대상 아님]으로 더 정리하면 추천이 정확해집니다' : ''}</p>}
      {s && any && <div className="mt-2 grid gap-2 md:grid-cols-3">{KW_KIND.map(([k, label]) => (
        <div key={k}><p className="font-semibold text-ink">{label} <span className="font-normal text-ink-3">{s[k].length}</span></p>
          <ul className="mt-1 space-y-1">{s[k].map((x) => (
            <li key={x.word} className={cx('rounded border px-2 py-1', x.risky ? 'border-amber-300 bg-amber-50' : 'border-line')} data-testid="kw-item" data-kind={k} data-word={x.word}>
              <label className="flex items-start gap-1.5"><input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-violet-600" disabled={!data.canEdit} checked={!!chosen[pk(k, x.word)]} onChange={(e) => setPicked({ ...chosen, [pk(k, x.word)]: e.target.checked })} data-testid="kw-check" />
                <span className="min-w-0"><b className="text-ink">{x.word}</b><span className="block text-ink-2">{x.why}</span>
                  <span className="block text-ink-3">진행 {x.pos} · 대상 아님 {x.neg}{k === 'add' ? ` · 지난 30일 더 보일 공고 ${x.more}` : ` · 지난 30일 가려질 공고 ${x.hidden}`}</span>
                  {x.risky && <span className="block font-medium text-amber-800">진행한 공고 {x.pos}건도 가려집니다 — 확인 뒤 고르세요</span>}</span></label>
            </li>))}{!s[k].length && <li className="text-ink-3">없음</li>}</ul></div>))}</div>}
      {s && s.missed.length > 0 && <details className="mt-2" data-testid="kw-missed"><summary className="cursor-pointer font-medium text-ink">지난 30일 놓친 공고 후보 {s.missed.length}건</summary>
        <ul className="mt-1 space-y-0.5 pl-3 text-ink-2">{s.missed.map((m) => <li key={m.id} className="truncate">· {m.title} <span className="text-ink-3">(&apos;{m.word}&apos;)</span></li>)}</ul></details>}
      {s && any && data.canEdit && <div className="mt-2 flex justify-end"><Button size="sm" onClick={apply} disabled={busy || !Object.values(chosen).some(Boolean)} data-testid="kw-apply">고른 것 반영</Button></div>}
    </div>
  );
}

/** #522 누락 점검 빨간 띠(영업 홈·수집기 칸 공용) */
export function CollectorAlerts({ alerts, link }: { alerts: CollectorAlert[]; link?: boolean }) {
  return (
    <div className="mb-3 rounded-input border border-red-300 bg-red-50 p-3 text-sm text-red-900" role="alert" data-testid="sales-collector-alerts">
      <p className="font-bold">영업 DB 수집 누락 위험 {alerts.length}곳 — 공고를 놓칠 수 있습니다</p>
      <ul className="mt-1 space-y-0.5 text-xs">{alerts.slice(0, 8).map((a) => <li key={`${a.slug}:${a.source ?? ''}`} data-testid="sales-collector-alert" data-action={a.action}>
        {/* #629: 첫 줄은 '할 일' 문장 + [신청 방법]. 연속 실패 수·마지막 성공·오류 원문(영문 코드·HTTP)은 접힘 '자세히' — 고객사에게는 서버가 원문을 아예 안 보낸다(#602) */}
        <b>{a.label}</b> — {a.todo}
        {a.link && <>{' '}<a href={a.link} target="_blank" rel="noreferrer" className="font-semibold underline" data-testid="sales-collector-alert-link">[신청 방법]</a></>}
        {a.error || a.todo !== a.reason
          ? <>{' '}<details className="inline"><summary className="inline cursor-pointer list-none text-red-700/80 underline decoration-dotted" data-testid="sales-collector-alert-more">자세히</summary><span className="ml-1 text-red-800/90" data-testid="sales-collector-alert-detail">{a.reason}{a.lastOkAt ? ` · 마지막 성공 ${fmtDateTime(a.lastOkAt)}` : ''}{a.error ? ` · ${a.error}` : ''}</span></details></>
          : a.lastOkAt ? ` (마지막 성공 ${fmtDateTime(a.lastOkAt)})` : ''}
      </li>)}</ul>
      {link && <Link href="/s/sales/sources#collectors" className="mt-1 inline-block text-xs font-semibold underline">수집기 보기 · [지금 수집]</Link>}
    </div>
  );
}
