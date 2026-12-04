// 대표 10/23 #475 업무 공동 배정 + 10/24 다시 설계('담당자 칸 하나에 모두 나란히 · 누구나 내 몫 완료 · 모두 끝나면 완료'):
// 업무 등록 시트에서 여러 명 = 기본 '함께 담당'(1건, 완료 규칙 칸 없음) → 상세 '담당자' 칸 하나에 칩 3개(빼기·[+] 추가) → 담당자별 묶음에 같이
// → 휴대폰(함께 맡은 직원) 상태 칩 '· 0/3' → [내 몫 완료] → '내 몫 완료 · 1/3'(흐리게, 목록에 남음) · 상세 '담당 3명 중 1명 완료'. 서버 규칙은 API 시험 co-assign
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function coAssign({ owner, staff, ctx, sql, BASE, SHOTS }) {
  // 팀 소속 작성자는 시트가 열릴 때 '내 팀' 태그가 붙는다 — 그래도 '함께 담당'은 고른 사람이 담당(전체 E2E 에서 팀 경로로 빠졌던 것)
  if (!(await sql`select 1 from team_members where user_id = ${ctx.ownerId}`).length) {
    const [tm] = await sql`insert into teams (tenant, name) values ('default', 'E2E 공동 담당 팀') returning id`;
    await sql`insert into team_members (team_id, user_id) values (${tm.id}, ${ctx.ownerId})`;
  }
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(BASE + '/tasks');
  await owner.getByTestId('create-menu').click();
  await owner.getByRole('menuitem', { name: /업무/ }).first().click();
  const dlg = owner.getByRole('dialog', { name: '업무 등록' });
  await dlg.getByLabel('제목').fill('E2E 공동 담당 점검');
  await dlg.getByLabel('담당자', { exact: true }).selectOption({ label: '최매니저' });
  await dlg.getByTestId('multi-assignee').getByRole('button', { name: /담당자 여러 명/ }).click();
  await dlg.getByTestId('multi-assignee').getByRole('button', { name: '이직원' }).click();
  await dlg.getByTestId('multi-assignee').getByRole('button', { name: '박직원' }).click();
  assert.ok(await dlg.getByTestId('multi-together').isChecked(), '여러 명 = 기본 함께 담당');
  assert.equal(await dlg.getByTestId('quick-complete-rule').count(), 0, '완료 규칙 칸 없음(대표 10/24 — 항상 모두 끝나면 완료)');
  await dlg.getByRole('button', { name: '3명이 함께 담당 · 저장' }).click();
  await owner.getByText('3명이 함께 담당하는 업무를 만들었습니다').first().waitFor();
  const rows = await sql`select id, assignee_id, complete_rule, team_id from tasks where title = 'E2E 공동 담당 점검' and deleted_at is null`;
  assert.equal(rows.length, 1, '업무 1건');
  const t = rows[0];
  assert.equal(t.assignee_id, ctx.managerA.id);
  assert.ok(t.team_id, '팀은 태그로만 붙음');
  const co = async () => (await sql`select user_id from task_assignees where task_id = ${t.id} order by added_at`).map((r) => r.user_id);
  assert.deepEqual((await co()).sort(), [ctx.staffA.id, ctx.staffB.id].sort());
  // 상세: '담당자' 칸 하나에 칩 3개(같은 모양) · 요약 '외 2명 · 0/3 완료' · 관리자는 빼기·추가·[+]
  await owner.goto(`${BASE}/tasks/${t.id}?full=1`);
  await owner.getByTestId('sum-co').getByText('외 2명').waitFor();
  assert.match(await owner.getByTestId('sum-parts').innerText(), /0\/3 완료/);
  const box = owner.getByTestId('assignees');
  assert.deepEqual(await box.getByTestId('assignee-chip').evaluateAll((els) => els.map((e) => e.getAttribute('data-user'))), [ctx.managerA.id, ctx.staffA.id, ctx.staffB.id]);
  assert.equal(await owner.getByRole('group', { name: '공동 담당' }).count(), 0, "'공동 담당' 줄 없음");
  await box.locator(`[data-testid="assignee-chip"][data-user="${ctx.staffB.id}"]`).getByTestId('assignee-remove').click();
  await owner.getByText('박직원님을 담당에서 뺐습니다').first().waitFor();
  await box.locator(`[data-testid="assignee-chip"][data-user="${ctx.staffB.id}"]`).waitFor({ state: 'detached' }); // 화면이 새로 읽힌 뒤(칩이 사라진 뒤) 다시 추가
  assert.deepEqual(await co(), [ctx.staffA.id]);
  await owner.getByTestId('sum-assignee-add').click(); // 휴대폰에서도 담당자 칩 옆 [+] → 담당자 추가 칸으로(초점 + 목록 열기)
  for (let i = 0; i < 20 && (await owner.evaluate(() => document.activeElement?.getAttribute('aria-label'))) !== '담당자 추가'; i++) await owner.waitForTimeout(100);
  assert.equal(await owner.evaluate(() => document.activeElement?.getAttribute('aria-label')), '담당자 추가', '[+] → 담당자 추가 칸에 초점');
  // 추가 칸 목록에 이미 담당인 사람(최매니저·이직원)은 안 보임 · 줄마다 한 줄 설명(담당자 여럿 = 각자 완료)
  const opts = await box.getByLabel('담당자 추가').locator('option').allInnerTexts();
  assert.ok(!opts.some((o) => o.startsWith('최매니저') || o.startsWith('이직원')) && opts.some((o) => o.startsWith('박직원')), JSON.stringify(opts));
  // 195차: 조직(부서·팀)이 있는 회사는 '함께하는 부서' 칸 안내가 하나 더 붙음 — 담당자·협업자 안내는 그대로
  assert.deepEqual((await owner.getByTestId('prop-hint').allInnerTexts()).filter((h) => h !== '그 부서와 위 단위도 이 업무를 봅니다' && h !== '이 업무를 볼 수 있는 범위' && !/요청자 확인|바로 완료/.test(h)) /* #1129 공개 범위 줄 · #183 검토 필수 줄 */, ['각자 완료 · 모두 끝나면 완료', '보기·댓글 알림만']);
  await box.getByLabel('담당자 추가').selectOption({ label: '박직원' });
  await owner.getByText('담당자를 추가하고 알렸습니다').first().waitFor(); // 274차 #805 문구
  await box.locator(`[data-testid="assignee-chip"][data-user="${ctx.staffB.id}"]`).waitFor(); // 다시 읽힌 화면에 칩 3개
  await owner.evaluate(() => document.activeElement?.blur?.()); // 열린 선택 목록 닫기(머리 없는 브라우저는 목록이 열린 채 남음)
  assert.deepEqual(await co(), [ctx.staffA.id, ctx.staffB.id]);
  assert.equal((await sql`select assignee_id from tasks where id = ${t.id}`)[0].assignee_id, ctx.managerA.id, '첫 담당자 그대로');
  await owner.getByTestId('hist-co').first().waitFor({ state: 'attached' }); // 활동 기록 '담당 추가·빼기 박직원'
  await box.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await owner.screenshot({ path: `${SHOTS}/213-co-assign-detail.png`, clip: await box.boundingBox() });
  // 담당자별 묶음 → 328차(대표 11/02 '공동 업무에 있는 작업물은 개인 업무 목록에서 안 보이게'): 맨 위 '공동 업무' 칸에만 · 사람별 묶음(주 담당·함께 담당 3곳)엔 없고 머리줄에 '공동 업무 n건은 위 묶음에'
  await owner.goto(BASE + '/tasks');
  const topBox = owner.getByTestId('my-collab');
  await topBox.getByTestId('collab-row').filter({ hasText: 'E2E 공동 담당 점검' }).first().waitFor();
  for (const id of [ctx.managerA.id, ctx.staffA.id, ctx.staffB.id]) {
    const g = owner.locator(`[data-group="${id}"]`);
    assert.equal(await g.getByText('E2E 공동 담당 점검').count(), 0, '사람별 묶음에는 다시 안 나옴');
    assert.match(await g.getByTestId('group-collab-note').innerText(), /공동 업무 \d+건은 위 '공동 업무' 묶음에/);
  }
  // 12/03 대표 "공동 업무 → 업무 추가 칸이 안 보임 · 추가는 맨 위가 어떨까요": 공동 업무 묶음에도 추가 줄(맨 위) — 한 명만이면 저장 대신 고르기 창, 2명 이상이면 함께 담당 1건
  const firstIsAdd = (loc) => loc.evaluate((el) => [...el.children].find((c) => c.getAttribute('aria-hidden') !== 'true' && getComputedStyle(c).display !== 'none')?.dataset.testid === 'inline-add');
  assert.ok(await firstIsAdd(topBox.getByTestId('task-list')), '공동 업무 추가 줄이 묶음 맨 위');
  const people = owner.locator('[data-testid="task-groups"] > section[data-group]').filter({ has: owner.getByTestId('task-list') });
  for (let i = 0; i < await people.count(); i++) assert.ok(await firstIsAdd(people.nth(i).getByTestId('task-list').first()), `사람별 묶음 ${i + 1} 추가 줄이 맨 위`);
  const cAdd = topBox.getByTestId('inline-add');
  assert.equal(await cAdd.getAttribute('data-collab'), '1');
  // #170(대표 12/03 '담당자 여러 명 고르기가 열린 상태로'): 제목을 쓰기 전부터 '함께 맡을 사람' 칩이 펼쳐져 있음(창을 열 필요 없음)
  const panel = cAdd.getByTestId('collab-people');
  await panel.waitFor();
  const chips = panel.getByTestId('collab-person');
  assert.ok((await chips.count()) >= 3, '회사 사람 칩');
  assert.equal(await chips.filter({ hasText: '(나)' }).getAttribute('aria-pressed'), 'true', '나는 처음부터 고름(주 담당)');
  assert.match(await cAdd.getByTestId('collab-people-count').innerText(), /^1명 선택/);
  assert.equal(await cAdd.getByTestId('assignee-picker').count(), 0, '공동 업무 줄은 담당 칩(창) 대신 펼친 칸');
  await cAdd.getByLabel('업무 추가 제목').fill('E2E 공동 업무 줄 추가');
  await cAdd.getByTestId('inline-collab-hint').waitFor();
  await cAdd.getByTestId('inline-save').click(); // '함께 맡을 사람 고르기' → 저장하지 않고 펼친 칸의 아직 안 고른 첫 사람에 초점
  await owner.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'collab-person' && document.activeElement.getAttribute('aria-pressed') === 'false');
  assert.equal((await sql`select count(*)::int n from tasks where title = 'E2E 공동 업무 줄 추가'`)[0].n, 0, '한 명만이면 저장하지 않음');
  await chips.filter({ hasText: '이직원' }).first().click();
  assert.match(await cAdd.getByTestId('collab-people-count').innerText(), /^2명 선택/);
  await cAdd.getByRole('button', { name: '2명 함께 담당 · 저장' }).click();
  await topBox.getByTestId('collab-row').filter({ hasText: 'E2E 공동 업무 줄 추가' }).first().waitFor();
  const [nt] = await sql`select id, assignee_id from tasks where title = 'E2E 공동 업무 줄 추가' and deleted_at is null`;
  assert.equal(nt.assignee_id, ctx.ownerId, '주 담당 = 만든 사람');
  assert.deepEqual((await sql`select user_id from task_assignees where task_id = ${nt.id}`).map((r) => r.user_id), [ctx.staffA.id], '함께 담당 = 고른 사람');
  for (const w of [1280, 768, 390, 360]) { // #170 4폭 겹침 검사(펼친 '함께 맡을 사람' 칸 포함)
    await owner.setViewportSize({ width: w, height: w > 500 ? 900 : 844 });
    await panel.waitFor();
    await topBox.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    const ov = await findOverlaps(owner); assert.equal(ov.count, 0, `${w}px ${overlapText(ov)}`);
    await topBox.screenshot({ path: `${SHOTS}/1203-collab-add-${w}.png` });
  }
  await owner.setViewportSize({ width: 1366, height: 900 });
  // 사람 필터(칩)에서는 그 사람 묶음에 그대로(+2)
  await owner.goto(`${BASE}/tasks?assigneeId=${ctx.managerA.id}`);
  await owner.locator(`[data-group="${ctx.managerA.id}"]`).getByText('E2E 공동 담당 점검').first().waitFor();
  assert.equal(await owner.locator(`[data-group="${ctx.managerA.id}"] [data-row="${t.id}"]`).getByTestId('row-co').first().innerText(), '+2');
  // 휴대폰(이직원 = 함께 맡은 담당자): 상태 칩 '진행 전 · 0/3' → 눌러 [내 몫 완료] → '내 몫 완료 · 1/3'(흐리게, 목록에 남음 · 업무 상태 그대로)
  await staff.goto(BASE + '/tasks');
  const mine = staff.locator(`[data-row="${t.id}"]`).first();
  const chip = mine.getByTestId('row-status-chip').filter({ visible: true }).first();
  await chip.waitFor();
  // 308차 #866: 공동 업무 줄은 상태 칩에 상태만 — 끝낸 수 k/n 은 '함께' 열(얼굴 옆)
  assert.match(await chip.innerText(), /진행 전/); assert.equal(await mine.getByTestId('collab-count').innerText(), '0/3');
  await chip.click();
  await staff.getByTestId('status-quick').filter({ hasText: '완료' }).click(); // 365차 #989 단추 글자는 [완료] 하나(함께 담당 = 내 몫 완료)
  await staff.getByText(/^완료했습니다\(내 몫 1\/3\) — 남은 담당 2명: 최매니저, 박직원님이 끝내면 업무가 완료됩니다/).first().waitFor();
  const part = mine.getByTestId('row-part-chip').filter({ visible: true }).first();
  await part.waitFor();
  assert.match(await part.innerText(), /내 몫 완료/); await mine.getByTestId('collab-count').filter({ hasText: '1/3' }).waitFor();
  for (let i = 0; i < 20 && !(await sql`select done_at from task_assignees where task_id = ${t.id} and user_id = ${ctx.staffA.id}`)[0].done_at; i++) await staff.waitForTimeout(200);
  assert.ok((await sql`select done_at from task_assignees where task_id = ${t.id} and user_id = ${ctx.staffA.id}`)[0].done_at, '내 몫 완료 저장');
  assert.equal((await sql`select status from tasks where id = ${t.id}`)[0].status, 'todo', '업무 상태 그대로');
  await mine.screenshot({ path: `${SHOTS}/214-co-part-mobile.png` });
  // 상세: '담당 3명 중 1명 완료 — 남은 사람' 상자 + [내 몫 완료 취소] · 직원에게는 담당자 추가 [+] 없음
  await staff.goto(`${BASE}/tasks/${t.id}?full=1`);
  const pbox = staff.getByTestId('part-box');
  await pbox.waitFor();
  assert.equal(await pbox.getAttribute('data-done'), '1');
  assert.match(await pbox.innerText(), /담당 3명 중 1명 완료 — 남은 사람: 최매니저, 박직원/);
  assert.equal(await staff.getByTestId('sum-assignee-add').count(), 0, '직원은 담당자 추가 못 함');
  const over = await staff.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(over <= 1, `휴대폰 가로 넘침 ${over}px`);
}
