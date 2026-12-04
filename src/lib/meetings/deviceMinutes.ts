/**
 * #217 (대표 12/05 '무료 방식이 나올 때까지 기다림' · 데스크톱 추천안 · 손님은 동의 체크하면 포함 — 대표 '추천대로') AI 회의록 기본 = 기기 받아쓰기.
 * 회의록을 켜면 참가자마다 자기 기기(브라우저 음성 인식)가 자기 마이크 말만 받아 적어 5초마다 [얼마 전에 · 문장]을 올린다 → meeting_lines.
 * 회의록을 만들면 시간순으로 합치고(울림으로 다른 사람 기기에 두 번 들어간 줄은 하나만) 요약한 뒤 줄은 지운다(받아쓴 글은 회의록에 남음).
 * 녹음 파일·받아쓰기 서비스 비용이 없고 회사 월 녹음 한도에 들어가지 않는다(요약은 회사/사람 AI 한도).
 * 손님은 '내 말도 회의록에 넣는 데 동의'를 고른 뒤에만 · 직원은 기본 포함, [빼기]를 고르면 빠짐(이미 받아 적은 그 사람 줄도 지움).
 */
import { z } from 'zod';
import { db, type Sql } from '../db';
import { HttpError, badRequest, forbidden, notFound } from '../errors';
import { denyDemo } from '../access';
import type { SessionUser } from '../types';
import { aiEnabled } from '../ai/provider';
import { minutesQuota, minutesRow, summarizeLines, type SaidLine } from '../ai/meetingMinutes';
import { guestOf, meetingWithMe, recState, systemChat, type MeetingRow, type PartRow } from './index';

export const LINES_PER_POST = 20, LINE_MAX = 500, CHARS_PER_MIN = 2000, RUN_MAX_LINES = 6000, DEVICE_MAX_MIN = 180;
export const linesInput = z.object({
  lines: z.array(z.object({ ago: z.number().int().min(0).max(120_000), text: z.string().max(2000) })).min(1).max(LINES_PER_POST),
});
export const consentInput = z.object({ consent: z.boolean() });

export const inRoom = (p: PartRow | null) => !!p && (p.state === 'joined' || p.state === 'admitted');
export const wasIn = (p: PartRow | null) => !!p && !!p.first_joined_at && p.state !== 'removed';
const clean = (t: string) => t.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LINE_MAX);

/** 지금 받아쓰기 묶음의 줄 수·처음·마지막 시각 */
export async function runLines(sql: Sql, m: Pick<MeetingRow, 'id' | 'minutes_run'>) {
  if (!m.minutes_run) return { n: 0, from: null as Date | null, to: null as Date | null };
  const [r] = await sql<{ n: number; from: Date | null; to: Date | null }[]>`select count(*)::int n, min(said_at) as from, max(said_at) as to
    from meeting_lines where meeting_id = ${m.id} and run_id = ${m.minutes_run}`;
  return r;
}

/** 줄 올리기(직원·손님 공통): 회의에 들어와 있고 · 기기 받아쓰기가 켜져 있고 · 동의한 사람만 · 1분에 2,000자 · 한 묶음 6,000줄 */
async function addLines(sql: Sql, m0: MeetingRow, p: PartRow | null, speaker: string, guest: boolean, i: z.infer<typeof linesInput>) {
  if (m0.status === 'ended') throw new HttpError(410, 'ended', '회의가 끝났습니다');
  if (!inRoom(p)) throw forbidden('회의에 들어온 뒤에 보낼 수 있습니다');
  const [m] = await sql<MeetingRow[]>`select * from meetings where id = ${m0.id}`;
  const rec = await recState(sql, m, null);
  if (!rec || rec.mode !== 'device' || !m.minutes_run) throw new HttpError(409, 'rec_off', 'AI 회의록이 꺼져 있습니다');
  if (guest ? p!.minutes_ok !== true : p!.minutes_ok === false) throw forbidden(guest ? '회의록에 넣는 데 동의한 손님만 보낼 수 있습니다' : '회의록에서 빼기를 골랐습니다');
  const lines = i.lines.map((l) => ({ ago: l.ago, text: clean(l.text) })).filter((l) => l.text);
  if (!lines.length) return { ok: true, saved: 0 };
  const chars = lines.reduce((a, l) => a + l.text.length, 0);
  const [{ used, total }] = await sql<{ used: number; total: number }[]>`select
      coalesce(sum(char_length(body)) filter (where participant_id = ${p!.id} and created_at > now() - interval '1 minute'), 0)::int used, count(*)::int total
    from meeting_lines where meeting_id = ${m.id} and run_id = ${m.minutes_run}`;
  if (used + chars > CHARS_PER_MIN) throw new HttpError(429, 'too_many', '받아 적은 글이 너무 많습니다 — 잠시 뒤 다시 보냅니다');
  if (total + lines.length > RUN_MAX_LINES) throw new HttpError(409, 'too_long', '회의록 한 번에 받아 적을 수 있는 양을 넘었습니다 — 회의록을 만든 뒤 다시 켜 주세요');
  const since = new Date(m.minutes_at!).getTime() - 60_000, now = Date.now();
  const rows = lines.map((l) => ({ meeting_id: m.id, run_id: m.minutes_run!, participant_id: p!.id, speaker: speaker.slice(0, 80), guest,
    said_at: new Date(Math.max(since, now - l.ago)), body: l.text }));
  await sql`insert into meeting_lines ${sql(rows)}`;
  return { ok: true, saved: rows.length };
}
export async function postLines(u: SessionUser, id: string, i: z.infer<typeof linesInput>) {
  denyDemo(u);
  const sql = db(); const { m, p } = await meetingWithMe(u, id, sql);
  return addLines(sql, m, p, u.name, false, i);
}
export async function guestPostLines(code: string, pid: string, secret: string | null, i: z.infer<typeof linesInput>) {
  const sql = db(); const { m, p } = await guestOf(sql, code, pid, secret);
  return addLines(sql, m, p, `${p.guest_name}(손님)`, true, i);
}

/** 내 말 넣기·빼기 — 빼면 이번 묶음에서 이미 받아 적은 내 줄도 지운다 */
async function setConsent(sql: Sql, m: MeetingRow, p: PartRow, consent: boolean) {
  await sql`update meeting_participants set minutes_ok = ${consent} where id = ${p.id}`;
  if (!consent) await sql`delete from meeting_lines where meeting_id = ${m.id} and participant_id = ${p.id}`;
  return { ok: true, minutesOk: consent };
}
export async function myMinutesConsent(u: SessionUser, id: string, i: z.infer<typeof consentInput>) {
  const sql = db(); const { m, p } = await meetingWithMe(u, id, sql);
  if (!p) throw forbidden('회의에 들어온 뒤에 고를 수 있습니다');
  return setConsent(sql, m, p, i.consent);
}
export async function guestMinutesConsent(code: string, pid: string, secret: string | null, i: z.infer<typeof consentInput>) {
  const sql = db(); const { m, p } = await guestOf(sql, code, pid, secret);
  if (p.state === 'removed' || p.state === 'denied') throw forbidden('회의에 들어온 뒤에 고를 수 있습니다');
  return setConsent(sql, m, p, i.consent);
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function bigrams(s: string) { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const b = s.slice(i, i + 2); m.set(b, (m.get(b) ?? 0) + 1); } return m; }
/** 같은 말인지: 짧은 쪽(6자 이상)이 긴 쪽에 들어 있거나 두 글자 묶음이 70% 이상 같음 */
export function sameWords(a: string, b: string) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length >= 6 && l.includes(s)) return true;
  if (s.length < 2) return false;
  const A = bigrams(a), B = bigrams(b); let inter = 0;
  for (const [k, v] of A) inter += Math.min(v, B.get(k) ?? 0);
  return (2 * inter) / (a.length - 1 + b.length - 1) >= 0.7;
}
type RawLine = { who: string; speaker: string; at: Date; text: string };
export const ECHO_MS = 6000;
/**
 * 울림 줄 빼기: 이어폰 없이 스피커로 들은 남의 말이 내 기기에도 받아 적히면, 6초 안에 다른 사람 이름으로 같은 말이 또 들어온다
 * → 먼저 들어온 줄만 남긴다(진짜 말한 사람 기기가 대개 먼저 · 1초 안이면 더 긴 줄).
 */
export function dropEchoes(lines: RawLine[]) {
  const kept: (RawLine & { n: string })[] = [];
  let dropped = 0;
  for (const l of lines) {
    const n = norm(l.text);
    let hit = -1;
    for (let k = kept.length - 1; k >= 0; k--) {
      const x = kept[k];
      if (l.at.getTime() - x.at.getTime() > ECHO_MS) break;
      if (x.who !== l.who && sameWords(x.n, n)) { hit = k; break; }
    }
    if (hit < 0) { kept.push({ ...l, n }); continue; }
    dropped++;
    const x = kept[hit];
    if (l.at.getTime() - x.at.getTime() <= 1000 && n.length > x.n.length) kept[hit] = { ...l, at: x.at, n };
  }
  return { lines: kept.map(({ n: _n, ...l }) => l), dropped };
}
/** 같은 사람이 이어서 한 말(20초 안·600자까지)은 한 줄로 */
export function joinRuns(lines: RawLine[]): SaidLine[] {
  const out: (SaidLine & { who: string; last: number })[] = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    if (prev && prev.who === l.who && l.at.getTime() - prev.last <= 20_000 && prev.text.length + l.text.length < 600) { prev.text += ` ${l.text}`; prev.last = l.at.getTime(); continue; }
    out.push({ at: l.at, speaker: l.speaker, text: l.text, who: l.who, last: l.at.getTime() });
  }
  return out.map(({ at, speaker, text }) => ({ at, speaker, text }));
}

async function canUseAi(u: SessionUser) {
  if (u.isDemo || !aiEnabled()) return false;
  const { menuLevel } = await import('../menuPerms');
  return (await menuLevel(u, 'assistant')) !== 'none';
}
export { canUseAi };

/**
 * 받아 적은 글 → 회의록. 켜 둔 동안에는 켠 사람·주최자가([지금 끝내고 회의록 만들기]·나가기),
 * 회의가 끝났거나 켠 사람이 사라져 '만들기 대기'로 남은 글은 그 회의에 들어갔던 직원 누구나 만든다(AI 비서 권한).
 */
export async function makeDeviceMinutes(u: SessionUser, id: string) {
  denyDemo(u);
  if (!aiEnabled()) throw notFound();
  await (await import('../menuPerms')).requireMenu(u, 'assistant', 'use');
  const sql = db(); const { m, p, isHost } = await meetingWithMe(u, id, sql);
  if (!(wasIn(p) || inRoom(p))) throw forbidden('이 회의에 들어갔던 직원만 회의록을 만들 수 있습니다');
  if (!m.minutes_run || m.minutes_mode === 'audio') throw new HttpError(409, 'no_lines', '받아 적은 글이 없습니다');
  const rec = await recState(sql, m, u.id);
  if (rec && !rec.mine && !isHost) throw forbidden(`${rec.name}님이 켠 회의록입니다 — 켠 사람이나 주최자가 끝낼 수 있습니다`);
  await (await import('../plans')).assertAiRequest(u, { legacy: true }); // 회사 월 AI 예산·요청 수
  await (await import('../ai/guard')).assertUserBudget(u, sql); // 사람별 AI 한도
  const run = m.minutes_run;
  // 먼저 묶음을 가져와 두 사람이 동시에 만들지 않게(실패하면 '만들기 대기'로 되돌림)
  const claimed = await sql`update meetings set minutes_run = null, minutes_by = null, minutes_at = null, minutes_mode = null where id = ${m.id} and minutes_run = ${run} returning id`;
  if (!claimed.length) throw new HttpError(409, 'minutes_busy', '다른 사람이 이미 회의록을 만들고 있습니다');
  try {
    const raw = await sql<{ pid: string | null; speaker: string; said_at: Date; body: string }[]>`select participant_id as pid, speaker, said_at, body from meeting_lines
      where meeting_id = ${m.id} and run_id = ${run} order by said_at, id`;
    if (!raw.length) throw badRequest('받아 적은 말이 없습니다 — 마이크를 켜고 말한 뒤 다시 해 주세요');
    const { lines: deduped, dropped } = dropEchoes(raw.map((r) => ({ who: r.pid ?? r.speaker, speaker: r.speaker, at: new Date(r.said_at), text: r.body })));
    const lines = joinRuns(deduped);
    const people = await sql<{ name: string }[]>`select coalesce(w.name, x.guest_name || '(손님)') as name from meeting_participants x left join users w on w.id = x.user_id
      where x.meeting_id = ${m.id} and x.first_joined_at is not null order by x.first_joined_at`;
    const { titleOf } = await import('./minutes');
    const { title, eventId } = await titleOf(sql, m);
    const when = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(m.started_at ?? lines[0].at));
    const r = await summarizeLines(u, sql, { lines, title, when, names: people.map((x) => x.name) });
    const secs = Math.max(1, Math.round((lines[lines.length - 1].at.getTime() - lines[0].at.getTime()) / 1000));
    const [row] = await sql<any[]>`insert into event_minutes (tenant, event_id, occ, meeting_id, created_by, duration_sec, stt_model, transcript, summary, decisions, todos, cost_usd, source)
      values (${m.tenant}, ${eventId}, '', ${m.id}, ${u.id}, ${secs}, 'device', ${r.transcript.slice(0, 200000)}, ${r.summary}, ${sql.json(r.decisions)}, ${sql.json(r.todos as never)}, ${r.costUsd}, 'device')
      returning *`;
    await sql`delete from meeting_lines where meeting_id = ${m.id} and run_id = ${run}`;
    await systemChat(sql, m.id, `AI 회의록을 만들었습니다 — 화상회의 › 지난 회의에서 볼 수 있습니다`);
    await sql`insert into meeting_log (meeting_id, participant_id, kind, by_user, data) values (${m.id}, ${p?.id ?? null}, 'minutes_done', ${u.id},
      ${sql.json({ minutesId: row.id, secs, source: 'device', lines: raw.length, echoes: dropped, parts: r.parts })})`;
    await (await import('../ai/guard')).userBudgetAlerts(u, sql).catch(() => {});
    return { ok: true, minutes: minutesRow({ ...row, created_by_name: u.name }), quota: await minutesQuota(m.tenant, sql) };
  } catch (e) {
    await sql`update meetings set minutes_run = ${run} where id = ${m.id} and minutes_run is null`; // 받아 적은 글은 '회의록 만들기 대기'로 남김
    throw e;
  }
}
