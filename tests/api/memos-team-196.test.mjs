// #193·#196(데스크톱 12/04 저녁 ⓐ · 대표 12/04 밤 확정): 메모 볼 사람에 부서·팀(teams) · 새 메모 기본 = 쓴 사람의 주 소속 팀(화면이 미리 넣음) ·
// 팀에 공유하면 그 팀과 아래 팀 구성원이 봄(위·옆 팀은 못 봄) · 'n명이 볼 수 있음' 숫자 · 기존 메모(볼 사람 없음)는 그대로 나만.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
const T = {};
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('POST', '/api/teams/template', {});
  for (const t of (await ctx.owner.ok('GET', '/api/teams')).teams) T[t.name] = t.id;
  const set = (id, members) => ctx.owner.ok('PATCH', `/api/teams/${id}`, { members });
  await set(T['영업부'], [{ userId: ctx.managerA.id, lead: true }]);
  await set(T['영업1팀'], [{ userId: ctx.staffA.id, lead: true }]);
  await set(T['영업2팀'], [{ userId: ctx.staffB.id, lead: true }]);
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('볼 사람 고르기 정보: 부서·팀 목록 + 내 주 소속 팀(기본값)', async () => {
  const p = await ctx.staffA.client.ok('GET', '/api/memos/people');
  assert.equal(p.defaultTeamId, T['영업1팀']);
  assert.ok(p.teams.some((t) => t.id === T['마케팅부']));
  const own = await ctx.owner.ok('GET', '/api/memos/people');
  // 로컬 12/13: 대표 주 소속 = 본사(틀이 만든 장)인데 본사 아래에 모든 팀 → 기본이 전 직원이 되므로 미리 넣지 않음(나만 보기로 시작)
  assert.equal(own.defaultTeamId, null, '회사 전체를 덮는 맨 위 단위는 기본으로 안 넣음');
  assert.equal(own.defaultWide, '본사');
  assert.equal(p.defaultWide, null, '팀 소속은 그대로');
  const mgr = await ctx.managerA.client.ok('GET', '/api/memos/people');
  assert.equal(mgr.defaultTeamId, T['영업부'], '부서 소속도 그대로(회사 전체 아님)');
});

test('팀에 공유: 그 팀과 아래 팀 구성원이 봄 · 옆 팀·공유 안 한 위 단위는 못 봄 · 숫자', async () => {
  const r = await ctx.managerA.client.ok('POST', '/api/memos', { kind: 'note', title: '영업부 공지 메모', body: '내용', access: [{ teamId: T['영업부'], level: 'view' }] });
  assert.equal(r.audience, 2, '영업1팀·영업2팀 구성원 2명(만든 사람 빼고)');
  for (const c of [ctx.staffA.client, ctx.staffB.client]) assert.equal((await c.ok('GET', `/api/memos/${r.id}`)).memo.level, 'view');
  assert.equal((await ctx.owner.ok('GET', `/api/memos/${r.id}`)).memo.level, 'view', '대표 12/28: 슈퍼관리자는 팀에 공유된 일반 메모를 봄(보기만)');
  const one = await ctx.staffA.client.ok('POST', '/api/memos', { kind: 'note', title: '1팀 메모', body: 'x', access: [{ teamId: T['영업1팀'], level: 'edit' }] });
  assert.equal(one.audience, 0, '영업1팀에는 나뿐');
  assert.equal((await ctx.staffB.client.req('GET', `/api/memos/${one.id}`)).status, 404, '옆 팀은 못 봄');
  assert.equal((await ctx.managerA.client.req('GET', `/api/memos/${one.id}`)).status, 404, '위 부서도 아래 팀 메모는 공유받아야');
  const d = await ctx.managerA.client.ok('GET', `/api/memos/${r.id}`);
  assert.deepEqual(d.access.map((a) => [a.kind, a.name, a.teamId]), [['team', '영업부', T['영업부']]]);
  assert.equal(d.audience, 2);
  const row = (await ctx.staffB.client.ok('GET', '/api/memos')).memos.find((m) => m.id === r.id);
  assert.equal(row.share_teams, 1);
});

test('미리 세기(저장 전) · 사람+팀 겹치면 한 번 · 다른 회사 팀·대상 둘은 400', async () => {
  const a = await ctx.managerA.client.ok('POST', '/api/memos/audience', { access: [{ teamId: T['영업부'], level: 'view' }, { userId: ctx.staffA.id, level: 'edit' }] });
  assert.equal(a.audience, 2);
  assert.equal((await ctx.managerA.client.ok('POST', '/api/memos/audience', { access: [] })).audience, 0, '나만 보기');
  assert.equal((await ctx.managerA.client.req('POST', '/api/memos/audience', { access: [{ teamId: '00000000-0000-4000-8000-000000000000', level: 'view' }] })).status, 400);
  assert.equal((await ctx.managerA.client.req('POST', '/api/memos', { kind: 'note', title: 'x', access: [{ teamId: T['영업부'], userId: ctx.staffA.id, level: 'view' }] })).status, 400, '대상은 하나씩');
});

test('볼 사람 바꾸기에 팀 · 기존처럼 access 없이 만들면 나만(서버 기본은 그대로)', async () => {
  const m = await ctx.staffB.client.ok('POST', '/api/memos', { kind: 'note', title: '나만 메모', body: 'x' });
  assert.equal(m.audience, 0);
  assert.equal((await ctx.managerA.client.req('GET', `/api/memos/${m.id}`)).status, 404);
  const s = await ctx.staffB.client.ok('PUT', `/api/memos/${m.id}/access`, { access: [{ teamId: T['영업부'], level: 'view' }] });
  assert.equal(s.audience, 2, '영업부장 + 영업1팀원');
  assert.equal((await ctx.managerA.client.ok('GET', `/api/memos/${m.id}`)).memo.level, 'view');
  const [{ n }] = await sql`select count(*)::int n from memo_access where memo_id = ${m.id} and team_id is not null`;
  assert.equal(n, 1);
});
