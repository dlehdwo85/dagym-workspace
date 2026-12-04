// #217 AI 회의록 기기 받아쓰기(가짜 엔진·가짜 브라우저 음성 인식·가짜 AI — 구조 시험 통과, 실제 연동 미확인)
// ① [회의록] → 기본 = 기기 받아쓰기 동의 화면(녹음 받아쓰기 고르기 칸 없음 · 알렸다는 확인 전에는 못 켬) → [회의록 켜기] → 띠 'AI 회의록 켜짐 · 내가 켬' · 내 말 받아 적는 중
// ② 내 기기가 받아 적은 말이 5초마다 서버로 → [빼기](확인 창) = 내 말 지우고 받아쓰기 멈춤 → [넣기] = 다시 받아 적음
// ③ [지금 끝내고 회의록 만들기] → 회의록 카드 · 받아 적은 글 지움 · 녹음 한도에 안 들어감
// ④ 켜 둔 채 회의가 끝나면 '회의록 만들기 대기' → 화상회의 › 지난 회의 [회의록 만들기 대기] → [회의록 만들기]
// 화면 1366/390 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

const say = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });

/** 브라우저 음성 인식 대신: window.__say 에 넣은 문장을 '확정된 말'로 하나씩 내보냄 · window.__recOn = 받아 적는 중 */
function installFakeSpeech() {
  const w = window;
  w.__say = []; w.__recOn = false; w.__recStarts = 0;
  class FakeRec {
    constructor() { this.lang = ''; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1; this.onresult = null; this.onend = null; this.onerror = null; this.t = 0; }
    start() {
      w.__recOn = true; w.__recStarts += 1;
      this.t = setInterval(() => {
        if (!w.__say.length) return;
        const r = [{ transcript: w.__say.shift() }]; r.isFinal = true;
        this.onresult?.({ resultIndex: 0, results: [r] });
      }, 150);
    }
    stop() { clearInterval(this.t); w.__recOn = false; setTimeout(() => this.onend?.(), 0); }
    abort() { this.stop(); }
  }
  w.SpeechRecognition = FakeRec; w.webkitSpeechRecognition = FakeRec;
}

export async function minutes217({ owner, ctx, sql, BASE, FAKE, SHOTS }) {
  const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const lines = (id) => sql`select speaker, guest, body from meeting_lines where meeting_id = ${id} order by said_at, id`;
  const until = async (fn, what, ms = 15_000) => {
    const end = Date.now() + ms;
    for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`시간 초과: ${what}`); await new Promise((r) => setTimeout(r, 300)); }
  };
  const logs = []; const onLog = (x) => { if (x.type() === 'error') logs.push(x.text()); }; const onErr = (e) => logs.push(String(e));
  owner.on('console', onLog); owner.on('pageerror', onErr);
  const [{ name: me }] = await sql`select name from users where id = ${ctx.ownerId}`;
  try {
    const m = await ctx.owner.ok('POST', '/api/meetings', { kind: 'instant', title: 'E2E 217 기기 받아쓰기' });
    const [{ code }] = await sql`select code from meetings where id = ${m.id}`;
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/meet/${code}`);
    await owner.evaluate(installFakeSpeech);
    await owner.getByTestId('meet-join').click();
    await owner.getByTestId('meet-room').waitFor();
    await owner.locator('[data-testid="meet-live-state"][data-state="live"]').waitFor({ timeout: 15_000 });

    // ① 기본 = 기기 받아쓰기 동의 화면
    await owner.getByTestId('meet-minutes').click();
    const panel = owner.getByTestId('meet-minutes-panel'); await panel.waitFor();
    const consent = panel.getByTestId('meet-minutes-consent'); await consent.waitFor();
    assert.equal(await consent.getAttribute('data-mode'), 'device', '기본 = 기기 받아쓰기');
    assert.equal(await panel.getByTestId('meet-minutes-modes').count(), 0, '녹음 받아쓰기(고급)는 운영사가 켠 회사만 — 기본은 고르는 칸 없음');
    assert.match(await panel.getByTestId('meet-minutes-device-info').innerText(), /녹음 파일은 만들지 않습니다[\s\S]*손님은 동의를 고른 경우에만/);
    assert.match(await panel.getByTestId('meet-minutes-quota').innerText(), /1회 최대 3시간 · 요약 1시간에 약 \d+원\(녹음 한도에 들어가지 않음\)/);
    assert.equal(await panel.getByTestId('meet-minutes-start').isDisabled(), true, '참가자에게 알렸다는 확인 전에는 못 켬');
    assert.equal((await panel.getByTestId('meet-minutes-start').innerText()).trim(), '회의록 켜기');
    await clean('기기 받아쓰기 동의 1366');
    await owner.screenshot({ path: `${SHOTS}/217-minutes-consent.png` });
    await panel.getByTestId('meet-minutes-agree').check();
    await panel.getByTestId('meet-minutes-start').click();
    await panel.locator('[data-testid="meet-minutes-recording"][data-mode="device"]').waitFor({ timeout: 10_000 });
    const banner = owner.locator('[data-testid="meet-rec-banner"][data-mode="device"][data-mine="1"]'); await banner.waitFor();
    assert.match(await banner.innerText(), /AI 회의록 켜짐 · 내가 켬/);
    await owner.locator('[data-testid="meet-rec-banner"][data-tr="on"]').waitFor({ timeout: 10_000 });
    assert.equal((await banner.getByTestId('meet-rec-my').innerText()).trim(), '내 말 받아 적는 중');
    assert.equal((await owner.getByTestId('meet-minutes').innerText()).trim(), '회의록 켜짐', '아래 단추도 켜짐 표시');
    const [row0] = await sql`select minutes_by, minutes_mode from meetings where id = ${m.id}`;
    assert.deepEqual([row0.minutes_by, row0.minutes_mode], [ctx.ownerId, 'device']);
    const sys = await sql`select body from meeting_messages where meeting_id = ${m.id} and participant_id is null`;
    assert.ok(sys.some((x) => x.body.includes('각자 기기가 자기 말을 받아 적습니다')), '대화창 알림 줄로 모두에게 알림');
    await owner.screenshot({ path: `${SHOTS}/217-minutes-on.png` });

    // ② 내 기기가 받아 적은 말 → 서버(5초마다)
    await owner.evaluate(() => window.__say.push('러닝머신 두 대를 다음 주에 바꾸기로 했습니다', '견적은 금요일까지 받겠습니다'));
    const got = await until(async () => { const l = await lines(m.id); return l.length >= 2 && l; }, '받아 적은 말 2줄', 15_000);
    assert.deepEqual(got.map((l) => [l.speaker, l.guest, l.body]), [[me, false, '러닝머신 두 대를 다음 주에 바꾸기로 했습니다'], [me, false, '견적은 금요일까지 받겠습니다']]);
    await panel.getByTestId('meet-panel-close').click(); await panel.waitFor({ state: 'hidden' });
    await owner.getByTestId('meet-minutes').click(); await panel.waitFor();
    await panel.getByTestId('meet-minutes-lines').getByText('2줄').waitFor({ timeout: 10_000 });
    await panel.getByTestId('meet-panel-close').click(); await panel.waitFor({ state: 'hidden' });
    await clean('기기 받아쓰기 켜짐 띠 1366');

    // [빼기] = 확인 창 → 내 말 지우고 받아쓰기 멈춤
    owner.once('dialog', (dl) => dl.accept());
    await banner.getByTestId('meet-rec-mine').click();
    await owner.locator('[data-testid="meet-rec-banner"][data-tr="out"]').waitFor({ timeout: 10_000 });
    assert.equal((await banner.getByTestId('meet-rec-my').innerText()).trim(), '내 말은 빠짐');
    assert.equal((await banner.getByTestId('meet-rec-mine').innerText()).trim(), '넣기');
    await until(async () => (await lines(m.id)).length === 0, '빼기 → 내 말 지움');
    assert.equal(await owner.evaluate(() => window.__recOn), false, '빼면 내 기기 받아쓰기도 멈춤');
    const [pp] = await sql`select minutes_ok from meeting_participants where meeting_id = ${m.id} and user_id = ${ctx.ownerId}`;
    assert.equal(pp.minutes_ok, false);
    await owner.setViewportSize({ width: 390, height: 844 }); await banner.waitFor();
    await clean('기기 받아쓰기 띠(빠짐) 390');
    await owner.screenshot({ path: `${SHOTS}/217-minutes-out-390.png` });
    await owner.setViewportSize({ width: 1366, height: 900 });

    // [넣기] = 다시 받아 적음
    await banner.getByTestId('meet-rec-mine').click();
    await owner.locator('[data-testid="meet-rec-banner"][data-tr="on"]').waitFor({ timeout: 10_000 });
    await owner.evaluate(() => window.__say.push('다시 넣은 뒤에 한 말입니다', '회원 안내문은 월요일에 붙입니다'));
    await until(async () => (await lines(m.id)).length >= 2, '넣기 뒤 받아 적은 말 2줄');

    // ③ 지금 끝내고 회의록 만들기
    const usage0 = (await sql`select count(*)::int c from event_minutes where tenant = 'default' and source = 'audio'`)[0].c;
    await queue([say(JSON.stringify({ summary: '회원 안내문 붙일 날을 정했습니다.', decisions: ['안내문은 월요일'], todos: [] }))]);
    await owner.getByTestId('meet-minutes').click(); await panel.waitFor();
    await panel.getByTestId('meet-minutes-finish').click();
    const card = panel.getByTestId('meet-minutes-card');
    await card.waitFor({ timeout: 30_000 }).catch(async (e) => { console.log('PANEL:', await panel.innerText().catch(() => '?'), '\nLOGS:', logs.slice(-10).join('\n')); throw e; });
    assert.match(await card.getByTestId('meet-minutes-summary').innerText(), /회원 안내문 붙일 날을 정했습니다/);
    assert.match(await card.innerText(), /기기 받아쓰기 \d+:\d+/, '녹음이 아니므로 "녹음" 대신 "기기 받아쓰기"');
    assert.equal((await card.getByTestId('meet-minutes-text-toggle').innerText()).trim(), '받아 적은 글 보기');
    const [em] = await sql`select source, stt_model from event_minutes where meeting_id = ${m.id}`;
    assert.deepEqual([em.source, em.stt_model], ['device', 'device'], '기기 받아쓰기 회의록');
    assert.equal((await lines(m.id)).length, 0, '회의록을 만든 뒤 받아 적은 글 지움');
    assert.equal((await sql`select count(*)::int c from event_minutes where tenant = 'default' and source = 'audio'`)[0].c, usage0, '녹음 한도에 안 들어감');
    await banner.waitFor({ state: 'hidden', timeout: 10_000 });
    assert.equal((await sql`select minutes_by from meetings where id = ${m.id}`)[0].minutes_by, null, '켜짐 표시 풀림');
    assert.equal(await owner.evaluate(() => window.__recOn), false, '회의록을 만들면 받아쓰기 멈춤');
    await clean('기기 받아쓰기 회의록 카드 1366');
    await owner.screenshot({ path: `${SHOTS}/217-minutes-card.png` });

    // ④ 켜 둔 채 회의가 끝남 → 회의록 만들기 대기 → 지난 회의에서 만들기
    await panel.getByTestId('meet-minutes-agree').check();
    await panel.getByTestId('meet-minutes-start').click();
    await panel.locator('[data-testid="meet-minutes-recording"][data-mode="device"]').waitFor({ timeout: 10_000 });
    await owner.locator('[data-testid="meet-rec-banner"][data-tr="on"]').waitFor({ timeout: 10_000 });
    await owner.evaluate(() => window.__say.push('끝나기 전에 남긴 말입니다'));
    await until(async () => (await lines(m.id)).length === 1, '끝나기 전 받아 적은 말 1줄');
    await owner.goto(`${BASE}/meetings`); await owner.getByTestId('meetings-home').waitFor();
    await ctx.owner.ok('POST', `/api/meetings/${m.id}/end`, {});
    assert.equal((await lines(m.id)).length, 1, '회의가 끝나도 받아 적은 글은 만들기 대기로 남음');
    await owner.reload(); await owner.getByTestId('meetings-home').waitFor();
    assert.match(await owner.getByTestId('meetings-past').innerText(), /AI 회의록을 켜면 여기에 요약이 남습니다/);
    assert.equal(await owner.getByTestId('meetings-minutes-quota').count(), 0, '녹음 받아쓰기를 안 쓰는 회사는 "이번 달 녹음" 한도를 보이지 않음');
    const past = owner.locator('[data-testid="meetings-past-row"][data-title="E2E 217 기기 받아쓰기"]'); await past.waitFor();
    await past.getByTestId('meetings-past-pending').click();
    const modal = owner.getByTestId('meetings-minutes-modal'); await modal.waitFor();
    const pend = modal.getByTestId('meetings-minutes-pending'); await pend.waitFor();
    assert.equal(await pend.getAttribute('data-lines'), '1');
    await owner.waitForTimeout(400); // 창이 다 열린 뒤 찍음
    await clean('회의록 만들기 대기 1366');
    await owner.screenshot({ path: `${SHOTS}/217-meetings-pending.png` });
    await owner.setViewportSize({ width: 390, height: 844 }); await pend.waitFor();
    await clean('회의록 만들기 대기 390');
    await owner.setViewportSize({ width: 1366, height: 900 });
    await queue([say(JSON.stringify({ summary: '끝나고 만든 회의록입니다.', decisions: [], todos: [] }))]);
    await pend.getByTestId('meetings-minutes-pending-make').click();
    await modal.getByText('끝나고 만든 회의록입니다.').waitFor({ timeout: 30_000 });
    await pend.waitFor({ state: 'hidden', timeout: 10_000 });
    assert.equal((await sql`select count(*)::int c from event_minutes where meeting_id = ${m.id} and source = 'device'`)[0].c, 2);
    assert.equal((await lines(m.id)).length, 0);
    await owner.keyboard.press('Escape');
    await past.getByTestId('meetings-past-pending').waitFor({ state: 'hidden', timeout: 10_000 });
  } finally {
    owner.off('console', onLog); owner.off('pageerror', onErr);
  }
}
