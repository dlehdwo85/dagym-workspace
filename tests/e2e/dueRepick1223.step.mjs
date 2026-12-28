// 대표 12/23 '업무에서 마감일 다시 설정하려고 눌렀는데 오늘 날짜로 안 바뀌어 있었음':
// 지난 마감 업무의 마감 칩을 누르면 날짜 칸이 오늘에서 시작(지금 마감은 '지났습니다'로 안내) · 앞으로의 마감은 그 날짜 그대로
import assert from 'node:assert/strict';

const kst = (n = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() + n * 864e5));

export async function dueRepick1223({ owner, ctx, BASE }) {
  const past = await ctx.owner.ok('POST', '/api/tasks', { title: '마감 다시 고르기 시험(지남)', orgUnitId: ctx.siteA, assigneeId: ctx.ownerId, dueDate: kst(-3), approvalRequired: false });
  const fut = await ctx.owner.ok('POST', '/api/tasks', { title: '마감 다시 고르기 시험(앞으로)', orgUnitId: ctx.siteA, assigneeId: ctx.ownerId, dueDate: kst(5), approvalRequired: false });
  await owner.setViewportSize({ width: 1440, height: 900 });
  await owner.goto(`${BASE}/tasks?mode=list`);
  for (const [t, want, note] of [[past, kst(0), true], [fut, kst(5), false]]) {
    const row = owner.locator(`[data-task-id="${t.id}"]`).first(); await row.waitFor({ timeout: 20_000 });
    await row.getByTestId('due-picker').click();
    const pop = owner.locator('[data-popover]').last(); await pop.waitFor();
    assert.equal(await pop.getByTestId('due-date-input').inputValue(), want, `날짜 칸 시작 = ${want}`);
    assert.equal(await pop.getByTestId('due-now').count(), note ? 1 : 0);
    await owner.keyboard.press('Escape');
    const cur = (await ctx.owner.ok('GET', `/api/tasks/${t.id}`)).task;
    assert.equal(cur.due_date, t === past ? kst(-3) : kst(5), '칩을 열기만 해서는 마감이 바뀌지 않음');
  }
  // 미리 보인 오늘 날짜를 그대로 쓰는 단추 → 마감이 오늘로
  const row = owner.locator(`[data-task-id="${past.id}"]`).first();
  await row.getByTestId('due-picker').click();
  await owner.locator('[data-popover]').last().getByTestId('due-apply-draft').click();
  await owner.waitForFunction(async ([id, d]) => (await (await fetch(`/api/tasks/${id}`)).json()).task?.due_date === d, [past.id, kst(0)], { timeout: 10_000 });
  // 대표 12/29 '1일 지남을 오늘 날짜로 마감 지으려 했는데 불가함': 지난 마감 칩에서 시각만 골라도 날짜 칸에 보이는 오늘이 함께 저장(예전: 시각만 저장돼 계속 '지남')
  const late = await ctx.owner.ok('POST', '/api/tasks', { title: '마감 다시 고르기 시험(시각만)', orgUnitId: ctx.siteA, assigneeId: ctx.ownerId, dueDate: kst(-1), dueTime: '19:30', approvalRequired: false });
  await owner.goto(`${BASE}/tasks?mode=list`);
  const row2 = owner.locator(`[data-task-id="${late.id}"]`).first(); await row2.waitFor({ timeout: 20_000 });
  await row2.getByTestId('due-picker').click();
  const pop2 = owner.locator('[data-popover]').last(); await pop2.waitFor();
  assert.match(await pop2.getByTestId('due-apply-draft').innerText(), /\(오늘\)로 바꾸기/, '지난 마감: [마감을 ○/○(오늘)로 바꾸기] 단추');
  await pop2.getByRole('button', { name: '12:00', exact: true }).first().click();
  await owner.waitForFunction(async ([id, d]) => { const t = (await (await fetch(`/api/tasks/${id}`)).json()).task; return t?.due_date === d && String(t?.due_time ?? '').slice(0, 5) === '12:00'; }, [late.id, kst(0)], { timeout: 10_000 });
  await owner.keyboard.press('Escape');
  // 업무 상세: 시각 칸은 마감 창 밖에 있어 날짜를 함께 보낼 수 없음 → 지난 마감에 시각만 바꾸면 안내 띠 [오늘로 바꾸기]
  const late2 = await ctx.owner.ok('POST', '/api/tasks', { title: '마감 다시 고르기 시험(상세 시각만)', orgUnitId: ctx.siteA, assigneeId: ctx.ownerId, dueDate: kst(-1), dueTime: '19:30', approvalRequired: false });
  await owner.goto(`${BASE}/tasks/${late2.id}`);
  await owner.getByTestId('sum-due').first().click(); // 세부 정보를 펼치고 마감 창을 엶
  await owner.locator('[data-popover]').last().waitFor(); await owner.keyboard.press('Escape');
  const sel = owner.locator('select[aria-label="마감 시각"]').first(); await sel.waitFor();
  await sel.selectOption('14:00');
  const hint = owner.getByTestId('toast').filter({ hasText: '그대로입니다' }).first(); await hint.waitFor({ timeout: 10_000 });
  assert.equal((await ctx.owner.ok('GET', `/api/tasks/${late2.id}`)).task.due_date, kst(-1), '시각만 바꾼 직후에는 마감일 그대로(안내만)');
  await hint.getByRole('button', { name: '오늘로 바꾸기' }).click();
  await owner.waitForFunction(async ([id, d]) => { const t = (await (await fetch(`/api/tasks/${id}`)).json()).task; return t?.due_date === d && String(t?.due_time ?? '').slice(0, 5) === '14:00'; }, [late2.id, kst(0)], { timeout: 10_000 });
  for (const t of [past, fut, late, late2]) { const c = (await ctx.owner.ok('GET', `/api/tasks/${t.id}`)).task; await ctx.owner.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done', version: c.version }).catch(() => {}); }
}
