import { handler } from '@/lib/api';
import { teamUsage } from '@/lib/teams';

/** #175 삭제 전에 걸려 있는 것(구성원·업무·자료·일정·권한·아래 단위) */
export const GET = handler<{ id: string }>(async ({ user, params }) => teamUsage(user, params.id));
