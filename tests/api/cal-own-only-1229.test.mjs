// 대표 12/29 '하위 부서가 상위 부서 스케줄이나 업무를 보고 있는지': 조직이 '본사' 하나뿐이고 부서·팀을 3단(본사 → 부서 → 팀)으로 쓰는 회사.
// 회사 설정 '직원은 자기 부서·팀만'(#184)이 켜져 있으면 하위 팀 직원에게 본사·상위 사람의 개인 일정이 보이지 않는다(업무와 같은 기준).
// 그대로인 것: 같은 팀 동료 일정 · 내가 참석자인 일정 · 회사 캘린더 · 본사 사람·대표·관리자가 아래 직원 일정을 보는 것 · 설정이 꺼진 회사.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, resetDb, startServer, seoulToday, addDays } from '../helpers.mjs';

let srv; const P = {}, T = {}, E = {};
const today = seoulToday();
const at = (d, h) => `${d}T${String(h).padStart(2, '0')}:00:00+09:00`;
const HQ = '00000000-0000-0000-0000-000000000001';
async function invite(owner, key, name, role) {
  const inv = await owner.ok('POST', '/api/admin/users', { email: `${key}@own1229.test`, name, role, orgUnitIds: [HQ] });
  const c = new Client(key); await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: `${key}-pass-1234`, ai: true });
  return { c, id: (await c.ok('GET', '/api/auth/me')).user.id };
}
const range = `from=${encodeURIComponent(at(today, 0))}&to=${encodeURIComponent(at(addDays(today, 5), 0))}`;
const seen = async (who) => new Map((await who.c.ok('GET', `/api/events?${range}`)).events.map((e) => [e.id, e]));
const ev = async (who, title, extra) => (await who.c.ok('POST', '/api/events', { title, start: at(addDays(today, 1), 10), end: at(addDays(today, 1), 11), ...extra })).id;

before(async () => {
  await resetDb(); srv = await startServer();
  const owner = new Client('owner');
  await owner.ok('POST', '/api/setup', { secret: 'setup-test', email: 'ceo@own1229.test', name: '가대표', password: 'owner-pass-1234' });
  P.owner = { c: owner, id: (await owner.ok('GET', '/api/auth/me')).user.id };
  P.head = await invite(owner, 'head', '나본부장', 'admin');      // 상위: 본사 구성원 + 운영부 부서장(관리자)
  P.hqm = await invite(owner, 'hqm', '다본사직원', 'staff');      // 본사 부서 구성원(관리자 아님)
  P.dept = await invite(owner, 'dept', '라부서원', 'staff');      // 운영부 구성원(본사 아님 · 운영팀의 위)
  P.s1 = await invite(owner, 's1', '마직원', 'staff');            // 하위: 운영팀
  P.s2 = await invite(owner, 's2', '바직원', 'staff');            // 하위: 운영팀
  P.solo = await invite(owner, 'solo', '사무소속', 'staff');      // 어느 부서·팀에도 없음
  T.hq = (await owner.ok('POST', '/api/teams', { name: '본사', kind: 'hq', members: [{ userId: P.owner.id, lead: true }, { userId: P.head.id, lead: false }, { userId: P.hqm.id, lead: false }] })).id;
  T.dept = (await owner.ok('POST', '/api/teams', { name: '운영부', kind: 'dept', parentId: T.hq, members: [{ userId: P.head.id, lead: true }, { userId: P.dept.id, lead: false }] })).id;
  T.team = (await owner.ok('POST', '/api/teams', { name: '운영팀', kind: 'team', parentId: T.dept, isolated: false, members: [{ userId: P.s1.id, lead: false }, { userId: P.s2.id, lead: false }] })).id;
  E.head = await ev(P.head, '본부장 외부 미팅');
  E.headPrivate = await ev(P.head, '본부장 비공개 약속', { isPrivate: true });
  E.owner = await ev(P.owner, '대표 은행 방문');
  E.hqm = await ev(P.hqm, '본사 직원 병원');
  E.dept = await ev(P.dept, '부서원 교육');
  E.s1 = await ev(P.s1, '직원1 현장 순회');
  E.s2 = await ev(P.s2, '직원2 현장 순회');
  E.invited = await ev(P.head, '주간 회의', { attendeeIds: [P.s1.id] });
  const company = (await owner.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'company');
  E.company = await ev(P.owner, '회사 워크숍', { calendarId: company.id });
  // 겹침 확인·검색용: 본사 팀 캘린더의 일정(대표가 참석자) · 회사 캘린더의 비공개 일정
  const hqCal = (await owner.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'team' && c.team_id === T.hq);
  E.hqTeam = await ev(P.head, '본사 임원 회의', { calendarId: hqCal.id, attendeeIds: [P.owner.id], start: at(addDays(today, 2), 14), end: at(addDays(today, 2), 15) });
  E.companyPrivate = await ev(P.owner, '회사 비공개 협상', { calendarId: company.id, isPrivate: true, attendeeIds: [P.head.id], start: at(addDays(today, 2), 16), end: at(addDays(today, 2), 17) });
});
after(async () => { srv?.proc.kill(); });

const ids = (m, ...keys) => keys.map((k) => m.has(E[k]));

test("설정이 꺼진 회사('부서·팀별' — 예전부터 쓰던 회사)는 그대로: 본사 조직 사람끼리 개인 일정이 보임", async () => {
  assert.equal((await P.owner.c.ok('GET', '/api/org/share-mode')).mode, 'team');
  const m = await seen(P.s1);
  assert.deepEqual(ids(m, 'head', 'headPrivate', 'owner', 'hqm', 'dept', 's2', 'invited', 'company'), [true, true, true, true, true, true, true, true]);
  assert.equal(m.get(E.headPrivate).title, '바쁨');
});

test("'직원은 자기 부서·팀만'을 켜면 하위 팀 직원에게 본사·상위 사람의 개인 일정이 안 보임 — 목록·한 건 열기·사람 칩·통계", async () => {
  await P.owner.c.ok('PUT', '/api/org/share-mode', { mode: 'own' });
  const m = await seen(P.s1);
  assert.deepEqual(ids(m, 'head', 'headPrivate', 'owner', 'hqm', 'dept'), [false, false, false, false, false], "본사·상위 부서 사람의 개인 일정은 '바쁨'으로도 안 보임");
  assert.deepEqual(ids(m, 's1', 's2', 'invited', 'company'), [true, true, true, true], '내 일정 · 같은 팀 동료 · 내가 참석자인 일정 · 회사 캘린더는 그대로');
  assert.equal(m.get(E.invited).title, '주간 회의');
  for (const k of ['head', 'headPrivate', 'owner', 'hqm', 'dept']) assert.equal((await P.s1.c.get(`/api/events/${E[k]}`)).status, 404, `${k}: 주소로 바로 열어도 404`);
  assert.equal((await P.s1.c.get(`/api/events/${E.s2}`)).status, 200);
  assert.equal((await P.s1.c.get(`/api/events/${E.invited}`)).status, 200);
  // 캘린더 화면의 사람 칩 = 같은 팀 동료뿐
  assert.deepEqual((await P.s1.c.ok('GET', '/api/calendars')).peopleIds, [P.s2.id]);
  // 홈 '이번 주 일정'·내보내기도 같은 목록을 씀 — 대표 일정 제목이 섞이지 않음
  const dash = JSON.stringify(await P.s1.c.ok('GET', '/api/dashboard'));
  for (const t of ['대표 은행 방문', '본부장 외부 미팅', '본사 직원 병원', '부서원 교육']) assert.equal(dash.includes(t), false, `홈에 "${t}" 없음`);
  // 달성 통계의 '사람별 일정 시간'에도 본사·상위 사람 이름이 안 나옴
  const stat = (await P.s1.c.ok('GET', '/api/stats?period=month')).calendar ?? [];
  const names = stat.map((r) => r.name);
  for (const n of ['다본사직원', '라부서원']) assert.equal(names.includes(n), false, `통계에 ${n} 없음`); // 대표는 회사 캘린더 일정(회사 워크숍 — 전 직원에게 보임)으로 잡힘
  // Codex PR #100 P2: 본부장이 나를 초대한 회의(주간 회의 60분)만 본부장 이름으로 잡힘 — 본부장의 다른 개인 일정(외부 미팅·비공개 약속)은 안 셈
  if (addDays(today, 1).slice(0, 7) === today.slice(0, 7)) assert.equal(stat.find((r) => r.name === '나본부장')?.minutes, 60, '초대받은 회의만 셈');
});

test('일정 겹침 확인·검색: 내가 볼 수 없는 일정의 제목은 나오지 않음(바쁜 시간과 이름만)', async () => {
  const q = (who, h, ids) => who.c.ok('GET', `/api/events/conflicts?start=${encodeURIComponent(at(addDays(today, 2), h))}&end=${encodeURIComponent(at(addDays(today, 2), h + 1))}&userIds=${ids.join(',')}&withoutMe=1`);
  const low = (await q(P.s1, 14, [P.owner.id])).conflicts;
  assert.deepEqual(low.map((c) => [c.title, c.who]), [['(비공개 일정)', ['가대표']]], '하위 팀 직원: 본사 팀 캘린더 일정은 시간·이름만');
  assert.deepEqual((await q(P.hqm, 14, [P.owner.id])).conflicts.map((c) => c.title), ['본사 임원 회의'], '본사 구성원은 제목까지(본사 팀 캘린더를 볼 수 있음)');
  assert.deepEqual((await q(P.s1, 16, [P.head.id])).conflicts.map((c) => c.title), ['(비공개 일정)'], '회사 캘린더의 비공개 일정도 제목 없이');
  const mine = (await P.head.c.ok('GET', `/api/events/conflicts?start=${encodeURIComponent(at(addDays(today, 2), 16))}&end=${encodeURIComponent(at(addDays(today, 2), 17))}`)).conflicts;
  assert.deepEqual(mine.map((c) => c.title), ['회사 비공개 협상'], '참석자 본인에게는 제목까지');
  const find = async (who, term) => (await who.c.ok('GET', `/api/search?q=${encodeURIComponent(term)}`)).events.map((e) => e.title);
  assert.deepEqual(await find(P.s1, '비공개 협상'), [], '비공개 일정 제목은 검색에 안 나옴');
  assert.deepEqual(await find(P.hqm, '비공개 협상'), [], '본사 사람이어도 주인·참석자가 아니면 안 나옴');
  assert.deepEqual(await find(P.head, '비공개 협상'), ['회사 비공개 협상'], '참석자는 검색됨');
  assert.deepEqual(await find(P.s1, '워크숍'), ['회사 워크숍'], '공개된 회사 일정은 그대로 검색됨');
});

test('위에서 아래는 그대로 보임: 부서 구성원 → 아래 팀 직원 · 본사 사람·대표·관리자 → 전 직원', async () => {
  const d = await seen(P.dept);
  assert.deepEqual(ids(d, 's1', 's2'), [true, true], '운영부 구성원은 아래 운영팀 직원 일정을 봄');
  assert.deepEqual(ids(d, 'head', 'owner', 'hqm'), [true, false, false], '같은 운영부 사람(부서장)은 보이고, 그 위 본사 사람은 안 보임');
  assert.deepEqual(new Set((await P.dept.c.ok('GET', '/api/calendars')).peopleIds), new Set([P.head.id, P.s1.id, P.s2.id]));
  for (const who of [P.hqm, P.head, P.owner]) {
    const m = await seen(who);
    assert.deepEqual(ids(m, 'head', 'owner', 'hqm', 'dept', 's1', 's2', 'company'), [true, true, true, true, true, true, true], '본사 사람·대표·관리자는 예전과 같음');
  }
  assert.equal((await seen(P.hqm)).get(E.headPrivate).title, '바쁨', '비공개 일정은 본사 사람에게도 제목 없이');
});

test("모두의 일정 표시(forAll): 회사·내 팀 공용 캘린더의 참석자 없는 일정만 — '내 일정' 기본 화면에서 전사 일정이 빠지지 않게", async () => {
  const teamCal = (await P.head.c.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'team' && c.team_id === T.team);
  const teamEv = await ev(P.head, '운영팀 주간 점검', { calendarId: teamCal.id });
  const leave = await ev(P.head, '본부장 휴가', { calendarId: (await P.head.c.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'company').id, kind: 'vacation' });
  const m = await seen(P.s1);
  assert.deepEqual([E.company, teamEv, E.companyPrivate, leave, E.invited, E.s2, E.s1].map((id) => m.get(id)?.forAll), [true, true, false, false, false, false, false],
    '회사 일정·내 팀 일정만 모두의 일정 — 가려진 비공개·남의 휴가·개인 캘린더 일정은 아님');
  const h = await seen(P.head); // 본부장: 운영팀의 위 부서장이라 팀 캘린더는 보이지만 직접 속한 팀이 아님(만든 사람이라 자기 일정이긴 함)
  assert.deepEqual([E.company, teamEv, E.hqTeam].map((id) => h.get(id)?.forAll), [true, false, false], '직접 속한 팀이 아니면 아님 · 참석자가 있는 일정은 아님');
  // 반복 일정에서 한 번만 종류를 바꾸면(이번 일정만) 그 회차의 종류로 다시 계산 — 휴가로 바꾼 회차만 모두의 일정에서 빠짐 (Codex PR #101 P2)
  const coCal = (await P.head.c.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'company').id;
  const rec = await P.head.c.ok('POST', '/api/events', { title: '매일 조회', calendarId: coCal, start: at(addDays(today, 1), 14), end: at(addDays(today, 1), 15), rrule: 'FREQ=DAILY;COUNT=3' });
  await P.head.c.ok('PATCH', `/api/events/${rec.id}`, { scope: 'this', occurrenceStart: new Date(at(addDays(today, 2), 14)).toISOString(), kind: 'vacation', version: rec.version });
  const occ = (await P.s1.c.ok('GET', `/api/events?${range}`)).events.filter((e) => e.seriesId === rec.id).map((e) => [e.kind, e.forAll]);
  assert.deepEqual(occ, [['normal', true], ['vacation', false], ['normal', true]], '휴가로 바꾼 회차만 모두의 일정 아님');
  for (const id of [teamEv, leave, rec.id]) await P.head.c.ok('DELETE', `/api/events/${id}`); // 뒤 장면(통계 분 수)에 섞이지 않게
});

test('부서·팀에 속하지 않은 직원은 남의 개인 일정이 안 보이고, 설정을 되돌리면 다시 보임', async () => {
  const m = await seen(P.solo);
  assert.deepEqual(ids(m, 'head', 'owner', 'hqm', 'dept', 's1', 's2'), [false, false, false, false, false, false]);
  assert.equal(m.has(E.company), true);
  assert.deepEqual((await P.solo.c.ok('GET', '/api/calendars')).peopleIds, []);
  await P.owner.c.ok('PUT', '/api/org/share-mode', { mode: 'team' });
  assert.deepEqual(ids(await seen(P.s1), 'head', 'owner', 'hqm', 'dept'), [true, true, true, true]);
  await P.owner.c.ok('PUT', '/api/org/share-mode', { mode: 'own' });
});

test('격리 팀 구성원은 예전처럼 같은 팀 사람만 — 한 건 열기·통계도 같은 기준', async () => {
  await P.owner.c.ok('PATCH', `/api/teams/${T.team}`, { isolated: true });
  const m = await seen(P.s1);
  assert.deepEqual(ids(m, 'head', 'owner', 'hqm', 'dept', 's2', 'invited', 'company'), [false, false, false, false, true, true, false]);
  for (const k of ['head', 'owner', 'hqm']) assert.equal((await P.s1.c.get(`/api/events/${E[k]}`)).status, 404, `${k}: 격리 팀 직원이 주소로 열어도 404`);
  assert.deepEqual((await P.s1.c.ok('GET', '/api/calendars')).peopleIds, [P.s2.id]);
  const stat = (await P.s1.c.ok('GET', '/api/stats?period=month')).calendar ?? [];
  for (const n of ['다본사직원', '가대표']) assert.equal(stat.some((r) => r.name === n), false, `격리 팀 직원 통계에 ${n} 없음`);
  if (addDays(today, 1).slice(0, 7) === today.slice(0, 7)) assert.equal(stat.find((r) => r.name === '나본부장')?.minutes, 60, '격리 팀 직원도 초대받은 회의만 셈');
  assert.equal((await P.s1.c.get(`/api/events/${E.s2}`)).status, 200, '같은 격리 팀 동료의 일정은 열림(둘 다 본사 조직 소속 — 예전과 같음)');
  await P.owner.c.ok('PATCH', `/api/teams/${T.team}`, { isolated: false });
});

test("부서·팀을 하나도 쓰지 않는 회사는 설정이 켜져 있어도 그대로(새로 가입한 회사의 기본 — 직원끼리 일정이 끊기지 않음)", async () => {
  assert.equal((await P.owner.c.ok('GET', '/api/org/share-mode')).mode, 'own');
  assert.deepEqual(ids(await seen(P.s1), 'head', 'owner'), [false, false], '부서·팀이 있는 동안은 안 보임');
  for (const id of [T.team, T.dept, T.hq]) await P.owner.c.ok('PATCH', `/api/teams/${id}`, { archived: true });
  const m = await seen(P.s1);
  assert.deepEqual(ids(m, 'head', 'owner', 'hqm', 'dept', 's2'), [true, true, true, true, true], '부서·팀이 없으면 예전처럼 본사 조직 사람끼리');
  assert.equal(m.get(E.headPrivate).title, '바쁨');
  assert.equal((await P.s1.c.ok('GET', '/api/calendars')).peopleIds.length, 6);
});
