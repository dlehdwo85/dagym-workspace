/**
 * 대표 10/21 12:00 영업 재편 6) (#408): 업종 중립 문구·온보딩 업종 템플릿.
 * 영업 공간의 메뉴명·칸 이름·예시 문구는 회사 업종 템플릿에서 가져온다 — 코드에 우리 회사(시설 위탁 운영) 용어를 기본값으로 박지 않는다.
 * 서버·클라이언트 공용(DB 접근 없음). 회사 값은 tenants.sales_template(null = industries 로 추정, 그래도 없으면 '일반').
 */
export const SALES_TEMPLATES = ['facility', 'construction', 'it', 'general'] as const;
export type SalesTemplate = (typeof SALES_TEMPLATES)[number];

export type SalesTerms = {
  template: SalesTemplate; label: string; desc: string;
  /** 짧은 종류 이름 — 배지·태그·진행 현황표·자동 업무 설명 */
  kind: { bid: string; building: string; facility: string; vendor: string; lead: string };
  /** 허브 탭·요약 타일 */
  buildingsTab: string; facilitiesTab: string; vendorsTab: string;
  /** 12/18 대표 '상업화하면 우리 말이 그대로 보임': 영업기회 찾기 탭(준공·신규 묶음) 이름 · 표 첫 칸 이름 · 날짜 칸 이름 */
  infoTab: string; infoCol: string; dateCol: string;
  /** 상세 칸 이름 */
  unitName: string; facilityName: string; office: string; operator: string;
  /** #758(대표 10/28 '어떤 계약인지?'): 후속조사로 전화로 확인하는 것 — 이것을 직영·위탁·미개관 중 어떻게 운영하는지(위탁이면 현 위탁사·계약 만료일) */
  opCheck: string;
  /** 홈 '오늘 할 일' 묶음 이름 */
  todo: { followUp: string; facilities: string; vendors: string };
  /** 414차 G-43: 화면에 직접 적혀 있던 낱말 — 시설 운영·위탁 묶음은 예전 글자 그대로, 다른 묶음은 그 업종 말로.
   *  site = 영업 대상 한 곳('단지') · scaleEx·facTypeEx = 리드 입력 예시 · find = [전체] 찾기 안내 · sameSite = 입찰 [취소] 안내 */
  words: { site: string; scaleEx: string; facTypeEx: string; find: string; sameSite: string };
  /** 입력 칸 예시(placeholder) — 회사 이름·브랜드 없이 업종 기준 */
  examples: { industry: string; product: string; business: string; keywords: string; excludes: string; aiProfile: string };
  /** 207차: 리드 단계 표시 이름·색·숨김(회사 설정, tenants.sales_stages) */
  stages: StageCfg;
};

/**
 * 207차(#461, SALES_LEADS_REVAMP 2-3 '단계 = 칩(회사 설정 단계명·색)'): 리드 단계. 저장 값(키)은 그대로, 회사는 화면 이름·색·숨김만 정한다.
 * 처음(신규리드)·종결(계약완료·보류·실패·되돌림) 단계는 규칙(사유 필수·보관함·되돌리기)이 걸려 있어 숨기지 않는다 — 이름·색만.
 */
export const LEAD_STAGES = ['신규리드', '1차연락완료', '미팅예정', '현장방문완료', '제안서작성중', '제안서발송완료', '견적협의', '계약검토', '계약완료', '보류', '실패', '되돌림'] as const;
export const HIDEABLE_STAGES: ReadonlySet<string> = new Set(['1차연락완료', '미팅예정', '현장방문완료', '제안서작성중', '제안서발송완료', '견적협의', '계약검토']);
export type StageCfg = Record<string, { label: string; color: string | null; hidden: boolean }>;
export const STAGE_LABEL_MAX = 20;
/** 저장값 → 단계 설정(없는 단계·잘못된 값은 기본) */
export function stageCfgFor(raw: unknown): StageCfg {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, { label?: unknown; color?: unknown; hidden?: unknown }>) : {};
  return Object.fromEntries(LEAD_STAGES.map((k) => {
    const x = src[k] ?? {}; const label = typeof x.label === 'string' && x.label.trim() ? x.label.trim().slice(0, STAGE_LABEL_MAX) : k;
    return [k, { label, color: typeof x.color === 'string' && /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : null, hidden: HIDEABLE_STAGES.has(k) && x.hidden === true }];
  }));
}
/** 단계 키 → 화면 이름(모르는 값은 그대로) */
export const stageName = (cfg: StageCfg | undefined, k: unknown) => { const s = String(k ?? ''); return cfg?.[s]?.label ?? s; };
/** 화면 이름(또는 키) → 단계 키 — CSV 가져오기 */
export const stageKeyOf = (cfg: StageCfg | undefined, v: string) => { const t = v.trim(); return (LEAD_STAGES as readonly string[]).includes(t) ? t : Object.entries(cfg ?? {}).find(([, c]) => c.label === t)?.[0] ?? null; };

const T: Record<SalesTemplate, Omit<SalesTerms, 'stages'>> = {
  facility: {
    template: 'facility', label: '시설 운영·위탁', desc: '아파트·커뮤니티·체육시설 위탁 운영, 시설 관리',
    infoTab: '시설 정보', infoCol: '시설', dateCol: '준공·입주',
    words: { site: '단지', scaleEx: '예: 1,200세대', facTypeEx: '아파트·오피스텔…', find: '단지·업체·공고', sameSite: '같은 단지의' },
    kind: { bid: '입찰', building: '신규단지', facility: '시설', vendor: '협력사', lead: '리드' },
    buildingsTab: '건설 예정/계획', facilitiesTab: '준공·입주 시설', vendorsTab: '협력사 등록', // #607 대표 결정 10/25 19:00: '신규 현장' → '건설 예정/계획'(단지라는 말 안 씀)
    unitName: '단지명', facilityName: '시설명', office: '관리사무소', operator: '현 위탁사', opCheck: '커뮤니티(주민공동시설) 운영 방식',
    todo: { followUp: '입찰·신규단지 후속', facilities: '준공시설 연락', vendors: '협력사 등록 할 일' },
    examples: { industry: '예: 아파트 커뮤니티 운영 / 헬스장 / 시설 관리', product: '주력 상품·서비스(예: 커뮤니티 시설 위탁 운영)', business: '예: 커뮤니티 운영', keywords: '주민공동시설, 커뮤니티, 피트니스, 출입통제', excludes: '어린이집, 급식, 주차',
      aiProfile: '예: 우리는 아파트 커뮤니티 시설을 위탁 운영합니다. 관리사무소·입주자대표회의가 고객이고…' },
  },
  construction: {
    template: 'construction', label: '건설·시공', desc: '건설·리모델링·인테리어·설비 시공',
    infoTab: '현장 정보', infoCol: '현장', dateCol: '준공',
    words: { site: '현장', scaleEx: '예: 연면적 3,000㎡', facTypeEx: '아파트·상가·공장…', find: '현장·업체·공고', sameSite: '같은 현장의' },
    kind: { bid: '입찰', building: '신규 현장', facility: '준공 현장', vendor: '협력사', lead: '리드' },
    buildingsTab: '신규 현장', facilitiesTab: '준공 현장', vendorsTab: '협력사 등록',
    unitName: '현장명', facilityName: '현장명', office: '발주처 담당', operator: '현 시공사', opCheck: '시설 관리·운영 방식',
    todo: { followUp: '입찰·현장 후속', facilities: '준공 현장 연락', vendors: '협력사 등록 할 일' },
    examples: { industry: '예: 건설 / 리모델링 / 인테리어 / 설비', product: '주력 상품·서비스(예: 상가 리모델링 시공)', business: '예: 리모델링', keywords: '공사, 유지보수, 리모델링, 개보수', excludes: '설계 공모, 감리',
      aiProfile: '예: 우리는 공공·민간 건물 리모델링을 시공합니다. 발주처 시설 담당자와 관리사무소가 고객이고…' },
  },
  it: {
    template: 'it', label: 'IT·소프트웨어', desc: '소프트웨어 개발·SI·SaaS·IT 서비스',
    infoTab: '고객 정보', infoCol: '고객사', dateCol: '준공',
    words: { site: '고객사', scaleEx: '예: 직원 200명', facTypeEx: '사무실·매장…', find: '고객사·업체·공고', sameSite: '같은 발주처의' },
    kind: { bid: '입찰', building: '신규 프로젝트', facility: '운영 고객', vendor: '파트너사', lead: '리드' },
    buildingsTab: '신규 프로젝트', facilitiesTab: '운영 중 고객', vendorsTab: '파트너 등록',
    unitName: '프로젝트명', facilityName: '고객사명', office: '담당 부서', operator: '현 공급사', opCheck: '시스템 운영 방식',
    todo: { followUp: '입찰·프로젝트 후속', facilities: '운영 고객 연락', vendors: '파트너 등록 할 일' },
    examples: { industry: '예: 소프트웨어 개발 / SI / SaaS', product: '주력 상품·서비스(예: 업무 관리 SaaS 구독)', business: '예: 시스템 구축', keywords: '시스템 구축, 유지보수, 소프트웨어, 플랫폼', excludes: '하드웨어 납품, 장비 구매',
      aiProfile: '예: 우리는 중소기업용 업무 관리 소프트웨어를 만듭니다. 총무·IT 담당자가 고객이고…' },
  },
  general: {
    template: 'general', label: '일반', desc: '업종을 정하지 않은 회사 — 중립 용어',
    infoTab: '거래처 정보', infoCol: '거래처', dateCol: '준공',
    words: { site: '거래처', scaleEx: '예: 직원 50명', facTypeEx: '사무실·매장…', find: '거래처·업체·공고', sameSite: '같은 발주처의' },
    kind: { bid: '입찰', building: '신규 기회', facility: '기존 거래처', vendor: '협력사', lead: '리드' },
    buildingsTab: '신규 기회', facilitiesTab: '기존 거래처', vendorsTab: '협력사 등록',
    unitName: '거래처명', facilityName: '거래처명', office: '담당 부서', operator: '현 거래처', opCheck: '운영 방식',
    todo: { followUp: '입찰·신규 기회 후속', facilities: '기존 거래처 연락', vendors: '협력사 등록 할 일' },
    examples: { industry: '예: 업태·종목(사업자등록증)', product: '주력 상품·서비스', business: '예: 주력 사업', keywords: '관심 검색어를 쉼표로', excludes: '제외할 검색어를 쉼표로',
      aiProfile: '예: 우리는 ○○을 합니다. 주요 고객은 ○○이고…' },
  },
};

export const salesTemplateList = () => SALES_TEMPLATES.map((code) => ({ code, label: T[code].label, desc: T[code].desc }));
export const termsOf = (code: SalesTemplate, stages?: unknown): SalesTerms => ({ ...T[code], stages: stageCfgFor(stages) });
export const isSalesTemplate = (v: unknown): v is SalesTemplate => (SALES_TEMPLATES as readonly string[]).includes(String(v));

/** 회사 업종(industries·industry)으로 템플릿 추정 — 온보딩에서 업종만 골라도 영업 화면 용어가 맞춰진다 */
export function inferSalesTemplate(industries: readonly string[] | null | undefined, legacy = false): SalesTemplate {
  const list = (industries ?? []).filter(Boolean);
  const s = list.join(' ');
  if (!s) return 'general';
  if (legacy) { // 기본 회사(다짐): 예전 판정 그대로
    if (/운동|피트니스|헬스|스포츠|체육|커뮤니티|시설|위탁|관리|숙박|레저|요가|수영/.test(s)) return 'facility';
    if (/건설|건축|시공|인테리어|토목|전기|설비|리모델링|조경/.test(s)) return 'construction';
    if (/IT|소프트웨어|SI|SaaS|앱|웹|개발|정보통신|플랫폼|데이터/i.test(s)) return 'it';
    return 'general';
  }
  // 406차 범용화 G-10: 예전엔 '시설·위탁·관리' 낱말이 건설보다 먼저 걸려 '건설·시설관리'·'시설관리·용역' 회사가 아파트 위탁 운영 용어(단지명·관리사무소·현 위탁사)를 받았다 →
  // 주 업종(앞에 적힌 것)부터 하나씩 보고, 건설을 먼저 판정
  // 409차 G-11: '시설 운영·위탁' 묶음(단지명·관리사무소·현 위탁사, 예시 "아파트 커뮤니티 시설을 위탁 운영…")은 아파트 위탁 운영 회사용이라
  // 운동·피트니스 업종이라고 자동으로 주지 않는다(피트니스 센터·요가원에도 이 용어·예시가 나왔음) — 업종에 '위탁'·'커뮤니티'가 적힌 경우만. 필요한 회사는 영업 › 데이터 설정에서 직접 고른다
  for (const x of list) {
    if (/건설|건축|시공|인테리어|토목|전기|설비|리모델링|조경/.test(x)) return 'construction';
    if (/위탁|커뮤니티/.test(x)) return 'facility';
    if (/IT|소프트웨어|SI|SaaS|앱|웹|개발|정보통신|플랫폼|데이터/i.test(x)) return 'it';
  }
  return 'general';
}
/** 회사 업종 목록: industries[](여러 개)가 있으면 그것만, 없으면 예전 industry 한 칸 */
export const tenantIndustries = (t: { industries?: string[] | null; industry?: string | null } | null | undefined): string[] => (t?.industries?.length ? t.industries : t?.industry ? [t.industry] : []);
/** 저장값(null 이면 추정) → 용어 */
export function salesTermsFor(saved: string | null | undefined, industries: readonly string[] | null | undefined, stages?: unknown, legacy = false): SalesTerms & { auto: boolean } {
  const auto = !isSalesTemplate(saved);
  return { ...termsOf(auto ? inferSalesTemplate(industries, legacy) : (saved as SalesTemplate), stages), auto };
}
export const DEFAULT_TERMS = termsOf('general');
