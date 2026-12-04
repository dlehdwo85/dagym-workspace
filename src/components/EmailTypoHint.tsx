'use client';
import { emailTypo } from '@/lib/emailTypo';

/** #214 메일 주소 흔한 오타 제안(gamil.com → gmail.com) — 고치지는 않고 [고치기]를 누르면 바꿈. 합류 신청·가입·직원 초대 */
export function EmailTypoHint({ value, onFix, testid = 'email-typo' }: { value: string; onFix: (v: string) => void; testid?: string }) {
  const s = emailTypo(value);
  if (!s) return null;
  return (
    <p className="mt-1 text-xs text-amber-800" role="status" data-testid={testid}>
      혹시 <b className="break-all">{s}</b> 인가요?{' '}
      <button type="button" className="font-semibold text-brand-700 underline" onClick={() => onFix(s)} data-testid={`${testid}-fix`}>고치기</button>
    </p>
  );
}
