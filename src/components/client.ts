'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public detail?: any) {
    super(message);
    // AI 동의(대표 11/19): 서버가 'AI 동의 전'이라 막으면 앱 틀의 동의 창(AiConsentGate)을 띄운다 — 어느 화면의 AI 단추든 한곳에서
    if (code === 'ai_consent' && typeof window !== 'undefined') window.dispatchEvent(new Event('wos-ai-consent'));
  }
}

const OUTBOX = 'wos_outbox_v1';
type Outboxed = { url: string; method: string; body: unknown; key: string; label: string; at: number };

function readOutbox(): Outboxed[] {
  try { return JSON.parse(localStorage.getItem(OUTBOX) ?? '[]'); } catch { return []; }
}
function writeOutbox(v: Outboxed[]) {
  try { localStorage.setItem(OUTBOX, JSON.stringify(v)); } catch {}
  window.dispatchEvent(new Event('wos-outbox'));
}

export function newKey() {
  return (crypto as any).randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now();
}

async function raw(url: string, method: string, body?: unknown, key?: string, signal?: AbortSignal) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (key) headers['idempotency-key'] = key;
  const data = body !== undefined ? JSON.stringify(body) : undefined;
  // 쓰기 요청은 keepalive: 입력 직후 화면을 떠나거나 앱을 닫아도 자동 저장 요청이 끊기지 않게 (브라우저 한도 64KB 미만만)
  const keepalive = method !== 'GET' && (data?.length ?? 0) < 60000;
  const res = await fetch(url, { method, headers, body: data, credentials: 'same-origin', keepalive: keepalive && !signal, ...(signal ? { signal } : {}) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined' && !location.pathname.startsWith('/login')) {
      location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search);
    }
    throw new ApiError(res.status, j?.error?.code ?? 'error', j?.error?.message ?? (res.status >= 500 ? `서버가 잠시 응답하지 않습니다 (${res.status}). 잠시 후 다시 시도하세요.` : `요청을 처리하지 못했습니다 (${res.status})`), j?.error?.detail);
  }
  return j;
}

/**
 * #497 R44: 서버가 보내는 이벤트(SSE: data: {type…}) 받기 — 조각마다 onEvent, 'done' 이면 그 내용을 돌려주고 'error' 면 ApiError.
 * 다시 보내지 않는다(이미 받은 조각이 있을 수 있음). 서버가 JSON 으로 답하면(예전 서버) 그 JSON 을 그대로 돌려준다.
 */
export async function apiStream<T = any>(url: string, body: unknown, opts: { signal?: AbortSignal; onEvent: (e: any) => void }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify(body), credentials: 'same-origin', ...(opts.signal ? { signal: opts.signal } : {}) });
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    throw new ApiError(0, 'network', '서버에 연결할 수 없습니다. 인터넷 연결을 확인하고 잠시 후 다시 시도하세요.');
  }
  const sse = (res.headers.get('content-type') ?? '').includes('text/event-stream');
  if (!res.ok || !sse || !res.body) {
    const j = await res.json().catch(() => ({}));
    if (res.ok) return j as T;
    if (res.status === 401 && typeof window !== 'undefined' && !location.pathname.startsWith('/login')) location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search);
    throw new ApiError(res.status, j?.error?.code ?? 'error', j?.error?.message ?? (res.status >= 500 ? `서버가 잠시 응답하지 않습니다 (${res.status}). 잠시 후 다시 시도하세요.` : `요청을 처리하지 못했습니다 (${res.status})`), j?.error?.detail);
  }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    for (let k = buf.indexOf('\n\n'); k >= 0; k = buf.indexOf('\n\n')) {
      const data = buf.slice(0, k).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      buf = buf.slice(k + 2);
      if (!data) continue;
      const e = JSON.parse(data);
      if (e.type === 'done') return e as T;
      if (e.type === 'error') throw new ApiError(e.status ?? 500, e.code ?? 'error', e.message ?? '처리하지 못했습니다');
      opts.onEvent(e);
    }
  }
  throw new ApiError(0, 'network', '답을 받는 중 연결이 끊겼습니다. 다시 시도하세요.');
}

/**
 * API 호출. POST 는 Idempotency-Key 를 붙여 재시도해도 중복 생성되지 않는다.
 * queueOffline=true 이면 네트워크 끊김 시 기기에 보관했다가 재연결 시 같은 키로 다시 보낸다.
 */
/**
 * #292(데스크톱 12/11): 같은 순간 같은 주소를 여러 화면이 부르면(예: /api/projects 4번) 한 번만 보내고 답을 나눈다.
 * 쓰기가 한 번이라도 끝나면 그 전에 나간 읽기는 나누지 않는다(바뀐 내용을 받도록).
 */
const inflight = new Map<string, { gen: number; p: Promise<unknown> }>();
let writeGen = 0;
const BUSY_WAITS = [300, 800, 1500];
export async function api<T = any>(url: string, opts: { method?: string; body?: unknown; queueOffline?: string; signal?: AbortSignal } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  if (method === 'GET' && !opts.signal && !opts.queueOffline) {
    const cur = inflight.get(url);
    if (cur && cur.gen === writeGen) return cur.p.then((x) => (typeof structuredClone === 'function' ? structuredClone(x) : x)) as Promise<T>; // 화면마다 따로 고쳐 써도 서로 안 섞이게 복사
    const gen = writeGen;
    const p = apiOnce<T>(url, method, opts).finally(() => { if (inflight.get(url)?.p === p) inflight.delete(url); });
    inflight.set(url, { gen, p });
    return p;
  }
  return apiOnce<T>(url, method, opts);
}
async function apiOnce<T>(url: string, method: string, opts: { body?: unknown; queueOffline?: string; signal?: AbortSignal }): Promise<T> {
  const key = method === 'POST' ? newKey() : undefined;
  let busyTries = 0;
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await raw(url, method, opts.body, key, opts.signal) as T;
      if (method !== 'GET') writeGen++;
      if (method !== 'GET' && DIR_WRITES.test(url)) dirChanged();
      return r;
    } catch (e) {
      lastErr = e;
      if (opts.signal?.aborted) throw e; // 부록 A2: 사용자가 멈춘 요청은 다시 보내지 않는다
      // #292 DB 연결이 잠깐 몰림(503 db_busy): 서버가 '다시 해도 됨'이라고 한 것만(읽기 · 쓰기 전에 막힌 쓰기 — 같은 요청 키) 0.3·0.8·1.5초 뒤
      if (e instanceof ApiError && e.code === 'db_busy' && e.detail?.retryable && busyTries < BUSY_WAITS.length) {
        await new Promise((r) => setTimeout(r, BUSY_WAITS[busyTries++]));
        attempt--; continue;
      }
      // 서버가 응답한 오류는 재시도하지 않는다 (게이트웨이 오류만 재시도). 쓰기 요청은 우리 서버가 오류 코드와 함께 돌려준 502~504
      // (네이버·메타·AI 등 바깥 API 오류)도 다시 보내지 않는다 — 로컬 10/24: 한 번 누른 [승인하고 시작]이 3번 실행돼 실패 기록이 3줄(운영 10/19 '한 번 눌렀는데 요청 3번'도 같은 원인)
      const gateway = e instanceof ApiError && e.status >= 502 && e.status <= 504 && (method === 'GET' || e.code === 'error');
      if (e instanceof ApiError && !gateway) throw e;
      if (typeof navigator !== 'undefined' && !navigator.onLine) break;
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    }
  }
  if (opts.queueOffline && key && !(lastErr instanceof ApiError)) {
    writeOutbox([...readOutbox(), { url, method, body: opts.body, key, label: opts.queueOffline, at: Date.now() }]);
    throw new ApiError(0, 'queued', '오프라인 상태입니다. 연결되면 자동으로 전송합니다.');
  }
  if (lastErr instanceof ApiError) throw lastErr;
  throw new ApiError(0, 'network', '서버에 연결할 수 없습니다. 인터넷 연결을 확인하고 잠시 후 다시 시도하세요.');
}

export async function flushOutbox(): Promise<number> {
  const items = readOutbox();
  if (!items.length) return 0;
  let sent = 0;
  const remain: Outboxed[] = [];
  for (const it of items) {
    try {
      await raw(it.url, it.method, it.body, it.key);
      sent++;
    } catch (e) {
      // 서버가 거절한 요청(권한·검증 오류)은 버리고, 네트워크 오류만 다시 보관
      if (!(e instanceof ApiError) || e.status >= 500 || e.code === 'in_progress') remain.push(it);
    }
  }
  writeOutbox(remain);
  return sent;
}

export function useOutboxCount() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const upd = () => setN(readOutbox().length);
    upd();
    window.addEventListener('wos-outbox', upd);
    return () => window.removeEventListener('wos-outbox', upd);
  }, []);
  return n;
}

export function useApi<T = any>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!url);
  const seq = useRef(0);
  const hasData = useRef(false);
  const loadedUrl = useRef<string | null>(null);
  const load = useCallback(async () => {
    if (!url) return;
    const my = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(url);
      if (my === seq.current) { setData(d); setError(null); hasData.current = true; loadedUrl.current = url; }
    } catch (e) {
      // 같은 화면을 다시 불러오다 실패(오프라인·일시 장애)하면 이미 보이는 내용과 입력 중인 내용을 지우지 않는다.
      // 권한이 사라진 경우(403/404)와 처음 불러오기 실패만 오류 화면으로 바꾼다.
      const err = e as ApiError;
      const keep = hasData.current && loadedUrl.current === url && !(err.status === 403 || err.status === 404);
      if (my === seq.current && !keep) setError(err);
    } finally {
      if (my === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    // #292: 업무를 연달아 만들면 매번 목록·개수를 다시 부르던 것을 0.4초 묶어 한 번만
    // #293 2차: 설명·댓글처럼 긴 글을 쓰는 칸에 커서가 있는 동안은 미뤘다가 칸을 벗어날 때 한 번(다른 탭 알림 포함)
    let t: ReturnType<typeof setTimeout> | null = null;
    let waiting = false; let alive = true;
    const later = () => { waiting = false; if (alive) setTimeout(h, 0); };
    const h = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        t = null;
        if (!alive) return;
        if (typingInBox()) { if (!waiting) { waiting = true; document.addEventListener('focusout', later, { once: true }); } return; }
        load();
      }, 400);
    };
    window.addEventListener('wos-refresh', h);
    return () => { alive = false; if (t) clearTimeout(t); window.removeEventListener('wos-refresh', h); document.removeEventListener('focusout', later); };
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

/** #293 2차: 지금 긴 글 칸(여러 줄 입력·편집 영역)에 글을 쓰는 중인지 — 뒤 화면 새로 고침을 미루는 데 씀 */
export function typingInBox(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'TEXTAREA' || el.isContentEditable);
}

/** #205(대표 12/05 '사용자를 추가했는데 업무 직원별에 안 보임'): 사람·조직·부서·팀·합류 승인을 바꾸는 요청 — 성공하면 열려 있는 화면의 사람 목록을 다시 불러온다 */
const DIR_WRITES = /^\/api\/(admin\/(users|join|invitations|org-units|assignees|sites)|teams|branch-reports\/setup)(\/|\?|$)/; // #212 현장 목록(줄임 이름)도 사람 목록과 함께 다시 불러옴
/** 사람 목록(dir) 다시 불러오기 — 이 탭은 바로, 다른 탭은 BroadcastChannel 로(가려진 탭은 다음 포커스 때) */
export function dirChanged() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event('wos-dir'));
  try { new BroadcastChannel('wos').postMessage('dir'); } catch {}
}

/** 다른 화면(목록·보드·캘린더)에도 변경을 즉시 반영 */
export function broadcastRefresh() {
  window.dispatchEvent(new Event('wos-refresh'));
  try { new BroadcastChannel('wos').postMessage('refresh'); } catch {}
}
