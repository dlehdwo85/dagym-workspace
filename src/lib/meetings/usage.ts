/**
 * 12/04 대표 승인 — 화상회의 사용량(사람·분).
 *  · 회사: 사용량·요금제 화면에 '이번 달 화상회의 사용'(지난달 비교 한 줄)
 *  · 플랫폼 운영: 전체 회사 합계 · 영상 서버 요금제 포함량 대비 %(포함량은 운영자가 넣는 값) · 80% 를 넘으면 운영자 알림(달마다 한 번)
 * 숫자는 참가 기록의 '머문 초'를 나간 날(서울 날짜)에 더해 둔 meeting_usage_daily(301) + 지금 회의 안에 있는 사람의 진행 중 시간.
 * 전송량은 실제 값이 아니라 추정(사람·분 × 11MB)이다. 요금제 결제·변경은 여기서 하지 않는다(표시와 알림만).
 */
import { z } from 'zod';
import { db, type Sql } from '../db';
import { todaySeoul } from '../time';

/** 전송량 추정: 한 사람이 1분 회의하면 약 11MB */
export const MB_PER_MINUTE = 11;
/** 포함량 기본값 = 영상 서버 무료 요금제(월 5,000 사람·분 · 전송 50GB). 운영자가 플랫폼 운영 화면에서 바꾼다 */
export const INCLUDED_DEFAULT = { minutes: 5000, gb: 50 };
export const ALERT_PCT = 80;
const KEY_INCLUDED = 'meeting_included';
const KEY_ALERT = 'meeting_usage_alert';

const iso = (y: number, m: number) => new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
/** 서울 날짜 기준 이번 달·지난달 범위 */
export function monthRange(today: string = todaySeoul()) {
  const [y, m] = today.split('-').map(Number);
  return { month: iso(y, m).slice(0, 7), start: iso(y, m), next: iso(y, m + 1), prevMonth: iso(y, m - 1).slice(0, 7), prev: iso(y, m - 1) };
}
const toMinutes = (seconds: number) => Math.round(seconds / 60);
export const estGb = (minutes: number) => Math.round(((minutes * MB_PER_MINUTE) / 1024) * 10) / 10;
const pctOf = (used: number, limit: number) => (limit > 0 ? Math.round((used / limit) * 100) : 0);

/** 나갈 때 머문 초를 그날(서울)에 더함. 표가 아직 없으면(마이그레이션 적용 전) 조용히 넘어간다 — 회의 나가기를 막지 않는다 */
export async function addMeetingUsage(sql: Sql, tenant: string, at: Date, seconds: number) {
  if (!(seconds > 0)) return;
  await sql`insert into meeting_usage_daily (tenant, day, seconds, sessions) values (${tenant}, (${at}::timestamptz at time zone 'Asia/Seoul')::date, ${seconds}, 1)
    on conflict (tenant, day) do update set seconds = meeting_usage_daily.seconds + excluded.seconds, sessions = meeting_usage_daily.sessions + 1`.catch(() => {});
}

/** 지금 회의 안에 있는 사람의 진행 중 시간(아직 쌓이지 않은 초) — 신호가 끊긴 줄은 마지막 신호 + 90초까지만 */
const liveSql = (sql: Sql) => sql`greatest(0, extract(epoch from (least(now(), coalesce(p.last_seen_at, now()) + interval '90 seconds') - coalesce(p.last_joined_at, now()))))`;

/** 회사 한 곳: 이번 달·지난달 사람·분 */
export async function companyMeetingUsage(tenant: string, sql: Sql = db()) {
  const r = monthRange();
  const [d] = await sql<{ cur: number; prev: number; sessions: number }[]>`
    select coalesce(sum(seconds) filter (where day >= ${r.start}::date and day < ${r.next}::date), 0)::float8 as cur,
           coalesce(sum(seconds) filter (where day >= ${r.prev}::date and day < ${r.start}::date), 0)::float8 as prev,
           coalesce(sum(sessions) filter (where day >= ${r.start}::date and day < ${r.next}::date), 0)::int as sessions
    from meeting_usage_daily where tenant = ${tenant} and day >= ${r.prev}::date and day < ${r.next}::date`;
  const [l] = await sql<{ sec: number; n: number }[]>`
    select coalesce(sum(${liveSql(sql)}), 0)::float8 as sec, count(*)::int as n
    from meeting_participants p join meetings m on m.id = p.meeting_id where p.state = 'joined' and m.tenant = ${tenant}`;
  const minutes = toMinutes(d.cur + l.sec);
  return { month: r.month, minutes, sessions: d.sessions + l.n, prevMonth: r.prevMonth, prevMinutes: toMinutes(d.prev), liveNow: l.n, estGb: estGb(minutes) };
}

export const includedInput = z.object({ minutes: z.number().int().min(1).max(100_000_000), gb: z.number().min(0.1).max(1_000_000) });
/** 운영자가 넣은 포함량(없으면 기본값) */
export async function meetingIncluded(sql: Sql = db()) {
  const [s] = await sql<{ value: any }[]>`select value from app_settings where key = ${KEY_INCLUDED}`;
  const p = includedInput.safeParse(s?.value);
  return p.success ? { ...p.data, custom: true } : { ...INCLUDED_DEFAULT, custom: false };
}
export async function saveMeetingIncluded(i: z.infer<typeof includedInput>, by: string, sql: Sql = db()) {
  await sql`insert into app_settings (key, value, updated_by) values (${KEY_INCLUDED}, ${sql.json(i as never)}, ${by})
    on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
  return meetingIncluded(sql);
}

/** 플랫폼 전체: 회사별 이번 달 사람·분 · 합계 · 포함량 대비 % */
export async function platformMeetingUsage(sql: Sql = db()) {
  const r = monthRange();
  const rows = await sql<{ tenant: string; name: string; cur: number; prev: number; sessions: number }[]>`
    select t.id as tenant, t.name,
      (coalesce((select sum(d.seconds) from meeting_usage_daily d where d.tenant = t.id and d.day >= ${r.start}::date and d.day < ${r.next}::date), 0)
        + coalesce((select sum(${liveSql(sql)}) from meeting_participants p join meetings m on m.id = p.meeting_id where p.state = 'joined' and m.tenant = t.id), 0))::float8 as cur,
      coalesce((select sum(d.seconds) from meeting_usage_daily d where d.tenant = t.id and d.day >= ${r.prev}::date and d.day < ${r.start}::date), 0)::float8 as prev,
      coalesce((select sum(d.sessions) from meeting_usage_daily d where d.tenant = t.id and d.day >= ${r.start}::date and d.day < ${r.next}::date), 0)::int as sessions
    from tenants t order by t.created_at`;
  const included = await meetingIncluded(sql);
  const totalSec = rows.reduce((a, x) => a + x.cur, 0), prevSec = rows.reduce((a, x) => a + x.prev, 0);
  const minutes = toMinutes(totalSec), gb = estGb(minutes);
  const pctMinutes = pctOf(minutes, included.minutes), pctGb = pctOf(gb, included.gb);
  const [al] = await sql<{ value: any }[]>`select value from app_settings where key = ${KEY_ALERT}`;
  return {
    month: r.month, minutes, prevMonth: r.prevMonth, prevMinutes: toMinutes(prevSec), estGb: gb, included, pctMinutes, pctGb, pct: Math.max(pctMinutes, pctGb), alertPct: ALERT_PCT, mbPerMinute: MB_PER_MINUTE,
    alerted: al?.value?.month === r.month ? { at: String(al.value.at ?? ''), pct: Number(al.value.pct ?? 0) } : null,
    tenants: rows.filter((x) => x.cur > 0 || x.prev > 0).map((x) => ({ tenant: x.tenant, name: x.name, minutes: toMinutes(x.cur), prevMinutes: toMinutes(x.prev), sessions: x.sessions }))
      .sort((a, b) => b.minutes - a.minutes),
  };
}

/** 정기 실행: 이번 달 합계가 포함량의 80% 를 넘으면 플랫폼 운영자에게 한 번(달마다) */
export async function meetingUsageAlert(sql: Sql = db()) {
  const u = await platformMeetingUsage(sql);
  if (u.pct < ALERT_PCT) return { alerted: false, pct: u.pct };
  if (u.alerted) return { alerted: false, pct: u.pct, already: true };
  // 여러 실행이 겹쳐도 한 번만: 이번 달 표시를 먼저 차지한 쪽만 보낸다
  const mark = { month: u.month, pct: u.pct, at: new Date().toISOString() };
  const got = await sql`insert into app_settings (key, value) values (${KEY_ALERT}, ${sql.json(mark as never)})
    on conflict (key) do update set value = excluded.value, updated_at = now() where app_settings.value ->> 'month' is distinct from ${u.month} returning key`;
  if (!got.length) return { alerted: false, pct: u.pct, already: true };
  const ids = await (await import('../superAdmin')).platformAdminIds(sql);
  if (ids.length) {
    const { notify } = await import('../notifications');
    await notify(sql, { userIds: ids, type: 'usage_alert', title: `화상회의 사용량이 포함량의 ${u.pct}% 입니다`,
      body: `이번 달 ${u.minutes.toLocaleString('ko-KR')}분(사람·분) / 포함 ${u.included.minutes.toLocaleString('ko-KR')}분 · 전송량 추정 ${u.estGb}GB / ${u.included.gb}GB. 영상 서버 요금제를 확인해 주세요.`,
      link: '/platform?tab=company#meeting-usage', actorId: null, dedupeKey: `meeting-usage-${ALERT_PCT}:${u.month}`, space: 'work' }).catch(() => []);
  }
  return { alerted: true, pct: u.pct, to: ids.length };
}
