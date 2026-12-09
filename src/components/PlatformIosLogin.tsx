'use client';
import { useState } from 'react';
import { api, useApi } from './client';
import { Button, cx, toast } from './ui';

type S = { on: boolean; at: string | null; kakao: boolean; apple: boolean; enabled: string[]; shown: string[]; appleFails30d: number; appleLastFail: string | null; appleLastReason: string | null };
type Check = { configured: boolean; ok?: boolean; verdict: string };
const NAME: Record<string, string> = { kakao: '카카오', naver: '네이버', google: '구글', apple: 'Apple' };
const fmt = (s: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s));

/** #268(대표 12/09) 아이폰 앱 간편 로그인 — #280 안드로이드와 같은 목록(키가 있는 것 모두). 앱이 운영 사이트를 그대로 불러오므로 켜는 즉시 설치된 앱에 보임 */
export function PlatformIosLogin() {
  const { data, reload } = useApi<S>('/api/platform/ios-login');
  const [check, setCheck] = useState<Check | null>(null); const [busy, setBusy] = useState(false);
  if (!data) return null;
  async function toggle() {
    const next = !data!.on;
    if (next && !confirm(`아이폰·아이패드 앱 로그인 화면에 ${data!.enabled.map((p) => NAME[p] ?? p).join('·')} 단추를 켭니다(안드로이드 앱과 같음). 이미 설치된 앱과 심사 중인 앱에도 바로 보입니다. Apple 자가 점검과 실기기 로그인을 확인했나요?`)) return;
    setBusy(true);
    try { await api('/api/platform/ios-login', { method: 'PUT', body: { on: next } }); toast.ok(next ? '켰습니다' : '껐습니다'); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function selfCheck() {
    setBusy(true);
    try { setCheck(await api<Check>('/api/platform/apple-check')); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="platform-ios-login">
      <h2 className="text-base font-bold">아이폰 앱 간편 로그인 <span className={cx('ml-1 rounded-full px-2 py-0.5 text-[11px] font-semibold', data.on ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-ink-2')} data-testid="ios-login-state">{data.on ? `켜짐 · ${data.shown.map((p) => NAME[p] ?? p).join('·') || '보일 단추 없음'}` : '꺼짐 — 이메일 로그인만'}</span></h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-2">켜면 아이폰·아이패드 앱 로그인 화면에 안드로이드 앱과 같은 간편 로그인 단추(키가 있는 것 모두)가 보입니다. Apple 키가 없으면 켤 수 없습니다(애플 심사 지침상 다른 간편 로그인이 있으면 Apple 도 함께). 구글·네이버·카카오·Apple 모두 앱 안 화면이 아니라 기기 브라우저 창에서 로그인합니다. 켜져 있으면 소셜로 가입한 사람에게 [비밀번호 만들기(아이폰 앱용)] 메일 링크를 보내지 않습니다. 가입·요금 안내는 그대로 보이지 않고, 처음 보는 소셜 계정은 가입 대신 “회사 관리자 초대” 안내를 받습니다. 앱이 운영 사이트를 불러오므로 켜는 즉시 설치된 앱과 심사 중인 앱에 함께 보입니다.</p>
      <ul className="mt-2 space-y-0.5 text-xs text-ink-2">
        <li>키가 있는 간편 로그인: {data.enabled.filter((p) => p !== 'apple').map((p) => NAME[p] ?? p).join('·') || '없음'} · Apple 키: {data.apple ? '있음' : <b className="text-rose-700">없음(켤 수 없음)</b>}</li>
        <li data-testid="ios-login-apple-fails">최근 30일 Apple 로그인 실패: {data.appleFails30d}건{data.appleLastFail ? ` · 마지막 ${fmt(data.appleLastFail)}${data.appleLastReason ? `(${data.appleLastReason})` : ''}` : ''}</li>
        {data.at && <li>마지막 변경: {fmt(data.at)}</li>}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={selfCheck} disabled={busy || !data.apple} data-testid="ios-login-apple-check">Apple 자가 점검</Button>
        <Button variant={data.on ? 'secondary' : 'primary'} onClick={toggle} disabled={busy || (!data.on && !data.apple)} data-testid="ios-login-toggle">{data.on ? '끄기(이메일 로그인만)' : '켜기'}</Button>
      </div>
      {check && <p className={cx('mt-2 rounded-input px-3 py-2 text-xs', check.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900')} data-testid="ios-login-apple-verdict">{check.verdict}</p>}
    </section>
  );
}
