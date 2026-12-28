// 대표 12/28 "팀단위에서 메모한게 제 슈퍼관리자 계정에서 보이지 않음" · "계정별로·팀별로 메모"
// 슈퍼관리자는 부서·팀·조직에 공유된 일반 메모를 '보기'로 본다(나만 보기·사람 공유·주요 메모는 그대로 못 봄).
// 목록은 만든 사람(계정)·공유된 부서·팀으로 거를 수 있다 — 보이는 메모 안에서만.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
const T = {}, N = {};
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('POST', '/api/teams/template', {});
  for (const t of (await ctx.owner.ok('GET', '/api/teams')).teams) T[t.name] = t.id;
  await ctx.owner.ok('PATCH', `/api/teams/${T['영업1팀']}`, { members: [{ userId: ctx.staffA.id, lead: true }] });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('슈퍼관리자: 팀 일반 메모는 봄(보기만) · 나만 보기·사람 공유·팀 주요 메모는 못 봄', async () => {
  const c = ctx.staffA.client;
  N.team = (await c.ok('POST', '/api/memos', { kind: 'note', title: '1팀 공지', body: '팀 내용', access: [{ teamId: T['영업1팀'], level: 'view' }] })).id;
  N.unit = (await c.ok('POST', '/api/memos', { kind: 'note', title: '지점 공지', body: '지점 내용', access: [{ unitId: ctx.siteA, level: 'view' }] })).id;
  N.self = (await c.ok('POST', '/api/memos', { kind: 'note', title: '나만', body: '개인 내용', access: [] })).id;
  N.person = (await c.ok('POST', '/api/memos', { kind: 'note', title: '사람 공유', body: '둘만', access: [{ userId: ctx.managerA.id, level: 'view' }] })).id;
  const d = await ctx.owner.ok('GET', `/api/memos/${N.team}`);
  assert.deepEqual([d.memo.level, d.memo.body], ['view', '팀 내용']);
  assert.equal((await ctx.owner.ok('GET', `/api/memos/${N.unit}`)).memo.level, 'view', '조직(지점) 공유도 팀 메모');
  for (const id of [N.self, N.person]) assert.equal((await ctx.owner.req('GET', `/api/memos/${id}`)).status, 404, '팀 공유가 아닌 메모는 그대로');
  assert.equal((await ctx.owner.req('PATCH', `/api/memos/${N.team}`, { title: '바꿈' })).status, 403, '보기만 — 못 고침');
  const list = (await ctx.owner.ok('GET', '/api/memos')).memos.map((m) => m.id);
  assert.ok(list.includes(N.team) && list.includes(N.unit) && !list.includes(N.self) && !list.includes(N.person), '평소 목록에도 팀 메모가 보임');
  const status = await ctx.owner.ok('GET', '/api/memos/status');
  if (status.secretReady) {
    const s = await c.ok('POST', '/api/memos', { kind: 'secret', title: '팀 계정', siteUrl: 'https://x.example', username: 'u', password: 'p-1234-zz', access: [{ teamId: T['영업1팀'], level: 'view' }] });
    assert.equal((await ctx.owner.req('GET', `/api/memos/${s.id}`)).status, 404, '팀 주요 메모(아이디·비밀번호)는 공유받아야');
  }
  // 슈퍼관리자가 아니면 그대로 못 봄
  await sql`update users set platform_admin = false where id = ${ctx.ownerId}`;
  assert.equal((await ctx.owner.req('GET', `/api/memos/${N.team}`)).status, 404, '슈퍼관리자가 아니면 팀 메모도 공유받아야');
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
});

test('목록 거르기: 계정별(만든 사람)·팀별(공유된 부서·팀) — 보이는 메모 안에서만', async () => {
  const c = ctx.staffA.client;
  const mine = (await c.ok('GET', '/api/memos?owner=me')).memos.map((m) => m.id);
  assert.ok(mine.includes(N.self) && mine.includes(N.team));
  const byTeam = (await c.ok('GET', `/api/memos?kind=note&team=${T['영업1팀']}`)).memos.map((m) => m.id);
  assert.deepEqual(byTeam, [N.team], '그 팀에 공유된 일반 메모만');
  assert.equal((await ctx.staffB.client.ok('GET', `/api/memos?owner=${ctx.staffA.id}`)).memos.length, 0, '거르기로 안 보이는 메모가 나오지 않음');
  assert.equal((await c.ok('GET', '/api/memos?owner=not-a-uuid&team=x')).memos.length >= 4, true, '잘못된 값은 무시');
});
