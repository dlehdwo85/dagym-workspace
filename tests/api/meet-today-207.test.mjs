// #207(대표 승인 12/05) 홈 화상회의 입구 — GET /api/meetings?today=1 (가짜 엔진 — 실제 영상 서버는 운영에서 확인)
// ① 꺼진 회사 404 · 로그인 없이 401 · 켜진 회사 빈 값
// ② 오늘(서울) 남은 화상회의 일정만: 내일 일정·화상회의 없는 일정·끝난 일정은 없음 · 10분 안에 시작하면 soon · 남의 비공개 일정은 이름도 없음
// ③ 진행 중: 회의 메뉴와 같은 규칙(일정 회의는 그 일정을 볼 수 있는 사람만 · 바로 회의는 연 사람·들어간 사람만) · 칸 숫자는 같은 회의를 한 번만
// ④ 다른 회사는 아무것도 못 봄
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, on2, off; const P = {};
const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
const today = (c) => c.ok('GET', '/api/meetings?today=1');
/** 서울 날짜로 오늘 끝(내일 0시)까지 남은 분 */
const minsLeftToday = () => {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  return (new Date(`${d}T00:00:00+09:00`).getTime() + 86_400_000 - Date.now()) / 60000;
};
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
const enter = async (c, id) => { assert.equal((await c.ok('POST', `/api/meetings/${id}/join`)).state, 'admitted'); assert.equal((await c.ok('POST', `/api/meetings/${id}/seen`, {})).state, 'joined'); };

before(async () => {
  await resetDb(); sql = testDb();
  srv = await startServer({ FEATURE_MEETINGS: '1', MEETING_ENGINE: 'fake', MEETINGS_TENANTS: 'default,t_on2' });
  ctx = await bootstrap();
  on2 = await person('t_on2', '켜진남의회사', 'boss@on2-today.test', '남대표');
  off = await person('t_off', '꺼진회사', 'boss@off-today.test', '꺼진대표');
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('① 꺼진 회사 404 · 로그인 없이 401 · 켜진 회사 빈 값', async () => {
  assert.equal((await off.req('GET', '/api/meetings?today=1')).status, 404);
  assert.equal((await fetch(`${BASE}/api/meetings?today=1`)).status, 401);
  const o = await on2.req('GET', '/api/meetings?today=1');
  assert.equal(o.status, 200);
  assert.deepEqual([o.body.live, o.body.today, o.body.count, o.body.soonMin], [[], [], 0, 10]);
  assert.equal(o.body.past, undefined, '홈용은 지난 회의를 읽지 않음');
});

// 서울 자정 20분 전부터는 '오늘 남은 일정'을 만들 자리가 없어 ②③을 건너뜀
const lateNight = minsLeftToday() < 20;
test('② 오늘 남은 화상회의 일정만 · 10분 안이면 soon · 남의 비공개 일정 이름 없음', { skip: lateNight }, async () => {
  const left = minsLeftToday();
  const cal = (await ctx.owner.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'personal').id;
  const mk = async (title, start, end, extra = {}, meet = true) => {
    const id = (await ctx.owner.ok('POST', '/api/events', { calendarId: cal, title, start: iso(start), end: iso(end), ...extra })).id;
    return { id, m: meet ? (await ctx.owner.ok('PUT', `/api/events/${id}/meeting`, { on: true })).meeting : null };
  };
  P.soon = await mk('곧 시작 회의 207', 5, Math.min(65, left - 1), { attendeeIds: [ctx.staffA.id] });
  P.later = left > 40 ? await mk('오늘 나중 회의 207', 30, Math.min(90, left - 1), { attendeeIds: [ctx.staffA.id] }) : null;
  P.priv = await mk('비공개 면담 207', 7, Math.min(40, left - 1), { isPrivate: true });
  P.tomorrow = await mk('내일 회의 207', Math.ceil(left) + 60, Math.ceil(left) + 120, { attendeeIds: [ctx.staffA.id] });
  P.ended = await mk('끝난 회의 207', -90, -30, { attendeeIds: [ctx.staffA.id] });
  P.nomeet = await mk('화상 없는 일정 207', 6, 50, { attendeeIds: [ctx.staffA.id] }, false);

  const o = await today(ctx.owner);
  const titles = o.today.map((x) => x.title);
  assert.deepEqual(titles, ['곧 시작 회의 207', '비공개 면담 207', ...(P.later ? ['오늘 나중 회의 207'] : [])], '시작 순 · 내일·끝난·화상 없는 일정은 없음');
  const s = o.today[0];
  assert.deepEqual([s.id, s.path, s.live, s.soon], [P.soon.m.id, `/meet/${P.soon.m.code}`, false, true], '10분 안 = 곧 시작');
  if (P.later) assert.equal(o.today.find((x) => x.title === '오늘 나중 회의 207').soon, false, '30분 뒤는 곧 시작 아님');
  assert.equal(o.count, o.today.length, '진행 중 없음 → 칸 숫자 = 오늘 남은 일정 회의');
  assert.deepEqual(o.live, []);

  const a = await today(ctx.staffA.client);
  assert.deepEqual(a.today.map((x) => x.title), ['곧 시작 회의 207', ...(P.later ? ['오늘 나중 회의 207'] : [])], '참석자는 자기 일정만');
  assert.ok(!JSON.stringify(a).includes('비공개 면담') && !JSON.stringify(a).includes(P.priv.m.code), '남의 비공개 일정 이름·주소 없음');
  for (const who of [ctx.staffB, ctx.managerA]) {
    const v = await today(who.client);
    assert.ok(!JSON.stringify(v).includes('207'), '초대받지 않은 사람에게는 없음');
  }
});

test('③ 진행 중: 볼 수 있는 사람만 · 칸 숫자는 같은 회의를 한 번만', { skip: lateNight }, async () => {
  await enter(ctx.staffA.client, P.soon.m.id); // 참석자가 들어옴 → 일정 회의가 진행 중
  const o = await today(ctx.owner);
  assert.deepEqual(o.live.map((x) => [x.id, x.title, x.inside, x.kindLabel]), [[P.soon.m.id, '곧 시작 회의 207', 1, '일정 회의']]);
  const row = o.today.find((x) => x.id === P.soon.m.id);
  assert.deepEqual([row.live, row.soon], [true, false], '진행 중이면 곧 시작으로 따로 띄우지 않음');
  assert.equal(o.count, o.today.length, '진행 중인 일정 회의는 한 번만 셈');
  assert.equal(Object.keys(o.live[0]).sort().join(','), 'id,inside,kindLabel,path,title', '홈에는 필요한 칸만');

  // 바로 회의: 연 사람·들어간 사람만
  const inst = await ctx.staffB.client.ok('POST', '/api/meetings', { kind: 'instant' });
  await enter(ctx.staffB.client, inst.id);
  const b = await today(ctx.staffB.client);
  assert.deepEqual(b.live.map((x) => [x.id, x.kindLabel]), [[inst.id, '바로 회의']]);
  assert.equal(b.count, 1, '오늘 일정 회의는 없고 진행 중 바로 회의 1');
  const o2 = await today(ctx.owner);
  assert.ok(!o2.live.some((x) => x.id === inst.id), '주소를 받지 않은 사람에게 남의 바로 회의는 없음');
  assert.equal(o2.count, o.count, '숫자도 그대로');
  for (const who of [ctx.staffB, ctx.managerA]) assert.ok(!(await today(who.client)).live.some((x) => x.id === P.soon.m.id), '초대받지 않은 일정 회의는 진행 중이어도 없음');
});

test('④ 다른 회사는 아무것도 못 봄', async () => {
  const o = await on2.req('GET', '/api/meetings?today=1');
  assert.equal(o.status, 200);
  assert.deepEqual([o.body.live, o.body.today, o.body.count], [[], [], 0]);
});
