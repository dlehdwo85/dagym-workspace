// 대표 검수 10/20 ② 앱 영업 공간 정리(390)(+#543 원문 없는 공고 = 번호 검색 안내·복사): 리드 카드 전화·문자 줄·홈페이지 칩·한국어 날짜 → 파이프라인은 칸반 대신 단계 칩 목록 → 입찰 카드 원문·공고문 내려받기·마감 한국어 → 입찰 상세 한국어 칸 + 관리자 원본 접힘(영문 키 없음) → 허브 시설 전화 줄·상세
import assert from 'node:assert/strict';

export async function salesAppFlow({ browser, desk, ctx, sql, BASE, SHOTS }) {
  const ymd = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() + n * 864e5));
  const put = (scope, tbl, row) => sql`insert into sales_src_rows (scope, tbl, src_id, row) values (${scope}, ${tbl}, ${String(row.id)}, ${sql.json(row)})`;
  const ids = ['E2E-APP-L1', 'E2E-APP-N1', 'E2E-APP-W1', 'E2E-APP-F1', 'E2E-APP-N2', 'E2E-APP-R1', 'E2E-APP-S1', 'E2E-APP-S2'];
  await sql`delete from sales_src_rows where src_id = any(${ids})`;
  await put('default', 'leads', { id: ids[0], name: 'E2E 앱 거래처', sales_status: '미팅예정', region: '경기', next_contact_date: ymd(2), phone: '031-123-4567', contact_name: '김소장', homepage: 'https://example.com/e2e', expected_revenue: '0.00', updated_at: `${ymd(0)}T01:00:00Z` });
  await put('global', 'procurement_notices', { id: ids[1], title: 'E2E 앱 체육시설 위탁운영', issuer: '성남시청', region: '경기', related: true, first_seen_at: `${ymd(0)}T00:30:00+09:00`, deadline_at: `${ymd(5)}T10:00:00`, current_status: '공고중', source_type: 'g2b_bid', fit_business: 'hilink', household_count: 800, source_url: 'https://example.com/notice/1', attachment_urls: ['https://www.g2b.go.kr/files/notice.hwp'], budget: '385000000.00', office_phone: '031-729-2600', complex_name: '분당 스포츠센터' });
  // #543: 바로 가는 공고 주소가 없는 원천(온비드 첫 화면 주소) → [원문] 대신 번호 검색 안내
  await put('global', 'procurement_notices', { id: ids[4], title: 'E2E 앱 스포츠센터 매점 사용허가', issuer: '시험구', region: '경기', related: true, first_seen_at: `${ymd(0)}T00:40:00+09:00`, deadline_at: `${ymd(6)}T10:00:00`, current_status: '공고중', source_type: 'onbid_lease', source_external_id: '202610-E2E-00', notice_no: '202610-E2E-00', fit_business: 'dagym', source_url: 'https://www.onbid.co.kr' });
  // 로컬 10/24 12:20(#537 후속): 오늘 들어온 낙찰 결과 — 오늘 새 공고가 아니라 아래 '결과' 묶음
  await put('global', 'procurement_notices', { id: ids[5], title: 'E2E 앱 헬스기구 구매 낙찰 결과', issuer: '시험 과학기술원', region: '경기', related: true, fit_business: '다짐', first_seen_at: `${ymd(0)}T00:50:00+09:00`, posted_date: ymd(0), deadline_at: `${ymd(-3)}T10:00:00`, current_status: '낙찰', winner_name: 'E2E낙찰사', source_type: 'g2b_bid', source_external_id: 'E2E-R1-000' });
  // 로컬 10/24 12:58(#537 후속2): 상태 '마감임박'(3일 안 마감)은 진행 중 → D-2 배지 / 온비드 매각·마감 지난 공고는 오늘 새 공고에서 뺌
  await put('global', 'procurement_notices', { id: ids[6], title: 'E2E 앱 골프클럽 골프숍 사용·수익허가', issuer: '시험구', region: '경남', related: true, fit_business: '다짐', first_seen_at: `${ymd(0)}T00:55:00+09:00`, posted_date: ymd(0), deadline_at: `${ymd(2)}T16:00:00+09:00`, current_status: '마감임박', source_type: 'onbid_lease', source_external_id: 'E2E-909609', notice_no: 'E2E-909609', source_url: 'https://www.onbid.co.kr', bid_category: '임대' });
  await put('global', 'procurement_notices', { id: ids[7], title: 'E2E 앱 골프장 27홀 매각 수의계약 공고', issuer: '시험 레스포타운', region: '경남', related: true, fit_business: '다짐', first_seen_at: `${ymd(0)}T00:56:00+09:00`, posted_date: ymd(0), deadline_at: `${ymd(-17)}T17:00:00+09:00`, current_status: '마감', source_type: 'onbid_lease', source_external_id: 'E2E-905892', notice_no: 'E2E-905892', source_url: 'https://www.onbid.co.kr', bid_category: '매각' });
  await put('default', 'opportunity_work', { id: ids[2], notice_id: ids[1], status: '검토 중', memo: '현장 설명회 10/25', next_action_date: ymd(3) });
  await put('global', 'operating_facility_prospects', { id: ids[3], name: 'E2E 앱 시설', address: '경기 수원시', household_count: 1500, facility_type: '아파트', region: '경기', office_phone: '031-222-3333', completion_date: '2024-05-13', first_seen_at: ymd(0) }); // S1-3: 원본 칸 이름(household_count·completion_date)
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })}) on conflict (key) do nothing`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  const m = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', permissions: ['clipboard-read', 'clipboard-write'], storageState: await desk.storageState() });
  try {
    const p = await m.newPage();
    // 리드 카드: 전화·문자·홈페이지가 카드 안에, 날짜 10. 22.(목)
    await p.goto(`${BASE}/s/sales/leads`);
    const card = p.getByTestId('sales-lead-card').filter({ hasText: 'E2E 앱 거래처' });
    await card.waitFor();
    assert.match(await card.getByTestId('contact-call').innerText(), /전화 031-123-4567/);
    assert.equal(await card.getByTestId('contact-sms').count(), 1);
    assert.match(await card.getByTestId('contact-link').innerText(), /홈페이지/);
    assert.match(await card.innerText(), /다음 연락 \d{1,2}\. \d{1,2}\.\([일월화수목금토]\)/, '날짜 한국어');
    assert.ok(!/0\.00|2026-/.test(await card.innerText()), '0.00·ISO 날짜 없음');
    const tabs = (await p.getByTestId('mobile-tabs').locator(':scope > *').allInnerTexts()).map((x) => x.replace(/\d+/g, '').trim());
    assert.deepEqual(tabs, ['홈', '영업기회', '영업 진행', '제안·계약', '메시지'], '#537 대표 10/24: 영업 하단 5칸 — 입찰은 영업기회 안(#438)');
    // #537 영업기회 = 허브 › 입찰(오늘 새 공고·마감 임박(3일)·진행 중) · 입찰 화면에서도 영업기회 칸 켜짐
    await p.getByTestId('mobile-tabs').getByRole('link', { name: '영업기회' }).tap();
    await p.waitForURL(/\/s\/sales\/hub\?tab=bids&bt=today$/); // #613: 기본 칩은 '진행 중'이지만 앱 하단 칸은 오늘 새 공고로
    const hb = p.getByTestId('sales-bids'); await hb.waitFor();
    assert.equal(await p.getByTestId('sales-hub-bids').getAttribute('aria-pressed'), 'true', '입찰 칩 선택'); // 12/16 ffa5da71: 밑줄 탭
    // 12/16 ffa5da71: 처리 상태 칩 → 거르기 줄의 [처리 상태] 고르기(휴대폰은 [거르기]를 눌러 펼침)
    await hb.getByTestId('hub-filter-toggle').tap();
    const stSel = hb.getByTestId('sales-bids-status');
    // #608·#611(대표 10/25): 허브 입찰 탭 = 전체 기능, '마감 임박'·'준비 기간' 없음, '오늘 새 공고 n' 건수, 입찰·공고 전체 보기 링크 없음(페이지 합침)
    await p.waitForFunction(() => /\d+건/.test(document.querySelector('[data-testid="sales-bids-status"] option[value="skip"]')?.textContent ?? '')); // 목록을 불러오면 건수
    assert.deepEqual((await stSel.locator('option').allTextContents()).map((x) => x.replace(/\d+/g, 'n').trim()).filter((x) => !x.includes('발주처 취소')),
      ['처리 상태: 진행 중', '처리 상태: 사전규격', '처리 상태: 오늘 새 공고 n', '처리 상태: 진행 기록 있음', '처리 상태: 관련 전체', '처리 상태: 오늘 마감', '처리 상태: 협력사 모집', '처리 상태: 낙찰 분석', '처리 상태: 취소 n건', '처리 상태: 완료 n건', '처리 상태: 미참여 n건'] /* #1142(cef72be): 미참여 */); // 380차 #1015: [대상 아님] → [취소]·[완료]
    assert.equal(await hb.getByTestId('bids-all-link').count(), 0);
    assert.match(await stSel.locator('option[value="today"]').textContent(), /^처리 상태: 오늘 새 공고 [1-9]\d*$/, '오늘 새 공고 건수');
    // 338차(대표 11/02 #922): 오늘 새 공고 아래 날짜별 7칸(오늘부터·건수) + 날짜 고르기 → 어제 = 주소 bt=날짜 · 오늘로 돌아오면 bt=today (12/16: 칩 → [날짜] 고르기)
    const kst = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(ms));
    const td = kst(Date.now()), yd = kst(Date.now() - 864e5);
    const days = hb.getByTestId('bids-days'); await days.waitFor();
    assert.equal(await days.locator('option').count(), 7, '최근 7일');
    assert.match(await days.locator('option[value="today"]').textContent(), /오늘 [1-9]\d*건$/, '오늘 = 오늘 새 공고 수');
    await days.selectOption(yd);
    await p.waitForURL(new RegExp(`bt=${yd}`));
    assert.match(await hb.getByTestId('bids-day-note').innerText(), /새 공고 \d+건 — 그날 처음 수집했거나 공고일이 그날인 공고/); // 대표 12/18 되살리기
    assert.equal(await hb.getByTestId('bids-day-pick').inputValue(), yd);
    await p.screenshot({ path: `${SHOTS}/338-bids-days-390.png` });
    await days.selectOption('today');
    await p.waitForURL(/bt=today/);
    // 339차(대표 11/02 #924): 지역(시·도) — 경기(체육시설·매점)·경남(골프숍) 건수, 경기 → 주소 br=경기 · 경남 공고 빠짐 · 다시 전체 (12/16: 칩 → [지역] 고르기)
    const rgSel = hb.getByTestId('sales-bids-region'); await rgSel.waitFor();
    assert.match(await rgSel.locator('option[value="경기"]').textContent(), /^경기 [1-9]\d*$/); assert.match(await rgSel.locator('option[value="경남"]').textContent(), /^경남 [1-9]\d*$/);
    await rgSel.selectOption('경기');
    await p.waitForURL(/br=%EA%B2%BD%EA%B8%B0|br=경기/);
    await hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 골프클럽 골프숍' }).waitFor({ state: 'detached' }); // 경남 공고는 경기에서 빠짐(목록 다시 읽은 뒤)
    await hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 체육시설' }).waitFor();
    await p.screenshot({ path: `${SHOTS}/339-bids-region-390.png` });
    await rgSel.selectOption('');
    await p.waitForFunction(() => !location.search.includes('br='));
    await hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 골프클럽 골프숍' }).waitFor();
    const res = hb.getByTestId('bids-results'); await res.waitFor();
    assert.match(await res.locator('summary').innerText(), /결과\(낙찰·유찰\) 1건/);
    assert.equal(await hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 헬스기구 구매 낙찰 결과' }).count(), 1, '결과는 오늘 새 공고 목록에 없고');
    assert.equal(await res.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 헬스기구 구매 낙찰 결과' }).count(), 1, '결과 묶음에만');
    // 표 '마감' 칸(휴대폰은 숨은 칸이라 글자로 읽음)
    assert.equal((await hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 골프클럽 골프숍' }).getByTestId('bid-status').textContent()).trim(), 'D-2', '#537 후속2: 마감임박(3일 안)은 마감·취소가 아니라 D-2');
    assert.equal(await hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 골프장 27홀 매각' }).count(), 0, '온비드 매각·마감 지난 공고는 오늘 새 공고에 없음');
    const prepCard = hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 체육시설' });
    // 대표 12/18 되살리기: 대표 10/24 ③ D-4~D-10 = 'D-5 · 준비 시작' 주황 + 줄 왼쪽 주황(data-prep) · #608 D-0~3 = 왼쪽 빨강(data-urgent)
    assert.equal((await prepCard.getByTestId('bid-status').textContent()).trim(), 'D-5 · 준비 시작');
    assert.equal(await prepCard.getAttribute('data-prep'), '1');
    assert.equal(await prepCard.getAttribute('data-urgent'), null, 'D-5 는 주황 줄만');
    const golf = hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 골프클럽 골프숍' });
    assert.equal(await golf.getAttribute('data-urgent'), '1', '#608 D-0~3 = 빨강 줄'); assert.equal(await golf.getAttribute('data-prep'), null);
    await stSel.selectOption('open');
    await hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 체육시설' }).waitFor();
    assert.equal(await hb.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 골프장 27홀 매각' }).count(), 0, '마감 지난 공고는 진행 중에 없음');
    await p.waitForFunction(() => !location.search.includes('bt=today')); // 기본(진행 중)은 주소에서 빠짐
    assert.match(await p.getByTestId('mobile-tabs').getByRole('link', { name: '영업기회' }).getAttribute('class'), /font-bold/, '영업기회 칸 켜짐');
    await p.locator('#wos-intro').waitFor({ state: 'detached' }).catch(() => {}); // 첫 실행 애니메이션(약 1초)이 끝난 뒤
    await p.screenshot({ path: `${SHOTS}/226-sales-app-hub-bids.png` });
    await p.goto(`${BASE}/s/sales/leads`);
    await p.getByTestId('sales-lead-card').filter({ hasText: 'E2E 앱 거래처' }).waitFor();
    await p.screenshot({ path: `${SHOTS}/139-sales-app-leads.png` });
    // 대표 10/20 5): 영업 목록 상단 'AI에게 요청' → 예시 칩 → AI 비서(영업 맥락)로
    if (await p.getByTestId('ai-ask').count()) {
      await p.getByTestId('ai-ask').tap();
      await p.getByTestId('ai-ask-examples').getByRole('button', { name: '미팅 예정 리드 요약' }).tap();
      await p.waitForURL(/\/assistant\?space=sales&q=/);
      await p.goto(`${BASE}/s/sales/leads`);
      await p.getByTestId('sales-lead-card').filter({ hasText: 'E2E 앱 거래처' }).waitFor();
    }
    // 파이프라인: 휴대폰은 단계 칩 + 목록
    await p.goto(`${BASE}/s/sales/pipeline`);
    await p.getByTestId('pipeline-list').waitFor();
    assert.ok((await p.getByTestId('pipeline-stage').count()) >= 2, '전체 + 단계 칩');
    assert.ok((await p.getByTestId('pipeline-item').count()) >= 1);
    await p.getByTestId('pipeline-stage').filter({ hasText: '미팅예정' }).first().tap();
    await p.getByTestId('pipeline-item').filter({ hasText: 'E2E 앱 거래처' }).waitFor();
    assert.equal(await p.locator('section.w-60').evaluateAll((els) => els.filter((e) => e.offsetParent !== null).length), 0, '칸반은 PC 에서만');
    // 입찰 줄 → 상세(휴대폰 = 아래에서 올라오는 창): 사업·마감 한국어·예산·공고문 받기·원문 → '자세히' 안에 한국어 칸 + 관리자 원본 접힘
    await p.goto(`${BASE}/s/sales/bids`);
    const bid = p.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 체육시설' });
    await bid.waitFor();
    assert.equal((await bid.getByTestId('bid-business').textContent()).trim(), '하이링크', 'S1-3: fit_business 로 사업 표시');
    await bid.getByTestId('bid-open').tap();
    const d = p.getByTestId('bid-detail'); await d.waitFor();
    const dl = await d.getByTestId('bid-panel-dl').innerText();
    assert.match(dl, /마감\s*\d{1,2}\. \d{1,2}\.\([일월화수목금토]\) 10:00/);
    assert.match(dl, /예산\s*385,000,000원/);
    assert.match(dl, /사업\s*하이링크/);
    assert.equal(await d.getByTestId('bid-docs').getByTestId('bid-doc-file').count(), 1, '공고문 받기');
    assert.equal(await d.getByTestId('bid-docs').getByTestId('bid-doc-url').innerText(), '원문 열기');
    await d.getByTestId('bid-panel-more').locator(':scope > summary').tap(); // 12/16: 옛 상세 전체는 '자세히' 접기 안
    const dt = await d.innerText();
    for (const k of ['공고명', '단지', '발주처', '마감', '예산', '문서', '연락처', '상태', '메모', '다음 조치']) assert.ok(dt.includes(k), `상세 칸 ${k}`);
    assert.ok(!/source_url|office_phone|deadline_at/.test(dt), '영문 키 노출 없음(원본은 접힘)');
    assert.match(dt, /800세대/, 'S1-3: household_count');
    // S1-4: 값 없는 정보 칸은 '후속조사 필요', 접힘 '과업·참가자격·요건 상세', 첨부는 같은 도메인 중계로
    assert.ok(/추정가격[\s\S]*후속조사 필요/.test(dt), '추정가격 없으면 후속조사 필요');
    assert.equal(await d.getByTestId('bid-detail-more').count(), 1);
    assert.match(await d.getByTestId('bid-doc-file').first().getAttribute('href'), /^\/api\/bids\/file\?u=https%3A%2F%2Fwww\.g2b\.go\.kr/, '공공 사이트 첨부는 같은 도메인 중계');
    assert.equal(await d.getByTestId('bid-raw').count(), 1, '관리자 원본 보기 접힘');
    assert.equal(await d.getByTestId('bid-raw').evaluate((el) => el.open), false);
    await p.screenshot({ path: `${SHOTS}/140-sales-app-bid-detail.png` });
    await p.getByRole('dialog').getByLabel('닫기', { exact: true }).tap().catch(() => p.keyboard.press('Escape'));
    // #543 → #261: 온비드 번호를 모르는 줄 → [원문] 없이 '온비드 공고검색 → 공고명 칸에 (제목 앞부분)' + [공고명 복사] — 12/16: 줄에는 링크가 없고 상세의 '공고 원문' 칸에
    const ob = p.getByTestId('sales-bid').filter({ hasText: 'E2E 앱 스포츠센터 매점' });
    await ob.waitFor();
    assert.equal(await ob.getByTestId('contact-link').count(), 0, '첫 화면 주소는 [원문]으로 걸지 않음');
    await ob.getByTestId('bid-open').tap();
    const od = p.getByTestId('bid-detail'); await od.waitFor();
    assert.equal(await od.getByTestId('bid-doc-url').count(), 0);
    const hint = od.getByTestId('bid-docs').getByTestId('bid-search-hint');
    assert.match(await hint.innerText(), /^온비드 공고검색 → 공고명 칸에 E2E 앱 스포츠센터\s*공고명 복사$/);
    assert.equal(await hint.getByRole('link', { name: '온비드 공고검색' }).getAttribute('href'), 'https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancsrch/PbancClgInqController/mvmnSrchPbancClg.do');
    await hint.getByTestId('bid-search-copy').tap();
    await p.getByText('공고명을 복사했습니다 — 온비드 공고검색 → 공고명 칸에 붙여 넣어 검색하세요').waitFor();
    assert.equal(await p.evaluate(() => navigator.clipboard.readText()), 'E2E 앱 스포츠센터');
    await p.getByTestId('toast').getByLabel('알림 닫기').tap();
    await hint.scrollIntoViewIfNeeded();
    await p.waitForTimeout(400); // 상세 창이 다 열린 뒤 화면 저장
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 1, `휴대폰 공고 상세 가로 넘침 ${over}px`);
    await p.screenshot({ path: `${SHOTS}/224-bid-search-hint-mobile.png` });
    await p.getByRole('dialog').getByLabel('닫기', { exact: true }).tap().catch(() => p.keyboard.press('Escape'));
    // 허브 시설: 줄 → 상세(관리사무소 번호 [문자][전화] · 날짜 한국어) — 12/16: 줄의 전화·날짜 줄은 오른쪽 상세로 옮김
    await p.goto(`${BASE}/s/sales/hub?tab=facilities&q=${encodeURIComponent('E2E 앱 시설')}`); // 30건씩 쪽 나눔 — 찾기로 첫 쪽에
    const f = p.getByTestId('sales-hub-item').filter({ hasText: 'E2E 앱 시설' });
    await f.waitFor();
    assert.match(await f.innerText(), /1,500세대 · 2024년 5월/, '휴대폰 줄: 세대수·준공 한국어');
    await f.tap();
    const hd = p.getByTestId('hub-detail'); await hd.waitFor();
    assert.match(await hd.getByTestId('hub-office').innerText(), /관리사무소[\s\S]*031-222-3333/);
    assert.equal(await hd.getByTestId('hub-office').getByTestId('contact-call').getAttribute('href'), 'tel:0312223333');
    assert.equal(await hd.getByTestId('hub-office').getByTestId('contact-sms').count(), 1);
    const hdl = await hd.getByTestId('hub-panel-dl').innerText();
    assert.match(hdl, /준공\s*2024\. 5\. 13\.\(월\)/, '날짜 한국어(올해 아니면 연도)');
    assert.match(hdl, /목록에 추가\s*\d{1,2}\. \d{1,2}\.\(.\)/);
    assert.equal(await hd.getByTestId('hub-raw').count(), 1);
  } finally {
    await m.close().catch(() => {});
    await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: false }).catch(() => {});
    await sql`delete from sales_src_rows where src_id = any(${ids})`.catch(() => {});
  }
}
