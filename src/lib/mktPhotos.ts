import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from './db';
import { assertSpace } from './spaces';
import { isAdmin } from './access';
import { badRequest, forbidden, notFound } from './errors';
import { tenantOf, type SessionUser } from './types';

/**
 * #235 ⓒ(대표 #563 "자료실 사진을 AI가 보고 설명·태그를 단다 — 글자 든 홍보물 판정 포함. 사진 고르기와 블로그 사진 설명에 쓴다")
 * 자료실 마케팅 사진(jpg·png·webp, AI 가 만든 그림 제외)을 빠른 모델이 사진마다 한 번 보고 library_files.vision 에 둔다(1장 1원 안팎):
 *   caption(블로그 사진 아래 한 줄) · scene(장면 2~3문장) · tags · kind(실사/그래픽/화면/그림/문서) · text(글자 양) · promo(글자 든 홍보물) · seen(읽히는 글자) · people · faces · quality
 * 쓰는 곳: 시안 바탕(글자 없는 실사만 — 폴더·태그로 고른 사진에 더해) · 블로그 본문 사진 고르기(홍보물·그래픽 빼기, 설명 낱말로 글과 맞추기) · 원고 재료의 사진 목록.
 * 사람이 고친 판정이 먼저: 태그 '글자없음'(바탕으로 씀) · '글자있음'(바탕에서만 뺌 — 블로그 본문에는 씀) · '쓰지않음'(바탕·본문 모두 뺌). 이름 규칙(썸네일·카드뉴스…)은 그대로 — 둘 중 하나라도 그래픽이면 뺌.
 * 로컬 10/25 11:15: 안내판 글자가 많이 찍힌 현장 실사는 바탕에서만 빼고 블로그 본문에는 씀(본문 순위만 조금 뒤로) — 본문에서 빼는 것은 홍보물·실사가 아닌 것.
 * 171차(로컬 10/26 평가 ⓒ '다짐 스토리 표지에 누운 사람'): pose(자세)·facing(보이는 방향)·light(밝기) 칸 — 누운 사람·뒷모습·어두운 사진은 시안 바탕(표지·장)에서 뺌(photoFlags). 칸이 없는 예전 설명은 설명 문장으로 판정.
 * 언제: 마케팅 사진을 올리면 응답 뒤에 · 정기 실행마다 설명 없는 사진 6장 · 자동 제작 › 사진 AI 설명 [설명하기]. 실패는 세 번까지만 다시.
 */
const KINDS = ['photo', 'graphic', 'screen', 'illustration', 'document'] as const;
const POSES = ['none', 'standing', 'sitting', 'lying'] as const; const FACINGS = ['none', 'front', 'side', 'back'] as const; const LIGHTS = ['bright', 'normal', 'dark'] as const;
const SUBJECTS = ['clear', 'weak'] as const;
export type VisionOk = { v: 1; at: string; caption: string; scene: string; tags: string[]; kind: (typeof KINDS)[number]; text: 'none' | 'little' | 'much'; promo: boolean; seen: string; people: number; faces: boolean; quality: 'good' | 'ok' | 'poor';
  /** 315차: fv 2 = 단체 얼굴 규칙 뒤 설명(얼굴 위치 다시 읽기를 또 하지 않음) · facesBy 'people' = AI 는 얼굴 없다 했지만 사람이 여럿이라 얼굴 있음으로 봄 */
  fv?: number; facesBy?: 'people';
  /** 171차: 사람 자세·보이는 방향·사진 밝기(예전 설명에는 없음 → photoFlags 가 문장으로 판정) */
  pose?: (typeof POSES)[number]; facing?: (typeof FACINGS)[number]; light?: (typeof LIGHTS)[number];
  /** 319차: 무엇을 찍었는지 분명한가 — weak = 바닥·벽·천장 같은 빈 면이 화면 대부분(예전 설명에는 없음 → photoFlags 가 문장으로 판정) */
  subject?: (typeof SUBJECTS)[number];
  /** 282차 #818 선명도(서버 계산 — 긴 변 512px 흑백의 라플라시안 분산). 작을수록 흔들림·초점 나감 */
  sharp?: number;
  /** 286차: 64px 칸 선명도의 중앙값(가장 선명한 칸 값은 글자·모서리 한 칸만 선명해도 높게 나와 흔들린 사진을 못 거름 — 로컬 10/31 13:35 운영 분포) */
  sharpMed?: number;
  /** 286차 #818 ④ 알아볼 수 있는 얼굴 자리(사진 너비·높이에 대한 0~1 비율, 왼쪽 위 기준) — 시안·블로그에 쓸 때 모자이크 */
  faceBoxes?: FaceBox[];
  /** 12/03 대표 "다른 업체 이름이 보이지 않도록": 사진에 보이는 회사·제품·모델 이름·로고 글자(기기 본체·화면·간판·옷). 예전 설명에는 없음 → otherBrandsShown 이 읽힌 글자(seen)로 판정 */
  brands?: string[];
  /** AI 보정 사본: 보정 지시문 판(pv) — 2 = 다른 업체 이름·로고를 지우는 지시문 뒤 */
  retouched?: boolean; pv?: number;
  /** #174(데스크톱 12/03): 원본 크기(방향 맞춘 가로·세로 px, 읽지 못하면 -1)·같은 장면 지문(9×8 흑백 차이 해시 16자) — 서버 계산(AI 호출 없음) */
  w?: number; h?: number; ph?: string };
export type FaceBox = { x: number; y: number; w: number; h: number };
export type VisionErr = { v: 1; at: string; error: string; tries: number };
export const KIND_LABEL: Record<VisionOk['kind'], string> = { photo: '실사', graphic: '글자 그래픽', screen: '화면 캡처', illustration: '그림', document: '문서' };
/** 286차 #818 ④ 얼굴 자리 다듬기 — 0~1 로 자르고 너무 작은 것은 버림(12개까지) */
export function faceBoxesOf(raw: unknown): FaceBox[] {
  const c01 = (n: unknown) => Math.max(0, Math.min(1, Number(n) || 0));
  return (Array.isArray(raw) ? raw : []).map((b: any) => { const x = c01(b?.x), y = c01(b?.y); return { x, y, w: Math.min(1 - x, c01(b?.w)), h: Math.min(1 - y, c01(b?.h)) }; })
    .filter((b) => b.w >= 0.01 && b.h >= 0.01).slice(0, 12);
}
/**
 * 315차(로컬 11/01: 다짐 요가·GX 수업 사진 여러 명 얼굴이 '얼굴 없음'으로 판정돼 영상 장면에 그대로): 사람이 2명 이상이거나 단체·그룹 장면이면
 * AI 가 얼굴 없다고 해도 얼굴 있음으로 봄 — 얼굴 자리를 모르면(가릴 수 없음) 표지·장·본문·영상에서 뺌. 같은 규칙을 238 마이그레이션이 예전 설명에도 적용
 */
export const GROUP_RE = /단체|그룹|여러\s?명|회원들/;
export const groupShown = (o: { people?: number; caption?: string; scene?: string; tags?: string[] }) =>
  (o.people ?? 0) >= 2 || ((o.people ?? 0) >= 1 && GROUP_RE.test(`${o.caption ?? ''} ${o.scene ?? ''} ${(o.tags ?? []).join(' ')}`));
/** 모자이크를 할 얼굴 자리(AI 가 얼굴을 봤고 자리를 알려 준 사진만) */
export const facesToHide = (v: unknown): FaceBox[] => (visionOk(v) && v.faces && v.faceBoxes?.length ? v.faceBoxes : []);
/** 286차 #818 ④(대표 "사람 얼굴은 되도록 모자이크 필요"): 얼굴 자리를 25% 넉넉히 잡아 굵은 칸(짧은 변의 1/12 크기)으로 모자이크 — EXIF 회전을 먼저 맞춤(AI 가 본 방향) */
export async function mosaicFaces(buf: Buffer, boxes: FaceBox[]): Promise<Buffer> {
  if (!boxes.length) return buf;
  const sharp = (await import('sharp')).default;
  const base = await sharp(buf, { failOn: 'none', limitInputPixels: 80e6 }).rotate().toBuffer({ resolveWithObject: true });
  const W = base.info.width, H = base.info.height;
  const parts: { input: Buffer; left: number; top: number }[] = [];
  for (const b of boxes) {
    const pw = b.w * 0.25, ph = b.h * 0.25;
    const left = Math.max(0, Math.floor((b.x - pw) * W)), top = Math.max(0, Math.floor((b.y - ph) * H));
    const w = Math.min(W - left, Math.ceil((b.w + 2 * pw) * W)), h = Math.min(H - top, Math.ceil((b.h + 2 * ph) * H));
    if (w < 4 || h < 4) continue;
    const cell = Math.max(4, Math.round(Math.min(w, h) / 12));
    const small = await sharp(base.data).extract({ left, top, width: w, height: h }).resize(Math.max(1, Math.round(w / cell)), Math.max(1, Math.round(h / cell)), { kernel: 'cubic' }).toBuffer(); // 줄일 때는 평균(칸 색), 키울 때는 그대로(네모 칸)
    parts.push({ input: await sharp(small).resize(w, h, { kernel: 'nearest' }).toBuffer(), left, top });
  }
  return parts.length ? sharp(base.data).composite(parts).jpeg({ quality: 90 }).toBuffer() : buf;
}
/** 282차 #818(대표 10/31 "사진이 흔들리거나 초점이 안맞음에도 그대로 구현해둠"): 이 값 아래면 흔들림·초점 나감으로 보고 시안·블로그 사진에서 뺌 */
export const SHARP_MIN = Number(process.env.MKT_SHARP_MIN) || 40;
/** 286차: 중앙값 기준(운영 분포로 정함 — 대표 승인 뒤 MKT_SHARP_MED_MIN 으로 켬, 기본 꺼짐 0) */
export const SHARP_MED_MIN = Number(process.env.MKT_SHARP_MED_MIN) || 0;
/** 286차(로컬 10/31 13:35 제안): AI 사진 설명이 흔들림·흐림·초점 나감이라고 쓴 사진 — 배경만 흐린 사진·손을 흔드는 사람은 빼고 */
export function blurText(v: VisionOk): boolean {
  const t = `${v.caption} ${v.scene}`.replace(/흐릿하게 처리된 배경|흐린 배경|배경[이은]?\s*(약간\s*)?(흐릿|흐리|흐린)\S*|손을\s*흔들\S*|흔들며|흔들고\s*있/g, ' ');
  return /(사진|화면|이미지|영상)[이가은]?\s*(약간|조금|살짝|다소|전체적으로)?\s*(흔들|흐릿)/.test(t) || /흐릿하며|흐릿하게\s*찍|흔들려\s*(흐릿|초점)|초점이\s*(맞지\s*않|안\s*맞|나가|나간|흐)/.test(t);
}
/** 흔들림·초점 나감·AI 가 '화질 나쁨'으로 본 사진(AI 설명 문장 포함) */
export const blurryPhoto = (v: unknown) => visionOk(v) && (v.quality === 'poor' || blurText(v) || (typeof v.sharp === 'number' && v.sharp >= 0 && v.sharp < SHARP_MIN)
  || (SHARP_MED_MIN > 0 && typeof v.sharpMed === 'number' && v.sharpMed >= 0 && v.sharpMed < SHARP_MED_MIN));
/** 선명도 — 사진을 긴 변 512px 흑백으로 줄여 64px 칸마다 라플라시안(가로·세로 2차 차분) 분산을 재고 가장 선명한 칸의 값.
 *  (사진 전체 평균이면 하늘·벽처럼 민무늬가 넓은 선명한 사진도 낮게 나옴 — 초점이 맞은 곳이 한 군데라도 있으면 그 값) · 읽지 못하면 null(돈 드는 AI 호출 없음) */
export async function sharpnessOf(buf: Buffer): Promise<number | null> { return (await sharpnessStats(buf))?.max ?? null; }
/** 칸 선명도의 가장 큰 값(max)과 중앙값(med) — 결이 없으면(한 색 그림) null */
export async function sharpnessStats(buf: Buffer): Promise<{ max: number; med: number } | null> {
  try {
    const sharp = (await import('sharp')).default;
    const { data, info } = await sharp(buf, { failOn: 'none', limitInputPixels: 80e6 }).rotate().greyscale().resize(512, 512, { fit: 'inside', withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
    const w = info.width, h = info.height, ch = info.channels; if (w < 16 || h < 16) return null;
    const T = 64; const vals: number[] = [];
    for (let ty = 0; ty < h; ty += T) for (let tx = 0; tx < w; tx += T) {
      let n = 0, sum = 0, sq = 0;
      for (let y = Math.max(1, ty); y < Math.min(h - 1, ty + T); y++) for (let x = Math.max(1, tx); x < Math.min(w - 1, tx + T); x++) {
        const i = (y * w + x) * ch;
        const l = data[i - ch] + data[i + ch] + data[i - w * ch] + data[i + w * ch] - 4 * data[i];
        n++; sum += l; sq += l * l;
      }
      if (n >= 64) { const m = sum / n; vals.push(sq / n - m * m); }
    }
    if (!vals.length) return null;
    vals.sort((a, b) => a - b);
    const max = vals[vals.length - 1], med = vals[Math.floor(vals.length / 2)];
    if (max < 1) return null; // 한 색으로 칠한 그림처럼 결이 없으면 판단하지 않음
    const r1 = (n: number) => Math.round(n * 10) / 10;
    return { max: r1(max), med: r1(med) };
  } catch { return null; }
}
/**
 * #174(데스크톱 12/03 '시안 사진 후보에 원본 긴 변 1,600px 미만은 낮은 순위·표시, 같은 장면의 큰 원본이 있으면 그것 우선'
 *  — 예: 카카오톡으로 줄여 받은 960×1280 사진과 같은 장면의 4032×3024 원본): 원본 크기와 같은 장면 지문.
 *  지문 = 방향을 맞춰 9×8 흑백으로 줄이고 옆 칸보다 밝은지(64비트) — 크기를 줄이거나 다시 저장해도 거의 같음
 */
export const SMALL_LONG = 1600;
export async function photoPrint(buf: Buffer): Promise<{ w: number; h: number; ph: string } | null> {
  try {
    const sharp = (await import('sharp')).default;
    const md = await sharp(buf, { failOn: 'none', limitInputPixels: 80e6 }).metadata();
    let w = md.width ?? 0, h = md.height ?? 0; if ((md.orientation ?? 1) >= 5) [w, h] = [h, w];
    if (!w || !h) return null;
    const { data, info } = await sharp(buf, { failOn: 'none', limitInputPixels: 80e6 }).rotate().greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
    const ch = info.channels; let ph = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x += 4) {
      let nib = 0;
      for (let k = 0; k < 4; k++) { const i = (y * 9 + x + k) * ch; nib = (nib << 1) | (data[i] > data[i + ch] ? 1 : 0); }
      ph += nib.toString(16);
    }
    return { w, h, ph };
  } catch { return null; }
}
/** 원본 긴 변(px) — 모르면 null */
export const photoLong = (v: unknown): number | null => {
  const x = v as { w?: unknown; h?: unknown } | null;
  return x && typeof x.w === 'number' && typeof x.h === 'number' && x.w > 0 && x.h > 0 ? Math.max(x.w, x.h) : null;
};
/** 작은 원본 — 긴 변 1,600px 미만(크기를 모르면 아님) */
export const smallPhoto = (v: unknown) => { const n = photoLong(v); return n !== null && n < SMALL_LONG; };
const bits = (n: number) => { let c = 0; while (n) { c += n & 1; n >>= 1; } return c; };
/** 같은 장면 — 지문 차이 64비트 중 6 이하 + 가로세로 비율 차이 3% 안 */
export function sameScene(a: unknown, b: unknown): boolean {
  const x = a as { w?: number; h?: number; ph?: unknown } | null, y = b as { w?: number; h?: number; ph?: unknown } | null;
  if (!x || !y || typeof x.ph !== 'string' || typeof y.ph !== 'string' || x.ph.length !== 16 || y.ph.length !== 16) return false;
  if (!photoLong(x) || !photoLong(y)) return false;
  const ra = x.w! / x.h!, rb = y.w! / y.h!; if (Math.abs(ra - rb) / Math.max(ra, rb) > 0.03) return false;
  let d = 0; for (let i = 0; i < 16; i++) d += bits(parseInt(x.ph[i], 16) ^ parseInt(y.ph[i], 16));
  return d <= 6;
}
export const visionOk = (x: unknown): x is VisionOk => !!x && typeof x === 'object' && typeof (x as VisionOk).caption === 'string' && !('error' in (x as object));
const tagOn = (tags: string[] | null | undefined, t: string) => (tags ?? []).some((x) => String(x).replace(/\s+/g, '') === t);
/** 사람이 고친 판정 — 태그 '글자없음' = 바탕으로 씀 · '글자있음' = 바탕에서만 뺌(본문에는 씀) · '쓰지않음' = 바탕·본문 모두 뺌 */
export const markedNoText = (tags: string[] | null | undefined) => tagOn(tags, '글자없음');
export const markedText = (tags: string[] | null | undefined) => tagOn(tags, '글자있음');
export const markedSkip = (tags: string[] | null | undefined) => tagOn(tags, '쓰지않음');
/** #223(대표 12/04 '검수를 안 한 것 같다' — 데스크톱 C): 사람이 자료실에서 [광고에 씀]으로 고른 사진 — 태그 '광고사용'(띄어쓰기 무관 · '광고사용가능'도 같음) */
export const AD_TAG = '광고사용';
export const markedAd = (tags: string[] | null | undefined) => tagOn(tags, AD_TAG) || tagOn(tags, '광고사용가능');
/**
 * #223 F(데스크톱 12/04 운영 확인: 블로그 본문에 러닝머신 청소 7장·노란/검정 테이프·다른 회사 광고 화면 녹화): 광고에 그대로 쓰면 안 되는 장면 —
 *  사람이 [광고에 씀]으로 고르지 않았으면 시안·블로그 본문 후보에서 빼고, 승인 대기 전 사진 검사에서도 걸림
 *  · work = 작업 기록(청소·수리·점검·스위치·온도조절기 등 일하는 장면) · tape = 안전 테이프·차단선·종이 안내문·공지문 · screen = 다른 회사 이름이 보이는 화면·광고판
 */
const WORK_LOG = /청소|닦(고|는|아|기|던)|걸레|소독|방역|빗자루|청소기|수리|고치(고|는|던)|교체\s*(하|작업|중)|정비|공구|드라이버|배관|공사|작업자|작업\s*중|점검(하|중|표)|스위치|온도\s*조절기|콘센트|분전반|누수|파손|고장/;
const TAPE_NOTE = /테이프|차단\s*(선|봉|줄)|통제\s*선|출입\s*금지|사용\s*(금지|중지|불가)|공사\s*중|점검\s*중|안내\s*문|공지\s*문|안내\s*종이|종이\s*(안내|공지|문구)|\bA4\b|출력\s*(물|한\s*종이)|붙여\s*(놓|둔|진)\s*(종이|안내|공지)|부착(된|한)\s*(종이|안내|공지)/i;
const SCREEN_RE = /화면|모니터|디스플레이|\bTV\b|티비|텔레비전|스크린|광고판|전광판|사이니지|광고\s*영상/i;
type SceneRow = { title?: string | null; tags?: string[] | null; vision?: unknown };
const sceneText = (r: SceneRow) => `${r.title ?? ''} ${(r.tags ?? []).join(' ')} ${visionOk(r.vision) ? `${r.vision.caption} ${r.vision.scene} ${r.vision.tags.join(' ')}` : ''}`;
export function photoWarn(r: SceneRow, ours: string[] = []): 'work' | 'tape' | 'screen' | null {
  const s = sceneText(r);
  if (WORK_LOG.test(s)) return 'work';
  if (TAPE_NOTE.test(`${s} ${visionOk(r.vision) ? r.vision.seen ?? '' : ''}`)) return 'tape';
  if (visionOk(r.vision) && SCREEN_RE.test(`${r.vision.caption} ${r.vision.scene}`) && otherBrandsShown(r.vision, ours).length) return 'screen';
  return null;
}
export const WARN_LABEL = { work: '작업 기록 장면(청소·수리·점검)', tape: '테이프·종이 안내문', screen: '다른 회사 화면' } as const;
/** #223 B '같은 행동(청소 등) 장면은 글 전체에 1장 이하' — 사진이 보여 주는 일하는 행동 */
const ACTIONS: [string, RegExp][] = [['청소', /청소|닦(고|는|아|기|던)|걸레|소독|방역|빗자루/], ['수리', /수리|고치(고|는|던)|교체\s*(하|작업|중)|정비|공구|배관|공사/], ['점검', /점검|스위치|온도\s*조절기|콘센트|분전반|계기판/]];
export const photoAction = (r: SceneRow): string | null => { const s = sceneText(r); return ACTIONS.find(([, re]) => re.test(s))?.[0] ?? null; };
/** AI 판정 글자 든 그래픽(바탕·블로그 본문 모두 안 씀) — 홍보물·실사가 아닌 것. 글자 많은 실사(안내판이 찍힌 현장)는 바탕에서만 빠짐(visionBackdrop) */
export const visionGraphic = (v: VisionOk) => v.promo || v.kind !== 'photo';
/** AI 판정 시안 바탕 후보 — 글자 없는 실사·화질 괜찮음·얼굴을 알아볼 사람 없음(바탕은 크게 쓰여 초상권 조심) */
export const visionBackdrop = (v: VisionOk) => v.kind === 'photo' && v.text === 'none' && !v.promo && v.quality !== 'poor' && !v.faces;
/** 고르기·글 맞추기에 쓰는 설명 글 */
export const visionText = (v: unknown) => (visionOk(v) ? `${v.caption} ${v.scene} ${v.tags.join(' ')} ${v.seen}` : '');
/** 171차(로컬 10/26 평가 ⓒ): 시안 바탕(표지·장)에 안 쓸 사진 — 누운 사람·뒷모습·어두운 사진. 새 설명은 pose·facing·light 칸으로, 칸이 없는 예전 설명은 한 줄·장면·태그 문장으로 판정
 *  (어두움은 '어두운 색 옷' 같은 색 표현에 안 걸리게 조명·실내·분위기 낱말과 같이 있을 때만) */
const LYING = /누워|누운|눕는|눕고|눕기|드러누|엎드리|엎드려|엎드린|lying|lies? (down|on)/i;
const BACK = /뒷모습|뒤에서 (본|찍|촬영)|등을 (보이|돌리|지고)|뒤돌아|등 ?뒤에서|back view|from behind|seen from (the )?back/i;
// 319차(로컬 11/01 318차 확인: 다짐 4분할 한 칸이 바닥 가까이 찍은 영상 장면 — 기구 다리와 마루가 대부분이라 무엇인지 알기 어려움): 빈 면이 대부분인 장면
const PLAIN = /(바닥|마루|벽면|벽|천장|천정)[이가]\s*(화면\s*)?(의\s*)?(대부분|거의 다|거의 전부)|화면\s*(의\s*)?(대부분|거의 다|거의 전부)[이가은는을]?\s*(바닥|마루|벽|천장)|(바닥|마루|벽|천장)만\s*(보이|찍|나오|담)|(바닥|마루)\s*(가까이|가까운 곳|높이)에서\s*(찍|촬영|본|바라)|(바닥|마루|벽)을\s*(가까이|크게)\s*(찍|촬영)|(무엇|뭘|어떤 장면|어떤 공간|어디)[인을]?지?\s*(알기|알아보기|구분하기)\s*어(렵|려)|대상이\s*(분명하지|불분명|뚜렷하지)|(close-?up of|mostly) (the )?(floor|wall|ceiling)/i;
const DARK = /어두운 (실내|조명|분위기|배경|공간|방|곳|사진|화면|밤|저녁|거리|매장|복도)|(조명|빛|실내|전체|사진|분위기|화면)[이가은는]? ?(어둡|어두워|어두운|약하|약함)|어둑|컴컴|캄캄|야간|밤 ?(에|의|시간|풍경|거리|매장)|저조도|dimly|low light|dark room|at night/i;
export function photoFlags(v: unknown): { lying: boolean; back: boolean; dark: boolean; plain: boolean } {
  if (!visionOk(v)) return { lying: false, back: false, dark: false, plain: false };
  const s = `${v.caption} ${v.scene} ${v.tags.join(' ')}`;
  return { lying: v.pose ? v.pose === 'lying' : LYING.test(s), back: v.facing ? v.facing === 'back' : BACK.test(s), dark: v.light ? v.light === 'dark' : DARK.test(s),
    plain: v.subject ? v.subject === 'weak' : PLAIN.test(`${v.caption} ${v.scene}`) };
}

export const PHOTO_MIME = ['image/jpeg', 'image/png', 'image/webp'];
/**
 * 188차(대표 #685 '폴더명 말고 모든 사진·영상' · #695 '되도록 모든 화면에 실사'): 사진 후보 = 자료실 전체(공간·폴더 무관) — 예전엔 마케팅 공간만.
 * 빼는 것: AI 가 만든 그림·AI 비서 대화 첨부·매출 근거 · 기밀 파일·기밀 폴더(상위 폴더 등급 포함) · 격리 팀 구성원(대표·관리자 제외)이 올린 자료(마케팅 공간에 둔 것은 씀)
 *  · 영상 장면 사진(mktScenes)은 원본 영상이 지워졌거나 기밀·'쓰지않음'·재변환 시험 영상이면 뺌. 재변환 시험 결과(meta.retouch.runId)도 뺌(12/03). 마케팅 공간 밖 사진은 AI 설명이 '실사·홍보물 아님·얼굴 없음·화질 괜찮음'일 때만 시안·본문에 씀(outsideOk)
 * library_files 를 별칭 없이 읽는 쿼리에 그대로 넣는다(하위 쿼리가 library_files.칸 으로 바깥 줄을 봄)
 */
/** #229 o.team = 생성 참고 사진 후보(현장 사진 — 데스크톱 12/05 '현장 실사 대부분이 부서·팀 자료'): 같은 회사의 격리·보관되지 않은 부서·팀 자료도 — 그대로 시안·본문에 쓰지 않고
 *  새로 그릴 때 '어떻게 생긴 곳인지' 참고로만(얼굴은 가린 사본만 바깥으로). 기밀·격리 팀 구성원이 올린 자료·내 파일은 그대로 뺌 */
export const poolCond = (sql: ReturnType<typeof db>, tenant: string, o: { team?: boolean } = {}) => sql`library_files.tenant = ${tenant} and library_files.deleted_at is null and library_files.upload_status = 'ready'
  and (library_files.scope = 'company' ${o.team ? sql`or (library_files.scope = 'team' and exists (select 1 from teams st where st.id = library_files.team_id and st.tenant = library_files.tenant and not st.isolated and not st.archived))` : sql``})
  and coalesce(library_files.security, 'internal') <> 'confidential' and library_files.mime_type = any(${PHOTO_MIME}::text[]) and coalesce(library_files.source, '') not in ('ai', 'ai_attach', 'revenue', 'mosaic')
  and not exists (select 1 from library_folder_security fs where fs.tenant = library_files.tenant and fs.security = 'confidential' and (library_files.folder = fs.folder or left(library_files.folder, length(fs.folder) + 1) = fs.folder || '/'))
  and (library_files.space = 'marketing' or not exists (select 1 from team_members mi join teams ti on ti.id = mi.team_id join users uu on uu.id = mi.user_id
    where mi.user_id = library_files.created_by and ti.isolated and not ti.archived and ti.tenant = library_files.tenant and uu.role not in ('owner', 'admin')))
  and (coalesce(library_files.source, '') <> 'video_frame' or exists (select 1 from library_files pv where pv.id::text = library_files.meta->'video'->>'id' and pv.tenant = library_files.tenant
    and pv.deleted_at is null and coalesce(pv.security, 'internal') <> 'confidential' and not ('쓰지않음' = any(coalesce(pv.tags, '{}'))) and not coalesce(pv.meta ? 'retouch', false)))
  and (coalesce(library_files.meta->'ownerVerdict'->>'ok', '') = 'true' or (not coalesce(library_files.meta->'retouch' ? 'runId', false)
    and not (coalesce(library_files.source, '') = 'ai_retouch' and coalesce(library_files.meta->'retouch'->>'check', '') = 'fail')))
  and coalesce(library_files.meta->'ownerVerdict'->>'ok', '') <> 'false'`; // 12/03 03:50 데스크톱 3): '사진 보정 결과' 카드의 대표 판단 — 쓸 만함 = 검사 걸림·시험 칸 결과여도 후보, 안 됨 = 검사 통과여도 뺌 // 12/03 03:20 데스크톱: 검사에 걸린 보정본은 시안·블로그·원고 사진 목록 어디서도 안 씀(자료실·'사진 보정 결과'에는 '걸림'으로 남음) // 12/03 데스크톱(c1d60e88 v6 표지 = 재변환 시험 영상 장면): 재변환 시험 결과(사진·영상)와 그 영상에서 뽑은 장면은 시안 사진 후보에서 뺌
const photoCond = poolCond;
/** 얼굴이 보인다는데 얼굴 자리(faceBoxes, 빈 목록 포함)를 모르는 사진 */
const noBoxesCond = (sql: ReturnType<typeof db>) => sql`vision->>'faces' = 'true' and coalesce(jsonb_array_length(case when jsonb_typeof(vision->'faceBoxes') = 'array' then vision->'faceBoxes' end), 0) = 0`;
/** 188차: 마케팅 공간 밖 사진을 시안·블로그·원고 목록에 쓸 조건 — AI 설명이 실사·홍보물 아님·얼굴 없음·화질 괜찮음(설명 전이면 안 씀) */
export const outsideOk = (v: unknown) => visionOk(v) && v.kind === 'photo' && !v.promo && !v.faces && v.quality !== 'poor';
export const poolUsable = (r: { space?: string | null; vision?: unknown }) => r.space === 'marketing' || outsideOk(r.vision);
/** 올린 직후 설명할 사진인지(마케팅 공간 실사 형식·AI 가 만든 그림 아님) */
export const isMarketingPhoto = (f: { space?: string | null; mime_type?: string | null; source?: string | null }) => f.space === 'marketing' && PHOTO_MIME.includes(String(f.mime_type)) && f.source !== 'ai';

const SYSTEM = `회사 마케팅 자료실 사진 한 장을 보고 기록합니다. 보이는 것만 쓰고, 짐작하거나 꾸미지 않습니다. JSON 하나로만 답합니다.
- caption: 블로그 사진 아래에 그대로 쓸 한 줄 설명(15~40자). 무엇이·어디서·어떤 모습인지. 광고 문구·감탄·과장 없이
- scene: 장면 설명 2~3문장(장소·사람 수·하는 일·분위기·밝기·구도)
- tags: 짧은 낱말 3~8개(장소·물건·행동)
- kind: photo(실제로 찍은 사진) · graphic(글자·도형으로 만든 포스터·배너·카드뉴스·썸네일) · screen(휴대폰·컴퓨터 화면 캡처) · illustration(그림·AI 생성 이미지) · document(문서·표·영수증)
- text: 사진 속 글자 양 — none(없음) · little(간판·옷·기구 로고처럼 작게) · much(제목·문장·가격처럼 크거나 많음)
- promo: 글자가 든 홍보물(포스터·배너·전단·카드뉴스·썸네일·이벤트 안내)이면 true
- seen: 읽히는 글자(상호·간판·제목) 60자 안, 없으면 ""
- people: 보이는 사람 수(0~20)
- faces: 얼굴(눈·코·입)이 보이는 사람이 한 명이라도 있으면 true — 작게 보여도, 여러 명 중 뒤쪽이어도, 옆얼굴이어도 true. 뒷모습뿐이거나 얼굴이 다 가려졌을 때만 false
- face_boxes: 보이는 얼굴 전부(작은 얼굴·뒤쪽 사람 포함)마다 {x, y, w, h} — 사진 너비·높이에 대한 0~1 비율(왼쪽 위가 0,0). 머리 전체가 들어가게 넉넉히. 없으면 []
- quality: good · ok · poor(흐림·너무 어두움·심하게 기울어짐)
- pose: 사람 자세 — none(사람 없음) · standing(서 있음·걷기·운동 중) · sitting(앉음) · lying(누움·엎드림·기대 누움) — 여럿이면 가장 크게 보이는 사람
- facing: 사람이 보이는 방향 — none(사람 없음) · front(얼굴·몸 앞쪽) · side(옆) · back(뒷모습·등)
- light: 사진 밝기 — bright(밝음) · normal · dark(어두움·야간·조명 약함)
- subject: 무엇을 찍었는지 — clear(사람·기구·공간·간판·물건 같은 주된 대상이 분명함) · weak(바닥·벽·천장·문짝 같은 빈 면이 화면 대부분이거나, 너무 가까이·낮게 찍혀 무엇인지 알기 어려움)
- brands: 사진에 읽히는 회사·제품·모델 이름이나 로고 글자(기기 본체·단말기 화면·운동기구·간판·옷·포장에 적힌 것) 그대로. '출구'·'남자'·'EXIT' 같은 안내 낱말은 빼고, 없으면 []`;
const BOX = { type: 'object', additionalProperties: false, required: ['x', 'y', 'w', 'h'], properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } } };
const SCHEMA = { type: 'object', additionalProperties: false, required: ['caption', 'scene', 'tags', 'kind', 'text', 'promo', 'seen', 'people', 'faces', 'face_boxes', 'quality', 'pose', 'facing', 'light', 'subject', 'brands'], properties: {
  face_boxes: { type: 'array', items: BOX }, brands: { type: 'array', items: { type: 'string' } },
  caption: { type: 'string' }, scene: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, kind: { type: 'string', enum: [...KINDS] },
  text: { type: 'string', enum: ['none', 'little', 'much'] }, promo: { type: 'boolean' }, seen: { type: 'string' }, people: { type: 'integer' }, faces: { type: 'boolean' },
  quality: { type: 'string', enum: ['good', 'ok', 'poor'] }, pose: { type: 'string', enum: [...POSES] }, facing: { type: 'string', enum: [...FACINGS] }, light: { type: 'string', enum: [...LIGHTS] }, subject: { type: 'string', enum: [...SUBJECTS] } } };

/** AI 에 보내기 전 긴 변 1024px JPEG 로 줄임(토큰·전송량) — sharp 가 없거나 못 읽으면 3.5MB 아래 원본 */
async function shrink(buf: Buffer, mime: string): Promise<{ data: Buffer; mime: string } | null> {
  try {
    const sharp = (await import('sharp')).default;
    return { data: await sharp(buf, { failOn: 'none', limitInputPixels: 80e6 }).rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer(), mime: 'image/jpeg' };
  } catch { return buf.length <= 3_500_000 && PHOTO_MIME.includes(mime) ? { data: buf, mime } : null; }
}
const clip = (s: unknown, n: number) => [...String(s ?? '').replace(/\s+/g, ' ').trim()].slice(0, n).join('');
function normalize(j: any): Omit<VisionOk, 'v' | 'at'> {
  const pick = <T extends string>(x: unknown, ok: readonly T[], d: T) => (ok.includes(x as T) ? (x as T) : d);
  const caption = clip(j?.caption, 60); const scene = clip(j?.scene, 300); const tags = [...new Set((Array.isArray(j?.tags) ? j.tags : []).map((t: unknown) => clip(t, 20).replace(/^#/, '')).filter(Boolean))].slice(0, 8) as string[];
  const people = Math.max(0, Math.min(20, Math.round(Number(j?.people) || 0)));
  const forced = j?.faces !== true && groupShown({ people, caption, scene, tags }); // 315차: 여럿·단체 장면은 얼굴 있음으로
  const boxes = (j?.faces === true || forced) && Array.isArray(j?.face_boxes) ? faceBoxesOf(j.face_boxes) : [];
  return { caption, scene, tags,
    kind: pick(j?.kind, KINDS, 'photo'), text: pick(j?.text, ['none', 'little', 'much'] as const, 'little'), promo: j?.promo === true, seen: clip(j?.seen, 60),
    people, faces: j?.faces === true || forced, quality: pick(j?.quality, ['good', 'ok', 'poor'] as const, 'ok'), fv: 2, ...(forced ? { facesBy: 'people' as const } : {}),
    ...(boxes.length || j?.faces === true && Array.isArray(j?.face_boxes) ? { faceBoxes: boxes } : {}),
    // 171차: 자세·방향·밝기 — 답에 없으면(예전 가짜 답·옛 모델) 칸을 비워 두고 문장으로 판정
    ...(POSES.includes(j?.pose) ? { pose: j.pose as VisionOk['pose'] } : {}), ...(FACINGS.includes(j?.facing) ? { facing: j.facing as VisionOk['facing'] } : {}), ...(LIGHTS.includes(j?.light) ? { light: j.light as VisionOk['light'] } : {}),
    ...(SUBJECTS.includes(j?.subject) ? { subject: j.subject as VisionOk['subject'] } : {}),
    ...(Array.isArray(j?.brands) ? { brands: [...new Set(j.brands.map((t: unknown) => clip(t, 30)).filter(Boolean))].slice(0, 8) as string[] } : {}) };
}
/**
 * 12/03 대표(데스크톱 검수 — 하이링크 카드 단말기 화면·본체의 다른 업체 표기): 사진에 보이는 '우리 브랜드가 아닌' 회사·제품 이름.
 *  새 설명 = AI 가 적은 brands 칸 · 예전 설명(칸 없음) = 읽힌 글자(seen)에서 영문 상표 꼴(대문자 둘 이상·하이픈·숫자 섞임) 낱말만 — '출구·EXIT·GYM' 같은 안내 낱말은 뺌.
 *  ours = 이 회사 브랜드 이름·다른 표기(하이링크·HI-LINK·다짐·워크인·바디랩 등) — 그 표기는 그대로 둠. AI 보정 사본(pv 2 이상)은 다시 본 설명을 믿음
 */
const SIGN_WORDS = new Set(['EXIT', 'PUSH', 'PULL', 'OPEN', 'CLOSE', 'CLOSED', 'IN', 'OUT', 'WC', 'GX', 'PT', 'QR', 'ID', 'GYM', 'SPA', 'NO', 'ON', 'OFF', 'OK', 'STOP', 'STAFF', 'ONLY', 'MEN', 'WOMEN', 'LADIES', 'TOILET', 'WIFI', 'WI-FI', 'LED', 'CCTV', 'EV', 'FAQ', 'VIP', 'TV', 'PC', 'USB', 'AI', 'SMART', 'FACE', 'CARD', 'PASS', 'ENTRANCE', 'WELCOME', 'FITNESS', 'HEALTH', 'SAUNA', 'GOLF', 'YOGA', 'PILATES', 'CAFE', 'LOUNGE', 'LIBRARY', 'KIDS', 'ZONE', 'AREA', 'FLOOR', 'B1', 'B2', '1F', '2F', '3F']);
const norm = (s: string) => s.toLowerCase().replace(/[\s\-_.·]+/g, '');
export function otherBrandsShown(v: unknown, ours: string[]): string[] {
  if (!visionOk(v)) return [];
  const mine = ours.map(norm).filter((x) => x.length >= 2);
  const isOurs = (x: string) => { const n = norm(x); return !n || mine.some((m) => n.includes(m) || m.includes(n)); };
  if (Array.isArray(v.brands)) return v.brands.filter((b) => !isOurs(b) && !SIGN_WORDS.has(b.trim().toUpperCase()));
  if (v.retouched && (v.pv ?? 1) >= 2) return [];
  const toks = (v.seen ?? '').match(/[A-Za-z][A-Za-z0-9]*(?:[-.][A-Za-z0-9]+)*/g) ?? [];
  return [...new Set(toks.filter((t) => t.length >= 3 && !SIGN_WORDS.has(t.toUpperCase()) && !isOurs(t)
    && (/[A-Z].*[A-Z]/.test(t) || /[-.]/.test(t) || (/\d/.test(t) && /[A-Za-z]/.test(t)))))].slice(0, 8);
}

/** 크레딧·요청 몰림·서버 불안정 = 사진 탓이 아님(다음에 다시) — 그 밖(형식 오류 등)은 사진에 실패로 남김 */
const transient = (e: any) => e?.code === 'ai_credit' || e?.status === 429 || /불안정/.test(String(e?.message ?? ''));

/** 사진 한 장 설명 — 결과를 저장하고 돌려줌(AI 꺼짐·대상 아님 = null). 설명이 비어 있던 자료는 한 줄 설명을 자료실 설명으로도 */
export async function describePhoto(tenant: string, id: string, actorId: string | null = null): Promise<VisionOk | VisionErr | null> {
  const P = await import('./ai/provider');
  if (!P.aiEnabled()) return null;
  const sql = db();
  const [f] = await sql<{ id: string; storage_key: string | null; mime_type: string; title: string; file_name: string; vision: any; created_by: string | null; source: string | null; meta: any }[]>`select id, storage_key, mime_type, coalesce(nullif(title, ''), file_name) as title, file_name, vision, created_by, source, meta
    from library_files where id = ${id} and ${photoCond(sql, tenant)}`;
  if (!f?.storage_key) return null;
  const tries = (f.vision && 'error' in f.vision ? Number(f.vision.tries) || 1 : 0) + 1;
  const fail = async (error: string) => { const v: VisionErr = { v: 1, at: new Date().toISOString(), error: clip(error, 200), tries }; await sql`update library_files set vision = ${sql.json(v as never)} where id = ${id}`; return v; };
  let img: { data: Buffer; mime: string } | null; let raw: Buffer;
  try { raw = await (await import('./storage')).getObject(f.storage_key); img = await shrink(raw, f.mime_type); } catch (e: any) { return fail(`사진 읽기 실패: ${e?.message ?? e}`); }
  if (!img) return fail('사진이 너무 크거나 읽을 수 없는 형식입니다');
  const st = await sharpnessStats(img.data); // 282차 #818 — AI 호출 없이 서버에서
  const pr = await photoPrint(raw); // #174 원본 크기·같은 장면 지문(줄이기 전 원본으로)
  const p = P.anthropicProvider({ tier: 'fast' });
  let r: Awaited<ReturnType<typeof p.chat>>;
  try {
    r = await p.chat({ system: SYSTEM, tools: [], format: SCHEMA, messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: img.mime as 'image/jpeg', data: img.data.toString('base64') } }, { type: 'text', text: `파일 이름: ${f.title}` }] }] });
  } catch (e: any) { if (transient(e)) throw e; return fail(`AI 설명 실패: ${e?.message ?? e}`); }
  await sql`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
    values (${tenant}, ${actorId ?? f.created_by}, ${randomUUID()}, ${p.name}, ${r.model ?? p.model}, ${r.usage.input_tokens}, ${r.usage.output_tokens}, ${r.usage.cache_read_input_tokens ?? 0}, ${r.usage.cache_creation_input_tokens ?? 0},
      ${P.costUsd(r.model ?? p.model, r.usage)}, 'marketing_vision')`;
  let j: any;
  try { j = JSON.parse((r.content as any[]).filter((b) => b.type === 'text').map((b) => b.text).join('')); } catch { return fail('AI 답을 읽지 못했습니다'); }
  const v: VisionOk = { v: 1, at: new Date().toISOString(), ...normalize(j), sharp: st?.max ?? -1, sharpMed: st?.med ?? -1, w: pr?.w ?? -1, h: pr?.h ?? -1, ...(pr ? { ph: pr.ph } : {}) }; // -1 = 쟀지만 판단 못함(한 색 그림 등)
  if (!v.caption) return fail('AI 가 설명을 비워 답했습니다');
  await sql`update library_files set vision = ${sql.json(v as never)}, description = coalesce(nullif(description, ''), ${v.caption}) where id = ${id}`;
  // 188차(#619 '영상 = 화면 설명으로 분류'): 영상 장면 사진이면 설명이 비어 있던 원본 영상에 '영상 장면: …' 한 줄(자료실 검색·정리에 씀)
  const vid = f.source === 'video_frame' ? String(f.meta?.video?.id ?? '') : '';
  if (/^[0-9a-f-]{36}$/i.test(vid)) await sql`update library_files set description = coalesce(nullif(description, ''), ${`영상 장면: ${v.caption}`}) where id = ${vid} and tenant = ${tenant}`;
  return v;
}

/** 282차 #818: 설명은 있는데 선명도가 없는 사진(282차 전에 설명한 것) — 서버 계산만(AI 호출 없음), 한 번에 30장. 못 읽은 사진은 -1(다시 안 봄)
 *  #174: 원본 크기·같은 장면 지문이 없는 사진도(선명도가 이미 있으면 크기·지문만) */
export async function sharpBatch(tenant: string, limit = 30, budgetMs = 20e3) {
  const sql = db(); const t0 = Date.now(); let done = 0, blurry = 0;
  const rows = await sql<{ id: string; storage_key: string; has: boolean }[]>`select id, storage_key, vision ? 'sharpMed' as has from library_files where ${photoCond(sql, tenant)} and storage_key is not null
    and vision ? 'caption' and (not (vision ? 'sharpMed') or not (vision ? 'w')) order by created_at desc limit ${limit}`;
  for (const r of rows) {
    if (Date.now() - t0 > budgetMs) break;
    let st: { max: number; med: number } | null = null; let pr: Awaited<ReturnType<typeof photoPrint>> = null;
    try { const buf = await (await import('./storage')).getObject(r.storage_key); if (!r.has) st = await sharpnessStats(buf); pr = await photoPrint(buf); } catch { st = null; }
    await sql`update library_files set vision = vision || ${sql.json({ ...(r.has ? {} : { sharp: st?.max ?? -1, sharpMed: st?.med ?? -1 }), w: pr?.w ?? -1, h: pr?.h ?? -1, ...(pr ? { ph: pr.ph } : {}) } as never)}::jsonb where id = ${r.id}`;
    done++; if (!r.has && st && st.max < SHARP_MIN) blurry++;
  }
  return { done, blurry, left: Math.max(0, rows.length - done) };
}

/** 정기 실행: 선명도가 비어 있는 사진이 있는 회사마다(한 번에 3곳) sharpBatch */
export async function sharpTick() {
  // #174: 사진 후보가 아닌 파일(모자이크 사본 등)에 크기가 비어 있어도 한 회사만 계속 뽑히지 않게 — 사진 형식만 · 뽑는 차례는 무작위
  const ts = await db()<{ tenant: string }[]>`select tenant from (select distinct tenant from library_files where deleted_at is null and upload_status = 'ready' and storage_key is not null
    and mime_type = any(${PHOTO_MIME}::text[]) and vision ? 'caption' and (not (vision ? 'sharpMed') or not (vision ? 'w'))) t order by random() limit 3`;
  const out = []; for (const t of ts) out.push({ tenant: t.tenant, ...(await sharpBatch(t.tenant, 30, 15e3)) });
  return out;
}

/** 설명 없는 사진(실패는 1시간 뒤·세 번까지) 묶음 — 회사마다 한 번에 하나. ids = 이 사진들만(다시 설명 포함) */
export async function describeBatch(tenant: string, o: { limit?: number; budgetMs?: number; ids?: string[]; actorId?: string | null } = {}) {
  const P = await import('./ai/provider');
  if (!P.aiEnabled()) return { done: 0, failed: 0, left: 0, stopped: 'AI 가 꺼져 있습니다' };
  const L = await import('./later'); const sql = db();
  const r = await L.withLock(`mktVision:${tenant}`, async () => {
    const t0 = Date.now(); const budget = o.budgetMs ?? 25e3;
    const rows = o.ids?.length ? await sql<{ id: string }[]>`select id from library_files where id = any(${o.ids}::uuid[]) and ${photoCond(sql, tenant)} order by created_at desc limit ${o.limit ?? 20}`
      : await sql<{ id: string }[]>`select id from library_files where ${photoCond(sql, tenant)}
          and (vision is null or (vision ? 'error' and coalesce((vision->>'tries')::int, 1) < 3 and (vision->>'at')::timestamptz < now() - interval '1 hour'))
        order by (space = 'marketing') desc, created_at desc limit ${o.limit ?? 6}`; // 188차: 자료실 전체 — 마케팅 공간(영상 장면 포함) 먼저
    let done = 0; let failed = 0; let stopped: string | null = null;
    if (rows.length) {
      try { await (await import('./mktAuto')).assertMktAi(tenant); } catch (e: any) { stopped = String(e?.message ?? e); }
      for (const x of stopped ? [] : rows) {
        if ((done || failed) && Date.now() - t0 > budget) break;
        try { const v = await describePhoto(tenant, x.id, o.actorId ?? null); if (v && 'error' in v) failed++; else if (v) done++; } catch (e: any) { stopped = String(e?.message ?? e); break; }
      }
    }
    const [{ left }] = await sql<{ left: number }[]>`select count(*)::int as left from library_files where ${photoCond(sql, tenant)} and (vision is null or (vision ? 'error' and coalesce((vision->>'tries')::int, 1) < 3))`;
    return { done, failed, left, stopped };
  });
  return L.isBusy(r) ? { done: 0, failed: 0, left: 0, stopped: '다른 설명 작업이 돌고 있습니다 — 잠시 뒤 다시', busy: true } : r;
}

type PhotoRow = { id: string; title: string; file_name: string; folder: string; tags: string[]; description: string | null; vision: any; created_at: Date; space: string; source: string | null; regen?: any };
/** 원고 재료의 사진 목록 — 글자 든 그래픽·다른 브랜드 사진은 빼고 이 브랜드 사진 먼저. AI 설명(없으면 자료실 설명) */
export async function photoLines(tenant: string, brand: string, others: string[], n = 8, rule?: import('./mktAutoVisual').PhotoRule) {
  if (rule?.src === 'screen') return []; // 288차: '앱 화면 캡처만' 브랜드는 실사 목록을 원고에 안 줌
  const sql = db(); const V = await import('./mktAutoVisual');
  const rows = await sql<PhotoRow[]>`select id, coalesce(nullif(title, ''), file_name) as title, file_name, folder, tags, description, vision, created_at, space, source from library_files where ${photoCond(sql, tenant)}
    order by (space = 'marketing') desc, created_at desc limit 120`;
  const hay = (r: PhotoRow) => `${r.title} ${r.folder} ${(r.tags ?? []).join(' ')} ${r.description ?? ''} ${visionText(r.vision)}`.toLowerCase();
  const own = rule?.own.length ? rule.own : brand ? [brand] : [];
  const mine = (r: PhotoRow) => own.some((x) => hay(r).includes(x.toLowerCase()));
  const pick = rows.filter((r) => poolUsable(r) && V.bodyOk(r) && !others.some((o) => !!o && hay(r).includes(o.toLowerCase())) && (!rule?.strict || mine(r)) && (rule?.src !== 'scenes' || V.sceneOk(r) || markedAd(r.tags))) // #224 ①: 사람이 고른 사진은 '장면만' 규칙 예외
    .map((r, k) => ({ r, k })).sort((a, b) => Number(mine(b.r)) - Number(mine(a.r)) || a.k - b.k).slice(0, n);
  return pick.map(({ r }) => `- ${r.title}: ${visionOk(r.vision) ? `${r.vision.caption}${r.vision.scene ? ` — ${clip(r.vision.scene.split(/(?<=[.!?])\s/)[0], 80)}` : ''}` : clip(r.description, 120) || '(설명 없음)'}`);
}

/** 사진 한 장 원가(원) 어림 — 빠른 모델·입력 1,700·출력 250 토큰 */
async function perPhotoKrw() {
  const P = await import('./ai/provider');
  return Math.round(P.costUsd(P.modelFor('fast'), { input_tokens: 1700, output_tokens: 250 }) * P.usdKrw() * 10) / 10;
}
export type PhotoItem = { id: string; title: string; folder: string; tags: string[]; vision: VisionOk | VisionErr | null; mark: 'none' | 'has' | 'skip' | null; cover: boolean; body: boolean; at: string;
  /** 188차: 공간(마케팅 밖이면 '업무'·'영업' 표시 — AI 설명이 실사·얼굴 없음일 때만 씀) · 영상 장면 사진 */
  space: string; scene: boolean;
  /** 189차: AI 생성(실사 참고) 사진 · [AI로 다시 만들기] 상태(생성 중·완료 → 새 사진 id·실패) */
  gen: boolean; regen: { status: string; fileId: string | null } | null;
  /** #223: 사람이 [광고에 씀]으로 고른 사진 · 광고에 그대로 쓰면 안 되는 장면(고르지 않았으면 시안에 안 씀) */
  ad: boolean; warn: keyof typeof WARN_LABEL | null;
  /** #224 ①: 사진에 이름이 든 브랜드 · 브랜드 이름 규칙 때문에 시안에 안 쓰이는 사진(이름 없음) */
  brands: string[]; noBrand: boolean };
/** 자동 제작 › 사진 AI 설명: 숫자(전체·설명·아직·실패·바탕 가능·그래픽) + 최근 60장(설명·판정·쓰임) */
export const photosQuery = z.object({ q: z.string().trim().max(60).optional(), folder: z.string().max(200).optional(), only: z.enum(['ad', 'notad', 'cover', 'warn', 'gen', 'scene', 'pending', 'nobrand']).optional(),
  offset: z.coerce.number().int().min(0).max(100000).optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
/** #224 ③(데스크톱 12/05 '최근 60장만 · 광고에 씀 수가 최근 600장만'): 검색·폴더·거르기·쪽 넘기기 — 숫자는 상한 없이 전체 */
export async function photosView(u: SessionUser, f: z.infer<typeof photosQuery> = {}) {
  await assertSpace(u, 'marketing');
  const sql = db(); const t = tenantOf(u); const V = await import('./mktAutoVisual');
  const rows = await sql<PhotoRow[]>`select id, coalesce(nullif(title, ''), file_name) as title, file_name, folder, tags, description, vision, created_at, space, source, meta->'regen' as regen from library_files where ${photoCond(sql, t)} order by created_at desc limit 20000`; // #224 ③: 600장 상한 없앰(숫자·거르기가 전체 기준)
  const items: PhotoItem[] = rows.map((r) => ({ id: r.id, title: r.title, folder: r.folder, tags: r.tags ?? [], vision: r.vision ?? null, mark: markedSkip(r.tags) ? 'skip' : markedNoText(r.tags) ? 'none' : markedText(r.tags) ? 'has' : null,
    cover: poolUsable(r) && V.backdropOk(r), body: poolUsable(r) && V.bodyOk(r), at: new Date(r.created_at).toISOString(), space: r.space, scene: r.source === 'video_frame',
    gen: r.source === 'ai_ref', regen: r.regen?.status ? { status: String(r.regen.status), fileId: r.regen.fileId ?? null } : null, ad: markedAd(r.tags), warn: photoWarn(r), brands: [], noBrand: false }));
  const n = (f: (x: PhotoItem) => boolean) => items.filter(f).length;
  const P = await import('./ai/provider');
  const regen = isAdmin(u) ? await (await import('./mktPhotoGen')).regenInfo().catch(() => null) : null; // 189차 [AI로 다시 만들기] 준비됨·장당 크레딧
  // 287차(로컬 10/31 13:45·13:55: 목록이 600장에서 잘려 전체 수·얼굴 사진 수를 짐작함): 상한 없이 센 숫자 — noBoxes = 얼굴이 보인다고 설명됐지만 얼굴 자리를 모르는(286차 전) 사진
  // 315차: noBoxes = 다시 읽을 수 있는 사진(새 규칙 전 설명) · stuck = 새 규칙으로 다시 읽어도 얼굴 자리를 모르는 사진(시안·영상에서 뺌)
  const [all] = await sql<{ total: number; described: number; faces: number; noBoxes: number; stuck: number }[]>`select count(*)::int as total, count(*) filter (where vision ? 'caption')::int as described,
    count(*) filter (where vision->>'faces' = 'true')::int as faces, count(*) filter (where ${noBoxesCond(sql)} and coalesce(vision->>'fv', '1') <> '2')::int as "noBoxes",
    count(*) filter (where ${noBoxesCond(sql)} and vision->>'fv' = '2')::int as stuck from library_files where ${photoCond(sql, t)}`;
  // 288차 #814-2: 브랜드마다 시안에 쓸 수 있는 사진 수(브랜드 키트 '시안 사진' 규칙 그대로) — 이름 없는 사진은 브랜드가 둘 이상이면 안 쓰므로 어느 브랜드에도 안 걸린 사진 수도
  const bc = await brandPhotoCounts(t);
  const brands = bc ? { list: bc.list, unnamed: bc.unnamed, strict: bc.strict } : null;
  // #224 ①: 사진마다 걸린 브랜드 — 브랜드 이름 규칙(strict)이 켜진 회사는 이름 없는 고른 사진이 시안에 안 쓰임 → 화면에 표시하고 [브랜드로 지정]
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const x of items) { const r = byId.get(x.id)!; x.brands = (bc?.owns ?? []).filter((b) => b.own.some((n) => V.photoHas(r, n))).map((b) => b.name); x.noBrand = !!bc?.strict && bc.owns.length > 1 && !x.brands.length && !x.scene && !x.gen; }
  const q = (f.q ?? '').toLowerCase();
  const pick = items.filter((x) => (!f.folder || x.folder === f.folder || x.folder.startsWith(`${f.folder}/`))
    && (!q || `${x.title} ${x.folder} ${x.tags.join(' ')} ${visionOk(x.vision) ? `${x.vision.caption} ${x.vision.scene ?? ''}` : ''}`.toLowerCase().includes(q))
    && (!f.only || (f.only === 'ad' ? x.ad : f.only === 'notad' ? !x.ad : f.only === 'cover' ? x.cover : f.only === 'warn' ? !!x.warn && !x.ad : f.only === 'gen' ? x.gen : f.only === 'scene' ? x.scene : f.only === 'pending' ? !x.vision : x.noBrand && x.ad)));
  const folderN = new Map<string, number>(); for (const x of items) folderN.set(x.folder, (folderN.get(x.folder) ?? 0) + 1);
  const folders = [...folderN].map(([folder, n]) => ({ folder, n })).sort((a, b) => b.n - a.n || a.folder.localeCompare(b.folder, 'ko')).slice(0, 200);
  const offset = f.offset ?? 0; const limit = f.limit ?? 60;
  return { all, brands, total: items.length, shown: pick.length, offset, limit, folders, brandList: (bc?.owns ?? []).map((b) => ({ id: b.id, name: b.name })), described: n((x) => visionOk(x.vision)), pending: n((x) => !x.vision), failed: n((x) => !!x.vision && 'error' in x.vision),
    cover: n((x) => x.cover), graphic: n((x) => !x.body), outside: n((x) => x.space !== 'marketing'), scenes: n((x) => x.scene), ad: n((x) => x.ad), warned: n((x) => !!x.warn && !x.ad),
    videos: await (await import('./mktScenes')).scenesView(t), ai: P.aiEnabled(), perPhotoKrw: await perPhotoKrw(), canEdit: isAdmin(u), regen, gens: n((x) => x.gen), noBrand: n((x) => x.noBrand && x.ad), items: pick.slice(offset, offset + limit) };
}

/** 288차: 브랜드별 쓸 수 있는 사진 — 실사(블로그 본문 규칙)·시안 바탕(표지 규칙)·앱 화면 캡처, 그리고 어느 브랜드 이름도 없는 실사 수(전체 사진, 600장 상한 없음) */
async function brandPhotoCounts(t: string) {
  const sql = db(); const V = await import('./mktAutoVisual');
  const bs = await sql<{ id: string; name: string }[]>`select id, name from mkt_brands where tenant = ${t} order by created_at`;
  if (!bs.length) return null;
  const rows = await sql<(PhotoRow & { parent: string | null })[]>`select id, coalesce(nullif(title, ''), file_name) as title, file_name, folder, tags, description, vision, created_at, space, source,
      case when source = 'video_frame' then (select concat_ws(' ', coalesce(nullif(pv.title, ''), pv.file_name), pv.folder, array_to_string(pv.tags, ' ')) from library_files pv where pv.id::text = library_files.meta->'video'->>'id' and pv.tenant = library_files.tenant) end as parent
    from library_files where ${photoCond(sql, t)}`;
  const real = rows.filter((r) => poolUsable(r) && V.bodyOk(r) && !markedSkip(r.tags));
  const list = []; const owns: { id: string; name: string; own: string[] }[] = [];
  const any = new Set<string>();
  for (const b of bs) {
    const rule = await V.photoRule(t, b.id);
    const own = rule.own.length ? rule.own : [b.name];
    owns.push({ id: b.id, name: b.name.replace(/^\s*\[시험\]\s*/, ''), own });
    const mine = (r: (typeof rows)[number]) => own.some((n) => V.photoHas(r, n));
    for (const r of rows) if (mine(r)) any.add(r.id);
    list.push({ id: b.id, name: b.name.replace(/^\s*\[시험\]\s*/, ''), src: rule.src, strict: rule.strict,
      photos: rule.src === 'screen' ? 0 : real.filter((r) => mine(r) && (rule.src !== 'scenes' || V.sceneOk(r) || markedAd(r.tags))).length, cover: rule.src === 'screen' ? 0 : real.filter((r) => mine(r) && V.backdropOk(r) && (rule.src !== 'scenes' || V.sceneOk(r) || markedAd(r.tags))).length, // #224 ①: 고른 사진은 '장면만' 예외
      captures: rows.filter((r) => V.isCapture(r) && !markedSkip(r.tags) && mine(r)).length });
  }
  return { list, unnamed: real.filter((r) => !any.has(r.id)).length, strict: list.some((b) => b.strict), owns };
}

/**
 * 290차(로컬 10/31 14:50: '바디랩 쓸 사진 0장 · 이름 없는 실사 166장 — 바디랩일 가능성이 높은 사진 후보를 뽑아 사람이 확인 뒤 한 번에 지정, 자동 지정은 하지 말 것'):
 * 어느 브랜드 이름도 없는 실사 + 추천 브랜드와 까닭(AI 호출 없음 — 같이 올린 사진·같은 카톡 묶음 파일·같은 폴더·브랜드 키트 소개 낱말). 지정은 사람이 [브랜드로 지정]을 눌러야만
 */
const STAMP = /(\d{8})_?(\d{4})/; // KakaoTalk_20261015_2105088… = 같은 날 같은 분대 묶음
export async function unnamedPhotos(u: SessionUser, q: { offset?: number; limit?: number } = {}) {
  await assertSpace(u, 'marketing');
  const sql = db(); const t = tenantOf(u); const V = await import('./mktAutoVisual');
  const bs = await sql<{ id: string; name: string; intro: string | null; products: string | null }[]>`select id, name, intro, products from mkt_brands where tenant = ${t} and name not like '[시험]%' order by created_at`;
  const rows = await sql<(PhotoRow & { parent: string | null; created_by: string | null })[]>`select id, coalesce(nullif(title, ''), file_name) as title, file_name, folder, tags, description, vision, created_at, space, source, created_by,
      case when source = 'video_frame' then (select concat_ws(' ', coalesce(nullif(pv.title, ''), pv.file_name), pv.folder, array_to_string(pv.tags, ' ')) from library_files pv where pv.id::text = library_files.meta->'video'->>'id' and pv.tenant = library_files.tenant) end as parent
    from library_files where ${photoCond(sql, t)} order by created_at desc`;
  const real = rows.filter((r) => poolUsable(r) && V.bodyOk(r) && !markedSkip(r.tags));
  const rules = await Promise.all(bs.map(async (b) => { const r = await V.photoRule(t, b.id); return { b, own: r.own, screen: r.src === 'screen', scenes: r.src === 'scenes' }; }));
  const scenesOnly = new Set(rules.filter((x) => x.scenes).map((x) => x.b.id)); // 293차 #834: '앱 화면 + 허용 장면' 브랜드(하이링크)는 출입·업무 장면 실사만 추천
  const screenOnly = new Set(rules.filter((x) => x.screen).map((x) => x.b.id)); // 291차(로컬 15:05): '앱 화면 캡처만' 브랜드(워크인)는 실사를 지정해도 안 쓰므로 실사 추천에서 뺌
  const owner = (r: (typeof rows)[number]) => rules.filter((x) => (x.own.length ? x.own : [x.b.name]).some((n) => V.photoHas(r, n))).map((x) => x.b.id);
  const named = new Map<string, string[]>(); for (const r of real) named.set(r.id, owner(r));
  const unnamed = real.filter((r) => !named.get(r.id)!.length);
  const kw = new Map(bs.map((b) => [b.id, [...new Set((`${b.intro ?? ''} ${b.products ?? ''}`.match(/[\p{L}\p{N}]{2,}/gu) ?? []).map((w) => w.toLowerCase()))].filter((w) => w.length >= 2 && !/^(그리고|있는|위한|합니다|입니다|우리|고객|서비스|운영|관리)$/.test(w))]));
  const nameOf = new Map(bs.map((b) => [b.id, b.name]));
  const suggest = (r: (typeof rows)[number]) => {
    const score = new Map<string, { n: number; why: string[] }>();
    const add = (id: string, n: number, why: string) => { if (screenOnly.has(id) || (scenesOnly.has(id) && !V.sceneOk(r))) return; const x = score.get(id) ?? { n: 0, why: [] }; x.n += n; x.why.push(why); score.set(id, x); };
    const at = new Date(r.created_at).getTime(); const st = r.file_name.match(STAMP)?.slice(1).join('_');
    const tally = (f: (o: (typeof rows)[number]) => boolean) => { const m = new Map<string, number>(); for (const o of real) if (o.id !== r.id && f(o)) for (const b of named.get(o.id) ?? []) m.set(b, (m.get(b) ?? 0) + 1); return m; };
    for (const [b, n] of tally((o) => !!r.created_by && o.created_by === r.created_by && Math.abs(new Date(o.created_at).getTime() - at) <= 15 * 60e3)) add(b, 3, `같이 올린 사진 ${n}장이 ${nameOf.get(b)}`);
    if (st) for (const [b, n] of tally((o) => o.file_name.match(STAMP)?.slice(1).join('_') === st)) add(b, 3, `같은 묶음 파일(${st}) ${n}장이 ${nameOf.get(b)}`);
    if (r.folder && !/^마케팅(\/사진)?$/.test(r.folder)) for (const [b, n] of tally((o) => o.folder === r.folder)) add(b, 2, `같은 폴더(${r.folder})에 ${nameOf.get(b)} 사진 ${n}장`);
    const text = `${r.title} ${(r.tags ?? []).join(' ')} ${r.description ?? ''} ${visionText(r.vision)}`.toLowerCase();
    for (const b of bs) { const hit = (kw.get(b.id) ?? []).filter((w) => text.includes(w)).slice(0, 3); if (hit.length) add(b.id, hit.length, `설명에 브랜드 소개 낱말 ${hit.map((w) => `'${w}'`).join('·')}`); }
    const top = [...score.entries()].sort((a, b) => b[1].n - a[1].n);
    if (!top.length || top[0][1].n < 2 || (top[1] && top[1][1].n === top[0][1].n)) return null; // 근거가 약하거나 두 브랜드가 같으면 추천 안 함
    return { brandId: top[0][0], name: nameOf.get(top[0][0]) ?? '', score: top[0][1].n, why: top[0][1].why.slice(0, 3) };
  };
  const items = unnamed.map((r) => ({ id: r.id, title: r.title, folder: r.folder, at: new Date(r.created_at).toISOString(), space: r.space, caption: visionOk(r.vision) ? r.vision.caption : r.description ?? '', suggest: suggest(r) }))
    .sort((a, b) => (b.suggest?.score ?? 0) - (a.suggest?.score ?? 0) || b.at.localeCompare(a.at));
  const off = Math.max(0, q.offset ?? 0); const lim = Math.min(Math.max(1, q.limit ?? 48), 120);
  const bySuggest = Object.fromEntries(bs.map((b) => [b.id, items.filter((x) => x.suggest?.brandId === b.id).length]));
  return { brands: bs.map((b) => ({ id: b.id, name: b.name, suggested: bySuggest[b.id] ?? 0 })), total: items.length, offset: off, items: items.slice(off, off + lim), canEdit: isAdmin(u) };
}
export const assignInput = z.object({ ids: z.array(z.string().uuid()).min(1).max(200), brandId: z.string().uuid().optional(), skip: z.boolean().optional() });
/** 290차 [브랜드로 지정]·[쓰지 않음]: 고른 사진에 브랜드 이름 태그(또는 '쓰지않음') — 관리자만 · 폴더는 그대로(시안 바탕 폴더 규칙이 깨지지 않게) · 감사 기록 */
export async function assignPhotos(u: SessionUser, i: z.infer<typeof assignInput>) {
  await assertSpace(u, 'marketing');
  if (!isAdmin(u)) throw forbidden('사진 브랜드 지정은 관리자만 할 수 있습니다');
  const sql = db(); const t = tenantOf(u);
  let tag = '쓰지않음';
  if (!i.skip) {
    const [b] = i.brandId ? await sql<{ name: string }[]>`select name from mkt_brands where id = ${i.brandId} and tenant = ${t}` : [];
    if (!b) throw notFound('브랜드를 찾을 수 없습니다');
    tag = b.name.replace(/^\s*\[시험\]\s*/, '').trim();
  }
  // 293차(로컬 16:20): 브랜드로 지정하면 다른 브랜드 이름 태그는 뺌(워크인 태그가 남아 하이링크·워크인 양쪽으로 세지던 것)
  const others = i.skip ? [] : (await sql<{ name: string }[]>`select name from mkt_brands where tenant = ${t}`).map((b) => b.name.replace(/^\s*\[시험\]\s*/, '').trim()).filter((n) => n && n !== tag);
  const rows = await sql<{ id: string }[]>`update library_files set tags = array_append(array(select x from unnest(coalesce(tags, '{}')) x where not (x = any(${others}::text[])) and x <> ${tag}), ${tag}::text), updated_at = now()
    where id = any(${i.ids}::uuid[]) and ${photoCond(sql, t)} and (not (${tag}::text = any(coalesce(tags, '{}'))) or coalesce(tags, '{}') && ${others}::text[]) returning id`;
  await (await import('./log')).audit(sql, u.id, i.skip ? 'mkt.photo_skip' : 'mkt.photo_brand', 'tenant', t, { tag, ids: rows.map((r) => r.id) });
  return { updated: rows.length, tag };
}

export const describeInput = z.object({ ids: z.array(z.string().uuid()).max(20).optional(), redo: z.boolean().optional(), faces: z.boolean().optional(), brands: z.boolean().optional() });
/** [설명하기]: 설명 없는 사진을 25초만큼(남으면 화면이 이어서 다시 부름) · ids + redo = 그 사진을 다시 설명 */
export async function describeNow(u: SessionUser, i: z.infer<typeof describeInput>) {
  await assertSpace(u, 'marketing');
  if (!isAdmin(u)) throw forbidden('사진 설명은 관리자만 돌릴 수 있습니다');
  const sql = db(); const t = tenantOf(u);
  if (i.faces) {
    // 287차 #818 ④ [얼굴 위치 다시 읽기]: 얼굴이 보인다고 설명됐지만 얼굴 자리가 없는 예전 사진을 12장씩 다시 설명 → 자동 시안·블로그 본문에서 얼굴을 가림.
    // 관리자가 화면에서 장수·예상 비용을 보고 누를 때만(정기 실행은 하지 않음). 실패하면 예전처럼 1시간 뒤 다시(세 번까지)
    const noBoxes = sql`${photoCond(sql, t)} and ${noBoxesCond(sql)} and coalesce(vision->>'fv', '1') <> '2'`; // 315차: 새 규칙으로 이미 다시 읽은 사진은 또 읽지 않음
    const ids = (await sql<{ id: string }[]>`select id from library_files where ${noBoxes} order by (space = 'marketing') desc, created_at desc limit 12`).map((r) => r.id);
    const r = ids.length ? await describeBatch(t, { ids, limit: 12, budgetMs: 25e3, actorId: u.id }) : { done: 0, failed: 0, left: 0, stopped: null };
    const [{ left }] = await sql<{ left: number }[]>`select count(*)::int as left from library_files where ${noBoxes}`;
    return { ...r, left };
  }
  if (i.brands) {
    // 12/03 [업체 이름 다시 읽기]: brands 칸이 없는 예전 설명 중 글자가 보인다고 한 사진(text little·much)만 12장씩 다시 설명 — 글자 없는 사진은 업체 이름도 없음
    const old = sql`${photoCond(sql, t)} and vision ? 'caption' and not (vision ? 'brands') and coalesce(vision->>'text', 'none') <> 'none'`;
    const ids = (await sql<{ id: string }[]>`select id from library_files where ${old} order by (space = 'marketing') desc, created_at desc limit 12`).map((r) => r.id);
    const r = ids.length ? await describeBatch(t, { ids, limit: 12, budgetMs: 25e3, actorId: u.id }) : { done: 0, failed: 0, left: 0, stopped: null };
    const [{ left }] = await sql<{ left: number }[]>`select count(*)::int as left from library_files where ${old}`;
    return { ...r, left };
  }
  if (i.ids?.length && i.redo) await sql`update library_files set vision = null where id = any(${i.ids}::uuid[]) and ${photoCond(sql, t)}`;
  return describeBatch(t, { ids: i.ids, limit: i.ids?.length ? 20 : 12, budgetMs: 25e3, actorId: u.id });
}

export const markInput = z.object({ text: z.enum(['auto', 'none', 'has', 'skip']).optional(), /** #223 [광고에 씀]·[광고에서 뺌] */ ad: z.boolean().optional() })
  .refine((x) => x.text !== undefined || x.ad !== undefined, { message: '바꿀 판정이 없습니다' });
/** 사람이 고친 판정: none = 글자 없음(시안 바탕으로 씀) · has = 글자 있음(바탕에서만 뺌 — 블로그 본문에는 씀) · skip = 쓰지 않음(바탕·본문 모두 뺌) · auto = AI 판정대로 — 자료실 태그 '글자없음'·'글자있음'·'쓰지않음'으로 남김 */
/** #224 ⑤(데스크톱 12/05 cf7a20b6 팀 자료 → 404): 광고 사진 후보(poolCond)가 아닌 까닭 — 그 사람이 볼 수 없는 자료는 loadLibraryFile 이 404(다른 회사·남의 내 파일·팀 밖 팀 자료) */
async function notInPoolWhy(u: SessionUser, id: string): Promise<string> {
  const f = await (await import('./library')).loadLibraryFile(u, id, 'meta');
  if (f.upload_status !== 'ready') return '아직 올리는 중인 파일입니다 — 올리기가 끝난 뒤 다시 눌러 주세요';
  if (!PHOTO_MIME.includes(String(f.mime_type))) return '사진(JPG·PNG·WEBP) 파일만 광고 사진으로 고를 수 있습니다';
  if (f.scope === 'team') return '팀 자료라 광고 사진 후보에 넣지 않습니다 — 자료실에서 공개 범위를 「회사 전체」로 바꾼 뒤 [광고에 씀]을 눌러 주세요';
  if (f.scope === 'mine') return '내 파일(올린 사람만 보기)이라 광고 사진 후보에 넣지 않습니다 — 자료실에서 「회사 전체」로 옮긴 뒤 [광고에 씀]을 눌러 주세요';
  if (f.effective_security === 'confidential' || f.security === 'confidential') return '기밀 자료(또는 기밀 폴더 안 자료)라 광고에 쓰지 않습니다';
  if (['ai', 'ai_attach', 'revenue', 'mosaic'].includes(String(f.source ?? ''))) return 'AI 가 만든 그림·AI 비서 대화 첨부·매출 근거·얼굴 가림 사본은 광고 사진 후보가 아닙니다';
  if (f.meta?.ownerVerdict?.ok === false) return "'사진 보정 결과'에서 [안 됨]으로 판단한 사진입니다";
  if (f.source === 'video_frame') return '원본 영상이 지워졌거나 기밀·쓰지 않음·시험 영상이라 이 장면 사진은 쓰지 않습니다';
  if (f.meta?.retouch?.runId || (f.source === 'ai_retouch' && f.meta?.retouch?.check === 'fail')) return "재변환 시험 결과이거나 검사에 걸린 보정본입니다 — '사진 보정 결과'에서 [쓸 만함]으로 판단하면 씁니다";
  if (f.space !== 'marketing') return '격리된 팀 구성원이 올린 자료라 마케팅 밖에서는 쓰지 않습니다 — 마케팅 공간으로 옮기면 씁니다';
  return '광고 사진 후보가 아닌 자료입니다';
}
export async function markPhoto(u: SessionUser, id: string, i: z.infer<typeof markInput>) {
  await assertSpace(u, 'marketing');
  if (!isAdmin(u)) throw forbidden('사진 판정은 관리자만 바꿀 수 있습니다');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('사진을 찾을 수 없습니다');
  const sql = db();
  const [f] = await sql<{ tags: string[] }[]>`select tags from library_files where id = ${id} and ${photoCond(sql, tenantOf(u))}`;
  if (!f) throw badRequest(await notInPoolWhy(u, id)); // #224 ⑤: 볼 수 있는 자료면 404 대신 '왜 광고 사진 후보가 아닌지'(못 보는 자료는 그대로 404)
  let tags = f.tags ?? [];
  if (i.text !== undefined) tags = [...tags.filter((x) => !['글자없음', '글자있음', '쓰지않음'].includes(String(x).replace(/\s+/g, ''))), ...(i.text === 'none' ? ['글자없음'] : i.text === 'has' ? ['글자있음'] : i.text === 'skip' ? ['쓰지않음'] : [])];
  // #223: [광고에 씀] = 태그 '광고사용'(시안·블로그 본문은 기본으로 이 사진들만 씀) · [광고에서 뺌] = 그 태그를 뗌 — 누가 언제 골랐는지 감사 기록
  if (i.ad !== undefined) tags = [...tags.filter((x) => !['광고사용', '광고사용가능'].includes(String(x).replace(/\s+/g, ''))), ...(i.ad ? [AD_TAG] : [])];
  await sql`update library_files set tags = ${tags}, meta = coalesce(meta, '{}'::jsonb) - 'closeupBrand', updated_at = now() where id = ${id}`; // 사람 판정 = 접사 제외(#167)도 풂
  if (i.ad !== undefined) await (await import('./log')).audit(sql, u.id, 'mkt.photo_ad', 'library_file', id, { ad: i.ad });
  return { tags };
}
