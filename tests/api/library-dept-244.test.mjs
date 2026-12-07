// #244 급한 확인(데스크톱 12/08 04:15): 공개 방식 '자기 부서·팀만'일 때 자료실 '회사 공통 › 업무 첨부'(업무에 붙인 파일)는
// 그 업무를 볼 수 있는 사람에게만 보이는가 — 목록·검색어·폴더 열기·뿌리 숫자·주소 직접 열기·내려받기 모두. (AI 비서 자료 찾기는 같은 목록 함수 listLibrary)
// 계정: 위 부서장(운영부 장) · 같은 팀 직원(운영팀) · 옆 부서 본사 직원(마케팅부) · 현장 직원 — 본사·현장이 있는 회사(조직 여러 개)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, Client, BASE, FAKE } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, ctx, sql, P, Q, R;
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
  await resetDb(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  P = await invite(ctx.owner, 'p244', 'p244@dagym.test', '운영직원', 'staff', ctx.hq);
  Q = await invite(ctx.owner, 'q244', 'q244@dagym.test', '마케팅직원', 'staff', ctx.hq);
  R = await invite(ctx.owner, 'r244', 'r244@dagym.test', '운영부장', 'staff', ctx.hq);
  await ctx.owner.ok('PUT', '/api/org/share-mode', { mode: 'own' });
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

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
    const rows = Object.fromEntries((await sql`select id, folder, scope, team_id, task_id from library_files where id = any(${[F.team, F.site]}::uuid[])`).map((r) => [r.id, r]));
    assert.ok(Object.values(rows).every((r) => r.folder === `업무 첨부/${month}` && r.task_id), '업무 첨부/연-월');
    // #244 D 11번: 새 업무 첨부는 그 업무의 부서·팀 자료실로 · 부서·팀 없는 업무(현장 업무)는 회사 전체
    assert.deepEqual([rows[F.team].scope, rows[F.team].team_id], ['team', T.opsTeam], '운영팀 업무 첨부 → 운영팀 자료실');
    assert.deepEqual([rows[F.site].scope, rows[F.site].team_id], ['company', null], '부서 없는 업무 첨부 → 회사 전체');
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
  test("뿌리 숫자('회사 전체'·운영팀)도 볼 수 있는 것만 셈", async () => {
    const roots = async (c) => (await c.ok('GET', '/api/library?roots=1&scope=company')).roots;
    const can = async (c, t) => (await c.req('GET', `/api/tasks/${t}`)).status === 200;
    for (const c of [P.client, Q.client, R.client, ctx.staffB.client, ctx.owner]) {
      const r = await roots(c);
      assert.equal(r.find((x) => x.key === 'company').n, (await can(c, T.site)) ? 1 : 0, '회사 전체 숫자 = 볼 수 있는 현장 업무 첨부 수');
      assert.equal(r.find((x) => x.key === `team:${T.opsTeam}`)?.n ?? 0, (await can(c, T.task)) ? 1 : 0, '운영팀 뿌리 숫자 = 볼 수 있는 운영팀 업무 첨부 수');
    }
  });
});

/**
 * #244 F(데스크톱 12/08): 상위·하위·옆 3계정 × 목록·검색·주소 직접·내려받기·AI 비서
 * 운영부(위 부서: 운영부장 R) › 운영2팀(아래 팀: 직원 S, 격리 아님) · 마케팅부(옆 부서: Q)
 * C 7번 위 → 아래 그대로 · 9번 옆은 못 봄 · 8번 '아래 부서·팀도 이 자료 보기'(기본 끔·대표·관리자만·변경 기록·보기만·기밀 제외·격리 제외)
 */
describe('#244 부서별 자료실: 위·아래·옆 보기 규칙', () => {
  const T = {}, F = {}; let S;
  const up = async (c, name, extra = {}) => {
    const r = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 4, folder: '', ...extra });
    await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body: Buffer.from('abcd') });
    await c.ok('POST', `/api/library/${r.id}/complete`);
    return r.id;
  };
  const names = (d) => d.files.map((f) => f.file_name).sort();
  /** AI 비서 자료 찾기·읽기 도구 결과에 그 자료가 나오는지(가짜 AI 서버 — 구조 시험) */
  const aiSees = async (c, fileId, query) => {
    const n0 = (await (await fetch(`${FAKE}/__state`)).json()).anthropic.length;
    await fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: [
      { content: [{ type: 'tool_use', id: 's1', name: 'search_library', input: { query } }], stop_reason: 'tool_use' },
      { content: [{ type: 'tool_use', id: 's2', name: 'read_library_file', input: { fileId } }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: '확인했습니다.' }], stop_reason: 'end_turn' }] }) });
    await c.ok('POST', '/api/ai/chat', { text: `${query} 찾아서 읽어줘` });
    const reqs = (await (await fetch(`${FAKE}/__state`)).json()).anthropic.slice(n0);
    const results = reqs.flatMap((x) => (Array.isArray(x.body.messages?.at(-1)?.content) ? x.body.messages.at(-1).content.filter((b) => b.type === 'tool_result') : []));
    const s1 = results.find((x) => x.tool_use_id === 's1'), s2 = results.find((x) => x.tool_use_id === 's2');
    assert.ok(s1 && s2, 'AI 도구 결과 둘 다 있음');
    return { find: JSON.stringify(s1).includes(fileId), read: !s2.is_error && !/자료가 없습니다/.test(JSON.stringify(s2.content)) };
  };
  /** 목록(그 뿌리)·검색(전체)·주소 직접(상세)·내려받기·AI */
  const sees = async (c, teamId, fileId, word) => {
    const list = await c.req('GET', `/api/library?roots=1&scope=team&teamId=${teamId}`);
    return {
      list: list.status === 200 && list.body.files.some((f) => f.id === fileId),
      search: (await c.ok('GET', `/api/library?roots=1&scope=company&q=${encodeURIComponent(word)}&all=1`)).files.some((f) => f.id === fileId),
      detail: (await c.req('GET', `/api/library/${fileId}`)).status,
      dl: (await c.req('GET', `/api/library/${fileId}/download?json=1`)).status,
      ai: await aiSees(c, fileId, word),
    };
  };
  const yes = { list: true, search: true, detail: 200, dl: 200, ai: { find: true, read: true } };
  const no = { list: false, search: false, detail: 404, dl: 404, ai: { find: false, read: false } };

  test('준비: 운영부 › 운영2팀(격리 아님) · 위·아래·기밀 자료', async () => {
    S = await invite(ctx.owner, 's244', 's244@dagym.test', '운영2팀직원', 'staff', ctx.hq);
    T.ops = (await sql`select id from teams where tenant = 'default' and name = '운영부'`)[0].id;
    T.mkt = (await sql`select id from teams where tenant = 'default' and name = '마케팅부'`)[0].id;
    T.ops2 = (await ctx.owner.ok('POST', '/api/teams', { name: '운영2팀', kind: 'team', parentId: T.ops, isolated: false, members: [{ userId: S.id, lead: true }] })).id;
    F.up = await up(R.client, '운영부 규정244.txt', { scope: 'team', teamId: T.ops });
    F.conf = await up(R.client, '운영부 인사244.txt', { scope: 'team', teamId: T.ops });
    await sql`update library_files set security = 'confidential' where id = ${F.conf}`;
    F.low = await up(S.client, '운영2팀 일지244.txt', { scope: 'team', teamId: T.ops2 });
    F.side = await up(Q.client, '마케팅부 계획244.txt', { scope: 'team', teamId: T.mkt });
    const [t] = await sql`select library_down_view from teams where id = ${T.ops}`;
    assert.equal(t.library_down_view, false, '#244 E: 새 설정은 기본 끔');
  });

  test('C 7번 위 → 아래(지금대로): 운영부장은 운영2팀 자료를 목록·검색·주소·내려받기·AI 로 봄', async () => {
    assert.deepEqual(await sees(R.client, T.ops2, F.low, '일지244'), yes);
  });
  test('기본(끔): 아래 → 위는 못 봄 — 운영2팀 직원에게 운영부 자료는 목록·검색·주소·내려받기·AI 어디에도 없음(존재도 404)', async () => {
    assert.deepEqual(await sees(S.client, T.ops, F.up, '규정244'), no);
    assert.ok(!(await S.client.ok('GET', '/api/library?roots=1')).roots.some((r) => r.key === `team:${T.ops}`), '뿌리 목록에도 없음');
  });
  test('C 9번 옆 부서: 마케팅부 ↔ 운영부·운영2팀 서로 못 봄', async () => {
    assert.deepEqual(await sees(Q.client, T.ops, F.up, '규정244'), no);
    assert.deepEqual(await sees(Q.client, T.ops2, F.low, '일지244'), no);
    assert.deepEqual(await sees(R.client, T.mkt, F.side, '계획244'), no);
    assert.deepEqual(await sees(S.client, T.mkt, F.side, '계획244'), no);
  });

  test("C 8번 '아래 부서·팀도 이 자료 보기': 대표·관리자만 · 격리 팀은 못 켬 · 변경 기록 남음", async () => {
    for (const c of [R.client, S.client, Q.client]) assert.equal((await c.req('PUT', '/api/library/down-view', { teamId: T.ops, on: true })).status, 403, '대표·관리자만');
    const iso = (await ctx.owner.ok('POST', '/api/teams', { name: '격리244', kind: 'team', parentId: T.mkt, isolated: true, members: [] })).id;
    assert.equal((await ctx.owner.req('PUT', '/api/library/down-view', { teamId: iso, on: true })).status, 400, '격리 팀은 켜지 않음');
    assert.equal((await ctx.owner.req('PUT', '/api/library/down-view', { teamId: '00000000-0000-4000-8000-00000000abcd', on: true })).status, 404);
    const r = await ctx.owner.ok('PUT', '/api/library/down-view', { teamId: T.ops, on: true });
    assert.deepEqual([r.on, r.changed], [true, true]); assert.ok(r.lowerPeople >= 2, '아래 부서·팀 사람 수(운영팀·운영2팀)');
    const [log] = await sql`select action, target_id, detail from audit_logs where action = 'library.down_view' order by created_at desc limit 1`;
    assert.equal(log?.target_id, T.ops); assert.equal(log?.detail?.on, true);
    assert.equal((await ctx.owner.ok('PUT', '/api/library/down-view', { teamId: T.ops, on: true })).changed, false, '같은 값은 바뀌지 않음');
  });
  test('켠 뒤: 아래 팀 직원은 운영부 자료를 보기만(고치기·지우기·옮기기 403) · 기밀 등급은 그대로 안 보임 · 옆 부서는 그대로 못 봄', async () => {
    assert.deepEqual(await sees(S.client, T.ops, F.up, '규정244'), yes);
    const root = (await S.client.ok('GET', '/api/library?roots=1')).roots.find((r) => r.key === `team:${T.ops}`);
    assert.ok(root, '뿌리 목록에 위 부서가 생김'); assert.deepEqual([root.viewOnly, root.write], [true, false]);
    assert.equal((await S.client.req('PATCH', `/api/library/${F.up}`, { title: '바꿈' })).status, 403, '고치기 안 됨');
    assert.equal((await S.client.req('DELETE', `/api/library/${F.up}`)).status, 403, '지우기 안 됨');
    assert.equal((await S.client.req('POST', '/api/library', { fileName: 'x.txt', size: 1, scope: 'team', teamId: T.ops })).status, 400, '올리기 안 됨');
    assert.equal((await sql`select title from library_files where id = ${F.up}`)[0].title, '운영부 규정244', '고치기 403 뒤 제목 그대로');
    assert.deepEqual(await sees(S.client, T.ops, F.conf, '인사244'), { ...no, detail: 404 }, '기밀 등급 자료는 아래 팀에 안 열림');
    assert.deepEqual(await sees(Q.client, T.ops, F.up, '규정244'), no, '옆 부서는 그대로');
    // 격리 팀(운영팀 — 팀 종류 기본 격리) 구성원은 켜도 넓어지지 않음
    const opsTeam = (await sql`select id, isolated from teams where tenant = 'default' and name = '운영팀'`)[0];
    if (opsTeam?.isolated) assert.deepEqual(await sees(P.client, T.ops, F.up, '규정244'), no, '격리 팀 구성원은 그대로');
  });
  test('끄면 다시 못 봄(끈 기록도 남음)', async () => {
    await ctx.owner.ok('PUT', '/api/library/down-view', { teamId: T.ops, on: false });
    assert.deepEqual(await sees(S.client, T.ops, F.up, '규정244'), no);
    assert.equal((await sql`select count(*)::int n from audit_logs where action = 'library.down_view' and target_id = ${T.ops}`)[0].n, 2);
  });

  test("B 5번 '아래 부서 자료 함께 보기'(sub=1): 위 부서 사람에게 아래 팀 자료까지 · 아래 팀 사람이 써도 넓어지지 않음", async () => {
    const plain = await R.client.ok('GET', `/api/library?roots=1&scope=team&teamId=${T.ops}`);
    assert.ok(!names(plain).includes('운영2팀 일지244.txt'), '기본은 그 뿌리 자료만');
    const withSub = await R.client.ok('GET', `/api/library?roots=1&scope=team&teamId=${T.ops}&sub=1`);
    assert.ok(names(withSub).includes('운영2팀 일지244.txt') && names(withSub).includes('운영부 규정244.txt'), '아래 팀 자료 함께');
    assert.ok(!names(withSub).includes('마케팅부 계획244.txt'), '옆 부서는 안 섞임');
    assert.equal((await S.client.req('GET', `/api/library?roots=1&scope=team&teamId=${T.ops}&sub=1`)).status, 404, '아래 팀 사람이 위 부서 뿌리를 sub=1 로 불러도 404');
    const own = await S.client.ok('GET', `/api/library?roots=1&scope=team&teamId=${T.ops2}&sub=1`);
    assert.deepEqual(names(own), ['운영2팀 일지244.txt']);
  });

  test('B 4번 기본 뿌리 = 내 부서 · 대표는 맨 위 부서 · 뿌리 순서: 부서 나무 → 회사 전체 → 내 파일', async () => {
    assert.equal((await S.client.ok('GET', '/api/library?roots=1')).root, `team:${T.ops2}`);
    assert.equal((await R.client.ok('GET', '/api/library?roots=1')).root, `team:${T.ops}`);
    const o = await ctx.owner.ok('GET', '/api/library?roots=1');
    assert.ok(o.root.startsWith('team:')); assert.equal(o.roots.find((r) => r.key === o.root).depth, 0);
    const keys = o.roots.map((r) => r.key);
    assert.deepEqual(keys.slice(-2), ['company', 'mine']); assert.ok(keys.slice(0, -2).every((k) => k.startsWith('team:')));
  });

  test('D 12번 옮기기 안(숫자만): 대표·관리자만 · 아무것도 바꾸지 않음', async () => {
    for (const c of [R.client, S.client]) assert.equal((await c.req('GET', '/api/library/attach-plan')).status, 403);
    // 예전 방식 첨부(회사 전체)를 하나 흉내 냄: 운영팀 업무 첨부를 회사 전체로 되돌려 둠
    const tsk = (await sql`select id from tasks where title = '운영팀 정산244 점검'`)[0].id;
    const fid = (await sql`select id from library_files where task_id = ${tsk}`)[0].id;
    await sql`update library_files set scope = 'company', team_id = null where id = ${fid}`;
    const before = await sql`select id, scope, team_id from library_files order by id`;
    const p = await ctx.owner.ok('GET', '/api/library/attach-plan');
    assert.ok(p.total >= 2); assert.ok(p.move.some((m) => m.name === '운영팀' && m.n >= 1), JSON.stringify(p));
    assert.ok(p.stay >= 1, '부서 없는 현장 업무 첨부는 그대로 남는 수');
    assert.equal(p.moveTotal + p.stay + p.gone, p.total);
    // #244 후속(데스크톱 12/08 나): 같은 숫자를 '업무 첨부' 폴더 + 다른 폴더로 옮겨진 것으로 나눔
    await sql`update library_files set folder = '견적244/정산' where id = ${fid}`;
    const q = await ctx.owner.ok('GET', '/api/library/attach-plan');
    assert.equal(q.inFolder + q.othersTotal, q.total, JSON.stringify(q));
    assert.ok(q.others.some((o) => o.folder === '견적244' && o.n === 1), '다른 폴더는 맨 위 폴더 이름으로 묶음');
    assert.equal(q.total, p.total, '나눠도 합은 같음');
    assert.deepEqual(await sql`select id, scope, team_id from library_files order by id`, before, '숫자만 — 바뀐 것 없음');
  });
});
