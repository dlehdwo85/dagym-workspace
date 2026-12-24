// #265(대표 12/09 '업무 열면 기본이 전체가 아니라 본인이 속한 팀(주팀) 업무'): 거르기 없이 /tasks 에 들어오면 내 주 소속 팀 칩이 켜진 채 시작
//  - 주 소속이 첫 팀이 아니어도 주 소속 · 팀이 없으면 전체 · 거르기 달린 주소(?view=my 등)는 그대로
//  - [전체]를 직접 누르면 새로 고침·업무 열고 닫기에도 전체 유지(주소 teams=all), 메뉴로 다시 들어오면 주 소속 팀
//  - 휴대폰 390 폭에서도 켜진 칩이 가로 줄 안에 보임
import { pickTeam } from './teamPick.mjs';
import assert from 'node:assert/strict';
import { Client } from '../helpers.mjs';

export async function task265({ browser, ctx, sql, BASE, SHOTS, login }) {
  const made = [];
  const team = async (b) => { const id = (await ctx.owner.ok('POST', '/api/teams', b)).id; made.push(id); return id; };
  const person = async (key, name) => {
    const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: `${key}@dagym.test`, name, role: 'staff', orgUnitIds: [ctx.hq] });
    await new Client(key).ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: `${key}-pass-1234`, ai: true });
    return inv.userId;
  };
  const p = await person('t265a', '주팀직원');
  const lone = await person('t265b', '팀없는직원');
  // 나팀을 먼저 넣어 주 소속 = 나팀, 칩 순서는 가팀이 먼저(이름순) — 주 소속 ≠ 첫 팀
  const NA = await team({ name: 'E2E265 나팀', kind: 'dept', members: [{ userId: p, lead: true }] });
  const GA = await team({ name: 'E2E265 가팀', kind: 'dept', members: [{ userId: p, lead: true }] });
  assert.deepEqual((await sql`select team_id from team_members where user_id = ${p} and is_primary`).map((r) => r.team_id), [NA]);
  const mk = (title, teamId, assigneeId) => ctx.owner.ok('POST', '/api/tasks', { title, teamId, assigneeId, orgUnitId: ctx.hq, approvalRequired: false });
  const naTask = (await mk('E2E265 나팀 업무', NA, p)).id;
  await mk('E2E265 가팀 업무', GA, p);
  // 12/18 새 배정 띠(#36): 이 시험은 팀 칩만 보므로 미리 확인 처리 — 띠가 늦게 나타나며 화면이 밀려 칩 누르기가 빗나가지 않게
  await sql`update tasks set assignee_ack_at = now() where assignee_id = ${p}`;
  await mk('E2E265 팀 없는 업무', undefined, lone);

  const ctxs = [];
  const open = async (email, pass, width = 1366) => {
    const c = await browser.newContext({ viewport: { width, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', ...(width < 640 ? { isMobile: true, hasTouch: true } : {}) });
    ctxs.push(c); return login(c, email, pass, { allFirst: false });
  };
  const pressed = (pg, name) => pg.getByTestId('team-chips').getByRole('button', { name, exact: true }).getAttribute('aria-pressed');
  try {
    const s = await open('t265a@dagym.test', 't265a-pass-1234');
    // 1) 거르기 없이 들어오면 주 소속(나팀) — 가팀 업무는 안 보임
    await s.goto(`${BASE}/tasks`);
    await s.getByText('E2E265 나팀 업무').first().waitFor();
    await s.getByTestId('team-chips').getByRole('button', { name: '팀 E2E265 나팀', exact: true, pressed: true }).waitFor(); // 팀 목록을 받은 뒤 확정
    assert.equal(await pressed(s, '팀 E2E265 나팀'), 'true', '주 소속 팀 칩이 켜짐');
    assert.equal(await pressed(s, '모든 팀'), 'false');
    // 칩이 켜진 직후엔 팀으로 거른 목록을 아직 받는 중일 수 있음(느린 기계) — 다시 받은 목록에서 빠질 때까지 기다린 뒤 확인
    await s.getByText('E2E265 가팀 업무').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
    assert.equal(await s.getByText('E2E265 가팀 업무').count(), 0, '다른 팀 업무는 안 보임');
    assert.match(new URL(s.url()).search, new RegExp(`teamId=${NA}`));
    // 2) [전체]를 누르면 주소에 남아 새로 고침·업무 열고 닫기에도 전체
    await pickTeam(s, '모든 팀');
    await s.getByText('E2E265 가팀 업무').first().waitFor();
    assert.match(new URL(s.url()).search, /teams=all/);
    assert.doesNotMatch(new URL(s.url()).search, /teamId=/);
    await s.reload();
    await s.getByText('E2E265 가팀 업무').first().waitFor();
    assert.equal(await pressed(s, '모든 팀'), 'true', '새로 고침 뒤에도 전체');
    await s.getByText('E2E265 나팀 업무').first().click();
    await s.waitForURL(new RegExp(`/tasks/${naTask}`));
    await s.getByTestId('task-panel').waitFor();
    await s.keyboard.press('Escape');
    await s.getByTestId('task-panel').waitFor({ state: 'detached' });
    assert.match(new URL(s.url()).search, /teams=all/, '업무를 열고 닫아도 전체');
    assert.equal(await pressed(s, '모든 팀'), 'true');
    // 켜진 팀 칩을 다시 눌러 끄면 전체(주 소속으로 되돌아가지 않음)
    await pickTeam(s, '팀 E2E265 가팀');
    await s.getByTestId('team-chips').getByRole('button', { name: '팀 E2E265 가팀', exact: true, pressed: true }).waitFor();
    await s.getByText('E2E265 나팀 업무').first().waitFor({ state: 'detached' });
    await pickTeam(s, '팀 E2E265 가팀');
    await s.getByTestId('team-chips').getByRole('button', { name: '모든 팀', exact: true, pressed: true }).waitFor();
    await s.getByText('E2E265 나팀 업무').first().waitFor();
    assert.equal(await pressed(s, '모든 팀'), 'true');
    // 3) 메뉴로 다시 들어오면(거르기 없는 주소) 다시 주 소속
    await s.goto(`${BASE}/tasks`);
    await s.getByText('E2E265 나팀 업무').first().waitFor();
    await s.getByTestId('team-chips').getByRole('button', { name: '팀 E2E265 나팀', exact: true, pressed: true }).waitFor(); // 팀 목록을 받은 뒤 확정
    assert.equal(await pressed(s, '팀 E2E265 나팀'), 'true', '다시 들어오면 주 소속');
    // 4) 거르기 달린 주소는 그대로(팀을 붙이지 않음)
    await s.goto(`${BASE}/tasks?view=my`);
    await s.getByText('E2E265 가팀 업무').first().waitFor();
    assert.equal(await pressed(s, '모든 팀'), 'true', '?view=my 는 팀 거르기 없이');
    assert.doesNotMatch(new URL(s.url()).search, /teamId=/);
    await s.goto(`${BASE}/tasks?q=E2E265`);
    await s.getByText('E2E265 가팀 업무').first().waitFor();
    assert.doesNotMatch(new URL(s.url()).search, /teamId=/, '검색 중에는 팀을 붙이지 않음');

    // 5) 팀이 없는 사람 = 지금처럼 전체
    const l = await open('t265b@dagym.test', 't265b-pass-1234');
    await l.goto(`${BASE}/tasks`);
    await l.getByText('E2E265 팀 없는 업무').first().waitFor();
    assert.doesNotMatch(new URL(l.url()).search, /teamId=/);

    // 6) 휴대폰 390: 앞에 칩이 많아도 켜진 칩이 가로 줄 안에 보임
    for (let i = 1; i <= 6; i++) await team({ name: `E2E265 앞줄 긴 이름 부서 ${i}`, kind: 'dept', members: [{ userId: p, lead: true }] });
    await sql`update teams set name = 'E2E265 하팀' where id = ${NA}`; // 이름순 맨 뒤로
    const m = await open('t265a@dagym.test', 't265a-pass-1234', 390);
    await m.goto(`${BASE}/tasks`);
    await m.getByText('E2E265 나팀 업무').first().waitFor();
    // 대표 12/24: 휴대폰은 칩 줄 대신 [팀: ○○ ▾] 하나 — 켜진 팀 이름이 단추에 보임
    await m.waitForFunction(() => /E2E265 하팀/.test(document.querySelector('[data-testid="team-picker"]')?.textContent ?? ''), null, { timeout: 8000 });
    assert.equal(await m.getByTestId('team-chips').isVisible(), false, '휴대폰은 칩 줄 숨김');
    await m.getByTestId('team-picker').click();
    const list = m.getByTestId('team-pick-list');
    assert.equal(await list.getByRole('button', { name: '팀 E2E265 하팀', exact: true }).getAttribute('aria-pressed'), 'true', '목록에서 켜진 팀 표시');
    await list.getByRole('button', { name: '모든 팀', exact: true }).click();
    await list.waitFor({ state: 'detached' });
    await m.getByText('E2E265 가팀 업무').first().waitFor();
    assert.match(await m.getByTestId('team-picker').innerText(), /팀: 전체/);
    await m.screenshot({ path: `${SHOTS}/265-primary-team-390.png` });
  } finally {
    for (const c of ctxs) await c.close().catch(() => {});
    await sql`delete from tasks where title like 'E2E265 %'`;
    if (made.length) await sql`update teams set archived = true where id = any(${made}::uuid[])`;
    await sql`delete from team_members where team_id = any(${made}::uuid[])`;
  }
}
