// #272(데스크톱 12/09 본사 피드 시안 89f24edd 검수 ①~⑤): 카드 글·게시 글 다듬기 규칙 — 그리기·AI 없이 규칙만 확인(그림 모양은 운영에서 데스크톱 확인)
import { test } from 'node:test';
import assert from 'node:assert/strict';
const T = await import('../../src/lib/mktCardText.ts');

test('①② 목록이 아닌 문장은 번호 칸 없이 한 덩어리 · 목록일 때만 번호 칸(네 칸까지 한 장에)', () => {
  const a = T.quotePlan('운영 단계와 본사 부서를 묻습니다. 점검 주기와 시설 범위도 봅니다. 답이 구체적인지 봅니다.');
  assert.equal(a.list, false); assert.deepEqual(a.items, []);
  assert.equal(a.lead, '운영 단계와 본사 부서를 묻습니다. 점검 주기와 시설 범위도 봅니다. 답이 구체적인지 봅니다.');
  const b = T.quotePlan('네 가지만 물어보세요.\n1. 운영 단계\n2. 본사 부서\n3. 점검 주기\n4. 시설 범위');
  assert.equal(b.list, true); assert.equal(b.lead, '네 가지만 물어보세요.'); assert.deepEqual(b.items, ['운영 단계', '본사 부서', '점검 주기', '시설 범위']);
  const c = T.quotePlan('1. 운영 단계 2. 본사 부서 3. 점검 주기'); // 한 줄에 번호 셋
  assert.deepEqual(c.items, ['운영 단계', '본사 부서', '점검 주기']);
  const d = T.quotePlan('하나만 적었습니다.\n1. 운영 단계'); // 번호 줄 하나 = 목록 아님
  assert.equal(d.list, false);
});

test('③ 머리 줄: 키트 머리줄에 브랜드 이름이 있으면 작은 이름을 또 안 찍음', () => {
  assert.deepEqual(T.headPair('ACME 주식회사 시험', '시험'), { big: 'ACME 주식회사 시험', small: '' });
  assert.deepEqual(T.headPair('운영 기록', '시험'), { big: '운영 기록', small: '시험' });
  assert.deepEqual(T.headPair('', '시험'), { big: '시험', small: '' });
});

test('④ 훅을 바꿀 때 다음 줄이 이음말이면 예전 첫 줄을 둘째 줄로 남김 · 아니면 바꿔 넣기만', () => {
  const body = '제안서마다 전문 운영이라고 적혀 있습니다.\n그런데 회의에서 나오는 질문은 다릅니다.\n\n1. 운영 단계';
  const r = T.swapHook(body, '제안서마다 전문 운영이라고 적혀 있습니다.', '제안서 네 장, 무엇부터 비교할까요?');
  assert.equal(r.kept, true);
  assert.ok(r.body.startsWith('제안서 네 장, 무엇부터 비교할까요?\n제안서마다 전문 운영이라고 적혀 있습니다.\n그런데'));
  const s = T.swapHook('예전 훅입니다.\n회의에서 나오는 질문은 다릅니다.', '예전 훅입니다.', '새 훅');
  assert.equal(s.kept, false); assert.equal(s.body, '새 훅\n회의에서 나오는 질문은 다릅니다.');
  assert.equal(T.swapHook('본문', '없는 줄', '새 훅').body, '본문');
});

test('④ 번호 목록 사이 빈 줄: 섞여 있으면 뺌 · 모두 띄웠거나 모두 붙었으면 그대로', () => {
  assert.equal(T.tightLists('앞\n1. 가\n2. 나\n3. 다\n\n4. 라\n\n끝'), '앞\n1. 가\n2. 나\n3. 다\n4. 라\n\n끝');
  const spaced = '1. 가\n\n2. 나\n\n3. 다'; assert.equal(T.tightLists(spaced), spaced);
  const tight = '1. 가\n2. 나'; assert.equal(T.tightLists(tight), tight);
  assert.equal(T.tightLists('문단 하나\n\n문단 둘'), '문단 하나\n\n문단 둘');
});

test('⑤ 훅이 글 제목과 같은 이야기인지', () => {
  assert.equal(T.onTopic('점검은 누가, 얼마나 자주 오나요?', '제안서 비교, 네 가지 질문이면 됩니다'), false);
  assert.equal(T.onTopic('제안서 네 장, 무엇부터 비교할까요?', '제안서 비교, 네 가지 질문이면 됩니다'), true);
  assert.equal(T.onTopic('질문 네 개로 고르는 법', '[시험] 제안서 비교, 네 가지 질문이면 됩니다'), true); // '질문'·'질문이면'
});

test('#274 (데스크톱 12/09 ed03ae42) (a) 제목 개수 말 = 칸 수 · (b) 명사 조각 줄은 목록, 섞이면 마침표 · (c) 행동 장 브랜드 한 낱말 빼기 · (d) 앞 줄에 기대는 둘째 줄', () => {
  assert.equal(T.fixCount('이 네 가지를 물으세요', 3), '이 세 가지를 물으세요');
  assert.equal(T.fixCount('제안서 비교, 4가지 질문', 3), '제안서 비교, 3가지 질문');
  assert.equal(T.fixCount('세 가지만 보세요', 3), '세 가지만 보세요'); assert.equal(T.fixCount('한 가지 질문', 3), '한 가지 질문', '한 가지는 손대지 않음');
  const b = T.quotePlan('진단부터 개선까지 8단계\n본사 5개 전문 부서 관리\n본사 운영 담당 매주 점검');
  assert.deepEqual([b.list, b.items.length, b.lead], [true, 3, '']);
  const m = T.quotePlan('8단계로 진단합니다\n본사 5개 전문 부서');
  assert.equal(m.list, false); assert.equal(m.lead, '8단계로 진단합니다 본사 5개 전문 부서.');
  assert.deepEqual(T.ctaBodyParts(['시험', '지금 상담을 신청하세요.'], { brand: '시험', header: 'ACME 주식회사 시험', contact: '1600-0000' }), ['지금 상담을 신청하세요.']);
  assert.deepEqual(T.ctaBodyParts(['짧음'], { brand: '시험', header: '', contact: '' }), [], '네 글자 아래 조각은 뺌');
  const body = '제안서를 나란히 펴면 말이 다 같습니다\n체계적 관리, 전문 인력.\n그래서 네 가지를 물어야 합니다.';
  const r = T.swapHook(body, '제안서를 나란히 펴면 말이 다 같습니다', '제안서가 비슷할 때 던질 질문 넷');
  assert.equal(r.kept, true); assert.match(r.body, /^제안서가 비슷할 때 던질 질문 넷\n제안서를 나란히 펴면 말이 다 같습니다\n체계적 관리/);
  assert.equal(T.leansBack('이런 말은 어디에나 있습니다.'), true);
  assert.equal(T.leansBack('1. 운영 단계.'), false); assert.equal(T.leansBack('#다짐 #운영.'), false);
  assert.equal(T.leansBack('운영사는 직접 현장을 봅니다.'), false, '서술어 있는 문장은 홀로 섬');
});

test('#277 장 목록이 제목 개수보다 적으면 게시 글의 목록으로 되살림(번호 줄·물음표 줄) · 못 찾으면 null', () => {
  assert.equal(T.countOf('이 네 가지를 물으세요'), 4); assert.equal(T.countOf('제안서가 비슷할 때 던질 질문 넷'), 4); assert.equal(T.countOf('3단계로 끝'), 3); assert.equal(T.countOf('함께 비교해 보세요'), 0);
  const page = '1. 운영 단계와 본사 부서\n2. 점검 주기와 시설 범위\n3. 제안서 답이 구체적인지';
  const post = '제안서가 비슷할 때 던질 질문 넷\n제안서를 나란히 펴면 말이 다 같습니다.\n\n1) 운영 단계와 본사 부서는 어떻게 나뉘나요?\n2) 점검 주기와 시설 범위는요?\n3) 직원 교육은 누가 맡나요?\n4) 제안서 답이 구체적인지 보세요.\n\n#운영';
  assert.equal(T.restoreList('이 네 가지를 물으세요', page, post), '1. 운영 단계와 본사 부서는 어떻게 나뉘나요?\n2. 점검 주기와 시설 범위는요?\n3. 직원 교육은 누가 맡나요?\n4. 제안서 답이 구체적인지 보세요.');
  const asks = '질문 넷만 보세요.\n운영 단계와 본사 부서는?\n점검 주기와 시설 범위는?\n직원 교육은 누가?\n제안서 답이 구체적인가?';
  assert.match(T.restoreList('이 네 가지를 물으세요', page, asks) ?? '', /^1\. 운영 단계와 본사 부서는\?\n2\..*\n3\. 직원 교육은 누가\?\n4\./);
  assert.equal(T.restoreList('이 네 가지를 물으세요', page, '목록 없는 글입니다.'), null);
  assert.equal(T.restoreList('이 세 가지를 물으세요', page, post), null, '이미 맞으면 그대로');
  assert.equal(T.restoreList('이 네 가지를 물으세요', page, '1. 가격\n2. 위치\n3. 주차\n4. 시간'), null, '겹치는 칸이 없는 다른 목록은 안 씀');
  // #278 개수 없는 답 장: 글 전체 개수(want)만큼 게시 글의 답 목록으로 · 질문 목록은 답 장에 안 씀 · 장 칸이 모두 있어야
  const ans = '1. 본사 부서가 단계마다 붙습니다\n2. 주 1회 점검 기록을 드립니다\n3. 교육은 본사 강사가 맡습니다';
  const qa = post + '\n\n다짐은 이렇게 답합니다\n1. 본사 부서가 단계마다 붙습니다\n2. 주 1회 점검 기록을 드립니다\n3. 교육은 본사 강사가 맡습니다\n4. 독서실·GX까지 운영합니다';
  assert.match(T.restoreList('다짐은 이렇게 답합니다', ans, qa, 4) ?? '', /\n4\. 독서실·GX까지 운영합니다$/);
  assert.equal(T.restoreList('다짐은 이렇게 답합니다', ans, qa), null, 'want 없으면 그대로');
  assert.equal(T.restoreList('다짐은 이렇게 답합니다', ans, post, 4), null, '질문 목록은 답 장에 안 씀');
  assert.equal(T.restoreList('다짐은 이렇게 답합니다', '1. 본사 부서가 단계마다 붙습니다\n2. 전혀 다른 말입니다', qa, 4), null, '장 칸이 모두 있어야');
  // #279 답이 번호 없는 보통 문장 '두 줄 + 빈 줄 + 두 줄'(데스크톱 5판 게시 글 모양) → 장 칸 3개 뒤에 이어지는 문장 1개를 붙임 · 머리 줄·행동 권유 줄은 안 씀
  const plainPost = '제안서가 비슷할 때 던질 질문 넷\n\n1. 운영 단계는 어떻게 나뉘나요?\n2. 본사 지원 부서는 몇 곳인가요?\n3. 현장 점검은 얼마나 자주 하나요?\n4. 어떤 시설까지 맡나요?\n\n다짐의 답은 이렇습니다.\n현장 진단부터 개선까지 8단계로 운영합니다.\n본사 5개 전문 부서가 인사·노무·정산·교육·운영기획을 맡습니다.\n\n본사 운영 담당이 매주 현장을 점검합니다.\n헬스장·골프연습장·GX·독서실·카페까지 함께 맡습니다.\n\n회의 자료로 쓰실 수 있게 저장해 두세요.';
  const three = '1. 진단부터 개선까지 8단계\n2. 본사 5개 전문 부서 관리\n3. 본사 운영 담당 매주 점검';
  // #280(데스크톱 12/10 6판): 장 칸이 줄임말이면 칸 모두 게시 글의 온전한 문장으로 맞춤(줄임말 셋 + 문장 하나로 섞이지 않게)
  const full = '1. 현장 진단부터 개선까지 8단계로 운영합니다.\n2. 본사 5개 전문 부서가 인사·노무·정산·교육·운영기획을 맡습니다.\n3. 본사 운영 담당이 매주 현장을 점검합니다.\n4. 헬스장·골프연습장·GX·독서실·카페까지 함께 맡습니다.';
  assert.equal(T.restoreList('다짐은 이렇게 답합니다', three, plainPost, 4), full);
  // 앞쪽 다른 줄에 같은 낱말이 먼저 나와도(첫 줄만 잡던 6판 원인) 장 칸 순서대로 이어지는 줄 묶음을 찾음
  assert.equal(T.restoreList('다짐은 이렇게 답합니다', three, '본사 전문 부서가 따로 있는지 물으세요.\n본사 운영 담당이 매주 오는지도요.\n\n' + plainPost, 4), full);
  assert.equal(T.restoreList('다짐은 이렇게 답합니다', three, plainPost, 5), null, '다음 줄이 행동 권유면 못 채움 → 그대로');
  assert.equal(T.restoreList('다짐은 이렇게 답합니다', three, plainPost.replace('본사 5개 전문', '그 사이 다른 줄입니다.\n본사 5개 전문'), 4), null, '장 칸 사이에 다른 줄이 끼면 안 씀');
});

test('12/14 소급 검수: 소수점은 목록 번호가 아님 · 실적 숫자는 제목 개수 맞추기에서 그대로', async () => {
  // '1.5배'의 '1.'을 번호로 지워 '5배'가 되던 것
  assert.equal('1.5배 절감'.replace(T.ITEM_MARK, ''), '1.5배 절감');
  assert.equal('2.5시간 운영'.replace(T.ITEM_MARK, ''), '2.5시간 운영');
  assert.equal('1. 운영 단계'.replace(T.ITEM_MARK, ''), '운영 단계', '진짜 번호는 그대로 지움');
  assert.equal('2) 본사 부서'.replace(T.ITEM_MARK, ''), '본사 부서');
  const q = T.quotePlan('1.5배 절감됩니다\n2.5시간 더 운영합니다');
  assert.ok(!q.list || q.items.every((x) => /\d\.\d/.test(x)), '소수점 줄을 번호 목록으로 잘라 숫자를 지우지 않음');
  const S = await import('../../src/lib/video/slidePlan.ts');
  const s = S.slideScript({ title: '관리비 절감', body: '', script: ['장면 1: 1.5배 절감됩니다', '2.5시간 더 운영합니다', '3. 지금 상담하세요', '장면 4: 관리비가 줄어듭니다'] });
  assert.ok(s.lines.some((l) => l.includes('1.5배')), `1.5배 유지: ${s.lines.join(' / ')}`);
  assert.ok(s.lines.some((l) => l.includes('2.5시간')), `2.5시간 유지: ${s.lines.join(' / ')}`);
  assert.ok(!s.lines.some((l) => /^3\./.test(l)), '진짜 번호 꼬리표는 지움');
  const s2 = S.slideScript({ title: '관리비 절감', body: '', script: ['전: 비용이 늘었습니다', '후: -30% 비용으로 바뀌었습니다', '장면 3: 운영이 편해졌습니다', '장면 4: 지금 상담하세요'] });
  assert.ok(s2.lines.some((l) => l.includes('-30%')), `-30% 유지: ${s2.lines.join(' / ')}`);
  // 실적·시설 숫자는 목록 칸 수로 바꾸지 않음
  assert.equal(T.fixCount('전국 50개 단지 운영', 3), '전국 50개 단지 운영');
  assert.equal(T.fixCount('수도권 12곳 운영 중', 3), '수도권 12곳 운영 중');
  assert.equal(T.fixCount('본사 5개 전문 부서', 3), '본사 5개 전문 부서');
  assert.equal(T.fixCount('20가지 혜택', 3), '20가지 혜택');
  // 목록 개수 말은 그대로 맞춤
  assert.equal(T.fixCount('이 네 가지를 물으세요', 3), '이 세 가지를 물으세요');
  assert.equal(T.fixCount('5단계로 진단합니다', 4), '5단계로 진단합니다', '단계는 사실(인증·절차)일 수 있어 그대로');
  assert.equal(T.fixCount('5단계 위생관리 인증을 받은 네 가지 이유', 3), '5단계 위생관리 인증을 받은 세 가지 이유');
  assert.equal(T.fixCount('열두 가지 혜택', 3), '열두 가지 혜택', '열두의 두 아님');
  assert.equal(T.countOf('열두 가지 혜택'), 0);
  assert.equal(T.fixCount('전국 네 곳 운영', 3), '전국 네 곳 운영', '한글 수라도 곳·개는 실적');
  assert.equal(T.fixCount('105가지 혜택', 3), '105가지 혜택', '앞에 숫자가 붙은 05 아님');
  assert.equal(T.fixCount('전국 50개 단지에서 확인한 네 가지', 3), '전국 50개 단지에서 확인한 세 가지', '실적 숫자는 건너뛰고 목록 개수 말만');
  assert.equal(T.countOf('전국 50개 단지 운영'), 0, '실적 숫자는 목록 개수 아님');
  assert.equal('-30% 할인'.replace(T.ITEM_MARK, ''), '-30% 할인', '마이너스는 기호 아님');
  assert.equal('- 운영 단계'.replace(T.ITEM_MARK, ''), '운영 단계', '줄 머리 기호는 그대로 지움');
});
