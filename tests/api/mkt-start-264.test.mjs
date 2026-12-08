// #264-2 M1(대표 12/09 '새 고객은 참고 업체·자료 종류·원하는 방향 3가지로 시작'): 마케팅 시작 화면
// ① 브랜드가 있는 회사(다짐 같은 기존 회사)는 안 보임 · ② 브랜드 0개 + 관리자만 보임(직원은 안 보임·POST 403)
// ③ [시작] → 브랜드(회사 이름)·소개·말투·피드 틀·기본 규칙(첫 종류 화·금, 다음 종류 수) · 브랜드 미지정 연결 계정 배정 · 다시 [시작]은 400
// AI 채우기는 가짜 AI 서버 응답에 따라 filled/skipped — 실제 AI·시안 제작(크레딧)은 부르지 않음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, ensureTls, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql;
before(async () => {
  await resetDb(); await ensureTls(); srv = await startServer({}); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('#264-2 M1 마케팅 시작 3칸', async () => {
  // ① 브랜드가 있으면 안 보임(기존 회사 그대로)
  await sql`insert into mkt_brands (tenant, name) values ('default', '기존 브랜드') on conflict do nothing`;
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/start')).show, false);
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/home')).start.show, false);
  assert.equal((await ctx.owner.post('/api/marketing/start', { kinds: ['feed'], purpose: 'inquiry', line: '동네 운동 학원입니다' })).status, 400);
  // ② 브랜드 0개 → 관리자만
  await sql`delete from mkt_brands where tenant = 'default'`;
  const s0 = await ctx.owner.ok('GET', '/api/marketing/start');
  assert.equal(s0.show, true); assert.ok(typeof s0.brandName === 'string');
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/home')).start.show, true);
  assert.equal((await ctx.staffA.client.ok('GET', '/api/marketing/start')).show, false);
  assert.equal((await ctx.staffA.client.post('/api/marketing/start', { kinds: ['feed'], purpose: 'inquiry', line: '동네 운동 학원입니다' })).status, 403);
  // 입력 확인: 종류 0개·한 줄 없음·주소 모양 아님 → 400
  for (const bad of [{ kinds: [], purpose: 'inquiry', line: '동네 운동 학원입니다' }, { kinds: ['feed'], purpose: 'inquiry', line: '' },
    { kinds: ['feed'], purpose: 'inquiry', line: '동네 운동 학원입니다', refs: ['주소 아님 ㅎㅎ'] }]) {
    assert.equal((await ctx.owner.post('/api/marketing/start', bad)).status, 400, JSON.stringify(bad));
  }
  // 브랜드 미지정 연결 계정 하나(공용 아님) + 공용 계정 하나
  const [acc] = await sql`insert into mkt_publish_accounts (tenant, provider, external_id, label, status, created_by) values ('default', 'meta_ig', 'ig-1', '@test', 'active', ${ctx.ownerId}) returning id`;
  const [sh] = await sql`insert into mkt_publish_accounts (tenant, provider, external_id, label, status, created_by, shared) values ('default', 'meta_fb', 'fb-1', '공용 페이지', 'active', ${ctx.ownerId}, true) returning id`;
  // ③ 시작
  const r = await ctx.owner.ok('POST', '/api/marketing/start', { refs: ['@sample.studio', 'www.example.com'], kinds: ['feed', 'blog'], purpose: 'inquiry', tone: 'calm', line: '동네 운동 학원입니다. 체험 수업 문의를 늘리고 싶어요', brandName: '시작 브랜드' });
  assert.equal(r.brandName, '시작 브랜드'); assert.equal(r.rules, 2); assert.equal(r.linked, 1); assert.ok(['filled', 'skipped'].includes(r.ai));
  const [b] = await sql`select intro, tone, feed, voice from mkt_brands where id = ${r.brandId}`;
  assert.match(b.intro, /체험 수업/); assert.match(b.tone, /차분/);
  assert.ok(b.feed?.style && b.feed.templates.length > 0, '피드 틀이 비지 않음(시안이 초안에 묶이지 않게)');
  const rules = await sql`select channel, kind, weekdays, post_time, topic_hint, active from mkt_rules where brand_id = ${r.brandId} order by kind = 'feed' desc`;
  assert.deepEqual(rules.map((x) => [x.channel, x.kind, x.weekdays.map(Number), x.active]), [['instagram', 'feed', [2, 5], true], ['blog', 'blog', [3], true]]);
  assert.match(rules[0].topic_hint, /문의·예약 늘리기/);
  assert.equal((await sql`select brand_id from mkt_publish_accounts where id = ${acc.id}`)[0].brand_id, r.brandId);
  assert.equal((await sql`select brand_id from mkt_publish_accounts where id = ${sh.id}`)[0].brand_id, null, '공용 계정은 그대로');
  assert.equal((await sql`select count(*)::int n from audit_logs where action = 'mkt.start'`)[0].n, 1);
  // 시작 뒤에는 시작 카드는 안 보이고, 첫 시안 전까지 '다음 할 일'(next)이 남음 — 새로 고침·다시 로그인해도(M1c ③)
  const st1 = await ctx.owner.ok('GET', '/api/marketing/start');
  assert.equal(st1.show, false);
  assert.equal(st1.next?.brandId, r.brandId); assert.equal(st1.next.rules, 2); assert.deepEqual(st1.next.kinds, ['feed', 'blog']);
  assert.equal(st1.next.ai, r.ai, '시작 때 AI 결과를 같이 남김'); assert.equal(st1.next.drafts, 0); assert.equal(st1.next.videoPaused, true, '영상 자동 제작은 기본 멈춤');
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/home')).start.next?.brandId, r.brandId);
  assert.equal((await ctx.staffA.client.ok('GET', '/api/marketing/start')).next, undefined, '직원에게는 안 보임');
  // 게시 일정 칸(rule_id)은 drafts 로 세지 않음 · [첫 시안 만들기] 칸만 생김(아직 못 만듦) → 남고 drafts 1 · 만들어지면(current_version > 0) 사라짐 · 지운 시안(canceled)은 셈하지 않음
  const [c1] = await sql`insert into mkt_contents (tenant, brand_id, title, status, current_version) values ('default', ${r.brandId}, '시안 칸', 'draft', 0) returning id`;
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/start')).next?.drafts, 1);
  await sql`update mkt_contents set status = 'canceled' where id = ${c1.id}`;
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/start')).next?.drafts, 0);
  await sql`update mkt_contents set status = 'pending', current_version = 1 where id = ${c1.id}`;
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/start')).next, undefined, '첫 시안이 만들어지면 사라짐');
  // 다시 [시작]은 400
  assert.equal((await ctx.owner.post('/api/marketing/start', { kinds: ['feed'], purpose: 'inquiry', line: '동네 운동 학원입니다' })).status, 400);
});
