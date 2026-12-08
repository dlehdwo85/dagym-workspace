'use client';
import { useEffect, useState } from 'react';

/**
 * #264-2 M1c(데스크톱 12/09 ①): 마케팅으로 들어온 새 회사는 시작 카드를 먼저, 첫 안내 창(연락 채널·AI 동의)은 그 뒤로.
 * 마케팅 시작 카드·다음 할 일 카드에 data-mkt-start 를 달아 두고, 그 카드가 화면에 있는 동안 자동으로 뜨는 창을 미룬다.
 */
export const startHeld = () => typeof document !== 'undefined' && !!document.querySelector('[data-mkt-start]');
/** 마케팅 첫 화면은 카드가 늦게(자료를 받은 뒤) 그려지므로 처음 잠깐은 기다림 */
export const onMarketingHome = () => typeof location !== 'undefined' && /^\/s\/marketing\/?$/.test(location.pathname);

/** 시작 카드가 보이는 동안 true — 첫 그림은 true(서버·브라우저 같게), 그 뒤 1.5초마다 다시 봄 */
export function useStartHold(): boolean {
  const [held, setHeld] = useState(true);
  useEffect(() => {
    const t0 = Date.now();
    const tick = () => setHeld(startHeld() || (onMarketingHome() && Date.now() - t0 < 3000));
    tick();
    const iv = setInterval(tick, 1500);
    return () => clearInterval(iv);
  }, []);
  return held;
}
