// #184 대표 12/04 설계 1): 관리 › 부서·팀 › [공개 방식] 세 가지(자기 부서·팀만 / 부서·팀별 / 회사 전체) — 대표가 '자기 부서·팀만'으로 바꾸면
// 다른 현장 직원에게 '회사 전체'로 열어 둔 업무가 닫히고, 업무 상세의 '공개 범위' 칸이 사라짐 → 부서·팀별로 되돌림(뒤 시험에 영향 없게 늘 되돌림) · 1366/390 겹침 0
import assert from 'node:assert/strict';
import { Client } from '../helpers.mjs';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function ownOnly({ owner, ctx, sql, BASE, SHOTS }) {
  const t = (await ctx.owner.ok('POST', '/api/tasks', { title: '판교 회사 전체 공지(자기 팀만 시험)', assigneeId: ctx.staffB.id, orgUnitId: ctx.siteB })).id;
  await sql`update tasks set team_id = null where id = ${t}`; // 담당자 B 의 주 소속 팀(orgTree '수도권1팀')이 격리 팀이면 회사 전체로 열어도 안 넓어짐 — 이 시험은 팀 없는 지점 업무로
  await ctx.owner.ok('PUT', `/api/tasks/${t}/share`, { share: 'company' });
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'e2e-own184@dagym.test', name: '자기팀시험직원', role: 'staff', orgUnitIds: [ctx.siteA] });
  const viewer = new Client('own184');
  await viewer.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'own184-pass-1234', ai: true });
  try {
    assert.equal((await viewer.req('GET', `/api/tasks/${t}`)).status, 200, "부서·팀별: '회사 전체'로 연 업무는 다른 현장 직원도 봄");
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(BASE + '/admin/users?tab=teams');
    const open = owner.getByTestId('share-mode-open'); await open.waitFor();
    assert.match(await open.innerText(), /공개 방식: 부서·팀별/);
    await open.click();
    const dlg = owner.getByTestId('share-mode-dialog'); await dlg.waitFor();
    for (const m of ['own', 'team', 'company']) await dlg.getByTestId(`share-mode-${m}`).waitFor();
    await dlg.getByTestId('share-mode-own').click();
    const pv = dlg.getByTestId('share-mode-preview'); await pv.waitFor();
    assert.match(await pv.innerText(), /업무 \d+건/);
    const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, overlapText(ov));
    await owner.screenshot({ path: `${SHOTS}/184-own-only-dialog.png` });
    await owner.setViewportSize({ width: 390, height: 844 });
    await dlg.getByTestId('share-mode-save').waitFor();
    const ov2 = await findOverlaps(owner); assert.equal(ov2.issues.length, 0, overlapText(ov2));
    await owner.screenshot({ path: `${SHOTS}/184-own-only-dialog-390.png` });
    await owner.setViewportSize({ width: 1366, height: 900 });
    await dlg.getByTestId('share-mode-save').click();
    await owner.getByTestId('confirm-ok').click();
    await owner.waitForFunction(() => /자기 부서·팀만/.test(document.querySelector('[data-testid="share-mode-open"]')?.textContent ?? ''));
    assert.equal((await viewer.req('GET', `/api/tasks/${t}`)).status, 404, "자기 부서·팀만: 다른 현장의 '회사 전체' 업무가 닫힘");
    assert.equal((await ctx.staffB.client.req('GET', `/api/tasks/${t}`)).status, 200, '담당자는 그대로');
    // 업무 상세: '공개 범위' 칸이 없음(회사 공유 길이 닫혀 있어 고를 것이 없음)
    await owner.goto(`${BASE}/tasks/${t}`);
    await owner.getByTestId('detail-requester').waitFor();
    assert.equal(await owner.getByTestId('detail-share').count(), 0, "'공개 범위' 칸 없음");
    const ov3 = await findOverlaps(owner); assert.equal(ov3.issues.length, 0, overlapText(ov3));
  } finally {
    await ctx.owner.req('PUT', '/api/org/share-mode', { mode: 'team' });
  }
  assert.equal((await ctx.owner.ok('GET', '/api/org/share-mode')).mode, 'team');
  assert.equal((await viewer.req('GET', `/api/tasks/${t}`)).status, 200, '되돌리면 예전 그대로');
}
