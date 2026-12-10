// #191 (12/04 데스크톱 요청 · 대표 12/04 급한 묶음): 자료실 폴더를 통째로 부서·팀(또는 회사 공통)으로 옮기기 — 미리보기 · 되돌리기
// 대표·관리자만 · 볼 수 있는 사람 계산은 목록 규칙과 같음 · 회사 폴더 등급은 파일 등급으로 남김(팀 자료 목록은 파일 등급으로 거름)
// 업무 첨부·영업/마케팅 공간 자료는 회사 공통에 남음 · 다른 회사 팀 404 · 직원은 못 함 · 되돌리면 그 뒤 손대지 않은 자료만 원래대로
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, other; const T = {}; const F = {};
const team = (b) => ctx.owner.ok('POST', '/api/teams', { members: [], ...b }).then((r) => r.id);
async function up(c, name, extra = {}) {
  const r = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 4, folder: extra.folder ?? '', ...extra });
  await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body: Buffer.from('abcd') });
  await c.ok('POST', `/api/library/${r.id}/complete`);
  return r.id;
}
const lib = (c, q = '') => c.ok('GET', `/api/library?roots=1${q}`);
const names = (d) => d.files.map((f) => f.file_name).sort();
const at = (id) => `&scope=team&teamId=${id}`;
const row = async (id) => (await sql`select scope, team_id, folder, security from library_files where id = ${id}`)[0];
const move = (c, b) => c.req('POST', '/api/library/folder-move', b);

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  T.ops = await team({ name: '운영부', kind: 'dept', members: [{ userId: ctx.managerA.id, lead: true }] });
  T.ops1 = await team({ name: '운영1팀', kind: 'team', parentId: T.ops, members: [{ userId: ctx.staffA.id, lead: true }] });
  T.sales = await team({ name: '영업부', kind: 'dept', members: [{ userId: ctx.staffB.id, lead: true }] });
  // 회사 공통 '인사' 폴더(하위 '인사/평가' + 빈 폴더 '인사/빈칸') · 폴더 등급 내부
  F.a = await up(ctx.owner, '취업규칙.txt', { folder: '인사' });
  F.b = await up(ctx.owner, '평가 양식.txt', { folder: '인사/평가' });
  await ctx.owner.ok('POST', '/api/library/folders', { path: '인사/빈칸' });
  await ctx.owner.ok('PUT', '/api/library/folder-security', { folder: '인사', security: 'internal' });
  F.other = await up(ctx.owner, '회사 소개서.txt', { folder: '브랜드' }); // 다른 폴더 — 그대로 있어야
  // 올릴 때 기본 등급은 내부 — 폴더 등급이 파일 등급으로 올라가는 것을 보려고 파일 등급을 공개로 둔다
  await sql`update library_files set security = 'public' where id = any(${[F.a, F.b, F.other]}::uuid[])`;
  // 다른 회사(가입) + 그 회사 부서
  const c = new Client('ceo@move-1204.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@move-1204.test', password: 'signup-pass-1234', name: '새대표', mode: 'team', company: '다른회사', industry: '기타', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  const me = await c.ok('GET', '/api/auth/me');
  other = { c, id: me.user.id };
  other.team = (await c.ok('POST', '/api/teams', { name: '다른회사 개발부', kind: 'dept', members: [{ userId: other.id, lead: true }] })).id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#191 폴더 통째로 부서·팀으로 옮기기', () => {
  test('직원·현장 관리자는 못 함(미리보기 포함) · 다른 회사 팀은 404 · 같은 곳·잘못된 값 400', async () => {
    for (const c of [ctx.staffA.client, ctx.managerA.client]) {
      assert.equal((await move(c, { from: 'company', to: `team:${T.ops1}`, folder: '인사', preview: true })).status, 403);
      assert.deepEqual((await c.ok('GET', '/api/library/folder-move')).moves, [], '#287: 직원은 자기가 내 파일에서 꺼낸 기록만(대표·관리자 기록은 안 보임)');
    }
    assert.equal((await move(ctx.owner, { from: 'company', to: `team:${other.team}`, folder: '인사', preview: true })).status, 404, '다른 회사 팀');
    assert.equal((await move(other.c, { from: `team:${other.team}`, to: 'company', folder: '인사', preview: true })).status, 404, '다른 회사에서 우리 폴더는 없음');
    assert.equal((await move(ctx.owner, { from: 'company', to: 'company', folder: '인사', preview: true })).status, 400);
    assert.equal((await move(ctx.owner, { from: 'company', to: 'mine', folder: '인사', preview: true })).status, 400, '내 파일로는 못 옮김(받는 곳 아님)');
    assert.equal((await move(ctx.owner, { from: 'mine', to: 'company', folder: '인사', preview: true })).status, 404, '#287 내 파일에서 꺼내기 — 내 파일에 그 폴더가 없음');
    assert.equal((await move(ctx.owner, { from: 'company', to: `team:${T.ops1}`, folder: '없는폴더', preview: true })).status, 404);
  });

  test('미리보기: 자료 수·하위 폴더·등급 올림·보는 사람 전→후(새로 보게 되는·못 보게 되는 사람) — 아무것도 바꾸지 않음', async () => {
    const t0 = await sql`select id, scope, team_id, folder, security, updated_at from library_files order by id`;
    const pv = await ctx.owner.ok('POST', '/api/library/folder-move', { from: 'company', to: `team:${T.ops1}`, folder: '인사', preview: true });
    assert.equal(pv.files, 2); assert.equal(pv.subfolders, 2, '인사/평가 + 빈 폴더 인사/빈칸');
    assert.equal(pv.raised, 2, '회사 폴더 등급(내부)을 파일 등급으로');
    assert.deepEqual([pv.keptTask, pv.keptSpace, pv.mergeInto], [0, 0, 0]);
    assert.deepEqual([pv.from.name, pv.to.name], ['회사 전체', '운영1팀']); // #244 이름 '회사 전체'
    // 지금: 회사 공통 '인사'(내부) = 내부 등급을 보는 사람 · 옮긴 뒤: 운영1팀 구성원 + 위 부서(운영부) + 대표·관리자
    // 운영1팀은 '팀' 종류라 기본이 '자기 팀만'(격리) — 이직원은 지금 회사 공통 자료(남이 올린 것)를 못 보고, 옮기면 자기 팀 자료로 봄
    const P = pv.people;
    assert.deepEqual([P.before, P.after], [3, 3], '지금 대표·박직원·최매니저 → 옮긴 뒤 대표·이직원·최매니저');
    assert.deepEqual(P.loseNames, ['박직원'], '다른 부서 직원은 못 보게 됨(공개 방식 = 부서·팀별)');
    assert.deepEqual(P.gainNames, ['이직원'], '격리 팀 직원은 자기 팀 자료가 되어 새로 봄');
    const t1 = await sql`select id, scope, team_id, folder, security, updated_at from library_files order by id`;
    assert.deepEqual(t1, t0, '미리보기는 자료를 바꾸지 않음');
    assert.equal((await sql`select count(*)::int n from library_folder_moves`)[0].n, 0);
  });

  test('옮기기: 운영1팀 뿌리에 같은 경로로 · 등급 올림 · 빈 폴더도 · 다른 폴더·다른 팀은 그대로 · 볼 수 있는 사람만 봄', async () => {
    const r = await ctx.owner.ok('POST', '/api/library/folder-move', { from: 'company', to: `team:${T.ops1}`, folder: '인사' });
    assert.equal(r.moved, 2); assert.equal(r.skipped, 0); assert.ok(r.id);
    F.move1 = r.id;
    assert.deepEqual(await row(F.a), { scope: 'team', team_id: T.ops1, folder: '인사', security: 'internal' });
    assert.deepEqual(await row(F.b), { scope: 'team', team_id: T.ops1, folder: '인사/평가', security: 'internal' });
    assert.deepEqual(await row(F.other), { scope: 'company', team_id: null, folder: '브랜드', security: 'public' }, '다른 폴더는 그대로');
    // 빈 폴더: 회사 공통에서 빠지고 운영1팀에 생김
    assert.equal((await sql`select count(*)::int n from library_folders where path like '인사%'`)[0].n, 0);
    // '인사/평가'는 파일이 있어 생기는 폴더(빈 폴더 행 없음) — 옮긴 폴더 자체와 빈 폴더만 행으로 만듦
    assert.deepEqual((await sql`select path from library_scope_folders where team_id = ${T.ops1} order by path`).map((x) => x.path), ['인사', '인사/빈칸']);
    // 대표: 회사 공통에는 없고 운영1팀에 있음
    assert.deepEqual(names(await lib(ctx.owner, '&scope=company')), ['회사 소개서.txt']);
    const o = await lib(ctx.owner, at(T.ops1));
    assert.deepEqual(names(o), ['취업규칙.txt', '평가 양식.txt']);
    assert.ok(o.folders.some((f) => f.folder === '인사/빈칸'), '빈 폴더도 팀 뿌리 폴더 목록에');
    // 운영1팀 직원(내부 등급 볼 수 있음): 봄 · 위 부서 관리자: 봄 · 다른 부서 직원: 팀 뿌리 404, 검색에도 없음
    assert.deepEqual(names(await lib(ctx.staffA.client, at(T.ops1))), ['취업규칙.txt', '평가 양식.txt']);
    assert.deepEqual(names(await lib(ctx.managerA.client, at(T.ops1))), ['취업규칙.txt', '평가 양식.txt']);
    assert.equal((await ctx.staffB.client.req('GET', `/api/library?roots=1${at(T.ops1)}`)).status, 404);
    const s = await lib(ctx.staffB.client, `&q=${encodeURIComponent('취업규칙')}&all=1`);
    assert.equal(s.files.length, 0, '다른 부서 직원 검색에도 없음');
    assert.equal((await ctx.staffB.client.req('GET', `/api/library/${F.a}`)).status, 404, '다른 부서 직원 상세 404');
    // 기록·감사
    const log = await ctx.owner.ok('GET', '/api/library/folder-move');
    assert.equal(log.moves[0].folder, '인사'); assert.equal(log.moves[0].to_name, '운영1팀'); assert.equal(log.moves[0].moved, 2);
    assert.equal((await sql`select count(*)::int n from audit_logs where action = 'library.folder_move'`)[0].n, 1);
  });

  test('팀 → 다른 팀, 팀 → 회사 공통도 · 다른 회사에서 그 기록 되돌리기는 404', async () => {
    assert.equal((await other.c.req('POST', `/api/library/folder-move/${F.move1}/undo`, {})).status, 404);
    const pv = await ctx.owner.ok('POST', '/api/library/folder-move', { from: `team:${T.ops1}`, to: `team:${T.sales}`, folder: '인사/평가', preview: true });
    assert.equal(pv.files, 1); assert.equal(pv.raised, 0, '팀 → 팀은 이미 파일 등급');
    assert.deepEqual(pv.people.gainNames, ['박직원'], '영업부 직원이 새로 봄');
    assert.deepEqual([...pv.people.loseNames].sort(), ['이직원', '최매니저'].sort(), '운영1팀·운영부 사람은 못 보게 됨');
    const r = await ctx.owner.ok('POST', '/api/library/folder-move', { from: `team:${T.ops1}`, to: `team:${T.sales}`, folder: '인사/평가' });
    assert.equal(r.moved, 1);
    assert.deepEqual(await row(F.b), { scope: 'team', team_id: T.sales, folder: '인사/평가', security: 'internal' });
    // 되돌리기(팀 → 팀)
    const u = await ctx.owner.ok('POST', `/api/library/folder-move/${r.id}/undo`, {});
    assert.equal(u.restored, 1);
    assert.deepEqual(await row(F.b), { scope: 'team', team_id: T.ops1, folder: '인사/평가', security: 'internal' });
    assert.equal((await ctx.owner.req('POST', `/api/library/folder-move/${r.id}/undo`, {})).status, 409, '두 번 되돌리기 없음');
  });

  test('되돌리기(회사 공통 → 팀): 원래 뿌리·원래 등급 · 빈 폴더 복구 · 그 뒤 다른 곳으로 옮긴 자료는 그대로', async () => {
    // 하나는 사람이 내 파일 대신 다른 팀으로 다시 옮김 → 되돌리기에서 건너뜀
    await ctx.owner.ok('PATCH', `/api/library/${F.b}`, { scope: 'team', teamId: T.sales });
    const u = await ctx.owner.ok('POST', `/api/library/folder-move/${F.move1}/undo`, {});
    assert.deepEqual([u.restored, u.skipped], [1, 1]);
    assert.deepEqual(await row(F.a), { scope: 'company', team_id: null, folder: '인사', security: 'public' }, '원래 뿌리·원래 등급(폴더 등급은 폴더에 그대로)');
    assert.equal((await row(F.b)).team_id, T.sales, '그 뒤 옮긴 자료는 그대로');
    assert.deepEqual((await sql`select path from library_folders where path like '인사%' order by path`).map((x) => x.path), ['인사/빈칸'], '원래 있던 빈 폴더 행만 되살림');
    assert.equal((await sql`select count(*)::int n from library_scope_folders where team_id = ${T.ops1} and path = '인사/빈칸'`)[0].n, 0, '옮기며 만든 빈 폴더는 지움');
    assert.equal((await sql`select count(*)::int n from audit_logs where action = 'library.folder_move_undo'`)[0].n, 2);
    // 회사 공통으로 돌아온 자료는 회사 폴더 등급(내부)대로 — 직원은 내부 등급을 볼 수 있을 때만(목록 규칙 그대로)
    assert.ok(names(await lib(ctx.owner, '&scope=company')).includes('취업규칙.txt'));
  });

  test('업무 첨부·영업/마케팅 공간 자료는 회사 공통에 남김 · 볼 수 없는 등급이 섞이면 옮기지 않음(관리자) · 체험 계정 거절', async () => {
    // 업무 첨부(자료실 자동 등록) — task_id 가 있는 회사 공통 자료
    F.task = await up(ctx.owner, '업무 첨부.txt', { folder: '현장' });
    const t = await ctx.owner.ok('POST', '/api/tasks', { title: '현장 점검 191', approvalRequired: false, orgUnitId: ctx.hq });
    const tk = t.id ?? t.task?.id; assert.ok(tk);
    await sql`update library_files set task_id = ${tk} where id = ${F.task}`;
    F.plain = await up(ctx.owner, '현장 사진 목록.txt', { folder: '현장' });
    const pv = await ctx.owner.ok('POST', '/api/library/folder-move', { from: 'company', to: `team:${T.sales}`, folder: '현장', preview: true });
    assert.deepEqual([pv.files, pv.keptTask], [1, 1], '업무 첨부는 회사 공통에 남김');
    const r = await ctx.owner.ok('POST', '/api/library/folder-move', { from: 'company', to: `team:${T.sales}`, folder: '현장' });
    assert.equal((await row(F.plain)).team_id, T.sales);
    assert.equal((await row(F.task)).scope, 'company');
    // 관리자(기밀 열람 권한 없음 — 기본값 '보기'라 막아 둠)는 볼 수 없는 등급이 섞인 폴더를 못 옮김
    const conf = await up(ctx.owner, '기밀 계약.txt', { folder: '계약' });
    await ctx.owner.ok('PATCH', `/api/library/${conf}`, { security: 'confidential' });
    const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'admin191@dagym.test', name: '관리191', role: 'admin', orgUnitIds: [ctx.hq] });
    const A = new Client('admin191');
    await A.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'admin191-pass-1234', ai: true });
    assert.equal((await move(A, { from: 'company', to: `team:${T.sales}`, folder: '계약', preview: true })).status, 200, '기본(관리자 기밀 보기)이면 옮길 수 있음');
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'confidential', role: 'admin', level: 'none' });
    const res = await move(A, { from: 'company', to: `team:${T.sales}`, folder: '계약', preview: true });
    assert.equal(res.status, 403); assert.match(JSON.stringify(res.body), /볼 수 없는 등급/);
    assert.equal((await row(conf)).scope, 'company');
    await ctx.owner.ok('POST', `/api/library/folder-move/${r.id}/undo`, {});
    assert.equal((await row(F.plain)).scope, 'company');
  });
});

describe('#191 한 건 옮기기(자료 고치기 창)도 폴더 등급을 파일 등급으로', () => {
  test('회사 공통 내부 폴더의 자료를 팀으로 옮기면 파일 등급 = 내부(팀 자료 목록이 폴더 등급을 읽지 않아도 같은 사람만 봄)', async () => {
    const id = await up(ctx.owner, '급여 기준.txt', { folder: '인사' });
    await sql`update library_files set security = 'public' where id = ${id}`;
    await ctx.owner.ok('PATCH', `/api/library/${id}`, { scope: 'team', teamId: T.ops1 });
    assert.deepEqual(await row(id), { scope: 'team', team_id: T.ops1, folder: '인사', security: 'internal' });
  });
});
