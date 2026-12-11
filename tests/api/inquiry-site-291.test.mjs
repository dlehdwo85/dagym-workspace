// #291 (대표 12/11) "문의가 회사별로 들어오는 부서를 별도로 설정할 수 있어야" — 문의 배정 = [사이트 + 유형] → [공통 + 유형] → 본사 → 담당자 주 소속.
// 웹사이트 문의·대표번호 전화 문의 같은 규칙.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, BASE, ensureTls } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, ctx, sql;
before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

describe('#291 문의 배정 사이트별 × 유형별', () => {
  const tokens = {};
  let hq, teamA, teamB, teamC;
  const send = (site, body) => fetch(`${BASE}/api/integrations/inquiries`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens[site]}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const task = async (id) => (await sql`select team_id, assignee_id from tasks where id = ${id}`)[0];
  const phone = (site, inquiryType, organization) => ctx.staffA.client.ok('POST', '/api/inquiries/phone', { site, inquiryType, organization, message: '전화 문의 내용' });
  const put = (body) => ctx.owner.ok('PUT', '/api/platform/inquiries/assignees', body);
  before(async () => {
    for (const s of ['dagym', 'hilink']) tokens[s] = (await ctx.owner.ok('POST', '/api/platform/inquiries/tokens', { site: s })).token;
    hq = (await ctx.owner.ok('POST', '/api/teams', { name: '본사', kind: 'hq', members: [] })).id;
    teamA = (await ctx.owner.ok('POST', '/api/teams', { name: '다짐영업', kind: 'dept', parentId: hq, members: [{ userId: ctx.staffA.id, lead: true }] })).id;
    teamB = (await ctx.owner.ok('POST', '/api/teams', { name: '하이링크영업', kind: 'dept', parentId: hq, members: [{ userId: ctx.staffB.id, lead: true }] })).id;
    teamC = (await ctx.owner.ok('POST', '/api/teams', { name: '공통팀', kind: 'dept', parentId: hq, members: [] })).id;
  });

  test('바꾸기 전: 사이트 설정이 없으면 지금처럼 공통(본사)', async () => {
    const r = await send('hilink', { lead_id: 'T291-0', inquiry_type: '기타', organization: '시험단지0' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await task(r.body.taskId)).team_id, hq);
    const adm = await ctx.owner.ok('GET', '/api/platform/inquiries');
    assert.deepEqual(adm.sites.map((x) => x.key), ['dagym', 'hilink']);
    assert.deepEqual(adm.siteAssignees, { dagym: {}, hilink: {} });
  });

  test('다짐/기타 → A팀·A직원, 하이링크/기타 → B팀·B직원 (웹·전화 모두)', async () => {
    await put({ site: 'dagym', assignees: { 기타: [ctx.staffA.id] }, teams: { 기타: teamA } });
    await put({ site: 'hilink', assignees: { 기타: [ctx.staffB.id] }, teams: { 기타: teamB } });
    const a = await send('dagym', { lead_id: 'T291-1', inquiry_type: '기타', organization: '시험단지1' });
    const b = await send('hilink', { lead_id: 'T291-2', inquiry_type: '기타', organization: '시험단지2' });
    assert.deepEqual(await task(a.body.taskId), { team_id: teamA, assignee_id: ctx.staffA.id });
    assert.deepEqual(await task(b.body.taskId), { team_id: teamB, assignee_id: ctx.staffB.id });
    const pa = await phone('dagym', '기타', '전화단지A');
    const pb = await phone('hilink', '기타', '전화단지B');
    assert.deepEqual(await task(pa.taskId), { team_id: teamA, assignee_id: ctx.staffA.id });
    assert.deepEqual(await task(pb.taskId), { team_id: teamB, assignee_id: ctx.staffB.id });
    const adm = await ctx.owner.ok('GET', '/api/platform/inquiries');
    assert.equal(adm.siteTeamIds.dagym['기타'], teamA);
    assert.deepEqual(adm.siteAssignees.hilink['기타'], [ctx.staffB.id]);
    assert.equal(adm.teamIds['기타'] ?? null, null, '공통 설정은 그대로');
  });

  test('공통 줄만 있는 유형 → 공통 팀·담당 (사이트 칸이 비면 칸마다 공통을 따름)', async () => {
    await put({ assignees: { 위탁운영: [ctx.staffB.id] }, teams: { 위탁운영: teamC } });
    const r = await send('dagym', { lead_id: 'T291-3', inquiry_type: '위탁운영', organization: '시험단지3' });
    assert.deepEqual(await task(r.body.taskId), { team_id: teamC, assignee_id: ctx.staffB.id });
    await put({ site: 'hilink', assignees: { 위탁운영: [ctx.staffA.id] } }); // 담당만 사이트별, 팀은 비움
    const p = await phone('hilink', '위탁운영', '전화단지C');
    assert.deepEqual(await task(p.taskId), { team_id: teamC, assignee_id: ctx.staffA.id });
  });

  test('사이트·공통 모두 팀이 없으면 본사, 본사도 없으면 담당자 주 소속 팀', async () => {
    const r = await send('hilink', { lead_id: 'T291-4', inquiry_type: 'HILINK 플랫폼', organization: '시험단지4' });
    assert.equal((await task(r.body.taskId)).team_id, hq);
    await put({ site: 'dagym', assignees: { 'HILINK 플랫폼': [ctx.staffB.id] } });
    await sql`update teams set archived = true where id = ${hq}`;
    try {
      const p = await phone('dagym', 'HILINK 플랫폼', '전화단지D');
      assert.deepEqual(await task(p.taskId), { team_id: teamB, assignee_id: ctx.staffB.id });
    } finally { await sql`update teams set archived = false where id = ${hq}`; }
  });

  test('사이트 값 검사 · 다른 회사 팀 400 · 일반 직원 404', async () => {
    assert.equal((await ctx.owner.req('PUT', '/api/platform/inquiries/assignees', { site: 'nope', assignees: {} })).status, 400);
    assert.equal((await ctx.owner.req('PUT', '/api/platform/inquiries/assignees', { site: 'dagym', assignees: {}, teams: { 기타: '00000000-0000-0000-0000-00000000abcd' } })).status, 400);
    assert.equal((await ctx.staffA.client.req('PUT', '/api/platform/inquiries/assignees', { site: 'dagym', assignees: {} })).status, 404);
    // 사이트 칸 비우기 = 공통 따름으로 되돌림
    await put({ site: 'dagym', assignees: { 기타: [] }, teams: { 기타: null } });
    const r = await send('dagym', { lead_id: 'T291-5', inquiry_type: '기타', organization: '시험단지5' });
    assert.equal((await task(r.body.taskId)).team_id, hq);
  });
});
