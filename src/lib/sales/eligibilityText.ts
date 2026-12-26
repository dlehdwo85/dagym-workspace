// 252차 #786(대표 10/29 00:20 "입찰 참가자격 요건(자본금·기술인력·실적 등)이 공고상에 적혀 있다 — 그걸 표기, 지금은 적격심사 같은 입찰 종류가 적혀 있음"):
// 공고문 글에서 '참가자격' 절을 잘라(원문 그대로, 1,500자) 요건 항목을 규칙으로 뽑는다 — AI·비용 없음. 다른 모듈을 불러오지 않는 잎 모듈(시험이 바로 불러 씀)
export type EligItem = { k: 'capital' | 'license' | 'perf' | 'staff' | 'credit' | 'region' | 'briefing' | 'joint' | 'other'; label: string };
/** 저장하는 절 길이 · 264차: 1,500자에서 잘린 절을 AI 에 줄 때 더 긴 절(4,000자) */
export const SEC_MAX = 1500;
export const SEC_LONG = 4000;
const MAX = SEC_MAX;
const ROMAN = 'ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ';
/** 절 머리 — '5. 참가자격' · '8. 입찰참가자격(입찰공고일 현재기준)' · '4. 입찰 참가자격' · '□ 참가자격의 제한' · 'Ⅲ. 입찰참가자격' */
const HEAD = new RegExp(`(?:^|\\n|[ \\t])[ \\t]*(?:(\\d{1,2})[.)]|([${ROMAN}]+)[.)]?|([□■◆◇▣○●◎※▶►]))?[ \\t]*(?:입찰\\s*)?참가\\s*자격(?:\\s*(?:의\\s*)?(?:제한|요건|조건|사항))?`, 'g');
/** 모든 공고에 있는 공통 문구(사업자선정지침 제26조 '해당하지 않는' 사업자) — 화면 한 줄에서는 빼고 원문에만 */
export const COMMON_CLAUSE = /(?:제\s*26\s*조|선정\s*지침|국토교통부\s*고시)[^\n]{0,80}?해당(?:하|되)지\s*않/;
/** 260차(로컬 10/29 13:15 나라장터 '(협상)보령시 파크골프장…'): 나라장터 공고의 공통 자격 문구 — 지방·국가계약법 시행령 제13조·제12조, 시행규칙 제14조, 제31조·제76조 부정당업자 제한,
 *  전자조달 입찰참가자격 등록 — 모든 공고에 있어 한 줄에서는 빼고 원문에만 */
export const G2B_COMMON = /(?:계약에\s*관한\s*법률|계약\s*법)[^\n]{0,40}?시행\s*(?:령|규칙)|시행령\s*제\s*1[23]\s*조|시행규칙\s*제\s*14\s*조|제\s*(?:31|76|92)\s*조|부정당\s*업자|참가\s*자격\s*(?:의\s*)?제한을?\s*받|전자\s*조달\s*시스템[^\n]{0,30}?등록|참가\s*자격\s*(?:을\s*)?등록(?:한|하여야|해야)/;
const commonPart = (x: string) => COMMON_CLAUSE.test(x) || G2B_COMMON.test(x);
/** 262차(로컬 10/29 13:40 나라장터 4건): 한 줄에 쓰면 안 되는 글 — 구분선 기호 · 청렴서약·서약서 문구 · 요건 없이 '아래(다음) 각 호의 자격을 모두 갖춘 자' 같은 머리글 */
const SEP = /[-=─━_~＝－]{4,}/g;
const PLEDGE = /서약|유죄\s*판결|허위로|청렴/;
const LEAD_IN = /^(?:[가-하]\.|\d{1,2}[.)])?\s*(?:(?:아래|다음|위)(?:의)?\s*(?:각\s*(?:호|항|목)\s*(?:의)?\s*)?(?:자격|요건|조건|사항)|(?:모두|다음을|아래를)\s*(?:충족|갖춘|갖추)|(?:각\s*(?:호|항)|어느\s*하나|중\s*하나)에\s*해당)/;

/** 대표 12/25(부천일루미스테이트 '나. 입찰 참가 자격'을 못 찾음): 규칙을 고치면 이미 읽은 열린 공고도 한 번 다시 읽게 하는 판 번호 */
export const ELIG_RULES = 2;
/** 공고문 글 → '참가자격' 절(머리부터 다음 같은 급 번호 머리 앞까지, 최대 1,500자 — max 로 바꿈). 없으면 null */
export function eligibilitySection(text: string | null | undefined, max = MAX): string | null {
  const t = String(text ?? '').replace(/\r\n?/g, '\n').replace(/ /g, ' ').replace(/참[ \t]+가[ \t]*자[ \t]*격|참[ \t]*가[ \t]+자[ \t]+격/g, '참가자격');
  if (!t) return null;
  return sectionByNumber(t, max) ?? sectionByLine(t, max);
}
function sectionByNumber(t: string, max: number): string | null {
  // 본문 안의 '참가자격이 없는 자의 입찰은 무효' 같은 말은 빼고, 머리 꼴(번호·기호로 시작하거나 줄 처음)인 것 중 첫째
  let best: { at: number; num: number | null; roman: string | null; sym: string | null; head: string } | null = null;
  for (const m of t.matchAll(HEAD)) {
    const at = (m.index ?? 0) + (m[0].length - m[0].trimStart().length);
    const lineStart = (m.index ?? 0) === 0 || m[0].startsWith('\n') || t[(m.index ?? 0) - 1] === '\n'; // 번호·기호 없는 머리는 줄 처음일 때만(글이 한 줄로 이어진 공고문도 '5. 참가자격'은 찾음)
    const after = t.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 12);
    if (/^\s*(?:이|을|를|은|는|에|의\s*(?!제한)|과|와|이\s*없|을\s*갖|확인|심사|여부|미달|상실)/.test(after) && !m[1] && !m[2] && !m[3]) continue; // 본문 속 낱말
    if (/^\s*(?:이\s*(?:없|제한|정지)|을\s*(?:갖추지|상실|증명)|에\s*미달|미달|상실|서류)/.test(after)) continue; // 12/25 부산대 RFID '※ 입찰참가 자격이 없는 자가 제안서를 제출한 경우' — 기호·번호로 시작해도 본문 문장
    // 256차(로컬 10/29 08:35 나라장터 'GH 주민공동시설 현황조사' 용역): '○ 입찰참가자격 등록, 나라장터 시스템: 나라장터 콜센터(☎ 1588-0800)' = 등록 절차 안내 — 절 머리 아님
    const nl = t.indexOf('\n', at); const headLine = t.slice(at, nl < 0 ? at + 120 : Math.min(nl, at + 120));
    if (/^\s*(?:등록|신청\s*(?:방법|안내|절차))|^\s*(?:\([^)]{0,20}\))?\s*(?:등록|확인)\s*(?:방법|안내|절차)/.test(after) || /콜센터|☎|고객\s*센터/.test(headLine)) continue;
    // 257차(같은 공고 다시): 문의처 표 '○ 입찰참가자격 및 제안서평가 등 : GH 건설임대처 건설임대시설1부' = 업무별 담당 부서 줄 — 절 머리 아님(쌍점 뒤가 부서·전화로 끝나는 줄)
    if (/[:：]\s*[^\n:：]{0,40}(?:처|팀|부|과|실|센터|본부|담당자?|문의|전화|☎\s*[\d-]*|\d{2,4}-\d{3,4}-\d{4})\s*\d*[\s)）]*$/.test(headLine)) continue;
    const numbered = !!(m[1] || m[2] || m[3]);
    if (!numbered && (best || !lineStart)) continue;
    best = { at, num: m[1] ? Number(m[1]) : null, roman: m[2] ?? null, sym: m[3] ?? null, head: m[0].trim() };
    if (numbered) break;
  }
  if (!best) return null;
  const body = t.slice(best.at);
  let end = Math.min(body.length, max);
  const from = best.head.length + 4;
  const cut = (re: RegExp, ok: (m: RegExpMatchArray) => boolean = () => true) => {
    for (const m of body.slice(from).matchAll(re)) if (ok(m)) { end = Math.min(end, from + (m.index ?? 0)); return; }
  };
  if (best.num != null) cut(/(?:^|\n|\s{2,}|[ \t])(\d{1,2})[.)]\s*(?=[가-힣(「\[])/g, (m) => Number(m[1]) === best!.num! + 1 || (Number(m[1]) > best!.num! && Number(m[1]) <= best!.num! + 3 && /\n/.test(m[0])));
  else if (best.roman) cut(new RegExp(`(?:^|\\n)[ \\t]*[${ROMAN}]+[.)]?\\s*[가-힣]`, 'g'));
  else if (best.sym) cut(new RegExp(`\\n[ \\t]*\\${best.sym}\\s*[가-힣]`, 'g'));
  else cut(/\n[ \t]*(?:\d{1,2}[.)]|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+[.)]?|[□■◆▣])\s*[가-힣]/g);
  const sec = body.slice(0, end).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return sec.length > best.head.length + 2 ? sec.slice(0, max) : null;
}

// ---- 대표 12/25: 번호(1.)·로마자·기호로 시작하지 않는 '참가자격' 머리 ----
const GA = '가나다라마바사아자차카타파하';
type LineMark = { t: string | null; n: number; len: number };
/** 글줄 머리 표시: '3.' · '3)' · '나.' · '나)' · ① · Ⅲ · 기호 */
function lineMark(l: string): LineMark {
  let m = l.match(/^\s*\(?(\d{1,2})\s*([.)])(?!\d)\s*/); if (m) return { t: `num${m[2]}`, n: Number(m[1]), len: m[0].length };
  m = l.match(/^\s*\(?([가나다라마바사아자차카타파하])\s*([.)])\s*/); if (m) return { t: `ga${m[2]}`, n: GA.indexOf(m[1]) + 1, len: m[0].length };
  m = l.match(/^\s*([①-⑳])\s*/); if (m) return { t: 'circle', n: m[1].charCodeAt(0) - 0x245f, len: m[0].length };
  m = l.match(/^\s*([ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ])[.)]?\s*/); if (m) return { t: 'roman', n: m[1].charCodeAt(0) - 0x215f, len: m[0].length };
  m = l.match(/^\s*제\s*(\d{1,2})\s*[조항]\s*/); if (m) return { t: 'jo', n: Number(m[1]), len: m[0].length };
  m = l.match(/^\s*[□■◆◇▣○●◎※▶►•·∙‣￭▪–-]\s*/); if (m) return { t: 'sym', n: 0, len: m[0].length };
  return { t: null, n: 0, len: 0 };
}
/** 머리 글(번호 뗀 것)이 '참가자격' 제목인가 — 빈칸·괄호·쌍점 뒤는 빼고 봄. '입찰 참가 자격' · '견적서 제출 참가자격(아래 모두 충족)' · '견적 제출 자격' · '계약상대자의 자격 조건' · '응찰 자격' · '참가 조건' */
const TITLE = /^(?:[가-힣]{0,12}?(?:참가|참여|응찰|신청|응모|지원|투찰|제출|입찰|수탁자?|사업자|운영자|업체|계약상대자)(?:자|업체|사업자|업자)?의?)?자격(?:요건|조건|기준|제한|사항|및제한|및조건|및요건|에관한사항|의제한)*(?:및[가-힣]{2,8})?$|^(?:입찰|견적)?(?:참가|참여|응찰)(?:자|업체)?의?(?:조건|요건)$/;
const TITLE_NOT = /등록|확인|증명|서류|심사|평가|상실|취득|강사|이용자|회원|입주자|근무자|직원|배상|서식|양식/;
export function isEligTitle(line: string): boolean {
  const l = line.slice(lineMark(line).len); const head = l.split(/[:：]/)[0].replace(/[(（\[【][^)）\]】]*[)）\]】]?/g, '');
  const c = head.replace(/[\s·ㆍ,.\]】)]/g, ''); if (c.length < 3 || c.length > 24 || TITLE_NOT.test(c.split('및')[0])) return false;
  return TITLE.test(c) && !(/^자격$/.test(c));
}
/** 줄 단위로 머리를 찾아 자름 — 끝: 같은 급의 다음 차례, 그 머리를 품은 더 큰 번호의 다음 차례, 번호가 안 보이는 문서(자동 번호)는 '가.' 가 다시 시작되는 묶음의 제목 앞 */
function sectionByLine(t: string, max: number): string | null {
  const lines = t.split('\n'); let pick: { i: number; m: LineMark; parent: LineMark | null } | null = null;
  let parent: LineMark | null = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lineMark(lines[i]);
    if (isEligTitle(lines[i])) {
      const inline = /[:：]\s*\S{4,}/.test(lines[i]); const next = lines.slice(i + 1).find((x) => x.trim()) ?? '';
      if ((inline || next.trim()) && !/콜센터|☎|고객\s*센터|\d{2,4}-\d{3,4}-\d{4}/.test(lines[i])) { pick = { i, m, parent: m.t && /^(?:num|roman|jo)/.test(m.t) ? null : parent }; break; }
    }
    if (m.t && /^(?:num\.|roman|jo)$/.test(m.t)) parent = m;
  }
  if (!pick) return null;
  const { i, m, parent: up } = pick; let end = lines.length; let gaSeen = false; let lastPlain = -1;
  for (let j = i + 1; j < lines.length; j++) {
    const x = lineMark(lines[j]); if (!lines[j].trim()) continue;
    if (m.t && m.t !== 'sym' && x.t === m.t && x.n > m.n && x.n <= m.n + 3) { end = j; break; }
    if (up && x.t === up.t && x.n > up.n && x.n <= up.n + 3) { end = j; break; }
    if (m.t === 'sym' && x.t === 'sym' && lines[j].trim()[0] === lines[i].trim()[0]) { end = j; break; }
    if (!m.t) {
      if (x.t === 'num.' || x.t === 'roman') { end = j; break; }
      if (x.t === 'ga.' && x.n === 1 && gaSeen) { end = lastPlain > i ? lastPlain : j; break; }
      if (x.t === 'ga.') { gaSeen = true; lastPlain = -1; } else if (!x.t && lines[j].trim().length <= 30) lastPlain = j;
    }
  }
  const sec = lines.slice(i, end).join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return sec.length > lines[i].trim().length || /[:：]\s*\S{4,}/.test(lines[i]) ? sec.slice(0, max) : null;
}

/** 259차(로컬 10/29 10:10 나라장터 '(협상)보령시 파크골프장…' — 협상(제안서)·직찰 공고는 API 에 입찰 마감 칸(bidClseDt)이 없음): 공고문 글 → 제안서·입찰서 제출 마감 일시.
 *  '제안서 제출 마감: 2026. 11. 10.(화) 18:00' · '입찰서 제출기간 2026.11.03.(화) 09:00 ~ 2026.11.10.(화) 18:00까지'(끝 날짜) · '접수 기한 2026년 11월 10일(화) 오후 5시'.
 *  참가자격 등록·참가신청·공동수급·현장설명·질의·개찰 줄은 뺌. 날짜 줄에 없으면 바로 다음 줄(표 칸)까지. posted(공고일)가 있으면 그날~200일 안만. 없으면 null */
const DL_LABEL = /(?:(?:제안\s*서|입찰\s*서|가격\s*(?:입찰|제안)\s*서|제안\s*서류|입찰\s*서류|서류)\s*(?:의\s*)?(?:제출|접수|투찰)|(?:전자\s*)?입찰|투찰|제출|접수)\s*(?:마감\s*일시|마감|기한|기간|일시)/g;
const DL_SKIP = /참가\s*자격\s*(?:등록|신청)|참가\s*신청|공동\s*수급|현장\s*설명|질의|이의\s*신청|사전\s*심사|개찰|낙찰/;
const DL_DATE = /(20\d{2})\s*(?:[.\-/]|년)\s*(\d{1,2})\s*(?:[.\-/]|월)\s*(\d{1,2})\s*(?:일|\.)?\s*(?:\(\s*[월화수목금토일]\s*\)|[월화수목금토일]요일)?\s*(?:(오전|오후)\s*)?(?:(\d{1,2})\s*(?::|시)\s*(\d{2})?\s*분?)?/g;
export function docDeadline(text: string | null | undefined, posted?: string | null): { at: string; label: string } | null {
  const t = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  const lo = /^\d{4}-\d{2}-\d{2}/.test(String(posted ?? '')) ? String(posted).slice(0, 10) : null;
  const hi = lo ? new Date(Date.parse(`${lo}T12:00:00+09:00`) + 200 * 864e5).toISOString().slice(0, 10) : null;
  const dates = (s: string) => [...s.matchAll(DL_DATE)].map((d) => {
    let h = d[5] != null ? Number(d[5]) : null; if (h != null && d[4] === '오후' && h < 12) h += 12;
    const ymd = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`;
    return { ymd, iso: `${ymd}T${h != null && h <= 24 ? String(Math.min(h, 23)).padStart(2, '0') : '23'}:${h != null && h <= 24 ? (d[6] ?? '00').padStart(2, '0') : '59'}:00+09:00`, end: (d.index ?? 0) + d[0].length };
  }).filter((d) => !Number.isNaN(Date.parse(d.iso)) && (!lo || (d.ymd >= lo && d.ymd <= hi!)));
  let best: { prio: number; at: string; label: string } | null = null;
  for (const m of t.matchAll(DL_LABEL)) {
    const at = m.index ?? 0; const ls = t.lastIndexOf('\n', at) + 1; const le0 = t.indexOf('\n', at); const le = le0 < 0 ? t.length : le0;
    const line = t.slice(ls, le); if (DL_SKIP.test(line)) continue;
    const rest = t.slice(at + m[0].length, le);
    let ds = dates(rest);
    if (!ds.length && le < t.length) { const ne0 = t.indexOf('\n', le + 1); const next = t.slice(le + 1, ne0 < 0 ? t.length : ne0); if (!DL_SKIP.test(next)) ds = dates(next.slice(0, 120)); }
    if (!ds.length) continue;
    const range = ds.length > 1 && /~|∼|부터|까지|-\s*20\d{2}/.test(rest);
    const d = range ? ds[ds.length - 1] : ds[0];
    const prio = /제안|입찰\s*서|투찰|가격/.test(m[0]) ? 0 : /입찰/.test(m[0]) ? 1 : 2;
    if (!best || prio < best.prio) best = { prio, at: d.iso, label: line.replace(/\s+/g, ' ').trim().slice(0, 80) };
    if (prio === 0) break;
  }
  return best ? { at: best.at, label: best.label } : null;
}
/** 257차: jsonb 가 받지 않는 글자(NUL·짝 없는 서로게이트 — 한글 hwp 를 글자 단위로 읽거나 1,500자에서 자를 때 생길 수 있음)를 지움. 하나라도 있으면 저장이 통째로 실패해 공고가 '아직 안 읽음'으로 남았음 */
export function jsonSafe<T extends string | null | undefined>(v: T): T {
  return (typeof v === 'string' ? v.replace(/\u0000/g, '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '') : v) as T;
}
const one = (s: string) => s.replace(/\s+/g, ' ').trim();
/** 12/25(검암역 '라. 자 본 금 : 5억원 이상'): 글자 사이를 띄운 낱말 붙이기 */
const tight = (s: string) => s.replace(/(?<![가-힣])자\s+본\s+금(?![가-힣])/g, '자본금').replace(/(?<![가-힣])실\s+적(?![가-힣])/g, '실적').replace(/(?<![가-힣])면\s+허(?![가-힣])/g, '면허');
/** 등록·면허 — 자주 나오는 이름(업종 중립: 회사 이름 아님) + 'OO공사업·OO사업자·OO관리업' 꼴 */
const LIC_WORDS = ['주민운동시설 위탁운영 등록', '체육시설업', '소프트웨어사업자', '정보통신공사업', '전기공사업', '소방시설공사업', '소방시설관리업', '경비업', '주택관리업', '실내건축공사업', '시설물유지관리업', '기계설비공사업',
  '건물위생관리업', '엔지니어링사업자', '직접생산확인', '정보보호전문서비스', '전문건설업', '종합건설업', '조경공사업', '승강기', '위탁급식업', '식품접객업'];
const STAFF_WORDS = ['심폐소생술', '건강운동관리사', '정보처리기사', '정보통신기사', '전기기사', '소방설비기사', '전기산업기사', '기술자', '기술인력', '전문인력', '관리사무소장', '주택관리사'];
/** 대표 11/27(로컬 — 요약이 급수를 지움: '생활스포츠지도사 2급 이상의 직원 5인 이상' → '스포츠지도사 5명 이상', 강화 서희스타힐스는 '1급 이상 … 1인 이상 보유한 업체일 것'인데 2급 공고와 구분이 안 됨):
 *  체육 지도 자격(생활스포츠지도사·생활체육지도자·스포츠지도사·체육지도자)은 급수·인원·4대보험·필수 여부를 그대로 — '생활스포츠지도사 1급 1명 이상(필수)', '생활스포츠지도사 2급 이상 5명 이상(4대보험)'.
 *  이름은 원문 그대로(빈칸만 뺌) */
export type SportReq = { name: string; grades: number[]; orMore: boolean; count: number | null; insured: boolean; required: boolean; bonus: boolean };
const SPORT_RE = /(생활\s*(?:스포츠|체육)\s*지도(?:사|자)|스포츠\s*지도사|체육\s*지도자)/g;
export function sportReqs(section: string | null | undefined): SportReq[] {
  const t = one(String(section ?? '')); const out: SportReq[] = [];
  for (const m of t.matchAll(SPORT_RE)) {
    const at = (m.index ?? 0) + m[0].length;
    const end = t.slice(at).search(/[.;]|※|\s[가-하]\.\s|\s\d{1,2}\)\s/); const clause = t.slice(at, end < 0 ? at + 90 : at + Math.min(end, 90));
    const head = t.slice(Math.max(0, (m.index ?? 0) - 30), m.index ?? 0).split(/[.;]|※/).pop() ?? '';
    const name = m[0].replace(/\s+/g, ''); // 원문 이름 그대로(빈칸만 뺌) — 생활체육지도자(예전 이름)도 같은 자격으로 대조
    const g = clause.match(/^[^.;]{0,8}?([123])\s*급(?:\s*(이상)|\s*(?:또는|이나|혹은|·|,|및|\/)\s*([123])\s*급(?:\s*(이상))?)?/);
    // 로컬 11/27 15번(나노시티역롯데캐슬 '2급 이상 생활스포츠지도사 5인 이상'): 급수가 이름 앞에 온 문장
    const pg = g ? null : t.slice(Math.max(0, (m.index ?? 0) - 14), m.index ?? 0).match(/([123])\s*급\s*(이상)?\s*(?:의\s*)?$/);
    const grades = g ? [Number(g[1]), ...(g[3] ? [Number(g[3])] : [])] : pg ? [Number(pg[1])] : [];
    const c = clause.match(/(\d+)\s*(?:명|인)\s*(이상)?/);
    const bonus = /가점|우대|가산/.test(clause);
    out.push({ name, grades, orMore: !!(g?.[2] || g?.[4] || pg?.[2]) && Math.max(...grades) > 1, count: c ? Number(c[1]) : null, insured: /4\s*대\s*보험/.test(clause + head), bonus,
      required: !bonus && /필수|반드시|보유한?\s*(?:업체|자)\s*(?:일|이어야|여야)|(?:일|할)\s*것|하여야|이어야/.test(clause) });
  }
  // 같은 자격·급수는 하나로(인원·조건이 있는 쪽)
  const seen = new Map<string, SportReq>();
  for (const r of out) { const k = `${r.name}|${r.grades.join(',')}|${r.orMore}`; const p = seen.get(k); if (!p || (!p.count && r.count)) seen.set(k, { ...r, insured: r.insured || !!p?.insured, required: r.required || !!p?.required }); }
  return [...seen.values()];
}
export const sportLabel = (r: SportReq) => `${r.name}${r.grades.length ? ` ${r.grades.join('·')}급${r.orMore ? ' 이상' : ''}` : ''}${r.count ? ` ${r.count}명 이상` : ''}${r.insured ? '(4대보험)' : r.required ? '(필수)' : r.bonus ? '(우대)' : ''}`;
/** 회사 자격 표(영업 맞춤 설정 — 비어 있으면 대조 안 함): 체육 지도 자격 1급·2급 인원, 자본금(억 원) */
export type CompanyQuals = { sport1?: number | null; sport2?: number | null; capitalEok?: number | null };
/** 공고 참가자격 절 ↔ 회사 자격 표 — 모자란 것(숨기지 않고 카드에 표시만, 대표 11/07 '공고는 계속 보이게') */
export function qualGaps(section: string | null | undefined, q: CompanyQuals | null | undefined): string[] {
  if (!q || !section) return [];
  const out: string[] = []; const known = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  for (const r of sportReqs(section)) {
    if (!r.grades.length || r.bonus) continue;
    const need = r.count ?? 1; const min = Math.min(...r.grades), max = Math.max(...r.grades);
    const only1 = max === 1 && !(r.orMore && min > 1); // '1급'·'1급 이상' = 1급만
    if (only1 && known(q.sport1) && q.sport1 < need) out.push(q.sport1 === 0 ? `${r.name} 1급 없음` : `${r.name} 1급 ${need - q.sport1}명 부족`);
    else if (!only1 && max <= 2 && known(q.sport1) && known(q.sport2) && q.sport1 + q.sport2 < need) out.push(`${r.name} 2급 이상 ${need - q.sport1 - q.sport2}명 부족`);
  }
  const cap = one(section).match(/자본금[^.;]{0,24}?(\d+(?:[.,]\d+)?)\s*(억|천만|백만)\s*원?\s*(이상|초과)?/);
  if (cap && known(q.capitalEok)) { const need = Number(cap[1].replace(',', '.')) * (cap[2] === '억' ? 1 : cap[2] === '천만' ? 0.1 : 0.01); if (q.capitalEok < need) out.push(`자본금 ${cap[1]}${cap[2]} 미만`); }
  return [...new Set(out)];
}
/** 절 → 요건 항목(자본금·등록·면허·실적·인력·신용등급·지역·현장설명 참가·공동도급). 공통 문구(제26조)만 있으면 [] */
/** 낱말이 나오는 모든 자리가 참가 제한 사유 문장(…에 해당하지 않는 자 · 배우자·직계·임원인 업체) 안인지 */
function restrictOnly(t: string, w: string): boolean {
  const at = [...t.matchAll(new RegExp(w, 'g'))].map((x) => x.index ?? 0); if (!at.length) return false;
  return at.every((i) => { const a = Math.max(t.lastIndexOf('. ', i), t.search(/./) - 1); const seg = t.slice(Math.max(0, a), i + 80).split(/\s[가-하]\.\s/).pop() ?? '';
    return /제한\s*사유|해당하지\s*않|배우자|직계|임원인|결격/.test(seg); });
}
/** 로컬 11/27 29번(검암역 '업태에 소프트웨어 개발 · 공급 또는 정보 통신 서비스가 포함된 자'): 사업자등록 업태 요건 */
function bizTypeOf(t: string): string | null {
  const m = t.match(/업\s*태(?:\s*\(종목\))?\s*(?:에|가|로|은|는)?\s*[「"']?([^.;「」"']{3,50}?)[」"']?\s*(?:이|가|을|를)?\s*(?:포함된|포함되어|등록된|등재된|인)\s*(?:자|업체|사업자|법인)/);
  if (!m) return null;
  return one(m[1]).replace(/\s*[·ㆍ]\s*/g, '·').replace(/정보\s*통신/g, '정보통신').replace(/\s*(?:이|가)$/, '').slice(0, 40);
}
export function eligibilityItems(section: string | null | undefined): EligItem[] {
  const t = tight(one(String(section ?? ''))); if (!t) return [];
  const out: EligItem[] = baseItems(t);
  // 12/25: 실적 요건은 항목(줄)마다 — '다. 5개 단지 이상' + '라. 2,000세대 이상 … 최근 5년 3개 단지 이상'처럼 나눠 적힌 것이 하나만 나오거나 뒤 문장과 붙던 것(광명자이더샵포레나)
  const cl = clauses(section); const perfs = [...new Set(cl.map(perfOf).filter((x): x is string => !!x))].slice(0, 3);
  if (perfs.length) { const at = out.findIndex((x) => x.k === 'perf'); const rest = out.filter((x) => x.k !== 'perf'); rest.splice(at < 0 ? rest.length : at, 0, ...perfs.map((label) => ({ k: 'perf' as const, label }))); out.splice(0, out.length, ...rest); }
  // 12/25: 정해진 종류가 아닌 짧은 요건도 빠뜨리지 않음 — '기술지원확약서 제출 가능 업체'(진천청구타운) · '사업자등록증상 … 사업을 영위하는 업체'(위례더힐55)
  if (!/(?:중|가운데)\s*하나(?:에|의|를|\s|$)|택\s*일/.test(t)) for (const c of cl) if (out.filter((x) => x.k === 'other').length < 3 && otherReq(c)) out.push({ k: 'other', label: c.length > 60 ? `${c.slice(0, 59)}…` : c });
  return out;
}
/** 절 → 항목(줄) 단위 글 — 번호·기호로 시작하는 줄부터 다음 것 앞까지(접힌 줄은 이어 붙임), 머리표와 ※ 안내는 뺌. 첫 줄(절 머리)은 쌍점 뒤만 */
function clauses(section: string | null | undefined): string[] {
  const out: string[] = []; let skip = false;
  tight(String(section ?? '')).split(/\n|(?=\s[가-하]\.\s)/).forEach((l, i) => {
    if (!l.trim()) return; const m = lineMark(l); const body = one(l.slice(m.len));
    if (i === 0 && /자격|조건|요건/.test(body.slice(0, 30))) { const v = body.match(/[:：]\s*(.+)$/)?.[1]; if (v) out.push(one(v)); return; }
    if (/^\s*※/.test(l)) { skip = true; return; }
    if (m.t) { skip = false; out.push(body); } else if (!skip) { if (out.length) out[out.length - 1] = one(`${out[out.length - 1]} ${body}`); else out.push(body); }
  });
  return out.map((c) => c.replace(/\s*※.*$/, '').trim()).filter(Boolean);
}
/** 다른 종류로 안 잡힌 짧은 요건 문장인가 — 공통 문구·서약·머리글·절차 안내·제한 사유는 뺌 */
function otherReq(c: string): boolean {
  if (c.length < 8 || c.length > 110 || commonPart(c) || PLEDGE.test(c) || LEAD_IN.test(c) || /해당(?:하|되)지\s*(?:않|아니)|결격|제한\s*사유|서류|무효|책임|문의|☎|참조|인정하지|입증|보증금|각\s*(?:호|항|목)|모두\s*(?:갖|충족)|입찰서|나라장터|이용자\s*등록|입찰에\s*참[가여]/.test(c)) return false;
  return /(?:업체|업자|사업자|법인|단체|자)(?:\s*(?:일\s*것|이어야\s*(?:함|한다)|에\s*한함))?\.?$/.test(c) && !baseItems(c).length && !perfOf(c);
}
/** 실적 요건 한 문장 → '실적 최근 5년 1,000세대 이상 5개 단지 이상 주민공동시설 위탁관리(공고일 기준)' */
function perfOf(c: string): string | null {
  if (!(/실적|(?:수행|운영)\s*경험/.test(c) || /최근\s*\d+\s*년[^.]{0,60}\d+\s*건/.test(c)) || !new RegExp(UNIT).test(c) || /인정하지\s*(?:않|아니)|중복\s*인정/.test(c)) return null;
  const old = baseItems(c).find((x) => x.k === 'perf')?.label ?? null;
  const num = (re: RegExp) => [...c.matchAll(re)].map((m) => ({ n: m[1], u: one(m[2]).replace(/\s/g, ' '), more: !!m[3] }));
  const hh = num(/(\d[\d,]*)\s*(세대)\s*(?:규모\s*)?(이상)?/g)[0]; const cnt = num(/(\d[\d,]*)\s*(개\s*단지|건|개소|단지|곳|회|개)\s*(?:현장\s*)?(이상)?/g).filter((x) => !/^20\d\d$/.test(x.n)).pop();
  const flat = (x: string) => x.replace(/\s/g, '');
  const whole = !!old && !/※|[가-하]항|인\s*업체|인\s*자$|\($/.test(old) && (!hh || flat(old).includes(`${hh.n}세대`)) && (!cnt || flat(old).includes(flat(`${cnt.n}${cnt.u}`)));
  if (whole) return old;
  if (!hh && !cnt) return null;
  const per = c.match(/(최근|과거)?\s*(\d+)\s*년\s*(간|이내|동안|내)/); const basis = /마감일?\s*(?:현재|기준|로?부터)/.test(c) ? '마감일 기준' : /공고일\s*(?:현재|기준|로?부터)/.test(c) ? '공고일 기준' : null;
  const subj = one(c.replace(/^(?:(?:사업|업무|용역|공사|운영)\s*)?실적\s*[:：]\s*/, '').replace(/실적.*$/, ' ').replace(/(?:입찰\s*)?(?:서\s*)?(?:제출\s*)?(?:공고일|마감일)\s*(?:현재|기준|로?부터|까지|전일)?\s*(?:로?부터)?/g, ' ')
    .replace(/(?:최근|과거)?\s*\d+\s*년\s*(?:간|이내|동안|내)/g, ' ').replace(/\d[\d,]*\s*(?:세대|개\s*단지|건|개소|단지|곳|회|개)\s*(?:규모\s*)?(?:이상)?(?:의|인|을|를|이)?/g, ' ').replace(/\([^)]{0,20}\)/g, ' ').replace(/[,;]/g, ' '))
    .replace(/(\S+)(?: \1)+/g, '$1').replace(/^(?:의|을|를|이|가|이상)\s+/, '').replace(/\s*(?:인|한|된)?\s*(?:업체|업자|자)$/, '').replace(/\s*(?:의|을|를|이|가|한|된)$/, '');
  const done = /완료/.test(c) && !/완료/.test(subj) ? ' 완료' : '';
  return `실적 ${[per ? `${per[1] ?? ''} ${per[2]}년`.trim() : null, hh && `${hh.n}세대${hh.more ? ' 이상' : ''}`, cnt && `${cnt.n}${cnt.u}${cnt.more ? ' 이상' : ''}`, `${subj.slice(0, 40)}${done}`.trim()].filter(Boolean).join(' ')}${basis ? `(${basis})` : ''}`;
}
const UNIT = '\\d[\\d,]*\\s*(?:개\\s*)?(?:건|개소|단지|회|세대|곳|개)\\s*(?:이상)?';
function baseItems(t: string): EligItem[] {
  const out: EligItem[] = [];
  const cap = t.match(/자본금[^.;]{0,24}?(\d+(?:[.,]\d+)?)\s*(억|천만|백만)\s*원?\s*(이상|초과)?/);
  if (cap) out.push({ k: 'capital', label: `자본금 ${cap[1]}${cap[2]}${cap[3] ? ' 이상' : ''}` });
  const lic = new Set<string>();
  // 256차(로컬 10/29 08:35 '주택관리업' 거짓 면허): 「주택관리업자 및 사업자 선정지침」 같은 지침·고시 이름 안 낱말은 면허로 안 봄
  const tl = t.replace(/「[^」]{0,80}」/g, ' ').replace(/[가-힣]+\s*(?:및\s*[가-힣]+\s*)?선정\s*지침/g, ' ');
  for (const w of LIC_WORDS) if (tl.replace(/\s/g, '').includes(w.replace(/\s/g, ''))) lic.add(w === '주민운동시설 위탁운영 등록' ? '주민운동시설 위탁운영 등록업체' : w);
  for (const m of tl.matchAll(/([가-힣]{2,10}(?:공사업|사업자|관리업|용역업|엔지니어링업|대행업))(?=\s*(?:등록|면허|허가|신고|,|·|및|를|을|\(|\)|$))/g)) if (![...lic].some((x) => x.includes(m[1]) || m[1].includes(x)) && !/^(?:해당|모든|입찰|참가|당해|기타)/.test(m[1])) lic.add(m[1]);
  if (lic.size) { const names = [...lic]; out.push({ k: 'license', label: `${names.join('·')}${/면허/.test(t) && !names.some((n) => /등록업체$/.test(n)) ? ' 면허' : ''}` }); }
  const biz = bizTypeOf(t); if (biz) out.push({ k: 'license', label: `업태 ${biz}` });
  // 실적 — ① 'N년(간) … N개 단지 이상 (위탁)운영 실적'(숫자가 '실적' 앞, 252차 운영 hwp·hwpx 공고문) ② '최근 N년간 공사 실적 N건'·'실적 … N건'
  const p1 = t.match(new RegExp(`((?:최근|과거|현재로부터|공고일\\s*(?:현재|기준)(?:로부터)?)?\\s*\\d+\\s*년\\s*(?:간|이내|동안|내)?)\\s*([^.;]{0,40}?)(${UNIT})\\s*([^.;]{0,24}?)\\s*(?:의\\s*)?실적`));
  if (p1) {
    const per = p1[1].replace(/현재로부터|공고일\s*(?:현재|기준)(?:로부터)?/g, '').replace(/(\d+)\s*년\s*(?:간|동안)/, '$1년').trim();
    // 256차(로컬 10/29 08:35 '… 위탁운영 완료실적이 3 건 이상'): '실적' 뒤 건수도 붙임('완료'·'완료실적만 인정'은 원문에만)
    const cnt = t.slice((p1.index ?? 0) + p1[0].length, (p1.index ?? 0) + p1[0].length + 16).match(/^\s*(?:이|가|은|는)?\s*(\d[\d,]*)\s*(건|개소|단지|회|곳|개)\s*(이상)?/);
    // 로컬 11/27 16번(남위례역아테라 '입찰 마감일 현재 … 운영 완료 실적'): '완료'(운영 중인 계약은 불인정)·기준일(마감일·공고일 현재)은 자격 판단을 바꾸는 말이라 줄에 남김 · ' 의' 앞 빈칸 없앰
    const pre = `${t.slice(Math.max(0, (p1.index ?? 0) - 16), p1.index ?? 0)} ${p1[1]}`;
    const basis = /마감일?\s*(?:현재|기준|로?부터)/.test(pre) ? '마감일 기준' : /공고일\s*(?:현재|기준|로?부터)/.test(pre) ? '공고일 기준' : null;
    const base = one(`실적 ${per} ${p1[2]} ${p1[3]} ${p1[4]}`).replace(/\s+의(?=\s|$)/g, '의').replace(/\s*(?:이|가|의|을|를)$/, '').replace(/(\d)\s+(건|개소|단지|회|세대|곳|개)/g, '$1$2').slice(0, cnt ? 52 : 60);
    out.push({ k: 'perf', label: `${cnt ? `${base} ${cnt[1]}${cnt[2]}${cnt[3] ? ' 이상' : ''}` : base}${basis ? `(${basis})` : ''}` });
  } else {
    const perf = t.match(new RegExp(`((?:최근|과거)\\s*\\d+\\s*년\\s*(?:간|이내|동안)?[^.;]{0,40}?${UNIT})`)) ?? t.match(new RegExp(`(실적[^.;]{0,50}?${UNIT})`));
    if (perf && /실적|수행|위탁\s*운영|용역|공사/.test(perf[1] + t.slice(Math.max(0, (perf.index ?? 0) - 15), perf.index ?? 0) + t.slice((perf.index ?? 0) + perf[0].length, (perf.index ?? 0) + perf[0].length + 20))) out.push({ k: 'perf', label: `실적 ${one(perf[1].replace(/(?:사업\s*)?실적\s*[:：]?\s*/g, ' ').replace(/(\d+)\s*년\s*간/, '$1년').replace(/\s*이상$/, ' 이상'))}` });
  }
  const staff: string[] = sportReqs(t).slice(0, 2).map(sportLabel);
  for (const w of STAFF_WORDS) {
    const m = t.match(new RegExp(`${w}[^.;]{0,20}?(\\d+)\\s*(?:명|인)\\s*(이상)?`));
    if (staff.some((x) => x.includes(w))) continue; // '생활체육지도자' 안의 '체육지도자'
    // 로컬 11/27 29번(검암역 '라. 지침에서 정한 참가 제한 사유(… 관리사무소장의 배우자ㆍ직계존비속이 임원인 업체 등)에 해당하지 않는 자'): 제한 사유 문장 속 낱말은 요건이 아님
    if (!m && t.includes(w) && restrictOnly(t, w)) continue;
    const inc = t.match(new RegExp(`((?:특급|고급|중급|초급)\\s*)?${w}\\s*(\\d+)\\s*(?:명|인)\\s*(?:이상\\s*)?포함\\s*(?:하여\\s*)?(?:총\\s*)?(\\d+)\\s*(?:명|인)\\s*(이상)?`)); // 12/25(검암역 '고급 기술자 1명 포함 5명 이상'): 총원까지
    const inp = t.match(new RegExp(`((?:특급|고급|중급|초급)\\s*)?${w}\\s*\\(([^)]{0,20}포함)\\)\\s*(\\d+)\\s*(?:명|인)\\s*(이상)?`)); // '고급기술자(특급1인 포함) 4인 이상'
    if (inp) { staff.push(`${(inp[1] ?? '').trim()}${w} ${inp[3]}명${inp[4] ? ' 이상' : ''}(${one(inp[2])})`); continue; }
    if (inc) { staff.push(`${(inc[1] ?? '').trim()}${inc[1] ? ' ' : ''}${w} ${inc[2]}명 포함 ${inc[3]}명${inc[4] ? ' 이상' : ''}`); continue; }
    if (m) staff.push(`${w} ${m[1]}명${m[2] ? ' 이상' : ''}`);
    else if (t.includes(w) && !staff.some((x) => x.includes(w)) && !/기술자|기술인력|전문인력/.test(w)) staff.push(w);
  }
  if (staff.length) out.push({ k: 'staff', label: staff.slice(0, 3).join('·') });
  const cr = t.match(/신용\s*(?:평가\s*)?등급[^.;]{0,12}?([A-D]{1,3}[+-]?0?)\s*(?:등급\s*)?(이상)/);
  if (cr) out.push({ k: 'credit', label: `신용등급 ${cr[1]} 이상` });
  const rg = t.match(/([가-힣]{2,8}(?:특별시|광역시|특별자치시|특별자치도|도|시|군))\s*(?:내|관내)?\s*(?:에\s*)?(?:주된\s*영업소|본사|본점|사업장)?\s*(?:를|가|이)?\s*(?:소재|둔|두고|있는)/);
  if (rg && !/^(?:입찰|해당|공고|현재)/.test(rg[1])) out.push({ k: 'region', label: `${rg[1]} 소재` });
  if (/현장\s*설명(?:회)?에?\s*(?:참가|참석|참여)\s*(?:한|하여|업체|자(?![가-힣]))/.test(t)) out.push({ k: 'briefing', label: '현장설명 참가 업체' });
  const jt = t.match(/공동\s*(?:도급|수급|계약)[^.;]{0,15}?(불가|불허|허용하지\s*않|금지|가능|허용)/);
  if (/소기업|소상공인/.test(t) && /확인서/.test(t)) out.push({ k: 'other', label: '소기업·소상공인 확인서' });
  const cert = ['HACCP', 'ISO'].filter((w) => t.includes(w)); if (cert.length && /인증/.test(t)) out.push({ k: 'other', label: `${cert.join(/HACCP\s*(?:또는|이나|,)\s*ISO/.test(t) ? ' 또는 ' : '·')} 인증` });
  if (jt) out.push({ k: 'joint', label: /불가|불허|않|금지/.test(jt[1]) ? '공동도급 불가' : '공동도급 가능' });
  return out;
}
/** 262차: 요건이 있는데 항목으로 못 뽑은 공고 — 원문 첫 문장 대신(원문은 펼치기에) */
export const ELIG_NO_ITEMS = '요건을 항목으로 못 뽑음 — 원문 보기';
/** 262차: 규칙으로 못 뽑아 빠른 AI 가 원문 절에서 항목을 정리한 것 — 한 줄 옆 안내 */
export const AI_ITEMS_NOTE = 'AI 가 정리 — 원문 확인';
/** 화면 한 줄 — 뽑은 요건(자본금 → 실적 → 등록·면허 → 인력 → 신용 → 지역 → 현장설명 → 공동도급 → 그 밖), 못 뽑았으면 공통 문구·구분선·서약·머리글을 뺀 짧은 원문(40자까지), 길면 ELIG_NO_ITEMS · 공통 문구뿐이면 null */
export function eligibilityLine(items: EligItem[], section: string | null | undefined, extra: string[] = []): string | null {
  const order: EligItem['k'][] = ['capital', 'perf', 'license', 'staff', 'credit', 'region', 'briefing', 'joint', 'other'];
  const parts = [...order.flatMap((k) => items.filter((x) => x.k === k).map((x) => x.label)), ...extra.filter(Boolean)];
  if (parts.length) return parts.join(' · ').slice(0, 240);
  // 260차: 공통 문구가 섞인 줄은 쉼표·'갖추고' 단위로 나눠 공통 부분만 뺌(뒤에 붙은 진짜 요건은 남김)
  const strip = (x: string) => (commonPart(x) ? x.split(/(?<=,|갖추고|있고|하고|이며|로서|로써)\s+/).filter((c) => !commonPart(c)).join(' ').replace(/^[가-하]\.\s*$/, '').trim() : x);
  const pieces = String(section ?? '').split(/\n|(?=\s[가-하]\.\s)|(?=‣|•)/).map((x) => one(x.replace(SEP, ' '))).map(strip)
    .filter((x) => x && !/^[가-하]\.$/.test(x) && !/^\d{1,2}[.)]$/.test(x) && !/^(?:\d{1,2}[.)]\s*)?(?:입찰\s*)?참가\s*자격/.test(x) && !/콜센터|☎|등록\s*방법/.test(x));
  const rest = pieces.filter((x) => !PLEDGE.test(x) && !(LEAD_IN.test(x) && x.length < 70));
  if (!rest.length) return pieces.length ? ELIG_NO_ITEMS : null; // 서약·머리글만 남았으면 요건은 표·뒤쪽에 — 공통 자격으로 말하지 않음
  const joined = rest.length === 1 ? rest[0].replace(/^(?:[가-하]\.|\d{1,2}[.)]|[-–·○●▪])\s*/, '') : rest.join(' '); // 12/25: 한 줄뿐이면 '나. ' 머리표 뺌
  return joined.length <= 40 ? joined : ELIG_NO_ITEMS; // 262차(로컬 10/29 13:40): 긴 원문 첫 문장을 한 줄에 쓰지 않음
}
/** 262차: 빠른 AI 로 항목을 정리할 공고 — 규칙으로 항목을 하나도 못 뽑았고 공통 문구뿐도 아님(나라장터 API 업종·지역과 무관) */
export function needsAiItems(text: string | null | undefined): boolean {
  if (!text || eligibilityLine([], text) !== ELIG_NO_ITEMS) return false;
  const items = eligibilityItems(text); if (items.some((x) => x.k !== 'other')) return false;
  return items.length < Math.max(1, clauses(text).filter((c) => !commonPart(c) && !PLEDGE.test(c) && !LEAD_IN.test(c)).length); // 12/25: 짧은 요건을 규칙으로 다 옮겼으면 AI 안 부름, 남은 줄이 있으면 부름
}
/** 저장한 절의 지문(브라우저에서도 쓰는 모듈이라 crypto 없이) — AI 항목이 이 절에서 뽑은 것인지 */
export function textSig(t: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${h.toString(16)}:${t.length}`;
}
/** long(264차): 저장한 절이 잘려 AI 에 더 긴 절을 줬을 때 그 글자 수 */
export type EligAi = { sig: string; items: EligItem[]; usd?: number; at: string; error?: string; skip?: string; tries?: number; long?: number };
/** AI 가 정리한 항목(같은 절에서 뽑은 것만) */
export const aiItemsOf = (e: { text?: string | null; ai?: EligAi | null } | null | undefined): EligItem[] | null =>
  e?.text && e.ai?.items?.length && e.ai.sig === textSig(e.text) && !eligibilityItems(e.text).some((x) => x.k !== 'other') ? e.ai.items : null;
type EligAiRow = { text?: string | null; ai?: EligAi | null; by?: string; aiLongTry?: string | null } | null | undefined;
/** 264차(로컬 10/29 15:50 GH 용역 — AI 가 '1)·2)·3) 중 하나(세부 내용 원문 없음)'): 저장한 절이 1,500자에서 잘렸고 규칙으로 못 뽑은 공고 —
 *  공고문을 한 번 다시 읽어 더 긴 절(4,000자)을 AI 에 줌(이미 줬거나 해 본 공고·사진 공고문은 빼고) */
export const aiLongDue = (e: EligAiRow): boolean => !!e?.text && e.text.length >= SEC_MAX && e.by !== 'vision' && !e.aiLongTry && !e.ai?.long && needsAiItems(e.text);
/** 264차(같은 메시지 천안상록골프장 프로샵): 규칙으로 못 뽑은 공고의 AI 정리 상태 — 'AI 가 아직 안 돈 것인지, AI 도 못 뽑은 것인지' */
export function aiStateOf(e: EligAiRow): string | null {
  if (!e?.text || !needsAiItems(e.text)) return null;
  const a = e.ai && e.ai.sig === textSig(e.text) ? e.ai : null;
  if (a?.items?.length) return null;
  return !a ? 'AI 정리 대기' : a.skip ? 'AI 정리 안 함' : a.error ? 'AI 정리 실패' : 'AI 도 못 뽑음';
}
/** '요건을 항목으로 못 뽑음(AI 도 못 뽑음) — 원문 보기' */
export const noItemsLine = (state: string | null) => (state ? ELIG_NO_ITEMS.replace(' — ', `(${state}) — `) : ELIG_NO_ITEMS);
/** 못 찾았을 때 말(목록·상세·당일 메일·공고 조회 같은 말) */
export const ELIG_MISS = '공고문에서 참가자격을 못 찾음 — 원문 확인';
/** 350차 #938 ③: 자동 읽기 3번 실패 → 멈춤 */
export const ELIG_FAIL = '참가자격 자동 확인 실패 — 원문에서 직접 확인';
/** 참가자격 한 줄 — 읽었으면 뽑은 요건, 못 찾았으면 이유(나라장터 업종·지역이 있으면 앞에), 아직 안 읽었으면 나라장터 업종·지역만(없으면 null) */
export function eligSay(e: { line?: string | null; text?: string | null; error?: string | null; ai?: boolean } | null | undefined): string | null {
  if (!e) return null;
  if (e.text) return e.line ? `${e.line}${e.ai ? ` (${AI_ITEMS_NOTE})` : ''}` : null;
  if (e.error) return `${e.line ? `${e.line} · ` : ''}${ELIG_MISS}(이유: ${e.error})`;
  return e.line ?? null;
}

const s0 = (v: unknown) => { const t = v == null ? '' : String(v).replace(/\s+/g, ' ').trim(); return t || null; };
/** 나라장터 API 칸(업종 제한·참가 지역) — 공고문에서 같은 종류를 이미 뽑았으면 겹쳐 쓰지 않음 */
export function apiExtra(r: Record<string, any>, items: EligItem[]): string[] {
  const out: string[] = [];
  const lic = [...new Set(String(r.license_limit ?? '').split(/\s*[/,]\s*/).map((x) => s0(x.replace(/\(\d{3,5}\)/g, ''))).filter((x): x is string => !!x))].join('·'); // '체육시설업(4993) / 체육시설업' → '체육시설업'
  if (lic && !items.some((x) => x.k === 'license')) out.push(`업종 ${lic.slice(0, 60)}`);
  const rg = s0(String(r.region_restriction ?? '').replace(/\s*·\s*/g, '·'));
  if (rg && !items.some((x) => x.k === 'region')) out.push(`지역 ${rg.slice(0, 30)}`);
  return out;
}
/** 절에 공통 문구(제26조)만 있을 때 한 줄 */
export const COMMON_ONLY = '공통 자격(사업자선정지침)만 적힘 — 별도 요건 없음';
/** 260차: 공통 문구만 있을 때 한 줄 — 나라장터 공고는 어느 법의 공통 자격인지(지방·국가계약법) */
export function commonOnly(text: string | null | undefined): string {
  const t = String(text ?? '');
  return /지방\s*자치\s*단체를\s*당사자로|지방\s*계약\s*법/.test(t) ? '공통 자격(지방계약법)만 적힘 — 별도 요건 없음'
    : /국가를\s*당사자로|국가\s*계약\s*법/.test(t) ? '공통 자격(국가계약법)만 적힘 — 별도 요건 없음' : COMMON_ONLY;
}
/** 원문 절 → 화면 한 줄(뽑은 요건 + 나라장터 API 업종·지역) */
export function lineOf(text: string, r: Record<string, any> = {}): string {
  const items = eligibilityItems(text);
  return eligibilityLine(items, text, apiExtra(r, items)) ?? commonOnly(text);
}
/** 252차 #786 참가자격 칸(목록 줄·펼치기·상세·공고 조회 같은 말) — 한 줄은 저장한 원문에서 매번 다시 뽑음(뽑기 규칙을 고치면 공고문을 다시 받지 않고 바로 반영, 253차) */
/** #226(로컬 12/05): 사전규격(입찰 예정)은 규격서라 '참가자격' 절이 없는 것이 보통 — 못 찾았을 때 오류 대신 이 안내 */
export const ELIG_PRESPEC = '사전규격 — 참가자격은 본공고 때 확인';
/** #232: 사전규격 '의견 마감'의 뜻(카드·띠·아침 메일 같은 말) */
export const PRE_DUE_NOTE = '의견 마감 = 본공고 전에 규격서에 의견을 내는 기한(입찰 마감 아님)';
/** #228: 의견 마감이 지나도 본공고가 수집될 때까지 '본공고 대기'로 진행 중에 남기는 날수 — #237: 규격서 읽기·AI 판단도 같은 창(화면에 보이는 사전규격은 다 읽음) */
export const PRESPEC_WAIT_DAYS = 60;
export const isPrespecRow = (r: any) => /prespec|_pre$|^pre$|사전/i.test(String(r?.source_type ?? r?.source ?? '')) || /사전/.test(String(r?.notice_type ?? ''));
export function eligView(r: any): { line: string | null; text: string | null; error: string | null; file: string | null; fileUrl: string | null; readAt: string | null; vision: boolean; ai: boolean; aiState: string | null; failed: boolean; tries: number; prespec?: boolean } {
  const v = eligView0(r);
  if (v.text || !isPrespecRow(r) || (!v.error && !v.failed)) return v;
  const extra = apiExtra(r ?? {}, []);
  return { ...v, line: [...extra, ELIG_PRESPEC].join(' · '), error: null, failed: false, prespec: true };
}
function eligView0(r: any): { line: string | null; text: string | null; error: string | null; file: string | null; fileUrl: string | null; readAt: string | null; vision: boolean; ai: boolean; aiState: string | null; failed: boolean; tries: number } {
  const e = r?.eligibility; const extra = apiExtra(r ?? {}, []);
  if (!e) return { line: extra.length ? extra.join(' · ') : null, text: null, error: null, file: null, fileUrl: null, readAt: null, vision: false, ai: false, aiState: null, failed: false, tries: 0 };
  if (e.text && e.by !== 'vision' && !eligibilitySection(e.text)) // 256차: 예전 규칙으로 잘라 저장한 절이 지금 규칙으로는 절 머리가 아님(등록 절차 안내 등) — 없는 것으로(정기 실행이 다시 읽음)
    return { line: extra.length ? extra.join(' · ') : null, text: null, error: '공고문에서 참가자격 절을 못 찾음', file: e.file?.name ?? null, fileUrl: e.file?.url ?? null, readAt: e.readAt ?? null, vision: false, ai: false, aiState: null, failed: false, tries: 0 };
  const ai = aiItemsOf(e); // 262차: 규칙으로 못 뽑은 절은 AI 가 정리한 항목(같은 절일 때만)
  const line = ai ? eligibilityLine(ai, e.text, apiExtra(r, ai)) : e.text ? lineOf(e.text, r) : e.line ?? null;
  const aiState = !ai && line === ELIG_NO_ITEMS ? aiStateOf(e) : null; // 264차: 못 뽑은 줄에 AI 상태
  return { line: aiState ? noItemsLine(aiState) : line, text: e.text ?? null, error: e.error ?? null, file: e.file?.name ?? null, fileUrl: e.file?.url ?? null, readAt: e.readAt ?? null, vision: e.by === 'vision', ai: !!ai, aiState, failed: !e.text && Number(e.tries ?? 0) >= 3, tries: Number(e.tries ?? 0) }; // 350차 #938 ③: 3번 실패 → 멈춤 표시
}
/** #790 사진 공고문을 AI 가 읽은 것 — 원문 옆 안내 */
export const VISION_NOTE = 'AI 가 사진에서 읽음 — 숫자는 원문 확인';
