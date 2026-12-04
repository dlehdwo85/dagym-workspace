// #220(데스크톱 12/05 · 대표 '본사에서 업무 추가하려는데 다른 팀원들도 전부 다 보임') — 화면 시험(부서·팀 이름은 지어낸 이름)
// ① 팀 칩 = 그 팀에 직접 속한 사람만(겸직이면 양쪽 팀에 다) · 아래 팀이 있으면 '아래 팀 포함' 스위치(기본 꺼짐)
// ② 담당자 고르기(맨 위 추가 줄 · 행 담당 칩) · 함께 맡을 사람 칸 · 휴대폰 등록 창 = 고른 팀 사람 + [다른 팀 사람 보기]로 전원
// ③ 함께 맡을 사람 칩: 이름을 자르지 않음(직함·현장 글자는 칩에서 뺌)
// 화면 1366/390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function ui220({ owner, ctx, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const made = [];
  const team = async (b) => { const id = (await ctx.owner.ok('POST', '/api/teams', b)).id; made.push(id); return id; };
  // 본사(대표 장 · 최매니저 · 이직원) › 운영부(최매니저 장) › 운영팀(이직원 장 · 박직원) — 이직원 = 본사·운영팀 겸직
  const HQ = await team({ name: '본사 E2E220', kind: 'hq', members: [{ userId: ctx.ownerId, lead: true }, { userId: ctx.managerA.id }, { userId: ctx.staffA.id }] });
  const DEPT = await team({ name: '운영부 E2E220', kind: 'dept', parentId: HQ, members: [{ userId: ctx.managerA.id, lead: true }] });
  const OPS = await team({ name: '운영팀 E2E220', kind: 'team', parentId: DEPT, members: [{ userId: ctx.staffA.id, lead: true }, { userId: ctx.staffB.id }] });
  const T = (s) => `E2E220 ${s}`;
  const [{ name: ownerName }] = await sql`select name from users where id = ${ctx.ownerId}`;
  const [{ title: titleB }] = await sql`select title from users where id = ${ctx.staffB.id}`;
  const [{ title: titleA }] = await sql`select title from users where id = ${ctx.staffA.id}`;
  await sql`update users set title = '현장센터장대리겸총괄' where id = any(${[ctx.staffA.id, ctx.staffB.id]}::uuid[])`; // 긴 직함 — 칩에서 이름이 잘리지 않는지
  // 이직원 담당 현장 2곳(긴 줄임 이름) — 묶음 머리 '직책 · A·B' 글자가 PC 에서 잘리지 않는지(데스크톱 12/05)
  const SN = ['E2E220 가나다라마 센터', 'E2E220 바사아자차 센터'];
  await sql`delete from branch_sites where tenant = 'default' and name = any(${SN})`;
  const sites = [];
  for (const [k, name] of SN.entries()) sites.push((await sql`insert into branch_sites (tenant, name, short_name, sort) values ('default', ${name}, ${['가나다라마센터', '바사아자차센터'][k]}, ${90 + k}) returning id`)[0].id);
  for (const sid of sites) await sql`insert into user_sites (user_id, site_id, tenant) values (${ctx.staffA.id}, ${sid}, 'default')`;
  // 공동 업무(본사) — '공동 업무' 묶음과 그 추가 줄(함께 맡을 사람 칸)이 보이게
  await ctx.owner.ok('POST', '/api/tasks', { title: T('본사 공동 업무'), assigneeId: ctx.ownerId, coAssigneeIds: [ctx.staffA.id], teamId: HQ, approvalRequired: false });
  const chipNames = async () => (await owner.getByTestId('people-chips').getByRole('button', { name: / 업무$/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).map((x) => x.replace(/ 업무$/, ''));
  const waitChips = (n) => owner.waitForFunction((k) => [...document.querySelectorAll('[data-testid="people-chips"] button[aria-label$=" 업무"]')].length === k, n);
  const optNames = async () => (await owner.getByTestId('assignee-option').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
  try {
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/tasks?group=assignee`);
    await owner.getByTestId('task-groups').waitFor();
    const chips = owner.getByTestId('team-chips');

    // ── ① 본사 칩 = 본사에 직접 속한 사람(대표·최매니저·이직원) — 운영팀 박직원은 없음
    await chips.getByRole('button', { name: '팀 본사 E2E220' }).click();
    await owner.getByText(T('본사 공동 업무')).first().waitFor();
    await waitChips(3);
    assert.deepEqual(await chipNames(), [ownerName, '이직원', '최매니저'], '본사 칩 = 직접 속한 사람(장 먼저)');
    await owner.waitForFunction((id) => !document.querySelector(`[data-group="${id}"]`), ctx.staffB.id, { timeout: 8000 }).catch(() => assert.fail("본사 칩: 운영팀 박직원 '담당자별' 묶음 없음"));
    // 묶음 머리: 이직원 '직책 · 가나다라마센터·바사아자차센터' 가 1366 에서 잘리지 않음
    const head = owner.locator(`[data-group="${ctx.staffA.id}"]`).first().getByTestId('group-label').getByTestId('avatar-badge-text');
    await head.waitFor();
    assert.match(await head.innerText(), /가나다라마센터·바사아자차센터/);
    assert.ok(await head.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `묶음 머리 직책·현장 글자 안 잘림(1366): ${await head.innerText()}`);
    await owner.getByTestId('roster-sub').waitFor(); // 본사 아래 운영부가 있으니 스위치
    assert.equal(await owner.getByTestId('roster-sub').getByRole('checkbox').isChecked(), false, "'아래 팀 포함' 기본 꺼짐");
    await clean('본사 칩(1366)');
    await owner.screenshot({ path: `${SHOTS}/220-1-hq-chip.png` });

    // ② 맨 위 추가 줄 담당자 고르기: 본사 사람만 + [다른 팀 사람 보기]
    await owner.getByTestId('add-task-top').click();
    const topForm = owner.getByTestId('task-groups').getByTestId('inline-add').first();
    await topForm.getByLabel('업무 추가 제목').fill(T('맨위'));
    await topForm.getByTestId('assignee-picker').click();
    await owner.getByTestId('assignee-option').first().waitFor();
    let opts = await optNames();
    assert.ok(opts.some((x) => x.includes('최매니저')) && opts.some((x) => x.includes('이직원')), `본사 사람: ${opts.join(' | ')}`);
    assert.ok(!opts.some((x) => x.includes('박직원')), `다른 팀 박직원 없음: ${opts.join(' | ')}`);
    const bent = await owner.getByTestId('option-name').evaluateAll((els) => els.filter((e) => e.getClientRects().length > 1 || e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
    assert.deepEqual(bent, [], '고르기 목록 이름이 꺾이거나 잘리지 않음(직함·현장이 길어도)');
    const pick = owner.getByRole('dialog', { name: /^담당자 선택/ }); const others = pick.getByTestId('others-toggle');
    assert.match(await others.innerText(), /^다른 팀 사람 보기 · \d+명$/);
    await clean('담당자 고르기 본사(1366)');
    await owner.waitForFunction(() => getComputedStyle(document.querySelector('[data-popover]')).opacity === '1'); // 열림 효과 끝난 뒤 찍기
    await owner.screenshot({ path: `${SHOTS}/220-2-picker.png` });
    await others.click();
    await owner.getByTestId('assignee-option').filter({ hasText: '박직원' }).first().waitFor(); // 본사 → 운영팀 사람에게 내리는 길
    assert.equal(await others.innerText(), '본사 E2E220 사람만 보기');
    await pick.getByLabel('담당자 검색').fill('박직');
    assert.equal(await owner.getByTestId('assignee-option').count(), 1);
    await others.click(); // 다시 본사 사람만 — 검색어가 남아 있으면 숨긴 사람 수 = 검색에 맞는 사람
    assert.equal(await owner.getByTestId('assignee-option').count(), 0);
    assert.equal(await others.innerText(), '다른 팀 사람 보기 · 검색 1명');
    await owner.keyboard.press('Escape');
    await topForm.getByLabel('업무 추가 제목').fill('');
    await topForm.getByLabel('업무 추가 제목').press('Escape');

    // ② 함께 맡을 사람 칸(공동 업무 묶음 추가 줄): 본사 사람만 + [다른 팀 사람 보기] · ③ 이름 안 잘림
    const cAdd = owner.getByTestId('my-collab').getByTestId('inline-add');
    const panel = cAdd.getByTestId('collab-people'); await panel.waitFor();
    const cnames = async () => panel.getByTestId('collab-person').evaluateAll((els) => els.map((e) => e.dataset.name));
    let cn = await cnames();
    assert.ok(cn.includes('이직원') && cn.includes('최매니저') && !cn.includes('박직원'), `함께 맡을 사람 = 본사 사람: ${cn.join(',')}`);
    assert.equal(await panel.getByTestId('avatar-badge').count(), 0, '칩에는 직함·현장 글자 없음');
    const cut = await panel.getByTestId('collab-person-name').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 || getComputedStyle(e).textOverflow === 'ellipsis').map((e) => e.textContent));
    assert.deepEqual(cut, [], '이름이 잘린 칩 없음');
    await panel.getByTestId('others-toggle').click();
    await panel.locator('[data-testid="collab-person"][data-name="박직원"]').waitFor();
    await panel.locator('[data-testid="collab-person"][data-name="박직원"]').click(); // 다른 팀 사람도 고를 수 있음(고른 사람은 다시 접어도 남음)
    await panel.getByTestId('others-toggle').click();
    cn = await cnames();
    assert.ok(cn.includes('박직원'), `고른 다른 팀 사람은 접어도 보임: ${cn.join(',')}`);
    await clean('함께 맡을 사람 칸(1366)');
    await owner.screenshot({ path: `${SHOTS}/220-3-collab.png` });
    await panel.locator('[data-testid="collab-person"][data-name="박직원"]').click();

    // ① 운영부 칩 = 최매니저만 → '아래 팀 포함' = 운영팀까지 · 운영팀 칩 = 이직원(겸직)·박직원
    await chips.getByRole('button', { name: '팀 운영부 E2E220' }).click();
    await waitChips(1);
    assert.deepEqual(await chipNames(), ['최매니저'], '운영부 칩 = 부서장만(직접 속한 사람)');
    await owner.getByTestId('roster-sub').getByRole('checkbox').check();
    await waitChips(3);
    assert.deepEqual(await chipNames(), ['최매니저', '이직원', '박직원'], "'아래 팀 포함'");
    await owner.getByTestId('roster-sub').getByRole('checkbox').uncheck();
    await waitChips(1);
    await chips.getByRole('button', { name: '팀 운영팀 E2E220' }).click();
    await waitChips(2);
    assert.deepEqual(await chipNames(), ['이직원', '박직원'], '운영팀 칩 — 겸직 이직원은 양쪽 팀에');
    assert.equal(await owner.getByTestId('roster-sub').count(), 0, '아래 팀이 없으면 스위치 없음');
    await chips.getByRole('button', { name: '모든 팀' }).click();

    // ── ② 휴대폰 등록 창: 담당 칸 = 본사 사람 + '다른 팀 사람 보기' · 공동 업무 칩도 같은 규칙
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.goto(`${BASE}/tasks?group=assignee`);
    await owner.getByTestId('task-groups').waitFor();
    await owner.getByTestId('team-chips').getByRole('button', { name: '팀 본사 E2E220' }).click();
    await waitChips(3);
    await clean('본사 칩(390)');
    await owner.screenshot({ path: `${SHOTS}/220-4-hq-chip-390.png` });
    await owner.getByTestId('add-task-top').click();
    const dlg = owner.getByRole('dialog', { name: '업무 등록' }); await dlg.waitFor();
    const sel = dlg.getByLabel('담당자', { exact: true });
    await owner.waitForFunction(() => document.querySelector('[role=dialog] select[aria-label="담당자"]')?.dataset.scoped === '1');
    let o = await sel.locator('option').allInnerTexts();
    assert.ok(o.some((x) => x.startsWith('최매니저')) && !o.some((x) => x.startsWith('박직원')), `등록 창 담당 = 본사 사람: ${o.join(' | ')}`);
    assert.ok(o.some((x) => /^— 다른 팀 사람 보기 \(\d+명\) —$/.test(x)), '다른 팀 사람 보기 줄');
    const before = await sel.inputValue();
    await sel.selectOption('__others');
    assert.equal(await sel.inputValue(), before, '다른 팀 사람 보기는 담당을 바꾸지 않음');
    o = await sel.locator('option').allInnerTexts();
    assert.ok(o.some((x) => x.startsWith('박직원')), '펼치면 운영팀 사람도');
    await sel.selectOption({ label: o.find((x) => x.startsWith('박직원')) });
    await dlg.getByTestId('quick-collab-btn').click();
    const multi = dlg.getByTestId('multi-assignee');
    await multi.getByRole('button', { name: '최매니저' }).waitFor();
    const mb = await multi.getByRole('button').allInnerTexts();
    assert.ok(mb.some((x) => x.includes('최매니저')) && mb.some((x) => x.includes('박직원')), `함께 담당 칩 = 본사 사람 + 이미 고른 담당: ${mb.join(' | ')}`);
    await clean('등록 창(390)');
    await owner.screenshot({ path: `${SHOTS}/220-5-dialog-390.png` });
    await dlg.getByPlaceholder('무엇을 해야 하나요?').fill(T('휴대폰 다른 팀 담당'));
    await dlg.getByPlaceholder('무엇을 해야 하나요?').press('Control+Enter');
    await dlg.waitFor({ state: 'detached' });
    let row = [];
    for (let k = 0; k < 40 && !row.length; k++) { row = await sql`select assignee_id, team_id from tasks where title = ${T('휴대폰 다른 팀 담당')} and deleted_at is null`; if (!row.length) await owner.waitForTimeout(150); }
    assert.equal(row[0]?.assignee_id, ctx.staffB.id, '본사 화면에서 운영팀 사람에게 업무를 줄 수 있음');
  } finally {
    await owner.setViewportSize({ width: 1366, height: 900 });
    await sql`update users set title = ${titleA} where id = ${ctx.staffA.id}`;
    await sql`update users set title = ${titleB} where id = ${ctx.staffB.id}`;
    await sql`delete from tasks where title like 'E2E220 %'`;
    await sql`delete from branch_sites where tenant = 'default' and name = any(${SN})`; // user_sites 는 함께 지워짐
    await sql`delete from teams where id = any(${made}::uuid[])`;
  }
}
