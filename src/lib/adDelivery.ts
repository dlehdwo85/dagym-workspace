/**
 * 세팅안 카드 '광고가 실제로 나갈 수 있는 상태' — 읽기만(네이버를 부르지 않고, 아무것도 바꾸지 않음).
 * 워크인이 만든 캠페인은 광고 그룹을 꺼진 상태로 만든다. 12/29 전의 [켜기]는 캠페인만 켰다 → 카드가 '켜짐'이어도 그룹이 꺼져 있으면 광고가 한 번도 안 나간다.
 * (대표 12/29부터 [켜기]는 광고 그룹까지 켠다. 그 전에 켠 세팅안 · 네이버 화면에서 그룹을 끈 경우는 카드의 [광고 그룹 켜기])
 * 매일 성과를 읽을 때 쌓는 설정 기록(mkt_ad_setting_log)의 가장 최근 줄로 캠페인·광고 그룹·키워드의 켜짐·꺼짐을 모아 그 이유를 문장으로 돌려준다.
 * - 이 파일은 계산만 한다(DB·다른 파일을 불러오지 않음 → 시험에서 바로 불러 씀). 기록 읽기 = adSettingsLog.campaignSettings · accountReads, 묶기 = adOps.adOpsOverview.
 * - 값은 '마지막으로 읽은 날' 기준이다(day). 지금 값은 카드의 [네이버 반영 값 다시 읽기].
 * - 한계: 기록은 '처음 본 날 + 바뀐 날'만 쌓아서, 네이버에서 지운 광고 그룹·키워드를 가려낼 수 없다(마지막으로 본 값 그대로 남음).
 *   그래서 광고 그룹은 워크인이 아는 것(만든 그룹 · 가져온 캠페인의 그룹 목록)만 세고, 그 밖의 그룹은 '켜져 있는 것'이 기록에 있을 때만 함께 센다.
 */
export type DeliveryCampaign = { on: boolean | null; status: string | null; statusReason: string | null };
export type DeliveryGroup = { id: string; name: string; on: boolean | null; status: string | null; statusReason: string | null; bidAmt: number | null; keywords: { total: number; on: number; off: number } };
export type Delivery = { day: string | null; campaign: DeliveryCampaign | null; groups: DeliveryGroup[]; blocks: string[] };
/** 설정 기록의 가장 최근 줄(캠페인·광고 그룹·키워드) */
export type DeliveryRow = { level: string; key: string; campaign_id: string; adgroup_id: string; adgroup_name: string; vals: Record<string, unknown> | null; day: string | null };
export type DeliveryPlan = { status: string; kind?: string | null; external?: Record<string, any> | null };
/** 그 계정을 마지막으로 읽은 날 · 읽기 한도에 걸렸을 수 있는지 */
export type AccountRead = { day: string | null; partial: boolean };

const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * 매일 읽기(marketingAds.naverItems)는 계정당 광고 그룹 100개 · 키워드+소재 500개까지만 읽는다.
 * 그보다 클 수 있는 계정에서는 '키워드 0개'가 '아직 안 읽은 그룹'일 수 있어, 키워드가 없다고 말하지 않는다.
 * 소재 수는 기록에 없어 광고 그룹당 5개(파워링크 소재 등록 한도)로 넉넉히 잡는다. 기록에는 지운 그룹·키워드도 남아 실제보다 크게 센다(더 조심하는 쪽).
 */
export const READ_GROUP_LIMIT = 100;
export const READ_ITEM_LIMIT = 500;
export const ADS_PER_GROUP = 5;
export const readMayBePartial = (groups: number, keywords: number) => groups > READ_GROUP_LIMIT || keywords + groups * ADS_PER_GROUP >= READ_ITEM_LIMIT;

/**
 * 워크인 상태가 '켜짐(active)'인데 광고가 안 나가는 이유 — 한 문장씩. 켜짐이 아니면 늘 [].
 * 읽지 못한 값(on = null)은 꺼짐으로 세지 않는다(키워드도: 모두 꺼진 것을 읽었을 때만 '켜진 키워드가 없다').
 * - keywordAds = false: 키워드로 나가는 광고가 아님(파워링크가 아닌 캠페인) → 키워드 문장 없음
 * - allRead = false: 그 계정의 키워드를 다 읽지 못했을 수 있음 → '키워드가 없는 광고 그룹' 문장 없음
 */
export function deliveryBlocks(planStatus: string, campaign: DeliveryCampaign | null, groups: DeliveryGroup[], o: { keywordAds?: boolean; allRead?: boolean } = {}): string[] {
  if (planStatus !== 'active') return [];
  const out: string[] = [];
  if (campaign?.on === false) out.push('네이버에서 캠페인이 꺼져 있습니다');
  const off = groups.filter((g) => g.on === false).length;
  if (groups.length && off === groups.length) out.push('광고 그룹이 꺼져 있어 광고가 나가지 않습니다');
  else if (off) out.push(`광고 그룹 ${groups.length}개 중 ${off}개가 꺼져 있습니다`);
  if (o.keywordAds === false) return out;
  const live = groups.filter((g) => g.on !== false);
  if (live.some((g) => g.keywords.total > 0 && g.keywords.on === 0 && g.keywords.off === g.keywords.total)) out.push('켜진 키워드가 없는 광고 그룹이 있습니다');
  if (o.allRead !== false && live.some((g) => g.keywords.total === 0)) out.push('키워드가 없는 광고 그룹이 있습니다');
  return out;
}

/** 워크인이 아는 광고 그룹 id — 워크인이 만든 세팅안은 만든 그룹 하나, 가져온 캠페인은 가져올 때(다시 읽을 때)의 그룹 목록. 없으면 [] */
export function knownGroupIds(p: DeliveryPlan): string[] {
  const ext = p.external ?? {};
  if (p.kind === 'imported') return Array.isArray(ext.adgroups) ? ext.adgroups.map((g: any) => String(g?.id ?? '')).filter(Boolean) : [];
  return ext.adgroupId ? [String(ext.adgroupId)] : [];
}

/**
 * 세팅안 하나의 '광고가 나가는 상태'. rows = 설정 기록의 가장 최근 줄(다른 캠페인 줄이 섞여 있어도 이 캠페인 것만 씀).
 * 네이버 캠페인을 아직 안 만들었거나 기록에 이 캠페인 줄이 없으면 null.
 */
export function buildDelivery(p: DeliveryPlan, rows: DeliveryRow[], acc: AccountRead | null = null): Delivery | null {
  const ext = p.external ?? {};
  const cid = ext.campaignId ? String(ext.campaignId) : '';
  if (!cid) return null;
  const cRow = rows.find((r) => r.level === 'campaign' && r.key === cid) ?? null;
  const gRows = rows.filter((r) => r.level === 'adgroup' && r.campaign_id === cid);
  const known = knownGroupIds(p);
  // 워크인이 모르는 그룹(네이버 화면에서 더한 것 · 지운 것) — 그중 켜진 것이 기록에 있으면 '광고가 안 나간다'고 단정하지 않게 모두 함께 센다
  const all = !known.length || gRows.some((r) => !known.includes(r.key) && r.vals?.on === true);
  const rank = (r: DeliveryRow) => { const k = known.indexOf(r.key); return k < 0 ? known.length : k; };
  const picked = gRows.filter((r) => all || known.includes(r.key))
    .sort((x, y) => rank(x) - rank(y) || x.adgroup_name.localeCompare(y.adgroup_name, 'ko') || x.key.localeCompare(y.key));
  if (!cRow && !picked.length) return null;

  const ids = new Set(picked.map((r) => r.key));
  const kws = new Map<string, { total: number; on: number; off: number }>();
  const days: string[] = [];
  for (const r of rows) {
    if (r.level !== 'keyword' || !ids.has(r.adgroup_id)) continue;
    const k = kws.get(r.adgroup_id) ?? { total: 0, on: 0, off: 0 };
    k.total++; if (r.vals?.on === true) k.on++; else if (r.vals?.on === false) k.off++;
    kws.set(r.adgroup_id, k);
    if (r.day) days.push(r.day);
  }
  for (const r of [cRow, ...picked]) if (r?.day) days.push(r.day);
  const extName = new Map<string, string>((Array.isArray(ext.adgroups) ? ext.adgroups : []).map((g: any) => [String(g?.id ?? ''), String(g?.name ?? '')]));
  const campaign: DeliveryCampaign | null = cRow ? { on: bool(cRow.vals?.on), status: str(cRow.vals?.status), statusReason: str(cRow.vals?.statusReason) } : null;
  const groups: DeliveryGroup[] = picked.map((r) => ({ id: r.key, name: r.adgroup_name || extName.get(r.key) || (r.key === String(ext.adgroupId ?? '') ? String(ext.adgroupName ?? '') : ''),
    on: bool(r.vals?.on), status: str(r.vals?.status), statusReason: str(r.vals?.statusReason), bidAmt: num(r.vals?.bidAmt), keywords: kws.get(r.key) ?? { total: 0, on: 0, off: 0 } }));
  // 캠페인 종류: 기록 → 가져올 때 적어 둔 값. 워크인이 만든 캠페인은 늘 파워링크(WEB_SITE)
  const tp = str(cRow?.vals?.campaignTp) ?? str(ext.campaignTp);
  const keywordAds = tp ? tp === 'WEB_SITE' : p.kind !== 'imported';
  return { day: acc?.day ?? (days.length ? days.sort().at(-1)! : null), campaign, groups, blocks: deliveryBlocks(p.status, campaign, groups, { keywordAds, allRead: acc ? !acc.partial : false }) };
}
