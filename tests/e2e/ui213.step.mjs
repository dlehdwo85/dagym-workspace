// #213(데스크톱 12/05 · 대표 '휴대폰에서 상단 글자 배치가 잘려 있음') 1)~3) — 화면 시험(사람 이름은 지어낸 이름)
// 1) 관리 › 사용자 관리 탭(#216 부터 4개): 휴대폰(360·412)은 2×2 격자로 한눈에 · 글자 줄바꿈 없음 · PC 는 한 줄
// 2) 칩·탭 줄 공통 규칙(chip-row): 칩 글자 줄바꿈 없음 · 넘칠 때만 가장자리 흐림(처음 = 오른쪽만, 끝까지 밀면 왼쪽만)
// 3) 사용자 표: 휴대폰(390)은 카드(줄마다 이름 한 줄·권한·상태 한 줄), 단추는 ⋯ → 아래 목록 · PC 는 표 그대로
// 작은 문제(#211): 계정 삭제 직후 삭제 확인 주소를 다시 불러 404 가 나던 것 — 다시 부르지 않음
// 화면 360/390/412/1366 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function ui213({ owner, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const email = 'del213@e2e-213.test';
  await sql`delete from users where email = ${email}`;
  try {
    // ── 1) 사용자 관리 탭
    const tabsInfo = () => owner.getByTestId('users-tabs').evaluate((box) => {
      const tabs = [...box.querySelectorAll('[role="tab"]')];
      return {
        display: getComputedStyle(box).display,
        rows: new Set(tabs.map((t) => Math.round(t.getBoundingClientRect().top))).size,
        n: tabs.length,
        wrapped: tabs.filter((t) => t.scrollWidth > t.clientWidth + 1 || t.getBoundingClientRect().height > 40).map((t) => t.textContent),
        outside: tabs.filter((t) => { const r = t.getBoundingClientRect(); return r.left < 0 || r.right > window.innerWidth; }).map((t) => t.textContent),
      };
    });
    for (const w of [360, 412]) {
      await owner.setViewportSize({ width: w, height: 800 });
      await owner.goto(`${BASE}/admin/users`);
      await owner.getByTestId('users').waitFor();
      const t = await tabsInfo();
      assert.equal(t.n, 4, '대표 계정 탭 4개(#216 사람·부서·팀·권한 묶음·자동 담당)');
      assert.equal(t.display, 'grid', `${w}: 격자`);
      assert.equal(t.rows, 2, `${w}: 2×2 두 줄`);
      assert.deepEqual(t.wrapped, [], `${w}: 탭 글자 줄바꿈·잘림 없음`);
      assert.deepEqual(t.outside, [], `${w}: 탭이 모두 화면 안`);
    }
    await clean('사용자 관리 탭(412)');
    await owner.screenshot({ path: `${SHOTS}/213-1-tabs-412.png` });
    await owner.setViewportSize({ width: 360, height: 780 });
    await clean('사용자 관리 탭(360)');
    await owner.screenshot({ path: `${SHOTS}/213-1-tabs-360.png` });

    // ── 3) 사용자 표 → 휴대폰 카드 + ⋯
    await owner.setViewportSize({ width: 390, height: 844 });
    const row = owner.getByTestId('users').locator('tr', { hasText: '이직원' }).first();
    await row.waitFor();
    const card = await row.evaluate((tr) => {
      const r = tr.getBoundingClientRect();
      return { display: getComputedStyle(tr).display, head: getComputedStyle(tr.closest('table').querySelector('thead')).display, right: r.right, vw: window.innerWidth, page: document.documentElement.scrollWidth };
    });
    assert.equal(card.display, 'flex', '휴대폰: 줄 = 카드');
    assert.equal(card.head, 'none', '휴대폰: 표 머리 숨김');
    assert.ok(card.right <= card.vw && card.page <= card.vw, `카드가 화면 안·가로 넘침 없음 ${JSON.stringify(card)}`);
    assert.equal(await row.getByRole('button', { name: '편집' }).isVisible(), false, '휴대폰: 줄 단추는 ⋯ 안으로');
    const more = row.getByTestId('user-actions');
    assert.equal(await more.isVisible(), true);
    await clean('사용자 카드(390)');
    await row.scrollIntoViewIfNeeded();
    await owner.screenshot({ path: `${SHOTS}/213-3-users-cards-390.png` });
    await more.click();
    const menu = owner.getByTestId('user-actions-menu'); await menu.waitFor();
    assert.match(await menu.innerText(), /편집[\s\S]*전자계약서/);
    await owner.waitForTimeout(300); // 시트가 다 올라온 뒤
    await clean('⋯ 목록(390)');
    await owner.screenshot({ path: `${SHOTS}/213-3-users-menu-390.png` });
    await menu.getByRole('button', { name: '편집' }).click();
    await menu.waitFor({ state: 'detached' }); // 고르면 목록 닫힘
    await owner.getByRole('dialog').getByRole('button', { name: '저장' }).waitFor();
    await owner.keyboard.press('Escape');
    // 퇴사자 탭도 카드
    await owner.getByTestId('left-toggle').click();
    const lt = owner.locator('[data-testid="users"][data-view="left"]'); await lt.waitFor({ state: 'attached' }); // 퇴사자가 없으면 빈 표(높이 0)
    if (await lt.locator('tbody tr').count()) {
      assert.equal(await lt.locator('tbody tr').first().evaluate((tr) => getComputedStyle(tr).display), 'flex');
      await clean('퇴사자 카드(390)');
    }
    await owner.getByTestId('active-toggle').click();

    // PC 는 표 그대로
    await owner.setViewportSize({ width: 1366, height: 900 });
    assert.equal(await row.evaluate((tr) => getComputedStyle(tr).display), 'table-row', 'PC: 표');
    assert.equal(await row.getByRole('button', { name: '편집' }).isVisible(), true, 'PC: 줄 단추 그대로');
    assert.equal(await row.getByTestId('user-actions').isVisible(), false, 'PC: ⋯ 없음');
    const t = await tabsInfo();
    assert.equal(t.display, 'flex'); assert.equal(t.rows, 1, 'PC: 탭 한 줄');

    // ── 작은 문제: 계정 삭제 직후 다시 부르기 없음(휴대폰 ⋯ 에서 삭제)
    const made = await owner.evaluate(async (e) => (await (await fetch('/api/admin/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: e, name: '정리삭제213', role: 'staff', orgUnitIds: [] }) })).json()), email);
    assert.ok(made.userId, JSON.stringify(made));
    const uid = made.userId;
    const bad = [];
    const onRes = (r) => { if (r.url().includes(`/api/admin/users/${uid}`) && r.status() >= 400) bad.push(`${r.status()} ${r.request().method()} ${r.url()}`); };
    const onCon = (m) => { if (m.type() === 'error' && /404/.test(m.text())) bad.push(`console ${m.text()}`); };
    owner.on('response', onRes); owner.on('console', onCon);
    try {
      await owner.setViewportSize({ width: 390, height: 844 });
      await owner.reload();
      const drow = owner.getByTestId('users').locator('tr', { hasText: '정리삭제213' }); await drow.waitFor();
      await drow.getByTestId('user-actions').click();
      await owner.getByTestId('user-actions-menu').getByTestId('user-delete-open').click();
      const dm = owner.locator('[data-testid="user-delete"][data-can="1"]'); await dm.waitFor();
      await dm.getByTestId('user-delete-ack').check();
      await dm.getByTestId('user-delete-go').click();
      await dm.waitFor({ state: 'detached' });
      await drow.waitFor({ state: 'detached' });
      await owner.waitForTimeout(1200); // 목록 새로 고침이 다 끝날 때까지
      assert.ok((await sql`select deleted_at from users where id = ${uid}`)[0].deleted_at, '지워짐');
      assert.deepEqual(bad, [], '삭제 뒤 404·오류 없음');
    } finally { owner.off('response', onRes); owner.off('console', onCon); }

    // ── 2) 칩 줄 공통 규칙 — 업무 화면 사람 칩 줄(휴대폰)
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.goto(`${BASE}/tasks?group=none`);
    const pc = owner.getByTestId('people-chips'); await pc.waitFor();
    const rows = await owner.evaluate(() => [...document.querySelectorAll('.chip-row')].filter((el) => el.offsetParent).map((el) => ({
      id: el.getAttribute('data-testid') ?? el.className.slice(0, 40),
      wrapped: [...el.children].filter((c) => getComputedStyle(c).whiteSpace !== 'nowrap' || getComputedStyle(c).flexShrink !== '0').length,
    })));
    assert.ok(rows.length >= 1, `업무 화면 칩 줄(팀이 있으면 팀 칩 줄도) ${JSON.stringify(rows)}`);
    assert.deepEqual(rows.filter((r) => r.wrapped), [], '칩 글자 줄바꿈 금지·줄지 않음');
    if (await owner.evaluate(() => CSS.supports('animation-timeline: scroll()'))) {
      const fade = () => pc.evaluate((el) => { const s = getComputedStyle(el); return { l: s.getPropertyValue('--chip-fade-l').trim(), r: s.getPropertyValue('--chip-fade-r').trim(), over: el.scrollWidth > el.clientWidth + 1 }; });
      const roomy = await fade();
      if (!roomy.over) assert.deepEqual([roomy.l, roomy.r], ['0px', '0px'], '넘치지 않으면 흐림 없음');
      await pc.evaluate((el) => { el.style.maxWidth = '140px'; }); // 넘치게 만들어 흐림 확인
      await owner.waitForFunction(() => { const el = document.querySelector('[data-testid="people-chips"]'); return getComputedStyle(el).getPropertyValue('--chip-fade-r').trim() === '28px'; });
      const start = await fade();
      assert.ok(start.over && start.l === '0px' && start.r === '28px', `처음: 오른쪽만 흐림 ${JSON.stringify(start)}`);
      await pc.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
      await owner.waitForFunction(() => { const el = document.querySelector('[data-testid="people-chips"]'); return getComputedStyle(el).getPropertyValue('--chip-fade-l').trim() === '20px' && getComputedStyle(el).getPropertyValue('--chip-fade-r').trim() === '0px'; });
      assert.match(await pc.evaluate((el) => getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage), /linear-gradient/);
      await owner.screenshot({ path: `${SHOTS}/213-2-chip-fade-390.png` });
      await pc.evaluate((el) => { el.style.maxWidth = ''; el.scrollLeft = 0; });
    }
    await clean('업무 칩 줄(390)');
  } finally {
    await owner.setViewportSize({ width: 1366, height: 900 });
    await sql`delete from users where email = ${email} and deleted_at is null`;
  }
}
