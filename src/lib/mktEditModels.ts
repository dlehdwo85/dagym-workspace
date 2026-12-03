/**
 * 사진 편집 모델(Higgsfield) — 서버(재변환 시험·[보정본으로 다시 만들기])와 화면(브랜드 키트·승인함 카드)이 같이 씀. 서버 전용 모듈을 부르지 않음.
 *  12/03 17:30 데스크톱 (가): 콘텐츠 보정에서도 모델을 고를 수 있게 — 기본은 브랜드 키트 '보정 모델', 비어 있으면 Qwen(예전 그대로)
 *  (나) 2단계(지울 것 먼저 지우고 광고 리뉴얼(강)): 1단계 지우기는 ERASE_MODEL — 12/03 16:40 시험에서 '현장 그대로 다듬기'가 가장 원본에 가까웠던 Qwen
 */
export const EDIT_MODELS = {
  'alibaba/qwen-image-3/edit': { label: 'Qwen Image 3 Edit', aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] },
  'xai/grok-imagine-image-2.0': { label: 'Grok Image 2.0', aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] },
  // 12/03 03:50 데스크톱 (나) 후보 — Higgsfield 문서(콘솔 모델 페이지 llms.txt) 확인: 둘 다 prompt + image_urls(필수) + resolution + aspect_ratio, 마스크(부분 지정) 칸은 없음
  //  Seedream 5.0 Pro edit: resolution 1k·1.5k·2k(2k = 공개 표 $0.108) · Kling Image 4.0 edit: resolution 2k·4k·8k(2k = 공개 표 $0.063), 입력 사진은 지시문에서 @image_1 로 부름
  'bytedance/seedream/v5.0/pro/edit': { label: 'Seedream 5.0 Pro', aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9', '21:9'] },
  'kling-image/v4.0/edit': { label: 'Kling Image 4.0', aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9', '21:9'] },
} as const;
export type EditModel = keyof typeof EDIT_MODELS;
export const EDIT_MODEL_IDS = Object.keys(EDIT_MODELS) as [EditModel, ...EditModel[]];
export const isEditModel = (x: unknown): x is EditModel => typeof x === 'string' && x in EDIT_MODELS;
/** 콘텐츠 보정 기본 모델(브랜드 키트에 고른 모델이 없을 때) */
export const DEFAULT_EDIT_MODEL: EditModel = 'alibaba/qwen-image-3/edit';
/** 2단계 보정의 1단계(지울 것만 지우기) 모델 */
export const ERASE_MODEL: EditModel = 'alibaba/qwen-image-3/edit';
/** 모델마다 받는 칸이 달라(추가 칸을 넣으면 거절하는 모델 있음) 몸체를 따로 — Grok 만 quality, Kling 은 입력 사진을 @image_1 로 */
export function editBody(model: EditModel, prompt: string, url: string, aspect: string): Record<string, unknown> {
  const base = { prompt, image_urls: [url], aspect_ratio: aspect, resolution: '2k' };
  if (model === 'xai/grok-imagine-image-2.0') return { ...base, quality: 'medium' };
  if (model === 'kling-image/v4.0/edit') return { ...base, prompt: `The photo to edit is @image_1. ${prompt}` };
  return base;
}
