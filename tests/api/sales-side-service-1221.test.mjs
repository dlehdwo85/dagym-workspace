// 대표 12/21: "기흥국민체육센터 전기차 충전시설 사용허가"·"시민체육센터 셔틀버스 임차 운송 용역"·"계양체육관 2층 매점 운영사업자"·"체육시설 수건·헬스복 세탁 용역"이
// 다짐 관련 공고로 올라옴 — 관련 없음("상업화했을 때도 이런 일이 발생되지 않도록"). 시설 낱말이 맞아도 실제 일이 시설 부대 용역이면 다짐 아님.
// 순수 판정 시험(서버·DB 없음) — 판정 함수 파일만 불러 봄
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

let P;
before(async () => { P = await import('../../src/lib/sales/collectors/procurement.ts'); });
const NOW = new Date('2026-12-21T03:00:00Z');

test('대표가 짚은 부대 용역 공고는 다짐 아님 — 빠진 까닭(다시 판정이 저장된 판정을 내리는 근거)이 남음', () => {
  for (const [t, w] of [
    ['기흥국민체육센터 전기차 충전시설 사용허가 입찰 공고', '전기차'],
    ['2027~2029년 시민체육센터 셔틀버스 임차 운송 용역', '셔틀'],
    ['계양체육관 2층 매점 운영사업자 선정 입찰 공고', '매점'],
    ['서울특별시중구시설관리공단 2027년 체육시설 수건·헬스복 세탁 용역 위탁', '세탁'],
    ['2027년 분포문화체육센터 세탁물 처리용역(단가계약)', '세탁'],
    ['상주국민체육센터 구내매점 사용허가 입찰 공고', '매점'],
    ['2027년 제물포구국민체육센터 셔틀버스 운영용역', '셔틀'],
    ['스포츠센터 내 용품점 및 자판기 사용수익허가', '용품점'],
  ]) {
    const f = P.matchFit(t);
    assert.equal(f.fit, null, t);
    assert.ok(f.dropped?.some((x) => x.business === '다짐' && x.why.includes(`'${w}'`) && x.why.includes('시설 부대 용역')), `${t} — ${JSON.stringify(f.dropped)}`);
    assert.equal(P.publicFacilityFit(t).hit, false, t);
  }
});

test('시설 자체 운영은 그대로 다짐 — 위탁운영 뒤에 딸린 셔틀·매점, 헬스장 위탁운영, 시설 사용수익허가', () => {
  for (const t of ['OO국민체육센터 위탁운영 및 셔틀버스 운행', 'OO구 국민체육센터 위탁운영 사업자 모집', 'OO아파트 헬스장 운영업체 선정', 'OO스포츠센터 사용수익허가', 'OO체육공원 관리위탁 운영자 모집']) {
    assert.equal(P.matchFit(t).fit, '다짐', t);
  }
  assert.equal(P.sideService('OO국민체육센터 위탁운영 및 셔틀버스 운행'), null);
  assert.equal(P.sideService('계양체육관 2층 매점 운영사업자 선정'), '매점');
});

test('하이링크 판정은 그대로 — 부대 용역 규칙은 다짐만', () => {
  assert.equal(P.matchFit('국민체육센터 출입통제 시스템 구축').fit, '하이링크');
  assert.equal(P.matchFit('커뮤니티센터 통합관리시스템 구축').fit, '하이링크');
});

test('온비드 체육시설 힌트(fit_hint)는 지금 규칙이 다짐을 뺀 공고(매점·자판기·전기차 충전)에 쓰지 않음 — 시설 임대는 그대로', () => {
  const p = (no, title) => ({ source_type: 'onbid_lease', source_external_id: no, source_url: `https://www.onbid.co.kr/x/${no}`, title, bid_category: '임대', fit_hint: '다짐', fit_words: ['체육'] });
  const plan = P.planNoticeBatch([p('S1', '계양체육관 2층 매점 운영사업자 선정 입찰 공고'), p('S2', '기흥국민체육센터 전기차 충전시설 사용허가 입찰 공고'), p('S3', '진영체육관 헬스장 사용·수익허가')], new Map(), NOW);
  const by = Object.fromEntries(plan.inserts.map(({ row }) => [row.source_external_id, row]));
  assert.deepEqual([by.S1.related, by.S1.fit_business], [false, null]);
  assert.deepEqual([by.S2.related, by.S2.fit_business], [false, null]);
  assert.deepEqual([by.S3.related, by.S3.fit_business], [true, '다짐']);
});

test('Codex PR #40 지적: 공공 시설 운영 맡김(관리위탁·수탁기관 모집) 뒤에 딸린 셔틀버스는 시설 운영 — 그대로 다짐', () => {
  for (const t of ['OO체육공원 관리위탁 및 셔틀버스 운행', 'OO국민체육센터 수탁기관 모집 및 셔틀버스 운행']) {
    assert.equal(P.sideService(t), null, t);
    assert.equal(P.matchFit(t).fit, '다짐', t);
  }
  assert.equal(P.sideService('OO체육센터 셔틀버스 운행 관리위탁'), '셔틀', '맡기는 대상이 셔틀 운행이면 부대 용역');
});

test('운영 다시 판정(12/21 새벽)에서 남은 공고: 레포츠 시설 세탁물 용역도 다짐 아님', () => {
  const f = P.matchFit('2027년 창원레포츠파크 선수숙소 세탁물 위탁관리 용역');
  assert.equal(f.fit, null); assert.ok(f.dropped?.some((x) => x.business === '다짐' && x.why.includes('세탁')));
});

test('대표 12/21 "기계설비 유지관리 위탁도 표기됩니다": 시설 관리 용역(기계설비·소방·전기안전·청소·경비·미화·방역·정화조·잔디)은 다짐 아님', () => {
  for (const [t, w] of [['[강원] 기계설비유지관리위탁 및 성능점검업체 선정공고', '기계설비'], ['2027년 도솔공원 소방시설 안전관리 위탁용역', '소방'], ['2027~2028년도 천안북부스포츠센터 청소 및 경비 위탁관리 용역', '청소'],
    ['(재공고)2027년 점동파크골프장 이동식 화장실 정화조 분뇨수거 위탁관리 용역', '정화조'], ['2027년 팔마스포츠센터 전기안전관리 대행 용역', '전기안전'], ['2027년 체육시설1처 소관사업장 소방시설 유지관리 위탁용역', '소방'],
    ['(긴급)2026년 여주도시공사 체육센터 환경미화 위탁관리 용역', '미화'], ['2026년 공공체육시설 천연잔디 유지관리용역(웅진파크)', '잔디'], ['2027년 작은도서관 통합홈페이지 및 운영 실태조사 시스템 유지관리', '유지관리']]) {
    const f = P.matchFit(t);
    assert.equal(f.fit, null, t); assert.ok(f.dropped?.some((x) => x.business === '다짐' && x.why.includes(`'${w}'`)), `${t} ${JSON.stringify(f.dropped)}`);
  }
  // 아파트 공고: 저장된 공고문 본문 판정(body_fit)이 다시 다짐으로 올리지 못함
  assert.equal(P.bodyFitOf({ fit: '다짐', words: ['요가'], direct: true }, P.matchFit('[강원] 기계설비유지관리위탁 및 성능점검업체 선정공고', null, null, '공동주택')), null);
  // 시설 운영을 함께 맡기는 공고는 그대로 다짐
  for (const t of ['헬스장 청소 및 위탁운영 사업자 선정', 'OO스포츠센터 위탁운영 및 시설물 유지관리', 'OO체육공원 관리위탁 운영자 모집']) assert.equal(P.matchFit(t).fit, '다짐', t);
  // 하이링크 시스템 유지보수는 그대로 하이링크
  assert.equal(P.matchFit('2027년 안동시 청사출입통제 및 근태관리시스템 유지보수 용역').fit, '하이링크');
});

test('본문 속 낱말의 일부 "요가"(필요가·개요가)는 요가 시설이 아님 — 요가실은 그대로', () => {
  assert.equal(P.matchFit('OO아파트 위탁 관리 용역', null, '관리 인력이 필요가 있음 사업개요가 다음과 같음', '공동주택').fit, null);
  assert.equal(P.matchFit('OO아파트 주민공동시설 위탁운영', null, '요가실 운영', '공동주택').fit, '다짐');
});

test('Codex PR #45 지적: 별도 부대 사업의 운영(셔틀버스 임차 및 운영)은 시설 운영 아님 — 청소 및 위탁운영은 그대로', () => {
  for (const t of ['체육센터 셔틀버스 임차 및 운영 용역', '스포츠센터 매점 임대 및 운영 사업자 모집']) assert.equal(P.matchFit(t).fit, null, t);
  assert.equal(P.matchFit('헬스장 청소 및 위탁운영 사업자 선정').fit, '다짐');
});

test('운영 확인(12/21 05시)에서 나온 공고: 의무실·구급차 위탁운영은 시설 운영 아님', () => {
  const f = P.matchFit('2027년 창원레포츠파크 선수동 의무실 및 구급차 위탁운영');
  assert.equal(f.fit, null); assert.ok(f.dropped?.some((x) => x.business === '다짐'));
});
