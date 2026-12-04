// #207(대표 승인 12/05) 화상회의 입구 — 가짜 엔진(구조 시험, 실제 영상 연결은 운영에서 확인)
// ① 홈: 10분 안에 시작하는 화상회의 일정 → 맨 위 띠 '곧 시작'([들어가기]) · '오늘 회의' 칸 · 빠른 만들기 [바로 회의]
// ② 참석자가 들어오면 → 띠가 '지금 진행 중 · 1명 참여 중'([참여] = 회의 주소) · 칸 아래 '진행 중'
// ③ 업무 화면 [바로 회의]: 색 있는 단추(눈에 띄게) ④ 메시지 위 [메시지 | 화상회의] 전환 · 휴대폰은 화상회의 화면에서도 하단 '메시지' 탭이 켜짐
// 모든 화면 1366/390 글자·칸 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

/** 서울 날짜로 오늘 끝(내일 0시)까지 남은 분 */
const minsLeftToday = () => {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  return (new Date(`${d}T00:00:00+09:00`).getTime() + 86_400_000 - Date.now()) / 60000;
};

export async function meetEntry207({ owner, ctx, sql, BASE, SHOTS }) {
  const A = ctx.staffA.client;
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const wide = () => owner.setViewportSize({ width: 1366, height: 900 });
  const phone = () => owner.setViewportSize({ width: 390, height: 844 });
  const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
  const left = minsLeftToday();
  const TITLE = '입구 시험 — 곧 시작 회의 207';
  let ev = null; let m = null;
  // 앞 단계(메뉴·회의록 시험)가 남긴 '진행 중' 회의를 조용히 끝난 것으로 — 이 단계의 띠 줄 순서를 정해 두기 위해
  await sql`update meeting_participants set last_seen_at = now() - interval '10 minutes' where last_seen_at > now() - interval '2 minutes'`;
  try {
    await wide();
    if (left >= 15) { // 서울 자정 직전에는 '오늘 남은 일정'을 만들 자리가 없어 ①②를 건너뜀
      const cal = (await ctx.owner.ok('GET', '/api/calendars')).calendars.find((c) => c.type === 'personal').id;
      ev = (await ctx.owner.ok('POST', '/api/events', { calendarId: cal, title: TITLE, start: iso(5), end: iso(Math.min(35, left - 1)), attendeeIds: [ctx.staffA.id] })).id;
      m = (await ctx.owner.ok('PUT', `/api/events/${ev}/meeting`, { on: true })).meeting;
      const api = await ctx.owner.ok('GET', '/api/meetings?today=1');
      const bandRows = [...api.live.map((x) => x.title), ...api.today.filter((x) => x.soon).map((x) => x.title)];
      assert.ok(bandRows.indexOf(TITLE) >= 0 && bandRows.indexOf(TITLE) < 2, `띠 두 줄 안(${bandRows.join(' / ')})`);

      // ① 곧 시작
      await owner.goto(BASE + '/');
      const row = owner.locator(`[data-testid="home-meet-band-row"][data-title="${TITLE}"]`);
      await row.waitFor();
      assert.equal(await row.getAttribute('data-state'), 'soon');
      await row.getByText(/시작 · \d+분 뒤/).waitFor();
      assert.equal(await row.getByTestId('home-meet-band-join').getAttribute('href'), `/meet/${m.code}`);
      assert.match(await row.getByTestId('home-meet-band-join').innerText(), /들어가기/);
      const cell = owner.getByTestId('home-cell-meetings'); await cell.waitFor();
      assert.match(await cell.innerText(), /오늘 회의\s*[1-9]\d*\s*다음 \d{2}:\d{2}/, '오늘 회의 칸 — 숫자·다음 시각');
      assert.equal(await cell.getAttribute('href'), '/meetings');
      await owner.getByTestId('home-quick-meeting').waitFor();
      await clean('홈 띠(곧 시작) 1366');
      await owner.screenshot({ path: `${SHOTS}/207-home-soon.png` });

      // ② 참석자(직원 A)가 들어옴 → 진행 중
      assert.equal((await A.ok('POST', `/api/meetings/${m.id}/join`)).state, 'admitted');
      assert.equal((await A.ok('POST', `/api/meetings/${m.id}/seen`, {})).state, 'joined');
      await owner.reload();
      await row.waitFor();
      await owner.waitForFunction((t) => document.querySelector(`[data-testid="home-meet-band-row"][data-title="${t}"]`)?.getAttribute('data-state') === 'live', TITLE);
      await row.getByText('지금 진행 중 · 1명 참여 중').waitFor();
      assert.match(await row.getByTestId('home-meet-band-join').innerText(), /참여/);
      assert.equal(await row.getByTestId('home-meet-band-join').getAttribute('href'), `/meet/${m.code}`);
      await cell.getByText(/진행 중 [1-9]/).waitFor();
      await clean('홈 띠(진행 중) 1366');
      await owner.screenshot({ path: `${SHOTS}/207-home-live.png` });
      await phone(); await row.waitFor();
      assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth <= 390), '홈 390 가로 넘침 없음');
      await clean('홈 띠(진행 중) 390');
      await owner.screenshot({ path: `${SHOTS}/207-home-live-390.png`, fullPage: true });
      await wide();
    } else {
      await owner.goto(BASE + '/');
    }

    // 홈 빠른 만들기 [바로 회의] → 같은 창
    const tile = owner.getByTestId('home-quick-meeting'); await tile.waitFor();
    await tile.click();
    await owner.getByTestId('quick-meeting').getByText(/일정을 만들지 않고 지금 바로 화상회의를 엽니다/).waitFor();
    await owner.getByTestId('quick-meeting').getByRole('button', { name: '닫기' }).click();
    await owner.getByTestId('quick-meeting').waitFor({ state: 'hidden' });

    // ③ 업무 화면 [바로 회의] — 색 있는 단추
    await owner.goto(BASE + '/tasks');
    const open = owner.getByTestId('quick-meeting-open'); await open.waitFor();
    assert.match(await open.innerText(), /바로 회의/);
    const bg = await open.evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.ok(!/^rgba?\(255, 255, 255|rgba\(0, 0, 0, 0\)|transparent/.test(bg), `색 있는 단추(${bg})`);
    await clean('업무 화면 [바로 회의] 1366');
    await phone(); await open.waitFor();
    assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth <= 390), '업무 390 가로 넘침 없음');
    await clean('업무 화면 [바로 회의] 390');
    await owner.screenshot({ path: `${SHOTS}/207-tasks-390.png` });
    await wide();

    // ④ 메시지 위 [메시지 | 화상회의]
    await owner.goto(BASE + '/messages');
    const sw = owner.getByTestId('meet-switch'); await sw.waitFor();
    assert.equal(await owner.getByTestId('meet-switch-messages').getAttribute('aria-selected'), 'true');
    await clean('메시지 전환 1366');
    await owner.getByTestId('meet-switch-meetings').click();
    await owner.waitForURL((u) => u.pathname === '/meetings');
    await owner.getByTestId('meetings-home').waitFor();
    assert.equal(await owner.getByTestId('meet-switch-meetings').getAttribute('aria-selected'), 'true');
    await clean('화상회의 전환 1366');
    await phone(); await owner.getByTestId('meetings-home').waitFor();
    const msgTab = owner.getByTestId('mobile-tabs').locator('a[href="/messages"]'); await msgTab.waitFor();
    assert.match(await msgTab.getAttribute('class'), /font-bold/, '화상회의 화면에서도 하단 메시지 탭 켜짐');
    await clean('화상회의 전환 390');
    await owner.screenshot({ path: `${SHOTS}/207-meetings-switch-390.png` });
    await owner.getByTestId('meet-switch-messages').click();
    await owner.waitForURL((u) => u.pathname === '/messages');
    await owner.getByTestId('meet-switch').waitFor();
    await clean('메시지 전환 390');
    await owner.screenshot({ path: `${SHOTS}/207-messages-switch-390.png` });
  } finally {
    await wide();
    if (m) await A.req('POST', `/api/meetings/${m.id}/seen`, { leave: true }).catch(() => {});
    if (ev) await ctx.owner.req('DELETE', `/api/events/${ev}`).catch(() => {});
  }
}
