'use client';
import { useEffect, useState } from 'react';

/** #412: 소개 사이트 요금 카드의 AI 한 줄 — 고객 화면 기준표와 같은 데이터(/api/public/ai-plans, 무료 요금제 줄). 못 받으면 기본 문구
 *  대표 12/31 'AI 대화 기본 꺼짐': 처음부터 되는 AI 기능만 말하고 대화는 상담 뒤에 켜 준다고 적음
 *  #466(대표 10/23): 무료 5명 줄을 요금표에서 내려(188) 지금은 기본 문구 — 체험 한도 숫자는 대표 결정 뒤 */
export function LandingAiLine() {
  const [text, setText] = useState('AI 업무 채우기·초안(회사 월 한도) · 앱 알림 — AI 대화는 상담 뒤에 켜 드립니다');
  useEffect(() => {
    fetch('/api/public/ai-plans').then((r) => (r.ok ? r.json() : null)).then((m) => {
      const free = m?.plans?.find((p: any) => p.code === 'w_free' || p.code === 'free');
      const n = free?.work?.aiRequests ?? null;
      if (n) setText(`AI 업무 채우기·초안 회사 월 ${n}회(업무·영업 공유) · 앱 알림 — AI 대화는 상담 뒤에 켜 드립니다`);
    }).catch(() => {});
  }, []);
  return <span data-testid="landing-ai-line">{text}</span>;
}
