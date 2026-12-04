// #216(데스크톱 12/05 추천안 · 대표 '추천대로') 사용자 관리 한 곳에서 — 화면 시험(사람 이름은 시험 자료의 지어낸 이름)
// 1) 탭 4개(사람·부서·팀·메뉴 권한·자동 담당) — [공간]·[전자계약서] 탭 없음, 예전 주소(?tab=spaces → 부서·팀, ?tab=contracts → 계약 › 직원 계약서)
// 2) 목록 안내 한 줄 · '공간·예외' 칸
// 3) [편집] = 사람 설정 시트 ①~⑦ · ④ 쓰는 공간: 켜기/끄기 → '개인 지정' → [저장] → 목록 '예외 n' · [팀 기본으로] → 예외 없음
// 4) ⑥ 맡은 자동 업무: 빈 자리 하나에 주 담당으로 맡기기 → 줄 생김 → [빼기](규칙 지우기 확인) → 없어짐
// 1366·390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function ui216({ owner, sql, BASE, SHOTS }) {
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const [who] = await sql`select id, name from users where tenant = 'default' and role = 'staff' and status = 'active' and name = '이직원' limit 1`;
  assert.ok(who, '시험 회사 직원');
  const [{ spaces: before }] = await sql`select spaces from tenants where id = 'default'`;
  const put = (space, on) => owner.evaluate(async ([s, o]) => (await fetch('/api/admin/spaces', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ space: s, on: o }) })).ok, [space, on]);
  await sql`delete from space_exceptions where user_id = ${who.id}`;
  let ruleId = null;
  try {
    if (!before.includes('sales')) assert.ok(await put('sales', true), '영업 공간 켜기');
    await owner.setViewportSize({ width: 1366, height: 900 });
    // ── 1) 탭 4개 · 예전 주소
    await owner.goto(`${BASE}/admin/users?tab=spaces`);
    await owner.getByTestId('spaces-guide').waitFor(); // 예전 [공간] 탭 주소 → [부서·팀] 탭 맨 위 '회사 공간'
    assert.equal(await owner.getByTestId('tab-teams').getAttribute('aria-selected'), 'true');
    const tabs = await owner.getByTestId('users-tabs').getByRole('tab').allInnerTexts();
    assert.deepEqual(tabs.map((t) => t.trim()), ['사람', '부서·팀', '메뉴 권한', '자동 담당'], `탭 ${tabs}`);
    assert.equal(await owner.getByTestId('tab-spaces').count() + await owner.getByTestId('tab-contracts').count(), 0, '[공간]·[전자계약서] 탭 없음');
    await owner.goto(`${BASE}/admin/users?tab=contracts`);
    await owner.waitForURL(/\/contracts\?view=hr/);
    await owner.locator('[data-testid="contracts-page"][data-view="hr"]').waitFor();
    assert.equal(await owner.getByTestId('contract-view-hr').getAttribute('aria-selected'), 'true');
    await clean('계약 › 직원 계약서 1366');

    // ── 2) 목록 안내·공간 칸
    await owner.goto(`${BASE}/admin/users`);
    await owner.getByTestId('users-guide').waitFor();
    const row = () => owner.locator('[data-testid="users"]:not([data-view="left"]) tr').filter({ hasText: who.name }).first();
    await row().waitFor();
    assert.equal(await row().getByTestId('user-exceptions').count(), 0, '처음엔 예외 없음');
    // 데스크톱 12/05: 영업·마케팅을 안 쓰는 직원 칸은 빈칸 대신 '업무만'
    if (!(await row().getByTestId('user-space').count())) assert.equal((await row().getByTestId('user-space-work').innerText()).trim(), '업무만');

    // ── 3) 사람 설정 시트 ①~⑦ · ④ 쓰는 공간
    const open = async () => { await row().getByRole('button', { name: '편집' }).click(); const d = owner.getByRole('dialog', { name: '사람 설정' }); await d.getByTestId('person-sheet').waitFor(); return d; };
    let d = await open();
    for (const s of ['basic', 'teams', 'role', 'spaces', 'menus', 'auto', 'account']) assert.equal(await d.getByTestId(`person-sec-${s}`).count(), 1, `칸 ${s}`);
    assert.deepEqual((await d.getByTestId('person-nav').getByRole('button').allInnerTexts()).map((x) => x.trim()), ['기본', '소속', '역할', '공간', '메뉴 권한', '자동 담당', '계정']);
    const sales = d.getByTestId('person-space-sales'); await sales.waitFor();
    const on0 = await sales.getAttribute('data-on'), src0 = await sales.getAttribute('data-source');
    assert.ok(['team', 'none'].includes(src0), `처음엔 팀 기본 ${src0}`);
    await d.getByTestId('person-sec-spaces').scrollIntoViewIfNeeded();
    await clean('사람 설정 1366');
    await owner.screenshot({ path: `${SHOTS}/216-person-sheet.png` });
    await d.getByTestId('person-space-toggle-sales').click();
    assert.equal(await sales.getAttribute('data-source'), 'personal');
    assert.notEqual(await sales.getAttribute('data-on'), on0);
    assert.match(await d.getByTestId('person-space-src-sales').innerText(), /개인 지정/);
    await d.getByTestId('person-save').click();
    await d.waitFor({ state: 'detached' });
    const [e1] = await sql`select enabled from space_exceptions where user_id = ${who.id} and space = 'sales'`;
    assert.equal(e1?.enabled, on0 !== '1', '개인 예외 저장');
    await row().getByTestId('user-exceptions').waitFor();
    assert.equal(await row().getByTestId('user-exceptions').getAttribute('data-n'), '1');
    await clean('사용자 목록 예외 1366');
    await owner.screenshot({ path: `${SHOTS}/216-users-exceptions.png` });
    // [팀 기본으로]
    d = await open();
    await d.getByTestId('person-space-reset-sales').click();
    assert.equal(await d.getByTestId('person-space-sales').getAttribute('data-source'), src0);
    await d.getByTestId('person-save').click();
    await d.waitFor({ state: 'detached' });
    assert.equal((await sql`select count(*)::int n from space_exceptions where user_id = ${who.id}`)[0].n, 0, '팀 기본으로 = 예외 없음');
    await row().getByTestId('user-exceptions').waitFor({ state: 'detached' });

    // ── 4) ⑥ 맡은 자동 업무(바로 저장)
    d = await open();
    const sec = d.getByTestId('person-sec-auto'); await sec.getByTestId('person-rules').waitFor();
    await sec.scrollIntoViewIfNeeded();
    const taken = new Set((await sql`select kind || '|' || ref as k from assignee_rules where tenant = 'default'`).map((r) => r.k));
    const free = (await sec.getByTestId('person-rule-slot').locator('option').evaluateAll((os) => os.map((o) => o.value))).filter((v) => v && !taken.has(v));
    assert.ok(free.length, '빈 자리');
    const n0 = await sec.getByTestId('person-rule').count();
    await sec.getByTestId('person-rule-slot').selectOption(free[0]);
    await sec.getByTestId('person-rule-add').click();
    await owner.waitForFunction((n) => document.querySelectorAll('[data-testid="person-rule"]').length === n + 1, n0);
    const [kind, ref] = free[0].split('|');
    const [r] = await sql`select id, primary_user_id from assignee_rules where tenant = 'default' and kind = ${kind} and ref = ${ref}`;
    ruleId = r?.id; assert.equal(r?.primary_user_id, who.id, '주 담당 저장');
    const mine = sec.locator(`[data-testid="person-rule"][data-kind="${kind}"][data-ref="${ref}"]`);
    assert.match(await mine.getByTestId('person-rule-as').innerText(), /주 담당/);
    await clean('맡은 자동 업무 1366');
    await owner.screenshot({ path: `${SHOTS}/216-person-auto.png` });
    // 390: 같은 시트
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.waitForTimeout(300);
    await clean('사람 설정 390');
    await owner.screenshot({ path: `${SHOTS}/216-person-sheet-390.png` });
    await mine.getByTestId('person-rule-drop').click();
    assert.match(await owner.getByTestId('confirm-message').innerText(), /한 명뿐이라 규칙을 지웁니다/);
    await owner.getByTestId('confirm-ok').click();
    await mine.waitFor({ state: 'detached' });
    assert.equal((await sql`select count(*)::int n from assignee_rules where id = ${ruleId}`)[0].n, 0, '규칙 지움');
    ruleId = null;
    await d.getByTestId('person-sec-spaces').scrollIntoViewIfNeeded();
    await clean('사람 설정 ④ 390');
    await owner.keyboard.press('Escape');
    await d.waitFor({ state: 'detached' });
    // 390: 탭 2×2 · 계약 직원 계약서
    await owner.goto(`${BASE}/contracts?view=hr`);
    await owner.locator('[data-testid="contracts-page"][data-view="hr"]').waitFor();
    await clean('계약 › 직원 계약서 390');
  } finally {
    if (ruleId) await sql`delete from assignee_rules where id = ${ruleId}`;
    await sql`delete from space_exceptions where user_id = ${who.id}`;
    if (!before.includes('sales')) await put('sales', false).catch(() => {});
    await owner.setViewportSize({ width: 1366, height: 900 });
  }
}
