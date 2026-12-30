// 대표 12/30 '내 일정 공개 범위' — 계정마다 내 캘린더 일정을 누가 볼 수 있는지 고른다(설정 › 내 일정 공개 범위).
// 비어 있음 = 회사 규칙대로(조직 관리 › 공개 방식) · 'company' = 같은 회사 사람 누구나. 실제 판단은 events.ts 의 hqColleagues 한 곳.
import { z } from 'zod';
import { db } from './db';
import type { SessionUser } from './types';

export const scheduleShareInput = z.object({ share: z.enum(['company']).nullable() });
export async function getScheduleShare(u: SessionUser) {
  const [r] = await db()<{ schedule_share: string | null }[]>`select schedule_share from user_settings where user_id = ${u.id}`;
  return { share: r?.schedule_share === 'company' ? ('company' as const) : null };
}
export async function setScheduleShare(u: SessionUser, i: z.infer<typeof scheduleShareInput>) {
  await db()`insert into user_settings (user_id, schedule_share, updated_at) values (${u.id}, ${i.share}, now())
    on conflict (user_id) do update set schedule_share = excluded.schedule_share, updated_at = now()`;
  return getScheduleShare(u);
}
