import type { Sql } from './db';
import { accessibleUnitIds, taskSeenSql } from './access';
import { tenantOf, type SessionUser } from './types';

/**
 * 대표 12/22 "업무 배정은 웹에 들어갈 때 잘 보이도록 알람이 뜹니다. 댓글이나 검토 요청, 마감기한 연장 요청도 잘 보이게":
 * 새 배정(newAssigned.ts)과 같은 맨 위 띠·처음 열 때 창에 함께 싣는 '아직 확인하지 않은 업무 알림'.
 *  - comment   = 새 댓글·답글·나를 언급(comment·mention)
 *  - review    = 검토 요청·결재 요청·담당 넘기기 요청(review_requested) — 이미 처리된 요청(업무가 검토 중이 아님·넘기기 요청 끝남)은 뺌
 *  - extension = 마감 연장·변경(담당자가 사유를 남기고 바로 연장 → 요청자에게 옴)·연장 반려, 옛 '연장 승인 요청'(대기 중일 때만)
 *  - done      = 12/22 대표 '지시자는 완료 처리를 놓치면 안 됨': 검토를 기다리던 업무를 담당자가 직접 끝냄(마감까지 검토가 없어 끝낸 것 포함) — 업무가 아직 완료일 때만
 * 확인 = 그 업무를 열거나(그 화면으로 가는 알림 자동 읽음) [확인](읽음). 최근 14일 · 업무 알림만(링크 /tasks/…) · 보관·처리된 알림은 뺌.
 * 지금 그 업무를 볼 수 있는 사람에게만(권한이 빠졌으면 안 실음 — GPT 검사 P0) · 종류별로 최근 10건씩 싣고 숫자는 전부 셈(GPT P1: 댓글이 많아도 요청이 밀려나지 않게).
 */
export type TaskInboxKind = 'comment' | 'review' | 'extension' | 'done';
export type TaskInboxItem = {
  id: string; kind: TaskInboxKind; label: string; task_id: string; task_title: string; body: string | null;
  from_name: string | null; link: string; at: string; can_approve: boolean;
};

export async function taskInbox(sql: Sql, user: SessionUser): Promise<{ items: TaskInboxItem[]; count: number; counts: Record<TaskInboxKind, number> }> {
  const units = await accessibleUnitIds(user, sql);
  const rows = await sql<{ id: string; type: string; title: string; body: string | null; link: string; at: Date; count: number; meta: Record<string, unknown> | null;
    dedupe_key: string | null; task_id: string; task_title: string; task_status: string; from_name: string | null; kind: TaskInboxKind; kind_total: number }[]>`
    with n as (
      select n.*, case
          when n.type in ('comment', 'mention') then 'comment'
          when n.type = 'review_requested' and n.meta->>'kind' = 'extension' then 'extension'
          when n.type = 'review_requested' then 'review'
          when n.type = 'review_result' and n.dedupe_key like 'extend\\_%' then 'extension'
          when n.type = 'task_done_for_requester' and n.meta->>'kind' in ('review_fallback', 'review_skipped') then 'done'
        end as kind
      from notifications n
      where n.user_id = ${user.id} and n.read_at is null and n.archived_at is null and n.action_done is null
        and n.entity_type = 'task' and n.link like '/tasks/%' and n.created_at > now() - interval '14 days')
    , v as (
    select n.id, n.type, n.title, n.body, n.link, n.created_at as at, n.count, n.meta, n.dedupe_key, n.kind,
      t.id as task_id, t.title as task_title, t.status as task_status, u.name as from_name,
      row_number() over (partition by n.kind, t.id order by n.created_at desc) as rt
    from n
    join tasks t on t.id = n.entity_id and t.deleted_at is null
    join org_units vo on vo.id = t.org_unit_id and vo.tenant = ${tenantOf(user)}
    left join users u on u.id = n.actor_id
    where n.kind is not null
      -- 지금 그 업무를 열 수 있는 사람에게만(GPT P0) — 업무 상세 열람 기준과 같은 SQL, 숫자도 이 기준으로 전부 셈(GPT P1: 건수 제한 없음)
      and ${taskSeenSql(sql, user, units)}
      -- 검토 요청은 업무가 아직 검토 중일 때만 · 넘기기는 그 요청(번호)이 아직 대기 중일 때만(GPT P1) · 결재선은 그 회차·차례가 지금 결재 대기일 때만(앞 차례 결재자에게 남지 않게) · 옛 연장 승인 요청도 대기 중일 때만
      and (n.kind <> 'review' or case
            when n.dedupe_key like 'handoff:%' then coalesce(t.requested_by, t.created_by) = n.user_id and exists (select 1 from task_handoffs h where h.id::text = substr(n.dedupe_key, 9) and h.task_id = t.id and h.status = 'pending')
            when n.dedupe_key like 'appr:%' then t.status = 'review' and exists (select 1 from task_approvals a where a.task_id = t.id and a.status = 'pending'
              and n.dedupe_key = 'appr:' || t.id::text || ':' || a.round::text || ':' || a.step::text)
            -- 다시 검토 요청된 업무는 가장 새 요청만 봄(읽음 여부와 상관없이) — 새 요청을 [확인]하면 안 읽은 옛 요청이 다시 떠오르지 않게(Codex P2, PR #54)
            else t.status = 'review' and not exists (select 1 from notifications n2 where n2.user_id = n.user_id and n2.entity_type = 'task'
              and n2.entity_id = n.entity_id and n2.type = 'review_requested' and n2.dedupe_key like 'review:%' and n2.created_at > n.created_at) end)
      and (n.kind <> 'done' or t.status = 'done') -- 다시 열린 업무의 '직접 완료' 알림은 뺌
      and (n.type <> 'review_requested' or n.kind <> 'extension' or exists (select 1 from task_due_extensions x
            where x.id::text = n.meta->>'extensionId' and x.status = 'pending'))
    )
    -- 검토 요청은 업무마다 가장 최근 1건만(다시 검토 요청돼 안 읽은 옛 요청이 같이 남아도 두 줄로 세지 않게)
    , w as (select v.*, row_number() over (partition by v.kind order by v.at desc) as rn, count(*) over (partition by v.kind)::int as kind_total
      from v where v.kind <> 'review' or v.rt = 1)
    select * from w where rn <= 10 order by at desc`;
  // 종류별 최근 10건만 싣고, 숫자는 그 종류 전체(kind_total)
  const counts: Record<TaskInboxKind, number> = { comment: 0, review: 0, extension: 0, done: 0 };
  for (const r of rows) counts[r.kind] = r.kind_total;
  const label = (r: (typeof rows)[number]) => {
    if (r.kind === 'comment' && r.dedupe_key?.startsWith('attver:')) return '파일 수정'; // 첨부 파일을 고쳐 저장(attachmentEdit.ts — 알림 종류는 comment)
    if (r.kind === 'comment') return r.type === 'mention' ? '나를 언급' : r.count > 1 ? `새 댓글 ${r.count}개` : r.title.startsWith('답글') ? '답글' : '새 댓글';
    if (r.kind === 'extension') return r.type === 'review_requested' ? '마감 연장 승인 요청' : (r.title.split(':')[0] || '마감 연장').trim();
    if (r.kind === 'done') return r.meta?.kind === 'review_fallback' ? '마감 뒤 직접 완료' : '검토 없이 완료';
    if (r.dedupe_key?.startsWith('handoff:')) return '담당 넘기기 요청';
    return r.meta?.kind === 'approval' ? '결재 요청' : '검토 요청';
  };
  // [승인] 바로 처리는 검토·결재 요청만(권한은 처리할 때 서버가 다시 봄 — 결재 차례가 아니면 거절). 넘기기·연장은 업무를 열어서
  const canApprove = (r: (typeof rows)[number]) => r.kind === 'review' && !r.dedupe_key?.startsWith('handoff:') && r.task_status === 'review';
  const items = rows.map((r) => ({ id: r.id, kind: r.kind, label: label(r), task_id: r.task_id, task_title: r.task_title, body: r.body,
    from_name: r.from_name, link: r.link, at: new Date(r.at).toISOString(), can_approve: canApprove(r) }));
  return { items, count: counts.comment + counts.review + counts.extension + counts.done, counts };
}
