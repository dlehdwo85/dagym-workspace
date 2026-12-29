// 대표 12/30 '운영팀에서는 본부장이 안 보여야 정상 — 다만 운영팀이 상위 부서에 업무를 요청하게끔은 되어 있어야' — 화면 시험(부서·팀·사람 이름은 지어낸 이름)
// 구조: 본사(시험본부장 = 장) › 운영부(최매니저 = 부서장) › 운영팀(이직원 = 팀장 · 박직원)
// ① 팀 직원이 담당자 고르기 [다른 팀 사람 보기]로 본부장에게 업무를 요청(길은 그대로) → 팀 직원 화면 '담당자별'에 본부장·부서장 묶음 없음,
//    요청한 업무는 요청한 직원 묶음에 '본사에 요청' · 부서장(본사 사람 목록 밖의 위 부서 사람)에게 요청한 업무는 '상위 부서에 요청' 표시
// ② 본부장이 첫 담당자인 공동 업무는 맨 위 '공동 업무' 칸에만(빈 본부장 묶음 없음) · 본부장이 혼자 맡았고 요청자가 이 화면에 없는 업무는 맨 아래 '그 밖에 상위 부서가 맡은 업무'(추가 줄 없음)
// ③ 업무는 사라지지 않음: 5건이 저마다 한 번씩만 보이고 묶음 건수 합 = 5 · 직원별 칩에 위 사람 없음(팀 칩을 푼 전체 화면도)
// ④ 같은 팀 동료(휴대폰 390)도 같은 모양 · 본부장(본사 사람)이 팀 칩을 고른 화면: 다른 위 사람(부서장) 묶음 없음, 본부장이 맡은 업무는 본부장 자기 묶음에 · 팀 칩 없이 보면 예전 그대로 · '완료' 보기도 같은 규칙
// 화면 1366/390 겹침 0
import assert from 'node:assert/strict';
import { Client } from '../helpers.mjs';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function taskUpper1230({ browser, ctx, sql, BASE, SHOTS, login }) {
  const HEAD = '시험본부장';
  const T = (s) => `E2E1230 ${s}`;
  const made = [];
  const team = async (b) => { const id = (await ctx.owner.ok('POST', '/api/teams', b)).id; made.push(id); return id; };
  // 본사 조직의 일반 직원(대표·관리자 역할이 아님) — 팀 직원의 사람 목록에는 원래 없는 본사 사람
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'up1230head@dagym.test', name: HEAD, role: 'staff', orgUnitIds: [ctx.hq] });
  await new Client('up1230head').ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'up1230head-pass-1234', ai: true });
  const [{ id: head }] = await sql`select id from users where email = 'up1230head@dagym.test'`;
  const A = ctx.staffA, B = ctx.staffB, M = ctx.managerA;
  const HQ = await team({ name: '본사 E2E1230', kind: 'hq', members: [{ userId: head, lead: true }] });
  const DEPT = await team({ name: '운영부 E2E1230', kind: 'dept', parentId: HQ, members: [{ userId: M.id, lead: true }] });
  const OPS = await team({ name: '운영팀 E2E1230', kind: 'team', parentId: DEPT, members: [{ userId: A.id, lead: true }, { userId: B.id }] });
  const mk = async (c, b) => (await c.ok('POST', '/api/tasks', { teamId: OPS, approvalRequired: false, ...b })).id;
  const own = await mk(ctx.owner, { title: T('팀원이 맡은 업무'), assigneeId: B.id });
  const collab = await mk(ctx.owner, { title: T('본부장과 함께 맡은 업무'), assigneeId: head, coAssigneeIds: [A.id] });
  const box = await mk(ctx.owner, { title: T('본부장이 맡은 팀 업무'), assigneeId: head });
  const dept = await mk(A.client, { title: T('부서장에게 올린 업무'), assigneeId: M.id, orgUnitId: ctx.siteA });
  await sql`update tasks set assignee_ack_at = now() where title like 'E2E1230 %'`; // 새 배정 띠가 늦게 나타나며 화면이 밀리지 않게

  const ctxs = [];
  const open = async (email, pass, width = 1366) => {
    const c = await browser.newContext({ viewport: { width, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', ...(width < 640 ? { isMobile: true, hasTouch: true } : {}) });
    ctxs.push(c); return login(c, email, pass);
  };
  const clean = async (pg, what) => { const ov = await findOverlaps(pg); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const groupKeys = (pg) => pg.getByTestId('task-groups').locator('section[data-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-group')));
  const inGroup = (pg, key, id) => pg.locator(`[data-testid="task-groups"] [data-group="${key}"] [data-row="${id}"]`);
  const openCount = async (pg, key) => Number((await pg.locator(`[data-testid="task-groups"] [data-group="${key}"] [title="진행 중"]`).first().innerText()).trim());
  const chipNames = async (pg) => (await pg.getByTestId('people-chips').getByRole('button', { name: / 업무$/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).map((x) => x.replace(/ 업무$/, ''));
  const noGroup = (pg, key, what) => pg.waitForFunction((k) => !document.querySelector(`[data-testid="task-groups"] [data-group="${k}"]`), key, { timeout: 8000 }).catch(() => assert.fail(what));
  try {
    // ── ① 팀 직원(이직원) PC: 운영팀 화면에서 본부장에게 업무 요청 — 담당자 고르기 길은 그대로
    const a = await open(A.email, A.password);
    await a.goto(`${BASE}/tasks?group=assignee&teamId=${OPS}`);
    await a.getByTestId('task-groups').waitFor();
    await a.locator(`[data-row="${own}"]`).waitFor();
    await a.getByTestId('add-task-top').click();
    const top = a.getByTestId('task-groups').getByTestId('inline-add').first();
    await top.getByLabel('업무 추가 제목').fill(T('본부장 앞 요청 업무')); // '○○에게' 같은 말은 제목 자동 인식(담당자 찾기)에 걸릴 수 있어 피함
    await top.getByTestId('assignee-picker').click();
    const pick = a.getByRole('dialog', { name: /^담당자 선택/ });
    await a.getByTestId('assignee-option').first().waitFor();
    assert.equal(await a.getByTestId('assignee-option').filter({ hasText: HEAD }).count(), 0, '처음에는 고른 팀 사람만');
    // 담당 칸은 여러 명 고르기이고 기본값으로 '나'가 체크돼 있음 — 먼저 풀어야 본부장 한 명만 담당이 됨(안 풀면 '함께 담당'이 됨)
    for (const on of await pick.getByRole('menuitemcheckbox', { checked: true }).all()) await on.click();
    await pick.getByTestId('others-toggle').click();
    const opt = a.getByTestId('assignee-option').filter({ hasText: HEAD });
    await opt.first().waitFor(); // 위 사람에게 요청하는 길: [다른 팀 사람 보기] 안의 본사 사람
    await opt.first().click();
    await top.getByLabel('업무 추가 제목').press('Enter');
    let row = [];
    for (let k = 0; k < 40 && !row.length; k++) { row = await sql`select id, assignee_id, requested_by, team_id from tasks where title = ${T('본부장 앞 요청 업무')} and deleted_at is null`; if (!row.length) await a.waitForTimeout(150); }
    assert.equal(row[0]?.assignee_id, head, '① 팀 직원이 본부장에게 업무를 요청할 수 있음');
    assert.equal(row[0].requested_by, A.id);
    assert.equal(row[0].team_id, OPS, '요청한 업무는 요청한 직원의 팀 업무');
    const req = row[0].id;
    await sql`update tasks set assignee_ack_at = now() where id = ${req}`;
    await top.getByLabel('업무 추가 제목').press('Escape');

    // 요청한 업무는 요청한 직원 묶음에(표시 '본사에 요청') · 본부장·부서장 묶음은 없음
    await inGroup(a, A.id, req).waitFor();
    await noGroup(a, head, '① 팀 직원 화면에 본부장 묶음이 없어야 함');
    await noGroup(a, M.id, '① 팀 직원 화면에 부서장(위 부서 사람) 묶음이 없어야 함');
    assert.equal((await inGroup(a, A.id, req).getByTestId('row-mark-dir').innerText()).trim(), '본사에 요청');
    assert.equal(await inGroup(a, A.id, dept).count(), 1, '부서장에게 요청한 업무도 요청한 직원 묶음에');
    assert.equal((await inGroup(a, A.id, dept).getByTestId('row-mark-dir').innerText()).trim(), '상위 부서에 요청');
    // ② 공동 업무는 맨 위 칸에만 · 요청자가 이 화면에 없는 본부장 업무는 맨 아래 받는 묶음(얼굴·추가 줄 없음)
    assert.equal(await inGroup(a, 'collab', collab).count(), 1, "② 본부장과 함께 맡은 업무는 '공동 업무' 칸에");
    assert.equal(await inGroup(a, 'up', box).count(), 1, '② 요청자가 이 화면에 없는 본부장 업무는 받는 묶음에');
    const upBox = a.locator('[data-testid="task-groups"] [data-group="up"]');
    assert.equal((await upBox.getByTestId('group-label').innerText()).trim(), '그 밖에 상위 부서가 맡은 업무');
    assert.equal(await upBox.getByLabel('업무 추가 제목').count(), 0, '받는 묶음에는 업무 추가 줄 없음');
    assert.ok(await a.locator(`[data-group="${B.id}"]`).getByLabel('업무 추가 제목').count() > 0, '사람 묶음의 업무 추가 줄은 그대로');
    const keys = await groupKeys(a);
    assert.deepEqual(keys.filter((k) => k !== 'collab'), [A.id, B.id, 'up'], `묶음 순서 = 나 → 팀원 → 받는 묶음: ${keys.join(',')}`);
    // ③ 업무가 사라지지 않음: 5건이 저마다 한 번씩 · 묶음 건수 합 = 5
    for (const [id, what] of [[own, '팀원 업무'], [collab, '공동 업무'], [box, '본부장 업무'], [dept, '부서장 요청'], [req, '본부장 요청']])
      assert.equal(await a.locator(`[data-testid="task-groups"] [data-row="${id}"]`).count(), 1, `③ ${what}는 한 묶음에 한 번만`);
    assert.deepEqual([await openCount(a, A.id), await openCount(a, B.id), await openCount(a, 'up')], [2, 1, 1], '③ 묶음별 건수');
    assert.equal((await a.getByTestId('my-collab-count').innerText()).trim(), '1');
    const names = await chipNames(a);
    assert.ok(names.includes('이직원') && names.includes('박직원') && !names.includes(HEAD) && !names.includes('최매니저'), `③ 직원별 칩 = 팀 사람만: ${names.join(',')}`);
    await clean(a, '팀 직원 운영팀 화면(1366)');
    await a.screenshot({ path: `${SHOTS}/1230-up-1-team-1366.png` });

    // ③ 팀 칩을 푼 전체 화면(검색으로 이 시험 업무만): 대표·본부장·부서장 묶음·칩 없음, 요청한 업무는 그대로 내 묶음
    await a.goto(`${BASE}/tasks?group=assignee&teams=all&q=${encodeURIComponent('E2E1230')}`);
    await inGroup(a, A.id, req).waitFor();
    for (const [id, who] of [[head, '본부장'], [M.id, '부서장'], [ctx.ownerId, '대표']]) await noGroup(a, id, `③ 전체 화면에도 ${who} 묶음이 없어야 함`);
    assert.equal(await inGroup(a, 'up', box).count(), 1);
    const [{ name: ownerName }] = await sql`select name from users where id = ${ctx.ownerId}`;
    const all = await chipNames(a);
    assert.ok(!all.includes(HEAD) && !all.includes(ownerName) && !all.includes('최매니저'), `③ 전체 화면 직원별 칩에 위 사람 없음: ${all.join(',')}`);

    // ── ④ 같은 팀 동료(박직원) 휴대폰 390: 같은 모양
    const b = await open(B.email, B.password, 390);
    await b.goto(`${BASE}/tasks?group=assignee&teamId=${OPS}`);
    await inGroup(b, A.id, req).waitFor(); // 동료가 요청한 업무는 요청한 동료 묶음에
    await noGroup(b, head, '④ 동료 화면에도 본부장 묶음이 없어야 함');
    assert.equal(await inGroup(b, 'up', box).count(), 1);
    assert.equal(await inGroup(b, B.id, own).count(), 1);
    await b.locator('[data-testid="task-groups"] [data-group="up"]').scrollIntoViewIfNeeded();
    await clean(b, '동료 운영팀 화면(390)');
    await b.screenshot({ path: `${SHOTS}/1230-up-2-team-390.png` });

    // ── ④ 본부장(본사 사람)이 [운영팀] 칩을 고른 화면도 같은 규칙(운영 12/30: 대표 계정 운영팀 화면에 본사 사람 묶음이 떠 있었음): 다른 위 사람(부서장) 묶음 없음 · 본부장이 맡은 업무는 자기 묶음에(내 업무는 늘 내 묶음)
    const h = await open('up1230head@dagym.test', 'up1230head-pass-1234');
    await h.goto(`${BASE}/tasks?group=assignee&teamId=${OPS}`);
    await inGroup(h, head, req).waitFor();
    assert.equal(await inGroup(h, head, box).count(), 1, '④ 본부장이 맡은 팀 업무는 본부장 자기 묶음에');
    await noGroup(h, M.id, '④ 본부장이 보는 운영팀 화면에도 부서장 묶음이 없어야 함');
    assert.equal(await inGroup(h, B.id, own).count(), 1);
    assert.equal(await inGroup(h, A.id, dept).count(), 1, '④ 부서장에게 요청한 업무는 요청한 직원 묶음에');
    assert.equal(await h.locator('[data-testid="task-groups"] [data-group="up"]').count(), 0, '④ 받는 묶음에 들어갈 업무가 없으면 받는 묶음도 없음');
    for (const [id, what] of [[own, '팀원 업무'], [box, '본부장 업무'], [dept, '부서장 요청'], [req, '본부장 요청']]) assert.equal(await h.locator(`[data-testid="task-groups"] [data-row="${id}"]`).count(), 1, `④ ${what}는 한 묶음에 한 번만`);
    await h.screenshot({ path: `${SHOTS}/1230-up-3-head-1366.png` });
    // 팀 칩을 푼 전체 화면은 예전 그대로: 본부장 자기 묶음에 자기 업무 · 받는 묶음 없음
    await h.goto(`${BASE}/tasks?group=assignee&teams=all&q=${encodeURIComponent('E2E1230')}`);
    await inGroup(h, head, req).waitFor();
    assert.equal(await inGroup(h, head, box).count(), 1, '④ 본부장 전체 화면: 자기 묶음에 자기 업무');
    assert.equal(await h.locator('[data-testid="task-groups"] [data-group="up"]').count(), 0, '④ 본사 사람 전체 화면에는 받는 묶음 없음');

    // ── '완료' 보기도 같은 규칙(팀 직원): 본부장 묶음 대신 요청한 직원 묶음 · 받는 묶음
    await sql`update tasks set status = 'done', completed_at = now() where id = any(${[req, box]}::uuid[])`;
    await a.goto(`${BASE}/tasks?view=done&teamId=${OPS}`);
    await a.locator(`[data-done-who="${A.id}"] [data-row="${req}"]`).waitFor();
    assert.equal(await a.locator(`[data-done-who="up"] [data-row="${box}"]`).count(), 1, "완료 보기: 받는 묶음");
    assert.equal(await a.locator(`[data-done-who="${head}"]`).count(), 0, '완료 보기에도 본부장 묶음 없음');
    await h.goto(`${BASE}/tasks?view=done&teamId=${OPS}`);
    await h.locator(`[data-done-who="${head}"] [data-row="${req}"]`).waitFor(); // 본부장이 맡았던 업무는 완료 보기에서도 본부장 자기 묶음에
    assert.equal(await h.locator(`[data-done-who="${head}"] [data-row="${box}"]`).count(), 1);
    assert.equal(await h.locator('[data-done-who="up"]').count(), 0);
  } finally {
    for (const c of ctxs) await c.close().catch(() => {});
    await sql`delete from tasks where title like 'E2E1230 %'`;
    await sql`delete from teams where id = any(${made}::uuid[])`;
    await sql`update users set status = 'disabled' where id = ${head}`; // 뒤 시험의 본사 사람 목록에 섞이지 않게
  }
}
