// #270(대표 12/09 '캘린더도 팀 칩 — 기본은 내 주 소속 팀'): 캘린더에 팀 칩 줄, 처음엔 내 주 소속 팀만 · [전체]·다른 팀 고르기는 사람별로 기억
// 대표 12/29 '스케줄을 볼 때 각 계정 내 일정을 기본으로': 처음은 사람 줄 '내 일정'(팀과 관계없이 내 것 모두 · 팀 칩은 안 눌림) → 사람 줄 [전체]면 주 소속 팀 · 팀 칩을 누르면 사람 줄은 '전체' · 고른 것은 계정별로 기억
import assert from 'node:assert/strict';
import { Client } from '../helpers.mjs';

export async function cal270({ browser, ctx, sql, BASE, login }) {
  const made = [];
  const team = async (b) => { const id = (await ctx.owner.ok('POST', '/api/teams', b)).id; made.push(id); return id; };
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'c270a@dagym.test', name: '캘린더팀직원', role: 'staff', orgUnitIds: [ctx.hq] });
  await new Client('c270a').ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'c270a-pass-1234', ai: true });
  const p = inv.userId;
  const NA = await team({ name: 'E2E270 나팀', kind: 'dept', members: [{ userId: p, lead: true }] }); // 먼저 넣은 팀 = 주 소속
  const GA = await team({ name: 'E2E270 가팀', kind: 'dept', members: [{ userId: p, lead: true }] });
  const d = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const mk = (title, teamId) => ctx.owner.ok('POST', '/api/tasks', { title, teamId, assigneeId: p, orgUnitId: ctx.hq, dueDate: d, approvalRequired: false });
  await mk('E2E270 나팀 마감 업무', NA);
  await mk('E2E270 가팀 마감 업무', GA);
  const c = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  await c.addInitScript(() => { try { localStorage.setItem('wos_cal_allday', '1'); localStorage.setItem('wos_cal_allday_m', '1'); } catch {} }); // 마감 업무는 종일 칸 — 기본 숨김이라 켬
  try {
    const s = await login(c, 'c270a@dagym.test', 'c270a-pass-1234', { allFirst: false });
    const cal = s.getByTestId('calendar');
    const chips = s.getByTestId('cal-team-filter');
    const pressed = (name) => chips.getByRole('button', { name }).getAttribute('aria-pressed');
    const people = s.getByTestId('people-filter');
    const who = (name) => people.getByRole('button', { name, exact: true });
    await s.goto(`${BASE}/calendar?date=${d}`);
    await cal.getByText('E2E270 나팀 마감 업무').first().waitFor();
    // 12/29: 처음은 '내 일정' — 다른 팀에 걸린 내 업무도 보이고 팀 칩은 눌리지 않은 상태
    assert.equal(await who('내 일정').getAttribute('aria-pressed'), 'true', '처음엔 내 일정');
    await cal.getByText('E2E270 가팀 마감 업무').first().waitFor();
    assert.deepEqual([await pressed('팀 E2E270 나팀 일정'), await pressed('모든 팀 일정')], ['false', 'false'], '내 일정일 때 팀 칩은 눌리지 않음');
    assert.equal(await s.evaluate((id) => localStorage.getItem(`wos_cal_people:${id}`), p), null, '누르기 전에는 저장하지 않음');
    // 사람 줄 [전체] → 팀 칩(주 소속 팀)이 걸림
    await who('전체').click();
    await cal.getByText('E2E270 가팀 마감 업무').first().waitFor({ state: 'detached' });
    assert.equal(await pressed('팀 E2E270 나팀 일정'), 'true', '사람 줄이 전체면 주 소속 팀');
    assert.equal(await cal.getByText('E2E270 가팀 마감 업무').count(), 0, '다른 팀 일정은 안 보임');
    await chips.getByRole('button', { name: '모든 팀 일정' }).click();
    await cal.getByText('E2E270 가팀 마감 업무').first().waitFor();
    await s.reload();
    await cal.getByText('E2E270 가팀 마감 업무').first().waitFor();
    assert.equal(await pressed('모든 팀 일정'), 'true', '[전체]는 새로 고침에도 기억');
    await chips.getByRole('button', { name: '팀 E2E270 가팀 일정' }).click();
    await cal.getByText('E2E270 나팀 마감 업무').first().waitFor({ state: 'detached' });
    await cal.getByText('E2E270 가팀 마감 업무').first().waitFor();
    // 12/29: [내 일정]으로 돌아가면 팀과 관계없이 다시 둘 다 · 새로 고침에도 계정별로 기억 · 팀 칩을 누르면 사람 줄은 '전체'
    await who('내 일정').click();
    await cal.getByText('E2E270 나팀 마감 업무').first().waitFor();
    await s.reload();
    await cal.getByText('E2E270 나팀 마감 업무').first().waitFor();
    assert.deepEqual([await who('내 일정').getAttribute('aria-pressed'), await pressed('팀 E2E270 가팀 일정')], ['true', 'false'], '[내 일정]은 새로 고침에도 기억 · 팀 칩은 안 눌림');
    await chips.getByRole('button', { name: '팀 E2E270 가팀 일정' }).click();
    await cal.getByText('E2E270 나팀 마감 업무').first().waitFor({ state: 'detached' });
    assert.deepEqual([await who('전체').getAttribute('aria-pressed'), await pressed('팀 E2E270 가팀 일정')], ['true', 'true'], '팀 칩을 누르면 사람 줄은 전체');
    // 휴대폰 폭: 칩 줄이 달력 위에 보임
    await s.setViewportSize({ width: 390, height: 844 });
    await s.reload();
    await chips.waitFor();
    const [cb, kb] = [await chips.boundingBox(), await cal.locator('.fc').first().boundingBox()]; // 칩 줄은 캘린더 상자 안 맨 위 — 달력 칸(.fc)보다 위
    assert.ok(cb && kb && cb.y < kb.y, '휴대폰에서 팀 칩이 달력 위');
    assert.equal(await pressed('팀 E2E270 가팀 일정'), 'true', '고른 팀 기억');
  } finally {
    await c.close().catch(() => {});
    await sql`delete from tasks where title like 'E2E270 %'`;
    if (made.length) await sql`update teams set archived = true where id = any(${made}::uuid[])`;
    await sql`delete from team_members where team_id = any(${made}::uuid[])`;
  }
}
