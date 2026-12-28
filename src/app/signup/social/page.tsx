'use client';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, Building2, Loader2, User } from 'lucide-react';
import { AuthCard } from '@/components/AuthCard';
import { Button, Field, cx, inputCls } from '@/components/ui';
import { ApiError, api } from '@/components/client';
import { CompanyFields } from '@/components/SignupFields';
import { SignupSteps } from '@/components/SignupSteps';
import { useInApp } from '@/components/inApp';
import { AiConsentLine } from '@/components/AiConsent';
import { conversionTagsConfigured, fireSignupConversion, readUtm, setAdsConsent, setConversionTags, signupStep } from '@/components/conversion';

/** V29 소셜 확인 뒤 2단계 "회사 만들기" — 확인된 이메일이라 확인 메일 없이 바로 시작(동료 초대는 첫 화면 안내에서) */
function SocialSignup() {
  const inApp = useInApp(); // 298차 #861: 앱 안에서는 '카드 없음'(결제 관련 말) 없음
  const t = useSearchParams().get('t') ?? '';
  const [info, setInfo] = useState<{ providerLabel: string; email: string; name: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<'personal' | 'team'>('team');
  const [f, setF] = useState({ name: '', company: '', size: '', industry: '', industries: [] as string[] });
  const [agree, setAgree] = useState({ terms: false, age14: false, privacy: false, ai: false, marketing: false, alimtalk: false });
  const [aiStt, setAiStt] = useState(false);
  const all = agree.terms && agree.age14 && agree.privacy && agree.ai && agree.marketing;
  const [phone, setPhone] = useState(''); // 304차 #871 결제·약관 안내 알림톡(선택)
  const [contact, setContact] = useState(''); // 359차 승인제 가입: 연락받을 전화
  const [approval, setApproval] = useState(true);
  const [ads, setAds] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/api/auth/oauth/pending?t=${encodeURIComponent(t)}`).then((r) => { setInfo(r); setF((x) => ({ ...x, name: r.name ?? '' })); }).catch((e) => setErr(e.message)); }, [t]);
  // 대표 12/29 가입 화면 점검: 간편 로그인 가입도 '회사 화면' 단계 기록(이메일 가입과 같은 함수 — 실패는 조용히 넘어감). 계정 확인이 끝나 화면이 보일 때 한 번
  const shown = !!info;
  useEffect(() => { if (shown) signupStep('company_view'); }, [shown]);
  const [tagsOn, setTagsOn] = useState(conversionTagsConfigured());
  useEffect(() => { api('/api/auth/signup').then((r) => { setConversionTags(r.tags); setTagsOn(conversionTagsConfigured()); setApproval(r.approval !== false); setAiStt(!!r.aiStt); }).catch(() => {}); }, []); // #449 플랫폼 운영에서 넣은 전환 태그 ID
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (!agree.terms || !agree.privacy || !agree.age14 || !agree.ai) { setErr('필수 약관에 동의해 주세요'); return; }
    if (approval && !contact.trim()) { setErr('연락받을 전화번호를 적어 주세요 — 24시간 안에 연락드립니다'); return; }
    setBusy(true);
    try {
      setAdsConsent(ads);
      await api('/api/auth/oauth/complete', { body: { token: t, name: f.name, mode, company: mode === 'team' ? f.company : undefined, size: mode === 'team' && f.size ? f.size : undefined,
        industry: mode === 'team' && f.industry ? f.industry : undefined, industries: mode === 'team' ? f.industries : undefined, agree: { ...agree, ads }, phone: agree.alimtalk ? phone.trim() : undefined, contact: contact.trim() || undefined, utm: readUtm() } });
      await fireSignupConversion();
      location.href = '/';
    } catch (e) { setErr(e instanceof ApiError ? e.message : '서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.'); setBusy(false); }
  }
  if (!info) return err ? <div className="space-y-3 text-sm"><p className="rounded-input border border-red-200 bg-red-50 p-3 text-red-800" role="alert">{err}</p><Link href="/signup" className="font-semibold text-brand-700 underline">가입 화면으로</Link></div>
    : <p className="flex items-center gap-2 text-sm text-ink-2"><Loader2 className="size-4 animate-spin" />확인 중…</p>;
  const box = (k: keyof typeof agree, label: React.ReactNode, req: boolean) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 shrink-0" checked={agree[k]} onChange={(e) => setAgree({ ...agree, [k]: e.target.checked })} aria-label={typeof label === 'string' ? label : k} data-testid={`agree-${k}`} />
      <span><span className={cx('mr-1 text-xs font-semibold', req ? 'text-red-600' : 'text-ink-3')}>{req ? '[필수]' : '[선택]'}</span>{label}</span></label>
  );
  return (
    <form onSubmit={submit} className="space-y-4" data-testid="social-signup">
      <p className="rounded-input bg-brand-50 p-3 text-sm text-brand-800">{info.providerLabel} 계정 <b>{info.email}</b> 확인됨 — 이 이메일이 로그인·업무 이메일·메일 회신 주소가 됩니다.</p>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="시작 방식">
        {([['team', Building2, '팀으로 시작', '회사·팀·메신저'], ['personal', User, '개인으로 시작', '혼자 쓰는 업무·일정']] as const).map(([k, Icon, ti, d]) => (
          <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)} data-testid={`mode-${k}`}
            className={cx('rounded-card border p-3 text-left', mode === k ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-line hover:border-ink-3')}>
            <Icon className="size-5 text-brand-700" /><div className="mt-1 text-sm font-semibold">{ti}</div><div className="text-xs text-ink-2">{d}</div></button>
        ))}
      </div>
      <Field label="이름"><input className={inputCls + ' h-11'} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={50} aria-label="이름" /></Field>
      {mode === 'team' && <CompanyFields v={f} onChange={(v) => setF({ ...f, ...v })} />}
      <div className="space-y-2 rounded-card border border-line p-3 [&_input[type=checkbox]]:shrink-0">{/* 대표 12/29: 글이 두 줄로 넘어가는 줄(AI 동의·알림톡)도 체크 칸이 줄지 않게 — 이메일 가입 화면과 같음 */}
        {/* 로컬 11/21 #1091(대표 지적): 이메일 가입처럼 [전체 동의] — 필수 3 + AI + 소식(알림톡은 전화번호가 필요해 따로) */}
        <label className="flex items-center gap-2 border-b border-line pb-2 text-sm font-semibold"><input type="checkbox" className="shrink-0" checked={all} onChange={(e) => setAgree({ ...agree, terms: e.target.checked, age14: e.target.checked, privacy: e.target.checked, ai: e.target.checked, marketing: e.target.checked })} aria-label="전체 동의" data-testid="agree-all" />전체 동의</label>
        {box('terms', <><Link href="/terms" target="_blank" className="underline">이용약관</Link> 동의</>, true)}
        {box('privacy', <><Link href="/privacy" target="_blank" className="underline">개인정보 수집·이용</Link> 동의</>, true)}
        {box('age14', '만 14세 이상입니다', true)}
        <AiConsentLine checked={agree.ai} onChange={(v) => setAgree({ ...agree, ai: v })} stt={aiStt} required />{/* 대표 11/23 #1087 필수 */}{/* #1086 */}
        {box('marketing', '새 기능·혜택 소식 받기', false)}
        {box('alimtalk', '결제·가입 안내를 카카오 알림톡으로 받기(관리자, 광고 없음)', false)}
        {agree.alimtalk && <input className={inputCls + ' h-10'} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={20} placeholder="휴대폰 번호 (예: 010-1234-5678)" aria-label="알림톡 받을 휴대폰" data-testid="signup-alimtalk-phone" />}
        {tagsOn && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 shrink-0" checked={ads} onChange={(e) => setAds(e.target.checked)} aria-label="광고 효과 측정" /><span>광고 효과 측정(가입 완료 1회) 동의 <span className="text-ink-3">(선택)</span></span></label>}
      </div>
      {approval && <Field label="연락받을 전화번호 (24시간 안에 연락드립니다)"><input className={inputCls + ' h-11'} value={contact} onChange={(e) => setContact(e.target.value)} inputMode="tel" maxLength={20} placeholder="예: 010-1234-5678" required aria-label="연락받을 전화번호" data-testid="signup-contact" /></Field>}
      {err && <p className="rounded-input border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert">{err}</p>}
      <Button type="submit" className="h-11 w-full text-[15px]" disabled={busy} data-testid="social-signup-submit">{busy ? <><Loader2 className="animate-spin" />{approval ? '신청 중…' : '만드는 중…'}</> : <>{approval ? '14일 무료 체험 신청' : '무료로 시작'}<ArrowRight /></>}</Button>
      <p className="text-center text-xs text-ink-3">{approval ? '신청을 확인한 뒤 24시간 안에 연락드립니다 · 승인되면 그때부터 14일 체험 · 카드 없음' : inApp ? '14일 무료 체험 · 다음 화면에서 동료를 초대할 수 있어요' : '14일 무료 체험 · 카드 없음 · 다음 화면에서 동료를 초대할 수 있어요'}</p>
    </form>
  );
}
export default function SocialSignupPage() {
  return <AuthCard title="회사 정보" sub="회사 정보를 적어 주세요"><SignupSteps at={2} apply /><Suspense><SocialSignup /></Suspense></AuthCard>;
}
