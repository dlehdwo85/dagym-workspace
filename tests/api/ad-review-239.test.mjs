// #239(대표 12/07): 광고 반복 검수 — 설정값(하루 예산·그룹 입찰가·키워드 입찰가·켜짐·자동 추적) 매일 기록(바뀐 날만·누가 바꿨나) · 주/월 추적 표
// · 지금 검수(규칙 + AI → 서버 확인: 없는 캠페인·이미 그 상태·범위 밖은 버림, 돈이 늘어나는지는 서버가 셈) · [적용]은 광고 집행 길(actPlan)로만
// · 연결 안 된 캠페인 409 · 돈 늘어남은 관리자만 · [보류]·[거절(사유)] · 다른 회사 404 · 적용 14일 뒤 결과 · 정기 실행(주간·월간) · AI 꺼짐/JSON 아님 → 규칙 제안
// 가짜 네이버·가짜 AI = 구조 시험(실제 네이버·AI 연동은 운영에서 확인)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { addDays, bootstrap, resetDb, seoulToday, startServer, testDb, tick, FAKE } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

const PORT = 3239;
let srv, fakeAi, fake, sql, ctx, acc, H, B, planId, calls = [];
const today = seoulToday(); const yday = addDays(today, -1);
const lastMonth = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const fakeState = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const aiSays = (obj) => ({ content: [{ type: 'text', text: JSON.stringify(obj) }], stop_reason: 'end_turn' });
const camps = {
  'cmp-w': { nccCampaignId: 'cmp-w', customerId: 1234567, name: '가온링크 검색광고', campaignTp: 'WEB_SITE', dailyBudget: 5000, useDailyBudget: true, userLock: false, status: 'ELIGIBLE', statusReason: 'ELIGIBLE', trackingMode: 'TRACKING_DISABLED' },
  'cmp-x': { nccCampaignId: 'cmp-x', customerId: 1234567, name: '가상짐 한빛점 플레이스', campaignTp: 'PLACE', dailyBudget: 0, useDailyBudget: false, userLock: false, status: 'ELIGIBLE', statusReason: 'ELIGIBLE', trackingMode: 'AUTO_TRACKING_MODE' },
  'cmp-off': { nccCampaignId: 'cmp-off', customerId: 1234567, name: '꺼진 캠페인', campaignTp: 'WEB_SITE', dailyBudget: 0, useDailyBudget: false, userLock: true, status: 'PAUSED', statusReason: 'CAMPAIGN_PAUSED' },
};
const grp = (id, cid, name, bidAmt) => [id, { nccAdgroupId: id, nccCampaignId: cid, customerId: 1234567, name, bidAmt, userLock: false, useDailyBudget: false, dailyBudget: 0, pcChannelId: 'bsn-1', mobileChannelId: 'bsn-1', adgroupType: 'WEB_SITE', status: 'ELIGIBLE', statusReason: 'ELIGIBLE' }];
const groups = new Map([grp('grp-1', 'cmp-w', '가온링크 브랜드', 500), grp('grp-2', 'cmp-w', '가온링크 일반', 300), grp('grp-x1', 'cmp-x', '한빛 플레이스', 1000), grp('grp-x2', 'cmp-x', '한빛 개인 운동', 600)]);
const keywords = {
  'grp-1': [{ nccKeywordId: 'kw-1', nccAdgroupId: 'grp-1', keyword: '아파트 커뮤니티 앱', bidAmt: 70, useGroupBidAmt: true, userLock: false, status: 'ELIGIBLE', nccQi: { qiGrade: 4 } }],
  'grp-2': [{ nccKeywordId: 'kw-2', nccAdgroupId: 'grp-2', keyword: '단지 시설 예약', bidAmt: 250, useGroupBidAmt: false, userLock: false, status: 'ELIGIBLE', nccQi: { qiGrade: 3 } }],
};
const logRows = (where = sql`true`) => sql`select level, key, vals, prev, changed_by, actor_id, change_id from mkt_ad_setting_log where tenant = 'default' and ${where} order by id`;
const stat = (day, cid, name, cost, clicks) => sql`insert into mkt_ad_stats (account_id, day, campaign_id, campaign_name, impressions, clicks, cost_krw) values (${acc}, ${day}, ${cid}, ${name}, ${clicks * 30}, ${clicks}, ${cost})
  on conflict (account_id, day, campaign_id) do update set cost_krw = excluded.cost_krw, clicks = excluded.clicks`;

before(async () => {
  fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); let body = ''; for await (const c of req) body += c;
    const path = u.pathname.slice('/naver'.length);
    res.setHeader('content-type', 'application/json');
    const send = (code, j) => { res.statusCode = code; res.end(JSON.stringify(j)); };
    const sig = createHmac('sha256', 'naver-secret-key-xyz').update(`${req.headers['x-timestamp']}.${req.method}.${path}`).digest('base64');
    if (req.headers['x-signature'] !== sig || req.headers['x-customer'] !== '1234567') return send(403, { title: 'Forbidden', code: 1018 });
    const j = body ? JSON.parse(body) : null; const fields = u.searchParams.get('fields');
    calls.push({ method: req.method, path, fields, body: j });
    if (req.method === 'GET' && path === '/stats') return send(200, { data: [] }); // 성과는 DB 에 직접 넣음(키워드 성과 없음 = 키워드 없는 캠페인처럼)
    if (req.method === 'GET' && path === '/ncc/campaigns') return send(200, Object.values(camps));
    if (req.method === 'GET' && path === '/ncc/adgroups') return send(200, [...groups.values()].filter((g) => g.nccCampaignId === u.searchParams.get('nccCampaignId')));
    if (req.method === 'GET' && path === '/ncc/keywords') return send(200, keywords[u.searchParams.get('nccAdgroupId')] ?? []);
    if (req.method === 'GET' && path === '/ncc/ads') return send(200, []);
    let m = path.match(/^\/ncc\/campaigns\/([\w-]+)$/);
    if (m && req.method === 'GET') return camps[m[1]] ? send(200, camps[m[1]]) : send(404, { title: 'not found' });
    if (m && req.method === 'PUT') {
      const c = camps[m[1]]; if (!c || j.nccCampaignId !== m[1]) return send(400, { title: 'bad' });
      if (fields === 'budget') Object.assign(c, { dailyBudget: j.dailyBudget, useDailyBudget: j.useDailyBudget });
      else if (fields === 'userLock') c.userLock = j.userLock; else return send(400, { title: 'Invalid fields' });
      return send(200, c);
    }
    m = path.match(/^\/ncc\/adgroups\/([\w-]+)$/);
    if (m && req.method === 'GET') return groups.has(m[1]) ? send(200, groups.get(m[1])) : send(404, { title: 'not found' });
    if (m && req.method === 'PUT') {
      const g = groups.get(m[1]); if (!g || j.nccAdgroupId !== m[1]) return send(400, { title: 'bad' });
      if (fields === 'userLock') { g.userLock = j.userLock; return send(200, g); }
      if (fields || !j.name || j.nccCampaignId !== g.nccCampaignId) return send(400, { title: 'Invalid adgroup' });
      g.bidAmt = j.bidAmt; return send(200, g);
    }
    send(404, { title: 'nope' });
  }).listen(PORT);
  await resetDb();
  fakeAi = await startFakeGoogle();
  srv = await startServer({ ADS_TEST_BASE: `http://localhost:${PORT}`, AD_WATCH: 'any', ADS_STATUS: 'any' });
  sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  [H, B] = (await sql`insert into mkt_brands (tenant, name) values ('default', '가온링크'), ('default', '가상짐 한빛점') returning id`).map((r) => r.id);
  await sql`insert into tenants (id, name) values ('t_rv239', '남의 회사') on conflict do nothing`;
  await ctx.owner.ok('PUT', '/api/marketing/ad-ops/cap', { monthlyCap: 1000000 });
});
after(async () => { srv?.proc.kill(); fake?.close(); fakeAi?.server.close(); await sql?.end(); });

describe('#239 광고 반복 검수', () => {
  test('① 설정값 기록: 처음 본 값 → 바뀐 날만(네이버 화면 = media · 상태만 = status) · 사업 계획·상한 = settings · 직원 화면 보기만', async () => {
    const r = await ctx.owner.ok('POST', '/api/marketing/ads/accounts', { label: '다짐·가온링크', customerId: '1234567', apiKey: 'naver-license-abc', secretKey: 'naver-secret-key-xyz' });
    acc = r.id;
    assert.equal(r.sync.settings, 9, JSON.stringify(r.sync)); // 캠페인 3 + 그룹 4 + 키워드 2
    const first = await logRows(sql`level in ('campaign', 'adgroup', 'keyword')`);
    assert.equal(first.length, 9); assert.ok(first.every((x) => x.changed_by === 'first' && x.prev === null));
    const w = first.find((x) => x.key === 'cmp-w');
    assert.deepEqual(w.vals, { dailyBudget: 5000, on: true, status: 'ELIGIBLE', statusReason: 'ELIGIBLE', trackingMode: 'TRACKING_DISABLED', campaignTp: 'WEB_SITE' });
    assert.equal(first.find((x) => x.key === 'cmp-x').vals.dailyBudget, 0, '하루 예산 제한 없음 = 0');
    assert.equal(first.find((x) => x.key === 'cmp-off').vals.on, false);
    assert.equal(first.find((x) => x.key === 'grp-1').vals.bidAmt, 500);
    assert.deepEqual(first.find((x) => x.key === 'kw-1').vals, { bidAmt: null, useGroupBidAmt: true, on: true, status: 'ELIGIBLE', qi: 4 }, '그룹 입찰가를 쓰는 키워드는 자기 입찰가 없음');
    assert.ok(!calls.some((c) => c.method !== 'GET'), '읽기만');
    const cap = await logRows(sql`level = 'company_cap'`);
    assert.equal(cap.length, 1); assert.equal(cap[0].vals.cap, 1000000); assert.equal(cap[0].changed_by, 'settings'); assert.equal(cap[0].actor_id, ctx.ownerId);

    // 네이버 화면에서 바꿈: 하루 예산 5,000 → 6,000 · 키워드 입찰가 250 → 200 · 그룹 상태 이유만 바뀜
    camps['cmp-w'].dailyBudget = 6000; keywords['grp-2'][0].bidAmt = 200; groups.get('grp-2').statusReason = 'GROUP_LIMITED';
    await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
    const more = (await logRows(sql`level in ('campaign', 'adgroup', 'keyword')`)).slice(9);
    assert.deepEqual(more.map((x) => [x.key, x.changed_by]).sort(), [['cmp-w', 'media'], ['grp-2', 'status'], ['kw-2', 'media']]);
    assert.equal(more.find((x) => x.key === 'cmp-w').prev.dailyBudget, 5000);
    await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
    assert.equal((await logRows(sql`level in ('campaign', 'adgroup', 'keyword')`)).length, 12, '안 바뀌면 다시 안 적음');

    // 성과(DB 에 직접): 가온링크 캠페인 5일 × 5,000 · 가상짐 플레이스 4일 × 6,000 — 두 사업 모두 문의 0
    for (let i = 2; i <= 6; i++) await stat(addDays(today, -i), 'cmp-w', '가온링크 검색광고', 5000, 20);
    for (let i = 2; i <= 5; i++) await stat(addDays(today, -i), 'cmp-x', '가상짐 한빛점 플레이스', 6000, 15);
    await stat(addDays(today, -20), 'cmp-w', '가온링크 검색광고', 40000, 90); // 14일 결과 '적용 전' 칸

    const v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    assert.equal(v.period, 'week'); assert.equal(v.periods.length, 8); assert.equal(v.canDecide, true); assert.equal(v.canEdit, true);
    assert.equal(v.settingsOn, today); assert.equal(v.naverAccounts, 1);
    const cw = v.campaigns.find((c) => c.campaignId === 'cmp-w');
    assert.equal(cw.brandName, '가온링크'); assert.equal(cw.trackingMode, 'TRACKING_DISABLED'); assert.equal(cw.linked, null);
    assert.equal(cw.cells[0].dailyBudget, 6000); assert.equal(cw.cells[0].bidMin, 300); assert.equal(cw.cells[0].bidMax, 500); assert.equal(cw.cells[0].read, true);
    assert.ok(cw.cells.some((c) => c.changes >= 1), JSON.stringify(cw.cells.map((c) => c.changes)));
    assert.deepEqual([cw.cells[1].read, cw.cells[1].dailyBudget], [false, null], '기록 전 기간은 읽지 못함');
    assert.deepEqual(v.unlinked.map((c) => c.campaignId).sort(), ['cmp-w', 'cmp-x'], '켜져 있거나 최근 비용이 있는 연결 안 된 캠페인(꺼진 캠페인 제외)');
    assert.ok(v.changes.some((c) => c.key === 'cmp-w' && c.changed_by === 'media' && c.prev.dailyBudget === 5000 && c.vals.dailyBudget === 6000));
    assert.ok(!v.changes.some((c) => c.changed_by === 'status' || c.changed_by === 'first'), '상태만 바뀐 줄·처음 본 줄은 바뀐 기록에 안 보임');
    assert.deepEqual(v.tracking.campaigns.find((c) => c.campaignId === 'cmp-w').mode, 'TRACKING_DISABLED');
    assert.ok(v.brands.some((b) => b.brandId === H && b.cells.reduce((a, c) => a + c.cost, 0) >= 65000), JSON.stringify(v.brands));
    const m = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review?period=month');
    assert.equal(m.period, 'month'); assert.equal(m.periods.length, 6); assert.match(m.periods[0].label, /^\d+월$/);
    assert.equal((await ctx.owner.ok('GET', '/api/marketing/ad-ops/review?period=zzz')).period, 'week', '모양이 틀린 기간은 주별');
    // 직원(마케팅 공간·광고 집행 권한 없음): 보기만 · 공간 없는 직원 404
    const st = await ctx.staffA.client.ok('GET', '/api/marketing/ad-ops/review');
    assert.equal(st.canDecide, false); assert.equal(st.canEdit, false);
    assert.equal((await ctx.staffB.client.req('GET', '/api/marketing/ad-ops/review')).status, 404);
    // 가져오기 → 연결됨
    const imp = await ctx.owner.ok('POST', '/api/marketing/ad-ops/import', { accountId: acc, campaignId: 'cmp-w' });
    planId = imp.id;
    const v2 = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    assert.deepEqual(v2.unlinked.map((c) => c.campaignId), ['cmp-x']);
    assert.deepEqual(v2.campaigns.find((c) => c.campaignId === 'cmp-w').linked, { planId, kind: 'imported' });
  });

  test('② 지금 검수: 규칙(추적 먼저·문의 없는 캠페인) + AI(서버가 다시 확인) · 광고는 안 바뀜 · 관리자만 · AI 비용 기록', async () => {
    assert.equal((await ctx.staffA.client.req('POST', '/api/marketing/ad-ops/review', { period: 'week' })).status, 403);
    const n0 = (await fakeState()).anthropic.length;
    const c0 = (await sql`select count(*)::int n from mkt_ad_changes where tenant = 'default'`)[0].n; // ①의 가져오기 기록 1건
    // #248 (가): ①의 네이버 화면 하루 예산 올림(5,000 → 6,000)이 14일 안이면 규칙 '하루 예산 내림'은 안 나옴(⑧에서 확인) — 여기서는 15일 전 일로 옮겨 규칙·AI 검수 자체를 봄
    await sql`update mkt_ad_setting_log set day = day - (case when prev is null then 16 else 15 end) where tenant = 'default' and level = 'campaign' and key = 'cmp-w'`;
    await queue([aiSays({ summary: '가온링크 검색광고는 비용이 나가는데 문의가 없습니다. 추적부터 켜세요.', good: ['클릭은 꾸준합니다'], bad: ['문의 추적이 없습니다'],
      suggestions: [
        { target: 'group_bid', campaignId: 'cmp-w', adgroupIds: ['grp-1'], proposedValue: 2000, title: '브랜드 그룹 입찰가 올림', reason: '노출을 늘립니다', evidence: ['클릭 20'], expected: '클릭 증가', confidence: 'mid' },
        { target: 'budget', campaignId: 'cmp-zzz', proposedValue: 3000, title: '없는 캠페인 예산', reason: '지어낸 것', evidence: [], expected: '', confidence: 'high' },
        { target: 'pause', campaignId: 'cmp-off', title: '이미 꺼진 캠페인 끄기', reason: '이미 꺼짐', evidence: [], expected: '', confidence: 'high' },
        { target: 'brand_plan', brandName: '가온링크', proposedValue: 296000, title: '가온링크 월 계획 정하기', reason: '계획이 없습니다', evidence: ['계획 없음'], expected: '속도 점검 가능', confidence: 'high' },
        { target: 'hold', campaignId: 'cmp-x', title: '플레이스 캠페인 먼저 가져오기', reason: '워크인에 연결 안 됨', evidence: ['연결 안 됨'], expected: '', confidence: 'low' },
        { target: 'kw_pause', campaignId: 'cmp-w', keywordIds: ['kw-zz'], title: '없는 키워드 끄기', reason: '지어낸 것', evidence: [], expected: '', confidence: 'mid' },
      ] })]);
    const r = await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    assert.equal(r.source, 'ai'); assert.equal(r.aiError, null); assert.ok(r.costUsd > 0, '이번 검수 AI 비용');
    const st = await fakeState(); const reqs = st.anthropic.slice(n0);
    assert.equal(reqs.length, 1);
    // #242 운영 400: 구조화 출력은 모든 object 에 additionalProperties: false 가 있어야 함(시험 가짜 서버도 이제 400 으로 막음)
    const sch = reqs[0].body.output_config?.format?.schema;
    assert.equal(sch?.additionalProperties, false, '바깥 object additionalProperties: false');
    assert.equal(sch?.properties?.suggestions?.items?.additionalProperties, false, '제안 object additionalProperties: false');
    assert.deepEqual(sch?.properties?.suggestions?.items?.required?.slice().sort(), Object.keys(sch.properties.suggestions.items.properties).sort(), '제안 칸 모두 required');
    assert.deepEqual(st.schemaErrors ?? [], [], '스키마 거절 없음');
    const m0 = reqs[0].body.messages[0].content; const mat = typeof m0 === 'string' ? m0 : m0.map((x) => x.text ?? '').join('');
    assert.match(mat, /\[캠페인 cmp-w\] 가온링크 검색광고 · 사업 가온링크/); assert.match(mat, /하루 예산 6,000원/); assert.match(mat, /자동 추적 꺼짐/);
    assert.match(mat, /grp-1\(가온링크 브랜드\) 켜짐 500원/); assert.match(mat, /\[캠페인 cmp-x\][^\n]*워크인 연결 안 됨\(적용 불가\)/);
    assert.ok(!/naver-secret|naver-license/.test(JSON.stringify(reqs[0].body)), 'AI 에 비밀값 안 감');

    const v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    const open = v.suggestions.filter((s) => s.status === 'open');
    assert.equal(open.length, 7, JSON.stringify(open.map((s) => s.title)));
    assert.equal(open[0].target, 'tracking', '추적 먼저'); assert.equal(open[0].source, 'rule');
    assert.ok(open[0].evidence.some((e) => /자동 추적 꺼진 캠페인: 가온링크 검색광고/.test(e)), JSON.stringify(open[0].evidence));
    const by = (f) => open.find(f);
    const up = by((s) => s.source === 'ai' && s.target === 'group_bid');
    assert.deepEqual([up.current_value, up.proposed_value, up.money_up, up.applyable, up.target_ids], [500, 750, true, true, ['grp-1']], '한 번에 ±50% · 돈 늘어남은 서버가 셈');
    const plan = by((s) => s.target === 'brand_plan');
    assert.deepEqual([plan.source, plan.current_value, plan.proposed_value, plan.money_up, plan.applyable], ['ai', 0, 300000, true, true], '만 원 단위');
    const hold = by((s) => s.target === 'hold'); assert.equal(hold.manual, true); assert.equal(hold.applyable, true);
    const bud = by((s) => s.source === 'rule' && s.target === 'budget');
    assert.deepEqual([bud.campaign_id, bud.current_value, bud.proposed_value, bud.need_check, bud.confidence, bud.applyable, bud.money_up], ['cmp-w', 6000, 4800, true, 'low', true, false]);
    assert.match(bud.title, /^하루 예산 내림: 가온링크 검색광고 6,000원 → 4,800원$/);
    const xs = open.filter((s) => s.campaign_id === 'cmp-x' && s.target === 'group_bid');
    assert.deepEqual(xs.map((s) => [s.target_ids[0], s.current_value, s.proposed_value, s.applyable]).sort(), [['grp-x1', 1000, 800, false], ['grp-x2', 600, 480, false]], '하루 예산 제한 없음 → 그룹 입찰가 20% 내림 · 연결 안 됨');
    assert.ok(!open.some((s) => /없는|이미 꺼진/.test(s.title)), '없는 캠페인·키워드·이미 그 상태인 AI 제안은 버림');
    assert.ok(open.findIndex((s) => s.target === 'brand_plan') < open.findIndex((s) => s.target === 'budget'), '확인 필요(추적 덜 됨)인 내림은 뒤로');
    const L = v.lastReview;
    assert.deepEqual([L.period, L.count, L.ai, L.rule, L.dropped, L.source], ['week', 7, 3, 4, 3, 'ai']);
    assert.match(L.summary, /추적부터/); assert.deepEqual(L.good, ['클릭은 꾸준합니다']);
    assert.ok(v.aiMonth.runs >= 1 && v.aiMonth.usd > 0);
    const [u] = await sql`select user_id, purpose from ai_usage where purpose = 'mkt_ads_review' order by created_at desc limit 1`;
    assert.equal(u.user_id, ctx.ownerId);
    assert.equal((await sql`select count(*)::int n from mkt_ad_changes where tenant = 'default'`)[0].n, c0, '검수는 광고를 바꾸지 않음');
    assert.ok(!calls.some((c) => c.method === 'PUT'));
  });

  test('③ [적용]·[보류]·[거절]: 권한 · 연결 안 됨 409 · 돈 늘어남은 관리자 · 광고 집행 길로만 · 다른 회사 404', async () => {
    const v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    const find = (f) => v.suggestions.find((s) => s.status === 'open' && f(s));
    const bud = find((s) => s.target === 'budget'); const up = find((s) => s.source === 'ai' && s.target === 'group_bid');
    const plan = find((s) => s.target === 'brand_plan'); const hold = find((s) => s.target === 'hold'); const track = find((s) => s.target === 'tracking');
    const [x1, x2] = ['grp-x1', 'grp-x2'].map((g) => find((s) => s.target_ids?.[0] === g));
    const dec = (c, s, body) => c.req('POST', `/api/marketing/ad-ops/review/${s.id}`, body);
    assert.equal((await dec(ctx.staffA.client, bud, { action: 'apply' })).status, 403, '광고 집행 권한 없는 직원');
    assert.equal((await dec(ctx.staffB.client, bud, { action: 'apply' })).status, 404, '마케팅 공간 없는 직원');
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'mkt_ads', userId: ctx.staffA.id, level: 'use' });
    const sa = ctx.staffA.client;
    assert.equal((await dec(sa, up, { action: 'apply' })).status, 403, '돈이 늘어나는 제안은 관리자');
    assert.equal((await dec(sa, plan, { action: 'apply' })).status, 403);
    assert.equal((await dec(sa, bud, { action: 'apply', value: 9000 })).status, 403, '값을 올려 적으면 돈 늘어남 → 관리자');
    assert.equal((await dec(sa, x1, { action: 'reject' })).status, 400, '거절 사유 필요');
    assert.equal((await dec(sa, x1, { action: 'reject', reason: '플레이스는 이번 달 유지' })).body.status, 'rejected');
    const nl = await dec(sa, x2, { action: 'apply' });
    assert.equal(nl.status, 409); assert.equal(nl.body.error.code, 'not_linked');
    assert.equal((await dec(sa, hold, { action: 'hold' })).body.status, 'held');
    assert.equal((await dec(ctx.owner, { id: 'zzz' }, { action: 'hold' })).status, 404);
    const [otherS] = await sql`insert into mkt_ad_suggestions (tenant, period, period_key, run_id, source, campaign_id, target, title) values ('t_rv239', 'week', ${today}, gen_random_uuid(), 'rule', 'cmp-o', 'tracking', '남의 제안') returning id`;
    assert.equal((await dec(ctx.owner, otherS, { action: 'apply' })).status, 404, '다른 회사 제안은 없는 것처럼');
    assert.equal(calls.filter((c) => c.method === 'PUT').length, 0);

    // 직원(권한 있음)이 내림 적용 → 네이버 하루 예산 PUT · 변경 기록(되돌리기 가능) · 제안에 연결
    const a = await dec(sa, bud, { action: 'apply' });
    assert.equal(a.status, 200, JSON.stringify(a.body)); assert.ok(a.body.changeId);
    assert.equal(camps['cmp-w'].dailyBudget, 4800);
    const [chg] = await sql`select id, kind, plan_id, before, after, actor_id from mkt_ad_changes where id = ${a.body.changeId}`;
    assert.deepEqual([chg.kind, chg.plan_id, chg.after.dailyBudget, chg.actor_id], ['budget', planId, 4800, ctx.staffA.id]);
    assert.equal((await dec(sa, bud, { action: 'apply' })).status, 409, '이미 처리함');
    // 관리자: 입찰가 올림(값 고쳐 적용) · 사업 월 계획 · 추적 [확인함](바뀌는 것 없음)
    const b = await dec(ctx.owner, up, { action: 'apply', value: 700 });
    assert.equal(b.status, 200, JSON.stringify(b.body));
    assert.equal(groups.get('grp-1').bidAmt, 700); assert.equal(groups.get('grp-2').bidAmt, 300, '고른 그룹만');
    assert.equal((await ctx.owner.ok('POST', `/api/marketing/ad-ops/review/${plan.id}`, { action: 'apply' })).status, 'applied');
    assert.equal((await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).settings.brandPlans[H], 300000);
    const pl = await logRows(sql`level = 'brand_plan'`);
    assert.deepEqual(pl.map((x) => [x.key, x.vals.plan, x.changed_by, x.actor_id]), [[H, 300000, 'settings', ctx.ownerId]]);
    const nChanges = (await sql`select count(*)::int n from mkt_ad_changes where tenant = 'default'`)[0].n;
    assert.equal((await ctx.owner.ok('POST', `/api/marketing/ad-ops/review/${track.id}`, { action: 'apply' })).changeId, null);
    assert.equal((await sql`select count(*)::int n from mkt_ad_changes where tenant = 'default'`)[0].n, nChanges, '[확인함]은 광고를 안 바꿈');
    const audits = await sql`select action from audit_logs where action like 'mkt_ads.review_%'`;
    assert.ok(['mkt_ads.review_apply', 'mkt_ads.review_hold', 'mkt_ads.review_reject'].every((x) => audits.some((y) => y.action === x)));

    // 다시 읽기: 워크인이 바꾼 값은 'workin'(바꾼 사람까지)
    await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
    const last = await logRows(sql`level in ('campaign', 'adgroup') and changed_by = 'workin'`);
    assert.deepEqual(last.map((x) => x.key).sort(), ['cmp-w', 'grp-1']);
    const w = last.find((x) => x.key === 'cmp-w');
    assert.deepEqual([w.prev.dailyBudget, w.vals.dailyBudget], [6000, 4800]); assert.ok(w.change_id && w.actor_id);
    const v2 = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    assert.ok(v2.changes.some((c) => c.key === 'grp-1' && c.changed_by === 'workin' && c.actor_name), JSON.stringify(v2.changes.slice(0, 4)));
    const closed = v2.suggestions.filter((s) => ['applied', 'rejected'].includes(s.status));
    assert.ok(closed.some((s) => s.status === 'rejected' && s.reject_reason === '플레이스는 이번 달 유지' && s.decided_by_name));
    assert.equal(v2.suggestions.find((s) => s.id === hold.id).status, 'held');
  });

  test('④ AI 답이 JSON 이 아니면 규칙 제안만(비용은 기록) · 월간 검수 → 월간 분석 자리 · AI 검수 꺼짐 → AI 안 부름', async () => {
    await queue([]); // 기본 답 '테스트 응답입니다.'(JSON 아님)
    const before = (await sql`select coalesce(sum(cost_usd), 0)::float8 usd from ai_usage where purpose = 'mkt_ads_review'`)[0].usd;
    const r = await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'month' });
    assert.equal(r.source, 'rule'); assert.ok(r.aiError, '실패 까닭을 남김'); assert.ok(r.suggestions >= 1);
    assert.ok((await sql`select coalesce(sum(cost_usd), 0)::float8 usd from ai_usage where purpose = 'mkt_ads_review'`)[0].usd > before, '쓴 AI 비용은 그대로 기록');
    const v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review?period=month');
    assert.equal(v.lastReview.period, 'month'); assert.equal(v.lastReview.key, lastMonth); assert.equal(v.lastReview.source, 'rule');
    assert.ok(v.suggestions.some((s) => s.period === 'month' && s.status === 'open'));
    assert.ok(v.suggestions.some((s) => s.period === 'week' && s.status === 'open'), '주간 제안은 월간 검수로 지난 제안이 되지 않음');
    const [an] = await sql`select value from app_settings where key = ${`mkt_ads_analysis:default:${lastMonth}`}`;
    assert.ok(an, '월간 분석 자리에 들어감'); assert.equal(an.value.fromReview, true); assert.equal(an.value.month, lastMonth); assert.match(an.value.fingerprint, /^\[/);

    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { aiReview: false });
    const n0 = (await fakeState()).anthropic.length;
    const r2 = await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    assert.equal(r2.source, 'rule'); assert.match(r2.aiError, /AI 검수 꺼짐/); assert.equal(r2.costUsd, 0);
    assert.equal((await fakeState()).anthropic.length, n0, 'AI 를 부르지 않음');
    const v2 = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    assert.equal(v2.review.aiReview, false); assert.match(v2.lastReview.summary, /AI 검수 꺼짐/);
    assert.ok(v2.suggestions.some((s) => s.status === 'stale') === false, '지난 제안(stale)은 화면 목록에 안 보임');
    const [st] = await sql`select count(*)::int n from mkt_ad_suggestions where tenant = 'default' and period = 'week' and status = 'stale'`;
    assert.ok(st.n >= 1, '같은 종류의 앞 검수 열린 제안은 지난 제안으로');
    assert.equal((await ctx.staffA.client.req('PUT', '/api/marketing/ad-ops/watch', { aiReview: true })).status, 403, 'AI 검수 스위치는 관리자');
  });

  test('⑤ 정기 실행: 적용 14일 뒤 결과 · 월간(지난달)·주간 검수 · 주간 보고에 제안 · 덜 쓰는 쪽은 알림 아님', async () => {
    const [bud] = await sql`select id from mkt_ad_suggestions where tenant = 'default' and status = 'applied' and target = 'budget'`;
    await sql`update mkt_ad_suggestions set decided_at = now() - interval '15 days' where id = ${bud.id}`;
    await sql`update mkt_ad_watch set daily_on = null, weekly_on = null, review_week = null, review_month = null where tenant = 'default'`;
    // 덜 쓰는 쪽: 가상짐 월 계획 크게 · 달 5% 지난 뒤부터
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [B]: 9000000 }, underElapsed: 5 });
    const wv = await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch');
    assert.equal(wv.settings.underElapsed, 5); assert.equal(wv.settings.aiReview, false);
    const dim = new Date(Date.UTC(Number(yday.slice(0, 4)), Number(yday.slice(5, 7)), 0)).getUTCDate();
    const passedPct = Math.round((Number(yday.slice(8, 10)) / dim) * 100);
    const under = wv.live.findings.filter((f) => f.kind === 'brand_under');
    if (passedPct >= 5) { assert.ok(under.some((f) => f.title === '덜 쓰는 중: 가상짐 한빛점'), JSON.stringify(under)); assert.equal(wv.live.counts.under, under.length); }
    else assert.equal(under.length, 0, '달 초에는 보지 않음');
    assert.ok(wv.live.findings.some((f) => f.kind === 'camp_no_lead' && f.campaignId === 'cmp-x'), JSON.stringify(wv.live.findings.map((f) => f.title)));

    await tick();
    const [res] = await sql`select result from mkt_ad_suggestions where id = ${bud.id}`;
    assert.ok(res.result, '14일 결과'); assert.equal(res.result.scope, 'campaign');
    assert.match(res.result.summary, /^적용 전 14일 40,000원·클릭 90·문의 0 → 뒤 14일 25,000원·클릭 100·문의 0 \(비용 -3[78]%\)$/);
    const [w] = await sql`select review_week::text, review_month, last_review from mkt_ad_watch where tenant = 'default'`;
    assert.equal(w.review_month, lastMonth); assert.ok(w.review_week);
    assert.equal(w.last_review.period, 'week'); assert.equal(w.last_review.source, 'rule');
    const d = await sql`select title, body from notifications where user_id = ${ctx.ownerId} and title ~ '^광고 점검: ' order by created_at`;
    assert.equal(d.length, 1); assert.ok(!/덜 쓰는 중/.test(d[0].body), '덜 쓰는 쪽은 매일 알림에 안 넣음');
    const wk = await sql`select body from notifications where user_id = ${ctx.ownerId} and title ~ '^광고 주간 보고 ' order by created_at`;
    assert.equal(wk.length, 1); assert.match(wk[0].body, /수정 제안 \d+건\(광고 검수\)/);
    const held = (await sql`select status from mkt_ad_suggestions where tenant = 'default' and target = 'hold' and source = 'ai'`)[0];
    assert.equal(held.status, 'held', '보류한 제안은 다음 검수에도 남음');
    if (passedPct >= 5) {
      const v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
      assert.ok(v.suggestions.some((s) => s.status === 'open' && s.target === 'brand_plan' && s.brand_name === '가상짐 한빛점' && s.proposed_value < 9000000), '덜 쓰는 사업 → 월 계획을 실제 속도에 맞추는 제안');
    }
    await tick();
    assert.equal((await sql`select count(*)::int n from notifications where user_id = ${ctx.ownerId} and title ~ '^광고 주간 보고 '`)[0].n, 1, '주 한 번');
    assert.equal((await sql`select count(*)::int n from mkt_ad_suggestions where tenant = 'default' and period = 'month' and run_id is not null`)[0].n > 0, true);
  });

  test('⑥ 데스크톱 12/08: 하루 예산 합 × 그 달 날 수 > 월 계획 × 기준(화면에서) → 계획에 맞춰 내림 제안(추적 약해도 확인 필요 아님) · 설정 기록 시작일 · AI 비용 원', async () => {
    const wv = await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch');
    assert.equal(wv.settings.overRatio, 1.5); assert.equal(wv.defaults.overRatio, 1.5);
    assert.equal((await ctx.owner.req('PUT', '/api/marketing/ad-ops/watch', { overRatio: 0.5 })).status, 400, '1배 미만은 안 됨');
    assert.equal((await ctx.staffA.client.req('PUT', '/api/marketing/ad-ops/watch', { overRatio: 2 })).status, 403, '기준은 관리자');
    const [w] = await sql`select vals from mkt_ad_setting_log where tenant = 'default' and level = 'campaign' and key = 'cmp-w' and day <= ${today}::date order by day desc, id desc limit 1`;
    const D = Number(w.vals.dailyBudget); assert.ok(D > 0, JSON.stringify(w.vals));
    const days = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
    const plan = Math.floor((D * days) / 2 / 10000) * 10000 || 10000; // 하루 예산 합 × 날 수 의 절반 이하 → 2배 넘음
    // 데스크톱 12/08 07:10 (A): 실제 쓰는 속도(최근 7일 하루 평균 × 남은 날 + 이번 달 쓴 돈)도 계획을 넘을 때만
    const [c7] = await sql`select coalesce(sum(cost_krw), 0)::float8 c from mkt_ad_stats where campaign_id = 'cmp-w' and day between ${addDays(yday, -6)}::date and ${yday}::date`;
    const avg = Math.round(c7.c / 7); const ydDays = new Date(Date.UTC(Number(yday.slice(0, 4)), Number(yday.slice(5, 7)), 0)).getUTCDate(); const left = ydDays - Number(yday.slice(8, 10));
    const mtdOf = async () => (await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).live.brands.find((b) => b.brandId === H).mtd;
    const mtd = await mtdOf(); const proj = Math.round(mtd + avg * left);
    // 속도로는 계획 안(기준 1배라 하루 예산 합 × 날 수 는 계획을 넘어도) → 제안 없음
    const roomy = Math.ceil((proj + 1) / 10000) * 10000;
    if (D * ydDays > roomy) {
      await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [H]: roomy }, overRatio: 1 });
      await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
      const v0 = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
      assert.ok(!v0.suggestions.some((s) => s.status === 'open' && s.period === 'week' && /^하루 예산이 월 계획보다 큼: /.test(s.title)), `하루 예산을 다 못 쓰면 계획 안(예상 ${proj} ≤ 계획 ${roomy})`);
      await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { overRatio: 1.5 });
    }
    assert.ok(proj > plan, `시험 전제: 지금 속도(${proj})가 계획(${plan})을 넘음`);
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [H]: plan } });
    await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    let v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    const wk = v.suggestions.filter((s) => s.status === 'open' && s.period === 'week'); // 월간 열린 제안(⑤ 정기 실행)은 따로 남아 있음
    const fit = wk.filter((s) => /^하루 예산이 월 계획보다 큼: /.test(s.title));
    assert.equal(fit.length, 1, JSON.stringify(wk.map((s) => s.title)));
    const need = left > 0 ? Math.max(0, plan - mtd) / left : plan / ydDays;
    const p = Math.max(50, Math.round(D * 0.5 / 10) * 10, Math.floor(need / 10) * 10);
    assert.deepEqual([fit[0].campaign_id, fit[0].target, fit[0].current_value, fit[0].proposed_value, fit[0].need_check, fit[0].confidence, fit[0].money_up, fit[0].applyable], ['cmp-w', 'budget', D, p, false, 'mid', false, true]);
    assert.match(fit[0].reason, new RegExp(`최근 7일 하루 평균 ${avg.toLocaleString('ko-KR')}원씩 씁니다 — 이 속도면 이번 달 약 ${proj.toLocaleString('ko-KR')}원로 월 계획 ${plan.toLocaleString('ko-KR')}원을 넘습니다`)); assert.match(fit[0].reason, /계획이 틀렸으면 \[보류\]/);
    assert.equal(fit[0].evidence[0], `최근 7일 하루 평균 ${avg.toLocaleString('ko-KR')}원 × 남은 ${left}일 + 이번 달 쓴 돈 ${mtd.toLocaleString('ko-KR')}원 = 예상 ${proj.toLocaleString('ko-KR')}원`);
    assert.ok(fit[0].evidence.some((e) => e === `켜진 캠페인 1개 하루 예산 합 ${D.toLocaleString('ko-KR')}원`), JSON.stringify(fit[0].evidence));
    assert.ok(!wk.some((s) => s.target === 'brand_plan' && s.brand_name === '가온링크'), '예산이 계획보다 큰 사업은 계획 내림 제안과 엇갈리지 않음');
    assert.ok(!wk.some((s) => s.campaign_id === 'cmp-w' && s.target === 'budget' && s.id !== fit[0].id), '같은 캠페인 하루 예산 제안은 하나만');
    // 설정 기록 시작일 · AI 비용 원(서버 환율)
    const [f] = await sql`select min(day)::text d from mkt_ad_setting_log where tenant = 'default' and level in ('campaign', 'adgroup')`;
    assert.equal(v.settingsFrom, f.d); assert.ok(v.usdKrw > 0);
    assert.equal(v.aiMonth.krw, Math.round(v.aiMonth.usd * v.usdKrw));
    // 기준을 높이면(10배) 제안 없음
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { overRatio: 10 });
    assert.equal((await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).settings.overRatio, 10);
    await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    assert.ok(!v.suggestions.some((s) => s.status === 'open' && s.period === 'week' && /^하루 예산이 월 계획보다 큼: /.test(s.title)), '기준 안이면 제안 없음');
    const other = await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch');
    assert.equal(other.settings.brandPlans[H], plan, '기준을 고쳐도 월 계획은 그대로');
  });

  test('⑦ #242 하루 한도 소진 한 카드(고르기) · 추적 50% 이하·플레이스 확인 필요 · 기록 전 워크인 변경 · 키워드 비용 재료 · 오후·저녁 상태 읽기', async () => {
    // 가온링크 하루 예산을 워크인에서 바꾼 것이 10일 전이었다고 옮김(그 뒤 날만 셈) — 최근 7일 중 5일 4,800원의 90% 넘게 씀(5,000원)
    await sql`update mkt_ad_setting_log set day = day - 10, created_at = created_at - interval '10 days' where tenant = 'default' and level = 'campaign' and key = 'cmp-w'`;
    await sql`update mkt_ad_changes set created_at = created_at - interval '10 days' where plan_id = ${planId} and kind = 'budget'`;
    // 설정값 기록 전(20일 전) 워크인에서 바꾼 하루 예산 — '바뀐 기록'에 보여야 함
    await sql`insert into mkt_ad_changes (tenant, plan_id, kind, before, after, status, actor_id, created_at) values ('default', ${planId}, 'budget', ${sql.json({ dailyBudget: 30000 })}, ${sql.json({ dailyBudget: 5000 })}, 'applied', ${ctx.ownerId}, now() - interval '20 days')`;
    // 가온링크 자동 추적 켬(네이버 화면) → 추적 여부는 문의 기록 비율로만 · 문의 기록: 키워드 아는 전화 1 + 모르는 전화 1 = 50%
    camps['cmp-w'].trackingMode = 'AUTO_TRACKING_MODE';
    await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
    const call = (kw) => sql`insert into mkt_calls (tenant, phone, called_at, status, ad_keyword, ad_provider) values ('default', '010-0000-0000', now() - interval '2 days', 'new', ${kw}, ${kw ? 'naver' : null})`;
    await call('가상 검색어'); await call(null);
    const days = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
    const run = async () => { await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' }); const v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review'); return { v, wk: v.suggestions.filter((s) => s.status === 'open' && s.period === 'week') }; };
    const cardOf = (wk) => wk.find((s) => /^하루 한도로 노출이 끊겼을 수 있음: 가온링크 검색광고/.test(s.title));
    const sep = (wk, card) => wk.filter((s) => s.id !== card.id && s.campaign_id === 'cmp-w' && ['budget', 'group_bid'].includes(s.target));

    // (가) 월 계획 안(기준 10배): 하루 예산 올림 / 입찰가 내림 / 문의 없음 예산 내림 — 추적 50% = 약함 → 내림에 '확인 필요'
    let { v, wk } = await run();
    assert.equal(v.tracking.coverage, 50);
    let card = cardOf(wk);
    assert.ok(card, JSON.stringify(wk.map((s) => s.title)));
    assert.ok(!/월 계획보다 큼/.test(card.title));
    assert.deepEqual(card.options.map((o) => o.key), ['budget_up', 'bid_down', 'budget_down']);
    const [o0, o1, o2] = card.options;
    assert.deepEqual([o0.target, o0.current, o0.proposed, o0.moneyUp, o0.applyable], ['budget', 4800, 5760, true, true]);
    assert.deepEqual([o1.target, o1.targetIds.slice().sort(), o1.bids, o1.moneyUp, o1.applyable], ['group_bid', ['grp-1', 'grp-2'], { 'grp-1': 560, 'grp-2': 240 }, false, true]);
    assert.deepEqual([o2.target, o2.proposed, o2.moneyUp], ['budget', 3840, false]); assert.match(o2.note, /확인 필요/);
    assert.deepEqual([card.need_check, card.money_up, card.applyable], [false, false, true]);
    assert.match(card.reason, /최근 7일 중 5일 하루 예산\(4,800원\)의 90% 넘게/);
    assert.ok(card.evidence.some((e) => /하루 예산 바꾼 날 .*워크인에서 6,000원 → 4,800원/.test(e)), JSON.stringify(card.evidence));
    assert.deepEqual(sep(wk, card).map((s) => s.title), [], '같은 캠페인 예산·입찰가 카드를 따로 내지 않음');
    assert.ok(wk.some((s) => s.target === 'tracking'), '추적 50% 이하 → 추적 먼저');
    // ⑤ 기록 전 워크인 변경
    assert.ok(v.changes.some((c) => c.pre === true && c.changed_by === 'workin' && c.level === 'campaign' && c.campaign_id === 'cmp-w' && c.prev.dailyBudget === 30000 && c.vals.dailyBudget === 5000 && c.actor_name), JSON.stringify(v.changes.filter((c) => c.pre)));

    // (나) 키워드 아는 전화 하나 더 → 67%(약하지 않음): 추적 제안 없음 · 예산 내림 '확인 필요' 없음 · 플레이스(키워드 문의 안 생김) 내림은 그대로 확인 필요
    await call('가상 검색어 둘');
    ({ v, wk } = await run());
    assert.equal(v.tracking.coverage, 67);
    card = cardOf(wk);
    assert.ok(!/확인 필요/.test(card.options.find((o) => o.key === 'budget_down').note));
    assert.ok(!wk.some((s) => s.target === 'tracking'), JSON.stringify(wk.map((s) => s.title)));
    const xs = wk.filter((s) => s.campaign_id === 'cmp-x' && s.target === 'group_bid');
    assert.ok(xs.length >= 1 && xs.every((s) => s.need_check && s.confidence === 'low'), JSON.stringify(xs.map((s) => [s.title, s.need_check, s.confidence])));

    // 고르기 적용: 돈 늘어나는 항목은 관리자 · 없는 번호 400 · 입찰가 내림 = 그룹마다 다른 값(광고 집행 길)
    const dec = (c, body) => c.req('POST', `/api/marketing/ad-ops/review/${card.id}`, body);
    const sa = ctx.staffA.client;
    assert.equal((await dec(sa, { action: 'apply', option: 0 })).status, 403, '하루 예산 올림 = 돈 늘어남');
    assert.equal((await dec(sa, { action: 'apply', option: 4 })).status, 400);
    assert.equal((await dec(sa, { action: 'apply', option: 9 })).status, 400);
    const a = await dec(sa, { action: 'apply', option: 1 });
    assert.equal(a.status, 200, JSON.stringify(a.body)); assert.ok(a.body.changeId);
    assert.deepEqual([groups.get('grp-1').bidAmt, groups.get('grp-2').bidAmt], [560, 240]);
    const [chg] = await sql`select kind, before, after, actor_id from mkt_ad_changes where id = ${a.body.changeId}`;
    assert.deepEqual([chg.kind, chg.after.adgroups.map((g) => g.bidAmt).sort((x, y) => x - y), chg.actor_id], ['group_bid', [240, 560], ctx.staffA.id]);
    const [done] = await sql`select status, target, target_ids, proposed_value, title from mkt_ad_suggestions where id = ${card.id}`;
    assert.deepEqual([done.status, done.target, done.target_ids.slice().sort(), done.proposed_value], ['applied', 'group_bid', ['grp-1', 'grp-2'], null]);
    assert.match(done.title, / — 고름: 입찰가 내림\(20%\)$/);
    const [au] = await sql`select detail from audit_logs where action = 'mkt_ads.review_apply' and target_id = ${card.id}`;
    assert.equal(au?.detail?.option, 'bid_down', JSON.stringify(au));

    // (다) 사업 하루 예산 합이 월 계획보다 큼(기준 1.5배) + 소진: 월 계획 올림 / 입찰가 내림 / 하루 예산 내림 — 따로 '월 계획보다 큼' 카드 없음
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { overRatio: 1.5 });
    const plan = (await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).settings.brandPlans[H];
    ({ v, wk } = await run());
    card = cardOf(wk);
    assert.match(card.title, /\(하루 예산은 월 계획보다 큼\)$/);
    assert.deepEqual(card.options.map((o) => o.key), ['plan_up', 'bid_down', 'budget_down']);
    const need = Math.ceil((4800 * days) / 10000) * 10000;
    assert.deepEqual([card.options[0].target, card.options[0].current, card.options[0].proposed, card.options[0].moneyUp], ['brand_plan', plan, need, true]);
    assert.deepEqual(card.options[1].bids, { 'grp-1': 450, 'grp-2': 190 });
    { // #248 (A): 남은 계획 ÷ 남은 날(하루 몫) — 한 번에 절반보다 많이는 안 내림
      const mtd = (await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).live.brands.find((b) => b.brandId === H).mtd;
      const yDays = new Date(Date.UTC(Number(yday.slice(0, 4)), Number(yday.slice(5, 7)), 0)).getUTCDate(); const left = yDays - Number(yday.slice(8, 10));
      const need = left > 0 ? Math.max(0, plan - mtd) / left : plan / yDays;
      assert.equal(card.options[2].proposed, Math.max(50, 2400, Math.floor(need / 10) * 10)); }
    assert.match(card.reason, /월 계획/);
    assert.ok(!wk.some((s) => /^하루 예산이 월 계획보다 큼: 가온링크/.test(s.title)), JSON.stringify(wk.map((s) => s.title)));
    assert.deepEqual(sep(wk, card).map((s) => s.title), []);
    assert.equal((await dec(sa, { action: 'apply', option: 0 })).status, 403, '월 계획은 관리자');
    assert.equal((await ctx.owner.ok('POST', `/api/marketing/ad-ops/review/${card.id}`, { action: 'apply', option: 0 })).status, 'applied');
    assert.equal((await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).settings.brandPlans[H], need);

    // (라) AI 재료: 키워드 비용 상위 · 하루 예산 90% 넘게 쓴 날 · 기록 전 워크인 변경 — AI 가 낸 같은 캠페인 예산 내림은 카드의 고르기로 모임
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { aiReview: true });
    for (const [id, name, cost, clicks] of [['kw-1', '아파트 커뮤니티 앱', 3000, 12], ['kw-2', '단지 시설 예약', 2000, 4]])
      await sql`insert into mkt_ad_items (account_id, day, kind, item_id, item_name, campaign_id, campaign_name, clicks, cost_krw) values (${acc}, ${addDays(today, -2)}, 'keyword', ${id}, ${name}, 'cmp-w', '가온링크 검색광고', ${clicks}, ${cost})`;
    const n0 = (await fakeState()).anthropic.length;
    await queue([aiSays({ summary: '가온링크는 하루 한도에 자주 닿습니다.', good: [], bad: [], suggestions: [
      { target: 'budget', campaignId: 'cmp-w', adgroupIds: [], keywordIds: [], brandName: '', proposedValue: 3500, title: '예산 내림', reason: '비용이 큽니다', evidence: ['5일'], expected: '비용 감소', confidence: 'mid' },
      { target: 'group_bid', campaignId: 'cmp-w', adgroupIds: ['grp-1'], keywordIds: [], brandName: '', proposedValue: 500, title: '브랜드 그룹 입찰가 내림', reason: '클릭 단가가 높습니다', evidence: ['클릭 12'], expected: '단가 감소', confidence: 'mid' },
    ] })]);
    ({ v, wk } = await run());
    const req = (await fakeState()).anthropic.slice(n0)[0]; assert.ok(req, 'AI 부름');
    const c0 = req.body.messages[0].content; const mat = typeof c0 === 'string' ? c0 : c0.map((x) => x.text ?? '').join('');
    assert.match(mat, /\[키워드 비용 상위 [^\]]+\]/); assert.match(mat, /\[키워드 kw-1\] 아파트 커뮤니티 앱 · 캠페인 cmp-w · 비용 3,000원/); assert.match(mat, /클릭당 250원/);
    assert.match(mat, /최근 7일 하루 예산 90% 넘게 쓴 날 5\/7일/);
    assert.match(mat, /워크인\(설정값 기록 전\)/);
    card = cardOf(wk);
    assert.deepEqual(card.options.map((o) => o.key), ['budget_up', 'bid_down', 'budget_down'], '계획 올린 뒤 = 계획 안 · 키워드 성과가 생겨 문의 없음 내림 대신 AI 내림');
    assert.deepEqual([card.options[2].label, card.options[2].proposed], ['하루 예산 내림(AI 제안)', 3500]);
    assert.deepEqual(sep(wk, card).map((s) => s.title), [], 'AI 예산·입찰가 제안도 카드로 모임');

    // ④ 오후·저녁 상태 읽기(시험은 ADS_STATUS=any → 정기 실행마다): 네이버 '예산 소진' 상태를 기록
    camps['cmp-w'].statusReason = 'CAMPAIGN_LIMITED_BY_BUDGET';
    const k0 = calls.length;
    await tick();
    assert.ok(calls.slice(k0).some((c) => c.method === 'GET' && c.path === '/ncc/campaigns'), '캠페인 상태를 다시 읽음');
    const lim = await logRows(sql`level = 'campaign' and key = 'cmp-w' and vals->>'statusReason' = 'CAMPAIGN_LIMITED_BY_BUDGET'`);
    assert.equal(lim.length, 1); assert.equal(lim[0].changed_by, 'status');
    const [ac] = await sql`select status_read_at from mkt_ad_accounts where id = ${acc}`; assert.ok(ac.status_read_at);
  });

  test('⑧ #242 데스크톱 12/08 (가)(나)(다): 워크인에서 바꾼 값 바로 기록 · 사람이 정한 값과 반대 제안 = 확인 필요 · [적용] 직전 값이 다르면 멈춤 · 꺼진 그룹 제안 버림 · 추적 확인 하나로', async () => {
    const act = (body) => ctx.owner.req('POST', `/api/marketing/ad-ops/plans/${planId}/action`, body);
    const before = Number(camps['cmp-w'].dailyBudget);
    // (가) 워크인에서 하루 예산 올림 → 네이버 다시 읽기 없이 설정값 기록에 바로(누가·어느 변경)
    const k0 = calls.length;
    const r = await act({ action: 'budget', dailyBudget: 7000 }); assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(camps['cmp-w'].dailyBudget, 7000);
    assert.ok(!calls.slice(k0).some((c) => c.method === 'GET' && c.path === '/ncc/campaigns'), '목록 다시 읽기 없이');
    const [lb] = await sql`select l.vals, l.prev, l.changed_by, l.actor_id, c.kind from mkt_ad_setting_log l left join mkt_ad_changes c on c.id = l.change_id
      where l.tenant = 'default' and l.level = 'campaign' and l.key = 'cmp-w' order by l.day desc, l.id desc limit 1`;
    assert.deepEqual([lb.vals.dailyBudget, lb.prev.dailyBudget, lb.changed_by, lb.actor_id, lb.kind], [7000, before, 'workin', ctx.ownerId, 'budget']);
    // 그룹 끄기도 바로 기록 → AI 재료에 '꺼짐'
    assert.equal((await act({ action: 'group_pause', adgroupIds: ['grp-2'] })).status, 200);
    const [lg] = await sql`select vals, changed_by from mkt_ad_setting_log where tenant = 'default' and level = 'adgroup' and key = 'grp-2' order by day desc, id desc limit 1`;
    assert.deepEqual([lg.vals.on, lg.changed_by], [false, 'workin']);
    // 같은 값을 네이버에서 다시 읽으면 줄을 또 쓰지 않음
    const mine = () => logRows(sql`level in ('campaign', 'adgroup') and key in ('cmp-w', 'grp-2')`);
    const n1 = (await mine()).length; await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
    assert.equal((await mine()).length, n1, '같은 값은 다시 안 씀');

    // 월 계획 기준 1배 → '하루 예산이 월 계획보다 큼' 규칙 제안은 방금 사람이 올린 값(7,000원)의 반대(내림) → 내지 않음(데스크톱 12/08 07:30 가)
    // #248 (A): 실제 속도(최근 7일 평균 × 남은 날 + 쓴 돈)가 계획을 넘어야 규칙이 나옴 → 계획을 작게(1만 원) 두고, 그래도 사람이 올린 값의 반대라 안 나오는지 봄
    const plan0 = (await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).settings.brandPlans[H];
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { overRatio: 1, brandPlans: { [H]: 10000 } });
    const call = (kw) => sql`insert into mkt_calls (tenant, phone, called_at, status, ad_keyword, ad_provider) values ('default', '010-0000-0000', now() - interval '2 days', 'new', ${kw}, ${kw ? 'naver' : null})`;
    await call(null); // 키워드 아는 2 · 모르는 2 = 50% → 규칙의 '문의 추적 먼저 확인'
    const n0 = (await fakeState()).anthropic.length;
    await queue([aiSays({ summary: '가온링크 예산을 올렸습니다.', good: [], bad: [], suggestions: [
      { target: 'hold', campaignId: 'cmp-w', adgroupIds: ['grp-2'], keywordIds: [], brandName: '', proposedValue: null, title: '가온링크 일반 입찰가 확인', reason: '입찰가가 높습니다', evidence: ['240원'], expected: '', confidence: 'mid' },
      { target: 'group_bid', campaignId: 'cmp-w', adgroupIds: ['grp-2'], keywordIds: [], brandName: '', proposedValue: 200, title: '일반 그룹 입찰가 내림', reason: '클릭이 적습니다', evidence: ['클릭 4'], expected: '', confidence: 'mid' },
      { target: 'hold', campaignId: 'cmp-w', adgroupIds: [], keywordIds: [], brandName: '', proposedValue: null, title: '가온링크 일반 그룹 키워드 확인', reason: '키워드를 봐 주세요', evidence: [], expected: '', confidence: 'low' },
      { target: 'tracking', campaignId: 'cmp-x', adgroupIds: [], keywordIds: [], brandName: '', proposedValue: null, title: '플레이스 추적 켜기 확인', reason: '추적이 없습니다', evidence: [], expected: '', confidence: 'mid' },
    ] })]);
    await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    const req = (await fakeState()).anthropic.slice(n0)[0]; assert.ok(req, 'AI 부름');
    const c0 = req.body.messages[0].content; const mat = typeof c0 === 'string' ? c0 : c0.map((x) => x.text ?? '').join('');
    assert.match(mat, /하루 예산 7,000원/); assert.match(mat, /grp-2\(가온링크 일반\) 꺼짐\(제안 대상 아님\)/); assert.match(mat, /grp-1\(가온링크 브랜드\) 켜짐/);
    const v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    const wk = v.suggestions.filter((s) => s.status === 'open' && s.period === 'week');
    assert.ok(!wk.some((s) => /^하루 예산이 월 계획보다 큼: 가온링크/.test(s.title)), JSON.stringify(wk.map((s) => s.title)));
    assert.ok(!wk.some((s) => s.source === 'rule' && s.campaign_id === 'cmp-w' && s.target === 'budget'), '사람이 정한 값과 반대인 규칙 제안 없음');
    assert.ok(v.lastReview.human >= 1, JSON.stringify(v.lastReview));
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [H]: plan0 } });
    // (나) 꺼진 그룹을 짚은 AI 제안(확인·입찰가)은 버림 · (다) 추적 확인은 하나(AI 가 짚은 캠페인은 붙임)
    assert.ok(!wk.some((s) => /가온링크 일반/.test(s.title)), JSON.stringify(wk.map((s) => s.title)));
    const trk = wk.filter((s) => s.target === 'tracking');
    assert.equal(trk.length, 1, JSON.stringify(trk.map((s) => s.title)));
    assert.equal(trk[0].title, '문의 추적 먼저 확인'); assert.ok(trk[0].target_ids.includes('cmp-x'));
    assert.ok(trk[0].evidence.some((e) => e === '추적 확인할 캠페인: 가상짐 한빛점 플레이스'), JSON.stringify(trk[0].evidence));

    // AI 가 낸 반대 방향 제안은 남기되 '확인 필요' + 근거 맨 앞에 사람이 정한 값
    await queue([aiSays({ summary: '가온링크 예산이 큽니다.', good: [], bad: [], suggestions: [
      { target: 'budget', campaignId: 'cmp-w', adgroupIds: [], keywordIds: [], brandName: '', proposedValue: 5600, title: '하루 예산 내림: 가온링크 검색광고', reason: '계획보다 많이 씁니다', evidence: ['7일 비용'], expected: '', confidence: 'mid' },
    ] })]);
    await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    const fit = (await ctx.owner.ok('GET', '/api/marketing/ad-ops/review')).suggestions.find((s) => s.status === 'open' && s.period === 'week' && s.source === 'ai' && s.campaign_id === 'cmp-w' && s.target === 'budget');
    assert.ok(fit, 'AI 제안');
    assert.deepEqual([fit.current_value, fit.proposed_value, fit.need_check, fit.confidence], [7000, 5600, true, 'low']);
    assert.match(fit.evidence[0], /님\(워크인\)이 [\d,]+원 → 7,000원로 올림 — 이 제안은 반대 방향/);
    // (가) [적용] 직전: 그 사이 네이버 화면에서 하루 예산을 바꿨으면(6,500원) 바꾸지 않고 멈춤 · 제안은 '지난 제안'
    camps['cmp-w'].dailyBudget = 6500;
    const c1 = await sql`select count(*)::int n from mkt_ad_changes where plan_id = ${planId}`;
    const ap = await ctx.owner.req('POST', `/api/marketing/ad-ops/review/${fit.id}`, { action: 'apply' });
    assert.equal(ap.status, 409, JSON.stringify(ap.body)); assert.equal(ap.body.error.code, 'value_changed'); assert.match(ap.body.error.message, /값이 바뀌어 적용하지 않았습니다\(하루 예산 7,000원 → 지금 6,500원\)/);
    assert.equal(camps['cmp-w'].dailyBudget, 6500, '네이버 값은 그대로');
    assert.equal((await sql`select count(*)::int n from mkt_ad_changes where plan_id = ${planId}`)[0].n, c1[0].n, '광고 집행 기록 없음');
    assert.equal((await sql`select status from mkt_ad_suggestions where id = ${fit.id}`)[0].status, 'stale');
  });

  test('⑨ 데스크톱 12/08 ①②③: 시험 브랜드도 월 계획이 있으면 점검에 · 같은 순위끼리 이번 달 지출 차이 · 덜 씀 까닭(검색어·입찰가 / 하루 예산 작음)', async () => {
    // 새별학원 = 시험 브랜드(홍보 보류)지만 광고 월 계획 있음 · 한솔공방 = 보통 브랜드 · 둘 다 1순위
    const [N, S] = (await sql`insert into mkt_brands (tenant, name, test_mode, ad_priority) values ('default', '새별학원', true, 1), ('default', '한솔공방', false, 1) returning id`).map((r) => r.id);
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [N]: 900000, [S]: 900000 }, overRatio: 1.5 });
    Object.assign(camps, {
      'cmp-n': { nccCampaignId: 'cmp-n', customerId: 1234567, name: '새별학원 검색광고', campaignTp: 'WEB_SITE', dailyBudget: 20000, useDailyBudget: true, userLock: false, status: 'ELIGIBLE', statusReason: 'ELIGIBLE', trackingMode: 'AUTO_TRACKING_MODE' },
      'cmp-s': { nccCampaignId: 'cmp-s', customerId: 1234567, name: '한솔공방 검색광고', campaignTp: 'WEB_SITE', dailyBudget: 1000, useDailyBudget: true, userLock: false, status: 'ELIGIBLE', statusReason: 'ELIGIBLE', trackingMode: 'AUTO_TRACKING_MODE' },
    });
    for (const [id, g] of [grp('grp-n1', 'cmp-n', '새별 일반', 300), grp('grp-s1', 'cmp-s', '한솔 일반', 200)]) groups.set(id, g);
    await ctx.owner.ok('POST', '/api/marketing/ads/sync', {});
    // 최근 7일: 새별 하루 1,000원(하루 예산 20,000원의 5% — 예산이 남음) · 한솔 하루 700원(하루 예산 1,000원의 70% — 예산이 작음)
    for (let d = 1; d <= 7; d++) { await stat(addDays(today, -d), 'cmp-n', '새별학원 검색광고', 1000, 2); await stat(addDays(today, -d), 'cmp-s', '한솔공방 검색광고', 700, 1); }
    const dim = new Date(Date.UTC(Number(yday.slice(0, 4)), Number(yday.slice(5, 7)), 0)).getUTCDate();
    const passedPct = Math.round((Number(yday.slice(8, 10)) / dim) * 100);
    const mtdOf = (cost) => { let n = 0; for (let d = 1; d <= 7; d++) if (addDays(today, -d).slice(0, 7) === yday.slice(0, 7)) n += cost; return n; };

    // ① 시험 브랜드도 월 계획이 있으면 매일 점검 사업 목록에(캠페인 이름으로 찾음)
    const wv = await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch');
    const nb = wv.live.brands.find((b) => b.brandId === N);
    assert.ok(nb, JSON.stringify(wv.live.brands.map((b) => b.name)));
    assert.deepEqual([nb.name, nb.plan, nb.mtd], ['새별학원', 900000, mtdOf(1000)]);
    // ② 같은 순위끼리 이번 달 지출
    const tier = wv.live.tiers.find((x) => x.label === '1순위');
    assert.ok(tier, JSON.stringify(wv.live.tiers));
    assert.deepEqual(tier.rows.map((r) => r.name).sort(), ['새별학원', '한솔공방']);
    assert.equal(tier.gap, mtdOf(1000) - mtdOf(700));
    if (mtdOf(1000)) assert.match(tier.text, /^1순위: 새별학원 [\d,]+원\(\d+%\) · 한솔공방 [\d,]+원\(\d+%\) — 차이 [\d,]+원\(새별학원 − 한솔공방\)$/);
    // 시험 브랜드라도 계획을 지우면 다시 빠짐
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [N]: 0 } });
    assert.ok(!(await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).live.brands.some((b) => b.brandId === N));
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [N]: 900000 } });

    await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    const v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    assert.ok(v.tiers.some((x) => x.label === '1순위'), '검수 화면에도 같은 순위 줄');
    const wk = v.suggestions.filter((s) => s.status === 'open' && s.period === 'week');
    if (passedPct < 5) return; // 달 초에는 덜 쓰는 쪽을 보지 않음
    // ③-가 예산이 남는데 못 씀 → 검색어·입찰가 카드(그룹 입찰가 올림 / 검색어 늘리기) · 하루 예산 올림·월 계획 내림 제안 없음
    const ns = wk.find((s) => s.title === '검색어·입찰가가 낮아 예산을 못 씀: 새별학원');
    assert.ok(ns, JSON.stringify(wk.map((s) => s.title)));
    assert.deepEqual(ns.options.map((o) => [o.key, o.target, o.moneyUp]), [['bid_up', 'group_bid', true], ['keywords', 'hold', false]]);
    assert.deepEqual([ns.options[0].current, ns.options[0].proposed, ns.options[0].bids], [300, 360, { 'grp-n1': 360 }]);
    assert.match(ns.reason, /하루 예산 합은 20,000원인데 최근 7일 하루 평균 1,000원만 썼습니다/); assert.match(ns.reason, /하루 예산을 올려도 늘지 않습니다/);
    assert.match(ns.reason, /하루 예산도 월 계획 속도\(하루 약 [\d,]+원\)보다 작지만/);
    assert.ok(!wk.some((s) => s.campaign_id === 'cmp-n' && s.target === 'budget' && s.proposed_value > s.current_value), '예산 올림 아님');
    assert.ok(!wk.some((s) => s.target === 'brand_plan' && s.brand_name === '새별학원'), '월 계획 내림 아님');
    // 늘리는 [적용]은 관리자만 · 검색어 늘리기는 [확인함]
    const sa = ctx.staffA.client;
    assert.equal((await sa.req('POST', `/api/marketing/ad-ops/review/${ns.id}`, { action: 'apply', option: 0 })).status, 403, '입찰가 올림 = 돈 늘어남');
    const ok = await sa.req('POST', `/api/marketing/ad-ops/review/${ns.id}`, { action: 'apply', option: 1 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(groups.get('grp-n1').bidAmt, 300, '광고는 안 바뀜');
    // ③-나 예산을 거의 다 쓰는데 계획보다 작음 → 하루 예산 올림(모자란 만큼, 최대 1.5배 · 관리자)
    const sb = wk.find((s) => /^하루 예산이 계획보다 작음: 한솔공방 검색광고/.test(s.title));
    assert.ok(sb, JSON.stringify(wk.map((s) => s.title)));
    assert.deepEqual([sb.campaign_id, sb.target, sb.current_value, sb.proposed_value, sb.money_up], ['cmp-s', 'budget', 1000, 1500, true]);
    assert.match(sb.reason, /하루 예산 합 1,000원을 거의 다 쓰는데\(최근 7일 하루 평균 700원\)/);
    assert.ok(!wk.some((s) => /검색어·입찰가가 낮아/.test(s.title) && s.brand_name === '한솔공방'));
  });

  test('⑩ 데스크톱 12/08 07:10·07:30: 계획 바뀜 = 다시 계산 필요(적용 막음) · 캠페인 0개 사업 = 캠페인 없음(홍보 대기) · 시험 브랜드 첫 월 계획', async () => {
    // 시험 브랜드(계획 없음)도 월 계획 칸에 — 넣으면 점검 사업에
    const [Y] = (await sql`insert into mkt_brands (tenant, name, test_mode) values ('default', '별빛공방', true) returning id`).map((r) => r.id);
    let wv = await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch');
    const yb = wv.planBrands.find((b) => b.brandId === Y);
    assert.deepEqual([yb?.name, yb?.test, yb?.plan], ['별빛공방', true, null]);
    assert.ok(!wv.live.brands.some((b) => b.brandId === Y), '계획 없는 시험 브랜드는 점검 목록에 없음');
    await sql`insert into mkt_brands (tenant, name, test_mode) values ('t_rv239', '남의 브랜드', true)`;
    assert.ok(!(await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).planBrands.some((b) => b.name === '남의 브랜드'), '다른 회사 브랜드는 없음');
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [Y]: 300000 } });
    wv = await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch');
    assert.equal(wv.live.brands.find((b) => b.brandId === Y)?.plan, 300000);

    // (나) 캠페인 0개 사업: AI 가 '캠페인이 켜져 있는지 확인'이라 해도 '캠페인 없음(홍보 대기)'로 · 재료에도 그렇게
    const n0 = (await fakeState()).anthropic.length;
    await queue([aiSays({ summary: '별빛공방 지출이 없습니다.', good: [], bad: [], suggestions: [
      { target: 'hold', campaignId: '', adgroupIds: [], keywordIds: [], brandName: '별빛공방', proposedValue: null, title: '별빛공방 네이버 캠페인이 켜져 있는지 확인', reason: '이번 달 지출이 0원입니다', evidence: [], expected: '', confidence: 'mid' },
    ] })]);
    await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    const req = (await fakeState()).anthropic.slice(n0)[0]; const c0 = req.body.messages[0].content; const mat = typeof c0 === 'string' ? c0 : c0.map((x) => x.text ?? '').join('');
    assert.match(mat, /\[사업 별빛공방\] 캠페인 없음\(홍보 대기\)/);
    let v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    let wk = v.suggestions.filter((s) => s.status === 'open' && s.period === 'week');
    const none = wk.filter((s) => s.brand_name === '별빛공방');
    assert.deepEqual(none.map((s) => [s.title, s.target]), [['캠페인 없음(홍보 대기): 별빛공방', 'hold']], JSON.stringify(none.map((s) => s.title)));
    assert.match(none[0].reason, /광고 캠페인이 0개입니다/);
    assert.ok(!wk.some((s) => /켜져 있는지/.test(s.title)));
    // 데스크톱 12/08 14:40 ④: '덜 씀' 판정 전(그 달 초)이고 AI 가 아무 말 안 해도 카드는 한 장(규칙)
    const ue = (await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).settings.underElapsed;
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { underElapsed: 95 });
    await queue([aiSays({ summary: '이번 주는 조용합니다.', good: [], bad: [], suggestions: [] })]);
    await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    const early = (await ctx.owner.ok('GET', '/api/marketing/ad-ops/review')).suggestions.filter((s) => s.status === 'open' && s.period === 'week' && s.brand_name === '별빛공방');
    assert.deepEqual(early.map((s) => [s.title, s.source, s.target]), [['캠페인 없음(홍보 대기): 별빛공방', 'rule', 'hold']], JSON.stringify(early.map((s) => s.title)));
    assert.match(early[0].evidence[0], /월 계획 300,000원/);
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { underElapsed: ue });

    // (B) 계획을 바꾸면 그 사업의 열린 옛 제안 중 계획으로 셈한 것은 '계획 바뀜 — 다시 계산 필요'(적용 막음) · 다른 사업·계획과 무관한 제안은 그대로
    const ins = (title, reason, target, cur, prop, brand = Y, name = '별빛공방') => sql`insert into mkt_ad_suggestions (tenant, period, period_key, run_id, source, rank, brand_id, brand_name, account_id, campaign_id, campaign_name, plan_id, target, target_ids, current_value, proposed_value,
        title, reason, evidence, expected, confidence, need_check, money_up, options)
      values ('default', 'week', 'x', gen_random_uuid(), 'rule', 9, ${brand}, ${name}, null, '', '', null, ${target}, '[]'::jsonb, ${cur}, ${prop}, ${title}, ${reason}, '[]'::jsonb, '', 'mid', false, false, null) returning id`;
    const [[a1], [a2], [a3]] = [await ins('별빛공방 월 계획 300,000원 → 200,000원', '계획을 실제 속도에 맞춤', 'brand_plan', 300000, 200000), await ins('별빛공방 홍보 확인', '월 계획 속도보다 덜 씀', 'hold', null, null),
      await ins('가온링크 확인', '월 계획 속도보다 덜 씀', 'hold', null, null, H, '가온링크')];
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [Y]: 250000 } });
    v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    const by = (id) => v.suggestions.find((s) => s.id === id);
    assert.deepEqual([by(a1.id).recalc, by(a1.id).applyable], [true, false]);
    assert.deepEqual([by(a2.id).recalc, by(a2.id).applyable], [true, false]);
    assert.deepEqual([by(a3.id).recalc, by(a3.id).applyable], [false, true], '다른 사업 제안은 그대로');
    const r = await ctx.owner.req('POST', `/api/marketing/ad-ops/review/${a1.id}`, { action: 'apply' });
    assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.error.code, 'plan_changed'); assert.match(r.body.error.message, /월 계획이 바뀌어 다시 계산해야 합니다/);
    assert.equal((await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).settings.brandPlans[Y], 250000, '계획은 그대로');
    assert.equal((await ctx.owner.req('POST', `/api/marketing/ad-ops/review/${a2.id}`, { action: 'hold' })).status, 200, '[보류]는 됨');
    // 계획 제안을 [적용]하면 그 제안은 적용 · 같은 사업의 다른 계획 제안은 다시 계산 필요
    const [[b1], [b2]] = [await ins('별빛공방 월 계획 250,000원 → 150,000원', '계획을 실제 속도에 맞춤', 'brand_plan', 250000, 150000), await ins('별빛공방 계획 확인', '계획보다 덜 씀', 'hold', null, null)];
    const ap = await ctx.owner.req('POST', `/api/marketing/ad-ops/review/${b1.id}`, { action: 'apply' });
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
    assert.equal((await ctx.owner.ok('GET', '/api/marketing/ad-ops/watch')).settings.brandPlans[Y], 150000);
    v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    assert.deepEqual([by(b1.id).status, by(b1.id).recalc], ['applied', false]);
    assert.deepEqual([by(b2.id).status, by(b2.id).recalc], ['open', true]);
  });
});
