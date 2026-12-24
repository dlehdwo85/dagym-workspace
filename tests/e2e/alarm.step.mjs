// 로컬 10/20(대표) 알람처럼 울리기(웹): 설정 › 알림 '알람처럼 울리기' 기본값 3칸 · 업무 상세 알람 선택 · 알람 알림이 생기면 화면 맨 위 고정 띠(제목·[해제][10분 뒤][열기]) → [해제] 누르면 띠 사라지고 알림 '활동' 탭에 '알람 해제'
import assert from 'node:assert/strict';

export async function alarmFlow({ staff, ctx, sql, BASE, SHOTS }) {
  await staff.goto(`${BASE}/settings`);
  const d = staff.getByTestId('alarm-defaults'); await d.waitFor();
  assert.deepEqual([await d.getByTestId('alarm-events').isChecked(), await d.getByTestId('alarm-tasks').isChecked(), await d.getByTestId('alarm-important').isChecked()], [false, false, true], '기본값: 일정 끔·업무 끔·중요 켬');
  // 업무 상세: 알람 선택(중요 업무는 '기본(중요 → 켬)')
  const t = (await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E 알람 업무', assigneeId: ctx.staffA.id, orgUnitId: ctx.siteA, approvalRequired: false, priority: 'high', dueDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()), dueTime: '23:00' })).id;
  await staff.goto(`${BASE}/tasks/${t}?full=1`);
  await staff.getByTestId('details-toggle').click(); // 휴대폰은 '세부 정보' 접힘
  const sel = staff.getByTestId('task-alarm'); await sel.waitFor();
  assert.match(await sel.locator('option[value="default"]').innerText(), /중요 → 켬/);
  await sel.selectOption('on');
  let saved = null;
  for (let k = 0; k < 40 && saved !== true; k++) { saved = (await sql`select alarm from tasks where id = ${t}`)[0].alarm; if (saved !== true) await staff.waitForTimeout(250); }
  assert.equal(saved, true, '업무별 알람 켬 저장');
  // 알람 알림 → 띠(정기 실행 대신 같은 모양의 알림을 바로 넣음)
  const [n] = await sql`insert into notifications (user_id, type, title, body, link, entity_type, entity_id, meta, dedupe_key) values (${ctx.staffA.id}, 'due_soon', '1시간 뒤 마감: E2E 알람 업무', '오늘 23:00까지', ${`/tasks/${t}`}, 'task', ${t}, '{"kind":"due","alarm":true}'::jsonb, ${`e2e-alarm:${t}`}) returning id`;
  await staff.goto(`${BASE}/`);
  const bar = staff.getByTestId('alarm-bar'); await bar.waitFor({ timeout: 15000 });
  assert.match(await bar.innerText(), /1시간 뒤 마감: E2E 알람 업무/);
  assert.deepEqual(await bar.getByTestId('alarm-item').first().getByRole('button').allInnerTexts(), ['해제', '10분 뒤']);
  await staff.screenshot({ path: `${SHOTS}/142-alarm-bar.png` });
  // 대표 10/22: [10분 뒤] → 띠가 바로 사라지고, 새로고침해도 10분 동안 다시 뜨지 않음(전에는 다시 떴다) → 시간이 지나면 다시 뜸
  await bar.getByTestId('alarm-snooze').click();
  await bar.waitFor({ state: 'detached' });
  assert.ok(Date.parse((await sql`select meta->>'snoozeUntil' u from notifications where id = ${n.id}`)[0].u) > Date.now() + 8 * 60_000, '서버에 10분 숨김');
  await staff.reload(); await staff.waitForTimeout(2500);
  assert.equal(await staff.getByTestId('alarm-bar').count(), 0, '새로고침해도 10분 동안 띠 없음');
  await sql`update notifications set meta = meta || ${sql.json({ snoozeUntil: new Date(Date.now() - 1000).toISOString() })} where id = ${n.id}`;
  await staff.reload();
  await bar.waitFor({ timeout: 15000 });
  await bar.getByTestId('alarm-dismiss').click();
  await bar.waitFor({ state: 'detached' });
  assert.equal((await sql`select action_done from notifications where id = ${n.id}`)[0].action_done, '알람 해제');
  await staff.goto(`${BASE}/notifications`);
  await staff.getByTestId('notif-activity').click();
  await staff.getByTestId('activity-list').getByText(/알람 해제/).first().waitFor();
  // 378차(대표 11/06 '알람 울릴 때 열기 눌렀으면 알람 사라져야'): [열기] = 그 업무 화면 + 알람 해제 — 전에는 진동만 멈추고 띠가 남았다
  const [n2] = await sql`insert into notifications (user_id, type, title, body, link, entity_type, entity_id, meta, dedupe_key) values (${ctx.staffA.id}, 'due_soon', '30분 뒤 마감: E2E 알람 업무', '오늘 23:00까지', ${`/tasks/${t}`}, 'task', ${t}, '{"kind":"due","alarm":true}'::jsonb, ${`e2e-alarm-open:${t}`}) returning id`;
  await staff.goto(`${BASE}/`);
  await bar.waitFor({ timeout: 15000 });
  await bar.getByTestId('alarm-open').click();
  await bar.waitFor({ state: 'detached' });
  for (let k = 0; k < 40 && !staff.url().includes(t); k++) await staff.waitForTimeout(250);
  assert.ok(staff.url().includes(t), `[열기] → 업무 화면(전체 또는 오른쪽 패널 ?task=) (${staff.url()})`);
  let done = null;
  for (let k = 0; k < 40 && !done; k++) { done = (await sql`select action_done from notifications where id = ${n2.id}`)[0].action_done; if (!done) await staff.waitForTimeout(250); }
  assert.equal(done, '알람 해제', '[열기]도 해제');
  await staff.reload(); await staff.waitForTimeout(2000);
  assert.equal(await staff.getByTestId('alarm-bar').count(), 0, '새로고침해도 띠 없음');
  // 대표 12/24 '알람 전체 지우는 게 작동 안 함 · 겹쳐 있음': 알람이 여러 건이면 [모두 해제] 한 번에 전부 해제 · 띠는 열린 창(z-50)보다 아래
  const ns = [];
  for (const k of [1, 2]) ns.push((await sql`insert into notifications (user_id, type, title, body, link, entity_type, entity_id, meta, dedupe_key) values (${ctx.staffA.id}, 'due_soon', ${`오늘 마감: E2E 모두 해제 ${k}`}, '오늘까지 마감입니다', ${`/tasks/${t}`}, 'task', ${t}, '{"kind":"due","alarm":true}'::jsonb, ${`e2e-alarm-all:${t}:${k}`}) returning id`)[0].id);
  await staff.goto(`${BASE}/`);
  await bar.waitFor({ timeout: 15000 });
  for (let k = 0; k < 40 && (await bar.getByTestId('alarm-item').count()) < 2; k++) await staff.waitForTimeout(250);
  assert.match(await bar.getByTestId('alarm-head').innerText(), /알람 2건/);
  assert.ok(Number(await bar.evaluate((el) => getComputedStyle(el).zIndex)) < 50, '띠가 열린 창(z-50)을 덮지 않음');
  await bar.getByTestId('alarm-dismiss-all').click();
  await bar.waitFor({ state: 'detached' });
  for (const id of ns) {
    let d2 = null;
    for (let k = 0; k < 40 && !d2; k++) { d2 = (await sql`select action_done from notifications where id = ${id}`)[0].action_done; if (!d2) await staff.waitForTimeout(250); }
    assert.equal(d2, '알람 해제', '[모두 해제] = 전부 해제');
  }
  await staff.reload(); await staff.waitForTimeout(2000);
  assert.equal(await staff.getByTestId('alarm-bar').count(), 0, '모두 해제 뒤 새로고침해도 띠 없음');
}
