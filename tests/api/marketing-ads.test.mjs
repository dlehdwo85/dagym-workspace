// V41 4-2 광고 성과 읽기(회사별 직접 연결): 네이버 검색광고 라이선스(서명 요청·틀린 키 400·비밀값 미노출·암호화 보관)·Meta·Google OAuth(가짜 서버)·
// 최근 7일 캠페인×날짜 덮어쓰기·합계·관리자만 연결·미배정 404·연결 끊기 = 성과도 삭제
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const PORT = 3218;
let srv, ctx, sql, fake, hits = [], gads403 = false, metaFail = false, noAdsRead = false, gSuspended = false, metaBal = null, metaName = null;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
before(async () => {
  fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); let body = ''; for await (const c of req) body += c;
    hits.push({ path: u.pathname, q: Object.fromEntries(u.searchParams), h: req.headers, body });
    res.setHeader('content-type', 'application/json');
    const send = (code, j) => { res.statusCode = code; res.end(JSON.stringify(j)); };
    if (u.pathname.startsWith('/naver/')) {
      const path = u.pathname.slice('/naver'.length);
      const sig = createHmac('sha256', 'naver-secret-key-xyz').update(`${req.headers['x-timestamp']}.GET.${path}`).digest('base64');
      if (req.headers['x-signature'] !== sig || req.headers['x-api-key'] !== 'naver-license-abc' || req.headers['x-customer'] !== '1234567') return send(403, { title: 'Forbidden', code: 1018 });
      if (path === '/ncc/campaigns') return send(200, [{ nccCampaignId: 'cmp-a', name: '파워링크 본점' }]);
      // #98 ③ 키워드/소재: 광고그룹 → 키워드·소재 → /stats(ids 가 키워드·소재면 그 단위)
      if (path === '/ncc/adgroups') return send(200, u.searchParams.get('nccCampaignId') === 'cmp-a' ? [{ nccAdgroupId: 'grp-1', name: '동탄 그룹', nccCampaignId: 'cmp-a' }] : []);
      if (path === '/ncc/keywords') return send(200, u.searchParams.get('nccAdgroupId') === 'grp-1' ? [{ nccKeywordId: 'kw-1', keyword: '커뮤니티 위탁' }, { nccKeywordId: 'kw-2', keyword: '헬스장 운영' }] : []);
      if (path === '/ncc/ads') return send(200, u.searchParams.get('nccAdgroupId') === 'grp-1' ? [{ nccAdId: 'ad-1', ad: { headline: '아파트 커뮤니티 전문 운영', description: '…' } }] : []);
      if (path === '/stats') { const day = JSON.parse(u.searchParams.get('timeRange')).since; const ids = (u.searchParams.get('ids') ?? '').split(',');
        if (day !== today) return send(200, { data: [] });
        if (ids.includes('cmp-a')) return send(200, { data: [{ id: 'cmp-a', impCnt: 1000, clkCnt: 50, salesAmt: 25000, ccnt: 2 }] });
        return send(200, { data: [{ id: 'kw-1', impCnt: 600, clkCnt: 30, salesAmt: 15000, ccnt: 2 }, { id: 'kw-2', impCnt: 400, clkCnt: 20, salesAmt: 10000, ccnt: 0 }, { id: 'ad-1', impCnt: 1000, clkCnt: 50, salesAmt: 25000, ccnt: 2 }].filter((x) => ids.includes(x.id)) }); }
    }
    if (u.pathname === '/graph/oauth/access_token') return send(200, { access_token: u.searchParams.get('grant_type') ? 'meta-long' : 'meta-short' });
    if (u.pathname === '/graph/me') return send(200, { id: 'fb-user-77' });
    if (u.pathname === '/graph/me/permissions') return send(200, { data: [...(noAdsRead ? [] : ['ads_read']), 'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'instagram_basic', 'instagram_content_publish', 'business_management'].map((permission) => ({ permission, status: 'granted' })) });
    if (u.pathname === '/graph/me/accounts') return send(200, { data: [
      { id: 'page-1', name: '다짐 본점', access_token: 'page-token-secret-1', tasks: ['MANAGE', 'CREATE_CONTENT'], instagram_business_account: { id: 'ig-1', username: 'dagym_main' } },
      { id: 'page-2', name: '다짐 2호점', access_token: 'page-token-secret-2', tasks: ['ANALYZE'] }] });
    // 로컬 12/13: 메타 '앱 호출 막힘'(code 200) + 토큰 검사(debug_token: 앱 삭제 190/458)
    if (metaFail && u.pathname.startsWith('/graph/act_998877/')) return send(400, { error: { message: 'Cannot call API for app meta-app on behalf of user fb-user-77', type: 'OAuthException', code: 200, fbtrace_id: 'x' } });
    if (u.pathname === '/graph/debug_token') return send(200, { data: { app_id: 'meta-app', is_valid: false, expires_at: 0, data_access_expires_at: 1765000000, scopes: ['ads_read'], granular_scopes: [{ scope: 'ads_read', target_ids: ['111', '998877'] }], error: { code: 190, subcode: 458, message: 'The user has not authorized application meta-app.' } } });
    if (u.pathname === '/graph/act_998877' && u.searchParams.get('fields') === 'account_status') return send(200, { account_status: 1 });
    // 로컬 12/13: 잔액(선불 결제 수단·지출 한도) · 이름 없는 계정
    if (u.pathname === '/graph/act_998877' && /spend_cap/.test(u.searchParams.get('fields') ?? '')) return metaBal ? send(200, metaBal) : send(404, { error: { message: 'nope' } });
    if (u.pathname === '/graph/act_998877' && metaName === 'id-as-name') return u.searchParams.get('fields') === 'owner' ? send(200, { owner: '1295002849332219', id: 'act_998877' }) : send(200, { account_id: '998877', name: '998877', id: 'act_998877' });
    if (u.pathname === '/graph/act_998877' && /business\{name\}/.test(u.searchParams.get('fields') ?? '')) return metaName === 'other-biz' ? send(400, { error: { message: '(#200) Requires business_management permission to manage the object', code: 200 } }) : metaName ? send(200, metaName) : send(404, { error: { message: 'nope' } });
    if (u.pathname === '/graph/act_998877' && u.searchParams.get('fields') === 'owner' && metaName === 'other-biz') return send(200, { owner: '1295002849332219', id: 'act_998877' });
    if (u.pathname === '/graph/act_998877' && u.searchParams.get('fields') === 'account_id,name' && metaName === 'other-biz') return send(200, { account_id: '998877', name: '' });
    if (u.pathname === '/graph/me/adaccounts') return send(200, { data: [{ account_id: '998877', name: '우리 메타 광고' }] });
    if (u.pathname === '/graph/act_998877/insights' && u.searchParams.get('level') === 'ad') return send(200, { data: [{ date_start: today, ad_id: '5501', ad_name: '가을 리드 영상 A', adset_name: '30대 여성', campaign_id: '55', campaign_name: '가을 리드', impressions: '2000', clicks: '40', spend: '30000', account_currency: 'KRW', actions: [{ action_type: 'lead', value: '3' }] }] });
    if (u.pathname === '/graph/act_998877/insights') return send(200, { data: [{ date_start: today, campaign_id: '55', campaign_name: '가을 리드', impressions: '2000', clicks: '40', spend: '30000', account_currency: 'KRW', actions: [{ action_type: 'lead', value: '3' }, { action_type: 'link_click', value: '40' }] }] });
    if (u.pathname === '/goauth/token') return send(200, { access_token: 'g-access', refresh_token: 'g-refresh', expires_in: 3600 });
    // 종료된 버전(v24·v23 가정)은 구글처럼 HTML 404 → 수집기가 다음 버전을 찾아야 함
    if (/^\/gads\/v2[34]\//.test(u.pathname)) { res.setHeader('content-type', 'text/html'); res.statusCode = 404; return res.end('<!DOCTYPE html><html>Error 404 (Not Found)!!1</html>'); }
    if (u.pathname.startsWith('/gads/')) u.pathname = u.pathname.replace(/^\/gads\/v\d+/, '/gads');
    if (u.pathname === '/gads/customers:listAccessibleCustomers') return send(200, { resourceNames: ['customers/1112223333'] });
    if (u.pathname === '/gads/customers/1112223333/googleAds:search' && gads403) return send(403, { error: { code: 403, message: 'The caller does not have permission', status: 'PERMISSION_DENIED',
      details: [{ '@type': 'type.googleapis.com/google.ads.googleads.v22.errors.GoogleAdsFailure', errors: [{ errorCode: { authorizationError: 'DEVELOPER_TOKEN_NOT_APPROVED' }, message: 'The developer token is only approved for use with test accounts.' }] }] } });
    if (u.pathname === '/gads/customers/1112223333/googleAds:search') {
      const q = String((() => { try { return JSON.parse(body).query; } catch { return ''; } })());
      if (/FROM customer\b/.test(q)) return send(200, { results: [{ customer: { status: gSuspended ? 'SUSPENDED' : 'ENABLED' } }] }); // 대표 12/13: 매체에서 정지된 계정
      if (/FROM keyword_view/.test(q)) return send(200, { results: [{ segments: { date: today }, campaign: { id: '77', name: '검색 캠페인' }, adGroup: { name: '브랜드 그룹' }, adGroupCriterion: { criterionId: '9001', keyword: { text: '워크인 업무앱' } }, metrics: { impressions: '300', clicks: '8', costMicros: '9000000000', conversions: 1 }, customer: { currencyCode: 'KRW' } }] });
      if (/FROM ad_group_ad/.test(q)) return send(200, { results: [{ segments: { date: today }, campaign: { id: '77', name: '검색 캠페인' }, adGroup: { name: '브랜드 그룹' }, adGroupAd: { ad: { id: '8001', name: '', type: 'RESPONSIVE_SEARCH_AD' } }, metrics: { impressions: '500', clicks: '10', costMicros: '12000000000', conversions: 1.5 }, customer: { currencyCode: 'KRW' } }] });
      return send(200, { results: [{ segments: { date: today }, campaign: { id: '77', name: '검색 캠페인' }, metrics: { impressions: '500', clicks: '10', costMicros: '12000000000', conversions: 1.5 }, customer: { currencyCode: 'KRW' } }] });
    }
    send(404, { error: { message: 'nope' } });
  }).listen(PORT);
  await resetDb();
  srv = await startServer({ ADS_TEST_BASE: `http://localhost:${PORT}`, META_APP_ID: 'meta-app', META_APP_SECRET: 'meta-secret', GOOGLE_ADS_DEVELOPER_TOKEN: 'dev-token', GOOGLE_ADS_CLIENT_ID: 'g-id', GOOGLE_ADS_CLIENT_SECRET: 'g-secret' });
  sql = testDb(); ctx = await bootstrap();
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

test('네이버 라이선스 연결·읽기·합계·권한', async () => {
  assert.equal((await ctx.owner.req('GET', '/api/marketing/ads')).status, 404, '마케팅 공간 꺼짐');
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  const bad = await ctx.owner.req('POST', '/api/marketing/ads/accounts', { label: '본점', customerId: '1234567', apiKey: 'naver-license-abc', secretKey: 'wrong-secret-0000' });
  assert.equal(bad.status, 400, '틀린 비밀키는 저장 안 함');
  assert.equal((await sql`select count(*)::int n from mkt_ad_accounts`)[0].n, 0);
  assert.equal((await ctx.staffA.client.req('POST', '/api/marketing/ads/accounts', { label: '본점', customerId: '1234567', apiKey: 'naver-license-abc', secretKey: 'naver-secret-key-xyz' })).status, 403, '직원은 연결 못 함');
  const r = await ctx.owner.ok('POST', '/api/marketing/ads/accounts', { label: '본점', customerId: '1234567', apiKey: 'naver-license-abc', secretKey: 'naver-secret-key-xyz' });
  assert.equal(r.sync.rows, 1, JSON.stringify(r));
  const [row] = await sql`select secret_enc from mkt_ad_accounts where id = ${r.id}`;
  assert.ok(row.secret_enc.startsWith('v1.') && !row.secret_enc.includes('naver-secret'), '암호화 보관');
  assert.equal(hits.filter((h) => h.path === '/naver/stats' && (h.q.ids ?? '').includes('cmp-a')).length, 7, '최근 7일 하루씩(캠페인)');
  // #98 ③ 키워드/소재: 광고그룹 → 키워드·소재 → /stats(키워드·소재 id) → 표
  assert.equal(r.sync.items, 3, JSON.stringify(r.sync));
  const kw = await ctx.staffA.client.ok('GET', '/api/marketing/ads?days=7');
  assert.deepEqual(kw.keywords.map((k) => [k.item_name, k.cost, k.adgroup_name, k.campaign_name]), [['커뮤니티 위탁', 15000, '동탄 그룹', '파워링크 본점'], ['헬스장 운영', 10000, '동탄 그룹', '파워링크 본점']], '키워드 광고비 순');
  assert.deepEqual(kw.creatives.map((k) => [k.item_name, k.clicks]), [['아파트 커뮤니티 전문 운영', 50]]);
  assert.equal((await ctx.staffA.client.ok('GET', '/api/marketing/ads?days=7&provider=google')).keywords.length, 0, '매체 필터');
  const ov = await ctx.staffA.client.ok('GET', '/api/marketing/ads?days=7');
  assert.deepEqual([ov.totals.impressions, ov.totals.clicks, ov.totals.cost, ov.totals.conversions], [1000, 50, 25000, 2]);
  assert.equal(ov.campaigns[0].campaign_name, '파워링크 본점'); assert.equal(ov.canEdit, false); assert.equal(ov.callbacks, null, '직원은 콜백 주소 없음');
  await sql`update users set platform_admin = false where id = ${ctx.ownerId}`;
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/ads')).callbacks, null, '플랫폼 관리자가 아닌 회사 관리자에게는 콘솔 값 숨김');
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  assert.match((await ctx.owner.ok('GET', '/api/marketing/ads')).callbacks.google, /\/api\/marketing\/ads\/callback\/google$/);
  assert.match((await ctx.owner.ok('GET', '/api/marketing/ads')).callbacks.metaPublish, /\/api\/marketing\/publish\/callback\/meta$/, 'Meta OAuth 리디렉션 URI 두 개(광고 계정·게시)');
  assert.ok(!JSON.stringify(ov).includes('naver-secret') && !JSON.stringify(ov).includes('naver-license'), '비밀값 미노출');
  // 다시 읽어도 덮어쓰기(중복 없음)
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  assert.equal((await sql`select count(*)::int n from mkt_ad_stats`)[0].n, 1);
  assert.equal((await sql`select count(*)::int n from mkt_ad_items`)[0].n, 3, '키워드·소재도 덮어쓰기');
  assert.equal((await ctx.staffB.client.req('GET', '/api/marketing/ads')).status, 404, '미배정 직원');
});

test('Meta·Google OAuth 연결 → 계정 등록·성과', async () => {
  const go = await ctx.owner.get('/api/marketing/ads/connect/meta');
  assert.equal(go.status, 302);
  const loc = new URL(go.headers.get('location'));
  assert.equal(loc.pathname, '/fbdialog'); assert.equal(loc.searchParams.get('scope'), 'ads_read');
  assert.equal((await ctx.staffA.client.get('/api/marketing/ads/connect/meta')).status, 403, '직원은 연결 못 함');
  const bad = await ctx.owner.get('/api/marketing/ads/callback/meta?code=c&state=wrong');
  assert.match(bad.headers.get('location'), /error=/);
  const cb = await ctx.owner.get(`/api/marketing/ads/callback/meta?code=c1&state=${loc.searchParams.get('state')}`);
  assert.match(cb.headers.get('location'), /\/s\/marketing\/connections\?connected=meta&count=1/);
  const g = new URL((await ctx.owner.get('/api/marketing/ads/connect/google')).headers.get('location'));
  assert.equal(g.searchParams.get('access_type'), 'offline');
  const gcb = await ctx.owner.get(`/api/marketing/ads/callback/google?code=g1&state=${g.searchParams.get('state')}`);
  assert.match(gcb.headers.get('location'), /connected=google&count=1/);
  assert.equal(hits.find((h) => h.path.endsWith('googleAds:search')).h['developer-token'], 'dev-token');
  assert.match(hits.find((h) => h.path.endsWith('googleAds:search')).path, /^\/gads\/v22\//, '종료 버전(HTML 404)을 건너뛰고 v22 사용');
  const ov = await ctx.owner.ok('GET', '/api/marketing/ads?days=7');
  assert.equal(ov.accounts.length, 3);
  const by = Object.fromEntries(ov.campaigns.map((c) => [c.campaign_name, c]));
  assert.equal(by['가을 리드'].conversions, 3, 'Meta 전환 = 리드만(링크 클릭 제외)');
  assert.equal(by['검색 캠페인'].cost, 12000, 'Google 비용 = micros / 1,000,000');
  assert.equal(ov.totals.cost, 25000 + 30000 + 12000);
  // #98 ③ 구글 키워드(keyword_view)·광고(ad_group_ad) + Meta 광고(level=ad)
  const kws = Object.fromEntries(ov.keywords.map((k) => [k.item_name, k]));
  assert.equal(kws['워크인 업무앱'].cost, 9000); assert.equal(kws['워크인 업무앱'].adgroup_name, '브랜드 그룹');
  const ads = Object.fromEntries(ov.creatives.map((k) => [k.item_name, k]));
  assert.equal(ads['가을 리드 영상 A'].conversions, 3); assert.equal(ads['가을 리드 영상 A'].adgroup_name, '30대 여성');
  assert.ok(ads['RESPONSIVE_SEARCH_AD 8001'], '이름 없는 구글 광고는 종류+id'); assert.equal(ads['RESPONSIVE_SEARCH_AD 8001'].cost, 12000);
  // 로컬 검수 10/19: Google 403 은 오류 상세(errorCode 종류=값)와 원인 안내를 계정 줄에 남김
  gads403 = true;
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  gads403 = false;
  const [gerr] = await sql`select status, last_error from mkt_ad_accounts where provider = 'google'`;
  assert.match(gerr.last_error ?? '', /authorizationError=DEVELOPER_TOKEN_NOT_APPROVED/, JSON.stringify(gerr));
  assert.match(gerr.last_error, /기본\(Basic\) 액세스/);
  // 대표 12/13: 구글에서 정지된 계정(본인 인증 등)은 '연결됨' 대신 '정지됨' — 성과 읽기는 돼도 매체 상태로 표시, 홈 연결 점검도 고객 말로
  gSuspended = true;
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  { const g = (await ctx.owner.ok('GET', '/api/marketing/ads?days=7')).accounts.find((a) => a.provider === 'google');
    assert.equal(g.platform_status, 'suspended', JSON.stringify(g)); assert.match(g.platform_label, /정지/);
    const h = (await ctx.owner.ok('GET', '/api/marketing/overview')).channels.find((c) => c.key === 'ads_google');
    assert.equal(h.state, 'broken'); assert.match(h.plain, /정지/);
    assert.equal((await ctx.owner.ok('GET', '/api/marketing/ads?days=7')).accounts.find((a) => a.provider === 'meta').platform_status, null, '메타 정상(1) = 표시 없음'); }
  gSuspended = false;
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/ads?days=7')).accounts.find((a) => a.provider === 'google').platform_status, null, '풀리면 표시도 사라짐');
  // 로컬 12/13 메타 동기화 실패: 메타 오류 코드·안내·토큰 검사를 남기고, 마지막 성공 시각은 그대로, 잔액은 '오래된 값'
  const meta = ov.accounts.find((a) => a.provider === 'meta');
  assert.ok(meta.last_ok_at, '성공한 읽기는 마지막 성공 시각을 남김');
  await sql`insert into mkt_ad_balances (tenant, provider, label, account_id, balance_krw, currency, source, checked_at) select tenant, 'meta', label, id, 150000, 'KRW', 'api', now() from mkt_ad_accounts where id = ${meta.id}`;
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/ads/balances')).balances.find((b) => b.provider === 'meta').stale, false, '정상 계정·방금 읽은 잔액');
  const [{ last_ok_at: okBefore }] = await sql`select last_ok_at from mkt_ad_accounts where id = ${meta.id}`; // 위 구글 403 읽기 때 메타는 다시 성공
  metaFail = true;
  const sy = await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  metaFail = false;
  assert.ok(sy.results.some((r) => r.id === meta.id && r.error), JSON.stringify(sy));
  const [merr] = await sql`select status, last_error, last_ok_at, last_sync_at from mkt_ad_accounts where id = ${meta.id}`;
  assert.equal(merr.status, 'error');
  assert.match(merr.last_error, /\[meta=200\]/, merr.last_error);
  assert.match(merr.last_error, /앱의 호출을 막았습니다/);
  assert.match(merr.last_error, /토큰 검사: 무효 · 메타 190\/458 .* · 만료 없음 · 데이터 접근 만료 \d{4}-\d{2}-\d{2} · ads_read 있음 · ads_management 없음/, merr.last_error);
  assert.ok(!merr.last_error.includes('meta-secret') && !merr.last_error.includes('meta-long'), '앱 비밀값·토큰은 남기지 않음');
  assert.equal(new Date(merr.last_ok_at).getTime(), new Date(okBefore).getTime(), '실패는 마지막 성공 시각을 바꾸지 않음');
  assert.ok(new Date(merr.last_sync_at) > new Date(merr.last_ok_at), '마지막 시도는 갱신');
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/ads/balances')).balances.find((b) => b.provider === 'meta').stale, true, '읽기 실패 계정의 잔액은 오래된 값');
  assert.equal(hits.filter((h) => h.path === '/graph/debug_token').length, 1, '토큰 검사는 실패한 메타 계정만');
  // 로컬 12/13 2차: 다시 연결할 때 광고 읽기(ads_read)를 빼고 허락하면 연결하지 않고 저장된 토큰도 그대로
  const [{ secret_enc: secBefore }] = await sql`select secret_enc from mkt_ad_accounts where id = ${meta.id}`;
  const go2 = new URL((await ctx.owner.get('/api/marketing/ads/connect/meta')).headers.get('location'));
  noAdsRead = true;
  const cb2 = await ctx.owner.get(`/api/marketing/ads/callback/meta?code=c2&state=${go2.searchParams.get('state')}`);
  noAdsRead = false;
  assert.match(decodeURIComponent(cb2.headers.get('location')), /error=광고 읽기 권한\(ads_read\)을 허락하지 않아 연결하지 않았습니다/);
  assert.equal((await sql`select secret_enc from mkt_ad_accounts where id = ${meta.id}`)[0].secret_enc, secBefore, '기존 토큰 덮어쓰지 않음');
  // 로컬 12/13: [다시 불러오기]가 잔액도 지금 읽음 — 선불 계정은 결제 수단의 사용 가능 잔액
  const metaBalRow = async () => (await ctx.owner.ok('GET', '/api/marketing/ads/balances')).balances.find((b) => b.provider === 'meta');
  metaBal = { currency: 'KRW', is_prepay_account: true, funding_source_details: { id: 'fs1', type: 20, display_string: '사용 가능한 잔액(₩98,000 KRW)' } };
  let sy2 = await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  assert.equal(sy2.balances.failed.filter((f) => f.label === meta.label).length, 0, JSON.stringify(sy2.balances)); // 가짜 네이버는 비즈머니가 없어 그 줄만 실패
  let mb = await metaBalRow();
  assert.equal(mb.balance, 98000, JSON.stringify(mb)); assert.equal(mb.source, 'api'); assert.equal(mb.stale, false); assert.equal(mb.note, null);
  // 후불·지출 한도 없음 = 못 읽음 → 까닭을 잔액 줄과 결과에 남김(값은 그대로)
  metaBal = { currency: 'KRW', is_prepay_account: false, amount_spent: '30000' };
  sy2 = await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  assert.match(sy2.balances.failed.map((f) => f.reason).join(), /지출 한도가 없어/);
  mb = await metaBalRow(); assert.equal(mb.balance, 98000); assert.match(mb.note, /지출 한도가 없어/);
  metaBal = { currency: 'KRW', spend_cap: '200000', amount_spent: '30000' };
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  mb = await metaBalRow(); assert.equal(mb.balance, 170000, '지출 한도 − 지출'); assert.equal(mb.note, null, '읽으면 까닭 지움');
  metaBal = null;
  // 이름 없이 번호만 보이던 계정: 동기화 때 이름을 채움(소유 비즈니스) — 사람이 바꾼 이름은 그대로
  await sql`update mkt_ad_accounts set label = external_id where id = ${meta.id}`;
  metaName = { id: 'act_998877', name: '', business: { id: 'b1', name: '다짐 비즈니스' } };
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  assert.equal((await sql`select label from mkt_ad_accounts where id = ${meta.id}`)[0].label, '이름 없는 광고 계정 · 다짐 비즈니스 998877');
  metaName = { id: 'act_998877', name: '바뀐 이름' };
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  assert.equal((await sql`select label from mkt_ad_accounts where id = ${meta.id}`)[0].label, '바뀐 이름', '우리가 붙인 기본 이름은 메타에 이름이 생기면 바뀜');
  await sql`update mkt_ad_accounts set label = '우리 메타' where id = ${meta.id}`;
  metaName = { id: 'act_998877', name: '또 바뀐 이름' };
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  assert.equal((await sql`select label from mkt_ad_accounts where id = ${meta.id}`)[0].label, '우리 메타', '사람이 붙인 이름은 그대로');
  // 로컬 12/13 3차: 이름 안 지은 계정은 Meta 가 이름 칸에 번호를 줌 → 번호는 이름 없음으로 보고 소유 비즈니스 번호로 채움
  await sql`update mkt_ad_accounts set label = external_id where id = ${meta.id}`;
  metaName = 'id-as-name';
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  assert.equal((await sql`select label from mkt_ad_accounts where id = ${meta.id}`)[0].label, '이름 없는 광고 계정 · 비즈니스 1295002849332219 998877');
  // 로컬 12/13 2차: 다른 비즈니스 소유 계정 — 비즈니스 이름을 못 읽어도(권한 없음) 소유 비즈니스 번호로 이름을 채움
  await sql`update mkt_ad_accounts set label = external_id where id = ${meta.id}`;
  metaName = 'other-biz';
  await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
  assert.equal((await sql`select label from mkt_ad_accounts where id = ${meta.id}`)[0].label, '이름 없는 광고 계정 · 비즈니스 1295002849332219 998877');
  metaName = null;
  // 연결 끊기 = 성과도 삭제
  await ctx.owner.ok('DELETE', `/api/marketing/ads/accounts/${meta.id}`);
  assert.equal((await sql`select count(*)::int n from mkt_ad_stats where account_id = ${meta.id}`)[0].n, 0);
  assert.equal((await sql`select count(*)::int n from mkt_ad_items where account_id = ${meta.id}`)[0].n, 0, '키워드·소재도 함께 삭제');
});

test('게시 채널: 켜기/끄기·Meta [연결](페이지+인스타)·점검 안내·토큰 비노출·끊기·데이터 삭제 콜백', async () => {
  const ch = await ctx.staffA.client.ok('GET', '/api/marketing/publish/channels');
  assert.equal(ch.canEdit, false); assert.equal(ch.tech, null);
  const ig0 = ch.channels.find((c) => c.key === 'instagram');
  assert.deepEqual([ig0.enabled, ig0.mode, ig0.ready], [true, 'helper', true], '심사 전에는 도우미');
  assert.equal(ch.metaDevMode, true, '라이브 전환 전에는 개발 모드 안내');
  assert.equal(ch.channels.find((c) => c.key === 'threads').enabled, false);
  assert.equal((await ctx.staffA.client.req('PUT', '/api/marketing/publish/channels', { channel: 'threads', enabled: true })).status, 403);
  await ctx.owner.ok('PUT', '/api/marketing/publish/channels', { channel: 'threads', enabled: true });
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/publish/channels')).channels.find((c) => c.key === 'threads').enabled, true);
  assert.equal((await ctx.staffA.client.get('/api/marketing/publish/connect/meta')).status, 403, '직원은 연결 못 함');
  const go = new URL((await ctx.owner.get('/api/marketing/publish/connect/meta')).headers.get('location'));
  assert.match(go.searchParams.get('scope'), /instagram_content_publish/);
  assert.match(go.searchParams.get('redirect_uri'), /\/api\/marketing\/publish\/callback\/meta$/);
  const cb = await ctx.owner.get(`/api/marketing/publish/callback/meta?code=p1&state=${go.searchParams.get('state')}`);
  assert.match(cb.headers.get('location'), /published=meta&pages=2&ig=1&warn=2/);
  const rows = await sql`select provider, external_id, token_enc, owner_ext_id, info from mkt_publish_accounts order by provider, external_id`;
  assert.deepEqual(rows.map((r) => `${r.provider}:${r.external_id}`), ['meta_fb:page-1', 'meta_fb:page-2', 'meta_ig:ig-1']);
  assert.ok(rows.every((r) => r.token_enc.startsWith('v1.') && !r.token_enc.includes('page-token')), '토큰 암호화');
  await sql`update users set platform_admin = false where id = ${ctx.ownerId}`;
  const ch2 = await ctx.owner.ok('GET', '/api/marketing/publish/channels');
  assert.ok(!JSON.stringify(ch2).includes('page-token'), '토큰 비노출');
  const fb = ch2.channels.find((c) => c.key === 'facebook');
  const p2 = fb.accounts.find((a) => a.label === '다짐 2호점');
  assert.equal(p2.warnings.length, 2, '관리자 아님 + 인스타 없음'); assert.match(p2.warnings.join(), /관리자/); assert.match(p2.warnings.join(), /비즈니스/);
  assert.equal(fb.accounts.find((a) => a.label === '다짐 본점').warnings.length, 0);
  assert.equal(ch2.channels.find((c) => c.key === 'instagram').accounts[0].label, '@dagym_main');
  assert.equal(ch2.tech, null, '회사 관리자에게도 기술 값 숨김');
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  assert.match((await ctx.owner.ok('GET', '/api/marketing/publish/channels')).tech.metaDeletion, /\/api\/marketing\/publish\/meta\/data-deletion$/);
  // 끊기 = 토큰 삭제
  await ctx.owner.ok('DELETE', `/api/marketing/publish/accounts/${p2.id}`);
  assert.equal((await sql`select count(*)::int n from mkt_publish_accounts where external_id = 'page-2'`)[0].n, 0);
  // Meta 데이터 삭제 콜백: 서명 틀리면 400, 맞으면 그 사용자 연결 전부 삭제
  const b64 = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const payload = b64(JSON.stringify({ algorithm: 'HMAC-SHA256', user_id: 'fb-user-77' }));
  const post = (sr) => fetch(`${BASE}/api/marketing/publish/meta/data-deletion`, { method: 'POST', body: new URLSearchParams({ signed_request: sr }) });
  assert.equal((await post(`${b64('bad')}.${payload}`)).status, 400);
  const ok = await post(`${b64(createHmac('sha256', 'meta-secret').update(payload).digest())}.${payload}`);
  assert.equal(ok.status, 200); const j = await ok.json();
  assert.ok(j.confirmation_code && j.url.includes(j.confirmation_code));
  assert.equal((await sql`select count(*)::int n from mkt_publish_accounts`)[0].n, 0);
  // 삭제 상태 확인 주소(처리방침 #data-deletion)에 확인 코드 표시
  assert.match(j.url, /\/data-deletion\?code=/);
  const page = await (await fetch(j.url.replace(/^https?:\/\/[^/]+/, BASE))).text();
  assert.ok(page.includes('처리 완료') && page.includes(j.confirmation_code), '확인 코드로 상태 조회');
  assert.ok((await (await fetch(`${BASE}/data-deletion?code=deadbeef`)).text()).includes('찾지 못했습니다'));
  const g = await fetch(`${BASE}/api/marketing/publish/meta/data-deletion`, { redirect: 'manual' });
  assert.equal(g.status, 302); assert.match(g.headers.get('location'), /\/data-deletion$/);
  assert.equal((await fetch(`${BASE}/data-deletion`)).status, 200, '로그인 없이 200');
});

