// #249(데스크톱 12/08 15:20) 대표 "자료실에서 자료를 검색할 때 연관되지 않은게 나올 때가 많습니다":
// ① 검색 중 기본 = 관련도(제목 > 태그 > 폴더 > 설명 > 본문) ② 줄마다 '어디서 찾음' ③ 본문에만 있는 자료는 아래 '본문에서 찾은 자료 N건'(접힘)
// ④ 검색어를 지우면 원래 정렬 그대로 ⑤ 1440·390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function libSearch249({ browser, ctx, sql, BASE, SHOTS, login }) {
  const F = 'E2E검색249';
  const W = '물빛점검표'; // 다른 시험 자료와 겹치지 않는 낱말
  const rows = [ // [제목, 태그, 설명, 본문, 며칠 전]
    ['가 본문만 1', [], null, `회의 내용 가운데 ${W} 이야기가 한 줄`, 0],
    ['나 본문만 2', [], null, `부록: ${W} 사본`, 1],
    [`다 ${W} 원본`, [], null, null, 5],
    ['라 태그만', [W], null, null, 6],
    ['마 설명만', [], `${W} 보관용`, null, 7],
    ['바 상관없음', [], null, '다른 내용', 0],
  ];
  await sql`delete from library_files where tenant = 'default' and folder = ${F}`;
  for (const [title, tags, desc, body, ago] of rows) {
    const at = new Date(Date.now() - ago * 86400e3).toISOString();
    await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, tags, description, text_content, created_at, updated_at)
      values ('default', 'work', ${F}, ${title}, ${title + '.pdf'}, 'application/pdf', 1000, ${ctx.ownerId}, 'ready', 'upload', 'company', ${tags}, ${desc}, ${body}, ${at}, ${at})`;
  }
  const fresh = (p) => p.locator('[data-testid="library-content"][aria-busy="false"]').waitFor({ timeout: 20_000 });
  const names = async (p) => { await fresh(p); return p.getByTestId('library-list').locator('li[data-file]').evaluateAll((els) => els.map((e) => e.querySelector('.font-medium')?.firstElementChild?.textContent?.trim() ?? '')); };
  const row = (p, t) => p.getByTestId('library-list').locator('li[data-file]').filter({ hasText: t });

  const pc = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const p = await login(pc, 'ceo@dagym.test', 'owner-pass-1234');
    await p.evaluate(() => { try { localStorage.setItem('wos_lib_sort', 'name:asc'); localStorage.setItem('wos_lib_view', 'list'); } catch { /* */ } });
    await p.goto(`${BASE}/library?folder=${encodeURIComponent(F)}`);
    await p.getByTestId('library-list').locator('li[data-file]').first().waitFor({ timeout: 20_000 });
    assert.deepEqual(await names(p), ['가 본문만 1', '나 본문만 2', `다 ${W} 원본`, '라 태그만', '마 설명만', '바 상관없음'], '검색 전 = 이름 순');

    // ① 관련도: 제목 → 태그 → 설명, 본문만은 접힌 묶음
    await p.getByLabel('자료 검색').fill(W);
    await p.getByTestId('lib-body-group').waitFor();
    assert.equal(await p.getByTestId('lib-sort').inputValue(), 'rel', '검색 중 기본 정렬 = 관련도');
    assert.deepEqual(await names(p), [`다 ${W} 원본`, '라 태그만', '마 설명만'], '본문만 자료는 접혀 있음');
    // ② 어디서 찾았는지
    assert.equal(await row(p, `다 ${W} 원본`).getByTestId('lib-match-in').innerText(), '제목에서 찾음');
    assert.equal(await row(p, '라 태그만').getByTestId('lib-match-in').innerText(), '태그에서 찾음');
    assert.equal(await row(p, '마 설명만').getByTestId('lib-match-in').innerText(), '설명에서 찾음');
    // ③ 본문 묶음 펼치기 — 최근 것 먼저, 본문 한 줄 함께
    const bar = p.getByTestId('lib-body-group');
    assert.match(await bar.innerText(), /본문에서 찾은 자료 2건/);
    assert.equal(await bar.getAttribute('aria-expanded'), 'false');
    await bar.click();
    assert.deepEqual(await names(p), [`다 ${W} 원본`, '라 태그만', '마 설명만', '가 본문만 1', '나 본문만 2']);
    assert.equal(await row(p, '가 본문만 1').getByTestId('lib-match-in').innerText(), '본문에서 찾음');
    assert.match(await row(p, '가 본문만 1').getByTestId('lib-snippet').innerText(), new RegExp(W));
    assert.equal(await row(p, `다 ${W} 원본`).getByTestId('lib-snippet').count(), 0, '제목에서 찾은 자료는 본문 줄 없음');
    const ov = await findOverlaps(p); assert.equal(ov.issues.length, 0, overlapText(ov));
    await p.screenshot({ path: `${SHOTS}/249-library-search.png` });
    // 검색 중 열 머리로 다른 정렬 → 묶음 없이 그 정렬
    await p.getByTestId('lib-sort-updated').click();
    assert.equal((await names(p))[0], '가 본문만 1', '검색 중 수정한 날짜 순');
    assert.equal(await p.getByTestId('lib-body-group').count(), 0);

    // ④ 검색어 지우면 원래 정렬(이름 순) 그대로
    await p.getByLabel('자료 검색').fill('');
    await row(p, '바 상관없음').waitFor();
    assert.deepEqual(await names(p), ['가 본문만 1', '나 본문만 2', `다 ${W} 원본`, '라 태그만', '마 설명만', '바 상관없음']);
    assert.equal(await p.getByTestId('lib-sort').inputValue(), 'name:asc');
  } finally { await pc.close(); }

  // ⑤ 휴대폰 폭
  const mc = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', isMobile: true, hasTouch: true });
  try {
    const m = await login(mc, 'ceo@dagym.test', 'owner-pass-1234');
    await m.evaluate(() => { try { localStorage.setItem('wos_lib_view', 'list'); } catch { /* */ } });
    await m.goto(`${BASE}/library?folder=${encodeURIComponent(F)}`);
    await m.getByLabel('자료 검색').fill(W);
    await m.getByTestId('lib-body-group').waitFor({ timeout: 20_000 });
    await m.getByTestId('lib-body-group').click();
    await row(m, '가 본문만 1').getByTestId('lib-snippet').waitFor();
    const ov = await findOverlaps(m); assert.equal(ov.issues.length, 0, overlapText(ov));
    await m.screenshot({ path: `${SHOTS}/249-library-search-390.png` });
  } finally { await mc.close(); }
  await sql`delete from library_files where tenant = 'default' and folder = ${F}`;
}
