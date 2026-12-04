// #221(대표 12/05, 데스크톱 전달) 자료실 권한 정리 — 사람 이름은 시험 자료의 지어낸 이름
// 1) 단계 이름 = 보기 / 올리기 / 삭제 (메뉴 표·사람 설정·미리 보기 모두 서버 이름 그대로)
// 2) '올리기'는 파일 올리기만 — 폴더 만들기·이름 바꾸기·지우기, 옮기기, 새 문서, 정보 고치기, 정리 확인·되돌리기, 내 파일 지우기는 403
//    보안 등급만 바꾸는 요청은 그대로(기밀 관리 흐름) · '자료 정리'(library_manage)를 켜면 됨 · 대표·관리자도 끄면 막힘
// 3) 역할 기본 바꾸기도 '바뀌는 사람(전 → 후)' 미리 보기 → 적용(운영 '직원 보기 → 올리기' 같은 경우)
// 4) 사람 목록에 기밀 열람 단계(가능/불가) — 개인 지정·역할 기본대로, 대표는 늘 가능
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql; const F = {};
async function up(c, name, extra = {}) {
  const r = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 4, folder: extra.folder ?? '', ...extra });
  await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body: Buffer.from('abcd') });
  await c.ok('POST', `/api/library/${r.id}/complete`);
  return r.id;
}
const st = async (c, method, url, b) => (await c.req(method, url, b)).status;
const setRole = (b) => ctx.owner.ok('PUT', '/api/admin/menu-perms', b);
const setPerson = (userId, menu, level) => ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu, userId, level });

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('POST', '/api/library/folders', { path: '운영' });
  F.ownerFile = await up(ctx.owner, '운영 지침.txt', { folder: '운영' });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#221 자료실 보기/올리기/삭제 · 자료 정리', () => {
  test('단계 이름: 자료실 = 안 보임/보기/올리기/삭제 · 자료 정리는 켬/끔 · 묶음 순서에 자료실 묶음', async () => {
    const m = await ctx.owner.ok('GET', '/api/admin/menu-perms');
    const lib = m.menus.find((x) => x.key === 'library');
    assert.deepEqual(lib.levels.map((l) => l.label), ['안 보임', '보기', '올리기', '삭제']);
    assert.deepEqual(m.menus.find((x) => x.key === 'library_manage').levels.map((l) => l.label), ['끔', '켬']);
    const g = m.groups.find((x) => x.key === 'library');
    assert.deepEqual(g.menus, ['library', 'library_manage', 'library_internal', 'confidential'], '자료실 묶음(펼치지 않아도 보임)');
    assert.ok(!m.groups.find((x) => x.key === 'work').menus.includes('confidential'), '업무 묶음에서 뺌');
    assert.equal(lib.defaults.staff, 'edit'); assert.equal(m.menus.find((x) => x.key === 'library_manage').defaults.staff, 'none');
    const p = await ctx.owner.ok('GET', `/api/admin/menu-perms?user=${ctx.staffA.id}`);
    assert.equal(p.menus.find((x) => x.key === 'library').levels.find((l) => l.value === 'edit').label, '올리기', '사람 설정 ⑤도 같은 이름');
    assert.equal(p.menus.find((x) => x.key === 'library_manage').level, 'none');
  });

  test('직원(올리기): 올리기는 됨 · 정리·지우기는 모두 403(내 파일도) · 보안 등급만은 됨 · 목록 manage=false', async () => {
    const s = ctx.staffA.client;
    F.mine = await up(s, '현장 사진 목록.txt', { folder: '운영' });
    const [f0] = await sql`select title, folder from library_files where id = ${F.mine}`;
    const d = await s.ok('GET', '/api/library');
    assert.equal(d.level, 'edit'); assert.equal(d.manage, false, '화면이 정리 단추를 숨김');
    assert.equal(await st(s, 'POST', '/api/library/folders', { path: '운영/새칸' }), 403, '폴더 만들기');
    assert.equal(await st(s, 'PATCH', '/api/library/folders', { from: '운영', to: '운영2' }), 403, '폴더 이름 바꾸기');
    assert.equal(await st(s, 'DELETE', '/api/library/folders', { path: '운영' }), 403, '폴더 지우기');
    assert.equal(await st(s, 'POST', '/api/library/move', { ids: [F.mine], folder: '' }), 403, '옮기기(내가 올린 것도)');
    assert.equal(await st(s, 'POST', '/api/library/docs', { title: '새 회의 메모', folder: '운영' }), 403, '새 문서');
    assert.equal(await st(s, 'PATCH', `/api/library/${F.mine}`, { title: '이름 바꿈' }), 403, '정보 고치기');
    assert.equal(await st(s, 'PATCH', `/api/library/${F.mine}`, { folder: '' }), 403, '폴더 바꾸기');
    assert.equal(await st(s, 'PATCH', `/api/library/${F.mine}`, {}), 403, '정리 맞음');
    for (const action of ['accept', 'undo', 'redo']) assert.equal(await st(s, 'POST', `/api/library/${F.mine}/organize`, { action }), 403, `AI 정리 ${action}`);
    assert.equal(await st(s, 'DELETE', `/api/library/${F.mine}`), 403, '올리기로는 내 파일도 못 지움');
    assert.equal(await st(s, 'DELETE', `/api/library/${F.ownerFile}`), 403, '남의 파일');
    const [f] = await sql`select title, folder, deleted_at from library_files where id = ${F.mine}`;
    assert.equal(f.title, f0.title); assert.equal(f.folder, f0.folder); assert.equal(f.deleted_at, null, '바뀐 것 없음');
    assert.equal((await sql`select count(*)::int n from library_folders where path = '운영/새칸'`)[0].n, 0);
    // 보안 등급만 바꾸는 요청(기밀 제안 확인 등)은 정리 권한과 별개
    assert.notEqual(await st(s, 'PATCH', `/api/library/${F.mine}`, { security: 'internal' }), 403, '등급만은 정리 권한 없이');
  });

  test('내 파일(나만 보는 곳)은 자기 정리: 올리기만 있어도 폴더·새 문서·옮기기·지우기 됨 · 회사로 꺼낸 뒤에는 다시 자료 정리 필요', async () => {
    const s = ctx.staffB.client;
    const own = await up(s, '개인 메모.txt', { scope: 'mine', folder: '' });
    assert.equal((await s.ok('GET', '/api/library?scope=mine')).manage, false, '회사 자료 정리 권한은 그대로 없음');
    await s.ok('POST', '/api/library/folders', { path: '보관', scope: 'mine' });
    await s.ok('POST', '/api/library/move', { ids: [own], folder: '보관', scope: 'mine' });
    assert.equal((await sql`select folder, scope from library_files where id = ${own}`)[0].folder, '보관');
    await s.ok('PATCH', `/api/library/${own}`, { title: '개인 메모(정리)' });
    await s.ok('POST', '/api/library/docs', { title: '내 할 일', scope: 'mine' });
    await s.ok('PATCH', '/api/library/folders', { from: '보관', to: '보관함', scope: 'mine' });
    const gone = await up(s, '지울 메모.txt', { scope: 'mine' });
    await s.ok('DELETE', `/api/library/${gone}`);
    // 회사 공통으로 꺼내기(=올리기와 같음)는 되고, 꺼낸 뒤 옮기기·지우기는 다시 막힘
    await s.ok('PATCH', `/api/library/${own}`, { scope: 'company', folder: '운영' });
    assert.equal(await st(s, 'POST', '/api/library/move', { ids: [own], folder: '' }), 403);
    assert.equal(await st(s, 'DELETE', `/api/library/${own}`), 403);
    assert.equal(await st(s, 'POST', '/api/library/move', { ids: [F.ownerFile], folder: '보관함', scope: 'mine' }), 200, '요청은 받지만');
    assert.equal((await sql`select scope from library_files where id = ${F.ownerFile}`)[0].scope, 'company', '남의 회사 자료는 내 파일로 못 가져감');
  });

  test('직원에게 자료 정리를 켜면(개인 지정) 폴더 만들기·옮기기·새 문서 됨 · 지우기는 여전히 삭제 단계가 있어야', async () => {
    const s = ctx.staffA.client;
    await setPerson(ctx.staffA.id, 'library_manage', 'use');
    assert.equal((await s.ok('GET', '/api/library')).manage, true);
    await s.ok('POST', '/api/library/folders', { path: '운영/현장' });
    await s.ok('POST', '/api/library/move', { ids: [F.mine], folder: '운영/현장' });
    assert.equal((await sql`select folder from library_files where id = ${F.mine}`)[0].folder, '운영/현장');
    await s.ok('PATCH', `/api/library/${F.mine}`, { title: '현장 사진 목록(정리)' });
    await s.ok('POST', '/api/library/docs', { title: '현장 회의 메모', folder: '운영/현장' });
    assert.equal(await st(s, 'DELETE', `/api/library/${F.mine}`), 403, '정리 권한은 지우기가 아님');
    assert.equal(await st(s, 'DELETE', '/api/library/folders', { path: '운영/현장' }), 403, '폴더 지우기 = 삭제 + 자료 정리');
    await setPerson(ctx.staffA.id, 'library', 'delete');
    assert.equal(await st(s, 'DELETE', `/api/library/${F.mine}`), 200, '삭제 단계면 지움');
    await setPerson(ctx.staffA.id, 'library', null); await setPerson(ctx.staffA.id, 'library_manage', null);
    assert.equal((await s.ok('GET', '/api/library')).manage, false, '예외 지우면 역할 기본(끔)');
  });

  test('대표·관리자 역할 기본 = 자료 정리 켬 · 관리자 역할에서 끄면 관리자도 폴더 만들기 403', async () => {
    assert.equal((await ctx.owner.ok('GET', '/api/library')).manage, true);
    await setRole({ menu: 'library_manage', role: 'admin', level: 'none' });
    const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'admin221@dagym.test', name: '관리이221', role: 'admin', orgUnitIds: [ctx.hq] });
    const a = new Client('admin221');
    await a.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'admin221-pass-1234', ai: true });
    assert.equal((await a.ok('GET', '/api/library')).manage, false);
    assert.equal(await st(a, 'POST', '/api/library/folders', { path: '관리 시험' }), 403);
    await setRole({ menu: 'library_manage', role: 'admin', level: null });
    await a.ok('POST', '/api/library/folders', { path: '관리 시험' });
    assert.equal(await st(ctx.staffA.client, 'PUT', '/api/admin/menu-perms', { menu: 'library_manage', role: 'staff', level: 'use' }), 403, '대표만 바꿈');
  });
});

describe('#221 역할 기본 미리 보기(바뀌는 사람 전 → 후)', () => {
  test('직원 자료실 보기 → 올리기: 미리 보기는 저장 안 함 · 적용하면 바뀐 사람 수 · 개인 지정이 있는 사람은 안 바뀜', async () => {
    await setRole({ menu: 'library', role: 'staff', level: 'view' }); // 운영과 같은 출발점(회사 설정으로 직원 '보기')
    assert.equal((await ctx.staffB.client.ok('GET', '/api/library')).level, 'view');
    await setPerson(ctx.staffB.id, 'library', 'view'); // 박직원은 개인 지정 — 역할 기본이 바뀌어도 그대로
    const pre = await setRole({ menu: 'library', role: 'staff', level: 'edit', dryRun: true });
    assert.equal(pre.dryRun, true);
    const who = pre.changed.map((c) => c.name);
    assert.ok(who.includes('이직원'), '이직원 보기 → 올리기'); assert.ok(!who.includes('박직원'), '개인 지정은 안 바뀜');
    const d = pre.changed.find((c) => c.name === '이직원').diffs[0];
    assert.deepEqual([d.menu, d.fromLabel, d.toLabel], ['library', '보기', '올리기']);
    assert.equal((await sql`select level from menu_role_perms_t where role = 'staff' and menu = 'library'`)[0].level, 'view', '미리 보기는 그대로');
    assert.equal((await ctx.staffA.client.ok('GET', '/api/library')).level, 'view');
    const done = await setRole({ menu: 'library', role: 'staff', level: 'edit' });
    assert.equal(done.changed.length, pre.changed.length);
    assert.equal((await ctx.staffA.client.ok('GET', '/api/library')).level, 'edit', '적용 뒤 올리기');
    assert.equal((await ctx.staffB.client.ok('GET', '/api/library')).level, 'view');
    const [log] = await sql`select detail from audit_logs where action = 'menu_perm.set' order by id desc limit 1`;
    assert.equal(log.detail.changed, pre.changed.length, '감사 기록에 바뀐 사람 수');
    assert.equal((await ctx.owner.req('PUT', '/api/admin/menu-perms', { menu: 'library', userId: ctx.staffA.id, level: 'view', dryRun: true })).status, 400, '미리 보기는 역할 기본에만');
    await setPerson(ctx.staffB.id, 'library', null); await setRole({ menu: 'library', role: 'staff', level: null });
  });
});

describe('#221 사람 목록 기밀 열람 가능/불가', () => {
  test('대표 = 가능(쓰기) · 직원 = 불가 · 개인 지정하면 가능 · 직원은 사람 목록 못 봄', async () => {
    const lv = async (id) => (await ctx.owner.ok('GET', '/api/admin/users')).users.find((u) => u.id === id)?.confidential;
    assert.equal(await lv(ctx.ownerId), 'edit');
    assert.equal(await lv(ctx.staffA.id), 'none');
    assert.equal(await lv(ctx.managerA.id), 'none');
    await setPerson(ctx.staffA.id, 'confidential', 'view');
    assert.equal(await lv(ctx.staffA.id), 'view');
    const p = await ctx.owner.ok('GET', `/api/admin/menu-perms?user=${ctx.staffA.id}`);
    assert.equal(p.menus.find((m) => m.key === 'confidential').level, 'view', '사람 설정 ⑤와 같은 값');
    await setPerson(ctx.staffA.id, 'confidential', null);
    assert.equal(await lv(ctx.staffA.id), 'none');
    assert.notEqual((await ctx.staffA.client.req('GET', '/api/admin/users')).status, 200);
  });
});
