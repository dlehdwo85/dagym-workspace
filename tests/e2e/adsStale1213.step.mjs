// 로컬 12/13 메타 동기화 실패(12/12부터 두 연결 모두 'Cannot call API for app …' — 화면이 11/29 값을 최신처럼 보임):
// 읽기 실패 계정은 연결 계정 줄에 '마지막 성공 · 마지막 시도'와 원인 안내(메타 코드·토큰 검사), 잔액에 '오래된 값', 광고 성과 맨 위에 경고. 원인 기록은 API 시험(marketing-ads)
import assert from 'node:assert/strict';

export async function adsStale1213({ owner, ctx, sql, BASE }) {
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  const LABEL = 'E2E 메타 실패 계정';
  const ERR = '광고 API 오류 400 graph.facebook.com/v26.0/act_9/insights Cannot call API for app 1 on behalf of user 2 [meta=200] — 메타가 이 앱의 호출을 막았습니다(앱 제거·권한 회수·앱이 개발 모드·데이터 사용 확인 미완 중 하나) — 아래 토큰 검사 결과로 구분 | 토큰 검사: 무효 · 메타 190/458 The user has not authorized application 1. · 만료 없음 · 데이터 접근 만료 2026-12-30 · ads_read 있음';
  const [a] = await sql`insert into mkt_ad_accounts (tenant, provider, external_id, label, status, last_sync_at, last_ok_at, last_error)
    values ('default', 'meta', 'e2e-stale-1213', ${LABEL}, 'error', now(), '2026-11-29 09:00+09', ${ERR}) returning id`;
  // 로컬 12/13 2차 운영 실제 결과: 토큰 유효 · ads_read 없음 → '광고 읽기 권한이 빠졌습니다' 안내
  const LABEL2 = 'E2E 메타 권한 빠짐';
  const ERR2 = '광고 API 오류 400 graph.facebook.com/v26.0/act_8/insights Cannot call API for app 1 on behalf of user 2 [meta=200] — 메타가 이 앱의 호출을 막았습니다(앱 제거·권한 회수·앱이 개발 모드·데이터 사용 확인 미완 중 하나) — 아래 토큰 검사 결과로 구분 | 토큰 검사: 유효 · 만료 2027-01-28 · 데이터 접근 만료 2027-02-27 · ads_read 없음 · ads_management 없음';
  const [a2] = await sql`insert into mkt_ad_accounts (tenant, provider, external_id, label, status, last_sync_at, last_error) values ('default', 'meta', 'e2e-stale-1213b', ${LABEL2}, 'error', now(), ${ERR2}) returning id`;
  await sql`insert into mkt_ad_balances (tenant, provider, label, account_id, balance_krw, currency, source, checked_at) values ('default', 'meta', ${LABEL}, ${a.id}, 150000, 'KRW', 'api', '2026-11-29 09:00+09')`;
  try {
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/s/marketing/connections`);
    const li = owner.locator('[data-testid="ads-account"]', { hasText: LABEL }); await li.waitFor();
    assert.match(await li.getByTestId('ads-account-lastok').innerText(), /마지막 성공 .*11.*29.*마지막 시도/);
    const why = await li.getByTestId('ads-account-error').innerText();
    assert.match(why, /앱의 호출을 막았습니다/); assert.match(why, /토큰 검사: 무효 · 메타 190\/458/);
    const why2 = await owner.locator('[data-testid="ads-account"]', { hasText: LABEL2 }).getByTestId('ads-account-error').innerText();
    assert.match(why2, /^광고 읽기 권한\(ads_read\)이 빠졌습니다 — 연결 계정 › \[Meta 광고\(페이스북·인스타그램\) 연결\]/); assert.match(why2, /meta 200 · 토큰 검사: 유효/);
    assert.match(await owner.locator('[data-testid="ads-account"]', { hasText: LABEL2 }).getByTestId('ads-account-lastok').innerText(), /마지막 성공 없음/);
    const bal = owner.locator('[data-testid="ads-balance"]', { hasText: LABEL });
    await bal.getByTestId('ads-balance-stale').waitFor();
    await owner.goto(`${BASE}/s/marketing/ads`);
    const warn = owner.getByTestId('ads-stale-warn'); await warn.waitFor();
    assert.match(await warn.innerText(), new RegExp(`${LABEL}\\(마지막 성공 .*11.*29`));
    await owner.setViewportSize({ width: 390, height: 844 }); await owner.goto(`${BASE}/s/marketing/connections`); await li.waitFor();
    const over = await owner.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 1, `휴대폰 폭에서 옆으로 ${over}px 넘침`);
  } finally {
    await owner.setViewportSize({ width: 1366, height: 900 });
    await sql`delete from mkt_ad_balances where account_id = ${a.id}`;
    await sql`delete from mkt_ad_accounts where id = any(${[a.id, a2.id]})`;
  }
}
