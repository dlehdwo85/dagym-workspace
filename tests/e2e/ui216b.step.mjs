// #216 2단계(데스크톱 12/05 추천안 · 대표 '추천대로') 권한 묶음 — 화면 시험(사람·팀 이름은 시험 자료의 지어낸 이름)
// 1) [권한 묶음] 탭: 안내 · 묶음 없음 안내 · 추천 틀로 새 묶음 → [고치기] 칸 바꾸기 → 미리 보기 '바뀌는 사람 0명'(붙인 팀 없음) → 적용
// 2) 부서·팀에 붙이기: 미리 보기 '바뀌는 사람 1명(전 → 후)' — 적용 전에는 DB 그대로 → 적용 → 칩
// 3) 사람 목록 '묶음' 칩 · 사람 설정 ⑤ 메뉴 권한: 출처 '○○ 묶음에서 받음' → 개인 지정(바로 저장) → '개인 지정 · ○○ 묶음은 보기' → 예외 지우기
// 4) 부서·팀 편집 창 '권한 묶음' 고르기 → 미리 보기·적용(떼기) → 보관
// 1366·390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function ui216b({ owner, ctx, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const [who] = await sql`select id, name from users where tenant = 'default' and role = 'staff' and status = 'active' and name = '이직원' limit 1`;
  assert.ok(who, '시험 회사 직원');
  const TEAM = '묶음시험팀';
  let teamId = null, bundleId = null;
  await sql`delete from menu_user_perms where user_id = ${who.id} and menu = 'team_tasks_all'`;
  try {
    teamId = (await ctx.owner.ok('POST', '/api/teams', { name: TEAM, members: [{ userId: who.id, lead: true }], defaultSpaces: ['work'] })).id;
    const already = (await sql`select count(*)::int n from perm_bundles where tenant = 'default' and not archived`)[0].n;
    await owner.setViewportSize({ width: 1366, height: 900 });

    // ── 1) [권한 묶음] 탭 · 추천 틀로 새 묶음 · 고치기 → 미리 보기(0명) → 적용
    await owner.goto(`${BASE}/admin/users?tab=menus`);
    await owner.getByTestId('bundles').waitFor();
    assert.equal(await owner.getByTestId('tab-menus').innerText().then((s) => s.trim()), '권한 묶음');
    assert.match(await owner.getByTestId('bundles-guide').innerText(), /묶음/);
    await owner.getByTestId('role-defaults-title').waitFor();
    if (!already) await owner.getByTestId('bundle-empty').waitFor();
    await owner.getByTestId('bundle-template').selectOption('staff');
    await owner.getByTestId('bundle-create').click();
    await owner.waitForFunction((n) => document.querySelectorAll('[data-testid="bundle-row"]').length === n + 1, already);
    const [b] = await sql`select id, name, levels from perm_bundles where tenant = 'default' and not archived order by created_at desc limit 1`;
    bundleId = b.id; assert.equal(b.levels.team_tasks_all, 'none', '일반 직원 틀 = 역할 기본(다른 팀 업무 안 보임)');
    const row = owner.locator(`[data-testid="bundle-row"][data-name="${b.name}"]`);
    await row.getByTestId('bundle-edit').click();
    const ed = owner.getByTestId('bundle-editor'); await ed.waitFor();
    for (const g of ['admin', 'work', 'salesmkt']) assert.equal(await ed.locator(`fieldset[data-group="${g}"]`).count(), 1, `묶음 ${g}`);
    await ed.getByTestId('bundle-level-team_tasks_all').selectOption('view');
    await owner.getByTestId('bundle-save').click();
    const pv = owner.getByTestId('bundle-preview'); await pv.waitFor();
    assert.equal(await pv.getAttribute('data-n'), '0', '붙인 팀이 없으면 바뀌는 사람 0');
    await pv.getByTestId('bundle-preview-apply').click();
    await pv.waitFor({ state: 'detached' });
    assert.equal((await sql`select levels->>'team_tasks_all' v from perm_bundles where id = ${bundleId}`)[0].v, 'view');

    // ── 2) 부서·팀에 붙이기: 미리 보기(전 → 후) → 적용
    await row.getByTestId('bundle-attach-team').selectOption(teamId);
    await row.getByTestId('bundle-attach').click();
    await pv.waitFor();
    assert.equal(await pv.getAttribute('data-n'), '1');
    assert.equal((await pv.getByTestId('bundle-preview-count').innerText()).trim(), '바뀌는 사람 1명');
    const one = pv.getByTestId('bundle-preview-person');
    assert.match(await one.innerText(), new RegExp(`${who.name}[\\s\\S]*팀 업무 보기\\(다른 팀 전체\\): 안 보임 → 보기`));
    assert.equal((await sql`select bundle_id from teams where id = ${teamId}`)[0].bundle_id, null, '적용 전에는 그대로');
    await clean('묶음 붙이기 미리 보기 1366');
    await owner.screenshot({ path: `${SHOTS}/216b-bundle-preview.png` });
    await pv.getByTestId('bundle-preview-apply').click();
    await pv.waitFor({ state: 'detached' });
    await row.locator(`[data-testid="bundle-team"][data-team="${TEAM}"]`).waitFor();
    assert.equal((await sql`select bundle_id from teams where id = ${teamId}`)[0].bundle_id, bundleId);
    await clean('권한 묶음 탭 1366');
    await owner.screenshot({ path: `${SHOTS}/216b-bundles.png` });

    // ── 3) 사람 목록 묶음 칩 · 사람 설정 ⑤
    await owner.goto(`${BASE}/admin/users`);
    const urow = () => owner.locator('[data-testid="users"]:not([data-view="left"]) tr').filter({ hasText: who.name }).first();
    await urow().waitFor();
    assert.ok((await urow().getByTestId('user-bundle').allInnerTexts()).some((x) => x.includes(b.name)), '목록 묶음 칩');
    await urow().getByRole('button', { name: '편집' }).click();
    const d = owner.getByRole('dialog', { name: '사람 설정' }); await d.getByTestId('person-sheet').waitFor();
    const sec = d.getByTestId('person-sec-menus'); await sec.getByTestId('person-menus').waitFor();
    await sec.scrollIntoViewIfNeeded();
    assert.match(await sec.getByTestId('person-menus-teams').innerText(), new RegExp(`${TEAM} · 묶음 ${b.name}`));
    const tt = sec.locator('[data-testid="person-menu"][data-menu="team_tasks_all"]');
    assert.deepEqual([await tt.getAttribute('data-level'), await tt.getAttribute('data-source')], ['view', 'bundle']);
    assert.equal((await sec.getByTestId('person-menu-src-team_tasks_all').innerText()).trim(), `${TEAM} 묶음 '${b.name}'에서 받음`);
    assert.equal(await sec.locator('fieldset[data-group="salesmkt"] [data-testid="person-menu"]').count(), 3, '영업·마케팅 세부 줄은 늘 보임');
    // 개인 지정(바로 저장)
    await sec.getByTestId('person-menu-pick-team_tasks_all').selectOption('none');
    await owner.waitForFunction(() => document.querySelector('[data-testid="person-menu"][data-menu="team_tasks_all"]')?.getAttribute('data-source') === 'personal');
    assert.match(await sec.getByTestId('person-menu-src-team_tasks_all').innerText(), new RegExp(`개인 지정\\s*${TEAM} 묶음은 보기`));
    assert.equal((await sql`select level from menu_user_perms where user_id = ${who.id} and menu = 'team_tasks_all'`)[0]?.level, 'none');
    assert.equal(await sec.getByTestId('person-menus').getAttribute('data-personal'), '1');
    await clean('사람 설정 ⑤ 1366');
    await owner.screenshot({ path: `${SHOTS}/216b-person-menus.png` });
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.waitForTimeout(300);
    await sec.scrollIntoViewIfNeeded();
    await clean('사람 설정 ⑤ 390');
    await owner.screenshot({ path: `${SHOTS}/216b-person-menus-390.png` });
    await sec.getByTestId('person-menu-reset-team_tasks_all').click();
    await owner.waitForFunction(() => document.querySelector('[data-testid="person-menu"][data-menu="team_tasks_all"]')?.getAttribute('data-source') === 'bundle');
    assert.equal((await sql`select count(*)::int n from menu_user_perms where user_id = ${who.id} and menu = 'team_tasks_all'`)[0].n, 0, '예외 지움');
    await owner.keyboard.press('Escape');
    await d.waitFor({ state: 'detached' });

    // ── 4) 부서·팀 편집 창: 권한 묶음 떼기(미리 보기·적용) · 390 권한 묶음 탭 · 보관
    await owner.goto(`${BASE}/admin/users?tab=teams`);
    const card = owner.locator(`[data-testid="team-card"][data-name="${TEAM}"]`); await card.waitFor();
    await card.getByRole('button', { name: '편집' }).click();
    const perm = owner.getByTestId('team-perm'); await perm.waitFor();
    const pick = perm.getByTestId('team-bundle-pick');
    await owner.waitForFunction((id) => document.querySelector('[data-testid="team-bundle-pick"]')?.value === id, bundleId);
    await pick.selectOption('');
    await perm.getByTestId('team-bundle-preview').click();
    const pv2 = owner.getByTestId('bundle-preview'); await pv2.waitFor();
    assert.equal(await pv2.getAttribute('data-n'), '1');
    await clean('부서·팀 편집 묶음 미리 보기 390');
    await pv2.getByTestId('bundle-preview-apply').click();
    await pv2.waitFor({ state: 'detached' });
    assert.equal((await sql`select bundle_id from teams where id = ${teamId}`)[0].bundle_id, null, '떼기');
    await owner.keyboard.press('Escape');
    await owner.goto(`${BASE}/admin/users?tab=menus`);
    const row2 = owner.locator(`[data-testid="bundle-row"][data-name="${b.name}"]`); await row2.waitFor();
    await clean('권한 묶음 탭 390');
    await owner.screenshot({ path: `${SHOTS}/216b-bundles-390.png` });
    await row2.getByTestId('bundle-archive').click();
    await pv.waitFor(); assert.equal(await pv.getAttribute('data-n'), '0');
    await pv.getByTestId('bundle-preview-apply').click();
    await row2.waitFor({ state: 'detached' });
    assert.equal((await sql`select archived from perm_bundles where id = ${bundleId}`)[0].archived, true);
    bundleId = null;
  } finally {
    await sql`delete from menu_user_perms where user_id = ${who.id} and menu = 'team_tasks_all'`;
    if (teamId) await ctx.owner.req('DELETE', `/api/teams/${teamId}`, { dropMembers: true });
    if (bundleId) await sql`update perm_bundles set archived = true where id = ${bundleId}`;
    await owner.setViewportSize({ width: 1366, height: 900 });
  }
}
