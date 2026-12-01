// 12/01 대표 "자료실 문서 정리할 때 필터도 — 컴퓨터에서 정리하듯 이름·수정한 날짜·유형 등등":
// ① 열 머리(이름·수정한 날짜·유형·크기·올린 사람) 눌러 정렬 · 한 번 더 누르면 반대 ② 유형(여러 개)·수정한 날짜·올린 사람·크기 필터 · 개수 · [필터 지우기]
// ③ 하위 폴더 포함 ④ 1440·390 겹침 0(대표 11/26 상시 규칙)
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function libFilter1201({ browser, ctx, sql, BASE, SHOTS, login }) {
  const F = 'E2E정리1201';
  const staffId = ctx.staffA.id;
  const day = (n) => new Date(Date.now() - n * 86400e3).toISOString();
  const rows = [ // [제목, 파일 이름, 형식, 크기, 며칠 전 수정, 올린 사람, 폴더]
    ['가 견적서 2', '견적서2.pdf', 'application/pdf', 2_400_000, 0, ctx.ownerId, F],
    ['가 견적서 10', '견적서10.pdf', 'application/pdf', 300_000, 3, ctx.ownerId, F],
    ['나 매출표', '매출.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 40_000, 40, staffId, F],
    ['다 현장 사진', '현장.jpg', 'image/jpeg', 15_000_000, 400, staffId, F],
    ['라 계약서', '계약서.hwp', 'application/x-hwp', 120_000, 800, ctx.ownerId, F],
    ['마 하위 도면', '도면.dwg', 'application/octet-stream', 5_000_000, 1, ctx.ownerId, `${F}/하위`],
  ];
  await sql`delete from library_files where tenant = 'default' and (folder = ${F} or folder like ${F + '/%'})`;
  for (const [title, name, mime, size, ago, by, folder] of rows) {
    await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, created_at, updated_at)
      values ('default', 'work', ${folder}, ${title}, ${name}, ${mime}, ${size}, ${by}, 'ready', 'upload', 'company', ${day(ago)}, ${day(ago)})`;
  }
  // 12/01 '500개 넘어도': 필터·정렬·폴더를 바꾸면 서버에서 다시 받음 — 새 결과가 온 뒤(aria-busy=false)에 읽기
  const fresh = (p) => p.locator('[data-testid="library-content"][aria-busy="false"]').waitFor({ timeout: 20_000 });
  // 줄마다 제목 칸(이름 줄의 첫 요소)만 — 꼬리표(등급·팀·AI 정리)는 빼고
  const names = async (p) => { await fresh(p); return p.getByTestId('library-list').locator('li[data-file]').evaluateAll((els) => els.map((e) => e.querySelector('.font-medium')?.firstElementChild?.textContent?.trim() ?? '')); };
  const [{ name: staffName }] = await sql`select name from users where id = ${staffId}`;

  const pc = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const p = await login(pc, 'ceo@dagym.test', 'owner-pass-1234');
    await p.evaluate(() => { try { localStorage.setItem('wos_lib_sort', 'name:asc'); localStorage.setItem('wos_lib_view', 'list'); } catch { /* */ } });
    await p.goto(`${BASE}/library?folder=${encodeURIComponent(F)}`);
    await p.getByTestId('lib-sort-header').waitFor({ timeout: 20_000 });
    await p.getByTestId('library-list').locator('li[data-file]').first().waitFor();
    // ① 이름 순(숫자는 크기대로: 견적서 2 < 견적서 10) · 열 = 수정한 날짜·유형·크기·올린 사람
    assert.deepEqual(await names(p), ['가 견적서 2', '가 견적서 10', '나 매출표', '다 현장 사진', '라 계약서']);
    const first = p.getByTestId('library-list').locator('li[data-file]').first();
    assert.match(await first.getByTestId('lib-col-date').innerText(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    assert.equal(await first.getByTestId('lib-col-type').innerText(), 'PDF');
    assert.equal(await first.getByTestId('lib-col-owner').innerText(), (await sql`select name from users where id = ${ctx.ownerId}`)[0].name);
    await p.getByTestId('lib-sort-size').click();
    assert.equal((await names(p))[0], '다 현장 사진', '크기 = 큰 순');
    await p.getByTestId('lib-sort-size').click();
    assert.equal((await names(p))[0], '나 매출표', '한 번 더 = 작은 순');
    assert.equal(await p.getByTestId('lib-sort-size').getAttribute('aria-sort'), 'ascending');
    await p.getByTestId('lib-sort-updated').click();
    assert.equal((await names(p))[0], '가 견적서 2', '수정한 날짜 = 최근 순');
    assert.equal(await p.getByTestId('lib-sort').inputValue(), 'updated:desc', '정렬 고르기 칸도 같은 값');
    // ② 유형: PDF + 한글
    await p.getByTestId('lib-filter-kind').click();
    const kindMenu = p.getByTestId('lib-filter-kind-menu');
    assert.match(await kindMenu.innerText(), /PDF\s*2/);
    await kindMenu.locator('input[data-kind="pdf"]').check();
    await kindMenu.locator('input[data-kind="hwp"]').check();
    await p.keyboard.press('Escape');
    assert.deepEqual((await names(p)).sort(), ['가 견적서 10', '가 견적서 2', '라 계약서'].sort());
    assert.match(await p.getByTestId('lib-filter-kind').innerText(), /유형: PDF 외 1/);
    await fresh(p); assert.equal(await p.getByTestId('lib-filter-count').innerText(), '3개');
    // 수정한 날짜 = 이번 주가 아닌 '작년' 같은 구간과 겹치면 줄어듦 → 날짜 직접 고르기
    await p.getByTestId('lib-filter-date').click();
    await p.getByTestId('lib-filter-date-menu').locator('input[data-date="custom"]').check();
    const from = new Date(Date.now() - 10 * 86400e3).toISOString().slice(0, 10);
    await p.getByTestId('lib-filter-from').fill(from);
    await p.keyboard.press('Escape');
    assert.deepEqual((await names(p)).sort(), ['가 견적서 10', '가 견적서 2'].sort(), 'PDF·한글 중 최근 10일 안');
    await p.screenshot({ path: `${SHOTS}/1201-library-filter-1440.png` });
    let ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
    // [필터 지우기]
    await p.getByTestId('lib-filter-clear').click();
    assert.equal((await names(p)).length, 5);
    // ③ 올린 사람 = 직원만 · 하위 폴더 포함
    await p.getByTestId('lib-filter-owner').click();
    await p.getByTestId('lib-filter-owner-menu').locator('label').filter({ hasText: staffName }).locator('input').check();
    await p.keyboard.press('Escape');
    assert.deepEqual((await names(p)).sort(), ['나 매출표', '다 현장 사진'].sort(), '직원이 올린 것만');
    await p.getByTestId('lib-filter-clear').click();
    await p.getByTestId('lib-filter-sub').locator('input').check();
    assert.ok((await names(p)).includes('마 하위 도면'), '하위 폴더 자료도');
    const sub = p.getByTestId('library-list').locator('li[data-file]').filter({ hasText: '마 하위 도면' });
    assert.equal(await sub.getByTestId('lib-col-type').innerText(), 'DWG 파일', '모르는 형식은 확장자');
    // 크기: 아주 큼(100MB 이상) → 없음 → 빈 목록에 [필터 지우기]
    await p.getByTestId('lib-filter-size').click();
    await p.getByTestId('lib-filter-size-menu').locator('input[data-size="xl"]').check();
    await p.keyboard.press('Escape');
    await fresh(p); await p.getByTestId('lib-empty-clear').waitFor();
    await p.getByTestId('lib-empty-clear').click();
    assert.equal((await names(p)).length, 6);

    // ⑤ 12/01 '500개 넘어도 되게': 230개 폴더 — 처음 200개 + [30개 더 보기] · 필터는 230개 전체에서(화면에 안 받은 것 포함)
    const B = 'E2E대량1201';
    await sql`delete from library_files where tenant = 'default' and folder = ${B}`;
    await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, created_at, updated_at)
      select 'default', 'work', ${B}, '대량 ' || i, '대량' || i || case when i % 10 = 0 then '.pdf' else '.txt' end, case when i % 10 = 0 then 'application/pdf' else 'text/plain' end,
        100 + i, ${ctx.ownerId}, 'ready', 'upload', 'company', now() - make_interval(mins => i), now() - make_interval(mins => i) from generate_series(1, 230) i`;
    await p.evaluate(() => { try { localStorage.setItem('wos_lib_sort', 'name:asc'); } catch { /* */ } }); // 앞에서 '수정한 날짜'로 바꿔 둔 정렬을 이름 순으로
    await p.goto(`${BASE}/library?folder=${encodeURIComponent(B)}`);
    await p.getByTestId('lib-sort-header').waitFor({ timeout: 20_000 });
    let got = await names(p);
    assert.equal(got.length, 200); assert.deepEqual(got.slice(0, 3), ['대량 1', '대량 2', '대량 3']); assert.equal(got[9], '대량 10', '숫자 크기대로');
    assert.match(await p.getByTestId('lib-more-bar').innerText(), /230개 중 200개/);
    await p.getByTestId('lib-more').click();
    got = await names(p);
    assert.equal(got.length, 230); assert.equal(got.at(-1), '대량 230');
    assert.equal(await p.getByTestId('lib-more-bar').count(), 0, '다 받으면 더 보기 없음');
    await p.getByTestId('lib-sort-name').click(); // 이름 반대로 → 처음 200개부터 다시
    got = await names(p);
    assert.equal(got.length, 200); assert.equal(got[0], '대량 230');
    await p.getByTestId('lib-filter-kind').click();
    assert.match(await p.getByTestId('lib-filter-kind-menu').innerText(), /PDF\s*23/, '유형 개수 = 폴더 전체(230개) 기준');
    await p.getByTestId('lib-filter-kind-menu').locator('input[data-kind="pdf"]').check();
    await p.keyboard.press('Escape');
    got = await names(p);
    assert.equal(got.length, 23); assert.equal(got[0], '대량 230'); assert.equal(got.at(-1), '대량 10');
    await sql`delete from library_files where tenant = 'default' and folder = ${B}`;
  } finally { await pc.close(); }

  // ④ 휴대폰 390: 필터 줄이 한 화면 안에 줄바꿈 · 고르기는 아래 시트 · 겹침 0
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const p = await login(phone, 'ceo@dagym.test', 'owner-pass-1234');
    await p.goto(`${BASE}/library?folder=${encodeURIComponent(F)}`);
    await p.getByTestId('lib-filter-bar').waitFor({ timeout: 20_000 });
    await p.getByTestId('library-list').locator('li[data-file]').first().waitFor();
    assert.equal(await p.getByTestId('lib-sort-header').isVisible(), false, '좁은 화면은 열 머리 대신 정렬 고르기');
    const bar = await p.getByTestId('lib-filter-bar').boundingBox();
    assert.ok(bar && bar.x >= 0 && bar.x + bar.width <= 390 + 1, `필터 줄이 화면 안 ${JSON.stringify(bar)}`);
    await p.getByTestId('lib-filter-kind').click();
    await p.locator('[data-sheet]').waitFor();
    await p.getByTestId('lib-filter-kind-menu').locator('input[data-kind="sheet"]').check();
    await p.getByTestId('sheet-done').click();
    assert.deepEqual(await names(p), ['나 매출표']);
    await p.screenshot({ path: `${SHOTS}/1201-library-filter-390.png` });
    const ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
  } finally { await phone.close(); }
  await sql`delete from library_files where tenant = 'default' and (folder = ${F} or folder like ${F + '/%'})`;
}
