'use client';
// #208 AI 회의록 녹음 — 회의 화면(MeetRoom)이 들고 있어서 회의 칸(LiveStage)이 닫혀도(나가기·회의 끝) 녹음을 마저 올린다.
// 소리: 내 마이크 + 다른 사람 소리를 이 브라우저 안에서 섞어 녹음(2초마다 새로 들어온 사람 소리를 더함). 영상 서버로 새로 보내는 것은 없다.
// 60분 ≈ 14MB(32kbps) — 받아쓰기 한 번에 들어가는 크기. 녹음 원본은 자료실 '회의 녹음'에 잠깐 올렸다가 받아쓴 뒤 서버가 지운다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { uploadToLibrary } from '../libraryUpload';
import { call } from './api';

export type MinutesTodo = { title: string; assignee: string | null; due: string | null; detail: string };
export type MeetMinutes = { id: string; summary: string; decisions: string[]; todos: MinutesTodo[]; transcript: string | null; durationSec: number; costKrw: number; createdByName: string | null; createdAt: string; todoTasks: Record<string, string> };
export type RecState = { name: string; since: string; mine: boolean } | null;
export type MinutesInfo = { items: MeetMinutes[]; quota: { capMin: number; usedMin: number }; perMinKrw: number; maxSec: number; sttReady: boolean; canRecord: boolean; rec: RecState };
export type RecPhase = 'idle' | 'starting' | 'rec' | 'uploading' | 'making' | 'done' | 'error';

const MIN_SEC = 5; // 이보다 짧으면 회의록을 만들지 않음(실수로 켰다 끈 것)

export function useMinutesRec(meetingId: string | null) {
  const [info, setInfo] = useState<MinutesInfo | null>(null);
  const [phase, setPhase] = useState<RecPhase>('idle');
  const [secs, setSecs] = useState(0); const [status, setStatus] = useState(''); const [err, setErr] = useState('');
  const [result, setResult] = useState<MeetMinutes | null>(null);
  const r = useRef<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode; rec: MediaRecorder; chunks: Blob[]; srcs: Map<string, MediaStreamAudioSourceNode>; poll: number; tick: number; started: number; limit: number; done: Promise<Blob>; stopping?: boolean } | null>(null);

  const load = useCallback(async () => {
    if (!meetingId) return null;
    try { const i = await call<MinutesInfo>(`/api/meetings/${meetingId}/minutes`); setInfo(i); return i; } catch { return null; }
  }, [meetingId]);

  const cleanup = useCallback(() => {
    const x = r.current; if (!x) return;
    clearInterval(x.poll); clearInterval(x.tick);
    x.srcs.forEach((s) => { try { s.disconnect(); } catch { /* 이미 끊김 */ } });
    void x.ctx.close().catch(() => {});
    r.current = null;
  }, []);

  /** 녹음 멈춤 → submit 이면 올리고 회의록 만들기, 아니면 버림 */
  const stop = useCallback(async (submit = true) => {
    const x = r.current; if (!x || !meetingId || x.stopping) return;
    x.stopping = true;
    const dur = Math.round((Date.now() - x.started) / 1000);
    if (x.rec.state !== 'inactive') x.rec.stop();
    const blob = await x.done; cleanup();
    if (!submit || dur < MIN_SEC || blob.size === 0) {
      setPhase('idle'); setSecs(0);
      await call(`/api/meetings/${meetingId}/minutes/rec`, { method: 'DELETE' }).catch(() => {});
      if (submit) setStatus(dur < MIN_SEC ? '녹음이 너무 짧아 회의록을 만들지 않았습니다' : '녹음된 소리가 없어 회의록을 만들지 않았습니다 — 마이크를 확인해 주세요');
      return;
    }
    try {
      setPhase('uploading'); setStatus(`녹음 올리는 중… (${Math.max(1, Math.round(blob.size / 1024 / 1024))}MB)`);
      const type = blob.type || 'audio/webm'; const ext = /mp4|m4a/.test(type) ? 'm4a' : 'webm';
      const name = `화상회의 녹음 ${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }).format(new Date())}.${ext}`;
      const up = await uploadToLibrary(new File([blob], name, { type }), '회의 녹음', (pct) => setStatus(`녹음 올리는 중… ${pct}%`), ['회의 녹음']);
      setPhase('making'); setStatus('받아쓰고 요약하는 중… 1~2분 걸립니다');
      const out = await call<{ minutes: MeetMinutes }>(`/api/meetings/${meetingId}/minutes`, { body: { audioFileId: up.id, duration: Math.max(1, Math.min(dur, x.limit)) } });
      setResult(out.minutes); setPhase('done'); setStatus(''); void load();
    } catch (e: any) {
      setPhase('error'); setErr(e?.message || '회의록을 만들지 못했습니다'); setStatus('');
      await call(`/api/meetings/${meetingId}/minutes/rec`, { method: 'DELETE' }).catch(() => {});
    }
  }, [meetingId, cleanup, load]);

  /** [AI 회의록 켜기] — getTracks: 지금 들리는 소리 줄(회의 칸이 줌) */
  const start = useCallback(async (getTracks: () => MediaStreamTrack[]) => {
    if (!meetingId || r.current) return;
    if (typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') { setErr('이 브라우저는 녹음을 지원하지 않습니다 — 컴퓨터의 크롬·엣지에서 켜 주세요'); setPhase('error'); return; }
    setPhase('starting'); setErr(''); setResult(null); setStatus('');
    let s: { maxSec: number; leftSec: number };
    try { s = await call(`/api/meetings/${meetingId}/minutes/rec`, { body: {} }); }
    catch (e: any) { setErr(e?.message || 'AI 회의록을 켜지 못했습니다'); setPhase('error'); return; }
    try {
      const ctx = new AudioContext(); await ctx.resume().catch(() => {});
      const dest = ctx.createMediaStreamDestination();
      // 소리 줄이 하나도 없을 때(마이크 끔·혼자) 크롬은 빈 파일을 만든다 — 무음 바탕을 깔아 녹음이 늘 이어지게
      const base = ctx.createConstantSource(); const mute = ctx.createGain(); mute.gain.value = 0; base.connect(mute); mute.connect(dest); base.start();
      const srcs = new Map<string, MediaStreamAudioSourceNode>();
      const sync = () => {
        const now = getTracks().filter((t) => t.readyState === 'live'); const ids = new Set(now.map((t) => t.id));
        for (const t of now) if (!srcs.has(t.id)) { try { const n = ctx.createMediaStreamSource(new MediaStream([t])); n.connect(dest); srcs.set(t.id, n); } catch { /* 섞지 못한 줄은 건너뜀 */ } }
        for (const [id, n] of srcs) if (!ids.has(id)) { try { n.disconnect(); } catch { /* 이미 끊김 */ } srcs.delete(id); }
      };
      sync();
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(dest.stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
      const chunks: Blob[] = [];
      const done = new Promise<Blob>((res) => { rec.onstop = () => res(new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' })); });
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const limit = Math.max(MIN_SEC, Math.min(s.maxSec, s.leftSec));
      const started = Date.now();
      const poll = window.setInterval(sync, 2000);
      const tick = window.setInterval(() => { const n = Math.round((Date.now() - started) / 1000); setSecs(n); if (n >= limit) void stop(true); }, 1000);
      rec.start(10_000);
      r.current = { ctx, dest, rec, chunks, srcs, poll, tick, started, limit, done };
      setSecs(0); setPhase('rec');
    } catch {
      cleanup(); await call(`/api/meetings/${meetingId}/minutes/rec`, { method: 'DELETE' }).catch(() => {});
      setErr('녹음을 시작하지 못했습니다 — 브라우저를 새로 고친 뒤 다시 켜 주세요'); setPhase('error');
    }
  }, [meetingId, stop, cleanup]);

  // 녹음·올리는 중에 창을 닫으려 하면 한 번 묻는다(닫으면 녹음이 사라짐)
  useEffect(() => {
    if (phase !== 'rec' && phase !== 'uploading') return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [phase]);
  useEffect(() => () => cleanup(), [cleanup]);

  return { info, load, phase, secs, status, err, result, start, stop, recording: phase === 'rec', busy: phase === 'uploading' || phase === 'making', clearErr: () => { setErr(''); setPhase('idle'); } };
}
export type MinutesRec = ReturnType<typeof useMinutesRec>;
