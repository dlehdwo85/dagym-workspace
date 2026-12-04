import { z } from 'zod';
import { handler, body, clientIp } from '@/lib/api';
import { deleteTeam, teamDeleteInput, teamInput, updateTeam } from '@/lib/teams';

export const PATCH = handler<{ id: string }>(async ({ req, user, params }) =>
  updateTeam(user, params.id, await body(req, teamInput.partial().extend({ archived: z.boolean().optional() })), clientIp(req)));

/** #175 삭제(합치기): 걸려 있는 것이 있으면 moveTo(옮길 부서·팀) 또는 dropMembers(구성원만 빼기) */
export const DELETE = handler<{ id: string }>(async ({ req, user, params }) => deleteTeam(user, params.id, await body(req, teamDeleteInput), clientIp(req)));
