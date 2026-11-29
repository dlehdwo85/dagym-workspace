// 로컬 11/29 36번(긴급): iOS 1.2.0 이 READY_FOR_DISTRIBUTION 인데 공개 App Store(조회·apps.apple.com)에 안 보임 — 원인 확인용 **읽기만**.
// App Store Connect API 로 ① 판매 국가(appAvailabilityV2 · 국가별 available·contentStatuses — KOR 포함 여부)
// ② 버전 출시 방식(releaseType · earliestReleaseDate · 상태) ③ 가격 일정(appPriceSchedule) ④ 앱 정보 상태(appInfos)
// ⑤ 심사 제출 이력(reviewSubmissions) ⑥ 단계적 출시(phasedRelease) 를 읽어 짧게 출력. 바꾸는 호출 없음 · 키·토큰 출력 없음.
// GitHub Actions(appstore-diag.yml, 수동 실행)에서만 — 키는 appstore-submit 과 같은 Secrets.
import { createPrivateKey, sign } from 'node:crypto';

const env = (k, d = '') => process.env[k] ?? d;
const KEY_ID = env('ASC_KEY_ID'), ISSUER = env('ASC_ISSUER_ID'), P8 = env('ASC_KEY_P8');
const BUNDLE = env('BUNDLE_ID', 'kr.co.dagym.workos');
const BASE = env('ASC_API_ROOT', 'https://api.appstoreconnect.apple.com'); // 시험은 가짜 서버
if (!KEY_ID || !ISSUER || !P8) { console.error('ASC_KEY_ID · ASC_ISSUER_ID · ASC_KEY_P8 가 필요합니다(Secrets)'); process.exit(2); }

const b64u = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: ISSUER, iat: now, exp: now + 10 * 60, aud: 'appstoreconnect-v1' }));
  const key = createPrivateKey({ key: P8.includes('BEGIN') ? P8 : `-----BEGIN PRIVATE KEY-----\n${P8}\n-----END PRIVATE KEY-----`, format: 'pem' });
  return `${head}.${body}.${b64u(sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }))}`;
}
async function get(path) {
  const r = await fetch(path.startsWith('http') ? path : `${BASE}${path}`, { headers: { authorization: `Bearer ${token()}` } });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${r.status} ${j?.errors?.map((e) => `${e.code}: ${e.title}${e.detail ? ` — ${e.detail}` : ''}`).join(' | ') ?? ''}`.slice(0, 300));
  return j;
}
const step = async (name, fn) => { try { await fn(); } catch (e) { console.log(`✖ ${name}: ${String(e?.message ?? e).slice(0, 300)}`); } };
const say = (...a) => console.log(...a);

const app = (await get(`/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE)}`)).data?.[0];
if (!app) { console.error(`앱을 찾지 못함(${BUNDLE})`); process.exit(1); }
say(`앱: id ${app.id} · bundle ${app.attributes.bundleId} · 기본 언어 ${app.attributes.primaryLocale ?? '-'} · 콘텐츠 권리 ${app.attributes.contentRightsDeclaration ?? '-'} · 어린이용 ${app.attributes.isOrEverWasMadeForKids ?? '-'}`);

await step('① 판매 국가(appAvailabilityV2)', async () => {
  const av = (await get(`/v1/apps/${app.id}/appAvailabilityV2`)).data;
  if (!av) { say('① 판매 국가: 설정 없음(appAvailabilityV2 비어 있음) → 판매 국가 0개일 가능성'); return; }
  say(`① 새 국가 자동 판매: ${av.attributes?.availableInNewTerritories}`);
  const rows = []; let next = `/v2/appAvailabilities/${av.id}/territoryAvailabilities?limit=200&include=territory`;
  while (next) { const j = await get(next); for (const t of j.data ?? []) rows.push({ territory: t.relationships?.territory?.data?.id ?? '?', ...t.attributes }); next = j.links?.next ?? null; }
  const on = rows.filter((r) => r.available);
  const kor = rows.find((r) => r.territory === 'KOR');
  say(`   국가 ${rows.length}곳 중 판매 켬 ${on.length}곳 · 한국(KOR): ${kor ? `available=${kor.available} · releaseDate=${kor.releaseDate ?? '-'} · preOrder=${kor.preOrderEnabled ?? '-'} · 상태=${(kor.contentStatuses ?? []).join(',') || '-'}` : '목록에 없음'}`);
  const usa = rows.find((r) => r.territory === 'USA');
  if (usa) say(`   미국(USA): available=${usa.available} · 상태=${(usa.contentStatuses ?? []).join(',') || '-'}`);
  const st = {}; for (const r of rows) for (const s of r.contentStatuses ?? ['-']) st[s] = (st[s] ?? 0) + 1;
  say(`   상태별 국가 수: ${Object.entries(st).map(([k, v]) => `${k} ${v}`).join(' · ') || '-'}`);
});

await step('①-b 판매 국가(예전 방식 availableTerritories)', async () => {
  const rows = []; let next = `/v1/apps/${app.id}/availableTerritories?limit=200`;
  while (next) { const j = await get(next); rows.push(...(j.data ?? []).map((t) => t.id)); next = j.links?.next ?? null; }
  say(`①-b 예전 방식 판매 국가: ${rows.length}곳${rows.length ? ` · 한국 ${rows.includes('KOR') ? '포함' : '없음'} · 예: ${rows.slice(0, 8).join(',')}` : ''}`);
});

await step('② 버전 출시 방식', async () => {
  const vs = (await get(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=5`)).data ?? [];
  for (const v of vs) {
    const a = v.attributes;
    say(`② ${a.versionString}: 상태 ${a.appVersionState ?? a.appStoreState} · 출시 방식 ${a.releaseType ?? '-'} · 지정일 ${a.earliestReleaseDate ?? '-'} · 만든 날 ${String(a.createdDate ?? '').slice(0, 10)} · 다운로드 가능 ${a.downloadable ?? '-'}`);
  }
  const top = vs.find((v) => /READY_FOR_(SALE|DISTRIBUTION)|PENDING_(DEVELOPER|APPLE)_RELEASE/.test(v.attributes.appVersionState ?? v.attributes.appStoreState ?? ''));
  if (top) await step('⑥ 단계적 출시', async () => {
    const p = (await get(`/v1/appStoreVersions/${top.id}/appStoreVersionPhasedRelease`)).data;
    say(`⑥ 단계적 출시(${top.attributes.versionString}): ${p ? `${p.attributes.phasedReleaseState} · ${p.attributes.currentDayNumber ?? '-'}일째` : '없음'}`);
  });
});

await step('③ 가격 일정', async () => {
  const ps = (await get(`/v1/apps/${app.id}/appPriceSchedule?include=baseTerritory`)).data;
  if (!ps) { say('③ 가격 일정: 없음 → 가격이 정해지지 않아 판매되지 않을 수 있음'); return; }
  say(`③ 가격 기준 국가: ${ps.relationships?.baseTerritory?.data?.id ?? '-'}`);
  const mp = await get(`/v1/appPriceSchedules/${ps.id}/manualPrices?limit=5&include=appPricePoint`).catch((e) => ({ error: e.message }));
  say(`   직접 정한 가격 ${mp.error ? `읽기 실패(${mp.error})` : `${(mp.data ?? []).length}건`}`);
});

await step('④ 앱 정보 상태·이름·부제', async () => {
  for (const i of (await get(`/v1/apps/${app.id}/appInfos`)).data ?? []) {
    say(`④ 앱 정보: 상태 ${i.attributes.appStoreState ?? i.attributes.state ?? '-'} · 연령 등급 ${i.attributes.appStoreAgeRating ?? '-'}`);
    // 로컬 37번: 검색 노출 — 언어별 이름·부제(이름에 '워크인'·'WorkIn' 둘 다 있는지)
    for (const l of (await get(`/v1/appInfos/${i.id}/appInfoLocalizations?limit=20`)).data ?? []) {
      const n = String(l.attributes.name ?? ''); const sub = String(l.attributes.subtitle ?? '');
      say(`   ${l.attributes.locale}: 이름 '${n}'(${[...n].length}자) · 부제 '${sub}'(${[...sub].length}자) · 워크인 ${/워크인/.test(n) ? '있음' : '없음'} · WorkIn ${/workin/i.test(n.replace(/\s+/g, '')) ? '있음' : '없음'}`);
    }
  }
});

await step('⑧ 키워드·홍보 문구(최근 버전)', async () => {
  const v = ((await get(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=1`)).data ?? [])[0];
  if (!v) return;
  for (const l of (await get(`/v1/appStoreVersions/${v.id}/appStoreVersionLocalizations?limit=20`)).data ?? []) {
    const k = String(l.attributes.keywords ?? '');
    say(`⑧ ${v.attributes.versionString} ${l.attributes.locale}: 키워드 ${[...k].length}/100자 '${k}' · 홍보 문구 ${[...String(l.attributes.promotionalText ?? '')].length}자`);
  }
});

await step('⑤ 심사 제출 이력', async () => {
  const rs = (await get(`/v1/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&limit=6`)).data ?? [];
  for (const s of rs) say(`⑤ 제출 ${String(s.attributes.submittedDate ?? '').slice(0, 16).replace('T', ' ')}Z · ${s.attributes.state}`);
  if (!rs.length) say('⑤ 제출 이력 없음');
});

await step('⑦ 공개 조회(애플 iTunes lookup)', async () => {
  for (const c of ['kr', 'us']) {
    const r = await fetch(`https://itunes.apple.com/lookup?id=${app.id}&country=${c}`).then((x) => x.json()).catch(() => null);
    say(`⑦ 공개 조회 ${c}: ${r ? `${r.resultCount}건${r.results?.[0]?.version ? ` · 버전 ${r.results[0].version}` : ''}` : '실패'}`);
  }
});
