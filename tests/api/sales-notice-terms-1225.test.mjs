// 대표 12/25: 부천일루미스테이트 공고문에는 참가자격이 있는데 워크인은 못 찾음('나. 입찰 참가 자격' — 가·나·다 머리) → 자격·현장설명회·입찰조건을 읽어 목록·상세·아침 메일에 표시.
// 순수 규칙 시험(서버·DB 없음). 공고문 문구는 실제 공고 꼴을 줄이고 단지 이름·주소·전화는 뺀 것
import { test } from 'node:test';
import assert from 'node:assert/strict';

const E = await import('../../src/lib/sales/eligibilityText.ts');
const N = await import('../../src/lib/sales/noticeTerms.ts');
const T = await import('../../src/lib/sales/bidTerms.ts');
const line = (t) => { const s = E.eligibilitySection(t); return s && E.eligibilityLine(E.eligibilityItems(s), s); };
const terms = (t) => Object.fromEntries(N.noticeTerms(t).map((x) => [x.k, x.value]));

const BUCHEON = `위탁관리업체 선정 입찰공고
1. 공동주택 현황
2. 입찰의 종류 및 낙찰방법 : 전자입찰 / 제한경쟁입찰 / 적격심사제
3. 입찰에 부치는 사항
가. 입찰내용 : 주민공동시설 위탁운영
나. 입찰 참가 자격
- 국토교통부 고시 제2024-196호 제26조(참가자격의 제한)에 해당하지 않는업체
- 공고일 기준 자본금 7억 이상인 업체
- 공고일로부터 최근 5년간 1,000세대 이상 5개 단지 이상 주민공동시설 위탁관리 실적이 있는 업체
- 생활스포츠지도사 2급 이상 보유자 10명 이상 보유 업체
다. 계약기간 : 계약일로부터 2년(24개월)
라. 운영시설 : 휘트니스
마. 운영시간
바. 배치인원 7명
- 센터장 1
4. 제출서류
1) 입찰서
2) 입찰금액의 5%이상 현금납부영수증, 입찰보증보험증권 또는 공제증권, 택일
5. 일정
개찰일
2027.01.04. (월) 18:00
입찰 담당자 PC
사업설명회
2027.01.06. (수) 20:00
6. 현장설명회
- 현장 설명회 없음 (관리사무소 확인 필)
7. 사업자 선정방법
다.낙찰자는 계약체결 시 계약금액의 10%에 해당하는 계약보증금을 납부
입    찰    서
계약기간 : 1년`;

test("부천일루미스테이트 꼴('나. 입찰 참가 자격'): 자격·현장설명회 없음·입찰조건, 다음 '다. 계약기간' 앞까지만", () => {
  const s = E.eligibilitySection(BUCHEON);
  assert.ok(s.startsWith('나. 입찰 참가 자격') && s.endsWith('10명 이상 보유 업체'), s);
  assert.equal(line(BUCHEON), '자본금 7억 이상 · 실적 최근 5년 1,000세대 이상 5개 단지 이상 주민공동시설 위탁관리(공고일 기준) · 생활스포츠지도사 2급 이상 10명 이상');
  assert.equal(N.docBriefing(BUCHEON).kind, '없음'); assert.deepEqual(N.docBriefingWhen(BUCHEON), { at: null, place: null });
  assert.deepEqual(terms(BUCHEON), { method: '제한경쟁 · 적격심사', period: '계약일로부터 2년(24개월)', staff: '7명', bond: '입찰금액의 5% 이상', perfBond: '계약금액의 10%', opening: '1/4(월) 18:00', pt: '1/6(수) 20:00' }, '뒤쪽 입찰서 서식의 계약기간 1년은 안 씀');
  assert.ok(N.noticeTerms(BUCHEON).every((x) => x.quote.length > 3), '값마다 원문 글줄');
});

test('머리 꼴 여러 가지 — 견적·연구진·계약상대자·번호 없는 머리 · 본문 문장은 머리 아님', () => {
  assert.equal(line('3. 견적 제출 자격(아래 자격을 모두 갖춘 자)\n가. 정보통신공사업 면허를 보유한 업체\n4. 기타'), '정보통신공사업 면허');
  assert.equal(line('3. 견적서 제출 참가자격(아래의 자격요건 모두 충족)\n가. 정보통신공사업 등록 업체\n4. 기타'), '정보통신공사업');
  assert.equal(line('입찰서 참가자격\n가. 자본금 3억원 이상\n나. ㈜시험사 물품공급 및 기술지원확약서 제출 가능 업체\n현장설명\n가. 없음'), '자본금 3억 이상 · ㈜시험사 물품공급 및 기술지원확약서 제출 가능 업체');
  assert.equal(line('3. 연구진 참가자격\n가. 석사 이상 학위 소지자\n4. 기타'), '석사 이상 학위 소지자');
  assert.equal(line('4. 계약상대자의 자격 조건\n가. 소프트웨어사업자 신고 업체\n5. 기타'), '소프트웨어사업자');
  assert.equal(line('3. 설명회 참가 자격\n가. 국토교통부고시 제2024-196호 제26조 1항 참가 자격의 제한에 해당되지 아니한 업체\n나. 입찰 공고일 현재로부터 최근 5년간 700세대 이상의 아파트 커뮤니티 시설 5개 단지 이상 위탁운영 실적이 있는 업체\n다. 자본금 5억 이상 업체\n4. 설명회 방식'), '자본금 5억 이상 · 실적 최근 5년 700세대 이상의 아파트 커뮤니티 시설 5개 단지 이상 위탁운영(공고일 기준)');
  assert.equal(E.eligibilitySection('8. 유의사항\n※ 입찰참가 자격이 없는 자가 제안서를 제출한 경우\n무효로 한다'), null);
  assert.equal(E.eligibilitySection('「국가를 당사자로 하는 계약에 관한 법률 시행규칙」제15조(입찰참가자격의 등록)\n고유식별정보 수집·이용 동의'), null);
});

test("실적 요건 — 줄마다 따로, 완료·기준일, 띄어 쓴 '자 본 금', 기술자 총원", () => {
  assert.equal(line('4. 입찰 참가자격\n가. 사업자선정지침 제26조에 해당하지 않는 업체\n나. 공고일 기준 자본금 5억원 이상인 업체\n다. 주민공동시설 5개 단지 이상 위탁운영 실적이 있는 업체\n라. 2,000세대 이상 공동주택 주민공동시설 운영 완료 실적이 최근 5년간 3개 단지 이상인 업체\n※ 다항 및 라항의 실적은 중복 인정한다.\n5. 기타'),
    '자본금 5억 이상 · 실적 5개 단지 이상 주민공동시설 위탁운영 · 실적 최근 5년 2,000세대 이상 3개 단지 이상 공동주택 주민공동시설 운영 완료');
  assert.match(line('8. 입찰 참가 자격에 관한 사항\n나. 자본금 5억 이상인 업체\n다. 사업실적\n1) 입찰서 제출 마감일로부터 최근 3년간 공동주택 1,000세대 이상 공동주택 주민공동시설\n(운동시설 포함) 위탁운영 실적이 제출 마감일까지 계약기간이 완료된 실적 3건 이상인 업체\n2) 입찰서 제출 마감일 현재 계약기간이 진행 중인 실적은 인정하지 아니함\n9. 무효'), /실적 최근 3년 1,000세대 이상 3건 이상 공동주택 주민공동시설 위탁운영 완료\(마감일 기준\)/);
  assert.equal(line('3. 입찰 참가자격\n다. 기술 능력 : 정보통신 고급 기술자 1명 포함 5명 이상\n라. 자 본 금 : 5억원 이상\n4. 기타'), '자본금 5억 이상 · 고급 기술자 1명 포함 5명 이상');
  assert.equal(line('3. 입찰 참가자격\n3) 정보통신 고급기술자(특급1인 포함) 4인 이상 보유업체\n4. 기타'), '고급기술자 4명 이상(특급1인 포함)');
});

test('현장설명회 — 필수·없음·임의·안 적힘, 일시·장소는 그 머리에 딸린 줄에서만', () => {
  const kind = (t) => N.docBriefing(t)?.kind ?? null;
  for (const t of ['현장설명회 없음, 개별 방문 및 현장여건 숙지', '6. 현장설명회 없음 : 필요시 개별적으로 단지 방문하여 현장 확인해야 하며', '2) 별도의 현장설명회 없으며 개별적 문의', '- 시행령에 의거 현장설명을 생략함', '나. 현장설명은 별도로 하지 않으며', '1) 현장 설명회 : 현장 방문이 필요한 업체는 공고 기간 내 개별 방문', '현장설명\n가. 없음']) assert.equal(kind(t), '없음', t);
  for (const t of ['( 현장 설명회 참여 업체만 입찰 참여 가능)', '4. 현장 설명회\n가. 일시 : 추후\n다. 참가 의무 : 있음.', '다. 참가 의무 여부 : 현장 설명회에 참가 하지 않는 업체는 참가 자격에서 배제 한다.', '나. 현장 설명회 참가업체', '현장설명회 불참 시 입찰참가 불가']) assert.equal(kind(t), '필수', t);
  assert.equal(kind('6. 요청 업체만 현장 설명 예정'), '임의'); assert.equal(kind('현장설명회 참석은 필수 아님'), '임의');
  assert.equal(kind('5. 현장 설명회\n1) 현장설명회 : 2026년 12월 22일(화요일) 14:00시, 관리사무소'), null, '필수 여부가 안 적힘');
  assert.deepEqual(N.docBriefingWhen('6. 현장설명회\n가. 일 시 : 2026년 12월 28일 (월요일) 15시\n나. 장 소 : 당 아파트 주민회의실3'), { at: '2026-12-28T15:00:00+09:00', place: '당 아파트 주민회의실3' });
  assert.deepEqual(N.docBriefingWhen('6. 현장 설명회 및 장소 : 2026년 12월 30일 오전 11시 30분 / 당 아파트 대연회장'), { at: '2026-12-30T11:30:00+09:00', place: '당 아파트 대연회장' });
  assert.equal(N.docBriefingWhen('3. 현장설명회\n가.일시: 2026. 12. 29(화). 오전 10시\n나.장소: 관리사무소').at, '2026-12-29T10:00:00+09:00');
  assert.equal(N.docBriefingWhen('1) 현장 설명회 : 필요한 업체는 개별 방문\n2) 입찰서류 접수 마감 : 2026년 12월 28일 (월요일) 12:00').at, null, '다음 번호 줄의 날짜는 설명회 날짜가 아님');
  assert.equal(N.docBriefingWhen('현장설명회 및 서류 접수 마감\n1) 입찰공고 : 2026년 12월 21일(월)\n2) 현장설명회 : 추후 안내').at, null);
});

test("화면 말 — 읽은 값은 근거와 함께, 못 읽었으면 '확인 못함(이유)' · 공고 칸으로 채움 · 짧은 줄", () => {
  const doc = { doc_terms: N.noticeTerms(BUCHEON), doc_briefing_kind: '없음', doc_briefing_label: '- 현장 설명회 없음', doc_read_at: 'x', eligibility: { text: 'x' } };
  assert.deepEqual([T.briefSay(doc).state, T.briefSay(doc).text, T.briefSay(doc).from], ['none', '없음', '공고문']);
  assert.equal(T.condShort(T.condOf(doc)), '제한경쟁 · 적격심사 · 계약 2년 · 인원 7명 · 입찰보증금 5%');
  const miss = { eligibility: { text: null, error: '첨부 공고문 없음' }, bid_bond: '입찰가격의 5% 이상 제출', award_method: '적격심사', contract_method: '제한경쟁' };
  assert.deepEqual([T.briefSay(miss).state, T.briefSay(miss).text], ['unknown', '확인 못함(첨부 공고문 없음)']);
  assert.deepEqual(T.condOf(miss).map((x) => [x.k, x.value, x.from]), [['method', '제한경쟁 · 적격심사', '공고 칸'], ['bond', '입찰금액의 5% 이상', '공고 칸']]);
  assert.equal(T.briefSay({}).text, '확인 못함(공고문을 아직 안 읽음)');
  assert.equal(T.briefSay({ doc_terms: [], doc_read_at: 'x', eligibility: { text: 'x' } }).text, '공고문에 안 적힘');
  assert.equal(T.briefSay({ doc_terms: [], doc_briefing_at: '2026-12-22T14:00:00+09:00', doc_briefing_place: '관리사무소' }).text, '12/22(화) 14:00 · 관리사무소 · 참석 필수 여부 안 적힘');
  assert.equal(T.briefSay({ doc_terms: [], doc_briefing_kind: '필수', doc_briefing_at: '2026-12-30T11:00:00+09:00', doc_briefing_place: '대연회장' }).text, '필수 · 12/30(수) 11:00 · 대연회장');
  assert.equal(T.condShort([{ k: 'staff', value: '팀장 1명, 카페+안내 2명, 골프프로 1명' }]), '인원 4명');
  assert.equal(T.condShort([{ k: 'period', value: '2027.02.25.~ 2029.02.24.(24개월)' }]), '계약 2년');
});
