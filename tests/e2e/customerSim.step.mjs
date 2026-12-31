// #599(대표 10/25 저녁, 로컬 16:50 — '고객사로 보기'는 #94 "대신 보기 없음" 결정이라 보류): 새 고객사 시뮬레이션을 시험 서버 가입 흐름으로.
// 가입 → 회사 정보·업종 → 확인 링크(개발 모드) → 온보딩 3단계 → 첫 화면(1366·390) → 관리 › 공간 켜기 → 영업 데이터 설정 → 마케팅 첫 화면 → 사용량 → 알림.
// 점검 기준 = docs/handoff/SUPER_ADMIN_SCOPE_2026-10-25.md §3:
//   1 우리 회사 이름·브랜드가 어디에도 안 나오는지  2 수집기 키 없는 것이 '오류'가 아니라 '신청 필요'인지  3 마케팅 연결 계정 0개 = '채널 연결 3단계'
//   4 첫날 알림이 환영·다음 할 일뿐인지  5 사용량에 원가·모델 이름이 없는지  + §4 고객 관리자 API 응답 금지 낱말 검사.
// 발견한 것은 findings 로 모아 끝에 0건을 단언한다(149차: 조사·캡처 → #602 서버 구현 뒤 단언. E2E_SIM_LOOSE=1 이면 로그만). 운영 계정은 만들지 않는다(시험 DB 만).
import assert from 'node:assert/strict';
import { Client } from '../helpers.mjs';
import { FORBIDDEN_WORDS, INTERNAL_NAMES, snip } from '../customerWords.mjs';

export async function customerSim({ browser, BASE, SHOTS, sql }) {
  const email = 'owner@hanbit.test', pw = 'hanbit-pass-1234', company = '한빛물류';
  const findings = []; const note = (k, s) => { findings.push(`${k}: ${s}`); console.log('    #599 발견', k, '—', s); };
  const scanText = (k, text) => { const a = snip(text, INTERNAL_NAMES); if (a.length) note(`§3-1 ${k} 내부 이름`, a.join(' | ')); const b = snip(text, FORBIDDEN_WORDS); if (b.length) note(`§4 ${k} 금지 낱말`, b.join(' | ')); };
  const c = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  const p = await c.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  const shot = (name, opt = {}) => p.screenshot({ path: `${SHOTS}/${name}`, ...opt });
  // AI 동의 안내(가입·초대 목록의 AI 줄, 로그인 뒤 동의 창)는 개인정보 국외 이전 고지라 받는 회사 이름(Anthropic·OpenAI)을 적어야 함 — 대표 11/19 결정(동의 창 '누구에게')·#1086.
  // 그래서 §4 검사 본문에서는 그 안내만 빼고, 안내 글 자체는 아래 consentScan 에서 '받는 회사 이름 말고 다른 금지 낱말이 없는지' 따로 본다
  const CONSENT = '[data-testid="ai-consent-line"],[data-testid="ai-consent"]';
  const body = () => p.evaluate((sel) => { const els = [...document.querySelectorAll(sel)]; const was = els.map((e) => e.style.display); els.forEach((e) => { e.style.display = 'none'; }); const t = document.body.innerText; els.forEach((e, i) => { e.style.display = was[i]; }); return t; }, CONSENT);
  const consentScan = async (k) => { for (const t of await p.locator(CONSENT).allInnerTexts()) scanText(`${k} AI 동의 안내`, t.replace(/Anthropic|OpenAI/g, '')); };
  let mc = null;
  try {
    // ── 1) 가입: 계정 → 회사 정보·업종(1366)
    await p.goto(BASE + '/signup');
    await p.getByLabel('이름').fill('김대표'); await p.getByLabel('이메일').fill(email);
    await p.locator('input[type="password"]').first().fill(pw);
    for (const k of ['terms', 'privacy', 'age14', 'ai']) await p.getByTestId(`agree-${k}`).check(); // #1087 AI 동의 필수
    await shot('281-cust-signup-account.png');
    scanText('가입 1단계', await body()); await consentScan('가입 1단계');
    await p.getByTestId('signup-next').click();
    await p.getByTestId('mode-team').click();
    await p.getByTestId('signup-step-company').locator('input').first().fill(company);
    { // 406차 범용화 G-09: 가입 업종에 '외식·카페'·'학원·교습'·'시설관리·용역'(맨 끝은 '기타')
      const opts = await p.getByTestId('signup-industry').locator('option').allTextContents();
      for (const x of ['외식·카페', '학원·교습', '시설관리·용역']) assert.ok(opts.includes(x), `가입 업종에 ${x}: ${opts.join(',')}`);
      assert.equal(opts.at(-1), '기타');
    }
    await p.getByTestId('signup-industry').selectOption('유통·판매');
    await shot('282-cust-signup-company.png');
    scanText('가입 2단계(회사 정보·업종)', await body());
    await p.waitForTimeout(2700); // 가입 화면 연 뒤 2.5초 안 제출은 봇으로 봄
    await p.getByTestId('signup-submit').click();
    await p.getByTestId('signup-done').waitFor();
    await shot('283-cust-signup-done.png');
    const link = await p.getByTestId('dev-verify-link').getAttribute('href');
    assert.ok(link?.startsWith('/verify/'), `개발용 확인 링크 ${link}`);
    const [t] = await sql`select t.id, t.name, t.industry, t.spaces from tenants t join users u on u.tenant = t.id where u.email = ${email}`;
    assert.equal(t?.name, company, '회사가 만들어짐');
    assert.equal(t.industry, '유통·판매');
    // ── 2) 확인 링크 → 바로 로그인 → 첫 화면 + 온보딩 창(연락 채널 → 동료 초대 → 알림)
    await p.goto(BASE + link);
    await p.waitForURL(BASE + '/');
    await p.getByTestId('onboarding').waitFor();
    // 149차에서 발견한 버그 되풀이 막기: 첫 화면부터 열린 온보딩 창(포털)이 수화 오류(#418)를 내고 → 실행 애니메이션 덮개가 다시 그려져 영영 안 걷혔음
    await p.locator('#wos-intro').waitFor({ state: 'hidden', timeout: 8000 }); // 재생 뒤 지워지거나(스크립트) 다시 놓여도 html.wi-done 으로 안 보임
    assert.deepEqual(errs.filter((e) => /#418|#423|#425|Hydrat/i.test(e)), [], '첫 화면 수화 오류 없음');
    // #190: 조직 모양 단계 — [나중에]로 넘기면 조직도·역할 단계는 그대로(아래 역할 이름 시험이 공통 이름 5개를 봄)
    await p.getByTestId('ob-org').waitFor();
    await p.getByTestId('onboarding-later').click();
    await p.getByTestId('ob-mail').waitFor();
    assert.equal((await sql`select count(*)::int n from teams where tenant = ${t.id}`)[0].n, 0, '나중에 = 조직도 안 만듦');
    await shot('284-cust-onboarding-channels.png');
    scanText('온보딩 ③ 연락 채널', await body());
    await p.getByTestId('onboarding-next').click(); // 가입 이메일을 회신 주소로(기본) 저장하고 다음
    await p.getByTestId('ob-invite-send').waitFor();
    await shot('285-cust-onboarding-invite.png');
    await p.getByTestId('onboarding-next').click();
    await p.getByTestId('onboarding-push').waitFor();
    await p.getByTestId('onboarding-done').click();
    await p.getByTestId('onboarding').waitFor({ state: 'detached' });
    // 처음 사용 안내 투어(#77)가 바로 뜨면 그 모습도 남기고 건너뛴다
    const tour = p.getByTestId('tour');
    if (await tour.waitFor({ timeout: 4000 }).then(() => true, () => false)) {
      await shot('286-cust-home-tour.png');
      await tour.getByRole('button', { name: '건너뛰기' }).click();
      await p.getByTestId('tour-overlay').waitFor({ state: 'detached' });
    }
    // ── 3) 첫 화면(홈) 1366·390 — 온보딩을 끝내며 레이아웃을 새로 받아도(router.refresh) 실행 애니메이션 덮개가 다시 남지 않아야(IntroGuard)
    await p.getByTestId('home-week').waitFor();
    await p.locator('#wos-intro').waitFor({ state: 'hidden', timeout: 3000 });
    await shot('287-cust-home-1366.png');
    const homeText = await body(); scanText('첫 화면(홈)', homeText);
    assert.ok(homeText.includes(company), '홈에 회사 이름');
    mc = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: await c.storageState() });
    const m = await mc.newPage();
    await m.goto(BASE + '/'); await m.getByTestId('home-week').waitFor();
    await m.locator('#wos-intro').waitFor({ state: 'detached' }).catch(() => {});
    await m.screenshot({ path: `${SHOTS}/288-cust-home-390.png` });
    scanText('첫 화면(휴대폰)', await m.locator('body').innerText());
    // ── 4) 관리 › 사용자 › 공간: 영업·마케팅 켜기(가입 직후 기본값은 로그에 — 둘 다 켜져 있으면 그대로)
    console.log('    #599 가입 직후 공간', JSON.stringify(t.spaces ?? []));
    await p.goto(BASE + '/admin/users?tab=spaces');
    await p.getByTestId('space-toggle-sales').waitFor();
    for (const s of ['sales', 'marketing']) {
      if (await p.getByTestId(`space-toggle-${s}`).isChecked()) continue;
      await p.getByTestId(`space-toggle-${s}`).click(); // 제어 입력: 저장 뒤 화면을 새로 고치며 켜짐(바로 바뀌지 않아 check() 는 못 씀)
      await p.waitForFunction((id) => document.querySelector(`[data-testid="${id}"]`)?.checked === true, `space-toggle-${s}`, { timeout: 15000 });
    }
    await p.getByTestId('space-tabs').waitFor();
    await shot('289-cust-spaces.png');
    // ── 5) 영업 데이터 설정(수집기 12개 첫 화면)
    await p.goto(BASE + '/s/sales/sources');
    await p.getByTestId('sales-collectors').waitFor();
    await p.getByTestId('sales-ai-setup').waitFor();
    await shot('290-cust-sales-sources.png', { fullPage: true });
    const srcText = await body(); scanText('영업 데이터 설정', srcText);
    const cols = await p.locator('[data-testid="sales-collector"]').evaluateAll((els) => els.map((el) => ({ slug: el.dataset.slug, text: el.innerText.replace(/\s+/g, ' ').slice(0, 220) })));
    assert.ok(cols.length >= 12, `수집기 ${cols.length}개`);
    console.log('    #599 수집기 첫 화면', cols.map((x) => `${x.slug}: ${x.text.replace(/^[^·]*/, '').slice(0, 90)}`).join('\n      '));
    const keyChips = cols.filter((x) => /키 필요/.test(x.text));
    if (keyChips.length) note('§3-2 수집기 키 없는 것', `'키 필요: 환경변수 이름'으로 ${keyChips.length}개(${keyChips.map((x) => x.slug).join(', ')}) — 고객에게는 '신청 필요 — 방법 보기'여야`);
    const noState = cols.filter((x) => !/연결됨|신청 필요|연결 안 됨|잠시 중단/.test(x.text));
    if (noState.length) note('§3-2 수집기 연결 상태 없음', noState.map((x) => x.slug).join(', '));
    const srcLeak = cols.filter((x) => /https?:\/\/|\.go\.kr|\.do\b|app_settings|_csrf/i.test(x.text));
    if (srcLeak.length) note('§2 원천 주소·내부 상세', srcLeak.map((x) => x.slug).join(', '));
    const applies = await p.locator('[data-testid="sales-collector-how"]').count();
    console.log('    #599 수집기 상태 칩', `신청 필요 ${await p.locator('[data-state="apply_needed"]').count()}개(방법 보기 ${applies}개) · 연결됨 ${await p.locator('[data-state="connected"]').count()}개 · 잠시 중단 ${await p.locator('[data-state="off"]').count()}개`);
    // #602 고객 화면의 결과 말('받음·일부 받음·못 받음', 요약의 '실패')은 허용 — 걸리는 것은 원인·내부 상세(오류 n건 펼침·키 이름·HTTP 코드·영문 오류 코드). 공용 수집 기록(앞 단계가 넣은 것 포함)이 있어도 같은 기준
    const errChips = cols.filter((x) => /오류 \d+건|SERVICE_KEY|HTTP ?\d{3}|_ERROR\b|Error:/i.test(x.text));
    if (errChips.length) note('§3-2 수집기 오류 원인 표시', `${errChips.length}개(${errChips.map((x) => x.slug).join(', ')}) — 원인은 슈퍼관리자만`);
    // #629 고객 화면의 수집 누락 띠(공용 실패 기록이 있으면 뜸): 줄마다 '오늘 새 공고를 받지 못했습니다…' 한 줄만 — 할 일 문장·[신청 방법]·'자세히'·원문은 우리 회사(내부)에만
    const bannerLines = await p.locator('[data-testid="sales-collector-alert"]').allInnerTexts();
    const badBanner = bannerLines.filter((l) => !/오늘 새 공고를 받지 못했습니다\. 데이터 설정에서 연결을 확인해 주세요/.test(l) || /활용신청|신청 방법|자세히|연속 실패|SERVICE_KEY|HTTP ?\d{3}/.test(l));
    if (badBanner.length) note('§3-2 수집 누락 띠 문장', badBanner.join(' / '));
    console.log('    #599 수집 누락 띠(고객)', bannerLines.length ? `${bannerLines.length}줄 · 첫 줄 "${bannerLines[0].slice(0, 70)}"` : '없음');
    const runs = await p.locator('[data-testid="sales-collector-runs"] li').count();
    if (runs) note('§2 공용 실행 기록', `최근 실행 ${runs}건이 새 회사에도 보임(공용 수집 기록·오류 원인)`);
    if (await p.locator('[data-testid="sales-collector-sent"], [data-testid="sales-collector-keys"]').count()) note('§2 보낸 주소·칸 이름', '원천 주소·첫 줄 칸 이름 상세가 고객 관리자에게 보임');
    // ── 5-1) 413·414차: 새 회사(유통·판매 = 영업 용어 묶음 '일반')의 영업 홈·영업기회 허브
    //   413차: 옛 영업관리에서 옮겨 온 신규 현장·협력사 등록(기본 회사 자료)의 탭·타일·할 일 묶음이 없다
    //   414차: 입찰·시설 수집은 일반 묶음에서 기본 꺼짐 → 그 탭·타일·묶음도 없다. 입찰을 켜면 '관심 검색어를 넣어 주세요', 검색어를 넣으면 그 낱말 공고만
    await p.goto(BASE + '/s/sales'); await p.getByTestId('sales-tiles').waitFor();
    const tileLinks = await p.locator('[data-testid="sales-tile"]').evaluateAll((els) => els.map((el) => el.getAttribute('href') ?? ''));
    assert.ok(tileLinks.length >= 1 && !tileLinks.some((h) => /tab=(buildings|vendors|facilities)/.test(h)), `영업 홈 타일: ${tileLinks.join(' , ')}`);
    assert.equal(await p.getByTestId('sales-todo-vendors').count() + await p.getByTestId('sales-todo-facilities').count(), 0, '협력사·시설 할 일 묶음 없음');
    assert.equal(await p.getByTestId('sales-todo-leads').count(), 1, '리드 연락 묶음은 그대로');
    await p.goto(BASE + '/s/sales/hub'); await p.getByTestId('sales-hub-tabs').waitFor();
    for (const k of ['buildings', 'vendors', 'facilities', 'bids', 'contracts']) assert.equal(await p.getByTestId(`sales-hub-${k}`).count(), 0, `허브에 ${k} 탭 없음`);
    assert.equal(await p.getByTestId('sales-hub-prospects').count() + await p.getByTestId('sales-hub-regions').count(), 2, '공공데이터·지역별 탭은 그대로');
    const allHint = await p.getByTestId('hub-all-empty').innerText().catch(() => '');
    if (allHint) assert.ok(!/단지/.test(allHint) && /거래처·업체·공고/.test(allHint), `[전체] 안내문: ${allHint}`);
    await p.goto(BASE + '/s/sales/hub?tab=vendors'); await p.getByTestId('sales-hub-tabs').waitFor(); // 주소를 직접 넣어도 그 탭으로 가지 않는다
    assert.equal(await p.getByTestId('sales-hub-vendors').count(), 0);
    await shot('413-cust-sales-hub.png');
    // 입찰을 켬(데이터 설정의 '입찰·공고 사용'과 같은 값) → 검색어가 없으면 안내, 검색어를 넣으면 그 낱말이 든 공고만(기본 회사 판정 공고는 안 나옴)
    await sql`update tenants set sales_bids = true where id = ${t.id}`;
    const jid = 'E2E-414-N1', jid2 = 'E2E-414-N2'; const nowIso = new Date().toISOString();
    await sql`delete from sales_src_rows where src_id = any(${[jid, jid2]})`;
    const mk = (id, title, more) => ({ scope: 'global', tbl: 'procurement_notices', src_id: id, origin: 'workin', row: sql.json({ id, title, source_type: 'g2b_bid', source_external_id: id, source_url: 'https://example.test/' + id, issuer: '시험시청', region: '경기',
      first_seen_at: nowIso, created_at: nowIso, updated_at: nowIso, deadline_at: new Date(Date.now() + 6 * 864e5).toISOString(), current_status: '공고중', notice_kind: 'new', ...more }) });
    await sql`insert into sales_src_rows ${sql([mk(jid, 'E2E414 사무용품 납품 업체 선정', { related: false, classification: '참고(비관련)' }), mk(jid2, 'E2E414 아파트 헬스장 위탁운영 입찰', { related: true, fit_business: '다짐', matched_keywords: ['헬스장'], classification: '즉시 검토' })])}`;
    await p.goto(BASE + '/s/sales/hub?tab=bids&bt=all'); await p.getByTestId('bids-need-keywords').waitFor();
    assert.ok(!(await body()).includes('E2E414'), '검색어가 없으면 공고가 없음');
    assert.ok(!/협력사 모집/.test(await body()), "다른 회사 입찰 화면에 '협력사 모집' 칩 없음");
    await shot('414-cust-bids-need-keywords.png');
    await sql`insert into sales_bid_prefs (tenant, keywords) values (${t.id}, ${['사무용품']}) on conflict (tenant) do update set keywords = excluded.keywords`;
    await p.reload(); await p.getByText('E2E414 사무용품 납품 업체 선정').first().waitFor();
    assert.equal(await p.getByTestId('bids-need-keywords').count(), 0);
    const bidsText = await body();
    // #1181 상업화 마감 2: '즉시 검토'는 이제 이 회사 낱말 판정(제목에 '사무용품')의 이름 — 기본 회사 판정 공고·적합 사업 글자는 여전히 없어야
    assert.ok(!/E2E414 아파트 헬스장|적합 다짐|헬스장/.test(bidsText), `다른 회사 입찰 목록에 기본 회사 판정: ${bidsText.match(/E2E414 아파트 헬스장|적합 다짐|헬스장/)?.[0]}`);
    await shot('414-cust-bids-keywords.png');
    await sql`delete from sales_src_rows where src_id = any(${[jid, jid2]})`;
    // ── 6) 마케팅 첫 화면: 연결 계정 0개 → '채널 연결 3단계'
    await p.goto(BASE + '/s/marketing');
    await p.getByTestId('space-home-marketing').waitFor();
    await p.getByText('채널 연결 3단계').first().waitFor();
    await shot('291-cust-marketing.png', { fullPage: true });
    // 대표 12/16 메뉴 묶음: 홈 + 6묶음(마케팅 계획·콘텐츠 제작·승인·요청·게시 일정·광고·성과 · 관리자는 마케팅 설정), 묶음 안 화면은 위쪽 탭
    const side = p.locator('aside');
    assert.deepEqual(await side.getByTestId('nav-group').allInnerTexts(), ['관리자'], '관리자 머리만');
    for (const l of ['홈', '마케팅 계획', '콘텐츠 제작', '승인·요청', '게시 일정', '광고·성과', '마케팅 설정']) assert.ok(await side.getByRole('link', { name: l, exact: true }).first().isVisible(), `${l} 보임`);
    assert.equal(await side.getByRole('link', { name: '운영 계획' }).count(), 0, '묶음 안 화면은 왼쪽에 안 보임');
    await shot('264-mkt-nav-groups.png');
    const mktText = await body(); scanText('마케팅 첫 화면', mktText);
    await m.goto(BASE + '/s/marketing'); await m.getByText('채널 연결 3단계').first().waitFor();
    await m.screenshot({ path: `${SHOTS}/292-cust-marketing-390.png` });
    // 자동 제작 화면: 브랜드 키트 없이 돌지 않는지·글 모델 줄(모델 등급·비용)
    await p.goto(BASE + '/s/marketing/automation?view=all');
    await p.waitForLoadState('networkidle');
    await shot('293-cust-automation.png', { fullPage: true });
    const autoText = await body(); scanText('자동 제작', autoText);
    const wm = p.getByTestId('auto-write-model');
    if (await wm.count()) { // #602 뒤 고객은 등급 이름('빠른 모델')만 — 모델 이름·원고 1건 비용·달러가 붙어 있으면 발견
      const t = (await wm.innerText()).replace(/\s+/g, ' ');
      if (/claude|gpt|1건 약 [\d,]+원|\$\s?\d|원가/i.test(t) || FORBIDDEN_WORDS.test(t)) note('§2 글 모델 줄', `자동 제작에 모델·비용 줄 보임: ${t.slice(0, 120)}`);
    }
    // ── 7) 관리 › 사용량·요금제
    await p.goto(BASE + '/admin/usage');
    await p.locator('[data-testid^="ai-limit-"]').first().waitFor();
    await shot('294-cust-usage.png', { fullPage: true });
    const usageText = await body(); scanText('사용량', usageText);
    const usageHtml = (await p.content()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''); // RSC 자료("$1" 참조)는 글이 아니라 뺀다
    const hid = snip(usageHtml, /원가|\$\s?\d|오퍼스|하이쿠|Opus|Haiku/);
    if (hid.length) note('§3-5 사용량 숨은 글(title 등)', hid.join(' | '));
    const perHit = usageText.match(/1(회|건|장|편) 약 [\d,]+원/g);
    if (perHit) note('§3-5 사용량 1건 원가', [...new Set(perHit)].join(', '));
    // ── 7-1b) #1157(대표 11/24): 고객 회사에는 [감사 기록] 화면·사이드바 줄이 없음(기록은 쌓이고 플랫폼 운영자가 회사 상세에서 봄)
    await p.goto(BASE + '/admin/audit');
    await p.getByTestId('admin-no-access').waitFor();
    assert.equal(await p.locator('a[href="/admin/audit"]').count(), 0, '사이드바에 [감사 기록] 줄 없음');
    // ── 7-1c) 408차 주간 보고(G-17·G-55): 새 회사도 [지난주 보고 지금 만들기]가 되고(예전 404), 보고 머리글은 회사 이름 · '미해결 민원'·'다짐 · 하이링크' 없음
    await p.goto(BASE + '/reports');
    await p.getByRole('button', { name: '지난주 보고 지금 만들기' }).click();
    await p.getByTestId('weekly-report').waitFor();
    assert.equal((await p.getByTestId('weekly-report-company').innerText()).trim(), company, '보고 머리글 = 회사 이름');
    const repText = await p.getByTestId('weekly-report').innerText();
    assert.ok(!/미해결 민원|다짐|하이링크|현장별/.test(repText), `새 회사 주간 보고에 다짐 낱말 없음: ${repText.slice(0, 200)}`);
    await shot('408-cust-weekly-report.png');
    await p.goto(BASE + '/reports');
    await p.getByTestId('reports').waitFor();
    assert.ok(!(await p.getByTestId('reports').innerText()).includes('미해결 민원'));
    // ── 7-1d) 409차 예시 문구(G-01·G-03·G-08): 새 회사의 AI 비서 예시 칩·업무 입력칸·연락처 태그 칸에 다짐 예시(현장별 매출·푸르지오·관리소)가 없다
    // 대표 12/31 'AI 대화 기본 꺼짐': 새 회사는 메뉴에 없고 주소로 들어오면 안내 화면 → 운영사가 켠 뒤 예시 칩을 본다
    await p.goto(BASE + '/assistant');
    await p.getByTestId('ai-chat-off').getByText('AI 대화가 꺼져 있습니다').waitFor();
    assert.equal(await p.locator('aside a[href^="/assistant"]').count(), 0, '메뉴에 AI 비서 없음');
    await shot('1231-cust-ai-chat-off.png');
    await sql`insert into tenant_features (tenant, key, enabled) values (${t.id}, 'ai_chat', true) on conflict (tenant, key) do update set enabled = true`; // 대표 12/31 'AI 대화 기본 꺼짐': 이 시험은 AI 대화를 켠 회사 기준
    await p.goto(BASE + '/assistant');
    await p.getByText('지난주 완료한 업무 요약해줘').first().waitFor();
    assert.ok(!(await body()).includes('현장별'), 'AI 비서 예시 칩에 "현장별 매출" 없음');
    await p.goto(BASE + '/contacts');
    const phs = await p.evaluate(() => [...document.querySelectorAll('input[placeholder],textarea[placeholder]')].map((e) => e.getAttribute('placeholder')).join(' | '));
    assert.ok(!/관리소|푸르지오|두정점/.test(phs), `입력칸 예시에 다짐 낱말 없음: ${phs.slice(0, 200)}`);
    // ── 7-1e) 410차 P2 문구 ①(G-20·G-28·G-36): 도움말·결재 설정·회사 정보에 다짐 직원 이름·직함·회사 키 예시가 없다
    await p.goto(BASE + '/help');
    await p.getByText('업무는 어떻게 만들어요?').first().waitFor();
    const helpAll = await p.evaluate(() => document.body.textContent ?? ''); // 접힌 답까지(보이는 글만으로는 안 잡힘)
    assert.ok(/내일 3시 홍길동 견적서/.test(helpAll), `도움말 예시 이름: ${(helpAll.match(/내일 3시 .{0,12}/) ?? [''])[0]}`);
    await p.goto(BASE + '/admin/approval-settings');
    await p.getByTestId('tpl-three').waitFor();
    assert.equal((await p.getByTestId('tpl-three').innerText()).trim(), '3단계 · 팀장 → 부서장 → 대표');
    assert.ok(!(await body()).includes('본부장'), '결재 설정에 본부장 없음');
    // ── 7-1f) 410차 P2 문구 ②(G-49·G-50): 새 회사의 마케팅 화면 입력칸 예시·말풍선(title)에 다짐·하이링크·바디랩 이름이 없다
    for (const path of ['/s/marketing/calendar', '/s/marketing/ads', '/s/marketing/ad-ops?tab=all']) {
      await p.goto(BASE + path); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(600);
      const attrs = await p.evaluate(() => [...document.querySelectorAll('[placeholder],[title]')].map((e) => `${e.getAttribute('placeholder') ?? ''} ${e.getAttribute('title') ?? ''}`).join(' | '));
      const hit = attrs.match(/다짐|하이링크|HILINK|바디랩|두정동|단지/g);
      assert.ok(!hit, `${path} 입력칸 예시·말풍선에 다짐 낱말: ${[...new Set(hit ?? [])].join(', ')}`);
    }
    // ── 7-1g) 412차 G-24: 새 회사의 신고 QR 화면 — '고객 민원'(회원 민원 아님), 피트니스 설명(운동기구·샤워실·수건) 없음
    await p.goto(BASE + '/forms'); await p.waitForLoadState('networkidle').catch(() => {});
    await p.getByRole('button', { name: '첫 양식 만들기' }).or(p.getByRole('button', { name: '양식 만들기' })).first().waitFor();
    const formsText = await body();
    assert.ok(/고객 민원/.test(formsText) && !/회원 민원|현장 신고 QR|현장마다/.test(formsText), `신고 QR 화면 낱말: ${formsText.slice(0, 160)}`);
    await p.getByRole('button', { name: '첫 양식 만들기' }).or(p.getByRole('button', { name: '양식 만들기' })).first().click();
    await p.getByText('고객 민원').first().waitFor();
    const dlgText = await body();
    assert.ok(!/회원 민원|운동기구|샤워실|수건/.test(dlgText), '양식 만들기 창에 피트니스 낱말 없음');
    await p.keyboard.press('Escape');
    // ── 7-2) 범용화 2단계(용어 사전): 새 회사에는 다짐식 역할·조직 이름이 안 보이고, 회사 정보에서 역할 이름을 바꾸면 화면에 반영
    await p.goto(BASE + '/admin/users');
    await p.getByTestId('invite-open').waitFor();
    const usersText = await body();
    const dz = usersText.match(/본사 관리자|현장 관리자|부서 책임자|위탁운영 현장/g);
    if (dz) note('용어 사전: 사용자 관리', `다짐식 이름이 보임 — ${[...new Set(dz)].join(', ')}`);
    assert.equal(await p.getByTestId('role-badge').first().innerText(), '대표', '새 회사 권한 배지는 한글(그 회사 역할 이름)');
    await p.getByTestId('invite-open').click();
    await p.waitForFunction(() => [...document.querySelectorAll('select option')].some((o) => o.textContent === '관리자'));
    const roleOpts = async () => p.evaluate(() => [...document.querySelectorAll('select')].map((x) => [...x.options].map((o) => o.textContent)).find((o) => o.includes('관리자')) ?? []); // '관리자'는 이름을 바꾸지 않는 역할
    assert.deepEqual((await roleOpts()).filter((x) => x !== '대표'), ['관리자', '팀 책임자', '지점 관리자', '직원'], '초대 권한 고르기 = 공통 역할 이름');
    await p.goto(BASE + '/admin/company');
    await p.getByTestId('role-names-setting').waitFor();
    await p.getByTestId('role-name-site_manager').fill('점장'); await p.getByTestId('role-name-staff').fill('크루');
    await p.getByTestId('role-names-save').click();
    await p.getByText('역할 이름을 저장했습니다').first().waitFor();
    await p.goto(BASE + '/admin/users'); await p.getByTestId('invite-open').click();
    await p.waitForFunction(() => [...document.querySelectorAll('select option')].some((o) => o.textContent === '관리자'));
    assert.deepEqual((await roleOpts()).filter((x) => x !== '대표'), ['관리자', '팀 책임자', '점장', '크루'], '바꾼 역할 이름이 화면에 반영');
    await p.goto(BASE + '/admin/company'); await p.getByTestId('role-names-setting').waitFor();
    assert.equal(await p.getByTestId('role-name-site_manager').inputValue(), '점장');
    // #190 안 쓰는 역할 단계: '점장' 단계를 [안 씀] → 초대 권한 고르기에서 빠짐 → 다시 켬
    await p.getByTestId('role-hide-site_manager').check(); await p.getByTestId('role-names-save').click();
    await p.getByText('역할 이름을 저장했습니다').first().waitFor();
    await p.goto(BASE + '/admin/users'); await p.getByTestId('invite-open').click();
    await p.waitForFunction(() => [...document.querySelectorAll('select option')].some((o) => o.textContent === '관리자'));
    assert.deepEqual((await roleOpts()).filter((x) => x !== '대표'), ['관리자', '팀 책임자', '크루'], '안 쓰는 단계는 초대 고르기에서 빠짐');
    await p.screenshot({ path: `${SHOTS}/190-cust-invite-hidden-role.png` });
    await p.goto(BASE + '/admin/company'); await p.getByTestId('role-names-setting').waitFor();
    await p.getByTestId('role-hide-site_manager').uncheck(); await p.getByTestId('role-names-save').click();
    await p.getByText('역할 이름을 저장했습니다').first().waitFor();
    // ── 7-3) 405차 조직 모델: 새 회사는 지점(조직) 고르기가 없고, 회사 정보에서 "지점이 여러 곳"을 켜면 조직 구성이 열린다
    await p.goto(BASE + '/admin/users'); await p.getByTestId('invite-open').click();
    await p.waitForFunction(() => [...document.querySelectorAll('select option')].some((o) => o.textContent === '관리자'));
    assert.equal(await p.getByTestId('invite-advanced').isVisible(), false, '초대 화면에 조직 고르기 없음');
    await p.goto(BASE + '/admin/org');
    await p.getByTestId('org-single-site').waitFor();
    assert.equal(await p.getByTestId('org-tree').count(), 0);
    await p.goto(BASE + '/admin/company'); await p.getByTestId('org-model-setting').waitFor();
    assert.equal(await p.getByTestId('org-multi-site').isChecked(), false, '처음은 끔');
    await p.getByTestId('org-multi-site').click();
    await p.getByText('지점이 여러 곳으로 바꿨습니다').first().waitFor();
    await p.goto(BASE + '/admin/org'); await p.getByTestId('org-tree').waitFor();
    const orgText = await body();
    if (/본사|위탁운영 현장|앱 심사용 격리 조직/.test(orgText)) note('조직 모델: 조직 구성', '다짐식 조직 이름·심사용 칸이 보임');
    await p.goto(BASE + '/admin/users'); await p.getByTestId('invite-open').click();
    await p.getByTestId('invite-advanced').waitFor();
    await p.goto(BASE + '/admin/company'); await p.getByTestId('org-model-setting').waitFor();
    await p.getByTestId('org-multi-site').click(); // 다시 끔(조직이 1곳이라 가능)
    await p.getByText('지점을 한 곳만 쓰도록 바꿨습니다').first().waitFor();
    // ── 8) 알림: 첫날 받은 알림
    await p.goto(BASE + '/notifications');
    await p.waitForLoadState('networkidle');
    await shot('295-cust-notifications.png');
    scanText('알림', await body());
    // ── 9) 고객 관리자 계정으로 API 응답 금지 낱말 검사(§4)
    const api = new Client('hanbit');
    await api.ok('POST', '/api/auth/login', { email, password: pw });
    const notif = await api.ok('GET', '/api/notifications');
    const types = [...new Set((notif.items ?? []).map((n) => n.type))];
    console.log('    #599 첫날 알림', (notif.items ?? []).length, '건', types.join(', '));
    const bad = (notif.items ?? []).filter((n) => !/welcome|onboard|환영|시작/.test(`${n.type} ${n.title}`));
    if (bad.length) note('§3-4 첫날 알림', bad.map((n) => `${n.type} ${n.title}`).slice(0, 5).join(' | '));
    for (const path of ['/api/sales/collectors', '/api/sales/sources', '/api/sales/digest/prefs', '/api/marketing/home', '/api/marketing/auto', '/api/usage', '/api/onboarding', '/api/auth/me']) {
      const r = await api.req('GET', path);
      if (r.status >= 400) { note('API 응답 오류', `${path} → ${r.status}`); continue; }
      const text = JSON.stringify(r.body);
      const a = snip(text, INTERNAL_NAMES); if (a.length) note(`§3-1 API ${path} 내부 이름`, a.join(' | '));
      const b = snip(text, FORBIDDEN_WORDS, 4); if (b.length) note(`§4 API ${path} 금지 낱말`, b.join(' | '));
    }
    console.log(`    #599 점검 결과: 발견 ${findings.length}건`);
    if (!process.env.E2E_SIM_LOOSE) assert.deepEqual(findings, [], '#599·#602 §3·§4 점검 — 고객 화면·응답에 내부 이름·원인·원가·모델·외부 서비스 이름이 없어야(E2E_SIM_LOOSE=1 이면 로그만)');
    return findings;
  } catch (e) {
    await p.screenshot({ path: 'test-results/debug-599.png', fullPage: true }).catch(() => {}); // 실패 순간(저장소에는 안 올림)
    throw e;
  } finally {
    await mc?.close().catch(() => {});
    await c.close();
  }
}
