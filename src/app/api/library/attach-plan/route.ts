import { handler } from '@/lib/api';
import { attachMovePlan } from '@/lib/library';

/** #244 D 12번: 회사 전체의 예전 업무 첨부를 부서·팀으로 옮길 계획(숫자만 — 옮기기는 대표 승인 뒤) */
export const GET = handler(async ({ user }) => attachMovePlan(user));
