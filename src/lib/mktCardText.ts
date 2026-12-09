/**
 * #272(데스크톱 12/09 본사 피드 시안 89f24edd 검수 ①~⑤): 카드 글·게시 글을 다듬는 순수 규칙 — 그리기·AI 없이 시험에서 바로 부를 수 있게 따로 둠.
 * ①② 말풍선(quote) 장: 본문 첫 문장을 부제로 떼고 나머지 문장에 번호 상자를 붙이던 것 → 본문이 목록(번호·기호 줄 2개 이상)일 때만 번호 줄
 * ③ 머리 줄: 키트 머리줄에 브랜드 이름이 이미 들어 있으면 작은 이름을 또 찍지 않음
 * ④ 게시 글: 훅을 바꿀 때 다음 줄이 '그런데·하지만…'으로 시작하면 예전 첫 줄을 둘째 줄로 남김 · 번호 목록 사이 빈 줄을 한쪽으로 맞춤
 * ⑤ 훅 후보 고르기: 글 제목과 같은 이야기(낱말이 겹치는) 훅 먼저 — 표지 큰 글이 첫 줄(훅)이라 제목·목록과 다른 이야기가 표지에 오르지 않게
 */

/** 번호·기호로 시작하는 줄(목록 한 칸) */
export const ITEM_MARK = /^\s*(?:\d{1,2}[.)]|0\d(?=\s)|[①-⑳]|[-•·▪▶■□✔✓☑]|(?:첫|둘|셋|넷|다섯)째[,.]?)\s*/u;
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

export type QuotePlan = { list: boolean; lead: string; items: string[] };
/** 말풍선 장 본문 → 목록이면 (앞 문장 + 번호 칸들), 아니면 문장 그대로 한 덩어리 */
export function quotePlan(body: string, max = 4): QuotePlan {
  const ss = splitSentences(body).flatMap((s) => ((s.match(INLINE_MARKS) ?? []).length >= 2 ? s.split(/\s(?=\d{1,2}[.)]\s)/).map((x) => x.trim()).filter(Boolean) : [s]));
  const isItem = (s: string) => ITEM_MARK.test(s) && s.replace(ITEM_MARK, '').trim().length >= 2;
  const items = ss.filter(isItem).map((s) => s.replace(ITEM_MARK, '').trim());
  if (items.length >= 2) return { list: true, lead: ss.filter((s) => !isItem(s)).join(' ').trim(), items: items.slice(0, max) };
  return { list: false, lead: ss.join(' ').trim(), items: [] };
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
/** 훅 바꾸기: 첫 줄(cur)을 새 훅으로 — 바로 다음 글이 이음말로 시작하면 예전 첫 줄을 둘째 줄로 남겨 '그런데'가 붕 뜨지 않게. kept = 예전 줄을 남겼는지 */
export function swapHook(body: string, cur: string, best: string): { body: string; kept: boolean } {
  const at = body.indexOf(cur);
  if (at < 0) return { body, kept: false };
  const next = body.slice(at + cur.length).replace(/^\s+/, '');
  const kept = CONNECTIVE.test(next);
  return { body: `${body.slice(0, at)}${kept ? `${best}\n${cur}` : best}${body.slice(at + cur.length)}`, kept };
}

/** 번호 목록 사이 빈 줄 맞추기: 한 목록 안에서 빈 줄이 있는 곳과 없는 곳이 섞여 있으면 빈 줄을 뺌(모두 띄운 목록은 그대로) */
export function tightLists(body: string): string {
  const ls = body.split('\n'); const num = (l: string) => /^\s*(?:\d{1,2}[.)]|[①-⑳])\s*\S/u.test(l);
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
