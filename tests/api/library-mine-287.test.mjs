// #287 (대표 12/10 "내 파일에서 본사파일로 파일을 옮기려고 할 때 방법이 보이지 않습니다"):
// 내 파일 → 본사·부서·팀으로 옮기기 — 올린 사람 누구나 자기 자료만 · 받는 곳은 내가 올릴 수 있는 곳(그 구성원·대표·관리자)
// 회사 전체는 본사가 있으면 대표·관리자만 · 넣을 폴더 고르기 · 보안 등급 그대로 · 되돌리기는 옮긴 본인만(내 파일은 대표도 못 봄)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql; const T = {}; const F = {};
const team = (b) => ctx.owner.ok('POST', '/api/teams', { members: [], ...b }).then((r) => r.id);
async function up(c, name, extra = {}) {
  const r = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 4, folder: extra.folder ?? '', ...extra });
  await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body: Buffer.from('abcd') });
  await c.ok('POST', `/api/library/${r.id}/complete`);
  return r.id;
}
const row = async (id) => (await sql`select scope, team_id, folder, security from library_files where id = ${id}`)[0];
const move = (c, b) => c.req('POST', '/api/library/folder-move', b);

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  T.hq = await team({ name: '본사', kind: 'hq', members: [{ userId: ctx.staffA.id }, { userId: ctx.managerA.id, lead: true }] });
  T.ops = await team({ name: '운영부', kind: 'dept', parentId: T.hq, members: [{ userId: ctx.staffB.id, lead: true }] });
  F.a = await up(ctx.staffA.client, '내 견적.txt', { scope: 'mine', folder: '내자료' });
  F.b = await up(ctx.staffA.client, '내 메모.txt', { scope: 'mine', folder: '내자료' });
  F.p1 = await up(ctx.staffA.client, '계획.txt', { scope: 'mine', folder: '프로젝트' });
  F.p2 = await up(ctx.staffA.client, '일정.txt', { scope: 'mine', folder: '프로젝트/세부' });
  await ctx.staffA.client.ok('POST', '/api/library/folders', { path: '프로젝트/빈칸', scope: 'mine' });
  F.bMine = await up(ctx.staffB.client, '박직원 것.txt', { scope: 'mine' });
  await sql`update library_files set security = 'public' where id = ${F.b}`; // 등급이 바뀌지 않는지 보려고 하나는 공개
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#287 내 파일 → 본사·부서·팀', () => {
  test('받는 곳 규칙: 구성원이 아닌 팀 400 · 본사가 있으면 회사 전체는 대표·관리자만 403 · 남의 내 파일 404 · 전체 옮기기 400', async () => {
    const A = ctx.staffA.client;
    assert.equal((await move(A, { mode: 'ids', from: 'mine', to: `team:${T.ops}`, ids: [F.a], preview: true })).status, 400, '운영팀 구성원 아님');
    assert.equal((await move(A, { mode: 'ids', from: 'mine', to: 'company', ids: [F.a], preview: true })).status, 403, '본사가 있는 회사의 회사 전체');
    assert.equal((await move(A, { mode: 'ids', from: 'mine', to: `team:${T.hq}`, ids: [F.bMine], preview: true })).status, 404, '박직원의 내 파일');
    assert.equal((await move(A, { mode: 'whole', from: 'mine', to: `team:${T.hq}`, preview: true })).status, 400);
    assert.equal((await move(A, { mode: 'ids', from: 'mine', to: 'mine', ids: [F.a], preview: true })).status, 400, '받는 곳이 내 파일');
    assert.equal((await A.req('POST', `/api/library/folder-move/${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}/undo`, {})).status, 404);
  });

  test('미리보기: 자료 수·보는 사람(지금 나 1명 → 본사 사람들) — 아무것도 바꾸지 않음', async () => {
    const before0 = await sql`select id, scope, team_id, folder, security from library_files order by id`;
    const pv = await ctx.staffA.client.ok('POST', '/api/library/folder-move', { mode: 'ids', from: 'mine', to: `team:${T.hq}`, ids: [F.a, F.b], preview: true });
    assert.equal(pv.files, 2);
    assert.deepEqual([pv.from.name, pv.to.name], ['내 파일', '본사']);
    assert.equal(pv.people.before, 1, '지금은 나만');
    assert.ok(pv.people.after > 1, `옮긴 뒤 본사 사람들이 봄 ${JSON.stringify(pv.people)}`);
    assert.ok(pv.people.gainNames.includes('최매니저'), '본사 구성원이 새로 봄');
    assert.deepEqual(await sql`select id, scope, team_id, folder, security from library_files order by id`, before0, '미리보기는 바꾸지 않음');
  });

  test('고른 자료 옮기기(넣을 폴더 고름) → 본사 뿌리 · 등급 그대로 · 본사 사람에게 보임 · 기록은 본인 것만 · 되돌리기는 본인만', async () => {
    const A = ctx.staffA.client;
    const r = await A.ok('POST', '/api/library/folder-move', { mode: 'ids', from: 'mine', to: `team:${T.hq}`, ids: [F.a, F.b], toFolder: '공유 자료' });
    assert.equal(r.moved, 2);
    assert.deepEqual(await row(F.a), { scope: 'team', team_id: T.hq, folder: '공유 자료', security: 'internal' });
    assert.deepEqual(await row(F.b), { scope: 'team', team_id: T.hq, folder: '공유 자료', security: 'public' }, '등급은 그대로');
    const seen = await ctx.managerA.client.ok('GET', `/api/library?roots=1&scope=team&teamId=${T.hq}`);
    assert.deepEqual(seen.files.map((f) => f.file_name).sort(), ['내 견적.txt', '내 메모.txt'], '본사 구성원이 봄');
    const mineNow = await A.ok('GET', '/api/library?roots=1&scope=mine');
    assert.ok(!mineNow.files.some((f) => [F.a, F.b].includes(f.id)), '내 파일에서 빠짐');
    // 기록: 본인은 자기 것 · 다른 직원은 못 봄 · 대표는 전체
    const logA = await A.ok('GET', '/api/library/folder-move');
    assert.equal(logA.moves.length, 1); assert.equal(logA.moves[0].from_name, '내 파일'); assert.equal(logA.moves[0].to_name, '본사');
    assert.deepEqual((await ctx.staffB.client.ok('GET', '/api/library/folder-move')).moves, []);
    assert.equal((await ctx.owner.ok('GET', '/api/library/folder-move')).moves[0].id, r.id);
    // 되돌리기: 다른 직원·대표도 못 함(내 파일은 본인만) → 본인은 됨, 원래 폴더로
    assert.equal((await ctx.staffB.client.req('POST', `/api/library/folder-move/${r.id}/undo`, {})).status, 404);
    assert.equal((await ctx.owner.req('POST', `/api/library/folder-move/${r.id}/undo`, {})).status, 404);
    const u = await A.ok('POST', `/api/library/folder-move/${r.id}/undo`, {});
    assert.equal(u.restored, 2);
    assert.deepEqual(await row(F.a), { scope: 'mine', team_id: null, folder: '내자료', security: 'internal' });
    assert.deepEqual(await row(F.b), { scope: 'mine', team_id: null, folder: '내자료', security: 'public' });
    const [al] = await sql`select detail from audit_logs where action = 'library.folder_move' order by created_at desc limit 1`;
    assert.equal(al.detail.from, 'mine');
  });

  test('폴더 통째로: 하위·빈 폴더까지 본사로 → 내 파일에서 폴더가 사라짐 → 되돌리면 내 파일 폴더로', async () => {
    const A = ctx.staffA.client;
    const r = await A.ok('POST', '/api/library/folder-move', { mode: 'folder', from: 'mine', to: `team:${T.hq}`, folder: '프로젝트' });
    assert.equal(r.moved, 2);
    assert.deepEqual(await row(F.p2), { scope: 'team', team_id: T.hq, folder: '프로젝트/세부', security: 'internal' });
    const mineF = await sql`select path from library_scope_folders where scope = 'mine' and owner_id = ${ctx.staffA.id} order by path`;
    assert.ok(!mineF.some((x) => x.path.startsWith('프로젝트')), `내 파일 빈 폴더 행도 옮김 ${JSON.stringify(mineF)}`);
    const hqF = await sql`select path from library_scope_folders where scope = 'team' and team_id = ${T.hq} order by path`;
    assert.ok(hqF.some((x) => x.path === '프로젝트/빈칸'), '빈 폴더도 본사에');
    await A.ok('POST', `/api/library/folder-move/${r.id}/undo`, {});
    assert.deepEqual(await row(F.p1), { scope: 'mine', team_id: null, folder: '프로젝트', security: 'internal' });
    const back = await sql`select path from library_scope_folders where scope = 'mine' and owner_id = ${ctx.staffA.id} order by path`;
    assert.ok(back.some((x) => x.path === '프로젝트/빈칸'), '빈 폴더도 내 파일로 돌아옴');
  });

  test('대표·관리자는 회사 전체로도 · 본사가 없는 회사의 직원은 회사 전체로 옮길 수 있음(폴더 권한 표를 따름)', async () => {
    const mineO = await up(ctx.owner, '대표 메모.txt', { scope: 'mine' });
    const r = await ctx.owner.ok('POST', '/api/library/folder-move', { mode: 'ids', from: 'mine', to: 'company', ids: [mineO] });
    assert.equal(r.moved, 1);
    assert.equal((await row(mineO)).scope, 'company');
    await sql`update teams set kind = 'dept' where id = ${T.hq}`; // 본사 단위 없음
    try {
      const pv = await ctx.staffA.client.ok('POST', '/api/library/folder-move', { mode: 'ids', from: 'mine', to: 'company', ids: [F.a], preview: true });
      assert.equal(pv.files, 1);
    } finally { await sql`update teams set kind = 'hq' where id = ${T.hq}`; }
  });
});
