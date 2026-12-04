import { body, handler } from '@/lib/api';
import { db } from '@/lib/db';
import { notFound } from '@/lib/errors';
import { audit } from '@/lib/log';
import { meetingsOn } from '@/lib/meetings';
import { includedInput, platformMeetingUsage, saveMeetingIncluded } from '@/lib/meetings/usage';

/** 12/04 플랫폼 운영 — 화상회의 사용량: 전체 회사 합계 · 포함량 대비 % · 포함량(운영자가 넣는 값). 요금제 결제·변경은 하지 않는다 */
const guard = (u: any) => { if (!u.platformAdmin || u.support) throw notFound(); };
export const GET = handler(async ({ user }) => { guard(user); return { enabled: meetingsOn(), ...(await platformMeetingUsage()) }; });
export const PUT = handler(async ({ req, user }) => {
  guard(user);
  const i = await body(req, includedInput);
  await saveMeetingIncluded(i, user.id);
  await audit(db(), user.id, 'platform.meetings.included', 'app_settings', null, i).catch(() => {});
  return { enabled: meetingsOn(), ...(await platformMeetingUsage()) };
});
