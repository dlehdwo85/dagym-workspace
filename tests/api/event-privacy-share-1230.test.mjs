// 대표 12/30 '나머지 일정 권한 구멍 3건' + '내 일정 공개 범위'(센터장이 대표 일정을 봄 — 보여도 되지만 설정할 수 있게).
// ① 비공개 반복 일정에서 '이번 일정만'·'이후 일정'으로 고친 줄이 비공개를 물려받지 않아 제목이 동료·검색에 나오던 길
// ② 격리 팀 구성원이 회사 캘린더 일정을 주소로 바로 열거나 검색으로 찾던 길
// ③ 영업 거래처의 '일정' 탭·업무 상세가 캘린더 권한·비공개 확인 없이 일정 제목을 내보내던 길
// 공개 범위: 본인이 '회사 전체'로 열면 같은 회사 사람 누구나(비공개는 '바쁨', 격리 팀은 그대로 막힘) · 기본은 회사 규칙대로
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client, resetDb, startServer, testDb, seoulToday, addDays } from '../helpers.mjs';

let srv, sql; const P = {}, T = {}, E = {};
const today = seoulToday();
const at = (d, h) => `${d}T${String(h).padStart(2, '0')}:00:00+09:00`;
const iso = (d, h) => new Date(at(d, h)).toISOString();
const HQ = '00000000-0000-0000-0000-000000000001';
async function invite(owner, key, name, role, unit = HQ) {
  const inv = await owner.ok('POST', '/api/admin/users', { email: `${key}@priv1230.test`, name, role, orgUnitIds: [unit] });
  const c = new Client(key); await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: `${key}-pass-1234`, ai: true });
  return { c, id: (await c.ok('GET', '/api/auth/me')).user.id };
}
const range = `from=${encodeURIComponent(at(today, 0))}&to=${encodeURIComponent(at(addDays(today, 9), 0))}`;
const list = async (who) => (await who.c.ok('GET', `/api/events?${range}`)).events;
const titles = async (who, seriesId) => (await list(who)).filter((e) => e.seriesId === seriesId || e.id === seriesId).map((e) => e.title);
const open = (who, id) => who.c.get(`/api/events/${id}`);
const find = async (who, term) => (await who.c.ok('GET', `/api/search?q=${encodeURIComponent(term)}`)).events.map((e) => e.title);
const mk = (who, body) => who.c.ok('POST', '/api/events', { start: at(addDays(today, 1), 10), end: at(addDays(today, 1), 11), ...body });
const patch = async (who, id, body) => who.c.ok('PATCH', `/api/events/${id}`, { ...body, version: (await who.c.ok('GET', `/api/events/${id}`)).event.version });
const priv = async (id) => (await sql`select is_private from events where id = ${id}`)[0].is_private;

before(async () => {
  await resetDb(); srv = await startServer({ FEATURE_MEETINGS: '1', MEETING_ENGINE: 'fake' }); sql = testDb(); // 화상회의를 켜야 '기본 내용만 보이는 사람은 회의를 못 연다'가 실제로 확인됨
  const owner = new Client('owner');
  await owner.ok('POST', '/api/setup', { secret: 'setup-test', email: 'ceo@priv1230.test', name: '가대표', password: 'owner-pass-1234' });
  P.owner = { c: owner, id: (await owner.ok('GET', '/api/auth/me')).user.id };
  P.head = await invite(owner, 'head', '나본부장', 'admin');   // 본사 구성원(관리자)
  P.hqm = await invite(owner, 'hqm', '다본사직원', 'staff');   // 본사 구성원(관리자 아님) — 본부장 일정을 보는 동료
  P.s1 = await invite(owner, 's1', '마직원', 'staff');         // 운영팀
  P.s2 = await invite(owner, 's2', '바직원', 'staff');         // 운영팀
  P.solo = await invite(owner, 'solo', '사무소속', 'staff');    // 어느 부서·팀에도 없음
  T.hq = (await owner.ok('POST', '/api/teams', { name: '본사', kind: 'hq', members: [{ userId: P.owner.id, lead: true }, { userId: P.head.id, lead: false }, { userId: P.hqm.id, lead: false }] })).id;
  T.team = (await owner.ok('POST', '/api/teams', { name: '운영팀', kind: 'team', parentId: T.hq, isolated: false, members: [{ userId: P.s1.id, lead: false }, { userId: P.s2.id, lead: false }] })).id;
  T.company = (await owner.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'company').id;
  // 영업 공간(구멍 ③ 거래처 '일정' 탭)
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  for (const k of ['s1', 's2']) await owner.ok('PUT', '/api/admin/spaces/members', { userId: P[k].id, spaces: ['sales'] });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test("구멍 ① '이번 일정만': 비공개 반복 일정에서 한 회차만 고쳐도 그 회차가 동료에게 '바쁨'으로만 — 목록·한 건 열기", async () => {
  assert.equal((await P.owner.c.ok('GET', '/api/org/share-mode')).mode, 'team', '본사 조직 사람끼리 개인 일정이 보이는 회사');
  const rec = await mk(P.head, { title: '비밀 정기 면담', isPrivate: true, rrule: 'FREQ=DAILY;COUNT=6' });
  E.rec = rec.id;
  E.ex = (await patch(P.head, rec.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 10), title: '비밀 면담 장소 변경', description: '민감한 메모' })).id;
  assert.notEqual(E.ex, E.rec);
  assert.equal(await priv(E.ex), true, '고친 회차가 비공개를 물려받음');
  assert.deepEqual(await titles(P.hqm, E.rec), Array(6).fill('바쁨'), '동료 목록: 고친 회차도 바쁨');
  const o = await open(P.hqm, E.ex);
  assert.equal(o.status, 200);
  assert.deepEqual([o.body.event.title, o.body.event.description, o.body.event.masked, o.body.attendees.length], ['바쁨', '', true, 0], '동료가 주소로 열어도 시간만');
  assert.equal(JSON.stringify(o.body).includes('민감한 메모'), false);
  assert.equal((await titles(P.head, E.rec)).includes('비밀 면담 장소 변경'), true, '주인에게는 그대로');
  assert.equal((await open(P.head, E.ex)).body.event.title, '비밀 면담 장소 변경');
});

test("구멍 ① '이후 일정': 나뉜 새 묶음도 비공개 — 목록·한 건 열기·검색 · 회의 주소도 새 묶음으로 넘어감", async () => {
  await patch(P.head, E.rec, { scope: 'all', meetingUrl: 'https://meet.example.com/abc' });
  const r = await patch(P.head, E.rec, { scope: 'following', occurrenceStart: iso(addDays(today, 4), 10), start: at(addDays(today, 4), 15), end: at(addDays(today, 4), 16) });
  E.rec2 = r.newSeriesId; assert.ok(E.rec2 && E.rec2 !== E.rec);
  assert.equal(await priv(E.rec2), true, '나뉜 새 묶음이 비공개를 물려받음');
  const t2 = await titles(P.hqm, E.rec2);
  assert.ok(t2.length >= 1 && t2.every((t) => t === '바쁨'), `동료 목록: 새 묶음도 바쁨 (${t2})`);
  assert.equal((await open(P.hqm, E.rec2)).body.event.title, '바쁨');
  // 검색은 남의 개인 캘린더를 찾지 않으므로, 회사 캘린더의 비공개 반복 일정으로 확인 — 나뉜 새 묶음 제목이 검색에 나오던 길
  const co = await mk(P.head, { title: '회사 비밀 정례', calendarId: T.company, isPrivate: true, rrule: 'FREQ=DAILY;COUNT=6', start: at(addDays(today, 1), 8), end: at(addDays(today, 1), 9) });
  E.co = co.id;
  E.co2 = (await patch(P.head, co.id, { scope: 'following', occurrenceStart: iso(addDays(today, 4), 8), title: '회사 비밀 정례(변경)' })).newSeriesId;
  assert.equal(await priv(E.co2), true);
  assert.deepEqual(await find(P.s1, '비밀 정례'), [], '회사 캘린더의 나뉜 묶음 제목이 직원 검색에 안 나옴');
  assert.equal((await find(P.head, '비밀 정례')).length, 2, '만든 사람은 두 묶음 모두 검색됨');
  assert.equal((await open(P.head, E.rec2)).body.event.meeting_url, 'https://meet.example.com/abc', '회의 주소가 새 묶음에도 남음');
});

test("구멍 ① '전체 일정'으로 비공개를 끄고 켜면 따로 고친 회차도 함께", async () => {
  await patch(P.head, E.rec, { scope: 'all', isPrivate: false });
  assert.equal(await priv(E.ex), false);
  assert.equal((await open(P.hqm, E.ex)).body.event.title, '비밀 면담 장소 변경', '끄면 회차 제목도 보임');
  await patch(P.head, E.rec, { scope: 'all', isPrivate: true });
  assert.equal(await priv(E.ex), true);
  assert.equal((await open(P.hqm, E.ex)).body.event.title, '바쁨', '다시 켜면 회차도 가려짐');
});

test('구멍 ① 공개 반복 일정에서 한 회차만 비공개로 하면 그 회차만 가려짐', async () => {
  const rec = await mk(P.head, { title: '공개 정기 회의', rrule: 'FREQ=DAILY;COUNT=3', start: at(addDays(today, 1), 13), end: at(addDays(today, 1), 14) });
  const ex = (await patch(P.head, rec.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 13), isPrivate: true, title: '이번만 비밀 안건' })).id;
  assert.deepEqual(await titles(P.hqm, rec.id), ['공개 정기 회의', '바쁨', '공개 정기 회의']);
  const row = (await list(P.hqm)).find((e) => e.id === ex);
  assert.deepEqual([row.masked, row.attendees.length, row.description, row.forAll], [true, 0, '', false]);
  assert.equal((await open(P.hqm, ex)).body.event.title, '바쁨');
  assert.deepEqual(await titles(P.head, rec.id), ['공개 정기 회의', '이번만 비밀 안건', '공개 정기 회의'], '주인에게는 그대로');
  // 검수 12/30: 화면은 '전체 일정'을 저장할 때마다 원본의 비공개 값(false)을 함께 보낸다 — 제목만 고쳐도 그 회차의 비공개가 풀리면 안 됨
  await patch(P.head, rec.id, { scope: 'all', title: '공개 정기 회의(이름 바꿈)', isPrivate: false });
  assert.equal(await priv(ex), true, "'전체 일정'으로 제목만 고친 뒤에도 그 회차는 비공개");
  assert.equal((await open(P.hqm, ex)).body.event.title, '바쁨');
  assert.deepEqual(await titles(P.hqm, rec.id), ['공개 정기 회의(이름 바꿈)', '바쁨', '공개 정기 회의(이름 바꿈)']);
  // 이미 비공개인 회차는 원본 주소의 '이번 일정만' 저장으로 비공개가 풀리지 않는다(끄기는 그 회차를 직접 열어서)
  await patch(P.head, rec.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 13), title: '이번만 비밀 안건(고침)', isPrivate: false });
  assert.equal(await priv(ex), true, "'이번 일정만' 다시 저장해도 비공개 유지");
  await patch(P.head, ex, { scope: 'this', isPrivate: false });
  assert.equal(await priv(ex), false, '그 회차를 직접 열어 끄면 꺼짐');
  assert.equal((await open(P.hqm, ex)).body.event.title, '이번만 비밀 안건(고침)');
  await P.head.c.ok('DELETE', `/api/events/${rec.id}`);
});

test("구멍 ① 예전 자료 보정(마이그레이션 343): 물려받지 못한 회차·새 묶음만 비공개로, 일부러 공개로 둔 것·공개 일정에서 나뉜 것은 그대로 · '따로 비공개' 표시", async () => {
  // 나눌 때 화면에서 비공개를 끈 묶음 → 그대로 공개
  const a = await mk(P.head, { title: '반만 비밀', isPrivate: true, rrule: 'FREQ=DAILY;COUNT=6', start: at(addDays(today, 1), 16), end: at(addDays(today, 1), 17) });
  const aOpen = (await patch(P.head, a.id, { scope: 'following', occurrenceStart: iso(addDays(today, 4), 16), isPrivate: false })).newSeriesId;
  // 공개 반복 일정을 나눈 묶음(원본이 계속 공개) → 그대로 공개
  const b = await mk(P.head, { title: '계속 공개', rrule: 'FREQ=DAILY;COUNT=6', start: at(addDays(today, 1), 18), end: at(addDays(today, 1), 19) });
  const bLate = (await patch(P.head, b.id, { scope: 'following', occurrenceStart: iso(addDays(today, 4), 18), title: '계속 공개(뒤쪽)' })).newSeriesId;
  assert.deepEqual([await priv(aOpen), await priv(bLate)], [false, false]);
  // 예전 코드가 남긴 상태를 흉내: 물려받았어야 할 줄을 공개로 되돌림
  await sql`update events set is_private = false where id in (${E.ex}, ${E.rec2}, ${E.co2})`;
  assert.equal((await open(P.hqm, E.rec2)).body.event.title, '비밀 정기 면담', '보정 전: 새 묶음 제목이 동료에게 열림(예전 구멍)');
  assert.deepEqual(await find(P.s1, '비밀 정례'), ['회사 비밀 정례(변경)'], '보정 전: 회사 캘린더의 새 묶음 제목이 검색에 나옴(예전 구멍)');
  // ⓪ '따로 비공개' 표시: 예전 자료에서 비공개인 회차 줄은 모두 누군가 그 회차를 직접 열어 켠 것 — 원본이 공개든(cx) 비공개든(dx) 표시되고, 이번에 물려받는 줄(E.ex)은 표시 없음
  const ownMark = async (id) => (await sql`select private_own from events where id = ${id}`)[0].private_own;
  const c = await mk(P.head, { title: '공개 묶음', rrule: 'FREQ=DAILY;COUNT=3', start: at(addDays(today, 1), 20), end: at(addDays(today, 1), 21) });
  const cx = (await patch(P.head, c.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 20), isPrivate: true })).id;
  const d = await mk(P.head, { title: '비밀 묶음', isPrivate: true, rrule: 'FREQ=DAILY;COUNT=3', start: at(addDays(today, 1), 21), end: at(addDays(today, 1), 22) });
  const dx = (await patch(P.head, d.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 21), title: '비밀 묶음(이 회차만 따로 비공개)' })).id;
  assert.deepEqual([await ownMark(cx), await ownMark(dx), await ownMark(E.ex)], [true, false, false], '새로 저장하는 회차: 공개 원본 아래에서 켠 것만 바로 표시');
  await sql`update events set private_own = false where id in (${cx}, ${dx})`; // 예전 자료 흉내(칸이 없던 때 직접 켠 비공개)
  await sql.unsafe(readFileSync(new URL('../../db/migrations/343_event_private_inherit.sql', import.meta.url), 'utf8'));
  assert.deepEqual([await ownMark(cx), await ownMark(dx), await ownMark(E.ex)], [true, true, false], '예전 자료: 이미 비공개이던 회차 줄만 표시 · 이번에 물려받은 줄은 표시 없음');
  assert.deepEqual([await priv(E.ex), await priv(E.rec2), await priv(E.co2)], [true, true, true], '회차·새 묶음이 비공개로 보정됨');
  assert.deepEqual([await priv(aOpen), await priv(bLate)], [false, false], '일부러 공개로 둔 묶음·공개 일정에서 나뉜 묶음은 그대로');
  assert.equal((await open(P.hqm, E.rec2)).body.event.title, '바쁨');
  assert.deepEqual(await find(P.s1, '비밀 정례'), []);
  for (const id of [a.id, aOpen, b.id, bLate, E.co, E.co2, c.id, d.id]) await P.head.c.ok('DELETE', `/api/events/${id}`);
});

test('구멍 ② 격리 팀 구성원: 회사 캘린더 일정을 주소로 열 수 없고 검색에도 안 나옴 — 참석자인 일정은 그대로', async () => {
  E.workshop = (await mk(P.owner, { title: '전사 워크숍', calendarId: T.company })).id;
  E.invited = (await mk(P.owner, { title: '전사 안전 교육', calendarId: T.company, attendeeIds: [P.s1.id], start: at(addDays(today, 3), 10), end: at(addDays(today, 3), 11) })).id;
  assert.equal((await open(P.s1, E.workshop)).status, 200, '격리 전에는 열림');
  assert.deepEqual(await find(P.s1, '워크숍'), ['전사 워크숍']);
  await P.owner.c.ok('PATCH', `/api/teams/${T.team}`, { isolated: true });
  assert.equal((await list(P.s1)).some((e) => e.id === E.workshop), false, '목록에는 원래 안 보임');
  assert.equal((await open(P.s1, E.workshop)).status, 404, '주소로 바로 열어도 404');
  assert.deepEqual(await find(P.s1, '워크숍'), [], '검색에도 안 나옴');
  assert.equal((await P.s1.c.req('PATCH', `/api/events/${E.workshop}`, { title: '고침' })).status, 404, '고칠 수도 없음');
  assert.equal((await open(P.s1, E.invited)).status, 200, '내가 참석자인 회사 일정은 열림');
  assert.deepEqual(await find(P.s1, '안전 교육'), ['전사 안전 교육']);
  assert.equal((await open(P.owner, E.workshop)).status, 200, '대표는 그대로');
  await P.owner.c.ok('PATCH', `/api/teams/${T.team}`, { isolated: false });
  assert.equal((await open(P.s1, E.workshop)).status, 200, '격리를 풀면 다시 열림');
  assert.deepEqual(await find(P.s1, '워크숍'), ['전사 워크숍']);
});

test("구멍 ③ 거래처 '일정' 탭: 볼 수 없는 일정은 시간만 남기고 '(비공개 일정)' — 건수는 그대로", async () => {
  const lead = (await P.owner.c.ok('POST', '/api/sales/leads', { name: '시험 거래처 가', status: '신규리드', force: true })).id;
  const pub = (await mk(P.owner, { title: '거래처 방문 미팅', calendarId: T.company, leadId: lead, start: at(addDays(today, 2), 10), end: at(addDays(today, 2), 11) })).id;
  const sec = (await mk(P.owner, { title: '거래처 비밀 협의', isPrivate: true, leadId: lead, start: at(addDays(today, 3), 14), end: at(addDays(today, 3), 15) })).id;
  const view = (who) => who.c.ok('GET', `/api/sales/src?view=lead&id=${lead}`);
  const d = await view(P.s2);
  assert.equal(d.events.length, 2, '건수는 그대로');
  assert.deepEqual(d.events.find((e) => e.id === pub).title, '거래처 방문 미팅', '볼 수 있는 회사 캘린더 일정은 제목 그대로');
  const h = d.events.find((e) => e.id === sec);
  assert.deepEqual([h.title, h.calendar, h.hidden, !!h.start_at], ['(비공개 일정)', '', true, true], '남의 비공개 일정은 시간만');
  assert.equal(JSON.stringify(d).includes('거래처 비밀 협의'), false, '응답 어디에도 제목이 없음(타임라인 포함)');
  assert.equal(d.timeline.find((x) => x.kind === 'event' && x.id === sec).href, undefined, '가려진 일정은 누를 수 없음');
  assert.ok(d.timeline.find((x) => x.kind === 'event' && x.id === pub).href);
  const o = await view(P.owner);
  assert.deepEqual(o.events.map((e) => e.title).sort(), ['거래처 방문 미팅', '거래처 비밀 협의'], '주인(대표)에게는 그대로');
  // 격리 팀 영업 직원에게 회사 캘린더 일정도 시간만(캘린더 화면·한 건 열기와 같은 기준)
  await P.owner.c.ok('PATCH', `/api/teams/${T.team}`, { isolated: true });
  const iso2 = await view(P.s2);
  assert.deepEqual(iso2.events.map((e) => e.title), ['(비공개 일정)', '(비공개 일정)']);
  assert.equal(JSON.stringify(iso2).includes('거래처 방문 미팅'), false);
  await P.owner.c.ok('PATCH', `/api/teams/${T.team}`, { isolated: false });
  for (const id of [pub, sec]) await P.owner.c.ok('DELETE', `/api/events/${id}`);
});

test('구멍 ③ 업무 상세: 연결 일정은 시각만 — 남의 비공개 일정 제목이 응답에 없음', async () => {
  const task = await P.owner.c.ok('POST', '/api/tasks', { title: '분기 정리', orgUnitId: HQ, assigneeId: P.s1.id });
  const evId = (await mk(P.owner, { title: '비밀 면담 메모', isPrivate: true, taskId: task.id, start: at(addDays(today, 5), 10), end: at(addDays(today, 5), 11) })).id;
  const r = await P.s1.c.get(`/api/tasks/${task.id}`);
  assert.equal(r.status, 200);
  assert.equal(JSON.stringify(r.body).includes('비밀 면담 메모'), false, '담당자 응답에 일정 제목이 없음');
  await P.owner.c.ok('DELETE', `/api/events/${evId}`);
});

test("내 일정 공개 범위: 기본은 회사 규칙대로, 본인이 '회사 전체'로 열면 누구나(비공개는 바쁨) — 격리 팀은 그대로 막힘", async () => {
  await P.owner.c.ok('PUT', '/api/org/share-mode', { mode: 'own' }); // 직원은 자기 부서·팀만
  const ceo = (await mk(P.owner, { title: '대표 외부 일정', start: at(addDays(today, 6), 10), end: at(addDays(today, 6), 11) })).id;
  const ceoPriv = (await mk(P.owner, { title: '대표 비공개 약속', isPrivate: true, start: at(addDays(today, 6), 13), end: at(addDays(today, 6), 14) })).id;
  const headEv = (await mk(P.head, { title: '본부장 외부 일정', start: at(addDays(today, 6), 15), end: at(addDays(today, 6), 16) })).id;
  const has = async (who, ...ids) => { const m = new Map((await list(who)).map((e) => [e.id, e])); return ids.map((id) => m.get(id)?.title ?? null); };
  assert.deepEqual(await P.owner.c.ok('GET', '/api/account/schedule-share'), { share: null }, '기본값 = 회사 규칙대로');
  assert.deepEqual(await has(P.s1, ceo, ceoPriv, headEv), [null, null, null], '기본: 아래 팀 직원에게 대표·본부장 일정이 안 보임');
  assert.equal((await open(P.s1, ceo)).status, 404);
  assert.equal((await P.s1.c.ok('GET', '/api/calendars')).peopleIds.includes(P.owner.id), false);
  // 대표가 회사 전체로 엶
  assert.equal((await P.owner.c.req('PUT', '/api/account/schedule-share', { share: 'everyone' })).status, 400, '모르는 값은 거절');
  assert.deepEqual(await P.owner.c.ok('PUT', '/api/account/schedule-share', { share: 'company' }), { share: 'company' });
  assert.deepEqual(await has(P.s1, ceo, ceoPriv, headEv), ['대표 외부 일정', '바쁨', null], '대표 일정만 보이고(비공개는 바쁨) 열지 않은 본부장 일정은 그대로 안 보임');
  assert.equal((await open(P.s1, ceo)).body.event.title, '대표 외부 일정');
  assert.equal((await open(P.s1, ceoPriv)).body.event.title, '바쁨');
  // 검수 12/30: '회사 전체'로 열린 덕분에만 보이는 사람에게는 기본 내용(제목·시간·장소·설명·참석자)까지만 — 회의 주소·첨부·회의 메모·회의록·연결 업무는 닫힘
  await patch(P.owner, ceo, { meetingUrl: 'https://meet.example.com/ceo', description: '방문 안내' });
  const wide = (await open(P.s1, ceo)).body;
  assert.deepEqual([wide.event.limited, wide.event.meeting_url, wide.event.description, wide.attachments.length, wide.perms.edit], [true, null, '방문 안내', 0, false]);
  const wrow = (await list(P.s1)).find((e) => e.id === ceo);
  assert.deepEqual([wrow.limited, wrow.meetingUrl, wrow.linkedTask, wrow.title], [true, null, null, '대표 외부 일정']);
  for (const sub of ['notes', 'tasks', 'minutes']) assert.equal((await P.s1.c.get(`/api/events/${ceo}/${sub}`)).status, 404, `공개 설정으로만 보이는 일정의 ${sub} 는 없는 것처럼`);
  assert.equal((await P.s1.c.req('PUT', `/api/events/${ceo}/notes`, { body: '끼어들기' })).status, 404);
  // 화상회의도 없는 것처럼(이 시험은 화상회의를 켠 서버)
  const wm = await P.s1.c.get(`/api/events/${ceo}/meeting`);
  assert.equal(wm.status, 404, JSON.stringify(wm.body));
  assert.equal((await P.head.c.get(`/api/events/${ceo}/meeting`)).status, 200, '회사 규칙으로 보는 사람은 그대로');
  // 재검수 12/30: 볼 수 없는 업무의 '업무 시간' 블록은 한 건 열기에서도 제목·설명이 가려짐(블록 제목 = 업무 이름)
  const secret = await P.owner.c.ok('POST', '/api/tasks', { title: '대표만 보는 계약 검토', orgUnitId: HQ, assigneeId: P.owner.id });
  const blk = (await mk(P.owner, { title: '대표만 보는 계약 검토', description: '계약 메모', start: at(addDays(today, 6), 17), end: at(addDays(today, 6), 18) })).id;
  await sql`update events set kind = 'task_block', task_id = ${secret.id} where id = ${blk}`;
  assert.equal((await P.s1.c.get(`/api/tasks/${secret.id}`)).status, 404, '이 직원은 그 업무를 볼 수 없음');
  const wb = (await open(P.s1, blk)).body;
  assert.deepEqual([wb.event.title, wb.event.description, wb.event.limited, wb.event.task_id], ['업무 시간', '', true, null], '업무 이름이 한 건 열기로 새지 않음');
  // 회사 규칙으로 원래 볼 수 있는 사람(본부장)은 전과 같이 모두 열림
  const ruled = (await open(P.head, ceo)).body;
  assert.deepEqual([!!ruled.event.limited, ruled.event.meeting_url], [false, 'https://meet.example.com/ceo']);
  assert.equal((await P.head.c.get(`/api/events/${ceo}/notes`)).status, 200);
  assert.equal((await P.head.c.get(`/api/events/${ceo}/tasks`)).status, 200);
  assert.equal((await open(P.s1, headEv)).status, 404);
  assert.equal((await P.s1.c.ok('GET', '/api/calendars')).peopleIds.includes(P.owner.id), true, '캘린더 화면의 사람 칩에도 대표가 나옴');
  assert.equal((await P.s1.c.req('PATCH', `/api/events/${ceo}`, { title: '고침' })).status, 404, '보기만 — 고치는 길에서는 없는 일정처럼(기본 내용 열기만 허용)');
  assert.deepEqual(await P.s1.c.ok('GET', '/api/account/schedule-share'), { share: null }, '남의 설정은 내 설정에 영향 없음');
  // 격리 팀에는 팀 밖 사람 일정이 계속 안 보임
  await P.owner.c.ok('PATCH', `/api/teams/${T.team}`, { isolated: true });
  assert.deepEqual(await has(P.s1, ceo, ceoPriv), [null, null], '격리 팀 직원에게는 안 보임');
  assert.equal((await open(P.s1, ceo)).status, 404);
  await P.owner.c.ok('PATCH', `/api/teams/${T.team}`, { isolated: false });
  // 되돌리면 다시 회사 규칙대로
  assert.deepEqual(await P.owner.c.ok('PUT', '/api/account/schedule-share', { share: null }), { share: null });
  assert.deepEqual(await has(P.s1, ceo, ceoPriv), [null, null]);
  assert.equal((await open(P.s1, ceo)).status, 404);
  // 직원도 자기 일정을 열 수 있음 — 같은 팀이 아닌 직원(부서·팀 없음)에게도 보임
  const mine = (await mk(P.s1, { title: '직원 현장 순회', start: at(addDays(today, 7), 10), end: at(addDays(today, 7), 11) })).id;
  assert.deepEqual(await has(P.solo, mine), [null], '열기 전: 팀이 다른 직원에게 안 보임');
  await P.s1.c.ok('PUT', '/api/account/schedule-share', { share: 'company' });
  assert.deepEqual(await has(P.solo, mine), ['직원 현장 순회']);
  assert.deepEqual(await has(P.solo, ceo), [null], '대표는 되돌렸으므로 안 보임');
});

test("검수 12/30: 공개 묶음에서 남이 비공개로 한 회차는 원본을 만든 사람·묶음을 나눈 사람에게도 '바쁨' — 덮어쓰기·나누기로 열리지 않음", async () => {
  const adm = P.adm = await invite(P.owner.c, 'adm', '아관리자', 'admin');
  const rec = await mk(P.head, { title: '전사 주간 회의', calendarId: T.company, rrule: 'FREQ=DAILY;COUNT=6', start: at(addDays(today, 1), 17), end: at(addDays(today, 1), 18) });
  // 대표가 넷째 날 회차만 비공개로
  const ex = (await patch(P.owner, rec.id, { scope: 'this', occurrenceStart: iso(addDays(today, 4), 17), isPrivate: true, title: '대표만 아는 안건', description: '인사 관련' })).id;
  const seen = async (who) => { const o = await open(who, ex); return [o.status, o.body.event?.title, JSON.stringify(o.body).includes('인사 관련')]; };
  assert.deepEqual(await seen(P.owner), [200, '대표만 아는 안건', true], '그 회차를 비공개로 한 사람에게는 그대로');
  assert.deepEqual(await seen(P.head), [200, '바쁨', false], '원본을 만든 사람에게도 바쁨(원본은 공개)');
  assert.equal((await list(P.head)).find((e) => e.id === ex).title, '바쁨', '목록도 같게');
  assert.equal((await find(P.head, '대표만 아는')).length, 0, '검색에도 안 나옴');
  // 원본 주소의 '이번 일정만' 저장으로 덮어쓰거나 비공개를 풀 수 없음
  const over = await P.head.c.req('PATCH', `/api/events/${rec.id}`, { scope: 'this', occurrenceStart: iso(addDays(today, 4), 17), title: '덮어씀', isPrivate: false, version: (await P.head.c.ok('GET', `/api/events/${rec.id}`)).event.version });
  assert.equal(over.status, 404, '가려진 남의 회차는 덮어쓰지 못함');
  const [row] = await sql`select title, is_private from events where id = ${ex}`;
  assert.deepEqual([row.title, row.is_private], ['대표만 아는 안건', true]);
  // 재검수 12/30: 지우기도 같음 — 가려진 남의 회차는 원본 주소로 지우지 못함
  assert.equal((await P.head.c.req('DELETE', `/api/events/${rec.id}?scope=this&occurrenceStart=${encodeURIComponent(iso(addDays(today, 4), 17))}`)).status, 404);
  assert.equal((await sql`select deleted_at from events where id = ${ex}`)[0].deleted_at, null, '그 회차는 그대로 있음');
  // 묶음을 내 개인 캘린더로 옮겨 '캘린더 주인'이 되는 길도 막힘
  const mv = await P.head.c.req('PATCH', `/api/events/${rec.id}`, { scope: 'all', ownerId: P.head.id, version: (await P.head.c.ok('GET', `/api/events/${rec.id}`)).event.version });
  assert.equal(mv.status, 400, JSON.stringify(mv.body));
  assert.equal((await sql`select calendar_id from events where id = ${ex}`)[0].calendar_id, T.company);
  // 3차 검수 12/30: 나를 참석자로 넣어 '참석자' 자격으로 여는 길도 막힘(참석자는 묶음 단위) — 그대로 저장·빼기는 됨
  const recV = async () => (await P.head.c.ok('GET', `/api/events/${rec.id}`)).event.version;
  const join = await P.head.c.req('PATCH', `/api/events/${rec.id}`, { scope: 'all', attendeeIds: [P.head.id], version: await recV() });
  assert.equal(join.status, 400, JSON.stringify(join.body)); assert.match(join.body.error?.message ?? join.body.message ?? JSON.stringify(join.body), /참석자를 추가할 수 없습니다/);
  assert.equal((await sql`select count(*)::int n from event_attendees where event_id = ${rec.id}`)[0].n, 0);
  assert.equal((await P.head.c.req('PATCH', `/api/events/${rec.id}`, { scope: 'all', attendeeIds: [], title: '전사 주간 회의', version: await recV() })).status, 200, '참석자를 새로 넣지 않는 저장은 그대로');
  // 3차 검수 12/30: '이후 일정'으로 나누면서 내 개인 캘린더로 옮기는 길도 '전체 일정'과 같이 막힘(그 구간에 가려진 회차가 있을 때)
  const [headCal] = await sql`select id from calendars where type = 'personal' and owner_user_id = ${P.head.id}`;
  const mv2 = await P.head.c.req('PATCH', `/api/events/${rec.id}`, { scope: 'following', occurrenceStart: iso(addDays(today, 3), 17), calendarId: headCal.id, version: await recV() });
  assert.equal(mv2.status, 400, JSON.stringify(mv2.body));
  assert.equal((await sql`select count(*)::int n from events where title = '전사 주간 회의' and recurring_event_id is null and deleted_at is null`)[0].n, 1, '거절되면 묶음이 나뉘지 않음');
  assert.equal((await list(P.head)).find((e) => e.id === ex).title, '바쁨');
  // 원본을 만든 사람이 '전체 일정'으로 비공개를 켜도 그 회차는 열리지 않고, 다시 꺼도 그 회차의 비공개는 풀리지 않음
  await patch(P.head, rec.id, { scope: 'all', isPrivate: true });
  assert.deepEqual(await seen(P.head), [200, '바쁨', false], "원본을 비공개로 바꿔도 남이 따로 비공개로 한 회차는 '바쁨'");
  assert.equal((await list(P.head)).find((e) => e.id === ex).title, '바쁨');
  assert.equal((await P.head.c.get(`/api/events/${ex}/notes`)).status, 404);
  // 3차 검수 12/30: 그 사이 회차 주인이 자기 회차를 열어 설명만 고쳐 저장(화면은 비공개 값을 늘 함께 보냄) — '따로 비공개' 표시가 지워지면 안 됨
  await patch(P.owner, ex, { scope: 'this', isPrivate: true, description: '인사 관련(보완)' });
  assert.equal((await sql`select private_own from events where id = ${ex}`)[0].private_own, true, "다시 저장해도 '따로 비공개' 표시 유지");
  assert.deepEqual(await seen(P.head), [200, '바쁨', false]);
  await patch(P.head, rec.id, { scope: 'all', isPrivate: false });
  assert.equal(await priv(ex), true, '원본의 비공개를 꺼도 그 회차는 비공개 그대로');
  assert.deepEqual(await seen(P.hqm), [200, '바쁨', false], '다른 직원에게도 계속 바쁨');
  assert.deepEqual(await seen(P.owner), [200, '대표만 아는 안건', true]);
  // 다른 관리자가 '이후 일정'으로 묶음을 나눠도 그 회차는 열리지 않고, 새 묶음의 만든 사람은 원본 그대로
  const cut = await patch(adm, rec.id, { scope: 'following', occurrenceStart: iso(addDays(today, 3), 17), title: '전사 주간 회의(시간 변경)' });
  const [n] = await sql`select created_by, is_private from events where id = ${cut.newSeriesId}`;
  assert.deepEqual([n.created_by, n.is_private], [P.head.id, false], '새 묶음의 만든 사람 = 원본을 만든 사람');
  assert.equal((await sql`select recurring_event_id from events where id = ${ex}`)[0].recurring_event_id, cut.newSeriesId, '그 회차는 새 묶음으로 옮겨짐');
  assert.deepEqual(await seen(adm), [200, '바쁨', false], '나눈 사람에게도 바쁨');
  assert.deepEqual(await seen(P.head), [200, '바쁨', false]);
  assert.deepEqual(await seen(P.owner), [200, '대표만 아는 안건', true]);
  for (const sub of ['notes', 'tasks']) assert.equal((await adm.c.get(`/api/events/${ex}/${sub}`)).status, 404);
  // Codex PR #109 ②: 묶음을 통째로 지웠다 되살리면 남이 '그 회차만' 비공개로 해 둔 줄도 함께 돌아옴(같은 캘린더) — 되살린 사람에게는 계속 '바쁨'
  await adm.c.ok('DELETE', `/api/events/${cut.newSeriesId}?scope=all`);
  assert.notEqual((await sql`select deleted_at from events where id = ${ex}`)[0].deleted_at, null, '묶음과 함께 지워짐');
  await adm.c.ok('POST', `/api/events/${cut.newSeriesId}/restore`, {});
  assert.equal((await sql`select deleted_at from events where id = ${ex}`)[0].deleted_at, null, '비공개 회차도 함께 되살아남');
  assert.deepEqual(await seen(adm), [200, '바쁨', false], '되살린 사람에게도 계속 바쁨');
  assert.deepEqual(await seen(P.owner), [200, '대표만 아는 안건', true]);
  // 반박 검수: 회차를 먼저 지운 사이 나를 참석자로 넣고, 묶음을 지웠다 바로 되살려 '참석자'로 여는 길 — 먼저 지워진 남의 비공개 회차는 함께 되살아나지 않음
  const nV = async () => (await adm.c.ok('GET', `/api/events/${cut.newSeriesId}`)).event.version;
  await adm.c.ok('DELETE', `/api/events/${cut.newSeriesId}?scope=following&occurrenceStart=${encodeURIComponent(iso(addDays(today, 4), 17))}`);
  assert.notEqual((await sql`select deleted_at from events where id = ${ex}`)[0].deleted_at, null, "'이후 일정' 지우기로 그 회차가 지워짐");
  assert.equal((await adm.c.req('PATCH', `/api/events/${cut.newSeriesId}`, { scope: 'all', attendeeIds: [adm.id], version: await nV() })).status, 200, '가려진 회차가 없으니 참석자 추가는 됨');
  await adm.c.ok('DELETE', `/api/events/${cut.newSeriesId}?scope=all`);
  await adm.c.ok('POST', `/api/events/${cut.newSeriesId}/restore`, {});
  assert.equal((await sql`select deleted_at from events where id = ${cut.newSeriesId}`)[0].deleted_at, null, '묶음은 되살아남');
  assert.notEqual((await sql`select deleted_at from events where id = ${ex}`)[0].deleted_at, null, '묶음보다 먼저 지워진 남의 비공개 회차는 되살아나지 않음');
  assert.equal((await open(adm, ex)).status, 404, '참석자가 된 사람에게도 열리지 않음');
  assert.equal(JSON.stringify(await list(adm)).includes('대표만 아는 안건'), false, '목록에도 없음');
});

test("반박 검수: 남의 회차를 '따로 비공개'로 가져가려면 그 회차를 직접 고칠 수 있어야 함 · 끄기는 비공개로 한 사람만 · 부재 회차는 만든 사람만", async () => {
  const adm = P.adm;
  const by = async (id) => (await sql`select created_by, is_private, private_own from events where id = ${id}`)[0];
  const ver = async (who, id) => (await who.c.ok('GET', `/api/events/${id}`)).event.version;
  const msg = (r) => r.body.error?.message ?? r.body.message ?? JSON.stringify(r.body);
  // ① 운영팀 직원이 대표에게 반복 일정을 배정 → 원본은 대표 개인 캘린더, 원본을 만든 사람 = 직원(원본은 고칠 수 있음). 대표가 한 회차를 고침 → 그 줄은 대표 것
  const rec = await mk(P.s1, { title: '현장 점검 동행', ownerId: P.owner.id, rrule: 'FREQ=DAILY;COUNT=5', start: at(addDays(today, 1), 7), end: at(addDays(today, 1), 8) });
  const x = (await patch(P.owner, rec.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 7), title: '현장 점검 동행(대표가 고침)' })).id;
  assert.equal((await by(x)).created_by, P.owner.id);
  assert.equal((await P.s1.c.get(`/api/events/${x}/notes`)).status, 404, '직원은 그 회차의 회의 메모를 원래 못 봄');
  const take = await P.s1.c.req('PATCH', `/api/events/${rec.id}`, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 7), isPrivate: true, version: await ver(P.s1, rec.id) });
  assert.equal(take.status, 404, JSON.stringify(take.body));
  assert.deepEqual(await by(x), { created_by: P.owner.id, is_private: false, private_own: false }, '줄의 주인·공개 여부 그대로');
  assert.equal((await P.s1.c.get(`/api/events/${x}/notes`)).status, 404, '여전히 못 봄');
  assert.equal((await open(P.owner, x)).body.event.title, '현장 점검 동행(대표가 고침)');
  await P.owner.c.ok('DELETE', `/api/events/${rec.id}?scope=all`);
  // ② 회사 캘린더 묶음(관리자가 참석자) — 대표가 한 회차를 비공개로. 참석자인 관리자는 내용이 보이지만 비공개를 끌 수 없음(껐다 켜서 주인을 가져가는 길)
  const rec2 = await mk(P.head, { title: '분기 점검', calendarId: T.company, attendeeIds: [adm.id], rrule: 'FREQ=DAILY;COUNT=5', start: at(addDays(today, 1), 5), end: at(addDays(today, 1), 6) });
  const y = (await patch(P.owner, rec2.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 5), isPrivate: true, title: '분기 점검(대표 안건)', description: '대표 안건 내용' })).id;
  assert.equal((await open(adm, y)).body.event.title, '분기 점검(대표 안건)', '묶음 참석자에게는 보임');
  const off = await adm.c.req('PATCH', `/api/events/${y}`, { scope: 'this', isPrivate: false, version: await ver(adm, y) });
  assert.equal(off.status, 400, JSON.stringify(off.body)); assert.match(msg(off), /비공개로 한 사람만/);
  assert.deepEqual(await by(y), { created_by: P.owner.id, is_private: true, private_own: true });
  assert.equal((await adm.c.req('PATCH', `/api/events/${y}`, { scope: 'this', isPrivate: true, location: '3층 회의실', version: await ver(adm, y) })).status, 200, '비공개를 그대로 둔 저장은 됨');
  assert.equal((await by(y)).created_by, P.owner.id, '주인 그대로');
  // 확인 검수: 참석자가 그 회차에 연결된 업무를 '이 회차만' 함께 지웠다가 업무를 되살리면 대표의 비공개 회차 줄도 그대로 돌아옴
  const occY = iso(addDays(today, 2), 5);
  const tk = (await adm.c.ok('POST', `/api/events/${rec2.id}/tasks`, { title: '분기 점검 자료', occurrenceStart: occY })).id;
  const key = (await adm.c.ok('GET', `/api/tasks/${tk}/delete-plan`)).events[0].key;
  assert.equal((await adm.c.ok('DELETE', `/api/tasks/${tk}?events=${encodeURIComponent(key)}`)).eventsDeleted, 1);
  assert.notEqual((await sql`select deleted_at from events where id = ${y}`)[0].deleted_at, null, '업무와 함께 그 회차 줄이 지워짐');
  assert.equal((await adm.c.ok('POST', `/api/tasks/${tk}/restore`, {})).eventsRestored, 1);
  assert.equal((await sql`select deleted_at from events where id = ${y}`)[0].deleted_at, null, '업무를 되살리면 비공개 회차 줄도 돌아옴');
  assert.deepEqual(await by(y), { created_by: P.owner.id, is_private: true, private_own: true });
  assert.equal((await open(P.owner, y)).body.event.title, '분기 점검(대표 안건)');
  // 확인 검수: 회차 줄만 내 개인 캘린더로 옮겨 '캘린더 주인'이 된 뒤 비공개를 끄는 길도 막힘(셋째 날 회차로 확인)
  const y2 = (await patch(P.owner, rec2.id, { scope: 'this', occurrenceStart: iso(addDays(today, 3), 5), isPrivate: true, title: '분기 점검(대표 안건 2)' })).id;
  const [admCal] = await sql`select id from calendars where type = 'personal' and owner_user_id = ${adm.id}`;
  const mvY = await adm.c.req('PATCH', `/api/events/${y2}`, { scope: 'this', isPrivate: true, calendarId: admCal.id, version: await ver(adm, y2) });
  assert.equal(mvY.status, 200, JSON.stringify(mvY.body));
  const off2 = await adm.c.req('PATCH', `/api/events/${y2}`, { scope: 'this', isPrivate: false, version: await ver(adm, y2) });
  assert.equal(off2.status, 400, JSON.stringify(off2.body)); assert.match(msg(off2), /비공개로 한 사람만/);
  assert.deepEqual(await by(y2), { created_by: P.owner.id, is_private: true, private_own: true });
  await patch(P.owner, y, { scope: 'this', isPrivate: false });
  assert.deepEqual(await by(y), { created_by: P.owner.id, is_private: false, private_own: false }, '비공개로 한 사람은 끌 수 있음');
  await P.head.c.ok('DELETE', `/api/events/${rec2.id}?scope=all`);
  // ③ 출장 회차(근태·자리 표시가 '만든 사람'의 부재로 계산) — 남이 비공개로 가져가지 못함, 만든 사람은 됨
  const trip = await mk(P.head, { title: '지방 출장', kind: 'business_trip', calendarId: T.company, rrule: 'FREQ=DAILY;COUNT=4', start: at(addDays(today, 1), 4), end: at(addDays(today, 1), 5) });
  const z = (await patch(P.head, trip.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 4), title: '지방 출장(일정 변경)' })).id;
  const d1 = await P.owner.c.req('PATCH', `/api/events/${z}`, { scope: 'this', isPrivate: true, version: await ver(P.owner, z) });
  const d2 = await P.owner.c.req('PATCH', `/api/events/${trip.id}`, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 4), isPrivate: true, version: await ver(P.owner, trip.id) });
  assert.deepEqual([d1.status, d2.status], [400, 400], JSON.stringify([d1.body, d2.body])); assert.match(msg(d1), /만든 사람만/); assert.match(msg(d2), /만든 사람만/);
  assert.deepEqual(await by(z), { created_by: P.head.id, is_private: false, private_own: false });
  await patch(P.head, z, { scope: 'this', isPrivate: true });
  assert.deepEqual(await by(z), { created_by: P.head.id, is_private: true, private_own: true }, '만든 사람은 비공개로 바꿀 수 있음');
  await P.head.c.ok('DELETE', `/api/events/${trip.id}?scope=all`);
});

test("Codex PR #109 ①: 남이 고쳐 둔 공개 회차를 비공개로 처음 켠 사람이 그 회차의 주인 — 예전에 고친 사람에게는 '바쁨'", async () => {
  const adm = P.adm;
  const rec = await mk(P.head, { title: '운영 점검 회의', calendarId: T.company, rrule: 'FREQ=DAILY;COUNT=6', start: at(addDays(today, 1), 6), end: at(addDays(today, 1), 7) });
  const by = async (id) => (await sql`select created_by, is_private, private_own from events where id = ${id}`)[0];
  const see = async (who, id) => { const o = await open(who, id); return [o.status, o.body.event?.title, JSON.stringify(o.body).includes('대표 비밀')]; };
  // 관리자가 둘째·셋째 날 회차를 먼저 고침(공개) → 그 줄을 만든 사람 = 관리자
  const a = (await patch(adm, rec.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 6), title: '운영 점검 회의(장소 변경)' })).id;
  const b = (await patch(adm, rec.id, { scope: 'this', occurrenceStart: iso(addDays(today, 3), 6), title: '운영 점검 회의(시간 변경)' })).id;
  assert.equal((await by(a)).created_by, adm.id);
  // 대표가 원본 주소의 '이번 일정만'으로 둘째 날을 비공개로 바꾸며 내용을 적음
  await patch(P.owner, rec.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 6), isPrivate: true, title: '대표 면담', description: '대표 비밀 ①' });
  assert.deepEqual(await by(a), { created_by: P.owner.id, is_private: true, private_own: true });
  assert.deepEqual(await see(P.owner, a), [200, '대표 면담', true], '비공개로 한 사람에게는 그대로');
  assert.deepEqual(await see(adm, a), [200, '바쁨', false], '예전에 고친 사람에게는 바쁨');
  assert.equal((await list(adm)).find((e) => e.id === a).title, '바쁨', '목록도 같게');
  // 셋째 날은 그 회차를 직접 열어 비공개로
  await patch(P.owner, b, { scope: 'this', isPrivate: true, title: '대표 면담 2', description: '대표 비밀 ②' });
  assert.deepEqual(await by(b), { created_by: P.owner.id, is_private: true, private_own: true });
  assert.deepEqual(await see(adm, b), [200, '바쁨', false]);
  assert.deepEqual(await see(P.owner, b), [200, '대표 면담 2', true]);
  // 이미 비공개인 줄은 다시 저장해도 주인이 바뀌지 않음
  await patch(P.owner, b, { scope: 'this', isPrivate: true, description: '대표 비밀 ②(보완)' });
  assert.equal((await by(b)).created_by, P.owner.id);
  await P.head.c.ok('DELETE', `/api/events/${rec.id}?scope=all`);
});

test("검수 12/30: '이후 일정'으로 나눌 때 워크인 화상회의 주소는 새 묶음으로 넘기지 않음(회의는 원본 일정에 묶여 있음) — 바깥 주소는 넘김", async () => {
  const rec = await mk(P.head, { title: '주간 화상 회의', rrule: 'FREQ=DAILY;COUNT=6', meetingUrl: 'https://app.example.com/meet/priv1230-meet', start: at(addDays(today, 1), 19), end: at(addDays(today, 1), 20) });
  await sql`insert into meetings (tenant, code, kind, event_id, title) values ('default', 'priv1230-meet', 'event', ${rec.id}, '주간 화상 회의')`;
  const cut = await patch(P.head, rec.id, { scope: 'following', occurrenceStart: iso(addDays(today, 3), 19) });
  assert.equal((await sql`select meeting_url from events where id = ${cut.newSeriesId}`)[0].meeting_url, null, '새 묶음에는 워크인 회의 주소가 없음');
  assert.equal((await sql`select meeting_url from events where id = ${rec.id}`)[0].meeting_url, 'https://app.example.com/meet/priv1230-meet', '원본은 그대로');
  // 워크인 회의를 켰다 끈 기록이 있어도, 지금 적힌 주소가 바깥 주소면 새 묶음으로 넘김
  const zoom = await mk(P.head, { title: '주간 줌 회의', rrule: 'FREQ=DAILY;COUNT=6', meetingUrl: 'https://zoom.example.com/j/123', start: at(addDays(today, 1), 21), end: at(addDays(today, 1), 22) });
  await sql`insert into meetings (tenant, code, kind, event_id, title, status) values ('default', 'priv1230-old', 'event', ${zoom.id}, '주간 줌 회의', 'ended')`;
  const cut2 = await patch(P.head, zoom.id, { scope: 'following', occurrenceStart: iso(addDays(today, 3), 21) });
  assert.equal((await sql`select meeting_url from events where id = ${cut2.newSeriesId}`)[0].meeting_url, 'https://zoom.example.com/j/123', '바깥 주소는 넘어감');
});

test("재검수 12/30: 회차 주소로 원본을 건드리는 길 · 나누면서 비공개로 바꾸기 · '이후 일정'으로 비공개 끄기", async () => {
  const adm = P.adm;
  const ver = async (who, id) => (await who.c.ok('GET', `/api/events/${id}`)).event.version;
  const rec = await mk(P.head, { title: '본부 정례 보고', calendarId: T.company, rrule: 'FREQ=DAILY;COUNT=6', start: at(addDays(today, 1), 7), end: at(addDays(today, 1), 8) });
  // 남이 만든 공개 묶음을 나누면서 비공개로: 저장 뒤 자기에게도 '바쁨'이 되는 사람은 거절(만든 사람·일정 주인·참석자만)
  const no = await adm.c.req('PATCH', `/api/events/${rec.id}`, { scope: 'following', occurrenceStart: iso(addDays(today, 5), 7), isPrivate: true, version: await ver(adm, rec.id) });
  assert.equal(no.status, 400, JSON.stringify(no.body));
  assert.equal((await sql`select count(*)::int n from events where title = '본부 정례 보고' and recurring_event_id is null and deleted_at is null`)[0].n, 1, '거절되면 묶음이 나뉘지 않음');
  // 관리자가 둘째 날 회차를 고침(그 회차 줄을 만든 사람 = 관리자)
  const ex = (await patch(adm, rec.id, { scope: 'this', occurrenceStart: iso(addDays(today, 2), 7), title: '본부 정례 보고(장소 변경)' })).id;
  // 만든 사람이 '전체 일정'으로 비공개 → 관리자에게 원본은 '바쁨', 관리자가 고친 회차는 물려받아 비공개
  await patch(P.head, rec.id, { scope: 'all', isPrivate: true });
  assert.equal((await open(adm, rec.id)).body.event.title, '바쁨');
  assert.equal(await priv(ex), true);
  // 자기 회차 주소로 '전체 일정'을 보내 원본의 비공개를 끄거나 묶음을 통째로 지울 수 없음
  const exV = await ver(adm, ex);
  assert.equal((await adm.c.req('PATCH', `/api/events/${ex}`, { scope: 'all', isPrivate: false, title: '열림', version: exV })).status, 404);
  assert.equal((await adm.c.req('DELETE', `/api/events/${ex}?scope=all`)).status, 404);
  const [m] = await sql`select is_private, title, deleted_at from events where id = ${rec.id}`;
  assert.deepEqual([m.is_private, m.title, m.deleted_at], [true, '본부 정례 보고', null], '원본은 그대로');
  // 자기 회차만 고치는 것은 그대로
  assert.equal((await adm.c.req('PATCH', `/api/events/${ex}`, { scope: 'this', title: '본부 정례 보고(장소 재변경)', version: exV })).status, 200);
  // 3차 검수 12/30: 자기 회차 주소로 자기를 원본 참석자에 넣는 값은 버려짐(회차만 저장) — 비공개 원본이 열리지 않음
  const inAtt = await adm.c.req('PATCH', `/api/events/${ex}`, { scope: 'this', attendeeIds: [adm.id], reminderMinutes: [5], version: await ver(adm, ex) });
  assert.equal(inAtt.status, 200, JSON.stringify(inAtt.body));
  assert.equal((await sql`select count(*)::int n from event_attendees where event_id = ${rec.id}`)[0].n, 0, '원본 참석자는 그대로');
  assert.equal((await open(adm, rec.id)).body.event.title, '바쁨');
  assert.equal((await adm.c.get(`/api/events/${rec.id}/notes`)).status, 404);
  // 자기 회차 주소로 [업무 리스트에도 추가] — 업무 제목이 원본에서 오므로 원본이 '바쁨'이면 만들지 않음
  assert.equal((await adm.c.req('PATCH', `/api/events/${ex}`, { scope: 'this', alsoTask: true, version: await ver(adm, ex) })).status, 404);
  assert.equal((await sql`select count(*)::int n from tasks where title = '본부 정례 보고' and deleted_at is null`)[0].n, 0);
  // '이후 일정'으로 비공개를 끄면 그 구간의 고쳐 둔 회차도 함께 공개(전에는 그 회차만 '바쁨'으로 남음)
  const cut = await patch(P.head, rec.id, { scope: 'following', occurrenceStart: iso(addDays(today, 2), 7), isPrivate: false });
  assert.deepEqual([await priv(cut.newSeriesId), await priv(ex)], [false, false]);
  assert.equal((await open(P.hqm, ex)).body.event.title, '본부 정례 보고(장소 재변경)');
  // 만든 사람은 나누면서 비공개로 바꿀 수 있음
  const cut2 = await patch(P.head, cut.newSeriesId, { scope: 'following', occurrenceStart: iso(addDays(today, 4), 7), isPrivate: true });
  assert.equal(await priv(cut2.newSeriesId), true);
});

test("재검수 12/30: 격리 팀 구성원에게는 같은 팀 동료가 '회사 전체'로 열어도 전과 같음 — 회의 메모·첨부가 새로 열리지 않음", async () => {
  // 본사 조직 밖(지점) 직원 둘을 격리 팀에 — 회사 규칙으로는 서로의 일정을 주소로 열 수 없는 사이
  const site = (await P.owner.c.ok('POST', '/api/admin/org-units', { name: '시험 지점', type: 'branch', parentId: HQ, brandId: 'dagym' })).id;
  const b1 = await invite(P.owner.c, 'b1', '자직원', 'staff', site), b2 = await invite(P.owner.c, 'b2', '차직원', 'staff', site);
  await P.owner.c.ok('POST', '/api/teams', { name: '지점팀', kind: 'team', parentId: T.hq, isolated: true, members: [{ userId: b1.id, lead: false }, { userId: b2.id, lead: false }] });
  const ev = (await mk(b2, { title: '지점 직원 일정', start: at(addDays(today, 8), 10), end: at(addDays(today, 8), 11) })).id;
  const before = [(await open(b1, ev)).status, (await b1.c.get(`/api/events/${ev}/notes`)).status];
  assert.deepEqual(before, [404, 404], '공개 설정 전: 주소로 열 수 없음');
  await b2.c.ok('PUT', '/api/account/schedule-share', { share: 'company' });
  assert.deepEqual([(await open(b1, ev)).status, (await b1.c.get(`/api/events/${ev}/notes`)).status, (await b1.c.get(`/api/events/${ev}/tasks`)).status], [404, 404, 404], '공개 설정 뒤에도 그대로');
});
