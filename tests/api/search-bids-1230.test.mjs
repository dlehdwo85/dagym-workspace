// 대표 12/30(아침 입찰 메일에 온 공고 이름을 위쪽 검색창에 넣으니 0건 → 누락처럼 보임): 검색 창이 따로 부르는 GET /api/search/bids?q=
// 영업 › 입찰 '전체' 목록(salesView)을 그대로 불러 제목·기관·공고번호에 검색어가 든 것만 최대 5건 [{ id, title, agency, deadline, status }].
//   영업 공간 직원은 제목으로 찾음 · 영업 공간 밖 직원은 빈 목록(200) · 1자 검색어는 빈 목록 · [취소]로 넘긴 공고는 안 나옴 · 번호 둘인 같은 공고는 1건
//   입찰을 쓰지 않는 회사·검색어를 안 넣은 다른 회사는 빈 목록(기본 회사의 관련 공고가 넘어가지 않음) · 기존 /api/search 는 그대로
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb, seoulToday, addDays } from '../helpers.mjs';

let srv, ctx, sql, cafe, con;
const today = seoulToday();
const d = (n) => addDays(today, n);
const at = (day, hm = '09:00') => `${day}T${hm}:00+09:00`;
const put = (row) => sql`insert into sales_src_rows (scope, tbl, src_id, row) values ('global', 'procurement_notices', ${row.id}, ${sql.json({ related: true, fit_business: '시험사업', notice_kind: 'new', current_status: '진행중',
  posted_date: d(-2), first_seen_at: at(d(-2)), ...row })})`;
const kapt = (id, o) => put({ id, source_type: 'kapt_bid', source_external_id: id, source_url: `https://www.k-apt.go.kr/bid/bidDetail.do?bidNum=${id}`, ...o });
const find = (c, q) => c.req('GET', `/api/search/bids?q=${encodeURIComponent(q)}`);
// 다른 회사 만들기 — sales-tenant-judge-1026.test.mjs 와 같은 가입 흐름(영업 공간까지 켬)
async function join(email, company, industry) {
  await sql`delete from signup_attempts`;
  const c = new Client(email);
  const r = await c.ok('POST', '/api/auth/signup', { email, password: 'signup-pass-1234', name: '새대표', mode: 'team', company, industry, agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  await c.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  return { c };
}
const T_FIT = '[서울] 검색시험 단지 피트니스 위탁운영 사업자 선정';
const T_POOL = '검색시험 문화센터 수영장 위탁운영 용역';
const T_LEASE = '검색시험 체육센터 부대시설 임대 입찰 공고';

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['sales'] }); // 직원 가 = 영업 공간 · 직원 나 = 영업 공간 밖
  await kapt('S1230-K1', { title: T_FIT, issuer: '검색기관가 관리사무소', office_address: '검색주소길 77', deadline_at: at(d(5), '17:00') });
  await put({ id: 'S1230-W1', source_type: 'g2b_bid', source_external_id: 'R1230W0001-000', source_url: 'https://www.g2b.go.kr/link/R1230W0001', title: T_POOL, issuer: '검색시험시', deadline_at: at(d(6), '10:00') });
  // 같은 공고가 번호 두 개(제목·기관·마감 같음) — 화면은 카드 한 장
  const lease = { source_type: 'onbid_lease', title: T_LEASE, issuer: '검색시험 시설공단', deadline_at: at(d(4), '15:00') };
  await put({ id: 'S1230-O1', source_external_id: 'OB1230-0001', source_url: 'https://notice.example.test/OB1230-0001', ...lease });
  await put({ id: 'S1230-O2', source_external_id: 'OB1230-0002', source_url: 'https://notice.example.test/OB1230-0002', ...lease, posted_date: d(-1), first_seen_at: at(d(-1)) });
  for (let k = 1; k <= 6; k++) await kapt(`S1230-M${k}`, { title: `[경기] 검색다건 단지 ${k}차 커뮤니티 위탁운영 사업자 선정`, issuer: `검색다건 단지 ${k}차`, deadline_at: at(d(7 + k), '17:00') });
  cafe = await join('ceo@cafe-1230.test', '시험카페', '외식·카페');       // 영업 용어 묶음 '일반' → 입찰·공고를 쓰지 않는 회사
  con = await join('ceo@con-1230.test', '시험건설', '건설·시설관리');     // 입찰은 켜져 있지만 관심 검색어를 아직 안 넣은 회사
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('영업 공간 직원은 제목·기관·공고번호로 찾음 — 최대 5건 [{ id, title, agency, deadline, status }] · 다른 칸에만 든 말은 안 나옴', async () => {
  const r = await find(ctx.staffA.client, '검색시험 단지 피트니스');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, [{ id: 'S1230-K1', title: T_FIT, agency: '검색기관가 관리사무소', deadline: d(5), status: '진행중' }]);
  assert.deepEqual((await find(ctx.owner, '검색기관가')).body.map((n) => n.id), ['S1230-K1'], '기관 이름');
  assert.deepEqual((await find(ctx.owner, 's1230-k1')).body.map((n) => n.id), ['S1230-K1'], '공고번호(대소문자 무시)');
  assert.deepEqual((await find(ctx.owner, '검색주소길')).body, [], '주소 같은 다른 칸에만 든 말은 검색 창에 안 나옴(입찰 화면 찾기는 모든 칸)');
  const many = await find(ctx.owner, '검색다건');
  assert.equal(many.body.length, 5, '6건 가운데 5건까지');
  assert.ok(many.body.every((n) => Object.keys(n).sort().join() === 'agency,deadline,id,status,title'), '원본 줄·메모 같은 다른 칸은 안 내려감');
});

test('영업 공간 밖 직원은 오류가 아니라 빈 목록(200) · 로그인 없으면 401 · 기존 /api/search 는 그대로', async () => {
  const r = await find(ctx.staffB.client, '검색시험 단지 피트니스');
  assert.deepEqual([r.status, r.body], [200, []]);
  assert.equal((await ctx.staffB.client.req('GET', '/api/sales/src?view=bids&tab=all')).status, 404, '입찰 목록 자체는 영업 공간 밖이라 404');
  assert.equal((await new Client().get(`/api/search/bids?q=${encodeURIComponent('검색시험')}`)).status, 401);
  const old = await ctx.staffA.client.ok('GET', `/api/search?q=${encodeURIComponent('검색시험')}`);
  assert.deepEqual(Object.keys(old).sort(), ['events', 'people', 'projects', 'tasks'], '업무·프로젝트·사람·일정 검색은 입찰을 읽지 않음');
});

test('1자 검색어·빈 검색어는 빈 목록', async () => {
  for (const q of ['검', ' 검 ', '', '  ']) { const r = await find(ctx.owner, q); assert.deepEqual([r.status, r.body], [200, []], JSON.stringify(q)); }
  assert.equal((await find(ctx.owner, '검색')).body.length, 5, '2자부터 찾음(5건까지)');
});

test('[취소]로 넘긴 공고는 안 나옴 — 입찰 전체 목록과 같게', async () => {
  assert.deepEqual((await find(ctx.owner, '검색시험 문화센터')).body.map((n) => n.id), ['S1230-W1'], '넘기기 전에는 보임');
  await ctx.owner.ok('POST', '/api/sales/work', { kind: 'bid', id: 'S1230-W1', status: '대상아님' });
  assert.deepEqual((await find(ctx.owner, '검색시험 문화센터')).body, []);
  const all = await ctx.owner.ok('GET', `/api/sales/src?view=bids&tab=all&q=${encodeURIComponent('검색시험 문화센터')}`);
  assert.equal(all.items.length, 0, '입찰 전체 목록에서도 빠져 있음(같은 기준)');
});

test('번호 둘인 같은 공고는 1건', async () => {
  const r = await find(ctx.owner, '검색시험 체육센터 부대시설');
  assert.equal(r.body.length, 1, JSON.stringify(r.body));
  assert.ok(['S1230-O1', 'S1230-O2'].includes(r.body[0].id)); assert.equal(r.body[0].deadline, d(4));
  assert.deepEqual((await find(ctx.owner, 'OB1230')).body.length, 1, '공고번호로 찾아도 카드 한 장');
});

test('입찰을 쓰지 않는 회사·관심 검색어를 안 넣은 다른 회사는 빈 목록(200) — 기본 회사의 관련 공고가 넘어가지 않음', async () => {
  assert.equal((await cafe.c.req('GET', '/api/sales/src?view=bids&tab=all')).status, 404, '입찰을 쓰지 않는 회사');
  const b0 = await con.c.ok('GET', '/api/sales/src?view=bids&tab=all');
  assert.deepEqual([b0.items.length, b0.needKeywords], [0, true], '입찰은 켜져 있고 관심 검색어가 없는 회사 — 입찰 목록이 비어 있음');
  for (const [who, c] of [['입찰 미사용 회사', cafe.c], ['검색어 없는 회사', con.c]]) for (const q of ['검색시험', '검색다건', 'S1230-K1']) {
    const r = await find(c, q); assert.deepEqual([r.status, r.body], [200, []], `${who} · ${q}`);
  }
});
