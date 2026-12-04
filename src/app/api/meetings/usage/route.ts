import { handler } from '@/lib/api';
import { notFound } from '@/lib/errors';
import { meetingsOn } from '@/lib/meetings';
import { companyMeetingUsage } from '@/lib/meetings/usage';
import { requireTenantAdmin } from '@/lib/plans';
import { tenantOf } from '@/lib/types';

/** 12/04 사용량·요금제 화면: 우리 회사 이번 달 화상회의 사용(사람·분) · 지난달 — '사용량·요금제' 메뉴 권한자만, 화상회의가 꺼진 회사는 404 */
export const GET = handler(async ({ user }) => {
  if (!meetingsOn(tenantOf(user))) throw notFound();
  await requireTenantAdmin(user);
  return companyMeetingUsage(tenantOf(user));
});
