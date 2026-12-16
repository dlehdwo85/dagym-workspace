/** 계약의 '남은 날' 한 줄 — 목록·홈 카드가 같이 씀(이 파일은 DB 를 부르지 않음). 자동 연장 + 통보 기한이 있으면 통보 마감일 기준 */
export type AgreementLeft = { state: string; basisKind: 'notice' | 'end' | null; daysLeft: number | null };
export function agreementLeftText(a: AgreementLeft) {
  if (a.state === 'ended') return '종료';
  if (a.state === 'open_ended') return '기한 없음';
  if (a.state === 'expired') return `만료 ${Math.abs(a.daysLeft ?? 0)}일 지남`;
  if (a.state === 'renew_check') return '연장 확인 필요';
  if (a.state === 'notice_passed') return `통보 기한 지남 · 만료 D-${a.daysLeft ?? 0}`;
  return a.basisKind === 'notice' ? `통보 기한 D-${a.daysLeft}` : a.daysLeft === 0 ? '오늘 만료' : `D-${a.daysLeft}`;
}

/** 계약 종류(대표 12/17: 계약 관리 = 종류·지점·부서별로 계약을 모아 보는 장부). 근로는 '사용자 관리' 권한자만 봄(서버에서 거름) */
export const AGREEMENT_KINDS = [
  ['customer', '고객 계약', '우리가 일을 해 주거나 물건을 대고 돈을 받는 계약'],
  ['lease', '임대차', '사무실·매장·부동산 임대·임차'],
  ['service', '용역·구매', '우리가 맡기거나 사는 계약(유지보수·렌탈·보험 등)'],
  ['employment', '근로', '근로계약서(인사 권한자만 봄)'],
  ['nda', '비밀유지', '비밀유지서약서·협약'],
  ['other', '기타', ''],
] as const;
export type AgreementKind = (typeof AGREEMENT_KINDS)[number][0];
export const KIND_KEYS = AGREEMENT_KINDS.map((k) => k[0]) as [AgreementKind, ...AgreementKind[]];
export const kindLabel = (k: string) => AGREEMENT_KINDS.find((x) => x[0] === k)?.[1] ?? '기타';
