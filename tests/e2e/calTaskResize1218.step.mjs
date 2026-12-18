// 대표 12/18 "캘린더에 업무를 앱에서 꾹 누르면 위아래로 시간을 늘릴 수 있도록 — 한국전력 꾹 누르고 시간 늘리려 하는데 안 되네요":
// 휴대폰(390, 터치) 주·일 보기에서 시각 있는 업무 블록을 꾹 눌러 고르면 위·아래 손잡이 →
// 위 손잡이 1시간 위로 = 블록 길이만 2시간(마감 시각 그대로) · 아래 손잡이 1시간 아래로 = 마감 시각 1시간 뒤(길이 3시간)
import assert from 'node:assert/strict';

export async function calTaskResize1218({ browser, desk, ctx, sql, BASE }) {
  const d = '2027-06-30'; // 다른 시험과 겹치지 않는 먼 날짜
  const r = await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E 업무 시간 늘리기', assigneeId: ctx.ownerId, dueDate: d, dueTime: '11:00', approvalRequired: false });
  const row = async () => (await sql`select to_char(due_time, 'HH24:MI') as due, cal_minutes as len from tasks where id = ${r.id}`)[0];
  const waitFor = async (pred) => { let x = await row(); for (let i = 0; i < 30 && !pred(x); i++) { await new Promise((res) => setTimeout(res, 200)); x = await row(); } return x; };
  const mc = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: await desk.storageState() });
  try {
    const m = await mc.newPage();
    const cdp = await mc.newCDPSession(m);
    const pt = (x, y) => ({ touchPoints: [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
    const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', type === 'touchEnd' ? { type, touchPoints: [] } : { type, ...pt(x, y) });
    await m.goto(`${BASE}/calendar?view=timeGridDay&date=${d}`);
    const blk = m.locator('.fc-timegrid-event', { hasText: 'E2E 업무 시간 늘리기' }).first(); await blk.waitFor();
    const mSlot = await m.locator('td.fc-timegrid-slot').first().evaluate((el) => el.getBoundingClientRect().height); // 한 칸 = 1시간
    const pick = async () => {
      if (await m.locator('.fc-event-selected').count()) return;
      await blk.evaluate((el) => el.scrollIntoView({ block: 'center' })); await m.waitForTimeout(300);
      const b = await blk.boundingBox();
      await touch('touchStart', b.x + b.width / 2, b.y + b.height / 2); await m.waitForTimeout(600); await touch('touchEnd'); await m.waitForTimeout(300);
    };
    const drag = async (handle, dir) => {
      const hb = await handle.boundingBox();
      const hx = hb.x + hb.width / 2, hy = hb.y + hb.height * (dir < 0 ? 0.8 : 0.2); // 15분 경계에 걸리지 않게 블록 안쪽을 잡음
      await touch('touchStart', hx, hy); await m.waitForTimeout(80);
      for (let i = 1; i <= 8; i++) { await touch('touchMove', hx, hy + (dir * mSlot * i) / 8); await m.waitForTimeout(40); }
      await m.waitForTimeout(150); await touch('touchEnd');
    };
    await pick();
    assert.equal(await m.locator('.fc-event-selected').count(), 1, '꾹 눌러 업무 블록이 골라짐');
    const top = m.locator('.fc-event-selected .fc-event-resizer-start'), end = m.locator('.fc-event-selected .fc-event-resizer-end');
    assert.ok(await top.isVisible() && await end.isVisible(), '업무 블록에도 위·아래 손잡이가 보임');
    await m.screenshot({ path: 'docs/screens/cal-task-resize-390.png' });
    // ① 위 손잡이 1시간 위로 → 마감 11:00 그대로, 길이 120분
    await drag(top, -1);
    await m.getByText('업무 시간을 바꿨습니다').first().waitFor();
    let x = await waitFor((v) => v.len !== null);
    assert.deepEqual([x.due, x.len], ['11:00', 120], `위 손잡이 → 마감 그대로·2시간 (지금 ${x.due}·${x.len}분)`);
    // ② 아래 손잡이 1시간 아래로 → 마감 12:00, 길이 180분
    await m.waitForTimeout(600); await pick();
    await drag(m.locator('.fc-event-selected .fc-event-resizer-end'), 1);
    x = await waitFor((v) => v.due !== '11:00');
    assert.deepEqual([x.due, x.len], ['12:00', 180], `아래 손잡이 → 마감 12:00·3시간 (지금 ${x.due}·${x.len}분)`);
    // 다시 열어도 블록이 3시간(9:00~12:00)
    await m.reload(); await blk.waitFor();
    const h = (await blk.boundingBox()).height;
    assert.ok(Math.abs(h - mSlot * 3) < mSlot * 0.4, `새로 고침 뒤 블록 높이 3시간 (지금 ${Math.round(h)}px, 한 시간 ${Math.round(mSlot)}px)`);
  } finally {
    await mc.close();
    await sql`update tasks set deleted_at = now() where id = ${r.id}`;
  }
}
