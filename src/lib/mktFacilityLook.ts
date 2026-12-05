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
/** 회사 자체 실사 중 같은 시설 사진의 AI 설명(최대 2줄) — 사진 AI 설명만으로 시설을 맞춤(이름·태그는 사람이 붙여 틀릴 수 있음) */
export function ownFinishes(f: Look, captions: string[]): string[] {
  const out: string[] = [];
  for (const x of captions) {
    if (out.length >= 2) break;
    const c = one(x, 140);
    if (c && lookOf(c)?.key === f.key && !out.includes(c)) out.push(c);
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
