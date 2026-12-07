// #244 급한 확인(데스크톱 12/08 04:15): 공개 방식 '자기 부서·팀만'일 때 자료실 '회사 공통 › 업무 첨부'(업무에 붙인 파일)는
// 그 업무를 볼 수 있는 사람에게만 보이는가 — 목록·검색어·폴더 열기·뿌리 숫자·주소 직접 열기·내려받기 모두. (AI 비서 자료 찾기는 같은 목록 함수 listLibrary)
// 계정: 위 부서장(운영부 장) · 같은 팀 직원(운영팀) · 옆 부서 본사 직원(마케팅부) · 현장 직원 — 본사·현장이 있는 회사(조직 여러 개)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, Client, BASE } from '../helpers.mjs';

let srv, ctx, sql, P, Q, R;
const invite = async (owner, key, email, name, role, unit) => {
  const inv = await owner.ok('POST', '/api/admin/users', { email, name, role, orgUnitIds: [unit] });
  const c = new Client(key);
  await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: `${key}-pass-1234`, ai: true });
  return { client: c, id: (await c.ok('GET', '/api/auth/me')).user.id };
};
const mk = async (c, b) => { const t = await c.ok('POST', '/api/tasks', { approvalRequired: false, ...b }); return t.id ?? t.task?.id; };
const upload = async (c, taskId, name) => {
  const init = await c.ok('POST', '/api/attachments', { taskId, kind: 'file', fileName: name, mimeType: 'application/pdf', size: 12 });
  await fetch(BASE + init.upload.url, { method: 'PUT', headers: init.upload.headers, body: Buffer.from('%PDF-1.4 abc') });
  return (await c.ok('POST', `/api/attachments/${init.id}/complete`, {})).libraryId;
};
const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit' }).format(new Date());

before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  P = await invite(ctx.owner, 'p244', 'p244@dagym.test', '운영직원', 'staff', ctx.hq);
  Q = await invite(ctx.owner, 'q244', 'q244@dagym.test', '마케팅직원', 'staff', ctx.hq);
  R = await invite(ctx.owner, 'r244', 'r244@dagym.test', '운영부장', 'staff', ctx.hq);
  await ctx.owner.ok('PUT', '/api/org/share-mode', { mode: 'own' });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe("#244 '자기 부서·팀만' — 업무 첨부는 그 업무를 볼 수 있는 사람만", () => {
  const T = {}, F = {};
  test('준비: 운영부 › 운영팀 · 마케팅부, 팀 업무·현장 업무에 파일 첨부', async () => {
    T.ops = (await ctx.owner.ok('POST', '/api/teams', { name: '운영부', kind: 'dept', members: [{ userId: R.id, lead: true }] })).id;
    T.opsTeam = (await ctx.owner.ok('POST', '/api/teams', { name: '운영팀', kind: 'team', parentId: T.ops, members: [{ userId: P.id, lead: true }] })).id; // 구성원이 있으면 팀장 1명 필수
    T.mkt = (await ctx.owner.ok('POST', '/api/teams', { name: '마케팅부', kind: 'dept', members: [{ userId: Q.id, lead: true }] })).id; // 옆 부서의 장이어도 못 봄
    T.task = await mk(ctx.owner, { title: '운영팀 정산244 점검', orgUnitId: ctx.hq, teamId: T.opsTeam, assigneeId: P.id });
    T.site = await mk(ctx.owner, { title: '강남 현장244 점검', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id });
    F.team = await upload(P.client, T.task, '운영팀 정산244 내역.pdf');
    F.site = await upload(ctx.staffA.client, T.site, '강남 현장244 사진대장.pdf');
    const rows = await sql`select folder, scope, task_id from library_files where id = any(${[F.team, F.site]}::uuid[])`;
    assert.ok(rows.every((r) => r.folder === `업무 첨부/${month}` && r.scope === 'company' && r.task_id), '회사 공통 › 업무 첨부/연-월');
  });

  /** 자료실 어디에서든 보이는지 — 검색어·폴더 열기·전체 목록·뿌리 숫자·상세·내려받기 */
  const sees = async (c, fileId, word) => {
    const byQ = (await c.ok('GET', `/api/library?q=${encodeURIComponent(word)}`)).files.some((f) => f.id === fileId);
    const byFolder = (await c.ok('GET', `/api/library?folder=${encodeURIComponent(`업무 첨부/${month}`)}`)).files.some((f) => f.id === fileId);
    const byAll = (await c.ok('GET', '/api/library?space=all&limit=500')).files.some((f) => f.id === fileId);
    const detail = (await c.req('GET', `/api/library/${fileId}`)).status;
    const dl = (await c.req('GET', `/api/library/${fileId}/download?json=1`)).status;
    return { byQ, byFolder, byAll, detail, dl };
  };
  const hidden = { byQ: false, byFolder: false, byAll: false, detail: 404, dl: 404 };
  const shown = { byQ: true, byFolder: true, byAll: true, detail: 200, dl: 200 };

  test('옆 부서(마케팅부) 본사 사람(그 부서의 장): 운영팀 업무를 못 봄 → 그 첨부도 자료실 어디에서도 안 보임(존재도 404)', async () => {
    assert.equal((await Q.client.req('GET', `/api/tasks/${T.task}`)).status, 404, '업무 자체가 안 보임');
    assert.deepEqual(await sees(Q.client, F.team, '정산244'), hidden);
  });
  test('현장 직원: 본사 운영팀 업무 첨부 안 보임 · 자기 업무 첨부는 보임', async () => {
    assert.deepEqual(await sees(ctx.staffA.client, F.team, '정산244'), hidden);
    assert.deepEqual(await sees(ctx.staffA.client, F.site, '현장244'), shown);
  });
  test('같은 팀 직원·위 부서장(운영부 장)·대표는 보임 — 위 → 아래는 지금대로', async () => {
    for (const c of [P.client, R.client, ctx.owner]) {
      assert.equal((await c.req('GET', `/api/tasks/${T.task}`)).status, 200);
      assert.deepEqual(await sees(c, F.team, '정산244'), shown);
    }
  });
  test('모든 계정 × 모든 첨부: 자료실에서 보이는지 = 그 업무를 볼 수 있는지(한 칸도 어긋나지 않음)', async () => {
    const who = { 운영팀장: P.client, 마케팅부장: Q.client, 운영부장: R.client, 현장직원A: ctx.staffA.client, 현장직원B: ctx.staffB.client, 현장관리자A: ctx.managerA.client, 대표: ctx.owner };
    const files = [[F.team, T.task, '정산244'], [F.site, T.site, '현장244']];
    const table = {};
    for (const [name, c] of Object.entries(who)) for (const [fid, tid, word] of files) {
      const task = (await c.req('GET', `/api/tasks/${tid}`)).status === 200;
      const s = await sees(c, fid, word);
      table[`${name}·${word}`] = { task, lib: s.byQ };
      assert.deepEqual(s, task ? shown : hidden, `${name} ${word}: 업무 ${task ? '보임' : '안 보임'}인데 자료실은 다름`);
    }
    console.log('#244 보이는 표', JSON.stringify(table));
  });
  test("뿌리 '회사 공통' 숫자도 볼 수 있는 것만 셈", async () => {
    const n = async (c) => (await c.ok('GET', '/api/library?roots=1')).roots.find((r) => r.key === 'company').n;
    const seen = async (c) => (await Promise.all([T.task, T.site].map(async (t) => (await c.req('GET', `/api/tasks/${t}`)).status === 200))).filter(Boolean).length;
    for (const c of [P.client, Q.client, ctx.staffB.client, ctx.owner]) assert.equal(await n(c), await seen(c), '회사 공통 숫자 = 볼 수 있는 업무의 첨부 수');
  });
});
