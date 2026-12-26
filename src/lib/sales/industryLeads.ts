/**
 * 대표 12/26 '상업화할 때 협력사는 어떻게 작동하는가 — 요식업이면 공장 같은 곳을 보여줘야' (업종별 시뮬레이션):
 * 가입 업종(industries.ts INDUSTRIES)마다 공공데이터 원천을 '고객 후보'(우리가 팔 곳)와 '협력사 후보'(같이 일하거나 사 올 곳)로 나눈다.
 *
 * 예전 문제: 영업 자동 세팅이 업종 이름 낱말로 규칙을 골라 외식·카페 → 일반음식점·카페(경쟁 업체)를, 운동·피트니스 → 헬스장·수영장을,
 * 의료·건강 → 병원을 '고객'으로 추천했고, 협력사 탭은 기본 회사(건설사 협력업체 모집) 전용이라 다른 회사에는 아예 없었다.
 *
 * 순수 데이터(DB 없음) — 서버(자동 세팅·탭·목록)와 화면이 같이 쓴다. 기본 회사(다짐)는 쓰지 않는다(대표 11/13 '다짐 세팅 불변').
 */
/** bids = 자동 세팅에서 입찰·공고 사용을 권함(공공기관·단지 입찰로 일감이 나오는 업종 — 예전 낱말 규칙 결과를 그대로 옮김) */
export type IndustryLeads = { customers: string[]; partners: string[]; partnerWhy: string; bids?: boolean };

export const INDUSTRY_LEADS: Record<string, IndustryLeads> = {
  // 식자재·소스·반조리 식품을 사 오는 공장 — 다른 음식점·카페(경쟁 업체)는 고객으로 넣지 않음
  '외식·카페': { customers: [], partners: ['15155150'], partnerWhy: '식자재·소스·반조리 식품을 공급받을 식품 제조·가공 공장' },
  '제조': { customers: [], partners: ['15087611', '15155150'], partnerWhy: '부품·원료를 사 오거나 위탁 생산을 맡길 공장' },
  '유통·판매': { customers: ['15154948', '15154963'], partners: ['15155150', '15087611'], partnerWhy: '상품을 공급받을 제조·가공 공장' },
  '건설·시설관리': { customers: ['15057332', '15058453', '15154948'], partners: ['15154949', '15154982', '15061362'], partnerWhy: '청소·소독·전문 공사를 함께 할 협력·하도급 업체', bids: true },
  '시설관리·용역': { customers: ['15154948', '15155066', '15155124'], partners: ['15154949', '15154982'], partnerWhy: '청소·소독을 함께 할 협력·하도급 업체', bids: true },
  // 고객 = 임직원 복지 제휴할 기업·학교(규모순) — 다른 헬스장·수영장(경쟁 업체)은 넣지 않음. 공공데이터에 맞는 협력사 원천은 아직 없음
  '운동·피트니스': { customers: ['3046071', '15158963'], partners: [], partnerWhy: '', bids: true }, // 체육시설 위탁 운영 입찰
  // 다른 병원·의원(경쟁 업체)은 고객으로 넣지 않음 — 병원은 환자를 보내고 받는 협진 협력처
  '의료·건강': { customers: ['15059029'], partners: ['15154458'], partnerWhy: '환자를 보내고 받을 협진 병원', bids: true },
  'IT·소프트웨어': { customers: ['15154963', '15154948'], partners: [], partnerWhy: '' },
  // 새로 문 연 가게·온라인 쇼핑몰 = 간판·홍보물·광고가 필요한 곳
  '디자인·마케팅': { customers: ['15154916', '15154921', '15154963'], partners: [], partnerWhy: '' },
  '부동산': { customers: ['15098547'], partners: ['15154949', '15154982'], partnerWhy: '건물 청소·소독을 맡길 관리 협력 업체' },
  '서비스업': { customers: [], partners: [], partnerWhy: '' },
  '교육': { customers: [], partners: [], partnerWhy: '' },
  '학원·교습': { customers: [], partners: [], partnerWhy: '' },
  '공공·비영리': { customers: [], partners: [], partnerWhy: '' },
  '기타': { customers: [], partners: [], partnerWhy: '' },
};

/** 회사 업종(여러 개) → 고객·협력사 원천. 업종 표에 없는 업종은 빈 값(예전 낱말 규칙만) */
export function leadsFor(industries: readonly string[] | null | undefined): { customers: string[]; partners: string[]; partnerWhy: string[]; known: boolean; bids: boolean } {
  const hit = (industries ?? []).map((x) => INDUSTRY_LEADS[x]).filter(Boolean);
  const partners = [...new Set(hit.flatMap((h) => h.partners))];
  return {
    // 여러 업종 회사: 한 업종의 협력사가 다른 업종의 고객이면 고객으로 보지 않음(같은 원천이 두 탭에 겹치지 않게)
    customers: [...new Set(hit.flatMap((h) => h.customers))].filter((c) => !partners.includes(c)),
    partners, partnerWhy: [...new Set(hit.map((h) => h.partnerWhy).filter(Boolean))], known: hit.length > 0, bids: hit.some((h) => !!h.bids),
  };
}

/** 자동 세팅의 낱말 규칙에서 업종 이름 자체를 뺀 글 — '외식·카페'의 '외식'이 식자재 유통 규칙(음식점=고객)을 고르지 않게. 회사가 적은 다른 말(예: 식자재 유통)은 그대로 */
export function stripIndustryNames(text: string): string {
  let t = text;
  for (const name of Object.keys(INDUSTRY_LEADS).sort((a, b) => b.length - a.length)) t = t.split(name).join(' ');
  return t;
}
