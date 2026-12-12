// 대표 11/26 상시 규칙 '겹침 금지'·'낱말 중간 줄바꿈 금지'(휴대폰 375·412) 자동 검사: 375·412·1024·1880 네 폭 × 주요 화면 전부에서 글자·칩·아이콘 겹침과 칸 밖 넘침을 찾는다(tests/e2e/overlap.mjs)
// 시험 자료: 긴 제목 + 첨부 다섯 가지(HWPX 2·HWP·PDF·XLSX) + 시각 있는 마감 + 댓글 — 대표 갤럭시에서 첨부 칩이 마감 칸 위로 겹쳐 그려진 업무 줄과 같은 모양
// 하나라도 있으면 실패(OVERLAP_REPORT=1 이면 목록만 남기고 통과 — 처음 전수 조사용)
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { findFixedCovers, findOverlaps, findWordBreaks, overlapText } from './overlap.mjs';

const WIDTHS = [375, 412, 1024, 1880];

export async function overlapSweep({ browser, desk, ctx, sql, BASE, SHOTS }) {
  // ── 시험 자료
  const ymd = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() + n * 864e5));
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '[입찰] 2027년 하남시 체육시설 통합 위탁운영 및 시설물 유지관리 용역 제안서 작성·제출 준비(겹침 검사)', orgUnitId: ctx.hq, assigneeId: ctx.ownerId, dueDate: ymd(7), dueTime: '17:00', approvalRequired: false });
  const up = async (name, mime) => {
    const r = await ctx.owner.ok('POST', '/api/attachments', { taskId: t.id, kind: 'file', fileName: name, mimeType: mime, size: 12 });
    await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body: Buffer.from('overlap-test') }); await ctx.owner.ok('POST', `/api/attachments/${r.id}/complete`, {});
  };
  for (const [n, m] of [['과업지시서.hwpx', 'application/haansofthwpx'], ['제안요청서.hwpx', 'application/haansofthwpx'], ['산출내역.hwp', 'application/x-hwp'], ['공고문.pdf', 'application/pdf'], ['단가표.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']]) await up(n, m);
  await ctx.owner.ok('POST', `/api/tasks/${t.id}/comments`, { body: '겹침 검사용 댓글 — 첨부 다섯 개와 긴 제목' }).catch(() => {});
  const [{ platform_admin: wasAdmin }] = await sql`select platform_admin from users where id = ${ctx.ownerId}`;
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`; // 플랫폼 관리 화면도 보려고(끝나면 되돌림)

  const SCREENS = [
    ['홈', '/', 'home-todo'],
    ['업무 목록', '/tasks', null],
    ['업무 보드', '/tasks?view=board', null],
    ['업무 상세', `/tasks/${t.id}?full=1`, null],
    ['캘린더 월', '/calendar?view=dayGridMonth', null],
    ['캘린더 주', '/calendar?view=timeGridWeek', null],
    ['메시지', '/messages', null],
    ['자료실', '/library', null],
    ['결재', '/approvals', null],
    ['보고', '/reports', null],
    ['영업 허브', '/s/sales/hub', null],
    ['영업 공고', '/s/sales/hub?tab=bids&bt=all', null],
    ['마케팅 승인함', '/s/marketing/approvals', null],
    ['설정', '/settings', null],
    ['플랫폼 관리', '/platform', null],
    // #290 대표 12/11: 메신저·AI 버튼 밑에 실행 단추가 깔리던 화면(데스크톱 측정 13곳 중 위에 없는 것) — PC 폭에서 떠 있는 것 검사만
    ['사용자 관리', '/admin/users', null, 'pc'],
    ['리드', '/s/sales/leads', null, 'pc'],
    ['수집 설정', '/s/sales/sources', null, 'pc'],
    ['마케팅 연결 계정', '/s/marketing/connections', null, 'pc'],
    ['연락처', '/contacts', null, 'pc'],
    ['계약 관리', '/contracts', null, 'pc'],
  ];
  const found = [];
  const floats = []; const FLOAT_STRICT = process.env.OVERLAP_FLOAT_STRICT === '1';
  try {
    for (const w of WIDTHS) {
      const mobile = w < 640;
      const c = await browser.newContext({ viewport: { width: w, height: mobile ? 844 : 900 }, ...(mobile ? { isMobile: true, hasTouch: true } : {}), locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', storageState: await desk.storageState() });
      try {
        const p = await c.newPage();
        for (const [name, path, testid, only] of SCREENS) {
          if (only === 'pc' && mobile) continue;
          const r = await p.goto(BASE + path, { waitUntil: 'domcontentloaded' });
          if (!r || r.status() >= 400) continue; // 켜지 않은 공간 등
          if (testid) await p.getByTestId(testid).first().waitFor({ timeout: 20_000 }).catch(() => {});
          await p.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
          await p.waitForTimeout(400);
          const res = only === 'pc' ? { count: 0, issues: [] } : await findOverlaps(p);
          if (w <= 412 && only !== 'pc') { const wb = await findWordBreaks(p); res.count += wb.count; res.issues.push(...wb.issues); } // 휴대폰 폭: 낱말 중간 줄바꿈도
          // #286 대표 12/10: 떠 있는 단추·띠가 누를 것을 가리지 않음 — 맨 위와 맨 아래(끝까지 내린 뒤) 두 곳에서.
          // #290 대표 12/11: 메신저·AI 버튼(data-dock)이 누를 것을 가리면 늘 실패 — 버튼은 밑에 누를 것이 깔리면 작게 접히거나 숨어야 함.
          // 중간(스크롤 도중 멈춘 곳 — 데스크톱 측정에서 가림이 나던 곳)도 본다: 가운데로 내린 뒤 조금 올려(내리는 동안 숨김 풀림) 버튼이 다시 자리 잡을 때까지 기다림.
          // 그 밖의 떠 있는 것(띠·알림 등)은 목록만(OVERLAP_FLOAT_STRICT=1 이면 실패로 셈)
          const fl = { count: 0, issues: [] }; const AT = { top: '맨 위', mid: '중간', end: '맨 아래' };
          for (const at of ['top', 'mid', 'end']) {
            if (at === 'mid') {
              const ok = await p.evaluate(() => { const H = document.documentElement.scrollHeight - innerHeight; if (H < 300) return false; scrollTo(0, Math.round(H / 2)); return true; });
              if (!ok) continue;
              await p.waitForTimeout(250); await p.evaluate(() => scrollBy(0, -12));
            }
            if (at === 'end') await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
            await p.waitForTimeout(at === 'top' ? 700 : 900); // 버튼 모양 다시 계산(멈춘 뒤 0.12초 + 1초마다) + 움직임 0.2초
            const fc = await findFixedCovers(p);
            for (const x of fc.issues) {
              const it = { ...x, type: `${x.type}(${AT[at]})` };
              if (x.dock) { res.count++; res.issues.push({ ...it, type: `메신저·AI 버튼이 가림(${AT[at]})` }); } else { fl.count++; fl.issues.push(it); }
            }
          }
          await p.evaluate(() => window.scrollTo(0, 0));
          if (fl.count) floats.push({ w, name, path, ...fl });
          if (fl.count && FLOAT_STRICT) { res.count += fl.count; res.issues.push(...fl.issues); }
          if (res.count) { found.push({ w, name, path, ...res }); await p.screenshot({ path: `${SHOTS}/overlap-${w}-${name.replace(/\s/g, '_')}.png` }).catch(() => {}); }
        }
      } finally { await c.close(); }
    }
    // #286 검사기 자체 확인: 업무 목록(1024)에 오른쪽 아래 떠 있는 둥근 단추(예전 메신저 단추 자리)를 일부러 얹으면 반드시 가림으로 잡아야 함
    {
      const c = await browser.newContext({ viewport: { width: 1024, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', storageState: await desk.storageState() });
      try {
        const p = await c.newPage(); await p.goto(`${BASE}/tasks`); await p.getByTestId('create-menu').waitFor({ timeout: 20_000 });
        await p.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
        await p.addStyleTag({ content: '[data-testid="msg-dock-open"],[data-testid="ai-dock-open"]{display:none!important}' }); // 실제 떠 있는 단추는 잠시 숨기고
        assert.equal((await findFixedCovers(p)).count, 0, '숨긴 뒤에는 가림 0건');
        // CI 12/10: 전체 실행에서는 업무가 많아 첫 줄이 화면 밖일 수 있음 → 보이는 줄을 화면 가운데로 가져온 뒤 그 자리에 얹음
        const row = p.locator(`[data-task-id="${t.id}"], [data-testid="task-row"]`).filter({ visible: true }).first();
        await row.scrollIntoViewIfNeeded(); await row.evaluate((el) => el.scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
        const box = await row.boundingBox();
        await p.evaluate((b) => { const x = document.createElement('button'); x.textContent = 'FAB'; x.setAttribute('aria-label', '시험용 떠 있는 단추'); Object.assign(x.style, { position: 'fixed', left: `${b.x + b.width - 70}px`, top: `${b.y}px`, width: '48px', height: `${Math.max(24, b.height)}px`, zIndex: 40 }); document.body.appendChild(x); }, box);
        const res = await findFixedCovers(p);
        assert.ok(res.count > 0, '검사기가 일부러 얹은 떠 있는 단추의 가림을 못 잡음');
      } finally { await c.close(); }
    }
    // #290·#294 버튼 자체 확인: 1024 업무 목록에서 메신저·AI 버튼 자리 바로 밑에 보통(떠 있지 않은) 작은 단추를 놓으면 버튼이 숨어 가림 0건(#294: 작게 접는 단계 없음)
    {
      const c = await browser.newContext({ viewport: { width: 1024, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', storageState: await desk.storageState() });
      try {
        const p = await c.newPage(); await p.goto(`${BASE}/tasks`); await p.getByTestId('create-menu').waitFor({ timeout: 20_000 });
        await p.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
        const dock = p.locator('[data-dock]').filter({ visible: true }).first(); await dock.waitFor({ timeout: 10_000 });
        await p.evaluate(() => { const b = document.createElement('button'); b.textContent = '확인'; b.setAttribute('data-testid', 'dock-under-test'); const H = document.documentElement.clientHeight, W = document.documentElement.clientWidth; Object.assign(b.style, { position: 'absolute', left: `${W - 140}px`, top: `${scrollY + H - 70}px`, width: '120px', height: '44px', zIndex: 1 }); document.body.appendChild(b); });
        await p.waitForTimeout(1500);
        const modes = await p.locator('[data-dock]').evaluateAll((els) => els.map((e) => e.getAttribute('data-dock-mode')));
        assert.ok(modes.length && modes.every((m) => m === 'hidden'), `버튼 밑에 단추가 깔렸는데 숨지 않음: ${modes.join(',')}`);
        const fc = await findFixedCovers(p);
        assert.equal(fc.issues.filter((x) => x.dock).length, 0, `메신저·AI 버튼이 단추를 가림: ${overlapText(fc)}`);
        await p.getByTestId('dock-under-test').click({ trial: true }); // 실제로 누를 수 있어야 함(가리면 실패)
      } finally { await c.close(); }
    }
    // 검사기 자체 확인: 업무 목록(412)에서 첨부 칩을 일부러 칸보다 넓게(대표 갤럭시에서 본 모양) → 반드시 겹침으로 잡아야 함
    {
      const c = await browser.newContext({ viewport: { width: 412, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', storageState: await desk.storageState() });
      try {
        const p = await c.newPage(); await p.goto(`${BASE}/tasks`); await p.locator(`[data-task-id="${t.id}"], [data-testid="task-row"]`).first().waitFor({ timeout: 20_000 }).catch(() => {});
        const chip = p.locator('[data-testid="att-chip"]').first(); await chip.waitFor({ timeout: 20_000 });
        // CI 12/10: 업무 줄 칩 칸은 이제 휴대폰에서 '가장 넓은 칩'만큼은 자리를 잡음(min-w-min) → 일부러 예전처럼 0까지 줄게 해야 넘침이 생김
        await p.addStyleTag({ content: 'span:has([data-testid="att-chip"]){min-width:0!important} span:has(> [data-testid="att-chip"]){flex-wrap:nowrap!important} [data-testid="att-chip"]{min-width:300px!important}' }); // 칩이 마감 칸과 같은 줄에서 칸보다 넓을 때
        const res = await findOverlaps(p);
        await p.screenshot({ path: `${SHOTS}/overlap-selftest-412.png` });
        assert.ok(res.issues.some((x) => /att-chip|HWPX/.test(`${x.a} ${x.b}`)), `검사기가 일부러 넓힌 첨부 칩 겹침을 못 잡음: ${overlapText(res) || '0건'}`);
      } finally { await c.close(); }
    }
    // 검사기 자체 확인 ②: 홈(375)에서 낱말 아무 데서나 끊기게 하면(break-all) 인사말 등에서 반드시 잡아야 함
    {
      const c = await browser.newContext({ viewport: { width: 375, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', storageState: await desk.storageState() });
      try {
        const p = await c.newPage(); await p.goto(`${BASE}/`); await p.getByTestId('home-todo').waitFor({ timeout: 20_000 });
        assert.equal((await findWordBreaks(p)).count, 0, '홈 375: 낱말 중간 줄바꿈 0건');
        await p.addStyleTag({ content: 'body,body *{word-break:break-all!important;white-space:normal!important} h1{width:3em!important}' }); // 12/11: 4.5em 은 '안녕하세요,'(5자+쉼표)가 한 줄에 들어가 공백에서만 감김 → 3em 으로 낱말 중간 끊김 보장.  11/29: 11~17시 인사말('안녕하세요, …님')은 짧아 9.5em 이면 안 감김 — 시각과 상관없이 감기게 4.5em
        const res = await findWordBreaks(p);
        // 12/10: 실패 때 까닭을 알 수 있게 인사말 글자·폭·줄 수를 함께 남김
        const why = res.count > 0 ? '' : JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('h1')].map((h) => { const r = h.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(h).lineHeight) || 1; return { t: (h.textContent || '').slice(0, 40), w: Math.round(r.width), h: Math.round(r.height), lines: Math.round(r.height / lh), vis: r.width > 0 && getComputedStyle(h).visibility !== 'hidden' }; })));
        assert.ok(res.count > 0, `검사기가 일부러 낱말 중간에서 끊은 줄을 못 잡음 ${why}`);
      } finally { await c.close(); }
    }
  } finally {
    await sql`update users set platform_admin = ${wasAdmin} where id = ${ctx.ownerId}`;
    if (process.env.OVERLAP_OUT) await writeFile(process.env.OVERLAP_OUT, JSON.stringify({ found, floats }, null, 1)).catch(() => {});
  }
  const total = found.reduce((a, x) => a + x.count, 0);
  if (floats.length) console.log(`[참고] 떠 있는 단추·띠가 가리는 곳 ${floats.length}화면(실패로 세지 않음)\n` + floats.map((x) => `── ${x.w}폭 ${x.name}(${x.count}건)\n${overlapText(x)}`).join('\n'));
  if (total) console.log(found.map((x) => `── ${x.w}폭 ${x.name}(${x.count}건)\n${overlapText(x)}`).join('\n'));
  if (!process.env.OVERLAP_REPORT) assert.equal(total, 0, `겹침·넘침 ${total}건(위 목록)`);
}
