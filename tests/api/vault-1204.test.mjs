// #189 대표 12/04 확정 — 주요 자료 보관함(만든 사람만 + 한 명씩 초대, 대표·관리자도 자동 열람 없음)
// ① 만든 사람만 봄 · 대표·관리자·'기밀 자료' 권한자·다른 직원·다른 회사는 직접 열어도 404 — 대표·관리자 목록에는 이름·관리자·사람 수만(파일 이름 없음)
// ② 초대하면 봄 · 빼면 다시 404 · 볼 사람은 올리기·사람 관리 못 함
// ③ 자료실 목록·검색·조직 폴더·첨부 고르기(업무·메일·공지·마케팅)·AI 비서 찾기/읽기·AI 다시 분류·마케팅 사진 후보·자료실 주소 직접 열기 어디에도 없음(볼 사람이어도)
// ④ 내려받기를 막으면 볼 사람은 미리보기만 — 내려받기 응답 403(창 안 보기 형식이 아닌 파일은 inline 으로도 못 받음) · 관리자는 늘 내려받음
// ⑤ 열람 기록: 관리자·대표·관리자만 · 볼 사람이 아닌 대표·관리자에게는 파일 이름 없이 · 감사 기록에도 파일 이름 안 남김
// ⑥ 옮겨 넣기·꺼내기(관리자만, 내가 직접 올린 파일만) · 보관함 삭제 · 관리자가 떠난 보관함만 대표가 넘겨받음
// ⑦ 회사 영구 삭제(파기)에 보관함 표·파일 포함 (가짜 Anthropic 서버 — 실제 AI 연동 아님)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BASE, Client, FAKE, bootstrap, ensureTls, resetDb, startServer, testDb, tick } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

const UP = path.join(tmpdir(), 'workos-test', 'uploads');
const exists = (k) => access(path.join(UP, k)).then(() => true, () => false);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const SECRET_TITLE = '연봉 계약서 보관본';
let srv, fake, sql, ctx, adm, other, V, F1, F2, taskId;

const invite = async (key, name, role, unit) => {
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: `${key}@dagym.test`, name, role, orgUnitIds: [unit] });
  const c = new Client(key);
  await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: `${key}-pass-1234`, ai: true });
  return { client: c, id: (await c.ok('GET', '/api/auth/me')).user.id };
};
async function vup(c, vaultId, name, body, mime = 'text/plain') {
  const r = await c.ok('POST', `/api/library/vaults/${vaultId}/files`, { fileName: name, mimeType: mime, size: body.length });
  const put = await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body });
  assert.equal(put.status, 200);
  await c.ok('POST', `/api/library/vaults/${vaultId}/files/${r.id}/complete`, {});
  return r.id;
}
async function libUp(c, name, extra = {}) {
  const r = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 5, ...extra });
  await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body: Buffer.from('hello') });
  await c.ok('POST', `/api/library/${r.id}/complete`);
  return r.id;
}
const st = async (c, method, p, b) => (await c.req(method, p, b)).status;
/** 보관함으로 들어가는 모든 길 — 볼 사람이 아니면 전부 404 */
async function allNotFound(c, who, vaultId = V, fileId = F1) {
  const paths = [
    ['GET', `/api/library/vaults/${vaultId}`], ['GET', `/api/library/vaults/${vaultId}?q=${encodeURIComponent('연봉')}`],
    ['GET', `/api/library/vaults/${vaultId}/files/${fileId}/download?json=1`], ['GET', `/api/library/vaults/${vaultId}/files/${fileId}/download?inline=1&json=1`],
    ['GET', `/api/library/vaults/${vaultId}/files/${fileId}/preview`],
    ['PATCH', `/api/library/vaults/${vaultId}`, { name: '바꿔 보기' }], ['DELETE', `/api/library/vaults/${vaultId}`],
    ['POST', `/api/library/vaults/${vaultId}/members`, { userId: ctx.staffB.id }], ['DELETE', `/api/library/vaults/${vaultId}/members/${ctx.staffB.id}`],
    ['POST', `/api/library/vaults/${vaultId}/files`, { fileName: 'x.txt', mimeType: 'text/plain', size: 1 }],
    ['PATCH', `/api/library/vaults/${vaultId}/files/${fileId}`, { title: '바꿔 보기' }], ['DELETE', `/api/library/vaults/${vaultId}/files/${fileId}`],
    ['POST', `/api/library/vaults/${vaultId}/files/${fileId}/move-out`, {}], ['POST', `/api/library/vaults/${vaultId}/move-in`, { fileId: '00000000-0000-4000-8000-000000000000' }],
  ];
  for (const [m, p, b] of paths) assert.equal(await st(c, m, p, b), 404, `${who}: ${m} ${p}`);
}

before(async () => {
  await resetDb(); await ensureTls();
  fake = await startFakeGoogle(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  adm = await invite('vaultadm', '오관리', 'admin', ctx.hq);
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true }); // 마케팅 자료 고르기·사진 후보까지 보려고
  // 다른 회사(가입)
  const c = new Client('ceo@vault-1204.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@vault-1204.test', password: 'signup-pass-1234', name: '남대표', mode: 'team', company: '보관다른회사', industry: '기타', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  const me = await c.ok('GET', '/api/auth/me');
  other = { c, id: me.user.id, tenant: me.user.tenant };
  await sql`update tenants set signup_status = 'approved' where id = ${other.tenant}`;
  taskId = (await ctx.owner.ok('POST', '/api/tasks', { title: '보관함 시험 업무', assigneeId: ctx.ownerId, orgUnitId: ctx.siteA, approvalRequired: false })).id;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

describe('#189 주요 자료 보관함', () => {
  test('① 만든 사람만 봄 — 대표·관리자·기밀 자료 권한자·다른 직원·다른 회사는 직접 열어도 404, 대표·관리자 목록에는 이름·관리자·사람 수만', async () => {
    const A = ctx.staffA.client;
    V = (await A.ok('POST', '/api/library/vaults', { name: '인사 기록 보관함' })).id;
    F1 = await vup(A, V, `${SECRET_TITLE}.txt`, Buffer.from('salary 연봉표 본문 4,200만원'));
    F2 = await vup(A, V, '현장 사진.png', PNG, 'image/png');
    const mine = await A.ok('GET', '/api/library/vaults');
    const row = mine.vaults.find((v) => v.id === V);
    assert.ok(row && row.manager === true && row.files === 2 && row.people === 1 && row.allow_download === true, JSON.stringify(row));
    const d = await A.ok('GET', `/api/library/vaults/${V}`);
    assert.deepEqual(d.files.map((f) => f.title).sort(), [SECRET_TITLE, '현장 사진'].sort());
    assert.deepEqual(d.members.map((m) => [m.id, m.manager]), [[ctx.staffA.id, true]], '처음에는 관리자(만든 사람) 혼자');
    // 기밀 자료 권한(편집까지) 준 현장 관리자
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'confidential', userId: ctx.managerA.id, level: 'edit' });
    for (const [who, c] of [['대표', ctx.owner], ['관리자', adm.client], ['기밀 자료 권한자', ctx.managerA.client], ['다른 직원', ctx.staffB.client], ['다른 회사 대표', other.c]]) await allNotFound(c, who);
    // 대표·관리자: '내용을 볼 수 없는 보관함' 줄 — 이름·관리자·사람 수(파일 수·파일 이름 없음)
    for (const c of [ctx.owner, adm.client]) {
      const l = await c.ok('GET', '/api/library/vaults');
      assert.equal(l.vaults.some((v) => v.id === V), false, '내용 목록에는 없음');
      const lk = l.locked.find((v) => v.id === V);
      assert.deepEqual(Object.keys(lk).sort(), ['can_takeover', 'id', 'manager_gone', 'manager_name', 'name', 'people']);
      assert.deepEqual([lk.name, lk.manager_name, lk.people, lk.manager_gone, lk.can_takeover], ['인사 기록 보관함', '이직원', 1, false, false]);
      assert.ok(!JSON.stringify(l).includes(SECRET_TITLE) && !JSON.stringify(l).includes(F1), '파일 이름·번호 없음');
      assert.equal((await c.ok('GET', `/api/library/vaults/${V}/log`)).inside, false, '열람 기록은 봄(파일 이름 없이)');
    }
    // 그 밖의 사람: 있다는 것도 모름
    for (const c of [ctx.managerA.client, ctx.staffB.client, other.c]) {
      const l = await c.ok('GET', '/api/library/vaults');
      assert.ok(!l.vaults.some((v) => v.id === V) && !l.locked.some((v) => v.id === V), '목록에 없음');
      assert.equal(await st(c, 'GET', `/api/library/vaults/${V}/log`), 404);
      assert.equal(await st(c, 'POST', `/api/library/vaults/${V}/takeover`, {}), 404);
    }
    assert.equal(await st(ctx.owner, 'POST', `/api/library/vaults/${V}/takeover`, {}), 403, '관리자가 일하는 동안에는 대표도 못 넘겨받음');
    assert.equal(await st(ctx.owner, 'GET', `/api/library/vaults/${V}`), 404, '넘겨받기 실패 뒤에도 그대로 404');
  });

  test('② 초대하면 봄 · 빼면 다시 404 · 대표도 초대돼야 봄 · 볼 사람은 올리기·사람 관리·지우기 못 함', async () => {
    const A = ctx.staffA.client, B = ctx.staffB.client;
    await A.ok('POST', `/api/library/vaults/${V}/members`, { userId: ctx.staffB.id });
    const d = await B.ok('GET', `/api/library/vaults/${V}`);
    assert.equal(d.vault.manager, false); assert.equal(d.files.length, 2);
    assert.match((await B.ok('GET', `/api/library/vaults/${V}/files/${F1}/preview`)).text, /salary/);
    assert.ok((await B.ok('GET', `/api/library/vaults/${V}/files/${F1}/download?json=1`)).url, '기본은 내려받기 허용');
    assert.ok((await B.ok('GET', '/api/library/vaults')).vaults.some((v) => v.id === V && v.manager === false));
    // 볼 사람은 관리 못 함
    for (const [m, p, b] of [['POST', `/api/library/vaults/${V}/files`, { fileName: 'x.txt', mimeType: 'text/plain', size: 1 }], ['POST', `/api/library/vaults/${V}/members`, { userId: ctx.managerA.id }],
      ['DELETE', `/api/library/vaults/${V}/members/${ctx.staffA.id}`], ['PATCH', `/api/library/vaults/${V}`, { allowDownload: false }], ['DELETE', `/api/library/vaults/${V}`],
      ['PATCH', `/api/library/vaults/${V}/files/${F1}`, { title: 'x' }], ['DELETE', `/api/library/vaults/${V}/files/${F1}`], ['POST', `/api/library/vaults/${V}/files/${F1}/move-out`, {}]]) {
      assert.equal(await st(B, m, p, b), 403, `볼 사람: ${m} ${p}`);
    }
    assert.equal(await st(B, 'GET', `/api/library/vaults/${V}/log`), 404, '볼 사람(관리자 아님)은 열람 기록 없음');
    // 대표를 넣으면 봄 → 빼면 다시 404
    await A.ok('POST', `/api/library/vaults/${V}/members`, { userId: ctx.ownerId });
    assert.equal((await ctx.owner.ok('GET', `/api/library/vaults/${V}`)).files.length, 2);
    const ol = await ctx.owner.ok('GET', '/api/library/vaults');
    assert.ok(ol.vaults.some((v) => v.id === V) && !ol.locked.some((v) => v.id === V));
    await A.ok('DELETE', `/api/library/vaults/${V}/members/${ctx.ownerId}`);
    await allNotFound(ctx.owner, '뺀 뒤 대표');
    assert.ok((await ctx.owner.ok('GET', '/api/library/vaults')).locked.some((v) => v.id === V));
    // 직원 빼기 → 다시 404 → 다시 넣기
    await A.ok('DELETE', `/api/library/vaults/${V}/members/${ctx.staffB.id}`);
    await allNotFound(B, '뺀 뒤 직원');
    assert.ok(!(await B.ok('GET', '/api/library/vaults')).vaults.some((v) => v.id === V));
    await A.ok('POST', `/api/library/vaults/${V}/members`, { userId: ctx.staffB.id });
    // 넣을 수 없는 사람
    assert.equal(await st(A, 'POST', `/api/library/vaults/${V}/members`, { userId: other.id }), 404, '다른 회사 사람');
    assert.equal(await st(A, 'DELETE', `/api/library/vaults/${V}/members/${ctx.staffA.id}`), 400, '관리자는 못 뺌');
    assert.equal((await sql`select count(*)::int n from library_vault_members where vault_id = ${V}`)[0].n, 1, '직원 1명만 남음');
  });

  test('③ 자료실 목록·검색·조직 폴더·첨부 고르기·AI 찾기/읽기·AI 다시 분류·사진 후보·자료실 주소 어디에도 없음(볼 사람·관리자여도)', async () => {
    const A = ctx.staffA.client;
    await A.ok('POST', `/api/library/vaults/${V}/members`, { userId: ctx.ownerId }); // 대표도 볼 사람으로 넣어 '볼 사람이어도 다른 길로는 안 나옴'까지
    const est0 = await ctx.owner.ok('POST', '/api/library/organize-all', { review: 'estimate' });
    const F3 = await vup(A, V, '분기 평가표.txt', Buffer.from('평가 등급 표'));
    const est1 = await ctx.owner.ok('POST', '/api/library/organize-all', { review: 'estimate' });
    assert.deepEqual([est1.total, est1.todo], [est0.total, est0.todo], 'AI 다시 분류 대상 수 그대로');
    const ids = [F1, F2, F3];
    const lists = ['/api/library?limit=60&space=work&folder=&q=' + encodeURIComponent('연봉'), // 업무 첨부 [자료실에서]
      '/api/library?limit=30&q=' + encodeURIComponent('연봉'), // 메일·문자 고르기·공지 첨부
      '/api/library?limit=30&space=marketing&q=' + encodeURIComponent('사진'), // 마케팅 자료 고르기
      '/api/library?roots=1&all=1&space=work&q=' + encodeURIComponent('연봉'), // 자료실 검색(볼 수 있는 조직 폴더 전체)
      '/api/library?roots=1&space=work', '/api/library?roots=1&space=all&scope=mine', '/api/library?scope=company', '/api/library?space=all&limit=500',
      '/api/library?roots=1&space=work&sort=name&dir=', '/api/library?q=' + encodeURIComponent('평가')];
    for (const [who, c] of [['관리자(만든 사람)', A], ['볼 사람 직원', ctx.staffB.client], ['볼 사람 대표', ctx.owner]]) {
      let seen = 0;
      for (const u of lists) {
        const res = await c.req('GET', u);
        if (res.status !== 200) { assert.ok([403, 404].includes(res.status), `${who}: ${u} → ${res.status}`); continue; } // 그 공간을 못 보는 사람(직원의 마케팅 자료 등)
        seen++; const s = JSON.stringify(res.body);
        assert.ok(!ids.some((id) => s.includes(id)) && !s.includes(SECRET_TITLE) && !s.includes('분기 평가표') && !s.includes('인사 기록 보관함'), `${who}: ${u}`);
      }
      assert.ok(seen >= 8, `${who}: 목록 ${seen}개만 열림 — 시험이 비어 있지 않게`);
      for (const id of ids) for (const [m, p, b] of [['GET', `/api/library/${id}`], ['GET', `/api/library/${id}/download?json=1`], ['GET', `/api/library/${id}/download?inline=1&json=1`], ['GET', `/api/library/${id}/preview`],
        ['POST', `/api/library/${id}/attach`, { taskId }], ['PATCH', `/api/library/${id}`, { title: 'x' }], ['DELETE', `/api/library/${id}`], ['POST', `/api/library/${id}/organize`, { action: 'redo' }], ['POST', `/api/library/${id}/retext`, {}]]) {
        assert.equal(await st(c, m, p, b), 404, `${who}: 자료실 주소로 직접 — ${m} ${p}`);
      }
    }
    // 메일 보내기 첨부(자료실 파일 번호로) — 없는 자료
    assert.equal(await st(ctx.owner, 'POST', '/api/mail/share', { taskId, libraryFileIds: [F1] }), 404);
    // 마케팅 사진 후보
    const photos = JSON.stringify(await ctx.owner.ok('GET', '/api/marketing/photos'));
    assert.ok(!photos.includes(F2) && !photos.includes('현장 사진'), '사진 후보에 없음');
    // 자료실 표·AI 사용 기록에 보관함 파일이 들어간 흔적 없음(자동 분류·사진 설명을 부르지 않음)
    assert.equal((await sql`select count(*)::int n from library_files where id = any(${ids}::uuid[]) or storage_key like ${'%/v-%'} or title in (${SECRET_TITLE}, '분기 평가표')`)[0].n, 0);
    assert.equal((await sql`select count(*)::int n from ai_usage where purpose in ('library_organize', 'mkt_vision')`)[0].n, 0, '보관함 올리기는 AI 를 부르지 않음');
    // AI 비서: 자료실 찾기·읽기 도구로도 안 나옴(볼 사람 대표여도)
    const n0 = (await (await fetch(`${FAKE}/__state`)).json()).anthropic.length;
    await fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: [
      { content: [{ type: 'tool_use', id: 's1', name: 'search_library', input: { query: '연봉 계약서' } }], stop_reason: 'tool_use' },
      { content: [{ type: 'tool_use', id: 's2', name: 'read_library_file', input: { fileId: F1 } }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: '자료실에서 「연봉 계약서 보관본」을 찾지 못했습니다.' }], stop_reason: 'end_turn' }] }) });
    const r = await ctx.owner.ok('POST', '/api/ai/chat', { text: '연봉 계약서 보관본 찾아서 읽어줘' });
    const reqs = (await (await fetch(`${FAKE}/__state`)).json()).anthropic.slice(n0);
    const sent = JSON.stringify(reqs.map((x) => x.body.messages));
    assert.ok(!sent.includes('salary'), 'AI 요청 어디에도 보관함 본문 없음');
    const results = reqs.flatMap((x) => (Array.isArray(x.body.messages?.at(-1)?.content) ? x.body.messages.at(-1).content.filter((b) => b.type === 'tool_result') : []));
    const s1 = results.find((x) => x.tool_use_id === 's1'), s2 = results.find((x) => x.tool_use_id === 's2');
    assert.ok(s1 && !JSON.stringify(s1).includes(F1) && !JSON.stringify(s1).includes(F3), '찾기 결과에 없음');
    assert.ok(s2 && (s2.is_error || /자료가 없습니다|없/.test(JSON.stringify(s2.content))), `읽기는 "없음": ${JSON.stringify(s2)}`);
    assert.ok(!(r.files ?? []).some((f) => ids.includes(f.id)), '답 카드에도 없음');
    await A.ok('DELETE', `/api/library/vaults/${V}/members/${ctx.ownerId}`);
  });

  test('④ 내려받기 막으면 볼 사람은 미리보기만(내려받기 403) — 관리자는 늘 내려받음 · 다시 켜면 내려받음', async () => {
    const A = ctx.staffA.client, B = ctx.staffB.client;
    await A.ok('PATCH', `/api/library/vaults/${V}`, { allowDownload: false });
    const d = await B.ok('GET', `/api/library/vaults/${V}`);
    assert.deepEqual([d.vault.allow_download, d.vault.can_download], [false, false]);
    assert.equal(await st(B, 'GET', `/api/library/vaults/${V}/files/${F1}/download?json=1`), 403, '문서 내려받기 막힘');
    assert.equal(await st(B, 'GET', `/api/library/vaults/${V}/files/${F1}/download?inline=1&json=1`), 403, '창 안 보기 형식이 아닌 파일은 inline 으로도 못 받음');
    assert.equal(await st(B, 'GET', `/api/library/vaults/${V}/files/${F1}/download`), 403, '바로 이동(내려받기)도 막힘');
    assert.equal(await st(B, 'GET', `/api/library/vaults/${V}/files/${F2}/download?json=1`), 403, '사진도 내려받기는 막힘');
    const pv = await B.ok('GET', `/api/library/vaults/${V}/files/${F1}/preview`);
    assert.match(pv.text, /salary/, '본문 미리보기는 됨'); assert.equal(pv.can_download, false);
    const inl = await B.ok('GET', `/api/library/vaults/${V}/files/${F2}/download?inline=1&json=1`);
    const img = await fetch(inl.url);
    assert.equal(img.status, 200); assert.match(img.headers.get('content-disposition') ?? '', /^inline/, '사진은 창 안에서만');
    // 관리자는 늘 내려받음
    const own = await A.ok('GET', `/api/library/vaults/${V}/files/${F1}/download?json=1`);
    const got = await fetch(own.url);
    assert.equal(got.status, 200); assert.match(got.headers.get('content-disposition') ?? '', /^attachment/);
    assert.match(await got.text(), /salary/);
    await A.ok('PATCH', `/api/library/vaults/${V}`, { allowDownload: true });
    assert.ok((await B.ok('GET', `/api/library/vaults/${V}/files/${F1}/download?json=1`)).url, '다시 켜면 내려받음');
    await A.ok('PATCH', `/api/library/vaults/${V}`, { allowDownload: false }); // 아래 기록 시험은 막힌 상태로
  });

  test('⑤ 열람 기록 — 관리자는 파일 이름까지 · 볼 사람이 아닌 대표·관리자는 이름 없이 · 직원·기밀 권한자·다른 회사 404 · 감사 기록에 파일 이름 없음', async () => {
    const A = ctx.staffA.client;
    const mine = await A.ok('GET', `/api/library/vaults/${V}/log`);
    assert.equal(mine.inside, true);
    const dl = mine.rows.find((r) => r.action === 'library.vault_download' && r.user_name === '박직원');
    assert.ok(dl && dl.file_title === SECRET_TITLE, '관리자: 누가 어떤 파일을 내려받았는지');
    assert.ok(mine.rows.some((r) => r.action === 'library.vault_open' && r.user_name === '박직원'), '미리보기 기록');
    assert.ok(mine.rows.some((r) => r.action === 'library.vault_member_add' && r.target_name === '박직원'));
    assert.ok(mine.rows.some((r) => r.action === 'library.vault_download_policy'));
    for (const c of [ctx.owner, adm.client]) {
      const l = await c.ok('GET', `/api/library/vaults/${V}/log`);
      assert.equal(l.inside, false);
      assert.ok(l.rows.length >= 5 && l.rows.every((r) => r.file_title === null), '파일 이름 없음');
      assert.ok(!JSON.stringify(l).includes(SECRET_TITLE) && !JSON.stringify(l).includes(F1), '파일 이름·번호 없음');
      assert.ok(l.rows.some((r) => r.action === 'library.vault_download' && r.user_name === '박직원'), '누가 언제 내려받았는지는 보임');
    }
    for (const c of [ctx.staffB.client, ctx.managerA.client, other.c]) assert.equal(await st(c, 'GET', `/api/library/vaults/${V}/log`), 404);
    assert.equal((await sql`select count(*)::int n from audit_logs where action like 'library.vault_%' and (detail::text like ${'%' + SECRET_TITLE + '%'} or detail::text like '%salary%')`)[0].n, 0, '감사 기록에 파일 이름·내용 없음');
    assert.ok((await sql`select count(*)::int n from audit_logs where action = 'library.vault_download' and target_id = ${V}`)[0].n >= 2);
    // 기밀 열람 기록 화면(자료실 '기밀 열람 기록')에는 섞이지 않음 — 기밀 권한자에게 보관함 활동이 새지 않게
    const conf = JSON.stringify(await ctx.managerA.client.ok('GET', '/api/library/confidential-log'));
    assert.ok(!conf.includes(V) && !conf.includes(F1));
  });

  test('⑥ 옮겨 넣기·꺼내기(관리자만·내가 올린 파일만) · 보관함 삭제 · 관리자가 떠난 보관함만 대표가 넘겨받음', async () => {
    const A = ctx.staffA.client, B = ctx.staffB.client;
    const lf = await libUp(A, '옮길 인사 메모.txt', { scope: 'mine' });
    const companyFile = await libUp(ctx.owner, '회사 공지 원본.txt', { folder: '공지' });
    assert.equal(await st(A, 'POST', `/api/library/vaults/${V}/move-in`, { fileId: companyFile }), 403, '남이 올린 파일은 못 옮김');
    const bf = await libUp(B, '직원 메모.txt', { scope: 'mine' });
    assert.equal(await st(B, 'POST', `/api/library/vaults/${V}/move-in`, { fileId: bf }), 403, '볼 사람(관리자 아님)은 못 옮김');
    const m = await A.ok('POST', `/api/library/vaults/${V}/move-in`, { fileId: lf });
    assert.equal(await st(A, 'GET', `/api/library/${lf}`), 404, '자료실에서는 사라짐');
    assert.equal((await sql`select count(*)::int n from library_files where id = ${lf}`)[0].n, 0, '자료실 줄을 지움(흔적 없음)');
    assert.ok((await B.ok('GET', `/api/library/vaults/${V}`)).files.some((f) => f.id === m.id && f.title === '옮길 인사 메모'), '보관함의 볼 사람이 봄');
    assert.match((await A.ok('GET', `/api/library/vaults/${V}/files/${m.id}/download?json=1`).then((x) => fetch(x.url)).then((x) => x.text())), /hello/, '내용 그대로');
    // 꺼내기 → 자료실 '내 파일'(기밀), 보관함 볼 사람은 더 못 봄
    const o = await A.ok('POST', `/api/library/vaults/${V}/files/${m.id}/move-out`, {});
    const [row] = await sql`select scope, security, created_by from library_files where id = ${o.id}`;
    assert.deepEqual([row.scope, row.security, row.created_by], ['mine', 'confidential', ctx.staffA.id]);
    assert.equal(await st(B, 'GET', `/api/library/${o.id}`), 404, '꺼낸 파일은 나만');
    assert.equal(await st(B, 'GET', `/api/library/vaults/${V}/files/${m.id}/preview`), 404, '보관함에서는 사라짐');
    // 보관함 삭제(직원 B 가 만든 보관함)
    const V2 = (await B.ok('POST', '/api/library/vaults', { name: '임시 보관함' })).id;
    const f = await vup(B, V2, '임시.txt', Buffer.from('tmp'));
    assert.equal(await st(A, 'DELETE', `/api/library/vaults/${V2}`), 404, '남의 보관함은 지우지 못함(볼 수도 없음)');
    await B.ok('DELETE', `/api/library/vaults/${V2}`);
    assert.equal(await st(B, 'GET', `/api/library/vaults/${V2}`), 404);
    assert.equal(await st(B, 'GET', `/api/library/vaults/${V2}/files/${f}/preview`), 404);
    assert.ok(!(await ctx.owner.ok('GET', '/api/library/vaults')).locked.some((v) => v.id === V2), '대표 목록에서도 사라짐');
    // 관리자가 떠난 보관함: 대표만 넘겨받음
    const V3 = (await adm.client.ok('POST', '/api/library/vaults', { name: '관리팀 보관함' })).id;
    const f3 = await vup(adm.client, V3, '관리 자료.txt', Buffer.from('adm only'));
    await sql`update users set status = 'left' where id = ${adm.id}`;
    const lk = (await ctx.owner.ok('GET', '/api/library/vaults')).locked.find((v) => v.id === V3);
    assert.deepEqual([lk.manager_gone, lk.can_takeover], [true, true]);
    assert.equal(await st(ctx.owner, 'GET', `/api/library/vaults/${V3}`), 404, '넘겨받기 전에는 대표도 404');
    assert.equal(await st(ctx.managerA.client, 'POST', `/api/library/vaults/${V3}/takeover`, {}), 404, '대표만');
    await ctx.owner.ok('POST', `/api/library/vaults/${V3}/takeover`, {});
    const t = await ctx.owner.ok('GET', `/api/library/vaults/${V3}`);
    assert.equal(t.vault.manager, true); assert.deepEqual(t.files.map((x) => x.id), [f3]);
    assert.equal((await sql`select count(*)::int n from audit_logs where action = 'library.vault_takeover' and target_id = ${V3} and actor_id = ${ctx.ownerId}`)[0].n, 1);
    await sql`update users set status = 'active' where id = ${adm.id}`;
  });

  test('⑦ 회사 저장공간에 셈 · 다른 회사가 만든 보관함도 서로 404 · 회사 영구 삭제(파기)에 보관함 표·파일 포함', async () => {
    const usage = await sql`select coalesce(sum(size_bytes), 0)::int n from library_vault_files where tenant = 'default' and deleted_at is null`;
    assert.ok(usage[0].n > 0);
    // 다른 회사 보관함
    const OV = (await other.c.ok('POST', '/api/library/vaults', { name: '남의 회사 보관함' })).id;
    const OF = await vup(other.c, OV, '남의 자료.txt', Buffer.from('other'));
    assert.equal(await st(other.c, 'POST', `/api/library/vaults/${OV}/members`, { userId: ctx.staffA.id }), 404, '다른 회사 사람은 못 넣음');
    for (const c of [ctx.owner, adm.client, ctx.staffA.client]) {
      await allNotFound(c, '우리 회사 사람 → 남의 회사 보관함', OV, OF);
      const l = JSON.stringify(await c.ok('GET', '/api/library/vaults'));
      assert.ok(!l.includes(OV) && !l.includes('남의 회사 보관함'));
    }
    const [{ key }] = await sql`select storage_key as key from library_vault_files where id = ${OF}`;
    assert.ok(key.startsWith(`lib/${other.tenant}/v-`) && await exists(key));
    // 파기
    await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
    await ctx.owner.ok('POST', `/api/platform/tenants/${other.tenant}/delete`, { action: 'schedule', confirmName: '보관다른회사' });
    await sql`update tenants set delete_scheduled_at = now() - interval '1 minute' where id = ${other.tenant}`;
    await ctx.owner.ok('POST', `/api/platform/tenants/${other.tenant}/delete`, { action: 'execute', confirmName: '보관다른회사' });
    for (let i = 0; i < 5 && (await sql`select purge->>'state' s from tenants where id = ${other.tenant}`)[0].s !== 'done'; i++) await tick();
    const [tn] = await sql`select purge from tenants where id = ${other.tenant}`;
    assert.equal(tn.purge.state, 'done'); assert.deepEqual(tn.purge.errors, []);
    assert.equal((await sql`select count(*)::int n from library_vaults where tenant = ${other.tenant}`)[0].n, 0);
    assert.equal((await sql`select count(*)::int n from library_vault_files where tenant = ${other.tenant}`)[0].n, 0);
    assert.equal((await sql`select count(*)::int n from library_vault_members where vault_id = ${OV}`)[0].n, 0);
    assert.equal(await exists(key), false, '보관함 파일도 지움');
    assert.equal((await ctx.staffA.client.ok('GET', `/api/library/vaults/${V}`)).files.length, 3, '우리 회사 보관함은 그대로(F1·F2·F3)');
  });
});
