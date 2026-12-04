// #224 사람이 [광고에 씀]으로 고른 사진을 시안 자리에 못 쓴 까닭 — 시안 기록(quality.visual.skipped)·수정 요청 검사·버전 메모 공용(가벼운 모듈: mktAuto 의 동기 검사에서도 씀)
/** #224(데스크톱 12/05 '고른 사진 7장인데 시안 3건 모두 브랜드 색 글자'): 사람이 [광고에 씀]으로 고른 사진을 이 자리에 못 쓴 까닭 — 시안 기록·수정본 확인에 그대로 보여 줌 */
export const PICK_WHY = {
  tried: '이 글에 써 본 사진·가까운 글에 쓴 사진',
  used: '다른 시안·게시에 이미 씀(한 번 쓴 실사는 다시 안 씀)',
  dup: '같은 그림·같은 장면(큰 원본)이 따로 있음',
  facility: '글에 없는 다른 시설·수업·장면 사진',
  topic: '글과 맞는 낱말이 사진 설명·태그에 없음',
  brand: "이 브랜드 이름이 없음 — 사진 AI 설명에서 그 사진에 [브랜드로 지정]",
  otherBrand: '다른 브랜드 이름이 든 사진',
  text: "사진에 글자가 보여 바탕으로 안 씀 — 글자가 없으면 판정을 '글자 없음'으로",
  graphic: '글자 든 그래픽·홍보물로 봄',
  skip: "'쓰지 않음'으로 표시됨",
  screenOnly: '브랜드 키트가 앱 화면 캡처만 씀',
  outside: '마케팅 공간 밖 사진 — AI 가 실사·얼굴 없음으로 본 것만 씀',
  pose: '누운 사람·뒷모습·어두운 사진(표지에 안 씀)',
  people: '사람이 나오는 원본 — 보정본(사람 바꾸기)으로만 씀',
  faces: '얼굴 위치를 몰라 가릴 수 없음 — [얼굴 위치 다시 읽기]',
  blurry: '흔들림·초점 나감·화질 나쁨',
  unknown: '무엇이 찍혔는지 모름 — 사진 AI 설명 [다시]',
  body: '회원 신체 사진(비포·애프터)',
  hold: '다른 업체 이름이 보이거나 키트가 원본을 안 씀 — [보정본으로 다시 만들기]',
  low: '점수가 너무 낮음',
  ok: '후보에 들었으나 다른 사진이 먼저',
} as const;
export type PickWhy = keyof typeof PICK_WHY;
/** 고른 사진별 까닭 → { n: 본 고른 사진 수, why: 까닭별 장수 }(못 쓴 것만 셈) */
export const pickSummary = (m: Map<string, PickWhy>) => {
  const why: Partial<Record<PickWhy, number>> = {};
  for (const k of m.values()) if (k !== 'ok') why[k] = (why[k] ?? 0) + 1;
  return { n: m.size, why };
};
/** '글과 맞는 낱말이 … 3장 · 이 브랜드 이름이 없음 … 2장' */
export const pickWhyText = (p: { n: number; why: Partial<Record<string, number>> } | null | undefined) => {
  if (!p) return '';
  const parts = Object.entries(p.why).filter(([, v]) => (v ?? 0) > 0).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)).map(([k, v]) => `${PICK_WHY[k as PickWhy] ?? k} ${v}장`);
  return parts.join(' · ');
};
export type PickSum = { n: number; why: Partial<Record<PickWhy, number>> };
/** 수정 요청 검사 '바꿀 바탕 사진이 없음'의 까닭 — 고른 사진을 못 쓴 까닭(있으면) 또는 고른 사진이 없음 */
export function noPhotoWhy(p?: PickSum | null) {
  if (!p?.n) return '광고에 쓸 사진(사람이 고름)이 이 브랜드에 없음 — 마케팅 › 사진 AI 설명에서 [광고에 씀]으로 골라 주세요';
  const t = pickWhyText(p);
  return t ? `고른 사진 ${p.n}장을 못 씀: ${t}` : `고른 사진 ${p.n}장이 모두 다른 자리에 쓰임`;
}
