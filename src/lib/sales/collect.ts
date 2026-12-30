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
 *   워크인 서버 고장이 아니고 다음 실행에서 같은 구간부터 다시 받으므로 바로 '서버 오류'로 알리지 않는다(연속 3번째에 한 번, 그 뒤 7번마다).
 *   12/27 에는 시간 초과만 이렇게 다뤘는데, 12/30 아침 정부 서버가 연결 자체를 받아 주지 않자(fetch failed) 다시 알림이 나갔다.
 *   열쇠·주소·응답 모양 문제(401·403·404·결과 코드·JSON 아님)는 해당 없음 — 기다려도 안 풀리므로 바로 알림 */
export const sourceDown = (e: any): boolean => {
  const name = String(e?.name ?? '');
  const msg = `${e?.message ?? e ?? ''} ${e?.cause?.code ?? ''} ${e?.cause?.message ?? ''}`;
  return name === 'TimeoutError' || name === 'AbortError'
    || /fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|UND_ERR|socket hang up|other side closed|aborted due to timeout|(^|[\s(])HTTP (429|5\d\d)\b|응답\((429|5\d\d)\)/i.test(msg);
};
/** 원천이 안 받아 줘서 실패한 실행이 이어진 횟수 — 성공하거나 다른 종류의 실패면 0. 한 번에 올림(같은 원천을 동시에 돌려도 횟수가 빠지지 않게) */
export async function sourceDownStreak(key: string, down: boolean) {
  const sql = db();
  const [ss] = down
    ? await sql<{ streak: number }[]>`insert into app_settings (key, value) values (${key}, jsonb_build_object('streak', 1))
        on conflict (key) do update set value = jsonb_build_object('streak', coalesce((app_settings.value->>'streak')::int, 0) + 1), updated_at = now() returning (value->>'streak')::int as streak`
    : await sql<{ streak: number }[]>`insert into app_settings (key, value) values (${key}, jsonb_build_object('streak', 0))
        on conflict (key) do update set value = jsonb_build_object('streak', 0), updated_at = now() returning 0 as streak`;
  const streak = Number(ss?.streak) || 0;
  // 3번째에 한 번 알리고, 그 뒤로도 계속이면 7번마다 다시(매일 같은 알림이 쌓이지 않게)
  return { streak, alert: streak >= 3 && (streak - 3) % 7 === 0 };
}
export const MOIS_SIDO_CODES = ['6110000', '6260000', '6270000', '6280000', '6290000', '6300000', '6310000', '5690000', '6410000', '6530000', '6420000', '6430000', '6440000', '6540000', '6450000', '6460000', '6470000', '6480000', '6500000'];
const MOIS_TIMEOUT_MS = 25_000;
export const isMoisPermit = (endpoint: string) => /^https:\/\/apis\.data\.go\.kr\/1741000\//.test(endpoint);
const kstYmd = (daysAgo: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() - daysAgo * 864e5)).replace(/-/g, '');
async function collectMoisPermit(code: string, endpoint: string, key: string, fm: Record<string, string[]>, o: Record<string, any>) {
  const sql = db();
  const maxPages = Math.min(Math.max(Math.round(Number(o.maxPages) || 10), 1), 30);
  const todayYmd = kstYmd(0); const today = todayYmd.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const cleanKey = `sales_mois_clean:${code}`;
  const [cs] = await sql<{ value: Record<string, string> }[]>`select value from app_settings where key = ${cleanKey}`;
  const clean: Record<string, string> = { ...(cs?.value ?? {}) }; // 시·도 → 빠짐없이 받은 날(YYYYMMDD)
  const floor = kstYmd(60); // 자동으로는 최대 60일 전까지만 거슬러 올라감
  const nextYmd = (d: string) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) + 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const sinceOf = (sido: string) => {
    if (Number(o.days) > 0) return kstYmd(Math.min(Math.round(Number(o.days)), 1500));
    const c = clean[sido];
    if (!c || !/^\d{8}$/.test(c)) return kstYmd(7);
    const prev = new Date(Date.UTC(+c.slice(0, 4), +c.slice(4, 6) - 1, +c.slice(6, 8)) - 864e5).toISOString().slice(0, 10).replace(/-/g, '');
    return prev < floor ? floor : prev;
  };
  let count = 0; const errs: string[] = []; const more: string[] = []; let timeouts = 0;
  // 이 원천 전체에 쓰는 시간 한도(정기 실행 300초 안에서 다른 일과 함께 끝나게) — 넘으면 남은 시·도는 날짜를 안 옮기고 다음 실행에서 이어 받음
  const deadline = Date.now() + Math.min(Math.max(Number(o.budgetMs) || 150_000, 10_000), 240_000);
  // 정기 실행 시간 안에서 끝나게 시·도 5곳씩 동시에(한 번 부를 때 최대 25초 — 12/27 일반음식점처럼 큰 자료는 15초 안에 안 오는 날이 있음)
  const one = async (sido: string) => {
    const since = sinceOf(sido); let full = true;
    const incremental = !(Number(o.days) > 0) && !!clean[sido];
    // 한 가지 조건으로 쪽을 넘기며 받음 — ① 새로 인허가된 곳(LCPMT_YMD) ② 이미 받은 곳의 폐업·이름·주소 변경(DAT_UPDT_PNT, Codex PR #75)
    const pass = async (condKey: string, condVal: string) => {
      for (let page = 1; page <= maxPages; page++) {
        const u = new URL(endpoint);
        u.searchParams.set('serviceKey', key); u.searchParams.set('pageNo', String(page)); u.searchParams.set('numOfRows', '100'); u.searchParams.set('returnType', 'json');
        u.searchParams.set('cond[OPN_ATMY_GRP_CD::EQ]', `${sido}_ALL`); u.searchParams.set(condKey, condVal);
        const left = deadline - Date.now();
        if (left < 3_000) { const e = new Error('이번 실행 시간 한도'); e.name = 'BudgetError'; throw e; }
        const r = await (o.fetchImpl ?? fetch)(u, { signal: AbortSignal.timeout(Math.min(MOIS_TIMEOUT_MS, left)) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const text = await r.text();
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
        if (page === maxPages) { more.push(sido); full = false; }
      }
    };
    try {
      await pass('cond[LCPMT_YMD::GTE]', since);
      // 정기 실행(이어 받기)일 때만 바뀐 것도 — 명세상 갱신 시점은 YYYYMMDDHHMMSS
      if (incremental) await pass('cond[DAT_UPDT_PNT::GTE]', `${since}000000`);
      if (full) clean[sido] = todayYmd; // 빠짐없이 받은 시·도만 날짜를 옮김
    } catch (e: any) {
      full = false;
      const budget = e?.name === 'BudgetError';
      const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      const slow = budget || timedOut || sourceDown(e); // 12/30: 연결 실패·원천 쪽 5xx 도 '원천이 잠깐 안 받아 줌'
      if (slow) timeouts++;
      const why = String(e?.message ?? e).slice(0, 120);
      errs.push(`${sido}: ${budget ? '이번 실행 시간 한도(다음에 이어 받음)' : timedOut ? `공공데이터 응답 시간 초과(${MOIS_TIMEOUT_MS / 1000}초)` : slow ? `공공데이터 서버가 연결을 받지 않음(${why}${e?.cause?.code ? ` ${e.cause.code}` : ''})` : why}`);
    } // 한 시·도가 실패해도 나머지는 계속(날짜 안 옮김)
    // 처음 수집이 실패·쪽수 초과면 이번 시작일을 기억(다음 실행이 같은 날부터 — 매일 7일 전으로 밀려 앞쪽이 빠지지 않게)
    if (!full && !clean[sido] && !(Number(o.days) > 0)) clean[sido] = nextYmd(since);
  };
  // 덜 받은 시·도(받은 날짜가 없거나 오래된 곳)부터 — 시간 한도에 걸려도 매번 같은 뒤쪽 시·도만 밀리지 않게
  // 날짜가 같으면 날마다 시작 자리를 돌려 가며(같은 다섯 곳만 늘 먼저 가지 않게)
  const n = MOIS_SIDO_CODES.length; const rot = Math.floor(Date.now() / 864e5) % n;
  const pos = (s: string) => (MOIS_SIDO_CODES.indexOf(s) - rot + n) % n;
  const order = [...MOIS_SIDO_CODES].sort((a, b) => (clean[a] ?? '').localeCompare(clean[b] ?? '') || pos(a) - pos(b));
  for (let i = 0; i < order.length; i += 5) await Promise.all(order.slice(i, i + 5).map(one));
  // 모든 시·도가 실패했을 때만 오류(코드가 바뀐 시·도 하나는 기록만)
  const error = errs.length === MOIS_SIDO_CODES.length ? errs.slice(0, 3).join(' / ') : null;
  // 대표 12/27 '서버 오류 알림': 정부 서버가 느려 모두 시간 초과면 다음 날 같은 날짜부터 다시 받음(빠지는 자료 없음) → 바로 알리지 않고 3번 연속일 때만 운영자 알림
  const slowKey = `sales_mois_slow:${code}`;
  const onlySlow = !!error && timeouts === errs.length;
  const { streak, alert: alertSlow } = await sourceDownStreak(slowKey, onlySlow);
  const warn = [errs.length && !error ? `일부 시·도 실패 ${errs.length}곳: ${errs.slice(0, 2).join(' / ')}` : '', more.length ? `더 있음(쪽수 초과) ${more.join(',')}` : ''].filter(Boolean).join(' · ') || null;
  await sql`insert into app_settings (key, value) values (${cleanKey}, ${sql.json(clean as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
  await sql`update data_sources set last_run_at = now(), last_count = ${count}, last_error = ${error ? (onlySlow ? `${error} — 다음 실행에서 같은 날짜부터 다시 받음(연속 ${streak}번)` : error) : warn} where code = ${code}`;
  if (error && (!onlySlow || alertSlow)) await logError('sales.collect', new Error(`${code}: ${onlySlow ? `공공데이터 서버가 응답하지 않음(시간 초과·연결 실패)이 ${streak}번 연속 — ` : ''}${error}`)).catch(() => {});
  return { code, count, error, ...(warn ? { warn } : {}) };
}

export async function collectSource(code: string, opt: { maxPages?: number; days?: number; fetchImpl?: typeof fetch } = {}) {
  // 청약홈 분양정보는 응답 모양·기간 조건이 달라 전용 수집기(세 종류·모집공고일 기준)
  if (code === '15098547') return (await import('./applyhome')).collectApplyhome({ days: opt.days, fetchImpl: opt.fetchImpl });
  const sql = db();
  const [s] = await sql<any[]>`select code, endpoint, params, field_map from data_sources where code = ${code}`;
  if (!s?.endpoint) return { code, count: 0, error: '수집 주소(endpoint)가 아직 없습니다' };
  const key = dataGoKey();
  if (!key) return { code, count: 0, error: 'DATA_GO_KR_SERVICE_KEY 없음' };
  const fm = { ...PICK, ...Object.fromEntries(Object.entries(s.field_map ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v : [String(v)]])) } as Record<string, string[]>;
  if (isMoisPermit(s.endpoint)) return collectMoisPermit(code, s.endpoint, key, fm, { ...(s.params ?? {}), ...opt });
  const { maxPages = 3, ...params } = { ...(s.params ?? {}), ...(opt.maxPages ? { maxPages: opt.maxPages } : {}) } as Record<string, any>;
  let count = 0; let error: string | null = null; let down = false;
  try {
    for (let page = 1; page <= Number(maxPages); page++) {
      const u = new URL(s.endpoint);
      u.searchParams.set('serviceKey', key); u.searchParams.set('pageNo', String(page)); u.searchParams.set('numOfRows', String(params.numOfRows ?? 100));
      if (!u.searchParams.has('type') && !params.noType) u.searchParams.set('type', 'json');
      for (const [k, v] of Object.entries(params)) if (!['numOfRows', 'noType'].includes(k)) u.searchParams.set(k, String(v));
      const r = await (opt.fetchImpl ?? fetch)(u, { signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = await r.text();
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
      if (items.length < Number(params.numOfRows ?? 100)) break;
    }
  } catch (e: any) { error = `${String(e?.message ?? e)}${e?.cause?.code ? ` ${e.cause.code}` : ''}`.slice(0, 500); down = sourceDown(e); }
  // 대표 12/30: 원천이 잠깐 안 받아 준 실패는 다음 날 차례에 다시 받음 → 3번 연속일 때만 운영자 알림(행안부 인허가와 같은 기준)
  const { streak, alert } = await sourceDownStreak(`sales_src_down:${code}`, down);
  await sql`update data_sources set last_run_at = now(), last_count = ${count}, last_error = ${error && down ? `${error} — 공공데이터 서버가 받지 않음, 다음 실행에서 다시 받음(연속 ${streak}번)`.slice(0, 600) : error} where code = ${code}`;
  if (error && (!down || alert)) await logError('sales.collect', new Error(`${code}: ${down ? `공공데이터 서버가 응답하지 않음(시간 초과·연결 실패)이 ${streak}번 연속 — ` : ''}${error}`)).catch(() => {});
  return { code, count, error };
}

/** 정기 실행(tick): 수집을 켠 원천 중 오늘(서울) 아직 안 돈 것 하나씩 — 짧은 실행 시간 안에 끝나게 */
export async function collectDue() {
  if (!process.env.DATA_GO_KR_SERVICE_KEY) return null;
  const [s] = await db()<{ code: string }[]>`select code from data_sources where collect and endpoint is not null
    and (last_run_at is null or (last_run_at at time zone 'Asia/Seoul')::date < (now() at time zone 'Asia/Seoul')::date)
    and extract(hour from now() at time zone 'Asia/Seoul') >= 6 order by last_run_at nulls first limit 1`;
  return s ? collectSource(s.code) : null;
}
