// #296(대표 12/12 "업무에서 댓글 남기는 칸이 좁습니다"):
// PC — 빈 칸 높이 80px 이상(3줄), 10줄을 쓰면 200px 이상·240px 안팎에서 멈추고 칸 안 스크롤
// 휴대폰 360·390(대표 12/31 '댓글 입력 칸을 댓글란 안으로') — 칸은 한 줄 전체 폭(280px 이상), 단추는 아랫줄 한 줄 · 단추를 눌러도 초점 유지 · 긴 글에도 [등록]이 화면 안
import assert from 'node:assert/strict';

export async function comment296({ owner, ctx, BASE, SHOTS }) {
  const tid = (await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E296 댓글 칸 넓이', assigneeId: ctx.ownerId, orgUnitId: ctx.siteA, approvalRequired: false })).id;
  const state = await owner.context().storageState();
  const browser = owner.context().browser();
  const pc = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: state });
  try {
    const p = await pc.newPage();
    await p.goto(`${BASE}/tasks/${tid}?full=1`);
    const box = p.getByTestId('task-page').getByTestId('comment-input');
    await box.waitFor();
    const h0 = (await box.boundingBox()).height;
    assert.ok(h0 >= 80, `PC 빈 댓글 칸 높이 80px 이상: ${h0}`);
    await box.click();
    await box.fill(Array.from({ length: 10 }, (_, i) => `${i + 1}번째 줄 댓글 내용`).join('\n'));
    await p.waitForTimeout(300);
    const h10 = (await box.boundingBox()).height;
    assert.ok(h10 >= 200 && h10 <= 250, `PC 10줄이면 200px 이상·240px 안팎에서 멈춤: ${h10}`);
    await box.fill(Array.from({ length: 30 }, (_, i) => `${i + 1}줄`).join('\n'));
    await p.waitForTimeout(300);
    const h30 = (await box.boundingBox()).height;
    const scrolls = await box.evaluate((el) => el.scrollHeight > el.clientHeight + 4);
    assert.ok(h30 <= 250 && scrolls, `PC 30줄은 칸 안 스크롤(높이 ${h30})`);
    await p.screenshot({ path: `${SHOTS}/296-comment-pc.png` }).catch(() => {});
    console.log(`    #296 PC 댓글 칸 높이: 빈 칸 ${Math.round(h0)}px · 10줄 ${Math.round(h10)}px · 30줄 ${Math.round(h30)}px(칸 안 스크롤)`);
  } finally { await pc.close().catch(() => {}); }
  for (const [w, h] of [[360, 740], [390, 844]]) {
    const ph = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: state });
    try {
      const p = await ph.newPage();
      await p.goto(`${BASE}/tasks/${tid}?full=1`);
      const form = p.getByTestId('comment-form');
      await form.getByLabel('사진 찍기').waitFor();
      const box = form.getByTestId('comment-input');
      await box.tap();
      await p.waitForTimeout(700); // 칸을 누른 뒤 폼 전체가 보이게 움직이는 시간(300ms + 부드러운 스크롤)
      const w1 = (await box.boundingBox()).width;
      assert.ok(w1 >= 280, `휴대폰 ${w}: 댓글 칸 폭 280px 이상(${Math.round(w1)})`);
      // 아랫줄 [파일]·[사진]·[등록]이 같은 줄 — 칸을 눌러도 접히지 않음
      const mid = async (l) => { const b = await l.boundingBox(); return b.y + b.height / 2; };
      const send = form.getByRole('button', { name: '등록' });
      const ys = [await mid(form.getByLabel('파일 첨부')), await mid(form.getByLabel('사진 찍기')), await mid(send)];
      assert.ok(Math.max(...ys) - Math.min(...ys) <= 3, `휴대폰 ${w}: 아랫줄 단추가 한 줄(${ys.map(Math.round).join(', ')})`);
      // 단추를 눌러도 칸 초점 유지(키보드 안 내려감)
      const chooser = p.waitForEvent('filechooser', { timeout: 5000 });
      await form.getByLabel('파일 첨부').tap();
      await chooser;
      assert.ok(await box.evaluate((el) => document.activeElement === el), `휴대폰 ${w}: [파일]을 눌러도 칸 초점 유지`);
      await box.fill(Array.from({ length: 30 }, (_, i) => `${i + 1}줄`).join('\n'));
      await p.waitForTimeout(300);
      const hb = (await box.boundingBox()).height;
      assert.ok(hb <= h * 0.35 + 6, `휴대폰 ${w}: 칸 최대 높이 화면 35% 안팎(${Math.round(hb)})`);
      const sb = await send.boundingBox();
      assert.ok(sb && sb.y >= 0 && sb.y + sb.height <= h, `휴대폰 ${w}: 긴 글이어도 [등록]이 화면 안(${Math.round(sb?.y ?? -1)})`);
      await p.screenshot({ path: `${SHOTS}/296-comment-${w}.png` }).catch(() => {});
      console.log(`    #296 휴대폰 ${w} 댓글 칸 폭 ${Math.round(w1)}px · 30줄 높이 ${Math.round(hb)}px`);
    } finally { await ph.close().catch(() => {}); }
  }
}
