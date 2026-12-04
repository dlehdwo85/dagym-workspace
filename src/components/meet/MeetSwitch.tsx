'use client';
// #207(대표 승인 12/05) 메시지 탭 위 [메시지 | 화상회의] 전환 — 휴대폰 하단 '메시지' 탭으로 들어와도 화상회의가 한 번에 보이게.
// /messages 와 /meetings 두 화면 맨 위에 같은 모양으로 둔다. 화상회의가 꺼진 회사는 전환 없이 예전 제목만.
import Link from 'next/link';
import { MessageCircle, Video } from 'lucide-react';
import { useSession } from '@/components/session';
import { cx } from '@/components/ui';

export function MeetSwitch({ on, className }: { on: 'messages' | 'meetings'; className?: string }) {
  const { features } = useSession();
  if (!features.meetings) return null;
  const tab = (key: 'messages' | 'meetings', href: string, label: string, Icon: typeof Video) => (
    <Link prefetch={false} href={href} role="tab" aria-selected={on === key} data-testid={`meet-switch-${key}`}
      className={cx('inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold',
        on === key ? 'bg-white text-ink shadow-card' : 'text-ink-2 hover:text-ink')}>
      <Icon className={cx('size-4 shrink-0', on === key ? 'text-brand-600' : 'text-ink-3')} aria-hidden /><span className="truncate">{label}</span>
    </Link>
  );
  return (
    <div role="tablist" aria-label="메시지·화상회의" className={cx('flex rounded-input bg-slate-100 p-0.5', className)} data-testid="meet-switch">
      {tab('messages', '/messages', '메시지', MessageCircle)}
      {tab('meetings', '/meetings', '화상회의', Video)}
    </div>
  );
}
