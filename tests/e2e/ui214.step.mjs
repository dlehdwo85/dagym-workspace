// #214(데스크톱 12/05 · 대표 "계정은 sns 혹은 일반아이디 중 하나만 · 일반아이디로 만들었어도 sns 연결") — 화면 시험(신청자 이름은 지어낸 메일)
// 1) 초대 링크 화면: '한 가지 방법으로 한 번만' 안내 · 메일 오타 제안(gamil → gmail, [고치기]) · 같은 이름이면 '이미 이메일로 가입된 계정' 안내 →
//    확인 칸 없이 신청하면 막힘 → '저는 다른 사람입니다' 고르면 신청 · 끝 화면 '설정 › 로그인 연결' 안내
// 2) 같은 기기로 다시 열면 신청 칸 대신 '이미 신청했습니다(이메일로 · 메일 확인 전)' + [로그인] · [이 기기로 다른 사람이 신청하기]
// 3) 관리자: 메일 확인 전 + 같은 이름 → '중복 신청으로 보임' + [거절](사유 '중복 신청')
// 4) 소셜 신청 끝 화면 '신청은 한 번이면' 안내 · 데스크톱 12/05: 한글 배지면 사용자 표 권한 칸에 같은 글자 한 번만
// 1366·390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function ui214({ browser, owner, sql, BASE, SHOTS }) {
  const clean = async (page, what) => { const ov = await findOverlaps(page); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const email = 'same214@e2e-214.test';
  await sql`delete from join_requests where email = ${email}`;
  await sql`update join_links set disabled_at = now() where tenant = 'default' and disabled_at is null`;
  const [staff] = await sql`select name, email from users where tenant = 'default' and status = 'active' and role = 'staff' and not coalesce(is_demo, false)
    and deleted_at is null and password_hash is not null and created_at > now() - interval '10 days' order by created_at limit 1`;
  assert.ok(staff, '시험 회사에 비밀번호로 들어온 직원');
  const mk = await owner.evaluate(async () => (await fetch('/api/admin/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'link', days: 7, maxUses: null }) })).json());
  const path = new URL(mk.url).pathname;

  const c = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  try {
    const g = await c.newPage();
    await g.goto(`${BASE}${path}`);
    await g.getByTestId('join-form').waitFor();
    assert.match(await g.getByTestId('join-one-way').innerText(), /한 가지 방법으로 한 번만[\s\S]*설정 › 로그인 연결/);
    // 메일 오타 제안 → [고치기]
    await g.getByTestId('join-name').fill(staff.name);
    await g.getByTestId('join-email').fill('same214@gamil.com');
    const typo = g.getByTestId('join-email-typo'); await typo.waitFor();
    assert.match(await typo.innerText(), /same214@gmail\.com/);
    await g.getByTestId('join-email-typo-fix').click();
    assert.equal(await g.getByTestId('join-email').inputValue(), 'same214@gmail.com');
    await typo.waitFor({ state: 'detached' });
    await g.getByTestId('join-email').fill(email);
    assert.equal(await typo.count(), 0, '맞는 주소면 제안 없음');
    await g.locator('input[type="password"]').first().fill('join214-pass-1234');
    for (const k of ['terms', 'privacy', 'age14', 'ai']) await g.getByTestId(`join-agree-${k}`).check();
    // 같은 이름 → 안내(방법만, 그 사람 메일은 안 보임)
    await g.getByTestId('join-submit').click();
    const same = g.getByTestId('join-same'); await same.waitFor();
    const st = await same.innerText();
    assert.match(st, /이메일로 가입된 계정이 있습니다[\s\S]*그 방법으로 로그인하세요/);
    assert.equal(st.includes(staff.email), false, '그 사람 메일 주소는 안 보임');
    assert.equal((await sql`select count(*)::int n from join_requests where email = ${email}`)[0].n, 0, '아직 신청 안 됨');
    await clean(g, '같은 이름 안내 1366');
    await g.screenshot({ path: `${SHOTS}/214-join-same.png` });
    // 확인 칸 없이 다시 누르면 막힘
    await g.getByTestId('join-submit').click();
    await g.getByText(/위 안내를 확인해 주세요/).waitFor();
    // 다른 사람입니다 → 신청
    await g.getByTestId('join-not-me').check();
    await g.getByTestId('join-submit').click();
    await g.getByTestId('join-done').waitFor();
    assert.match(await g.getByTestId('join-done-link-note').innerText(), /신청은 한 번이면[\s\S]*설정 › 로그인 연결/);
    const [row] = await sql`select not_me, email_verified_at from join_requests where email = ${email}`;
    assert.deepEqual([row.not_me, row.email_verified_at], [true, null]);

    // 같은 기기로 다시 열기 → 이미 신청함
    await g.goto(`${BASE}${path}`);
    const mine = g.getByTestId('join-mine'); await mine.waitFor();
    assert.match(await g.getByTestId('join-mine-state').innerText(), /이메일로 신청 · 메일 확인 전/);
    assert.equal(await g.getByTestId('join-form').count(), 0, '신청 칸 없음');
    assert.equal(await g.getByTestId('join-mine-login').getAttribute('href'), '/login');
    await clean(g, '이미 신청함 1366');
    await g.setViewportSize({ width: 390, height: 844 });
    await clean(g, '이미 신청함 390');
    await g.screenshot({ path: `${SHOTS}/214-join-mine-390.png` });
    await g.getByTestId('join-mine-other').click();
    await g.getByTestId('join-form').waitFor();
    assert.equal(await g.getByTestId('join-name').inputValue(), '', '다른 사람용 빈 칸');
    // 소셜 신청 끝 화면 안내
    await g.goto(`${BASE}/join/sent?via=kakao`);
    assert.match(await g.getByTestId('join-sent').innerText(), /카카오로 합류 신청을 보냈습니다/);
    assert.match(await g.getByTestId('join-sent-link-note').innerText(), /신청은 한 번이면[\s\S]*설정 › 로그인 연결/);
    await clean(g, '신청 끝 390');
  } finally { await c.close(); }

  // 관리자: 메일 확인 전 + 같은 이름(최근 가입) → 중복 신청으로 보임(신청자가 '다른 사람'이라고 했다면 표시 안 함 — 여기선 그 표시를 지워 봄)
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(`${BASE}/admin/users`);
  const panel = owner.getByTestId('join-panel'); await panel.waitFor();
  let r = panel.getByTestId(`join-req-${email}`); await r.waitFor();
  await r.getByTestId('join-req-notme').waitFor();
  assert.equal(await r.getByTestId('join-req-dup').count(), 0, "'다른 사람입니다'면 중복 표시 없음");
  await sql`update join_requests set not_me = false where email = ${email}`;
  await owner.reload(); await panel.waitFor();
  r = panel.getByTestId(`join-req-${email}`); await r.waitFor();
  await r.getByTestId('join-req-dup').waitFor();
  assert.equal(await r.getByTestId('join-req-same').count(), 0, '중복 표시가 같은 이름 표시를 대신함');
  assert.match(await r.getByTestId('join-req-open').innerText(), /자세히/);
  await r.scrollIntoViewIfNeeded();
  await clean(owner, '관리자 중복 신청 1366');
  await owner.screenshot({ path: `${SHOTS}/214-admin-dup.png` });
  await r.getByTestId('join-req-dup-reject').click();
  assert.match(await owner.getByTestId('confirm-message').innerText(), /중복 신청으로 거절할까요/);
  await owner.getByTestId('confirm-ok').click();
  await r.waitFor({ state: 'detached' });
  const [rj] = await sql`select status, reject_reason from join_requests where email = ${email}`;
  assert.deepEqual([rj.status, rj.reject_reason], ['rejected', '중복 신청']);
  await sql`update join_links set disabled_at = now() where tenant = 'default' and disabled_at is null`;

  // 한글 배지: 권한 칸에 배지만(같은 글자 두 번 없음) · 영어 배지면 배지 + 권한 이름
  const [{ role_badge: prev }] = await sql`select role_badge from tenants where id = 'default'`;
  const userRow = () => owner.locator('[data-testid="users"]:not([data-view="left"]) tr').filter({ hasText: staff.name }).first();
  try {
    await sql`update tenants set role_badge = 'en' where id = 'default'`;
    await owner.reload();
    let u = userRow(); await u.waitFor();
    const roleName = (await u.getByTestId('user-role-name').innerText()).trim();
    assert.ok(roleName, '영어 배지면 배지 + 권한 이름');
    await sql`update tenants set role_badge = 'ko' where id = 'default'`;
    await owner.reload();
    u = userRow(); await u.waitFor();
    assert.equal((await u.getByTestId('role-badge').first().innerText()).trim(), roleName, '한글 배지 글자 = 권한 이름');
    assert.equal(await u.getByTestId('user-role-name').count(), 0, '한글 배지면 같은 글자를 다시 쓰지 않음');
    await clean(owner, '한글 배지 사용자 표 1366');
    await owner.screenshot({ path: `${SHOTS}/214-users-ko-badge.png` });
  } finally { await sql`update tenants set role_badge = ${prev} where id = 'default'`; }
}
