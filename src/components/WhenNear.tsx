'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * #292(데스크톱 12/11 '업무를 연달아 열고 만들면 느려지다 흰 화면'): 업무 하나를 열 때 DB 를 한꺼번에 찌르는 요청을 나눈다 —
 * 보조 칸(메일·문자·AI 비서)은 화면 가까이 오거나(스크롤) 잠깐(기본 1.2초) 뒤에 그린다. 한 번 그리면 계속 둔다.
 */
export function WhenNear({ children, delayMs = 1200 }: { children: React.ReactNode; delayMs?: number }) {
  const [on, setOn] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (on) return;
    const t = setTimeout(() => setOn(true), delayMs);
    let io: IntersectionObserver | null = null;
    if (ref.current && typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setOn(true); }, { rootMargin: '200px' });
      io.observe(ref.current);
    }
    return () => { clearTimeout(t); io?.disconnect(); };
  }, [on, delayMs]);
  return on ? <>{children}</> : <div ref={ref} className="min-h-8" aria-hidden />;
}
