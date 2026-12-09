// #205 대표 12/05 '사용자에 팀장을 본사에 추가했는데 업무 직원별에 아직 안 보입니다'
// ① 열려 있는 업무 화면(탭 A)은 사람 목록을 처음 한 번만 받아 와서 새로 고침 전까지 옛 목록 → 다른 탭(B)의 사용자 관리에서 저장하면 A 가 새로 고침 없이 갱신
// ② 직원별 묶음 = 본사 사람 전원(업무 0건이어도 · 예전 앞 5명 제한 없음) · 사람 칩은 앞 5명 + [+n명] 펼치기 · 1366/390 겹침 0
import assert from 'node:assert/strict';
import { Client } from '../helpers.mjs';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function dirRefresh1205({ owner, ctx, sql, BASE, SHOTS }) {
  const NAME = '동기화205';
  const made = [];
  let p2 = null;
  try {
    // 탭 A: 업무(담당자별 묶음) — 이 사람이 생기기 전에 연 화면
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/tasks?view=all`);
    await owner.getByTestId('task-groups').waitFor({ timeout: 20_000 });
    assert.equal(await owner.getByTestId('task-groups').getAttribute('data-group-by'), 'assignee');

    // 다른 관리자가 본사 직원을 새로 넣음(서버에서 — 탭 A 는 모름)
    const n0 = (await sql`select count(*)::int n from users where tenant = 'default' and name like ${NAME + '%'}`)[0].n;
    const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: `dir205-${n0}@dagym.test`, name: NAME, role: 'staff', orgUnitIds: [ctx.hq] });
    const C = new Client(`dir205-${n0}`);
    await C.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'dir205-pass-1234-x', ai: true });
    const id = (await C.ok('GET', '/api/auth/me')).user.id; made.push(id);
    const group = owner.locator(`[data-testid="task-groups"] section[data-group="${id}"]`);
    assert.equal(await group.count(), 0, '탭 A 는 아직 옛 사람 목록(고치기 전 대표 화면 상태)');

    // 탭 B: 사용자 관리에서 그 사람 직책을 고쳐 저장 → 탭 A 가 새로 고침 없이 사람 목록을 다시 불러옴
    p2 = await owner.context().newPage();
    await p2.setViewportSize({ width: 1366, height: 900 });
    await p2.goto(`${BASE}/admin/users`);
    const row = p2.locator('tr', { hasText: NAME }).first(); await row.waitFor({ timeout: 20_000 });
    await row.getByRole('button', { name: '편집' }).click();
    const dlg = p2.getByRole('dialog'); await dlg.waitFor();
    await dlg.getByLabel('직책', { exact: true }).fill('운영 팀장');
    const reread = owner.waitForResponse((r) => r.url().includes('/api/org') && !r.url().includes('/api/org/') && r.request().method() === 'GET', { timeout: 20_000 });
    await dlg.getByRole('button', { name: '저장' }).click();
    await owner.bringToFront(); // 가려진 탭이었다면 앞으로 올 때 다시 불러옴
    await reread;
    await group.waitFor({ timeout: 20_000 }); // 업무 0건이어도 본사 사람 묶음
    assert.match(await group.innerText(), new RegExp(NAME));

    // 사람 칩: 앞 10명(#218) + [+n명] → 펼치면 새 사람도 칩에
    const chips = owner.getByTestId('people-chips');
    const more = owner.getByTestId('people-more');
    if (await more.count()) {
      assert.ok((await chips.locator('button[aria-pressed]').count()) <= 10, '접힌 상태는 10명까지(#218 본사 사람 줄은 10명)');
      await more.click();
      assert.equal(await more.getAttribute('aria-expanded'), 'true');
    }
    await chips.getByRole('button', { name: `${NAME} 업무` }).waitFor();
    const ov1 = await findOverlaps(owner); assert.equal(ov1.issues.length, 0, overlapText(ov1));
    await owner.screenshot({ path: `${SHOTS}/205-tasks-people-1366.png` });

    // 같은 탭: 저장 뒤 바로(사용자 관리 → 업무로 이동해도 새 목록)
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.getByTestId('people-row').waitFor();
    const ov2 = await findOverlaps(owner); assert.equal(ov2.issues.length, 0, overlapText(ov2));
    await owner.screenshot({ path: `${SHOTS}/205-tasks-people-390.png` });
  } finally {
    await p2?.close().catch(() => {});
    await owner.setViewportSize({ width: 1366, height: 900 }).catch(() => {});
    if (made.length) await sql`update users set status = 'disabled' where id = any(${made}::uuid[])`;
  }
}
