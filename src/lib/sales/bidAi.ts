// 대표 12/21("기흥국민체육센터 전기차 충전시설"·"체육센터 셔틀버스 임차"·"매점 운영사업자"·"세탁 용역"이 관련 공고로 올라옴 →
// "상업화했을 때도 이런 일이 발생되지 않도록 공고를 확인하고 가져올 수 있도록", "지금 짚는 문제점들 상업화했을 때도 문제 발생되지 않도록"):
// 규칙(기본 회사 = matchFit 낱말 규칙, 다른 회사 = 회사 검색어·제외어)이 관련으로 본 열린 본공고를, 그 회사의 관심 사업·프로필(companyBasis)로
// 빠른 모델이 한 번 더 확인 — 관련 없음이면 그 회사의 입찰 목록·아침 메일에서 뺀다. 낱말 규칙은 업종마다 끝없이 늘어나므로 회사 기준으로 판단하는 단계를 둔다.
// - 사전규격 AI 판단(prespecAi.ts)과 같은 부름·같은 한도(회사 AI 한도 밖 '시스템 몫', 자동 수집 안전 상한) · 사용량 이름 sales_bid_ai
// - 저장: sales_notice_ai(회사·공고마다, 지문 = 공고 글 + 회사 기준 — 바뀔 때만 다시) · 공용 공고 줄은 건드리지 않음(다음 수집이 판정을 덮어써도 결과 유지)
// - 켜기: SALES_BID_AI=on (기본 꺼짐 — AI 비용이 들어 대표 승인 뒤 켬) · 한 번에 SALES_BID_AI_MAX(기본 8)건 · 회사마다 하루 SALES_BID_AI_DAILY(기본 60)건
// - 진행 기록·업무가 걸린 공고는 목록에 그대로 보임(화면은 진행 기록으로 붙잡음)
import { db, type Sql } from '../db';
import { aiEnabled } from '../ai/provider';
import { companyBasis, prespecAiDue, prespecAiFor, bidAiSig, type CompanyBasis } from './prespecAi';
import type { PreAi } from './prespecJudge';
import { isPrespecRow } from './eligibilityText';
import { CLOSED_STATUS, onbidSale } from './collectors/procurement';
import { judgeWords, ownsJudge, plainNotice } from './tenantJudge';

type Row = Record<string, any>;
export const BID_AI_PURPOSE = 'sales_bid_ai';
export const bidAiOff = (): string | null => process.env.SALES_BID_AI !== 'on' ? '본공고 AI 확인 꺼 둠(SALES_BID_AI=on 으로 켬)' : !aiEnabled() ? 'AI 키가 없음' : null;
/** 화면·메일에 보이는 까닭 머리 */
export const BID_AI_LABEL = '관련 없음(AI 판단)';
const kstDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
const plusDays = (day: string, n: number) => kstDay(new Date(Date.parse(`${day}T12:00:00+09:00`) + n * 864e5));
export const noticeIdOf = (r: { id?: unknown; __id?: unknown }, srcId?: string) => String(r.id ?? r.__id ?? srcId ?? '');

/** 이 회사가 AI 로 '관련 없음' 판정한 공고 → 까닭(목록·메일에서 뺄 때). 켜지 않았거나 결과가 없으면 빈 묶음 */
export async function bidAiUnrelated(tenant: string, sql: Sql = db()): Promise<Map<string, string>> {
  const rows = await sql<{ notice_id: string; reason: string | null }[]>`select notice_id, reason from sales_notice_ai where tenant = ${tenant} and related = false`.catch(() => []);
  return new Map(rows.map((r) => [r.notice_id, r.reason ?? '']));
}
/** 목록 줄에 AI 판단을 얹음 — 관련 없음이면 related = false 와 까닭(ai_unrelated). 진행 기록이 걸린 줄은 화면이 그대로 붙잡음 */
export function applyBidAi<T extends Record<string, any>>(rows: T[], no: Map<string, string>): T[] {
  if (!no.size) return rows;
  return rows.map((r) => { const why = no.get(noticeIdOf(r)); return why === undefined || !(r.related === true || r.related === 'true') ? r : ({ ...r, related: false, ai_unrelated: why || BID_AI_LABEL } as T); });
}

/** 확인할 차례인 본공고 — 열린(마감 전·마감일 없음) 최근 30일 공고, 사전규격·협력사 모집·취소·마감·온비드 매각은 뺌 */
async function openBids(sql: Sql, today: string) {
  const since = plusDays(today, -30);
  const rows = await sql<{ src_id: string; row: Row }[]>`select src_id, row from sales_src_rows where scope = 'global' and tbl = 'procurement_notices' and not gone
    and coalesce(row->>'source_type', '') <> 'vendor_recruit' and coalesce(row->>'notice_kind', '') <> 'cancel'
    and (left(coalesce(row->>'deadline_at', ''), 10) >= ${today} or coalesce(row->>'deadline_at', '') = '')
    and coalesce(row->>'first_seen_at', row->>'created_at', synced_at::text) >= ${since}
    order by nullif(row->>'deadline_at', '') asc nulls last limit 3000`;
  return rows.filter((r) => !isPrespecRow(r.row) && !CLOSED_STATUS.test(String(r.row.current_status ?? '')) && !onbidSale(r.row));
}
/** AI 확인을 돌릴 회사 — 기본 회사 + 입찰을 켜고 검색어가 있는 운영 회사(체험·삭제·정지 회사 빼고) */
async function judgeTenants(sql: Sql): Promise<string[]> {
  const ts = await sql<{ id: string }[]>`select id from tenants where id <> 'demo' and deleted_at is null and coalesce(status, 'active') = 'active' and 'sales' = any(spaces) order by (id = 'default') desc, created_at`;
  const { salesBidsOn } = await import('./options');
  const out: string[] = [];
  for (const t of ts) {
    if (ownsJudge(t.id)) { out.push(t.id); continue; }
    if (!(await salesBidsOn(t.id).catch(() => false))) continue;
    if ((await judgeWords(t.id)).length) out.push(t.id);
  }
  return out;
}

export type BidAiTick = { tenants: number; due: number; done: number; related: number; unrelated: number; tried: string[]; skipped?: string };
/**
 * 정기 실행 — 회사마다 규칙이 관련으로 본 열린 본공고 중 아직 확인 안 했거나(지문이 바뀐) 것을 마감 가까운 순으로, 이번 차례 전체 max 건까지.
 * 기본 회사: 공용 줄의 관련 판정(matchFit) · 다른 회사: 회사 검색어·제외어(passPrefs) 통과분. 같은 공고는 회사마다 한 번
 */
export async function bidAiTick(o: { deadline?: number; max?: number; today?: string } = {}): Promise<BidAiTick> {
  const off = bidAiOff(); if (off) return { tenants: 0, due: 0, done: 0, related: 0, unrelated: 0, tried: [], skipped: off };
  const sql = db(); const today = o.today ?? kstDay(); const deadline = o.deadline ?? Date.now() + 20_000;
  const max = o.max ?? (Number(process.env.SALES_BID_AI_MAX) || 8); const daily = Number(process.env.SALES_BID_AI_DAILY) || 60;
  const bids = await openBids(sql, today);
  const tenants = await judgeTenants(sql);
  const { passPrefs, prefsOf } = await import('./digest');
  let done = 0, related = 0, unrelated = 0, due = 0; const tried: string[] = [];
  for (const tenant of tenants) {
    if (done >= max || Date.now() > deadline) break;
    const base = ownsJudge(tenant);
    const p = base ? null : { ...(await prefsOf(tenant)), keywords: await judgeWords(tenant) };
    const cand = bids.map(({ src_id, row }) => ({ id: noticeIdOf(row, src_id), row: base ? row : plainNotice(row) }))
      .filter(({ row }) => base ? row.related === true || row.related === 'true' : !!p && passPrefs(row, p, false).ok); // 기본 회사 목록은 관련 줄 전부를 보여 주므로 관련 줄 전부
    if (!cand.length) continue;
    const [{ n: usedToday }] = await sql<{ n: number }[]>`select count(*)::int as n from sales_notice_ai where tenant = ${tenant} and at >= ${`${today}T00:00:00+09:00`} and (related is not null or error is not null)`;
    let left = Math.max(0, daily - usedToday); if (!left) { tried.push(`${tenant}: 오늘 확인 상한 ${daily}건`); continue; }
    const basis: CompanyBasis = await companyBasis(tenant, sql);
    const prevRows = await sql<Row[]>`select * from sales_notice_ai where tenant = ${tenant} and notice_id = any(${cand.map((c) => c.id)}::text[])`;
    const prevOf = new Map(prevRows.map((r) => [String(r.notice_id), { sig: r.sig, at: new Date(r.at).toISOString(), related: r.related, biz: r.biz, reason: r.reason, tries: r.tries, ...(r.skip ? { skip: r.skip } : {}), ...(r.error ? { error: r.error } : {}) } as PreAi]));
    // 같은 공고(원천 종류 + 원천 번호)의 여러 줄(원본 복사·수집기 줄)은 한 번만 부르고 결과는 모든 줄에(Codex PR #41 지적 — 판정 안 된 다른 줄로 목록·메일에 남지 않게)
    const keyOf = (c: { id: string; row: Row }) => `${c.row.source_type}:${c.row.source_external_id ?? c.id}`;
    const copies = new Map<string, string[]>(); for (const c of cand) { const k = keyOf(c); copies.set(k, [...(copies.get(k) ?? []), c.id]); }
    const seen = new Set<string>();
    const todo = cand.filter((c) => { const k = keyOf(c); if (seen.has(k)) return false; seen.add(k);
      const sig = bidAiSig(c.row, basis); return (copies.get(k) ?? [c.id]).some((id) => prespecAiDue(prevOf.get(id), sig)); });
    due += todo.length;
    for (const c of todo) {
      if (done >= max || !left || Date.now() > deadline) break;
      const a = await prespecAiFor(c.row, basis, prevOf.get(c.id), { sql, kind: 'bid', purpose: BID_AI_PURPOSE, off: bidAiOff() })
        .catch((e) => { tried.push(`${tenant} ${String(c.row.source_external_id ?? c.id).slice(0, 24)} 오류(${String((e as Error)?.message ?? e).slice(0, 40)})`); return null; });
      done++; if (!a) continue;
      if (a.related !== null || a.error) left--;
      for (const id of copies.get(keyOf(c)) ?? [c.id]) await sql`insert into sales_notice_ai (tenant, notice_id, sig, related, biz, reason, model, usd, tries, skip, error, at)
        values (${tenant}, ${id}, ${a.sig}, ${a.related}, ${a.biz ?? null}, ${a.reason ?? null}, ${a.model ?? null}, ${a.usd ?? null}, ${a.tries ?? 0}, ${a.skip ?? null}, ${a.error ?? null}, ${a.at})
        on conflict (tenant, notice_id) do update set sig = excluded.sig, related = excluded.related, biz = excluded.biz, reason = excluded.reason, model = excluded.model, usd = excluded.usd,
          tries = excluded.tries, skip = excluded.skip, error = excluded.error, at = excluded.at`;
      if (a.related === true) related++; else if (a.related === false) unrelated++;
      // 공개 기록(정기 실행 결과)에는 공고 번호·결과만 — 회사 이름·까닭은 남기지 않음
      tried.push(`${base ? '기본' : '회사'} ${String(c.row.source_external_id ?? c.id).slice(0, 24)} ${a.related === true ? '관련 있음' : a.related === false ? '관련 없음' : a.skip ? `건너뜀(${a.skip.slice(0, 30)})` : `오류(${String(a.error ?? '').slice(0, 30)})`}`);
      if (a.skip) return { tenants: tenants.length, due, done, related, unrelated, tried }; // 설정·예산으로 못 부르면 이번 차례는 그만
    }
  }
  return { tenants: tenants.length, due, done, related, unrelated, tried };
}
