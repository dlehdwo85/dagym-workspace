// #179 대표 12/04 확정 A '자료실은 폴더 자체로 구분 — 공통·부서·팀별로만 조회'
// 자료실 맨 위 뿌리 = 조직 폴더: 회사 공통 · 볼 수 있는 부서·팀(조직도처럼 위 단위 아래로) · 내 파일
// 보이는 규칙은 그대로 다시 씀(넓히지도 좁히지도 않음): 팀 자료 = 그 팀 구성원 + 위 단위 구성원 + 대표·관리자 · 회사 공개 방식(#1129) · 격리 팀은 공개 방식으로도 안 넓어짐
// 볼 수 없는 뿌리는 목록에 없고 직접 불러도 404(다른 회사 포함) · 올릴 곳 = 보고 있는 뿌리 · 이름 바꾸기·합치기(#175) 뒤 뿌리가 따라감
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
const keys = async (c, q = '') => (await lib(c, q)).roots.map((r) => r.key);
const rootOf = async (c, key, q = '') => (await lib(c, q)).roots.find((r) => r.key === key);
const names = (d) => d.files.map((f) => f.file_name).sort();
const at = (id) => `&scope=team&teamId=${id}`;
const mode = (m) => ctx.owner.ok('PUT', '/api/org/share-mode', { mode: m });

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  T.ops = await team({ name: '운영부', kind: 'dept', members: [{ userId: ctx.managerA.id, lead: true }] });
  T.ops1 = await team({ name: '운영1팀', kind: 'team', parentId: T.ops, isolated: false, members: [{ userId: ctx.staffA.id, lead: true }] });
  T.sales = await team({ name: '영업부', kind: 'dept', members: [{ userId: ctx.staffB.id, lead: true }] });
  T.rnd = await team({ name: '연구소', kind: 'dept' });
  T.lab = await team({ name: '신사업팀', kind: 'team', parentId: T.rnd, isolated: true }); // 격리 팀 — 구성원 없음(대표·관리자만 봄)
  F.co = await up(ctx.owner, '회사 소개서.txt', { folder: '브랜드' });
  F.ops1 = await up(ctx.staffA.client, '운영1팀 점검표.txt', { scope: 'team', teamId: T.ops1 });
  F.sales = await up(ctx.staffB.client, '영업 단가표.txt', { scope: 'team', teamId: T.sales });
  F.lab = await up(ctx.owner, '신사업 계획.txt', { scope: 'team', teamId: T.lab });
  F.mine = await up(ctx.staffA.client, '내 메모.txt', { scope: 'mine' });
  // 다른 회사(가입) + 그 회사 부서
  const c = new Client('ceo@roots-1204.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@roots-1204.test', password: 'signup-pass-1234', name: '새대표', mode: 'team', company: '다른회사', industry: '기타', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  const me = await c.ok('GET', '/api/auth/me');
  other = { c, id: me.user.id, tenant: me.user.tenant };
  other.team = (await c.ok('POST', '/api/teams', { name: '다른회사 개발부', kind: 'dept', members: [{ userId: other.id, lead: true }] })).id;
  other.file = await up(c, '다른회사 설계서.txt', { scope: 'team', teamId: other.team });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#179 자료실 조직 폴더(뿌리)', () => {
  test('뿌리 목록: 직원은 회사 공통 + 자기 팀(+아래 단위) + 내 파일만 · 위 부서 사람은 아래 팀까지 들여쓰기 · 대표는 조직도 전부', async () => {
    // #244 A 1번: 부서 나무가 위, '회사 전체'는 부서 목록 맨 아래(내 파일 바로 위)
    assert.deepEqual(await keys(ctx.staffA.client), [`team:${T.ops1}`, 'company', 'mine']);
    const d0 = await lib(ctx.staffA.client);
    assert.equal(d0.root, `team:${T.ops1}`, '#244 B 4번: 범위를 안 주면 내 부서부터'); assert.deepEqual(names(d0), ['운영1팀 점검표.txt']);
    const a = await lib(ctx.staffA.client, '&scope=company');
    assert.equal(a.root, 'company');
    assert.deepEqual(names(a), ['회사 소개서.txt'], '회사 공통에는 회사 자료만(팀·내 파일은 섞이지 않음)');
    const ra = Object.fromEntries(a.roots.map((r) => [r.key, r]));
    assert.deepEqual([ra.company.name, ra.company.n, ra.company.write], ['회사 전체', 1, true]);
    assert.deepEqual([ra.company.tag, ra.mine.tag, ra[`team:${T.ops1}`].tag], ['전 직원이 봄', '나만', '운영1팀'], '#244 A: 짧은 보는 범위');
    assert.match(ra.company.who, /^전 직원/); assert.match(ra.mine.who, /^나만/);
    assert.equal(ra[`team:${T.ops1}`].who, '운영1팀 구성원, 위 부서(운영부) 구성원, 대표·관리자', '#244 A 2번: 직원이 위 부서 뿌리를 못 봐도 보는 사람은 정확히');
    assert.deepEqual([ra[`team:${T.ops1}`].name, ra[`team:${T.ops1}`].depth, ra[`team:${T.ops1}`].parentKey, ra[`team:${T.ops1}`].n, ra[`team:${T.ops1}`].write], ['운영1팀', 0, null, 1, true], '위 부서 뿌리를 못 보면 맨 위 줄에');
    assert.deepEqual([ra.mine.name, ra.mine.n], ['내 파일', 1]);
    // 위 부서(운영부) 구성원: 운영부 › 운영1팀 — 아래 팀은 보기만(올리기는 그 팀 구성원)
    const m = await lib(ctx.managerA.client);
    assert.deepEqual(m.roots.map((r) => r.key), [`team:${T.ops}`, `team:${T.ops1}`, 'company', 'mine']);
    assert.equal(m.root, `team:${T.ops}`, '위 부서 사람의 기본 = 자기 부서');
    const kid = m.roots.find((r) => r.key === `team:${T.ops1}`);
    assert.deepEqual([kid.depth, kid.parentKey, kid.path, kid.write, kid.unit], [1, `team:${T.ops}`, '운영부 › 운영1팀', false, 'team']);
    assert.equal(m.roots.find((r) => r.key === `team:${T.ops}`).write, true);
    assert.equal(m.roots.find((r) => r.key === 'mine').n, 0, '남의 내 파일은 숫자에도 없음');
    // 다른 부서 직원
    assert.deepEqual(await keys(ctx.staffB.client), [`team:${T.sales}`, 'company', 'mine']);
    // 대표: 조직도 전부(자료가 없는 부서 포함) — 위 단위 아래로, 이름순
    const o = await lib(ctx.owner);
    assert.deepEqual(o.roots.map((r) => r.key), [`team:${T.rnd}`, `team:${T.lab}`, `team:${T.sales}`, `team:${T.ops}`, `team:${T.ops1}`, 'company', 'mine']);
    assert.ok([T.rnd, T.sales, T.ops].map((id) => `team:${id}`).includes(o.root), '대표의 기본 = 맨 위 부서 가운데 하나');
    assert.ok(o.roots.filter((r) => r.kind === 'team').every((r) => r.write), '대표·관리자는 어느 부서·팀에나 올림');
    assert.equal(o.roots.find((r) => r.key === `team:${T.lab}`).n, 1);
    // 뿌리 목록을 청하지 않는 옛 호출(AI 비서·첨부 고르기)은 그대로 — 볼 수 있는 것 전부
    const old = await ctx.staffA.client.ok('GET', '/api/library');
    assert.equal(old.roots, undefined); assert.equal(old.scope, 'all');
    assert.deepEqual(names(old), ['내 메모.txt', '운영1팀 점검표.txt', '회사 소개서.txt']);
  });

  test('뿌리를 고르면 그 뿌리 자료만 · 볼 수 없는 뿌리는 직접 불러도 404(다른 부서·격리 팀·없는 팀·다른 회사)', async () => {
    const mineTeam = await lib(ctx.staffA.client, at(T.ops1));
    assert.equal(mineTeam.root, `team:${T.ops1}`); assert.deepEqual(names(mineTeam), ['운영1팀 점검표.txt']);
    assert.deepEqual(names(await lib(ctx.managerA.client, at(T.ops1))), ['운영1팀 점검표.txt'], '위 부서 구성원도 봄');
    assert.deepEqual(names(await lib(ctx.managerA.client, at(T.ops))), [], '부서 뿌리에는 부서 자료만(아래 팀 자료는 아래 팀 뿌리에)');
    assert.deepEqual(names(await lib(ctx.owner, at(T.lab))), ['신사업 계획.txt'], '대표는 격리 팀 뿌리도');
    assert.deepEqual(names(await lib(ctx.staffA.client, '&scope=mine')), ['내 메모.txt']);
    assert.deepEqual(names(await lib(ctx.owner, '&scope=mine')), [], '내 파일은 대표도 못 봄');
    for (const [who, c, id] of [['다른 부서', ctx.staffA.client, T.sales], ['격리 팀', ctx.staffA.client, T.lab], ['자료 없는 남의 부서', ctx.staffA.client, T.rnd], ['없는 팀', ctx.staffA.client, '00000000-0000-4000-8000-00000000abcd'],
      ['다른 회사 팀', ctx.staffA.client, other.team], ['다른 회사 팀(대표)', ctx.owner, other.team], ['위 부서가 아닌 부서장', ctx.managerA.client, T.sales]]) {
      assert.equal((await c.req('GET', `/api/library?roots=1${at(id)}`)).status, 404, who);
      assert.equal((await c.req('GET', `/api/library?scope=team&teamId=${id}`)).status, 404, `${who} — 뿌리 목록 없이 불러도`);
    }
    // 다른 회사에서 우리 팀 뿌리
    assert.equal((await other.c.req('GET', `/api/library?roots=1${at(T.ops1)}`)).status, 404);
    const ot = await lib(other.c);
    assert.deepEqual(ot.roots.map((r) => r.name), ['다른회사 개발부', '회사 전체', '내 파일']);
    assert.deepEqual(names(await lib(other.c, at(other.team))), ['다른회사 설계서.txt']);
    assert.ok(!(await lib(ctx.owner)).roots.some((r) => r.name === '다른회사 개발부'), '우리 대표 목록에 다른 회사 부서가 없음');
  });

  test('올릴 곳 = 보고 있는 뿌리: 팀 뿌리에 올리면 그 팀 자료·그 뿌리 폴더 · 구성원이 아니면 못 올림 · 서버 정렬·페이징도 뿌리 안에서', async () => {
    F.chk = await up(ctx.staffA.client, '주간 점검 1.txt', { scope: 'team', teamId: T.ops1, folder: '점검' });
    await up(ctx.staffA.client, '주간 점검 2.txt', { scope: 'team', teamId: T.ops1, folder: '점검' });
    const [row] = await sql`select scope, team_id, folder from library_files where id = ${F.chk}`;
    assert.deepEqual([row.scope, row.team_id, row.folder], ['team', T.ops1, '점검']);
    assert.equal((await ctx.staffA.client.req('POST', '/api/library/folders', { path: '회의록', scope: 'team', teamId: T.ops1 })).status, 403, '#221 팀 폴더 만들기 = 자료 정리');
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'library_manage', userId: ctx.staffA.id, level: 'use' });
    await ctx.staffA.client.ok('POST', '/api/library/folders', { path: '회의록', scope: 'team', teamId: T.ops1 });
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'library_manage', userId: ctx.staffA.id, level: null });
    const d = await lib(ctx.staffA.client, at(T.ops1));
    assert.deepEqual(d.folders.map((f) => f.folder), ['점검', '회의록'], '그 뿌리의 폴더(빈 폴더 포함)');
    assert.equal(d.roots.find((r) => r.key === `team:${T.ops1}`).n, 3);
    const co = await lib(ctx.staffA.client, '&scope=company');
    assert.ok(!co.folders.some((f) => ['점검', '회의록'].includes(f.folder)), '팀 폴더는 회사 공통 폴더에 안 섞임');
    assert.ok(!names(co).some((n) => n.startsWith('주간 점검')));
    assert.deepEqual((await lib(ctx.managerA.client, at(T.ops))).folders, [], '위 부서 뿌리에도 안 섞임');
    // 위 부서 구성원(그 팀 구성원 아님)·다른 부서 직원은 그 뿌리에 못 올림
    for (const c of [ctx.managerA.client, ctx.staffB.client]) assert.equal((await c.req('POST', '/api/library', { fileName: 'x.txt', size: 1, scope: 'team', teamId: T.ops1 })).status, 400);
    assert.ok([400, 403].includes((await ctx.staffB.client.req('POST', '/api/library/folders', { path: '남의 폴더', scope: 'team', teamId: T.ops1 })).status), '#221: 자료 정리 권한이 없으면 403, 있어도 구성원이 아니면 400');
    // 서버 정렬·필터·페이징(12/01)은 뿌리 안에서 그대로
    const page = await lib(ctx.staffA.client, `${at(T.ops1)}&sort=name:desc&dir=${encodeURIComponent('점검')}&limit=1`);
    assert.equal(page.total, 2); assert.deepEqual(names(page), ['주간 점검 2.txt']);
    const sub = await lib(ctx.staffA.client, `${at(T.ops1)}&sort=name:asc&dir=&sub=1`);
    assert.equal(sub.total, 3); assert.deepEqual(sub.files.map((f) => f.file_name), ['운영1팀 점검표.txt', '주간 점검 1.txt', '주간 점검 2.txt']);
  });

  test('?file= 로 열면 그 자료가 있는 뿌리(못 보는 자료면 내 부서 기본) · 검색 all=1 은 볼 수 있는 뿌리 전체에서만', async () => {
    const a = await lib(ctx.staffA.client, `&file=${F.ops1}`);
    assert.equal(a.root, `team:${T.ops1}`); assert.ok(names(a).includes('운영1팀 점검표.txt'));
    assert.equal((await lib(ctx.staffA.client, `&file=${F.mine}`)).root, 'mine');
    assert.equal((await lib(ctx.staffA.client, `&file=${F.co}`)).root, 'company');
    const b = await lib(ctx.staffB.client, `&file=${F.ops1}`);
    assert.equal(b.root, `team:${T.sales}`, '못 보는 자료는 어느 뿌리인지도 안 알려 줌(그냥 내 부서)'); assert.ok(!names(b).includes('운영1팀 점검표.txt'));
    assert.equal((await lib(ctx.staffA.client, `&file=${other.file}`)).root, `team:${T.ops1}`, '다른 회사 자료도 같음');
    assert.deepEqual(names(await lib(ctx.staffA.client, '&scope=company&q=점검표')), [], '뿌리 안 검색');
    assert.deepEqual(names(await lib(ctx.staffA.client, '&scope=company&q=점검표&all=1')), ['운영1팀 점검표.txt'], '전체 검색 = 볼 수 있는 뿌리 모두');
    assert.deepEqual(names(await lib(ctx.staffB.client, '&scope=company&q=점검표&all=1')), [], '못 보는 뿌리 자료는 전체 검색에도 없음');
    assert.deepEqual(names(await lib(ctx.owner, '&scope=company&q=메모&all=1')), [], '남의 내 파일은 대표 검색에도 없음');
  });

  test('회사 공개 방식(#1129) 존중: 회사 전체 공유면 다른 부서 뿌리가 보이되 올리기는 안 됨 · 격리 팀은 그래도 숨김 · 되돌리면 다시 없음', async () => {
    await mode('company');
    const a = await lib(ctx.staffA.client);
    assert.deepEqual(a.roots.map((r) => r.key), [`team:${T.sales}`, `team:${T.ops1}`, 'company', 'mine'], '자료가 보이는 영업부만 추가(자료 없는 연구소·격리 신사업팀은 없음)');
    const s = a.roots.find((r) => r.key === `team:${T.sales}`);
    assert.deepEqual([s.n, s.write, s.shared], [1, false, true]);
    assert.deepEqual(names(await lib(ctx.staffA.client, at(T.sales))), ['영업 단가표.txt']);
    assert.equal((await ctx.staffA.client.req('POST', '/api/library', { fileName: 'x.txt', size: 1, scope: 'team', teamId: T.sales })).status, 400, '보이기만 넓어짐 — 올리기는 그대로');
    assert.equal((await ctx.staffA.client.req('GET', `/api/library?roots=1${at(T.lab)}`)).status, 404, '격리 팀은 공개 방식으로도 안 보임');
    assert.equal((await ctx.staffA.client.req('GET', `/api/library/${F.lab}`)).status, 404);
    await mode('team');
    assert.deepEqual(await keys(ctx.staffA.client), [`team:${T.ops1}`, 'company', 'mine']);
    assert.equal((await ctx.staffA.client.req('GET', `/api/library?roots=1${at(T.sales)}`)).status, 404);
  });

  test('영업·마케팅 공간 자료실은 회사 공통 뿌리 하나(공간별 저장 규칙 그대로) · 팀 뿌리를 청해도 회사 공통으로', async () => {
    await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
    F.mk = await up(ctx.owner, '가을 행사 시안.txt', { space: 'marketing' });
    const m = await lib(ctx.owner, '&space=marketing');
    assert.deepEqual(m.roots.map((r) => r.key), ['company']); assert.equal(m.root, 'company'); assert.deepEqual(names(m), ['가을 행사 시안.txt']);
    const m2 = await lib(ctx.owner, `&space=marketing${at(T.ops1)}`);
    assert.equal(m2.root, 'company'); assert.deepEqual(names(m2), ['가을 행사 시안.txt']);
    assert.equal((await ctx.owner.req('POST', '/api/library', { fileName: 'x.txt', size: 1, space: 'marketing', scope: 'team', teamId: T.ops1 })).status, 400, '부서·팀·내 파일은 업무 공간에서만');
    assert.equal((await ctx.staffB.client.req('GET', '/api/library?roots=1&space=marketing')).status, 404, '공간 멤버가 아니면 그대로 404');
    // [전체] 공간: 뿌리 전부, 회사 공통에 공간 자료까지
    const all = await lib(ctx.owner, '&space=all');
    assert.ok(all.roots.length > 2); assert.deepEqual(names(all), ['가을 행사 시안.txt', '회사 소개서.txt']);
  });

  test('부서·팀 이름을 바꾸면 뿌리 이름도 · 합치기(#175)로 자료가 옮겨지면 뿌리도 따라감', async () => {
    await ctx.owner.ok('PATCH', `/api/teams/${T.ops1}`, { name: '운영지원팀' });
    assert.equal((await rootOf(ctx.staffA.client, `team:${T.ops1}`)).name, '운영지원팀');
    assert.equal((await rootOf(ctx.managerA.client, `team:${T.ops1}`)).path, '운영부 › 운영지원팀');
    assert.equal((await lib(ctx.staffA.client, `${at(T.ops1)}&q=점검표`)).files[0].team_name, '운영지원팀');
    const r = await ctx.owner.req('DELETE', `/api/teams/${T.ops1}`, { moveTo: T.ops });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await keys(ctx.staffA.client), [`team:${T.ops}`, 'company', 'mine'], '구성원도 옮겨져 운영부 뿌리가 보임');
    const d = await lib(ctx.staffA.client, at(T.ops));
    assert.deepEqual(d.files.map((f) => f.file_name).sort(), ['운영1팀 점검표.txt', '주간 점검 1.txt', '주간 점검 2.txt'], '자료가 합친 부서 뿌리에');
    assert.deepEqual(d.folders.map((f) => f.folder), ['점검', '회의록'], '폴더도 함께');
    assert.equal(d.roots.find((x) => x.key === `team:${T.ops}`).n, 3);
    assert.equal((await ctx.staffA.client.req('GET', `/api/library?roots=1${at(T.ops1)}`)).status, 404, '없어진 팀 뿌리는 404');
    assert.equal((await lib(ctx.staffA.client, `&file=${F.ops1}`)).root, `team:${T.ops}`, '옛 자료 주소로 열어도 옮겨진 뿌리로');
    assert.ok(!(await lib(ctx.owner)).roots.some((x) => x.key === `team:${T.ops1}`));
  });
});
