// 대표 12/17 '일정을 꾹 눌러서 시간을 늘리거나 할 수 있는데 상단으로는 못늘리고 하단으로만 늘릴 수 있는 상황 그리고 다른 화면 선택하면
// 곧바로 그 요일 스케줄을 입력하게 되는데 선택된 스케줄 선택이 해제되는 정도가 되어야':
// ① PC(1440): 일정 위 가장자리를 끌면 시작 시각이 바뀜(끝은 그대로)
// ② 휴대폰(390, 터치): 일정을 꾹 눌러 고르면 위·아래 손잡이 → 위 손잡이를 끌면 시작 시각이 바뀜 · 고른 상태에서 빈 칸을 누르면 빠른 입력 없이 선택만 풀림 ·
//    아무것도 안 고른 상태에서 빈 칸을 누르면 예전처럼 빠른 입력
import assert from 'node:assert/strict';

export async function calResizeTop1217({ browser, desk, owner, ctx, sql, BASE }) {
  // 다른 시험이 '오늘 + n일'로 만든 일정과 겹치지 않게 먼 날짜(수요일)
  const d = '2027-06-23';
  const [cal] = await sql`select id from calendars where type = 'personal' and owner_user_id = ${ctx.ownerId}`;
  const r = await ctx.owner.ok('POST', '/api/events', { calendarId: cal.id, title: 'E2E 위 끝 끌기', start: `${d}T10:00:00+09:00`, end: `${d}T11:00:00+09:00`, allDay: false });
  const times = async () => (await sql`select to_char(start_at at time zone 'Asia/Seoul', 'HH24:MI') as s, to_char(end_at at time zone 'Asia/Seoul', 'HH24:MI') as e from events where id = ${r.id}`)[0];
  const waitStart = async (not) => { for (let i = 0; i < 30 && (await times()).s === not; i++) await new Promise((res) => setTimeout(res, 200)); return times(); };

  // ① PC
  await owner.setViewportSize({ width: 1440, height: 900 });
  await owner.goto(`${BASE}/calendar?view=timeGridWeek&date=${d}`);
  const ev = owner.locator('.fc-timegrid-event', { hasText: 'E2E 위 끝 끌기' }).first(); await ev.waitFor();
  await ev.evaluate((el) => el.scrollIntoView({ block: 'center' })); await owner.waitForTimeout(200);
  const slotH = await owner.locator('td.fc-timegrid-slot').first().evaluate((el) => el.getBoundingClientRect().height); // 한 칸 = 1시간
  const eb = await ev.boundingBox();
  await owner.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2); await owner.waitForTimeout(150); // 가장자리 손잡이는 마우스를 올리면 나타남
  const top = ev.locator('.fc-event-resizer-start');
  assert.equal(await top.count(), 1, '위 끝 손잡이가 있음');
  const tb = await top.boundingBox();
  // 손잡이 가운데가 10:00 선 위라 15분 경계에 걸림 → 일정 안쪽(손잡이 아래쪽)을 잡고 정확히 1시간만 올림(12/17 CI: 2px 더 올려 08:45)
  const x = tb.x + tb.width / 2, y = tb.y + tb.height * 0.8;
  await owner.mouse.move(x, y); await owner.mouse.down();
  await owner.mouse.move(x, y - slotH / 2, { steps: 6 });
  await owner.mouse.move(x, y - slotH, { steps: 6 }); await owner.waitForTimeout(150); await owner.mouse.up();
  await owner.getByText('일정 시간을 바꿨습니다').first().waitFor(); // 끝 끌기는 '이동' 이 아니라 시간 바꿈 안내(GPT 이미지 검수 P2)
  let t = await waitStart('10:00');
  assert.deepEqual([t.s, t.e], ['09:00', '11:00'], `위 끝을 1시간 위로 → 시작 9:00, 끝은 그대로 11:00 (지금 ${t.s}~${t.e})`);
  await owner.mouse.move(eb.x + eb.width / 2, eb.y - slotH / 2);
  await owner.screenshot({ path: 'docs/screens/cal-resize-top-1440.png' });

  // ② 휴대폰(터치)
  const mc = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: await desk.storageState() });
  try {
    const m = await mc.newPage();
    const cdp = await mc.newCDPSession(m);
    const pt = (x, y) => ({ touchPoints: [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
    const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', type === 'touchEnd' ? { type, touchPoints: [] } : { type, ...pt(x, y) });
    await m.goto(`${BASE}/calendar?view=timeGridDay&date=${d}`);
    const me = m.locator('.fc-timegrid-event', { hasText: 'E2E 위 끝 끌기' }).first(); await me.waitFor();
    await me.evaluate((el) => el.scrollIntoView({ block: 'center' })); await m.waitForTimeout(300);
    let b = await me.boundingBox();
    // 꾹 누르기(0.35초 넘게) → 일정이 골라지고 위·아래 손잡이
    await touch('touchStart', b.x + b.width / 2, b.y + b.height / 2); await m.waitForTimeout(600); await touch('touchEnd');
    await m.waitForTimeout(300);
    assert.equal(await m.locator('.fc-event-selected').count(), 1, '꾹 눌러 일정이 골라짐');
    assert.equal(await m.getByTestId('event-preview').count(), 0, '꾹 누름은 미리보기를 열지 않음');
    const mtop = m.locator('.fc-event-selected .fc-event-resizer-start');
    const mend = m.locator('.fc-event-selected .fc-event-resizer-end');
    assert.ok(await mtop.isVisible() && await mend.isVisible(), '위·아래 손잡이가 보임');
    await m.screenshot({ path: 'docs/screens/cal-resize-top-390.png' });
    // 위 손잡이를 위로 끌기
    const mSlot = await m.locator('td.fc-timegrid-slot').first().evaluate((el) => el.getBoundingClientRect().height);
    const hb = await mtop.boundingBox();
    const hx = hb.x + hb.width / 2, hy = hb.y + hb.height * 0.8; // PC 와 같은 까닭으로 경계 안쪽을 잡음
    await touch('touchStart', hx, hy); await m.waitForTimeout(80);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', hx, hy - (mSlot * i) / 8); await m.waitForTimeout(40); }
    await m.waitForTimeout(150); await touch('touchEnd');
    t = await waitStart('09:00');
    assert.deepEqual([t.s, t.e], ['08:00', '11:00'], `휴대폰 위 손잡이 1시간 위로 → 시작 8:00, 끝 11:00 그대로 (지금 ${t.s}~${t.e})`);

    // 고른 상태에서 빈 칸 누름 = 선택만 풀림(빠른 입력 안 뜸)
    await m.waitForTimeout(500);
    if (!(await m.locator('.fc-event-selected').count())) { // 크기 바꾼 뒤 다시 그리면서 선택이 풀렸으면 다시 꾹
      b = await me.boundingBox();
      await touch('touchStart', b.x + b.width / 2, b.y + b.height / 2); await m.waitForTimeout(600); await touch('touchEnd'); await m.waitForTimeout(300);
    }
    assert.equal(await m.locator('.fc-event-selected').count(), 1, '일정이 골라진 상태');
    const lane = m.locator('td.fc-timegrid-slot-lane[data-time="14:00:00"]').first();
    await lane.evaluate((el) => el.scrollIntoView({ block: 'center' })); await m.waitForTimeout(300);
    const col = await m.locator(`td.fc-timegrid-col[data-date="${d}"]`).boundingBox(); const lb = await lane.boundingBox();
    await m.touchscreen.tap(col.x + col.width / 2, lb.y + lb.height / 2);
    await m.waitForTimeout(800);
    assert.equal(await m.getByTestId('quick-create').count(), 0, '고른 일정이 있을 때 빈 칸 누름 → 빠른 입력 안 뜸');
    assert.equal(await m.locator('.fc-event-selected').count(), 0, '선택만 풀림');
    // 아무것도 안 고른 상태에서 빈 칸 누름 = 예전처럼 빠른 입력
    await m.touchscreen.tap(col.x + col.width / 2, lb.y + lb.height / 2);
    const qc = m.getByTestId('quick-create'); await qc.waitFor();
    await qc.getByLabel('빠른 입력 제목').press('Escape'); await qc.waitFor({ state: 'detached' });
  } finally {
    await mc.close();
    await sql`update events set deleted_at = now() where id = ${r.id}`;
  }
}
