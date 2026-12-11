// #285 대표 12/10 "완료에서 공동 업무는 보이지 않음": 완료 보기 달마다 맨 위 '공동 업무 n건' 묶음 — 사람별 묶음에서는 빠지고 '공동 업무 n건은 위 묶음에' 안내 · 휴대폰 폭 겹침 없음
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function done285({ browser, desk, owner, ctx, BASE, SHOTS }) {
  const id = (await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E285 공동 완료 업무', assigneeId: ctx.ownerId, coAssigneeIds: [ctx.staffA.id], orgUnitId: ctx.hq, approvalRequired: false })).id;
  await ctx.owner.ok('PATCH', `/api/tasks/${id}`, { status: 'done', finish: true }); // 공동 업무는 finish = 업무 전체 완료(아니면 내 몫만)
  const solo = (await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E285 혼자 완료 업무', assigneeId: ctx.ownerId, orgUnitId: ctx.hq, approvalRequired: false })).id;
  await ctx.owner.ok('PATCH', `/api/tasks/${solo}`, { status: 'done' });
  // CI 12/10(전체 실행에서만 못 찾음): 앞 단계가 남긴 화면 폭·거르기와 상관없이 — 1280 폭, 주소로 '완료' 보기를 바로 엶(칩을 누르면 이미 완료 보기일 때 꺼짐)
  await owner.setViewportSize({ width: 1280, height: 900 });
  await owner.goto(BASE + '/tasks?view=done');
  const collab = owner.getByTestId('done-collab').first();
  await collab.waitFor({ timeout: 20_000 });
  await collab.locator(`[data-row="${id}"]`).waitFor();
  assert.ok(Number((await collab.getByTestId('done-collab-count').innerText()).replace(/\D/g, '')) >= 1, '공동 업무 건수 배지');
  assert.equal(await owner.getByTestId('task-groups').locator(`[data-row="${id}"]`).count(), 1, '공동 업무는 맨 위 묶음에만(사람별 묶음에 겹쳐 나오지 않음)');
  assert.equal(await collab.locator(`[data-row="${solo}"]`).count(), 0, '혼자 맡은 업무는 공동 묶음에 없음');
  await owner.getByTestId('done-collab-note').first().waitFor();
  await owner.screenshot({ path: `${SHOTS}/done285-collab-1280.png` });
  // 휴대폰 폭(412): 묶음 머리·안내 줄이 겹치지 않음
  const c = await browser.newContext({ viewport: { width: 412, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', storageState: await desk.storageState() });
  try {
    const p = await c.newPage(); await p.goto(BASE + '/tasks?view=done');
    await p.getByTestId('done-collab').first().waitFor({ timeout: 20_000 });
    const res = await findOverlaps(p); const mine = res.issues.filter((x) => /공동 업무|위 묶음|done-collab/.test(`${x.a} ${x.b}`));
    assert.equal(mine.length, 0, `412 공동 업무 묶음 겹침: ${overlapText({ issues: mine })}`);
    await p.screenshot({ path: `${SHOTS}/done285-collab-412.png` });
  } finally { await c.close(); }
}
