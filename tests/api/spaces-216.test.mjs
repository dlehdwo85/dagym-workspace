// #216(데스크톱 12/05 추천안 · 대표 '추천대로') 사용자 관리 한 곳에서 — 공간은 부서·팀이 기본, 사람은 예외
// 1) 이전(314): 예전 사람별 공간 → 팀 기본과 다른 것만 개인 예외 · 옮긴 뒤 바뀐 사람 0 (다르면 마이그레이션이 멈춤)
// 2) 팀 기본 공간이 바로 쓰임(팀에 넣으면 열림, 팀을 보관하면 닫힘) · 두 팀이면 합집합
// 3) 사람 설정 ④: 대표·관리자만 바꿈 · 관리자 대상은 안 됨 · 팀 기본과 같으면 예외 안 남김 · [팀 기본으로]
// 4) 사용자 관리 '편집'만 받은 사람: 소속·구성원을 바꿔도 공간은 그대로(개인 예외로 고정) · 팀 기본 공간(영업·마케팅)은 못 바꿈
// 5) 직원 계정: 사용자 관리·자동 담당·공간 바꾸기 모두 막힘 · 공간이 꺼진 사람은 영업 화면 404 · 다른 팀 업무는 안 열림(격리)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql;
const T = {};
const eff = async (id) => (await sql`select spaces from space_members_eff where user_id = ${id}`)[0]?.spaces;
const ex = async (id) => Object.fromEntries((await sql`select space, enabled from space_exceptions where user_id = ${id}`).map((r) => [r.space, r.enabled]));
const MIG = readFileSync(new URL('../../db/migrations/314_space_exceptions.sql', import.meta.url), 'utf8');
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#216 공간 = 팀 기본 + 개인 예외', () => {
  test('이전(314): 팀 기본과 다른 것만 개인 예외 · 바뀐 사람 0 · 다르면 멈춤', async () => {
    T.sales = (await ctx.owner.ok('POST', '/api/teams', { name: '영업부', members: [{ userId: ctx.staffA.id, lead: true }, { userId: ctx.staffB.id, lead: false }], defaultSpaces: ['work', 'sales'] })).id;
    // 예전 방식 자료(사람별 공간)를 그대로 넣고 예외는 비운 뒤 314 를 다시 돌림
    await sql`delete from space_exceptions`;
    const legacy = [[ctx.staffA.id, ['work', 'sales']], [ctx.staffB.id, ['work']], [ctx.managerA.id, ['work', 'marketing']]];
    for (const [id, spaces] of legacy) await sql`insert into space_members (user_id, tenant, spaces, role) values (${id}, 'default', ${spaces}, 'staff') on conflict (user_id, tenant) do update set spaces = excluded.spaces`;
    await sql.unsafe(MIG);
    assert.deepEqual(await ex(ctx.staffA.id), {}, '팀 기본과 같으면 예외 없음');
    assert.deepEqual(await ex(ctx.staffB.id), { sales: false }, '팀은 영업을 주지만 예전에 안 썼음 → 개인 지정 끔');
    assert.deepEqual(await ex(ctx.managerA.id), { marketing: true }, '팀 없이 마케팅을 썼음 → 개인 지정 켬');
    for (const [id, spaces] of legacy) assert.deepEqual(await eff(id), spaces, '옮긴 뒤 쓰는 공간이 예전과 같음');
    const [{ n }] = await sql`select count(*)::int n from users u left join space_members m on m.user_id = u.id join space_members_eff e on e.user_id = u.id
      where coalesce('sales' = any(m.spaces), false) <> ('sales' = any(e.spaces)) or coalesce('marketing' = any(m.spaces), false) <> ('marketing' = any(e.spaces))`;
    assert.equal(n, 0, '바뀐 사람 0');
    // 검사가 정말 멈추는지: 예외 하나를 지우면 staffB 가 영업을 얻음 → 검사 블록이 오류
    await sql`delete from space_exceptions where user_id = ${ctx.staffB.id}`;
    const check = MIG.slice(MIG.indexOf('do $$'));
    await assert.rejects(sql.unsafe(check), /314 공간 이전 뒤 바뀐 사람 1 명/);
    await sql.unsafe(MIG); // 다시 채움(멱등)
    assert.deepEqual(await ex(ctx.staffB.id), { sales: false });
  });

  test('팀 기본 공간이 바로 쓰임 · 두 팀이면 합집합 · 보관하면 닫힘 · 목록 API 에 출처·예외', async () => {
    T.mkt = (await ctx.owner.ok('POST', '/api/teams', { name: '마케팅부', members: [{ userId: ctx.staffA.id, lead: true }], defaultSpaces: ['work', 'marketing'] })).id;
    assert.deepEqual(await eff(ctx.staffA.id), ['work', 'sales', 'marketing'], '영업부 + 마케팅부 = 합집합');
    assert.deepEqual((await ctx.staffA.client.ok('GET', '/api/spaces')).spaces, ['work', 'sales', 'marketing']);
    const list = (await ctx.owner.ok('GET', '/api/admin/users')).users;
    const a = list.find((u) => u.id === ctx.staffA.id), b = list.find((u) => u.id === ctx.staffB.id);
    assert.deepEqual(a.space_from, { sales: ['영업부'], marketing: ['마케팅부'] }, '받은 곳');
    assert.deepEqual([a.spaces, a.space_ex, a.menu_ex], [['work', 'sales', 'marketing'], {}, 0]);
    assert.deepEqual([b.spaces, b.space_ex], [['work'], { sales: false }], '개인 지정 끔');
    await ctx.owner.ok('PATCH', `/api/teams/${T.mkt}`, { archived: true });
    assert.deepEqual(await eff(ctx.staffA.id), ['work', 'sales'], '보관한 팀의 기본 공간은 안 줌');
    assert.equal((await ctx.staffA.client.req('GET', '/api/sales/leads/views')).status, 200, '영업 공간 화면 열림');
    assert.equal((await ctx.staffB.client.req('GET', '/api/sales/leads/views')).status, 404, '개인 지정 끔 → 영업 화면 없음');
  });

  test('사람 설정 ④: 대표·관리자만 · 같은 값은 예외 안 남김 · [팀 기본으로] · 관리자 대상 안 됨 · 감사 기록', async () => {
    const patch = (c, id, b) => c.req('PATCH', `/api/admin/users/${id}`, b);
    // staffB: 팀(영업부)이 영업을 주는데 개인 지정 끔 → 켬(= 팀 기본과 같음) 이면 예외 지움
    assert.equal((await patch(ctx.owner, ctx.staffB.id, { spaces: { sales: true } })).status, 200);
    assert.deepEqual([await ex(ctx.staffB.id), await eff(ctx.staffB.id)], [{}, ['work', 'sales']]);
    assert.equal((await patch(ctx.owner, ctx.staffB.id, { spaces: { sales: false, marketing: true } })).status, 200);
    assert.deepEqual([await ex(ctx.staffB.id), await eff(ctx.staffB.id)], [{ sales: false, marketing: true }, ['work', 'marketing']]);
    const [au] = await sql`select detail from audit_logs where action = 'space.member' and target_id = ${ctx.staffB.id} order by id desc limit 1`;
    assert.deepEqual(au.detail.spaces, ['work', 'marketing']);
    assert.equal((await patch(ctx.owner, ctx.staffB.id, { spaces: { sales: null, marketing: null } })).status, 200, '팀 기본으로');
    assert.deepEqual([await ex(ctx.staffB.id), await eff(ctx.staffB.id)], [{}, ['work', 'sales']]);
    // 관리자 대상
    const r = await patch(ctx.owner, ctx.ownerId, { spaces: { sales: false } });
    assert.equal(r.status, 400); assert.match(JSON.stringify(r.body), /관리자는 켠 공간을 모두 씁니다/);
    // 사용자 관리 '편집'만 받은 현장 관리자: 공간은 못 바꿈, 다른 것은 됨
    await sql`insert into menu_user_perms (menu, user_id, level) values ('admin_users', ${ctx.managerA.id}, 'edit')`;
    const m = await patch(ctx.managerA.client, ctx.staffB.id, { spaces: { marketing: true } });
    assert.equal(m.status, 403); assert.match(JSON.stringify(m.body), /대표·관리자만/);
    assert.equal((await patch(ctx.managerA.client, ctx.staffB.id, { title: '영업 담당' })).status, 200, '직책 등은 바꿈');
    assert.deepEqual(await ex(ctx.staffB.id), {}, '공간은 그대로');
    // 직원: 사용자 관리 자체가 없음
    assert.ok([403, 404].includes((await patch(ctx.staffA.client, ctx.staffB.id, { spaces: { sales: false } })).status));
    assert.ok([403, 404].includes((await ctx.staffA.client.req('GET', '/api/admin/users')).status));
    assert.equal((await ctx.staffA.client.req('GET', '/api/admin/assignees')).status, 403, '자동 담당 규칙도 막힘');
    // 예전 길(직원별 공간 API)도 같은 저장소: 팀 기본과 같으면 예외 없음
    assert.deepEqual((await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] })).spaces, ['work', 'marketing']);
    assert.deepEqual(await ex(ctx.staffA.id), { sales: false, marketing: true });
    assert.deepEqual((await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['sales'] })).spaces, ['work', 'sales']);
    assert.deepEqual(await ex(ctx.staffA.id), {}, '영업부 기본과 같아짐 → 예외 없음');
    assert.equal((await ctx.managerA.client.req('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] })).status, 403);
    assert.equal((await ctx.owner.req('PUT', '/api/admin/spaces/members', { userId: ctx.ownerId, spaces: [] })).status, 400);
  });

  test("편집 권한만 받은 사람: 소속·구성원을 바꿔도 공간 그대로 · 팀 기본 공간(영업·마케팅)은 못 바꿈", async () => {
    const mc = ctx.managerA.client;
    // 사람 편집에서 소속을 영업부 → 없음: 영업을 잃지 않게 개인 지정 켬으로 고정
    assert.equal((await mc.req('PATCH', `/api/admin/users/${ctx.staffB.id}`, { teamIds: [] })).status, 200);
    assert.deepEqual([await eff(ctx.staffB.id), await ex(ctx.staffB.id)], [['work', 'sales'], { sales: true }]);
    const [e] = await sql`select updated_by from space_exceptions where user_id = ${ctx.staffB.id}`;
    assert.equal(e.updated_by, ctx.managerA.id, '누가 고정했는지');
    // 팀 화면에서 구성원으로 넣기: 공간이 열리지 않음
    const plain = (await mc.ok('POST', '/api/teams', { name: '총무부', members: [{ userId: ctx.managerA.id, lead: true }] })).id;
    assert.equal((await mc.req('PATCH', `/api/teams/${plain}`, { defaultSpaces: ['work', 'marketing'] })).status, 403, '팀 기본 공간에 마케팅 넣기 막힘');
    assert.equal((await mc.req('POST', '/api/teams', { name: '마케팅2부', members: [{ userId: ctx.managerA.id, lead: true }], defaultSpaces: ['work', 'marketing'] })).status, 403, '마케팅 기본 팀 만들기 막힘');
    assert.equal((await mc.req('PATCH', `/api/teams/${T.sales}`, { defaultSpaces: ['work'] })).status, 403, '영업 빼기도 막힘');
    assert.equal((await mc.req('PATCH', `/api/teams/${T.sales}`, { defaultSpaces: ['work', 'sales'] })).status, 200, '같은 값은 됨');
    // 영업부에 staffB 대신 managerA 를 넣음: managerA 는 영업이 열리지 않음(개인 지정 끔으로 고정), staffA 는 그대로
    const before = await eff(ctx.managerA.id);
    assert.equal((await mc.req('PATCH', `/api/teams/${T.sales}`, { members: [{ userId: ctx.staffA.id, lead: true }, { userId: ctx.managerA.id, lead: false }] })).status, 200);
    assert.deepEqual(await eff(ctx.managerA.id), before, '편집 권한만으로 자기에게 영업 공간을 못 엶');
    assert.equal((await ex(ctx.managerA.id)).sales, false);
    assert.deepEqual(await eff(ctx.staffA.id), ['work', 'sales']);
    // 대표가 하면 팀 기본을 따름(예외 없이)
    await ctx.owner.ok('PATCH', `/api/admin/users/${ctx.managerA.id}`, { spaces: { sales: null } });
    assert.deepEqual(await eff(ctx.managerA.id), ['work', 'sales', 'marketing'], '팀 기본(영업) + 개인 지정(마케팅)');
    await sql`delete from menu_user_perms where user_id = ${ctx.managerA.id}`;
  });

  test('직원 계정으로 다른 팀 업무는 안 열림(격리 팀) — 공간 이전 뒤에도', async () => {
    const dept = (await ctx.owner.ok('POST', '/api/teams', { name: '운영본부', members: [{ userId: ctx.ownerId, lead: true }] })).id;
    const iso = (await ctx.owner.ok('POST', '/api/teams', { name: '현장운영팀', parentId: dept, members: [{ userId: ctx.staffB.id, lead: true }] })).id;
    const [{ isolated }] = await sql`select isolated from teams where id = ${iso}`;
    assert.equal(isolated, true);
    const t = await ctx.owner.ok('POST', '/api/tasks', { title: '영업부 비공개 기획', teamId: T.sales });
    assert.equal((await ctx.staffB.client.req('GET', `/api/tasks/${t.id ?? t.task?.id}`)).status, 404, '격리 팀 직원은 다른 팀 업무 404');
    assert.equal((await ctx.staffA.client.req('GET', `/api/tasks/${t.id ?? t.task?.id}`)).status, 200, '그 팀 사람은 열림');
  });
});
