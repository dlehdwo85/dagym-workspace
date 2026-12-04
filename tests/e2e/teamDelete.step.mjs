// #175 대표 12/04 '부서·팀을 만들어 둔 걸 없애려는데 보관 기능밖에 없음' — 부서·팀 탭 [삭제] 창: 빈 것은 바로 삭제 · 걸린 것은 건수와 옮길 곳(합치기)
// · 보관한 부서·팀 목록에서 되살리기 · 창은 1366/390 에서 글자·칸 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function teamDelete({ owner, ctx, sql, BASE, SHOTS }) {
  const mk = async (b) => (await ctx.owner.ok('POST', '/api/teams', { members: [], ...b })).id;
  await mk({ name: '잘못 만든 시험팀' });
  const into = await mk({ name: '삭제시험부', kind: 'dept' });
  const from = await mk({ name: '삭제시험1팀', parentId: into, members: [{ userId: ctx.staffA.id, lead: true }] });
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '삭제 시험 팀 업무', orgUnitId: ctx.hq, assigneeId: ctx.ownerId, approvalRequired: false });
  await sql`update tasks set team_id = ${from} where id = ${t.id}`;
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(BASE + '/admin/users?tab=teams');
  const tree = owner.getByTestId('team-tree'); await tree.waitFor();
  const card = (n) => tree.locator(`[data-testid="team-card"][data-name="${n}"]`);

  // ① 빈 팀 — 바로 삭제(되돌릴 수 없음 확인 칸)
  await card('잘못 만든 시험팀').getByTestId('team-delete-open').click();
  const dlg = owner.getByTestId('team-delete'); await dlg.waitFor();
  await dlg.getByTestId('team-delete-empty').waitFor();
  assert.equal(await dlg.getByTestId('team-delete-target').count(), 0, '빈 팀은 옮길 곳을 묻지 않음');
  assert.equal(await dlg.getByTestId('team-delete-run').isDisabled(), true, '확인 칸 전에는 못 누름');
  await dlg.getByTestId('team-delete-sure').locator('input').check();
  await dlg.getByTestId('team-delete-run').click();
  await dlg.waitFor({ state: 'detached' });
  await owner.getByText("'잘못 만든 시험팀'을 삭제했습니다").waitFor();
  await card('잘못 만든 시험팀').waitFor({ state: 'detached' });

  // ② 걸린 팀 — 무엇이 몇 건인지 → 옮길 곳 고르기 → 합치고 삭제
  await card('삭제시험1팀').getByTestId('team-delete-open').click();
  await dlg.waitFor();
  await dlg.getByTestId('team-usage-members').getByText('1명').waitFor();
  await dlg.getByTestId('team-usage-tasks').getByText('1건').waitFor();
  await dlg.getByTestId('team-delete-sure').locator('input').check();
  assert.equal(await dlg.getByTestId('team-delete-run').isDisabled(), true, '옮길 곳을 고르기 전에는 못 누름');
  await dlg.getByTestId('team-delete-target').selectOption({ label: '삭제시험부 (부서)' });
  await dlg.getByTestId('team-delete-run').getByText('합치고 삭제').waitFor();
  const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, overlapText(ov));
  await owner.screenshot({ path: `${SHOTS}/175-team-delete.png` });
  await owner.setViewportSize({ width: 390, height: 844 });
  const ov2 = await findOverlaps(owner); assert.equal(ov2.issues.length, 0, overlapText(ov2));
  await owner.screenshot({ path: `${SHOTS}/175-team-delete-390.png` });
  await owner.setViewportSize({ width: 1366, height: 900 });
  await dlg.getByTestId('team-delete-run').click();
  await dlg.waitFor({ state: 'detached' });
  await owner.getByText("'삭제시험1팀'을 '삭제시험부'에 합치고 삭제했습니다").waitFor();
  await card('삭제시험1팀').waitFor({ state: 'detached' });
  const [m] = await sql`select is_primary from team_members where team_id = ${into} and user_id = ${ctx.staffA.id}`;
  assert.ok(m, '구성원은 옮긴 곳으로');
  assert.equal((await sql`select team_id from tasks where id = ${t.id}`)[0].team_id, into, '업무도 옮김');

  // ⑤ 보관한 부서·팀 — 목록에 보이고 되살리기
  const kept = await mk({ name: '보관 시험팀', parentId: into });
  await ctx.owner.ok('PATCH', `/api/teams/${kept}`, { archived: true });
  await owner.reload(); await tree.waitFor();
  const box = owner.getByTestId('teams-archived');
  await box.getByText(/보관한 부서·팀 \d+곳/).click();
  const row = box.getByTestId('team-archived-row').filter({ hasText: '보관 시험팀' });
  await row.getByText('삭제시험부 아래').waitFor();
  await owner.screenshot({ path: `${SHOTS}/175-team-archived.png` });
  await row.getByTestId('team-restore').click();
  await owner.getByText("'보관 시험팀'을 되살렸습니다").waitFor();
  await card('보관 시험팀').waitFor();
  assert.equal(await box.getByTestId('team-archived-row').filter({ hasText: '보관 시험팀' }).count(), 0, '되살린 것은 보관 목록에서 빠짐');
}
