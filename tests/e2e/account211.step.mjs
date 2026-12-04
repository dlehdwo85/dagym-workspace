// #211(데스크톱 12/05 · 대표 확정 순서) 잘못 만든 계정 정리 — 화면 시험
// ③-1 같은 이름 두 계정 경고: 합류 신청 줄 '같은 이름 계정 있음' → 승인 창 경고(계정 목록) · '다른 사람입니다' 확인 전 [승인] 꺼짐 · 직원 초대 창도 같은 경고
// 화면 1366/390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function account211({ owner, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const [old] = await sql`select name, email from users where tenant = 'default' and status = 'active' and role = 'staff' and not is_demo order by created_at limit 1`;
  await sql`delete from join_requests where email = 'dup211@join-e2e.test'`;
  await sql`update join_links set disabled_at = now() where tenant = 'default' and disabled_at is null`;
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(`${BASE}/admin/users`);
  await owner.getByTestId('join-panel').waitFor();
  // 합류 신청: 띄어쓰기만 다른 같은 이름 · 다른 이메일(메일 확인은 API 시험 join-links-1176 — 여기선 확인된 것으로)
  const mk = await owner.evaluate(async () => (await fetch('/api/admin/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'link', days: 7, maxUses: null }) })).json());
  const token = new URL(mk.url).pathname.split('/join/')[1];
  const r = await fetch(`${BASE}/api/join/${token}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'dup211@join-e2e.test', name: `${old.name.slice(0, 1)} ${old.name.slice(1)}`, password: 'join-pass-1234', agree: { terms: true, age14: true, privacy: true, ai: true } }) });
  assert.equal(r.status, 200, await r.text());
  await sql`update join_requests set email_verified_at = now() where email = 'dup211@join-e2e.test'`;

  // ③-1 합류 승인 창
  await owner.reload();
  const row = owner.getByTestId('join-req-dup211@join-e2e.test'); await row.waitFor();
  await row.getByTestId('join-req-same').waitFor();
  await row.getByTestId('join-req-open').click();
  const m = owner.getByTestId('join-approve'); await m.waitFor();
  const warn = m.getByTestId('join-same'); await warn.waitFor();
  assert.match(await warn.innerText(), new RegExp(`같은 이름의 계정이 이미 1개 있습니다[\\s\\S]*${old.email.replace(/[.]/g, '\\.')}[\\s\\S]*사용 중`));
  assert.equal(await m.getByTestId('join-approve-go').isDisabled(), true, '확인 전에는 승인 못 함');
  await clean('합류 승인 같은 이름 1366');
  await owner.screenshot({ path: `${SHOTS}/211-join-same.png` });
  await warn.getByTestId('join-same-ok').check();
  assert.equal(await m.getByTestId('join-approve-go').isDisabled(), false, '동명이인 확인 뒤 승인 가능');
  await owner.setViewportSize({ width: 390, height: 844 });
  await clean('합류 승인 같은 이름 390');
  await owner.screenshot({ path: `${SHOTS}/211-join-same-390.png` });
  await owner.setViewportSize({ width: 1366, height: 900 });
  await m.getByTestId('join-reject-go').click(); // 시험 신청은 거절로 정리
  await m.waitFor({ state: 'detached' });

  // ③-1 직원 초대 창
  await owner.getByTestId('invite-open').click();
  const dlg = owner.getByRole('dialog');
  await dlg.locator('input').first().fill(old.name);
  await dlg.locator('input[type="email"]').fill('newperson211@dagym.test');
  const iw = dlg.getByTestId('invite-same'); await iw.waitFor();
  assert.equal(await dlg.getByTestId('invite-submit').isDisabled(), true, '확인 전에는 초대 못 함');
  await dlg.locator('input[type="email"]').fill(old.email);
  await iw.waitFor({ state: 'detached' }); // 같은 이메일 = 같은 계정 다시 초대는 경고 안 함
  await dlg.locator('input[type="email"]').fill('newperson211@dagym.test');
  await iw.waitFor();
  await clean('직원 초대 같은 이름 1366');
  await owner.screenshot({ path: `${SHOTS}/211-invite-same.png` });
  await iw.getByTestId('invite-same-ok').check();
  assert.equal(await dlg.getByTestId('invite-submit').isDisabled(), false);
  await dlg.getByRole('button', { name: '취소' }).click();
  await sql`update join_links set disabled_at = now() where tenant = 'default' and disabled_at is null`;
}
