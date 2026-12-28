import clsx from 'clsx';
import type { Shot } from '@/lib/landingShots';

/**
 * 소개 사이트 화면 틀(대표 12/29): 앱 화면을 날것으로 붙이지 않고 창·휴대폰 틀 안에 온전히 넣는다.
 * 틀은 그림 전체를 보여 준다(자르지 않음) — 보여 줄 부분은 찍을 때 정한다(tests/e2e/landing-shots.mjs).
 * 서버·클라이언트 어디서나 쓰는 순수 부품(상태 없음).
 */
export function BrowserFrame({ shot, eager = false, className }: { shot: Shot; eager?: boolean; className?: string }) {
  return (
    <figure className={clsx('overflow-hidden rounded-card border border-slate-900/10 bg-white shadow-pop', className)}>
      <div className="flex items-center gap-1.5 border-b border-line bg-slate-50 px-3 py-2" aria-hidden>
        <span className="size-2 rounded-full bg-slate-300" /><span className="size-2 rounded-full bg-slate-300" /><span className="size-2 rounded-full bg-slate-300" />
        <span className="ml-2 hidden rounded-full bg-white px-3 py-0.5 text-2xs text-ink-3 ring-1 ring-line sm:inline">work-in.dev</span>
      </div>
      <img src={shot.src} alt={shot.alt} width={shot.w} height={shot.h} loading={eager ? 'eager' : 'lazy'} decoding="async" className="block h-auto w-full" />
    </figure>
  );
}

/** 휴대폰 틀 — 모서리는 폭에 비례(그림이라 화면 부품의 모서리 규칙과 별개) */
export function PhoneFrame({ shot, eager = false, className }: { shot: Shot; eager?: boolean; className?: string }) {
  return (
    <figure className={clsx('bg-slate-900 p-[2.4%] shadow-pop', className)} style={{ borderRadius: '12% / 5.9%' }}>
      <img src={shot.src} alt={shot.alt} width={shot.w} height={shot.h} loading={eager ? 'eager' : 'lazy'} decoding="async" className="block h-auto w-full" style={{ borderRadius: '10% / 4.9%' }} />
    </figure>
  );
}

/** 본문만 찍은 그림(자주 쓰는 기능) — 흰 판 안에 넣고, 아래쪽은 화면이 이어진다는 뜻으로 옅게 흐린다(뚝 잘린 것처럼 보이지 않게). small = 휴대폰 폭에서 대신 보여 줄 그림(휴대폰 화면의 같은 곳) */
export function ShotPanel({ shot, small, className }: { shot: Shot; small?: Shot; className?: string }) {
  return (
    <figure className={clsx('relative overflow-hidden rounded-card bg-white shadow-card ring-1 ring-line', className)}>
      <picture>
        {small && <source media="(max-width: 767px)" srcSet={small.src} width={small.w} height={small.h} />}
        <img src={shot.src} alt={shot.alt} width={shot.w} height={shot.h} loading="lazy" decoding="async" className="block h-auto w-full" />
      </picture>
      <span className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-white to-white/0" aria-hidden data-overlap-ok />
    </figure>
  );
}
