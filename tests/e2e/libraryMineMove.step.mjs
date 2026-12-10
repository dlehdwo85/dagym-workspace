// #287 (대표 12/10 "내 파일에서 본사파일로 파일을 옮기려고 할 때 방법이 보이지 않습니다") 화면 시험 — 직원 휴대폰(390)
// ① 내 파일 자료 줄에 보이는 [옮기기] 단추(연필 안에 숨기지 않음) ② 여러 개 골라 묶음 줄 [본사·부서·팀으로 옮기기]
// → 받는 곳(내가 올릴 수 있는 곳만)·넣을 폴더 고르기 → 미리보기(보는 사람) → [옮기기] → [되돌리기] → 내 파일 원래 폴더로
// ③ 고치기 창 칸 이름 '보관 위치(옮기기)' · 390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function libraryMineMove287({ staff, ctx, sql, BASE, SHOTS }) {
  const mk = async (b) => (await ctx.owner.ok('POST', '/api/teams', { members: [], ...b })).id;
  const [hq0] = await sql`select id from teams where tenant = 'default' and kind = 'hq' and not archived`;
  const hq = hq0?.id ?? await mk({ name: 'E2E본사287', kind: 'hq' });
  const dept = await mk({ name: 'E2E내파일받는부', kind: 'dept', parentId: hq, members: [{ userId: ctx.staffA.id, lead: true }] });
  const FOLDER = 'E2E내자료287';
  const ins = (title) => sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, security)
    values ('default', 'work', ${FOLDER}, ${title}, ${title + '.txt'}, 'text/plain', 1200, ${ctx.staffA.id}, 'ready', 'upload', 'mine', 'internal') returning id`;
  const fresh = (p) => p.locator('[data-testid="library-content"][aria-busy="false"]').waitFor({ timeout: 20_000 });
  const pvReady = (p, files) => p.waitForFunction((n) => { const e = document.querySelector('[data-testid="folder-move-preview"]'); return e && e.getAttribute('aria-busy') === 'false' && (n === null || e.getAttribute('data-files') === n); }, files, { timeout: 20_000 });
  const at = async (id) => (await sql`select scope, team_id, folder, security from library_files where id = ${id}`)[0];
  try {
    const [a] = await ins('E2E내파일 견적');
    const [b] = await ins('E2E내파일 메모');
    await staff.goto(`${BASE}/library?root=mine&folder=${encodeURIComponent(FOLDER)}`); await fresh(staff); // 휴대폰은 폴더 나무가 숨어 있어 주소로 바로
    assert.equal(await staff.getByTestId('library-root-pick').inputValue(), 'mine', '내 파일 뿌리');

    // ① 자료 줄에 보이는 [옮기기] 단추
    const rowA = staff.locator('li[data-file]').filter({ hasText: 'E2E내파일 견적' });
    await rowA.getByTestId('library-row-move-out').waitFor();
    assert.equal(await rowA.getByTestId('library-row-move-out').getAttribute('aria-label'), 'E2E내파일 견적 본사·부서·팀으로 옮기기');
    const ov0 = await findOverlaps(staff); assert.equal(ov0.issues.length, 0, overlapText(ov0));
    await staff.screenshot({ path: `${SHOTS}/287-mine-row-390.png` });
    await rowA.getByTestId('library-row-move-out').click();
    const dlg1 = staff.locator('[data-testid="folder-move"][data-mode="ids"]'); await dlg1.waitFor();
    assert.match(await staff.getByRole('dialog').last().innerText(), /내 파일 1개를 본사·부서·팀으로/, '창 제목');
    await staff.keyboard.press('Escape'); await dlg1.waitFor({ state: 'detached' });

    // ② 여러 개 골라 [본사·부서·팀으로 옮기기]
    await staff.getByLabel('E2E내파일 견적 선택').first().check();
    await staff.getByLabel('E2E내파일 메모 선택').first().check();
    await staff.getByTestId('library-bulk-mine-move').click();
    const dlg = staff.locator('[data-testid="folder-move"][data-mode="ids"]'); await dlg.waitFor();
    const opts = await staff.getByTestId('folder-move-to').locator('option').evaluateAll((os) => os.map((o) => o.value));
    assert.ok(opts.includes(`team:${dept}`), `받는 곳에 내 부서 ${JSON.stringify(opts)}`);
    assert.ok(!opts.includes('mine'), '내 파일은 받는 곳이 아님');
    await staff.getByTestId('folder-move-to').selectOption(`team:${dept}`);
    await staff.getByTestId('folder-move-to-folder').selectOption('');
    await pvReady(staff, '2');
    assert.match(await staff.getByTestId('folder-move-preview').innerText(), /E2E내파일받는부/);
    const ov1 = await findOverlaps(staff); assert.equal(ov1.issues.length, 0, overlapText(ov1));
    await staff.screenshot({ path: `${SHOTS}/287-mine-move-390.png` });
    assert.equal((await at(a.id)).scope, 'mine', '미리보기는 바꾸지 않음');
    await staff.getByTestId('folder-move-apply').click();
    await staff.getByTestId('folder-move-done').waitFor({ timeout: 20_000 });
    assert.deepEqual(await at(a.id), { scope: 'team', team_id: dept, folder: '', security: 'internal' });
    assert.deepEqual(await at(b.id), { scope: 'team', team_id: dept, folder: '', security: 'internal' });
    await staff.getByTestId('folder-move-undo').click();
    await staff.getByText(/되돌렸습니다 — 2개/).first().waitFor();
    assert.deepEqual(await at(a.id), { scope: 'mine', team_id: null, folder: FOLDER, security: 'internal' });

    // ③ 고치기 창 칸 이름
    await fresh(staff);
    await staff.locator('li[data-file]').filter({ hasText: 'E2E내파일 견적' }).getByLabel('E2E내파일 견적 고치기').click();
    assert.equal(await staff.getByTestId('library-edit-scope').getAttribute('aria-label'), '보관 위치(옮기기)');
    await staff.keyboard.press('Escape');
  } finally {
    await staff.evaluate(() => { try { localStorage.removeItem('wos_lib_root'); } catch { /* */ } }).catch(() => {});
    await sql`update library_files set deleted_at = now() where tenant = 'default' and title like 'E2E내파일%' and deleted_at is null`;
    await ctx.owner.req('DELETE', `/api/teams/${dept}`, { dropMembers: true });
    if (!hq0) { await sql`update teams set kind = 'dept' where id = ${hq}`; await ctx.owner.req('DELETE', `/api/teams/${hq}`, { dropMembers: true }); }
  }
}
