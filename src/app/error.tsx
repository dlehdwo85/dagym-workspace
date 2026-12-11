'use client';
import { startTransition, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { BusyErrorScreen } from '@/components/BusyErrorScreen';

/** #292: 화면을 그리다 서버 오류가 나면(예: DB 연결 몰림) 흰 화면 대신 다시 불러오기 화면 */
export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const retry = useCallback(() => startTransition(() => { router.refresh(); reset(); }), [router, reset]);
  return <BusyErrorScreen onRetry={retry} digest={error.digest} full />;
}
