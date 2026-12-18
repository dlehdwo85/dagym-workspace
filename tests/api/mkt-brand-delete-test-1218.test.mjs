// 대표 12/18 '[시험] 워크인 지워 주세요': 시험 브랜드 지우기 — 관리자만 · 시험 브랜드만(실제 브랜드는 400) · 다른 회사 브랜드는 404 ·
// 규칙·목표는 함께 지워지고 시험 글은 브랜드 없이 남음(is_test 유지) · 실제 글·광고 계정·예산 계획이 걸리면 400(GPT 검수 P1)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql; const B = {};
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  [B.test] = await sql`insert into mkt_brands (tenant, name, test_mode) values ('default', '[시험] 워크인', true) returning id`;
  [B.real] = await sql`insert into mkt_brands (tenant, name) values ('default', '워크인') returning id`;
  await sql`insert into tenants (id, name) values ('t_del1218', '남의 회사') on conflict do nothing`; // mkt_brands.tenant 외래 키
  [B.otherTenant] = await sql`insert into mkt_brands (tenant, name, test_mode) values ('t_del1218', '[시험] 남의 브랜드', true) returning id`;
  await sql`insert into mkt_contents (tenant, title, brand_id, is_test) values ('default', '[시험] 시험 글', ${B.test.id}, true), ('default', '진짜 글', ${B.real.id}, false)`;
  await sql`insert into mkt_goals (tenant, brand_id, month) values ('default', ${B.test.id}, '2026-12'), ('default', ${B.real.id}, '2026-12')`;
  [B.mixed] = await sql`insert into mkt_brands (tenant, name, test_mode) values ('default', '[시험] 섞임', true) returning id`;
  await sql`insert into mkt_contents (tenant, title, brand_id, is_test) values ('default', '합쳐 들어온 실제 글', ${B.mixed.id}, false)`;
  [B.budget] = await sql`insert into mkt_brands (tenant, name, test_mode) values ('default', '[시험] 예산', true) returning id`;
  await sql`insert into mkt_ad_budgets (tenant, month, status, total, brand_plan) values ('default', '2026-12', 'approved', 100000,
    ${sql.json([{ brandId: B.budget.id, name: '[시험] 예산', monthly: 10000 }, { brandId: B.real.id, name: '워크인', monthly: 90000 }])})`;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('관리자 아님 403/404 · 실제 브랜드 400 · 다른 회사 404 — 아무것도 안 지움', async () => {
  const s = await ctx.staffA.client.req('DELETE', `/api/marketing/auto/brands/${B.test.id}`);
  assert.ok([403, 404].includes(s.status), String(s.status));
  assert.equal((await ctx.owner.req('DELETE', `/api/marketing/auto/brands/${B.real.id}`)).status, 400);
  assert.equal((await ctx.owner.req('DELETE', `/api/marketing/auto/brands/${B.otherTenant.id}`)).status, 404);
  assert.equal((await ctx.owner.req('DELETE', `/api/marketing/auto/brands/${B.mixed.id}`)).status, 400, '실제 글이 걸린 시험 브랜드는 못 지움(시험 전환·합치기 우회 막기)');
  assert.equal((await ctx.owner.req('DELETE', `/api/marketing/auto/brands/${B.budget.id}`)).status, 400, '광고 예산 계획에 있으면 못 지움');
  assert.equal((await sql`select count(*)::int n from mkt_brands`)[0].n, 5);
});

test('시험 브랜드 지움(대문자 주소도): 목표 함께 지움 · 시험 글은 브랜드 없이 남음 · 실제 브랜드·예산 그대로', async () => {
  const r = await ctx.owner.ok('DELETE', `/api/marketing/auto/brands/${B.test.id.toUpperCase()}`);
  assert.equal(r.name, '[시험] 워크인');
  assert.equal((await sql`select count(*)::int n from mkt_brands where id = ${B.test.id}`)[0].n, 0);
  assert.equal((await sql`select count(*)::int n from mkt_goals where brand_id is null or brand_id = ${B.real.id}`)[0].n, 1, '시험 브랜드 목표는 지워짐');
  const [c] = await sql`select brand_id, is_test from mkt_contents where title = '[시험] 시험 글'`;
  assert.deepEqual([c.brand_id, c.is_test], [null, true]);
  const [plan] = await sql`select brand_plan from mkt_ad_budgets where tenant = 'default' and month = '2026-12'`;
  assert.deepEqual(plan.brand_plan.map((x) => x.monthly), [10000, 90000], '예산은 건드리지 않음');
  assert.equal((await sql`select count(*)::int n from mkt_brands where id = ${B.real.id}`)[0].n, 1);
});

test("예산 계획에만 걸린 시험 브랜드: ?budgets=remove 면 그 줄만 빼고 지움(다른 줄·총액 그대로) · 실제 글이 걸리면 여전히 400", async () => {
  assert.equal((await ctx.owner.req('DELETE', `/api/marketing/auto/brands/${B.mixed.id}?budgets=remove`)).status, 400);
  const r = await ctx.owner.ok('DELETE', `/api/marketing/auto/brands/${B.budget.id}?budgets=remove`);
  assert.equal(r.budgetLinesRemoved, 1);
  const [plan] = await sql`select total, brand_plan from mkt_ad_budgets where tenant = 'default' and month = '2026-12'`;
  assert.deepEqual(plan.brand_plan.map((x) => [x.brandId, x.monthly]), [[B.real.id, 90000]]);
  assert.equal(Number(plan.total), 100000);
  assert.equal((await sql`select count(*)::int n from mkt_brands where id = ${B.budget.id}`)[0].n, 0);
});
