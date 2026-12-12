// #190 조직 틀 3가지(현장 운영형·사무직형·소규모) + 쓰지 않는 역할 단계 숨기기.
// 새 회사 첫 로그인 안내(조직도가 빈 회사)에서 고르면 조직도와 숨김 단계·역할 이름을 함께 정한다. 회사가 이미 정한 역할 이름은 덮지 않는다.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';
import { shownRoles, termsFor, cleanHide } from '../../src/lib/terms.ts';

let srv, ctx, sql;
const C = {};
async function signup(k, company) {
  const c = new Client(`${k}@shape.test`);
  const r = await c.ok('POST', '/api/auth/signup', { email: `${k}@shape.test`, password: 'shape-pass-1234', name: `${k}대표`, mode: 'team', company, industry: '서비스업', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  const me = await c.ok('GET', '/api/auth/me');
  return { c, tenant: me.user.tenant };
}
before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  C.field = await signup('field', '현장운영상사'); C.office = await signup('office', '사무상사'); C.small = await signup('small', '작은상사');
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#190 조직 틀', () => {
  test('순수 규칙: 숨길 수 있는 단계는 부서 책임자·현장 관리자뿐 · 고르는 칸은 숨긴 단계를 빼되 지금 값은 남김', () => {
    assert.deepEqual(cleanHide(['owner', 'site_manager', 'admin', 'x']), ['site_manager']);
    const T = termsFor('t1', { hide: ['dept_lead', 'site_manager'] });
    assert.deepEqual(T.hidden, ['dept_lead', 'site_manager']);
    const all = ['owner', 'admin', 'dept_lead', 'site_manager', 'staff'];
    assert.deepEqual(shownRoles(T, all), ['owner', 'admin', 'staff']);
    assert.deepEqual(shownRoles(T, all, 'site_manager'), ['owner', 'admin', 'site_manager', 'staff'], '예전에 그 역할인 사람을 고칠 때는 남김');
    assert.equal(termsFor('default', null).hidden, undefined, '기본 회사는 숨김 없음(지금 그대로)');
    assert.equal(termsFor('t1', { role: { staff: '크루' } }).hidden, undefined);
  });

  test('첫 로그인 안내: 조직도가 빈 새 회사는 teams 0 → 조직 모양 단계', async () => {
    const st = await C.small.c.ok('GET', '/api/onboarding');
    assert.equal(st.teams, 0); assert.equal(st.admin, true);
    assert.ok((await ctx.owner.ok('GET', '/api/onboarding')).teams >= 0);
  });

  test('소규모: 본사 한 곳 · 부서 책임자·현장 관리자 숨김 · 용어에 hidden', async () => {
    const r = await C.small.c.ok('POST', '/api/teams/template', { shape: 'small' });
    assert.equal(r.created, 1); assert.equal(r.shape, 'small'); assert.deepEqual(r.hidden, ['dept_lead', 'site_manager']);
    const teams = (await C.small.c.ok('GET', '/api/teams')).teams;
    assert.deepEqual(teams.map((t) => [t.name, t.kind]), [['본사', 'hq']]);
    const tv = await C.small.c.ok('GET', '/api/org/terms');
    assert.deepEqual(tv.terms.hidden, ['dept_lead', 'site_manager']); assert.deepEqual(tv.hideable, ['dept_lead', 'site_manager']);
    assert.equal(tv.terms.role.site_manager, '지점 관리자', '이름은 그대로(숨김만)');
    assert.equal((await C.small.c.req('POST', '/api/teams/template', { shape: 'office' })).status, 400, '조직이 생기면 다시 못 고름');
    // 숨긴 단계는 화면 고르기에서만 빠짐 — 회사 정보에서 다시 켬
    const back = await C.small.c.ok('PUT', '/api/org/terms', { hide: ['dept_lead'] });
    assert.deepEqual(back.terms.hidden, ['dept_lead']);
    assert.equal((await C.small.c.req('PUT', '/api/org/terms', { hide: ['admin'] })).status, 400, '대표·관리자·직원은 숨길 수 없음');
    const off = await C.small.c.ok('PUT', '/api/org/terms', { hide: [] });
    assert.equal(off.terms.hidden, undefined); assert.equal(off.custom.hide, undefined);
  });

  test('현장 운영형: 본사 › 경영지원팀 · 운영부(1현장·2현장) · 현장 관리자 이름 — 회사가 먼저 정한 이름은 덮지 않음', async () => {
    await C.field.c.ok('PUT', '/api/org/terms', { role: { staff: '크루' } });
    const r = await C.field.c.ok('POST', '/api/teams/template', { shape: 'field' });
    assert.equal(r.created, 5); assert.deepEqual(r.hidden, []);
    const m = Object.fromEntries((await C.field.c.ok('GET', '/api/teams')).teams.map((t) => [t.name, t]));
    assert.equal(m['1현장'].path, '본사 › 운영부 › 1현장'); assert.equal(m['경영지원팀'].kind, 'team'); assert.equal(m['운영부'].kind, 'dept');
    const tv = await C.field.c.ok('GET', '/api/org/terms');
    assert.equal(tv.terms.role.site_manager, '현장 관리자'); assert.equal(tv.terms.role.staff, '크루', '먼저 정한 이름 그대로');
    assert.equal(tv.terms.hidden, undefined);
  });

  test('사무직형: 일반 기업 조직도(8곳) · 현장 관리자 숨김 · 틀 없이 부르면 예전처럼 조직도만', async () => {
    const r = await C.office.c.ok('POST', '/api/teams/template', { shape: 'office' });
    assert.equal(r.created, 8); assert.deepEqual(r.hidden, ['site_manager']);
    assert.deepEqual((await C.office.c.ok('GET', '/api/org/terms')).terms.hidden, ['site_manager']);
    assert.equal((await C.office.c.req('POST', '/api/teams/template', { shape: 'big' })).status, 400, '없는 틀');
    // 기본 회사: 틀 없이 부르는 예전 단추(조직도만, 용어 그대로)
    const before = await ctx.owner.ok('GET', '/api/org/terms');
    const d = await ctx.owner.req('POST', '/api/teams/template', {});
    if (d.status === 200) assert.equal(d.body.hidden.length, 0);
    assert.deepEqual((await ctx.owner.ok('GET', '/api/org/terms')).terms, before.terms, '기본 회사 용어는 그대로');
  });
});
