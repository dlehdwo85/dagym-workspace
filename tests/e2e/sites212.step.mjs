// #212 담당 현장(데스크톱 12/05 · 대표 확정) — 화면 시험(현장 이름은 지어낸 이름)
// 사용자 관리 › 부서·팀 › 현장(#219 — 예전 보고 › [보고 지점]): 현장마다 '줄임 이름' 칸(비우면 회색 자동 제안) → 저장
// 사람 관리 › 편집: '담당 현장' 칩(여러 곳) → 저장 → 사람 줄에 '담당 현장 · A·B'
// 업무 목록: 담당자 옆 '직책 · 현장' 표시 · 담당자 고르기: [현장 고르기] → 그 현장 담당이 맨 위('현장 담당' 표시)
// 화면 1366/390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function sites212({ owner, ctx, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const N = ['E2E 가나 1단지', 'E2E 마바지점', 'E2E 사아센터'];
  await sql`delete from branch_sites where tenant = 'default' and name = any(${N})`;
  const ids = [];
  for (const [k, name] of N.entries()) ids.push((await sql`insert into branch_sites (tenant, name, sort) values ('default', ${name}, ${90 + k}) returning id`)[0].id);
  await sql`insert into user_sites (user_id, site_id, tenant) values (${ctx.staffA.id}, ${ids[2]}, 'default')`;
  try {
    await owner.setViewportSize({ width: 1366, height: 900 });
    // ① 줄임 이름 — #219(대표 12/05): 현장 목록은 [사용자 관리 › 부서·팀 › 현장]에서(보고 화면은 작성·검토 담당만)
    await owner.goto(`${BASE}/admin/users?tab=teams#sites`);
    const sa = owner.getByTestId('sites-admin'); await sa.waitFor();
    const row = sa.locator(`[data-testid="site-row"][data-name="${N[1]}"]`);
    await row.waitFor();
    assert.equal(await row.getByTestId('site-short').getAttribute('placeholder'), '마바', '비우면 자동 제안(끝의 지점을 뗌)');
    assert.equal(await sa.locator(`[data-testid="site-row"][data-name="${N[0]}"]`).getByTestId('site-short').getAttribute('placeholder'), '가나1', 'n단지는 숫자만');
    await row.getByTestId('site-short').fill('마바점');
    await row.scrollIntoViewIfNeeded();
    await clean('사용자 관리 현장(1366)');
    await owner.screenshot({ path: `${SHOTS}/212-1-short.png` });
    await sa.getByTestId('sites-save').click();
    for (let k = 0; k < 40 && (await sql`select short_name from branch_sites where id = ${ids[1]}`)[0].short_name !== '마바점'; k++) await owner.waitForTimeout(150);
    assert.equal((await sql`select short_name from branch_sites where id = ${ids[1]}`)[0].short_name, '마바점');

    // ② 사람 관리 편집 → 담당 현장 칩
    await owner.goto(`${BASE}/admin/users`);
    const urow = owner.getByTestId('users').locator('tr', { hasText: '최매니저' });
    await urow.getByRole('button', { name: '편집' }).click();
    const box = owner.getByTestId('edit-sites'); await box.waitFor();
    await box.locator(`[data-name="${N[0]}"]`).click();
    await box.locator(`[data-name="${N[1]}"]`).click();
    await box.getByText('가나1·마바점').waitFor(); // 이름 옆에 보일 모양 미리 보기
    await clean('사용자 편집 창(1366)');
    await owner.screenshot({ path: `${SHOTS}/212-2-edit.png` });
    await owner.getByRole('dialog').getByRole('button', { name: '저장' }).click();
    await urow.getByTestId('user-sites').filter({ hasText: '가나1·마바점' }).waitFor();
    assert.deepEqual((await sql`select site_id from user_sites where user_id = ${ctx.managerA.id} order by created_at`).map((r) => r.site_id).sort(), [ids[0], ids[1]].sort());
    await clean('사람 목록(1366)');

    // ③ 업무 목록 담당자 옆 현장 · 담당자 고르기 현장 정렬
    const t = await owner.evaluate(async (a) => (await (await fetch('/api/tasks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'E2E 212 현장 표시 업무', assigneeId: a, approvalRequired: false }) })).json()), ctx.managerA.id);
    await owner.goto(`${BASE}/tasks`);
    const trow = owner.locator(`[data-row="${t.id}"]`); await trow.waitFor();
    const badge = trow.getByTestId('people-cell').getByTestId('avatar-badge');
    await badge.waitFor();
    assert.equal(await badge.getAttribute('data-site'), '가나1·마바점', '업무 줄 담당자 옆 현장');
    await clean('업무 목록(1366)');
    await owner.screenshot({ path: `${SHOTS}/212-3-list.png` });
    await trow.getByTestId('assignee-picker').click();
    const dlg = owner.getByRole('dialog'); const pick = dlg.getByTestId('assignee-site'); await pick.waitFor();
    await pick.selectOption({ label: N[2] });
    const first = dlg.getByTestId('assignee-option').first();
    assert.match(await first.innerText(), /이직원/, '고른 현장 담당이 맨 위');
    assert.equal(await first.getByTestId('site-hit').count(), 1);
    await pick.selectOption({ label: N[0] });
    assert.match(await dlg.getByTestId('assignee-option').first().innerText(), /최매니저/);
    await clean('담당자 고르기(1366)');
    await owner.keyboard.press('Escape');

    // 휴대폰 폭
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.goto(`${BASE}/tasks`);
    await owner.locator(`[data-row="${t.id}"]`).waitFor();
    await clean('업무 목록(390)');
    await owner.screenshot({ path: `${SHOTS}/212-4-list-390.png` });
    await owner.locator(`[data-row="${t.id}"]`).getByTestId('assignee-picker').click();
    await owner.getByTestId('assignee-site').waitFor();
    await clean('담당자 고르기(390)');
    await owner.screenshot({ path: `${SHOTS}/212-5-pick-390.png` });
    await owner.keyboard.press('Escape');
    await owner.goto(`${BASE}/admin/users`);
    await owner.getByTestId('users').locator('tr', { hasText: '최매니저' }).getByTestId('user-sites').waitFor();
    await owner.screenshot({ path: `${SHOTS}/212-6-users-390.png` });
    await sql`delete from tasks where id = ${t.id}`;
  } finally {
    await owner.setViewportSize({ width: 1366, height: 900 });
    await sql`delete from branch_sites where tenant = 'default' and name = any(${N})`; // 배정도 같이 지워짐 — 뒤 단계 화면에 영향 없게
  }
}
