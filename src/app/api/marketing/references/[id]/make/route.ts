import { handler, body } from '@/lib/api';
import { makeFromReference, makeInput } from '@/lib/mktReference';

export const maxDuration = 30;
/** [이 스타일로 만들기] · 조절 칩 — 우리 틀·우리 색·우리 사진으로 서버가 그림(AI 안 씀) + 베끼기 검사 결과 */
export const POST = handler<{ id: string }>(async ({ req, user, params }) => makeFromReference(user, params.id, await body(req, makeInput)));
