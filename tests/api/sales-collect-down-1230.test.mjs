// 대표 12/31 '오류 알림이 올 수 있도록 하는데 해결을 해달라': 공공데이터 원천(정부 서버)이 잠깐 안 받아 준 실패(연결 실패·시간 초과·원천 쪽 5xx)는
//   ① 같은 실행 안에서 바로 다시 ② 같은 날 30분·1시간·2시간·2시간 뒤 다시(하루 4번) ③ 끝내 못 받으면 한 건으로 묶어 알림(자료마다 하루 한 번).
//   열쇠·주소 문제(403 등)·결과 코드·응답 모양은 기다려도 안 풀리므로 예전 그대로 바로 알림. (12/30 의 '연속 3번째부터 알림'은 이것으로 바뀜)
// 시각(18시·30분 뒤)에 흔들리지 않게 수집 함수를 이 프로세스에서 now 를 넣어 부른다(jiti — mkt-trial-free-d56 과 같은 방식). 운영 화면의 수동 실행 주소는 첫 시험에서 확인
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jitiF from 'jiti';
import { DB_URL, addDays, bootstrap, resetDb, seoulToday, startServer, testDb, tick } from '../helpers.mjs';

const PORT = 3311, CODE = '15154949', CODE2 = '15154982', MOIS = '15155066', APPLY = '15098547';
const URL_OK = `http://localhost:${PORT}/permit`;
let srv, ctx, sql, fake, M, D, mode = 'ok', dropFirst = 0, hits = 0;
before(async () => {
  fake = http.createServer((req, res) => {
    hits++;
    if (dropFirst > 0) { dropFirst--; return void req.socket.destroy(); }
    if (mode === 'drop') return void req.socket.destroy(); // 연결을 받자마자 끊음 → fetch failed
    if (mode === 'html') return void res.end('<html>점검 중</html>');
    if (/^\d+$/.test(mode)) { res.statusCode = Number(mode); return void res.end(JSON.stringify({ code: -4, msg: '등록되지 않은 인증키' })); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: [
      { MNG_NO: 'D1', BPLC_NM: '알림시험 시설관리', ROAD_NM_ADDR: '경기도 성남시 분당구 판교로 1', SALS_STTS_NM: '영업/정상', LCPMT_YMD: '20261210' },
    ] }, totalCount: 1 } }, data: [], matchCount: 0 }));
  }).listen(PORT);
  await resetDb(); srv = await startServer({ DATA_GO_KR_SERVICE_KEY: 'test-key' }); sql = testDb(); ctx = await bootstrap();
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  await sql`update data_sources set endpoint = ${`http://localhost:${PORT}/apply`} where code = ${APPLY}`;
  Object.assign(process.env, { DATABASE_URL: DB_URL, DATA_GO_KR_SERVICE_KEY: 'test-key', SALES_SRC_RETRY_WAIT_MS: '20,40' });
  const jiti = jitiF(`${process.cwd()}/x.js`, { alias: { '@': `${process.cwd()}/src` }, esmResolve: true });
  M = jiti('./src/lib/sales/collect.ts'); D = jiti('./src/lib/db.ts');
});
after(async () => { srv?.proc.kill(); fake?.close(); await D?.db().end(); await sql?.end(); });

const at = (day, hm) => new Date(`${day}T${hm}:00+09:00`); // 서울 시각
const DAY = (n) => addDays(seoulToday(), n); // 시험마다 다른 날(실제 오늘 뒤)
const logs = async (source) => (await sql`select message from error_logs where source = ${source} order by id`).map((r) => r.message);
const alerts = async (source) => (await sql`select title, body from notifications where type = 'server_error' order by created_at`).filter((r) => r.title === `서버 오류 (${source})`).map((r) => r.body);
const src = async (code) => (await sql`select last_error, last_count from data_sources where code = ${code}`)[0];
const mark = async (code) => (await sql`select value from app_settings where key = ${`sales_src_retry:${code}`}`)[0]?.value ?? null;
/** 시험 시작 상태: 고른 자료만 정기 수집 켬, 아직 한 번도 안 돈 것으로 */
const setup = async (codes, endpoint = URL_OK) => {
  await sql`update data_sources set collect = false`;
  for (const c of codes) await sql`update data_sources set collect = true, endpoint = ${endpoint}, last_run_at = null, last_count = null, last_error = null where code = ${c}`;
  await sql`delete from app_settings where key like 'sales_%'`;
  await sql`delete from error_logs`; await sql`delete from notifications`;
  mode = 'ok'; dropFirst = 0; hits = 0;
};
const manual = (code, now, extra = {}) => M.collectSource(code, { maxPages: 1, now, ...extra });
const due = (now, fetchImpl) => M.collectDue({ now, ...(fetchImpl ? { fetchImpl } : {}) });
const missed = (now) => M.unrecoveredAlert({ now });

test('운영 화면 수동 실행(주소): 일시 장애는 몇 번이든 알림 없이 다시 받을 표시만 · 403 은 바로 알림', async () => {
  await setup([CODE]);
  const run = () => ctx.owner.ok('POST', '/api/platform/sales-sources', { code: CODE, run: true, maxPages: 1 });
  mode = 'drop';
  for (let i = 0; i < 4; i++) assert.match((await run()).error, /fetch failed/);
  assert.equal(hits, 12, '한 번 누를 때마다 3번씩 부름');
  assert.deepEqual([await logs('sales.collect'), (await alerts('sales.collect')).length], [[], 0], '화면에 바로 보이므로 알림 없음');
  assert.match((await src(CODE)).last_error, /정부 서버가 연결을 받지 않음/);
  const m = await mark(CODE);
  assert.equal(m.tries, 0, '수동 실행은 하루 4번을 쓰지 않음'); assert.equal(m.auto, false);
  mode = '403'; hits = 0;
  assert.match((await run()).error, /HTTP 403/);
  assert.equal(hits, 1);
  assert.deepEqual([(await logs('sales.collect')).length, (await alerts('sales.collect')).length], [1, 1], '403 은 바로 기록·알림');
  assert.equal((await src(CODE)).last_error, 'HTTP 403'); assert.equal(await mark(CODE), null, '기다려도 안 풀림 → 다시 받지 않음');
  // 정기 실행(틱 주소)에 알림 단계가 이어져 있음: 다시 받기를 다 쓴 자료 → 알림 1건, 한 번 더 돌려도 그대로
  await sql`insert into app_settings (key, value) values (${`sales_src_retry:${CODE}`}, ${sql.json({ day: seoulToday(), tries: 4, nextAt: null, error: '정부 서버가 연결을 받지 않음', auto: true })})`;
  hits = 0; await tick(); await tick();
  assert.deepEqual([(await alerts('sales.collect.unrecovered')).length, hits], [1, 0]);
});

test('같은 실행 안에서 다시 받기: 첫 1~2번 끊겨도 한 번의 실행으로 성공 · 403·429·JSON 아님은 한 번만 부름', async () => {
  const day = DAY(1); await setup([CODE]);
  for (const n of [1, 2]) {
    dropFirst = n; hits = 0;
    const r = await manual(CODE, at(day, '09:00'));
    assert.deepEqual([r.count, r.error, hits], [1, null, n + 1], `${n}번 끊긴 뒤 성공`);
    assert.deepEqual([(await src(CODE)).last_error, await mark(CODE)], [null, null]);
  }
  mode = '503'; hits = 0;
  assert.match((await manual(CODE, at(day, '09:00'))).error, /HTTP 503/); assert.equal(hits, 3, '원천 쪽 5xx 는 모두 3번');
  assert.deepEqual([await logs('sales.collect'), await alerts('sales.collect')], [[], []]);
  assert.deepEqual([(await mark(CODE)).got, (await mark(CODE)).nextAt], [true, null], '오늘 이미 받은 자료는 다시 받을 시각을 잡지 않음');
  await sql`delete from app_settings where key like 'sales_src_retry:%'`; await sql`update data_sources set last_run_at = null where code = ${CODE}`; // 오늘 아직 못 받은 자료로
  mode = '429'; hits = 0;
  assert.match((await manual(CODE, at(day, '09:00'))).error, /HTTP 429/); assert.equal(hits, 1, '너무 자주 불렀다는 답이면 바로 다시 부르지 않음');
  assert.deepEqual(await logs('sales.collect'), []); assert.ok((await mark(CODE)).nextAt, '같은 날 뒤에 다시');
  mode = '403'; hits = 0;
  await manual(CODE, at(day, '09:00')); assert.equal(hits, 1); assert.equal((await logs('sales.collect')).length, 1);
  mode = 'html'; hits = 0;
  assert.match((await manual(CODE, at(day, '09:00'))).error, /JSON 이 아닌 응답/); assert.equal(hits, 1); assert.equal((await logs('sales.collect')).length, 2);
});

test('한 번 부르기(fetchSource): 시간 초과는 모두 2번 · 시도마다 새 시간 제한 · 남은 시간이 모자라면 멈춤', async () => {
  const u = new URL(URL_OK); const sig = [];
  const slow = async (_u, init) => { sig.push(init.signal); throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); };
  await assert.rejects(M.fetchSource(u, { deadline: Date.now() + 60_000, timeoutMs: 20_000, fetchImpl: slow }), { name: 'TimeoutError' });
  assert.equal(sig.length, 2); assert.notEqual(sig[0], sig[1]);
  let n = 0; const cut = async () => { n++; throw new TypeError('fetch failed'); };
  // 운영 기본값(2초·6초): 남은 시간 4초 < 쉬는 시간 2초 + 3초 → 한 번만
  delete process.env.SALES_SRC_RETRY_WAIT_MS;
  try { await assert.rejects(M.fetchSource(u, { deadline: Date.now() + 4_000, timeoutMs: 20_000, fetchImpl: cut }), /fetch failed/); } finally { process.env.SALES_SRC_RETRY_WAIT_MS = '20,40'; }
  assert.equal(n, 1);
  await assert.rejects(M.fetchSource(u, { deadline: Date.now() + 1_000, timeoutMs: 20_000, fetchImpl: cut }), { name: 'BudgetError' });
  assert.equal(n, 1, '3초도 안 남았으면 아예 부르지 않음');
});

test('같은 날 다시 받기: 오늘 안 돈 자료가 먼저 · 시각 전에는 안 부름 · 다시 받아지면 표시·오류가 지워짐', async () => {
  const day = DAY(2); await setup([CODE, CODE2]);
  assert.equal(await due(at(day, '05:50')), null, '아침 6시 전에는 안 돎');
  mode = 'drop';
  const a = await due(at(day, '06:00')); assert.ok([CODE, CODE2].includes(a.code)); const other = a.code === CODE ? CODE2 : CODE;
  assert.equal((await src(a.code)).last_error.split(' · ')[0], '정부 서버가 연결을 받지 않음 — 오늘 06:30 뒤 다시 받음(재시도 1/4)');
  assert.deepEqual(await mark(a.code), { day, tries: 0, nextAt: at(day, '06:30').toISOString(), error: '정부 서버가 연결을 받지 않음', auto: true });
  mode = 'ok';
  assert.equal((await due(at(day, '07:00'))).code, other, '다시 받을 시각이 지났어도 오늘 안 돈 자료가 먼저');
  hits = 0;
  assert.equal(await due(at(day, '06:29')), null); assert.equal(hits, 0, '시각 전에는 부르지 않음');
  assert.equal(await missed(at(day, '07:00')), null);
  const r = await due(at(day, '07:15'));
  assert.deepEqual([r.code, r.count, r.error, r.retry, hits], [a.code, 1, null, 1, 1]);
  assert.deepEqual([(await src(a.code)).last_error, await mark(a.code)], [null, null]);
  assert.equal(await due(at(day, '12:00')), null, '받은 자료는 더 받지 않음');
  assert.equal(await missed(at(day, '18:30')), null, '복구됐으면 알림 없음');
  assert.deepEqual([await logs('sales.collect'), await logs('sales.collect.unrecovered')], [[], []]);
});

test('하루 4번(30분·1시간·2시간·2시간 뒤)까지만 · 다 쓰면 그때 알림 1건 · 다른 수집 오류와 같은 30분이어도 감 · 다음 날 아침 정기 차례', async () => {
  const day = DAY(3); await setup([CODE]); mode = 'drop';
  await due(at(day, '06:00'));
  for (const [i, [hm, next]] of [['06:30', '07:30'], ['07:30', '09:30'], ['09:30', '11:30']].entries()) {
    const r = await due(at(day, hm)); assert.equal(r.retry, i + 1);
    assert.match((await src(CODE)).last_error, new RegExp(`오늘 ${next} 뒤 다시 받음\\(재시도 ${i + 2}/4\\)`));
    assert.equal(await due(at(day, hm)), null, '다음 시각 전에는 안 부름');
    assert.equal(await missed(at(day, hm)), null, '아직 다시 받는 중');
  }
  assert.equal((await due(at(day, '11:30'))).retry, 4);
  assert.match((await src(CODE)).last_error, /^오늘 받지 못함 — 내일 아침 다시 받음/);
  hits = 0; assert.equal(await due(at(day, '16:00')), null); assert.equal(hits, 0, '4번 뒤에는 그날 더 안 부름');
  // 같은 30분 칸에 다른 수집 오류가 먼저 있어도 가려지지 않음
  mode = '403'; await manual(APPLY, at(day, '11:30')); await sql`update data_sources set endpoint = ${URL_OK} where code = ${CODE2}`; await manual(CODE2, at(day, '11:30'));
  assert.equal((await alerts('sales.collect')).length, 1);
  await sql`update data_sources set collect = (code = ${CODE})`;
  const { name } = (await sql`select name from data_sources where code = ${CODE}`)[0];
  assert.deepEqual((await missed(at(day, '11:31'))).alerted, [CODE]);
  const [body] = await alerts('sales.collect.unrecovered');
  assert.equal(body, `공공데이터 1개를 오늘 받지 못했습니다: ${name} — 정부 서버가 연결을 받지 않음. 내일 아침 다시 받습니다`.slice(0, 140));
  assert.equal(await missed(at(day, '18:30')), null, '같은 자료는 하루 한 번'); assert.equal((await alerts('sales.collect.unrecovered')).length, 1);
  mode = 'ok';
  const next = await due(at(DAY(4), '06:00')); assert.deepEqual([next.code, next.count, next.retry], [CODE, 1, undefined]);
  assert.deepEqual([(await src(CODE)).last_error, await mark(CODE)], [null, null]);
});

test('저녁 6시가 지나도 못 받은 자료는 한 건으로 묶어 알림 · 동시에 돌려도 한 번 · 연달아 다른 자료 알림도 안 가려짐', async () => {
  const day = DAY(5); await setup([CODE, CODE2]); mode = 'drop';
  await due(at(day, '16:00')); await due(at(day, '16:15'));
  assert.equal(await missed(at(day, '17:59')), null);
  const both = (await Promise.all([missed(at(day, '18:00')), missed(at(day, '18:00'))])).filter(Boolean);
  assert.equal(both.length, 1); assert.deepEqual(both[0].alerted.sort(), [CODE, CODE2].sort());
  const l = await logs('sales.collect.unrecovered');
  assert.equal(l.length, 1); assert.match(l[0], /^공공데이터 2개를 오늘 받지 못했습니다: .+, .+ — 정부 서버가 연결을 받지 않음\. 오늘 안에 더 받아 보고, 안 되면 내일 아침/);
  assert.equal((await alerts('sales.collect.unrecovered')).length, 1);
  assert.equal(await missed(at(day, '18:15')), null, '다시 돌려도 안 늘어남');
  const d2 = DAY(6); await due(at(d2, '18:00')); assert.equal((await missed(at(d2, '18:00'))).alerted.length, 2, '오늘 차례가 아직 안 돈 자료도 함께');
  const d3 = DAY(7); await due(at(d3, '06:00')); await due(at(d3, '06:15'));
  // 저녁 6시 전에 다 쓴 자료가 있어도 다른 자료가 아직 다시 받는 중이면 기다렸다가 한 건으로(대표 12/31)
  const spent = (c) => sql`update app_settings set value = value || '{"tries":4,"nextAt":null}'::jsonb where key = ${`sales_src_retry:${c}`}`;
  await spent(CODE); assert.equal(await missed(at(d3, '12:00')), null, '다른 자료가 아직 다시 받는 중');
  await spent(CODE2); assert.deepEqual((await missed(at(d3, '12:15'))).alerted.sort(), [CODE, CODE2].sort());
  assert.equal(await missed(at(d3, '18:00')), null, '저녁에 또 알리지 않음');
  assert.equal((await alerts('sales.collect.unrecovered')).length, 3);
});

test('정기 수집이 도중에 강제로 끊겨도 같은 자료만 되풀이하지 않음 · 30분 뒤 다시 받기로 이어짐', async () => {
  const day = DAY(22); await setup([CODE, CODE2]);
  const n = async () => (await sql`select count(*)::int n from data_sources where collect and last_run_at is not null`)[0].n;
  // 응답을 영영 주지 않는 원천 = 함수가 끊긴 것과 같은 상태(결과를 남기는 자리까지 못 감)
  let first; const hang = (u) => { first ??= String(u); return new Promise(() => {}); };
  M.collectDue({ now: at(day, '06:00'), fetchImpl: hang }).catch(() => {});
  for (let i = 0; i < 50 && !first; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(await n(), 1);
  const second = await due(at(day, '06:15')); assert.equal(second.count, 1, '다음 틱은 다른 자료'); assert.equal(await n(), 2);
  const cut = second.code === CODE ? CODE2 : CODE; assert.equal((await mark(cut)).error, '받는 도중에 끊김');
  const r = await due(at(day, '06:30')); assert.deepEqual([r.code, r.count, r.retry], [cut, 1, 1]); assert.equal(await mark(cut), null);
});

test('수동 실행: 횟수·시각을 건드리지 않고 · 오늘 이미 받은 자료의 실패는 저녁에도 알리지 않음 · 수집을 끈 자료는 자동으로 안 받음', async () => {
  const day = DAY(8); await setup([CODE]);
  assert.equal((await due(at(day, '06:00'))).count, 1);
  mode = 'drop'; await manual(CODE, at(day, '17:00'));
  assert.equal((await mark(CODE)).got, true); assert.equal(await missed(at(day, '18:00')), null);
  assert.equal((await src(CODE)).last_count, 1, '아침에 받은 건수가 0 으로 안 바뀜'); assert.match((await src(CODE)).last_error, /오늘 자료는 이미 받음/);
  assert.equal(await due(at(day, '18:15')), null, '오늘 자료는 아침에 받았음 — 다시 받을 것이 없음');
  const d2 = DAY(9); await due(at(d2, '06:00')); const m = await mark(CODE);
  await manual(CODE, at(d2, '06:20')); assert.deepEqual(await mark(CODE), m, '잡혀 있던 다시 받기 그대로');
  mode = 'ok'; await manual(CODE, at(d2, '06:25')); assert.equal(await mark(CODE), null, '수동으로 다 받으면 다시 받지 않음');
  mode = 'drop'; await sql`update data_sources set collect = false`; await manual(CODE, at(d2, '08:00'));
  assert.match((await src(CODE)).last_error, /자동으로 다시 받지 않음/);
  hits = 0; assert.equal(await due(at(d2, '12:00')), null); assert.equal(hits, 0); assert.equal(await missed(at(d2, '19:00')), null);
});

test('청약홈: 세 종류가 모두 일시 장애면 알리지 않고 다시 받을 표시, 인증 오류는 바로 알림', async () => {
  const day = DAY(10); await setup([APPLY], `http://localhost:${PORT}/apply`);
  mode = '503';
  assert.ok((await manual(APPLY, at(day, '09:00'), { days: 30 })).error);
  assert.equal(hits, 9, '세 종류 × 3번');
  assert.deepEqual(await logs('sales.applyhome'), []);
  assert.match((await src(APPLY)).last_error, /^정부 서버가 연결을 받지 않음 — 오늘 09:30 뒤 다시 받음\(재시도 1\/4\)/);
  mode = 'drop'; await manual(APPLY, at(day, '09:10')); assert.deepEqual(await logs('sales.applyhome'), []);
  mode = 'ok'; assert.equal((await due(at(day, '09:30'))).retry, 1); assert.deepEqual([(await src(APPLY)).last_error, await mark(APPLY)], [null, null]);
  mode = '403'; hits = 0; await manual(APPLY, at(day, '10:00'));
  assert.equal(hits, 3, '종류마다 한 번만');
  const l = await logs('sales.applyhome');
  assert.equal(l.length, 1, '인증 오류는 바로 기록'); assert.match(l[0], /HTTP 403/); assert.equal(await mark(APPLY), null);
});

test('행안부 인허가: 첫 5곳이 막히면 나머지는 안 부름 · 다시 받을 때 오늘 받은 시·도는 건너뜀 · 못 받은 시·도 날짜는 안 옮김', async () => {
  const day = DAY(12), ymd = day.replaceAll('-', ''), prev = DAY(11).replaceAll('-', '');
  await setup([MOIS], 'https://apis.data.go.kr/1741000/test/info'); // 실제로 나가지 않음 — 모든 실행에 가짜 fetch 를 넣음
  const old = Object.fromEntries(M.MOIS_SIDO_CODES.map((s) => [s, prev]));
  await sql`insert into app_settings (key, value) values (${`sales_mois_clean:${MOIS}`}, ${sql.json(old)})`;
  const clean = async () => (await sql`select value from app_settings where key = ${`sales_mois_clean:${MOIS}`}`)[0].value;
  let calls = [], bad = () => true;
  const gov = async (u) => {
    const s = u.searchParams.get('cond[OPN_ATMY_GRP_CD::EQ]').slice(0, 7); calls.push(s);
    const b = bad(s); if (b === true) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    if (b) return new Response(JSON.stringify({ response: { header: { resultCode: b, resultMsg: 'ERROR' } } }));
    return new Response(JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: [{ MNG_NO: 'M1', BPLC_NM: '시험 업소', OPN_ATMY_GRP_CD: s }] } } } }));
  };
  const r = await due(at(day, '06:00'), gov);
  assert.equal(new Set(calls).size, 5, '먼저 부른 5곳만'); assert.equal(calls.length, 15, '5곳 × 3번');
  assert.ok(r.error); assert.deepEqual(await clean(), old, '날짜 그대로'); assert.deepEqual(await logs('sales.collect'), []);
  assert.match((await src(MOIS)).last_error, /^정부 서버가 연결을 받지 않음 — 오늘 06:30 뒤 다시 받음\(재시도 1\/4\)/);
  // 다시 받을 때 3곳만 막힘 → 16곳은 받고 3곳은 또 다시 받을 것으로
  const three = M.MOIS_SIDO_CODES.slice(0, 3); bad = (s) => three.includes(s); calls = [];
  const r2 = await due(at(day, '06:30'), gov);
  assert.deepEqual([r2.error, r2.count, new Set(calls).size], [null, 32, 19], '16곳 × 조건 2개');
  const c2 = await clean(); assert.ok(M.MOIS_SIDO_CODES.every((s) => c2[s] === (three.includes(s) ? prev : ymd)));
  assert.match((await src(MOIS)).last_error, /^정부 서버가 연결을 받지 않음\(시·도 3곳\) — 오늘 07:00 뒤 이어 받음/, '받은 곳이 있으면 하루 4번을 쓰지 않고 30분 뒤 이어서');
  assert.deepEqual([(await mark(MOIS)).tries, (await mark(MOIS)).lag], [0, 1]);
  assert.equal(await missed(at(day, '18:00')), null, '일부 지역이 하루 밀린 것은 화면 기록만');
  await sql`update app_settings set value = value || '{"lag":3}'::jsonb where key = ${`sales_src_retry:${MOIS}`}`; // 사흘째 밀림
  const [w] = (await missed(at(day, '18:00'))).alerted; assert.equal(w, MOIS); assert.match((await logs('sales.collect.unrecovered'))[0], /\(일부 지역\)/);
  // 그다음에는 못 받은 3곳만 부름
  bad = () => false; calls = [];
  const r3 = await due(at(day, '18:15'), gov);
  assert.deepEqual([...new Set(calls)].sort(), [...three].sort()); assert.equal(r3.count, 6);
  assert.deepEqual([await src(MOIS), await mark(MOIS)], [{ last_error: null, last_count: 38 }, null], '오늘 받은 건수를 합쳐 보여 줌');
  assert.ok(Object.values(await clean()).every((x) => x === ymd));
  // 코드가 바뀐 시·도 하나(결과 코드 오류)는 기록만 — 다시 받기·알림 없음 / 모두 결과 코드 오류면 바로 알림
  const d2 = DAY(13); bad = (s) => (s === three[0] ? '10' : false);
  const r4 = await due(at(d2, '06:00'), gov); assert.equal(r4.error, null); assert.match(r4.warn, /일부 시·도 실패 1곳/); assert.equal(await mark(MOIS), null);
  assert.equal(await missed(at(d2, '18:30')), null); assert.deepEqual(await logs('sales.collect'), []);
  bad = () => '30'; calls = [];
  assert.ok((await due(at(DAY(14), '06:00'), gov)).error); assert.equal(calls.length, 19, '결과 코드 오류는 한 번씩만');
  assert.equal((await logs('sales.collect')).length, 1); assert.equal(await mark(MOIS), null);
});

test('행안부 인허가: 막힌 5곳이 나머지를 막지 않음 · 다시 받다 영구 실패로 바뀌면 알림 · 섞인 실패는 하루 한 번만', async () => {
  await setup([MOIS], 'https://apis.data.go.kr/1741000/test/info');
  let calls = [], bad = () => false;
  const gov = async (u) => {
    const s = u.searchParams.get('cond[OPN_ATMY_GRP_CD::EQ]').slice(0, 7); calls.push(s);
    const b = bad(s); if (b === true) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    if (b) return new Response('{}', { status: b });
    return new Response(JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: [] } } } }));
  };
  const clean = async () => (await sql`select value from app_settings where key = ${`sales_mois_clean:${MOIS}`}`)[0].value;
  const day = DAY(16), ymd = day.replaceAll('-', '');
  await due(at(DAY(15), '06:00'), gov);
  bad = () => true; calls = []; await due(at(day, '06:00'), gov);
  const stuck = [...new Set(calls)]; assert.equal(stuck.length, 5);
  // 그 5곳만 계속 막힘 → 다음 실행은 나머지 14곳부터
  bad = (s) => stuck.includes(s); calls = []; await due(at(day, '06:30'), gov);
  assert.ok(!stuck.includes(calls[0]), '막힌 곳은 맨 뒤로');
  let c = await clean(); assert.equal(M.MOIS_SIDO_CODES.filter((s) => c[s] === ymd).length, 14);
  // 남은 5곳이 다시 받는 중에 403 으로 바뀜 → 조용히 묻히지 않고 바로 알림, 더 안 부름
  bad = (s) => stuck.includes(s) && 403; await due(at(day, '07:30'), gov);
  assert.match((await logs('sales.collect'))[0], /HTTP 403/); assert.equal(await mark(MOIS), null);
  // 아침에는 모두 연결 실패(알림 없음) → 다시 받을 때 18곳 403 + 1곳 연결 실패: 그때 한 번 알리고 되풀이하지 않음
  const d2 = DAY(17); await sql`delete from error_logs`; bad = () => true; await due(at(d2, '06:00'), gov); assert.deepEqual(await logs('sales.collect'), []);
  const one = M.MOIS_SIDO_CODES[7]; bad = (s) => (s === one ? true : 403);
  await due(at(d2, '06:30'), gov); assert.equal((await logs('sales.collect')).length, 1); assert.equal((await mark(MOIS)).told, true);
  await due(at(d2, '07:30'), gov); assert.equal((await logs('sales.collect')).length, 1, '같은 날 되풀이하지 않음');
});

test('행안부 인허가: 한 번에 다 못 받은 큰 시·도는 같은 날 이어서 받음', async () => {
  await setup([MOIS], 'https://apis.data.go.kr/1741000/test/info');
  const big = M.MOIS_SIDO_CODES[8], day = DAY(20), ymd = day.replaceAll('-', '');
  await sql`insert into app_settings (key, value) values (${`sales_mois_clean:${MOIS}`}, ${sql.json(Object.fromEntries(M.MOIS_SIDO_CODES.map((s) => [s, DAY(19).replaceAll('-', '')])))})`;
  let cutAt = 3, pages = [];
  const gov = async (u) => {
    const s = u.searchParams.get('cond[OPN_ATMY_GRP_CD::EQ]').slice(0, 7), p = Number(u.searchParams.get('pageNo')), lic = u.searchParams.has('cond[LCPMT_YMD::GTE]');
    let item = [];
    if (s === big) {
      pages.push(`${lic ? '인허가' : '변경'}${p}`);
      if (!lic && p === cutAt) throw Object.assign(new Error('이번 실행 시간 한도'), { name: 'BudgetError' });
      if (!lic && p < 5) item = Array.from({ length: 100 }, (_, i) => ({ MNG_NO: `B${p}-${i}`, BPLC_NM: '큰 지역 업소', OPN_ATMY_GRP_CD: s }));
    }
    return new Response(JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item } } } }));
  };
  await due(at(day, '06:00'), gov); assert.deepEqual(pages, ['인허가1', '변경1', '변경2', '변경3']);
  assert.match((await src(MOIS)).last_error, /^정해 둔 시간 안에 다 받지 못함\(시·도 1곳\)/);
  cutAt = 5; pages = []; await due(at(day, '06:30'), gov); assert.deepEqual(pages, ['변경2', '변경3', '변경4', '변경5'], '받은 자리 한 쪽 앞부터');
  cutAt = 0; pages = []; await due(at(day, '07:30'), gov); assert.deepEqual(pages, ['변경4', '변경5']);
  assert.deepEqual([(await src(MOIS)).last_error, await mark(MOIS)], [null, null]);
  assert.equal((await sql`select value from app_settings where key = ${`sales_mois_clean:${MOIS}`}`)[0].value[big], ymd);
  assert.equal((await sql`select count(*)::int n from prospects where source_code = ${MOIS} and ext_id like ${big + '-B%'}`)[0].n, 400);
  // 다음 날은 처음부터
  pages = []; await due(at(DAY(21), '06:00'), gov); assert.equal(pages[0], '인허가1');
});

test('행안부 인허가: 쪽수를 넘겨 덜 받은 시·도는 이어 받아 끝나도 받은 날로 치지 않고, 같은 날 앞쪽만 되풀이하지 않음', async () => {
  await setup([MOIS], 'https://apis.data.go.kr/1741000/test/info');
  const [big, slow] = [M.MOIS_SIDO_CODES[8], M.MOIS_SIDO_CODES[3]], day = DAY(24), prev = DAY(23).replaceAll('-', '');
  await sql`insert into app_settings (key, value) values (${`sales_mois_clean:${MOIS}`}, ${sql.json(Object.fromEntries(M.MOIS_SIDO_CODES.map((s) => [s, prev])))})`;
  let cut = true, pages = [], called = new Set();
  const gov = async (u) => {
    const s = u.searchParams.get('cond[OPN_ATMY_GRP_CD::EQ]').slice(0, 7), p = Number(u.searchParams.get('pageNo')), lic = u.searchParams.has('cond[LCPMT_YMD::GTE]'); called.add(s);
    if (s === slow) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    let item = [];
    if (s === big) {
      pages.push(`${lic ? '인허가' : '변경'}${p}`);
      if (!lic && cut) throw Object.assign(new Error('이번 실행 시간 한도'), { name: 'BudgetError' });
      if (lic) item = Array.from({ length: 100 }, (_, i) => ({ MNG_NO: `C${p}-${i}`, BPLC_NM: '큰 지역 업소', OPN_ATMY_GRP_CD: s }));
    }
    return new Response(JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item } } } }));
  };
  const run = (d, hm) => { pages = []; called = new Set(); return M.collectDue({ now: at(d, hm), fetchImpl: gov, maxPages: 2 }); };
  const cleanOf = async (s) => (await sql`select value from app_settings where key = ${`sales_mois_clean:${MOIS}`}`)[0].value[s];
  await run(day, '06:00'); assert.deepEqual(pages, ['인허가1', '인허가2', '변경1']);
  // 그사이 운영자의 수동 실행(1쪽만)이 이어 받을 자리를 바꾸지 않음
  const spot = async () => (await sql`select value from app_settings where key = ${`sales_mois_late:${MOIS}`}`)[0].value.at[big];
  const was = await spot(); assert.equal(was.capped, true); await manual(MOIS, at(day, '06:10'), { fetchImpl: gov }); assert.deepEqual(await spot(), was);
  cut = false; const r = await run(day, '06:30'); assert.deepEqual(pages, ['변경1'], '이어서 받음');
  assert.match(r.warn, new RegExp(`더 있음\\(쪽수 초과\\) ${big}`)); assert.equal(await cleanOf(big), prev, '앞 단계를 덜 받았으므로 날짜 그대로');
  const r2 = await run(day, '07:30'); assert.deepEqual([[...called], pages], [[slow], []], '남은 곳만 다시 부름'); assert.match(r2.warn ?? r2.error, /더 있음|연결|실패/);
  await run(DAY(25), '06:00'); assert.equal(pages[0], '인허가1', '다음 날은 처음부터');
});

test('행안부 인허가: 새로 켠 자료는 첫날부터 밀린 것으로 세지 않음', async () => {
  await setup([MOIS], 'https://apis.data.go.kr/1741000/test/info');
  const slow = M.MOIS_SIDO_CODES[3];
  const gov = async (u) => {
    if (u.searchParams.get('cond[OPN_ATMY_GRP_CD::EQ]').startsWith(slow)) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    return new Response(JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: [] } } } }));
  };
  await due(at(DAY(26), '06:00'), gov); assert.equal((await mark(MOIS)).lag, 0); assert.equal(await missed(at(DAY(26), '18:00')), null);
  await due(at(DAY(29), '06:00'), gov); assert.equal((await mark(MOIS)).lag, 3); assert.ok((await missed(at(DAY(29), '18:00'))).alerted.includes(MOIS));
});
