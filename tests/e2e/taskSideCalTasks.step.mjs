// 대표 12/23 '업무 스케줄은 우측에 안 보임': 업무 화면 오른쪽 캘린더에 마감일이 그 날인 업무도 보인다
// ① 시각 없는 업무 = '업무 마감' 줄 ② 시각 있는 업무 = 그 시각 '14:30 마감' ③ 끝난 업무는 안 보임 ④ 누르면 업무 창(상세)
import assert from 'node:assert/strict';

const kstToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

export async function taskSideCalTasks({ owner, ctx, BASE, SHOTS }) {
  const today = kstToday();
  const a = await ctx.owner.ok('POST', '/api/tasks', { title: '옆 캘린더 업무 시험 A', orgUnitId: ctx.siteA, assigneeId: ctx.ownerId, dueDate: today, approvalRequired: false });
  const b = await ctx.owner.ok('POST', '/api/tasks', { title: '옆 캘린더 업무 시험 B', orgUnitId: ctx.siteA, assigneeId: ctx.ownerId, dueDate: today, dueTime: '23:30', approvalRequired: false });
  const c = await ctx.owner.ok('POST', '/api/tasks', { title: '옆 캘린더 업무 시험 끝남', orgUnitId: ctx.siteA, assigneeId: ctx.ownerId, dueDate: today, approvalRequired: false });
  const ct = (await ctx.owner.ok('GET', `/api/tasks/${c.id}`)).task;
  await ctx.owner.ok('PATCH', `/api/tasks/${c.id}`, { status: 'done', version: ct.version });

  await owner.setViewportSize({ width: 1440, height: 900 });
  await owner.goto(`${BASE}/tasks?mode=list`);
  const side = owner.getByTestId('task-side-calendar');
  // 화면이 다 뜬 뒤(토글 단추가 보인 뒤) 열림 상태를 보고 닫혀 있을 때만 엶 — 뜨기 전에 누르면 열려던 캘린더를 닫아 버림
  const toggle = owner.getByTestId('task-cal-toggle');
  await toggle.waitFor();
  const opened = (await toggle.getAttribute('aria-pressed')) !== 'true';
  if (opened) await toggle.click();
  await side.waitFor();
  // 하루 보기·내 일정으로(이전 시험이 바꿨을 수 있음)
  await side.getByRole('button', { name: '하루', exact: true }).click();
  await side.getByRole('button', { name: '내 일정', exact: true }).click();
  const rowA = side.getByTestId('task-cal-task').filter({ hasText: '옆 캘린더 업무 시험 A' });
  const rowB = side.getByTestId('task-cal-task').filter({ hasText: '옆 캘린더 업무 시험 B' });
  await rowA.waitFor({ timeout: 15_000 });
  assert.match(await rowA.textContent(), /업무 마감/);
  assert.match(await rowB.textContent(), /23:30 마감/);
  assert.equal(await side.getByTestId('task-cal-task').filter({ hasText: '옆 캘린더 업무 시험 끝남' }).count(), 0, '끝난 업무는 안 보임');
  await owner.screenshot({ path: `${SHOTS}/task-side-cal-tasks-1440.png` });
  await rowA.click();
  await owner.locator('[data-testid="task-panel"],[data-testid="global-task-panel"]').getByText('옆 캘린더 업무 시험 A').first().waitFor({ timeout: 10_000 }); // 업무 창(상세)
  await owner.keyboard.press('Escape');
  if (opened && (await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click(); // 다음 시험을 위해 처음 상태로
  // 대표 12/29 '우측에 캘린더 표기도 기본으로': 예전에 닫아 둔 기기도 한 번은 켠 채로 시작 · 그 뒤에 닫으면 닫힌 채로 기억
  await owner.evaluate(() => { localStorage.setItem('wos_task_cal', '0'); localStorage.removeItem('wos_task_cal_base'); });
  await owner.reload(); await toggle.waitFor();
  await side.waitFor({ timeout: 10_000 });
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true', "예전 '닫음' 기록이 있어도 넓은 화면은 켠 채로 시작");
  await toggle.click(); await side.waitFor({ state: 'detached' });
  await owner.reload(); await toggle.waitFor(); await owner.waitForTimeout(800);
  assert.equal(await side.count(), 0, '한 번 초기화한 뒤에 닫은 것은 기억');
  if (!opened) { await toggle.click(); await side.waitFor(); } // 다음 시험을 위해 처음 상태로
  for (const id of [a.id, b.id]) { const t = (await ctx.owner.ok('GET', `/api/tasks/${id}`)).task; await ctx.owner.ok('PATCH', `/api/tasks/${id}`, { status: 'done', version: t.version }).catch(() => {}); }
}
