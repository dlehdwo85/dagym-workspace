// #217 (대표 12/05 '무료 방식이 나올 때까지 기다림' · 데스크톱 추천안 · 손님은 동의 체크하면 포함 — 대표 '추천대로') AI 회의록 기본 = 기기 받아쓰기
// 가짜 엔진·가짜 요약만 씀(실제 브라우저 음성 인식·실제 AI 요약은 아님): '구조 시험 통과, 실제 연동 미확인' · 사람 이름은 시험 자료의 지어낸 이름
// ① 켜기 기본 = 기기 받아쓰기(3시간) · 녹음 받아쓰기는 운영사가 켠 회사만(403) · 다른 방식으로 다시 켜기 409 · 모두(손님 포함)에게 방식이 보임
// ② 줄 올리기: 회의 안 사람만 · 손님은 동의한 뒤에만 · 직원 [빼기] = 못 올리고 받아 적은 내 줄도 지움 · 다른 회사 404 · 이상한 글자 정리
// ③ 회의록 만들기: 켠 사람·주최자만(켜 둔 동안) · 울림 줄(다른 사람 기기에 같은 말) 하나만 · 같은 사람 말 이어 붙임 · 줄 지움 · 녹음 한도에 안 셈 · 받아쓰기 비용 없음
// ④ 회의가 끝나면 '회의록 만들기 대기' → 들어갔던 직원이 만듦 · AI 가 실패하면 대기로 되돌림 · 지난 회의 목록 표시
// ⑤ 시간이 지난 켜짐: 남은 글을 만들거나 버리기 전에는 새로 못 켬 · 버리면 줄 지움 · 1분 2,000자 · 정리 작업(7일·묶음 밖 줄)
// ⑥ 긴 회의는 45분씩 나눠 요약한 뒤 합침
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { BASE, Client, FAKE, bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, ctx, sql, other; const P = {};
const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const fakeState = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const say = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });
const SUMMARY = (s) => say(JSON.stringify({ summary: s, decisions: ['러닝머신 두 대 교체'], todos: [{ title: '교체 업체 연락', assignee: '이직원', due: null, detail: '' }] }));
const guest = () => new Client('guest');
const enter = async (c, id) => { const j = await c.ok('POST', `/api/meetings/${id}/join`); assert.equal(j.state, 'admitted'); assert.equal((await c.ok('POST', `/api/meetings/${id}/seen`, {})).state, 'joined'); };
const chat = (c, id) => c.ok('GET', `/api/meetings/${id}/chat`);
const tick = async () => { const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(r.status, 200); };
const gh = () => ({ 'x-guest-secret': P.g.secret });
const gPath = (rest = '') => `/api/meet/${P.code}/guest/${P.g.participantId}/minutes${rest}`;
const lines = (id) => sql`select l.speaker, l.body, l.guest, l.said_at from meeting_lines l where l.meeting_id = ${id} order by l.said_at, l.id`;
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
  other = await person('t_min217', '남의회사', 'boss@min217.test', '남대표');
  // 즉석 회의: 김대표 주최 · 이직원·최매니저 참가 · 손님 한 명(박직원은 회의 밖)
  const m = await ctx.owner.ok('POST', '/api/meetings', { kind: 'instant', title: '기기 받아쓰기 회의 217' });
  P.id = m.id; P.code = (await sql`select code from meetings where id = ${m.id}`)[0].code;
  await enter(ctx.owner, P.id); await enter(ctx.staffA.client, P.id); await enter(ctx.managerA.client, P.id);
  const g = await guest().ok('POST', `/api/meet/${P.code}/guest`, { name: '김손님' });
  await ctx.owner.ok('POST', `/api/meetings/${P.id}/lobby`, { action: 'admit', ids: [g.participantId] });
  P.g = g;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

test('① 켜기 기본 = 기기 받아쓰기 · 녹음 받아쓰기는 운영사가 켠 회사만 · 모두에게 방식이 보임', async () => {
  const a = await ctx.staffA.client.ok('GET', `/api/meetings/${P.id}/minutes`);
  assert.deepEqual([a.deviceReady, a.audioReady, a.sttReady, a.canRecord, a.rec, a.lines, a.pending, a.deviceMaxMin], [true, false, false, true, null, 0, null, 180]);
  const audio = await ctx.staffA.client.req('POST', `/api/meetings/${P.id}/minutes/rec`, { mode: 'audio' });
  assert.equal(audio.status, 403); assert.equal(audio.body.error.code, 'audio_off', '녹음 받아쓰기는 기본 꺼짐(운영사가 회사별로 켬)');
  assert.equal((await ctx.staffA.client.req('POST', `/api/meetings/${P.id}/minutes/rec`, { mode: 'video' })).status, 400);
  assert.equal((await other.req('POST', `/api/meetings/${P.id}/minutes/rec`, {})).status, 404, '다른 회사는 있는 줄도 모름');
  assert.equal((await ctx.staffB.client.req('POST', `/api/meetings/${P.id}/minutes/rec`, {})).status, 403, '회의 밖 직원은 못 켬');
  const s = await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes/rec`, {});
  assert.deepEqual([s.rec.mode, s.rec.name, s.rec.mine, s.maxSec], ['device', '이직원', true, 180 * 60], '방식을 안 고르면 기기 받아쓰기 · 3시간');
  const busy = await ctx.owner.req('POST', `/api/meetings/${P.id}/minutes/rec`, {});
  assert.equal(busy.status, 409); assert.match(busy.body.error.message, /이직원님이 이미/);
  assert.equal((await ctx.staffA.client.req('POST', `/api/meetings/${P.id}/minutes/rec`, { mode: 'audio' })).status, 403, '켜 둔 사람도 녹음 받아쓰기로는 못 바꿈(회사에서 안 씀)');
  const gc = (await guest().req('GET', `/api/meet/${P.code}/guest/${P.g.participantId}/chat`, undefined, gh())).body;
  assert.deepEqual([gc.rec?.mode, gc.rec?.name, gc.minutesOk], ['device', '이직원', null], '손님에게도 켜짐·방식이 보임 · 아직 동의 안 함');
  assert.ok((await chat(ctx.owner, P.id)).messages.some((x) => /각자 기기가 자기 말을 받아 적습니다\(녹음 파일 없음\)/.test(x.text)), '채팅 안내 줄');
  const fin = async (c) => (await c.ok('GET', `/api/meetings/${P.id}/minutes`)).canFinish;
  assert.deepEqual([await fin(ctx.staffA.client), await fin(ctx.owner), await fin(ctx.managerA.client)], [true, true, false], '끝낼 수 있는 사람 = 켠 사람·주최자');
});

test('② 줄 올리기: 회의 안 사람만 · 손님은 동의한 뒤에만 · 직원 [빼기]는 내 줄도 지움 · 다른 회사 404', async () => {
  const post = (c, ls) => c.req('POST', `/api/meetings/${P.id}/minutes/lines`, { lines: ls });
  const r1 = await post(ctx.staffA.client, [{ ago: 3000, text: '강남점 러닝머신 두 대를 다음 주에 바꾸기로 해요' }, { ago: 1000, text: '업체는\u0000 제가   연락하겠습니다' }]);
  assert.equal(r1.status, 200); assert.equal(r1.body.saved, 2);
  assert.equal((await post(ctx.owner, [{ ago: 2500, text: '강남점 러닝머신 두 대를 다음 주에 바꾸기로 해요' }])).body.saved, 1, '주최자 기기에 울림으로 들어간 같은 말');
  assert.equal((await post(ctx.owner, [{ ago: 0, text: '   ' }])).body.saved, 0, '빈 줄은 버림');
  assert.equal((await post(ctx.staffB.client, [{ ago: 0, text: '회의 밖에서 보낸 말' }])).status, 403, '회의 밖 직원');
  assert.equal((await other.req('POST', `/api/meetings/${P.id}/minutes/lines`, { lines: [{ ago: 0, text: '남의 회사' }] })).status, 404);
  assert.equal((await post(ctx.staffA.client, [{ ago: 200_000, text: '너무 오래 전' }])).status, 400, '2분 넘게 묵은 줄은 받지 않음');
  assert.equal((await post(ctx.staffA.client, Array.from({ length: 21 }, () => ({ ago: 0, text: '많음' })))).status, 400, '한 번에 20줄까지');
  // 손님: 동의 전에는 못 보냄 → 동의 → 보냄
  const gPost = (text) => guest().req('POST', gPath('/lines'), { lines: [{ ago: 0, text }] }, gh());
  const g0 = await gPost('저도 의견 하나 드리면 오전 설치가 좋겠습니다');
  assert.equal(g0.status, 403); assert.match(g0.body.error.message, /동의한 손님만/);
  assert.equal((await guest().req('POST', gPath(), { consent: true }, { 'x-guest-secret': 'wrong' })).status, 404, '손님 비밀값이 틀리면 없는 회의');
  assert.equal((await guest().req('POST', gPath(), { consent: true }, gh())).body.minutesOk, true);
  assert.equal((await gPost('저도 의견 하나 드리면 오전 설치가 좋겠습니다')).body.saved, 1);
  // 최매니저: 보낸 뒤 [빼기] → 받아 적은 줄도 지움 · 이후 못 보냄
  assert.equal((await post(ctx.managerA.client, [{ ago: 0, text: '이 말은 회의록에서 빼 주세요' }])).body.saved, 1);
  assert.equal((await ctx.managerA.client.ok('POST', `/api/meetings/${P.id}/minutes/me`, { consent: false })).minutesOk, false);
  const out = await post(ctx.managerA.client, [{ ago: 0, text: '뺀 뒤에 한 말' }]);
  assert.equal(out.status, 403); assert.match(out.body.error.message, /빼기를 골랐습니다/);
  const all = await lines(P.id);
  assert.ok(!all.some((l) => /빼 주세요|뺀 뒤/.test(l.body)), '뺀 사람 줄은 남지 않음');
  assert.deepEqual(all.map((l) => l.speaker).sort(), ['김대표', '김손님(손님)', '이직원', '이직원']);
  assert.ok(all.some((l) => l.body === '업체는 제가 연락하겠습니다'), '이상한 글자·여러 칸 띄움 정리');
  assert.equal(all.find((l) => l.guest).speaker, '김손님(손님)');
  assert.equal((await ctx.staffA.client.ok('GET', `/api/meetings/${P.id}/minutes`)).lines, 4, '받아 적은 줄 수');
  assert.equal((await chat(ctx.managerA.client, P.id)).minutesOk, false, '내 선택이 채팅 응답에 따라옴');
});

test('③ 회의록 만들기: 켠 사람·주최자만 · 울림 줄 하나만 · 같은 사람 말 이어 붙임 · 줄 지움 · 녹음 한도·받아쓰기 비용 없음', async () => {
  // 시각을 정해 둠(울림 줄은 1.5초 뒤 다른 사람 이름으로 같은 말)
  const t0 = new Date(Date.now() - 60_000);
  const at = (s) => new Date(t0.getTime() + s * 1000);
  await sql`update meeting_lines set said_at = ${at(0)} where meeting_id = ${P.id} and speaker = '이직원' and body like '강남점%'`;
  await sql`update meeting_lines set said_at = ${at(1.5)} where meeting_id = ${P.id} and speaker = '김대표'`;
  await sql`update meeting_lines set said_at = ${at(4)} where meeting_id = ${P.id} and speaker = '이직원' and body like '업체는%'`;
  await sql`update meeting_lines set said_at = ${at(10)} where meeting_id = ${P.id} and guest`;
  assert.equal((await ctx.managerA.client.req('POST', `/api/meetings/${P.id}/minutes/device`, {})).status, 403, '켜 둔 동안에는 켠 사람·주최자만');
  assert.equal((await ctx.staffB.client.req('POST', `/api/meetings/${P.id}/minutes/device`, {})).status, 403, '회의 밖 직원');
  assert.equal((await other.req('POST', `/api/meetings/${P.id}/minutes/device`, {})).status, 404);
  const q0 = (await ctx.staffA.client.ok('GET', `/api/meetings/${P.id}/minutes`)).quota.usedMin;
  const st0 = await fakeState();
  await queue([SUMMARY('러닝머신 교체 일정을 정했습니다.')]);
  const r = await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes/device`, {});
  assert.equal(r.ok, true); assert.equal(r.minutes.summary, '러닝머신 교체 일정을 정했습니다.'); assert.equal(r.minutes.durationSec, 10);
  assert.equal(r.quota.usedMin, q0, '기기 받아쓰기는 회사 월 녹음 한도에 안 셈');
  const st = await fakeState();
  assert.equal(st.openai.length, st0.openai.length, '받아쓰기 서비스는 부르지 않음');
  const body = st.anthropic.at(-1).body;
  assert.match(body.system, /자기 기기가 자기 말을 받아 적은 글/); assert.match(body.system, /회의: "기기 받아쓰기 회의 217"/); assert.match(body.system, /참석자: [^\n]*최매니저/);
  const ask = body.messages[0].content[0].text;
  assert.equal(ask.match(/러닝머신 두 대/g).length, 1, '울림 줄은 하나만');
  assert.match(ask, /이직원: 강남점 러닝머신 두 대를 다음 주에 바꾸기로 해요 업체는 제가 연락하겠습니다/, '같은 사람이 이어서 한 말은 한 줄로');
  assert.match(ask, /김손님\(손님\): 저도 의견 하나/);
  assert.ok(!/빼 주세요/.test(ask), '뺀 사람 말은 없음');
  const [row] = await sql`select source, stt_model, meeting_id from event_minutes where id = ${r.minutes.id}`;
  assert.deepEqual([row.source, row.stt_model, row.meeting_id], ['device', 'device', P.id]);
  assert.equal((await lines(P.id)).length, 0, '받아 적은 줄은 지움(회의록에 남음)');
  const [m] = await sql`select minutes_by, minutes_run, minutes_mode from meetings where id = ${P.id}`;
  assert.deepEqual([m.minutes_by, m.minutes_run, m.minutes_mode], [null, null, null]);
  const c = await chat(ctx.owner, P.id);
  assert.equal(c.rec, null); assert.ok(c.messages.some((x) => /AI 회의록을 만들었습니다/.test(x.text)));
  const [lg] = await sql`select data from meeting_log where meeting_id = ${P.id} and kind = 'minutes_done' order by at desc limit 1`;
  assert.deepEqual([lg.data.source, lg.data.lines, lg.data.echoes, lg.data.parts], ['device', 4, 1, 1]);
  const u = await sql`select purpose from ai_usage where user_id = ${ctx.staffA.id} and purpose in ('stt', 'minutes')`;
  assert.deepEqual(u.map((x) => x.purpose), ['minutes'], '요약만(받아쓰기 비용 없음)');
  assert.equal((await ctx.owner.ok('GET', `/api/meetings/${P.id}/minutes`)).items[0].id, r.minutes.id, '회의 화면 회의록 목록');
  assert.equal((await ctx.staffA.client.req('POST', `/api/meetings/${P.id}/minutes/device`, {})).status, 409, '같은 글로 두 번 못 만듦');
});

test("④ 회의가 끝나면 '회의록 만들기 대기' → 들어갔던 직원이 만듦 · AI 실패면 대기로 되돌림 · 지난 회의 표시", async () => {
  await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes/rec`, {});
  await ctx.staffA.client.ok('POST', `/api/meetings/${P.id}/minutes/lines`, { lines: [{ ago: 0, text: '다음 회의는 금요일 오전으로 하겠습니다' }] });
  await ctx.owner.ok('POST', `/api/meetings/${P.id}/end`, {});
  const a = await ctx.managerA.client.ok('GET', `/api/meetings/${P.id}/minutes`);
  assert.equal(a.rec, null, '회의가 끝나면 켜짐 내림');
  assert.deepEqual([a.pending?.lines, a.pending?.canMake, a.pending?.canDrop], [1, true, true], '들어갔던 직원은 만들거나 버릴 수 있음');
  assert.equal((await ctx.staffB.client.req('GET', `/api/meetings/${P.id}/minutes`)).status, 403, '안 들어온 직원은 못 봄');
  const past = (c) => c.ok('GET', '/api/meetings').then((o) => o.past.find((x) => x.id === P.id));
  assert.equal((await past(ctx.managerA.client)).minutesPending, true, '지난 회의 목록에 만들기 대기');
  assert.equal((await ctx.staffA.client.req('POST', `/api/meetings/${P.id}/minutes/lines`, { lines: [{ ago: 0, text: '끝난 뒤' }] })).status, 410, '끝난 회의에는 못 보냄');
  assert.equal((await ctx.staffA.client.req('POST', `/api/meetings/${P.id}/minutes/rec`, {})).status, 410);
  // AI 응답이 깨지면 글은 그대로 대기
  await queue([say('요약 아님')]);
  assert.equal((await ctx.managerA.client.req('POST', `/api/meetings/${P.id}/minutes/device`, {})).status, 502);
  assert.equal((await ctx.managerA.client.ok('GET', `/api/meetings/${P.id}/minutes`)).pending?.lines, 1, 'AI 가 실패해도 받아 적은 글은 남음');
  await queue([SUMMARY('다음 회의 날짜를 정했습니다.')]);
  const r = await ctx.managerA.client.ok('POST', `/api/meetings/${P.id}/minutes/device`, {});
  assert.equal(r.minutes.createdByName, '최매니저');
  assert.equal((await ctx.managerA.client.ok('GET', `/api/meetings/${P.id}/minutes`)).pending, null);
  assert.equal((await past(ctx.managerA.client)).minutesPending, false);
  assert.equal((await lines(P.id)).length, 0);
});

test('⑤ 시간이 지난 켜짐: 남은 글을 정리하기 전엔 새로 못 켬 · 버리면 줄 지움 · 1분 2,000자 · 정리 작업', async () => {
  const m = await ctx.owner.ok('POST', '/api/meetings', { kind: 'instant', title: '급한 회의 217' });
  await enter(ctx.owner, m.id); await enter(ctx.staffA.client, m.id);
  await ctx.staffA.client.ok('POST', `/api/meetings/${m.id}/minutes/rec`, {});
  const long = (ch) => ({ ago: 0, text: ch.repeat(500) });
  assert.equal((await ctx.owner.ok('POST', `/api/meetings/${m.id}/minutes/lines`, { lines: [long('가'), long('나'), long('다'), long('라')] })).saved, 4, '1분에 2,000자까지');
  const many = await ctx.owner.req('POST', `/api/meetings/${m.id}/minutes/lines`, { lines: [{ ago: 0, text: '하나 더' }] });
  assert.equal(many.status, 429); assert.equal(many.body.error.code, 'too_many');
  // 켠 사람이 사라져 3시간이 지남 → 켜짐은 내려가고 글은 남음
  await sql`update meetings set minutes_at = now() - interval '4 hours' where id = ${m.id}`;
  assert.equal((await chat(ctx.owner, m.id)).rec, null);
  assert.equal((await ctx.owner.ok('GET', `/api/meetings/${m.id}/minutes`)).pending?.lines, 4);
  const blocked = await ctx.owner.req('POST', `/api/meetings/${m.id}/minutes/rec`, {});
  assert.equal(blocked.status, 409); assert.equal(blocked.body.error.code, 'minutes_pending', '예전 글이 새 회의록에 섞이지 않게');
  assert.equal((await ctx.owner.req('POST', `/api/meetings/${m.id}/minutes/lines`, { lines: [{ ago: 0, text: '꺼진 뒤' }] })).status, 409, '꺼진 뒤에는 못 보냄');
  assert.equal((await ctx.staffA.client.ok('DELETE', `/api/meetings/${m.id}/minutes/rec`)).stopped, true, '켠 사람이 버림');
  assert.equal((await lines(m.id)).length, 0, '버리면 받아 적은 글도 지움');
  assert.ok((await chat(ctx.owner, m.id)).messages.some((x) => /받아 적은 글은 지웠습니다/.test(x.text)));
  const s = await ctx.owner.ok('POST', `/api/meetings/${m.id}/minutes/rec`, {});
  assert.equal(s.rec.name, '김대표');
  // 정리 작업: 7일 지난 줄 · 지금 묶음이 아닌 10분 지난 줄은 지움 · 지금 묶음의 새 줄은 둠
  const [{ minutes_run: run }] = await sql`select minutes_run from meetings where id = ${m.id}`;
  const base = { meeting_id: m.id, speaker: '김대표', guest: false, said_at: new Date() };
  await sql`insert into meeting_lines ${sql([
    { ...base, run_id: run, body: '지금 묶음 새 줄', created_at: new Date() },
    { ...base, run_id: run, body: '지금 묶음 8일 된 줄', created_at: new Date(Date.now() - 8 * 86400_000) },
    { ...base, run_id: randomUUID(), body: '묶음 밖 20분 된 줄', created_at: new Date(Date.now() - 20 * 60_000) },
    { ...base, run_id: randomUUID(), body: '묶음 밖 방금 들어온 줄', created_at: new Date() },
  ])}`;
  await tick();
  assert.deepEqual((await lines(m.id)).map((l) => l.body).sort(), ['묶음 밖 방금 들어온 줄', '지금 묶음 새 줄']);
  P.m2 = m.id; P.run2 = run;
});

test('⑥ 긴 회의는 45분씩 나눠 요약한 뒤 한 번 더 합침', async () => {
  const id = P.m2;
  await sql`delete from meeting_lines where meeting_id = ${id}`;
  const t0 = Date.now() - 70 * 60_000;
  const [pa] = await sql`select id from meeting_participants where meeting_id = ${id} and user_id = ${ctx.ownerId}`;
  const [pb] = await sql`select id from meeting_participants where meeting_id = ${id} and user_id = ${ctx.staffA.id}`;
  const row = (min, p, speaker, body) => ({ meeting_id: id, run_id: P.run2, participant_id: p, speaker, guest: false, said_at: new Date(t0 + min * 60_000), body });
  await sql`insert into meeting_lines ${sql([row(0, pa.id, '김대표', '첫 안건은 회원 안내문입니다'), row(30, pb.id, '이직원', '안내문은 이번 주에 붙이겠습니다'), row(60, pa.id, '김대표', '두 번째 안건은 설치 날짜입니다')])}`;
  await queue([SUMMARY('앞부분 요약'), SUMMARY('뒷부분 요약'), SUMMARY('회원 안내문과 설치 날짜를 정했습니다.')]);
  const n0 = (await fakeState()).anthropic.length;
  const r = await ctx.owner.ok('POST', `/api/meetings/${id}/minutes/device`, {});
  assert.equal(r.minutes.summary, '회원 안내문과 설치 날짜를 정했습니다.'); assert.equal(r.minutes.durationSec, 3600);
  const st = await fakeState();
  assert.equal(st.anthropic.length - n0, 3, '앞 45분·뒤 부분·합치기 = 3번');
  assert.match(st.anthropic.at(-3).body.system, /1\/2 부분/); assert.match(st.anthropic.at(-2).body.system, /2\/2 부분/);
  assert.match(st.anthropic.at(-1).body.system, /하나의 회의록으로 합치고/);
  const [lg] = await sql`select data from meeting_log where meeting_id = ${id} and kind = 'minutes_done' order by at desc limit 1`;
  assert.equal(lg.data.parts, 2);
  const [{ n }] = await sql`select count(*)::int n from event_minutes where meeting_id = ${id} and source = 'device'`;
  assert.equal(n, 1);
});
