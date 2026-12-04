'use client';
import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { AuthCard, PasswordInput } from '@/components/AuthCard';
import { Button, Field, inputCls } from '@/components/ui';
import { api } from '@/components/client';
import { OrDivider, SocialButtons } from '@/components/SocialButtons';
import { useInApp } from '@/components/inApp';
import { APP_GET_PATH } from '@/lib/storeLinks';
import { EmailTypoHint } from '@/components/EmailTypoHint';

/**
 * #1176 회사 초대 링크(대표 11/26): 관리자가 단체방 등에 공유한 링크 → 이메일 또는 소셜로 합류 신청 → (이메일은 확인 메일) → 회사 관리자가 승인하면 로그인.
 * 승인 없는 가입은 없음. 앱 안에서도 이 화면은 열림(회사 만들기·결제는 없음 — iOS 3.1.1)
 * #214(대표 12/05 "계정은 sns 혹은 일반아이디 중 하나만"): 한 사람 한 번만
 *  - 이 기기에서 이미 신청했으면(서명 쿠키) 신청 칸 대신 '이미 신청했습니다(카카오로 · 승인 대기/승인됨) → [로그인]'
 *  - 같은 회사에 같은 이름의 계정·신청이 있으면 '이미 ○○로 가입·신청돼 있음'을 먼저 — '다른 사람이거나 그 방법으로 못 들어감'을 골라야 신청
 *  - 방법은 하나만(소셜 또는 이메일), 다른 로그인 방법은 들어간 뒤 설정 › 로그인 연결 · 메일 오타 제안
 */
type Mine = { method: string; status: 'pending' | 'approved'; verified: boolean; at: string };
export default function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [info, setInfo] = useState<{ ok: boolean; company: string | null; problem: string | null; mine?: Mine | null } | null>(null);
  const [again, setAgain] = useState(false); // 이 기기로 다른 사람이 신청
  const [same, setSame] = useState<string | null>(null); // #214 같은 이름 안내
  const [notMe, setNotMe] = useState(false);
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [agree, setAgree] = useState({ terms: false, privacy: false, age14: false, ai: false });
  const [social, setSocial] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ message: string; devVerify?: string } | null>(null);
  const inApp = useInApp();
  useEffect(() => { api(`/api/join/${encodeURIComponent(token)}`).then(setInfo).catch((e) => setInfo({ ok: false, company: null, problem: e.message })); }, [token]);
  useEffect(() => { // 소셜로 신청하다 막혀 돌아옴(같은 이름·이미 있는 계정 등)
    const q = new URLSearchParams(location.search); const m = q.get('oauth_error');
    if (!m) return;
    if (q.get('code') === 'same_name') setSame(m.slice(0, 400)); else setErr(m.slice(0, 300));
    history.replaceState(null, '', location.pathname);
  }, []);
  const all = agree.terms && agree.privacy && agree.age14 && agree.ai;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    if (!all) return setErr('필수 항목에 모두 동의해 주세요');
    setBusy(true);
    if (same && !notMe) { setBusy(false); return setErr('위 안내를 확인해 주세요 — 본인이면 그 방법으로 로그인하고, 다른 사람이면 확인 칸을 고른 뒤 신청하세요'); }
    try { setDone(await api(`/api/join/${encodeURIComponent(token)}`, { body: { ...f, agree, ...(notMe ? { notMe: true } : {}) } })); }
    catch (e: any) { if (e.code === 'same_name') { setSame(e.message); setNotMe(false); } else setErr(e.message); } finally { setBusy(false); }
  }
  const box = (k: keyof typeof agree, label: React.ReactNode) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={agree[k]} onChange={(e) => setAgree({ ...agree, [k]: e.target.checked })} data-testid={`join-agree-${k}`} /><span>{label}</span></label>
  );
  return (
    <AuthCard member title={info?.company ? `${info.company} 합류 신청` : '회사 합류 신청'}>
      {!info && <p className="text-sm">확인 중…</p>}
      {info && !info.ok && <p className="text-sm text-red-700" role="alert" data-testid="join-problem">{info.problem}</p>}
      {info?.mine && !again && !done && <div className="space-y-2 text-sm" data-testid="join-mine">
        <p className="font-medium">이 기기에서 이미 합류 신청을 했습니다</p>
        <p className="text-ink-2" data-testid="join-mine-state">{info.mine.method}로 신청 · {info.mine.status === 'approved' ? '승인됨 — 신청한 방법으로 로그인하세요' : info.mine.verified ? '관리자 승인 대기 — 승인되면 메일로 알려 드립니다' : '메일 확인 전 — 받은 메일의 [신청 확인]을 눌러 주세요'}</p>
        <p className="text-xs text-ink-3">다시 신청하지 않아도 됩니다. 다른 로그인 방법(카카오·네이버 등)은 들어간 뒤 설정 › 로그인 연결에서 추가합니다.</p>
        <Link href="/login" className="inline-flex h-10 items-center rounded-input bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700" data-testid="join-mine-login">로그인</Link>
        <p><button type="button" className="text-xs text-ink-3 underline" onClick={() => setAgain(true)} data-testid="join-mine-other">이 기기로 다른 사람이 신청하기</button></p>
      </div>}
      {done && <div className="space-y-2 text-sm" data-testid="join-done">
        <p>{done.message}</p>
        <p className="text-xs text-ink-3" data-testid="join-done-link-note">신청은 한 번이면 됩니다 — 다른 방법으로 다시 신청하지 마세요. 다른 로그인 방법(카카오·네이버 등)은 승인 뒤 로그인해서 설정 › 로그인 연결에서 추가합니다.</p>
        <p className="text-xs text-ink-3">메일이 안 보이면 스팸함을 확인해 주세요. 관리자가 승인하면 다시 메일로 알려 드립니다.</p>
        {/* 로컬 37번: 승인 기다리는 동안 휴대폰 앱 받기(앱 안에서는 숨김) */}
        {!inApp && <p className="text-xs text-ink-3" data-testid="join-done-app">기다리는 동안 <a href={APP_GET_PATH} className="font-semibold text-brand-700 underline">휴대폰 앱 받기</a> — 승인되면 앱에서 같은 방법으로 로그인합니다.</p>}
        {done.devVerify && <p className="text-xs text-ink-3">개발용 확인 링크: <a href={done.devVerify} className="underline" data-testid="join-dev-verify">{done.devVerify}</a></p>}
      </div>}
      {info?.ok && !done && (!info.mine || again) && (
        <form onSubmit={submit} className="space-y-3" data-testid="join-form">
          <p className="text-sm text-ink-2"><b>{info.company}</b>에서 공유한 초대 링크입니다. 신청하면 회사 관리자가 확인한 뒤 승인합니다(승인 전에는 들어갈 수 없습니다).</p>
          <p className="rounded-input bg-slate-50 px-3 py-2 text-xs text-ink-2" data-testid="join-one-way">한 사람은 <b>한 가지 방법으로 한 번만</b> 신청합니다 — {social > 0 ? '소셜 계정 또는 이메일 중 하나를 고르세요. ' : ''}다른 로그인 방법은 들어간 뒤 설정 › 로그인 연결에서 추가합니다.</p>
          {same && <div className="space-y-2 rounded-input border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert" data-testid="join-same">
            <p>{same}</p>
            <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={notMe} onChange={(e) => setNotMe(e.target.checked)} data-testid="join-not-me" /><span>저는 같은 이름의 <b>다른 사람</b>입니다(또는 그 방법으로 들어갈 수 없습니다) — 관리자 화면에 이 표시가 함께 갑니다</span></label>
          </div>}
          {(!same || notMe) && <SocialButtons verb="합류 신청" join={token} notMe={notMe} onReady={setSocial} />}
          {social > 0 && (!same || notMe) && <OrDivider text="또는 이메일로" />}
          <Field label="이름"><input className={inputCls} value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); if (same) { setSame(null); setNotMe(false); } }} maxLength={50} required autoComplete="name" data-testid="join-name" /></Field>
          <Field label="이메일"><input className={inputCls} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} maxLength={200} required autoComplete="email" data-testid="join-email" />
            <EmailTypoHint value={f.email} onFix={(v) => setF({ ...f, email: v })} testid="join-email-typo" /></Field>
          <Field label="비밀번호 (8자 이상)"><PasswordInput autoComplete="new-password" minLength={8} value={f.password} onChange={(v) => setF({ ...f, password: v })} /></Field>
          <div className="space-y-1.5 rounded-card border border-line p-3">
            {box('terms', <>(필수) <Link href="/terms" target="_blank" className="underline">이용약관</Link> 동의</>)}
            {box('privacy', <>(필수) <Link href="/privacy" target="_blank" className="underline">개인정보 처리방침</Link> 동의</>)}
            {box('age14', '(필수) 만 14세 이상입니다')}
            {box('ai', <>(필수) <Link href="/ai-notice" target="_blank" className="underline">AI 기능 이용</Link> 동의 — 워크인의 핵심 기능입니다</>)}
          </div>
          {err && <p className="text-sm text-red-700" role="alert">{err}</p>}
          <Button type="submit" className="w-full" disabled={busy} data-testid="join-submit">{busy ? '보내는 중…' : '합류 신청'}</Button>
          <p className="text-center text-xs text-ink-3">이미 계정이 있나요? <Link href="/login" className="underline">로그인</Link></p>
        </form>
      )}
    </AuthCard>
  );
}
