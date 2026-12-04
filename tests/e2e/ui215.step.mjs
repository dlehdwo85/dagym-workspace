// #215(데스크톱 12/05 · 대표 "퇴사처리를 먼저 해야만 삭제 가능 · 삭제 안 하고 퇴사자 정보를 남겨둘 수도 · 퇴사자 관리 정리") — 화면 시험(사람 이름은 지어낸 이름)
// 1) 재직 중 표: 한 번도 들어오지 않은 초대 계정(초대 중·초대 취소됨)은 재직 중 숫자에서 빠지고 표 아래 '초대 중 · 초대 취소 n명' 묶음 — 그 줄에만 [계정 삭제]
// 2) 퇴사자 표: 퇴사 당시 팀 · 복직 기한 '지남' · 기한이 지나면 [복직] 대신 [다시 들이기](대표·관리자) → 같은 계정이 재직 중으로
// 화면 1366·390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function ui215({ owner, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const emails = ['inv215@e2e-215.test', 'cancel215@e2e-215.test', 'late215@e2e-215.test'];
  await sql`delete from users where email = any(${emails})`;
  const api = (path, body) => owner.evaluate(async ([p, b]) => { const x = await fetch(p, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: x.status, body: await x.json().catch(() => null) }; }, [path, body]);
  const invite = async (email, name) => { const x = await api('/api/admin/users', { email, name, role: 'staff', orgUnitIds: [] }); assert.equal(x.status, 200, JSON.stringify(x.body)); return x.body; };

  await owner.setViewportSize({ width: 1366, height: 900 });
  // ── 1) 초대 중 · 초대 취소 묶음
  const i1 = await invite(emails[0], '초대중215');
  const c = await invite(emails[1], '초대취소215');
  assert.equal((await api(`/api/admin/users/${c.userId}/cancel-invite`, {})).status, 200);
  await owner.goto(`${BASE}/admin/users`);
  const table = owner.locator('[data-testid="users"]:not([data-view="left"])'); await table.waitFor();
  const group = table.getByTestId('users-invite-group'); await group.waitFor();
  assert.match(await group.getByTestId('users-invite-head').innerText(), /초대 중 · 초대 취소 \d+명/);
  for (const n of ['초대중215', '초대취소215']) {
    const r = group.locator('tr').filter({ hasText: n }); await r.waitFor();
    await r.getByTestId('user-delete-open').waitFor(); // 한 번도 안 들어온 계정은 바로 삭제 가능
  }
  // 재직 중 숫자 = 묶음 밖 줄 수(초대 계정 빠짐) · 그 줄들에는 [계정 삭제] 없음
  const staffRows = table.locator('tbody:not([data-testid="users-invite-group"]) > tr');
  const nStaff = await staffRows.count();
  assert.match(await owner.getByTestId('active-toggle').innerText(), new RegExp(`재직 중 ${nStaff}명`));
  assert.equal(await table.locator('tbody:not([data-testid="users-invite-group"])').getByTestId('user-delete-open').count(), 0, '재직 중 줄에는 계정 삭제 없음');
  await group.scrollIntoViewIfNeeded();
  await clean('초대 묶음 1366');
  await owner.screenshot({ path: `${SHOTS}/215-invite-group.png` });

  // ── 2) 퇴사자: 퇴사 당시 팀 · 기한 지남 → [다시 들이기]
  const l = await invite(emails[2], '늦은복직215');
  const a = await fetch(`${BASE}/api/invitations/${l.path.split('/').pop()}/accept`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ password: 'e2e215-pass-1234', ai: true }) });
  assert.equal(a.status, 200, await a.text());
  // 시험용 부서 › 팀(그 사람이 팀장) — 이 단계만 따로 돌려도 되게 직접 만듦, 끝에 지움
  await sql`delete from teams where tenant = 'default' and name in ('정리팀215', '정리부215')`;
  const dept = await api('/api/teams', { name: '정리부215', kind: 'dept', members: [] }); assert.equal(dept.status, 200, JSON.stringify(dept.body));
  const team = await api('/api/teams', { name: '정리팀215', parentId: dept.body.id, members: [{ userId: l.userId, lead: true }] }); assert.equal(team.status, 200, JSON.stringify(team.body));
  assert.equal((await api(`/api/admin/users/${l.userId}/leave`, {})).status, 200);
  await sql`update users set rejoin_until = (now() at time zone 'Asia/Seoul')::date - 3 where id = ${l.userId}`;
  await owner.reload();
  await owner.getByTestId('left-toggle').click();
  const lt = owner.locator('[data-testid="users"][data-view="left"]'); await lt.waitFor();
  const row = lt.locator('tr').filter({ hasText: '늦은복직215' }); await row.waitFor();
  assert.match(await row.getByTestId('user-left-teams').innerText(), /정리부215 › 정리팀215/, '퇴사 당시 팀(1366 은 경로까지)');
  assert.match(await row.getByTestId('user-rejoin-until').innerText(), /지남/);
  assert.equal(await row.getByTestId('user-rejoin').count(), 0, '기한이 지나면 [복직] 없음');
  await row.getByTestId('user-rejoin-late').waitFor();
  await row.getByTestId('user-delete-open').waitFor(); // 퇴사자 줄에는 [계정 삭제]
  assert.equal((await row.getByTestId('user-handover-to').innerText()).trim(), '넘길 자료 없음');
  await clean('퇴사자 표 1366');
  await owner.screenshot({ path: `${SHOTS}/215-left-1366.png` });
  await owner.setViewportSize({ width: 390, height: 844 });
  await row.scrollIntoViewIfNeeded();
  await clean('퇴사자 카드 390');
  await owner.screenshot({ path: `${SHOTS}/215-left-390.png` });
  await owner.setViewportSize({ width: 1366, height: 900 });

  await row.getByTestId('user-rejoin-late').click();
  const msg = await owner.getByTestId('confirm-message').innerText();
  assert.match(msg, /다시 들일까요[\s\S]*같은 계정을 되살려[\s\S]*퇴사 당시 소속/);
  await owner.getByTestId('confirm-ok').click();
  await row.waitFor({ state: 'detached' });
  const [u] = await sql`select status, rejoin_until, left_teams from users where id = ${l.userId}`;
  assert.deepEqual([u.status, u.rejoin_until, u.left_teams], ['active', null, null]);
  const [au] = await sql`select detail from audit_logs where action = 'user.rejoin' and target_id = ${l.userId}`;
  assert.equal(au.detail.late, true);
  // 정리: 시험 계정은 지움(초대 계정은 바로, 되살린 계정은 퇴사 뒤)
  assert.equal((await api(`/api/admin/users/${l.userId}/leave`, {})).status, 200);
  for (const id of [l.userId, c.userId, i1.userId]) assert.equal((await api(`/api/admin/users/${id}/delete`, {})).status, 200);
  const del = (id) => owner.evaluate(async (x) => (await fetch(`/api/teams/${x}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: '{}' })).status, id);
  assert.equal(await del(team.body.id), 200); assert.equal(await del(dept.body.id), 200);
}
