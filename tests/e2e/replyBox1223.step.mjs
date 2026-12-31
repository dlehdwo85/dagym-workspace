// 대표 12/23 '대댓글 달려고 할 때 휴대폰에서 아래쪽 댓글 입력창이 위를 가린다 · 답글 칸이 넘어가서 가려져 안 보임':
// 긴 글은 답글 칸이 여러 줄로 늘어나 다 보임
// 대표 12/31 '휴대폰 댓글 입력 칸을 댓글란 안으로': 댓글 칸이 더는 화면 아래에 붙어 있지 않아 답글 칸을 가리지 않음 — 쓰는 동안 숨기지 않고(전에는 숨김), 두 칸이 겹치지 않는지만 확인
import assert from 'node:assert/strict';

export async function replyBox1223({ staff, ctx, BASE }) {
  const t = await ctx.owner.ok('POST', '/api/tasks', { title: '답글 칸 시험', orgUnitId: ctx.siteA, assigneeId: ctx.staffA.id, approvalRequired: false });
  await ctx.owner.ok('POST', `/api/tasks/${t.id}/comments`, { body: '리모컨 위치 공유 부탁드립니다' });
  await staff.goto(`${BASE}/tasks/${t.id}?full=1`);
  const form = staff.getByTestId('comment-form');
  await form.waitFor();
  const th = staff.getByTestId('comment-thread').first();
  await th.getByTestId('reply-open').click();
  const box = th.getByLabel('답글');
  await box.waitFor();
  assert.equal(await box.evaluate((el) => el.tagName), 'TEXTAREA');
  const h1 = (await box.boundingBox()).height;
  await box.fill('데스크에 상주할 때에는 데스크에서 보관하고 퇴근 후 근무자가 없을 경우 다목적실 내부 데스크 위에 올려놓고 퇴근하고 있었습니다');
  await staff.waitForTimeout(150);
  const h2 = (await box.boundingBox()).height;
  assert.ok(h2 > h1 + 15, `긴 글은 칸이 늘어남 ${h1} → ${h2}`);
  assert.ok(await box.evaluate((el) => el.scrollHeight <= el.clientHeight + 4), '글이 칸 안에 다 보임');
  // 대표 12/31: 댓글 입력 칸은 댓글란 안(댓글 목록 아래)에 그대로 있고 답글 칸과 겹치지 않음
  assert.equal(await form.isVisible(), true, '답글 쓰는 동안에도 댓글 입력 칸은 댓글란 안에 그대로');
  assert.notEqual(await form.evaluate((el) => getComputedStyle(el).position), 'fixed', '댓글 입력 칸이 화면 아래 고정이 아님');
  // 답글 칸을 누르면 화면이 가운데로 부드럽게 움직임 → 두 칸을 따로 재면 그사이 밀려 틀림. 한 번에 함께 재고, 움직이는 동안 0.6초를 이어서 봄
  const gaps = await form.evaluate(async (el) => {
    const out = [];
    for (const t0 = performance.now(); performance.now() - t0 < 600;) {
      out.push(Math.round(el.getBoundingClientRect().top - document.querySelector('[data-testid="reply-form"]').getBoundingClientRect().bottom));
      await new Promise((r) => requestAnimationFrame(r));
    }
    return out;
  });
  assert.ok(gaps.length > 5 && Math.min(...gaps) >= -1, `댓글 입력 칸이 답글 칸 아래에 있어 겹치지 않음 (사이 ${Math.min(...gaps)}~${Math.max(...gaps)}px, ${gaps.length}번 잼)`);
  console.log(`    답글 칸과 댓글 칸 사이 ${Math.min(...gaps)}~${Math.max(...gaps)}px(${gaps.length}번 잼)`);
  await th.getByTestId('reply-form').getByRole('button', { name: '등록' }).click();
  await th.getByText('퇴근하고 있었습니다', { exact: false }).first().waitFor();
  await form.waitFor({ state: 'visible' });
  // 대표 12/24: 답글은 처음부터 펼쳐져 보임('답글 n개 보기'를 누르지 않아도)
  await staff.reload();
  await staff.getByTestId('comment-thread').first().getByText('퇴근하고 있었습니다', { exact: false }).first().waitFor({ timeout: 10000 });
  assert.equal(await staff.getByTestId('show-replies').count(), 0, '답글 접힘 단추 없음');
  await ctx.owner.ok('PATCH', `/api/tasks/${t.id}`, { status: 'done', version: (await ctx.owner.ok('GET', `/api/tasks/${t.id}`)).task.version }).catch(() => {});
}
