// 239차(#743·#744 대표 10/28 '입찰공고 목록에서 파일 열기 전에 참가자격 확인' · '현장설명회 일시도 표기'):
// 공고 줄(K-apt 상세 칸·나라장터 API 칸)에서 참가 조건 한 줄·펼치기 표·현장설명을 만든다 — 목록·상세·공고 조회·메일이 같은 말을 쓰게 한 곳에서
import type { TermItem, TermKind } from './noticeTerms';
type Row = Record<string, any>;
const s0 = (v: unknown) => { const t = v == null ? '' : String(v).replace(/\s+/g, ' ').trim(); return t || null; };
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
/** '2026-11-02T10:00:00+09:00' → '11/2(일) 10:00'(서울) */
export function mdhm(iso: string | null | undefined): string | null {
  const m = String(iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/); if (!m) return null;
  const dow = DOW[new Date(`${m[1]}-${m[2]}-${m[3]}T12:00:00+09:00`).getUTCDay()];
  return `${Number(m[2])}/${Number(m[3])}(${dow})${m[4] && !(m[4] === '23' && m[5] === '59') ? ` ${m[4]}:${m[5]}` : ''}`;
}
export type Briefing = { kind: string | null; at: string | null; place: string | null; required: boolean };
/** 현장설명 — 종류(필수·임의·없음·공고문 참조)·일시·장소. 일시도 종류도 없거나 '없음'이면 null */
/** 현장설명 필수·임의·없음 — 공고문 문장(doc_briefing_kind, 대표 11/27 로컬 7) → KG2B 상세 → K-apt 칸 */
export const briefKind = (r: Row): string | null => s0(r?.doc_briefing_kind) ?? s0(r?.kg2b_briefing_kind) ?? s0(r?.site_briefing_kind);
export function briefingOf(r: Row): Briefing | null {
  // 280차: KG2B 상세의 현장설명(실제 입찰 사이트 값)을 K-apt '공고문 참조'보다 먼저
  const kind = briefKind(r); /* 대표 11/27(로컬 7): 공고문 문장('…참석해야만 입찰 참여')이 먼저 */ const at = s0(r.site_briefing_at ?? r.briefing_at) ?? s0(r.kg2b_briefing_at) ?? s0(r.doc_briefing_at); const place = s0(r.site_briefing_place) ?? s0(r.doc_briefing_place); // 로컬 11/27 22번: 공고문 일시·장소
  if (kind === '없음' || (!at && !kind)) return null;
  return { kind, at, place, required: kind === '필수' };
}
/** '현장설명 필수 11/2(일) 10:00 · 생활지원센터 회의실' · 필수 여부를 원문 칸이 '공고문 참조'로 둔 공고는 그 말을 붙임 */
export function briefingLine(r: Row): string | null {
  const b = briefingOf(r); if (!b) return null;
  const ref = b.kind === '공고문 참조';
  if (ref && !b.at && !b.place) return '현장설명 공고문 참조';
  return [`현장설명${b.kind && !ref ? ` ${b.kind}` : ''}${b.at ? ` ${mdhm(b.at)}` : ''}`, b.place, ref ? '필수 여부 공고문 참조' : null].filter(Boolean).join(' · ');
}
const yes = (v: unknown) => s0(v) === '제출';
/** 참가 조건 한 줄 — '적격심사 · 제한경쟁 · 신용평가 제출 · 실적증명 제출 · 보증금 5% · 업종 제한 ○○ · 지역 제한 ○○ · 공고문 참조: 구비서류'
 *  252차 #786: 화면 이름은 '입찰 방식' — limits:false 면 업종·지역·공동수급(참가자격 줄로 옮김)은 뺌 */
export function termsLine(r: Row, o: { limits?: boolean } = {}): string | null {
  const parts: string[] = []; const refs: string[] = [];
  const award = s0(r.award_method); if (award) parts.push(award);
  const kind = s0(r.contract_method); if (kind && kind !== award) parts.push(kind);
  const cert = (v: unknown, label: string) => { const t = s0(v); if (!t) return; if (yes(t)) parts.push(`${label} 제출`); else if (/공고문/.test(t)) refs.push(label); };
  cert(r.credit_rating_cert, '신용평가'); cert(r.performance_cert, '실적증명');
  const docs = s0(r.bid_docs); if (docs && /공고문/.test(docs)) refs.push('구비서류');
  const bond = s0(r.bid_bond); if (bond) { const pct = bond.match(/(\d+(?:\.\d+)?)\s*%/); if (pct) parts.push(`보증금 ${pct[1]}%`); else if (/공고문/.test(bond)) refs.push('보증금'); }
  if (o.limits !== false) {
    const lic = s0(r.license_limit ?? r.industry_code); if (lic) parts.push(`업종 제한 ${lic.slice(0, 40)}`);
    const reg = s0(r.region_restriction); if (reg) parts.push(`지역 제한 ${reg.slice(0, 30)}`);
    const joint = s0(r.joint_bid); if (joint) parts.push(`공동수급 ${joint.slice(0, 20)}`);
  }
  if (refs.length) parts.push(`공고문 참조: ${refs.join('·')}`);
  return parts.length ? parts.join(' · ') : null;
}
/** 펼치기 표 — 값이 있는 칸만 */
export function termsRows(r: Row): [string, string][] {
  const rows: [string, string | null][] = [
    ['낙찰 방법', s0(r.award_method)], ['입찰 종류', s0(r.contract_method)], ['입찰 방법', s0(r.bid_method)],
    ['신용평가등급확인서', s0(r.credit_rating_cert)], ['실적증명서', s0(r.performance_cert)], ['입찰 구비서류', s0(r.bid_docs)], ['입찰 보증금', s0(r.bid_bond)],
    ['서류 제출 마감', r.docs_deadline_at && s0(r.docs_deadline_at) !== s0(r.deadline_at) ? mdhm(r.docs_deadline_at) : null], ['현장설명', briefingLine(r)?.replace(/^현장설명\s*/, '') ?? null],
    ['업종·면허 제한', s0(r.license_limit ?? r.industry_code)], ['지역 제한', s0(r.region_restriction)], ['공동수급', s0(r.joint_bid)],
    ['긴급 입찰', r.urgent_bid === true ? '긴급' : null], ['지급 조건', s0(r.payment_terms)],
  ];
  return rows.filter((x): x is [string, string] => !!x[1]);
}

// ---- 대표 12/25 "참가자격이나 현장설명회 입찰조건등을 파악해서 표기" — 목록·상세·아침 메일이 같은 말을 씀. 못 읽은 것은 '확인 못함'과 이유를, 읽은 것은 원문 글줄(quote)을 함께 ----
/** 공고문 글을 못 본 이유 — 봤으면 null */
export function docReason(r: Row): string | null {
  const e = r?.eligibility;
  if (Array.isArray(r?.doc_terms)) return null;
  if (r?.doc_read_at) return '새 기준으로 다시 읽기 전';
  if (!e) return '공고문을 아직 안 읽음';
  return s0(e.error) ?? (e.by === 'vision' ? '사진 공고문 — 참가자격만 읽음' : '새 기준으로 다시 읽기 전');
}
/** 12/25: 자동으로 읽은 값 옆에 늘 붙이는 안내 — 상세 화면·당일 메일이 같은 말 */
export const READ_NOTE = '공고문을 자동으로 읽은 값이라 빠지거나 틀릴 수 있습니다. 입찰 전에 원문을 꼭 확인하세요.';
export type BriefSay = { state: 'must' | 'optional' | 'none' | 'open' | 'unsaid' | 'unknown'; text: string; quote: string | null; from: string | null };
/** 현장설명회 한 줄 — '필수 · 12/30(수) 11:00 · 장소' · '없음' · '12/22(화) 14:00 · 참석 필수 여부는 안 적힘' · '공고문에 안 적힘' · '확인 못함(이유)' */
export function briefSay(r: Row): BriefSay {
  const kind = briefKind(r); const b = briefingOf(r); const doc = !!s0(r?.doc_briefing_kind);
  const quote = s0(r?.doc_briefing_label); const from = doc ? '공고문' : s0(r?.kg2b_briefing_kind) ? 'KG2B 칸' : s0(r?.site_briefing_kind) ? '공고 칸' : b?.at ? (s0(r.doc_briefing_at) ? '공고문' : '공고 칸') : null;
  if (kind === '없음') return { state: 'none', text: quote && /개별/.test(quote) && !/없|생략|않/.test(quote) ? '없음 · 필요하면 개별 방문' : '없음', quote, from };
  const why = docReason(r);
  if (!b || (b.kind === '공고문 참조' && !b.at && !b.place)) return why ? { state: 'unknown', text: `확인 못함(${why})`, quote: null, from: null } : { state: 'unsaid', text: s0(r?.doc_briefing_label) ? '일시·필수 여부 안 적힘(말만 있음 — 근거 확인)' : '공고문에 안 적힘', quote: s0(r?.doc_briefing_label), from: '공고문' };
  const known = b.kind === '필수' || b.kind === '임의';
  return { state: b.required ? 'must' : b.kind === '임의' ? 'optional' : 'open', quote, from,
    text: [known ? b.kind : null, mdhm(b.at) ?? '일시는 공고문 확인', b.place, known ? null : `참석 필수 여부 ${why ? '확인 못함' : '안 적힘'}`].filter(Boolean).join(' · ') };
}
export type Cond = { k: TermKind; label: string; value: string; quote: string | null; from: string };
const LABEL: Record<TermKind, string> = { method: '낙찰 방법', period: '계약 기간', staff: '배치 인원', bond: '입찰보증금', perfBond: '계약보증금', opening: '개찰', pt: '제안 발표' };
/** 입찰조건 — 공고문에서 읽은 값 먼저, 없는 것만 공고 칸(K-apt·나라장터)으로 채움 */
export function condOf(r: Row): Cond[] {
  const out: Cond[] = (Array.isArray(r?.doc_terms) ? r.doc_terms as TermItem[] : []).filter((x) => x && LABEL[x.k] && s0(x.value)).map((x) => ({ k: x.k, label: LABEL[x.k], value: String(x.value), quote: s0(x.quote), from: '공고문' }));
  const add = (k: TermKind, v: string | null) => { if (v && !out.some((x) => x.k === k)) out.push({ k, label: LABEL[k], value: v, quote: null, from: '공고 칸' }); };
  const kind = s0(r?.contract_method), award = s0(r?.award_method); add('method', award ? [kind !== award ? kind : null, award].filter(Boolean).join(' · ') : null);
  add('period', s0(r?.contract_period ?? r?.contract_term ?? r?.service_period));
  const bond = s0(r?.bid_bond); const p = bond?.match(/(\d+(?:\.\d+)?)\s*%/)?.[1]; add('bond', p ? `입찰금액의 ${p}% 이상` : bond && /없음|면제/.test(bond) ? '없음' : null);
  add('opening', mdhm(r?.opening_at));
  const order = Object.keys(LABEL); return out.sort((a, b) => order.indexOf(a.k) - order.indexOf(b.k));
}
/** 목록·메일용 짧은 말 — '적격심사 · 계약 2년 · 7명 · 입찰보증금 5%' */
export function condShort(cs: Cond[], o: { method?: boolean } = {}): string | null {
  const v = (k: TermKind) => cs.find((x) => x.k === k)?.value ?? null; const parts: string[] = [];
  if (o.method !== false && v('method')) parts.push(v('method')!);
  const pr = v('period'); if (pr) { const m = pr.match(/(\d+)\s*개월/), y = pr.match(/(\d+)\s*년(?!\s*\d+\s*월)/); parts.push(`계약 ${m ? (Number(m[1]) % 12 ? `${m[1]}개월` : `${Number(m[1]) / 12}년`) : y && Number(y[1]) < 100 ? `${y[1]}년` : pr.slice(0, 30)}`); }
  const st = v('staff'); if (st) { const all = [...st.matchAll(/(\d+)\s*(?:명|인)/g)].map((m) => Number(m[1])); const first = /^(?:총|관리\s*인원)?\s*\d+\s*(?:명|인)/.test(st); if (all.length) parts.push(`인원 ${first ? all[0] : all.reduce((a, b) => a + b, 0)}명`); }
  const bd = v('bond'); if (bd) parts.push(`입찰보증금 ${bd.match(/(\d+(?:\.\d+)?)\s*%/)?.[0] ?? '없음'}`);
  return parts.length ? parts.join(' · ') : null;
}
