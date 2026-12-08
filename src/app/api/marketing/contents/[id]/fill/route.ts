import { handler } from '@/lib/api';
import { fillAction } from '@/lib/mktPhotoGen';

export const maxDuration = 120;
/** 189차 상세 '사진 기록' [빈 칸 생성으로 채우기] — 관리자만, 회사 설정과 상관없이 이 글만(크레딧 한도는 그대로) · { action: 'check' } = 진행 중인 생성 지금 확인
 *  #260 { action: 'renew', model?, all? } = 사진 전부 새로(예전 AI 사진 '쓰지않음') · { action: 'compare', models?, slot? } = 같은 지시문으로 모델마다 1장 비교 · model = 이번에 쓸 실사 편집 모델 */
const ACTIONS = ['check', 'redo', 'renew', 'compare'] as const;
export const POST = handler<{ id: string }>(async ({ user, params, req }) => {
  const b = await req.json().catch(() => ({}));
  const action = (ACTIONS as readonly string[]).includes(b?.action) ? (b.action as (typeof ACTIONS)[number]) : 'start';
  return fillAction(user, params.id, action, { model: b?.model, all: b?.all, models: b?.models, slot: b?.slot });
});
