// 대표 12/28 "메모관리에서 본사만 보게 하는게 불가": 부서·팀에 공유하면 늘 아래 부서·팀까지 봤다(본사 = 전 직원).
// '이 부서(팀) 사람만'(onlyThis)을 켜면 그 부서·팀에 직접 속한 사람만 본다 — 기본(끔)은 지금처럼 아래까지.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
const T = {};
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('POST', '/api/teams/template', {});
  for (const t of (await ctx.owner.ok('GET', '/api/teams')).teams) T[t.name] = t.id;
  await ctx.owner.ok('PATCH', `/api/teams/${T['영업1팀']}`, { members: [{ userId: ctx.staffA.id, lead: true }] });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('부서(조직) 공유: 이 부서 사람만 켜면 아래 지점 직원은 못 봄 · 끄면 지금처럼 아래까지', async () => {
  const m = ctx.managerA.client;
  const r = await m.ok('POST', '/api/memos', { kind: 'note', title: '본사만 메모', body: '본사 전용 내용', access: [{ unitId: ctx.hq, level: 'view', onlyThis: true }] });
  assert.equal((await ctx.owner.ok('GET', `/api/memos/${r.id}`)).memo.level, 'view', '본사에 직접 속한 사람은 봄');
  assert.equal((await ctx.staffA.client.req('GET', `/api/memos/${r.id}`)).status, 404, '본사 아래 지점 직원은 못 봄');
  assert.equal((await ctx.staffB.client.req('GET', `/api/memos/${r.id}`)).status, 404);
  assert.ok(!(await ctx.staffA.client.ok('GET', '/api/memos')).memos.some((x) => x.id === r.id), '목록에도 안 나옴');
  const d = await m.ok('GET', `/api/memos/${r.id}`);
  assert.deepEqual(d.access.map((a) => [a.kind, a.onlyThis]), [['unit', true]]);
  assert.equal(d.audience, 1, '본사 직속 1명(대표)만');

  await m.ok('PUT', `/api/memos/${r.id}/access`, { access: [{ unitId: ctx.hq, level: 'view' }] });
  assert.equal((await ctx.staffA.client.ok('GET', `/api/memos/${r.id}`)).memo.level, 'view', '끄면 아래 지점까지 봄(기존 동작)');
  assert.equal((await m.ok('GET', `/api/memos/${r.id}`)).access[0].onlyThis, false);
  const [log] = await sql`select detail from audit_logs where action = 'memo.share' and target_id = ${r.id} order by id desc limit 1`;
  assert.equal(log.detail.changed.length, 1, '범위(이 부서만 → 아래 포함)를 바꾼 것도 기록');
});

test('부서·팀 공유: 본사 팀만 켜면 아래 영업1팀은 못 봄', async () => {
  const r = await ctx.managerA.client.ok('POST', '/api/memos', { kind: 'note', title: '본사 팀만', body: 'x', access: [{ teamId: T['본사'], level: 'edit', onlyThis: true }] });
  assert.equal((await ctx.owner.ok('GET', `/api/memos/${r.id}`)).memo.level, 'edit', '본사 팀 직속(대표)은 봄');
  assert.equal((await ctx.staffA.client.req('GET', `/api/memos/${r.id}`)).status, 404, '아래 팀 직원은 못 봄');
  await ctx.managerA.client.ok('PUT', `/api/memos/${r.id}/access`, { access: [{ teamId: T['본사'], level: 'view' }] });
  assert.equal((await ctx.staffA.client.ok('GET', `/api/memos/${r.id}`)).memo.level, 'view', '끄면 아래 팀까지');
});

test('사람에게는 이 부서만 표시가 붙지 않음 · 같은 부서가 두 번이면 넓은 쪽(아래 포함)', async () => {
  const r = await ctx.managerA.client.ok('POST', '/api/memos', { kind: 'note', title: '겹침', body: 'x', access: [{ userId: ctx.staffB.id, level: 'view', onlyThis: true }, { unitId: ctx.hq, level: 'view', onlyThis: true }, { unitId: ctx.hq, level: 'view' }] });
  const d = await ctx.managerA.client.ok('GET', `/api/memos/${r.id}`);
  assert.deepEqual(d.access.map((a) => [a.kind, a.onlyThis]).sort(), [['unit', false], ['user', false]]);
  assert.equal((await ctx.staffA.client.ok('GET', `/api/memos/${r.id}`)).memo.level, 'view');
});

test('대표 12/28 "본사는 4명인데 7명": 볼 사람 줄마다 몇 명인지 · 있는 메모를 바꿀 땐 만든 사람 말고로 셈', async () => {
  // 본사 조직(전 직원이 속한 맨 위 조직)과 본사 부서·팀(조직도)은 다른 것 — 줄마다 인원이 나와야 구분됨
  await ctx.owner.ok('PATCH', `/api/teams/${T['영업부']}`, { members: [{ userId: ctx.managerA.id, lead: true }] });
  const pre = await ctx.owner.ok('POST', '/api/memos/audience', { access: [{ unitId: ctx.hq, level: 'view' }, { teamId: T['본사'], level: 'view', onlyThis: true }] });
  assert.equal(pre.audienceBy[`o:${ctx.hq}`], 3, '본사 조직(아래 지점 포함) = 대표 말고 3명');
  assert.equal(pre.audienceBy[`t:${T['본사']}`], 0, '본사 팀 직속은 대표뿐 → 대표 말고 0명');
  const r = await ctx.managerA.client.ok('POST', '/api/memos', { kind: 'note', title: '인원 확인', body: 'x', access: [{ teamId: T['본사'], level: 'view', onlyThis: true }] });
  const d = await ctx.managerA.client.ok('GET', `/api/memos/${r.id}`);
  assert.deepEqual(d.audienceBy, { [`t:${T['본사']}`]: 1 }, '본사 팀 직속 1명(대표) — 만든 사람 빼고');
  // 슈퍼관리자(대표)가 남의 메모를 바꾸는 중: memoId 를 주면 만든 사람(최매니저) 말고로 셈 → 대표 자신이 1명으로 들어감
  const e = await ctx.owner.ok('POST', '/api/memos/audience', { memoId: r.id, access: [{ teamId: T['본사'], level: 'view', onlyThis: true }] });
  assert.equal(e.audience, 1, '만든 사람 말고 1명(대표)');
  assert.equal((await ctx.staffB.client.req('POST', '/api/memos/audience', { memoId: r.id, access: [] })).status, 404, '고칠 수 없는 메모 번호로는 못 셈');
});
