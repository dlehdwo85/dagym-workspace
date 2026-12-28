// 대표 12/28: 슈퍼관리자는 메모의 볼 사람을 바꿀 수 있고, 다른 사람이 실수·고의로 지운 메모를 되살리는 것은 슈퍼관리자만.
// 슈퍼관리자라도 볼 사람이 아니면 내용·본문 검색·아이디·비밀번호는 볼 수 없다(제목·만든 사람·볼 사람만). 바꾼 기록은 '슈퍼관리자'로 남는다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
before(async () => { await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });
const N = {};
const BODY = '비공개-본문-토끼당근-1228';

test('슈퍼관리자가 아니면 전체 관리·관리 보기·남의 메모 볼 사람 바꾸기 모두 404', async () => {
  N.a = (await ctx.staffA.client.ok('POST', '/api/memos', { kind: 'note', title: '직원 개인 메모', body: BODY })).id;
  N.s = (await ctx.staffA.client.ok('POST', '/api/memos', { kind: 'secret', title: '직원 사이트 계정', siteUrl: 'https://site.example.com', username: 'acct-1228', password: 'pw-1228-secret' })).id;
  // 설정 때 첫 대표는 운영자(platform_admin)가 됨 — 슈퍼관리자가 아닌 상태부터 본다(Claude 검토 지적)
  await sql`update users set platform_admin = false where id = ${ctx.ownerId}`;
  assert.equal((await ctx.owner.ok('GET', '/api/memos/status')).superAdmin, false);
  assert.equal((await ctx.owner.req('GET', '/api/memos?manage=1')).status, 404);
  assert.equal((await ctx.owner.req('GET', `/api/memos/${N.a}/admin`)).status, 404);
  assert.equal((await ctx.owner.req('PUT', `/api/memos/${N.a}/access`, { access: [{ userId: ctx.managerA.id, level: 'view' }] })).status, 404);
  assert.equal((await ctx.managerA.client.req('GET', `/api/memos/${N.a}`)).status, 404);
});

test('슈퍼관리자: 대표 12/28 "모든 메모를 다 볼 수 있도록" — 나만 보는 메모·주요 메모까지 보기(암호값은 본인 확인 뒤), 고치기는 못 함', async () => {
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  assert.equal((await ctx.owner.ok('GET', '/api/memos/status')).superAdmin, true);
  const list = await ctx.owner.ok('GET', '/api/memos?manage=1');
  const row = list.memos.find((m) => m.id === N.a);
  assert.ok(row, '볼 사람이 아니어도 목록에');
  assert.deepEqual([row.level, row.creator_name], ['view', '이직원']);
  assert.ok(list.memos.some((m) => m.id === N.s));
  const raw = JSON.stringify(list);
  assert.ok(!raw.includes('acct-1228') && !raw.includes('pw-1228-secret'), '목록에 아이디·비밀번호 없음');
  assert.ok((await ctx.owner.ok('GET', `/api/memos?manage=1&q=${encodeURIComponent('site.example')}`)).memos.some((m) => m.id === N.s), '사이트 주소로 찾음');
  assert.ok((await ctx.owner.ok('GET', `/api/memos?manage=1&q=${encodeURIComponent('토끼당근')}`)).memos.some((m) => m.id === N.a), '본문으로 찾음');
  assert.ok((await ctx.owner.ok('GET', `/api/memos?manage=1&q=${encodeURIComponent('직원 개인')}`)).memos.some((m) => m.id === N.a), '제목으로는 찾음');
  assert.ok((await ctx.owner.ok('GET', '/api/memos')).memos.some((m) => m.id === N.a), '평소 목록에도 보임');
  const d = await ctx.owner.ok('GET', `/api/memos/${N.a}`);
  assert.deepEqual([d.memo.level, d.memo.body], ['view', BODY], '나만 보는 메모도 내용까지');
  assert.equal((await ctx.owner.req('PATCH', `/api/memos/${N.a}`, { title: '바꿈' })).status, 403, '고치기는 못 함');
  assert.equal((await ctx.owner.req('DELETE', `/api/memos/${N.a}`)).status, 403, '지우기도 못 함');
  const v = await ctx.owner.ok('GET', `/api/memos/${N.s}/admin`);
  assert.deepEqual([v.memo.title, v.memo.kind, v.access.length], ['직원 사이트 계정', 'secret', 0]);
  assert.ok(!JSON.stringify(v).includes('acct-1228') && !JSON.stringify(v).includes('pw-1228-secret'));
  const sd = JSON.stringify(await ctx.owner.ok('GET', `/api/memos/${N.s}`));
  assert.ok(!sd.includes('acct-1228') && !sd.includes('pw-1228-secret'), '열기 전 상세에도 암호값 없음');
  assert.equal((await ctx.owner.req('POST', `/api/memos/${N.s}/reveal`, { fields: ['password'] })).status, 403, '암호값은 본인 확인을 해야 열림');
});

test('슈퍼관리자가 볼 사람을 바꾸면 그 사람이 보게 되고, 기록에 슈퍼관리자로 남음 · 자기 자신도 넣을 수 있음', async () => {
  const r = await ctx.owner.ok('PUT', `/api/memos/${N.a}/access`, { access: [{ userId: ctx.managerA.id, level: 'view' }] });
  assert.equal(r.count, 1);
  assert.equal((await ctx.managerA.client.ok('GET', `/api/memos/${N.a}`)).memo.body, BODY);
  const [log] = await sql`select actor_id, detail from audit_logs where action = 'memo.share' and target_id = ${N.a} order by id desc limit 1`;
  assert.deepEqual([log.actor_id, log.detail.bySuper], [ctx.ownerId, true]);
  const hist = await ctx.owner.ok('GET', `/api/memos/${N.a}/log`);
  assert.ok(hist.log.some((x) => x.action === 'memo.share' && x.bySuper), '슈퍼관리자도 기록을 봄');
  assert.ok(hist.log.some((x) => x.action === 'memo.create' && !x.bySuper));
  // 사람 고르기: 평소엔 나 빼고, 전체 관리(?all=1)에선 나도
  assert.ok(!(await ctx.owner.ok('GET', '/api/memos/people')).users.some((x) => x.id === ctx.ownerId));
  assert.ok((await ctx.owner.ok('GET', '/api/memos/people?all=1')).users.some((x) => x.id === ctx.ownerId));
  assert.ok(!(await ctx.staffA.client.ok('GET', '/api/memos/people?all=1')).users.some((x) => x.id === ctx.staffA.id), '슈퍼관리자가 아니면 all=1 무시');
  // 만든 사람의 '고치기'는 슈퍼관리자가 바꿔도 그대로
  await ctx.owner.ok('PUT', `/api/memos/${N.a}/access`, { access: [{ userId: ctx.staffA.id, level: 'view' }, { userId: ctx.managerA.id, level: 'view' }] });
  assert.equal((await ctx.staffA.client.ok('GET', `/api/memos/${N.a}`)).memo.level, 'edit');
  // 보기만 받은 사람은 여전히 못 바꿈
  assert.equal((await ctx.managerA.client.req('PUT', `/api/memos/${N.a}/access`, { access: [] })).status, 403);
});

test('다른 사람이 지운 메모: 만든 사람도 못 되살리고 슈퍼관리자만 — 내용·볼 사람 그대로 복구, 누가 지웠는지 기록', async () => {
  // 슈퍼관리자가 staffB 에게 고치기를 줌 → staffB 가 (실수·고의로) 지움
  await ctx.owner.ok('PUT', `/api/memos/${N.a}/access`, { access: [{ userId: ctx.managerA.id, level: 'view' }, { userId: ctx.staffB.id, level: 'edit' }] });
  await ctx.staffB.client.ok('DELETE', `/api/memos/${N.a}`);
  assert.equal((await ctx.staffA.client.req('GET', `/api/memos/${N.a}`)).status, 404, '휴지통 메모는 열지 않음');
  const trashA = await ctx.staffA.client.ok('GET', '/api/memos?deleted=1');
  assert.ok(trashA.memos.some((m) => m.id === N.a), '만든 사람 휴지통에 보임');
  assert.equal(trashA.superAdmin, false);
  const no = await ctx.staffA.client.req('POST', `/api/memos/${N.a}/restore`);
  assert.equal(no.status, 403, '만든 사람도 직접 못 되살림');
  assert.equal((await ctx.staffB.client.req('POST', `/api/memos/${N.a}/restore`)).status, 403, '지운 사람도 못 되살림');
  // 슈퍼관리자 휴지통: 회사 전체의 지운 메모 — 지운 사람·완전 삭제 날짜 · 대표 12/28 '모든 메모를 볼 수 있도록'이라 내용 미리보기도 보임
  N.b = (await ctx.staffB.client.ok('POST', '/api/memos', { kind: 'note', title: '박직원 비공개', body: BODY })).id;
  await ctx.staffB.client.ok('DELETE', `/api/memos/${N.b}`);
  const trash = await ctx.owner.ok('GET', '/api/memos?deleted=1');
  const ra = trash.memos.find((m) => m.id === N.a), rb = trash.memos.find((m) => m.id === N.b);
  assert.ok(ra && rb);
  assert.deepEqual([ra.deleted_by_name, rb.deleted_by_name, rb.level, rb.preview], ['박직원', '박직원', 'view', BODY.slice(0, 160)]);
  assert.ok(Date.parse(rb.purge_at) - Date.now() > 29 * 864e5, '30일 뒤 완전 삭제 날짜');
  assert.ok(!(await ctx.staffA.client.ok('GET', '/api/memos?deleted=1')).memos.some((m) => m.id === N.b), '다른 직원 휴지통에는 안 보임');
  // 지운 메모 기록(누가 지웠는지)
  const hist = await ctx.owner.ok('GET', `/api/memos/${N.b}/log`);
  assert.ok(hist.log.some((x) => x.action === 'memo.delete' && x.actor === '박직원'));
  // 되살리기
  await ctx.owner.ok('POST', `/api/memos/${N.a}/restore`);
  const back = await ctx.staffA.client.ok('GET', `/api/memos/${N.a}`);
  assert.equal(back.memo.body, BODY);
  assert.deepEqual(back.access.map((x) => `${x.userId}:${x.level}`).sort(), [`${ctx.managerA.id}:view`, `${ctx.staffB.id}:edit`].sort(), '볼 사람 그대로');
  const [rl] = await sql`select detail from audit_logs where action = 'memo.restore' and target_id = ${N.a} order by id desc limit 1`;
  assert.deepEqual([rl.detail.deletedBy, rl.detail.bySuper], [ctx.staffB.id, true]);
  assert.equal((await ctx.owner.req('POST', `/api/memos/${N.a}/restore`)).status, 404, '이미 되살린 메모');
  // 다른 회사 메모·없는 번호는 404
  assert.equal((await ctx.owner.req('POST', '/api/memos/00000000-0000-0000-0000-000000000000/restore')).status, 404);
});

test('우리 회사는 슈퍼관리자 계정만(대표 권한이 더 있어도 아님) · 다른 회사는 그 회사 대표가 자기 회사 메모만 관리·복구', async () => {
  await sql`update users set role = 'owner' where id = ${ctx.managerA.id}`;
  assert.equal((await ctx.managerA.client.ok('GET', '/api/memos/status')).superAdmin, false, '우리 회사 두 번째 대표 권한 계정은 슈퍼관리자 아님');
  assert.equal((await ctx.managerA.client.req('GET', '/api/memos?manage=1')).status, 404);
  await sql`update users set role = 'site_manager' where id = ${ctx.managerA.id}`;

  const agree = { terms: true, age14: true, privacy: true, ai: true };
  const c = new Client('ceo@memo-other-1228.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@memo-other-1228.test', password: 'signup-pass-1234', name: '다른대표', mode: 'team', company: '다른메모상사', agree });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  const [t] = await sql`select tenant from users where email = 'ceo@memo-other-1228.test'`;
  await sql`update tenants set signup_status = 'approved' where id = ${t.tenant}`;
  assert.equal((await c.ok('GET', '/api/memos/status')).superAdmin, true, '다른 회사 대표 = 그 회사 메모 슈퍼관리자');
  const mine = await c.ok('POST', '/api/memos', { kind: 'note', title: '다른 회사 메모', body: '다른 회사 내용' });
  const list = await c.ok('GET', '/api/memos?manage=1');
  assert.ok(list.memos.some((m) => m.id === mine.id) && !list.memos.some((m) => m.id === N.a || m.id === N.s), '자기 회사 메모만');
  assert.equal((await c.req('GET', `/api/memos/${N.a}/admin`)).status, 404, '우리 회사 메모는 404');
  assert.equal((await c.req('PUT', `/api/memos/${N.a}/access`, { access: [] })).status, 404);
  assert.equal((await c.req('POST', `/api/memos/${N.a}/restore`)).status, 404);
  await c.ok('DELETE', `/api/memos/${mine.id}`);
  await c.ok('POST', `/api/memos/${mine.id}/restore`);
  assert.equal((await c.ok('GET', `/api/memos/${mine.id}`)).memo.body, '다른 회사 내용', '다른 회사 대표가 자기 회사 메모 복구');
  assert.ok(!(await ctx.owner.ok('GET', '/api/memos?manage=1')).memos.some((m) => m.id === mine.id), '우리 슈퍼관리자 목록에 다른 회사 메모 없음');
});
