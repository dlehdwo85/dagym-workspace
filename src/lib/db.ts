import postgres from 'postgres';
import { isDbLoginBusy, withDbRetry } from './dbBusy';

declare global {
  // eslint-disable-next-line no-var
  var __workosSql: postgres.Sql | undefined;
}

/** 프로세스 전역 커넥션 풀. 사용: const sql = db(); await sql`select 1` */
export function db(): postgres.Sql {
  if (!globalThis.__workosSql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL 이 설정되지 않았습니다');
    globalThis.__workosSql = postgres(url, {
      max: Number(process.env.DB_POOL_MAX ?? 5),
      prepare: false, // pgbouncer(트랜잭션 풀링) 호환
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
      transform: { undefined: null },
      // date 컬럼은 'YYYY-MM-DD' 문자열 그대로 (시간대 변환으로 하루 밀리는 문제 방지)
      types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } },
    });
    // #292: 트랜잭션 시작(연결 맺기)에서 거절되면 — 안쪽 함수가 아직 한 줄도 안 돌았을 때만 — 0.3·0.8·1.5초 뒤 다시. 쓰기도 중복 없음
    const sql = globalThis.__workosSql as any;
    const begin = sql.begin.bind(sql);
    sql.begin = (...args: any[]) => {
      const fn = args[args.length - 1];
      let started = false;
      const wrapped = (tx: unknown) => { started = true; return fn(tx); };
      return withDbRetry(() => begin(...args.slice(0, -1), wrapped), (e) => !started && isDbLoginBusy(e));
    };
  }
  return globalThis.__workosSql;
}

export type Sql = postgres.Sql | postgres.TransactionSql;
