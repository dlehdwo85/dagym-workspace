// #222(데스크톱 12/05) 부서·팀 자료 목록도 폴더 등급을 따름 — 사람 이름은 시험 자료의 지어낸 이름
// 예전: 팀 범위 목록(teamOk)은 파일 등급만 봐서, '기밀' 폴더 안의 '내부' 파일이 부서장 목록·개수·검색에 보였고 열면 404 였음
// 이제: 목록·폴더 칸·뿌리 숫자·전체 검색·상세·내려받기가 모두 같은 규칙(파일 등급과 폴더 등급 중 높은 것) · 올린 사람 본인은 그대로 봄
// 폴더 등급 값과 파일 등급 값은 바꾸지 않음(첫 배포에서 폴더 등급은 그대로 — 데스크톱 요청)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, lead; const T = {}; const F = {};
const team = (b) => ctx.owner.ok('POST', '/api/teams', { members: [], ...b }).then((r) => r.id);
async function up(c, name, extra = {}) {
  const r = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 4, folder: extra.folder ?? '', ...extra });
  await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body: Buffer.from('abcd') });
  await c.ok('POST', `/api/library/${r.id}/complete`);
  return r.id;
}
const at = () => `scope=team&teamId=${T.ops1}`;
const names = (d) => d.files.map((f) => f.file_name).sort();
const rootN = async (c) => (await c.ok('GET', `/api/library?roots=1&${at()}`)).roots.find((r) => r.key === `team:${T.ops1}`)?.n;

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  // 부서장(내부 열람 O, 기밀 열람 X — 역할 기본값)
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'leadD@dagym.test', name: '정부장', role: 'dept_lead', orgUnitIds: [ctx.siteA] });
  const c = new Client('leadD');
  await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'leadD-pass-1234', ai: true });
  lead = { client: c, id: (await c.ok('GET', '/api/auth/me')).user.id };
  T.ops = await team({ name: '운영부', kind: 'dept', members: [{ userId: lead.id, lead: true }] });
  T.ops1 = await team({ name: '운영1팀', kind: 'team', parentId: T.ops, isolated: false, members: [{ userId: ctx.staffA.id, lead: true }] });
  for (const path of ['근무', '근무/2026', '근무표', '근무/빈칸']) await ctx.owner.ok('POST', '/api/library/folders', { path, scope: 'team', teamId: T.ops1 });
  F.inFolder = await up(ctx.owner, '야간 근무 순서.txt', { scope: 'team', teamId: T.ops1, folder: '근무' });
  F.inSub = await up(ctx.owner, '연말 근무 순서.txt', { scope: 'team', teamId: T.ops1, folder: '근무/2026' });
  F.sibling = await up(ctx.owner, '주말 근무 순서.txt', { scope: 'team', teamId: T.ops1, folder: '근무표' }); // 이름만 비슷한 옆 폴더 — 막히면 안 됨
  F.root = await up(ctx.owner, '팀 연락망 순서.txt', { scope: 'team', teamId: T.ops1 });
  F.staffOwn = await up(ctx.staffA.client, '내 근무 순서.txt', { scope: 'team', teamId: T.ops1, folder: '근무' });
  F.leadOwn = await up(ctx.owner, '부장 근무 순서.txt', { scope: 'team', teamId: T.ops1, folder: '근무' });
  await sql`update library_files set created_by = ${lead.id} where id = ${F.leadOwn}`; // 위 부서 사람은 아래 팀에 직접 올리지 못함 — 올린 사람만 부장으로
  // 파일 등급은 모두 '내부'로 고정(이름 규칙이 바꾸지 않게) — 폴더 등급만 시험
  await sql`update library_files set security = 'internal' where id = any(${Object.values(F)}::uuid[])`;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#222 부서·팀 자료 — 폴더 등급 따르기', () => {
  test('폴더 등급 없을 때: 부서장은 아래 팀 자료 6건 모두 봄(지금과 같음)', async () => {
    const d = await lead.client.ok('GET', `/api/library?${at()}`);
    assert.equal(d.files.length, 6);
    assert.equal(await rootN(lead.client), 6);
  });

  test("'근무' 폴더를 기밀로: 부서장 목록·개수·검색·상세·내려받기에서 그 폴더와 하위 폴더의 '내부' 파일이 빠짐 · 본인 파일은 보임", async () => {
    await ctx.owner.ok('PUT', '/api/library/folder-security', { folder: '근무', security: 'confidential' });
    const c = lead.client;
    const d = await c.ok('GET', `/api/library?${at()}`);
    assert.deepEqual(names(d), ['부장 근무 순서.txt', '주말 근무 순서.txt', '팀 연락망 순서.txt'], "기밀 폴더('근무'·'근무/2026')는 본인 파일만, 옆 폴더 '근무표'는 그대로");
    assert.equal(await rootN(c), 3, '뿌리 숫자도 같은 규칙');
    const folders = d.folders.map((f) => f.folder);
    assert.ok(folders.includes('근무') && folders.includes('근무표'), "'근무'는 본인 파일이 있어 보임");
    assert.ok(!folders.includes('근무/2026') && !folders.includes('근무/빈칸'), '볼 자료가 없는 기밀 하위 폴더(빈 폴더 포함)는 숨김');
    const s = await c.ok('GET', '/api/library?q=' + encodeURIComponent('순서') + '&all=1');
    assert.deepEqual(names(s), ['부장 근무 순서.txt', '주말 근무 순서.txt', '팀 연락망 순서.txt'], '전체 검색');
    for (const id of [F.inFolder, F.inSub, F.staffOwn]) {
      assert.equal((await c.req('GET', `/api/library/${id}`)).status, 404, '상세 = 존재도 숨김');
      assert.equal((await c.req('GET', `/api/library/${id}/download?json=1`)).status, 404, '내려받기');
    }
    assert.equal((await c.req('GET', `/api/library/${F.leadOwn}`)).status, 200, '본인 파일 상세');
    assert.equal((await c.req('GET', `/api/library/${F.sibling}`)).status, 200, '옆 폴더 상세');
  });

  test('팀 직원도 같은 규칙: 자기가 올린 기밀 폴더 파일만 · 대표는 모두', async () => {
    const d = await ctx.staffA.client.ok('GET', `/api/library?${at()}`);
    assert.deepEqual(names(d), ['내 근무 순서.txt', '주말 근무 순서.txt', '팀 연락망 순서.txt']);
    const o = await ctx.owner.ok('GET', `/api/library?${at()}`);
    assert.equal(o.files.length, 6, '대표(기밀 열람)는 그대로 6건');
    assert.ok(o.files.filter((f) => ['근무', '근무/2026'].includes(f.folder)).every((f) => f.effective_security === 'confidential'), '표시 등급 = 기밀');
    assert.ok(o.folders.map((f) => f.folder).includes('근무/빈칸'), '대표에게는 빈 기밀 폴더도 보임');
  });

  test('기밀 열람을 사람에게 주면 다시 보임 · 폴더·파일 등급 값은 그대로', async () => {
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'confidential', userId: lead.id, level: 'view' });
    assert.equal((await lead.client.ok('GET', `/api/library?${at()}`)).files.length, 6);
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'confidential', userId: lead.id, level: null });
    assert.equal((await lead.client.ok('GET', `/api/library?${at()}`)).files.length, 3, '권한을 거두면 다시 숨김');
    const [fs] = await sql`select security from library_folder_security where folder = '근무'`;
    assert.equal(fs.security, 'confidential');
    const secs = await sql`select distinct security from library_files where id = any(${Object.values(F)}::uuid[])`;
    assert.deepEqual(secs.map((r) => r.security), ['internal'], '파일 등급 값은 바꾸지 않음');
  });
});
