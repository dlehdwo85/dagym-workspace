import { handler } from '@/lib/api';
import { reviewBox } from '@/lib/tasks';

/** 대표 12/04 확정 B: '내가 요청한 업무' 맨 위 — 검토할 것(완료 확인·보완 요청) · 최근 3일 검토 없이 끝난 것(다시 열기) */
export const GET = handler(async ({ user }) => reviewBox(user));
