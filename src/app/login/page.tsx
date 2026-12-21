'use client';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowRight, Loader2, ServerCrash, WifiOff } from 'lucide-react';
import { AuthCard, PasswordInput } from '@/components/AuthCard';
import { Button, Field, inputCls } from '@/components/ui';
import { ApiError, api } from '@/components/client';
import { Capacitor } from '@capacitor/core';
import Link from 'next/link';
import { OrDivider, SocialButtons } from '@/components/SocialButtons';
import { useInApp } from '@/components/inApp';

function LoginForm() {
  const sp = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<{ text: string; network: boolean; code?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [down, setDown] = useState<string | null>(null);
  // 서버·DB 상태를 먼저 확인해 운영 설정 미완료면 원인을 바로 보여 준다
  useEffect(() => {
    fetch('/api/health', { cache: 'no-store' }).then(async (r) => {
      if (r.ok) return;
      const j = await r.json().catch(() => ({}));
      setDown(/DATABASE_URL/.test(j?.error ?? '') ? '운영 설정이 아직 끝나지 않았습니다: 데이터베이스가 연결되지 않아 로그인할 수 없습니다. 관리자에게 문의하세요.'
        : '데이터베이스에 연결할 수 없어 지금은 로그인할 수 없습니다. 잠시 후 다시 시도하고, 계속되면 관리자에게 알려 주세요.');
    }).catch(() => {});
  }, []);
  const [signupOn, setSignupOn] = useState(false);
  const iosApp = useInApp(); // #839 아이폰 앱은 로그인만 → 351차 #942(대표 11/04): 안드로이드 앱도 가입·무료 체험 링크 없음(앱 안에는 요금·무료·체험 글자 없음)
  const [unverified, setUnverified] = useState<string | null>(sp.get('resend'));
  const [resent, setResent] = useState<string | null>(null);
  useEffect(() => { api('/api/auth/signup').then((r) => setSignupOn(!!r.enabled)).catch(() => {}); }, []);
  async function resend() {
    try { const r = await api('/api/auth/resend', { body: { email: unverified || email } }); setResent(r.devLink ? `${r.message} (개발용: ${r.devLink})` : r.message); }
    catch (e: any) { setResent(e.message); }
  }
  const [mfa, setMfa] = useState(sp.get('mfa') === '1'); // 소셜 로그인 후 2단계 인증 코드
  const oauthErr = sp.get('oauth_error');
  const [social, setSocial] = useState(0);
  const [otp, setOtp] = useState('');
  const [remember, setRemember] = useState(true);
  // #266(데스크톱 12/09): 스스로 [비밀번호 만들기·재설정 메일 받기] — 계정이 있든 없든 같은 답. 카카오·네이버·구글로만 가입해 비밀번호가 없는 직원이 아이폰 앱(이메일 로그인만)에 들어오는 길
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);
  async function pwMail() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setPwMsg('위 이메일 칸에 가입한 이메일을 먼저 적고 다시 눌러 주세요.'); return; }
    setPwBusy(true);
    try {
      const client = Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web';
      const r = await api('/api/auth/password-mail', { body: { email, client } });
      setPwMsg(r.devLink ? `${r.message} (개발용: ${r.devLink})` : r.message);
    } catch (e) { setPwMsg(e instanceof ApiError ? e.message : '서버에 연결할 수 없습니다. 인터넷 연결을 확인하고 잠시 후 다시 시도하세요.'); }
    finally { setPwBusy(false); }
  }
  const pwLink = (label: string, id = 'pw-mail') => <button type="button" onClick={pwMail} disabled={pwBusy} className="font-semibold text-brand-700 underline disabled:opacity-60" data-testid={id}>{label}</button>;
  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true); setErr(null);
    try {
      const client = Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web';
      if (mfa) await api('/api/auth/2fa/verify', { body: { code: otp } });
      else {
        const r = await api('/api/auth/login', { body: { email, password, client, remember } });
        // V12 3번: 2단계 인증을 켠 계정은 OTP 6자리 한 번 더
        if (r?.mfaRequired) { setMfa(true); setOtp(''); return; }
      }
      // 12/21 보안 강화: '/\\다른사이트'·'/%09/다른사이트' 처럼 브라우저가 바깥 주소로 바꿔 읽는 값으로 로그인 직후 다른 사이트로 보내지 못하게 — 같은 사이트 주소만
      const next = sp.get('next'); let go = '/';
      try { const u = new URL(next ?? '/', location.origin); if (next && /^\/[^/\\]/.test(next) && u.origin === location.origin) go = u.href; /* 경로만 다시 꺼내면 '/.//다른사이트'가 '//다른사이트'로 바뀜(GPT 검수) → 검사한 전체 주소 그대로 */ } catch { /* 이상한 값은 첫 화면 */ }
      location.href = go;
    } catch (e) {
      // U-0c 연결 실패는 영어 원문 대신 한국어 안내 + 다시 시도
      if (e instanceof ApiError && e.code === 'email_unverified') setUnverified(email);
      const network = !(e instanceof ApiError) || e.status === 0 || (e.status >= 500 && e.code !== 'not_configured');
      setErr({ text: e instanceof ApiError ? e.message : '서버에 연결할 수 없습니다. 인터넷 연결을 확인하고 잠시 후 다시 시도하세요.', network, code: e instanceof ApiError ? e.code : undefined });
    } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="space-y-4" noValidate={false}>
      {down && (
        <div className="flex gap-2.5 rounded-input border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert" data-testid="server-not-ready">
          <ServerCrash className="mt-0.5 size-4 shrink-0" /><p>{down}</p>
        </div>
      )}
      {oauthErr && <p className="flex gap-2 rounded-input border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert" data-testid="oauth-error"><AlertCircle className="mt-0.5 size-4 shrink-0" />{oauthErr}</p>}
      {!mfa && <><SocialButtons verb="로그인" onReady={setSocial} />{social > 0 && <OrDivider />}</>}
      {mfa ? (
        <Field label="2단계 인증 코드 (OTP 앱의 6자리)"><input className={inputCls + ' h-11 font-mono text-lg tracking-widest'} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} autoFocus aria-label="OTP 코드" data-testid="otp-input" /></Field>
      ) : <>
      <Field label="이메일"><input className={inputCls + ' h-11'} type="email" inputMode="email" autoComplete="username" placeholder="name@company.co.kr" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
      <Field label="비밀번호"><PasswordInput value={password} onChange={setPassword} /></Field>
      {/* 로컬 10/19(대표): 웹은 '로그인 유지'(30일, 쓰면 자동 연장). 앱은 항상 유지라 보이지 않음 */}
      {!Capacitor.isNativePlatform() && <label className="flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} data-testid="login-remember" />로그인 유지 <span className="text-xs text-ink-3">(30일 · 끄면 브라우저를 닫을 때 로그아웃)</span></label>}
      </>}
      {err && (
        <div className={err.network ? 'flex gap-2.5 rounded-input border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900' : 'flex gap-2.5 rounded-input border border-red-200 bg-red-50 p-3 text-sm text-red-800'} role="alert">
          {err.network ? <WifiOff className="mt-0.5 size-4 shrink-0" /> : <AlertCircle className="mt-0.5 size-4 shrink-0" />}
          <div className="flex-1">
            <p>{err.text}</p>
            {err.network && <button type="button" onClick={() => submit()} className="mt-1.5 font-semibold underline">다시 시도</button>}
            {!err.network && !mfa && err.code !== 'email_unverified' && (
              <p className="mt-1.5 text-xs" data-testid="pw-mail-hint">{iosApp ? '카카오·네이버·구글로 가입하셨다면 비밀번호가 없습니다 → ' : '비밀번호를 잊었거나 소셜로만 가입해 비밀번호가 없다면 → '}{pwLink('비밀번호 만들기 메일 받기', 'pw-mail-err')}</p>
            )}
          </div>
        </div>
      )}
      {unverified !== null && (
        <div className="rounded-input border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900" data-testid="resend-box">
          <p>가입 확인 메일을 다시 받을 수 있습니다{unverified ? ` (${unverified})` : ''}.</p>
          {resent ? <p className="mt-1.5 text-xs">{resent}</p> : <button type="button" onClick={resend} className="mt-1.5 font-semibold underline" data-testid="resend">확인 메일 다시 받기</button>}
        </div>
      )}
      <Button type="submit" className="h-11 w-full text-[15px]" disabled={busy}>{busy ? <><Loader2 className="animate-spin" />확인 중…</> : <>{mfa ? '확인' : '로그인'}<ArrowRight /></>}</Button>
      {signupOn && !iosApp
        ? <p className="text-center text-sm text-ink-2">처음이신가요? <Link href="/signup" className="font-semibold text-brand-700 underline" data-testid="to-signup">14일 무료 체험</Link></p>
        : <p className="text-center text-xs leading-relaxed text-ink-2" data-testid="invite-only">계정은 회사 관리자의 초대로 만들어집니다.</p>}
      {pwMsg && <p className="rounded-input border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900" role="status" data-testid="pw-mail-msg">{pwMsg}</p>}
      {!mfa && (iosApp && social === 0 /* 소셜 단추가 없는 앱(대표 11/19: 아이폰·아이패드 앱은 이메일 로그인만) — 다른 계정으로만 가입한 사람이 비밀번호를 만드는 길 */
        ? <p className="text-center text-xs leading-relaxed text-ink-2" data-testid="ios-password-hint">비밀번호를 잊었거나 카카오·네이버·구글로만 가입해 비밀번호가 없다면 위에 이메일을 적고 {pwLink('비밀번호 만들기·재설정 메일 받기')}</p>
        : <p className="text-center text-xs leading-relaxed text-ink-2">비밀번호를 잊었다면 위에 이메일을 적고 {pwLink('비밀번호 만들기·재설정 메일 받기')}</p>)}
      <p className="text-center text-[12px] text-ink-3"><Link href="/terms" className="underline">이용약관</Link> · <Link href="/privacy" className="underline">개인정보 처리방침</Link></p>
    </form>
  );
}
export default function LoginPage() {
  return <AuthCard title="로그인" sub="워크인 계정으로 로그인하세요"><Suspense><LoginForm /></Suspense></AuthCard>;
}
