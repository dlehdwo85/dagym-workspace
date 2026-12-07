// #197 (대표 12/04 "회사 공통 → 본사 파일로 전환") · #194 · ③ 화면 시험
// ① 회사 공통 맨 위 [회사 공통 전체 옮기기] → 기본 옮길 곳 = 본사 → 하위 폴더별 수·[모두 끄기]·하나만 켜기 → 미리보기(기밀 후보 수) → [옮기기]
//    → 본사 뿌리: 폴더 카드 '후보 n'·안내 띠·자료 줄 '기밀 후보' → [기밀로 정하기] → [표시 모두 지우기] → [되돌리기]
// ② 하위 폴더 '…' 메뉴 → 부서·팀으로 옮기기(하위 폴더별 수·폴더 바로 안 자료) ③ 휴대폰(390) 여러 개 골라 [다른 부서·팀으로] → 옮기기 → 되돌리기
// 직원은 단추·메뉴 없음 · 1366/390 글자·칸 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function libraryHqMove1204({ owner, staff, ctx, sql, BASE, SHOTS }) {
  const mk = async (b) => (await ctx.owner.ok('POST', '/api/teams', { members: [], ...b })).id;
  const [hq0] = await sql`select id from teams where tenant = 'default' and kind = 'hq' and not archived`;
  const hq = hq0?.id ?? await mk({ name: 'E2E본사', kind: 'hq' });
  const dept = await mk({ name: 'E2E본사옮김부', kind: 'dept', parentId: hq, members: [{ userId: ctx.staffA.id, lead: true }] });
  const FOLDER = 'E2E본사옮김';
  const ins = (title, folder) => sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, security)
    values ('default', 'work', ${folder}, ${title}, ${title + '.txt'}, 'text/plain', 1200, ${ctx.ownerId}, 'ready', 'upload', 'company', 'internal') returning id`;
  const fresh = (p) => p.locator('[data-testid="library-content"][aria-busy="false"]').waitFor({ timeout: 20_000 });
  const pvReady = (p, files) => p.waitForFunction((n) => { const e = document.querySelector('[data-testid="folder-move-preview"]'); return e && e.getAttribute('aria-busy') === 'false' && (n === null || e.getAttribute('data-files') === n); }, files, { timeout: 20_000 });
  const scopeOf = async (id) => (await sql`select scope, team_id, security, conf_candidate is not null as cand from library_files where id = ${id}`)[0];
  try {
    const [a] = await ins('E2E본사 규정', FOLDER);
    const [b] = await ins('E2E본사 양식', `${FOLDER}/하위`);
    const [c] = await ins('E2E본사 낱개', '');

    // 직원: 단추·메뉴 없음
    await staff.goto(`${BASE}/library?root=company`); await fresh(staff);
    assert.equal(await staff.getByTestId('whole-move-open').count(), 0, '직원은 전체 옮기기 단추 없음');
    assert.equal(await staff.getByTestId('subfolder-menu').count(), 0, '직원은 하위 폴더 … 메뉴 없음');

    // ① 회사 공통 맨 위 → [회사 공통 전체 옮기기]
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/library?root=company`);
    const roots = owner.getByTestId('library-roots'); await roots.waitFor({ timeout: 20_000 });
    const rootBtn = (k) => roots.locator(`[data-root="${k}"]`);
    await rootBtn('company').click(); await fresh(owner);
    await owner.getByTestId('whole-move-open').click();
    const dlg = owner.locator('[data-testid="folder-move"][data-mode="whole"]'); await dlg.waitFor();
    assert.equal(await owner.getByTestId('folder-move-to').inputValue(), `team:${hq}`, '기본 옮길 곳 = 본사');
    await owner.getByTestId('folder-move-parts').waitFor({ timeout: 20_000 }); await pvReady(owner, null);
    await owner.getByTestId('folder-move-parts-all').click(); // 모두 끄기
    await pvReady(owner, '0');
    await dlg.locator(`[data-testid="folder-move-part"][data-path="${FOLDER}"]`).check();
    await pvReady(owner, '2');
    const pv = owner.getByTestId('folder-move-preview');
    assert.equal(await pv.getAttribute('data-cand'), '2', '기밀 후보 표시 2개 예고');
    assert.match(await owner.getByTestId('folder-move-cand').innerText(), /기밀 후보.*등급은 바꾸지 않으니/);
    assert.equal((await scopeOf(a.id)).scope, 'company', '미리보기는 바꾸지 않음');
    const ov1 = await findOverlaps(owner); assert.equal(ov1.issues.length, 0, overlapText(ov1));
    await owner.screenshot({ path: `${SHOTS}/197-whole-move-preview-1366.png` });
    await owner.getByTestId('folder-move-apply').click();
    await owner.getByTestId('folder-move-done').waitFor({ timeout: 30_000 });
    assert.match(await owner.getByTestId('folder-move-done').innerText(), /회사 전체 전체를 .*옮겼습니다 — 자료 2개 · 기밀 후보 표시 2개/);
    await rootBtn(`team:${hq}`).and(owner.locator('[aria-current="true"]')).waitFor();
    await fresh(owner);
    assert.deepEqual(await scopeOf(a.id), { scope: 'team', team_id: hq, security: 'internal', cand: true });
    assert.equal((await scopeOf(c.id)).scope, 'company', '끈 낱개 자료는 그대로');
    // 본사 뿌리: 안내 띠 · 폴더 카드 '후보 2'
    const bar = owner.getByTestId('conf-cand-bar'); await bar.waitFor();
    assert.ok(Number(await bar.getAttribute('data-n')) >= 2);
    const card = owner.locator(`[data-testid="library-subfolders"] li`, { has: owner.locator(`[data-folder="${FOLDER}"]`) });
    assert.match(await card.getByTestId('conf-cand-folder').innerText(), /후보 2/);
    const ov2 = await findOverlaps(owner); assert.equal(ov2.issues.length, 0, overlapText(ov2));
    await owner.screenshot({ path: `${SHOTS}/197-hq-cand-1366.png` });
    // 폴더 안: 자료 줄 '기밀 후보' → [기밀로 정하기] → 그 자료만 표시 사라짐
    await card.locator(`[data-folder="${FOLDER}"]`).click(); await fresh(owner);
    const rowA = owner.locator('li[data-file]').filter({ hasText: 'E2E본사 규정' });
    await rowA.getByTestId('conf-cand').waitFor();
    await rowA.getByTestId('conf-cand-set').click();
    await owner.getByText('기밀로 정했습니다').first().waitFor();
    await owner.waitForFunction(() => ![...document.querySelectorAll('li[data-file]')].some((li) => li.textContent.includes('E2E본사 규정') && li.querySelector('[data-testid="conf-cand"]')));
    assert.deepEqual(await scopeOf(a.id), { scope: 'team', team_id: hq, security: 'confidential', cand: false });
    // [표시 모두 지우기] (확인 창 → 확인)
    owner.once('dialog', (d) => d.accept());
    await owner.getByTestId('conf-cand-clear').click();
    await owner.getByText(/'기밀 후보' 표시를 지웠습니다/).first().waitFor();
    assert.equal((await scopeOf(b.id)).cand, false);
    await owner.getByTestId('conf-cand-bar').waitFor({ state: 'detached' });
    // [되돌리기] → 회사 공통으로
    await owner.getByTestId('folder-move-undo').click();
    await owner.getByText(/되돌렸습니다 — 2개/).first().waitFor();
    assert.equal((await scopeOf(a.id)).scope, 'company'); assert.equal((await scopeOf(b.id)).scope, 'company');

    // ② 하위 폴더 '…' 메뉴 → 부서·팀으로 옮기기(하위 폴더별 수 · 폴더 바로 안 자료)
    await rootBtn('company').click(); await fresh(owner);
    const card2 = owner.locator(`[data-testid="library-subfolders"] li`, { has: owner.locator(`[data-folder="${FOLDER}"]`) });
    await card2.getByTestId('subfolder-menu').click();
    await owner.getByTestId('subfolder-move').click();
    await owner.locator('[data-testid="folder-move"][data-mode="folder"]').waitFor();
    await pvReady(owner, '2');
    const parts = owner.getByTestId('folder-move-parts');
    assert.match(await parts.innerText(), /이 폴더 바로 안 자료\s*1개/);
    assert.match(await parts.innerText(), /하위\s*1개/);
    const ov3 = await findOverlaps(owner); assert.equal(ov3.issues.length, 0, overlapText(ov3));
    await owner.screenshot({ path: `${SHOTS}/194-subfolder-move-1366.png` });
    await owner.keyboard.press('Escape');

    // ③ 휴대폰(390): 여러 개 골라 [다른 부서·팀으로] → 옮기기 → 되돌리기 · 전체 옮기기 창 겹침 0
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.goto(`${BASE}/library?root=company`); await fresh(owner);
    await owner.getByLabel('E2E본사 낱개 선택').first().check();
    await owner.getByTestId('library-bulk-root-move').click();
    await owner.locator('[data-testid="folder-move"][data-mode="ids"]').waitFor();
    await owner.getByTestId('folder-move-to').selectOption(`team:${dept}`);
    await owner.waitForFunction(() => document.querySelector('[data-testid="folder-move-preview"]')?.textContent?.includes('E2E본사옮김부'));
    await pvReady(owner, '1');
    const ov4 = await findOverlaps(owner); assert.equal(ov4.issues.length, 0, overlapText(ov4));
    await owner.screenshot({ path: `${SHOTS}/197-ids-move-390.png` });
    await owner.getByTestId('folder-move-apply').click();
    await owner.getByTestId('folder-move-done').waitFor({ timeout: 20_000 });
    assert.deepEqual(await scopeOf(c.id), { scope: 'team', team_id: dept, security: 'internal', cand: false });
    await owner.getByTestId('folder-move-undo').click();
    await owner.getByText(/되돌렸습니다 — 1개/).first().waitFor();
    assert.equal((await scopeOf(c.id)).scope, 'company');
    await owner.getByTestId('whole-move-open').click();
    await owner.getByTestId('folder-move-parts').waitFor({ timeout: 20_000 }); await pvReady(owner, null);
    const ov5 = await findOverlaps(owner); assert.equal(ov5.issues.length, 0, overlapText(ov5));
    await owner.screenshot({ path: `${SHOTS}/197-whole-move-390.png` });
    await owner.keyboard.press('Escape');
  } finally {
    await owner.setViewportSize({ width: 1366, height: 900 }).catch(() => {});
    for (const pg of [owner, staff]) await pg.evaluate(() => { try { localStorage.removeItem('wos_lib_root'); } catch { /* */ } }).catch(() => {});
    await sql`update library_files set deleted_at = now(), conf_candidate = null where tenant = 'default' and title like 'E2E본사%' and deleted_at is null`;
    await sql`delete from library_folders where tenant = 'default' and (path = ${FOLDER} or path like ${FOLDER + '/%'})`;
    await sql`delete from library_scope_folders where team_id = any(${[dept, hq]}::uuid[]) and (path = ${FOLDER} or path like ${FOLDER + '/%'})`;
    await ctx.owner.req('DELETE', `/api/teams/${dept}`, { dropMembers: true });
    if (!hq0) { await sql`update teams set kind = 'dept' where id = ${hq}`; await ctx.owner.req('DELETE', `/api/teams/${hq}`, { dropMembers: true }); } // 본사는 API 로 못 지움 — 이 시험이 만든 것만 종류를 바꿔 지움
  }
}
