// #288 (대표 12/10) ① "기존 파일명 그대로 정리되길 희망합니다" — AI 정리는 제목을 바꾸지 않음(회사 설정 '자동 제목 짓기' 기본 꺼짐),
//   AI 가 지은 이름은 설명 앞에 붙어 검색에 걸림 · 고른 자료 제목을 파일 이름으로 되돌리기
// ② "영업에서 넘어온 업무 문의 사항들은 본사로 배정" — 문의 업무 부서·팀 = 유형별로 고른 팀 → 본사 → 담당자 주 소속
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, BASE, FAKE, ensureTls } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, ctx, sql;
before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const organized = (title) => ({ content: [{ type: 'text', text: JSON.stringify({ folder: '', tags: ['고지서'], title, summary: '12월 관리비 고지서', confidence: 0.9, security: 'internal' }) }], stop_reason: 'end_turn' });
async function up(c, name) {
  const init = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 4, folder: '' });
  await fetch(BASE + init.upload.url, { method: 'PUT', headers: init.upload.headers, body: Buffer.from('abcd') });
  await c.ok('POST', `/api/library/${init.id}/complete`, {});
  return init.id;
}
const row = async (id) => (await sql`select title, description from library_files where id = ${id}`)[0];

describe('#288 ① 자료실 제목 = 올린 파일 이름', () => {
  test('기본(꺼짐): AI 가 이름을 지어도 제목은 파일 이름 · AI 이름은 설명에 → 검색에 걸림', async () => {
    assert.deepEqual(await ctx.owner.ok('GET', '/api/library/auto-title'), { on: false, canEdit: true });
    await queue([organized('2025년 12월 아파트 관리비 납부 고지서')]);
    const id = await up(ctx.owner, '고지서_2512.pdf');
    const r = await row(id);
    assert.equal(r.title, '고지서_2512', '제목은 파일 이름(확장자 뺌) 그대로');
    assert.match(r.description ?? '', /^2025년 12월 아파트 관리비 납부 고지서 — 12월 관리비 고지서/, 'AI 이름은 설명 앞에');
    const s = await ctx.owner.ok('GET', `/api/library?q=${encodeURIComponent('아파트 관리비')}`);
    assert.ok(s.files.some((f) => f.id === id), 'AI 이름으로도 찾힘');
  });

  test('회사 설정을 켜면 예전처럼 AI 이름으로 · 직원은 못 바꿈 403 · 감사 기록', async () => {
    assert.equal((await ctx.staffA.client.req('PUT', '/api/library/auto-title', { on: true })).status, 403);
    assert.equal((await ctx.staffA.client.ok('GET', '/api/library/auto-title')).canEdit, false);
    await ctx.owner.ok('PUT', '/api/library/auto-title', { on: true });
    const [al] = await sql`select detail from audit_logs where action = 'library.auto_title' order by id desc limit 1`;
    assert.deepEqual(al.detail, { on: true });
    await queue([organized('관리비 고지서(1월)')]);
    const id = await up(ctx.owner, 'IMG_0001.txt');
    assert.equal((await row(id)).title, '관리비 고지서(1월)');
    // 되돌리기: 고른 자료 제목 → 파일 이름 · 이미 같은 것은 건너뜀 · 남의 내 파일은 권한 없음
    const mineB = await ctx.staffB.client.ok('POST', '/api/library', { fileName: '박직원 메모.txt', mimeType: 'text/plain', size: 4, folder: '', scope: 'mine' });
    await sql`update library_files set title = 'AI가 바꾼 이름' where id = ${mineB.id}`;
    const same = await up(ctx.owner, '그대로.txt');
    await sql`update library_files set title = '그대로' where id = ${same}`;
    const r = await ctx.owner.ok('POST', '/api/library/reset-titles', { ids: [id, same, mineB.id] });
    assert.deepEqual(r, { reset: 1, same: 1, denied: 1 });
    assert.equal((await row(id)).title, 'IMG_0001');
    assert.equal((await row(mineB.id)).title, 'AI가 바꾼 이름', '남의 내 파일은 그대로');
    await ctx.owner.ok('PUT', '/api/library/auto-title', { on: false });
  });
});

describe('#288 ② 문의 업무 → 본사 팀', () => {
  let token, hq, ops;
  const send = (body) => fetch(`${BASE}/api/integrations/inquiries`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const teamOf = async (taskId) => (await sql`select team_id from tasks where id = ${taskId}`)[0].team_id;
  before(async () => {
    token = (await ctx.owner.ok('POST', '/api/platform/inquiries/tokens', { site: 'dagym' })).token;
    hq = (await ctx.owner.ok('POST', '/api/teams', { name: '본사', kind: 'hq', members: [] })).id;
    ops = (await ctx.owner.ok('POST', '/api/teams', { name: '영업부', kind: 'dept', parentId: hq, members: [{ userId: ctx.staffA.id, lead: true }] })).id;
  });

  test('기본: 담당자 소속과 상관없이 본사 팀으로', async () => {
    await ctx.owner.ok('PUT', '/api/platform/inquiries/assignees', { assignees: { 위탁운영: [ctx.staffA.id] } });
    const r = await send({ lead_id: 'T288-1', inquiry_type: '위탁운영', organization: '시험단지' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await teamOf(r.body.taskId), hq);
  });

  test('유형별 배정 부서·팀을 고르면 그 팀 · 다른 회사 팀 400 · 목록에 팀 보임', async () => {
    assert.equal((await ctx.owner.req('PUT', '/api/platform/inquiries/assignees', { assignees: {}, teams: { 위탁운영: '00000000-0000-0000-0000-00000000abcd' } })).status, 400);
    await ctx.owner.ok('PUT', '/api/platform/inquiries/assignees', { assignees: { 위탁운영: [ctx.staffA.id] }, teams: { 위탁운영: ops } });
    const adm = await ctx.owner.ok('GET', '/api/platform/inquiries');
    assert.equal(adm.teamIds['위탁운영'], ops);
    assert.ok(adm.teams.some((t) => t.id === hq && t.kind === 'hq'));
    const r = await send({ lead_id: 'T288-2', inquiry_type: '위탁운영', organization: '시험단지2' });
    assert.equal(await teamOf(r.body.taskId), ops);
    // 담당자만 다시 저장해도(teams 없이) 고른 팀은 그대로
    await ctx.owner.ok('PUT', '/api/platform/inquiries/assignees', { assignees: { 위탁운영: [ctx.staffA.id] } });
    assert.equal((await ctx.owner.ok('GET', '/api/platform/inquiries')).teamIds['위탁운영'], ops);
  });
});
