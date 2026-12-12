// #245 후속(로컬 12/12 워크인 v7 운영 확인): ① 2장 제목이 장 글부터 '…'로 잘려 저장 → 게시 글의 온 줄로(길면 자연스러운 끊는 곳) · 못 찾으면 '…' 떼고 쉼표 앞
// ② 3장(행동 장) '01' 칸 하나에 2장 제목을 되풀이 → 다른 장이 하나뿐이면 글 핵심에서 다른 줄로, 두 칸이 안 되면 칸 없이
// ③ 다시 그린 판은 AI 사진·글 대조를 바로 다시('대조 중' → 끝나면 통과/수정 요청) — 시험 서버는 대조를 끄므로 여기선 글 규칙만(대조는 mkt-photo-audit-329)
import { test } from 'node:test';
import assert from 'node:assert/strict';
const T = await import('../../src/lib/mktCardText.ts');

test('잘린 장 제목 → 게시 글의 온 줄', () => {
  const body = '오늘 켜 둔 프로그램, 몇 개였나요?\n업무는 메신저로 받고, 결재는 종이로 올리고 계신가요\n한 화면에서 끝내 보세요';
  assert.equal(T.wholeTitle('업무는 메신저로 받고, 결재는 종이로…', body), '업무는 메신저로 받고, 결재는 종이로 올리고 계신가요');
  const long = '업무는 메신저로 받고, 결재는 종이로 올리고, 일정은 따로 적는 회사라면 한 번에 모아 보세요';
  const r = T.wholeTitle('업무는 메신저로 받고, 결재는 종이로…', long);
  assert.ok(!r.endsWith('…') && [...r].length <= 40 && r.startsWith('업무는 메신저로 받고, 결재는 종이로'), r);
  assert.equal(T.wholeTitle('업무는 메신저로 받고, 결재는 종이로…', '다른 글'), '업무는 메신저로 받고', '못 찾으면 쉼표 앞까지');
  assert.equal(T.wholeTitle('한 화면에서 끝내기', body), '한 화면에서 끝내기', "'…' 없으면 그대로");
});

test('행동 장 요점 칸: 같은 말 되풀이 없음 · 두 칸 안 되면 칸 없이', () => {
  assert.deepEqual(T.ctaPoints(['가 장 제목', '나 장 제목', '다 장 제목', '라 장 제목'], []), ['가 장 제목', '나 장 제목', '다 장 제목'], '장이 많으면 앞 장 요약');
  const t2 = '업무는 메신저로 받고, 결재는 종이로 올리고 계신가요';
  assert.deepEqual(T.ctaPoints([t2], [t2, '결재·업무를 한 화면에서', '모바일 앱으로 어디서나 확인']), ['결재·업무를 한 화면에서', '모바일 앱으로 어디서나 확인']);
  assert.deepEqual(T.ctaPoints([t2], ['업무는 메신저로 받고, 결재는 종이로…', '결재·업무를 한 화면에서']), [], '다른 줄이 하나뿐이면 칸 없이');
  assert.deepEqual(T.ctaPoints([t2], []), []);
  assert.deepEqual(T.ctaPoints([], ['알림 한곳에', t2, '결재 바로'], [t2]), ['알림 한곳에', '결재 바로'], '면 배치형: 글 핵심 중 다른 장과 같은 말은 빼고');
});
