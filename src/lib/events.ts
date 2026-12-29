import { z } from 'zod';
import { db, type Sql } from './db';
import { accessibleUnitIds, calendarPerms, ensurePersonalCalendar, myTeamsSql, ownOnlySql, teamScope, type CalendarRow, type TeamScope, visibleTaskIds } from './access';
import { badRequest, conflict, forbidden, notFound } from './errors';
import { activity } from './log';
import { notify } from './notifications';
import { hasOccurrenceFrom, normalizeRule, occurrences, ruleRemainingFrom, ruleUntilBefore } from './recurrence';
import { ABSENCE_KINDS, tenantOf, type SessionUser } from './types';
import { zUuid } from './api';

/** 184차(대표 10/26 18:00 '회의 링크를 필수로 입력해야 하는 줄'): 빈칸 = 없음 · 숫자만 9~11자리 = 줌 회의 번호 → https://zoom.us/j/번호 ·
 *  meet.google.com/…·zoom.us/j/… 처럼 주소만 적으면 https:// 를 붙임 */
export function meetingLink(v: string | undefined) {
  if (v === undefined) return v;
  const s = v.trim();
  if (!s) return '';
  const digits = s.replace(/[\s-]/g, '');
  if (/^\d{9,11}$/.test(digits)) return `https://zoom.us/j/${digits}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s) && /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(s)) return `https://${s}`;
  return s;
}
export const eventInput = z.object({
  /** 236차(대표 10/28 '일정생성불가함'): 새 일정에 캘린더가 없으면(빈 값 포함) 본인 개인 캘린더 — 화면이 캘린더 목록을 받기 전에 저장해도 막히지 않게 */
  calendarId: z.preprocess((v) => (v === '' || v === null ? undefined : v), zUuid.optional()),
  title: z.string().trim().min(1, '제목을 입력하세요').max(200),
  description: z.string().max(20000).optional(),
  location: z.string().max(300).optional(),
  /** V30 ⑪ (#111) 화상 회의 링크(Zoom·Google Meet 등) */
  meetingUrl: z.string().trim().max(500).optional().transform(meetingLink).refine((v) => !v || /^https?:\/\/\S+$/.test(v), '회의 주소를 붙여 넣어 주세요(예: https://zoom.us/j/…) — 없으면 비워 두세요'),
  kind: z.enum(['normal', 'vacation', 'half_day', 'outside', 'business_trip', 'task_block']).optional(),
  allDay: z.boolean().optional(),
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }),
  rrule: z.string().max(300).nullable().optional(),
  attendeeIds: z.array(zUuid).max(100).optional(),
  /** 일정별 알림(분). null = 사용자 기본 설정. 시리즈(반복 전체) 단위로 저장 */
  reminderMinutes: z.array(z.number().int().min(0).max(40320)).max(5).nullable().optional(),
  /** 로컬 10/20(대표): 알람처럼 울리기(전체 화면·소리·[해제]). null = 설정 기본값(일정 기본 끔). 시리즈 단위 */
  alarm: z.boolean().nullable().optional(),
  taskId: zUuid.nullable().optional(),
  /** 비공개: 주인·참석자 외에는 제목 없이 "바쁨" */
  isPrivate: z.boolean().optional(),
  /** V5 "업무에도 추가": 같은 제목·날짜의 업무를 만들고 날짜를 서로 맞춤. 담당(없으면 나) */
  alsoTask: z.boolean().optional(),
  taskAssigneeId: zUuid.nullable().optional(),
  /** V14 47: 연결 업무를 여러 담당에게(각 1건, 모두 일정과 날짜 연동) */
  taskAssigneeIds: z.array(zUuid).max(20).optional(),
  taskRequestedById: zUuid.nullable().optional(),
  taskPriority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  version: z.number().int().optional(),
  /** 대표 지적(10/19 ②): 일정별 색(#rrggbb). null = 캘린더 색 */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, '색은 #rrggbb').nullable().optional(),
  /** 영업 재편 5): 리드·거래처 일정(상세 '일정' 탭·타임라인) */
  leadId: zUuid.nullable().optional(),
  /** 386차(대표 11/09 "서로 업무배정뿐 아니라 스케줄도 배정"): 누구 일정인지 — 다른 사람이면 그 사람 개인 캘린더에 생기고(배정),
   *  배정한 사람은 참석자로 들어가지 않음(만든 사람이라 보기·고치기는 그대로). 같은 회사 재직자(격리 팀이면 같은 팀)만 */
  ownerId: zUuid.nullable().optional(),
});
export type EventInput = z.infer<typeof eventInput>;

export const scopeSchema = z.object({
  scope: z.enum(['this', 'following', 'all']).default('all'),
  occurrenceStart: z.string().datetime({ offset: true }).optional(),
});

interface EventRow {
  id: string;
  calendar_id: string;
  title: string;
  description: string;
  location: string;
  meeting_url?: string | null;
  kind: string;
  all_day: boolean;
  start_at: Date;
  end_at: Date;
  rrule: string | null;
  exdates: Date[];
  recurring_event_id: string | null;
  original_start: Date | null;
  cancelled: boolean;
  task_id: string | null;
  version: number;
  created_by: string;
}

async function loadCalendar(sql: Sql, id: string) {
  const [c] = await sql<(CalendarRow & { name: string; color: string })[]>`
    select id, type, org_unit_id, owner_user_id, team_id, name, color, tenant from calendars where id = ${id}`;
  if (!c) throw notFound('캘린더가 없습니다');
  return c;
}

export async function eventPerms(u: SessionUser, e: EventRow, sql: Sql) {
  const cal = await loadCalendar(sql, e.calendar_id);
  const cp = await calendarPerms(u, cal);
  const masterId = e.recurring_event_id ?? e.id;
  const attendee = (await sql`select 1 from event_attendees where event_id = ${masterId} and user_id = ${u.id}`).length > 0;
  const mate = !cp.view && cal.type === 'personal' && !!cal.owner_user_id && (await scheduleMatesStrict(u, sql)).includes(cal.owner_user_id);
  const own = cal.owner_user_id === u.id || e.created_by === u.id;
  // 비공개는 주인·만든 사람·참석자가 아니면 내용 숨김
  const masked = !!(e as any).is_private && !own && !attendee;
  return { view: cp.view || mate || attendee || e.created_by === u.id, edit: cp.edit || e.created_by === u.id, attendee, calendar: cal, masked };
}

export async function loadEvent(u: SessionUser, id: string, sql: Sql = db(), opts: { allowMasked?: boolean } = {}) {
  if (!zUuid.safeParse(id).success) throw notFound('일정을 찾을 수 없습니다');
  const [e] = await sql<EventRow[]>`select * from events where id = ${id} and deleted_at is null`;
  if (!e) throw notFound('일정을 찾을 수 없습니다');
  const perms = await eventPerms(u, e, sql);
  if (!perms.view) throw notFound('일정을 찾을 수 없습니다');
  // 남의 비공개 일정: 상세 미리보기("바쁨")만 허용, 메모·연결 업무·첨부 등은 없는 것처럼
  if (perms.masked && !opts.allowMasked) throw notFound('일정을 찾을 수 없습니다');
  return { event: e, perms };
}

/** 범위 내 일정 인스턴스 목록 (반복 전개 포함) */
export async function listEvents(u: SessionUser, from: Date, to: Date, calendarIds?: string[]) {
  const sql = db();
  const units = await accessibleUnitIds(u, sql);
  const calFilter = calendarIds?.length ? sql`and c.id = any(${calendarIds}::uuid[])` : sql``;
  const sc = await teamScope(u, sql);
  const mates = await scheduleMates(u, sql, sc); // 격리 팀: 같은 팀 사람 일정만(본사 동료 일정 없음)
  const rows = await sql<(EventRow & { ev_color: string | null; cal_name: string; color: string; cal_type: string; owner_id: string; owner_name: string | null; is_private: boolean; assigned_by_name: string | null; cal_team_id: string | null; cal_unit_id: string | null })[]>`
    select e.*, e.color as ev_color, c.name as cal_name, c.color, c.type as cal_type, coalesce(c.owner_user_id, e.created_by) as owner_id, ow.name as owner_name,
      c.team_id as cal_team_id, c.org_unit_id as cal_unit_id,
      case when c.type = 'personal' and c.owner_user_id <> e.created_by then cb.name end as assigned_by_name
    from events e join calendars c on c.id = e.calendar_id left join users ow on ow.id = coalesce(c.owner_user_id, e.created_by) left join users cb on cb.id = e.created_by
    where e.deleted_at is null and e.recurring_event_id is null
      and (e.rrule is not null or (e.start_at < ${to} and e.end_at > ${from}))
      and (
        (c.type = 'company' and c.tenant = ${tenantOf(u)} and ${sc.isolated ? sql`false` : sql`true`})
        or (c.type = 'personal' and c.owner_user_id = ${u.id})
        or (c.type = 'personal' and c.owner_user_id = any(${mates}::uuid[]))
        or (c.type = 'org_unit' and ${units === null ? sql`not exists (select 1 from org_units dz where dz.id = c.org_unit_id and dz.is_demo)` : sql`c.org_unit_id = any(${units}::uuid[])`})
        or (c.type = 'team' and c.team_id in (${myTeamsSql(sql, u)}))
        or exists (select 1 from event_attendees a where a.event_id = e.id and a.user_id = ${u.id})
        or e.created_by = ${u.id} -- 386차: 내가 남에게 배정한 일정(상세 보기·고치기 권한과 같게)
      ) ${calFilter}`;
  const ids = rows.map((r) => r.id);
  const exceptions = ids.length
    ? await sql<EventRow[]>`select * from events where recurring_event_id = any(${ids}::uuid[]) and deleted_at is null`
    : [];
  const attendees = ids.length
    ? await sql<{ event_id: string; user_id: string; name: string; response: string }[]>`
        select a.event_id, a.user_id, u.name, a.response from event_attendees a join users u on u.id = a.user_id
        where a.event_id = any(${ids}::uuid[])
        order by u.name, a.user_id`
    : []; // 참석자 차례를 늘 같게(이름순) — 정하지 않으면 응답을 고친 뒤 차례가 바뀜
  // 대표 12/29 '스케줄을 볼 때 각 계정 내 일정을 기본으로': 공용 캘린더(회사 · 내가 직접 속한 부서·팀 · 내가 속한 조직)에 참석자 없이 올린 일정은 '모두의 일정'(forAll)
  //   — 화면의 '내 일정'·홈이 내 것과 함께 보여 준다(전사 워크숍·휴무·팀 일정이 기본 화면에서 빠지지 않게). 휴가·외근처럼 올린 사람 개인의 부재는 제외
  const myTeamIds = new Set((await sql<{ team_id: string }[]>`select team_id from team_members where user_id = ${u.id}`).map((r) => r.team_id));
  const myUnitIds = new Set((await sql<{ org_unit_id: string }[]>`select org_unit_id from memberships where user_id = ${u.id}`).map((r) => r.org_unit_id));
  const sharedMine = (e: { cal_type: string; cal_team_id: string | null; cal_unit_id: string | null }) =>
    e.cal_type === 'company' || (e.cal_type === 'team' && !!e.cal_team_id && myTeamIds.has(e.cal_team_id)) || (e.cal_type === 'org_unit' && !!e.cal_unit_id && myUnitIds.has(e.cal_unit_id));
  // V5 "업무에도 추가"로 연결된 업무 (블록 ✓ 표시·완료 시 취소선)
  const synced = ids.length
    ? await sql<{ event_id: string; id: string; status: string; assignee_id: string | null }[]>`
        select et.event_id, t.id, t.status, t.assignee_id from event_tasks et join tasks t on t.id = et.task_id
        where et.sync and et.event_id = any(${ids}::uuid[]) and t.deleted_at is null`
    : [];
  // #1141(대표 11/24): 입찰 넘기기 일정처럼 '업무가 모두 끝나면 숨김'(hide_when_done) 연결이 있는 일정 — 그 일정에 연결된 업무(연결) 중 열린 것이 하나라도 있으면 보임
  const doneLinks = ids.length
    ? await sql<{ event_id: string; status: string }[]>`
        select et.event_id, t.status from event_tasks et join tasks t on t.id = et.task_id
        where et.role = 'link' and t.deleted_at is null and et.event_id = any(${ids}::uuid[])
          and exists (select 1 from event_tasks h where h.event_id = et.event_id and h.hide_when_done)`
    : [];
  // 대표 지시(2026-10-15): "업무 시간" 블록의 업무 — 완료면 "완료 보기"를 켤 때만, 삭제된 업무의 블록은 그리지 않음
  const blockIds = rows.filter((r) => r.kind === 'task_block').map((r) => r.id);
  const blocks = blockIds.length
    ? await sql<{ event_id: string; id: string; status: string; deleted: boolean }[]>`
        select e.id as event_id, t.id, t.status, (t.deleted_at is not null) as deleted from events e
        join tasks t on t.id = coalesce(e.task_id, (select et.task_id from event_tasks et where et.event_id = e.id and et.role = 'block' limit 1))
        where e.id = any(${blockIds}::uuid[])`
    : [];
  // #184(새는 길 4): 남의 캘린더·조직 캘린더에 보이는 '업무 시간' 블록과 연결 업무는, 그 업무를 볼 수 있을 때만 이름·상태를 내보낸다(아니면 '업무 시간')
  const seenTasks = await visibleTaskIds(u, [...blocks.filter((b) => !b.deleted).map((b) => b.id), ...synced.map((x) => x.id)], sql);
  const out: any[] = [];
  for (const e of rows) {
    const bt = e.kind === 'task_block' ? blocks.find((x) => x.event_id === e.id) : undefined;
    if (bt?.deleted) continue;
    const blockHidden = !!bt && !seenTasks.has(bt.id) && e.created_by !== u.id;
    const att = attendees.filter((a) => a.event_id === e.id);
    // V14 47: 연결 업무가 여러 개면(담당자별) 보는 사람의 업무를 대표로, 나머지 id 도 함께(목록에서 중복으로 안 그리게)
    const lts = synced.filter((x) => x.event_id === e.id && seenTasks.has(x.id));
    const lt = lts.find((x) => x.assignee_id === u.id) ?? lts[0];
    // 비공개 일정: 주인·만든 사람·참석자가 아니면 제목·장소·설명·참석자 없이 "바쁨"
    const masked = e.is_private && e.owner_id !== u.id && e.created_by !== u.id && !att.some((a) => a.user_id === u.id);
    if (masked) { e.title = '바쁨'; e.location = ''; e.description = ''; e.meeting_url = null; }
    else if (blockHidden) { e.title = '업무 시간'; e.location = ''; e.description = ''; }
    // 모두의 일정(forAll): 종류는 회차마다 다를 수 있어(반복 일정의 '이번 일정만' 고침) 종류를 받아 계산
    const forAllOf = (kind: string) => !masked && att.length === 0 && !(ABSENCE_KINDS as readonly string[]).includes(kind) && sharedMine(e);
    const base = {
      calendarId: e.calendar_id, calendarName: masked ? '' : e.cal_name, color: e.color, eventColor: masked ? null : e.ev_color ?? null, calendarType: e.cal_type,
      kind: e.kind, taskId: masked || blockHidden ? null : e.task_id, attendees: masked ? [] : att, createdBy: e.created_by,
      ownerId: e.owner_id, ownerName: e.owner_name, isPrivate: e.is_private, masked,
      forAll: forAllOf(e.kind),
      assignedBy: !masked && e.assigned_by_name ? { id: e.created_by, name: e.assigned_by_name } : null, // 386차: 남이 배정한 일정(만든 사람 ≠ 캘린더 주인)
      linkedTask: lt && !masked ? { id: lt.id, status: e.rrule ? null : lt.status } : null,
      linkedTaskIds: masked ? [] : lts.map((x) => x.id),
      blockTask: bt && !masked && !blockHidden ? { id: bt.id, status: bt.status } : null,
      // #1141: 연결된 업무가 모두 완료 → 캘린더·홈에서 숨김('완료 보기'에서만 취소선)
      tasksDone: !masked && !e.rrule && ((hl) => hl.length > 0 && hl.every((x) => x.status === 'done'))(doneLinks.filter((x) => x.event_id === e.id)),
    };
    if (!e.rrule) {
      out.push({ ...base, id: e.id, seriesId: null, title: e.title, location: e.location, meetingUrl: e.meeting_url ?? null, description: e.description,
        start: e.start_at, end: e.end_at, allDay: e.all_day, recurring: false, version: e.version, originalStart: null });
      continue;
    }
    const dur = e.end_at.getTime() - e.start_at.getTime();
    const exs = exceptions.filter((x) => x.recurring_event_id === e.id);
    const skip = new Set([...e.exdates.map((d) => new Date(d).getTime()), ...exs.map((x) => x.original_start!.getTime())]);
    const fromAdj = new Date(from.getTime() - dur);
    for (const s of occurrences(e.rrule, e.start_at, fromAdj, to)) {
      if (skip.has(s.getTime())) continue;
      const end = new Date(s.getTime() + dur);
      if (end <= from && !(s >= from)) continue;
      out.push({ ...base, id: e.id, seriesId: e.id, title: e.title, location: e.location, meetingUrl: e.meeting_url ?? null, description: e.description,
        start: s, end, allDay: e.all_day, recurring: true, rrule: e.rrule, version: e.version, originalStart: s });
    }
    for (const x of exs) {
      if (x.cancelled || x.start_at >= to || x.end_at <= from) continue;
      out.push({ ...base, id: x.id, seriesId: e.id, title: base.masked ? '바쁨' : x.title, location: base.masked ? '' : x.location, meetingUrl: base.masked ? null : x.meeting_url ?? null, description: base.masked ? '' : x.description,
        start: x.start_at, end: x.end_at, allDay: x.all_day, recurring: true, exception: true, rrule: e.rrule,
        version: x.version, originalStart: x.original_start, kind: x.kind, forAll: forAllOf(x.kind), eventColor: base.masked ? null : (x as any).color ?? base.eventColor });
    }
  }
  out.sort((a, b) => +new Date(a.start) - +new Date(b.start));
  return out;
}

/** 같은 참석자/작성자의 겹치는 시간 일정 (종일 일정 제외) */
export async function findConflicts(u: SessionUser, userIds: string[], start: Date, end: Date, excludeIds: string[] = [], opt: { withoutMe?: boolean } = {}) {
  if (end <= start) return [];
  const sql = db();
  let ids = [...new Set([u.id, ...userIds])];
  { // 같은 회사 사람만 · 386차: 남에게 배정하는 일정이면(withoutMe) 내 일정과의 충돌은 보지 않음
    const ok = await sql<{ id: string }[]>`select id from users where id = any(${ids}::uuid[]) and tenant = ${tenantOf(u)}`;
    ids = [...(opt.withoutMe ? [] : [u.id]), ...ok.map((r) => r.id).filter((x) => x !== u.id)];
  }
  const rows = await sql<(EventRow & { cal_type: string; owner_user_id: string | null })[]>`
    select e.*, c.type as cal_type, c.owner_user_id from events e join calendars c on c.id = e.calendar_id
    where e.deleted_at is null and e.recurring_event_id is null and not e.all_day and e.kind <> 'task_block'
      and (e.rrule is not null or (e.start_at < ${end} and e.end_at > ${start}))
      and (exists (select 1 from event_attendees a where a.event_id = e.id and a.user_id = any(${ids}::uuid[]))
           or (c.type = 'personal' and c.owner_user_id = any(${ids}::uuid[])))
      and not (e.id = any(${excludeIds}::uuid[]))`;
  const users = await sql<{ id: string; name: string }[]>`select id, name from users where id = any(${ids}::uuid[])`;
  const out: { eventId: string; title: string; start: Date; end: Date; who: string[] }[] = [];
  for (const e of rows) {
    const att = (await sql<{ user_id: string }[]>`select user_id from event_attendees where event_id = ${e.id}`).map((a) => a.user_id);
    const who = ids.filter((i) => att.includes(i) || (e.cal_type === 'personal' && e.owner_user_id === i));
    // 제목은 내가 그 일정을 볼 수 있을 때만(대표 12/29) — 예전에는 남의 개인 일정만 가려, 내가 못 보는 상위 팀 캘린더 일정·남의 비공개 일정의 제목이 겹침 안내에 그대로 나왔다. 시각·이름(바쁜 시간)은 그대로
    //   권한 확인(쿼리 여러 번)은 실제로 겹친 일정에만, 이미 가려질 것(남의 개인 일정)은 건너뜀 — 일정 창에서 시각을 바꿀 때마다 부르는 길이라
    let vis = e.cal_type === 'personal' && e.owner_user_id !== u.id && !att.includes(u.id);
    const dur = e.end_at.getTime() - e.start_at.getTime();
    const starts = e.rrule ? occurrences(e.rrule, e.start_at, new Date(start.getTime() - dur), end) : [e.start_at];
    for (const s of starts) {
      const en = new Date(s.getTime() + dur);
      if (s < end && en > start) {
        if (!vis) { const ep = await eventPerms(u, e, sql); vis = !ep.view || ep.masked; }
        out.push({ eventId: e.id, title: vis ? '(비공개 일정)' : e.title, start: s, end: en, who: users.filter((x) => who.includes(x.id)).map((x) => x.name) });
        break;
      }
    }
  }
  return out;
}

function validateTimes(i: { start: string; end: string; allDay?: boolean }) {
  const s = new Date(i.start), e = new Date(i.end);
  if (e < s) throw badRequest('종료 시각이 시작 시각보다 빠릅니다');
  if (e.getTime() - s.getTime() > 1000 * 86400 * 366) throw badRequest('일정 기간이 너무 깁니다');
  return { s, e };
}

/** 386차: 일정을 배정받을 사람 — 같은 회사 재직자, 격리 팀이면 같은 팀 사람만(업무 배정과 같은 범위) */
async function scheduleAssignee(u: SessionUser, ownerId: string, sql: Sql) {
  if (u.isDemo) throw forbidden('체험 계정에서는 다른 사람에게 일정을 배정할 수 없습니다');
  const [p] = await sql<{ id: string; name: string }[]>`select id, name from users where id = ${ownerId} and status = 'active' and tenant = ${tenantOf(u)}`;
  if (!p) throw badRequest('일정을 배정할 사람을 찾을 수 없습니다(같은 회사 재직자만)');
  const sc = await teamScope(u, sql);
  if (sc.isolated && !sc.mates.includes(p.id)) throw forbidden('같은 팀 사람에게만 일정을 배정할 수 있습니다');
  return p;
}
const kWhen = (d: Date, allDay?: boolean) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', ...(allDay ? {} : { hour: '2-digit', minute: '2-digit', hour12: false }) }).format(d);

async function setAttendees(sql: Sql, eventId: string, ids: string[]) {
  const before = (await sql<{ user_id: string }[]>`select user_id from event_attendees where event_id = ${eventId}`).map((r) => r.user_id);
  const want = [...new Set(ids)];
  await sql`delete from event_attendees where event_id = ${eventId} and not (user_id = any(${want}::uuid[]))`;
  for (const id of want) await sql`insert into event_attendees (event_id, user_id) values (${eventId}, ${id}) on conflict do nothing`;
  return { added: want.filter((x) => !before.includes(x)), all: want };
}

export async function createEvent(u: SessionUser, i: EventInput) {
  const sql = db();
  // 386차: 다른 사람에게 배정 = 그 사람 개인 캘린더(캘린더 칸은 무시) · 나에게(ownerId = 나)면 내 개인 캘린더
  const other = i.ownerId && i.ownerId !== u.id ? await scheduleAssignee(u, i.ownerId, sql) : null;
  const calendarId = other ? await ensurePersonalCalendar(other.id, other.name, sql) : i.ownerId === u.id ? await ensurePersonalCalendar(u.id, u.name, sql) : i.calendarId ?? (await ensurePersonalCalendar(u.id, u.name, sql));
  const cal = await loadCalendar(sql, calendarId);
  const cp = other ? { edit: true } : await calendarPerms(u, cal);
  if (!cp.edit) throw forbidden('이 캘린더에 일정을 등록할 권한이 없습니다');
  if (other && i.attendeeIds?.length) i = { ...i, attendeeIds: i.attendeeIds.filter((x) => x !== other.id) }; // 일정 주인은 참석자로 따로 넣지 않음
  const { s, e } = validateTimes(i);
  const rule = normalizeRule(i.rrule);
  if (i.taskId) {
    const { loadTaskForUser } = await import('./access');
    const { perms: tp } = await loadTaskForUser(u, i.taskId, sql);
    if (!tp.edit) throw forbidden('업무의 일정(시간 블록)은 요청자·담당자만 정할 수 있습니다'); // V14 50
  }
  const out: { id: string; taskId?: string } = await sql.begin(async (tx) => {
    const [ev] = await tx<{ id: string }[]>`
      insert into events (calendar_id, title, description, location, meeting_url, kind, all_day, start_at, end_at, rrule, task_id, created_by, reminder_minutes, is_private, color, alarm, lead_id)
      values (${calendarId}, ${i.title}, ${i.description ?? ''}, ${i.location ?? ''}, ${i.meetingUrl || null}, ${i.kind ?? (i.taskId ? 'task_block' : 'normal')},
        ${i.allDay ?? false}, ${s}, ${e}, ${rule}, ${i.taskId ?? null}, ${u.id}, ${normReminders(i.reminderMinutes)}, ${i.isPrivate ?? false}, ${i.color ?? null}, ${i.alarm ?? null}, ${i.leadId ?? null})
      returning id`;
    if (i.taskId) await tx`insert into event_tasks (event_id, task_id, role, created_by) values (${ev.id}, ${i.taskId}, 'block', ${u.id}) on conflict do nothing`;
    if (i.attendeeIds?.length) {
      await setAttendees(tx, ev.id, i.attendeeIds);
      await tx`update event_attendees set response = 'accepted' where event_id = ${ev.id} and user_id = ${u.id}`;
      await notify(tx, { userIds: i.attendeeIds, type: 'event_changed', title: `일정 초대: ${i.title}`,
        body: `${u.name}님이 일정에 초대했습니다`, link: `/calendar?event=${ev.id}`, entityType: 'event', entityId: ev.id,
        actorId: u.id, dedupeKey: `evinv:${ev.id}`, meta: { invite: true } }); // 대표 12/27: 알림에서 바로 [참석][불참](notifActions)
    }
    if (other) await notify(tx, { userIds: [other.id], type: 'event_changed', title: `일정 배정: ${i.title}`,
      body: `${u.name}님이 일정을 배정했습니다 · ${kWhen(s, i.allDay)}`, link: `/calendar?event=${ev.id}`, entityType: 'event', entityId: ev.id,
      actorId: u.id, dedupeKey: `evasg:${ev.id}` });
    await activity(tx, 'event', ev.id, u.id, 'created', { title: i.title, start: s, end: e, rrule: rule, ...(other ? { assignedTo: other.id } : {}) });
    return { id: ev.id };
  });
  if (i.alsoTask) {
    const { createSyncTask } = await import('./eventtasks');
    const who = i.taskAssigneeIds?.length ? [...new Set(i.taskAssigneeIds)] : [i.taskAssigneeId ?? other?.id ?? null]; // 386차: 배정한 일정의 연결 업무 기본 담당 = 일정 주인
    const ids: string[] = [];
    for (const a of who) ids.push((await createSyncTask(u, out.id, a, { requestedById: i.taskRequestedById, priority: i.taskPriority })).id);
    out.taskId = ids[0]; (out as { taskIds?: string[] }).taskIds = ids;
  }
  return { ...out, calendarId };
}

const EDIT_FIELDS: [keyof EventInput, string][] = [
  ['title', 'title'], ['description', 'description'], ['location', 'location'], ['meetingUrl', 'meeting_url'], ['kind', 'kind'], ['allDay', 'all_day'], ['isPrivate', 'is_private'], ['color', 'color'],
];

/**
 * 일정 수정. 반복 일정은 scope 로 이번 일정만(this) / 이후 일정(following) / 전체(all) 를 고른다.
 * 이동(start/end 변경)도 같은 경로로 원본 데이터에 반영된다.
 */
export async function updateEvent(u: SessionUser, id: string, i: Partial<EventInput>, scope: z.infer<typeof scopeSchema>) {
  const sql = db();
  return sql.begin(async (tx) => {
    const { event: e, perms } = await loadEvent(u, id, tx);
    if (!perms.edit) throw forbidden('이 일정을 수정할 권한이 없습니다');
    if (i.version !== undefined && i.version !== e.version) {
      throw conflict('다른 곳에서 먼저 수정되었습니다. 새로고침 후 다시 시도하세요.', { currentVersion: e.version });
    }
    // 386차: 누구 일정인지 바꾸기(배정·되가져오기) = 그 사람 개인 캘린더로 옮김 — 반복 일정은 전체 일정에서만
    let reassigned: { id: string; name: string } | null = null;
    if (i.ownerId && !(perms.calendar.type === 'personal' && perms.calendar.owner_user_id === i.ownerId)) {
      if ((e.rrule || e.recurring_event_id) && scope.scope !== 'all') throw badRequest('반복 일정은 전체 일정에서만 누구 일정인지 바꿀 수 있습니다');
      reassigned = i.ownerId === u.id ? { id: u.id, name: u.name } : await scheduleAssignee(u, i.ownerId, tx);
      i = { ...i, calendarId: await ensurePersonalCalendar(reassigned.id, reassigned.name, tx) };
    } else if (i.ownerId) i = { ...i, calendarId: undefined }; // 이미 그 사람 일정 — 함께 온 캘린더 값으로 다시 옮기지 않음
    if (i.calendarId && i.calendarId !== e.calendar_id && !reassigned) {
      const cal = await loadCalendar(tx, i.calendarId);
      if (!(await calendarPerms(u, cal)).edit) throw forbidden('옮길 캘린더에 권한이 없습니다');
    }
    const master = e.recurring_event_id
      ? (await tx<EventRow[]>`select * from events where id = ${e.recurring_event_id}`)[0]
      : e;
    const isSeries = !!master.rrule;
    let target: string = id;
    let result: Record<string, unknown> = {};

    const applyFields = (base: EventRow, delta?: { s: Date; e: Date }) => {
      const set: Record<string, unknown> = {};
      // 185차(로컬 10/26 19:45): 회의 링크를 빈칸으로 고치면 빈 문자열이 아니라 '없음'(null) — 만들 때와 같게
      for (const [k, col] of EDIT_FIELDS) if (i[k] !== undefined) set[col] = k === 'meetingUrl' ? i[k] || null : i[k];
      if (i.calendarId) set.calendar_id = i.calendarId;
      if (delta) { set.start_at = delta.s; set.end_at = delta.e; }
      return set;
    };

    if (!isSeries || (scope.scope === 'this' && e.recurring_event_id)) {
      // 단일 일정 또는 이미 분리된 예외 행
      let times: { s: Date; e: Date } | undefined;
      if (i.start && i.end) times = validateTimes({ start: i.start, end: i.end });
      const set = applyFields(e, times);
      if (!isSeries && i.rrule !== undefined) set.rrule = normalizeRule(i.rrule);
      if (Object.keys(set).length) {
        set.updated_at = new Date();
        await tx`update events set ${tx(set as never, ...(Object.keys(set) as never[]))}, version = version + 1 where id = ${id}`;
      }
      // S-8 준비 업무 마감을 일정 날짜에 맞춰 이동, V5 연결 업무 마감도 함께
      if (times && !isSeries && times.s.getTime() !== e.start_at.getTime()) {
        const { shiftPrepTasks, syncTasksFromEvent } = await import('./eventtasks');
        result.prepMoved = await shiftPrepTasks(tx, id, times.s, u.id);
        result.tasksSynced = await syncTasksFromEvent(tx, id, e.start_at, times.s, i.allDay ?? e.all_day, u.id);
      }
      if (!isSeries && i.rrule !== undefined) await tx`update tasks set recurrence_rule = ${normalizeRule(i.rrule)}, version = version + 1 where id in (select task_id from event_tasks where event_id = ${id} and sync) and deleted_at is null`;
    } else if (scope.scope === 'this') {
      if (!scope.occurrenceStart) throw badRequest('반복 일정의 어느 회차인지(occurrenceStart) 필요합니다');
      const occ = new Date(scope.occurrenceStart);
      const dur = master.end_at.getTime() - master.start_at.getTime();
      const times = i.start && i.end ? validateTimes({ start: i.start, end: i.end }) : { s: occ, e: new Date(occ.getTime() + dur) };
      const [x] = await tx<{ id: string }[]>`
        insert into events (calendar_id, title, description, location, meeting_url, kind, all_day, start_at, end_at,
          recurring_event_id, original_start, task_id, created_by, color)
        values (${i.calendarId ?? master.calendar_id}, ${i.title ?? master.title}, ${i.description ?? master.description},
          ${i.location ?? master.location}, ${i.meetingUrl !== undefined ? (i.meetingUrl || null) : (master as any).meeting_url ?? null}, ${i.kind ?? master.kind}, ${i.allDay ?? master.all_day}, ${times.s}, ${times.e},
          ${master.id}, ${occ}, ${master.task_id}, ${u.id}, ${i.color !== undefined ? i.color : (master as any).color ?? null})
        on conflict (recurring_event_id, original_start) where recurring_event_id is not null and deleted_at is null
        do update set title = excluded.title, color = excluded.color, description = excluded.description, location = excluded.location, meeting_url = excluded.meeting_url,
          kind = excluded.kind, all_day = excluded.all_day, start_at = excluded.start_at, end_at = excluded.end_at,
          version = events.version + 1, updated_at = now()
        returning id`;
      target = x.id;
      await tx`update events set version = version + 1, updated_at = now() where id = ${master.id}`;
    } else if (scope.scope === 'following' && scope.occurrenceStart && new Date(scope.occurrenceStart) > master.start_at) {
      const occ = new Date(scope.occurrenceStart);
      const dur = master.end_at.getTime() - master.start_at.getTime();
      const times = i.start && i.end ? validateTimes({ start: i.start, end: i.end }) : { s: occ, e: new Date(occ.getTime() + dur) };
      const newRule = i.rrule !== undefined ? normalizeRule(i.rrule) : ruleRemainingFrom(master.rrule!, master.start_at, occ);
      const cutRule = ruleUntilBefore(master.rrule!, occ);
      await tx`update events set rrule = ${cutRule}, version = version + 1, updated_at = now() where id = ${master.id}`;
      const [n] = await tx<{ id: string }[]>`
        insert into events (calendar_id, title, description, location, kind, all_day, start_at, end_at, rrule, task_id, created_by, reminder_minutes, alarm)
        values (${i.calendarId ?? master.calendar_id}, ${i.title ?? master.title}, ${i.description ?? master.description},
          ${i.location ?? master.location}, ${i.kind ?? master.kind}, ${i.allDay ?? master.all_day}, ${times.s}, ${times.e},
          ${newRule}, ${master.task_id}, ${u.id}, ${(master as any).reminder_minutes ?? null}, ${(master as any).alarm ?? null})
        returning id`;
      await tx`insert into event_attendees (event_id, user_id, response) select ${n.id}, user_id, response from event_attendees where event_id = ${master.id}`;
      // 분할 지점 이후 예외 행은 새 시리즈로 이동
      await tx`update events set recurring_event_id = ${n.id} where recurring_event_id = ${master.id} and original_start >= ${occ}`;
      if (!hasOccurrenceFrom(cutRule, master.start_at, master.start_at)) {
        await tx`update events set deleted_at = now() where id = ${master.id}`;
      }
      target = n.id;
      result.newSeriesId = n.id;
    } else {
      // 전체 일정: 시간 이동량을 마스터에 적용
      let times: { s: Date; e: Date } | undefined;
      if (i.start && i.end) {
        const t = validateTimes({ start: i.start, end: i.end });
        const ref = scope.occurrenceStart ? new Date(scope.occurrenceStart) : (e.original_start ?? master.start_at);
        const shift = t.s.getTime() - ref.getTime();
        const dur = t.e.getTime() - t.s.getTime();
        const ns = new Date(master.start_at.getTime() + shift);
        times = { s: ns, e: new Date(ns.getTime() + dur) };
      }
      const set = applyFields(master, times);
      if (i.rrule !== undefined) {
        set.rrule = normalizeRule(i.rrule);
        if (!set.rrule) set.exdates = [];
      }
      if (times && times.s.getTime() !== master.start_at.getTime()) {
        // 시작 시각이 바뀌면 기존 회차 기준의 예외는 의미가 없어진다
        await tx`update events set deleted_at = now() where recurring_event_id = ${master.id}`;
        set.exdates = [];
      }
      set.updated_at = new Date();
      await tx`update events set ${tx(set as never, ...(Object.keys(set) as never[]))}, version = version + 1 where id = ${master.id}`;
      target = master.id;
      // V5 연결(반복) 업무: 시간 이동·반복 규칙을 함께
      if (times && times.s.getTime() !== master.start_at.getTime()) {
        const { syncTasksFromEvent } = await import('./eventtasks');
        result.tasksSynced = await syncTasksFromEvent(tx, master.id, master.start_at, times.s, i.allDay ?? master.all_day, u.id);
      }
      if (i.rrule !== undefined) await tx`update tasks set recurrence_rule = ${normalizeRule(i.rrule)}, version = version + 1
        where (id in (select task_id from event_tasks where event_id = ${master.id} and sync) or recurrence_source_id in (select task_id from event_tasks where event_id = ${master.id} and sync))
          and deleted_at is null and status <> 'done'`;
    }

    if (i.attendeeIds) {
      const seriesTarget = (await tx<{ id: string; recurring_event_id: string | null }[]>`select id, recurring_event_id from events where id = ${target}`)[0];
      const attTarget = seriesTarget.recurring_event_id ?? seriesTarget.id;
      const { added } = await setAttendees(tx, attTarget, i.attendeeIds);
      if (added.length) {
        await notify(tx, { userIds: added, type: 'event_changed', title: `일정 초대: ${i.title ?? master.title}`,
          body: `${u.name}님이 일정에 초대했습니다`, link: `/calendar?event=${attTarget}`, entityType: 'event', entityId: attTarget,
          actorId: u.id, dedupeKey: `evinv:${attTarget}:${Date.now()}`, meta: { invite: true } }); // 대표 12/27: 알림에서 바로 [참석][불참](notifActions)
      }
    }
    if (i.reminderMinutes !== undefined) {
      const seriesId = (result.newSeriesId as string | undefined) ?? master.id;
      await tx`update events set reminder_minutes = ${normReminders(i.reminderMinutes)}, updated_at = now() where id = ${seriesId}`;
    }
    if (i.alarm !== undefined) { // 로컬 10/20: 알람처럼 울리기(시리즈 단위)
      const seriesId = (result.newSeriesId as string | undefined) ?? master.id;
      await tx`update events set alarm = ${i.alarm}, updated_at = now() where id = ${seriesId}`;
    }
    if (reassigned) { // 386차: 새 주인은 참석자 줄에서 빼고(주인이 됨), 반복 예외 회차도 같은 캘린더로 · 받는 사람에게 '일정 배정' 알림
      await tx`delete from event_attendees where event_id = ${master.id} and user_id = ${reassigned.id}`;
      await tx`update events set calendar_id = ${i.calendarId!} where recurring_event_id = ${master.id}`;
      if (reassigned.id !== u.id) await notify(tx, { userIds: [reassigned.id], type: 'event_changed', title: `일정 배정: ${i.title ?? master.title}`,
        body: `${u.name}님이 일정을 배정했습니다 · ${kWhen(master.start_at, master.all_day)}`, link: `/calendar?event=${target}`, entityType: 'event', entityId: target,
        actorId: u.id, dedupeKey: `evasg:${master.id}:${reassigned.id}` });
    }
    const [after] = await tx<{ version: number }[]>`select version from events where id = ${target}`;
    const attendeeIds = (await tx<{ user_id: string }[]>`select user_id from event_attendees where event_id = ${master.id}`).map((r) => r.user_id);
    // 386차: 남이 내 일정(배정받은 일정 등)을 바꾸면 일정 주인에게도 알림
    const [ownerRow] = await tx<{ owner_user_id: string | null }[]>`select c.owner_user_id from events ev join calendars c on c.id = ev.calendar_id where ev.id = ${target}`;
    const changeTo = [...new Set([...attendeeIds, ...(ownerRow?.owner_user_id && ownerRow.owner_user_id !== u.id && ownerRow.owner_user_id !== reassigned?.id ? [ownerRow.owner_user_id] : [])])];
    await notify(tx, { userIds: changeTo, type: 'event_changed', title: `일정 변경: ${i.title ?? master.title}`,
      body: `${u.name}님이 일정을 변경했습니다`, link: `/calendar?event=${target}`, entityType: 'event', entityId: target,
      actorId: u.id, dedupeKey: `evchg:${target}:${after.version}` });
    await activity(tx, 'event', master.id, u.id, 'updated', { scope: scope.scope, occurrenceStart: scope.occurrenceStart ?? null, fields: i });
    return { id: target, version: after.version, ...result };
  });
}

export async function deleteEvent(u: SessionUser, id: string, scope: z.infer<typeof scopeSchema>) {
  const sql = db();
  return sql.begin(async (tx) => {
    const { event: e, perms } = await loadEvent(u, id, tx);
    if (!perms.edit) throw forbidden('이 일정을 삭제할 권한이 없습니다');
    const master = e.recurring_event_id ? (await tx<EventRow[]>`select * from events where id = ${e.recurring_event_id}`)[0] : e;
    if (!master.rrule || scope.scope === 'all') {
      await tx`update events set deleted_at = now(), version = version + 1 where (id = ${master.id} or recurring_event_id = ${master.id}) and deleted_at is null`; // 241차: 앞서 지운 회차는 그때 시각 그대로(되살릴 때 같이 안 살아나게)
    } else if (scope.scope === 'this') {
      const occ = e.recurring_event_id ? e.original_start! : scope.occurrenceStart ? new Date(scope.occurrenceStart) : null;
      if (!occ) throw badRequest('삭제할 회차(occurrenceStart)가 필요합니다');
      await tx`update events set exdates = array_append(exdates, ${occ}::timestamptz), version = version + 1, updated_at = now() where id = ${master.id}`;
      await tx`update events set deleted_at = now() where recurring_event_id = ${master.id} and original_start = ${occ}`;
    } else {
      const occ = e.recurring_event_id ? e.original_start! : scope.occurrenceStart ? new Date(scope.occurrenceStart) : null;
      if (!occ) throw badRequest('기준 회차(occurrenceStart)가 필요합니다');
      if (occ <= master.start_at) {
        await tx`update events set deleted_at = now(), version = version + 1 where (id = ${master.id} or recurring_event_id = ${master.id}) and deleted_at is null`;
      } else {
        await tx`update events set rrule = ${ruleUntilBefore(master.rrule, occ)}, version = version + 1, updated_at = now() where id = ${master.id}`;
        await tx`update events set deleted_at = now() where recurring_event_id = ${master.id} and original_start >= ${occ}`;
      }
    }
    const attendeeIds = (await tx<{ user_id: string }[]>`select user_id from event_attendees where event_id = ${master.id}`).map((r) => r.user_id);
    if (perms.calendar.type === 'personal' && perms.calendar.owner_user_id && perms.calendar.owner_user_id !== u.id) attendeeIds.push(perms.calendar.owner_user_id); // 386차: 배정받은 일정을 남이 지우면 주인에게도
    await notify(tx, { userIds: [...new Set(attendeeIds)], type: 'event_changed', title: `일정 취소: ${master.title}`,
      body: `${u.name}님이 일정을 취소했습니다${scope.scope !== 'all' && master.rrule ? ` (${scope.scope === 'this' ? '이번 일정' : '이후 일정'})` : ''}`,
      link: `/calendar`, entityType: 'event', entityId: master.id, actorId: u.id, dedupeKey: `evdel:${master.id}:${scope.scope}:${scope.occurrenceStart ?? ''}` });
    await activity(tx, 'event', master.id, u.id, 'deleted', { scope: scope.scope, occurrenceStart: scope.occurrenceStart ?? null });
    return { ok: true };
  });
}

/**
 * 241차(로컬 10/28 19:20 '10/29 면접 일정 1건이 사라짐 — 누가·언제 지웠는지 · 휴지통(되살리기)'): 최근 n일 안에 지운 일정(반복은 통째로 지운 것) —
 * 내가 고칠 수 있는 일정만, 지운 사람·때는 활동 기록(deleted). 남의 비공개 일정은 '바쁨'
 */
export async function listDeletedEvents(u: SessionUser, days = 30) {
  const sql = db(); const t = tenantOf(u); const n = Math.min(Math.max(Math.round(days) || 30, 1), 90);
  // 지운 사람: 일정 삭제(deleted) 또는 입찰·영업 연동 취소(canceled) 활동 기록. 업무를 지워 함께 숨은 '업무 시간' 칸(hidden_by_task)은 업무를 되살리면 돌아오므로 뺌
  const rows = await sql<(EventRow & { deleted_at: Date; cal_name: string; cal_type: string; cal_owner_name: string | null; deleted_by_name: string | null; del_action: string | null })[]>`
    select e.*, c.name as cal_name, c.type as cal_type, co.name as cal_owner_name, du.name as deleted_by_name, d.action as del_action
    from events e join calendars c on c.id = e.calendar_id left join users co on co.id = c.owner_user_id
      left join lateral (select a.actor_id, a.action from activities a where a.entity_type = 'event' and a.entity_id = e.id and a.action in ('deleted', 'canceled') order by a.created_at desc limit 1) d on true
      left join users du on du.id = d.actor_id
    where e.deleted_at is not null and e.deleted_at > now() - make_interval(days => ${n}) and e.recurring_event_id is null and e.hidden_by_task is null
      and ((c.type = 'company' and c.tenant = ${t}) or (c.type = 'personal' and co.tenant = ${t})
        or (c.type = 'org_unit' and exists (select 1 from org_units o where o.id = c.org_unit_id and o.tenant = ${t}))
        or (c.type = 'team' and exists (select 1 from teams tm where tm.id = c.team_id and tm.tenant = ${t})))
    order by e.deleted_at desc limit 200`;
  // eventPerms 와 같은 판단(고치기 = 캘린더 고치기 권한 또는 만든 사람, 비공개는 주인·만든 사람·참석자 말고 '바쁨') — 캘린더별 한 번, 참석 여부는 한 번에
  const att = new Set(rows.length ? (await sql<{ event_id: string }[]>`select event_id from event_attendees where user_id = ${u.id} and event_id = any(${rows.map((e) => e.id)}::uuid[])`).map((r) => r.event_id) : []);
  const cals = new Map<string, { edit: boolean; owner: string | null }>();
  const items = [];
  for (const e of rows) {
    let c = cals.get(e.calendar_id);
    if (!c) { const cal = await loadCalendar(sql, e.calendar_id); c = { edit: (await calendarPerms(u, cal)).edit, owner: cal.owner_user_id }; cals.set(e.calendar_id, c); }
    if (!c.edit && e.created_by !== u.id) continue;
    const masked = !!(e as any).is_private && c.owner !== u.id && e.created_by !== u.id && !att.has(e.id);
    const calendar = e.cal_type === 'personal' ? (c.owner === u.id ? '내 일정' : `${e.cal_owner_name ?? '다른 사람'} 일정`) : e.cal_name;
    items.push({ id: e.id, title: masked ? '바쁨' : e.title, start: e.start_at, end: e.end_at, allDay: e.all_day, repeat: !!e.rrule, calendar, deletedAt: e.deleted_at, deletedBy: e.deleted_by_name,
      ...(e.del_action === 'canceled' ? { auto: '입찰·영업 연동으로 함께 취소' } : {}) });
  }
  return { days: n, items };
}
/** 241차: 지운 일정 되살리기 — 고칠 수 있는 사람만(못 보면 404). 같이 지워진 반복 회차 예외 줄도 함께, 활동 기록 'restored' */
export async function restoreEvent(u: SessionUser, id: string) {
  if (!zUuid.safeParse(id).success) throw notFound('지운 일정을 찾을 수 없습니다');
  return db().begin(async (tx) => {
    const [e] = await tx<(EventRow & { deleted_at: Date })[]>`select * from events where id = ${id} and deleted_at is not null and recurring_event_id is null and hidden_by_task is null`;
    if (!e) throw notFound('지운 일정을 찾을 수 없습니다');
    if (!(await eventPerms(u, e, tx)).edit) throw notFound('지운 일정을 찾을 수 없습니다');
    // 같이 지워진 회차 변경 줄만(그 전에 '이번 일정만' 지운 회차 = 제외 날짜에 든 줄은 그대로 둠)
    await tx`update events x set deleted_at = null, version = x.version + 1, updated_at = now()
      where (x.id = ${e.id} or (x.recurring_event_id = ${e.id} and not coalesce((select x.original_start = any(m.exdates) from events m where m.id = ${e.id}), false)))
        and x.deleted_at >= ${e.deleted_at}::timestamptz - interval '5 seconds'`;
    // 지울 때 '일정 취소' 알림을 받은 참석자에게 다시 잡혔다고 알림
    const attendeeIds = (await tx<{ user_id: string }[]>`select user_id from event_attendees where event_id = ${e.id}`).map((r) => r.user_id);
    await notify(tx, { userIds: attendeeIds, type: 'event_changed', title: `일정 다시 잡힘: ${e.title}`, body: `${u.name}님이 지운 일정을 되살렸습니다`,
      link: `/calendar`, entityType: 'event', entityId: e.id, actorId: u.id, dedupeKey: `evrestore:${e.id}:${Date.now()}` });
    await activity(tx, 'event', e.id, u.id, 'restored', {});
    return { ok: true, id: e.id, calendarId: e.calendar_id };
  });
}

export async function respondEvent(u: SessionUser, id: string, response: 'accepted' | 'declined' | 'tentative') {
  const sql = db();
  const { event: e } = await loadEvent(u, id, sql);
  const masterId = e.recurring_event_id ?? e.id;
  const r = await sql`update event_attendees set response = ${response} where event_id = ${masterId} and user_id = ${u.id} returning 1`;
  if (!r.length) throw forbidden('참석자로 초대된 일정만 응답할 수 있습니다');
  await sql`update events set version = version + 1, updated_at = now() where id = ${masterId}`;
  await sql`update chat_messages set reacted_at = now() where event_id = ${masterId}`; // 메신저 2차: 대화방 일정 카드의 참석 수도 실시간으로
  return { ok: true };
}

/** 알림 분 목록 정리: 중복 제거·오름차순, 빈 배열은 '알림 없음'([]), null 은 기본값 */
function normReminders(v: number[] | null | undefined): number[] | null {
  if (v === undefined || v === null) return null;
  return [...new Set(v)].sort((a, b) => a - b);
}

/**
 * WORKIN_V4 본사 사람끼리 개인 일정 서로 보기: 보는 사람이 본사(hq) 소속이거나 대표·본사 관리자면,
 * 본사 소속·대표·본사 관리자의 개인 캘린더가 보인다(체험 계정 제외). 다른 조직은 그대로 안 보임.
 *
 * 대표 12/29('하위 부서가 상위 부서 스케줄을 보고 있는지'): 조직이 '본사' 하나뿐인 회사는 전 직원이 본사 조직 소속이라, 하위 팀 직원에게도
 * 대표·본부장·다른 부서 사람의 개인 일정이 제목까지 보였다. 업무는 #184(12/04)에서 같은 구멍을 막았는데 일정은 남아 있었다.
 * → 회사 설정 '직원은 자기 부서·팀만'이 켜져 있고 보는 사람이 본사 사람이 아니면(ownOnlySql — 업무와 같은 기준) 자기 부서·팀(하위 팀 포함) 사람으로 좁힌다.
 *   본사 사람·대표·관리자가 아래 직원 일정을 보는 것, 설정이 꺼진 회사, 부서·팀을 하나도 만들지 않은 회사(새로 가입한 회사는 설정이 켜진 채 팀 없이 시작 — 직원끼리 일정 공유가
 *   끊기지 않게)는 그대로. 넓어지는 경우는 없다(예전 목록에서 빼기만 함).
 *   알아 둘 것: '본사 사람' 기준은 업무(ownOnlySql)와 같아, 조직(지점)을 하나 더 만들면 본사 조직 소속 직원은 본사 사람으로 쳐져 이 좁힘이 풀린다(업무도 함께).
 */
export async function hqColleagues(u: SessionUser, sql: Sql): Promise<string[]> {
  if (u.isDemo) return [];
  const rows = await sql<{ id: string }[]>`
    with hq as (select id from org_units where type = 'hq' and tenant = ${tenantOf(u)}),
    me as (select (${u.role} in ('owner','admin')) or exists (select 1 from memberships m where m.user_id = ${u.id} and m.org_unit_id in (select id from hq)) as ok)
    select u.id from users u, me where me.ok and u.status = 'active' and u.tenant = ${tenantOf(u)} and u.id <> ${u.id}
      and (u.role in ('owner','admin') or exists (select 1 from memberships m where m.user_id = u.id and m.org_unit_id in (select id from hq)))
      and (not (${ownOnlySql(sql, u)} and exists (select 1 from teams ut where ut.tenant = ${tenantOf(u)} and not ut.archived))
        or exists (select 1 from team_members stm where stm.user_id = u.id and stm.team_id in (${myTeamsSql(sql, u)})))`;
  return rows.map((r) => r.id);
}
/**
 * 내 것 말고 개인 일정이 보이는 사람들 — 일정 목록·일정 한 건 열기·캘린더 화면의 사람 칩·달성 통계가 모두 이 한 곳을 쓴다.
 * 격리 팀 구성원 = 같은 격리 팀 사람만, 그 밖 = hqColleagues(본사 사람끼리 · '직원은 자기 부서·팀만'이면 자기 부서·팀 사람).
 */
export async function scheduleMates(u: SessionUser, sql: Sql, sc?: TeamScope): Promise<string[]> {
  sc ??= await teamScope(u, sql);
  return sc.isolated ? sc.mates : hqColleagues(u, sql);
}
/**
 * 일정 한 건 열기(회의 메모·회의록·첨부까지 열림)와 달성 통계용 — 목록과 같은 사람들이되, 격리 팀은 예전에 열리던 범위(본사 사람끼리) 안에서만.
 * 예전에는 격리 팀도 hqColleagues 로만 판단했다. 목록 기준(같은 격리 팀 사람)을 그대로 쓰면 조직이 여러 개인 회사에서 본사 조직 밖 팀 동료의 일정 상세가
 * 새로 열리므로 두 기준이 겹치는 사람만 남긴다 — 누구에게도 전보다 더 열리지 않는다.
 */
export async function scheduleMatesStrict(u: SessionUser, sql: Sql, sc?: TeamScope): Promise<string[]> {
  sc ??= await teamScope(u, sql);
  const hq = await hqColleagues(u, sql);
  if (!sc.isolated) return hq;
  const mates = new Set(sc.mates);
  return hq.filter((id) => mates.has(id));
}
