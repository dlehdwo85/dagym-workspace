import { db, type Sql } from './db';
import { todaySeoul } from './time';

/**
 * #239(대표 12/07) ① 광고 설정값 기록 — 매일 광고 성과를 읽을 때(marketingAds.syncAccount) 이미 받아 온 네이버 캠페인·광고 그룹·키워드 값을
 * '처음 본 날 + 값이 바뀐 날'만 mkt_ad_setting_log 에 한 줄씩 쌓는다(추가 요청 없음 · 광고를 바꾸지 않음).
 * - 적는 값은 네이버 검색광고 공식 명세에 있는 필드만: 캠페인 dailyBudget·useDailyBudget·userLock·status·statusReason·trackingMode·campaignTp,
 *   광고 그룹 bidAmt·dailyBudget·useDailyBudget·userLock·status·statusReason, 키워드 bidAmt·useGroupBidAmt·userLock·status·nccQi.qiGrade.
 *   응답에 없는 값은 null(화면에서 '읽지 못함').
 * - 누가 바꿨나: 바로 앞 기록 뒤로 워크인 변경 기록(mkt_ad_changes, 같은 캠페인)이 있으면 'workin', 없으면 'media'(네이버 광고 화면·다른 도구),
 *   상태(status·이유·품질지수)만 바뀌었으면 'status'(네이버가 바꾼 상태), 처음 본 줄은 'first'(워크인 설정 줄은 처음에도 'settings').
 * - 사업 월 계획·회사 월 상한은 'settings'(워크인 광고 점검·광고 집행 화면) — 바꾼 사람을 알면 actor_id.
 */
type Level = 'campaign' | 'adgroup' | 'keyword' | 'brand_plan' | 'company_cap';
type Vals = Record<string, string | number | boolean | null>;
type Row = { level: Level; key: string; campaign_id: string; campaign_name: string; adgroup_id: string; adgroup_name: string; item_name: string; brand_id: string | null; vals: Vals };
export type NaverSnap = { groups: any[]; keywords: any[] };

const STATUS_KEYS = new Set(['status', 'statusReason', 'qi']);
const n = (v: unknown) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const b = (v: unknown) => (typeof v === 'boolean' ? v : null);
const s = (v: unknown) => (v === undefined || v === null || v === '' ? null : String(v).slice(0, 60));
const budget = (o: any) => (o?.useDailyBudget === false ? 0 : n(o?.dailyBudget)); // 하루 예산 제한 없음 = 0
const onOf = (o: any) => (typeof o?.userLock === 'boolean' ? !o.userLock : null);
const same = (a: Vals, c: Vals) => { const ks = new Set([...Object.keys(a), ...Object.keys(c)]); for (const k of ks) if ((a[k] ?? null) !== (c[k] ?? null)) return false; return true; };
const onlyStatus = (a: Vals, c: Vals) => { for (const k of new Set([...Object.keys(a), ...Object.keys(c)])) if ((a[k] ?? null) !== (c[k] ?? null) && !STATUS_KEYS.has(k)) return false; return true; };

/** 네이버 응답 → 기록할 줄 */
export function naverRows(camps: any[], snap: NaverSnap): Row[] {
  const out: Row[] = [];
  const cname = new Map<string, string>();
  for (const c of camps) {
    const id = String(c?.nccCampaignId ?? ''); if (!id) continue;
    cname.set(id, String(c?.name ?? ''));
    out.push({ level: 'campaign', key: id, campaign_id: id, campaign_name: String(c?.name ?? '').slice(0, 200), adgroup_id: '', adgroup_name: '', item_name: '', brand_id: null,
      vals: { dailyBudget: budget(c), on: onOf(c), status: s(c?.status), statusReason: s(c?.statusReason), trackingMode: s(c?.trackingMode), campaignTp: s(c?.campaignTp) } });
  }
  const gname = new Map<string, { name: string; cid: string }>();
  for (const g of snap.groups) {
    const id = String(g?.nccAdgroupId ?? ''); if (!id) continue;
    const cid = String(g?.nccCampaignId ?? ''); gname.set(id, { name: String(g?.name ?? ''), cid });
    out.push({ level: 'adgroup', key: id, campaign_id: cid, campaign_name: (cname.get(cid) ?? '').slice(0, 200), adgroup_id: id, adgroup_name: String(g?.name ?? '').slice(0, 200), item_name: '', brand_id: null,
      vals: { bidAmt: n(g?.bidAmt), dailyBudget: budget(g), on: onOf(g), status: s(g?.status), statusReason: s(g?.statusReason) } });
  }
  for (const k of snap.keywords) {
    const id = String(k?.nccKeywordId ?? ''); if (!id) continue;
    const gid = String(k?.nccAdgroupId ?? ''); const g = gname.get(gid); const cid = String(k?.nccCampaignId ?? g?.cid ?? '');
    const qi = n(k?.nccQi?.qiGrade);
    out.push({ level: 'keyword', key: id, campaign_id: cid, campaign_name: (cname.get(cid) ?? '').slice(0, 200), adgroup_id: gid, adgroup_name: (g?.name ?? '').slice(0, 200), item_name: String(k?.keyword ?? '').slice(0, 200), brand_id: null,
      vals: { bidAmt: k?.useGroupBidAmt === true ? null : n(k?.bidAmt), useGroupBidAmt: b(k?.useGroupBidAmt), on: onOf(k), status: s(k?.status), qi } });
  }
  return out;
}

async function latest(sql: Sql, t: string, accountId: string | null, levels: Level[]) {
  const rows = await sql<{ level: Level; key: string; vals: Vals; created_at: string; day: string }[]>`select distinct on (level, key) level, key, vals, created_at, to_char(day, 'YYYY-MM-DD') as day from mkt_ad_setting_log
    where tenant = ${t} and level = any(${levels}) and (${accountId}::uuid is null or account_id = ${accountId}) order by level, key, day desc, id desc`;
  return new Map(rows.map((r) => [`${r.level}:${r.key}`, r]));
}

/** 바뀐 줄만 적는다 — 쓴 줄 수 */
async function write(sql: Sql, t: string, accountId: string | null, provider: string, rows: Row[], day: string, o: { by?: string; actorId?: string | null } = {}) {
  if (!rows.length) return 0;
  const prev = await latest(sql, t, accountId, [...new Set(rows.map((r) => r.level))]);
  // 워크인 변경 기록(캠페인별, 가장 최근) — 바로 앞 기록 뒤에 있으면 워크인이 바꾼 것
  const changes = provider === 'naver' && accountId ? await sql<{ id: string; campaign_id: string; actor_id: string | null; created_at: string }[]>`
    select distinct on (p.external->>'campaignId') c.id, p.external->>'campaignId' as campaign_id, c.actor_id, c.created_at from mkt_ad_changes c join mkt_ad_plans p on p.id = c.plan_id
    where c.tenant = ${t} and p.account_id = ${accountId} and c.status = 'applied' and c.created_at > now() - interval '40 days' order by p.external->>'campaignId', c.created_at desc` : [];
  const chg = new Map(changes.map((c) => [c.campaign_id, c]));
  let wrote = 0;
  for (const r of rows) {
    const p = prev.get(`${r.level}:${r.key}`);
    if (p && same(p.vals, r.vals)) continue;
    let by = o.by ?? 'media', changeId: string | null = null, actor = o.actorId ?? null;
    if (!p) by = o.by ?? 'first'; // 워크인 설정(월 계획·회사 상한)은 첫 기록도 'settings'
    else if (onlyStatus(p.vals, r.vals)) by = 'status';
    else if (!o.by) { const c = chg.get(r.campaign_id); if (c && new Date(c.created_at).getTime() > new Date(p.created_at).getTime()) { by = 'workin'; changeId = c.id; actor = c.actor_id; } }
    await sql`insert into mkt_ad_setting_log (tenant, day, account_id, provider, level, key, campaign_id, campaign_name, adgroup_id, adgroup_name, item_name, brand_id, vals, prev, changed_by, change_id, actor_id)
      values (${t}, ${day}::date, ${accountId}, ${provider}, ${r.level}, ${r.key}, ${r.campaign_id}, ${r.campaign_name}, ${r.adgroup_id}, ${r.adgroup_name}, ${r.item_name}, ${r.brand_id}, ${sql.json(r.vals as never)}, ${p ? sql.json(p.vals as never) : null}, ${by}, ${changeId}, ${actor})`;
    wrote++;
  }
  return wrote;
}

/** 광고 성과 읽기 뒤(네이버): 캠페인·그룹·키워드 설정값 기록. 실패해도 성과 읽기는 그대로(부르는 쪽에서 잡음) */
export async function recordNaverSettings(a: { id: string; tenant: string }, camps: any[], snap: NaverSnap, now = new Date()) {
  const sql = db(); const day = todaySeoul(now);
  const wrote = await write(sql, a.tenant, a.id, 'naver', naverRows(Array.isArray(camps) ? camps : [], snap), day);
  await sql`update mkt_ad_accounts set settings_on = ${day}::date where id = ${a.id}`;
  return { wrote };
}

/** #242 ④ 오후·저녁 상태 읽기(캠페인 목록 1번 요청): 캠페인 줄만 같은 규칙으로 기록 — 새벽엔 늘 '정상'이라 예산 소진(CAMPAIGN_LIMITED_BY_BUDGET)을 못 보던 것 */
export async function recordNaverStatus(a: { id: string; tenant: string }, camps: any[], now = new Date()) {
  const sql = db(); const day = todaySeoul(now);
  const wrote = await write(sql, a.tenant, a.id, 'naver', naverRows(Array.isArray(camps) ? camps : [], { groups: [], keywords: [] }), day);
  await sql`update mkt_ad_accounts set status_read_at = now() where id = ${a.id}`;
  return { wrote };
}

/** 사업 월 계획·회사 월 상한(워크인 설정) 기록 — 매일 점검·설정 저장 때. 계획을 지운 사업은 plan 0 으로 */
export async function recordPlanSettings(t: string, o: { actorId?: string | null; now?: Date } = {}) {
  const sql = db(); const day = todaySeoul(o.now ?? new Date());
  const [w] = await sql<{ brand_plans: Record<string, number> | null }[]>`select brand_plans from mkt_ad_watch where tenant = ${t}`;
  const [cap] = await sql<{ monthly_cap: string }[]>`select monthly_cap from mkt_ad_caps where tenant = ${t}`;
  const brands = await sql<{ id: string; name: string }[]>`select id, name from mkt_brands where tenant = ${t}`;
  const plans = w?.brand_plans && typeof w.brand_plans === 'object' ? w.brand_plans : {};
  const seen = await latest(sql, t, null, ['brand_plan']);
  const rows: Row[] = brands.filter((x) => Number(plans[x.id]) > 0 || seen.has(`brand_plan:${x.id}`)).map((x) => ({ level: 'brand_plan', key: x.id, campaign_id: '', campaign_name: '', adgroup_id: '', adgroup_name: '', item_name: x.name.slice(0, 200), brand_id: x.id,
    vals: { plan: Math.round(Number(plans[x.id]) || 0) } }));
  if (cap) rows.push({ level: 'company_cap', key: 'cap', campaign_id: '', campaign_name: '', adgroup_id: '', adgroup_name: '', item_name: '', brand_id: null, vals: { cap: Number(cap.monthly_cap) } });
  return { wrote: await write(sql, t, null, 'workin', rows, day, { by: 'settings', actorId: o.actorId ?? null }) };
}

/**
 * #242 (가) 워크인에서 바꾼 값(하루 예산·켜기/끄기·그룹 입찰가·그룹 켜기/끄기)을 다음 네이버 읽기(아침)를 기다리지 않고 바로 기록 —
 * 검수·제안이 방금 바꾼 값으로 셈. 그 캠페인·그룹의 마지막 기록보다 뒤의 변경만(이미 읽어 온 값이면 건너뜀), 값이 같으면 안 씀.
 */
export async function recordWorkinChanges(t: string, o: { planId?: string; now?: Date } = {}) {
  const sql = db(); const day = todaySeoul(o.now ?? new Date());
  const chg = await sql<{ id: string; kind: string; after: any; actor_id: string | null; created_at: string; account_id: string; campaign_id: string }[]>`
    select c.id, c.kind, c.after, c.actor_id, c.created_at, p.account_id::text, p.external->>'campaignId' as campaign_id
    from mkt_ad_changes c join mkt_ad_plans p on p.id = c.plan_id
    where c.tenant = ${t} and p.provider = 'naver' and c.status = 'applied' and p.external->>'campaignId' is not null
      and c.kind in ('budget', 'pause', 'enable', 'auto_pause', 'group_bid', 'group_pause', 'group_resume') and c.created_at > now() - interval '3 days'
      ${o.planId ? sql`and c.plan_id = ${o.planId}` : sql``}
    order by c.created_at, c.id`;
  if (!chg.length) return 0;
  const keys = [...new Set(chg.flatMap((c) => [c.campaign_id, ...(Array.isArray(c.after?.adgroups) ? c.after.adgroups.map((g: any) => String(g?.id ?? '')) : []), ...(c.kind === 'enable' && c.after?.adgroupId ? [String(c.after.adgroupId)] : [])]))].filter(Boolean);
  const last = await sql<{ level: Level; key: string; account_id: string | null; campaign_id: string; campaign_name: string; adgroup_id: string; adgroup_name: string; vals: Vals; created_at: string }[]>`
    select distinct on (level, key) level, key, account_id::text, campaign_id, campaign_name, adgroup_id, adgroup_name, vals, created_at from mkt_ad_setting_log
    where tenant = ${t} and level in ('campaign', 'adgroup') and key = any(${keys}) order by level, key, day desc, id desc`;
  const prev = new Map(last.map((r) => [`${r.level}:${r.key}`, r]));
  let wrote = 0;
  const put = async (level: Level, key: string, patch: Vals, c: (typeof chg)[number]) => {
    const p = prev.get(`${level}:${key}`); if (!p) return; // 첫 기록 전이면 아침 읽기에 맡김
    if (new Date(c.created_at).getTime() <= new Date(p.created_at).getTime()) return; // 그 뒤 네이버에서 이미 읽어 옴
    const vals: Vals = { ...p.vals, ...patch }; if (same(p.vals, vals)) return;
    const [r] = await sql<{ created_at: string }[]>`insert into mkt_ad_setting_log (tenant, day, account_id, provider, level, key, campaign_id, campaign_name, adgroup_id, adgroup_name, item_name, brand_id, vals, prev, changed_by, change_id, actor_id)
      values (${t}, ${day}::date, ${p.account_id ?? c.account_id}, 'naver', ${level}, ${key}, ${p.campaign_id}, ${p.campaign_name}, ${p.adgroup_id}, ${p.adgroup_name}, '', null, ${sql.json(vals as never)}, ${sql.json(p.vals as never)}, 'workin', ${c.id}, ${c.actor_id})
      returning created_at`;
    prev.set(`${level}:${key}`, { ...p, vals, created_at: r.created_at }); wrote++;
  };
  for (const c of chg) {
    const a = c.after ?? {};
    if (c.kind === 'budget' && a.dailyBudget != null && Number.isFinite(Number(a.dailyBudget))) await put('campaign', c.campaign_id, { dailyBudget: Number(a.dailyBudget) }, c);
    else if (c.kind === 'pause' || c.kind === 'auto_pause' || c.kind === 'enable') {
      await put('campaign', c.campaign_id, { on: c.kind === 'enable' }, c);
      // 대표 12/29: [켜기]가 광고 그룹까지 켠 기록 — 그룹 줄도 '켜짐'으로(상태 이유 칸은 다음 성과 읽기 때 네이버 값으로 바뀜)
      if (c.kind === 'enable' && a.adgroupId && a.groupLock === false) await put('adgroup', String(a.adgroupId), { on: true }, c);
    }
    else if (Array.isArray(a.adgroups)) for (const g of a.adgroups) {
      const id = String(g?.id ?? ''); if (!id) continue;
      if (c.kind === 'group_bid' && Number.isFinite(Number(g?.bidAmt))) await put('adgroup', id, { bidAmt: Number(g.bidAmt) }, c);
      else if (c.kind !== 'group_bid' && typeof g?.paused === 'boolean') await put('adgroup', id, { on: !g.paused }, c);
    }
  }
  return wrote;
}

/**
 * 세팅안 카드 '광고가 나가는 상태'(adDelivery): 그 캠페인들의 캠페인·광고 그룹·키워드 가장 최근 줄 = 마지막으로 읽은 값.
 * 캠페인이 몇 개든 조회 한 번 · 이 회사(tenant) 줄만 · 읽기만.
 */
export async function campaignSettings(t: string, campaignIds: string[]) {
  if (!campaignIds.length) return [];
  return db()<{ level: Level; key: string; campaign_id: string; adgroup_id: string; adgroup_name: string; vals: Vals; day: string }[]>`
    select distinct on (level, key) level, key, campaign_id, adgroup_id, adgroup_name, vals, to_char(day, 'YYYY-MM-DD') as day from mkt_ad_setting_log
    where tenant = ${t} and ((level = 'campaign' and key = any(${campaignIds}::text[])) or (level in ('adgroup', 'keyword') and campaign_id = any(${campaignIds}::text[])))
    order by level, key, day desc, id desc`;
}

/** 계정마다: 설정값을 마지막으로 읽은 날(settings_on) · 기록에 있는 광고 그룹·키워드 수(매일 읽기 한도에 걸렸을 수 있는지 가늠 — adDelivery.readMayBePartial) */
export async function accountReads(t: string, accountIds: string[]) {
  if (!accountIds.length) return [];
  return db()<{ id: string; day: string | null; groups: number; keywords: number }[]>`
    select a.id::text as id, to_char(a.settings_on, 'YYYY-MM-DD') as day,
      (select count(distinct l.key) from mkt_ad_setting_log l where l.tenant = a.tenant and l.account_id = a.id and l.level = 'adgroup')::int as groups,
      (select count(distinct l.key) from mkt_ad_setting_log l where l.tenant = a.tenant and l.account_id = a.id and l.level = 'keyword')::int as keywords
    from mkt_ad_accounts a where a.tenant = ${t} and a.id = any(${accountIds}::uuid[])`;
}

/** 그날(포함)까지의 마지막 값 — 기간 표의 '그 기간 끝 설정' */
export async function settingsAsOf(t: string, day: string, levels: Level[] = ['campaign', 'adgroup', 'brand_plan', 'company_cap']) {
  const rows = await db()<{ level: Level; key: string; account_id: string | null; campaign_id: string; campaign_name: string; adgroup_id: string; adgroup_name: string; item_name: string; brand_id: string | null; vals: Vals }[]>`
    select distinct on (level, key) level, key, account_id, campaign_id, campaign_name, adgroup_id, adgroup_name, item_name, brand_id, vals from mkt_ad_setting_log
    where tenant = ${t} and level = any(${levels}) and day <= ${day}::date order by level, key, day desc, id desc`;
  return rows;
}

/** 기간 안에 바뀐 줄(처음 본 줄 제외) — 최근 것부터 */
export async function settingsChanges(t: string, from: string, to: string, limit = 200) {
  return db()<{ id: string; day: string; level: Level; key: string; account_id: string | null; campaign_id: string; campaign_name: string; adgroup_name: string; item_name: string; brand_id: string | null; vals: Vals; prev: Vals | null; changed_by: string; actor_name: string | null }[]>`
    select l.id::text, to_char(l.day, 'YYYY-MM-DD') as day, l.level, l.key, l.account_id, l.campaign_id, l.campaign_name, l.adgroup_name, l.item_name, l.brand_id, l.vals, l.prev, l.changed_by, u.name as actor_name
    from mkt_ad_setting_log l left join users u on u.id = l.actor_id where l.tenant = ${t} and l.prev is not null and l.changed_by <> 'status' and l.day between ${from}::date and ${to}::date
    order by l.day desc, l.id desc limit ${limit}`;
}

export type SettingChange = Awaited<ReturnType<typeof settingsChanges>>[number] & { pre?: boolean };

/**
 * #242 ⑤ 설정값 기록을 쌓기 전에 워크인 광고 집행 길로 바꾼 것(mkt_ad_changes) — 같은 모양의 '바뀐 기록'으로(pre: true).
 * 그 계정의 첫 기록 뒤 변경은 기록 줄('workin')에 이미 있으므로 넣지 않음(두 번 안 셈).
 */
export async function workinChangesBeforeLog(t: string, from: string, to: string): Promise<SettingChange[]> {
  const rows = await db()<{ id: string; day: string; kind: string; before: any; after: any; account_id: string; campaign_id: string; name: string; actor_name: string | null }[]>`
    select c.id::text, to_char(c.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as day, c.kind, c.before, c.after, p.account_id::text, p.external->>'campaignId' as campaign_id, p.name, u.name as actor_name
    from mkt_ad_changes c join mkt_ad_plans p on p.id = c.plan_id left join users u on u.id = c.actor_id
    where c.tenant = ${t} and p.provider = 'naver' and c.status = 'applied' and c.kind in ('budget', 'group_bid', 'enable', 'pause', 'auto_pause', 'group_pause', 'group_resume')
      and p.external->>'campaignId' is not null and (c.created_at at time zone 'Asia/Seoul')::date between ${from}::date and ${to}::date
      and c.created_at < coalesce((select min(l.created_at) from mkt_ad_setting_log l where l.tenant = c.tenant and l.account_id = p.account_id and l.level in ('campaign', 'adgroup')), 'infinity'::timestamptz)
    order by c.created_at desc limit 100`;
  const out: SettingChange[] = [];
  for (const r of rows) {
    const base = { day: r.day, account_id: r.account_id, campaign_id: r.campaign_id, campaign_name: r.name, item_name: '', brand_id: null, changed_by: 'workin', actor_name: r.actor_name, pre: true };
    if (r.kind === 'budget') out.push({ ...base, id: `chg-${r.id}`, level: 'campaign', key: r.campaign_id, adgroup_name: '', prev: { dailyBudget: n(r.before?.dailyBudget) }, vals: { dailyBudget: n(r.after?.dailyBudget) } });
    else if (r.kind === 'enable' || r.kind === 'pause' || r.kind === 'auto_pause') out.push({ ...base, id: `chg-${r.id}`, level: 'campaign', key: r.campaign_id, adgroup_name: '', prev: { on: r.kind !== 'enable' }, vals: { on: r.kind === 'enable' } });
    else {
      const was = new Map(((r.before?.adgroups ?? []) as any[]).map((g) => [String(g?.id ?? ''), g]));
      for (const g of (Array.isArray(r.after?.adgroups) ? r.after.adgroups : []) as any[]) {
        const id = String(g?.id ?? ''); if (!id) continue;
        const prev: Vals = r.kind === 'group_bid' ? { bidAmt: n(was.get(id)?.bidAmt) } : { on: r.kind === 'group_pause' };
        const vals: Vals = r.kind === 'group_bid' ? { bidAmt: n(g?.bidAmt) } : { on: r.kind === 'group_resume' };
        out.push({ ...base, id: `chg-${r.id}-${id}`, level: 'adgroup', key: id, adgroup_name: String(g?.name ?? was.get(id)?.name ?? '').slice(0, 200), prev, vals });
      }
    }
  }
  return out;
}

/** 바뀐 기록 + 기록 전 워크인 변경(최근 것부터) */
export async function changesWithWorkin(t: string, from: string, to: string, limit = 200): Promise<SettingChange[]> {
  const [a, b] = await Promise.all([settingsChanges(t, from, to, limit), workinChangesBeforeLog(t, from, to)]);
  return [...a, ...b].sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : 0)).slice(0, limit);
}

/** #242 ③④ 캠페인 줄 날별 기록(상태만 바뀐 줄 포함) — 예산 소진을 본 날 · 하루 예산을 바꾼 날. hour = 기록한 서울 시각(새벽 읽기는 전날 상태) */
export async function campaignDayLog(t: string, from: string, to: string) {
  return db()<{ account_id: string; key: string; day: string; hour: number; vals: Vals; prev: Vals | null; changed_by: string }[]>`
    select account_id::text, key, to_char(day, 'YYYY-MM-DD') as day, extract(hour from created_at at time zone 'Asia/Seoul')::int as hour, vals, prev, changed_by from mkt_ad_setting_log
    where tenant = ${t} and level = 'campaign' and day between ${from}::date and ${to}::date order by day, id`;
}
