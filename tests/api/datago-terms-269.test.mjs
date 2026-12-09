// #269(대표 12/09 '공공데이터 활용기간 임박하면 알림'): 플랫폼 운영 표(53건) · 날짜 고치기 · 90·30·7일 전 알림(같은 단계 한 번, 더 급한 단계만) ·
// 실제 호출이 권한·기간 만료 오류(30)로 실패하면 그날 바로 알림(한도 넘김 22 는 빼고) — 구조 시험(가짜 원천), 실제 포털 만료 응답은 확인 못함
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { bootstrap, resetDb, startServer, testDb, tick } from '../helpers.mjs';

const PORT = 3279;
const kst = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
const today = kst(new Date());
const plus = (n) => kst(new Date(Date.parse(`${today}T12:00:00+09:00`) + n * 864e5));
let srv, ctx, sql, fake; let mode = 'denied';
before(async () => {
  fake = http.createServer(async (req, res) => {
    for await (const _ of req) { /* 본문 없음 */ }
    res.statusCode = 200; res.setHeader('content-type', 'application/xml');
    const code = mode === 'quota' ? ['22', 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR'] : ['30', 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR'];
    res.end(`<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>${code[1]}</returnAuthMsg><returnReasonCode>${code[0]}</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>`);
  }).listen(PORT);
  await resetDb(); srv = await startServer({ SALES_COLLECT_TEST_BASE: `http://localhost:${PORT}`, DATA_GO_KR_SERVICE_KEY: 'test-key' }); sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });
const notes = () => sql`select title, body from notifications where user_id = ${ctx.ownerId} and type = 'datago_expiry' order by created_at`;
// 정기 실행(tick)이 가짜 원천을 불러 권한 오류(30) 알림이 함께 생길 수 있음 → 기간 알림만 셈
const termNotes = async () => (await notes()).filter((r) => r.title.includes('활용기간'));

test('표: 운영자만 · 53건 · 가장 이른 만료 먼저 · 날짜 고치기·처음 값', async () => {
  await sql`update users set platform_admin = false where id = ${ctx.ownerId}`;
  assert.equal((await ctx.staffA.client.get('/api/platform/datago-terms')).status, 404);
  assert.equal((await ctx.owner.req('GET', '/api/platform/datago-terms')).status, 404, '회사 대표도 운영자가 아니면 404');
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  const d = await ctx.owner.ok('GET', '/api/platform/datago-terms');
  assert.equal(d.total, 53);
  assert.deepEqual([d.rows[0].id, d.rows[0].end], ['kasi_holiday', '2028-04-26']);
  assert.equal(d.rows.filter((r) => r.end == null).length, 3, '날짜 모름 3건은 뒤로');
  assert.ok(d.rows.slice(-3).every((r) => r.end == null));
  const e = await ctx.owner.ok('PUT', '/api/platform/datago-terms', { id: 'gov24', end: '2029-01-31' });
  assert.deepEqual(['2029-01-31', true], [e.rows.find((r) => r.id === 'gov24').end, e.rows.find((r) => r.id === 'gov24').edited]);
  const back = await ctx.owner.ok('PUT', '/api/platform/datago-terms', { id: 'gov24', end: null });
  assert.equal(back.rows.find((r) => r.id === 'gov24').edited, false, '처음 값(없음)으로 되돌리면 고친 기록 지움');
  assert.equal((await ctx.owner.req('PUT', '/api/platform/datago-terms', { id: 'nope', end: '2029-01-01' })).status, 404);
  assert.equal((await ctx.owner.req('PUT', '/api/platform/datago-terms', { id: 'gov24', end: '2029/01/01' })).status, 400);
  assert.ok((await sql`select 1 from audit_logs where action = 'platform.datago_term'`).length >= 2);
});

test('90·30·7일 전 알림: 같은 단계 한 번 · 날짜를 고치면 다시 · 7일 보낸 뒤 30일은 안 보냄', async () => {
  mode = 'quota'; // 정기 실행이 부르는 수집이 권한 오류 알림을 만들지 않게(그 알림은 다음 시험에서)
  await tick();
  assert.equal((await termNotes()).length, 0, '모두 90일 넘게 남음');
  await ctx.owner.ok('PUT', '/api/platform/datago-terms', { id: 'kasi_holiday', end: plus(20) });
  await tick();
  let n = await termNotes();
  assert.equal(n.length, 1); assert.match(n[0].title, /공공데이터 활용기간 20일 남음 1건/); assert.match(n[0].body, /한국천문연구원 특일 정보/);
  await tick();
  assert.equal((await termNotes()).length, 1, '같은 단계는 한 번');
  await ctx.owner.ok('PUT', '/api/platform/datago-terms', { id: 'kasi_holiday', end: plus(5) });
  await tick(); n = await termNotes();
  assert.equal(n.length, 2); assert.match(n[1].title, /5일 남음/);
  await ctx.owner.ok('PUT', '/api/platform/datago-terms', { id: 'kasi_holiday', end: plus(-1) });
  await tick(); n = await termNotes();
  assert.equal(n.length, 3); assert.match(n[2].title, /끝남·임박 1건/);
  await ctx.owner.ok('PUT', '/api/platform/datago-terms', { id: 'kasi_holiday', end: '2028-04-26' }); // 연장 = 처음 값
  await tick(); assert.equal((await termNotes()).length, 3, '연장하면 더 안 보냄');
});

test('호출이 권한 오류(30)로 실패하면 그날 바로 알림 · 표에 최근 실패 · 한도 넘김(22)은 알림 안 함', async () => {
  mode = 'denied'; await sql`update app_settings set value = jsonb_set(value, '{fails}', '{}'::jsonb) where key = 'datago_term_alerts'`;
  const before = (await notes()).length;
  await ctx.owner.req('POST', '/api/sales/collectors/g2b_bid_notices/run', {});
  let n = await notes();
  assert.equal(n.length, before + 1, '권한 오류 알림 한 번(여러 기능이 실패해도 한 통)');
  assert.match(n.at(-1).title, /공공데이터 호출 실패\(기간 만료·권한 오류\)/);
  assert.match(n.at(-1).body, /조달청 나라장터 입찰공고정보/);
  const row = (await ctx.owner.ok('GET', '/api/platform/datago-terms')).rows.find((r) => r.id === 'pps_bid');
  assert.equal(row.lastFail.day, today); assert.match(row.lastFail.msg, /활용신청 필요/); assert.ok(!row.lastFail.msg.includes('test-key'));
  await ctx.owner.req('POST', '/api/sales/collectors/g2b_bid_notices/run', {});
  assert.equal((await notes()).length, before + 1, '같은 날 같은 서비스는 한 번');
  mode = 'quota'; await sql`update app_settings set value = jsonb_set(value, '{fails}', '{}'::jsonb) where key = 'datago_term_alerts'`;
  await ctx.owner.req('POST', '/api/sales/collectors/g2b_bid_notices/run', {});
  assert.equal((await notes()).length, before + 1, '한도 넘김은 권한 오류 알림이 아님');
});
