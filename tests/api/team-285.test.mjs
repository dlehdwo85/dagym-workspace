// #285(대표 12/10 '문의 들어왔던 걸 완료하지 않았는데 갑자기 안 보임' · '완료에서 공동 업무는 보이지 않음'):
// (가) 시스템이 만드는 업무(검토·반복 다음 회차 등)에도 부서·팀 기본값 (다) 팀 없는 내 업무는 내 팀 칩에서도 보임 — 목록·칩 건수·완료 달 목록이 같은 규칙
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, bootstrap, resetDb, startServer, testDb, seoulToday } from '../helpers.mjs';

let srv, ctx, sql;
const P = {};
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  P.hq = (await ctx.owner.ok('POST', '/api/teams', { name: '본사', members: [{ userId: ctx.ownerId, lead: true }] })).id;
  P.ops = (await ctx.owner.ok('POST', '/api/teams', { name: '운영팀', parentId: P.hq, isolated: false, members: [{ userId: ctx.staffA.id, lead: true }] })).id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const mk = async (c, b) => { const t = await c.ok('POST', '/api/tasks', { approvalRequired: false, orgUnitId: ctx.hq, ...b }); return t.id ?? t.task?.id; };
const titles = async (c, q) => (await c.ok('GET', `/api/tasks?limit=200${q}`)).tasks.map((t) => t.title).filter((t) => t.startsWith('T285')).sort();

describe('#285 팀 없는 업무', () => {
  test('(다) 팀 없는 업무 중 내가 담당·공동 담당·요청한 것은 내 팀 칩에서도 보이고, 칩 건수도 같은 규칙 · 남의 팀 없는 업무는 안 보임', async () => {
    const insert = async (title, assignee, requester) => (await sql`insert into tasks (org_unit_id, title, assignee_id, created_by, requested_by, sort_order, approval_required)
      values (${ctx.hq}, ${title}, ${assignee}, ${requester}, ${requester}, 0, false) returning id`)[0].id;
    await insert('T285 문의(팀 없음, 대표 담당)', ctx.ownerId, ctx.ownerId);
    await insert('T285 요청만(팀 없음)', ctx.staffB.id, ctx.ownerId);
    const co = await insert('T285 공동 담당(팀 없음)', ctx.staffB.id, ctx.staffB.id);
    await sql`insert into task_assignees (task_id, user_id, added_by) values (${co}, ${ctx.ownerId}, ${ctx.staffB.id})`;
    await insert('T285 남의 업무(팀 없음)', ctx.staffB.id, ctx.staffB.id);
    await mk(ctx.owner, { title: 'T285 본사 업무', teamId: P.hq });

    const inHq = ['T285 공동 담당(팀 없음)', 'T285 문의(팀 없음, 대표 담당)', 'T285 본사 업무', 'T285 요청만(팀 없음)'];
    assert.deepEqual(await titles(ctx.owner, `&teamId=${P.hq}`), inHq);
    assert.ok((await titles(ctx.owner, '')).includes('T285 남의 업무(팀 없음)'), '대표는 전체에서는 봄(칩 없이)');
    // 칩 건수 = 목록 건수(내 업무·요청한 업무)
    const cnt = (await ctx.owner.ok('GET', `/api/tasks/counts?teamId=${P.hq}`)).counts;
    for (const v of ['my', 'requested']) {
      const n = (await ctx.owner.ok('GET', `/api/tasks?limit=200&view=${v}&teamId=${P.hq}`)).tasks.length;
      assert.equal(cnt[v], n, `${v} 칩 건수 ${JSON.stringify(cnt)} = 목록 ${n}`);
    }
    assert.ok((await ctx.owner.ok('GET', `/api/tasks?limit=200&view=my&teamId=${P.hq}`)).tasks.some((t) => t.title === 'T285 문의(팀 없음, 대표 담당)'), '내 업무 + 본사 칩에 팀 없는 문의');
    // 다른 팀 칩(운영팀)에서는 대표의 팀 없는 업무가 안 섞임(대표는 운영팀 사람이 아님)
    assert.deepEqual(await titles(ctx.owner, `&teamId=${P.ops}`), []);
  });

  test('(가) [검토] 업무 = 검토하는 사람의 주 소속 팀 · 원 업무는 담당자 팀', async () => {
    const id = await mk(ctx.owner, { title: 'T285 검토 받을 업무', assigneeId: ctx.staffA.id });
    const [o] = await sql`select team_id from tasks where id = ${id}`;
    assert.equal(o.team_id, P.ops, '남에게 준 업무는 담당자 주 소속(#219)');
    await ctx.staffA.client.ok('PATCH', `/api/tasks/${id}`, { status: 'review' });
    const [rv] = await sql`select assignee_id, team_id from tasks where review_of = ${id} and deleted_at is null`;
    assert.equal(rv.assignee_id, ctx.ownerId);
    assert.equal(rv.team_id, P.hq, '[검토] 업무는 대표 팀(본사) — 대표의 본사 칩에서 보임');
    assert.ok((await ctx.owner.ok('GET', `/api/tasks?limit=200&teamId=${P.hq}`)).tasks.some((t) => t.title === '[검토] T285 검토 받을 업무'), '본사 칩 목록에 [검토] 업무');
  });

  test('(가) 반복 업무 다음 회차도 같은 팀·공간', async () => {
    const today = seoulToday();
    const id = await mk(ctx.owner, { title: 'T285 매주 점검', teamId: P.ops, assigneeId: ctx.staffA.id, dueDate: addDays(today, 1), recurrenceRule: 'FREQ=WEEKLY' });
    await ctx.staffA.client.ok('PATCH', `/api/tasks/${id}`, { status: 'done' });
    const [n] = await sql`select team_id, space from tasks where recurrence_source_id = ${id} and deleted_at is null`;
    assert.ok(n, '다음 회차 생김');
    assert.equal(n.team_id, P.ops);
  });

  test('(가) 소속이 없는 사람에게 가는 시스템 업무는 예전처럼 팀 없음', async () => {
    const id = await mk(ctx.staffB.client, { orgUnitId: ctx.siteB, title: 'T285 소속 없는 사람 검토', assigneeId: ctx.staffB.id, requestedById: ctx.managerA.id });
    await ctx.staffB.client.ok('PATCH', `/api/tasks/${id}`, { status: 'review' });
    const [rv] = await sql`select team_id from tasks where review_of = ${id} and deleted_at is null`;
    assert.ok(rv);
    assert.equal(rv.team_id, null);
  });
});
