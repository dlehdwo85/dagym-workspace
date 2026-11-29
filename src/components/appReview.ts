'use client';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { api } from './client';

/**
 * 로컬 37번 ④: 업무를 완료한 직후 '앱 안 평점 요청'(운영체제 별점 창)을 띄울지 — 앱(WorkInReview 네이티브 플러그인)이 있을 때만.
 * 웹·플러그인이 없는 옛 앱에서는 서버도 부르지 않고 아무 일 없음. 다른 창이 떠 있으면 묻지 않음. 조건은 서버(appReview.ts).
 */
const WorkInReview = registerPlugin<{ requestReview(): Promise<void> }>('WorkInReview');
let busy = false;
export function maybeAskReview(delayMs = 1500) {
  try { if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('WorkInReview')) return; } catch { return; }
  if (busy) return; busy = true;
  setTimeout(async () => {
    try {
      if (document.querySelector('[role="dialog"], [data-sheet]')) return;
      const r = await api<{ ask: boolean; milestone: number | null }>('/api/me/review-prompt');
      if (!r.ask || !r.milestone) return;
      const m = await api<{ ok: boolean }>('/api/me/review-prompt', { body: { milestone: r.milestone } });
      if (m.ok) await WorkInReview.requestReview();
    } catch { /* 평점 요청은 실패해도 조용히 */ } finally { busy = false; }
  }, delayMs);
}
