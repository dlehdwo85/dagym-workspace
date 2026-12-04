'use client';
import { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, Loader2 } from 'lucide-react';
import { AuthCard } from '@/components/AuthCard';
import { Button } from '@/components/ui';
import { api } from '@/components/client';

/**
 * #192 검수용 시험 회사 1회용 로그인 링크(플랫폼 운영 › 시험 회사 상세에서 만듦). 토큰은 주소 # 뒤에만 있어 서버 기록에 남지 않고,
 * 읽자마자 주소에서 지운다(방문 기록·화면 공유에 남지 않게). 저절로 들어가지 않고 [들어가기]를 눌러야 쓴다(미리보기·링크 검사기가 열어도 안 쓰임).
 */
export default function TestLoginPage() {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let t = window.location.hash.replace(/^#/, '').trim();
    try { t = decodeURIComponent(t); } catch { /* 그대로 */ }
    if (t) window.history.replaceState(null, '', window.location.pathname);
    setToken(t);
  }, []);
  async function go() {
    if (!token) return;
    setBusy(true); setErr('');
    try {
      await api('/api/auth/test-link', { body: { token } });
      window.location.href = '/';
    } catch (e: any) { setErr(e?.message ?? '들어가지 못했습니다'); setBusy(false); }
  }
  return (
    <AuthCard title="시험 회사 직원으로 들어갑니다" sub="검수용 시험 회사 화면을 그 직원 권한 그대로 봅니다.">
      {token === null ? <p className="text-sm text-ink-3">확인 중…</p> : !token ? (
        <p className="flex gap-2 rounded-input border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert" data-testid="test-login-error">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />링크가 올바르지 않습니다. 운영 화면에서 받은 주소 전체를 그대로 여세요.
        </p>
      ) : (
        <div className="space-y-3">
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
            <li>이 링크는 한 번만 쓸 수 있습니다(만든 뒤 30분 안).</li>
            <li>브라우저를 닫으면 로그아웃됩니다. 내 계정과 섞이지 않게 시크릿 창에서 여세요.</li>
            <li>회사 내보내기·결제·회사와 계정 삭제·로그인 방법 바꾸기는 막혀 있습니다.</li>
          </ul>
          {err && <p className="flex gap-2 rounded-input border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert" data-testid="test-login-error"><AlertCircle className="mt-0.5 size-4 shrink-0" />{err}</p>}
          <Button className="w-full" onClick={go} disabled={busy} data-testid="test-login-go">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowRight className="size-4" />}들어가기
          </Button>
        </div>
      )}
    </AuthCard>
  );
}
