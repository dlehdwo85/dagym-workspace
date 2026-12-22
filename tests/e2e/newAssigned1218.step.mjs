// 대표 12/18 "다른 사람이 나한테 업무 배정할 때 … 앱이나 웹 켰을 때 확실하게 알 수 있도록":
// 다른 사람이 배정 → 웹을 열면 맨 위 띠 '새로 배정된 업무 n건' + 창(배정한 사람·마감) → [확인] → 업무가 확인됨 · 창을 닫아도 띠는 확인 전까지 남음
import assert from 'node:assert/strict';

export async function newAssigned1218({ browser, desk, ctx, sql, BASE }) {
  const t = await ctx.staffA.client.ok('POST', '/api/tasks', { title: 'E2E 새 배정 알림', assigneeId: ctx.ownerId, dueDate: '2027-07-07', dueTime: '15:00', approvalRequired: false });
  // 대표 12/22: 댓글·검토 요청·마감 연장도 같은 띠·창에 — 배정한 사람이 댓글을 남김 → 창의 '새 댓글' 묶음에
  await ctx.staffA.client.ok('POST', `/api/tasks/${t.id}/comments`, { body: 'E2E 확인함 댓글' });
  const pc = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: await desk.storageState() });
  try {
    await pc.addInitScript(() => { try { localStorage.setItem('wos_e2e_new_assigned', '1'); } catch {} });
    const p = await pc.newPage();
    await p.goto(BASE + '/');
    await p.getByTestId('new-assigned-bar').waitFor();
    const item = p.getByTestId('new-assigned-item').filter({ hasText: 'E2E 새 배정 알림' });
    await item.waitFor();
    assert.match(await item.innerText(), /님이 배정[\s\S]*마감/);
    const note = p.getByTestId('task-inbox-comment').getByTestId('task-inbox-item').filter({ hasText: 'E2E 새 배정 알림' });
    await note.waitFor();
    assert.match(await note.innerText(), /새 댓글[\s\S]*E2E 확인함 댓글/);
    assert.match(await p.getByTestId('new-assigned-bar').innerText(), /새 배정 \d+[\s\S]*댓글 \d+/);
    await p.screenshot({ path: 'docs/screens/new-assigned-1366.png' });
    // [나중에] → 창은 닫히고 띠는 남음, 새로 고침해도 이번 접속에선 창이 다시 안 뜸
    await p.getByRole('button', { name: '나중에' }).click();
    await item.waitFor({ state: 'detached' });
    await p.reload(); await p.getByTestId('new-assigned-bar').waitFor(); await p.waitForTimeout(800);
    assert.equal(await p.getByTestId('new-assigned-list').count(), 0, '[나중에] 뒤 같은 접속에서는 창이 다시 안 뜸');
    // 띠 누르면 창 → [확인]
    await p.getByTestId('new-assigned-bar').click();
    await item.getByTestId('new-assigned-ack').click();
    for (let i = 0; i < 30; i++) { const [r] = await sql`select assignee_ack_at from tasks where id = ${t.id}`; if (r.assignee_ack_at) break; await p.waitForTimeout(200); }
    assert.ok((await sql`select assignee_ack_at from tasks where id = ${t.id}`)[0].assignee_ack_at, '[확인] → 업무 확인됨');
    // 댓글 줄 [확인] → 그 알림 읽음
    await note.getByTestId('task-inbox-ack').click();
    for (let i = 0; i < 30; i++) { const [r] = await sql`select count(*)::int n from notifications where entity_id = ${t.id} and type = 'comment' and read_at is null`; if (!r.n) break; await p.waitForTimeout(200); }
    assert.equal((await sql`select count(*)::int n from notifications where entity_id = ${t.id} and type = 'comment' and read_at is null`)[0].n, 0, '댓글 [확인] → 읽음');
  } finally {
    await pc.close();
    await sql`update tasks set deleted_at = now() where id = ${t.id}`;
  }
}
