import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { db } from './db';
import { isAdmin } from './access';
import { assertSpace } from './spaces';
import { HttpError, badRequest, forbidden, notFound } from './errors';
import { audit } from './log';
import { addDays, todaySeoul } from './time';
import { tenantOf, type SessionUser } from './types';
import { adCampaignBrands, campBrandExpr, campBrandJoin } from './adBrand';
import { brandPeriod, watchCheck, watchSettings, type WatchSettings } from './adWatch';
import { campaignDayLog, changesWithWorkin, recordWorkinChanges, settingsAsOf, settingsChanges, type SettingChange } from './adSettingsLog';

/**
 * #239(대표 12/07 "브랜드들 광고 현황을 반복 검수 — 입찰가·하루 한도·월 한도를 주·월별로 추적해 AI 가 수정을 제안"): 광고 반복 검수.
 * - 주·월 추적 표: 사업(브랜드)별 비용·클릭·문의/신청·전환당 비용·월 계획 + 캠페인별 비용·클릭과 '그 기간 끝 설정값'(하루 예산·켜짐·그룹 입찰가·바뀐 횟수, adSettingsLog)
 * - 검수: 주간(월요일, 지난 7일) · 월간(1일, 지난달) · [지금 검수](관리자). 규칙 제안(추적 먼저·키워드·키워드 없는 캠페인·덜 쓰는 쪽) + AI 제안(회사 스위치 'AI 검수')
 * - AI 가 낸 제안은 서버가 다시 확인: 캠페인·그룹·키워드가 설정값 기록에 있는 것만, 지금 값은 기록에서(AI 가 쓴 값 안 믿음), 범위(입찰가 70~100,000원, 하루 예산 50원 이상, 한 번에 ±50%),
 *   돈이 늘어나는지는 서버가 셈(money_up → 관리자만 적용·월 상한 검사). 문의 추적이 절반 미만이면 내림·끄기 제안은 '확인 필요'(추적 먼저).
 * - [적용]은 광고 집행 길(actPlan — 변경 기록·되돌리기·상한 검사) 또는 사업 월 계획(setWatch)으로만. 워크인에 연결 안 된 캠페인은 409 '먼저 가져오기'.
 *   AI·서버가 광고를 스스로 바꾸지 않는다(대표 원칙: 돈이 드는 일은 사람 승인 뒤).
 * - 적용 14일 뒤: 적용 전 14일 ↔ 뒤 14일 비용·클릭·문의를 붙임(reviewResults, 매일 점검 때).
 */
export type Period = 'week' | 'month';
type Target = 'group_bid' | 'budget' | 'brand_plan' | 'pause' | 'enable' | 'kw_pause' | 'tracking' | 'hold';
type Conf = 'high' | 'mid' | 'low';
const TARGETS: Target[] = ['group_bid', 'budget', 'brand_plan', 'pause', 'enable', 'kw_pause', 'tracking', 'hold'];
const won = (n: number) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const daysIn = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const lastDay = (ym: string) => `${ym}-${String(daysIn(ym)).padStart(2, '0')}`;
const monthShift = (ym: string, k: number) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + k, 1)).toISOString().slice(0, 7); };
const weekMonday = (day: string) => { const d = new Date(`${day}T00:00:00Z`); return addDays(day, -((d.getUTCDay() + 6) % 7)); };
const r10 = (n: number) => Math.round(n / 10) * 10;
const wonB = (v: unknown) => (v == null ? '읽지 못함' : Number(v) === 0 ? '제한 없음' : won(Number(v))); // 하루 예산 0 = 제한 없음
/** #242 ③ 하루 한도 소진: 최근 7일 중 이 날수 이상 비용이 하루 예산의 이 비율 이상(또는 네이버 상태 '예산 소진')이면 한 카드에서 고르기 */
const LIMIT_PCT = 0.9; const LIMIT_DAYS = 3;
const adsOnly = async (u: SessionUser) => (await import('./menuPerms')).requireUse(u, 'mkt_ads');
const canAds = async (u: SessionUser) => (await import('./menuPerms')).canUse(u, 'mkt_ads');
/** 가져온 캠페인(imported)·워크인이 만든 세팅안에서 [적용]으로 할 수 있는 것(actPlan 과 같은 규칙) */
const APPLY: Record<string, Target[]> = { imported: ['enable', 'pause', 'budget', 'group_bid'], other: ['enable', 'pause', 'budget', 'kw_pause'] };
export const TRACKING_LABEL: Record<string, string> = { TRACKING_DISABLED: '꺼짐', AUTO_TRACKING_MODE: '자동 추적', PASS_THROUGH_SITE_MODE: '사이트 추적' };

// ---------------- 설정·기간 ----------------
async function reviewRow(t: string) {
  const [r] = await db()<{ review_week: string | null; review_month: string | null; last_review: any }[]>`select review_week::text, review_month, last_review from mkt_ad_watch where tenant = ${t}`;
  return r ?? null;
}
type Win = { key: string; from: string; to: string; label: string; partial: boolean };
/** 추적 표 기간(최근 것이 앞): 주 = 어제가 든 주부터 월요일~일요일, 달 = 어제가 든 달부터 — 진행 중인 기간은 어제까지(partial) */
export function periodWins(today: string, period: Period, n: number): Win[] {
  const yday = addDays(today, -1); const out: Win[] = [];
  if (period === 'week') {
    const mon = weekMonday(yday);
    for (let i = 0; i < n; i++) { const from = addDays(mon, -7 * i); const end = addDays(from, 6); const to = end < yday ? end : yday; out.push({ key: from, from, to, label: `${md(from)}~${md(end)}`, partial: to !== end }); }
  } else {
    const ym = yday.slice(0, 7);
    for (let i = 0; i < n; i++) { const m = monthShift(ym, -i); const end = lastDay(m); const to = end < yday ? end : yday; out.push({ key: m, from: `${m}-01`, to, label: `${Number(m.slice(5, 7))}월`, partial: to !== end }); }
  }
  return out;
}
/** 검수 대상 기간: 주간 = 어제까지 7일(월요일 실행이면 지난주 월~일), 월간 = 지난달 전체 · 비교 = 바로 앞 같은 길이 3개(달은 2개) */
function reviewWins(today: string, period: Period): Win[] {
  const yday = addDays(today, -1);
  if (period === 'week') return [0, 1, 2, 3].map((i) => { const to = addDays(yday, -7 * i); const from = addDays(to, -6); return { key: from, from, to, label: `${md(from)}~${md(to)}`, partial: false }; });
  const last = monthShift(yday.slice(0, 7), today.endsWith('-01') ? 0 : -1); // 1일 실행이면 어제가 든 달 = 지난달
  return [0, 1, 2].map((i) => { const m = monthShift(last, -i); return { key: m, from: `${m}-01`, to: lastDay(m), label: `${Number(m.slice(5, 7))}월`, partial: false }; });
}

// ---------------- 재료 ----------------
type Group = { id: string; name: string; bidAmt: number | null; on: boolean | null };
type Camp = { accountId: string; provider: string; campaignId: string; name: string; brandId: string | null; brandName: string; type: string | null; on: boolean | null; status: string | null; statusReason: string | null;
  trackingMode: string | null; dailyBudget: number | null; groups: Group[]; read: boolean; planId: string | null; planKind: string | null; hasKw: boolean;
  stats: { cost: number; clicks: number; conv: number }[]; cost7: number; daily: Record<string, number> }; // daily = 최근 7일(어제까지) 날별 비용
type Mat = Awaited<ReturnType<typeof material>>;

async function planLinks(t: string) {
  const rows = await db()<{ id: string; kind: string; campaign_id: string; keyword_ids: string[] | null }[]>`select id, kind, external->>'campaignId' as campaign_id,
      case when jsonb_typeof(external->'keywordIds') = 'array' then array(select jsonb_array_elements_text(external->'keywordIds')) else null end as keyword_ids
    from mkt_ad_plans where tenant = ${t} and provider = 'naver' and status in ('created', 'active', 'paused') and external->>'campaignId' is not null`;
  return new Map(rows.map((r) => [r.campaign_id, r]));
}

/** 캠페인 목록(설정값 기록 + 최근 성과) — 추적 표·검수가 같이 씀. wins 는 성과를 나눌 기간(최근 것이 앞) */
async function campaignsFor(t: string, wins: Win[], today: string) {
  const sql = db(); const yday = addDays(today, -1);
  const from = wins.reduce((a, w) => (w.from < a ? w.from : a), addDays(yday, -6)); const to = wins.reduce((a, w) => (w.to > a ? w.to : a), yday);
  const cb = await adCampaignBrands(sql, t);
  const [stats, kwCamps, latest, links, brands] = await Promise.all([
    sql<{ account_id: string; provider: string; campaign_id: string; name: string; brand_id: string | null; day: string; cost: number; clicks: number; conv: number }[]>`
      select s.account_id, a.provider, s.campaign_id, max(s.campaign_name) as name, ${campBrandExpr(sql)} as brand_id, to_char(s.day, 'YYYY-MM-DD') as day, sum(s.cost_krw)::float8 cost, sum(s.clicks)::float8 clicks, sum(s.conversions)::float8 conv
      from mkt_ad_stats s join mkt_ad_accounts a on a.id = s.account_id ${campBrandJoin(sql, cb)} where a.tenant = ${t} and s.day between ${from}::date and ${to}::date group by s.account_id, a.provider, s.campaign_id, 5, s.day`,
    sql<{ account_id: string; campaign_id: string }[]>`select distinct i.account_id, i.campaign_id from mkt_ad_items i join mkt_ad_accounts a on a.id = i.account_id where a.tenant = ${t} and i.kind = 'keyword' and i.day >= ${addDays(yday, -29)}::date`,
    settingsAsOf(t, today, ['campaign', 'adgroup']),
    planLinks(t),
    sql<{ id: string; name: string }[]>`select id, name from mkt_brands where tenant = ${t}`,
  ]);
  const bname = new Map(brands.map((b) => [b.id, b.name]));
  const accProv = new Map((await sql<{ id: string; provider: string; brand_id: string | null }[]>`select id, provider, brand_id from mkt_ad_accounts where tenant = ${t} and status <> 'disconnected'`).map((a) => [a.id, a]));
  const cbOf = new Map(cb.map((x) => [`${x.account_id}:${x.campaign_id}`, x.brand_id]));
  const m = new Map<string, Camp>();
  const get = (accountId: string, campaignId: string, name: string, brandId: string | null | undefined, provider?: string) => {
    const k = `${accountId}:${campaignId}`; let c = m.get(k);
    if (!c) {
      const b = brandId !== undefined ? brandId : cbOf.has(k) ? cbOf.get(k)! : accProv.get(accountId)?.brand_id ?? null;
      c = { accountId, provider: provider ?? accProv.get(accountId)?.provider ?? 'naver', campaignId, name, brandId: b, brandName: b ? bname.get(b) ?? '' : '', type: null, on: null, status: null, statusReason: null, trackingMode: null,
        dailyBudget: null, groups: [], read: false, planId: null, planKind: null, hasKw: false, stats: wins.map(() => ({ cost: 0, clicks: 0, conv: 0 })), cost7: 0, daily: {} };
      m.set(k, c);
    }
    if (!c.name && name) c.name = name;
    return c;
  };
  for (const r of latest.filter((x) => x.level === 'campaign' && x.account_id)) {
    const c = get(r.account_id!, r.campaign_id, r.campaign_name, undefined, 'naver');
    const v = r.vals; c.read = true; c.name = r.campaign_name || c.name;
    c.type = (v.campaignTp as string) ?? null; c.on = (v.on as boolean | null) ?? null; c.status = (v.status as string) ?? null; c.statusReason = (v.statusReason as string) ?? null;
    c.trackingMode = (v.trackingMode as string) ?? null; c.dailyBudget = v.dailyBudget == null ? null : Number(v.dailyBudget);
  }
  for (const r of latest.filter((x) => x.level === 'adgroup' && x.account_id)) {
    const c = m.get(`${r.account_id}:${r.campaign_id}`); if (!c) continue;
    c.groups.push({ id: r.key, name: r.adgroup_name, bidAmt: r.vals.bidAmt == null ? null : Number(r.vals.bidAmt), on: (r.vals.on as boolean | null) ?? null });
  }
  for (const s of stats) {
    const c = get(s.account_id, s.campaign_id, s.name, s.brand_id, s.provider);
    wins.forEach((w, i) => { if (s.day >= w.from && s.day <= w.to) { c.stats[i].cost += s.cost; c.stats[i].clicks += s.clicks; c.stats[i].conv += s.conv; } });
    if (s.day >= addDays(yday, -6) && s.day <= yday) { c.cost7 += s.cost; c.daily[s.day] = (c.daily[s.day] ?? 0) + s.cost; }
  }
  const kw = new Set(kwCamps.map((x) => `${x.account_id}:${x.campaign_id}`));
  for (const c of m.values()) {
    c.hasKw = kw.has(`${c.accountId}:${c.campaignId}`);
    const l = c.provider === 'naver' ? links.get(c.campaignId) : undefined; if (l) { c.planId = l.id; c.planKind = l.kind; }
    c.stats = c.stats.map((x) => ({ cost: Math.round(x.cost), clicks: Math.round(x.clicks), conv: Math.round(x.conv) })); c.cost7 = Math.round(c.cost7);
    for (const d of Object.keys(c.daily)) c.daily[d] = Math.round(c.daily[d]);
  }
  return { camps: [...m.values()].filter((c) => c.read ? c.status !== 'DELETED' : c.stats.some((x) => x.cost || x.clicks)), links };
}

async function material(t: string, st: WatchSettings, period: Period, now: Date) {
  const today = todaySeoul(now); const wins = reviewWins(today, period);
  await recordWorkinChanges(t, { now }).catch(() => {}); // #242 (가) 워크인에서 방금 바꾼 값(아침 읽기 전)도 지금 값으로
  const [{ camps, links }, check, ...brandWins] = await Promise.all([campaignsFor(t, wins, today), watchCheck(t, now, st), ...wins.map((w) => brandPeriod(t, w.from, w.to))]);
  const changes = await changesWithWorkin(t, wins.at(-1)!.from, addDays(today, -1), 60); // #242 ⑤ 기록 전 워크인 변경도
  const [limits, topKw] = await Promise.all([limitInfo(t, camps, today), topKeywords(t, wins[0])]);
  const past = await db()<{ title: string; target: string; status: string; result: any }[]>`select title, target, status, result from mkt_ad_suggestions where tenant = ${t} and status in ('applied', 'rejected') and decided_at > now() - interval '90 days' order by decided_at desc limit 10`;
  const kwIds = [...check.findings.filter((f) => f.kind === 'kw_pause' || f.kind === 'kw_bid_down').map((f) => f.itemId).filter((x): x is string => !!x), ...topKw.map((k) => k.item_id)];
  const kwRows = kwIds.length ? (await settingsAsOf(t, today, ['keyword'])).filter((r) => kwIds.includes(r.key)) : [];
  return { today, period, wins, camps, links, check, brandWins, changes, past, kwRows, st, limits, topKw };
}

type Limit = { budget: number; days: string[]; hit: string[]; status: string[]; note: string | null };
/**
 * #242 ③④ 하루 한도 소진(데스크톱 12/08): 최근 7일(어제까지) 날별 비용이 하루 예산의 90% 이상인 날 + 네이버 상태 '예산 소진'(CAMPAIGN_LIMITED_BY_BUDGET)을 본 날.
 * 지금 하루 예산을 바꾼 날 전은 세지 않음(그때는 다른 예산) — 기록 줄에서 바뀐 날(새벽 읽기면 그날부터, 낮 읽기면 다음 날부터) · 워크인에서 바꾼 날은 다음 날부터.
 * 새벽 읽기(서울 6시 전)에 본 '예산 소진'은 전날 것으로 셈.
 */
async function limitInfo(t: string, camps: Camp[], today: string) {
  const yday = addDays(today, -1); const from = addDays(yday, -6);
  const [log, wk] = await Promise.all([campaignDayLog(t, addDays(from, -40), today),
    db()<{ campaign_id: string; day: string; before: any; after: any }[]>`select p.external->>'campaignId' as campaign_id, to_char(c.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as day, c.before, c.after
      from mkt_ad_changes c join mkt_ad_plans p on p.id = c.plan_id where c.tenant = ${t} and p.provider = 'naver' and c.kind = 'budget' and c.status = 'applied' and c.created_at > now() - interval '50 days' order by c.created_at`]);
  const out = new Map<string, Limit>();
  for (const x of camps) {
    if (x.provider !== 'naver' || !x.read || x.on === false || !x.dailyBudget || x.dailyBudget <= 0) continue;
    const mine = log.filter((r) => r.account_id === x.accountId && r.key === x.campaignId);
    let since: string | null = null; let note: string | null = null;
    for (const r of mine) if (r.prev && (r.prev.dailyBudget ?? null) !== (r.vals.dailyBudget ?? null)) {
      const d = r.hour < 6 ? r.day : addDays(r.day, 1);
      if (!since || d >= since) { since = d; note = `${md(r.day)} ${r.changed_by === 'workin' ? '워크인' : '네이버 화면 등'}에서 ${wonB(r.prev.dailyBudget)} → ${wonB(r.vals.dailyBudget)}`; }
    }
    for (const c of wk.filter((y) => y.campaign_id === x.campaignId)) { const d = addDays(c.day, 1); if (!since || d >= since) { since = d; note = `${md(c.day)} 워크인에서 ${wonB(c.before?.dailyBudget)} → ${wonB(c.after?.dailyBudget)}`; } }
    const days = Array.from({ length: 7 }, (_, i) => addDays(from, i)).filter((d) => !since || d >= since);
    const seen = new Set(mine.filter((r) => r.vals.statusReason === 'CAMPAIGN_LIMITED_BY_BUDGET').map((r) => (r.hour < 6 ? addDays(r.day, -1) : r.day)));
    const status = days.filter((d) => seen.has(d));
    const hit = days.filter((d) => (x.daily[d] ?? 0) >= x.dailyBudget! * LIMIT_PCT || seen.has(d));
    out.set(x.campaignId, { budget: x.dailyBudget, days, hit, status, note });
  }
  return out;
}

/** #242 ⑥ 키워드별 비용·클릭(대상 기간 비용 상위 15) — AI 재료(비용 쏠림·비싼 클릭) */
async function topKeywords(t: string, w: Win) {
  return db()<{ account_id: string; campaign_id: string; item_id: string; name: string; cost: number; clicks: number; conv: number }[]>`
    select i.account_id::text, i.campaign_id, i.item_id, max(i.item_name) as name, sum(i.cost_krw)::float8 cost, sum(i.clicks)::float8 clicks, sum(i.conversions)::float8 conv
    from mkt_ad_items i join mkt_ad_accounts a on a.id = i.account_id where a.tenant = ${t} and a.status <> 'disconnected' and i.kind = 'keyword' and i.day between ${w.from}::date and ${w.to}::date
    group by i.account_id, i.campaign_id, i.item_id having sum(i.cost_krw) > 0 order by sum(i.cost_krw) desc limit 15`;
}

const unlinkedOf = (camps: Camp[]) => camps.filter((c) => c.provider === 'naver' && !c.planId && (c.on === true || c.cost7 > 0));

/** AI 에 줄 재료(글) — 숫자는 서버가 셈, 이름·id 는 그대로 */
function materialText(M: Mat) {
  const W = M.wins; const L: string[] = [];
  L.push(`[검수] ${M.period === 'week' ? '주간' : '월간'} · 대상 ${W[0].from}~${W[0].to} · 비교 ${W.slice(1).map((w) => `${w.from}~${w.to}`).join(', ')}`);
  const c = M.check;
  L.push(`[회사 월 상한] ${c.cap ? `${won(c.cap.cap)} · 이번 달 ${won(c.cap.spend)}(${c.cap.pct}%) · 달 ${c.cap.elapsedPct}% 지남` : '없음'} — 상한을 올리는 제안은 하지 않음`);
  L.push(`[문의 추적] 광고 키워드를 아는 문의·신청 ${c.tracking.coverage ?? '알 수 없음'}% · 사이트 단추 기록 ${c.tracking.beacon ? '있음' : '없음'} · 네이버 자동 추적 주소 기록 ${c.tracking.naverIds ? '있음' : '없음'} · 광고 키워드 적힌 전화 ${c.tracking.calls ? '있음' : '없음'}`);
  for (const x of c.tiers) L.push(`[같은 순위 이번 달 지출] ${x.text} — 대표: 같은 순위 사업은 비슷하게 씀`);
  for (const b of c.brands) {
    const rows = M.brandWins.map((bw) => bw.rows.find((x) => x.brandId === b.brandId));
    if (b.brandId && !M.camps.some((x) => x.brandId === b.brandId)) { L.push(`[사업 ${b.name}] 캠페인 없음(홍보 대기) — 이 사업 광고 캠페인이 0개입니다. '캠페인이 켜져 있는지 확인' 같은 제안을 하지 말고, 이 사업은 '캠페인 없음(홍보 대기)'라고만 쓰세요 · 월 계획 ${b.plan ? won(b.plan) : '없음'}`); continue; }
    const D = M.camps.filter((x) => x.brandId === b.brandId && x.provider === 'naver' && x.read && x.on !== false && (x.dailyBudget ?? 0) > 0).reduce((a, x) => a + x.dailyBudget!, 0);
    L.push(`[사업 ${b.name}] 월 계획 ${b.plan ? won(b.plan) : '없음'} · 이번 달 ${won(b.mtd)}${b.planPct != null ? `(${b.planPct}%)` : ''} · 켜진 네이버 캠페인 하루 예산 합 ${D ? `${won(D)}(× 그 달 날 수 = ${won(D * daysIn(M.today.slice(0, 7)))})` : '없음·읽지 못함'} · 기간별(비용/클릭/문의·신청): ${rows.map((r, i) => `${W[i].label} ${won(r?.cost ?? 0)}/${r?.clicks ?? 0}/${r?.leads ?? 0}`).join(' · ')}`);
  }
  for (const x of M.camps) {
    const g = x.groups.filter((y) => y.bidAmt != null);
    L.push(`[캠페인 ${x.campaignId}] ${x.name} · 사업 ${x.brandName || '미지정'} · ${x.provider}${x.type ? `·${x.type}` : ''} · ${x.planId ? `워크인 연결(${x.planKind === 'imported' ? '가져온 캠페인' : '워크인 세팅안'})` : '워크인 연결 안 됨(적용 불가)'}`
      + ` · 켜짐 ${x.on == null ? '읽지 못함' : x.on ? '예' : '아니오(꺼진 캠페인 — 켜기 말고는 제안 대상 아님)'} · 하루 예산 ${x.dailyBudget == null ? '읽지 못함' : x.dailyBudget ? won(x.dailyBudget) : '제한 없음'} · 상태 ${x.status ?? '읽지 못함'}${x.statusReason ? `(${x.statusReason})` : ''}`
      + ` · 자동 추적 ${x.trackingMode ? TRACKING_LABEL[x.trackingMode] ?? x.trackingMode : '읽지 못함'} · 키워드 성과 ${x.hasKw ? '있음' : '없음'}`
      + ` · 광고 그룹(켜짐/꺼짐·입찰가) ${g.length ? g.map((y) => `${y.id}(${y.name}) ${y.on === false ? '꺼짐(제안 대상 아님)' : y.on ? '켜짐' : '켜짐 읽지 못함'} ${won(y.bidAmt!)}`).join(', ') : '읽지 못함'}`
      + ` · 기간별(비용/클릭/매체 전환): ${x.stats.map((s, i) => `${W[i].label} ${won(s.cost)}/${s.clicks}/${s.conv}`).join(' · ')}`
      + limitText(M.limits.get(x.campaignId), x));
  }
  // #242 ⑥ 키워드별 비용·클릭(대상 기간 상위) — 비용 쏠림·비싼 클릭
  if (M.topKw.length) {
    L.push(`[키워드 비용 상위 ${W[0].label}] 캠페인 비용 중 몫·클릭당 비용(캠페인 평균 대비)`);
    for (const k of M.topKw) {
      const x = M.camps.find((y) => y.accountId === k.account_id && y.campaignId === k.campaign_id); const cs = x?.stats[0];
      const cpc = k.clicks ? k.cost / k.clicks : null; const avg = cs?.clicks ? cs.cost / cs.clicks : null;
      const row = M.kwRows.find((r) => r.key === k.item_id); const bid = row ? (row.vals.useGroupBidAmt === true ? '그룹 입찰가' : row.vals.bidAmt == null ? '읽지 못함' : won(Number(row.vals.bidAmt))) : '읽지 못함';
      L.push(`[키워드 ${k.item_id}] ${k.name} · 캠페인 ${k.campaign_id} · 비용 ${won(k.cost)}${cs?.cost ? `(캠페인의 ${Math.round((k.cost / cs.cost) * 100)}%)` : ''} · 클릭 ${Math.round(k.clicks)}`
        + ` · 클릭당 ${cpc == null ? '클릭 없음' : won(cpc)}${cpc != null && avg ? `(캠페인 평균 ${won(avg)}의 ${Math.round((cpc / avg) * 10) / 10}배)` : ''} · 매체 전환 ${Math.round(k.conv)} · 입찰가 ${bid}`);
    }
  }
  const f = c.findings.filter((y) => y.kind !== 'cap');
  if (f.length) L.push(`[매일 점검 발견] ${f.map((y) => `${y.title} — ${y.detail}`).join(' / ')}`);
  if (M.changes.length) L.push(`[최근 설정 변경] ${M.changes.slice(0, 20).map((y) => `${y.day} ${y.level} ${y.campaign_name || y.item_name} ${JSON.stringify(y.prev)}→${JSON.stringify(y.vals)} (${y.changed_by === 'workin' ? ((y as SettingChange).pre ? '워크인(설정값 기록 전)' : '워크인') : y.changed_by === 'settings' ? '워크인 설정' : '네이버 화면 등'})`).join(' / ')}`);
  if (M.past.length) L.push(`[지난 제안 결과] ${M.past.map((p) => `${p.title}: ${p.status === 'applied' ? '적용' : '거절'}${p.result?.summary ? ` — ${p.result.summary}` : ''}`).join(' / ')}`);
  return L.join('\n');
}

const limitText = (L: Limit | undefined, x: Camp) => !L || !L.hit.length ? ''
  : ` · 최근 7일 하루 예산 90% 넘게 쓴 날 ${L.hit.length}/${L.days.length}일(${L.hit.map((d) => `${md(d)} ${won(x.daily[d] ?? 0)}`).join(', ')})${L.status.length ? ` · 네이버 '예산 소진' 기록 ${L.status.length}일` : ''}${L.note ? ` · 하루 예산 바꾼 날 ${L.note}` : ''}`;

// ---------------- 제안 만들기·확인 ----------------
type Sug = { source: 'ai' | 'rule'; brandId: string | null; brandName: string; accountId: string | null; campaignId: string; campaignName: string; planId: string | null; target: Target; targetIds: string[];
  current: number | null; proposed: number | null; title: string; reason: string; evidence: string[]; expected: string; confidence: Conf; needCheck: boolean; moneyUp: boolean;
  planFit?: boolean; limit?: boolean; options?: Opt[] }; // planFit: 월 계획에 맞춘 내림(문의 성과 판단이 아님 → 추적이 약해도 '확인 필요'로 내리지 않음, 저장 안 함)
/** #242 ③ 한 카드 여러 고르기(하루 한도 소진): 대표가 하나를 골라 [적용] — 그대로 두려면 [보류] */
type Opt = { key: string; label: string; target: Target; targetIds: string[]; current: number | null; proposed: number | null; moneyUp: boolean; brandId?: string | null; bids?: Record<string, number>; base?: Record<string, number>; detail: string; note?: string }; // base = 제안 만들 때 그룹별 입찰가([적용] 직전 비교)
const trackingWeak = (M: Mat) => M.check.tracking.coverage === null || M.check.tracking.coverage <= 50; // #242 ② 절반이면 약함
/** #242 ② 자동 추적 꺼짐·플레이스 캠페인: 광고 키워드를 아는 문의가 안 생기므로 '문의 0'을 믿을 수 없음 */
const untrackedCamp = (x: Camp | null | undefined) => !!x && x.provider === 'naver' && (x.trackingMode === 'TRACKING_DISABLED' || x.type === 'PLACE');
const isDown = (s: Sug) => s.target === 'pause' || s.target === 'kw_pause' || ((s.target === 'group_bid' || s.target === 'budget') && s.proposed != null && s.current != null && s.proposed < s.current);

/**
 * 데스크톱 12/08 ③: 덜 쓰는 사업이 왜 못 쓰는지 — 켜진 네이버 캠페인 하루 예산 합(D)과 최근 7일 하루 평균 비용(avg)으로 나눔.
 * noSpend = 예산이 있는데 그 절반도 못 씀(검색어가 적거나 입찰가가 낮아 노출·클릭이 적음) → 예산을 올려도 늘지 않음
 * smallBudget = 예산을 다 써도 월 계획 속도(perDay)에 못 미침 → 하루 예산 올림
 */
function spendCause(M: Mat, brandId: string, plan: number) {
  const days = daysIn(M.today.slice(0, 7)); const perDay = plan / days;
  const xs = M.camps.filter((x) => x.brandId === brandId && x.provider === 'naver' && x.read && x.on !== false && (x.dailyBudget ?? 0) > 0);
  const D = xs.reduce((a, x) => a + x.dailyBudget!, 0); const avg = Math.round(xs.reduce((a, x) => a + x.cost7, 0) / 7);
  return { xs, D, avg, perDay, noSpend: xs.length > 0 && avg < D * 0.5, smallBudget: xs.length > 0 && D < perDay * 0.9 };
}

function ruleSuggestions(M: Mat): Sug[] {
  const out: Sug[] = []; const c = M.check; const st = M.st;
  const camp = (id: string) => M.camps.find((x) => x.campaignId === id) ?? null;
  // #242 ③ 하루 한도 소진 캠페인: 예산 내림 제안은 따로 내지 않고 한 카드(③-2)로 모음
  const lim = new Map([...M.limits].filter(([, v]) => v.hit.length >= LIMIT_DAYS));
  const fold = new Map<string, { value: number; why: 'plan' | 'lead'; D?: number; plan?: number; days?: number }>();
  const base = (x: Camp | null): Pick<Sug, 'source' | 'brandId' | 'brandName' | 'accountId' | 'campaignId' | 'campaignName' | 'planId' | 'needCheck' | 'moneyUp'> =>
    ({ source: 'rule', brandId: x?.brandId ?? null, brandName: x?.brandName ?? '', accountId: x?.accountId ?? null, campaignId: x?.campaignId ?? '', campaignName: x?.name ?? '', planId: x?.planId ?? null, needCheck: false, moneyUp: false });
  // ① 추적 먼저(문의 0 판단의 전제)
  const off = M.camps.filter((x) => x.provider === 'naver' && x.on !== false && x.trackingMode === 'TRACKING_DISABLED');
  if (trackingWeak(M) || off.length) out.push({ ...base(null), target: 'tracking', targetIds: off.map((x) => x.campaignId), current: c.tracking.coverage, proposed: null,
    title: '문의 추적 먼저 확인', reason: '광고 키워드를 아는 문의가 적으면 \'문의 0\'이 진짜 0인지 알 수 없어 입찰가 내림·끄기 판단이 틀릴 수 있습니다.',
    evidence: [`광고 키워드를 아는 문의·신청 ${c.tracking.coverage ?? 0}%`, ...(off.length ? [`자동 추적 꺼진 캠페인: ${off.map((x) => x.name).join(', ')}`] : []),
      ...[!c.tracking.beacon && '이 기간 사이트 전화·문의 단추 기록 없음', !c.tracking.naverIds && '이 기간 네이버 자동 추적 주소 기록 없음', !c.tracking.calls && '이 기간 광고 키워드 적힌 전화 기록 없음'].filter((y): y is string => !!y)].slice(0, 4),
    expected: '추적이 켜지면 다음 검수부터 키워드·캠페인별 문의로 판단', confidence: 'high' });
  // ② 키워드(매일 점검 ①): 워크인 세팅안 키워드 = 끄기, 가져온 캠페인 그룹 입찰가 키워드 = 그 그룹 입찰가 내림, 나머지 = 네이버 화면에서
  for (const f of c.findings.filter((y) => y.kind === 'kw_pause' || y.kind === 'kw_bid_down')) {
    const k = M.kwRows.find((r) => r.key === f.itemId); const x = k ? camp(k.campaign_id) : null;
    const kwName = f.title.replace(/^[^:]+:\s*/, '');
    if (f.kind === 'kw_pause') {
      out.push({ ...base(x), planId: f.planId ?? null, target: 'kw_pause', targetIds: f.itemId ? [f.itemId] : [], current: null, proposed: null,
        title: `키워드 끄기: ${kwName}`, reason: `${st.kwDays}일씩 ${f.weeks}번 연속 비용만 나가고 문의·신청이 없습니다.`, evidence: [f.detail], expected: `이 키워드 ${st.kwDays}일 비용 약 ${won(f.cost ?? 0)} 절약`, confidence: 'mid' });
      continue;
    }
    const g = x && k ? x.groups.find((y) => y.id === k.adgroup_id) : null;
    if (x?.planKind === 'imported' && k?.vals.useGroupBidAmt === true && g?.bidAmt) {
      const p = Math.max(70, r10(g.bidAmt * 0.8));
      if (p < g.bidAmt) out.push({ ...base(x), target: 'group_bid', targetIds: [g.id], current: g.bidAmt, proposed: p,
        title: `그룹 입찰가 내림: ${g.name} ${won(g.bidAmt)} → ${won(p)}`, reason: `그룹 안 키워드 '${kwName}'이(가) 비용만 나가고 문의·신청이 없습니다(그룹 입찰가를 쓰는 키워드).`, evidence: [f.detail, `그룹 키워드 모두에 같이 적용됩니다`], expected: '클릭 단가·비용 약 20% 감소', confidence: 'mid' });
    } else out.push({ ...base(x), planId: null, target: 'hold', targetIds: f.itemId ? [f.itemId] : [], current: k?.vals.bidAmt == null ? null : Number(k.vals.bidAmt), proposed: k?.vals.bidAmt == null ? null : Math.max(70, r10(Number(k.vals.bidAmt) * 0.8)),
      title: `키워드 입찰가 내림(네이버 광고 화면에서): ${kwName}`, reason: '키워드 자체 입찰가는 워크인에서 바꾸지 않습니다 — 네이버 광고 화면에서 약 20% 내려 보세요.', evidence: [f.detail], expected: '클릭 단가 감소', confidence: 'mid' });
  }
  // ②-1 하루 예산이 월 계획보다 큼(데스크톱 12/08 마 → 07:10 고침): 하루 예산 합 × 날 수 가 계획 × overRatio 를 넘고, 실제 쓰는 속도(최근 7일 하루 평균 × 남은 날 + 이번 달 쓴 돈)도
  //      월 계획을 넘을 때만 → 남은 계획(남은 날 하루 몫)에 맞춰 하루 예산 내림(캠페인별 비율대로). 하루 예산을 다 못 쓰는 캠페인은 예산이 커도 계획을 넘지 않으므로 내지 않음
  //      월 상한 자동 멈춤은 워크인 세팅안·가져온 캠페인만 — 연결 안 된 캠페인은 상한에 닿아도 멈추지 않으므로 이유에 적음
  const yd = addDays(M.today, -1); const days = daysIn(yd.slice(0, 7)); const left = days - Number(yd.slice(8, 10)); const over = new Set<string>();
  for (const b of c.brands) {
    if (!b.plan || !b.brandId) continue;
    const xs = M.camps.filter((x) => x.brandId === b.brandId && x.provider === 'naver' && x.read && x.on !== false && (x.dailyBudget ?? 0) > 0);
    const D = xs.reduce((a, x) => a + x.dailyBudget!, 0);
    if (!xs.length || D * days <= b.plan * st.overRatio) continue;
    const avg = Math.round(M.camps.filter((x) => x.brandId === b.brandId).reduce((a, x) => a + x.cost7, 0) / 7); // 이 사업 모든 캠페인 최근 7일 하루 평균(이번 달 쓴 돈과 같은 범위)
    const proj = Math.round(b.mtd + avg * left);
    if (proj <= b.plan) continue; // 실제 속도로는 계획 안 — 하루 예산이 커도 다 쓰지 못함(데스크톱 12/08 07:10)
    over.add(b.brandId); const perDay = b.plan / days; const rest = Math.max(0, b.plan - b.mtd); const need = left > 0 ? rest / left : perDay; // 남은 날 하루 몫
    for (const x of xs.sort((a, y) => y.dailyBudget! - a.dailyBudget!).slice(0, 3)) {
      const p = Math.max(50, r10(x.dailyBudget! * 0.5), Math.floor((x.dailyBudget! * need) / D / 10) * 10); if (p >= x.dailyBudget!) continue; // 한 번에 절반까지(적용 범위와 같음)
      if (lim.has(x.campaignId)) { fold.set(x.campaignId, { value: p, why: 'plan', D, plan: b.plan, days }); continue; }
      out.push({ ...base(x), target: 'budget', targetIds: [], current: x.dailyBudget, proposed: p, planFit: true,
        title: `하루 예산이 월 계획보다 큼: ${x.name} ${won(x.dailyBudget!)} → ${won(p)}`,
        reason: `${b.name}은(는) 최근 7일 하루 평균 ${won(avg)}씩 씁니다 — 이 속도면 이번 달 약 ${won(proj)}로 월 계획 ${won(b.plan)}을 넘습니다`
          + (rest > 0 ? `(남은 ${left}일 하루 몫 약 ${won(need)}).` : '(이미 계획을 다 씀).')
          + ' 하루 예산을 남은 계획에 맞춰 내리거나, 계획이 틀렸으면 [보류]하고 광고 점검 기준에서 월 계획을 고치세요.'
          + (x.planId ? '' : ' 이 캠페인은 워크인에 연결 안 돼 회사 월 상한에 닿아도 자동으로 멈추지 않습니다.'),
        evidence: [`최근 7일 하루 평균 ${won(avg)} × 남은 ${left}일 + 이번 달 쓴 돈 ${won(b.mtd)} = 예상 ${won(proj)}`, `월 계획 ${won(b.plan)}${b.planPct != null ? ` · 지금 ${b.planPct}%` : ''}`,
          `켜진 캠페인 ${xs.length}개 하루 예산 합 ${won(D)}`],
        expected: `이번 달 비용이 월 계획(${won(b.plan)}) 안으로 — 실제 비용은 클릭에 따라 더 적을 수 있음`, confidence: 'mid' });
    }
  }
  // ③ 키워드 없는 캠페인(플레이스 등): 하루 예산 20% 내림(제한 없음이면 그룹 입찰가 20% 내림)
  for (const f of c.findings.filter((y) => y.kind === 'camp_no_lead')) {
    const x = camp(f.campaignId ?? ''); if (!x) continue;
    if (x.dailyBudget) { const p = Math.max(50, r10(x.dailyBudget * 0.8));
      if (lim.has(x.campaignId)) { if (!fold.has(x.campaignId)) fold.set(x.campaignId, { value: p, why: 'lead' }); continue; }
      out.push({ ...base(x), target: 'budget', targetIds: [], current: x.dailyBudget, proposed: p, title: `하루 예산 내림: ${x.name} ${won(x.dailyBudget)} → ${won(p)}`, reason: `${st.kwDays}일 동안 비용이 ${won(f.cost ?? 0)} 나갔는데 이 사업 전화·문의가 없습니다.`, evidence: [f.detail], expected: '하루 최대 비용 20% 감소 — 2주 뒤 문의 변화 확인', confidence: 'mid' });
    } else { const g = x.groups.filter((y) => y.bidAmt && y.bidAmt > 70 && y.on !== false).sort((a, b) => b.bidAmt! - a.bidAmt!).slice(0, 3);
      for (const y of g) { const p = Math.max(70, r10(y.bidAmt! * 0.8));
        out.push({ ...base(x), target: 'group_bid', targetIds: [y.id], current: y.bidAmt, proposed: p,
          title: `그룹 입찰가 내림: ${x.name} › ${y.name} ${won(y.bidAmt!)} → ${won(p)}`, reason: `${st.kwDays}일 동안 비용이 ${won(f.cost ?? 0)} 나갔는데 이 사업 전화·문의가 없습니다(하루 예산 제한 없음).`, evidence: [f.detail], expected: '클릭 단가·비용 약 20% 감소', confidence: 'mid' }); }
      if (!g.length) out.push({ ...base(x), planId: null, target: 'hold', targetIds: [], current: null, proposed: null, title: `확인 필요: ${x.name}`, reason: '비용이 나가는데 문의가 없고, 하루 예산·입찰가를 읽지 못했습니다 — 네이버 광고 화면에서 확인하세요.', evidence: [f.detail], expected: '', confidence: 'low' });
    }
  }
  // ④ 덜 쓰는 쪽: 예산에 막힌 캠페인이 있으면 하루 예산 올림(돈 늘어남 — 관리자) · 예산이 남는데 못 쓰면 검색어·입찰가(데스크톱 12/08 ③) ·
  //    예산을 다 써도 계획에 못 미치면 하루 예산 올림 · 켜진 캠페인이 없으면 사업 월 계획을 실제 속도에 맞춤. 늘리는 [적용]은 대표·관리자만
  // 데스크톱 12/08 07:30 (나) 캠페인이 0개인 사업 — 계획을 0으로 내리거나 '켜져 있는지 확인'이라 하지 않음.
  //   '덜 씀' 판정(그 달 일정 비율이 지난 뒤)과 상관없이 월 계획만 있으면 늘 한 장(데스크톱 12/08 14:40 ④)
  for (const b of c.brands) {
    if (!b.plan || !b.brandId || M.camps.some((x) => x.brandId === b.brandId)) continue;
    out.push({ ...base(null), brandId: b.brandId, brandName: b.name, planId: null, target: 'hold', targetIds: [], current: null, proposed: null, title: `캠페인 없음(홍보 대기): ${b.name}`,
      reason: `${b.name}은(는) 월 계획 ${won(b.plan)}이 있지만 광고 캠페인이 0개입니다. 홍보를 시작해 캠페인을 만들면 다음 검수부터 쓰는 속도를 봅니다 — 지금 할 일은 없습니다.`,
      evidence: [`이번 달 쓴 돈 ${won(b.mtd)} · 월 계획 ${won(b.plan)}`], expected: '', confidence: 'high' });
  }
  const passed = Number(addDays(M.today, -1).slice(8, 10)) / daysIn(addDays(M.today, -1).slice(0, 7));
  for (const f of c.findings.filter((y) => y.kind === 'brand_under')) {
    const b = c.brands.find((y) => y.brandId === f.brandId); if (!b?.plan) continue;
    if (!M.camps.some((x) => x.brandId === b.brandId)) continue; // 캠페인 0개 사업은 위 '캠페인 없음(홍보 대기)' 카드 하나만
    const sc = spendCause(M, b.brandId!, b.plan);
    if (over.has(b.brandId!) && !sc.noSpend) continue; // 예산이 계획보다 큰 사업은 ②-1 제안만(계획 내림·예산 올림과 엇갈리지 않게)
    if (M.camps.some((x) => x.brandId === b.brandId && lim.has(x.campaignId))) continue; // 한도 소진 카드에서 함께 고름
    const limited = M.camps.filter((x) => x.brandId === b.brandId && x.on !== false && x.statusReason === 'CAMPAIGN_LIMITED_BY_BUDGET' && x.dailyBudget);
    if (limited.length) { for (const x of limited.slice(0, 2)) { const p = r10(x.dailyBudget! * 1.2);
      out.push({ ...base(x), target: 'budget', targetIds: [], current: x.dailyBudget, proposed: p, title: `하루 예산 올림: ${x.name} ${won(x.dailyBudget!)} → ${won(p)}`, reason: `${b.name}은(는) 계획보다 덜 쓰는데 이 캠페인은 하루 예산에 막혀 노출이 멈춥니다(네이버 상태: 예산 소진).`, evidence: [f.detail], expected: '노출 시간이 늘어 계획 속도에 가까워짐', confidence: 'mid' }); } continue; }
    if (sc.noSpend) { // 예산은 남는데 못 씀 — 예산을 올려도 늘지 않음: 그룹 입찰가 올림(20%) 고르기 + 검색어 늘리기는 네이버 화면에서
      const top = sc.xs.sort((a, y) => y.dailyBudget! - a.dailyBudget!)[0];
      const gs = top.groups.filter((y) => y.bidAmt && y.on !== false).sort((a, y) => a.bidAmt! - y.bidAmt!).slice(0, 5);
      const bids: Record<string, number> = {}; for (const y of gs) { const v = Math.min(100000, r10(y.bidAmt! * 1.2)); if (v > y.bidAmt!) bids[y.id] = v; }
      const bk = Object.keys(bids);
      const opts: Opt[] = [
        ...(bk.length ? [{ key: 'bid_up', label: '그룹 입찰가 올림(20%)', target: 'group_bid' as Target, targetIds: bk, current: bk.length === 1 ? gs.find((y) => y.id === bk[0])!.bidAmt : null, proposed: bk.length === 1 ? bids[bk[0]] : null,
          moneyUp: true, bids, base: Object.fromEntries(gs.filter((y) => bids[y.id]).map((y) => [y.id, y.bidAmt!])), detail: gs.filter((y) => bids[y.id]).map((y) => `${y.name} ${won(y.bidAmt!)} → ${won(bids[y.id])}`).join(', '),
          note: '노출 순위·클릭이 늘 수 있음 — 클릭당 비용도 오름' }] : []),
        { key: 'keywords', label: '검색어 늘리기(네이버 광고 화면에서)', target: 'hold', targetIds: [], current: null, proposed: null, moneyUp: false,
          detail: `${top.name}에 찾는 사람이 많은 검색어를 더하거나 꺼진 키워드·그룹을 확인`, note: '워크인에서 바꾸지 않음 — 확인한 뒤 [확인함]' },
      ];
      out.push({ ...base(top), target: opts[0].target, targetIds: opts[0].targetIds, current: opts[0].current, proposed: opts[0].proposed, moneyUp: false, options: opts,
        title: `검색어·입찰가가 낮아 예산을 못 씀: ${b.name}`,
        reason: `켜진 캠페인 하루 예산 합은 ${won(sc.D)}인데 최근 7일 하루 평균 ${won(sc.avg)}만 썼습니다 — 예산이 막는 게 아니라 검색어가 적거나 입찰가가 낮아 노출·클릭이 적습니다. 하루 예산을 올려도 늘지 않습니다.`
          + (sc.smallBudget ? ` 하루 예산도 월 계획 속도(하루 약 ${won(sc.perDay)})보다 작지만, 지금 예산부터 쓰이게 한 뒤 올리세요.` : ''),
        evidence: [f.detail, `켜진 캠페인 ${sc.xs.length}개 하루 예산 합 ${won(sc.D)} · 최근 7일 하루 평균 ${won(sc.avg)}`, `월 계획 ${won(b.plan)} = 하루 약 ${won(sc.perDay)}`,
          ...(gs.length ? [`${top.name} 그룹 입찰가: ${gs.map((y) => `${y.name} ${won(y.bidAmt!)}`).join(', ')}`] : [])].slice(0, 4),
        expected: '노출·클릭이 늘어 계획 속도에 가까워짐 — 2주 뒤 결과를 붙임', confidence: 'mid' });
      continue;
    }
    if (sc.smallBudget) { // 예산을 거의 다 쓰는데 계획 속도보다 작음 → 가장 큰 캠페인 하루 예산을 모자란 만큼(최대 1.5배 — 적용 범위와 같음)
      const top = sc.xs.sort((a, y) => y.dailyBudget! - a.dailyBudget!)[0];
      const p = Math.min(r10(top.dailyBudget! * 1.5), Math.ceil((top.dailyBudget! + (sc.perDay - sc.D)) / 10) * 10);
      if (p > top.dailyBudget!) out.push({ ...base(top), target: 'budget', targetIds: [], current: top.dailyBudget, proposed: p, moneyUp: true,
        title: `하루 예산이 계획보다 작음: ${top.name} ${won(top.dailyBudget!)} → ${won(p)}`,
        reason: `${b.name} 켜진 캠페인 하루 예산 합 ${won(sc.D)}을 거의 다 쓰는데(최근 7일 하루 평균 ${won(sc.avg)}) 월 계획 속도는 하루 약 ${won(sc.perDay)}입니다 — 예산이 작아 못 씁니다.`,
        evidence: [f.detail, `켜진 캠페인 ${sc.xs.length}개 하루 예산 합 ${won(sc.D)} · 최근 7일 하루 평균 ${won(sc.avg)}`, `월 계획 ${won(b.plan)} = 하루 약 ${won(sc.perDay)}`],
        expected: '하루 최대 비용이 계획 속도에 가까워짐 — 실제 비용은 클릭에 따라 더 적을 수 있음', confidence: 'mid' });
      continue;
    }
    { const proj = Math.round(b.mtd / Math.max(passed, 0.01)); const p = Math.max(proj > 0 ? 10000 : 0, Math.ceil(proj / 10000) * 10000);
      if (p < b.plan) out.push({ ...base(null), brandId: b.brandId, brandName: b.name, target: 'brand_plan', targetIds: [], current: b.plan, proposed: p, title: `${b.name} 월 계획 ${won(b.plan)} → ${won(p)}`, reason: '켜진 캠페인·하루 예산으로는 이 계획을 다 쓰지 못합니다 — 계획을 실제 속도에 맞추거나, 캠페인을 늘리려면 [보류]하세요.', evidence: [f.detail, `지금 속도로 이번 달 예상 ${won(proj)}`], expected: '다른 사업에 계획을 나눌 수 있음(회사 월 상한은 그대로)', confidence: 'low' });
    }
  }
  // ③-2 하루 한도 소진(데스크톱 12/08): 최근 7일 중 3일 이상 하루 예산 90% 넘게 씀(또는 네이버 '예산 소진') → 한 카드에서 고르기
  //      사업이 월 계획보다 크게 잡혀 있으면 '월 계획 올림 / 입찰가 내림 / 하루 예산 내림', 아니면 '하루 예산 올림 / 입찰가 내림 (/ 문의 없음 예산 내림)'
  for (const [cid, L] of lim) {
    const x = camp(cid); if (!x || !x.dailyBudget) continue;
    const B = x.dailyBudget; const f = fold.get(cid); const bb = c.brands.find((y) => y.brandId === x.brandId);
    const gs = x.groups.filter((y) => y.bidAmt && y.bidAmt > 70 && y.on !== false).sort((a, y) => y.bidAmt! - a.bidAmt!).slice(0, 5);
    const bids: Record<string, number> = {}; for (const y of gs) { const v = Math.max(70, r10(y.bidAmt! * 0.8)); if (v < y.bidAmt!) bids[y.id] = v; }
    const bidKeys = Object.keys(bids);
    const bidOpt: Opt | null = bidKeys.length ? { key: 'bid_down', label: '입찰가 내림(20%)', target: 'group_bid', targetIds: bidKeys,
      current: bidKeys.length === 1 ? gs.find((y) => y.id === bidKeys[0])!.bidAmt : null, proposed: bidKeys.length === 1 ? bids[bidKeys[0]] : null, moneyUp: false, bids, base: Object.fromEntries(gs.filter((y) => bids[y.id]).map((y) => [y.id, y.bidAmt!])),
      detail: gs.filter((y) => bids[y.id]).map((y) => `${y.name} ${won(y.bidAmt!)} → ${won(bids[y.id])}`).join(', '), note: '같은 예산으로 클릭을 더 받아 노출이 덜 끊김 — 순위가 내려갈 수 있음' } : null;
    const opts: Opt[] = [];
    if (f?.why === 'plan' && bb?.plan) {
      const need = Math.ceil((f.D! * f.days!) / 10000) * 10000;
      opts.push({ key: 'plan_up', label: '월 계획 올림', target: 'brand_plan', targetIds: [], current: bb.plan, proposed: need, moneyUp: true, brandId: bb.brandId,
        detail: `${bb.name} 월 계획 ${won(bb.plan)} → ${won(need)}(켜진 캠페인 하루 예산 합 ${won(f.D!)} × ${f.days}일)`, note: '회사 월 상한은 그대로 — 상한에 닿으면 워크인에 연결된 캠페인은 멈춤' });
      if (bidOpt) opts.push(bidOpt);
      opts.push({ key: 'budget_down', label: '하루 예산 내림(계획 속도)', target: 'budget', targetIds: [], current: B, proposed: f.value, moneyUp: false, detail: `${won(B)} → ${won(f.value)}`, note: '노출이 더 일찍 끊길 수 있음' });
    } else {
      const up = r10(B * 1.2);
      opts.push({ key: 'budget_up', label: '하루 예산 올림(20%)', target: 'budget', targetIds: [], current: B, proposed: up, moneyUp: true, detail: `${won(B)} → ${won(up)}`, note: '노출 시간이 늘어남 — 하루 최대 비용도 늘어남' });
      if (bidOpt) opts.push(bidOpt);
      if (f) { const weakLead = trackingWeak(M) || untrackedCamp(x);
        opts.push({ key: 'budget_down', label: '하루 예산 내림(문의 없음)', target: 'budget', targetIds: [], current: B, proposed: f.value, moneyUp: false, detail: `${won(B)} → ${won(f.value)}`,
          note: `${st.kwDays}일 동안 이 사업 전화·문의 없음${weakLead ? ' — 문의 추적이 약해 확인 필요' : ''}` }); }
    }
    const o0 = opts[0];
    out.push({ ...base(x), target: o0.target, targetIds: o0.targetIds, current: o0.current, proposed: o0.proposed, moneyUp: false, planFit: true, limit: true, options: opts,
      ...(o0.brandId ? { brandId: o0.brandId } : {}),
      title: `하루 한도로 노출이 끊겼을 수 있음: ${x.name}${f?.why === 'plan' ? ' (하루 예산은 월 계획보다 큼)' : ''}`,
      reason: `최근 7일 중 ${L.hit.length}일 하루 예산(${won(B)})의 90% 넘게 썼습니다${L.status.length ? `(네이버 '예산 소진' 기록 ${L.status.length}일)` : ''} — 그날은 저녁 전에 광고가 멈췄을 수 있습니다.`
        + (f?.why === 'plan' && bb?.plan ? ` 그런데 ${bb.name} 켜진 캠페인 하루 예산 합은 월 계획 ${won(bb.plan)}보다 큽니다.` : '') + ' 아래에서 하나를 골라 [적용]하고, 그대로 두려면 [보류]하세요.',
      evidence: [`날별 비용: ${L.hit.map((d) => `${md(d)} ${won(x.daily[d] ?? 0)}`).join(', ')}`, ...(L.note ? [`하루 예산 바꾼 날 ${L.note} — 그 뒤 날만 셈`] : []), `센 날 ${L.days.length}일 중 ${L.hit.length}일`].slice(0, 4),
      expected: '고른 방향에 따라 노출 시간(올림) 또는 비용(내림)이 바뀜 — 2주 뒤 결과를 붙임', confidence: L.status.length ? 'high' : 'mid' });
  }
  return out;
}

/** AI 제안 → 서버 확인(없는 캠페인·그룹·키워드·읽지 못한 값·범위 밖은 버림) */
function checkAi(M: Mat, list: any[]): { ok: Sug[]; dropped: number } {
  const ok: Sug[] = []; let dropped = 0;
  for (const a of Array.isArray(list) ? list.slice(0, 10) : []) {
    const target = TARGETS.includes(a?.target) ? a.target as Target : null;
    const x = M.camps.find((y) => y.campaignId === String(a?.campaignId ?? '')) ?? null;
    const conf: Conf = ['high', 'mid', 'low'].includes(a?.confidence) ? a.confidence : 'mid';
    const ev = (Array.isArray(a?.evidence) ? a.evidence : []).map((e: unknown) => String(e).slice(0, 200)).slice(0, 4);
    const common = { source: 'ai' as const, title: String(a?.title ?? '').slice(0, 140), reason: String(a?.reason ?? '').slice(0, 400), evidence: ev, expected: String(a?.expected ?? '').slice(0, 200), confidence: conf, needCheck: false, moneyUp: false };
    const pv = a?.proposedValue == null || a.proposedValue === '' ? null : Number(a.proposedValue);
    if (!target || !common.title) { dropped++; continue; }
    const camp = (c: Camp) => ({ brandId: c.brandId, brandName: c.brandName, accountId: c.accountId, campaignId: c.campaignId, campaignName: c.name, planId: c.planId });
    // #242 (나) 꺼진 그룹·캠페인을 짚은 제안은 버림(켜기 제외) — 그룹 id 를 적었거나 이름이 꺼진 그룹만 가리키면
    const offG = (x ? [x] : M.camps).flatMap((c) => c.groups.filter((g) => g.on === false));
    const ids: string[] = Array.isArray(a?.adgroupIds) ? a.adgroupIds.map(String) : [];
    const text = `${common.title} ${common.reason}`;
    if (target !== 'enable' && ((ids.length && ids.every((id) => offG.some((g) => g.id === id))) || (target === 'hold' && !ids.length && offG.some((g) => g.name && text.includes(g.name)) && !(x ? x.groups : M.camps.flatMap((c) => c.groups)).some((g) => g.on !== false && g.name && text.includes(g.name))))) { dropped++; continue; }
    if (target !== 'enable' && target !== 'tracking' && x && x.on === false && target !== 'hold') { dropped++; continue; }
    const none = !x ? M.check.brands.find((b) => b.brandId && !M.camps.some((y) => y.brandId === b.brandId) && (a?.brandId === b.brandId || (b.name && text.includes(b.name)))) : null;
    if (none && (target === 'tracking' || target === 'hold' || target === 'enable')) { // (나) 캠페인 0개 사업 — '켜져 있는지 확인' 대신 '캠페인 없음(홍보 대기)'
      ok.push({ ...common, brandId: none.brandId, brandName: none.name, accountId: null, campaignId: '', campaignName: '', planId: null, target: 'hold', targetIds: [], current: null, proposed: null,
        title: `캠페인 없음(홍보 대기): ${none.name}`, reason: `${none.name}은(는) 광고 캠페인이 0개입니다 — 홍보를 시작해 캠페인을 만들면 다음 검수부터 봅니다.`, expected: '' }); continue;
    }
    if (target === 'tracking' || target === 'hold') { ok.push({ ...common, ...(x ? camp(x) : { brandId: null, brandName: '', accountId: null, campaignId: '', campaignName: '', planId: null }), planId: null, target, targetIds: [], current: null, proposed: null }); continue; }
    if (target === 'brand_plan') {
      const b = M.check.brands.find((y) => y.brandId === a?.brandId || y.name === String(a?.brandName ?? ''));
      if (!b || pv == null || !Number.isFinite(pv) || pv < 0) { dropped++; continue; }
      const p = Math.round(pv / 10000) * 10000; const cur = b.plan ?? 0; if (p === cur) { dropped++; continue; }
      ok.push({ ...common, brandId: b.brandId, brandName: b.name, accountId: null, campaignId: '', campaignName: '', planId: null, target, targetIds: [], current: cur, proposed: p, moneyUp: p > cur }); continue;
    }
    if (!x || x.provider !== 'naver') { dropped++; continue; }
    if (target === 'pause' || target === 'enable') {
      if (x.on == null || (target === 'pause') !== x.on) { dropped++; continue; } // 이미 그 상태거나 읽지 못함
      ok.push({ ...common, ...camp(x), target, targetIds: [], current: null, proposed: null, moneyUp: target === 'enable' }); continue;
    }
    if (target === 'budget') {
      if (x.dailyBudget == null || pv == null || !Number.isFinite(pv)) { dropped++; continue; }
      const cur = x.dailyBudget; let p = Math.max(50, r10(pv));
      if (cur) p = Math.min(Math.max(p, r10(cur * 0.5)), r10(cur * 1.5)); // 한 번에 ±50%
      if (p === cur) { dropped++; continue; }
      ok.push({ ...common, ...camp(x), target, targetIds: [], current: cur, proposed: p, moneyUp: cur > 0 && p > cur }); continue;
    }
    if (target === 'group_bid') {
      const want = (Array.isArray(a?.adgroupIds) ? a.adgroupIds.map(String) : []).filter((id: string) => x.groups.some((g) => g.id === id && g.bidAmt && g.on !== false));
      const gs = (want.length ? x.groups.filter((g) => want.includes(g.id)) : x.groups.filter((g) => g.bidAmt && g.on !== false)).slice(0, 3);
      if (!gs.length || pv == null || !Number.isFinite(pv) || pv <= 0) { dropped++; continue; }
      // 그룹마다 입찰가가 다르면 같은 비율로 그룹마다 한 제안(한 값으로 모두 바꾸지 않음)
      const avg = gs.reduce((s, g) => s + g.bidAmt!, 0) / gs.length; const ratio = gs.length === 1 ? pv / gs[0].bidAmt! : pv / avg;
      let any = false;
      for (const g of gs) {
        const cur = g.bidAmt!; const p = Math.min(100000, Math.max(70, Math.min(Math.max(r10(cur * ratio), r10(cur * 0.5)), r10(cur * 1.5))));
        if (p === cur) continue; any = true;
        ok.push({ ...common, ...camp(x), title: gs.length > 1 ? `${common.title} — ${g.name}` : common.title, target, targetIds: [g.id], current: cur, proposed: p, moneyUp: p > cur });
      }
      if (!any) dropped++; continue;
    }
    if (target === 'kw_pause') {
      const ids = (Array.isArray(a?.keywordIds) ? a.keywordIds.map(String) : []).filter((id: string) => M.kwRows.some((r) => r.key === id && r.campaign_id === x.campaignId));
      if (!ids.length) { dropped++; continue; }
      ok.push({ ...common, ...camp(x), target, targetIds: ids, current: null, proposed: null }); continue;
    }
    dropped++;
  }
  return { ok, dropped };
}

// 구조화 출력 규칙(#242, 운영 400 원인): 모든 object 에 additionalProperties: false · 칸은 모두 required(해당 없으면 ''·[]·null)
const AI_SCHEMA = { type: 'object', additionalProperties: false, properties: {
  summary: { type: 'string' }, good: { type: 'array', items: { type: 'string' } }, bad: { type: 'array', items: { type: 'string' } },
  suggestions: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
    target: { type: 'string', enum: TARGETS }, campaignId: { type: 'string' }, brandName: { type: 'string' }, adgroupIds: { type: 'array', items: { type: 'string' } }, keywordIds: { type: 'array', items: { type: 'string' } },
    proposedValue: { type: ['number', 'null'] }, title: { type: 'string' }, reason: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } }, expected: { type: 'string' }, confidence: { type: 'string', enum: ['high', 'mid', 'low'] } },
    required: ['target', 'campaignId', 'brandName', 'adgroupIds', 'keywordIds', 'proposedValue', 'title', 'reason', 'evidence', 'expected', 'confidence'] } } },
  required: ['summary', 'good', 'bad', 'suggestions'] };
const AI_SYSTEM = `당신은 경력 30년의 검색광고 운영자입니다. 한 회사의 네이버 검색광고(사업별 캠페인)를 ${'주간·월간'}으로 검수하고 고칠 것을 JSON 으로 제안합니다.
규칙:
- 숫자·이름·id 는 [재료]에 있는 것만 씁니다. 재료에 '읽지 못함'인 값은 추측하지 말고 그 제안을 하지 않습니다.
- suggestions 는 많아야 6개, 가장 중요한 것부터. 하나는 하나의 바꿈: target 은 group_bid(광고 그룹 입찰가) · budget(캠페인 하루 예산) · brand_plan(사업 월 계획) · pause · enable · kw_pause(키워드 끄기) · tracking(추적 켜기 확인) · hold(사람이 네이버 화면에서 볼 것) 중 하나.
- campaignId 는 [캠페인 cmp-…] 의 id 를 그대로(사업·회사 전체 제안이면 ''), group_bid 는 adgroupIds 를 재료의 그룹 id 로, kw_pause 는 keywordIds 를 재료의 키워드 id 로(해당 없으면 []), proposedValue 는 원 단위 숫자(입찰가·하루 예산·월 계획, 해당 없으면 null). 한 번에 ±50% 넘게 바꾸지 않습니다.
- '워크인 연결 안 됨' 캠페인은 [적용]이 안 되므로 target 을 hold 로 하고 '먼저 가져오기'를 적습니다.
- 문의 추적이 50% 이하이면 '문의 0'을 근거로 끄기·내림을 단정하지 말고 tracking 을 먼저, 나머지는 confidence low.
- 자동 추적이 꺼졌거나(TRACKING_DISABLED) 플레이스(PLACE) 캠페인은 광고 키워드를 아는 문의가 생기지 않습니다 — '문의 0'이라고 단정하지 말고 내림·끄기는 confidence low.
- '하루 예산 90% 넘게 쓴 날'이 있는 캠페인은 하루 한도로 노출이 끊겼을 수 있습니다 — 하루 예산 내림만 따로 제안하지 말고, 입찰가·예산·월 계획 중 무엇을 바꿀지 근거와 함께 적습니다(서버가 한 카드로 모아 사람이 고릅니다).
- 꺼진 캠페인·광고 그룹(재료에 '꺼짐')은 입찰가·예산·확인(hold) 제안을 하지 않습니다 — 다시 켜자는 제안만 할 수 있습니다.
- [최근 설정 변경]에서 사람이 최근에 바꾼 값을 반대 방향으로 되돌리는 제안은 피하고, 꼭 필요하면 그 변경을 근거에 적고 confidence low.
- 문의 추적 확인은 서버가 '문의 추적 먼저 확인' 하나로 냅니다 — tracking 은 특정 캠페인의 추적이 꺼진 경우에만, 그 campaignId 로 적습니다.
- [키워드 비용 상위]는 비용 쏠림·평균보다 비싼 클릭을 보는 재료입니다. 키워드 자체 입찰가는 워크인에서 바꾸지 않으므로 hold 로 적습니다.
- 돈이 늘어나는 제안(입찰가·예산 올림, 켜기)은 대표 승인 뒤 적용된다는 전제. 회사 월 상한을 올리는 제안은 하지 않습니다.
- reason 은 한 문장, evidence 는 재료의 숫자로 된 짧은 근거 2~4개, expected 는 기대 효과 한 줄. summary 는 2문장, good·bad 는 각각 3개 이내 한 문장.
- 한국어 존댓말, 쉬운 말, 과장·최상급 금지.`;

async function aiSuggest(t: string, actorId: string | null, M: Mat) {
  const { aiJson } = await import('./mktOps');
  const out: any = await aiJson(t, actorId, AI_SYSTEM, `[재료]\n${materialText(M)}`, AI_SCHEMA, 'mkt_ads_review');
  if (!out) return null;
  return { summary: String(out.summary ?? '').slice(0, 400), good: (Array.isArray(out.good) ? out.good : []).map((x: unknown) => String(x).slice(0, 200)).slice(0, 3),
    bad: (Array.isArray(out.bad) ? out.bad : []).map((x: unknown) => String(x).slice(0, 200)).slice(0, 3), ...checkAi(M, out.suggestions) };
}

const sugKey = (s: Sug) => s.limit ? `limit:${s.campaignId}` : `${s.target}:${s.campaignId}:${s.brandId ?? ''}:${[...s.targetIds].sort().join(',')}`;
function rankOf(s: Sug) { return (s.target === 'tracking' ? 0 : 10) + ({ high: 0, mid: 1, low: 2 } as const)[s.confidence] + (s.needCheck ? 3 : 0); }

/** 검수 1번: 규칙 + (켜져 있으면) AI → 서버 확인 → 같은 종류(주간/월간)의 이전 열린 제안은 '지난 제안'(stale)으로 → 새 제안 저장. 광고는 바꾸지 않음 */
export async function runReview(t: string, period: Period, o: { now?: Date; actorId?: string | null } = {}) {
  const now = o.now ?? new Date(); const sql = db();
  const [acc] = await sql<{ n: number }[]>`select count(*)::int n from mkt_ad_accounts where tenant = ${t} and status <> 'disconnected'`;
  if (!acc.n) return { tenant: t, period, skipped: 'no_accounts' };
  const st = await watchSettings(t);
  const M = await material(t, st, period, now);
  const rules = ruleSuggestions(M);
  let ai: Awaited<ReturnType<typeof aiSuggest>> = null; let aiError: string | null = null; let costUsd = 0;
  const P = await import('./ai/provider');
  if (!st.aiReview) aiError = 'AI 검수 꺼짐(광고 점검 설정)';
  else if (!P.aiEnabled()) aiError = 'AI 를 쓸 수 없는 서버';
  else {
    const before = new Date();
    try { ai = await aiSuggest(t, o.actorId ?? null, M); if (!ai) aiError = 'AI 답 없음'; } catch (e: any) { aiError = String(e?.message ?? e).slice(0, 200); ai = null; }
    const [c] = await sql<{ usd: number }[]>`select coalesce(sum(cost_usd), 0)::float8 usd from ai_usage where tenant = ${t} and purpose = 'mkt_ads_review' and created_at >= ${before.toISOString()}::timestamptz`;
    costUsd = Number(c?.usd ?? 0);
  }
  // 합치기: AI 먼저(확인 통과한 것), 같은 바꿈의 규칙 제안은 빼고 나머지 규칙 제안을 붙임 · 추적이 약하면 내림·끄기는 '확인 필요'
  const seen = new Set<string>(); const all: Sug[] = [];
  // #242 (다) 추적 확인은 하나로: 규칙의 '문의 추적 먼저 확인'(없으면 첫 AI 것)에 AI 가 짚은 캠페인을 붙이고 나머지는 뺌
  const trk = [...(ai?.ok ?? []), ...rules].filter((s) => s.target === 'tracking');
  const trkKeep = trk.find((s) => s.source === 'rule') ?? trk[0];
  if (trkKeep) {
    const more = trk.filter((s) => s !== trkKeep && s.campaignId && !trkKeep.targetIds.includes(s.campaignId));
    if (more.length) { trkKeep.targetIds = [...trkKeep.targetIds, ...more.map((s) => s.campaignId)]; trkKeep.evidence = [...trkKeep.evidence.slice(0, 3), `추적 확인할 캠페인: ${more.map((s) => s.campaignName || s.campaignId).join(', ')}`]; }
  }
  for (const s of [...(ai?.ok ?? []), ...rules]) { if (s.target === 'tracking' && s !== trkKeep) continue; const k = sugKey(s); if (seen.has(k)) continue; seen.add(k); all.push(s); }
  // #242 ③ 하루 한도 소진 카드가 있는 캠페인: 같은 캠페인의 하루 예산·그룹 입찰가 제안(AI·규칙)은 따로 두지 않고 카드의 고르기로 — 예산 내림 카드가 따로 생기지 않게
  const cards = new Map(all.filter((s) => s.limit).map((s) => [s.campaignId, s]));
  const kept = all.filter((s) => {
    const card = !s.limit && (s.target === 'budget' || s.target === 'group_bid') ? cards.get(s.campaignId) : undefined; if (!card) return true;
    const opts = card.options!; const by = s.source === 'ai' ? 'AI 제안' : '규칙 제안';
    const down = s.proposed != null && s.current != null && s.proposed < s.current;
    if (down && s.target === 'budget' && !opts.some((o) => o.key === 'budget_down')) opts.push({ key: 'budget_down', label: `하루 예산 내림(${by})`, target: 'budget', targetIds: [], current: s.current, proposed: s.proposed, moneyUp: false,
      detail: `${won(s.current!)} → ${won(s.proposed!)}`, note: s.reason.slice(0, 160) });
    if (down && s.target === 'group_bid' && !opts.some((o) => o.key === 'bid_down')) opts.push({ key: 'bid_down', label: `입찰가 내림(${by})`, target: 'group_bid', targetIds: s.targetIds, current: s.current, proposed: s.proposed, moneyUp: false,
      detail: s.title.replace(/^[^:]+:\s*/, ''), note: s.reason.slice(0, 160) });
    return false;
  });
  // 추적이 약하거나(50% 이하) 자동 추적 꺼짐·플레이스 캠페인이면 문의 성과로 낸 내림·끄기는 '확인 필요'(#242 ②)
  const weak = trackingWeak(M);
  for (const s of kept) if ((weak || untrackedCamp(M.camps.find((x) => x.campaignId === s.campaignId))) && isDown(s) && !s.planFit) { s.needCheck = true; s.confidence = 'low'; }
  if (weak && !kept.some((s) => s.target === 'tracking')) kept.unshift(rules.find((s) => s.target === 'tracking')!);
  const drop = await againstHuman(t, M, kept.filter(Boolean)).catch(() => new Set<Sug>()); // 데스크톱 12/08 07:30 (가) 사람이 정한 값과 반대인 규칙 제안은 내지 않음
  const list = kept.filter(Boolean).filter((s) => !drop.has(s)).sort((a, b) => rankOf(a) - rankOf(b)).slice(0, 8);
  const W = M.wins[0]; const key = W.key; const runId = randomUUID();
  await sql.begin(async (tx) => {
    await tx`update mkt_ad_suggestions set status = 'stale' where tenant = ${t} and period = ${period} and status = 'open'`;
    for (const [i, s] of list.entries()) await tx`insert into mkt_ad_suggestions (tenant, period, period_key, run_id, source, rank, brand_id, brand_name, account_id, campaign_id, campaign_name, plan_id, target, target_ids, current_value, proposed_value,
        title, reason, evidence, expected, confidence, need_check, money_up, options)
      values (${t}, ${period}, ${key}, ${runId}, ${s.source}, ${i}, ${s.brandId}, ${s.brandName}, ${s.accountId}, ${s.campaignId}, ${s.campaignName}, ${s.planId}, ${s.target}, ${tx.json(s.targetIds as never)}, ${s.current}, ${s.proposed},
        ${s.title}, ${s.reason}, ${tx.json(s.evidence as never)}, ${s.expected}, ${s.confidence}, ${s.needCheck}, ${s.moneyUp}, ${s.options ? tx.json(s.options as never) : null})`;
  });
  const summary = ai?.summary || templateSummary(M);
  const last = { at: now.toISOString(), period, key, from: W.from, to: W.to, runId, count: list.length, ai: list.filter((s) => s.source === 'ai').length, rule: list.filter((s) => s.source === 'rule').length,
    dropped: ai?.dropped ?? 0, human: drop.size, source: ai ? 'ai' : 'rule', aiError, costUsd: Math.round(costUsd * 10000) / 10000, summary, good: ai?.good ?? [], bad: ai?.bad ?? [], by: o.actorId ?? null };
  await sql`update mkt_ad_watch set last_review = ${sql.json(last as never)} where tenant = ${t}`;
  if (period === 'month') await monthAnalysis(t, W.key, last, list).catch(() => {});
  return { tenant: t, period, key, suggestions: list.length, source: last.source, costUsd: last.costUsd, aiError };
}

/**
 * #242 (가) 사람이 최근 14일 안에 바꾼 값(네이버 화면·워크인에서 사람이 누름·월 계획)을 반대 방향으로 되돌리는 제안은 '확인 필요' —
 * 근거 맨 앞에 그 변경을 적음. 고르기 카드는 그 고르기에 '확인 필요'를 붙임.
 * 데스크톱 12/08 07:30 (가): 숫자로 만든 규칙 제안(고르기 없음)은 사람이 정한 값과 반대면 아예 내지 않음(돌려주는 묶음) ·
 * 사람이 사업 월 계획을 올렸으면 그 사업 캠페인의 하루 예산·입찰가 내림도 반대 방향(더 쓰기로 정함)으로 봄 · 둘 다면 더 최근 것을 앞에.
 */
async function againstHuman(t: string, M: Mat, list: Sug[]): Promise<Set<Sug>> {
  const drop = new Set<Sug>();
  const rows = (await settingsChanges(t, addDays(M.today, -14), M.today, 300))
    .filter((r) => r.changed_by === 'media' || ((r.changed_by === 'workin' || r.changed_by === 'settings') && r.actor_name));
  if (!rows.length) return drop;
  const sign = (a: unknown, b: unknown) => { const x = Number(a), y = Number(b); return a == null || b == null || !Number.isFinite(x) || !Number.isFinite(y) || x === y ? 0 : y > x ? 1 : -1; };
  const last = (level: string, key: string, field: string) => rows.find((r) => r.level === level && r.key === key && sign(r.prev?.[field], r.vals?.[field]) !== 0); // 최근 것부터
  const who = (r: SettingChange) => r.changed_by === 'media' ? '네이버 화면 등' : `${r.actor_name}님(워크인)`;
  const say = (r: SettingChange, field: string) => `${md(r.day)} ${who(r)}이 ${r.level === 'brand_plan' && r.item_name ? `${r.item_name} 월 계획 ` : ''}${won(Number(r.prev![field]))} → ${won(Number(r.vals[field]))}로 ${sign(r.prev![field], r.vals[field]) > 0 ? '올림' : '내림'} — 이 제안은 반대 방향`;
  // 사람이 그 사업 월 계획을 올림(더 쓰기로 정함) → 그 사업 캠페인의 하루 예산·입찰가 내림은 반대 방향
  const planUp = (cid: string, bid: string | null) => { const b = bid ?? M.camps.find((x) => x.campaignId === cid)?.brandId ?? null; if (!b) return null;
    const r = last('brand_plan', b, 'plan'); return r && sign(r.prev!.plan, r.vals.plan) > 0 ? r : null; };
  const pick = (a: { r: SettingChange; text: string } | null, cid: string, bid: string | null, down: boolean) => {
    const p = down ? planUp(cid, bid) : null; const pt = p ? { r: p, text: say(p, 'plan') } : null;
    const w = !a ? pt : !pt ? a : pt.r.day > a.r.day ? pt : a; return w?.text ?? null; };
  const hit = (o: { target: Target; targetIds: string[]; current: number | null; proposed: number | null; bids?: Record<string, number>; base?: Record<string, number>; brandId?: string | null }, cid: string, bid: string | null, keepPlan = false): string | null => {
    const down = !keepPlan && (o.target === 'budget' || o.target === 'group_bid') && (o.bids && o.base ? Object.entries(o.bids).some(([g, v]) => o.base![g] != null && v < o.base![g]) : o.current != null && o.proposed != null && o.proposed < o.current);
    if (o.target === 'budget') { const r = last('campaign', cid, 'dailyBudget'); return pick(r && o.current != null && o.proposed != null && sign(o.current, o.proposed) === -sign(r.prev!.dailyBudget, r.vals.dailyBudget) ? { r, text: say(r, 'dailyBudget') } : null, cid, bid, down); }
    if (o.target === 'group_bid') {
      let a: { r: SettingChange; text: string } | null = null;
      for (const g of o.targetIds) {
        const r = last('adgroup', g, 'bidAmt'); if (!r) continue;
        const cur = o.base?.[g] ?? o.current, to = o.bids?.[g] ?? o.proposed;
        if (cur != null && to != null && sign(cur, to) === -sign(r.prev!.bidAmt, r.vals.bidAmt)) { a = { r, text: `${r.adgroup_name ? `${r.adgroup_name}: ` : ''}${say(r, 'bidAmt')}` }; break; }
      }
      return pick(a, cid, bid, down);
    }
    if (o.target === 'brand_plan' && (o.brandId ?? bid)) { const r = last('brand_plan', String(o.brandId ?? bid), 'plan'); return r && o.current != null && o.proposed != null && sign(o.current, o.proposed) === -sign(r.prev!.plan, r.vals.plan) ? say(r, 'plan') : null; }
    if (o.target === 'pause' || o.target === 'enable') { const r = rows.find((y) => y.level === 'campaign' && y.key === cid && y.prev && (y.prev.on ?? null) !== (y.vals.on ?? null) && y.vals.on != null);
      return r && (r.vals.on === true) === (o.target === 'pause') ? `${md(r.day)} ${who(r)}이 ${r.vals.on ? '켬' : '끔'} — 이 제안은 반대 방향` : null; }
    return null;
  };
  for (const s of list) {
    if (s.options?.length) { for (const o of s.options) { const w = hit(o, s.campaignId, s.brandId); if (w) o.note = `${o.note ? `${o.note} · ` : ''}확인 필요: ${w}`; } continue; }
    const w = hit(s, s.campaignId, s.brandId, !!s.planFit); if (!w) continue; // 계획에 맞춘 제안(②-1)은 이미 지금 계획으로 셈함
    if (s.source === 'rule' && s.target !== 'tracking' && s.target !== 'hold') { drop.add(s); continue; } // 규칙은 사람이 정한 값을 거스르지 않음
    s.needCheck = true; s.confidence = 'low'; s.evidence = [w, ...s.evidence].slice(0, 4);
  }
  return drop;
}

function templateSummary(M: Mat) {
  const b = M.brandWins[0].rows.filter((r) => r.cost || r.leads); const p = M.brandWins[1]?.rows ?? [];
  const cost = b.reduce((a, r) => a + r.cost, 0), leads = b.reduce((a, r) => a + r.leads, 0); const pc = p.reduce((a, r) => a + r.cost, 0), pl = p.reduce((a, r) => a + r.leads, 0);
  return `${M.wins[0].label} 광고비 ${won(cost)} · 문의·신청 ${leads}건(앞 기간 ${won(pc)} · ${pl}건). 숫자로 만든 규칙 제안입니다${M.st.aiReview ? '' : '(AI 검수 꺼짐)'}.`;
}

/** 월간 검수 → 광고 성과 '월간 분석'(mktAdsMonth)에 아직 없으면 같은 자리에 넣음(같은 달 다시 만들지 않게 지문도 같은 방식) */
async function monthAnalysis(t: string, month: string, last: any, list: Sug[]) {
  const sql = db(); const key = `mkt_ads_analysis:${t}:${month}`;
  const [has] = await sql`select 1 from app_settings where key = ${key}`; if (has) return;
  const [tot] = await sql<{ cost: number; clicks: number; conv: number; imp: number; camps: number }[]>`select coalesce(sum(s.cost_krw), 0)::float8 cost, coalesce(sum(s.clicks), 0)::float8 clicks, coalesce(sum(s.conversions), 0)::float8 conv,
      coalesce(sum(s.impressions), 0)::float8 imp, count(distinct (s.account_id, s.campaign_id))::int camps
    from mkt_ad_stats s join mkt_ad_accounts a on a.id = s.account_id where a.tenant = ${t} and s.day between ${`${month}-01`}::date and ${lastDay(month)}::date`;
  const fingerprint = JSON.stringify([Math.round(tot.cost), Math.round(tot.clicks), Math.round(tot.conv), Math.round(tot.imp), Math.min(200, tot.camps)]);
  const proposals = list.filter((s) => s.target !== 'tracking').slice(0, 3).map((s) => ({ title: s.title, detail: s.reason, expected: s.expected }));
  const a = { month, summary: last.summary, good: last.good.length ? last.good : ['숫자로 만든 검수입니다 — 광고 검수 화면에서 제안을 확인하세요'], bad: last.bad.length ? last.bad : list.slice(0, 3).map((s) => s.title),
    proposals: proposals.length ? proposals : [{ title: '이번 달 수정 제안 없음', detail: '광고 검수 화면에서 기간별 숫자를 확인하세요', expected: '' }], source: last.source === 'ai' ? 'ai' : 'template', generatedAt: new Date().toISOString(), fingerprint, cardId: null, fromReview: true };
  await sql`insert into app_settings (key, value) values (${key}, ${sql.json(a as never)}) on conflict (key) do nothing`;
}

/** 주간 보고 메일에 붙일 최근 검수 제안(열린 것) */
export async function topSuggestions(t: string, period: Period, n: number) {
  return db()<{ title: string; reason: string }[]>`select title, reason from mkt_ad_suggestions where tenant = ${t} and period = ${period} and status = 'open'
    and run_id = (select run_id from mkt_ad_suggestions where tenant = ${t} and period = ${period} order by created_at desc limit 1) order by rank limit ${n}`;
}

// ---------------- 적용 14일 뒤 결과 ----------------
export async function reviewResults(t: string, now = new Date()) {
  const sql = db(); const today = todaySeoul(now);
  const due = await sql<{ id: string; target: string; account_id: string | null; campaign_id: string; brand_id: string | null; day: string }[]>`select id, target, account_id, campaign_id, brand_id, to_char((decided_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as day
    from mkt_ad_suggestions where tenant = ${t} and status = 'applied' and result is null and decided_at <= now() - interval '14 days' order by decided_at limit 20`;
  let done = 0;
  for (const s of due) {
    if (s.target === 'tracking' || s.target === 'hold') { await sql`update mkt_ad_suggestions set result = ${sql.json({ skipped: true } as never)}, result_at = now() where id = ${s.id}`; continue; }
    const bf = addDays(s.day, -14), bt = addDays(s.day, -1), af = s.day, at = addDays(s.day, 13);
    if (at >= today) continue;
    const camp = async (f: string, to: string) => { const [r] = await sql<{ cost: number; clicks: number }[]>`select coalesce(sum(s.cost_krw), 0)::float8 cost, coalesce(sum(s.clicks), 0)::float8 clicks from mkt_ad_stats s join mkt_ad_accounts a on a.id = s.account_id
      where a.tenant = ${t} and s.account_id = ${s.account_id} and s.campaign_id = ${s.campaign_id} and s.day between ${f}::date and ${to}::date`; return { cost: Math.round(r.cost), clicks: Math.round(r.clicks) }; };
    const brand = async (f: string, to: string) => { const P = await brandPeriod(t, f, to); const r = P.rows.find((x) => x.brandId === s.brand_id); return { cost: r?.cost ?? 0, clicks: r?.clicks ?? 0, leads: r?.leads ?? 0 }; };
    const [b0, b1] = s.brand_id ? await Promise.all([brand(bf, bt), brand(af, at)]) : [null, null];
    const [c0, c1] = s.campaign_id && s.account_id ? await Promise.all([camp(bf, bt), camp(af, at)]) : [null, null];
    const before = { ...(c0 ?? b0 ?? { cost: 0, clicks: 0 }), leads: b0?.leads ?? null }; const after = { ...(c1 ?? b1 ?? { cost: 0, clicks: 0 }), leads: b1?.leads ?? null };
    const pct = (a: number, b: number) => (b ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%` : a ? '새로' : '0');
    const summary = `적용 전 14일 ${won(before.cost)}·클릭 ${before.clicks}${before.leads != null ? `·문의 ${before.leads}` : ''} → 뒤 14일 ${won(after.cost)}·클릭 ${after.clicks}${after.leads != null ? `·문의 ${after.leads}` : ''} (비용 ${pct(after.cost, before.cost)})`;
    await sql`update mkt_ad_suggestions set result = ${sql.json({ before, after, from: bf, to: at, summary, scope: c0 ? 'campaign' : 'brand' } as never)}, result_at = now() where id = ${s.id}`;
    done++;
  }
  return { tenant: t, results: done };
}

// ---------------- 화면·API ----------------
export const reviewQuery = z.object({ period: z.enum(['week', 'month']).catch('week') });
export const reviewRun = z.object({ period: z.enum(['week', 'month']) });
export const decideInput = z.object({ action: z.enum(['apply', 'hold', 'reject']), reason: z.string().trim().max(300).optional(), value: z.number().int().min(0).max(1_000_000_000).optional(),
  option: z.number().int().min(0).max(5).optional() }); // #242 ③ 한 카드 여러 고르기 중 몇 번째

export async function reviewView(u: SessionUser, q: z.infer<typeof reviewQuery>) {
  await assertSpace(u, 'marketing');
  const t = tenantOf(u); const sql = db(); const now = new Date(); const today = todaySeoul(now);
  const period = q.period; const wins = periodWins(today, period, period === 'week' ? 8 : 6);
  const st = await watchSettings(t);
  const [{ camps }, brandWins, asOf, row, canDecide] = await Promise.all([campaignsFor(t, wins, today), Promise.all(wins.map((w) => brandPeriod(t, w.from, w.to))),
    Promise.all(wins.map((w) => settingsAsOf(t, addDays(w.to, 1)))), reviewRow(t), canAds(u)]); // 그 기간 끝 설정값 = 다음 날 아침 읽은 값(매일 성과 읽기 때 그날 날짜로 기록)
  const changes = await changesWithWorkin(t, wins.at(-1)!.from, today, 300); // #242 ⑤ 설정값 기록 전 워크인 변경도
  const brandList = brandWins[0].brands;
  const brands = [...brandList.map((b) => ({ id: b.id as string | null, name: b.name })), { id: null, name: '(사업 없음)' }].map((b) => ({ brandId: b.id, name: b.name, plan: b.id ? st.brandPlans[b.id] ?? null : null,
    cells: wins.map((w, i) => { const r = brandWins[i].rows.find((x) => x.brandId === b.id)!;
      const planLog = b.id ? asOf[i].find((x) => x.level === 'brand_plan' && x.key === b.id) : null;
      const plan = period === 'month' && b.id ? (planLog ? Number(planLog.vals.plan) || null : i === 0 ? st.brandPlans[b.id] ?? null : null) : null;
      return { cost: r.cost, clicks: r.clicks, leads: r.leads, calls: r.calls, inquiries: r.inquiries, signups: r.signups, cpa: r.cpa, plan, planPct: plan ? Math.round((r.cost / plan) * 100) : null }; }) }))
    .filter((b) => b.plan || b.cells.some((c) => c.cost || c.leads));
  const campaigns = camps.map((c) => ({ accountId: c.accountId, provider: c.provider, campaignId: c.campaignId, name: c.name, brandId: c.brandId, brandName: c.brandName, type: c.type, read: c.read,
    linked: c.planId ? { planId: c.planId, kind: c.planKind } : null, trackingMode: c.trackingMode, status: c.status, statusReason: c.statusReason,
    cells: wins.map((w, i) => {
      const s = asOf[i].find((x) => x.level === 'campaign' && x.account_id === c.accountId && x.key === c.campaignId);
      const g = asOf[i].filter((x) => x.level === 'adgroup' && x.account_id === c.accountId && x.campaign_id === c.campaignId && x.vals.bidAmt != null).map((x) => Number(x.vals.bidAmt));
      const ch = changes.filter((x) => x.account_id === c.accountId && x.campaign_id === c.campaignId && x.day > w.from && x.day <= addDays(w.to, 1) && (x.level === 'campaign' || x.level === 'adgroup' || x.level === 'keyword'));
      return { ...c.stats[i], dailyBudget: s ? (s.vals.dailyBudget == null ? null : Number(s.vals.dailyBudget)) : null, on: s ? (s.vals.on as boolean | null) ?? null : null, read: !!s,
        bidMin: g.length ? Math.min(...g) : null, bidMax: g.length ? Math.max(...g) : null, groups: g.length, changes: ch.length, byWorkin: ch.filter((x) => x.changed_by === 'workin').length };
    }) })).sort((a, b) => (a.brandName || '힣').localeCompare(b.brandName || '힣', 'ko') || b.cells[0].cost - a.cells[0].cost);
  const sugs = await sql<any[]>`select g.id, g.period, g.period_key, g.source, g.rank, g.brand_id, g.brand_name, g.account_id, g.campaign_id, g.campaign_name, g.plan_id, p.kind as plan_kind, g.target, g.target_ids, g.current_value::float8 as current_value, g.proposed_value::float8 as proposed_value,
      g.title, g.reason, g.evidence, g.expected, g.confidence, g.need_check, g.money_up, g.options, g.status, g.decided_at, g.reject_reason, g.change_id, g.result, g.created_at, u.name as decided_by_name
    from mkt_ad_suggestions g left join mkt_ad_plans p on p.id = g.plan_id left join users u on u.id = g.decided_by
    where g.tenant = ${t} and (g.status in ('open', 'held') or (g.status in ('applied', 'rejected') and g.decided_at > now() - interval '60 days')) order by (g.status in ('open', 'held')) desc, g.created_at desc, g.rank limit 80`;
  const suggestions = sugs.map((s) => {
    const recalc = ['open', 'held'].includes(s.status) && !!s.result?.recalc; // 데스크톱 12/08 07:10 (B) 계획 바뀜 — 적용 막음
    const options = Array.isArray(s.options) ? (s.options as Opt[]).map((o) => ({ ...o, applyable: !recalc && applyable({ target: o.target, plan_id: s.plan_id, plan_kind: s.plan_kind, status: s.status }) })) : null;
    return { ...s, recalc, options, applyable: !recalc && (options ? options.some((o) => o.applyable) : applyable(s)), manual: s.target === 'tracking' || s.target === 'hold' };
  });
  const check = await watchCheck(t, now, st);
  const unlinked = unlinkedOf(camps).map((c) => ({ accountId: c.accountId, campaignId: c.campaignId, name: c.name, on: c.on, cost7: c.cost7, brandName: c.brandName }));
  const naver = camps.filter((c) => c.provider === 'naver');
  const [settingsOn] = await sql<{ d: string | null; n: number }[]>`select max(settings_on)::text as d, count(*)::int n from mkt_ad_accounts where tenant = ${t} and provider = 'naver' and status <> 'disconnected'`;
  const [usage] = await sql<{ usd: number; n: number }[]>`select coalesce(sum(cost_usd), 0)::float8 usd, count(*)::int n from ai_usage where tenant = ${t} and purpose = 'mkt_ads_review' and created_at >= date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'`;
  // 설정값 기록을 처음 쌓은 날(캠페인·그룹) — 그 전 기간 칸은 화면에서 비우고 '○/○부터 기록' 한 줄만(데스크톱 12/08 다)
  const [first] = await sql<{ d: string | null }[]>`select min(day)::text as d from mkt_ad_setting_log where tenant = ${t} and level in ('campaign', 'adgroup')`;
  const { usdKrwRate } = await import('./aiLimits'); const rate = usdKrwRate();
  return { period, periods: wins, canDecide, canEdit: isAdmin(u), brands, tiers: check.tiers, campaigns, changes: changes.slice(0, 40), suggestions, unlinked,
    tracking: { coverage: check.tracking.coverage, beacon: check.tracking.beacon, naverIds: check.tracking.naverIds, calls: check.tracking.calls, window: check.tracking.window,
      campaigns: naver.map((c) => ({ campaignId: c.campaignId, name: c.name, mode: c.trackingMode, on: c.on })) },
    settingsOn: settingsOn?.d ?? null, settingsFrom: first?.d ?? null, naverAccounts: settingsOn?.n ?? 0, lastReview: row?.last_review ?? null, usdKrw: rate, reviewWeek: row?.review_week ?? null, reviewMonth: row?.review_month ?? null,
    review: { aiReview: st.aiReview, underElapsed: st.underElapsed, underRatio: st.underRatio, campCost: st.campCost }, aiMonth: { usd: Math.round(Number(usage?.usd ?? 0) * 10000) / 10000, krw: Math.round(Number(usage?.usd ?? 0) * rate), runs: usage?.n ?? 0 },
    schedule: '주간 = 월요일 아침 첫 정기 실행(지난 7일, 주간 보고 메일에 상위 3개) · 월간 = 매달 1일(지난달) · 적용 14일 뒤 결과는 매일 점검 때' };
}

function applyable(s: { target: Target; plan_id: string | null; plan_kind: string | null; status: string }) {
  if (!['open', 'held'].includes(s.status)) return false;
  if (s.target === 'brand_plan') return true;
  if (s.target === 'tracking' || s.target === 'hold') return true; // [확인함]
  if (!s.plan_id) return false;
  return (APPLY[s.plan_kind === 'imported' ? 'imported' : 'other'] ?? []).includes(s.target);
}

export async function runReviewNow(u: SessionUser, i: z.infer<typeof reviewRun>) {
  await assertSpace(u, 'marketing'); if (!isAdmin(u)) throw forbidden('지금 검수는 관리자가 합니다');
  return runReview(tenantOf(u), i.period, { actorId: u.id });
}

const liveUnread = () => new HttpError(503, 'live_unavailable', '네이버에서 지금 값을 읽지 못해 적용하지 않았습니다 — 잠시 뒤 다시 [적용]을 눌러 주세요');
/** 네이버 지금 입찰가(그룹 전부, 10개씩 나눠 읽음) — 네이버 캠페인이 아니면 null, 읽기 실패·값 없음은 503 */
async function liveGroupBids(t: string, planId: string, gids: string[]) {
  const { liveNaverValues } = await import('./adOps');
  const now = new Map<string, number>();
  for (let k = 0; k < gids.length; k += 10) {
    const r = await liveNaverValues(t, planId, gids.slice(k, k + 10)).catch(() => { throw liveUnread(); });
    if (!r) return null;
    for (const [g, v] of Object.entries(r.bids)) now.set(g, Number(v));
  }
  if (gids.some((g) => !Number.isFinite(now.get(g)))) throw liveUnread();
  return now;
}
/** 12/14 소급 검수: 그룹 입찰가 적용이 어느 한 그룹이라도 올리는지 — 평균(cur)이 아니라 그룹마다 비교.
 *  live = 네이버에서 지금 값을 읽어 비교(관리자가 아닐 때 — 사람이 네이버에서 내린 값보다 올리지 못하게), 아니면 가져온 그룹의 저장 값(광고 집행 actGroups 와 같은 기준). 값을 모르는 그룹은 오르는 것으로 봄 */
async function groupBidUp(t: string, planId: string, bids: Record<string, number> | null, ids: string[], value: number | null, cur: number | null, live: boolean) {
  const clamp = (v: number) => Math.min(100000, Math.max(70, r10(v)));
  const plan: [string, number][] = bids ? Object.entries(bids).map(([g, v]) => [g, clamp(Number(v))])
    : ids.map((g) => [g, clamp(value ?? (cur == null ? NaN : Math.max(70, r10(cur * 0.8))))]);
  let now = live ? await liveGroupBids(t, planId, plan.map(([g]) => g)) : null;
  if (!now) {
    now = new Map<string, number>();
    const [p] = await db()<{ groups: { id: string; bidAmt?: number }[] | null }[]>`select external->'adgroups' as groups from mkt_ad_plans where id = ${planId} and tenant = ${t}`;
    for (const g of Array.isArray(p?.groups) ? p.groups : []) now.set(String(g.id), Number(g.bidAmt));
  }
  return plan.some(([g, v]) => { const n = now.get(g); return n == null || !Number.isFinite(n) || !Number.isFinite(v) || v > n; });
}

/** #242 (가) 제안의 '지금 값'과 실제 지금 값이 다르면 그 설명(같으면 null). 네이버는 읽기만 · 12/14: 읽지 못하면 503 으로 멈춤(건너뛰지 않음) */
async function valueChanged(t: string, s: any, target: Target, cur: number | null, groupIds: string[], base: Record<string, number> | null) {
  if (target === 'brand_plan') {
    if (cur == null || !s.brand_id) return null;
    const [w] = await db()<{ brand_plans: Record<string, number> | null }[]>`select brand_plans from mkt_ad_watch where tenant = ${t}`;
    const now = Math.round(Number(w?.brand_plans?.[s.brand_id] ?? 0) || 0);
    return now !== Math.round(cur) ? `월 계획 ${won(cur)} → 지금 ${won(now)}` : null;
  }
  if (!s.plan_id || (target !== 'budget' && target !== 'group_bid')) return null;
  const want = target === 'group_bid' ? (base ?? (groupIds.length === 1 && cur != null ? { [groupIds[0]]: cur } : {})) : {};
  if (target === 'budget' && cur == null) return null;
  if (target === 'group_bid' && !Object.keys(want).length) return null;
  // 12/14 소급 검수: 읽지 못하면 확인을 건너뛰지 않고 멈춤 — 사람이 그사이 값을 바꿨으면 줄이는 제안이 올리는 변경이 될 수 있음
  if (target === 'budget') {
    const live = await (await import('./adOps')).liveNaverValues(t, s.plan_id, []).catch(() => { throw liveUnread(); });
    if (!live) return null; // 네이버 캠페인이 아님(확인할 값 없음)
    return live.dailyBudget !== cur ? `하루 예산 ${won(cur!)} → 지금 ${won(live.dailyBudget)}` : null;
  }
  const live = await liveGroupBids(t, s.plan_id, Object.keys(want));
  if (!live) return null;
  const diff = Object.entries(want).filter(([g, v]) => live.get(g) !== v).map(([g, v]) => `입찰가 ${won(v)} → 지금 ${won(live.get(g)!)}`);
  return diff.length ? diff.join(', ') : null;
}

/** [적용]·[보류]·[거절(사유)] — 적용은 광고 집행 길(actPlan) 또는 사업 월 계획(setWatch)으로만.
 *  12/14 소급 검수: 같은 제안을 두 번 눌러도(두 창·두 사람) 한 번만 처리 — 제안마다 잠그고 잠근 뒤 상태를 다시 읽음 */
export async function decideSuggestion(u: SessionUser, id: string, i: z.infer<typeof decideInput>) {
  await assertSpace(u, 'marketing'); await adsOnly(u);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw notFound();
  id = id.toLowerCase(); // 대·소문자가 다른 같은 id 로 다른 잠금을 잡지 않게
  const L = await import('./later');
  const r = await L.withLock(`adSuggestion:${id}`, () => decideLocked(u, id, i));
  if (L.isBusy(r)) throw new HttpError(409, 'busy', '이 제안을 지금 처리하는 중입니다 — 잠시 뒤 새로 고쳐 확인해 주세요');
  return r;
}
async function decideLocked(u: SessionUser, id: string, i: z.infer<typeof decideInput>) {
  const t = tenantOf(u); const sql = db();
  const [s] = await sql<any[]>`select g.*, g.current_value::float8 as cur, g.proposed_value::float8 as prop, p.kind as plan_kind, p.status as plan_status from mkt_ad_suggestions g left join mkt_ad_plans p on p.id = g.plan_id where g.id = ${id} and g.tenant = ${t}`;
  if (!s) throw notFound('제안을 찾을 수 없습니다');
  if (!['open', 'held'].includes(s.status)) throw new HttpError(409, 'decided', '이미 처리한 제안입니다');
  if (i.action === 'hold' || i.action === 'reject') {
    if (i.action === 'reject' && (!i.reason || i.reason.length < 2)) throw badRequest('거절 사유를 적어 주세요(다음 검수에 참고합니다)');
    await sql`update mkt_ad_suggestions set status = ${i.action === 'hold' ? 'held' : 'rejected'}, decided_by = ${u.id}, decided_at = now(), reject_reason = ${i.reason ?? null} where id = ${id}`;
    await audit(sql, u.id, `mkt_ads.review_${i.action}`, 'mkt_ad_suggestion', id, { title: s.title, reason: i.reason ?? null }).catch(() => {});
    return { ok: true, status: i.action === 'hold' ? 'held' : 'rejected' };
  }
  if (s.result?.recalc) throw new HttpError(409, 'plan_changed', '제안을 만든 뒤 월 계획이 바뀌어 다시 계산해야 합니다 — [지금 검수]로 새 계획 기준 제안을 만드세요');
  // 적용 — #242 ③ 여러 고르기 카드면 고른 것(기본 첫 번째)의 바꿈으로
  const opts: Opt[] | null = Array.isArray(s.options) && s.options.length ? s.options : null;
  const pick = opts ? opts[i.option ?? 0] : null;
  if (opts && !pick) throw badRequest('고를 수 있는 항목이 아닙니다');
  if (pick) { s.target = pick.target; s.target_ids = pick.targetIds; s.cur = pick.current; s.prop = pick.proposed; if (pick.brandId !== undefined) s.brand_id = pick.brandId; }
  const target = s.target as Target;
  const bids = pick?.bids && target === 'group_bid' && Object.keys(pick.bids).length && (Object.keys(pick.bids).length > 1 || pick.proposed == null) && i.value == null ? pick.bids : null; // 그룹마다 다른 값
  let value: number | null = s.prop == null ? null : Number(s.prop);
  if (i.value != null && ['budget', 'group_bid', 'brand_plan'].includes(target)) value = i.value; // 화면에서 값을 고쳐 적용(같은 범위 검사)
  const cur = s.cur == null ? null : Number(s.cur);
  // 12/14 소급 검수: 그룹 입찰가는 평균(cur)이 아니라 그룹마다 지금 값과 비교 — 한 값으로 여러 그룹을 바꾸면 낮던 그룹은 오를 수 있음
  const groupUp = target === 'group_bid' && s.plan_id ? await groupBidUp(t, s.plan_id, bids, Array.isArray(s.target_ids) ? s.target_ids : [], value, cur, !isAdmin(u)) : false;
  const moneyUp = target === 'enable' || groupUp || (value != null && cur != null && value > cur && !(target === 'budget' && cur === 0)) || (!!pick?.moneyUp && i.value == null);
  if (moneyUp && !isAdmin(u)) throw forbidden('돈이 늘어나는 제안은 대표·관리자가 적용합니다');
  // #242 (가) [적용] 직전 지금 값 확인 — 제안을 만든 뒤 사람이 바꿨으면(값이 다름) 바꾸지 않고 멈춤 · 이 제안은 '지난 제안'으로
  const changed = await valueChanged(t, s, target, cur, bids ? Object.keys(bids) : Array.isArray(s.target_ids) ? s.target_ids : [], pick?.base ?? null);
  if (changed) {
    await sql`update mkt_ad_suggestions set status = 'stale' where id = ${id} and status in ('open', 'held')`;
    throw new HttpError(409, 'value_changed', `제안을 만든 뒤 값이 바뀌어 적용하지 않았습니다(${changed}) — [지금 검수]로 지금 값 기준 제안을 다시 만드세요`);
  }
  let changeId: string | null = null;
  const since = new Date(Date.now() - 1000).toISOString();
  if (target === 'tracking' || target === 'hold') { /* 사람이 네이버 화면에서 — [확인함] 기록만 */ }
  else if (target === 'brand_plan') {
    if (!isAdmin(u)) throw forbidden('사업 월 계획은 관리자가 정합니다');
    if (!s.brand_id || value == null) throw badRequest('사업·금액이 없습니다');
    await (await import('./adWatch')).setWatch(u, { brandPlans: { [s.brand_id]: value } }, { skipSuggestion: id });
  } else {
    if (!s.plan_id) throw new HttpError(409, 'not_linked', '워크인에 연결되지 않은 캠페인입니다 — 광고 집행 › 네이버 캠페인 가져오기로 먼저 가져오세요');
    if (!applyable({ target, plan_id: s.plan_id, plan_kind: s.plan_kind, status: s.status })) throw new HttpError(409, 'not_applyable', '이 캠페인에서는 워크인으로 바꿀 수 없는 제안입니다 — 네이버 광고 화면에서 바꿔 주세요');
    const { actPlan } = await import('./adOps');
    const ids: string[] = Array.isArray(s.target_ids) ? s.target_ids : [];
    if (target === 'budget') { if (value == null || value < 50) throw badRequest('하루 예산은 50원 이상'); if (cur) value = Math.min(Math.max(value, r10(cur * 0.5)), r10(cur * 1.5));
      await actPlan(u, s.plan_id, { action: 'budget', dailyBudget: r10(value) }); }
    else if (target === 'group_bid' && bids) { // 그룹마다 20% 내림(카드에 적힌 값 그대로, 70~100,000원)
      const { actGroupBids } = await import('./adOps');
      await actGroupBids(u, s.plan_id, Object.fromEntries(Object.entries(bids).map(([g, v]) => [g, Math.min(100000, Math.max(70, r10(Number(v))))])));
    } else if (target === 'group_bid') {
      if (!ids.length) throw badRequest('광고 그룹이 없습니다');
      if (value == null) { // 비율 제안(예: 20% 내림): 그룹마다 지금 입찰가에서 같은 비율 — 하나의 값으로 바꾸는 길만 있어 평균 기준 값으로
        if (cur == null) throw badRequest('입찰가를 정해 주세요'); value = Math.max(70, r10(cur * 0.8));
      }
      await actPlan(u, s.plan_id, { action: 'group_bid', adgroupIds: ids, bidAmt: Math.min(100000, Math.max(70, r10(value))) });
    } else if (target === 'kw_pause') { if (!ids.length) throw badRequest('키워드가 없습니다'); await actPlan(u, s.plan_id, { action: 'kw_pause', keywordIds: ids }); }
    else if (target === 'pause' || target === 'enable') await actPlan(u, s.plan_id, { action: target });
    const [c] = await sql<{ id: string }[]>`select id from mkt_ad_changes where tenant = ${t} and plan_id = ${s.plan_id} and actor_id = ${u.id} and created_at >= ${since}::timestamptz order by created_at desc limit 1`;
    changeId = c?.id ?? null;
  }
  if (pick) await sql`update mkt_ad_suggestions set target = ${target}, target_ids = ${sql.json(s.target_ids as never)}, current_value = ${cur}, brand_id = ${s.brand_id}, money_up = ${moneyUp},
      title = ${`${String(s.title).replace(/ — 고름: .*$/, '')} — 고름: ${pick.label}`.slice(0, 200)} where id = ${id}`;
  await sql`update mkt_ad_suggestions set status = 'applied', decided_by = ${u.id}, decided_at = now(), change_id = ${changeId}, proposed_value = ${bids ? null : value} where id = ${id}`;
  await audit(sql, u.id, 'mkt_ads.review_apply', 'mkt_ad_suggestion', id, { title: s.title, target, value, changeId, ...(pick ? { option: pick.key, label: pick.label, bids } : {}) }).catch(() => {});
  return { ok: true, status: 'applied', changeId };
}
