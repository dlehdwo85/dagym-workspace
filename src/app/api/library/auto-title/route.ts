import { body, handler } from '@/lib/api';
import { autoTitleInput, getAutoTitle, setAutoTitle } from '@/lib/library';

/** #288 자료실 AI 정리 '자동 제목 짓기'(회사 설정, 기본 꺼짐) — 보기 = 회사 사람, 바꾸기 = 대표·관리자 */
export const GET = handler(async ({ user }) => getAutoTitle(user));
export const PUT = handler(async ({ req, user }) => setAutoTitle(user, await body(req, autoTitleInput)));
