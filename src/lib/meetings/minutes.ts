/**
 * #208 (대표 12/05 "화상회의에서 진행한 회의내용을 정리하는 AI 기능을 구현하고 싶습니다") — 회의 화면에서 바로 AI 회의록.
 * 흐름: 회의 중 직원이 [AI 회의록] → 동의 창 → 녹음 시작(참가자 모두에게 '녹음 중' + 채팅 안내) → 끝/나가기 → 녹음을 올려 받아쓰기·요약
 * → 회의록(요약·결정 사항·할 일 후보) → 할 일 [업무로] · 화상회의 › 지난 회의에 한 줄 요약.
 * 받아쓰기·요약은 일정 회의록(ai/meetingMinutes.ts)과 같은 함수 — 1회 60분 · 회사 월 녹음 한도 · 회사/사람 AI 한도 · 녹음 원본은 받아쓴 뒤 지움.
 * 보는 사람: 그 회의에 들어갔던 직원 · 주최자 · 만든 사람(손님은 회의록을 못 봄). 일정 회의(반복 아님)는 그 일정 화면의 회의록에도 함께 보인다.
 * #217 기본 방식 = 기기 받아쓰기(deviceMinutes.ts, 받아쓰기 비용·녹음 파일 없음). 녹음 받아쓰기(위 흐름)는 회사 기능 minutes_audio 를 운영사가 켠 회사만.
 */
import { z } from 'zod';
import { db, type Sql } from '../db';
import { zUuid } from '../api';
import { HttpError, badRequest, forbidden, notFound } from '../errors';
import { denyDemo } from '../access';
import type { SessionUser } from '../types';
import { aiEnabled } from '../ai/provider';
import { sttConfigured } from '../ai/stt';
import { MAX_SEC, deviceHourKrw, minutesQuota, minutesRow, perMinKrw, summarizeRecording } from '../ai/meetingMinutes';
import { DEVICE_STALE_MIN, REC_STALE_MIN, meetingWithMe, recState, systemChat, type MeetingRow } from './index';
import { DEVICE_MAX_MIN, canUseAi, inRoom, runLines, wasIn } from './deviceMinutes';

export const meetingMinutesInput = z.object({ audioFileId: zUuid, duration: z.number().min(1).max(MAX_SEC).optional() });
export const recInput = z.object({ mode: z.enum(['device', 'audio']).default('device') });
/** #217 녹음 받아쓰기(고급): 받아쓰기 서비스가 설정되고 운영사가 이 회사에 켜 둔 때만 */
export async function audioReady(tenant: string) {
  if (!sttConfigured() || !aiEnabled()) return false;
  return (await import('../features')).featureOn(tenant, 'minutes_audio');
}

/** 회의록을 볼 수 있는 사람: 들어갔던 직원 · 주최자 · 만든 사람 */
async function viewer(u: SessionUser, id: string, sql: Sql) {
  const a = await meetingWithMe(u, id, sql);
  if (!(wasIn(a.p) || inRoom(a.p) || a.m.host_id === u.id || a.m.created_by === u.id)) throw forbidden('이 회의에 들어갔던 사람만 회의록을 볼 수 있습니다');
  return a;
}
export async function titleOf(sql: Sql, m: MeetingRow) {
  if (m.kind === 'event' && m.event_id) {
    const [e] = await sql<{ title: string; rrule: string | null }[]>`select title, rrule from events where id = ${m.event_id} and deleted_at is null`;
    if (e) return { title: e.title || m.title || '화상회의', eventId: e.rrule ? null : m.event_id }; // 반복 일정은 회차를 알 수 없어 회의에만 붙임
  }
  return { title: m.title || '화상회의', eventId: null as string | null };
}

/**
 * 회의 화면·지난 회의: 이 회의의 회의록(최근 5건) + 이번 달 녹음 한도 + 지금 켜져 있는지
 * #217 + 기기 받아쓰기: 받아 적은 줄 수 · 회의록을 아직 안 만든 글(pending: 회의가 끝났거나 켠 사람이 사라짐) · 내 말 넣기/빼기
 */
export async function meetingMinutes(u: SessionUser, id: string) {
  const sql = db(); const { m, p, isHost } = await viewer(u, id, sql);
  const rows = await sql<any[]>`select x.*, w.name as created_by_name from event_minutes x left join users w on w.id = x.created_by
    where x.meeting_id = ${m.id} and x.tenant = ${m.tenant} order by x.created_at desc limit 5`;
  const ai = await canUseAi(u), audio = await audioReady(m.tenant), rec = await recState(sql, m, u.id);
  const run = m.minutes_mode === 'audio' ? { n: 0, from: null, to: null } : await runLines(sql, m);
  const pending = !rec && run.n ? { lines: run.n, from: run.from, to: run.to, canMake: ai && (wasIn(p) || inRoom(p)), canDrop: isHost || m.minutes_by === u.id || (m.minutes_by == null && (wasIn(p) || inRoom(p))) } : null;
  return { items: rows.map(minutesRow), quota: await minutesQuota(m.tenant, sql), perMinKrw: perMinKrw(), deviceHourKrw: deviceHourKrw(), maxSec: MAX_SEC, deviceMaxMin: DEVICE_MAX_MIN,
    sttReady: audio, audioReady: audio, deviceReady: aiEnabled(),
    canRecord: inRoom(p) && m.status !== 'ended' && ai, rec, lines: rec?.mode === 'device' ? run.n : 0,
    canFinish: !!rec && (rec.mine || isHost), pending, myOk: p?.minutes_ok ?? null };
}

/**
 * [AI 회의록] 켜기 — 한 회의에 한 사람만(켠 사람이 끝내거나 시간이 지나면 풀림). 참가자 모두에게 채팅 안내
 * #217 mode: device(기본, 각자 기기가 자기 말만 받아 적음 · 3시간까지 · 녹음 한도 밖) | audio(녹음 받아쓰기 · 60분 · 회사 월 녹음 한도 · minutes_audio 켠 회사만)
 */
export async function startMinutesRec(u: SessionUser, id: string, i: z.infer<typeof recInput> = { mode: 'device' }) {
  denyDemo(u);
  const sql = db(); const { m, p } = await meetingWithMe(u, id, sql);
  if (m.status === 'ended') throw new HttpError(410, 'ended', '회의가 끝났습니다');
  if (!inRoom(p)) throw forbidden('회의에 들어온 뒤에 켤 수 있습니다');
  if (!aiEnabled()) throw notFound();
  await (await import('../menuPerms')).requireMenu(u, 'assistant', 'use');
  const mode = i.mode;
  const q = await minutesQuota(m.tenant, sql);
  if (mode === 'audio') {
    if (!(await audioReady(m.tenant))) throw new HttpError(403, 'audio_off', '녹음 받아쓰기는 이 회사에서 쓰지 않습니다 — 기기 받아쓰기로 켜 주세요');
    if (q.usedMin >= q.capMin) throw new HttpError(429, 'minutes_quota', `이번 달 회의록 녹음 한도(${q.capMin}분)를 다 썼습니다 — 다음 달 1일에 다시 쓸 수 있습니다.`);
  }
  const before = await recState(sql, m, u.id);
  if (before && before.mode !== mode && before.mine) throw new HttpError(409, 'rec_busy', '이미 다른 방식으로 켜 두었습니다 — 끈 뒤 다시 켜 주세요');
  // 회의록을 아직 안 만든 기기 받아쓰기 글이 있으면 먼저 만들거나 버리게(예전 회의 글이 새 회의록에 섞이지 않게)
  if (!before) { const old = mode === 'device' || m.minutes_run ? await runLines(sql, m) : { n: 0 }; if (old.n) throw new HttpError(409, 'minutes_pending', '지난번 받아 적은 글이 아직 회의록으로 만들어지지 않았습니다 — [회의록 만들기]나 [버리기]를 먼저 해 주세요'); }
  const stale = mode === 'device' ? DEVICE_STALE_MIN : REC_STALE_MIN;
  const r = await sql`update meetings set minutes_by = ${u.id}, minutes_at = now(), minutes_mode = ${mode},
      minutes_run = case when ${mode} = 'device' then coalesce(case when minutes_by = ${u.id} and minutes_mode = 'device' then minutes_run end, gen_random_uuid()) else null end
    where id = ${m.id} and (minutes_by is null or minutes_by = ${u.id} or minutes_at is null
      or minutes_at < now() - make_interval(mins => case when minutes_mode = 'device' then ${DEVICE_STALE_MIN}::int else ${REC_STALE_MIN}::int end)) returning id`;
  if (!r.length) throw new HttpError(409, 'rec_busy', `${before?.name ?? '다른 사람'}님이 이미 AI 회의록을 켜 두었습니다`);
  if (!before?.mine) {
    await systemChat(sql, m.id, mode === 'device'
      ? `${u.name}님이 AI 회의록을 켰습니다 — 각자 기기가 자기 말을 받아 적습니다(녹음 파일 없음). 손님은 동의한 경우에만 들어갑니다. 이어폰을 쓰면 더 정확합니다`
      : `${u.name}님이 AI 회의록 녹음을 시작했습니다 — 회의가 끝나면 요약·결정 사항·할 일이 회의록으로 남습니다(녹음 원본은 받아쓴 뒤 지움)`);
    await sql`insert into meeting_log (meeting_id, participant_id, kind, by_user, data) values (${m.id}, ${p!.id}, 'minutes_start', ${u.id}, ${sql.json({ mode })})`;
  }
  const [cur] = await sql<MeetingRow[]>`select * from meetings where id = ${m.id}`;
  return { rec: await recState(sql, cur, u.id), quota: q, maxSec: mode === 'device' ? DEVICE_MAX_MIN * 60 : MAX_SEC, stale,
    leftSec: mode === 'device' ? DEVICE_MAX_MIN * 60 : Math.max(0, Math.min(MAX_SEC, Math.floor((q.capMin - q.usedMin) * 60))) };
}

/** 끄기(회의록을 만들지 않고) — 켠 사람·주최자. #217 기기 받아쓰기는 받아 적은 글도 지움(회의가 끝난 뒤 '만들기 대기' 글 버리기도 이것) */
export async function stopMinutesRec(u: SessionUser, id: string) {
  const sql = db(); const { m, p, isHost } = await meetingWithMe(u, id, sql);
  // 켠 사람·주최자 · 켠 사람이 없는 '만들기 대기' 글은 그 회의에 들어갔던 직원
  const mine = isHost ? sql`` : wasIn(p) || inRoom(p) ? sql`and (minutes_by = ${u.id} or (minutes_by is null and minutes_run is not null))` : sql`and minutes_by = ${u.id}`;
  const r = await sql<{ run: string | null }[]>`update meetings x set minutes_by = null, minutes_at = null, minutes_mode = null, minutes_run = null
    from (select minutes_run as run from meetings where id = ${m.id}) old
    where x.id = ${m.id} and (x.minutes_by is not null or x.minutes_run is not null) ${mine} returning old.run`;
  if (r[0]?.run) await sql`delete from meeting_lines where meeting_id = ${m.id} and run_id = ${r[0].run}`;
  if (r.length && m.status !== 'ended' && m.minutes_by) await systemChat(sql, m.id, m.minutes_mode === 'device' ? `${u.name}님이 AI 회의록을 껐습니다 — 받아 적은 글은 지웠습니다` : `${u.name}님이 AI 회의록 녹음을 멈췄습니다`);
  return { ok: true, stopped: r.length > 0 };
}

/** 녹음 → 회의록. 녹음한 직원이(회의가 끝난 뒤에도) 올린다 */
export async function makeMeetingMinutes(u: SessionUser, id: string, i: z.infer<typeof meetingMinutesInput>) {
  denyDemo(u);
  if (!aiEnabled()) throw notFound();
  await (await import('../menuPerms')).requireMenu(u, 'assistant', 'use');
  const sql = db(); const { m, p } = await meetingWithMe(u, id, sql);
  if (!(wasIn(p) || inRoom(p))) throw forbidden('이 회의에 들어갔던 직원만 회의록을 만들 수 있습니다');
  // 받아쓰기가 실패해도 '녹음 중'이 남지 않게 먼저 내림
  const cleared = await sql`update meetings set minutes_by = null, minutes_at = null, minutes_mode = null where id = ${m.id} and minutes_by = ${u.id} and minutes_run is null returning id`;
  const people = await sql<{ name: string }[]>`select coalesce(w.name, x.guest_name) as name from meeting_participants x left join users w on w.id = x.user_id
    where x.meeting_id = ${m.id} and x.first_joined_at is not null order by x.first_joined_at`;
  const { title, eventId } = await titleOf(sql, m);
  const when = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(m.started_at ?? Date.now()));
  const r = await summarizeRecording(u, sql, { audioFileId: i.audioFileId, duration: i.duration, title, when, names: people.map((x) => x.name) });
  const [row] = await sql<any[]>`insert into event_minutes (tenant, event_id, occ, meeting_id, created_by, duration_sec, stt_model, transcript, summary, decisions, todos, cost_usd, source)
    values (${m.tenant}, ${eventId}, '', ${m.id}, ${u.id}, ${r.secs}, ${r.sttModel}, ${r.transcript.slice(0, 200000)}, ${r.summary}, ${sql.json(r.decisions)}, ${sql.json(r.todos as never)}, ${r.costUsd}, 'audio')
    returning *`;
  await systemChat(sql, m.id, `AI 회의록을 만들었습니다 — 화상회의 › 지난 회의에서 볼 수 있습니다`);
  await sql`insert into meeting_log (meeting_id, participant_id, kind, by_user, data) values (${m.id}, ${p?.id ?? null}, 'minutes_done', ${u.id}, ${sql.json({ minutesId: row.id, secs: r.secs, source: 'audio', wasOn: cleared.length > 0 })})`;
  await (await import('../ai/guard')).userBudgetAlerts(u, sql).catch(() => {});
  return { ok: true, minutes: minutesRow({ ...row, created_by_name: u.name }), quota: await minutesQuota(m.tenant, sql) };
}

/** 할 일 후보 → 업무(한 번만). 담당 = 회의에 들어온 직원 가운데 이름이 같은 사람, 없거나 맡길 수 없으면 나 */
export async function minutesTodoToTask(u: SessionUser, id: string, minutesId: string, index: number) {
  denyDemo(u);
  const sql = db(); const { m } = await viewer(u, id, sql);
  if (!zUuid.safeParse(minutesId).success) throw notFound('회의록을 찾을 수 없습니다');
  const [x] = await sql<any[]>`select * from event_minutes where id = ${minutesId} and meeting_id = ${m.id} and tenant = ${m.tenant}`;
  if (!x) throw notFound('회의록을 찾을 수 없습니다');
  const todo = (x.todos ?? [])[index] as { title: string; assignee: string | null; due: string | null; detail: string } | undefined;
  if (!todo) throw badRequest('할 일을 찾을 수 없습니다');
  const done = (x.todo_tasks ?? {})[String(index)] as string | undefined;
  if (done) {
    const [t] = await sql<{ id: string }[]>`select id from tasks where id = ${done} and deleted_at is null`;
    if (t) return { taskId: t.id, already: true };
  }
  const [who] = todo.assignee ? await sql<{ id: string; name: string }[]>`select w.id, w.name from meeting_participants x join users w on w.id = x.user_id
    where x.meeting_id = ${m.id} and x.first_joined_at is not null and w.status = 'active' and w.tenant = ${m.tenant} and w.name = ${todo.assignee} limit 1` : [];
  const { title } = await titleOf(sql, m);
  const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' }).format(new Date(x.created_at));
  const base = { title: todo.title.slice(0, 200), description: [todo.detail, `회의록: ${title} (${date})`].filter(Boolean).join('\n\n'), dueDate: todo.due ?? null };
  const { createTask } = await import('../tasks');
  let task: { id: string }; let assigned = who?.name ?? u.name;
  try { task = await createTask(u, { ...base, assigneeId: who?.id ?? u.id }); }
  catch (e) {
    if (!(e instanceof HttpError) || e.status !== 403 || !who || who.id === u.id) throw e;
    task = await createTask(u, { ...base, description: `${base.description}\n\n담당 후보: ${who.name}`, assigneeId: u.id }); assigned = u.name; // 그 사람에게 맡길 권한이 없으면 내 업무로(후보 이름은 설명에)
  }
  await sql`update event_minutes set todo_tasks = todo_tasks || ${sql.json({ [String(index)]: task.id })} where id = ${x.id}`;
  return { taskId: task.id, already: false, assignee: assigned };
}
