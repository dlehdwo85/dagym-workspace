import { handler, body } from '@/lib/api';
import { retouchAct, retouchInput } from '@/lib/mktRetouchContent';

export const maxDuration = 120;
/** 12/02 대표 '실사 보정·리뉴얼': 승인함 카드 [보정본으로 다시 만들기](관리자) — { action: 'start' } 재변환 요청 · { action: 'check' } 진행 확인(다 끝나면 새 판) */
export const POST = handler<{ id: string }>(async ({ user, params, req }) => retouchAct(user, params.id, await body(req, retouchInput)));
