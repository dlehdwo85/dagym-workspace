// #185(대표 12/04 메뉴 대/소분류 · 앱 더보기 맞춤): 사이드바 소분류 네 묶음(내 일·소통·자료·현장·결재) + 관리 소분류(사람·조직 / 계약·매출 / 회사 설정)
// 휴대폰 더보기(프로필 시트)는 같은 머리·순서, 관리 줄은 등급이 아니라 메뉴 권한 표 그대로 — 직원에게 권한을 켜면 PC 사이드바와 같은 줄이 휴대폰에도 나오고 끄면 같이 사라짐 · 1366/390/360 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

const strip = (xs) => xs.map((x) => x.replace(/\d+\+?$/, '').trim());

export async function menuGroups({ owner, staff, ctx, BASE, SHOTS }) {
  // ① PC 대표 — 업무 공간: 소분류 네 묶음이 곧 메뉴
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(BASE + '/');
  const side = owner.getByRole('navigation', { name: '주 메뉴' });
  await side.getByTestId('nav-cgroup').first().waitFor();
  assert.equal(await owner.getByTestId('nav-space-head').innerText(), '업무 메뉴');
  assert.deepEqual(await side.getByTestId('nav-cgroup').allInnerTexts(), ['내 일', '소통', '자료', '현장·결재']);
  const box = async (k) => strip(await side.locator(`[data-testid="nav-cgroup-box"][data-group="${k}"] a:not([href^="/projects/"])`).allInnerTexts());
  assert.deepEqual(await box('mine'), ['홈', '업무', '프로젝트', '캘린더', '알림']);
  assert.deepEqual((await box('talk')).filter((l) => l !== '화상회의'), ['메시지', '공지', '보낸 메일']);
  assert.deepEqual((await box('docs')).filter((l) => !l.startsWith('AI')), ['자료실', '메모', '연락처']);
  assert.deepEqual(await box('field'), ['점검', '결재', '보고']);
  assert.equal(await side.getByTestId('nav-common').count(), 0, "'공통' 머리는 없음 — 소분류 머리가 대신");
  // 관리 소분류: 사람·조직 → 계약·매출 → 회사 설정
  const adminBox = owner.getByTestId('nav-admin');
  if (!(await adminBox.getByTestId('nav-admin-group').count())) await adminBox.getByRole('button', { name: '관리' }).click();
  await adminBox.getByTestId('nav-admin-group').first().waitFor();
  const aKeys = await adminBox.getByTestId('nav-admin-group').evaluateAll((els) => els.map((e) => e.getAttribute('data-group')));
  assert.deepEqual(aKeys.filter((k) => k !== 'platform'), ['people', 'money', 'company']);
  const aBox = async (k) => strip(await adminBox.locator(`[data-testid="nav-admin-group"][data-group="${k}"] a`).allInnerTexts());
  assert.deepEqual(await aBox('people'), ['사용자 관리', '근태(출퇴근)', '결재 설정']);
  assert.deepEqual((await aBox('money')).filter((l) => l !== '매출'), ['전자계약', '계약 관리']);
  assert.deepEqual((await aBox('company')).slice(0, 4), ['회사 정보·디자인', '메일 계정·명함', '사용량·요금제', 'AI 사용 내역']);
  const ov1 = await findOverlaps(owner); assert.equal(ov1.issues.length, 0, overlapText(ov1));
  await owner.screenshot({ path: `${SHOTS}/185-sidebar-groups-1366.png` });

  // ② 직원에게 관리 메뉴 두 개(근태 조회·계약 관리 조회)를 켬 → PC 사이드바 관리 줄 = 휴대폰 더보기 관리 줄
  const vp = staff.viewportSize();
  const put = (menu, level) => ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu, userId: ctx.staffA.id, level });
  await put('attendance_admin', 'view'); await put('agreements', 'view');
  try {
    await staff.setViewportSize({ width: 1366, height: 900 });
    await staff.goto(BASE + '/');
    const sAdmin = staff.getByTestId('nav-admin'); await sAdmin.waitFor();
    if (!(await sAdmin.getByTestId('nav-admin-group').count())) await sAdmin.getByRole('button', { name: '관리' }).click();
    await sAdmin.getByTestId('nav-admin-group').first().waitFor();
    const pcLinks = strip(await sAdmin.getByRole('link').allInnerTexts());
    assert.deepEqual(pcLinks, ['근태(출퇴근)', '계약 관리'], `직원 PC 관리 줄 ${pcLinks}`);
    for (const w of [390, 360]) {
      await staff.setViewportSize({ width: w, height: 844 });
      await staff.goto(BASE + '/');
      await staff.getByTestId('profile-menu').click();
      const sheet = staff.getByTestId('more-sheet'); await sheet.waitFor();
      const mAdmin = sheet.getByTestId('mobile-admin'); await mAdmin.waitFor();
      assert.deepEqual(strip(await mAdmin.getByRole('link').allInnerTexts()), pcLinks, '휴대폰 더보기 관리 줄 = PC 사이드바 관리 줄(메뉴 권한 표 그대로)');
      assert.deepEqual(await mAdmin.getByTestId('mobile-admin-head').allInnerTexts(), ['관리 · 사람·조직', '관리 · 계약·매출']);
      // 더보기 소분류 머리 = 사이드바와 같은 순서(하단 탭·머리줄과 겹치는 줄만 빠짐) + 맨 끝 설정
      assert.deepEqual(await sheet.getByTestId('profile-links').getByTestId('mobile-group-head').allInnerTexts(), ['소통', '자료', '현장·결재', '설정']);
      const tile = async (k) => strip(await sheet.locator(`[data-testid="profile-links"] [data-group="${k}"] a`).allInnerTexts());
      assert.deepEqual((await tile('talk')).filter((l) => l !== '화상회의'), ['공지', '보낸 메일'], '메시지는 하단 탭');
      assert.deepEqual(await tile('docs'), ['자료실', '메모', '연락처'], 'AI 비서는 머리줄');
      assert.deepEqual(await tile('field'), ['점검', '보고'], '결재는 하단 탭');
      assert.deepEqual(await tile('me'), ['설정·알림']);
      assert.equal(await sheet.getByTestId('mobile-space-menu').count(), 0, '업무 공간은 따로 된 공간 메뉴 칸 없음');
      for (const dup of ['홈', '업무', '캘린더', '메시지', '결재', '알림']) assert.equal(await sheet.getByRole('link', { name: dup, exact: true }).count(), 0, `하단 탭·머리줄과 겹치는 '${dup}' 없음`);
      const ov = await findOverlaps(staff); assert.equal(ov.issues.length, 0, `${w}px ` + overlapText(ov));
      await staff.screenshot({ path: `${SHOTS}/185-more-sheet-${w}.png` });
    }
    // 권한을 끄면 PC·휴대폰 모두에서 사라짐
    await put('attendance_admin', null); await put('agreements', null);
    await staff.goto(BASE + '/');
    await staff.getByTestId('profile-menu').click();
    await staff.getByTestId('more-sheet').waitFor();
    assert.equal(await staff.getByTestId('mobile-admin').count(), 0, '권한이 없으면 관리 칸 없음');
    await staff.setViewportSize({ width: 1366, height: 900 });
    await staff.goto(BASE + '/');
    await staff.getByRole('navigation', { name: '주 메뉴' }).getByTestId('nav-cgroup').first().waitFor();
    assert.equal(await staff.getByTestId('nav-admin').count(), 0, 'PC 도 관리 묶음 없음');
  } finally {
    await put('attendance_admin', null).catch(() => {}); await put('agreements', null).catch(() => {});
    if (vp) await staff.setViewportSize(vp);
    await staff.goto(BASE + '/').catch(() => {});
  }
}
