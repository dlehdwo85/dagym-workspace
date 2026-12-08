import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { mediaInfo as MediaInfo } from './ffmpeg'; // #254: ffmpeg 도구는 합성할 때만 불러옴(자막·기기 배치 함수만 따로 시험할 수 있게)

/**
 * #454 장면 클립 → 한 편의 광고 영상(서버 ffmpeg).
 * 장면마다 화면 규격으로 맞춤(잘라 채움·30fps) → 실제 화면 장면은 배경을 흐리게 하고 휴대폰·노트북 틀에 캡처를 얹음 → 장면 사이 0.4초 겹쳐 넘김 →
 * 끝 화면(브랜드 색·로고·한 줄·CTA) → 한국어 자막(브랜드 글꼴, 인스타·쇼츠 버튼에 안 가리는 안전 영역, 장면 시각) →
 * 소리: 장면별 내레이션 + 배경음(내레이션 있으면 작게) → 음량 정규화(-14 LUFS) → H.264/AAC mp4(faststart).
 */
export type Dim = { w: number; h: number };
export const DIMS: Record<string, Dim> = { '9:16': { w: 1080, h: 1920 }, '16:9': { w: 1920, h: 1080 }, '1:1': { w: 1080, h: 1080 }, '4:5': { w: 1080, h: 1350 } };
export const dimOf = (aspect: string) => DIMS[aspect] ?? DIMS['9:16'];
export const XFADE = 0.4; // 장면 사이
/** 271차 #811(대표 10/29 'AI 영상 비용 최소화'): 사진 장면 — 영상 대신 실제 사진(자료실·업무 첨부)을 천천히 움직여(좌↔우·위↔아래 번갈아) 장면으로. 생성 비용 0 */
export const isStill = (file: string) => /\.(jpe?g|png|webp)$/i.test(file);
const PAN = 1.1; // 사진을 화면보다 10% 크게 두고 그 안에서 움직임(398차 #1024: 16% → 10% — 덜 확대)
export const END_XFADE = 0.5; // 끝 화면 들어갈 때

/** 화면 비율별 자막 틀: 글자 크기·한 줄 글자 수·아래 여백(세로 영상은 아래 24% = 인스타·쇼츠 설명·버튼 자리 피함) */
function subBox(d: Dim) {
  // 398차 #1024(시험 영상을 장면으로 뽑아 보니 휴대폰에서 자막이 작음): 세로 영상 자막 5.6% → 6.8%(한 줄 15자 → 12자)
  // 대표 12/01 J: 세로(릴스·쇼츠 공용) 자막은 두 앱의 아래 설명·오른쪽 단추를 피한 가운데 — 아래 24%·양옆 11% 비움
  if (d.h > d.w) return { size: Math.round(d.w * 0.068), perLine: 11, marginV: Math.round(d.h * 0.24), marginH: Math.round(d.w * 0.11) };
  if (d.w > d.h) return { size: Math.round(d.h * 0.052), perLine: 26, marginV: Math.round(d.h * 0.08), marginH: Math.round(d.w * 0.1) };
  return { size: Math.round(d.w * 0.054), perLine: 16, marginV: Math.round(d.h * 0.1), marginH: Math.round(d.w * 0.09) };
}
/** #254(데스크톱 12/08 '휴대폰 아래 자막이 휴대폰 끝과 겹침'): 화면 캡처 기기를 둘 세로 구간 — 위 6% 부터 자막(세 줄까지) 윗변 - 틈 - 올라오는 움직임까지.
 *  libass 글자 크기 = 한 줄 높이라 자막 덩어리 높이 = 줄 수 × 크기(+외곽선). 기기 그림은 이 높이 안으로 만들고(deviceMock), 이 구간 가운데에 둔다(composeVideo) */
export function deviceArea(d: Dim) {
  const b = subBox(d); const block = Math.round(Math.max(2 * b.size, 3 * Math.round(b.size * 0.85)) + b.size * 0.25);
  const drift = Math.round(d.h * 0.025), gap = Math.round(d.h * 0.025);
  const top = Math.round(d.h * 0.06); const bottom = d.h - b.marginV - block - gap - drift;
  return { top, bottom, height: bottom - top, drift };
}
const PUNCT = /[?!.,…·~:;)\]}」』>%？！。，、]/;
/** 화면에서 차지하는 폭(글자 크기 = 1): 한글·한자 1 · 영문·숫자 0.56 · 띄어쓰기 0.3 · 부호 0.35 */
export const wid = (s: string) => { let n = 0; for (const ch of s) n += /\s/.test(ch) ? 0.3 : /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u4e00-\u9fff]/.test(ch) ? 1 : /[A-Za-z0-9]/.test(ch) ? 0.56 : 0.35; return n; };
/** 줄 앞뒤로 떼면 어색한 자리(앞 낱말 기준): 한 글자 낱말('끝 화면'·'할 일')·숫자만('14 일') = 크게, 나열 쉼표 사이('시안, / 승인함, 게시') = 크게,
 *  절을 끝내는 쉼표·문장부호 뒤 = 좋은 자리(점수 깎음) */
function breakCost(words: string[], i: number): number {
  const a = words[i - 1], b = words[i] ?? ''; const bare = a.replace(/[,，、]$/, '');
  if (/^[가-힣A-Za-z]$/.test(a)) return 14;
  if (/^\d+$/.test(a)) return 10;
  if (/[.!?。？！…]$/.test(a)) return -6;
  if (/[,，、]$/.test(a)) {
    // 나열: 앞 낱말도 쉼표로 끝나거나 뒤 낱말이 쉼표로 끝나면(짧은 낱말 나열 'A, B, C') — 그 사이에서 끊지 않음
    const list = (i >= 2 && /[,，、]$/.test(words[i - 2])) || /[,，、]$/.test(b);
    return list ? 12 : bare.length <= 2 ? 3 : -4;
  }
  if (/[·\-–—~]$/.test(a)) return 6;
  return 0;
}
/** 한국어 줄바꿈: 띄어쓰기 자리 중에서 ① 줄 수가 가장 적고 ② 떼면 어색한 자리를 피하고 ③ 줄 길이가 비슷하게(화면 폭 기준). 한 낱말이 줄보다 길면 자름 */
export function wrapKo(text: string, max: number): string[] {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return [];
  if (wid(t) <= max + 0.3) return [t];
  // 줄보다 긴 낱말은 먼저 자르되 문장부호('?'·'!'…)는 앞 글자에 붙인다(로컬 10/24 08:40 — 부호만 혼자 다음 줄로 가지 않게)
  const words: string[] = [];
  for (let w of t.split(' ')) {
    while (wid(w) > max + 0.3) {
      let cut = 1; while (cut < w.length && wid(w.slice(0, cut + 1)) <= max) cut++;
      const dot = Math.max(w.lastIndexOf('·', cut - 1), w.lastIndexOf('/', cut - 1)); if (dot >= 2) cut = dot + 1; // '업무·결재·마케팅을' 은 가운뎃점 뒤에서
      while (cut < w.length && PUNCT.test(w[cut])) cut++; words.push(w.slice(0, cut)); w = w.slice(cut); }
    if (w) words.push(w);
  }
  const n = words.length; const lw = (i: number, j: number) => wid(words.slice(i, j).join(' '));
  const total = wid(t);
  for (let k = Math.max(2, Math.ceil(total / (max + 0.3))); k <= n; k++) { // 줄 수 k 로 나눌 수 있으면 그중 가장 나은 자리
    const T = total / k; const INF = 1e9;
    const dp: number[][] = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(INF)); const from: number[][] = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(-1));
    dp[0][0] = 0;
    for (let l = 1; l <= k; l++) for (let j = l; j <= n; j++) for (let i = l - 1; i < j; i++) {
      if (dp[l - 1][i] >= INF) continue; const L = lw(i, j); if (L > max + 0.3) continue;
      const c = dp[l - 1][i] + (L - T) * (L - T) * 0.8 + (j < n ? breakCost(words, j) : 0);
      if (c < dp[l][j]) { dp[l][j] = c; from[l][j] = i; }
    }
    if (dp[k][n] >= INF) continue;
    const lines: string[] = []; let j = n;
    for (let l = k; l > 0; l--) { const i = from[l][j]; lines.unshift(words.slice(i, j).join(' ')); j = i; }
    return lines;
  }
  return words;
}
/** 두 줄이 넘으면 글자를 줄여 세 줄까지(그 이상은 장면 대사를 줄여야 함 — notes 에 남김) */
function fitLines(text: string, perLine: number, size: number): { lines: string[]; size: number; over: boolean } {
  let lines = wrapKo(text, perLine);
  if (lines.length <= 2) return { lines, size, over: false };
  lines = wrapKo(text, Math.round(perLine * 1.18));
  return { lines: lines.slice(0, 3), size: Math.round(size * 0.85), over: lines.length > 3 };
}
const assTime = (s: number) => { const t = Math.max(0, s); const h = Math.floor(t / 3600); const m = Math.floor((t % 3600) / 60); const sec = t % 60; return `${h}:${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}`; };
const assText = (s: string) => s.replace(/[{}\\]/g, '').replace(/\r?\n/g, ' ');
/** #RRGGBB → ASS &HAABBGGRR */
const assColor = (hex: string, alpha = 0) => { const h = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1] ?? 'FFFFFF'; return `&H${alpha.toString(16).padStart(2, '0').toUpperCase()}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase(); };
export const isLight = (hex: string) => { const h = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1]; if (!h) return false; const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.62; };

export function buildAss(o: { dim: Dim; font: string; subs: { start: number; end: number; text: string; big?: boolean }[]; end?: { start: number; end: number; headline: string; cta: string; logo: boolean; color: string } }) {
  const b = subBox(o.dim); const notes: string[] = []; let minSize = 0; // 209차 ⑦ 자막 크기 검수(가장 작은 자막)
  const ink = o.end && isLight(o.end.color) ? '#161616' : '#FFFFFF';
  // 398차 #1024(로컬 11/13 '끝 카드 글자가 화면의 3% 정도로 작습니다'): 끝 화면 큰 글자 6.8% → 9.5%, 행동 권유 4.4% → 6.2%(짧은 변 기준). 길면 줄을 나누고, 그래도 넘치면 8%까지만 줄임
  const m = Math.min(o.dim.w, o.dim.h); const avail = o.dim.w - b.marginH * 2;
  const headText = o.end ? assText(o.end.headline) : ''; const ctaText = o.end ? assText(o.end.cta) : '';
  let head = Math.round(m * 0.095); const headMin = Math.round(m * 0.08);
  let hl = wrapKo(headText, Math.max(4, Math.floor(avail / head)));
  if (hl.length > 2) { head = Math.max(headMin, Math.min(head, Math.floor(avail / Math.ceil(headText.length / 2 + 1)))); hl = wrapKo(headText, Math.max(4, Math.floor(avail / head))); }
  hl = hl.slice(0, 3);
  const cta = Math.max(Math.round(m * 0.05), Math.min(Math.round(m * 0.062), ctaText.length ? Math.floor(avail / (ctaText.length * 0.72)) : Math.round(m * 0.062)));
  // 그래픽 카드 장면의 큰 글자(화면 가운데) — 짧은 변의 10.5%
  const big = Math.round(m * 0.105);
  const lines = [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${o.dim.w}`, `PlayResY: ${o.dim.h}`, 'WrapStyle: 2', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Sub,${o.font},${b.size},&H00FFFFFF,&H00FFFFFF,&H00141414,&H8C000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(b.size / 18))},${Math.max(1, Math.round(b.size / 30))},2,${b.marginH},${b.marginH},${b.marginV},1`,
    `Style: Head,${o.font},${head},${assColor(ink)},${assColor(ink)},&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,${b.marginH},${b.marginH},0,1`,
    `Style: Cta,${o.font},${cta},${assColor(ink)},${assColor(ink)},&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,${b.marginH},${b.marginH},0,1`,
    `Style: Big,${o.font},${big},&H00FFFFFF,&H00FFFFFF,&H00141414,&H78000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(big / 30))},${Math.max(1, Math.round(big / 26))},5,${b.marginH},${b.marginH},0,1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  o.subs.forEach((s, k) => {
    if (!s.text.trim() || s.end - s.start < 0.4) return;
    if (s.big) { // 398차: 그래픽 카드 = 화면 가운데 큰 글자(아래에서 살짝 올라오며 나타남) — 네 줄까지, 넘치면 조금 줄임
      const per = Math.max(4, Math.floor(avail / big)); let bl = wrapKo(assText(s.text), per); let size = big;
      if (bl.length > 4) { size = Math.round(big * 0.84); bl = wrapKo(assText(s.text), Math.max(4, Math.floor(avail / size))).slice(0, 5); }
      minSize = minSize ? Math.min(minSize, size) : size;
      const cx = Math.round(o.dim.w / 2), cy = Math.round(o.dim.h * 0.45), up = Math.round(o.dim.h * 0.018);
      // #254('배경만 있는 빈 장면 — 쇼츠 첫 장면'): 첫 장면 글자는 첫 화면(미리보기)부터 — 올라오는 움직임·나타남 없이
      const intro = s.start < 0.05 ? `\\pos(${cx},${cy})\\fad(0,140)` : `\\move(${cx},${cy + up},${cx},${cy},0,320)\\fad(200,140)`;
      lines.push(`Dialogue: 0,${assTime(s.start)},${assTime(s.end)},Big,,0,0,0,,{${intro}${size !== big ? `\\fs${size}` : ''}}${bl.join('\\N')}`);
      return;
    }
    const f = fitLines(assText(s.text), b.perLine, b.size);
    if (f.over) notes.push(`장면 ${k + 1} 자막이 길어 세 줄까지만 넣었습니다`);
    minSize = minSize ? Math.min(minSize, f.size) : f.size;
    lines.push(`Dialogue: 0,${assTime(s.start)},${assTime(s.end)},Sub,,0,0,0,,{\\fad(${s.start < 0.05 ? 0 : 120},120)${f.size !== b.size ? `\\fs${f.size}` : ''}}${f.lines.join('\\N')}`);
  });
  if (o.end) {
    const cx = Math.round(o.dim.w / 2); const y0 = Math.round(o.dim.h * (o.end.logo ? 0.6 : 0.47));
    if (hl.length) lines.push(`Dialogue: 1,${assTime(o.end.start + 0.25)},${assTime(o.end.end)},Head,,0,0,0,,{\\pos(${cx},${y0})\\fad(250,0)}${hl.join('\\N')}`);
    if (ctaText.trim()) lines.push(`Dialogue: 1,${assTime(o.end.start + 0.45)},${assTime(o.end.end)},Cta,,0,0,0,,{\\pos(${cx},${y0 + Math.round(head * (0.62 * hl.length + 0.7) + cta)})\\fad(250,0)}${ctaText}`);
  }
  return { ass: lines.join('\n') + '\n', notes, subPct: minSize ? Math.round((minSize / m) * 1000) / 10 : null, endPct: o.end && hl.length ? Math.round((head / m) * 1000) / 10 : null };
}

let sharpMod: any;
async function sharp() { sharpMod ??= (await import('sharp')).default; return sharpMod; }
const roundRect = (w: number, h: number, r: number, fill: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" ry="${r}" fill="${fill}"/></svg>`);
/** 실제 화면 캡처를 휴대폰·노트북 틀에 넣은 투명 PNG(그림자 포함) — 생성 영상 위에 얹는다(AI 가 화면 글자를 그리지 않게) */
export async function deviceMock(capture: Buffer, device: 'phone' | 'laptop', d: Dim): Promise<Buffer> {
  const S = await sharp(); const vertical = d.h > d.w; const room = deviceArea(d).height;
  if (device === 'phone') {
    // #254(데스크톱 12/08 '휴대폰 캡처가 화면 폭의 약 40%라 글자를 못 읽음'): 세로 영상 휴대폰 폭 46% → 64%. 다 넣으면 자막 자리를 넘으므로
    //   휴대폰 위쪽(화면 윗부분 = 핵심)만 자막 위까지 보이고 아래는 부드럽게 사라지게(겹침 금지)
    const w = Math.round(d.w * (vertical ? 0.64 : 0.3)); const h = Math.round(w * 2.04); const bz = Math.round(w * 0.035); const r = Math.round(w * 0.13);
    const sw = w - bz * 2; const sh = h - bz * 2; const sr = r - bz;
    const screen = await S(await S(capture).resize(sw, sh, { fit: 'cover', position: 'top' }).png().toBuffer()).composite([{ input: roundRect(sw, sh, sr, '#fff'), blend: 'dest-in' }]).png().toBuffer();
    const pad = Math.round(w * 0.12); const cw = w + pad * 2, full = h + pad * 2;
    const shadow = await S(roundRect(w, h, r, 'rgba(0,0,0,0.45)')).extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).blur(Math.max(1, pad / 3)).png().toBuffer();
    const mock = await S(shadow).composite([{ input: roundRect(w, h, r, '#0d0d0f'), top: pad - Math.round(pad * 0.25), left: pad }, { input: screen, top: pad - Math.round(pad * 0.25) + bz, left: pad + bz }]).png().toBuffer();
    if (full <= room) return mock;
    const ch = Math.max(Math.round(room), 2); const fade = Math.round(ch * 0.16);
    const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}"><defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="${((ch - fade) / ch).toFixed(3)}" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="${cw}" height="${ch}" fill="url(#f)"/></svg>`);
    return S(await S(mock).extract({ left: 0, top: 0, width: cw, height: ch }).png().toBuffer()).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  }
  const w = Math.round(d.w * (vertical ? 0.88 : 0.62)); const lidH = Math.round(w * 0.64); const bz = Math.round(w * 0.022); const r = Math.round(w * 0.025);
  const sw = w - bz * 2; const sh = lidH - bz * 2 - Math.round(w * 0.012);
  const screen = await S(await S(capture).resize(sw, sh, { fit: 'cover', position: 'top' }).png().toBuffer()).composite([{ input: roundRect(sw, sh, Math.round(r * 0.4), '#fff'), blend: 'dest-in' }]).png().toBuffer();
  const baseW = Math.round(w * 1.12); const baseH = Math.round(w * 0.04); const pad = Math.round(w * 0.06);
  const base = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${baseW}" height="${baseH}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9dce1"/><stop offset="1" stop-color="#9ea3ab"/></linearGradient></defs>
    <path d="M0 0 H${baseW} V${baseH * 0.55} Q${baseW} ${baseH} ${baseW - baseH} ${baseH} H${baseH} Q0 ${baseH} 0 ${baseH * 0.55} Z" fill="url(#g)"/><rect x="${baseW / 2 - baseW * 0.08}" y="0" width="${baseW * 0.16}" height="${baseH * 0.35}" rx="${baseH * 0.2}" fill="#8d9199"/></svg>`);
  const cw = baseW + pad * 2; const ch = lidH + baseH + pad * 2; const left = pad + Math.round((baseW - w) / 2);
  const shadow = await S(roundRect(baseW, lidH + baseH, r, 'rgba(0,0,0,0.4)')).extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).blur(Math.max(1, pad / 3)).png().toBuffer();
  const out = await S({ create: { width: cw, height: ch, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: shadow, top: Math.round(pad * 0.2), left: 0 }, { input: roundRect(w, lidH, r, '#1c1c1f'), top: pad, left }, { input: screen, top: pad + bz, left: left + bz }, { input: base, top: pad + lidH, left: pad }]).png().toBuffer();
  return ch <= room ? out : S(out).resize({ height: Math.max(2, Math.floor(room)) }).png().toBuffer(); // #254 노트북도 자막 위 구간 안으로(줄여서)
}
/** 끝 화면 로고: 가로 38% 안에 맞춘 PNG */
export async function logoPng(logo: Buffer, d: Dim): Promise<Buffer> {
  const S = await sharp(); const box = Math.round(Math.min(d.w, d.h) * 0.42);
  return S(logo).resize(box, Math.round(box * 0.6), { fit: 'inside', withoutEnlargement: false }).png().toBuffer();
}

/** start = 원본 파일에서 이 장면이 시작하는 초(187차 ⑦ 한 편짜리 영상을 장면으로 나눠 다시 합성) */
/** 398차 #1024: mode = 사진 장면 모양 — cover(화면을 채워 천천히 움직임, 기본) · contain(사진 전체를 보이고 뒤는 흐린 같은 사진 — 가로 사진을 세로 영상에) · card(브랜드 색 그래픽 카드, 움직임 없음) · big = 자막을 화면 가운데 큰 글자로 */
export type ComposeScene = { file: string; seconds: number; line: string; screenPng?: string | null; start?: number; mode?: 'cover' | 'contain' | 'card'; big?: boolean };
export type ComposeInput = { dir: string; aspect: string; scenes: ComposeScene[]; end: { seconds: number; color: string; headline: string; cta: string; logoPng?: string | null };
  narration: ({ file: string; duration: number } | null)[]; bgm?: { file: string } | null; font: { dir: string; family: string }; out: string;
  /** 326차: ffmpeg 시간 제한(기본 250초) — 함수 남은 시간에 맞춰 줄일 수 있게 */ timeoutMs?: number };

/** 한 편 합성 → { 파일, 길이, 알림 } */
export async function composeVideo(o: ComposeInput): Promise<{ file: string; duration: number; notes: string[]; subPct: number | null; endPct: number | null; cover: number | null; maxGap: number | null; ffmpegMs: number; speed: number | null }> {
  const d = dimOf(o.aspect); const notes: string[] = []; const args: string[] = []; const f: string[] = []; let idx = 0;
  const { ffmpegOk, mediaInfo } = await import('./ffmpeg');
  const durs: number[] = [];
  const infos = new Map<string, Awaited<ReturnType<typeof MediaInfo>>>(); // 같은 원본을 여러 장면이 나눠 쓰면 한 번만 읽음
  for (const s of o.scenes) {
    if (isStill(s.file)) { durs.push(Math.max(1.2, s.seconds)); continue; }
    let info = infos.get(s.file); if (!info) { info = await mediaInfo(join(o.dir, s.file)); infos.set(s.file, info); }
    const st = Math.max(0, s.start ?? 0);
    durs.push(Math.max(1.2, Math.min(s.seconds, (info.duration ?? st + s.seconds) - st)));
  }
  // 장면 입력(원본 중간부터 쓰는 장면은 그 초로 건너뛰어 읽음)
  // 326차(로컬 11/02 ②): 사진·화면 캡처·로고 같은 정지 그림은 `-loop 1` 입력 대신 한 장만 읽고 그래프 안에서 되풀이(loop 필터) — ffmpeg 7 은 모든 입력을 앞서 읽어
  // 뒤 장면 프레임을 겹침 전환이 쓸 때까지 메모리에 쌓아 사진 6장 영상이 1.35GB 까지 갔음(합성 함수 메모리에 2건이 같이 못 들어감). loop 필터는 필요할 때만 만들어 같은 결과(PSNR ∞)에 0.69GB.
  // 끝 화면 색 바탕도 lavfi 입력 대신 그래프 안 color 원천(입력이면 3초치 90장을 미리 쌓음)
  const STILL = 'loop=loop=-1:size=1:start=0,setpts=N/(30*TB)';
  const sceneIn = o.scenes.map((s) => {
    if (isStill(s.file)) args.push('-i', s.file);
    else { if (s.start && s.start > 0) args.push('-ss', s.start.toFixed(3)); args.push('-i', s.file); }
    return idx++;
  });
  const devIn = o.scenes.map((s) => { if (!s.screenPng) return -1; args.push('-i', s.screenPng); return idx++; });
  const E = o.end.seconds; const endSrc = `color=c=0x${(/^#?([0-9a-f]{6})$/i.exec(o.end.color)?.[1] ?? '111111')}:s=${d.w}x${d.h}:r=30:d=${E + 0.5}`;
  const logoIn = o.end.logoPng ? (args.push('-i', o.end.logoPng), idx++) : -1;
  const area = deviceArea(d);
  const fit = `scale=${d.w}:${d.h}:force_original_aspect_ratio=increase,crop=${d.w}:${d.h},fps=30,setsar=1`;
  const even = (n: number) => Math.round(n / 2) * 2;
  const PW = even(d.w * PAN), PH = even(d.h * PAN);
  /** 사진 장면 움직임: 0 왼→오 · 1 오→왼 · 2 위→아래 · 3 아래→위(장면마다 번갈아) */
  const panOf = (k: number, D: number) => { const f = `min(t/${D.toFixed(3)}\\,1)`; const m = k % 4;
    return m === 0 ? `x='(iw-${d.w})*${f}':y='(ih-${d.h})/2'` : m === 1 ? `x='(iw-${d.w})*(1-${f})':y='(ih-${d.h})/2'` : m === 2 ? `x='(iw-${d.w})/2':y='(ih-${d.h})*${f}'` : `x='(iw-${d.w})/2':y='(ih-${d.h})*(1-${f})'`; };
  o.scenes.forEach((s, k) => {
    const D = durs[k].toFixed(3); const still = isStill(s.file);
    let base: string;
    if (still && s.mode === 'card') base = `[${sceneIn[k]}:v]scale=${d.w}:${d.h},setsar=1,${STILL},fps=30,trim=duration=${D},setpts=PTS-STARTPTS`; // 그래픽 카드: 그대로(움직임 없음)
    else if (still && s.mode === 'contain') { // 398차: 사진 전체를 보이고(가로 94%·세로 60% 안) 뒤는 같은 사진을 흐리게 — 흐림은 한 장에만 걸고 되풀이(프레임마다 흐리지 않음)
      const FW = even(d.w * 0.94), FH = even(d.h * 0.6), up = d.h > d.w ? Math.round(d.h * 0.05) : 0, drift = Math.round(d.h * 0.012);
      f.push(`[${sceneIn[k]}:v]split=2[ca${k}][cb${k}]`);
      f.push(`[ca${k}]scale=${d.w}:${d.h}:force_original_aspect_ratio=increase,crop=${d.w}:${d.h},gblur=sigma=30,eq=brightness=-0.12:saturation=0.9,setsar=1,${STILL},fps=30[cg${k}]`);
      f.push(`[cb${k}]scale=${FW}:${FH}:force_original_aspect_ratio=decrease,setsar=1,${STILL},fps=30[cf${k}]`);
      f.push(`[cg${k}][cf${k}]overlay=x=(W-w)/2:y='(H-h)/2-${up}+${drift}*(1-min(t/${D}\\,1))',trim=duration=${D},setpts=PTS-STARTPTS[cv${k}]`);
      base = `[cv${k}]null`;
    }
    // 398차: 사진을 옮길 때 2픽셀 단위로 끊겨 떨려 보였음(yuv420 자르기) → 4:4:4 로 바꿔 1픽셀 단위(exact)
    else if (still) base = `[${sceneIn[k]}:v]${STILL},scale=${PW}:${PH}:force_original_aspect_ratio=increase,crop=${PW}:${PH},format=yuv444p,fps=30,crop=${d.w}:${d.h}:${panOf(k, durs[k])}:exact=1,setsar=1,trim=duration=${D},setpts=PTS-STARTPTS`;
    else base = `[${sceneIn[k]}:v]${fit},tpad=stop_mode=clone:stop_duration=3,trim=duration=${D},setpts=PTS-STARTPTS`;
    if (devIn[k] < 0) { f.push(`${base},format=yuv420p,fps=30[s${k}]`); return; }
    f.push(still && s.mode === 'card' ? `${base},format=yuv420p[bg${k}]` : `${base},gblur=sigma=26,eq=brightness=-0.07:saturation=0.85,format=yuv420p[bg${k}]`);
    f.push(`[${devIn[k]}:v]${STILL},format=rgba,fade=t=in:st=0:d=0.35:alpha=1[dv${k}]`);
    // #254: 기기는 자막 위 구간(deviceArea) 가운데 — 아래에서 살짝 올라와 멈춰도 자막 윗변까지 틈이 남음
    f.push(`[bg${k}][dv${k}]overlay=x=(W-w)/2:y=${area.top}+(${area.height}-h)/2+${area.drift}*(1-min(t/0.55\\,1)):shortest=1,format=yuv420p,fps=30[s${k}]`);
  });
  f.push(logoIn >= 0 ? `${endSrc},format=yuv420p,setsar=1[eb];[${logoIn}:v]${STILL}[lg];[eb][lg]overlay=x=(W-w)/2:y=H*0.4-h/2:shortest=1,format=yuv420p,fps=30,trim=duration=${(E + 0.2).toFixed(2)}[end]`
    : `${endSrc},format=yuv420p,setsar=1,fps=30,trim=duration=${(E + 0.2).toFixed(2)}[end]`);
  // 장면 이어 붙이기(겹쳐 넘김) → 끝 화면
  const starts: number[] = [0]; let acc = durs[0]; let cur = 's0';
  for (let k = 1; k < durs.length; k++) { const off = acc - XFADE; starts.push(off); f.push(`[${cur}][s${k}]xfade=transition=fade:duration=${XFADE}:offset=${off.toFixed(3)}[x${k}]`); cur = `x${k}`; acc = off + durs[k]; }
  const endStart = acc - END_XFADE; const total = endStart + E;
  f.push(`[${cur}][end]xfade=transition=fade:duration=${END_XFADE}:offset=${endStart.toFixed(3)},trim=duration=${total.toFixed(3)}[xv]`);
  // 자막 + 끝 화면 글자(ASS)
  // 398차 #1024(로컬 11/13 '장면 전환 도중 두 장이 겹쳐 글자가 흐립니다'): 겹쳐 넘기는 구간(0.4초)에는 자막을 두지 않음 — 앞 장면 자막은 겹침이 시작되기 전에 끝나고, 다음 자막은 겹침이 끝난 뒤 시작
  const subs = o.scenes.map((s, k) => ({ start: starts[k] + (k ? XFADE : 0), end: (k < durs.length - 1 ? starts[k + 1] : endStart) - 0.04, text: s.line, big: !!s.big }));
  // 자막이 덮는 비율·자막 없는 가장 긴 구간(끝 화면 전까지) — 렌더 뒤 검사에 씀
  const shown = subs.filter((x) => x.text.trim() && x.end - x.start >= 0.4);
  let maxGap = 0, at = 0; for (const x of shown) { maxGap = Math.max(maxGap, x.start - at); at = x.end; } maxGap = Math.max(maxGap, endStart - at);
  const cover = endStart > 0 ? shown.reduce((n, x) => n + (x.end - x.start), 0) / endStart : null;
  const a = buildAss({ dim: d, font: o.font.family, subs, end: { start: endStart, end: total, headline: o.end.headline, cta: o.end.cta, logo: logoIn >= 0, color: o.end.color } });
  notes.push(...a.notes);
  await writeFile(join(o.dir, 'subs.ass'), a.ass);
  f.push(`[xv]ass=subs.ass:fontsdir=${o.font.dir}[vout]`);
  // 소리: 장면별 내레이션(장면 시작 + 0.2초) + 배경음 → 음량 정규화
  const mix: string[] = [];
  o.narration.forEach((n, k) => {
    if (!n) return; const i = idx++; args.push('-i', n.file);
    const room = Math.max(0.8, durs[k] - 0.35); let tempo = 1;
    if (n.duration > room) { tempo = Math.min(1.25, n.duration / room); if (n.duration / tempo > room + 0.3) notes.push(`장면 ${k + 1} 내레이션이 장면보다 깁니다(${n.duration.toFixed(1)}초 / ${durs[k].toFixed(1)}초) — 대사를 줄이면 좋습니다`); }
    f.push(`[${i}:a]aresample=44100,aformat=channel_layouts=stereo${tempo > 1.001 ? `,atempo=${tempo.toFixed(3)}` : ''},adelay=delays=${Math.round((starts[k] + 0.2) * 1000)}:all=1[n${k}]`); mix.push(`[n${k}]`);
  });
  if (o.bgm) {
    const i = idx++; args.push('-stream_loop', '-1', '-i', o.bgm.file);
    f.push(`[${i}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${total.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0, total - 1.6).toFixed(2)}:d=1.6,volume=${mix.length ? 0.2 : 0.7}[bgm]`); mix.push('[bgm]');
  }
  if (mix.length) f.push(`${mix.join('')}amix=inputs=${mix.length}:normalize=0:dropout_transition=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100,apad,atrim=0:${total.toFixed(3)}[aout]`);
  else { const i = idx++; args.push('-f', 'lavfi', '-i', `anullsrc=r=44100:cl=stereo`); f.push(`[${i}:a]atrim=0:${total.toFixed(3)}[aout]`); }
  await writeFile(join(o.dir, 'graph.txt'), f.join(';\n'));
  // 324차(로컬 11/02 a132740e 'Failed to load fontconfig fonts'): 합성 서버(Vercel)엔 시스템 글꼴 설정 파일이 없어 libass 가 설정을 찾다 경고·지연 — 작업 폴더에 글꼴 폴더만 가리키는 설정을 만들어 그걸 쓰게 함
  const fontsConf = join(o.dir, 'fonts.conf');
  await writeFile(fontsConf, `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig><dir>${join(o.dir, o.font.dir)}</dir><cachedir>${join(o.dir, 'fc-cache')}</cachedir></fontconfig>\n`);
  const tf = Date.now();
  const run = await ffmpegOk([...args, '-/filter_complex', 'graph.txt', '-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '30', '-g', '60',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-ac', '2', '-movflags', '+faststart', '-t', total.toFixed(3), o.out], { cwd: o.dir, timeoutMs: o.timeoutMs ?? 250_000, env: { FONTCONFIG_FILE: fontsConf, FONTCONFIG_PATH: o.dir } });
  const info = await mediaInfo(join(o.dir, o.out));
  return { file: o.out, duration: info.duration ?? total, notes, subPct: a.subPct, endPct: a.endPct, cover: cover === null ? null : Math.round(cover * 100) / 100, maxGap: Math.round(maxGap * 10) / 10, ffmpegMs: Date.now() - tf, speed: run.progress?.speed ?? null };
}
