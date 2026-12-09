// #269(대표 12/09 '공공데이터 활용기간 임박하면 알림'): 공공데이터포털 활용신청 53건의 끝나는 날(데스크톱이 12/09 대표 계정 '활용신청 현황'에서 읽음 · 인증키는 안 읽음)
//  - 플랫폼 운영 › 영업 탭 표: 서비스·끝나는 날(손으로 고침 = 연장하면 갱신)·남은 날·쓰는 기능·최근 실패
//  - 끝나기 90·30·7일 전(지나면 '끝남' 한 번)에 플랫폼 운영자(슈퍼관리자)에게 앱 알림 + 메일 — 하루 한 번 tick, 같은 단계는 한 번만
//  - 실제 호출이 기간 만료·권한 오류(활용신청 필요: 20·30·31·32 등, 한도 넘김 22 는 빼고)로 실패하면 그날 바로 알림(서비스마다 하루 한 번)
//  날짜는 app_settings 'datago_terms'(고친 날짜), 보낸 기록은 'datago_term_alerts' — DB 칸을 새로 만들지 않음
import { db, type Sql } from '../db';
import { kstDay } from './dataGoUse';

export type DataGoTerm = { id: string; agency: string; name: string; count?: number; end: string | null; uses: string; paths?: string[] };
/** 기본값(12/09 대표 계정 기준). 끝나는 날이 목록에 안 보인 3건은 null — 화면에서 넣으면 알림 시작 */
export const DATAGO_TERMS: DataGoTerm[] = [
  { id: 'kasi_holiday', agency: '한국천문연구원', name: '특일 정보', end: '2028-04-26', uses: '공휴일(일정·마감일 계산)', paths: ['SpcdeInfoService'] },
  { id: 'molit_apt_basis', agency: '국토교통부', name: '공동주택 기본 정보제공 서비스', end: '2028-08-29', uses: '영업 › 공동주택 단지 정보', paths: ['AptBasisInfoService'] },
  { id: 'pps_scsbid', agency: '조달청', name: '나라장터 낙찰정보', end: '2028-10-13', uses: '영업 › 낙찰 결과 표', paths: ['ScsbidInfoService'] },
  { id: 'pps_prespec', agency: '조달청', name: '나라장터 사전규격정보', end: '2028-10-13', uses: '영업 › 사전규격', paths: ['HrcspSsstndrdInfoService'] },
  { id: 'pps_nuri', agency: '조달청', name: '누리장터 민간입찰공고', end: '2028-10-13', uses: '영업 › 입찰 수집(누리장터)', paths: ['PrvtBidNtceService'] },
  { id: 'onbid', agency: '한국자산관리공사', name: '온비드 공고목록', end: '2028-10-13', uses: '영업 › 입찰 수집(온비드)', paths: ['OnbidPbancListSrvc'] },
  { id: 'dapa_bid', agency: '방위사업청', name: '군수품 입찰공고', end: '2028-10-13', uses: '영업 › 입찰 수집(방위사업청)', paths: ['/1690000/BidPblancInfoService'] },
  { id: 'lh_prespec', agency: '한국토지주택공사', name: 'LH 사전규격공개', end: '2028-10-13', uses: '영업 › 사전규격(LH)', paths: ['OpenAdvcinfoReqList'] },
  { id: 'lh_bid', agency: '한국토지주택공사', name: 'LH 입찰공고', end: '2028-10-13', uses: '영업 › 입찰 수집(LH)', paths: ['OpenBidInfoList'] },
  { id: 'pps_contract', agency: '조달청', name: '나라장터 계약·조달요청·발주계획', count: 3, end: '2028-10-17', uses: '영업 › 계약·발주계획 참고', paths: ['CntrctInfoService', 'PrcrmntReqInfoService', 'OrderPlanSttusService'] },
  { id: 'mois_license', agency: '행정안전부', name: '인허가 조회', count: 16, end: '2028-10-17', uses: '영업 › 시설·업체 찾기(인허가)', paths: ['/1741000/'] },
  { id: 'molit_misc', agency: '국토교통부', name: '물류창고업등록·키스콘·건축물대장·공동주택 단지 목록', count: 4, end: '2028-10-17', uses: '영업 › 시설·단지 찾기', paths: ['AptListService', 'BldRgstService', 'Kiscon', 'LgstcsWrhsBsn'] },
  { id: 'health', agency: '국민건강보험공단·건강보험심사평가원', name: '병의원·요양기관 정보', count: 4, end: '2028-10-17', uses: '영업 › 시설 찾기(의료)' },
  { id: 'kicox', agency: '한국산업단지공단', name: '산업단지 정보', end: '2028-10-17', uses: '영업 › 시설 찾기(산업단지)' },
  { id: 'univ', agency: '한국대학교육협의회', name: '대학알리미', end: '2028-10-17', uses: '영업 › 시설 찾기(대학)' },
  { id: 'fsc_corp', agency: '금융위원회', name: '기업기본정보', end: '2028-10-17', uses: '영업 › 회사 정보' },
  { id: 'lh_sale', agency: '한국토지주택공사', name: 'LH 분양임대', end: '2028-10-17', uses: '영업 › 신규 단지' },
  { id: 'nps_biz', agency: '국민연금공단', name: '사업장 정보', end: '2028-10-17', uses: '영업 › 회사 규모' },
  { id: 'sbiz_store', agency: '소상공인시장진흥공단', name: '상가(상권)정보', end: '2028-10-17', uses: '영업 › 상가·업체 찾기' },
  { id: 'mss_support', agency: '중소벤처기업부', name: '지원사업 공고', end: '2028-10-23', uses: '지원사업(기업마당)', paths: ['pblancBsnsService'] },
  { id: 'tour_lodging', agency: '행정안전부', name: '관광숙박업', end: '2028-10-27', uses: '영업 › 시설 찾기(숙박)', paths: ['tourist_accommodations'] },
  { id: 'kapt_bid', agency: '국토교통부', name: '공동주택 입찰공고', end: '2028-10-27', uses: '영업 › 입찰 수집(공동주택)', paths: ['ApHusBidPblAncInfoOfferService'] },
  { id: 'kapt_result', agency: '국토교통부', name: '공동주택 입찰결과공지', end: '2028-10-27', uses: '영업 › 공동주택 낙찰 결과', paths: ['ApHusBidResultNoticeInfoOfferService'] },
  { id: 'pps_bid', agency: '조달청', name: '나라장터 입찰공고정보', end: '2028-11-03', uses: '영업 › 입찰 수집(나라장터) · 아침 메일', paths: ['BidPublicInfoService'] },
  { id: 'kra_bid', agency: '한국마사회', name: '전자입찰', end: '2028-11-13', uses: '영업 › 입찰 수집(마사회)', paths: ['/B551015/'] },
  { id: 'kwater_bid', agency: '한국수자원공사', name: '전자조달', end: '2028-11-13', uses: '영업 › 입찰 수집(수자원공사)', paths: ['/B500001/'] },
  { id: 'kstartup', agency: '창업진흥원', name: 'K-Startup 사업공고', end: '2028-11-24', uses: '지원사업(K-Startup)', paths: ['kisedKstartupService'] },
  { id: 'gov24', agency: '행정안전부', name: '공공서비스(혜택) 정보', end: null, uses: '지원사업(정부24 지원금)', paths: ['gov24'] },
  { id: 'applyhome', agency: '한국부동산원', name: '청약홈 분양정보', end: null, uses: '영업 › 신규 분양 단지', paths: ['ApplyhomeInfo'] },
  { id: 'nts_biz', agency: '국세청', name: '사업자등록 진위확인·상태조회', end: null, uses: '회사 가입·사업자 확인', paths: ['nts-businessman'] },
];
export const DATAGO_TERM_TOTAL = DATAGO_TERMS.reduce((n, t) => n + (t.count ?? 1), 0);
export const DATAGO_STAGES = [90, 30, 7] as const;

type Over = { ends: Record<string, string | null>; by?: string; at?: string };
type Alerts = { sent: Record<string, string>; fails: Record<string, { day: string; at: string; path: string; msg: string }> };
const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86400000;
export const daysLeft = (end: string, today = kstDay()) => Math.round(dayNum(end) - dayNum(today));

async function getVal<T>(sql: Sql, key: string, empty: T): Promise<T> {
  const [r] = await sql<{ value: T }[]>`select value from app_settings where key = ${key}`;
  return (r?.value as T) ?? empty;
}
const putVal = (sql: Sql, key: string, value: unknown) => sql`insert into app_settings (key, value) values (${key}, ${sql.json(value as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`;
// 알림 기록은 정기 실행(sent)과 수집 실패(fails)가 같은 줄을 동시에 고칠 수 있음 → 자기 칸만 바꿔 서로 덮어쓰지 않게
const putField = (sql: Sql, key: string, field: string, value: unknown) => sql`insert into app_settings (key, value) values (${key}, jsonb_build_object(${field}::text, ${sql.json(value as never)}::jsonb)) on conflict (key) do update set value = coalesce(app_settings.value, '{}'::jsonb) || jsonb_build_object(${field}::text, ${sql.json(value as never)}::jsonb), updated_at = now()`;

/** 표에 쓸 목록(고친 날짜 반영 · 남은 날 · 최근 실패) */
export async function dataGoTerms(sql: Sql = db()) {
  const [o, a] = await Promise.all([getVal<Over>(sql, 'datago_terms', { ends: {} }), getVal<Alerts>(sql, 'datago_term_alerts', { sent: {}, fails: {} })]);
  const today = kstDay();
  const rows = DATAGO_TERMS.map((t) => {
    const edited = Object.prototype.hasOwnProperty.call(o.ends ?? {}, t.id);
    const end = edited ? o.ends[t.id] ?? null : t.end;
    return { id: t.id, agency: t.agency, name: t.name, count: t.count ?? 1, uses: t.uses, end, defaultEnd: t.end, edited, left: end ? daysLeft(end, today) : null, lastFail: a.fails?.[t.id] ?? null };
  }).sort((x, y) => (x.left ?? 1e9) - (y.left ?? 1e9) || x.agency.localeCompare(y.agency));
  return { today, total: DATAGO_TERM_TOTAL, stages: DATAGO_STAGES, rows, editedAt: o.at ?? null };
}

export async function setDataGoTermEnd(id: string, end: string | null, by: string, sql: Sql = db()) {
  const o = await getVal<Over>(sql, 'datago_terms', { ends: {} });
  const t = DATAGO_TERMS.find((x) => x.id === id); if (!t) return false;
  const ends = { ...(o.ends ?? {}) };
  if (end === t.end) delete ends[id]; else ends[id] = end; // 기본값으로 되돌리면 고친 기록을 지움
  await putVal(sql, 'datago_terms', { ends, by, at: new Date().toISOString() });
  return true;
}

async function tell(sql: Sql, title: string, lines: string[], dedupeKey: string) {
  const { platformAdminIds, superAdmin } = await import('../superAdmin');
  const ids = await platformAdminIds(sql); if (!ids.length) return 0;
  const { notify } = await import('../notifications');
  await notify(sql, { userIds: ids, type: 'datago_expiry', title, body: lines.slice(0, 4).join('\n'), link: '/platform?tab=sales#datago-terms', actorId: null, dedupeKey }).catch(() => {});
  const { mailConfigured, sendMail, appUrl } = await import('../mail');
  if (!mailConfigured()) return ids.length;
  const people = (await sql<{ email: string }[]>`select email from users where id = any(${ids}::uuid[])`).filter((p) => superAdmin(p.email, true));
  const text = [...lines, '', `표에서 끝나는 날을 고칠 수 있습니다(연장했으면 새 날짜로): ${appUrl()}/platform?tab=sales#datago-terms`, '연장은 공공데이터포털 › 마이페이지 › 활용신청 현황에서 합니다.'].join('\n');
  for (const p of people) await sendMail(p.email, `[워크인] ${title}`, text).catch(() => {});
  return ids.length;
}

/** 하루 한 번(cron tick): 90·30·7일 전·끝남 — 서비스마다 아직 안 보낸 가장 급한 단계만, 여러 건은 한 통으로 */
export async function dataGoTermsTick(sql: Sql = db()) {
  const { today, rows } = await dataGoTerms(sql);
  const a = await getVal<Alerts>(sql, 'datago_term_alerts', { sent: {}, fails: {} });
  const sent = { ...(a.sent ?? {}) };
  const due: { row: (typeof rows)[number]; stage: string }[] = [];
  for (const r of rows) {
    if (!r.end || r.left == null) continue;
    const stage = r.left < 0 ? 'ended' : DATAGO_STAGES.filter((s) => r.left! <= s).sort((x, y) => x - y)[0]?.toString();
    if (!stage) continue;
    const key = `${r.id}:${r.end}:${stage}`; if (sent[key]) continue;
    // 더 급한 단계를 이미 보냈으면(예: 7일 보낸 뒤 30일) 건너뜀
    const order = ['90', '30', '7', 'ended']; if (order.slice(order.indexOf(stage) + 1).some((s) => sent[`${r.id}:${r.end}:${s}`])) continue;
    due.push({ row: r, stage }); sent[key] = new Date().toISOString();
  }
  if (!due.length) return { today, sent: 0 };
  const line = (d: (typeof due)[number]) => `- ${d.row.agency} ${d.row.name}${d.row.count > 1 ? ` ${d.row.count}종` : ''}: ${d.row.end} ${d.stage === 'ended' ? '끝남' : `(${d.row.left}일 남음)`} · 쓰는 곳 ${d.row.uses}`;
  const n = due.reduce((s, d) => s + d.row.count, 0);
  const ended = due.some((d) => d.stage === 'ended');
  const title = ended ? `공공데이터 활용기간 끝남·임박 ${n}건` : `공공데이터 활용기간 ${Math.min(...due.map((d) => d.row.left!))}일 남음 ${n}건`;
  // 같은 날 날짜를 고쳐 더 급한 단계가 되면 다시 알려야 함 → 보낼 단계들을 묶음 이름에 넣음(같은 단계 묶음만 한 번)
  await tell(sql, title, [`공공데이터포털 활용기간이 곧 끝나는 서비스가 있습니다(${today} 기준).`, ...due.map(line)], `datago:term:${today}:${due.map((d) => `${d.row.id}:${d.row.end}:${d.stage}`).join(',').slice(0, 300)}`);
  await putField(sql, 'datago_term_alerts', 'sent', sent);
  return { today, sent: due.length };
}

/** 이 서비스 주소가 어느 활용신청인지 — 더 좁은 쪽(관광숙박업)을 먼저 */
export const termOfPath = (path: string) => DATAGO_TERMS.find((t) => t.paths?.some((p) => path.includes(p) && !(p === '/1741000/' && path.includes('tourist_accommodations'))));

/** 기간 만료·권한 오류 실패를 바로 알림(서비스마다 하루 한 번) — dataGoUse.flushDataGoUse 가 부름 */
export async function dataGoAuthFails(fails: { path: string; msg: string }[], sql: Sql = db()) {
  if (!fails.length) return 0;
  const today = kstDay(); const a = await getVal<Alerts>(sql, 'datago_term_alerts', { sent: {}, fails: {} });
  const fl = { ...(a.fails ?? {}) }; const fresh: string[] = [];
  for (const f of fails) {
    const t = termOfPath(f.path); const id = t?.id ?? `path:${f.path.split('/').filter(Boolean).slice(0, 2).join('/')}`;
    const was = fl[id]; fl[id] = { day: today, at: new Date().toISOString(), path: f.path.slice(0, 120), msg: f.msg.slice(0, 160) };
    if (was?.day === today) continue;
    fresh.push(`- ${t ? `${t.agency} ${t.name}` : `알 수 없는 서비스(${f.path.slice(0, 60)})`}: ${f.msg.slice(0, 120)}${t ? ` · 쓰는 곳 ${t.uses}` : ''}`);
  }
  await putField(sql, 'datago_term_alerts', 'fails', fl);
  if (fresh.length) await tell(sql, `공공데이터 호출 실패(기간 만료·권한 오류) ${fresh.length}건`, ['공공데이터 호출이 기간 만료·권한 오류로 실패했습니다. 활용기간·활용신청 상태를 확인해 주세요.', ...fresh], `datago:fail:${today}:${fresh.length}:${Date.now() % 100000}`);
  return fresh.length;
}
