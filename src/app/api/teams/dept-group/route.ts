import { handler, body, clientIp } from '@/lib/api';
import { deptGroupInput, deptGroupPreview, setDeptGroup } from '@/lib/deptGroup';

/** #193 회사 설정 '부서는 묶음만' — 켜기 전 미리보기(묶음 부서에 직접 있는 사람·걸린 업무 → 옮길 팀) · 대표·관리자만 */
export const GET = handler(async ({ user }) => deptGroupPreview(user));
/** 켜기(고른 대로 옮긴 뒤 — 남은 것이 있으면 400) · 끄기 */
export const PUT = handler(async ({ req, user }) => setDeptGroup(user, await body(req, deptGroupInput), clientIp(req)));
