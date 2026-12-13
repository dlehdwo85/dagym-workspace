import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * #499-5 카드뉴스 그리기(우리 서버, 외부 유료 생성 없음) — next/og(satori) + 동봉 글꼴(Noto Sans KR 굵게·보통) → PNG → JPEG(인스타 게시는 JPEG 만).
 * '디자이너 템플릿' 3종(서체·굵기·위치·여백 고정, 글만 바뀜 — 테크트리 L5 'HTML 을 그대로 찍은 티' 대응):
 *  box   = 사진 전체 + 아래 그늘 + 제목 밑 검정 20% 상자(대표 레퍼런스 EP.11)
 *  clean = 흰 바탕 + 브랜드 색 막대 + 위쪽 사진 틀
 *  bold  = 브랜드 색 바탕 + 큰 제목
 * 공통: 1080×1350(4:5), 가운데 로고(없으면 브랜드 이름)·오른쪽 위 쪽수, 제목 굵게 + 본문 보통(굵기 대비), 한국어 낱말 단위 줄바꿈(keep-all),
 * 마지막 장 = 검정 100% 바탕 CTA('댓글에 ○○'). 글꼴에 없는 글자(그림 문자 등)는 빼서 외부 글꼴을 내려받지 않게 함.
 */
export const W = 1080, H = 1350;
const PAD = 88;
export type SlideKind = 'cover' | 'body' | 'table' | 'cta';
export type Slide = { kind: SlideKind; title: string; body: string; rows: string[][]; imagePlan: string; imageId: string | null };
/** height: #516 자동 시안 스토리 = 1920(9:16, 위·아래 안전 영역) — 없으면 1350(4:5) */
/** backdrop = 310차(로컬 11/01 ②: 행동 장 '저장해 두세요'가 검정 단색 + 글자 — 대표가 반려한 꼴): 사진을 안 까는 장(행동 장·스토리 마지막 프레임)에
 *  이 글의 사진을 흐리고 어둡게 장 전체에 깔아 줌(얼굴·글자는 알아볼 수 없을 만큼 흐림, 위 글자는 흰색) */
export type DrawOpts = { template: 'box' | 'clean' | 'bold'; color: string | null; brand: string; keyword: string; logo: Buffer | null; font: Buffer | null; height?: number; backdrop?: Buffer | null; titleFont?: TitleFont | null };

export type El = { type: string; key: null; props: Record<string, unknown> };
export const h = (style: Record<string, unknown>, children: unknown): El => ({ type: 'div', key: null, props: { style: { display: 'flex', ...style }, children } });
export const img = (src: string, w: number, hh: number, style: Record<string, unknown>): El => ({ type: 'img', key: null, props: { src, width: w, height: hh, style: { width: w, height: hh, objectFit: 'cover', ...style } } });

let base: Promise<{ bold: Buffer; reg: Buffer; has: (cp: number) => boolean }> | null = null;
export function fonts() {
  base ??= (async () => {
    const dir = join(process.cwd(), 'assets', 'fonts');
    const [bold, reg] = await Promise.all([readFile(join(dir, 'NotoSansKR-Bold.otf')), readFile(join(dir, 'NotoSansKR-Regular.otf'))]);
    const m: any = await import('@pdf-lib/fontkit'); const fk = m.default ?? m; // CJS 묶음(시험 스크립트)에서도
    const f = fk.create(reg);
    return { bold, reg, has: (cp: number) => f.hasGlyphForCodePoint(cp) };
  })().catch((e) => { base = null; throw e; });
  return base;
}
/** #271(대표 12/09 '본사 카드 글씨체가 광고용으로 적합한지' → 데스크톱 레퍼런스 대조 '나'): 카드 글씨 = Pretendard 고정 굵기(정적 TTF — 변수 글꼴 아님 · OTF 는 너비 재는 fontkit 이 CFF 를 못 읽어 TTF 판) —
 *  제목 800 · 작은 글(머리줄·쪽수·머리말·연락처) 500 · 본문 400, 제목 자간 -0.03em · 줄 간격 1.2~1.25. 한자 등 Pretendard 에 없는 글자는 Noto Sans KR 로 */
export type TitleFont = 'gothic' | 'serif';
/** 로컬 12/13 ⑤ HW = 표지 제목만 900(Pretendard Black, 같은 OFL 집안) */
export const TW = 800, SW = 500, BW = 400, HW = 900;
export const tls = (size: number) => -Math.round(size * 0.03);
let cardP: Promise<{ xb: Buffer; md: Buffer; rg: Buffer; bk: Buffer }> | null = null;
export function cardFonts() {
  cardP ??= (async () => {
    const dir = join(process.cwd(), 'assets', 'fonts');
    const [xb, md, rg, bk] = await Promise.all(['ExtraBold', 'Medium', 'Regular', 'Black'].map((w) => readFile(join(dir, `Pretendard-${w}.ttf`))));
    return { xb, md, rg, bk };
  })().catch((e) => { cardP = null; throw e; });
  return cardP;
}
let serifP: Promise<Buffer> | null = null;
/** #271 (나) 브랜드 설정 '명조 제목' = Noto Serif KR 굵게(제목에만) */
export function serifFont() {
  serifP ??= readFile(join(process.cwd(), 'assets', 'fonts', 'NotoSerifKR-Bold.otf')).catch((e) => { serifP = null; throw e; });
  return serifP;
}
type FontPlan = { fam: string; fonts: any[] };
/** 그리는 차례: 브랜드 글꼴(올린 회사 — 지금처럼 우선) → 명조 제목(브랜드 설정) → Pretendard. 못 읽는 글꼴이면 다음 차례로 */
export async function cardFontPlans(o: { font: Buffer | null; titleFont?: TitleFont | null }): Promise<FontPlan[]> {
  const [f, c] = await Promise.all([fonts(), cardFonts()]);
  const base = [{ name: 'Pretendard', data: c.bk, weight: HW, style: 'normal' }, { name: 'Pretendard', data: c.xb, weight: TW, style: 'normal' }, { name: 'Pretendard', data: c.md, weight: SW, style: 'normal' }, { name: 'Pretendard', data: c.rg, weight: BW, style: 'normal' },
    { name: 'Noto Sans KR', data: f.bold, weight: 700, style: 'normal' }, { name: 'Noto Sans KR', data: f.reg, weight: 400, style: 'normal' }];
  const plans: FontPlan[] = [];
  if (o.font) plans.push({ fam: 'Brand', fonts: [{ name: 'Brand', data: o.font, weight: TW, style: 'normal' }, ...base] });
  if (o.titleFont === 'serif') { const s = await serifFont().catch(() => null); if (s) plans.push({ fam: 'Serif', fonts: [{ name: 'Serif', data: s, weight: TW, style: 'normal' }, ...base] }); }
  plans.push({ fam: 'Pretendard', fonts: base });
  return plans;
}
/** 차례대로 그려 보고 처음 된 것 — 마지막(Pretendard)이 실패하면 그 오류를 그대로 */
export async function renderPlans(plans: FontPlan[], draw: (p: FontPlan) => Promise<Buffer>) {
  for (let i = 0; i < plans.length - 1; i++) { try { return await draw(plans[i]); } catch { /* 이 글꼴을 못 읽으면 다음 차례로 */ } }
  return draw(plans[plans.length - 1]);
}
/** 글꼴에 있는 글자만(체크 표시는 ✓ 로) — 없는 글자가 있으면 next/og 가 외부 글꼴을 받으러 감 */
export function clean(s: string, has: (cp: number) => boolean) {
  return [...String(s ?? '').replace(/[✔✅☑]/g, '✓')].filter((ch) => ch === '\n' || has(ch.codePointAt(0)!)).join('').replace(/[ \t]+\n/g, '\n').trim();
}
export const lum = (hex: string) => { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const okColor = (c: string | null | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : null);
/** 브랜드를 색 없이 만들면 들어가는 기본 보라(083 마이그레이션·brandInput) — 바탕 색을 고를 때는 '정하지 않음'으로 본다 */
const UNSET_BRAND_COLOR = '#7C3AED';
export type ColorFrom = 'feed' | 'video' | 'brand' | 'company';
type ColorBrand = { color: string | null; video?: { endColor?: string | null } | null; feed?: { palette?: { bg?: string | null } | null } | null } | null | undefined;
/** #516 후속 3(로컬 10/24 08:40 '하이링크도 보라') → #544(로컬 13:55 '키트 color 와 프롬프트 색이 다름 — 한 곳으로'): 시안 그림·제작 프롬프트·카드뉴스 바탕 색은 여기 한 곳.
 *  브랜드 키트 피드 틀 바탕 → 영상 끝 화면 색 → 브랜드 색(기본 보라 제외) → 회사 정보 기본 브랜드 색 → 없으면 null(진한 남색) · from = 키트 화면에 출처 표시 */
export async function brandColorInfo(tenant: string, b?: ColorBrand): Promise<{ color: string | null; from: ColorFrom | null }> {
  const feed = okColor(b?.feed?.palette?.bg); if (feed) return { color: feed, from: 'feed' };
  const video = okColor(b?.video?.endColor); if (video) return { color: video, from: 'video' };
  if (okColor(b?.color) && b!.color!.toUpperCase() !== UNSET_BRAND_COLOR) return { color: b!.color, from: 'brand' };
  const { db } = await import('./db');
  const [p] = await db()<{ brand_color: string | null }[]>`select brand_color from company_profiles where tenant = ${tenant} and brand_color is not null order by is_default desc limit 1`.catch(() => []);
  const company = okColor(p?.brand_color);
  return { color: company, from: company ? 'company' : null };
}
export const brandDrawColor = async (tenant: string, b?: ColorBrand) => (await brandColorInfo(tenant, b)).color;
const len = (s: string) => Math.max(0, ...s.split('\n').map((l) => [...l].length));
/** #271 제목 크기 키움(약 1.1배) */
const titleSize = (t: string, cover: boolean) => { const n = len(t); return cover ? (n <= 10 ? 124 : n <= 16 ? 106 : n <= 24 ? 88 : 72) : (n <= 12 ? 92 : n <= 18 ? 80 : n <= 26 ? 68 : 58); };
const bodySize = (b: string) => { const n = [...b.replace(/\n/g, '')].length; return n <= 50 ? 46 : n <= 100 ? 40 : n <= 160 ? 35 : 31; };
/** 줄 = 낱말(띄어쓰기 단위) 칸을 이어 놓고 넘치면 다음 줄로 — satori keep-all 은 문장부호를 낱말과 따로 떼어
 *  줄 끝에 자리가 모자라면 '?'·'!' 만 다음 줄 맨 앞에 혼자 보낸다(로컬 10/24 08:40 '…있으시죠 / ?') */
export const lines = (s: string, size: number, center = false) => s.split('\n').map((l) => l.trim()).filter(Boolean)
  .map((l) => h({ width: '100%', flexWrap: 'wrap', justifyContent: center ? 'center' : 'flex-start', columnGap: Math.round(size * 0.26) }, words(l).map((w) => h({}, w))));
/** 12/03 C3 한 글자 꾸밈말 · #245 (나)(데스크톱 12/08 표지 '…프로그램, 몇 / 개였나요?'): 수 묻는 말·수 관형사(몇·두·세·네·약·총·매)도 — 뒤 낱말과 한 칸으로 묶어 줄 끝에 홀로 남지 않게 */
export const GLUE = new Set(['또', '한', '더', '안', '못', '새', '첫', '이', '그', '저', '각', '옛', '꼭', '늘', '곧', '잘', '다', '왜', '꽤', '좀', '몇', '두', '세', '네', '약', '총', '매']);
/** 줄 안 낱말 칸 — GLUE 낱말은 뒤 낱말과 한 칸(그 사이에서 줄을 바꾸지 않음). 줄 수 세기(wrapCount)·그리기(lines·rows)가 같은 칸을 씀 */
export function words(l: string): string[] {
  const out: string[] = [];
  for (const w of l.split(/\s+/).filter(Boolean)) { const last = out[out.length - 1]; if (last !== undefined && GLUE.has(last.split(' ').pop()!)) out[out.length - 1] = `${last} ${w}`; else out.push(w); }
  return out;
}

/** 사진 자리: clean = 위쪽 둥근 틀, box·bold = 장 전체 */
const frameOf = (t: DrawOpts['template'], hh = H) => (t === 'clean' ? { x: PAD, y: hh > H ? 330 : 190, w: W - PAD * 2, h: hh > H ? 760 : 560, r: 28 } : { x: 0, y: 0, w: W, h: hh, r: 0 });
/** 스토리(9:16)는 위(진행 막대·프로필)·아래(메시지 칸)를 비워 둠 */
const safeOf = (hh: number) => (hh > H ? { top: 210, bottom: 420 } : { top: 52, bottom: 0 });
/** 사진 위 그늘(위 살짝·아래 진하게) — 글자가 사진 위에서도 읽히게 */
const shadeOf = (hh: number) => Buffer.from(`<svg width="${W}" height="${hh}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.28"/><stop offset="0.26" stop-color="#000" stop-opacity="0"/><stop offset="0.52" stop-color="#000" stop-opacity="0.12"/><stop offset="1" stop-color="#000" stop-opacity="0.74"/></linearGradient></defs><rect width="${W}" height="${hh}" fill="url(#g)"/></svg>`);
/** 사진·그늘은 satori 밖에서 sharp 로 깔고 그 위에 글자 층(투명 바탕)을 얹는다 — 큰 사진·그라데이션을 satori 안에서 그리면 장당 1~2초 더 걸림 */
async function photoLayer(buf: Buffer, f: ReturnType<typeof frameOf>) {
  const sharp = (await import('sharp')).default;
  const fit = sharp(buf).rotate().resize(f.w, f.h, { fit: 'cover' });
  if (!f.r) return fit.png().toBuffer();
  const mask = Buffer.from(`<svg width="${f.w}" height="${f.h}"><rect width="${f.w}" height="${f.h}" rx="${f.r}" ry="${f.r}"/></svg>`);
  return sharp(await fit.ensureAlpha().png().toBuffer()).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
}
/** 310차: 행동 장 바탕 — 장 전체 cover · 강하게 흐림(얼굴·글자 못 알아봄) · 어둡게(흰 글자 읽힘) */
async function backdropLayer(buf: Buffer, hh: number) {
  const sharp = (await import('sharp')).default;
  return sharp(buf).rotate().resize(W, hh, { fit: 'cover' }).blur(32).modulate({ brightness: 0.42, saturation: 0.8 }).png().toBuffer();
}
export async function logoUri(buf: Buffer) {
  const sharp = (await import('sharp')).default;
  const out = await sharp(buf, { density: 300 }).resize(320, 64, { fit: 'inside', withoutEnlargement: false }).png().toBuffer();
  const m = await sharp(out).metadata();
  return { src: `data:image/png;base64,${out.toString('base64')}`, w: m.width ?? 64, h: m.height ?? 64 };
}

const bgOf = (s: Slide, o: DrawOpts) => (s.kind === 'cta' ? '#000000' : o.template === 'clean' ? '#FFFFFF' : o.template === 'bold' ? (okColor(o.color) ?? '#1E293B') : '#1F2937');
function tree(s: Slide, i: number, n: number, o: DrawOpts & { photo: boolean; logoEl: { src: string; w: number; h: number } | null; titleFamily: string }) {
  const brandColor = okColor(o.color);
  const cta = s.kind === 'cta';
  const T = o.template;
  const HH = o.height ?? H; const safe = safeOf(HH); const fr = frameOf(T, HH);
  const bg = bgOf(s, o);
  const onPhoto = o.photo && T !== 'clean'; // 사진 위 글자는 늘 흰색(아래 그늘)
  const dark = cta || !!o.backdrop || T === 'box' || onPhoto || lum(bg) < 0.45; // 310차: 흐린 사진 바탕 위 글자도 흰색
  const fg = dark ? '#FFFFFF' : '#111827'; const sub = dark ? 'rgba(255,255,255,0.88)' : '#374151'; const line = dark ? 'rgba(255,255,255,0.35)' : '#D1D5DB';
  const accent = T === 'bold' ? fg : (brandColor ?? (dark ? '#FFFFFF' : '#111827'));
  const head = h({ position: 'absolute', top: safe.top, left: PAD, right: PAD, height: 72, justifyContent: 'space-between', alignItems: 'center', color: dark ? 'rgba(255,255,255,0.9)' : '#6B7280', fontSize: 28 }, [
    h({ width: 140 }, ''),
    o.logoEl ? img(o.logoEl.src, o.logoEl.w, o.logoEl.h, { objectFit: 'contain' }) : h({ fontWeight: SW, fontSize: 30, letterSpacing: 1 }, o.brand || ''),
    h({ width: 140, justifyContent: 'flex-end' }, n > 1 ? `${i + 1}/${n}` : '')]); // 한 장짜리(#516 자동 시안)는 쪽수 없음
  // #271 (다): 제목을 상자(검정 20%·브랜드 색 단추 모양)에 넣지 않고 큰 제목만 — 사진 위 글자는 아래 그늘로 읽힘
  const titleColor = fg; const ts = titleSize(s.title, s.kind === 'cover');
  const title = (center = false) => h({ flexDirection: 'column', alignItems: center ? 'center' : 'flex-start', fontFamily: o.titleFamily, fontWeight: TW, fontSize: ts, lineHeight: 1.22, letterSpacing: tls(ts), color: titleColor, wordBreak: 'keep-all', textAlign: center ? 'center' : 'left' }, lines(s.title, ts, center));
  const body = (center = false) => (s.body ? h({ flexDirection: 'column', alignItems: center ? 'center' : 'flex-start', marginTop: 30, fontWeight: BW, fontSize: cta ? 38 : bodySize(s.body), lineHeight: 1.55, color: sub, wordBreak: 'keep-all', textAlign: center ? 'center' : 'left' }, lines(s.body, cta ? 38 : bodySize(s.body), center)) : null);
  const table = s.rows.length ? h({ flexDirection: 'column', marginTop: 36, borderTop: `3px solid ${fg}` }, s.rows.map((r, ri) => h({ borderBottom: `1px solid ${line}`, padding: s.rows.length > 5 ? '16px 0' : '22px 0', fontSize: s.rows.length > 5 ? 31 : 35, color: ri === 0 ? fg : sub, fontWeight: ri === 0 ? SW : BW },
    r.map((c, ci) => h({ flex: ci === 0 ? 1.15 : 1, paddingRight: 18, wordBreak: 'keep-all' }, c))))) : null;
  const kids: unknown[] = [];
  if (cta) {
    kids.push(head, h({ position: 'absolute', left: PAD, right: PAD, top: 0, bottom: 0, flexDirection: 'column', justifyContent: 'center', alignItems: 'center' }, [title(true), body(true),
      o.keyword ? h({ marginTop: 64, padding: '18px 48px', borderRadius: 999, border: '3px solid #FFFFFF', color: '#FFFFFF', fontSize: 36, fontWeight: SW }, `댓글에 '${o.keyword}'`) : null].filter(Boolean)));
  } else if (T === 'clean') {
    kids.push(head, h({ position: 'absolute', left: PAD, top: fr.y - 40, width: 72, height: 10, background: accent }, '')); // 사진(둥근 틀)은 sharp 로 아래에 깔림
    kids.push(h({ position: 'absolute', left: PAD, right: PAD, top: o.photo ? fr.y + fr.h + 60 : fr.y, bottom: 96 + safe.bottom, flexDirection: 'column', justifyContent: o.photo ? 'flex-start' : 'center' }, [title(), body(), table].filter(Boolean)));
  } else {
    kids.push(head);
    const block = [h({ flexDirection: 'column', padding: '0 32px' }, [title()]),
      s.body || table ? h({ flexDirection: 'column', padding: '0 32px' }, [body(), table].filter(Boolean)) : null].filter(Boolean);
    // 사진이 있으면 아래쪽 정렬(레퍼런스), 글만 있으면 가운데 + 색 막대
    kids.push(o.photo ? h({ position: 'absolute', left: PAD - 32, right: PAD - 32, bottom: (s.kind === 'cover' ? 140 : 104) + safe.bottom, flexDirection: 'column' }, block)
      : h({ position: 'absolute', left: PAD - 32, right: PAD - 32, top: 118 + safe.top, bottom: 96 + safe.bottom, flexDirection: 'column', justifyContent: 'center' }, [h({ marginLeft: 32, marginBottom: 28, width: 72, height: 10, background: accent }, ''), ...block]));
  }
  return h({ position: 'relative', width: W, height: HH, fontFamily: 'Pretendard', overflow: 'hidden' }, kids); // 바탕은 투명 — 바탕색·사진은 drawSlide 가 깔아 줌
}

/** 한 장 → PNG. photo = 자료실 사진 원본(있으면), 표·CTA 장에는 사진을 쓰지 않음(310차: 대신 o.backdrop 을 흐리게 깔 수 있음) */
export async function drawSlide(s: Slide, i: number, n: number, o: DrawOpts, photo: Buffer | null): Promise<Buffer> {
  const f = await fonts();
  const t: Slide = { ...s, title: clean(s.title, f.has), body: clean(s.body, f.has), rows: s.rows.map((r) => r.map((c) => clean(c, f.has))) };
  const HH = o.height ?? H;
  const frame = frameOf(o.template, HH);
  const under = photo && (s.kind === 'cover' || s.kind === 'body') ? await photoLayer(photo, frame).catch(() => null) : null;
  const back = !under && o.backdrop ? await backdropLayer(o.backdrop, HH).catch(() => null) : null;
  const logoEl = o.logo ? await logoUri(o.logo).catch(() => null) : null;
  const { ImageResponse } = await import('next/og');
  const layer = await renderPlans(await cardFontPlans(o), async (p) => {
    const el = tree(t, i, n, { ...o, backdrop: back, keyword: clean(o.keyword, f.has), brand: clean(o.brand, f.has), photo: !!under, logoEl, titleFamily: p.fam });
    return Buffer.from(await new ImageResponse(el as any, { width: W, height: HH, fonts: p.fonts }).arrayBuffer());
  });
  const sharp = (await import('sharp')).default;
  return sharp({ create: { width: W, height: HH, channels: 4, background: bgOf(s, o) } })
    .composite([...(back ? [{ input: back, left: 0, top: 0 }] : []), ...(under ? [{ input: under, left: frame.x, top: frame.y }, ...(frame.r ? [] : [{ input: shadeOf(HH), left: 0, top: 0 }])] : []), { input: layer, left: 0, top: 0 }]).png().toBuffer();
}
export async function toJpeg(png: Buffer) {
  const sharp = (await import('sharp')).default;
  return sharp(png).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}
