'use client';
import { PlatformFunnel } from '@/components/PlatformFunnel';
import { PlatformConversionTags } from '@/components/PlatformConversionTags';
import { PlatformQualityRules } from '@/components/PlatformQualityRules';
import { Fragment, Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Building2, Check, Copy, KeyRound, X } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { AiForecast } from '@/components/AiForecast';
import { PlatformTenants } from '@/components/PlatformTenants';
import { PlatformHiggsfield } from '@/components/PlatformHiggsfield';
import { PlatformTts } from '@/components/PlatformTts';
import { PlatformIosLogin } from '@/components/PlatformIosLogin';
import { PlatformDataGoTerms } from '@/components/PlatformDataGoTerms';
import { fmtBytes, lim, won } from '@/components/usage';
import { PlatformPayments } from '@/components/Billing';
import { PayTest } from '@/components/PayTest';
import { PlatformSettlement } from '@/components/PlatformSettlement';
import { PlatformSalesSources } from '@/components/sales/PlatformSalesSources';
import { PlatformCollectorSettings } from '@/components/sales/PlatformCollectorSettings';
import { PlatformMktPlans } from '@/components/platform/PlatformMktPlans';
import { MailInquiryImport } from '@/components/platform/MailInquiryImport';
import { PlatformSpeed } from '@/components/platform/PlatformSpeed';
import { PlatformSystemAi } from '@/components/platform/PlatformSystemAi';
import { PlatformAudit } from '@/components/platform/PlatformAudit';
import { PlatformLocationCheck } from '@/components/platform/PlatformLocationCheck';
import { CustomerRequests } from '@/components/platform/CustomerRequests';
import { PlanBands } from '@/components/platform/PlanBands';
import { PlatformMeetingUsage } from '@/components/meet/MeetingUsage';
import { PlatformSalesMigrate } from '@/components/sales/PlatformSalesMigrate';
import { PlatformOpsImport } from '@/components/marketing/PlatformOpsImport';
import { Button, ErrorBox, PageHeader, Skeleton, askConfirm, cx, fmtDateTime, inputCls, toast } from '@/components/ui';

const num = (v: string) => (v.trim() === '' ? null : Number(v));
const cell = 'px-2 py-1.5';
const small = cx(inputCls, 'h-8 px-2 py-1 text-xs');

/** V10 플랫폼 운영(워크인 운영사 전용): 모든 회사 사용량·요금제 지정·요금제 숫자 변경·변경 요청 처리. 결제 연동 없음 */
export default function PlatformPage() { // useSearchParams 를 쓰므로 Suspense 안에서
  return <Suspense><PlatformInner /></Suspense>;
}

/**
 * #565 대표 10/24 "너무 많고 이해하기 어렵다 · 종류별로": 맨 위 '오늘 볼 것' 숫자 + 종류별 탭 5개(탭마다 한 줄 설명).
 * 탭은 주소(?tab=)에 남아 새로 고쳐도 그대로 — 예전 주소 ?tab=paytest(결제 시험)·#support(문의)·#ai-forecast 는 해당 탭으로
 */
const TABS = [
  { key: 'company', label: '회사·가입', desc: '새로 가입한 회사, 회사 목록과 사용량, 가입이 어디서 들어오는지 봅니다.' },
  { key: 'billing', label: '요금·결제', desc: '요금제 금액, 결제·환불 내역, 정산, 결제 시험, 마케팅 요금제를 다룹니다.' },
  { key: 'support', label: '고객 지원', desc: '고객 요청함(문의·상담·메모를 한곳에서 분류·진행), 문의 답변, 요금제 변경 요청, 홈페이지 문의 연결을 관리합니다.' },
  { key: 'ai', label: 'AI·제작 도구', desc: 'AI 비용 예상, 영상·사진·목소리 만들기 연결, 글 품질 규칙을 정합니다.' },
  { key: 'sales', label: '영업 데이터', desc: '공고 수집기 설정과 공공데이터 수집, 예전 영업·마케팅 자료 옮기기를 합니다.' },
  { key: 'speed', label: '속도', desc: '핵심 API 응답 시간(30분마다 검침)과 실제 화면 표시 시간(웹·앱)을 보고, 기준을 넘은 곳을 찾습니다.' }, // #948
] as const;
type TabKey = (typeof TABS)[number]['key'];
const TAB_KEYS = TABS.map((t) => t.key) as readonly string[];

function PlatformInner() {
  const sp = useSearchParams(); const router = useRouter();
  const [hashTab, setHashTab] = useState<TabKey | null>(null);
  useEffect(() => { const h = window.location.hash.slice(1); setHashTab(h === 'support' ? 'support' : h === 'ai-forecast' ? 'ai' : null); }, []);
  const raw = sp.get('tab') ?? '';
  const tab: TabKey = TAB_KEYS.includes(raw) ? (raw as TabKey) : raw === 'paytest' ? 'billing' : hashTab ?? 'company';
  useEffect(() => { const h = window.location.hash.slice(1); if (h) setTimeout(() => document.getElementById(h)?.scrollIntoView({ block: 'start' }), 300); }, [tab]);
  const go = (k: TabKey) => router.replace(`/platform?tab=${k}`, { scroll: false });
  const { data, error, loading, reload } = useApi<any>('/api/platform');
  const [subs, setSubs] = useState<Record<string, any>>({});
  const [plans, setPlans] = useState<Record<string, any>>({});
  const tickets = useApi<{ tickets: any[] }>('/api/support/admin');
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading && !data) return <Skeleton rows={6} />;
  const save = async (url: string, body: unknown, done: () => void) => {
    try { await api(url, { method: 'PUT', body }); done(); reload(); toast.ok('저장했습니다'); } catch (e: any) { toast.error(e.message); }
  };
  const decide = async (id: string, approve: boolean) => {
    try { await api(`/api/platform/requests/${id}`, { body: { approve } }); reload(); toast.ok(approve ? '반영했습니다' : '반려했습니다'); } catch (e: any) { toast.error(e.message); }
  };
  const pctTone = (p: number | null) => (p === null ? 'text-ink-3' : p >= 100 ? 'font-semibold text-red-600' : p >= 80 ? 'text-amber-600' : 'text-ink-2');
  const requestsEl = <>
      {!!data.requests.filter((r: any) => r.status === 'pending').length && (
        <section className="rounded-card border border-amber-200 bg-amber-50 p-3" data-testid="platform-requests">
          <h2 className="text-sm font-semibold">변경 요청</h2>
          {data.requests.filter((r: any) => r.status === 'pending').map((r: any) => (
            <div key={r.id} className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1">{r.tenant_name} · {r.requested_by_name} · {r.plan_code ?? '옵션'}{r.addons && ` · ${Object.entries(r.addons).map(([k, v]) => `${k}×${v}`).join(', ')}`}{r.note && ` — ${r.note}`} <span className="text-xs text-ink-3">{fmtDateTime(r.created_at)}</span></span>
              <Button size="sm" onClick={() => decide(r.id, true)}><Check />반영</Button>
              <Button size="sm" variant="secondary" onClick={() => decide(r.id, false)}><X />반려</Button>
            </div>
          ))}
        </section>
      )}
  </>;
  const supportEl = <>
      <section id="support" className="rounded-card border border-line bg-white shadow-card" data-testid="support-inbox">
        <h2 className="border-b border-line px-3 py-2 text-sm font-semibold">문의 접수함 {tickets.data && <span className="text-xs font-normal text-ink-3">미답변 {tickets.data.tickets.filter((t) => t.status === 'open').length}건</span>}</h2>
        <ul className="divide-y divide-line text-sm">
          {tickets.data?.tickets.slice(0, 30).map((t) => (
            <li key={t.id} className="p-3">
              <div className="flex justify-between gap-2"><b className="font-medium">[{({ question: '사용', bug: '오류', billing: '요금', idea: '제안' } as Record<string, string>)[t.category]}] {t.subject}</b><span className="text-xs text-ink-3">{t.user_name} · {t.tenant} · {fmtDateTime(t.created_at)}</span></div>
              <p className="mt-1 whitespace-pre-wrap text-ink-2">{t.body}</p>
              {t.answer ? <p className="mt-1 rounded bg-green-50 p-2 text-xs">답변: {t.answer}</p> : (
                <form className="mt-2 flex gap-2" onSubmit={async (e) => { e.preventDefault(); const a = (e.currentTarget.elements.namedItem('a') as HTMLInputElement).value;
                  try { await api(`/api/support/${t.id}`, { body: { answer: a } }); tickets.reload(); toast.ok('답변했습니다'); } catch (er: any) { toast.error(er.message); } }}>
                  <input name="a" className={small} placeholder="답변 (문의한 사람에게 알림)" aria-label={`${t.subject} 답변`} /><Button size="sm" type="submit">답변</Button>
                </form>
              )}
            </li>
          ))}
          {!tickets.data?.tickets.length && <li className="p-3 text-ink-3">문의가 없습니다</li>}
        </ul>
      </section>
  </>;
  const usageEl = <>
      <section className="rounded-card border border-line bg-white shadow-card">
        <h2 className="border-b border-line px-3 py-2 text-sm font-semibold">회사별 사용량</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm" data-testid="platform-tenants">
            <thead><tr className="text-left text-xs text-ink-3"><th className={cell}>회사</th><th className={cell}>저장공간</th><th className={cell}>AI(이번 달)</th><th className={cell}>사용자</th><th className={cell}>요금제</th><th className={cell}>추가 옵션</th><th className={cell}>갱신일·상태</th><th /></tr></thead>
            <tbody>
              {data.tenants.map((t: any) => {
                const e = subs[t.id] ?? { planCode: t.planCode, addons: t.addons ?? {}, periodEnd: t.periodEnd ? String(t.periodEnd).slice(0, 10) : '', status: t.status };
                const set = (patch: any) => setSubs({ ...subs, [t.id]: { ...e, ...patch } });
                return (
                  <tr key={t.id} className={cx('border-t border-line align-top', t.overLimit && 'bg-red-50/50')}>
                    <td className={cell}><div className="font-medium">{t.name}</div><div className="text-[12px] text-ink-3">{t.id}{t.overLimit && <b className="ml-1 text-red-600">한도 초과</b>}</div></td>
                    <td className={cx(cell, pctTone(t.pct.storage))}>{fmtBytes(t.usage.storageBytes)} / {lim(t.limits.storageGb, 'GB')}</td>
                    <td className={cx(cell, pctTone(t.pct.ai))}>{t.aiBudget && t.aiBudget.source !== 'legacy'
                      ? <>{won(t.aiBudget.usedKrw)} / {t.aiBudget.limitKrw === null ? '무제한' : won(t.aiBudget.limitKrw)}<div className="text-[12px] text-ink-3">월 AI 예산 · {t.usage.aiRequests}회</div></>
                      : <>{t.usage.aiRequests}회 / {lim(t.limits.aiRequests, '회')}<div className="text-[12px] text-ink-3">${t.usage.aiCostUsd}</div></>}</td>
                    <td className={cx(cell, pctTone(t.pct.users))}>{t.usage.users}명 / {lim(t.limits.users, '명')}</td>
                    <td className={cell}>
                      <select className={small} value={e.planCode} onChange={(x) => set({ planCode: x.target.value })} aria-label={`${t.name} 요금제`}>
                        {data.plans.map((p: any) => <option key={p.code} value={p.code}>{p.name}</option>)}
                      </select>
                    </td>
                    <td className={cell}>
                      {data.addons.map((a: any) => (
                        <label key={a.code} className="mb-0.5 flex items-center gap-1 text-[12px]">
                          <input type="number" min={0} className={cx(small, 'w-14')} value={e.addons[a.code] ?? 0} onChange={(x) => set({ addons: { ...e.addons, [a.code]: Number(x.target.value) } })} aria-label={`${t.name} ${a.name}`} />{a.name}
                        </label>
                      ))}
                    </td>
                    <td className={cell}>
                      <input type="date" className={small} value={e.periodEnd} onChange={(x) => set({ periodEnd: x.target.value })} aria-label={`${t.name} 갱신일`} />
                      <select className={cx(small, 'mt-1')} value={e.status} onChange={(x) => set({ status: x.target.value })} aria-label={`${t.name} 상태`}>
                        <option value="active">사용 중</option><option value="trial">체험</option><option value="suspended">일시 중지</option>
                      </select>
                    </td>
                    <td className={cell}><Button size="sm" onClick={() => save(`/api/platform/tenants/${t.id}`, { ...e, periodEnd: e.periodEnd || null }, () => setSubs((s) => { const n = { ...s }; delete n[t.id]; return n; }))} aria-label={`${t.name} 저장`}>저장</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
  </>;
  const plansEl = <>
      <section className="rounded-card border border-line bg-white shadow-card">
        <h2 className="border-b border-line px-3 py-2 text-sm font-semibold">요금제 (비우면 무제한·별도 협의)</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm" data-testid="platform-plans">
            <thead><tr className="text-left text-xs text-ink-3"><th className={cell}>코드</th><th className={cell}>이름</th><th className={cell}>월 요금(원)</th><th className={cell}>1인 요금</th><th className={cell}>사용자</th><th className={cell}>저장(GB)</th><th className={cell}>AI 요청/월</th><th className={cell}>1인 저장·AI</th><th className={cell} title="대표 10/24 ②: 회사 월 AI 예산(원) — 회사 고정액 또는 1인 금액 × 결제 인원. 비우면 요청 횟수·예전 한도">AI 예산(원) 회사·1인</th><th className={cell}>공개</th><th /></tr></thead>
            <tbody>
              {data.plans.map((p: any) => {
                const e = plans[p.code] ?? { name: p.name, monthlyKrw: p.monthly_krw ?? '', perUserKrw: p.per_user_krw ?? '', puStorage: p.limits.perUserStorageGb ?? '', puAi: p.limits.perUserAi ?? '', users: p.limits.users ?? '', storageGb: p.limits.storageGb ?? '', aiRequests: p.limits.aiRequests ?? '',
                  aiKrw: p.limits.aiBudgetKrw ?? '', puAiKrw: p.limits.perUserAiBudgetKrw ?? '', public: p.public };
                const set = (patch: any) => setPlans({ ...plans, [p.code]: { ...e, ...patch } });
                return (<Fragment key={p.code}>
                  <tr className="border-t border-line">
                    <td className={cx(cell, 'text-xs text-ink-3')}>{p.code}</td>
                    <td className={cell}><input className={small} value={e.name} onChange={(x) => set({ name: x.target.value })} aria-label={`${p.code} 이름`} /></td>
                    <td className={cell}><input className={small} inputMode="numeric" value={e.monthlyKrw} onChange={(x) => set({ monthlyKrw: x.target.value })} aria-label={`${p.code} 월 요금`} /></td>
                    <td className={cell}><input className={small} inputMode="numeric" value={e.perUserKrw} onChange={(x) => set({ perUserKrw: x.target.value })} aria-label={`${p.code} 1인 요금`} /></td>
                    {(['users', 'storageGb', 'aiRequests'] as const).map((k) => <td key={k} className={cell}><input className={small} inputMode="numeric" value={e[k]} onChange={(x) => set({ [k]: x.target.value })} aria-label={`${p.code} ${k}`} /></td>)}
                    <td className={cell}><span className="flex gap-1"><input className={cx(small, 'w-12')} inputMode="numeric" value={e.puStorage} onChange={(x) => set({ puStorage: x.target.value })} aria-label={`${p.code} 1인 저장GB`} /><input className={cx(small, 'w-12')} inputMode="numeric" value={e.puAi} onChange={(x) => set({ puAi: x.target.value })} aria-label={`${p.code} 1인 AI`} /></span></td>
                    <td className={cell}><span className="flex gap-1"><input className={cx(small, 'w-16')} inputMode="numeric" value={e.aiKrw} placeholder="회사" onChange={(x) => set({ aiKrw: x.target.value })} aria-label={`${p.code} 회사 월 AI 예산(원)`} data-testid={`plan-ai-krw-${p.code}`} />
                      <input className={cx(small, 'w-14')} inputMode="numeric" value={e.puAiKrw} placeholder="1인" onChange={(x) => set({ puAiKrw: x.target.value })} aria-label={`${p.code} 1인 월 AI 예산(원)`} data-testid={`plan-ai-krw-pu-${p.code}`} /></span></td>
                    <td className={cell}><input type="checkbox" checked={e.public} onChange={(x) => set({ public: x.target.checked })} aria-label={`${p.code} 공개`} /></td>
                    <td className={cell}><Button size="sm" variant="secondary" onClick={() => save(`/api/platform/plans/${p.code}`, { name: e.name, monthlyKrw: num(String(e.monthlyKrw)), perUserKrw: num(String(e.perUserKrw)), public: e.public,
                      limits: { users: num(String(e.users)), storageGb: num(String(e.storageGb)), aiRequests: num(String(e.aiRequests)),
                        ...(num(String(e.puStorage)) ? { perUserStorageGb: num(String(e.puStorage))! } : {}), ...(num(String(e.puAi)) ? { perUserAi: num(String(e.puAi))! } : {}),
                        ...(num(String(e.aiKrw)) !== null ? { aiBudgetKrw: num(String(e.aiKrw))! } : {}), ...(num(String(e.puAiKrw)) !== null ? { perUserAiBudgetKrw: num(String(e.puAiKrw))! } : {}) } }, () => setPlans((s) => { const n = { ...s }; delete n[p.code]; return n; }))}>저장</Button></td>
                  </tr>
                  {Array.isArray(p.limits.bands) && <tr><td colSpan={11} className="px-2 pb-2"><PlanBands plan={p} onSave={(body, done) => save(`/api/platform/plans/${p.code}`, body, done)} /></td></tr>}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="px-3 py-2 text-xs text-ink-3">추가 옵션: {data.addons.map((a: any) => `${a.name} 월 ${won(a.monthly_krw)}`).join(' · ')} (옵션 숫자 변경은 API PUT /api/platform/addons/:code)</p>
      </section>
  </>;
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <PageHeader title="플랫폼 운영" icon={Building2} sub="워크인을 쓰는 모든 회사를 돌보는 곳입니다. 위 숫자를 누르면 그 칸으로 갑니다. 요금제 숫자는 여기서 바꾸면 바로 적용됩니다." />
      <TodayCards go={go} />
      <PlatformTabs tab={tab} go={go} />
      {tab === 'company' && <><PlatformTenants /><Signups />{usageEl}<PlatformMeetingUsage />{/* 12/04 화상회의 사용량 */}<PlatformFunnel /><PlatformConversionTags /><PlatformAudit /><PlatformLocationCheck /><PlatformIosLogin />{/* #268·#280 아이폰 앱 간편 로그인 */}</>}
      {tab === 'billing' && <>{plansEl}<PlatformPayments /><PlatformSettlement /><Suspense><PayTest /></Suspense><PlatformMktPlans /></>}
      {tab === 'support' && <><CustomerRequests />{/* #1175 고객 요청함 */}{supportEl}{requestsEl}<InquiryLink /><MailInquiryImport /></>}
      {tab === 'ai' && <><AiForecast /><PlatformSystemAi /><PlatformHiggsfield /><PlatformTts /><PlatformQualityRules /></>}
      {tab === 'sales' && <><PlatformCollectorSettings /><PlatformDataGoTerms />{/* #269 공공데이터 활용기간 */}<PlatformSalesSources /><PlatformSalesMigrate /><PlatformOpsImport /></>}
      {tab === 'speed' && <PlatformSpeed />}
    </div>
  );
}

/** V15 신규 가입 목록 · 차단 · 최근 하루 가입 시도 */
function Signups() {
  const { data, reload } = useApi<any>('/api/platform/signups');
  if (!data) return null;
  const trial = async (id: string, body: any) => {
    try { await api(`/api/platform/tenants/${id}/trial`, { body }); reload(); toast.ok('바꿨습니다'); } catch (e: any) { toast.error(e.message); }
  };
  const setStatus = async (id: string, status: string) => {
    if (status === 'blocked' && !confirm('이 공간을 차단할까요? 모든 구성원이 바로 로그아웃됩니다.')) return;
    try { await api(`/api/platform/tenants/${id}/status`, { method: 'PUT', body: { status } }); reload(); toast.ok('바꿨습니다'); } catch (e: any) { toast.error(e.message); }
  };
  // 359차 승인제 가입: 승인 대기·거절 신청 — [승인] = 14일 체험 시작·환영 메일, [거절](사유) = 안내 메일
  const decide = async (t: any, ok: boolean) => {
    const label = t.signup_info?.company ?? t.name;
    if (ok && !confirm(`'${label}' 체험 신청을 승인할까요? 지금부터 14일 체험이 시작되고 환영 메일이 갑니다.`)) return;
    const reason = ok ? null : prompt(`'${label}' 신청을 거절하는 사유(신청자에게 보입니다)`)?.trim();
    if (!ok && !reason) return;
    try { await api(`/api/platform/signups/${t.id}/${ok ? 'approve' : 'reject'}`, { body: ok ? {} : { reason } }); reload(); toast.ok(ok ? '승인했습니다 — 환영 메일을 보냈습니다' : '거절했습니다 — 안내 메일을 보냈습니다'); } catch (e: any) { toast.error(e.message); }
  };
  // 로컬 11/21 #1095: 거절된 신청의 소셜 연결 풀기 — 같은 소셜 계정을 다른 워크인 계정에 연결할 수 있게(애플은 토큰 해지까지)
  const unlinkSocial = async (t: any) => {
    const label = t.signup_info?.company ?? t.name;
    if (!(await askConfirm(`'${label}' 사용자에 붙은 소셜 로그인 연결 ${t.social_links}건을 풀까요?\n\n그 소셜 계정으로는 이 회사에 다시 로그인할 수 없고, 다른 워크인 계정에 연결할 수 있게 됩니다. 애플 연결은 애플 쪽 토큰도 해지합니다. 사용자·회사 자료는 지우지 않습니다.`, { title: '소셜 연결 풀기', ok: '연결 풀기', danger: true }))) return;
    try { const r = await api(`/api/platform/signups/${t.id}/unlink-social`, { body: {} }); reload(); toast.ok(`소셜 연결 ${r.removed}건을 풀었습니다(${r.providers.join('·')}${r.appleTotal ? ` · 애플 토큰 해지 ${r.appleRevoked}/${r.appleTotal}` : ''})`); } catch (e: any) { toast.error(e.message); }
  };
  const reqs = data.tenants.filter((t: any) => t.signup_status === 'pending' || t.signup_status === 'rejected');
  const pendingN = reqs.filter((t: any) => t.signup_status === 'pending').length;
  return (<>
    <section id="signup-requests" className={cx('rounded-card border bg-white shadow-card', pendingN ? 'border-amber-300' : 'border-line')} data-testid="platform-signup-requests">
      <h2 className="border-b border-line px-3 py-2 text-sm font-semibold">가입 신청 {pendingN ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900" data-testid="signup-pending-count">승인 대기 {pendingN}</span> : <span className="ml-1 text-xs font-normal text-ink-3">승인 대기 없음</span>}
        <span className="ml-2 text-xs font-normal text-ink-3">{data.approval ? '승인제 가입 켜짐 — 신청자에게 "24시간 안에 연락드립니다" 안내' : '승인제 가입 꺼짐(SIGNUP_APPROVAL=0) — 가입하면 바로 체험'}</span></h2>
      <ul className="divide-y divide-line">{reqs.map((t: any) => { const i = t.signup_info ?? {}; return (
        <li key={t.id} className="flex flex-wrap items-start gap-3 px-3 py-2.5 text-sm" data-testid="signup-request" data-tenant={t.id}>
          <div className="min-w-0 flex-1">
            <div className="font-medium">{i.company ?? t.name} <span className={cx('ml-1 rounded-full px-1.5 py-0.5 text-[12px] font-medium', t.signup_status === 'pending' ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-ink-2')}>{t.signup_status === 'pending' ? '승인 대기' : '거절'}</span></div>
            <div className="mt-0.5 text-xs text-ink-2">{i.name ?? t.owner_name} · {i.email ?? t.owner_email}{t.signup_pending && <span className="ml-1 text-amber-700">메일 미확인</span>} · 연락처 <b data-testid="signup-request-contact">{i.contact ?? '없음'}</b></div>
            <div className="mt-0.5 text-xs text-ink-3">{i.mode === 'personal' ? '개인' : '팀'}{i.size ? ` · ${i.size}명` : ''}{i.industry ? ` · ${[i.industry, ...(i.industries ?? [])].join(', ')}` : ''} · {({ email: '이메일', google: '구글', kakao: '카카오', naver: '네이버', apple: '애플' } as Record<string, string>)[i.via] ?? '이메일'} 가입{i.utm && Object.values(i.utm).some(Boolean) ? ` · 유입 ${Object.entries(i.utm).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(' ')}` : ''} · {fmtDateTime(t.created_at)}</div>
            {t.signup_status === 'rejected' && <div className="mt-0.5 text-xs text-ink-3">거절 사유: {t.signup_reason}{t.signup_decided_by_name ? ` (${t.signup_decided_by_name})` : ''}</div>}
          </div>
          <div className="flex gap-1.5">
            <Button size="sm" onClick={() => decide(t, true)} data-testid="signup-approve">{t.signup_status === 'rejected' ? '다시 승인' : '승인'}</Button>
            {t.signup_status === 'pending' && <Button size="sm" variant="secondary" onClick={() => decide(t, false)} data-testid="signup-reject">거절</Button>}
            {t.signup_status === 'rejected' && t.social_links > 0 && <Button size="sm" variant="ghost" onClick={() => unlinkSocial(t)} data-testid="signup-unlink-social" title="이 회사 사용자에 붙은 소셜 로그인(카카오·구글·네이버·애플)을 풉니다">소셜 연결 풀기 {t.social_links}</Button>}
          </div>
        </li>); })}{!reqs.length && <li className="px-3 py-2 text-xs text-ink-3">신청이 없습니다</li>}</ul>
    </section>
    <section className="rounded-card border border-line bg-white shadow-card" data-testid="platform-signups">
      <h2 className="border-b border-line px-3 py-2 text-sm font-semibold">신규 가입 {data.tenants.length}곳
        <span className="ml-2 text-xs font-normal text-ink-3">최근 24시간 시도: {data.attempts.map((a: any) => `${({ ok: '성공', exists: '이미 있음', bot: '봇', rate: '제한', resend: '재발송' } as Record<string, string>)[a.reason] ?? a.reason} ${a.n}`).join(' · ') || '없음'}</span></h2>
      <div className="max-h-96 overflow-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead><tr className="text-left text-xs text-ink-3"><th className={cell}>공간</th><th className={cell}>대표</th><th className={cell}>사람·업무</th><th className={cell}>가입</th><th className={cell}>체험·요금</th><th className={cell}>상태</th><th /></tr></thead>
          <tbody>
            {data.tenants.map((t: any) => (
              <tr key={t.id} className={cx('border-t border-line', t.status !== 'active' && 'bg-slate-50 text-ink-3')}>
                <td className={cell}><div className="font-medium">{t.name}</div><div className="text-[12px] text-ink-3">{t.kind === 'personal' ? '개인' : '팀'} · {t.id}</div></td>
                <td className={cell}>{t.owner_email}{t.signup_pending && <span className="ml-1 text-[12px] text-amber-700">메일 미확인</span>}</td>
                <td className={cell}>{t.users}명 · 업무 {t.tasks}</td>
                <td className={cell}><div>{fmtDateTime(t.created_at)}</div><div className="text-[12px] text-ink-3">{t.created_ip}</div></td>
                <td className={cell} data-testid={`trial-${t.id}`}>
                  <div className="text-xs">{t.signup_status === 'rejected' ? <span className="text-ink-3" data-testid="trial-rejected">거절(체험 없음)</span> : t.sub_status === 'trial' ? (t.trial_ends_at ? `체험 ~${String(t.trial_ends_at).slice(0, 10)}` : '승인 대기(체험 전)') : t.sub_status === 'expired' ? '체험 끝(읽기 전용)' : t.plan_code ?? '-'}{t.chosen_plan && <span className="ml-1 text-brand-700">신청: {t.chosen_plan}</span>}</div>
                  {/* 로컬 11/21: 거절된 신청은 체험 단추 없음 — 다시 열려면 위 '가입 신청'의 [다시 승인] */}
                  {t.signup_status !== 'rejected' && <div className="mt-1 flex flex-wrap gap-1">
                    {[7, 14].map((d) => <Button key={d} size="sm" variant="ghost" onClick={() => trial(t.id, { action: 'extend', days: d })}>+{d}일</Button>)}
                    {t.sub_status !== 'expired' && <Button size="sm" variant="ghost" onClick={() => trial(t.id, { action: 'end' })}>종료</Button>}
                    <Button size="sm" variant="ghost" onClick={() => { const code = prompt('전환할 요금제 코드 (personal · team · business)', t.chosen_plan ?? 'team'); if (code) trial(t.id, { action: 'convert', planCode: code }); }}>유료 전환</Button>
                  </div>}
                </td>
                <td className={cell}>{({ active: '사용 중', blocked: '차단', deleted: '삭제' } as Record<string, string>)[t.status] ?? t.status}</td>
                <td className={cell}>{t.status === 'active' ? <Button size="sm" variant="secondary" onClick={() => setStatus(t.id, 'blocked')}>차단</Button> : t.status === 'blocked' ? <Button size="sm" variant="secondary" onClick={() => setStatus(t.id, 'active')}>해제</Button> : null}</td>
              </tr>
            ))}
            {!data.tenants.length && <tr><td className={cx(cell, 'text-ink-3')} colSpan={7}>아직 가입한 공간이 없습니다</td></tr>}
          </tbody>
        </table>
      </div>
      {!!data.ips.length && <p className="border-t border-line px-3 py-2 text-xs text-ink-3">IP별(24시간): {data.ips.map((x: any) => `${x.ip ?? '?'} ${x.n}회(성공 ${x.ok})`).join(' · ')}</p>}
    </section>
  </>);
}

/** 16차: 다짐·하이링크 웹사이트 문의 → 워크인 업무. 다짐 회사 슈퍼관리자에게만 보인다(다른 회사는 API 404 → 섹션 없음) */
function InquiryLink() {
  const { data, reload } = useApi<any>('/api/platform/inquiries');
  const [shown, setShown] = useState<{ site: string; token: string } | null>(null);
  const [asg, setAsg] = useState<{ a: Record<string, string[]>; m: Record<string, string>; tm: Record<string, string | null> } | null>(null);
  const [scope, setScope] = useState<string>(''); // #291 '' = 공통, 그 밖 = 사이트(빈 값은 공통 설정 따름)
  if (!data) return null;
  const common = { a: data.assignees ?? {}, m: data.modes ?? {}, tm: data.teamIds ?? {} };
  const cur = asg ?? (scope ? { a: data.siteAssignees?.[scope] ?? {}, m: {}, tm: data.siteTeamIds?.[scope] ?? {} } : common);
  const hqTeam = (data.teams ?? []).find((x: any) => x.kind === 'hq');
  const setList = (t: string, list: string[]) => setAsg({ ...cur, a: { ...cur.a, [t]: list } });
  const uname = (id: string) => data.users.find((u: any) => u.id === id)?.name ?? '?';
  const tname = (id: string | null | undefined) => (data.teams ?? []).find((x: any) => x.id === id)?.name;
  const SITE: Record<string, string> = Object.fromEntries((data.sites ?? []).map((x: any) => [x.key, x.label]));
  const pickScope = (s: string) => { if (s === scope) return; if (asg && !confirm('저장하지 않은 담당자·배정 팀 변경이 있습니다. 버리고 바꿀까요?')) return; setAsg(null); setScope(s); };
  const commonPeople = (t: string) => { const l: string[] = common.a[t] ?? []; return l.length ? `${uname(l[0])}${l.length > 1 ? ` 외 ${l.length - 1}명` : ''}` : '대표'; };
  const commonTeam = (t: string) => tname(common.tm[t]) ?? (hqTeam ? hqTeam.name : '주 담당자의 주 소속 팀');
  const issue = async (site: string) => {
    try { const r = await api('/api/platform/inquiries/tokens', { body: { site } }); setShown({ site, token: r.token }); reload(); } catch (e: any) { toast.error(e.message); }
  };
  const revoke = async (id: string) => {
    if (!confirm('이 토큰을 폐기할까요? 이 토큰을 쓰는 사이트의 문의가 더 이상 워크인에 등록되지 않습니다.')) return;
    try { await api(`/api/platform/inquiries/tokens/${id}`, { method: 'DELETE' }); reload(); toast.ok('폐기했습니다'); } catch (e: any) { toast.error(e.message); }
  };
  const saveAsg = async () => {
    try { await api('/api/platform/inquiries/assignees', { method: 'PUT', body: { assignees: Object.fromEntries(data.types.map((t: string) => [t, cur.a[t] ?? []])), modes: Object.fromEntries(data.types.map((t: string) => [t, cur.m[t] ?? 'together'])), teams: Object.fromEntries(data.types.map((t: string) => [t, cur.tm[t] ?? null])), site: scope || null } }); setAsg(null); reload(); toast.ok('저장했습니다'); } catch (e: any) { toast.error(e.message); }
  };
  return (
    <section className="rounded-card border border-line bg-white shadow-card" data-testid="inquiry-link">
      <h2 className="border-b border-line px-3 py-2 text-sm font-semibold">웹사이트 문의 연동 <span className="text-xs font-normal text-ink-3">다짐·하이링크 사이트 문의 → &lsquo;웹사이트 문의&rsquo; 프로젝트에 업무로 자동 등록</span></h2>
      <div className="space-y-3 p-3 text-sm">
        <p className="text-xs text-ink-3">주소: <code className="break-all">POST {data.endpoint || '/api/integrations/inquiries'}</code> · 헤더 <code>Authorization: Bearer 토큰</code> · 같은 lead_id 는 한 번만 등록</p>
        {shown && (
          <div className="rounded border border-amber-300 bg-amber-50 p-2" data-testid="inquiry-token-shown">
            <p className="text-xs font-semibold text-amber-800">{SITE[shown.site]} 토큰 — 지금 한 번만 보입니다. 사이트 환경변수에 넣어 주세요.</p>
            <div className="mt-1 flex items-center gap-2"><code className="min-w-0 flex-1 break-all rounded bg-white px-2 py-1 text-xs">{shown.token}</code>
              <Button size="sm" variant="secondary" onClick={() => { navigator.clipboard?.writeText(shown.token); toast.ok('복사했습니다'); }}><Copy />복사</Button>
              <Button size="sm" variant="ghost" onClick={() => setShown(null)}>닫기</Button></div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {Object.keys(SITE).map((s) => <Button key={s} size="sm" variant="secondary" onClick={() => issue(s)}><KeyRound />{SITE[s]} 토큰 발급</Button>)}
        </div>
        <ul className="divide-y divide-line rounded border border-line">
          {data.tokens.map((t: any) => (
            <li key={t.id} className={cx('flex flex-wrap items-center gap-2 px-2 py-1.5', t.revoked_at && 'text-ink-3')}>
              <span className="min-w-0 flex-1">{t.name} <span className="text-xs text-ink-3">…{t.hint} · 발급 {fmtDateTime(t.created_at)}{t.created_by_name && ` · ${t.created_by_name}`} · 마지막 사용 {t.last_used_at ? fmtDateTime(t.last_used_at) : '없음'}</span></span>
              {t.revoked_at ? <span className="text-xs">폐기됨</span> : <Button size="sm" variant="ghost" onClick={() => revoke(t.id)}>폐기</Button>}
            </li>
          ))}
          {!data.tokens.length && <li className="px-2 py-1.5 text-ink-3">발급한 토큰이 없습니다</li>}
        </ul>
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="문의 사이트" data-testid="inquiry-scope">
            <span className="text-ink-2">문의 사이트</span>
            {[{ key: '', label: '공통' }, ...(data.sites ?? [])].map((x: any) => (
              <button key={x.key || 'common'} type="button" aria-pressed={scope === x.key} onClick={() => pickScope(x.key)} data-testid={`inquiry-scope-${x.key || 'common'}`}
                className={cx('rounded-full border px-2.5 py-0.5', scope === x.key ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-line hover:bg-slate-50')}>{x.label}</button>
            ))}
            <span className="text-ink-3">{scope ? `${SITE[scope]} 문의만 — 비워 둔 칸은 공통 설정을 따릅니다` : '모든 사이트 기본값 — 사이트별로 다르게 하려면 사이트를 고르세요'}</span>
          </div>
          <h3 className="text-xs font-semibold text-ink-2">유형별 기본 담당자 <span className="font-normal text-ink-3">(여러 명 가능 · 첫 사람이 주 담당 · 비워 두면 대표 · 알림은 전원 · 업무는 배정 부서·팀에 — 기본 본사)</span></h3>
          <div className="mt-1 space-y-2">
            {data.types.map((t: string) => {
              const list: string[] = cur.a[t] ?? [];
              return (
                <div key={t} className="rounded border border-line p-2 text-xs" data-testid={`inquiry-asg-${t}`}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <b className="w-28 shrink-0 font-medium">{t}</b>
                    {!list.length && <span className="text-ink-3">{scope ? `공통 설정 따름(${commonPeople(t)})` : '대표'}</span>}
                    {list.map((id, k) => (
                      <span key={id} className={cx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5', k === 0 ? 'border-brand-300 bg-brand-50' : 'border-line bg-white')}>
                        {k === 0 && <span className="text-[12px] text-brand-700">주</span>}{uname(id)}
                        {k > 0 && <button type="button" className="text-ink-3" aria-label={`${uname(id)} 주 담당으로`} title="주 담당으로" onClick={() => setList(t, [id, ...list.filter((x) => x !== id)])}>↑</button>}
                        <button type="button" className="text-ink-3" aria-label={`${uname(id)} 빼기`} onClick={() => setList(t, list.filter((x) => x !== id))}><X className="size-3" /></button>
                      </span>
                    ))}
                    <select className={cx(small, 'w-auto')} value="" onChange={(e) => e.target.value && setList(t, [...list, e.target.value])} aria-label={`${t} 담당자 추가`}>
                      <option value="">+ 사람 추가</option>
                      {data.users.filter((u: any) => !list.includes(u.id)).map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                  </div>
                  <label className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="w-28 shrink-0 text-ink-2">배정 부서·팀</span>
                    <select className={cx(small, 'w-auto max-w-full')} value={cur.tm[t] ?? ''} onChange={(e) => setAsg({ ...cur, tm: { ...cur.tm, [t]: e.target.value || null } })} aria-label={`${t} 배정 부서·팀`} data-testid={`inquiry-team-${t}`}>
                      <option value="">{scope ? `공통 설정 따름(${commonTeam(t)})` : `기본${hqTeam ? ` — ${hqTeam.name}(본사)` : ' — 주 담당자의 주 소속 팀'}`}</option>
                      {(data.teams ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </label>
                  {list.length > 1 && <p className="mt-1.5 pl-[7.5rem] text-xs text-ink-2" data-testid="inquiry-shared-note">공동 업무 1건 — 첫 사람이 주 담당, 나머지는 함께 담당(280차 #827)</p>}
                </div>
              );
            })}
          </div>
          {asg && <Button size="sm" className="mt-2" onClick={saveAsg}>담당자·배정 팀 저장</Button>}
        </div>
        {!!data.recent.length && (
          <div>
            <h3 className="text-xs font-semibold text-ink-2">최근 문의</h3>
            <ul className="mt-1 space-y-0.5 text-xs">
              {data.recent.map((q: any) => (
                <li key={q.lead_id}>{fmtDateTime(q.created_at)} · {SITE[q.site]} · {q.inquiry_type} · {q.task_id ? <a className="text-accent-600 underline" href={`/tasks/${q.task_id}`}>{q.title}</a> : q.organization ?? q.lead_id}{q.assignee_name && ` · ${q.assignee_name}`}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

/** #565 '오늘 볼 것' 숫자 — 누르면 그 탭으로 */
function TodayCards({ go }: { go: (k: TabKey) => void }) {
  const { data } = useApi<{ signups: number; payFailed: number; pastDue: number; openTickets: number; collectorFailed: number; aiKrw: number; contactDue?: number }>('/api/platform/today');
  const cards: { k: TabKey; label: string; value: string; sub: string; warn: boolean }[] = [
    { k: 'company', label: '새로 가입한 회사', value: `${data?.signups ?? '–'}곳`, sub: data?.contactDue ? `최근 7일 · 오늘까지 연락할 곳 ${data.contactDue}곳` : '최근 7일', warn: !!data?.contactDue }, // #656
    { k: 'billing', label: '결제 실패', value: `${data?.payFailed ?? '–'}건`, sub: data ? `최근 7일 · 밀린 결제 ${data.pastDue}곳` : '최근 7일', warn: !!data && (data.payFailed > 0 || data.pastDue > 0) },
    { k: 'support', label: '답하지 않은 문의', value: `${data?.openTickets ?? '–'}건`, sub: '지금', warn: !!data && data.openTickets > 0 },
    { k: 'sales', label: '공고 수집 실패', value: `${data?.collectorFailed ?? '–'}개`, sub: '최근 24시간', warn: !!data && data.collectorFailed > 0 },
    { k: 'ai', label: '이번 달 AI 비용', value: data ? won(data.aiKrw) : '–', sub: '모든 회사 합계', warn: false },
  ];
  return (
    <section aria-label="오늘 볼 것" data-testid="platform-today">
      <h2 className="mb-2 text-sm font-semibold">오늘 볼 것</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {cards.map((c) => (
          <button key={c.label} type="button" onClick={() => go(c.k)} className={cx('rounded-card border p-3 text-left shadow-card transition hover:border-accent-300', c.warn ? 'border-amber-300 bg-amber-50' : 'border-line bg-white')} data-testid={`today-${c.k}`}>
            <div className="text-xs text-ink-2">{c.label}</div>
            <div className="mt-0.5 text-xl font-bold tabular-nums">{c.value}</div>
            <div className="text-[12px] text-ink-3">{c.sub}</div>
          </button>
        ))}
      </div>
    </section>
  );
}

/** #565 종류별 탭 5개 + 탭마다 한 줄 설명 */
function PlatformTabs({ tab, go }: { tab: TabKey; go: (k: TabKey) => void }) {
  return (
    <div>
      <div role="tablist" aria-label="플랫폼 운영 종류" className="chip-row flex gap-1 overflow-x-auto border-b border-line" data-testid="platform-tabs">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => go(t.key)}
            className={cx('shrink-0 border-b-2 px-3 py-2 text-sm font-medium', tab === t.key ? 'border-accent-600 text-accent-700' : 'border-transparent text-ink-2 hover:text-slate-900')} data-testid={`platform-tab-${t.key}`}>{t.label}</button>
        ))}
      </div>
      <p className="mt-2 text-sm text-ink-2" data-testid="platform-tab-desc">{TABS.find((t) => t.key === tab)!.desc}</p>
    </div>
  );
}
