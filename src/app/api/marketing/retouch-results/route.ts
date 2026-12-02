import { handler } from '@/lib/api';
import { retouchResults } from '@/lib/mktRetouch';

/** 12/03 대표 검수: 사진 보정 결과(원본 | 보정 비교 사진 최근 30장·검사 결과·들어간 글) — 우리 회사 관리자 */
export const GET = handler(async ({ user }) => retouchResults(user));
