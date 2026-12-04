'use client';
// #217 AI 회의록 기기 받아쓰기 — 회의록이 켜져 있으면 내 기기(브라우저 음성 인식)가 '내 마이크 말'만 받아 적어 5초마다 서버로 보낸다.
// 녹음 파일을 만들지 않는다. 받아 적기는 브라우저가 한다(크롬 = 구글, 엣지 = 마이크로소프트의 음성 인식으로 소리를 보냄 — 동의 창에 적어 둠).
// 마이크를 끄면 받아 적기도 멈춘다. 손님은 동의를 고른 뒤에만, 직원은 [빼기]를 고르면 멈춘다.
// 쓸 수 있는 곳: 컴퓨터의 크롬·엣지. 휴대폰 브라우저·앱은 회의 마이크와 부딪힐 수 있어 지금은 '이 기기는 받아쓰기 안 됨'(앱은 실기기 시험 뒤).
import { useCallback, useEffect, useRef, useState } from 'react';
import { isNativeApp } from '@/components/native';

export type SpeechLine = { ago: number; text: string };
export type Transcribe = 'off' | 'on' | 'unsupported' | 'denied' | 'paused';
type Rec = { lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number; start(): void; stop(): void; abort(): void;
  onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: ((e: any) => void) | null };

/** 이 기기에서 받아쓰기를 할 수 있는지: ok | none(브라우저에 기능 없음) | app(휴대폰 앱) | mobile(휴대폰 브라우저) */
export function speechSupport(): 'ok' | 'none' | 'app' | 'mobile' {
  if (typeof window === 'undefined') return 'none';
  if (isNativeApp()) return 'app';
  const w = window as any;
  if (!(w.SpeechRecognition || w.webkitSpeechRecognition)) return 'none';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) return 'mobile';
  return 'ok';
}
export const speechSupportText = (s: ReturnType<typeof speechSupport>) =>
  s === 'app' ? '앱에서는 아직 받아쓰기를 하지 않습니다 — 컴퓨터의 크롬·엣지로 들어오면 내 말도 들어갑니다'
  : s === 'mobile' ? '휴대폰 브라우저에서는 받아쓰기를 하지 않습니다 — 컴퓨터의 크롬·엣지로 들어오면 내 말도 들어갑니다'
  : s === 'none' ? '이 브라우저는 받아쓰기를 하지 않습니다 — 컴퓨터의 크롬·엣지로 들어오면 내 말도 들어갑니다' : '';

const FLUSH_MS = 5000, MAX_BUF = 200;

/**
 * active: 회의록이 기기 받아쓰기로 켜져 있고 내가 포함(손님은 동의함)인지 · mic: 회의 마이크가 켜져 있는지
 * post: 모은 줄을 서버로(실패하면 다음 차례에 다시 · 회의록이 꺼졌다는 답이면 버림)
 */
export function useDeviceTranscriber(o: { active: boolean; mic: boolean; post: (lines: SpeechLine[]) => Promise<unknown> }) {
  const [state, setState] = useState<Transcribe>('off');
  const [sent, setSent] = useState(0);
  const buf = useRef<{ t: number; text: string }[]>([]);
  const want = useRef(false); const rec = useRef<Rec | null>(null); const backoff = useRef(300); const denied = useRef(false);
  const postRef = useRef(o.post); postRef.current = o.post;
  const support = typeof window === 'undefined' ? 'none' : speechSupport();
  const run = o.active && o.mic && support === 'ok';

  const flush = useCallback(async () => {
    const now = Date.now();
    buf.current = buf.current.filter((l) => now - l.t < 110_000); // 2분 가까이 못 보낸 줄은 버림(시각이 틀어지지 않게)
    if (!buf.current.length) return;
    const take = buf.current.slice(0, 20);
    try {
      await postRef.current(take.map((l) => ({ ago: Math.min(120_000, Math.max(0, now - l.t)), text: l.text })));
      buf.current = buf.current.slice(take.length); setSent((n) => n + take.length);
    } catch (e: any) {
      if (e?.status === 409 || e?.status === 403 || e?.status === 410) buf.current = []; // 회의록이 꺼졌거나 빼기를 고름 — 버림
      else buf.current = buf.current.slice(-MAX_BUF); // 다음 차례에 다시
    }
  }, []);

  useEffect(() => {
    want.current = run;
    if (!run) {
      const r = rec.current; rec.current = null;
      if (r) { r.onend = null; try { r.stop(); } catch { /* 이미 멈춤 */ } }
      void flush();
      setState(support !== 'ok' && o.active ? 'unsupported' : denied.current ? 'denied' : o.active && !o.mic ? 'paused' : 'off');
      return;
    }
    if (denied.current) { setState('denied'); return; }
    const w = window as any; const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    let timer = 0;
    const begin = () => {
      if (!want.current || rec.current) return;
      const r: Rec = new Ctor();
      r.lang = 'ko-KR'; r.continuous = true; r.interimResults = false; r.maxAlternatives = 1;
      r.onresult = (e: any) => {
        for (let i = e.resultIndex ?? 0; i < e.results.length; i++) {
          const x = e.results[i]; if (!x?.isFinal) continue;
          const text = String(x[0]?.transcript ?? '').trim(); if (!text) continue;
          buf.current.push({ t: Date.now(), text }); if (buf.current.length > MAX_BUF) buf.current.shift();
        }
        backoff.current = 300;
      };
      r.onerror = (e: any) => {
        const code = String(e?.error ?? '');
        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') { denied.current = true; want.current = false; setState('denied'); }
        else backoff.current = Math.min(5000, backoff.current * 2); // no-speech·network·aborted — 조금 쉬었다 다시
      };
      r.onend = () => { rec.current = null; if (want.current) timer = window.setTimeout(begin, backoff.current); };
      rec.current = r;
      try { r.start(); setState('on'); } catch { rec.current = null; timer = window.setTimeout(begin, 1000); }
    };
    begin();
    const h = window.setInterval(() => void flush(), FLUSH_MS);
    return () => {
      window.clearInterval(h); window.clearTimeout(timer);
      const r = rec.current; rec.current = null;
      if (r) { r.onend = null; try { r.stop(); } catch { /* 이미 멈춤 */ } }
      void flush();
    };
  }, [run, support, o.active, o.mic, flush]);

  return { state, sent, support, flush };
}
