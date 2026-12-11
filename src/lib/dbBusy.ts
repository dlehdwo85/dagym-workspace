/**
 * #292(데스크톱 12/11, 12/9 17:14~17:18 직원 흰 화면 Digest 117928644): DB 가 새 연결을 못 만든 경우(Neon 메모리 부족 → 풀러가
 * 'server_login_retry' 로 거절)·연결 수 초과·잠깐 끊김 — 짧게 기다렸다 다시 하면 대개 살아난다.
 */
type PgErr = { code?: string; message?: string; errno?: string };

/** 연결을 맺는 단계에서 거절 — 질의는 서버에 닿지 않았으므로 쓰기도 다시 해도 안전 */
export function isDbLoginBusy(e: unknown): boolean {
  const err = e as PgErr | null;
  if (!err || typeof err !== 'object') return false;
  const code = err.code ?? '';
  const msg = err.message ?? '';
  if (code === '53300' || code === '57P03' || code === 'CONNECT_TIMEOUT' || code === 'ECONNREFUSED') return true; // 연결 수 초과·서버 준비 중·연결 시간 초과
  if (code === '08P01' || code === '08006' || code === '08001' || code === '08004') return /server_login_retry|could not (allocate|create new process)|too many|no more connections|login/i.test(msg);
  return /server_login_retry|too many (client )?connections/i.test(msg);
}

/** 연결 쪽 일시 장애 전체(읽기만 다시 하는 것) — 질의 도중 끊김(ECONNRESET·CONNECTION_CLOSED)도 포함 */
export function isDbBusy(e: unknown): boolean {
  if (isDbLoginBusy(e)) return true;
  const code = (e as PgErr | null)?.code ?? '';
  return code === 'ECONNRESET' || code === 'CONNECTION_CLOSED' || code === 'CONNECTION_ENDED' || code === 'CONNECTION_DESTROYED' || code === 'EPIPE';
}

export const DB_RETRY_WAITS = (process.env.DB_RETRY_WAITS_MS ?? '300,800,1500').split(',').map(Number).filter((n) => n >= 0);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 읽기 전용 작업을 연결 장애 때 0.3·0.8·1.5초 뒤 다시(최대 3번). when 으로 다시 할 오류를 좁힐 수 있다 */
export async function withDbRetry<T>(fn: () => Promise<T>, when: (e: unknown) => boolean = isDbBusy): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= DB_RETRY_WAITS.length || !when(e)) throw e;
      await sleep(DB_RETRY_WAITS[i]);
    }
  }
}
