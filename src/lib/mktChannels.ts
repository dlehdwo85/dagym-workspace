import { z } from 'zod';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { db } from './db';
import { isAdmin } from './access';
import { assertSpace } from './spaces';
import { HttpError, badRequest, forbidden, notFound } from './errors';
import { encrypt, newToken, sha256 } from './crypto';
import { audit, logError } from './log';
import { appUrl } from './mail';
import { zUuid } from './api';
import { tenantOf, type SessionUser } from './types';
import { seesInternals } from './customerScope';
import { metaDialog, metaGraph } from './metaGraph';
import { META_LEAD_SCOPES, enableLeadPage, hasLeadScopes } from './metaLeads';

/**
 * 상용화 ⑤-2 게시 채널(대표 결정 10/19: 구독형 통합 게시 API 미사용 → 모든 채널 직접 연동).
 * - 고객 화면은 채널마다 [연결] 하나. 기술 단계(앱 ID·콜백·권한 이름)는 플랫폼 관리자에게만.
 * - 심사 통과 전(출시 10/27 포함)에는 연결과 상관없이 인스타·페이스북·스레드도 '게시 도우미'(복사·내려받기·앱 열기 → [게시 확인])로 운영.
 *   서버 자동 게시는 META_PUBLISH_LIVE=1(앱 심사 통과) 이후 별도 단계에서 켠다.
 * - Meta(페이스북 페이지·인스타 비즈니스): META_APP_ID/SECRET 이 들어오면 [연결]이 열림. 연결 때 점검(관리자 여부·인스타 연결·계정 유형)을 함께 저장.
 * - 토큰은 암호화해서만 저장, 화면·API 응답에 내보내지 않음. 연결 끊기 = 행 삭제(토큰 즉시 삭제). Meta 데이터 삭제 콜백도 같은 처리.
 */
export type ChannelKey = 'instagram' | 'facebook' | 'threads' | 'youtube' | 'tiktok' | 'x' | 'linkedin' | 'pinterest' | 'naver_blog' | 'kakao_channel' | 'naver_place';
type Kind = 'meta' | 'threads' | 'google' | 'tiktok' | 'later' | 'helper';
export const PUBLISH_CHANNELS: { key: ChannelKey; label: string; kind: Kind; providers: string[]; note: string; on: boolean }[] = [
  { key: 'instagram', label: '인스타그램', kind: 'meta', providers: ['meta_ig'], note: '비즈니스·크리에이터 계정 + 페이스북 페이지 연결 필요', on: true },
  { key: 'facebook', label: '페이스북 페이지', kind: 'meta', providers: ['meta_fb'], note: '페이지 관리자 권한 필요', on: true },
  { key: 'threads', label: '스레드', kind: 'threads', providers: ['meta_threads'], note: '인스타그램 계정으로 쓰는 스레드(별도 [연결])', on: false },
  { key: 'youtube', label: '유튜브', kind: 'google', providers: ['youtube'], note: '쇼츠·영상 업로드(Google 계정)', on: false },
  { key: 'tiktok', label: '틱톡', kind: 'tiktok', providers: ['tiktok'], note: '감사 통과 전에는 비공개로만 올라감', on: false },
  { key: 'x', label: 'X(트위터)', kind: 'later', providers: [], note: '준비 중', on: false },
  { key: 'linkedin', label: '링크드인', kind: 'later', providers: [], note: '준비 중', on: false },
  { key: 'pinterest', label: '핀터레스트', kind: 'later', providers: [], note: '준비 중', on: false },
  { key: 'naver_blog', label: '네이버 블로그', kind: 'helper', providers: [], note: '공식 쓰기 API 없음 — 게시 도우미로 직접 발행', on: true },
  { key: 'kakao_channel', label: '카카오톡 채널', kind: 'helper', providers: [], note: '채널 관리자센터에서 직접 소식 작성', on: false },
  { key: 'naver_place', label: '네이버 플레이스', kind: 'helper', providers: [], note: '스마트플레이스에서 직접 소식 작성', on: false },
];
const T = () => process.env.ADS_TEST_BASE?.replace(/\/$/, '');
const GRAPH = metaGraph; // 버전은 metaGraph.ts 한곳
const FB_DIALOG = metaDialog;
// 페이지 목록·인스타 연결 확인·게시에 필요한 권한(제출 직전 Meta 문서로 다시 확인 — MKT_PUBLISHING_DESIGN.md)
export const META_PUBLISH_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish', 'business_management'];
const metaReady = () => !!(process.env.META_APP_ID && process.env.META_APP_SECRET);
// 대표 10/20 22:30 ② M1: 스레드(Threads API 앱)·유튜브(로그인용과 다른 Google 클라이언트, youtube.upload) 연결 — env 가 들어오면 [연결] 열림. 틱톡은 다음 단계
const threadsReady = () => !!(process.env.THREADS_APP_ID && process.env.THREADS_APP_SECRET);
const ytReady = () => !!(process.env.YT_CLIENT_ID && process.env.YT_CLIENT_SECRET);
const kindReady = (k: Kind) => (k === 'meta' ? metaReady() : k === 'threads' ? threadsReady() : k === 'google' ? ytReady() : false);
const THREADS_SCOPES = ['threads_basic', 'threads_content_publish'];
const YT_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
const THREADS_API = () => (T() ? `${T()}/threads` : 'https://graph.threads.net');
const THREADS_AUTH = () => (T() ? `${T()}/threadsauth` : 'https://threads.net/oauth/authorize');
const GOOGLE_AUTH = () => (T() ? `${T()}/goauth/auth` : 'https://accounts.google.com/o/oauth2/v2/auth');
const GOOGLE_TOKEN = () => (T() ? `${T()}/goauth/token` : 'https://oauth2.googleapis.com/token');
const YT_API = () => (T() ? `${T()}/yt` : 'https://www.googleapis.com/youtube/v3');
const metaLive = () => process.env.META_PUBLISH_LIVE === '1';
// Meta 앱이 개발 모드면 앱 역할(개발자·테스터)에 등록된 Facebook 계정만 연결됨 — 라이브 전환 후 META_APP_LIVE_MODE=1
const metaDevMode = () => process.env.META_APP_LIVE_MODE !== '1';
const callback = (p = 'meta') => `${appUrl()}/api/marketing/publish/callback/${p}`;
function adminOnly(u: SessionUser) { if (!isAdmin(u)) throw forbidden('게시 채널 연결은 관리자가 합니다'); }

async function getJson(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  let j: any = null; try { j = JSON.parse(text); } catch { /* JSON 아님 */ }
  if (!r.ok) {
    const path = (() => { try { const x = new URL(url); return `${x.host}${x.pathname}`; } catch { return ''; } })();
    throw new HttpError(502, 'publish_upstream', `Meta API 오류 ${r.status} ${path} ${String(j?.error?.message ?? '').slice(0, 200)}`.trim());
  }
  return j;
}

/** 게시 채널 목록 + 회사 설정(켜기/끄기) + 연결된 계정(토큰 제외) + 연결 점검 결과 */
export async function listChannels(u: SessionUser) {
  await assertSpace(u, 'marketing');
  const sql = db(); const t = tenantOf(u);
  const sets = new Map((await sql<{ channel: string; enabled: boolean }[]>`select channel, enabled from mkt_channel_settings where tenant = ${t}`).map((r) => [r.channel, r.enabled]));
  const accs = await sql<any[]>`select a.id, a.provider, a.external_id, a.label, a.status, a.last_error, a.info, a.created_at, a.brand_id, a.shared, a.scopes, b.name as brand,
      lp.enabled as lead_on, lp.subscribed_at as lead_sub, lp.webhook_at as lead_webhook, lp.last_error as lead_error
    from mkt_publish_accounts a left join mkt_brands b on b.id = a.brand_id left join mkt_lead_pages lp on lp.account_id = a.id where a.tenant = ${t} and a.status <> 'disconnected' order by a.created_at`;
  const admin = isAdmin(u);
  return {
    canEdit: admin,
    metaDevMode: metaReady() && metaDevMode(),
    channels: PUBLISH_CHANNELS.map((c) => {
      const accounts = accs.filter((a) => c.providers.includes(a.provider)).map((a) => ({ id: a.id, provider: a.provider, label: a.label, status: a.status, lastError: a.last_error, warnings: (a.info?.warnings ?? []) as string[], brandId: a.brand_id as string | null, brand: a.brand as string | null, shared: !!a.shared,
        // 광고 2차 ①: 페이스북 페이지의 리드 광고 받기 상태(권한·켜짐·앱 설치·웹후크 마지막 수신)
        leads: a.provider === 'meta_fb' ? { scopes: hasLeadScopes(a.scopes), on: !!a.lead_on, subscribed: !!a.lead_sub, webhookAt: (a.lead_webhook ?? null) as string | null, error: (a.lead_error ?? null) as string | null } : null }));
      // 운영 방식: 도우미(사람이 올리고 [게시 확인]) / 자동(심사 통과 + 연결됨)
      const mode = ['meta', 'threads', 'google'].includes(c.kind) && accounts.length ? 'auto' : c.kind === 'later' ? 'later' : 'helper'; // M1: 연결되면 서버 게시(개발 모드 앱은 앱 역할 계정만)
      // 대표 12/13: 상태 뱃지 3가지 — 자동 게시 / 게시 도우미(사람이 올림) / 플랫폼 준비 중(켜면 도우미로 운영 · 준비가 끝나면 [연결]이 열림)
      const ready = kindReady(c.kind);
      const badge: 'auto' | 'helper' | 'pending' = mode === 'auto' ? 'auto' : c.kind === 'helper' || ready ? 'helper' : 'pending';
      const hint = badge === 'auto' ? '연결한 계정으로 워크인이 게시합니다' : badge === 'pending' ? (c.kind === 'later' ? '준비 중 — 켜 두면 열리는 대로 알려 드립니다' : '플랫폼 준비 중 — 켜면 게시 도우미(글 복사·사진 내려받기·앱 열기)로 운영하고, 준비가 끝나면 [연결]이 열립니다')
        : c.kind === 'helper' ? '공식 게시 연동이 없는 채널 — 게시 도우미로 직접 올리고 [게시 확인]' : '[연결]하면 자동 게시 — 연결 전에는 게시 도우미로 올립니다';
      return { key: c.key, label: c.label, note: c.note, kind: c.kind, enabled: sets.get(c.key) ?? c.on, connectable: c.kind !== 'helper' && c.kind !== 'later', ready, mode, badge, hint, accounts };
    }),
    // 기술 정보는 플랫폼 관리자(슈퍼 계정)에게만 — 고객 화면에는 숨김
    links: (await sql<{ brand_id: string; channel: string; url: string }[]>`select brand_id, channel, url from mkt_channel_links where tenant = ${t} order by channel`).map((r) => ({ brandId: r.brand_id, channel: r.channel, url: r.url })),
    tech: u.platformAdmin ? { platform: platformReadiness(), metaCallback: callback(), metaAdsCallback: `${appUrl()}/api/marketing/ads/callback/meta`, metaDeletion: `${appUrl()}/api/marketing/publish/meta/data-deletion`, metaScopes: META_PUBLISH_SCOPES, metaReady: metaReady(), metaLive: metaLive(),
      metaWebhook: `${appUrl()}/api/marketing/meta/webhook`, metaWebhookToken: !!process.env.META_WEBHOOK_VERIFY_TOKEN, leadScopes: META_LEAD_SCOPES } : null,
  };
}

/** 대표 12/13 ③ 플랫폼 관리자(슈퍼 계정): 채널별 플랫폼 준비 상태 — 환경 값 있음/없음(값은 안 보임)·라이브·콜백 주소. 고객 화면에는 없음 */
export function platformReadiness() {
  const has = (k: string) => !!process.env[k];
  const env = (...ks: string[]) => ks.map((k) => ({ name: k, set: has(k) }));
  return [
    { key: 'meta', label: '인스타그램·페이스북(Meta)', env: env('META_APP_ID', 'META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN'), live: !metaDevMode(), publishLive: metaLive(), callback: callback(),
      next: !metaReady() ? 'Meta 앱 ID·시크릿 넣기' : metaDevMode() ? '앱 심사 → 라이브 모드(META_APP_LIVE_MODE=1) — 지금은 앱 역할 계정만 연결' : !metaLive() ? '게시 권한 심사 통과 뒤 META_PUBLISH_LIVE=1' : '준비 끝' },
    { key: 'threads', label: '스레드', env: env('THREADS_APP_ID', 'THREADS_APP_SECRET'), live: threadsReady(), publishLive: threadsReady(), callback: callback('threads'),
      next: threadsReady() ? '준비 끝(앱 심사 상태는 Meta 대시보드에서 확인)' : 'Meta 앱에 Threads 제품 추가·심사(threads_basic·threads_content_publish) → 열쇠 값 넣기' },
    { key: 'youtube', label: '유튜브', env: env('YT_CLIENT_ID', 'YT_CLIENT_SECRET'), live: ytReady(), publishLive: ytReady(), callback: callback('youtube'),
      next: ytReady() ? '준비 끝(동의 화면 검증 상태는 Google Cloud 에서 확인)' : 'Google Cloud 업로드용 OAuth 클라이언트(youtube.upload)·동의 화면 검증 → 열쇠 값 넣기' },
    { key: 'tiktok', label: '틱톡', env: env('TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'), live: false, publishLive: false, callback: callback('tiktok'), next: '게시 코드 없음 — 앱 감사(Content Posting API) 뒤 개발' },
    { key: 'ads_google', label: 'Google Ads(성과 읽기)', env: env('GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_DEVELOPER_TOKEN'), live: has('GOOGLE_ADS_DEVELOPER_TOKEN'), publishLive: false, callback: `${appUrl()}/api/marketing/ads/callback/google`, next: '개발자 토큰 기본 접근 승인 확인' },
    { key: 'ads_meta', label: 'Meta 광고(성과 읽기)', env: env('META_APP_ID', 'META_APP_SECRET'), live: !metaDevMode(), publishLive: false, callback: `${appUrl()}/api/marketing/ads/callback/meta`, next: metaDevMode() ? 'ads_read 고급 접근 심사 → 라이브 모드' : '준비 끝' },
  ];
}

/** 대표 12/13 ② 게시 도우미 채널의 브랜드별 주소 — 고객이 입력. [채널 열기]·[게시 확인] 주소 검사에 씀 */
export const HELPER_LINK_CHANNELS = ['naver_blog', 'kakao_channel', 'naver_place'] as const;
export type HelperLinkChannel = typeof HELPER_LINK_CHANNELS[number];
const LINK_RULE: Record<HelperLinkChannel, { host: RegExp; example: string }> = {
  naver_blog: { host: /^(m\.)?blog\.naver\.com$/, example: 'https://blog.naver.com/아이디' },
  kakao_channel: { host: /^pf\.kakao\.com$/, example: 'https://pf.kakao.com/_xxxxx' },
  naver_place: { host: /^(m\.)?(place|map)\.naver\.com$|^naver\.me$|^(m\.)?pcmap\.place\.naver\.com$/, example: 'https://m.place.naver.com/place/1234567 또는 업체 번호' },
};
/** 주소 다듬기 — 그 채널 주소가 아니면 쉬운 말로 400. 네이버 플레이스는 업체 번호(숫자)만 넣어도 됨 */
export function normalizeLink(channel: HelperLinkChannel, raw: string): string {
  const v = raw.trim();
  if (channel === 'naver_place' && /^\d{5,12}$/.test(v)) return `https://m.place.naver.com/place/${v}`;
  let x: URL; try { x = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`); } catch { throw badRequest(`주소 형식이 아닙니다 — 예: ${LINK_RULE[channel].example}`); }
  if (!LINK_RULE[channel].host.test(x.hostname.toLowerCase())) throw badRequest(`${PUBLISH_CHANNELS.find((c) => c.key === channel)!.label} 주소가 아닙니다 — 예: ${LINK_RULE[channel].example}`);
  if (channel === 'naver_blog' && !linkKey(channel, x.toString())) throw badRequest('블로그 아이디가 들어간 주소를 넣어 주세요 — 예: https://blog.naver.com/아이디');
  if (channel === 'kakao_channel' && !linkKey(channel, x.toString())) throw badRequest('채널 주소(pf.kakao.com/_로 시작)를 넣어 주세요');
  x.hash = ''; return x.toString().replace(/\/$/, '');
}
/** 같은 채널인지 가리는 열쇠 — 블로그 아이디 · 카카오 채널 _id · 플레이스 업체 번호(없으면 null) */
export function linkKey(channel: string, url: string): string | null {
  let x: URL; try { x = new URL(url); } catch { return null; }
  const seg = x.pathname.split('/').filter(Boolean);
  if (channel === 'naver_blog') return (x.searchParams.get('blogId') ?? (seg[0] && !/\.naver$/i.test(seg[0]) ? seg[0] : null))?.toLowerCase() ?? null;
  if (channel === 'kakao_channel') return seg[0]?.startsWith('_') ? seg[0] : null;
  if (channel === 'naver_place') return x.pathname.match(/\/(\d{5,12})(?:\/|$)/)?.[1] ?? x.searchParams.get('id') ?? null;
  return null;
}
export async function listChannelLinks(u: SessionUser) {
  await assertSpace(u, 'marketing');
  return { links: (await db()<{ brand_id: string; channel: string; url: string }[]>`select brand_id, channel, url from mkt_channel_links where tenant = ${tenantOf(u)} order by channel`).map((r) => ({ brandId: r.brand_id, channel: r.channel, url: r.url })) };
}
export const linkInput = z.object({ brandId: zUuid, channel: z.enum(HELPER_LINK_CHANNELS), url: z.string().trim().max(300).nullable() });
export async function setChannelLink(u: SessionUser, i: z.infer<typeof linkInput>) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  const sql = db(); const t = tenantOf(u);
  const [b] = await sql`select id from mkt_brands where id = ${i.brandId} and tenant = ${t}`;
  if (!b) throw notFound('브랜드를 찾을 수 없습니다'); // 다른 회사 브랜드는 404
  if (!i.url) { await sql`delete from mkt_channel_links where brand_id = ${i.brandId} and channel = ${i.channel} and tenant = ${t}`; return { ok: true, url: null }; }
  const url = normalizeLink(i.channel, i.url);
  await sql`insert into mkt_channel_links (brand_id, channel, tenant, url, updated_by) values (${i.brandId}, ${i.channel}, ${t}, ${url}, ${u.id})
    on conflict (brand_id, channel) do update set url = excluded.url, updated_by = excluded.updated_by, updated_at = now()`;
  await audit(sql, u.id, 'mkt.channel_link', 'mkt_brand', i.brandId, { channel: i.channel }).catch(() => {});
  return { ok: true, url };
}
/** 게시 확인 주소 검사: 그 브랜드에 저장한 채널 주소가 있으면 같은 블로그·채널·업체인지 — 아니면 쉬운 말 */
export async function checkPublishedUrl(tenant: string, c: { brand_id: string | null; channel: string }, url: string) {
  const channel = c.channel === 'blog' ? 'naver_blog' : c.channel === 'naver_place' ? 'naver_place' : c.channel === 'kakao_channel' ? 'kakao_channel' : null;
  if (!channel || !c.brand_id) return;
  const [l] = await db()<{ url: string }[]>`select url from mkt_channel_links where brand_id = ${c.brand_id} and channel = ${channel} and tenant = ${tenant}`;
  if (!l) return;
  const want = linkKey(channel, l.url), got = linkKey(channel, url);
  const host = (s: string) => { try { return new URL(s).hostname.replace(/^m\./, ''); } catch { return ''; } };
  const label = PUBLISH_CHANNELS.find((x) => x.key === channel)!.label;
  if (want ? want !== got : host(l.url) !== host(url)) throw badRequest(`이 브랜드에 저장한 ${label}(${l.url})의 글 주소가 아닙니다 — 그곳에 올린 글 주소를 붙여 넣어 주세요(주소가 바뀌었으면 연결 계정에서 고쳐 주세요)`);
}

export const channelToggle = z.object({ channel: z.enum(PUBLISH_CHANNELS.map((c) => c.key) as [ChannelKey, ...ChannelKey[]]), enabled: z.boolean() });
export async function setChannel(u: SessionUser, i: z.infer<typeof channelToggle>) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  await db()`insert into mkt_channel_settings (tenant, channel, enabled, updated_by) values (${tenantOf(u)}, ${i.channel}, ${i.enabled}, ${u.id})
    on conflict (tenant, channel) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now()`;
  return { ok: true };
}

/** [연결] 시작 — 지금은 Meta(페이스북 페이지 + 인스타 비즈니스 한 번에)만. 앱 ID 가 없으면 409 + 쉬운 안내.
 * leads = 광고 2차 ① [리드 광고 받기]: 게시 권한 + 리드 권한(leads_retrieval 등)을 함께 묻고, 콜백에서 페이지에 앱 설치(leadgen) */
export async function publishConnectStart(u: SessionUser, provider: string, opts: { leads?: boolean } = {}) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  if (!['meta', 'threads', 'youtube'].includes(provider)) throw notFound();
  const state = newToken(24);
  if (provider === 'threads') {
    if (!threadsReady()) throw new HttpError(409, 'publish_not_ready', '스레드 연결은 곧 열립니다(Threads 앱 심사). 그동안은 게시 도우미로 올려 주세요');
    await db()`insert into mkt_ad_oauth_states (state, user_id, tenant, provider) values (${state}, ${u.id}, ${tenantOf(u)}, 'threads_publish')`;
    return `${THREADS_AUTH()}?${new URLSearchParams({ client_id: process.env.THREADS_APP_ID!, redirect_uri: callback('threads'), state, scope: THREADS_SCOPES.join(','), response_type: 'code' })}`;
  }
  if (provider === 'youtube') {
    if (!ytReady()) throw new HttpError(409, 'publish_not_ready', '유튜브 연결은 곧 열립니다(Google 동의 화면 검증). 그동안은 게시 도우미로 올려 주세요');
    await db()`insert into mkt_ad_oauth_states (state, user_id, tenant, provider) values (${state}, ${u.id}, ${tenantOf(u)}, 'youtube_publish')`;
    return `${GOOGLE_AUTH()}?${new URLSearchParams({ client_id: process.env.YT_CLIENT_ID!, redirect_uri: callback('youtube'), state, scope: YT_SCOPES.join(' '), response_type: 'code', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' })}`;
  }
  if (!metaReady()) throw new HttpError(409, 'publish_not_ready', '인스타그램·페이스북 연결은 곧 열립니다. 그동안은 게시 도우미로 올려 주세요');
  await db()`insert into mkt_ad_oauth_states (state, user_id, tenant, provider) values (${state}, ${u.id}, ${tenantOf(u)}, ${opts.leads ? 'meta_leads' : 'meta_publish'})`;
  return `${FB_DIALOG()}?${new URLSearchParams({ client_id: process.env.META_APP_ID!, redirect_uri: callback(), state, scope: [...META_PUBLISH_SCOPES, ...(opts.leads ? META_LEAD_SCOPES : [])].join(','), response_type: 'code' })}`;
}

const META_HINT = {
  notAdmin: '이 페이지의 관리자 권한이 없습니다 — 페이지 설정 › 페이지 액세스에서 관리자(전체 권한)로 추가된 계정으로 다시 연결해 주세요',
  noIg: '이 페이지에 연결된 인스타그램 비즈니스 계정이 없습니다 — 인스타그램 앱 › 설정 › 계정 유형을 비즈니스(또는 크리에이터)로 바꾸고, 페이스북 페이지와 연결한 뒤 다시 [연결]을 눌러 주세요',
  noPages: '관리하는 페이스북 페이지가 없습니다 — 인스타그램 게시에도 페이스북 페이지가 필요합니다. 페이지를 만들거나 관리자로 추가된 계정으로 연결해 주세요',
  missingScope: '연결 화면에서 일부 권한을 끄셨습니다 — 다시 [연결]을 눌러 모든 항목을 허용해 주세요',
  missingLeadScope: '리드 광고 권한 일부를 허용하지 않았습니다 — [리드 광고 받기]를 다시 눌러 모든 항목을 허용해 주세요',
};

/** 콜백: 코드 → 사용자 토큰(장기) → 관리하는 페이지(+ 연결된 인스타) 등록. 안 된 항목은 쉬운 안내로 warnings 에 */
export async function publishConnectCallback(u: SessionUser, provider: string, code: string, state: string) {
  if (provider === 'threads' || provider === 'youtube') return connectCallbackOther(u, provider, code, state);
  if (provider !== 'meta') throw notFound();
  const sql = db();
  const [st] = await sql`delete from mkt_ad_oauth_states where state = ${state} and created_at > now() - interval '15 minutes' returning user_id, tenant, provider`;
  if (!st || st.user_id !== u.id || !['meta_publish', 'meta_leads'].includes(st.provider) || st.tenant !== tenantOf(u)) throw badRequest('연결 요청이 만료됐습니다. 다시 시도해 주세요');
  const wantLeads = st.provider === 'meta_leads';
  await assertSpace(u, 'marketing'); adminOnly(u);
  if (!metaReady()) throw new HttpError(409, 'publish_not_ready', '연결이 아직 열리지 않았습니다');
  type Found = { provider: string; id: string; label: string; token: string; warnings: string[]; info: Record<string, unknown> };
  const found: Found[] = []; const general: string[] = [];
  let ownerId = '';
  let scopes: string[] = META_PUBLISH_SCOPES;
  try {
    const app = { client_id: process.env.META_APP_ID!, client_secret: process.env.META_APP_SECRET! };
    const short = await getJson(`${GRAPH()}/oauth/access_token?${new URLSearchParams({ ...app, redirect_uri: callback(), code })}`);
    const long = await getJson(`${GRAPH()}/oauth/access_token?${new URLSearchParams({ ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token })}`);
    const token = String(long.access_token ?? short.access_token);
    ownerId = String((await getJson(`${GRAPH()}/me?${new URLSearchParams({ fields: 'id', access_token: token })}`))?.id ?? '');
    const perms = await getJson(`${GRAPH()}/me/permissions?${new URLSearchParams({ access_token: token })}`);
    const granted = new Set((perms?.data ?? []).filter((p: any) => p.status === 'granted').map((p: any) => String(p.permission)));
    if (META_PUBLISH_SCOPES.some((s) => !granted.has(s))) general.push(META_HINT.missingScope);
    scopes = [...META_PUBLISH_SCOPES, ...META_LEAD_SCOPES].filter((s) => granted.has(s)); // 실제로 허용된 것만(리드 광고 받기 가능 여부 판단)
    if (wantLeads && !hasLeadScopes(scopes)) general.push(META_HINT.missingLeadScope);
    // 장기 사용자 토큰으로 받은 페이지 토큰은 만료되지 않음(페이지 권한이 바뀌면 무효 → 게시 때 오류로 표시)
    const pages = await getJson(`${GRAPH()}/me/accounts?${new URLSearchParams({ fields: 'id,name,access_token,tasks,instagram_business_account{id,username}', limit: '50', access_token: token })}`);
    for (const p of pages?.data ?? []) {
      const tasks: string[] = (p.tasks ?? []).map(String);
      const admin = tasks.includes('MANAGE') || tasks.includes('CREATE_CONTENT');
      const ig = p.instagram_business_account;
      const pw = [...(admin ? [] : [META_HINT.notAdmin]), ...(ig ? [] : [META_HINT.noIg])];
      found.push({ provider: 'meta_fb', id: String(p.id), label: String(p.name ?? p.id).slice(0, 60), token: String(p.access_token ?? ''), warnings: pw, info: { admin, igId: ig?.id ?? null } });
      if (ig) found.push({ provider: 'meta_ig', id: String(ig.id), label: `@${String(ig.username ?? ig.id)}`.slice(0, 60), token: String(p.access_token ?? ''), warnings: admin ? [] : [META_HINT.notAdmin], info: { admin, pageId: String(p.id), pageName: p.name ?? null } });
    }
  } catch (e) { await logError('mkt-publish-oauth', e, { provider }).catch(() => {}); throw e instanceof HttpError ? e : badRequest('연결에 실패했습니다'); }
  if (!found.length) throw badRequest(META_HINT.noPages);
  for (const f of found.slice(0, 40)) {
    const warnings = [...general, ...f.warnings];
    await sql`insert into mkt_publish_accounts (tenant, provider, external_id, label, token_enc, scopes, status, last_error, created_by, owner_ext_id, info, brand_id)
      values (${tenantOf(u)}, ${f.provider}, ${f.id}, ${f.label}, ${f.token ? encrypt(f.token) : null}, ${scopes}, 'active', null, ${u.id}, ${ownerId || null}, ${sql.json({ ...f.info, warnings } as never)}, ${await guessBrandId(tenantOf(u), f.label)})
      on conflict (tenant, provider, external_id) do update set label = excluded.label, token_enc = excluded.token_enc, scopes = excluded.scopes, status = 'active', last_error = null, owner_ext_id = excluded.owner_ext_id, info = excluded.info,
        brand_id = coalesce(mkt_publish_accounts.brand_id, excluded.brand_id)`;
  }
  const ig = found.filter((f) => f.provider === 'meta_ig').length, fb = found.filter((f) => f.provider === 'meta_fb').length;
  // 광고 2차 ①: [리드 광고 받기]로 들어왔고 리드 권한이 있으면 페이지마다 앱 설치(leadgen 웹후크) + 받기 켬(설치가 안 돼도 '놓친 리드 불러오기'로 받음)
  let leads: number | null = null;
  if (wantLeads && hasLeadScopes(scopes)) {
    leads = 0;
    for (const f of found.filter((x) => x.provider === 'meta_fb').slice(0, 20)) {
      const [a] = await sql<{ id: string; tenant: string; external_id: string; token_enc: string | null }[]>`select id, tenant, external_id, token_enc from mkt_publish_accounts where tenant = ${tenantOf(u)} and provider = 'meta_fb' and external_id = ${f.id}`;
      if (!a) continue;
      const err = await enableLeadPage(sql, a, u.id); // 앱 설치가 안 돼도 받기는 켬(놓친 리드 불러오기) — 이유는 확인할 항목으로
      if (err) general.push(err);
      leads++;
    }
  }
  await audit(sql, u.id, 'mkt_publish.connect', 'mkt_publish_account', null, { provider: 'meta', pages: fb, instagram: ig, leads }).catch(() => {});
  return { pages: fb, instagram: ig, warnings: found.reduce((n, f) => n + f.warnings.length, general.length), leads };
}

/** 스레드(Threads API, 장기 토큰 60일 → tick 갱신) · 유튜브(refresh token, 채널 1개) 콜백 */
async function connectCallbackOther(u: SessionUser, provider: 'threads' | 'youtube', code: string, state: string) {
  const sql = db();
  const [st] = await sql`delete from mkt_ad_oauth_states where state = ${state} and created_at > now() - interval '15 minutes' returning user_id, tenant, provider`;
  if (!st || st.user_id !== u.id || st.provider !== `${provider}_publish` || st.tenant !== tenantOf(u)) throw badRequest('연결 요청이 만료됐습니다. 다시 시도해 주세요');
  await assertSpace(u, 'marketing'); adminOnly(u);
  const form = async (url: string, body: Record<string, string>) => { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body), signal: AbortSignal.timeout(20000) }); const j: any = await r.json().catch(() => ({})); if (!r.ok) throw new HttpError(502, 'publish_upstream', `${provider} 토큰 오류 ${r.status} ${String(j?.error_message ?? j?.error_description ?? j?.error ?? '').slice(0, 200)}`); return j; };
  try {
    if (provider === 'threads') {
      if (!threadsReady()) throw new HttpError(409, 'publish_not_ready', '연결이 아직 열리지 않았습니다');
      const short = await form(`${THREADS_API()}/oauth/access_token`, { client_id: process.env.THREADS_APP_ID!, client_secret: process.env.THREADS_APP_SECRET!, grant_type: 'authorization_code', redirect_uri: callback('threads'), code });
      const long = await getJson(`${THREADS_API()}/access_token?${new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: process.env.THREADS_APP_SECRET!, access_token: String(short.access_token) })}`).catch(() => null);
      const tk = String(long?.access_token ?? short.access_token); const exp = new Date(Date.now() + Number(long?.expires_in ?? 3600) * 1000).toISOString();
      const me = await getJson(`${THREADS_API()}/v1.0/me?${new URLSearchParams({ fields: 'id,username', access_token: tk })}`);
      const id = String(me?.id ?? short.user_id); const label = `@${String(me?.username ?? id)}`.slice(0, 60);
      await sql`insert into mkt_publish_accounts (tenant, provider, external_id, label, token_enc, scopes, expires_at, status, last_error, created_by, owner_ext_id, info, brand_id)
        values (${tenantOf(u)}, 'meta_threads', ${id}, ${label}, ${encrypt(tk)}, ${THREADS_SCOPES}, ${exp}, 'active', null, ${u.id}, ${id}, ${sql.json({ warnings: [] } as never)}, ${await guessBrandId(tenantOf(u), label, 'meta_threads')})
        on conflict (tenant, provider, external_id) do update set label = excluded.label, token_enc = excluded.token_enc, scopes = excluded.scopes, expires_at = excluded.expires_at, status = 'active', last_error = null, owner_ext_id = excluded.owner_ext_id, info = excluded.info`;
      await audit(sql, u.id, 'mkt_publish.connect', 'mkt_publish_account', null, { provider: 'threads', account: label }).catch(() => {});
      return { pages: 0, instagram: 0, threads: 1, youtube: 0, warnings: 0 };
    }
    if (!ytReady()) throw new HttpError(409, 'publish_not_ready', '연결이 아직 열리지 않았습니다');
    const tok = await form(GOOGLE_TOKEN(), { client_id: process.env.YT_CLIENT_ID!, client_secret: process.env.YT_CLIENT_SECRET!, grant_type: 'authorization_code', redirect_uri: callback('youtube'), code });
    const granted = String(tok.scope ?? '').split(/\s+/);
    if (!granted.includes(YT_SCOPES[0])) throw badRequest('연결 화면에서 "YouTube 동영상 업로드" 권한을 끄셨습니다 — 다시 [연결]을 눌러 허용해 주세요');
    const r = await fetch(`${YT_API()}/channels?${new URLSearchParams({ part: 'snippet', mine: 'true' })}`, { headers: { authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(20000) });
    const ch: any = await r.json().catch(() => ({})); const item = ch?.items?.[0];
    if (!r.ok || !item) throw badRequest('이 Google 계정에 유튜브 채널이 없습니다 — 채널을 만든 계정으로 다시 연결해 주세요');
    const exp = new Date(Date.now() + Number(tok.expires_in ?? 3600) * 1000).toISOString();
    await sql`insert into mkt_publish_accounts (tenant, provider, external_id, label, token_enc, refresh_enc, scopes, expires_at, status, last_error, created_by, info)
      values (${tenantOf(u)}, 'youtube', ${String(item.id)}, ${String(item.snippet?.title ?? item.id).slice(0, 60)}, ${encrypt(String(tok.access_token))}, ${tok.refresh_token ? encrypt(String(tok.refresh_token)) : null}, ${YT_SCOPES}, ${exp}, 'active', null, ${u.id}, ${sql.json({ warnings: tok.refresh_token ? [] : ['갱신 토큰을 받지 못했습니다 — Google 계정 › 보안 › 제3자 앱에서 워크인을 지우고 다시 연결하면 받습니다'] } as never)})
      on conflict (tenant, provider, external_id) do update set label = excluded.label, token_enc = excluded.token_enc, refresh_enc = coalesce(excluded.refresh_enc, mkt_publish_accounts.refresh_enc), scopes = excluded.scopes, expires_at = excluded.expires_at, status = 'active', last_error = null, info = excluded.info`;
    await audit(sql, u.id, 'mkt_publish.connect', 'mkt_publish_account', null, { provider: 'youtube', channel: item.id }).catch(() => {});
    return { pages: 0, instagram: 0, threads: 0, youtube: 1, warnings: tok.refresh_token ? 0 : 1 };
  } catch (e) { await logError('mkt-publish-oauth', e, { provider }).catch(() => {}); throw e instanceof HttpError ? e : badRequest('연결에 실패했습니다'); }
}

/** 연결 끊기 — 토큰을 바로 지움(행 삭제). 게시 기록(mkt_publish_jobs)은 account_id 만 비워져 남음 */
/** 로컬 10/21 08:10: 연결 직후 라벨로 브랜드 추정(@hi_link_official → 하이링크, dagym → 다짐, work_in → 워크인, body_lab → 바디랩, 브랜드 이름 포함) — 못 맞추면 미지정(게시 대상에서 제외) */
const BRAND_HINTS: Record<string, string[]> = { '하이링크': ['hi_link', 'hilink', 'hi-link'], '다짐': ['dagym'], '워크인': ['work_in', 'workin', 'work-in'], '바디랩': ['body_lab', 'bodylab', 'body-lab'] };
export async function guessBrandId(tenant: string, label: string, provider?: string) {
  const brands = await db()<{ id: string; name: string }[]>`select id, name from mkt_brands where tenant = ${tenant}`;
  const l = label.toLowerCase();
  const hit = brands.find((b) => l.includes(b.name.toLowerCase()) || (BRAND_HINTS[b.name] ?? []).some((h) => l.includes(h)));
  if (!hit && brands.length === 1) return brands[0].id; // #264-2 M1: 브랜드가 하나뿐인 회사는 연결한 계정을 그 브랜드로(연결 화면에서 따로 고르지 않게)
  if (hit || provider !== 'meta_threads') return hit?.id ?? null;
  // #445(대표 10/21 '스레드는 워크인만'): 이름으로 못 맞히면, 자동 제작 규칙에서 스레드를 쓰는 브랜드가 하나뿐일 때 그 브랜드로(둘 이상이면 미지정 → 사람이 지정)
  const th = await db()<{ brand_id: string }[]>`select distinct brand_id from mkt_rules where tenant = ${tenant} and active and brand_id is not null and (channel = 'threads' or 'threads' = any(cross_channels))`;
  return th.length === 1 ? th[0].brand_id : null;
}
export const accountBrandInput = z.object({ brandId: zUuid.nullable().optional(), shared: z.boolean().optional() });
/** 연결 계정의 브랜드(또는 공용) 지정 — 관리자. 공용이면 brand_id 비움 */
export async function setPublishAccountBrand(u: SessionUser, id: string, i: { brandId?: string | null; shared?: boolean }) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const sql = db();
  if (i.brandId) { const [b] = await sql`select id from mkt_brands where id = ${i.brandId} and tenant = ${tenantOf(u)}`; if (!b) throw badRequest('브랜드를 찾을 수 없습니다'); }
  const shared = i.shared === undefined ? (i.brandId ? false : undefined) : i.shared;
  const [a] = await sql`update mkt_publish_accounts set brand_id = ${shared ? null : (i.brandId ?? null)}, shared = ${shared === undefined ? sql`shared` : shared} where id = ${id} and tenant = ${tenantOf(u)} returning id, brand_id, shared, label`;
  if (!a) throw notFound('연결 계정을 찾을 수 없습니다');
  await audit(sql, u.id, 'mkt_publish.brand', 'mkt_publish_account', id, { brandId: a.brand_id, shared: a.shared }).catch(() => {});
  return { id: a.id, brandId: a.brand_id, shared: a.shared };
}
export async function removePublishAccount(u: SessionUser, id: string) {
  await assertSpace(u, 'marketing'); adminOnly(u);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [a] = await db()`delete from mkt_publish_accounts where id = ${id} and tenant = ${tenantOf(u)} returning provider, label`;
  if (!a) throw notFound('연결 계정을 찾을 수 없습니다');
  await audit(db(), u.id, 'mkt_publish.disconnect', 'mkt_publish_account', id, { provider: a.provider }).catch(() => {});
  return { ok: true };
}

/** Meta 서명 요청(signed_request) 확인: base64url(서명).base64url(내용), 서명 = HMAC-SHA256(내용, 앱 시크릿) */
export function parseSignedRequest(sr: string, secret: string): { user_id?: string } | null {
  const [sig, payload] = String(sr).split('.');
  if (!sig || !payload) return null;
  const want = createHmac('sha256', secret).update(payload).digest();
  const got = Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try { return JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch { return null; }
}

/** Meta 데이터 삭제 콜백: 그 Meta 사용자가 연결한 게시 계정(토큰 포함)을 모든 회사에서 지우고 확인 코드를 돌려줌 */
export async function metaDataDeletion(signedRequest: string) {
  const secret = process.env.META_APP_SECRET;
  if (!secret) throw new HttpError(409, 'publish_not_ready', 'not configured');
  const p = parseSignedRequest(signedRequest, secret);
  if (!p?.user_id) throw badRequest('invalid signed_request');
  const rows = await db()`delete from mkt_publish_accounts where provider like 'meta_%' and owner_ext_id = ${String(p.user_id)} returning id`;
  const code = sha256(`${p.user_id}:${Date.now()}`).slice(0, 16);
  await audit(db(), null, 'mkt_publish.meta_data_deletion', 'mkt_publish_account', null, { removed: rows.length, code }).catch(() => {});
  return { url: `${appUrl()}/data-deletion?code=${code}`, confirmation_code: code };
}

/**
 * 로컬 10/19(대표): 마케팅 홈 '연결된 채널' — 게시 채널 + 광고 계정을 한 줄로. 상태 = 연결됨(계정 이름)·끊김·연결 안 함(·도우미).
 * connect = 홈에서 바로 누르는 [연결]: href(OAuth 시작) · 'naver_form'(입력 창) · null(준비 중 — 그동안 게시 도우미). 기술 값은 없음.
 * signup = 계정이 없을 때 만들기 안내 주소(채널 연결 3단계 카드).
 */
export type HomeChannel = { key: string; label: string; kind: 'publish' | 'ads' | 'helper'; state: 'connected' | 'broken' | 'none' | 'helper'; account: string | null; error: string | null; plain?: string | null;
  connect: string | null; pending: string | null; signup: string; ask: string };
const SIGNUP: Record<string, [string, string]> = {
  instagram: ['https://www.instagram.com/accounts/emailsignup/', '인스타그램 비즈니스(또는 크리에이터) 계정이 있나요?'],
  facebook: ['https://www.facebook.com/pages/create', '페이스북 페이지가 있나요?'],
  threads: ['https://www.threads.net/', '스레드 계정이 있나요?(인스타그램 계정으로 만듭니다)'],
  youtube: ['https://www.youtube.com/create_channel', '유튜브 채널이 있나요?'],
  naver_blog: ['https://section.blog.naver.com/', '네이버 블로그가 있나요?'],
  kakao_channel: ['https://center-pf.kakao.com/', '카카오톡 채널이 있나요?'],
  ads_naver: ['https://searchad.naver.com/', '네이버 검색광고 계정이 있나요?'],
  ads_google: ['https://ads.google.com/', 'Google Ads 계정이 있나요?'],
};
/** 연결 점검 결과 — 고객 말(기술 원문 없이) */
export function plainConn(a: { status: string; last_error: string | null; platform_status?: string | null }): string {
  if (a.platform_status) return PLATFORM_PLAIN[a.platform_status] ?? '매체 쪽 계정에 문제가 있습니다 — 매체 화면에서 확인해 주세요';
  const e = String(a.last_error ?? '');
  if (/ads_read|권한|permission|scope|\b(200|10)\b/i.test(e)) return '권한이 빠졌습니다 — [다시 연결]을 눌러 모든 항목을 허용해 주세요';
  if (/만료|expired|invalid|\b190\b|\b46[0-9]\b|\b458\b|invalid_grant|unauthorized|401/i.test(e)) return '연결이 끊겼습니다(로그인 만료·비밀번호 변경 등) — [다시 연결]을 눌러 주세요';
  if (/한도|rate|limit|\b(4|17|613)\b|429/i.test(e)) return '매체 호출 한도에 걸렸습니다 — 잠시 뒤 다시 불러옵니다';
  return '연결에 문제가 있습니다 — [다시 연결]을 눌러 주세요';
}
const PLATFORM_PLAIN: Record<string, string> = { suspended: '계정 정지됨 — 매체 광고 화면에서 사유(신원·결제 확인 등)를 확인해 주세요', closed: '매체에서 해지된 계정입니다', unpaid: '결제 문제로 광고가 멈춤', review: '매체가 계정을 검토 중입니다' };
export async function homeChannels(u: SessionUser): Promise<HomeChannel[]> {
  const sql = db(); const t = tenantOf(u); const full = seesInternals(u); // #602: 토큰 오류 원인·앱 심사 상태는 슈퍼관리자·내부 테넌트만
  const { AD_PROVIDERS, providerReady } = await import('./marketingAds');
  const sets = new Map((await sql<{ channel: string; enabled: boolean }[]>`select channel, enabled from mkt_channel_settings where tenant = ${t}`).map((r) => [r.channel, r.enabled]));
  const pubs = await sql<{ provider: string; label: string; status: string; last_error: string | null; platform_status: string | null }[]>`select provider, label, status, last_error, null::text as platform_status from mkt_publish_accounts where tenant = ${t} and status <> 'disconnected' order by created_at`;
  const ads = await sql<{ provider: string; label: string; status: string; last_error: string | null; platform_status: string | null }[]>`select provider, label, status, last_error, platform_status from mkt_ad_accounts where tenant = ${t} and status <> 'disconnected' order by created_at`;
  // 대표 12/13: 연결 점검 결과를 고객 말로(권한 빠짐 → 다시 연결 · 계정 정지됨) — 매체에서 정지된 계정도 '연결됨' 대신 문제로. 원문 오류는 슈퍼관리자·내부 테넌트만
  const pick = (rows: typeof pubs, providers: string[]) => { const r = rows.filter((a) => providers.includes(a.provider)); const bad = r.find((a) => a.status === 'error' || !!a.platform_status);
    return { state: (bad ? 'broken' : r.length ? 'connected' : 'none') as HomeChannel['state'], account: (bad ?? r[0])?.label ?? null,
      error: bad ? (full && bad.status === 'error' ? bad.last_error : plainConn(bad)) : null, plain: bad ? plainConn(bad) : null }; };
  const pend = (why: string) => (full ? why : '준비 중 — 그동안 게시 도우미(복사·열기)');
  const out: HomeChannel[] = [];
  for (const k of ['instagram', 'facebook', 'threads', 'youtube'] as ChannelKey[]) {
    const c = PUBLISH_CHANNELS.find((x) => x.key === k)!;
    const ready = kindReady(c.kind);
    out.push({ key: k, label: c.label, kind: 'publish', ...pick(pubs, c.providers), connect: ready ? `/api/marketing/publish/connect/${c.kind === 'meta' ? 'meta' : c.kind === 'threads' ? 'threads' : 'youtube'}` : null,
      // 대표 10/20 6): 준비 중이면 무엇이 막는지 한 줄(로컬이 대표에게 전달)
      pending: ready ? null : pend(k === 'threads' ? (metaReady() ? 'Meta 앱 심사 필요: threads_basic·threads_content_publish(화면 녹화 제출) — 심사 후 열림, 그동안 게시 도우미' : 'Meta 앱 ID/시크릿 없음 → 앱 심사(threads_basic·threads_content_publish) 전 — 그동안 게시 도우미')
        : k === 'youtube' ? 'Google OAuth 클라이언트 + YouTube Data API 업로드 범위(youtube.upload) 심사 필요 — 준비 중, 그동안 게시 도우미'
        : c.kind === 'meta' ? '심사 후 열림 — 그동안 게시 도우미' : '준비 중 — 그동안 게시 도우미'), signup: SIGNUP[k][0], ask: SIGNUP[k][1] });
  }
  for (const k of ['naver_blog', 'kakao_channel'] as ChannelKey[]) {
    const c = PUBLISH_CHANNELS.find((x) => x.key === k)!;
    out.push({ key: k, label: c.label, kind: 'helper', state: (sets.get(k) ?? c.on) ? 'helper' : 'none', account: null, error: null, plain: null, connect: null, pending: '공식 쓰기 API 없음 — 게시 도우미(복사·열기)', signup: SIGNUP[k][0], ask: SIGNUP[k][1] });
  }
  for (const p of ['naver', 'google'] as const) {
    out.push({ key: `ads_${p}`, label: AD_PROVIDERS[p], kind: 'ads', ...pick(ads, [p]), connect: p === 'naver' ? 'naver_form' : providerReady(p) ? `/api/marketing/ads/connect/${p}` : null,
      pending: providerReady(p) ? null : pend('준비 중(워크인 앱 등록·심사 대기)'), signup: SIGNUP[`ads_${p}`][0], ask: SIGNUP[`ads_${p}`][1] });
  }
  return out;
}
