import { handler, body, clientIp } from '@/lib/api';
import { createReference, referenceBoard, referenceInput } from '@/lib/mktReference';

/** 레퍼런스 보드(대표 11/29 1단계): 카드 목록 · 이번 달 분석 횟수/상한 — 올리기는 비공개 저장(90일 뒤 그림 삭제) */
export const GET = handler(async ({ user }) => referenceBoard(user));
export const POST = handler(async ({ req, user }) => createReference(user, await body(req, referenceInput), clientIp(req)));
