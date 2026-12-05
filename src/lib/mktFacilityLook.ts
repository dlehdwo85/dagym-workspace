/**
 * #227 정정 2(데스크톱 12/05 — 대표 '시설 사진이 굉장히 낙후돼 보인다'): 시설 종류별 실제 마감·기구 묘사 사전.
 *  실제감은 시설을 낡게 해서가 아니라 빛(창 살짝 과다 노출·섞인 조명·바닥 반사)과 구체적인 실제 마감·기구 이름으로 냄.
 *  회사가 자기 실사(자료실 사진의 AI 설명)를 올렸으면 그 설명을 먼저 씀 — 상업화 때 회사마다 시설 수준이 다름. 순수 함수.
 *  시설 사진 고르기(글에 나온 시설 사진만)는 mktFacility — 여기는 새로 그릴 때 '어떻게 생긴 곳인지' 묘사만.
 *  noPeople = 사람이 나오면 안 되는 곳(사우나·키즈룸·수영장 — 회사 설정 '사진에 사람 허용'과 따로)
 */
export type Look = { key: string; ko: string; place: string; re: RegExp; en: string; noPeople?: boolean };
// 먼저 맞는 것을 씀 — 출입 게이트를 헬스장보다 앞에(‘헬스장 출입’ 장면은 게이트)
export const LOOKS: Look[] = [
  { key: 'gate', ko: '출입 게이트', place: 'entrance lobby', re: /게이트|출입\s*(통제|단말|기기)|turnstile|speed gate|entrance gate/i,
    en: 'waist-high stainless steel speed gates (flap barrier turnstiles with clear glass flaps) in a row across a bright lobby, a small blank card reader on top of each gate, polished stone floor tiles, glass entrance doors behind — speed gates, not a door frame' },
  { key: 'golf', ko: '골프연습장', place: 'indoor golf practice range', re: /골프|golf/i,
    en: 'indoor golf practice bays side by side, green artificial turf hitting mats with a rubber tee, a ball tray at each bay, a green safety net in front of the bays, light wood-tone partitions between bays, flat LED panel ceiling lights' },
  { key: 'study', ko: '독서실', place: 'study room', re: /독서실|스터디\s*(룸|카페)|열람실|도서관|study room|reading room|library/i,
    en: 'rows of light wooden study desks with low partitions and small desk lamps, ergonomic chairs, gray carpet tile floor, bookshelves along one wall, bright even ceiling lights' },
  { key: 'sauna', ko: '사우나', place: 'sauna', re: /사우나|찜질|목욕|sauna/i, noPeople: true,
    en: 'dry sauna room with tiered light wooden benches, wooden wall panels, warm low wall lights, a sand timer on the wall' },
  { key: 'kids', ko: '키즈룸', place: 'kids room', re: /키즈|어린이\s*(놀이|도서)|놀이방|kids|playroom/i, noPeople: true,
    en: 'kids play room with soft foam floor mats in muted pastel colors, low wooden shelves with toy bins, small tables and chairs with rounded corners, large windows' },
  { key: 'pool', ko: '수영장', place: 'indoor pool', re: /수영|풀장|swimming|\bpool\b/i, noPeople: true,
    en: 'indoor lap pool with blue and white lane ropes, light tiled pool deck, high windows along one side, a lifeguard chair' },
  { key: 'gx', ko: 'GX룸', place: 'group exercise room', re: /\bgx\b|gx\s*룸|요가|필라테스|에어로빅|스피닝|group exercise|yoga|pilates/i,
    en: 'group exercise room with a light wood floor, a full-length mirror wall, rolled yoga mats on a low shelf, ceiling speakers, flat LED panel lights' },
  { key: 'gym', ko: '헬스장', place: 'gym', re: /헬스|피트니스|체력\s*단련|운동\s*(시설|공간)|근력|웨이트|러닝\s*머신|트레드밀|\bgym\b|fitness|treadmill/i,
    en: 'white walls, grid ceiling with flat LED panel lights, black rubber floor tiles, a row of treadmills facing the windows, pin-loaded weight machines, a dumbbell rack along a wall mirror' },
  { key: 'lounge', ko: '라운지', place: 'residents lounge', re: /라운지|커뮤니티\s*(카페|센터)|lounge/i,
    en: 'residents lounge with light wooden tables, fabric armchairs, a few potted plants, simple pendant lights, large windows' },
  { key: 'desk', ko: '안내 데스크', place: 'front desk area', re: /안내\s*데스크|관리\s*사무소|프런트|front desk|reception/i,
    en: 'front desk counter in light wood and white, a monitor turned off, an office chair, a small potted plant, white walls, flat LED ceiling lights' },
];
export const lookOf = (text: string): Look | null => (text ? LOOKS.find((f) => f.re.test(text)) ?? null : null);
/** 앞 글부터(장 장면 → 글 제목 → 참고 사진 설명) 시설을 찾음 — 장면에 나온 시설이 글 제목의 다른 시설보다 먼저 */
export const lookIn = (texts: string[]): Look | null => { for (const t of texts) { const f = lookOf(t); if (f) return f; } return null; };
/** 아파트 단지 커뮤니티 시설 맥락(글에 아파트·단지·입주민이 나올 때만 — 다른 업종 회사에는 붙이지 않음) */
const APT = /아파트|입주민|입주자|apartment (complex|community)/i;
const one = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n);
/** #229 ④(데스크톱 12/05 — 로컬이 현장 사진을 보고 손으로 옮긴 '바닥·천장·조명·기구' 묘사를 자동으로): 장면 설명(2~3문장) 중 마감·기구 문장 — 사람·분위기 문장은 뺌 */
const FINISH = /바닥|천장|조명|LED|등[이은을]|형광|창(문|가|이|은|을)?\b|창문|유리|벽|거울|타일|마루|원목|나무|목재|매트|인조\s*잔디|잔디|러닝\s*머신|트레드밀|기구|머신|덤벨|벤치|책상|의자|칸막이|선반|게이트|기둥|석재|대리석|카펫|그물|네트|타석/;
// '조명이'·'아이콘'처럼 사람이 아닌 말에 걸리지 않게 — 사람 수(n명·두 명)·사람 낱말만
const PEOPLE = /사람|\d\s*명|(한|두|세|네|다섯|여러|몇)\s*명|회원|직원|여성|남성|아이들|아이가|어린이들|강사|얼굴|웃고|미소/;
/** 사람 낱말이 든 설명인지 — 참고 사진 설명을 지시문에 넣을 때 사람을 그리지 않게 */
export const peopleWords = (t: string) => PEOPLE.test(t);
export function finishLine(scene: string): string {
  const parts = String(scene ?? '').split(/(?<=[.!?。])\s+|(?<=다\.)\s*/).map((x) => x.trim()).filter(Boolean);
  return one(parts.filter((x) => FINISH.test(x) && !PEOPLE.test(x)).slice(0, 2).join(' '), 160);
}
/** 회사 자체 실사 중 같은 시설 사진의 AI 설명(최대 2줄) — 사진 AI 설명만으로 시설을 맞춤(이름·태그는 사람이 붙여 틀릴 수 있음)
 *  #229: 한 줄 설명 + 장면 설명의 마감·기구 문장(바닥·천장·조명·기구) — 한 줄 설명에 시설 이름이 없으면 장면 설명으로 시설을 맞춤 */
/** sure = 이미 같은 시설로 고른 사진(현장 참고 사진 — 이름·폴더로 맞춘 것)이라 설명에 시설 이름이 없어도 씀 · 사람이 든 한 줄 설명은 빼고 마감·기구 문장만(지시문이 사람을 그리지 않게) */
export function ownFinishes(f: Look, items: (string | { caption: string; scene?: string | null; sure?: boolean })[]): string[] {
  const out: string[] = [];
  for (const x of items) {
    if (out.length >= 2) break;
    const cap = one(typeof x === 'string' ? x : x.caption, 140); const scene = typeof x === 'string' ? '' : String(x.scene ?? '');
    const k = typeof x !== 'string' && x.sure ? f.key : lookOf(cap)?.key ?? lookOf(scene)?.key;
    if (!cap || k !== f.key) continue;
    const fin = finishLine(scene); const capOk = typeof x === 'string' || !PEOPLE.test(cap);
    const line = one(capOk ? (fin ? `${cap} — ${fin}` : cap) : fin, 300);
    if (line && !out.some((o) => o.startsWith(line.slice(0, 40)))) out.push(line);
  }
  return out;
}
/** 생성 지시문에 끼울 '이 곳의 실제 마감·기구' 줄 — 시설을 못 찾으면 '' */
export function placeLine(texts: string[], own: string[] = []): { line: string; look: Look | null } {
  const f = lookIn(texts); const text = texts.join(' ');
  if (!f) return { line: '', look: null };
  const where = `the ${f.place}${APT.test(text) ? ' of a modern Korean apartment complex community center' : ''}`;
  const line = own.length
    ? `Place: ${where}. Follow this company's own photos of it for finishes and equipment (Korean descriptions): ${own.join(' / ')}`
    : `Place: ${where}. Real finishes and equipment: ${f.en}.`;
  return { line, look: f };
}
