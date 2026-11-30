// 로컬 11/30(위례더힐55 — 11/26 취소·11/27 재공고): 정기 점검이 '공고 취소'로 자동으로 닫은 입찰 업무가 재공고 뒤에도 닫힌 채 남던 문제
// (A) 자동 '공고 취소'(30일 안) → 살아 있는 재공고(같은 원천·같은 제목·같은 단지, 60일 안)가 올라오면 업무·일정 되살림 · 진행 기록 '입찰 진행' · 기한은 재공고 마감 · 알림 · 다시 닫히지 않음
// (B) 취소를 알게 된 때 재공고가 이미 있으면 닫지 않음 · (C) 사람이 바꾼 '공고 취소'(자동 표시 없음)는 그대로
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, seoulToday, addDays, tick } from '../helpers.mjs';

let srv, ctx, sql;
const today = seoulToday(); const d = (n) => addDays(today, n);
const T = '[서울] 시험더힐 주민운동시설 위탁운영업체 선정';
const put = (id, o) => sql`insert into sales_src_rows (scope, tbl, src_id, row) values ('global', 'procurement_notices', ${id}, ${sql.json({ id, source_type: 'kapt_bid', source_external_id: id,
  source_url: `https://www.k-apt.go.kr/bid/bidDetail.do?bidNum=${id}`, title: T, issuer: '시험 더힐', complex_name: '시험 더힐', related: true, notice_kind: 'new', current_status: '진행중', ...o })})
  on conflict (scope, tbl, src_id) do update set row = excluded.row`;
const cancel = (id, o) => sql`update sales_src_rows set row = row || ${sql.json({ current_status: '취소', result_note: '산출내역서 내용변경', ...o })} where src_id = ${id}`;
const rec = async (id) => (await sql`select status, data from sales_work_records where tenant = 'default' and ref_id = ${id} order by updated_at desc limit 1`)[0];
const task = async (id) => (await sql`select deleted_at, due_date::text as due, status from tasks where id = ${id}`)[0];

before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('(A) 자동 공고 취소 → 재공고가 올라오면 업무·일정 되살림 · 입찰 진행 · 기한은 재공고 마감 · 알림 · 다시 닫히지 않음', async () => {
  await put('RA', { posted_date: d(-4), first_seen_at: `${d(-4)}T09:00:00+09:00`, deadline_at: `${d(8)}T17:00`, site_briefing_at: `${d(2)}T14:00` });
  const h = await ctx.owner.ok('POST', '/api/sales/work/handoff', { kind: 'bid', id: 'RA', assigneeIds: [ctx.ownerId] });
  const tid = h.taskIds[0]; assert.ok(tid); assert.ok(h.eventIds.length >= 1);
  await cancel('RA'); await tick();
  let w = await rec('RA'); assert.deepEqual([w.status, w.data.bid_result], ['공고 취소', 'canceled']); assert.ok(w.data.bid_canceled_at);
  assert.ok((await task(tid)).deleted_at, '취소 → 업무 휴지통');
  assert.equal((await sql`select count(*)::int n from events where id = any(${h.eventIds}::uuid[]) and deleted_at is null`)[0].n, 0, '자동 일정 삭제');
  const [cn] = await sql`select body from notifications where user_id = ${ctx.ownerId} and title like '공고 취소:%' order by created_at desc limit 1`;
  assert.match(cn.body, /재공고\)? ?업무와 일정을 자동으로 다시 엽니다|자동으로 다시 엽니다/, '(c) 취소 알림에 재공고면 다시 연다는 안내');
  // 재공고(하루 뒤 게시 · 마감 이틀 늦음)
  await put('RB', { posted_date: d(-3), first_seen_at: `${d(-3)}T09:00:00+09:00`, deadline_at: `${d(10)}T17:00` });
  const r = await tick();
  w = await rec('RB');
  assert.deepEqual([w?.status, w?.data.bid_result ?? null, w?.data.bid_reopened?.renotice, w?.data.bid_prev_notice], ['입찰 진행', null, 'RB', 'RA'], JSON.stringify(r?.detail?.bidTasks ?? r?.bidTasks ?? r));
  assert.equal(w.data.bid_canceled_at, undefined);
  const t1 = await task(tid); assert.equal(t1.deleted_at, null, '업무 되살림');
  assert.ok((await sql`select count(*)::int n from events where id = any(${h.eventIds}::uuid[]) and deleted_at is null`)[0].n >= 1, '일정 되살림');
  assert.equal((await sql`select count(*)::int n from notifications where user_id = ${ctx.ownerId} and title like '재공고 — 입찰 업무를 다시 열었습니다%'`)[0].n, 1, '다시 열었다는 알림');
  assert.equal((await sql`select count(*)::int n from audit_logs where action = 'sales.bid_reopen' and target_id = 'RA'`)[0].n, 1);
  await tick();
  assert.equal((await rec('RB')).status, '입찰 진행', '다음 점검에서 다시 닫지 않음'); assert.equal((await task(tid)).deleted_at, null);
  assert.equal((await task(tid)).due, d(10), '기한은 재공고 마감');
  // 진행 기록·업무는 재공고(RB)로 옮겨짐 — 재공고 카드에 진행 기록 · 이전(취소) 공고 연결
  const [tk] = await sql`select sales_ref from tasks where id = ${tid}`;
  assert.deepEqual([tk.sales_ref.id, tk.sales_ref.prevNotice, tk.sales_ref.cancel ?? null], ['RB', 'RA', null]);
  assert.equal((await rec('RB'))?.status, '입찰 진행', '진행 기록이 재공고로');
  const L = await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=all'); const c = L.items.find((x) => x.id === 'RB');
  assert.ok(c, JSON.stringify(L.items.map((x) => [x.id, x.noticeNo, x.work, x.status])));
  assert.deepEqual([c.work, c.noticeNo, c.workBid?.taskId, c.workBid?.result ?? null, c.prevCancel?.id], ['입찰 진행', 'RB', tid, null, 'RA']);
});

test('(B) 취소를 알게 된 때 재공고가 이미 있으면 닫지 않음 — 일정·기한은 재공고', async () => {
  const T2 = `${T} 2차`;
  await put('SA', { title: T2, posted_date: d(-4), first_seen_at: `${d(-4)}T09:00:00+09:00`, deadline_at: `${d(7)}T17:00` });
  const h = await ctx.owner.ok('POST', '/api/sales/work/handoff', { kind: 'bid', id: 'SA', assigneeIds: [ctx.ownerId] });
  await cancel('SA'); await put('SB', { title: T2, posted_date: d(-2), first_seen_at: `${d(-2)}T09:00:00+09:00`, deadline_at: `${d(11)}T17:00` });
  await tick(); await tick(); // 첫 점검: 재공고로 옮김(닫지 않음) · 다음 점검: 재공고 날짜로
  assert.equal((await rec('SB'))?.status, '입찰 진행', '진행 기록이 재공고로 옮겨짐(닫히지 않음)');
  const t = await task(h.taskIds[0]); assert.equal(t.deleted_at, null); assert.equal(t.due, d(11));
});

test('(C) 사람이 바꾼 공고 취소(자동 표시 없음)와 30일 지난 자동 취소는 그대로', async () => {
  const T3 = `${T} 3차`;
  await put('TA', { title: T3, posted_date: d(-4), first_seen_at: `${d(-4)}T09:00:00+09:00`, deadline_at: `${d(7)}T17:00` });
  const h = await ctx.owner.ok('POST', '/api/sales/work/handoff', { kind: 'bid', id: 'TA', assigneeIds: [ctx.ownerId] });
  await cancel('TA'); await tick();
  await sql`update sales_work_records set data = data - 'bid_canceled_at' where tenant = 'default' and ref_id = 'TA'`;
  await put('TB', { title: T3, posted_date: d(-3), first_seen_at: `${d(-3)}T09:00:00+09:00`, deadline_at: `${d(9)}T17:00` });
  await tick();
  assert.equal((await rec('TA')).status, '공고 취소'); assert.ok((await task(h.taskIds[0])).deleted_at);
});
