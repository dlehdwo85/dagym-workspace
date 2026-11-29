/**
 * 로컬 37번 ④(대표 11/29 '안드로이드 아이폰 모두 워크인 검색했을 때 상위에'): 앱 안 평점 요청 — 웹 쪽 조건만.
 * 앱(네이티브 플러그인 WorkInReview.requestReview)이 있을 때만 화면이 묻고, 서버는 '지금 물어도 되는가'만 정한다.
 * - 그 사람이 완료한 업무가 10·30·100개째에 닿은 직후(아직 그 단계로 묻지 않았을 때)
 * - 가입 3일 뒤부터 · 지난번에 물은 지 120일 뒤(애플은 1년에 3번까지만 실제로 띄움)
 * - 승인 대기 계정은 묻지 않음 · '좋아요?'로 먼저 거르지 않음(구글 금지) — 운영체제 창만
 */
import { z } from 'zod';
import { db } from './db';
import type { SessionUser } from './types';

export const REVIEW_STEPS = [10, 30, 100] as const;
const DAY = 864e5;

export async function reviewPrompt(u: SessionUser) {
  const sql = db();
  const [r] = await sql<{ created_at: Date; signup_pending: boolean; asked_at: Date | null; step: number | null; done: number }[]>`
    select u.created_at, u.signup_pending, s.review_asked_at as asked_at, s.review_milestone as step,
      (select count(*)::int from tasks t where t.deleted_at is null and t.status = 'done'
         and (t.assignee_id = ${u.id} or exists (select 1 from task_assignees a where a.task_id = t.id and a.user_id = ${u.id} and a.done_at is not null))) as done
    from users u left join user_settings s on s.user_id = u.id where u.id = ${u.id}`;
  if (!r) return { ask: false, reason: 'no_user', done: 0, milestone: null };
  const next = REVIEW_STEPS.find((m) => m > (r.step ?? 0) && r.done >= m) ?? null;
  const reason = r.signup_pending ? 'pending' : Date.now() - new Date(r.created_at).getTime() < 3 * DAY ? 'new_user'
    : !next ? 'no_milestone' : r.asked_at && Date.now() - new Date(r.asked_at).getTime() < 120 * DAY ? 'recent' : null;
  return { ask: reason === null, reason, done: r.done, milestone: reason === null ? next : null };
}

export const reviewAskedInput = z.object({ milestone: z.number().int().refine((m) => (REVIEW_STEPS as readonly number[]).includes(m), '단계가 아닙니다') });
/** 물어본 때 남기기(띄웠는지는 앱이 알 수 없음) — 지금 물어도 되는 단계일 때만 */
export async function markReviewAsked(u: SessionUser, i: z.infer<typeof reviewAskedInput>) {
  const p = await reviewPrompt(u);
  if (!p.ask || p.milestone !== i.milestone) return { ok: false, reason: p.reason ?? 'not_this_step' };
  await db()`insert into user_settings (user_id, review_asked_at, review_milestone) values (${u.id}, now(), ${i.milestone})
    on conflict (user_id) do update set review_asked_at = now(), review_milestone = excluded.review_milestone, updated_at = now()`;
  return { ok: true };
}
