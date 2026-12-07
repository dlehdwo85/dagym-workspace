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
  srv = await startServer({ ADS_TEST_BASE: `http://localhost:${PORT}`, AD_WATCH: 'any' });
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
    assert.match(mat, /grp-1\(가온링크 브랜드\) 500원/); assert.match(mat, /\[캠페인 cmp-x\][^\n]*워크인 연결 안 됨\(적용 불가\)/);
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
    await ctx.owner.ok('PUT', '/api/marketing/ad-ops/watch', { brandPlans: { [H]: plan } });
    await ctx.owner.ok('POST', '/api/marketing/ad-ops/review', { period: 'week' });
    let v = await ctx.owner.ok('GET', '/api/marketing/ad-ops/review');
    const wk = v.suggestions.filter((s) => s.status === 'open' && s.period === 'week'); // 월간 열린 제안(⑤ 정기 실행)은 따로 남아 있음
    const fit = wk.filter((s) => /^하루 예산이 월 계획보다 큼: /.test(s.title));
    assert.equal(fit.length, 1, JSON.stringify(wk.map((s) => s.title)));
    const p = Math.max(50, Math.floor(plan / days / 10) * 10);
    assert.deepEqual([fit[0].campaign_id, fit[0].target, fit[0].current_value, fit[0].proposed_value, fit[0].need_check, fit[0].confidence, fit[0].money_up, fit[0].applyable], ['cmp-w', 'budget', D, p, false, 'mid', false, true]);
    assert.match(fit[0].reason, new RegExp(`하루 예산 합 ${D.toLocaleString('ko-KR')}원 × ${days}일`)); assert.match(fit[0].reason, /계획이 틀렸으면 \[보류\]/);
    assert.ok(fit[0].evidence.some((e) => e === `월 계획 ${plan.toLocaleString('ko-KR')}원 = 하루 약 ${Math.round(plan / days).toLocaleString('ko-KR')}원`), JSON.stringify(fit[0].evidence));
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
});
