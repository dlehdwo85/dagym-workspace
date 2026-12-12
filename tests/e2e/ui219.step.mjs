// #219(데스크톱 12/05 · 대표) — 화면 시험(부서·팀·현장 이름은 지어낸 이름)
// ① 팀 칩을 골랐고 내가 그 팀 구성원이 아니면 '나' 묶음 없음
// ② 팀 칩을 고른 채 추가한 업무 = 그 팀(PC 맨 위 추가 줄 · 묶음 추가 줄 · 휴대폰 등록 창은 팀 칸이 그 팀으로 채워짐)
// ③ 현장 관리 = 사용자 관리 › 부서·팀 › 현장(현장마다 담당 직원) · 보고 화면 [보고 지점]은 작성·검토 담당만 + 옮긴 곳 안내
// ④ 고른 팀 칩의 '부서 ›' 글자가 진한 바탕 위에서 보임(흰색 계열)
// 화면 1366/390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function ui219({ owner, ctx, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const made = [];
  const team = async (b) => { const id = (await ctx.owner.ok('POST', '/api/teams', b)).id; made.push(id); return id; };
  const DEPT = await team({ name: '운영부 E2E219', kind: 'dept', members: [{ userId: ctx.managerA.id, lead: true }] });
  const OPS = await team({ name: '운영팀 E2E219', kind: 'team', parentId: DEPT, members: [{ userId: ctx.staffA.id, lead: true }, { userId: ctx.staffB.id, lead: false }] });
  const T = (s) => `E2E219 ${s}`;
  const SN = ['E2E219 가나점', 'E2E219 다라센터'];
  await sql`delete from branch_sites where tenant = 'default' and name = any(${SN})`;
  const sites = [];
  for (const [k, name] of SN.entries()) sites.push((await sql`insert into branch_sites (tenant, name, sort) values ('default', ${name}, ${80 + k}) returning id`)[0].id);
  await ctx.owner.ok('POST', '/api/tasks', { title: T('운영팀 기존 업무'), assigneeId: ctx.staffA.id, teamId: OPS, approvalRequired: false });
  const teamOfTitle = async (title) => {
    for (let k = 0; k < 40; k++) { const r = await sql`select team_id from tasks where title = ${title} and deleted_at is null`; if (r.length) return r[0].team_id; await owner.waitForTimeout(150); }
    throw new Error(`업무가 만들어지지 않음: ${title}`);
  };
  try {
    // ── ① ④ PC
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/tasks?group=assignee`);
    await owner.getByTestId('task-groups').waitFor();
    const chips = owner.getByTestId('team-chips');
    const ops = chips.getByRole('button', { name: '팀 운영팀 E2E219' });
    assert.equal(await ops.getByTestId('team-chip-parent').evaluate((el) => getComputedStyle(el).color), await owner.evaluate(() => { const s = document.createElement('span'); s.className = 'text-ink-3'; document.body.append(s); const c = getComputedStyle(s).color; s.remove(); return c; }), '안 고른 칩: 흐린 회색');
    await ops.click();
    await owner.getByText(T('운영팀 기존 업무')).first().waitFor();
    await owner.locator(`[data-group="${ctx.staffA.id}"]`).first().waitFor();
    const noMe = (what) => owner.waitForFunction((id) => !document.querySelector(`[data-group="${id}"]`), ctx.ownerId, { timeout: 8000 }).catch(() => assert.fail(what)); // 칩을 누른 뒤 목록이 그 팀으로 바뀔 때까지
    await noMe("① 대표는 운영팀 구성원이 아님 → '나' 묶음 없음");
    const pc = await ops.getByTestId('team-chip-parent').evaluate((el) => getComputedStyle(el).color);
    assert.match(pc, /^rgba?\(255, 255, 255/, `④ 고른 칩의 '부서 ›' 글자 = 흰색 계열(${pc})`);
    await clean('팀 칩 고름(1366)');
    await owner.screenshot({ path: `${SHOTS}/219-1-team-chip.png` });

    // ② 맨 위 추가 줄(담당 없이·내 이름) → 운영팀
    await owner.getByTestId('add-task-top').click();
    const top = owner.getByTestId('task-groups').getByLabel('업무 추가 제목').first();
    await top.fill(T('맨위 추가 줄'));
    await top.press('Enter');
    assert.equal(await teamOfTitle(T('맨위 추가 줄')), OPS, '② 팀 화면 맨 위 추가 = 그 팀');
    await top.press('Escape');
    // 묶음 추가 줄(박직원에게)
    const grp = owner.locator(`[data-group="${ctx.staffB.id}"]`).first();
    const add = grp.getByLabel('업무 추가 제목');
    await add.fill(T('묶음 추가 줄'));
    await add.press('Enter');
    assert.equal(await teamOfTitle(T('묶음 추가 줄')), OPS, '② 묶음 추가 줄 = 그 팀');
    // 팀을 고르지 않은 전체 화면에서 대표 자기 업무는 예전 규칙(운영팀 아님)
    await chips.getByRole('button', { name: '모든 팀' }).click();
    await owner.locator(`[data-group="${ctx.ownerId}"]`).first().waitFor();
    const mine = owner.locator(`[data-group="${ctx.ownerId}"]`).first().getByLabel('업무 추가 제목');
    await mine.fill(T('전체 화면 내 업무'));
    await mine.press('Enter');
    assert.notEqual(await teamOfTitle(T('전체 화면 내 업무')), OPS, '팀을 안 골랐으면 운영팀으로 가지 않음');

    // ── ② 휴대폰 등록 창: 팀 칸이 운영팀으로 채워져 있고 저장하면 운영팀
    // (위에서 대표 이름으로 운영팀에 넣은 업무가 있으면 '나' 묶음이 업무 때문에 보이는 게 맞음 → 지우고 확인)
    await sql`delete from tasks where title like 'E2E219 %' and team_id = ${OPS} and (assignee_id = ${ctx.ownerId} or assignee_id is null)`;
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.goto(`${BASE}/tasks?group=assignee`);
    await owner.getByTestId('task-groups').waitFor();
    await owner.getByTestId('team-chips').getByRole('button', { name: '팀 운영팀 E2E219' }).click();
    await owner.locator(`[data-group="${ctx.staffA.id}"]`).first().waitFor();
    await noMe("① 휴대폰도 '나' 묶음 없음");
    await clean('팀 칩 고름(390)');
    await owner.screenshot({ path: `${SHOTS}/219-2-team-chip-390.png` });
    await owner.getByTestId('add-task-top').click();
    const dlg = owner.getByRole('dialog', { name: '업무 등록' }); await dlg.waitFor();
    const pick = dlg.getByTestId('team-assign').getByLabel('팀', { exact: true });
    await owner.waitForFunction((id) => document.querySelector('[data-testid="team-assign"] select[aria-label="팀"]')?.value === id, OPS);
    assert.equal(await pick.inputValue(), OPS, '② 등록 창 팀 칸 = 고른 팀');
    await dlg.getByPlaceholder('무엇을 해야 하나요?').fill(T('휴대폰 등록 창'));
    await clean('등록 창(390)');
    await dlg.getByPlaceholder('무엇을 해야 하나요?').press('Control+Enter');
    assert.equal(await teamOfTitle(T('휴대폰 등록 창')), OPS, '② 등록 창 저장 = 그 팀');
    await dlg.waitFor({ state: 'detached' });

    // ── ③ 사용자 관리 › 부서·팀 › 현장
    for (const w of [1366, 390]) {
      await owner.setViewportSize({ width: w, height: w > 500 ? 900 : 844 });
      await owner.goto(`${BASE}/admin/users?tab=teams#sites`);
      const sa = owner.getByTestId('sites-admin'); await sa.waitFor();
      const row = sa.locator(`[data-testid="site-row"][data-name="${SN[0]}"]`); await row.waitFor();
      await row.scrollIntoViewIfNeeded();
      if (w === 1366) {
        await row.getByTestId('site-people-toggle').click();
        const people = row.getByTestId('site-people'); await people.waitFor();
        await people.locator('[data-testid="site-person"][data-name="이직원"]').click();
        await people.locator('[data-testid="site-person"][data-name="최매니저"]').click();
        assert.match(await row.getByTestId('site-people-toggle').innerText(), /담당 2명/);
        await clean('현장 담당 고르기(1366)');
        await owner.screenshot({ path: `${SHOTS}/219-3-sites-1366.png` });
        await sa.getByTestId('sites-save').click();
        for (let k = 0; k < 40 && (await sql`select count(*)::int n from user_sites where site_id = ${sites[0]}`)[0].n < 2; k++) await owner.waitForTimeout(150);
        assert.deepEqual((await sql`select user_id from user_sites where site_id = ${sites[0]}`).map((r) => r.user_id).sort(), [ctx.staffA.id, ctx.managerA.id].sort(), '③ 현장 담당 저장');
        await row.getByTestId('site-people-toggle').click(); // 접으면 이름 줄
        await row.getByTestId('site-people-names').filter({ hasText: '이직원' }).waitFor();
        // #297(대표 12/12 승인): 지점 보고 작성·검토 담당도 현장 줄에서 — 작성 담당 후보는 그 현장 담당 직원이 맨 위
        const top = await row.getByTestId('site-writer').evaluate((el) => [...el.querySelectorAll('optgroup')].map((g) => g.label + ':' + [...g.querySelectorAll('option')].map((o) => o.textContent).join(',')));
        assert.ok(top[0]?.startsWith('이 현장 담당:') && /이직원/.test(top[0]) && /최매니저/.test(top[0]), `작성 담당 후보 맨 위 = 이 현장 담당: ${top.join(' | ')}`);
        const row2 = sa.locator(`[data-testid="site-row"][data-name="${SN[1]}"]`);
        await row2.getByTestId('site-writer').selectOption({ label: '이직원' });
        await row2.getByTestId('site-reviewer').selectOption({ value: ctx.managerA.id });
        const before = await sql`select id, short_name, hidden from branch_sites where tenant = 'default' order by sort`;
        await sa.getByTestId('sites-save').click();
        for (let k = 0; k < 40 && !(await sql`select writer_user_id from branch_sites where id = ${sites[1]}`)[0].writer_user_id; k++) await owner.waitForTimeout(150);
        const bw = (await sql`select writer_user_id, reviewer_user_id from branch_sites where id = ${sites[1]}`)[0];
        assert.deepEqual([bw.writer_user_id, bw.reviewer_user_id], [ctx.staffA.id, ctx.managerA.id], '#297 현장 줄 [저장] 한 번 = 작성·검토 담당 저장');
        assert.deepEqual(await sql`select id, short_name, hidden from branch_sites where tenant = 'default' order by sort`, before, '담당만 바꾸면 현장 목록 그대로');
        assert.equal((await sql`select count(*)::int n from user_sites where site_id = ${sites[0]}`)[0].n, 2, '담당 직원 그대로');
        await clean('현장 보고 담당(1366)');
        await owner.screenshot({ path: `${SHOTS}/297-sites-report-people-1366.png` });
      } else {
        await row.getByTestId('site-people-names').waitFor();
        await clean('현장(390)');
        await owner.screenshot({ path: `${SHOTS}/219-4-sites-390.png` });
      }
    }
    // 사람 목록 줄에도 1곳 = 줄임 이름
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/admin/users`);
    await owner.getByTestId('users').locator('tr', { hasText: '이직원' }).getByTestId('user-sites').filter({ hasText: '가나' }).first().waitFor();

    // 보고 화면 [보고 지점]: #297 고르는 칸 0개 — 작성·검토 담당을 읽기만 + 사용자 관리 링크(값은 사용자 관리와 같음)
    await owner.goto(`${BASE}/branch-reports`);
    await owner.getByTestId('branch-setup-open').click();
    const bs = owner.getByTestId('branch-setup'); await bs.waitFor();
    await bs.getByTestId('branch-setup-moved').waitFor();
    assert.equal(await bs.getByTestId('branch-setup-link').getAttribute('href'), '/admin/users?tab=teams#sites');
    assert.equal(await bs.locator('select, input').count(), 0, '#297 보고 화면에는 고르기 칸 0개');
    assert.equal(await bs.getByTestId('branch-setup-save').count(), 0, '저장 단추 없음');
    const srow = bs.locator(`[data-testid="branch-setup-site"][data-name="${SN[1]}"]`); await srow.waitFor();
    await srow.getByTestId('branch-setup-writer').filter({ hasText: '이직원' }).waitFor();
    await srow.getByTestId('branch-setup-reviewer').filter({ hasText: '최매니저' }).waitFor();
    await clean('보고 지점(1366)');
    await owner.waitForTimeout(400); // 열리는 움직임이 끝난 뒤 찍음
    await owner.screenshot({ path: `${SHOTS}/219-5-branch-setup.png` });
    await owner.keyboard.press('Escape'); await bs.waitFor({ state: 'detached' });
    // 사람 편집 ①: 그 사람이 작성·검토 담당인 현장(읽기만)
    await owner.goto(`${BASE}/admin/users`);
    await owner.getByTestId('users').locator('tr').filter({ hasText: ctx.staffA.email }).getByRole('button', { name: '편집' }).click();
    const ped = owner.getByRole('dialog', { name: '사람 설정' }); await ped.waitFor();
    await ped.getByTestId('edit-report-writer').filter({ hasText: SN[1] }).waitFor();
    await owner.keyboard.press('Escape');
    await owner.goto(`${BASE}/branch-reports`);
    await bs.getByTestId('branch-setup-link').count(); // (닫힌 뒤)
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.getByTestId('branch-setup-open').click();
    await owner.getByTestId('branch-setup-moved').waitFor();
    await clean('보고 지점(390)');
    await owner.getByTestId('branch-setup-link').click();
    await owner.waitForURL(/\/admin\/users\?tab=teams#sites$/);
    await owner.getByTestId('sites-admin').waitFor();
  } finally {
    await owner.setViewportSize({ width: 1366, height: 900 });
    await sql`delete from tasks where title like 'E2E219 %'`;
    await sql`delete from branch_sites where id = any(${sites}::uuid[])`;
    await sql`delete from teams where id = any(${made}::uuid[])`;
  }
}
