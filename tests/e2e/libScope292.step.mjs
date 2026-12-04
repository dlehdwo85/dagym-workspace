// 292차 #804·#814(대표 10/29 결정) 자료실 보관 범위 → #179(대표 12/04 확정 A)부터는 범위 탭 대신 왼쪽 조직 폴더 나무:
// [내 파일] 뿌리에서 올리면 내 파일로 저장(올릴 곳을 따로 고르지 않음) · 회사 공통 뿌리에는 안 보임 · 다른 사람(직원)에게도 안 보임
import assert from 'node:assert/strict';

export async function libScope292({ owner, ctx, sql, BASE }) {
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(`${BASE}/library?space=work`);
  const roots = owner.getByTestId('library-roots'); await roots.waitFor({ timeout: 20_000 });
  const on = (k) => roots.locator(`[data-root="${k}"]`).and(owner.locator('[aria-current="true"]'));
  await roots.locator('[data-root="mine"]').click();
  await on('mine').waitFor();
  assert.equal((await owner.getByTestId('library-path-root').innerText()).trim(), '내 파일');
  await owner.locator('[data-testid="library-content"][aria-busy="false"]').waitFor({ timeout: 20_000 });
  const file = [{ name: 'E2E 개인 메모.txt', mimeType: 'text/plain', buffer: Buffer.from('나만 보는 메모') }];
  const row = owner.locator('li[data-file]').filter({ hasText: 'E2E 개인 메모' });
  await owner.getByTestId('library-file').setInputFiles(file);
  if (!(await row.first().waitFor({ timeout: 10_000 }).then(() => true).catch(() => false))) await owner.getByTestId('library-file').setInputFiles(file);
  await row.first().waitFor();
  if (sql) assert.equal((await sql`select scope from library_files where title = 'E2E 개인 메모' and deleted_at is null order by created_at desc limit 1`)[0].scope, 'mine', '내 파일 뿌리에서 올리면 내 파일');
  await roots.locator('[data-root="company"]').click();
  await on('company').waitFor();
  await owner.locator('li[data-file]').filter({ hasText: 'E2E 개인 메모' }).waitFor({ state: 'detached' });
  const staff = await ctx.staffA.client.ok('GET', '/api/library?space=work');
  assert.ok(!staff.files.some((f) => f.title.includes('E2E 개인 메모')), '직원 목록에도 없음');
}
