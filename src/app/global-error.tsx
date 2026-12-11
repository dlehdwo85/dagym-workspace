'use client';
import './globals.css';
import { BusyErrorScreen } from '@/components/BusyErrorScreen';

/** #292: 맨 바깥 틀까지 깨졌을 때 — html·body 를 직접 그리고, 다시 시도는 페이지 새로 불러오기 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="ko">
      <body className="font-sans antialiased">
        <BusyErrorScreen onRetry={() => location.reload()} digest={error.digest} full />
      </body>
    </html>
  );
}
