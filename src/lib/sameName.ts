import type { Sql } from './db';

/**
 * #211 ③-1(데스크톱 12/05 · 대표 확정): 같은 이름 두 계정 경고 — 합류 승인·직원 초대 때 이미 있는 같은 이름의 계정을 먼저 보여 준다.
 * 이름 비교는 띄어쓰기·대소문자만 무시(화면 쪽 nameKey 와 같은 규칙). 심사용 체험 계정은 빼고, 같은 이메일(=같은 계정)도 뺀다.
 */
export const nameKey = (s: string) => s.replace(/\s+/g, '').toLowerCase();

export type SameNameUser = { id: string; name: string; email: string; status: string; role: string; title: string | null; leftAt: string | null; lastLoginAt: Date | null };

export async function sameNameUsers(sql: Sql, tenant: string, name: string, excludeEmail?: string | null): Promise<SameNameUser[]> {
  const key = nameKey(name);
  if (!key) return [];
  return sql<SameNameUser[]>`
    select id, name, email, status, role, title, left_at::text as "leftAt", last_login_at as "lastLoginAt" from users
    where tenant = ${tenant} and regexp_replace(lower(name), '\\s+', '', 'g') = ${key} and not coalesce(is_demo, false) and deleted_at is null
      and lower(email) <> ${(excludeEmail ?? '').toLowerCase()}
    order by (status = 'active') desc, created_at limit 5`;
}
