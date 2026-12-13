import { z } from 'zod';
import * as D from './mktCarouselDraw';
import { EDIT_MODEL_IDS } from './mktEditModels';
import { repeats } from './mktText';
import { ctaBodyParts, fixCount, headPair, quotePlan, splitSentences } from './mktCardText';
export { repeats };

/**
 * #544(대표 10/24 '바디랩 표지가 다 똑같다 · 바탕 글자 위에 또 글자 · 브랜드별 레퍼런스와 비교해 개선한 뒤 승인 다시'): 서버가 그리는 자동 시안의 '피드 틀'.
 * 브랜드 키트에서 고른 틀(3~4종)을 돌려 쓰고 — 최근 3개 게시물과 같은 틀·같은 사진은 쓰지 않음 — 색·머리줄·연락처 줄·시리즈 머리말은 키트 값.
 * 근거: docs/handoff/BRAND_FEED_REFERENCE_2026-10-24.md 4번 표(남의 피드에서는 구성·흐름만 — 그림·문구·로고·색은 쓰지 않음). 회사·브랜드 이름과 색은 코드에 넣지 않는다.
 * 그리기: 사진·그러데이션·휴대폰 틀은 sharp, 글자·도형 층은 next/og(satori) — 카드뉴스(#499-5)와 같은 글꼴·낱말 줄바꿈.
 * 사진 틀은 자료실 '마케팅/시안 바탕(글자 없는 사진)'(또는 태그 '글자없음') 사진만 — 글자 든 그림 위에 글자를 얹지 않는다.
 */
type Need = 'photo' | 'photos4' | 'screen' | 'screen_wide' | 'points' | 'compare' | 'prices' | null;
export const FEED_TEMPLATES = {
  title: { label: '제목형', desc: '바탕 색 + 포인트 색 머리말 + 큰 제목', need: null },
  list: { label: '번호 목록형', desc: '제목 + 01~05 핵심 목록', need: 'points' },
  photo_fade: { label: '사진 + 아래 그러데이션', desc: '글자 없는 실사 + 아래쪽 바탕 색 그러데이션 + 제목', need: 'photo' },
  photo_dim: { label: '사진 덧칠형', desc: '실사 + 어두운 덧칠 + 가운데 제목', need: 'photo' },
  /** #280 ⑤(데스크톱 12/10 표지 구조 — 색·로고·문구는 브랜드 키트 것) 사진 전체 + 아래 검정 그러데이션 + 위 작은 시리즈 이름(머리말) + 두 줄 제목(첫 줄 흰색·둘째 줄 포인트 색) */
  photo_full: { label: '사진 전체 + 두 줄 제목', desc: '실사 전체 + 아래 어두운 그러데이션 + 위 작은 시리즈 이름 + 두 줄 제목(둘째 줄 포인트 색)', need: 'photo' },
  photo_caption: { label: '사진 + 작은 제목', desc: '실사를 가리지 않게 아래 한 줄 제목', need: 'photo' },
  grid4: { label: '사진 4분할', desc: '실사 4장 + 이름표 + 위 제목', need: 'photos4' },
  phone: { label: '휴대폰 화면형', desc: '휴대폰 틀 안에 실제 화면 캡처 + 제목', need: 'screen' },
  laptop: { label: '노트북 화면형', desc: '노트북 틀 안에 PC 화면 캡처(가로) + 제목', need: 'screen_wide' }, // #262(대표 10/25 ④)
  vs: { label: 'VS 비교형', desc: '두 칸 비교 + 가운데 VS + 아래 로고', need: 'compare' },
  poster: { label: '이벤트 포스터', desc: '강한 색 세트 + 아주 큰 제목 + 혜택 + 기간·연락처', need: null },
  price: { label: '가격 카드', desc: '제목 + 기간·금액 칸(재료에 있는 금액만)', need: 'prices' },
  statement: { label: '큰 글씨 강조형', desc: '짙은 바탕 + 큰 문장 + 핵심어 동그라미', need: null },
  report: { label: '리포트 표지형', desc: '시리즈 머리말 + 큰 제목 + 아래 한 줄', need: null },
  /** 12/02 대표 '둘 다 진행' — 12/01 디자인 시안(docs/handoff/design-ref/hilink-feed-1201) 배치: 2장부터도 면 배치(renderPanelPage) */
  panel: { label: '면 배치형(12/01 시안)', desc: '진한 면 + 머리말 알약 + 큰 제목 + 둥근 사진 칸 + 넘겨 보기 — 2장부터 큰 제목·비교·문의 띠 면 배치', need: 'photo' },
} as const satisfies Record<string, { label: string; desc: string; need: Need }>;
export type TemplateId = keyof typeof FEED_TEMPLATES;
export const TEMPLATE_IDS = Object.keys(FEED_TEMPLATES) as [TemplateId, ...TemplateId[]];
export const NEED_LABEL: Record<Exclude<Need, null>, string> = {
  photo: "사진 필요 — 사진 AI 설명에서 [광고에 씀]으로 고른 글자 없는 실사(또는 '마케팅/시안 바탕' 폴더)", photos4: '시안 바탕 사진 4장 이상', screen: "화면 캡처 필요 — 자료실 '영상 화면 캡처' 폴더", screen_wide: "PC 화면 캡처(가로) 필요 — 자료실 '영상 화면 캡처' 폴더",
  points: '글에 핵심 3개 이상일 때', compare: '글이 두 가지를 견줄 때', prices: '브랜드 키트 재료(주력 상품)에 금액이 2개 이상 있을 때',
};
/** 브랜드 성격별 묶음(레퍼런스 문서 4번 표의 브랜드별 틀을 업종 중립 이름으로) — 고른 뒤 틀을 하나씩 켜고 끌 수 있음 */
export const FEED_STYLES = {
  trust: { label: '신뢰형 — 진한 바탕·포인트 색·실사', templates: ['title', 'list', 'photo_fade', 'grid4'] },
  tech: { label: '기술·앱형 — 휴대폰 화면·실사 덧칠·비교', templates: ['phone', 'laptop', 'photo_dim', 'vs', 'list'] },
  event: { label: '매장 이벤트형 — 강한 색 포스터·가격·사진', templates: ['poster', 'price', 'photo_caption'] },
  product: { label: '제품 화면형 — 화면 카드·큰 글씨·리포트', templates: ['phone', 'laptop', 'statement', 'report'] },
  panel: { label: '면 배치형 — 진한 면·포인트 색·밝은 면, 큰 글자, 구조 카드(12/01 시안)', templates: ['panel'] },
} as const satisfies Record<string, { label: string; templates: readonly TemplateId[] }>;
export type StyleId = keyof typeof FEED_STYLES;
/** 이벤트 포스터·가격 카드(매장 이벤트형) 색 세트 — 게시물마다 돌려 씀(바탕·글자·혜택 띠) */
export const EVENT_SETS = [
  { bg: '#1D4ED8', fg: '#FFFFFF', accent: '#FACC15' }, { bg: '#EC4899', fg: '#FFFFFF', accent: '#FFFFFF' },
  { bg: '#DC2626', fg: '#FFFFFF', accent: '#111111' }, { bg: '#FACC15', fg: '#111111', accent: '#111111' },
] as const;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const feedInput = z.object({
  style: z.enum(Object.keys(FEED_STYLES) as [StyleId, ...StyleId[]]).nullable().optional(),
  templates: z.array(z.enum(TEMPLATE_IDS)).max(TEMPLATE_IDS.length).optional(),
  palette: z.object({ bg: hex.nullable().optional(), bg2: hex.nullable().optional(), accent: hex.nullable().optional(), text: hex.nullable().optional() }).optional(),
  header: z.string().trim().max(40).nullable().optional(), contact: z.string().trim().max(80).nullable().optional(), kicker: z.string().trim().max(16).nullable().optional(),
  /** 12/03 대표 "다른 업체 이름이 보이지 않도록": 사진에 다른 업체 이름·로고가 보이면 원본은 시안에 안 쓰고(보정본으로), 보정 지시문에 그 글자를 지우라고 넣음 */
  hideBrands: z.boolean().nullable().optional(),
  /** 12/03 대표 "현장사진을 실사에 가까운 사진으로 리뉴얼 … 광고에 더 적합하게"(데스크톱 #161 ③): 시안 사진 쓰는 방식 —
   *  original = 원본도 씀(기본, 지금 그대로) · retouch = 원본은 안 씀 → 강하게 보정한 사진 · new = 원본은 안 씀 → 광고 사진으로 새로(현장 참고) 먼저, 검사에 걸리면 강하게 보정 */
  photoUse: z.enum(['original', 'retouch', 'new']).nullable().optional(),
  /** 12/03 17:30 데스크톱 (가)(나): [보정본으로 다시 만들기] '브랜드 키트대로'의 보정 모델(비면 Qwen) · 강하게 보정을 2단계(지울 것 먼저 지운 뒤 광고 리뉴얼(강))로 */
  retouchModel: z.enum(EDIT_MODEL_IDS).nullable().optional(),
  retouchTwoStep: z.boolean().nullable().optional(),
  /** #260(대표 12/09 '지금 생성된 사진들 실사랑 거리가 너무 멉니다' · '레퍼런스를 넣어 새로'): 빈 칸 생성 모델 — 비면 예전 그대로(맞는 실사 편집 · 없으면 Ideogram 4 글로 새로),
   *  고르면 모든 칸을 그 편집 모델로 '그 브랜드 실제 시설 사진을 참고 이미지로 넣어 글 장면을 새로'(Seedream·Kling·Qwen·Grok) */
  genModel: z.enum(EDIT_MODEL_IDS).nullable().optional(),
  /** #223 C(데스크톱 12/04 '광고에 쓸 사진은 사람이 고른 것만이 기본값'): approved = [광고에 씀]으로 고른 사진·[쓸 만함] 보정본·실사 참고 생성 사진만(기본) · auto = 예전처럼 자료실 전체에서 AI 가 고름 */
  photoPick: z.enum(['approved', 'auto']).nullable().optional(),
  /** #271 (나) 제목 글씨체: gothic = 고딕 굵게(Pretendard 800, 기본) · serif = 명조 제목(Noto Serif KR 굵게) — 브랜드 글꼴을 올렸으면 그 글꼴이 먼저 */
  titleFont: z.enum(['gothic', 'serif']).nullable().optional(),
});
export type FeedStored = z.infer<typeof feedInput>;
/** 저장 값 정리: 틀은 중복 없이 카탈로그 순서로, 빈 글자는 뺌 */
export function normalizeFeed(i: FeedStored): FeedStored {
  const templates = TEMPLATE_IDS.filter((t) => (i.templates ?? []).includes(t));
  const palette = Object.fromEntries(Object.entries(i.palette ?? {}).filter(([, v]) => !!v).map(([k, v]) => [k, String(v).toUpperCase()]));
  return { style: i.style ?? null, templates, palette, header: i.header || null, contact: i.contact || null, kicker: i.kicker || null, ...(i.hideBrands ? { hideBrands: true } : {}), ...(i.photoUse && i.photoUse !== 'original' ? { photoUse: i.photoUse } : {}),
    ...(i.retouchModel ? { retouchModel: i.retouchModel } : {}), ...(i.retouchTwoStep ? { retouchTwoStep: true } : {}), ...(i.genModel ? { genModel: i.genModel } : {}), ...(i.photoPick ? { photoPick: i.photoPick } : {}), ...(i.titleFont === 'serif' ? { titleFont: 'serif' as const } : {}) };
}

export type Kit = { style: StyleId | null; templates: TemplateId[]; bg: string; bg2: string; accent: string; text: string; header: string; contact: string; kicker: string; from: D.ColorFrom | null; hideBrands?: boolean; titleFont?: D.TitleFont };
const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export const mix = (a: string, b: string, t: number) => `#${rgb(a).map((x, i) => Math.round(x + (rgb(b)[i] - x) * t).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const rgba = (c: string, a: number) => `rgba(${rgb(c).join(',')},${a})`;
const dark = (c: string) => D.lum(c) < 0.45;
const on = (c: string) => (dark(c) ? '#FFFFFF' : '#111111');
const contrast = (a: string, b: string) => { const [x, y] = [D.lum(a), D.lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** 글자로 쓰는 포인트 색(머리말·번호·강조 테두리): 바탕과 대비 3:1(큰 글자 기준)이 안 되면 밝게/어둡게 — 남색 바탕에 파란 포인트 같은 경우 */
export const ink = (c: string, bg: string) => { let x = c; for (let i = 0; i < 8 && contrast(x, bg) < 3; i++) x = mix(x, dark(bg) ? '#FFFFFF' : '#000000', 0.2); return x; };
/** 키트 값 + 기본값: 바탕 = 피드 틀 → 영상 끝 화면 → 브랜드 색 → 회사 기본 색(brandColorInfo) · 보조·포인트·글자는 바탕에서 */
export function kitOf(feed: FeedStored | null | undefined, color: { color: string | null; from: D.ColorFrom | null }, brand: string): Kit {
  const p = feed?.palette ?? {};
  const bg = color.color ?? '#1E293B'; const dk = dark(bg);
  const templates = TEMPLATE_IDS.filter((t) => (feed?.templates ?? []).includes(t));
  return { style: (feed?.style as StyleId) ?? null, templates, bg, bg2: D.okColor(p.bg2) ?? mix(bg, dk ? '#FFFFFF' : '#000000', dk ? 0.12 : 0.16),
    accent: D.okColor(p.accent) ?? mix(bg, dk ? '#FFFFFF' : '#000000', dk ? 0.62 : 0.55), text: D.okColor(p.text) ?? (dk ? '#FFFFFF' : '#111827'),
    header: (feed?.header ?? '').trim() || brand, contact: (feed?.contact ?? '').trim(), kicker: (feed?.kicker ?? '').trim(), from: color.from, hideBrands: !!feed?.hideBrands, titleFont: feed?.titleFont === 'serif' ? 'serif' : 'gothic' };
}

/**
 * M3(데스크톱 12/09 라7: 3장 모두 같은 초록 바탕 + 같은 띠): 표지 뒤 화면 장 색 — 표지 색과 번갈아(짙은 키트면 밝은 면, 밝은 키트면 짙은 면) ·
 * 연락처 띠는 표지·행동 장에만(안쪽 장에서 빼서 같은 띠가 장마다 되풀이되지 않게)
 */
export function altKit(kit: Kit, k: number): Kit {
  const inner = { ...kit, contact: '' };
  if (k % 2 === 1) return inner; // 홀수 번째 안쪽 장은 표지 색
  const bg = dark(kit.bg) ? mix(kit.bg, '#FFFFFF', 0.9) : mix(kit.bg, '#000000', 0.78);
  const bg2 = mix(bg, dark(bg) ? '#FFFFFF' : '#000000', 0.08); const text = dark(bg) ? '#FFFFFF' : '#111827';
  return { ...inner, bg, bg2, text, accent: ink(kit.accent, bg) };
}
/**
 * 로컬 12/13 ②(대표 '4개 브랜드 모두 진한 바탕 — 브랜드 구분이 안 됨', 레퍼런스 = 밝은 바탕): 키트 색 그대로 바탕(bg)과 글자(text)를 뒤집은 밝은 판.
 * 키트 바탕이 원래 밝으면 그대로. 바탕 면이 키트 색인 틀만(사진 덮개·한마디형·포스터·면 배치는 그 틀 색 그대로)
 */
export const LIGHT_TEMPLATES: TemplateId[] = ['title', 'list', 'phone', 'laptop', 'grid4', 'vs', 'price', 'report'];
export function lightKit(kit: Kit): Kit {
  if (!dark(kit.bg)) return kit;
  const bg = dark(kit.text) ? '#FFFFFF' : kit.text; const text = dark(kit.bg) ? kit.bg : '#111827';
  return { ...kit, bg, bg2: mix(bg, kit.bg, 0.08), text, accent: ink(kit.accent, bg) };
}
/** 로컬 12/14 2차(다짐 2건 모두 밝은 판): 밝은 키트는 진한 판과 번갈아 — 바탕·글자 뒤집기(lightKit 의 거꾸로) */
export function darkKit(kit: Kit): Kit {
  if (dark(kit.bg)) return kit;
  const bg = dark(kit.text) ? kit.text : '#111827'; const text = kit.bg;
  return { ...kit, bg, bg2: mix(bg, '#FFFFFF', 0.08), text, accent: ink(kit.accent, bg) };
}
export const isDark = (c: string) => dark(c);
export type Tone = 'light' | 'dark' | 'photo';
/** 표지 밝기 기록(같은 브랜드 다음 표지가 번갈아 쓰게) — 한마디형(늘 진한 바탕)은 'dark' · 사진·포스터·면 배치 표지는 'photo'(번갈아 세지 않음) */
export const DARK_ONLY: TemplateId[] = ['statement'];
export const coverTone = (t: TemplateId | string, kit: Kit, light: boolean, deep = false): Tone => (LIGHT_TEMPLATES.includes(t as TemplateId) ? (dark(kit.bg) ? (light ? 'light' : 'dark') : (deep ? 'dark' : 'light')) : DARK_ONLY.includes(t as TemplateId) ? 'dark' : 'photo');
/** 앞 표지 밝기(기록이 없으면 틀·키트로 짐작) → 이번 표지를 밝은 판으로 — 같은 브랜드 가장 가까운 글이 진한 판이면 밝은 판(진한 판 3번 연속 없게 번갈아) */
export const wantLight = (prev: { t: string | null; tone?: string | null }[], kit: Kit) => {
  const tones = prev.slice(0, 2).map((p) => (p.tone === 'light' || p.tone === 'dark' || p.tone === 'photo' ? p.tone : p.t ? coverTone(p.t, kit, false) : null));
  return dark(kit.bg) && (tones[0] === 'dark' || (tones[0] !== 'light' && tones[1] === 'dark'));
};
/** AI 가 원고와 함께 낸 시안 칸(#544) — 금액·기간은 재료에 있는 숫자만 남김 */
export type FeedCard = { kicker?: string; points?: string[]; left?: string; right?: string; keyword?: string; period?: string; prices?: { label: string; value: string }[] };
export const CARD_FORMAT = { type: 'object', additionalProperties: false, required: ['kicker', 'kickerAlts', 'points', 'left', 'right', 'keyword', 'period', 'prices'],
  properties: { kicker: { type: 'string' }, kickerAlts: { type: 'array', items: { type: 'string' } }, points: { type: 'array', items: { type: 'string' } }, left: { type: 'string' }, right: { type: 'string' }, keyword: { type: 'string' }, period: { type: 'string' },
    prices: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'value'], properties: { label: { type: 'string' }, value: { type: 'string' } } } } } } as const;
export const CARD_GUIDE = "- card: 시안 그림 칸(짧게) — kicker(표지 위 작은 머리말 2~8자 — 이 글 내용을 한마디로, 글마다 다르게), kickerAlts(다른 머리말 후보 2개), points(본문 핵심 3~5개, 각 18자 안, 번호·기호 없이), left·right(글이 두 가지를 견줄 때만 각 10자 안 — 아니면 빈 문자열), keyword(첫 줄에서 강조할 낱말 하나), period(재료에 기간이 있을 때만 '10/1~10/31' 꼴 — 없으면 빈 문자열), prices(재료에 있는 가격만 {label:'3개월', value:'19만원'} — 없으면 빈 배열).";
const cut = (s: unknown, n: number) => { const a = [...String(s ?? '').replace(/\s+/g, ' ').trim()]; return a.length <= n ? a.join('') : `${a.slice(0, n - 1).join('').trim()}…`; };
const nums = (s: string) => (s.match(/\d[\d,.]*/g) ?? []).map((x) => x.replace(/[,.]/g, ''));
export function cardFrom(o: any, material: string): FeedCard | undefined {
  if (!o || typeof o !== 'object') return undefined;
  const have = new Set(nums(material));
  const inMaterial = (s: string) => nums(s).length > 0 && nums(s).every((n) => have.has(n));
  return { kicker: cut(o.kicker, 10), points: (Array.isArray(o.points) ? o.points : []).map((x: unknown) => cut(x, 22)).filter(Boolean).slice(0, 5), left: cut(o.left, 14), right: cut(o.right, 14), keyword: cut(o.keyword, 12),
    period: o.period && inMaterial(String(o.period)) ? cut(o.period, 24) : '',
    prices: (Array.isArray(o.prices) ? o.prices : []).filter((p: any) => p?.label && p?.value && inMaterial(String(p.value))).map((p: any) => ({ label: cut(p.label, 10), value: cut(p.value, 12) })).slice(0, 4) };
}

/** 187차 ⑤ 머리말 비교용(띄어쓰기·문장부호·대소문자 무시) */
export const kickerKey = (s: unknown) => String(s ?? '').replace(/[\s·.,!?~'"‘’“”()\[\]「」『』<>《》-]/g, '').toLowerCase();
/** 187차 ⑤(대표 '표지 머리말이 다 같다'): 브랜드 키트 머리말을 채웠으면 그 값으로 고정(AI 머리말은 비움 — 그림은 키트 값),
 *  비웠으면 AI 머리말 → 게시 시각이 가까운 같은 브랜드 글 머리말과 겹치면 후보(kickerAlts)에서 → 다 겹치면 비움(같은 머리말을 또 쓰지 않음) */
export function pickKicker(card: FeedCard | undefined, alts: unknown, near: string[], fixed: string): FeedCard | undefined {
  if (!card) return card;
  if (fixed.trim()) return { ...card, kicker: '' };
  const used = new Set(near.map(kickerKey).filter(Boolean));
  const cands = [card.kicker, ...(Array.isArray(alts) ? alts : [])].map((x) => cut(x, 10)).filter((x) => kickerKey(x).length >= 2);
  return { ...card, kicker: cands.find((k) => !used.has(kickerKey(k))) ?? '' };
}

export type Hints = { head: string; sub: string; kicker: string; points: string[]; left: string; right: string; keyword: string; period: string; prices: { label: string; value: string }[]; title?: string };
/** 12/03 로컬 C3: 두 글이 거의 같은 말인지(2글자 넘는 낱말의 60% 이상이 겹침) — 표지 작은 글이 큰 제목을 되풀이하면 뺌 */
const wordSet = (s: string) => new Set(s.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter((w) => [...w].length >= 2));
export function samey(a: string, b: string) { const A = wordSet(a), B = wordSet(b); if (!A.size || !B.size) return false; const [small, big] = A.size <= B.size ? [A, B] : [B, A]; let n = 0; for (const w of small) if ([...big].some((x) => x.includes(w) || w.includes(x))) n++; return n / small.size >= 0.6; }
const BULLET = /^\s*(?:\d{1,2}(?:\.(?!\d)|\))|0\d(?=\s)|[①-⑩]|-(?![\d.])|[•·▶■□✔✓☑]|[✅🔹🔸▪◆])\s*/u;
/** 그림에 넣을 칸: AI 칸(card) 먼저, 없으면 글에서(목록 줄·'3개월 19만원'·'10/1~10/31'·'A vs B') */
export function hintsOf(o: { head: string; sub: string; title: string; body: string; card?: FeedCard | null; kit: Kit }): Hints {
  const c = o.card ?? {};
  const lines = o.body.split('\n').map((l) => l.trim()).filter(Boolean);
  const bullets = lines.filter((l) => BULLET.test(l)).map((l) => cut(l.replace(BULLET, '').replace(/#[^\s#]+/g, ''), 22)).filter((l) => [...l].length >= 2);
  const points = (c.points?.length ?? 0) >= 3 ? c.points! : bullets.length >= 3 ? bullets.slice(0, 5) : c.points ?? [];
  const priceRe = /(\d{1,2}\s*(?:개월|회|주|일권)|1일|일일권)\s*[:：·]?\s*(?:월\s*)?(\d[\d,]*\s*(?:만\s*)?원)/g;
  const found = [...o.body.matchAll(priceRe)].map((m) => ({ label: m[1].replace(/\s+/g, ''), value: m[2].replace(/\s+/g, '') }));
  const prices = (c.prices?.length ?? 0) >= 2 ? c.prices! : found.length >= 2 ? found.slice(0, 4) : [];
  const period = c.period || (o.body.match(/\d{1,2}\s*[./월]\s*\d{1,2}\s*일?\s*(?:\([^)]{1,3}\))?\s*[~∼–-]\s*(?:\d{1,2}\s*[./월]\s*)?\d{1,2}\s*일?/)?.[0] ?? '').replace(/\s+/g, '');
  const vs = `${o.title} ${o.head}`.match(/([^\s,.?!]{1,10}(?:\s[^\s,.?!]{1,8})?)\s*(?:vs\.?|VS|대신)\s*([^\s,.?!]{1,10}(?:\s[^\s,.?!]{1,8})?)/);
  const words = o.head.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter((w) => [...w].length >= 2);
  const keyword = c.keyword && o.head.includes(c.keyword) ? c.keyword : words.sort((a, b) => [...b].length - [...a].length)[0] ?? '';
  const title = o.title.replace(/^\s*\[시험\]\s*/, '').trim();
  const kicker = o.kit.kicker || c.kicker || '';
  // #223 E: 작은 글·머리말이 큰 제목을 되풀이하면 뺌(키트에 적은 머리말은 그대로)
  return { head: o.head, sub: o.sub && repeats(o.sub, o.head) ? '' : o.sub, kicker: kicker && !o.kit.kicker && repeats(kicker, o.head) ? '' : kicker, points, left: c.left || vs?.[1] || '', right: c.right || vs?.[2] || '', keyword, period: cut(period, 24), prices, title };
}

export const usesPhoto = (t: string) => ['photo', 'photos4'].includes(String(FEED_TEMPLATES[t as TemplateId]?.need ?? ''));
export type Assets = { photo: boolean; photos: number; screen: boolean; screenWide?: boolean };
/**
 * 295차 #835(대표 '배경 단색에 글자 하나 툭 놓고 단조롭다'): 사진·화면·도표 없이 바탕 색 + 글자만인 틀 — 표지로는 사진·화면·도표 틀이 하나라도 될 때 쓰지 않음.
 * 이벤트 포스터는 기간(혜택 기간)이 있을 때만 포스터 구성(제목 + 혜택 + 기간·연락처)이라 도표로 봄. 번호 목록·VS·가격 카드 = 도표
 */
export const PLAIN_TEMPLATES: TemplateId[] = ['title', 'statement', 'report'];
/** 로컬 12/13 ③(마케팅 운영 — 표지가 남색 바탕 + 번호 목록): 번호 목록형은 표지로 쓰지 않음(2장부터만) — 표지가 목록형이면 단색 표지로 봄(315차 규칙: 수정 요청 + 자료 요청) */
export const NOT_COVER: TemplateId[] = ['list'];
export const plainCover = (t: TemplateId | string, h: { period?: string }) => PLAIN_TEMPLATES.includes(t as TemplateId) || NOT_COVER.includes(t as TemplateId) || (t === 'poster' && !h.period);
/** 키트에 사진·화면·도표 틀이 없거나 쓸 수 없을 때 표지에 대신 쓰는 공통 틀(키트 색으로 그림) — 사진 먼저 */
export const COVER_FALLBACK: TemplateId[] = ['photo_fade', 'photo_dim', 'phone', 'laptop']; // 로컬 12/13 ③ 목록형 뺌
export function eligible(t: TemplateId, h: Hints, a: Assets) {
  const need = FEED_TEMPLATES[t].need as Need;
  return need === null || (need === 'photo' && a.photo) || (need === 'photos4' && a.photos >= 4) || (need === 'screen' && a.screen) || (need === 'screen_wide' && !!a.screenWide) || (need === 'points' && h.points.length >= 3)
    || (need === 'compare' && !!h.left && !!h.right) || (need === 'prices' && h.prices.length >= 2);
}
export const hash = (s: string) => { let x = 2166136261; for (const ch of s) { x ^= ch.codePointAt(0)!; x = Math.imul(x, 16777619) >>> 0; } return x; };
/** 틀 고르기: 최근 3개(게시 시각이 가까운 같은 브랜드 글)에 쓴 틀은 빼고, 최근 12개에서 덜 쓴 틀 먼저 · prefer = 그 틀 그대로(글만 고친 수정본) · avoid = 다른 틀로 다시 그리기 */
/** #235 bias = 레퍼런스 보드에서 이 브랜드 참고 게시물이 가까웠던 틀(분석 결과 layouts) — 쓴 횟수가 같으면 그 틀 먼저(키트 틀 안에서만) */
export function chooseTemplate(pool: TemplateId[], o: { near: (string | null)[]; usage: Record<string, number>; seed: string; prefer?: string | null; avoid?: string | null; bias?: string[] }): TemplateId | null {
  if (!pool.length) return null;
  if (o.prefer && pool.includes(o.prefer as TemplateId) && o.prefer !== o.avoid) return o.prefer as TemplateId;
  const keep = pool.filter((t) => t !== o.avoid); const fresh = keep.filter((t) => !o.near.includes(t));
  // 295차: 쓸 수 있는 틀이 적어(단색 틀을 빼면 2~3종) 가까운 3개를 다 피할 수 없으면 바로 앞 글(가장 가까운 글) 틀만이라도 피함
  const notLast = keep.filter((t) => t !== o.near[0]);
  const cands = fresh.length ? fresh : notLast.length ? notLast : keep.length ? keep : pool;
  const used = (t: TemplateId) => (o.usage[t] ?? 0) - (o.bias?.includes(t) ? 0.5 : 0);
  return [...cands].sort((a, b) => used(a) - used(b) || hash(o.seed + a) - hash(o.seed + b))[0];
}
/** 자료실 사진 이름 → 4분할 이름표(카메라 파일 이름·숫자만이면 비움) */
export const labelOf = (title: string) => { const t = title.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').trim(); return /^(img|dsc|kakaotalk|photo|사진|image)[\s_-]*\d/i.test(t) || /^\d[\d\s_-]*$/.test(t) ? '' : cut(t, 10); };

// ---------------- 그리기 ----------------
const W = 1080;
/** 안전 영역: 스토리(9:16)는 위 진행 막대·프로필 자리, 아래 24% 비움(답장 칸) · 블로그 대표 이미지는 정사각 */
const boxOf = (H: number) => (H >= 1900 ? { top: 210, bottom: Math.round(H * 0.24) + 24, pad: 80 } : H <= 1100 ? { top: 60, bottom: 60, pad: 72 } : { top: 72, bottom: 76, pad: 80 });
/** 실제 글꼴 폭(#271 Pretendard 800·400, em) — 줄 수를 그림과 같게 센다(로컬 10/24 '사진 덧칠형 제목 4줄 + 작은 글 겹침': 글자 수 어림으로는 3줄인데 그리면 4줄) */
type Meter = (s: string, bold: boolean | 'black') => number;
let meterP: Promise<Meter> | null = null;
function meter(): Promise<Meter> {
  meterP ??= (async () => {
    const f = await D.cardFonts(); const m: any = await import('@pdf-lib/fontkit'); const fk = m.default ?? m;
    const fb = fk.create(f.xb), fr = fk.create(f.rg), fk9 = fk.create(f.bk);
    return (s: string, bold: boolean | 'black') => { const font = bold === 'black' ? fk9 : bold ? fb : fr; return font.layout(s).advanceWidth / font.unitsPerEm; };
  })().catch((e) => { meterP = null; throw e; });
  return meterP;
}
export type FitOpts = { bold?: boolean; /** 로컬 12/13 ⑤ 표지 제목(900) 폭으로 잼 */ black?: boolean; ls?: number; mark?: string; spill?: boolean; /** #271 (라) 제목 자간 줄이는 정도(em, 기본 0.03 = -0.03em) */ track?: number };
/** #271 (라) 레퍼런스에서 읽은 글씨 — 굵기·제목과 본문 크기 비·자간·정렬·핵심 낱말 강조색(색 값은 베끼지 않고 쓰는지만) */
export type RefType = { weight: 'heavy' | 'medium'; ratio: 'big' | 'mid' | 'small'; tracking: 'tight' | 'normal' | 'wide'; align: 'left' | 'center'; accent: boolean };
export const TRACK: Record<RefType['tracking'], number> = { tight: 0.03, normal: 0.01, wide: -0.01 };
const lsOf = (size: number, o: FitOpts) => o.ls ?? -Math.round(size * (o.track ?? 0.03));
/** rows() 와 같은 낱말 줄바꿈(낱말 칸 + 칸 사이 0.26em, 넘치면 다음 줄)으로 몇 줄이 되는지 — 한 낱말이 한 줄보다 길면 Infinity(keep-all 이라 넘침) */
function wrapCount(M: Meter, s: string, size: number, width: number, o: FitOpts) {
  const gap = Math.round(size * 0.26); const ls = lsOf(size, o); let n = 0;
  for (const l of s.split('\n').map((x) => x.trim()).filter(Boolean)) {
    let cur = -1; n++;
    for (const w of D.words(l)) { // #245 (나) 그리기(rows)와 같은 낱말 칸 — 묶은 칸은 칸 안 띄어쓰기 폭까지
      const ww = (w.split(' ').reduce((a, x, i) => a + (i ? gap : 0) + M(x, o.black ? 'black' : o.bold ?? true) * size + ls * [...x].length, 0)) * 1.03; // 3% 여유(글꼴 차이)
      if (ww > width) return Infinity;
      if (cur < 0) cur = ww; else if (cur + gap + ww <= width) cur += gap + ww; else { n++; cur = ww; }
    }
  }
  return Math.max(1, n);
}
export type Fitted = { text: string; size: number; lines: number };
/** 줄 수 안에 드는 가장 큰 글자 크기 — 안 되면 ① 최소 크기의 85%까지 줄여 보고 ② (spill) 한 줄 더 쓰고(틀이 아래 칸을 그만큼 내림)
 *  ③ 그래도 넘치면 낱말 단위로 잘라 '…'. 줄바꿈(\n)이 있으면 푼 글도 시험 — 정해 둔 줄 수를 넘겨 아래 글·사진과 겹치는 일이 없게 */
export function fitTo(M: Meter, s: string, width: number, lines: number, max: number, min: number, o: FitOpts = {}): Fitted {
  const down = (a: number, b: number) => { const r: number[] = []; for (let z = a; z > b; z -= 2) r.push(z); return r.concat(b); };
  const tryAt = (t: string, n: number, sizes: number[]) => { for (const z of sizes) { const k = wrapCount(M, t, z, width, o); if (k <= n) return { text: t, size: z, lines: k }; } return null; };
  const flat = s.replace(/\s*\n\s*/g, ' ').trim();
  const texts = flat !== s ? [s, flat] : [s];
  for (const t of texts) { const r = tryAt(t, lines, down(max, Math.max(12, Math.floor(min * 0.85)))); if (r) return r; }
  if (o.spill !== false) for (const t of texts) { const r = tryAt(t, lines + 1, down(max, min)); if (r) return r; }
  const n = o.spill !== false ? lines + 1 : lines; const words = flat.split(/\s+/);
  // #235(#234-3 블로그 표지 제목이 '…'로 잘림): 자르기 전에 더 작은 글자(최소의 70%까지)로 한 번 더 — 글이 잘리는 것보다 조금 작은 글자가 낫다
  for (const t of texts) { const r = tryAt(t, n, down(Math.max(12, Math.floor(min * 0.85) - 2), Math.max(12, Math.floor(min * 0.7)))); if (r) return r; }
  for (let k = words.length - 1; k >= 1; k--) {
    const t = `${words.slice(0, k).join(' ').replace(/[\s,.·…]+$/, '')}…`; const c = wrapCount(M, t, min, width, o);
    if (c <= n) return { text: t, size: min, lines: c };
  }
  return { text: cut(flat, 6), size: min, lines: 1 };
}
/** 12/03 로컬 C3: 줄 수는 그대로 두고 줄 길이를 고르게 — ① 한 글자 꾸밈말(또·한·더·안·못·새·첫…)은 뒤 낱말과 붙여 줄 끝에 홀로 남지 않게
 *  ② 가장 긴 줄이 가장 짧아지는 자리에서 끊고 ③ 같은 길이면 쉼표·조사(은·는·이·가·을·를·에·도·로…) 뒤에서 끊음. '…'로 자른 글·이미 줄을 나눈 글은 그대로 */
const GLUE = D.GLUE; // #245 그리기·줄 세기와 같은 묶음
const SOFT_END = /[,，.!?…은는이가을를에도로와과만서고면요죠데게께의]$/;
export function balance(M: Meter, f: Fitted, width: number, o: FitOpts = {}): Fitted {
  if (f.lines < 2 || f.lines > 4 || f.text.includes('\n') || f.text.endsWith('…')) return f;
  const words = f.text.split(/\s+/).filter(Boolean);
  const groups: string[] = [];
  for (const w of words) { const last = groups[groups.length - 1]; if (last !== undefined && GLUE.has(last.split(' ').pop()!)) groups[groups.length - 1] = `${last} ${w}`; else groups.push(w); }
  if (groups.length < f.lines) return f;
  const size = f.size; const gap = Math.round(size * 0.26); const ls = lsOf(size, o);
  const ww = (w: string) => (M(w, o.black ? 'black' : o.bold ?? true) * size + ls * [...w].length) * 1.03;
  const gw = groups.map((g) => g.split(' ').reduce((a, w, i) => a + (i ? gap : 0) + ww(w), 0));
  const lineW = (a: number, b: number) => gw.slice(a, b).reduce((x, y, i) => x + (i ? gap : 0) + y, 0);
  let best: { cost: number; cuts: number[] } | null = null;
  const walk = (start: number, left: number, cuts: number[]) => {
    if (left === 1) {
      const all = [...cuts, groups.length]; let prev = 0; let max = 0; let pen = 0;
      for (const c of all) { const l = lineW(prev, c); if (l > width) return; max = Math.max(max, l); prev = c; }
      for (const c of cuts) if (!SOFT_END.test(groups[c - 1])) pen += size * 0.35;
      const cost = max + pen; if (!best || cost < best.cost - 0.5) best = { cost, cuts: [...cuts] };
      return;
    }
    for (let c = start + 1; c <= groups.length - left + 1; c++) walk(c, left - 1, [...cuts, c]);
  };
  walk(0, f.lines, []);
  if (!best) return f;
  const cuts = [0, ...(best as { cuts: number[] }).cuts, groups.length];
  return { ...f, text: cuts.slice(1).map((c, i) => groups.slice(cuts[i], c).join(' ')).join('\n') };
}
const svg = (w: number, h: number, inner: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${inner}</svg>`);
const vgrad = (w: number, h: number, stops: [number, string, number][]) => svg(w, h, `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">${stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/>`);
const fill = (w: number, h: number, c: string, a = 1, r = 0) => svg(w, h, `<rect width="${w}" height="${h}" rx="${r}" ry="${r}" fill="${c}" fill-opacity="${a}"/>`);
async function cover(buf: Buffer, w: number, h: number, r = 0, focus = false) {
  const sharp = (await import('sharp')).default; // 12/03 로컬 C4: focus = 사진 칸(면 배치)은 눈에 띄는 부분(사람·기기·글자 판) 기준으로 자름 — 가운데 자르기는 기기 화면·얼굴 위가 잘렸음
  const img = await sharp(buf).rotate().resize(w, h, { fit: 'cover', position: focus ? sharp.strategy.attention : 'centre' }).ensureAlpha().png().toBuffer();
  return r ? sharp(img).composite([{ input: svg(w, h, `<rect width="${w}" height="${h}" rx="${r}" ry="${r}"/>`), blend: 'dest-in' }]).png().toBuffer() : img;
}
/**
 * M3(데스크톱 12/09 라6: 첫 장 노트북 속 화면이 너무 작아 안 읽힘): 가로(PC) 캡처를 노트북 화면 칸(sw×sh)에 통째로 줄여 넣으면 글자가 원래의 절반 아래로 작아짐 —
 * 원래 크기의 minScale(기본 0.8) 아래로 줄어들 캡처는 칸 비율 그대로 일부만 잘라 확대. 자를 곳 = 위·가운데·아래 × 왼쪽·가운데·오른쪽 9곳 중 내용이 가장 많은(정보량) 곳, 같으면 위쪽.
 */
export async function zoomWide(buf: Buffer, sw: number, sh: number, minScale = 0.8): Promise<{ data: Buffer; zoom: number }> {
  const sharp = (await import('sharp')).default;
  const src = await sharp(buf).rotate().png().toBuffer(); const m = await sharp(src).metadata(); const iw = m.width ?? 0, ih = m.height ?? 0;
  if (!iw || !ih) return { data: buf, zoom: 1 };
  const fit = Math.max(sw / iw, sh / ih); // 칸을 채우는 배율(cover)
  if (fit >= minScale) return { data: buf, zoom: 1 };
  const cw = Math.min(iw, Math.round(sw / minScale)); const ch = Math.min(ih, Math.round(cw * sh / sw));
  if (cw >= iw * 0.95 && ch >= ih * 0.95) return { data: buf, zoom: 1 };
  const xs = [...new Set([0, Math.round((iw - cw) / 2), iw - cw])], ys = [...new Set([0, Math.round((ih - ch) / 2), ih - ch])];
  let best = { x: 0, y: 0, e: -1 };
  for (const y of ys) for (const x of xs) {
    const st = await sharp(src).extract({ left: x, top: y, width: cw, height: ch }).resize(240).greyscale().stats();
    const e = st.entropy + (y === 0 ? 0.05 : 0); // 같은 정보량이면 위쪽(제목·메뉴 줄이 보이게)
    if (e > best.e + 1e-6) best = { x, y, e };
  }
  return { data: await sharp(src).extract({ left: best.x, top: best.y, width: cw, height: ch }).png().toBuffer(), zoom: Math.round((iw / cw) * 100) / 100 };
}
/** 휴대폰 틀 안 화면: 세로 캡처는 폭에 맞추고 위에서부터(양옆 메뉴·글자가 잘리지 않게, 아래가 남으면 캡처 맨 아래 색) — 가로 캡처만 가운데 잘라 채움 */
/** 본문 끝·가운데에 붙은 전화번호('문의 1555-2564' · '상담 02-123-4567') */
export const PHONE_TAIL = /(?:(?:문의|상담|전화|예약|대표\s*번호)\s*[:：]?\s*)?(?:0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}|1[5-9]\d{2}[-.\s]?\d{4})/g;
/**
 * 로컬 12/14 가(하이링크 표지 앱 캡처 상태줄에 통신사 이름 'SKT' — 두 번째 지적): 휴대폰 틀에 넣는 세로 캡처는 맨 위 상태줄(시간·통신사·배터리)을 그 줄 바탕색으로 덮음.
 * 위에서부터 줄마다 왼쪽 끝 색과 다른 점이 있는지 보고 — 위 4% 안에서 시작해 2.5% 안에 끝나는 첫 글자 띠(상태줄 글자)와 그 아래 빈 줄 조금까지. 그런 띠가 없으면 그대로
 */
export async function hideStatusBar(buf: Buffer): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  const base = await sharp(buf).rotate().png().toBuffer(); const m = await sharp(base).metadata(); const W0 = m.width ?? 0, H0 = m.height ?? 0;
  if (!W0 || !H0 || W0 / H0 > 0.75) return base;
  const sw = 240; const sh = Math.round(H0 * sw / W0);
  const { data, info } = await sharp(base).resize(sw, sh).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = (x: number, y: number) => { const k = (y * sw + x) * info.channels; return [data[k], data[k + 1], data[k + 2]]; };
  const ink = (y: number) => { const b = px(1, y); let n = 0; for (let x = 0; x < sw; x++) { const c = px(x, y); if (Math.abs(c[0] - b[0]) + Math.abs(c[1] - b[1]) + Math.abs(c[2] - b[2]) > 90) n++; } return n >= 2; };
  const limit = Math.round(sh * 0.09); let y = 0;
  while (y < limit && !ink(y)) y++;
  const start = y; if (start >= Math.round(sh * 0.04)) return base;
  while (y < limit && ink(y)) y++;
  if (y - start > Math.round(sh * 0.025) || y >= limit) return base; // 큰 제목 등 상태줄이 아닌 것
  let end = y; while (end < limit && !ink(end) && end - y < Math.round(sh * 0.012)) end++;
  const band = Math.min(H0, Math.round((end + 1) * H0 / sh)); const [r, g, b] = px(1, 1);
  return sharp(base).composite([{ input: svg(W0, band, `<rect width="${W0}" height="${band}" fill="rgb(${r},${g},${b})"/>`), left: 0, top: 0 }]).png().toBuffer();
}
async function screenFit(buf0: Buffer, w: number, h: number, r: number) {
  const sharp = (await import('sharp')).default;
  const m = await sharp(buf0).metadata(); const [iw, ih] = (m.orientation ?? 1) >= 5 ? [m.height ?? 0, m.width ?? 0] : [m.width ?? 0, m.height ?? 0];
  if (!iw || !ih || iw / ih > 0.75) return cover(buf0, w, h, r);
  const buf = await hideStatusBar(buf0).catch(() => buf0);
  const img = await sharp(buf).rotate().resize({ width: w }).ensureAlpha().png().toBuffer();
  const rh = (await sharp(img).metadata()).height ?? h;
  let fitted: Buffer;
  if (rh >= h) fitted = await sharp(img).extract({ left: 0, top: 0, width: w, height: h }).png().toBuffer();
  else {
    const [cr, cg, cb] = await sharp(img).extract({ left: 0, top: rh - 1, width: w, height: 1 }).resize(1, 1).raw().toBuffer();
    fitted = await sharp({ create: { width: w, height: h, channels: 4, background: { r: cr, g: cg, b: cb, alpha: 1 } } }).composite([{ input: img, left: 0, top: 0 }]).png().toBuffer();
  }
  return sharp(fitted).composite([{ input: svg(w, h, `<rect width="${w}" height="${h}" rx="${r}" ry="${r}"/>`), blend: 'dest-in' }]).png().toBuffer();
}
/** #235(대표 12/05 저녁 '앱 기능이면 앱 화면을 보여 주면 되는데'): 사진 칸(w×h) 안에 화면 캡처를 기기 틀째 — 세로 캡처 = 휴대폰, 가로 캡처(1.2 이상) = 노트북.
 *  칸 바탕은 bg(키트 색에서), 모서리 r. 기기는 칸 안에 다 들어가게 줄임(잘리지 않음) */
export async function deviceBox(screen: Buffer, w: number, h: number, bg: string, r = 0): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  const m = await sharp(screen).metadata(); const [iw, ih] = (m.orientation ?? 1) >= 5 ? [m.height ?? 0, m.width ?? 0] : [m.width ?? 0, m.height ?? 0];
  const pad = Math.max(24, Math.round(Math.min(w, h) * 0.06));
  let dev: Buffer;
  if (iw && ih && iw / ih >= 1.2) {
    const bez = 14, base = 20; const room = { w: w - pad * 2, h: h - pad * 2 };
    const sw = Math.max(80, Math.min(room.w - bez * 2, Math.round((room.h - bez * 2 - base) * 16 / 10))); const sh = Math.round(sw * 10 / 16); const lw = sw + bez * 2; const lh = sh + bez * 2 + base;
    dev = await sharp(svg(lw, lh, `<rect width="${lw}" height="${sh + bez * 2}" rx="22" ry="22" fill="#0B0B0F"/><circle cx="${lw / 2}" cy="${bez / 2 + 1}" r="3" fill="#2A2A33"/><rect y="${sh + bez * 2 - 4}" width="${lw}" height="${base + 4}" rx="8" ry="8" fill="#C3C7D0"/><rect x="${Math.round(lw / 2 - 70)}" y="${sh + bez * 2 - 4}" width="140" height="7" rx="3" ry="3" fill="#8E929C"/>`))
      .composite([{ input: await cover((await zoomWide(screen, sw, sh)).data, sw, sh, 6), left: bez, top: bez }]).png().toBuffer(); // M3 라6 확대
  } else {
    const ph = Math.max(200, Math.min(h - pad * 2, Math.round((w - pad * 2) * 2.05))); const pw = Math.round(ph / 2.05); const rx = Math.round(pw * 0.15); const in0 = Math.max(8, Math.round(pw * 0.033));
    const notch = { w: Math.round(pw * 0.27), h: Math.max(10, Math.round(pw * 0.07)) };
    dev = await sharp(svg(pw, ph, `<rect width="${pw}" height="${ph}" rx="${rx}" ry="${rx}" fill="#0B0B0F"/><rect x="4" y="4" width="${pw - 8}" height="${ph - 8}" rx="${rx - 4}" ry="${rx - 4}" fill="none" stroke="#2A2A33" stroke-width="3"/>`))
      .composite([{ input: await screenFit(screen, pw - in0 * 2, ph - in0 * 2, Math.max(8, rx - in0)), left: in0, top: in0 }, { input: fill(notch.w, notch.h, '#0B0B0F', 1, Math.round(notch.h / 2)), left: Math.round((pw - notch.w) / 2), top: in0 + 8 }]).png().toBuffer();
  }
  const dm = await sharp(dev).metadata();
  const base = await sharp(fill(w, h, bg, 1, r)).png().toBuffer();
  return sharp(base).composite([{ input: dev, left: Math.max(0, Math.round((w - (dm.width ?? w)) / 2)), top: Math.max(0, Math.round((h - (dm.height ?? h)) / 2)) }]).png().toBuffer();
}
type Logo = { src: string; w: number; h: number; lum: number };
async function logoOf(buf: Buffer): Promise<Logo> {
  const sharp = (await import('sharp')).default;
  const u = await D.logoUri(buf);
  const { data } = await sharp(buf, { density: 150 }).resize(48, 48, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128) { sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255; n++; }
  return { ...u, lum: n ? sum / n : 0.5 };
}

export type RenderIn = { t: TemplateId; kit: Kit; brand: string; H: number; h: Hints; photo: Buffer | null; photos: { data: Buffer; label: string }[]; screen: Buffer | null; screenWide?: Buffer | null; logo: Buffer | null; font: Buffer | null; set?: { bg: string; fg: string; accent: string }; /** #271 (라) 이 브랜드 레퍼런스의 글씨 */ type?: RefType | null;
  /** 로컬 12/13 ① 표지(1장) — 제목 110~170px·2줄·900 · ② light = 밝은 판(바탕·글자 뒤집기) · ④ screen2 = 두 번째 세로 캡처(겹친 두 대) */ cover?: boolean; light?: boolean; screen2?: Buffer | null; /** 로컬 12/14 2차: 밝은 키트의 진한 판 */ deep?: boolean };
type X = RenderIn & { logoEl: Logo | null; b: ReturnType<typeof boxOf>; width: number; set: { bg: string; fg: string; accent: string }; fitT: (s: string, width: number, lines: number, max: number, min: number, o?: FitOpts) => Fitted; fitB: (s: string, width: number, lines: number, max: number, min: number, o?: FitOpts) => Fitted; /** 표지 큰 제목(110~170px·2줄·900) — 안 들면 null(그 틀 원래 크기로) */ fitC: (s: string, width: number) => Fitted | null };
type Spec = { bg: string; layers: { input: Buffer; left: number; top: number }[]; el: (fam: string) => D.El };
const { h } = D;
const abs = (style: Record<string, unknown>, kids: unknown) => h({ position: 'absolute', ...style }, kids);
const root = (H: number, kids: unknown[]) => h({ position: 'relative', width: W, height: H, fontFamily: 'Pretendard', overflow: 'hidden' }, kids.filter(Boolean));
/** 낱말 줄바꿈(카드뉴스와 같음) */
const rows = (s: string, size: number, o: { center?: boolean } = {}) => s.split('\n').map((l) => l.trim()).filter(Boolean)
  .map((l) => h({ width: '100%', flexWrap: 'wrap', justifyContent: o.center ? 'center' : 'flex-start', columnGap: Math.round(size * 0.26) }, D.words(l).map((w) => h({}, w))));
/** #271 제목 = Pretendard 800 · 자간 -0.03em · 줄 간격 1.2(본문형 큰 글은 lh 를 따로) — 만든 제목 덩어리는 TITLES 에 적어 두고 핵심 낱말 색칠(markKeyword)이 찾음 */
const TITLES = new WeakSet<object>();
const titleEl = (s: string, size: number, color: string, fam: string, o: { center?: boolean; lh?: number; w?: number } = {}) => {
  const e = h({ flexDirection: 'column', alignItems: o.center ? 'center' : 'flex-start', fontFamily: fam, fontWeight: o.w ?? D.TW, fontSize: size, lineHeight: o.lh ?? 1.2, letterSpacing: D.tls(size), color, wordBreak: 'keep-all', textAlign: o.center ? 'center' : 'left' }, rows(s, size, o));
  TITLES.add(e); return e;
};
/** #271 (가) 핵심 낱말 1곳만 브랜드 포인트 색 — 처음 그려지는 제목 덩어리(TITLES)에서 그 낱말(띄어 쓴 여러 낱말이면 이어진 칸 모두)이 든 첫 자리.
 *  포인트 색은 제목 바탕(제목 글자색으로 짐작)과 대비 3:1, 제목 색과 거의 같으면 칠하지 않음 */
function markKeyword(root: D.El, kw: string, accent: string) {
  const ks = kw.trim().split(/\s+/).filter(Boolean); if (!ks.length) return root;
  const find = (n: unknown): D.El | null => {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) { for (const c of n) { const r = find(c); if (r) return r; } return null; }
    const e = n as D.El; return TITLES.has(e) ? e : find(e.props?.children);
  };
  const words: D.El[] = [];
  const collect = (n: unknown) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(collect); return; } const e = n as D.El; if (typeof e.props?.children === 'string') words.push(e); else collect(e.props?.children); };
  const strip = (x: string) => x.replace(/[^\p{L}\p{N}]/gu, '');
  const K = ks.map(strip).filter(Boolean); const t = find(root); if (!K.length || !t) return root;
  const st = (t.props?.style ?? {}) as Record<string, unknown>; const tc = typeof st.color === 'string' && /^#[0-9a-f]{6}$/i.test(st.color) ? st.color : null;
  if (!tc) return root;
  collect(t.props?.children);
  const ws = words.map((w) => strip(String(w.props.children)));
  // 한 낱말 = 그 낱말이 든 칸('곳' → '곳에서') · 여러 낱말 = 이어진 칸(첫 칸은 끝이 같고, 마지막 칸은 앞이 같고(조사 붙음), 가운데는 같음)
  const hit = (i: number) => K.every((k, j) => { const w = ws[i + j]; if (!w) return false; return K.length === 1 ? w.includes(k) : j === 0 ? w.endsWith(k) : j === K.length - 1 ? w.startsWith(k) : w === k; });
  const at = ws.findIndex((_, i) => hit(i));
  if (at < 0) return root;
  const c = ink(accent, dark(tc) ? '#FFFFFF' : '#111111');
  if (contrast(c, tc) < 1.6) return root;
  for (const w of words.slice(at, at + K.length)) w.props.style = { ...(w.props.style as Record<string, unknown>), color: c };
  return root;
}
/** #271 (라) 레퍼런스 글씨를 제목 덩어리(TITLES)에 — 굵기(굵게 800 / 중간 500)·자간(줄 맞춤은 fitT 가 같은 자간으로 미리 잼)·가운데 정렬 */
function applyType(root: D.El, ty: RefType | null | undefined) {
  if (!ty) return root;
  // 가운데 정렬은 제목과 같은 덩어리(머리말·작은 글)도 함께 — 제목만 가운데면 어긋나 보임(목록·표는 그대로)
  const center = (n: unknown, depth: number) => {
    if (!n || typeof n !== 'object' || depth > 2) return; if (Array.isArray(n)) { n.forEach((c) => center(c, depth)); return; }
    const e = n as D.El; const st = (e.props?.style ?? {}) as Record<string, unknown>;
    const fix: Record<string, unknown> = {};
    if (st.justifyContent === 'flex-start') fix.justifyContent = 'center';
    if (st.alignItems === 'flex-start') fix.alignItems = 'center';
    if (st.textAlign === 'left') fix.textAlign = 'center';
    if (Object.keys(fix).length) e.props.style = { ...st, ...fix };
    if (typeof e.props?.children !== 'string') center(e.props?.children, depth + 1);
  };
  const walk = (n: unknown, parent: D.El | null) => {
    if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach((c) => walk(c, parent)); return; }
    const e = n as D.El;
    if (TITLES.has(e)) {
      const st = (e.props.style ?? {}) as Record<string, unknown>; const fs = Number(st.fontSize) || 80;
      e.props.style = { ...st, fontWeight: ty.weight === 'medium' ? D.SW : st.fontWeight === D.HW ? D.HW : D.TW, letterSpacing: -Math.round(fs * TRACK[ty.tracking]) };
      if (ty.align === 'center') {
        const kids = parent && (parent.props.style as Record<string, unknown> | undefined)?.flexDirection === 'column' ? ([] as unknown[]).concat(parent.props.children ?? []).filter((c) => c && typeof c === 'object') : [];
        const sib = kids.length >= 2 ? kids : []; // 제목만 따로 놓인 틀(보고서형 등)은 머리말·작은 글과 어긋나므로 그대로 왼쪽
        for (const c of sib) if (c && typeof c === 'object' && !Array.isArray(c) && (c === e || !hasList(c as D.El))) center(c, 0);
      }
      return;
    }
    walk(e.props?.children, e);
  };
  walk(root, null); return root;
}
/** 목록·표(번호 줄 3개 넘게 든 덩어리)는 가운데로 돌리지 않음 */
const hasList = (e: D.El): boolean => { const k = ([] as unknown[]).concat(e.props?.children ?? []).filter((c) => c && typeof c === 'object'); return k.length >= 3; };
const subEl = (s: string, size: number, color: string, o: { center?: boolean; mt?: number } = {}) => (s ? h({ flexDirection: 'column', alignItems: o.center ? 'center' : 'flex-start', marginTop: o.mt ?? 28, fontSize: size, fontWeight: D.BW, lineHeight: 1.5, color, wordBreak: 'keep-all', textAlign: o.center ? 'center' : 'left' }, rows(s, size, o)) : null);
const kickerEl = (s: string, color: string, o: { center?: boolean; size?: number } = {}) => (s ? h({ alignItems: 'center', justifyContent: o.center ? 'center' : 'flex-start', columnGap: 14, marginBottom: 26 }, [h({ width: 40, height: 6, borderRadius: 3, background: color }, ''), h({ fontSize: o.size ?? 32, fontWeight: D.SW, color, letterSpacing: 1 }, s)]) : null);
/** 머리줄(왼쪽 위): 키트 로고(어두운 로고를 어두운 바탕에 놓을 때는 흰 받침) + 머리줄 글자 */
function headerEl(x: X, color: string, bgDark: boolean, o: { size?: number } = {}) {
  const L = x.logoEl; const kids: unknown[] = [];
  if (L) {
    const s = Math.min(1, 52 / L.h); const im = D.img(L.src, Math.round(L.w * s), Math.round(L.h * s), { objectFit: 'contain' });
    const plate = bgDark && L.lum < 0.45 ? '#FFFFFF' : !bgDark && L.lum > 0.78 ? '#111111' : null;
    kids.push(plate ? h({ background: plate, borderRadius: 12, padding: '8px 14px' }, [im]) : im);
  }
  if (x.kit.header && (!L || x.kit.header !== x.brand)) kids.push(h({ fontSize: o.size ?? 28, fontWeight: D.SW, letterSpacing: 0.5, color }, x.kit.header));
  return h({ alignItems: 'center', columnGap: 16 }, kids);
}
const headerAt = (x: X, color: string, bgDark: boolean) => abs({ left: x.b.pad, top: x.b.top }, [headerEl(x, color, bgDark)]);
const contactEl = (x: X, color: string, width = x.width, o: { center?: boolean; weight?: number } = {}) => {
  if (!x.kit.contact) return null;
  const c = x.fitT(x.kit.contact, width, 1, 30, 20, { bold: (o.weight ?? 0) >= 600, ls: 0, spill: false });
  return h({ fontSize: c.size, fontWeight: o.weight ?? 400, color, justifyContent: o.center ? 'center' : 'flex-start', width }, c.text);
};
const contactAt = (x: X, color: string) => (x.kit.contact ? abs({ left: x.b.pad, right: x.b.pad, bottom: x.b.bottom, flexDirection: 'column' }, [h({ height: 2, background: rgba(color, 0.28), marginBottom: 22 }, ''), contactEl(x, rgba(color, 0.9))]) : null);

/** #280 ⑤ 두 줄 제목: 줄바꿈이 있으면 그대로 · 쉼표·물음표 뒤 · 아니면 글자 수가 비슷한 낱말 사이 — 한 낱말뿐이면 한 줄 */
export function twoLines(s: string): string[] {
  const n = s.split('\n').map((l) => l.trim()).filter(Boolean); if (n.length >= 2) return [n[0], n.slice(1).join(' ')];
  const t = (n[0] ?? '').replace(/\s+/g, ' '); const m = t.match(/^(.{4,}?[,?!:])\s+(.{2,})$/); if (m) return [m[1], m[2]];
  const w = t.split(' ').filter(Boolean); if (w.length < 2) return t ? [t] : [];
  let at = 1, d = Infinity; for (let i = 1; i < w.length; i++) { const g = Math.abs([...w.slice(0, i).join(' ')].length - [...w.slice(i).join(' ')].length); if (g < d) { d = g; at = i; } }
  return [w.slice(0, at).join(' '), w.slice(at).join(' ')];
}
/** 로컬 12/13 ④ 휴대폰 틀(검은 테·노치) + 아래 오른쪽으로 번진 그림자를 한 장에 그린 뒤 기울임 — m = 둘레 여백(그림자 자리) */
async function tiltPhone(screen: Buffer, pw: number, deg: number): Promise<{ buf: Buffer; w: number; h: number; m: number }> {
  const sharp = (await import('sharp')).default; const ph = Math.round(pw * 2.05); const rx = Math.round(pw * 0.15); const m = Math.round(pw * 0.16);
  const body = await sharp(svg(pw, ph, `<rect width="${pw}" height="${ph}" rx="${rx}" ry="${rx}" fill="#0B0B0F"/><rect x="5" y="5" width="${pw - 10}" height="${ph - 10}" rx="${rx - 4}" ry="${rx - 4}" fill="none" stroke="#2A2A33" stroke-width="3"/>`))
    .composite([{ input: await screenFit(screen, pw - 28, ph - 28, rx - 14), left: 14, top: 14 }, { input: fill(Math.round(pw * 0.27), 30, '#0B0B0F', 1, 15), left: Math.round((pw - pw * 0.27) / 2), top: 26 }]).png().toBuffer();
  const cw = pw + m * 2, ch = ph + m * 2; const sd = Math.round(pw * 0.05);
  const shadow = svg(cw, ch, `<defs><filter id="b" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${Math.round(pw * 0.045)}"/></filter></defs><rect x="${m + sd}" y="${m + sd * 2}" width="${pw}" height="${ph}" rx="${rx}" ry="${rx}" fill="#000000" fill-opacity="0.42" filter="url(#b)"/>`);
  const flat = await sharp({ create: { width: cw, height: ch, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: shadow, left: 0, top: 0 }, { input: body, left: m, top: m }]).png().toBuffer();
  const { data, info } = await sharp(flat).rotate(deg, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer({ resolveWithObject: true });
  return { buf: data, w: info.width, h: info.height, m };
}
/** 판 밖으로 나가는 부분은 잘라서 얹음(sharp 는 판보다 큰·밖에 걸친 층을 못 얹음) */
async function clip(p: { buf: Buffer; w: number; h: number }, left: number, top: number, H: number): Promise<{ input: Buffer; left: number; top: number } | null> {
  const l = Math.max(0, left), t = Math.max(0, top); const r = Math.min(W, left + p.w), b = Math.min(H, top + p.h);
  if (r - l < 40 || b - t < 40) return null;
  if (l === left && t === top && r === left + p.w && b === top + p.h) return { input: p.buf, left, top };
  const sharp = (await import('sharp')).default;
  return { input: await sharp(p.buf).extract({ left: l - left, top: t - top, width: r - l, height: b - t }).png().toBuffer(), left: l, top: t };
}
const DRAW: Record<TemplateId, (x: X) => Promise<Spec>> = {
  async title(x) {
    const { kit } = x; const C = x.cover ? x.fitC(x.h.head, x.width) : null; const T = C ?? x.fitT(x.h.head, x.width, 3, x.H >= 1900 ? 120 : 108, 62);
    return { bg: kit.bg, layers: [], el: (fam) => root(x.H, [headerAt(x, kit.text, dark(kit.bg)),
      abs({ left: x.b.pad, right: x.b.pad, top: x.b.top + 110, bottom: x.b.bottom + (kit.contact ? 110 : 40), flexDirection: 'column', justifyContent: 'center' }, [
        kickerEl(x.h.kicker, ink(kit.accent, kit.bg)), titleEl(T.text, T.size, kit.text, fam, { w: C ? D.HW : undefined }), subEl(x.h.sub, 38, rgba(kit.text, 0.8), { mt: 34 })].filter(Boolean)),
      contactAt(x, kit.text)]) };
  },
  async list(x) {
    const { kit } = x; const pts = x.h.points.slice(0, 5); const T = x.fitT(x.h.head, x.width, 2, 80, 50); const rs = x.H <= 1100 ? 32 : pts.length > 4 ? 35 : 38;
    return { bg: kit.bg, layers: [], el: (fam) => root(x.H, [headerAt(x, kit.text, dark(kit.bg)),
      abs({ left: x.b.pad, right: x.b.pad, top: x.b.top + 110, flexDirection: 'column' }, [kickerEl(x.h.kicker, ink(kit.accent, kit.bg)), titleEl(T.text, T.size, kit.text, fam),
        h({ flexDirection: 'column', marginTop: 40, borderTop: `3px solid ${rgba(kit.text, 0.5)}` }, pts.map((p, i) => h({ alignItems: 'center', padding: `${x.H <= 1100 ? 16 : 22}px 0`, borderBottom: `1px solid ${rgba(kit.text, 0.2)}` }, [
          h({ width: 92, fontFamily: fam, fontSize: rs + 8, fontWeight: D.TW, color: ink(kit.accent, kit.bg) }, String(i + 1).padStart(2, '0')), h({ flex: 1, fontSize: rs, color: kit.text, wordBreak: 'keep-all' }, p)])))].filter(Boolean)),
      contactAt(x, kit.text)]) };
  },
  async photo_fade(x) {
    const { kit } = x; const T = x.fitT(x.h.head, x.width, 2, 92, 56);
    return { bg: kit.bg, layers: [{ input: await cover(x.photo!, W, x.H), left: 0, top: 0 }, { input: vgrad(W, x.H, [[0, '#000000', 0.4], [0.17, '#000000', 0], [0.4, kit.bg, 0], [0.7, kit.bg, 0.8], [1, kit.bg, 0.96]]), left: 0, top: 0 }],
      el: (fam) => root(x.H, [headerAt(x, '#FFFFFF', true),
        abs({ left: x.b.pad, right: x.b.pad, bottom: x.b.bottom + (kit.contact ? 96 : 10), flexDirection: 'column' }, [kickerEl(x.h.kicker, ink(kit.accent, kit.bg)), titleEl(T.text, T.size, '#FFFFFF', fam), subEl(x.h.sub, 36, 'rgba(255,255,255,0.86)', { mt: 24 })].filter(Boolean)),
        contactAt(x, '#FFFFFF')]) };
  },
  async photo_full(x) {
    const { kit } = x; const two = twoLines(x.h.head); const max = x.H >= 1900 ? 104 : 92;
    const size = Math.min(...two.map((l) => x.fitT(l, x.width, 1, max, 52, { spill: false }).size));
    const L = two.map((l) => x.fitT(l, x.width, 1, size, 52, { spill: false }).text); const acc = ink(kit.accent, '#000000');
    return { bg: '#000000', layers: [{ input: await cover(x.photo!, W, x.H), left: 0, top: 0 }, { input: vgrad(W, x.H, [[0, '#000000', 0.42], [0.16, '#000000', 0], [0.42, '#000000', 0], [0.7, '#000000', 0.74], [1, '#000000', 0.94]]), left: 0, top: 0 }],
      el: (fam) => root(x.H, [headerAt(x, '#FFFFFF', true),
        x.h.kicker ? abs({ left: x.b.pad, right: x.b.pad, top: x.b.top + 96 }, [h({ fontSize: 30, fontWeight: D.SW, color: 'rgba(255,255,255,0.88)', letterSpacing: 1 }, x.h.kicker)]) : null,
        abs({ left: x.b.pad, right: x.b.pad, bottom: x.b.bottom + (kit.contact ? 96 : 10), flexDirection: 'column' }, [
          titleEl(L[0], size, '#FFFFFF', fam), L[1] ? titleEl(L[1], size, acc, fam) : null, subEl(x.h.sub, 34, 'rgba(255,255,255,0.84)', { mt: 26 })].filter(Boolean)),
        contactAt(x, '#FFFFFF')]) };
  },
  async photo_dim(x) {
    const { kit } = x; const T = x.fitT(x.h.head, x.width, 3, 100, 58); const shade = dark(kit.bg) ? kit.bg : '#000000';
    return { bg: kit.bg, layers: [{ input: await cover(x.photo!, W, x.H), left: 0, top: 0 }, { input: fill(W, x.H, shade, 0.66), left: 0, top: 0 }],
      el: (fam) => root(x.H, [headerAt(x, '#FFFFFF', true),
        // 상자는 늘이고(stretch) 줄마다 가운데 — alignItems center 면 제목 칸 폭이 좁게 잡혀 4줄이 되고 아래 글이 겹쳤음(로컬 10/24 06e30253)
        abs({ left: x.b.pad, right: x.b.pad, top: x.b.top + 110, bottom: x.b.bottom + (kit.contact ? 110 : 40), flexDirection: 'column', justifyContent: 'center' }, [
          kickerEl(x.h.kicker, ink(kit.accent, kit.bg), { center: true }), titleEl(T.text, T.size, '#FFFFFF', fam, { center: true }), subEl(x.h.sub, 36, 'rgba(255,255,255,0.86)', { center: true, mt: 28 })].filter(Boolean)),
        x.kit.contact ? abs({ left: x.b.pad, right: x.b.pad, bottom: x.b.bottom, justifyContent: 'center' }, [contactEl(x, 'rgba(255,255,255,0.9)', x.width, { center: true })]) : null]) };
  },
  async photo_caption(x) {
    const band = x.H <= 1100 ? 170 : 196; const top = x.H - (x.H >= 1900 ? x.b.bottom : 0) - band; const T = x.fitT(cut(x.h.head.replace(/\n/g, ' '), 24), x.width, 1, 54, 36, { ls: -1, spill: false });
    return { bg: '#000000', layers: [{ input: await cover(x.photo!, W, x.H), left: 0, top: 0 }, { input: vgrad(W, 260, [[0, '#000000', 0.45], [1, '#000000', 0]]), left: 0, top: 0 }, { input: fill(W, band, '#000000', 0.58), left: 0, top }],
      el: (fam) => root(x.H, [headerAt(x, '#FFFFFF', true),
        abs({ left: x.b.pad, right: x.b.pad, top: top + (x.kit.contact ? 34 : 56), flexDirection: 'column' }, [h({ fontFamily: fam, fontSize: T.size, fontWeight: D.TW, color: '#FFFFFF', letterSpacing: D.tls(T.size) }, T.text),
          x.kit.contact ? h({ marginTop: 14 }, [contactEl(x, 'rgba(255,255,255,0.85)', x.width)]) : null].filter(Boolean))]) };
  },
  async grid4(x) {
    const { kit } = x; const T = x.fitT(x.h.head, x.width, 2, 72, 46); const tTop = x.b.top + 104; const kick = x.h.kicker ? 58 : 0;
    const gy = tTop + kick + T.lines * T.size * 1.2 + 40; const gap = 16; const tw = Math.floor((x.width - gap) / 2);
    const th = Math.min(tw, Math.floor((x.H - x.b.bottom - (kit.contact ? 70 : 0) - gy - gap) / 2)); const at = (i: number) => ({ left: x.b.pad + (i % 2) * (tw + gap), top: Math.round(gy + Math.floor(i / 2) * (th + gap)) });
    const tiles = await Promise.all(x.photos.slice(0, 4).map(async (p, i) => ({ input: await cover(p.data, tw, th, 22), ...at(i) })));
    return { bg: kit.bg, layers: tiles, el: (fam) => root(x.H, [headerAt(x, kit.text, dark(kit.bg)),
      abs({ left: x.b.pad, right: x.b.pad, top: tTop, flexDirection: 'column' }, [kickerEl(x.h.kicker, ink(kit.accent, kit.bg)), titleEl(T.text, T.size, kit.text, fam)].filter(Boolean)),
      ...x.photos.slice(0, 4).map((p, i) => (p.label ? abs({ left: at(i).left + 18, top: at(i).top + th - 18 - 50, height: 50, alignItems: 'center', padding: '0 18px', borderRadius: 999, background: 'rgba(0,0,0,0.62)', color: '#FFFFFF', fontSize: 26, fontWeight: D.SW }, p.label) : null)),
      contactAt(x, kit.text)]) };
  },
  async phone(x) {
    const { kit } = x; const tTop = x.b.top + 104;
    const C = x.cover ? x.fitC(x.h.head, x.width) : null; const T = C ?? x.fitT(x.h.head, x.width, 2, 84, 52);
    const tBottom = tTop + (x.h.kicker ? 58 : 0) + T.lines * T.size * 1.2;
    const ang = -(8 + (hash(x.h.head) % 5)); // 로컬 12/13 ④ 살짝 기울인 휴대폰(−8~−12°) + 그림자
    const head = (fam: string) => [kickerEl(x.h.kicker, ink(kit.accent, kit.bg)), titleEl(T.text, T.size, kit.text, fam, { w: C ? D.HW : undefined })];
    const bgLayer = { input: vgrad(W, x.H, [[0, kit.bg, 1], [1, kit.bg2, 1]]), left: 0, top: 0 };
    if (x.screen2) { // 캡처 2장 이상 = 겹친 두 대(뒤 대는 조금 작고 더 기울임) — 작은 글은 제목 아래, 휴대폰은 가운데
      const subH = x.h.sub ? 24 + Math.min(2, Math.ceil([...x.h.sub].length / 24)) * 34 * 1.5 : 0;
      const pw = x.H <= 1100 ? 270 : 340; const py = Math.round(tBottom + subH + 56);
      const back = await tiltPhone(x.screen2, Math.round(pw * 0.9), ang - 6); const front = await tiltPhone(x.screen!, pw, ang);
      const span = Math.round(back.w * 0.55 + front.w); const x0 = Math.round((W - span) / 2);
      const layers = [bgLayer, ...(await Promise.all([clip(back, x0, py + 30, x.H), clip(front, x0 + Math.round(back.w * 0.55), py, x.H)])).filter((l): l is NonNullable<typeof l> => !!l)];
      return { bg: kit.bg, layers, el: (fam) => root(x.H, [headerAt(x, kit.text, dark(kit.bg)),
        abs({ left: x.b.pad, right: x.b.pad, top: tTop, flexDirection: 'column' }, [...head(fam), subEl(x.h.sub, 34, rgba(kit.text, 0.86), { mt: 24 })].filter(Boolean)),
        kit.contact ? abs({ left: x.b.pad, right: x.b.pad, bottom: x.b.bottom }, [contactEl(x, rgba(kit.text, 0.9), x.width, { weight: D.SW })]) : null]) };
    }
    const pw = x.H <= 1100 ? 340 : 400; const py = Math.round(tBottom + 40);
    const ph = await tiltPhone(x.screen!, pw, ang); const px = W - x.b.pad - ph.w + ph.m + 24;
    const colW = px + ph.m - x.b.pad - 24;
    const shot = await clip(ph, px, py, x.H);
    return { bg: kit.bg, layers: [bgLayer, ...(shot ? [shot] : [])],
      el: (fam) => root(x.H, [headerAt(x, kit.text, dark(kit.bg)),
        abs({ left: x.b.pad, right: x.b.pad, top: tTop, flexDirection: 'column' }, head(fam).filter(Boolean)),
        abs({ left: x.b.pad, width: colW, top: py + ph.m + 30, flexDirection: 'column' }, [subEl(x.h.sub, 34, rgba(kit.text, 0.86), { mt: 0 }),
          ...x.h.points.slice(0, 3).map((p) => h({ alignItems: 'center', columnGap: 14, marginTop: 22, fontSize: 30, color: kit.text, wordBreak: 'keep-all' }, [h({ width: 12, height: 12, borderRadius: 999, background: ink(kit.accent, kit.bg2), flexShrink: 0 }, ''), h({ flex: 1 }, p)]))].filter(Boolean)),
        kit.contact ? abs({ left: x.b.pad, width: colW, bottom: x.b.bottom }, [contactEl(x, rgba(kit.text, 0.9), colW, { weight: D.SW })]) : null]) };
  },
  /** #262(대표 10/25 20:05 ④ 노트북 목업 틀): 가로(PC) 캡처를 16:10 화면에 꽉 채운 노트북(위 가운데 카메라 점·아래 받침대) — 제목은 위, 부제는 틀 아래(자리가 있을 때), 틀이 안 들어가면 비율대로 줄임 */
  async laptop(x) {
    const sharp = (await import('sharp')).default; const { kit } = x; const T = x.fitT(x.h.head, x.width, 2, 84, 52); const tTop = x.b.top + 104;
    const tBottom = tTop + (x.h.kicker ? 58 : 0) + T.lines * T.size * 1.2;
    const bez = 18, base = 26; const lw0 = W - (x.b.pad - 12) * 2; const sh0 = Math.round((lw0 - bez * 2) * 10 / 16); const lh0 = sh0 + bez * 2 + base;
    const ly = Math.round(tBottom + 60); const room = x.H - x.b.bottom - (kit.contact ? 56 : 0) - ly;
    const k = Math.min(1, room / lh0); const lw = Math.round(lw0 * k), lh = Math.round(lh0 * k); const lx = Math.round((W - lw) / 2);
    const body = await sharp(svg(lw0, lh0, `<rect width="${lw0}" height="${sh0 + bez * 2}" rx="28" ry="28" fill="#0B0B0F"/><rect x="4" y="4" width="${lw0 - 8}" height="${sh0 + bez * 2 - 8}" rx="25" ry="25" fill="none" stroke="#2A2A33" stroke-width="3"/><circle cx="${lw0 / 2}" cy="${bez / 2 + 1}" r="4" fill="#2A2A33"/><rect y="${sh0 + bez * 2 - 4}" width="${lw0}" height="${base + 4}" rx="10" ry="10" fill="#C3C7D0"/><rect x="${Math.round(lw0 / 2 - 90)}" y="${sh0 + bez * 2 - 4}" width="180" height="9" rx="4" ry="4" fill="#8E929C"/>`))
      .composite([{ input: await cover((await zoomWide(x.screenWide!, lw0 - bez * 2, sh0)).data, lw0 - bez * 2, sh0, 8), left: bez, top: bez }]).png().toBuffer();
    const laptop = k < 1 ? await sharp(body).resize(lw, lh).png().toBuffer() : body;
    const after = ly + lh + 36; const subRoom = x.H - x.b.bottom - (kit.contact ? 56 : 0) - after;
    return { bg: kit.bg, layers: [{ input: vgrad(W, x.H, [[0, kit.bg, 1], [1, kit.bg2, 1]]), left: 0, top: 0 }, { input: laptop, left: lx, top: ly }],
      el: (fam) => root(x.H, [headerAt(x, kit.text, dark(kit.bg)),
        abs({ left: x.b.pad, right: x.b.pad, top: tTop, flexDirection: 'column' }, [kickerEl(x.h.kicker, ink(kit.accent, kit.bg)), titleEl(T.text, T.size, kit.text, fam)].filter(Boolean)),
        subRoom >= 80 && x.h.sub ? abs({ left: x.b.pad, right: x.b.pad, top: after, flexDirection: 'column' }, [subEl(x.h.sub, 34, rgba(kit.text, 0.86), { mt: 0 })]) : null,
        contactAt(x, kit.text)]) };
  },
  async vs(x) {
    const { kit } = x; const T = x.fitT(x.h.head, x.width, 2, 76, 48); const tTop = x.b.top + 104;
    const cy = Math.round(tTop + (x.h.kicker ? 58 : 0) + T.lines * T.size * 1.2 + 64); const gap = 28; const cw = Math.floor((x.width - gap) / 2);
    const ch = x.H >= 1900 ? 620 : x.H <= 1100 ? 360 : 500; const L = Math.abs(D.lum(kit.bg2) - D.lum(kit.bg)) < 0.02 ? mix(kit.bg, '#FFFFFF', 0.14) : kit.bg2; const R = contrast(kit.accent, L) < 1.6 ? kit.text : kit.accent; const d = 150; // 두 칸 색이 비슷하면 오른쪽은 글자 색으로
    const card = (s: string, bg: string) => { const c = x.fitT(s, cw - 72, 3, 66, 36); return h({ width: cw, height: ch, borderRadius: 32, background: bg, flexDirection: 'column', justifyContent: 'center', padding: '0 36px' }, [titleEl(c.text, c.size, on(bg), 'Noto Sans KR', { center: true })]); };
    return { bg: kit.bg, layers: [], el: (fam) => root(x.H, [
      abs({ left: x.b.pad, right: x.b.pad, top: tTop, flexDirection: 'column' }, [kickerEl(x.h.kicker, ink(kit.accent, kit.bg)), titleEl(T.text, T.size, kit.text, fam)].filter(Boolean)),
      abs({ left: x.b.pad, top: cy, width: x.width, columnGap: gap }, [card(x.h.left, L), card(x.h.right, R)]),
      abs({ left: Math.round(W / 2 - d / 2), top: Math.round(cy + ch / 2 - d / 2), width: d, height: d, borderRadius: 999, background: kit.text, border: `8px solid ${kit.bg}`, alignItems: 'center', justifyContent: 'center', fontFamily: fam, fontSize: 52, fontWeight: D.TW, color: kit.bg, letterSpacing: 1 }, 'VS'),
      abs({ left: x.b.pad, right: x.b.pad, bottom: x.b.bottom, flexDirection: 'column', alignItems: 'center', rowGap: 16 }, [headerEl(x, kit.text, dark(kit.bg)), contactEl(x, rgba(kit.text, 0.85), x.width, { center: true })].filter(Boolean))]) };
  },
  async poster(x) {
    const s = x.set; const T = x.fitT(x.h.head, x.width, 3, 150, 74); const pill = cut(x.h.sub || x.h.points[0] || '', 22);
    return { bg: s.bg, layers: [], el: (fam) => root(x.H, [
      abs({ right: -220, top: -180, width: 760, height: 760, borderRadius: 9999, background: s.fg, opacity: 0.07 }, ''), abs({ right: 120, top: 330, width: 260, height: 260, borderRadius: 9999, background: s.fg, opacity: 0.06 }, ''),
      abs({ left: x.b.pad, right: x.b.pad, top: x.b.top + 4, flexDirection: 'column' }, [h({ fontSize: 30, fontWeight: D.SW, letterSpacing: 6, color: s.fg }, x.kit.header.toUpperCase()), h({ marginTop: 18, width: 120, height: 6, background: s.fg }, '')]),
      abs({ left: x.b.pad, right: x.b.pad, top: x.b.top + 120, bottom: x.b.bottom + 190, flexDirection: 'column', justifyContent: 'center' }, [titleEl(T.text, T.size, s.fg, fam, { lh: 1.1 }),
        pill ? h({ marginTop: 44, alignSelf: 'flex-start', background: s.accent, color: s.accent.toUpperCase() === s.bg.toUpperCase() ? s.fg : on(s.accent), fontSize: 40, fontWeight: D.SW, padding: '16px 34px', borderRadius: 999 }, pill) : null].filter(Boolean)),
      abs({ left: x.b.pad, right: x.b.pad, bottom: x.b.bottom, flexDirection: 'column', rowGap: 10 }, [x.h.period ? h({ fontFamily: fam, fontSize: 44, fontWeight: D.TW, color: s.fg }, x.h.period) : null, contactEl(x, s.fg)].filter(Boolean))]) };
  },
  async price(x) {
    const s = x.kit.style === 'event' ? x.set : { bg: x.kit.bg, fg: x.kit.text, accent: x.kit.accent }; const ps = x.h.prices.slice(0, 4); const T = x.fitT(x.h.head, x.width, 2, 80, 50);
    const cols = ps.length === 4 ? 2 : ps.length; const gap = 20; const cw = Math.floor((x.width - gap * (cols - 1)) / cols); const ch = ps.length === 4 ? 230 : 300;
    const cardBg = dark(s.bg) ? '#FFFFFF' : '#111111'; const cardFg = on(cardBg); const lab = dark(s.bg) ? s.bg : s.fg === '#111111' ? s.bg : s.fg;
    return { bg: s.bg, layers: [], el: (fam) => root(x.H, [headerAt(x, s.fg, dark(s.bg)),
      abs({ left: x.b.pad, right: x.b.pad, top: x.b.top + 110, flexDirection: 'column' }, [kickerEl(x.h.kicker, x.kit.style === 'event' ? s.fg : ink(x.kit.accent, s.bg)), titleEl(T.text, T.size, s.fg, fam),
        h({ marginTop: 48, flexWrap: 'wrap', columnGap: gap, rowGap: gap, width: x.width }, ps.map((p) => h({ width: cw, height: ch, borderRadius: 28, background: cardBg, flexDirection: 'column', justifyContent: 'center', alignItems: 'center', rowGap: 14 }, [
          h({ fontSize: 34, fontWeight: D.SW, color: cardBg === '#FFFFFF' ? lab : '#FFFFFF' }, p.label), ((v) => h({ fontFamily: fam, fontSize: v.size, fontWeight: D.TW, color: cardFg }, v.text))(x.fitT(p.value, cw - 40, 1, 66, 34, { ls: 0, spill: false }))])))].filter(Boolean)),
      abs({ left: x.b.pad, right: x.b.pad, bottom: x.b.bottom, flexDirection: 'column', rowGap: 8 }, [x.h.period ? h({ fontSize: 36, fontWeight: D.SW, color: s.fg }, x.h.period) : null, contactEl(x, s.fg)].filter(Boolean))]) };
  },
  async statement(x) {
    const { kit } = x; const bg = D.lum(kit.bg) < 0.06 ? kit.bg : mix(kit.bg, '#000000', 0.55); const T = x.fitT(x.h.head, x.width, 3, 124, 64);
    return { bg, layers: [], el: (fam) => root(x.H, [headerAt(x, '#FFFFFF', true),
      abs({ left: x.b.pad, right: x.b.pad, top: x.b.top + 110, bottom: x.b.bottom + (kit.contact ? 110 : 40), flexDirection: 'column', justifyContent: 'center' }, [
        titleEl(T.text, T.size, '#FFFFFF', fam, { lh: 1.25 }), subEl(x.h.sub, 38, 'rgba(255,255,255,0.72)', { mt: 36 })].filter(Boolean)),
      contactAt(x, '#FFFFFF')]) };
  },
  /** 12/01 시안 표지(Main.dc.html): 진한 면 + 머리줄 + 머리말 알약 + 큰 제목(2줄) + 작은 글 + 둥근 사진 칸(남은 높이 전부) + 아래 줄(핵심 문구 · 넘겨 보기)
   *  12/03 대표 '내용과 맞는 사진': 표지 글과 맞는 사진이 없으면 사진 칸 없이 — 큰 제목(3줄) + 작은 글 + 요점 칸(번호 카드 · 없으면 비교 두 칸 · 없으면 핵심 문구 띠) */
  async panel(x) {
    const t = panelTokens(x.kit); const w = W - PP * 2; const shot = !x.photo ? x.screen ?? x.screenWide ?? null : null; const photo = !!x.photo || !!shot; // #235 앱 기능 표지 = 사진 칸에 화면 캡처(기기 틀)
    const T = x.fitB(x.h.head, w, photo ? 2 : 3, photo ? 104 : 120, 60); const S = x.h.sub ? x.fitB(x.h.sub, w, photo ? 2 : 3, photo ? 40 : 44, 28, { bold: false }) : null;
    const top = PP + 44 + 72;
    const kick = x.h.kicker ? 56 + 26 : 0;
    const textBottom = Math.round(top + kick + T.lines * T.size * 1.16 + (S ? 24 + S.lines * S.size * 1.5 : 0));
    const photoTop = textBottom + 52; const footTop = x.H - PP - 36;
    const photoH = Math.max(320, footTop - 40 - photoTop);
    // 아래 줄 왼쪽: 여러 낱말 핵심 문구만(한 낱말은 어색함) — 없으면 글 제목(큰 제목·작은 글과 같은 말이 아닐 때), 그것도 아니면 비움
    const kw = x.h.keyword.trim(); const ttl = (x.h.title ?? '').trim();
    const foot = /\s/.test(kw) && !repeats(kw, x.h.head) && !repeats(kw, x.h.sub) ? cut(kw, 24) : ttl && ttl !== x.h.sub && !repeats(ttl, x.h.head) && !repeats(ttl, x.h.sub) ? cut(ttl, 28) : '';
    const footer = (left: string) => abs({ left: PP, right: PP, bottom: PP, justifyContent: 'space-between', alignItems: 'center', fontSize: 26, color: t.mutedD }, [h({}, left), h({}, '넘겨 보기 →')]);
    const textCol = (fam: string) => abs({ left: PP, right: PP, top, flexDirection: 'column' }, [
      x.h.kicker ? h({ alignSelf: 'flex-start', fontSize: 28, fontWeight: D.SW, color: t.navy, background: t.pill, padding: '10px 22px', borderRadius: 999, marginBottom: 26 }, x.h.kicker) : null,
      titleEl(T.text, T.size, '#FFFFFF', fam, { lh: 1.16 }),
      S ? h({ flexDirection: 'column', marginTop: 24, fontSize: S.size, fontWeight: D.BW, lineHeight: 1.5, color: t.mutedD, wordBreak: 'keep-all' }, rows(S.text, S.size)) : null].filter(Boolean));
    if (photo) return { bg: t.navy, layers: [{ input: x.photo ? await cover(x.photo, w, photoH, 28, true) : await deviceBox(shot!, w, photoH, t.cardD, 28), left: PP, top: photoTop }],
      el: (fam) => root(x.H, [abs({ left: PP, top: PP }, [panelHead(x.kit, x.brand, t, true, '')]), textCol(fam), footer(foot)]) };
    // 사진 칸 없는 표지: 남은 높이에 요점 칸 — 단색 바탕에 글자 하나가 아니게
    const boxTop = textBottom + 64; const boxH = Math.max(200, footTop - 48 - boxTop);
    const pts = x.h.points.slice(0, 3);
    let block: (fam: string) => D.El | null; let footLeft = foot;
    if (pts.length >= 2) {
      const rowH = Math.floor((boxH - 20 * (pts.length - 1)) / pts.length);
      const P = pts.map((p) => x.fitB(p, w - 48 * 2 - 84, 2, Math.min(46, Math.floor(rowH / 2.6)), 26, { spill: false }));
      block = (fam) => abs({ left: PP, right: PP, top: boxTop, flexDirection: 'column', rowGap: 20 }, P.map((q, i) => h({ height: rowH, background: t.cardD, borderRadius: 24, padding: '0 48px', alignItems: 'center', columnGap: 36 }, [
        h({ width: 48, fontSize: 40, fontWeight: D.TW, color: t.pill, flexShrink: 0 }, String(i + 1).padStart(2, '0')), h({ flex: 1, flexDirection: 'column' }, [titleEl(q.text, q.size, '#FFFFFF', fam, { lh: 1.3 })])])));
    } else if (x.h.left && x.h.right) {
      const cw = Math.floor((w - 24) / 2); const lab = (z: string) => x.fitB(z, cw - 80, 3, 56, 30, { spill: false });
      const A = lab(x.h.left), B = lab(x.h.right); const ch = Math.min(boxH, 520);
      block = () => abs({ left: PP, top: boxTop, width: w, columnGap: 24 }, [
        h({ width: cw, height: ch, background: t.cardD, borderRadius: 28, padding: '0 40px', flexDirection: 'column', justifyContent: 'center' }, [titleEl(A.text, A.size, t.mutedD, 'Pretendard', { center: true, lh: 1.25 })]),
        h({ width: cw, height: ch, background: t.accent, borderRadius: 28, padding: '0 40px', flexDirection: 'column', justifyContent: 'center' }, [titleEl(B.text, B.size, '#FFFFFF', 'Pretendard', { center: true, lh: 1.25 })])]);
    } else {
      const K = foot || x.h.keyword || x.kit.header || x.brand; footLeft = ''; const Kf = x.fitB(K, w - 112, 2, 64, 36, { spill: false });
      block = (fam) => abs({ left: PP, right: PP, bottom: PP + 36 + 48, background: t.accent, borderRadius: '36px 36px 36px 8px', padding: '48px 56px', flexDirection: 'column' }, [titleEl(Kf.text, Kf.size, '#FFFFFF', fam, { lh: 1.25 })]);
    }
    return { bg: t.navy, layers: [], el: (fam) => root(x.H, [abs({ left: PP, top: PP }, [panelHead(x.kit, x.brand, t, true, '')]), textCol(fam), block(fam), footer(footLeft)]) };
  },
  async report(x) {
    const { kit } = x; const T = x.fitT(x.h.head, x.width, 3, 104, 60);
    return { bg: kit.bg, layers: [], el: (fam) => root(x.H, [headerAt(x, kit.text, dark(kit.bg)),
      abs({ left: x.b.pad, right: x.b.pad, top: x.b.top + 120, flexDirection: 'column' }, [x.h.kicker ? h({ fontSize: 32, fontWeight: D.SW, color: ink(kit.accent, kit.bg), letterSpacing: 1 }, x.h.kicker) : null,
        h({ marginTop: 18, height: 3, background: rgba(kit.text, 0.35) }, ''), h({ marginTop: 56, flexDirection: 'column' }, [titleEl(T.text, T.size, kit.text, fam)]), subEl(x.h.sub, 36, rgba(kit.text, 0.8), { mt: 34 })].filter(Boolean)),
      kit.contact ? abs({ left: x.b.pad, right: x.b.pad, bottom: x.b.bottom, alignItems: 'center', columnGap: 18 }, [h({ width: 56, height: 6, borderRadius: 3, background: ink(kit.accent, kit.bg) }, ''), contactEl(x, ink(kit.accent, kit.bg), x.width - 80, { weight: D.SW })]) : null]) };
  },
};

// ---------------- 12/01 면 배치형(대표 12/02 '둘 다 진행') ----------------
// 기준: docs/handoff/design-ref/hilink-feed-1201 — 1080×1350 · 여백 72 · 진한 면/밝은 면 번갈아 · 큰 제목 · 둥근 카드 · 사진은 '사진 칸'에 또렷하게(흐린 사진 바탕 없음).
// 색은 브랜드 키트(바탕 = 진한 면, 포인트 = 파랑 자리)에서 — 코드에 브랜드 색을 넣지 않음. 글꼴 굵기는 동봉 글꼴(700·400)로(시안의 900·500 대신).
const PP = 72;
export function panelTokens(kit: Kit) {
  const navy = dark(kit.bg) ? kit.bg : mix(kit.bg, '#000000', 0.78);
  const accent = ink(D.okColor(kit.accent) ?? mix(navy, '#FFFFFF', 0.3), '#FFFFFF'); // 흰 글자를 얹고 밝은 면에 글자로 써도 읽히게(대비 3:1)
  return { navy, accent, light: mix(navy, '#FFFFFF', 0.95), mutedD: mix(navy, '#FFFFFF', 0.7), mutedL: mix(navy, '#FFFFFF', 0.33), border: mix(navy, '#FFFFFF', 0.84), cardD: mix(navy, '#FFFFFF', 0.08), pill: mix(accent, '#FFFFFF', 0.5) };
}
type PT = ReturnType<typeof panelTokens>;
/** 머리줄: 큰 이름(키트 머리줄) + 작은 이름(브랜드 — #272 ③ 머리줄에 이미 들어 있으면 안 찍음: 'DAGYM 주식회사 다짐 다짐') · 오른쪽 'NN / NN' */
function panelHead(kit: Kit, brand: string, t: PT, onDark: boolean, page: string) {
  const { big, small } = headPair(kit.header, brand);
  return h({ width: W - PP * 2, justifyContent: 'space-between', alignItems: 'center' }, [
    h({ alignItems: 'baseline', columnGap: 14 }, [h({ fontSize: 34, fontWeight: D.SW, letterSpacing: 1, color: onDark ? '#FFFFFF' : t.navy }, big), small ? h({ fontSize: 26, color: onDark ? t.mutedD : t.mutedL }, small) : null].filter(Boolean)),
    h({ fontSize: 26, fontWeight: D.SW, letterSpacing: 2, color: onDark ? t.mutedD : t.mutedL }, page)]);
}
/** 데스크톱 12/09 확인용 시안(번호 목록 '1. … 2. …'이 장에서 '1.'·'2.'만 남음): 숫자 뒤 마침표에서는 나누지 않고, 번호·기호만 남은 조각은 다음 문장에 붙임 */
export const sentencesOf = splitSentences; // #272 규칙은 mktCardText 한 곳에
/** 2장부터 한 장: photo = 큰 제목 + 둥근 사진 칸 + 설명 · quote = 큰 제목(#271 말풍선 상자 없앰) + 본문(#272 목록일 때만 번호 칸, 세로 가운데) · compare = 두 칸 비교 + VS · cta = 큰 포인트 색 제목 + 문장 + 3칸 + 진한 문의 띠 */
export type PanelPage = { kind: 'photo' | 'quote' | 'compare' | 'cta'; tone: 'light' | 'dark'; page: string; title: string; body: string; photo: Buffer | null; left?: string; right?: string; points?: string[];
  /** #235 사진 대신 화면 캡처(기기 틀째 사진 칸에) */ screen?: Buffer | null;
  /** 로컬 12/14 B(대표 'GPT 시안이 더 괜찮다'): 제목 속 핵심 낱말 — 포인트 색 */ em?: string | null };
export async function renderPanelPage(p0: PanelPage, o: { kit: Kit; brand: string; font: Buffer | null; H?: number }): Promise<Buffer> {
  const f = await D.fonts(); const c = (s: string) => D.clean(s ?? '', f.has); const M = await meter();
  const fit = (s: string, w: number, n: number, max: number, min: number, op: FitOpts = {}) => fitTo(M, s, w, n, bigger(max, op), min, op);
  const fitB = (s: string, w: number, n: number, max: number, min: number, op: FitOpts = {}) => balance(M, fitTo(M, s, w, n, bigger(max, op), min, op), w, op); // 12/03 C3 줄 길이 고르게
  const p = { ...p0, title: c(p0.title), body: c(p0.body), left: c(p0.left ?? ''), right: c(p0.right ?? ''), points: (p0.points ?? []).map(c).filter(Boolean) };
  const kit: Kit = { ...o.kit, header: c(o.kit.header), contact: c(o.kit.contact) }; const brand = c(o.brand);
  const H = o.H ?? 1350; const t = panelTokens(kit); const cta = p.kind === 'cta'; const onDark = p.tone === 'dark' || cta; // 12/14 B: 끝 장 = 포인트 색 전면(흰 글자)
  const bg = cta ? t.accent : onDark ? t.navy : t.light; const fg = onDark ? '#FFFFFF' : t.navy; const muted = onDark ? t.mutedD : t.mutedL;
  const w = W - PP * 2; const top = PP + 44 + 64; const layers: { input: Buffer; left: number; top: number }[] = [];
  const head = abs({ left: PP, top: PP }, [panelHead(kit, brand, t, onDark, p.page)]);
  const para = (x: Fitted, color: string, weight: number, lh = 1.45) => h({ flexDirection: 'column', fontSize: x.size, fontWeight: weight, lineHeight: lh, color, wordBreak: 'keep-all' }, rows(x.text, x.size));
  // 로컬 12/14 B(대표 A/B 비교에서 GPT 시안 선택 — '지피티가 더 괜찮은 것 같다'): 장 제목 = 표지와 같은 Black(900)으로 굵고 크게 · 핵심 낱말 포인트 색 · 아래 진행 막대(몇 번째 장인지) — 한 벌로 보이게
  const BK: FitOpts = { black: true };
  const [pk, pn] = (p.page.match(/\d+/g) ?? []).map(Number);
  const prog = (track: string, fill: string) => (pk && pn ? abs({ left: PP, bottom: 34, width: w, height: 6, borderRadius: 3, background: track }, [h({ width: Math.round(w * Math.min(1, pk / pn)), height: 6, borderRadius: 3, background: fill }, '')]) : null);
  const em = (r: D.El, bgc: string) => (p.em && p.title.replace(/\s+/g, '').includes(p.em.replace(/\s+/g, '')) ? markKeyword(r, p.em, dark(bgc) ? mix(t.accent, '#FFFFFF', 0.35) : t.accent) : r);
  let el: (fam: string) => D.El;
  if (p.kind === 'photo') {
    const T = fitB(p.title, w, 3, 80, 48, BK);
    const sm = p.screen && !p.photo ? await (await import('sharp')).default(p.screen).metadata().catch(() => null) : null;
    const tall = !!sm?.width && !!sm?.height && ((sm.orientation ?? 1) >= 5 ? sm.width / sm.height : sm.height / sm.width) >= 1.25;
    const photoTop = Math.round(top + T.lines * T.size * 1.2 + 48);
    if (tall && p.screen) {
      // 로컬 12/14 B ⑥: 세로 앱 화면 장 = 왼쪽 휴대폰(포인트 색 칸) · 오른쪽 짧은 줄(줄마다 작은 막대, 마지막 줄 포인트 색 굵게)
      const pw = Math.round(w * 0.47); const ph = H - PP - 40 - photoTop; const rw = w - pw - 52;
      layers.push({ input: await deviceBox(p.screen, pw, ph, t.accent, 32), left: PP, top: photoTop });
      const items = sentencesOf(p.body).slice(0, 3).map((z, i, a) => ({ f: fitB(z, rw, 4, 46, 30, i === a.length - 1 && a.length > 1 ? {} : { bold: false }), last: i === a.length - 1 && a.length > 1 }));
      el = (fam) => root(H, [head, abs({ left: PP, right: PP, top, flexDirection: 'column' }, [em(titleEl(T.text, T.size, fg, fam, { lh: 1.2, w: D.HW }), bg)]),
        abs({ left: PP + pw + 52, width: rw, top: photoTop, height: ph, flexDirection: 'column', justifyContent: 'center', rowGap: 44 }, items.map((x) => h({ flexDirection: 'column', rowGap: 16 }, [
          h({ width: 36, height: 5, borderRadius: 3, background: x.last ? t.accent : fg }, ''),
          h({ flexDirection: 'column' }, [para(x.f, x.last ? (onDark ? mix(t.accent, '#FFFFFF', 0.35) : t.accent) : fg, x.last ? D.TW : D.SW, 1.4)])]))),
        prog(onDark ? rgba('#FFFFFF', 0.18) : t.border, t.accent)]);
    } else {
      const B = p.body ? fitB(p.body, w, 3, 38, 28, { bold: false }) : null;
      const bodyH = B ? Math.round(B.lines * B.size * 1.5) + 40 : 0;
      const photoH = Math.max(320, H - PP - 24 - bodyH - photoTop);
      if (p.photo) layers.push({ input: await cover(p.photo, w, photoH, 32, true), left: PP, top: photoTop }); // 12/03 C4 눈에 띄는 부분 기준 자르기
      else if (p.screen) layers.push({ input: await deviceBox(p.screen, w, photoH, onDark ? t.cardD : t.border, 32), left: PP, top: photoTop }); // #235 화면 캡처는 기기 틀째
      el = (fam) => root(H, [head, abs({ left: PP, right: PP, top, flexDirection: 'column' }, [em(titleEl(T.text, T.size, fg, fam, { lh: 1.2, w: D.HW }), bg)]),
        B ? abs({ left: PP, right: PP, bottom: PP + 24, flexDirection: 'column' }, [para(B, muted, 400, 1.5)]) : null, prog(onDark ? rgba('#FFFFFF', 0.18) : t.border, t.accent)]);
    }
  } else if (p.kind === 'quote') {
    // #272 ①②(데스크톱 12/09 89f24edd: 첫 문장을 부제로 떼고 나머지 두 문장에 번호 상자 1·2 → 목록이 아닌 문장에 번호, '네 가지'가 2+2로 갈림, 제목과 아래 상자 사이 절반이 빈 칸):
    //  본문이 목록(번호·기호 줄 2개 이상)일 때만 번호 줄(최대 4칸, 위아래로) · 아니면 문장 그대로 한 덩어리 · 제목·본문 전체를 세로 가운데에
    const plan = quotePlan(p.body);
    const one = !plan.list && plan.lead && splitSentences(plan.lead).length <= 1 && [...plan.lead].length <= 40; // 한 문장이면 예전처럼 굵게 크게
    const Q = fitB(plan.list ? fixCount(p.title, plan.items.length) : p.title, w, plan.list ? 2 : 3, plan.list ? 80 : 88, 48, BK); // 12/14 B 굵은 제목 · #274 (a) 제목 '네 가지'인데 칸 3개 → '세 가지'
    // #277(데스크톱 12/10 ed03ae42 2장: 본문이 작은 보통 글씨 한 줄 + 아래 60% 빈 칸): 짧은 본문(90자 안)은 더 크게 · 글 덩어리 높이를 장 높이로 정해 세로 가운데가 실제로 먹게
    const short = !plan.list && [...plan.lead].length <= 90;
    const L = !plan.lead ? null : plan.list ? fitB(plan.lead, w, 2, 38, 28, { bold: false }) : one ? fitB(plan.lead, w, 3, 52, 32) : short ? fitB(plan.lead, w, 4, 54, 34, { bold: false }) : fitB(plan.lead, w, 6, 46, 30, { bold: false });
    const iw = w - 64 - 56 - 28; const I = plan.items.map((r) => fitB(r, iw, 2, plan.items.length > 3 ? 36 : 42, 26));
    const card = onDark ? t.cardD : '#FFFFFF'; const bar = onDark ? t.pill : t.accent;
    el = (fam) => root(H, [head,
      abs({ left: PP, right: PP, top, height: H - top - PP - 24, justifyContent: 'center', flexDirection: 'column' }, [
        // #271 (다) 대표 12/09 레퍼런스 대조: 제목을 단추 모양 말풍선 상자에 넣지 않고 큰 제목만(위 짧은 포인트 색 막대)
        h({ width: 72, height: 8, borderRadius: 4, background: bar, marginBottom: 36 }, ''),
        h({ flexDirection: 'column' }, [em(titleEl(Q.text, Q.size, fg, fam, { lh: 1.2, w: D.HW }), bg)]),
        L && !plan.list ? h({ marginTop: 64, width: 96, height: 6, borderRadius: 3, background: bar }, '') : null,
        L ? h({ marginTop: plan.list ? 32 : 40, flexDirection: 'column' }, [one ? titleEl(L.text, L.size, fg, fam, { lh: 1.4 }) : para(L, plan.list ? muted : fg, D.BW, 1.5)]) : null,
        I.length ? h({ marginTop: 44, flexDirection: 'column', rowGap: 18 }, I.map((r, i) => h({ background: card, border: onDark ? 'none' : `2px solid ${t.border}`, borderRadius: 24, padding: '26px 32px', alignItems: 'center', columnGap: 28 }, [
          h({ width: 56, fontSize: 34, fontWeight: D.TW, color: bar }, String(i + 1).padStart(2, '0')), h({ width: iw, flexDirection: 'column' }, [titleEl(r.text, r.size, fg, fam, { lh: 1.3 })])]))) : null].filter(Boolean)),
      prog(onDark ? rgba('#FFFFFF', 0.18) : t.border, t.accent)]);
  } else if (p.kind === 'compare') {
    const T = fitB(p.title, w, 2, 80, 48, BK); const B = p.body ? fitB(p.body, w, 2, 36, 26) : null; // 12/14 B: 아래 한 줄도 굵게(요약)
    const cw = Math.floor((w - 24) / 2); const cardsTop = Math.round(top + T.lines * T.size * 1.2 + 56);
    const cardsH = H - PP - 24 - (B ? Math.round(B.lines * B.size * 1.5) + 40 : 0) - cardsTop;
    const lab = (s: string) => fit(s, cw - 80, 3, 60, 34); const A = lab(p.left), Bb = lab(p.right); const d = 96;
    const box = (x: Fitted, bgc: string, color: string) => h({ width: cw, height: cardsH, background: bgc, borderRadius: 28, padding: '0 40px', flexDirection: 'column', justifyContent: 'center' }, [titleEl(x.text, x.size, color, 'Pretendard', { center: true, lh: 1.25 })]);
    el = (fam) => root(H, [head, abs({ left: PP, right: PP, top, flexDirection: 'column' }, [em(titleEl(T.text, T.size, fg, fam, { lh: 1.2, w: D.HW }), bg)]),
      abs({ left: PP, top: cardsTop, width: w, columnGap: 24 }, [box(A, onDark ? t.cardD : '#FFFFFF', onDark ? '#FFFFFF' : t.navy), box(Bb, t.accent, '#FFFFFF')]),
      abs({ left: Math.round(W / 2 - d / 2), top: Math.round(cardsTop + Math.min(cardsH / 2, 86) - d / 2), width: d, height: d, borderRadius: 999, background: '#FFFFFF', alignItems: 'center', justifyContent: 'center', fontSize: 34, fontWeight: D.TW, color: t.navy }, 'VS'),
      B ? abs({ left: PP, right: PP, bottom: PP + 24, flexDirection: 'column', alignItems: 'center' }, [titleEl(B.text, B.size, fg, fam, { center: true, lh: 1.45, w: D.SW })]) : null,
      prog(onDark ? rgba('#FFFFFF', 0.18) : t.border, t.accent)]);
  } else { // cta — 마지막 장
    // 12/03 로컬 C2: 본문에서 문의 띠와 같은 말(전화번호·연락처 첫 칸)이 든 문장은 뺌 — 아래 띠에 이미 있음
    const parts = kit.contact.split(/\s*[·|]\s*/).map((x) => x.trim()).filter(Boolean);
    const digits = parts.map((x) => x.replace(/\D/g, '')).filter((d) => d.length >= 7);
    const isContact = (z: string) => { const d = z.replace(/\D/g, ''); return digits.some((x) => d.includes(x)) || (!!parts[0] && [...parts[0]].length >= 4 && z.includes(parts[0])); };
    // 로컬 12/14 다(워크인 끝 장 '필요할 때 다시 꺼내 보세요 문의 1555-2564' 한 줄): 본문 문장 끝에 붙은 전화번호(+ '문의' 같은 말)는 떼어 아래 문의 띠로 — 키트 연락처가 없으면 그 번호가 띠
    const phones: string[] = [];
    const sents = sentencesOf(p.body).filter((z) => !isContact(z)).map((z) => z.replace(PHONE_TAIL, (m) => { phones.push(m.trim()); return ' '; }).replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!parts.length && phones[0]) parts.push(phones[0]);
    const bodyText = ctaBodyParts(sents, { brand, header: kit.header, contact: kit.contact }).join(' '); // #274 (c) '다짐' 한 낱말만 남지 않게
    // 로컬 12/14 B(GPT 시안 끝 장): 포인트 색 전면 + 책갈피 아이콘 + 흰 큰 제목 + 흰 문의 단추('문의' 작게 + 번호 크게) · 요점 칸은 반투명 흰 칸
    const iconH = 84; const titleTop = top + iconH + 40;
    const T = fitB(p.title, w, 2, 112, 60, BK); const B = bodyText ? fitB(bodyText, w, 3, 42, 30, { bold: false }) : null;
    const pts = p.points.slice(0, 3); const cw = pts.length ? Math.floor((w - 20 * (pts.length - 1)) / pts.length) : w;
    const P = pts.map((x) => fitB(x, cw - 48, 2, pts.length > 2 ? 38 : 44, 24, { spill: false }));
    const lead = parts[0] ? parts[0].match(/^(문의|상담|전화|예약|대표\s*번호)\s*[:：]?\s*/) : null;
    const label = lead ? lead[1] : '문의'; const num = parts[0] ? parts[0].slice(lead?.[0].length ?? 0).trim() : '';
    const main = num ? fit(num, w - 96 - 120, 1, 76, 36) : null; const sub = parts.slice(1).join(' · ');
    const bandH = main ? 64 + Math.round(main.size * 1.25) + (sub ? 44 : 0) : 0;
    const cardsTop = Math.round(titleTop + T.lines * T.size * 1.12 + (B ? 28 + B.lines * B.size * 1.45 : 0) + 56);
    const needH = Math.round(Math.max(0, ...P.map((q) => q.lines * q.size * 1.3)) + 34 * 1.2 + 18 + 64);
    const cardH = Math.max(needH, Math.min(360, Math.max(200, H - PP - 24 - (bandH ? bandH + 48 : 0) - cardsTop)));
    const sharp0 = (await import('sharp')).default;
    layers.push({ input: await sharp0(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="${iconH}"><path d="M0 6 Q0 0 6 0 H58 Q64 0 64 6 V${iconH} L32 ${iconH - 26} L0 ${iconH} Z" fill="#FFFFFF"/></svg>`)).png().toBuffer(), left: PP, top });
    el = (fam) => root(H, [head,
      abs({ left: PP, right: PP, top: titleTop, flexDirection: 'column' }, [
        titleEl(T.text, T.size, '#FFFFFF', fam, { lh: 1.12, w: D.HW }), B ? h({ marginTop: 28, flexDirection: 'column' }, [para(B, rgba('#FFFFFF', 0.88), D.SW, 1.45)]) : null].filter(Boolean)),
      pts.length ? abs({ left: PP, top: cardsTop, width: w, columnGap: 20 }, P.map((x, i) => h({ width: cw, height: cardH, background: rgba('#FFFFFF', 0.14), borderRadius: 24, padding: '0 24px', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', rowGap: 16 }, [
        h({ fontSize: 32, fontWeight: D.TW, color: rgba('#FFFFFF', 0.7) }, String(i + 1).padStart(2, '0')), titleEl(x.text, x.size, '#FFFFFF', fam, { center: true, lh: 1.3 })]))) : null,
      main ? abs({ left: PP, right: PP, bottom: PP + 24, background: '#FFFFFF', borderRadius: 28, padding: '32px 48px', flexDirection: 'column', alignItems: 'center', rowGap: 10 }, [
        h({ alignItems: 'baseline', columnGap: 24 }, [h({ fontSize: 32, fontWeight: D.SW, color: t.mutedL }, label), h({ fontSize: main.size, fontWeight: D.HW, color: t.accent, letterSpacing: D.tls(main.size) }, main.text)]),
        sub ? h({ fontSize: 28, color: t.mutedL }, cut(sub, 40)) : null].filter(Boolean)) : null,
      prog(rgba('#FFFFFF', 0.3), '#FFFFFF')]);
  }
  const { ImageResponse } = await import('next/og');
  const layer = await D.renderPlans(await D.cardFontPlans({ font: o.font, titleFont: kit.titleFont }), async (pl) => Buffer.from(await new ImageResponse(el(pl.fam) as any, { width: W, height: H, fonts: pl.fonts }).arrayBuffer()));
  const sharp = (await import('sharp')).default;
  return sharp({ create: { width: W, height: H, channels: 4, background: bg } }).composite([...layers, { input: layer, left: 0, top: 0 }]).png().toBuffer();
}

/** #271 제목 크기 키움: 제목(굵게)·최대 44~119px 는 1.1배(정해 둔 줄 수 안에 안 들면 fitTo 가 다시 줄임) — 작은 글·아주 큰 포스터 제목은 그대로 */
const bigger = (max: number, o?: FitOpts) => (o?.bold === false || max < 44 || max >= 120 ? max : Math.round(max * 1.1));
/** 한 장 그리기 → PNG. 글자는 글꼴에 있는 것만(외부 글꼴을 받으러 가지 않게), 브랜드 글꼴은 제목에만(못 읽으면 기본 글꼴) */
export async function renderFeed(x: RenderIn): Promise<Buffer> {
  const f = await D.fonts(); const c = (s: string) => D.clean(s, f.has);
  const hh: Hints = { ...x.h, head: c(x.h.head), sub: c(x.h.sub), kicker: c(x.h.kicker), points: x.h.points.map(c).filter(Boolean), left: c(x.h.left), right: c(x.h.right), keyword: c(x.h.keyword), period: c(x.h.period), prices: x.h.prices.map((p) => ({ label: c(p.label), value: c(p.value) })) };
  const kit0: Kit = { ...x.kit, header: c(x.kit.header), contact: c(x.kit.contact), kicker: c(x.kit.kicker) };
  const b = boxOf(x.H); const logoEl = x.logo ? await logoOf(x.logo).catch(() => null) : null;
  const need = FEED_TEMPLATES[x.t].need as Need;
  const t: TemplateId = (need === 'photo' && !x.photo && x.t !== 'panel') || (need === 'photos4' && x.photos.length < 4) || (need === 'screen' && !x.screen) || (need === 'screen_wide' && !x.screenWide) ? 'title' : x.t; // 사진·화면을 못 읽었으면 제목형으로
  const kit = x.light && LIGHT_TEMPLATES.includes(t) ? lightKit(kit0) : x.deep && LIGHT_TEMPLATES.includes(t) ? darkKit(kit0) : kit0; // 로컬 12/13 ② 밝은 판 · 12/14 2차 밝은 키트의 진한 판
  const M = await meter();
  // #271 (라) 레퍼런스 글씨: 제목과 본문 크기 비(큼 1.08배 · 작음 0.9배 — 굵은 제목만) · 자간(줄 맞춤도 같은 자간으로)
  const ty = x.type ?? null; const RATIO = { big: 1.08, mid: 1, small: 0.9 } as const;
  const big = (max: number, o?: FitOpts) => { const m = bigger(max, o); return ty && o?.bold !== false && m >= 44 ? Math.round(m * RATIO[ty.ratio]) : m; };
  const op = (o?: FitOpts): FitOpts => (ty && o?.ls == null && o?.bold !== false ? { ...o, track: TRACK[ty.tracking] } : o ?? {});
  const spec = await DRAW[t]({ ...x, t, h: hh, kit, brand: c(x.brand), logoEl, b, width: W - b.pad * 2, set: x.set ?? EVENT_SETS[0], fitT: (s, w, n, max, min, o) => fitTo(M, s, w, n, big(max, o), min, op(o)), fitB: (s, w, n, max, min, o) => balance(M, fitTo(M, s, w, n, big(max, o), min, op(o)), w, op(o)),
    fitC: (s, w) => { const o: FitOpts = { ...op(), black: true, spill: false }; const f = fitTo(M, s, w, 2, 170, 110, o); return f.size >= 110 && f.lines <= 2 && !f.text.endsWith('…') ? balance(M, f, w, o) : null; } });
  const { ImageResponse } = await import('next/og');
  const accent = t === 'poster' || t === 'price' ? (x.set ?? EVENT_SETS[0]).accent : kit.accent;
  const layer = await D.renderPlans(await D.cardFontPlans({ font: x.font, titleFont: kit.titleFont }), async (pl) => Buffer.from(await new ImageResponse(applyType(ty?.accent === false ? spec.el(pl.fam) : markKeyword(spec.el(pl.fam), hh.keyword, accent), ty) as any, { width: W, height: x.H, fonts: pl.fonts }).arrayBuffer()));
  const sharp = (await import('sharp')).default;
  return sharp({ create: { width: W, height: x.H, channels: 4, background: spec.bg } }).composite([...spec.layers, { input: layer, left: 0, top: 0 }]).png().toBuffer();
}
