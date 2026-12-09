'use client';
import { use, useState } from 'react';
import { AuthCard, PasswordInput } from '@/components/AuthCard';
import { Button, Field, inputCls } from '@/components/ui';
import { api } from '@/components/client';

export default function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [pw, setPw] = useState(''); const [msg, setMsg] = useState(''); const [ok, setOk] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try { await api(`/api/password-reset/${token}`, { body: { password: pw } }); setOk(true); } catch (e: any) { setMsg(e.message); }
  }
  return (
    <AuthCard title="비밀번호 만들기·재설정" sub="정한 비밀번호와 이메일로 웹·안드로이드·아이폰 앱 어디서든 로그인합니다">
      {ok ? <p className="text-sm" data-testid="reset-done">비밀번호를 정했습니다. 로그인돼 있던 기기는 모두 로그아웃됐어요 — 이메일과 새 비밀번호로 <a className="underline" href="/login">로그인</a>하세요. 카카오·네이버·구글 로그인도 그대로 됩니다.</p> : (
        <form onSubmit={submit} className="space-y-3">
          <Field label="새 비밀번호 (8자 이상)"><PasswordInput minLength={8} autoComplete="new-password" value={pw} onChange={setPw} /></Field>
          {msg && <p className="text-sm text-red-600">{msg}</p>}
          <Button type="submit" className="w-full">비밀번호 정하기</Button>
        </form>
      )}
    </AuthCard>
  );
}
