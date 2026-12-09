// #270(대표 12/09 '캘린더도 팀 칩 — 기본은 내 주 소속 팀'): 캘린더에 팀 칩 줄, 처음엔 내 주 소속 팀만 · [전체]·다른 팀 고르기는 사람별로 기억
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
    await s.goto(`${BASE}/calendar?date=${d}`);
    await cal.getByText('E2E270 나팀 마감 업무').first().waitFor();
    assert.equal(await pressed('팀 E2E270 나팀 일정'), 'true', '처음엔 주 소속 팀');
    assert.equal(await cal.getByText('E2E270 가팀 마감 업무').count(), 0, '다른 팀 일정은 안 보임');
    await chips.getByRole('button', { name: '모든 팀 일정' }).click();
    await cal.getByText('E2E270 가팀 마감 업무').first().waitFor();
    await s.reload();
    await cal.getByText('E2E270 가팀 마감 업무').first().waitFor();
    assert.equal(await pressed('모든 팀 일정'), 'true', '[전체]는 새로 고침에도 기억');
    await chips.getByRole('button', { name: '팀 E2E270 가팀 일정' }).click();
    await cal.getByText('E2E270 나팀 마감 업무').first().waitFor({ state: 'detached' });
    await cal.getByText('E2E270 가팀 마감 업무').first().waitFor();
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
