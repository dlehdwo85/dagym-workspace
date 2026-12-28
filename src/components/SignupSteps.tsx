'use client';
import { cx } from './ui';

/** V32 3 가입 진행 표시: ① 계정 → ② 회사 → ③ 연락 채널 → ④ 동료 초대 */
export const SIGNUP_STEP_LABELS = ['계정', '회사', '연락 채널', '동료 초대'];
/**
 * 대표 12/29 가입 화면 점검: 신청 전 화면은 계정·회사 2개뿐(연락 채널·동료 초대는 승인 뒤 첫 로그인 안내) → 가입 화면은 apply 로 '1/2'·'2/2'.
 * 첫 로그인 안내(Onboarding)는 apply 없이 예전 그대로 4단계 표시.
 */
export function SignupSteps({ at, apply = false }: { at: number; apply?: boolean }) {
  const labels = apply ? SIGNUP_STEP_LABELS.slice(0, 2) : SIGNUP_STEP_LABELS;
  const rest = labels.slice(at).join(' → ');
  return (
    <div className="mb-4" data-testid="signup-steps" aria-label={`가입 ${at}/${labels.length} 단계`}>
      <div className="flex items-center justify-between text-xs text-ink-3"><span className="font-semibold text-brand-700">{at}/{labels.length} · {labels[at - 1]}</span><span>{apply && rest ? `다음: ${rest}` : rest}</span></div>
      <ol className="mt-1.5 flex gap-1">{labels.map((l, i) => <li key={l} className={cx('h-1.5 flex-1 rounded-full', i < at ? 'bg-brand-600' : 'bg-slate-200')} />)}</ol>
    </div>
  );
}
