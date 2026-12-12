'use client';
import { useEffect, useRef, useState, type HTMLAttributes } from 'react';
import { cx } from '@/components/ui';

/** 넓은 표 상자(DESIGN.md 6장 ①): 가로 스크롤 + 오른쪽에 열이 더 있으면 흐림 그림자. 첫 열 고정은 표 쪽에서 `sticky left-0` */
export function ScrollX({ className, children, ...p }: HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const f = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    f();
    el.addEventListener('scroll', f, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(f) : null;
    ro?.observe(el); Array.from(el.children).forEach((c) => ro?.observe(c));
    return () => { el.removeEventListener('scroll', f); ro?.disconnect(); };
  }, []);
  return (
    <section className={cx('relative overflow-hidden', className)} {...p}>
      <div ref={ref} className="overflow-x-auto">{children}</div>
      {more && <div className="pointer-events-none absolute inset-y-0 right-0 z-[2] w-8 bg-gradient-to-l from-slate-900/10 to-transparent" aria-hidden data-testid="scroll-more" />}
    </section>
  );
}
