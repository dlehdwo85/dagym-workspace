import type { Sql } from './db';
import { notify } from './notifications';

/**
 * 대표 12/18 "다른 사람이 나한테 업무 배정할 때 알람이나 앱이나 웹 켰을 때 확실하게 알 수 있도록":
 * 남이 나에게 배정했는데(최근 7일 안에 '업무 배정' 알림이 온 것) 내가 아직 열어 보지 않은(확인 전) 업무.
 * 확인 = 업무 상세를 열거나 [확인]을 누름(assignee_ack_at · task_assignees.acked_at). 완료·삭제된 업무는 뺌.
 * 협업자·팀장에게 간 같은 종류 알림은 '담당'이 아니므로 뺌.
 */
export type NewAssigned = { id: string; title: string; due_date: string | null; due_time: string | null; from_name: string | null; at: string };

export async function newAssigned(sql: Sql, userId: string): Promise<{ items: NewAssigned[]; count: number }> {
  const rows = await sql<(NewAssigned & { total: number })[]>`
    with a as (
      select distinct on (t.id) t.id, t.title, to_char(t.due_date, 'YYYY-MM-DD') as due_date, to_char(t.due_time, 'HH24:MI') as due_time,
        coalesce(au.name, ru.name) as from_name, n.created_at as at
      from notifications n
      join tasks t on t.id = n.entity_id and t.deleted_at is null and t.status <> 'done'
      left join users au on au.id = n.actor_id
      left join users ru on ru.id = coalesce(t.requested_by, t.created_by)
      where n.user_id = ${userId} and n.type = 'task_assigned' and n.entity_type = 'task'
        and n.created_at > now() - interval '7 days'
        and coalesce(n.dedupe_key, '') not like 'assign-nudge:%'
        and ((t.assignee_id = ${userId} and t.assignee_ack_at is null)
          or exists (select 1 from task_assignees ta where ta.task_id = t.id and ta.user_id = ${userId} and ta.acked_at is null and ta.done_at is null))
      order by t.id, n.created_at desc)
    select a.*, count(*) over ()::int as total from a order by a.at desc limit 10`;
  return { items: rows.map(({ total: _t, ...r }) => ({ ...r, at: new Date(r.at).toISOString() })), count: rows[0]?.total ?? 0 };
}

/** 지금도 그 사람이 담당(또는 공동 담당)이고 확인 전·완료 아님·지워지지 않은 업무인가 — 목록·다시 알림 모두 같은 조건 */
const UNACKED = (sql: Sql, userCol: ReturnType<Sql>) => sql`t.deleted_at is null and t.status <> 'done'
  and ((t.assignee_id = ${userCol} and t.assignee_ack_at is null)
    or exists (select 1 from task_assignees ta where ta.task_id = t.id and ta.user_id = ${userCol} and ta.acked_at is null and ta.done_at is null))`;

/**
 * 정기 실행: 배정받고 2시간이 지나도 확인 전이면 한 번 더 알림(푸시) — 사람마다 한 번에 1건으로 묶음(여러 건이면 'n건').
 * 기준은 그 업무의 가장 최근 배정(다시 배정되면 그때부터 다시 셈) · 그 배정 뒤에 이미 다시 알린 업무는 빼고 · 24시간 넘은 것은 보내지 않음
 * (앱·웹을 열면 위 띠·창으로 보임). 보내기 직전에 지금도 내 업무·확인 전인지 다시 봄. 조용한 시간이면 푸시는 끝나는 시각에(queuePush).
 * GPT 검수 P1(12/18): 한 사람에게 여러 건 몰림 · 담당이 바뀐 뒤 옛 담당에게 감 · 다시 배정 때 기준이 옛 배정
 */
export async function assignNudgeJob(sql: Sql) {
  const rows = await sql<{ user_id: string; task_id: string; title: string }[]>`
    with last as (
      select distinct on (n.user_id, n.entity_id) n.user_id, n.entity_id, n.created_at
      from notifications n
      where n.type = 'task_assigned' and n.entity_type = 'task' and n.created_at > now() - interval '24 hours'
        and coalesce(n.dedupe_key, '') not like 'assign-nudge:%'
      order by n.user_id, n.entity_id, n.created_at desc)
    select l.user_id, t.id as task_id, t.title
    from last l
    join tasks t on t.id = l.entity_id
    join users u on u.id = l.user_id and u.status = 'active'
    where l.created_at < now() - interval '2 hours' and ${UNACKED(sql, sql`l.user_id`)}
      and not exists (select 1 from notifications x where x.user_id = l.user_id and x.dedupe_key like 'assign-nudge:%'
        and x.created_at > l.created_at and x.meta->'taskIds' ? t.id::text)
    order by l.user_id, l.created_at
    limit 2000`;
  const byUser = new Map<string, string[]>();
  for (const r of rows) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r.task_id]);
  let sent = 0;
  for (const [userId, ids0] of byUser) {
    // 보내기 직전 다시 확인(그 사이 담당이 바뀌었거나 열어 봤으면 뺌)
    const live = await sql<{ id: string; title: string }[]>`select t.id, t.title from tasks t where t.id = any(${ids0}::uuid[]) and ${UNACKED(sql, sql`${userId}::uuid`)}
      and (select max(n.created_at) from notifications n where n.user_id = ${userId} and n.entity_id = t.id and n.type = 'task_assigned'
        and coalesce(n.dedupe_key, '') not like 'assign-nudge:%') < now() - interval '2 hours' -- 그 사이 다시 배정됐으면 그때부터 다시 셈(GPT 2회차 P1)
    order by t.title`;
    if (!live.length) continue;
    const one = live.length === 1;
    const made = await notify(sql, { userIds: [userId], type: 'task_assigned',
      title: one ? `확인 전 업무: ${live[0].title}` : `확인 전 업무 ${live.length}건`,
      body: one ? '배정받은 업무를 아직 열어 보지 않았습니다' : `${live.slice(0, 3).map((t) => t.title).join(', ')}${live.length > 3 ? ' 외' : ''} — 아직 열어 보지 않았습니다`,
      link: one ? `/tasks/${live[0].id}` : '/tasks', ...(one ? { entityType: 'task', entityId: live[0].id } : {}),
      dedupeKey: `assign-nudge:${userId}:${Date.now()}`, meta: { taskIds: live.map((t) => t.id) } });
    sent += made.length;
  }
  return { users: byUser.size, tasks: rows.length, sent };
}
