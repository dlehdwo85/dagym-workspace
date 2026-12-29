// 광고 집행 › 네이버 세팅안 카드의 '네이버 실제 상태'(대표 12/29): 워크인 상태는 '켜짐'인데 네이버에서 광고 그룹이 꺼져 광고가 한 번도 안 나간 것이 화면에 안 보였다.
// · 카드 위쪽 경고(광고가 나가지 않고 있습니다 + 이유 + 안내) · 단추 줄의 [광고 그룹 켜기](확인 창 문구 · 취소하면 요청 없음) · 상태 한 줄(캠페인·광고 그룹·키워드 켜짐) · 펴면 그룹별 이름·입찰가·키워드 수·켜짐
// · 기록이 아직 없으면 작은 안내 · 서버가 delivery 를 안 보내면 아무것도 안 그림 · 1280·768·390·360 폭 겹침·넘침 없음 · 휴대폰에서 접는 줄 높이 44px 이상.
// 시험 서버에는 가짜 네이버가 없다 → 세팅안은 DB 에 넣고, 화면이 받는 목록 응답에 delivery 만 끼워 넣어 그리는 것만 확인(값을 만드는 서버 경로는 API 시험 몫)
import assert from 'node:assert/strict';
import { findOverlaps, findWordBreaks, overlapText } from './overlap.mjs';

export async function adDelivery({ owner, ctx, sql, BASE, SHOTS }) {
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/marketing/ad-ops/cap', { monthlyCap: 500000 });
  await owner.setViewportSize({ width: 1366, height: 900 });
  const [acc] = await sql`insert into mkt_ad_accounts (tenant, provider, external_id, label, created_by) values ('default', 'naver', '7654329', 'E2E 실제 상태 네이버', ${ctx.ownerId})
    on conflict (tenant, provider, external_id) do update set label = excluded.label returning id`;
  const plan = { dailyBudget: 3000, bidAmt: 300, channelId: 'bsn-e2e', keywords: ['시험 키워드'], ads: [{ headline: '시험 제목', description: '시험 설명', url: 'https://example.com/d' }] };
  const mk = async (name, status, kind, plan0, external) => (await sql`insert into mkt_ad_plans (tenant, account_id, provider, kind, name, plan, status, external, created_by, approved_by, approved_at)
    values ('default', ${acc.id}, 'naver', ${kind}, ${name}, ${sql.json(plan0)}, ${status}, ${sql.json(external)}, ${ctx.ownerId}, ${ctx.ownerId}, now()) returning id`)[0].id;
  const made = (n) => ({ campaignId: `cmp-dlv-${n}`, adgroupId: `grp-dlv-${n}`, keywordIds: [`kw-dlv-${n}`], adIds: [`nad-dlv-${n}`] });
  const longName = '아주 긴 이름의 광고 그룹 지역 검색어 묶음 서울 경기 인천 전체';
  const impGroups = [{ id: 'grp-dlv-i1', name: longName, bidAmt: 800, paused: false }, { id: 'grp-dlv-i2', name: '둘째 그룹', bidAmt: 650, paused: true }, { id: 'grp-dlv-i3', name: '셋째 그룹', bidAmt: 700, paused: false }];
  const ids = [];
  let overlapWidths = 0;
  try {
    const a = await mk('E2E 실제 상태 A 그룹 꺼짐', 'active', 'powerlink', plan, made('a')); ids.push(a);
    const b = await mk('E2E 실제 상태 B 가져온 캠페인', 'active', 'imported', { dailyBudget: 5000, bidAmt: 0, channelId: '', keywords: [], ads: [] }, { imported: true, campaignId: 'cmp-dlv-b', campaignName: 'E2E 실제 상태 B 가져온 캠페인', adgroups: impGroups }); ids.push(b);
    const c = await mk('E2E 실제 상태 C 기록 없음', 'active', 'powerlink', plan, made('c')); ids.push(c);
    const d = await mk('E2E 실제 상태 D 만듦', 'created', 'powerlink', plan, made('d')); ids.push(d);
    const e = await mk('E2E 실제 상태 E 칸 없음', 'active', 'powerlink', plan, made('e')); ids.push(e);
    const f = await mk('E2E 실제 상태 F 캠페인 줄만', 'active', 'powerlink', plan, made('f')); ids.push(f);
    const grp = (id, name, on, statusReason, bidAmt, total, onN) => ({ id, name, on, status: on === null ? null : on ? 'ELIGIBLE' : 'PAUSED', statusReason, bidAmt, keywords: { total, on: onN, off: total - onN } });
    const inject = new Map([
      [a, { day: '2026-12-29', campaign: { on: true, status: 'ELIGIBLE', statusReason: 'ELIGIBLE' }, groups: [grp('grp-dlv-a', 'E2E 실제 상태 A 그룹', false, 'GROUP_PAUSED', 300, 12, 12)], blocks: ['광고 그룹이 꺼져 있어 광고가 나가지 않습니다'] }],
      [b, { day: null, campaign: { on: true, status: 'ELIGIBLE', statusReason: 'CAMPAIGN_LIMITED_BY_BUDGET' },
        groups: [grp('grp-dlv-i1', longName, true, 'ELIGIBLE', 800, 5, 0), grp('grp-dlv-i2', '둘째 그룹', false, 'GROUP_PAUSED', 650, 3, 3), grp('grp-dlv-i3', '셋째 그룹', null, null, null, 0, 0)],
        blocks: ['광고 그룹 3개 중 1개가 꺼져 있습니다', '켜진 키워드가 없는 광고 그룹이 있습니다'] }],
      [c, null],
      [f, { day: '2026-12-29', campaign: { on: true, status: 'ELIGIBLE', statusReason: 'ELIGIBLE' }, groups: [], blocks: [] }],
      [d, { day: '2026-12-28', campaign: { on: false, status: 'PAUSED', statusReason: 'CAMPAIGN_PAUSED' }, groups: [grp('grp-dlv-d', 'E2E 실제 상태 D 그룹', false, 'GROUP_PAUSED', 300, 1, 1)], blocks: [] }],
    ]);
    await owner.route('**/api/marketing/ad-ops', async (r) => {
      try { // 화면을 옮기는 사이 끊긴 요청은 넘어감
        if (r.request().method() !== 'GET') return await r.continue();
        const res = await r.fetch(); const j = await res.json();
        for (const p of j.plans ?? []) { if (inject.has(p.id)) p.delivery = inject.get(p.id); else if (p.id === e) delete p.delivery; }
        await r.fulfill({ response: res, json: j });
      } catch { /* 이미 끝난 요청 */ }
    });
    await owner.goto(`${BASE}/s/marketing/ad-ops?tab=all`);
    const cardOf = (name) => owner.getByTestId('ad-plan').filter({ hasText: name });
    const flat = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();

    // A — 워크인이 만든 세팅안: 켜짐인데 광고 그룹이 꺼짐 → 위쪽 경고(읽은 날 · 이유 · 대표 12/29 카드의 [광고 그룹 켜기] 안내) + 상태 줄(펴진 채)
    const A = cardOf('E2E 실제 상태 A 그룹 꺼짐');
    const blkA = A.getByTestId('ad-delivery-block');
    await blkA.waitFor();
    assert.equal(await A.getByTestId('ad-plan-status').innerText(), '켜짐');
    assert.equal(await flat(blkA.locator('p').first()), '광고가 나가지 않고 있습니다 (네이버 12/29 읽은 값 기준)');
    assert.deepEqual(await blkA.getByTestId('ad-delivery-block-item').allInnerTexts(), ['광고 그룹이 꺼져 있어 광고가 나가지 않습니다']);
    assert.equal(await flat(blkA.getByTestId('ad-delivery-block-guide')), '아래 [광고 그룹 켜기]로 켤 수 있습니다(켜면 광고비가 나갈 수 있습니다).');
    assert.equal(await blkA.getByTestId('ad-delivery-block-link').count(), 0, '카드에서 켤 수 있으면 네이버 광고 화면 링크는 없음');
    assert.equal(await blkA.getByRole('button').count(), 0, '경고에는 켜는 단추 없음(단추는 카드 아래 단추 줄에)');
    // 대표 12/29: 카드 단추 줄의 [광고 그룹 켜기] — 누르면 하루 예산·월 상한을 보여 주고 묻는다(여기서는 취소 — 네이버로 아무것도 안 보냄)
    const onBtn = A.getByTestId('ad-plan-group-on');
    assert.equal(await onBtn.innerText(), '광고 그룹 켜기');
    let asked = ''; let posted = 0;
    const seePost = (rq) => { if (rq.method() === 'POST' && /\/api\/marketing\/ad-ops\/plans\//.test(rq.url())) posted++; };
    owner.on('request', seePost);
    await owner.route('**/api/marketing/ad-ops/plans/*/action', (r) => r.abort()); // 혹시 확인 창이 넘어가도 서버(네이버)로 가지 않게
    const onAsk = (dlg) => { asked = dlg.message(); dlg.dismiss().catch(() => {}); };
    owner.once('dialog', onAsk);
    try { await onBtn.click(); await owner.waitForTimeout(300); }
    finally { owner.off('dialog', onAsk); owner.off('request', seePost); await owner.unroute('**/api/marketing/ad-ops/plans/*/action'); } // 실패해도 뒤 단계의 켜기·끄기 요청을 끊지 않게
    assert.match(asked, /^광고 그룹을 켭니다\. 하루 최대 3,000원이 나갈 수 있습니다\(이번 달 .+ \/ 상한 .+\)\. 켤까요\?$/);
    assert.equal(posted, 0, '취소하면 요청을 보내지 않음');
    assert.ok((await blkA.boundingBox()).y < (await A.getByTestId('ad-plan-kw-line').boundingBox()).y, '경고는 카드 위쪽(키워드 줄보다 위)');
    const lineA = A.getByTestId('ad-delivery');
    assert.equal(await flat(lineA.locator('summary')), '네이버 기준(12/29 읽음) · 캠페인 켜짐 · 광고 그룹 꺼짐 1/1 · 키워드 켜짐 12/12');
    assert.equal(await lineA.evaluate((el) => el.open), true, '광고가 안 나가는 이유가 있으면 펼친 채');
    const rowsA = lineA.getByTestId('ad-delivery-group');
    assert.equal(await rowsA.count(), 1);
    assert.match(await rowsA.nth(0).innerText(), /^\s*E2E 실제 상태 A 그룹\s*입찰 300원\s*키워드 켜짐 12\/12\s*꺼짐\s*$/, '그룹이 스스로 꺼진 이유(GROUP_PAUSED)는 꺼짐과 같은 말이라 안 보임');
    assert.equal(await rowsA.nth(0).getAttribute('data-on'), 'false');
    assert.equal(await A.getByTestId('ad-delivery-wait').count(), 0);

    // B — 가져온 캠페인: 읽은 날 없음 · 일부 그룹 꺼짐 · 읽지 못한 그룹 · 예산 소진 이유 → 이 카드의 [켜기]로 켤 수 있다는 안내(링크 없음)
    const B = cardOf('E2E 실제 상태 B 가져온 캠페인');
    const blkB = B.getByTestId('ad-delivery-block');
    assert.equal(await flat(blkB.locator('p').first()), '확인이 필요한 광고 그룹이 있습니다', '일부만 꺼짐(나머지는 나가는 중일 수 있음)이면 단정하지 않는 제목');
    assert.equal(await blkB.getAttribute('data-level'), 'partial'); assert.equal(await blkA.getAttribute('data-level'), 'stopped');
    assert.deepEqual(await blkB.getByTestId('ad-delivery-block-item').allInnerTexts(), ['광고 그룹 3개 중 1개가 꺼져 있습니다', '켜진 키워드가 없는 광고 그룹이 있습니다']);
    assert.equal(await flat(blkB.getByTestId('ad-delivery-block-guide')), '일부러 끈 것이 아니라면 아래 광고 그룹 목록의 [켜기]로 켤 수 있습니다(켜면 광고비가 나갈 수 있습니다). 키워드 상태는 네이버 광고 화면에서 확인해 주세요. 네이버 광고 화면 열기', '꺼진 그룹은 [켜기], 키워드는 네이버 광고 화면으로 나눠 안내');
    assert.equal(await blkB.getByTestId('ad-delivery-block-link').count(), 1);
    assert.equal(await blkB.getByRole('button').count(), 0);
    assert.equal(await B.getByTestId('ad-import-group-resume').count(), 1, '안내가 가리키는 [켜기]는 가져온 캠페인의 광고 그룹 목록에 이미 있는 단추');
    assert.equal(await B.getByTestId('ad-plan-group-on').count(), 0, '[광고 그룹 켜기]는 워크인이 만든 세팅안에만');
    const lineB = B.getByTestId('ad-delivery');
    assert.equal(await flat(lineB.locator('summary')), '네이버 기준 · 캠페인 켜짐(캠페인 하루 예산 소진) · 광고 그룹 꺼짐 1/3(읽지 못함 1개) · 키워드 켜짐 3/8');
    assert.equal(await lineB.evaluate((el) => el.open), false, '일부만 꺼짐이면 접힌 채');
    await lineB.locator('summary').click();
    const rowsB = lineB.getByTestId('ad-delivery-group');
    assert.deepEqual(await rowsB.evaluateAll((els) => els.map((el) => el.dataset.on)), ['true', 'false', 'unknown']);
    assert.match(await flat(rowsB.nth(0)), new RegExp(`^${longName}\\s*입찰 800원\\s*키워드 켜짐 0/5\\s*켜짐$`));
    assert.match(await flat(rowsB.nth(2)), /^셋째 그룹\s*입찰 읽지 못함\s*키워드 0개\s*읽지 못함$/);

    // C — 켜짐인데 네이버 기록이 아직 없음: 작은 안내(단추 이름은 카드의 실제 단추와 같음) · 상태 줄·경고 없음
    const C = cardOf('E2E 실제 상태 C 기록 없음');
    assert.equal(await flat(C.getByTestId('ad-delivery-wait')), '네이버 실제 상태는 다음 성과 읽기 뒤에 보입니다(하루 한 번). 지금 확인하려면 아래 [네이버 반영 값 다시 읽기]를 눌러 주세요.');
    assert.equal(await C.getByTestId('ad-plan-group-on').count(), 0, '꺼진 광고 그룹 기록이 없으면 단추 없음');
    assert.equal(await C.getByTestId('ad-plan-readback-btn').innerText(), '네이버 반영 값 다시 읽기');
    assert.equal(await C.getByTestId('ad-delivery').count(), 0); assert.equal(await C.getByTestId('ad-delivery-block').count(), 0);

    // D — 만듦 · 꺼짐(켜기 전): 상태 줄만(접힌 채), 경고 없음 · 캠페인이 스스로 꺼진 이유는 꺼짐과 같은 말이라 안 보임
    const D = cardOf('E2E 실제 상태 D 만듦');
    const lineD = D.getByTestId('ad-delivery');
    assert.equal(await flat(lineD.locator('summary')), '네이버 기준(12/28 읽음) · 캠페인 꺼짐 · 광고 그룹 꺼짐 1/1 · 키워드 켜짐 1/1');
    assert.equal(await lineD.evaluate((el) => el.open), false);
    assert.equal(await D.getByTestId('ad-delivery-block').count(), 0); assert.equal(await D.getByTestId('ad-delivery-wait').count(), 0);
    assert.equal(await D.getByTestId('ad-plan-group-on').count(), 0, "아직 안 켠 세팅안은 [켜기]가 광고 그룹까지 켬 — 따로 단추 없음");
    assert.equal(await D.getByTestId('ad-plan-enable').count(), 1);
    await lineD.locator('summary').click();
    assert.equal(await lineD.getByTestId('ad-delivery-group').count(), 1);
    assert.equal(await lineD.evaluate((el) => el.open), true, '누르면 그룹별 값이 펴짐');

    // F — 캠페인 줄만 있고 광고 그룹 줄이 아직 없음(만든 날 오후 상태 읽기 뒤): 상태 한 줄 + 광고 그룹을 짚는 안내 · 경고 없음
    const F = cardOf('E2E 실제 상태 F 캠페인 줄만');
    assert.equal(await flat(F.getByTestId('ad-delivery')), '네이버 기준(12/29 읽음) · 캠페인 켜짐 · 광고 그룹 기록 없음');
    assert.equal(await flat(F.getByTestId('ad-delivery-wait')), '광고 그룹·키워드 상태는 다음 성과 읽기 뒤에 보입니다(하루 한 번). 지금 확인하려면 아래 [네이버 반영 값 다시 읽기]를 눌러 주세요.');
    assert.equal(await F.getByTestId('ad-delivery-block').count(), 0);

    // E — 서버가 delivery 를 안 보냄(예전 응답): 아무것도 안 그림
    const E = cardOf('E2E 실제 상태 E 칸 없음');
    await E.getByTestId('ad-plan-status').waitFor();
    for (const t of ['ad-delivery', 'ad-delivery-block', 'ad-delivery-wait']) assert.equal(await E.getByTestId(t).count(), 0, `delivery 가 없으면 ${t} 없음`);

    // 4폭: 새로 넣은 줄·경고 안에서 글자·칩 겹침·칸 밖 넘침·낱말 가운데 줄바꿈 없음 · 화면 밖으로 안 나감 · 휴대폰에서 접는 줄 높이 44px 이상
    const mine = (res) => res.issues.filter((x) => /^\[ad-delivery/.test(x.a) || /^\[ad-delivery/.test(x.b ?? ''));
    for (const w of [1280, 768, 390, 360]) {
      await owner.setViewportSize({ width: w, height: w > 500 ? 900 : 844 });
      await blkB.scrollIntoViewIfNeeded();
      const ov = mine(await findOverlaps(owner, { maxReport: 500 })); assert.equal(ov.length, 0, `${w}px ${overlapText({ issues: ov })}`);
      const wb = mine(await findWordBreaks(owner, { maxReport: 500 })); assert.equal(wb.length, 0, `${w}px ${overlapText({ issues: wb })}`);
      const out = await owner.evaluate(() => [...document.querySelectorAll('[data-testid^="ad-delivery"]')].filter((el) => el.checkVisibility())
        .filter((el) => { const r = el.getBoundingClientRect(); return r.right > window.innerWidth + 1 || r.left < -1 || (getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1); }).map((el) => `${el.dataset.testid}: ${el.innerText.slice(0, 30)}`));
      assert.deepEqual(out, [], `${w}px 화면·칸 밖으로 나간 것`);
      if (w < 500) for (const line of [lineA, lineB, lineD]) { const h = await line.locator('summary').evaluate((el) => el.getBoundingClientRect().height); assert.ok(h >= 43.5, `${w}px 접는 줄 높이 ${h}px(44px 이상이어야 함)`); }
      if (w === 1280 || w === 360) { await A.screenshot({ path: `${SHOTS}/1229-ad-delivery-a-${w}.png` }); await B.screenshot({ path: `${SHOTS}/1229-ad-delivery-b-${w}.png` }); }
      overlapWidths++;
    }
    assert.equal(overlapWidths, 4);
  } finally {
    await owner.unroute('**/api/marketing/ad-ops');
    await owner.setViewportSize({ width: 1366, height: 900 });
    if (ids.length) await sql`delete from mkt_ad_plans where id in ${sql(ids)}`; // 뒤 단계(월 상한 자동 중지·예산 집행)가 가짜 캠페인을 건드리지 않게
    await sql`delete from mkt_ad_accounts where id = ${acc.id}`;
  }
}
