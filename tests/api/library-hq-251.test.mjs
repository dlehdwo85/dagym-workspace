// #251(데스크톱 12/08, 대표 "지금 직원전체 파일은 비워둡니다 모든파일은 본사에만 보관합니다"):
// A 업무 첨부·자리를 안 정한 파일은 본사로 · 예전 '회사 전체' 자료 한 번에 본사로(등급 #191 규칙·감사 기록·되돌리기)
// B 아래 팀 담당자도 자기 업무 첨부는 열기(보기만) — 자료실 본사 목록에는 안 보임 · 기밀은 그대로 막힘
// C '회사 전체' 새로 올리기는 대표·관리자만 · 직원 화면 뿌리 write=false
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, tenant; const T = {}; const F = {};
const team = (b) => ctx.owner.ok('POST', '/api/teams', { members: [], ...b }).then((r) => r.id);
const attach = async (c, taskId, name) => {
  const init = await c.ok('POST', '/api/attachments', { taskId, kind: 'file', fileName: name, mimeType: 'application/pdf', size: 12 });
  await fetch(BASE + init.upload.url, { method: 'PUT', headers: init.upload.headers, body: Buffer.from('%PDF-1.4 abc') });
  return { id: init.id, ...(await c.ok('POST', `/api/attachments/${init.id}/complete`, {})) };
};
const row = async (id) => (await sql`select scope, team_id, security from library_files where id = ${id}`)[0];
const roots = (c) => c.ok('GET', '/api/library?roots=1&scope=company');
const listIds = async (c, q) => (await c.ok('GET', `/api/library?roots=1${q}`)).files.map((f) => f.id);

before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  tenant = (await sql`select tenant from users where id = ${ctx.ownerId}`)[0].tenant;
  T.hq = await team({ name: '본사', kind: 'hq' });
  T.ops = await team({ name: '운영부', kind: 'dept', parentId: T.hq });
  T.ops1 = await team({ name: '운영1팀', kind: 'team', parentId: T.ops, members: [{ userId: ctx.staffA.id, lead: true }] });
  // 부서·팀이 없는 업무(담당 = 아래 팀 직원) · 운영1팀 업무
  F.task = (await ctx.owner.ok('POST', '/api/tasks', { title: '정산 251 확인', assigneeId: ctx.staffA.id, orgUnitId: ctx.siteA, teamId: null, approvalRequired: false })).id;
  F.teamTask = (await ctx.owner.ok('POST', '/api/tasks', { title: '운영 251 점검', assigneeId: ctx.staffA.id, orgUnitId: ctx.siteA, teamId: T.ops1, approvalRequired: false })).id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#251 회사 전체 비우기 — 모든 파일은 본사에', () => {
  test('A·통과 1: 업무 첨부 = 본사(부서·팀 없는 업무) · 팀 업무 = 그 팀 · 회사 전체 0건', async () => {
    F.a = await attach(ctx.owner, F.task, '정산 안내251.pdf');
    assert.deepEqual(await row(F.a.libraryId), { scope: 'team', team_id: T.hq, security: 'internal' });
    F.b = await attach(ctx.owner, F.teamTask, '점검표251.pdf');
    assert.equal((await row(F.b.libraryId)).team_id, T.ops1, '팀이 정해진 업무는 그 팀(#244 D 11번 그대로)');
    const [{ n }] = await sql`select count(*)::int n from library_files where tenant = ${tenant} and space = 'work' and scope = 'company' and deleted_at is null`;
    assert.equal(n, 0);
  });
  test('B·통과 2·3: 아래 팀 담당자 — 업무 화면에서 첨부 내려받기·자료 열기(보기만) 됨, 자료실 본사 목록·검색에는 없음', async () => {
    const c = ctx.staffA.client;
    assert.equal((await c.get(`/api/attachments/${F.a.id}/download?json=1`)).status, 200, '업무 화면 내려받기');
    const { file: f } = await c.ok('GET', `/api/library/${F.a.libraryId}`);
    assert.equal(f.view_only, true, '본사 자료라 보기만');
    assert.equal((await c.req('PATCH', `/api/library/${F.a.libraryId}`, { title: '바꿈' })).status, 403);
    assert.ok(!(await listIds(c, '')).includes(F.a.libraryId), '자료실 목록에 없음');
    assert.equal((await c.get(`/api/library?roots=1&scope=team&teamId=${T.hq}`)).status, 404, '본사 뿌리는 주소로 열어도 없음');
    assert.ok(!(await listIds(c, `&q=${encodeURIComponent('정산 안내251')}`)).includes(F.a.libraryId), '검색에도 없음');
    assert.ok((await listIds(ctx.owner, `&scope=team&teamId=${T.hq}`)).includes(F.a.libraryId), '대표는 본사 뿌리에서 봄');
    // 업무를 못 보는 사람은 그대로 404
    assert.equal((await ctx.staffB.client.get(`/api/library/${F.a.libraryId}`)).status, 404);
  });
  test('B·통과 4: 기밀 첨부는 기밀 권한 없는 담당자에게 자료실에서 안 보임(지금처럼)', async () => {
    F.c = await attach(ctx.owner, F.task, '급여 명세251.pdf');
    assert.deepEqual(await row(F.c.libraryId), { scope: 'team', team_id: T.hq, security: 'confidential' });
    assert.equal((await ctx.staffA.client.get(`/api/library/${F.c.libraryId}`)).status, 404);
  });
  test('C: 회사 전체 올리기는 대표·관리자만 — 직원은 403·뿌리 write=false, 자리를 안 정하면 본사로', async () => {
    const meta = { fileName: '직원 메모251.txt', mimeType: 'text/plain', size: 4, folder: '' };
    const deny = await ctx.staffA.client.req('POST', '/api/library', { ...meta, scope: 'company' });
    assert.equal(deny.status, 403); assert.match(JSON.stringify(deny.body), /대표·관리자만/);
    const r = await ctx.staffA.client.ok('POST', '/api/library', meta);
    assert.deepEqual(await row(r.id), { scope: 'team', team_id: T.hq, security: 'internal' }, '자리를 안 정한 파일 = 본사');
    assert.ok((await ctx.staffA.client.ok('GET', `/api/library/${r.id}`)), '올린 사람은 봄');
    const own = await ctx.owner.ok('POST', '/api/library', { ...meta, fileName: '대표 공지251.txt', scope: 'company' });
    assert.equal((await row(own.id)).scope, 'company', '대표는 회사 전체에 올릴 수 있음');
    await sql`delete from library_files where id = ${own.id}`;
    const rs = (await roots(ctx.staffA.client)).roots.find((x) => x.key === 'company');
    assert.equal(rs.write, false);
    assert.equal((await roots(ctx.owner)).roots.find((x) => x.key === 'company').write, true);
    // 새 문서도 같은 규칙
    assert.equal((await ctx.staffA.client.req('POST', '/api/library/docs', { title: '문서251', folder: '', scope: 'company' })).status, 403);
  });
  test('A·통과 5: 예전 회사 전체 자료 한 번에 본사로 — 직원 403 · 미리 숫자 · 등급은 회사 폴더 등급을 남김 · 감사 기록 · 되돌리기', async () => {
    // 예전 자료 흉내: 업무 첨부 2(그중 기밀 폴더 1) + 휴지통 1
    await ctx.owner.ok('PUT', '/api/library/folder-security', { folder: '인사251', security: 'confidential' });
    const old = [];
    for (const [name, folder, del] of [['옛 첨부1', '업무 첨부/2026-11', false], ['옛 첨부2', '인사251', false], ['옛 첨부3', '업무 첨부/2026-10', true]]) {
      const [x] = await sql`insert into library_files (tenant, space, scope, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, task_id, security, deleted_at)
        values (${tenant}, 'work', 'company', ${folder}, ${name}, ${name + '.pdf'}, 'application/pdf', 10, ${ctx.ownerId}, 'ready', 'task_attach', ${F.task}, 'internal', ${del ? new Date() : null}) returning id`;
      old.push(x.id);
    }
    assert.equal((await ctx.staffA.client.req('POST', '/api/library/company-to-hq', { dryRun: true })).status, 403);
    const plan = await ctx.owner.ok('POST', '/api/library/company-to-hq', { dryRun: true });
    assert.equal(plan.n, 3); assert.equal(plan.before.company, 2); assert.equal(plan.before.companyTrash, 1);
    assert.equal((await row(old[0])).scope, 'company', '미리 보기는 바꾸지 않음');
    const hqBefore = plan.before.hq;
    const r = await ctx.owner.ok('POST', '/api/library/company-to-hq', {});
    assert.equal(r.n, 3); assert.equal(r.raised, 1);
    assert.equal(r.after.company, 0); assert.equal(r.after.companyTrash, 0);
    assert.equal(r.after.hq, hqBefore + 2, `본사 ${hqBefore} + 2 = ${hqBefore + 2}`);
    assert.deepEqual(await row(old[1]), { scope: 'team', team_id: T.hq, security: 'confidential' }, '기밀 폴더 등급을 파일 등급에 남김');
    const logs = await sql`select target_id, detail from audit_logs where action = 'library.scope_set' and detail->>'batch' = ${r.batch}`;
    assert.equal(logs.length, 3);
    assert.equal(logs.find((l) => l.target_id === old[1]).detail.prevSecurity, 'internal');
    // 아래 팀 담당자: 옮긴 업무 첨부도 열기 됨(목록엔 없음)
    assert.equal((await ctx.staffA.client.ok('GET', `/api/library/${old[0]}`)).file.view_only, true);
    // 되돌리기
    const u = await ctx.owner.ok('POST', '/api/library/company-to-hq', { undo: r.batch });
    assert.equal(u.n, 3);
    assert.deepEqual(await row(old[1]), { scope: 'company', team_id: null, security: 'internal' });
    assert.equal(u.after.company, 2);
    assert.equal((await ctx.owner.req('POST', '/api/library/company-to-hq', { undo: '00000000-0000-4000-8000-000000000000' })).status, 404);
  });
  test('업무 첨부도 직접 부서·팀으로 옮기기 가능(내 파일은 안 됨) · 직원은 회사 전체로 못 옮김', async () => {
    const id = F.b.libraryId;
    await ctx.owner.ok('PATCH', `/api/library/${id}`, { scope: 'team', teamId: T.hq });
    assert.equal((await row(id)).team_id, T.hq);
    assert.equal((await ctx.owner.req('PATCH', `/api/library/${id}`, { scope: 'mine' })).status, 400);
  });
});
