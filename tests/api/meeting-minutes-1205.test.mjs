// #208 (대표 12/05 "화상회의에서 진행한 회의내용을 정리하는 AI 기능") — 회의 화면 AI 회의록. 가짜 엔진·가짜 STT/요약: '구조 시험 통과, 실제 연동 미확인'
// ① 보기: 들어온 직원·주최자만(안 들어온 직원 403 · 다른 회사 404 · 로그인 없는 손님 401) · 월 한도·분당 원가·녹음 가능 여부
// ② 녹음 켜기: 회의 안 사람만 · 한 회의에 한 사람(409, 켠 사람 이름) · 모두의 채팅 목록에 rec(손님 포함) + 채팅 알림 줄 · 끄기(켠 사람·주최자)
// ③ 회의가 끝난 뒤 올려도 회의록 — 회의에 붙고(meeting_id) 반복 아닌 일정이면 그 일정 회의록에도 · 녹음 파일 지움 · 사용량 stt+minutes · 참석자 이름이 요약 지시에
// ④ 할 일 → 업무(한 번만 · 같은 이름 직원에게 · 없으면 나) · 남·다른 회사 막힘 ⑤ 화상회의 › 지난 회의 한 줄 요약·월 한도 ⑥ 65분 지난 녹음은 다른 사람이 이어 받음 · 월 한도 다 쓰면 429 · 끝난 회의 410
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { BASE, Client, FAKE, bootstrap, ensureTls, resetDb, startServer, testDb, seoulToday, addDays } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, ctx, sql, other; const P = {};
const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const fakeState = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const say = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });
const AUDIO = Buffer.alloc(12000, 1);
const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
const guest = () => new Client('guest');
const AUDIO_MODE = { mode: 'audio' }; // #217 기본은 기기 받아쓰기 — 이 시험은 녹음 받아쓰기(고급, 운영사가 켠 회사)
async function upLib(c, name, data = AUDIO, mime = 'audio/webm') {
  const init = await c.ok('POST', '/api/library', { fileName: name, mimeType: mime, size: data.length, folder: '회의 녹음', tags: ['회의 녹음'], purpose: 'ai_attach' });
  await fetch(BASE + init.upload.url, { method: 'PUT', headers: init.upload.headers, body: data });
  await c.ok('POST', `/api/library/${init.id}/complete`);
  return init.id;
}
const enter = async (c, id) => { const j = await c.ok('POST', `/api/meetings/${id}/join`); assert.equal(j.state, 'admitted'); assert.equal((await c.ok('POST', `/api/meetings/${id}/seen`, {})).state, 'joined'); };
const chat = (c, id) => c.ok('GET', `/api/meetings/${id}/chat`);
async function person(tenant, company, email, name) {
  await sql`insert into tenants (id, name) values (${tenant}, ${company}) on conflict do nothing`;
  const [u] = await sql`insert into users (email, name, role, status, tenant) values (${email}, ${name}, 'owner', 'active', ${tenant}) returning id`;
  const token = randomBytes(32).toString('base64url');
  await sql`insert into sessions (id, user_id, client, expires_at) values (${createHash('sha256').update(token).digest('hex')}, ${u.id}, 'web', now() + interval '1 day')`;
  const cookie = `wos_session=${token}`;
  const req = async (method, path, body) => {
    const r = await fetch(`${BASE}${path}`, { method, headers: { cookie, origin: BASE, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  return { id: u.id, req };
}

before(async () => {
  await resetDb(); await ensureTls();
  fake = await startFakeGoogle(); srv = await startServer({ FEATURE_MEETINGS: '1', MEETING_ENGINE: 'fake' }); sql = testDb(); ctx = await bootstrap();
  other = await person('t_min2', '남의회사', 'boss@min2.test', '남대표');
  await sql`insert into tenant_features (tenant, key, enabled) values ('default', 'minutes_audio', true) on conflict (tenant, key) do update set enabled = true`; // #217 녹음 받아쓰기 켠 회사
  // 일정 회의(반복 아님): 대표가 주최, 이직원 참석 · 손님 한 명
  const cal = (await ctx.owner.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'company') ?? (await ctx.owner.ok('GET', '/api/calendars')).calendars[0];
  P.ev = (await ctx.owner.ok('POST', '/api/events', { calendarId: cal.id, title: '주간 운영 회의 1205', start: iso(10), end: iso(70), attendeeIds: [ctx.staffA.id] })).id;
  const on = await ctx.owner.ok('PUT', `/api/events/${P.ev}/meeting`, { on: true });
  P.id = on.meeting.id; P.code = on.meeting.code;
  await enter(ctx.owner, P.id); await enter(ctx.staffA.client, P.id);
  const g = await guest().ok('POST', `/api/meet/${P.code}/guest`, { name: '김손님' });
  await ctx.owner.ok('POST', `/api/meetings/${P.id}/lobby`, { action: 'admit', ids: [g.participantId] });
  P.g = g;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('① 보기 권한: 들어온 직원·주최자만 · 안 들어온 직원 403 · 다른 회사 404 · 손님(로그인 없음) 401 · 한도·녹음 가능', async () => {
  const a = await ctx.staffA.client.ok('GET', `/api/meetings/${P.id}/minutes`);
  assert.deepEqual([a.items, a.rec, a.sttReady, a.canRecord, a.maxSec], [[], null, true, true, 3600]);
  assert.ok(a.quota.capMin > 0 && a.quota.usedMin === 0 && a.perMinKrw >= 1);
  assert.equal((await ctx.staffB.client.req('GET', `/api/meetings/${P.id}/minutes`)).status, 403, '안 들어온 직원은 못 봄');
  assert.equal((await other.req('GET', `/api/meetings/${P.id}/minutes`)).status, 404, '다른 회사는 있는 줄도 모름');
  assert.equal((await guest().req('GET', `/api/meetings/${P.id}/minutes`)).status, 401, '손님은 회의록 길 없음');
  assert.equal((await other.req('POST', `/api/meetings/${P.id}/minutes/rec`, AUDIO_MODE)).status, 404);
});

test('② 녹음 켜기: 한 회의에 한 사람(409) · 모두(손님 포함) 채팅 목록에 rec · 알림 줄 · 끄기', async () => {
  assert.equal((await ctx.staffB.client.req('POST', `/api/meetings/${P.id}/minutes/rec`, AUDIO_MODE)).status, 403, '회의 밖 직원은 못 켬');
  const s = await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes/rec`, AUDIO_MODE);
  assert.deepEqual([s.rec.name, s.rec.mine, s.maxSec], ['이직원', true, 3600]); assert.ok(s.leftSec > 0 && s.leftSec <= 3600);
  const busy = await ctx.owner.req('POST', `/api/meetings/${P.id}/minutes/rec`, AUDIO_MODE);
  assert.equal(busy.status, 409); assert.equal(busy.body.error.code, 'rec_busy'); assert.match(busy.body.error.message, /이직원님이 이미/);
  const oc = await chat(ctx.owner, P.id);
  assert.deepEqual([oc.rec.name, oc.rec.mine], ['이직원', false]);
  assert.ok(oc.messages.some((m) => m.name === '알림' && /이직원님이 AI 회의록 녹음을 시작했습니다/.test(m.text)), '채팅에 알림 줄');
  const gc = (await guest().req('GET', `/api/meet/${P.code}/guest/${P.g.participantId}/chat`, undefined, { 'x-guest-secret': P.g.secret })).body;
  assert.deepEqual([gc.rec?.name, gc.rec?.mine], ['이직원', false], '손님에게도 녹음 중이 보임');
  // 다시 눌러도 알림 줄은 한 번
  await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes/rec`, AUDIO_MODE);
  assert.equal((await chat(ctx.owner, P.id)).messages.filter((m) => /녹음을 시작했습니다/.test(m.text)).length, 1);
  // 끄기 → 모두에게서 사라짐 → 다시 켬
  assert.equal((await ctx.staffA.client.ok('DELETE', `/api/meetings/${P.id}/minutes/rec`)).stopped, true);
  const after = await chat(ctx.owner, P.id);
  assert.equal(after.rec, null); assert.ok(after.messages.some((m) => /녹음을 멈췄습니다/.test(m.text)));
  await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes/rec`, AUDIO_MODE);
  assert.equal((await sql`select count(*)::int n from meeting_log where meeting_id = ${P.id} and kind = 'minutes_start'`)[0].n, 2);
});

test('③ 주최자가 회의를 끝낸 뒤 녹음한 직원이 올림 → 회의록(회의 + 그 일정) · 파일 지움 · 사용량 · 참석자 이름', async () => {
  await ctx.owner.ok('POST', `/api/meetings/${P.id}/end`, {});
  assert.equal((await ctx.staffA.client.ok('GET', `/api/meetings/${P.id}/minutes`)).rec, null, '끝난 회의는 녹음 중 표시 없음');
  assert.equal((await ctx.staffA.client.req('POST', `/api/meetings/${P.id}/minutes/rec`, AUDIO_MODE)).status, 410, '끝난 회의는 새로 못 켬');
  const audio = await upLib(ctx.staffA.client, '화상회의 녹음.webm');
  await queue([say(JSON.stringify({ summary: '강남점 새 운동기구 들이는 일정을 정했습니다.\n둘째 줄', decisions: ['다음 주 화요일 설치'],
    todos: [{ title: '운동기구 설치 업체 연락', assignee: '이직원', due: addDays(seoulToday(), 5), detail: '업체 2곳' }, { title: '회원 안내문 작성', assignee: '김손님', due: null, detail: '' }] }))]);
  const n0 = (await fakeState()).openai.length;
  const r = await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes`, { audioFileId: audio, duration: 300 });
  assert.equal(r.ok, true); assert.equal(r.minutes.durationSec, 300); assert.equal(r.minutes.todos.length, 2); assert.deepEqual(r.minutes.todoTasks, {});
  assert.equal(r.minutes.createdByName, '이직원'); assert.equal(r.quota.usedMin, 5);
  const st = await fakeState();
  assert.equal(st.openai.length - n0, 1, '받아쓰기 1번');
  const sys = st.anthropic.at(-1).body.system;
  assert.match(sys, /회의: "주간 운영 회의 1205"/); assert.match(sys, /참석자: [^\n]*김대표/); assert.match(sys, /이직원/);
  assert.ok((await sql`select deleted_at from library_files where id = ${audio}`)[0].deleted_at, '녹음 파일은 받아쓴 뒤 지움');
  const [row] = await sql`select meeting_id, event_id, occ from event_minutes where id = ${r.minutes.id}`;
  assert.deepEqual([row.meeting_id, row.event_id, row.occ], [P.id, P.ev, ''], '회의에 붙고, 반복 아닌 일정이면 일정에도');
  const evMin = await ctx.owner.ok('GET', `/api/events/${P.ev}/minutes`);
  assert.ok(evMin.items.some((x) => x.id === r.minutes.id), '일정 화면 회의록에도 보임');
  const u = await sql`select purpose from ai_usage where user_id = ${ctx.staffA.id} and purpose in ('stt', 'minutes') order by purpose`;
  assert.deepEqual(u.map((x) => x.purpose), ['minutes', 'stt']);
  assert.equal((await sql`select count(*)::int n from meeting_log where meeting_id = ${P.id} and kind = 'minutes_done'`)[0].n, 1);
  assert.equal((await sql`select minutes_by from meetings where id = ${P.id}`)[0].minutes_by, null, '녹음 중 표시 내림');
  assert.equal((await ctx.staffB.client.req('POST', `/api/meetings/${P.id}/minutes`, { audioFileId: audio, duration: 10 })).status, 403, '안 들어온 직원은 못 만듦');
  P.mid = r.minutes.id;
});

test('④ 할 일 → 업무: 같은 이름 직원에게 · 한 번만 · 직원이 아닌 이름은 나 · 남·다른 회사 막힘', async () => {
  const a = await ctx.owner.ok('POST', `/api/meetings/${P.id}/minutes/${P.mid}/todos/0`, {});
  assert.deepEqual([a.already, a.assignee], [false, '이직원']);
  const [t] = await sql`select title, assignee_id, description, due_date::text due from tasks where id = ${a.taskId}`;
  assert.deepEqual([t.title, t.assignee_id, t.due], ['운동기구 설치 업체 연락', ctx.staffA.id, addDays(seoulToday(), 5)]);
  assert.match(t.description, /업체 2곳/); assert.match(t.description, /회의록: 주간 운영 회의 1205/);
  const again = await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes/${P.mid}/todos/0`, {});
  assert.deepEqual([again.taskId, again.already], [a.taskId, true], '두 번 눌러도 업무는 하나');
  const b = await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes/${P.mid}/todos/1`, {});
  assert.equal(b.assignee, '이직원', '손님 이름은 직원이 아니라 누른 사람에게');
  assert.equal((await ctx.owner.req('POST', `/api/meetings/${P.id}/minutes/${P.mid}/todos/7`, {})).status, 400);
  assert.equal((await ctx.owner.req('POST', `/api/meetings/${P.id}/minutes/${P.mid}/todos/x`, {})).status, 400);
  assert.equal((await ctx.staffB.client.req('POST', `/api/meetings/${P.id}/minutes/${P.mid}/todos/0`, {})).status, 403);
  assert.equal((await other.req('POST', `/api/meetings/${P.id}/minutes/${P.mid}/todos/0`, {})).status, 404);
  const list = await ctx.staffA.client.ok('GET', `/api/meetings/${P.id}/minutes`);
  assert.deepEqual(list.items[0].todoTasks, { 0: a.taskId, 1: b.taskId });
});

test('⑤ 화상회의 › 지난 회의: 회의록 표시·한 줄 요약 · 이번 달 녹음 한도', async () => {
  const o = await ctx.staffA.client.ok('GET', '/api/meetings');
  const row = o.past.find((x) => x.id === P.id);
  assert.deepEqual([row.meetingMinutes, row.summary], [true, '강남점 새 운동기구 들이는 일정을 정했습니다.']);
  assert.equal(o.minutesQuota.usedMin, 5);
  assert.ok(!(await ctx.staffB.client.ok('GET', '/api/meetings')).past.some((x) => x.id === P.id), '안 들어온 직원 목록에는 없음');
});

test('⑥ 65분 지난 녹음은 다른 사람이 이어 받음 · 월 한도를 다 쓰면 429', async () => {
  const m = await ctx.owner.ok('POST', '/api/meetings', { kind: 'instant', title: '급한 회의 1205' });
  await enter(ctx.owner, m.id); await enter(ctx.staffA.client, m.id);
  await ctx.staffA.client.ok('POST', `/api/meetings/${m.id}/minutes/rec`, AUDIO_MODE);
  assert.equal((await ctx.owner.req('POST', `/api/meetings/${m.id}/minutes/rec`, AUDIO_MODE)).status, 409);
  await sql`update meetings set minutes_at = now() - interval '70 minutes' where id = ${m.id}`;
  assert.equal((await chat(ctx.owner, m.id)).rec, null, '오래된 녹음 표시는 사라짐');
  const s = await ctx.owner.ok('POST', `/api/meetings/${m.id}/minutes/rec`, AUDIO_MODE);
  assert.equal(s.rec.name, '김대표');
  // 회사 월 한도를 다 쓰면 켜지 않음
  const q = (await ctx.owner.ok('GET', `/api/meetings/${m.id}/minutes`)).quota;
  await sql`insert into event_minutes (tenant, meeting_id, occ, created_by, duration_sec, summary, decisions, todos) values ('default', ${m.id}, '', ${ctx.ownerId}, ${Math.ceil(q.capMin * 60)}, '한도 채움', '[]', '[]')`;
  await ctx.owner.ok('DELETE', `/api/meetings/${m.id}/minutes/rec`);
  const full = await ctx.staffA.client.req('POST', `/api/meetings/${m.id}/minutes/rec`, AUDIO_MODE);
  assert.equal(full.status, 429); assert.equal(full.body.error.code, 'minutes_quota');
  assert.equal((await ctx.staffA.client.ok('GET', `/api/meetings/${m.id}/minutes`)).canRecord, true, '녹음 권한은 있음(한도는 화면이 남은 분으로 안내)');
});
