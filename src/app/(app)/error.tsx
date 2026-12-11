'use client';
import { startTransition, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { BusyErrorScreen } from '@/components/BusyErrorScreen';

/** #292: 메뉴(옆줄)는 그대로 두고 본문 자리만 다시 불러오기 화면 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const retry = useCallback(() => startTransition(() => { router.refresh(); reset(); }), [router, reset]);
  return <BusyErrorScreen onRetry={retry} digest={error.digest} />;
}
