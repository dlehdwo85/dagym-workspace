// #193 앞부분(데스크톱 12/04 ⓐ) 회사 설정 '부서는 묶음만' — 화면 시험
//  · 팀 탭 [미리보고 켜기] → 창: 아래에 팀이 있는 부서만 · 부서장은 빠짐 · 옮길 팀은 이미 들어가 있는 아래 팀이 먼저 골라져 있음 · 걸린 업무 → 옮길 팀
//  · 켜진 동안: 부서 카드 '묶음' 표시 · 업무 등록 창 팀 고르기에서 묶음 부서 빠짐(아래 팀은 그대로)
//  · [끄기] → 꺼짐 · '묶음' 표시 사라짐
// (실제 옮기기·막기는 API 시험 dept-group-193 — 여기서는 다른 단계가 만든 부서 사람·업무를 건드리지 않으려고 켜기는 설정 줄로만)
import assert from 'node:assert/strict';

export async function deptGroup193({ owner, ctx, sql, BASE, SHOTS }) {
  const M = ctx.managerA.id, S = ctx.staffA.id;
  const dept = (await ctx.owner.ok('POST', '/api/teams', { name: '묶음E2E부', kind: 'dept', members: [{ userId: M, lead: true }, { userId: S, lead: false }] })).id;
  const t1 = (await ctx.owner.ok('POST', '/api/teams', { name: '묶음E2E1팀', kind: 'team', parentId: dept, members: [{ userId: S, lead: true }] })).id;
  await ctx.owner.ok('POST', '/api/tasks', { title: '묶음E2E 부서 업무', teamId: dept, orgUnitId: ctx.hq, approvalRequired: false });
  try {
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/admin/users?tab=teams`);
    const card = owner.getByTestId('dept-group-card'); await card.waitFor();
    assert.equal(await card.getByTestId('dept-group-state').textContent(), '꺼짐');
    await card.getByTestId('dept-group-open').click();
    const modal = owner.getByTestId('dept-group-modal'); await modal.waitFor();
    const unit = modal.locator('[data-testid="dept-group-unit"][data-name="묶음E2E부"]'); await unit.waitFor();
    assert.equal(await modal.locator('[data-testid="dept-group-unit"][data-name="묶음E2E1팀"]').count(), 0, '아래에 팀이 없는 팀은 묶음 아님');
    const sel = unit.locator('[data-testid="dept-group-member-select"][data-user="이직원"]');
    assert.equal(await sel.inputValue(), t1, '이미 들어가 있는 아래 팀을 먼저 골라 둠');
    assert.equal(await unit.locator('[data-testid="dept-group-member-select"][data-user="최매니저"]').count(), 0, '부서장은 옮길 사람에 없음');
    assert.equal(await unit.getByTestId('dept-group-task-select').inputValue(), t1);
    await unit.getByText('이 부서에 걸린 업무 1건').waitFor();
    await owner.screenshot({ path: `${SHOTS}/193-dept-group-preview.png` });
    await modal.getByRole('button', { name: '닫기', exact: true }).click();
    await modal.waitFor({ state: 'detached' });

    // 켜진 상태(설정 줄만)
    await sql`insert into app_settings (key, value) values ('org:dept_group:default', ${sql.json({ on: true })}) on conflict (key) do update set value = excluded.value`;
    await owner.reload();
    await card.getByTestId('dept-group-state').getByText('켜짐').waitFor();
    await owner.locator('[data-testid="team-card"][data-name="묶음E2E부"]').getByTestId('team-group').waitFor();
    assert.equal(await owner.locator('[data-testid="team-card"][data-name="묶음E2E1팀"]').getByTestId('team-group').count(), 0, '아래 팀은 묶음 아님');
    await owner.screenshot({ path: `${SHOTS}/193-dept-group-on.png` });

    // 업무 등록 창: 팀 고르기에서 묶음 부서 빠짐
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.goto(`${BASE}/tasks`);
    await owner.getByTestId('add-task-top').click();
    const dlg = owner.getByRole('dialog', { name: '업무 등록' }); await dlg.waitFor();
    const opts = await dlg.getByTestId('team-assign').getByLabel('팀', { exact: true }).locator('option').allTextContents();
    assert.ok(opts.includes('묶음E2E1팀'), `아래 팀은 고를 수 있음: ${opts.join(',')}`);
    assert.ok(!opts.includes('묶음E2E부'), `묶음 부서는 빠짐: ${opts.join(',')}`);
    await owner.keyboard.press('Escape');

    // 끄기
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/admin/users?tab=teams`);
    await card.getByTestId('dept-group-off').click();
    await card.getByTestId('dept-group-state').getByText('꺼짐').waitFor();
    await owner.locator('[data-testid="team-card"][data-name="묶음E2E부"]').waitFor();
    assert.equal(await owner.locator('[data-testid="team-card"][data-name="묶음E2E부"]').getByTestId('team-group').count(), 0, '끄면 묶음 표시 없음');
  } finally {
    await sql`delete from app_settings where key = 'org:dept_group:default'`;
    await sql`update tasks set deleted_at = now() where title = '묶음E2E 부서 업무'`;
    await sql`update teams set archived = true where id in (${dept}, ${t1})`;
    await owner.setViewportSize({ width: 1366, height: 900 });
  }
}
