// D-56(대표 12/09 승인 '14일 체험 회사당 시안 3건까지 무료, 그 뒤는 요금제'): 마케팅 요금제가 아직 없는 체험 중 고객 회사
// ① 시작 카드·홈에 '체험 무료 시안' 남은 수(3건) · 요금제가 있거나 체험이 끝났거나 우리 회사(내부)면 없음
// ② 사진 생성 한도(budgetFor): 요금제 미정이면 0 이던 것을, 체험 중이면 글 3건까지 무료(크레딧 원장 0크레딧 'trial_free' 줄로 셈) · 한 건당 80크레딧까지
//    같은 글은 다시 세지 않음 · 4번째 글은 0 + '체험 기간 무료 시안 3건을 다 썼습니다' · 동시에 눌러도 3건을 넘지 않음
// ③ 사람이 누른 제작 뒤 빈 칸 채우기(photo_gen 꺼짐)도 무료가 남았거나 이미 무료 시안인 글만
// 실제 사진 생성·과금은 부르지 않음(서버 함수 직접 시험) — 실제 시안 품질·원가는 운영(데스크톱 시험 회사)에서
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jitiF from 'jiti';
import { Client, DB_URL, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx, T, M, P, D;
before(async () => {
  await resetDb();
  srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1', SPACES_SELF_SERVE: '0' }); sql = testDb(); ctx = await bootstrap();
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  const c = new Client('ceo@d56-trial.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@d56-trial.test', password: 'signup-pass-1234', name: '대표', mode: 'team', company: '체험상사', industry: 'IT·소프트웨어', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  const me = await c.ok('GET', '/api/auth/me');
  T = { c, tenant: me.user.tenant, user: me.user.id };
  await sql`update tenants set signup_status = 'approved' where id = ${T.tenant}`;
  await sql`update tenant_subscriptions set status = 'trial', trial_ends_at = now() + interval '14 days' where tenant = ${T.tenant}`;
  // 운영자 '체험 시안 3건만(요금제는 체험 뒤)'으로 마케팅 열기 — 요금제 없이 열림(기본 베이직 자동 지정 안 함)
  assert.equal((await ctx.owner.ok('GET', `/api/platform/tenants/${T.tenant}/detail`)).spaceBilling.trial, true);
  const o = await ctx.owner.ok('PUT', `/api/platform/tenants/${T.tenant}/spaces`, { spaces: ['marketing'], mktPlan: 'trial' });
  assert.equal(o.mktPlan, null);
  assert.equal((await ctx.owner.ok('GET', `/api/platform/tenants/${T.tenant}/detail`)).spaceBilling.mktPlanCode, null);
  assert.equal((await sql`select detail from audit_logs where action = 'platform.tenant_spaces' order by created_at desc limit 1`)[0].detail.mktPlan, 'trial');
  assert.equal((await ctx.owner.req('PUT', `/api/platform/tenants/default/spaces`, { spaces: ['sales', 'marketing'], mktPlan: 'trial' })).status, 400, '우리 회사는 체험 열기 없음');
  await sql`update mkt_settings set plan_code = null, monthly_credits = null where tenant = ${T.tenant}`; // 크레딧 없는 새 고객사(행이 있으면)
  process.env.DATABASE_URL = DB_URL;
  const jiti = jitiF(`${process.cwd()}/x.js`, { alias: { '@': `${process.cwd()}/src` }, esmResolve: true });
  M = jiti('./src/lib/mktAuto.ts'); P = jiti('./src/lib/mktPhotoGen.ts'); D = jiti('./src/lib/db.ts');
});
after(async () => { srv?.proc.kill(); await sql?.end(); await D?.db().end().catch(() => {}); });

let brand;
async function content(title) {
  brand ??= (await sql`insert into mkt_brands (tenant, name) values (${T.tenant}, '체험 브랜드') returning id`)[0].id;
  const [x] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, scheduled_at, status, current_version, created_by, kind, auto, is_test, cross_channels, mode)
    values (${T.tenant}, ${brand}, ${title}, 'instagram', now() + interval '3 days', 'pending', 1, ${T.user}, 'feed', false, false, ${[]}, 'content') returning id`;
  return x.id;
}
const marks = async () => (await sql`select count(*)::int n from mkt_credit_ledger where tenant = ${T.tenant} and kind = 'adjust' and note = 'trial_free'`)[0].n;

test('① 시작 카드·홈에 체험 무료 시안 3건', async () => {
  const s = await T.c.ok('GET', '/api/marketing/start');
  assert.equal(s.show, true);
  assert.deepEqual(s.trial, { total: 3, used: 0, left: 3 });
  assert.deepEqual((await T.c.ok('GET', '/api/marketing/home')).start.trial, { total: 3, used: 0, left: 3 });
  // 우리 회사(내부)는 체험 무료가 없음
  assert.equal(await M.trialFreeOf('default'), null);
});

test('② 사진 생성 한도: 글 3건까지 무료 · 한 건 80크레딧 · 4번째는 0 + 다 썼다는 말', async () => {
  const [a, b, c, d] = [await content('첫 시안'), await content('둘째 시안'), await content('셋째 시안'), await content('넷째 시안')];
  assert.equal(await P.budgetFor(T.tenant, 6.5, 4), 0, '글이 없는 생성(자료실 다시 만들기 등)은 그대로 0');
  assert.equal(await P.budgetFor(T.tenant, 6.5, 4, a), 4);
  assert.equal(await P.budgetFor(T.tenant, 6.5, 2, a), 2, '같은 글은 다시 세지 않음');
  assert.equal(await marks(), 1);
  const [row] = await sql`select credits::float8 cr, title from mkt_credit_ledger where tenant = ${T.tenant} and note = 'trial_free'`;
  assert.equal(row.cr, 0); assert.match(row.title, /^체험 시안 무료 1\/3 — 첫 시안/);
  // 한 건당 80크레딧: 이미 75 를 쓴 글은 6.5 짜리 한 장도 못 만듦
  await sql`insert into mkt_credit_ledger (tenant, content_id, version, kind, credits, note) values (${T.tenant}, ${a}, 1, 'generate_image', 75, '시험')`;
  assert.equal(await P.budgetFor(T.tenant, 6.5, 1, a), 0);
  assert.equal(await M.undecidedWhy(T.tenant, a), M.TRIAL_CAP_GEN);
  assert.ok(await P.budgetFor(T.tenant, 6.5, 1, b) > 0);
  assert.ok(await P.budgetFor(T.tenant, 6.5, 1, c) > 0);
  assert.deepEqual(await M.trialFreeOf(T.tenant), { total: 3, used: 3, left: 0 });
  assert.equal(await P.budgetFor(T.tenant, 6.5, 1, d), 0, '4번째 글');
  assert.equal(await marks(), 3);
  assert.equal(await M.undecidedWhy(T.tenant, d), M.TRIAL_USED_GEN);
  assert.match(M.TRIAL_USED_GEN, /무료 시안 3건을 다 썼습니다/);
  // ③ 사람이 누른 제작 뒤 채우기(photo_gen 꺼짐): 이미 무료 시안인 글만
  assert.equal(await M.trialFreeMayFill(T.tenant, b), true);
  assert.equal(await M.trialFreeMayFill(T.tenant, d), false);
  // 지워도 다시 늘지 않음
  await sql`delete from mkt_contents where id = ${c}`;
  assert.deepEqual(await M.trialFreeOf(T.tenant), { total: 3, used: 3, left: 0 });
  const s = await T.c.ok('GET', '/api/marketing/home');
  assert.equal(s.start.show, false, '브랜드가 생겨 시작 화면은 끝');
});

test('동시에 눌러도 3건을 넘지 않음 · 체험 끝·요금제가 생기면 무료 없음(전처럼 0)', async () => {
  await sql`delete from mkt_credit_ledger where tenant = ${T.tenant}`;
  const ids = []; for (let i = 0; i < 6; i++) ids.push(await content(`동시 ${i}`));
  const got = await Promise.all(ids.map((id) => M.trialFreeClaim(T.tenant, id)));
  assert.equal(got.filter((x) => x !== null).length, 3);
  assert.equal(await marks(), 3);
  // 체험이 끝나면
  await sql`update tenant_subscriptions set trial_ends_at = now() - interval '1 hour' where tenant = ${T.tenant}`;
  assert.equal(await M.trialFreeOf(T.tenant), null);
  assert.equal(await P.budgetFor(T.tenant, 6.5, 1, ids.find((_, k) => got[k] !== null)), 0, '무료 시안이었던 글도 체험이 끝나면 0');
  assert.equal(await M.undecidedWhy(T.tenant, ids[0]), M.UNDECIDED_GEN);
  // 다시 체험 중 + 요금제가 생기면 → 요금제 한도(무료 셈 안 함)
  await sql`update tenant_subscriptions set trial_ends_at = now() + interval '3 days' where tenant = ${T.tenant}`;
  await sql`insert into mkt_settings (tenant, plan_code) values (${T.tenant}, 'basic') on conflict (tenant) do update set plan_code = 'basic'`; // 체험으로 연 회사는 설정 줄이 없을 수 있음
  assert.equal(await M.trialFreeOf(T.tenant), null);
  assert.equal(await M.trialFreeClaim(T.tenant, ids[5]), null);
  assert.equal(await marks(), 3);
});
