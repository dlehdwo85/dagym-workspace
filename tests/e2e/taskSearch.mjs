// #293: 업무 검색칸은 0.2초 묶어 목록을 거름 → 시험은 검색어가 주소(q)에 들어간 뒤(= 목록을 거르기 시작한 뒤) 다음 동작
export async function taskSearch(page, text) {
  await page.getByLabel('업무 검색').fill(text);
  await page.waitForFunction((t) => (new URLSearchParams(location.search).get('q') ?? '') === t, text, { timeout: 3000 }).catch(() => page.waitForTimeout(400));
}
