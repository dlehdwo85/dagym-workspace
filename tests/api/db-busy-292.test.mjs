// #292 (12/09 17:14~17:18 연결 몰림): DB 가 잠깐 새 연결을 못 받을 때(08P01 server_login_retry) —
// 읽기는 잠깐 뒤 다시 해서 정상 응답, 쓰기는 '쓰기 전'에 막혔을 때만 다시 해서 업무가 정확히 1개만 생김,
// 끝내 안 되면 흰 오류 대신 503 db_busy(+ 다시 해도 되는지)로 답하고, DB 가 돌아오면 바로 정상.
// 가짜 DB 앞단(TCP 중계)이 시작 인사(startup)에 PgBouncer 와 같은 오류를 돌려줘 실제 연결 실패를 흉내 낸다.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import postgres from 'postgres';
import { bootstrap, resetDb, startServer, testDb, DB_URL, BASE } from '../helpers.mjs';

/** postgres 앞에 두는 중계기. failNext 만큼 새 연결을 'server_login_retry' 로 거절, dropAll() 은 지금 붙은 연결을 끊음 */
function startPgProxy(target) {
  const socks = new Set();
  const st = { failNext: 0, failed: 0 };
  const errorPacket = () => {
    const fields = [['S', 'FATAL'], ['V', 'FATAL'], ['C', '08P01'], ['M', 'server login has been failing, cached error: could not create new process for connection: could not allocate memory (server_login_retry)']];
    const body = Buffer.concat([...fields.map(([k, v]) => Buffer.concat([Buffer.from(k), Buffer.from(v + '\0')])), Buffer.from([0])]);
    const head = Buffer.alloc(5); head.write('E', 0); head.writeInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
  };
  const server = net.createServer((client) => {
    socks.add(client); client.on('close', () => socks.delete(client)); client.on('error', () => {});
    if (st.failNext > 0) {
      st.failNext--; st.failed++;
      let buf = Buffer.alloc(0);
      client.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 8) {
          const len = buf.readInt32BE(0);
          if (buf.length < len) return;
          const code = buf.readInt32BE(4);
          buf = buf.subarray(len);
          if (len === 8 && code === 80877103) { client.write('N'); continue; } // SSL 요청: 안 씀
          client.end(errorPacket()); return;
        }
      });
      return;
    }
    const up = net.connect(target.port, target.host);
    socks.add(up); up.on('close', () => socks.delete(up));
    up.on('error', () => client.destroy()); client.on('error', () => up.destroy());
    client.pipe(up); up.pipe(client);
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({
    port: server.address().port, st,
    dropAll() { for (const s of socks) s.destroy(); },
    close() { for (const s of socks) s.destroy(); server.close(); },
  })));
}

let srv, ctx, sql, proxy;
before(async () => {
  await resetDb();
  const u = new URL(DB_URL);
  proxy = await startPgProxy({ host: u.hostname, port: Number(u.port || 5432) });
  const via = new URL(DB_URL); via.hostname = '127.0.0.1'; via.port = String(proxy.port);
  srv = await startServer({ DATABASE_URL: via.toString(), DB_RETRY_WAITS_MS: '100,200,300' });
  sql = testDb(); ctx = await bootstrap();
});
after(async () => { srv?.proc.kill(); proxy?.close(); await sql?.end(); });

/** 서버의 지금 연결을 모두 끊고 다음 n 번의 새 연결을 거절 */
async function outage(n) { proxy.st.failNext = n; proxy.st.failed = 0; proxy.dropAll(); await new Promise((r) => setTimeout(r, 100)); }

describe('#292 DB 연결 몰림 대비', () => {
  test('읽기: 새 연결이 두 번 거절돼도 잠깐 뒤 다시 해서 정상(200)', async () => {
    await outage(2);
    const r = await ctx.owner.req('GET', '/api/tasks?view=my');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(proxy.st.failed >= 1, '실제로 연결 거절을 겪었어야 함');
  });

  test('쓰기: 쓰기 전에 막히면 다시 해서 업무가 정확히 1개만 생김', async () => {
    await outage(2);
    const title = `연결몰림 시험 ${Date.now()}`;
    const r = await ctx.owner.req('POST', '/api/tasks', { title }, { 'idempotency-key': `k292-${Date.now()}` });
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
    assert.ok(proxy.st.failed >= 1);
    const n = await sql`select count(*)::int n from tasks where title = ${title}`;
    assert.equal(n[0].n, 1);
  });

  test('끝내 안 되면 503 db_busy + 다시 해도 됨 표시 · 돌아오면 바로 정상', async () => {
    await outage(1e9); // DB 가 계속 거절
    const t0 = Date.now();
    const g = await ctx.owner.req('GET', '/api/tasks?view=my');
    assert.equal(g.status, 503, JSON.stringify(g.body));
    assert.ok(Date.now() - t0 < 15000, `오래 붙잡지 않고 답함(${Date.now() - t0}ms)`);
    assert.ok(proxy.st.failed < 60, `다시 맺기를 끝없이 되풀이하지 않음(${proxy.st.failed}번)`);
    assert.equal(g.body.error.code, 'db_busy');
    assert.equal(g.body.error.detail.retryable, true);
    assert.match(g.body.error.message, /잠시 연결이 몰렸습니다/);
    const title = `연결몰림 실패 ${Date.now()}`;
    const p = await ctx.owner.req('POST', '/api/tasks', { title });
    assert.equal(p.status, 503);
    assert.equal(p.body.error.detail.retryable, true, '쓰기 전에 막혔으니 다시 보내도 됨');
    proxy.st.failNext = 0;
    const ok = await ctx.owner.req('GET', '/api/tasks?view=my');
    assert.equal(ok.status, 200);
    const n = await sql`select count(*)::int n from tasks where title = ${title}`;
    assert.equal(n[0].n, 0, '실패한 쓰기는 아무것도 남기지 않음');
  });

  test('화면(페이지)도 흰 화면 대신 다시 불러오기 화면을 그릴 수 있게 오류 경계가 있음', async () => {
    const fs = await import('node:fs');
    for (const f of ['src/app/error.tsx', 'src/app/global-error.tsx', 'src/app/(app)/error.tsx']) assert.ok(fs.existsSync(f), f);
    const h = await fetch(`${BASE}/api/health`).then((r) => r.json());
    assert.equal(typeof h.config?.dbPooler, 'boolean');
  });
  test('DB 라이브러리 고침(scripts/patch-postgres.mjs): 질의 도중 끊긴 연결로 다시 맺다 거절되면 바로 오류 — 끝없는 다시 맺기 없음', async () => {
    const via = new URL(DB_URL); via.hostname = '127.0.0.1'; via.port = String(proxy.port);
    const c = postgres(via.toString(), { max: 1, prepare: false, idle_timeout: 5, connect_timeout: 5, onnotice: () => {} });
    try {
      proxy.st.failNext = 0;
      await c`select 1`;
      const inflight = c`select pg_sleep(1)`.then(() => 'ok', (e) => e.code);
      await new Promise((r) => setTimeout(r, 150));
      proxy.dropAll();
      assert.notEqual(await inflight, 'ok');
      proxy.st.failNext = 1e9; proxy.st.failed = 0;
      const t0 = Date.now();
      const r = await Promise.race([c`select 1`.then(() => 'ok', (e) => e.code), new Promise((res) => setTimeout(() => res('HANG'), 3000))]);
      assert.equal(r, '08P01', `시작 거절이 바로 전달돼야 함(${r}, ${Date.now() - t0}ms, 다시 맺기 ${proxy.st.failed}번)`);
      assert.ok(proxy.st.failed <= 2, `다시 맺기 ${proxy.st.failed}번`);
    } finally {
      proxy.st.failNext = 0;
      await c.end({ timeout: 1 });
    }
  });
});
