import { after } from 'next/server';
import { handler, body } from '@/lib/api';
import { db } from '@/lib/db';
import { visibleTaskIds } from '@/lib/access';
import { deleteEvent, eventInput, loadEvent, scopeSchema, updateEvent } from '@/lib/events';
import { createSyncTask, syncedTaskIds } from '@/lib/eventtasks';
import { deleteTask } from '@/lib/tasks';
import { dispatchPending, remindersChanged } from '@/lib/push';
import { affectedByEvent } from '@/lib/reminders';
import { syncCalendarSoon } from '@/lib/google/hooks';

export const GET = handler<{ id: string }>(async ({ user, params }) => {
  const { event, perms } = await loadEvent(user, params.id, db(), { allowMasked: true, allowWide: true });
  const sql = db();
  const masterId = event.recurring_event_id ?? event.id;
  const attendees = await sql`select a.user_id, u.name, a.response from event_attendees a join users u on u.id = a.user_id where a.event_id = ${masterId}`;
  const attachments = await sql`select a.*, u.name as created_by_name from attachments a join users u on u.id = a.created_by
    where a.event_id = ${params.id} and a.deleted_at is null and a.upload_status = 'ready'`;
  const master = event.recurring_event_id ? (await sql`select rrule, reminder_minutes from events where id = ${masterId}`)[0] : event;
  if (perms.masked) {
    // 비공개 일정: 시간만 ("바쁨")
    return { event: { ...event, title: '바쁨', description: '', location: '', meeting_url: null, task_id: null, rrule: master.rrule, reminder_minutes: null, masked: true }, perms: { edit: false, attendee: false }, calendar: { ...perms.calendar, name: '' }, attendees: [], attachments: [], task: null };
  }
  if (perms.wide) {
    // 대표 12/30 '내 일정 공개 범위': 주인이 '회사 전체'로 열어 둔 덕분에만 보이는 일정 — 제목·시간·장소·설명·참석자까지만(첨부·회의 주소·연결 업무 없음, 고치기 없음)
    const [owner] = await sql<{ id: string; name: string }[]>`select id, name from users where id = ${perms.calendar.owner_user_id}`;
    // 재검수 12/30: 볼 수 없는 업무의 '업무 시간' 블록은 여기서도 제목·설명·장소를 가림(목록·검색·아래 보통 응답과 같게) — 블록 제목이 곧 업무 이름
    const [blk] = event.kind === 'task_block' ? await sql<{ task_id: string | null }[]>`select coalesce(${event.task_id}::uuid, (select et.task_id from event_tasks et where et.event_id = ${masterId} and et.role = 'block' limit 1)) as task_id` : [];
    const blockHidden = !!blk?.task_id && !(await visibleTaskIds(user, [blk.task_id], sql)).has(blk.task_id);
    return { event: { ...event, ...(blockHidden ? { title: '업무 시간', description: '', location: '' } : {}), meeting_url: null, task_id: null, lead_id: null, rrule: master.rrule, reminder_minutes: null, limited: true }, perms: { edit: false, attendee: false }, calendar: perms.calendar, attendees, attachments: [], task: null, syncTask: null, owner: owner ?? null, assignedBy: null };
  }
  // #184(새는 길 4): 연결 업무 이름·상태는 그 업무를 볼 수 있을 때만 — '업무 시간' 블록은 못 보면 제목도 '업무 시간'
  const [syncRow] = await sql<{ id: string; title: string; status: string }[]>`select t.id, t.title, t.status from event_tasks et join tasks t on t.id = et.task_id where et.event_id = ${masterId} and et.sync and t.deleted_at is null`;
  const [blockRow] = event.kind === 'task_block' ? await sql<{ task_id: string }[]>`select coalesce(${event.task_id}::uuid, (select et.task_id from event_tasks et where et.event_id = ${masterId} and et.role = 'block' limit 1)) as task_id` : [];
  const seenTasks = await visibleTaskIds(user, [event.task_id, syncRow?.id, blockRow?.task_id], sql);
  const task = event.task_id && seenTasks.has(event.task_id) ? (await sql`select id, title, status from tasks where id = ${event.task_id}`)[0] : null;
  // V5 "업무에도 추가"로 연결된 업무
  const syncTask = syncRow && seenTasks.has(syncRow.id) ? syncRow : null;
  if (blockRow?.task_id && !seenTasks.has(blockRow.task_id) && event.created_by !== user.id) { event.title = '업무 시간'; event.description = ''; event.location = ''; event.task_id = null; }
  // 386차: 누구 일정(개인 캘린더 주인)·배정한 사람(만든 사람 ≠ 주인)
  const ownerId = perms.calendar.type === 'personal' ? perms.calendar.owner_user_id : null;
  const people = await sql<{ id: string; name: string }[]>`select id, name from users where id = any(${[ownerId, event.created_by].filter(Boolean) as string[]}::uuid[])`;
  const owner = ownerId ? people.find((p) => p.id === ownerId) ?? null : null;
  const assignedBy = ownerId && ownerId !== event.created_by ? people.find((p) => p.id === event.created_by) ?? null : null;
  return { event: { ...event, rrule: master.rrule, reminder_minutes: (master as any).reminder_minutes ?? null }, perms: { edit: perms.edit, attendee: perms.attendee }, calendar: perms.calendar, attendees, attachments, task, syncTask: syncTask ?? null, owner, assignedBy };
});

export const PATCH = handler<{ id: string }>(async ({ req, user, params }) => {
  const raw = await req.json();
  const scope = scopeSchema.parse(raw);
  const i = eventInput.partial().parse(raw);
  const before = await affectedByEvent(params.id).catch(() => []);
  const out: Record<string, unknown> = await updateEvent(user, params.id, i, scope);
  after(async () => { await remindersChanged([...before, ...(await affectedByEvent(String(out.id ?? params.id)))]).catch(() => {}); });
  if (i.alsoTask) out.taskId = (await createSyncTask(user, out.id as string, i.taskAssigneeId, { requestedById: i.taskRequestedById, priority: i.taskPriority })).id; // 기존 일정에 "업무에도 추가"
  after(() => dispatchPending().catch(() => {}));
  after(() => syncCalendarSoon(null, params.id).catch(() => {}));
  return out;
});

export const DELETE = handler<{ id: string }>(async ({ req, user, params }) => {
  const p = req.nextUrl.searchParams;
  const scope = scopeSchema.parse({ scope: p.get('scope') ?? 'all', occurrenceStart: p.get('occurrenceStart') ?? undefined });
  const { event } = await loadEvent(user, params.id);
  // V5 "연결된 업무도 삭제" (반복 일정은 전체 삭제일 때만)
  const alsoTask = p.get('alsoTask') === '1' && (scope.scope === 'all' || (!event.rrule && !event.recurring_event_id));
  const taskIds = alsoTask ? await syncedTaskIds(db(), event.recurring_event_id ?? event.id) : [];
  const was = await affectedByEvent(params.id).catch(() => []);
  const out: Record<string, unknown> = await deleteEvent(user, params.id, scope);
  after(() => remindersChanged(was).catch(() => {}));
  let tasksDeleted = 0;
  for (const t of taskIds) { try { await deleteTask(user, t); tasksDeleted++; } catch { /* 삭제 권한 없는 업무는 남김 */ } }
  if (alsoTask) { out.tasksDeleted = tasksDeleted; out.tasksKept = taskIds.length - tasksDeleted; }
  after(() => dispatchPending().catch(() => {}));
  after(() => syncCalendarSoon(event.calendar_id).catch(() => {}));
  return out;
});
