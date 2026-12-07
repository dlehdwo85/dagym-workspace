// #191 (12/04 데스크톱 요청): 자료실 폴더 통째로 부서·팀으로 옮기기 — 미리보기(자료 수·보는 사람 전→후) → [옮기기] → 옮겨 간 뿌리·폴더로 이동 → [되돌리기]
// + 데스크톱 12/04 요청 '올라갈 곳 = 나무 이름': 조직 폴더 나무에서 고른 뿌리 이름과 '올라갈 곳' 글자가 같은지(뿌리마다·폴더 안에서)
// 직원은 단추 없음 · 1366/390 글자·칸 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function libraryFolderMove({ owner, staff, ctx, sql, BASE, SHOTS }) {
  const mk = async (b) => (await ctx.owner.ok('POST', '/api/teams', { members: [], ...b })).id;
  const dept = await mk({ name: 'E2E옮김운영부', kind: 'dept' });
  const team = await mk({ name: 'E2E옮김1팀', kind: 'team', parentId: dept, isolated: false, members: [{ userId: ctx.staffA.id, lead: true }] });
  const ins = (title, folder) => sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope)
    values ('default', 'work', ${folder}, ${title}, ${title + '.txt'}, 'text/plain', 1200, ${ctx.ownerId}, 'ready', 'upload', 'company') returning id`;
  const fresh = (p) => p.locator('[data-testid="library-content"][aria-busy="false"]').waitFor({ timeout: 20_000 });
  const dest = async (p) => (await p.getByTestId('library-dest').innerText()).replace(/\s+/g, ' ').trim().replace(/ · 보는 사람: .*$/, ''); // #244 '보는 사람'은 libraryRoots 에서
  const FOLDER = 'E2E옮김폴더';
  try {
    const [a] = await ins('E2E옮김 운영 규정', FOLDER);
    const [b] = await ins('E2E옮김 하위 양식', `${FOLDER}/하위`);

    // ① '올라갈 곳 = 나무 이름' — 뿌리마다 나무에 보이는 이름 그대로
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/library?root=company`);
    const roots = owner.getByTestId('library-roots'); await roots.waitFor({ timeout: 20_000 });
    const rootBtn = (k) => roots.locator(`[data-root="${k}"]`);
    for (const k of ['company', `team:${dept}`, `team:${team}`, 'mine']) {
      await rootBtn(k).click();
      await rootBtn(k).and(owner.locator('[aria-current="true"]')).waitFor();
      await fresh(owner);
      const name = (await rootBtn(k).locator('span').first().innerText()).trim();
      assert.equal(await dest(owner), `올라갈 곳: ${name}`, `${k}: 올라갈 곳 = 나무 이름`);
    }
    await rootBtn('company').click(); await fresh(owner);
    await owner.locator(`[data-testid="library-tree"] [data-folder="${FOLDER}"]`).click();
    await fresh(owner);
    assert.equal(await dest(owner), `올라갈 곳: 회사 전체 / ${FOLDER}`, '폴더 안 = 나무 이름 / 폴더');

    // ② [부서·팀으로 옮기기] → 옮길 곳 → 미리보기(바꾸지 않음)
    await owner.getByTestId('folder-move-open').click();
    const dlg = owner.getByTestId('folder-move'); await dlg.waitFor();
    await owner.getByTestId('folder-move-to').selectOption(`team:${team}`);
    const pv = owner.locator(`[data-testid="folder-move-preview"]`);
    await pv.waitFor({ timeout: 20_000 });
    await owner.waitForFunction(() => document.querySelector('[data-testid="folder-move-preview"]')?.textContent?.includes('E2E옮김1팀'));
    assert.equal(await pv.getAttribute('data-files'), '2');
    assert.match(await owner.getByTestId('folder-move-people').innerText(), /보는 사람: 지금 \d+명 → 옮긴 뒤 \d+명/);
    assert.match(await pv.innerText(), /하위 폴더 1개/);
    assert.equal((await sql`select scope from library_files where id = ${a.id}`)[0].scope, 'company', '미리보기는 바꾸지 않음');
    const ov1 = await findOverlaps(owner); assert.equal(ov1.issues.length, 0, overlapText(ov1));
    await owner.screenshot({ path: `${SHOTS}/191-folder-move-preview-1366.png` });

    // ③ [옮기기] → 옮겨 간 뿌리·같은 폴더로 이동, 올라갈 곳도 따라감 → [되돌리기]
    await owner.getByTestId('folder-move-apply').click();
    await owner.getByTestId('folder-move-done').waitFor({ timeout: 20_000 });
    await rootBtn(`team:${team}`).and(owner.locator('[aria-current="true"]')).waitFor();
    await fresh(owner);
    assert.equal(await dest(owner), `올라갈 곳: E2E옮김1팀 / ${FOLDER}`);
    await owner.locator('li[data-file]').filter({ hasText: 'E2E옮김 운영 규정' }).waitFor();
    const moved = await sql`select scope, team_id from library_files where id = any(${[a.id, b.id]}::uuid[])`;
    assert.ok(moved.every((r) => r.scope === 'team' && r.team_id === team));
    await owner.screenshot({ path: `${SHOTS}/191-folder-moved-1366.png` });
    await owner.getByTestId('folder-move-undo').click();
    await owner.getByText(/되돌렸습니다 — 2개/).first().waitFor();
    const back = await sql`select scope, team_id from library_files where id = any(${[a.id, b.id]}::uuid[])`;
    assert.ok(back.every((r) => r.scope === 'company' && !r.team_id), '되돌리면 회사 공통으로');

    // ④ 휴대폰: 직원은 단추 없음 · 대표 창 390 겹침 0
    await staff.goto(`${BASE}/library?root=company`);
    await fresh(staff);
    await staff.locator(`[data-folder="${FOLDER}"]:visible`).first().click();
    await fresh(staff);
    assert.equal(await staff.getByTestId('folder-move-open').count(), 0, '직원은 폴더 통째로 옮기기 단추 없음');
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.goto(`${BASE}/library?root=company`);
    await fresh(owner);
    await owner.locator(`[data-folder="${FOLDER}"]:visible`).first().click();
    await fresh(owner);
    await owner.getByTestId('folder-move-open').click();
    await owner.getByTestId('folder-move-preview').waitFor({ timeout: 20_000 });
    const ov2 = await findOverlaps(owner); assert.equal(ov2.issues.length, 0, overlapText(ov2));
    await owner.screenshot({ path: `${SHOTS}/191-folder-move-390.png` });
    await owner.keyboard.press('Escape');
  } finally {
    await owner.setViewportSize({ width: 1366, height: 900 }).catch(() => {});
    for (const pg of [owner, staff]) await pg.evaluate(() => { try { localStorage.removeItem('wos_lib_root'); } catch { /* */ } }).catch(() => {});
    await sql`update library_files set deleted_at = now() where tenant = 'default' and title like 'E2E옮김%' and deleted_at is null`;
    await sql`delete from library_folders where tenant = 'default' and (path = ${FOLDER} or path like ${FOLDER + '/%'})`;
    await sql`delete from library_scope_folders where team_id = any(${[dept, team]}::uuid[])`;
    for (const id of [team, dept]) await ctx.owner.req('DELETE', `/api/teams/${id}`, { dropMembers: true });
  }
}
