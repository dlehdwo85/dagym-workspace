'use client';
import { dtf } from '@/lib/dtf';
import { useTerms } from '@/components/session';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { BrandBriefs } from './BrandBriefs';
import { ScrollX } from './ScrollX';
import { ProposalPeek } from './Ops';
import { newTabClick } from './inPlace';
import { api, useApi } from '@/components/client';
import { Button, ErrorBox, Field, Modal, PendingButton, Skeleton, btnCls, cx, fmtDateTime, inputCls, toast } from '@/components/ui';

const C = 'rgb(var(--brand-600))';
const P_COLOR: Record<string, string> = { naver: '#03C75A', google: '#4285F4', meta: '#1877F2' };
type Acc = { id: string; provider: string; external_id: string; label: string; status: string; last_sync_at: string | null; last_ok_at?: string | null; last_error: string | null; brand: string | null; platform_status?: string | null; platform_label?: string | null };
type Src = 'manual' | 'account' | 'name' | null;
type Camp = { account_id: string; provider: string; label: string; campaign_id: string; campaign_name: string; currency: string; impressions: number; clicks: number; cost: number; conversions: number;
  brand?: string | null; brand_id?: string | null; brand_source?: Src; auto_brand_id?: string | null; auto_source?: Src };
type Balance = { id: string; provider: string; label: string; note?: string | null; balance: number; currency: string; source: 'manual' | 'api'; checked_at: string; pace: number; days: number | null; level: 'ok' | 'warn' | 'action'; link: string; how: string; guard?: boolean; stale?: boolean };
type Item = { provider: string; label: string; brand: string | null; item_id: string; item_name: string; campaign_name: string; adgroup_name: string; currency: string; impressions: number; clicks: number; cost: number; conversions: number };
type Data = { days: number; accounts: Acc[]; balances?: Balance[]; lowBalanceKrw?: number; totals: { impressions: number; clicks: number; cost: number; conversions: number }; campaigns: Camp[]; keywords?: Item[]; creatives?: Item[];
  daily: { day: string; clicks: number; cost: number; conversions: number }[]; providers: { key: string; label: string; ready: boolean }[]; canEdit: boolean; callbacks: { meta: string; google: string; metaPublish?: string } | null };
const n0 = (v: number) => Math.round(v).toLocaleString('ko-KR');
const won = (v: number, cur = 'KRW') => (cur === 'KRW' ? `${n0(v)}원` : `${v.toLocaleString('ko-KR', { maximumFractionDigits: 2 })} ${cur}`);
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(2)}%` : '—');

const NAVER_API_PAGE = 'https://manage.searchad.naver.com/';
/** 3단계 안내 그림(실제 화면 모양을 단순화한 그림 — 실제 캡처로 바꿀 자리: public/guide/naver-ads-{1,2,3}.png) */
function Shot({ step, children }: { step: number; children: React.ReactNode }) {
  return <div className="rounded-input border border-line bg-slate-50 p-2 text-[12px] text-ink-2" aria-hidden data-testid={`naver-shot-${step}`}>{children}</div>;
}
export function NaverForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const brands = useApi<{ brands: { id: string; name: string }[] }>('/api/marketing/brands');
  const [f, setF] = useState({ label: '', customerId: '', apiKey: '', secretKey: '', brandId: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const tried = useRef('');
  async function save(e?: React.FormEvent) {
    e?.preventDefault(); setBusy(true); setErr('');
    tried.current = `${f.customerId}|${f.apiKey}|${f.secretKey}`;
    try { await api('/api/marketing/ads/accounts', { body: { ...f, label: f.label.trim() || '네이버 검색광고', brandId: f.brandId || null } }); toast.ok('확인했습니다 — 연결하고 최근 7일 성과를 불러왔습니다'); onDone(); onClose(); }
    catch (er: any) { setErr(er.message); } finally { setBusy(false); }
  }
  // 대표(10/19): 세 값을 붙여 넣으면 바로 검증(같은 값은 한 번만 시도)
  useEffect(() => {
    const key = `${f.customerId}|${f.apiKey}|${f.secretKey}`;
    if (busy || !/^\d{4,}$/.test(f.customerId) || f.apiKey.length < 10 || f.secretKey.length < 10 || tried.current === key) return;
    const t = setTimeout(() => save(), 500);
    return () => clearTimeout(t);
  }, [f.customerId, f.apiKey, f.secretKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal open onClose={onClose} title="네이버 검색광고 연결">
      <form onSubmit={save} className="grid gap-3 text-sm" data-testid="naver-form">
        <ol className="grid gap-2 text-xs sm:grid-cols-3" data-testid="naver-steps">
          <li className="space-y-1"><b>1. 광고 관리 화면 열기</b><Shot step={1}><span className="font-semibold text-[#03C75A]">NAVER</span> 검색광고 · 로그인 후 오른쪽 위 <b>도구</b></Shot></li>
          <li className="space-y-1"><b>2. API 사용 관리</b><Shot step={2}>도구 ▾ › <b className="text-ink">API 사용 관리</b> › [네이버 검색광고 API 서비스 신청]</Shot></li>
          <li className="space-y-1"><b>3. 세 값 복사</b><Shot step={3}>CUSTOMER_ID · 액세스 라이선스 · 비밀키(보기) → 아래 칸에 붙여 넣기</Shot></li>
        </ol>
        <a href={NAVER_API_PAGE} target="_blank" rel="noopener" className="inline-flex h-9 items-center justify-center rounded-input border border-[#03C75A] px-3 text-sm font-medium text-[#03892f] hover:bg-emerald-50" data-testid="naver-open-api">네이버 광고 API 페이지 열기 ↗</a>
        <Field label="CUSTOMER_ID"><input className={inputCls} value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value.replace(/\D/g, '') })} required inputMode="numeric" data-testid="naver-cid" /></Field>
        <Field label="액세스 라이선스"><input className={inputCls} value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value.trim() })} required autoComplete="off" data-testid="naver-key" /></Field>
        <Field label="비밀키"><input type="password" className={inputCls} value={f.secretKey} onChange={(e) => setF({ ...f, secretKey: e.target.value.trim() })} required autoComplete="new-password" data-testid="naver-secret" /></Field>
        {busy && <p className="text-xs text-ink-2" role="status">네이버에 확인하는 중…</p>}
        {err && <p className="rounded-input bg-red-50 px-3 py-2 text-xs text-red-800" role="alert" data-testid="naver-error">{err}</p>}
        <details className="text-xs"><summary className="cursor-pointer text-ink-2">이름·브랜드(선택)</summary>
          <div className="mt-2 grid gap-2">
            <Field label="이름(예: 본점 검색광고)"><input className={inputCls} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} maxLength={60} data-testid="naver-label" /></Field>
            <Field label="브랜드"><select className={inputCls} value={f.brandId} onChange={(e) => setF({ ...f, brandId: e.target.value })}><option value="">(없음)</option>{(brands.data?.brands ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          </div></details>
        <p className="text-[12px] text-ink-3">비밀키는 암호화해 보관하고 다시 보여 주지 않습니다. 성과 <b>읽기</b>만 하며 광고를 바꾸지 않습니다.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>취소</Button><Button type="submit" disabled={busy} data-testid="naver-save">{busy ? '확인 중…' : '확인 후 연결'}</Button></div>
      </form>
    </Modal>
  );
}

// #264-2 M1b(데스크톱 다3): Meta·Google 이 돌려준 영어 오류 원문 대신 쉬운 말 + 할 일 — 원문은 마우스를 올리면(title) 보임
/** 12/18 정리: 리드 광고 오류(메타 영문 원문) → 한국어 한 줄 + 할 일 */
export function leadErrPlain(raw: string): string {
  const t = String(raw ?? '');
  if (/leads_retrieval/i.test(t)) return '놓친 문의를 불러오지 못했습니다 — 페이지 관리자 계정으로 [리드 광고 다시 연결]을 눌러 문의 읽기 권한을 허락해 주세요';
  if (/\b(190|OAuth|expired|만료)\b/i.test(t)) return '연결이 만료됐습니다 — [다시 연결]을 눌러 주세요';
  if (/Meta API 오류|\(#\d+\)/.test(t) || !/[가-힣]/.test(t)) return '놓친 문의를 불러오지 못했습니다 — 잠시 뒤 다시 시도하고, 계속되면 [다시 연결]을 눌러 주세요';
  return t;
}

export function plainConnErr(raw: string | null | undefined): string {
  const t = String(raw ?? '');
  // 로컬 12/13: 메타 오류 코드([meta=코드/세부])와 그 안내·토큰 검사 결과가 있으면 그대로(원인 구분용)
  const mh = t.match(/\[(meta=[^\]]+)\][^—|]*— ([^|]+)/); const diag = t.match(/\| (토큰 검사[^|]*)/);
  const parts = [mh?.[1].replace('=', ' '), diag?.[1].trim()].filter(Boolean); const tail = parts.length ? ` (${parts.join(' · ')})` : '';
  if (/광고 읽기 권한\(ads_read\)을 허락하지 않아/.test(t)) return t;
  // 로컬 12/13 2차: 토큰은 유효한데 광고 읽기 권한만 빠짐 → 정확히 그 안내
  if (diag && /토큰 검사: 유효/.test(diag[1]) && /ads_read 없음|허락 목록에 없음/.test(diag[1])) return `광고 읽기 권한(ads_read)이 빠졌습니다 — 연결 계정 › [Meta 광고(페이스북·인스타그램) 연결]에서 이 광고 계정을 고르고 광고 읽기까지 허락해 주세요${tail}`;
  if (mh) return `${mh[2].trim()}${tail}`;
  if (/Cannot call API for app/i.test(t)) return `메타가 이 앱의 호출을 막았습니다(앱 제거·권한 회수·앱 개발 모드 중 하나) — 대표 계정으로 [Meta 광고 연결]을 다시 눌러 주세요${diag ? ` (${diag[1].trim()})` : ''}`;
  if (/access_denied|denied|cancel|not granted|permissions? (were )?not/i.test(t)) return '연결을 취소했거나 권한을 허락하지 않았습니다 — 다시 연결하면서 권한을 모두 허락해 주세요';
  if (/expired|validating access token|session|OAuthException|\b190\b|invalid.?token|revoked/i.test(t)) return '연결이 만료됐습니다 — [다시 연결]을 눌러 주세요';
  if (/\(#(10|200|3)\)|permission|not authorized|requires|manage_pages|pages_/i.test(t)) return '권한이 모자랍니다 — 페이지 관리자 계정으로 [다시 연결]해 주세요';
  if (/limit|too many|throttl|rate/i.test(t)) return '잠시 요청이 많습니다 — 몇 분 뒤 다시 해 주세요';
  if (/[가-힣]/.test(t) && t.length <= 80) return t; // 우리 서버가 쓴 한국어 안내는 그대로
  return '연결하지 못했습니다 — [다시 연결]을 눌러 주세요';
}
const connectMsg = (sp: URLSearchParams) => (sp.get('published') ? `인스타그램 ${sp.get('ig') ?? 0}개·페이스북 페이지 ${sp.get('pages') ?? 0}개를 연결했습니다${sp.get('leads') !== null ? ` · 리드 광고 받기 ${sp.get('leads')}개 페이지` : ''}${Number(sp.get('warn')) ? ' — 아래 확인할 항목을 봐 주세요' : ''}` : sp.get('connected') ? `${sp.get('connected') === 'meta' ? 'Meta' : 'Google Ads'} 광고 계정 ${sp.get('count') ?? ''}개를 연결했습니다` : sp.get('error') ? `연결 실패: ${plainConnErr(sp.get('error'))}` : null);

type Sum = { impressions: number; clicks: number; cost: number; conversions: number };
type Analysis = { month: string; summary: string; good: string[]; bad: string[]; proposals: { title: string; detail: string; expected: string }[]; source: 'ai' | 'template'; generatedAt: string; cardId?: string | null };
type Brand = { id: string; name: string; color: string; aliases: string[] };
type BrandSum = Sum & { brand: string; brand_id: string | null };
type MonthData = Data & { savings?: { pct: number; spend: number; amount: number }; from: string; to: string; month: string | null; prevMonth: string; prev: Sum | null; prevFrom?: string | null; prevTo?: string | null; byProvider: (Sum & { provider: string })[]; byBrand: BrandSum[]; byBrandProvider: (BrandSum & { provider: string })[]; months: string[]; analysis: Analysis | null;
  brands: Brand[]; filter: { brand: string; provider: string }; campaignDaily: { campaign_id: string; campaign_name: string; provider: string; day: string; cost: number; clicks: number; impressions: number }[] };
/** 대표 10/20 14:10 ③: 캠페인 표 CSV(엑셀용 BOM) */
function toCsv(rows: Camp[], label: string) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['매체', '계정', '브랜드', '캠페인', '노출', '클릭', 'CTR%', '광고비', 'CPC', '전환'];
  const body = rows.map((c) => [c.provider, c.label, (c as any).brand ?? '', c.campaign_name || c.campaign_id, Math.round(c.impressions), Math.round(c.clicks), c.impressions ? ((c.clicks / c.impressions) * 100).toFixed(2) : '', Math.round(c.cost), c.clicks ? Math.round(c.cost / c.clicks) : '', Math.round(c.conversions)].map(esc).join(','));
  const blob = new Blob([`\ufeff${[head.map(esc).join(','), ...body].join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `광고성과_${label}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
/** #98 ③ 키워드/소재 표 CSV */
function toCsvItems(kind: 'keyword' | 'ad', rows: Item[], label: string) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['매체', '계정', '브랜드', kind === 'keyword' ? '키워드' : '소재', '캠페인', '광고그룹', '노출', '클릭', 'CTR%', '광고비', 'CPC', '전환'];
  const body = rows.map((c) => [c.provider, c.label, c.brand ?? '', c.item_name || c.item_id, c.campaign_name, c.adgroup_name, Math.round(c.impressions), Math.round(c.clicks), c.impressions ? ((c.clicks / c.impressions) * 100).toFixed(2) : '', Math.round(c.cost), c.clicks ? Math.round(c.cost / c.clicks) : '', Math.round(c.conversions)].map(esc).join(','));
  const blob = new Blob([`\ufeff${[head.map(esc).join(','), ...body].join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `광고성과_${kind === 'keyword' ? '키워드' : '소재'}_${label}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
/** #98 ③ 키워드/소재 표 — 캠페인 아래 단위(네이버 키워드·소재, 구글 키워드·광고, Meta 광고), 광고비 순 */
function ItemTable({ kind, rows, hasAccounts }: { kind: 'keyword' | 'ad'; rows: Item[]; hasAccounts: boolean }) {
  return (
    <ScrollX className="rounded-card border border-line bg-white shadow-card">
      <table className="w-full min-w-[720px] text-sm" data-testid="ads-items" data-kind={kind}><thead className="bg-slate-50 text-xs text-ink-2"><tr><th className="sticky left-0 z-[1] max-w-36 bg-slate-50 p-2 text-left sm:max-w-none">{kind === 'keyword' ? '키워드' : '소재'}</th><th className="p-2 text-left">캠페인 › 광고그룹</th><th className="p-2 text-right">노출</th><th className="p-2 text-right">클릭(CTR)</th><th className="p-2 text-right">광고비</th><th className="p-2 text-right">CPC</th><th className="p-2 text-right">전환</th></tr></thead>
        <tbody>{rows.map((c, i) => (
          <tr key={`${c.provider}:${c.item_id}:${i}`} className="border-t border-line" data-testid="ads-item-row"><td className="sticky left-0 z-[1] max-w-36 bg-white p-2 [overflow-wrap:anywhere] sm:max-w-none"><span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: P_COLOR[c.provider] }} />{c.item_name || c.item_id}<span className="ml-1 text-xs text-ink-3">{c.label}{c.brand ? ` · ${c.brand}` : ''}</span></td>
            <td className="p-2 text-xs text-ink-2">{c.campaign_name}{c.adgroup_name ? ` › ${c.adgroup_name}` : ''}</td>
            <td className="p-2 text-right tabular-nums">{n0(c.impressions)}</td><td className="p-2 text-right tabular-nums">{n0(c.clicks)} <span className="text-ink-3">({pct(c.clicks, c.impressions)})</span></td>
            <td className="p-2 text-right tabular-nums">{won(c.cost, c.currency)}</td><td className="p-2 text-right tabular-nums">{c.clicks ? won(c.cost / c.clicks, c.currency) : '—'}</td><td className="p-2 text-right tabular-nums">{n0(c.conversions)}</td></tr>))}
          {!rows.length && <tr><td colSpan={7} className="p-6 text-center text-ink-3">{hasAccounts ? `이 기간 ${kind === 'keyword' ? '키워드' : '소재'} 성과가 없습니다 — 다음 동기화(매일 아침) 뒤 들어옵니다` : '광고 계정을 연결하면 매일 아침 성과가 들어옵니다'}</td></tr>}</tbody></table>
    </ScrollX>
  );
}
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const thisMonth = () => dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()).slice(0, 7);
const monthLabel = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5, 7))}월`;
/** 전월 대비 — 비용·클릭은 ±%, 0 이면 '신규'/'—' */
function Delta({ now, prev, invert, label = '전월' }: { now: number; prev: number; invert?: boolean; label?: string }) {
  if (!prev) return <span className="text-ink-3">{now ? `${label} 0` : '—'}</span>;
  const r = Math.round(((now - prev) / prev) * 100); const up = r > 0; const good = invert ? !up : up;
  return <span className={cx('tabular-nums', r === 0 ? 'text-ink-3' : good ? 'text-emerald-700' : 'text-red-700')} data-testid="ads-delta">{r > 0 ? '+' : ''}{r}% <span className="text-ink-3">{label} 대비</span></span>;
}
function SumTable({ rows, head, testid, label }: { rows: Sum[]; head: string; testid: string; label: (r: any) => string }) {
  return (
    <ScrollX className="rounded-card border border-line bg-white shadow-card">
      <table className="w-full min-w-[520px] text-sm" data-testid={testid}><thead className="bg-slate-50 text-xs text-ink-2"><tr><th className="sticky left-0 z-[1] max-w-36 bg-slate-50 p-2 text-left sm:max-w-none">{head}</th><th className="p-2 text-right">노출</th><th className="p-2 text-right">클릭(CTR)</th><th className="p-2 text-right">광고비</th><th className="p-2 text-right">CPC</th><th className="p-2 text-right">전환</th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={i} className="border-t border-line"><td className="sticky left-0 z-[1] whitespace-nowrap bg-white p-2">{label(r)}</td><td className="p-2 text-right tabular-nums">{n0(r.impressions)}</td><td className="p-2 text-right tabular-nums">{n0(r.clicks)} <span className="text-ink-3">({pct(r.clicks, r.impressions)})</span></td>
            <td className="p-2 text-right tabular-nums">{won(r.cost)}</td><td className="p-2 text-right tabular-nums">{r.clicks ? won(r.cost / r.clicks) : '—'}</td><td className="p-2 text-right tabular-nums">{n0(r.conversions)}</td></tr>))}
          {!rows.length && <tr><td colSpan={6} className="p-4 text-center text-xs text-ink-3">이달 기록이 없습니다</td></tr>}</tbody></table>
    </ScrollX>
  );
}

const SRC: Record<string, string> = { manual: '직접', account: '계정', name: '이름' };
const NONE_COLOR = '#9ca3af';
/** 221차 #531: 전체 화면 브랜드별 카드(광고비 순) — 누르면 그 브랜드만 */
function BrandCards({ rows, total, brands, onPick }: { rows: BrandSum[]; total: number; brands: Brand[]; onPick: (id: string) => void }) {
  const none = rows.find((r) => !r.brand_id);
  return (
    <section data-testid="ads-brand-cards">
      <h2 className="mb-1.5 text-sm font-semibold">브랜드별 <span className="text-xs font-normal text-ink-3">광고비 순 · 누르면 그 브랜드만</span></h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">{rows.map((r) => (
        <button key={r.brand_id ?? 'none'} type="button" onClick={() => onPick(r.brand_id ?? 'none')} className={cx('rounded-card border bg-white p-2.5 text-left shadow-card hover:border-brand-400', r.brand_id ? 'border-line' : 'border-amber-300 bg-amber-50/40')} data-testid="ads-brand-card" data-brand={r.brand}>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-2"><span className="size-2 shrink-0 rounded-full" style={{ background: brands.find((b) => b.id === r.brand_id)?.color ?? NONE_COLOR }} /><span className="truncate">{r.brand}</span></span>
          <span className="mt-0.5 block text-base font-bold tabular-nums" style={{ color: C }}>{won(r.cost)}</span>
          <span className="block text-[12px] text-ink-3">클릭 {n0(r.clicks)} · 전환 {n0(r.conversions)}{total ? ` · ${Math.round((r.cost / total) * 100)}%` : ''}</span>
        </button>))}</div>
      {none && <p className="mt-1 text-[12px] text-amber-800" data-testid="ads-brand-none-hint">(브랜드 없음) = 브랜드가 정해지지 않은 캠페인입니다 — 아래 캠페인 표에서 브랜드를 고르거나, 브랜드마다 &apos;찾는 낱말&apos;을 넣으면 나뉩니다.</p>}
    </section>
  );
}
/** 221차 #531: 브랜드 × 매체 표(광고비·클릭) + 합계 */
function BrandMatrix({ rows, byBrand, byProvider, label, brands = [] }: { rows: (BrandSum & { provider: string })[]; byBrand: BrandSum[]; byProvider: (Sum & { provider: string })[]; label: (p: string) => string; brands?: Brand[] }) {
  const provs = byProvider.map((p) => p.provider).filter((p) => rows.some((r) => r.provider === p));
  const cell = (b: string | null, p: string) => rows.find((r) => r.brand_id === b && r.provider === p);
  const tot = byBrand.reduce((a, r) => ({ cost: a.cost + r.cost, clicks: a.clicks + r.clicks, conversions: a.conversions + r.conversions }), { cost: 0, clicks: 0, conversions: 0 });
  return (
    <ScrollX className="rounded-card border border-line bg-white shadow-card">
      <table className="w-full min-w-[560px] text-sm" data-testid="ads-by-brand"><thead className="bg-slate-50 text-xs text-ink-2"><tr><th className="sticky left-0 z-[1] max-w-36 bg-slate-50 p-2 text-left sm:max-w-none">브랜드 × 매체</th>
        {provs.map((p) => <th key={p} className="p-2 text-right"><span className="mr-1 inline-block size-2 rounded-full" style={{ background: P_COLOR[p] }} />{label(p)}</th>)}<th className="p-2 text-right">합계</th><th className="p-2 text-right">전환(건당)</th></tr></thead>
        <tbody>{byBrand.map((b) => (
          <tr key={b.brand_id ?? 'none'} className="border-t border-line" data-testid="ads-brand-row" data-brand={b.brand}><td className={cx('sticky left-0 z-[1] bg-white p-2', !b.brand_id && 'text-amber-800')}><span className="mr-1.5 inline-block size-2 rounded-full bg-slate-400" style={{ background: brands.find((x) => x.id === b.brand_id)?.color ?? NONE_COLOR }} />{b.brand}</td>
            {provs.map((p) => { const c = cell(b.brand_id, p); return <td key={p} className="p-2 text-right tabular-nums">{c ? <>{won(c.cost)}<span className="block text-[12px] text-ink-3">클릭 {n0(c.clicks)}</span></> : <span className="text-ink-3">—</span>}</td>; })}
            <td className="p-2 text-right font-semibold tabular-nums">{won(b.cost)}<span className="block text-[12px] font-normal text-ink-3">클릭 {n0(b.clicks)}</span></td>
            <td className="p-2 text-right tabular-nums">{n0(b.conversions)}{b.conversions ? <span className="block text-[12px] text-ink-3">{won(b.cost / b.conversions)}</span> : null}</td></tr>))}
          {!byBrand.length && <tr><td colSpan={provs.length + 3} className="p-4 text-center text-xs text-ink-3">이 기간 기록이 없습니다</td></tr>}</tbody>
        {byBrand.length > 1 && <tfoot className="border-t-2 border-line bg-slate-50/60 text-xs"><tr><td className="sticky left-0 z-[1] bg-slate-50 p-2 font-semibold">합계</td>
          {provs.map((p) => { const x = byProvider.find((r) => r.provider === p); return <td key={p} className="p-2 text-right tabular-nums">{x ? won(x.cost) : '—'}</td>; })}
          <td className="p-2 text-right font-semibold tabular-nums">{won(tot.cost)}</td><td className="p-2 text-right tabular-nums">{n0(tot.conversions)}</td></tr></tfoot>}</table>
    </ScrollX>
  );
}
/** 221차 #531: 브랜드마다 캠페인 이름에서 찾는 낱말(관리자) — 브랜드 이름은 늘 찾음 */
function AliasPanel({ brands, onSaved }: { brands: Brand[]; onSaved: () => void }) {
  return (
    <details className="rounded-card border border-line bg-white p-3 text-xs shadow-card" data-testid="ads-aliases"><summary className="cursor-pointer text-sm font-semibold">캠페인 이름으로 브랜드 나누기 <span className="text-xs font-normal text-ink-3">찾는 낱말</span></summary>
      <p className="mt-1.5 text-ink-2">여러 브랜드가 같이 쓰는 광고 계정은 캠페인 이름에 들어 있는 브랜드 이름으로 나눕니다. 이름이 다르게 들어가 있으면(예: 영문 HILINK) 찾는 낱말을 더해 주세요. 두 브랜드가 함께 들어간 캠페인은 정하지 않으니 캠페인 표에서 직접 골라 주세요. 계정에 브랜드를 정해 둔 계정은 그 브랜드가 먼저입니다.</p>
      <ul className="mt-2 space-y-1.5">{brands.map((b) => <AliasRow key={b.id} b={b} onSaved={onSaved} />)}</ul>
    </details>
  );
}
function AliasRow({ b, onSaved }: { b: Brand; onSaved: () => void }) {
  const base = useTerms().base; // 410차 P2: 다른 이름 예시는 회사별
  const [v, setV] = useState(b.aliases.join(', ')); const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { const aliases = v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean); const r = await api<{ aliases: string[] }>('/api/marketing/ads/brand-aliases', { method: 'PUT', body: { brandId: b.id, aliases } }); setV(r.aliases.join(', ')); toast.ok(`${b.name} 찾는 낱말을 저장했습니다 — 캠페인 브랜드를 다시 나눴습니다`); onSaved(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <li className="flex flex-wrap items-center gap-1.5" data-testid="ads-alias-row" data-brand={b.name}>
      <span className="flex w-28 shrink-0 items-center gap-1.5 truncate font-medium"><span className="size-2 shrink-0 rounded-full" style={{ background: b.color }} />{b.name}</span>
      <input className={cx(inputCls, 'h-8 min-w-0 flex-1 py-0 text-xs')} value={v} onChange={(e) => setV(e.target.value)} placeholder={base ? '예: HILINK, 하이링크SA (쉼표로 나눔)' : '예: 영문 이름, 줄임말 (쉼표로 나눔)'} aria-label={`${b.name} 찾는 낱말`} data-testid="ads-alias-input" />
      <Button size="sm" variant="secondary" onClick={save} disabled={busy} data-testid="ads-alias-save">{busy ? '저장 중…' : '저장'}</Button>
    </li>
  );
}

/** 대표 10/21 ①: 월마다 AI 마케터(30년차) 분석 — 좋았던 점·나빴던 점·다음 달 제안 3개 → [승인 요청 카드로 보내기] */
function MonthAnalysis({ month, analysis, canEdit, onChange }: { month: string; analysis: Analysis | null; canEdit: boolean; onChange: (a: Analysis) => void }) {
  const [busy, setBusy] = useState<'' | 'run' | 'card'>('');
  const [peek, setPeek] = useState(false); // 대표 12/27: [승인함에서 보기]는 승인함으로 넘어가지 않고 그 분석 카드 한 장을 이 자리 창으로
  async function run(force = false) { setBusy('run'); try { onChange(await api<Analysis>('/api/marketing/ads/analysis', { body: { month, force } })); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); } }
  async function card() { setBusy('card'); try { const r = await api<{ id: string; created: boolean }>('/api/marketing/ads/analysis/card', { body: { month } }); toast.ok(r.created ? '승인함에 분석 카드를 보냈습니다' : '이미 승인 대기 중인 카드가 있습니다'); if (analysis) onChange({ ...analysis, cardId: r.id }); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); } }
  return (
    <section className="rounded-card border border-brand-200 bg-brand-50/40 p-3 shadow-card" data-testid="ads-analysis">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold" style={{ color: C }}>AI 마케터 월 분석 · {monthLabel(month)}</h2>
        {analysis && <span className="text-[12px] text-ink-3">{analysis.source === 'ai' ? 'AI 분석' : '숫자 기준 기본 분석'} · {fmtDateTime(analysis.generatedAt)}</span>}
        <span className="ml-auto flex flex-wrap gap-1">
          {!analysis && <Button size="sm" onClick={() => run(false)} disabled={!!busy} data-testid="ads-analysis-run">{busy === 'run' ? '분석 중…' : 'AI 분석 만들기'}</Button>}
          {analysis && canEdit && <Button size="sm" variant="secondary" onClick={() => run(true)} disabled={!!busy} data-testid="ads-analysis-rerun">{busy === 'run' ? '분석 중…' : '다시 분석'}</Button>}
          {analysis && canEdit && (analysis.cardId
            ? <Link href="/s/marketing/approvals?tab=proposals" onClick={(e) => { if (newTabClick(e)) return; e.preventDefault(); setPeek(true); }} className={btnCls('secondary', 'sm')} data-testid="ads-analysis-card-link">승인 요청 카드 보기</Link>
            : <Button size="sm" onClick={card} disabled={!!busy} data-testid="ads-analysis-card">{busy === 'card' ? '보내는 중…' : '승인 요청 카드로 보내기'}</Button>)}
        </span>
      </div>
      {!analysis ? <p className="mt-2 text-xs text-ink-2">이달 숫자(매체·브랜드·캠페인·전월 대비)를 읽고 좋았던 점·나빴던 점·다음 달 제안 3개를 씁니다. 제안은 승인 요청 카드로 보내 대표 승인 뒤 실행합니다.</p> : (
        <div className="mt-2 grid gap-3 text-sm md:grid-cols-3">
          <p className="md:col-span-3 text-ink" data-testid="ads-analysis-summary">{analysis.summary}</p>
          <div><h3 className="text-xs font-semibold text-emerald-800">좋았던 점</h3><ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">{analysis.good.map((g, i) => <li key={i}>{g}</li>)}</ul></div>
          <div><h3 className="text-xs font-semibold text-red-800">나빴던 점</h3><ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">{analysis.bad.map((g, i) => <li key={i}>{g}</li>)}</ul></div>
          <div><h3 className="text-xs font-semibold" style={{ color: C }}>다음 달 제안 3개</h3><ol className="mt-1 list-decimal space-y-1 pl-4 text-xs" data-testid="ads-analysis-proposals">{analysis.proposals.map((p, i) => <li key={i}><b>{p.title}</b> — {p.detail}<span className="block text-ink-3">기대: {p.expected}</span></li>)}</ol></div>
        </div>)}
      {peek && analysis?.cardId && <ProposalPeek id={analysis.cardId} onClose={() => setPeek(false)} />}
    </section>
  );
}

/** V41 4-2 광고 성과(읽기 전용) — 회사별로 직접 연결한 네이버·Google·Meta 광고 계정. 대표 10/21 ①: 월별 보기 기본(전월 대비·매체/캠페인/브랜드·AI 월 분석) */
export function Ads() {
  const sp = useSearchParams();
  const [month, setMonth] = useState<string | null>(() => (sp.get('days') ? null : (/^\d{4}-\d{2}$/.test(sp.get('month') ?? '') ? sp.get('month')! : thisMonth())));
  const [days, setDays] = useState(Number(sp.get('days')) || 7);
  const [brand, setBrand] = useState(sp.get('brand') ?? ''); const [provider, setProvider] = useState(sp.get('provider') ?? '');
  const query = `${month ? `month=${month}` : `days=${days}`}${brand ? `&brand=${brand}` : ''}${provider ? `&provider=${provider}` : ''}`;
  const { data, error, reload, setData } = useApi<MonthData>(`/api/marketing/ads?${query}`, [query]);
  const [tab, setTab] = useState<'campaign' | 'keyword' | 'ad'>('campaign'); // #98 ③ 캠페인 / 키워드 / 소재 표
  const msg = connectMsg(sp);
  async function setCampBrand(c: Camp, v: string) { // 221차 #531: 캠페인 브랜드 직접 지정(관리자) — 'auto' = 자동(계정·이름)
    try { await api('/api/marketing/ads/campaign-brand', { method: 'PUT', body: { accountId: c.account_id, campaignId: c.campaign_id, brandId: v === 'auto' ? 'auto' : v === 'none' ? null : v } }); toast.ok(v === 'auto' ? '자동(계정·캠페인 이름)으로 돌렸습니다' : '캠페인 브랜드를 정했습니다'); reload(); }
    catch (e: any) { toast.error(e.message); }
  }
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton rows={5} />;
  const t = data.totals; const p = data.prev; const dl = data.month ? '전월' : `이전 ${data.days}일`;
  const cards: [string, string, React.ReactNode][] = [
    ['노출', n0(t.impressions), p && <Delta now={t.impressions} prev={p.impressions} label={dl} />],
    ['클릭', `${n0(t.clicks)} · ${pct(t.clicks, t.impressions)}`, p && <Delta now={t.clicks} prev={p.clicks} label={dl} />],
    ['광고비', won(t.cost), p && <Delta now={t.cost} prev={p.cost} invert label={dl} />],
    ['전환', `${n0(t.conversions)}${t.conversions ? ` · ${won(t.cost / t.conversions)}/건` : ''}`, p && <Delta now={t.conversions} prev={p.conversions} label={dl} />]];
  // 캠페인 추이: 상위 5개 캠페인 × 날짜(비용) — 작은 막대
  const trend = (() => { const m = new Map<string, { name: string; provider: string; days: { day: string; cost: number; clicks: number }[] }>(); for (const r of data.campaignDaily ?? []) { const k = r.campaign_id; if (!m.has(k)) m.set(k, { name: r.campaign_name || r.campaign_id, provider: r.provider, days: [] }); m.get(k)!.days.push({ day: r.day, cost: r.cost, clicks: r.clicks }); } return [...m.values()]; })();
  const trendMax = Math.max(1, ...trend.flatMap((c) => c.days.map((d) => d.cost)));
  const step = Math.max(1, Math.ceil(data.daily.length / 8));
  const max = Math.max(1, ...data.daily.map((d) => d.cost));
  const months = data.months ?? [thisMonth()];
  return (
    <div className="space-y-4" data-testid="mkt-ads">
      {data.accounts.some((a) => a.status === 'error') && <p className="rounded-input bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status" data-testid="ads-stale-warn">
        읽기 실패 중인 광고 계정이 있어 아래 숫자가 최신이 아닙니다 — {data.accounts.filter((a) => a.status === 'error').map((a) => `${a.label}(마지막 성공 ${a.last_ok_at ? fmtDateTime(a.last_ok_at) : '없음'})`).join(', ')}.{' '}
        <Link href="/s/marketing/connections" className="font-medium underline">설정 › 연결 계정에서 확인</Link></p>}
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold" style={{ color: C }}>광고 성과</h1>
        <span className="text-xs text-ink-2">{data.month ? `${monthLabel(data.month)} · 전월(${monthLabel(data.prevMonth)}) 대비` : `최근 ${data.days}일${data.prevFrom ? ` · 이전 기간(${data.prevFrom.slice(5)}~${(data.prevTo ?? '').slice(5)}) 대비` : ''}`}</span>
        <span className="ml-auto flex flex-wrap items-center gap-1">
          <select className={cx(inputCls, 'h-8 w-auto py-0 text-xs')} value={month ?? ''} onChange={(e) => setMonth(e.target.value || null)} aria-label="월 선택" data-testid="ads-month">
            {!month && <option value="">기간 보기</option>}{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
          {[7, 30, 90].map((d) => <Button key={d} size="sm" variant={!month && days === d ? 'primary' : 'secondary'} onClick={() => { setMonth(null); setDays(d); }} data-testid={`ads-days-${d}`}>최근 {d}일</Button>)}
        </span>
      </div>
      {msg && <p className={cx('rounded-input px-3 py-2 text-sm', sp.get('error') ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800')} role="status">{msg}</p>}
      {/* 대표 10/20 14:10 ③: 브랜드 필터 · 네이버/구글/메타 분리 · CSV */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="ads-filters">
        <select className={cx(inputCls, 'h-8 w-auto py-0 text-xs')} value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="브랜드" data-testid="ads-brand"><option value="">브랜드 전체</option>{(data.brands ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}<option value="none">(브랜드 없음)</option></select>
        {[{ key: '', label: '매체 전체' }, ...data.providers.map((x) => ({ key: x.key, label: x.label }))].map((x) => <button key={x.key || 'all'} type="button" onClick={() => setProvider(x.key)} className={cx('rounded-full border px-2.5 py-1', provider === x.key ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-line bg-white')} data-testid={`ads-provider-${x.key || 'all'}`}>{x.key && <span className="mr-1 inline-block size-2 rounded-full" style={{ background: P_COLOR[x.key] }} />}{x.label}</button>)}
        <Button size="sm" variant="secondary" className="ml-auto" onClick={() => { const lbl = data.month ?? `${data.from}_${data.to}`; if (tab === 'campaign') toCsv(data.campaigns, lbl); else toCsvItems(tab, (tab === 'keyword' ? data.keywords : data.creatives) ?? [], lbl); }} disabled={!(tab === 'campaign' ? data.campaigns.length : ((tab === 'keyword' ? data.keywords : data.creatives) ?? []).length)} data-testid="ads-csv">CSV 내려받기</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{cards.map(([l, v, d]) => <div key={l} className="rounded-card border border-line bg-white p-3 shadow-card" data-testid="ads-card"><div className="text-xs text-ink-2">{l}</div><div className="mt-1 text-lg font-bold tabular-nums" style={{ color: C }}>{v}</div>{d && <div className="mt-0.5 text-[12px]">{d}</div>}</div>)}</div>
      {!!data.savings?.amount && <p className="text-xs text-ink-2" data-testid="ads-savings">대행사 대비 절감액(추정) <b className="text-emerald-800">{won(data.savings.amount)}</b> — 이 기간 광고비 {won(data.savings.spend)} × 대행 수수료율 {data.savings.pct}%(통상 15~20%, 광고 운영에서 바꿀 수 있음)</p>}
      {!brand && (data.byBrand ?? []).length > 0 && <BrandCards rows={data.byBrand} total={t.cost} brands={data.brands ?? []} onPick={setBrand} />}
      {/* 399차 #1025: 사업을 고르면 그 사업의 이번 달 한 장 요약(잘 되는·돈만 쓰는 검색어·할 일) */}
      {brand && <BrandBriefs only={brand} />}
      {data.month && <MonthAnalysis month={data.month} analysis={data.analysis} canEdit={data.canEdit} onChange={(a) => setData({ ...data, analysis: a })} />}
      <SumTable rows={data.byProvider ?? []} head="매체" testid="ads-by-provider" label={(r) => <><span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: P_COLOR[r.provider] }} />{data.providers.find((x) => x.key === r.provider)?.label ?? r.provider}</> as unknown as string} />
      {!brand && <BrandMatrix rows={data.byBrandProvider ?? []} byBrand={data.byBrand ?? []} byProvider={data.byProvider ?? []} label={(p) => data.providers.find((x) => x.key === p)?.label ?? p} brands={data.brands ?? []} />}
      {!brand && data.canEdit && (data.brands ?? []).length > 0 && <AliasPanel brands={data.brands} onSaved={reload} />}
      {!!data.daily.length && (
        <section className="rounded-card border border-line bg-white p-3 shadow-card"><h2 className="mb-2 text-sm font-semibold">날짜별 광고비</h2>
          <div className="flex h-24 items-end gap-1">{data.daily.map((d) => <div key={d.day} className="flex-1 rounded-t" style={{ height: `${Math.max(3, (d.cost / max) * 100)}%`, background: C, opacity: 0.75 }} title={`${d.day} · ${won(d.cost)} · 클릭 ${n0(d.clicks)} · 전환 ${n0(d.conversions)}`} />)}</div>
          {/* ③ 날짜 라벨: 8개 안팎으로 간격을 두고 MM-DD(요일) */}
          <div className="mt-1 flex gap-1 text-[12px] text-ink-3" data-testid="ads-daily-labels">{data.daily.map((d, i) => <span key={d.day} className="flex-1 truncate text-center">{i % step === 0 || i === data.daily.length - 1 ? `${d.day.slice(5)}(${WD[new Date(`${d.day}T12:00:00+09:00`).getUTCDay()]})` : ''}</span>)}</div></section>
      )}
      {trend.length > 0 && (
        <section className="rounded-card border border-line bg-white p-3 shadow-card" data-testid="ads-trend"><h2 className="mb-2 text-sm font-semibold">캠페인 추이 <span className="text-xs font-normal text-ink-3">광고비 상위 {trend.length}개 · 날짜별 광고비</span></h2>
          <div className="space-y-2">{trend.map((c) => <div key={c.name} className="flex items-center gap-2 text-xs" data-testid="ads-trend-row"><span className="w-40 shrink-0 truncate" title={c.name}><span className="mr-1 inline-block size-2 rounded-full" style={{ background: P_COLOR[c.provider] }} />{c.name}</span>
            <div className="flex h-8 flex-1 items-end gap-px">{c.days.map((d) => <div key={d.day} className="flex-1 rounded-t" style={{ height: `${Math.max(4, (d.cost / trendMax) * 100)}%`, background: P_COLOR[c.provider] ?? C, opacity: 0.8 }} title={`${d.day} · ${won(d.cost)} · 클릭 ${n0(d.clicks)}`} />)}</div>
            <span className="w-24 shrink-0 text-right tabular-nums text-ink-2">{won(c.days.reduce((s, d) => s + d.cost, 0))}</span></div>)}</div></section>
      )}
      {/* #98 ③: 캠페인 / 키워드 / 소재 표 전환(같은 기간·브랜드·매체 필터, CSV 는 보이는 표) */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="ads-tabs">{([['campaign', '캠페인', data.campaigns.length], ['keyword', '키워드', data.keywords?.length ?? 0], ['ad', '소재', data.creatives?.length ?? 0]] as const).map(([k, l, n]) => (
        <button key={k} type="button" onClick={() => setTab(k)} className={cx('rounded-full border px-2.5 py-1', tab === k ? 'border-brand-600 bg-brand-50 font-semibold text-brand-800' : 'border-line bg-white text-ink-2')} data-testid={`ads-tab-${k}`}>{l} <span className="text-ink-3">{n}</span></button>))}
        <span className="text-[12px] text-ink-3">키워드·소재는 네이버(키워드·소재)·구글(키워드·광고)·Meta(광고) 매일 아침 동기화</span></div>
      {tab === 'campaign' && <ScrollX className="rounded-card border border-line bg-white shadow-card">
        {data.campaigns.some((c) => !c.brand_id) && <p className="border-b border-line bg-amber-50 px-3 py-1.5 text-xs text-amber-900" data-testid="ads-camp-unbranded">브랜드가 정해지지 않은 캠페인 {data.campaigns.filter((c) => !c.brand_id).length}개{data.canEdit ? ' — 브랜드 칸에서 골라 주세요' : ' — 관리자가 브랜드를 정할 수 있습니다'}</p>}
        <table className="w-full min-w-[820px] text-sm" data-testid="ads-table"><thead className="bg-slate-50 text-xs text-ink-2"><tr><th className="sticky left-0 z-[1] max-w-36 bg-slate-50 p-2 text-left sm:max-w-none">캠페인</th><th className="p-2 text-left">브랜드</th><th className="p-2 text-right">노출</th><th className="p-2 text-right">클릭(CTR)</th><th className="p-2 text-right">광고비</th><th className="p-2 text-right">CPC</th><th className="p-2 text-right">전환</th></tr></thead>
          <tbody>{data.campaigns.map((c) => (
            <tr key={`${c.account_id}:${c.campaign_id}`} className="border-t border-line" data-testid="ads-camp-row"><td className="sticky left-0 z-[1] max-w-36 bg-white p-2 [overflow-wrap:anywhere] sm:max-w-none"><span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: P_COLOR[c.provider] }} />{c.campaign_name || c.campaign_id}<span className="ml-1 text-xs text-ink-3">{c.label}</span></td>
              <td className="p-2 text-xs" data-testid="ads-camp-brand-cell" data-source={c.brand_source ?? ''}>{data.canEdit
                ? <select className={cx(inputCls, 'h-8 w-auto min-w-44 py-0 text-xs', !c.brand_id && 'border-amber-400 text-amber-900')} value={c.brand_source === 'manual' ? (c.brand_id ?? 'none') : 'auto'} onChange={(e) => setCampBrand(c, e.target.value)} aria-label={`${c.campaign_name || c.campaign_id} 브랜드`} data-testid="ads-camp-brand">
                    <option value="auto">자동 · {c.auto_brand_id ? `${(data.brands ?? []).find((b) => b.id === c.auto_brand_id)?.name ?? '?'}(${SRC[c.auto_source ?? ''] ?? ''})` : '정하지 않음'}</option>
                    {(data.brands ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}<option value="none">공통(브랜드 없음)</option></select>
                : c.brand_id ? <>{c.brand}<span className="ml-1 text-ink-3">({SRC[c.brand_source ?? ''] ?? '계정'})</span></> : <span className="text-amber-800">{c.brand_source === 'manual' ? '공통(브랜드 없음)' : '정하지 않음'}</span>}</td>
              <td className="p-2 text-right tabular-nums">{n0(c.impressions)}</td><td className="p-2 text-right tabular-nums">{n0(c.clicks)} <span className="text-ink-3">({pct(c.clicks, c.impressions)})</span></td>
              <td className="p-2 text-right tabular-nums">{won(c.cost, c.currency)}</td><td className="p-2 text-right tabular-nums">{c.clicks ? won(c.cost / c.clicks, c.currency) : '—'}</td><td className="p-2 text-right tabular-nums">{n0(c.conversions)}</td></tr>))}
            {!data.campaigns.length && <tr><td colSpan={7} className="p-6 text-center text-ink-3">{data.accounts.length ? '이 기간 성과가 없습니다' : '광고 계정을 연결하면 매일 아침 성과가 들어옵니다'}</td></tr>}</tbody></table>
      </ScrollX>}
      {tab !== 'campaign' && <ItemTable kind={tab} rows={(tab === 'keyword' ? data.keywords : data.creatives) ?? []} hasAccounts={data.accounts.length > 0} />}
      {/* 로컬 검수 10/19: 계정 연결은 설정 › 연결 계정으로 — 여기는 숫자만 */}
      <p className="flex flex-wrap items-center gap-2 text-xs text-ink-2" data-testid="ads-accounts-link">
        <span>연결된 광고 계정 {data.accounts.length}개{data.accounts.some((a) => a.status === 'error') && <b className="ml-1 text-red-700">· 읽기 실패 {data.accounts.filter((a) => a.status === 'error').length}개</b>}</span>
        <Link href="/s/marketing/connections" className="font-medium underline" style={{ color: C }}>계정 연결은 설정 › 연결 계정</Link>
        {data.month && <Link href={`/s/marketing/report?month=${data.month}`} className="ml-auto font-medium underline" style={{ color: C }} data-testid="ads-report-link">{monthLabel(data.month)} 월간 보고</Link>}
      </p>
    </div>
  );
}

/** 로컬 검수 10/19: 마케팅 설정 › 연결 계정 — 광고 계정(네이버·Google·Meta)과 게시 채널을 한 화면에 */
export function Connections() {
  const sp = useSearchParams();
  const [naver, setNaver] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useApi<Data>('/api/marketing/ads?days=7');
  const msg = connectMsg(sp);
  async function sync() { setBusy(true); try { const r = await api<{ results: { error?: string }[]; balances?: { read: number; failed: { label: string; reason: string }[] } }>('/api/marketing/ads/sync', { body: {} }); const bad = r.results.filter((x) => x.error).length; bad ? toast.error(`${bad}개 계정을 읽지 못했습니다`) : toast.ok('최근 7일 성과를 다시 불러왔습니다');
    // 로컬 12/13: 잔액도 함께 읽음 — 못 읽은 잔액은 까닭을 알림(매체 잔액 줄에도 남음)
    for (const f of r.balances?.failed ?? []) toast.info(`잔액 못 읽음${f.label ? ` · ${f.label}` : ''}: ${f.reason}`); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); } }
  async function remove(a: Acc) { if (!confirm(`${a.label} 연결을 끊을까요? 모은 성과도 함께 지워집니다.`)) return; try { await api(`/api/marketing/ads/accounts/${a.id}`, { method: 'DELETE' }); reload(); } catch (e: any) { toast.error(e.message); } }
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton rows={5} />;
  return (
    <div className="space-y-4" data-testid="mkt-connections">
      <h1 className="text-xl font-bold" style={{ color: C }}>연결 계정</h1>
      {msg && <p className={cx('rounded-input px-3 py-2 text-sm', sp.get('error') ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800')} role="status">{msg}</p>}
      <section className="rounded-card border border-line bg-white p-3 shadow-card" data-testid="ads-accounts">
        <div className="mb-2 flex items-center gap-2"><h2 className="text-sm font-semibold">광고 계정(성과 읽기)</h2>{data.canEdit && !!data.accounts.length && <Button size="sm" variant="secondary" className="ml-auto" onClick={sync} disabled={busy} data-testid="ads-sync">{busy ? '불러오는 중…' : '다시 불러오기'}</Button>}</div>
        <ul className="divide-y divide-line text-sm">{data.accounts.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="ads-account"><span className="size-2 rounded-full" style={{ background: P_COLOR[a.provider] }} /><span className="font-medium">{a.label}</span>
            <span className={cx('rounded-full px-2 py-0.5 text-[12px] font-medium', a.status === 'error' || a.platform_status ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800')} data-testid="ads-account-state">{a.status === 'error' ? '읽기 실패' : a.platform_status === 'suspended' ? '정지됨' : a.platform_status === 'closed' ? '해지됨' : a.platform_status === 'unpaid' ? '결제 문제' : a.platform_status === 'review' ? '검토 중' : '연결됨'}</span>
            {a.platform_label && <span className="w-full break-words text-xs text-red-700" data-testid="ads-account-platform">{a.platform_label}</span>}
            <span className="text-xs text-ink-2">{data.providers.find((p) => p.key === a.provider)?.label} · {a.external_id}{a.brand ? ` · ${a.brand}` : ''} · {a.status === 'error' ? <span data-testid="ads-account-lastok">마지막 성공 <b className="text-red-700">{a.last_ok_at ? fmtDateTime(a.last_ok_at) : '없음'}</b>{a.last_sync_at ? ` · 마지막 시도 ${fmtDateTime(a.last_sync_at)}` : ''}</span> : a.last_sync_at ? `읽은 시각 ${fmtDateTime(a.last_sync_at)}` : '아직 안 읽음'}</span>
            {a.status === 'error' && <span className="w-full break-words text-xs text-red-700" title={a.last_error ?? undefined} data-testid="ads-account-error">{plainConnErr(a.last_error)}</span>}
            {data.canEdit && <Button size="sm" variant="secondary" className="ml-auto" onClick={() => remove(a)}>끊기</Button>}</li>))}
          {!data.accounts.length && <li className="py-2 text-xs text-ink-3">연결된 광고 계정이 없습니다</li>}</ul>
        {data.canEdit ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setNaver(true)} data-testid="ads-add-naver">네이버 검색광고 연결</Button>
            {data.providers.filter((p) => p.key !== 'naver').map((p) => p.ready
              ? <a key={p.key} href={`/api/marketing/ads/connect/${p.key}`} className={btnCls('primary', 'sm')} data-testid={`ads-add-${p.key}`}>{p.label} 연결</a>
              : <PendingButton key={p.key} label={`${p.label} 연결`} reason="심사 후 열림" />)}
          </div>
        ) : <p className="mt-2 text-xs text-ink-3">광고 계정 연결은 관리자가 합니다.</p>}
        <Balances rows={data.balances ?? []} min={data.lowBalanceKrw ?? 10000} canEdit={data.canEdit} onChange={reload} />
        <p className="mt-2 text-[12px] text-ink-3">성과는 각 광고 플랫폼에서 하루 한 번 읽기만 합니다(최근 7일을 다시 읽어 늦게 잡힌 전환까지 반영). 예산·입찰은 바꾸지 않습니다.</p>
      </section>
      <PublishChannels />
      {data.callbacks && (
        <details className="rounded-card border border-line bg-white p-3 text-xs text-ink-2 shadow-card" data-testid="ads-callbacks"><summary className="cursor-pointer font-medium">관리자: Google·Meta 콘솔에 등록할 콜백 주소</summary>
          <ul className="mt-1 space-y-0.5"><li><span className="inline-block w-14">Google</span><code className="select-all break-all rounded bg-slate-100 px-1">{data.callbacks.google}</code></li>
            <li data-testid="ads-callbacks-meta"><span className="inline-block w-14">Meta</span>앱 › Facebook 로그인 › 설정 › <b>유효한 OAuth 리디렉션 URI</b>에 두 주소를 모두 넣습니다.
              <span className="mt-0.5 block pl-14">광고 계정 <code className="select-all break-all rounded bg-slate-100 px-1">{data.callbacks.meta}</code></span>
              {data.callbacks.metaPublish && <span className="block pl-14">게시·리드 광고 <code className="select-all break-all rounded bg-slate-100 px-1">{data.callbacks.metaPublish}</code></span>}</li></ul>
          <p className="mt-1 text-[12px] text-ink-3">운영 주소(APP_URL)를 바꾸면 이 주소도 바뀌니 콘솔에도 다시 등록해야 합니다.</p></details>
      )}
      {naver && <NaverForm onClose={() => setNaver(false)} onDone={reload} />}
    </div>
  );
}

type Ch = { key: string; label: string; note: string; kind: string; enabled: boolean; connectable: boolean; ready: boolean; mode: 'helper' | 'auto' | 'later'; badge?: 'auto' | 'helper' | 'pending'; hint?: string;
  accounts: { id: string; provider: string; label: string; status: string; lastError: string | null; warnings: string[]; brandId: string | null; brand: string | null; shared: boolean;
    leads: { scopes: boolean; on: boolean; subscribed: boolean; webhookAt: string | null; error: string | null } | null }[] };
type PlatformRow = { key: string; label: string; env: { name: string; set: boolean }[]; live: boolean; publishLive: boolean; callback: string; next: string };
type ChData = { canEdit: boolean; metaDevMode: boolean; channels: Ch[]; links?: { brandId: string; channel: string; url: string }[]; tech: { platform?: PlatformRow[]; metaCallback: string; metaAdsCallback: string; metaDeletion: string; metaScopes: string[]; metaReady: boolean; metaLive: boolean; metaWebhook: string; metaWebhookToken: boolean; leadScopes: string[] } | null };
const CONNECT_URL: Record<string, string> = { meta: '/api/marketing/publish/connect/meta', threads: '/api/marketing/publish/connect/threads', google: '/api/marketing/publish/connect/youtube' };

const HELPER_LINK: Record<string, { label: string; ph: string }> = {
  naver_blog: { label: '블로그 주소', ph: 'https://blog.naver.com/아이디' },
  kakao_channel: { label: '채널 주소', ph: 'https://pf.kakao.com/_xxxxx' },
  naver_place: { label: '플레이스 주소 또는 업체 번호', ph: 'https://m.place.naver.com/place/1234567 또는 1234567' },
};
/** 대표 12/13: 게시 도우미 채널의 브랜드별 주소 — 고객이 입력. 게시 도우미 [내 채널 열기]·[게시 확인] 주소 검사(그 채널 글인지)에 씀 */
function ChannelLinks({ channel, links, brands, canEdit, onSaved }: { channel: string; links: { brandId: string; channel: string; url: string }[]; brands: { id: string; name: string }[]; canEdit: boolean; onSaved: () => void }) {
  const [edit, setEdit] = useState<Record<string, string>>({}); const [busy, setBusy] = useState<string | null>(null);
  const spec = HELPER_LINK[channel];
  if (!brands.length) return null;
  async function save(brandId: string, url: string | null) {
    setBusy(brandId);
    try { const r = await api<{ url: string | null }>('/api/marketing/publish/links', { method: 'PUT', body: { brandId, channel, url } }); toast.ok(r.url ? `저장했습니다 — ${r.url}` : '지웠습니다'); setEdit((e) => { const n = { ...e }; delete n[brandId]; return n; }); onSaved(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  }
  return (
    <div className="mt-1 space-y-1 rounded-input bg-slate-50 px-2 py-1.5 text-xs" data-testid="channel-links" data-channel={channel}>
      <p className="text-[12px] text-ink-3">브랜드별 {spec.label} — 게시 도우미의 [내 채널 열기]와 [게시 확인] 주소 검사에 씁니다</p>
      {brands.map((b) => { const cur = links.find((l) => l.brandId === b.id && l.channel === channel)?.url ?? ''; const v = edit[b.id] ?? cur;
        return <div key={b.id} className="flex flex-wrap items-center gap-1.5" data-testid="channel-link" data-brand={b.name}>
          <span className="w-24 shrink-0 truncate font-medium">{b.name}</span>
          {canEdit ? <>
            <input className={cx(inputCls, 'h-7 min-w-0 flex-1 py-0 text-xs')} value={v} placeholder={spec.ph} onChange={(e) => setEdit((x) => ({ ...x, [b.id]: e.target.value }))} aria-label={`${b.name} ${spec.label}`} data-testid="channel-link-input" />
            <Button size="sm" variant="secondary" disabled={busy === b.id || v.trim() === cur || !v.trim()} onClick={() => save(b.id, v)} data-testid="channel-link-save">저장</Button>
            {cur && <Button size="sm" variant="secondary" disabled={busy === b.id} onClick={() => save(b.id, null)}>지우기</Button>}
          </> : cur ? <a href={cur} target="_blank" rel="noopener" className="break-all underline">{cur}</a> : <span className="text-ink-3">없음</span>}
        </div>; })}
    </div>
  );
}

/** 대표 12/13: '처음 시작' 순서 — 채널 켜기·연결 → 계정 브랜드 지정 → 시험 게시. 고객 회사가 혼자 따라 할 수 있게 */
function StartSteps({ data }: { data: ChData }) {
  const on = data.channels.filter((c) => c.enabled);
  const accs = on.flatMap((c) => c.accounts);
  const s1 = on.some((c) => c.accounts.length > 0 || (data.links ?? []).some((l) => l.channel === c.key));
  const s2 = accs.length > 0 && accs.every((a) => a.shared || a.brandId);
  const steps = [
    { done: s1, t: '채널 켜기·연결', d: '쓰는 채널만 켜고, [연결]이 열린 채널은 연결합니다. 블로그·카카오 채널·플레이스는 브랜드별 주소를 넣습니다. 광고는 아래 광고 계정에서 네이버는 키 입력, 구글·메타는 [연결].' },
    { done: s2, t: '계정마다 브랜드 지정', d: '연결한 계정(광고 계정 포함)에 브랜드 또는 공용을 고릅니다. 지정 전에는 게시·집계 대상에서 빠집니다.' },
    { done: false, t: '시험 게시', d: '콘텐츠 하나를 승인한 뒤 [지금 게시](연결 채널) 또는 게시 도우미로 올리고, 올린 글 주소를 붙여 [게시 확인]을 누릅니다.' },
  ];
  return (
    <details className="mt-2 rounded-input border border-line p-2 text-xs text-ink-2" data-testid="publish-start" open={!s1 || !s2}>
      <summary className="cursor-pointer font-medium text-ink">처음 시작 — 3단계</summary>
      <ol className="mt-1 space-y-1">{steps.map((x, i) => <li key={i} className="flex gap-2" data-testid="publish-start-step" data-done={x.done ? '1' : '0'}>
        <span className={cx('mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold', x.done ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-ink-2')}>{x.done ? '✓' : i + 1}</span>
        <span><b className="text-ink">{x.t}</b> — {x.d}</span></li>)}</ol>
    </details>
  );
}

/**
 * ⑤-2 게시 채널(대표 결정 10/19: 모든 채널 직접 연동, 구독형 미사용). 채널마다 켜기/끄기 + [연결] 하나.
 * 심사 통과 전에는 연결해도 '게시 도우미'로 운영(사람이 올리고 [게시 확인]). 기술 단계는 플랫폼 관리자에게만.
 */
function PublishChannels() {
  const { data: raw, error, reload } = useApi<ChData>('/api/marketing/publish/channels');
  const brands = useApi<{ brands: { id: string; name: string }[] }>('/api/marketing/brands');
  const [over, setOver] = useState<Record<string, boolean>>({}); // 켜기/끄기는 바로 반영(실패하면 되돌림)
  // 로컬 10/21 08:10: 계정마다 브랜드(또는 공용) — 게시 대상은 브랜드 계정 + 공용 계정만, 미지정 계정은 제외
  async function setBrand(id: string, v: string) {
    try { await api(`/api/marketing/publish/accounts/${id}`, { method: 'PATCH', body: v === 'shared' ? { shared: true, brandId: null } : { shared: false, brandId: v || null } }); toast.ok(v === 'shared' ? '공용 계정으로 표시했습니다' : v ? '브랜드를 지정했습니다' : '미지정으로 바꿨습니다 — 게시 대상에서 빠집니다'); reload(); }
    catch (e: any) { toast.error(e.message); }
  }
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!raw) return <Skeleton rows={4} />;
  const data = { ...raw, channels: raw.channels.map((c) => (c.key in over ? { ...c, enabled: over[c.key] } : c)) };
  async function toggle(c: Ch) {
    const next = !c.enabled; setOver((o) => ({ ...o, [c.key]: next }));
    try { await api('/api/marketing/publish/channels', { method: 'PUT', body: { channel: c.key, enabled: next } }); }
    catch (e: any) { setOver((o) => ({ ...o, [c.key]: !next })); toast.error(e.message); }
  }
  async function remove(id: string, label: string) { if (!confirm(`${label} 연결을 끊을까요? 저장된 권한(토큰)을 바로 지웁니다.`)) return; try { await api(`/api/marketing/publish/accounts/${id}`, { method: 'DELETE' }); reload(); } catch (e: any) { toast.error(e.message); } }
  const metaNone = !data.channels.some((c) => c.kind === 'meta' && c.accounts.length);
  return (
    <section className="rounded-card border border-line bg-white p-3 shadow-card" data-testid="publish-channels">
      <h2 className="text-sm font-semibold">게시 채널</h2>
      <p className="mt-0.5 text-[12px] text-ink-3">쓰는 채널만 켜 두세요. 연결한 채널은 승인된 글을 <b>워크인 서버가 게시</b>합니다(콘텐츠 상세 [지금 게시] 또는 자동 제작 설정 “자동 게시”). 연결 전에는 <b>게시 도우미</b>(글 복사·사진 내려받기·앱 열기 → 올린 뒤 주소 붙여 [게시 확인])로 올립니다. 연결해 두면 플랫폼 심사가 끝나는 대로 워크인에서 바로 게시됩니다.</p>
      <StartSteps data={data} />
      <ul className="mt-2 divide-y divide-line text-sm">{data.channels.map((c) => (
        <li key={c.key} className={cx('py-2', !c.enabled && 'opacity-60')} data-testid="publish-channel" data-channel={c.key}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{c.label}</span>
            {/* 대표 12/13: 상태 뱃지 3가지 — 자동 게시 / 게시 도우미(사람이 올림) / 플랫폼 준비 중(켜면 도우미로 운영) */}
            <span className={cx('rounded-full px-2 py-0.5 text-[12px] font-medium', !c.enabled ? 'bg-slate-100 text-ink-3' : (c.badge ?? c.mode) === 'auto' ? 'bg-brand-50 text-brand-800' : (c.badge === 'pending' || c.mode === 'later') ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800')} data-testid="publish-channel-mode" title={c.hint}>
              {!c.enabled ? '꺼짐' : (c.badge ?? c.mode) === 'auto' ? '자동 게시' : c.badge === 'pending' || c.mode === 'later' ? '플랫폼 준비 중(켜면 게시 도우미)' : '게시 도우미(사람이 올림)'}</span>
            {c.accounts.length > 0 && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-medium text-emerald-800">연결됨 {c.accounts.length}</span>}
            <span className="ml-auto flex items-center gap-2">
              {data.canEdit && c.enabled && c.connectable && (c.ready && CONNECT_URL[c.kind]
                ? <a href={CONNECT_URL[c.kind]} className={btnCls(c.accounts.length ? 'secondary' : 'primary', 'sm')} data-testid={`publish-connect-${c.key}`}>{c.accounts.length ? '다시 연결' : '연결'}</a>
                : <PendingButton label="연결" reason={c.kind === 'meta' ? '심사 후 열림 — 그동안 게시 도우미' : c.kind === 'threads' ? 'Threads 앱 등록·심사 뒤 열림 — 그동안 게시 도우미' : c.kind === 'google' ? 'Google 동의 화면 검증 뒤 열림 — 그동안 게시 도우미' : '준비 중 — 그동안 게시 도우미'} testId={`publish-connect-${c.key}`} />)}
              {/* 광고 2차 ①: 페이스북 페이지 리드 광고 → 영업 리드(리드 권한까지 묻는 다시 연결) */}
              {data.canEdit && c.enabled && c.key === 'facebook' && c.ready && <a href={`${CONNECT_URL.meta}?leads=1`} className={btnCls(c.accounts.some((a) => a.leads?.on) ? 'secondary' : 'primary', 'sm')} data-testid="publish-connect-leads">
                {c.accounts.some((a) => a.leads?.on) ? '리드 광고 다시 연결' : '리드 광고 받기'}</a>}
              {data.canEdit && <label className={cx('inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium', c.enabled ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-3')}>
                <input type="checkbox" className="size-4 accent-brand-600" checked={c.enabled} onChange={() => toggle(c)} aria-label={`${c.label} 사용`} data-testid="publish-channel-toggle" />{c.enabled ? '사용 중' : '사용 안 함'}</label>}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-3">{c.note}{c.enabled && c.hint ? <span className="block text-ink-2" data-testid="publish-channel-hint">{c.hint}</span> : null}</p>
          {c.enabled && HELPER_LINK[c.key] && <ChannelLinks channel={c.key} links={data.links ?? []} brands={brands.data?.brands ?? []} canEdit={data.canEdit} onSaved={reload} />}
          {c.accounts.map((a) => (
            <div key={a.id} className="mt-1 rounded-input bg-slate-50 px-2 py-1 text-xs" data-testid="publish-account">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{a.label}</span>{a.status === 'error' && <span className="text-red-700" title={a.lastError ?? undefined} data-testid="publish-account-error">{plainConnErr(a.lastError)}</span>}
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-medium text-emerald-800">연결됨</span>
                {data.canEdit ? <label className="inline-flex items-center gap-1 text-[12px] text-ink-2">브랜드
                  <select className={cx(inputCls, 'h-7 w-auto py-0 text-[12px]', !a.shared && !a.brandId && 'border-amber-400 bg-amber-50')} value={a.shared ? 'shared' : (a.brandId ?? '')} onChange={(e) => setBrand(a.id, e.target.value)} aria-label={`${a.label} 브랜드`} data-testid="publish-account-brand">
                    <option value="">미지정(게시 안 함)</option><option value="shared">공용(모든 브랜드)</option>{(brands.data?.brands ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
                  : <span className="text-[12px] text-ink-3">{a.shared ? '공용' : a.brand ?? '브랜드 미지정'}</span>}
                {!a.shared && !a.brandId && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-800" data-testid="publish-account-unassigned">브랜드를 지정하세요 — 지정 전엔 게시 대상에서 제외</span>}
                {a.leads?.on && <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[12px] font-medium text-blue-800" data-testid="publish-account-leads">리드 광고 받는 중{a.leads.webhookAt ? ` · 웹후크 ${fmtDateTime(a.leads.webhookAt)}` : ''}</span>}
                {data.canEdit && <Button size="sm" variant="secondary" className="ml-auto" onClick={() => remove(a.id, a.label)}>끊기</Button>}</div>
              {a.warnings.map((w, k) => <p key={k} className="mt-0.5 text-amber-800" data-testid="publish-warning">확인 필요: {w}</p>)}
              {a.leads?.on && a.leads.error && <p className="mt-0.5 text-amber-800" data-testid="publish-leads-error" title={a.leads.error}>{/* 12/18 정리 표: 메타 영문 오류 원문은 마우스를 올리면 — 화면엔 한국어 한 줄 + 할 일 */}리드 광고: {leadErrPlain(a.leads.error)}</p>}
            </div>))}
        </li>))}</ul>
      {data.canEdit && data.metaDevMode && <p className="mt-2 rounded-input bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="meta-dev-mode">개발 모드: 워크인 Meta 앱의 앱 역할(개발자·테스터)에 등록된 Facebook 계정만 인스타그램·페이스북을 연결할 수 있습니다. 심사를 마치면 모든 계정이 연결됩니다.</p>}
      {data.canEdit && metaNone && (
        <details className="mt-2 rounded-input border border-line p-2 text-xs text-ink-2" data-testid="meta-precheck"><summary className="cursor-pointer font-medium text-ink">인스타그램·페이스북 연결 전 확인할 것 3가지</summary>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4">
            <li>인스타그램이 <b>비즈니스</b> 또는 <b>크리에이터</b> 계정 — 인스타 앱 › 설정 › 계정 유형 및 도구</li>
            <li>인스타그램이 <b>페이스북 페이지와 연결</b>됨 — 페이지 설정 › 연결된 계정 › Instagram</li>
            <li>연결하는 사람이 그 페이지의 <b>관리자</b>(전체 권한)</li>
          </ol>
          <p className="mt-1 text-ink-3">연결한 뒤 안 된 항목이 있으면 그 항목만 이곳에 안내합니다.</p></details>
      )}
      {data.tech && (
        <details className="mt-2 rounded-input bg-slate-50 p-2 text-[12px] text-ink-2" data-testid="publish-tech"><summary className="cursor-pointer font-medium">플랫폼 관리자: 채널별 플랫폼 준비 상태 · Meta 앱 설정 값</summary>
          {!!data.tech.platform?.length && <div className="mt-1 overflow-x-auto"><table className="w-full min-w-[560px] text-left" data-testid="platform-readiness"><thead><tr className="text-ink-3"><th className="py-0.5 pr-2 font-medium">채널</th><th className="pr-2 font-medium">환경 값</th><th className="pr-2 font-medium">라이브</th><th className="pr-2 font-medium">콜백 주소</th><th className="font-medium">다음 할 일</th></tr></thead>
            <tbody>{data.tech.platform.map((r) => <tr key={r.key} className="border-t border-line align-top" data-testid="platform-row" data-key={r.key}><td className="py-0.5 pr-2 font-medium">{r.label}</td>
              <td className="pr-2">{r.env.map((e) => <span key={e.name} className={cx('mr-1 inline-block rounded px-1', e.set ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}>{e.name} {e.set ? '있음' : '없음'}</span>)}</td>
              <td className="pr-2">{r.live ? '예' : '아니오'}{r.publishLive ? ' · 자동 게시 켜짐' : ''}</td><td className="pr-2"><code className="select-all break-all rounded bg-white px-1">{r.callback}</code></td><td>{r.next}</td></tr>)}</tbody></table></div>}
          <ul className="mt-1 space-y-0.5">
            <li>상태: 앱 ID {data.tech.metaReady ? '있음' : '없음(META_APP_ID/SECRET 넣으면 [연결] 열림)'} · 자동 게시 {data.tech.metaLive ? '켜짐' : '꺼짐(앱 심사 통과 후 META_PUBLISH_LIVE=1)'}</li>
            <li data-testid="publish-tech-oauth">유효한 OAuth 리디렉션 URI(두 주소 모두 등록) — 게시·리드 광고 <code className="select-all break-all rounded bg-white px-1">{data.tech.metaCallback}</code> · 광고 계정 <code className="select-all break-all rounded bg-white px-1">{data.tech.metaAdsCallback}</code></li>
            <li>데이터 삭제 콜백 <code className="select-all break-all rounded bg-white px-1">{data.tech.metaDeletion}</code></li>
            <li>권한 {data.tech.metaScopes.join(', ')} · 리드 광고 받기에 더 묻는 권한 {data.tech.leadScopes.join(', ')}</li>
            <li>웹후크(Page › leadgen) 콜백 <code className="select-all break-all rounded bg-white px-1">{data.tech.metaWebhook}</code> · 확인 토큰 {data.tech.metaWebhookToken ? '있음' : '없음(META_WEBHOOK_VERIFY_TOKEN 을 넣고 같은 값을 앱 대시보드에)'}</li>
          </ul></details>
      )}
    </section>
  );
}

/** 대표 10/21 14:30 #411: 매체 잔액 — API 로 읽히는 매체(네이버 비즈머니·Meta 상한)는 자동, 구글 선불·Higgsfield 는 직접 입력. 페이스 기준 n일분 아래면 운영실 '충전 필요' 카드 */
const B_LABEL: Record<string, string> = { google: 'Google Ads', naver: '네이버 검색광고', meta: 'Meta 광고', higgsfield: 'Higgsfield' };
/** 322차 #897(대표 11/02): 잔액 알림 기준 — 이 금액 미만이면 회사 대표에게 워크인 알림 + 메일(매체 줄마다 하루 1번). 관리자가 바꿈 */
function LowBalanceRule({ min, canEdit, onChange }: { min: number; canEdit: boolean; onChange: () => void }) {
  const [v, setV] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save() {
    const n = Number((v ?? '').replace(/[^\d]/g, '')); if (!Number.isFinite(n)) return;
    setBusy(true);
    try { await api('/api/marketing/auto', { method: 'PUT', body: { lowBalanceKrw: n } }); toast.ok(`잔액이 ${won(n)} 미만이면 대표에게 알립니다`); setV(null); onChange(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-3" data-testid="ads-low-balance-rule">
      <span>잔액이 <b className="text-ink" data-testid="ads-low-balance-min">{won(min)}</b> 미만으로 내려가면 회사 대표에게 워크인 알림과 메일을 보냅니다(매체마다 하루 1번).</span>
      {canEdit && v === null && <button type="button" className="underline" onClick={() => setV(String(min))} data-testid="ads-low-balance-edit">기준 바꾸기</button>}
      {v !== null && <span className="flex items-center gap-1"><input className={cx(inputCls, 'h-7 w-28 text-xs')} value={v} onChange={(e) => setV(e.target.value)} inputMode="numeric" aria-label="잔액 알림 기준(원)" data-testid="ads-low-balance-input" />
        <Button size="sm" onClick={save} disabled={busy} data-testid="ads-low-balance-save">저장</Button><Button size="sm" variant="secondary" onClick={() => setV(null)}>취소</Button></span>}
    </p>
  );
}
function Balances({ rows, min, canEdit, onChange }: { rows: Balance[]; min: number; canEdit: boolean; onChange: () => void }) {
  // 순회 검증(범용화 마지막 단계)에서 걸림: 영상 제작 외부 서비스 이름은 기본 회사 내부 도구 — 다른 회사 화면의 매체 고르기·안내 글에는 내보내지 않는다
  const base = useTerms().base; const providers = Object.entries(B_LABEL).filter(([k]) => base || k !== 'higgsfield');
  const [f, setF] = useState<{ provider: string; label: string; balanceKrw: string } | null>(null); const [busy, setBusy] = useState(false);
  async function save() {
    if (!f) return; setBusy(true);
    try { await api('/api/marketing/ads/balances', { method: 'PUT', body: { provider: f.provider, label: f.label.trim(), balanceKrw: Number(f.balanceKrw.replace(/[^\d.]/g, '')) || 0 } }); toast.ok('잔액을 적었습니다 — 페이스 기준으로 충전 필요 여부를 바로 확인합니다'); setF(null); onChange(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function guard(b: Balance, on: boolean) {
    setBusy(true);
    try { const r = await api<{ sent: number }>('/api/marketing/ads/balances', { method: 'PATCH', body: { id: b.id, guard: on } }); toast.ok(on ? `끊김 방지 메일을 켰습니다 — 남은 날 14·7·3일 아래·잔액 0원에 대표에게 메일${r.sent ? ' (지금 기준 아래라 바로 보냈습니다)' : ''}` : '끊김 방지 메일을 껐습니다'); onChange(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="mt-4 border-t border-line pt-3" data-testid="ads-balances">
      <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">매체 잔액</h3><span className="text-xs text-ink-3">최근 7일 하루 평균 지출 기준 7일분 미만이면 운영실에 [충전 필요] 카드 · 충전은 광고 매체 화면에서 직접 해 주세요</span>
        {canEdit && !f && <Button size="sm" variant="secondary" className="ml-auto" onClick={() => setF({ provider: 'google', label: '', balanceKrw: '' })} data-testid="ads-balance-add">잔액 직접 입력</Button>}</div>
      <LowBalanceRule min={min} canEdit={canEdit} onChange={onChange} />
      {f && <div className="mt-2 flex flex-wrap items-end gap-2 rounded-input border border-line bg-slate-50 p-2" data-testid="ads-balance-form">
        <select className={cx(inputCls, 'h-9 w-auto')} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })} aria-label="매체">{providers.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input className={cx(inputCls, 'h-9 w-40')} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="계정·브랜드 이름(선택)" aria-label="라벨" maxLength={80} />
        <input className={cx(inputCls, 'h-9 w-36')} value={f.balanceKrw} onChange={(e) => setF({ ...f, balanceKrw: e.target.value })} placeholder="잔액(원)" aria-label="잔액(원)" inputMode="numeric" data-testid="ads-balance-input" />
        <Button size="sm" onClick={save} disabled={busy} data-testid="ads-balance-save">저장</Button><Button size="sm" variant="secondary" onClick={() => setF(null)}>취소</Button></div>}
      {rows.length ? <ul className="mt-2 divide-y divide-line text-sm">{rows.map((b) => (
        <li key={b.id} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="ads-balance" data-level={b.level}>
          <span className="size-2 rounded-full" style={{ background: P_COLOR[b.provider] ?? '#6B7280' }} /><span className="font-medium">{B_LABEL[b.provider] ?? b.provider}{b.label ? ` · ${b.label}` : ''}</span>
          <b data-testid="ads-balance-amount">{won(b.balance, b.currency)}</b>
          <span className={cx('rounded-full px-2 py-0.5 text-[12px] font-medium', b.level === 'action' ? 'bg-red-50 text-red-800' : b.level === 'warn' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800')} data-testid="ads-balance-days">{b.days === null ? '지출 기록 없음' : `약 ${b.days}일분`}{b.pace ? ` · 하루 ${n0(b.pace)}원` : ''}</span>
          <span className="text-xs text-ink-3">{b.source === 'api' ? '매체 조회' : '직접 입력'} {fmtDateTime(b.checked_at)}</span>
          {b.stale && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-800" data-testid="ads-balance-stale">오래된 값 — 매체에서 새로 못 읽음</span>}
          {b.source === 'api' && b.note && <span className="basis-full text-xs text-amber-800" data-testid="ads-balance-note">새로 못 읽은 까닭: {b.note}</span>}
          {b.link && <a href={b.link} target="_blank" rel="noopener noreferrer" className="text-xs underline" style={{ color: C }}>충전 페이지</a>}
          {canEdit && <button type="button" className="text-xs text-ink-3 underline" onClick={() => setF({ provider: b.provider, label: b.label, balanceKrw: String(Math.round(b.balance)) })}>고치기</button>}
          {/* 402차 #1028: 끊기면 안 되는 계정 — 남은 날 14·7·3일 아래·잔액 0 에 대표 메일 */}
          {canEdit ? <label className="ml-auto inline-flex items-center gap-1 text-xs text-ink-2" title="남은 날이 14일·7일·3일 아래로 내려가거나 잔액이 0원이 되면 회사 대표에게 메일을 보냅니다(3일 아래부터는 채워질 때까지 하루 한 번)">
            <input type="checkbox" checked={!!b.guard} disabled={busy} onChange={(e) => guard(b, e.target.checked)} data-testid="ads-balance-guard" />끊김 방지 메일</label>
            : b.guard ? <span className="ml-auto rounded-full bg-brand-50 px-2 py-0.5 text-[12px] font-medium text-brand-800" data-testid="ads-balance-guard-on">끊김 방지 메일 켜짐</span> : null}</li>))}</ul>
        : <p className="mt-2 text-xs text-ink-3" data-testid="ads-balance-empty">아직 잔액 기록이 없습니다 — 네이버·Meta 는 다음 동기화 때 자동으로 읽고, {base ? '구글 선불·Higgsfield 는' : '구글 선불은'} 직접 입력하세요.</p>}
    </div>
  );
}
