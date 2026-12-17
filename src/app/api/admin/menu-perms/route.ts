import { handler, body, clientIp } from '@/lib/api';
import { menuMatrix, menuPeople, menuPermInput, personMenus, setMenuPerm, setTeamGrants, teamGrantInput } from '@/lib/menuPerms';
import { notFound } from '@/lib/errors';

/** V13 2번: 대표 전용 메뉴 권한 (메뉴 × 등급, 사람별 예외) · #216 2단계 ?user=<id> = 사람 설정 ⑤(메뉴마다 단계·출처) */
export const GET = handler(async ({ req, user }) => {
  const sp = new URL(req.url).searchParams; const who = sp.get('user');
  if (sp.get('view') === 'people') return menuPeople(user); // 대표 12/17: 사람 × 권한 묶음 한눈에
  if (who) { if (!/^[0-9a-f-]{36}$/i.test(who)) throw notFound(); return personMenus(user, who); }
  return menuMatrix(user);
});
export const PUT = handler(async ({ req, user }) => setMenuPerm(user, await body(req, menuPermInput), clientIp(req)));
/** 대표 10/20 4): 사람별 지정 팀(팀 업무 보기) */
export const POST = handler(async ({ req, user }) => setTeamGrants(user, await body(req, teamGrantInput), clientIp(req)));
