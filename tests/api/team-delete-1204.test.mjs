// #175 대표 12/04 '워크인에서 부서·팀을 만들어 둔 걸 없애려는데 보관 기능밖에 없음' — 삭제·합치기·보관 목록(되살리기)
// ① 빈 부서·팀은 바로 삭제 ② 걸려 있으면 무엇이 몇 건인지 보여 주고 옮길 곳(합치기)을 골라야 삭제 ③ 아래 단위가 있으면 먼저 처리
// ④ 관리자만·감사 기록 ⑤ 보관한 부서·팀 목록·되살리기 ⑥ 본사는 삭제 금지
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql;
before(async () => { await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

const mk = async (b) => (await ctx.owner.ok('POST', '/api/teams', { members: [], ...b })).id;
const names = async () => (await ctx.owner.ok('GET', '/api/teams')).teams.map((t) => t.name);
const del = (id, b = {}) => ctx.owner.req('DELETE', `/api/teams/${id}`, b);

describe('#175 부서·팀 삭제·합치기', () => {
  test('① 빈 부서는 바로 삭제 · ⑥ 본사 금지 · ③ 아래 단위 먼저 · ④ 관리자만 · 감사 기록', async () => {
    const hq = await mk({ name: '본사', kind: 'hq' });
    const oops = await mk({ name: '잘못 만든 부서', kind: 'dept', parentId: hq });
    const u = await ctx.owner.ok('GET', `/api/teams/${oops}/usage`);
    assert.deepEqual([u.usage.members, u.usage.tasks, u.usage.files, u.usage.events, u.usage.children.length], [0, 0, 0, 0, 0]);
    assert.equal((await ctx.staffA.client.req('DELETE', `/api/teams/${oops}`, {})).status, 404, '직원은 못 지움(메뉴 권한 없음 = 숨김 404)');
    await sql`insert into menu_user_perms (menu, user_id, level) values ('admin_users', ${ctx.managerA.id}, 'edit')`;
    const m = await ctx.managerA.client.req('DELETE', `/api/teams/${oops}`, {});
    assert.equal(m.status, 403, '사용자 관리 권한을 받은 현장 관리자도 삭제는 못 함'); assert.match(JSON.stringify(m.body), /관리자만/);
    await sql`delete from menu_user_perms where user_id = ${ctx.managerA.id}`;
    const r = await del(oops);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(!(await names()).includes('잘못 만든 부서'));
    assert.equal((await sql`select count(*)::int n from teams where id = ${oops}`)[0].n, 0, '실제로 지워짐');
    assert.equal((await sql`select count(*)::int n from calendars where team_id = ${oops}`)[0].n, 0, '팀 일정 칸도 함께');
    const [au] = await sql`select detail from audit_logs where action = 'team.delete' order by id desc limit 1`;
    assert.equal(au.detail.name, '잘못 만든 부서');
    const h = await del(hq); assert.equal(h.status, 400); assert.match(h.body.error?.message ?? JSON.stringify(h.body), /본사는 삭제할 수 없습니다/);
    const dept = await mk({ name: '운영부', kind: 'dept', parentId: hq });
    const kid = await mk({ name: '운영1팀', parentId: dept });
    const c = await del(dept); assert.equal(c.status, 400); assert.match(JSON.stringify(c.body), /아래 단위\('운영1팀'/);
    await ctx.owner.ok('PATCH', `/api/teams/${kid}`, { archived: true });
    const c2 = await del(dept); assert.equal(c2.status, 400); assert.match(JSON.stringify(c2.body), /운영1팀' · 보관 중/, '보관한 아래 단위도 먼저');
    assert.equal((await ctx.owner.req('DELETE', '/api/teams/00000000-0000-0000-0000-00000000abcd', {})).status, 404);
  });

  test('② 걸려 있으면 건수 보여 주고 옮길 곳이 있어야 삭제 → 합치기: 구성원·주 소속·업무·함께하는 업무·자료·폴더·일정·권한 옮김, 대화방은 남김', async () => {
    const [hq] = await sql`select id from teams where kind = 'hq'`;
    const a = await mk({ name: '마케팅1팀', kind: 'dept', parentId: hq.id, members: [{ userId: ctx.staffA.id, lead: true }, { userId: ctx.staffB.id, lead: false }] });
    const b = await mk({ name: '마케팅부', kind: 'dept', parentId: hq.id, members: [{ userId: ctx.managerA.id, lead: true }, { userId: ctx.staffB.id, lead: false }] });
    const other = await mk({ name: '총무부', kind: 'dept', parentId: hq.id });
    const t1 = (await ctx.owner.ok('POST', '/api/tasks', { title: '마케팅1팀 업무', approvalRequired: false })).id;
    const t2 = (await ctx.owner.ok('POST', '/api/tasks', { title: '함께하는 업무', approvalRequired: false })).id;
    await sql`update tasks set team_id = ${a} where id = ${t1}`;
    await sql`update tasks set team_id = ${other} where id = ${t2}`;
    await sql`insert into task_teams (task_id, team_id) values (${t2}, ${a})`;
    const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, team_id, scope)
      values ('default', 'work', '보고', '팀 자료', '팀 자료.pdf', 'application/pdf', 10, ${ctx.ownerId}, 'ready', 'upload', ${[]}, ${a}, 'team') returning id`;
    await sql`insert into library_scope_folders (tenant, scope, team_id, path) values ('default', 'team', ${a}, '보고'), ('default', 'team', ${a}, '회의록'), ('default', 'team', ${b}, '보고')`;
    const [cal] = await sql`select id from calendars where team_id = ${a}`;
    const [ev] = await sql`insert into events (calendar_id, title, start_at, end_at, created_by) values (${cal.id}, '팀 회의', now(), now() + interval '1 hour', ${ctx.ownerId}) returning id`;
    const [room] = await sql`select id from chat_rooms where team_id = ${a}`;
    await sql`insert into chat_messages (room_id, author_id, body) values (${room.id}, ${ctx.staffA.id}, '안녕하세요')`;
    await sql`insert into team_view_grants (user_id, team_id) values (${ctx.managerA.id}, ${a})`;
    const { usage } = await ctx.owner.ok('GET', `/api/teams/${a}/usage`);
    assert.deepEqual([usage.members, usage.tasks, usage.collabTasks, usage.files, usage.folders, usage.events, usage.messages, usage.grants], [2, 1, 1, 1, 2, 1, 1, 1], JSON.stringify(usage));
    const no = await del(a);
    assert.equal(no.status, 400); assert.match(JSON.stringify(no.body), /걸려 있는 것: 구성원 2명 · 맡은 업무 1건 · 함께하는 업무 1건 · 자료 1개 · 자료 폴더 2개 · 일정 1건 · 보기 권한 1명/);
    assert.equal((await del(a, { moveTo: a })).status, 400, '자기 자신으로는 안 됨');
    const ok = await del(a, { moveTo: b });
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.moveTo, '마케팅부');
    // 구성원: 마케팅부로(이미 있던 박직원은 그대로) · 주 소속도
    const mem = await sql`select user_id, is_lead, is_primary from team_members where team_id = ${b} order by user_id`;
    assert.ok(mem.some((m) => m.user_id === ctx.staffA.id && !m.is_lead && m.is_primary), JSON.stringify(mem));
    assert.equal((await sql`select count(*)::int n from team_members where user_id = ${ctx.staffA.id} and is_primary`)[0].n, 1, '주 소속 하나');
    assert.equal((await sql`select count(*)::int n from team_members where team_id = ${b}`)[0].n, 3);
    const [bRoom] = await sql`select id from chat_rooms where team_id = ${b}`;
    assert.equal((await sql`select count(*)::int n from chat_members where room_id = ${bRoom.id} and user_id = ${ctx.staffA.id}`)[0].n, 1, '마케팅부 대화방에도');
    assert.equal((await sql`select team_id from tasks where id = ${t1}`)[0].team_id, b);
    assert.deepEqual((await sql`select team_id from task_teams where task_id = ${t2}`).map((r) => r.team_id), [b], '함께하는 부서도');
    assert.equal((await sql`select team_id from library_files where id = ${f.id}`)[0].team_id, b);
    assert.deepEqual((await sql`select path from library_scope_folders where team_id = ${b} order by path`).map((r) => r.path), ['보고', '회의록'], '같은 이름 폴더는 하나로');
    const [bCal] = await sql`select id from calendars where team_id = ${b}`;
    assert.equal((await sql`select calendar_id from events where id = ${ev.id}`)[0].calendar_id, bCal.id, '일정은 마케팅부 일정으로');
    assert.equal((await sql`select count(*)::int n from team_view_grants where team_id = ${b} and user_id = ${ctx.managerA.id}`)[0].n, 1);
    const [kept] = await sql`select kind, team_id, name from chat_rooms where id = ${room.id}`;
    assert.deepEqual([kept.kind, kept.team_id, kept.name], ['group', null, '마케팅1팀 (삭제된 부서·팀)'], '대화 기록 남김');
    assert.equal((await sql`select count(*)::int n from chat_messages where room_id = ${room.id}`)[0].n, 1);
    assert.equal((await sql`select count(*)::int n from teams where id = ${a}`)[0].n, 0);
    const [au] = await sql`select detail from audit_logs where action = 'team.delete' order by id desc limit 1`;
    assert.equal(au.detail.moveTo.name, '마케팅부'); assert.equal(au.detail.counts.tasks, 1);
  });

  test('구성원만 있으면 [구성원은 빼기]로 삭제 — 다른 소속이 주 소속이 됨', async () => {
    const [hq] = await sql`select id from teams where kind = 'hq'`;
    const keep = await mk({ name: '영업부', kind: 'dept', parentId: hq.id, members: [{ userId: ctx.managerA.id, lead: true }] });
    const tmp = await mk({ name: '임시 TF', kind: 'dept', parentId: hq.id, members: [{ userId: ctx.managerA.id, lead: true }] });
    await sql`update team_members set is_primary = (team_id = ${tmp}) where user_id = ${ctx.managerA.id}`;
    assert.equal((await del(tmp)).status, 400, '구성원이 있으면 옮길 곳 또는 빼기');
    const r = await del(tmp, { dropMembers: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const p = await sql`select team_id from team_members where user_id = ${ctx.managerA.id} and is_primary`;
    assert.equal(p.length, 1); assert.ok(p[0].team_id !== tmp, '남은 소속 하나가 주 소속');
    assert.ok((await names()).includes('영업부')); assert.ok(keep);
  });

  test('⑤ 보관한 부서·팀: 목록에 보이고 되살리기 · 위 단위가 보관 중이면 위 단위부터 · 보관한 것도 삭제', async () => {
    const [hq] = await sql`select id from teams where kind = 'hq'`;
    const d = await mk({ name: '보관 부서', kind: 'dept', parentId: hq.id });
    const t = await mk({ name: '보관 팀', parentId: d });
    await ctx.owner.ok('PATCH', `/api/teams/${t}`, { archived: true });
    await ctx.owner.ok('PATCH', `/api/teams/${d}`, { archived: true });
    const { teams } = await ctx.owner.ok('GET', '/api/teams/archived');
    const by = Object.fromEntries(teams.map((x) => [x.name, x]));
    assert.ok(by['보관 부서'] && by['보관 팀'], JSON.stringify(teams));
    assert.equal(by['보관 팀'].parent_archived, true); assert.ok(by['보관 팀'].archived_at, '보관한 날');
    assert.equal((await ctx.staffA.client.req('GET', '/api/teams/archived')).status, 404, '관리 권한 없는 사람은 못 봄(숨김 404)');
    const r = await ctx.owner.req('PATCH', `/api/teams/${t}`, { archived: false });
    assert.equal(r.status, 400); assert.match(JSON.stringify(r.body), /위 단위\('보관 부서'\)가 보관 중/);
    await ctx.owner.ok('PATCH', `/api/teams/${d}`, { archived: false });
    await ctx.owner.ok('PATCH', `/api/teams/${t}`, { archived: false });
    assert.ok((await names()).includes('보관 팀'), '되살림');
    const [au] = await sql`select action from audit_logs where target_id = ${t} order by id desc limit 1`;
    assert.equal(au.action, 'team.restore');
    await ctx.owner.ok('PATCH', `/api/teams/${t}`, { archived: true });
    assert.equal((await del(t)).status, 200, '보관한 빈 팀도 삭제');
    assert.ok(!(await ctx.owner.ok('GET', '/api/teams/archived')).teams.some((x) => x.id === t));
  });
});
