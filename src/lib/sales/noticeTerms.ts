// 대표 12/25("공고 가져올 때 원문을 읽고 참가자격·현장설명회·입찰조건을 파악해서 표기"): 공고문 글 → 현장설명회(필수·없음·일시·장소)와 입찰조건
// (낙찰 방법·계약 기간·배치 인원·입찰보증금·계약보증금·개찰·제안 발표)을 규칙으로 뽑는다 — AI·비용 없음. 값마다 원문 글줄(quote)을 함께 저장해 화면에서 근거를 본다.
// 다른 모듈을 불러오지 않는 잎 모듈(시험이 바로 불러 씀). 못 찾은 값은 지어내지 않고 비워 둔다 — 화면은 '공고문에서 못 찾음'으로 보여 줌
export type TermKind = 'method' | 'period' | 'staff' | 'bond' | 'perfBond' | 'opening' | 'pt';
export type TermItem = { k: TermKind; label: string; value: string; quote: string };
export type DocBriefing = { kind: '필수' | '임의' | '없음'; label: string };
export const TERM_LABEL: Record<TermKind, string> = { method: '낙찰 방법', period: '계약 기간', staff: '배치 인원', bond: '입찰보증금', perfBond: '계약보증금', opening: '개찰', pt: '제안 발표' };

const one = (s: string) => s.replace(/\s+/g, ' ').trim();
/** '현 장 설 명'·'계 약 기 간'·'일 시' 처럼 글자 사이를 띄운 낱말 붙이기(공고문 표 칸·머리에 흔함) */
const SPACED = ['현장설명회', '현장설명', '사업설명회', '제안설명회', '계약기간', '위탁기간', '입찰보증금', '계약보증금', '배치인원', '운영인원', '낙찰방법', '개찰일시', '개찰', '일시', '장소'];
const SPACED_RE = SPACED.map((w) => [new RegExp(`(?<![가-힣])${[...w].join('[ \\t]+')}(?![가-힣])`, 'g'), w] as const);
export const tightWords = (s: string) => SPACED_RE.reduce((t, [re, w]) => t.replace(re, w), s);
const linesOf = (text: string | null | undefined) => tightWords(String(text ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ')).split('\n').map(one).filter(Boolean);
const quoteOf = (s: string) => one(s).slice(0, 120);

/** 글줄 머리 표시 — 종류(같은 급인지 비교용)와 차례 */
type Mark = { t: 'num.' | 'num)' | 'ga.' | 'ga)' | 'circle' | 'roman' | 'sym' | null; n: number; len: number };
const GA = '가나다라마바사아자차카타파하';
export function markOf(line: string): Mark {
  let m = line.match(/^\s*\(?(\d{1,2})\s*([.)])(?!\d)\s*/); if (m) return { t: m[2] === '.' ? 'num.' : 'num)', n: Number(m[1]), len: m[0].length };
  m = line.match(/^\s*\(?([가나다라마바사아자차카타파하])\s*([.)])\s*/); if (m) return { t: m[2] === '.' ? 'ga.' : 'ga)', n: GA.indexOf(m[1]) + 1, len: m[0].length };
  m = line.match(/^\s*([①-⑳])\s*/); if (m) return { t: 'circle', n: m[1].charCodeAt(0) - 0x245f, len: m[0].length };
  m = line.match(/^\s*([ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ])[.)]?\s*/); if (m) return { t: 'roman', n: m[1].charCodeAt(0) - 0x215f, len: m[0].length };
  m = line.match(/^\s*[□■◆◇▣○●◎※▶►•·∙‣￭▪–-]\s*/); if (m) return { t: 'sym', n: 0, len: m[0].length };
  return { t: null, n: 0, len: 0 };
}
/** i 번째 줄이 머리일 때 딸린 줄(최대 max 줄) — 같은 급의 다음 번호나 더 큰 급의 번호가 나오면 끝. '1) 현장설명회 : 개별 방문' 다음의 '2) 접수 마감 : 12/28' 날짜를 현장설명으로 읽지 않게 */
function under(lines: string[], i: number, max = 5): string[] {
  const h = markOf(lines[i]); const out: string[] = []; const big = (t: Mark['t']) => t === 'num.' || t === 'roman';
  for (let j = i + 1; j < lines.length && out.length < max; j++) {
    const m = markOf(lines[j]);
    if (m.t && m.t === h.t && m.t !== 'sym') break;
    if (big(m.t) && !big(h.t)) break;
    out.push(lines[j]);
  }
  return out;
}

const pad = (x: string | number) => String(x).padStart(2, '0');
const DATE = /(20\d{2})\s*[년.\-/]\s*(\d{1,2})\s*[월.\-/]\s*(\d{1,2})\s*일?\.?/;
/** 날짜(+시각) — 'YYYY-MM-DD' 또는 'YYYY-MM-DDTHH:MM:00+09:00' */
function whenIn(s: string): { at: string; end: number } | null {
  const d = s.match(DATE); if (!d) return null;
  const from = (d.index ?? 0) + d[0].length; const rest = s.slice(from);
  const tm = rest.match(/^\s*(?:\(\s*[월화수목금토일](?:요일)?\s*\)|[월화수목금토일]요일)?\s*[,.]?\s*(?:(오전|오후)\s*)?(\d{1,2})\s*(?:시|:)\s*(\d{2})?\s*[분시]?/);
  let h = tm ? Number(tm[2]) : null; if (h != null && tm?.[1] === '오후' && h < 12) h += 12;
  const day = `${d[1]}-${pad(d[2])}-${pad(d[3])}`;
  return { at: h != null && h < 24 ? `${day}T${pad(h)}:${tm?.[3] ?? '00'}:00+09:00` : day, end: from + (tm ? tm[0].length : 0) };
}
const placeIn = (s: string) => [...s.matchAll(/장소\s*[:：]\s*([^)\n,·]{2,40})/g)].map((x) => x[1].split(/에서\s/)[0].trim()).find((v) => !/^(?:20\d{2}|\d{1,2}\s*[월./-])/.test(v)) ?? null;

// ---- 현장설명회 ----
const SITE = /현장\s*설명/;
/** 참석해야만 입찰 가능 — '참석한 업체만'·'참가 의무 : 있음'·'참가 하지 않는 업체는 … 배제'·자격 항목의 '현장설명회 참가업체' */
const MUST = new RegExp([
  '현장\\s*설명(?:회)?[^.]{0,30}?(?:필수(?!\\s*(?:는|가|사항이|로)?\\s*(?:아니|아님|않))|의무\\s*(?:참|사항|적))', '(?:참가|참석|참여)\\s*의무(?:\\s*여부)?\\s*[:：]?\\s*(?:있음|필수|의무)',
  '(?:참석|참가|참여|방문)[^.]{0,40}?(?:한\\s*(?:업체|자|사업자)(?:에\\s*한(?:하여|해|함)|만)|하여야|해야|서명해야만|서명한\\s*(?:업체|자)만|만\\s*입찰|\\s업체만)',
  '(?:불참|미참석|미참가|(?:참석|참가|참여)\\s*하?지\\s*(?:않|아니|못)\\s*(?:은|는|한|하))[^.]{0,40}?(?:입찰|참여|참가|자격)[^.]{0,20}?(?:불가|제한|무효|없|박탈|상실|못|배제|제외)',
  '현장\\s*설명(?:회)?에?\\s*(?:참가|참석|참여)\\s*(?:한\\s*)?(?:업체|자|사업자)(?:일\\s*것)?\\s*(?:$|[(（])'].map((x) => `(?:${x})`).join('|'));
const NONE = /현장\s*설명(?:회)?\s*(?:은|는|을|를)?\s*[:：]?\s*(?:별도(?:로)?\s*)?(?:없음|없습니다|해당\s*없음|해당\s*사항\s*없음|미\s*(?:실시|개최|시행)|생략|(?:실시|개최|시행|진행|하지)\s*(?:하지)?\s*(?:않|아니))|(?:별도의?\s*)?현장\s*설명(?:회)?\s*없으며/;
/** 꼭 오지 않아도 되는 설명회 — '요청 업체만 현장 설명 예정' · '참석은 필수 아님' */
const OPTIONAL = /(?:요청|희망|신청)\s*(?:하는\s*)?(?:업체|자)[^.]{0,12}?현장\s*설명|현장\s*설명(?:회)?[^.]{0,20}?(?:필수(?:는|가|사항이)?\s*(?:아님|아니|아닙)|의무(?:는|가)?\s*(?:아님|아니|없)|임의|자율|희망)/;
/** 날짜를 정하지 않고 '필요하면 개별 방문' — 설명회 없음으로 봄 */
const SELF_VISIT = /개별(?:적|적으로)?\s*(?:현장\s*)?방문|개별적으로[^.]{0,20}?방문/;
/** 현장설명 필수·없음 — 공고문 문장 우선(K-apt 칸은 필수·임의가 함께 찍혀 애매할 때가 있음). 못 찾으면 null(필수 여부가 안 적힌 공고 포함) */
export function docBriefing(text: string | null | undefined): DocBriefing | null {
  const raw = linesOf(text);
  // 머리 줄('6. 현장설명회')과 딸린 줄('다. 참가 의무 : 있음')까지 한 묶음으로, 문장 단위로 봄
  const scope: string[] = [];
  raw.forEach((l, i) => {
    if (!SITE.test(l)) return;
    scope.push(...l.split(/(?<=[.。])\s+/).filter((x) => SITE.test(x)));
    const head = l.slice(markOf(l).len);
    if (/^현장\s*설명(?:회)?(?:\s*(?:일시|장소|안내|및|일정|개최|참가)|\s*[:：]|\s*$|\s*\()/.test(head)) for (const x of under(raw, i)) if (!SITE.test(x)) scope.push(`현장설명회 · ${x}`);
  });
  const clean = (x: string) => x.replace(/^현장설명회 · /, '');
  for (const l of scope) if (MUST.test(l) && !NONE.test(l)) return { kind: '필수', label: quoteOf(clean(l)).slice(0, 90) };
  for (const l of scope) if (NONE.test(l) || (/^현장설명회 · /.test(l) && /^(?:[-–·]?\s*)?(?:없음|해당\s*없음|미실시|생략)/.test(clean(l).slice(markOf(clean(l)).len)))) return { kind: '없음', label: quoteOf(clean(l)).slice(0, 90) };
  for (const l of scope) if (OPTIONAL.test(l)) return { kind: '임의', label: quoteOf(clean(l)).slice(0, 90) };
  for (const l of scope) if (SELF_VISIT.test(l) && !DATE.test(l)) return { kind: '없음', label: quoteOf(clean(l)).slice(0, 90) };
  return null;
}
/** 현장설명 일시·장소 — '현장설명'이 있는 줄과 그 머리에 딸린 줄에서만('가. 일시 : …' '나. 장소 : …'). 시각이 없으면 날짜만 */
export function docBriefingWhen(text: string | null | undefined): { at: string | null; place: string | null } {
  const lines = linesOf(text);
  for (let i = 0; i < lines.length; i++) {
    if (!SITE.test(lines[i])) continue;
    const l = [lines[i], ...under(lines, i, 4).filter((x) => !/^(?:입찰\s*공고|공고|서류|접수|입찰\s*서|개찰|마감|제출|투찰|질의)/.test(x.slice(markOf(x).len)))].join('\n'); // '현장설명회 및 서류 접수 마감' 아래 '1) 입찰공고 : 12/21' 은 설명회 날짜 아님
    const w = whenIn(l); if (!w) continue;
    const after = l.slice(w.end).match(/^\s*[/,]\s*([^\n(]{2,40})/)?.[1]?.trim(); // '2026년 12월 30일 오전 11시 30분 / 당 아파트 대연회장'
    return { at: w.at, place: placeIn(l) ?? (after && !/^(?:20\d{2}|\d)/.test(after) ? after : null) };
  }
  return { at: null, place: null };
}

// ---- 입찰조건 ----
const HEADISH = (l: string) => l.slice(markOf(l).len);
/** '계약 기간 : 값' — 쌍점 뒤(없으면 낱말 뒤), 비었으면 바로 다음 줄(표 칸) */
function valueAt(lines: string[], i: number, re: RegExp): string {
  const l = HEADISH(lines[i]); const m = l.match(re); if (!m) return ''; const rest = l.slice((m.index ?? 0) + m[0].length).replace(/^\s*(?:은|는)?\s*[:：]?\s*/, '');
  return rest || (lines[i + 1] && !markOf(lines[i + 1]).t ? lines[i + 1] : '');
}
const whenLabel = (at: string) => { const m = at.match(/^\d{4}-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/)!; const dow = '일월화수목금토'[new Date(`${at.slice(0, 10)}T12:00:00+09:00`).getUTCDay()];
  return `${Number(m[1])}/${Number(m[2])}(${dow})${m[3] ? ` ${m[3]}:${m[4]}` : ''}`; };
const pct = (s: string) => s.match(/(\d{1,2}(?:\.\d+)?)\s*(?:%|퍼센트|프로)/)?.[1] ?? s.match(/100\s*분의\s*(\d{1,2})/)?.[1] ?? null;
/** 서식(입찰서·적격심사표·산출내역서)이 시작되는 줄 — 그 뒤 표의 '계약기간'·'배치인원' 칸은 조건이 아님 */
function bodyEnd(lines: string[]): number {
  const i = lines.findIndex((l, k) => k > 15 && (/^[[【<(]?\s*(?:붙임|별첨|별지)\s*(?:제\s*)?\d*\s*(?:호)?/.test(l) && l.length < 40 && !/참조|참고/.test(l) || /^(?:입\s*찰\s*서|적격\s*심사\s*(?:표|제?\s*(?:세부\s*)?평가표))$/.test(l)));
  return i < 0 ? lines.length : i;
}
export function noticeTerms(text: string | null | undefined): TermItem[] {
  const all = linesOf(text); const lines = all.slice(0, bodyEnd(all)); const out: TermItem[] = [];
  const put = (k: TermKind, value: string | null | undefined, quote: string) => { const v = one(String(value ?? '')).replace(/^[-–·:：\s]+/, '').replace(/[\s,.·(]+$/, ''); if (v && !out.some((x) => x.k === k)) out.push({ k, label: TERM_LABEL[k], value: v.slice(0, 80), quote: quoteOf(quote) }); };
  lines.forEach((l, i) => {
    const h = HEADISH(l); const next = under(lines, i, 3);
    // 낙찰 방법: '적격심사제'·'최저 낙찰제' — 입찰 종류·낙찰 방법·선정 방법 줄(과 바로 딸린 줄)에서만
    if (/^(?:입찰|낙찰|사업자\s*선정|업체\s*선정|낙찰자\s*(?:선정|결정)|입찰에\s*관한)[^:：]{0,24}(?:종류|방법|방식)/.test(h)) {
      const s = [h, ...next].join(' '); const v = [s.match(/일반\s*경쟁|제한\s*경쟁|지명\s*경쟁|수의\s*계약(?!으로)/)?.[0], s.match(/적격\s*심사|최저\s*(?:가)?\s*(?:낙찰|입찰)|최고\s*(?:가)?\s*(?:낙찰|입찰)|최저\s*(?:가격|가)|협상에\s*의한\s*계약/)?.[0]].filter(Boolean).map((x) => x!.replace(/\s+/g, '').replace(/^최저.*$/, '최저낙찰').replace(/^최고.*$/, '최고낙찰'));
      if (v[1] || (v[0] && !/경쟁/.test(v[0]))) put('method', v.join(' · '), [h, ...next].find((x) => /적격|최저|최고|협상/.test(x)) ?? l);
      else if (/적격|최저|최고|협상/.test(v[0] ?? '')) put('method', v.join(' · '), l);
    }
    const per = /^(?:위탁\s*(?:운영|관리)?\s*(?:계약\s*)?|계약\s*|용역\s*|운영\s*|S\/W\s*이용\(운영\)\s*|이용\s*)기간/;
    if (per.test(h)) { const v = valueAt(lines, i, per); if (/\d\s*(?:년|개월|달)|~|∼|까지/.test(v) && !/종료\s*시|만료\s*(?:시|후)|실적/.test(v.slice(0, 20))) put('period', v.replace(/(\d)\s+(년|개월)/g, '$1$2').split(/\s*※|\s\/\s/)[0], l); }
    const st = /^(?:배치|투입|운영|근무|상주|관리)\s*(?:기준\s*)?인원(?:\s*및\s*근무\s*시간|\s*수)?/;
    if (st.test(h)) { const direct = valueAt(lines, i, st); const v = /\d+\s*(?:명|인)/.test(direct) ? direct : next.find((x) => /\d+\s*(?:명|인)/.test(x)) ?? ''; if (v && !/준수|최저\s*임금/.test(v)) put('staff', HEADISH(v).replace(/^인원\s*(?=\d)/, ''), l === v ? l : `${l} ${/\d+\s*(?:명|인)/.test(l) ? '' : v}`); }
    // 입찰보증금: '입찰금액의 5% 이상 …(보증증권)' — '입찰보증금' 낱말 없이 제출 서류에만 적힌 공고도(부천일루미스테이트)
    if (/입찰\s*보증금/.test(l) || (/입찰\s*(?:금액|가격|가)\s*의/.test(l) && /보증\s*(?:보험)?\s*(?:증권|서)|공제\s*증권/.test(l))) {
      if (/면제|없음|해당\s*없/.test(l) && !pct(l)) put('bond', '없음(면제)', l);
      else if (pct(l) && !/귀속|환수|반환|몰수/.test(l)) put('bond', `입찰금액의 ${pct(l)}% 이상`, l);
    }
    if (/계약\s*(?:이행\s*)?보증금/.test(l) && pct(l)) put('perfBond', `계약금액의 ${pct(l)}%`, l);
    if (/^개찰/.test(h) && !/^개찰\s*장소/.test(h)) { const s = [h, ...next].join('\n'); const w = whenIn(s.slice(0, 160)); if (w) put('opening', `${whenLabel(w.at)}${/^\s*(?:분\s*)?이후/.test(s.slice(w.end)) ? ' 이후' : ''}`, s.split('\n').slice(0, 2).join(' ')); }
    if (/^(?:적격\s*심사\s*)?(?:사업|제안|업체별?\s*(?:사업)?\s*(?:제안)?)\s*(?:서\s*)?(?:설명회|발표회?|프리?젠테이션|P\.?T)/i.test(h)) { const s = [h, ...next].join('\n'); const w = whenIn(s.slice(0, 200)); if (w) put('pt', whenLabel(w.at), s.split('\n').slice(0, 2).join(' ')); }
  });
  const order: TermKind[] = ['method', 'period', 'staff', 'bond', 'perfBond', 'opening', 'pt'];
  return out.sort((a, b) => order.indexOf(a.k) - order.indexOf(b.k));
}
