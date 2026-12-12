// #1181-2(대표 11/26 '승인함 4건이 아니라 3건으로 보였다'): 기타(광고 문구)는 '글 시안'으로 바로 [승인] · 수정 요청 칸의 사진 필요 글은
// 승인함 위쪽 '사진 필요 n건' 줄과 묶음으로 함께 보임(머리줄 '승인할 시안 1건 사진 필요 1건')
import assert from 'node:assert/strict';

export async function mktText1181({ owner, ctx, sql, BASE, SHOTS }) {
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  const brand = (await ctx.owner.ok('POST', '/api/marketing/brands', { name: 'E2E 글시안 브랜드' })).id;
  const ad = await ctx.owner.ok('POST', '/api/marketing/contents', { title: 'E2E 파워링크 문구', channel: 'other', mode: 'ad', brandId: brand, body: '사무실 일정, 한 화면에서.\n14일 무료 체험.', mediaIds: [] });
  const blog = await ctx.owner.ok('POST', '/api/marketing/contents', { title: 'E2E 사진 없는 블로그', channel: 'blog', brandId: brand, body: '■ 소제목\n본문 첫 줄입니다.', mediaIds: [] });
  assert.equal((await sql`select status from mkt_contents where id = ${blog.id}`)[0].status, 'changes');

  await owner.setViewportSize({ width: 1366, height: 1100 });
  await owner.goto(`${BASE}/s/marketing/approvals`);
  await owner.getByTestId('mkt-approvable-count').waitFor();
  const tabs = owner.getByTestId('mkt-brand-tabs');
  if (await tabs.waitFor({ timeout: 5000 }).then(() => true, () => false)) await tabs.getByRole('button', { name: /^E2E 글시안 브랜드/ }).click();
  const head = owner.getByTestId('mkt-approvable-count');
  await owner.waitForFunction(() => /사진 필요 1건/.test(document.querySelector('[data-testid="mkt-approvable-count"]')?.textContent ?? ''), null, { timeout: 15000 });
  assert.match(await head.innerText(), /승인할 시안 1건[\s\S]*사진 필요 1건/, '머리줄에 사진 필요 수도 함께');
  const need = owner.getByTestId('mkt-photo-need');
  assert.match(await need.locator(':scope > summary').innerText(), /사진 필요 1건/);
  const row = need.getByTestId('mkt-photo-need-row').filter({ hasText: 'E2E 사진 없는 블로그' });
  assert.match(await row.innerText(), /블로그는 표지 1장 \+ 본문 사진 1장 이상 필요/);
  const card = owner.getByTestId('approval-card').filter({ hasText: 'E2E 파워링크 문구' });
  assert.match(await card.getByTestId('approval-no-media').innerText(), /글 시안[\s\S]*글만으로 승인할 수 있습니다/);
  assert.equal(await card.getByTestId('approval-no-media').getAttribute('data-blocked'), null, '막힘 아님');
  await owner.screenshot({ path: `${SHOTS}/1181-approvals-text-photo.png`, fullPage: false });
  await card.getByTestId('card-approve').click();
  for (let i = 0; i < 40; i++) { if ((await sql`select status from mkt_contents where id = ${ad.id}`)[0].status === 'approved') break; await owner.waitForTimeout(250); }
  assert.equal((await sql`select status from mkt_contents where id = ${ad.id}`)[0].status, 'approved', '글 시안 승인');

  // #243(데스크톱 12/08): 사진 필요(수정 요청) 글도 상세 창에서 [지금 만들기] → 서버가 그린 시안이면 [다시 그리기]
  const row2 = owner.getByTestId('mkt-photo-need-row').filter({ hasText: 'E2E 사진 없는 블로그' });
  assert.match(await row2.getByTestId('mkt-photo-need-open').innerText(), /다시 그리기·사진 붙이기/);
  await row2.getByTestId('mkt-photo-need-open').click();
  const note = owner.getByTestId('mkt-detail-photo-need');
  await note.waitFor();
  assert.match(await note.innerText(), /사진 필요: [\s\S]*\[다시 그리기\]·\[지금 만들기\][\s\S]*\[수정본 올리기\]/);
  assert.equal(await owner.getByTestId('mkt-detail-redraw').count(), 0, '시안이 없으면 [다시 그리기]는 없음');
  await owner.getByTestId('mkt-detail-draw').click();
  for (let i = 0; i < 120; i++) { if ((await sql`select current_version from mkt_contents where id = ${blog.id}`)[0].current_version > 1) break; await owner.waitForTimeout(250); }
  const [after] = await sql`select c.status, c.current_version, c.quality->'visual'->>'by' as by, c.quality->'visual'->>'fileId' as file, v.media_ids from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version where c.id = ${blog.id}`;
  assert.ok(after.current_version > 1, '서버가 시안을 그려 새 버전'); assert.equal(after.by, 'server'); assert.equal(String(after.media_ids[0]), after.file);
  await owner.getByTestId('mkt-detail-redraw').waitFor();
  assert.match(await owner.getByTestId('mkt-detail-redraw').innerText(), /다시 그리기/);
  assert.equal(await owner.getByTestId('mkt-detail-draw').count(), 0);
  await owner.screenshot({ path: `${SHOTS}/243-detail-redraw.png`, fullPage: false });

  // #245 (가)(데스크톱 12/08: '빈 사진 칸 0칸'과 '카드뉴스 3~5장 필요'가 서로 다른 말 — 카드는 2장뿐): 장 수가 모자란 피드는 '지금 n장 — m장 더 필요' 한 말
  const two = [String(after.media_ids[0]), String(after.media_ids[0])];
  const [{ tenant, created_by: by }] = await sql`select tenant, created_by from mkt_contents where id = ${blog.id}`;
  const [feed] = await sql`insert into mkt_contents (tenant, title, channel, kind, scheduled_at, status, current_version, created_by, brand_id, quality)
    values (${tenant}, 'E2E 두 장 피드', 'instagram', 'feed', now() + interval '3 days', 'changes', 1, ${by}, ${brand}, ${sql.json({ passed: false, issues: ['피드는 카드뉴스 3~5장(표지 포함)이 붙어야 승인 요청됩니다'] })}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${feed.id}, 1, ${'E2E 두 장 피드\n본문입니다.'}, ${two}, 'E2E', ${by})`;
  await owner.goto(`${BASE}/s/marketing/approvals`);
  await owner.getByTestId('mkt-approvable-count').waitFor();
  if (await owner.getByTestId('mkt-brand-tabs').waitFor({ timeout: 5000 }).then(() => true, () => false)) await owner.getByTestId('mkt-brand-tabs').getByRole('button', { name: /^E2E 글시안 브랜드/ }).click();
  const fr = owner.getByTestId('mkt-photo-need-row').filter({ hasText: 'E2E 두 장 피드' });
  await fr.waitFor();
  assert.match(await fr.innerText(), /카드뉴스 지금 2장 — 1장 더 필요\(표지 포함 3~5장\)/);
  await fr.getByTestId('mkt-photo-need-open').click();
  await owner.getByTestId('mkt-detail-photo-need').waitFor();
  assert.match(await owner.getByTestId('mkt-detail-photo-need').innerText(), /사진 필요: 카드뉴스 지금 2장 — 1장 더 필요/);
  assert.match(await owner.getByTestId('mkt-quality').innerText(), /카드뉴스 3~5장\(표지 포함\)이 붙어야 승인 요청됩니다 — 지금 2장, 1장 더 필요/, '위쪽 검사 줄도 같은 말');
  await owner.screenshot({ path: `${SHOTS}/245-feed-pages-short.png`, fullPage: false });
}
