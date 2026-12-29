import { handler } from '@/lib/api';
import { visibleCalendars, ensurePersonalCalendar } from '@/lib/access';
import { db } from '@/lib/db';
import { scheduleMates } from '@/lib/events';

export const GET = handler(async ({ user }) => {
  await ensurePersonalCalendar(user.id, user.name);
  // peopleIds(대표 12/29): 내 것 말고 개인 일정이 보이는 사람 — 캘린더 화면은 이 사람들만 칩으로 보여 준다(일정이 안 보이는 사람의 빈 칩을 만들지 않음)
  return { calendars: await visibleCalendars(user), peopleIds: await scheduleMates(user, db()) };
});
