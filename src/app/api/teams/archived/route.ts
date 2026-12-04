import { handler } from '@/lib/api';
import { listArchivedTeams } from '@/lib/teams';

/** #175 보관한 부서·팀(되살리기·삭제) */
export const GET = handler(async ({ user }) => listArchivedTeams(user));
