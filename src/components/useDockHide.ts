'use client';
import { useSyncExternalStore } from 'react';

/**
 * PC 오른쪽 아래 떠 있는 메신저·AI 버튼의 모양.
 * - 로컬 검수 10/19: 아래로 스크롤하는 동안 숨기고, 위로 올리거나 맨 아래 근처·맨 위에서는 다시 보임.
 * - #290(대표 12/11 "위치 그대로 두고 확인 버튼만 최대한 겹치지 않도록"): 버튼 자리 밑에 누를 것(단추·링크·입력칸·업무 줄)이 깔리면
 *   화면 오른쪽 끝의 작은 단추로 접고(mini), 그 자리에도 누를 것이 있으면 숨김(hidden). 창(대화상자)·메뉴·[선택] 뒤 묶음 막대가 열려 있어도 숨김.
 *   위치(오른쪽 아래)는 그대로 — 밑이 비면 원래 크기로 돌아옴.
 * - #293(대표 12/12 '글자를 치면 한참 뒤에 써진다'): 1초마다 검사하던 것을 없애고 스크롤이 멈출 때·창 크기·화면이 바뀐 뒤(0.4초 묶음)에만.
 *   입력칸에 커서가 있는 동안은 밑 검사(elementsFromPoint)를 하지 않음(창이 열렸는지만 봄 — 가벼움). 검사 점은 16px 간격 + 끝줄.
 * - #294(대표 12/12 "작아지는 게 어색함"): 작게 접는 단계(mini) 없앰 — 원래 크기 또는 숨김만.
 *   폭 240px 넘는 줄·카드(업무 줄·폴더 카드의 빈 끝)는 무시하고 작은 단추·칩·입력칸만 따짐. 숨긴 동안 마우스가 오른쪽 아래 구석(180×140)에
 *   오면 다시 보임. 화면이 바뀐 뒤 0.8초·2초에 한 번 더 검사(다 그린 뒤). 겹침 검사기(overlap.mjs findFixedCovers)도 같은 기준.
 */
export type DockMode = 'full' | 'hidden';

// 버튼 자리(px, 오른쪽·아래에서): dockCls 의 클래스와 같은 값이어야 함
const FULL = [{ r: 24, b: 24, s: 48 }, { r: 88, b: 24, s: 48 }]; // AI(right-6) · 메신저(right-[5.5rem]), bottom-6, size-12
// 겹침 검사기(tests/e2e/overlap.mjs findFixedCovers)와 같은 '누를 것' + 업무 줄
const CLICKABLE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=checkbox],[role=switch],[role=option],[tabindex="0"],[data-task-id]';
const TYPEABLE = 'input,select,textarea,[contenteditable="true"]';
/** #294: 이보다 넓은 줄·카드는 '누를 것'으로 안 셈(빈 오른쪽 끝이 깔려도 실제로 가리는 것 없음) — overlap.mjs 와 같은 값 */
export const DOCK_WIDE = 240;
/** #294: 숨긴 동안 마우스가 여기(오른쪽 아래 구석) 오면 다시 보임 */
const CORNER = { w: 180, h: 140 };
const OVERLAY = '[role="dialog"]:not([data-testid="msg-dock"]):not([data-testid="ai-dock"]),[aria-modal="true"],[role="menu"],[role="listbox"],[role="toolbar"],[data-dock-hide]';

const visible = (el: Element) => {
  const h = el as HTMLElement;
  if (h.checkVisibility) return h.checkVisibility({ opacityProperty: true, visibilityProperty: true } as any);
  const r = h.getBoundingClientRect(); return r.width > 0 && r.height > 0;
};

/** 검사 점: 3px 부터 16px 간격 + 끝(s-3) */
const gridPts = (s: number) => { const a: number[] = []; for (let d = 3; d < s - 3; d += 16) a.push(d); a.push(s - 3); return a; };

/** 입력칸·글 상자·편집 칸에 커서가 있는지 */
const editing = () => {
  const a = document.activeElement as HTMLElement | null;
  if (!a || a === document.body) return false;
  if (a.isContentEditable || a.tagName === 'TEXTAREA') return true;
  return a.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|color|file|image)$/i.test((a as HTMLInputElement).type);
};

/** 버튼 자리 밑에 작은 누를 것(단추·칩·입력칸)이 깔렸는지 — 자리 안 여러 점에서 버튼을 뺀 맨 위 요소를 봄 */
function covered(spots: { r: number; b: number; s: number }[]) {
  const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
  for (const { r, b, s } of spots) {
    const x0 = W - r - s, y0 = H - b - s;
    const pts = gridPts(s);
    for (const dx of pts) for (const dy of pts) {
      const under = document.elementsFromPoint(x0 + dx, y0 + dy).find((e) => !e.closest('[data-dock]'));
      if (!under || under === document.body || under === document.documentElement) continue;
      const c = under.closest(CLICKABLE);
      if (!c || getComputedStyle(c).position === 'fixed') continue;
      if (!c.matches(TYPEABLE) && c.getBoundingClientRect().width > DOCK_WIDE) continue; // 넓은 줄·카드의 빈 끝
      return true;
    }
  }
  return false;
}

let mode: DockMode = 'full';
let coverHidden = false; // 마지막 밑 검사 결과(입력 중에는 이것을 그대로 씀)
let coverPath = '';
let inCorner = false;
let scrollHidden = false;
let cornerOn = false;
const subs = new Set<() => void>();
let stop: (() => void) | null = null;

const onCornerMove = (e: PointerEvent) => {
  const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
  const now = e.clientX >= W - CORNER.w && e.clientY >= H - CORNER.h;
  if (now !== inCorner) { inCorner = now; compute(); }
};
function watchCorner(on: boolean) {
  if (on === cornerOn) return;
  cornerOn = on;
  if (on) window.addEventListener('pointermove', onCornerMove, { passive: true });
  else { window.removeEventListener('pointermove', onCornerMove); inCorner = false; }
}

function compute() {
  if (typeof window === 'undefined') return;
  let next: DockMode = 'full';
  if (window.innerWidth >= 640) { // 휴대폰은 버튼 자체가 없음
    const overlay = [...document.querySelectorAll(OVERLAY)].some(visible);
    // #293: 치는 동안은 밑 검사 안 함 — 단 화면(주소)이 바뀌었으면 한 번 봄
    if (!overlay && (!editing() || location.pathname !== coverPath)) { coverHidden = covered(FULL); coverPath = location.pathname; }
    watchCorner(coverHidden && !overlay);
    if (overlay || scrollHidden || (coverHidden && !inCorner)) next = 'hidden';
  } else watchCorner(false);
  // html 에는 data-dock-state(data-dock 로 하면 html 전체가 '버튼 안'으로 잡혀 밑 검사가 늘 비어 보임)
  if (next !== mode) { mode = next; document.documentElement.dataset.dockState = next; subs.forEach((f) => f()); }
}

function start() {
  let last = window.scrollY, t: ReturnType<typeof setTimeout> | null = null;
  const settle: ReturnType<typeof setTimeout>[] = [];
  let path = location.pathname;
  // 스크롤 멈춤·창 크기·칸 벗어남은 0.15초, 화면 바뀜(MutationObserver)은 0.4초 묶음 — 먼저 잡힌 쪽 시각으로 한 번
  const later = (ms: number) => () => { if (!t) t = setTimeout(() => { t = null; compute(); }, ms); };
  const soon = later(150), batch = later(400);
  /** #294: 화면이 다 그려진 뒤 한 번 더(0.8초·2초) */
  const recheck = () => { settle.splice(0).forEach(clearTimeout); settle.push(setTimeout(compute, 800), setTimeout(compute, 2000)); };
  const onMut = () => { if (location.pathname !== path) { path = location.pathname; recheck(); } batch(); };
  const onScroll = () => {
    const y = window.scrollY;
    const nearEnd = window.innerHeight + y >= document.documentElement.scrollHeight - 120;
    if (y < 80 || nearEnd || y < last - 4) scrollHidden = false;
    else if (y > last + 4) scrollHidden = true;
    last = y; if (scrollHidden) compute(); soon(); // 숨길 때는 바로(가벼움), 밑에 깔린 것 검사는 멈춘 뒤 한 번
  };
  const mo = new MutationObserver(onMut);
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden', 'class', 'aria-expanded'] });
  const onVis = () => { if (document.visibilityState !== 'hidden') soon(); };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', soon);
  document.addEventListener('focusout', soon);
  document.addEventListener('visibilitychange', onVis);
  compute(); recheck();
  return () => { mo.disconnect(); if (t) clearTimeout(t); settle.forEach(clearTimeout); watchCorner(false);
    window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', soon); document.removeEventListener('focusout', soon); document.removeEventListener('visibilitychange', onVis); };
}

function subscribe(f: () => void) {
  subs.add(f);
  if (!stop) stop = start();
  return () => { subs.delete(f); if (!subs.size && stop) { stop(); stop = null; } };
}

export function useDockHide(): DockMode {
  return useSyncExternalStore(subscribe, () => mode, () => 'full' as DockMode);
}

/** 버튼 자리·크기 클래스(위 FULL 과 같은 값) — #294: 원래 크기 또는 숨김만 */
export function dockCls(m: DockMode, kind: 'ai' | 'msg') {
  const full = kind === 'ai' ? 'bottom-6 right-6 size-12' : 'bottom-6 right-[5.5rem] size-12';
  if (m === 'hidden') return `${full} pointer-events-none translate-y-20 opacity-0`;
  return `${full} translate-y-0 opacity-100`;
}
