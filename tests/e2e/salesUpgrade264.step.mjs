// #264 B(대표 12/09 '영업 파트 판매용 고도화'): ① PC 거르기 칸 글자 잘림 없음 ② 내부 문구 없음('숫자에 넣지 않음'·'영업관리는 보기 전용')
// ④ 영업 진행: PC 머리 한 줄(제목 왼쪽·단추 오른쪽) · 휴대폰은 [거르기] 하나로 접힘 ⑦ 새 회사 첫 화면 3단계(업종 → 지역 → 관심 사업 → 수집 시작)
import assert from 'node:assert/strict';

export async function salesUpgrade264({ owner, sql, BASE, SHOTS }) {
  // 이 단계만 따로 돌려도 영업 공간이 켜져 있게(끝나면 처음 상태로)
  const [sp0] = await sql`select spaces from tenants where id = 'default'`;
  if (!sp0.spaces.includes('sales')) await sql`update tenants set spaces = array_append(spaces, 'sales') where id = 'default'`;
  try {
  // ① ④ PC 1440: 영업 진행
  await owner.setViewportSize({ width: 1440, height: 900 });
  await owner.goto(BASE + '/s/sales/leads');
  const sort = owner.getByTestId('leads-sort'); await sort.waitFor();
  const st = await sort.evaluate((el) => { const c = getComputedStyle(el); return { pt: c.paddingTop, pb: c.paddingBottom, h: el.getBoundingClientRect().height, lh: parseFloat(c.lineHeight) || 0, fs: parseFloat(c.fontSize) }; });
  assert.deepEqual([st.pt, st.pb], ['0px', '0px'], '작은 고르기 칸 위아래 여백 0(글자 칸이 잘리지 않게)');
  assert.ok(st.h >= 30 && st.h >= st.fs * 1.25, `PC 높이 32px 안팎·글자보다 큼(${st.h})`);
  const head = owner.locator('[data-testid="sales-leads"] h1').first();
  const newBtn = owner.getByTestId('lead-new');
  if (await newBtn.count()) {
    const [a, b] = [await head.boundingBox(), await newBtn.boundingBox()];
    assert.ok(Math.abs((a.y + a.height / 2) - (b.y + b.height / 2)) < 14, 'PC: 제목과 [새 리드]가 한 줄');
  }
  assert.equal(await owner.getByTestId('leads-filter-toggle').isVisible(), false, 'PC 에는 [거르기] 단추 없음(칸이 그대로 보임)');
  await owner.screenshot({ path: `${SHOTS}/264-leads-1440.png`, clip: { x: 0, y: 0, width: 1440, height: 420 } });
  // ② 내부 문구 없음
  for (const path of ['/s/sales', '/s/sales/leads', '/s/sales/hub']) {
    await owner.goto(BASE + path); await owner.waitForTimeout(600);
    const txt = await owner.locator('main').innerText();
    assert.ok(!/숫자에 넣지 않음|영업관리는 보기 전용/.test(txt), `${path}: 내부 설명 문구가 보이지 않음`);
    const live = owner.getByTestId('sales-live');
    if (await live.count()) assert.equal((await live.first().innerText()).trim(), '자료 출처', '옮긴 자료 안내는 접혀 있음');
  }
  // ④ 휴대폰 390: [거르기] 하나 → 누르면 칸이 펼쳐짐
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.goto(BASE + '/s/sales/leads');
  const tg = owner.getByTestId('leads-filter-toggle'); await tg.waitFor();
  assert.equal(await owner.getByTestId('leads-sort').isVisible(), false, '휴대폰: 정렬·거르기 칸은 접혀 있음');
  await tg.click();
  await owner.getByTestId('leads-sort').waitFor({ state: 'visible' });
  assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390 가로 넘침 없음');
  await owner.screenshot({ path: `${SHOTS}/264-leads-390.png` });
  // ④-2 (데스크톱 12/09) 영업기회 허브도 휴대폰에서 거르기 칸을 [거르기]로 접음
  // 12/16 ffa5da71 영업기회 찾기 정리: 첫 탭이 '입찰'(정렬 = bids-sort), 시설 정보 탭은 그대로 hub-sort — 두 탭 모두 같은 [거르기](hub-filter-toggle)
  for (const path of ['/s/sales/hub', '/s/sales/hub?tab=facilities']) {
    await owner.goto(BASE + path);
    const htg = owner.getByTestId('hub-filter-toggle'); await htg.waitFor();
    const hsort = owner.getByTestId((await owner.getByTestId('sales-bids').count()) ? 'bids-sort' : 'hub-sort');
    assert.equal(await hsort.isVisible(), false, `허브 휴대폰(${path}): 거르기 칸은 접혀 있음`);
    await htg.click();
    await hsort.waitFor({ state: 'visible' });
    assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `허브 390 가로 넘침 없음(${path})`);
    if (path === '/s/sales/hub') await owner.screenshot({ path: `${SHOTS}/264-hub-390.png` });
  }
  // ⑦ 새 회사 첫 화면 3단계 — 기본 회사 자료를 잠시 비우고(끝나면 되돌림)
  const src0 = await sql`select source_code, enabled, keywords, regions, excludes from tenant_data_sources where tenant = 'default'`;
  const [ss0] = await sql`select setup_done_at, industry, region, last_suggestion from sales_settings where tenant = 'default'`;
  const [tb0] = await sql`select sales_bids from tenants where id = 'default'`;
  try {
    await sql`update tenant_data_sources set enabled = false where tenant = 'default'`;
    await sql`update sales_settings set setup_done_at = null where tenant = 'default'`;
    await owner.setViewportSize({ width: 1440, height: 900 });
    await owner.goto(BASE + '/s/sales');
    const wiz = owner.getByTestId('sales-setup-prompt'); await wiz.waitFor();
    assert.equal(await owner.getByTestId('setup-next').isDisabled(), true, '업종을 적어야 다음');
    await owner.getByTestId('setup-industry').fill('체육시설 위탁 운영');
    await owner.getByTestId('setup-next').click();
    await owner.getByTestId('setup-region-서울').click(); await owner.getByTestId('setup-region-경기').click();
    await owner.getByTestId('setup-next').click();
    await owner.getByTestId('setup-product').fill('헬스장 운영, 피트니스');
    await owner.screenshot({ path: `${SHOTS}/264-setup-wizard.png`, clip: { x: 0, y: 0, width: 1440, height: 520 } });
    await owner.getByTestId('setup-start').click();
    await owner.getByTestId('setup-done').waitFor({ timeout: 30000 });
    const on = await sql`select source_code, keywords, regions from tenant_data_sources where tenant = 'default' and enabled`;
    assert.ok(on.length > 0, '추천 출처가 켜짐');
    assert.deepEqual([...on[0].regions].sort(), ['경기', '서울'], '고른 지역 두 곳');
    assert.ok(on[0].keywords.includes('헬스장 운영'), '관심 사업이 검색어로');
    const [ss] = await sql`select setup_done_at from sales_settings where tenant = 'default'`;
    assert.ok(ss.setup_done_at, '준비 끝 기록');
  } finally {
    await sql`delete from tenant_data_sources where tenant = 'default'`;
    for (const r of src0) await sql`insert into tenant_data_sources (tenant, source_code, enabled, keywords, regions, excludes) values ('default', ${r.source_code}, ${r.enabled}, ${r.keywords}, ${r.regions}, ${r.excludes})`;
    if (ss0) await sql`update sales_settings set setup_done_at = ${ss0.setup_done_at}, industry = ${ss0.industry}, region = ${ss0.region}, last_suggestion = ${ss0.last_suggestion ? sql.json(ss0.last_suggestion) : null} where tenant = 'default'`;
    else await sql`delete from sales_settings where tenant = 'default'`;
    await sql`update tenants set sales_bids = ${tb0.sales_bids} where id = 'default'`;
  }
  } finally {
    if (!sp0.spaces.includes('sales')) await sql`update tenants set spaces = ${sp0.spaces} where id = 'default'`;
  }
}
