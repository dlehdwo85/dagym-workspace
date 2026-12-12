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

test('마케팅 운영 12/13 2차 ④: 옛 장 글 고치기 — 번호만 남은 줄·빈 체크리스트·잘린 줄', () => {
  const post = '입대의 회의 전, 위탁 업체 비교 체크리스트\n1. 시설 점검은 누가 얼마나 자주 오나요?\n2. 강사 교체 때 공백 없이 이어지나요?\n3. 매달 운영 보고서를 받나요?\n본사 점검은 매주 한 번, 담당 매니저가 직접 갑니다 — 결과는 사진과 함께 보고합니다\n#다짐';
  assert.equal(T.brokenBody('1.\n시설 점검\n2.'), true); assert.equal(T.brokenBody('시설 점검\n강사 교체'), false);
  assert.equal(T.tidyBody('1.\n시설 점검 주기\n2.\n강사 교체', post), '1. 시설 점검 주기\n2. 강사 교체', '번호 줄 + 내용 줄 = 한 줄');
  assert.equal(T.tidyBody('1.\n2.', post), '1. 시설 점검은 누가 얼마나 자주 오나요?\n2. 강사 교체 때 공백 없이 이어지나요?\n3. 매달 운영 보고서를 받나요?', '목록이 통째로 빠지면 게시 글의 번호 목록');
  assert.equal(T.tidyBody('1.\n2.', post, ['시설 점검은 누가 얼마나 자주 오나요?']), '', '다른 장이 이미 쓴 목록은 다시 쓰지 않음(대신 빈 장)');
  assert.equal(T.tidyBody('본사 점검은 매주 한 번, 담당 매니저가 직접…', post), '본사 점검은 매주 한 번, 담당 매니저가 직접 갑니다', '잘린 줄 = 게시 글의 온 문장(40자 넘으면 자연스러운 끊김)');
  assert.ok(!/…/.test(T.tidyBody('1.\n본사 점검은 매주 한 번, 담당 매니저가 직접…', post)));
  assert.equal(T.fitLine('짧은 줄'), '짧은 줄');
  // 로컬 12/13 2차: 한 줄 안에 번호만 이어 쓴 본문 · 점 없는 '1' 한 칸
  assert.equal(T.brokenBody('계약 전 이것만 확인하세요 1. 2.'), true); assert.equal(T.brokenBody('1\n시설 점검'), true);
  assert.equal(T.brokenBody('가격은 3.5만 원입니다'), false); assert.equal(T.brokenBody('1. 시설 점검 2. 강사 교체'), false);
  assert.equal(T.tidyBody('계약 전 이것만 확인하세요 1. 2.', post), '계약 전 이것만 확인하세요\n1. 시설 점검은 누가 얼마나 자주 오나요?\n2. 강사 교체 때 공백 없이 이어지나요?\n3. 매달 운영 보고서를 받나요?');
  assert.equal(T.tidyBody('1\n시설 점검 주기', post), '1. 시설 점검 주기');
  // 로컬 12/13 4차: 줄바꿈 자리에 마침표가 붙어 문장이 끊기던 것
  const q = T.quotePlan('시설 사진과 인력 소개로는\n운영 이후 차이가 안 보입니다');
  assert.equal(q.lead, '시설 사진과 인력 소개로는 운영 이후 차이가 안 보입니다');
  assert.equal(T.quotePlan('본사 5개 전문 부서 관리\n본사 운영 담당이 매주 현장을 점검합니다').lead, '본사 5개 전문 부서 관리. 본사 운영 담당이 매주 현장을 점검합니다', '명사 조각은 예전처럼 마침표');
});
