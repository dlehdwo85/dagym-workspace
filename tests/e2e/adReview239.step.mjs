// #239(대표 12/07) 광고 반복 검수 화면: 수정 제안 카드(AI/규칙·확인 필요·돈 늘어남 배지) · [보류] · [거절](사유 2자 이상) · [확인함](추적 제안) ·
// [적용](사업 월 계획 — 확인 창) · 연결 안 된 캠페인은 '먼저 가져오기' · 설정값 바뀐 기록(누가 바꿨나) · 주별/월별 · [지금 주간 검수] 보내는 값 · 휴대폰 폭.
// 보완(데스크톱 12/08 가~라): 종류 한국어(파워링크) · AI 비용 원 · 기록 전 기간은 빈 칸 + '○/○부터 기록' 한 줄 · 휴대폰에서도 칸 글자 한 줄.
// 시험 서버에는 가짜 네이버·AI 가 없다 → 설정 기록·제안은 DB 에 넣고, [지금 주간 검수]는 가로채 보내는 값만 확인(실제 경로는 tests/api/ad-review-239.test.mjs)
import assert from 'node:assert/strict';

export async function adReview239({ owner, ctx, sql, BASE, SHOTS }) {
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await owner.setViewportSize({ width: 1366, height: 900 });
  const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() - n * 864e5));
  const brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: 'E2E검수가온' })).id;
  // 데스크톱 12/08 ② 같은 순위(1순위) 두 사업 — 계획만 있고 지출 0원
  const tierIds = [];
  for (const name of ['E2E검수나래', 'E2E검수다온']) tierIds.push((await ctx.owner.ok('POST', '/api/marketing/brands', { name })).id);
  await sql`update mkt_brands set ad_priority = 1 where id = any(${tierIds}::uuid[])`;
  await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: Object.fromEntries(tierIds.map((id) => [id, 120000])) });
  const [acc] = await sql`insert into mkt_ad_accounts (tenant, provider, external_id, label, created_by) values ('default', 'naver', '2390239', 'E2E 검수 네이버', ${ctx.ownerId})
    on conflict (tenant, provider, external_id) do update set label = excluded.label returning id`;
  const camp = { account_id: acc.id, provider: 'naver', level: 'campaign', key: 'e239-c', campaign_id: 'e239-c', campaign_name: 'E2E검수 검색광고' };
  await sql`insert into mkt_ad_setting_log ${sql([
    { tenant: 'default', day: day(3), ...camp, vals: sql.json({ dailyBudget: 5000, on: true, trackingMode: 'TRACKING_DISABLED', campaignTp: 'WEB_SITE' }), prev: null, changed_by: 'first' },
    { tenant: 'default', day: day(1), ...camp, vals: sql.json({ dailyBudget: 7000, on: true, trackingMode: 'TRACKING_DISABLED', campaignTp: 'WEB_SITE' }), prev: sql.json({ dailyBudget: 5000, on: true, trackingMode: 'TRACKING_DISABLED', campaignTp: 'WEB_SITE' }), changed_by: 'media' },
  ])}`;
  await sql`insert into mkt_ad_stats (account_id, day, campaign_id, campaign_name, impressions, clicks, cost_krw) values (${acc.id}, ${day(2)}::date, 'e239-c', 'E2E검수 검색광고', 800, 40, 30000)`;
  const run = (await sql`select gen_random_uuid() as id`)[0].id;
  const S = (o) => ({ tenant: 'default', period: 'week', period_key: day(0), run_id: run, source: 'rule', campaign_id: '', campaign_name: '', brand_name: '', reason: '', expected: '', current_value: null, proposed_value: null, need_check: false, money_up: false, confidence: 'mid', brand_id: null, result: null, ...o });
  const rows = [
    S({ rank: 0, target: 'tracking', campaign_id: 'e239-c', campaign_name: 'E2E검수 검색광고', title: 'E2E 자동 추적 켜기', reason: '문의가 어느 키워드에서 왔는지 모릅니다', confidence: 'high' }),
    S({ rank: 1, source: 'ai', target: 'brand_plan', brand_id: brand, brand_name: 'E2E검수가온', title: 'E2E 월 계획 정하기', proposed_value: 300000, money_up: false, reason: '계획이 없어 속도를 못 봅니다' }),
    S({ rank: 2, source: 'ai', target: 'budget', campaign_id: 'e239-c', campaign_name: 'E2E검수 검색광고', title: 'E2E 하루 예산 내림', current_value: 7000, proposed_value: 5600, need_check: true, confidence: 'low' }),
    S({ rank: 3, source: 'ai', target: 'group_bid', campaign_id: 'e239-c', campaign_name: 'E2E검수 검색광고', title: 'E2E 입찰가 올림', current_value: 500, proposed_value: 700, money_up: true }),
    // 데스크톱 12/08 07:10 (B) 제안을 만든 뒤 월 계획이 바뀜 → '계획 바뀜 — 다시 계산 필요' · [적용] 없음
    S({ rank: 4, target: 'brand_plan', brand_id: brand, brand_name: 'E2E검수가온', title: 'E2E 계획 다시 계산', current_value: 300000, proposed_value: 200000, reason: '월 계획 속도보다 덜 씀', result: sql.json({ recalc: 'plan', from: 300000, to: 250000 }) }),
  ];
  await sql`insert into mkt_ad_suggestions ${sql(rows.map((r) => ({ ...r, evidence: sql.json(['클릭 40']) })))}`;
  const sent = [];
  await owner.route('**/api/marketing/ad-ops/review', async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    sent.push(JSON.parse(r.request().postData() || '{}')); await r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"count":0}' });
  });
  const answers = []; const msgs = [];
  const onDialog = (d) => { msgs.push(d.message()); const a = answers.shift(); (a === false ? d.dismiss() : d.accept()).catch(() => {}); };
  owner.on('dialog', onDialog);
  try {
    await owner.goto(`${BASE}/s/marketing/ad-ops?tab=summary`);
    const sec = owner.getByTestId('ad-review'); await sec.waitFor();
    const sug = (t) => sec.getByTestId('review-sug').filter({ hasText: t });
    await sug('E2E 자동 추적 켜기').waitFor();
    // #277 표·바뀐 기록은 접혀 있음 → [보기]
    assert.equal(await sec.getByTestId('review-brands').count(), 0, '표는 처음에 접힘');
    await sec.getByTestId('review-more').click();
    assert.equal(await sec.getByTestId('review-sug').filter({ hasText: /^.*E2E / }).count(), 5);
    assert.match(await sug('E2E 계획 다시 계산').innerText(), /계획 바뀜 — 다시 계산 필요[\s\S]*월 계획이 바뀌어 적용할 수 없음 — \[지금 검수\]로 다시 계산/);
    assert.equal(await sug('E2E 계획 다시 계산').getByTestId('review-apply').count(), 0, '계획 바뀐 제안은 [적용] 없음');
    assert.match(await sug('E2E 하루 예산 내림').innerText(), /AI[\s\S]*확인 필요\(추적 덜 됨\)[\s\S]*하루 예산 7,000원 → 하루 예산 5,600원[\s\S]*워크인에 연결 안 됨 — 먼저 가져오기/);
    assert.equal(await sug('E2E 하루 예산 내림').getByTestId('review-apply').count(), 0, '연결 안 된 캠페인은 [적용] 없음');
    assert.match(await sug('E2E 입찰가 올림').innerText(), /돈 늘어남 · 관리자/);
    assert.match(await sec.getByTestId('review-tiers').innerText(), /같은 순위 사업끼리 이번 달 지출[\s\S]*1순위: [^\n]*E2E검수나래 0원\(0%\)[^\n]*E2E검수다온 0원\(0%\)|1순위: [^\n]*E2E검수다온 0원\(0%\)[^\n]*E2E검수나래 0원\(0%\)/);
    assert.match(await sug('E2E 자동 추적 켜기').getByTestId('review-apply').innerText(), /확인함/);
    assert.match(await sec.getByTestId('review-changes').innerText(), /캠페인 E2E검수 검색광고 하루 예산 5,000원 → 7,000원 · 네이버 화면 등/);
    const ct = await sec.getByTestId('review-campaigns').innerText();
    assert.match(ct, /E2E검수 검색광고[\s\S]*네이버 · 파워링크[\s\S]*연결 안 됨/, '종류는 한국어(WEB_SITE → 파워링크)');
    assert.ok(!/WEB_SITE|설정 읽지 못함/.test(ct), '영어 종류·기록 전 기간 \'설정 읽지 못함\' 반복 없음');
    assert.match(await sec.getByTestId('review-settings-from').innerText(), /^설정값은 \d+\/\d+부터 기록 — 그 전 기간은 비워 둡니다\.$/);
    const last = await sec.getByTestId('review-last').innerText();
    assert.match(last, /이번 달 AI 검수 \d+번 (0원|1원 미만|약 [\d,]+원)/); assert.ok(!/\$/.test(last), 'AI 비용은 원으로');
    await sec.scrollIntoViewIfNeeded();
    await owner.screenshot({ path: `${SHOTS}/660-ad-review.png` });

    // [보류] → '보류 중' 배지, [보류] 단추는 사라짐
    await sug('E2E 입찰가 올림').getByTestId('review-hold').click();
    await sug('E2E 입찰가 올림').filter({ hasText: '보류 중' }).waitFor();
    assert.equal(await sug('E2E 입찰가 올림').getByTestId('review-hold').count(), 0);
    // [거절]: 사유 1자면 단추 막힘 → 2자 이상이면 거절, 처리한 목록에 사유
    await sug('E2E 하루 예산 내림').getByTestId('review-reject').click();
    const reason = sug('E2E 하루 예산 내림').getByLabel('거절 사유');
    await reason.fill('짧'); assert.ok(await sug('E2E 하루 예산 내림').getByTestId('review-reject-ok').isDisabled());
    await reason.fill('추적부터 켠 뒤에 다시 봅니다');
    await sug('E2E 하루 예산 내림').getByTestId('review-reject-ok').click();
    await sug('E2E 하루 예산 내림').waitFor({ state: 'detached' });
    // [확인함](추적 제안 — 확인 창 없음, 광고는 안 바뀜)
    const nCh = (await sql`select count(*)::int n from mkt_ad_changes where tenant = 'default'`)[0].n;
    await sug('E2E 자동 추적 켜기').getByTestId('review-apply').click();
    await sug('E2E 자동 추적 켜기').waitFor({ state: 'detached' });
    assert.equal((await sql`select count(*)::int n from mkt_ad_changes where tenant = 'default'`)[0].n, nCh, '[확인함]은 광고를 안 바꿈');
    // [적용](사업 월 계획): 확인 창 취소하면 그대로 → 값 고쳐 적용
    answers.push(false);
    await sug('E2E 월 계획 정하기').getByTestId('review-apply').click();
    await owner.waitForTimeout(400);
    assert.equal((await sql`select status from mkt_ad_suggestions where tenant = 'default' and title = 'E2E 월 계획 정하기'`)[0].status, 'open', '취소하면 안 바뀜');
    await sug('E2E 월 계획 정하기').getByLabel('적용할 값(원)').fill('250,000');
    answers.push(true);
    await sug('E2E 월 계획 정하기').getByTestId('review-apply').click();
    await sug('E2E 월 계획 정하기').waitFor({ state: 'detached' });
    const st = await sql`select title, status, reject_reason, decided_by from mkt_ad_suggestions where tenant = 'default' and run_id = ${run} order by rank`;
    assert.deepEqual(st.map((x) => [x.title, x.status, x.reject_reason]), [['E2E 자동 추적 켜기', 'applied', null], ['E2E 월 계획 정하기', 'applied', null], ['E2E 하루 예산 내림', 'rejected', '추적부터 켠 뒤에 다시 봅니다'], ['E2E 입찰가 올림', 'held', null], ['E2E 계획 다시 계산', 'open', null]]);
    assert.ok(st.filter((x) => x.status !== 'open').every((x) => x.decided_by === ctx.ownerId));
    // 처리한 제안 보기: 거절 사유 · 적용은 14일 뒤 결과
    await sec.getByRole('button', { name: /처리한 제안 \d+개 보기/ }).click();
    const closed = await sec.getByTestId('review-closed').innerText();
    assert.match(closed, /거절\s*E2E 하루 예산 내림[\s\S]*사유: 추적부터 켠 뒤에 다시 봅니다/);
    assert.match(closed, /적용\s*E2E 월 계획 정하기[\s\S]*14일 뒤 결과를 붙입니다/);
    assert.match(closed, /확인함\s*E2E 자동 추적 켜기/);
    // 월 계획이 사업 표에 반영(250,000원 — 화면에서 고친 값)
    await sec.getByTestId('review-brands').filter({ hasText: /E2E검수가온[\s\S]*월 계획 250,000원/ }).waitFor();

    // #242 ③ 한 카드 여러 고르기(하루 한도 소진): 고른 항목에 따라 [적용]·값 칸이 바뀜 · '돈 늘어남'은 그 항목에만 · 고른 항목(월 계획 올림)이 적용됨
    await sql`insert into mkt_ad_suggestions ${sql([{ ...S({ rank: 4, target: 'budget', campaign_id: 'e239-c', campaign_name: 'E2E검수 검색광고', brand_id: brand, brand_name: 'E2E검수가온', title: 'E2E 하루 한도 소진', current_value: 7000, proposed_value: 5600 }),
      evidence: sql.json(['7일 중 3일 하루 예산 90% 넘게 씀']), options: sql.json([
        { key: 'budget_down', label: '하루 예산 내림(계획 속도)', target: 'budget', targetIds: [], current: 7000, proposed: 5600, moneyUp: false, detail: '7,000원 → 5,600원', note: '노출이 더 일찍 끊길 수 있음' },
        { key: 'plan_up', label: '월 계획 올림', target: 'brand_plan', targetIds: [], current: 250000, proposed: 400000, moneyUp: true, brandId: brand, detail: '250,000원 → 400,000원' },
      ]) }])}`;
    await owner.reload(); await sec.waitFor(); await sec.getByTestId('review-more').click();
    const lim = sug('E2E 하루 한도 소진'); await lim.waitFor();
    const opt = lim.getByTestId('review-option');
    assert.equal(await opt.count(), 2);
    assert.match(await lim.getByTestId('review-options').innerText(), /하나를 골라 \[적용\] · 그대로 두려면 \[보류\][\s\S]*하루 예산 내림\(계획 속도\)[\s\S]*워크인에 연결 안 됨 — 먼저 가져오기[\s\S]*월 계획 올림/);
    assert.equal(await opt.nth(0).getByText('돈 늘어남 · 관리자').count(), 0); assert.equal(await opt.nth(1).getByText('돈 늘어남 · 관리자').count(), 1, '돈 늘어남은 고르는 항목에만');
    assert.equal(await lim.getByTestId('review-apply').count(), 0, '처음 고른 항목(연결 안 된 캠페인 예산)은 [적용] 없음');
    await lim.getByText('고른 항목은 여기서 바꿀 수 없음').waitFor();
    await opt.nth(1).click();
    await lim.getByTestId('review-apply').waitFor(); await lim.getByLabel('적용할 값(원)').waitFor();
    answers.push(true);
    await lim.getByTestId('review-apply').click();
    await lim.waitFor({ state: 'detached' });
    assert.match(msgs.at(-1), /^E2E검수 검색광고 — 월 계획 올림\n250,000원 → 400,000원\n\n광고 점검 기준의 사업 월 계획을 바꿉니다\. 적용할까요\?$/);
    const [ap] = await sql`select status, title, target from mkt_ad_suggestions where tenant = 'default' and run_id = ${run} and rank = 4`;
    assert.deepEqual([ap.status, ap.title, ap.target], ['applied', 'E2E 하루 한도 소진 — 고름: 월 계획 올림', 'brand_plan']);
    await sec.getByTestId('review-brands').filter({ hasText: /E2E검수가온[\s\S]*월 계획 400,000원/ }).waitFor();

    // [지금 주간 검수]: 확인 창 → 보내는 값 {period:'week'} · 월별 탭
    answers.push(true);
    await sec.getByTestId('review-run-week').click();
    for (let k = 0; k < 50 && sent.length < 1; k++) await owner.waitForTimeout(100);
    assert.deepEqual(sent, [{ period: 'week' }]);
    await sec.getByTestId('review-period-month').click();
    await sec.getByTestId('review-period-month').and(owner.locator('[aria-selected="true"]')).waitFor();
    await sec.getByTestId('review-campaigns').locator('thead').filter({ hasText: /\d+월/ }).waitFor(); // 월별 숫자가 온 뒤(주별 표는 '11/30~12/6' 꼴)
    await owner.screenshot({ path: `${SHOTS}/661-ad-review-month.png` });

    // 휴대폰 폭: 화면 전체가 옆으로 넘치지 않음(표는 자기 칸 안에서 옆으로 밀림)
    await owner.setViewportSize({ width: 390, height: 844 });
    await sec.scrollIntoViewIfNeeded();
    const over = await owner.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(over <= 1, `휴대폰 폭 넘침 ${over}px`);
    // 칸 글자는 한 줄('하루 7,000원'이 '하루 / 7,000원'으로 꺾이지 않음 — 표는 가로로 밀림)
    await sec.getByTestId('review-period-week').click();
    const cell = sec.getByTestId('review-campaigns').getByText('하루 7,000원', { exact: true }).first(); await cell.waitFor();
    const h = await cell.evaluate((el) => { const r = el.getBoundingClientRect(); return { h: r.height, lh: parseFloat(getComputedStyle(el).lineHeight) || 16 }; });
    assert.ok(h.h <= h.lh * 1.5, `칸 글자가 두 줄 ${JSON.stringify(h)}`);
    await owner.screenshot({ path: `${SHOTS}/662-ad-review-phone.png` });
  } finally {
    owner.off('dialog', onDialog);
    await owner.unroute('**/api/marketing/ad-ops/review');
    await owner.setViewportSize({ width: 1366, height: 900 });
    await sql`delete from mkt_ad_suggestions where tenant = 'default' and run_id = ${run}`;
    await sql`delete from mkt_ad_accounts where id = ${acc.id}`; // 설정 기록·성과는 함께 지워짐 — 뒤 단계(광고 성과 합계)가 이 숫자를 보지 않게
  }
}
