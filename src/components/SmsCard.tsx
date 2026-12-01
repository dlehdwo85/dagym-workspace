'use client';
// 12/01 대표 '문자에 명함 첨부': 문자 시안(AI 비서·견적서)에서 쓰는 내 명함 주소 + [명함 넣기] 체크(기본 켬, 마지막 선택 기억 — 업무 문자 창과 같은 값)
// 휴대폰 문자앱(sms:)은 그림을 붙일 수 없어 문자 끝에 명함 주소를 넣고, 받는 사람 문자앱이 그 주소를 명함 그림으로 미리보기로 보여 준다.
import { useEffect, useState } from 'react';
import { api } from './client';

const KEY = 'wos_sms_card';
export function useSmsCard(company?: string | null) {
  const [card, setCard] = useState<{ url: string; imageUrl: string } | null>(null);
  const [on, setOn] = useState(() => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } });
  useEffect(() => {
    let live = true;
    api<{ url: string | null; imageUrl: string | null }>(`/api/account/card/link${company ? `?company=${encodeURIComponent(company)}` : ''}`)
      .then((r) => { if (live && r?.url && r.imageUrl) setCard({ url: r.url, imageUrl: r.imageUrl }); }).catch(() => {});
    return () => { live = false; };
  }, [company]);
  const toggle = (v: boolean) => { setOn(v); try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* 이번 창만 */ } };
  const line = on && card ? `명함 ${card.url}` : '';
  /** 보낼 글 = 본문 + (명함 넣기면) 명함 주소 줄 */
  const withCard = (body: string) => [body.trim(), line].filter(Boolean).join('\n\n');
  return { card, on, toggle, line, withCard };
}

export function SmsCardToggle({ c, testId = 'sms-card' }: { c: ReturnType<typeof useSmsCard>; testId?: string }) {
  if (!c.card) return null;
  return (
    <label className="flex items-center gap-2 text-xs text-ink-2" data-testid={testId}>
      <input type="checkbox" checked={c.on} onChange={(e) => c.toggle(e.target.checked)} data-testid={`${testId}-toggle`} />
      <span>명함 넣기 — 문자 끝에 명함 주소가 들어가고, 받는 사람 문자앱에 명함 그림으로 보입니다 · <a href={c.card.url} target="_blank" rel="noreferrer" className="text-brand-700 underline">내 명함 보기</a></span>
    </label>
  );
}
