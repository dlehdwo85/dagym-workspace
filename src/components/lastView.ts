/**
 * #169(대표 12/03 '절충안'): 같은 날 다른 공간·메뉴를 잠깐 다녀와도 보던 화면(메뉴·탭·거르기·스크롤) 그대로.
 *  - 공간마다 마지막 화면(s), 메뉴(주소 경로)마다 마지막 모습(p)을 적어 둔다 — 탭·거르기·검색어는 이미 주소(?tab=·?view= 등, urlState)에 있어 주소째 기억
 *  - 날짜(서울)가 바뀌면 쓰지 않음 → 다음 날 처음 들어오면 홈
 *  - 창(탭·앱)마다 따로(sessionStorage) — 다른 창에서 보던 화면이 섞이지 않게
 */
export type ViewRec = { u: string; d: string; y: number };
type Store = { s: Record<string, ViewRec>; p: Record<string, ViewRec> };
const KEY = 'wos_view_v1';
const MAX_PATHS = 60;

export const seoulDay = (t = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(t);

function read(): Store {
  try { const j = JSON.parse(sessionStorage.getItem(KEY) ?? 'null'); if (j && typeof j === 'object' && j.s && j.p) return j as Store; } catch {}
  return { s: {}, p: {} };
}
function write(v: Store) {
  const keys = Object.keys(v.p);
  if (keys.length > MAX_PATHS) for (const k of keys.slice(0, keys.length - MAX_PATHS)) delete v.p[k]; // 오래 전에 본 메뉴부터 덜어냄(넣은 차례)
  try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch {}
}
const fresh = (r: ViewRec | undefined) => (r && r.d === seoulDay() && typeof r.u === 'string' && r.u.startsWith('/') ? r : null);

/** 화면이 바뀔 때: 이 공간·이 메뉴의 마지막 화면 = 지금 주소(같은 주소면 적어 둔 스크롤은 그대로) */
export function rememberView(space: string, path: string, query: string) {
  const v = read(); const u = path + (query ? `?${query}` : ''); const d = seoulDay();
  const keepY = (r?: ViewRec) => (r && r.u === u && r.d === d ? r.y : 0);
  v.s[space] = { u, d, y: keepY(v.s[space]) };
  const prev = v.p[path]; delete v.p[path]; v.p[path] = { u, d, y: keepY(prev) }; // 맨 뒤로(최근)
  write(v);
}
/** 다른 화면으로 가기 직전: 지금 화면의 스크롤 위치 */
export function noteScroll(y: number) {
  const v = read(); const u = location.pathname + location.search; let hit = false;
  for (const r of [...Object.values(v.s), v.p[location.pathname]]) if (r && r.u === u) { r.y = Math.max(0, Math.round(y)); hit = true; }
  if (hit) write(v);
}
/** 그 공간에서 오늘 마지막으로 보던 화면(없거나 어제 것이면 null) */
export const lastOfSpace = (space: string) => fresh(read().s[space]);
/** 그 메뉴(주소 경로)에서 오늘 마지막으로 보던 모습 */
export const lastOfPath = (path: string) => fresh(read().p[path]);

/**
 * 메뉴 링크를 눌렀을 때 되살릴 화면 — 없으면 null(링크 그대로).
 *  - 지금 보고 있는 메뉴를 다시 누르면(같은 경로) 되살리지 않음 = 그 메뉴 첫 모습
 *  - 탭을 정해 둔 메뉴(제작의뢰실 = ?tab=studio)는 같은 탭을 보던 기록일 때만
 */
export function restoreFor(href: string, here: string): ViewRec | null {
  if (!href.startsWith('/') || href.startsWith('//') || href.includes('#')) return null;
  const [p, q = ''] = href.split('?');
  if (p === here) return null;
  const r = lastOfPath(p);
  if (!r) return null;
  if (q) {
    const want = new URLSearchParams(q).get('tab');
    if (!want || new URLSearchParams(r.u.split('?')[1] ?? '').get('tab') !== want) return null;
  }
  if (r.u === href && !(r.y > 0)) return null; // 되살릴 것이 없음
  return r;
}
