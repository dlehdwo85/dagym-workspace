// #293(대표 12/12 '앱·웹에서 글자를 치면 한참 뒤에 써진다'): 업무 목록 검색칸·빠른 추가에 글자를 치는 동안
// ① 떠 있는 메신저·AI 버튼 밑 검사(elementsFromPoint)가 한 번도 돌지 않음(1초 주기 검사 없앰 · 입력 중엔 밑 검사 안 함)
// ② 검색칸은 치는 동안 목록을 다시 거르지 않고, 멈춘 뒤 한 번만(주소 q 도 그때) — 결과는 그대로 나옴
// ③ 칸을 벗어나면 버튼 밑 검사가 다시 돎(#290 동작 유지)
// CPU 1/4 에서 한 글자 처리 시간(Event Timing)은 기록만(기계마다 다름) — 운영 측정은 데스크톱
import assert from 'node:assert/strict';

export async function typing293({ owner, ctx, BASE, SHOTS }) {
  const T = 'E2E293 글자 입력 지연';
  await ctx.owner.ok('POST', '/api/tasks', { title: T, assigneeId: ctx.ownerId, orgUnitId: ctx.siteA, approvalRequired: false });
  const vp0 = owner.viewportSize();
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.addInitScript(() => {
    const orig = document.elementsFromPoint.bind(document);
    window.__efp = 0;
    document.elementsFromPoint = (x, y) => { window.__efp++; return orig(x, y); };
    window.__ev = [];
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'keydown' || e.name === 'keypress' || e.name === 'input') window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch {}
  });
  const cdp = await owner.context().newCDPSession(owner);
  try {
    await owner.goto(`${BASE}/tasks?mode=list`);
    await owner.locator('[data-task-id]').first().waitFor({ timeout: 60_000 });
    await owner.locator('[data-dock]').filter({ visible: true }).first().waitFor({ timeout: 10_000 });
    await owner.waitForTimeout(800); // 첫 검사·불러오기 끝
    const search = owner.getByLabel('업무 검색');
    await search.click();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const fetches = [];
    const onReq = (r) => { if (r.url().includes('/api/tasks?') && r.url().includes('q=')) fetches.push(r.url()); };
    owner.on('request', onReq);
    await owner.evaluate(() => { window.__efp = 0; window.__ev.length = 0; });
    await search.pressSequentially('E2E293 글자', { delay: 60 });
    const during = await owner.evaluate(() => ({ efp: window.__efp, ev: window.__ev.slice() }));
    assert.equal(during.efp, 0, `글자를 치는 동안 버튼 밑 검사 0회여야 함: ${during.efp}회`);
    await owner.waitForFunction(() => new URLSearchParams(location.search).get('q') === 'E2E293 글자');
    await owner.locator(`[data-task-id]`).filter({ hasText: T }).first().waitFor();
    await owner.waitForTimeout(800);
    owner.off('request', onReq);
    assert.ok(fetches.length >= 1 && fetches.length <= 2, `치는 동안 목록을 글자마다 다시 받지 않음(멈춘 뒤 한 번): ${fetches.length}번 ${fetches.join(' ')}`);
    const ev = during.ev; const avg = ev.length ? Math.round(ev.reduce((a, b) => a + b, 0) / ev.length) : 0;
    console.log(`    #293 CPU 1/4 검색칸: 16ms 넘는 글자 처리 ${ev.length}번 · 평균 ${avg}ms · 최대 ${Math.round(Math.max(0, ...ev))}ms · 목록 받기 ${fetches.length}번`);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    // ③ 칸을 벗어나면 다시 검사(#290)
    await owner.evaluate(() => { window.__efp = 0; });
    await owner.evaluate(() => document.activeElement?.blur());
    await owner.waitForFunction(() => window.__efp > 0, null, { timeout: 5000 });
    // 빠른 추가(업무 추가 창 제목 칸)도 치는 동안 0회
    await owner.getByTestId('add-task-top').click();
    const title = owner.getByLabel('업무 추가 제목').first();
    await title.waitFor();
    await owner.waitForTimeout(600);
    await title.focus();
    await owner.evaluate(() => { window.__efp = 0; });
    await title.pressSequentially('빠른 추가 글자 시험', { delay: 60 });
    assert.equal(await owner.evaluate(() => window.__efp), 0, '업무 추가 제목을 치는 동안 버튼 밑 검사 0회');
    await owner.keyboard.press('Escape');
    await owner.screenshot({ path: `${SHOTS}/293-typing.png` }).catch(() => {});
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
    await cdp.detach().catch(() => {});
    if (vp0) await owner.setViewportSize(vp0).catch(() => {});
  }
}
