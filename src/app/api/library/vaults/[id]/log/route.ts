import { handler } from '@/lib/api';
import { vaultLog } from '@/lib/vault';

// 열람 기록 — 보관함 관리자 + 대표·관리자(볼 사람이 아니면 파일 이름 없이)
export const GET = handler<{ id: string }>(async ({ user, params }) => vaultLog(user, params.id));
