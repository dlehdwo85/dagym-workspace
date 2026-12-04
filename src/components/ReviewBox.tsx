'use client';
import { useState } from 'react';
import { CircleCheck, RotateCcw } from 'lucide-react';
import { api, broadcastRefresh, useApi } from './client';
import { Button, fmtDateTime, toast } from './ui';

/**
 * 대표 12/04 확정 B(가)(나): '내가 요청한 업무' 맨 위 —
 *  ① 검토할 것: 담당자가 [검토 요청]한 업무를 여기서 바로 [완료 확인]·[보완 요청]
 *  ② 최근 완료: 담당자가 검토 없이 바로 끝낸 업무(3일) — 바로 완료가 기본이라 놓치지 않게 모아 보여 주고, 고칠 게 있으면 [다시 열기]
 * 둘 다 없으면 아무것도 그리지 않는다.
 */
type Rv = { id: string; title: string; assignee_name: string | null; review_requested_at: string | null };
type Dn = { id: string; title: string; assignee_name: string | null; completed_at: string };

export function ReviewBox({ onOpen }: { onOpen: (id: string) => void }) {
  const { data, reload } = useApi<{ review: Rv[]; recentDone: Dn[] }>('/api/tasks/review-box');
  const [busy, setBusy] = useState<string | null>(null);
  const review = data?.review ?? [], recentDone = data?.recentDone ?? [];
  if (!review.length && !recentDone.length) return null;

  async function run(id: string, fn: () => Promise<string | null>) {
    setBusy(id);
    try { const msg = await fn(); if (msg) { toast.ok(msg); reload(); broadcastRefresh(); } }
    catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  }
  const approve = (t: Rv) => run(t.id, async () => { await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: 'done' } }); return '최종 완료 처리했습니다'; });
  // 보완 요청·다시 열기 = 진행 중으로 되돌리고 사유를 댓글로 남김(담당자에게 알림)
  const sendBack = (t: { id: string }, ask: string, done: string) => run(t.id, async () => {
    const note = (prompt(ask) ?? '').trim();
    if (!note) return null;
    await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: 'in_progress', reviewNote: note } });
    await api(`/api/tasks/${t.id}/comments`, { body: { body: `[보완 요청] ${note}` } }).catch(() => {});
    return done;
  });
  const title = (t: { id: string; title: string }) => (
    <button type="button" className="min-w-0 flex-1 basis-40 truncate text-left font-medium hover:underline" onClick={() => onOpen(t.id)} title={t.title}>{t.title}</button>
  );

  return (
    <section className="mb-3 space-y-3 rounded-card border border-line bg-white p-3" data-testid="review-box" aria-label="검토할 것과 최근 완료">
      {!!review.length && (
        <div data-testid="review-box-todo">
          <h3 className="text-sm font-semibold">검토할 것 <span className="tabular-nums text-amber-700">{review.length}</span></h3>
          <p className="text-xs text-ink-3">담당자가 확인을 요청한 업무입니다. 여기서 바로 처리할 수 있어요.</p>
          <ul className="mt-1.5 divide-y divide-line">
            {review.map((t) => (
              <li key={t.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm" data-testid="review-box-row" data-title={t.title}>
                {title(t)}
                <span className="shrink-0 text-xs text-ink-3">{t.assignee_name ?? '담당 없음'}{t.review_requested_at ? ` · ${fmtDateTime(t.review_requested_at)} 요청` : ''}</span>
                <span className="flex shrink-0 gap-1">
                  <Button size="sm" disabled={busy === t.id} onClick={() => approve(t)} data-testid="review-box-approve"><CircleCheck />완료 확인</Button>
                  <Button size="sm" variant="secondary" disabled={busy === t.id} onClick={() => sendBack(t, '보완 요청 내용을 입력하세요', '보완을 요청했습니다')} data-testid="review-box-reject">보완 요청</Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!recentDone.length && (
        <div data-testid="review-box-done">
          <h3 className="text-sm font-semibold">최근 완료 <span className="tabular-nums text-ink-3">{recentDone.length}</span></h3>
          <p className="text-xs text-ink-3">담당자가 바로 끝낸 업무입니다(최근 3일). 고칠 게 있으면 다시 열어 주세요.</p>
          <ul className="mt-1.5 divide-y divide-line">
            {recentDone.map((t) => (
              <li key={t.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm" data-testid="review-box-done-row" data-title={t.title}>
                {title(t)}
                <span className="shrink-0 text-xs text-ink-3">{t.assignee_name ?? '담당 없음'} · {fmtDateTime(t.completed_at)} 완료</span>
                <Button size="sm" variant="secondary" className="shrink-0" disabled={busy === t.id} onClick={() => sendBack(t, '다시 열 이유(보완할 내용)를 적어 주세요 — 담당자에게 알림이 갑니다', '다시 열었습니다 — 담당자에게 알렸습니다')} data-testid="review-box-reopen"><RotateCcw />다시 열기</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
