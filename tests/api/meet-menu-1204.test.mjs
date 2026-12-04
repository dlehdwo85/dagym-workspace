// 12/04 대표 승인 — 화상회의 메뉴(/meetings)·대화방 [회의]·사용량(가짜 엔진 — 실제 영상 서버는 운영 키로 따로 확인)
// ① 기능이 꺼진 회사: 목록·사용량·대화방 [회의] 모두 404 · 화면 표시(features.meetings)도 꺼짐
// ② 목록에는 내가 볼 수 있는 것만: 예정(화상회의가 붙은 일정 — 참석자·주인만) · 진행 중(대화방 구성원·바로 회의는 연 사람과 들어간 사람만) · 남의 비공개 일정 이름이 새지 않음
// ③ 대화방 [회의]: 회의 주소가 그 방에 메시지로 한 번 · 방에 없는 사람·다른 회사는 404
// ④ 지난 회의: 참가 기록 기준 · 회의록이 있으면 표시 · 지금은 볼 수 없는 일정의 회의는 이름 없이
// ⑤ 사용량: 나갈 때 머문 초가 그날에 쌓임 → 회사 '이번 달 사람·분'(지난달 비교) · 사용량 메뉴 권한이 없는 사람에게는 없는 화면(404)
// ⑥ 플랫폼 운영: 전체 합계 · 포함량 대비 % · 포함량 바꾸기 · 80% 를 넘으면 운영자 알림 달마다 한 번 · 운영자가 아니면 404
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, on2, off; const P = {};
const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
const tick = async () => { const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(r.status, 200); return r.json(); };
/** 다른 회사 사람(가입 절차 없이 바로) — 쿠키로 부르는 작은 도우미 */
async function person(tenant, company, email, name) {
  await sql`insert into tenants (id, name) values (${tenant}, ${company}) on conflict do nothing`;
  const [u] = await sql`insert into users (email, name, role, status, tenant) values (${email}, ${name}, 'owner', 'active', ${tenant}) returning id`;
  const token = randomBytes(32).toString('base64url');
  await sql`insert into sessions (id, user_id, client, expires_at) values (${createHash('sha256').update(token).digest('hex')}, ${u.id}, 'web', now() + interval '1 day')`;
  const cookie = `wos_session=${token}`;
  const req = async (method, path, body) => {
    const r = await fetch(`${BASE}${path}`, { method, headers: { cookie, origin: BASE, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, body: json };
  };
  return { id: u.id, cookie, req };
}
const overview = (c) => c.ok('GET', '/api/meetings');
/** 들어가서(입장권) '있음' 신호까지 = 참가 기록이 시작됨 */
const enter = async (c, id) => { const j = await c.ok('POST', `/api/meetings/${id}/join`); assert.equal(j.state, 'admitted'); assert.equal((await c.ok('POST', `/api/meetings/${id}/seen`, {})).state, 'joined'); };
const leave = async (c, id) => assert.equal((await c.ok('POST', `/api/meetings/${id}/seen`, { leave: true })).state, 'left');
/** 그 사람이 n분 전에 들어온 것으로(머문 시간을 만들기 위해) */
const backdate = (meetingId, userId, min) => sql`update meeting_participants set last_joined_at = now() - make_interval(mins => ${min}) where meeting_id = ${meetingId} and user_id = ${userId}`;

before(async () => {
  await resetDb(); sql = testDb();
  srv = await startServer({ FEATURE_MEETINGS: '1', MEETING_ENGINE: 'fake', MEETINGS_TENANTS: 'default,t_on2' });
  ctx = await bootstrap();
  on2 = await person('t_on2', '켜진남의회사', 'boss@on2-meet.test', '남대표');
  off = await person('t_off', '꺼진회사', 'boss@off-meet.test', '꺼진대표');
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('① 기능이 꺼진 회사: 목록·사용량·대화방 [회의] 404 · 화면 표시도 꺼짐 / 켜진 회사는 빈 목록', async () => {
  assert.equal((await off.req('GET', '/api/meetings')).status, 404);
  assert.equal((await off.req('GET', '/api/meetings/usage')).status, 404);
  const [room] = await sql`insert into chat_rooms (tenant, kind, name, created_by) values ('t_off', 'group', '꺼진 방', ${off.id}) returning id`;
  await sql`insert into chat_members (room_id, user_id) values (${room.id}, ${off.id})`;
  assert.equal((await off.req('POST', `/api/chat/rooms/${room.id}/meeting`, {})).status, 404, '내 방이어도 기능이 꺼져 있으면 없음');
  assert.equal((await sql`select 1 from meetings where tenant = 't_off'`).length, 0);
  const offPage = await off.req('GET', '/meetings');
  assert.ok(String(offPage.body).includes('\\"meetings\\":false') && !String(offPage.body).includes('data-testid="meetings-home"'), '꺼진 회사는 화면도 없음');
  const onPage = await fetch(`${BASE}/meetings`, { headers: { cookie: ctx.owner.cookie } });
  assert.equal(onPage.status, 200); assert.ok((await onPage.text()).includes('\\"meetings\\":true'));
  const o = await on2.req('GET', '/api/meetings');
  assert.equal(o.status, 200); assert.deepEqual([o.body.live, o.body.upcoming, o.body.past, o.body.upcomingDays], [[], [], [], 30]);
  assert.equal((await fetch(`${BASE}/api/meetings`)).status, 401, '로그인 없이 목록 없음');
});

test('② 예정 회의: 화상회의가 붙은 일정 가운데 내가 볼 수 있는 것만 · 남의 비공개 일정 이름이 새지 않음', async () => {
  const cal = (await ctx.owner.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'personal').id;
  P.e1 = (await ctx.owner.ok('POST', '/api/events', { calendarId: cal, title: '주간 화상 점검 1204', start: iso(60), end: iso(120), attendeeIds: [ctx.staffA.id] })).id;
  P.e2 = (await ctx.owner.ok('POST', '/api/events', { calendarId: cal, title: '비공개 인사 면담 1204', start: iso(180), end: iso(240), isPrivate: true })).id;
  P.e3 = (await ctx.owner.ok('POST', '/api/events', { calendarId: cal, title: '화상 없는 일정 1204', start: iso(90), end: iso(150), attendeeIds: [ctx.staffA.id] })).id;
  P.m1 = (await ctx.owner.ok('PUT', `/api/events/${P.e1}/meeting`, { on: true })).meeting;
  P.m2 = (await ctx.owner.ok('PUT', `/api/events/${P.e2}/meeting`, { on: true })).meeting;
  const o = await overview(ctx.owner);
  assert.deepEqual(o.upcoming.map((x) => x.title), ['주간 화상 점검 1204', '비공개 인사 면담 1204'], '시간 순 · 화상회의가 없는 일정은 없음');
  const u1 = o.upcoming[0];
  assert.deepEqual([u1.id, u1.path, u1.eventId, u1.mine, u1.live, u1.people], [P.m1.id, `/meet/${P.m1.code}`, P.e1, true, false, 1]);
  const a = await overview(ctx.staffA.client);
  assert.deepEqual(a.upcoming.map((x) => [x.title, x.mine]), [['주간 화상 점검 1204', true]], '참석자는 그 일정만');
  for (const who of [ctx.staffA, ctx.staffB, ctx.managerA]) {
    const v = await overview(who.client);
    const from = new Date(Date.now() - 3600_000).toISOString(), to = new Date(Date.now() + 31 * 86400_000).toISOString();
    const visible = new Set((await who.client.ok('GET', `/api/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)).events.filter((e) => !e.masked).map((e) => e.id));
    assert.ok(v.upcoming.every((x) => visible.has(x.eventId)), '캘린더에서 볼 수 있는 일정만');
    assert.ok(!JSON.stringify(v).includes('비공개 인사 면담'), '남의 비공개 일정 이름·회의 주소 없음');
    assert.ok(!JSON.stringify(v).includes(P.m2.code));
  }
  assert.deepEqual((await overview(ctx.staffB.client)).upcoming, [], '참석자가 아닌 다른 지점 직원에게는 없음');
  const x = await on2.req('GET', '/api/meetings');
  assert.ok(!JSON.stringify(x.body).includes('1204'), '다른 회사에는 아무것도 없음');
});

test('③ 대화방 [회의]: 회의 주소를 방에 한 번 올림 · 방에 없는 사람·다른 회사 404 · 진행 중 띠는 들어갈 수 있는 사람에게만', async () => {
  P.dm = (await ctx.owner.ok('POST', '/api/chat/rooms', { kind: 'dm', userId: ctx.staffA.id })).id;
  const r = await ctx.owner.ok('POST', `/api/chat/rooms/${P.dm}/meeting`, {});
  assert.deepEqual([r.created, r.posted, r.title, r.path, r.url], [true, true, '1:1 화상회의', `/meet/${r.code}`, `${BASE}/meet/${r.code}`]);
  P.rm = r;
  const msgs = await sql`select body, author_id from chat_messages where room_id = ${P.dm} and deleted_at is null order by created_at`;
  assert.equal(msgs.length, 1); assert.ok(msgs[0].body.includes(r.url) && msgs[0].author_id === ctx.ownerId, '누른 사람 이름으로 회의 주소 메시지');
  const again = await ctx.staffA.client.ok('POST', `/api/chat/rooms/${P.dm}/meeting`, {});
  assert.deepEqual([again.id, again.created, again.posted], [r.id, false, false], '같은 방은 같은 회의 · 10분 안에 또 올리지 않음');
  assert.equal((await sql`select 1 from chat_messages where room_id = ${P.dm}`).length, 1);
  assert.equal((await ctx.staffB.client.req('POST', `/api/chat/rooms/${P.dm}/meeting`, {})).status, 404, '방에 없는 사람');
  assert.equal((await on2.req('POST', `/api/chat/rooms/${P.dm}/meeting`, {})).status, 404, '다른 회사');
  assert.equal((await ctx.owner.req('POST', '/api/chat/rooms/not-a-room/meeting', {})).status, 404);
  // 단체 대화방: 회의 이름 = 방 이름
  P.grp = (await ctx.owner.ok('POST', '/api/chat/rooms', { kind: 'group', name: '기획 회의방', userIds: [ctx.staffA.id, ctx.managerA.id] })).id;
  const g = await ctx.managerA.client.ok('POST', `/api/chat/rooms/${P.grp}/meeting`, {});
  assert.deepEqual([g.title, g.posted], ['기획 회의방', true]); P.gm = g;

  // 진행 중: 대표가 1:1 회의에 들어감 → 그 방 사람(직원 A)에게만 '참여' 띠
  await ctx.owner.ok('POST', `/api/meetings/${r.id}/join`);
  const mine = (await overview(ctx.owner)).live;
  assert.deepEqual(mine.map((x) => [x.id, x.title, x.kind, x.inside, x.path]), [[r.id, '1:1 화상회의', 'room', 1, r.path]]);
  assert.deepEqual((await overview(ctx.staffA.client)).live.map((x) => x.id), [r.id]);
  for (const who of [ctx.staffB, ctx.managerA]) assert.deepEqual((await overview(who.client)).live, [], '방에 없는 사람에게는 진행 중 띠 없음');
  // 바로 회의: 주소를 받은 사람만 아는 회의 — 연 사람과 들어간 적 있는 사람에게만
  P.inst = await ctx.owner.ok('POST', '/api/meetings', { kind: 'instant', title: '급한 조율 1204' });
  await ctx.owner.ok('POST', `/api/meetings/${P.inst.id}/join`);
  assert.ok((await overview(ctx.owner)).live.some((x) => x.id === P.inst.id && x.kindLabel === '바로 회의'));
  const b = await overview(ctx.staffB.client);
  assert.ok(!JSON.stringify(b).includes('급한 조율') && !JSON.stringify(b).includes(P.inst.code), '주소를 모르는 사람에게는 없음');
  await ctx.staffB.client.ok('POST', `/api/meetings/${P.inst.id}/join`);
  assert.deepEqual((await overview(ctx.staffB.client)).live.map((x) => [x.id, x.inside]), [[P.inst.id, 2]], '들어간 뒤에는 보임');
  // 남의 비공개 일정 회의가 진행 중이어도 이름·주소가 새지 않음 · 참석 일정 회의는 예정 줄에 '진행 중'
  await ctx.owner.ok('POST', `/api/meetings/${P.m2.id}/join`);
  await ctx.owner.ok('POST', `/api/meetings/${P.m1.id}/join`);
  const a = await overview(ctx.staffA.client);
  assert.ok(!JSON.stringify(a).includes('비공개 인사 면담') && !JSON.stringify(a).includes(P.m2.code));
  assert.ok(a.live.some((x) => x.id === P.m1.id && x.title === '주간 화상 점검 1204') && a.upcoming.find((x) => x.id === P.m1.id).live === true);
  // 다른 회사의 진행 중 회의는 서로 안 보임
  const om = await on2.req('POST', '/api/meetings', { kind: 'instant', title: '남의 진행 회의' });
  assert.equal(om.status, 200); P.om = om.body;
  assert.equal((await on2.req('POST', `/api/meetings/${om.body.id}/join`)).status, 200);
  assert.deepEqual((await on2.req('GET', '/api/meetings')).body.live.map((x) => x.id), [om.body.id]);
  for (const c of [ctx.owner, ctx.staffA.client, ctx.staffB.client]) assert.ok(!JSON.stringify(await overview(c)).includes('남의 진행 회의'));
});

test('④ 지난 회의: 참가 기록 기준 · 회의록 표시 · 지금은 볼 수 없는 일정의 회의는 이름 없이', async () => {
  // 1:1 대화방 회의: 대표만 10분 머물다 나감(직원 A 는 들어간 적 없음)
  assert.equal((await ctx.owner.ok('POST', `/api/meetings/${P.rm.id}/seen`, {})).state, 'joined');
  await backdate(P.rm.id, ctx.ownerId, 10);
  await leave(ctx.owner, P.rm.id);
  const o = await overview(ctx.owner);
  assert.ok(!o.live.some((x) => x.id === P.rm.id), '아무도 없으면 진행 중 띠에서 빠짐');
  const pr = o.past.find((x) => x.id === P.rm.id);
  assert.deepEqual([pr.title, pr.kind, pr.joined, pr.myMinutes, pr.people, pr.roomId, pr.open, pr.path, pr.hidden], ['1:1 화상회의', 'room', true, 10, 1, P.dm, true, P.rm.path, false]);
  assert.ok(!(await overview(ctx.staffA.client)).past.some((x) => x.id === P.rm.id), '들어간 적 없는 사람의 지난 회의에는 없음');
  // 일정 회의: 대표·직원 A 가 들어왔다 나감 → 둘 다 지난 회의 · 회의록이 생기면 표시
  assert.equal((await ctx.owner.ok('POST', `/api/meetings/${P.m1.id}/seen`, {})).state, 'joined');
  await enter(ctx.staffA.client, P.m1.id);
  await backdate(P.m1.id, ctx.staffA.id, 4);
  await leave(ctx.staffA.client, P.m1.id); await leave(ctx.owner, P.m1.id);
  const a1 = (await overview(ctx.staffA.client)).past.find((x) => x.id === P.m1.id);
  assert.deepEqual([a1.title, a1.eventId, a1.minutes, a1.myMinutes, a1.people, a1.hidden], ['주간 화상 점검 1204', P.e1, false, 4, 2, false]);
  await sql`insert into event_minutes (tenant, event_id, created_by, summary) values ('default', ${P.e1}, ${ctx.ownerId}, '요약')`;
  assert.equal((await overview(ctx.staffA.client)).past.find((x) => x.id === P.m1.id).minutes, true, '회의록이 있으면 링크 표시');
  // 참석자에서 빠지고 일정이 비공개가 되면: 내 참가 기록은 남지만 일정 이름·링크는 없음
  await sql`delete from event_attendees where event_id = ${P.e1} and user_id = ${ctx.staffA.id}`;
  await sql`update events set is_private = true where id = ${P.e1}`;
  const a2 = await overview(ctx.staffA.client); const h = a2.past.find((x) => x.id === P.m1.id);
  assert.deepEqual([h.title, h.hidden, h.eventId, h.path, h.minutes, h.open], ['일정 회의', true, null, null, false, false]);
  assert.ok(!JSON.stringify(a2).includes('주간 화상 점검') && !JSON.stringify(a2).includes(P.m1.code), '볼 수 없게 된 일정의 이름·주소가 새지 않음');
  assert.equal((await overview(ctx.owner)).past.find((x) => x.id === P.m1.id).title, '주간 화상 점검 1204', '주인에게는 그대로');
  // 끝낸 회의: 다시 들어가기 없음
  await leave(ctx.staffB.client, P.inst.id).catch(() => {});
  await ctx.owner.ok('POST', `/api/meetings/${P.inst.id}/end`, {});
  const e = (await overview(ctx.owner)).past.find((x) => x.id === P.inst.id);
  assert.deepEqual([e.title, e.open, e.path, e.kindLabel], ['급한 조율 1204', false, null, '바로 회의']);
  assert.ok(!(await overview(ctx.managerA.client)).past.some((x) => x.id === P.inst.id), '관계없는 사람의 지난 회의에는 없음');
});

test('⑤ 회사 사용량: 머문 초가 나간 날에 쌓임 → 이번 달 사람·분 · 지난달 비교 · 사용량 메뉴 권한이 없는 사람 404', async () => {
  const rows = await sql`select tenant, seconds::int as seconds, sessions from meeting_usage_daily order by tenant`;
  const d = rows.find((x) => x.tenant === 'default');
  assert.ok(d && d.seconds >= 14 * 60 && d.seconds < 15 * 60 && d.sessions >= 2, `대표 10분 + 직원 A 4분이 쌓임(${JSON.stringify(rows)})`);
  assert.ok(!rows.some((x) => x.tenant === 't_off'));
  // 남은 사람을 모두 내보내 숫자를 고정
  for (const [c, id] of [[ctx.owner, P.m2.id]]) await leave(c, id).catch(() => {});
  await sql`update meeting_participants set state = 'left', left_at = now() where state in ('admitted', 'joined') and meeting_id in (select id from meetings where tenant = 'default')`;
  const u = await ctx.owner.ok('GET', '/api/meetings/usage');
  assert.deepEqual([u.minutes, u.prevMinutes, u.liveNow], [14, 0, 0]); assert.match(u.month, /^\d{4}-\d{2}$/); assert.equal(u.estGb, 0.2, '전송량 추정 = 사람·분 × 11MB');
  // 지난달 기록이 있으면 비교 한 줄
  await sql`insert into meeting_usage_daily (tenant, day, seconds, sessions) values ('default', ((date_trunc('month', (now() at time zone 'Asia/Seoul')) - interval '1 day')::date), 1800, 3)`;
  const u2 = await ctx.owner.ok('GET', '/api/meetings/usage');
  assert.deepEqual([u2.minutes, u2.prevMinutes], [14, 30]); assert.notEqual(u2.prevMonth, u2.month);
  // 지금 회의 안에 있는 사람의 진행 중 시간도 더함
  const live = await ctx.owner.ok('POST', '/api/meetings', { kind: 'instant', title: '진행 중 사용량' });
  await enter(ctx.owner, live.id); await backdate(live.id, ctx.ownerId, 6);
  const u3 = await ctx.owner.ok('GET', '/api/meetings/usage');
  assert.deepEqual([u3.minutes, u3.liveNow], [20, 1]);
  await leave(ctx.owner, live.id);
  assert.deepEqual([(await ctx.owner.ok('GET', '/api/meetings/usage')).minutes, (await sql`select seconds::int s from meeting_usage_daily where tenant = 'default' order by day desc limit 1`)[0].s >= 20 * 60], [20, true]);
  // 사용량 메뉴 권한이 없는 직원은 못 봄 · 다른 회사 숫자는 섞이지 않음
  assert.equal((await ctx.staffA.client.req('GET', '/api/meetings/usage')).status, 404, '사용량·요금제 메뉴가 없는 직원');
  const x = await on2.req('GET', '/api/meetings/usage');
  assert.equal(x.status, 200); assert.equal(x.body.prevMinutes, 0); assert.ok(x.body.minutes <= 1);
});

test('⑥ 플랫폼 운영: 전체 합계 · 포함량 대비 % · 포함량 바꾸기 · 80% 넘으면 운영자 알림 달마다 한 번 · 운영자가 아니면 404', async () => {
  for (const who of [ctx.staffA, ctx.managerA]) assert.equal((await who.client.req('GET', '/api/platform/meetings')).status, 404, '운영자가 아니면 없음');
  assert.equal((await on2.req('GET', '/api/platform/meetings')).status, 404, '다른 회사 대표도 없음');
  assert.equal((await ctx.staffA.client.req('PUT', '/api/platform/meetings', { minutes: 1, gb: 1 })).status, 404);
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`; // 시험 기본 회사 대표 = 플랫폼 운영자
  // 다른 회사도 조금 사용
  await sql`update meeting_participants set last_joined_at = now() - interval '3 minutes', first_joined_at = now() - interval '3 minutes', state = 'joined' where meeting_id = ${P.om.id}`;
  assert.equal((await on2.req('POST', `/api/meetings/${P.om.id}/seen`, { leave: true })).status, 200);
  const p = await ctx.owner.ok('GET', '/api/platform/meetings');
  assert.equal(p.enabled, true);
  assert.deepEqual([p.minutes, p.prevMinutes, p.included, p.alertPct, p.mbPerMinute, p.alerted], [23, 30, { minutes: 5000, gb: 50, custom: false }, 80, 11, null]);
  assert.deepEqual(p.tenants.map((t) => [t.tenant, t.minutes, t.prevMinutes]), [['default', 20, 30], ['t_on2', 3, 0]], '회사별 · 많이 쓴 순');
  assert.equal(p.tenants[1].name, '켜진남의회사');
  assert.deepEqual([p.pctMinutes, p.pct], [0, 0]); // 23분 / 5,000분
  const t0 = await tick();
  assert.equal((await sql`select 1 from notifications where type = 'usage_alert' and title like '화상회의 사용량%'`).length, 0, `80% 아래에서는 알림 없음(${JSON.stringify(t0).slice(0, 80)})`);
  // 포함량을 운영자가 넣음(잘못된 값은 거절)
  assert.equal((await ctx.owner.req('PUT', '/api/platform/meetings', { minutes: 0, gb: 50 })).status, 400);
  assert.equal((await on2.req('PUT', '/api/platform/meetings', { minutes: 1, gb: 1 })).status, 404);
  const s = await ctx.owner.ok('PUT', '/api/platform/meetings', { minutes: 25, gb: 50 });
  assert.deepEqual(s.included, { minutes: 25, gb: 50, custom: true });
  const p2 = await ctx.owner.ok('GET', '/api/platform/meetings');
  assert.deepEqual([p2.pctMinutes, p2.pct, p2.included.custom], [92, 92, true]);
  // 80% 를 넘음 → 플랫폼 운영자에게 한 번
  await tick();
  const ns = await sql`select user_id, title, body, link from notifications where type = 'usage_alert' and title like '화상회의 사용량%'`;
  assert.equal(ns.length, 1); assert.deepEqual([ns[0].user_id, ns[0].title, ns[0].link], [ctx.ownerId, '화상회의 사용량이 포함량의 92% 입니다', '/platform?tab=company#meeting-usage']);
  assert.ok(ns[0].body.includes('23분') && ns[0].body.includes('25분'));
  await tick(); await tick();
  assert.equal((await sql`select 1 from notifications where type = 'usage_alert' and title like '화상회의 사용량%'`).length, 1, '같은 달에는 다시 보내지 않음');
  const p3 = await ctx.owner.ok('GET', '/api/platform/meetings');
  assert.equal(p3.alerted.pct, 92); assert.ok(p3.alerted.at);
  // 전송량 추정이 포함량을 넘는 쪽이 더 크면 그 값이 기준
  await ctx.owner.ok('PUT', '/api/platform/meetings', { minutes: 5000, gb: 0.1 });
  const p4 = await ctx.owner.ok('GET', '/api/platform/meetings');
  assert.equal(p4.estGb, 0.2); assert.deepEqual([p4.pctMinutes, p4.pctGb, p4.pct], [0, 200, 200]);
});
