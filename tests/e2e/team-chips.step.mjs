// 대표 10/20 오후 4) 팀별 보기: 업무 화면 '팀별' 칩(전체·부서 › 팀, 볼 수 있는 팀만) → 칩을 누르면 그 팀 업무만(목록·보드) → 사용자 관리 › 사람 설정 ⑤ '팀 업무 보기' 지정 팀(데스크톱 12/05: 사람 예외는 한 곳)/지정 팀 → 직원 화면 칩이 바뀜
import { pickTeam } from './teamPick.mjs';
import assert from 'node:assert/strict';
import { Client } from '../helpers.mjs';

export async function teamChipsFlow({ browser, owner, ctx, sql, BASE, SHOTS, login }) {
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'chip@dagym.test', name: '칩직원', role: 'staff', orgUnitIds: [ctx.hq] });
  const c = new Client('chip'); await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'chip-pass-1234', ai: true });
  const dept = (await ctx.owner.ok('POST', '/api/teams', { name: 'E2E 본부', members: [{ userId: ctx.ownerId, lead: true }] })).id;
  const t1 = (await ctx.owner.ok('POST', '/api/teams', { name: 'E2E 칩팀', parentId: dept, isolated: false, members: [{ userId: inv.userId, lead: true }] })).id;
  const t2 = (await ctx.owner.ok('POST', '/api/teams', { name: 'E2E 다른팀', parentId: dept, isolated: false, members: [{ userId: ctx.staffA.id, lead: true }] })).id;
  await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E 칩팀 업무', teamId: t1, orgUnitId: ctx.hq, approvalRequired: false });
  await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E 다른팀 업무', teamId: t2, orgUnitId: ctx.hq, approvalRequired: false });
  // 대표: 모든 팀 칩, 칩 → 그 팀 업무만
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(`${BASE}/tasks`);
  const chips = owner.getByTestId('team-chips'); await chips.waitFor();
  await pickTeam(owner, '팀 E2E 칩팀');
  await owner.getByText('E2E 다른팀 업무').first().waitFor({ state: 'detached' }); // 칩 = 그 팀 업무만(목록 다시 읽힌 뒤)
  await owner.getByText('E2E 칩팀 업무').first().waitFor();
  assert.equal(await chips.getByRole('button', { name: '팀 E2E 칩팀', exact: true }).getAttribute('aria-pressed'), 'true');
  await pickTeam(owner, '모든 팀');
  await owner.getByText('E2E 다른팀 업무').first().waitFor();
  await owner.screenshot({ path: `${SHOTS}/147-team-chips.png` });
  // 직원(자기 팀만): 자기 팀 칩만 → 메뉴 권한에서 지정 팀 → 다른 팀 칩이 생김
  const sc = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const s = await login(sc, 'chip@dagym.test', 'chip-pass-1234');
    await s.goto(`${BASE}/tasks`);
    const sChips = s.getByTestId('team-chips'); await sChips.waitFor();
    assert.deepEqual((await sChips.getByRole('button').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()), ['전체', 'E2E 칩팀']); // 대표 12/24: 칩은 팀 이름만
    assert.equal(await sChips.getByTestId('team-dept-label').innerText(), 'E2E 본부', '부서는 칩 앞 회색 이름표');
    // 데스크톱 12/05: 사람 예외는 사람 설정 ⑤ 한 곳 — 지정 팀도 ⑤ '팀 업무 보기(다른 팀 전체)' 아래에서
    await owner.goto(`${BASE}/admin/users`);
    const urow = owner.locator('[data-testid="users"]:not([data-view="left"]) tr').filter({ hasText: '칩직원' }).first();
    await urow.getByRole('button', { name: '편집' }).click();
    let d = owner.getByRole('dialog', { name: '사람 설정' });
    let tg = d.getByTestId('person-team-grants'); await tg.waitFor();
    await tg.locator('[data-testid="person-team-grant"][data-team="E2E 다른팀"]').click();
    await owner.waitForFunction(() => document.querySelector('[data-testid="person-team-grants"]')?.getAttribute('data-n') === '1');
    await owner.keyboard.press('Escape'); await d.waitFor({ state: 'detached' });
    await s.reload();
    await s.getByTestId('team-chips').getByRole('button', { name: '팀 E2E 다른팀' }).waitFor();
    await s.getByTestId('team-chips').getByRole('button', { name: '팀 E2E 다른팀' }).click();
    await s.getByText('E2E 다른팀 업무').first().waitFor();
    // [권한 묶음] 탭: 사람별 예외는 요약만 → [사람 설정에서 고치기] = 그 사람 설정 ⑤
    await owner.getByTestId('tab-menus').click();
    assert.equal(await owner.getByTestId('team-view-perm').count(), 0, '예전 사람마다 칸 없음');
    const pr = owner.locator('[data-testid="menu-override-person"][data-name="칩직원"]'); await pr.waitFor();
    assert.match(await pr.innerText(), /지정 팀 E2E 다른팀/);
    await pr.getByTestId('menu-override-open').click();
    d = owner.getByRole('dialog', { name: '사람 설정' });
    tg = d.getByTestId('person-team-grants'); await tg.waitFor();
    assert.equal(await owner.getByTestId('tab-users').getAttribute('aria-selected'), 'true');
    // 지정 팀을 빼면 자기 팀만 → 칩 사라짐
    await tg.locator('[data-testid="person-team-grant"][data-team="E2E 다른팀"]').click();
    await owner.waitForFunction(() => document.querySelector('[data-testid="person-team-grants"]')?.getAttribute('data-n') === '0');
    await owner.keyboard.press('Escape'); await d.waitFor({ state: 'detached' });
    await s.reload();
    await s.getByTestId('team-chips').waitFor();
    assert.equal(await s.getByTestId('team-chips').getByRole('button', { name: '팀 E2E 다른팀' }).count(), 0);
  } finally {
    await sc.close().catch(() => {});
    // #265: 대표가 팀에 남아 있으면 뒤 단계의 /tasks 가 그 팀 칩으로 시작함 — 대표 소속만 거둠(팀·업무는 그대로)
    await sql`delete from team_members where team_id = ${dept} and user_id = ${ctx.ownerId}`;
  }
}
