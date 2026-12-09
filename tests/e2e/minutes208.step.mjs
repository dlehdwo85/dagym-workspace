// #208 AI 회의록 잘 보이게(가짜 엔진·가짜 받아쓰기·가짜 AI — 구조 시험 통과, 실제 연동 미확인)
// ① 회의 화면 아래 [회의록] → 동의 화면(알렸다는 확인 전에는 [녹음 시작] 꺼짐 · 1회 최대·이번 달 남은 녹음) → 녹음 시작 → 빨간 띠 '내가 녹음' · 대화창 알림 줄
// ② [지금 끝내고 회의록 만들기] → 회의록 카드(요약·결정·할 일) → 할 일 [업무로] → '업무 열기' · 녹음 파일 지움 · 띠 사라짐
// ③ 다시 녹음 중에 [회의 끝내기] → 끝 화면에서 녹음을 마저 올려 회의록 카드 · ④ 화상회의 › 지난 회의 한 줄 요약 · 이번 달 녹음 · [회의록] 창
// 화면 1366/390 겹침 0
// #217 기본은 기기 받아쓰기 — 이 단계는 녹음 받아쓰기(고급, 운영사가 켠 회사)를 켜고 [녹음 받아쓰기]를 골라 시험하고 끝나면 되돌림(기기 받아쓰기는 minutes217.step)
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

const say = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });

export async function minutes208({ owner, ctx, sql, BASE, FAKE, SHOTS }) {
  const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
  const clean = async (what) => { const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, `${what}: ${overlapText(ov)}`); };
  const t0 = new Date();
  const logs = []; const onLog = (x) => { if (x.type() === 'error') logs.push(x.text()); }; const onErr = (e) => logs.push(String(e));
  owner.on('console', onLog); owner.on('pageerror', onErr); // 실패할 때만 찍는 화면 오류(디버그용)
  await sql`insert into tenant_features (tenant, key, enabled) values ('default', 'minutes_audio', true) on conflict (tenant, key) do update set enabled = true`;
  try {
    const m = await ctx.owner.ok('POST', '/api/meetings', { kind: 'instant', title: 'E2E 208 회의록 시험' });
    const [{ code }] = await sql`select code from meetings where id = ${m.id}`;
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.goto(`${BASE}/meet/${code}`);
    await owner.getByTestId('meet-join').click();
    await owner.getByTestId('meet-room').waitFor();
    await owner.locator('[data-testid="meet-live-state"][data-state="live"]').waitFor({ timeout: 15_000 });

    // ① 동의 화면
    await owner.getByTestId('meet-minutes').click();
    const panel = owner.getByTestId('meet-minutes-panel'); await panel.waitFor();
    await panel.getByTestId('meet-minutes-consent').waitFor();
    assert.equal(await panel.getByTestId('meet-minutes-consent').getAttribute('data-mode'), 'device', '#217 기본 = 기기 받아쓰기');
    await panel.getByTestId('meet-minutes-mode-audio').click();
    await panel.locator('[data-testid="meet-minutes-consent"][data-mode="audio"]').waitFor();
    assert.match(await panel.getByTestId('meet-minutes-quota').innerText(), /1회 최대 60분 · 이번 달 회사 남은 녹음 \d+분/);
    assert.equal(await panel.getByTestId('meet-minutes-start').isDisabled(), true, '참가자에게 알렸다는 확인 전에는 못 켬');
    await clean('회의록 동의 1366');
    await owner.screenshot({ path: `${SHOTS}/208-minutes-consent.png` });
    await panel.getByTestId('meet-minutes-agree').check();
    await panel.getByTestId('meet-minutes-start').click();
    await panel.getByTestId('meet-minutes-recording').waitFor({ timeout: 10_000 });
    const banner = owner.locator('[data-testid="meet-rec-banner"][data-mine="1"]'); await banner.waitFor();
    assert.match(await banner.innerText(), /AI 회의록 녹음 중 · 내가 녹음/);
    assert.equal((await owner.getByTestId('meet-minutes').innerText()).trim(), '녹음 중', '아래 단추도 녹음 중 표시');
    assert.equal((await sql`select minutes_by from meetings where id = ${m.id}`)[0].minutes_by, ctx.ownerId, '녹음하는 사람 = 나(한 회의에 한 명)');
    const sys = await sql`select body from meeting_messages where meeting_id = ${m.id} and participant_id is null`;
    assert.ok(sys.some((x) => x.body.includes('AI 회의록 녹음을 시작했습니다')), '대화창 알림 줄로 모두에게 알림');
    await owner.screenshot({ path: `${SHOTS}/208-minutes-recording.png` });

    // ② 지금 끝내고 회의록 만들기
    await owner.waitForTimeout(6000); // 5초보다 짧으면 만들지 않음
    await queue([say(JSON.stringify({ summary: '견적 보낼 날짜를 정했습니다.\n둘째 줄', decisions: ['금요일까지 견적 보내기'], todos: [{ title: '견적서 보내기', assignee: null, due: null, detail: '두 곳' }] }))]);
    await panel.getByTestId('meet-minutes-finish').click();
    const card = panel.getByTestId('meet-minutes-card'); await card.waitFor({ timeout: 30_000 }).catch(async (e) => { console.log('PANEL:', await panel.innerText().catch(() => '?'), '\nLOGS:', logs.slice(-10).join('\n')); throw e; });
    assert.match(await card.getByTestId('meet-minutes-summary').innerText(), /견적 보낼 날짜를 정했습니다/);
    assert.match(await card.getByTestId('meet-minutes-decisions').innerText(), /금요일까지 견적 보내기/);
    await card.getByTestId('meet-minutes-todo-task').click();
    const done = card.getByTestId('meet-minutes-todo-done'); await done.waitFor();
    const taskId = (await done.getAttribute('href')).split('/').pop();
    const [t] = await sql`select title, assignee_id from tasks where id = ${taskId}`;
    assert.deepEqual([t.title, t.assignee_id], ['견적서 보내기', ctx.ownerId], '담당 후보가 없으면 누른 사람');
    const [row] = await sql`select meeting_id, duration_sec from event_minutes where meeting_id = ${m.id}`;
    assert.ok(row && row.duration_sec >= 5, '회의에 붙은 회의록');
    assert.equal((await sql`select count(*)::int c from library_files where folder = '회의 녹음' and deleted_at is null and created_by = ${ctx.ownerId} and created_at >= ${t0}`)[0].c, 0, '받아쓴 뒤 녹음 파일 지움');
    await banner.waitFor({ state: 'hidden', timeout: 10_000 });
    assert.equal((await sql`select minutes_by from meetings where id = ${m.id}`)[0].minutes_by, null, '녹음 표시 풀림');
    await clean('회의록 카드 1366');
    await owner.screenshot({ path: `${SHOTS}/208-minutes-card.png` });

    // ③ 녹음 중에 회의 끝내기 → 끝 화면에서 마저 올려 회의록
    await panel.getByTestId('meet-minutes-mode-audio').click();
    await panel.getByTestId('meet-minutes-agree').check();
    await panel.getByTestId('meet-minutes-start').click();
    await panel.getByTestId('meet-minutes-recording').waitFor({ timeout: 10_000 });
    await owner.waitForTimeout(6000);
    await queue([say(JSON.stringify({ summary: '두 번째 회의 요약입니다.', decisions: [], todos: [] }))]);
    await owner.keyboard.press('Escape').catch(() => {});
    await owner.getByTestId('meet-leave').click();
    owner.once('dialog', (dl) => dl.accept());
    await owner.getByTestId('meet-leave-panel').getByTestId('meet-leave-end').click();
    await owner.getByTestId('meet-ended').waitFor();
    const after = owner.getByTestId('meet-minutes-after'); await after.waitFor();
    await after.getByTestId('meet-minutes-card').getByText('두 번째 회의 요약입니다.').waitFor({ timeout: 30_000 });
    assert.match(await after.getByTestId('meet-minutes-after-quota').innerText(), /이번 달 녹음 \d+\/\d+분/);
    assert.equal((await sql`select count(*)::int c from event_minutes where meeting_id = ${m.id}`)[0].c, 2);
    await clean('끝 화면 회의록 1366');
    await owner.screenshot({ path: `${SHOTS}/208-minutes-after-end.png`, fullPage: true });

    // ④ 화상회의 › 지난 회의: 한 줄 요약 · 이번 달 녹음 · [회의록] 창
    await owner.goto(`${BASE}/meetings`); await owner.getByTestId('meetings-home').waitFor();
    await owner.getByTestId('meetings-minutes-quota').waitFor();
    const past = owner.locator('[data-testid="meetings-past-row"][data-title="E2E 208 회의록 시험"]'); await past.waitFor();
    assert.match(await past.getByTestId('meetings-past-summary').innerText(), /두 번째 회의 요약입니다/, '가장 새 회의록 첫 줄');
    await past.getByTestId('meetings-past-minutes').click();
    const modal = owner.getByTestId('meetings-minutes-modal'); await modal.waitFor();
    await modal.getByTestId('meet-minutes-card').nth(1).waitFor(); // 창은 바로 뜨고 회의록은 받아 온 뒤 그림
    assert.equal(await modal.getByTestId('meet-minutes-card').count(), 2, '이 회의의 회의록 2개');
    await modal.getByTestId('meet-minutes-todo-done').waitFor(); // 업무로 만든 할 일은 '업무 열기'
    await clean('지난 회의 회의록 창 1366');
    await owner.screenshot({ path: `${SHOTS}/208-meetings-minutes.png` });
    await owner.setViewportSize({ width: 390, height: 844 }); await modal.waitFor();
    await clean('지난 회의 회의록 창 390');
    await owner.screenshot({ path: `${SHOTS}/208-meetings-minutes-390.png` });
    await owner.keyboard.press('Escape');
    await owner.setViewportSize({ width: 1366, height: 900 });
  } finally {
    owner.off('console', onLog); owner.off('pageerror', onErr);
    await sql`delete from tenant_features where tenant = 'default' and key = 'minutes_audio'`; // 기본(꺼짐)으로 되돌림
  }
}
