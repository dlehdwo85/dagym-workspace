// 광고가 실제로 나가는 상태(대표 12/29): 워크인이 만든 네이버 캠페인은 광고 그룹을 꺼진 상태로 만들고 [켜기]는 캠페인만 켠다 →
// 카드가 '켜짐'이어도 광고가 안 나갈 수 있는데 화면에 안 보였음. 매일 성과를 읽을 때 쌓는 설정 기록으로 세팅안마다 delivery(캠페인·광고 그룹·키워드 켜짐 + 막는 이유)를 돌려줌.
// ① 막는 이유·묶기(계산만, src/lib/adDelivery.ts 를 바로 불러 확인) ② 만들고 켠 뒤 성과 읽기 → GET /api/marketing/ad-ops 의 delivery · [네이버 반영 값 다시 읽기]의 '광고그룹 켜짐·꺼짐'
// · 다른 회사 기록과 안 섞임. 읽기만(네이버에 쓰는 요청 없음 · 그룹을 켜는 기능 없음). 가짜 네이버 서버 = 구조 시험(실계정 응답 확인 전)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { BASE, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const { deliveryBlocks, buildDelivery, readMayBePartial } = await import('../../src/lib/adDelivery.ts'); // Node 22 형식 제거로 .ts 직접 불러옴

const PORT = 3399;
const ALL_OFF = '광고 그룹이 꺼져 있어 광고가 나가지 않습니다';
const CAMP_OFF = '네이버에서 캠페인이 꺼져 있습니다';
const KW_OFF = '켜진 키워드가 없는 광고 그룹이 있습니다';
const KW_NONE = '키워드가 없는 광고 그룹이 있습니다';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

// ---------------- ① 계산만 ----------------
const C = (on) => ({ on, status: null, statusReason: null });
const G = (id, on, kw = [1, 1, 0]) => ({ id, name: `그룹 ${id}`, on, status: null, statusReason: null, bidAmt: 300, keywords: { total: kw[0], on: kw[1], off: kw[2] } });

test("막는 이유(계산만): 켜짐일 때만 · 캠페인 꺼짐 · 그룹 모두/일부 꺼짐 · 켜진 그룹의 키워드 · 읽지 못한 값은 꺼짐으로 안 셈", () => {
  for (const st of ['draft', 'creating', 'created', 'paused', 'failed', 'archived']) assert.deepEqual(deliveryBlocks(st, C(false), [G('a', false, [0, 0, 0])]), [], `${st} 는 켜짐이 아니라 이유 없음`);
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', true)]), [], '모두 켜져 있으면 없음');
  assert.deepEqual(deliveryBlocks('active', C(true), []), [], '그룹 기록이 없으면 그룹 문장 없음');
  assert.deepEqual(deliveryBlocks('active', C(false), [G('a', true)]), [CAMP_OFF]);
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', false)]), [ALL_OFF]);
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', false), G('b', false)]), [ALL_OFF]);
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', false), G('b', true), G('c', false)]), ['광고 그룹 3개 중 2개가 꺼져 있습니다']);
  // 읽지 못함(null)은 꺼짐으로 세지 않음 — 캠페인·그룹·키워드 모두
  assert.deepEqual(deliveryBlocks('active', C(null), [G('a', null)]), []);
  assert.deepEqual(deliveryBlocks('active', null, [G('a', false), G('b', null)]), ['광고 그룹 2개 중 1개가 꺼져 있습니다'], '읽지 못한 그룹이 섞이면 모두 꺼짐이 아님');
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', true, [3, 0, 0])]), [], '키워드 켜짐을 읽지 못했으면 켜진 키워드가 없다고 하지 않음');
  // 켜진 그룹의 키워드
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', true, [3, 0, 3])]), [KW_OFF]);
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', true, [0, 0, 0])]), [KW_NONE]);
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', null, [0, 0, 0])]), [KW_NONE], '읽지 못한 그룹은 켜진 쪽으로 봄');
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', false, [3, 0, 3]), G('b', true)]), ['광고 그룹 2개 중 1개가 꺼져 있습니다'], '꺼진 그룹의 키워드는 따로 말하지 않음');
  assert.deepEqual(deliveryBlocks('active', C(false), [G('a', false), G('b', true, [2, 0, 2]), G('c', true, [0, 0, 0])]), [CAMP_OFF, '광고 그룹 3개 중 1개가 꺼져 있습니다', KW_OFF, KW_NONE], '여러 이유는 이 순서로');
  // 키워드로 나가는 광고가 아니면 키워드 문장 없음 · 키워드를 다 읽지 못했을 수 있으면 '없다'고 하지 않음
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', true, [0, 0, 0]), G('b', true, [2, 0, 2])], { keywordAds: false }), []);
  assert.deepEqual(deliveryBlocks('active', C(true), [G('a', true, [0, 0, 0]), G('b', true, [2, 0, 2])], { allRead: false }), [KW_OFF]);
});

const row = (level, key, vals, o = {}) => ({ level, key, campaign_id: level === 'campaign' ? key : 'cmp-1', adgroup_id: level === 'adgroup' ? key : '', adgroup_name: '', vals, day: '2026-12-20', ...o });
const kw = (key, gid, on, o = {}) => row('keyword', key, { on }, { adgroup_id: gid, ...o });
const FULL = { day: '2026-12-28', partial: false };

test('묶기(계산만): 워크인이 아는 광고 그룹만 · 모르는 그룹이 켜져 있으면 함께 · 가져온 캠페인 · 읽은 날 · 다른 캠페인 줄은 안 씀', () => {
  const made = { status: 'active', kind: 'powerlink', external: { campaignId: 'cmp-1', adgroupId: 'grp-1', adgroupName: '가을 모집 그룹' } };
  assert.equal(buildDelivery({ status: 'draft', external: {} }, [row('campaign', 'cmp-1', { on: true })], FULL), null, '캠페인을 아직 안 만듦');
  assert.equal(buildDelivery(made, [], FULL), null, '기록에 이 캠페인 줄이 없음');
  assert.equal(buildDelivery(made, [row('campaign', 'cmp-9', { on: true }), row('adgroup', 'grp-9', { on: false }, { campaign_id: 'cmp-9' })], FULL), null, '다른 캠페인 줄만 있음');
  // 워크인이 만든 세팅안: 만든 그룹 하나만(네이버에서 지워 기록에만 남은 꺼진 그룹은 안 셈) · 키워드는 그 그룹 것만
  const rows = [row('campaign', 'cmp-1', { on: true, status: 'ELIGIBLE', statusReason: null, campaignTp: 'WEB_SITE' }),
    row('adgroup', 'grp-1', { on: false, status: 'PAUSED', statusReason: 'GROUP_PAUSED', bidAmt: 300 }, { adgroup_name: '가을 모집 그룹' }),
    row('adgroup', 'grp-old', { on: false, bidAmt: 70 }, { adgroup_name: '지운 그룹' }),
    kw('kw-1', 'grp-1', true), kw('kw-2', 'grp-1', false), kw('kw-3', 'grp-1', null), kw('kw-9', 'grp-old', true),
    row('adgroup', 'grp-x', { on: true }, { campaign_id: 'cmp-9' }), kw('kw-x', 'grp-x', true, { campaign_id: 'cmp-9' })];
  assert.deepEqual(buildDelivery(made, rows, FULL), { day: '2026-12-28', campaign: { on: true, status: 'ELIGIBLE', statusReason: null },
    groups: [{ id: 'grp-1', name: '가을 모집 그룹', on: false, status: 'PAUSED', statusReason: 'GROUP_PAUSED', bidAmt: 300, keywords: { total: 3, on: 1, off: 1 } }], blocks: [ALL_OFF] });
  assert.deepEqual(buildDelivery({ ...made, status: 'paused' }, rows, FULL).blocks, [], '켜짐이 아니면 이유 없음');
  // 네이버 화면에서 더한 그룹이 켜져 있으면 '광고가 안 나간다'고 단정하지 않음 — 그 캠페인 그룹을 모두 셈(아는 그룹 먼저, 나머지는 이름순)
  const more = buildDelivery(made, [...rows, row('adgroup', 'grp-new', { on: true, bidAmt: 500 }, { adgroup_name: '네이버에서 더한 그룹' }), kw('kw-n', 'grp-new', true)], FULL);
  assert.deepEqual(more.groups.map((g) => [g.id, g.on]), [['grp-1', false], ['grp-new', true], ['grp-old', false]]);
  assert.deepEqual(more.blocks, ['광고 그룹 3개 중 2개가 꺼져 있습니다']);
  // 읽은 날: 계정의 마지막 읽은 날, 없으면 쓴 줄 가운데 가장 최근 날 · 키워드를 다 읽지 못했을 수 있는 계정은 '키워드가 없는' 문장 없음
  assert.equal(buildDelivery(made, [...rows, kw('kw-4', 'grp-1', true, { day: '2026-12-27' })], { day: null, partial: false }).day, '2026-12-27');
  const empty = [row('campaign', 'cmp-1', { on: true }), row('adgroup', 'grp-1', { on: true })];
  assert.deepEqual(buildDelivery(made, empty, FULL).blocks, [KW_NONE]);
  assert.deepEqual(buildDelivery(made, empty, { day: '2026-12-28', partial: true }).blocks, []);
  assert.deepEqual(buildDelivery(made, empty, null).blocks, [], '계정 정보를 못 읽었으면 없다고 하지 않음');
  assert.deepEqual([readMayBePartial(6, 100), readMayBePartial(101, 0), readMayBePartial(6, 470)], [false, true, true]);
  // 가져온 캠페인: 가져올 때의 그룹 목록 순서 · 이름은 기록 → 목록 · 캠페인 줄이 없어도 그룹만으로 · 그룹 id 가 없으면 기록의 그 캠페인 그룹 전부
  const imp = { status: 'active', kind: 'imported', external: { campaignId: 'cmp-1', campaignTp: 'WEB_SITE', adgroups: [{ id: 'grp-b', name: '둘째' }, { id: 'grp-a', name: '첫째' }] } };
  const iRows = [row('adgroup', 'grp-a', { on: false, bidAmt: 800 }), row('adgroup', 'grp-b', { on: true, bidAmt: 700 }, { adgroup_name: '둘째(기록)' }), row('adgroup', 'grp-gone', { on: false }), kw('kw-a', 'grp-b', false)];
  const d = buildDelivery(imp, iRows, FULL);
  assert.equal(d.campaign, null);
  assert.deepEqual(d.groups.map((g) => [g.id, g.name, g.on, g.bidAmt, g.keywords.total]), [['grp-b', '둘째(기록)', true, 700, 1], ['grp-a', '첫째', false, 800, 0]]);
  assert.deepEqual(d.blocks, ['광고 그룹 2개 중 1개가 꺼져 있습니다', KW_OFF]);
  assert.deepEqual(buildDelivery({ ...imp, external: { campaignId: 'cmp-1', adgroups: [] } }, iRows, FULL).groups.map((g) => g.id).sort(), ['grp-a', 'grp-b', 'grp-gone']);
  // 파워링크가 아닌 가져온 캠페인(키워드로 나가지 않음)은 키워드 문장 없음 · 종류를 모르는 가져온 캠페인도 단정하지 않음
  const shop = (tp) => buildDelivery({ status: 'active', kind: 'imported', external: { campaignId: 'cmp-1', ...(tp ? { campaignTp: tp } : {}), adgroups: [{ id: 'grp-a', name: '첫째' }] } }, [row('adgroup', 'grp-a', { on: true })], FULL).blocks;
  assert.deepEqual([shop('SHOPPING'), shop(''), shop('WEB_SITE')], [[], [], [KW_NONE]]);
});

// ---------------- ② 만들고 켠 뒤 성과 읽기 → 화면 자료 ----------------
let srv, ctx, sql, fake, calls = [], seq = 0;
const camps = new Map(); const groups = new Map(); const kws = new Map(); const ads = new Map();
/** 네이버처럼 켜짐·꺼짐(userLock)에 따라 상태 칸을 채움 */
const state = (o, paused) => Object.assign(o, o.userLock ? { status: 'PAUSED', statusReason: paused } : { status: 'ELIGIBLE', statusReason: 'ELIGIBLE' });
before(async () => {
  fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); let body = ''; for await (const c of req) body += c;
    const path = u.pathname.slice('/naver'.length);
    res.setHeader('content-type', 'application/json');
    const send = (code, j) => { res.statusCode = code; res.end(JSON.stringify(j)); };
    const sig = createHmac('sha256', 'naver-secret-key-dlv').update(`${req.headers['x-timestamp']}.${req.method}.${path}`).digest('base64');
    if (req.headers['x-signature'] !== sig || req.headers['x-customer'] !== '2468013') return send(403, { title: 'Forbidden', code: 1018 });
    const j = body ? JSON.parse(body) : null;
    const q = Object.fromEntries(u.searchParams);
    calls.push({ method: req.method, path, q, body: j });
    let m;
    if (req.method === 'GET' && path === '/stats') return send(200, { data: [] });
    if (req.method === 'GET' && path === '/ncc/campaigns') return send(200, [...camps.values()]);
    if (req.method === 'POST' && path === '/ncc/campaigns') { const c = state({ nccCampaignId: `cmp-${++seq}`, ...j }, 'CAMPAIGN_PAUSED'); camps.set(c.nccCampaignId, c); return send(200, c); }
    if ((m = path.match(/^\/ncc\/campaigns\/([\w-]+)$/))) {
      const c = camps.get(m[1]); if (!c) return send(404, { title: 'Not found', code: 1002 });
      if (req.method === 'GET') return send(200, c);
      if (req.method === 'PUT' && q.fields === 'userLock' && j.nccCampaignId === m[1]) { c.userLock = j.userLock; return send(200, state(c, 'CAMPAIGN_PAUSED')); }
      return send(400, { title: 'Invalid fields' });
    }
    if (req.method === 'GET' && path === '/ncc/adgroups') return send(200, [...groups.values()].filter((g) => g.nccCampaignId === q.nccCampaignId));
    if (req.method === 'POST' && path === '/ncc/adgroups') { const g = state({ nccAdgroupId: `grp-${++seq}`, ...j }, 'GROUP_PAUSED'); groups.set(g.nccAdgroupId, g); return send(200, g); }
    if (req.method === 'GET' && (m = path.match(/^\/ncc\/adgroups\/([\w-]+)$/))) return groups.has(m[1]) ? send(200, groups.get(m[1])) : send(404, { title: 'Not found', code: 1002 });
    if (req.method === 'POST' && path === '/ncc/keywords') {
      const list = kws.get(q.nccAdgroupId) ?? [];
      for (const k of j) list.push({ nccKeywordId: `nkw-${++seq}`, nccAdgroupId: q.nccAdgroupId, keyword: k.keyword, bidAmt: k.bidAmt, useGroupBidAmt: k.useGroupBidAmt, userLock: k.userLock });
      kws.set(q.nccAdgroupId, list); return send(200, j.map((k) => ({ keyword: k.keyword })));
    }
    if (req.method === 'GET' && path === '/ncc/keywords') return send(200, kws.get(q.nccAdgroupId) ?? []);
    if (req.method === 'POST' && path === '/ncc/ads') { const a = { nccAdId: `nad-${++seq}`, nccAdgroupId: j.nccAdgroupId, type: j.type, ad: j.ad, userLock: j.userLock, inspectStatus: 'APPROVED' }; ads.set(j.nccAdgroupId, [...(ads.get(j.nccAdgroupId) ?? []), a]); return send(200, a); }
    if (req.method === 'GET' && path === '/ncc/ads') return send(200, ads.get(q.nccAdgroupId) ?? []);
    send(404, { title: 'nope' }); // 타겟·잔액 등 이 시험에서 안 쓰는 읽기 — 서버는 '읽지 못함'으로 넘어감
  }).listen(PORT);
  await resetDb();
  srv = await startServer({ ADS_TEST_BASE: `http://localhost:${PORT}` });
  sql = testDb(); ctx = await bootstrap();
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

/** 다른 회사 대표(가입 절차 없이 바로) — 쿠키로 부름 */
async function person(tenant, email, name) {
  const [u] = await sql`insert into users (email, name, role, status, tenant) values (${email}, ${name}, 'owner', 'active', ${tenant}) returning id`;
  const token = randomBytes(32).toString('base64url');
  await sql`insert into sessions (id, user_id, client, expires_at) values (${createHash('sha256').update(token).digest('hex')}, ${u.id}, 'web', now() + interval '1 day')`;
  return { id: u.id, get: async (path) => { const r = await fetch(`${BASE}${path}`, { headers: { cookie: `wos_session=${token}`, origin: BASE }, redirect: 'manual' }); const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; } return { status: r.status, body: json }; } };
}
const plan = (accountId, over = {}) => ({ accountId, name: '가을 회원 모집', dailyBudget: 10000, bidAmt: 300, channelId: 'bsn-1', keywords: ['동네 헬스장', 'PT 가격'],
  ads: [{ headline: '가을 PT 상담', description: '첫 상담 무료, 가까운 헬스장에서 시작하세요', url: 'https://example.com' }], ...over });
const act = (id, body) => ctx.owner.ok('POST', `/api/marketing/ad-ops/plans/${id}/action`, body);
const card = async (id) => (await ctx.owner.ok('GET', '/api/marketing/ad-ops')).plans.find((x) => x.id === id);
/** 매일 성과 읽기와 같은 길(설정 기록이 쌓임) — 읽기가 실패하면 이유와 함께 멈춤 */
const sync = async () => { const r = await ctx.owner.ok('POST', '/api/marketing/ads/sync', {}); assert.equal(r.results[0]?.error, undefined, JSON.stringify(r.results)); return r.results[0]; };
const readItem = async (id, key) => (await act(id, { action: 'readback' })).readBack.items.find((x) => x.key === key);

test("만들고 켠 세팅안: 광고 그룹이 꺼져 있으면 delivery.blocks 에 이유 · [다시 읽기]에 '광고그룹 켜짐·꺼짐' · 다른 회사 기록과 안 섞임 · 읽기만", async () => {
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  const acc = await ctx.owner.ok('POST', '/api/marketing/ads/accounts', { label: '본점', customerId: '2468013', apiKey: 'naver-license-dlv', secretKey: 'naver-secret-key-dlv' });
  await ctx.owner.ok('PUT', '/api/marketing/ad-ops/cap', { monthlyCap: 300000 });
  const p = await ctx.owner.ok('POST', '/api/marketing/ad-ops/plans', plan(acc.id));
  assert.equal((await card(p.id)).delivery, null, '네이버 캠페인을 아직 안 만듦');

  // [승인하고 시작] = 캠페인·광고 그룹 모두 꺼진 상태 → [켜기]는 캠페인만 켬(광고 그룹은 꺼진 채)
  const ok = await ctx.owner.ok('POST', `/api/marketing/ad-ops/plans/${p.id}/approve`, {});
  const cid = ok.external.campaignId, gid = ok.external.adgroupId;
  assert.deepEqual([camps.get(cid).userLock, groups.get(gid).userLock], [true, true]);
  const g0 = await readItem(p.id, 'groupLock');
  assert.deepEqual([g0.label, g0.plan, g0.naver, g0.ok], ['광고그룹 켜짐·꺼짐', '꺼짐', '꺼짐', true], '켜기 전에는 둘 다 꺼짐 = 같음');
  await act(p.id, { action: 'enable' });
  assert.deepEqual([camps.get(cid).userLock, groups.get(gid).userLock], [false, true], '켜기는 캠페인만');
  const c0 = await card(p.id);
  assert.deepEqual([c0.status, c0.delivery], ['active', null], '설정 기록에 이 캠페인이 아직 없음');

  // 성과 읽기 → 설정 기록(캠페인 1 · 광고 그룹 1 · 키워드 2) → 화면 자료. 화면 자료를 만들 때는 네이버를 부르지 않음
  assert.equal((await sync()).settings, 4);
  calls = [];
  const c1 = await card(p.id);
  assert.deepEqual(calls, [], '화면 자료는 기록만 읽음');
  assert.deepEqual(c1.delivery, { day: today, campaign: { on: true, status: 'ELIGIBLE', statusReason: 'ELIGIBLE' },
    groups: [{ id: gid, name: ok.external.adgroupName, on: false, status: 'PAUSED', statusReason: 'GROUP_PAUSED', bidAmt: 300, keywords: { total: 2, on: 2, off: 0 } }], blocks: [ALL_OFF] });

  // [네이버 반영 값 다시 읽기]: 캠페인은 같음, 광고그룹은 세팅안 '켜짐' ↔ 네이버 '꺼짐' = 다름 · 네이버 상태는 덧붙임 · 네이버에 쓰는 요청 없음
  calls = [];
  const rb = (await act(p.id, { action: 'readback' })).readBack.items;
  assert.deepEqual(rb.find((x) => x.key === 'groupLock'), { key: 'groupLock', label: '광고그룹 켜짐·꺼짐', plan: '켜짐', naver: '꺼짐', ok: false, note: '광고 그룹이 꺼져 있으면 캠페인이 켜져 있어도 광고가 나가지 않습니다 · 네이버 상태 PAUSED · GROUP_PAUSED' });
  assert.equal(rb.find((x) => x.key === 'lock').ok, true);
  assert.ok(rb.findIndex((x) => x.key === 'groupLock') > rb.findIndex((x) => x.key === 'groupName'), '광고그룹 항목들 사이에');
  assert.deepEqual(calls.filter((c) => c.method !== 'GET'), [], '읽기만');

  // 다른 회사: 같은 캠페인 id 의 세팅안이 있어도 우리 기록은 안 보임 · 그 회사 기록이 생겨도 우리 값에 안 섞임
  await sql`insert into tenants (id, name, spaces) values ('t_dlv', '남의 회사', array['work', 'marketing']) on conflict (id) do update set spaces = excluded.spaces`;
  const other = await person('t_dlv', 'boss@other-dlv.test', '남대표');
  const [oAcc] = await sql`insert into mkt_ad_accounts (tenant, provider, external_id, label) values ('t_dlv', 'naver', '2468013', '남의 계정') returning id`;
  const [oPlan] = await sql`insert into mkt_ad_plans (tenant, account_id, provider, kind, name, plan, status, external) values ('t_dlv', ${oAcc.id}, 'naver', 'imported', '남의 캠페인',
    ${sql.json({ dailyBudget: 5000, bidAmt: 0, channelId: '', keywords: [], ads: [] })}, 'active', ${sql.json({ imported: true, campaignId: cid, campaignName: '남의 캠페인', campaignTp: 'WEB_SITE', useDailyBudget: true, adgroups: [{ id: gid, name: '남의 그룹', bidAmt: 900, paused: false }] })}) returning id`;
  const oCard = async () => { const r = await other.get('/api/marketing/ad-ops'); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.plans.find((x) => x.id === oPlan.id); };
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/ad-ops')).plans.some((x) => x.id === oPlan.id), false);
  assert.equal((await oCard()).delivery, null, '다른 회사에는 우리 설정 기록이 안 보임');
  const oRow = (level, key, vals, o = {}) => sql`insert into mkt_ad_setting_log (tenant, day, account_id, level, key, campaign_id, adgroup_id, adgroup_name, item_name, vals, changed_by)
    values ('t_dlv', (now() at time zone 'Asia/Seoul')::date + 1, ${oAcc.id}, ${level}, ${key}, ${cid}, ${o.gid ?? ''}, ${o.gname ?? ''}, ${o.item ?? ''}, ${sql.json(vals)}, 'first')`;
  await oRow('campaign', cid, { on: true, status: 'ELIGIBLE', statusReason: 'ELIGIBLE', campaignTp: 'WEB_SITE', dailyBudget: 5000 });
  await oRow('adgroup', gid, { on: true, status: 'ELIGIBLE', statusReason: 'ELIGIBLE', bidAmt: 900 }, { gid, gname: '남의 그룹' });
  await oRow('keyword', 'nkw-other', { on: true, status: 'ELIGIBLE', bidAmt: 900 }, { gid, gname: '남의 그룹', item: '남의 키워드' });
  const o1 = (await oCard()).delivery;
  assert.deepEqual([o1.groups.map((g) => [g.id, g.name, g.on, g.bidAmt, g.keywords]), o1.blocks], [[[gid, '남의 그룹', true, 900, { total: 1, on: 1, off: 0 }]], []], '그 회사는 자기 기록만');
  assert.ok(o1.day > today, `계정의 마지막 읽은 날이 없으면 가장 최근 줄의 날 ${o1.day}`);
  assert.deepEqual((await card(p.id)).delivery, c1.delivery, '다른 회사의 더 새 기록(켜짐)이 우리 값에 안 섞임');

  // 네이버 화면에서 광고 그룹을 켠 뒤 다음 성과 읽기 → 이유 사라짐 · 다시 읽기도 같음
  state(Object.assign(groups.get(gid), { userLock: false }), 'GROUP_PAUSED');
  assert.equal((await sync()).settings, 1, '바뀐 광고 그룹 줄만 새로');
  const c2 = (await card(p.id)).delivery;
  assert.deepEqual([c2.groups[0].on, c2.groups[0].status, c2.blocks], [true, 'ELIGIBLE', []]);
  const g2 = await readItem(p.id, 'groupLock');
  assert.deepEqual([g2.plan, g2.naver, g2.ok, g2.note], ['켜짐', '켜짐', true, '네이버 상태 ELIGIBLE']);
  // 키워드를 모두 끔 → 켜진 키워드가 없는 광고 그룹
  for (const k of kws.get(gid)) k.userLock = true;
  await sync();
  const c3 = (await card(p.id)).delivery;
  assert.deepEqual([c3.groups[0].keywords, c3.blocks], [{ total: 2, on: 0, off: 2 }, [KW_OFF]]);
  // 워크인에서 [끄기] → 켜짐이 아니므로 이유는 비움(캠페인 꺼짐은 값으로만)
  await act(p.id, { action: 'pause' });
  const c4 = await card(p.id);
  assert.deepEqual([c4.status, c4.delivery.campaign.on, c4.delivery.blocks], ['paused', false, []]);
});
