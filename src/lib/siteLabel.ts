/**
 * #212 담당 현장(데스크톱 12/05 · 대표 확정) — 표시 규칙. 서버·화면이 같이 쓴다(서버 전용 import 없음).
 *  - 1곳 = 줄임 이름(#219 대표 12/05: 이름 옆·묶음 줄은 좁아 전체 이름이 잘림 — 전체 이름은 눌러서·마우스 올려), 2곳 = 'A·B', 3곳 이상 = 'A·B 외 n'
 *  - 줄임 이름은 현장 목록에서 정한 값, 비우면 이름에서 자동 제안(끝의 '아파트·지점·센트럴' 등을 떼고, 'n단지'는 숫자만 붙임, 여러 낱말이면 마지막 낱말)
 */
export type SiteRef = { id: string; name: string; short: string };

const TAIL = /(아파트|APT|지점|센트럴|센터|타운)$/i;
const strip = (x: string) => {
  let t = x.trim();
  for (let i = 0; i < 3; i++) { const n = t.replace(TAIL, '').trim(); if (!n || n === t) break; t = n; }
  return t;
};

export function suggestShort(name: string): string {
  const base = name.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  let s = strip(base);
  if (!s) return base.slice(0, 6);
  const m = s.match(/^(.*?)\s*(\d+)\s*(?:단지|차)?$/);
  const num = m && m[1].trim() ? m[2] : '';
  if (num) s = strip(m![1]);
  const w = s.split(' ');
  let core = strip(w.length > 1 ? w[w.length - 1] : s);
  if (core.length > 6) core = core.slice(0, 4);
  return core + num;
}

export const shortOf = (s: { name: string; short?: string | null }) => (s.short ?? '').trim() || suggestShort(s.name);

export function siteLabel(list: { name: string; short?: string | null }[]): string | null {
  if (!list.length) return null;
  if (list.length === 1) return shortOf(list[0]);
  const a = list.slice(0, 2).map(shortOf).join('·');
  return list.length > 2 ? `${a} 외 ${list.length - 2}` : a;
}
