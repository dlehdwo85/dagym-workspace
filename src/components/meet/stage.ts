// 화상회의 보강(대표 11/19 "줌 수준으로 · 화면 공유 · 대기실이 뭔지 모르겠다"): 회의 중 화면(StageView)과 영상 연결(라이브킷 · 시험용 가짜)을 나눈다.
// 화면은 이 모양(StageConn)만 안다 — 엔진이 바뀌어도 화면은 그대로이고, 가짜 엔진으로도 도구줄·참가자·채팅·대기실·자료 공유 화면을 시험할 수 있다.
export type VideoSrc = { id: string; attach(el: HTMLVideoElement): () => void };
export type Tile = {
  key: string; identity: string; name: string; local: boolean; speaking: boolean;
  cam: VideoSrc | null; screen: VideoSrc | null; micOn: boolean; camOn: boolean; poor: boolean; role: string;
  /** 휴대폰 앱의 '화면 공유 전용' 접속(<참가자 id>~screen) — 사람 칸·인원에 세지 않고 화면만 보여 준다 */
  screenOnly?: boolean; mirror?: boolean;
};
export const REACTIONS = ['👍', '👏', '❤️', '😂', '🎉'] as const;
export type Signal = { t: 'react'; e: string } | { t: 'hand'; up: boolean } | { t: 'chat' };
export function parseSignal(raw: unknown): Signal | null {
  const s = raw as any; if (!s || typeof s !== 'object') return null;
  if (s.t === 'react' && (REACTIONS as readonly string[]).includes(s.e)) return { t: 'react', e: s.e };
  if (s.t === 'hand' && typeof s.up === 'boolean') return { t: 'hand', up: s.up };
  if (s.t === 'chat') return { t: 'chat' };
  return null;
}
export type StageConn = {
  engine: 'livekit' | 'fake';
  state: 'connecting' | 'live' | 'reconnecting' | 'error'; err: string;
  tiles: Tile[]; mic: boolean; cam: boolean;
  /** 내가 공유 중인 것: 화면(컴퓨터) · 자료(사진·PDF) */
  sharing: null | 'screen' | 'doc';
  audioBlocked: boolean;
  /** #195 내 마이크가 켜져 있는데 소리 신호가 8초 넘게 전혀 안 들어옴(장치가 끊김·다른 앱이 잡음 등) */
  micSilent: boolean;
  /** 이 기기·브라우저가 화면 전체 공유를 할 수 있는지(휴대폰 브라우저·앱의 웹 화면은 못 함) */
  canScreen: boolean; canFlip: boolean;
  toggleMic(): void; toggleCam(): void; flipCam(): void; unblockAudio(): void;
  /** #195 소리 크기 0~1 — 나는 이 브라우저에서 잰 값, 다른 사람은 영상 서버가 받은 크기(손님 소리가 서버까지 오는지 주최자가 봄) */
  level(identity: string): number;
  /** #195 [마이크 다시 연결] — 마이크만 새로 잡는다(회의는 그대로) */
  reconnectMic(): Promise<void>;
  /** #208 AI 회의록 녹음용 — 지금 들리는 소리 줄(내 마이크 + 다른 사람 소리). 영상 서버로 새로 보내지 않고 이 브라우저에서만 섞는다 */
  audioTracks(): MediaStreamTrack[];
  startScreen(): Promise<void>; shareCanvas(canvas: HTMLCanvasElement): Promise<void>; stopShare(): Promise<void>;
  send(sig: Signal): void; onSignal(fn: (from: string, sig: Signal) => void): () => void;
  leave(): void; retry(): void;
};
export const SCREEN_SUFFIX = '~screen';
export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
