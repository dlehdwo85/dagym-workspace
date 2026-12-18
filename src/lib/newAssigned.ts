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

/**
 * 정기 실행: 배정받고 2시간이 지나도 확인 전이면 한 번 더 알림(푸시) — 사람마다 업무당 한 번(dedupe).
 * 24시간 넘은 것은 다시 보내지 않음(앱·웹을 열면 위 띠·창으로 보임). 조용한 시간이면 푸시는 끝나는 시각에(queuePush).
 */
export async function assignNudgeJob(sql: Sql) {
  const rows = await sql<{ user_id: string; task_id: string; title: string }[]>`
    select distinct on (n.user_id, t.id) n.user_id, t.id as task_id, t.title
    from notifications n
    join tasks t on t.id = n.entity_id and t.deleted_at is null and t.status <> 'done'
    join users u on u.id = n.user_id and u.status = 'active'
    where n.type = 'task_assigned' and n.entity_type = 'task'
      and n.created_at between now() - interval '24 hours' and now() - interval '2 hours'
      and coalesce(n.dedupe_key, '') not like 'assign-nudge:%'
      and ((t.assignee_id = n.user_id and t.assignee_ack_at is null)
        or exists (select 1 from task_assignees ta where ta.task_id = t.id and ta.user_id = n.user_id and ta.acked_at is null and ta.done_at is null))
      and not exists (select 1 from notifications x where x.user_id = n.user_id and x.dedupe_key = 'assign-nudge:' || t.id::text || ':' || n.user_id::text)
    order by n.user_id, t.id, n.created_at desc
    limit 200`;
  let sent = 0;
  for (const r of rows) {
    const ids = await notify(sql, { userIds: [r.user_id], type: 'task_assigned', title: `확인 전 업무: ${r.title}`,
      body: '배정받은 업무를 아직 열어 보지 않았습니다', link: `/tasks/${r.task_id}`, entityType: 'task', entityId: r.task_id,
      dedupeKey: `assign-nudge:${r.task_id}:${r.user_id}` });
    sent += ids.length;
  }
  return { checked: rows.length, sent };
}
