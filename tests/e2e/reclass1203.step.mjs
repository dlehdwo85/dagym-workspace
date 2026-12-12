// #166 대표 12/03 "러닝머신 청소 작업사진이 견적·제안서에 들어와 있다 — 자료실 전체 파일 정리 검수해서 다시 정리"
// 정리 필요 › [AI 로 다시 분류(미리보기)] → 비용 먼저 → 제안 만들기(파일은 그대로) → 바꾸기 전 → 후(폴더 바뀜·확신 60% 이상만 미리 고름)
// → [적용] → [한 번에 되돌리기] · 고르지 않은 것은 줄에 'AI 제안 → …' + [제안대로 옮기기] · 1366/390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function reclass1203({ owner, ctx, sql, BASE, FAKE, SHOTS }) {
  const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const organized = (folder, confidence) => ({ content: [{ type: 'text', text: JSON.stringify({ folder, tags: ['청소'], title: '', summary: '시험', confidence, security: 'internal' }) }], stop_reason: 'end_turn' });
  const PHOTO = { v: 1, caption: '직원이 러닝머신을 닦는 모습', scene: '헬스장', kind: 'photo', text: 'none' };
  const prev = { folder: '', title: '사진', tags: [], description: null };
  await sql`update library_files set needs_review = false, organize_preview = null where tenant = 'default'`;
  const ins = async (name) => (await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision,
      organized_by, organize_status, ai_confidence, needs_review, ai_prev)
    values ('default', 'work', '영업/견적·제안서', ${name.replace(/\.[^.]+$/, '')}, ${name}, 'image/jpeg', 1234, ${ctx.ownerId}, 'ready', 'upload', ${[]}, ${sql.json(PHOTO)},
      'ai', 'done', 0.4, true, ${sql.json(prev)}) returning id`)[0].id;
  const names = { [await ins('E2E_KakaoTalk_20241014_301.jpg')]: 'E2E_KakaoTalk_20241014_301', [await ins('E2E_KakaoTalk_20241014_302.jpg')]: 'E2E_KakaoTalk_20241014_302' };
  let good, low; // 다시 분류는 최근 파일부터 — 85% 답을 받은 쪽을 제안이 만들어진 뒤 DB 에서 고름
  const row = async (id) => (await sql`select folder, needs_review, organize_preview from library_files where id = ${id}`)[0];

  await owner.setViewportSize({ width: 1366, height: 900 });
  // 앞 시험(#179 조직 폴더)이 부서를 만들면 기본 뿌리가 맨 위 부서가 됨 — 이 시험 파일(팀 없음)이 있는 회사 공통 뿌리로 엶
  await owner.goto(BASE + '/library?root=company');
  await owner.getByTestId('library-review').click();
  await owner.getByTestId('library-review-bar').waitFor();
  // ① 비용 먼저
  await owner.getByTestId('library-reclass').click();
  const est = owner.getByTestId('reclass-estimate'); await est.waitFor();
  assert.match(await est.innerText(), /AI 제안이 없는 2개/);
  assert.match(await owner.getByTestId('reclass-cost').innerText(), /건당 약 \$[\d.]+\(약 [\d.,]+원\).*합계 약 \$[\d.]+\(약 [\d,]+원\)/);
  // ② 제안 만들기 — 파일은 옮기지 않음
  await ctl({ anthropicReset: true, anthropicQueue: [organized('운영/시설·이용 현황', 0.85), organized('운영/시설·이용 현황', 0.55)] });
  await owner.getByTestId('reclass-run').click();
  const pv = owner.getByTestId('organize-preview'); await pv.waitFor({ timeout: 60_000 });
  const conf = await sql`select id, (organize_preview->>'confidence')::float8 as c from library_files where id = any(${Object.keys(names)}::uuid[]) order by 2 desc`;
  assert.deepEqual(conf.map((x) => x.c), [0.85, 0.55], JSON.stringify(conf));
  [good, low] = conf.map((x) => x.id);
  assert.equal((await row(good)).folder, '영업/견적·제안서', '미리보기 동안 안 옮김');
  assert.equal((await row(low)).folder, '영업/견적·제안서');
  const rows = pv.getByTestId('organize-preview-row');
  assert.equal(await rows.count(), 2);
  assert.match(await pv.getByTestId('reclass-summary').innerText(), /전체 2개 · 폴더 바뀜 2개 · 고름 1개/);
  const r85 = rows.filter({ hasText: '확신 85%' }), r55 = rows.filter({ hasText: '확신 55%' });
  assert.match(await r85.innerText(), /영업\/견적·제안서 → 운영\/시설·이용 현황/, '바꾸기 전 → 후');
  assert.equal(await r85.getByRole('checkbox').isChecked(), true, '폴더 바뀜·확신 60% 이상 = 미리 고름');
  assert.equal(await r55.getByRole('checkbox').isChecked(), false, '확신 60% 미만 = 고르지 않음');
  for (const w of [1366, 390]) {
    await owner.setViewportSize({ width: w, height: w > 500 ? 900 : 844 });
    const ov = await findOverlaps(owner); assert.equal(ov.count, 0, `${w}px ${overlapText(ov)}`);
    await owner.screenshot({ path: `${SHOTS}/1203-reclass-preview-${w}.png` });
  }
  await owner.setViewportSize({ width: 1366, height: 900 });
  // ③ 고른 것만 적용 → 한 번에 되돌리기
  await owner.getByTestId('organize-apply').click();
  await owner.getByTestId('reclass-applied').waitFor();
  let g = await row(good);
  assert.equal(g.folder, '운영/시설·이용 현황'); assert.equal(g.needs_review, false);
  assert.equal((await row(low)).folder, '영업/견적·제안서', '고르지 않은 것은 그대로');
  await owner.getByTestId('reclass-undo').click();
  await owner.getByTestId('reclass-applied').waitFor({ state: 'detached' });
  g = await row(good);
  assert.equal(g.folder, '영업/견적·제안서', '되돌리면 다시 분류 전'); assert.equal(g.needs_review, true);
  // ④ 고르지 않은 것: 줄에 AI 제안 + [제안대로 옮기기]
  const line = owner.getByTestId('library-list').locator('li').filter({ hasText: names[low] });
  const sug = line.getByTestId('organize-suggest'); await sug.waitFor();
  assert.match(await sug.innerText(), /AI 제안 → 운영\/시설·이용 현황/);
  for (const w of [1366, 390]) {
    await owner.setViewportSize({ width: w, height: w > 500 ? 900 : 844 });
    await sug.scrollIntoViewIfNeeded();
    const ov = await findOverlaps(owner); assert.equal(ov.count, 0, `${w}px ${overlapText(ov)}`);
    await owner.screenshot({ path: `${SHOTS}/1203-reclass-suggest-${w}.png` });
  }
  await owner.setViewportSize({ width: 1366, height: 900 });
  await sug.getByTestId('organize-accept').click();
  for (let i = 0; i < 40 && (await row(low)).folder !== '운영/시설·이용 현황'; i++) await owner.waitForTimeout(250);
  const l = await row(low);
  assert.equal(l.folder, '운영/시설·이용 현황', '제안대로 옮김'); assert.equal(l.needs_review, false); assert.equal(l.organize_preview, null);
}
