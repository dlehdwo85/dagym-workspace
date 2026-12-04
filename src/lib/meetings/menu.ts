/**
 * 12/04 대표 승인 — 화상회의 메뉴 한 화면(/meetings)과 대화방 [회의] 단추의 서버 쪽.
 *  · meetingsOverview: 지금 진행 중(참여 띠) · 예정 회의(화상회의가 붙은 일정) · 지난 회의(내가 참가했거나 만든 것)
 *  · roomMeeting: 대화방에서 회의를 열고 회의 주소를 그 방에 메시지로 올림
 * 권한: 모두 서버에서 거른다 — 내가 지금 볼 수 없는 일정·대화방의 회의는 목록에 없거나(진행 중·예정) 이름 없이(지난 회의) 나온다. 다른 회사 것은 아예 없음.
 * 화상회의가 꺼진 회사는 404(있는 줄도 모르게) — [바로 회의] 단추가 보이는 조건(meetingsOn)과 같다.
 */
import { db, type Sql } from '../db';
import { dtf } from '../dtf';
import { notFound } from '../errors';
import { tenantOf, type SessionUser } from '../types';
import { createMeeting, meetingsOn } from './index';

const NF = '회의를 찾을 수 없습니다';
const UPCOMING_DAYS = 30, UPCOMING_MAX = 20, PAST_MAX = 30;
type Kind = 'event' | 'room' | 'instant' | 'personal';
type Row = { id: string; code: string; kind: Kind; title: string; status: string; event_id: string | null; room_id: string | null; host_id: string | null; created_by: string | null; started_at: Date | null; ended_at: Date | null };
const pathOf = (code: string) => `/meet/${code}`;
const KIND_LABEL: Record<Kind, string> = { event: '일정 회의', room: '대화방 회의', instant: '바로 회의', personal: '내 회의실' };

/** 그 대화방을 지금 볼 수 있나(읽기만 — loadRoom 처럼 방에 넣지 않는다) */
async function canSeeRoom(u: SessionUser, roomId: string, sql: Sql) {
  const [r] = await sql<{ id: string; tenant: string; kind: string; task_id: string | null; team_id: string | null; name: string | null }[]>`select id, tenant, kind, task_id, team_id, name from chat_rooms where id = ${roomId}`;
  if (!r || r.tenant !== tenantOf(u)) return null;
  if (r.kind === 'task') {
    if (!r.task_id) return null;
    const ok = await (await import('../access')).loadTaskForUser(u, r.task_id, sql).then(() => true).catch(() => false);
    return ok ? r : null;
  }
  if (r.kind === 'team') return (await sql`select 1 from team_members where team_id = ${r.team_id} and user_id = ${u.id}`).length ? r : null;
  return (await sql`select 1 from chat_members where room_id = ${r.id} and user_id = ${u.id}`).length ? r : null;
}
/** 그 일정을 지금 볼 수 있나(남의 비공개 일정은 못 보는 것으로) */
async function canSeeEvent(u: SessionUser, eventId: string, sql: Sql) {
  return (await import('../events')).loadEvent(u, eventId, sql).then((x) => x.event).catch(() => null);
}

/** ① 지금 진행 중 — 안에 사람이 있는(최근 2분 안 신호) 회의 가운데 내가 들어갈 수 있는 것(화상회의 메뉴·홈 띠 같은 규칙) */
async function liveFor(u: SessionUser, sql: Sql) {
  const t = tenantOf(u);
  const liveRows = await sql<(Row & { inside: number })[]>`
    select m.id, m.code, m.kind, m.title, m.status, m.event_id, m.room_id, m.host_id, m.created_by, m.started_at, m.ended_at, a.inside
    from meetings m cross join lateral (select count(*)::int as inside from meeting_participants x
      where x.meeting_id = m.id and x.state in ('admitted', 'joined') and x.last_seen_at > now() - interval '2 minutes') a
    where m.tenant = ${t} and m.status = 'live' and a.inside > 0 order by m.started_at desc nulls last limit 30`;
  const live: { id: string; path: string; title: string; kind: Kind; kindLabel: string; inside: number; startedAt: Date | null }[] = [];
  for (const m of liveRows) {
    let title = m.title;
    if (m.kind === 'event') { const e = m.event_id ? await canSeeEvent(u, m.event_id, sql) : null; if (!e) continue; title = e.title; }
    else if (m.kind === 'room') { if (!m.room_id || !(await canSeeRoom(u, m.room_id, sql))) continue; }
    // 바로 회의·내 회의실은 주소를 받은 사람만 아는 회의 — 내가 열었거나 이미 들어간 적 있는 것만
    else if (m.host_id !== u.id && m.created_by !== u.id && !(await sql`select 1 from meeting_participants where meeting_id = ${m.id} and user_id = ${u.id} and state in ('admitted', 'joined', 'left')`).length) continue;
    live.push({ id: m.id, path: pathOf(m.code), title: title || KIND_LABEL[m.kind], kind: m.kind, kindLabel: KIND_LABEL[m.kind], inside: m.inside, startedAt: m.started_at });
  }
  return live;
}

/** ② 예정 회의 — from~to 사이에 걸친, 내가 볼 수 있는 일정(캘린더와 같은 규칙) 가운데 화상회의가 붙은 것. 남의 비공개 일정은 뺀다 */
async function upcomingFor(u: SessionUser, from: Date, to: Date, sql: Sql, liveIds: Set<string>) {
  const evs = (await (await import('../events')).listEvents(u, from, to)).filter((e: any) => !e.masked && e.meetingUrl && e.kind !== 'task_block');
  const masters = [...new Set(evs.map((e: any) => (e.seriesId ?? e.id) as string))];
  const ems = masters.length ? await sql<Row[]>`select id, code, kind, title, status, event_id, room_id, host_id, created_by, started_at, ended_at from meetings
    where tenant = ${tenantOf(u)} and kind = 'event' and status <> 'ended' and event_id = any(${masters}::uuid[])` : [];
  return evs.flatMap((e: any) => {
    const m = ems.find((x) => x.event_id === (e.seriesId ?? e.id));
    if (!m) return [];
    return [{ id: m.id, path: pathOf(m.code), title: (e.title as string) || '화상회의', start: e.start as Date, end: e.end as Date, allDay: !!e.allDay, recurring: !!e.recurring,
      eventId: e.id as string, calendarName: (e.calendarName as string) || '', people: (e.attendees as unknown[]).length, mine: e.createdBy === u.id || (e.attendees as { user_id: string }[]).some((a) => a.user_id === u.id),
      live: liveIds.has(m.id) }];
  });
}

/** 서울 날짜로 내일 0시 */
function seoulDayEnd(now: Date) {
  const d = dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(now);
  return new Date(new Date(`${d}T00:00:00+09:00`).getTime() + 86_400_000);
}
const SOON_MIN = 10;

/**
 * #207 홈 화상회의 입구(대표 승인): '오늘 회의' 칸 숫자 + 진행 중 회의 띠.
 *  · live: 지금 진행 중(화상회의 메뉴와 같은 규칙) · today: 오늘(서울) 아직 끝나지 않은 화상회의 일정
 *  · soon: 진행 중이 아닌데 10분 안에 시작하거나 시작 시각이 지난 일정 회의 — 띠에 '곧 시작'으로
 * 지난 회의·회의록은 읽지 않는다(홈은 가볍게). 화상회의가 꺼진 회사는 404.
 */
export async function meetingsToday(u: SessionUser) {
  if (!meetingsOn(tenantOf(u))) throw notFound(NF);
  const sql = db(); const now = new Date();
  const live = await liveFor(u, sql);
  const liveIds = new Set(live.map((x) => x.id));
  const today = (await upcomingFor(u, now, seoulDayEnd(now), sql, liveIds)).filter((x) => new Date(x.end).getTime() > now.getTime())
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime()).slice(0, UPCOMING_MAX)
    .map((x) => ({ id: x.id, path: x.path, title: x.title, start: x.start, end: x.end, allDay: x.allDay, live: x.live,
      soon: !x.live && !x.allDay && new Date(x.start).getTime() <= now.getTime() + SOON_MIN * 60_000 }));
  // 칸 숫자 = 지금 진행 중 + 오늘 남은 일정 회의(같은 회의는 한 번)
  const count = live.length + new Set(today.filter((x) => !liveIds.has(x.id)).map((x) => `${x.id}|${new Date(x.start).getTime()}`)).size;
  return { live: live.map(({ id, path, title, kindLabel, inside }) => ({ id, path, title, kindLabel, inside })), today, count, soonMin: SOON_MIN };
}

export async function meetingsOverview(u: SessionUser) {
  const t = tenantOf(u);
  if (!meetingsOn(t)) throw notFound(NF);
  const sql = db();
  const live = await liveFor(u, sql);
  const now = new Date();
  const liveIds = new Set(live.map((x) => x.id));
  const upcoming = (await upcomingFor(u, now, new Date(now.getTime() + UPCOMING_DAYS * 86_400_000), sql, liveIds)).slice(0, UPCOMING_MAX);

  // ③ 지난 회의 — 참가 기록 기준(내가 들어간 적 있음) 또는 내가 만든·주최한 것. 지금 진행 중인 것은 위 띠에
  const pastRows = await sql<(Row & { my_seconds: number | null; joined: boolean; people: number; last_at: Date | null })[]>`
    select m.id, m.code, m.kind, m.title, m.status, m.event_id, m.room_id, m.host_id, m.created_by, m.started_at, m.ended_at,
      me.seconds as my_seconds, (me.first_joined_at is not null) as joined, a.people, a.last_at
    from meetings m
    left join meeting_participants me on me.meeting_id = m.id and me.user_id = ${u.id}
    cross join lateral (select count(*) filter (where x.first_joined_at is not null)::int as people, max(coalesce(x.left_at, x.last_seen_at)) as last_at,
        count(*) filter (where x.state in ('admitted', 'joined') and x.last_seen_at > now() - interval '2 minutes')::int as inside
      from meeting_participants x where x.meeting_id = m.id) a
    where m.tenant = ${t} and m.started_at is not null and a.inside = 0
      and (me.first_joined_at is not null or m.created_by = ${u.id} or m.host_id = ${u.id})
    order by coalesce(m.ended_at, a.last_at, m.started_at) desc limit ${PAST_MAX}`;
  const past: { id: string; title: string; kind: Kind; kindLabel: string; hidden: boolean; at: Date; startedAt: Date | null; endedAt: Date | null; people: number; joined: boolean; myMinutes: number | null;
    open: boolean; path: string | null; eventId: string | null; roomId: string | null; minutes: boolean; meetingMinutes: boolean; summary: string | null; minutesPending: boolean }[] = [];
  // #208 화상회의에서 만든 AI 회의록(회의에 붙음) — 한 줄 요약
  const ids = pastRows.map((m) => m.id);
  const mm = ids.length ? await sql<{ meeting_id: string; summary: string }[]>`select distinct on (meeting_id) meeting_id, summary from event_minutes
    where tenant = ${t} and meeting_id = any(${ids}::uuid[]) order by meeting_id, created_at desc` : [];
  // #217 기기 받아쓰기 글이 남았는데 회의록을 아직 안 만든 회의(회의가 끝났거나 켠 사람이 나가지 않고 사라짐)
  const pend = new Set(ids.length ? (await sql<{ id: string }[]>`select m.id from meetings m where m.id = any(${ids}::uuid[]) and m.minutes_run is not null
    and exists (select 1 from meeting_lines l where l.meeting_id = m.id and l.run_id = m.minutes_run)`).map((x) => x.id) : []);
  const firstLine = (x: string) => { const l = x.split('\n').map((y) => y.replace(/^[-•*\s]+/, '').trim()).find(Boolean) ?? ''; return l.length > 120 ? `${l.slice(0, 119)}…` : l; };
  for (const m of pastRows) {
    let title = m.title, hidden = false, eventId: string | null = null, roomId: string | null = null, minutes = false;
    if (m.kind === 'event') {
      const e = m.event_id ? await canSeeEvent(u, m.event_id, sql) : null;
      if (e) { title = e.title; eventId = e.id; minutes = (await sql`select 1 from event_minutes where event_id = ${e.id} limit 1`).length > 0; }
      else { hidden = true; title = ''; } // 지금은 볼 수 없는 일정(지워졌거나 참석자에서 빠짐) — 이름 없이
    } else if (m.kind === 'room') {
      if (m.room_id && (await canSeeRoom(u, m.room_id, sql))) roomId = m.room_id; else { hidden = true; title = ''; }
    }
    const open = m.status !== 'ended' && !hidden; // 아직 닫지 않은 회의(반복 일정·내 회의실·대화방) — 같은 주소로 다시 들어갈 수 있음
    past.push({ id: m.id, title: title || KIND_LABEL[m.kind], kind: m.kind, kindLabel: KIND_LABEL[m.kind], hidden, at: m.ended_at ?? m.last_at ?? m.started_at!, startedAt: m.started_at, endedAt: m.ended_at,
      people: m.people, joined: m.joined, myMinutes: m.joined ? Math.round((m.my_seconds ?? 0) / 60) : null, open, path: open ? pathOf(m.code) : null, eventId, roomId, minutes,
      ...((x) => ({ meetingMinutes: !!x && !hidden, summary: x && !hidden ? firstLine(x.summary) : null }))(mm.find((y) => y.meeting_id === m.id)),
      minutesPending: !hidden && m.joined && pend.has(m.id) });
  }
  // #208 이번 달 회사 AI 회의록 녹음 한도 — #217 녹음 받아쓰기(고급)를 켠 회사만 · 기기 받아쓰기는 한도 밖
  const { aiEnabled } = await import('../ai/provider');
  const minutesOn = aiEnabled() && !u.isDemo;
  const minutesQuota = minutesOn && (await (await import('./minutes')).audioReady(t)) ? await (await import('../ai/meetingMinutes')).minutesQuota(t, sql) : null;
  return { live, upcoming, past, upcomingDays: UPCOMING_DAYS, minutesOn, minutesQuota };
}

/**
 * 대화방 머리 [회의]: 그 방의 회의를 열고(이미 열린 회의가 있으면 그것) 회의 주소를 방에 메시지로 올린다 → 누른 사람은 바로 들어감.
 * 1:1·단체·팀·회사·업무 대화방 모두. 같은 주소를 10분 안에 또 올리지는 않는다(여러 번 눌러도 방이 도배되지 않게).
 */
export async function roomMeeting(u: SessionUser, roomId: string) {
  if (!meetingsOn(tenantOf(u))) throw notFound(NF);
  const sql = db(); const C = await import('../chat');
  const r = await C.loadRoom(u, roomId, sql); // 못 보는 방·다른 회사 방은 404
  // 회의 이름은 회의 주소를 받은 사람(손님 포함)에게 보이므로 1:1·업무 대화방은 사람·업무 이름을 넣지 않는다
  const title = r.kind === 'dm' ? '1:1 화상회의' : r.kind === 'task' ? '업무 대화 화상회의' : r.name || '대화방 화상회의';
  const m = await createMeeting(u, { kind: 'room', roomId: r.id, title });
  const recent = await sql`select 1 from chat_messages where room_id = ${r.id} and deleted_at is null and created_at > now() - interval '10 minutes' and position(${m.url} in body) > 0 limit 1`;
  let posted = false;
  if (!recent.length) { await C.sendMessage(u, r.id, { body: `화상회의를 열었습니다. 아래 주소를 누르면 바로 들어옵니다.\n${m.url}` }); posted = true; }
  return { id: m.id, code: m.code, url: m.url, path: pathOf(m.code), title: m.title, created: m.created, posted };
}
