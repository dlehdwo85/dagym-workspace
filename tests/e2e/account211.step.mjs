// #211(데스크톱 12/05 · 대표 확정 순서) 잘못 만든 계정 정리 — 화면 시험
// ③-1 같은 이름 두 계정 경고: 합류 신청 줄 '같은 이름 계정 있음' → 승인 창 경고(계정 목록) · '다른 사람입니다' 확인 전 [승인] 꺼짐 · 직원 초대 창도 같은 경고
// ② 퇴사자 탭: [재직 중 n] / [퇴사자 n] → 퇴사일 · 복직 기한(n일 남음) · 인수인계 받은 사람 · 처리한 사람 · [인수인계] [복직] [계정 삭제]
// ① 계정 삭제: 남긴 자료 0 → 되돌릴 수 없음 확인 체크 전 [계정 삭제] 꺼짐 → 지우면 목록에서 사라짐 · 남긴 자료 있으면 항목·개수 + [퇴사 처리]
// ③-2 합류 승인 창 같은 이름 줄 [이 계정에 이메일 바꿔 넣기] → 확인 창 → 기존 계정 이메일이 신청 이메일로(새 계정 안 만듦)
// 화면 1366/390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function account211({ owner, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const [old] = await sql`select name, email from users where tenant = 'default' and status = 'active' and role = 'staff' and not is_demo order by created_at limit 1`;
  await sql`delete from join_requests where email in ('dup211@join-e2e.test', 'new211@e2e-211.test')`;
  await sql`update join_links set disabled_at = now() where tenant = 'default' and disabled_at is null`;
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(`${BASE}/admin/users`);
  await owner.getByTestId('join-panel').waitFor();
  // 합류 신청: 띄어쓰기만 다른 같은 이름 · 다른 이메일(메일 확인은 API 시험 join-links-1176 — 여기선 확인된 것으로)
  const mk = await owner.evaluate(async () => (await fetch('/api/admin/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'link', days: 7, maxUses: null }) })).json());
  const token = new URL(mk.url).pathname.split('/join/')[1];
  const r = await fetch(`${BASE}/api/join/${token}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'dup211@join-e2e.test', name: `${old.name.slice(0, 1)} ${old.name.slice(1)}`, password: 'join-pass-1234', agree: { terms: true, age14: true, privacy: true, ai: true }, notMe: true }) }); // #214 같은 이름이면 '저는 다른 사람입니다'를 골라야 신청됨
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
  await dlg.waitFor({ state: 'detached' });

  const api = (path, body) => owner.evaluate(async ([p, b]) => { const x = await fetch(p, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: x.status, body: await x.json().catch(() => null) }; }, [path, body ?? null]);
  const invite = async (email, name, accept) => {
    const x = await api('/api/admin/users', { email, name, role: 'staff', orgUnitIds: [] }); assert.equal(x.status, 200, JSON.stringify(x.body));
    if (accept) { const a = await fetch(`${BASE}/api/invitations/${x.body.path.split('/').pop()}/accept`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ password: 'e2e211-pass-1234', ai: true }) }); assert.equal(a.status, 200, await a.text()); }
    return x.body.userId;
  };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

  // ② 퇴사자 탭 — 남긴 자료 없는 사람을 퇴사 처리
  const leaverId = await invite('leave211@e2e-211.test', '정리퇴사211', true);
  assert.equal((await api(`/api/admin/users/${leaverId}/leave`, {})).status, 200);
  await owner.reload();
  await owner.getByTestId('left-toggle').click();
  const lt = owner.locator('[data-testid="users"][data-view="left"]'); await lt.waitFor();
  const lrow = lt.locator('tr').filter({ hasText: '정리퇴사211' }); await lrow.waitFor();
  assert.equal((await lrow.getByTestId('user-status').innerText()).trim(), `퇴사(${today.slice(5).replace('-', '/')})`);
  assert.match(await lrow.getByTestId('user-rejoin-until').innerText(), /30일 남음/);
  assert.equal((await lrow.getByTestId('user-handover-to').innerText()).trim(), '넘길 자료 없음'); // #215 남긴 자료 0 · 아직 넘기지 않음
  assert.equal((await lrow.getByTestId('user-left-teams').innerText()).trim(), '소속 팀 없음', '#215 퇴사 당시 팀(소속 없이 초대한 사람)');
  await lrow.getByTestId('user-handover').waitFor(); await lrow.getByTestId('user-rejoin').waitFor();
  assert.match(await owner.getByTestId('left-toggle').innerText(), /퇴사자 \d+명/);
  await clean('퇴사자 탭 1366');
  await owner.screenshot({ path: `${SHOTS}/211-left-tab.png` });
  await owner.setViewportSize({ width: 390, height: 844 });
  await clean('퇴사자 탭 390');
  await owner.screenshot({ path: `${SHOTS}/211-left-tab-390.png` });
  await owner.setViewportSize({ width: 1366, height: 900 });

  // ① 계정 삭제(남긴 자료 0) — 확인 체크 전 꺼짐 → 지우면 목록에서 사라짐
  await lrow.getByTestId('user-delete-open').click();
  const dm = owner.locator('[data-testid="user-delete"][data-can="1"]'); await dm.waitFor();
  assert.match(await dm.innerText(), /삭제하면 되돌릴 수 없습니다[\s\S]*같은 이메일로 다시 초대/);
  assert.equal(await dm.getByTestId('user-delete-go').isDisabled(), true, '확인 체크 전에는 못 지움');
  await dm.getByTestId('user-delete-ack').check();
  assert.equal(await dm.getByTestId('user-delete-go').isDisabled(), false);
  await owner.waitForTimeout(300); // 창이 다 열린 뒤 찍기
  await clean('계정 삭제 확인 1366');
  await owner.screenshot({ path: `${SHOTS}/211-delete-confirm.png` });
  await dm.getByTestId('user-delete-go').click();
  await dm.waitFor({ state: 'detached' });
  await lrow.waitFor({ state: 'detached' });
  const [gone] = await sql`select name, deleted_at from users where id = ${leaverId}`;
  assert.ok(gone.deleted_at); assert.equal(gone.name, '삭제된 계정');

  // #215(대표 12/05) 재직 중인 사람 줄에는 [계정 삭제]가 없음 — [퇴사 처리]만(먼저 퇴사)
  const busyId = await invite('busy211@e2e-211.test', '정리막힘211', true);
  const [hq] = await sql`select id from org_units where tenant = 'default' and type = 'hq' and not is_demo order by sort limit 1`;
  assert.equal((await api('/api/tasks', { title: 'E2E 211 남긴 업무', assigneeId: busyId, orgUnitId: hq.id, approvalRequired: false })).status, 200);
  await owner.reload(); // API 로 초대·합류한 사람은 다시 불러와야 목록에 보임
  await owner.getByTestId('active-toggle').click();
  const brow = owner.locator('[data-testid="users"]:not([data-view="left"])').locator('tr').filter({ hasText: '정리막힘211' }); await brow.waitFor();
  await brow.getByTestId('user-leave').waitFor();
  assert.equal(await brow.getByTestId('user-delete-open').count(), 0, '#215 재직 중 줄에는 계정 삭제 없음');
  const viaApi = await api(`/api/admin/users/${busyId}/delete`, {});
  assert.equal(viaApi.status, 400); assert.match(JSON.stringify(viaApi.body), /먼저 퇴사 처리하세요/, 'API 도 막힘');
  await brow.getByTestId('user-leave').click();
  await owner.getByTestId('offboard').waitFor(); // [퇴사 처리] 창
  await owner.keyboard.press('Escape');
  await owner.getByTestId('offboard').waitFor({ state: 'detached' });
  // ① 퇴사했어도 남긴 자료가 있으면 못 지움 → 퇴사자 줄 '아직 안 함 · 업무 1' · 삭제 창 항목·개수 + [인수인계]
  assert.equal((await api(`/api/admin/users/${busyId}/leave`, {})).status, 200);
  await owner.reload();
  await owner.getByTestId('left-toggle').click();
  const brow2 = owner.locator('[data-testid="users"][data-view="left"]').locator('tr').filter({ hasText: '정리막힘211' }); await brow2.waitFor();
  assert.match((await brow2.getByTestId('user-handover-to').innerText()).trim(), /^아직 안 함 · 업무 1$/);
  assert.equal(await brow2.getByTestId('user-left-items').getAttribute('data-n'), '1');
  await brow2.getByTestId('user-delete-open').click();
  const bm = owner.locator('[data-testid="user-delete"][data-can="0"]'); await bm.waitFor();
  assert.match(await bm.getByTestId('user-delete-items').innerText(), /인수인계\]로 넘긴 뒤[\s\S]*담당 업무\(진행 중\)\s*1[\s\S]*남겨 둘 수도/);
  assert.equal(await bm.getByTestId('user-delete-go').count(), 0, '지우기 단추 없음');
  await bm.getByTestId('user-delete-handover').waitFor();
  await owner.waitForTimeout(300);
  await clean('계정 삭제 막힘 1366');
  await owner.screenshot({ path: `${SHOTS}/211-delete-blocked.png` });
  await owner.keyboard.press('Escape');
  await bm.waitFor({ state: 'detached' });
  assert.equal((await sql`select deleted_at from users where id = ${busyId}`)[0].deleted_at, null);

  // ③-2 이 계정에 이메일 바꿔 넣기 — 예전 메일로 초대해 둔 계정(들어온 적 없음)
  const oldId = await invite('old211@e2e-211.test', '정리바꿈211', false);
  const j = await fetch(`${BASE}/api/join/${token}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'new211@e2e-211.test', name: '정리바꿈211', password: 'join-pass-1234', agree: { terms: true, age14: true, privacy: true, ai: true }, notMe: true }) }); // #214 초대 메일을 못 받은 본인 = '그 방법으로 들어갈 수 없습니다' 칸
  assert.equal(j.status, 200, await j.text());
  await sql`update join_requests set email_verified_at = now() where email = 'new211@e2e-211.test'`;
  await owner.reload();
  const jrow = owner.getByTestId('join-req-new211@e2e-211.test'); await jrow.waitFor();
  await jrow.getByTestId('join-req-open').click();
  const am = owner.getByTestId('join-approve'); await am.waitFor();
  const mrow = am.getByTestId('join-same-row').filter({ hasText: 'old211@e2e-211.test' }); await mrow.waitFor();
  assert.match(await am.getByTestId('join-same').innerText(), /이 계정에 이메일 바꿔 넣기/);
  await owner.waitForTimeout(300);
  await clean('이메일 바꿔 넣기 1366');
  await owner.screenshot({ path: `${SHOTS}/211-join-merge.png` });
  await owner.setViewportSize({ width: 390, height: 844 });
  await clean('이메일 바꿔 넣기 390');
  await owner.setViewportSize({ width: 1366, height: 900 });
  await mrow.getByTestId('join-same-merge').click();
  assert.match(await owner.getByTestId('confirm-message').innerText(), /새 계정은 만들지 않습니다[\s\S]*같은 사람일 때만/);
  await owner.getByTestId('confirm-ok').click();
  await am.waitFor({ state: 'detached' });
  const [mu] = await sql`select email, status from users where id = ${oldId}`;
  assert.deepEqual([mu.email, mu.status], ['new211@e2e-211.test', 'active']);
  assert.equal((await sql`select count(*)::int c from users where lower(email) in ('old211@e2e-211.test', 'new211@e2e-211.test')`)[0].c, 1, '새 계정 안 만듦');
  await sql`update join_links set disabled_at = now() where tenant = 'default' and disabled_at is null`;
}
