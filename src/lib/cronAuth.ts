import { createRemoteJWKSet, jwtVerify } from 'jose';
import { safeEqual } from './safeEqual';

const GITHUB_JWKS = createRemoteJWKSet(new URL('https://token.actions.githubusercontent.com/.well-known/jwks'));
const TICK_AUDIENCE = 'company-work-os-tick';
/** 이 서버를 부를 수 있는 워크플로 파일(정기 실행·App Store 심사 상태) */
const WORKFLOWS = ['tick.yml', 'appstore-status.yml'];

/**
 * 정기 실행·App Store 심사 상태(#1177) 호출 인증: CRON_SECRET 또는 이 저장소 GitHub Actions 의 OIDC 토큰(audience company-work-os-tick).
 * 12/21 보안 강화: 저장소 이름만 보던 것을 → 기본 가지·main 의 위 두 워크플로가 예약·수동 실행으로 만든 토큰만 받음
 * (아무 가지에 새 워크플로를 올려 만든 토큰으로 정기 작업·청구를 돌리지 못하게). 가지는 SCHEDULER_REFS(쉼표)로 바꿀 수 있음.
 */
export async function cronAuthorized(req: Request): Promise<string | null> {
  const auth = req.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return null;
  if (safeEqual(token, process.env.CRON_SECRET)) return 'secret';
  try {
    const { payload } = await jwtVerify(token, GITHUB_JWKS, { issuer: 'https://token.actions.githubusercontent.com', audience: TICK_AUDIENCE });
    const repo = process.env.SCHEDULER_REPO ?? 'dlehdwo85/dagym-workspace';
    const refs = (process.env.SCHEDULER_REFS ?? 'refs/heads/claude/cool-pascal-h2e787,refs/heads/main').split(',').map((x) => x.trim()).filter(Boolean);
    const ref = String(payload.ref ?? ''); const wf = String(payload.workflow_ref ?? ''); const ev = String(payload.event_name ?? '');
    const wfOk = WORKFLOWS.some((f) => wf === `${repo}/.github/workflows/${f}@${ref}`);
    if (payload.repository === repo && refs.includes(ref) && wfOk && (ev === 'schedule' || ev === 'workflow_dispatch')) return 'github-oidc';
    console.warn('[cron] OIDC 토큰 거절', { ref, wf: wf.split('/').pop(), ev }); // 사람 정보 없음
  } catch { /* 무효 토큰 */ }
  return null;
}
