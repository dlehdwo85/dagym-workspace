'use client';
import { useSyncExternalStore } from 'react';

/**
 * PC 오른쪽 아래 떠 있는 메신저·AI 버튼의 모양.
 * - 로컬 검수 10/19: 아래로 스크롤하는 동안 숨기고, 위로 올리거나 맨 아래 근처·맨 위에서는 다시 보임.
 * - #290(대표 12/11 "위치 그대로 두고 확인 버튼만 최대한 겹치지 않도록"): 버튼 자리 밑에 누를 것(단추·링크·입력칸·업무 줄)이 깔리면
 *   화면 오른쪽 끝의 작은 단추로 접고(mini), 그 자리에도 누를 것이 있으면 숨김(hidden). 창(대화상자)·메뉴·[선택] 뒤 묶음 막대가 열려 있어도 숨김.
 *   위치(오른쪽 아래)는 그대로 — 밑이 비면 원래 크기로 돌아옴.
 */
export type DockMode = 'full' | 'mini' | 'hidden';

// 버튼 자리(px, 오른쪽·아래에서): dockCls 의 클래스와 같은 값이어야 함
const FULL = [{ r: 24, b: 24, s: 48 }, { r: 88, b: 24, s: 48 }]; // AI(right-6) · 메신저(right-[5.5rem]), bottom-6, size-12
const MINI = [{ r: 2, b: 8, s: 24 }, { r: 2, b: 36, s: 24 }]; // AI(right-0.5 bottom-2) · 메신저(right-0.5 bottom-9), size-6
// 겹침 검사기(tests/e2e/overlap.mjs findFixedCovers)와 같은 '누를 것' + 업무 줄
const CLICKABLE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=checkbox],[role=switch],[role=option],[tabindex="0"],[data-task-id]';
const OVERLAY = '[role="dialog"]:not([data-testid="msg-dock"]):not([data-testid="ai-dock"]),[aria-modal="true"],[role="menu"],[role="listbox"],[role="toolbar"],[data-dock-hide]';

const visible = (el: Element) => {
  const h = el as HTMLElement;
  if (h.checkVisibility) return h.checkVisibility({ opacityProperty: true, visibilityProperty: true } as any);
  const r = h.getBoundingClientRect(); return r.width > 0 && r.height > 0;
};

/** 버튼 자리 밑에 누를 것이 깔렸는지 — 자리 안 여러 점에서 버튼을 뺀 맨 위 요소를 봄 */
function covered(spots: { r: number; b: number; s: number }[]) {
  const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
  for (const { r, b, s } of spots) {
    const x0 = W - r - s, y0 = H - b - s;
    for (let dx = 3; dx < s; dx += 7) for (let dy = 3; dy < s; dy += 7) {
      const under = document.elementsFromPoint(x0 + dx, y0 + dy).find((e) => !e.closest('[data-dock]'));
      if (!under || under === document.body || under === document.documentElement) continue;
      const c = under.closest(CLICKABLE);
      if (c && getComputedStyle(c).position !== 'fixed') return true;
    }
  }
  return false;
}

let mode: DockMode = 'full';
let scrollHidden = false;
const subs = new Set<() => void>();
let stop: (() => void) | null = null;

function compute() {
  if (typeof window === 'undefined') return;
  let next: DockMode = 'full';
  if (window.innerWidth >= 640) { // 휴대폰은 버튼 자체가 없음
    const overlay = [...document.querySelectorAll(OVERLAY)].some(visible);
    if (overlay || scrollHidden) next = 'hidden';
    else if (covered(FULL)) next = covered(MINI) ? 'hidden' : 'mini';
  }
  // html 에는 data-dock-state(data-dock 로 하면 html 전체가 '버튼 안'으로 잡혀 밑 검사가 늘 비어 보임)
  if (next !== mode) { mode = next; document.documentElement.dataset.dockState = next; subs.forEach((f) => f()); }
}

function start() {
  let last = window.scrollY, t: ReturnType<typeof setTimeout> | null = null;
  const soon = () => { if (!t) t = setTimeout(() => { t = null; compute(); }, 120); };
  const onScroll = () => {
    const y = window.scrollY;
    const nearEnd = window.innerHeight + y >= document.documentElement.scrollHeight - 120;
    if (y < 80 || nearEnd || y < last - 4) scrollHidden = false;
    else if (y > last + 4) scrollHidden = true;
    last = y; if (scrollHidden) compute(); soon(); // 숨길 때는 바로(가벼움), 밑에 깔린 것 검사는 멈춘 뒤 한 번
  };
  const mo = new MutationObserver(soon);
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden', 'class', 'aria-expanded'] });
  const iv = setInterval(() => { if (document.visibilityState !== 'hidden') compute(); }, 1000);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', soon);
  compute();
  return () => { mo.disconnect(); clearInterval(iv); if (t) clearTimeout(t); window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', soon); };
}

function subscribe(f: () => void) {
  subs.add(f);
  if (!stop) stop = start();
  return () => { subs.delete(f); if (!subs.size && stop) { stop(); stop = null; } };
}

export function useDockHide(): DockMode {
  return useSyncExternalStore(subscribe, () => mode, () => 'full' as DockMode);
}

/** 버튼 자리·크기 클래스(위 FULL·MINI 와 같은 값) — 접힌 단추는 화면 오른쪽 끝에 세로로(아래 AI, 위 메신저) */
export function dockCls(m: DockMode, kind: 'ai' | 'msg') {
  const full = kind === 'ai' ? 'bottom-6 right-6 size-12' : 'bottom-6 right-[5.5rem] size-12';
  if (m === 'mini') return `${kind === 'ai' ? 'bottom-2' : 'bottom-9'} right-0.5 size-6 [&_svg]:size-3.5 [&_.dock-label]:hidden opacity-90 hover:opacity-100`;
  if (m === 'hidden') return `${full} pointer-events-none translate-y-20 opacity-0`;
  return `${full} translate-y-0 opacity-100`;
}
