// #218(데스크톱 12/05 · 대표) 조직 정리 — 화면 시험(부서·팀 이름은 지어낸 이름)
// ① 업무 화면 팀 칩을 고르면 '직원별' 줄 = 그 팀 사람, 장 먼저(#220: 직접 속한 사람만 — 하위 팀은 '아래 팀 포함'을 켤 때)
// ② 본사 사람 화면 [전체] = 본사 사람 + 팀장들(펼치면 나머지)
// ④ 선택 → '부서 옮기기…' 로 남의 업무도 부서만 옮김(알림 없음·이력) → 되돌리기
// 화면 1366/390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function team218({ owner, ctx, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const made = [];
  const team = async (b) => { const id = (await ctx.owner.ok('POST', '/api/teams', b)).id; made.push(id); return id; };
  const HQ = await team({ name: '본사 E2E218', kind: 'hq', members: [{ userId: ctx.ownerId, lead: true }, { userId: ctx.managerA.id, lead: false }] });
  const DEPT = await team({ name: '운영부 E2E218', kind: 'dept', parentId: HQ, members: [{ userId: ctx.managerA.id, lead: true }] });
  const TEAM = await team({ name: '운영팀 E2E218', kind: 'team', parentId: DEPT, members: [{ userId: ctx.staffA.id, lead: true }, { userId: ctx.staffB.id, lead: false }] });
  const tasks = [];
  try {
    // 본부장 업무(부서를 고르지 않음) → 본사로 들어감(예전: 장인 묶음 부서로)
    for (const n of [1, 2]) tasks.push((await ctx.managerA.client.ok('POST', '/api/tasks', { title: `E2E218 본부장 업무 ${n}`, orgUnitId: ctx.siteA, assigneeId: ctx.managerA.id, approvalRequired: false })).id);
    assert.deepEqual((await sql`select distinct team_id from tasks where id = any(${tasks}::uuid[])`).map((r) => r.team_id), [HQ], '새 업무 기본 = 본사');
    await sql`update tasks set team_id = ${DEPT} where id = any(${tasks}::uuid[])`; // 예전 규칙으로 잘못 들어간 상태
    const notes0 = Number((await sql`select count(*)::int n from notifications where user_id = ${ctx.managerA.id}`)[0].n);

    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/tasks?group=none&q=${encodeURIComponent('E2E218 본부장')}`);
    await owner.getByText('E2E218 본부장 업무 2').first().waitFor();
    const names = async () => (await owner.getByTestId('people-chips').getByRole('button', { name: / 업무$/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).map((x) => x.replace(/ 업무$/, ''));
    // ② 본사 화면 [전체]: 본사 사람 + 팀 장만(나머지는 '+n명'으로 접힘) · 팀 장이 아닌 현장 직원(박직원)은 첫 줄에 없음
    await owner.getByTestId('people-chips').waitFor();
    const all = await names();
    const org = await owner.evaluate(async () => (await (await fetch('/api/org')).json()));
    const leads = new Set((await sql`select distinct m.user_id from team_members m join teams t on t.id = m.team_id where t.tenant = 'default' and not t.archived and m.is_lead`).map((r) => r.user_id));
    const ok = new Set(org.users.filter((u) => org.hqIds.includes(u.id) || leads.has(u.id)).map((u) => u.name));
    assert.ok(org.hqIds.includes(ctx.ownerId) && org.hqIds.includes(ctx.managerA.id), '본사 팀 사람 = 본사 사람');
    assert.ok(all.length > 0 && all.length <= 10 && all.every((n) => ok.has(n)), `[전체] = 본사 사람 + 팀 장: ${all.join(',')}`);
    assert.equal(all[0], org.users.find((u) => org.hqIds.includes(u.id)).name, '본사 사람이 맨 앞');
    if (!org.hqIds.includes(ctx.staffB.id) && !leads.has(ctx.staffB.id)) assert.ok(!all.includes('박직원'), `팀 장 아닌 현장 직원은 접힘: ${all.join(',')}`);
    if (org.users.length > all.length) await owner.getByTestId('people-more').waitFor();
    // ① 팀 칩 → 그 팀에 직접 속한 사람(#220) · '아래 팀 포함'을 켜면 하위 팀 사람까지, 장 먼저(부서장 → 하위 팀장 → 이름순)
    const chips = owner.getByTestId('team-chips');
    await chips.getByRole('button', { name: '팀 운영부 E2E218' }).click();
    await owner.waitForFunction(() => [...document.querySelectorAll('[data-testid="people-chips"] button[aria-label$=" 업무"]')].length === 1);
    assert.deepEqual(await names(), ['최매니저'], '#220 부서 칩 기본 = 직접 속한 사람만');
    await owner.getByTestId('roster-sub').getByRole('checkbox').check();
    await owner.waitForFunction(() => [...document.querySelectorAll('[data-testid="people-chips"] button[aria-label$=" 업무"]')].length === 3);
    assert.deepEqual(await names(), ['최매니저', '이직원', '박직원'], '아래 팀 포함');
    assert.equal(await owner.getByTestId('people-more').count(), 0, '3명이면 더 보기 없음');
    await owner.getByText('E2E218 본부장 업무 1').first().waitFor(); // 운영부에 잘못 들어간 업무
    await clean('팀 칩 명단(1366)');
    await owner.screenshot({ path: `${SHOTS}/218-1-team-roster.png` });
    await chips.getByRole('button', { name: '팀 운영팀 E2E218' }).click();
    await owner.waitForFunction(() => [...document.querySelectorAll('[data-testid="people-chips"] button[aria-label$=" 업무"]')].length === 2);
    assert.deepEqual(await names(), ['이직원', '박직원'], '하위 팀만 고르면 그 팀 사람만');
    await chips.getByRole('button', { name: '모든 팀' }).click();

    // ④ 선택 → 부서 옮기기 → 본사
    await owner.getByTestId('select-mode').click();
    const rows = owner.locator('[data-row]').filter({ hasText: 'E2E218 본부장' });
    await rows.first().getByTestId('row-select').click();
    await rows.nth(1).getByTestId('row-select').click();
    await owner.getByTestId('bulk-count').getByText('2건 선택').waitFor();
    const pick = owner.getByTestId('bulk-team');
    assert.ok((await pick.locator('option').allInnerTexts()).some((x) => x.includes('운영팀 E2E218')), '부서·팀 목록');
    await clean('선택 막대 부서 옮기기(1366)');
    await owner.screenshot({ path: `${SHOTS}/218-2-bulk-team.png` });
    await pick.selectOption(HQ);
    await owner.getByText('2건 부서 옮김').first().waitFor();
    assert.deepEqual((await sql`select distinct team_id from tasks where id = any(${tasks}::uuid[])`).map((r) => r.team_id), [HQ]);
    const acts = await sql`select actor_id, changes from activities where entity_type = 'task' and entity_id = any(${tasks}::uuid[]) and changes ? 'teamId'`;
    assert.equal(acts.length, 2, '업무 이력에 남음');
    assert.ok(acts.every((a) => a.actor_id === ctx.ownerId && a.changes.teamId.from === DEPT && a.changes.teamId.to === HQ));
    // 되돌리기 → 운영부로 → 다시 본사로
    await owner.getByRole('button', { name: '되돌리기' }).first().click();
    await owner.getByText('되돌렸습니다').first().waitFor();
    assert.deepEqual((await sql`select distinct team_id from tasks where id = any(${tasks}::uuid[])`).map((r) => r.team_id), [DEPT]);
    assert.equal(Number((await sql`select count(*)::int n from notifications where user_id = ${ctx.managerA.id}`)[0].n), notes0, '부서 옮기기는 알림 없음');
    await owner.getByTestId('select-mode').click();

    // 휴대폰 폭: 팀 칩 명단·선택 막대 겹침 0
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.goto(`${BASE}/tasks?group=none&q=${encodeURIComponent('E2E218 본부장')}`);
    await owner.getByText('E2E218 본부장 업무 2').first().waitFor();
    await owner.getByTestId('team-chips').getByRole('button', { name: '팀 운영부 E2E218' }).click();
    await owner.waitForFunction(() => [...document.querySelectorAll('[data-testid="people-chips"] button[aria-label$=" 업무"]')].length === 1);
    await owner.getByTestId('roster-sub').getByRole('checkbox').check();
    await owner.waitForFunction(() => [...document.querySelectorAll('[data-testid="people-chips"] button[aria-label$=" 업무"]')].length === 3);
    await clean('팀 칩 명단(390)');
    await owner.screenshot({ path: `${SHOTS}/218-3-roster-390.png` });
    await owner.getByTestId('select-mode').click();
    await owner.locator('[data-row]').filter({ hasText: 'E2E218 본부장' }).first().getByTestId('row-select').click();
    await owner.getByTestId('bulk-team').waitFor();
    await clean('선택 막대(390)');
    await owner.screenshot({ path: `${SHOTS}/218-4-bulk-390.png` });
    await owner.getByTestId('select-mode').click();
  } finally {
    await owner.setViewportSize({ width: 1366, height: 900 });
    if (tasks.length) await sql`delete from tasks where id = any(${tasks}::uuid[])`;
    await sql`delete from teams where id = any(${made}::uuid[])`; // 본사 팀이 남으면 뒤 단계 '직원별' 줄이 바뀜
  }
}
