// #226(로컬 12/05): 진행 중 탭 위 '사전규격 — 곧 입찰' 띠 — 의견 마감 임박순·배정예산·지역, 줄을 누르면 입찰 상세(참가자격 '본공고 때 확인'),
// #228: 진행 중 목록 안에도 사전규격 카드(딱지·의견 마감 D-n·배정예산, 입찰과 함께 임박순) · 개수 '입찰 n + 사전규격 n',
// [사전규격] 탭에서 모두 보기 · 1366·390 폭에서 겹침 0
// 12/16 ffa5da71 영업기회 찾기 정리: 띠 → 거르기 줄 [전체|본공고|사전규격] 나눔 단추 + 표 안 사전규격 줄 · 판단·배정예산·의견 마감은 오른쪽 상세 · [사전규격]은 '처리 상태' 고르기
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
    const det = owner.getByTestId('bid-detail');
    const ddOf = (k) => det.getByTestId('bid-panel-dl').locator(`xpath=./dt[normalize-space(.)="${k}"]/following-sibling::dd[1]`);
    const rowOf = (t) => owner.getByTestId('sales-bid').filter({ hasText: t });
    for (const [w, h] of [[1366, 900], [390, 844]]) {
      await owner.setViewportSize({ width: w, height: h });
      await owner.goto(`${BASE}/s/sales/bids?tab=open&q=${q}`);
      // 12/16 ffa5da71: 진행 중 위 '사전규격 — 곧 입찰' 띠 → 거르기 줄 나눔 단추 [전체 | 본공고 | 사전규격](개수) + 같은 표 안 사전규격 줄(입찰과 함께 마감 임박순)
      const card = rowOf('E2E226 시험구'); await card.waitFor();
      const seg = owner.getByTestId('bids-seg');
      assert.match(await seg.getByTestId('bids-seg-all').innerText(), /전체\s*3/);
      assert.match(await seg.getByTestId('bids-seg-main').innerText(), /본공고\s*1/);
      assert.match(await seg.getByTestId('bids-seg-pre').innerText(), /사전규격\s*2/, "#228 개수 '입찰 n + 사전규격 n' → 나눔 단추 개수(관련 낮은 공고는 접힌 묶음에 따로)");
      const main = owner.getByTestId('hub-table').first();
      assert.deepEqual(await main.getByTestId('sales-bid').evaluateAll((els) => els.map((e) => e.getAttribute('data-id'))), [ids[0], ids[1], ids[2]], '의견 마감 D-1 → D-2 → 입찰 D-5');
      // 사전규격 줄: 마감 칸 'D-n · 사전규격 의견'(입찰 줄은 '입찰 마감') · 지역 · 발주처 · 배정예산
      // (휴대폰은 마감 칸 대신 제목 아래 칩 — 칸 순서가 달라 따로 봄)
      const pc = rowOf('E2E226 시험연구단지'); const p2 = rowOf('E2E226 2027년');
      for (const [r, re] of [[pc, /D-1\s*사전규격 의견/], [pc, /세종 · 시험연구회/], [p2, /D-2\s*사전규격 의견/], [p2, /인천/], [card, /D-5 · 준비 시작\s*입찰 마감/], [card, /부산광역시 시험구청/]]) assert.match(await r.innerText(), re);
      if (w === 1366) { // 예산 칸은 넓은 화면만(휴대폰은 상세에서)
        assert.match(await pc.innerText(), /3억 5,000만 원/);
        assert.match(await p2.innerText(), /1억 2,000만 원/);
      }
      // #228 보완: 관련 낮은 공고는 접힘
      const low = owner.getByTestId('bids-pre-low');
      assert.match(await low.locator('summary').innerText(), /관련 낮은 공고 1건/);
      assert.equal(await low.evaluate((el) => el.open), false, '먼 일은 접혀 있음');
      assert.equal(await low.getByTestId('sales-bid').filter({ hasText: 'E2E226 시험동 국민체육센터 청소' }).count(), 1, '마감 D-1 이어도 관련 낮은 묶음 안');
      assert.equal(await owner.getByTestId('bids-outside-row').filter({ hasText: 'E2E226 시험연구단지' }).count(), 0, "표에 보인 사전규격은 '목록 밖'에 다시 안 나옴");
      const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${w}: ${overlapText(ov)}`);
      await owner.screenshot({ path: `${SHOTS}/226-prespec-band-${w}.png` });
      if (w === 1366) {
        // 사전규격 상세(오른쪽): '사전규격' 딱지 · 배정예산 · 의견 마감 · #232 자동 판단 한 줄(규격서 읽기 전 — 제목·분류로)
        await pc.getByTestId('bid-open').click(); await det.waitFor();
        assert.equal(await det.getByTestId('bid-prespec').innerText(), '사전규격');
        assert.equal(await ddOf('예산').innerText(), '350,000,000원 (배정예산)');
        assert.match(await ddOf('마감').innerText(), /23:59 \(의견 마감\)$/);
        assert.match(await det.getByTestId('bid-pre-judge').innerText(), /^다짐 · 우리가 할 수 있는 일/);
        assert.match(await det.getByTestId('bid-fit').innerText(), /규격서 읽기 전 — 제목·분류로 판단/);
        // 대표 12/18 되살리기: '의견 마감' 뜻 한 줄 · 판단 줄 머리 '자동 판단'(AI 면 'AI 판단') · 할 수 있는지 색(data-can)
        assert.equal(await det.getByTestId('bid-pre-due-note').innerText(), '의견 마감 = 본공고 전에 규격서에 의견을 내는 기한(입찰 마감 아님)');
        assert.equal(await det.getByTestId('bid-pre-judge-by').innerText(), '자동 판단');
        assert.equal(await det.locator('li[data-can]').first().getAttribute('data-can'), 'yes');
        await det.getByTestId('hub-side-close').click(); await det.waitFor({ state: 'detached' });
        // 본 공고 B1 상세: 사전규격 딱지·판단 줄 없음 · 발주처 지역
        await card.getByTestId('bid-open').click(); await det.waitFor();
        assert.match(await det.innerText(), /부산 · 부산광역시 시험구청/);
        assert.equal(await det.getByTestId('bid-prespec').count(), 0, '입찰 상세에는 사전규격 딱지 없음');
        assert.equal(await det.getByTestId('bid-pre-judge').count(), 0, '입찰 상세에는 사전규격 판단 줄 없음');
        await det.getByTestId('hub-side-close').click(); await det.waitFor({ state: 'detached' });
      }
      // [사전규격]만 보기 — 의견 마감 임박순
      await seg.getByTestId('bids-seg-pre').click();
      await owner.waitForFunction(() => document.querySelectorAll('[data-testid="hub-table"]')[0]?.querySelectorAll('[data-testid="sales-bid"]').length === 2);
      assert.deepEqual(await main.getByTestId('sales-bid').evaluateAll((els) => els.map((e) => e.getAttribute('data-id'))), [ids[0], ids[1]], '사전규격만 · 의견 마감 임박순');
    }
    // 줄을 누르면 그 사전규격 상세(휴대폰은 아래에서 올라오는 창) — 참가자격은 '본공고 때 확인'(오류·실패 표시 아님, '자세히' 안 참가자격 상자)
    await rowOf('E2E226 시험연구단지').getByTestId('bid-open').click();
    await det.waitFor();
    assert.match(await det.innerText(), /E2E226 시험연구단지 체력단련실/);
    await det.getByTestId('bid-panel-more').locator(':scope > summary').click();
    await det.getByTestId('bid-elig-detail-prespec').waitFor();
    assert.match(await det.getByTestId('bid-elig-detail-line').innerText(), /사전규격 — 참가자격은 본공고 때 확인/);
    assert.equal(await det.getByTestId('bid-elig-detail-miss').count(), 0);
    await owner.keyboard.press('Escape');
    await det.waitFor({ state: 'detached' });
    // [사전규격] 처리 상태에서 모두 보기(12/16: 띠의 [모두 보기] → 거르기 줄 '처리 상태' 고르기 — 휴대폰은 [거르기]를 펼쳐서)
    await owner.getByTestId('hub-filter-toggle').click();
    await owner.getByTestId('sales-bids-status').selectOption('prespec');
    await owner.waitForFunction(() => /tab=prespec|bt=prespec/.test(location.search));
    await rowOf('E2E226 시험연구단지').waitFor();
    assert.equal(await owner.getByTestId('bids-seg').count(), 0, '[사전규격] 처리 상태는 나눔 단추 없음');
  } finally {
    await sql`delete from sales_src_rows where src_id = any(${ids})`;
    await owner.setViewportSize({ width: 1366, height: 900 });
  }
}
