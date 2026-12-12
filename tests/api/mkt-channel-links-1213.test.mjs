// 대표 12/13 게시 채널 켜기·끄기 + 고객 회사가 직접 연동(구조 시험 — 실제 플랫폼 연동 아님):
// 상태 뱃지(자동 게시 / 게시 도우미 / 플랫폼 준비 중) · 게시 도우미 채널 브랜드별 주소(정리·잘못된 주소 400·플레이스 번호) ·
// 다른 회사 브랜드 404·다른 회사 주소 안 보임 · [게시 확인] 주소가 저장한 채널 글이 아니면 400 · 끈 채널은 자동 제작 칸을 만들지 않음 ·
// 플랫폼 준비 상태 표는 슈퍼관리자만
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, brand;
before(async () => {
  await resetDb();
  srv = await startServer({}); // META/THREADS/YT 앱 값 없음 = 플랫폼 준비 중
  sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  await ctx.owner.ok('PUT', '/api/admin/spaces/members', { userId: ctx.staffA.id, spaces: ['marketing'] });
  brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '다짐' })).id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const chOf = (d, key) => d.channels.find((c) => c.key === key);
// 블로그 승인은 사진 2장이 필요 — 이 시험은 [게시 확인] 주소 검사만 보므로 승인 상태를 바로 만든다
const approve = (id) => sql`update mkt_contents set status = 'approved', approved_version = current_version where id = ${id}`;

test('상태 뱃지 3가지 · 꺼짐/켜짐 · 플랫폼 준비 표는 슈퍼관리자만', async () => {
  await sql`update users set platform_admin = false where id = ${ctx.ownerId}`; // 고객 회사 관리자로
  let d = await ctx.owner.ok('GET', '/api/marketing/publish/channels');
  assert.equal(chOf(d, 'naver_blog').badge, 'helper', '블로그 = 게시 도우미(사람이 올림)');
  assert.equal(chOf(d, 'instagram').badge, 'pending', '앱 값 없음 = 플랫폼 준비 중');
  assert.match(chOf(d, 'instagram').hint, /게시 도우미/);
  assert.ok(!d.tech, '일반 관리자에겐 플랫폼 준비 상태가 안 보임');
  assert.ok(Array.isArray(d.links));
  // 준비 중 채널도 켜면 도우미로 운영 — 켜고 끌 수 있음
  await ctx.owner.ok('PUT', '/api/marketing/publish/channels', { channel: 'threads', enabled: false });
  assert.equal(chOf(await ctx.owner.ok('GET', '/api/marketing/publish/channels'), 'threads').enabled, false);
  await ctx.owner.ok('PUT', '/api/marketing/publish/channels', { channel: 'threads', enabled: true });
  assert.equal(chOf(await ctx.owner.ok('GET', '/api/marketing/publish/channels'), 'threads').enabled, true);
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  d = await ctx.owner.ok('GET', '/api/marketing/publish/channels');
  const ig = d.tech.platform.find((r) => r.key === 'meta');
  assert.ok(ig, '슈퍼관리자: 채널별 준비 상태');
  assert.deepEqual(ig.env.slice(0, 2).map((e) => [e.name, e.set]), [['META_APP_ID', false], ['META_APP_SECRET', false]], '값은 없이 있음/없음만');
  assert.ok(ig.env.every((e) => Object.keys(e).join() === 'name,set'), '환경 값 자체는 보내지 않음');
  assert.match(ig.callback, /^https?:\/\//);
});

test('브랜드별 주소: 정리·잘못된 주소 400·플레이스 번호·지우기 · 직원 403 · 다른 회사 404/안 보임', async () => {
  const put = (b) => ctx.owner.req('PUT', '/api/marketing/publish/links', b);
  let r = await put({ brandId: brand, channel: 'naver_blog', url: 'blog.naver.com/dagym_main/' });
  assert.equal(r.status, 200); assert.equal(r.body.url, 'https://blog.naver.com/dagym_main');
  r = await put({ brandId: brand, channel: 'naver_blog', url: 'https://www.instagram.com/dagym' });
  assert.equal(r.status, 400); assert.match(JSON.stringify(r.body), /네이버 블로그 주소가 아닙니다/);
  r = await put({ brandId: brand, channel: 'kakao_channel', url: 'https://pf.kakao.com/abc' });
  assert.equal(r.status, 400, '카카오 채널은 _로 시작하는 주소');
  assert.equal((await put({ brandId: brand, channel: 'kakao_channel', url: 'https://pf.kakao.com/_xAbC' })).body.url, 'https://pf.kakao.com/_xAbC');
  assert.equal((await put({ brandId: brand, channel: 'naver_place', url: '1234567' })).body.url, 'https://m.place.naver.com/place/1234567', '업체 번호만 넣어도 주소로');
  assert.equal((await ctx.staffA.client.req('PUT', '/api/marketing/publish/links', { brandId: brand, channel: 'naver_place', url: '7654321' })).status, 403, '직원은 못 바꿈');
  let l = (await ctx.staffA.client.ok('GET', '/api/marketing/publish/links')).links;
  assert.equal(l.length, 3, '직원도 주소는 볼 수 있음(게시 도우미 [내 채널 열기])');
  // 다른 회사
  await sql`insert into tenants (id, name) values ('cl-other', '다른회사') on conflict (id) do nothing`;
  const [ob] = await sql`insert into mkt_brands (tenant, name) values ('cl-other', '남의 브랜드') returning id`;
  assert.equal((await put({ brandId: ob.id, channel: 'naver_blog', url: 'https://blog.naver.com/other' })).status, 404, '다른 회사 브랜드 404');
  await sql`insert into mkt_channel_links (brand_id, channel, tenant, url) values (${ob.id}, 'naver_blog', 'cl-other', 'https://blog.naver.com/other')`;
  l = (await ctx.owner.ok('GET', '/api/marketing/publish/links')).links;
  assert.ok(!l.some((x) => x.brandId === ob.id), '다른 회사 주소는 안 보임');
  assert.ok(!(await ctx.owner.ok('GET', '/api/marketing/publish/channels')).links.some((x) => x.brandId === ob.id));
  // 지우기
  await put({ brandId: brand, channel: 'kakao_channel', url: null });
  assert.equal((await ctx.owner.ok('GET', '/api/marketing/publish/links')).links.length, 2);
});

test('[게시 확인]: 저장한 블로그가 아닌 주소 400 · 맞는 주소는 게시됨', async () => {
  const c = await ctx.owner.ok('POST', '/api/marketing/contents', { title: '블로그 글', channel: 'blog', brandId: brand, body: '본문', mediaIds: [] });
  await approve(c.id);
  let r = await ctx.owner.req('POST', `/api/marketing/contents/${c.id}/publish`, { url: 'https://blog.naver.com/someone_else/223000000001' });
  assert.equal(r.status, 400); assert.match(JSON.stringify(r.body), /저장한 네이버 블로그/);
  r = await ctx.owner.req('POST', `/api/marketing/contents/${c.id}/publish`, { url: 'https://m.blog.naver.com/PostView.naver?blogId=dagym_main&logNo=223000000001' });
  assert.equal(r.status, 200, '모바일 주소(blogId=)도 같은 블로그로 인정');
  // 주소를 저장하지 않은 브랜드는 예전처럼 검사 없음
  const b2 = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '바디랩' })).id;
  const c2 = await ctx.owner.ok('POST', '/api/marketing/contents', { title: '블로그 글 2', channel: 'blog', brandId: b2, body: '본문', mediaIds: [] });
  await approve(c2.id);
  assert.equal((await ctx.owner.req('POST', `/api/marketing/contents/${c2.id}/publish`, { url: 'https://blog.naver.com/anyone/1' })).status, 200);
});

test('끈 채널은 자동 제작 칸을 만들지 않음 · 다시 켜면 만듦', async () => {
  await ctx.owner.ok('PUT', '/api/marketing/auto', { planCode: 'pro', quietStart: 0, quietEnd: 0, leadDays: 3 });
  await ctx.owner.ok('PUT', '/api/marketing/publish/channels', { channel: 'threads', enabled: false });
  const r = await ctx.owner.ok('POST', '/api/marketing/auto/rules', { brandId: brand, channel: 'threads', kind: 'feed', weekdays: [0, 1, 2, 3, 4, 5, 6], postTime: '23:00', topicHint: '채널 끔 시험' });
  const n = async () => Number((await sql`select count(*)::int as n from mkt_contents where rule_id = ${r.id}`)[0].n);
  assert.equal(await n(), 0, '끈 채널 = 칸 없음');
  await ctx.owner.ok('PUT', '/api/marketing/publish/channels', { channel: 'threads', enabled: true });
  await ctx.owner.ok('POST', '/api/marketing/auto/rules', { brandId: brand, channel: 'instagram', kind: 'feed', weekdays: [1], postTime: '23:00', topicHint: '다시 계획' }); // 칸 계획은 규칙 전체를 다시 봄
  assert.ok(await n() > 0, '다시 켜면 칸을 만듦');
});

test('로컬 12/13 구글 앱 심사: 처리방침에 Google·YouTube 사용자 데이터(받는 것·목적·삭제·Limited Use·약관 링크)', async () => {
  const html = await (await fetch(`http://localhost:${process.env.TEST_PORT ?? 3101}/privacy`)).text();
  for (const t of ['Google·YouTube 사용자 데이터', 'YouTube 채널 이름·채널 ID', 'Google Ads 광고 성과', '[끊기]', 'Limited Use', 'https://www.youtube.com/t/terms', 'https://policies.google.com/privacy', 'https://developers.google.com/terms/api-services-user-data-policy', '2026년 12월 13일 개정'])
    assert.ok(html.includes(t.replace('&', '&amp;')) || html.includes(t), t);
});
