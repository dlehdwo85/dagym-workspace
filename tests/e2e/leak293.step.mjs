// #293 4차(로컬 12/12 최우선): 앱을 오래 쓸수록 글자 입력이 느려지던 문제 — 화면 속도 측정기(PerfBeacon)가
// 다시 그릴 때마다 window·document 에 처리기를 새로 붙이고 떼지 않아 5분 만에 6만 개를 넘었다.
// 업무를 30번 열고 닫은 뒤 ① window·document 처리기 증가 100 아래 ② 화면 요소(DOM 노드) 증가 2배 아래.
// 처리기 수는 브라우저 개발 도구와 같은 방법(DOMDebugger.getEventListeners)으로 센다.
// 검색칸 글자 처리 시간(CPU 1/4)은 처음·30번 뒤를 기록만(기계마다 다름) — 운영 측정은 데스크톱.
import assert from 'node:assert/strict';

async function listeners(cdp) {
  let total = 0; const byType = {};
  for (const expression of ['window', 'document']) {
    const { result } = await cdp.send('Runtime.evaluate', { expression });
    const { listeners: ls } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    total += ls.length;
    for (const l of ls) byType[l.type] = (byType[l.type] || 0) + 1;
    await cdp.send('Runtime.releaseObject', { objectId: result.objectId }).catch(() => {});
  }
  return { total, byType };
}

async function typeTiming(p, cdp) {
  const search = p.getByLabel('업무 검색');
  await search.click();
  await search.fill('');
  await p.evaluate(() => { window.__ev.length = 0; });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await search.pressSequentially('누수 시험', { delay: 60 });
  const ev = await p.evaluate(() => window.__ev.slice());
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await search.fill('');
  await p.evaluate(() => document.activeElement?.blur());
  return { n: ev.length, avg: ev.length ? Math.round(ev.reduce((a, b) => a + b, 0) / ev.length) : 0, max: Math.round(Math.max(0, ...ev)) };
}

export async function leak293({ owner, ctx, BASE, SHOTS }) {
  await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E293 처리기 누수', assigneeId: ctx.ownerId, orgUnitId: ctx.siteA, approvalRequired: false });
  const bc = await owner.context().browser().newContext({ viewport: { width: 1366, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: await owner.context().storageState() });
  try {
    const p = await bc.newPage();
    await p.addInitScript(() => { window.__ev = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'keydown' || e.name === 'keypress' || e.name === 'input') window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch {} });
    const cdp = await bc.newCDPSession(p);
    await p.goto(`${BASE}/tasks?mode=list`);
    const link = p.getByTestId('task-groups').locator('a[data-open-task]').first();
    await link.waitFor({ timeout: 60_000 });
    await p.waitForTimeout(1500); // 첫 불러오기·측정기 준비 끝
    const t0 = await typeTiming(p, cdp);
    const l0 = await listeners(cdp);
    const d0 = await p.evaluate(() => document.getElementsByTagName('*').length);
    for (let i = 0; i < 30; i++) {
      await link.click();
      const panel = p.getByTestId('task-panel');
      await panel.waitFor();
      await panel.getByTestId('desc-view').waitFor();
      await p.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
    }
    await p.waitForTimeout(1500);
    const l1 = await listeners(cdp);
    const d1 = await p.evaluate(() => document.getElementsByTagName('*').length);
    const t1 = await typeTiming(p, cdp);
    const grew = Object.entries(l1.byType).map(([k, v]) => [k, v - (l0.byType[k] || 0)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 6);
    console.log(`    #293 누수: 30번 열고 닫기 — window·document 처리기 ${l0.total} → ${l1.total}(+${l1.total - l0.total}${grew.length ? ' · ' + grew.map(([k, v]) => `${k} +${v}`).join(' ') : ''}) · 화면 요소 ${d0} → ${d1}`);
    console.log(`    #293 누수: CPU 1/4 검색칸 글자 처리 — 처음 평균 ${t0.avg}ms·최대 ${t0.max}ms(${t0.n}번) · 30번 뒤 평균 ${t1.avg}ms·최대 ${t1.max}ms(${t1.n}번)`);
    assert.ok(l1.total - l0.total < 100, `업무 30번 열고 닫은 뒤 window·document 처리기 증가 100 아래: +${l1.total - l0.total} (${JSON.stringify(grew)})`);
    assert.ok(d1 < d0 * 2, `화면 요소 증가 2배 아래: ${d0} → ${d1}`);
    await p.screenshot({ path: `${SHOTS}/293-leak.png` }).catch(() => {});
    await cdp.detach().catch(() => {});
  } finally { await bc.close().catch(() => {}); }
}
