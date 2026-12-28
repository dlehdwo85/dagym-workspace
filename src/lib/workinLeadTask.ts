import type { Sql } from './db';
import { homeTeamSql } from './taskAssignees';
import { addDays, toSeoulDate } from './time';

/**
 * 대표 12/29 '워크인 가입 문의 들어오면 제 업무에 배정': 워크인 체험(가입) 신청·영업/마케팅 상담 신청이 들어오면
 * 우리 회사(default) 대표 계정의 업무로 바로 만든다(알림·메일은 지금처럼 따로 감).
 * 실패해도 신청 자체는 막지 않는다 — 부르는 쪽에서 catch.
 */
export const WORKIN_LEAD_TENANT = 'default';
export const WORKIN_LEAD_TAG = '워크인가입';

/** 17시 전이면 오늘 18시, 그 뒤면 다음 영업일 18시(주말·공휴일 건너뜀) — '24시간 안에 연락' 안내와 맞춤 */
async function dueFor(sql: Sql, now: Date) {
  const today = toSeoulDate(now);
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', hour: '2-digit', hourCycle: 'h23' }).format(now));
  const hol = await (await import('./holidays')).holidaySet(WORKIN_LEAD_TENANT, today, addDays(today, 20), sql);
  const ok = (d: string) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6 && !hol.has(d); };
  if (hour < 17 && ok(today)) return today;
  let d = addDays(today, 1);
  for (let i = 0; i < 20 && !ok(d); i++) d = addDays(d, 1);
  return d;
}

export async function workinLeadTask(sql: Sql, a: { title: string; description: string; now?: Date }) {
  const [ceo] = await sql<{ id: string }[]>`select id from users where tenant = ${WORKIN_LEAD_TENANT} and role = 'owner' and status = 'active' and not is_demo order by created_at limit 1`;
  const [hq] = await sql<{ id: string }[]>`select id from org_units where tenant = ${WORKIN_LEAD_TENANT} and parent_id is null and not is_demo order by created_at limit 1`;
  if (!ceo || !hq) return null;
  const due = await dueFor(sql, a.now ?? new Date());
  const [t] = await sql<{ id: string }[]>`insert into tasks (org_unit_id, brand_id, title, description, status, priority, assignee_id, due_date, due_time, tags,
      created_by, requested_by, sort_order, assignee_ack_at, space, team_id)
    values (${hq.id}, null, ${a.title.slice(0, 200)}, ${a.description.slice(0, 4000)}, 'todo', 'high', ${ceo.id}, ${due}, '18:00', ${[WORKIN_LEAD_TAG]},
      ${ceo.id}, ${ceo.id}, extract(epoch from now()), now(), 'sales', ${homeTeamSql(sql, ceo.id)}) returning id`;
  return t?.id ?? null;
}
