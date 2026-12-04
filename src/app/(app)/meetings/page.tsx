import { notFound } from 'next/navigation';
import { MeetingsHome } from '@/components/meet/MeetingsHome';
import { currentUser } from '@/lib/auth';
import { meetingsOn } from '@/lib/meetings';
import { tenantOf } from '@/lib/types';

/** 12/04 대표 승인 — 화상회의 메뉴 한 화면: 바로 시작 · 진행 중 참여 · 예정 회의 · 지난 회의. 화상회의가 꺼진 회사는 주소 자체가 없음(404) */
export default async function MeetingsPage() {
  const user = await currentUser();
  if (!user || !meetingsOn(tenantOf(user))) notFound();
  return <MeetingsHome />;
}
