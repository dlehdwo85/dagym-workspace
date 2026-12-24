'use client';
import { useEffect, useRef } from 'react';
import { ownState } from './urlState';

/**
 * V14 39번: 뒤로가기 = 직전 화면.
 * - useBackClose: 화면 안에서 여는 상세(오버레이·패널)는 history 에 한 칸 쌓는다 → 브라우저·앱 뒤로가기는 오버레이만 닫고 화면(캘린더 날짜·보기·스크롤)은 그대로.
 *   버튼으로 닫으면 쌓은 칸을 되돌린다(뒤로가기 두 번 누를 필요 없게).
 * - useSheetBack: 모달·시트는 앱 하드웨어 뒤로 버튼이 먼저 닫는다(시트 → history → 홈 순서, native.ts).
 */
// #648(대표 10/25 23:20 '앱 캘린더 미리보기 [일정 편집] 눌러도 편집 창이 안 열림'): 한 창을 단추로 닫으며(history.back()) 같은 번에 다른 창을 여는 경우
// — 되돌리기(popstate)는 비동기라 새 창이 먼저 칸을 쌓으면 그 popstate 가 새 창의 칸을 걷어 가 새 창이 바로 닫혔다(미리보기 → 편집 창·업무 패널).
// 닫는 창이 되돌리는 중(backPending)이면 새 창은 그 popstate 가 온 뒤에 칸을 쌓고, 칸을 쌓기 전에 온 popstate 는 무시한다.
let backPending = 0;
const dones: (() => void)[] = []; // history.back() 하나당 popstate 하나 — 부른 순서대로 처리
const deferred: (() => void)[] = []; // 되돌리기가 끝난 뒤 칸을 쌓을 새 창
let globalOn = false;
function ensureGlobalPop() { if (globalOn) return; globalOn = true; window.addEventListener('popstate', () => dones.shift()?.()); }

export function useBackClose(open: boolean, onClose: () => void, param?: [string, string]) {
  const close = useRef(onClose); close.current = onClose;
  const [key, val] = param ?? [];
  useEffect(() => {
    if (!open) return;
    ensureGlobalPop();
    const id = Math.random().toString(36).slice(2);
    // #535(대표 10/24 '승인 대기 상세 → 뒤로가기 → 마케팅 홈'): param 이 있으면 주소에도 ?key=val 을 남김(새로 고침·공유해도 같은 창)
    // 링크로 바로 들어와 이미 ?key=val 인 창은 기록을 더 쌓지 않음 — 뒤로가기는 들어오기 전 화면, 닫기 단추는 key 만 지움
    const url0 = new URL(window.location.href);
    const y0 = window.scrollY, path0 = url0.pathname; // #535(로컬 10/24 08:23): 닫으면 목록을 연 자리로
    const direct = !!key && url0.searchParams.get(key) === val;
    let pushed = direct, popped = false, timer: ReturnType<typeof setTimeout> | null = null;
    const push = () => {
      if (pushed) return;
      pushed = true;
      const i = deferred.indexOf(push); if (i >= 0) deferred.splice(i, 1);
      if (timer) { clearTimeout(timer); timer = null; }
      // #242 2단계: 기록 값에 Next 내부 값을 넣지 않아야 라우터도 ?key= 를 알아, 상세에서 다른 화면에 갔다 뒤로 오면 그 상세를 다시 열 수 있음(ownState)
      const url = new URL(window.location.href);
      if (key && val) url.searchParams.set(key, val);
      window.history.pushState({ ...ownState(), __overlay: id }, '', key ? url.toString() : undefined);
    };
    const onPop = () => {
      if (!pushed) return; // #648: 아직 우리 칸을 쌓기 전(앞 창이 닫히며 되돌린 popstate)
      if (!direct && window.history.state?.__overlay === id) return;
      popped = true;
      close.current();
    };
    window.addEventListener('popstate', onPop);
    if (!direct) { if (backPending > 0) { deferred.push(push); timer = setTimeout(push, 400); } else push(); }
    return () => {
      window.removeEventListener('popstate', onPop);
      const i = deferred.indexOf(push); if (i >= 0) deferred.splice(i, 1);
      if (timer) clearTimeout(timer);
      keepScroll(y0, path0);
      if (popped) return;
      if (direct) { // 닫기 단추: 주소에서 key 만 지움(기록은 그대로)
        const u = new URL(window.location.href);
        if (key && u.searchParams.get(key) === val) { u.searchParams.delete(key); window.history.replaceState(ownState(), '', u.toString()); }
        return;
      }
      if (!pushed) return; // 칸을 쌓기 전에 닫힘
      // 버튼으로 닫음: 아직 우리 칸 위에 있으면 한 칸 되돌림 (다른 화면으로 이동해 닫힌 경우는 그대로)
      if (window.history.state?.__overlay === id) {
        backPending++;
        let ran = false;
        const done = () => {
          if (ran) return;
          ran = true;
          const j = dones.indexOf(done); if (j >= 0) dones.splice(j, 1);
          backPending = Math.max(0, backPending - 1);
          if (backPending === 0) deferred.splice(0).forEach((f) => f());
        };
        dones.push(done); setTimeout(done, 400);
        window.history.back();
      }
    };
  }, [open, key, val]);
}

/**
 * #535(로컬 10/24 08:23 '목록을 내린 뒤 상세를 열고 뒤로가기 → 맨 위'): 덮어 연 창을 닫은 뒤 스크롤을 연 자리로 되돌린다.
 * 닫는 동안 화면이 다시 그려지며(라우터 복원·목록 새로 고침) 위치가 바뀌는 경우까지 0.7초쯤 몇 번 맞춤 — 사람이 그사이 스크롤하거나 다른 화면으로 가면 멈춤
 */
export function keepScroll(y: number, path = window.location.pathname) {
  if (!(y > 0)) return;
  let n = 0, stop = false;
  const evs = ['wheel', 'touchstart', 'keydown'] as const;
  const user = () => { stop = true; };
  evs.forEach((e) => window.addEventListener(e, user, { passive: true, capture: true }));
  const tick = () => {
    if (stop || window.location.pathname !== path) { evs.forEach((e) => window.removeEventListener(e, user, { capture: true })); return; }
    if (Math.abs(window.scrollY - y) > 2) window.scrollTo(0, y);
    if (++n < 8) setTimeout(tick, n < 3 ? 30 : 110); else evs.forEach((e) => window.removeEventListener(e, user, { capture: true }));
  };
  requestAnimationFrame(tick);
}

/**
 * #242 2단계(대표 10/24 '창 닫기·돌아가기를 누르면 다른 화면으로 넘어가지 않게'): 다른 화면에 갔다 뒤로가기로 돌아와 다시 그려진 화면을 보던 위치로.
 * 목록을 다시 불러와 늦게 길어져도 그 높이가 될 때까지 기다렸다 맞추고(0.3초 뒤 한 번 더 확인) 끝 — 2.5초 지나거나 사람이 스크롤·터치·클릭하면 멈춤
 */
export function restoreScroll(y: number) {
  if (!(y > 0)) return;
  const path = window.location.pathname, t0 = Date.now();
  let stop = false, hit = 0;
  const evs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const user = () => { stop = true; };
  evs.forEach((e) => window.addEventListener(e, user, { passive: true, capture: true }));
  const end = () => evs.forEach((e) => window.removeEventListener(e, user, { capture: true }));
  // 돌아온 화면이 조금 짧아졌으면(읽음 처리로 줄이 접히는 등) 다 그려진 뒤(높이가 늘었다가 0.4초 그대로) 갈 수 있는 가장 가까운 위치로
  let lastH = document.documentElement.scrollHeight, grew = false, same = 0;
  const near = () => { const max = document.documentElement.scrollHeight - window.innerHeight; if (max > 0 && Math.abs(window.scrollY - Math.min(y, max)) > 2) window.scrollTo(0, Math.min(y, max)); };
  const tick = () => {
    if (stop || window.location.pathname !== path) { end(); return; }
    if (Date.now() - t0 > 2500) { near(); end(); return; }
    const h = document.documentElement.scrollHeight;
    if (h - window.innerHeight >= y - 2) {
      if (Math.abs(window.scrollY - y) > 2) window.scrollTo(0, y);
      if (++hit >= 2) { end(); return; }
      setTimeout(tick, 300); return;
    }
    if (h > lastH) { grew = true; same = 0; } else if (h === lastH) same += 100; else same = 0;
    lastH = h;
    if (grew && same >= 400) { near(); end(); return; }
    setTimeout(tick, 100);
  };
  requestAnimationFrame(tick);
}

const sheets: { id: number; close: () => void }[] = [];
let seq = 0;
export function useSheetBack(open: boolean, onClose: () => void) {
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const id = ++seq;
    sheets.push({ id, close: () => close.current() });
    return () => { const i = sheets.findIndex((s) => s.id === id); if (i >= 0) sheets.splice(i, 1); };
  }, [open]);
}
/** 앱 뒤로 버튼: 열린 시트가 있으면 맨 위 것을 닫고 true */
export function closeTopSheet() {
  const top = sheets.pop();
  if (!top) return false;
  top.close();
  return true;
}
// 로컬 11/27 34번: 화면 시험이 앱 뒤로 버튼과 같은 함수를 부를 수 있게(앱 밖 브라우저에서는 아무도 부르지 않음)
if (typeof window !== 'undefined') (window as unknown as { __wosCloseTopSheet?: () => boolean }).__wosCloseTopSheet = closeTopSheet;

/**
 * 대표 12/24 '자료 제출한 것(사진 등)을 키보드 Esc 로 나갈 수 있게 — 닫기 단추를 꼭 눌러야만 나가짐': 화면 전체를 덮는 보기 창(사진 보기·사진첩·시안 크게 보기)용 Esc 닫기.
 * 가장 나중에 연 창 하나만 닫고(사진첩 위 사진 보기 → 사진 보기만), 그 Esc 는 아래 창(업무 오른쪽 패널·시트)까지 내려가지 않게 막는다.
 * 글자를 쓰는 중 한글 조합(isComposing)·다른 곳에서 이미 처리한 Esc(defaultPrevented)는 건드리지 않는다.
 */
const escStack: { id: number; close: () => void }[] = [];
let escSeq = 0, escOn = false;
function ensureEsc() {
  if (escOn) return; escOn = true;
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
    const top = escStack[escStack.length - 1];
    if (!top) return;
    e.preventDefault(); e.stopPropagation();
    top.close();
  }, true);
}
export function useEscClose(open: boolean, onClose: () => void) {
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!open) return;
    ensureEsc();
    const id = ++escSeq;
    escStack.push({ id, close: () => close.current() });
    return () => { const i = escStack.findIndex((s) => s.id === id); if (i >= 0) escStack.splice(i, 1); };
  }, [open]);
}
