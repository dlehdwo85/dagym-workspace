// 대표 12/30 '워크인 알림에 서버오류': 공공데이터 원천(정부 서버)이 잠깐 안 받아 준 실패(연결 실패·시간 초과·원천 쪽 5xx)는
// 워크인 서버 고장이 아니므로 바로 '서버 오류'로 알리지 않는다 — 연속 3번째에 한 번. 열쇠·주소 문제(403 등)는 바로 알림.
// (행안부 인허가 전용 길은 주소가 정부 서버로 고정돼 있어 여기서는 같은 판정·연속 횟수를 쓰는 공통 수집기와 청약홈으로 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const PORT = 3311, CODE = '15154949', APPLY = '15098547';
let srv, ctx, sql, fake, mode = 'ok';
before(async () => {
  fake = http.createServer((req, res) => {
    if (mode === 'drop') return void req.socket.destroy(); // 연결을 받자마자 끊음 → fetch failed
    if (mode === '503') { res.statusCode = 503; return void res.end('Service Unavailable'); }
    if (mode === '403') { res.statusCode = 403; return void res.end(JSON.stringify({ code: -4, msg: '등록되지 않은 인증키' })); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: [
      { MNG_NO: 'D1', BPLC_NM: '알림시험 시설관리', ROAD_NM_ADDR: '경기도 성남시 분당구 판교로 1', SALS_STTS_NM: '영업/정상', LCPMT_YMD: '20261210' },
    ] }, totalCount: 1 } }, data: [], matchCount: 0 }));
  }).listen(PORT);
  await resetDb(); srv = await startServer({ DATA_GO_KR_SERVICE_KEY: 'test-key' }); sql = testDb(); ctx = await bootstrap();
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  await sql`update data_sources set endpoint = ${'http://localhost:' + PORT + '/permit'} where code = ${CODE}`;
  await sql`update data_sources set endpoint = ${'http://localhost:' + PORT + '/apply'} where code = ${APPLY}`;
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

const run = (code, extra = {}) => ctx.owner.ok('POST', '/api/platform/sales-sources', { code, run: true, maxPages: 1, ...extra });
const logs = async (source) => (await sql`select message from error_logs where source = ${source} order by id`).map((r) => r.message);
const alerts = async () => (await sql`select count(*)::int n from notifications where type = 'server_error'`)[0].n;
const state = async (code) => { const [s] = await sql`select last_error from data_sources where code = ${code}`; const [k] = await sql`select (value->>'streak')::int n from app_settings where key = ${'sales_src_down:' + code}`; return [s.last_error, k?.n ?? null]; };

test('공통 수집기: 연결 실패·503 은 3번 연속일 때만 서버 오류 알림 · 다시 받아지면 횟수 0 · 403 은 바로 알림', async () => {
  mode = 'drop';
  const a = await run(CODE);
  assert.match(a.error, /fetch failed/, JSON.stringify(a));
  assert.deepEqual([await logs('sales.collect'), await alerts()], [[], 0], '첫 번째 연결 실패: 서버 오류 기록·알림 없음');
  let [err, n] = await state(CODE);
  assert.match(err, /다음 실행에서 다시 받음\(연속 1번\)/); assert.equal(n, 1);
  mode = '503';
  const b = await run(CODE);
  assert.match(b.error, /HTTP 503/);
  assert.deepEqual([await logs('sales.collect'), await alerts()], [[], 0], '두 번째(원천 쪽 503): 아직 알리지 않음');
  mode = 'drop';
  await run(CODE);
  const l3 = await logs('sales.collect');
  assert.equal(l3.length, 1, '세 번째 연속: 한 번 알림'); assert.match(l3[0], /응답하지 않음\(시간 초과·연결 실패\)이 3번 연속/);
  assert.equal(await alerts(), 1, '플랫폼 운영자에게 서버 오류 알림 1건');
  await run(CODE);
  assert.equal((await logs('sales.collect')).length, 1, '네 번째: 다시 알리지 않음(그 뒤 7번마다)');
  // 다시 받아지면 오류 표시·연속 횟수가 지워짐
  mode = 'ok';
  const ok = await run(CODE);
  assert.equal(ok.count, 1, JSON.stringify(ok));
  assert.deepEqual(await state(CODE), [null, 0]);
  mode = 'drop';
  await run(CODE);
  [err, n] = await state(CODE);
  assert.equal(n, 1, '성공 뒤 다시 실패하면 1번부터'); assert.equal((await logs('sales.collect')).length, 1);
  // 열쇠·주소 문제는 기다려도 안 풀림 → 바로 알림, 연속 횟수는 0
  mode = '403';
  const k = await run(CODE);
  assert.match(k.error, /HTTP 403/);
  const l4 = await logs('sales.collect');
  assert.equal(l4.length, 2, '403 은 바로 기록'); assert.doesNotMatch(l4[1], /연속/);
  assert.deepEqual(await state(CODE), ['HTTP 403', 0]);
});

test('청약홈: 세 종류가 모두 원천 장애(503·연결 실패)면 바로 알리지 않고, 인증 오류가 섞이면 바로 알림', async () => {
  mode = '503';
  const a = await run(APPLY, { days: 30 });
  assert.ok(a.error, JSON.stringify(a));
  assert.deepEqual(await logs('sales.applyhome'), [], '원천 쪽 503 뿐: 서버 오류 기록 없음');
  assert.match((await state(APPLY))[0], /다음 실행에서 다시 받음\(연속 1번\)/);
  mode = 'drop';
  await run(APPLY, { days: 30 });
  assert.deepEqual(await logs('sales.applyhome'), []);
  mode = '403';
  await run(APPLY, { days: 30 });
  const l = await logs('sales.applyhome');
  assert.equal(l.length, 1, '인증 오류는 바로 기록'); assert.match(l[0], /HTTP 403/);
  assert.equal((await state(APPLY))[1], 0);
});
