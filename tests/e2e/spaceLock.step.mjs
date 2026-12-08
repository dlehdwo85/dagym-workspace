// #1139(대표 11/24 '영업·마케팅 페이지가 잠겨 보이게, 잠금 표시는 사이드바에서'): 회사가 켜지 않은 공간 = 사이드바 자물쇠 + '상담 후 사용'
// → 누르면 안내(금액 없음) + [상담 신청](연락처 미리 채움) → '상담 신청됨' · 휴대폰(390) 프로필 시트에도 같은 줄 · 가로 넘침 없음
// #264(대표 12/09): 마케팅은 '판매 준비 중' — 자물쇠 줄·안내 카드에 '판매 준비 중', 상담 칸에는 없고 [열리면 알려 주세요]만
import assert from 'node:assert/strict';

export async function spaceLock({ owner, staff, ctx, sql, BASE, SHOTS }) {
  const [t0] = await sql`select spaces from tenants where id = 'default'`;
  try {
    await sql`update tenants set spaces = array_remove(array_remove(spaces, 'marketing'), 'sales') where id = 'default'`;
    await sql`delete from space_consults where tenant = 'default'`;
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(BASE + '/');
    const row = owner.getByTestId('space-locked-marketing');
    await row.waitFor();
    assert.match(await row.innerText(), /마케팅[\s\S]*판매 준비 중/);
    assert.match(await owner.getByTestId('space-locked-sales').innerText(), /영업[\s\S]*상담 후 사용/);
    await owner.screenshot({ path: `${SHOTS}/1139-sidebar-lock.png` });
    await row.click();
    const page = owner.getByTestId('space-locked-page'); await page.waitFor();
    assert.ok(!/\d[\d,]*\s*원/.test(await page.innerText()), '금액은 쓰지 않음');
    assert.match(await owner.getByTestId('space-locked-title').innerText(), /영업은 상담 후 사용합니다[\s\S]*마케팅은 판매 준비 중입니다/);
    assert.equal(await owner.getByTestId('space-sale-label-marketing').innerText(), '판매 준비 중');
    // 상담 칸: 영업만(마케팅 칸 없음) · 연락처 미리 채움 → 영업 상담 신청
    const form = owner.getByTestId('space-consult-form'); await form.waitFor();
    assert.equal(await form.getByTestId('space-consult-pick-marketing').count(), 0, '마케팅은 상담 신청 칸에 없음');
    assert.equal(await form.getByTestId('space-consult-pick-sales').isChecked(), true, '판매 중인 공간이 골라져 있음');
    assert.ok((await form.getByTestId('space-consult-email').inputValue()).includes('@'), '연락처 미리 채움');
    await form.getByTestId('space-consult-phone').fill('010-0000-1139');
    await form.getByTestId('space-consult-send').click();
    await owner.getByTestId('space-consult-pending-sales').waitFor();
    // 마케팅: [열리면 알려 주세요] → 알림 신청됨
    await owner.getByTestId('space-notify-send').click();
    await owner.getByTestId('space-notify-pending-marketing').waitFor();
    assert.equal(await owner.getByTestId('space-consult-pending-marketing').count(), 0, '알림 신청은 상담 신청으로 보이지 않음');
    const rows = await sql`select spaces, memo from space_consults where tenant = 'default' and status = 'requested' order by created_at`;
    assert.deepEqual(rows.map((r) => [r.spaces, /^\[출시 알림 신청\]/.test(r.memo ?? '')]), [[['sales'], false], [['marketing'], true]]);
    await owner.screenshot({ path: `${SHOTS}/1139-consult-sent.png` });
    // 직원(휴대폰 390): 안내 화면은 '관리자가 신청' · 가로 넘침 없음
    await staff.goto(BASE + '/spaces/locked?space=marketing');
    await staff.getByTestId('space-consult-staff').first().waitFor();
    assert.ok(await staff.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390 가로 넘침 없음');
  } finally {
    await sql`update tenants set spaces = ${t0.spaces} where id = 'default'`;
    await sql`delete from space_consults where tenant = 'default'`;
  }
}
