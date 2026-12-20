// 공공기관 입찰 — LH 입찰공고·사전규격, 방위사업청 경쟁입찰(국내 물품·용역 + 시설 공사), 온비드 공고(모두 data.go.kr OpenAPI, 웹 스크래핑 없음). 원본 public_agency_bids 이식(10/21).
// #522(로컬 10/24 '입찰공고 놓치지 않게'): 옛 주소가 모두 '서비스 없음'이라 매일 실패 → 각 서비스 swagger 명세의 주소·입력값·응답 칸으로 다시.
// 실행 기록에 원천별 받은 줄 수·관련(저장) 수·첫 줄 칸 이름(값은 안 씀)·오류를 남긴다(하루 한 번 누락 점검이 읽음). 주소는 플랫폼 운영 › 영업 수집기 설정으로 바꿀 수 있다.
import { createHash } from 'node:crypto';
import { db } from '../../db';
import { dataGoKey } from '../collect';
import { callDataGo, type DataGoStats } from './g2b';
import { matchFit, onbidSale, sideService } from './procurement';
import { regionFromAddress } from './files';
import { noticeLinks, upsertNotices } from './store';
import { onbidDetailUrl } from '../sourceLink';
import type { Collector, CollectorCtx, CollectorResult, SourceStat } from './types';

export { DEFAULT_ENDPOINTS, endpoints } from './endpoints';
import { ENDPOINT_LABEL, endpoints } from './endpoints';
const str = (v: unknown) => { if (v == null) return null; const s = String(v).trim(); return s ? s : null; };
const pick = (it: any, ...keys: string[]) => { for (const k of keys) { const v = str(it?.[k]); if (v) return v; } return null; };
export const D2B_WORDS = ['체력단련', '헬스', '피트니스', '체육', '수영', '골프', '출입통제', '키오스크', '위탁운영'];
/** 온비드 공고명 검색어(onbidPbancNm) — 21라인에만 있던 '진영스포츠센터 내 용품점 및 자판기 사용·수익허가(3차)'는 '스포츠'로 잡힘 */
export const ONBID_WORDS = ['스포츠', '체육', '헬스', '수영장', '골프', '커뮤니티', '카페'];
/** 온비드 체육시설 임대·사용수익허가는 다짐 힌트 — 대표 12/21: 매점·자판기·용품점·전기차 충전 같은 시설 부대 용역은 뺌(sideService) */
const SPORTS = /스포츠|체육|헬스|피트니스|휘트니스|수영장|골프|운동시설|체력단련/;
const ymd8 = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d).replace(/-/g, '');
const ymdDash = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
/** '202610281700' · '2026-10-28 17:00' → '10/28 17:00'(설명 줄용) */
const short = (v: string | null) => { const m = v?.replace(/[^\d]/g, '').match(/^\d{4}(\d{2})(\d{2})(\d{2})?(\d{2})?/); return m ? `${Number(m[1])}/${Number(m[2])}${m[3] ? ` ${m[3]}:${m[4] ?? '00'}` : ''}` : null; };
const line = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(' · ') || null;

/** LH 입찰공고(15159012 OpenBidInfoList) — body.item 에 바로 줄 */
export function lhBidPayload(it: any): Record<string, unknown> | null {
  const no = pick(it, 'bidNum'), title = pick(it, 'bidnmKor', 'bidNm'); if (!no || !title) return null;
  const deg = pick(it, 'bidDegree'); const zones = [1, 2, 3, 4].map((i) => pick(it, `zoneRstrct${i}`)).filter(Boolean);
  const lic = [1, 2, 3].map((i) => pick(it, `req1Reqlic${i}Nm`)).filter(Boolean);
  return { source_type: 'lh_bid', source_external_id: deg ? `${no}-${deg}` : no, notice_no: no, source_url: 'https://ebid.lh.or.kr', title, issuer: 'LH 한국토지주택공사', demand_agency: pick(it, 'zoneHqCd'),
    region_restriction: zones.join(', ') || null, posted_date: pick(it, 'tndrbidRegDt'), deadline_at: pick(it, 'tndrdocAcptEndDtm'), opening_at: pick(it, 'openDtm'),
    estimated_amount: pick(it, 'presmtPrc'), base_amount: pick(it, 'fdmtlAmt'), contract_method: pick(it, 'tndrCtrctMedCd'), award_method: pick(it, 'sunjungNm'),
    notice_state: line(pick(it, 'bidKind'), pick(it, 'bidProgrsStatus')), bid_category: pick(it, 'cstrtnJobGbNm'), industry_code: lic.join(', ') || null,
    task_scope: line(pick(it, 'tndrdocAcptBgninDtm') && `입찰서 접수 ${short(pick(it, 'tndrdocAcptBgninDtm'))}~${short(pick(it, 'tndrdocAcptEndDtm')) ?? ''}`,
      pick(it, 'cooperdocAcptEndDtm') && `공동수급 협정서 마감 ${short(pick(it, 'cooperdocAcptEndDtm'))}`, pick(it, 'gongdongNm') && `공동수급 ${pick(it, 'gongdongNm')}`) };
}
/** LH 사전규격(15159011 OpenAdvcinfoReqList) — 응답에 번호 칸이 없어 이름·의견 마감·담당 부서로 번호를 만든다. 담당자 메일·연락처는 개인정보라 저장 안 함 */
export function lhPrespecPayload(it: any): Record<string, unknown> | null {
  const title = pick(it, 'inadvcStddztNm', 'gdsnm'); if (!title) return null;
  const end = pick(it, 'opinionRegEndDtm'), dept = pick(it, 'revertDeptNm'), spot = pick(it, 'dlvgdsSpot');
  const id = createHash('sha1').update(`${title}|${end ?? ''}|${dept ?? ''}`).digest('hex').slice(0, 16);
  return { source_type: 'lh_prespec', source_external_id: `lhpre-${id}`, source_url: 'https://ebid.lh.or.kr', title, issuer: 'LH 한국토지주택공사', demand_agency: dept,
    region: spot ? regionFromAddress(spot) : null, deadline_at: end, budget_amount: pick(it, 'assignBudgetAmt'), bid_category: pick(it, 'cstrtnJobGbNm'), notice_type: '사전규격',
    task_scope: line(pick(it, 'gdsnm') && `품명 ${pick(it, 'gdsnm')}`, spot && `납품 장소 ${spot}`, pick(it, 'dlvgdsTmlmt') && `납품 기한 ${pick(it, 'dlvgdsTmlmt')}`) };
}
/** 방위사업청 경쟁입찰(15158416, 기관 1690000) — 국내 물품·용역 / 시설 공사·용역. 나라장터 공고번호(g2bPblancNo)가 있으면 나라장터와 같은 공고 */
export function d2bPayload(it: any, kind: 'dmstc' | 'fclty'): (Record<string, unknown> & { g2b_no?: string | null }) | null {
  const no = pick(it, 'pblancNo'), title = kind === 'fclty' ? pick(it, 'cntrwkNm', 'bidNm') : pick(it, 'bidNm', 'cntrwkNm'); if (!no || !title) return null;
  const odr = pick(it, 'pblancOdr'); const g2b = pick(it, 'g2bPblancNo')?.split('-')[0] ?? null;
  return { source_type: 'd2b_bid', source_external_id: `${kind === 'fclty' ? 'F-' : ''}${no}${odr ? `-${odr}` : ''}`, notice_no: no, source_url: 'https://www.d2b.go.kr', title, issuer: pick(it, 'ornt') ?? '방위사업청',
    posted_date: pick(it, 'pblancDate'), participation_deadline_at: pick(it, 'bidPartcptRegistClosDt'), deadline_at: pick(it, 'biddocPresentnClosDt'), opening_at: pick(it, 'opengDt'),
    base_amount: pick(it, 'bsicExpt', 'baseAmnt'), contract_method: pick(it, 'cntrctMth'), bid_system: pick(it, 'bidStle'), bid_category: pick(it, 'busiDivs') ?? (kind === 'fclty' ? '공사' : null), notice_state: pick(it, 'pblancSe'),
    notice_type: kind === 'fclty' ? '시설 공사' : undefined, task_scope: line(g2b && `나라장터 공고번호 ${g2b}${pick(it, 'g2bPblancOdr') ? `-${pick(it, 'g2bPblancOdr')}` : ''}`, pick(it, 'excutTy') && `집행 ${pick(it, 'excutTy')}`), g2b_no: g2b };
}
/** 온비드 차세대 공고목록(15157216 OnbidPbancListSrvc2) — 공유·국유·기타일반재산 부동산 */
/** #650(로컬 10/25 23:20): 차세대 온비드 공고 상세가 폼 전송이라 공고 검색 화면 주소를 썼음 → #261(로컬 12/09): GET 상세 주소(onbidPbancNo·pbctNo)가 열림을 확인, 번호가 있으면 상세 주소. 받은 번호들은 onbid_ids 에 보관 */
export const ONBID_SEARCH_URL = 'https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancsrch/PbancClgInqController/mvmnSrchPbancClg.do';
const onbidIds = (it: any) => {
  const o: Record<string, string> = {};
  for (const [k, ...alts] of [['onbidPbancNo'], ['cltrNo', 'onbidCltrno', 'cltrno'], ['pbctNo'], ['pbctCdtnNo'], ['cltrHstrNo', 'cltrHisNo'], ['plnmNo'], ['scrnGrpCd', 'cltrScrnGrpCd'], ['prptDivCd', 'cltrPrptDivCd'], ['pbancMngNo']]) { const v = pick(it, k, ...alts); if (v) o[k] = String(v); }
  return Object.keys(o).length ? o : null;
};
const ONBID_ATT_KEYS = ['atchFileUrl', 'attachFileUrl', 'fileUrl', 'pbancFileUrl']; // 첨부 주소 칸 후보(응답 칸 이름은 운영에서 확인 — 수집 결과 원천 줄에 있음/없음을 남김)
export function onbidPayload(it: any): Record<string, unknown> | null {
  const no = pick(it, 'onbidPbancNo', 'pbancMngNo', 'pbctNo'), title = pick(it, 'onbidPbancNm'); if (!no || !title) return null;
  // 대표 12/21: 체육시설 안 매점·자판기·용품점·전기차 충전 같은 부대 용역 임대는 다짐 힌트를 주지 않음(시설 운영이 아님)
  const sports = sideService(title) ? undefined : title.match(SPORTS)?.[0]; const dsps = pick(it, 'dspsMthodNm');
  if (pick(it, 'dspsMthodCd') === '0001' || onbidSale({ source_type: 'onbid_lease', bid_category: dsps, title })) return null; // #537 후속2: 매각(재산 팔기)은 영업 대상 아님 — 임대·사용허가만
  const ids = onbidIds(it); const att = pick(it, ...ONBID_ATT_KEYS);
  // #261(로컬 12/09): 온비드공고번호(onbidPbancNo, 숫자 내부 번호) + 공매번호(pbctNo)로 공고 상세 바로가기(쿠키 없이 열림). 화면의 '공고번호'(202612-44147-00)는 공고관리번호(pbancMngNo)
  const pb = pick(it, 'onbidPbancNo'), pc = pick(it, 'pbctNo');
  const detail = pb && pc && /^\d+$/.test(pb) && /^\d+$/.test(pc) ? onbidDetailUrl(pb, pc) : null;
  return { source_type: 'onbid_lease', source_external_id: no, notice_no: pick(it, 'pbancMngNo') ?? no, source_url: detail ?? ONBID_SEARCH_URL, ...(ids ? { onbid_ids: ids } : {}), ...(att ? { attachment_urls: [{ name: pick(it, 'atchFileNm', 'fileNm') ?? '공고문', url: String(att) }] } : {}),
    title, issuer: pick(it, 'orgNm') ?? '온비드(한국자산관리공사)', demand_agency: pick(it, 'rspbSbrNm'),
    posted_date: pick(it, 'pbancYmd'), deadline_at: pick(it, 'cltrBidEndDt'), opening_at: pick(it, 'cltrOpbdDt'), contract_method: pick(it, 'bidDivNm'), notice_state: pick(it, 'pbancKindNm'),
    bid_category: dsps ?? '임대', notice_type: [pick(it, 'prptDivNm'), dsps].filter(Boolean).join(' ') || '공유재산 임대', task_scope: line(pick(it, 'cltrBidBgngDt') && `입찰 ${short(pick(it, 'cltrBidBgngDt'))}~${short(pick(it, 'cltrBidEndDt')) ?? ''}`, pick(it, 'pbctNsq') && `${pick(it, 'pbctNsq')}회차`),
    ...(sports ? { fit_hint: '다짐', fit_words: [sports] } : {}) };
}

/** 'YYYYMMDD' → 'YYYY-MM-DD'(그 밖은 그대로) */
const d8 = (v: string | null) => (v && /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : v);
/** 384차 #1005 한국수자원공사 전자조달 입찰공고(15101635, B500001/ebid/tndr3 servcList·cntrwkList·gdsList) — 담당자 이름(intnChargerNm)은 저장 안 함.
 *  상세로 바로 가는 주소가 없어 전자조달 첫 화면 + 공고번호(검색 안내) */
const KW_KIND: Record<string, string> = { kwater_servc: '용역', kwater_cntrwk: '공사', kwater_gds: '물품' };
export function kwaterPayload(it: any, src: 'kwater_servc' | 'kwater_cntrwk' | 'kwater_gds'): Record<string, unknown> | null {
  const no = pick(it, 'tndrPbanno'), title = pick(it, 'tndrPblancNm'); if (!no || !title) return null;
  return { source_type: 'kwater_bid', source_external_id: no, notice_no: no, source_url: 'https://ebid.kwater.or.kr', title, issuer: '한국수자원공사', demand_agency: pick(it, 'cntrctDeptNm'),
    posted_date: d8(pick(it, 'tndrPblancDe')), deadline_at: d8(pick(it, 'tndrPblancEnddt')), estimated_amount: pick(it, 'tndrPlnprc'), contract_method: pick(it, 'ctrmthdCdNm'),
    notice_state: pick(it, 'tndrStat'), bid_category: pick(it, 'cntrctDivNm') ?? KW_KIND[src], ...(KW_KIND[src] === '공사' ? { notice_type: '공사' } : {}) };
}
/** 384차 #1005 한국마사회 전자입찰 공고(15058158, B551015/API182/E-noticeInfo, XML) — 작성·품의 단계(공고 전)와 매각은 빼고,
 *  나라장터에도 보낸 공고(renotifyCnt=1 'G2B 전송')는 나라장터 줄이 맡음(같은 공고 두 줄 방지) */
const KRA_STATUS: Record<string, string> = { '20': '공고중', '30': '심사중', '97': '재입찰', '98': '유찰', '99': '낙찰' };
const KRA_WORK: Record<string, string> = { '01': '시설공사', '02': '기술용역', '03': '일반용역', '05': '매각' };
const KRA_METHOD: Record<string, string> = { '1': '일반경쟁', '2': '지명경쟁', '3': '제한경쟁', '4': '수의계약' };
export function kraPayload(it: any): (Record<string, unknown> & { g2b_sent?: boolean }) | null {
  const no = pick(it, 'bCode'), title = pick(it, 'bidName'); if (!no || !title) return null;
  const st = pick(it, 'status') ?? ''; if (!KRA_STATUS[st]) return null;
  const work = pick(it, 'workType') ?? ''; if (work === '05') return null;
  const at = (d: string | null, t: string | null) => (d ? `${d8(d)}${t ? ` ${t.slice(0, 5)}` : ''}` : null);
  return { source_type: 'kra_bid', source_external_id: no, notice_no: no, source_url: 'https://ebid.kra.co.kr', title, issuer: pick(it, 'noticeAuth') ?? '한국마사회', demand_agency: pick(it, 'demandAuth'),
    posted_date: d8(pick(it, 'noticeDate')), participation_deadline_at: at(pick(it, 'registEndDate'), pick(it, 'registEndTime')), deadline_at: at(pick(it, 'bidEndDate'), pick(it, 'bidEndTime')),
    contract_method: KRA_METHOD[pick(it, 'contMethod') ?? ''] ?? pick(it, 'contGubun'), notice_state: KRA_STATUS[st], bid_category: KRA_WORK[work] ?? null,
    task_scope: line(pick(it, 'openDate') && `입찰 개시 ${short(`${pick(it, 'openDate')}${(pick(it, 'openTime') ?? '').replace(':', '')}`)}`, pick(it, 'openPlace') && `개찰 장소 ${pick(it, 'openPlace')}`),
    ...(pick(it, 'renotifyCnt') === '1' ? { g2b_sent: true } : {}) };
}

type Src = 'lh_bid' | 'lh_prespec' | 'd2b_bid' | 'd2b_fclty' | 'onbid_lease' | 'kwater_servc' | 'kwater_cntrwk' | 'kwater_gds' | 'kra_bid';
/** 384차: 달 단위(YYYYMM)로 묻는 원천 — 날짜 형식 다시 보내기 없음 */
const MONTHLY = new Set<Src>(['kwater_servc', 'kwater_cntrwk', 'kwater_gds', 'kra_bid']);
const NEED = /활용신청 필요|주소 확인 필요/;
/** 390차(대표 11/13 영업 홈 'LH 입찰공고 — 수집에 실패'): 연결 끊김·시간 초과·원천 5xx·오류 화면(HTML)은 원천 쪽 일시 장애 — 같은 요청을 한 번 더(날짜 형식 바꿔 다시 보내기 아님),
 *  그래도 못 받은 원천이 있으면 30분 뒤 다시 실행(하루 12번까지, collectorsTick) — 예전엔 하루 한 번(06시) 실패하면 그날 공고를 통째로 놓쳤음 */
const TRANSIENT = /요청 실패|웹페이지\(HTML\) 응답|HTTP 5\d\d|시간 초과|timeout|ECONN|SERVICETIME_OUT|\b(01|02|04|05|99) (APPLICATION_ERROR|DB_ERROR|HTTP_ERROR|SERVICETIME_OUT|UNKNOWN_ERROR)/i;
export const publicAgencyBids: Collector = {
  slug: 'public_agency_bids', label: 'LH·국방·온비드 공고', hourKst: 6,
  source: 'LH 입찰공고(최근 7일)·LH 사전규격(의견마감 오늘~+30일)·방위사업청 국내·시설 경쟁입찰(최근 30일, 검색어 9개)·온비드 공고(개찰 오늘~+60일, 검색어 7개)·384차 수자원공사 전자조달(용역·공사·물품, 이번 달)·마사회 전자입찰(이번 달, 나라장터에도 보낸 공고 제외) — matchFit 통과분만(온비드 체육시설 임대는 포함)', needs: ['DATA_GO_KR_SERVICE_KEY'],
  async run(ctx: CollectorCtx): Promise<CollectorResult> {
    const key = dataGoKey(); if (!key) return { inserted: 0, updated: 0, unchanged: 0, errors: 0, summary: 'LH·국방·온비드: DATA_GO_KR_SERVICE_KEY 미설정 — 건너뜀', providerMode: 'api' };
    const ep = await endpoints(); const started = ctx.now(); const left = () => ctx.deadlineMs - (ctx.now() - started);
    const items: (Record<string, unknown> & { g2b_no?: string | null })[] = []; const errors: string[] = []; const denied = new Set<Src>();
    const stats: Partial<Record<Src, SourceStat>> = {};
    const S = (src: Src) => (stats[src] ??= { label: ENDPOINT_LABEL[src] ?? src, ok: false, calls: 0, received: 0, kept: 0, total: 0 });
    /** 날짜 형식은 명세에 예시가 없음(로컬 10/24) — yyyyMMdd 로 먼저, 활용신청·주소 문제가 아닌 오류면 yyyy-MM-dd 로 한 번 더(그 원천은 그 뒤 계속 그 형식) */
    const dash = new Set<Src>(); const D = (src: Src, d: Date) => (dash.has(src) ? ymdDash(d) : ymd8(d));
    const call = async (src: Src, params: (d: (x: Date) => string) => Record<string, string>, page = 1): Promise<{ rows: any[]; total: number } | null> => {
      if (left() < 6000) { S(src).note = '시간 한도 근접 — 일부만 받음'; return null; }
      const once = async () => {
        const u = new URL(ep[src]); u.searchParams.set('serviceKey', key); u.searchParams.set('numOfRows', '100'); u.searchParams.set('pageNo', String(page));
        // 로컬 10/24: LH 2종은 명세가 XML 만(produces application/xml) — JSON 요청 칸(type·_type)을 빼고 XML 로 받아 읽음
        const xml = src === 'lh_bid' || src === 'lh_prespec' || src === 'kra_bid'; // 384차: 마사회도 XML 만
        if (src === 'onbid_lease') u.searchParams.set('resultType', 'json'); else if (!xml) { u.searchParams.set('type', 'json'); u.searchParams.set('_type', 'json'); }
        for (const [k, v] of Object.entries(params((x) => D(src, x)))) u.searchParams.set(k, v);
        const ds: DataGoStats = { calls: 0, codes: {}, total: 0, raw: 0 };
        let rows: any[];
        try { rows = await callDataGo(u, ctx.fetchImpl, key, Math.min(12000, left() - 2000), ds, xml ? 'application/xml' : 'application/json'); }
        catch (e) { S(src).sent = ds.sent; S(src).head = ds.head; throw e; } // 실패하면 보낸 주소(키 ***)·응답 앞 300자를 원천별 줄에
        const st = S(src); st.calls++; st.received += rows.length; st.total = (st.total ?? 0) + ds.total; if (!st.keys && ds.keys) st.keys = ds.keys;
        return { rows, total: ds.total };
      };
      try { return await once(); }
      catch (e) { const m = e instanceof Error ? e.message : String(e);
        if (TRANSIENT.test(m) && !NEED.test(m) && left() > 15000) { S(src).note = `일시 오류로 한 번 더 받음(${m.slice(0, 60)})`; await new Promise((r) => setTimeout(r, 1500)); return once(); }
        if (dash.has(src) || NEED.test(m) || src === 'onbid_lease' || MONTHLY.has(src)) throw e; dash.add(src); S(src).note = '날짜를 yyyy-MM-dd 로 다시 보냄'; return once(); }
    };
    let kraG2b = 0;
    const keep = (src: Src, p: Record<string, unknown> | null) => {
      if (!p) return;
      const fit = matchFit(String(p.title), String(p.bid_category ?? ''), String(p.task_scope ?? '')).fit;
      if (p.g2b_sent) { if (fit) kraG2b++; return; } // 384차: 나라장터에도 보낸 마사회 공고는 나라장터 줄로
      if (!fit && !p.fit_hint) return;
      items.push(p); S(src).kept++;
    };
    /** 쪽 넘기며(100줄씩) — totalCount 만큼, 최대 maxPages 쪽 */
    const pages = async (src: Src, params: (d: (x: Date) => string) => Record<string, string>, map: (it: any) => Record<string, unknown> | null, maxPages: number) => {
      for (let page = 1; page <= maxPages; page++) {
        const r = await call(src, params, page); if (!r) break;
        for (const it of r.rows) keep(src, map(it));
        if (r.rows.length < 100 || page * 100 >= (r.total || 0)) break;
        if (page === maxPages) S(src).note = `${maxPages}쪽까지만 받음(전체 ${r.total}줄)`;
      }
    };
    /** 원천 하나: 성공·실패 기록. 검색어 여러 번은 하나라도 받으면 성공(활용신청·주소 문제면 바로 멈춤) */
    const source = async (src: Src, fn: () => Promise<void>) => {
      S(src);
      try { await fn(); S(src).ok = true; delete S(src).sent; delete S(src).head; }
      catch (e) { const m = e instanceof Error ? e.message : String(e); S(src).error = m.slice(0, 200); if (NEED.test(m)) denied.add(src); if (errors.length < 12) errors.push(`${src}: ${m}`); }
    };
    const words = async (src: Src, list: string[], params: (w: string, d: (x: Date) => string) => Record<string, string>, map: (it: any) => Record<string, unknown> | null) => {
      let okCalls = 0, last: unknown = null;
      for (const w of list) {
        try { const r = await call(src, (d) => params(w, d)); if (!r) break; okCalls++; for (const it of r.rows) keep(src, map(it)); }
        catch (e) { last = e; if (NEED.test(e instanceof Error ? e.message : String(e))) throw e; if (errors.length < 12) errors.push(`${src}(${w}): ${e instanceof Error ? e.message : String(e)}`); }
      }
      if (!okCalls && last) throw last;
    };
    const d = (n: number) => new Date(Date.now() + n * 864e5);
    await source('lh_bid', () => pages('lh_bid', (f) => ({ tndrbidRegDtStart: f(d(-7)), tndrbidRegDtEnd: f(d(0)) }), lhBidPayload, 8));
    await source('lh_prespec', () => pages('lh_prespec', (f) => ({ opinionRegEndDtmStart: f(d(0)), opinionRegEndDtmEnd: f(d(30)) }), lhPrespecPayload, 4));
    await source('d2b_bid', () => words('d2b_bid', D2B_WORDS, (w, f) => ({ bidNm: w, anmtDateBegin: f(d(-30)), anmtDateEnd: f(d(0)) }), (it) => d2bPayload(it, 'dmstc')));
    await source('d2b_fclty', () => words('d2b_fclty', D2B_WORDS, (w, f) => ({ cntrwkNm: w, anmtDateBegin: f(d(-30)), anmtDateEnd: f(d(0)) }), (it) => d2bPayload(it, 'fclty')));
    // 온비드: 부동산(0001) · 공유(0002)·국유(0010)·기타일반(0005) 재산 · 개찰일 오늘~+60일(필수 입력, yyyyMMdd)
    await source('onbid_lease', () => words('onbid_lease', ONBID_WORDS, (w) => ({ cltrTypeCd: '0001', prptDivCd: '0002,0010,0005', opbdDtStart: ymd8(d(0)), opbdDtEnd: ymd8(d(60)), onbidPbancNm: w }), onbidPayload));
    // 384차 #1005: 수자원공사(용역·공사·물품)·마사회 — 이번 달(10일까지는 지난달도), 100줄씩 최대 3쪽
    const kst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()); const ym = kst.slice(0, 7).replace('-', '');
    const prev = (() => { const [y, m] = [Number(kst.slice(0, 4)), Number(kst.slice(5, 7))]; return m === 1 ? `${y - 1}12` : `${y}${String(m - 1).padStart(2, '0')}`; })();
    const months = Number(kst.slice(8, 10)) <= 10 ? [ym, prev] : [ym];
    for (const src of ['kwater_servc', 'kwater_cntrwk', 'kwater_gds'] as const) await source(src, async () => { for (const mo of months) await pages(src, () => ({ searchDt: mo }), (it) => kwaterPayload(it, src), 3); });
    await source('kra_bid', async () => { for (const mo of months) await pages('kra_bid', () => ({ notice_month: mo }), kraPayload, 3); });
    // #650(로컬 158차 확인 ④): 온비드 응답에 첨부 주소 칸이 있는지는 운영 응답을 봐야 앎 — 첫 줄 칸 이름 중 첨부 후보가 있는지 원천 줄에 남긴다(없으면 공고번호 검색 안내만)
    { const k = stats.onbid_lease?.keys; if (k?.length && !stats.onbid_lease!.note) { const hit = k.filter((x) => ONBID_ATT_KEYS.includes(x)); const fileish = k.filter((x) => /file|atch|attach/i.test(x)); stats.onbid_lease!.note = hit.length ? `첨부 칸 ${hit.join('·')} 저장` : `첨부 주소 칸 없음(${fileish.length ? `파일 관련 칸: ${fileish.join('·')}` : '파일 관련 칸 없음'}) — 공고번호 검색 안내만`; } }
    // 국방 공고 중 나라장터 공고번호가 있는 것: 나라장터 줄이 이미 있으면 국방 줄은 만들지 않고, 예전에 만든 국방 줄은(진행 기록·업무가 없을 때) 숨겨 한 줄로
    let joined = 0;
    const g2bNos = [...new Set(items.map((p) => p.g2b_no).filter((x): x is string => !!x))];
    if (g2bNos.length) {
      const sql = db();
      const have = new Map((await sql<{ n: string; id: string }[]>`select split_part(row->>'source_external_id', '-', 1) as n, src_id as id from sales_src_rows
        where tbl = 'procurement_notices' and scope = 'global' and not gone and row->>'source_type' = 'g2b_bid' and split_part(row->>'source_external_id', '-', 1) = any(${g2bNos}::text[])`).map((r) => [r.n, r.id]));
      for (let i = items.length - 1; i >= 0; i--) {
        const g = items[i].g2b_no; if (!g || !have.has(g)) continue;
        const [old] = await sql<{ id: string }[]>`select src_id as id from sales_src_rows where tbl = 'procurement_notices' and scope = 'global' and not gone and row->>'source_type' = 'd2b_bid' and row->>'source_external_id' = ${String(items[i].source_external_id)}`;
        if (old && !(await noticeLinks([old.id])).get(old.id)) await sql`update sales_src_rows set gone = true, row = row || ${sql.json({ merged_into: have.get(g) } as never)}::jsonb, synced_at = now() where src_id = ${old.id} and tbl = 'procurement_notices' and scope = 'global'`;
        items.splice(i, 1); joined++;
      }
    }
    const seen = new Set<string>(); const uniq = items.filter((p) => { const k = `${p.source_type}|${p.source_external_id}`; if (seen.has(k)) return false; seen.add(k); return true; }).map(({ g2b_no: _g, g2b_sent: _s, ...p }) => p);
    const r = uniq.length ? await upsertNotices(uniq) : { inserted: 0, updated: 0, unchanged: 0, errors: 0, invalid: 0, errorLog: undefined as string | undefined }; if (r.errorLog) errors.push(r.errorLog);
    const by = (Object.entries(stats) as [Src, SourceStat][]).map(([, s]) => `${s.label} ${s.ok ? `받음 ${s.received}·관련 ${s.kept}` : '실패'}`).join(' / ');
    const retry = Object.values(stats).some((s) => !s.ok && TRANSIENT.test(s.error ?? '') && !NEED.test(s.error ?? ''));
    return { inserted: r.inserted, updated: r.updated, unchanged: r.unchanged, errors: r.errors + r.invalid + Object.values(stats).filter((s) => !s.ok).length, errorLog: errors.length ? errors.join('\n') : undefined, providerMode: 'api', sources: stats as Record<string, SourceStat>, ...(retry ? { retry: true } : {}),
      summary: `관련 공고 ${uniq.length}건 · 신규 ${r.inserted} · 갱신 ${r.updated}${joined ? ` · 나라장터와 같은 국방 공고 ${joined}건은 나라장터 줄로` : ''}${kraG2b ? ` · 나라장터에도 올린 마사회 관련 공고 ${kraG2b}건은 나라장터 줄로` : ''} — ${by}` + (denied.size ? ` · 활용신청·주소 확인 필요: ${[...denied].join(', ')} (플랫폼 운영 › 영업 수집기 설정)` : '') };
  },
};
