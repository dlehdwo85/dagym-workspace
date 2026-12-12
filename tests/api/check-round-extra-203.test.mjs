// #203(대표 12/05 '점검 화면 항목 추가/빼기'): 코스 점검 중에 코스에 없는 항목을 찾아 더하면 맨 아래 '점검 중 더한 항목' 묶음으로,
// 적은 결과는 빼기(코스 항목 = 안 적음으로 · 더한 항목 = 목록에서 빠짐) — 점검이 끝나기 전, 점검자 본인만 · 다른 사람은 409 · 직원은 404
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql;
before(async () => { await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

const items = (r) => r.steps.flatMap((s) => s.items.map((i) => ({ ...i, step: s.name, placeTypeId: s.placeTypeId })));

test('코스에 없는 항목 더하기 → 점검 중 더한 항목 · 빼기 · 코스 항목 적은 것 지우기 · 권한', async () => {
  await ctx.owner.ok('GET', '/api/check/courses'); // 기본 템플릿·기본 코스 준비
  const types = (await ctx.owner.ok('GET', '/api/check/place-types')).placeTypes;
  const door = types.find((t) => t.name === '출입구·로비').id;
  const course = (await ctx.owner.ok('POST', '/api/check/courses', { name: '입구만', orgUnitId: ctx.siteA, placeTypeIds: [door], includeGeneral: false })).id;
  const round = (await ctx.owner.ok('POST', '/api/check/rounds', { orgUnitId: ctx.siteA, courseId: course })).id;
  let r = await ctx.owner.ok('GET', `/api/check/rounds/${round}`);
  assert.deepEqual(r.steps.map((s) => s.name), ['출입구·로비']);
  assert.ok(!items(r).some((i) => i.title === '조명'), '조명(공간 없는 항목)은 이 코스에 없음');
  const total0 = r.total;
  // 찾아서 더하기
  const found = (await ctx.owner.ok('GET', `/api/check/rounds/${round}/items?q=${encodeURIComponent('조명')}`)).items.find((i) => i.title === '조명');
  assert.ok(found);
  await ctx.owner.ok('PUT', `/api/check/rounds/${round}/results`, { itemId: found.id, verdict: 'fix', memo: '복도 등 하나 꺼짐' });
  r = await ctx.owner.ok('GET', `/api/check/rounds/${round}`);
  assert.deepEqual(r.steps.map((s) => s.name), ['출입구·로비', '점검 중 더한 항목']);
  const lamp = items(r).find((i) => i.title === '조명');
  assert.deepEqual([lamp.step, lamp.result.verdict, lamp.result.memo, r.total, r.count.fix], ['점검 중 더한 항목', 'fix', '복도 등 하나 꺼짐', total0 + 1, 1]);
  // 코스 항목 적기
  const floor = items(r).find((i) => i.title === '출입구 바닥');
  await ctx.owner.ok('PUT', `/api/check/rounds/${round}/results`, { itemId: floor.id, placeTypeId: floor.placeTypeId, verdict: 'ok' });
  r = await ctx.owner.ok('GET', `/api/check/rounds/${round}`);
  const floorRes = items(r).find((i) => i.title === '출입구 바닥').result;
  // 권한: 직원 404 · 다른 사람(점검자 아님) 409 · 다른 회차 결과 id 404
  assert.equal((await ctx.staffA.client.req('DELETE', `/api/check/rounds/${round}/results/${floorRes.id}`)).status, 404);
  assert.equal((await ctx.managerA.client.req('DELETE', `/api/check/rounds/${round}/results/${floorRes.id}`)).status, 409);
  assert.equal((await ctx.owner.req('DELETE', `/api/check/rounds/${round}/results/00000000-0000-4000-8000-000000000000`)).status, 404);
  // 코스 항목 적은 것 지우기 → 안 적음으로(목록엔 남음)
  await ctx.owner.ok('DELETE', `/api/check/rounds/${round}/results/${floorRes.id}`);
  r = await ctx.owner.ok('GET', `/api/check/rounds/${round}`);
  assert.equal(items(r).find((i) => i.title === '출입구 바닥').result, null);
  // 더한 항목 빼기 → 묶음째 사라짐
  await ctx.owner.ok('DELETE', `/api/check/rounds/${round}/results/${lamp.result.id}`);
  r = await ctx.owner.ok('GET', `/api/check/rounds/${round}`);
  assert.deepEqual([r.steps.map((s) => s.name), r.total, r.done, r.count], [['출입구·로비'], total0, 0, { ok: 0, fix: 0, na: 0 }]);
  // 끝낸 점검은 못 뺌
  await ctx.owner.ok('PUT', `/api/check/rounds/${round}/results`, { itemId: floor.id, placeTypeId: floor.placeTypeId, verdict: 'ok' });
  await ctx.owner.ok('POST', `/api/check/rounds/${round}/finish`, {});
  r = await ctx.owner.ok('GET', `/api/check/rounds/${round}`);
  assert.equal((await ctx.owner.req('DELETE', `/api/check/rounds/${round}/results/${items(r).find((i) => i.title === '출입구 바닥').result.id}`)).status, 409);
});
