// 마케팅 운영 12/13 2차 ⑤·③: 영상 장면 — 자막 줄의 기능 낱말과 맞는 화면 캡처만 그 줄에(자막 'AI가 홍보 시안' ↔ 화면 '자료실 목록' 불일치 막기),
// 소재가 모자라면 글자 카드가 뒤에 몰리지 않게 고르게. 서버 없이 장면 배정 함수만
import { test } from 'node:test';
import assert from 'node:assert/strict';

const S = await import('../../src/lib/video/slidePlan.ts');

test('자막 기능 낱말 ↔ 화면 캡처: 맞는 캡처만 그 줄에 · 없으면 실사 · 그것도 없으면 그래픽 카드', () => {
  const lines = ['견적서 쓰고 나면 홍보 글까지 또 써야 하죠', '홍보 시안은 AI가 먼저 써 둡니다', '견적서는 거래처를 고르면 바로', '자료실에 파일을 한곳에'];
  // 기능 하나뿐인 줄(홍보)이 먼저 — 3번째 줄(견적·거래처)은 견적 캡처를 1번째 줄이 먼저 가져가 그래픽 카드
  const caps = [{ id: 'lib', text: '워크인 자료실 파일 목록' }, { id: 'mkt', text: '워크인 마케팅 시안 승인함' }, { id: 'quote', text: '워크인 견적서 작성' }];
  const out = S.assignScenes(lines, caps, 0);
  assert.deepEqual(out.map((m) => m && 'cap' in m ? m.cap : m), ['quote', 'mkt', null, 'lib'], JSON.stringify(out));
  // 홍보 줄에 맞는 캡처가 없으면 자료실 캡처를 쓰지 않음 — 실사가 있으면 실사
  const out2 = S.assignScenes(['홍보 시안은 AI가 먼저 써 둡니다'], [{ id: 'lib', text: '자료실 파일 목록' }], 1);
  assert.deepEqual(out2, [{ photo: 0 }]);
  assert.deepEqual(S.assignScenes(['홍보 시안은 AI가 먼저 써 둡니다'], [{ id: 'lib', text: '자료실 파일 목록' }], 0), [null], '맞는 소재가 없으면 그래픽 카드');
  assert.deepEqual(S.topicsOf('출입 명단, 아직 손으로 지우세요?'), ['출입']);
  // 로컬 12/13(워크인 쇼츠 v4): 회의록 화면의 '3D 시안 리뷰'가 '홍보 시안' 자막·'시안, 승인함' 자막에 붙던 것 — 회의 화면이라 건너뜀
  const meet = [{ id: 'meet', text: '회의록 — 판교 카페 3D 시안 리뷰' }];
  assert.deepEqual(S.assignScenes(['홍보 시안은 AI가 먼저 써 둡니다', '키트 등록, 시안, 승인함, 게시 순서면 끝'], meet, 0), [null, null]);
  assert.deepEqual(S.assignScenes(['회의록은 자동으로 남습니다'], meet, 0), [{ cap: 'meet' }]);
  // 로컬 12/13 2차(v5): 설명에 '홍보 영상용'이 들어간 화상회의·결재·계약서 캡처가 홍보 줄에 붙던 것 · 기능을 아는 캡처가 섞이면 모르는 캡처도 기능 줄엔 안 씀
  const v5 = [{ id: 'call', text: '워크인 홍보 영상용 화면 화상 회의 예정 회의 판교 카페 시안 공유' }, { id: 'pay', text: '워크인 홍보 영상용 화면 결재 지출결의 구매' },
    { id: 'doc', text: '워크인 홍보 영상용 화면 인테리어 공사 계약서' }];
  const lines5 = ['홍보 시안은 AI가 먼저 써 둡니다', '게시는 사람이 승인한 뒤에 나가고요', '키트 등록, 시안, 승인함, 게시 순서면 끝', '하루가 가벼워집니다'];
  assert.deepEqual(S.assignScenes(lines5, v5, 0), [null, null, null, { cap: 'call' }], '홍보 줄 셋은 글자 카드, 기능 없는 줄만 캡처');
  assert.deepEqual(S.assignScenes(lines5.slice(0, 1), [...v5, { id: 'ok', text: '워크인 마케팅 승인함 화면' }], 0), [{ cap: 'ok' }]);
  assert.deepEqual(S.assignScenes(['출입 기록을 봅니다'], [{ id: 'u', text: '하이링크 앱 화면 1' }], 0), [{ cap: 'u' }], '캡처가 모두 무슨 화면인지 모르면 예전처럼');
  assert.deepEqual(S.assignScenes(['출입 기록을 봅니다'], [{ id: 'u', text: '하이링크 앱 화면 1' }, { id: 'r', text: '예약 화면' }], 0), [null], '아는 캡처가 섞이면 모르는 캡처는 기능 줄에 안 씀');
});

test('기능 낱말 없는 줄: 캡처 먼저, 다 쓰면 실사 · 소재가 모자라면 글자 카드를 고르게 섞음(뒤에 몰리지 않게)', () => {
  const lines = ['하루가 바쁘신가요', '한 번에 끝납니다', '손이 덜 갑니다', '실수가 줄어듭니다', '시간이 남습니다', '팀이 편해집니다'];
  const out = S.assignScenes(lines, [{ id: 'a', text: 'x' }, { id: 'b', text: 'y' }], 1);
  const has = out.map((m) => !!m);
  assert.equal(has.filter(Boolean).length, 3);
  assert.ok(has[4] || has[5], `뒤쪽에도 소재: ${JSON.stringify(out)}`); assert.ok(has[0] || has[1], '앞쪽에도');
  assert.deepEqual(S.assignScenes(lines.slice(0, 3), [{ id: 'a', text: 'x' }], 2).map((m) => m && ('cap' in m ? 'cap' : 'photo')), ['cap', 'photo', 'photo'], '모자라지 않으면 모두');
});
