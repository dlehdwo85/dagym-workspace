// 나라장터·누리장터 입찰공고 + 사전규격 + 낙찰정보 — data.go.kr OpenAPI(DATA_GO_KR_SERVICE_KEY). 원본 g2b_bid_notices·g2b_prespec_awards 이식(10/21, 명세는 FEATURES 4장).
// 운영 참고: 서비스마다 활용신청이 필요하다. 'SERVICE ACCESS DENIED' 등은 '활용신청 필요'로 기록하고 다른 서비스는 계속 돈다.
import { db } from '../../db';
import { dataGoKey } from '../collect';
import { matchFit } from './procurement';
import { upsertNotices } from './store';
import { endpoints } from './endpoints';
import { SIDO_ALIASES } from './prospects';
import { fixG2bUrl, g2bBidUrl } from '../sourceLink';
import type { Collector, CollectorCtx, CollectorResult, SourceStat } from './types';

const T = () => process.env.SALES_COLLECT_TEST_BASE?.replace(/\/$/, '');
const API = () => (T() ? `${T()}/g2b` : 'https://apis.data.go.kr/1230000');
export const G2B_WORDS = ['피트니스', '헬스', '체력단련', '스포츠센터', '체육센터', '체육시설', '수영장', '골프', '커뮤니티', '주민공동', '위탁운영', '출입통제', '안면인식', '키오스크', '회원관리'];
/** 나라장터 입찰공고 4대상(용역·물품·공사·외자) — 공고명 검색(bidNtceNm) */
const BID_OPS = [['ad/BidPublicInfoService/getBidPblancListInfoServcPPSSrch', '용역'], ['ad/BidPublicInfoService/getBidPblancListInfoThngPPSSrch', '물품'], ['ad/BidPublicInfoService/getBidPblancListInfoCnstwkPPSSrch', '공사'], ['ad/BidPublicInfoService/getBidPblancListInfoFrgcptPPSSrch', '외자']] as const;
/** 누리장터는 확인된 주소가 없어 플랫폼 설정(endpoints)으로 — 전체 URL 을 op 자리에 넣는다 */
const nuriOps = async () => { const ep = await endpoints(); return [[ep.nuri_bid_servc, '용역'], [ep.nuri_bid_thng, '물품']] as const; };
// 372차 #995: 나라장터 '기타' 공고(업무 구분이 물품·용역·공사가 아닌 것 — 시설 관리위탁·운영자 모집, 연계 기관의 미분류 공고)도 받음.
// 이 조회가 실패해도 수집 실패로 세지 않고 요약에 한 줄(활용신청 범위 밖이면 그 안내)
const ETC_OPS = [['ad/BidPublicInfoService/getBidPblancListInfoEtcPPSSrch', '기타']] as const;
/** 372차 검색어 — 공공 시설 관리위탁·운영자 모집(G2B_WORDS 로는 '관리위탁 운영자'가 안 잡힘). 381차 #1008: 정기 수집에도 씀(용역·기타), '놀이터' 뺌(대표 "놀이터는 우리가 위탁하지 않음") */
export const PUB_WORDS = ['관리위탁', '위탁관리', '운영자 모집', '위탁운영자', '수탁자', '캠핑장', '야영장', '파크골프'];
const PUB_OPS_LIST = [...BID_OPS.filter(([, c]) => c === '용역'), ...ETC_OPS];
const PRESPEC_OPS = [['ao/HrcspSsstndrdInfoService/getPublicPrcureThngInfoServc', '용역'], ['ao/HrcspSsstndrdInfoService/getPublicPrcureThngInfoThng', '물품']] as const;
// 낙찰정보는 'as/' 접두(2026-10-21 실측: ao/ 는 '서비스 없음', as/ 는 키 오류 = 주소 존재)
const AWARD_OPS = [['as/ScsbidInfoService/getScsbidListSttusServcPPSSrch', '용역'], ['as/ScsbidInfoService/getScsbidListSttusThngPPSSrch', '물품']] as const;
const fmt = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d).replace(/-/g, '');
const kstHourNow = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', hour: 'numeric', hour12: false }).format(new Date())) % 24;
const str = (v: unknown) => { if (v == null) return null; const s = String(v).trim(); return s ? s : null; };
export type ApiErr = { denied: boolean; msg: string };
/** data.go.kr 표준 응답 → items[]. 결과코드가 성공이 아니면 throw(키·활용신청 오류 구분) */
/** 응답 통계(로컬 10/23 '누리장터 0건 — 진짜 0건인지 못 읽은 건지'): 호출 수·결과코드·totalCount 합·받은 줄 수·첫 줄 칸 이름(값은 안 씀) */
/** sent = 마지막에 보낸 주소(키는 ***) · head = 실패한 응답 앞 300자(키·메일·전화 가림) — 로컬 10/24 LH 오류 11 확인용 */
export type DataGoStats = { calls: number; codes: Record<string, number>; total: number; raw: number; keys?: string[]; sent?: string; head?: string; failed?: number; html?: number; htmlHead?: string };
/** 278차 #816: 웹페이지(HTML) 응답 — data.go.kr 가 점검·호출 한도 초과·차단 때 JSON 대신 주는 화면. 제목 + 본문 글자만(태그·스크립트 뺌) */
export const isHtml = (txt: string) => /^\s*(<!DOCTYPE\s+html|<html[\s>])/i.test(txt);
export const htmlText = (txt: string) => {
  const title = txt.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
  const text = txt.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
  return [title && `제목: ${title}`, text && `본문: ${text}`].filter(Boolean).join(' · ') || txt.replace(/\s+/g, ' ').slice(0, 200);
};
const unxml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
/** #522 XML 만 주는 원천(LH OpenBidInfoList·OpenAdvcinfoReqList = produces application/xml): <item> 마다 한 단계 칸만 읽음 */
export function xmlItems(txt: string): Record<string, string>[] {
  return [...txt.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/<([A-Za-z_][\w.-]*)>([\s\S]*?)<\/\1>/g)].map(([, k, v]) => [k, unxml(v).trim()])));
}
const noPii = (s: string) => s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '***@***').replace(/\b0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}\b/g, '***-****-****');
/** out: #1123 페이지 넘기기용 — 그 호출의 원천 전체 건수(totalCount). noTotal = 2쪽 이후(같은 전체 건수를 stats.total 에 또 더하지 않음) */
/** 데스크톱 12/09: 공공데이터 하루 호출 한도(기능마다 1,000회 · 개발계정)를 넘긴 응답 — returnReasonCode 22 · LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR. 실패가 아니라 '오늘 끝' */
export const isQuotaError = (e: unknown) => /LIMITED_NUMBER_OF_SERVICE_REQUESTS|^활용신청 필요: 22\b|^결과코드 22\b|^호출 한도 넘김/.test(e instanceof Error ? e.message : String(e ?? ''));
/** 기능(주소 끝 두 마디, 예: ScsbidInfoService/getOpengResultListInfoOpengCompt)별 부른 횟수·한도 넘김 — 이 서버에서 모았다가 dataGoUse.flushDataGoUse 가 DB 에 더함 */
const opUse = new Map<string, number>(); const opLimited = new Set<string>(); const opAuthFail = new Map<string, string>(); // #269 기간 만료·권한 오류(주소 경로 → 오류 글)
export const dataGoOp = (u: URL | string) => new URL(String(u)).pathname.split('/').filter(Boolean).slice(-2).join('/');
export function takeDataGoUse() { const r = { ops: Object.fromEntries(opUse), limited: [...opLimited], authFails: [...opAuthFail].map(([path, msg]) => ({ path, msg })) }; opUse.clear(); opLimited.clear(); opAuthFail.clear(); return r; }
export async function callDataGo(url: URL, fetchImpl: typeof fetch, key: string, timeoutMs = 12000, stats?: DataGoStats, accept = 'application/json', out?: { total?: number; noTotal?: boolean }): Promise<any[]> {
  const op = dataGoOp(url); opUse.set(op, (opUse.get(op) ?? 0) + 1);
  try { return await callDataGoOnce(url, fetchImpl, key, timeoutMs, stats, accept, out); } catch (e) { if (isQuotaError(e)) opLimited.add(op); else if (/^활용신청 필요/.test(e instanceof Error ? e.message : '')) opAuthFail.set(url.pathname, (e as Error).message); throw e; }
}
async function callDataGoOnce(url: URL, fetchImpl: typeof fetch, key: string, timeoutMs: number, stats?: DataGoStats, accept = 'application/json', out?: { total?: number; noTotal?: boolean }): Promise<any[]> {
  const mask = (s: string) => s.split(key).join('***').split(encodeURIComponent(key)).join('***');
  if (stats) stats.sent = mask(url.toString()).slice(0, 400);
  let res: Response; try { res = await fetchImpl(url.toString(), { headers: { Accept: accept }, signal: AbortSignal.timeout(timeoutMs) }); } catch (e) { const c = (e as any)?.cause; throw new Error(`요청 실패 (${[e instanceof Error ? e.name : 'Error', c?.code ?? c?.name].filter(Boolean).join(' · ')})`); } // 390차: 연결 끊김·시간 초과 코드(ECONNRESET 등)까지 — 주소(키)는 넣지 않음
  const txt = await res.text(); const safe = (s: string) => mask(s).slice(0, 160);
  if (stats) stats.head = noPii(mask(txt)).slice(0, 300); // 성공하면 아래에서 지움
  if (isHtml(txt)) { // 278차 #816(10/31 06·09시 나라장터 0건이 '성공'으로 남음): 웹페이지 응답 = 실패 — 앞 500자(글자만)를 오류 기록에
    const head = noPii(mask(htmlText(txt))).slice(0, 500);
    if (stats) { stats.html = (stats.html ?? 0) + 1; stats.htmlHead ??= head; }
    throw new Error(`웹페이지(HTML) 응답 (HTTP ${res.status}) — 원천 중단·호출 한도 초과·차단 가능: ${head.slice(0, 120)}`);
  }
  // data.go.kr 공통 오류(XML): returnReasonCode 20·21·22·30·31·32·33 = 활용신청·키·호출 제한 문제 → '활용신청 필요'(그 서비스는 이번 실행에서 건너뜀)
  let j: any = null; try { j = JSON.parse(txt); } catch { const code = txt.match(/<returnReasonCode>([^<]+)</)?.[1] ?? txt.match(/<resultCode>([^<]+)</)?.[1] ?? ''; const msg = txt.match(/<returnAuthMsg>([^<]+)</)?.[1] ?? txt.match(/<errMsg>([^<]+)</)?.[1] ?? txt.match(/<resultMsg>([^<]+)</)?.[1] ?? ''; const both = `${code} ${msg}`;
    if (/^(00|0|INFO-000)$/.test(code.trim())) { // #522 XML 정상 응답(JSON 을 안 주는 원천) → <item> 읽기
      const list = xmlItems(txt); const total = Number(txt.match(/<totalCount>(\d+)</)?.[1] ?? list.length) || 0;
      if (out) out.total = total;
      if (stats) { delete stats.head; stats.calls++; stats.codes[code.trim()] = (stats.codes[code.trim()] ?? 0) + 1; stats.total += out?.noTotal ? 0 : total; stats.raw += list.length; if (list[0] && !stats.keys) stats.keys = Object.keys(list[0]).slice(0, 60); }
      return list;
    }
    throw new Error(/^(20|21|22|30|31|32|33)\b/.test(code.trim()) || /DENIED|UNREGISTERED|NOT_REGISTERED|LIMITED|FORBIDDEN|EXPIRED/i.test(both) ? `활용신청 필요: ${safe(both.trim())}` : `응답 오류 (HTTP ${res.status}): ${safe(both.trim() || txt.slice(0, 80))}`); }
  // JSON 형식의 공통 오류(OpenAPI_ServiceResponse): NO_OPENAPI_SERVICE_ERROR(12) = 주소가 틀리거나 폐기된 서비스 → '주소 확인 필요'(그 서비스는 건너뜀)
  const cm = j?.OpenAPI_ServiceResponse?.cmmMsgHeader; if (cm) { const em = String(cm.errMsg ?? ''); const rc = String(cm.returnReasonCode ?? ''); if (/NO_OPENAPI_SERVICE|^12$/.test(em) || rc === '12') throw new Error(`주소 확인 필요: ${safe(em)} (해당 오픈API 서비스가 없거나 폐기됨 — 플랫폼 운영 › 영업 수집기 설정)`); if (/^(20|21|22|30|31|32|33)$/.test(rc) || /DENIED|UNREGISTERED|NOT_REGISTERED|LIMITED|FORBIDDEN|EXPIRED/i.test(em)) throw new Error(`활용신청 필요: ${safe(`${rc} ${em}`.trim())}`); throw new Error(`응답 오류 (HTTP ${res.status}): ${safe(`${rc} ${em}`.trim())}`); }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${safe(JSON.stringify(j).slice(0, 120))}`);
  const header = j?.response?.header ?? j?.header; const code = header?.resultCode != null ? String(header.resultCode) : null;
  if (code != null && !['00', '0', 'INFO-000'].includes(code)) throw new Error(/03|04|30|31|32|33/.test(code) ? `활용신청 필요: ${safe(String(header?.resultMsg ?? code))}` : `결과코드 ${code}: ${safe(String(header?.resultMsg ?? ''))}`);
  // #522 LH(OpenBidInfoList 등)는 body.items 없이 body.item 에 바로
  const b = j?.response?.body ?? j?.body ?? {}; const raw = b?.items?.item ?? b?.items ?? b?.item ?? []; const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  if (out) out.total = Number(b?.totalCount) || 0;
  if (stats) { delete stats.head; stats.calls++; stats.codes[code ?? '없음'] = (stats.codes[code ?? '없음'] ?? 0) + 1; stats.total += out?.noTotal ? 0 : Number(b?.totalCount) || 0; stats.raw += list.length; if (list[0] && typeof list[0] === 'object' && !stats.keys) stats.keys = Object.keys(list[0]).slice(0, 60); }
  return list;
}
// #261(로컬 12/09): 사전규격 API(HrcspSsstndrdInfoService) 첨부 칸은 specDocFileUrl1~5(공공데이터포털 명세 확인) — 입찰공고 칸(ntceSpecDocUrl·atchFileUrl)만 봐서 사전규격 첨부가 0개였음
const attachments = (it: any) => { const out: string[] = []; for (let i = 1; i <= 10; i++) for (const u of [str(it[`ntceSpecDocUrl${i}`] ?? it[`atchFileUrl${i}`]), str(it[`specDocFileUrl${i}`])]) if (u && /^https?:\/\//.test(u) && !out.includes(u)) out.push(u); return out; };
export function g2bPayload(it: any, sourceType: 'g2b_bid' | 'nuri_bid', cat: string): Record<string, unknown> | null {
  const no = str(it.bidNtceNo), ord = str(it.bidNtceOrd) ?? '00', title = str(it.bidNtceNm); if (!no || !title) return null;
  // #543 API 가 주는 상세 주소도 옛 형식(ep/invitation/publish/bidInfoDtl.do, 차세대 나라장터에서 '찾을 수 없음') → 새 형식으로
  const url = fixG2bUrl(str(it.bidNtceDtlUrl) ?? str(it.bidNtceUrl)) ?? g2bBidUrl(no, ord);
  // 259차(로컬 10/29 10:10 g2b=dates 'R26BK01797447-000' = 직찰·협상에 의한 계약 → bidClseDt 없음): 입찰 마감이 없으면 공동수급협정 마감을 임시 마감으로('입찰 마감 아님 · 공고문 확인' 표시) —
  // 참가자격 읽기가 공고문에서 제안서·입찰서 제출 마감을 찾으면 그것으로 바꿈(deadline_src 'doc'). 입찰 마감이 있는 공고는 칸을 더하지 않음(이미 저장된 줄이 '고침'으로 안 셈)
  const close = str(it.bidClseDt), agree = str(it.cmmnSpldmdAgrmntClseDt);
  return { source_type: sourceType, source_external_id: `${no}-${ord}`, source_url: url, title, issuer: str(it.ntceInsttNm), demand_agency: str(it.dminsttNm), region: str(it.prtcptLmtRgnNm) ?? str(it.rgnNm) ?? null, region_restriction: str(it.prtcptLmtRgnNm),
    posted_date: str(it.bidNtceDt)?.slice(0, 10), deadline_at: close ?? agree, ...(close ? {} : { deadline_src: agree ? 'agreement' : null, agreement_close_at: agree }), opening_at: str(it.opengDt), participation_deadline_at: str(it.bidBeginDt) ? null : str(it.rbidPrtcptLmtRgstClseDt ?? it.prtcptLmtRgstClseDt),
    estimated_amount: str(it.presmptPrce), budget_amount: str(it.asignBdgtAmt), contract_method: str(it.cntrctCnclsMthdNm), award_method: str(it.sucsfbidMthdNm), notice_state: str(it.ntceKindNm), bid_category: cat, notice_type: cat === '공사' ? '공사' : undefined,
    industry_code: str(it.indstrytyLmtNm) ?? str(it.indstrytyNm), task_scope: str(it.bidNtceDtlCntnts ?? it.ntceSpecFileNm1), attachment_urls: attachments(it), notice_file_url: str(it.ntceSpecDocUrl1),
    site_briefing_at: str(it.dcmtgOprtnDt), site_briefing_place: str(it.dcmtgOprtnPlce), prespec_no: str(it.bfSpecRgstNo) }; // #510 메일 3행 '현장설명' · #228 사전규격 등록번호(있으면 사전규격 카드와 이음)
}
/** 누리장터(PrvtBidNtceService getPrvtBidPblancListInfo*PPSSrch) — 나라장터와 칸 이름이 다름(로컬 10/23 운영 응답: ntceNm·nticeDt…, 명세 = 공공데이터포털 '조달청_누리장터 민간입찰공고서비스').
 * 담당자 이름·전화·메일(ofclNm·ofclTelNo·ofclEmail)은 개인정보 → 나라장터 공고(담당자 칸 안 읽음)와 같게 저장하지 않음. 아파트 관리사무소 전화는 K-apt 와 같게 office_phone */
const SIDO_SHORT = new Set(Object.values(SIDO_ALIASES));
const sidoOf = (addr: string | null) => { const w = addr?.trim().split(/\s+/)[0] ?? ''; return SIDO_ALIASES[w] ?? (SIDO_SHORT.has(w) ? w : null); };
const ymd19 = (v: unknown) => str(v)?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? str(v)?.match(/^(\d{4})(\d{2})(\d{2})/)?.slice(1).join('-') ?? null;
export function nuriPayload(it: any, cat: string): Record<string, unknown> | null {
  const no = str(it.bidNtceNo), ord = str(it.bidNtceOrd) ?? '00', title = str(it.ntceNm) ?? str(it.bidNtceNm); if (!no || !title) return null;
  const docs = attachments(it); const kind = str(it.bidNtceClsfc); const apt = str(it.aptHsmpNm); const addr = str(it.aptCeoAdrs);
  const list = (v: unknown) => (typeof v === 'string' ? str(v) : null);
  return { source_type: 'nuri_bid', source_external_id: `${no}-${ord}`, source_url: docs[0] ?? 'https://nuri.g2b.go.kr/', title, issuer: str(it.ntceInsttNm) ?? apt, facility_name: apt,
    region: sidoOf(addr), region_restriction: str(it.rgnLmtDivNm), posted_date: ymd19(it.nticeDt) ?? ymd19(it.rgstDt), deadline_at: str(it.bidClseDt), opening_at: str(it.opengDt),
    estimated_amount: str(it.refAmtOpenYn) === 'N' ? null : str(it.refAmt), budget_amount: str(it.asignBdgtAmt), contract_method: str(it.cntrctMthdNm), bid_system: str(it.bidMethdNm), award_method: str(it.sucsfbidMthdNm),
    notice_state: str(it.ntceDivNm), bid_category: kind && kind !== '기타' ? kind : cat, notice_type: (kind ?? cat) === '공사' ? '공사' : undefined, task_scope: list(it.servcDtlList) ?? list(it.prdctDtlList),
    office_phone: str(it.aptMngOfficeTelNo), office_address: addr, household_count: str(it.aptHshldNum), attachment_urls: docs, notice_file_url: docs[0] ?? null };
}
function windowParams(days: number) { const end = new Date(); const start = new Date(end.getTime() - days * 864e5); return { inqryDiv: '1', inqryBgnDt: `${fmt(start)}0000`, inqryEndDt: `${fmt(end)}2359` }; }
/**
 * #1123(로컬 11/22 — 사전규격이 사흘 늦게·못 잡힘): 예전엔 검색마다 첫 쪽 100건만 받고 뒤는 버렸다(사전규격은 검색어 없이 최근 n일 전체라 하루 100건 넘으면 누락).
 * 첫 쪽의 원천 전체 건수(totalCount)를 보고 maxPages 쪽까지 이어 받음(시간 예산 안 — 모자라면 못 받은 쪽 수를 셈).
 * pages = { missed: 시간이 모자라 못 받은 쪽, capped: maxPages 를 넘어 안 받은 쪽 }
 */
export type PageTask = [op: string, cat: string, word: string, page: number];
async function searchAll(ops: readonly (readonly [string, string])[], words: string[], days: number, map: (it: any, cat: string) => Record<string, unknown> | null, ctx: CollectorCtx, key: string, extra: Record<string, string> = {}, maxPages = 10, seed?: PageTask[]) {
  const items: Record<string, unknown>[] = []; const errors: string[] = []; const denied = new Set<string>(); const seen = new Set<string>(); const started = ctx.now(); const left = () => ctx.deadlineMs - (ctx.now() - started); const stats: DataGoStats = { calls: 0, codes: {}, total: 0, raw: 0 };
  // #1123 보완(로컬 11/23): seed = 지난 실행에서 못 받은 쪽만(같은 조회 기간 extra 로) — 그 쪽부터 이어 받기
  const tasks: PageTask[] = seed ? seed.map((x) => [...x] as PageTask) : []; if (!seed) for (const [op, cat] of ops) for (const w of words) tasks.push([op, cat, w, 1]);
  const pages = { missed: 0, capped: 0 }; const rest: PageTask[] = []; // rest = 시간이 모자라 못 받은 쪽·쪽 상한을 넘은 쪽·잠깐 실패한 2쪽 이후(다음 실행이 이어 받음)
  const win = { ...windowParams(days), ...extra };
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (next < tasks.length) { const task = tasks[next++]; const [op, cat, w, page] = task; if (denied.has(op)) continue; if (left() < 6000) { pages.missed++; rest.push(task); continue; }
    const u = new URL(/^https?:\/\//.test(op) ? op : `${API()}/${op}`); u.searchParams.set('serviceKey', key); u.searchParams.set('numOfRows', '100'); u.searchParams.set('pageNo', String(page)); u.searchParams.set('type', 'json'); for (const [k, v] of Object.entries(win)) u.searchParams.set(k, v); if (w) u.searchParams.set('bidNtceNm', w);
    const out: { total?: number; noTotal?: boolean } = { noTotal: page > 1 };
    try {
      for (const it of await callDataGo(u, ctx.fetchImpl, key, Math.min(12000, left() - 2000), stats, undefined, out)) { const p = map(it, cat); if (!p) continue; const k = `${p.source_type}|${p.source_external_id}`; if (seen.has(k)) continue; seen.add(k); items.push(p); }
      if (page === 1 && (out.total ?? 0) > 100) { const all = Math.ceil(out.total! / 100); const upto = Math.min(all, maxPages); for (let pg = 2; pg <= upto; pg++) tasks.push([op, cat, w, pg]); pages.capped += all - upto; for (let pg = upto + 1; pg <= all; pg++) rest.push([op, cat, w, pg]); } // #1123(로컬 11/23 14일 다시 받기 '못 받은 쪽 8'·이어 받기 없음): 상한(maxPages)을 넘은 쪽도 기억해 다음 실행이 이어 받음
    }
    catch (e) { const m = e instanceof Error ? e.message : String(e); stats.failed = (stats.failed ?? 0) + 1; if (page > 1 && !/활용신청 필요|주소 확인 필요/.test(m)) rest.push(task); if (/활용신청 필요|주소 확인 필요/.test(m)) { denied.add(op); errors.push(`${cat}(${op.split('/').slice(-1)[0]}): ${m}`); /* 서비스 단위 오류 — 같은 op 의 남은 검색어는 건너뜀 */ } else if (errors.length < 12) errors.push(`${cat} '${w}'${page > 1 ? ` ${page}쪽` : ''}: ${m}`); } } }));
  if (stats.htmlHead) errors.push(`웹페이지(HTML) 응답 ${stats.html}회 — 앞 500자: ${stats.htmlHead}`);
  return { items, errors, denied: [...denied], stats, failed: stats.failed ?? 0, pages, rest, win };
}
/**
 * #1123 보완(로컬 11/23 '14일 다시 받기에서 7쪽을 못 받음 — 45초 예산'): 못 받은 쪽을 조회 기간과 함께 기억해(app_settings) 다음 실행이 그 쪽부터 이어 받음.
 * 원천 순서가 새 공고로 밀릴 수 있어 끝 쪽 다음 한 쪽을 더 받음(겹치는 줄은 같은 번호라 한 줄). 사흘 지난 기억은 버림 · 묶음 3개·쪽 120개까지
 */
const RESUME_KEY = 'g2b_prespec_resume';
type ResumeGroup = { win: Record<string, string>; tasks: PageTask[]; at: string };
async function loadResume(): Promise<ResumeGroup[]> {
  const [r] = await db()<{ value: { groups?: ResumeGroup[] } }[]>`select value from app_settings where key = ${RESUME_KEY}`.catch(() => [] as never[]);
  return (r?.value?.groups ?? []).filter((g) => g?.tasks?.length && Date.parse(g.at) > Date.now() - 3 * 864e5);
}
function resumeGroup(r: { rest: PageTask[]; win: Record<string, string> }): ResumeGroup | null {
  if (!r.rest.length) return null;
  const tasks = [...r.rest]; const maxOf = new Map<string, PageTask>();
  for (const t of r.rest) { const k = `${t[0]}|${t[2]}`; if (!maxOf.has(k) || maxOf.get(k)![3] < t[3]) maxOf.set(k, t); }
  for (const t of maxOf.values()) if (t[3] > 1) tasks.push([t[0], t[1], t[2], t[3] + 1]); // 밀린 끝 쪽 대비
  return { win: r.win, tasks, at: new Date().toISOString() };
}
async function saveResume(groups: (ResumeGroup | null)[]) {
  let room = 120; const keep = groups.filter((g): g is ResumeGroup => !!g).slice(0, 3).map((g) => { const tasks = g.tasks.slice(0, Math.max(0, room)); room -= tasks.length; return { ...g, tasks }; }).filter((g) => g.tasks.length);
  await db()`insert into app_settings (key, value) values (${RESUME_KEY}, ${db().json({ groups: keep } as never)}) on conflict (key) do update set value = excluded.value, updated_at = now()`.catch(() => {});
  return keep.reduce((n, g) => n + g.tasks.length, 0);
}
/** #1123 요약: '원천 전체 N건 중 M건 받음(못 받은 쪽 k)' — 덜 받았으면 경고 글(빈 글이면 다 받음) */
export const coverage = (r: { stats: DataGoStats; pages: { missed: number; capped: number } }) => {
  const short = r.pages.missed + r.pages.capped;
  return { line: `원천 전체 ${r.stats.total}건 중 ${r.stats.raw}건 받음${short ? `(못 받은 쪽 ${short})` : ''}`, short: short > 0 || r.stats.raw < r.stats.total };
};
/** 278차 #816: 원천 하나의 성공 여부 — 검색이 하나도 성공 못 했고 실패가 있으면 실패(그 원천만 따로 알림·재시도) */
const srcStat = (label: string, r: { stats: DataGoStats; failed: number; items: unknown[]; errors: string[] }): SourceStat => {
  const ok = !(r.stats.calls === 0 && r.failed > 0);
  return { label, ok, calls: r.stats.calls, received: r.stats.raw, kept: r.items.length, total: r.stats.total, ...(ok ? {} : { error: r.errors[0]?.slice(0, 300), sent: r.stats.sent, head: r.stats.htmlHead ?? r.stats.head }) };
};
/** 279차: 원천 점검 안내 웹페이지 — { until: 'YYYY-MM-DD HH:MM' | null } (안내 글의 '…~ 2026-11-01 24:00' 끝 시각) */
export function maintOf(head: string | undefined): { until: string | null } | null {
  if (!head || !/점검/.test(head)) return null;
  const m = [...head.matchAll(/(\d{4})[-.년]\s*(\d{1,2})[-.월]\s*(\d{1,2})일?\.?\s*(?:\([^)]*\)\s*)?(\d{1,2}):(\d{2})/g)];
  const last = m.length >= 2 ? m[m.length - 1] : null;
  return { until: last ? `${last[1]}-${last[2].padStart(2, '0')}-${last[3].padStart(2, '0')} ${last[4].padStart(2, '0')}:${last[5]}` : null };
}
/** 다시 해 볼 만한 실패(웹페이지 응답·요청 실패·시간 초과) — 활용신청·주소 오류는 다시 해도 같으니 빼고 */
const retryable = (r: { stats: DataGoStats; failed: number; denied: string[] }) => r.stats.calls === 0 && r.failed > r.denied.length;
/** 요약 한 줄: '검색 30회 · 응답 00 · 전체 0건' — 받은 줄이 있는데 하나도 못 읽었으면 첫 줄 칸 이름(형식 확인용) */
const statLine = (s: DataGoStats, read: number) => !s.calls ? '응답 없음' : `검색 ${s.calls}회 · 응답 ${Object.entries(s.codes).map(([c, n]) => (Object.keys(s.codes).length > 1 ? `${c}×${n}` : c)).join('·')} · 전체 ${s.total}건` + (s.raw && !read ? ` · 받은 ${s.raw}줄을 못 읽음(칸: ${(s.keys ?? []).slice(0, 15).join(',')})` : '');
async function write(items: Record<string, unknown>[], errors: string[], opt: { mergeScope?: 'all' | 'award' } = {}) { if (!items.length) return { inserted: 0, updated: 0, unchanged: 0, errors: 0, invalid: 0 }; const r = await upsertNotices(items, opt); if (r.errorLog) errors.push(r.errorLog); return r; }
/**
 * #743 1단계(대표 결정 15-38 '파일 열기 전에 참가자격'): 나라장터 공고의 면허(업종) 제한·참가 가능 지역 — 목록 응답에 없거나 일부만 있어 관련 공고(마감 전)마다
 * 입찰공고정보서비스 면허제한·참가가능지역 조회를 공고번호로 한 번씩 묻는다(한 번 읽으면 limits_read_at — 다시 안 묻고 목록 값으로 덮지 않음, 한 번에 30건).
 * 응답 칸 이름이 명세와 다르면 요약에 받은 칸 이름을 남긴다(운영 키로만 확인 가능)
 */
const LIMIT_OPS = { license: 'ad/BidPublicInfoService/getBidPblancListInfoLicenseLimit', region: 'ad/BidPublicInfoService/getBidPblancListInfoPrtcptPsblRgn' } as const;
export async function readG2bLimits(items: Record<string, unknown>[], ctx: CollectorCtx, key: string, errors: string[], max = 30) {
  const started = ctx.now(); const left = () => ctx.deadlineMs - (ctx.now() - started); const out = { read: 0, found: 0, keys: [] as string[], diag: '' };
  const open = items.filter((p) => p.source_type === 'g2b_bid' && matchFit(String(p.title), String(p.bid_category ?? '')).fit && (!p.deadline_at || !(Date.parse(String(p.deadline_at)) < Date.now())));
  if (!open.length) return out;
  const exts = open.map((p) => String(p.source_external_id));
  const done = new Set((await db()<{ ext: string }[]>`select row->>'source_external_id' as ext from sales_src_rows where scope = 'global' and tbl = 'procurement_notices' and row->>'source_type' = 'g2b_bid'
    and row->>'source_external_id' = any(${exts}::text[]) and coalesce(row->>'limits_read_at', '') <> ''`).map((r) => r.ext)); // 245차: 저장 줄엔 limits_read_at 칸이 늘 있음(빈 값) — 값이 있어야 읽은 것
  for (const p of open) if (done.has(String(p.source_external_id))) delete p.region_restriction; // 읽은 값을 목록의 짧은 값으로 덮지 않음
  const pick = (x: any, names: string[], re: RegExp) => { for (const n of names) { const v = str(x?.[n]); if (v) return v; } const k = Object.keys(x ?? {}).find((k) => re.test(k)); return k ? str(x[k]) : null; };
  for (const p of open.filter((x) => !done.has(String(x.source_external_id))).slice(0, max)) {
    if (left() < 8000) break;
    const [no, ord] = String(p.source_external_id).split('-');
    const ask = (op: string) => { const u = new URL(`${API()}/${op}`); for (const [k, v] of Object.entries({ serviceKey: key, numOfRows: '50', pageNo: '1', type: 'json', inqryDiv: '2', bidNtceNo: no })) u.searchParams.set(k, v);
      const st: DataGoStats = { calls: 0, codes: {}, total: 0, raw: 0 }; return callDataGo(u, ctx.fetchImpl, key, Math.min(8000, left() - 2000), st).then((list) => { if (st.keys && !out.keys.length && list.length) out.keys = st.keys.slice(0, 12);
        // 243차(로컬 20:28 '참가 제한 조회 5건(값 0)·오류 줄 없음'): 빈 응답이면 첫 건의 결과 코드·전체 건수·받은 줄·응답 앞부분(키는 가림)을 남김
        if (!list.length && !out.diag) out.diag = `${op.replace('getBidPblancListInfo', '')} ${no}: 코드 ${JSON.stringify(st.codes)} · 전체 ${st.total} · 받은 줄 ${st.raw}${st.head ? ` · 앞부분 ${st.head.split(key).join('***').replace(/\s+/g, ' ').slice(0, 160)}` : ''}`;
        return list; }); };
    try {
      const [lic, rgn] = await Promise.all([ask(LIMIT_OPS.license), ask(LIMIT_OPS.region)]);
      const same = (x: any) => !str(x?.bidNtceOrd) || str(x.bidNtceOrd) === ord;
      const licenses = [...new Set(lic.filter(same).flatMap((x) => [pick(x, ['lcnsLmtNm'], /lcns.*Nm$/i), pick(x, ['permsnIndstrytyList'], /indstryty.*List$/i)]).filter((v): v is string => !!v))];
      const regions = [...new Set(rgn.filter(same).map((x) => pick(x, ['prtcptPsblRgnNm'], /rgn.*nm$/i)).filter((v): v is string => !!v))];
      if (licenses.length) p.license_limit = licenses.join(' / ').slice(0, 300);
      if (regions.length) p.region_restriction = regions.join(' · ').slice(0, 200);
      if (licenses.length || regions.length) out.found++;
      p.limits_read_at = new Date().toISOString(); out.read++;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (errors.length < 15) errors.push(`제한 조회 ${p.source_external_id}: ${m}`);
      if (/활용신청 필요|주소 확인 필요/.test(m)) break; // 서비스 단위 오류 — 나머지 공고도 같음
    }
  }
  return out;
}
/** 245차(로컬 20:55 '값 0 이던 공고를 한 번 더 — 저장 안 하는 진단'): 플랫폼 운영 공고 조회 g2b=1 — 공고번호(없으면 이미 물었는데 값이 없는 최근 3건)를
 *  면허제한·참가가능지역 두 조회에 세 가지 방법(공고번호 / 공고번호+차수 / 게시일 하루 기간)으로 물어 결과 코드·전체·받은 줄·같은 공고 줄·칸 이름·첫 줄 값·응답 앞부분(키·메일·전화 가림)만 돌려줌 */
export async function probeG2bLimits(no: string | null) {
  const key = dataGoKey(); const at = new Date().toISOString();
  if (!key) return { at, error: 'DATA_GO_KR_SERVICE_KEY 미설정' };
  const rows = no ? await db()<{ ext: string; posted: string | null }[]>`select row->>'source_external_id' as ext, row->>'posted_date' as posted from sales_src_rows where scope = 'global' and tbl = 'procurement_notices'
      and row->>'source_type' = 'g2b_bid' and (row->>'source_external_id' = ${no} or split_part(row->>'source_external_id', '-', 1) = ${no}) limit 1`
    : await db()<{ ext: string; posted: string | null }[]>`select row->>'source_external_id' as ext, row->>'posted_date' as posted from sales_src_rows where scope = 'global' and tbl = 'procurement_notices'
      and row->>'source_type' = 'g2b_bid' and coalesce(row->>'limits_read_at', '') <> '' and coalesce(row->>'license_limit', '') = '' and coalesce(row->>'region_restriction', '') = '' order by row->>'limits_read_at' desc limit 3`;
  const targets = rows.length ? rows : no ? [{ ext: no, posted: null }] : [];
  const mask = (t: string) => noPii(t.split(key).join('***').split(encodeURIComponent(key)).join('***')).replace(/\s+/g, ' ');
  const notices = [];
  for (const t of targets) {
    const [bno, ord] = t.ext.split('-'); const day = t.posted?.match(/^\d{4}-\d{2}-\d{2}/)?.[0]?.replace(/-/g, '');
    const ways: [string, Record<string, string>][] = [['공고번호', { inqryDiv: '2', bidNtceNo: bno }], ...(ord ? [['공고번호+차수', { inqryDiv: '2', bidNtceNo: bno, bidNtceOrd: ord }] as [string, Record<string, string>]] : []),
      ...(day ? [['게시일 기간', { inqryDiv: '1', inqryBgnDt: `${day}0000`, inqryEndDt: `${day}2359` }] as [string, Record<string, string>]] : [])];
    const tries = await Promise.all(Object.entries(LIMIT_OPS).flatMap(([kind, op]) => ways.map(async ([how, q]) => {
      const u = new URL(`${API()}/${op}`); for (const [k, v] of Object.entries({ serviceKey: key, numOfRows: '100', pageNo: '1', type: 'json', ...q })) u.searchParams.set(k, v);
      let head = ''; const f: typeof fetch = async (i, init) => { const r = await fetch(i, init); head = (await r.clone().text()).slice(0, 2000); return r; };
      const st: DataGoStats = { calls: 0, codes: {}, total: 0, raw: 0 };
      try {
        const list = await callDataGo(u, f, key, 8000, st); const mine = list.filter((x) => str(x?.bidNtceNo) === bno);
        return { kind, how, codes: st.codes, total: st.total, raw: st.raw, same: mine.length, keys: st.keys?.slice(0, 20) ?? [], first: mine[0] ? mask(JSON.stringify(mine[0])).slice(0, 300) : null, head: mask(head).slice(0, 300) };
      } catch (e) { return { kind, how, error: mask(e instanceof Error ? e.message : String(e)).slice(0, 200), head: mask(head).slice(0, 300) }; }
    })));
    notices.push({ no: t.ext, posted: t.posted, tries });
  }
  return { at, picked: no ? 'given' : 'read-but-empty', notices };
}
/** 258차(로컬 10/29 09:20 'R26BK01797447-000 나라장터 입찰인데 마감일이 빔'): 플랫폼 운영 공고 조회 g2b=dates — 공고번호로 입찰공고정보서비스 4대상을
 *  공고번호 조회(기본 서비스)·게시일 하루 기간(수집과 같은 PPSSrch)으로 물어 같은 공고 줄의 날짜 칸(…Dt·…Dtm)과 계약·입찰 방식만 돌려줌(저장 안 함, 담당자·전화·메일 칸은 안 돌려줌) — 마감이 다른 칸 이름에 있는지 확인용 */
export async function probeG2bDates(no: string) {
  const key = dataGoKey(); const at = new Date().toISOString();
  if (!key) return { at, error: 'DATA_GO_KR_SERVICE_KEY 미설정' };
  const [bno, ord] = no.split('-');
  const [row] = await db()<{ posted: string | null }[]>`select row->>'posted_date' as posted from sales_src_rows where scope = 'global' and tbl = 'procurement_notices'
    and row->>'source_type' = 'g2b_bid' and (row->>'source_external_id' = ${no} or split_part(row->>'source_external_id', '-', 1) = ${bno}) limit 1`;
  const day = row?.posted?.match(/^\d{4}-\d{2}-\d{2}/)?.[0]?.replace(/-/g, '');
  const mask = (t: string) => noPii(t.split(key).join('***').split(encodeURIComponent(key)).join('***')).replace(/\s+/g, ' ');
  const ways = BID_OPS.flatMap(([op, cat]) => [[cat, '공고번호', op.replace(/PPSSrch$/, ''), { inqryDiv: '2', bidNtceNo: bno }] as const,
    ...(day ? [[cat, '게시일 기간', op, { inqryDiv: '1', inqryBgnDt: `${day}0000`, inqryEndDt: `${day}2359` }] as const] : [])]);
  const tries = await Promise.all(ways.map(async ([cat, how, op, q]) => {
    const u = new URL(`${API()}/${op}`); for (const [k, v] of Object.entries({ serviceKey: key, numOfRows: '100', pageNo: '1', type: 'json', ...q })) u.searchParams.set(k, v);
    const st: DataGoStats = { calls: 0, codes: {}, total: 0, raw: 0 };
    try {
      const list = await callDataGo(u, fetch, key, 8000, st);
      const mine = list.filter((x) => str(x?.bidNtceNo) === bno && (!ord || !str(x?.bidNtceOrd) || str(x.bidNtceOrd) === ord)); const it = mine[0];
      if (!it) return { cat, how, codes: st.codes, total: st.total, same: 0 };
      const dates = Object.fromEntries(Object.entries(it).filter(([k, v]) => /(Dt|Dtm|Date|Tm)$/.test(k) && str(v)).map(([k, v]) => [k, String(v)]));
      return { cat, how, codes: st.codes, total: st.total, same: mine.length, bidClseDt: str(it.bidClseDt), dates,
        method: { bidMethdNm: str(it.bidMethdNm), cntrctCnclsMthdNm: str(it.cntrctCnclsMthdNm), ntceKindNm: str(it.ntceKindNm), sucsfbidMthdNm: str(it.sucsfbidMthdNm) } };
    } catch (e) { return { cat, how, error: mask(e instanceof Error ? e.message : String(e)).slice(0, 200) }; }
  }));
  return { at, no, posted: row?.posted ?? null, found: tries.filter((t) => 'same' in t && (t.same ?? 0) > 0), notFound: tries.filter((t) => !('same' in t) || !t.same).map((t) => `${t.cat}·${t.how}: ${'error' in t ? t.error : `코드 ${JSON.stringify(t.codes)} 전체 ${t.total}`}`) };
}
/** 259차(로컬 10/29 10:10 '같은 꼴(협상·제안 공고)이 더 있는지'): 플랫폼 공고 조회 g2b=nodl — 최근 60일 나라장터 관련 공고 중 API 입찰 마감이 없는 줄(마감 칸 빔·임시·공고문) 수와 앞 30건 */
export async function g2bNoDeadline() {
  const since = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const rows = await db()<{ ext: string; title: string | null; posted: string | null; src: string | null; dl: string | null; method: string | null; award: string | null }[]>`select row->>'source_external_id' as ext, row->>'title' as title,
      row->>'posted_date' as posted, row->>'deadline_src' as src, row->>'deadline_at' as dl, row->>'contract_method' as method, row->>'award_method' as award from sales_src_rows
    where scope = 'global' and tbl = 'procurement_notices' and not gone and row->>'source_type' in ('g2b_bid', 'nuri_bid') and coalesce(row->>'related', 'false') = 'true'
      and coalesce(row->>'posted_date', '') >= ${since} and (coalesce(row->>'deadline_at', '') = '' or coalesce(row->>'deadline_src', '') <> '')
    order by row->>'posted_date' desc limit 200`;
  const by = (k: string | null) => rows.filter((r) => (r.src ?? '') === (k ?? '')).length;
  return { since, count: rows.length, empty: by(null), agreement: by('agreement'), doc: by('doc'), items: rows.slice(0, 30) };
}
const noKey = (label: string): CollectorResult => ({ inserted: 0, updated: 0, unchanged: 0, errors: 0, summary: `${label}: DATA_GO_KR_SERVICE_KEY 미설정 — 건너뜀`, providerMode: 'api' });

export const g2bBidNotices: Collector = {
  slug: 'g2b_bid_notices', label: '나라장터·누리장터 입찰공고', hourKst: 6, againKst: [10, 14, 18], source: 'apis.data.go.kr/1230000 BidPublicInfoService(4대상) + PrvtBidNtceService(누리장터) — 검색어 15개 × 06시 최근 14일, 10·14·18시 최근 3일 + 입찰을 켠 다른 회사 검색어(한 번 최대 8개, 나라장터 4대상)', needs: ['DATA_GO_KR_SERVICE_KEY'],
  async run(ctx: CollectorCtx): Promise<CollectorResult> {
    const key = dataGoKey(); if (!key) return noKey('나라장터');
    // #476 c: 06시는 최근 14일 전체, 낮 수집(10·14·18시·그 뒤 [지금 수집])은 최근 3일 — 낮에 올라온 공고를 그날 잡는다
    const days = ctx.params?.full === true || kstHourNow() < 10 ? 14 : 3; // 278차 #816: 실패 뒤 30분 재시도·[14일 다시 받기]도 full
    const a = await searchAll(BID_OPS, G2B_WORDS, days, (it, cat) => g2bPayload(it, 'g2b_bid', cat), ctx, key);
    const b = await searchAll(await nuriOps(), G2B_WORDS, days, nuriPayload, ctx, key);
    const errors = [...a.errors, ...b.errors]; const items = [...a.items, ...b.items];
    // 372차 #995: '기타' — 받은 것만 더하고(같은 공고는 한 번), 실패는 요약 한 줄로만
    const e = await searchAll(ETC_OPS, G2B_WORDS, days, (it, cat) => g2bPayload(it, 'g2b_bid', cat), ctx, key).catch(() => null);
    const have = new Set(a.items.map((x) => String(x.source_external_id)));
    const etc = (e?.items ?? []).filter((x) => !have.has(String(x.source_external_id)));
    items.push(...etc); for (const x of etc) have.add(String(x.source_external_id));
    // 381차 #1008: 공공 시설 관리위탁·운영자 모집 검색어(용역·기타) — 판정은 matchFit(공공 시설 규칙). 실패는 요약 한 줄로만(수집 실패로 안 셈)
    const pw = await searchAll(PUB_OPS_LIST, PUB_WORDS, days, (it, cat) => g2bPayload(it, 'g2b_bid', cat), { ...ctx, deadlineMs: Math.min(ctx.deadlineMs, 20_000) }, key).catch(() => null);
    const pubAll = (pw?.items ?? []).filter((x) => !have.has(String(x.source_external_id)));
    items.push(...pubAll);
    const pubFit = pubAll.filter((x) => matchFit(String(x.title ?? ''), String(x.bid_category ?? '')).fit).length;
    // #1181 상업화 마감 1: 다른 회사(입찰 켬) 검색어로도 나라장터 4대상을 받음 — 다짐 검색어·판정은 그대로(다짐 결과는 늘기만), 판정은 회사별(tenantJudge).
    //  한 번에 G2B_TENANT_WORDS_MAX(기본 8 — 4대상이라 최대 32회 더 부름, 0 이면 끔)개 · 15초 안 · 더 많으면 회차마다 돌아가며. 실패는 요약 한 줄로만(수집 실패로 안 셈)
    const TJ = await import('../tenantJudge');
    const tw = await TJ.tenantSearchWords([...G2B_WORDS, ...PUB_WORDS], { slot: Math.floor(ctx.now() / 36e5) }).catch(() => ({ words: [] as string[], total: 0, tenants: 0 }));
    for (const x of pubAll) have.add(String(x.source_external_id));
    const tr = tw.words.length ? await searchAll(BID_OPS, tw.words, days, (it, cat) => g2bPayload(it, 'g2b_bid', cat), { ...ctx, deadlineMs: Math.min(ctx.deadlineMs, 15_000) }, key).catch(() => null) : null;
    const tenantAll = (tr?.items ?? []).filter((x) => !have.has(String(x.source_external_id)));
    items.push(...tenantAll);
    const tenantNote = tw.words.length ? `회사 검색어 ${tw.words.length}개${tw.total > tw.words.length ? `(전체 ${tw.total}개 중 이번 차례)` : ''} ${tenantAll.length}건${tr && !tr.items.length && (tr.failed || tr.denied.length) ? '(검색 못 함 — 수집 실패로 안 셈)' : ''}` : null;
    const pubNote = pw && !pw.items.length && (pw.failed || pw.denied.length) ? '공공 시설 위탁 검색 못 함 — 수집 실패로 안 셈' : null;
    const etcNote = e && !e.items.length && (e.failed || e.denied.length) ? `기타 공고 조회 못 함${e.denied.length ? '(활용신청 범위 밖)' : ''} — 수집 실패로 안 셈` : null;
    const lim = await readG2bLimits([...a.items, ...etc, ...pubAll, ...tenantAll], ctx, key, errors).catch((e) => { errors.push(`제한 조회: ${e instanceof Error ? e.message : String(e)}`); return { read: 0, found: 0, keys: [] as string[], diag: '' }; });
    const r = await write(items, errors);
    if (lim.read && !lim.found) errors.push(`제한 조회 ${lim.read}건 — 값을 못 읽음${lim.keys.length ? `(받은 칸: ${lim.keys.join(', ')})` : ''}${lim.diag ? ` · ${lim.diag}` : ''}`);
    // 278차 #816: 실패한 검색 수도 오류로 셈 — 하나도 못 받으면 '실패'(예전엔 0건 '성공'으로 남아 알림이 안 감)
    const sources = { g2b: srcStat('나라장터', a), nuri: srcStat('누리장터', b) };
    // 279차(로컬 10/31 10:40 — 원인은 나라장터 시스템 점검 10/30 19:00~11/1 24:00): 점검 안내 웹페이지면 '점검 중'(끝나는 시각) · 다시 시도는 2시간마다
    const maint = maintOf(a.stats.htmlHead) ?? maintOf(b.stats.htmlHead);
    return { inserted: r.inserted, updated: r.updated, unchanged: r.unchanged, errors: r.errors + r.invalid + a.failed + b.failed, errorLog: errors.length ? errors.join('\n') : undefined, providerMode: 'api', sources, retry: retryable(a) || retryable(b),
      ...(maint ? { maint } : {}),
      summary: `${[!sources.g2b.ok && '나라장터 못 받음', !sources.nuri.ok && '누리장터 못 받음', etcNote, pubNote, tenantNote].filter(Boolean).map((x) => `${x} · `).join('')}${etc.length ? `나라장터 기타 ${etc.length}건 · ` : ''}${pubAll.length ? `공공 시설 위탁 검색 ${pubAll.length}건(관련 ${pubFit}) · ` : ''}${days === 14 ? '' : '빠른 수집(최근 3일) · '}나라장터 ${a.items.length}건 · 누리장터 ${b.items.length}건(${statLine(b.stats, b.items.length)}) (관련 ${items.filter((p) => matchFit(String(p.title), String(p.bid_category ?? '')).fit).length}) · 신규 ${r.inserted} · 갱신 ${r.updated} · 변화없음 ${r.unchanged}` + (lim.read ? ` · 참가 제한 조회 ${lim.read}건(값 ${lim.found})` : '') + (a.denied.length + b.denied.length ? ` · 활용신청·주소 확인 필요 ${a.denied.length + b.denied.length}개 서비스` : '') };
  },
};
export function prespecPayload(it: any, cat: string): Record<string, unknown> | null {
  const no = str(it.bfSpecRgstNo) ?? str(it.refNo), title = str(it.prdctClsfcNoNm) ?? str(it.bfSpecNm) ?? str(it.bidNtceNm); if (!no || !title) return null;
  if (!matchFit(title, cat).fit) return null; // 사전규격은 전체를 받아 matchFit 으로 거름
  return { source_type: 'g2b_prespec', source_external_id: no, source_url: str(it.bfSpecDtlUrl) ?? `https://www.g2b.go.kr/ep/preparation/prestd/preStdDtl.do?preStdRegNo=${no}`, title, issuer: str(it.orderInsttNm) ?? str(it.rlDminsttNm), demand_agency: str(it.rlDminsttNm),
    posted_date: str(it.rcptDt)?.slice(0, 10), deadline_at: str(it.opninRgstClseDt), budget_amount: str(it.asignBdgtAmt), bid_category: cat, notice_type: '사전규격', task_scope: str(it.dlvrCndtnNm ?? it.bsnsDivNm), attachment_urls: attachments(it), bid_notice_nos: str(it.bidNtceNoList) }; // #228 본 공고가 나오면 입찰공고번호 목록
}
export function awardPayload(it: any, cat: string): Record<string, unknown> | null {
  const no = str(it.bidNtceNo), ord = str(it.bidNtceOrd) ?? '00', title = str(it.bidNtceNm); if (!no || !title) return null;
  return { source_type: 'g2b_bid', source_external_id: `${no}-${ord}`, source_url: fixG2bUrl(str(it.bidNtceDtlUrl)) ?? g2bBidUrl(no, ord), title, issuer: str(it.ntceInsttNm), demand_agency: str(it.dminsttNm), bid_category: cat,
    winner_name: str(it.bidwinnrNm) ?? str(it.sucsfBidNm), winner_biz_no: str(it.bidwinnrBizno), winner_amount: str(it.sucsfbidAmt), award_date: str(it.opengDt)?.slice(0, 10), posted_date: str(it.bidNtceDt)?.slice(0, 10),
    winner_rate: str(it.sucsfbidRate), bidders: str(it.prtcptCnum) }; // #530 낙찰률·참가 업체 수(당일 메일 결과 구역 — 21라인 '투찰률')
}
export const g2bPrespecAwards: Collector = {
  slug: 'g2b_prespec_awards', label: '나라장터 사전규격·낙찰정보', hourKst: 6, againKst: [12, 18], source: 'HrcspSsstndrdInfoService(사전규격 최근 4일 전체(쪽 넘김, #1123) → matchFit — 12·18시는 사전규격만) + ScsbidInfoService(낙찰, 06시만) + ScsbidInfoService(낙찰, 검색어·최근 28일 + 돌아가며 지난 1년 중 한 달)', needs: ['DATA_GO_KR_SERVICE_KEY'],
  async run(ctx: CollectorCtx): Promise<CollectorResult> {
    const key = dataGoKey(); if (!key) return noKey('나라장터 사전규격·낙찰');
    // #1123(로컬 11/22): 사전규격은 의견 마감이 짧아(5일 안팎) 06·12·18시 — 낮 두 번은 사전규격만(낙찰은 06시·[14일 다시 받기])
    const full = ctx.params?.full === true; const prespecOnly = !full && ctx.params?.trigger === 'cron' && kstHourNow() >= 10; // 정기 12·18시만(손으로 [지금 수집]·재시도는 전부)
    const t0 = ctx.now(); const remain = () => ctx.deadlineMs - (ctx.now() - t0);
    const pre = await searchAll(PRESPEC_OPS, [''], full ? 14 : 4, prespecPayload, ctx, key, {}, 40); // 검색어 없이 전체 → 쪽을 넘겨 끝까지(최대 4,000건/종류)
    // #1123 보완: 지난 실행에서 못 받은 쪽 이어 받기 — 낮(사전규격만) 실행은 남은 시간 전부, 06시·[지금 수집]은 낙찰 몫(25초)을 남기고 최대 15초
    const saved = await loadResume(); const resumed: Awaited<ReturnType<typeof searchAll>>[] = []; const still: (ResumeGroup | null)[] = [];
    for (const g of saved) {
      const budget = prespecOnly ? remain() - 3000 : Math.min(15000, remain() - 25000);
      if (budget < 8000) { still.push(g); continue; }
      const r = await searchAll(PRESPEC_OPS, [''], 0, prespecPayload, { ...ctx, deadlineMs: budget }, key, g.win, 40, g.tasks);
      resumed.push(r); still.push(r.rest.length ? { win: g.win, tasks: r.rest, at: g.at } : null);
    }
    const leftPages = await saveResume([resumeGroup(pre), ...still]).catch(() => 0);
    const resItems = resumed.flatMap((r) => r.items); const resCalls = resumed.reduce((n, r) => n + r.stats.calls, 0);
    const one = new Map<string, Record<string, unknown>>(); for (const p of [...pre.items, ...resItems]) one.set(`${p.source_type}|${p.source_external_id}`, p); // 겹친 쪽은 한 줄
    const r1 = await write([...one.values()], pre.errors);
    const cov = coverage(pre);
    if (cov.short) pre.errors.push(`사전규격 덜 받음 — ${cov.line}${leftPages ? ` · 못 받은 쪽 ${leftPages}개는 기억해 두고 다음 실행(06·12·18시)에 이어 받음` : ''}`);
    const resNote = `${resumed.length ? ` · 지난번 못 받은 쪽 이어 받음 ${resCalls}쪽(관련 ${resItems.length}건)` : ''}${leftPages ? ` · 남은 쪽 ${leftPages}(다음 실행에 이어 받음)` : ''}`;
    const preCalls = pre.stats.calls + resCalls;
    // #232(대표 12/05 "긁어올 때 애초에 바로 판단하면 되잖아요"): 모은 직후 관련 사전규격의 규격서를 바로 읽어 판단 재료를 붙임(규칙만, 건당 0원) — 남은 것은 15분마다 정기 실행이 이어 읽음
    const readSpec = async (ms: number) => { if (ms < 6000) return ''; const { prespecReadNow } = await import('../eligibility');
      const x = await prespecReadNow({ budgetMs: ms }).catch((e) => { pre.errors.push(`규격서 바로 읽기 오류: ${String((e as Error)?.message ?? e).slice(0, 60)}`); return null; });
      return x && x.waiting ? ` · 규격서 바로 읽음 ${x.read}건(글 나옴 ${x.withText})${x.left ? ` · 남은 ${x.left}건은 정기 실행이 이어 읽음` : ''}` : ''; };
    if (prespecOnly) {
      const specNote = await readSpec(Math.min(25_000, remain() - 3000));
      return { inserted: r1.inserted, updated: r1.updated, unchanged: r1.unchanged, errors: r1.errors + r1.invalid + pre.failed + (cov.short ? 1 : 0), retry: retryable(pre), errorLog: pre.errors.length ? pre.errors.join('\n') : undefined, providerMode: 'api',
        summary: `사전규격만(낮 수집) · ${cov.line} · 관련 ${pre.items.length}건(신규 ${r1.inserted})${resNote}${specNote} · 호출 ${preCalls}회${pre.denied.length ? ` · 활용신청·주소 확인 필요 ${pre.denied.length}` : ''}` };
    }
    const monthBack = (new Date().getUTCDate() % 12) + 1; const old = new Date(Date.now() - monthBack * 30 * 864e5);
    const aw = await searchAll(AWARD_OPS, G2B_WORDS, 28, awardPayload, ctx, key);
    const aw2 = ctx.deadlineMs - (ctx.now() - ctx.now()) > 0 ? await searchAll(AWARD_OPS, G2B_WORDS.slice(0, 5), 30, awardPayload, { ...ctx, deadlineMs: Math.max(0, ctx.deadlineMs - 10000) }, key, { inqryBgnDt: `${fmt(old)}0000`, inqryEndDt: `${fmt(new Date(old.getTime() + 30 * 864e5))}2359` }) : { items: [], errors: [], denied: [] };
    const awardItems = [...aw.items, ...aw2.items].filter((p) => matchFit(String(p.title), String(p.bid_category ?? '')).fit);
    const r2 = await write(awardItems, aw.errors, { mergeScope: 'award' });
    const specNote = await readSpec(Math.min(20_000, remain() - 2000));
    const errors = [...pre.errors, ...aw.errors, ...aw2.errors];
    return { inserted: r1.inserted + r2.inserted, updated: r1.updated + r2.updated, unchanged: r1.unchanged + r2.unchanged, errors: r1.errors + r2.errors + r1.invalid + r2.invalid + pre.failed + aw.failed + (cov.short ? 1 : 0) + ('failed' in aw2 ? aw2.failed : 0), retry: retryable(pre) && retryable(aw), errorLog: errors.length ? errors.join('\n') : undefined, providerMode: 'api',
      summary: `사전규격 ${cov.line} · 관련 ${pre.items.length}건(신규 ${r1.inserted})${resNote}${specNote} · 낙찰 관련 ${awardItems.length}건(병합 ${r2.updated}·신규 ${r2.inserted}) · 호출 사전규격 ${preCalls}회·낙찰 ${aw.stats.calls + ('stats' in aw2 ? (aw2 as { stats: DataGoStats }).stats.calls : 0)}회` + (pre.denied.length + aw.denied.length ? ` · 활용신청·주소 확인 필요 ${pre.denied.length + aw.denied.length}개 서비스` : '') };
  },
};


/** 372차 #995 미리 보기(저장 안 함): 공공 시설 관리위탁·운영자 모집 검색어로 용역·기타 최근 n일을 지금 받아 —
 *  지금 규칙(matchFit)이 잡는 것 / 후보 규칙(publicFacilityFit)으로 새로 잡힐 것 / 후보가 뺀 까닭을 센다(잡음 확인용) */
export async function previewPublicFacility(days = 14) {
  const key = dataGoKey(); if (!key) return { error: '나라장터 서비스키 없음' };
  const { matchFit, publicFacilityFit } = await import('./procurement');
  const ctx: CollectorCtx = { fetchImpl: fetch, deadlineMs: 45_000, now: () => Date.now() };
  const r = await searchAll(PUB_OPS_LIST, PUB_WORDS, Math.min(Math.max(days, 1), 14), (it, cat) => g2bPayload(it, 'g2b_bid', cat), ctx, key);
  // 381차 #1008: 규칙이 켜졌으므로 now = 공공 시설 규칙 없이도 잡히는 것, added = 공공 시설 규칙(pub)으로 잡힌 것
  const rows = r.items.map((x) => { const f = matchFit(String(x.title ?? ''), String(x.bid_category ?? ''));
    return { no: String(x.source_external_id), title: String(x.title ?? ''), cat: String(x.bid_category ?? ''), issuer: (x.demand_agency ?? x.issuer ?? null) as string | null, posted: (x.posted_date ?? null) as string | null,
      now: f.pub ? null : f.fit, cand: publicFacilityFit(String(x.title ?? ''), String(x.bid_category ?? '')) }; });
  const added = rows.filter((x) => !x.now && x.cand.hit);
  const why = new Map<string, number>(); for (const x of rows) if (!x.now && !x.cand.hit && x.cand.why) why.set(x.cand.why, (why.get(x.cand.why) ?? 0) + 1);
  return { days, words: PUB_WORDS, calls: r.stats.calls, failed: r.failed, errors: r.errors.slice(0, 3), scanned: rows.length, already: rows.filter((x) => x.now).length, added: added.length,
    byCat: Object.fromEntries(['용역', '기타'].map((c) => [c, added.filter((x) => x.cat === c).length])), notAddedWhy: Object.fromEntries(why),
    examples: added.slice(0, 15).map(({ cand, now: _n, ...x }) => ({ ...x, ops: cand.ops, facility: cand.facility })) };
}

/** B1(MKT_START_BIDPRICE_DESIGN 2절 '먼저 한 건 호출해 칸 확인'): 플랫폼 공고 조회 g2b=awards — 낙찰정보서비스의 낙찰 목록(용역·물품·공사)·개찰결과 목록과
 *  한 공고의 개찰 완료(업체별 투찰금액·순위)·예비가격 상세를 하루 기간으로 한 번씩 물어 '칸 이름·건수·숫자 칸 보기'만 돌려줌(저장 안 함).
 *  글자 칸은 값 대신 길이만(대표자명·업체 담당자 같은 개인정보가 섞일 수 있음) — 결과로 낙찰 결과 표(추가형 DB 변경)를 설계함 */
const AWARD_PROBE_LISTS = [['as/ScsbidInfoService/getScsbidListSttusServcPPSSrch', '낙찰 용역'], ['as/ScsbidInfoService/getScsbidListSttusThngPPSSrch', '낙찰 물품'], ['as/ScsbidInfoService/getScsbidListSttusCnstwkPPSSrch', '낙찰 공사'],
  ['as/ScsbidInfoService/getOpengResultListInfoServcPPSSrch', '개찰결과 용역'], ['as/ScsbidInfoService/getOpengResultListInfoThngPPSSrch', '개찰결과 물품'], ['as/ScsbidInfoService/getOpengResultListInfoCnstwkPPSSrch', '개찰결과 공사']] as const;
const AWARD_PROBE_DETAIL = { 용역: 'as/ScsbidInfoService/getOpengResultListInfoServcPreparPcDetail', 물품: 'as/ScsbidInfoService/getOpengResultListInfoThngPreparPcDetail', 공사: 'as/ScsbidInfoService/getOpengResultListInfoCnstwkPreparPcDetail' } as const;
export const fieldShape = (row: any) => Object.fromEntries(Object.entries(row ?? {}).slice(0, 80).map(([k, v]) => { const s = str(v);
  return [k, s == null ? '' : /^(bidNtceNo|bidNtceOrd|bidClsfcNo|rbidNo)$/.test(k) ? s : /bizno|brno|jurirno|tel|fax|ceo|hp$|phone|mail|ofcl|addr|adrs|nm$/i.test(k) ? `글자 ${s.length}자` : /^-?[\d,]+(\.\d+)?%?$/.test(s) || /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/.test(s) || /^\d{8,14}$/.test(s) && /Dt|Dtm|No$/.test(k) ? s : `글자 ${s.length}자`]; }));
/** 낙찰정보서비스 한 기능을 한 쪽 999줄씩, 전체 건수만큼 쪽을 넘겨 받음(최대 5쪽) — 조회(probe)·낙찰 결과 표 저장(bidResults)이 함께 씀 */
export async function pagedList(key: string, op: string, q: Record<string, string>, st: DataGoStats, maxPages = 5) {
  const list: any[] = []; let total = 0; let pages = 0;
  for (let pg = 1; pg <= maxPages; pg++) {
    const u = new URL(`${API()}/${op}`); for (const [k, v] of Object.entries({ serviceKey: key, numOfRows: '999', pageNo: String(pg), type: 'json', ...q })) u.searchParams.set(k, v);
    const out: { total?: number } = {}; const got = await callDataGo(u, fetch, key, 9000, st, 'application/json', out); pages = pg;
    total = Math.max(total, out.total ?? 0); list.push(...got);
    if (got.length < 999 || list.length >= total) break;
  }
  return { list, total, pages };
}
export const AWARD_RESULT_LISTS = AWARD_PROBE_LISTS.filter(([, l]) => l.startsWith('개찰결과')).map(([op, l]) => [op, l.slice(5)] as const);
export const AWARD_PRICE_DETAIL = AWARD_PROBE_DETAIL;
export async function probeG2bAwards(dayIn: string | null, noIn: string | null) {
  const key = dataGoKey(); const at = new Date().toISOString();
  if (!key) return { at, error: 'DATA_GO_KR_SERVICE_KEY 미설정' };
  // 로컬 12/09: 사흘 전이 주말이면 건수가 적음 — 기본은 사흘 전부터 거슬러 첫 평일
  const weekday = () => { for (let n = 3; n < 10; n++) { const d = new Date(Date.now() - n * 864e5); const w = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', weekday: 'short' }).format(d); if (w !== 'Sat' && w !== 'Sun') return fmt(d); } return fmt(new Date(Date.now() - 3 * 864e5)); };
  const day = dayIn && /^\d{8}$/.test(dayIn) ? dayIn : weekday();
  const mask = (t: string) => noPii(t.split(key).join('***').split(encodeURIComponent(key)).join('***')).replace(/\s+/g, ' ');
  // 로컬 12/09 2차: 개찰 완료가 20줄에서 끊김(참가 47곳)·후보가 첫 쪽만 봄 — 한 쪽 999줄씩, 전체 건수만큼 쪽을 넘김(한 목록 최대 5쪽)
  const ask = async (label: string, op: string, q: Record<string, string>) => {
    const st: DataGoStats = { calls: 0, codes: {}, total: 0, raw: 0 };
    try {
      const { list, total, pages } = await pagedList(key, op, q, st);
      return { label, op: op.split('/').pop(), codes: st.codes, total, raw: list.length, pages, keys: Object.keys(list[0] ?? {}).slice(0, 80), shape: fieldShape(list[0]), list }; }
    catch (e) { return { label, op: op.split('/').pop(), error: mask(e instanceof Error ? e.message : String(e)).slice(0, 200), head: st.head ? mask(st.head).slice(0, 200) : undefined, list: [] as any[] }; }
  };
  const lists = await Promise.all(AWARD_PROBE_LISTS.map(([op, label]) => ask(label, op, { inqryDiv: '1', inqryBgnDt: `${day}0000`, inqryEndDt: `${day}2359` })));
  // 한 공고 고르기: 번호를 주면 그 번호, 아니면 개찰결과 목록 중 참가 업체가 가장 많은 줄(로컬 12/09: 첫 줄이 참가 1곳이라 예비가격 칸이 빔) — 같으면 공사 → 용역 → 물품
  const cnt = (x: any) => Number(String(x?.prtcptCnum ?? '').replace(/,/g, '')) || 0;
  const best = (cat: string) => [...(lists.find((l) => l.label === `개찰결과 ${cat}`)?.list ?? [])].sort((a, b) => cnt(b) - cnt(a))[0];
  const pick = best;
  const cat = noIn ? null : (['공사', '용역', '물품'] as const).filter((c) => pick(c)).sort((a, b) => cnt(pick(b)) - cnt(pick(a)))[0];
  const [bno, ord] = noIn ? noIn.split('-') : [str(pick(cat!)?.bidNtceNo), str(pick(cat!)?.bidNtceOrd)];
  const details = !bno ? [] : await Promise.all([
    ask('개찰 완료(업체별 투찰·순위)', 'as/ScsbidInfoService/getOpengResultListInfoOpengCompt', { bidNtceNo: bno, ...(ord ? { bidNtceOrd: ord } : {}) }),
    ...(Object.entries(AWARD_PROBE_DETAIL) as [string, string][]).filter(([c]) => !cat || c === cat).map(([c, op]) => ask(`예비가격 ${c}`, op, { inqryDiv: '2', bidNtceNo: bno, ...(ord ? { bidNtceOrd: ord } : {}) }))]);
  const strip = ({ list, ...r }: Awaited<ReturnType<typeof ask>>) => ({ ...r, ...(list.length > 1 && 'keys' in r ? { more: list.slice(1, 3).map(fieldShape) } : {}) });
  // 다시 물을 때 no= 로 고를 수 있게 개찰결과 목록마다 참가 업체가 많은 공고 5건(번호·참가 수만)
  const candidates = lists.filter((l) => l.label.startsWith('개찰결과')).flatMap((l) => [...l.list].sort((a, b) => cnt(b) - cnt(a)).slice(0, 5).map((x) => ({ kind: l.label, no: `${str(x?.bidNtceNo) ?? ''}${str(x?.bidNtceOrd) ? `-${str(x.bidNtceOrd)}` : ''}`, bidders: cnt(x) })));
  return { at, day, no: bno ? `${bno}${ord ? `-${ord}` : ''}` : null, picked: noIn ? 'given' : cat ? `개찰결과 ${cat} 참가 ${cnt(pick(cat))}곳(가장 많은 줄)` : '없음', lists: lists.map(strip), details: details.map(strip), candidates };
}
