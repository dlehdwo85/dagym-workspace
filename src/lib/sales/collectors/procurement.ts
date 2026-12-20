// 입찰공고 공용 로직(영업관리 원본 supabase/functions/_shared/procurement.ts 이식, 10/21) — 다짐·하이링크 적합 분류 · 상태 · 검증 · 병합 계획.
// 순수 함수(외부 import 없음). 수집기는 ETL 필드만 갱신하고 담당자 판단(분류·대표 판단·영업 포인트)은 건드리지 않는다.
export const DAGYM_KEYWORDS = [
  '피트니스', '휘트니스', '헬스', '헬스장', '운동시설', '주민운동', '체력단련', '스포츠센터', '체육센터', '국민체육센터', '생활체육', '실내체육관', '체육시설', '수영장', '사우나', '목욕탕',
  '골프연습장', '골프장', '스크린골프', '골프', 'GX', '필라테스', '요가', '스피닝', '줌바', '커뮤니티', '주민공동시설', '주민공동', '부대복리시설', '독서실', '도서관', '작은도서관', '게스트하우스',
  '카페', '조식', '위탁운영', '운영위탁', '운영업체', '강사'] as const;
export const HILINK_KEYWORDS = ['출입통제', '출입관리', '출입시스템', '출입구축', '출입장치', '자동출입', '통합보안', '안면인식', '얼굴인식', '생체인식', '스피드게이트', '스피드 게이트', '게이트', '키오스크', '무인', '회원관리',
  '예약시스템', '예약 시스템', '예약관리시스템', '예약·결제시스템', '예약결제시스템', '통합관리시스템', '커뮤니티시스템', '커뮤니티 시스템', '커뮤니티 프로그램', '타석', '골프타석', '타석관제', '오토티업', 'RFID', '카드리더', '락커', '사물함', 'IoT',
  '출입보안', '로비폰', '공동현관 출입'] as const; // 로컬 11/27 23번(검암역 로열파크씨티푸르지오 1단지 '커뮤니티(주민공동시설) 예약관리 시스템 용역'이 관련 아님): 예약관리·예약·결제 시스템 · 185차(로컬 10/26 19:20 A3): K-apt '출입보안 시스템 구축'·'공동현관 출입카드리더기'가 빠졌다
export const NOISE_KEYWORDS = ['도장', '방수', '보수공사', '공사', '청소', '소독', '경비', '승강기', '전기', '소방', '도색', '조경', '수목', '전지', '급수', '배관', '누수', '하자', '옥상', '외벽', '주차', '차단기', 'CCTV', '보험',
  '회계감사', '감사', '변압기', '택배', '리모델링', '바닥재', '인테리어', '교체'] as const;
export const EXCLUDE_TOPICS = ['어린이집', '보육', '알뜰', '장터', '야시장', '자판기', '주차관제', '주차장', '음식물', '종량기', '재활용', '택배', '이동통신', '중계기', '헬스케어', '구내식당', '급식', '매점', '학위복', '방과후',
  '영어마을', '정보시스템', '전산', '선거', '투표', '돼지', '가축', '축산', '양돈', '농장', '개체식별', '해외연수', '바이오헬스', '헬스산업', '조기경보', '재난', '하천', '임대공실', '공실', '점포', '장서'] as const;
/** 385차(로컬 11/07 '[서울] 공동현관 로비폰 및 중계기 교체공사'가 관련 아님): 제외 주제 '중계기'는 이동통신 중계기(통신사 장비 자리 임대) —
 *  같은 제목·분류에 로비폰·공동현관·인터폰·월패드·출입이 있으면 로비폰(인터폰) 중계기라 하이링크 일이므로 제외하지 않음(norm 한 글자에 대고 봄) */
const LOBBY_CTX = /로비폰|공동현관|인터폰|월패드|비디오폰|출입/;
const excluded = (normHead: string) => EXCLUDE_TOPICS.some((k) => normHead.includes(norm(k)) && !(k === '중계기' && LOBBY_CTX.test(normHead)));
/** 로컬 11/27 30번: 제목·분류가 대표가 정한 제외 주제(어린이집·보육·장터·급식 …)인지 — 공고문 본문 판정 대상에서 뺄 때 */
export const excludedTopic = (title: string, cat?: string | null) => excluded(norm(`${title} ${cat ?? ''}`));
// #476 d: '주민 운동시설 위탁관리업체 선정'(K-apt 분류 '사업자-용역-주민운동시설의 위탁')이 중장기로 빠졌다 → 위탁 관리(업체)·시설의 위탁·위탁 업체/사업자 선정도 즉시 검토
// 191차(대표 10/27 정정): 즉시 검토 낱말을 둘로 — 다짐은 운영·위탁 낱말만(예전 '스크린골프'·'타석'은 다짐 즉시 검토가 아님), 하이링크는 시스템 낱말
export const DIRECT_OPS = /(위탁\s*운영|운영\s*위탁|운영\s*업체|운영\s*사업자|운영자|위탁\s*용역|위탁\s*관리(?:\s*업체)?|시설의\s*위탁|위탁\s*(?:업체|사업자)\s*선정)/;
const DIRECT_SYS = /(출입\s*통제|출입\s*시스템|출입시스템|출입\s*구축|출입\s*장치|자동\s*출입|통합\s*보안|안면\s*인식|얼굴\s*인식|키오스크|회원\s*관리|예약\s*(?:관리\s*|[·ㆍ/]?\s*결제\s*)?시스템|타석\s*관제|커뮤니티\s*시스템)/;
/** 191차(대표 10/27 "스크린 골프나 골프연습장 설치 및 공사는 저희가 하지 않습니다. 운영만 합니다" · "커뮤니티센터 통합관리시스템 구축 … 이건 하이링크지"):
 *  다짐 = 시설 운영·위탁운영만. 제목에 설치·시공·공사·교체·렌탈·장비·리모델링·보수·시스템·구축 같은 말이 있으면 골프·헬스·커뮤니티라도 다짐이 아님 —
 *  제목·분류에 운영·위탁·임대(사용 허가) 낱말이 함께 있을 때만 다짐. 하이링크 판정(출입·예약·회원관리·통합관리 시스템)은 그대로 */
const BUILD_RE = /설치|시공|공사|교체|렌탈|리스|장비|기구|기계|리모델링|보수|구축|시스템|납품|구입|구매|제작|도입|시설\s*개선|개선\s*공사|수선|철거|증설|이전\s*설치|조성|정비|포장|토목|세굴|인테리어|환경\s*개선|공급/; // 227차: 조성·정비·포장·토목·세굴(로컬 10/28 '파크골프장시설물조성(세굴방지공)') · 235차: 인테리어·환경개선·공급(K-apt 결과 '헬스장 인테리어업체'·'샤워실 시설 환경개선'·'빔프로젝터 공급업체')
const OPS_RE = /위탁|수탁|임대|대부|사용\s*[·ㆍ.]?\s*수익|사용\s*허가|운영(?!\s*(?:중|시스템|프로그램|솔루션|플랫폼|관리\s*(?:시스템|프로그램)|시간|비\b))/;
/** 하이링크 '타석'·'골프타석'은 시스템 낱말(관제·시스템·예약·키오스크·무인·오토티업)이 제목·분류에 있을 때만 — 스크린골프·골프연습장 타석 설치·보수 공사는 아님 */
const BAY_WORDS = new Set(['타석', '골프타석']);
const BAY_SYS = /관제|시스템|예약|키오스크|무인|오토\s*티\s*업|자동\s*티/;
/** 191차: 제목의 '커뮤니티(센터)·주민공동시설 … 시스템·프로그램' = 하이링크(예 '커뮤니티 운영 시스템 구축') — 냉난방·CCTV·방송 시스템은 아님 */
// 로컬 11/27 23번: '커뮤니티(주민공동시설) 예약관리 시스템'처럼 괄호 설명이 끼어도
const CMTY_SYS = /(?:커뮤니티|주민\s*공동\s*시설|주민\s*운동\s*시설)\s*(?:\([^)]{0,14}\))?\s*(?:센터|시설)?\s*(?:(?:통합|운영|관리|예약|결제|회원|출입)\s*[·ㆍ/]?\s*)*(?:시스템|프로그램|솔루션)/;
const WEAK = new Set(['커뮤니티', '주민공동시설', '주민공동', '부대복리시설', '카페', '강사', '골프', '게이트', '무인', '도서관', '운영업체', 'IoT', '락커', '사물함', '통합관리시스템', '편의시설']);
/** 대표 11/27(로컬 긴급 — K-apt 20261125102521723 강화 서희스타힐스 1,2단지 '입주민 편의시설 운영업체 선정'이 '관련 아님'으로 숨겨짐: 다짐 낱말이 '운영업체'뿐이라 시설 낱말이 필요했고
 *  K-apt 목록 줄이라 입찰분류 '사업자-용역-주민운동시설의 위탁'이 비어 있었다): '편의시설'은 제목에만 보고, 아파트·입주민·주민 맥락이 있고 제목·분류에 운영·위탁 낱말이 함께 있을 때만
 *  다짐 시설 낱말(약한 낱말). '편의시설물 광고'(광고판 자리)·장애인 편의시설(설치)·병원·본사·청사·휴게소 편의시설(커피전문점·세탁소 입점)은 아님. 본문의 '주민편의시설'은 보지 않음 */
export const DAGYM_TITLE_WORDS = ['편의시설'] as const;
const CONV_FAC = /편의\s*시설(?!\s*물)/;
const CONV_NOT = /장애인|병원|의료원|보건소|본사|사옥|청사|휴게소|터미널|공항|대학교|캠퍼스/;
/** 대표 11/27(로컬 02:00 — 다시 판정이 올린 미아동부센트레빌 '공용시설 미디어보드 운영업체'·'공용시설 광고게시판 운영업체' = 승강기·현관 광고 사업, 최고가낙찰·광고료 선납):
 *  제목·분류에 광고·미디어보드·게시판·전광판·디지털 사이니지가 있으면 다짐 아님(운영업체 낱말이 있어도 광고 자리 운영 — 다짐은 시설 운영만) */
export const AD_RE = /광고|미디어\s*보드|게시판|전광판|사이니지/;
/** 대표 11/27(로컬 02:00 — KG2B 경희궁 파크팰리스 '상가 락커룸 일시철거 및 재설치'가 하이링크): 락커·사물함이 철거·재설치·이설과 함께고 시스템 낱말이 없으면
 *  물건 옮기기 공사 — 하이링크(무인·스마트 락커 시스템) 아님 */
const LOCKER_WORDS = new Set(['락커', '사물함']);
const LOCKER_MOVE = /철거|재설치|이설|이전\s*설치/;
const LOCKER_SYS = /시스템|무인|스마트|키오스크|전자|RFID|카드|관제|IoT|앱/i;
const APT_CONTEXT = /아파트|단지|주민|입주|공동주택|커뮤니티|관리사무소|오피스텔|레지던스/;
const CONSTRUCTION_RE = /공사|관급자재|설계|감리|측량|폐기물|골재|건립|신축|증축|개축|철거|타일|안전진단|기술지도|시공/;
const FACILITY_SERVICE_RE = /청소|경비|소독|방역|안전점검|정기점검|점검용역|제습|공조기|냉난방|보일러|여과기|승강기/;
const OPERATION_ONLY = new Set(['위탁운영', '운영위탁', '운영업체', '강사', '조식']);
/** 227차(로컬 10/28 ①② '국회도서관 정보기기·보안관제 위탁운영'): 위탁 대상이 시설이 아니라 정보기기·전산·관제·유지관리·콜센터인 공고 */
const IT_TARGET = /정보\s*기기|전산|정보\s*(?:시스템|화|통신|보호)|보안\s*관제|관제\s*(?:시스템|센터|용역|업무)|유지\s*관리|유지\s*보수|콜\s*센터|서버|네트워크|홈페이지|소프트웨어/;
/** 대표 12/21("기흥국민체육센터 전기차 충전시설 사용허가"·"시민체육센터 셔틀버스 임차 운송 용역"·"계양체육관 2층 매점 운영사업자"·"체육시설 수건·헬스복 세탁 용역" — 관련 없음,
 *  "상업화했을 때도 이런 일이 발생되지 않도록"): 시설 낱말(체육센터·헬스·스포츠센터…)이 맞아도 실제 일이 시설 부대 용역(셔틀·차량 운행, 세탁, 매점·자판기·용품점,
 *  전기차 충전)이면 다짐 아님 — 다짐은 시설 자체의 운영. 운영 맡김 낱말(위탁운영·운영자…) 바로 앞 낱말이 부대 용역이 아니면(예 '체육센터 위탁운영 및 셔틀버스 운행',
 *  '매점 헬스장 위탁운영') 시설 운영이라 그대로. 이 규칙은 기본 회사 판정(matchFit)만 — 다른 회사는 자기 검색어·제외어와 AI 관련 확인으로(셔틀·세탁 회사도 있으므로 공용으로 빼지 않음) */
export const SIDE_SVC = /셔틀|통근\s*버스|스쿨\s*버스|버스\s*(?:임차|운행|운송)|차량\s*(?:임차|운행|운송|렌트)|운송\s*용역|운행\s*용역|세탁|매점|자판기|용품\s*(?:점|샵|판매)|판매점|전기\s*차|충전\s*(?:기|시설|소|설비|구역)|유지\s*관리|유지\s*보수|기계\s*설비|설비\s*(?:관리|점검)|성능\s*점검|소방|전기\s*안전|안전\s*관리|승강기|청소|경비|미화|방역|소독|구서|정화조|분뇨|저수조|잔디|예초|의무실|구급차|응급\s*구조/;
/** 대표 12/21 "지금 기계설비 유지관리 위탁도 표기됩니다": 시설 관리 용역(기계설비·전기·소방 유지관리, 청소·경비·미화·방역, 정화조, 잔디) — 시설 낱말이 없어도(아파트 공고) 까닭을 남겨
 *  공고문 본문 판정(body_fit)이 다시 올리지 못하게 */
const FAC_MGMT = /유지\s*관리|유지\s*보수|기계\s*설비|성능\s*점검|소방|전기\s*안전|승강기|청소|경비|미화|방역|소독|구서|정화조|분뇨|저수조/;
/** 부대 용역 시설 낱말 — 이 낱말이 있어야 부대 용역 까닭을 남김(다시 판정·온비드 힌트가 예전 판정을 내리게) */
const SIDE_FAC = /스포츠|레포츠|레저|체육|헬스|피트니스|휘트니스|수영장|골프|운동\s*시설|체력\s*단련|커뮤니티|주민\s*공동|공원|캠핑|야영|썰매|스케이트|물놀이/;
/** 제목이 시설 부대 용역이면 그 낱말(없거나 시설 운영에 딸린 것이면 null) */
export function sideService(title: string | null | undefined): string | null {
  const t = String(title ?? ''); const m = t.match(SIDE_SVC); if (!m) return null;
  // Codex PR #40 지적: 공공 시설 운영 맡김('관리위탁'·'수탁기관 모집'·'운영자 모집' — PUB_OPS)도 시설 운영으로 봄
  const ops = t.match(DIRECT_OPS) ?? t.match(PUB_OPS) ?? t.match(/운영/); // 대표 12/21: '커뮤니티 운영 및 청소'처럼 운영 뒤에 딸린 일도 시설 운영
  if (ops && ops.index != null && m.index != null) {
    const after = ops.index + ops[0].length;
    if (m.index >= after && /및|포함/.test(t.slice(after, m.index))) return null; // 시설 운영 뒤에 딸린 부대 용역('… 관리위탁 및 셔틀버스 운행')
    const before = t.slice(0, ops.index).trim().split(/\s+/).pop() ?? '';
    // Codex PR #45 지적: 셔틀·매점·세탁 같은 별도 사업의 운영('셔틀버스 임차 및 운영 용역')은 아님 — 시설 관리 일(청소·경비·소방·승강기…)과 함께 맡기는 시설 운영만
    if (before === '및' && m.index < ops.index && !/셔틀|버스|차량|운송|운행|세탁|매점|자판기|용품|판매점|전기\s*차|충전|의무실|구급차|응급/.test(m[0])) return null; // 부대 일과 시설 운영을 함께 맡김('헬스장 청소 및 위탁운영 사업자') — 시설 운영
    if (before && !SIDE_SVC.test(before) && !/^\d|년$|층$|내$|^(?:및|운행|운송|임차|용역|처리|사업|업체|관리|운영)$/.test(before)) return null; // 맡기는 대상이 시설('헬스장 위탁운영')
  }
  return m[0].replace(/\s+/g, ' ');
}
const sideWhy = (w: string) => `'${w}' — 시설 부대 용역, 시설 운영 아님`;

/** 372차 #995(로컬 21라인 대조: 나라장터 '기타' R26BK01813410 안동 '엄마까투리 상상놀이터 관리위탁 운영자 모집'이 빠짐) — 미리 보기로 시작한 규칙.
 *  381차 #1008(대표 11/07 "켜 주세요 — 단 놀이터는 우리가 위탁하지 않음"): matchFit 에 넣음(다짐). 놀이터는 시설 낱말에서 뺌 — 캠핑장·야영장·파크골프 등 나머지는 그대로.
 *  지자체·공공 시설의 관리위탁·운영자 모집 = 제목에 운영 맡김 낱말 + 시설 낱말, 설치·공사·구매·청소·경비·조경·전산 같은 낱말은 없음 */
const PUB_OPS = /(관리\s*위탁|위탁\s*관리|위탁\s*운영|운영\s*위탁|위탁\s*운영자|운영자\s*(?:모집|선정)|수탁(?:자|기관)\s*(?:모집|선정)|관리\s*운영\s*(?:위탁|자))/;
const PUB_FAC = /(어린이\s*공원|공원|캠핑장|야영장|오토\s*캠핑|체육\s*공원|파크\s*골프|골프장|체육\s*시설|체육관|체육\s*센터|수영장|생활\s*체육|스포츠\s*센터|국민\s*체육|복합\s*문화|문화\s*체육|레포츠|썰매장|스케이트장|물놀이)/g;
/** 공원·어린이공원만 있는 놀이터 공고(예 'OO공원 놀이터 관리위탁')는 놀이터 위탁 — 빼고, 체육·캠핑 같은 다른 시설이 함께 있으면 그 시설로 */
const PLAYGROUND = /놀이터/;
const PARK_ONLY = /^(?:어린이\s*공원|공원)$/;
const PUB_NOISE = /조경|수목|녹지|제초|가로수|화장실|주차|매표|발권/;
export function publicFacilityFit(title: string, cat?: string | null): { hit: boolean; ops: string | null; facility: string | null; why: string | null } {
  const t = String(title ?? ''); const head = `${t} ${cat ?? ''}`;
  const ops = t.match(PUB_OPS)?.[0] ?? null;
  let facs = [...t.matchAll(PUB_FAC)].map((m) => m[0]);
  if (PLAYGROUND.test(t)) facs = facs.filter((f) => !PARK_ONLY.test(f));
  const facility = facs[0] ?? null;
  if (!ops || !facility) return { hit: false, ops, facility, why: !ops ? '운영 맡김 낱말 없음' : PLAYGROUND.test(t) ? "'놀이터'는 위탁하지 않음" : '시설 낱말 없음' };
  if (excluded(norm(head))) return { hit: false, ops, facility, why: '제외 주제' };
  const side = sideService(t); if (side) return { hit: false, ops, facility, why: sideWhy(side) }; // 대표 12/21
  const build = t.match(BUILD_RE)?.[0] ?? t.match(CONSTRUCTION_RE)?.[0] ?? t.match(FACILITY_SERVICE_RE)?.[0] ?? t.match(PUB_NOISE)?.[0] ?? null;
  if (build) return { hit: false, ops, facility, why: `제목에 '${build}'` };
  const it = t.match(IT_TARGET)?.[0];
  if (it) return { hit: false, ops, facility, why: `위탁 대상이 '${it}'` };
  return { hit: true, ops, facility, why: null };
}

export type FitBusiness = '다짐' | '하이링크' | '다짐·하이링크';
/** dropped = 낱말은 맞았지만 191차 규칙으로 뺀 사업과 까닭(다시 판정이 예전 판정을 내릴 때 근거) */
export type FitResult = { fit: FitBusiness | null; matched: string[]; direct: boolean; dropped?: { business: '다짐' | '하이링크'; why: string }[]; pub?: true };
const norm = (s: string) => s.toUpperCase().replace(/\s+/g, '');

/** 제목·분류·내용에서 키워드를 찾아 적합 사업을 정한다(띄어쓰기 무시, 긴 단어에 포함된 짧은 단어는 하나로).
 *  인자 순서 = 제목, 분류, 본문, 그 밖(맥락 낱말). 185차(로컬 10/26 19:20 A1·A2): 제외 주제는 제목·분류만, 잡음(공사·교체…)은 제목만 본다 —
 *  K-apt 본문의 '지하주차장'·'주차관제' 한 낱말로 '출입통제장치' 공고 전체가 빠졌고, 분류 '사업자 - 공사 - 장기수선'의 '공사' 때문에 '커뮤니티센터 통합관리시스템 구축'이 빠졌다 */
export function matchFit(...texts: (string | null | undefined)[]): FitResult {
  // #522 조달 사이트 이름(나라장터·누리장터)은 제외 주제 '장터'(알뜰장터 등)가 아님 — '나라장터 공고번호 …' 가 붙은 국방 공고가 통째로 빠졌다
  // 235차: '시스템 에어컨'(냉난방기)의 '시스템'은 하이링크 시스템이 아님 — K-apt 결과 '커뮤니티 시스템 에어컨 교체설치 공사'가 하이링크로 붙었다
  const parts = texts.map((t) => String(t ?? '').replace(/나라\s*장터|누리\s*장터/g, ' ').replace(/시스템\s*에어컨/g, '에어컨'));
  const text = parts.filter(Boolean).join(' ');
  if (!text.trim()) return { fit: null, matched: [], direct: false };
  const title = String(texts[0] ?? '');
  const upper = norm(text), titleU = norm(parts[0] ?? ''), headU = norm(`${parts[0] ?? ''} ${parts[1] ?? ''}`);
  // 대표 12/21(아파트 '기계설비유지관리위탁' 공고가 본문의 '필요가'·'개요가' 속 '요가'로 다짐이 됨): 낱말 속 '요가'는 요가 아님
  const upperY = norm(text.replace(/(?:필|중|수|소|개|강|주|요)요가/g, ' '));
  const has = (k: string) => (k === '요가' ? upperY : upper).includes(norm(k));
  // 대표 12/21: 제외 주제(매점·자판기…)라도 시설 부대 용역이면 까닭을 남김 — 온비드 체육시설 힌트·다시 판정이 예전 '다짐' 판정을 내리게
  if (excluded(headU)) { const s = SIDE_FAC.test(title) ? sideService(title) : null; return { fit: null, matched: [], direct: false, ...(s ? { dropped: [{ business: '다짐' as const, why: sideWhy(s) }] } : {}) }; }
  const noisy = NOISE_KEYWORDS.some((k) => titleU.includes(norm(k)));
  const apt = APT_CONTEXT.test(text);
  // 185차 A2: '통합관리시스템'은 제목에 '커뮤니티'가 같이 있으면 강한 낱말(커뮤니티센터 통합관리시스템 = 하이링크 핵심 공고)
  const strongWord = (k: string) => !WEAK.has(k) || (k === '통합관리시스템' && titleU.includes(norm('커뮤니티')));
  const pick = (list: readonly string[]) => {
    const hits = list.filter(has);
    const uniq = hits.filter((k) => !hits.some((o) => o !== k && norm(o).includes(norm(k))));
    const strong = uniq.filter(strongWord);
    const ok = strong.length > 0 || (uniq.length > 0 && !noisy && apt);
    return ok ? uniq : [];
  };
  let d = pick(DAGYM_KEYWORDS);
  // 대표 11/27: 제목의 '편의시설'(아파트 맥락 + 운영·위탁 낱말) — 위 DAGYM_TITLE_WORDS 설명
  if (apt && CONV_FAC.test(parts[0] ?? '') && !CONV_NOT.test(parts[0] ?? '') && OPS_RE.test(`${parts[0] ?? ''} ${parts[1] ?? ''}`)) d = [...d, '편의시설'];
  let h = pick(HILINK_KEYWORDS);
  const dropped: NonNullable<FitResult['dropped']> = [];
  const head = `${parts[0] ?? ''} ${parts[1] ?? ''}`;
  // 191차: 하이링크 타석은 시스템 낱말이 함께 있을 때만 · 제목의 '커뮤니티 … 시스템' 은 하이링크
  const bayOnly = h.length > 0 && h.every((k) => BAY_WORDS.has(k));
  if (h.length && !BAY_SYS.test(head)) h = h.filter((k) => !BAY_WORDS.has(k));
  if (bayOnly && !h.length) dropped.push({ business: '하이링크', why: '타석만 있고 관제·시스템 낱말이 없음(골프 타석 설치·공사)' });
  if (!h.length && /시스템\s*에어컨/.test(`${texts[0] ?? ''} ${texts[1] ?? ''}`)) dropped.push({ business: '하이링크', why: "'시스템 에어컨'은 냉난방기 — 하이링크 시스템 아님" }); // 235차: 다시 판정이 예전 판정을 내리도록 까닭을 남김
  // 대표 11/27: 락커·사물함 철거·재설치(시스템 낱말 없음)는 하이링크 아님
  if (h.length && h.every((k) => LOCKER_WORDS.has(k)) && LOCKER_MOVE.test(head) && !LOCKER_SYS.test(head)) { dropped.push({ business: '하이링크', why: '락커·사물함 철거·재설치 공사 — 시스템 낱말 없음' }); h = []; }
  const cmty = parts[0] ? parts[0].match(CMTY_SYS)?.[0] : undefined;
  if (cmty && !h.some((k) => norm(cmty).includes(norm(k)))) h = [...h, cmty.replace(/\s+/g, ' ').trim()];
  // 191차: 다짐은 운영·위탁만 — 제목에 설치·시공·공사·교체·렌탈·장비·시스템·구축(그리고 예전 규칙의 공사·설계·청소·경비 같은 시설 서비스)이 있으면
  // 제목·분류에 운영·위탁·임대 낱말이 함께 있을 때만 남김(본문의 '위탁 운영 중인 시설'만으로는 안 됨)
  const ops = OPS_RE.test(head);
  const build = title.match(BUILD_RE)?.[0] ?? title.match(CONSTRUCTION_RE)?.[0] ?? title.match(FACILITY_SERVICE_RE)?.[0] ?? null;
  if (d.length && build && !ops) { dropped.push({ business: '다짐', why: `제목에 '${build}' — 다짐은 운영·위탁만` }); d = []; }
  // 대표 11/27: 광고 자리 운영(미디어보드·광고게시판·전광판)은 다짐 아님
  const ad = head.match(AD_RE)?.[0];
  if (d.length && ad) { dropped.push({ business: '다짐', why: `'${ad}' — 광고 사업은 다짐 아님(다짐은 시설 운영만)` }); d = []; }
  // 227차(로컬 10/28 ③): 제목에 '공사'가 없어도 업무 구분(분류)이 공사면 운영·위탁 낱말 없을 때 다짐 아님
  if (d.length && !ops && /공사/.test(parts[1] ?? '')) { dropped.push({ business: '다짐', why: '업무 구분이 공사 — 다짐은 운영·위탁만' }); d = []; }
  if (d.length && d.every((k) => OPERATION_ONLY.has(k))) d = []; // 위탁운영만으로는 시설 단어 필요
  // 227차(로컬 10/28 ①②): 시설 낱말이 약한 낱말(도서관·카페·골프)뿐이면 아파트·주민 맥락이 있어야 하고, 위탁 대상이 정보기기·전산·관제·유지관리면 다짐 아님
  // (위탁운영이 강한 낱말로 잡혀 '국회도서관 정보기기 위탁운영'이 맥락 확인 없이 다짐 즉시 검토가 됐다 — 작은도서관·체육센터 같은 강한 시설 낱말은 그대로)
  const fac = d.filter((k) => !OPERATION_ONLY.has(k));
  if (fac.length && fac.every((k) => WEAK.has(k))) {
    const it = title.match(IT_TARGET)?.[0];
    const why = !apt ? `시설 낱말이 '${fac.join('·')}'뿐이고 아파트·주민 맥락이 없음` : it ? `위탁 대상이 '${it}' — 다짐은 시설 운영만` : null;
    if (why) { dropped.push({ business: '다짐', why }); d = []; }
  }
  // 381차 #1008: 다짐 낱말이 안 잡혔고(191·227차 규칙으로 뺀 것은 그대로 뺌) 제목이 공공 시설 관리위탁·운영자 모집이면 다짐 — 운영을 맡기는 공고라 즉시 검토
  // 대표 12/21: 시설 부대 용역(셔틀·세탁·매점·자판기·전기차 충전)은 시설 낱말이 맞아도 다짐 아님
  const side = SIDE_FAC.test(title) || d.length || FAC_MGMT.test(title) ? sideService(title) : null;
  if (side) { dropped.push({ business: '다짐', why: sideWhy(side) }); d = []; }
  let pub = false;
  if (!d.length && !dropped.some((x) => x.business === '다짐')) {
    const pf = publicFacilityFit(parts[0] ?? '', parts[1] ?? null);
    if (pf.hit && pf.facility) { d = [pf.facility.replace(/\s+/g, '')]; pub = true; }
  }
  const fit: FitBusiness | null = d.length && h.length ? '다짐·하이링크' : d.length ? '다짐' : h.length ? '하이링크' : null;
  // 381차: 제목의 '관리위탁'·'운영자 모집'·'수탁기관 모집'(공공 시설 운영 맡김 낱말)도 다짐 즉시 검토
  const direct = pub || (d.length > 0 && (DIRECT_OPS.test(text) || PUB_OPS.test(parts[0] ?? ''))) || (h.length > 0 && DIRECT_SYS.test(text));
  return { fit, matched: [...d, ...h], direct: !!fit && direct, ...(dropped.length ? { dropped } : {}), ...(pub ? { pub: true as const } : {}) };
}

/** 로컬 10/24 12:20(#537 후속): 결과(낙찰·유찰) 줄 — 영업 기회가 아니라 결과. 오늘 새 공고·새 공고 수에서 빼고 '결과' 묶음으로(당일 메일·영업기회 오늘 탭·영업 홈 같은 기준) */
/** 234차: 결과를 처음 안 때 — 낙찰일(없으면 마감일)이 7일보다 오래된 결과를 이제야 안 것(K-apt 결과 목록을 고친 뒤 1년치처럼)은 그날 끝으로 남겨 당일 메일 '오늘 결과'로 한꺼번에 오르지 않게 */
export function resultAtOf(r: any, now: Date) {
  const d = String(r?.award_date ?? '').slice(0, 10).match(/^\d{4}-\d{2}-\d{2}$/)?.[0] ?? String(r?.deadline_at ?? '').slice(0, 10).match(/^\d{4}-\d{2}-\d{2}$/)?.[0];
  const end = d ? Date.parse(`${d}T23:59:59+09:00`) : NaN;
  return Number.isFinite(end) && end < now.getTime() - 7 * 864e5 ? new Date(end).toISOString() : now.toISOString();
}
export const isAwardResult = (r: any) => /낙찰|유찰/.test(String(r?.current_status ?? '')) || ['winner_name', 'award_company', 'successful_bidder'].some((k) => String(r?.[k] ?? '').trim() !== '');
/** 닫힌 공고 상태 — '마감임박'(3일 안 마감, 아직 진행 중)은 닫힘이 아님(로컬 10/24 12:58: 마감 10/26 공고가 '마감·취소'로 보였음) */
export const CLOSED_STATUS = /마감(?!임박)|종료|취소|낙찰|유찰|개찰완료/;
/** 로컬 10/24 12:58(#537 후속2): 온비드는 처분방식 임대·사용(수익)허가만 영업 대상 — 매각(재산 팔기)은 뺌. 처분방식 칸이 '매각'이거나, 공고명에 매각만 있고 임대·사용허가가 없으면 */
export function onbidSale(r: { source_type?: unknown; bid_category?: unknown; notice_type?: unknown; title?: unknown }) {
  if (String(r?.source_type ?? '') !== 'onbid_lease') return false;
  if (/매각/.test(`${r.bid_category ?? ''} ${r.notice_type ?? ''}`)) return true;
  const t = String(r.title ?? ''); return /매각/.test(t) && !/임대|대부|사용|허가/.test(t);
}
/** 공고 상태: 취소 → 취소, 낙찰자 있음 → 낙찰, 사전규격·발주계획 → 예정, 마감 지남 → 마감, 3일 이내 → 마감임박, 그 외 진행중 */
export function noticeStatus(state: string | null, deadlineAt: string | null, now: Date, opt: { winner?: string | null; sourceType?: string } = {}): string {
  if (state && /취소/.test(state)) return '취소';
  if (opt.winner) return '낙찰';
  if (state && /유찰/.test(state)) return '유찰'; // 231차: K-apt 상세 사유가 유찰
  if (opt.sourceType && /prespec|plan/.test(opt.sourceType)) return '예정';
  if (deadlineAt) { const t = Date.parse(deadlineAt); if (!Number.isNaN(t)) { if (t < now.getTime()) return '마감'; if (t - now.getTime() <= 3 * 86_400_000) return '마감임박'; } }
  return '진행중';
}
/** 21라인 공고구분: 정정·취소·재공고·긴급 — 제목·원천 구분(ntceKindNm)으로 */
export function noticeKind(title: string | null, kindName: string | null): 'new' | 'amend' | 'cancel' | 'rebid' | 'urgent' {
  const s = `${kindName ?? ''} ${title ?? ''}`;
  if (/취소/.test(s)) return 'cancel';
  if (/정정|변경/.test(s)) return 'amend';
  if (/재공고|재입찰/.test(s)) return 'rebid';
  if (/긴급/.test(s)) return 'urgent';
  return 'new';
}

export const PROCUREMENT_ETL_FIELDS = ['source_url', 'notice_file_url', 'issuer', 'title', 'region', 'notice_type', 'posted_date', 'deadline_at', 'budget_amount', 'estimated_amount', 'contract_method', 'current_status', 'task_scope',
  'bid_system', 'award_method', 'notice_state', 'facility_name', 'bid_category', 'office_phone', 'office_fax', 'office_address', 'household_count', 'fit_business', 'matched_keywords', 'related', 'attachment_urls',
  'notice_kind', 'participation_deadline_at', 'opening_at', 'demand_agency', 'region_restriction', 'industry_code', 'winner_name', 'winner_amount', 'award_date', 'files_checked_at', 'site_briefing_at', 'site_briefing_place',
  'base_amount', 'notice_no', 'winner_biz_no', 'winner_rate', 'bidders',
  // 239차(#743·#744): 참가 조건·현장설명(K-apt 상세 칸)
  'site_briefing_kind', 'bid_docs', 'credit_rating_cert', 'performance_cert', 'bid_bond', 'docs_deadline_at', 'bid_method', 'urgent_bid', 'payment_terms', 'terms_read_at',
  'result_note', 'kapt_cancel_at', 'cancel_at', 'cancel_date', 'license_limit', 'limits_read_at', 'detail_seen_at', 'deadline_src', 'agreement_close_at', 'onbid_ids'] as const; // #522 기초금액(LH fdmtlAmt·국방 기초예비가격) — 추정가격·배정예산과 따로 · #543 공고번호(바로 가는 주소가 없는 원천의 '번호 검색' 안내)
const TERMS_FIELDS = ['site_briefing_kind', 'site_briefing_at', 'site_briefing_place', 'bid_docs', 'credit_rating_cert', 'performance_cert', 'bid_bond', 'docs_deadline_at', 'bid_method', 'urgent_bid', 'payment_terms'];
export const AWARD_FIELDS = ['winner_name', 'winner_biz_no', 'winner_amount', 'award_date', 'current_status', 'winner_rate', 'bidders', 'participants', 'result_note', 'kapt_detail_at', 'kapt_detail_v'] as const; // 196차: 낙찰자 사업자번호 — 입찰 업무 '우리 회사 낙찰' 판정 · #530 낙찰률·참가 업체 수(당일 메일 결과 구역) · 231차 K-apt 상세 참여업체(대표자·전화 없음)·사유·읽은 때
export type NoticeRow = Record<string, unknown> & { source_type: string; source_external_id: string; title: string; source_url: string };

const txt = (v: unknown): string | null => { if (v == null) return null; const t = String(v).replace(/\s+/g, ' ').trim(); return t ? t : null; };
const num = (v: unknown): number | null => { if (v == null || v === '') return null; const n = Number(String(v).replace(/[,원\s]/g, '')); return Number.isFinite(n) && n >= 0 ? n : null; };
/** 낙찰률(%) — '87.745' · '87.745%' → 87.745, 0·200 넘는 값은 버림 */
const rate = (v: unknown): number | null => { if (v == null || v === '') return null; const n = Number(String(v).replace(/[%\s,]/g, '')); return Number.isFinite(n) && n > 0 && n <= 200 ? n : null; };
export const ymdOf = (v: unknown): string | null => { const m = String(v ?? '').match(/^(\d{4})-?(\d{2})-?(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
/** 387차(대표 11/10 '스케줄이 일정에 맞게 생성되지 않음' — 더샵일산퍼스트월드1단지 입찰 마감 17:00 이 캘린더에 08:00): 시간대가 붙은 시각
 *  ('…Z' · '…+00:00' · '…+0000' · DB 글자 '… 08:00:00+00')은 그 순간을 한국 시각(+09:00)으로 바꿔 씀 — 예전엔 숫자만 읽고 +09:00 을 붙여 9시간 당겨졌다.
 *  날짜만('2026-11-11')·시간대 없는 시각은 그대로 한국 시각으로 본다(끝의 '-11' 을 시간대로 읽지 않게 시각이 있을 때만) */
const ZONED = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[zZ]|[+-]\d{2}(?::?\d{2})?)$/;
export const kstIso = (d: Date) => `${new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 19)}+09:00`;
/** 시간대가 붙은 시각이면 한국 시각 ISO, 아니면 null */
export const zonedKst = (v: unknown): string | null => {
  const raw = String(v ?? '').trim(); if (!ZONED.test(raw)) return null;
  const d = new Date(raw.replace(' ', 'T').replace(/\s+(?=[zZ+-]\d*:?\d*$)/, '').replace(/([+-]\d{2})$/, '$1:00').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? null : kstIso(d);
};
/** 원천 시각(한국) → ISO(+09:00). '2026-10-21 14:00' · '20261021 1400' · '2026/10/21' 모두 · 시간대가 붙은 시각은 한국 시각으로 바꿈(387차) */
export const ts = (v: unknown): string | null => {
  const z = zonedKst(v); if (z) return z;
  const s = String(v ?? '').trim().replace(/[./]/g, '-');
  const m = s.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:[ T]?(\d{2}):?(\d{2})(?::?(\d{2}))?)?/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? '23'}:${m[5] ?? '59'}:${m[6] ?? '00'}+09:00`;
};
const phone = (v: unknown): string | null => {
  const d = String(v ?? '').replace(/[^\d]/g, '');
  if (d.length < 8 || d.length > 12) return null;
  if (d.startsWith('02')) return d.length === 9 ? `02-${d.slice(2, 5)}-${d.slice(5)}` : `02-${d.slice(2, 6)}-${d.slice(6)}`;
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : d;
};
/** 첨부 칸: 주소 문자열 또는 {name, url}(#507 후속 K-apt 첨부 목록 — 원래 파일 이름) */
const urls = (v: unknown): (string | { name: string; url: string })[] => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []).map((a: any) => {
  const u = a && typeof a === 'object' ? String(a.url ?? a.href ?? '') : String(a ?? ''); const n = a && typeof a === 'object' ? txt(a.name) : null;
  if (!(/^https?:\/\//i.test(u) || u.startsWith('/api/bids/'))) return null;
  return n ? { name: n.slice(0, 200), url: u } : u;
}).filter((x): x is string | { name: string; url: string } => x !== null).slice(0, 20);

/** 발주처 이름으로 건물 종류 짐작(373차 KG2B 미리 보기에서 옮김) — 제목의 '커뮤니티센터'·'상가 보수' 같은 말은 아파트 공고에도 흔해 발주처 이름으로(없을 때만 제목), 산업단지만 제목도 봄 */
export function kg2bIssuerKind(issuer: string | null | undefined, title = ''): '산업단지·지식산업센터' | '집합건물·상가·오피스텔' | '공동주택(추정)' {
  const s = String(issuer ?? '').trim() || title;
  if (/산업단지|산단|지식산업센터|테크노(?:파크|밸리|타워)|벤처타운|아파트형\s*공장|공단/.test(`${s} ${title}`)) return '산업단지·지식산업센터';
  if (/관리단|빌딩|오피스텔|상가|타워|프라자|플라자|스퀘어|쇼핑몰|센터/i.test(s) && !/아파트|APT|입주자\s*대표/i.test(s)) return '집합건물·상가·오피스텔';
  return '공동주택(추정)';
}
/** 판정 맥락 '공동주택' — K-apt 공고는 모두, 383차 KG2B 직접 공고(#1009)는 발주처가 산업단지·집합건물이 아니면(K-apt 와 같은 단지 관리 주체) */
export const aptContext = (r: { source_type?: unknown; issuer?: unknown; title?: unknown }): string | null => {
  const st = String(r?.source_type ?? '');
  if (st === 'kapt_bid') return '공동주택';
  return st === 'kg2b_bid' && kg2bIssuerKind(r?.issuer == null ? null : String(r.issuer), String(r?.title ?? '')) === '공동주택(추정)' ? '공동주택' : null;
};

export type NoticeValidate = { ok: true; row: NoticeRow } | { ok: false; reason: string };
/** 수집 payload → 저장 행(ETL 필드만). 적합 분류·상태·공고구분은 여기서 계산 */
/** 대표 11/27(로컬 6): 저장된 본문 판정(body_fit)을 지금 판정에 더함 — 제목·분류로 관련이 아니고 지금 규칙이 뺀 까닭도 없을 때만 */
export function bodyFitOf(bf: unknown, f0: FitResult): FitResult | null {
  const b = bf as { fit?: FitBusiness | null; words?: string[]; direct?: boolean } | null | undefined;
  // 로컬 11/27 23번: 제목 규칙이 뺀 사업(예: 다짐 — 제목에 '시스템')과 다른 사업을 본문에서 찾은 것(하이링크)은 씀
  return !f0.fit && b?.fit && !f0.dropped?.some((x) => String(b.fit).includes(x.business)) ? { fit: b.fit, matched: Array.isArray(b.words) ? b.words : [], direct: !!b.direct } : null;
}
export function validateNoticePayload(p: Record<string, unknown>, now: Date): NoticeValidate {
  const sourceType = txt(p.source_type), ext = txt(p.source_external_id), title = txt(p.title), url = txt(p.source_url);
  if (!sourceType) return { ok: false, reason: 'source_type required' };
  if (!ext) return { ok: false, reason: 'source_external_id required' };
  if (!title) return { ok: false, reason: 'title required' };
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, reason: 'source_url must be http(s)' };
  const deadline = ts(p.deadline_at); const state = txt(p.notice_state);
  const fit0 = matchFit(title, txt(p.bid_category), txt(p.task_scope), aptContext({ source_type: sourceType, issuer: p.issuer, title }));
  // #522 온비드: '스포츠센터 내 용품점 및 자판기 사용·수익허가'처럼 제외 낱말(자판기)이 섞인 체육시설 임대도 놓치지 않게 — 수집기가 준 적합 힌트
  const hint = txt(p.fit_hint) as FitBusiness | null;
  // 대표 11/27(로컬 6): 공고문 본문으로 관련이 된 공고(body_fit) — 다음 수집(제목·분류만)이 '관련 아님'으로 되돌리지 않게. 지금 규칙이 뺀 공고(광고·공사 등)는 그대로 뺌
  const bodyFit = bodyFitOf(p.body_fit, fit0);
  // 대표 12/21: 지금 규칙이 그 사업을 뺀 공고(시설 부대 용역 등)는 수집기 힌트를 쓰지 않음
  const hintOk = !!hint && !fit0.dropped?.some((x) => String(hint).includes(x.business));
  const fit: FitResult = fit0.fit ? fit0 : bodyFit ? bodyFit : !hintOk ? fit0 : { fit: hint, matched: Array.isArray(p.fit_words) ? (p.fit_words as string[]).slice(0, 5) : [], direct: false };
  const winner = txt(p.winner_name);
  const row: NoticeRow = {
    source_type: sourceType, source_external_id: ext, source_url: url, notice_file_url: txt(p.notice_file_url), issuer: txt(p.issuer), title, region: txt(p.region),
    notice_type: txt(p.notice_type) ?? (fit.fit ? '위탁운영' : '기타용역'), posted_date: ymdOf(p.posted_date), deadline_at: deadline,
    budget_amount: num(p.budget_amount), estimated_amount: num(p.estimated_amount), contract_method: txt(p.contract_method),
    current_status: noticeStatus(state, deadline, now, { winner, sourceType }), task_scope: txt(p.task_scope), bid_system: txt(p.bid_system), award_method: txt(p.award_method), notice_state: state,
    facility_name: txt(p.facility_name), bid_category: txt(p.bid_category), office_phone: phone(p.office_phone), office_fax: phone(p.office_fax), office_address: txt(p.office_address), household_count: num(p.household_count),
    fit_business: fit.fit, matched_keywords: fit.matched, related: !!fit.fit || sourceType === 'vendor_recruit', attachment_urls: urls(p.attachment_urls),
    notice_kind: noticeKind(title, state), participation_deadline_at: ts(p.participation_deadline_at), opening_at: ts(p.opening_at), demand_agency: txt(p.demand_agency), region_restriction: txt(p.region_restriction),
    industry_code: txt(p.industry_code), winner_name: winner, winner_amount: num(p.winner_amount), award_date: ymdOf(p.award_date),
    winner_biz_no: txt(p.winner_biz_no), winner_rate: rate(p.winner_rate), bidders: num(p.bidders), // 215차: 사업자번호가 저장 단계에서 빠지던 것(196차 '우리 회사 낙찰' 판정이 이름으로만 되던 원인) · #530 낙찰률·참가 수
    files_checked_at: txt(p.files_checked_at), // #507 후속: K-apt 첨부 목록을 읽은 때(다음 수집에서 다시 읽지 않음)
    site_briefing_at: ts(p.site_briefing_at), site_briefing_place: txt(p.site_briefing_place), // #510 현장설명(나라장터 dcmtgOprtnDt·Plce)
    // 239차(#743·#744 로컬 10/28 19:30·19:45): K-apt 상세의 참가 조건·현장설명(필수·임의·없음·공고문 참조) — 담당자 이름·전화는 받지 않음
    site_briefing_kind: ['필수', '임의', '없음', '공고문 참조'].includes(String(p.site_briefing_kind)) ? String(p.site_briefing_kind) : null,
    bid_docs: txt(p.bid_docs)?.slice(0, 60) ?? null, credit_rating_cert: txt(p.credit_rating_cert)?.slice(0, 40) ?? null, performance_cert: txt(p.performance_cert)?.slice(0, 40) ?? null,
    bid_bond: txt(p.bid_bond)?.slice(0, 80) ?? null, docs_deadline_at: ts(p.docs_deadline_at), bid_method: txt(p.bid_method)?.slice(0, 40) ?? null,
    urgent_bid: typeof p.urgent_bid === 'boolean' ? p.urgent_bid : null, payment_terms: txt(p.payment_terms)?.slice(0, 100) ?? null, terms_read_at: txt(p.terms_read_at), kapt_cancel_at: txt(p.kapt_cancel_at), cancel_at: txt(p.cancel_at), cancel_date: txt(p.cancel_date),
    license_limit: txt(p.license_limit)?.slice(0, 300) ?? null, limits_read_at: txt(p.limits_read_at), detail_seen_at: txt(p.detail_seen_at), // #743 나라장터 면허(업종) 제한 · 제한을 읽은 때 — 읽은 때는 ISO(UTC) 그대로 — ts() 는 서울 시각으로 봄
    base_amount: num(p.base_amount),
    // 259차: 마감이 API 입찰 마감이 아닐 때 — 'agreement' 공동수급협정 마감(임시) · 'doc' 공고문에서 읽은 제출 마감 / 공동수급협정 마감(따로 보임)
    deadline_src: p.deadline_src === 'agreement' || p.deadline_src === 'doc' ? p.deadline_src : null, agreement_close_at: ts(p.agreement_close_at),
    ...(txt(p.prespec_no) ? { prespec_no: txt(p.prespec_no) } : {}), ...(txt(p.bid_notice_nos) ? { bid_notice_nos: txt(p.bid_notice_nos)!.slice(0, 300) } : {}), // #228 사전규격 등록번호(본 공고 쪽)·입찰공고번호 목록(사전규격 쪽) — 같은 사업 카드 잇기
    // #261(로컬 12/09): 온비드 번호들(온비드공고번호·공매번호·공고관리번호 등) — 공고 상세 바로가기·첨부 목록에 씀. 예전에는 여기서 빠져 저장되지 않았음
    ...(onbidIdsOf(p.onbid_ids) ? { onbid_ids: onbidIdsOf(p.onbid_ids) } : {}),
    notice_no: txt(p.notice_no), // #543 차수·구분 없는 공고번호(온비드·국방·LH — 원천 사이트에서 검색할 번호)
    // 231차 K-apt 상세: 참여업체(이름·사업자번호·응찰금액·낙찰 여부·무효만 — 대표자·전화 칸은 받지 않음)·낙찰/유찰/취소 사유·상세 읽은 때
    ...(Array.isArray(p.participants) ? { participants: (p.participants as any[]).slice(0, 60).map((b) => ({ name: txt(b?.name)?.slice(0, 100) ?? '', bizNo: txt(b?.bizNo), amount: num(b?.amount), won: b?.won === true, invalid: b?.invalid === true,
      ...(num(b?.score) != null ? { score: num(b?.score) } : {}), ...(typeof b?.docs === 'boolean' ? { docs: b.docs } : {}), ...(typeof b?.site === 'boolean' ? { site: b.site } : {}),
      ...(b?.hidden === true ? { hidden: true } : {}) })).filter((b) => b.name) } : {}), // 234차: 적격심사 평가 점수 · 237차: 서류 적정·현장설명 참석·금액 비공개(있을 때만)
    ...(txt(p.result_note) ? { result_note: txt(p.result_note)!.slice(0, 200) } : {}), ...(txt(p.kapt_detail_at) ? { kapt_detail_at: txt(p.kapt_detail_at) } : {}), ...(num(p.kapt_detail_v) != null ? { kapt_detail_v: num(p.kapt_detail_v) } : {}),
  };
  return { ok: true, row };
}
/** #261 온비드 번호 묶음 — 글자·숫자·'-'만, 칸 12개·값 40자까지 */
function onbidIdsOf(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 12)) { const t = String(x ?? '').trim(); if (/^[A-Za-z]\w{0,30}$/.test(k) && /^[\w-]{1,40}$/.test(t)) o[k] = t; }
  return Object.keys(o).length ? o : null;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** #476 d: K-apt 입찰분류에 '주민운동시설의 위탁'·커뮤니티(공사 제외)가 있으면 즉시 검토 */
const IMMEDIATE_CATEGORY = /주민\s*운동\s*시설의\s*위탁|커뮤니티/;
/** 처음 적재할 때의 분류(담당자 판단은 회사별 진행 칸에 — 공용 행은 규칙이 바뀌면 '중장기 → 즉시 검토'로만 올림, planNoticeBatch) */
/** #752(로컬 10/28 17:25 · 대표 '하이링크는 보통 수의계약, 공개 입찰은 면허를 가진 업체와 협력을 준비하는 단계'): 하이링크 공고 중 공사(제목·업무 구분·업종 제한에
 *  '공사' — 로비폰·출입통제 교체·설치 공사 등)는 지금은 단독 입찰이 어려움 → 빼지 않고 '면허 업체 협력 필요' 표시로 검토에(★즉시 검토로 올리지 않음).
 *  발주 기관 이름의 '공사'(한국토지주택공사·○○도시공사 등)는 공사가 아님 · 다짐이 함께 맞은 공고(운영·위탁 낱말)는 그대로 */
export const PARTNER_NOTE = '면허 업체 협력 필요';
const ORG_GONGSA = /(?:주택|도시|토지|도로|철도|수자원|전력|가스|관광|공항|항만|교통|농어촌|석유|광물|에너지|개발)\s*공사/g;
/** 출입·예약 시스템 사업(fit_business) 공고인지 — 면허 협력·면허 표시가 같은 기준 */
const sysRow = (r: { fit_business?: unknown } | null | undefined) => String(r?.fit_business ?? '') === '하이링크';
export function partnerNeed(r: { fit_business?: unknown; title?: unknown; bid_category?: unknown; license_limit?: unknown; industry_code?: unknown } | null | undefined): string | null {
  if (!sysRow(r)) return null;
  const t = `${r?.title ?? ''} ${r?.bid_category ?? ''} ${r?.license_limit ?? ''} ${r?.industry_code ?? ''}`.replace(ORG_GONGSA, ' ');
  return /공사/.test(t) ? PARTNER_NOTE : null;
}
/** #246(데스크톱 12/08 대표 — 정보통신공사업 면허가 없어 면허 업체와 협업): 시스템 사업 공고 줄에 단독 참가 가능 여부 한 말 —
 *  공고문 본문 '참가자격' 절(eligibility.text)·업종 제한 칸에 정보통신공사업이 있으면 '정보통신공사업 면허 필요', 다른 ○○공사업이면 그 이름 + 면허 필요,
 *  참가자격 절을 읽었고 공사업 조건이 없으며 제목·분류에도 공사가 없으면 '공사 없음(면허 조건 없음)'. 참가자격을 아직 못 읽었으면 표시 없음(추측 안 함) */
export const NO_WORKS_NOTE = '공사 없음(면허 조건 없음)';
export const ICT_LICENSE_NOTE = '정보통신공사업 면허 필요';
export function licenseNeed(r: { fit_business?: unknown; title?: unknown; bid_category?: unknown; license_limit?: unknown; industry_code?: unknown; eligibility?: { text?: unknown } | null } | null | undefined): string | null {
  if (!sysRow(r)) return null;
  const el = String(r?.eligibility?.text ?? '');
  const all = `${el} ${r?.license_limit ?? ''} ${r?.industry_code ?? ''}`.replace(ORG_GONGSA, ' ');
  if (/정보\s*통신\s*공사업/.test(all)) return ICT_LICENSE_NOTE;
  const m = all.match(/([가-힣]{2,8})\s*공사업(?!\s*법)/);
  if (m) return `${m[1]}공사업 면허 필요`;
  const head = `${r?.title ?? ''} ${r?.bid_category ?? ''}`.replace(ORG_GONGSA, ' ');
  return el.trim() && !/공사/.test(head) ? NO_WORKS_NOTE : null;
}
export function initialClassification(row: { title?: unknown; bid_category?: unknown; task_scope?: unknown; fit_business?: unknown; source_type?: unknown }): string {
  if (row.source_type === 'vendor_recruit') return '중장기 영업리드'; // #476 후속 d(로컬 10/23): 협력사 모집은 등록 준비 — 즉시 검토로 두지 않음
  if (!row.fit_business) return '참고(비관련)';
  if (partnerNeed(row)) return '중장기 영업리드'; // #752 면허 업체 협력 필요 — 검토
  const cat = String(row.bid_category ?? '');
  if (IMMEDIATE_CATEGORY.test(cat) && !/공사/.test(cat)) return '즉시 검토';
  const f = matchFit(String(row.title ?? ''), row.bid_category as string | null, row.task_scope as string | null);
  return f.direct ? '즉시 검토' : '중장기 영업리드';
}
export type NoticePlan = { inserts: { key: string; row: Record<string, unknown> }[]; updates: { id: string; key: string; patch: Record<string, unknown>; summary: string; /** 239차: 참가 조건 칸만 바뀜 — updated_at 을 안 바꿈 */ quiet?: boolean; /** 241차: 다시 확인한 때(detail_seen_at)만 — 건수는 그대로 */ touchOnly?: boolean }[]; unchangedIds: string[]; invalid: number; errLog: string[] };
const filled = (v: unknown) => v != null && String(v).trim() !== '' && Number(String(v).replace(/[,%\s]/g, '')) !== 0;
/** prev: source_external_id → 기존 행(같은 source_type). 신규는 insert, 기존은 '새 값이 있고 달라진 것'만 patch. 낙찰된 공고는 되돌리지 않음. mergeScope='award' 면 낙찰 칸만 */
export function planNoticeBatch(items: Record<string, unknown>[], prev: Map<string, Record<string, unknown>>, now: Date, mergeScope: 'all' | 'award' = 'all'): NoticePlan {
  const plan: NoticePlan = { inserts: [], updates: [], unchangedIds: [], invalid: 0, errLog: [] };
  const seen = new Set<string>();
  for (const it0 of items) {
    // 185차: 이번 실행에서 상세(분류·본문)를 못 읽은 기존 공고는 저장된 분류·본문으로 판정 — 본문 낱말로 관련이 된 공고가 다음 빠른 수집에서 '관련 아님'으로 내려가지 않게
    const pv = prev.get(String(it0.source_external_id ?? '').trim());
    const it = pv && mergeScope === 'all' ? { ...it0, bid_category: it0.bid_category ?? pv.bid_category ?? null, task_scope: it0.task_scope ?? pv.task_scope ?? null, body_fit: it0.body_fit ?? pv.body_fit ?? null } : it0;
    const v = validateNoticePayload(it, now);
    if (!v.ok) { plan.invalid++; if (plan.errLog.length < 20) plan.errLog.push(`invalid: ${v.reason}`); continue; }
    const key = `${v.row.source_type}|${v.row.source_external_id}`;
    if (seen.has(key)) continue; seen.add(key);
    const p = prev.get(v.row.source_external_id);
    if (!p) {
      if (mergeScope === 'award' && !v.row.winner_name) continue; // 낙찰 병합인데 기존 공고가 없고 낙찰자도 없으면 버림
      plan.inserts.push({ key, row: { ...v.row, classification: initialClassification(v.row), ...(isAwardResult(v.row) ? { result_at: resultAtOf(v.row, now) } : {}) } }); continue;
    }
    const patch: Record<string, unknown> = {}; const changed: string[] = [];
    const fields = mergeScope === 'award' ? AWARD_FIELDS : PROCUREMENT_ETL_FIELDS;
    for (const f of fields) {
      const nv = v.row[f];
      // 259차: 공고문에서 읽은 마감('doc')은 다음 수집의 공동수급협정 마감(임시)으로 되돌리지 않음 · API 에 진짜 입찰 마감이 오면 임시·공고문 표시를 지움
      if ((f === 'deadline_at' || f === 'deadline_src') && p.deadline_src === 'doc' && v.row.deadline_src === 'agreement') continue;
      if (f === 'deadline_src' && nv == null && p.deadline_src && v.row.deadline_at) { patch[f] = null; changed.push(f); continue; }
      const empty = nv == null || (Array.isArray(nv) && nv.length === 0 && f !== 'matched_keywords');
      if (empty && f !== 'fit_business' && f !== 'matched_keywords') continue;
      if (f === 'current_status' && p.current_status === '낙찰' && nv !== '낙찰') continue; // 낙찰된 공고는 재수집으로 되돌리지 않음
      // #751: 취소된 공고도 되돌리지 않음 — K-apt 목록은 취소된 공고를 계속 '신규공고'로 두고(상세에만 취소), 상세를 못 읽은 수집이 '진행중'으로 되돌리면 안 됨
      if (p.current_status === '취소' && ((f === 'current_status' && nv !== '취소') || (f === 'notice_kind' && nv !== 'cancel') || (f === 'notice_state' && !/취소/.test(String(nv))))) continue;
      if (f === 'terms_read_at' && p.terms_read_at != null && String(p.terms_read_at) !== '') continue; // 239차: 아래(조건 칸이 바뀐 때만)
      if ((f === 'kapt_cancel_at' || f === 'limits_read_at') && p[f] != null && String(p[f]) !== '') continue; // #751 취소를 처음 안 때 · #743 제한을 읽은 때 — 한 번만
      if (!same(nv, p[f])) { patch[f] = nv; changed.push(f); }
    }
    // 239차: 참가 조건을 읽은 때는 처음·조건이 바뀐 때만 — 수집마다 고침으로 세면 updated_at 이 매번 바뀌어 정정 공고가 날마다 메일 '변경'에 다시 오름
    if (v.row.terms_read_at && !('terms_read_at' in patch) && TERMS_FIELDS.some((f) => f in patch)) { patch.terms_read_at = v.row.terms_read_at; changed.push('terms_read_at'); }
    // #476 d: 규칙이 바뀌어 즉시 검토가 된 공고는 공용 분류를 올림(내리지는 않음 — 회사별 판단은 진행 칸에 따로)
    if (mergeScope === 'all' && p.classification === '중장기 영업리드') {
      const merged = { ...p, ...Object.fromEntries(Object.entries(v.row).filter(([, x]) => x != null)) };
      if (initialClassification(merged) === '즉시 검토') { patch.classification = '즉시 검토'; changed.push('classification'); }
    }
    // 191차: 판정 칸을 워크인 규칙으로 바꾼 줄은 judged_at — 원본 영업관리 매일 복사가 이 줄의 판정을 원본 값으로 되돌리지 않게(migrate upsertRows).
    // 관련 → 관련 아님이면 분류 '참고(비관련)'·다시 찾은 공고 표시 지움(오늘 새 공고·당일 메일에 남지 않게)
    if (mergeScope === 'all' && ('fit_business' in patch || 'related' in patch)) {
      patch.judged_at = now.toISOString();
      if (patch.related === false && (p.related === true || p.related === 'true')) { patch.classification = '참고(비관련)'; if (p.refound_at) patch.refound_at = null; }
    }
    // 215차(#530): 결과(낙찰·유찰)를 처음 알게 된 때 — 당일 메일 '결과' 구역은 이 시각으로(낙찰률 채우기 같은 고침으로 예전 결과가 다시 오르지 않게)
    if (changed.length && !isAwardResult(p) && isAwardResult({ ...p, ...patch })) { patch.result_at = resultAtOf({ ...p, ...patch }, now); changed.push('result_at'); }
    // 230차(로컬 10/28 14:40 남원시): 이미 결과였던 줄에 낙찰률·참가 수가 뒤늦게 채워진 때 — 다음 당일 메일 결과 구역에 '보완' 한 줄로 다시 냄
    else if (isAwardResult(p) && ((patch.winner_rate != null && !filled(p.winner_rate)) || (patch.bidders != null && !filled(p.bidders)))) { patch.result_filled_at = now.toISOString(); changed.push('result_filled_at'); }
    // 239차: 참가 조건 칸만 처음 채워지거나 바뀐 줄은 updated_at 을 그대로(배포 뒤 첫 수집에 예전 정정·취소 공고가 메일 '변경'에 한꺼번에 다시 오르지 않게)
    if (changed.length) plan.updates.push({ id: String(p.id), key, patch, summary: `변경: ${changed.join(', ')}`, ...(changed.every((f) => f === 'terms_read_at' || f === 'limits_read_at' || f === 'license_limit' || f === 'detail_seen_at' || TERMS_FIELDS.includes(f)
      || f === 'onbid_ids' || (v.row.source_type === 'onbid_lease' && (f === 'source_url' || f === 'notice_no'))) ? { quiet: true } : {}), // #261 온비드 번호·상세 주소만 채워진 줄도 조용히(메일 '변경'에 다시 안 오름)
      ...(changed.every((f) => f === 'detail_seen_at') ? { touchOnly: true } : {}) });
    else plan.unchangedIds.push(String(p.id));
  }
  return plan;
}
