// #189 대표 12/04 확정 — 주요 자료 보관함(만든 사람만 + 한 명씩 초대):
// ① PC 조직 폴더 나무 아래 '보관함' 묶음 → [새 보관함] → 보관함 화면 '올라갈 곳: 보관함 ○○' → 올리기 → [사람 관리] 한 명 넣기·내려받기 막기
// ② 초대받은 직원(휴대폰): 맨 위 고르기 '보관함' → 파일 열기 = 미리보기만(내려받기 단추 없음)
// ③ 대표: 직원이 만든 보관함은 '내용을 볼 수 없는 보관함' 줄(이름·관리자·사람 수·열람 기록, 파일 이름 없음) · 주소로 직접 열면 기본 자료실로
// ④ 자료실 검색에 보관함 파일 없음 ⑤ 1366·390 글자·칸 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function vault1204({ owner, staff, ctx, sql, BASE, SHOTS }) {
  const NAME = 'E2E보관 인사 기록';
  const FILE = 'E2E보관 연봉 계약';
  let V = null, SV = null;
  const noOverlap = async (pg) => { const ov = await findOverlaps(pg); assert.equal(ov.issues.length, 0, overlapText(ov)); };
  try {
    // ① 대표(PC): 나무 아래 보관함 묶음 → 새 보관함
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/library?root=company`);
    const nav = owner.getByTestId('vault-nav'); await nav.waitFor({ timeout: 20_000 });
    assert.ok(await owner.getByTestId('library-roots').getByTestId('vault-nav').isVisible(), '조직 폴더 나무 안에 보관함 묶음');
    await nav.getByTestId('vault-new').click();
    await owner.getByTestId('vault-new-name').fill(NAME);
    await noOverlap(owner);
    await owner.getByTestId('vault-new-save').click();
    const view = owner.getByTestId('vault-view'); await view.waitFor({ timeout: 20_000 });
    V = await view.getAttribute('data-vault-id');
    assert.match(owner.url(), new RegExp(`vault=${V}`), '주소에 보관함');
    assert.equal((await owner.getByTestId('vault-name').innerText()).trim(), NAME);
    assert.match(await owner.getByTestId('vault-meta').innerText(), /관리자만 봄/);
    assert.equal((await owner.getByTestId('library-dest').innerText()).replace(/\s+/g, ' ').trim(), `올라갈 곳: 보관함 ${NAME}`);
    assert.match(await owner.getByTestId('library-root-note').innerText(), /초대받은 사람만 봅니다/);
    await nav.locator(`[data-vault="${V}"][aria-current="true"]`).waitFor();
    assert.equal(await owner.getByTestId('library-upload').count(), 0, '자료실 [올리기] 대신 보관함 [올리기]');
    assert.equal(await owner.getByTestId('library-tree').count(), 0, '보관함 안에서는 폴더 나무 없음');
    await owner.getByTestId('vault-empty').waitFor();

    // 올리기
    await owner.getByTestId('vault-file-input').setInputFiles([{ name: `${FILE}.txt`, mimeType: 'text/plain', buffer: Buffer.from('연봉 계약 본문 미리보기 확인용') }]);
    const fileRow = owner.getByTestId('vault-files').locator('li[data-vault-file]').filter({ hasText: FILE });
    await fileRow.waitFor({ timeout: 20_000 });
    const [vf] = await sql`select id, storage_key from library_vault_files where vault_id = ${V} and deleted_at is null`;
    assert.match(vf.storage_key, /\/v-/);
    assert.equal((await sql`select count(*)::int n from library_files where title = ${FILE}`)[0].n, 0, '자료실 표에는 안 들어감');

    // [사람 관리]: 직원 한 명 넣기 → 내려받기 막기
    await owner.getByTestId('vault-people-open').click();
    const ppl = owner.getByTestId('vault-people'); await ppl.waitFor();
    assert.equal(await ppl.locator('[data-member]').count(), 1);
    await owner.getByTestId('vault-member-pick').selectOption(ctx.staffA.id);
    await owner.getByTestId('vault-member-add').click();
    await ppl.locator(`[data-member="${ctx.staffA.id}"]`).waitFor();
    const tg = owner.getByTestId('vault-download-toggle');
    assert.equal(await tg.getAttribute('aria-checked'), 'true', '기본은 내려받기 허용');
    await tg.click();
    await owner.locator('[data-testid="vault-download-toggle"][aria-checked="false"]').waitFor();
    await owner.getByTestId('vault-log-open').click();
    await owner.getByTestId('vault-log').locator('[data-log="library.vault_member_add"]').waitFor();
    await noOverlap(owner);
    await owner.screenshot({ path: `${SHOTS}/189-vault-people.png` });
    await owner.keyboard.press('Escape');
    await ppl.waitFor({ state: 'detached' });
    await owner.getByTestId('vault-meta').filter({ hasText: '볼 사람 2명' }).filter({ hasText: '내려받기 막음' }).waitFor();
    await noOverlap(owner);
    await owner.screenshot({ path: `${SHOTS}/189-vault-1366.png` });

    // ④ 자료실 검색에 보관함 파일 없음
    await owner.goto(`${BASE}/library?root=company`);
    await owner.getByLabel('자료 검색').fill('E2E보관');
    await owner.locator('[data-testid="library-content"][aria-busy="false"]').waitFor({ timeout: 20_000 });
    await owner.waitForTimeout(600);
    assert.equal(await owner.locator('li[data-file]').filter({ hasText: FILE }).count(), 0, '자료실 검색에 없음');
    await owner.getByLabel('자료 검색').fill('');

    // ② 초대받은 직원(휴대폰): 맨 위 고르기 → 보관함 → 미리보기만
    await staff.goto(`${BASE}/library`);
    const pick = staff.getByTestId('library-root-pick'); await pick.waitFor({ timeout: 20_000 });
    await staff.waitForFunction((v) => !!document.querySelector(`[data-testid="library-root-pick"] option[value="vault:${v}"]`), V, { timeout: 20_000 });
    assert.equal(await pick.locator('optgroup[label="보관함"]').count(), 1);
    await pick.selectOption(`vault:${V}`);
    const sv = staff.getByTestId('vault-view'); await sv.waitFor({ timeout: 20_000 });
    assert.equal(await staff.getByTestId('vault-people-open').count(), 0, '볼 사람은 사람 관리 없음');
    assert.equal(await staff.getByTestId('vault-upload').count(), 0, '볼 사람은 올리기 없음');
    const srow = staff.getByTestId('vault-files').locator('li[data-vault-file]').filter({ hasText: FILE }); await srow.waitFor();
    assert.equal(await srow.getByTestId('vault-file-download').count(), 0, '내려받기 막힘 — 단추 없음');
    await noOverlap(staff);
    assert.ok(await staff.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390 가로 넘침 없음');
    await staff.screenshot({ path: `${SHOTS}/189-vault-390.png` });
    await srow.getByTestId('vault-file-open').click();
    const viewer = staff.getByTestId('vault-viewer'); await viewer.waitFor();
    await staff.getByTestId('vault-preview-only').waitFor();
    assert.equal(await staff.getByTestId('vault-viewer-download').count(), 0);
    await staff.getByTestId('vault-viewer-text').getByText('미리보기 확인용', { exact: false }).waitFor({ timeout: 20_000 });
    assert.equal(await staff.getByTestId('vault-viewer-manage').count(), 0, '볼 사람은 파일 관리 없음');
    await noOverlap(staff);
    await staff.screenshot({ path: `${SHOTS}/189-vault-viewer-390.png` });
    await staff.getByTestId('vault-viewer-back').click();
    await viewer.waitFor({ state: 'detached' });
    assert.ok((await sql`select count(*)::int n from audit_logs where action = 'library.vault_open' and target_id = ${V} and actor_id = ${ctx.staffA.id}`)[0].n >= 1, '미리보기 열람 기록');

    // ③ 대표: 직원이 만든 보관함 = 내용을 볼 수 없는 보관함 줄
    SV = (await ctx.staffA.client.ok('POST', '/api/library/vaults', { name: 'E2E보관 직원 개인' })).id;
    const sf = await ctx.staffA.client.ok('POST', `/api/library/vaults/${SV}/files`, { fileName: 'E2E보관 숨김 파일.txt', mimeType: 'text/plain', size: 5 });
    await fetch(BASE + sf.upload.url, { method: 'PUT', headers: sf.upload.headers, body: Buffer.from('hello') });
    await ctx.staffA.client.ok('POST', `/api/library/vaults/${SV}/files/${sf.id}/complete`, {});
    await owner.goto(`${BASE}/library?root=company`);
    const locked = owner.getByTestId('vault-locked').locator(`[data-vault-locked="${SV}"]`); await locked.waitFor({ timeout: 20_000 });
    assert.match((await locked.innerText()).replace(/\s+/g, ' '), /E2E보관 직원 개인 관리자 이직원 · 1명/);
    await locked.click();
    const info = owner.getByTestId('vault-locked-info'); await info.waitFor();
    await info.getByTestId('vault-log').locator('[data-log="library.vault_upload"]').waitFor();
    assert.ok(!(await info.innerText()).includes('숨김 파일'), '파일 이름 없음');
    assert.equal(await owner.getByTestId('vault-takeover').count(), 0, '관리자가 일하는 동안 넘겨받기 없음');
    await noOverlap(owner);
    await owner.screenshot({ path: `${SHOTS}/189-vault-locked.png` });
    await owner.keyboard.press('Escape');
    await info.waitFor({ state: 'detached' });
    // 주소로 직접 열면 — 서버 404, 화면은 기본 자료실로(#244: 기억한 뿌리 없으면 내 부서 · 시험 창은 예전 단계처럼 회사 전체를 기억)
    await owner.goto(`${BASE}/library?vault=${SV}`);
    await owner.getByText('볼 수 없거나 없어진 보관함입니다').first().waitFor({ timeout: 20_000 });
    await owner.getByTestId('library-roots').locator('[data-root][aria-current="true"]').waitFor();
    assert.equal(await owner.getByTestId('vault-view').count(), 0);
  } finally {
    for (const pg of [owner, staff]) await pg.evaluate(() => { try { localStorage.removeItem('wos_lib_root'); } catch { /* */ } }).catch(() => {});
    if (V) await ctx.owner.req('DELETE', `/api/library/vaults/${V}`);
    if (SV) await ctx.staffA.client.req('DELETE', `/api/library/vaults/${SV}`);
  }
}
