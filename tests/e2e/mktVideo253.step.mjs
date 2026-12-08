// #253(데스크톱 12/08 '영상(쇼츠·릴스)은 [AI 다시 만들기]만'): 영상 상세 창 [새 화면 캡처로 장면 다시 채우기 · 0크레딧] · [장면 화면 고르기]
import assert from 'node:assert/strict';
import sharp from 'sharp';

export async function mktVideo253({ owner, ctx, sql, BASE, SHOTS }) {
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  const brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: 'E2E 영상 브랜드' })).id;
  const caps = [];
  for (const fill of ['#e8eef6', '#eef6e8']) {
    const data = await sharp({ create: { width: 540, height: 1100, channels: 3, background: fill } }).png().toBuffer();
    const lf = await ctx.owner.ok('POST', '/api/library', { fileName: `E2E 영상 브랜드 앱 화면 ${caps.length + 1}.png`, mimeType: 'image/png', size: data.length, folder: '마케팅/영상 화면 캡처/E2E 영상 브랜드', space: 'marketing' });
    await fetch(BASE + lf.upload.url, { method: 'PUT', headers: lf.upload.headers, body: data }); await ctx.owner.ok('POST', `/api/library/${lf.id}/complete`);
    caps.push(lf.id);
  }
  const title = '예약 확인, 아직 전화로 하세요?';
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, status, current_version, created_by, quality)
    values ('default', ${brand}, ${title}, 'youtube', 'shorts', 'changes', 1, ${ctx.ownerId}, ${sql.json({ script: [title, '예약이 들어오면 바로 알림이 옵니다', '담당자는 한 화면에서 확인만 합니다', '지금 문의하세요'] })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, created_by) values (${c.id}, 1, ${title}, ${[]}, ${ctx.ownerId})`;

  await owner.setViewportSize({ width: 1366, height: 1100 });
  await owner.goto(`${BASE}/s/marketing/approvals?c=${c.id}`);
  const refill = owner.getByTestId('mkt-video-refill');
  await refill.waitFor();
  assert.match(await refill.innerText(), /새 화면 캡처로 장면 다시 채우기 · 0크레딧/);
  await owner.getByTestId('mkt-video-screens').click();
  const list = owner.getByTestId('mkt-video-screen-list');
  await list.waitFor();
  const picks = list.getByTestId('mkt-video-screen-pick');
  assert.ok(await picks.count() >= 2);
  assert.match(await picks.first().innerText(), /이 브랜드/, '이 브랜드 화면 먼저');
  await picks.filter({ hasText: 'E2E 영상 브랜드 앱 화면 1' }).click(); // 먼저 올린 화면 하나만
  const go = owner.getByTestId('mkt-video-screens-go');
  assert.match(await go.innerText(), /고른 화면 1장으로 다시 만들기 · 0크레딧/);
  await owner.screenshot({ path: `${SHOTS}/253-video-screens.png`, fullPage: false });
  await go.click();
  let b;
  for (let i = 0; i < 120; i++) { [b] = await sql`select result from mkt_briefs where content_id = ${c.id} order by created_at desc limit 1`; if (b) break; await owner.waitForTimeout(250); }
  assert.ok(b, '영상 의뢰가 들어감');
  assert.deepEqual(b.result.reuse.screens, [caps[0]], '고른 화면');
  assert.equal(b.result.variants[0].scenes[1].screen.mediaId, caps[0], '가운데 첫 장면 = 고른 화면');
}
