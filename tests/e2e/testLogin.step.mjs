// #192(대표 12/04 승인 ⓑ): 검수용 시험 회사 직원 [로그인 링크] → 다른 브라우저에서 [들어가기] → 그 직원으로 들어감 · 한 번 쓰면 끝 · 보통 회사는 단추 없음
import assert from 'node:assert/strict';

export async function testLogin1204({ owner, ctx, sql, BASE, SHOTS, browser }) {
  const T = await ctx.owner.ok('POST', '/api/platform/tenants', { company: 'E2E 검수 시험 1204', ownerName: '검수대표', ownerEmail: 'qa-e2e@t1204.test', isTest: true });
  const plain = await ctx.owner.ok('POST', '/api/platform/tenants', { company: 'E2E 보통 고객 1204', ownerName: '보대표', ownerEmail: 'boss-e2e@plain1204.kr' });
  await owner.setViewportSize({ width: 1366, height: 900 });
  // 보통 회사 상세에는 [로그인 링크]가 없다
  await owner.goto(`${BASE}/platform?tenant=${plain.tenant}`);
  await owner.getByTestId('company-detail').waitFor();
  await owner.getByTestId('company-detail').getByText('boss-e2e@plain1204.kr').first().waitFor();
  assert.equal(await owner.getByTestId('test-login-make').count(), 0, '보통 회사에는 로그인 링크 단추 없음');
  await owner.keyboard.press('Escape');
  // 시험 회사 상세 → 대표(초대 대기) 줄 [로그인 링크] → 주소·30분 안내
  await owner.goto(`${BASE}/platform?tenant=${T.tenant}`);
  const d = owner.getByTestId('company-detail'); await d.waitFor();
  await d.getByTestId('test-login-make').first().click();
  const box = d.getByTestId('test-login-box'); await box.waitFor();
  const url = await box.getByTestId('test-login-url').inputValue();
  assert.match(url, /\/test-login#[A-Za-z0-9_-]{30,}$/);
  assert.match(await box.innerText(), /30분 안에 한 번만/);
  await owner.screenshot({ path: `${SHOTS}/192-test-login-link.png` });
  await owner.keyboard.press('Escape');
  // 다른 브라우저(쿠키 없음): 주소를 열면 저절로 들어가지 않음 → [들어가기] → 홈 · 주소에서 토큰이 지워짐
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const p = await c.newPage();
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    await p.goto(BASE + path);
    await p.getByTestId('test-login-go').waitFor();
    assert.ok(!p.url().includes('#'), '토큰은 읽자마자 주소에서 지움');
    const [s0] = await sql`select count(*)::int n from sessions s join users u on u.id = s.user_id where u.email = 'qa-e2e@t1204.test'`;
    assert.equal(s0.n, 0, '[들어가기] 전에는 로그인 안 됨');
    await p.screenshot({ path: `${SHOTS}/192-test-login-page.png` });
    await p.getByTestId('test-login-go').click();
    await p.waitForURL((u) => !u.pathname.startsWith('/test-login'), { timeout: 20000 });
    const me = await p.evaluate(() => fetch('/api/auth/me').then((r) => r.json()));
    assert.equal(me.user?.email, 'qa-e2e@t1204.test', '그 직원으로 들어감');
    const [u] = await sql`select status from users where email = 'qa-e2e@t1204.test'`;
    assert.equal(u.status, 'active', '초대 대기 → 활성');
    // 같은 주소 두 번째는 안 됨(1회용)
    const p2 = await (await browser.newContext({ locale: 'ko-KR' })).newPage();
    await p2.goto(BASE + path);
    await p2.getByTestId('test-login-go').click();
    await p2.getByTestId('test-login-error').waitFor();
    await p2.context().close();
  } finally { await c.close(); }
}
