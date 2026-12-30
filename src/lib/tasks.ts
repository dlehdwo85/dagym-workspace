import { z } from 'zod';
import { eulReul } from './orgKinds';
import { db, type Sql } from './db';
import { accessibleUnitIds, assertUnitAccess, loadTaskForUser, taskVisibleSql, taskSeenSql, visibleTaskIds, atLeast, teamTaskLevel, subTeamsSql } from './access';
import { HttpError, badRequest, conflict, forbidden, notFound } from './errors';
import { activity } from './log';
import { notify } from './notifications';
import { nextDate, normalizeRule } from './recurrence';
import { addDays, todaySeoul, weekRangeSeoul } from './time';
import { STATUS_LABEL, tenantOf, type SessionUser, type TaskStatus } from './types';
import { zDate, zTime, zUuid } from './api';
import { assignedSql, clearParts, coAssigneesCol, coIds, isCoAssignee, partsOf, replaceCoAssignees, homeTeamSql, reviewMineSql, setPart } from './taskAssignees';

export const taskInput = z.object({
  title: z.string().trim().min(1, '제목을 입력하세요').max(200),
  description: z.string().max(20000).optional(),
  projectId: zUuid.nullable().optional(),
  parentId: zUuid.nullable().optional(),
  orgUnitId: zUuid.optional(),
  brandId: z.enum(['dagym', 'hilink', 'bodylab']).nullable().optional(),
  /** 대표 확정(10/19): 만든 공간(영업·마케팅). 비우면 업무 공간 */
  space: z.enum(['sales', 'marketing']).nullable().optional(),
  assigneeId: zUuid.nullable().optional(),
  /** WORKIN_V3 요청자(업무를 부여한 사람). 기본 = 만든 사람 */
  requestedById: zUuid.nullable().optional(),
  collaboratorIds: z.array(zUuid).max(30).optional(),
  status: z.enum(['todo', 'in_progress', 'review', 'on_hold', 'done']).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  startDate: zDate.nullable().optional(),
  dueDate: zDate.nullable().optional(),
  dueTime: zTime.nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).optional(),
  approvalRequired: z.boolean().optional(),
  /** 대표 12/04 확정 B: 업무별 '검토 필수' — 켜면 담당자의 [완료]가 요청자 검토 요청으로 간다(요청자·관리자가 켜고 끔). 기본 꺼짐 */
  reviewRequired: z.boolean().optional(),
  recurrenceRule: z.string().max(300).nullable().optional(),
  checklist: z.array(z.string().trim().min(1).max(300)).max(100).optional(),
  dependsOn: z.array(zUuid).max(30).optional(),
  sectionId: zUuid.nullable().optional(),
  taskType: z.enum(['normal', 'milestone', 'approval', 'inspection']).optional(),
  photoRequired: z.number().int().min(0).max(20).optional(),
  approvalLineId: zUuid.nullable().optional(),
  /** S-6 예상 소요 시간(분) */
  estimateMinutes: z.number().int().min(0).max(100000).nullable().optional(),
  /** 대표 12/18: 캘린더 블록 길이(분) — 블록 끝 = 마감 시각. 비우면 1시간 */
  calMinutes: z.number().int().min(15).max(1440).nullable().optional(),
  /** 캘린더에 표시 (기본 켜짐) */
  showOnCalendar: z.boolean().optional(),
  sortOrder: z.number().optional(),
  /** V8 8번: 미리 알림(분 전, 최대 3개). null = 각자 기본(시간 있는 업무 60분 전, 날짜만은 당일 09시) */
  reminderMinutes: z.array(z.number().int().min(0).max(10080)).max(3).nullable().optional(),
  /** 로컬 10/20(대표): 마감 알림을 알람처럼(전체 화면·소리·[해제]). null = 설정 기본값(업무 끔·높음/긴급은 '중요' 기본 켬) */
  alarm: z.boolean().nullable().optional(),
  /** V6 13번: 담당자 여러 명 → 각자 1건씩 (만들 때만) */
  assigneeIds: z.array(zUuid).max(50).optional(),
  /** #475 함께 맡는 담당자(첫 담당자 = assigneeId 말고, 최대 20명) — 만들 때·고칠 때(전체 교체, 요청자·관리자) */
  coAssigneeIds: z.array(zUuid).max(20).optional(),
  /** #475 예전 완료 규칙 — 대표 10/24 다시 설계 뒤로는 쓰지 않음(담당자가 여럿이면 항상 모두 내 몫 완료 뒤 업무 완료). 예전 화면 호환으로 받기만 */
  completeRule: z.enum(['primary', 'all']).optional(),
  /** 담당자 본인의 '내 몫 완료'(done)·취소(open) — 담당자가 여럿이면 마지막 사람이 끝낼 때 업무 완료, 혼자면 업무 상태 그대로 */
  myPart: z.enum(['done', 'open']).optional(),
  finish: z.boolean().optional(), // 334차: 요청자·관리자급의 '완료 처리'(내 몫이 있어도 내 몫 완료가 아니라 업무 완료)
  /** V14 8번: 팀에 배정 — each = 팀원 모두에게 각각, lead = 팀장이 담당자 지정 */
  teamId: zUuid.nullable().optional(),
  teamMode: z.enum(['each', 'lead', 'tag']).optional(), // tag(R-16): 소속 팀만 붙이고 담당자는 그대로
  /** #219(대표 12/05 '운영팀 화면에서 만든 업무가 본사로 감'): 지금 보고 있는 팀(업무 화면 팀 칩) — teamId 를 안 골랐을 때 이 팀에 넣을 수 있으면 이 팀,
   *  못 넣는 팀이면 조용히 기본 규칙으로(오류 없음). 만들 때만 씀 */
  teamHint: zUuid.optional(),
  /** P2 조직 개편(대표 10/26): 함께하는 부서 — 붙이면 그 부서(팀)와 위 단위가 같이 본다(주관 부서 teamId 는 그대로). 고칠 때는 전체 교체 */
  collabTeamIds: z.array(zUuid).max(10).optional(),
  version: z.number().int().optional(),
  reviewNote: z.string().max(2000).optional(),
  /** 197차(#460): 리드 업무 [완료] 때 고른 다음 행동 — 다음 연락일(+ 할 일) 또는 종결(성사·보류·실패, 보류·실패는 사유) · 다시 볼 날. 없으면 예전처럼 자동 7일 */
  leadFollowUp: z.union([
    z.object({ nextDate: zDate, nextAction: z.string().trim().max(200).optional() }),
    z.object({ close: z.enum(['계약완료', '보류', '실패']), reason: z.string().trim().max(500).optional(), revisitDate: zDate.nullable().optional() }),
  ]).optional(),
});
export type TaskInput = z.infer<typeof taskInput>;

/**
 * #1164(대표 11/24 "영업시트에서 넘어온 업무 중 현설이 없거나 미팅이 없으면 스케줄을 잡으라는 표시"): 영업 출처(sales_ref) 열린 업무에
 * 연결된 일정이 하나도 없으면 'any'(현장설명회·미팅을 잡아 주세요), 공고에 현장설명회 '없음'이 적혀 있으면 'meeting'(미팅만 권함), 아니면 null.
 * '일정' = 업무에 연결된 일정·업무로 만든 일정 중 입찰 마감(날짜 맞춤 sync) 일정과 업무 시간 배정(블록)은 뺀 것 — 현장설명회·미팅·같은 출처 일정.
 * 완료·보류, 마감이 지난 업무는 띄우지 않는다. 화면에서는 영업 공간을 쓰는 사람에게만 보인다(#1143).
 */
export const NEEDS_SCHEDULE_SQL = (sql: Sql) => sql`case when t.sales_ref is not null and t.status not in ('done', 'on_hold')
    and (t.due_date is null or t.due_date >= (now() at time zone 'Asia/Seoul')::date)
    and not exists (select 1 from event_tasks lk join events le on le.id = lk.event_id where lk.task_id = t.id and le.deleted_at is null and not coalesce(lk.sync, false) and lk.role <> 'block' and le.kind <> 'task_block')
    and not exists (select 1 from events oe where oe.task_id = t.id and oe.deleted_at is null and oe.kind <> 'task_block')
  then case when coalesce((t.sales_ref->'bidInfo'->>'briefingNone')::boolean, false) then 'meeting' else 'any' end end`;

export const TASK_COLS = (sql: Sql, uid: string | null = null) => sql`
  t.id, t.title, t.description, t.status, t.priority, t.project_id, t.parent_id, t.org_unit_id, t.brand_id, t.space,
  t.assignee_id, t.start_date, t.due_date, to_char(t.due_time, 'HH24:MI') as due_time, t.tags, t.approval_required, t.review_required,
  t.review_requested_at, t.approved_at, t.approved_by, t.completed_at, t.recurrence_rule, t.recurrence_stopped,
  t.version, t.created_by, t.created_at, t.updated_at, t.sort_order, t.section_id, t.assignee_ack_at, t.task_type, t.photo_required, t.approval_line_id, t.review_of,
  t.estimate_minutes, t.cal_minutes, t.show_on_calendar, t.requested_by, rq.name as requested_by_name, t.batch_id, t.reminder_minutes, t.alarm, t.lead_id, t.sales_ref, t.assigned_by_rule,
  ${NEEDS_SCHEDULE_SQL(sql)} as needs_schedule,
  t.complete_rule, t.assignee_done_at is not null as assignee_done, t.share, ${coAssigneesCol(sql)},
  t.due_extend_count, (select json_build_object('id', x.id, 'from', to_char(x.from_date, 'YYYY-MM-DD'), 'to', to_char(x.to_date, 'YYYY-MM-DD'), 'toTime', to_char(x.to_time, 'HH24:MI'), 'reason', x.reason, 'by', x.requested_by, 'byName', xu.name)
    from task_due_extensions x join users xu on xu.id = x.requested_by where x.task_id = t.id and x.status = 'pending' order by x.created_at desc limit 1) as ext_pending,
  t.team_id, (select tm.name from teams tm where tm.id = t.team_id) as team_name, (select tm.color from teams tm where tm.id = t.team_id) as team_color,
  (select coalesce(array_agg(ctm.name order by ctm.name), '{}') from task_teams ctc join teams ctm on ctm.id = ctc.team_id where ctc.task_id = t.id) as collab_teams,
  case when t.batch_id is null then null else (select json_build_object('total', count(*)::int, 'done', count(*) filter (where b.status = 'done')::int) from tasks b where b.batch_id = t.batch_id and b.deleted_at is null) end as batch,
  -- 대표 #799 협업 업무 칸: 같이 받은 묶음(각자 1건씩)의 다른 담당과 그 업무 상태
  case when t.batch_id is null then null else (select coalesce(json_agg(json_build_object('id', b.assignee_id, 'name', ba.name, 'status', b.status) order by ba.name), '[]'::json)
    from tasks b left join users ba on ba.id = b.assignee_id where b.batch_id = t.batch_id and b.deleted_at is null and b.id <> t.id) end as batch_people,
  (select coalesce(sum(extract(epoch from (be.end_at - be.start_at)) / 60), 0)::int from events be
    where be.deleted_at is null and be.kind = 'task_block' and (be.task_id = t.id or be.id in (select event_id from event_tasks where task_id = t.id and role = 'block'))) as scheduled_minutes,
  (select count(*)::int from event_tasks lk where lk.task_id = t.id) as event_count,
  -- V37 8: 연결 일정 중 장소 있는 가장 가까운 미팅(지난 지 하루 안 포함) — 목록·카드에 📍장소·시간
  (select json_build_object('id', me.id, 'location', me.location, 'start', me.start_at) from event_tasks ml join events me on me.id = ml.event_id
    where ml.task_id = t.id and me.deleted_at is null and me.location <> '' and me.start_at > now() - interval '1 day' order by me.start_at limit 1) as meeting,
  (select count(*)::int from attachments ph where ph.task_id = t.id and ph.deleted_at is null and ph.upload_status = 'ready' and ph.kind = 'file' and ph.mime_type like 'image/%') as photo_count,
  (select coalesce(jsonb_object_agg(fv.field_id, fv.value), '{}'::jsonb) from task_field_values fv where fv.task_id = t.id) as fields,
  au.name as assignee_name, p.name as project_name, p.color as project_color, o.name as org_unit_name,
  (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at is null) as subtask_count,
  (select count(*)::int from tasks s where s.parent_id = t.id and s.deleted_at is null and s.status = 'done') as subtask_done,
  (select count(*)::int from task_checklist_items ci where ci.task_id = t.id) as checklist_total,
  (select count(*)::int from task_checklist_items ci where ci.task_id = t.id and ci.done) as checklist_done,
  (select count(*)::int from task_checklist_items ci where ci.task_id = t.id and ci.assignee_id = ${uid} and not ci.done) as my_items,
  (select count(*)::int from comments cm where cm.task_id = t.id and cm.deleted_at is null) as comment_count,
  (select count(*)::int from attachments at where at.task_id = t.id and at.deleted_at is null) as attachment_count,
  -- 330차(대표 11/02 15:2x 첨부 파일 종류 표기): 목록 📎 칩에 'HWP 2 · PDF 1' 처럼 종류별로 묶어 보이게
  --   332차 보완(로컬 16:3x: 94개 업무가 'JPG 29 · HWP 1' — 이름 목록 30개 제한을 세서 틀림): 서버가 종류(kind·확장자·형식)별로 전부 센다
  (select coalesce(json_agg(json_build_object('kind', x.kind, 'ext', x.ext, 'mime', x.mime_type, 'n', x.n) order by x.n desc, x.ext), '[]'::json)
     from (select af.kind, lower(substring(af.file_name from '\\.([A-Za-z][A-Za-z0-9]{0,4})$')) as ext, af.mime_type, count(*)::int as n
             from attachments af where af.task_id = t.id and af.deleted_at is null group by 1, 2, 3) x) as attachment_kinds,
  -- V35 1: 고객에게 보낸 자료(메일·다운로드 링크) · 고객이 열어 봄
  (select case when count(*) = 0 then null when bool_or(a.action = 'share_opened') then 'opened' else 'sent' end from activities a
     where a.entity_type = 'task' and a.entity_id = t.id and a.action in ('mail_sent', 'share_created', 'share_opened')) as share_state,
  (select count(*)::int from task_dependencies d join tasks dt on dt.id = d.depends_on_id
     where d.task_id = t.id and dt.status <> 'done' and dt.deleted_at is null) as blocked_by_count,
  (select max(a.created_at) from activities a where a.entity_type = 'task' and a.entity_id = t.id
     and (a.action = 'created' or a.changes ? 'assigneeId')) as assigned_at`;

export const TASK_FROM = (sql: Sql) => sql`
  from tasks t
  left join users au on au.id = t.assignee_id
  left join users rq on rq.id = t.requested_by
  left join projects p on p.id = t.project_id
  left join org_units o on o.id = t.org_unit_id`;

/** 348차: 검색어 → ilike 꼴(%·_·\\ 는 글자 그대로) */
export function searchLike(q: string) { return '%' + q.replace(/[%_\\]/g, (m) => '\\' + m) + '%'; }
export type SearchMatch = { in: '제목' | '설명' | '태그' | '원천' | '댓글' | '체크리스트' | '첨부' | '하위 업무'; text: string | null };
/** 348차(대표 '아름까지만 검색해도 풀네임 다 보이게'): 일치한 곳과 그 둘레 한 줄 — 낱말이 잘리지 않게 앞뒤 빈칸까지 넓힌다(제목 일치는 줄 자체가 보이므로 글 없음) */
export function searchMatch(q: string, r: Record<string, any>): SearchMatch | null {
  const has = (s: unknown) => typeof s === 'string' && s.toLowerCase().includes(q.toLowerCase());
  if (has(r.title)) return { in: '제목', text: null };
  const pick = (where: SearchMatch['in'], s: unknown) => (has(s) ? { in: where, text: snippet(String(s), q) } : null);
  return pick('설명', r.description) ?? (Array.isArray(r.tags) && r.tags.some(has) ? { in: '태그', text: r.tags.filter(has).join(', ') } : null)
    ?? pick('원천', r.sales_ref?.name) ?? pick('댓글', r.m_comment) ?? pick('체크리스트', r.m_check) ?? pick('첨부', r.m_attach) ?? pick('하위 업무', r.m_sub);
}
export function snippet(text: string, q: string, before = 24, after = 40) {
  const flat = text.replace(/\s+/g, ' ').replace(/[|*>#`]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  const i = flat.toLowerCase().indexOf(q.toLowerCase()); if (i < 0) return flat.slice(0, before + after);
  let a = Math.max(0, i - before), b = Math.min(flat.length, i + q.length + after);
  // 낱말 경계까지(아름 → 아름베스트빌6차아파트): 앞은 빈칸까지 최대 20자, 뒤는 빈칸·마침표까지 최대 30자
  const a0 = a; while (a > 0 && flat[a - 1] !== ' ' && a0 - a < 20) a--;
  const b0 = b; while (b < flat.length && !/[ .,]/.test(flat[b]) && b - b0 < 30) b++;
  return `${a > 0 ? '…' : ''}${flat.slice(a, b).trim()}${b < flat.length ? '…' : ''}`;
}

export const listQuery = z.object({
  // U-0a 주소창 값은 사람이 고칠 수 있다 — 모르는 보기·옵션 값은 오류 대신 기본값으로
  view: z.enum(['all', 'my', 'today', 'overdue', 'week', 'review', 'risk', 'requested', 'done', 'extend']).catch('all'),
  projectId: zUuid.optional(),
  orgUnitId: zUuid.optional(),
  brandId: z.string().optional(),
  space: z.enum(['work', 'sales', 'marketing']).optional().catch(undefined),
  assigneeId: zUuid.optional(),
  requestedById: zUuid.optional(),
  status: z.string().optional(), // 콤마 구분
  q: z.string().max(100).optional(),
  from: zDate.optional().catch(undefined),
  to: zDate.optional().catch(undefined),
  parentId: zUuid.optional(),
  teamId: zUuid.optional(),
  includeSubtasks: z.enum(['0', '1']).optional().catch(undefined),
  includeDone: z.enum(['0', '1', 'recent', 'week']).optional().catch(undefined), // week = #508 이번 주(월요일, 서울) 완료까지 — 화면 맨 아래 '완료됨' 칸
  limit: z.coerce.number().int().min(1).max(1000).catch(500),
  /** V20 완료 보관: 이 달(YYYY-MM, 서울 기준)에 완료한 업무만 */
  doneMonth: z.string().regex(/^\d{4}-\d{2}$/).optional().catch(undefined),
  /** V20 이월만 보기: 지난달 이전부터 이어진 진행 중 업무(마감일, 없으면 만든 날 기준) */
  carried: z.enum(['1']).optional().catch(undefined),
  /** V35 1 첨부 있음 */
  hasAttach: z.enum(['1']).optional().catch(undefined),
  /** 꼬리표가 정확히 이 값인 업무만 — 업무 목록 '점검 보완만'(점검에서 만든 보완 요청 업무) */
  tag: z.string().trim().min(1).max(40).optional().catch(undefined),
  /** #1164 '일정 없음' — 영업 출처 열린 업무 중 현장설명회·미팅 일정이 없는 것 */
  noSchedule: z.enum(['1']).optional().catch(undefined),
});

/** V20 완료 보관: 달별 완료 개수 (서울 기준 완료일, 볼 수 있는 업무만, 담당자 필터 선택) */
/** V14 42번: 보기 칩 건수(목록과 같은 조건·필터, 담당자 필터는 제외) — 0건은 화면에서 숨김 */
export const COUNT_VIEWS = ['my', 'requested', 'overdue', 'week', 'review', 'extend'] as const;
export async function viewCounts(u: SessionUser, raw: Record<string, string>) {
  const sql = db();
  const units = await accessibleUnitIds(u, sql);
  const today = todaySeoul();
  const base = { ...raw }; delete base.view; delete base.assigneeId; delete base.limit; delete base.doneMonth; delete base.carried;
  if (base.includeDone === 'week') base.includeDone = '0'; // #508 칩 건수 = 진행 중만(이번 주 완료는 목록 맨 아래 '완료됨' 칸)
  // 12/10 ⑥: 보기 6개가 권한 조건(taskVisibleSql)을 6번 되풀이하던 큰 조회(5만 자·계획 2천 줄)를 — 공통 조건 한 번 + 보기별 count(*) filter 로
  const q = listQuery.parse(base);
  const vw = COUNT_VIEWS.map((v) => viewWhere(sql, u, { ...q, view: v }, units, today));
  const parts = vw.map((w, i) => sql`count(*) filter (where ${w})::int as ${sql(COUNT_VIEWS[i])}`);
  // 어느 보기에도 안 드는 업무(대부분)는 무거운 권한 조건을 계산하지 않게 먼저 거른다
  const anyView = vw.map((w) => sql`(${w})`).reduce((a, c) => sql`${a} or ${c}`);
  const [r] = await sql<Record<string, number>[]>`select ${parts.reduce((a, c) => sql`${a}, ${c}`)} from tasks t where (${anyView}) and ${baseWhere(sql, u, q, units, today)}`;
  return { counts: r };
}

/**
 * 대표 12/04 확정 B(가)(나): 요청자의 '검토할 것'(내가 확인할 검토 요청)과 '최근 완료'(내가 요청한 업무를 담당자가 검토 없이 끝낸 것, 3일) —
 * 바로 완료가 기본이라 놓치지 않게 '내가 요청한 업무' 맨 위에 모아 보여 준다. 볼 수 있는 업무만(taskVisibleSql)
 */
export async function reviewBox(u: SessionUser) {
  const sql = db();
  const units = await accessibleUnitIds(u, sql);
  const vis = taskVisibleSql(sql, u, units);
  const [review, recentDone] = await Promise.all([
    sql<{ id: string; title: string; assignee_name: string | null; review_requested_at: Date | null; review_required: boolean }[]>`select t.id, t.title, au.name as assignee_name, t.review_requested_at, t.review_required
      from tasks t left join users au on au.id = t.assignee_id
      where t.deleted_at is null and t.parent_id is null and t.status = 'review' and t.approval_line_id is null and ${reviewMineSql(sql, u.id)} and ${vis}
      order by t.review_requested_at nulls last limit 30`,
    sql<{ id: string; title: string; assignee_name: string | null; completed_at: Date }[]>`select t.id, t.title, au.name as assignee_name, t.completed_at
      from tasks t left join users au on au.id = t.assignee_id
      where t.deleted_at is null and t.parent_id is null and t.status = 'done' and t.review_of is null and t.approved_at is null
        and coalesce(t.requested_by, t.created_by) = ${u.id} and t.assignee_id is not null and t.assignee_id <> ${u.id}
        and t.completed_at > now() - interval '3 days' and ${vis}
        and not exists (select 1 from activities a where a.entity_type = 'task' and a.entity_id = t.id and a.actor_id = ${u.id}
          and a.action in ('completed', 'closed_by') and a.created_at >= t.completed_at - interval '1 minute')
      order by t.completed_at desc limit 30`,
  ]);
  return { review, recentDone };
}

/** 부서·팀 칩 조건(별칭 t) — 그 팀 업무 + 함께하는 부서로 붙은 업무.
 *  #285(대표 12/10 '문의 들어왔던 걸 완료하지 않았는데 갑자기 안 보임', '완료에서 공동 업무가 안 보임'): 팀이 없는 업무 중 내가 담당·공동 담당·요청한 것은
 *  내가 그 팀 사람이면 그 팀 칩에서도 보인다(팀 없는 업무가 주 소속 팀 칩에서 사라지지 않게). 목록·칩 건수·완료 달 목록이 같은 규칙 */
function teamFilterSql(sql: Sql, u: SessionUser, teamId: string) {
  return sql`(t.team_id = ${teamId} or exists (select 1 from task_teams ctq where ctq.task_id = t.id and ctq.team_id = ${teamId})
    or (t.team_id is null and (${assignedSql(sql, u.id)} or t.requested_by = ${u.id})
      and exists (select 1 from team_members tmm where tmm.team_id = ${teamId} and tmm.user_id = ${u.id})))`;
}

export async function doneMonths(u: SessionUser, raw: Record<string, string>) {
  const q = z.object({ assigneeId: zUuid.optional().catch(undefined), projectId: zUuid.optional().catch(undefined), teamId: zUuid.optional().catch(undefined) }).parse(raw);
  const sql = db();
  const units = await accessibleUnitIds(u, sql);
  const rows = await sql<{ month: string; n: number }[]>`select to_char(t.completed_at at time zone 'Asia/Seoul', 'YYYY-MM') as month, count(*)::int n
    from tasks t where t.deleted_at is null and t.status = 'done' and t.parent_id is null and t.completed_at is not null and ${taskVisibleSql(sql, u, units)}
      ${q.assigneeId ? sql`and ${assignedSql(sql, q.assigneeId)}` : sql``} ${q.projectId ? sql`and t.project_id = ${q.projectId}` : sql``} ${q.teamId ? sql`and ${teamFilterSql(sql, u, q.teamId)}` : sql``}
    group by 1 order by 1 desc limit 60`;
  return { months: rows };
}

/** 목록 조건(보기·필터·권한) — 목록과 V14 42번 칩 건수가 같은 규칙을 쓴다 */
function taskWhere(sql: Sql, u: SessionUser, q: z.infer<typeof listQuery>, units: string[] | null, today: string) {
  return sql`${baseWhere(sql, u, q, units, today)} and ${viewWhere(sql, u, q, units, today)}`;
}
/** #508 '완료됨' 칸: 진행 중 + 이번 주(월요일 0시, 서울) 완료 — 보기 조건의 '완료 아님' 자리에도 같이 씀 */
function notDoneSql(sql: Sql, q: z.infer<typeof listQuery>) {
  return q.includeDone === 'week' ? sql`(t.status <> 'done' or t.completed_at >= date_trunc('week', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul')` : sql`t.status <> 'done'`;
}
/** 보기(view)와 상관없는 공통 조건(권한·필터) */
function baseWhere(sql: Sql, u: SessionUser, q: z.infer<typeof listQuery>, units: string[] | null, today: string) {
  const conds = [sql`t.deleted_at is null`, taskVisibleSql(sql, u, units)];
  const notDone = notDoneSql(sql, q);
  if (q.parentId) conds.push(sql`t.parent_id = ${q.parentId}`);
  else if (q.includeSubtasks !== '1') conds.push(sql`t.parent_id is null`);
  if (q.projectId) conds.push(sql`t.project_id = ${q.projectId}`);
  if (q.orgUnitId) {
    conds.push(sql`t.org_unit_id in (with recursive s as (select id from org_units where id = ${q.orgUnitId}
      union select c.id from org_units c join s on c.parent_id = s.id) select id from s)`);
  }
  if (q.brandId) conds.push(sql`t.brand_id = ${q.brandId}`);
  if (q.space) conds.push(q.space === 'work' ? sql`t.space is null` : sql`t.space = ${q.space}`); // 대표 확정(10/19) 업무 목록 '공간' 필터
  if (q.teamId) conds.push(teamFilterSql(sql, u, q.teamId)); // V14 8번 + 함께하는 부서 + #285 팀 없는 내 업무
  if (q.assigneeId) conds.push(assignedSql(sql, q.assigneeId)); // #475 공동 담당 업무도 그 사람 업무로
  if (q.requestedById) conds.push(sql`t.requested_by = ${q.requestedById}`);
  if (q.status) {
    const raw = q.status.split(','); const st = raw.filter((s) => s in STATUS_LABEL);
    // 334차(로컬 11/02 관찰: ?status=open 에 완료 98건 섞임): open = 완료 아닌 것 전부(예전엔 모르는 값이라 무시됨)
    if (raw.includes('open')) conds.push(st.length ? sql`(t.status <> 'done' or t.status = any(${st}))` : sql`t.status <> 'done'`);
    else if (st.length) conds.push(sql`t.status = any(${st})`);
  } else if (q.includeDone === '0' && !q.q) conds.push(sql`t.status <> 'done'`); // 348차: 검색 중엔 완료 업무도 찾는다
  // V6 16번: 완료해도 오늘(서울 자정까지)은 목록에 남기고, 댓글이 달린 완료 업무는 7일 동안
  else if (q.includeDone === 'recent') conds.push(sql`(t.status <> 'done' or t.completed_at >= ${today}::date::timestamp at time zone 'Asia/Seoul'
    or (t.completed_at > now() - interval '7 days' and exists (select 1 from comments c where c.task_id = t.id and c.deleted_at is null)))`);
  else if (q.includeDone === 'week') conds.push(notDone);
  if (q.q) {
    // 348차(대표 11/03 02:4x '아름베스트빌이 있는데 검색해도 안 나옴 — 제목·설명·댓글 등 이름이 있으면 뜨게'): 제목·설명·태그 + 댓글·체크리스트·첨부 이름·하위 업무·원천(공고·리드) 이름
    const like = searchLike(q.q);
    conds.push(sql`(t.title ilike ${like} or t.description ilike ${like} or exists (select 1 from unnest(t.tags) tg where tg ilike ${like})
      or t.sales_ref->>'name' ilike ${like}
      or exists (select 1 from comments sc where sc.task_id = t.id and sc.deleted_at is null and sc.body ilike ${like})
      or exists (select 1 from task_checklist_items sci where sci.task_id = t.id and sci.text ilike ${like})
      or exists (select 1 from attachments sa where sa.task_id = t.id and sa.deleted_at is null and (sa.file_name ilike ${like} or sa.doc_title ilike ${like}))
      or exists (select 1 from tasks ss where ss.parent_id = t.id and ss.deleted_at is null and (ss.title ilike ${like} or ss.description ilike ${like})))`);
  }
  if (q.doneMonth) conds.push(sql`t.completed_at >= (${q.doneMonth + '-01'}::date::timestamp at time zone 'Asia/Seoul') and t.completed_at < ((${q.doneMonth + '-01'}::date + interval '1 month')::timestamp at time zone 'Asia/Seoul')`);
  if (q.hasAttach) conds.push(sql`exists (select 1 from attachments at where at.task_id = t.id and at.deleted_at is null)`);
  if (q.tag) conds.push(sql`${q.tag} = any(t.tags)`);
  if (q.noSchedule) conds.push(sql`${NEEDS_SCHEDULE_SQL(sql)} is not null`);
  if (q.carried) conds.push(sql`t.status <> 'done' and coalesce(t.due_date, (t.created_at at time zone 'Asia/Seoul')::date) < date_trunc('month', (now() at time zone 'Asia/Seoul'))::date`);
  if (q.from) conds.push(sql`coalesce(t.due_date, t.start_date) >= ${q.from}`);
  if (q.to) conds.push(sql`coalesce(t.start_date, t.due_date) <= ${q.to}`);
  return conds.reduce((a, c) => sql`${a} and ${c}`);
}
/** 보기(view)별 조건 — 없으면 true */
function viewWhere(sql: Sql, u: SessionUser, q: z.infer<typeof listQuery>, units: string[] | null, today: string) {
  const conds = [sql`true`];
  const notDone = notDoneSql(sql, q);
  switch (q.view) {
    case 'my':
      conds.push(sql`(${assignedSql(sql, u.id)} or exists (select 1 from task_collaborators tc where tc.task_id = t.id and tc.user_id = ${u.id})
        or exists (select 1 from task_checklist_items mi where mi.task_id = t.id and mi.assignee_id = ${u.id} and not mi.done))`); // R-15 6번: 내 몫 체크리스트가 남은 업무도
      conds.push(notDone);
      break;
    case 'done': // V6 5번 완료 보관: 완료일 기준 (화면에서 월별로 묶음)
      conds.push(sql`t.status = 'done'`);
      break;
    case 'requested': // 내가 요청한 업무 (Asana "내가 배정한 작업")
      // 대표 12/17 "내가 요청한 업무에는 내 건 안 보여도 됨(내 업무에서 봄) — 남한테 요청한 업무를 따로 보는 게 중요":
      //   담당이 나 혼자인 업무는 빼고, 다른 담당자(공동 담당 포함)가 있거나 아직 담당이 없는 업무만
      conds.push(sql`t.requested_by = ${u.id} and not (${assignedSql(sql, u.id)}
        and not (coalesce(t.assignee_id <> ${u.id}, false) or exists (select 1 from task_assignees tao where tao.task_id = t.id and tao.user_id <> ${u.id})))`);
      break;
    case 'today':
      conds.push(sql`${assignedSql(sql, u.id)} and ${notDone} and (t.due_date <= ${today} or t.start_date <= ${today})`);
      break;
    case 'overdue':
      conds.push(sql`t.status <> 'done' and t.due_date < ${today}`);
      break;
    case 'week': {
      const w = weekRangeSeoul();
      conds.push(sql`${notDone} and t.due_date between ${w.start} and ${w.end}`);
      break;
    }
    case 'review': {
      conds.push(sql`t.status = 'review'`);
      // 대표 12/04 확정 B(가): 내가 확인할 검토(요청자 · [검토] 업무 담당)는 역할과 상관없이 누구나 · 현장 관리자 이상은 볼 수 있는 단위의 검토 요청 전체도
      const mineRv = reviewMineSql(sql, u.id);
      if (!atLeast(u, 'site_manager')) conds.push(mineRv);
      else if (units !== null) conds.push(sql`(t.org_unit_id = any(${units}::uuid[]) or ${mineRv})`);
      break;
    }
    case 'extend': // V32 4: 마감 연장 요청 — 내가 승인할 것(요청자)·내가 보낸 것(담당자)
      conds.push(sql`exists (select 1 from task_due_extensions x where x.task_id = t.id and x.status = 'pending'
        and (x.requested_by = ${u.id} or coalesce(t.requested_by, t.created_by) = ${u.id}))`);
      break;
    case 'risk': // S-6 마감 위험 후보: 예상 시간이 있고 2주 안에 마감인 미완료 업무 → 아래에서 가용 시간으로 거른다
      conds.push(sql`t.status <> 'done' and t.estimate_minutes > 0 and t.assignee_id is not null and t.due_date <= ${addDays(today, 14)}`);
      break;
  }
  return conds.reduce((a, c) => sql`${a} and ${c}`);
}

export async function listTasks(u: SessionUser, q: z.infer<typeof listQuery>) {
  const sql = db();
  const units = await accessibleUnitIds(u, sql);
  const where = taskWhere(sql, u, q, units, todaySeoul());
  // #508 '완료됨' 칸 [되돌리기]: 완료 직전 상태(활동 기록 마지막 '→ 완료'의 이전 상태) — 다른 화면·다른 날 완료해도 원래 상태로
  const prev = q.includeDone === 'week' ? sql`, case when t.status = 'done' then (select a.changes->'status'->>'from' from activities a where a.entity_type = 'task' and a.entity_id = t.id
    and a.changes->'status'->>'to' = 'done' order by a.created_at desc limit 1) end as prev_status` : sql``;
  // 348차: 검색 중에는 어디에 맞았는지(댓글·체크리스트·첨부·하위 업무 첫 일치 글) 같이 읽어 결과 줄에 '설명: …아름베스트빌6차아파트…' 로 보여 준다
  const like = q.q ? searchLike(q.q) : null;
  const hit = like ? sql`, (select sc.body from comments sc where sc.task_id = t.id and sc.deleted_at is null and sc.body ilike ${like} order by sc.created_at desc limit 1) as m_comment,
    (select sci.text from task_checklist_items sci where sci.task_id = t.id and sci.text ilike ${like} order by sci.sort limit 1) as m_check,
    (select coalesce(sa.file_name, sa.doc_title) from attachments sa where sa.task_id = t.id and sa.deleted_at is null and (sa.file_name ilike ${like} or sa.doc_title ilike ${like}) order by sa.created_at limit 1) as m_attach,
    (select ss.title from tasks ss where ss.parent_id = t.id and ss.deleted_at is null and (ss.title ilike ${like} or ss.description ilike ${like}) order by ss.sort_order limit 1) as m_sub` : sql``;
  const rows = await sql<any[]>`select ${TASK_COLS(sql, u.id)} ${prev} ${hit} ${TASK_FROM(sql)} where ${where}
    order by ${q.view === 'done' ? sql`t.completed_at desc nulls last,` : q.includeDone === 'week' || like ? sql`(t.status = 'done'),` : sql``} t.due_date asc nulls last, t.priority = 'urgent' desc, t.priority = 'high' desc, t.sort_order, t.created_at
    limit ${q.limit}`;
  if (like) for (const r of rows) { r.match = searchMatch(q.q!, r); delete r.m_comment; delete r.m_check; delete r.m_attach; delete r.m_sub; }
  if (q.view !== 'risk') return rows;
  const { deadlineRisk } = await import('./availability');
  const risks = await Promise.all(rows.map((r) => deadlineRisk(r))); // 행마다 순서대로 기다리지 않게
  return rows.flatMap((r, i) => (risks[i]?.risk ? [{ ...r, risk: risks[i] }] : []));
}

export async function getTaskDetail(u: SessionUser, id: string) {
  const sql = db();
  const { perms } = await loadTaskForUser(u, id, sql);
  // 속도: 서로 기다릴 필요 없는 쿼리는 한 번에 (DB 왕복 횟수 줄이기)
  const [[t], units] = await Promise.all([sql`select ${TASK_COLS(sql)}, cu.name as created_by_name, apu.name as approved_by_name,
      parent.title as parent_title
    ${TASK_FROM(sql)}
    left join users cu on cu.id = t.created_by
    left join users apu on apu.id = t.approved_by
    left join tasks parent on parent.id = t.parent_id
    where t.id = ${id}`, accessibleUnitIds(u, sql)]);
  // #182(12/04 보안): 상위 업무 이름은 그 업무를 볼 수 있을 때만(하위 업무만 맡은 사람에게 상위 업무 이름이 새지 않게)
  if (t.parent_id && !(await visibleTaskIds(u, [t.parent_id], sql)).has(t.parent_id)) { t.parent_title = null; t.parent_hidden = true; }
  const { openRound, stepApprovers } = await import('./approvals');
  const { deadlineRisk } = await import('./availability');
  // 대표 #794: '각자 1건씩' 묶음이면 같이 받은 업무의 댓글(한 흐름)·첨부·체크리스트도 함께 보인다
  const mateIds = t.batch_id ? await (await import('./taskBatch')).visibleMateIds(sql, u, id) : []; // 같이 받은 사람이 아니면 직접 볼 수 있는 짝 업무만
  const thread = [id, ...mateIds];
  const [collaborators, checklist, subtasks, deps, comments, attachments, history, blocks, approvals, fields, risk, batchMates, collabTeams, [hasTeams], batchAttachments, batchChecklist] = await Promise.all([
    sql`select u.id, u.name from task_collaborators c join users u on u.id = c.user_id where c.task_id = ${id} order by u.name`,
    sql`select ci.id, ci.text, ci.done, ci.sort, ci.done_at, ci.skipped_at, ci.assignee_id, au.name as assignee_name from task_checklist_items ci left join users au on au.id = ci.assignee_id where ci.task_id = ${id} order by ci.sort, ci.id`,
    sql`select ${TASK_COLS(sql)} ${TASK_FROM(sql)} where t.parent_id = ${id} and t.deleted_at is null
        and ${taskVisibleSql(sql, u, units)} order by t.sort_order, t.created_at`,
    // #182: 선행 업무 — 볼 수 없는 업무는 이름·마감을 숨기고 '끝났는지'만(완료가 왜 막히는지는 알아야 함)
    sql`select t.id, t.title, t.status, t.due_date, ${taskSeenSql(sql, u, units)} as seen from task_dependencies d join tasks t on t.id = d.depends_on_id
        where d.task_id = ${id} and t.deleted_at is null`,
    // V13 8번: 답글(parent_id)·반응. 지운 댓글은 답글이 있을 때만 "삭제된 댓글"로 남긴다
    sql`select c.id, case when c.deleted_at is null then c.body else '' end as body, c.mentions, c.created_at, c.edited_at, c.author_id, u.name as author_name,
          c.parent_id, (c.deleted_at is not null) as deleted, c.task_id,
          coalesce((select json_agg(json_build_object('emoji', g.emoji, 'n', g.n, 'mine', g.mine, 'names', g.names) order by g.first)
            from (select r.emoji, count(*)::int n, bool_or(r.user_id = ${u.id}) mine, array_agg(ru.name order by r.created_at) names, min(r.created_at) first
              from comment_reactions r join users ru on ru.id = r.user_id where r.comment_id = c.id group by r.emoji) g), '[]') as reactions
        from comments c join users u on u.id = c.author_id where c.task_id = any(${thread}::uuid[])
          and (c.deleted_at is null or exists (select 1 from comments r where r.parent_id = c.id and r.deleted_at is null)) order by c.created_at`,
    sql`select a.*, u.name as created_by_name from attachments a join users u on u.id = a.created_by
        where a.task_id = ${id} and a.deleted_at is null and a.upload_status = 'ready' order by a.created_at`,
    sql`select a.id, a.action, a.changes, a.created_at, a.actor_id, u.name as actor_name from activities a left join users u on u.id = a.actor_id
        where a.entity_type = 'task' and a.entity_id = ${id} order by a.created_at desc limit 600`, // 대표 10/27: 첨부 150장도 한 줄로 묶은 뒤 100줄
    sql`select id, start_at, end_at from events where task_id = ${id} and deleted_at is null order by start_at`, // 대표 12/30(일정 권한 구멍 ③): 제목은 뺌 — 화면이 쓰지 않는 값인데 캘린더 권한·비공개 확인 없이 나갔다
    openRound(sql, id),
    t.project_id ? sql`select id, name, type, options, aggregate from project_fields where project_id = ${t.project_id} order by sort, created_at` : Promise.resolve([]),
    deadlineRisk(t as never).catch(() => null),
    // V6 13번: 같이 받은 사람(담당자별 1건씩 만든 묶음)
    t.batch_id ? sql`select b.id, b.status, b.assignee_id, a.name as assignee_name from tasks b left join users a on a.id = b.assignee_id
      where b.batch_id = ${t.batch_id} and b.deleted_at is null order by a.name` : Promise.resolve([]),
    // P2 조직 개편: 함께하는 부서(조직이 있는 회사만 칸을 보임)
    sql`select tm.id, tm.name, tm.color, tm.kind from task_teams ct join teams tm on tm.id = ct.team_id where ct.task_id = ${id} order by tm.name`,
    sql<{ x: boolean; own: boolean }[]>`select exists (select 1 from teams where tenant = ${tenantOf(u)} and not archived) as x,
      coalesce((select staff_own_only from tenants where id = ${tenantOf(u)}), false) as own`, // #184: '직원은 자기 부서·팀만' 회사는 업무별 '공개 범위' 칸을 내지 않는다
    // #794 같이 받은 업무의 첨부(보기·내려받기)와 체크리스트(담당자별, 보기만)
    mateIds.length ? sql`select a.*, u.name as created_by_name, fa.name as from_name from attachments a join users u on u.id = a.created_by
        join tasks ft on ft.id = a.task_id left join users fa on fa.id = ft.assignee_id
        where a.task_id = any(${mateIds}::uuid[]) and a.deleted_at is null and a.upload_status = 'ready' order by a.created_at` : Promise.resolve([]),
    mateIds.length ? sql`select ci.id, ci.task_id, ci.text, ci.done, ci.done_at, ft.status as task_status, fa.name as from_name from task_checklist_items ci
        join tasks ft on ft.id = ci.task_id left join users fa on fa.id = ft.assignee_id
        where ci.task_id = any(${mateIds}::uuid[]) order by fa.name, ci.task_id, ci.sort, ci.id` : Promise.resolve([]),
  ]);
  const pending = t.status === 'review' ? approvals.find((a) => a.status === 'pending' && a.round === approvals[0]?.round) : null;
  const canDecide = pending ? (await stepApprovers(sql, t.org_unit_id, pending)).includes(u.id) : false;
  const { menuLevel } = await import('./menuPerms');
  const reassign = await canReassign(u, t, sql);
  const handoff = !reassign && t.assignee_id === u.id && (await menuLevel(u, 'reassign_handoff', sql)) === 'use';
  const [pendingHandoff] = await sql`select h.id, h.from_user, h.to_user, h.note, h.created_at, fu.name as from_name, tu.name as to_name
    from task_handoffs h join users fu on fu.id = h.from_user join users tu on tu.id = h.to_user where h.task_id = ${id} and h.status = 'pending' order by h.created_at desc limit 1`;
  const canDecideHandoff = !!pendingHandoff && ((t.requested_by ?? t.created_by) === u.id || reassign);
  // 378차(대표 11/06 '사유를 남겨놓으면 지시자와 담당자가 해당 업무에서 사유를 확인'): 마감 연장·변경 기록(누가·언제·앞→뒤 날짜·시각·사유) 최근 20건
  (t as any).ext_history = await sql`select x.id, x.status, to_char(x.from_date, 'YYYY-MM-DD') as "from", to_char(x.from_time, 'HH24:MI') as "fromTime",
      to_char(x.to_date, 'YYYY-MM-DD') as "to", to_char(x.to_time, 'HH24:MI') as "toTime", x.reason, x.requested_by as "by", xu.name as "byName",
      coalesce(x.decided_at, x.created_at) as "at", du.name as "decidedByName"
    from task_due_extensions x join users xu on xu.id = x.requested_by left join users du on du.id = x.decided_by
    where x.task_id = ${id} and x.status in ('applied', 'approved', 'rejected') order by x.created_at desc limit 20`;
  // R-15 4번: 담당자의 최근 처리 속도 → 예상 처리 기간
  const speed = t.assignee_id && t.status !== 'done' ? (await (await import('./insights')).speedStats(u, [t.assignee_id]).catch(() => []))[0] ?? null : null;
  // V14 28번: 검토 업무면 원 업무(제목·상태·담당), 원 업무면 자기 검토 업무
  // #182: 원 업무 정보는 [검토] 업무 담당자(검토할 사람)이거나 원 업무를 볼 수 있는 사람에게만
  const seeTarget = !!t.review_of && (t.assignee_id === u.id || (await visibleTaskIds(u, [t.review_of], sql)).has(t.review_of));
  const [reviewTarget] = seeTarget ? await sql`select r.id, r.title, r.status, r.requested_by, r.created_by, au.name as assignee_name, r.assignee_id,
      to_char(r.due_date, 'YYYY-MM-DD') as due_date, to_char(r.due_time, 'HH24:MI') as due_time, r.review_requested_at, r.version
    from tasks r left join users au on au.id = r.assignee_id where r.id = ${t.review_of} and r.deleted_at is null` : [];
  // 12/22 대표 "검토요청이 들어왔을 때 본인 업무에 내용이나 첨부자료 등이 그대로 공유되어 확인": [검토] 업무에 원 업무의 설명·첨부·검토 요청 메모를 그대로(원 업무를 볼 수 있는 사람만 — 복사하지 않음)
  if (reviewTarget) {
    const full = (await visibleTaskIds(u, [reviewTarget.id], sql)).has(reviewTarget.id);
    const [d] = full ? await sql<{ description: string }[]>`select description from tasks where id = ${reviewTarget.id}` : [];
    Object.assign(reviewTarget, {
      full, // 12/22 대표 '기존 업무와 같은 화면': 원 업무를 볼 수 있으면 화면은 [검토] 업무 대신 원 업무 상세 그대로(설명·댓글·첨부·결정)
      description: d?.description ?? null,
      attachments: full ? await sql`select a.*, u.name as created_by_name from attachments a join users u on u.id = a.created_by
        where a.task_id = ${reviewTarget.id} and a.deleted_at is null and a.upload_status = 'ready' order by a.created_at` : [],
      request: await lastReviewRequest(sql, reviewTarget.id),
    });
  }
  // 원 업무가 검토 중이면 이번 검토 요청(누가·언제·메모) — 검토하는 사람이 원 업무에서 봐도 같은 내용
  const reviewRequest = t.status === 'review' && !t.review_of ? await lastReviewRequest(sql, id) : null;
  // 대표 피드백(10/15): 검토 중이면 누가 승인·반려하는지(이름) — 서버 권한 규칙과 같은 순서([검토] 업무 담당 → 요청자)
  let reviewer: { id: string; name: string } | null = null;
  if (t.status === 'review' && !t.approval_line_id) {
    const [rv] = await sql<{ id: string; name: string }[]>`select u2.id, u2.name from tasks r join users u2 on u2.id = r.assignee_id where r.review_of = ${id} and r.deleted_at is null and r.status <> 'done' limit 1`;
    reviewer = rv ?? (t.requested_by && t.requested_by !== t.assignee_id ? { id: t.requested_by, name: t.requested_by_name ?? '' } : null);
  }
  // 검토 필수 업무를 담당자가 직접 끝낼 수 있게 된 때(화면 안내·[직접 완료] 단추 — 서버 updateTask 와 같은 기준)
  const selfFinish = t.status === 'review' && selfFinishOpen(t.due_date, t.review_requested_at);
  return { reviewTarget: reviewTarget ?? null, reviewer, reviewRequest, selfFinish, speed, task: t, perms: { ...perms, decide: canDecide, reassign: reassign || !t.assignee_id, handoff, coAssign: reassign || atLeast(u, 'admin') || !t.assignee_id }, handoff: pendingHandoff ? { ...pendingHandoff, canDecide: canDecideHandoff } : null, collaborators, collabTeams, orgHasTeams: !!hasTeams?.x, orgOwnOnly: !!hasTeams?.own, checklist, subtasks, dependencies: (deps as any[]).map(({ seen, ...d }) => (seen ? d : { id: d.id, title: null, status: d.status === 'done' ? 'done' : 'todo', due_date: null, hidden: true })), comments, attachments, history: groupFileHistory(history as unknown as { action: string; actor_id: string | null; created_at: Date; changes: any }[]).slice(0, 100), timeBlocks: blocks, approvals, fields, risk, batchMates, batchAttachments, batchChecklist };
}

async function validateRefs(sql: Sql, u: SessionUser, i: TaskInput, orgUnitId: string, keepDeps: string[] = []) {
  await assertUnitAccess(u, orgUnitId, sql);
  if (i.projectId) {
    const p = await sql`select org_unit_id from projects where id = ${i.projectId}`;
    if (!p[0]) throw badRequest('프로젝트가 없습니다');
    const [pt] = await sql`select 1 from org_units where id = ${p[0].org_unit_id} and tenant = ${tenantOf(u)}`; // 다른 회사·체험 조직 프로젝트 금지
    if (!pt) throw badRequest('프로젝트가 없습니다');
  }
  const ids = [i.assigneeId, i.requestedById, ...(i.collaboratorIds ?? []), ...(i.coAssigneeIds ?? [])].filter(Boolean) as string[];
  if (ids.length) {
    const ok = await sql`select id from users where id = any(${ids}::uuid[]) and status = 'active' and tenant = ${tenantOf(u)}`;
    if (ok.length !== new Set(ids).size) throw badRequest('비활성 사용자이거나 없는 사용자입니다');
  }
  if (i.dependsOn?.length) { // 같은 회사 업무만 선행으로
    const ok = await sql`select t.id from tasks t join org_units o on o.id = t.org_unit_id where t.id = any(${i.dependsOn}::uuid[]) and o.tenant = ${tenantOf(u)}`;
    if (ok.length !== new Set(i.dependsOn).size) throw badRequest('선행 업무를 찾을 수 없습니다');
    // #182(12/04 보안): 볼 수 없는 업무는 선행으로 못 건다(id 만 알면 이름·상태가 보이던 길) — 이미 걸려 있던 것은 그대로 둘 수 있음. 없는 업무와 같은 답
    const seen = await visibleTaskIds(u, i.dependsOn, sql);
    if (i.dependsOn.some((d) => !seen.has(d) && !keepDeps.includes(d))) throw badRequest('선행 업무를 찾을 수 없습니다');
  }
  if (i.startDate && i.dueDate && i.startDate > i.dueDate) throw badRequest('시작일이 마감일보다 늦습니다');
}

/** 12/22 대표: 회사 설정 '다른 사람이 맡긴 업무는 검토 뒤 완료'(tenants.task_review_required, 기본 켬) */
export async function taskReviewDefault(sql: Sql, tenant: string): Promise<boolean> {
  const [r] = await sql<{ v: boolean | null }[]>`select task_review_required as v from tenants where id = ${tenant}`;
  return r?.v ?? true;
}

export async function getTaskReview(u: SessionUser) {
  const { menuLevel } = await import('./menuPerms');
  const lv = await Promise.all([menuLevel(u, 'company'), menuLevel(u, 'ops')]);
  return { on: await taskReviewDefault(db(), tenantOf(u)), canEdit: !u.isDemo && lv.includes('edit') };
}
/** 바꾸기 = 회사 정보·운영 편집 권한(업무 첨부 자료실 설정과 같은 권한) · 감사 기록. 이미 있는 업무는 그대로(업무별 '검토 필수'는 만들 때 정해짐) */
export async function setTaskReview(u: SessionUser, i: { on: boolean }, ip: string | null) {
  const { requireAnyMenu } = await import('./menuPerms');
  await requireAnyMenu(u, ['company', 'ops'], 'edit');
  if (u.isDemo) throw forbidden('체험 계정은 회사 설정을 바꿀 수 없습니다');
  const sql = db();
  const from = await taskReviewDefault(sql, tenantOf(u));
  if (from !== i.on) {
    await sql`update tenants set task_review_required = ${i.on} where id = ${tenantOf(u)}`;
    const { audit } = await import('./log');
    await audit(sql, u.id, 'org.task_review', 'tenant', tenantOf(u), { from, to: i.on }, ip);
  }
  return getTaskReview(u);
}

/** opts.quiet: 배정 알림을 건너뜀(V30 가져오기 — 담당자별 요약 1건을 따로 보냄), opts.skipQuota: 호출한 쪽에서 한꺼번에 확인함 */
export async function createTask(u: SessionUser, i: TaskInput, opts: { quiet?: boolean; skipQuota?: boolean; reviewDefault?: boolean } = {}) {
  const sql = db();
  if (!opts.skipQuota) await (await import('./plans')).assertTaskQuota(u, 1, sql); // V29 3장 업무 총량(요금제에 있을 때만)
  let orgUnitId = i.orgUnitId;
  let brandId = i.brandId;
  if (i.parentId) {
    const { task: parent } = await loadTaskForUser(u, i.parentId, sql);
    orgUnitId ??= parent.org_unit_id;
    i.projectId ??= parent.project_id;
  }
  if (i.projectId && !orgUnitId) {
    const p = await sql<{ org_unit_id: string; brand_id: string | null }[]>`select org_unit_id, brand_id from projects where id = ${i.projectId}`;
    if (!p[0]) throw badRequest('프로젝트가 없습니다');
    orgUnitId = p[0].org_unit_id;
    brandId ??= p[0].brand_id as never;
  }
  if (!orgUnitId) {
    const m = await sql<{ org_unit_id: string }[]>`select org_unit_id from memberships where user_id = ${u.id} limit 1`;
    orgUnitId = m[0]?.org_unit_id ?? '00000000-0000-0000-0000-000000000001';
  }
  if (brandId === undefined) {
    const o = await sql<{ brand_id: string | null }[]>`select brand_id from org_units where id = ${orgUnitId}`;
    brandId = (o[0]?.brand_id as never) ?? null;
  }
  // #475 공동 담당만 고르고 주 담당이 비었으면 첫 사람이 주 담당
  let co = [...new Set(i.coAssigneeIds ?? [])];
  if (!i.assigneeId && co.length) { i = { ...i, assigneeId: co[0] }; co = co.slice(1); }
  co = co.filter((x) => x !== i.assigneeId);
  await validateRefs(sql, u, i, orgUnitId);
  const rule = normalizeRule(i.recurrenceRule);
  if (rule && !i.dueDate) throw badRequest('반복 업무는 마감일이 필요합니다');
  const sectionId = i.sectionId ? await checkSection(sql, i.sectionId, i.projectId ?? null) : null;
  if (i.taskType === 'milestone') i.startDate = null; // 마일스톤은 기간 없이 하루
  if (i.approvalLineId) await checkLine(sql, i.approvalLineId);
  const status = i.status ?? 'todo';
  if (status === 'done') throw badRequest('새 업무를 완료 상태로 만들 수 없습니다');
  // 부서(팀) 업무 환경(대표 10/16): 부서를 고르지 않으면 하위 업무는 상위 업무의 부서, 아니면 담당자와 같은 내 부서 → 내 첫 부서.
  // #218(대표 12/05 '본부장 업무가 운영부로 들어감'): 같은 조건이면 묶음 단계(부서·본부)는 뒤로, 그다음 주 소속 → 장인 곳 → 이름
  // 부서 업무는 그 부서원·상위 부서·부서장·대표/본사 관리자만 보고, 담당·요청·협업자는 늘 본다(다른 부서원에게는 안 보임). teamId: null = 부서 없이
  // #219(대표 12/05): ① 화면에서 고른 팀(teamHint)에 넣을 수 있으면 그 팀 ② 남에게 주는 업무는 담당자의 주 소속(넣을 수 있는 곳) 먼저 — 대표(본사) → 운영팀 직원 = 운영팀
  //   ③ 그 밖(내 업무·넣을 곳 없음)은 예전 규칙(만드는 사람 소속)
  if (i.teamId === undefined && !i.parentId) {
    if (i.teamHint && await canAssignTeam(u, i.teamHint, sql)) i.teamId = i.teamHint;
    else if (i.assigneeId && i.assigneeId !== u.id) {
      const theirs = await sql<{ team_id: string }[]>`select m.team_id from team_members m join teams tm on tm.id = m.team_id
        where m.user_id = ${i.assigneeId} and not tm.archived and tm.tenant = ${tenantOf(u)}
        order by m.is_primary desc, (tm.kind in ('dept', 'division')) asc, m.is_lead desc, tm.name limit 5`;
      for (const t of theirs) if (await canAssignTeam(u, t.team_id, sql)) { i.teamId = t.team_id; break; }
    }
  }
  if (i.teamId === undefined) {
    if (i.parentId) i.teamId = (await sql<{ team_id: string | null }[]>`select team_id from tasks where id = ${i.parentId}`)[0]?.team_id ?? undefined;
    else {
      const mine = await sql<{ team_id: string }[]>`select m.team_id from team_members m join teams tm on tm.id = m.team_id
        where m.user_id = ${u.id} and not tm.archived and tm.tenant = ${tenantOf(u)}
        order by (select count(*) from team_members a where a.team_id = m.team_id and a.user_id = ${i.assigneeId ?? u.id}) desc,
          (tm.kind in ('dept', 'division')) asc, m.is_primary desc, m.is_lead desc, tm.name limit 1`; // #218: 묶음 단계(부서·본부)보다 팀·본사 → 주 소속 → 장
      if (mine[0]) i.teamId = mine[0].team_id;
    }
    // #193 '부서는 묶음만': 자동으로 고른 곳(만드는 사람 소속·상위 업무의 부서)이 묶음 부서면 부서 없이 둠 — 직접 고른 묶음 부서만 막음
    if (i.teamId && await (await import('./deptGroup')).isGroupUnit(sql, tenantOf(u), i.teamId)) i.teamId = undefined;
  }
  if (i.teamId) await assertTeamAssign(u, i.teamId, sql);

  // 12/22 대표 "검토요청을 하고 검토를 해야만 업무가 완료되도록": 사람이 업무 추가 화면(POST /api/tasks)에서 다른 사람에게 맡기는 상위 업무는
  // 회사 설정(기본 켬)에 따라 '검토 필수' — 칩으로 정한 값(reviewRequired)이 있으면 그대로, 결재선 업무는 결재로.
  // 서버가 자동으로 만드는 업무(점검 후속·영업·후속조사·리드 등)는 opts.reviewDefault 가 없어 예전 그대로(완료 때 묻는 창·후속 처리가 검토에 막히지 않게 — 검수 P1)
  let reviewRequired = i.reviewRequired;
  if (reviewRequired === undefined && opts.reviewDefault && !i.parentId && !i.approvalLineId && i.assigneeId && i.assigneeId !== (i.requestedById ?? u.id)) reviewRequired = await taskReviewDefault(sql, tenantOf(u));

  return sql.begin(async (tx) => {
    const [t] = await tx<{ id: string }[]>`
      insert into tasks (project_id, parent_id, org_unit_id, brand_id, title, description, status, priority, assignee_id,
        start_date, due_date, due_time, tags, approval_required, recurrence_rule, created_by, sort_order, section_id, assignee_ack_at,
        task_type, photo_required, approval_line_id, estimate_minutes, requested_by, batch_id, reminder_minutes, team_id, space, alarm, complete_rule, review_required)
      values (${i.projectId ?? null}, ${i.parentId ?? null}, ${orgUnitId}, ${brandId ?? null}, ${i.title}, ${i.description ?? ''},
        ${status}, ${i.priority ?? 'normal'}, ${i.assigneeId ?? null}, ${i.startDate ?? null}, ${i.dueDate ?? null},
        ${i.dueTime ?? null}, ${i.tags ?? []}, ${i.approvalRequired ?? false /* 대표 11/18: 기본은 검토 없음 — 예전 기본값 true 가 후속 업무 등 '따로 안 적은' 길에서 검토 필수를 켰음 */}, ${rule}, ${u.id}, extract(epoch from now()),
        ${sectionId}, ${i.assigneeId && i.assigneeId === u.id ? new Date() : null},
        ${i.taskType ?? 'normal'}, ${i.photoRequired ?? (i.taskType === 'inspection' ? 1 : 0)}, ${i.approvalLineId ?? null}, ${i.estimateMinutes ?? null}, ${i.requestedById ?? u.id}, ${(i as { batchId?: string }).batchId ?? null}, ${i.reminderMinutes ?? null}, ${i.teamId ?? null}, ${i.space ?? null}, ${i.alarm ?? null}, ${i.completeRule ?? 'primary'}, ${reviewRequired ?? false})
      returning id`;
    if (co.length) await replaceCoAssignees(tx, u, { id: t.id, title: i.title, assignee_id: i.assigneeId ?? null }, co, 1, { quiet: opts.quiet, log: false }); // 만들 때는 'created' 기록에 함께
    if (i.teamId && i.teamMode === 'lead' && !i.assigneeId) { // 팀에 배정 → 팀장이 담당자를 정한다
      const leads = await tx<{ user_id: string }[]>`select user_id from team_members where team_id = ${i.teamId} and is_lead`;
      await notify(tx, { userIds: leads.map((l) => l.user_id), type: 'task_assigned', title: `팀 업무 배정: ${i.title}`, body: `${u.name}님이 팀에 배정했습니다. 담당자를 정해 주세요`,
        link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id, actorId: u.id, dedupeKey: `team_assign:${t.id}` });
    }
    for (const c of new Set(i.collaboratorIds ?? [])) {
      await tx`insert into task_collaborators (task_id, user_id) values (${t.id}, ${c}) on conflict do nothing`;
    }
    const collabT = i.collabTeamIds?.length ? await setCollabTeams(tx, u, { id: t.id, title: i.title, team_id: i.teamId ?? null }, i.collabTeamIds, 1) : null;
    let n = 0;
    for (const text of i.checklist ?? []) {
      await tx`insert into task_checklist_items (task_id, text, sort) values (${t.id}, ${text}, ${n++})`;
    }
    for (const d of i.dependsOn ?? []) {
      await tx`insert into task_dependencies (task_id, depends_on_id) values (${t.id}, ${d}) on conflict do nothing`;
    }
    await activity(tx, 'task', t.id, u.id, 'created', { title: i.title, assigneeId: i.assigneeId ?? null, dueDate: i.dueDate ?? null, ...(co.length ? { coAssigneeIds: co, completeRule: i.completeRule ?? 'primary' } : {}), ...(collabT ? { collabTeams: collabT.to } : {}) });
    if (i.assigneeId && !opts.quiet) {
      await notify(tx, {
        userIds: [i.assigneeId], type: 'task_assigned', title: `새 업무 배정: ${i.title}`,
        body: `${u.name}님이 업무를 배정했습니다${i.dueDate ? ` · 마감 ${i.dueDate}` : ''}`,
        link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id, actorId: u.id, dedupeKey: `assign:${t.id}:${i.assigneeId}`,
      });
    }
    if (i.collaboratorIds?.length) {
      await notify(tx, {
        userIds: i.collaboratorIds, type: 'task_assigned', title: `협업 요청: ${i.title}`, body: `${u.name}님이 협업자로 추가했습니다`,
        link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id, actorId: u.id, dedupeKey: `collab:${t.id}`,
      });
    }
    const { runAutomations } = await import('./automation');
    await runAutomations(tx, { trigger: 'task_created', taskId: t.id, actorId: u.id });
    return { id: t.id };
  });
}

async function approverIds(sql: Sql, orgUnitId: string, projectId: string | null): Promise<string[]> {
  // 업무 소속 단위(및 상위 단위)의 현장 관리자 이상 + 프로젝트 담당자. 없으면 본사 관리자·대표.
  const rows = await sql<{ id: string }[]>`
    with recursive up as (
      select id, parent_id from org_units where id = ${orgUnitId}
      union select o.id, o.parent_id from org_units o join up on o.id = up.parent_id
    )
    select distinct u.id from users u join memberships m on m.user_id = u.id
    where m.org_unit_id in (select id from up) and u.status = 'active' and u.role in ('dept_lead','site_manager')
    union
    select owner_id from projects where id = ${projectId} and owner_id is not null`;
  if (rows.length) return rows.map((r) => r.id);
  const admins = await sql<{ id: string }[]>`select id from users where role in ('owner','admin') and status = 'active' and tenant = (select tenant from org_units where id = ${orgUnitId})`;
  return admins.map((r) => r.id);
}

/** V6 13번: 같은 업무를 담당자마다 1건씩 (같은 batch_id). 각 담당자에게 배정 알림은 createTask 가 보냄 */
export async function createTasksForAssignees(u: SessionUser, i: TaskInput, opts: { reviewDefault?: boolean } = {}) {
  if (i.teamId && i.teamMode === 'each') { // V14 8번: 팀원 모두에게 각각
    await assertTeamAssign(u, i.teamId);
    i = { ...i, assigneeIds: (await db()<{ user_id: string }[]>`select m.user_id from team_members m join users us on us.id = m.user_id where m.team_id = ${i.teamId} and us.status = 'active' order by m.is_lead desc, us.name`).map((r) => r.user_id) };
    if (!i.assigneeIds!.length) throw badRequest('팀원이 없습니다');
  }
  const ids = [...new Set(i.assigneeIds ?? [])];
  // 대표 10/22: 여러 사람에게 각각이면 팀은 '소속 태그'로만(팀장 배정 모드여도 고른 사람이 담당)
  if (ids.length >= 2 && i.teamId && i.teamMode === 'lead') i = { ...i, teamMode: 'tag' };
  if (ids.length < 2) {
    const one = await createTask(u, { ...i, assigneeId: ids[0] ?? i.assigneeId }, { reviewDefault: opts.reviewDefault });
    const who = ids[0] ?? i.assigneeId;
    return { ...one, away: who && who !== u.id ? await awayOf(u, [who]) : [] };
  }
  await (await import('./plans')).assertTaskQuota(u, ids.length); // 여러 명에게 각각: 다 만들 수 있을 때만
  const batchId = crypto.randomUUID();
  const out: string[] = [];
  // V36 2: 연차·출장 중인 사람도 빼지 않는다(업무를 잃어버리지 않게) — 누가 부재 중인지 돌려줘 화면에 "복귀 후 확인" 표시
  for (const a of ids) out.push((await createTask(u, { ...i, assigneeId: a, batchId, coAssigneeIds: undefined, completeRule: undefined } as TaskInput, { reviewDefault: opts.reviewDefault })).id); // 각자 1건씩이면 공동 담당 없음
  return { id: out[0], ids: out, batchId, away: await awayOf(u, ids.filter((x) => x !== u.id)) };
}

/** V36 2: 지금 휴가·출장 중인 담당자(이름·상태) — 배정을 막지 않고 안내만 */
async function awayOf(u: SessionUser, ids: string[]) {
  if (!ids.length) return [];
  const { presenceMap } = await import('./presence');
  const pm = await presenceMap(u);
  const hit = ids.filter((x) => pm[x] && pm[x].s !== 'out');
  if (!hit.length) return [];
  const names = new Map((await db()<{ id: string; name: string }[]>`select id, name from users where id = any(${hit}::uuid[])`).map((r) => [r.id, r.name]));
  return hit.map((x) => ({ id: x, name: names.get(x) ?? '', label: pm[x].label }));
}

/** 묶음 전체에 적용 (요청자·만든 사람·관리자만): 제목·마감·우선순위·설명 */
export async function updateBatch(u: SessionUser, batchId: string, i: Pick<Partial<TaskInput>, 'title' | 'dueDate' | 'dueTime' | 'priority' | 'description'>) {
  const sql = db();
  const rows = await sql<{ id: string; requested_by: string | null; created_by: string }[]>`select id, requested_by, created_by from tasks where batch_id = ${batchId} and deleted_at is null`;
  if (!rows.length) throw notFound('묶음이 없습니다');
  await loadTaskForUser(u, rows[0].id, sql);
  if (!(rows[0].requested_by === u.id || rows[0].created_by === u.id || atLeast(u, 'admin'))) throw forbidden('묶음 전체 수정은 요청자만 할 수 있습니다');
  for (const r of rows) await updateTask(u, r.id, i);
  return { updated: rows.length };
}
export async function deleteBatch(u: SessionUser, batchId: string) {
  const sql = db();
  const rows = await sql<{ id: string; requested_by: string | null; created_by: string }[]>`select id, requested_by, created_by from tasks where batch_id = ${batchId} and deleted_at is null`;
  if (!rows.length) throw notFound('묶음이 없습니다');
  await loadTaskForUser(u, rows[0].id, sql);
  if (!(rows[0].requested_by === u.id || rows[0].created_by === u.id || atLeast(u, 'admin'))) throw forbidden('묶음 전체 삭제는 요청자만 할 수 있습니다');
  await sql.begin(async (tx) => {
    await tx`update tasks set deleted_at = now(), updated_at = now(), version = version + 1 where batch_id = ${batchId} and deleted_at is null`;
    await hideTaskBlocks(tx, rows.map((r) => r.id));
    for (const r of rows) await activity(tx, 'task', r.id, u.id, 'deleted', { batch: batchId });
  });
  return { deleted: rows.length };
}

export async function updateTask(u: SessionUser, id: string, i: Partial<TaskInput>, opt: { dueNow?: boolean; extend?: boolean } = {}): Promise<{ id: string; version: number; changed: boolean; spawned?: string | null; approvedOriginal?: string; part?: 'done' | 'open'; left?: string[]; partsDone?: number; partsTotal?: number; status?: string }> {
  const sql = db();
  // 점검 2026-10-16 ②: [검토] 업무(review_of)는 상태를 직접 바꾸지 않는다 — "완료" = 원 업무 승인(검토 담당자 권한 그대로), 그 밖은 원 업무에서 승인·반려
  if (i.status) {
    const [rv] = await sql<{ review_of: string | null; status: string }[]>`select review_of, status from tasks where id = ${id} and deleted_at is null`;
    if (rv?.review_of && i.status !== rv.status) {
      await loadTaskForUser(u, id, sql);
      const [orig] = await sql<{ status: string }[]>`select status from tasks where id = ${rv.review_of} and deleted_at is null`;
      if (i.status === 'done' && orig?.status === 'review') {
        await updateTask(u, rv.review_of, { status: 'done' });
        const [after] = await sql<{ version: number }[]>`select version from tasks where id = ${id}`;
        return { id, version: after?.version ?? 0, changed: true, approvedOriginal: rv.review_of };
      }
      throw badRequest('검토 업무의 상태는 원 업무에서 [승인]·[반려]로 처리해요 — 이 업무를 열면 원 업무 승인·반려 버튼이 있습니다');
    }
  }
  return sql.begin(async (tx) => {
    const { perms } = await loadTaskForUser(u, id, tx);
    const [cur] = await tx`select * , to_char(due_time,'HH24:MI') as due_time_s from tasks where id = ${id} for update`;
    // #475 + 대표 10/24 후속: 담당자가 여럿이면(첫 담당자 + 다른 담당자) 모두 같은 무게 — 누구나 [완료] = '내 몫 완료'(업무 버전과 상관없이 바로),
    // 마지막 사람이 끝내면 아래 원래 길로 업무 완료(검토 필수·결재선이면 검토 요청). 내 몫 완료 취소 = 내 몫만 처음부터(완료된 업무면 다시 열기)
    const multi = !!cur.assignee_id && (await coIds(tx, id)).length > 0;
    const isCo = cur.assignee_id !== u.id && (await isCoAssignee(tx, id, u.id));
    const mine = cur.assignee_id === u.id || isCo;
    // 대표 12/04 확정 B: '검토 필수' 업무는 담당자의 [완료]가 검토 요청으로 — 검토할 사람(요청자, 없으면 만든 사람)이 담당자가 아니고 지금 누르는 사람도 아닐 때만(결재선 업무는 결재로)
    const reviewerOf = (cur.requested_by ?? cur.created_by) as string | null;
    const mustReview = !!cur.review_required && !cur.approval_line_id && !!reviewerOf && reviewerOf !== cur.assignee_id && reviewerOf !== u.id;
    const leadFu = i.leadFollowUp; // 197차(#460): 아래에서 i 를 다시 짜도(내 몫 완료 → 업무 완료) 고른 다음 행동은 그대로
    const partOnly = Object.entries(i).every(([k, v]) => v === undefined || ['status', 'version', 'reviewNote', 'myPart', 'leadFollowUp', 'finish'].includes(k)); // #989 finish 는 자격 없으면 무시
    let partStatus = false; // 담당자가 내 몫으로 바꾸는 업무 상태(마지막 사람의 완료·내 몫 취소로 다시 열기) — 버전·첫 담당자 확인 없이
    // 365차 #989: [완료] 하나 — 자격(perms.finish) 없는 사람이 finish 를 보내면 내 몫 완료로(업무 전체 완료 아님)
    if (!(i.finish && perms.finish) && (i.myPart !== undefined || (multi && mine && partOnly && i.status))) {
      if (!mine) throw forbidden('담당자만 내 몫 완료를 표시할 수 있어요');
      // 내 몫: myPart 그대로 · 완료/검토 요청 = 내 몫 완료 · 완료된 업무를 다른 상태로 = 내 몫 취소(다시 열기). 진행 중·보류 같은 단계 바꾸기는 내 몫과 상관없이 아래 원래 길로
      const want = i.myPart !== undefined ? i.myPart === 'done' : i.status === 'done' || i.status === 'review' ? true : cur.status === 'done' ? false : null;
      // 검토 중인 업무의 승인·반려·검토 요청 취소는 아래 원래 길로(담당자가 검토 담당자이기도 한 경우 포함)
      if (want !== null && !(cur.status === 'review' && i.myPart === undefined)) {
        // 대표 11/18 '검토는 담당자가 필요시에 요청자에게 요청하는 것이지 완료의 조건으로 두지는 않는다': [완료] = 완료.
        // 검토로 가는 것은 담당자가 [검토 요청]을 골랐을 때와 결재선(전자결재) 업무뿐 — '검토 필수' 표시(approval_required)는 더 이상 완료를 막지 않음
        const finish = (i.status === 'review' || cur.approval_line_id || mustReview ? 'review' : 'done') as TaskStatus;
        if (!multi) { // 혼자 맡은 업무: 내 몫 = 업무 상태
          if (want ? cur.status === 'done' || cur.status === 'review' : cur.status !== 'done') return { id, version: cur.version, changed: false };
          i = { status: want ? finish : 'in_progress' };
        } else if (want) {
          if (cur.status === 'done' || cur.status === 'review') return { id, version: cur.version, changed: false };
          const r = await setPart(tx, u, cur as never, true);
          if (r.left.length) return { id, version: cur.version, changed: true, part: r.part, left: r.left, partsDone: r.partsDone, partsTotal: r.partsTotal, status: cur.status };
          i = { status: finish, ...(i.reviewNote ? { reviewNote: i.reviewNote } : {}) }; // 마지막 사람 → 업무 완료(또는 검토 요청)
        } else if (cur.status === 'done' || cur.status === 'review') i = { status: 'in_progress' }; // 완료·검토 중 업무에서 내 몫 취소 = 다시 열기·검토 요청 취소(내 몫만 처음부터)
        else {
          const r = await setPart(tx, u, cur as never, false);
          return { id, version: cur.version, changed: true, part: r.part, left: r.left, partsDone: r.partsDone, partsTotal: r.partsTotal, status: cur.status };
        }
        partStatus = true;
      }
    }
    if (!partStatus && i.version !== undefined && i.version !== cur.version) {
      throw conflict('다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도하세요.', { currentVersion: cur.version });
    }
    // V14 8번 팀장 배정(팀 업무 "팀장이 담당 지정"): 담당이 비어 있는 팀 업무는 팀장이 처음 담당을 정할 수 있다(그 뒤 변경은 요청자만)
    const onlyAssign = Object.entries(i).every(([k, v]) => v === undefined || k === 'assigneeId' || k === 'version');
    const leadFirstAssign = !perms.edit && onlyAssign && !!i.assigneeId && !cur.assignee_id && !!cur.team_id
      && (await tx`select 1 from team_members where team_id = ${cur.team_id} and user_id = ${u.id} and is_lead`).length > 0;
    // #475(로컬 10/23): 관리자는 남의 업무에도 공동 담당 추가·빼기·완료 규칙만은 바꿀 수 있다(내용·일정은 그대로 요청자·담당자만)
    const coAdminOnly = atLeast(u, 'admin') && Object.entries(i).every(([k, v]) => v === undefined || ['coAssigneeIds', 'completeRule', 'version'].includes(k));
    // 334차(대표 11/02 16:4x·17:0x '대표자 지시 혹은 팀장 등 관리자급'): 요청자·관리자급은 담당자가 아니어도 상태 '완료'만은(남은 몫은 아래에서 기록·알림)
    const finishOnly = !!perms.finish && i.status === 'done' && Object.entries(i).every(([k, v]) => v === undefined || ['status', 'version', 'reviewNote', 'leadFollowUp', 'finish'].includes(k));
    // 365차 #988: 대표·부서장·팀장의 마감 바로 변경(사유는 requestExtension 이 기록) — 마감일·시각만
    const dueNowOnly = !!opt.dueNow && !!perms.dueNow && Object.entries(i).every(([k, v]) => v === undefined || ['dueDate', 'dueTime', 'version'].includes(k));
    // 378차: 담당자·함께 담당의 [마감 연장](requestExtension 이 담당자인지·뒤로인지·사유를 확인한 뒤에만 extend) — 마감일·시각만
    const extendOnly = !!opt.extend && Object.entries(i).every(([k, v]) => v === undefined || ['dueDate', 'dueTime', 'version'].includes(k));
    // #218(대표 12/05 조직 정리): 대표·관리자는 남의 업무도 부서·팀만은 옮길 수 있다(내용·일정은 그대로 요청자·담당자만, 알림 없음, 이력에 남김)
    const teamMoveOnly = atLeast(u, 'admin') && i.teamId !== undefined && Object.entries(i).every(([k, v]) => v === undefined || k === 'teamId' || k === 'version');
    if (!perms.edit && !leadFirstAssign && !coAdminOnly && !finishOnly && !dueNowOnly && !extendOnly && !teamMoveOnly) {
      const onlyStatus = Object.entries(i).every(([k, v]) => v === undefined || ['status', 'version', 'reviewNote', 'leadFollowUp'].includes(k));
      throw forbidden(onlyStatus ? '상태는 담당자만 바꿀 수 있어요' : '이 업무를 수정할 권한이 없습니다 — 업무 내용·일정은 요청자·담당자만 바꿀 수 있습니다');
    }
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const set: Record<string, unknown> = {};
    const fields: [keyof TaskInput, string][] = [
      ['title', 'title'], ['description', 'description'], ['projectId', 'project_id'], ['brandId', 'brand_id'],
      ['assigneeId', 'assignee_id'], ['priority', 'priority'], ['startDate', 'start_date'], ['dueDate', 'due_date'],
      ['tags', 'tags'], ['calMinutes', 'cal_minutes'], ['approvalRequired', 'approval_required'], ['reviewRequired', 'review_required'], ['orgUnitId', 'org_unit_id'], ['sectionId', 'section_id'], ['sortOrder', 'sort_order'], ['taskType', 'task_type'], ['photoRequired', 'photo_required'], ['approvalLineId', 'approval_line_id'], ['estimateMinutes', 'estimate_minutes'], ['showOnCalendar', 'show_on_calendar'], ['requestedById', 'requested_by'], ['reminderMinutes', 'reminder_minutes'], ['alarm', 'alarm'], ['teamId', 'team_id'],
    ];
    for (const [k, col] of fields) {
      if (i[k] === undefined) continue;
      const before = cur[col];
      const after = i[k];
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        set[col] = after;
        changes[k] = { from: before, to: after };
      }
    }
    if (i.dueTime !== undefined && (i.dueTime ?? null) !== (cur.due_time_s ?? null)) {
      set.due_time = i.dueTime;
      changes.dueTime = { from: cur.due_time_s, to: i.dueTime };
    }
    // 12/22 검수 P1: 검토 필수 업무를 검토 없이 끝내는 우회를 막는다 —
    //  ① 검토를 기다리는 중 담당자가 마감일을 앞당겨 '마감 지남 → 직접 완료'로 가는 길 ② 담당자가 요청자를 자기로 바꿔 검토를 끄는 길
    //  ③ [검토] 업무를 다른 사람에게 넘겨 그 사람이 승인하는 길(넘기기는 원 업무의 요청자·관리자만)
    //  (마감을 앞당긴 뒤 검토를 다시 요청해 '마감 지남'을 만드는 길도 — 검토 필수 업무의 마감은 담당자가 뒤로만, 검토 중에는 연장 절차로만)
    if (cur.review_required && 'due_date' in set && mine && reviewerOf !== u.id && !atLeast(u, 'admin')) {
      if (cur.status === 'review' && !dueNowOnly && !extendOnly) throw forbidden('검토를 기다리는 중에는 마감일을 바꿀 수 없어요 — 바꾸려면 [검토 요청 취소] 뒤에');
      if (cur.due_date && (!set.due_date || dstr(set.due_date as string) < dstr(cur.due_date))) throw forbidden('검토 필수 업무의 마감은 담당자가 앞당기거나 지울 수 없어요 — 요청자에게 말씀해 주세요');
    }
    if (cur.review_required && 'review_required' in set && !set.review_required && mine && reviewerOf !== u.id && !atLeast(u, 'admin')) {
      throw forbidden('검토 필수는 요청자·관리자만 끌 수 있어요');
    }
    if (cur.review_required && 'requested_by' in set && set.requested_by !== cur.requested_by && mine && reviewerOf !== u.id && !atLeast(u, 'admin')) {
      throw forbidden('검토 필수 업무의 요청자는 요청자·관리자만 바꿀 수 있어요');
    }
    if (cur.review_of && 'assignee_id' in set && set.assignee_id !== cur.assignee_id && !atLeast(u, 'admin')) {
      const [o] = await tx<{ r: string | null }[]>`select coalesce(requested_by, created_by) as r from tasks where id = ${cur.review_of}`;
      if (o?.r !== u.id) throw forbidden('검토 업무의 담당은 원 업무의 요청자·관리자만 바꿀 수 있어요');
    }
    // V32 4(대표 결정): 담당자는 마감을 뒤로 미루거나 지울 수 없다 — 요청자에게 [마감 연장] 요청(앞당기기는 됨). 요청자 = 본인이면 제한 없음
    if ('due_date' in set && !dueNowOnly && !extendOnly && cur.due_date && cur.status !== 'done' && (cur.assignee_id === u.id || isCo) && (cur.requested_by ?? cur.created_by) !== u.id
      && (!set.due_date || String(set.due_date).slice(0, 10) > dstr(cur.due_date))) {
      throw new HttpError(403, 'extend_required', '마감을 미루려면 [마감 연장]에서 사유를 적어 주세요');
    }
    if (i.recurrenceRule !== undefined) {
      const rule = normalizeRule(i.recurrenceRule);
      if (rule !== cur.recurrence_rule) {
        if (rule && !(i.dueDate ?? cur.due_date)) throw badRequest('반복 업무는 마감일이 필요합니다');
        set.recurrence_rule = rule;
        set.recurrence_stopped = false;
        changes.recurrenceRule = { from: cur.recurrence_rule, to: rule };
      }
    }
    // #475 공동 담당 추가·빼기 = 요청자(없으면 만든 사람)·관리자(로컬 10/23: 대표가 남의 업무에 담당자를 붙이는 일이 많음), 완료 규칙 = 그 사람들 + 주 담당
    const coManager = (await canReassign(u, cur, tx)) || atLeast(u, 'admin');
    if (i.coAssigneeIds !== undefined && !coManager && !(!cur.assignee_id && perms.edit)) throw forbidden('공동 담당 추가·빼기는 요청자(없으면 만든 사람)·관리자만 할 수 있어요');
    if (i.completeRule !== undefined && i.completeRule !== cur.complete_rule) {
      if (!coManager && cur.assignee_id !== u.id) throw forbidden('완료 규칙은 요청자·관리자·주 담당이 정해요');
      set.complete_rule = i.completeRule; changes.completeRule = { from: cur.complete_rule, to: i.completeRule };
    }
    const coBefore = await coIds(tx, id);
    let coNext: string[] | null = i.coAssigneeIds !== undefined ? [...new Set(i.coAssigneeIds)] : null;
    if ('assignee_id' in set && !set.assignee_id && (coNext ?? coBefore).length) { // 주 담당을 비우면 공동 담당 첫 사람이 주 담당
      const first = (coNext ?? coBefore)[0];
      set.assignee_id = first; changes.assigneeId = { from: cur.assignee_id, to: first };
      if (coNext) coNext = coNext.filter((x) => x !== first);
    }
    if (coNext) {
      const primary = ('assignee_id' in set ? set.assignee_id : cur.assignee_id) as string | null;
      coNext = coNext.filter((x) => x !== primary); // 같은 회사·활성 사용자인지는 replaceCoAssignees 가 확인
      if (!coNext.length) set.assignee_done_at = null; // 혼자 남으면 내 몫 = 업무 상태
    }
    if (set.org_unit_id) await assertUnitAccess(u, set.org_unit_id as string, tx);
    // 섹션은 같은 프로젝트의 것만. 프로젝트를 옮기면 섹션은 비운다
    if ('project_id' in set && !('section_id' in set) && cur.section_id) { set.section_id = null; }
    if (set.section_id) await checkSection(tx, set.section_id as string, ('project_id' in set ? set.project_id : cur.project_id) as string | null);
    delete changes.sortOrder; // 순서 변경은 이력에 남기지 않는다
    // 담당자가 바뀌면 새 담당자의 '확인' 전 상태로 (본인에게 배정하면 확인 처리)
    if ('assignee_id' in set) { set.assignee_ack_at = set.assignee_id === u.id ? new Date() : null; set.assignee_done_at = null; } // 새 첫 담당자는 내 몫 완료 전
    // V14 1번: 이미 담당자가 있는 업무의 담당자를 바꾸는 것(재배정)은 메뉴 권한으로
    const reassigned = 'assignee_id' in set && !!cur.assignee_id && set.assignee_id !== cur.assignee_id;
    if ('assignee_id' in set && !cur.assignee_id && !leadFirstAssign && !perms.edit) throw forbidden();
    if (reassigned && !(await canReassign(u, cur, tx))) {
      const { menuLevel } = await import('./menuPerms');
      if (cur.assignee_id === u.id && (await menuLevel(u, 'reassign_handoff', tx)) === 'use')
        throw new HttpError(403, 'handoff_required', '다른 사람에게 넘기려면 요청자 승인이 필요합니다 — "넘기기 요청"을 보내 주세요');
      throw forbidden('담당자를 바꿀 권한이 없습니다 — 대표가 메뉴 권한에서 열 수 있습니다');
    }
    // 대표 10/21 13:50 #410 ②: '검토 필수'는 요청자(없으면 만든 사람)도 켜고 끌 수 있다 — 담당자가 바로 완료하지 못하게 강제
    if (('approval_required' in set || 'review_required' in set) && !perms.approve && (cur.requested_by ?? cur.created_by) !== u.id) throw forbidden('검토 필수 여부는 요청자·관리자만 바꿀 수 있습니다');
    const start = (set.start_date ?? cur.start_date) as string | null;
    const due = (set.due_date ?? cur.due_date) as string | null;
    if (start && due && start > due) throw badRequest('시작일이 마감일보다 늦습니다');
    if (set.assignee_id) await validateRefs(tx, u, { assigneeId: set.assignee_id as string } as TaskInput, cur.org_unit_id);
    if (set.team_id) await assertTeamAssign(u, set.team_id as string, tx);
    if (set.requested_by) await validateRefs(tx, u, { requestedById: set.requested_by as string } as TaskInput, cur.org_unit_id);
    if (set.project_id || i.collaboratorIds?.length || i.dependsOn?.length) await validateRefs(tx, u, { projectId: (set.project_id as string) ?? undefined, collaboratorIds: i.collaboratorIds, dependsOn: i.dependsOn } as TaskInput, (set.org_unit_id as string) ?? cur.org_unit_id,
      i.dependsOn?.length ? (await tx<{ depends_on_id: string }[]>`select depends_on_id from task_dependencies where task_id = ${id}`).map((r) => r.depends_on_id) : []);
    if (('photo_required' in set || 'approval_line_id' in set) && !perms.approve) throw forbidden('사진 증빙·결재선은 관리자가 정합니다');
    if (set.approval_line_id) await checkLine(tx, set.approval_line_id as string);
    if (cur.status === 'review' && 'approval_line_id' in set) throw conflict('결재 진행 중에는 결재선을 바꿀 수 없습니다');
    if ((set.task_type ?? cur.task_type) === 'milestone' && (set.start_date ?? cur.start_date)) set.start_date = null;
    const lineId = ('approval_line_id' in set ? set.approval_line_id : cur.approval_line_id) as string | null;

    // V12 11번: 상태는 담당자만(대표·관리자도 예외 없음). 예외는 하나 — 검토 요청된 업무를 그 업무의 요청자가 승인(완료)·반려(진행 중).
    // 담당자가 없는 업무는 만든 사람만. (결재선 업무의 결재는 approvals 의 결재 API 로 따로)
    let skippedReviewer: string | null = null; // 393차: 검토 필수가 아닌 업무를 담당자가 검토 승인 없이 끝낸 경우의 검토 담당자(알림)
    // 대표 12/04 확정 B: 검토 필수 업무 — 담당자의 [완료]는 검토 요청으로 바꾸고(요청자가 [완료 확인]하면 완료), 검토를 기다리는 중 담당자가 바로 끝내는 길은 막음.
    // 요청자·관리자급이 담당자가 아닌 자격으로 [완료]하는 것(334차)은 그대로
    let reviewFallback = false; // 12/22 대표: 마감일까지 요청자가 확인하지 않아 담당자가 직접 끝냄
    let toReviewFromDone = false; // [완료]를 눌렀는데 검토 요청으로 바뀜(334차 자격자의 '남은 몫 무시' 그대로 적용)
    if (mustReview && mine && i.status === 'done' && cur.status !== 'done') {
      if (cur.status !== 'review') { i = { ...i, status: 'review' }; toReviewFromDone = true; }
      // 12/22 대표 "마감기한 당일날까지 확인을 안 하면 업무를 당사자가 완료할 수 있게": 마감일이 지나면(다음 날부터) 담당자가 직접 완료 —
      // 요청자에게 알림·업무 확인함(아래 skippedReviewer). 마감일이 없는 업무는 요청자 확인을 기다림
      else if (selfFinishOpen(cur.due_date, cur.review_requested_at)) reviewFallback = true;
      else throw forbidden(cur.due_date
        ? `검토 필수 업무입니다 — 요청자의 [완료 확인]을 기다려 주세요. 마감일(${md(String(cur.due_date))})까지 확인이 없으면 다음 날부터 직접 완료할 수 있어요(마감 뒤에 요청했으면 요청한 다음 날부터)`
        : '검토 필수 업무입니다 — 요청자의 [완료 확인]을 기다려 주세요. 고칠 게 있으면 [검토 요청 취소]');
    }
    // 대표 12/04 확정 B(나): 요청자(없으면 만든 사람)는 담당자가 끝낸 업무를 [다시 열기](보완 요청)할 수 있다 — 담당자에게 알림(아래)
    const requesterReopen = cur.status === 'done' && i.status === 'in_progress' && reviewerOf === u.id && !!cur.assignee_id && !mine;
    if (i.status && i.status !== cur.status) {
      // V14 50(대표 결정): 상태는 배정된 담당자만(대표·관리자·요청자·협업자 모두 불가). 담당자가 없는 업무는 요청자(없으면 만든 사람).
      // 검토 중인 업무의 승인(완료)·반려(진행 중)는 검토 담당자만 — "[검토]" 업무가 있으면 그 담당자, 없으면 요청자. 담당자 본인은 자기 검토를 승인할 수 없다.
      const owner = cur.assignee_id ?? cur.requested_by ?? cur.created_by;
      if (cur.status === 'review' && !lineId) {
        const [rv] = await tx<{ assignee_id: string | null }[]>`select assignee_id from tasks where review_of = ${id} and deleted_at is null and status <> 'done' limit 1`;
        const reviewer = rv?.assignee_id ?? (cur.requested_by && cur.requested_by !== cur.assignee_id ? cur.requested_by : null);
        // 대표 피드백(10/15): 담당자는 자기 검토 요청을 취소(→ 진행 중)할 수 있다. 승인(완료)·반려는 검토 담당자만
        const cancelByOwner = (owner === u.id || (multi && isCo)) && i.status === 'in_progress';
        // 393차(대표 11/13 '업무 담당자가 검토 승인 요청 후 완료 처리를 할 수 없는 상황') + 대표 11/18(검토는 완료의 조건이 아님):
        // 검토를 기다리는 중에도 담당자가 바로 [완료] — 검토 담당자에게는 '검토 없이 완료' 알림, [검토] 업무는 자동으로 닫힘. 결재선 업무만 그대로 결재 필요(이 갈래는 결재선 없는 업무)
        const finishByOwner = (owner === u.id || (multi && isCo)) && i.status === 'done';
        if (finishByOwner && reviewer && reviewer !== u.id) skippedReviewer = reviewer;
        if (reviewer && reviewer !== u.id && !cancelByOwner && !finishByOwner) {
          const [nm] = await tx<{ name: string }[]>`select name from users where id = ${reviewer}`;
          throw forbidden(`검토 중인 업무의 승인·반려는 검토 담당자 ${nm?.name ?? ''}님만 할 수 있습니다`);
        }
        if (reviewer && reviewer === u.id && i.status !== 'done' && i.status !== 'in_progress') throw forbidden('검토 담당자는 승인(완료)·반려(진행 중)만 할 수 있어요');
        if (!reviewer && owner !== u.id && !(multi && isCo) && !(i.status === 'done' && perms.finish)) throw forbidden('상태는 담당자만 바꿀 수 있어요');
      } else if (owner !== u.id && !(multi && isCo) && !(i.status === 'done' && perms.finish) && !requesterReopen) { // 대표 10/24: 담당자가 여럿이면 누구나(같은 무게) · 334차: 요청자·관리자급의 [완료]는 예외
        const [nm] = cur.assignee_id ? await tx<{ name: string }[]>`select name from users where id = ${cur.assignee_id}` : [];
        throw forbidden(cur.assignee_id ? `상태는 담당자만 바꿀 수 있어요(담당 ${nm?.name ?? ''})` : '담당자가 없는 업무의 상태는 요청자(만든 사람)만 바꿀 수 있어요');
      }
    }
    // 상태 변경
    let statusEvent: string | null = null;
    if (i.status && i.status !== cur.status) {
      const to = i.status as TaskStatus;
      // B-7 사진 증빙: 검토 요청·완료 전에 필요한 사진 수 확인
      const needPhotos = Number(set.photo_required ?? cur.photo_required ?? 0);
      if ((to === 'done' || to === 'review') && needPhotos > 0) {
        const [{ n }] = await tx<{ n: number }[]>`select count(*)::int n from attachments where task_id = ${id} and deleted_at is null
          and upload_status = 'ready' and kind = 'file' and mime_type like 'image/%'`;
        if (n < needPhotos) throw conflict(`완료 증빙 사진 ${needPhotos}장이 필요합니다 (현재 ${n}장). 사진 촬영으로 첨부해 주세요.`);
      }
      if (to === 'done' && lineId) throw forbidden('결재선이 지정된 업무입니다. "검토 요청"으로 결재를 올려 주세요.');
      // 대표 10/24: 담당자가 여럿이면 모두 내 몫을 끝내야 완료·검토 요청(각자 [완료] → 마지막 사람이 끝내면 위에서 자동) — 검토 승인은 이미 확인된 것이라 그대로
      // 334차(대표 11/02 16:4x): 요청자·관리자급의 [완료]는 남은 몫이 있어도 통과(아래에서 기록·알림)
      if ((to === 'done' || to === 'review') && cur.status !== 'review' && multi && !partStatus && !((to === 'done' || toReviewFromDone) && perms.finish && (!mine || i.finish))) {
        const left = (await partsOf(tx, id)).filter((p) => !p.done).map((p) => p.name);
        if (left.length) throw conflict(`담당자 ${left.join(', ')}님이 아직 완료하지 않았어요 — 담당자가 각자 [완료]를 누르면 마지막 사람이 끝낼 때 업무가 완료돼요`);
      }
      if (to === 'done') {
        // 대표 11/18: 검토는 완료의 조건이 아님 — 예전 '검토 필수 업무입니다. "검토 요청"으로…' 막기(#410)는 없앰. 담당자는 검토 없이도 바로 완료
        const blockers = await tx`select 1 from task_dependencies d join tasks dt on dt.id = d.depends_on_id
          where d.task_id = ${id} and dt.status <> 'done' and dt.deleted_at is null`;
        if (blockers.length) throw conflict('선행 업무가 아직 완료되지 않았습니다');
        set.completed_at = new Date();
        // 12/22 대표 '담당자 업무 지연율이 올라가면 안 됨': 검토를 거쳐 끝나면(요청자 확인·마감 뒤 직접 완료) 검토를 요청한 날을 '낸 날'로 — 지연은 이 날로 판단
        //   검수 P2: 검토가 필수가 아닌 업무를 담당자가 스스로 끝낸 경우는 완료한 날 그대로(빈 검토 요청으로 지연을 지우지 못하게)
        if (cur.status === 'review' && cur.review_requested_at && ((!mine && !skippedReviewer) || reviewFallback)) set.review_submitted_on = dstr(cur.review_requested_at);
        // '○○님이 최종 완료를 확인했습니다'는 검토 담당자가 실제로 승인했을 때만(담당자가 스스로 끝낸 것은 승인 아님)
        if (cur.status === 'review' && !skippedReviewer && !mine) { set.approved_at = new Date(); set.approved_by = u.id; }
        statusEvent = cur.status === 'review' && !skippedReviewer ? 'approved' : 'completed';
      } else if (to === 'review') {
        set.review_requested_at = new Date();
        set.review_requested_by = u.id;
        statusEvent = 'review_requested';
      } else {
        if (cur.status === 'review' && lineId) {
          const { cancelOpenRound } = await import('./approvals');
          await cancelOpenRound(tx, id);
        }
        if (cur.status === 'review' && cur.review_requested_by !== u.id && !(multi && mine)) statusEvent = 'review_rejected'; // 담당자끼리 검토 요청 취소는 반려 아님
        if (cur.status === 'done') { set.completed_at = null; set.approved_at = null; set.approved_by = null; set.review_submitted_on = null; statusEvent = 'reopened'; }
      }
      set.status = to;
      changes.status = { from: cur.status, to };
    }
    if (Object.keys(set).length === 0 && i.collaboratorIds === undefined && i.checklist === undefined && i.dependsOn === undefined && coNext === null && i.collabTeamIds === undefined) {
      return { id, version: cur.version, changed: false };
    }
    set.updated_at = new Date();
    const [upd] = await tx<{ version: number }[]>`
      update tasks set ${tx(set as never, ...(Object.keys(set) as never[]))}, version = version + 1 where id = ${id} returning version`;
    const auto = statusEvent === 'reopened' ? await undoAutoSpawned(tx, u, id) : null; // #508 후속: '다시 열기' 기록보다 먼저(마지막 완료의 자동 업무를 찾음)

    if (coNext) { // #475 공동 담당 바꾸기(주 담당이 바뀌어 공동 담당이던 사람은 트리거가 이미 뺌)
      const primary = ('assignee_id' in set ? set.assignee_id : cur.assignee_id) as string | null;
      await replaceCoAssignees(tx, u, { id, title: (set.title as string) ?? cur.title, assignee_id: primary }, coNext, upd.version); // 활동 기록 'OOO 담당 추가·빼기'는 replaceCoAssignees 가
    }
    // 대표 10/24: 담당자가 다시 열거나 검토 요청을 취소하면 그 사람 몫만 처음부터, 검토 반려·담당자가 아닌 사람의 다시 열기는 모두 처음부터
    if (statusEvent === 'reopened' || (cur.status === 'review' && set.status && set.status !== 'done')) await clearParts(tx, id, mine && statusEvent !== 'review_rejected' ? u.id : null);
    if (i.collaboratorIds) {
      const before = (await tx<{ user_id: string }[]>`select user_id from task_collaborators where task_id = ${id}`).map((r) => r.user_id);
      await tx`delete from task_collaborators where task_id = ${id}`;
      for (const c of new Set(i.collaboratorIds)) await tx`insert into task_collaborators (task_id, user_id) values (${id}, ${c})`;
      const added = i.collaboratorIds.filter((c) => !before.includes(c));
      if (added.length || before.length !== i.collaboratorIds.length) changes.collaborators = { from: before, to: i.collaboratorIds };
      if (added.length) {
        await notify(tx, { userIds: added, type: 'task_assigned', title: `협업 요청: ${set.title ?? cur.title}`, body: `${u.name}님이 협업자로 추가했습니다`,
          link: `/tasks/${id}`, entityType: 'task', entityId: id, actorId: u.id, dedupeKey: `collab:${id}:${upd.version}` });
      }
    }
    if (i.collabTeamIds !== undefined) { // P2 조직 개편: 함께하는 부서 바꾸기(내용 수정 권한 = 요청자·담당자)
      const r = await setCollabTeams(tx, u, { id, title: (set.title as string) ?? cur.title, team_id: ('team_id' in set ? set.team_id : cur.team_id) as string | null }, i.collabTeamIds, upd.version);
      if (r) changes.collabTeams = r;
    }
    if (i.dependsOn) {
      for (const d of i.dependsOn) if (d === id) throw badRequest('자기 자신을 선행 업무로 지정할 수 없습니다');
      // 순환 방지
      for (const d of i.dependsOn) {
        const cyc = await tx`with recursive c as (select depends_on_id from task_dependencies where task_id = ${d}
          union select td.depends_on_id from task_dependencies td join c on td.task_id = c.depends_on_id)
          select 1 from c where depends_on_id = ${id}`;
        if (cyc.length) throw badRequest('업무 의존관계가 순환됩니다');
      }
      await tx`delete from task_dependencies where task_id = ${id}`;
      for (const d of new Set(i.dependsOn)) await tx`insert into task_dependencies (task_id, depends_on_id) values (${id}, ${d})`;
      changes.dependsOn = { from: null, to: i.dependsOn };
    }
    // 로컬 검수 10/17: 담당 변경 이력은 늘 "재배정"(처음 배정·담당 없앰 포함 — 권한 판단은 위 reassigned 그대로)
    if ('assignee_id' in set && set.assignee_id !== cur.assignee_id && changes.assigneeId) { // 이력: "재배정: 직원A → 직원B (바꾼 사람)"
      await activity(tx, 'task', id, u.id, 'reassigned', { assigneeId: changes.assigneeId });
      delete changes.assigneeId;
    }
    if (Object.keys(changes).length) {
      await activity(tx, 'task', id, u.id, statusEvent ?? 'updated', { ...changes, ...(i.reviewNote ? { note: i.reviewNote } : {}) });
    }

    const title = (set.title as string) ?? cur.title;
    if (set.assignee_id) {
      await notify(tx, { userIds: [set.assignee_id as string], type: 'task_assigned', title: `업무 배정: ${title}`,
        body: `${u.name}님이 업무를 배정했습니다`, link: `/tasks/${id}`, entityType: 'task', entityId: id, actorId: u.id,
        dedupeKey: `assign:${id}:${set.assignee_id}:${upd.version}` });
    }
    if (reassigned) await notifyReassign(tx, u, { id, title, from: cur.assignee_id as string, to: (set.assignee_id as string | null) ?? null, requestedBy: cur.requested_by as string | null, version: upd.version });
    if ('due_date' in set || 'due_time' in set) {
      // #1144: 영업·입찰 업무의 마감을 사람이 바꿈 → 공고 마감 맞춤 정기 작업이 되돌리지 않게 표시(공고 마감 자체가 바뀌면 그때만 따라감)
      await tx`update tasks set sales_ref = sales_ref || '{"dueManual": true}'::jsonb where id = ${id} and sales_ref is not null`;
      // V5 "업무에도 추가"로 연결된 일정도 같은 날짜·시각으로
      const { syncEventsFromTask } = await import('./eventtasks');
      await syncEventsFromTask(tx, id, ('due_date' in set ? set.due_date : cur.due_date) as string | null, ('due_time' in set ? set.due_time : cur.due_time_s) as string | null, u.id);
      await notify(tx, { userIds: [cur.assignee_id, ...(await coIds(tx, id)), ...(await collabIds(tx, id))], type: 'event_changed', title: `마감일 변경: ${title}`,
        body: `${cur.due_date ?? '없음'} → ${set.due_date ?? cur.due_date ?? '없음'}`, link: `/tasks/${id}`, entityType: 'task',
        entityId: id, actorId: u.id, dedupeKey: `due:${id}:${upd.version}` });
    }
    if (statusEvent === 'review_requested' && lineId) {
      const { startApprovalRound } = await import('./approvals');
      await startApprovalRound(tx, id, lineId, cur.org_unit_id, u.id, title);
    } else if (statusEvent === 'review_requested') {
      // V12 7번: 요청자(없으면 만든 사람)에게도 즉시 — 알림에서 바로 승인·반려
      const reqr = (set.requested_by ?? cur.requested_by ?? cur.created_by) as string | null;
      // 검수 12: 요청자(없으면 만든 사람)에게만. 요청자가 없고 만든 사람이 본인이면 승인권자에게
      const reviewTo = reqr && reqr !== u.id ? [reqr] : await approverIds(tx, cur.org_unit_id, cur.project_id);
      await notify(tx, { userIds: reviewTo, type: 'review_requested',
        title: `검토 요청: ${title}`, body: i.reviewNote ? `${u.name}님이 검토를 요청했습니다: ${i.reviewNote.slice(0, 300)}` : `${u.name}님이 검토를 요청했습니다. 내용·첨부를 보고 완료를 확인하거나 보완을 요청해 주세요`, link: `/tasks/${id}`,
        entityType: 'task', entityId: id, actorId: u.id, dedupeKey: `review:${id}:${upd.version}`, meta: { kind: 'review' } });
    }
    if (statusEvent === 'approved' || statusEvent === 'review_rejected') {
      await notify(tx, { userIds: [cur.assignee_id, cur.review_requested_by, ...(await coIds(tx, id))], type: 'review_result',
        title: `${statusEvent === 'approved' ? '최종 완료 확인' : '보완 요청'}: ${title}`,
        body: statusEvent === 'approved' ? `${u.name}님이 완료를 확인했습니다${i.reviewNote ? `: ${i.reviewNote.slice(0, 300)}` : ''}` : `${u.name}님이 보완을 요청했습니다${i.reviewNote ? `: ${i.reviewNote.slice(0, 300)}` : ''}`,
        link: `/tasks/${id}`, entityType: 'task', entityId: id, actorId: u.id, dedupeKey: `reviewres:${id}:${upd.version}` });
    }
    if (requesterReopen && statusEvent === 'reopened') {
      await notify(tx, { userIds: [cur.assignee_id, ...(await coIds(tx, id))], type: 'review_result', title: `보완 요청: ${title}`,
        body: `${u.name}님이 완료된 업무를 다시 열었습니다${i.reviewNote ? `: ${i.reviewNote}` : ''}`, link: `/tasks/${id}`, entityType: 'task', entityId: id, actorId: u.id, dedupeKey: `reopen:${id}:${upd.version}` });
    }
    // WORKIN_V3 요청자에게: 담당자가 완료하거나 검토를 요청하면 알림 (요청자 본인이 한 변경은 제외)
    const requester = (set.requested_by ?? cur.requested_by) as string | null;
    if (skippedReviewer && set.status === 'done') { // 393차: 검토를 기다리던 업무를 담당자가 끝냄 — 검토 담당자에게(요청자면 아래 '완료' 알림 대신 이 한 통)
      await activity(tx, 'task', id, u.id, 'review_skipped', { reviewer: skippedReviewer, ...(reviewFallback ? { fallback: true, due: String(cur.due_date) } : {}) });
      // 12/22 대표 '지시자 입장에선 완료 처리가 놓쳐져서는 안 된다': 마감 뒤 직접 완료는 따로 표시 — 요청자 업무 확인함 '완료 보고'에 확인할 때까지 남음
      await notify(tx, { userIds: [skippedReviewer], type: 'task_done_for_requester',
        title: reviewFallback ? `완료(마감까지 검토 없음): ${title}` : `완료(검토 없이): ${title}`,
        body: reviewFallback
          ? `마감일(${md(String(cur.due_date))})까지 검토 확인이 없어 ${u.name}님이 '${title}'을(를) 직접 완료했습니다 — 확인할 게 있으면 업무에서 다시 열 수 있어요`
          : `${u.name}님이 검토를 기다리던 '${title}'을(를) 직접 완료했습니다 — 확인할 게 있으면 업무에서 다시 열 수 있어요`,
        link: `/tasks/${id}`, entityType: 'task', entityId: id, actorId: u.id, dedupeKey: `reqst:${id}:${upd.version}`, meta: { kind: reviewFallback ? 'review_fallback' : 'review_skipped' } });
    }
    // 2026-10-15 대표: 알림은 중요한 것만 — 요청자에게는 완료·보류만(검토 요청은 위에서 따로). 시작·다시 진행·되돌림은 보내지 않음
    if (requester && requester !== u.id && set.status && set.status !== cur.status && statusEvent !== 'review_requested' && (set.status === 'done' || set.status === 'on_hold')) {
      const verb = set.status === 'done' ? '완료했습니다' : '보류했습니다';
      const head = set.status === 'done' ? '완료' : '보류';
      await notify(tx, { userIds: [requester], type: 'task_done_for_requester',
        title: `${head}: ${title}`, body: `${u.name}님이 '${title}'을(를) ${verb}`,
        link: `/tasks/${id}`, entityType: 'task', entityId: id, actorId: u.id, dedupeKey: `reqst:${id}:${upd.version}` });
    }
    // 334차(대표 11/02 16:4x): 요청자·관리자급이 담당자 몫이 남은 업무를 [완료]로 끝내면 — 기록 closed_by(누가·어떤 자격으로·남은 사람) + 남은 담당자에게 알림(본인 몫은 제외)
    if (set.status === 'done' && cur.status !== 'done' && (!mine || i.finish) && perms.finish) {
      const left = (await partsOf(tx, id)).filter((p) => !p.done && p.id !== u.id);
      if (left.length) {
        await activity(tx, 'task', id, u.id, 'closed_by', { as: perms.finish, left: left.map((p) => p.name) });
        await notify(tx, { userIds: left.map((p) => p.id), type: 'task_closed', title: `완료 처리됨: ${title}`, body: `${u.name}(${(await (await import('./termsServer')).termsOfUser(u)).capacity[perms.finish] ?? perms.finish})님이 업무를 완료 처리했습니다 — 남은 내 몫도 완료로 봅니다`,
          link: `/tasks/${id}`, entityType: 'task', entityId: id, actorId: u.id, dedupeKey: `closed:${id}:${upd.version}` });
      }
    }
    if (set.status || 'requested_by' in set || (cur.status === 'review' && ('title' in set || 'due_date' in set || 'assignee_id' in set))) await syncReviewTask(tx, id, u.id);
    let spawned: string | null = null;
    if (set.status === 'done') spawned = await spawnNextRecurrence(tx, id, u.id);
    // 대표 10/21 22:00 ⑧(#421) 영업 2차 추적: 리드에서 나온 업무를 완료하면 리드 '다음 연락'으로 자동 이어짐(다음 연락일 → 다음 조치 업무)
    // 197차(#460): 화면에서 고른 다음 행동(leadFollowUp)이 잘못이면(사유 없음·지난 날·단계 권한) 완료도 하지 않고 그 까닭을 돌려줌 — 고르지 않은 완료의 실패만 기록하고 넘어감
    const fu = set.status === 'done' && cur.lead_id ? await (await import('./sales/autoTasks')).followUpAfterTaskDone(tx, u, { taskId: id, title, leadId: cur.lead_id, choice: leadFu }).catch(async (e) => { if (leadFu && e instanceof HttpError) throw e; const { logError } = await import('./log'); await logError('sales-followup', e).catch(() => {}); return null; }) : null;
    // #508 후속(로컬 10/23): 이 완료로 자동으로 생긴 업무(반복 다음 회차·리드 '다음 연락')를 기록 — 완료를 되돌리면 손대지 않은 것은 같이 정리(undoAutoSpawned)
    const lead = fu && fu.action === 'followup' && fu.created && fu.taskId ? fu : null;
    const closed = fu && fu.action === 'closed' ? fu : null; // 197차: 종결로 닫은 리드 — 완료를 되돌리면 단계도 되돌림
    const made = [spawned, lead?.taskId ?? null].filter((x): x is string => !!x);
    if (made.length || closed) await activity(tx, 'task', id, u.id, 'auto_spawned', { taskIds: made, ...(lead ? { lead: { id: lead.leadId, from: lead.prev, to: lead.next, fromAction: lead.prevAction } } : {}), ...(closed ? { leadClose: { id: closed.leadId, from: closed.from, to: closed.to } } : {}) });
    // B-10 자동화 (사람이 한 변경에만 반응, 규칙이 한 변경은 다시 부르지 않음)
    const { runAutomations } = await import('./automation');
    if (set.status) await runAutomations(tx, { trigger: set.status === 'done' ? 'task_completed' : 'status_changed', taskId: id, actorId: u.id, fromStatus: cur.status });
    if ('section_id' in set && set.section_id) await runAutomations(tx, { trigger: 'section_moved', taskId: id, actorId: u.id });
    return { id, version: upd.version, changed: true, spawned, status: (set.status ?? cur.status) as string, ...(auto ? { autoRemoved: auto.removed, autoKept: auto.kept, ...(auto.leadReverted ? { leadReverted: auto.leadReverted } : {}) } : {}),
      ...(fu && fu.action !== 'none' ? { leadFollowUp: fu.action === 'closed' ? { action: 'closed', to: fu.to, revisit: fu.revisit } : { action: 'followup', next: fu.next, nextAction: fu.nextAction, created: fu.created } } : {}) };
  });
}

/**
 * P2 조직 개편(대표 10/26 '부서 간 협업 업무'): 업무의 함께하는 부서 바꾸기 — 같은 회사·보관 안 된 부서·팀만, 주관 부서(team_id)는 빼고.
 * 새로 붙은 부서의 장에게 알림(부서원·위 단위는 목록·부서 보드에서 봄). 기록용 이름 변화를 돌려준다(바뀐 게 없으면 null)
 */
async function setCollabTeams(tx: Sql, u: SessionUser, t: { id: string; title: string; team_id: string | null }, teamIds: string[], ver: number) {
  const want = [...new Set(teamIds)].filter((x) => x !== t.team_id);
  const ok = want.length ? await tx<{ id: string; name: string }[]>`select id, name from teams where id = any(${want}::uuid[]) and tenant = ${tenantOf(u)} and not archived order by name` : [];
  if (ok.length !== want.length) throw badRequest('없는 부서·팀이 포함되어 있습니다');
  const before = await tx<{ team_id: string; name: string }[]>`select ct.team_id, tm.name from task_teams ct join teams tm on tm.id = ct.team_id where ct.task_id = ${t.id} order by tm.name`;
  const added = ok.filter((x) => !before.some((b) => b.team_id === x.id));
  const removed = before.filter((b) => !want.includes(b.team_id));
  if (!added.length && !removed.length) return null;
  if (removed.length) await tx`delete from task_teams where task_id = ${t.id} and team_id = any(${removed.map((r) => r.team_id)}::uuid[])`;
  for (const a of added) await tx`insert into task_teams (task_id, team_id, added_by) values (${t.id}, ${a.id}, ${u.id}) on conflict do nothing`;
  if (added.length) {
    const leads = await tx<{ user_id: string }[]>`select distinct m.user_id from team_members m join users us on us.id = m.user_id and us.status = 'active'
      where m.team_id = any(${added.map((a) => a.id)}::uuid[]) and m.is_lead and m.user_id <> ${u.id}`;
    const names = added.map((a) => a.name).join(', ');
    if (leads.length) await notify(tx, { userIds: leads.map((l) => l.user_id), type: 'task_assigned', title: `함께하는 부서 업무: ${t.title}`,
      body: `${u.name}님이 ${names}${eulReul(names)} 함께하는 부서로 붙였습니다 — 부서원과 위 단위가 같이 봅니다`,
      link: `/tasks/${t.id}`, entityType: 'task', entityId: t.id, actorId: u.id, dedupeKey: `collab_team:${t.id}:${ver}` });
  }
  return { from: before.map((b) => b.name), to: ok.map((x) => x.name) };
}

/**
 * #508 후속(로컬 10/23 운영 확인): 완료를 되돌리면(완료 → 다른 상태) 그 완료 때 자동으로 생긴 업무(반복 다음 회차·리드 '다음 연락')가 남아 같은 일이 둘이 됨 →
 * 마지막 완료 기록(auto_spawned, 그 뒤 '다시 열기' 기록이 없을 때)의 업무 중 손대지 않은 것(진행 전 · 댓글·첨부·하위 업무·생성 말고 다른 기록 없음 — 자기에게 만든 업무는 '확인'이 자동이라 보지 않음)은 휴지통으로(기록 남김, 30일 되살리기),
 * 손댄 것은 그대로 두고 화면에 알림. 반복 다음 회차를 지우면 이 업무가 다시 반복을 이어받고, 리드 다음 연락일도 완료 전 날짜로(그 뒤 바뀌지 않았을 때만)
 */
async function undoAutoSpawned(tx: Sql, u: SessionUser, id: string) {
  const [a] = await tx<{ action: string; changes: any }[]>`select action, changes from activities where entity_type = 'task' and entity_id = ${id} and action in ('auto_spawned', 'reopened') order by id desc limit 1`;
  const ids: string[] = a?.action === 'auto_spawned' && Array.isArray(a.changes?.taskIds) ? a.changes.taskIds : [];
  const lc = a?.action === 'auto_spawned' ? a.changes?.leadClose : null; // 197차: 완료 때 종결로 닫은 리드
  const leadReverted = lc?.id ? await revertLeadClose(tx, u, lc) : null;
  if (!ids.length) return leadReverted ? { removed: [], kept: [], leadReverted } : null;
  const rows = await tx<{ id: string; title: string; recur: boolean; touched: boolean }[]>`select t.id, t.title, t.recurrence_source_id is not null as recur,
      (t.status <> 'todo'
        or exists (select 1 from comments c where c.task_id = t.id and c.deleted_at is null)
        or exists (select 1 from attachments f where f.task_id = t.id and f.deleted_at is null)
        or exists (select 1 from tasks s where s.parent_id = t.id and s.deleted_at is null)
        or exists (select 1 from activities v where v.entity_type = 'task' and v.entity_id = t.id and v.action not in ('created', 'recurring_created'))) as touched
    from tasks t where t.id = any(${ids}::uuid[]) and t.deleted_at is null`;
  const gone = rows.filter((r) => !r.touched);
  if (gone.length) {
    const gids = gone.map((r) => r.id);
    await tx`update tasks set deleted_at = now(), updated_at = now(), version = version + 1 where id = any(${gids}::uuid[])`;
    await hideTaskBlocks(tx, gids);
    for (const g of gone) await activity(tx, 'task', g.id, u.id, 'deleted', { auto: '완료 되돌리기', from: id });
    await activity(tx, 'task', id, u.id, 'auto_removed', { taskIds: gids });
    if (gone.some((g) => g.recur)) await tx`update tasks set recurrence_stopped = false where id = ${id} and recurrence_rule is not null`;
    const lead = a.changes?.lead;
    if (lead?.id && lead.to && gone.some((g) => !g.recur)) await tx`update sales_leads set next_contact_date = ${lead.from ?? null}, next_action = ${lead.fromAction === undefined ? tx`next_action` : lead.fromAction}, updated_at = now() where id = ${lead.id} and next_contact_date = ${lead.to}::date`;
  }
  return { removed: gone.map(({ id: x, title }) => ({ id: x, title })), kept: rows.filter((r) => r.touched).map(({ id: x, title }) => ({ id: x, title })), leadReverted };
}
/** 197차(#460): 업무 완료 때 종결(성사·보류·실패)로 닫은 리드 — 완료를 되돌리면 그 뒤로 단계가 안 바뀌었을 때만 예전 단계로(기록 남김), 다시 볼 날도 지움 */
async function revertLeadClose(tx: Sql, u: SessionUser, lc: { id: string; from: string | null; to: string }) {
  const [l] = await tx<{ status: string | null; tenant: string }[]>`select status, tenant from sales_leads where id = ${lc.id} and deleted_at is null`;
  if (!l || l.status !== lc.to || !lc.from) return null;
  await tx`update sales_leads set status = ${lc.from}, revisit_date = null, updated_at = now() where id = ${lc.id}`;
  await tx`insert into sales_status_log (tenant, lead_id, from_status, to_status, reason, changed_by) values (${l.tenant}, ${lc.id}, ${lc.to}, ${lc.from}, '업무 완료를 되돌려 단계도 되돌림', ${u.id})`;
  return { from: lc.to, to: lc.from };
}

/** 대표 10/27(사진 150장): 같은 사람이 잇달아(앞뒤 10분 안) 올린 '파일 첨부'는 한 줄로 — files 에 이름들(화면: 'n개 — 이름, 이름 외 n개'). 자료실·공고 자동 첨부는 따로 */
export function groupFileHistory<T extends { action: string; actor_id?: string | null; created_at: Date | string; changes?: any }>(rows: T[]): (T & { files?: string[] })[] {
  const out: (T & { files?: string[] })[] = [];
  for (const h of rows) {
    const last = out[out.length - 1];
    if (h.action === 'file_attached' && !h.changes?.from && last && last.action === 'file_attached' && !last.changes?.from && last.actor_id === h.actor_id
      && Math.abs(new Date(last.created_at).getTime() - new Date(h.created_at).getTime()) <= 10 * 60e3) {
      last.files = [...(last.files ?? [String(last.changes?.name ?? '')]), String(h.changes?.name ?? '')];
      continue;
    }
    out.push({ ...h });
  }
  return out;
}

/** 12/22 검토 필수 업무를 담당자가 직접 끝낼 수 있나 — 마감일이 지났고(다음 날부터) 검토를 요청한 날도 지났을 때(마감 뒤 늦게 요청했으면 요청자에게 그날 하루는 줌). 마감일 없으면 불가 */
function selfFinishOpen(due: unknown, requestedAt: unknown) {
  if (!due || !requestedAt) return false;
  const today = todaySeoul();
  return dstr(due) < today && dstr(requestedAt) < today;
}

/** 가장 최근 검토 요청(누가·언제·담당자가 남긴 메모) */
async function lastReviewRequest(sql: Sql, taskId: string) {
  const [r] = await sql<{ note: string | null; at: Date; by_name: string | null }[]>`select a.changes->>'note' as note, a.created_at as at, au.name as by_name
    from activities a left join users au on au.id = a.actor_id
    where a.entity_type = 'task' and a.entity_id = ${taskId} and a.action = 'review_requested' order by a.created_at desc limit 1`;
  return r ? { note: r.note || null, at: r.at, byName: r.by_name } : null;
}

/**
 * 12/22 대표 "검토확인을 통해 피드백을 하며 기간을 늘리거나 업무완료를 한다" — 검토하는 사람의 한 번의 결정.
 * id = 원 업무 또는 그 [검토] 업무. approve = 완료 확인(피드백은 선택) · changes = 보완 요청(피드백 필수, 마감 연장은 선택 — 연장 기록·사유 = 피드백).
 * 피드백은 원 업무 댓글로도 남겨 담당자가 업무 흐름에서 그대로 본다. 권한은 updateTask·requestExtension 규칙 그대로(검토 담당자만).
 */
export const reviewDecisionInput = z.object({
  action: z.enum(['approve', 'changes']),
  note: z.string().trim().max(2000).optional(),
  dueDate: zDate.optional(),
  dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '시각은 HH:MM').nullable().optional(),
});
export async function reviewDecision(u: SessionUser, id: string, i: z.infer<typeof reviewDecisionInput>) {
  const sql = db();
  await loadTaskForUser(u, id, sql);
  const [rv] = await sql<{ review_of: string | null }[]>`select review_of from tasks where id = ${id} and deleted_at is null`;
  const target = rv?.review_of ?? id;
  const [o] = await sql<{ status: string; approval_line_id: string | null; due_date: string | null; due_time: string | null }[]>`
    select status, approval_line_id, to_char(due_date, 'YYYY-MM-DD') as due_date, to_char(due_time, 'HH24:MI') as due_time from tasks where id = ${target} and deleted_at is null`;
  if (!o) throw notFound();
  if (o.approval_line_id) throw conflict('결재선 업무입니다 — 결재에서 승인·반려해 주세요');
  if (o.status !== 'review') throw conflict(o.status === 'done' ? '이미 완료된 업무입니다' : '검토를 기다리는 업무가 아닙니다 — 담당자가 검토 요청을 취소했거나 이미 처리됐어요');
  const note = i.note?.trim() || '';
  if (i.action === 'changes' && !note) throw badRequest('보완할 내용을 적어 주세요');
  if (i.action === 'approve' && i.dueDate) throw badRequest('완료 확인에는 마감 연장을 함께 할 수 없습니다');
  // 검토 담당자인지 먼저 확인(연장을 먼저 하고 상태 변경이 막히면 마감만 바뀌므로) — updateTask 와 같은 순서([검토] 업무 담당 → 요청자)
  const [ro] = await sql<{ assignee_id: string | null }[]>`select assignee_id from tasks where review_of = ${target} and deleted_at is null and status <> 'done' limit 1`;
  const [tt] = await sql<{ requested_by: string | null; assignee_id: string | null }[]>`select requested_by, assignee_id from tasks where id = ${target}`;
  const reviewer = ro?.assignee_id ?? (tt?.requested_by && tt.requested_by !== tt.assignee_id ? tt.requested_by : null);
  if (reviewer !== u.id) throw forbidden('검토 담당자만 완료를 확인하거나 보완을 요청할 수 있어요');
  // 검수 P2: 연장 자격(요청자 또는 바로 연장 자격 — 대표·부서장·팀장)을 먼저 확인 — 연장만 되고 보완 요청은 막히는 반쪽 처리를 막음
  if (i.action === 'changes' && i.dueDate) {
    const [b] = await sql<{ b: string | null }[]>`select coalesce(requested_by, created_by) as b from tasks where id = ${target}`;
    if (b?.b !== u.id && !(await loadTaskForUser(u, target, sql)).perms.dueNow) throw forbidden('마감 연장은 요청자·부서장·팀장만 할 수 있어요 — 연장 없이 보완 요청을 보내 주세요');
  }
  let extended: string | null = null;
  if (i.action === 'changes' && i.dueDate) {
    const toTime = i.dueTime === undefined ? o.due_time : i.dueTime;
    if (!o.due_date || `${i.dueDate} ${toTime ?? '24:00'}` !== `${o.due_date} ${o.due_time ?? '24:00'}`) {
      if (!o.due_date) await updateTask(u, target, { dueDate: i.dueDate, dueTime: toTime });
      else await requestExtension(u, target, { toDate: i.dueDate, toTime, reason: note.slice(0, 300) }, { quiet: true }).catch((e) => {
        if (e instanceof HttpError && e.status === 403) throw forbidden('마감 연장은 요청자·부서장·팀장만 할 수 있어요 — 연장 없이 보완 요청을 보내 주세요');
        throw e;
      });
      extended = `${md(i.dueDate)}${toTime ? ` ${toTime}` : ''}`;
    }
  }
  const reviewNote = [note, extended ? `마감 ${extended}로 연장` : ''].filter(Boolean).join(' · ').slice(0, 2000) || undefined;
  const r = await updateTask(u, target, { status: i.action === 'approve' ? 'done' : 'in_progress', ...(reviewNote ? { reviewNote } : {}) });
  if (note) await addComment(u, target, `${i.action === 'approve' ? '[완료 확인]' : '[보완 요청]'} ${note}${extended ? `\n(마감 ${extended}로 연장)` : ''}`).catch(() => null);
  return { ok: true, id: target, status: i.action === 'approve' ? 'done' : 'in_progress', version: r.version, extended };
}

/**
 * V14 28번: 검토 요청 → 요청자(없으면 만든 사람)에게 "[검토] 원 업무" 업무. 원 업무당 하나 — 다시 요청하면 다시 연다.
 * 원 업무가 검토에서 벗어나면(승인·반려·되돌림) 자동 완료, 삭제되면 같이 삭제. 요청자 = 담당자, 결재선 업무, 검토 업무 자체는 만들지 않는다.
 */
export async function syncReviewTask(sql: Sql, id: string, actorId: string | null) {
  const [o] = await sql<any[]>`select t.id, t.title, t.status, t.assignee_id, t.requested_by, t.created_by, t.org_unit_id, t.brand_id, t.due_date, t.deleted_at,
      t.approval_line_id, t.review_of, t.team_id, o.tenant from tasks t join org_units o on o.id = t.org_unit_id where t.id = ${id}`;
  if (!o || o.review_of) return;
  const reviewer: string | null = o.requested_by ?? o.created_by;
  const [rv] = await sql<{ id: string; status: string; deleted_at: Date | null; assignee_id: string | null }[]>`select id, status, deleted_at, assignee_id from tasks where review_of = ${id}`;
  const active = o.status === 'review' && !o.deleted_at && !o.approval_line_id && !!reviewer && reviewer !== o.assignee_id;
  if (active) {
    const today = todaySeoul();
    const hol = await (await import('./holidays')).holidaySet(o.tenant, today, addDays(today, 20), sql);
    let biz = addDays(today, 1);
    for (let k = 0; k < 20; k++) { const w = new Date(biz + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6 && !hol.has(biz)) break; biz = addDays(biz, 1); }
    const due = o.due_date && String(o.due_date) < biz ? String(o.due_date) : biz;
    const title = `[검토] ${o.title}`.slice(0, 200);
    // 12/22 대표: 이 업무를 열면 원 업무의 내용·첨부·검토 요청 메모가 그대로 보이고, 그 자리에서 [완료 확인]·[보완 요청](+마감 연장)
    const desc = `원 업무: ${o.title}\n이 업무를 열면 원 업무의 내용·첨부가 그대로 보입니다. 확인한 뒤 [완료 확인] 또는 [보완 요청](필요하면 마감 연장)을 눌러 주세요. 처리하면 이 검토 업무는 자동으로 완료됩니다.`;
    if (rv) {
      await sql`update tasks set status = 'todo', deleted_at = null, completed_at = null, title = ${title}, description = ${desc}, due_date = ${due}, assignee_id = ${reviewer},
        assignee_ack_at = ${reviewer === actorId ? new Date() : null}, updated_at = now(), version = version + 1 where id = ${rv.id}`;
      await activity(sql, 'task', rv.id, actorId, 'reopened', { reason: 'review_requested_again' });
    } else {
      await sql`insert into tasks (org_unit_id, brand_id, title, description, status, priority, assignee_id, due_date, created_by, requested_by, sort_order, approval_required, review_of, assignee_ack_at, team_id)
        values (${o.org_unit_id}, ${o.brand_id}, ${title}, ${desc}, 'todo', 'high', ${reviewer}, ${due}, ${actorId ?? reviewer}, ${o.assignee_id ?? actorId ?? reviewer},
          extract(epoch from now()), false, ${o.id}, ${reviewer === actorId ? new Date() : null},
          coalesce(${homeTeamSql(sql, reviewer)}, ${o.team_id ?? null}::uuid))`; // #285 검토하는 사람의 주 소속(그 사람 팀 칩에 보이게), 없으면 원 업무 팀
    }
  } else if (rv && !rv.deleted_at && rv.status !== 'done') {
    if (o.deleted_at || !reviewer || reviewer === o.assignee_id) await sql`update tasks set deleted_at = now(), updated_at = now(), version = version + 1 where id = ${rv.id}`;
    else if (o.status !== 'review') await sql`update tasks set status = 'done', completed_at = now(), updated_at = now(), version = version + 1 where id = ${rv.id}`;
  }
}

async function collabIds(sql: Sql, id: string) {
  return (await sql<{ user_id: string }[]>`select user_id from task_collaborators where task_id = ${id}`).map((r) => r.user_id);
}

/** 반복 주기의 기준 날짜: 이 회차의 원래 마감 — 연장(바로 적용·승인)한 적이 있으면 첫 연장 직전 마감, 없으면 지금 마감. 정기 실행과 같은 식(RECUR_BASE_SQL) */
export const RECUR_BASE_SQL = (sql: Sql, alias: string) => sql.unsafe(`coalesce((select to_char(x.from_date, 'YYYY-MM-DD') from task_due_extensions x
  where x.task_id = ${alias}.id and x.status in ('applied', 'approved') and x.from_date is not null order by x.created_at asc, x.id asc limit 1), to_char(${alias}.due_date, 'YYYY-MM-DD'))`);
export async function recurrenceBase(sql: Sql, taskId: string): Promise<string> {
  const [r] = await sql<{ base: string }[]>`select ${RECUR_BASE_SQL(sql, 't')} as base from tasks t where t.id = ${taskId}`;
  return r.base;
}

/** 반복 업무의 다음 회차 생성 (완료 시 또는 스케줄러). 같은 회차는 한 번만 만든다. */
export async function spawnNextRecurrence(sql: Sql, taskId: string, actorId: string | null): Promise<string | null> {
  const [t] = await sql`select *, to_char(due_time,'HH24:MI') as due_time_s from tasks where id = ${taskId} for update`;
  if (!t || !t.recurrence_rule || t.recurrence_stopped || t.deleted_at || !t.due_date) return null;
  const root = t.recurrence_source_id ?? t.id;
  // 대표 12/24 '마감 연장해도 반복 주기가 밀리지 않게': 이 회차를 연장했으면 연장 전 원래 마감(첫 연장 기록의 from_date)을 기준으로 다음 회차 — 연장은 그 회차만
  const base = await recurrenceBase(sql, taskId);
  const next = nextDate(t.recurrence_rule, base, base);
  if (!next) {
    await sql`update tasks set recurrence_stopped = true where id = ${taskId}`;
    return null;
  }
  // 같은 회차 확인도 각 회차의 원래 마감 기준(연장해 날짜가 겹친 회차·자기 자신을 다음 회차로 잘못 보지 않게)
  const exists = await sql`select t.id from tasks t where (t.recurrence_source_id = ${root} or t.id = ${root}) and t.deleted_at is null and ${RECUR_BASE_SQL(sql, 't')} = ${next}`;
  if (exists.length) {
    await sql`update tasks set recurrence_stopped = true where id = ${taskId}`;
    return null;
  }
  const offset = t.start_date ? Math.max(0, Math.round((Date.parse(base) - Date.parse(t.start_date)) / 86400000)) : null;
  const [n] = await sql<{ id: string }[]>`
    insert into tasks (project_id, parent_id, org_unit_id, brand_id, title, description, status, priority, assignee_id,
      start_date, due_date, due_time, tags, approval_required, recurrence_rule, recurrence_source_id, created_by, sort_order, complete_rule, team_id, space, cal_minutes,
      requested_by, review_required)
    values (${t.project_id}, ${t.parent_id}, ${t.org_unit_id}, ${t.brand_id}, ${t.title}, ${t.description}, 'todo', ${t.priority},
      ${t.assignee_id}, ${offset === null ? null : addDays(next, -offset)}, ${next}, ${t.due_time_s}, ${t.tags}, ${t.approval_required},
      ${t.recurrence_rule}, ${root}, ${t.created_by}, extract(epoch from now()), ${t.complete_rule ?? 'primary'}, ${t.team_id ?? null}, ${t.space ?? null}, ${t.cal_minutes ?? null},
      ${t.requested_by ?? null}, ${!!t.review_required}) -- #285 다음 회차도 같은 부서·팀·공간 · 12/18 캘린더 블록 길이도 · 12/22 같은 요청자·검토 필수(다음 회차에서 검토가 빠지지 않게)
    returning id`;
  await sql`insert into task_collaborators (task_id, user_id) select ${n.id}, user_id from task_collaborators where task_id = ${taskId}`;
  await sql`insert into task_assignees (task_id, user_id, added_by) select ${n.id}, user_id, added_by from task_assignees where task_id = ${taskId} and user_id is distinct from ${t.assignee_id} on conflict do nothing`; // #475 다음 회차도 같은 공동 담당
  await sql`insert into task_checklist_items (task_id, text, sort) select ${n.id}, text, sort from task_checklist_items where task_id = ${taskId}`;
  await sql`update tasks set recurrence_stopped = true where id = ${taskId}`;
  await activity(sql, 'task', n.id, actorId, 'recurring_created', { from: taskId, dueDate: next });
  await notify(sql, { userIds: [t.assignee_id, ...(await coIds(sql, n.id))], type: 'recurring_created', title: `반복 업무 생성: ${t.title}`,
    body: `다음 회차 마감 ${next}`, link: `/tasks/${n.id}`, entityType: 'task', entityId: n.id, actorId: null,
    dedupeKey: `recur:${root}:${next}` });
  return n.id;
}

/** 대표 지시(2026-10-15): 업무를 지우면 그 업무의 "업무 시간" 블록도 숨긴다(되살리면 함께 복원). "업무에도 추가"로 연결된 일반 일정은 일정이 주인이라 두고, 연결 업무가 없는 것으로 보인다 */
export async function hideTaskBlocks(tx: Sql, taskIds: string[]) {
  if (!taskIds.length) return;
  await tx`update events e set deleted_at = now(), hidden_by_task = coalesce(e.task_id, (select et.task_id from event_tasks et where et.event_id = e.id and et.role = 'block' and et.task_id = any(${taskIds}::uuid[]) limit 1)), updated_at = now(), version = version + 1
    where e.kind = 'task_block' and e.deleted_at is null
      and (e.task_id = any(${taskIds}::uuid[]) or exists (select 1 from event_tasks et where et.event_id = e.id and et.role = 'block' and et.task_id = any(${taskIds}::uuid[])))`;
}
export async function unhideTaskBlocks(tx: Sql, taskIds: string[]) {
  if (!taskIds.length) return;
  await tx`update events set deleted_at = null, hidden_by_task = null, updated_at = now(), version = version + 1 where hidden_by_task = any(${taskIds}::uuid[])`;
}

export async function deleteTask(u: SessionUser, id: string, reason?: string | null) {
  const sql = db();
  const { perms } = await loadTaskForUser(u, id, sql);
  if (!perms.delete) throw forbidden('삭제 권한이 없습니다 (작성자 또는 관리자)');
  const why = String(reason ?? '').trim().slice(0, 300) || null; // #1142: 삭제 창의 공통 '사유(선택)'
  const notice = await sql.begin(async (tx) => {
    const gone = await tx<{ id: string }[]>`update tasks set deleted_at = now(), updated_at = now(), version = version + 1 where id = ${id} or parent_id = ${id} returning id`;
    await hideTaskBlocks(tx, gone.map((g) => g.id));
    await activity(tx, 'task', id, u.id, 'deleted', why ? { reason: why } : {});
    await syncReviewTask(tx, id, u.id);
    // #1142·#1143: 업무 쪽은 공통 [삭제]만 — 출처가 공고면 서버가 공고를 '미참여(업무에서 삭제)'로 영업 DB 에 남김(되살리면 이전 상태로)
    return (await import('./sales/bidSkip')).bidTaskDeleted(tx as unknown as typeof sql, u, id, why);
  });
  return { ok: true, ...(notice ? { notice } : {}) };
}

/** V6 11번 휴지통: 삭제 후 30일까지, 삭제 권한이 있었던 사람(만든 사람·요청자·관리자)에게 보임 */
export async function listTrash(u: SessionUser) {
  const sql = db();
  const units = await accessibleUnitIds(u, sql);
  return sql`select t.id, t.title, t.deleted_at, t.due_date, t.assignee_id, a.name as assignee_name, t.parent_id
    from tasks t left join users a on a.id = t.assignee_id
    where t.deleted_at > now() - interval '30 days' and t.parent_id is null and t.purged_at is null
      and (t.created_by = ${u.id} or t.requested_by = ${u.id} or ${atLeast(u, 'admin')})
      and ${units === null ? sql`true` : sql`t.org_unit_id = any(${units}::uuid[])`}
    order by t.deleted_at desc limit 200`;
}
/** 되살리기: 같은 때 함께 지운 하위 업무도 */
export async function restoreTask(u: SessionUser, id: string) {
  const sql = db();
  const [t] = await sql<{ id: string; deleted_at: Date | null; created_by: string; requested_by: string | null; org_unit_id: string }[]>`
    select id, deleted_at, created_by, requested_by, org_unit_id from tasks where id = ${id} and purged_at is null`;
  if (!t || !t.deleted_at) throw notFound('휴지통에 없는 업무입니다');
  await assertUnitAccess(u, t.org_unit_id, sql);
  if (!(t.created_by === u.id || t.requested_by === u.id || atLeast(u, 'admin'))) throw forbidden('만든 사람·요청자·관리자만 되살릴 수 있습니다');
  if (Date.now() - t.deleted_at.getTime() > 30 * 86400000) throw badRequest('30일이 지나 되살릴 수 없습니다');
  const backIds = await sql.begin(async (tx) => {
    const back = await tx<{ id: string }[]>`update tasks set deleted_at = null, updated_at = now(), version = version + 1 where id = ${id} or (parent_id = ${id} and deleted_at = ${t.deleted_at}) returning id`;
    await unhideTaskBlocks(tx, back.map((b) => b.id));
    await activity(tx, 'task', id, u.id, 'restored');
    await syncReviewTask(tx, id, u.id);
    return back.map((b) => b.id);
  });
  // 361차 #977: 업무와 함께 지웠던 연결 일정도 되살림(외부 캘린더 반영은 라우트가 calendars 로)
  const ev = await (await import('./taskEventDelete')).restoreTaskEvents(u, backIds).catch(() => ({ restored: 0, calendars: [] as string[] }));
  // #1142: 이 업무 때문에 '미참여'가 된 공고는 이전 상태로(넘긴 공고면 '입찰 진행')
  const noticesBack = await (await import('./sales/bidSkip')).bidTasksRestored(sql, u, backIds).catch(() => 0);
  return { ok: true, eventsRestored: ev.restored, calendars: ev.calendars, ...(noticesBack ? { noticesBack } : {}) };
}

// ---- 댓글 ----
export async function addComment(u: SessionUser, taskId: string, text: string, replyTo: string | null = null) {
  const sql = db();
  const { task } = await loadTaskForUser(u, taskId, sql);
  const body = text.trim();
  if (!body) throw badRequest('내용을 입력하세요');
  // V13 8번: 답글은 1단계 — 답글에 답하면 같은 스레드(원 댓글)에 붙는다
  let parent: { id: string; author_id: string } | null = null;
  const { batchMateIds, batchMatePeople } = await import('./taskBatch');
  const mateIds = await batchMateIds(sql, taskId); // #794 '각자 1건씩' 묶음: 댓글은 같이 받은 업무와 한 흐름
  if (replyTo) {
    const [p] = await sql<{ id: string; parent_id: string | null; author_id: string }[]>`select id, parent_id, author_id from comments where id = ${replyTo} and task_id = any(${[taskId, ...mateIds]}::uuid[])`;
    if (!p) throw notFound('댓글이 없습니다');
    parent = p.parent_id ? (await sql<{ id: string; author_id: string }[]>`select id, author_id from comments where id = ${p.parent_id}`)[0] : p;
  }
  // 멘션: @[이름](uuid) 형식 · 300차 #851 '@전체' = 이 업무를 볼 수 있는 사람 모두(나 빼고)
  const mentionIds = [...body.matchAll(/@\[[^\]]{1,50}\]\(([0-9a-f-]{36})\)/g)].map((m) => m[1]);
  if (/(^|\s)@전체(?=\s|$|[.,!?])/.test(body)) mentionIds.push(...(await mentionableUsers(u, taskId)).map((x) => x.id).filter((x) => x !== u.id));
  return sql.begin(async (tx) => {
    const validMentions = mentionIds.length
      ? (await tx<{ id: string }[]>`select id from users where id = any(${mentionIds}::uuid[]) and status = 'active'`).map((r) => r.id)
      : [];
    const [c] = await tx<{ id: string; created_at: Date }[]>`
      insert into comments (task_id, author_id, body, mentions, parent_id) values (${taskId}, ${u.id}, ${body}, ${validMentions}, ${parent?.id ?? null})
      returning id, created_at`;
    const [t] = await tx<{ title: string }[]>`select title from tasks where id = ${taskId}`;
    const preview = body.replace(/@\[([^\]]+)\]\([0-9a-f-]{36}\)/g, '@$1').slice(0, 120);
    // 멘션된 사람이 그 업무를 볼 수 없으면 협업자로 추가하지 않고 알림도 보내지 않는다 (권한 우회 방지)
    // #794 같이 받은 업무의 담당·공동 담당은 자기 업무로 연결(그 업무에서도 이 댓글이 보임)
    const mates = mateIds.length ? await batchMatePeople(tx, taskId) : new Map<string, string>();
    const visibleMentions: string[] = [];
    const mentionAt = new Map<string, string>();
    for (const m of validMentions) {
      const [mu] = await tx`select id, email, name, role, status, timezone, tenant, is_demo as "isDemo" from users where id = ${m}`;
      const { taskPerms } = await import('./access');
      const p = await taskPerms({ ...(mu as any), sessionId: '' }, task, tx);
      if (mates.has(m)) { visibleMentions.push(m); mentionAt.set(m, mates.get(m)!); } else if (p.view) { visibleMentions.push(m); mentionAt.set(m, taskId); }
    }
    for (const at of new Set(mentionAt.values())) {
      await notify(tx, { userIds: visibleMentions.filter((m) => mentionAt.get(m) === at), type: 'mention', title: `${u.name}님이 댓글에서 회원님을 언급했습니다`, body: `${t.title}: ${preview}`,
        link: `/tasks/${at}#c-${c.id}`, entityType: 'task', entityId: at, actorId: u.id, dedupeKey: `mention:${c.id}` });
    }
    // V13 8번 알림 대상 — 새 댓글: 담당·요청·만든 사람·협업자·이 업무에 댓글 단 사람 / 답글: 원 댓글 작성자 + 그 스레드 참여자. 멘션된 사람은 멘션 알림 1건만
    let followers: string[];
    if (parent) {
      followers = [parent.author_id, ...(await tx<{ author_id: string }[]>`select distinct author_id from comments where parent_id = ${parent.id} and deleted_at is null`).map((r) => r.author_id)];
    } else {
      const commenters = (await tx<{ author_id: string }[]>`select distinct author_id from comments where task_id = any(${[taskId, ...mateIds]}::uuid[]) and deleted_at is null`).map((r) => r.author_id);
      followers = [task.assignee_id, task.requested_by, task.created_by, ...(await coIds(tx, taskId)), ...(await collabIds(tx, taskId)), ...commenters, ...mates.keys()].filter((x): x is string => !!x);
    }
    followers = [...new Set(followers.filter((x): x is string => !!x && x !== u.id && !visibleMentions.includes(x)))];
    // 업무를 더는 볼 수 없게 된 사람(예: 예전에 댓글 단 사람)에게는 보내지 않는다. #794 같이 받은 업무 담당은 자기 업무로 알림
    const { taskPerms } = await import('./access');
    const at = new Map<string, string>();
    for (const f of followers) {
      const [fu] = await tx`select id, email, name, role, status, timezone, tenant, is_demo as "isDemo" from users where id = ${f} and status = 'active'`;
      if (!fu) continue;
      if (mates.has(f)) at.set(f, mates.get(f)!);
      else if ((await taskPerms({ ...(fu as any), sessionId: '' }, task, tx)).view) at.set(f, taskId);
    }
    // 대표(10/17): 같은 업무의 댓글 알림을 아직 안 읽었으면 새 알림(푸시)을 보내지 않고, 그 안 읽은 알림만 최신 댓글로 바꿔 둔다.
    // 읽은 뒤에 달린 댓글부터 다시 알림. (멘션은 따로 늘 보냄)
    const send: string[] = [];
    for (const tid of new Set(at.values())) {
      const canSee = [...at].filter(([, x]) => x === tid).map(([uid]) => uid);
      const pending = await tx<{ id: string; user_id: string }[]>`select id, user_id from notifications
        where user_id = any(${canSee}::uuid[]) and type = 'comment' and entity_type = 'task' and entity_id = ${tid} and read_at is null`;
      const waiting = new Set(pending.map((r) => r.user_id));
      for (const r of pending) {
        // 로컬 10/20: 같은 업무 알림 1개로 갱신 — "새 댓글 n개"
        await tx`update notifications set count = count + 1, title = ${`새 댓글 `} || (count + 1)::text || ${`개: ${t.title}`}, body = ${`${u.name}: ${preview}`}, link = ${`/tasks/${tid}#c-${c.id}`}, actor_id = ${u.id}, created_at = now(), meta = meta || ${tx.json({ kind: 'comment', commentId: c.id })} where id = ${r.id}`;
      }
      const fresh = canSee.filter((x) => !waiting.has(x));
      send.push(...fresh);
      await notify(tx, { userIds: fresh, type: 'comment', title: parent ? `답글: ${t.title}` : `새 댓글: ${t.title}`, body: `${u.name}: ${preview}`,
        link: `/tasks/${tid}#c-${c.id}`, entityType: 'task', entityId: tid, actorId: u.id, dedupeKey: `comment:${c.id}`, meta: { kind: 'comment', commentId: c.id } });
    }
    return { id: c.id, createdAt: c.created_at, mentions: visibleMentions, parentId: parent?.id ?? null, notified: send };
  });
}

export async function getProjectOrThrow(u: SessionUser, projectId: string) {
  const sql = db();
  const [p]: any[] = await sql`select p.*, o.name as org_unit_name, ou.name as owner_name from projects p
    join org_units o on o.id = p.org_unit_id left join users ou on ou.id = p.owner_id where p.id = ${projectId}`;
  if (!p) throw notFound('프로젝트가 없습니다');
  const units = await accessibleUnitIds(u, sql);
  if (units !== null && !units.includes(p.org_unit_id)) {
    // 프로젝트 소속 밖이라도 배정된 업무가 있으면 프로젝트 이름은 볼 수 있다
    const mine = await sql`select 1 from tasks t where t.project_id = ${projectId} and t.deleted_at is null and ${taskVisibleSql(sql, u, units)} limit 1`;
    if (!mine.length) throw notFound('프로젝트가 없습니다');
    return { ...p, limited: true };
  }
  return { ...p, limited: false };
}

/** 멘션 대상: 요청자가 볼 수 있는 사용자 중 이 업무를 볼 수 있는 사람만 (서버 권한 기준) */
export async function mentionableUsers(u: SessionUser, taskId: string) {
  const sql = db();
  const { task } = await loadTaskForUser(u, taskId, sql);
  const { directory } = await import('./admin');
  const { taskPerms } = await import('./access');
  const dir = await directory(u, sql);
  const out: { id: string; name: string; title: string | null }[] = [];
  const mates = await (await import('./taskBatch')).batchMatePeople(sql, taskId); // #794 같이 받은 업무 담당도 이 댓글 흐름을 봄
  for (const cand of dir.users as any[]) {
    const p = mates.has(cand.id) ? { view: true } : await taskPerms({ id: cand.id, email: cand.email, name: cand.name, role: cand.role, status: 'active', timezone: 'Asia/Seoul', sessionId: '', tenant: tenantOf(u) }, task, sql);
    if (p.view) out.push({ id: cand.id, name: cand.name, title: cand.title });
  }
  // 같이 받은 업무 담당이 내 사람 목록(소속) 밖이어도 이 묶음 댓글에서는 부를 수 있게(이름은 묶음 칸에 이미 보임)
  const extra = [...mates.keys()].filter((x) => !out.some((o) => o.id === x));
  if (extra.length) out.push(...await sql<{ id: string; name: string; title: string | null }[]>`select id, name, title from users where id = any(${extra}::uuid[]) and status = 'active' and tenant = ${tenantOf(u)} order by name`);
  return out;
}

async function checkSection(sql: Sql, sectionId: string, projectId: string | null) {
  const [s] = await sql<{ project_id: string }[]>`select project_id from project_sections where id = ${sectionId}`;
  if (!s || s.project_id !== projectId) throw badRequest('이 프로젝트의 섹션이 아닙니다');
  return sectionId;
}

/** B-2 담당자 확인: 새로 배정됨 묶음에서 빼낸다 (담당자 본인만) */
export async function ackTask(u: SessionUser, id: string) {
  const sql = db();
  const { task } = await loadTaskForUser(u, id, sql);
  if (task.assignee_id !== u.id) { // #475 공동 담당은 자기 줄에 확인 표시
    const [r] = await sql`update task_assignees set acked_at = coalesce(acked_at, now()) where task_id = ${id} and user_id = ${u.id} returning 1`;
    if (!r) throw forbidden('담당자만 확인할 수 있습니다');
    return { ok: true };
  }
  await markAcked(u, id);
  return { ok: true };
}
/** V12 6번 "확인 완료": 담당자가 업무를 열거나 [확인]을 누르면 한 번만 기록하고 요청자(없으면 만든 사람)에게 알림 */
export async function markAcked(u: SessionUser, id: string) {
  const sql = db();
  const [t] = await sql<{ title: string; requested_by: string | null; created_by: string }[]>`update tasks set assignee_ack_at = now()
    where id = ${id} and assignee_id = ${u.id} and assignee_ack_at is null and deleted_at is null returning title, requested_by, created_by`;
  if (!t) return false;
  // 2026-10-15 대표: "확인함"은 알림으로 보내지 않고 목록·상세의 "확인함" 표시로만
  return true;
}

async function checkLine(sql: Sql, lineId: string) {
  const [l] = await sql<{ active: boolean }[]>`select active from approval_lines where id = ${lineId}`;
  if (!l || !l.active) throw badRequest('사용할 수 없는 결재선입니다');
}

// ---- B-13 후속 업무 · 복제 · 중복 통합 ----
export async function followUpTask(u: SessionUser, id: string, title?: string) {
  const sql = db();
  const { perms } = await loadTaskForUser(u, id, sql);
  if (!perms.edit) throw forbidden();
  const [t] = await sql`select project_id, section_id, org_unit_id, brand_id, title, assignee_id, priority from tasks where id = ${id}`;
  const r = await createTask(u, { title: title?.trim() || `[후속] ${t.title}`, projectId: t.project_id, sectionId: t.section_id, orgUnitId: t.org_unit_id,
    brandId: t.brand_id, assigneeId: t.assignee_id, priority: t.priority, dependsOn: [id], description: `후속 업무 — 원 업무: ${t.title}` });
  await activity(sql, 'task', id, u.id, 'follow_up_created', { followUp: r.id });
  return r;
}

export async function duplicateTask(u: SessionUser, id: string, withSubtasks = true) {
  const sql = db();
  await loadTaskForUser(u, id, sql);
  const [t] = await sql`select *, to_char(due_time,'HH24:MI') as due_time_s from tasks where id = ${id}`;
  const cl = await sql<{ text: string }[]>`select text from task_checklist_items where task_id = ${id} order by sort`;
  const collab = (await sql<{ user_id: string }[]>`select user_id from task_collaborators where task_id = ${id}`).map((r) => r.user_id);
  const r = await createTask(u, { title: `${t.title} (복제)`, description: t.description, projectId: t.project_id, sectionId: t.section_id, orgUnitId: t.org_unit_id,
    brandId: t.brand_id, assigneeId: t.assignee_id, priority: t.priority, startDate: t.start_date, dueDate: t.due_date, dueTime: t.due_time_s, tags: t.tags,
    approvalRequired: t.approval_required, taskType: t.task_type, photoRequired: t.photo_required, approvalLineId: t.approval_line_id, estimateMinutes: t.estimate_minutes,
    collaboratorIds: collab, checklist: cl.map((c) => c.text), coAssigneeIds: await coIds(sql, id), completeRule: t.complete_rule });
  if (withSubtasks) {
    const subs = await sql<{ title: string; assignee_id: string | null; due_date: string | null }[]>`select title, assignee_id, due_date from tasks where parent_id = ${id} and deleted_at is null order by sort_order`;
    for (const s of subs) await createTask(u, { title: s.title, parentId: r.id, assigneeId: s.assignee_id, dueDate: s.due_date, approvalRequired: false });
  }
  await sql`insert into task_field_values (task_id, field_id, value) select ${r.id}, field_id, value from task_field_values where task_id = ${id}`;
  return r;
}

/** 중복 업무 통합: 원본(id)의 댓글·첨부·협업자·하위 업무를 대상(intoId)으로 옮기고 원본은 삭제 처리 */
export async function mergeTask(u: SessionUser, id: string, intoId: string) {
  if (id === intoId) throw badRequest('같은 업무로는 통합할 수 없습니다');
  const sql = db();
  return sql.begin(async (tx) => {
    const a = await loadTaskForUser(u, id, tx);
    const b = await loadTaskForUser(u, intoId, tx);
    // 327차(로컬 11/02 8 — 대표 지시로 같은 이름 업무를 합치는데 요청자가 다른 사람인 건은 대표 계정이 403): 중복 통합은 관리자도 할 수 있다.
    // '담당자 변경·삭제 = 요청자만'(V14 50)의 예외는 통합에만 — 원본 내용(댓글·첨부·하위·공동 담당)은 대상 업무에 남고 활동 기록이 남는다
    const admin = atLeast(u, 'admin');
    if (!(a.perms.delete || admin) || !(b.perms.edit || admin)) throw forbidden('통합하려면 원본 삭제 권한과 대상 수정 권한이 필요합니다(요청자 또는 관리자)');
    const [src] = await tx<{ title: string; assignee_id: string | null; status: string; completed_at: Date | null; assignee_ack_at: Date | null }[]>`select title, assignee_id, status, completed_at, assignee_ack_at from tasks where id = ${id}`;
    const [dst] = await tx`select title from tasks where id = ${intoId}`;
    await tx`update comments set task_id = ${intoId} where task_id = ${id}`;
    await (await import('./attachMove')).moveAttachmentsDedupe(tx as unknown as Sql, [id], intoId); // 332차: 같은 파일은 하나만
    await tx`update tasks set parent_id = ${intoId} where parent_id = ${id} and deleted_at is null`;
    await tx`insert into task_collaborators (task_id, user_id) select ${intoId}, user_id from task_collaborators where task_id = ${id} on conflict do nothing`;
    await tx`insert into task_assignees (task_id, user_id, added_by) select ${intoId}, user_id, ${u.id} from task_assignees where task_id = ${id}
      and user_id is distinct from (select assignee_id from tasks where id = ${intoId}) on conflict do nothing`; // #475 공동 담당도 대상 업무로
    // 327차(로컬 11/02 8·9 — 대표 '같은 이름 업무를 공동 업무로 합치기'): 원본의 담당자도 대상 업무의 함께 담당으로(원본을 끝냈으면 내 몫 완료) — 담당이 서로 다른 중복 업무를 합치면 공동 업무가 된다
    if (src.assignee_id) await tx`insert into task_assignees (task_id, user_id, added_by, acked_at, done_at) select ${intoId}, ${src.assignee_id}, ${u.id}, ${src.assignee_ack_at}, ${src.status === 'done' ? src.completed_at ?? new Date() : null}
      where ${src.assignee_id} is distinct from (select assignee_id from tasks where id = ${intoId}) on conflict (task_id, user_id) do nothing`;
    await tx`insert into comments (task_id, author_id, body) values (${intoId}, ${u.id}, ${`[중복 통합] '${src.title}' 업무를 이 업무로 통합했습니다${admin && !a.perms.delete ? ' (관리자 통합)' : ''}`})`;
    await tx`update tasks set deleted_at = now(), version = version + 1, updated_at = now() where id = ${id}`;
    await hideTaskBlocks(tx, [id]);
    await activity(tx, 'task', id, u.id, 'merged_into', { into: intoId, title: dst.title });
    await activity(tx, 'task', intoId, u.id, 'merged_from', { from: id, title: src.title });
    return { id: intoId };
  });
}

/**
 * WORKIN_V3 직접 순서: 화면에 보이는 순서대로 id 목록을 받아 sort_order 를 다시 매긴다(모든 화면 공통 순서).
 * 볼 수 있고 수정할 수 있는 업무만 바꾼다(나머지는 조용히 건너뜀).
 */
export async function reorderTasks(u: SessionUser, ids: string[]) {
  const sql = db();
  const units = await accessibleUnitIds(u, sql);
  const ok = await sql<{ id: string }[]>`select t.id from tasks t where t.id = any(${ids}::uuid[]) and t.deleted_at is null and ${taskVisibleSql(sql, u, units)}`;
  const allowed = new Set<string>();
  for (const r of ok) { const { perms } = await loadTaskForUser(u, r.id, sql).catch(() => ({ perms: { edit: false } as any })); if (perms.edit) allowed.add(r.id); }
  const rows = ids.map((id, i) => ({ id, i })).filter((x) => allowed.has(x.id));
  if (rows.length) {
    await sql`update tasks t set sort_order = v.ord from (select unnest(${rows.map((r) => r.id)}::uuid[]) as id, unnest(${rows.map((r) => r.i)}::float8[]) as ord) v where t.id = v.id`;
  }
  return { updated: rows.length };
}

// ---------------- V14 1번 담당자 재배정 권한 ----------------
/** 재배정 가능: 메뉴 권한 "업무 담당자 재배정" 또는 (내가 요청자 + "요청자는 자기 업무 재배정 가능") */
export async function canReassign(u: SessionUser, t: { requested_by?: string | null; created_by?: string | null; team_id?: string | null }, _sql: Sql = db()) {
  // V14 50(대표 결정): 담당자 변경은 요청자(없으면 만든 사람)만 — 대표·관리자·팀장도 예외 없음. 담당자는 "넘기기 요청"
  return (t.requested_by ?? t.created_by ?? null) === u.id;
}
async function notifyReassign(tx: Sql, u: SessionUser, p: { id: string; title: string; from: string; to: string | null; requestedBy: string | null; version: number }) {
  const names = await tx<{ id: string; name: string }[]>`select id, name from users where id = any(${[p.from, p.to].filter(Boolean) as string[]}::uuid[])`;
  const nm = (id: string | null) => (id ? names.find((x) => x.id === id)?.name ?? '' : '없음');
  const body = `${nm(p.from)} → ${nm(p.to)} (${u.name})`;
  await notify(tx, { userIds: [p.from, p.requestedBy], type: 'task_assigned', title: `담당자 변경: ${p.title}`, body, link: `/tasks/${p.id}`,
    entityType: 'task', entityId: p.id, actorId: u.id, dedupeKey: `reassign:${p.id}:${p.version}` });
}
export const handoffInput = z.object({ toUserId: zUuid, note: z.string().trim().max(500).optional() });
/** 담당자 본인 → 요청자에게 "넘기기 요청" */
export async function requestHandoff(u: SessionUser, taskId: string, i: z.infer<typeof handoffInput>) {
  const sql = db();
  const { task } = await loadTaskForUser(u, taskId, sql);
  const [cur] = await sql<{ title: string; assignee_id: string | null; requested_by: string | null; created_by: string; org_unit_id: string }[]>`
    select title, assignee_id, requested_by, created_by, org_unit_id from tasks where id = ${task.id}`;
  if (cur.assignee_id !== u.id) throw forbidden('담당자 본인만 넘기기를 요청할 수 있습니다');
  const { menuLevel } = await import('./menuPerms');
  if ((await menuLevel(u, 'reassign_handoff', sql)) !== 'use') throw forbidden('넘기기 기능이 꺼져 있습니다 — 대표가 메뉴 권한에서 켤 수 있습니다');
  if (i.toUserId === u.id) throw badRequest('다른 사람을 고르세요');
  await validateRefs(sql, u, { assigneeId: i.toUserId } as TaskInput, cur.org_unit_id);
  await sql`update task_handoffs set status = 'cancelled' where task_id = ${task.id} and status = 'pending'`;
  const [h] = await sql<{ id: string }[]>`insert into task_handoffs (task_id, from_user, to_user, note) values (${task.id}, ${u.id}, ${i.toUserId}, ${i.note ?? null}) returning id`;
  const [to] = await sql<{ name: string }[]>`select name from users where id = ${i.toUserId}`;
  await activity(sql, 'task', task.id, u.id, 'handoff_requested', { to: to?.name, note: i.note ?? null });
  await notify(sql, { userIds: [cur.requested_by ?? cur.created_by], type: 'review_requested', title: `담당 넘기기 요청: ${cur.title}`,
    body: `${u.name} → ${to?.name ?? ''}${i.note ? ` · ${i.note}` : ''}`, link: `/tasks/${task.id}`, entityType: 'task', entityId: task.id, actorId: u.id, dedupeKey: `handoff:${h.id}` });
  return { id: h.id };
}
/** 요청자(또는 재배정 권한자)가 넘기기 요청을 승인·거절 */
export async function decideHandoff(u: SessionUser, taskId: string, handoffId: string, approve: boolean) {
  const sql = db();
  const { task } = await loadTaskForUser(u, taskId, sql);
  const [h] = await sql<{ id: string; from_user: string; to_user: string; status: string }[]>`select id, from_user, to_user, status from task_handoffs where id = ${handoffId} and task_id = ${task.id}`;
  if (!h) throw notFound('요청이 없습니다');
  if (h.status !== 'pending') throw conflict('이미 처리된 요청입니다');
  const [cur] = await sql<{ title: string; assignee_id: string | null; requested_by: string | null; created_by: string; version: number }[]>`
    select title, assignee_id, requested_by, created_by, version from tasks where id = ${task.id}`;
  const decider = (cur.requested_by ?? cur.created_by) === u.id || (await canReassign(u, cur, sql));
  if (!decider) throw forbidden('요청자만 승인할 수 있습니다');
  return sql.begin(async (tx) => {
    await tx`update task_handoffs set status = ${approve ? 'approved' : 'rejected'}, decided_by = ${u.id}, decided_at = now() where id = ${h.id}`;
    if (!approve) {
      await activity(tx as unknown as Sql, 'task', task.id, u.id, 'handoff_rejected', {});
      await notify(tx as unknown as Sql, { userIds: [h.from_user], type: 'review_result', title: `넘기기 요청 거절: ${cur.title}`, body: `${u.name}님이 거절했습니다`,
        link: `/tasks/${task.id}`, entityType: 'task', entityId: task.id, actorId: u.id, dedupeKey: `handoff_done:${h.id}` });
      return { ok: true, approved: false };
    }
    if (cur.assignee_id !== h.from_user) throw conflict('그사이 담당자가 바뀌었습니다');
    const [upd] = await tx<{ version: number }[]>`update tasks set assignee_id = ${h.to_user}, assignee_ack_at = null, updated_at = now(), version = version + 1 where id = ${task.id} returning version`;
    await activity(tx as unknown as Sql, 'task', task.id, u.id, 'reassigned', { assigneeId: { from: h.from_user, to: h.to_user }, handoff: true });
    await notify(tx as unknown as Sql, { userIds: [h.to_user], type: 'task_assigned', title: `업무 배정: ${cur.title}`, body: `${u.name}님이 넘기기 요청을 승인했습니다`,
      link: `/tasks/${task.id}`, entityType: 'task', entityId: task.id, actorId: u.id, dedupeKey: `assign:${task.id}:${h.to_user}:${upd.version}` });
    await notifyReassign(tx as unknown as Sql, u, { id: task.id, title: cur.title, from: h.from_user, to: h.to_user, requestedBy: cur.requested_by, version: upd.version });
    return { ok: true, approved: true };
  });
}

/** V14 8번: 이 팀에 업무를 배정할 수 있나 — 팀원(팀 업무 조회 이상)·대표/본사 관리자·"다른 팀 업무" 편집 권한 */
async function assertTeamAssign(u: SessionUser, teamId: string, sql: Sql = db()) {
  const [t] = await sql<{ id: string }[]>`select id from teams where id = ${teamId} and tenant = ${tenantOf(u)} and not archived`;
  if (!t) throw badRequest('팀이 없습니다');
  await (await import('./deptGroup')).assertTaskTeam(sql, tenantOf(u), teamId); // #193 '부서는 묶음만': 업무는 팀에
  if (!(await canAssignTeam(u, teamId, sql))) throw forbidden('이 팀에 업무를 배정할 권한이 없습니다');
}
/** 이 팀에 업무를 넣을 수 있는지(팀 업무 편집 권한, 또는 팀원이면서 조회 이상) — 다른 회사·보관한 팀은 false */
async function canAssignTeam(u: SessionUser, teamId: string, sql: Sql = db()) {
  if (!(await sql`select 1 from teams where id = ${teamId} and tenant = ${tenantOf(u)} and not archived`).length) return false;
  if (await (await import('./deptGroup')).isGroupUnit(sql, tenantOf(u), teamId)) return false; // #193 '부서는 묶음만': 자동으로 고를 때 묶음 부서는 건너뜀
  const lv = await teamTaskLevel(u, teamId, sql);
  const member = (await sql`select 1 from team_members where team_id = ${teamId} and user_id = ${u.id}`).length > 0;
  return lv === 'edit' || (member && lv !== 'none');
}


// ---------------- V32 4 마감 연장 ----------------
const dstr = (d: unknown) => (d instanceof Date ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d) : String(d ?? '').slice(0, 10));
// 378차(대표 11/06 '마감연장할 때 날짜만 고르고 시간선택하는건 없다'): 시각도(없으면 지금 시각 그대로, null = 시각 없음)
export const extendInput = z.object({ toDate: zDate, toTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '시각은 HH:MM').nullable().optional(), reason: z.string().trim().min(1, '연장 사유를 적어 주세요').max(300) });
/** 요청자(없으면 만든 사람)·365차 #988 대표·부서장·팀장 = 바로 연장(사유 기록·요청자·담당자 알림)
 *  378차(대표 11/06 "담당자 승인을 기다리다 딜레이 … 담당자가 마감연장을 할 수 있도록 · 단 사유를 남기면 지시자와 담당자가 업무에서 확인"):
 *  담당자·함께 담당도 승인 없이 바로 연장(뒤로만 — 앞당기기는 마감일 칸에서) — 사유 필수, 요청자·다른 담당에게 알림, 업무 상세 '마감 연장 기록'에 남음.
 *  시각(toTime)도 함께 — 안 보내면 지금 시각 그대로, null 이면 시각 없음(종일) */
export async function requestExtension(u: SessionUser, taskId: string, i: z.infer<typeof extendInput>, opt: { quiet?: boolean } = {}) {
  const sql = db();
  const { task, perms } = await loadTaskForUser(u, taskId, sql);
  const [cur] = await sql<{ title: string; status: string; assignee_id: string | null; requested_by: string | null; created_by: string; due_date: string | null; due_time: string | null; review_required: boolean }[]>`
    select title, status, assignee_id, requested_by, created_by, review_required, to_char(due_date, 'YYYY-MM-DD') due_date, to_char(due_time, 'HH24:MI') due_time from tasks where id = ${task.id}`;
  if (!cur.due_date) throw badRequest('마감일이 없는 업무입니다 — 마감일을 먼저 정하세요');
  if (cur.status === 'done') throw badRequest('완료된 업무입니다');
  const boss = cur.requested_by ?? cur.created_by;
  const assignee = cur.assignee_id === u.id || (await isCoAssignee(sql, task.id, u.id));
  const direct = boss === u.id ? '요청자' : perms.dueNow ?? (assignee ? '담당자' : null);
  if (!direct) throw forbidden('마감 연장은 담당자·함께 담당·요청자·대표·부서장·팀장만 할 수 있습니다');
  const toTime = i.toTime === undefined ? cur.due_time : i.toTime;
  const at = (d: string, t: string | null) => `${d} ${t ?? '24:00'}`; // 시각 없음 = 그날 끝
  if (at(i.toDate, toTime) === at(cur.due_date, cur.due_time)) throw badRequest('지금 마감과 같은 날짜·시각입니다');
  const later = at(i.toDate, toTime) > at(cur.due_date, cur.due_time);
  // 12/22 검수 P1: 검토 필수 업무의 담당자(팀장·부서장이라도)는 마감을 앞당길 수 없음 — '마감 지남 → 직접 완료' 우회 방지
  if (!later && assignee && boss !== u.id && cur.review_required && !atLeast(u, 'admin')) throw forbidden('검토 필수 업무의 마감은 담당자가 앞당길 수 없어요 — 요청자에게 말씀해 주세요');
  if (direct === '담당자' && !later) throw badRequest('지금 마감보다 뒤 날짜·시각을 고르세요 — 앞당기기는 마감일 칸에서 바꿀 수 있습니다');
  await updateTask(u, task.id, { dueDate: i.toDate, dueTime: toTime }, { dueNow: direct !== '요청자' && direct !== '담당자', extend: direct === '담당자' });
  const when = (d: string, t: string | null) => `${md(d)}${t ? ` ${t}` : ''}`;
  const extId = await sql.begin(async (tx) => {
    await tx`update task_due_extensions set status = 'cancelled' where task_id = ${task.id} and status = 'pending'`;
    const [x] = await tx<{ id: string }[]>`insert into task_due_extensions (task_id, requested_by, from_date, from_time, to_date, to_time, reason, status, decided_by, decided_at)
      values (${task.id}, ${u.id}, ${cur.due_date}, ${cur.due_time}, ${i.toDate}, ${toTime}, ${i.reason}, 'applied', ${u.id}, now()) returning id`;
    if (later) await tx`update tasks set due_extend_count = due_extend_count + 1 where id = ${task.id}`;
    await activity(tx as unknown as Sql, 'task', task.id, u.id, 'due_extended', { from: cur.due_date, fromTime: cur.due_time, to: i.toDate, toTime, reason: i.reason, as: direct });
    // #988·378차: 요청자·담당자(함께 담당 포함)에게 '○○님이 마감을 m/d hh:mm → m/d hh:mm 로 연장(사유)' — 본인은 빼고
    const to = [...new Set([boss, cur.assignee_id, ...(await coIds(tx as unknown as Sql, task.id))].filter((x): x is string => !!x && x !== u.id))];
    // opt.quiet: 검토의 '보완 요청 + 마감 연장'은 보완 요청 알림 한 통에 연장도 적음(같은 일로 두 통 가지 않게)
    if (to.length && !opt.quiet) await notify(tx as unknown as Sql, { userIds: to, type: 'review_result', title: `마감 ${later ? '연장' : '변경'}: ${cur.title}`,
      body: `${u.name}님이 마감을 ${when(cur.due_date!, cur.due_time)} → ${when(i.toDate, toTime)} 로 ${later ? '연장' : '변경'}(사유: ${i.reason})`, link: `/tasks/${task.id}`, entityType: 'task', entityId: task.id, actorId: u.id, dedupeKey: `extend_applied:${x.id}` });
    return x.id;
  });
  return { applied: true, id: extId, as: direct };
}
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
/** 요청자가 연장 요청 승인(마감 변경) · 반려
 *  379차 #1012(대표 11/07 '연장 요청만 되고 내가 못 함 — 요청자 승인이 오래 걸리거나 놓침'): 378차 전에 남은 '대기' 요청은
 *  ① 요청을 낸 사람(담당자)이 [바로 적용](378 규칙: 승인 없이·사유 그대로·요청자 알림) 또는 [요청 취소]
 *  ② 요청자 말고도 바로 연장 자격(대표·부서장·팀장)이 있으면 승인·반려 — 전에는 화면엔 [승인]이 보여도 '요청자만'으로 막혔다 */
export async function decideExtension(u: SessionUser, taskId: string, extId: string, approve: boolean | 'apply' | 'cancel') {
  const sql = db();
  const { task, perms } = await loadTaskForUser(u, taskId, sql);
  if (approve === 'apply' || approve === 'cancel') {
    const [p] = await sql<{ id: string; requested_by: string; to_date: string; to_time: string | null; reason: string; status: string }[]>`
      select id, requested_by, to_char(to_date, 'YYYY-MM-DD') to_date, to_char(to_time, 'HH24:MI') to_time, reason, status from task_due_extensions where id = ${extId} and task_id = ${task.id}`;
    if (!p) throw notFound('요청이 없습니다');
    if (p.status !== 'pending') throw conflict('이미 처리된 요청입니다');
    if (p.requested_by !== u.id) throw forbidden('요청을 낸 사람만 바로 적용·취소할 수 있습니다');
    if (approve === 'apply') {
      const r = await requestExtension(u, task.id, { toDate: p.to_date, ...(p.to_time ? { toTime: p.to_time } : {}), reason: p.reason });
      return { ok: true, applied: true, id: r.id, as: r.as };
    }
    await sql`update task_due_extensions set status = 'cancelled', decided_by = ${u.id}, decided_at = now() where id = ${p.id} and status = 'pending'`;
    await activity(sql, 'task', task.id, u.id, 'due_extension_cancelled', { to: p.to_date, reason: p.reason });
    return { ok: true, cancelled: true };
  }
  const [x] = await sql<{ id: string; requested_by: string; to_date: string; to_time: string | null; from_date: string | null; reason: string; status: string }[]>`
    select id, requested_by, to_char(to_date, 'YYYY-MM-DD') to_date, to_char(to_time, 'HH24:MI') to_time, to_char(from_date, 'YYYY-MM-DD') from_date, reason, status from task_due_extensions where id = ${extId} and task_id = ${task.id}`;
  if (!x) throw notFound('요청이 없습니다');
  if (x.status !== 'pending') throw conflict('이미 처리된 요청입니다');
  const [cur] = await sql<{ title: string; requested_by: string | null; created_by: string }[]>`select title, requested_by, created_by from tasks where id = ${task.id}`;
  const isBoss = (cur.requested_by ?? cur.created_by) === u.id;
  if (!isBoss && !perms.dueNow) throw forbidden('요청자만 승인할 수 있습니다');
  if (approve) await updateTask(u, task.id, { dueDate: x.to_date, ...(x.to_time ? { dueTime: x.to_time } : {}) }, isBoss ? {} : { dueNow: true });
  await sql.begin(async (tx) => {
    await tx`update task_due_extensions set status = ${approve ? 'approved' : 'rejected'}, decided_by = ${u.id}, decided_at = now() where id = ${x.id}`;
    if (approve) await tx`update tasks set due_extend_count = due_extend_count + 1 where id = ${task.id}`;
    await activity(tx as unknown as Sql, 'task', task.id, u.id, approve ? 'due_extended' : 'due_extension_rejected', { from: x.from_date, to: x.to_date, reason: x.reason });
    if (!approve) await notify(tx as unknown as Sql, { userIds: [x.requested_by], type: 'review_result', title: `마감 연장 반려: ${cur.title}`,
      body: `${u.name}님이 반려했습니다. 마감은 ${x.from_date ? `${md(x.from_date)} ` : ''}그대로입니다`, link: `/tasks/${task.id}`, entityType: 'task', entityId: task.id, actorId: u.id, dedupeKey: `extend_done:${x.id}` });
  });
  return { ok: true, approved: approve };
}
