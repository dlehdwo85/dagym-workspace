import { z } from 'zod';
import { createHmac } from 'node:crypto';
import { db } from './db';
import { isAdmin } from './access';
import { assertSpace } from './spaces';
import { HttpError, badRequest, forbidden, notFound } from './errors';
import { decrypt, encrypt, newToken } from './crypto';
import { audit, logError } from './log';
import { appUrl } from './mail';
import { zUuid } from './api';
import { tenantOf, type SessionUser } from './types';
import { metaDialog, metaGraph } from './metaGraph';
import { adCampaignBrands, campBrandExpr, campBrandJoin } from './adBrand';
import type { NaverSnap } from './adSettingsLog';

/**
 * V41 4-2 광고 성과 읽기 — 회사별 직접 연결(F-5, Windsor 등 중개 없음). 읽기 전용: 광고를 바꾸는 기능은 없다.
 * - 네이버 검색광고: 회사가 API 라이선스(액세스 라이선스·비밀키·CUSTOMER_ID)를 넣음 → 암호화 보관, 서명 요청.
 * - Meta(페이스북·인스타 광고): META_APP_ID/SECRET(우리 앱 1개) + 회사별 OAuth(ads_read). 다른 회사 계정은 앱 심사 뒤.
 * - Google Ads: GOOGLE_ADS_DEVELOPER_TOKEN(우리 것 1개)·GOOGLE_ADS_CLIENT_ID/SECRET + 회사별 OAuth(adwords), LOGIN_CUSTOMER_ID 는 선택.
 * - 하루 한 번(tick) 최근 7일을 다시 읽어 캠페인×날짜 표에 덮어씀(전환은 늦게 잡히므로). ADS_TEST_BASE 가 있으면 모든 주소를 시험 서버로.
 */
export type AdProvider = 'naver' | 'google' | 'meta';
export const AD_PROVIDERS: Record<AdProvider, string> = { naver: '네이버 검색광고', google: 'Google Ads', meta: 'Meta 광고(페이스북·인스타그램)' };
const T = () => process.env.ADS_TEST_BASE?.replace(/\/$/, '');
const NAVER = () => (T() ? `${T()}/naver` : 'https://api.searchad.naver.com');
const GRAPH = metaGraph; // 버전은 metaGraph.ts 한곳
const FB_DIALOG = metaDialog;
// Google Ads API 버전: 종료된 버전은 HTML 404 → 상수 하나(env GOOGLE_ADS_API_VERSION 로 바꿀 수 있음), 404 면 최신→예전 순서로 찾아 기억
const GADS_VERSIONS = ['v24', 'v23', 'v22', 'v21', 'v20'];
let gadsVersion: string | null = null;
const GADS = (v = gadsVersion ?? process.env.GOOGLE_ADS_API_VERSION ?? GADS_VERSIONS[0]) => (T() ? `${T()}/gads/${v}` : `https://googleads.googleapis.com/${v}`);
const G_AUTH = () => (T() ? `${T()}/goauth/auth` : 'https://accounts.google.com/o/oauth2/v2/auth');
const G_TOKEN = () => (T() ? `${T()}/goauth/token` : 'https://oauth2.googleapis.com/token');
export const providerReady = (p: AdProvider) => p === 'naver' ? true
  : p === 'meta' ? !!(process.env.META_APP_ID && process.env.META_APP_SECRET)
  : !!(process.env.GOOGLE_ADS_DEVELOPER_TOKEN && process.env.GOOGLE_ADS_CLIENT_ID && process.env.GOOGLE_ADS_CLIENT_SECRET);
const callback = (p: AdProvider) => `${appUrl()}/api/marketing/ads/callback/${p}`;
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
const daysBack = (n: number) => Array.from({ length: n }, (_, k) => ymd(new Date(Date.now() - (n - 1 - k) * 864e5)));
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

/** Google Ads 오류 상세(errors[].errorCode: 종류=값) — 403 원인 구분용(로컬 검수 10/19). 토큰·요청 내용은 넣지 않음 */
export function adsErrorCodes(j: any): string[] {
  const out: string[] = [];
  for (const d of j?.error?.details ?? []) for (const e of d?.errors ?? []) for (const [k, v] of Object.entries(e?.errorCode ?? {})) out.push(`${k}=${v}`);
  return [...new Set(out)].slice(0, 5);
}
const ADS_HINT: Record<string, string> = {
  DEVELOPER_TOKEN_NOT_APPROVED: '개발자 토큰이 시험(Test) 등급이라 실제 계정은 못 읽습니다 — MCC API 센터에서 기본(Basic) 액세스 신청',
  DEVELOPER_TOKEN_PROHIBITED: '이 개발자 토큰은 이 Google Cloud 프로젝트에서 쓸 수 없습니다 — 토큰을 발급한 MCC·프로젝트 확인',
  USER_PERMISSION_DENIED: '로그인한 Google 계정에 이 광고 계정 권한이 없습니다 — 광고 계정 사용자 추가 또는 관리자 계정(login-customer-id) 지정',
  CUSTOMER_NOT_ENABLED: '광고 계정이 사용 중이 아닙니다(해지·미설정)',
  DEVELOPER_TOKEN_INVALID: '개발자 토큰 값이 틀렸습니다',
  NOT_ADS_USER: '이 Google 계정은 Google Ads 사용자가 아닙니다',
  // 2026-09-09 개발자 토큰 폐지 후 접근 등급은 OAuth 클라이언트의 Cloud 프로젝트 기준(docs/research/AI_ADS_API_SURVEY.md) — 운영 10/19 실제 발생
  ACTION_NOT_PERMITTED: '이 Google Cloud 프로젝트의 Google Ads API 접근 등급으로는 할 수 없는 요청입니다 — Cloud 콘솔 › Google Ads API › 액세스 수준에서 Explorer(운영 계정) 이상 신청',
  CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION: 'Cloud 프로젝트가 시험 등급이라 운영 광고 계정은 못 읽습니다 — Cloud 콘솔에서 Explorer 등급 신청',
};
/**
 * 로컬 12/13 메타 동기화 실패: 메타 오류는 error.code·error_subcode 로 원인이 갈린다(메시지만으로는 구분 못 함) — `meta=코드/세부` 로 남김.
 * 190 = 토큰 문제(458 앱 삭제·460 비밀번호 변경·463 기간 만료·467 무효), 200·10 = 권한, 4·17·613 = 요청 한도.
 */
export function metaErrorCodes(j: any): string[] {
  const e = j?.error; if (!e || typeof e !== 'object' || e.code === undefined || typeof e.code !== 'number') return [];
  return [`meta=${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''}`];
}
const META_HINT: Record<string, string> = {
  '190/458': '대표 페이스북 계정에서 이 앱이 지워졌습니다(설정 › 비즈니스 통합) — 연결 계정에서 [Meta 광고 연결]로 다시 연결',
  '190/460': '페이스북 비밀번호가 바뀌어 연결이 끊겼습니다 — 다시 연결',
  '190/463': '연결 기간이 지났습니다 — 다시 연결',
  '190/464': '페이스북 계정 확인(본인 인증)이 끝나지 않았습니다',
  '190/467': '연결이 무효가 됐습니다(로그아웃·보안 조치 등) — 다시 연결',
  '190/492': '연결이 무효가 됐습니다 — 다시 연결',
  '190': '연결이 만료됐거나 무효입니다 — 다시 연결',
  '200': '메타가 이 앱의 호출을 막았습니다(앱 제거·권한 회수·앱이 개발 모드·데이터 사용 확인 미완 중 하나) — 아래 토큰 검사 결과로 구분',
  '10': '광고 읽기 권한(ads_read)이 없습니다 — 권한을 모두 허락하며 다시 연결',
  '4': '요청 한도에 걸렸습니다 — 다음 정기 실행 때 다시 읽습니다',
  '17': '요청 한도에 걸렸습니다 — 다음 정기 실행 때 다시 읽습니다',
  '613': '요청 한도에 걸렸습니다 — 다음 정기 실행 때 다시 읽습니다',
  '2635': '메타 API 버전이 만료됐습니다 — 개발 확인 필요',
};
const metaHint = (c: string) => { const v = c.split('=')[1] ?? ''; return META_HINT[v] ?? META_HINT[v.split('/')[0]]; };
async function getJson(url: string, init?: RequestInit) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  let j: any = null; try { j = JSON.parse(text); } catch { /* 본문이 JSON 이 아님 */ }
  if (!r.ok) {
    // HTML 오류 페이지는 그대로 보이지 않고 상태·경로만(토큰·쿼리 제외)
    const path = (() => { try { const x = new URL(url); return `${x.host}${x.pathname}`; } catch { return ''; } })();
    const msg = j ? String(j?.error?.message ?? j?.error?.status ?? j?.title ?? j?.message ?? '').slice(0, 200) : (/<html|<!doctype/i.test(text) ? '(HTML 오류 페이지 — 주소·API 버전 확인)' : text.slice(0, 120));
    const codes = [...adsErrorCodes(j), ...(path.startsWith('graph.facebook.com') || url.startsWith(`${metaGraph()}/`) ? metaErrorCodes(j) : [])]; // 구글 오류도 error.code(403)가 있어 메타 주소만
    const hint = codes.map((c) => (c.startsWith('meta=') ? metaHint(c) : ADS_HINT[c.split('=')[1]])).find(Boolean);
    throw new HttpError(502, 'ads_upstream', `광고 API 오류 ${r.status} ${path} ${msg}${codes.length ? ` [${codes.join(', ')}]` : ''}${hint ? ` — ${hint}` : ''}`.trim(), { status: r.status, codes });
  }
  return j;
}

// ---------------- 네이버 검색광고 ----------------
type NaverSecret = { apiKey: string; secretKey: string };
async function naver(path: string, s: NaverSecret, customerId: string, query = '') {
  const ts = String(Date.now());
  const sig = createHmac('sha256', s.secretKey).update(`${ts}.GET.${path}`).digest('base64');
  return getJson(`${NAVER()}${path}${query}`, { headers: { 'X-Timestamp': ts, 'X-API-KEY': s.apiKey, 'X-Customer': customerId, 'X-Signature': sig } });
}
async function naverStats(customerId: string, s: NaverSecret, days: string[], camps: { nccCampaignId: string; name: string }[]) {
  if (!camps?.length) return [];
  const names = new Map(camps.map((c) => [c.nccCampaignId, c.name]));
  const rows = [];
  for (const day of days) {
    const q = `?ids=${encodeURIComponent(camps.map((c) => c.nccCampaignId).join(','))}&fields=${encodeURIComponent('["impCnt","clkCnt","salesAmt","ccnt"]')}&timeRange=${encodeURIComponent(JSON.stringify({ since: day, until: day }))}`;
    const r = await naver('/stats', s, customerId, q);
    for (const d of r?.data ?? []) rows.push({ day, campaign_id: String(d.id), campaign_name: names.get(d.id) ?? '', impressions: num(d.impCnt), clicks: num(d.clkCnt), cost: num(d.salesAmt), conversions: num(d.ccnt), currency: 'KRW' });
  }
  return rows;
}

/** #98 ③ 키워드/소재 단위(캠페인 아래) — 네이버 키워드·소재, 구글 키워드·광고, Meta 광고 */
type ItemRow = { day: string; kind: 'keyword' | 'ad'; item_id: string; item_name: string; campaign_id: string; campaign_name: string; adgroup_name: string; impressions: number; clicks: number; cost: number; conversions: number; currency: string };
const ITEM_LIMIT = 500; // 계정당 키워드+소재 최대(요청 수 제한)
async function naverItems(customerId: string, s: NaverSecret, days: string[], camps: { nccCampaignId: string; name: string }[], snap?: NaverSnap): Promise<ItemRow[]> {
  const names = new Map(camps.map((c) => [c.nccCampaignId, c.name]));
  const groups: { nccAdgroupId: string; name: string; nccCampaignId: string }[] = [];
  for (const c of camps.slice(0, 50)) groups.push(...(((await naver('/ncc/adgroups', s, customerId, `?nccCampaignId=${encodeURIComponent(c.nccCampaignId)}`)) ?? []) as typeof groups));
  if (snap) snap.groups.push(...groups); // #239 설정값 기록(입찰가·하루 예산·켜짐) — 이미 받은 응답을 그대로 씀
  const items: { kind: 'keyword' | 'ad'; id: string; name: string; campaign_id: string; adgroup_name: string }[] = [];
  for (const g of groups.slice(0, 100)) {
    if (items.length >= ITEM_LIMIT) break;
    for (const k of ((await naver('/ncc/keywords', s, customerId, `?nccAdgroupId=${encodeURIComponent(g.nccAdgroupId)}`)) ?? []) as any[]) {
      items.push({ kind: 'keyword', id: String(k.nccKeywordId), name: String(k.keyword ?? ''), campaign_id: g.nccCampaignId, adgroup_name: g.name });
      if (snap) snap.keywords.push({ ...k, nccAdgroupId: k.nccAdgroupId ?? g.nccAdgroupId, nccCampaignId: g.nccCampaignId });
    }
    for (const a of ((await naver('/ncc/ads', s, customerId, `?nccAdgroupId=${encodeURIComponent(g.nccAdgroupId)}`)) ?? []) as any[]) items.push({ kind: 'ad', id: String(a.nccAdId), name: String(a.ad?.headline ?? a.ad?.description ?? a.nccAdId ?? ''), campaign_id: g.nccCampaignId, adgroup_name: g.name });
  }
  const list = items.slice(0, ITEM_LIMIT); if (!list.length) return [];
  const byId = new Map(list.map((i) => [i.id, i]));
  const rows: ItemRow[] = [];
  // 로컬 10/21 19:30: /stats 는 한 요청에 같은 타입 id 만(키워드 nkw… 와 소재 nad… 를 섞으면 400 "모든 ID는 동일한 타입이어야 합니다") → 종류별로 나눠 호출
  for (const day of days) for (const kind of ['keyword', 'ad'] as const) for (let i = 0, sub = list.filter((x) => x.kind === kind); i < sub.length; i += 100) {
    const ids = sub.slice(i, i + 100).map((x) => x.id);
    const q = `?ids=${encodeURIComponent(ids.join(','))}&fields=${encodeURIComponent('["impCnt","clkCnt","salesAmt","ccnt"]')}&timeRange=${encodeURIComponent(JSON.stringify({ since: day, until: day }))}`;
    const r = await naver('/stats', s, customerId, q);
    for (const d of r?.data ?? []) { const it = byId.get(String(d.id)); if (!it) continue; rows.push({ day, kind: it.kind, item_id: it.id, item_name: it.name, campaign_id: it.campaign_id, campaign_name: names.get(it.campaign_id) ?? '', adgroup_name: it.adgroup_name, impressions: num(d.impCnt), clicks: num(d.clkCnt), cost: num(d.salesAmt), conversions: num(d.ccnt), currency: 'KRW' }); }
  }
  return rows;
}

// ---------------- Meta ----------------
const META_CONV = new Set(['lead', 'purchase', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'offsite_conversion.fb_pixel_purchase', 'complete_registration']);
async function metaStats(actId: string, token: string, days: string[]) {
  const rows = [];
  let url: string | null = `${GRAPH()}/act_${actId}/insights?${new URLSearchParams({ level: 'campaign', time_increment: '1', time_range: JSON.stringify({ since: days[0], until: days.at(-1) }),
    fields: 'campaign_id,campaign_name,impressions,clicks,spend,actions,account_currency', limit: '500', access_token: token })}`;
  for (let page = 0; url && page < 20; page++) {
    const r: any = await getJson(url);
    for (const d of r?.data ?? []) rows.push({ day: d.date_start, campaign_id: String(d.campaign_id), campaign_name: d.campaign_name ?? '', impressions: num(d.impressions), clicks: num(d.clicks), cost: num(d.spend),
      conversions: (d.actions ?? []).filter((a: any) => META_CONV.has(a.action_type)).reduce((s: number, a: any) => s + num(a.value), 0), currency: d.account_currency ?? 'KRW' });
    url = r?.paging?.next ?? null;
  }
  return rows;
}
async function metaItems(actId: string, token: string, days: string[]): Promise<ItemRow[]> {
  const rows: ItemRow[] = [];
  let url: string | null = `${GRAPH()}/act_${actId}/insights?${new URLSearchParams({ level: 'ad', time_increment: '1', time_range: JSON.stringify({ since: days[0], until: days.at(-1) }),
    fields: 'ad_id,ad_name,adset_name,campaign_id,campaign_name,impressions,clicks,spend,actions,account_currency', limit: '500', access_token: token })}`;
  for (let page = 0; url && page < 10; page++) {
    const r: any = await getJson(url);
    for (const d of r?.data ?? []) rows.push({ day: d.date_start, kind: 'ad', item_id: String(d.ad_id), item_name: d.ad_name ?? '', campaign_id: String(d.campaign_id ?? ''), campaign_name: d.campaign_name ?? '', adgroup_name: d.adset_name ?? '', impressions: num(d.impressions), clicks: num(d.clicks), cost: num(d.spend),
      conversions: (d.actions ?? []).filter((a: any) => META_CONV.has(a.action_type)).reduce((s: number, a: any) => s + num(a.value), 0), currency: d.account_currency ?? 'KRW' });
    url = r?.paging?.next ?? null;
  }
  return rows;
}

// ---------------- Google Ads ----------------
async function googleAccess(refresh: string) {
  const r = await getJson(G_TOKEN(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: process.env.GOOGLE_ADS_CLIENT_ID!, client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET! }) });
  return String(r.access_token);
}
const gHeaders = (access: string) => ({ authorization: `Bearer ${access}`, 'developer-token': process.env.GOOGLE_ADS_DEVELOPER_TOKEN!, 'content-type': 'application/json',
  ...(process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID ? { 'login-customer-id': process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID.replace(/\D/g, '') } : {}) });
/** listAccessibleCustomers(GET) — 버전이 종료돼 404 면 다른 버전으로 다시(찾은 버전은 이 서버 동안 기억) */
async function gadsList(access: string) {
  const tried = gadsVersion ? [gadsVersion] : [...new Set([process.env.GOOGLE_ADS_API_VERSION, ...GADS_VERSIONS].filter(Boolean) as string[])];
  let last: unknown;
  for (const v of tried) {
    try { const r = await getJson(`${GADS(v)}/customers:listAccessibleCustomers`, { headers: gHeaders(access) }); gadsVersion = v; return r; }
    catch (e: any) { last = e; if ((e as HttpError)?.detail && (e.detail as any).status !== 404) throw e; if (!(e instanceof HttpError)) throw e; }
  }
  throw last;
}
async function googleStats(cid: string, refresh: string, days: string[]) {
  const access = await googleAccess(refresh);
  if (!gadsVersion) await gadsList(access).catch(() => {}); // 쓸 수 있는 버전 먼저 찾기
  const rows = [];
  const query = `SELECT segments.date, campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, customer.currency_code FROM campaign WHERE segments.date BETWEEN '${days[0]}' AND '${days.at(-1)}'`;
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r: any = await getJson(`${GADS()}/customers/${cid}/googleAds:search`, { method: 'POST', headers: gHeaders(access), body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }) });
    for (const d of r?.results ?? []) rows.push({ day: d.segments?.date, campaign_id: String(d.campaign?.id), campaign_name: d.campaign?.name ?? '', impressions: num(d.metrics?.impressions), clicks: num(d.metrics?.clicks),
      cost: num(d.metrics?.costMicros) / 1e6, conversions: num(d.metrics?.conversions), currency: d.customer?.currencyCode ?? 'KRW' });
    pageToken = r?.nextPageToken; if (!pageToken) break;
  }
  return rows;
}
async function googleItems(cid: string, refresh: string, days: string[]): Promise<ItemRow[]> {
  const access = await googleAccess(refresh);
  const run = async (query: string) => { const out: any[] = []; let pageToken: string | undefined;
    for (let page = 0; page < 10; page++) { const r: any = await getJson(`${GADS()}/customers/${cid}/googleAds:search`, { method: 'POST', headers: gHeaders(access), body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }) }); out.push(...(r?.results ?? [])); pageToken = r?.nextPageToken; if (!pageToken) break; }
    return out; };
  const range = `WHERE segments.date BETWEEN '${days[0]}' AND '${days.at(-1)}'`;
  const rows: ItemRow[] = [];
  const common = (d: any) => ({ day: d.segments?.date, campaign_id: String(d.campaign?.id ?? ''), campaign_name: d.campaign?.name ?? '', adgroup_name: d.adGroup?.name ?? '', impressions: num(d.metrics?.impressions), clicks: num(d.metrics?.clicks), cost: num(d.metrics?.costMicros) / 1e6, conversions: num(d.metrics?.conversions), currency: d.customer?.currencyCode ?? 'KRW' });
  for (const d of await run(`SELECT segments.date, campaign.id, campaign.name, ad_group.name, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, customer.currency_code FROM keyword_view ${range}`))
    rows.push({ kind: 'keyword', item_id: String(d.adGroupCriterion?.criterionId ?? ''), item_name: d.adGroupCriterion?.keyword?.text ?? '', ...common(d) });
  for (const d of await run(`SELECT segments.date, campaign.id, campaign.name, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.type, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, customer.currency_code FROM ad_group_ad ${range}`))
    rows.push({ kind: 'ad', item_id: String(d.adGroupAd?.ad?.id ?? ''), item_name: d.adGroupAd?.ad?.name || `${d.adGroupAd?.ad?.type ?? '광고'} ${d.adGroupAd?.ad?.id ?? ''}`, ...common(d) });
  return rows.filter((r) => r.item_id);
}

// ---------------- 동기화 ----------------
type Acc = { id: string; tenant: string; provider: AdProvider; external_id: string; secret_enc: string | null };
/**
 * 로컬 12/13: 메타 읽기 실패 때 토큰을 메타의 토큰 검사(debug_token, 앱 토큰으로 읽기만)로 확인해 원인을 한 줄로 — 유효·만료일·데이터 접근 만료일·ads_read·메타 오류 코드.
 * 토큰·앱 비밀값은 남기지 않음. 검사 자체가 실패하면 null(원래 오류만 남김).
 */
export async function metaTokenCheck(token: string, actId?: string): Promise<string | null> {
  if (!token || !process.env.META_APP_ID || !process.env.META_APP_SECRET) return null;
  try {
    const r: any = await getJson(`${GRAPH()}/debug_token?${new URLSearchParams({ input_token: token, access_token: `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}` })}`);
    const d = r?.data ?? {}; const when = (t: unknown) => (Number(t) > 0 ? ymd(new Date(Number(t) * 1000)) : '없음');
    const err = d.error ? ` · 메타 ${d.error.code ?? '?'}${d.error.subcode ? `/${d.error.subcode}` : ''} ${String(d.error.message ?? '').slice(0, 80)}` : '';
    const scopes: string[] = Array.isArray(d.scopes) ? d.scopes : [];
    // 로컬 12/13 2차: 유효한데 ads_read 없음 — 권한은 사용자·앱 단위라 광고 계정별 허락(granular_scopes.target_ids)까지 봄
    const gs = (Array.isArray(d.granular_scopes) ? d.granular_scopes : []).find((g: any) => g?.scope === 'ads_read');
    const notThis = actId && gs && Array.isArray(gs.target_ids) && gs.target_ids.length && !gs.target_ids.map(String).includes(String(actId)) ? ' · 이 광고 계정은 허락 목록에 없음' : '';
    const sameApp = d.app_id === undefined ? '' : String(d.app_id) === process.env.META_APP_ID ? '' : ' · 다른 앱의 토큰';
    return `토큰 검사: ${d.is_valid ? '유효' : '무효'}${err} · 만료 ${when(d.expires_at)} · 데이터 접근 만료 ${when(d.data_access_expires_at)} · ads_read ${scopes.includes('ads_read') ? '있음' : '없음'}${notThis} · ads_management ${scopes.includes('ads_management') ? '있음' : '없음'}${sameApp}`;
  } catch (e: any) { return `토큰 검사 못함(${String(e?.message ?? e).slice(0, 80)})`; }
}
export async function syncAccount(a: Acc, days = daysBack(7)) {
  const sql = db();
  try {
    const sec = a.secret_enc ? JSON.parse(decrypt(a.secret_enc)) : {};
    const camps = a.provider === 'naver' ? ((await naver('/ncc/campaigns', sec, a.external_id)) ?? []) as { nccCampaignId: string; name: string }[] : [];
    const rows = a.provider === 'naver' ? await naverStats(a.external_id, sec, days, camps) : a.provider === 'meta' ? await metaStats(a.external_id, sec.token, days) : await googleStats(a.external_id, sec.refresh, days);
    for (const r of rows.filter((x) => x.day && x.campaign_id)) {
      await sql`insert into mkt_ad_stats (account_id, day, campaign_id, campaign_name, impressions, clicks, cost_krw, conversions, currency)
        values (${a.id}, ${r.day}, ${r.campaign_id}, ${r.campaign_name}, ${r.impressions}, ${r.clicks}, ${r.cost}, ${r.conversions}, ${r.currency})
        on conflict (account_id, day, campaign_id) do update set campaign_name = excluded.campaign_name, impressions = excluded.impressions, clicks = excluded.clicks,
          cost_krw = excluded.cost_krw, conversions = excluded.conversions, currency = excluded.currency, updated_at = now()`;
    }
    // #98 ③ 키워드/소재(캠페인 아래) — 실패해도 캠페인 성과는 그대로(계정 줄에는 표시하지 않고 결과에만)
    let items = 0, itemError: string | null = null;
    const snap: NaverSnap = { groups: [], keywords: [] };
    try {
      const its = a.provider === 'naver' ? await naverItems(a.external_id, sec, days, camps, snap) : a.provider === 'meta' ? await metaItems(a.external_id, sec.token, days) : await googleItems(a.external_id, sec.refresh, days);
      for (const r of its.filter((x) => x.day && x.item_id)) {
        await sql`insert into mkt_ad_items (account_id, day, kind, item_id, item_name, campaign_id, campaign_name, adgroup_name, impressions, clicks, cost_krw, conversions, currency)
          values (${a.id}, ${r.day}, ${r.kind}, ${r.item_id}, ${r.item_name.slice(0, 200)}, ${r.campaign_id}, ${r.campaign_name}, ${r.adgroup_name.slice(0, 200)}, ${r.impressions}, ${r.clicks}, ${r.cost}, ${r.conversions}, ${r.currency})
          on conflict (account_id, day, kind, item_id) do update set item_name = excluded.item_name, campaign_id = excluded.campaign_id, campaign_name = excluded.campaign_name, adgroup_name = excluded.adgroup_name, impressions = excluded.impressions, clicks = excluded.clicks,
            cost_krw = excluded.cost_krw, conversions = excluded.conversions, currency = excluded.currency, updated_at = now()`;
        items++;
      }
    } catch (e: any) { itemError = String(e?.message ?? e).slice(0, 200); }
    // #239 ① 설정값 기록(네이버: 캠페인·광고 그룹·키워드 — 바뀐 날만) — 실패해도 성과 읽기는 그대로
    let settings: number | null = null;
    if (a.provider === 'naver') try { settings = (await (await import('./adSettingsLog')).recordNaverSettings(a, camps, snap)).wrote; } catch (e) { await logError('ads.settings_log', e).catch(() => {}); }
    await sql`update mkt_ad_accounts set status = 'active', last_sync_at = now(), last_ok_at = now(), last_error = null where id = ${a.id}`;
    // 대표 12/13(로컬: 구글 광고 '하이링크' 계정이 11/17부터 신원 확인 미완료로 일시중지인데 '연결됨'으로만 보임): 매체 쪽 계정 상태를 따로 읽음 — 못 읽으면 그대로
    if (a.provider === 'meta') await fixMetaLabel(a, sec).catch(() => {}); // 로컬 12/13: 번호만 보이던 계정 이름 채우기
    const ps = await platformStatusOf(a, sec).catch(() => undefined);
    if (ps !== undefined) await sql`update mkt_ad_accounts set platform_status = ${ps}, platform_status_at = now() where id = ${a.id}`;
    return { id: a.id, rows: rows.length, items, ...(settings !== null ? { settings } : {}), ...(itemError ? { itemError } : {}) };
  } catch (e: any) {
    // 로컬 12/13: 메타는 토큰 검사 결과를 붙여 원인(만료·앱 삭제·권한)을 바로 가림. last_ok_at(마지막 성공)은 그대로 둠
    let diag: string | null = null;
    if (a.provider === 'meta' && !(e instanceof SyntaxError)) { try { diag = await metaTokenCheck(String((a.secret_enc ? JSON.parse(decrypt(a.secret_enc)) : {}).token ?? ''), a.external_id); } catch { diag = null; } }
    const msg = `${String(e?.message ?? e).slice(0, 380)}${diag ? ` | ${diag}` : ''}`;
    await sql`update mkt_ad_accounts set status = 'error', last_sync_at = now(), last_error = ${msg.slice(0, 600)} where id = ${a.id}`;
    return { id: a.id, error: String(e?.message ?? e).slice(0, 200) };
  }
}
/** 매체 쪽 계정 상태: null = 정상 · 'suspended'(정지) · 'closed'(해지) · 'unpaid'(결제 문제) · 'review'(검토 중) · undefined = 못 읽음(그대로 둠).
 *  구글: customer.status(SUSPENDED·CANCELED·CLOSED) · 메타: account_status(2 비활성·3/8/9 결제·7 검토·100/101 해지). 네이버는 읽지 않음 */
export async function platformStatusOf(a: Acc, sec: any): Promise<string | null | undefined> {
  if (a.provider === 'google') {
    const access = await googleAccess(sec.refresh);
    const r: any = await getJson(`${GADS()}/customers/${a.external_id.replace(/-/g, '')}/googleAds:search`, { method: 'POST', headers: gHeaders(access), body: JSON.stringify({ query: 'SELECT customer.status FROM customer LIMIT 1' }) });
    const st = String(r?.results?.[0]?.customer?.status ?? '');
    return !st ? undefined : st === 'ENABLED' ? null : st === 'SUSPENDED' ? 'suspended' : st === 'CANCELED' || st === 'CLOSED' ? 'closed' : undefined;
  }
  if (a.provider === 'meta') {
    const r: any = await getJson(`${GRAPH()}/act_${a.external_id}?${new URLSearchParams({ fields: 'account_status', access_token: String(sec.token ?? '') })}`);
    const n = Number(r?.account_status);
    return !Number.isFinite(n) || !n ? undefined : n === 1 ? null : n === 2 ? 'suspended' : n === 7 ? 'review' : n === 100 || n === 101 ? 'closed' : [3, 8, 9].includes(n) ? 'unpaid' : undefined;
  }
  return undefined;
}
/** 고객 말: 매체 쪽 계정 상태 */
export const PLATFORM_STATUS_LABEL: Record<string, string> = {
  suspended: '계정 정지됨(매체에서 일시중지 — 신원·결제 확인 등) — 매체 광고 화면에서 사유를 확인해 주세요',
  closed: '매체에서 해지된 계정입니다 — 다른 계정을 연결해 주세요',
  unpaid: '결제 문제로 광고가 멈춤 — 매체 광고 화면 › 결제에서 확인해 주세요',
  review: '매체가 계정을 검토 중입니다 — 끝날 때까지 광고가 나가지 않을 수 있습니다',
};
/** Meta 광고 계정 이름: 이름 → (없으면) '이름 없는 광고 계정 · 비즈니스 이름' → '이름 없는 광고 계정' — 끝에 번호.
 *  로컬 12/13 3차: 이름을 안 지은 계정은 Meta 가 이름 칸에 계정 번호를 그대로 줌 — 번호(act_ 포함)와 같은 이름은 이름 없음으로 봄 */
// 우리가 붙인 '이름 없는 …' 기본 이름도 이름 없음으로 봄(다음 읽기 때 메타 이름이 생기면 바뀜)
const realName = (name: unknown, id: string) => { const n = String(name ?? '').trim(); return n && n !== id && n !== `act_${id}` && !n.startsWith('이름 없는 ') ? n : ''; };
export function metaAccName(a: { account_id?: unknown; name?: unknown; business?: { name?: unknown } | null }) {
  const id = String(a.account_id ?? ''); const n = realName(a.name, id); const biz = String(a.business?.name ?? '').trim();
  return n || (biz ? `이름 없는 광고 계정 · ${biz} ${id}` : `이름 없는 광고 계정 ${id}`); // 대표 12/13: 소유를 추측하는 말은 쓰지 않음(대표 비즈니스 계정이었음)
}
/** 이름이 비었거나 번호뿐인 Meta 계정 줄만 이름을 다시 읽어 채움(사람이 바꾼 이름은 그대로) */
async function fixMetaLabel(a: Acc, sec: any) {
  const id = a.external_id;
  const [cur] = await db()<{ label: string }[]>`select label from mkt_ad_accounts where id = ${a.id}`;
  if (!cur || realName(cur.label, id)) return;
  // 로컬 12/13 2차: 다른 비즈니스 소유 계정은 business{name} 을 읽을 권한이 없어 요청 전체가 실패할 수 있음 → 이름만 다시.
  // 이름·비즈니스 이름이 없으면 소유 비즈니스 번호(owner)를 따로 읽고, 다 실패해도 '이름 없는 계정' 표시는 남김
  const tk = String(sec.token ?? '');
  const read = (fields: string) => getJson(`${GRAPH()}/act_${id}?${new URLSearchParams({ fields, access_token: tk })}`).catch(() => null);
  const r: any = (await read('account_id,name,business{name}')) ?? (await read('account_id,name')) ?? {};
  let label = metaAccName({ ...r, account_id: id });
  if (!realName(r.name, id) && !String(r.business?.name ?? '').trim()) {
    const o: any = await read('owner'); const owner = String(o?.owner ?? '').trim();
    if (owner && owner !== id) label = `이름 없는 광고 계정 · 비즈니스 ${owner} ${id}`;
  }
  await db()`update mkt_ad_accounts set label = ${label.slice(0, 60)} where id = ${a.id} and (label in ('', external_id, 'act_' || external_id) or label like '이름 없는 %')`;
}
/** #411: 매체 잔액 읽기 — 네이버 비즈머니(GET /billing/bizmoney), Meta 는 선불 계정이면 결제 수단의 사용 가능 잔액, 아니면 지출 상한(spend_cap)이 있을 때 상한−지출,
 *  구글은 API 로 선불 잔액을 읽을 수 없어 null(직접 입력). 로컬 12/13: 못 읽으면 까닭(reason)을 돌려줘 잔액 줄에 남김 — 조용히 옛 값만 남지 않게 */
export type BalanceRead = { balance: number; currency: string } | { reason: string } | null;
/** Meta 선불 잔액: funding_source_details.display_string(예: "Available Balance (₩150,000 KRW)", "사용 가능한 잔액(₩150,000 KRW)")의 마지막 금액 */
export function metaPrepaidAmount(display: string): number | null {
  const nums = String(display ?? '').match(/\d[\d,]*(?:\.\d+)?/g); if (!nums?.length) return null;
  const v = Number(nums[nums.length - 1].replace(/,/g, '')); return Number.isFinite(v) ? v : null;
}
export async function readBalance(a: Acc): Promise<BalanceRead> {
  const sec = a.secret_enc ? JSON.parse(decrypt(a.secret_enc)) : {};
  if (a.provider === 'naver') {
    const r: any = await naver('/billing/bizmoney', sec, a.external_id);
    const v = Number(r?.bizmoney ?? r?.totalBizmoney ?? r?.balance ?? NaN);
    return Number.isFinite(v) ? { balance: v, currency: 'KRW' } : { reason: '네이버가 비즈머니 값을 주지 않았습니다' };
  }
  if (a.provider === 'meta') {
    const r: any = await getJson(`${GRAPH()}/act_${a.external_id}?${new URLSearchParams({ fields: 'spend_cap,amount_spent,currency,is_prepay_account,funding_source_details', access_token: String(sec.token ?? '') })}`);
    const cur = String(r?.currency ?? 'KRW'); const div = cur === 'KRW' || cur === 'JPY' ? 1 : 100; // Meta 는 소수 통화를 센트 단위로
    const fs = r?.funding_source_details;
    if (r?.is_prepay_account && fs?.display_string) { const v = metaPrepaidAmount(fs.display_string); if (v !== null) return { balance: v, currency: cur }; }
    const cap = Number(r?.spend_cap ?? 0), spent = Number(r?.amount_spent ?? 0);
    if (cap) return { balance: Math.max(0, (cap - spent) / div), currency: cur };
    return { reason: r?.is_prepay_account ? 'Meta 가 선불 잔액을 알려 주지 않았습니다 — 광고 관리자 › 결제에서 확인해 직접 입력해 주세요' : '후불(카드) 계정이고 지출 한도가 없어 Meta 에서 잔액을 읽을 수 없습니다 — 계정 지출 한도를 정하거나 직접 입력해 주세요' };
  }
  return null;
}
/** 회사 광고 계정의 잔액을 읽어 mkt_ad_balances 에 적는다(API 로 읽히는 매체만, 6시간마다) */
export async function syncBalances(tenant: string, force = false) {
  const sql = db();
  const accs = await sql<(Acc & { label: string; last_balance_at: string | null; guard: boolean | null })[]>`select a.id, a.tenant, a.provider, a.external_id, a.secret_enc, a.label, b.checked_at as last_balance_at, b.guard
    from mkt_ad_accounts a left join mkt_ad_balances b on b.account_id = a.id where a.tenant = ${tenant} and a.status <> 'disconnected'`;
  let read = 0; const failed: { label: string; reason: string }[] = [];
  for (const a of accs) {
    if (!force && a.last_balance_at && Date.now() - new Date(a.last_balance_at).getTime() < (a.guard ? 1 : 6) * 3600e3) continue; // 402차 #1028: 끊김 방지를 켠 계정은 1시간마다(나머지는 6시간)
    const r: BalanceRead = await readBalance(a).catch((e: any) => ({ reason: `매체에서 잔액을 읽지 못함 — ${String(e?.message ?? e).slice(0, 160)}` }));
    if (!r) continue;
    if ('reason' in r) { // 로컬 12/13: 못 읽은 까닭을 그 계정의 잔액 줄에 남김(값·확인 시각은 그대로 = '오래된 값')
      await sql`update mkt_ad_balances set note = ${r.reason} where account_id = ${a.id} and source = 'api'`; failed.push({ label: a.label, reason: r.reason }); continue;
    }
    await sql`insert into mkt_ad_balances (tenant, provider, label, account_id, balance_krw, currency, source, checked_at) values (${tenant}, ${a.provider}, ${a.label}, ${a.id}, ${r.balance}, ${r.currency}, 'api', now())
      on conflict (tenant, provider, label) do update set account_id = excluded.account_id, balance_krw = excluded.balance_krw, currency = excluded.currency, source = 'api', checked_at = now(), note = null`;
    read++;
  }
  return { read, failed };
}
/** tick: 오늘(서울) 아직 안 읽은 계정 5개씩 */
export async function adsSyncDue() {
  const due = await db()<Acc[]>`select id, tenant, provider, external_id, secret_enc from mkt_ad_accounts
    where status <> 'disconnected' and (last_sync_at is null or last_sync_at < ((now() at time zone 'Asia/Seoul')::date::timestamp at time zone 'Asia/Seoul')) order by last_sync_at nulls first limit 5`;
  const out = [];
  for (const a of due) out.push(await syncAccount(a));
  return { synced: out.length, errors: out.filter((x) => 'error' in x).length };
}

/**
 * #242 ④ 네이버 캠페인 상태를 오후 3시·저녁 8시(서울) 뒤 한 번씩 더 읽음 — 캠페인 목록 1번 요청(성과·그룹·키워드는 안 읽음), 광고는 바꾸지 않음.
 * 새벽 성과 읽기 때는 하루 예산이 막 풀린 뒤라 늘 '정상'이어서 '예산 소진'(CAMPAIGN_LIMITED_BY_BUDGET)이 기록되지 않던 것.
 * ADS_STATUS: 'off' 끔(시험 서버 기본) · 'any' 시각과 상관없이 정기 실행마다(그 시험만)
 */
export async function adsStatusDue(now = new Date()) {
  const gate = process.env.ADS_STATUS ?? 'on';
  if (gate === 'off') return { skipped: 'off' };
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', hour: 'numeric', hour12: false }).format(now)) % 24;
  const slot = hour >= 20 ? 20 : hour >= 15 ? 15 : null;
  if (gate !== 'any' && slot == null) return { skipped: 'hour' };
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(now);
  const since = gate === 'any' ? now.toISOString() : new Date(`${day}T${String(slot).padStart(2, '0')}:00:00+09:00`).toISOString();
  const due = await db()<Acc[]>`select id, tenant, provider, external_id, secret_enc from mkt_ad_accounts
    where provider = 'naver' and status <> 'disconnected' and (status_read_at is null or status_read_at < ${since}::timestamptz) order by status_read_at nulls first limit 5`;
  let read = 0, errors = 0;
  for (const a of due) {
    try {
      const sec = a.secret_enc ? JSON.parse(decrypt(a.secret_enc)) : {};
      const camps = ((await naver('/ncc/campaigns', sec, a.external_id)) ?? []) as any[];
      await (await import('./adSettingsLog')).recordNaverStatus(a, camps, now); read++;
    } catch (e) {
      errors++; await logError('ads.status_read', e).catch(() => {});
      await db()`update mkt_ad_accounts set status_read_at = now() where id = ${a.id}`; // 실패해도 이 시간대에 다시 붙잡지 않음(다음 시간대·새벽 읽기에서)
    }
  }
  return { read, errors };
}

// ---------------- 화면·API ----------------
function adminOnly(u: SessionUser) { if (!isAdmin(u)) throw forbidden('광고 계정 연결은 관리자가 합니다'); }

/** 대표 10/21 06:30 ①: 월별 보기(기본) — 월 선택·전월 대비·매체/캠페인/브랜드 월 집계. days 는 홈·옛 호출 호환 */
const lastDayOf = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const monthShift = (m: string, k: number) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + k, 1)).toISOString().slice(0, 7); };
export async function adsOverview(u: SessionUser, q: { days?: number; month?: string; brand?: string; provider?: string }) {
  await assertSpace(u, 'marketing');
  const sql = db(); const t = tenantOf(u);
  // 대표 10/20 14:10 ③: 브랜드·매체 필터(없으면 전체), 일 모드에서도 이전 같은 기간 대비, 캠페인 추이(상위 5개 날짜별)
  const brand = /^[0-9a-f-]{36}$/i.test(q.brand ?? '') ? String(q.brand) : q.brand === 'none' ? 'none' : ''; const provider = q.provider && (q.provider in AD_PROVIDERS) ? String(q.provider) : '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q.month ?? '') ? String(q.month) : null;
  const n = [7, 14, 30, 90].includes(Number(q.days)) ? Number(q.days) : 7;
  const today = ymd(new Date());
  const from = month ? `${month}-01` : daysBack(n)[0]; const to = month ? lastDayOf(month) : today;
  const accounts = (await sql<any[]>`select a.id, a.provider, a.external_id, a.label, a.status, a.last_sync_at, a.last_ok_at, a.last_error, a.platform_status, b.name as brand from mkt_ad_accounts a left join mkt_brands b on b.id = a.brand_id
    where a.tenant = ${t} order by a.provider, a.label`).map((a) => ({ ...a, platform_label: a.platform_status ? PLATFORM_STATUS_LABEL[a.platform_status] ?? null : null }));
  // 221차 #531: 브랜드는 캠페인 단위(직접 지정 > 계정 브랜드 > 캠페인 이름) — 여러 브랜드가 같이 쓰는 계정도 브랜드로 나뉨
  const cb = await adCampaignBrands(sql, t); const EB = campBrandExpr(sql);
  const base = (f = from, tt = to) => sql`from mkt_ad_stats s join mkt_ad_accounts a on a.id = s.account_id ${campBrandJoin(sql, cb)} left join mkt_brands b on b.id = ${EB} where a.tenant = ${t} and s.day between ${f}::date and ${tt}::date
    and (${brand} = '' or (${brand} = 'none' and ${EB} is null) or ${EB}::text = ${brand}) and (${provider} = '' or a.provider = ${provider})`;
  const SUM = sql`coalesce(sum(impressions), 0)::float8 impressions, coalesce(sum(clicks), 0)::float8 clicks, coalesce(sum(cost_krw), 0)::float8 cost, coalesce(sum(conversions), 0)::float8 conversions`;
  const [tot] = await sql`select ${SUM} ${base()}`;
  const cbOf = new Map(cb.map((x) => [`${x.account_id}:${x.campaign_id}`, x]));
  const campaigns = (await sql`select a.id as account_id, a.provider, a.label, ${EB} as brand_id, b.name as brand, s.campaign_id, max(s.campaign_name) campaign_name, max(s.currency) currency,
      sum(impressions)::float8 impressions, sum(clicks)::float8 clicks, sum(cost_krw)::float8 cost, sum(conversions)::float8 conversions ${base()}
    group by a.id, a.provider, a.label, e.account_id, e.brand_id, b.name, s.campaign_id order by sum(cost_krw) desc limit 200`)
    .map((c: any) => { const x = cbOf.get(`${c.account_id}:${c.campaign_id}`); return { ...c, brand_source: x?.source ?? (c.brand_id ? 'account' : null), auto_brand_id: x ? x.auto_brand_id : c.brand_id, auto_source: x ? x.auto_source : (c.brand_id ? 'account' : null) }; });
  const daily = await sql`select to_char(s.day, 'YYYY-MM-DD') as day, sum(clicks)::float8 clicks, sum(cost_krw)::float8 cost, sum(conversions)::float8 conversions ${base()} group by s.day order by s.day`;
  const top5 = campaigns.slice(0, 5).map((c: any) => String(c.campaign_id));
  const campaignDaily = top5.length ? await sql`select s.campaign_id, max(s.campaign_name) campaign_name, a.provider, to_char(s.day, 'YYYY-MM-DD') as day, sum(cost_krw)::float8 cost, sum(clicks)::float8 clicks, sum(impressions)::float8 impressions ${base()} and s.campaign_id = any(${top5}) group by s.campaign_id, a.provider, s.day order by s.campaign_id, s.day` : [];
  const byProviderAll = await sql`select a.provider, ${SUM} ${base()} group by a.provider order by sum(cost_krw) desc`;
  // #98 ③ 키워드/소재 표(캠페인 아래 단위, 같은 기간·브랜드·매체 필터, 광고비 순 150개)
  const items = (kind: 'keyword' | 'ad') => sql`select a.provider, a.label, b.name as brand, s.item_id, max(s.item_name) item_name, max(s.campaign_name) campaign_name, max(s.adgroup_name) adgroup_name, max(s.currency) currency,
      sum(impressions)::float8 impressions, sum(clicks)::float8 clicks, sum(cost_krw)::float8 cost, sum(conversions)::float8 conversions
    from mkt_ad_items s join mkt_ad_accounts a on a.id = s.account_id ${campBrandJoin(sql, cb)} left join mkt_brands b on b.id = ${EB} where a.tenant = ${t} and s.kind = ${kind} and s.day between ${from}::date and ${to}::date
      and (${brand} = '' or (${brand} = 'none' and ${EB} is null) or ${EB}::text = ${brand}) and (${provider} = '' or a.provider = ${provider})
    group by a.id, a.provider, a.label, b.name, s.item_id order by sum(cost_krw) desc, sum(clicks) desc limit 150`;
  const keywords = await items('keyword'); const creatives = await items('ad');
  const brandList = await sql`select b.id, b.name, b.color, b.ad_aliases as aliases from mkt_brands b where b.tenant = ${t} order by b.name`;
  // 221차 #531: 브랜드별(전체 화면 카드)·브랜드×매체 표 — 기간 보기에서도
  const byBrand = await sql`select ${EB} as brand_id, coalesce(b.name, '(브랜드 없음)') as brand, ${SUM} ${base()} group by 1, 2 order by sum(cost_krw) desc`;
  const byBrandProvider = await sql`select ${EB} as brand_id, coalesce(b.name, '(브랜드 없음)') as brand, a.provider, ${SUM} ${base()} group by 1, 2, 3 order by sum(cost_krw) desc`;
  const prevFrom = month ? null : daysBack(n * 2)[0]; const prevTo = month ? null : ymd(new Date(Date.parse(`${from}T12:00:00+09:00`) - 864e5));
  const [prevDays] = prevFrom && prevTo ? await sql`select ${SUM} ${base(prevFrom, prevTo)}` : [null];
  const balances = await (await import('./mktRecharge')).balancesView(t);
  const savings = await (await import('./adOps')).agencySavings(t, Number(tot?.cost ?? 0)); // 광고 최적화 1차 ④ 이 기간 광고비 × 대행 수수료율(추정)
  const lowBalanceKrw = (await (await import('./mktAuto')).settingsOf(t)).low_balance_krw ?? (await import('./mktRecharge')).LOW_BALANCE_DEFAULT_KRW; // 322차 #897 잔액 알림 기준
  const common = { accounts, balances, lowBalanceKrw, savings, totals: tot, campaigns, keywords, creatives, daily, campaignDaily, byProvider: byProviderAll, byBrand, byBrandProvider, brands: brandList, filter: { brand, provider }, providers: (Object.keys(AD_PROVIDERS) as AdProvider[]).map((p) => ({ key: p, label: AD_PROVIDERS[p], ready: providerReady(p) })), canEdit: isAdmin(u),
    // 로컬 검수: 콘솔에 등록할 콜백 주소를 화면에 그대로(APP_URL 기준 — 도메인 바꾸면 이 주소도 바뀜)
    callbacks: u.platformAdmin ? { meta: callback('meta'), google: callback('google'), metaPublish: `${appUrl()}/api/marketing/publish/callback/meta` } : null }; // 콘솔 등록 값은 플랫폼 관리자에게만(고객 화면에서 기술 단계 숨김)
  if (!month) return { days: n, from, to, month: null, prev: prevDays, prevFrom, prevTo, ...common };
  const prevM = monthShift(month, -1);
  const [prev] = await sql`select ${SUM} ${base(`${prevM}-01`, lastDayOf(prevM))}`;
  const months = [...new Set([month, ...Array.from({ length: 6 }, (_, i) => monthShift(today.slice(0, 7), -i))])].sort().reverse();
  const [an] = await sql<{ value: any }[]>`select value from app_settings where key = ${`mkt_ads_analysis:${t}:${month}`}`;
  return { days: null, from, to, month, prevMonth: prevM, prev, months, analysis: an?.value ?? null, ...common };
}
export { lastDayOf as adsLastDayOf, monthShift as adsMonthShift };

export const naverInput = z.object({ customerId: z.string().trim().regex(/^\d{3,12}$/, 'CUSTOMER_ID 는 숫자입니다(광고 시스템 › 도구 › API 사용 관리)'), apiKey: z.string().trim().min(10).max(200), secretKey: z.string().trim().min(10).max(200),
  label: z.string().trim().min(1).max(60), brandId: zUuid.nullable().optional() });
export async function connectNaver(u: SessionUser, i: z.infer<typeof naverInput>) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  const s = { apiKey: i.apiKey, secretKey: i.secretKey };
  try { await naver('/ncc/campaigns', s, i.customerId); } catch (e: any) { throw badRequest(`네이버 검색광고 연결 확인 실패 — 라이선스·비밀키·CUSTOMER_ID 를 확인해 주세요 (${String(e.message).slice(0, 120)})`); }
  const [a] = await db()<Acc[]>`insert into mkt_ad_accounts (tenant, provider, external_id, label, brand_id, secret_enc, created_by) values (${tenantOf(u)}, 'naver', ${i.customerId}, ${i.label}, ${i.brandId ?? null}, ${encrypt(JSON.stringify(s))}, ${u.id})
    on conflict (tenant, provider, external_id) do update set label = excluded.label, brand_id = excluded.brand_id, secret_enc = excluded.secret_enc, status = 'active', last_error = null
    returning id, tenant, provider, external_id, secret_enc`;
  await audit(db(), u.id, 'mkt_ads.connect', 'mkt_ad_account', a.id, { provider: 'naver' }).catch(() => {});
  const r = await syncAccount(a);
  return { id: a.id, sync: r };
}

export const accountPatch = z.object({ label: z.string().trim().min(1).max(60).optional(), brandId: zUuid.nullable().optional() });
export async function updateAccount(u: SessionUser, id: string, i: z.infer<typeof accountPatch>) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  if (!z.string().uuid().safeParse(id).success) throw notFound();
  const [a] = await db()`update mkt_ad_accounts set label = coalesce(${i.label ?? null}, label), brand_id = ${i.brandId === undefined ? db()`brand_id` : i.brandId} where id = ${id} and tenant = ${tenantOf(u)} returning id`;
  if (!a) throw notFound();
  return { ok: true };
}
/** 221차 #531: 캠페인 브랜드 직접 지정(관리자) — brandId = 브랜드 / null = 공통(브랜드 없음) / 'auto' = 직접 지정 지우기(계정 브랜드·캠페인 이름으로) */
export const campaignBrandInput = z.object({ accountId: zUuid, campaignId: z.string().trim().min(1).max(200), brandId: z.union([zUuid, z.literal('auto'), z.null()]) });
export async function setCampaignBrand(u: SessionUser, i: z.infer<typeof campaignBrandInput>) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  const sql = db(); const t = tenantOf(u);
  const [c] = await sql`select 1 from mkt_ad_stats s join mkt_ad_accounts a on a.id = s.account_id where a.tenant = ${t} and s.account_id = ${i.accountId} and s.campaign_id = ${i.campaignId} limit 1`;
  if (!c) throw notFound('캠페인을 찾을 수 없습니다');
  if (i.brandId && i.brandId !== 'auto' && !(await sql`select 1 from mkt_brands where id = ${i.brandId} and tenant = ${t}`).length) throw notFound('브랜드를 찾을 수 없습니다');
  if (i.brandId === 'auto') await sql`delete from mkt_ad_campaign_brands where account_id = ${i.accountId} and campaign_id = ${i.campaignId}`;
  else await sql`insert into mkt_ad_campaign_brands (account_id, campaign_id, brand_id, set_by) values (${i.accountId}, ${i.campaignId}, ${i.brandId}, ${u.id})
    on conflict (account_id, campaign_id) do update set brand_id = excluded.brand_id, set_by = excluded.set_by, set_at = now()`;
  await audit(sql, u.id, 'mkt_ads.campaign_brand', 'mkt_ad_account', i.accountId, { campaignId: i.campaignId, brandId: i.brandId }).catch(() => {});
  const x = (await adCampaignBrands(sql, t)).find((r) => r.account_id === i.accountId && r.campaign_id === i.campaignId);
  return { brandId: x?.brand_id ?? null, source: x?.source ?? null };
}
/** 221차 #531: 브랜드마다 캠페인 이름에서 찾는 낱말(관리자) — 브랜드 이름은 늘 찾음, 여기는 더 찾을 낱말(예: HILINK·하이링크SA) */
export const brandAliasesInput = z.object({ brandId: zUuid, aliases: z.array(z.string().trim().min(2, '찾는 낱말은 2자 이상입니다').max(30, '찾는 낱말은 30자까지입니다')).max(12, '찾는 낱말은 12개까지입니다') });
export async function setBrandAliases(u: SessionUser, i: z.infer<typeof brandAliasesInput>) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  const seen = new Set<string>(); const aliases = i.aliases.filter((x) => { const k = x.toLowerCase().replace(/\s+/g, ''); return !seen.has(k) && !!seen.add(k); }); // 대소문자·띄어쓰기만 다르면 처음 것 하나
  const [b] = await db()<{ id: string; ad_aliases: string[] }[]>`update mkt_brands set ad_aliases = ${aliases}::text[] where id = ${i.brandId} and tenant = ${tenantOf(u)} returning id, ad_aliases`;
  if (!b) throw notFound('브랜드를 찾을 수 없습니다');
  await audit(db(), u.id, 'mkt_ads.brand_aliases', 'mkt_brand', b.id, { aliases }).catch(() => {});
  return { id: b.id, aliases: b.ad_aliases };
}
/** 연결 끊기: 비밀값 지우고 모은 성과도 함께 지움 */
export async function removeAccount(u: SessionUser, id: string) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  if (!z.string().uuid().safeParse(id).success) throw notFound();
  const [a] = await db()`delete from mkt_ad_accounts where id = ${id} and tenant = ${tenantOf(u)} returning id, provider`;
  if (!a) throw notFound();
  await audit(db(), u.id, 'mkt_ads.disconnect', 'mkt_ad_account', id, { provider: a.provider }).catch(() => {});
  return { ok: true };
}
export async function syncNow(u: SessionUser) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  const accs = await db()<Acc[]>`select id, tenant, provider, external_id, secret_enc from mkt_ad_accounts where tenant = ${tenantOf(u)} and status <> 'disconnected' order by last_sync_at nulls first limit 10`;
  const out = [];
  for (const a of accs) {
    // 로컬 12/13 3차: 성과 읽기가 실패하는 계정도 이름은 채움(syncAccount 안의 채우기는 성공한 뒤에만 돎)
    if (a.provider === 'meta' && a.secret_enc) await fixMetaLabel(a, JSON.parse(decrypt(a.secret_enc))).catch(() => {});
    out.push(await syncAccount(a));
  }
  // 로컬 12/13: [다시 불러오기]가 성과만 읽고 잔액은 6시간 주기라 '오래된 값'이 그대로였음 — 누르면 잔액도 지금 읽음
  const balances = await syncBalances(tenantOf(u), true).catch((e: any) => ({ read: 0, failed: [{ label: '', reason: String(e?.message ?? e).slice(0, 160) }] }));
  return { results: out, balances };
}

// ---------------- OAuth(Meta·Google) ----------------
/** #494 메타 광고 자동 세팅(캠페인 만들기)은 ads_management + 페이지 광고 권한까지 — [광고 만들기 권한으로 다시 연결](manage=1)에서만 요청 */
export const META_ADS_MANAGE_SCOPES = ['ads_read', 'ads_management', 'pages_show_list', 'pages_read_engagement', 'pages_manage_ads'];
export async function oauthStart(u: SessionUser, p: string, opts: { manage?: boolean } = {}) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  if (p !== 'meta' && p !== 'google') throw notFound();
  if (!providerReady(p)) throw new HttpError(409, 'ads_not_ready', `${AD_PROVIDERS[p]} 연결은 아직 준비 중입니다(워크인 앱 등록·심사 대기)`);
  const state = newToken(24);
  await db()`insert into mkt_ad_oauth_states (state, user_id, tenant, provider) values (${state}, ${u.id}, ${tenantOf(u)}, ${p})`;
  if (p === 'meta') return `${FB_DIALOG()}?${new URLSearchParams({ client_id: process.env.META_APP_ID!, redirect_uri: callback('meta'), state, scope: opts.manage ? META_ADS_MANAGE_SCOPES.join(',') : 'ads_read', response_type: 'code' })}`;
  return `${G_AUTH()}?${new URLSearchParams({ client_id: process.env.GOOGLE_ADS_CLIENT_ID!, redirect_uri: callback('google'), state, response_type: 'code', scope: 'https://www.googleapis.com/auth/adwords', access_type: 'offline', prompt: 'consent' })}`;
}

/** 콜백: 코드 → 토큰 → 접근 가능한 광고 계정 모두 등록(라벨은 계정 이름, 나중에 바꿀 수 있음) */
export async function oauthCallback(u: SessionUser, p: string, code: string, state: string) {
  if (p !== 'meta' && p !== 'google') throw notFound();
  const sql = db();
  const [st] = await sql`delete from mkt_ad_oauth_states where state = ${state} and created_at > now() - interval '15 minutes' returning user_id, tenant, provider`;
  if (!st || st.user_id !== u.id || st.provider !== p || st.tenant !== tenantOf(u)) throw badRequest('연결 요청이 만료됐습니다. 다시 시도해 주세요');
  await assertSpace(u, 'marketing'); adminOnly(u);
  const found: { id: string; name: string; secret: object }[] = [];
  try {
    if (p === 'meta') {
      const short = await getJson(`${GRAPH()}/oauth/access_token?${new URLSearchParams({ client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET!, redirect_uri: callback('meta'), code })}`);
      const long = await getJson(`${GRAPH()}/oauth/access_token?${new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET!, fb_exchange_token: short.access_token })}`);
      const token = String(long.access_token ?? short.access_token);
      // 로컬 12/13 2차: 광고 읽기(ads_read)를 빼고 허락하면 저장된 토큰을 덮어쓰지 않고 연결하지 않음(덮어쓰면 기존 계정도 읽기 실패)
      const perms = await getJson(`${GRAPH()}/me/permissions?${new URLSearchParams({ access_token: token })}`);
      const granted = new Set((perms?.data ?? []).filter((x: any) => x?.status === 'granted').map((x: any) => String(x.permission)));
      if (!granted.has('ads_read')) throw badRequest('광고 읽기 권한(ads_read)을 허락하지 않아 연결하지 않았습니다 — 다시 연결하면서 광고 계정을 고르고 광고 읽기까지 허락해 주세요(기존 연결은 그대로)');
      // 로컬 12/13: 이름이 빈 계정(개인 광고 계정 등)은 번호만 보였음 — 소유 비즈니스 이름을 붙이고, 그것도 없으면 '이름 없는 계정'
      const list = (fields: string) => getJson(`${GRAPH()}/me/adaccounts?${new URLSearchParams({ fields, limit: '50', access_token: token })}`);
      const accs = await list('account_id,name,business{name}').catch(() => list('account_id,name')); // 비즈니스 이름을 못 읽는 계정이 섞여도 연결은 되게
      for (const a of accs?.data ?? []) found.push({ id: String(a.account_id), name: metaAccName(a), secret: { token } });
    } else {
      const tok = await getJson(G_TOKEN(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callback('google'), client_id: process.env.GOOGLE_ADS_CLIENT_ID!, client_secret: process.env.GOOGLE_ADS_CLIENT_SECRET! }) });
      if (!tok.refresh_token) throw badRequest('Google 에서 갱신 토큰을 받지 못했습니다. 다시 연결해 주세요');
      const list = await gadsList(String(tok.access_token));
      for (const rn of list?.resourceNames ?? []) { const id = String(rn).split('/')[1]; if (id) found.push({ id, name: `Google Ads ${id.replace(/(\d{3})(\d{3})(\d+)/, '$1-$2-$3')}`, secret: { refresh: tok.refresh_token } }); }
    }
  } catch (e) { await logError('mkt-ads-oauth', e, { provider: p }).catch(() => {}); throw e instanceof HttpError ? e : badRequest('연결에 실패했습니다'); }
  if (!found.length) throw badRequest('이 계정으로 볼 수 있는 광고 계정이 없습니다');
  const ids: string[] = [];
  for (const f of found.slice(0, 30)) {
    const [a] = await sql<Acc[]>`insert into mkt_ad_accounts (tenant, provider, external_id, label, secret_enc, created_by) values (${tenantOf(u)}, ${p}, ${f.id}, ${f.name.slice(0, 60)}, ${encrypt(JSON.stringify(f.secret))}, ${u.id})
      on conflict (tenant, provider, external_id) do update set secret_enc = excluded.secret_enc, status = 'active', last_error = null,
        label = case when mkt_ad_accounts.label in ('', mkt_ad_accounts.external_id) then excluded.label else mkt_ad_accounts.label end returning id, tenant, provider, external_id, secret_enc`;
    ids.push(a.id);
    await syncAccount(a);
  }
  await audit(db(), u.id, 'mkt_ads.connect', 'mkt_ad_account', null, { provider: p, count: ids.length }).catch(() => {});
  return { count: ids.length };
}
