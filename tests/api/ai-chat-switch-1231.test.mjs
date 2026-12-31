// 대표 12/31 'AI 대화 기본 꺼짐': AI 비서와 글로 하는 대화를 회사별 스위치(ai_chat)로 — 기본 회사·체험 조직만 켬, 가입한 회사는 운영자가 켜 줄 때만.
// ① 새 회사: 상태 chat=false · 대화(일반·이어쓰기 출력)·업무 상세 AI 비서·남은 제안 수락·대화 이름 바꾸기 403 ai_chat_off, AI 서버 호출 0건(비용 0) · 지난 대화 보기·지우기·제안 취소는 됨
// ② 회사 관리자는 목록에서도 못 보고 못 바꿈 ③ 운영자가 켜면 됨 → 기본값으로 되돌리면 다시 막힘 ④ 기본 회사·체험 조직은 그대로 ⑤ 끈 회사도 업무 채우기·음성 등록 등 다른 AI 는 ai_chat_off 로 막히지 않음 (가짜 AI 서버)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, Client, FAKE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, sql, ctx, c, T, uid, task;
const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const calls = async () => (await fetch(`${FAKE}/__state`).then((r) => r.json())).anthropic.length;
const say = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });
const draft = () => say(JSON.stringify({ reply: '초안입니다', subject: '안내', body: '안녕하세요.', attach: [] }));
const chat = (client, body = {}) => client.req('POST', '/api/ai/chat', { text: '이번 주 업무 정리해줘', ...body });
const isOff = (r, what) => { assert.equal(r.status, 403, what); assert.equal(r.body.error.code, 'ai_chat_off', what); assert.match(r.body.error.message, /이 회사는 AI 대화를 쓰지 않습니다/, what); };
const setChat = (on) => ctx.owner.ok('PUT', `/api/platform/tenants/${T}/features`, { key: 'ai_chat', on, note: '시험' });

before(async () => {
  await resetDb(); fake = await startFakeGoogle(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  c = new Client('ceo@chat-switch.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@chat-switch.test', password: 'signup-pass-1234', name: '대표', mode: 'team', company: '대화상사', industry: 'IT·소프트웨어', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  const me = await c.ok('GET', '/api/auth/me'); T = me.user.tenant; uid = me.user.id;
  await sql`update tenants set signup_status = 'approved' where id = ${T}`;
  task = (await c.ok('POST', '/api/tasks', { title: '거래처 견적 비교', orgUnitId: me.orgUnits[0].id })).id;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('① 새 회사는 AI 대화 꺼짐: 상태 chat=false · 대화·업무 AI 비서·제안 수락·이름 바꾸기 403 · AI 호출 0건 · 지난 대화 보기·지우기와 제안 취소는 됨', async () => {
  const st = await c.ok('GET', '/api/ai/status');
  assert.deepEqual([st.enabled, st.chat], [true, false], 'enabled 는 예전 뜻 그대로(다른 AI 기능), chat 만 꺼짐');
  const [th] = await sql`insert into ai_threads (tenant, user_id, title) values (${T}, ${uid}, '지난 대화') returning id`;
  await sql`insert into ai_messages (thread_id, role, text) values (${th.id}, 'user', '예전 질문'), (${th.id}, 'assistant', '예전 답')`;
  const [p] = await sql`insert into ai_proposals (tenant, user_id, kind, summary, payload) values (${T}, ${uid}, 'create_task', '업무 만들기', ${sql.json({ title: '남은 제안' })}) returning id`;
  await queue([say('답하면 안 됨'), say('답하면 안 됨')]);
  const n0 = await calls(); const [{ n: used0 }] = await sql`select count(*)::int n from ai_usage where tenant = ${T}`;
  isOff(await chat(c), '대화');
  isOff(await chat(c, { threadId: th.id }), '지난 대화 이어서');
  const s = await fetch(BASE + '/api/ai/chat', { method: 'POST', headers: { origin: BASE, cookie: c.cookie, 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify({ text: '안녕', stream: true }) });
  isOff({ status: s.status, body: await s.json() }, '이어쓰기 출력도 시작 전에 HTTP 오류로');
  isOff(await c.req('POST', `/api/tasks/${task}/assist`, { action: 'mail' }), '업무 상세 AI 비서');
  isOff(await c.req('PATCH', `/api/ai/threads/${th.id}`, { title: '새 이름' }), '대화 이름 바꾸기');
  isOff(await c.req('POST', `/api/ai/proposals/${p.id}`, { accept: true }), '남은 제안 수락');
  assert.equal(await calls(), n0, 'AI 서버 호출 0건(비용 0)');
  assert.equal((await sql`select count(*)::int n from ai_usage where tenant = ${T}`)[0].n, used0, '사용량 기록도 없음');
  assert.equal((await sql`select count(*)::int n from tasks where title = '남은 제안'`)[0].n, 0, '제안이 실행되지 않음');
  // 막지 않는 것
  assert.equal((await c.ok('GET', `/api/ai/threads/${th.id}`)).messages.length, 2, '지난 대화 보기');
  assert.ok((await c.ok('GET', '/api/ai/threads')).threads.some((x) => x.id === th.id), '지난 대화 목록');
  assert.equal((await c.ok('POST', `/api/ai/proposals/${p.id}`, { accept: false })).status, 'cancelled', '제안 취소');
  await c.ok('DELETE', `/api/ai/threads/${th.id}`);
  assert.equal((await c.req('GET', `/api/ai/threads/${th.id}`)).status, 404, '본인 대화 지우기');
});

test('② 회사 관리자는 AI 대화 스위치를 못 보고 못 바꿈', async () => {
  assert.ok(!(await c.ok('GET', '/api/admin/features')).features.some((x) => x.key === 'ai_chat'), '회사 화면 목록에 없음');
  assert.equal((await c.req('PUT', '/api/admin/features', { key: 'ai_chat', on: true })).status, 403);
  assert.equal((await c.req('PUT', `/api/platform/tenants/${T}/features`, { key: 'ai_chat', on: true })).status, 404, '운영자 화면은 운영자만');
  isOff(await chat(c), '여전히 꺼짐');
});

test('③ 운영자가 켜면 대화·업무 AI 비서가 됨 → 기본값으로 되돌리면 다시 막힘', async () => {
  await setChat(true);
  assert.equal((await c.ok('GET', '/api/ai/status')).chat, true);
  await queue([say('정리했습니다')]);
  const r = await chat(c); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.reply, '정리했습니다');
  await queue([draft()]);
  assert.equal((await c.req('POST', `/api/tasks/${task}/assist`, { action: 'mail' })).status, 200);
  await setChat(null);
  assert.equal((await c.ok('GET', '/api/ai/status')).chat, false);
  isOff(await chat(c), '기본값으로 되돌림');
  isOff(await c.req('POST', `/api/tasks/${task}/assist`, { action: 'mail' }), '업무 AI 비서도 다시 막힘');
});

test('④ 기본 회사와 체험 조직은 그대로 됨', async () => {
  assert.equal((await ctx.owner.ok('GET', '/api/ai/status')).chat, true);
  await queue([say('네')]);
  assert.equal((await chat(ctx.owner)).status, 200, '기본 회사');
  const unit = (await ctx.owner.ok('POST', '/api/admin/org-units', { name: '체험 조직', type: 'branch', parentId: null, isDemo: true })).id;
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'demo@chat-switch.test', name: '체험직원', role: 'staff', orgUnitIds: [unit] });
  const d = new Client('demo-chat'); await d.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'signup-pass-1234', ai: true });
  assert.equal((await sql`select tenant from users where email = 'demo@chat-switch.test'`)[0].tenant, 'demo');
  await queue([say('네')]);
  assert.equal((await chat(d)).status, 200, '체험 조직');
});

test('⑤ AI 대화를 끈 회사도 다른 AI 기능(음성 등록·파일로 업무 채우기·메일 초안·마케팅 문구)은 ai_chat_off 로 막히지 않음', async () => {
  assert.equal((await c.ok('GET', '/api/ai/status')).chat, false);
  await queue([say(JSON.stringify({ title: '견적서 보내기', assignee: null, dueDate: null, dueTime: null, description: '', checklist: [], priority: null }))]);
  const v = await c.ok('POST', '/api/voice/structure', { text: '거래처에 견적서 보내기' });
  assert.deepEqual([v.ok, v.title], [true, '견적서 보내기'], '음성 등록 정리는 그대로');
  const none = '00000000-0000-4000-8000-000000000000';
  await queue([say(JSON.stringify({ subject: '자료 송부', body: '안녕하세요.' }))]);
  for (const [path, body] of [['/api/ai/fill', { fileIds: [none] }], ['/api/mail/draft', { taskId: task, kind: 'material' }], ['/api/marketing/assist', { channel: 'instagram', topic: '가을 행사' }]]) {
    const r = await c.req('POST', path, body);
    assert.notEqual(r.body?.error?.code, 'ai_chat_off', path);
  }
});
