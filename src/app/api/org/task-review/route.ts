import { z } from 'zod';
import { handler, body, clientIp } from '@/lib/api';
import { getTaskReview, setTaskReview } from '@/lib/tasks';

/** 12/22 대표 회사 설정: 다른 사람이 맡긴 업무는 검토 뒤 완료(기본 켬) — 보기는 회사 사람, 바꾸기는 회사 정보 편집 권한(감사 기록) */
export const GET = handler(async ({ user }) => getTaskReview(user));
export const PUT = handler(async ({ req, user }) => setTaskReview(user, await body(req, z.object({ on: z.boolean() })), clientIp(req)));
