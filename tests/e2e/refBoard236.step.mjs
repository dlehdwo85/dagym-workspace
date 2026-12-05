// #236(대표 12/05 밤 '레퍼런스 보드 … 이미지를 클릭할 수 있게 · url 로 들어가 볼 수 있게 · 브랜드별로 정리 — 지금은 뒤죽박죽'):
// 브랜드 칩·브랜드별 묶음(미지정은 맨 뒤) · 주소에 둠(새로 고침해도 그대로) · 업체 거르기 · 그림 누르면 크게(여러 장 넘기기) · [출처 열기](새 창·noopener)
// · 상세 창 그림 크게 · 업체·출처 고치기(잘못된 주소 막음) · 375·412·1024·1880 네 폭 보드·크게 보기·고치기 화면 겹침 0(대표 11/26 상시 규칙)
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { findOverlaps, findWordBreaks, overlapText } from './overlap.mjs';

const WIDTHS = [375, 412, 1024, 1880];
const png = async (rgb) => `data:image/png;base64,${(await sharp({ create: { width: 400, height: 500, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer()).toString('base64')}`;
const sel = (id) => `article:has([data-ref="${id}"])`;

export async function refBoard236({ browser, ctx, sql, BASE, SHOTS, login }) {
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  const [first] = await sql`select id from mkt_brands where tenant = 'default' order by created_at limit 1`;
  const B1 = first?.id ?? (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '참고시험 첫 브랜드' })).id;
  const B2 = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '참고시험 둘째 브랜드' })).id;
  const B3 = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '참고시험 빈 브랜드' })).id; // #238: 레퍼런스 0건 — 칩 숨김
  const LONG = '참고시험 피트니스 앤 웰니스 센터 강남 본점 리뉴얼 오픈 기념 공식 계정';
  const URLA = 'https://example.test/reference/posts/2026/12/very-long-path-for-overlap-check-and-truncation?utm_source=board&id=1234567890';
  const post = (b) => ctx.owner.ok('POST', '/api/marketing/references', { confirm: true, ...b });
  const A = (await post({ images: [await png([230, 200, 180]), await png([180, 200, 230])], brandId: B1, company: LONG, sourceUrl: URLA, sourceNote: '피드 캡처 두 장 — 표지와 두 번째 장' })).id;
  const B = (await post({ images: [await png([200, 230, 200])], brandId: B2, company: '참고시험 짐', sourceUrl: 'https://example.test/b' })).id;
  const C = (await post({ images: [await png([220, 220, 220])] })).id; // 브랜드·업체·주소 없음
  const groupsNow = (p) => p.getByTestId('ref-group').evaluateAll((els) => els.map((e) => e.dataset.brand));

  const pc = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce' });
  let state;
  try {
    const p = await login(pc, 'ceo@dagym.test', 'owner-pass-1234');
    state = await pc.storageState();
    await p.goto(`${BASE}/s/marketing/references`);
    await p.getByTestId('ref-brand-chips').waitFor({ timeout: 20_000 });
    const chips = await p.getByTestId('ref-brand-chip').evaluateAll((els) => els.map((e) => e.dataset.brand));
    assert.equal(chips[0], 'all'); for (const id of [B1, B2, 'none']) assert.ok(chips.includes(id), `브랜드 칩 ${id} — ${chips.join()}`);
    assert.ok(!chips.includes(B3), `#238 레퍼런스 0건 브랜드 칩은 숨김 — ${chips.join()}`);
    const g0 = await groupsNow(p);
    assert.ok(g0.includes(B1) && g0.includes(B2) && g0.at(-1) === 'none', `브랜드별 묶음 · 미지정은 맨 뒤 — ${g0.join()}`);
    assert.ok(await p.locator(`[data-testid="ref-group"][data-brand="none"] [data-ref="${C}"]`).count(), '브랜드 없는 것은 미지정 묶음에');
    // 카드: 업체 이름 · [출처 열기] 새 창
    assert.equal(await p.locator(`${sel(A)} [data-testid="ref-company"]`).innerText(), LONG);
    const link = p.locator(`${sel(A)} [data-testid="ref-source"]`);
    assert.equal(await link.getAttribute('href'), URLA); assert.equal(await link.getAttribute('target'), '_blank');
    assert.match(await link.getAttribute('rel'), /noopener/); assert.match(await link.innerText(), /출처 열기 · example\.test/);
    assert.equal(await p.locator(`${sel(C)} [data-testid="ref-source"]`).count(), 0, '주소 없으면 링크 없음');
    // 브랜드 칩 → 그 브랜드만 · 주소(rb)에 둠 → 새로 고침해도 그대로
    await p.locator(`[data-testid="ref-brand-chip"][data-brand="${B2}"]`).click();
    await p.waitForFunction((b) => [...document.querySelectorAll('[data-testid="ref-group"]')].map((e) => e.dataset.brand).join() === b, B2, { timeout: 10_000 });
    await p.waitForURL(new RegExp(`rb=${B2}`), { timeout: 10_000 });
    await p.reload(); await p.getByTestId('ref-group').first().waitFor({ timeout: 20_000 });
    assert.deepEqual(await groupsNow(p), [B2], '새로 고침해도 같은 브랜드');
    assert.deepEqual(await p.getByTestId('ref-card').evaluateAll((els) => els.map((e) => e.dataset.ref)), [B]);
    // #238: 주소로 0건 브랜드를 고르면 그 칩만 보이고 빈 자리 대신 안내 · [전체 보기]로 돌아감
    await p.goto(`${BASE}/s/marketing/references?rb=${B3}`);
    await p.getByTestId('ref-empty-brand').waitFor({ timeout: 20_000 });
    assert.match(await p.getByTestId('ref-empty-brand').innerText(), /이 브랜드에는 아직 레퍼런스가 없습니다/);
    assert.equal(await p.locator(`[data-testid="ref-brand-chip"][data-brand="${B3}"]`).getAttribute('aria-pressed'), 'true');
    assert.equal(await p.getByTestId('ref-group').count(), 0);
    await p.getByTestId('ref-empty-all').click();
    await p.getByTestId('ref-group').first().waitFor({ timeout: 10_000 });
    await p.waitForFunction(() => !/[?&]rb=/.test(location.search), null, { timeout: 10_000 });
    assert.equal(await p.locator(`[data-testid="ref-brand-chip"][data-brand="${B3}"]`).count(), 0, '다른 브랜드로 가면 0건 칩은 다시 숨김');
    // 업체 거르기
    await p.getByTestId('ref-company-filter').selectOption(LONG);
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="ref-card"]').length === 1, null, { timeout: 10_000 });
    assert.equal(await p.getByTestId('ref-card').getAttribute('data-ref'), A);
    await p.getByTestId('ref-company-filter').selectOption('');
    await p.screenshot({ path: `${SHOTS}/236-ref-board-1440.png` });
    let ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
    // 그림 누르면 크게 — 두 장 넘기기 · [출처 열기]
    await p.locator(`${sel(A)} [data-testid="ref-zoom"]`).click();
    await p.getByTestId('ref-zoom-img').waitFor({ timeout: 10_000 });
    assert.match(await p.getByTestId('ref-zoom-img').getAttribute('src'), /\/image\/0$/);
    assert.equal(await p.getByTestId('ref-zoom-source').getAttribute('href'), URLA);
    assert.equal(await p.getByTestId('ref-zoom-source').getAttribute('target'), '_blank');
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction(() => /\/image\/1$/.test(document.querySelector('[data-testid="ref-zoom-img"]')?.getAttribute('src') ?? ''), null, { timeout: 5000 });
    await p.getByText('2 / 2').first().waitFor({ timeout: 5000 });
    await p.screenshot({ path: `${SHOTS}/236-ref-zoom-1440.png` });
    ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
    // 크게 보기 → 분석·만들기(상세) · 상세 창 그림 크게 · 출처
    await p.getByTestId('ref-zoom-detail').click();
    await p.getByTestId('ref-detail').waitFor({ timeout: 10_000 });
    assert.equal(await p.getByTestId('ref-detail-source').getAttribute('href'), URLA);
    await p.getByTestId('ref-detail-img').nth(1).click();
    await p.getByTestId('ref-detail-big').waitFor({ timeout: 5000 });
    assert.match(await p.locator('[data-testid="ref-detail-big"] img').getAttribute('src'), /\/image\/1$/);
    await p.getByTestId('ref-detail-big').click(); // 다시 누르면 작게
    await p.getByTestId('ref-detail-img').first().waitFor({ timeout: 5000 });
    // 업체·출처 고치기 — 잘못된 주소는 막고, 맞으면 저장 · 브랜드 옮기면 그 묶음으로
    await p.getByTestId('ref-edit-open').click();
    await p.getByTestId('ref-edit-url').fill('javascript:alert(1)');
    await p.getByTestId('ref-edit-save').click();
    await p.getByText('http:// 또는 https:// 로 시작하는 주소만').first().waitFor({ timeout: 5000 });
    assert.equal((await sql`select source_url from mkt_references where id = ${A}`)[0].source_url, URLA, '잘못된 주소는 저장 안 됨');
    await p.getByTestId('ref-edit-company').fill('참고시험 업체 고침');
    await p.getByTestId('ref-edit-url').fill('https://example.test/fixed');
    await p.getByTestId('ref-edit-brand').selectOption(B2);
    await p.getByTestId('ref-edit-save').click();
    await p.getByText('고쳤습니다').first().waitFor({ timeout: 10_000 });
    await p.getByTestId('ref-edit').waitFor({ state: 'detached', timeout: 10_000 });
    const [row] = await sql`select company, source_url, brand_id from mkt_references where id = ${A}`;
    assert.deepEqual([row.company, row.source_url, row.brand_id], ['참고시험 업체 고침', 'https://example.test/fixed', B2]);
    assert.equal(await p.getByTestId('ref-detail-source').getAttribute('href'), 'https://example.test/fixed', '상세 창도 바로 바뀜');
    await p.keyboard.press('Escape');
    await p.getByTestId('ref-detail').waitFor({ state: 'detached', timeout: 10_000 });
    assert.ok(await p.locator(`[data-testid="ref-group"][data-brand="${B2}"] [data-ref="${A}"]`).count(), '옮긴 브랜드 묶음에 보임');
    // 고친 값 되돌림(아래 네 폭 검사는 긴 업체 이름·긴 주소로)
    await ctx.owner.ok('PATCH', `/api/marketing/references/${A}`, { brandId: B1, company: LONG, sourceUrl: URLA });
  } finally { await pc.close(); }

  // 네 폭 × 보드 · 크게 보기 · 상세(고치기 펼침) — 겹침 0 · 휴대폰 폭은 낱말 중간 줄바꿈도
  for (const w of WIDTHS) {
    const mobile = w < 640;
    const c = await browser.newContext({ viewport: { width: w, height: mobile ? 844 : 900 }, ...(mobile ? { isMobile: true, hasTouch: true } : {}), locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', storageState: state });
    try {
      const p = await c.newPage();
      const check = async (what) => {
        await p.waitForTimeout(400);
        const res = await findOverlaps(p);
        if (mobile) { const wb = await findWordBreaks(p); res.count += wb.count; res.issues.push(...wb.issues); }
        if (res.count) await p.screenshot({ path: `${SHOTS}/236-overlap-${w}-${what}.png` }).catch(() => {});
        assert.equal(res.count, 0, `${w}폭 ${what}\n${overlapText(res)}`);
      };
      await p.goto(`${BASE}/s/marketing/references`);
      await p.locator(`${sel(A)} [data-testid="ref-source"]`).waitFor({ timeout: 20_000 });
      await check('board');
      if (w === 375 || w === 1880) await p.screenshot({ path: `${SHOTS}/236-ref-board-${w}.png` });
      await p.locator(`${sel(A)} [data-testid="ref-zoom"]`).click();
      await p.getByTestId('ref-zoom-img').waitFor({ timeout: 10_000 });
      await check('zoom');
      if (w === 375) await p.screenshot({ path: `${SHOTS}/236-ref-zoom-375.png` });
      await p.getByTestId('ref-zoom-detail').click();
      await p.getByTestId('ref-detail').waitFor({ timeout: 10_000 });
      await p.getByTestId('ref-edit-open').click();
      await p.getByTestId('ref-edit').waitFor({ timeout: 5000 });
      await p.getByTestId('ref-edit').scrollIntoViewIfNeeded();
      await check('edit');
      if (w === 375 || w === 1024) await p.screenshot({ path: `${SHOTS}/236-ref-edit-${w}.png` });
    } finally { await c.close(); }
  }
}
