'use client';
// #208 AI 회의록 녹음 — 회의 화면(MeetRoom)이 들고 있어서 회의 칸(LiveStage)이 닫혀도(나가기·회의 끝) 녹음을 마저 올린다.
// 소리: 내 마이크 + 다른 사람 소리를 이 브라우저 안에서 섞어 녹음(2초마다 새로 들어온 사람 소리를 더함). 영상 서버로 새로 보내는 것은 없다.
// 60분 ≈ 14MB(32kbps) — 받아쓰기 한 번에 들어가는 크기. 녹음 원본은 자료실 '회의 녹음'에 잠깐 올렸다가 받아쓴 뒤 서버가 지운다.
// #217 기본은 기기 받아쓰기(mode 'device'): 여기서는 켜고 끄기·회의록 만들기만 하고, 받아 적기는 참가자마다 회의 칸(StageView)의 deviceTranscribe 가 한다.
// 녹음 받아쓰기(mode 'audio')는 운영사가 켠 회사(audioReady)에서만 고를 수 있다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { uploadToLibrary } from '../libraryUpload';
import { call } from './api';

export type MinutesTodo = { title: string; assignee: string | null; due: string | null; detail: string };
export type MeetMinutes = { id: string; summary: string; decisions: string[]; todos: MinutesTodo[]; transcript: string | null; durationSec: number; costKrw: number; createdByName: string | null; createdAt: string; source?: 'audio' | 'device'; todoTasks: Record<string, string> };
export type MinutesMode = 'device' | 'audio';
export type RecState = { name: string; since: string; mine: boolean; mode?: MinutesMode } | null;
export type MinutesPending = { lines: number; from: string | null; to: string | null; canMake: boolean; canDrop: boolean };
export type MinutesInfo = { items: MeetMinutes[]; quota: { capMin: number; usedMin: number }; perMinKrw: number; deviceHourKrw: number; maxSec: number; deviceMaxMin: number;
  sttReady: boolean; audioReady: boolean; deviceReady: boolean; canRecord: boolean; rec: RecState; lines: number; canFinish: boolean; pending: MinutesPending | null; myOk: boolean | null };
export type RecPhase = 'idle' | 'starting' | 'rec' | 'uploading' | 'making' | 'done' | 'error';

const MIN_SEC = 5; // 이보다 짧으면 회의록을 만들지 않음(실수로 켰다 끈 것)

export function useMinutesRec(meetingId: string | null) {
  const [info, setInfo] = useState<MinutesInfo | null>(null);
  const [phase, setPhase] = useState<RecPhase>('idle');
  const [secs, setSecs] = useState(0); const [status, setStatus] = useState(''); const [err, setErr] = useState('');
  const [result, setResult] = useState<MeetMinutes | null>(null);
  const [mode, setMode] = useState<MinutesMode>('device');
  // #217 기기 받아쓰기: 이 브라우저는 켜고 끄기만(받아 적기는 회의 칸) — 켠 시각·자동으로 끝낼 시각
  const dev = useRef<{ started: number; limit: number; tick: number; stopping?: boolean } | null>(null);
  const r = useRef<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode; rec: MediaRecorder; chunks: Blob[]; srcs: Map<string, MediaStreamAudioSourceNode>; poll: number; tick: number; started: number; limit: number; done: Promise<Blob>; stopping?: boolean } | null>(null);

  const load = useCallback(async () => {
    if (!meetingId) return null;
    try { const i = await call<MinutesInfo>(`/api/meetings/${meetingId}/minutes`); setInfo(i); return i; } catch { return null; }
  }, [meetingId]);

  /** #217 기기 받아쓰기 → 회의록 만들기(켜 둔 것 끝내기 · 회의가 끝나 남은 글 만들기 공통) */
  const makeDevice = useCallback(async () => {
    if (!meetingId) return;
    setPhase('making'); setStatus('받아 적은 글을 모아 요약하는 중… 30초쯤 걸립니다'); setErr('');
    try {
      const out = await call<{ minutes: MeetMinutes }>(`/api/meetings/${meetingId}/minutes/device`, { body: {} });
      setResult(out.minutes); setPhase('done'); setStatus('');
    } catch (e: any) {
      if (e?.status === 400 && /받아 적은 말이 없습니다/.test(e?.message ?? '')) { setPhase('idle'); setStatus(e.message); }
      else { setPhase('error'); setErr(e?.message || '회의록을 만들지 못했습니다'); setStatus(''); }
    } finally { void load(); }
  }, [meetingId, load]);
  const stopDevice = useCallback(async (submit: boolean) => {
    const x = dev.current; if (!x || !meetingId || x.stopping) return;
    x.stopping = true; clearInterval(x.tick); dev.current = null; setSecs(0);
    setInfo((i) => (i ? { ...i, rec: null } : i)); // 서버 답을 받기 전에 다시 '이어서 켜기'로 잡히지 않게
    if (submit) { await makeDevice(); return; }
    setPhase('idle'); await call(`/api/meetings/${meetingId}/minutes/rec`, { method: 'DELETE' }).catch(() => {}); void load();
  }, [meetingId, makeDevice, load]);
  const runDevice = useCallback((started: number, limitSec: number) => {
    if (dev.current) return;
    const tick = window.setInterval(() => { const n = Math.round((Date.now() - started) / 1000); setSecs(n); if (n >= limitSec) void stopDevice(true); }, 1000);
    dev.current = { started, limit: limitSec, tick }; setMode('device'); setSecs(Math.round((Date.now() - started) / 1000)); setPhase('rec');
  }, [stopDevice]);
  // 새로 고침 뒤에도 내가 켠 기기 받아쓰기는 이어서(켠 사람 화면에 '끝내고 회의록 만들기')
  useEffect(() => {
    const rc = info?.rec;
    if (rc?.mine && rc.mode === 'device' && !dev.current && !r.current && phase === 'idle') runDevice(new Date(rc.since).getTime(), (info?.deviceMaxMin ?? 180) * 60);
  }, [info, phase, runDevice]);
  /** 회의가 끝나 남은 받아쓰기 글: 만들기 · 버리기 */
  const makePending = makeDevice;
  const dropPending = useCallback(async () => {
    if (!meetingId) return;
    try { await call(`/api/meetings/${meetingId}/minutes/rec`, { method: 'DELETE' }); setStatus('받아 적은 글을 지웠습니다'); } catch (e: any) { setErr(e?.message || '지우지 못했습니다'); }
    void load();
  }, [meetingId, load]);

  const cleanup = useCallback(() => {
    const x = r.current; if (!x) return;
    clearInterval(x.poll); clearInterval(x.tick);
    x.srcs.forEach((s) => { try { s.disconnect(); } catch { /* 이미 끊김 */ } });
    void x.ctx.close().catch(() => {});
    r.current = null;
  }, []);

  /** 녹음 멈춤 → submit 이면 올리고 회의록 만들기, 아니면 버림 (#217 기기 받아쓰기면 서버가 모은 글로 회의록) */
  const stop = useCallback(async (submit = true) => {
    if (dev.current) return stopDevice(submit);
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
  }, [meetingId, cleanup, load, stopDevice]);

  /** [AI 회의록 켜기] — getTracks: 지금 들리는 소리 줄(회의 칸이 줌) · #217 m: device(기본) | audio */
  const start = useCallback(async (getTracks: () => MediaStreamTrack[], m: MinutesMode = 'device') => {
    if (!meetingId || r.current || dev.current) return;
    if (m === 'device') {
      setPhase('starting'); setErr(''); setResult(null); setStatus('');
      try {
        const s = await call<{ maxSec: number }>(`/api/meetings/${meetingId}/minutes/rec`, { body: { mode: 'device' } });
        runDevice(Date.now(), s.maxSec); void load();
      } catch (e: any) { setErr(e?.message || 'AI 회의록을 켜지 못했습니다'); setPhase('error'); void load(); }
      return;
    }
    setMode('audio');
    if (typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') { setErr('이 브라우저는 녹음을 지원하지 않습니다 — 컴퓨터의 크롬·엣지에서 켜 주세요'); setPhase('error'); return; }
    setPhase('starting'); setErr(''); setResult(null); setStatus('');
    let s: { maxSec: number; leftSec: number };
    try { s = await call(`/api/meetings/${meetingId}/minutes/rec`, { body: { mode: 'audio' } }); }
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
  }, [meetingId, stop, cleanup, runDevice, load]);

  // 녹음·올리는 중에 창을 닫으려 하면 한 번 묻는다(닫으면 녹음이 사라짐) — 기기 받아쓰기는 서버에 남아 있어 묻지 않음
  useEffect(() => {
    if ((phase !== 'rec' || mode === 'device') && phase !== 'uploading') return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [phase, mode]);
  useEffect(() => () => { cleanup(); if (dev.current) clearInterval(dev.current.tick); }, [cleanup]);

  return { info, load, phase, secs, status, err, result, start, stop, mode, makePending, dropPending,
    recording: phase === 'rec', busy: phase === 'uploading' || phase === 'making', clearErr: () => { setErr(''); setPhase('idle'); } };
}
export type MinutesRec = ReturnType<typeof useMinutesRec>;
