import { NextResponse, after, type NextRequest } from 'next/server';
import { z, ZodError, type ZodTypeAny } from 'zod';
import { currentUser } from './auth';
import { db } from './db';
import { HttpError, unauthorized, badRequest, forbidden } from './errors';
import { logError } from './log';
import { aiScope } from './ai/consent';
import { describeZod } from './zod-ko';
import { isDbBusy, isDbLoginBusy, DB_RETRY_WAITS } from './dbBusy';
import type { SessionUser } from './types';

type Ctx<P> = { req: NextRequest; user: SessionUser; params: P };
type PublicCtx<P> = { req: NextRequest; user: SessionUser | null; params: P };

interface Opts {
  public?: boolean;
  /** POST 요청의 Idempotency-Key 처리 (네트워크 재시도 시 중복 생성 방지) */
  idempotent?: boolean;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function checkOrigin(req: NextRequest) {
  if (!MUTATING.has(req.method)) return;
  if (req.headers.get('authorization')?.startsWith('Bearer ')) return; // 네이티브 토큰 요청
  const origin = req.headers.get('origin');
  if (!origin) return; // 동일 출처 fetch 일부는 Origin 미포함 → SameSite=Lax 쿠키로 보호
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  let ok = false;
  try {
    const o = new URL(origin);
    ok = o.host === host || (process.env.APP_URL ? o.host === new URL(process.env.APP_URL).host : false);
  } catch {}
  if (!ok) throw forbidden('허용되지 않은 출처의 요청입니다');
}

export function errorResponse(e: unknown, req?: NextRequest) {
  if (e instanceof HttpError) {
    return NextResponse.json({ error: { code: e.code, message: e.message, detail: e.detail } }, { status: e.status });
  }
  if (e instanceof ZodError) {
    const d = describeZod(e);
    return NextResponse.json(
      { error: { code: 'validation', message: d.message, detail: { ...e.flatten(), fields: d.fields } } },
      { status: 400 },
    );
  }
  const err = e as Error & { code?: string };
  // 운영 DB 미설정·연결 불가는 일반 500 대신 원인을 알려 준다 (로그인 화면이 그대로 보여 줌)
  if (/DATABASE_URL/.test(err?.message ?? '')) {
    return NextResponse.json({ error: { code: 'not_configured', message: '운영 설정이 아직 끝나지 않았습니다: 데이터베이스가 연결되지 않았습니다. 관리자에게 문의하세요.' } }, { status: 503 });
  }
  // #292: 연결 몰림 — 흰 오류 대신 '잠시 연결이 몰렸습니다'(503 + 다시 해도 되는지). retryable = 서버가 아무것도 쓰기 전에 막힘
  if (isDbBusy(err)) {
    console.error('[api db_busy]', err?.code, err?.message, req?.method, req?.nextUrl.pathname); // DB 에 오류 기록을 쓰지 않음 — 몰린 연결에 더 얹지 않게(런타임 로그로만)
    const retryable = !MUTATING.has(req?.method ?? 'GET') || (err as { beforeWrite?: boolean }).beforeWrite === true;
    return NextResponse.json({ error: { code: 'db_busy', message: '잠시 연결이 몰렸습니다. 잠시 뒤 다시 시도해 주세요.', detail: { retryable } } }, { status: 503, headers: { 'Retry-After': '2' } });
  }
  if (['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'CONNECT_TIMEOUT', '28P01', '3D000', '57P01'].includes(err?.code ?? '')) {
    void logError('api', err, { path: req?.nextUrl.pathname, method: req?.method });
    return NextResponse.json({ error: { code: 'db_unavailable', message: '데이터베이스에 연결할 수 없습니다. 잠시 후 다시 시도하고, 계속되면 관리자에게 알려 주세요.' } }, { status: 503 });
  }
  void logError('api', err, { path: req?.nextUrl.pathname, method: req?.method });
  return NextResponse.json({ error: { code: 'internal', message: '서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' } }, { status: 500 });
}

export function handler<P = Record<string, string>>(
  fn: (ctx: Ctx<P>) => Promise<unknown>,
  opts?: Opts & { public?: false },
): (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;
export function handler<P = Record<string, string>>(
  fn: (ctx: PublicCtx<P>) => Promise<unknown>,
  opts: Opts & { public: true },
): (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;
export function handler<P>(fn: (ctx: any) => Promise<unknown>, opts: Opts = {}) {
  // AI 동의(대표 11/19): 이 요청을 보낸 사람을 적어 둔다 → 바깥 AI 호출 바로 앞(provider·stt)에서 그 사람의 동의를 한 번 더 본다
  return (req: NextRequest, ctx: { params: Promise<P> }) => aiScope.run({}, () => withRetry(req, ctx));
  /** #292 연결 몰림: 읽기(GET)는 통째로, 쓰기는 본 작업(fn)을 시작하기 전에 막혔을 때만 0.3·0.8·1.5초 뒤 다시 */
  async function withRetry(req: NextRequest, ctx: { params: Promise<P> }) {
    for (let i = 0; ; i++) {
      const st = { started: false, err: null as unknown };
      const res = await run(req, ctx, st);
      const again = st.err && i < DB_RETRY_WAITS.length && (MUTATING.has(req.method) ? !st.started && isDbLoginBusy(st.err) : isDbBusy(st.err));
      if (!again) return res;
      await new Promise((r) => setTimeout(r, DB_RETRY_WAITS[i]));
    }
  }
  async function run(req: NextRequest, ctx: { params: Promise<P> }, st: { started: boolean; err: unknown }) {
    try {
      checkOrigin(req);
      const user = await currentUser();
      if (!user && !opts.public) throw unauthorized();
      const scope = aiScope.getStore(); if (scope && user) scope.userId = user.id;
      const params = (await ctx?.params) ?? ({} as P);
      // V28-3 지원 모드: 읽기 전용(끝내기만 허용), 모든 요청을 운영자 이름으로 감사 기록
      if (user?.support) {
        const path = req.nextUrl.pathname;
        await db()`insert into audit_logs (actor_id, action, target_type, target_id, detail) values (${user.support.adminId}, 'support.request', 'tenant', null,
          ${db().json({ tenant: user.tenant, as: user.id, method: req.method, path } as never)})`.catch(() => {});
        if (MUTATING.has(req.method) && path !== '/api/platform/support') throw forbidden('지원 모드는 읽기 전용입니다 — 바꾸려면 고객사에 요청하세요');
      }
      // 17차: 체험이 끝난 공간은 읽기 전용(보기·내보내기·요금제 신청은 허용)
      const fromApp = /WorkinApp/i.test(req.headers.get('user-agent') ?? ''); // 302차 #862: 앱이면 결제 권유 없는 문구
      if (user && MUTATING.has(req.method)) await (await import('./plans')).assertWritable(user, req.nextUrl.pathname, { app: fromApp });
      else if (user) await (await import('./plans')).assertNotSuspended(user, req.nextUrl.pathname, { app: fromApp }); // V28 B2 미납 이용 중지

      const idemKey = opts.idempotent && req.method === 'POST' ? req.headers.get('idempotency-key') : null;
      if (idemKey && user) {
        if (idemKey.length > 100) throw badRequest('Idempotency-Key 가 너무 깁니다');
        const sql = db();
        const route = req.nextUrl.pathname;
        const inserted = await sql`
          insert into idempotency_keys (user_id, key, route) values (${user.id}, ${idemKey}, ${route})
          on conflict do nothing returning key`;
        if (inserted.length === 0) {
          const prev = await sql<{ status_code: number | null; response: unknown }[]>`
            select status_code, response from idempotency_keys where user_id = ${user.id} and key = ${idemKey}`;
          if (prev[0]?.status_code) {
            return NextResponse.json(prev[0].response, { status: prev[0].status_code, headers: { 'Idempotent-Replay': 'true' } });
          }
          return NextResponse.json({ error: { code: 'in_progress', message: '같은 요청을 처리 중입니다' } }, { status: 409 });
        }
        try {
          st.started = true;
          const out = await fn({ req, user, params });
          if (out instanceof Response) return out;
          await sql`update idempotency_keys set status_code = 200, response = ${sql.json(out as never)} where user_id = ${user.id} and key = ${idemKey}`;
          return NextResponse.json(out);
        } catch (e) {
          await sql`delete from idempotency_keys where user_id = ${user.id} and key = ${idemKey}`;
          throw e;
        }
      }

      st.started = true;
      const out = await fn({ req, user, params });
      if (user) afterRequest(req.method);
      if (out instanceof Response) return out;
      return NextResponse.json(out ?? { ok: true });
    } catch (e) {
      st.err = e;
      if (!st.started && e && typeof e === 'object') (e as { beforeWrite?: boolean }).beforeWrite = true; // 본 작업 전 — 같은 요청 키로 다시 보내도 됨
      return errorResponse(e, req);
    }
  }
}

export async function body<T extends ZodTypeAny>(req: NextRequest, schema: T): Promise<z.infer<T>> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    throw badRequest('요청 본문이 올바른 JSON 이 아닙니다');
  }
  return schema.parse(json);
}

export function clientIp(req: NextRequest) {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
}

export const zUuid = z.string().uuid();
/** 실제 있는 날짜만 (2026-13-99 같은 값은 DB 오류 대신 400) */
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '날짜는 YYYY-MM-DD 형식이어야 합니다')
  .refine((s) => { const d = new Date(s + 'T00:00:00Z'); return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; }, '없는 날짜입니다');
export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, '시각은 HH:MM 형식이어야 합니다');

/**
 * 알림이 정기 실행에만 기대지 않도록 (WORKIN_NOTIFY_RELIABILITY):
 * 1) 로그인 사용자의 쓰기 요청 뒤에는 대기 중인 푸시를 바로 보낸다.
 * 2) 요청 편승 정기 실행: 마지막 정기 실행이 10분 넘게 지났으면 응답 뒤에 한 번 돌린다
 *    (인스턴스당 1분에 한 번만 확인, 실행 자체는 runTick 의 job_locks 잠금으로 동시에 하나만).
 */
let lastPiggyCheck = 0;
function afterRequest(method: string) {
  try {
    if (MUTATING.has(method)) after(async () => { const { dispatchPending } = await import('./push'); await dispatchPending().catch(() => {}); });
    if (process.env.PIGGYBACK_TICK === '0' || Date.now() - lastPiggyCheck < Number(process.env.PIGGYBACK_CHECK_MS ?? 60_000)) return;
    lastPiggyCheck = Date.now();
    after(async () => {
      try {
        const [r] = await db()<{ age: number | null }[]>`select extract(epoch from now() - max(started_at))::int as age from job_runs where job = 'tick' and status in ('ok', 'running', 'error')`;
        if (r?.age !== null && r?.age !== undefined && r.age < Number(process.env.PIGGYBACK_MIN_AGE_S ?? 900)) return; // 10/21: 10분 → 15분(스케줄러와 같은 간격)
        const { runTick } = await import('./jobs');
        // 정기 작업은 '이 요청을 보낸 사람'의 일이 아니다 → 그 사람의 AI 동의와 묶지 않는다(빈 범위에서 실행)
        await aiScope.run({}, () => runTick('piggyback'));
      } catch (e) { await logError('piggyback-tick', e); }
    });
  } catch { /* after() 를 쓸 수 없는 환경(시험 스크립트 등)은 건너뜀 */ }
}
