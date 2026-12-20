// #233(데스크톱 12/05 — 대표 "사전규격도 AI가 판단해서 우리와 관련이 있는지 확인 해주세요"):
// 규칙(prespecJudge)이 '우리가 할 수 있는 일·검토 필요'로 본 사전규격만 빠른 모델로 한 번 더 — 관련 있음/없음 + 까닭 한 줄 + 맞는 관심 사업.
// 규칙은 제목·규격서의 낱말을 보므로 낱말만 겹치는 다른 업종(정보보안 관제·행사 대행·홍보·차량 임차·교육 대행 등)을 '할 수 있는 일'로 너그럽게 봤다.
// - 기준: 기본 회사(공용 공고 줄의 판정을 쓰는 회사)의 관심 사업(이름·낱말) + 회사 프로필(업종·관심 분야·하지 않는 일·보유 인증·소개) — 코드에 회사 이름을 적지 않음
// - 저장: 공용 공고 줄 pre_ai(지문 sig = 공고 글 + 회사 기준이 바뀔 때만 다시) · 다른 회사에는 보이지 않음(tenantJudge.plainNotice)
// - 비용: 회사 AI 한도 밖 '시스템 몫'(사용량 이름 sales_prespec_ai, 자동 수집 안전 상한만) · 공고당 보통 한 번(규격서를 읽기 전이면 사업명·분류로 먼저, 규격서를 읽으면 한 번 더 — 최대 두 번) · 실패는 20시간 뒤 3번까지
// - 끄기: SALES_PRESPEC_AI=off · 정기 실행(eligibilityTick)이 규격서 읽기 뒤 남은 시간에 한 번에 SALES_PRESPEC_AI_MAX(기본 8)건
// #237(데스크톱 12/05 '64건 중 4건만 AI 판단 · 제목만으로도 보안관제·라이선스·셔틀버스 임차는 걸러질 것'): 규격서를 읽기 전 줄도 사업명·분류로 판단 ·
//   진행 중 목록의 '본공고 대기'(의견 마감 지남·60일 안)도 판단 · 의견 받는 중을 먼저
import { createHash, randomUUID } from 'node:crypto';
import { db, type Sql } from '../db';
import { aiEnabled, anthropicProvider, costUsd, type AiProvider } from '../ai/provider';
import { tenantOf } from '../types';
import { jsonOf } from './eligibilityAi';
import { isPrespecRow, jsonSafe, PRESPEC_WAIT_DAYS } from './eligibilityText';
import { preJudge, type PreAi, type PreSpec } from './prespecJudge';

type Row = Record<string, any>;
export const PRESPEC_AI_PURPOSE = 'sales_prespec_ai';
/** 판단 기준 회사 = 공용 줄의 판정을 쓰는 회사(tenantJudge.ownsJudge) */
const BASE = 'default';
const RETRY_MS = 20 * 3600e3;
export const prespecAiOff = (): string | null => process.env.SALES_PRESPEC_AI === 'off' ? '사전규격 AI 판단을 꺼 둠' : !aiEnabled() ? 'AI 키가 없음' : null;
const SCHEMA = { type: 'object', additionalProperties: false, required: ['related', 'biz', 'reason'],
  properties: { related: { type: 'boolean' }, biz: { type: ['string', 'null'] }, reason: { type: 'string' } } };
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const one = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** 회사 기준 글(관심 사업·프로필) — 이것이 바뀌면 판단 지문도 바뀌어 다시 봄 */
export type CompanyBasis = { text: string; bizNames: string[]; sig: string };
export async function companyBasis(tenant = BASE, sql: Sql = db()): Promise<CompanyBasis> {
  const cats = await sql<{ name: string; keywords: string[] | null }[]>`select name, keywords from sales_business_categories where tenant = ${tenant} and active order by sort, name`;
  const { profileOf } = await import('./support');
  const p = (await profileOf(tenant, sql).catch(() => null))?.profile;
  const list = (xs: string[] | undefined) => (xs ?? []).map(one).filter(Boolean).slice(0, 30).join(', ');
  const lines = [
    ...cats.map((c) => `- 관심 사업 '${one(c.name)}': ${list(c.keywords ?? []) || '(낱말 없음)'}`),
    p?.industries?.length ? `- 업종: ${list(p.industries)}` : '',
    p?.interests?.length ? `- 관심 분야: ${list(p.interests)}` : '',
    p?.excludes?.length ? `- 하지 않는 일: ${list(p.excludes)}` : '',
    p?.certs?.length ? `- 보유 인증·면허: ${list(p.certs)}` : '',
    p?.memo ? `- 회사 소개: ${one(p.memo).slice(0, 500)}` : '',
  ].filter(Boolean).join('\n');
  return { text: lines, bizNames: cats.map((c) => one(c.name)), sig: hash(lines) };
}

/** AI 에 주는 공고 글(사업명·기관·분류·과업 범위·규격서 앞부분·걸릴 자격) */
/** 12/21 본공고 AI 확인(bidAi.ts)도 같은 글 — kind 'bid' 면 규격서 줄 대신 '공고문 본문 없음' */
export function noticeText(row: Row, kind: 'prespec' | 'bid' = 'prespec'): string {
  const s = kind === 'bid' ? null : (row.pre_spec ?? null) as PreSpec | null;
  return [
    `사업명: ${one(row.title).slice(0, 200)}`,
    one(row.issuer ?? row.demand_agency) ? `발주·수요기관: ${one(row.issuer ?? row.demand_agency).slice(0, 80)}` : '',
    one(row.bid_category) ? `분류: ${one(row.bid_category).slice(0, 60)}` : '',
    one(row.task_scope) ? `과업 범위: ${one(row.task_scope).slice(0, 300)}` : '',
    // #237: 규격서를 아직 안 읽었거나 못 읽은 경우는 같은 글 — 제목으로 먼저 판단한 뒤 읽기에 실패해도 지문이 같아 다시 부르지 않음(읽으면 앞부분이 붙어 다시 판단)
    s && !s.error && s.head ? `규격서 앞부분: ${one(s.head).slice(0, 900)}` : kind === 'bid' ? '(공고문 본문 없음 — 사업명·분류·기관으로 판단)' : '(규격서 본문 없음 — 사업명·분류로만 판단)',
    s && !s.error && s.quals?.length ? `걸릴 자격·면허: ${s.quals.join(' · ')}` : '',
  ].filter(Boolean).join('\n');
}
/** 판단 방식 판 — 부르는 방식을 고쳐 예전 결과(특히 빈 답 오류)를 한 번씩 다시 볼 때 올림(#237: 답 길이 300 → 2000) */
const AI_VER = '2';
export const aiSig = (row: Row, basis: CompanyBasis) => hash(`${noticeText(row)}\n${basis.sig}\nv${AI_VER}`);
/** 12/21 본공고 지문 — 공고 글(본공고 모양) + 회사 기준 */
export const bidAiSig = (row: Row, basis: CompanyBasis) => hash(`bid\n${noticeText(row, 'bid')}\n${basis.sig}\nv${AI_VER}`);

/** 다시 볼 차례 — 처음 · 공고 글이나 회사 기준이 바뀜 · 건너뜀(설정·예산)이나 실패 뒤 20시간 지남(실패는 3번까지) */
export function prespecAiDue(a: PreAi | null | undefined, sig: string, now = Date.now()): boolean {
  if (!a || a.sig !== sig) return true;
  if (typeof a.related === 'boolean') return false;
  return (!!a.skip || (a.tries ?? 0) < 3) && now - Date.parse(a.at) > RETRY_MS;
}

/** 공고 1건 → AI 판단. 설정·예산 이유로 못 부르면 skip(횟수 안 셈), 그 밖 오류는 error(tries +1) */
export async function prespecAiFor(row: Row, basis: CompanyBasis, prev: PreAi | null | undefined, o: { provider?: AiProvider; sql?: Sql; kind?: 'prespec' | 'bid'; purpose?: string; off?: string | null } = {}): Promise<PreAi> {
  const kind = o.kind ?? 'prespec';
  const sql = o.sql ?? db(); const sig = kind === 'bid' ? bidAiSig(row, basis) : aiSig(row, basis); const at = new Date().toISOString();
  const tries = prev && prev.sig === sig ? prev.tries ?? 0 : 0;
  const empty = { sig, at, related: null, biz: null, reason: null } as const;
  const off = o.off !== undefined ? o.off : prespecAiOff(); if (off) return { ...empty, skip: off, tries };
  const { visionPayer } = await import('./eligibilityVision');
  const payer = await visionPayer(sql); if ('why' in payer) return { ...empty, skip: payer.why, tries };
  try {
    await (await import('../ai/systemShare')).assertSystemAi(sql); // 자동 수집 AI '시스템 몫'(안전 상한만)
    await (await import('../ai/guard')).assertAiCredit(sql);
  } catch (e) { return { ...empty, skip: `AI 예산·한도: ${String((e as Error)?.message ?? e).slice(0, 60)}`, tries }; }
  // #237(운영 첫 실행 8건 중 3건 '빈 답'): 빠른 모델은 생각이 기본으로 켜져 있어 답 길이 300 이면 생각만 하다 끝남 — 넉넉히(실제 답은 짧아 원가는 그대로에 가까움)
  const provider = o.provider ?? anthropicProvider({ tier: 'fast', maxTokens: 2000 });
  const head = kind === 'bid' ? '입찰 공고(본공고)입니다. 아래 회사가 이 일을 직접 맡아 할 수 있는 일인지(우리와 관련 있는 일인지) 판단하세요.'
    : '공공 입찰의 사전규격(본공고 전에 미리 공개하는 사업 내용)입니다. 아래 회사가 이 사업을 직접 맡아 할 수 있는 일인지(우리와 관련 있는 일인지) 판단하세요.';
  const system = `${head}
[회사]
${basis.text || '(회사 정보 없음)'}
[판단 기준]
- related=true: 사업의 실제 일(과업)이 회사 관심 사업 중 하나를 직접 하는 일일 때 — 시설을 맡아 운영·관리하는 일, 회사가 파는 제품·시스템을 납품·설치·유지보수하는 일 등.
- related=false: 낱말만 겹치고 실제 일은 다른 업종일 때 — 예: 정보보안 관제·보안 소프트웨어·백신 라이선스, 체육대회·축제 같은 행사 대행, SNS·홍보·광고 대행, 버스·차량 임차, 교육·연수 대행, 회사 제품과 무관한 건물 공사·설계·감리, 물품만 사는 구매. 회사의 '하지 않는 일'에 해당해도 false.
- 시설 이름(체육센터·스포츠센터·아파트 등)이 들어가도 실제 일이 그 시설의 부대 용역이면 — 셔틀버스·차량 운행, 수건·운동복 세탁, 매점·자판기·용품점 임대, 전기차 충전시설 사용허가, 청소·경비·미화·방역·소독, 기계설비·전기·소방 유지관리·안전관리·성능점검, 정화조·저수조, 잔디·조경 — 회사가 바로 그 일을 하는 업종일 때만 true, 아니면 false.
- ${kind === 'bid' ? '과업 범위·분류가 있으면 그 내용을 기준으로, 없으면 사업명·기관으로' : '규격서 앞부분이 있으면 그 과업 내용을 기준으로 판단하고, 없으면 사업명·분류로'} 판단하세요.
- biz: related=true 이면 맞는 관심 사업 이름 하나(위 목록의 이름 그대로), false 면 null.
- reason: 한국어 한 줄 60자 안. 무슨 일인지와 왜 맞는지·안 맞는지(예: '정보보안 관제 용역 — 시설 운영과 다른 업종'). 회사 이름은 쓰지 마세요.`;
  let r;
  try { r = await provider.chat({ system, tools: [], format: SCHEMA, messages: [{ role: 'user', content: noticeText(row, kind) }] }); }
  catch (e) {
    const G = await import('../ai/guard'); const err = await G.onAiError(e, sql);
    return G.isAiStop(err) ? { ...empty, skip: `AI 예산·한도: ${String((err as Error)?.message ?? err).slice(0, 60)}`, tries }
      : { ...empty, error: String((err as Error)?.message ?? err).slice(0, 80), tries: tries + 1 };
  }
  const model = r.model ?? provider.model; const usd = costUsd(model, r.usage);
  await sql`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
    values (${tenantOf(payer)}, null, ${randomUUID()}, ${provider.name}, ${model}, ${r.usage.input_tokens}, ${r.usage.output_tokens}, ${r.usage.cache_read_input_tokens ?? 0}, ${r.usage.cache_creation_input_tokens ?? 0}, ${usd}, ${o.purpose ?? PRESPEC_AI_PURPOSE})`;
  const raw = r.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('');
  const j = jsonOf(raw) as { related?: unknown; biz?: unknown; reason?: unknown } | null;
  if (!j || typeof j.related !== 'boolean') return { ...empty, model, usd, error: `AI 답을 못 읽음(${raw.replace(/\s+/g, ' ').trim().slice(0, 50) || `빈 답 · ${String(r.stop_reason ?? '?')}`})`, tries: tries + 1 }; // 빈 답이면 멈춘 까닭(max_tokens·refusal)
  const biz = j.related && typeof j.biz === 'string' ? basis.bizNames.find((n) => n === one(j.biz)) ?? null : null; // 목록에 없는 이름은 버림
  const reason = jsonSafe(one(j.reason).slice(0, 80)) || null;
  return { sig, at, related: j.related, biz: biz ? jsonSafe(biz) : null, reason, model, usd, tries: 0 };
}

/** 이 공고를 AI 로 볼지 — 규칙이 '할 수 있는 일·검토 필요'로 본 열린 관련 사전규격만(먼 일·면허 협력·자격 모자람은 규칙 그대로) */
async function ruleCanOf() {
  const { prespecRank } = await import('./srcViews'); const { partnerNeed } = await import('./collectors/procurement');
  return (row: Row) => {
    const partner = partnerNeed(row);
    const rank = prespecRank({ title: row.title, work: null, classification: row.classification, category: row.bid_category, scope: row.task_scope, partner }, true);
    return preJudge(row, { rank, partner }).can;
  };
}

/**
 * 정기 실행(eligibilityTick 끝) — 관련 사전규격(의견 받는 중 + '본공고 대기' 60일 안) 중 규칙이 yes·check 로 본 것을 max 건까지(deadline 시각 전까지).
 * 순서: 의견 받는 중 먼저(마감 임박순) → 본공고 대기(최근 것부터), 같은 묶음에서는 규격서를 읽은 줄 먼저. 규격서를 읽기 전 줄은 사업명·분류로(#237). 같은 공고번호의 다른 줄에도 같은 결과
 */
export async function prespecAiTick(o: { deadline: number; max?: number; today: string }): Promise<{ due: number; done: number; related: number; unrelated: number; tried: string[]; skipped?: string }> {
  const off = prespecAiOff(); if (off) return { due: 0, done: 0, related: 0, unrelated: 0, tried: [], skipped: off };
  const sql = db(); const max = o.max ?? (Number(process.env.SALES_PRESPEC_AI_MAX) || 8);
  const since = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.parse(`${o.today}T12:00:00+09:00`) - PRESPEC_WAIT_DAYS * 864e5));
  const rows = await sql<{ src_id: string; row: Row }[]>`select src_id, row from sales_src_rows where scope = 'global' and tbl = 'procurement_notices' and not gone
    and coalesce(row->>'related', 'false') = 'true'
    and (coalesce(row->>'source_type', '') ~* 'prespec|_pre$|^pre$|사전' or coalesce(row->>'notice_type', '') ~ '사전')
    and left(coalesce(row->>'deadline_at', ''), 10) >= ${since} and coalesce(row->>'current_status', '') !~ '취소'
    order by row->>'deadline_at' asc limit 400`;
  const day = (r: { row: Row }) => String(r.row.deadline_at ?? '').slice(0, 10);
  const read = (r: { row: Row }) => { const ps = r.row.pre_spec as PreSpec | null | undefined; return !!ps && (!!ps.error || 'head' in ps); };
  rows.sort((a, b) => { const ao = day(a) >= o.today, bo = day(b) >= o.today; if (ao !== bo) return ao ? -1 : 1;
    if (read(a) !== read(b)) return read(a) ? -1 : 1;
    return ao ? String(a.row.deadline_at).localeCompare(String(b.row.deadline_at)) : String(b.row.deadline_at).localeCompare(String(a.row.deadline_at)); });
  const basis = await companyBasis(BASE, sql); const canOf = await ruleCanOf();
  const seen = new Set<string>(); const due: { src_id: string; row: Row }[] = [];
  for (const r of rows) {
    if (!isPrespecRow(r.row)) continue; // #237: 규격서를 읽기 전 줄도 사업명·분류로(읽으면 앞부분이 붙어 지문이 바뀌어 한 번 더)
    const k = `${r.row.source_type}:${r.row.source_external_id ?? r.src_id}`; if (seen.has(k)) continue; seen.add(k);
    const can = canOf(r.row); if (can !== 'yes' && can !== 'check') continue;
    if (prespecAiDue(r.row.pre_ai as PreAi | undefined, aiSig(r.row, basis))) due.push(r);
  }
  let done = 0, related = 0, unrelated = 0; const tried: string[] = [];
  for (const r of due) {
    if (done >= max || Date.now() > o.deadline) break;
    const a = await prespecAiFor(r.row, basis, r.row.pre_ai as PreAi | undefined, { sql })
      .catch((e) => { tried.push(`${String(r.row.source_external_id ?? r.src_id).slice(0, 24)} 오류(${String((e as Error)?.message ?? e).slice(0, 40)})`); return null; });
    done++; if (!a) continue;
    const st = String(r.row.source_type ?? ''); const ext = String(r.row.source_external_id ?? '');
    await sql`update sales_src_rows set row = row || ${sql.json({ pre_ai: a } as never)}::jsonb where scope = 'global' and tbl = 'procurement_notices'
      and (src_id = ${r.src_id} ${st && ext ? sql`or (row->>'source_type' = ${st} and row->>'source_external_id' = ${ext})` : sql``})`; // synced_at 은 그대로(메일 '고침'으로 안 셈)
    if (a.related === true) related++; else if (a.related === false) unrelated++;
    tried.push(`${ext.slice(0, 24) || r.src_id.slice(0, 8)} ${a.related === true ? '관련 있음' : a.related === false ? '관련 없음' : a.skip ? `건너뜀(${a.skip.slice(0, 30)})` : `오류(${String(a.error ?? '').slice(0, 30)})`}`);
    if (a.skip) break; // 설정·예산으로 못 부르면 이번 차례는 그만(다음 정기 실행에)
  }
  return { due: due.length, done, related, unrelated, tried };
}
