import { db } from '../db';
import { logError } from '../log';
import { sidoOf } from './sources';

/** V41 단계 3: 공공데이터 공통 수집기(행안부 인허가 16종 + 그 밖 API). 우리 키(DATA_GO_KR_SERVICE_KEY)로 하루 한 번 모아 공용 표에.
 * 원천별 주소(endpoint)·추가 인자(params)·칸 이름(field_map)은 data_sources 에 — 운영에서 실제 응답을 보고 플랫폼 운영자가 맞춘다.
 * field_map 이 없으면 행안부 인허가(신규 data.go.kr·옛 LOCALDATA) 흔한 칸 이름을 차례로 시도. */
const PICK: Record<string, string[]> = {
  id: ['MNG_NO', 'mngNo', 'mgtNo', 'MGT_NO', 'ykiho', 'id'],
  name: ['BPLC_NM', 'bplcNm', 'yadmNm', 'bizplc_nm', 'wkplNm', 'name'],
  address: ['ROAD_NM_ADDR', 'rdnWhlAddr', 'LOTNO_ADDR', 'siteWhlAddr', 'addr', 'address'],
  status: ['SALS_STTS_NM', 'trdStateNm', 'DTL_SALS_STTS_NM', 'dtlStateNm', 'status'],
  opened: ['LCPMT_YMD', 'apvPermYmd', 'estbDd', 'opened'],
  closed: ['CLSBIZ_YMD', 'dcbYmd', 'closed'],
  category: ['BZSTAT_SE_NM', 'uptaeNm', 'clCdNm', 'category'],
};
const get = (o: any, keys: string[]) => { for (const k of keys) { const v = o?.[k]; if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim(); } return null; };
const ymd = (s: string | null) => { const d = (s ?? '').replace(/[^0-9]/g, '').slice(0, 8); return d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : null; };
function itemsOf(j: any): any[] {
  const c = j?.response?.body?.items?.item ?? j?.response?.body?.items ?? j?.body?.items?.item ?? j?.body?.items ?? j?.items?.item ?? j?.items ?? j?.data ?? [];
  return Array.isArray(c) ? c : c && typeof c === 'object' ? [c] : [];
}

/** data.go.kr 키: 포털의 'Encoding' 키(%2B·%3D…)를 넣으면 URL 에 다시 인코딩돼 '-4 등록되지 않은 인증키' → '%' 가 있으면 한 번 풀어 둔다(Decoding 키는 그대로) */
export function dataGoKey(raw = process.env.DATA_GO_KR_SERVICE_KEY) {
  const k = (raw ?? '').trim();
  if (!k) return null;
  if (!k.includes('%')) return k;
  try { return decodeURIComponent(k); } catch { return k; }
}

/**
 * 대표 12/26(업종별 협력사·고객 후보): 행정안전부 인허가 조회서비스(apis.data.go.kr/1741000/…, 2025 개편) — 공공데이터포털 명세상
 * '개방자치단체코드(cond[OPN_ATMY_GRP_CD::EQ])'가 필수라 한 번에 전국을 못 받는다 → 시·도 코드 + '_ALL'(명세 예시 6110000_ALL = 서울 전체)로 시·도마다 돌고,
 * 최근 인허가(cond[LCPMT_YMD::GTE])만 받는다 — 시·도마다 '마지막으로 빠짐없이 받은 날'(app_settings sales_mois_clean:<원천>) 하루 전부터(처음은 7일, 최대 60일).
 *   그 시·도가 실패하거나 쪽수를 넘겨 다 못 받으면 그날을 옮기지 않아 다음 실행이 같은 구간부터 다시 받음(같은 줄은 덮어쓰기라 중복 없음).
 *   처음 채우기는 플랫폼 [지금 수집]에서 days 로(그때는 days 가 우선). 강원·전북은 특별자치도 전후 코드를 둘 다 시도.
 * 시·도마다 최대 maxPages(기본 10)×100건 — 다 차서 더 남았으면 그 시·도 이름을 기록(last_error 의 '더 있음')해 플랫폼 운영자가 days 를 줄이거나 쪽수를 늘림.
 */
/** 대표 12/30 '워크인 알림에 서버오류': 원천(정부 서버)이 잠깐 안 받아 준 실패 — 시간 초과·연결 실패(fetch failed)·원천 쪽 429·5xx.
 *   워크인 서버 고장이 아니므로 바로 '서버 오류'로 알리지 않고 그날 다시 받는다(대표 12/31 — 아래 fetchSource·settleSource). 끝내 못 받으면 unrecoveredAlert 가 알림.
 *   12/27 에는 시간 초과만 이렇게 다뤘는데, 12/30 아침 정부 서버가 연결 자체를 받아 주지 않자(fetch failed) 다시 알림이 나갔다.
 *   열쇠·주소·응답 모양 문제(401·403·404·결과 코드·JSON 아님)는 해당 없음 — 기다려도 안 풀리므로 바로 알림 */
export const sourceDown = (e: any): boolean => {
  const name = String(e?.name ?? '');
  const msg = `${e?.message ?? e ?? ''} ${e?.cause?.code ?? ''} ${e?.cause?.message ?? ''}`;
  return name === 'TimeoutError' || name === 'AbortError'
    || /fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|UND_ERR|socket hang up|other side closed|aborted due to timeout|(^|[\s(])HTTP (429|5\d\d)\b|응답\((429|5\d\d)\)/i.test(msg);
};
/** 대표 12/31 '오류 알림이 올 수 있도록 하는데 해결을 해달라': 정부 서버가 끊은 자료를 스스로 다시 받고, 끝내 못 받은 것만 알린다.
 *   ① 같은 실행 안: 연결 실패·5xx 는 모두 3번(2초·6초 쉬고), 시간 초과는 모두 2번 — fetchSource
 *   ② 같은 날: 30분·1시간·2시간·2시간 뒤 하루 4번까지 — settleSource 가 표시(sales_src_retry:<원천>), collectDue 가 받음
 *   ③ 4번을 다 쓰고도 실패했거나 저녁 6시가 지나도 못 받은 자료는 한 건으로 묶어 알림(자료마다 하루 한 번) — unrecoveredAlert
 *   (12/30 의 '연속 3번째부터 알림'은 이것으로 바꿈 — 하루에 여러 번 받으면 '3번 연속'이 사흘이 아니라 몇 시간이 되므로) */
export type CollectTrigger = 'daily' | 'retry'; // 없으면 플랫폼 운영자의 수동 실행
type CollectOpt = { maxPages?: number; days?: number; fetchImpl?: typeof fetch; trigger?: CollectTrigger; now?: Date };
const kstIso = (d: Date) => new Date(d.getTime() + 9 * 3600e3).toISOString(); // 서울 시각(서머타임 없음)
const kstDay = (d: Date) => kstIso(d).slice(0, 10);
const kstHour = (d: Date) => Number(kstIso(d).slice(11, 13));
/** 한 자료에 쓰는 시간(정기 실행): 60초. 틱 하나에 자료 1개 + 다른 수집기(최대 45+8초)·AI 판단(25초씩) 같은 일이 함께 돌아 60 + 53 = 113초 —
 *   잠금 240초·함수 300초 안에 넉넉하고, 이 단계만으로는 부르는 쪽 curl 90초도 넘지 않음(예전 행안부 150초는 혼자 90초를 넘겼음).
 *   가장 느린 재시도도 들어감: 시간 초과 25+2+25=52초, 연결 대기 10초씩 10+2+10+6+10=38초. 못 받은 나머지는 같은 날 이어 받음 */
export const DAILY_BUDGET_MS = 60_000;
export const MANUAL_BUDGET_MS = 240_000; // 운영자의 수동 실행(처음 채우기 포함) — 함수 300초 안
const MIN_LEFT_MS = 3_000;
const budgetError = () => { const e = new Error('이번 실행 시간 한도'); e.name = 'BudgetError'; return e; };
/** 쉬는 시간 2초·6초 — 시험 서버만 SALES_SRC_RETRY_WAIT_MS='20,40' 처럼 짧게 */
const retryWaits = () => { const v = (process.env.SALES_SRC_RETRY_WAIT_MS ?? '').split(',').map(Number).filter((n) => n > 0); return v.length === 2 ? v : [2_000, 6_000]; };
/** 원천 한 번 부르기(본문 읽기까지) — 잠깐 끊긴 것만 바로 다시. 429·그 밖의 4xx·결과 코드·JSON 아님은 다시 부르지 않음(부르는 쪽이 판단).
 *   5xx 가 끝까지 이어지면 마지막 응답을 그대로 돌려줌. 남은 시간이 '쉬는 시간 + 3초'보다 짧으면 멈춤 */
export async function fetchSource(url: URL, o: { deadline: number; timeoutMs: number; fetchImpl?: typeof fetch; headers?: Record<string, string> }): Promise<{ ok: boolean; status: number; text: string }> {
  const waits = retryWaits(); let timeouts = 0;
  if (o.deadline - Date.now() < MIN_LEFT_MS) throw budgetError();
  for (let n = 1; ; n++) {
    let bad: { ok: boolean; status: number; text: string } | null = null; let err: any = null;
    try {
      // 시간 제한은 부를 때마다 새로
      const r = await (o.fetchImpl ?? fetch)(url, { ...(o.headers ? { headers: o.headers } : {}), signal: AbortSignal.timeout(Math.max(1, Math.min(o.timeoutMs, o.deadline - Date.now()))) });
      const out = { ok: r.ok, status: r.status, text: await r.text() };
      if (out.status < 500) return out;
      bad = out;
    } catch (e: any) {
      if (!sourceDown(e)) throw e;
      if (isTimeout(e)) timeouts++;
      err = e;
    }
    const wait = waits[n - 1];
    if (n >= 3 || timeouts >= 2 || o.deadline - Date.now() < wait + MIN_LEFT_MS) { if (bad) return bad; throw err; }
    await new Promise((r) => setTimeout(r, wait));
  }
}
const isTimeout = (e: any) => e?.name === 'TimeoutError' || e?.name === 'AbortError';
/** 기다리면 풀리는 실패면 쉬운 말로, 아니면 null */
export function downReason(e: any): string | null {
  if (e?.name === 'BudgetError') return '정해 둔 시간 안에 다 받지 못함';
  if (!sourceDown(e)) return null;
  return isTimeout(e) ? '정부 서버 응답이 늦음' : '정부 서버가 연결을 받지 않음';
}

/** 같은 날 다시 받을 표시 — tries: 오늘 다시 받은 횟수, nextAt: 다음에 받을 시각(없으면 오늘은 끝), auto: 정기 실행이 실패함(알림 대상), got: 오늘 자료는 이미 받은 뒤의 수동 실행(알림 안 함), part: 못 받은 시·도 수, told: 기다려도 안 풀리는 실패가 섞인 것을 오늘 이미 알림, lag: 못 받은 시·도 중 가장 오래 밀린 날수 */
type RetryMark = { day: string; tries: number; nextAt: string | null; error: string; auto?: boolean; got?: boolean; part?: number; told?: boolean; lag?: number };
export const RETRY_AFTER_MIN = [30, 60, 120, 120];
const retryKey = (code: string) => `sales_src_retry:${code}`;
/** 다음에 다시 받을 시각 — 하루 4번까지, 자정을 넘기면 없음(다음 날 아침 정기 차례가 받음) */
function nextRetryAt(tries: number, now: Date, day: string) {
  const min = RETRY_AFTER_MIN[tries]; if (!min) return null;
  const at = new Date(now.getTime() + min * 60e3);
  return kstDay(at) === day ? at.toISOString() : null;
}
/** 한 자료의 실행 결과 남기기: last_run_at·건수·상태 문구 + 일시 장애면 같은 날 다시 받을 표시, 성공·영구 실패면 표시 지움 */
export async function settleSource(code: string, o: { count: number; addCount?: boolean; error: string | null; warn?: string | null; down: string | null; part?: number; got?: boolean; told?: boolean; lag?: number; moved?: boolean; whole?: boolean; trigger?: CollectTrigger; now?: Date }) {
  const sql = db(); const now = o.now ?? new Date(); const day = kstDay(now); const key = retryKey(code);
  const [s] = await sql<{ collect: boolean; last_error: string | null; last_run_at: Date | null; mark: RetryMark | null }[]>`
    select collect, last_error, last_run_at, (select value from app_settings where key = ${key}) as mark from data_sources where code = ${code}`;
  const prev = s?.mark?.day === day ? s.mark : null;
  let last = o.error ?? o.warn ?? null;
  if (o.down) {
    // 정기 차례의 실패는 처음부터 셈, 수동 실행은 횟수를 쓰지 않고 이미 잡힌 시각도 미루지 않음(횟수는 collectDue 가 다시 받기 전에 올림)
    //   느린 날(12/31 운영: 19곳 중 15곳이 시간 부족)은 조금이라도 더 받았으면(moved) 하루 4번을 쓰지 않고 30분 뒤 이어 받음 — 남은 시·도·쪽이 줄어야 이어지므로 끝이 있음
    const moved = !!o.moved && !!o.trigger;
    const tries = o.trigger === 'daily' ? 0 : Math.max(0, (prev?.tries ?? 0) - (moved ? 1 : 0));
    const got = o.trigger === 'daily' ? false : o.got ?? prev?.got ?? (!prev && !!s?.last_run_at && kstDay(new Date(s.last_run_at)) === day && !s.last_error);
    // 오늘 자료를 이미 받은 뒤의 실패(수동 실행)는 다시 받을 것이 없음 — 시각을 잡지 않음
    const mark: RetryMark = { day, tries, nextAt: got ? null : !o.trigger && prev ? prev.nextAt : nextRetryAt(moved ? 0 : tries, now, day), error: o.down, auto: !!o.trigger || !!prev?.auto, ...(got ? { got } : {}), ...(o.part ? { part: o.part, lag: o.lag ?? 0 } : {}), ...(o.told || (o.trigger !== 'daily' && prev?.told) ? { told: true } : {}) };
    await sql`insert into app_settings (key, value) values (${key}, ${sql.json(mark as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
    const why = `${o.down}${o.part ? `(시·도 ${o.part}곳)` : ''}`;
    last = `${!s?.collect ? `${why} — 하루 한 번 수집이 꺼져 있어 자동으로 다시 받지 않음`
      : mark.nextAt ? `${why} — 오늘 ${kstIso(new Date(mark.nextAt)).slice(11, 16)} 뒤 ${moved ? '이어 받음' : `다시 받음(재시도 ${tries + 1}/${RETRY_AFTER_MIN.length})`}`
        : got ? `${why} — 오늘 자료는 이미 받음` : `오늘 받지 못함 — 내일 아침 다시 받음 · ${why}`}${last ? ` · ${last}` : ''}`;
  } else if (!o.error && !o.trigger && o.whole === false && prev) {
    last = s.last_error; // [시험 수집]은 앞쪽 몇 쪽만 받음 — 뒤쪽까지 받으려고 잡아 둔 다시 받기는 그대로
  } else await sql`delete from app_settings where key = ${key}`;
  // 건수: 나눠 받은 것(행안부)은 오늘 것을 더하고, 일시 장애로 끝난 실행은 오늘 앞서 받은 건수를 줄이지 않음('오늘 0건'으로 보이지 않게)
  const had = sql`case when (last_run_at at time zone 'Asia/Seoul')::date = ${day}::date then coalesce(last_count, 0) else 0 end`;
  await sql`update data_sources set last_run_at = ${now}, last_count = ${o.addCount ? sql`${o.count}::int + ${had}` : o.down ? sql`greatest(${o.count}::int, ${had})` : sql`${o.count}::int`}, last_error = ${last?.slice(0, 600) ?? null} where code = ${code}`;
  return { told: o.trigger !== 'daily' && !!prev?.told };
}
export const MOIS_SIDO_CODES = ['6110000', '6260000', '6270000', '6280000', '6290000', '6300000', '6310000', '5690000', '6410000', '6530000', '6420000', '6430000', '6440000', '6540000', '6450000', '6460000', '6470000', '6480000', '6500000'];
const MOIS_TIMEOUT_MS = 25_000;
export const isMoisPermit = (endpoint: string) => /^https:\/\/apis\.data\.go\.kr\/1741000\//.test(endpoint);
async function collectMoisPermit(code: string, endpoint: string, key: string, fm: Record<string, string[]>, o: Record<string, any>) {
  const sql = db();
  const maxPages = Math.min(Math.max(Math.round(Number(o.maxPages) || 10), 1), 30);
  const now: Date = o.now ?? new Date(); const trigger = o.trigger as CollectTrigger | undefined;
  const kstYmd = (daysAgo: number) => kstDay(new Date(now.getTime() - daysAgo * 864e5)).replace(/-/g, '');
  const todayYmd = kstYmd(0); const today = todayYmd.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const cleanKey = `sales_mois_clean:${code}`;
  const [cs] = await sql<{ value: Record<string, string> }[]>`select value from app_settings where key = ${cleanKey}`;
  const clean: Record<string, string> = { ...(cs?.value ?? {}) }; // 시·도 → 빠짐없이 받은 날(YYYYMMDD)
  const floor = kstYmd(60); // 자동으로는 최대 60일 전까지만 거슬러 올라감
  const nextYmd = (d: string) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) + 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  // 직전에 막히거나 시간 안에 다 못 받은 시·도(오래된 것부터) — 다음 실행에서 맨 뒤로. 같은 곳이 늘 앞에 서서 나머지 시·도까지 못 받는 일이 없게
  const lateKey = `sales_mois_late:${code}`;
  //   at: 오늘 받다 만 자리(step 0 인허가·1 변경, 다음 쪽) — 실행 한 번(60초)에 못 끝내는 큰 시·도도 같은 날 다시 받을 때 이어서 끝냄
  //   capped: 그 자리 앞 단계(인허가)가 쪽수를 넘겨 덜 받았음 — 이어 받아 끝나도 '빠짐없이'로 치지 않음
  //   over: 오늘 쪽수를 넘긴 채 끝까지 돈 시·도 — 같은 날 다시 받아도 앞쪽만 되풀이하므로 뺌 · first: 처음 수집이 실패한 날(밀린 날수를 여기서부터 셈)
  type Spot = { since: string; step: number; page: number; capped?: boolean };
  const [ls] = await sql<{ value: { late?: string[]; day?: string; at?: Record<string, Spot>; over?: string[]; first?: Record<string, string> } }[]>`select value from app_settings where key = ${lateKey}`;
  let late = (ls?.value?.late ?? []).filter((s) => MOIS_SIDO_CODES.includes(s));
  const kept = ls?.value?.day === todayYmd ? ls.value : null; // 오늘 앞선 실행이 남긴 것
  const at: Record<string, Spot> = trigger === 'retry' ? { ...kept?.at } : {};
  const over = new Set(trigger === 'daily' ? [] : kept?.over); const first: Record<string, string> = { ...ls?.value?.first };
  const sinceOf = (sido: string) => {
    if (Number(o.days) > 0) return kstYmd(Math.min(Math.round(Number(o.days)), 1500));
    const c = clean[sido];
    if (!c || !/^\d{8}$/.test(c)) return kstYmd(7);
    const prev = new Date(Date.UTC(+c.slice(0, 4), +c.slice(4, 6) - 1, +c.slice(6, 8)) - 864e5).toISOString().slice(0, 10).replace(/-/g, '');
    return prev < floor ? floor : prev;
  };
  let count = 0; const errs: string[] = []; const more: string[] = []; let moved = false; // moved: 이번에 시·도 하나를 다 받았거나 받다 만 자리가 앞으로 나감
  const blocked = new Set<string>(); // 그중 정부 서버가 안 받아 준 곳(시간 한도로 끊긴 '느린 곳'은 아님)
  const downs = new Map<string, string>(); // 기다리면 풀리는 실패(연결 실패·시간 초과·시간 한도)로 못 받은 시·도 → 이유
  // 이 원천 전체에 쓰는 시간 한도 — 넘으면 남은 시·도는 날짜를 안 옮기고 같은 날 다시 받기에서 이어 받음
  //   대표 12/31: 정기 실행은 재시도까지 60초(DAILY_BUDGET_MS, 예전 150초), 운영자의 수동 실행은 예전 그대로 150초
  const deadline = Date.now() + (trigger ? Math.min(Math.max(Number(o.budgetMs) || DAILY_BUDGET_MS, 10_000), DAILY_BUDGET_MS) : Math.min(Math.max(Number(o.budgetMs) || 150_000, 10_000), 240_000));
  // 정기 실행 시간 안에서 끝나게 시·도 5곳씩 동시에(한 번 부를 때 최대 25초 — 12/27 일반음식점처럼 큰 자료는 15초 안에 안 오는 날이 있음)
  const one = async (sido: string) => {
    const since = sinceOf(sido); let full = true; let asked = false; // asked: 이번에 실제로 불러 봄(시간이 없어 못 부른 곳은 순서를 뒤로 안 보냄)
    const incremental = !(Number(o.days) > 0) && !!clean[sido];
    // 한 가지 조건으로 쪽을 넘기며 받음 — ① 새로 인허가된 곳(LCPMT_YMD) ② 이미 받은 곳의 폐업·이름·주소 변경(DAT_UPDT_PNT, Codex PR #75)
    //   이어 받을 때는 한 쪽 앞부터(그사이 목록이 밀렸어도 빠지지 않게)
    const from = at[sido]?.since === since ? at[sido] : null; let spot: Spot = from ?? { since, step: 0, page: 1 };
    if (from?.capped) { full = false; more.push(sido); }
    const pass = async (step: number, condKey: string, condVal: string) => {
      if (from && from.step > step) return;
      for (let page = from?.step === step ? Math.max(1, from.page - 1) : 1; page <= maxPages; page++) {
        const u = new URL(endpoint);
        u.searchParams.set('serviceKey', key); u.searchParams.set('pageNo', String(page)); u.searchParams.set('numOfRows', '100'); u.searchParams.set('returnType', 'json');
        u.searchParams.set('cond[OPN_ATMY_GRP_CD::EQ]', `${sido}_ALL`); u.searchParams.set(condKey, condVal);
        const r = await fetchSource(u, { deadline, timeoutMs: MOIS_TIMEOUT_MS, fetchImpl: o.fetchImpl }); asked = true;
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const text = r.text;
        let j: any; try { j = JSON.parse(text); } catch { throw new Error(`JSON 이 아닌 응답: ${text.slice(0, 120)}`); }
        // HTTP 200 이어도 오류 응답(결과 코드가 정상이 아님)이면 실패로 — '0건 성공'으로 묻히지 않게
        const head = j?.response?.header ?? j?.header ?? null;
        const rc = head ? String(head.resultCode ?? head.resultcode ?? '') : '';
        const msg = head ? String(head.resultMsg ?? head.resultmsg ?? '') : '';
        const body = j?.response?.body ?? j?.body ?? null;
        // 정상 = 결과 코드가 0(00·000) 이거나, 코드 없이 정상 문구(NORMAL SERVICE·SUCCESS·OK·정상 — 글자 그대로 일치)와 본문이 있을 때만. 나머지는 실패
        const ok = rc ? /^0+$/.test(rc) : !!body && /^(NORMAL[ _]SERVICE\.?|NORMAL_CODE|SUCCESS|OK|정상|정상 처리)$/i.test(msg.trim());
        if (!ok) throw new Error(head ? `결과 코드 ${rc || '없음'} ${msg.slice(0, 80)}` : `응답 모양을 알 수 없음: ${text.slice(0, 120)}`);
        const items = itemsOf(j);
        // 한 번에 넣는 줄 안에 같은 관리번호가 두 번 있으면 upsert 가 실패 → 마지막 것만
        const byId = new Map<string, Record<string, any>>();
        for (const it of items) {
          const mng = get(it, fm.id); const name = get(it, fm.name);
          if (!mng || !name) continue;
          const address = get(it, fm.address);
          // 관리번호는 자치단체 안에서만 겹치지 않음 → 개방자치단체코드를 앞에 붙임
          const ext = `${get(it, ['OPN_ATMY_GRP_CD']) ?? sido}-${mng}`.slice(0, 200);
          byId.set(ext, { source_code: code, ext_id: ext, name: name.slice(0, 300), address, sido: sidoOf(address), status: get(it, fm.status),
            opened_on: ymd(get(it, fm.opened)), closed_on: ymd(get(it, fm.closed)), category: get(it, fm.category), raw: sql.json(it), base_date: today });
        }
        const rows = [...byId.values()];
        if (rows.length) {
          await sql`insert into prospects ${sql(rows, 'source_code', 'ext_id', 'name', 'address', 'sido', 'status', 'opened_on', 'closed_on', 'category', 'raw', 'base_date')}
            on conflict (source_code, ext_id) do update set name = excluded.name, address = excluded.address, sido = excluded.sido, status = excluded.status,
              opened_on = coalesce(excluded.opened_on, prospects.opened_on), closed_on = excluded.closed_on, category = excluded.category, raw = excluded.raw, base_date = excluded.base_date, fetched_at = now()`;
          count += rows.length;
        }
        if (items.length < 100) break;
        spot = { since, step, page: Math.max(page + 1, from?.step === step ? from.page : 1), ...(step && spot.capped ? { capped: true } : {}) };
        if (page === maxPages) { if (full) more.push(sido); full = false; }
      }
    };
    try {
      await pass(0, 'cond[LCPMT_YMD::GTE]', since);
      // 정기 실행(이어 받기)일 때만 바뀐 것도 — 명세상 갱신 시점은 YYYYMMDDHHMMSS
      if (incremental) { if (spot.step === 0) spot = { since, step: 1, page: 1, ...(full ? {} : { capped: true }) }; await pass(1, 'cond[DAT_UPDT_PNT::GTE]', `${since}000000`); }
      delete at[sido]; if (full) { clean[sido] = todayYmd; delete first[sido]; over.delete(sido); moved = true; } else if (trigger) over.add(sido); // 빠짐없이 받은 시·도만 날짜를 옮김
    } catch (e: any) {
      full = false; at[sido] = spot; if (spot.step > (from?.step ?? 0) || (spot.step === (from?.step ?? 0) && spot.page > (from?.page ?? 1))) moved = true;
      const down = downReason(e); // 12/30: 연결 실패·원천 쪽 5xx 도 '원천이 잠깐 안 받아 줌'
      if (e?.name !== 'BudgetError') asked = true;
      if (down) { downs.set(sido, down); if (e?.name !== 'BudgetError') blocked.add(sido); }
      const why = String(e?.message ?? e).slice(0, 120);
      errs.push(`${sido}: ${e?.name === 'BudgetError' ? '이번 실행 시간 한도(이어 받음)' : isTimeout(e) ? `공공데이터 응답 시간 초과(${MOIS_TIMEOUT_MS / 1000}초)` : `${why}${e?.cause?.code ? ` ${e.cause.code}` : ''}`}`);
    } // 한 시·도가 실패해도 나머지는 계속(날짜 안 옮김)
    if (full || asked) late = late.filter((s) => s !== sido);
    if (!full && asked) late.push(sido); // 못 받은 곳·쪽수 초과인 곳은 맨 뒤로
    // 처음 수집이 실패·쪽수 초과면 이번 시작일을 기억(다음 실행이 같은 날부터 — 매일 7일 전으로 밀려 앞쪽이 빠지지 않게)
    if (!full && !clean[sido] && !(Number(o.days) > 0)) { clean[sido] = nextYmd(since); first[sido] = todayYmd; }
  };
  // 덜 받은 시·도(받은 날짜가 없거나 오래된 곳)부터 — 시간 한도에 걸려도 매번 같은 뒤쪽 시·도만 밀리지 않게
  // 날짜가 같으면 날마다 시작 자리를 돌려 가며(같은 다섯 곳만 늘 먼저 가지 않게)
  const n = MOIS_SIDO_CODES.length; const rot = Math.floor(now.getTime() / 864e5) % n;
  const pos = (s: string) => (MOIS_SIDO_CODES.indexOf(s) - rot + n) % n;
  // 같은 날 다시 받기는 오늘 이미 빠짐없이 받은 시·도를 건너뜀. 직전에 못 받은 곳(late0)은 맨 뒤에 오래된 것부터 — 없는 곳은 -1 이라 앞
  const late0 = [...late];
  if (trigger === 'retry') more.push(...over);
  const order = MOIS_SIDO_CODES.filter((s) => trigger !== 'retry' || (clean[s] !== todayYmd && !over.has(s))).sort((a, b) => late0.indexOf(a) - late0.indexOf(b) || (clean[a] ?? '').localeCompare(clean[b] ?? '') || pos(a) - pos(b));
  for (let i = 0; i < order.length; i += 5) {
    await Promise.all(order.slice(i, i + 5).map(one));
    // 대표 12/31: 먼저 부른 5곳이 다시 불러도 모두 막혔으면 정부 서버 전체가 안 받는 것 — 나머지 14곳은 부르지 않고(막힌 서버를 더 두드리지 않음) 다시 받을 것으로 넘김
    //   수동 실행은 끝까지 불러 봄 · 느려서 시간 한도로 끊긴 것은 막힌 것이 아님
    if (trigger && i === 0 && order.length > 5 && order.slice(0, 5).every((s) => blocked.has(s))) {
      for (const s of order.slice(5)) { downs.set(s, downs.get(order[0])!); errs.push(`${s}: 앞의 5곳이 모두 막혀 부르지 않음`);
        if (!clean[s] && !(Number(o.days) > 0)) { clean[s] = nextYmd(sinceOf(s)); first[s] = todayYmd; } } // 처음 수집이면 이번 시작일을 기억(위와 같은 이유)
      break;
    }
  }
  // 모든 시·도가 실패했을 때만 오류(코드가 바뀐 시·도 하나는 기록만)
  //   같은 날 다시 받기에서는 남은 곳이 모두 기다려도 안 풀리는 실패로 바뀐 경우도 오류(아침에 일부를 받아 19곳이 될 수 없어 조용히 묻히지 않게)
  const error = errs.length === MOIS_SIDO_CODES.length || (trigger === 'retry' && errs.length > 0 && errs.length === order.length && !downs.size) ? errs.slice(0, 3).join(' / ') : null;
  const warn = [errs.length && !error ? `일부 시·도 실패 ${errs.length}곳: ${errs.slice(0, 2).join(' / ')}` : '', more.length ? `더 있음(쪽수 초과) ${more.join(',')}` : ''].filter(Boolean).join(' · ') || null;
  await sql`insert into app_settings (key, value) values (${cleanKey}, ${sql.json(clean as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  await sql`insert into app_settings (key, value) values (${lateKey}, ${sql.json({ late, day: todayYmd, at: trigger ? at : kept?.at ?? {}, over: [...over], first } as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  // 일시 장애로 못 받은 시·도가 하나라도 남으면 같은 날 다시 받음 — 오늘 앞서 받은 시·도만 막혔으면(수동 실행) 오늘 자료는 이미 받은 것
  const behind = [...downs.keys()].filter((s) => clean[s] !== todayYmd); const left = behind.length;
  const utc = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8));
  const lag = Math.max(0, ...behind.map((s) => Math.round((utc(todayYmd) - utc(first[s] ?? clean[s] ?? kstYmd(7))) / 864e5)));
  const fixed = !!error && downs.size < errs.length; // 기다려도 안 풀리는 실패가 섞임
  const { told } = await settleSource(code, { count, addCount: trigger === 'retry', told: fixed, error, warn, down: downs.size ? [...downs.values()][0] : null, part: error ? undefined : left || undefined, lag, moved, got: !!downs.size && !left, whole: !more.length, trigger, now: o.now });
  // 열쇠·주소·결과 코드처럼 기다려도 안 풀리는 실패는 바로 알림. 모두 일시 장애면 알리지 않음(끝내 못 받으면 unrecoveredAlert).
  //   일시 장애와 섞인 실패는 오늘 이미 알렸으면(told) 같은 날 다시 받을 때 되풀이하지 않음
  if (fixed && !(trigger === 'retry' && told)) await logError('sales.collect', new Error(`${code}: ${error}`)).catch(() => {});
  return { code, count, error, ...(warn ? { warn } : {}) };
}

export async function collectSource(code: string, opt: CollectOpt = {}) {
  // 청약홈 분양정보는 응답 모양·기간 조건이 달라 전용 수집기(세 종류·모집공고일 기준)
  if (code === '15098547') return (await import('./applyhome')).collectApplyhome({ days: opt.days, fetchImpl: opt.fetchImpl, trigger: opt.trigger, now: opt.now });
  const sql = db();
  const [s] = await sql<any[]>`select code, endpoint, params, field_map from data_sources where code = ${code}`;
  if (!s?.endpoint) return { code, count: 0, error: '수집 주소(endpoint)가 아직 없습니다' };
  const key = dataGoKey();
  if (!key) return { code, count: 0, error: 'DATA_GO_KR_SERVICE_KEY 없음' };
  const fm = { ...PICK, ...Object.fromEntries(Object.entries(s.field_map ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v : [String(v)]])) } as Record<string, string[]>;
  if (isMoisPermit(s.endpoint)) return collectMoisPermit(code, s.endpoint, key, fm, { ...(s.params ?? {}), ...opt });
  const { maxPages = 3, ...params } = { ...(s.params ?? {}), ...(opt.maxPages ? { maxPages: opt.maxPages } : {}) } as Record<string, any>;
  let count = 0; let error: string | null = null; let down: string | null = null; let whole = Number(maxPages) >= Number(s.params?.maxPages ?? 3);
  const deadline = Date.now() + (opt.trigger ? DAILY_BUDGET_MS : MANUAL_BUDGET_MS); // 대표 12/31: 재시도까지 합친 전체 시간 한도(예전에는 쪽마다 20초만 있었음)
  try {
    for (let page = 1; page <= Number(maxPages); page++) {
      const u = new URL(s.endpoint);
      u.searchParams.set('serviceKey', key); u.searchParams.set('pageNo', String(page)); u.searchParams.set('numOfRows', String(params.numOfRows ?? 100));
      if (!u.searchParams.has('type') && !params.noType) u.searchParams.set('type', 'json');
      for (const [k, v] of Object.entries(params)) if (!['numOfRows', 'noType'].includes(k)) u.searchParams.set(k, String(v));
      const r = await fetchSource(u, { deadline, timeoutMs: 20_000, fetchImpl: opt.fetchImpl });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = r.text;
      let j: any; try { j = JSON.parse(text); } catch { throw new Error(`JSON 이 아닌 응답: ${text.slice(0, 120)}`); }
      const items = itemsOf(j);
      for (const it of items) {
        const id = get(it, fm.id) ?? [get(it, fm.name), get(it, fm.address)].filter(Boolean).join('|');
        const name = get(it, fm.name);
        if (!id || !name) continue;
        const address = get(it, fm.address);
        await sql`insert into prospects (source_code, ext_id, name, address, sido, status, opened_on, closed_on, category, raw, base_date)
          values (${code}, ${id.slice(0, 200)}, ${name.slice(0, 300)}, ${address}, ${sidoOf(address)}, ${get(it, fm.status)}, ${ymd(get(it, fm.opened))}, ${ymd(get(it, fm.closed))}, ${get(it, fm.category)}, ${sql.json(it)}, current_date)
          on conflict (source_code, ext_id) do update set name = excluded.name, address = excluded.address, sido = excluded.sido, status = excluded.status,
            opened_on = coalesce(excluded.opened_on, prospects.opened_on), closed_on = excluded.closed_on, category = excluded.category, raw = excluded.raw, base_date = excluded.base_date, fetched_at = now()`;
        count++;
      }
      if (items.length < Number(params.numOfRows ?? 100)) { whole = true; break; }
    }
  } catch (e: any) { error = `${String(e?.message ?? e)}${e?.cause?.code ? ` ${e.cause.code}` : ''}`.slice(0, 500); down = downReason(e); }
  await settleSource(code, { count, error, down, whole, trigger: opt.trigger, now: opt.now });
  if (error && !down) await logError('sales.collect', new Error(`${code}: ${error}`)).catch(() => {}); // 기다려도 안 풀리는 실패는 바로 알림(일시 장애는 unrecoveredAlert)
  return { code, count, error };
}

/** 정기 실행(tick): 수집을 켠 원천 중 오늘(서울) 아직 안 돈 것 하나씩 — 짧은 실행 시간 안에 끝나게. 없으면 일시 장애로 못 받은 자료 중 다시 받을 시각이 지난 것 하나(대표 12/31) */
export async function collectDue(opt: { now?: Date; fetchImpl?: typeof fetch } = {}) {
  if (!process.env.DATA_GO_KR_SERVICE_KEY) return null;
  const now = opt.now ?? new Date(); const day = kstDay(now);
  if (kstHour(now) < 6) return null;
  const sql = db();
  const [s] = await sql<{ code: string }[]>`select code from data_sources where collect and endpoint is not null
    and (last_run_at is null or (last_run_at at time zone 'Asia/Seoul')::date < ${day}::date) order by last_run_at nulls first limit 1`;
  if (s) {
    // 받기 전에 '오늘 돌았음'과 다시 받을 표시부터 — 도중에 함수가 강제로 끊겨도 같은 자료만 틱마다 되풀이하지 않고(뒤 자료가 밀리지 않게), 30분 뒤 다시 받기로 이어짐. 끝까지 돌면 settleSource 가 고쳐 씀
    const mine = await sql`update data_sources set last_run_at = ${now}, last_count = 0 where code = ${s.code} and (last_run_at is null or (last_run_at at time zone 'Asia/Seoul')::date < ${day}::date) returning 1`;
    if (!mine.length) return null; // 겹친 실행이 먼저 받는 중
    const mark: RetryMark = { day, tries: 0, nextAt: nextRetryAt(0, now, day), error: '받는 도중에 끊김', auto: true };
    await sql`insert into app_settings (key, value) values (${retryKey(s.code)}, ${sql.json(mark as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
    return collectSource(s.code, { ...opt, now, trigger: 'daily' }); // now: 자정을 넘겨 끝나도 시작한 날의 결과로(다음 날 정기 차례를 건너뛰지 않게)
  }
  const [m] = await sql<{ code: string; mark: RetryMark }[]>`select s.code, a.value as mark from data_sources s join app_settings a on a.key = 'sales_src_retry:' || s.code
    where s.collect and s.endpoint is not null and a.value->>'day' = ${day} and (a.value->>'nextAt') collate "C" <= ${now.toISOString()} order by (a.value->>'nextAt') collate "C" limit 1`;
  if (!m) return null;
  // 받기 전에 횟수부터 올림 — 도중에 함수가 끊겨도 같은 자료를 틱마다 되풀이하지 않고, 겹친 실행이 두 번 받지 않게
  const tries = m.mark.tries + 1;
  const got = await sql`update app_settings set value = ${sql.json({ ...m.mark, tries, nextAt: nextRetryAt(tries, now, day), auto: true } as never)}, updated_at = now()
    where key = ${retryKey(m.code)} and value->>'day' = ${day} and value->>'tries' = ${String(m.mark.tries)} returning 1`;
  if (!got.length) return null;
  return { ...(await collectSource(m.code, { ...opt, now, trigger: 'retry' })), retry: tries };
}

/** 행안부 자료의 일부 시·도만 밀린 것은 사흘째부터 알림 — 다음 날 같은 날짜부터 이어 받아 빠지지 않고, 정부 서버가 느린 날마다 알림이 오지 않게(그전에는 운영 화면에만) */
export const PART_ALERT_DAYS = 3;
/** 대표 12/31: 끝내 못 받은 자료 알림(정기 실행, 수집 바로 뒤) — 하루 4번 다시 받기를 다 쓰고도 실패했거나, 저녁 6시가 지났는데 아직 못 받은 자료를 한 건으로.
 *   저녁 6시 뒤에는 오늘 차례가 아예 돌지 않은 자료도 넣음(오늘 설정을 바꾼 것·한 번도 안 돈 것은 뺌). 운영자의 수동 실행에서만 난 실패는 넣지 않음.
 *   같은 자료는 하루 한 번(sales_src_unrecovered:<원천>) — 한 문장으로 표시해 겹친 실행에도 한 번만.
 *   출처 이름과 묶음 열쇠를 따로 써서 같은 30분 안의 다른 수집 오류나 앞서 간 이 알림에 가려지지 않게 */
export async function unrecoveredAlert(opt: { now?: Date } = {}) {
  if (!process.env.DATA_GO_KR_SERVICE_KEY) return null;
  const now = opt.now ?? new Date(); const day = kstDay(now); const late = kstHour(now) >= 18;
  const sql = db();
  const all = await sql<{ code: string; name: string; last_run_at: Date | null; updated_at: Date | null; mark: RetryMark | null }[]>`select s.code, s.name, s.last_run_at, s.updated_at, a.value as mark
    from data_sources s left join app_settings a on a.key = 'sales_src_retry:' || s.code where s.collect and s.endpoint is not null order by s.code`;
  const before = (d: Date | null) => !!d && kstDay(new Date(d)) < day;
  const missed = all.map((s) => ({ ...s, mark: s.mark?.day === day ? s.mark : null }))
    .filter((s) => (s.mark ? !!s.mark.auto && !s.mark.got && !(s.mark.part && (s.mark.lag ?? 0) < PART_ALERT_DAYS) && (late || !s.mark.nextAt) : late && before(s.last_run_at) && before(s.updated_at)));
  if (!missed.length) return null;
  // 저녁 6시 전에는 오늘 차례가 남았거나 아직 다시 받는 자료가 있으면 기다림 — 자료마다 따로 알리지 않고 한 건으로
  if (!late && all.some((s) => !s.last_run_at || before(s.last_run_at) || (s.mark?.day === day && !!s.mark.nextAt))) return null;
  const pre = 'sales_src_unrecovered:';
  const claimed = new Set((await sql<{ key: string }[]>`insert into app_settings ${sql(missed.map((s) => ({ key: pre + s.code, value: sql.json({ day }) })) as never, 'key' as never, 'value' as never)}
    on conflict (key) do update set value = excluded.value, updated_at = now() where app_settings.value->>'day' is distinct from excluded.value->>'day' returning key`).map((r) => r.key.slice(pre.length)));
  const list = missed.filter((s) => claimed.has(s.code));
  if (!list.length) return null;
  // 알림 본문은 140자에서 잘림 → 개수·이름을 앞에, 이름은 5개까지(전체는 오류 기록에)
  const names = list.map((s) => `${s.name}${s.mark?.part ? '(일부 지역)' : ''}`);
  const why = [...new Set(list.map((s) => s.mark?.error ?? '수집 차례가 돌지 않음'))].join('·');
  const more = list.some((s) => !s.mark || s.mark.nextAt);
  await logError('sales.collect.unrecovered', new Error(`공공데이터 ${list.length}개를 오늘 받지 못했습니다: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` 외 ${names.length - 5}개` : ''} — ${why}. ${more ? '오늘 안에 더 받아 보고, 안 되면 ' : ''}내일 아침 다시 받습니다`),
    { day, sources: list.map((s) => ({ code: s.code, name: s.name, tries: s.mark?.tries ?? 0 })) }, { dedupeKey: `err:sales.collect.unrecovered:${day}:${list[0].code}` });
  return { alerted: list.map((s) => s.code) };
}

