// #216 2단계(데스크톱 12/05 추천안 · 대표 '추천대로') 권한 묶음 — 메뉴 권한은 부서·팀에 묶음, 사람은 예외(사람 이름은 시험 자료의 지어낸 이름)
// 1) 이전(315): 어느 팀에도 묶음 없음 → 바뀐 사람 0 · 쓰는 공간도 그대로
// 2) 대표만 · 직원·관리자 막힘 · 다른 회사 대표는 우리 묶음·팀·사람이 404
// 3) 추천 틀 5개 · 같은 이름은 ' 2' · 이름 겹치게 고치면 400 · 붙이지 않은 묶음은 아무도 안 바꿈
// 4) 팀에 붙이기: 미리 보기(바뀌는 사람 전→후, DB 그대로) → 적용 → 다른 팀 업무 열림(SQL 길) · 세부 줄(마케팅 승인·입찰 넘기기)
// 5) 두 팀이면 높은 쪽 · 개인 지정이 이김(지우면 받을 단계 표시)
// 6) 대표·관리자는 묶음을 타지 않음
// 7) 격리 팀원은 묶음으로 '다른 팀 업무 보기'를 받아도 다른 팀 업무가 안 열림(데스크톱 12/04 꼭)
// 8) 광고 집행 세부 줄: 세팅안 승인은 열려도 월 상한은 대표·관리자만
// 9) 보관: 미리 보기 → 붙은 팀에서 떼어짐 → 역할 기본 · 감사 기록
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql;
const T = {}, B = {}, U = {};
const MIG = readFileSync(new URL('../../db/migrations/315_perm_bundles.sql', import.meta.url), 'utf8');
const agree = { terms: true, age14: true, privacy: true, ai: true };
const bundle = (c, b) => c.req('POST', '/api/admin/menu-perms/bundles', b);
const person = (id) => ctx.owner.ok('GET', `/api/admin/menu-perms?user=${id}`);
const row = (p, key) => p.menus.find((m) => m.key === key);
const sources = (p) => new Set(p.menus.map((m) => m.source));
const taskStatus = async (c, id) => (await c.req('GET', `/api/tasks/${id}`)).status;
const decide = async (c) => (await c.req('POST', `/api/marketing/contents/${randomUUID()}/decide`, { version: 1, decision: 'approve' })).status;
const handoff = async (c) => (await c.req('POST', '/api/sales/work/handoff', { kind: 'facility', id: 'x', assigneeIds: [ctx.staffA.id] })).status;
const eff = async (id) => (await sql`select spaces from space_members_eff where user_id = ${id}`)[0]?.spaces;
let spaces0;

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  T.sales = (await ctx.owner.ok('POST', '/api/teams', { name: '영업부', members: [{ userId: ctx.staffA.id, lead: true }, { userId: ctx.staffB.id, lead: false }], defaultSpaces: ['work', 'sales', 'marketing'] })).id;
  T.ops = (await ctx.owner.ok('POST', '/api/teams', { name: '운영부', members: [], defaultSpaces: ['work'] })).id;
  T.opsTask = (await ctx.owner.ok('POST', '/api/tasks', { title: '운영부 정기 점검', orgUnitId: ctx.siteA, teamId: T.ops, teamMode: 'tag', assigneeId: ctx.ownerId, approvalRequired: false })).id;
  T.salesTask = (await ctx.owner.ok('POST', '/api/tasks', { title: '영업부 제안서 정리', orgUnitId: ctx.siteA, teamId: T.sales, teamMode: 'tag', assigneeId: ctx.ownerId, approvalRequired: false })).id;
  // 관리자(지어낸 이름)
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'admin216b@dagym.test', name: '관리이216', role: 'admin', orgUnitIds: [ctx.hq] });
  U.admin = new Client('admin216b');
  await U.admin.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'admin216b-pass-1234', ai: true });
  U.adminId = (await U.admin.ok('GET', '/api/auth/me')).user.id;
  spaces0 = { a: await eff(ctx.staffA.id), b: await eff(ctx.staffB.id), m: await eff(ctx.managerA.id), ad: await eff(U.adminId) };
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#216 2단계 권한 묶음', () => {
  test('이전(315): 묶음 없음 → 바뀐 사람 0 · 다시 돌려도 그대로 · 붙이기 전 상태', async () => {
    await sql.unsafe(MIG); // 멱등
    assert.equal((await sql`select count(*)::int n from perm_bundles`)[0].n, 0);
    assert.equal((await sql`select count(*)::int n from teams where bundle_id is not null`)[0].n, 0, '어느 팀에도 묶음 없음');
    for (const id of [ctx.staffA.id, ctx.staffB.id, ctx.managerA.id]) {
      const p = await person(id);
      assert.deepEqual([...sources(p)], ['role'], '모두 역할 기본');
      for (const m of p.menus) assert.equal(m.level, m.roleLevel, `${m.key} 역할 기본 그대로`);
    }
    assert.deepEqual([...sources(await person(ctx.ownerId))], ['owner']);
    // 지금(묶음 전) 직원 계정: 다른 팀 업무 404 · 마케팅 승인 403 · 넘기기는 됨(역할 기본 '켬')
    assert.equal(await taskStatus(ctx.staffB.client, T.opsTask), 404, '다른 팀 업무 안 열림');
    assert.equal(await taskStatus(ctx.staffB.client, T.salesTask), 200, '자기 팀 업무');
    assert.equal(await decide(ctx.staffB.client), 403, '마케팅 승인: 직원 기본 안 보임');
    assert.notEqual(await handoff(ctx.staffB.client), 403, '입찰·영업 넘기기: 직원 기본 켬');
  });

  test('대표만 · 직원·관리자 막힘 · 다른 회사 대표는 우리 묶음·팀·사람 404', async () => {
    for (const c of [ctx.staffA.client, U.admin]) {
      assert.equal((await c.req('GET', '/api/admin/menu-perms')).status, 403);
      assert.equal((await c.req('GET', `/api/admin/menu-perms?user=${ctx.staffB.id}`)).status, 403);
      assert.equal((await bundle(c, { action: 'create', template: 'staff' })).status, 403);
    }
    B.mine = (await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'create', template: 'staff', name: '시험 묶음' })).id;
    const o = new Client('ceo@other-216b.test');
    const r = await o.ok('POST', '/api/auth/signup', { email: 'ceo@other-216b.test', password: 'signup-pass-1234', name: '남대표', mode: 'team', company: '다른상사216', agree });
    await o.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
    const theirs = (await o.ok('POST', '/api/admin/menu-perms/bundles', { action: 'create', template: 'staff' })).id;
    assert.equal((await o.req('GET', `/api/admin/menu-perms?user=${ctx.staffB.id}`)).status, 404, '우리 직원');
    assert.equal((await bundle(o, { action: 'attach', teamId: T.sales, bundleId: theirs })).status, 404, '우리 팀');
    assert.equal((await bundle(o, { action: 'save', id: B.mine, name: '가져가기' })).status, 404, '우리 묶음');
    assert.equal((await bundle(o, { action: 'archive', id: B.mine })).status, 404);
    assert.equal((await bundle(ctx.owner, { action: 'attach', teamId: T.sales, bundleId: theirs, dryRun: true })).status, 404, '다른 회사 묶음은 못 붙임');
    assert.ok(!(await o.ok('GET', '/api/admin/menu-perms')).bundles.some((b) => b.id === B.mine), '목록에도 없음');
    assert.equal((await sql`select bundle_id from teams where id = ${T.sales}`)[0].bundle_id, null);
  });

  test('추천 틀 5개 · 같은 이름 \' 2\' · 이름 겹치게 고치면 400 · 붙이지 않은 묶음은 아무도 안 바꿈', async () => {
    const m = await ctx.owner.ok('GET', '/api/admin/menu-perms');
    assert.deepEqual(m.templates.map((t) => t.key), ['staff', 'lead', 'site', 'salesmkt', 'viewer']);
    assert.deepEqual(m.groups.find((g) => g.key === 'salesmkt').menus, ['sales_handoff', 'mkt_approve', 'mkt_ads'], '영업·마케팅 세부 줄');
    const tp = Object.fromEntries(m.templates.map((t) => [t.key, t.levels]));
    assert.equal(tp.staff.team_tasks_all, m.matrix.team_tasks_all.staff, '일반 직원 = 역할 기본에서 시작');
    assert.equal(tp.lead.team_tasks, 'edit');
    assert.equal(tp.salesmkt.send_external, 'use');
    assert.deepEqual([tp.viewer.library, tp.viewer.sales_handoff, tp.viewer.assistant], ['view', 'none', 'use'], '보기만: 자료실 보기 · 넘기기 없음 · AI 비서는 켬');
    assert.ok(!Object.values(tp.viewer).some((v) => v === 'edit' || v === 'delete'), '보기만에는 쓰기·관리 없음');
    const a = await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'create', template: 'viewer' });
    const b = await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'create', template: 'viewer' });
    assert.deepEqual([a.name, b.name], ['보기만', '보기만 2']);
    const dup = await bundle(ctx.owner, { action: 'save', id: b.id, name: '보기만' });
    assert.equal(dup.status, 400); assert.match(JSON.stringify(dup.body), /같은 이름/);
    assert.equal((await bundle(ctx.owner, { action: 'save', id: b.id, levels: { nope: 'view' } })).status, 400, '없는 메뉴');
    assert.equal((await bundle(ctx.owner, { action: 'save', id: b.id, levels: { sales_handoff: 'edit' } })).status, 400, '없는 단계');
    const copy = await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'create', copyOf: a.id });
    assert.equal(copy.name, '보기만 사본');
    for (const id of [b.id, copy.id]) assert.deepEqual((await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'archive', id })).changed, [], '붙인 팀 없음');
    B.viewer = a.id;
    for (const id of [ctx.staffA.id, ctx.staffB.id]) assert.deepEqual([...sources(await person(id))], ['role'], '붙이지 않은 묶음은 아무도 안 바꿈');
  });

  test('팀에 붙이기: 미리 보기(전→후, DB 그대로) → 적용 → 다른 팀 업무 열림 · 세부 줄', async () => {
    const m = await ctx.owner.ok('GET', '/api/admin/menu-perms');
    const cur = m.bundles.find((b) => b.id === B.mine).levels;
    const levels = { ...cur, mkt_approve: 'use', team_tasks_all: 'view', sales_handoff: 'none' };
    const pre = await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'save', id: B.mine, name: '영업 묶음', levels, dryRun: true });
    assert.deepEqual([pre.dryRun, pre.changed, pre.teams], [true, [], 0], '붙인 팀 없으면 바뀌는 사람 0');
    await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'save', id: B.mine, name: '영업 묶음', levels });
    // 미리 보기
    const dry = await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'attach', teamId: T.sales, bundleId: B.mine, dryRun: true });
    assert.equal(dry.dryRun, true); assert.equal(dry.team, '영업부'); assert.equal(dry.bundle, '영업 묶음');
    assert.deepEqual(dry.changed.map((x) => x.userId).sort(), [ctx.staffA.id, ctx.staffB.id].sort(), '바뀌는 사람 2명');
    for (const x of dry.changed) {
      const d = Object.fromEntries(x.diffs.map((y) => [y.menu, `${y.from}>${y.to}`]));
      assert.deepEqual(d, { team_tasks_all: 'none>view', sales_handoff: 'use>none', mkt_approve: 'none>use' }, `${x.name} 전→후`);
      const h = x.diffs.find((y) => y.menu === 'sales_handoff');
      assert.deepEqual([h.fromLabel, h.toLabel], ['켬', '끔']);
      const t = x.diffs.find((y) => y.menu === 'team_tasks_all');
      assert.deepEqual([t.fromLabel, t.toLabel], ['안 보임', '보기']);
    }
    assert.equal((await sql`select bundle_id from teams where id = ${T.sales}`)[0].bundle_id, null, '미리 보기는 바꾸지 않음');
    assert.equal(await taskStatus(ctx.staffB.client, T.opsTask), 404);
    // 적용
    const done = await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'attach', teamId: T.sales, bundleId: B.mine });
    assert.equal(done.changed.length, 2);
    assert.equal((await sql`select bundle_id from teams where id = ${T.sales}`)[0].bundle_id, B.mine);
    const p = await person(ctx.staffB.id);
    assert.deepEqual(row(p, 'team_tasks_all'), { ...row(p, 'team_tasks_all'), level: 'view', source: 'bundle', via: [{ team: '영업부', bundle: '영업 묶음' }], roleLevel: 'none', personal: null });
    assert.deepEqual([row(p, 'mkt_approve').level, row(p, 'sales_handoff').level], ['use', 'none']);
    assert.deepEqual(p.teams, [{ id: T.sales, name: '영업부', bundle: '영업 묶음' }]);
    // 실제 길(SQL 계산 = 화면 계산)
    assert.equal(await taskStatus(ctx.staffB.client, T.opsTask), 200, '묶음의 다른 팀 업무 보기 → 열림');
    assert.equal(await decide(ctx.staffB.client), 404, '마케팅 승인 열림(없는 게시물이라 404)');
    assert.equal(await handoff(ctx.staffB.client), 403, '입찰·영업 넘기기 안 보임');
    assert.equal((await ctx.staffB.client.ok('GET', '/api/marketing/home')).canApprove, true, '마케팅 홈 승인 단추');
    // 목록 화면 재료
    const users = (await ctx.owner.ok('GET', '/api/admin/users')).users;
    assert.equal(users.find((x) => x.id === ctx.staffB.id).teams.find((t) => t.id === T.sales)?.bundle, '영업 묶음', '사람 목록 묶음 칩');
    const teams = (await ctx.owner.ok('GET', '/api/teams')).teams;
    assert.deepEqual([teams.find((t) => t.id === T.sales).bundle_id, teams.find((t) => t.id === T.sales).bundle_name], [B.mine, '영업 묶음']);
    const [au] = await sql`select detail from audit_logs where action = 'perm_bundle.attach' and target_id = ${T.sales} order by id desc limit 1`;
    assert.deepEqual([au.detail.bundle, au.detail.changed], ['영업 묶음', 2]);
  });

  test('두 팀이면 높은 쪽 · 개인 지정이 이김(지우면 받을 단계 표시)', async () => {
    await sql`insert into team_members (team_id, user_id, is_lead) values (${T.ops}, ${ctx.staffA.id}, false)`;
    try {
      const p = await person(ctx.staffA.id);
      assert.deepEqual([row(p, 'sales_handoff').level, row(p, 'sales_handoff').source], ['use', 'role'], '묶음 없는 운영부(역할 기본 켬)가 높음');
      assert.deepEqual([row(p, 'team_tasks_all').level, row(p, 'team_tasks_all').source], ['view', 'bundle'], '영업 묶음이 높음');
      assert.notEqual(await handoff(ctx.staffA.client), 403);
    } finally { await sql`delete from team_members where team_id = ${T.ops} and user_id = ${ctx.staffA.id}`; }
    assert.equal(await handoff(ctx.staffA.client), 403, '운영부에서 빠지면 묶음대로');
    // 개인 지정
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'sales_handoff', userId: ctx.staffB.id, level: 'use' });
    let p = await person(ctx.staffB.id);
    const h = row(p, 'sales_handoff');
    assert.deepEqual([h.level, h.source, h.personal, h.inherited, h.inheritedVia], ['use', 'personal', 'use', 'none', [{ team: '영업부', bundle: '영업 묶음' }]]);
    assert.equal(p.personal, 1);
    assert.notEqual(await handoff(ctx.staffB.client), 403, '개인 지정 켬');
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'sales_handoff', userId: ctx.staffB.id, level: null });
    p = await person(ctx.staffB.id);
    assert.deepEqual([row(p, 'sales_handoff').level, row(p, 'sales_handoff').source, p.personal], ['none', 'bundle', 0], '[묶음대로] = 개인 지정 지움');
    assert.equal(await handoff(ctx.staffB.client), 403);
  });

  test('대표·관리자는 묶음을 타지 않음', async () => {
    await sql`insert into team_members (team_id, user_id, is_lead) values (${T.sales}, ${U.adminId}, false)`;
    try {
      const p = await person(U.adminId);
      assert.ok(!sources(p).has('bundle'), '관리자: 묶음 출처 없음');
      assert.equal(row(p, 'sales_handoff').level, 'use');
      assert.notEqual(await handoff(U.admin), 403);
      assert.equal(await decide(U.admin), 404, '관리자 마케팅 승인(역할 기본)');
      const dry = await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'attach', teamId: T.sales, bundleId: null, dryRun: true });
      assert.ok(!dry.changed.some((x) => x.userId === U.adminId), '떼어도 관리자는 안 바뀜');
      assert.equal(dry.changed.length, 2);
      assert.deepEqual([...sources(await person(ctx.ownerId))], ['owner']);
    } finally { await sql`delete from team_members where team_id = ${T.sales} and user_id = ${U.adminId}`; } // 팀 기본 공간이 섞이지 않게 되돌림
  });

  test('격리 팀원은 묶음으로 \'다른 팀 업무 보기\'를 받아도 다른 팀 업무가 안 열림', async () => {
    T.site = (await ctx.owner.ok('POST', '/api/teams', { name: '현장부', members: [], defaultSpaces: ['work'] })).id;
    T.iso = (await ctx.owner.ok('POST', '/api/teams', { name: '현장 격리팀', parentId: T.site, members: [{ userId: ctx.managerA.id, lead: true }], defaultSpaces: ['work'] })).id;
    assert.equal((await sql`select isolated from teams where id = ${T.iso}`)[0].isolated, true);
    const dry = await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'attach', teamId: T.iso, bundleId: B.mine, dryRun: true });
    assert.deepEqual(dry.changed.map((x) => x.userId), [ctx.managerA.id]);
    await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'attach', teamId: T.iso, bundleId: B.mine });
    const p = await person(ctx.managerA.id);
    assert.deepEqual([row(p, 'team_tasks_all').level, row(p, 'team_tasks_all').source], ['view', 'bundle']);
    for (const id of [T.opsTask, T.salesTask]) assert.equal(await taskStatus(ctx.managerA.client, id), 404, '격리 팀원 → 다른 팀 업무 404');
    const list = (await ctx.managerA.client.ok('GET', '/api/tasks?view=all')).tasks ?? [];
    assert.ok(!list.some((t) => t.id === T.opsTask || t.id === T.salesTask), '목록에도 없음');
    assert.equal(await taskStatus(ctx.staffB.client, T.opsTask), 200, '격리 아닌 영업부 직원은 그대로 열림');
    // 데스크톱 12/05: 지정 팀도 사람 설정 ⑤에서 — 격리 표시, 지정 팀을 줘도 격리 팀원은 다른 팀 업무 404
    assert.equal(p.isolated, true, '사람 설정 ⑤ 격리 표시');
    await ctx.owner.ok('POST', '/api/admin/menu-perms', { userId: ctx.managerA.id, teamIds: [T.ops] });
    assert.deepEqual((await person(ctx.managerA.id)).teamGrants, [T.ops]);
    assert.equal(await taskStatus(ctx.managerA.client, T.opsTask), 404, '격리 팀원은 지정 팀이어도 404');
    await ctx.owner.ok('POST', '/api/admin/menu-perms', { userId: ctx.managerA.id, teamIds: [] });
    assert.deepEqual((await person(ctx.managerA.id)).teamGrants, []);
    assert.equal((await person(ctx.staffB.id)).isolated, false);
    await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'attach', teamId: T.iso, bundleId: null });
  });

  test('광고 집행 세부 줄: 세팅안 승인은 열려도 월 상한은 대표·관리자만', async () => {
    const plan = randomUUID();
    const approve = async () => (await ctx.staffB.client.req('POST', `/api/marketing/ad-ops/plans/${plan}/approve`, {})).status;
    assert.equal(await approve(), 403, '직원 기본 안 보임');
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'mkt_ads', userId: ctx.staffB.id, level: 'use' });
    try {
      assert.equal(await approve(), 404, '광고 집행 켬(없는 세팅안이라 404)');
      assert.equal((await ctx.staffB.client.req('PUT', '/api/marketing/ad-ops/cap', { monthlyCap: 1_000_000 })).status, 403, '월 상한은 그대로 대표·관리자만');
      const ov = await ctx.staffB.client.ok('GET', '/api/marketing/ad-ops');
      assert.deepEqual([ov.canEdit, ov.canCap], [true, false]);
    } finally { await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'mkt_ads', userId: ctx.staffB.id, level: null }); }
    assert.equal(await approve(), 403);
  });

  test('보관: 미리 보기 → 붙은 팀에서 떼어짐 → 역할 기본 · 공간은 처음과 같음 · 감사 기록', async () => {
    const dry = await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'archive', id: B.mine, dryRun: true });
    assert.deepEqual([dry.dryRun, dry.teams, dry.changed.length], [true, 1, 2]);
    assert.equal((await sql`select bundle_id from teams where id = ${T.sales}`)[0].bundle_id, B.mine, '미리 보기는 그대로');
    await ctx.owner.ok('POST', '/api/admin/menu-perms/bundles', { action: 'archive', id: B.mine });
    assert.equal((await sql`select count(*)::int n from teams where bundle_id = ${B.mine}`)[0].n, 0);
    assert.equal((await sql`select archived from perm_bundles where id = ${B.mine}`)[0].archived, true);
    assert.equal(await taskStatus(ctx.staffB.client, T.opsTask), 404, '다시 다른 팀 업무 안 열림');
    assert.notEqual(await handoff(ctx.staffB.client), 403);
    assert.equal(await decide(ctx.staffB.client), 403);
    for (const id of [ctx.staffA.id, ctx.staffB.id, ctx.managerA.id]) assert.deepEqual([...sources(await person(id))], ['role'], '모두 역할 기본으로');
    assert.equal((await bundle(ctx.owner, { action: 'attach', teamId: T.sales, bundleId: B.mine })).status, 404, '보관한 묶음은 못 붙임');
    // 묶음은 메뉴 권한만 — 쓰는 공간은 처음과 같음(데스크톱 12/05 기준)
    assert.deepEqual({ a: await eff(ctx.staffA.id), b: await eff(ctx.staffB.id), m: await eff(ctx.managerA.id), ad: await eff(U.adminId) }, spaces0);
    const acts = (await sql`select action, count(*)::int n from audit_logs where action like 'perm_bundle.%' group by action`).reduce((o, r) => ({ ...o, [r.action]: r.n }), {});
    for (const a of ['perm_bundle.create', 'perm_bundle.save', 'perm_bundle.attach', 'perm_bundle.archive']) assert.ok(acts[a] > 0, `감사 기록 ${a}`);
  });
});
