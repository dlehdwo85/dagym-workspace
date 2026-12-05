// #230(데스크톱 12/05) 자료실 '광고 참고' 여러 장 한 번에: 회사 공통에서 사진 2장 + 글 파일 1개 고르기 → 묶음 줄 [광고 참고로 표시](사진만 보냄) → 줄에 #광고참고
// → 다시 골라 [광고 참고 빼기] → 표시 빠짐 · 글 파일만 고르면 단추 없음 · 직원(자료 정리 없음)은 단추 없음 · 휴대폰(390) 넘침 없음
// #231: 얼굴이 나온 사진을 함께 고르면 그 사진은 빼고 표시하고, 알림에 '1장은 뺐습니다(얼굴 · 동의 확인 1장)'
import assert from 'node:assert/strict';

export async function libraryAdRef230({ owner, staff, ctx, sql, BASE, SHOTS }) {
  const ins = (title, mime) => sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, security)
    values ('default', 'work', '', ${title}, ${title + (mime === 'text/plain' ? '.txt' : '.jpg')}, ${mime}, 1200, ${ctx.ownerId}, 'ready', 'upload', 'company', 'internal') returning id`;
  const tagsOf = async (id) => (await sql`select tags from library_files where id = ${id}`)[0].tags;
  const fresh = (p) => p.locator('[data-testid="library-content"][aria-busy="false"]').waitFor({ timeout: 20_000 });
  const [a] = await ins('E2E광고참고 로비', 'image/jpeg');
  const [b] = await ins('E2E광고참고 전경', 'image/png');
  const [t] = await ins('E2E광고참고 안내문', 'text/plain');
  const [fc] = await ins('E2E광고참고 안내 데스크', 'image/jpeg');
  await sql`update library_files set vision = ${sql.json({ kind: 'photo', faces: true, people: 1 })} where id = ${fc.id}`;
  // 단추는 마케팅 공간을 쓰는 회사에만 — 이 단계만 따로 돌려도 되게 켜고, 끝나면 원래대로
  const [ten] = await sql`select spaces from tenants where id = 'default'`;
  const spaces0 = ten?.spaces ?? null;
  if (!(spaces0 ?? []).includes('marketing')) await sql`update tenants set spaces = ${[...new Set([...(spaces0 ?? []), 'marketing'])]} where id = 'default'`;
  try {
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/library?root=company`); await fresh(owner);
    const bulk = owner.getByTestId('library-bulk');
    // 글 파일만 고르면 단추 없음
    await owner.getByLabel('E2E광고참고 안내문 선택').check();
    await bulk.waitFor();
    assert.equal(await bulk.getByTestId('library-bulk-adref').count(), 0, '사진이 아니면 단추 없음');
    await owner.getByLabel('E2E광고참고 로비 선택').check();
    await owner.getByLabel('E2E광고참고 전경 선택').check();
    await owner.getByLabel('E2E광고참고 안내 데스크 선택').check();
    await bulk.getByTestId('library-bulk-adref').waitFor();
    assert.equal(await bulk.getByTestId('library-bulk-adref-off').count(), 0, '표시된 사진이 없으면 [빼기] 없음');
    await owner.screenshot({ path: `${SHOTS}/230-library-adref-bulk.png` });
    await bulk.getByTestId('library-bulk-adref').click();
    await owner.getByText('2장을 광고 참고로 표시했습니다 · 사진이 아닌 자료 1개는 건너뜀').first().waitFor(); // #231 보완 2) 화면에서 거른 글 파일 수
    await owner.getByText('1장은 뺐습니다(얼굴 · 동의 확인 1장)').first().waitFor(); // #231 빠진 장수를 까닭별로
    assert.ok((await tagsOf(a.id)).includes('광고참고')); assert.ok((await tagsOf(b.id)).includes('광고참고'));
    assert.ok(!(await tagsOf(t.id)).includes('광고참고'), '글 파일은 보내지 않음');
    assert.ok(!(await tagsOf(fc.id)).includes('광고참고'), '#231 얼굴 사진은 빼고 표시');
    await bulk.waitFor({ state: 'detached' }); await fresh(owner);
    await owner.locator(`[data-file="${a.id}"]`).getByText('#광고참고').waitFor();

    // 다시 골라 빼기 — 휴대폰 폭에서
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.getByLabel('E2E광고참고 로비 선택').check();
    await owner.getByLabel('E2E광고참고 전경 선택').check();
    await bulk.getByTestId('library-bulk-adref-off').waitFor();
    assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 1, '휴대폰 폭 넘침 없음');
    await bulk.getByTestId('library-bulk-adref-off').click();
    await owner.getByText('2장의 광고 참고 표시를 뺐습니다').first().waitFor();
    assert.ok(!(await tagsOf(a.id)).includes('광고참고')); assert.ok(!(await tagsOf(b.id)).includes('광고참고'));
    await owner.setViewportSize({ width: 1366, height: 900 });

    // 직원(자료 정리 없음): 골라도 단추 없음
    await staff.goto(`${BASE}/library?root=company`); await fresh(staff);
    await staff.getByLabel('E2E광고참고 로비 선택').check();
    const sb = staff.getByTestId('library-bulk'); await sb.waitFor();
    assert.equal(await sb.getByTestId('library-bulk-adref').count(), 0, '직원은 단추 없음');
    await sb.getByLabel('선택 해제').click();
  } finally {
    await sql`update tenants set spaces = ${spaces0} where id = 'default'`;
    await sql`delete from library_files where id = any(${[a.id, b.id, t.id, fc.id]}::uuid[])`;
  }
}
