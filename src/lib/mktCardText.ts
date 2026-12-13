/**
 * #272(데스크톱 12/09 본사 피드 시안 89f24edd 검수 ①~⑤): 카드 글·게시 글을 다듬는 순수 규칙 — 그리기·AI 없이 시험에서 바로 부를 수 있게 따로 둠.
 * ①② 말풍선(quote) 장: 본문 첫 문장을 부제로 떼고 나머지 문장에 번호 상자를 붙이던 것 → 본문이 목록(번호·기호 줄 2개 이상)일 때만 번호 줄
 * ③ 머리 줄: 키트 머리줄에 브랜드 이름이 이미 들어 있으면 작은 이름을 또 찍지 않음
 * ④ 게시 글: 훅을 바꿀 때 다음 줄이 '그런데·하지만…'으로 시작하면 예전 첫 줄을 둘째 줄로 남김 · 번호 목록 사이 빈 줄을 한쪽으로 맞춤
 * ⑤ 훅 후보 고르기: 글 제목과 같은 이야기(낱말이 겹치는) 훅 먼저 — 표지 큰 글이 첫 줄(훅)이라 제목·목록과 다른 이야기가 표지에 오르지 않게
 */

/** 번호·기호로 시작하는 줄(목록 한 칸) · 12/14 소급 검수: '1.5배'의 '1.'은 번호가 아님(소수점 뒤 숫자) */
export const ITEM_MARK = /^\s*(?:\d{1,2}(?:\.(?!\d)|\))|0\d(?=\s)|[①-⑳]|-(?![\d.])|[•·▪▶■□✔✓☑]|(?:첫|둘|셋|넷|다섯)째[,.]?)\s*/u; // '-30%' 의 마이너스는 기호가 아님
const INLINE_MARKS = /(?:^|\s)\d{1,2}[.)]\s/g;

/** 문장 나누기(숫자 뒤 마침표에서는 안 나눔 · 번호만 남은 조각은 다음 문장에 붙임) — mktFeedTemplates.sentencesOf 와 같은 규칙 */
const LIST_MARK = /^(?:\d{1,2}[.)]|[①-⑳]|[가-하][.)]|[-•·▪]|첫째|둘째|셋째|넷째|다섯째)[,.]?$/;
export function splitSentences(s: string): string[] {
  const out: string[] = [];
  for (const x of s.split(/(?<=[^\d\s][.?!。])\s+|\n+/).map((y) => y.trim()).filter(Boolean)) {
    if (out.length && LIST_MARK.test(out[out.length - 1])) out[out.length - 1] = `${out[out.length - 1]} ${x}`; else out.push(x);
  }
  return out;
}

/** 문장 끝(마침표·물음표 등) 또는 서술 어미로 끝나는 줄 — 아니면 명사 조각('본사 5개 전문 부서 관리') */
const ENDED = /[.?!…。]["'”’)]*$|(?:다|요|죠|까|네|니다|세요|시오|어요|아요)["'”’)]*$/;
export const isFragment = (s: string) => !ENDED.test(s.trim());
/** 다음 줄로 이어지는 끝말(조사·연결 어미) — 명사로 흔히 끝나는 '고·서·도·과·가' 한 글자는 뺌 */
export const GOES_ON = /(?:는|은|으로|로|를|을|에|에서|에게|며|면|지만|는데|은데|해서|아서|어서|라서|니까|려고|하고|되고|있고|없고|않고|이고|부터|까지|처럼|보다)[,]?$/;
export type QuotePlan = { list: boolean; lead: string; items: string[] };
/** 말풍선 장 본문 → 목록이면 (앞 문장 + 번호 칸들), 아니면 문장 그대로 한 덩어리
 * #274 (b)(데스크톱 12/09 ed03ae42 4장: 줄 셋이 구두점 없이 '…8단계 본사 5개 전문 부서 관리 본사 운영 담당 매주 점검' 한 문단): 줄마다 짧은 명사 조각이면 목록으로,
 * 섞여 있으면 조각 끝에 마침표를 붙여 잇기 */
/**
 * #279(데스크톱 12/10 5판: 게시 글의 답 4개가 번호 없는 보통 문장 '두 줄 + 빈 줄 + 두 줄' — 목록으로 못 찾음):
 * 개수 없는 장 칸이 게시 글의 보통 문장 줄에 하나씩 모두 있고(사이에 다른 줄 없이, 빈 줄은 한 줄까지) 그 바로 다음 줄이 이어지는 문장이면 모자란 수만큼 뒤에 붙임.
 * 앞쪽(머리 줄)·물음표 줄·번호 줄·해시태그·행동 권유 줄(저장·댓글·문의 등)은 안 씀. 다 못 채우면 null.
 */
function plainMore(plan: QuotePlan, lines: string[], n: number): string | null {
  const plain = (l: string | undefined) => !!l && !ITEM_MARK.test(l) && !/[?？]\s*$/.test(l) && !l.startsWith('#');
  // #280(데스크톱 12/10 6판: 장 칸은 줄임말 '본사 5개 전문 부서 관리', 게시 글은 온전한 문장 — 앞쪽 다른 줄에 같은 낱말이 먼저 나오면 첫 줄만 잡혀 못 찾음):
  //  장 칸 순서대로, 앞 칸 바로 뒤(빈 줄 하나까지)에서 이어지는 줄 묶음을 찾음 — 첫 칸이 맞는 줄마다 시작점으로 해 봄
  const hit = (it: string, l: string | undefined) => plain(l) && (holds(it, l!) || holds(l!, it));
  const next = (i: number) => (lines[i + 1] ? i + 1 : !lines[i + 1] && lines[i + 2] ? i + 2 : -1);
  let idx: number[] | null = null;
  for (let s0 = 0; s0 < lines.length && !idx; s0++) {
    if (!hit(plan.items[0], lines[s0])) continue;
    const got = [s0];
    for (let k = 1; k < plan.items.length; k++) { const j = next(got[k - 1]); if (j < 0 || !hit(plan.items[k], lines[j])) break; got.push(j); }
    if (got.length === plan.items.length) idx = got;
  }
  if (!idx) return null;
  const hi = idx[idx.length - 1];
  const ok = (l: string | undefined) => plain(l) && [...l!].length >= 6 && [...l!].length <= 60 && !/(저장|댓글|문의|공유|팔로우|DM|링크|자료|신청|연락)/.test(l!);
  const add: string[] = []; let j = hi + 1;
  while (add.length < n - plan.items.length) { if (j < lines.length && !lines[j]) j++; if (!ok(lines[j])) break; add.push(lines[j]); j++; }
  if (add.length < n - plan.items.length) return null;
  // #280: 장 칸이 줄임말(서술어 없는 조각)이면 되살린 칸과 말투·길이가 어긋남 — 칸 모두 게시 글의 그 줄(온전한 문장)로 맞춤
  const items = plan.items.some(isFragment) ? idx.map((i) => lines[i]) : plan.items;
  return [plan.lead, ...[...items, ...add].map((x, i) => `${i + 1}. ${x.replace(/#[^\s#]+/g, '').trim()}`)].filter(Boolean).join('\n');
}
export function quotePlan(body: string, max = 4): QuotePlan {
  const ss = splitSentences(body).flatMap((s) => ((s.match(INLINE_MARKS) ?? []).length >= 2 ? s.split(/\s(?=\d{1,2}[.)]\s)/).map((x) => x.trim()).filter(Boolean) : [s]));
  const isItem = (s: string) => ITEM_MARK.test(s) && s.replace(ITEM_MARK, '').trim().length >= 2;
  const items = ss.filter(isItem).map((s) => s.replace(ITEM_MARK, '').trim());
  if (items.length >= 2) return { list: true, lead: ss.filter((s) => !isItem(s)).join(' ').trim(), items: items.slice(0, max) };
  if (ss.length >= 2 && ss.length <= max && ss.every((x) => isFragment(x) && [...x].length <= 32)) return { list: true, lead: '', items: ss };
  // 로컬 12/13 4차(다짐 65114d02 v2 2장 '시설 사진과 인력 소개로는. / 운영 이후…'): 줄이 이어지는 말(는·은·로·를·에·면·지만·하고…)로 끝나면 마침표 없이 다음 줄과 이음
  return { list: false, lead: (ss.length >= 2 ? ss.map((x, i) => (isFragment(x) && !(i < ss.length - 1 && GOES_ON.test(x)) ? `${x}.` : x)) : ss).join(' ').trim(), items: [] };
}

/** #274 (a)(데스크톱 12/09 3장 제목 '이 네 가지를 물으세요'인데 목록 3개): 제목의 개수 말(두~다섯 가지·n가지·n개)을 실제 칸 수로 */
const KO_NUM = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱'];
/** 12/14 소급 검수: 제목에서 칸 수로 고치는 '목록 개수 말' — '가지'만(개·곳·단계는 '전국 50개 단지'·'네 곳 운영'·'5단계 인증' 같은 사실이라 손대지 않음),
 *  7 이하, 앞에 숫자·글자가 붙지 않은 것('105가지'의 '05', '열두 가지'의 '두' 아님) */
const LIST_COUNT = /(?<![\d.가-힣])(한|두|세|네|다섯|여섯|일곱|[1-7])(\s*)(가지)/g;
export function fixCount(title: string, n: number): string {
  if (n < 2 || n >= KO_NUM.length) return title;
  let done = false; // 첫 번째 목록 개수 말 하나만(실적 숫자는 건너뛰고 다음 것을 봄)
  return title.replace(LIST_COUNT, (m, w, sp, unit) => {
    if (done) return m;
    const cur = /^\d+$/.test(w) ? Number(w) : KO_NUM.indexOf(w); done = true; if (cur === n || cur < 2) return m;
    return `${/^\d+$/.test(w) ? String(n) : KO_NUM[n]}${sp}${unit}`;
  });
}

/** #274 (c)(데스크톱 12/09 5장 제목 아래 '다짐' 한 낱말만): 행동 장 본문에서 브랜드·머리줄·연락처 띠와 같은 짧은 조각은 뺌 */
export function ctaBodyParts(parts: string[], o: { brand: string; header: string; contact: string }): string[] {
  const sq = (x: string) => x.replace(/[\s.,·:|!?]/g, '').toLowerCase();
  const pool = [o.brand, o.header, o.contact].map(sq).filter(Boolean);
  return parts.filter((z) => { const k = sq(z); if (!k) return false; if ([...k].length > 12) return true; return !pool.some((p) => p.includes(k) || k.includes(p)) && [...k].length > 3; });
}

const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();
/** 머리 줄: 큰 이름(키트 머리줄 또는 브랜드) + 작은 이름(브랜드 — 큰 이름에 이미 들어 있으면 비움) */
export function headPair(header: string, brand: string): { big: string; small: string } {
  const big = header || brand;
  const small = brand && !squash(big).includes(squash(brand)) ? brand : '';
  return { big, small };
}

/** 앞 문장을 받는 이음말로 시작하는 줄 */
export const CONNECTIVE = /^(?:그런데|하지만|그러나|그래서|그러니|그러니까|그럼|그러면|그렇다면|그렇지만|또한|게다가|반면|반면에|이처럼|이렇게|그래도|즉|따라서)(?=[\s,]|$)/;
/** 앞 문장을 가리키는 말로 시작하는 줄(이·그·이런·그런·이렇게…) */
const POINTER = /^(?:이|그|저|이런|그런|이렇게|그렇게|이것|그것|이건|그건|이게|그게|여기|거기|이때|그때|이 말|그 말)(?=[\s,]|$)/;
/** 훅 바꾸기: 첫 줄(cur)을 새 훅으로 — 바로 다음 글이 앞 줄에 기대면 예전 첫 줄을 둘째 줄로 남김. kept = 예전 줄을 남겼는지
 * #272 ④ 이음말('그런데·하지만…') · #274 (d)(데스크톱 12/09 ed03ae42: 둘째 줄 '체계적 관리, 전문 인력.'이 앞 문장 '제안서를 나란히 펴면 말이 다 같습니다' 없이 나옴):
 *  가리키는 말('이런·그…')로 시작하거나 서술어 없는 명사 조각인 줄도 앞 줄에 기댐 */
export function leansBack(line: string): boolean {
  const l = line.trim().replace(/^["'“‘]/, ''); if (!l) return false;
  if (CONNECTIVE.test(l) || POINTER.test(l)) return true;
  // 마침표로 끝나는 서술어 없는 조각(목록·소제목·해시태그 줄은 아님)
  return /[.]$/.test(l) && !ITEM_MARK.test(l) && !/^[#■□\[]/.test(l) && isFragment(l.replace(/[.]+$/, '')) && [...l].length <= 30;
}
export function swapHook(body: string, cur: string, best: string): { body: string; kept: boolean } {
  const at = body.indexOf(cur);
  if (at < 0) return { body, kept: false };
  const next = (body.slice(at + cur.length).replace(/^\s+/, '').split('\n')[0] ?? '');
  const kept = leansBack(next);
  return { body: `${body.slice(0, at)}${kept ? `${best}\n${cur}` : best}${body.slice(at + cur.length)}`, kept };
}

/** 번호 목록 사이 빈 줄 맞추기: 한 목록 안에서 빈 줄이 있는 곳과 없는 곳이 섞여 있으면 빈 줄을 뺌(모두 띄운 목록은 그대로) */
export function tightLists(body: string): string {
  const ls = body.split('\n'); const num = (l: string) => /^\s*(?:\d{1,2}(?:\.(?!\d)|\))|[①-⑳])\s*\S/u.test(l);
  const out: string[] = [];
  for (let i = 0; i < ls.length;) {
    if (!num(ls[i])) { out.push(ls[i]); i++; continue; }
    // 한 목록 = 번호 줄 사이에 빈 줄만 있는 덩어리
    const run: number[] = [i]; let j = i + 1;
    for (;;) { let k = j; while (k < ls.length && !ls[k].trim()) k++; if (k < ls.length && num(ls[k]) && k > j - 1) { run.push(k); j = k + 1; } else break; }
    const gaps = run.slice(1).map((k, n) => k - run[n] - 1);
    const mixed = gaps.some((g) => g === 0) && gaps.some((g) => g > 0);
    for (let n = 0; n < run.length; n++) {
      out.push(ls[run[n]]);
      if (n < run.length - 1 && !mixed) for (let k = run[n] + 1; k < run[n + 1]; k++) out.push(ls[k]);
    }
    i = run[run.length - 1] + 1;
  }
  return out.join('\n');
}

const words = (s: string) => [...new Set(s.split(/[\s,.!?·:;'"“”‘’()[\]]+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter((w) => [...w].length >= 2))];
/** 훅이 글 제목과 같은 이야기인지(2글자 넘는 낱말이 하나라도 겹치거나 한쪽이 다른 쪽을 품음 — 조사 붙은 꼴 포함) */
export function onTopic(hook: string, title: string): boolean {
  const H = words(hook); const T = words(title.replace(/^\s*\[시험\]\s*/, ''));
  if (!H.length || !T.length) return true;
  const stem = (w: string) => ([...w].length >= 3 ? [...w].slice(0, 2).join('') : w);
  return H.some((h) => T.some((t) => h.includes(t) || t.includes(h) || ([...h].length >= 3 && [...t].length >= 3 && stem(h) === stem(t))));
}

/**
 * M3(데스크톱 12/09 라4: 글 14줄에 그림 3장 — 글의 핵심 '여러 프로그램 → 한 화면'이 어느 장에도 없음): 장 계획 점검.
 * core = 원고 AI 가 낸 본문 핵심(card.points, 3~5개). 장(표지 제외) 제목·본문에 핵심이 하나도 없으면 핵심 장을 넣고(자리가 없으면 마지막 해결·근거 장을 바꿈),
 * 글이 긴데(10줄 이상) 안쪽 장이 2장뿐이면 아직 안 담긴 핵심으로 한 장 더 — 행동(cta) 장 앞에. 그리기·AI 없이 규칙만.
 */
export type PlanPage = { role: string; title: string; body: string };
const stem2 = (w: string) => ([...w].length >= 3 ? [...w].slice(0, 2).join('') : w);
/** 핵심 한 줄이 장 글에 담겼는지 — 핵심 낱말의 절반 이상(조사 붙은 꼴·앞 두 글자 같음 포함)이 장 글에 있으면 담김 */
export function holds(point: string, text: string): boolean {
  const P = words(point); const T = words(text);
  if (!P.length) return true;
  const hit = P.filter((p) => T.some((t) => t.includes(p) || p.includes(t) || ([...p].length >= 3 && [...t].length >= 3 && stem2(p) === stem2(t)))).length;
  return hit / P.length >= 0.5;
}
export function planCore<Pg extends PlanPage>(pages: Pg[], o: { core: string[]; bodyLines: number; max: number; make: (title: string, body: string) => Pg }): { pages: Pg[]; added: 'insert' | 'replace' | null; missing: string[] } {
  const core = o.core.map((s) => s.replace(ITEM_MARK, '').trim()).filter((s) => [...s].length >= 4);
  if (core.length < 2) return { pages, added: null, missing: [] };
  const text = pages.filter((p) => p.role !== 'cta').map((p) => `${p.title} ${p.body}`).join(' ');
  const missing = core.filter((p) => !holds(p, text));
  const inner = pages.filter((p) => p.role !== 'cta');
  const none = missing.length === core.length; // 핵심이 하나도 그림에 없음
  const long = o.bodyLines >= 10 && inner.length < 3 && missing.length > 0; // 긴 글인데 안쪽 장 2장 이하
  if (!none && !long) return { pages, added: null, missing };
  const page = o.make(missing[0], missing.slice(1, 4).join('\n'));
  const out = [...pages]; const ctaAt = out.findIndex((p) => p.role === 'cta');
  if (out.length < o.max) { out.splice(ctaAt < 0 ? out.length : ctaAt, 0, page); return { pages: out, added: 'insert', missing }; }
  if (!none) return { pages, added: null, missing };
  // 자리가 없으면: 문제 제기 장은 두고 마지막 해결·근거 장을 핵심 장으로
  let at = -1; for (let i = out.length - 1; i >= 0; i--) if (out[i].role !== 'cta' && out[i].role !== 'problem') { at = i; break; }
  if (at < 0) return { pages, added: null, missing };
  out[at] = page; return { pages: out, added: 'replace', missing };
}

/** 제목에 적힌 개수(두~일곱 가지·n가지·n개·n단계·n곳·질문 넷) — 없으면 0 */
export function countOf(title: string): number {
  const m = new RegExp(LIST_COUNT.source).exec(title) ?? /(?<![\d.가-힣])(두|세|네|다섯|여섯|일곱|[2-7])\s*단계/.exec(title); // fixCount 와 같은 기준 + 'n단계'(되살리기 개수로만, 제목은 안 고침)
  if (m) return /^\d+$/.test(m[1]) ? Number(m[1]) : KO_NUM.indexOf(m[1]);
  const q = /(?:질문|항목|조건|기준)\s*(둘|셋|넷|다섯)/.exec(title);
  return q ? ['', '', '둘', '셋', '넷', '다섯'].indexOf(q[1]) : 0;
}
/**
 * #277(데스크톱 12/10 ed03ae42 3판: 3장 '이 세 가지를 물으세요'+목록 3개인데 표지 '질문 넷'·5장 요약 '네 가지'·게시 글 질문 4개):
 * 장 목록이 제목 개수보다 적으면 게시 글에서 그 목록(번호·기호 줄 또는 물음표 줄이 이어진 묶음, 장 칸과 겹치는 것)을 찾아 제목 개수만큼 되살림.
 * 못 찾으면 null(그때는 그리기에서 제목 숫자를 칸 수로 맞춤).
 * #278(데스크톱 12/10 4판: 4장 '다짐은 이렇게 답합니다' 답 3개 — 질문은 넷): 제목에 개수가 없는 목록 장은 want(글 전체 개수 = 표지·다른 장 제목의 개수)로 같은 방법을 씀.
 */
export function restoreList(title: string, pageBody: string, postBody: string, want = 0): string | null {
  const n = Math.min(Math.max(countOf(title), want), 6); if (n < 2 || !postBody) return null;
  const plan = quotePlan(pageBody, 9); if (!plan.list || plan.items.length >= n) return null;
  const lines = postBody.split('\n').map((l) => l.trim());
  const kinds = lines.map((l) => (ITEM_MARK.test(l) && l.replace(ITEM_MARK, '').trim().length >= 2 ? 'item' : /[?？]\s*$/.test(l) && [...l].length <= 60 ? 'ask' : ''));
  const runs: string[][] = [];
  // 개수 없는 장(want): 질문 줄 묶음은 질문 장에만 · 장 칸이 모두 그 묶음에 있어야(답 장에 질문을 채우지 않게)
  const loose = countOf(title) < 2; const asks = plan.items.every((it) => /[?？]\s*$/.test(it));
  for (let i = 0; i < lines.length;) {
    const k = kinds[i]; if (!k) { i++; continue; }
    const run: string[] = []; while (i < lines.length && (kinds[i] === k || (!lines[i] && kinds[i + 1] === k))) { if (lines[i]) run.push(lines[i].replace(ITEM_MARK, '').trim()); i++; }
    if (run.length >= n && !(loose && k === 'ask' && !asks) && !(loose && run.some((x) => /[?？]\s*$/.test(x)) && !asks)) runs.push(run);
  }
  const need = loose ? plan.items.length : Math.min(plan.items.length, 2);
  const run = runs.find((r) => plan.items.filter((it) => r.some((x) => holds(it, x) || holds(x, it))).length >= need);
  if (!run) return loose ? plainMore(plan, lines, n) : null;
  return [plan.lead, ...run.slice(0, n).map((x, i) => `${i + 1}. ${x.replace(/#[^\s#]+/g, '').trim()}`)].filter(Boolean).join('\n');
}

// ── #245(로컬 12/12 워크인 v7: 2장 제목 '업무는 메신저로 받고, 결재는 종이로…'가 장 글부터 잘려 저장 · 3장 '01' 칸 하나에 그 잘린 제목을 되풀이)
const keyOf = (s: string) => s.replace(/…\s*$/, '').replace(/[\s.,!?·~…]/g, '');
/** 같은 말인지 — 같거나 한쪽이 다른 쪽을 품거나 앞 12글자(6글자 이상)가 같음 */
export function sameSay(a: string, b: string) {
  const x = keyOf(a), y = keyOf(b); if (!x || !y) return false;
  const n = Math.min(12, [...x].length, [...y].length);
  return x === y || x.includes(y) || y.includes(x) || (n >= 6 && [...x].slice(0, n).join('') === [...y].slice(0, n).join(''));
}
/** 끝이 '…'로 잘린 장 제목 → 게시 글의 그 줄(온 문장 — 40자 안이면 그대로, 길면 40자 안 자연스러운 끊는 곳·띄어쓰기) · 못 찾으면 '…'를 떼고 마지막 쉼표 앞까지 */
/** 40자 안이면 그대로, 넘으면 자연스러운 끊김(? ! . — : ,)이나 띄어쓰기에서 '…' 없이 — 끊을 곳이 없으면 null */
export function fitLine(line: string, n = 40): string | null {
  if ([...line].length <= n) return line;
  const cut = [...line].slice(0, n + 1).join('');
  let at = -1; for (const sep of ['? ', '! ', '. ', ' — ', ': ', ', ']) { const i = cut.lastIndexOf(sep); if (i > at && [...cut.slice(0, i)].length >= 12) at = i + (/^[?!.]/.test(sep) ? 1 : 0); }
  if (at < 0) { const i = cut.lastIndexOf(' '); if ([...cut.slice(0, Math.max(i, 0))].length >= 16) at = i; }
  return at > 0 ? line.slice(0, at).replace(/[,\s]+$/, '').trim() : null;
}
export function wholeTitle(title: string, body: string): string {
  const head = title.replace(/…\s*$/, '').trim(); const key = keyOf(head);
  if (!/…\s*$/.test(title) || !key) return title.trim();
  const line = [...key].length >= 6 ? body.split('\n').map((l) => l.replace(/#[^\s#]+/g, '').replace(/\s+/g, ' ').trim()).find((l) => keyOf(l).startsWith(key) && keyOf(l).length > key.length) : undefined;
  if (line) { const f = fitLine(line); if (f) return f; }
  const k = head.lastIndexOf(', '); return k >= 0 && [...head.slice(0, k)].length >= [...head].length * 0.4 ? head.slice(0, k).trim() : head;
}
/** 행동 장 요점 칸 — 다른 장 제목이 둘 이상이면 그것(앞 장 요약 3칸까지), 하나뿐이면 그 장과 같은 말을 되풀이하지 않게 글 핵심(card.points)에서 다른 줄로 ·
 *  두 칸이 안 되면 칸 없이(제목·문장·문의 띠만). 면 배치형은 장이 3장(본문 장 하나)일 때만 titles = [] · seen = 다른 장 제목 */
export function ctaPoints(titles: string[], points: string[], seen: string[] = titles): string[] {
  if (titles.length >= 2) return titles.slice(0, 3);
  const out: string[] = [];
  for (const x of points.map((z) => String(z ?? '').replace(/\s+/g, ' ').trim()).filter((z) => z && !z.endsWith('…') && [...z].length <= 40)) {
    if ([...seen, ...out].some((t) => sameSay(t, x))) continue;
    out.push(x); if (out.length >= 3) break;
  }
  return out.length >= 2 ? out : [];
}
/**
 * 마케팅 운영 12/13 2차 ④(다짐 '위탁 업체 비교 체크리스트' 3장이 '1.'·'2.'만 · 2장 말줄임 '자주…' — 옛 시안이 12/09 규칙 전 장 글로 저장됨):
 *  장 본문을 지금 규칙으로 — 번호·기호만 있는 줄은 다음 내용 줄과 한 줄로(내용이 없으면 뺌), 내용이 모두 비었으면 게시 글의 번호 목록(2줄 이상)으로 채움,
 *  '…'로 잘린 줄은 게시 글에서 그 줄을 찾아 온 문장으로(wholeTitle — 40자 넘으면 자연스러운 끊김에서, '…' 없이).
 */
export const BARE_ITEM = /^\s*(?:\d{1,2}\s*[.)]?|0\d|[①-⑳]|[-•·▪▶■□✔✓☑])\s*[.,:]?\s*$/u; // 로컬 12/13 2차: 점 없는 '1' 한 칸도
// 로컬 12/13 2차(다짐 65114d02 3장: 한 줄 안에 '체크할 것 1. 2.'처럼 번호만 이어 쓴 본문 — 목록 틀이 '1.'·'2.' 빈 칸으로 그림): 줄 안 번호 앞에서도 나눠 봄
const piecesOf = (body: string | null | undefined) => String(body ?? '').split('\n').flatMap((l) => l.split(/\s+(?=(?:\d{1,2}[.)]|[①-⑳])(?:\s|$))/)).map((l) => l.trim()).filter(Boolean);
export const brokenBody = (body: string | null | undefined) => piecesOf(body).some((l) => BARE_ITEM.test(l) || /…\s*$/.test(l));
export function tidyBody(body: string, post: string, taken: string[] = []): string {
  const lines = piecesOf(body);
  const bare = lines.filter((l) => BARE_ITEM.test(l)).length;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (BARE_ITEM.test(l)) { const nx = lines[i + 1]; if (nx && !BARE_ITEM.test(nx)) { out.push(`${l.replace(/^(\d{1,2})\s*[.)]?\s*[.,:]?$/, '$1.')} ${/…\s*$/.test(nx) ? wholeTitle(nx, post) : nx}`); i++; } continue; }
    out.push(/…\s*$/.test(l) ? wholeTitle(l, post) : l);
  }
  if (bare >= 2 && out.length < 2 && post) { // 목록이 통째로 빠진 장: 게시 글의 첫 번호 목록(다른 장이 쓴 줄은 건너뜀)
    const ps = post.split('\n').map((l) => l.trim());
    for (let i = 0; i < ps.length; i++) {
      const run: string[] = [];
      while (i < ps.length && ITEM_MARK.test(ps[i]) && ps[i].replace(ITEM_MARK, '').trim().length >= 2) run.push(ps[i++].replace(ITEM_MARK, '').trim());
      if (run.length >= 2 && !run.some((x) => taken.some((t) => keyOf(t).includes(keyOf(x).slice(0, 8))))) return [...out, ...run.slice(0, 4).map((x, k) => `${k + 1}. ${fitLine(x) ?? [...x].slice(0, 40).join('')}`)].slice(0, 4).join('\n');
    }
  }
  return out.join('\n');
}
