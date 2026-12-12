// #294(대표 12/12 "우측 하단 대화와 AI 가 작아지는 게 어색함", #290 후속): PC 오른쪽 아래 메신저·AI 버튼은
// ① 작게 접는 단계 없음 — 늘 원래 크기(full) 또는 숨김(hidden)
// ② 폭 240px 넘는 줄·카드의 빈 끝이 깔려도 원래 크기 그대로(업무 줄·폴더 카드)
// ③ 작은 단추가 정말 깔리면 숨기고, 숨긴 동안 마우스를 오른쪽 아래 구석에 대면 다시 보임 → 구석을 벗어나면 다시 숨김
// ④ 8개 화면(1366×820) 첫 화면에서 원래 크기 또는 숨김만, 버튼이 누를 것을 가리는 곳 0(overlap.mjs findFixedCovers 같은 기준)
import assert from 'node:assert/strict';
import { findFixedCovers, overlapText } from './overlap.mjs';

const modesOf = (p) => p.locator('[data-dock]').evaluateAll((els) => els.map((e) => e.getAttribute('data-dock-mode')));
async function waitModes(p, want, ms = 4000) {
  const end = Date.now() + ms; let m = [];
  while (Date.now() < end) { m = await modesOf(p); if (m.length && m.every((x) => x === want)) return m; await p.waitForTimeout(150); }
  return m;
}
/** 두 버튼 자리 밑에 보통(떠 있지 않은) 요소를 놓음 — 실제 화면 요소 위(z 30), 버튼(z 40) 아래 */
const putUnder = (p, { w, h, testid }) => p.evaluate(({ w, h, testid }) => {
  document.querySelector(`[data-testid="${testid}"]`)?.remove();
  const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
  const b = document.createElement('button'); b.textContent = '시험'; b.setAttribute('data-testid', testid);
  Object.assign(b.style, { position: 'absolute', left: `${W - 30 - w}px`, top: `${scrollY + H - 30 - h}px`, width: `${w}px`, height: `${h}px`, zIndex: 30 });
  if (w < 100) b.style.left = `${W - 24 - 40}px`; // 작은 단추는 AI 버튼 바로 밑
  document.body.appendChild(b);
}, { w, h, testid });

export async function dock294({ owner, BASE, SHOTS }) {
  const c = await owner.context().browser().newContext({ viewport: { width: 1366, height: 820 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', storageState: await owner.context().storageState() });
  try {
    const p = await c.newPage();
    const SCREENS = [['홈', '/'], ['업무', '/tasks?mode=list'], ['캘린더', '/calendar'], ['알림', '/notifications'], ['결재', '/approvals'], ['자료실', '/library'], ['영업 허브', '/s/sales/hub'], ['마케팅 홈', '/s/marketing']];
    const seen = [];
    for (const [name, path] of SCREENS) {
      const r = await p.goto(BASE + path, { waitUntil: 'domcontentloaded' });
      if (!r || r.status() >= 400) { seen.push(`${name}=없음`); continue; }
      await p.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await p.waitForTimeout(2300); // 다 그려진 뒤 다시 검사(0.8·2초) 끝
      const m = await modesOf(p);
      seen.push(`${name}=${m.join('/') || '버튼 없음'}`);
      assert.ok(m.every((x) => x === 'full' || x === 'hidden'), `${name}: 원래 크기·숨김만 — ${m.join(',')}`);
      const fc = await findFixedCovers(p);
      assert.equal(fc.issues.filter((x) => x.dock).length, 0, `${name}: 메신저·AI 버튼이 누를 것을 가림 — ${overlapText(fc)}`);
    }
    console.log(`    #294 첫 화면 버튼 모양(1366×820): ${seen.join(' · ')}`);

    // 넓은 줄(600px)의 빈 끝이 깔려도 원래 크기 — 밑에 실제 칩이 없는 화면(결재)에서 시험
    await p.goto(`${BASE}/approvals`);
    await p.locator('[data-dock]').first().waitFor({ state: 'attached', timeout: 20_000 });
    await p.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await p.mouse.move(400, 300);
    assert.deepEqual([...new Set(await waitModes(p, 'full'))], ['full'], '결재 화면 처음은 원래 크기');
    await putUnder(p, { w: 600, h: 60, testid: 'dock-wide-under' });
    await p.waitForTimeout(900);
    assert.deepEqual([...new Set(await waitModes(p, 'full'))], ['full'], '넓은 줄 빈 끝이 깔려도 원래 크기');
    const fw = await findFixedCovers(p);
    assert.equal(fw.issues.filter((x) => x.dock).length, 0, `넓은 줄은 가림으로 안 셈(검사기 기준 같음): ${overlapText(fw)}`);
    await p.evaluate(() => document.querySelector('[data-testid="dock-wide-under"]')?.remove());

    // 작은 단추(32px)가 깔리면 숨김 → 구석에 마우스 → 다시 보임 → 벗어나면 숨김
    await putUnder(p, { w: 32, h: 32, testid: 'dock-small-under' });
    assert.deepEqual([...new Set(await waitModes(p, 'hidden'))], ['hidden'], '작은 단추가 깔리면 숨김');
    const fs = await findFixedCovers(p);
    assert.equal(fs.issues.filter((x) => x.dock).length, 0, `숨긴 동안 가림 0: ${overlapText(fs)}`);
    await p.getByTestId('dock-small-under').click({ trial: true });
    const vw = 1366, vh = 820;
    await p.mouse.move(vw - 150, vh - 110, { steps: 4 });
    assert.deepEqual([...new Set(await waitModes(p, 'full', 2000))], ['full'], '숨긴 동안 오른쪽 아래 구석에 마우스를 대면 다시 보임');
    await p.screenshot({ path: `${SHOTS}/294-dock-corner.png` }).catch(() => {});
    await p.mouse.move(vw / 2, vh / 2, { steps: 4 });
    assert.deepEqual([...new Set(await waitModes(p, 'hidden', 2000))], ['hidden'], '구석을 벗어나면 다시 숨김');
    await p.evaluate(() => document.querySelector('[data-testid="dock-small-under"]')?.remove());
    await p.evaluate(() => window.dispatchEvent(new Event('resize')));
    assert.deepEqual([...new Set(await waitModes(p, 'full'))], ['full'], '단추가 없어지면 원래 크기로');
  } finally { await c.close().catch(() => {}); }
}
