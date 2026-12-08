// V14 48: PC 업무 목록 — 맨 위 열 제목 줄은 스크롤해도 화면 위에 붙고, 둘째 묶음부터는 묶음마다 작은 열 제목
import assert from 'node:assert/strict';
export async function v1448({ owner, BASE, SHOTS }) {
  await owner.setViewportSize({ width: 1366, height: 700 });
  await owner.goto(`${BASE}/tasks?mode=list`);
  const head = owner.getByTestId('list-header');
  await head.waitFor();
  const groups = owner.getByTestId('task-groups').locator('[data-group]');
  assert.ok((await groups.count()) >= 2, '묶음 2개 이상');
  assert.ok((await owner.getByTestId('group-col-header').count()) >= 1, '둘째 묶음부터 열 제목');
  const g = owner.getByTestId('group-col-header').first();
  for (const t of ['업무 이름', '우선순위', '상태', '마감일', '담당자']) assert.match(await g.innerText(), new RegExp(t));
  await owner.mouse.wheel(0, 900); await owner.waitForTimeout(300);
  const b = await head.boundingBox();
  assert.ok(b && b.y >= 50 && b.y <= 64, `스크롤해도 맨 위 열 제목이 머리 아래에 붙어 있음 (y=${b?.y})`);
  await owner.screenshot({ path: `${SHOTS}/v14-48-sticky-header.png` });
  // #255(대표 12/08 '필터랑 이름이랑 위치가 안 맞음 · 요청자에 이름 직함만 · 업무 이름이 잘 안 보임'): 1440·1920 폭
  for (const w of [1440, 1920]) {
    await owner.setViewportSize({ width: w, height: 900 });
    await owner.goto(`${BASE}/tasks?mode=list&group=assignee`);
    await owner.getByTestId('group-col-header').first().waitFor();
    const r = await owner.evaluate(() => {
      const L = (n) => n?.getBoundingClientRect();
      const out = [];
      for (const g of document.querySelectorAll('[data-testid="task-groups"] [data-group]')) {
        const head = g.querySelector('[data-testid="group-col-header"]'); const row = g.querySelector('[data-row]');
        if (!head || !row) continue;
        const cols = {};
        for (const [k, id] of [['requester', 'requester-cell'], ['priority', 'priority-cell'], ['status', 'status-cell'], ['due', 'due-cell'], ['assignee', 'people-cell']]) {
          const h = L(head.querySelector(`[data-col="${k}"]`)), c = L(row.querySelector(`[data-testid="${id}"]`));
          if (h && c && h.width && c.width) cols[k] = [Math.round(h.left), Math.round(c.left), Math.round(h.width), Math.round(c.width)];
        }
        const rc = row.querySelector('[data-testid="requester-cell"]'), rp = rc?.querySelector('[data-testid="requester-picker"]');
        const title = row.querySelector('[data-testid="row-title"]'), meta = title?.nextElementSibling?.firstElementChild;
        const end = Math.max(L(title).right, meta ? L(meta).right : 0); // 칩 칸이 비어도 자리(간격 12) 는 있음
        out.push({ cols, req: rp ? { txt: rp.textContent, img: rc.querySelectorAll('img,[data-testid="avatar-badge"],[aria-label][style*="width"]').length, over: L(rp).right - L(rc).right, under: L(rc).left - L(rp).left } : null,
          gap: rc ? Math.round(L(rc).left - end) : null });
        if (out.length >= 3) break;
      }
      return out;
    });
    assert.ok(r.length >= 1, `${w}px 묶음 열 제목 + 줄`);
    for (const g of r) {
      for (const [k, [hl, cl, hw, cw]] of Object.entries(g.cols)) {
        assert.ok(Math.abs(hl - cl) <= 2, `${w}px ${k} 열 제목 왼쪽 ${hl} = 칸 왼쪽 ${cl}`);
        assert.ok(Math.abs(hw - cw) <= 2, `${w}px ${k} 열 제목 폭 ${hw} = 칸 폭 ${cw}`);
      }
      assert.ok(Object.keys(g.cols).length === 5, `${w}px 다섯 열 모두 비교: ${Object.keys(g.cols)}`);
      assert.ok(g.req, `${w}px 요청자 칸 보임`);
      assert.equal(g.req.img, 0, `${w}px 요청자 칸에 얼굴·배지 없음`);
      assert.ok(g.req.txt.trim() && !g.req.txt.includes('·'), `${w}px 요청자 = '이름 직함' 글자만: ${g.req.txt}`);
      assert.ok(g.req.over <= 0.5 && g.req.under <= 0.5, `${w}px 요청자 글자가 칸 밖으로 안 넘침(${g.req.over}, ${g.req.under})`);
      assert.ok(g.gap <= 14, `${w}px 업무 이름(+칩)이 남는 폭을 다 씀 — 요청자 앞 빈칸 ${g.gap}px`);
    }
    await owner.screenshot({ path: `${SHOTS}/255-list-cols-${w}.png` });
  }
  // #256(대표 12/08 '노트북 화면에서 업무 이름이 안 보임' — 1280 은 1920×1080 배율 150%, 1536 은 배율 125%): 1024~1439 는 칩이 제목 아래 줄, 요청자 열은 1440 부터
  for (const w of [1280, 1366, 1536]) {
    await owner.setViewportSize({ width: w, height: 900 });
    await owner.goto(`${BASE}/tasks?mode=list&group=assignee`);
    await owner.getByTestId('group-col-header').first().waitFor();
    await owner.waitForTimeout(300);
    const r = await owner.evaluate(() => {
      const L = (n) => n?.getBoundingClientRect();
      const rows = [], cols = [], bad = [];
      for (const g of document.querySelectorAll('[data-testid="task-groups"] [data-group]')) {
        const head = g.querySelector('[data-testid="group-col-header"]');
        for (const row of g.querySelectorAll('[data-row]')) {
          const link = row.querySelector('[data-testid="row-title"] a'), rt = row.querySelector('[data-testid="row-title"]');
          if (!link || !rt) continue;
          rows.push({ w: Math.round(L(link).width), need: Math.round(link.scrollWidth), cell: Math.round(L(rt).width), title: link.textContent.slice(0, 20) });
          // 겹침 금지: 마감 칩은 마감 칸 안 · 담당 칸은 마감 칸 오른쪽
          const due = row.querySelector('[data-testid="due-cell"]'), chip = due?.querySelector('button'), ppl = row.querySelector('[data-testid="people-cell"]');
          if (due && chip && L(chip).width && L(chip).right > L(due).right + 0.5) bad.push(`마감 칩이 칸 밖 ${Math.round(L(chip).right - L(due).right)}px: ${link.textContent.slice(0, 20)}`);
          if (due && ppl && L(ppl).width && L(ppl).left < L(due).right - 0.5) bad.push(`담당 칸이 마감 칸 위: ${link.textContent.slice(0, 20)}`);
          const main = row.querySelector('[data-testid="row-main"]');
          if (main) for (const c of main.querySelectorAll('[data-testid="row-title"] > *, [data-testid="row-title"] ~ * > * > *')) { const b = L(c); if (b.width && b.right > L(main).right + 0.5) bad.push(`칩이 제목 칸 밖: ${c.textContent.slice(0, 12)}`); }
          if (head && !cols.length) for (const [k, id] of [['requester', 'requester-cell'], ['priority', 'priority-cell'], ['status', 'status-cell'], ['due', 'due-cell'], ['assignee', 'people-cell']]) {
            const h = L(head.querySelector(`[data-col="${k}"]`)), c = L(row.querySelector(`[data-testid="${id}"]`));
            cols.push([k, h?.width ? Math.round(h.left) : null, c?.width ? Math.round(c.left) : null, Math.round(h?.width ?? 0), Math.round(c?.width ?? 0)]);
          }
        }
      }
      return { rows, cols, bad };
    });
    const cut = r.rows.filter((x) => x.need > x.w + 1);
    const med = [...r.rows].map((x) => x.w).sort((a, b) => a - b)[Math.floor(r.rows.length / 2)];
    console.log(`    #256 ${w}px 줄 ${r.rows.length} · 잘린 제목 ${cut.length} · 제목 글자 폭 가운데값 ${med}px · 제목 칸 가운데값 ${[...r.rows].map((x) => x.cell).sort((a, b) => a - b)[Math.floor(r.rows.length / 2)]}px`);
    assert.ok(r.rows.length >= 3, `${w}px 업무 줄`);
    assert.deepEqual(r.bad, [], `${w}px 겹침 없음`);
    for (const x of r.rows) assert.ok(x.w >= Math.min(x.need, 230) - 1, `${w}px 업무 이름이 최소 230px(짧으면 전부) — '${x.title}' ${x.w}/${x.need}px`);
    for (const [k, hl, cl, hw, cw] of r.cols) {
      if (k === 'requester') { assert.equal(hl === null && cl === null, w < 1440, `${w}px 요청자 열은 1440 부터 (${hl}, ${cl})`); continue; }
      assert.ok(hl !== null && cl !== null && Math.abs(hl - cl) <= 2 && Math.abs(hw - cw) <= 2, `${w}px ${k} 열 제목 = 칸 (${hl}/${cl}, ${hw}/${cw})`);
    }
    await owner.screenshot({ path: `${SHOTS}/256-list-${w}.png` });
  }
  await owner.setViewportSize({ width: 1366, height: 900 });
}
