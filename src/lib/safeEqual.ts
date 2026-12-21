import { timingSafeEqual } from 'node:crypto';

/**
 * 12/21 보안 강화: 비밀값·서명 비교 한 곳 — 바이트 길이를 먼저 맞추고 상수 시간 비교.
 * 글자 수만 같고 바이트 수가 다른 값(한글 등)이 들어와도 예외(500) 없이 false, 기준값이 비면(설정 안 됨) 늘 false.
 */
export function safeEqual(got: string | null | undefined, want: string | null | undefined): boolean {
  if (typeof got !== 'string' || typeof want !== 'string' || !want) return false;
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
