// #197 (대표 12/04 "회사 공통에 남겨둘 자료 현재는 없습니다 … 본사파일로 전환합니다"): 회사 공통 전체 → 본사 한 번에(폴더 밖 낱개 자료 포함)
// 업무 첨부·영업/마케팅 자료는 회사 공통에 남음 · 등급은 일괄로 올리지 않고 '기밀 후보' 표시만 · 표시 지우기 · 되돌리기
// ③ 여러 개 골라 다른 부서·팀으로 · #194 하위 폴더별 자료 수 · 하위 폴더·폴더 바로 안 자료 빼고 옮기기
// 보안: 대표·관리자만 · 직원·책임자 403 · 다른 회사 자료·팀은 404 · 본사로 옮긴 자료는 아래 부서·팀 직원에게 안 보임
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, other, tenant; const T = {}; const F = {};
const team = (b) => ctx.owner.ok('POST', '/api/teams', { members: [], ...b }).then((r) => r.id);
async function up(c, name, extra = {}) {
  const r = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 4, folder: extra.folder ?? '', scope: 'company', ...extra }); // #251: 본사가 있으면 자리를 안 정한 파일은 본사로 — 이 시험은 회사 전체에 올려 둠
  await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body: Buffer.from('abcd') });
  await c.ok('POST', `/api/library/${r.id}/complete`);
  return r.id;
}
const lib = (c, q = '') => c.ok('GET', `/api/library?roots=1${q}`);
const names = (d) => d.files.map((f) => f.file_name).sort();
const at = (id) => `&scope=team&teamId=${id}`;
const row = async (id) => (await sql`select scope, team_id, folder, security, conf_candidate is not null as cand from library_files where id = ${id}`)[0];
const move = (c, b) => c.req('POST', '/api/library/folder-move', b);
const companyRows = async () => (await sql`select path from library_folders where tenant = ${tenant} order by path`).map((r) => r.path);
const teamRows = async (id) => (await sql`select path from library_scope_folders where team_id = ${id} order by path`).map((r) => r.path);

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  tenant = (await sql`select tenant from users where id = ${ctx.ownerId}`)[0].tenant;
  T.hq = await team({ name: '본사', kind: 'hq' });
  T.ops = await team({ name: '운영부', kind: 'dept', parentId: T.hq, members: [{ userId: ctx.managerA.id, lead: true }] });
  T.ops1 = await team({ name: '운영1팀', kind: 'team', parentId: T.ops, members: [{ userId: ctx.staffA.id, lead: true }] });
  // 회사 공통: 폴더 밖 낱개 1 · 인사(+인사/평가) · 브랜드 · 계약(기밀) · 빈 폴더 · 업무 첨부(현장) · 마케팅 공간 자료 + 마케팅 빈 폴더
  F.root = await up(ctx.owner, '회사 규정.txt');
  F.a = await up(ctx.owner, '취업규칙.txt', { folder: '인사' });
  F.b = await up(ctx.owner, '평가 양식.txt', { folder: '인사/평가' });
  F.c = await up(ctx.owner, '소개서.txt', { folder: '브랜드' });
  F.conf = await up(ctx.owner, '계약 원본.txt', { folder: '계약' });
  await ctx.owner.ok('PATCH', `/api/library/${F.conf}`, { security: 'confidential' });
  await ctx.owner.ok('POST', '/api/library/folders', { path: '빈폴더' });
  F.task = await up(ctx.owner, '업무 첨부.txt', { folder: '현장' });
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '현장 점검 197', approvalRequired: false, orgUnitId: ctx.hq });
  await sql`update library_files set task_id = ${t.id ?? t.task?.id} where id = ${F.task}`;
  F.mkt = await up(ctx.owner, '광고 사진.txt', { folder: '마케팅/사진' });
  await sql`update library_files set space = 'marketing' where id = ${F.mkt}`;
  // 사람이 만든 빈 폴더 행(올리기는 폴더 행을 만들지 않음): 마케팅 공간 · 남는 것(업무 첨부)만 있는 '현장' · 자료가 있는 '인사'
  for (const p of ['마케팅/시안', '현장', '인사']) await sql`insert into library_folders (tenant, path) values (${tenant}, ${p}) on conflict do nothing`;
  // 다른 회사(가입) + 그 회사 부서·자료
  const c = new Client('ceo@hq-1204.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@hq-1204.test', password: 'signup-pass-1234', name: '새대표', mode: 'team', company: '다른회사', industry: '기타', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  const me = await c.ok('GET', '/api/auth/me');
  other = { c, id: me.user.id };
  other.team = (await c.ok('POST', '/api/teams', { name: '다른회사 본사', kind: 'hq', members: [{ userId: other.id, lead: true }] })).id;
  other.file = await up(c, '다른회사 자료.txt');
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#197 회사 공통 전체 → 본사', () => {
  test('직원·책임자 403 · 다른 회사 본사·자료 404 · 같은 곳 400', async () => {
    for (const c of [ctx.staffA.client, ctx.managerA.client]) {
      assert.equal((await move(c, { mode: 'whole', from: 'company', to: `team:${T.hq}`, preview: true })).status, 403);
      assert.equal((await move(c, { mode: 'ids', from: 'company', to: `team:${T.hq}`, ids: [F.c], preview: true })).status, 403);
      assert.equal((await c.req('POST', '/api/library/conf-candidates', { team: T.hq })).status, 403);
    }
    assert.equal((await move(ctx.owner, { mode: 'whole', from: 'company', to: `team:${other.team}`, preview: true })).status, 404, '다른 회사 본사');
    assert.equal((await move(ctx.owner, { mode: 'whole', from: 'company', to: 'company', preview: true })).status, 400);
    assert.equal((await move(ctx.owner, { mode: 'ids', from: 'company', to: `team:${T.hq}`, ids: [other.file], preview: true })).status, 404, '다른 회사 자료는 고를 수 없음');
    assert.equal((await move(other.c, { mode: 'ids', from: 'company', to: `team:${other.team}`, ids: [F.c], preview: true })).status, 404, '다른 회사에서 우리 자료 고르기 404');
    assert.equal((await ctx.owner.req('POST', '/api/library/conf-candidates', { team: other.team })).status, 404, '다른 회사 팀 표시 지우기 404');
  });

  test('미리보기: 낱개 자료 포함 전체 · 남는 것(업무 첨부·마케팅) · 맨 위 폴더별 수 · 기밀 후보 수 · 보는 사람 전→후 — 아무것도 바꾸지 않음', async () => {
    const t0 = await sql`select id, scope, team_id, folder, security, conf_candidate from library_files order by id`;
    const pv = await ctx.owner.ok('POST', '/api/library/folder-move', { mode: 'whole', from: 'company', to: `team:${T.hq}`, preview: true });
    assert.equal(pv.mode, 'whole'); assert.equal(pv.to.unit, 'hq');
    assert.equal(pv.files, 5, '낱개 1 + 인사 2 + 브랜드 1 + 계약(기밀) 1');
    assert.deepEqual([pv.keptTask, pv.keptSpace], [1, 1], '업무 첨부·마케팅 자료는 회사 공통에 남음');
    assert.equal(pv.direct, 1, '폴더 밖 낱개 자료');
    assert.deepEqual(pv.parts.map((p) => [p.name, p.files]), [['계약', 1], ['브랜드', 1], ['빈폴더', 0], ['인사', 2]], '마케팅·현장(남는 것만)은 빼기 칸에 없음');
    assert.equal(pv.cand, 4, '기밀이 아닌 4개에 기밀 후보 표시');
    assert.equal(pv.raised, 0);
    const P = pv.people;
    assert.ok(P.loseNames.includes('최매니저') && P.loseNames.includes('박직원'), '본사 아래 부서·본사 밖 직원은 못 보게 됨');
    assert.equal(P.gain, 0);
    // #194 빼기: 브랜드 폴더 + 폴더 밖 낱개 자료 → 3개
    const pv2 = await ctx.owner.ok('POST', '/api/library/folder-move', { mode: 'whole', from: 'company', to: `team:${T.hq}`, exclude: ['브랜드'], skipDirect: true, preview: true });
    assert.equal(pv2.files, 3); assert.equal(pv2.excluded, 2);
    assert.deepEqual(pv2.parts.filter((p) => p.out).map((p) => p.name), ['브랜드']);
    // [모두 끄기]: 미리보기는 0개로(오류 아님 — 다시 켤 수 있게) · 그대로 [옮기기]는 막음
    const off = { mode: 'whole', from: 'company', to: `team:${T.hq}`, exclude: pv.parts.map((p) => p.path), skipDirect: true };
    const pv3 = await ctx.owner.ok('POST', '/api/library/folder-move', { ...off, preview: true });
    assert.deepEqual([pv3.files, pv3.subfolders, pv3.excluded], [0, 0, 5]);
    const no = await ctx.owner.req('POST', '/api/library/folder-move', off);
    assert.equal(no.status, 400); assert.match(no.body.error.message, /옮길 것이 없습니다/);
    assert.deepEqual(await sql`select id, scope, team_id, folder, security, conf_candidate from library_files order by id`, t0, '미리보기는 바꾸지 않음');
    assert.equal((await sql`select count(*)::int n from library_folder_moves`)[0].n, 0);
  });

  test('옮기기(브랜드만 남김): 낱개·폴더 자료·빈 폴더가 본사로 · 등급 그대로 + 기밀 후보 · 아래 부서·팀 직원은 못 봄', async () => {
    const r = await ctx.owner.ok('POST', '/api/library/folder-move', { mode: 'whole', from: 'company', to: `team:${T.hq}`, exclude: ['브랜드'] });
    assert.deepEqual([r.moved, r.skipped, r.cand], [4, 0, 3]);
    F.whole = r.id;
    assert.deepEqual(await row(F.root), { scope: 'team', team_id: T.hq, folder: '', security: 'internal', cand: true }, '폴더 밖 낱개 자료도');
    assert.deepEqual(await row(F.a), { scope: 'team', team_id: T.hq, folder: '인사', security: 'internal', cand: true });
    assert.deepEqual(await row(F.conf), { scope: 'team', team_id: T.hq, folder: '계약', security: 'confidential', cand: false }, '이미 기밀이면 후보 표시 없음');
    assert.equal((await row(F.c)).scope, 'company', '뺀 폴더는 그대로');
    assert.equal((await row(F.task)).scope, 'company'); assert.equal((await row(F.mkt)).scope, 'company');
    // 빈 폴더 행: 회사 공통에는 뺀 폴더·마케팅 공간·남는 것만 있는 폴더만 남고, 본사에 옮겨 감
    assert.deepEqual(await companyRows(), ['마케팅/시안', '현장'], '마케팅 공간 폴더·남는 것만 있는 폴더는 그대로');
    assert.deepEqual(await teamRows(T.hq), ['빈폴더', '인사']);
    // 대표: 본사 뿌리에 보임 + 기밀 후보 3 · 회사 공통엔 남은 것만
    const h = await lib(ctx.owner, at(T.hq));
    assert.deepEqual(names(h), ['계약 원본.txt', '취업규칙.txt', '평가 양식.txt', '회사 규정.txt']);
    assert.equal(h.cand.total, 3);
    assert.deepEqual(h.files.filter((f) => f.conf_cand).map((f) => f.file_name).sort(), ['취업규칙.txt', '평가 양식.txt', '회사 규정.txt']);
    assert.ok(h.folders.some((f) => f.folder === '빈폴더'));
    assert.deepEqual(names(await lib(ctx.owner, '&scope=company')), ['소개서.txt', '업무 첨부.txt']);
    // 아래 부서장·팀 직원·본사 밖 직원: 본사 뿌리 404 · 검색에도 없음 · 상세 404
    for (const c of [ctx.managerA.client, ctx.staffA.client, ctx.staffB.client]) {
      assert.equal((await c.req('GET', `/api/library?roots=1${at(T.hq)}`)).status, 404);
      assert.equal((await lib(c, `&q=${encodeURIComponent('취업규칙')}&all=1`)).files.length, 0);
      assert.equal((await c.req('GET', `/api/library/${F.root}`)).status, 404);
    }
    const log = await ctx.owner.ok('GET', '/api/library/folder-move');
    assert.deepEqual([log.moves[0].mode, log.moves[0].cand, log.moves[0].moved, log.moves[0].to_name], ['whole', 3, 4, '본사']);
    const [a] = await sql`select detail from audit_logs where action = 'library.folder_move' order by created_at desc limit 1`;
    assert.equal(a.detail.mode, 'whole'); assert.equal(a.detail.cand, 3);
  });

  test('기밀 후보: 기밀로 정하면 표시 지움 · [후보 아님] 하나 · 표시 모두 지우기 · 다른 사람 목록엔 표시 안 보냄', async () => {
    await ctx.owner.ok('PATCH', `/api/library/${F.b}`, { security: 'confidential' });
    assert.equal((await row(F.b)).cand, false, '기밀로 정하면 후보 표시 지움');
    // 등급을 바꾸지 않는 고치기(제목)는 표시 그대로
    await ctx.owner.ok('PATCH', `/api/library/${F.a}`, { title: '취업규칙(2026)', security: 'internal' });
    assert.equal((await row(F.a)).cand, true);
    const one = await ctx.owner.ok('POST', '/api/library/conf-candidates', { team: T.hq, ids: [F.a] });
    assert.equal(one.cleared, 1);
    assert.equal((await lib(ctx.owner, at(T.hq))).cand.total, 1);
    const all = await ctx.owner.ok('POST', '/api/library/conf-candidates', { team: T.hq });
    assert.equal(all.cleared, 1);
    const h = await lib(ctx.owner, at(T.hq));
    assert.equal(h.cand, undefined); assert.ok(h.files.every((f) => !f.conf_cand));
    assert.equal((await sql`select count(*)::int n from audit_logs where action = 'library.conf_candidate_clear'`)[0].n, 2);
  });

  test('되돌리기: 회사 공통으로 · 빈 폴더 행 복구 · 본사에 만든 빈 폴더 지움 · 후보 표시 지움', async () => {
    // 다시 후보를 하나 붙여 두고 되돌리면 지워지는지
    await sql`update library_files set conf_candidate = ${F.whole} where id = ${F.root}`;
    const u = await ctx.owner.ok('POST', `/api/library/folder-move/${F.whole}/undo`, {});
    assert.equal(u.restored, 4);
    assert.deepEqual(await row(F.root), { scope: 'company', team_id: null, folder: '', security: 'internal', cand: false });
    assert.equal((await row(F.b)).security, 'confidential', '그 뒤 사람이 정한 등급은 그대로');
    assert.deepEqual(await companyRows(), ['마케팅/시안', '빈폴더', '인사', '현장']);
    assert.deepEqual(await teamRows(T.hq), []);
  });
});

describe('③ 여러 개 골라 다른 부서·팀으로 · #194 하위 폴더 빼고', () => {
  test('고른 자료만 폴더 경로 그대로 · 기밀 후보 표시 없음 · 되돌리기', async () => {
    const pv = await ctx.owner.ok('POST', '/api/library/folder-move', { mode: 'ids', from: 'company', to: `team:${T.ops1}`, ids: [F.c, F.root], preview: true });
    assert.equal(pv.files, 2); assert.equal(pv.parts, null); assert.equal(pv.cand, 0);
    assert.ok(pv.people.gainNames.includes('이직원'));
    const r = await ctx.owner.ok('POST', '/api/library/folder-move', { mode: 'ids', from: 'company', to: `team:${T.ops1}`, ids: [F.c, F.root] });
    assert.deepEqual([r.moved, r.cand], [2, 0]);
    assert.deepEqual(await row(F.c), { scope: 'team', team_id: T.ops1, folder: '브랜드', security: 'internal', cand: false });
    assert.equal((await row(F.root)).folder, '');
    assert.equal((await row(F.a)).scope, 'company', '고르지 않은 자료는 그대로');
    assert.deepEqual(await companyRows(), ['마케팅/시안', '빈폴더', '인사', '현장'], '폴더 행은 건드리지 않음');
    assert.deepEqual(names(await lib(ctx.staffA.client, at(T.ops1))), ['소개서.txt', '회사 규정.txt']);
    // 이미 옮긴 자료를 회사 공통에서 다시 고르면 404(새로 고친 뒤 다시)
    assert.equal((await move(ctx.owner, { mode: 'ids', from: 'company', to: `team:${T.hq}`, ids: [F.c], preview: true })).status, 404);
    assert.equal((await ctx.owner.ok('GET', '/api/library/folder-move')).moves[0].mode, 'ids');
    const u = await ctx.owner.ok('POST', `/api/library/folder-move/${r.id}/undo`, {});
    assert.equal(u.restored, 2);
    assert.equal((await row(F.c)).scope, 'company');
  });

  test('#194 폴더 옮기기: 하위 폴더별 수 · 하위 폴더 빼고 · 폴더 바로 안 자료 빼고 · 밖의 경로는 400', async () => {
    const pv = await ctx.owner.ok('POST', '/api/library/folder-move', { from: 'company', to: `team:${T.ops1}`, folder: '인사', preview: true });
    assert.deepEqual(pv.parts.map((p) => [p.path, p.files]), [['인사/평가', 1]]); assert.equal(pv.direct, 1);
    assert.equal((await move(ctx.owner, { from: 'company', to: `team:${T.ops1}`, folder: '인사', exclude: ['브랜드'], preview: true })).status, 400);
    const r = await ctx.owner.ok('POST', '/api/library/folder-move', { from: 'company', to: `team:${T.ops1}`, folder: '인사', exclude: ['인사/평가'] });
    assert.equal(r.moved, 1);
    assert.equal((await row(F.a)).team_id, T.ops1); assert.equal((await row(F.b)).scope, 'company', '뺀 하위 폴더는 남음');
    assert.deepEqual(await companyRows(), ['마케팅/시안', '빈폴더', '인사', '현장'], '뺀 것이 남은 폴더 행은 그대로');
    assert.deepEqual(await teamRows(T.ops1), ['인사']);
    await ctx.owner.ok('POST', `/api/library/folder-move/${r.id}/undo`, {});
    // 폴더 바로 안 자료 빼고 = 하위 폴더만
    const r2 = await ctx.owner.ok('POST', '/api/library/folder-move', { from: 'company', to: `team:${T.ops1}`, folder: '인사', skipDirect: true });
    assert.equal(r2.moved, 1);
    assert.equal((await row(F.b)).team_id, T.ops1); assert.equal((await row(F.a)).scope, 'company');
    await ctx.owner.ok('POST', `/api/library/folder-move/${r2.id}/undo`, {});
    assert.equal((await row(F.b)).scope, 'company');
  });
});
