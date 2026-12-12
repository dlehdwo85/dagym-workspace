import { body, clientIp, handler } from '@/lib/api';
import { adminSites, adminSitesInput, saveAdminSites } from '@/lib/sites';

/** #219 사용자 관리 › 부서·팀 › 현장(관리자): 현장 목록(추가·이름·줄임 이름·숨김·순서·지우기) + 현장마다 담당 직원 + #297 지점 보고 작성·검토 담당(보고 화면은 읽기만) */
export const GET = handler(async ({ user }) => adminSites(user));
export const PUT = handler(async ({ req, user }) => saveAdminSites(user, await body(req, adminSitesInput), clientIp(req)));
