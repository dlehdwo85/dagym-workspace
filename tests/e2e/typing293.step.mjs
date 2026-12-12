// #293(대표 12/12 '앱·웹에서 글자를 치면 한참 뒤에 써진다'): 업무 목록 검색칸·빠른 추가에 글자를 치는 동안
// ① 떠 있는 메신저·AI 버튼 밑 검사(elementsFromPoint)가 한 번도 돌지 않음(1초 주기 검사 없앰 · 입력 중엔 밑 검사 안 함)
// ② 검색칸은 치는 동안 목록을 다시 거르지 않고, 멈춘 뒤 한 번만(주소 q 도 그때) — 결과는 그대로 나옴
// ③ 칸을 벗어나면 버튼 밑 검사가 다시 돎(#290 동작 유지)
// CPU 1/4 에서 한 글자 처리 시간(Event Timing)은 기록만(기계마다 다름) — 운영 측정은 데스크톱
import assert from 'node:assert/strict';

export async function typing293({ owner, ctx, BASE, SHOTS }) {
  const T = 'E2E293 글자 입력 지연';
  const tid = (await ctx.owner.ok('POST', '/api/tasks', { title: T, assigneeId: ctx.ownerId, orgUnitId: ctx.siteA, approvalRequired: false })).id;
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
    // #293 2차(데스크톱 재측정: 업무 등록 창 제목 평균 101ms): 제목 칸만 바로 그리고 창 전체는 뒤따라 — 치는 동안 밑 검사 0회,
    // Enter 로 저장하면 마지막 글자까지 그대로 저장(뒤따라 그리기가 덜 끝났어도)
    await owner.goto(`${BASE}/tasks?mode=list`);
    await owner.getByTestId('create-menu').click();
    await owner.getByRole('menuitem', { name: /^업무/ }).click();
    const dlg = owner.getByRole('dialog', { name: '업무 등록' });
    const qt = dlg.getByLabel('제목');
    await qt.waitFor(); await owner.waitForTimeout(800); await qt.focus();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await owner.evaluate(() => { window.__efp = 0; window.__ev.length = 0; });
    const TT = 'E2E293 등록창 끝글자확인';
    await qt.pressSequentially(TT, { delay: 60 });
    const q2 = await owner.evaluate(() => ({ efp: window.__efp, ev: window.__ev.slice() }));
    await owner.keyboard.press('Enter');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    assert.equal(q2.efp, 0, `업무 등록 제목을 치는 동안 버튼 밑 검사 0회: ${q2.efp}`);
    const a2 = q2.ev.length ? Math.round(q2.ev.reduce((a, b) => a + b, 0) / q2.ev.length) : 0;
    console.log(`    #293 CPU 1/4 업무 등록 제목: 16ms 넘는 글자 처리 ${q2.ev.length}번 · 평균 ${a2}ms · 최대 ${Math.round(Math.max(0, ...q2.ev))}ms`);
    await dlg.waitFor({ state: 'detached' });
    const found = (await ctx.owner.ok('GET', `/api/tasks?q=${encodeURIComponent('E2E293 등록창')}`)).tasks.map((t) => t.title);
    assert.ok(found.includes(TT), `Enter 저장 = 마지막 글자까지: ${JSON.stringify(found)}`);
    // #294 C2(데스크톱 12/12 '내일 3시 견적서 보내기 확인'을 치기 시작할 때 1.9초 멈춤): 한글 + 자동 인식(내일·3시)이 처음 도는 때도 긴 멈춤 없음
    await owner.goto(`${BASE}/tasks?mode=list`); // 저장 뒤 열린 업무 패널 닫기
    await owner.getByTestId('create-menu').click();
    await owner.getByRole('menuitem', { name: /^업무/ }).click();
    const qk = dlg.getByLabel('제목');
    await qk.waitFor(); await owner.waitForTimeout(800); await qk.focus();
    await owner.evaluate(() => { window.__lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(Math.round(e.duration)); }).observe({ type: 'longtask' }); } catch {} });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await owner.evaluate(() => { window.__ev.length = 0; });
    await qk.pressSequentially('내일 3시 견적서 보내기 확인 E2E294', { delay: 60 });
    await owner.waitForTimeout(400);
    const qk2 = await owner.evaluate(() => ({ ev: window.__ev.slice(), lt: window.__lt.slice() }));
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await dlg.getByText(/자동 인식/).first().waitFor({ timeout: 5000 });
    const ak = qk2.ev.length ? Math.round(qk2.ev.reduce((x, y) => x + y, 0) / qk2.ev.length) : 0;
    console.log(`    #294 CPU 1/4 업무 등록 제목(한글·자동 인식): 16ms 넘는 글자 처리 ${qk2.ev.length}번 · 평균 ${ak}ms · 최대 ${Math.round(Math.max(0, ...qk2.ev))}ms · 긴 작업 최대 ${Math.max(0, ...qk2.lt)}ms(${qk2.lt.length}번)`);
    assert.ok(Math.max(0, ...qk2.ev) < 1000, `한글 제목 첫 자동 인식 때 1초 넘는 멈춤 없음: ${qk2.ev.map(Math.round).join(',')}`);
    await qk.press('Enter'); await dlg.waitFor({ state: 'detached' });
    // #293 2차-B(대표 12/12 직원 영상 '설명 글자가 5~7초 뒤에 써짐'): 업무 상세 설명 칸 — 치는 동안 설명 칸만 다시 그림,
    // 멈춘 지 3초 뒤 자동 저장(저장 뒤 목록·상세 다시 받기 없음 = 업무 GET 0~2번), 저장은 실제로 됨, 칸을 벗어나면 남은 글까지 저장
    await owner.goto(`${BASE}/tasks/${tid}`);
    const panel = owner.getByTestId('task-panel');
    await panel.getByTestId('desc-view').waitFor();
    await owner.waitForTimeout(3000); // 첫 '바뀜 표시' 묻기(2.5초)까지 지나감
    await panel.getByTestId('desc-view').click();
    const ta = panel.getByLabel('설명', { exact: true });
    await ta.waitFor();
    const gets = [];
    const onGet = (r) => { if (r.method() === 'GET' && r.url().includes('/api/')) gets.push(new URL(r.url()).pathname); };
    owner.on('request', onGet);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await owner.evaluate(() => { window.__efp = 0; window.__ev.length = 0; });
    const D1 = 'E2E293 설명 칸 글자 지연 시험';
    await ta.pressSequentially(D1, { delay: 60 });
    const d1 = await owner.evaluate(() => ({ efp: window.__efp, ev: window.__ev.slice() }));
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await panel.getByTestId('desc-state').filter({ hasText: '저장됨' }).waitFor({ timeout: 15_000 });
    await owner.waitForTimeout(1500);
    owner.off('request', onGet);
    const taskGets = gets.filter((g) => g.startsWith('/api/tasks'));
    const da = d1.ev.length ? Math.round(d1.ev.reduce((a, b) => a + b, 0) / d1.ev.length) : 0;
    console.log(`    #293 CPU 1/4 설명 칸: 16ms 넘는 글자 처리 ${d1.ev.length}번 · 평균 ${da}ms · 최대 ${Math.round(Math.max(0, ...d1.ev))}ms · 치기~저장 뒤 1.5초 GET ${gets.length}번(업무 ${taskGets.length}번) ${gets.join(' ')}`);
    assert.equal(d1.efp, 0, `설명을 치는 동안 버튼 밑 검사 0회: ${d1.efp}`);
    assert.ok(taskGets.length <= 2, `자동 저장 한 번에 업무 GET 2번 이하: ${taskGets.join(' ')}`);
    assert.equal((await ctx.owner.ok('GET', `/api/tasks/${tid}`)).task.description, D1, '자동 저장이 실제로 저장됨');
    assert.equal(await ta.inputValue(), D1, '저장 뒤에도 칸 글자 그대로(되돌아가지 않음)');
    assert.ok(await ta.evaluate((el) => el === document.activeElement), '저장 뒤에도 커서 그대로');
    // 3초 안에 칸을 벗어나도 남은 글자까지 저장 + 보기 칸에 바로 보임
    await ta.pressSequentially(' 끝', { delay: 30 });
    await owner.evaluate(() => document.activeElement?.blur());
    await panel.getByTestId('desc-view').filter({ hasText: D1 + ' 끝' }).waitFor();
    let sv = '';
    for (let i = 0; i < 20 && sv !== D1 + ' 끝'; i++) { await owner.waitForTimeout(250); sv = (await ctx.owner.ok('GET', `/api/tasks/${tid}`)).task.description; }
    assert.equal(sv, D1 + ' 끝', '칸을 벗어나면 남은 글자까지 저장');
    // 댓글 칸 글자 처리 시간은 기록만
    const ci = panel.getByTestId('comment-input').first();
    await ci.click();
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await owner.evaluate(() => { window.__ev.length = 0; });
    await ci.pressSequentially('E2E293 댓글 칸 시험', { delay: 60 });
    const cev = await owner.evaluate(() => window.__ev.slice());
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const ca = cev.length ? Math.round(cev.reduce((a, b) => a + b, 0) / cev.length) : 0;
    console.log(`    #293 CPU 1/4 댓글 칸: 16ms 넘는 글자 처리 ${cev.length}번 · 평균 ${ca}ms · 최대 ${Math.round(Math.max(0, ...cev))}ms`);
    await ci.fill('');
    // 휴대폰 390·CPU 1/6(데스크톱 추가 요청): 상세가 열린 동안 뒤 목록은 화면에서 빠지고(다시 그리기 멈춤) 설명 칸 글자 처리 기록, 닫으면 목록이 다시 보임
    const mc = await owner.context().browser().newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: await owner.context().storageState() });
    try {
      const m = await mc.newPage();
      await m.addInitScript(() => { window.__ev = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'keydown' || e.name === 'keypress' || e.name === 'input') window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch {} });
      await m.goto(`${BASE}/tasks/${tid}`);
      const mp = m.getByTestId('task-panel');
      await mp.getByTestId('desc-view').waitFor();
      assert.equal(await m.getByTestId('task-list-wrap').isVisible(), false, '휴대폰: 상세가 열린 동안 뒤 목록은 화면에서 빠짐');
      await m.waitForTimeout(3000);
      await mp.getByTestId('desc-view').click();
      const mta = mp.getByLabel('설명', { exact: true });
      await mta.waitFor();
      const mcdp = await mc.newCDPSession(m);
      await mcdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
      await m.evaluate(() => { window.__ev.length = 0; });
      await mta.pressSequentially(' 휴대폰', { delay: 80 });
      const mev = await m.evaluate(() => window.__ev.slice());
      await mcdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      const ma = mev.length ? Math.round(mev.reduce((a, b) => a + b, 0) / mev.length) : 0;
      console.log(`    #293 휴대폰 390·CPU 1/6 설명 칸: 16ms 넘는 글자 처리 ${mev.length}번 · 평균 ${ma}ms · 최대 ${Math.round(Math.max(0, ...mev))}ms`);
      await m.evaluate(() => document.activeElement?.blur());
      await mp.getByTestId('desc-view').filter({ hasText: '휴대폰' }).waitFor();
      await mp.getByRole('button', { name: '패널 닫기' }).click();
      await mp.waitFor({ state: 'detached' });
      await m.locator('[data-task-id]').first().waitFor({ timeout: 10_000 });
      assert.ok(await m.getByTestId('task-list-wrap').isVisible(), '상세를 닫으면 목록이 다시 보임');
    } finally { await mc.close().catch(() => {}); }
    await owner.screenshot({ path: `${SHOTS}/293-typing.png` }).catch(() => {});
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
    await cdp.detach().catch(() => {});
    if (vp0) await owner.setViewportSize(vp0).catch(() => {});
  }
}
