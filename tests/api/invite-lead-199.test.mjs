// #199 ①(데스크톱 12/04 밤 권한 검수): 책임자 역할(부서 책임자·현장 관리자)로 초대하면 주 소속 부서·팀의 장으로 자동 —
// 그 단위에 이미 장이 있으면 바꾸지 않고 알려 줌 · 직원 역할은 장 아님 · lead:false 면 장 안 함.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
const T = {};
const lead = async (team, userId) => (await sql`select is_lead from team_members where team_id = ${team} and user_id = ${userId}`)[0]?.is_lead;
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('POST', '/api/teams/template', {});
  for (const t of (await ctx.owner.ok('GET', '/api/teams')).teams) T[t.name] = t.id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('부서 책임자로 초대 → 그 부서의 장 · 같은 부서에 두 번째 책임자는 장 그대로(알림)', async () => {
  const a = await ctx.owner.ok('POST', '/api/admin/users', { email: 'lead1@dagym.test', name: '영업부장', role: 'dept_lead', teamIds: [T['영업부']] });
  assert.deepEqual([a.lead.set, a.lead.teamName], [true, '영업부']);
  assert.equal(await lead(T['영업부'], a.userId), true);
  const b = await ctx.owner.ok('POST', '/api/admin/users', { email: 'lead2@dagym.test', name: '둘째책임', role: 'dept_lead', teamIds: [T['영업부']] });
  assert.deepEqual([b.lead.set, b.lead.keptLead], [false, '영업부장']);
  assert.equal(await lead(T['영업부'], b.userId), false);
  assert.equal(await lead(T['영업부'], a.userId), true, '먼저 있던 장은 그대로');
});

test('현장 관리자 · 주 소속(겸직 중 고른 곳)의 장 · lead:false 면 안 함 · 직원은 장 아님 · 부서 없이 초대는 그대로', async () => {
  const c = await ctx.owner.ok('POST', '/api/admin/users', { email: 'site1@dagym.test', name: '1팀관리', role: 'site_manager', teamIds: [T['마케팅부'], T['영업1팀']], primaryTeamId: T['영업1팀'] });
  assert.equal(c.lead.set, true); assert.equal(await lead(T['영업1팀'], c.userId), true); assert.equal(await lead(T['마케팅부'], c.userId), false, '겸직은 장 아님');
  const d = await ctx.owner.ok('POST', '/api/admin/users', { email: 'site2@dagym.test', name: '2팀관리', role: 'site_manager', teamIds: [T['영업2팀']], lead: false });
  assert.equal(d.lead, null); assert.equal(await lead(T['영업2팀'], d.userId), false);
  const e = await ctx.owner.ok('POST', '/api/admin/users', { email: 'staff9@dagym.test', name: '직원구', role: 'staff', teamIds: [T['영업2팀']] });
  assert.equal(e.lead, null); assert.equal(await lead(T['영업2팀'], e.userId), false);
  const f = await ctx.owner.ok('POST', '/api/admin/users', { email: 'lead3@dagym.test', name: '소속없음', role: 'dept_lead' });
  assert.equal(f.lead, null);
});
