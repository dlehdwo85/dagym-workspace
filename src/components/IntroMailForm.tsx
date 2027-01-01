'use client';
import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { INTRO_MAIL_COPY as C } from '@/lib/introMailCopy';

const EMAIL_ERR = '이메일 주소를 확인해 주세요';
/** 대표 12/31 소개 메일 받기(소개 화면 문의 구역) — 이메일 + 동의 두 개 → 소개 메일 1통. 동의 칸은 처음에 비어 있음 */
export function IntroMailForm({ sender }: { sender: string }) {
  const [email, setEmail] = useState('');
  const [privacy, setPrivacy] = useState(false);
  const [ad, setAd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const doneRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (done) doneRef.current?.focus(); }, [done]); // 양식이 사라지므로 결과 안내로 옮김
  const badEmail = err === EMAIL_ERR;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setErr(EMAIL_ERR); return; }
    if (!privacy || !ad) { setErr('메일을 보내려면 위 두 가지 동의에 체크해 주세요'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/public/intro-mail', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: email.trim(), privacy, ad }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error?.message ?? '신청하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      setDone(true);
    } catch (x) { setErr(x instanceof Error && x.message !== 'Failed to fetch' ? x.message : '연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'); } finally { setBusy(false); }
  }
  return (
    <div className="grid gap-5 rounded-card bg-white p-5 text-ink sm:p-7 lg:grid-cols-12 lg:gap-10" data-testid="intro-mail">
      <div className="lg:col-span-5">
        <h3 className="text-xl font-bold">{C.title}</h3>
        <p className="mt-2 text-[15px] leading-6 text-ink-2">{C.intro}</p>
      </div>
      {done ? (
        <p ref={doneRef} tabIndex={-1} className="flex items-start gap-2 text-[15px] font-semibold leading-6 text-brand-800 outline-none lg:col-span-7" role="status" data-testid="intro-mail-done"><Check className="mt-0.5 size-5 shrink-0" aria-hidden /><span className="min-w-0">{C.done}</span></p>
      ) : (
        <form onSubmit={submit} className="min-w-0 lg:col-span-7" data-testid="intro-mail-form" noValidate>
          <label className="block text-sm font-semibold" htmlFor="intro-mail-email">이메일</label>
          <input id="intro-mail-email" type="email" inputMode="email" autoComplete="email" maxLength={120} aria-invalid={badEmail || undefined} aria-describedby={badEmail ? 'intro-mail-err' : undefined} className="mt-1.5 h-12 w-full min-w-0 rounded-input border border-line px-3 text-base" placeholder="name@company.co.kr" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="intro-mail-email" />
          {([[C.privacy, privacy, setPrivacy, 'privacy'], [C.ad(sender), ad, setAd, 'ad']] as const).map(([t, v, set, k]) => (
            <label key={k} className="mt-3 flex items-start gap-2.5 text-sm leading-6 text-ink-2"><input type="checkbox" className="mt-1 size-4 shrink-0" checked={v} onChange={(e) => set(e.target.checked)} data-testid={`intro-mail-${k}`} /><span className="min-w-0">{t}</span></label>
          ))}
          {err && <p id="intro-mail-err" className="mt-3 text-sm font-medium text-red-700" role="alert" data-testid="intro-mail-error">{err}</p>}
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <button type="submit" disabled={busy} className="inline-flex h-12 shrink-0 items-center justify-center whitespace-nowrap rounded-input bg-brand-600 px-6 text-base font-semibold text-white hover:bg-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60" data-testid="intro-mail-submit" data-track="intro-mail">{busy ? '보내는 중…' : C.button}</button>
            <a href="/privacy" className="py-1 text-center text-sm text-ink-2 underline underline-offset-2">개인정보 처리방침</a>
          </div>
        </form>
      )}
    </div>
  );
}
