// #252(로컬 12/08 · 대표 '어떤 DB는 넘기기가 가능하고 어떤건 노출되지 않고'): 영업기회 허브 공공데이터(청약홈 등) 카드도 [넘기기]
// A 넘기기 → 리드(출처·기준일·시행·시공·세대수·입주 예정·분양 문의·공고 주소)·담당 업무·카드 '영업 중'(lead_id) · 두 번 넘기기 409 · 되돌리기로 카드 복귀
// B '리드로'는 고르기로 못 바꿈(400) · 넘긴 카드의 진행 고르기 400 · 예전에 고르기로만 '리드로' 바꾼 카드 수(leadOnly)
// C 같은 단지(리드·준공·입주 시설·건설 예정/계획) 있으면 먼저 알려 줌 → force 로 그래도 넘기기 · D 원천 끈 회사 404 — 구조 시험(영업기회 줄을 직접 심음)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql;
const ids = {};
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`; // 전환 뒤(넘기기 열림)
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['sales'] });
  const put = async (k, name, detail = {}) => {
    const [r] = await sql`insert into prospects (source_code, ext_id, name, address, sido, status, opened_on, category, detail, raw, base_date)
      values ('15098547', ${'h252:' + k}, ${name}, '경기도 가상시 시험로 1', '경기', '모집공고', current_date, '민영', ${sql.json({ moveIn: '2027-03-01', households: 812, kind: '아파트', developer: '가상시행(주)', builder: '가상건설', inquiry: '1600-0000', url: 'https://example.com/notice/252', ...detail })}, ${sql.json({})}, '2026-12-01') returning id`;
    ids[k] = Number(r.id);
  };
  await put('a', '시험숲 더파크 252');
  await put('b', '가상 리버뷰(아파트) 252');
  await put('c', '옛 리드로 252');
  await ctx.owner.ok('PUT', '/api/sales/sources/15098547', { enabled: true });
  // C: 같은 단지가 준공·입주 시설에 이미 있음(이름의 '아파트'·괄호·띄어쓰기는 빼고 맞춤)
  await sql`insert into sales_src_rows (scope, tbl, src_id, row) values ('global', 'operating_facility_prospects', 'F252', ${sql.json({ id: 'F252', name: '가상리버뷰 252', households: 812, region: '경기' })})`;
  // B: 예전에 고르기로만 '리드로' 바꾼 카드(리드 없음)
  await sql`insert into tenant_prospects (tenant, prospect_id, status) values ('default', ${ids.c}, 'lead')`;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });
const list = (qs = '') => ctx.staffA.client.ok('GET', `/api/sales/prospects?q=${encodeURIComponent('252')}${qs}`);
const card = async (k, qs = '') => (await list(qs)).prospects.find((p) => Number(p.id) === ids[k]);

test('A 넘기기 → 리드·업무·카드 영업 중 · 두 번 409 · 되돌리기로 카드 새로', async () => {
  const r = await ctx.staffA.client.ok('POST', `/api/sales/prospects/${ids.a}/handoff`, { assigneeIds: [ctx.staffA.id], note: '첫 연락 부탁' });
  assert.ok(r.leadId); assert.equal(r.taskIds.length, 1);
  const [l] = await sql`select name, status, owner_id, phone, memo, src, scale, next_contact_date::text as due from sales_leads where id = ${r.leadId}`;
  assert.equal(l.name, '시험숲 더파크 252'); assert.equal(l.owner_id, ctx.staffA.id); assert.equal(l.phone, '1600-0000'); assert.equal(l.scale, '812세대');
  for (const w of ['청약홈', '2026-12-01', '가상시행(주)', '가상건설', '812', '2027-03', '1600-0000', 'https://example.com/notice/252', '첫 연락 부탁']) assert.ok(l.memo.includes(w), `리드 메모에 ${w}: ${l.memo}`);
  assert.equal(l.src.from, 'prospect'); assert.equal(Number(l.src.id), ids.a);
  const [t] = await sql`select title, assignee_id, lead_id, sales_ref, tags from tasks where id = ${r.taskIds[0]}`;
  assert.match(t.title, /^\[영업\] 시험숲 더파크 252/); assert.equal(t.assignee_id, ctx.staffA.id); assert.equal(t.lead_id, r.leadId); assert.equal(t.sales_ref.kind, 'prospect');
  const c = await card('a', '&status=lead');
  assert.equal(c.status, 'lead'); assert.equal(c.lead_id, r.leadId, '카드에 리드 연결 → 영업 중 → 리드 · [되돌리기]');
  assert.equal((await ctx.staffA.client.req('POST', `/api/sales/prospects/${ids.a}/handoff`, { assigneeIds: [ctx.staffA.id] })).status, 409, '두 번 넘기기');
  assert.equal((await ctx.staffA.client.req('PATCH', `/api/sales/prospects/${ids.a}`, { status: 'skip' })).status, 400, '넘긴 카드는 리드에서 진행');
  assert.ok((await sql`select 1 from audit_logs where action = 'sales.prospect_handoff'`).length, '감사 기록');
  await ctx.staffA.client.ok('POST', '/api/sales/work/handoff/revert', { leadId: r.leadId, reason: '시험' });
  const back = await card('a');
  assert.equal(back.status, 'new'); assert.equal(back.lead_id ?? null, null, '되돌리면 다시 [넘기기]');
  assert.equal((await sql`select 1 from sales_work_records where src_tbl = 'prospects' and src_id = ${String(ids.a)}`).length, 0);
});

test("B '리드로'는 고르기로 못 바꿈 · 예전 '리드로'만 바꾼 카드 수", async () => {
  assert.equal((await ctx.staffA.client.req('PATCH', `/api/sales/prospects/${ids.b}`, { status: 'lead' })).status, 400);
  await ctx.staffA.client.ok('PATCH', `/api/sales/prospects/${ids.b}`, { status: 'contacting' });
  assert.equal((await list()).leadOnly, 1, '옛 리드로 252 — 리드 없이 표시만');
});

test('C 같은 단지 있으면 먼저 알림 → force 로 넘기기 · 목록에도 같은 단지 표시', async () => {
  const c = await card('b', '&status=contacting');
  assert.deepEqual(c.same.map((x) => [x.kind, x.name]), [['facility', '가상리버뷰 252']]);
  assert.match(c.same[0].href, /tab=facilities&id=F252/);
  const r = await ctx.staffA.client.ok('POST', `/api/sales/prospects/${ids.b}/handoff`, { assigneeIds: [ctx.staffA.id] });
  assert.equal(r.leadId, undefined); assert.equal(r.same.length, 1, '리드 안 만들고 같은 단지 목록');
  assert.equal((await sql`select 1 from sales_leads where name like '가상 리버뷰%'`).length, 0);
  const f = await ctx.staffA.client.ok('POST', `/api/sales/prospects/${ids.b}/handoff`, { assigneeIds: [ctx.staffA.id], force: true });
  assert.ok(f.leadId);
  // 넘긴 뒤에는 다른 카드에서 이 리드가 같은 단지로 보임(이름 맞춤)
  await sql`insert into prospects (source_code, ext_id, name, sido, status, opened_on, detail, raw, base_date) values ('15098547', 'h252:d', '가상리버뷰 아파트 252', '경기', '모집공고', current_date, ${sql.json({ kind: '아파트' })}, ${sql.json({})}, current_date)`;
  const d = (await list()).prospects.find((p) => p.name === '가상리버뷰 아파트 252');
  assert.ok(d.same.some((x) => x.kind === 'lead' && x.id === f.leadId), JSON.stringify(d.same));
});

test('D 잘못된 id 400 · 담당 없으면 400 · 원천 끈 회사 404', async () => {
  assert.equal((await ctx.staffA.client.req('POST', '/api/sales/prospects/abc/handoff', { assigneeIds: [ctx.staffA.id] })).status, 400);
  assert.equal((await ctx.staffA.client.req('POST', `/api/sales/prospects/${ids.c}/handoff`, { assigneeIds: [] })).status, 400);
  await sql`update tenant_data_sources set enabled = false where source_code = '15098547'`;
  assert.equal((await ctx.staffA.client.req('POST', `/api/sales/prospects/${ids.c}/handoff`, { assigneeIds: [ctx.staffA.id] })).status, 404);
});
