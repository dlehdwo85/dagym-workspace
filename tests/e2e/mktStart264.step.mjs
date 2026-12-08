// #264-2 M1(대표 12/09 '새 고객은 참고 업체·자료 종류·원하는 방향 3가지로 시작'): 마케팅 홈 '마케팅 시작' 카드 화면 흐름
// 서버 동작(브랜드·규칙 만들기·권한)은 API 시험 mkt-start-264 가 본다 — 여기서는 회사 자료를 바꾸지 않도록 홈·시작 응답만 바꿔 끼워
// 카드가 보이고 · [시작]은 종류 고르기·한 줄 4자 전까지 잠기고 · 누르면 다음 할 일 3단계가 뜨는지만 본다(시안 만들기는 누르지 않음)
import assert from 'node:assert/strict';

export async function mktStart264({ owner, sql, BASE, SHOTS }) {
  const [sp0] = await sql`select spaces from tenants where id = 'default'`;
  if (!sp0.spaces.includes('marketing')) await sql`update tenants set spaces = array_append(spaces, 'marketing') where id = 'default'`;
  let posted = null;
  await owner.route('**/api/marketing/home', async (r) => {
    try { // 화면을 옮기는 사이 끊긴 요청은 넘어감
      if (r.request().method() !== 'GET') return await r.continue();
      const res = await r.fetch(); const j = await res.json();
      await r.fulfill({ response: res, json: { ...j, start: { show: true, brandName: '시험 회사' } } });
    } catch { /* 이미 끝난 요청 */ }
  });
  await owner.route('**/api/marketing/start', async (r) => {
    posted = r.request().postDataJSON();
    await r.fulfill({ json: { brandId: '00000000-0000-0000-0000-000000000001', brandName: '시험 회사', ai: 'skipped', aiWhy: 'AI 꺼짐', rules: 2, linked: 0, kinds: posted.kinds } });
  });
  // M1c(데스크톱 12/09 ①②): AI 동의 '아직 안 정함' 회사 — 카드 안 동의 줄 · 동의 창은 카드가 있는 동안 안 뜸
  let consent = null;
  await owner.route('**/api/account/ai-consent', async (r) => {
    try {
      if (r.request().method() === 'PUT') { consent = r.request().postDataJSON(); return await r.fulfill({ json: { state: 'agreed', at: new Date().toISOString(), version: 'e2e', stt: false } }); }
      await r.fulfill({ json: { state: consent?.agreed ? 'agreed' : 'none', at: null, version: 'e2e', stt: false } });
    } catch { /* 이미 끝난 요청 */ }
  });
  try {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      consent = null;
      await owner.setViewportSize({ width: w, height: h });
      await owner.goto(BASE + '/s/marketing');
      const card = owner.getByTestId('mkt-start'); await card.waitFor();
      await owner.getByTestId('mkt-start-ai').waitFor();
      await owner.waitForTimeout(3500);
      assert.equal(await owner.getByTestId('ai-consent-required').isVisible(), false, `${w} 시작 카드가 있는 동안 AI 동의 창이 덮지 않음`);
      assert.equal(await owner.getByTestId('onboarding').isVisible(), false, `${w} 첫 안내 창도 덮지 않음`);
      const go = owner.getByTestId('mkt-start-go');
      assert.equal(await go.isDisabled(), true, '[시작]은 한 줄 소개 전 잠김');
      const feed = owner.locator('[data-testid="mkt-start-kind"][data-kind="feed"]');
      assert.equal(await feed.getAttribute('aria-pressed'), 'true', '인스타 카드뉴스는 미리 골라 둠');
      await owner.getByTestId('mkt-start-ref').first().fill('@sample.studio');
      await owner.locator('[data-testid="mkt-start-kind"][data-kind="blog"]').click();
      await owner.getByTestId('mkt-start-line').fill('동네');
      assert.equal(await go.isDisabled(), true, '한 줄 4자 전에는 잠김');
      await owner.getByTestId('mkt-start-line').fill('동네 필라테스 체험 수업');
      assert.equal(await go.isDisabled(), false, '종류 + 한 줄이면 [시작] 켜짐');
      await feed.click(); await owner.locator('[data-testid="mkt-start-kind"][data-kind="blog"]').click();
      assert.equal(await go.isDisabled(), true, '종류를 모두 빼면 잠김');
      await feed.click(); await owner.locator('[data-testid="mkt-start-kind"][data-kind="blog"]').click();
      assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${w} 가로 넘침 없음`);
      await owner.screenshot({ path: `${SHOTS}/264-mkt-start-${w}.png`, fullPage: w === 390 });
      if (w === 1440) await owner.getByTestId('mkt-start-ai').locator('input[type=checkbox]').check(); // 넓은 화면은 카드에서 동의, 휴대폰은 다음 할 일 0번
      await go.click();
      await owner.getByTestId('mkt-start-next').waitFor();
      assert.equal(consent?.agreed ?? null, w === 1440 ? true : null, '체크했을 때만 동의 저장');
      if (w !== 1440) await owner.getByTestId('mkt-start-step-ai').waitFor({ timeout: 8000 }).catch(() => {}); // 동의 상태는 카드가 뜬 뒤 불러옴
      else await owner.waitForTimeout(800);
      assert.equal(await owner.getByTestId('mkt-start-step-ai').isVisible(), w !== 1440, '동의 안 했으면 0번 AI 동의 켜기');
      assert.equal(await owner.getByTestId('mkt-start-drafts').isDisabled(), w !== 1440, '동의 전에는 [첫 시안 만들기] 잠김');
      assert.deepEqual(posted.kinds, ['feed', 'blog'], '고른 종류가 순서대로 감');
      assert.equal(posted.line, '동네 필라테스 체험 수업');
      assert.ok(await owner.getByTestId('mkt-start-drafts').isVisible(), '다음 할 일: [첫 시안 만들기]');
      await owner.getByTestId('mkt-start-close').click();
    }
  } finally {
    await owner.unroute('**/api/marketing/home'); await owner.unroute('**/api/marketing/start'); await owner.unroute('**/api/account/ai-consent');
    if (!sp0.spaces.includes('marketing')) await sql`update tenants set spaces = ${sp0.spaces} where id = 'default'`;
  }
}
