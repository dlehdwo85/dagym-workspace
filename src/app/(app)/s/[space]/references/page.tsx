import { notFound } from 'next/navigation';
import { ReferenceBoard } from '@/components/marketing/ReferenceBoard';

/** 마케팅 › 레퍼런스 보드(대표 11/29 1단계) — 공간 권한은 앱 레이아웃에서 404 */
export default async function Page({ params }: { params: Promise<{ space: string }> }) {
  if ((await params).space !== 'marketing') notFound();
  return <ReferenceBoard />;
}
