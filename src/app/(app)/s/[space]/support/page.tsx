import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { Support } from '@/components/sales/Support';
import { HubHead } from '@/components/sales/HubNav';

/** #450 영업실 '지원사업' — 영업 공간만(사이드바 메뉴, 하단 탭에는 없음) */
export default async function Page({ params }: { params: Promise<{ space: string }> }) {
  if ((await params).space !== 'sales') notFound();
  // 대표 12/21: 지원사업도 영업기회 찾기의 한 탭 — 같은 머리(제목·탭 줄)를 위에 두어 옆 탭으로 넘어가는 느낌
  return <div className="space-y-4" data-testid="sales-hub"><HubHead tab="support" /><Suspense><Support /></Suspense></div>;
}
