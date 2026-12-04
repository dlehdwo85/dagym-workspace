// #183 대표 12/04: ① 업무별 '검토 필수' — 요청자가 상세에서 켜고 끔 ② 현장 직원 → 본사 직원 업무 요청(담당자 고르기에만 본사 사람, 협업자 고르기에는 없음)
// ③ 업무 줄 표시: 본사 요청 · 본사에 요청 · 검토 필수(휴대폰은 아이콘만) — 1366/390 글자·칸 겹침 0
import assert from 'node:assert/strict';
import { Client, seoulToday } from '../helpers.mjs';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function hqRequest({ owner, staff, ctx, sql, BASE, SHOTS }) {
  // 본사 조직의 일반 직원(대표·관리자가 아님) — 현장 직원의 사람 목록에는 원래 없는 사람
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'hqstaff183@dagym.test', name: '한본사', role: 'staff', orgUnitIds: [ctx.hq] });
  const H = new Client('hqstaff183');
  await H.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'hqstaff183-pass-1234', ai: true });
  const hqId = (await H.ok('GET', '/api/auth/me')).user.id;
  const A = ctx.staffA.client;
  const today = seoulToday();
  const mk = async (c, b) => (await c.ok('POST', '/api/tasks', { approvalRequired: false, orgUnitId: ctx.siteA, dueDate: today, ...b })).id;
  const up = await mk(A, { title: '표시183 본사에 비품 구매를 요청합니다', assigneeId: hqId, reviewRequired: true });
  const down = await mk(ctx.owner, { title: '표시183 본사가 준 점검표 제출', assigneeId: ctx.staffA.id });
  const self = await mk(A, { title: '표시183 내가 만든 업무', assigneeId: ctx.staffA.id });
  const q = encodeURIComponent('표시183');

  // ① 휴대폰 직원 목록 — 요청 방향·검토 필수 표시는 아이콘만(글자는 화면 읽기용)
  await staff.goto(`${BASE}/tasks?view=all&q=${q}`);
  const rowUp = staff.locator(`[data-row="${up}"]`), rowDown = staff.locator(`[data-row="${down}"]`);
  await rowUp.waitFor(); await rowDown.waitFor();
  const upMark = rowUp.getByTestId('row-mark-dir');
  assert.equal(await upMark.getAttribute('data-dir'), 'up');
  assert.equal(await rowDown.getByTestId('row-mark-dir').getAttribute('data-dir'), 'down');
  await rowUp.getByTestId('row-mark-review').waitFor();
  assert.equal(await staff.locator(`[data-row="${self}"]`).getByTestId('row-mark-dir').count(), 0, '내가 나에게 준 업무에는 표시 없음');
  for (const m of [upMark, rowUp.getByTestId('row-mark-review')]) { const b = await m.boundingBox(); assert.ok(b && b.width <= 30, `휴대폰은 아이콘만(${b?.width}px)`); }
  const ov1 = await findOverlaps(staff); assert.equal(ov1.issues.length, 0, overlapText(ov1));
  await staff.screenshot({ path: `${SHOTS}/183-row-marks-390.png` });

  // ② PC 대표(본사) 목록 — '본사에 요청'·'검토 필수' 글자 칩, 본사 → 현장('본사 요청')은 본사 사람에게 숨김
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(`${BASE}/tasks?view=all&q=${q}`);
  const oUp = owner.locator(`[data-row="${up}"]`); await oUp.waitFor();
  assert.equal((await oUp.getByTestId('row-mark-dir').innerText()).trim(), '본사에 요청');
  assert.equal((await oUp.getByTestId('row-mark-review').innerText()).trim(), '검토 필수');
  assert.equal(await owner.locator(`[data-row="${down}"]`).getByTestId('row-mark-dir').count(), 0);
  const ov2 = await findOverlaps(owner); assert.equal(ov2.issues.length, 0, overlapText(ov2));
  await owner.screenshot({ path: `${SHOTS}/183-row-marks-1366.png` });

  // ③ 직원(요청자)이 상세에서 검토 필수를 끄고 켬
  await staff.goto(`${BASE}/tasks/${up}`);
  await staff.getByTestId('details-toggle').click(); // 휴대폰은 '세부 정보' 접힘
  const tg = staff.getByTestId('review-required-toggle'); await tg.waitFor();
  assert.equal(await tg.getAttribute('aria-checked'), 'true');
  const ov3 = await findOverlaps(staff); assert.equal(ov3.issues.length, 0, overlapText(ov3));
  await staff.screenshot({ path: `${SHOTS}/183-review-toggle-390.png` });
  await tg.click();
  await staff.getByText('검토 필수를 껐습니다').waitFor();
  await staff.locator('[data-testid="review-required-toggle"][aria-checked="false"]').waitFor(); // 알림 뒤 다시 불러와 상태 글자가 바뀜
  assert.equal((await staff.getByTestId('review-required-state').innerText()).trim(), '꺼짐');
  assert.equal((await sql`select review_required from tasks where id = ${up}`)[0].review_required, false);
  await tg.click();
  await staff.getByText('검토 필수를 켰습니다').waitFor();
  await staff.locator('[data-testid="review-required-toggle"][aria-checked="true"]').waitFor();
  assert.equal((await sql`select review_required from tasks where id = ${up}`)[0].review_required, true);

  // ④ 담당자 고르기에만 본사 사람(본사 표시) — 협업자 고르기에는 없음 → 골라서 요청
  await staff.goto(`${BASE}/tasks/${self}`);
  await staff.getByTestId('details-toggle').click();
  const add = staff.locator('select[aria-label="담당자 추가"]'); await add.waitFor(); // 요약 줄 [+] 단추도 같은 이름이라 선택 칸만
  const opt = add.locator('option', { hasText: '한본사' });
  assert.equal(await opt.count(), 1, '담당자 추가 목록에 본사 직원');
  assert.match(await opt.innerText(), /\(본사\)/);
  assert.equal(await staff.locator('select[aria-label="사람 추가"]').locator('option', { hasText: '한본사' }).count(), 0, '협업자(사람 추가) 목록에는 없음');
  await add.selectOption(hqId);
  await staff.locator(`[data-testid="assignee-chip"][data-user="${hqId}"]`).waitFor();
  assert.equal((await sql`select count(*)::int n from task_assignees where task_id = ${self} and user_id = ${hqId}`)[0].n, 1);
  // 담당자(본사 직원)에게는 켜고 끄는 단추가 없고 상태만 보임
  assert.equal((await H.req('PATCH', `/api/tasks/${up}`, { reviewRequired: false })).status, 403);
}
