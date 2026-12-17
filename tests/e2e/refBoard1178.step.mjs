// #1178 레퍼런스 보드 1단계(대표 11/29): 마케팅 › 레퍼런스 보드 — 올리기(참고용 확인) → [분석](가짜 AI) → 스타일 카드 → [이 스타일로 만들기] → 나란히(레퍼런스 | 우리 시안)
// → 칩(바탕 진하게) → 베끼기 검사 4줄 → [승인함에 올리기]. PC 1440 · 휴대폰 390 화면 겹침 0(대표 11/26 상시 규칙)
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { findOverlaps, overlapText } from './overlap.mjs';

const STYLE = { summary: '큰 제목 위 · 아래 사진', layouts: ['title'], textAmount: 'low', titleScale: 'large', mood: 'light', photoUse: 'none', photoSubject: '',
  decoration: ['밑줄'], tone: '질문형', visibleText: '이번 주 한정 등록 혜택 안내', brandNames: [], logo: false, faces: false };

export async function refBoard1178({ browser, ctx, sql, BASE, FAKE, SHOTS, login }) {
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  if (!(await sql`select 1 from mkt_brands where tenant = 'default' limit 1`).length) await ctx.owner.ok('POST', '/api/marketing/brands', { name: '참고 시험 브랜드' });
  // 왼쪽이 밝고 오른쪽이 어두운 그림(우리 시안과 지문이 멀게)
  const w = 480, h = 600; const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = Math.round(240 - 120 * (x / (w - 1))); px.fill(v, (y * w + x) * 3, (y * w + x) * 3 + 3); }
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'ref1178-')), 'reference.png');
  await sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toFile(file);

  const pc = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const p = await login(pc, 'ceo@dagym.test', 'owner-pass-1234');
    await p.goto(`${BASE}/s/marketing/references`);
    await p.getByTestId('mkt-group-tabs').getByRole('link', { name: '레퍼런스 보드' }).waitFor({ timeout: 20_000 }); // 12/17 마케팅 리뉴얼 1: '콘텐츠 제작' 묶음 위쪽 탭
    await p.getByTestId('ref-new').click();
    await p.getByTestId('ref-files').setInputFiles(file);
    // #262 C(채팅 세션 12/05): 다시 고르면 앞 그림 뒤에 더함 · 그림마다 [빼기]
    await p.getByTestId('ref-files').setInputFiles(file);
    await p.waitForFunction(() => document.querySelectorAll('[data-testid="ref-preview-remove"]').length === 2, null, { timeout: 10_000 });
    assert.match(await p.getByTestId('ref-previews').innerText(), /2\/3장/);
    await p.getByTestId('ref-preview-remove').nth(1).click();
    assert.equal(await p.getByTestId('ref-preview-remove').count(), 1);
    await p.getByTestId('ref-upload').click();
    await p.getByText("'참고용 · 게시하지 않음'에 체크해 주세요").first().waitFor({ timeout: 10_000 }); // 확인 없으면 안 올라감
    await p.getByTestId('ref-confirm').check();
    await p.getByTestId('ref-upload').click();
    await p.getByTestId('ref-detail').waitFor({ timeout: 20_000 });
    const [ref] = await sql`select brand_id, cardinality(image_keys)::int n from mkt_references order by created_at desc limit 1`;
    assert.equal(ref.n, 1, '뺀 그림은 안 올라감');
    assert.equal(await p.evaluate(() => localStorage.getItem('wos_ref_brand')), ref.brand_id, '#262 C: 마지막에 올린 브랜드를 이 기기에 기억(다음 올리기 기본값)');
    await fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: [{ content: [{ type: 'text', text: JSON.stringify(STYLE) }], stop_reason: 'end_turn' }] }) });
    await p.getByTestId('ref-analyze').click();
    await p.getByTestId('ref-style').waitFor({ timeout: 30_000 });
    assert.match(await p.getByTestId('ref-style').innerText(), /밝은 바탕/);
    await p.getByTestId('ref-title').fill('회원 등록 절차가 바뀌었습니다');
    await p.getByTestId('ref-body').fill('관리사무소 방문 없이 앱에서 신청합니다.');
    await p.getByTestId('ref-make').click();
    await p.getByTestId('ref-made').waitFor({ timeout: 30_000 });
    assert.equal(await p.getByTestId('ref-checks').locator('li').count(), 4, '베끼기 검사 4줄(그림·문구·상호·색)');
    assert.equal(await p.getByTestId('ref-checks').locator('li[data-level="block"]').count(), 0);
    await p.getByTestId('ref-chip-dark').click();
    await p.waitForFunction(() => document.querySelector('[data-testid="ref-chip-dark"]')?.className.includes('font-semibold'), null, { timeout: 30_000 });
    await p.screenshot({ path: `${SHOTS}/1178-ref-board-make-1440.png` });
    const ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
    await p.getByTestId('ref-submit').click();
    await p.getByText('승인함에 올렸습니다').first().waitFor({ timeout: 30_000 });
    const [c] = await sql`select quality from mkt_contents where quality ? 'reference' order by created_at desc limit 1`;
    assert.ok(c?.quality?.reference?.id, '승인 대기 글에 어느 레퍼런스로 만들었는지 남음');
  } finally { await pc.close(); }

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const p = await login(phone, 'ceo@dagym.test', 'owner-pass-1234');
    await p.goto(`${BASE}/s/marketing/references`);
    await p.getByTestId('ref-card').first().waitFor({ timeout: 20_000 });
    let ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
    await p.getByTestId('ref-card').first().click();
    await p.getByTestId('ref-style').waitFor({ timeout: 20_000 }); await p.waitForTimeout(400); // 아래 시트가 다 올라온 뒤
    assert.match(await p.getByTestId('ref-style').innerText(), /제목형/, '배치는 우리 틀 한글 이름');
    await p.screenshot({ path: `${SHOTS}/1178-ref-board-detail-390.png` });
    ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
  } finally { await phone.close(); }
}
