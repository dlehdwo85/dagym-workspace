// 12/04 대표 승인 — 화상회의 메뉴(/meetings) · 대화방 머리 [회의] · 사용량 표시(가짜 엔진 — 구조 시험, 실제 영상 연결은 운영에서 확인)
// ① 사이드바 '화상회의'(메시지 다음) → 한 화면: 진행 중 '참여' 띠 · [바로 회의 시작]·주소 복사 · 예정 회의 · 지난 회의(회의록 링크)
// ② 빈 상태(예정·지난 회의가 없는 사람) ③ 휴대폰 폭: 프로필 메뉴의 '화상회의' · 예정 회의 줄
// ④ 대화방 머리 [회의] → 확인 → 회의 주소가 방에 올라가고 바로 회의 화면 ⑤ 사용량·요금제 화면 '이번 달 화상회의 사용' · 플랫폼 운영 '포함량 대비 %'
// 모든 화면 1366/390 에서 글자·칸 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';
import { minutes208 } from './minutes208.step.mjs';
import { minutes217 } from './minutes217.step.mjs';
import { meetEntry207 } from './meetEntry207.step.mjs';

/** 시험 서버를 화상회의 스위치(가짜 엔진)를 켠 채 다시 띄워 확인하고, 끝나면 기본 설정으로 되돌린다(219차 단계와 같은 방식). server = run.mjs 의 srv 를 읽고 바꾸는 손잡이 */
export async function meetMenu({ owner, staff, ctx, sql, BASE, SHOTS, FAKE, browser, startServer, server }) {
  // 옛 서버가 완전히 내려간 뒤 새로 띄움(10초 넘으면 강제 종료)
  const stop = async () => { const p = server.get().proc; if (p.exitCode !== null || p.signalCode !== null) return; const gone = new Promise((r) => p.once('exit', r)); p.kill('SIGTERM');
    if (!(await Promise.race([gone.then(() => true), new Promise((r) => setTimeout(() => r(false), 10_000))]))) { p.kill('SIGKILL'); await gone; } };
  // 화상회의가 꺼진 회사(지금 서버): 메뉴·대화방 [회의] 단추·사용량 카드가 없고 화면 주소는 '없는 화면'
  await owner.setViewportSize({ width: 1366, height: 900 });
  await owner.goto(`${BASE}/tasks`); await owner.getByRole('heading', { name: '업무', exact: true }).first().waitFor();
  assert.equal(await owner.locator('a[href="/meetings"]').count(), 0, '화상회의 꺼짐 → 메뉴 없음');
  assert.equal((await fetch(`${BASE}/api/meetings`, { headers: { cookie: ctx.owner.cookie } })).status, 404, '꺼진 회사는 목록도 없음');
  const offHtml = await (await fetch(`${BASE}/meetings`, { headers: { cookie: ctx.owner.cookie } })).text();
  assert.ok(!offHtml.includes('data-testid="meetings-home"'), '꺼진 회사는 화면도 없음');
  await owner.goto(`${BASE}/admin/usage`); await owner.getByRole('heading', { name: /사용량/ }).first().waitFor();
  assert.equal(await owner.getByTestId('meeting-usage').count(), 0, '화상회의 꺼짐 → 사용량 카드 없음');
  await stop(); server.set(await startServer({ FEATURE_MEETINGS: '1', MEETING_ENGINE: 'fake' }));
  try {
    assert.ok((await (await fetch(`${BASE}/calendar`, { headers: { cookie: ctx.owner.cookie } })).text()).includes('\\"meetings\\":true'), '화상회의 스위치 켠 서버');
    await screens({ owner, staff, ctx, sql, BASE, SHOTS, browser });
    await minutes208({ owner, ctx, sql, BASE, FAKE, SHOTS }); // #208 AI 회의록(같은 화상회의 서버에서)
    await minutes217({ owner, ctx, sql, BASE, FAKE, SHOTS }); // #217 기기 받아쓰기(기본)
    await meetEntry207({ owner, ctx, sql, BASE, SHOTS }); // #207 홈 띠·오늘 회의 칸·[바로 회의]·[메시지|화상회의]
  } finally { await stop(); server.set(await startServer()); }
}

async function screens({ owner, staff, ctx, sql, BASE, SHOTS, browser }) {
  const A = ctx.staffA.client;
  const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
  const clean = async (page, what) => { const ov = await findOverlaps(page); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const [{ platform_admin: wasAdmin }] = await sql`select platform_admin from users where id = ${ctx.ownerId}`;

  // 준비: 화상회의가 붙은 일정(참석자 = 직원 A) · 지난 회의(대표 7분 + 회의록) · 진행 중(직원 A 가 일정 회의에 들어와 있음)
  const cal = (await ctx.owner.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'personal').id;
  const ev = (await ctx.owner.ok('POST', '/api/events', { calendarId: cal, title: '메뉴 시험 — 주간 화상 점검', start: iso(90), end: iso(150), attendeeIds: [ctx.staffA.id] })).id;
  const em = (await ctx.owner.ok('PUT', `/api/events/${ev}/meeting`, { on: true })).meeting;
  const old = (await ctx.owner.ok('POST', '/api/events', { calendarId: cal, title: '메뉴 시험 — 지난 화상 회의', start: iso(60 * 24 * 3), end: iso(60 * 24 * 3 + 30) })).id;
  const om = (await ctx.owner.ok('PUT', `/api/events/${old}/meeting`, { on: true })).meeting;
  await ctx.owner.ok('POST', `/api/meetings/${om.id}/join`); await ctx.owner.ok('POST', `/api/meetings/${om.id}/seen`, {});
  await sql`update meeting_participants set last_joined_at = now() - interval '7 minutes' where meeting_id = ${om.id} and user_id = ${ctx.ownerId}`;
  await ctx.owner.ok('POST', `/api/meetings/${om.id}/seen`, { leave: true });
  await sql`insert into event_minutes (tenant, event_id, created_by, summary) values ('default', ${old}, ${ctx.ownerId}, '메뉴 시험 요약')`;
  await A.ok('POST', `/api/meetings/${em.id}/join`);

  try {
    // ① 컴퓨터 폭: 사이드바 메뉴 → 화면
    await owner.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(BASE + '/messages');
    const menu = owner.locator('aside a[href="/meetings"], nav a[href="/meetings"]').first();
    await menu.waitFor(); assert.match(await menu.innerText(), /화상회의/);
    // 전체 시험 순서(CI 12/12)에서 메시지 화면이 다 그려지기 전에 누른 클릭이 이동 없이 끝난 적이 있음 — 대화 목록이 뜬 뒤 누르고, 10초 안에 안 가면 한 번 더
    await owner.getByRole('button', { name: '새 대화' }).first().waitFor();
    await menu.click();
    if (!(await owner.waitForURL((u) => u.pathname === '/meetings', { timeout: 10000 }).then(() => true, () => false))) await menu.click();
    await owner.waitForURL((u) => u.pathname === '/meetings');
    const home = owner.getByTestId('meetings-home'); await home.waitFor();
    // 진행 중 '참여' 띠(직원 A 가 들어와 있는 일정 회의 — 내 일정이라 보임)
    const liveRow = owner.locator('[data-testid="meetings-live-row"][data-title="메뉴 시험 — 주간 화상 점검"]'); await liveRow.waitFor();
    await liveRow.getByText(/지금 진행 중 · 일정 회의 · 1명 참여 중/).waitFor();
    assert.equal(await liveRow.getByTestId('meetings-live-join').getAttribute('href'), `/meet/${em.code}`);
    // 예정 회의 · 지난 회의(회의록 링크)
    const up = owner.locator('[data-testid="meetings-upcoming-row"][data-title="메뉴 시험 — 주간 화상 점검"]'); await up.waitFor();
    await up.getByText('진행 중', { exact: true }).waitFor();
    assert.equal(await up.getByTestId('meetings-upcoming-enter').getAttribute('href'), `/meet/${em.code}`);
    const past = owner.locator('[data-testid="meetings-past-row"][data-title="메뉴 시험 — 지난 화상 회의"]'); await past.waitFor();
    await past.getByText(/내 참여 7분/).waitFor();
    assert.equal(await past.getByTestId('meetings-past-minutes').getAttribute('href'), `/calendar?event=${old}`);
    await clean(owner, '화상회의 화면 1366');
    // [바로 회의 시작] → 주소 · 복사
    await owner.getByTestId('meetings-start-now').click();
    const url = (await owner.getByTestId('meetings-made-url').innerText()).trim();
    assert.match(url, /\/meet\/[A-Za-z0-9_-]{16,40}$/, '회의 주소');
    await owner.getByTestId('meetings-copy').click();
    await owner.getByText('회의 주소를 복사했습니다').first().waitFor();
    assert.equal(await owner.evaluate(() => navigator.clipboard.readText()).catch(() => url), url, '복사한 글 = 회의 주소');
    await owner.getByTestId('meetings-share').waitFor();
    assert.equal(await owner.getByTestId('meetings-enter').getAttribute('href'), new URL(url).pathname);
    await owner.getByText('회의 주소를 복사했습니다').first().waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
    await clean(owner, '바로 시작 뒤 1366');
    await owner.screenshot({ path: `${SHOTS}/1204-meetings.png`, fullPage: true });
    await owner.setViewportSize({ width: 390, height: 844 });
    await home.waitFor(); await up.waitFor();
    assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth <= 390), '390 가로 넘침 없음');
    await clean(owner, '화상회의 화면 390');
    await owner.screenshot({ path: `${SHOTS}/1204-meetings-390.png`, fullPage: true });
    await owner.setViewportSize({ width: 1366, height: 900 });

    // ② 빈 상태: 회의가 하나도 없는 사람(다른 지점 직원)
    const c = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
    try {
      const [name, value] = ctx.staffB.client.cookie.split('=');
      await c.addCookies([{ name, value, url: BASE }]);
      const pb = await c.newPage();
      await pb.goto(BASE + '/meetings'); await pb.getByTestId('meetings-home').waitFor();
      await pb.locator('#wos-intro').waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {}); // 새 창의 실행 애니메이션(약 1초)이 걷힌 뒤에 확인
      const mine = await ctx.staffB.client.ok('GET', '/api/meetings'); // 앞 단계가 이 사람에게 회의를 남겼다면 그 칸은 빈 상태가 아님
      await pb.getByTestId('meetings-upcoming').waitFor(); await pb.getByTestId('meetings-past').waitFor();
      if (!mine.upcoming.length) await pb.getByText('예정된 화상회의가 없습니다').waitFor();
      if (!mine.past.length) await pb.getByText('아직 지난 회의가 없습니다').waitFor();
      assert.equal(await pb.locator('[data-testid="meetings-live-row"][data-title="메뉴 시험 — 주간 화상 점검"]').count(), 0, '볼 수 없는 회의의 참여 띠 없음');
      assert.ok(!(await pb.content()).includes('메뉴 시험 — 주간 화상 점검'), '남의 일정 회의 이름이 없음');
      await clean(pb, '빈 상태 1366');
      await pb.setViewportSize({ width: 390, height: 844 }); await pb.getByTestId('meetings-past').waitFor();
      await clean(pb, '빈 상태 390');
      await pb.screenshot({ path: `${SHOTS}/1204-meetings-empty-390.png`, fullPage: true });
    } finally { await c.close(); }

    // ③ 휴대폰(직원 A): 프로필 메뉴에 '화상회의' → 예정 회의 줄 · 진행 중 띠
    await staff.goto(BASE + '/tasks');
    await staff.getByTestId('profile-menu').click();
    const sheetLink = staff.getByTestId('profile-links').locator('a[href="/meetings"]').filter({ hasText: '화상회의' });
    await sheetLink.waitFor(); await sheetLink.click();
    await staff.waitForURL((u) => u.pathname === '/meetings');
    await staff.getByTestId('meetings-home').waitFor();
    await staff.locator('[data-testid="meetings-upcoming-row"][data-title="메뉴 시험 — 주간 화상 점검"]').waitFor();
    await staff.locator('[data-testid="meetings-live-row"][data-title="메뉴 시험 — 주간 화상 점검"]').waitFor();
    assert.equal(await staff.locator('[data-testid="meetings-past-row"][data-title="메뉴 시험 — 지난 화상 회의"]').count(), 0, '들어간 적 없는 회의는 지난 회의에 없음');
    await clean(staff, '휴대폰 화상회의 화면');

    // ④ 대화방 머리 [회의]: 확인 → 방에 회의 주소 메시지 → 바로 회의 화면
    const dm = (await ctx.owner.ok('POST', '/api/chat/rooms', { kind: 'dm', userId: ctx.staffB.id })).id;
    await owner.goto(`${BASE}/messages?room=${dm}`);
    const btn = owner.getByTestId('chat-meeting'); await btn.waitFor();
    await clean(owner, '대화방 머리 1366');
    await owner.setViewportSize({ width: 390, height: 844 }); await btn.waitFor();
    await clean(owner, '대화방 머리 390');
    await owner.setViewportSize({ width: 1366, height: 900 }); await btn.waitFor();
    await btn.click();
    await owner.getByTestId('confirm-message').getByText('이 대화방에 회의 주소를 올리고 바로 회의에 들어갑니다.').waitFor();
    await owner.getByTestId('confirm-ok').click();
    await owner.waitForURL((u) => /^\/meet\/[A-Za-z0-9_-]{16,40}$/.test(u.pathname), { timeout: 20000 });
    const code = new URL(owner.url()).pathname.split('/').pop();
    await owner.getByText('1:1 화상회의').first().waitFor({ timeout: 15000 });
    const msgs = await sql`select body from chat_messages where room_id = ${dm} and deleted_at is null`;
    assert.equal(msgs.length, 1); assert.ok(msgs[0].body.includes(`/meet/${code}`), '회의 주소가 방에 메시지로');
    const [rm] = await sql`select kind, room_id from meetings where code = ${code}`;
    assert.deepEqual([rm.kind, rm.room_id], ['room', dm]);
    // 방에 올라온 주소는 누르면 열리는 링크
    await owner.goto(`${BASE}/messages?room=${dm}`);
    await owner.locator(`a[href$="/meet/${code}"]`).first().waitFor();

    // ⑤ 사용량·요금제: 이번 달 화상회의 사용 · 플랫폼 운영: 포함량 대비 %
    await owner.goto(BASE + '/admin/usage');
    const card = owner.getByTestId('meeting-usage'); await card.waitFor();
    await card.getByText('이번 달 화상회의 사용').waitFor();
    assert.match((await owner.getByTestId('meeting-usage-minutes').innerText()).trim(), /\d+분/);
    await owner.getByTestId('meeting-usage-prev').waitFor();
    await card.scrollIntoViewIfNeeded();
    await clean(owner, '사용량 화면 1366');
    await owner.setViewportSize({ width: 390, height: 844 }); await card.waitFor(); await card.scrollIntoViewIfNeeded();
    await clean(owner, '사용량 화면 390');
    await owner.setViewportSize({ width: 1366, height: 900 });
    await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
    await owner.goto(BASE + '/platform?tab=company');
    const pm = owner.getByTestId('platform-meeting-usage'); await pm.waitFor();
    await pm.scrollIntoViewIfNeeded();
    assert.match((await owner.getByTestId('platform-meeting-pct').innerText()).trim(), /포함량 대비 \d+%/);
    assert.equal(await owner.getByTestId('platform-meeting-minutes').inputValue(), '5000', '기본 포함량 5,000분');
    assert.equal(await owner.getByTestId('platform-meeting-gb').inputValue(), '50', '기본 포함량 50GB');
    await pm.getByTestId('platform-meeting-tenants').waitFor();
    await clean(owner, '플랫폼 화상회의 사용량 1366');
    await owner.getByTestId('platform-meeting-minutes').fill('6000');
    await owner.getByTestId('platform-meeting-save').click();
    await owner.getByText('포함량을 바꿨습니다').first().waitFor();
    assert.deepEqual((await sql`select value from app_settings where key = 'meeting_included'`)[0].value, { minutes: 6000, gb: 50 });
    await owner.screenshot({ path: `${SHOTS}/1204-meeting-usage-platform.png` });
    await owner.setViewportSize({ width: 390, height: 844 }); await pm.waitFor(); await pm.scrollIntoViewIfNeeded();
    await clean(owner, '플랫폼 화상회의 사용량 390');
    await owner.setViewportSize({ width: 1366, height: 900 });
  } finally {
    await sql`update users set platform_admin = ${!!wasAdmin} where id = ${ctx.ownerId}`;
    await sql`delete from app_settings where key in ('meeting_included', 'meeting_usage_alert')`;
    await A.req('POST', `/api/meetings/${em.id}/seen`, { leave: true }).catch(() => {});
  }
}
