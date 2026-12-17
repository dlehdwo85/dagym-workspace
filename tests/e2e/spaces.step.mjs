// V41 단계 1 공간 틀: 관리 › 사용자 › 공간에서 영업 켜기 → PC 공간 카드 드롭다운으로 영업(파란 강조) → Ctrl+1 로 업무 →
// 휴대폰 프로필 시트 공간 전환 → 뒤로가기 = 업무 · 영업 미배정 직원은 공간 카드 없음·주소 404 → 끄기
import assert from 'node:assert/strict';
import { toggleSpace } from './marketing.step.mjs';
/** 168차 CI(V41 단계 1 '화면 이동 기다림 60초 넘김', 두 실행): 화면이 아직 반응하기 전(하이드레이션 전)에 누른 클릭·탭·단축키는 길을 못 바꾼다
 *  → 같은 동작을 10초마다 다시(최대 6번) 하고, 주소가 바뀌는 순간(commit)까지만 기다림 — 화면 요소는 다음 줄의 waitFor 가 기다린다 */
async function go(page, act, url) {
  for (let k = 0; ; k++) {
    // 213차(CI 1550): 시트가 열리는 동안 다시 그려져 누를 칸이 떨어지면(element was detached) 누르기가 실패 — 그 판은 버리고 시트를 다시 열어 누름
    try { await act(); } catch (e) { if (k >= 5) throw e; await page.waitForTimeout(500); continue; }
    try { await page.waitForURL(url, { timeout: 10_000, waitUntil: 'commit' }); return; } catch (e) { if (k >= 5) throw e; }
  }
}
/** #169(대표 12/03 '절충안'): 같은 날 다른 공간·메뉴를 다녀오면 보던 화면(메뉴·거르기·스크롤) 그대로 · 지금 공간 탭을 다시 누르면 홈 ·
 *  지금 메뉴를 다시 누르면 그 메뉴 첫 모습 · 날짜가 바뀐 기록은 안 씀(홈) — 끝나면 업무 홈('/')에, 영업의 마지막 화면 = 영업 홈 */
async function spacesLastView(owner, BASE, SHOTS) {
  const aside = owner.locator('aside');
  const lit = async () => (await aside.locator('a[aria-current="page"]').allInnerTexts()).map((x) => x.replace(/\d+$/, '').trim());
  await owner.setViewportSize({ width: 1366, height: 420 }); // 짧은 화면 = 스크롤할 거리
  // ⓪ 영업의 마지막 화면은 공통 화면(관리 › 사용자 관리)이었음 → Ctrl+2 = 그 화면 그대로, 공간도 영업
  await go(owner, () => owner.keyboard.press('Control+2'), /\/admin\/users$/);
  await owner.waitForFunction(() => document.querySelector('[data-testid="space-current"]')?.textContent === '워크인 · 영업');
  // ① 영업 › 영업 기회 허브 › 시설 정보 탭에서 거르기(대상 아님·완료 + 세대수 많은 순) · 스크롤
  // (12/16 ffa5da71 영업기회 찾기 정리: 첫 탭이 '입찰'이 됨 — 거르기 줄(hub-toolbar)·정렬(hub-sort)·보관함 나눔(hub-box)은 '시설 정보' 탭에 그대로)
  await go(owner, () => aside.getByRole('link', { name: '영업 기회 허브' }).click(), /\/s\/sales\/hub/);
  await owner.getByTestId('sales-hub-fac').click();
  await owner.getByTestId('hub-toolbar').waitFor();
  await owner.getByTestId('hub-box-archive').click();
  await owner.getByTestId('hub-sort').selectOption('households');
  await owner.waitForFunction(() => /tab=facilities/.test(location.search) && /box=archive/.test(location.search) && /sort=households/.test(location.search));
  const hubUrl = await owner.evaluate(() => location.pathname + location.search);
  const y0 = await owner.evaluate(() => { const max = document.documentElement.scrollHeight - innerHeight; window.scrollTo(0, Math.max(0, Math.min(180, max))); return Math.round(window.scrollY); });
  const atUrl = (u) => (url) => url.pathname + url.search === u;
  // ② 업무 공간에 갔다가 영업 탭 → 허브 그대로(거르기·스크롤·왼쪽 메뉴 강조)
  await go(owner, () => owner.getByTestId('space-tab-work').click(), `${BASE}/`);
  assert.equal(await owner.getByTestId('space-current').textContent(), '워크인 · 업무');
  await go(owner, () => owner.getByTestId('space-tab-sales').click(), atUrl(hubUrl));
  await owner.getByTestId('hub-toolbar').waitFor();
  assert.equal(await owner.getByTestId('space-current').textContent(), '워크인 · 영업');
  assert.equal(await owner.getByTestId('hub-sort').inputValue(), 'households', '정렬 그대로');
  assert.equal(await owner.getByTestId('hub-box-archive').getAttribute('aria-pressed'), 'true', '대상 아님·완료 그대로');
  assert.deepEqual(await lit(), ['영업 기회 허브'], '되살린 화면도 왼쪽 메뉴 강조는 그 메뉴 하나');
  if (y0 > 20) await owner.waitForFunction((y) => Math.abs(window.scrollY - y) <= 4, y0, { timeout: 6000 });
  await owner.screenshot({ path: `${SHOTS}/app-space/restore-hub-1366.png` });
  // ③ 공통 메뉴(캘린더)를 다녀와 왼쪽 메뉴 '영업 기회 허브' → 허브 그대로 · 지금 메뉴를 다시 누르면 첫 모습
  await go(owner, () => owner.getByTestId('nav-common-v3').getByRole('link', { name: '캘린더', exact: true }).click(), /\/calendar$/);
  assert.equal(await owner.getByTestId('space-current').textContent(), '워크인 · 영업');
  await go(owner, () => aside.getByRole('link', { name: '영업 기회 허브' }).click(), atUrl(hubUrl));
  await owner.getByTestId('hub-toolbar').waitFor();
  assert.deepEqual(await lit(), ['영업 기회 허브']);
  await go(owner, () => aside.getByRole('link', { name: '영업 기회 허브' }).click(), /\/s\/sales\/hub$/);
  // 첫 모습 = 첫 탭(12/16 ffa5da71 뒤로는 '입찰')이 눌린 상태 · 보관함 나눔은 안 눌림
  await owner.waitForFunction(() => document.querySelector('[data-testid="sales-hub-tabs"] button')?.getAttribute('aria-pressed') === 'true' && !document.querySelector('[data-testid="hub-box-archive"][aria-pressed="true"]'));
  // ③-2 스크롤: 긴 화면(설정)을 내려 보다 영업에 갔다 업무 탭 → 같은 화면·같은 위치
  await go(owner, () => owner.getByTestId('space-tab-work').click(), `${BASE}/`); // 업무에서 마지막으로 보던 화면 = 홈
  await owner.goto(`${BASE}/settings`);
  await owner.getByTestId('prefs').waitFor();
  await owner.waitForFunction(() => document.documentElement.scrollHeight - innerHeight > 400, null, { timeout: 15_000 });
  const longUrl = await owner.evaluate(() => location.pathname + location.search);
  const y1 = await owner.evaluate(() => { window.scrollTo(0, 360); return Math.round(window.scrollY); });
  assert.ok(y1 > 300, `설정 화면 스크롤 ${y1}`);
  await go(owner, () => owner.getByTestId('space-tab-sales').click(), /\/s\/sales\/hub$/);
  await go(owner, () => owner.getByTestId('space-tab-work').click(), atUrl(longUrl));
  await owner.getByTestId('prefs').waitFor();
  assert.equal(await owner.getByTestId('space-current').textContent(), '워크인 · 업무');
  await owner.waitForFunction((y) => Math.abs(window.scrollY - y) <= 4, y1, { timeout: 6000 }).catch(() => {});
  assert.ok(Math.abs((await owner.evaluate(() => window.scrollY)) - y1) <= 4, `돌아온 위치 ${await owner.evaluate(() => window.scrollY)} = 보던 위치 ${y1}`);
  await go(owner, () => owner.getByTestId('space-tab-sales').click(), /\/s\/sales\/hub$/);
  // ④ 영업에 있을 때 영업 탭을 다시 누르면 영업 홈
  await go(owner, () => owner.getByTestId('space-tab-sales').click(), /\/s\/sales$/);
  await owner.getByTestId('space-home-sales').waitFor();
  assert.deepEqual(await lit(), ['홈']);
  // ⑤ 날짜가 바뀐 기록(어제)은 쓰지 않음 → 업무·영업 모두 홈
  await go(owner, () => aside.getByRole('link', { name: '영업 기회 허브' }).click(), /\/s\/sales\/hub$/);
  await owner.evaluate(() => { const v = JSON.parse(sessionStorage.getItem('wos_view_v1')); for (const r of [...Object.values(v.s), ...Object.values(v.p)]) r.d = '2000-01-01'; sessionStorage.setItem('wos_view_v1', JSON.stringify(v)); });
  await go(owner, () => owner.getByTestId('space-tab-work').click(), `${BASE}/`);
  await go(owner, () => owner.getByTestId('space-tab-sales').click(), /\/s\/sales$/);
  await owner.getByTestId('space-home-sales').waitFor();
  await go(owner, () => owner.keyboard.press('Control+1'), `${BASE}/`);
  await owner.setViewportSize({ width: 1366, height: 900 });
}

export async function spaces(ctx) {
  try { await spacesMain(ctx); } finally { await spacesTeardown(ctx).catch(() => {}); }
}

async function spacesMain({ browser, desk, owner, staff, BASE, sql, SHOTS }) {
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(`${BASE}/admin/users`);
  await owner.getByTestId('tab-teams').click(); // #216 회사 공간 켜기는 [부서·팀] 탭 맨 위
  await toggleSpace(owner, 'sales'); // 저장 → 화면 새로고침(사이드바에 공간 카드)
  await owner.getByTestId('space-tabs').waitFor();
  await owner.goto(`${BASE}/`);
  // ⑦ 사이드바 3구역(대표 승인 10/20 오후): ① 맨 위 공간 전환 탭(요약은 title) ② '업무 메뉴'(홈·업무·프로젝트·보고·결재) ③ '공통'(캘린더·알림·메시지·자료실·연락처·공지·AI 비서) + 관리(접힘)
  await owner.getByTestId('space-tabs').waitFor();
  await owner.waitForFunction(() => /내 업무 \d+|(업무|보고|결재|프로젝트|매출) \d+/.test(document.querySelector('[data-testid="space-tab-work"]')?.getAttribute('title') ?? '')); // 요약은 /api/spaces 가 온 뒤 · #1171 숫자가 있으면 '업무 41 + 보고 2 = 43'
  const navLabels = async (tid) => (await owner.getByTestId(tid).locator('a:not([href^="/projects/"])').allInnerTexts()).map((x) => x.replace(/\d+$/, '').trim());
  assert.equal(await owner.getByTestId('nav-space-head').innerText(), '업무 메뉴');
  const side = owner.getByRole('navigation', { name: '주 메뉴' });
  const sideLabels = async () => (await side.getByRole('link').allInnerTexts()).map((x) => x.replace(/\d+$/, '').trim());
  const workLabels = await sideLabels();
  assert.deepEqual(workLabels.slice(0, 5), ['홈', '업무', '프로젝트', '캘린더', '알림'], `업무 메뉴 ${workLabels}`); // #185(대표 12/04): 소분류 '내 일'이 맨 위
  assert.deepEqual(await owner.getByTestId('nav-cgroup').allInnerTexts(), ['내 일', '소통', '자료', '현장·결재']);
  assert.ok(workLabels.includes('보고') && workLabels.includes('결재'), `현장·결재에 결재·보고(#1119 보고 하나) ${workLabels}`);
  const commonWork = await navLabels('nav-common-v3');
  // 375차 #997: 공통에 '보낸 메일'(메시지 다음)
  assert.deepEqual(commonWork.filter((l) => ['메시지', '공지', '보낸 메일'].includes(l)), ['메시지', '공지', '보낸 메일'], `소통 ${commonWork}`);
  assert.ok(commonWork.includes('보낸 메일'), `공통에 보낸 메일 ${commonWork}`);
  assert.ok(commonWork.includes('연락처') && commonWork.includes('공지'), `공통에 연락처·공지 ${commonWork}`);
  await owner.evaluate(() => sessionStorage.removeItem('wos_view_v1')); // #169: 앞 단계에서 본 화면 기록 없이(오늘 영업 공간 처음 = 영업 홈)
  await go(owner, () => owner.getByTestId('space-tab-sales').click(), /\/s\/sales$/);
  await owner.getByTestId('space-home-sales').waitFor();
  assert.equal(await owner.getByTestId('space-current').textContent(), '워크인 · 영업');
  assert.equal(await owner.locator('.app-shell').getAttribute('data-space'), 'sales');
  assert.equal(await owner.getByTestId('nav-space-head').innerText(), '영업 메뉴');
  const commonSales = await navLabels('nav-common-v3');
  assert.deepEqual(commonSales, commonWork.filter((l) => !['홈', '프로젝트', '결재', '보고'].includes(l)).map((l) => (l === 'AI 비서' ? 'AI 세일즈' : l)), '#185: 영업의 공통 묶음 = 업무 공간과 같은 머리·순서에서 업무 전용 줄(홈·프로젝트·결재·보고)만 빠짐 — 대표 10/21 12:20: 영업의 AI 는 AI 세일즈');
  assert.deepEqual(await owner.locator('aside').getByTestId('nav-group').allInnerTexts(), ['영업', '영업 설정'], '#185 영업 메뉴 소분류');
  assert.deepEqual(await owner.getByTestId('nav-cgroup').allInnerTexts(), ['내 일', '소통', '자료', '현장·결재']);
  // 대표 10/24 저녁(#567): 영업에서 공통(업무·캘린더·연락처)·관리(사용자 관리) 메뉴를 눌러도 상단 공간·사이드바는 영업 그대로 — 새로고침해도 유지, 업무 전용 화면(프로젝트)으로 갈 때만 업무
  const spaceIs = async (label, why) => {
    await owner.waitForFunction((l) => document.querySelector('[data-testid="space-current"]')?.textContent === l, label, { timeout: 5000 }).catch(() => {});
    assert.equal(await owner.getByTestId('space-current').textContent(), label, why);
  };
  for (const [name, url] of [['업무', /\/tasks$/], ['캘린더', /\/calendar$/], ['연락처', /\/contacts$/]]) {
    await go(owner, () => owner.getByTestId('nav-common-v3').getByRole('link', { name, exact: true }).click(), url);
    await spaceIs('워크인 · 영업', `공통 '${name}'에서도 영업`);
    assert.equal(await owner.getByTestId('nav-space-head').innerText(), '영업 메뉴');
  }
  const usersLink = owner.getByTestId('nav-admin').getByRole('link', { name: '사용자 관리' });
  if (!(await usersLink.count())) await owner.getByTestId('nav-admin').getByRole('button', { name: '관리' }).click();
  await go(owner, async () => { if (!(await usersLink.count())) await owner.getByTestId('nav-admin').getByRole('button', { name: '관리' }).click(); await usersLink.click(); }, /\/admin\/users$/);
  await spaceIs('워크인 · 영업', '관리 › 사용자 관리에서도 영업');
  assert.equal(await owner.locator('.app-shell').getAttribute('data-space'), 'sales');
  await owner.reload();
  await spaceIs('워크인 · 영업', '새로고침해도 영업(마지막 공간 기억)');
  await owner.goto(`${BASE}/projects`);
  await spaceIs('워크인 · 업무', '업무 전용 화면(프로젝트)은 업무');
  await go(owner, () => owner.keyboard.press('Control+1'), `${BASE}/`);
  assert.equal(await owner.getByTestId('space-current').textContent(), '워크인 · 업무');
  await spacesLastView(owner, BASE, SHOTS);
  await go(owner, () => owner.keyboard.press('Control+2'), /\/s\/sales$/);
  await owner.goBack();
  await owner.waitForURL(`${BASE}/`, { timeout: 60_000 });
  // 휴대폰(대표): 프로필 → 공간 시트
  const mc = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: await desk.storageState() });
  const m = await mc.newPage();
  await m.goto(`${BASE}/tasks`);
  await m.getByTestId('profile-menu').tap();
  await m.getByTestId('mobile-spaces').waitFor();
  // 로컬 검수: 시트가 화면보다 길어도 맨 위(프로필·업무 카드)가 화면 안
  const top = await m.getByTestId('mobile-space-work').boundingBox();
  assert.ok(top && top.y >= 0, `업무 카드 화면 안 (y=${top?.y})`);
  const sheet = await m.getByTestId('more-sheet').boundingBox();
  assert.ok(sheet.y >= 0 && sheet.height <= 780 * 0.9 + 1, `시트 높이 ${sheet.height}`);
  const sheetOpen = async (tid, opener) => { if (!(await m.getByTestId(tid).isVisible().catch(() => false))) await m.getByTestId(opener).tap(); }; // 다시 할 때 시트가 닫혀 있으면 열고
  await go(m, async () => { await sheetOpen('mobile-spaces', 'profile-menu'); await m.getByTestId('mobile-space-sales').tap(); }, /\/s\/sales$/);
  assert.equal(await m.getByTestId('mobile-space-chip').textContent(), '영업');
  // 대표(10/19): 휴대폰 상단 공간 메뉴 칩 줄 없음 — 공간 메뉴는 더보기 시트의 '영업 메뉴'(입찰·공고 포함)
  assert.equal(await m.getByTestId('space-chips').count(), 0, '상단 칩 줄 없음');
  await m.getByTestId('profile-menu').tap();
  // #422 d: 하단 탭(제안·계약·영업기회)과 겹치는 메뉴는 시트에서 빠짐 — #438 입찰은 하단 탭이 아니라 시트 '영업 메뉴'에서
  assert.equal(await m.getByTestId('mobile-space-menu').getByRole('link', { name: '제안·계약' }).count(), 0, '하단 탭과 겹치는 제안·계약 없음');
  assert.equal(await m.getByTestId('mobile-space-menu').getByRole('link', { name: '입찰·공고' }).count(), 0, '#611(대표 10/25): 입찰·공고 메뉴 없음 — 허브 입찰 탭으로 합침');
  await m.getByTestId('more-sheet').getByLabel('닫기').tap();
  await go(m, () => m.getByTestId('mobile-tabs').getByRole('link', { name: '영업기회' }).tap(), /\/s\/sales\/hub(\?tab=bids&bt=today)?$/); // 대표 10/21 12:00 ③: 공공데이터·지역별·계약만료는 허브 카테고리 · #537 입찰을 켠 회사는 영업기회 › 입찰로
  await m.getByTestId('sales-hub-prospects').tap(); await m.getByTestId('prospects').waitFor();
  await m.getByTestId('profile-menu').tap();
  await go(m, async () => { await sheetOpen('mobile-space-menu', 'profile-menu'); await m.getByTestId('mobile-space-menu').getByRole('link', { name: '데이터 설정' }).tap({ timeout: 8_000 }); }, /\/s\/sales\/sources$/);
  await m.getByTestId('sales-custom').waitFor(); // 로컬 10/19: 직접 추가한 출처(사이트·키워드·엑셀) 칸
  await m.getByTestId('profile-menu').tap();
  // #169: 이 창에서 업무 공간 화면을 본 적이 없음(처음 연 업무 목록은 마지막 공간 = 영업으로 열림) → 업무 홈
  await go(m, async () => { await sheetOpen('mobile-spaces', 'profile-menu'); await m.getByTestId('mobile-space-work').tap(); }, /\/$/); // 마지막 공간 = 업무로 돌려 둠
  // 대표(10/19): 앱 머리줄 로고·공간 이름 → PC 와 같은 공간 전환 시트(회사 이름·지금 공간 체크)
  await m.getByTestId('mobile-space-switch').tap();
  await m.getByTestId('space-sheet').waitFor();
  await m.getByTestId('sheet-space-work').getByLabel('지금 공간').waitFor();
  await go(m, async () => { await sheetOpen('space-sheet', 'mobile-space-switch'); await m.getByTestId('sheet-space-sales').tap(); }, /\/s\/sales\/sources$/); // #169: 영업에서 보던 데이터 설정 그대로
  assert.equal(await m.getByTestId('mobile-space-chip').textContent(), '영업');
  await m.getByTestId('sales-custom').waitFor();
  await m.getByTestId('mobile-space-switch').tap();
  await go(m, async () => { await sheetOpen('space-sheet', 'mobile-space-switch'); await m.getByTestId('sheet-space-sales').tap(); }, /\/s\/sales$/); // #169: 지금 공간을 다시 고르면 영업 홈
  // 로컬 10/19(대표): 앱도 공간 색 — 머리줄 로고(공간 아이콘)·하단 탭 선택 색·강조 버튼이 영업 파랑, 공간 바꾸면 바로
  await m.getByTestId('mobile-space-logo').waitFor();
  const onColor = () => m.getByTestId('mobile-tabs').locator('a.font-bold').first().evaluate((el) => getComputedStyle(el).color);
  assert.equal(await onColor(), 'rgb(29, 78, 216)', '영업 하단 탭 선택 = 파랑');
  for (const w of [360, 390, 430]) { await m.setViewportSize({ width: w, height: 800 }); await m.waitForTimeout(200); await m.screenshot({ path: `${SHOTS}/app-space/sales-${w}.png` }); }
  // 대표 확정 10/22(#422): 하단 '더보기' 없음 — 같은 폭(나머지는 오른쪽 위 프로필 버튼 시트) · #537 대표 확정 10/24: 영업 5칸
  const tabs = async () => (await m.getByTestId('mobile-tabs').locator(':scope > *').allInnerTexts()).map((x) => x.replace(/\d+/g, '').trim());
  assert.deepEqual(await tabs(), ['홈', '영업기회', '영업 진행', '제안·계약', '메시지']); // #537 홈·영업기회(입찰은 그 안, #438)·리드·제안·계약·메시지
  const w = await m.getByTestId('mobile-tabs').locator(':scope > *').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
  assert.ok(Math.max(...w) - Math.min(...w) <= 1, `같은 폭 ${w}`);
  // #567: 영업 하단 '메시지'를 눌러도 하단 탭·머리줄은 영업 그대로(공통 화면이라고 업무 탭으로 바뀌지 않음)
  await go(m, () => m.getByTestId('mobile-tabs').getByRole('link', { name: /메시지/ }).tap(), /\/messages$/);
  await m.waitForFunction(() => document.querySelector('[data-testid="mobile-tabs"]')?.getAttribute('data-space') === 'sales', null, { timeout: 5000 }).catch(() => {});
  assert.deepEqual(await tabs(), ['홈', '영업기회', '영업 진행', '제안·계약', '메시지'], '메시지 화면에서도 영업 하단 탭');
  assert.equal(await m.getByTestId('mobile-space-chip').textContent(), '영업');
  await m.getByTestId('mobile-space-switch').tap();
  await m.getByTestId('sheet-space-sales').getByLabel('지금 공간').waitFor();
  await go(m, async () => { await sheetOpen('space-sheet', 'mobile-space-switch'); await m.getByTestId('sheet-space-work').tap(); }, /\/$/); // 업무로 돌려 둠(#169 업무에서 보던 홈 그대로)
  assert.deepEqual(await tabs(), ['홈', '업무', '캘린더', '메시지', '결재']); // 대표 확정 10/22(#422)
  await m.getByTestId('profile-menu').tap();
  const sheet2 = m.getByTestId('more-sheet');
  assert.equal(await sheet2.getByTestId('mobile-space-menu').count(), 0, '#185: 업무 공간은 따로 된 공간 메뉴 칸 없이 소분류 묶음으로');
  assert.deepEqual(await sheet2.locator('[data-testid="profile-links"] [data-group="field"] a').allInnerTexts(), ['점검', '보고'], '#422 c·#185: 현장·결재 = 점검·보고(결재는 하단 탭, 프로젝트는 업무 화면 안에서)');
  for (const dup of ['홈', '업무', '캘린더', '메시지', '결재', '알림']) assert.equal(await sheet2.getByRole('link', { name: dup, exact: true }).count(), 0, `#422 d: 하단 탭·머리줄과 겹치는 '${dup}' 없음`);
  await sheet2.getByTestId('profile-links').getByRole('link', { name: '설정·알림' }).waitFor();
  assert.equal(await sheet2.getByTestId('more-create').count(), 0, '#422 b: 만들기 줄 없음');
  await sheet2.getByLabel('닫기').tap();
  assert.equal(await onColor(), 'rgb(17, 94, 89)', '업무로 돌아오면 바로 청록');
  assert.equal(await m.getByTestId('mobile-space-logo').count(), 0, '업무는 워크인 로고');
  for (const w of [360, 390, 430]) { await m.setViewportSize({ width: w, height: 800 }); await m.waitForTimeout(200); await m.screenshot({ path: `${SHOTS}/app-space/work-${w}.png` }); }
  assert.equal(await m.getByTestId('fab').count(), 0, '가운데 + 버튼 없음');
  await mc.close();
  // 영업 미배정 직원: 공간 카드 없음 · 주소 직접 입력 404
  await staff.goto(`${BASE}/tasks`);
  assert.equal(await staff.getByTestId('mobile-space-chip').count(), 0);
  const r = await staff.goto(`${BASE}/s/sales`);
  assert.equal(r.status(), 404);
  // 영업 전환 T-5(로컬 검수 10/19): 쓰기 열린 회사 — [새 리드] 입력 창 → 상세 수정(다음 연락일 있는 리드로 현황·파이프라인·지역 정상)
  await sql`insert into sales_cutover (tenant, ok, writes_open) values ('default', true, true) on conflict (tenant) do update set ok = true, writes_open = true`;
  await owner.goto(`${BASE}/s/sales/leads`);
  await owner.getByTestId('lead-new').click();
  await owner.getByTestId('lead-new-name').fill('E2E 새 거래처');
  await owner.getByTestId('lead-new-save').click();
  await owner.getByTestId('sales-lead-detail').waitFor(); await owner.getByTestId('lead-tab-info').click(); // 영업 재편 5): 첫 탭은 '진행', 정보 수정은 '정보' 탭
  await owner.getByTestId('sales-lead-edit').waitFor();
  await owner.getByTestId('lead-next').fill('2026-12-01');
  await owner.getByTestId('lead-save').click();
  await owner.getByText('저장했습니다').waitFor();
  await owner.keyboard.press('Escape');
  // 로컬 10/19: 쓰기 열린 회사는 표 안에서 바로 고침(거래처명 칸 = 입력칸) → 엔터로 저장
  const nameCell = owner.getByTestId('sales-lead-row').getByTestId('cell-name').and(owner.locator('[value="E2E 새 거래처"]'));
  await nameCell.waitFor();
  await nameCell.fill('E2E 새 거래처2'); await owner.keyboard.press('Enter'); // 고친 뒤엔 value 가 바뀌어 같은 locator 로 못 찾음
  // 입력칸 값은 바로 바뀌므로 저장 완료는 DB 로 확인(최대 10초)
  let saved = 0;
  for (let k = 0; k < 40 && !saved; k++) { saved = (await sql`select count(*)::int n from sales_leads where name = 'E2E 새 거래처2'`)[0].n; if (!saved) await owner.waitForTimeout(250); }
  assert.equal(saved, 1, '표 안 수정 저장');
  for (const [path, id] of [['/s/sales', 'space-home-sales'], ['/s/sales/pipeline', 'sales-pipeline']]) { await owner.goto(`${BASE}${path}`); await owner.getByTestId(id).waitFor(); }
  await sql`update sales_cutover set writes_open = false where tenant = 'default'`;
}

/** 원래대로(다른 시험에 영향 없게): 업무 공간으로·영업 끄기 — 중간에 실패해도 실행(뒤 단계 연쇄 실패 방지) */
async function spacesTeardown({ owner, BASE }) {
  await owner.keyboard.press('Control+1').catch(() => {});
  await owner.evaluate(() => localStorage.setItem('wos_space', 'work'));
  await owner.goto(`${BASE}/admin/users`);
  await owner.getByTestId('tab-teams').click(); // #216 회사 공간 켜기는 [부서·팀] 탭 맨 위
  await toggleSpace(owner, 'sales');
  await owner.getByTestId('space-switch').waitFor({ state: 'detached' });
}
