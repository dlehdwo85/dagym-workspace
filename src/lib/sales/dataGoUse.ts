// 데스크톱 12/09: 공공데이터 하루 호출 한도(기능마다 1,000회 · 개발계정) — 기능별 오늘(한국 날짜) 부른 횟수·한도 넘김을 app_settings 'datago_use' 에 모음.
// 횟수는 이 서비스가 부른 것만(공공데이터포털 화면의 실제 사용량과 다를 수 있음 · 한도 넘김은 포털 응답 그대로)
import { db } from '../db';
import { takeDataGoUse } from './collectors/g2b';

export const DATAGO_DAILY_LIMIT = 1000;
export const kstDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
type Use = { day: string; ops: Record<string, number>; limited: Record<string, string> };

/** 이 서버에서 모은 횟수를 오늘 칸에 더함(날이 바뀌었으면 새로) */
export async function flushDataGoUse() {
  const u = takeDataGoUse();
  if (u.authFails.length) await (await import('./dataGoTerms')).dataGoAuthFails(u.authFails).catch(() => 0); // #269 기간 만료·권한 오류는 바로 알림
  if (!Object.keys(u.ops).length && !u.limited.length) return;
  const day = kstDay(); const at = new Date().toISOString(); const sql = db();
  const value: Use = { day, ops: u.ops, limited: Object.fromEntries(u.limited.map((op) => [op, at])) };
  await sql`insert into app_settings (key, value) values ('datago_use', ${sql.json(value as never)})
    on conflict (key) do update set value = case when app_settings.value->>'day' = ${day} then jsonb_build_object('day', ${day}::text,
      'ops', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select k, sum(v::int) as n from (select * from jsonb_each_text(coalesce(app_settings.value->'ops', '{}'::jsonb))
        union all select * from jsonb_each_text(excluded.value->'ops')) x(k, v) group by k) y),
      'limited', coalesce(app_settings.value->'limited', '{}'::jsonb) || (excluded.value->'limited')) else excluded.value end, updated_at = now()`.catch(() => {});
}

/** 오늘 쓴 횟수(많은 순)·한도 넘긴 기능 */
export async function dataGoUseToday() {
  const day = kstDay(); const [r] = await db()<{ value: Use }[]>`select value from app_settings where key = 'datago_use'`;
  const v: Use = r?.value?.day === day ? r.value : { day, ops: {}, limited: {} };
  const ops = Object.entries(v.ops ?? {}).map(([op, n]) => ({ op, calls: Number(n), limit: DATAGO_DAILY_LIMIT, limitedAt: v.limited?.[op] ?? null })).sort((a, b) => b.calls - a.calls || a.op.localeCompare(b.op));
  return { day, limit: DATAGO_DAILY_LIMIT, ops, limited: Object.keys(v.limited ?? {}) };
}
