'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Building2, CheckCircle2, Loader2, MailCheck, User } from 'lucide-react';
import { AuthCard, PasswordInput } from '@/components/AuthCard';
import { Button, Field, cx, inputCls } from '@/components/ui';
import { ApiError, api } from '@/components/client';
import { OrDivider, SocialButtons } from '@/components/SocialButtons';
import { CompanyFields } from '@/components/SignupFields';
import { captureUtm, conversionTagsConfigured, fireSignupConversion, readUtm, setAdsConsent, setConversionTags, signupStep } from '@/components/conversion';
import { SignupSteps } from '@/components/SignupSteps';
import { useInApp } from '@/components/inApp';
import { APP_GET_PATH } from '@/lib/storeLinks';
import { AiConsentLine } from '@/components/AiConsent';
import { EmailTypoHint } from '@/components/EmailTypoHint';

/** V15 공개 가입 → V32 3 한 화면씩: ① 계정(소셜·이메일·약관) → ② 회사(개인/팀·이름·규모·업종) → 확인 메일. ③ 연락 채널·④ 동료 초대는 첫 로그인 안내에서 */
export default function SignupPage() {
  const inApp = useInApp(); // 298차 #861: 안드로이드 앱 안 가입(무료 체험)은 그대로, 카드·요금제 문구만 없음
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loadFail, setLoadFail] = useState(false); // 가입 열림 조회 실패(닫힘과 다름)
  const [retrying, setRetrying] = useState(false);
  const [mode, setMode] = useState<'personal' | 'team'>('personal');
  const [f, setF] = useState({ name: '', email: '', password: '', company: '', size: '', industry: '', industries: [] as string[], website: '' });
  const [social, setSocial] = useState(0);
  const [agree, setAgree] = useState({ terms: false, age14: false, privacy: false, ai: false, marketing: false, alimtalk: false });
  const [aiStt, setAiStt] = useState(false);
  const [phone, setPhone] = useState(''); // 304차 #871 결제·약관 안내 알림톡(선택)
  const [contact, setContact] = useState(''); // 359차 승인제 가입: 연락받을 전화(24시간 안에 연락)
  const [approval, setApproval] = useState(true);
  const [ads, setAds] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [domainJoin, setDomainJoin] = useState<string | null>(null); // #1176 회사 메일 도메인 합류(그 도메인을 등록한 회사 이름)
  const [done, setDone] = useState<{ message: string; devLink?: string } | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const opened = useRef(Date.now());
  // 대표 12/29 가입 화면 점검: 로봇 판정용 '걸린 시간'은 이 기기 시계끼리만 뺀다 — 기기 시계가 서버보다 빠르면 진짜 신청이 조용히 버려졌다
  const openedTick = useRef(typeof performance !== 'undefined' ? performance.now() : null);
  useEffect(() => { captureUtm(); }, []);
  useEffect(() => { if (enabled) signupStep(step === 1 ? 'account_view' : 'company_view'); }, [step, enabled]);
  // 대표 12/29 가입 화면 점검: 조회 실패를 '가입 닫힘'으로 안내하던 것을 나눔 — 실패면 연결 안내 + [다시 시도]
  const loadOpen = useCallback(() => api('/api/auth/signup').then((r) => { setConversionTags(r.tags); setEnabled(!!r.enabled); setApproval(r.approval !== false); setAiStt(!!r.aiStt); setLoadFail(false); }).catch(() => setLoadFail(true)), []);
  useEffect(() => { void loadOpen(); }, [loadOpen]);
  function retryOpen() { setRetrying(true); void loadOpen().finally(() => setRetrying(false)); }
  const all = agree.terms && agree.age14 && agree.privacy && agree.ai && agree.marketing;

  function toCompany(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (!agree.terms || !agree.privacy || !agree.age14 || !agree.ai) { setErr('필수 약관에 동의해 주세요'); return; }
    if (f.password.length < 8) { setErr('비밀번호는 8자 이상이어야 합니다'); return; }
    setStep(2); window.scrollTo({ top: 0 });
  }
  /** #1176: 등록된 회사 도메인 메일 → 그 회사에 합류 신청(확인 메일 → 관리자 승인) */
  async function joinDomain() {
    setBusy(true); setErr(null);
    try { const r = await api('/api/join/domain', { body: { email: f.email, name: f.name, password: f.password, agree: { terms: agree.terms, age14: agree.age14, privacy: agree.privacy, ai: agree.ai } } }); setDomainJoin(null); setDone({ message: r.message, devLink: r.devVerify }); }
    catch (e) { setErr(e instanceof ApiError ? e.message : '서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.'); } finally { setBusy(false); }
  }
  async function submit(e: React.FormEvent, newCompany = false) {
    e.preventDefault(); setErr(null);
    if (!agree.terms || !agree.privacy || !agree.age14 || !agree.ai) { setStep(1); setErr('필수 약관에 동의해 주세요'); return; }
    if (mode === 'team' && !f.company.trim()) { setErr('회사(팀) 이름을 입력하세요'); return; }
    if (approval && !contact.trim()) { setErr('연락받을 전화번호를 적어 주세요 — 24시간 안에 연락드립니다'); return; }
    setBusy(true);
    try {
      setAdsConsent(ads);
      const r = await api('/api/auth/signup', { body: { ...f, company: mode === 'team' ? f.company : undefined, size: mode === 'team' && f.size ? f.size : undefined, industry: mode === 'team' && f.industry ? f.industry : undefined, industries: mode === 'team' ? f.industries : undefined, mode, agree: { ...agree, ads }, phone: agree.alimtalk ? phone.trim() : undefined, contact: contact.trim() || undefined, openedAt: opened.current, elapsedMs: openedTick.current === null ? undefined : Math.round(performance.now() - openedTick.current), utm: readUtm(), ...(newCompany ? { newCompany: true } : {}) } });
      await fireSignupConversion().catch(() => {}); // #449 회사가 만들어진 이 순간(광고를 누른 그 브라우저) — 확인 메일을 다른 기기에서 열어도 전환이 빠지지 않게
      setDone(r);
    } catch (e) { if (e instanceof ApiError && e.code === 'domain_join') { setDomainJoin(e.detail?.company ?? '회사'); return; } setErr(e instanceof ApiError ? e.message : '서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.'); } finally { setBusy(false); }
  }

  if (loadFail && enabled === null) return (
    <AuthCard title="가입 화면을 불러오지 못했습니다" sub="잠시 후 다시 시도해 주세요">
      <p className="text-sm text-ink-2" role="alert" data-testid="signup-load-fail">[다시 시도]를 눌러도 계속 안 되면 인터넷 연결을 확인해 주세요.</p>
      <Button type="button" className="mt-4 h-11 w-full text-[15px]" disabled={retrying} onClick={retryOpen} data-testid="signup-retry">{retrying ? <><Loader2 className="animate-spin" />다시 확인하는 중…</> : '다시 시도'}</Button>
      <Link href="/login" className="mt-4 inline-block text-sm font-semibold text-brand-700 underline">로그인으로</Link>
    </AuthCard>
  );
  if (enabled === false) return (
    <AuthCard title="가입 준비 중" sub="공개 가입은 곧 열립니다">
      <p className="text-sm text-ink-2">지금은 초대받은 계정만 쓸 수 있습니다.</p>
      <Link href="/login" className="mt-4 inline-block text-sm font-semibold text-brand-700 underline">로그인으로</Link>
    </AuthCard>
  );
  if (done) return (
    <AuthCard title={approval ? '체험 신청을 받았습니다' : '메일을 확인해 주세요'} sub={f.email}>
      <div className="flex gap-3 rounded-card border border-green-200 bg-green-50 p-4 text-sm text-green-900" data-testid="signup-done">
        <MailCheck className="size-5 shrink-0" /><p>{done.message}</p>
      </div>
      {done.devLink && <p className="mt-3 text-xs text-ink-3">개발용 확인 링크: <a href={done.devLink} className="underline" data-testid="dev-verify-link">{done.devLink}</a></p>}
      <p className="mt-4 text-xs text-ink-3">메일이 안 오면 스팸함을 확인하거나, <Link href={`/login?resend=${encodeURIComponent(f.email)}`} className="underline">로그인 화면</Link>에서 다시 받으세요.</p>
      {/* 로컬 37번(대표 11/29 '워크인 검색 상위'): 기다리는 동안 휴대폰 앱 받기 — 설치 유입이 스토어 순위 신호 */}
      {!inApp && <p className="mt-2 text-xs text-ink-3" data-testid="signup-done-app">기다리는 동안 <a href={APP_GET_PATH} className="font-semibold text-brand-700 underline">휴대폰 앱 받기</a> — 알림을 앱으로 받습니다.</p>}
    </AuthCard>
  );
  const after = mode === 'team' ? '연락 채널 연결과 동료 초대는' : '연락 채널 연결은'; // 대표 12/29: 번호(③·④) 없이 — 개인 공간은 첫 로그인 안내에 동료 초대가 없음
  const box = (k: keyof typeof agree, label: React.ReactNode, req: boolean) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 shrink-0" checked={agree[k]} onChange={(e) => setAgree({ ...agree, [k]: e.target.checked })} aria-label={typeof label === 'string' ? label : k} data-testid={`agree-${k}`} />
      <span><span className={cx('mr-1 text-xs font-semibold', req ? 'text-red-600' : 'text-ink-3')}>{req ? '[필수]' : '[선택]'}</span>{label}</span></label>
  );
  return (
    <AuthCard title={step === 1 ? (approval ? '14일 무료 체험 신청' : '14일 무료 체험') : '회사 정보'} sub={step === 1 ? (approval ? '신청을 확인한 뒤 24시간 안에 연락드립니다 · 승인되면 그때부터 14일 체험' : inApp ? '비즈니스 기능 전부 · 회사 계정을 만들고 동료를 초대하세요' : '카드 등록 없이 비즈니스 기능 전부 · 끝나면 요금제를 고르세요') : '혼자 쓰면 개인, 동료와 함께면 팀으로 신청하세요'}>
      <SignupSteps at={step} apply />
      {step === 1 ? (
      <form onSubmit={toCompany} className="space-y-4" data-testid="signup-step-account">
        {/* V29: 소셜로 시작하면 그 이메일이 계정·업무 이메일이 되고 확인 메일 없이 바로 회사 만들기로 */}
        <SocialButtons verb="시작" onReady={setSocial} />
        {social > 0 && <OrDivider />}
        <Field label="이름"><input className={inputCls + ' h-11'} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={50} autoComplete="name" aria-label="이름" /></Field>
        <Field label="이메일"><input className={inputCls + ' h-11'} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required autoComplete="email" aria-label="이메일" />
          <EmailTypoHint value={f.email} onFix={(v) => setF({ ...f, email: v })} testid="signup-email-typo" /></Field>
        <Field label="비밀번호 (8자 이상)"><PasswordInput value={f.password} onChange={(v) => setF({ ...f, password: v })} autoComplete="new-password" minLength={8} /></Field>
        {/* 봇 방지: 사람에게는 안 보이는 칸 */}
        <div aria-hidden className="absolute -left-[9999px] h-0 overflow-hidden"><label>웹사이트<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} name="website" /></label></div>
        {/* 대표 12/29 가입 화면 점검: 글이 두 줄로 넘어가는 줄(AI 동의·알림톡)은 체크 칸이 눌려 작아 보였다 → 모든 체크 칸이 줄지 않게(AI 줄은 따로 만든 부품이라 여기서 함께 잡음) */}
        <div className="space-y-2 rounded-card border border-line p-3 [&_input[type=checkbox]]:shrink-0">
          <label className="flex items-center gap-2 border-b border-line pb-2 text-sm font-semibold"><input type="checkbox" className="shrink-0" checked={all} onChange={(e) => setAgree({ ...agree, terms: e.target.checked, age14: e.target.checked, privacy: e.target.checked, ai: e.target.checked, marketing: e.target.checked })} aria-label="전체 동의" />전체 동의</label>
          {box('terms', <><Link href="/terms" target="_blank" className="underline">이용약관</Link> 동의</>, true)}
          {box('privacy', <><Link href="/privacy" target="_blank" className="underline">개인정보 수집·이용</Link> 동의</>, true)}
          {box('age14', '만 14세 이상입니다', true)}
          <AiConsentLine checked={agree.ai} onChange={(v) => setAgree({ ...agree, ai: v })} stt={aiStt} required />{/* 대표 11/23 #1087 필수 */}{/* #1086 약관처럼 한 줄 + 자세히(접힘) */}
          {box('marketing', '새 기능·혜택 소식 받기', false)}
          {box('alimtalk', '결제·가입 안내를 카카오 알림톡으로 받기(관리자, 광고 없음)', false)}
          {agree.alimtalk && <input className={inputCls + ' h-10'} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={20} placeholder="휴대폰 번호 (예: 010-1234-5678)" aria-label="알림톡 받을 휴대폰" data-testid="signup-alimtalk-phone" />}
          {conversionTagsConfigured() && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 shrink-0" checked={ads} onChange={(e) => setAds(e.target.checked)} aria-label="광고 효과 측정" data-testid="agree-ads" /><span>광고 효과 측정(가입 완료 1회 — Meta·Google·네이버 태그) 동의 <span className="text-ink-3">(선택)</span></span></label>}
        </div>
        {err && <p className="rounded-input border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert">{err}</p>}
        <Button type="submit" className="h-11 w-full text-[15px]" disabled={enabled === null} data-testid="signup-next">{approval ? '다음: 회사 정보' : '다음: 회사 만들기'}<ArrowRight /></Button>
        <p className="text-center text-sm text-ink-2">이미 계정이 있나요? <Link href="/login" className="font-semibold text-brand-700 underline">로그인</Link></p>
        <ul className="space-y-1 text-xs text-ink-3"><li className="flex gap-1.5"><CheckCircle2 className="size-3.5" />14일 체험: 10명 · 저장 20GB · AI 포함 · 카드 없음</li><li className="flex gap-1.5"><CheckCircle2 className="size-3.5" />이후 업무 요금제 1~5인 월 22,000원부터 (인원 구간별 정액, 부가세 포함)</li><li className="flex gap-1.5"><CheckCircle2 className="size-3.5" />고르지 않으면 읽기 전용 — 데이터는 지우지 않고 내보낼 수 있어요</li></ul>
      </form>
      ) : (
      <form onSubmit={submit} className="space-y-4" data-testid="signup-step-company">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="시작 방식">
          {([['personal', User, '개인으로 시작', '혼자 쓰는 업무·일정'], ['team', Building2, '팀으로 시작', '팀·메신저·권한']] as const).map(([k, Icon, t, d]) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)} data-testid={`mode-${k}`}
              className={cx('rounded-card border p-3 text-left', mode === k ? 'border-brand-600 bg-brand-50 ring-1 ring-brand-600' : 'border-line hover:bg-slate-50')}>
              <Icon className="size-5 text-brand-700" /><div className="mt-1 text-sm font-semibold">{t}</div><div className="text-xs text-ink-3">{d}</div>
            </button>
          ))}
        </div>
        {mode === 'team' && <CompanyFields v={f} onChange={(v) => setF({ ...f, ...v })} />}
        {approval && <Field label="연락받을 전화번호 (24시간 안에 연락드립니다)"><input className={inputCls + ' h-11'} value={contact} onChange={(e) => setContact(e.target.value)} inputMode="tel" maxLength={20} placeholder="예: 010-1234-5678" required aria-label="연락받을 전화번호" data-testid="signup-contact" /></Field>}
        {err && <p className="rounded-input border border-red-200 bg-red-50 p-2.5 text-sm text-red-800" role="alert">{err}</p>}
        {domainJoin && <div className="space-y-2 rounded-input border border-brand-200 bg-brand-50 p-3 text-sm text-ink" data-testid="domain-join">
          <p>이 메일 도메인은 <b>{domainJoin}</b> 회사가 워크인을 쓰고 있습니다. 같은 회사라면 합류 신청을 보내세요 — 메일 확인 뒤 회사 관리자가 승인하면 로그인할 수 있습니다.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={joinDomain} data-testid="domain-join-send">{domainJoin}에 합류 신청</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={(e) => { setDomainJoin(null); void submit(e as unknown as React.FormEvent, true); }} data-testid="domain-join-new">새 회사로 가입</Button>
          </div>
        </div>}
        <Button type="submit" className="h-11 w-full text-[15px]" disabled={busy || enabled === null} data-testid="signup-submit">{busy ? <><Loader2 className="animate-spin" />{approval ? '신청 중…' : '가입 중…'}</> : <>{approval ? '체험 신청하고 확인 메일 받기' : '가입하고 확인 메일 받기'}<ArrowRight /></>}</Button>
        <button type="button" className="w-full text-center text-sm text-ink-2 underline" onClick={() => { setErr(null); setStep(1); }}>이전 단계</button>
        <p className="text-center text-xs text-ink-3">{approval ? `승인되면 메일로 알려 드립니다. ${after} 승인 뒤 처음 로그인할 때 안내합니다.` : `${after} 메일 확인 뒤 처음 로그인할 때 안내합니다(나중에 해도 됩니다).`}</p>
      </form>
      )}
    </AuthCard>
  );
}
