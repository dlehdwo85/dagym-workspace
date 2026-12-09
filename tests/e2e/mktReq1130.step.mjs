// 대표 11/30 D·E·C(데스크톱 전달): ⓪ 브랜드 키트 실사 재고 숫자 ① 자동화 › 제작 요청 카드 — 실제 영상 생성 요청(승인 대기)에 대본·참고 사진 썸네일·[원고 전체 보기] → [제작 승인]
// ② 승인함 아래 '이전 요청 기록(운영실)' — 열린 요청 수 · [남은 기록 모두 닫기] → 닫은 기록 보기 → [되돌리기]. PC 1440 · 휴대폰 390 겹침 0(대표 11/26 상시 규칙)
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function mktReq1130({ browser, ctx, sql, BASE, SHOTS, login }) {
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'marketing', on: true });
  const [b] = await sql`select id from mkt_brands where tenant = 'default' order by created_at limit 1`;
  const brand = b?.id ?? (await ctx.owner.ok('POST', '/api/marketing/brands', { name: '요청 시험 브랜드' })).id;
  const data = await sharp({ create: { width: 600, height: 750, channels: 3, background: { r: 70, g: 120, b: 150 } } }).jpeg().toBuffer();
  const refs = [];
  for (let k = 0; k < 3; k++) {
    const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source)
      values ('default', 'marketing', '마케팅/사진', ${`E2E1130 매장 ${k + 1}.jpg`}, ${`e2e1130-${k + 1}.jpg`}, 'image/jpeg', ${data.length}, ${ctx.ownerId}, 'ready', 'upload') returning id`;
    const key = `lib/default/${f.id}/${f.id}.jpg`;
    await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
    await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), data);
    await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
    refs.push(f.id);
  }
  const [c] = await sql`insert into mkt_contents (tenant, brand_id, title, channel, kind, scheduled_at, status, current_version, created_by)
    values ('default', ${brand}, 'E2E1130 아침 운동 릴스', 'instagram', 'reels', now() + interval '3 days', 'changes', 1, ${ctx.ownerId}) returning id`;
  await sql`insert into mkt_versions (content_id, version, body, created_by) values (${c.id}, 1, '아침 7시에 문을 엽니다.', ${ctx.ownerId})`;
  await sql`insert into mkt_production_requests (tenant, content_id, version, kind, brief, est_credits, status, reason, ref_ids)
    values ('default', ${c.id}, 1, 'video', ${'실제 영상 생성 요청\n\n매장 실사 장면\n\n대본\n- 아침 7시 문 여는 곳\n- 기구가 넉넉합니다\n- 상담은 전화로'}, 3, 'needs_approval',
      '실제 영상 생성 약 3크레딧(약 1,200~2,400원) — 대본·참고 사진을 확인하고 승인하면 제작', ${refs}::uuid[])`;
  await sql`insert into mkt_ops_requests (tenant, src_id, text, status, created_at) values
    ('default', 'e2e1130-1', 'E2E1130 릴스 2개 만들어 주세요', 'delivered', now() - interval '3 days'),
    ('default', 'e2e1130-2', 'E2E1130 블로그 사진을 실제 매장 사진으로 바꿔 주세요', 'pending', now() - interval '2 days')
    on conflict (tenant, src_id) do nothing`;

  // 12/03 대표 검수: 사진 보정 결과 카드용 — 보정 사진(광고 품질 검사 걸림) + 원본 | 보정 비교 사진
  const seed = async (title, source, w, h, meta) => {
    const d = await sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 196, b: 188 } } }).jpeg().toBuffer();
    const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, meta, tags)
      values ('default', 'marketing', '마케팅/AI 보정', ${title}, ${`${title}.jpg`}, 'image/jpeg', ${d.length}, ${ctx.ownerId}, 'ready', ${source}, ${sql.json(meta)}, ${['AI 보정']}) returning id`;
    const key = `lib/default/${f.id}/${f.id}.jpg`;
    await mkdir(path.dirname(path.join(tmpdir(), 'workos-test', 'uploads', key)), { recursive: true });
    await writeFile(path.join(tmpdir(), 'workos-test', 'uploads', key), d);
    await sql`update library_files set storage_key = ${key} where id = ${f.id}`;
    return f.id;
  };
  const rid = await seed('E2E1130 매장 1 — AI 보정', 'ai_retouch', 900, 1125, { retouch: { from: refs[0], kind: 'image', method: 'premium_strong', contentId: c.id, check: 'fail', pv: 3 },
    lookCheck: { ok: false, why: '빛번짐 남음 — 천장등 하이라이트가 날아감', glare: true } });
  await seed('E2E1130 매장 1 — 원본·보정 비교', 'ai', 1848, 996, { retouchCompare: { from: refs[0], result: rid, contentId: c.id } });
  const pc = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const p = await login(pc, 'ceo@dagym.test', 'owner-pass-1234');
    await p.goto(`${BASE}/s/marketing/automation?view=all`);
    const card = p.getByTestId('auto-request').filter({ hasText: 'E2E1130 아침 운동 릴스' }).first();
    await card.waitFor({ timeout: 20_000 });
    assert.match(await card.innerText(), /실제 영상 생성 약 3크레딧/);
    // 대표 11/30 C·G: 브랜드 키트 줄에 실사 재고(쓸 수 있는 · 안 쓴)
    assert.match(await p.getByTestId('auto-brand-stock').first().innerText(), /^실사 \d+장 · 안 쓴 \d+장$/);
    // 대표 12/01 03:50 시험 승인: 재변환 시험 칸(관리자·우리 회사만) — 누적 금액 / 상한 $3 → 12/03 대표 승인 $5
    assert.match(await p.getByTestId('retouch-trial').locator('summary').innerText(), /^사진 보정 시험 칸\(관리자\) · 쓴 금액 \$\d+\.\d{3} \/ \$5$/);
    // 12/03 대표 검수 "지나치기 쉽지 않게": 따로 선 '사진 보정 결과' 카드(기본 펼침) — 원본 | 보정 비교 사진 크게 · 검사 결과 · 들어간 글
    const res = p.getByTestId('retouch-results'); await res.waitFor();
    assert.match(await res.locator('h2').innerText(), /^사진 보정 결과$/);
    const item = res.getByTestId('retouch-result').filter({ hasText: 'E2E1130 매장 1' }); await item.waitFor({ timeout: 15_000 });
    assert.match(await item.getByTestId('retouch-result-check').innerText(), /^검사 걸림\(시안에 안 넣음\) · 빛번짐 남음/);
    assert.equal(await item.getByTestId('retouch-result-content').getAttribute('href'), `/s/marketing/approvals?c=${c.id}`);
    // 12/03 데스크톱 03:50 ④: 대표 [쓸 만함] = 검사에 걸렸어도 시안 후보에 · 다시 누르면 지움(AI 검사와 다른 판단 수)
    const okBtn = item.getByTestId('retouch-owner-ok');
    assert.equal(await okBtn.getAttribute('aria-pressed'), 'false');
    await okBtn.click();
    await p.waitForFunction((id) => document.querySelector(`[data-testid="retouch-result"] [data-testid="retouch-owner-ok"][aria-pressed="true"]`), null, { timeout: 10_000 });
    assert.match(await item.getByTestId('retouch-result-check').innerText(), /^검사 걸림\(대표가 쓸 만함 — 시안 후보에 넣음\)/);
    assert.equal(await res.getByTestId('retouch-results-differ').innerText(), '대표 판단 1장 중 AI 검사와 다른 판단 1장');
    assert.equal((await sql`select meta->'ownerVerdict'->>'ok' as ok from library_files where id = ${rid}`)[0].ok, 'true');
    await res.screenshot({ path: `${SHOTS}/1203-retouch-owner-ok-1440.png` });
    await okBtn.click();
    await p.waitForFunction(() => !document.querySelector('[data-testid="retouch-results-differ"]'), null, { timeout: 10_000 });
    assert.equal(await okBtn.getAttribute('aria-pressed'), 'false');
    assert.equal((await sql`select meta ? 'ownerVerdict' as has from library_files where id = ${rid}`)[0].has, false);
    await item.scrollIntoViewIfNeeded();
    await p.waitForFunction(() => [...document.querySelectorAll('[data-testid="retouch-result"] img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15_000 });
    await res.screenshot({ path: `${SHOTS}/1203-retouch-results-1440.png` });
    assert.match(await card.innerText(), /대본\n- 아침 7시 문 여는 곳/);
    await card.getByTestId('auto-req-refs').waitFor();
    assert.equal(await card.getByTestId('auto-req-refs').locator('img').count(), 3, '참고 사진 3장');
    assert.equal(await card.getByTestId('auto-req-draft').getAttribute('href'), `/s/marketing/approvals?c=${c.id}`);
    await card.getByTestId('auto-req-refs').scrollIntoViewIfNeeded(); // 썸네일은 느리게 불러옴(loading=lazy) — 보이는 자리로 옮긴 뒤 다 떴는지
    await p.waitForFunction(() => [...document.querySelectorAll('[data-testid="auto-req-refs"] img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15_000 });
    await card.screenshot({ path: `${SHOTS}/1130-video-request-card-1440.png` });
    const ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
    // 12/02 로컬(3:4 사진 → 3:4 영상): 재변환 시험 칸에 [영상 비율] — 기본 9:16(서버가 시작 사진을 가운데 잘라 보냄) · 펼쳐도 겹침 0
    const rt = p.getByTestId('retouch-trial'); await rt.locator('summary').click();
    assert.equal(await rt.getByTestId('trial-video-aspect').inputValue(), '9:16');
    assert.match(await rt.getByTestId('trial-video-aspect').innerText(), /원본 비율 그대로/);
    // 12/02 F 정식: 자동 시안 실사 AI 보정 스위치 — 기본 꺼짐(켜기는 대표 확인 뒤)
    assert.equal(await p.getByTestId('retouch-auto').count(), 1); assert.equal(await p.getByTestId('retouch-auto').isChecked(), false);
    const ov2 = await findOverlaps(p); assert.equal(ov2.count, 0, overlapText(ov2));
    await rt.locator('summary').click();
    // 휴대폰 폭에서도 보정 결과 사진·글이 겹치지 않게
    await p.setViewportSize({ width: 390, height: 844 }); await res.scrollIntoViewIfNeeded();
    const ov3 = await findOverlaps(p); assert.equal(ov3.count, 0, overlapText(ov3));
    await res.screenshot({ path: `${SHOTS}/1203-retouch-results-390.png` });
    await p.setViewportSize({ width: 1440, height: 900 });
    await card.getByTestId('auto-req-approve').click();
    for (let k = 0; k < 40 && (await sql`select status from mkt_production_requests where content_id = ${c.id}`)[0].status !== 'open'; k++) await new Promise((r) => setTimeout(r, 250));
    assert.equal((await sql`select status from mkt_production_requests where content_id = ${c.id}`)[0].status, 'open', '제작 승인 → 제작 대기');

    await p.goto(`${BASE}/s/marketing/approvals`);
    const box = p.getByTestId('ops-requests'); await box.waitFor({ timeout: 20_000 });
    assert.match(await box.locator('summary').innerText(), /열린 요청 \d+건/);
    await box.locator('summary').click();
    await box.getByTestId('ops-requests-close-all').waitFor();
    await box.screenshot({ path: `${SHOTS}/1130-ops-requests-1440.png` });
    p.once('dialog', (d) => d.accept());
    await box.getByTestId('ops-requests-close-all').click();
    await p.getByText(/건을 닫았습니다/).first().waitFor({ timeout: 10_000 });
    await box.getByTestId('ops-request').first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {}); // 알림이 먼저 뜨고 목록은 다시 불러온 뒤 바뀜
    assert.equal(await box.getByTestId('ops-request').count(), 0, '열린 기록 없음');
    await box.getByTestId('ops-requests-show-closed').click();
    const closed = box.getByTestId('ops-request-closed').filter({ hasText: 'E2E1130 블로그 사진' });
    await closed.getByTestId('ops-request-restore').click();
    await box.getByTestId('ops-request').filter({ hasText: 'E2E1130 블로그 사진' }).waitFor({ timeout: 10_000 });
    const rows = await sql`select src_id, archived_at from mkt_ops_requests where src_id like 'e2e1130-%' order by src_id`;
    assert.deepEqual(rows.map((r) => !!r.archived_at), [true, false], '하나만 되돌림 · 지우지 않음');
  } finally { await pc.close(); }

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const p = await login(phone, 'ceo@dagym.test', 'owner-pass-1234');
    await p.goto(`${BASE}/s/marketing/approvals`);
    const box = p.getByTestId('ops-requests'); await box.waitFor({ timeout: 20_000 });
    await box.locator('summary').click(); await box.getByTestId('ops-request').first().waitFor();
    await box.scrollIntoViewIfNeeded();
    await box.screenshot({ path: `${SHOTS}/1130-ops-requests-390.png` });
    let ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
    await p.goto(`${BASE}/s/marketing/automation?view=all`);
    const card = p.getByTestId('auto-request').filter({ hasText: 'E2E1130 아침 운동 릴스' }).first();
    await card.waitFor({ timeout: 20_000 }); await card.getByTestId('auto-req-refs').waitFor();
    await card.scrollIntoViewIfNeeded();
    ov = await findOverlaps(p); assert.equal(ov.count, 0, overlapText(ov));
  } finally { await phone.close(); }
}
