// 로컬 11/29 36번 후속: App Store 판매 국가 켜기 — **plan(읽기·보낼 내용 출력, 기본)** / apply(대표 승인 뒤에만, 공개 배포).
// 원인(11/29 appstore-diag): appAvailabilityV2 가 없음(404) = 판매 국가가 한 곳도 정해지지 않아 READY_FOR_DISTRIBUTION 인데 공개 App Store 에 안 보임.
// apply 는 POST /v2/appAvailabilities 로 판매 국가(TERRITORIES: 'KOR' 또는 'KOR,USA' 또는 'ALL')를 켬 — 이미 판매 국가 설정이 있으면 바꾸지 않고 멈춤(덮어쓰기 금지).
// GitHub Actions(appstore-availability.yml)에서만. 키는 appstore-submit 과 같은 Secrets. 키·토큰 출력 없음.
import { createPrivateKey, sign } from 'node:crypto';

const env = (k, d = '') => process.env[k] ?? d;
const KEY_ID = env('ASC_KEY_ID'), ISSUER = env('ASC_ISSUER_ID'), P8 = env('ASC_KEY_P8');
const BUNDLE = env('BUNDLE_ID', 'kr.co.dagym.workos');
const BASE = env('ASC_API_ROOT', 'https://api.appstoreconnect.apple.com');
const MODE = env('MODE', 'plan');
const CONFIRM = env('CONFIRM', '');
const WANT = env('TERRITORIES', 'KOR').toUpperCase().split(/[\s,]+/).filter(Boolean);
const NEW_TERRITORIES = env('NEW_TERRITORIES', 'false') === 'true';
if (!KEY_ID || !ISSUER || !P8) { console.error('ASC_KEY_ID · ASC_ISSUER_ID · ASC_KEY_P8 가 필요합니다(Secrets)'); process.exit(2); }
if (MODE === 'apply' && CONFIRM !== '판매 국가 켜기 승인') { console.error("apply 는 confirm 칸에 '판매 국가 켜기 승인'(대표 승인 뒤)을 적어야 합니다 — 아무것도 바꾸지 않았습니다"); process.exit(2); }

const b64u = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: ISSUER, iat: now, exp: now + 10 * 60, aud: 'appstoreconnect-v1' }));
  const key = createPrivateKey({ key: P8.includes('BEGIN') ? P8 : `-----BEGIN PRIVATE KEY-----\n${P8}\n-----END PRIVATE KEY-----`, format: 'pem' });
  return `${head}.${body}.${b64u(sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }))}`;
}
async function call(method, path, body) {
  const r = await fetch(path.startsWith('http') ? path : `${BASE}${path}`, { method, headers: { authorization: `Bearer ${token()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  return { ok: r.ok, status: r.status, j, err: j?.errors?.map((e) => `${e.code}: ${e.title}${e.detail ? ` — ${e.detail}` : ''}`).join(' | ') ?? '' };
}

const app = (await call('GET', `/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE)}`)).j?.data?.[0];
if (!app) { console.error(`앱을 찾지 못함(${BUNDLE})`); process.exit(1); }
const cur = await call('GET', `/v1/apps/${app.id}/appAvailabilityV2`);
if (cur.ok && cur.j?.data) { console.log(`이미 판매 국가 설정이 있습니다(appAvailabilities ${cur.j.data.id}) — 덮어쓰지 않고 멈춤. appstore-diag 로 국가별 상태를 보세요.`); process.exit(0); }
if (cur.status !== 404) { console.error(`판매 국가 읽기 실패 ${cur.status} ${cur.err}`); process.exit(1); }

// 11/29 apply 409(ENTITY_ERROR.RELATIONSHIP.INVALID — 'BEN'·'ARM' … 빠짐): 처음 만드는 판매 국가 설정은 애플의 **모든 국가**를 함께 보내야 함 —
// 판매할 나라만 available:true, 나머지는 false(판매 안 함)
const all = []; let next = '/v1/territories?limit=200';
while (next) { const r = await call('GET', next); if (!r.ok) { console.error(`국가 목록 읽기 실패 ${r.status} ${r.err}`); process.exit(1); } all.push(...(r.j.data ?? []).map((t) => t.id)); next = r.j.links?.next ?? null; }
const on = WANT.includes('ALL') ? all : WANT;
if (!on.length || on.some((x) => !/^[A-Z]{3}$/.test(x) || !all.includes(x))) { console.error(`국가 코드가 이상하거나 애플 목록에 없습니다: ${WANT.join(',')}`); process.exit(2); }
const WITH_TERRITORIES = env('WITH_TERRITORIES', 'false') === 'true'; // 애플이 included 에 territories 자체도 요구하면(같은 409) 한 번 더 — 쓰지 않으면 끔
const body = {
  data: { type: 'appAvailabilities', attributes: { availableInNewTerritories: NEW_TERRITORIES },
    relationships: { app: { data: { type: 'apps', id: app.id } }, territoryAvailabilities: { data: all.map((t) => ({ type: 'territoryAvailabilities', id: `\${${t}}` })) } } },
  included: [
    ...all.map((t) => ({ type: 'territoryAvailabilities', id: `\${${t}}`, attributes: { available: on.includes(t), releaseDate: null, preOrderEnabled: false },
      relationships: { territory: { data: { type: 'territories', id: t } } } })),
    ...(WITH_TERRITORIES ? all.map((t) => ({ type: 'territories', id: t })) : []),
  ],
};
const ids = on;
console.log(`앱 ${app.id}: 판매 국가 설정 없음(404) → ${MODE === 'apply' ? '보냅니다' : '보낼 내용(plan — 보내지 않음)'}: 애플 국가 ${all.length}곳 전부 · 판매 켬 ${ids.length}곳${ids.length <= 10 ? ` (${ids.join(',')})` : ''} · 나머지 ${all.length - ids.length}곳 판매 안 함 · 새 국가 자동 판매 ${NEW_TERRITORIES}${WITH_TERRITORIES ? ' · territories 도 함께' : ''}`);
if (MODE !== 'apply') process.exit(0);
const r = await call('POST', '/v2/appAvailabilities', body);
if (!r.ok) { console.error(`판매 국가 켜기 실패 ${r.status} ${r.err}`); process.exit(1); }
console.log(`판매 국가 켬: appAvailabilities ${r.j?.data?.id ?? '?'} — 공개 App Store 에 보이기까지 몇 시간 걸릴 수 있습니다(appstore-status 가 1시간마다 확인, 앱 받기 단추는 공개 조회로 자동)`);
