'use client';
// #195(대표 12/04 "손님 목소리가 잘 안 들렸습니다"): 마이크 소리 크기 막대 — 참가 전 미리보기·회의 중 내 칸·참가자 칸.
// 소리 크기는 이 브라우저 안에서만 계산한다(소리를 어디에도 보내거나 저장하지 않음). 회의 중 다른 사람 칸은 영상 서버가 알려 주는 크기를 쓴다.
import { useEffect, useRef } from 'react';
import { cx } from '@/components/ui';

export type MicMeter = { track: MediaStreamTrack; level(): number; rms(): number; running(): boolean; stop(): void };

let shared: AudioContext | null = null;
let resumeHooked = false;
function audioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext ?? (window as any).webkitAudioContext;
  if (!AC) return null;
  if (!shared || shared.state === 'closed') shared = new AC();
  // 브라우저는 사람이 화면을 누르기 전에는 소리 계산을 멈춰 둔다 — 첫 누름에 다시 켠다
  if (shared.state === 'suspended' && !resumeHooked) {
    resumeHooked = true;
    const wake = () => { void shared?.resume().catch(() => {}); resumeHooked = false; window.removeEventListener('pointerdown', wake, true); window.removeEventListener('keydown', wake, true); };
    window.addEventListener('pointerdown', wake, true); window.addEventListener('keydown', wake, true);
    void shared.resume().catch(() => {});
  }
  return shared;
}

/** 마이크 한 줄의 소리 크기 재기 — level 0~1(막대용), rms 원래 값(0 이면 마이크에서 아무 신호도 안 옴) */
export function micMeter(track: MediaStreamTrack): MicMeter | null {
  const ctx = audioCtx(); if (!ctx) return null;
  try {
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const an = ctx.createAnalyser(); an.fftSize = 512; an.smoothingTimeConstant = 0.3;
    src.connect(an);
    const buf = new Float32Array(an.fftSize);
    const rms = () => { an.getFloatTimeDomainData(buf); let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]; return Math.sqrt(s / buf.length); };
    // -60dB(아주 작은 소리) ~ -12dB(크게 말함)를 0~1 로
    const level = () => { const r = rms(); if (r <= 0) return 0; const db = 20 * Math.log10(r); return Math.max(0, Math.min(1, (db + 60) / 48)); };
    return { track, level, rms, running: () => ctx.state === 'running', stop: () => { try { src.disconnect(); an.disconnect(); } catch { /* 이미 끊김 */ } } };
  } catch { return null; }
}

/** 소리 막대(5칸) — 화면 전체를 다시 그리지 않고 이 막대만 0.12초마다 바꾼다 */
export function LevelBar({ get, className, testid = 'meet-level', light }: { get: () => number; className?: string; testid?: string; light?: boolean }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const getRef = useRef(get); getRef.current = get;
  useEffect(() => {
    const h = setInterval(() => {
      const el = ref.current; if (!el) return;
      let v = 0; try { v = getRef.current() || 0; } catch { v = 0; }
      const on = Math.round(Math.max(0, Math.min(1, v)) * 5);
      el.dataset.level = String(on);
      el.childNodes.forEach((c, i) => { (c as HTMLElement).dataset.on = i < on ? '1' : '0'; });
    }, 120);
    return () => clearInterval(h);
  }, []);
  return (
    <span ref={ref} className={cx('inline-flex h-3 shrink-0 items-end gap-px', className)} data-testid={testid} data-level="0" aria-hidden>
      {[0.35, 0.5, 0.65, 0.8, 1].map((hgt, i) => <span key={i} className={cx('w-[3px] rounded-sm', light ? 'bg-slate-300 data-[on=1]:bg-emerald-600' : 'bg-white/25 data-[on=1]:bg-emerald-400')} style={{ height: `${hgt * 100}%` }} data-on="0" />)}
    </span>
  );
}
