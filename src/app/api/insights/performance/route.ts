import { handler } from '@/lib/api';
import { delayList, performance } from '@/lib/performance';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 12/21 업무 성과표 — 달별 처리·기한 준수·지연. 볼 수 있는 범위는 lib/performance(장은 자기 부서/팀과 아래, 하위는 상위를 못 봄) */
export const GET = handler(async ({ req, user }) => {
  const p = req.nextUrl.searchParams;
  const delaysOf = p.get('delaysOf');
  if (delaysOf) return delayList(user, UUID.test(delaysOf) ? delaysOf.toLowerCase() : user.id, p.get('month') ?? ''); // 'me' 등 나머지는 본인
  const team = p.get('team');
  return performance(user, { month: p.get('month'), team: team && UUID.test(team) ? team.toLowerCase() : null });
});
