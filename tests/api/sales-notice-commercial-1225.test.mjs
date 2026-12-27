// 12/25(대표 "상업화했을 때도 문제안되도록 해달라"): 공고 줄은 모든 회사가 같이 쓰므로 공고문 읽기가 회사 사이를 넘지 않는지
// ① 다른 회사 사람이 업무에 올린 공고문은 공용 줄에 읽어 넣지 않음 ② 기본 회사 업무 첨부에서 읽은 절·조건·파일 이름은 기본 회사에만 보임([공고문 읽기] 응답도)
// ③ 기본 회사 관련 공고가 아니어도 다른 회사 검색어에 맞는 열린 공고는 정기 실행이 읽음(규칙만, 공고당 한 번) · 자료실 사본 주소는 숨김
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const kst = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
const plus = (n) => kst(new Date(Date.now() + n * 864e5));
const DOC = '입찰공고\n1. 사업명: 시험 구내식당 위탁운영\n2. 계약기간: 2027년 1월 1일부터 24개월\n3. 현장설명회: 없음\n나. 입찰 참가 자격\n가. 공고일 현재 자본금 3억원 이상인 업체\n나. 시험비밀표식 면허를 가진 업체\n4. 제출서류\n가. 입찰참가신청서';
let srv, ctx, sql, other;
const put = (row) => sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('global', 'procurement_notices', ${String(row.id)}, ${sql.json({ first_seen_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...row })}, 'workin')`;
const notice = (id, extra = {}) => ({ id, source_type: 'g2b_bid', source_external_id: `CM-${id}`, source_url: `https://example.test/${id}`, title: `시험기관 ${id} 구내식당 위탁운영 용역`, issuer: '시험기관', related: true, fit_business: '시험',
  current_status: '공고중', notice_kind: 'new', posted_date: plus(-1), deadline_at: `${plus(8)}T17:00:00+09:00`, ...extra });
const doc = async (tenant, by, fileName, o = {}) => (await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, ext_ref, meta, text_content)
  values (${tenant}, 'sales', '영업/공고/시험', ${fileName}, ${fileName}, 'application/x-hwp', 1234, ${by}, 'ready', ${o.source ?? 'upload'}, '{}', ${o.extRef ?? null}, ${o.meta ? sql.json(o.meta) : null}, ${DOC}) returning id`)[0].id;
const task = async (by, nid) => (await sql`insert into tasks (org_unit_id, title, created_by, requested_by, assignee_id, status, sales_ref) values ((select id from org_units where tenant = (select tenant from users where id = ${by}) order by created_at limit 1), ${`[입찰] ${nid}`}, ${by}, ${by}, ${by}, 'todo', ${sql.json({ kind: 'bid', id: nid, handoff: true })}) returning id`)[0].id;
const attach = (tid, by, fileName, docId) => sql`insert into attachments (task_id, kind, storage_key, file_name, mime_type, size_bytes, upload_status, created_by, doc_id) values (${tid}, 'file', ${`test/1225/${fileName}`}, ${fileName}, 'application/x-hwp', 2048, 'ready', ${by}, ${docId})`;
const rowOf = async (id) => (await sql`select row from sales_src_rows where tbl = 'procurement_notices' and src_id = ${id}`)[0].row;
const itemOf = async (c, id) => (await c.ok('GET', '/api/sales/src?view=bids&tab=all')).items.find((x) => String(x.id) === id);

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1', SIGNUP_IP_PER_DAY: '50', SIGNUP_IP_PER_HOUR: '50', SALES_ELIGIBILITY: 'on', SALES_ELIGIBILITY_MAX: '10' }); sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  const c = new Client('ceo@cm-1225.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@cm-1225.test', password: 'signup-pass-1234', name: '새대표', mode: 'team', company: '시험급식', industry: '외식·카페', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  const [u] = await sql`select id, tenant from users where email = 'ceo@cm-1225.test'`; await sql`update tenants set signup_status = 'approved' where id = ${u.tenant}`;
  await c.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true }); await c.ok('PUT', '/api/sales/options', { bids: true });
  await c.ok('PUT', '/api/sales/digest/prefs', { keywords: ['구내식당'], excludes: [], regions: [], issuers: [], itemCodes: [], amountMin: null, amountMax: null });
  other = { c, id: u.id, tenant: u.tenant };
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('① 다른 회사 사람이 자기 업무에 올린 공고문은 공용 공고 줄에 읽어 넣지 않음', async () => {
  await put(notice('C1'));
  await attach(await task(other.id, 'C1'), other.id, '다른회사 공고문.hwp', await doc(other.tenant, other.id, '다른회사 공고문.hwp'));
  const { eligibility: e } = await ctx.owner.ok('POST', '/api/sales/eligibility', { id: 'C1' });
  assert.deepEqual([e.text, e.error, e.ldocs], [null, '첨부 공고문 없음', []]);
  assert.ok(!/다른회사|시험비밀표식/.test(JSON.stringify(await rowOf('C1'))), '공용 줄에 다른 회사 파일 흔적이 없어야');
});

test('② 기본 회사 업무 첨부에서 읽은 것은 기본 회사에만 — 다른 회사 목록·[공고문 읽기]에는 원문·조건·파일 이름이 없음', async () => {
  await put(notice('C2'));
  await attach(await task(ctx.ownerId, 'C2'), ctx.ownerId, '우리만 보는 공고문.hwp', await doc('default', ctx.ownerId, '우리만 보는 공고문.hwp'));
  const { eligibility: e } = await ctx.owner.ok('POST', '/api/sales/eligibility', { id: 'C2' });
  assert.match(e.text ?? '', /시험비밀표식/); assert.equal(e.att, true);
  const mine = await itemOf(ctx.owner, 'C2'); assert.match(mine.elig.line ?? '', /자본금/); assert.equal(mine.brief.state, 'none');
  const theirs = await itemOf(other.c, 'C2'); assert.ok(theirs, '다른 회사 검색어에 맞는 공고라 목록에는 보임');
  assert.deepEqual([theirs.elig.text, theirs.elig.error, theirs.brief.state], [null, '공개된 첨부 공고문에서 못 찾음', 'unknown']);
  const res = await other.c.ok('POST', '/api/sales/eligibility', { id: 'C2' });
  assert.equal(res.eligibility.text, null);
  assert.ok(!/시험비밀표식|우리만 보는|api\/attachments/.test(JSON.stringify([theirs, res])), JSON.stringify([theirs.elig, res]));
  assert.match((await itemOf(ctx.owner, 'C2')).elig.line ?? '', /자본금/, '기본 회사 화면은 그대로');
});

test('③ 다른 회사 검색어에만 맞는 열린 공고도 정기 실행이 읽음 — 공개 첨부에서 읽은 값은 보이고 자료실 주소는 숨김 · 검색어 밖 공고는 안 읽음', async () => {
  await put(notice('C3', { related: false, fit_business: null })); await put(notice('C4', { related: false, fit_business: null, title: '시험기관 도로 포장 공사' }));
  for (const id of ['C3', 'C4']) await doc('default', ctx.ownerId, `${id} 공고문.hwp`, { source: 'sales_auto', extRef: `salesfile:cm-${id}`, meta: { url: `https://example.test/${id}.hwp`, kind: 'bid', id } });
  const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(r.status, 200);
  const d = (await r.json()).detail?.salesEligibility ?? {};
  assert.equal(d.others, 1, JSON.stringify(d));
  assert.match((await rowOf('C3')).eligibility?.text ?? '', /참가 자격/); assert.equal((await rowOf('C4')).eligibility ?? null, null);
  const it = await itemOf(other.c, 'C3');
  assert.match(it.elig.line ?? '', /자본금/); assert.equal(it.elig.fileUrl, null); assert.equal(it.brief.state, 'none'); assert.ok(it.cond.some((x) => x.k === 'period'), JSON.stringify(it.cond));
  assert.equal(await itemOf(ctx.owner, 'C3'), undefined, '기본 회사 목록은 그대로');
});
