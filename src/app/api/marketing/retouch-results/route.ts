import { body, handler } from '@/lib/api';
import { retouchResults, retouchVerdict, verdictInput } from '@/lib/mktRetouch';

/** 12/03 대표 검수: 사진 보정 결과(원본 | 보정 비교 사진 최근 30장·검사 결과·들어간 글) — 우리 회사 관리자 */
export const GET = handler(async ({ user }) => retouchResults(user));
/** 12/03 03:50 데스크톱 3): 대표 판단 [쓸 만함]/[안 됨] — 쓸 만함 = 시안 사진 후보에 넣음(검사에 걸렸거나 시험 칸 결과여도) · 안 됨 = 뺌 · ok null = 판단 지우기 */
export const POST = handler(async ({ req, user }) => retouchVerdict(user, await body(req, verdictInput)));
