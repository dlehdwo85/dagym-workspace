// #226(로컬 12/05): 진행 중 탭 위 '사전규격 — 곧 입찰' 띠 — 의견 마감 임박순·배정예산·지역, 줄을 누르면 입찰 상세(참가자격 '본공고 때 확인'),
// #228: 진행 중 목록 안에도 사전규격 카드(딱지·의견 마감 D-n·배정예산, 입찰과 함께 임박순) · 개수 '입찰 n + 사전규격 n',
// [사전규격] 탭에서 모두 보기 · 1366·390 폭에서 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function prespecBand226({ owner, ctx, sql, BASE, SHOTS }) {
  const ymd = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() + n * 864e5));
  const ids = ['E2E-226-P1', 'E2E-226-P2', 'E2E-226-B1', 'E2E-226-B2'];
  await sql`delete from sales_src_rows where src_id = any(${ids})`;
  const put = (id, row) => sql`insert into sales_src_rows (scope, tbl, src_id, row) values ('global', 'procurement_notices', ${id}, ${sql.json({ id, related: true, fit_business: '다짐', notice_kind: 'new', current_status: '진행중', posted_date: ymd(-2), first_seen_at: `${ymd(-2)}T09:00:00+09:00`, ...row })})`;
  const missed = { error: '참가자격 절 없음', tries: 3, readAt: new Date().toISOString(), file: { name: '규격서.hwp' } };
  await put(ids[1], { source_type: 'g2b_prespec', source_external_id: 'E2E226P2', notice_type: '사전규격', title: 'E2E226 2027년 시험 공공체육시설 관리용역(아주 긴 제목이 휴대폰 폭에서 줄바꿈되는지 보는 시험 줄)', issuer: '인천광역시 남동구', demand_agency: '인천광역시 남동구', deadline_at: `${ymd(2)}T23:59:00+09:00`, budget_amount: '120000000', eligibility: missed });
  await put(ids[0], { source_type: 'g2b_prespec', source_external_id: 'E2E226P1', notice_type: '사전규격', title: 'E2E226 시험연구단지 체력단련실 위탁운영 용역', issuer: '시험연구회', demand_agency: '세종특별자치시 시험연구원', deadline_at: `${ymd(1)}T23:59:00+09:00`, budget_amount: '350000000', eligibility: missed });
  await put(ids[2], { source_type: 'g2b_bid', source_external_id: 'E2E226B1-000', title: 'E2E226 시험구 국민체육센터 헬스장 위탁운영', issuer: '부산광역시 시험구청', deadline_at: `${ymd(5)}T10:00:00+09:00`, budget_amount: '99000000' });
  // #228 보완(로컬 12/05 운영 확인): 수집기 '즉시 검토'가 붙은 청소 위탁 입찰 = 먼 일 → '관련 낮은 공고'에 접힘(맨 위에 오지 않음)
  await put(ids[3], { source_type: 'g2b_bid', source_external_id: 'E2E226B2-000', title: 'E2E226 시험동 국민체육센터 청소 위탁관리', issuer: '시험동', classification: '즉시 검토', deadline_at: `${ymd(1)}T10:00:00+09:00` });
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })}) on conflict (key) do nothing`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  const q = encodeURIComponent('E2E226');
  try {
    for (const [w, h] of [[1366, 900], [390, 844]]) {
      await owner.setViewportSize({ width: w, height: h });
      await owner.goto(`${BASE}/s/sales/bids?tab=open&q=${q}`);
      const band = owner.getByTestId('bids-prespec-band'); await band.waitFor();
      const rows = band.getByTestId('bids-prespec-row');
      assert.equal(await rows.count(), 2);
      assert.equal(await rows.nth(0).getAttribute('data-id'), ids[0], '의견 마감 임박순');
      assert.match(await rows.nth(0).innerText(), /D-1[\s\S]*의견 마감 .*23:59 · 배정예산 350,000,000원 · 세종 · 시험연구회/);
      assert.match(await rows.nth(1).innerText(), /배정예산 120,000,000원 · 인천/);
      assert.match(await band.innerText(), /사전규격 — 곧 입찰 2건/);
      // 본 공고 B1: 배정예산·발주처 지역
      const card = owner.getByTestId('sales-bid').filter({ hasText: 'E2E226 시험구' }); await card.waitFor();
      assert.match(await card.innerText(), /부산광역시 시험구청 · 부산/);
      assert.equal(await card.getByTestId('bid-prespec').count(), 0, '입찰 카드에는 사전규격 딱지 없음');
      // #228(로컬 12/05): 진행 중 목록 안에도 사전규격 카드 — '사전규격' 딱지 · '의견 마감 D-n' · 배정예산 · 의견 마감 임박순(입찰과 함께) · 개수 '입찰 n + 사전규격 n'
      assert.match(await owner.getByTestId('bids-count').innerText(), /입찰 2 \+ 사전규격 2/);
      const low = owner.getByTestId('bids-pre-low');
      assert.match(await low.locator('summary').innerText(), /관련 낮은 공고 1건/);
      assert.equal(await low.evaluate((el) => el.open), false, '먼 일은 접혀 있음');
      assert.equal(await low.getByTestId('sales-bid').filter({ hasText: 'E2E226 시험동 국민체육센터 청소' }).count(), 1, '마감 D-1 이어도 관련 낮은 묶음 안');
      const titles = await owner.getByTestId('sales-bid').allInnerTexts();
      const at = (t) => titles.findIndex((x) => x.includes(t));
      assert.ok(at('E2E226 시험연구단지') >= 0 && at('E2E226 시험연구단지') < at('E2E226 2027년') && at('E2E226 2027년') < at('E2E226 시험구'), '의견 마감 D-1 → D-2 → 입찰 D-5');
      const pc = owner.getByTestId('sales-bid').filter({ hasText: 'E2E226 시험연구단지' });
      assert.equal(await pc.getByTestId('bid-prespec').innerText(), '사전규격');
      assert.equal(await pc.getByTestId('bid-status').innerText(), '의견 마감 D-1');
      assert.match(await pc.innerText(), /배정예산 350,000,000원/);
      // #232(데스크톱 12/05): 사전규격 카드에 자동 판단 한 줄(규칙 — 규격서를 아직 안 읽었으면 제목·분류로) + '의견 마감' 뜻 한 줄
      const pj = pc.getByTestId('bid-pre-judge');
      assert.equal(await pj.getAttribute('data-can'), 'yes', await pj.innerText());
      assert.match(await pj.innerText(), /자동 판단 다짐 · 우리가 할 수 있는 일/);
      assert.equal(await pj.getByTestId('bid-pre-basis').innerText(), '규격서 읽기 전 — 제목·분류로 판단');
      assert.equal(await pc.getByTestId('bid-pre-due-note').innerText(), '의견 마감 = 본공고 전에 규격서에 의견을 내는 기한(입찰 마감 아님)');
      assert.match(await band.getByTestId('bids-prespec-due-note').innerText(), /입찰 마감 아님/);
      assert.equal(await card.getByTestId('bid-pre-judge').count(), 0, '입찰 카드에는 사전규격 판단 줄 없음');
      assert.equal(await owner.getByTestId('bids-outside-row').filter({ hasText: 'E2E226 시험연구단지' }).count(), 0, "띠에 보인 사전규격은 '목록 밖'에 다시 안 나옴");
      const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${w}: ${overlapText(ov)}`);
      await owner.screenshot({ path: `${SHOTS}/226-prespec-band-${w}.png` });
    }
    // 줄을 누르면 그 사전규격 상세 — 참가자격은 '본공고 때 확인'(오류·실패 표시 아님)
    await owner.getByTestId('bids-prespec-row').first().click();
    const det = owner.getByTestId('bid-detail'); await det.waitFor();
    assert.match(await det.innerText(), /E2E226 시험연구단지 체력단련실/);
    await det.getByTestId('bid-elig-detail-prespec').waitFor();
    assert.match(await det.getByTestId('bid-elig-detail-line').innerText(), /사전규격 — 참가자격은 본공고 때 확인/);
    assert.equal(await det.getByTestId('bid-elig-detail-miss').count(), 0);
    await owner.keyboard.press('Escape');
    await det.waitFor({ state: 'detached' });
    // [사전규격] 탭에서 모두 보기
    await owner.getByTestId('bids-prespec-all').click();
    await owner.waitForFunction(() => /tab=prespec|bt=prespec/.test(location.search));
    await owner.getByTestId('sales-bid').filter({ hasText: 'E2E226 시험연구단지' }).waitFor();
    assert.equal(await owner.getByTestId('bids-prespec-band').count(), 0, '[사전규격] 탭은 띠 없음');
  } finally {
    await sql`delete from sales_src_rows where src_id = any(${ids})`;
    await owner.setViewportSize({ width: 1366, height: 900 });
  }
}
