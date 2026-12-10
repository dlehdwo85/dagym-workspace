// #289 (데스크톱 12/10) 폴더째 올리기에 USB 프로그램 폴더의 로그 등 283건이 딸려 옴 —
//   (나) 프로그램·시스템 파일은 AI 정리·글 읽기를 건너뜀(전체 정리도 다시 고르지 않음)
//   (다) 폴더 통째로 휴지통(안 자료 + 빈 폴더) · 지운 본인만 하루 안 [되돌리기]
//   (가)(라) 올리기 전 확인·[멈추기]는 화면(E2E)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, BASE, ensureTls } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, ctx, sql;
before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

async function up(c, name, extra = {}, fin = {}) {
  const init = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 4, folder: '', ...extra });
  await fetch(BASE + init.upload.url, { method: 'PUT', headers: init.upload.headers, body: Buffer.from('abcd') });
  const done = await c.ok('POST', `/api/library/${init.id}/complete`, fin);
  return { id: init.id, done };
}
const row = async (id) => (await sql`select title, folder, organize_status, organize_error, text_content, text_error, deleted_at, deleted_by from library_files where id = ${id}`)[0];
const aiCalls = async () => (await sql`select count(*)::int n from ai_usage where purpose = 'library_organize'`)[0].n;

describe('#289 (나) 프로그램·시스템 파일은 AI 정리 안 함', () => {
  test('.log · app.log.1 · .pdb · .ini → organize_status skipped · 글 읽기 안 함 · AI 호출 0 · 응답에 skipped', async () => {
    const before = await aiCalls();
    for (const name of ['agent.log', 'app.log.1', 'driver.pdb', 'setup.ini']) {
      const { id, done } = await up(ctx.owner, name, { folder: 'USB/logs' });
      assert.match(done.skipped ?? '', /프로그램·시스템 파일/, name);
      assert.equal(done.organized, null, name);
      const r = await row(id);
      assert.equal(r.organize_status, 'skipped', name);
      assert.equal(r.text_content, null, name);
      assert.match(r.text_error ?? '', /프로그램·시스템 파일/, name);
      assert.equal(r.folder, 'USB/logs', `${name}: 고른 폴더 그대로`);
      assert.equal(r.title, name.replace(/\.[^.]+$/, ''), `${name}: 제목 = 파일 이름`);
    }
    assert.equal(await aiCalls(), before, 'AI 정리 호출 없음');
    // 전체 정리(관리자)도 건너뛴 파일을 다시 고르지 않음
    const all = await ctx.owner.ok('POST', '/api/library/organize-all', {}).catch(() => null);
    if (all) assert.equal((await sql`select count(*)::int n from library_files where organize_status = 'skipped'`)[0].n, 4);
  });

  test('문서(.txt·.pdf 이름·압축 .zip)는 그대로 정리 대상', async () => {
    for (const name of ['메모.txt', 'logbook.txt', '자료.zip']) {
      const { id, done } = await up(ctx.owner, name);
      assert.equal(done.skipped, undefined, name);
      assert.notEqual((await row(id)).organize_status, 'skipped', name);
    }
  });

  test('#289-2 데스크톱 12/10 딸려 온 확장자(.rdlc·.installlog·.installstate·.dll_·.ex_) skipped · .xml·.wav 는 프로그램 폴더 표시(program)일 때만', async () => {
    for (const name of ['Report.rdlc', 'setup.installlog', 'setup.installstate', 'core.dll_', 'run.ex_']) {
      const { id, done } = await up(ctx.owner, name, { folder: 'USB2' });
      assert.match(done.skipped ?? '', /프로그램·시스템 파일/, name);
      assert.equal((await row(id)).organize_status, 'skipped', name);
    }
    for (const name of ['회의록.xml', '녹음.wav']) {
      const { id, done } = await up(ctx.owner, name);
      assert.equal(done.skipped, undefined, `${name}: 따로 올리면 문서`);
      assert.notEqual((await row(id)).organize_status, 'skipped', name);
    }
    for (const name of ['app.config.xml', 'beep.wav']) {
      const { id, done } = await up(ctx.owner, name, { folder: 'USB2' }, { program: true });
      assert.match(done.skipped ?? '', /프로그램·시스템 파일/, `${name}: 프로그램 폴더 안`);
      assert.equal((await row(id)).organize_status, 'skipped', name);
    }
  });
});

describe('#289 (다) 폴더 통째로 휴지통 · 되돌리기', () => {
  test('내 파일 폴더: 비어 있지 않으면 409 → withFiles 로 하위까지 지움 · 폴더도 사라짐 · 본인만 되돌림', async () => {
    const ids = [];
    for (const [name, folder] of [['a.log', '지점자료/USB'], ['b.log', '지점자료/USB/sub'], ['c.txt', '지점자료/USB']]) ids.push((await up(ctx.owner, name, { scope: 'mine', folder })).id);
    const keep = (await up(ctx.owner, '남김.txt', { scope: 'mine', folder: '지점자료' })).id;
    const r409 = await ctx.owner.req('DELETE', '/api/library/folders', { path: '지점자료/USB', scope: 'mine' });
    assert.equal(r409.status, 409);
    const r = await ctx.owner.ok('DELETE', '/api/library/folders', { path: '지점자료/USB', scope: 'mine', withFiles: true });
    assert.equal(r.ok, true); assert.equal(r.trashed, 3); assert.equal(r.left, 0);
    assert.deepEqual([...r.ids].sort(), [...ids].sort());
    for (const id of ids) { const x = await row(id); assert.ok(x.deleted_at, 'deleted_at'); assert.equal(x.deleted_by, ctx.ownerId); }
    assert.equal((await row(keep)).deleted_at, null, '위 폴더 자료는 그대로');
    const [al] = await sql`select detail from audit_logs where action = 'library.folder_trash' order by id desc limit 1`;
    assert.equal(al.detail.files, 3);
    const list = await ctx.owner.ok('GET', `/api/library?scope=mine&folder=${encodeURIComponent('지점자료/USB')}`).catch(() => null);
    if (list?.files) assert.equal(list.files.length, 0);
    // 남이 되돌리기 → 0 · 본인 → 3
    assert.equal((await ctx.staffA.client.ok('POST', '/api/library/restore', { ids })).restored, 0);
    assert.equal((await ctx.owner.ok('POST', '/api/library/restore', { ids })).restored, 3);
    for (const id of ids) assert.equal((await row(id)).deleted_at, null);
    // 하루 지난 것은 되돌리지 않음
    await ctx.owner.ok('DELETE', '/api/library/folders', { path: '지점자료/USB', scope: 'mine', withFiles: true });
    await sql`update library_files set deleted_at = now() - interval '2 days' where id = any(${ids}::uuid[])`;
    assert.equal((await ctx.owner.ok('POST', '/api/library/restore', { ids })).restored, 0);
  });

  test('회사 폴더: 삭제 단계가 없는 직원은 403 · 지운 자료 없음', async () => {
    const { id } = await up(ctx.owner, '회사.log', { folder: '프로그램' });
    const r = await ctx.staffA.client.req('DELETE', '/api/library/folders', { path: '프로그램', withFiles: true });
    assert.equal(r.status, 403);
    assert.equal((await row(id)).deleted_at, null);
    const ok = await ctx.owner.ok('DELETE', '/api/library/folders', { path: '프로그램', withFiles: true });
    assert.equal(ok.trashed, 1);
  });

  test('되돌리기 입력 검사 — 빈 목록·uuid 아님 400', async () => {
    assert.equal((await ctx.owner.req('POST', '/api/library/restore', { ids: [] })).status, 400);
    assert.equal((await ctx.owner.req('POST', '/api/library/restore', { ids: ['x'] })).status, 400);
  });
});
