import { Suspense } from 'react';
import { MktGroupTabs } from '@/components/marketing/MktGroupTabs';

/** 대표 12/16 마케팅 메뉴 묶음(17 → 7): 묶인 화면 위 탭(마케팅 공간·묶음 안 화면에서만 그림 — 영업·홈은 그대로) */
export default function SpaceLayout({ children }: { children: React.ReactNode }) {
  return <><Suspense fallback={null}><MktGroupTabs /></Suspense>{children}</>;
}
