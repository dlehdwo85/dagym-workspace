// #180 대표 12/04 확정 B 검토 흐름: '내가 요청한 업무' 맨 위 [검토할 것]·[최근 완료] 묶음 — 그 자리에서 [완료 확인]·[다시 열기] · 업무 상세의 요청자 [다시 열기(보완 요청)]
// #182 데스크톱 12/04 보안: 볼 수 없는 상위·선행 업무는 이름 대신 '상위 업무 있음'·'볼 권한이 없는 업무'(링크 없음)
// 묶음·상세 띠는 1366/390 에서 글자·칸 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function reviewFlow({ owner, staff, ctx, sql, BASE, SHOTS }) {
  const A = ctx.staffA.client;
  const mk = async (b) => (await ctx.owner.ok('POST', '/api/tasks', { approvalRequired: false, orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id, ...b })).id;
  const st = async (id) => (await sql`select status from tasks where id = ${id}`)[0].status;
  const done = await mk({ title: '검토 흐름 — 담당자가 바로 끝낸 업무' });
  await A.ok('PATCH', `/api/tasks/${done}`, { status: 'done' });
  const rv = await mk({ title: '검토 흐름 — 검토 요청한 업무' });
  await A.ok('PATCH', `/api/tasks/${rv}`, { status: 'review' });
  const det = await mk({ title: '검토 흐름 — 상세에서 다시 열 업무' });
  await A.ok('PATCH', `/api/tasks/${det}`, { status: 'done' });

  // ① '내가 요청한 업무' 맨 위 묶음
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(BASE + '/tasks?view=requested');
  const box = owner.getByTestId('review-box'); await box.waitFor();
  const todo = box.locator('[data-testid="review-box-row"][data-title="검토 흐름 — 검토 요청한 업무"]');
  const fin = box.locator('[data-testid="review-box-done-row"][data-title="검토 흐름 — 담당자가 바로 끝낸 업무"]');
  await todo.waitFor(); await fin.waitFor();
  await todo.getByText('이직원').waitFor();
  const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, overlapText(ov));
  await owner.screenshot({ path: `${SHOTS}/180-review-box.png` });
  await owner.setViewportSize({ width: 390, height: 844 });
  await box.waitFor();
  const ov2 = await findOverlaps(owner); assert.equal(ov2.issues.length, 0, overlapText(ov2));
  for (const r of [todo, fin]) { const b = await r.boundingBox(); assert.ok(b && b.x >= 0 && b.x + b.width <= 390.5, `줄이 화면 안 (${b?.x}+${b?.width})`); }
  await owner.screenshot({ path: `${SHOTS}/180-review-box-390.png` });
  await owner.setViewportSize({ width: 1366, height: 900 });

  // ② [완료 확인] — 그 자리에서 최종 완료
  await todo.getByTestId('review-box-approve').click();
  await owner.getByText('최종 완료 처리했습니다').waitFor();
  await todo.waitFor({ state: 'detached' });
  assert.equal(await st(rv), 'done');

  // ③ [다시 열기] — 이유를 적어야 열림(빈 값이면 그대로) → 진행 중 + 담당자 알림 + 댓글
  owner.once('dialog', (d) => d.accept('   '));
  await fin.getByTestId('review-box-reopen').click();
  await owner.waitForTimeout(400);
  assert.equal(await st(done), 'done', '이유 없이 누르면 그대로');
  let asked = '';
  owner.once('dialog', (d) => { asked = d.message(); d.accept('표 3 숫자를 다시 확인해 주세요'); });
  await fin.getByTestId('review-box-reopen').click();
  await owner.getByText('다시 열었습니다 — 담당자에게 알렸습니다').waitFor();
  assert.match(asked, /다시 열 이유/);
  await fin.waitFor({ state: 'detached' });
  assert.equal(await st(done), 'in_progress');
  const [n] = await sql`select title, body from notifications where user_id = ${ctx.staffA.id} and type = 'review_result' and entity_id = ${done} order by created_at desc limit 1`;
  assert.equal(n.title, '보완 요청: 검토 흐름 — 담당자가 바로 끝낸 업무'); assert.match(n.body, /표 3 숫자를 다시 확인해 주세요/);
  assert.equal((await sql`select count(*)::int n from comments where task_id = ${done} and body like '[보완 요청]%'`)[0].n, 1, '이유는 댓글로도 남음');

  // ④ 업무 상세 — 요청자에게 [다시 열기(보완 요청)] 띠
  await owner.goto(`${BASE}/tasks/${det}`);
  const band = owner.getByTestId('requester-reopen'); await band.waitFor();
  await band.getByText('이직원님이 완료했습니다').waitFor();
  const ov3 = await findOverlaps(owner); assert.equal(ov3.issues.length, 0, overlapText(ov3));
  await owner.setViewportSize({ width: 390, height: 844 });
  await band.waitFor();
  const ov4 = await findOverlaps(owner); assert.equal(ov4.issues.length, 0, overlapText(ov4));
  await owner.screenshot({ path: `${SHOTS}/180-requester-reopen-390.png` });
  await owner.setViewportSize({ width: 1366, height: 900 });
  owner.once('dialog', (d) => d.accept('사진 한 장 더 붙여 주세요'));
  await band.getByTestId('requester-reopen-run').click();
  await band.waitFor({ state: 'detached' });
  assert.equal(await st(det), 'in_progress');

  // ⑤ #182 — 볼 수 없는 상위·선행 업무는 이름이 안 나옴(휴대폰 직원 화면)
  const secretParent = await mk({ title: '직원에게 비공개인 상위 업무', orgUnitId: ctx.siteB, assigneeId: ctx.staffB.id });
  const secretDep = await mk({ title: '직원에게 비공개인 선행 업무', orgUnitId: ctx.siteB, assigneeId: ctx.staffB.id });
  const child = await mk({ title: '이직원이 맡은 하위 업무', orgUnitId: ctx.siteB, parentId: secretParent });
  const withDep = await mk({ title: '이직원 업무(숨은 선행)', dependsOn: [secretDep] });
  await staff.goto(`${BASE}/tasks/${child}`);
  await staff.getByTestId('parent-hidden').waitFor();
  assert.equal((await staff.getByTestId('parent-hidden').innerText()).trim(), '상위 업무 있음');
  assert.equal(await staff.getByText('직원에게 비공개인 상위 업무').count(), 0, '상위 업무 이름 없음');
  assert.equal(await staff.locator(`a[href="/tasks/${secretParent}"]`).count(), 0, '링크도 없음');
  await staff.goto(`${BASE}/tasks/${withDep}`);
  const dep = staff.getByTestId('dep-hidden'); await dep.waitFor();
  assert.equal((await dep.innerText()).trim(), '볼 권한이 없는 업무');
  assert.equal(await staff.getByText('직원에게 비공개인 선행 업무').count(), 0, '선행 업무 이름 없음');
  const ov5 = await findOverlaps(staff); assert.equal(ov5.issues.length, 0, overlapText(ov5));
  await staff.screenshot({ path: `${SHOTS}/182-dep-hidden-390.png` });
  // 볼 수 있는 사람(대표)에게는 그대로 이름·링크
  await owner.goto(`${BASE}/tasks/${withDep}`);
  // 뒤 업무 목록에도 같은 이름 링크가 보일 수 있어(전체 시험 순서에서는 대표 목록에 이 업무가 있음) 상세 영역 안에서 찾음
  await owner.getByTestId('plan-area').locator(`a[href="/tasks/${secretDep}"]`).getByText('직원에게 비공개인 선행 업무').waitFor();
}
