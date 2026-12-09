import { z } from 'zod';
import { handler, body } from '@/lib/api';
import { db } from '@/lib/db';
import { notFound } from '@/lib/errors';
import { audit } from '@/lib/log';
import { refitNotices } from '@/lib/sales/collectors/store';
import { lookupNotices } from '@/lib/sales/noticeDiag';

export const maxDuration = 60;
/** 185차(로컬 10/26 19:20 A4): 플랫폼 운영자 — 공고 번호·제목으로 영업 DB 줄 찾기(사라진·합쳐진 줄 포함, 원천·판정·목록에서 빠지는 이유) */
export const GET = handler(async ({ req, user }) => {
  if (!user.platformAdmin) throw notFound();
  const u = new URL(req.url);
  const no = String(u.searchParams.get('no') ?? '').trim();
  // 245차(로컬 20:55): g2b=1 이면 나라장터 참가 제한 조회를 지금 다시 물어 응답만(저장 안 함) — 번호가 없으면 이미 물었는데 값이 없는 최근 3건
  if (u.searchParams.get('g2b') === '1' && (!no || /^[A-Za-z0-9]{6,24}(?:-\d{1,3})?$/.test(no))) return { g2b: await (await import('@/lib/sales/collectors/g2b')).probeG2bLimits(no || null) };
  // 258차(로컬 10/29 09:20): g2b=dates 면 그 공고의 날짜 칸·계약 방식을 지금 물어 응답만(저장 안 함) — 마감일이 빈 이유 확인용
  // 372차 #995: g2b=fitpreview — 공공 시설 관리위탁·운영자 모집 후보 규칙 미리 보기(지금 받아 세기만, 저장 안 함)
  if (u.searchParams.get('g2b') === 'fitpreview') return { fitPreview: await (await import('@/lib/sales/collectors/g2b')).previewPublicFacility(Number(u.searchParams.get('days')) || 14) };
  // 373차 #996: kg2b=listpreview — KG2B 자체 입찰 목록 미리 보기(이미 있음·새로·관련·건물 종류 세기만, 저장 안 함 · 요청 간격 1.2초 · 최대 20장)
  // 374차: kg2b=probe — 이 서버(기본 싱가포르)에서 KG2B 까지 이름 찾기·연결·첫 화면·목록이 되는지. 서울에서는 /api/platform/kg2b?do=probe
  if (u.searchParams.get('kg2b') === 'why' && /^kg2b_\d{3,12}$/.test(no)) return { kg2bWhy: await (await import('@/lib/sales/collectors/kg2b')).kg2bWhy(no) }; // 377차: 한 kg2b_ 공고의 상세 읽기 차례·취소 맞춤 까닭
  if (u.searchParams.get('kg2b') === 'probe') return { kg2bProbe: await (await import('@/lib/sales/collectors/kg2b')).kg2bProbe() };
  if (u.searchParams.get('kg2b') === 'listpreview') return { kg2bList: await (await import('@/lib/sales/collectors/kg2b')).previewKg2bList({ pages: Number(u.searchParams.get('pages')) || 8, days: Number(u.searchParams.get('days')) || 14 }) };
  if (u.searchParams.get('g2b') === 'nodl') return { g2bNoDeadline: await (await import('@/lib/sales/collectors/g2b')).g2bNoDeadline() }; // 259차: 입찰 마감이 API 에 없는 나라장터 공고 수
  // B1(설계 2절): g2b=awards — 낙찰 목록(공사 포함)·개찰결과·개찰 완료·예비가격 칸 이름만 지금 물어 응답(저장 안 함 · 글자 값은 길이만) · day=YYYYMMDD(기본 사흘 전) · no=공고번호
  if (u.searchParams.get('g2b') === 'awards' && (!no || /^[A-Za-z0-9]{6,24}(?:-\d{1,3})?$/.test(no))) return { g2bAwards: await (await import('@/lib/sales/collectors/g2b')).probeG2bAwards(u.searchParams.get('day'), no || null) };
  if (u.searchParams.get('g2b') === 'results') return { bidResults: await (await import('@/lib/sales/bidResults')).bidResultsCounts() }; // B1 2부: 낙찰 결과 표에 담긴 양
  if (u.searchParams.get('g2b') === 'dates' && /^[A-Za-z0-9]{6,24}(?:-\d{1,3})?$/.test(no)) return { g2bDates: await (await import('@/lib/sales/collectors/g2b')).probeG2bDates(no) };
  // 대표 11/27(로컬 긴급 ④): 판정 규칙을 바꾼 뒤 한 번 돈 다시 판정의 결과 — 새로 관련이 된 공고(단지·마감·마감 전 여부)와 분류 빈 운영 공고 상세 읽기 수
  // 대표 11/27(로컬 9 '하루 몇 건 대상인지'): 공고문 본문 판정 대상 — 최근 14일 날짜별 제목 후보·관련 아님·분류 통과·분류 모름·읽음·올림
  if (u.searchParams.get('bodyfit') === 'count') return { bodyFit: await (await import('@/lib/sales/bodyFit')).bodyFitCounts(14) };
  if (u.searchParams.get('refit') === 'last') { const [s] = await db()<{ value: any }[]>`select value from app_settings where key = 'fit_rules_refit'`; return { fitRulesRefit: s?.value ?? null }; }
  const out = await lookupNotices({ no: u.searchParams.get('no'), q: u.searchParams.get('q') }, user);
  // 241차(로컬 10/28 19:20): probe=1 이면 K-apt 상세를 지금 받아 응답 코드·길이·취소 여부만(저장 안 함) — 수집이 그 번호 상세를 받는지 확인용
  if (u.searchParams.get('probe') === '1' && /^(?:A?\d{10,20}|kg2b_\d{1,12}|[A-Za-z]{1,6}\d{4,20})$/.test(no)) return { ...out, probe: await (await import('@/lib/sales/collectors/kapt')).probeKaptDetail(no) };
  return out;
});
/** 지금 규칙으로 다시 판정 — 수집기 실행 때도 자동으로 돎. days = 처음 본 때 기준 최근 n일(기본 120).
 *  185차 '관련 아님' 줄 올리기 + 191차(대표 10/27 정정) 지금 규칙이 뺀 사업 내리기·다시 판정이 올린 줄 되돌리기 */
const input = z.object({ refit: z.literal(true), days: z.number().int().min(1).max(1100).optional(), rules: z.literal(true).optional(), body: z.literal(true).optional() });
// B1 2부: 낙찰 결과 표에 하루치 개찰 결과 담기 — dryRun 기본(받아 세기만). 저장은 dryRun: false 일 때만, 상세(투찰·예비가격)는 참가 2곳 이상 maxDetail 건
const awardsInput = z.object({ awards: z.object({ day: z.string().regex(/^\d{8}$/), dryRun: z.boolean().optional(), maxDetail: z.number().int().min(0).max(200).optional(),
  cats: z.array(z.enum(['용역', '물품', '공사'])).min(1).max(3).optional(), by: z.enum(['posted', 'opened']).optional(), concurrency: z.number().int().min(1).max(8).optional(),
  maxInfo: z.number().int().min(0).max(200).optional(), focus: z.enum(['fit', 'all']).optional() }) });
// B2 이어 받기: 부를 때마다 다음 하루(개찰일 기준, 어제부터 거꾸로 평일만) — 그날 상세가 다 끝나야 하루 앞으로
const backfillInput = z.object({ awardsBackfill: z.object({ cats: z.array(z.enum(['용역', '물품', '공사'])).min(1).max(3).optional(), maxDetail: z.number().int().min(0).max(200).optional(),
  maxInfo: z.number().int().min(0).max(200).optional(), concurrency: z.number().int().min(1).max(8).optional(), untilDay: z.string().regex(/^\d{8}$/).optional(), dryRun: z.boolean().optional(), focus: z.enum(['fit', 'all']).optional() }) });
// 데스크톱 12/09 3차 ①②③: 날짜 상관없이 섞인 줄 다시 받기·관련 공고 상세·낙찰 방법 빈 줄 공고 조회 — dryRun 기본(세기만)
const detailInput = z.object({ awardsDetail: z.object({ cats: z.array(z.enum(['용역', '물품', '공사'])).min(1).max(3).optional(), focus: z.enum(['fit', 'all']).optional(),
  maxDetail: z.number().int().min(0).max(200).optional(), maxInfo: z.number().int().min(0).max(200).optional(), concurrency: z.number().int().min(1).max(8).optional(), dryRun: z.boolean().optional() }) });
// B2 2부: 상세 받을 범위(업종 낱말·금액대·지역)·정기 이어 받기 켜기 — 저장 뒤 담긴 양(관련/그 밖 대기 수)을 돌려줌
const scopeInput = z.object({ awardsScope: z.object({ auto: z.boolean().optional(), cats: z.array(z.enum(['용역', '물품', '공사'])).min(1).max(3).optional(),
  words: z.array(z.string().trim().min(2).max(30)).max(50).optional(), minAmount: z.number().min(0).max(1e13).nullable().optional(), maxAmount: z.number().min(0).max(1e13).nullable().optional(),
  regions: z.array(z.enum(['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'])).max(17).optional(),
  unknownRegion: z.boolean().optional(), unknownAmount: z.boolean().optional(), budget: z.number().int().min(50).max(950).optional() })
  .refine((x) => x.minAmount == null || x.maxAmount == null || x.minAmount <= x.maxAmount, { message: '최소 금액이 최대 금액보다 큽니다' }) });
export const POST = handler(async ({ req, user }) => {
  if (!user.platformAdmin) throw notFound();
  const i = await body(req, z.union([input, awardsInput, backfillInput, detailInput, scopeInput]));
  if ('awardsScope' in i) {
    const B = await import('@/lib/sales/bidResults'); const scope = await B.bidScopeSet(i.awardsScope);
    await audit(db(), user.id, 'platform.sales_notices.bid_results_scope', 'app_settings', null, scope).catch(() => {});
    return { bidResultsScope: scope, bidResults: await B.bidResultsCounts() };
  }
  if ('awardsDetail' in i) {
    const r = await (await import('@/lib/sales/bidResults')).detailPendingBidResults(i.awardsDetail);
    if (!r.dryRun) await audit(db(), user.id, 'platform.sales_notices.bid_results_detail', 'sales_bid_results', null, { mixedRedo: (r as any).mixedRedo ?? null, detail: (r as any).detail ?? null, info: (r as any).info ?? null }).catch(() => {});
    return { bidResultsDetail: r };
  }
  if ('awardsBackfill' in i) {
    const r = await (await import('@/lib/sales/bidResults')).backfillBidResults(i.awardsBackfill);
    if (!i.awardsBackfill.dryRun) await audit(db(), user.id, 'platform.sales_notices.bid_results_backfill', 'sales_bid_results', null, { day: r.day, finished: (r as any).finished ?? null, next: (r as any).next ?? null }).catch(() => {});
    return { bidResultsBackfill: r };
  }
  if ('awards' in i) {
    const r = await (await import('@/lib/sales/bidResults')).saveBidResultsDay(i.awards);
    if (!r.dryRun) await audit(db(), user.id, 'platform.sales_notices.bid_results', 'sales_bid_results', null, { day: r.day, ...('rows' in r ? { rows: r.rows, multi: r.multi, detail: (r as any).detail } : { error: (r as any).error }) }).catch(() => {});
    return { bidResults: r };
  }
  // 대표 11/27: rules = 판정 규칙을 바꾼 뒤의 다시 판정(분류 빈 K-apt 운영 공고 상세 읽기 + 최근 60일 다시 판정)을 지금 한 번 — 정기 실행을 기다리지 않을 때
  // 대표 11/27(로컬 6): body = 공고문 본문 판정을 지금 한 번(정기 실행과 같은 대상·규칙, 한 번에 10건·40초)
  if (i.body) {
    const b = await (await import('@/lib/sales/bodyFit')).bodyFitTick({ force: true, max: 10, budgetMs: 40000 });
    await audit(db(), user.id, 'platform.sales_notices.body_fit', 'sales_src_rows', null, b).catch(() => {});
    return { bodyFit: b };
  }
  if (i.rules) {
    const rr = await (await import('@/lib/sales/collectors/kapt')).fitRulesRefit({ force: true, deadlineMs: 40000 });
    await audit(db(), user.id, 'platform.sales_notices.refit_rules', 'sales_src_rows', null, rr ?? {}).catch(() => {});
    const [s] = await db()<{ value: any }[]>`select value from app_settings where key = 'fit_rules_refit'`;
    return { ...rr, fitRulesRefit: s?.value ?? null };
  }
  const r = await refitNotices({ days: i.days });
  await audit(db(), user.id, 'platform.sales_notices.refit', 'sales_src_rows', null, { days: i.days ?? 120, checked: r.checked, raised: r.raised, reopened: r.reopened, lowered: r.lowered, changed: r.changed, linked: r.linked, loweredIds: r.loweredIds.slice(0, 50) }).catch(() => {});
  return { checked: r.checked, raised: r.raised, reopened: r.reopened, lowered: r.lowered, changed: r.changed, linked: r.linked, loweredIds: r.loweredIds.slice(0, 50), changedIds: r.changedIds.slice(0, 50) };
});
