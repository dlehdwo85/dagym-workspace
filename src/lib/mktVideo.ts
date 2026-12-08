import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { db } from './db';
import { HF_TERMINAL, hfSettings, hfStatus, hfSubmit, hfUploadImage, refModel, videoModelFor, type HfState } from './higgsfield';
import { KIND_SPEC, actorFor } from './mktStudio';
import { END_XFADE, XFADE, dimOf, type ComposeScene } from './video/compose';
import type { SceneQa } from './video/qa';

/**
 * #454 영상 제작 파이프라인 v2(대표 10/23 "우리나라 대기업 광고와 유사한 수준으로").
 * 의뢰 1편 = 장면 3~5개(각 3~5초)를 Higgsfield 에 따로 만들고 → 장면마다 비전 AI 검수(걸리면 1번 다시) → 서버 ffmpeg 로
 * 이어 붙이기·실제 화면 합성·한국어 자막·내레이션·배경음·끝 화면 → 자료실 → 새 버전 → 승인함('사람 검수 필요' 표시).
 * 단계(result.stage): clips(장면 생성) → qa(검수) → render(합성) → done. 합성·검수는 ffmpeg 가 실린 합성 함수(/api/marketing/studio/render, 최대 300초)에서,
 * 생성 상태 확인은 기존처럼 화면 열 때·정기 실행에서. Vercel 시간 안에 못 끝내면 편(variant) 단위로 다음 호출이 이어받는다.
 */
export const END_SEC = 2.5;
export const QA_REGEN = 1; // 검수에 걸린 장면 자동 재생성 횟수(그 뒤엔 사람 검수)
const TIMEOUT_MIN = 30;
const NEGATIVE = 'western-style houses, foreign-language signs, English UI text, non-Korean people, distorted hands, extra fingers, warped faces, glitches, low resolution';
const LOOK = 'Photorealistic Korean TV commercial footage, cinematic 35mm look, natural soft light, shallow depth of field, clean premium color grade, smooth subtle camera movement. Set in South Korea; all people are Korean (East Asian).';
const NO_TEXT = 'No text anywhere in frame: no letters, words, numbers, captions, subtitles, logos, watermarks, signage or on-screen UI text. Any phone, kiosk or monitor screen is OFF or flat mid-grey (the real app screen is added later).';
/** #534 구도: 아래 24%는 합성 단계의 한국어 자막 자리 — 사람·제품을 두지 않음 */
const COMPOSITION = 'Composition: keep the bottom 24% of the frame free of faces, products and busy detail (Korean captions are added there later).';
const FIX_EN: Record<string, string> = { '화면 안 글자': 'remove every visible letter, sign and UI text', '한국인이 아닌 사람': 'cast only Korean (East Asian) people', '서양식 배경': 'use a clearly Korean location', '깨진 화면': 'keep hands, faces and bodies anatomically clean and stable',
  '어두운 화면': 'bright natural daylight, well-exposed image, no dark, dim or night look' };
/** 209차 #666 ① 광고 문법(릴스·쇼츠 공통 틀 — docs/research/VIDEO_RESUME_PREREQS_2026-10-26.md §3): 훅(주인공 정면 + 질문) → 상황 → 해결(실제 화면) → 결과(정면 미소) → 끝 화면(합성) */
export type Beat = 'hook' | 'situation' | 'solution' | 'result';
const BEAT_EN: Record<Beat, string> = {
  hook: 'Beat: opening hook. The main character faces the camera at eye level and the face is clearly visible from the first frame; no landscape-only or back-view opening.',
  situation: 'Beat: the everyday problem. The same main character in the same place as the other shots.',
  solution: 'Beat: the product solves it. Any phone, kiosk or monitor screen stays OFF or flat mid-grey.',
  result: 'Beat: result. The same main character, eye-level and front-facing, with a subtle genuine smile as the action is completed.',
};
/** 장면 순서 규칙: 첫 장면 = 훅, 마지막 = 결과, 가운데는 상황·해결(해결이 없으면 결과 바로 앞을 해결로) */
export function orderBeats<T extends { beat?: string | null }>(scenes: T[]): (T & { beat: Beat })[] {
  const n = scenes.length;
  const out = scenes.map((x, k) => ({ ...x, beat: (k === 0 ? 'hook' : k === n - 1 && n >= 3 ? 'result' : x.beat === 'solution' ? 'solution' : 'situation') as Beat }));
  if (n >= 3 && !out.some((x) => x.beat === 'solution')) out[n - 2].beat = 'solution';
  return out;
}
/** 209차 #666 ⑤ 출연진 고정: 장면 첫 사진(이미지 모델 + 브랜드 키트 주인공 사진) → 그 사진으로 영상(이미지→영상) */
const CAST_REF = 'The main character is the person in the reference photo: keep the same face, hairstyle and outfit.';
const FROM_FRAME = 'Animate this exact frame: keep the same person, place and light, with gentle natural motion.';
type Keyframe = { requestId?: string; statusUrl?: string; status: HfState | 'timeout'; submittedAt?: string; tries: number; generated?: number; key?: string | null; error?: string | null };
/** mode 'ref' = 주인공 사진을 올려 둔 주소(url)로 장면 첫 사진 → 영상, 'text' = 글 묘사(Cast:)만. textModel = 글로 만드는 영상 모델(출연진 사진이 안 될 때 대신) */
export type Cast = { mode: 'ref' | 'text'; url?: string | null; imageModel?: string; imageRef?: string; imageCredits?: number; videoModel?: string; videoRef?: string; textModel?: string | null };

export type V2Scene = { k: number; seconds: number; line: string; visualEn: string; screen: { mediaId: string; device: 'phone' | 'laptop' } | null; beat?: Beat;
  /** 209차 ⑤ keyframe = 장면 첫 사진(출연진 고정) 만드는 중 · castOff = 첫 사진이 두 번 안 돼 글 묘사로 만든 장면 */
  status: HfState | 'pending' | 'timeout' | 'keyframe'; kf?: Keyframe | null; castOff?: boolean; requestId?: string; statusUrl?: string; submittedAt?: string; key?: string | null; prevKey?: string | null;
  tries: number; generated?: number; failRetries?: number; regens?: number; error?: string | null; qa?: SceneQa | null; lastIssues?: string[];
  /** 187차 ⑦ 다시 합성: 한 편짜리 원본에서 이 장면이 시작하는 초(같은 원본을 장면마다 나눠 씀) */
  start?: number;
  /** 271차 #811 사진 장면(자료실 실사, 천천히 움직여 합성 — 생성 비용 0) */ still?: boolean;
  /** 398차 #1024 사진 영상 장면 모양: cover(화면 채움) · contain(사진 전체 + 흐린 배경) · card(브랜드 색 그래픽 카드 — key 없음) · big = 가운데 큰 글자 */ mode?: 'cover' | 'contain' | 'card'; big?: boolean };
/** source = 187차 ⑦ 한 편짜리 원본(자료실) — 합성 때 길이를 재서 장면으로 나눔 · aspect = 원본 화면 비율(의뢰 종류와 다를 때) */
export type V2Variant = { n: number; scenes: V2Scene[]; mediaId?: string | null; duration?: number | null; notes?: string[]; error?: string | null; renderTries?: number; renderError?: string | null;
  source?: { key: string; fileId: string; lines: string[] } | null; aspect?: string | null; origin?: string | null; checks?: VideoChecks | null;
  /** 398차 #1024 사진 영상 렌더 뒤 검사(자막 덮임·글자 크기·끝 카드) */ slide?: import('./video/slidePlan').SlideChecks | null };
type PlanScene = Pick<V2Scene, 'k' | 'seconds' | 'line' | 'visualEn' | 'screen'> & { beat: Beat };

/** 장면 계획: AI 장면(3~5초 정수, 3~5개) → 규격 길이(끝 화면 2.5초·겹침 포함)에 맞춘다. AI 가 없으면 메시지로 4장면 */
export function planScenes(p: any, total: number, message: string): PlanScene[] {
  let src: any[] = Array.isArray(p?.scenes) ? p.scenes.filter((x: any) => x?.line || x?.visualEn) : [];
  const visual = String(p?.promptEn ?? '').slice(0, 400) || `A Korean professional in a bright modern Korean office. ${message}`;
  if (!src.length) {
    const lines = String(p?.caption || message).split(/\n+|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    src = [{ line: lines[0] ?? message, visualEn: `Eye-level medium close-up: the main character looks into the camera with a curious expression. ${visual}` },
      { line: lines[1] ?? '', visualEn: `Medium shot: the same person runs into a small everyday problem, natural window light. ${visual}` },
      { line: lines[2] ?? '', visualEn: `Close-up of hands using a phone (screen off or flat grey), then the relieved face. ${visual}` },
      { line: lines[3] ?? '', visualEn: `Eye-level medium shot: the same person smiles softly, the task is done, warm light. ${visual}` }];
  }
  src = src.slice(0, 5);
  while (src.length < 3) src.push({ line: '', visualEn: src[src.length - 1]?.visualEn ?? visual });
  const n = src.length; const target = Math.round(total - END_SEC + END_XFADE + (n - 1) * XFADE);
  const secs = src.map((x) => Math.min(5, Math.max(3, Math.round(Number(x.seconds) || target / n))));
  let sum = secs.reduce((a, b) => a + b, 0);
  for (let g = 0; sum !== target && g < 20; g++) {
    if (sum < target) { const i = secs.indexOf(Math.min(...secs)); if (secs[i] >= 5) break; secs[i]++; sum++; } else { const i = secs.indexOf(Math.max(...secs)); if (secs[i] <= 3) break; secs[i]--; sum--; }
  }
  return orderBeats(src.map((x, k) => ({ k, seconds: secs[k], line: String(x.line ?? '').trim().slice(0, 120), visualEn: String(x.visualEn ?? '').trim().slice(0, 700) || visual,
    screen: x.screen?.mediaId ? { mediaId: String(x.screen.mediaId), device: (x.screen.device === 'laptop' ? 'laptop' : 'phone') as 'laptop' | 'phone' } : null, beat: x.beat ?? null })));
}
/** 장면 프롬프트: 공통 룩(한국 TV 광고 실사) + 출연진 + 장면 지시 + 광고 문법 자리(209차) + 글자 금지 + 피할 것(+ 검수에서 걸린 점 고치기).
 *  o.castRef = 주인공 사진을 참고 사진으로 붙인 첫 사진 · o.fromFrame = 그 첫 사진으로 만드는 영상 */
export function scenePrompt(sc: { visualEn: string; screen?: unknown; beat?: Beat | null }, p: any, fix?: string[], o: { castRef?: boolean; fromFrame?: boolean } = {}) {
  return [o.fromFrame ? FROM_FRAME : '', LOOK, p?.look ? `Look: ${p.look}` : '', p?.character ? `Cast: ${p.character}` : '', o.castRef ? CAST_REF : '', `Shot: ${sc.visualEn}`, sc.beat ? BEAT_EN[sc.beat] : '',
    sc.screen ? 'This shot is a calm background plate: uncluttered composition, soft subject, gentle motion.' : '', NO_TEXT, COMPOSITION,
    `Avoid: ${[p?.negativeEn, NEGATIVE].filter(Boolean).join(', ')}`, fix?.length ? `Fix from the previous attempt: ${fix.join('; ')}` : ''].filter(Boolean).join('\n').slice(0, 2400);
}
/** 187차 ⑦ 한 편짜리 영상 → 장면 n개(2.5초에 하나, 최대 4) · 자막 줄은 말 빠르기(초당 5음절) 안에 드는 만큼만 앞에서부터.
 *  장면 k = 원본 [k·(길이−겹침), +길이] — 장면 사이 겹쳐 넘기는 0.4초가 원본의 같은 구간이라 화면이 끊기지 않고 이어짐 */
export function splitClip(duration: number, lines: string[], syl: (s: string) => number) {
  const maxN = Math.max(1, Math.min(4, Math.floor(duration / 2.5)));
  const budget = Math.max(5, (duration - 0.4) * 5);
  const take: string[] = []; let used = 0;
  for (const l of lines.map((x) => String(x ?? '').trim()).filter(Boolean)) { const n = syl(l); if (take.length >= maxN || (take.length && used + n > budget)) break; take.push(l); used += n; }
  const n = Math.max(1, take.length); const seg = (duration + (n - 1) * XFADE) / n;
  return Array.from({ length: n }, (_, k) => ({ k, start: Math.round(k * (seg - XFADE) * 1000) / 1000, seconds: Math.round(seg * 1000) / 1000, line: take[k] ?? '' }));
}
/** 원본 가로·세로 → 화면 비율(모르면 의뢰 종류 비율) */
export function aspectOf(w: number | null, h: number | null, fallback: string) {
  if (!w || !h) return fallback;
  const r = w / h; return r < 0.7 ? '9:16' : r < 0.9 ? '4:5' : r <= 1.1 ? '1:1' : '16:9';
}
/** 대표 10/25 22:20 결정 15-15: 끝 화면 행동 권유 = 홈페이지 주소 대신 브랜드 사실 카드의 대표 전화(영상에서 주소는 누를 수 없음). 전화가 없으면 주소 아닌 문구만 */
export function endCtaOf(rawCta: string, phone: string) {
  const raw = rawCta.trim(); const tel = phone.trim();
  const isUrl = /https?:\/\/|www\.|\.(com|kr|net|dev|io|co)(\/|\s|$)/i.test(raw);
  const cta = tel ? (isUrl || !raw ? `문의 ${tel}` : raw) : (isUrl ? '' : raw);
  const note = isUrl ? (tel ? `끝 화면 주소 대신 전화번호(${tel})를 넣었습니다` : '끝 화면의 홈페이지 주소를 뺐습니다 — 브랜드 사실 카드에 전화번호를 넣으면 그 번호가 들어갑니다') : null;
  return { cta, note };
}
async function submitVideo(sc: V2Scene, p: any, aspect: string, model: string, errors: string[], fix?: string[], ref?: { field: string; url: string }) {
  const r = await hfSubmit({ kind: 'video', model, prompt: scenePrompt(sc, p, fix, { fromFrame: !!ref }), negative: [p?.negativeEn, NEGATIVE].filter(Boolean).join(', '), aspect, seconds: sc.seconds, idempotencyKey: randomUUID(), ...(ref ? { ref } : {}) });
  sc.tries += 1; sc.submittedAt = new Date().toISOString();
  if (r.ok) { sc.requestId = r.requestId; sc.statusUrl = r.statusUrl; sc.status = 'queued'; sc.error = null; }
  else { sc.status = 'failed'; sc.error = r.error; errors.push(`장면 ${sc.k + 1}: ${r.error}`.slice(0, 300)); }
}
/** 장면 하나 만들기 시작: 출연진 고정이면 첫 사진(주인공 사진을 참고 사진으로)부터, 아니면 바로 영상. 첫 사진이 안 돼 글 묘사로 바꾼 장면은 글로 만드는 모델로 */
async function submitScene(sc: V2Scene, p: any, aspect: string, model: string, errors: string[], fix?: string[], cast?: Cast | null) {
  if (cast?.mode === 'ref') {
    if (!sc.castOff && cast.url) {
      const kf: Keyframe = { ...(sc.kf ?? { tries: 0 }), status: 'queued', error: null };
      const r = await hfSubmit({ kind: 'image', model: cast.imageModel!, prompt: scenePrompt(sc, p, fix, { castRef: true }), negative: [p?.negativeEn, NEGATIVE].filter(Boolean).join(', '), aspect, idempotencyKey: randomUUID(), ref: { field: cast.imageRef!, url: cast.url } });
      kf.tries += 1; kf.submittedAt = new Date().toISOString(); sc.kf = kf;
      if (r.ok) { kf.requestId = r.requestId; kf.statusUrl = r.statusUrl; sc.status = 'keyframe'; sc.error = null; }
      else { kf.status = 'failed'; kf.error = r.error; sc.status = 'failed'; sc.error = `첫 사진: ${r.error}`; errors.push(`장면 ${sc.k + 1} 첫 사진: ${r.error}`.slice(0, 300)); }
      return;
    }
    model = cast.textModel ?? model;
  }
  return submitVideo(sc, p, aspect, model, errors, fix);
}
/** 출연진 고정 계획: 브랜드 키트 주인공 사진 + 참고 사진 칸 있는 이미지 모델 + 시작 사진 칸 있는 영상 모델(이미지→영상)이 다 있으면 'ref'.
 *  주인공 사진은 한 번만 바깥 생성 서비스에 올려 둔다(과금 없음, 우리 자료실 주소는 로그인이 필요해서). 하나라도 없으면 글 묘사로(알림) */
async function castPlan(b: any, want: string, errors: string[], notes: string[]): Promise<Cast> {
  const hf = await hfSettings(); const text = videoModelFor(hf.models, false, want)?.id ?? null;
  const [brand] = b.brand_id ? await db()<{ video: any }[]>`select video from mkt_brands where id = ${b.brand_id}` : [];
  const photo = brand?.video?.castFileId ?? null; const im = refModel(hf.models); const vm = videoModelFor(hf.models, true, want);
  if (!photo) { notes.push('브랜드 키트에 주인공 사진이 없어 장면마다 사람이 조금씩 달라질 수 있습니다(브랜드 키트 › 주인공)'); return { mode: 'text', textModel: text }; }
  if (!im || !vm) { notes.push('주인공 사진은 있지만 출연진 고정을 아직 쓸 수 없어 글 묘사로만 맞췄습니다(운영 설정 필요)'); errors.push(`출연진 고정: ${!im ? '참고 사진 칸이 있는 이미지 모델' : '시작 사진 칸이 있는 영상 모델(이미지→영상)'}이 없음`); return { mode: 'text', textModel: text }; }
  try {
    const f = await libBytes(b.tenant, photo, /^image\//);
    if (!f) throw new Error('주인공 사진을 읽지 못했습니다');
    const sharp = (await import('sharp')).default;
    const jpg = await sharp(f.data).rotate().resize({ width: 1536, height: 1536, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    const up = await hfUploadImage(jpg, 'image/jpeg');
    if (!up.ok) throw new Error(up.error);
    return { mode: 'ref', url: up.url, imageModel: im.id, imageRef: im.ref!, imageCredits: Number(im.credits) || 0, videoModel: vm.id, videoRef: vm.ref!, textModel: text };
  } catch (e: any) { notes.push('주인공 사진을 넘기지 못해 글 묘사로만 맞췄습니다'); errors.push(`출연진 고정: ${String(e?.message ?? e).slice(0, 160)}`); return { mode: 'text', textModel: text }; }
}
/** 장면 첫 사진 상태 확인 → 끝나면 저장소에 남기고(사람 검수용) 다시 올려 그 사진으로 영상 제출 */
async function pollKeyframe(b: any, v: V2Variant, sc: V2Scene, r: any, errors: string[]) {
  const kf = sc.kf!; const cast = r.cast as Cast;
  const old = !!kf.submittedAt && Date.now() - new Date(kf.submittedAt).getTime() > TIMEOUT_MIN * 60000;
  const st = await hfStatus(kf.requestId!, kf.statusUrl);
  const fail = (status: V2Scene['status'], why: string) => { kf.status = status === 'canceled' || status === 'nsfw' || status === 'timeout' ? status : 'failed'; kf.error = why; sc.status = status; sc.error = `첫 사진: ${why}`; };
  if (!st.ok) { if (!st.retry || old) fail(st.retry ? 'timeout' : 'failed', st.error); return; }
  if (st.status === 'completed') {
    if (!st.urls[0]) return fail('failed', '결과 주소가 없음');
    try {
      const res = await fetch(st.urls[0], { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`내려받기 실패 ${res.status}`);
      const sharp = (await import('sharp')).default;
      const jpg = await sharp(Buffer.from(await res.arrayBuffer())).rotate().resize({ width: 1536, height: 1536, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
      const key = `render/${b.tenant}/${b.id}/v${v.n}-s${sc.k}-kf${kf.tries}.jpg`;
      const { putObject } = await import('./storage'); await putObject(key, jpg, 'image/jpeg');
      const up = await hfUploadImage(jpg, 'image/jpeg');
      if (!up.ok) throw new Error(up.error);
      kf.status = 'completed'; kf.key = key; kf.error = null; kf.generated = (kf.generated ?? 0) + 1;
      const fix = sc.prevKey ? (sc.lastIssues ?? []).map((x) => FIX_EN[x] ?? x) : undefined;
      await submitVideo(sc, b.prompt ?? {}, KIND_SPEC[b.kind].aspect, cast.videoModel!, errors, fix, { field: cast.videoRef!, url: up.url });
    } catch (e: any) { fail('failed', String(e?.message ?? e).slice(0, 200)); }
    return;
  }
  if (HF_TERMINAL.has(st.status)) return fail(st.status, st.error ?? `생성 ${st.status}`);
  if (old) return fail('timeout', `${TIMEOUT_MIN}분 안에 끝나지 않음`);
  kf.status = st.status;
}
const save = (id: string, r: any, extra: Record<string, unknown> = {}) => db()`update mkt_briefs set result = ${db().json(r as never)} ${extra.status ? db()`, status = ${extra.status as string}, updated_at = now()` : db()``}
  ${extra.error !== undefined ? db()`, error = ${extra.error as string | null}` : db()``} where id = ${id}`;

/** [생성] 영상: 장면별 제출 → 상태 확인 */
export async function startV2(b: any, contentId: string, model: string) {
  const sql = db(); const spec = KIND_SPEC[b.kind]; const p = b.prompt ?? {};
  const plan = planScenes(p, spec.seconds ?? 15, b.message);
  const variants: V2Variant[] = Array.from({ length: b.quantity }, (_, n) => ({ n, scenes: plan.map((sc) => ({ ...sc, status: 'pending' as const, tries: 0 })) }));
  const errors: string[] = []; const notes: string[] = [];
  const cast = await castPlan(b, model, errors, notes); // 209차 ⑤ 출연진 고정
  model = cast.mode === 'ref' ? cast.videoModel! : cast.textModel ?? model;
  for (const v of variants) for (const sc of v.scenes) await submitScene(sc, p, spec.aspect, model, errors, undefined, cast);
  if (!variants.some((v) => v.scenes.some((s) => s.status === 'queued' || s.status === 'keyframe'))) {
    await sql`update mkt_briefs set status = 'failed', content_id = ${contentId}, error = ${errors.join(' / ').slice(0, 500)}, result = ${sql.json({ provider: 'higgsfield', pipeline: 'v2', model, stage: 'failed', variants, errors, notes, cast } as never)}, updated_at = now() where id = ${b.id}`;
    return { status: 'failed', contentId, errors };
  }
  await sql`update mkt_briefs set status = 'generating', content_id = ${contentId}, error = null, result = ${sql.json({ provider: 'higgsfield', pipeline: 'v2', model, stage: 'clips', variants, errors, notes, cast, mediaIds: [] } as never)}, updated_at = now() where id = ${b.id}`;
  return { ...(await pollV2(b.id, { waitMs: 5000 })), contentId };
}

async function saveClip(b: any, n: number, sc: V2Scene, url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new Error(`장면 내려받기 실패 ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > 80 * 1024 * 1024) throw new Error('장면 파일이 80MB 를 넘습니다');
  const key = `render/${b.tenant}/${b.id}/v${n}-s${sc.k}-${sc.tries}.mp4`;
  const { putObject } = await import('./storage'); await putObject(key, data, 'video/mp4');
  return key;
}

/** 장면 생성 상태 확인(clips 단계). 다 끝나면 검수·합성 단계로 넘기고 합성 함수를 부른다 */
export async function pollV2(briefId: string, opt: { waitMs?: number } = {}): Promise<{ status: string; stage?: string; mediaIds?: string[]; errors?: string[] }> {
  const sql = db(); const until = Date.now() + (opt.waitMs ?? 0); let delay = 2000;
  for (;;) {
    const [b] = await sql<any[]>`update mkt_briefs set result = result || jsonb_build_object('pollAt', now()) where id = ${briefId} and status = 'generating' and result->>'pipeline' = 'v2' and result->>'stage' = 'clips'
      and coalesce((result->>'pollAt')::timestamptz, 'epoch') < now() - interval '3 minutes' returning *`;
    if (!b) { const [x] = await sql<any[]>`select status, result from mkt_briefs where id = ${briefId}`; return { status: x?.status ?? 'missing', stage: x?.result?.stage, mediaIds: x?.result?.mediaIds, errors: x?.result?.errors }; }
    const r = b.result; const spec = KIND_SPEC[b.kind]; const errors: string[] = [...(r.errors ?? [])];
    for (const v of r.variants as V2Variant[]) for (const sc of v.scenes) {
      if (sc.status === 'keyframe') { await pollKeyframe(b, v, sc, r, errors); continue; } // 209차 ⑤ 장면 첫 사진
      if (sc.status !== 'queued' && sc.status !== 'in_progress') continue;
      const old = !!sc.submittedAt && Date.now() - new Date(sc.submittedAt).getTime() > TIMEOUT_MIN * 60000;
      const st = await hfStatus(sc.requestId!, sc.statusUrl);
      if (!st.ok) { if (!st.retry || old) { sc.status = st.retry ? 'timeout' : 'failed'; sc.error = st.error; } continue; }
      if (st.status === 'completed') {
        if (!st.urls[0]) { sc.status = 'failed'; sc.error = '완료됐지만 결과 주소가 없음'; continue; }
        try { sc.key = await saveClip(b, v.n, sc, st.urls[0]); sc.status = 'completed'; sc.error = null; sc.qa = null; sc.generated = (sc.generated ?? 0) + 1; } catch (e: any) { sc.status = 'failed'; sc.error = String(e?.message ?? e).slice(0, 200); }
      } else if (HF_TERMINAL.has(st.status)) { sc.status = st.status; sc.error = st.error ?? `생성 ${st.status}`; }
      else if (old) { sc.status = 'timeout'; sc.error = `${TIMEOUT_MIN}분 안에 끝나지 않음`; }
      else sc.status = st.status;
    }
    // 실패한 장면: 검수 재생성이었으면 앞 클립으로 되돌리고(사람 검수), 아니면 한 번 다시 만든다
    for (const v of r.variants as V2Variant[]) for (const sc of v.scenes) {
      if (!['failed', 'timeout', 'nsfw', 'canceled'].includes(sc.status)) continue;
      if (sc.prevKey) { sc.key = sc.prevKey; sc.prevKey = null; sc.status = 'completed'; sc.qa = { checked: true, ok: false, issues: [...(sc.lastIssues ?? []), `다시 만들기 실패(${sc.error ?? sc.status})`].slice(0, 6) }; continue; }
      if ((sc.failRetries ?? 0) < 1) { sc.failRetries = (sc.failRetries ?? 0) + 1; errors.push(`장면 ${sc.k + 1} 다시 만듦: ${sc.error ?? sc.status}`.slice(0, 200)); await submitScene(sc, b.prompt ?? {}, spec.aspect, r.model, errors, undefined, r.cast); continue; }
      // 209차 ⑤ 출연진 고정 장면이 두 번 안 되면 그 장면만 글 묘사로 한 번 더(글로 만드는 모델이 있을 때)
      if (r.cast?.mode === 'ref' && !sc.castOff && r.cast.textModel) { sc.castOff = true; r.notes = [...(r.notes ?? []), `장면 ${sc.k + 1}은 출연진을 맞춘 첫 사진이 안 돼 글 묘사로 만들었습니다`]; await submitScene(sc, b.prompt ?? {}, spec.aspect, r.model, errors, undefined, r.cast); }
    }
    r.errors = errors.slice(-30);
    const busy = (r.variants as V2Variant[]).some((v) => v.scenes.some((s) => s.status === 'queued' || s.status === 'in_progress' || s.status === 'keyframe'));
    if (busy) {
      await save(briefId, { ...r, pollAt: null });
      if (Date.now() + delay > until) return { status: 'generating', stage: 'clips' };
      await new Promise((ok) => setTimeout(ok, delay)); delay = Math.min(delay * 1.5, 10000); continue;
    }
    for (const v of r.variants as V2Variant[]) { const bad = v.scenes.filter((s) => s.status !== 'completed'); v.error = bad.length ? `장면 ${bad.map((s) => s.k + 1).join('·')} 생성 실패(${bad[0].error ?? bad[0].status})` : null; }
    if ((r.variants as V2Variant[]).every((v) => v.error)) {
      const msg = (r.variants as V2Variant[]).map((v) => v.error).join(' / ').slice(0, 500);
      await save(briefId, { ...r, stage: 'failed', pollAt: null }, { status: 'failed', error: msg });
      return { status: 'failed', stage: 'failed', errors: [msg] };
    }
    await save(briefId, { ...r, stage: 'qa', pollAt: null });
    await kickRender(briefId);
    const [x] = await sql<any[]>`select status, result from mkt_briefs where id = ${briefId}`;
    return { status: x.status, stage: x.result?.stage, mediaIds: x.result?.mediaIds, errors: x.result?.errors };
  }
}

/** 합성 함수 부르기: Vercel 이면 /api/marketing/studio/render(최대 300초, 응답 뒤 처리)를 부르고 기다리지 않음, 아니면 여기서 바로(시험·로컬) */
export async function kickRender(briefId?: string | null) {
  if (process.env.VERCEL && process.env.CRON_SECRET) {
    const { appUrl } = await import('./mail');
    // 324차(로컬 11/02 멈춘 의뢰): 의뢰 직후 호출이 실제로 닿았는지 의뢰에 기록(kickAt·kickStatus) — 운영에서 '바로 합성'이 안 먹는 듯한데 기록이 없어 못 짚었음
    let status = '';
    try { const res = await fetch(`${appUrl()}/api/marketing/studio/render`, { method: 'POST', headers: { authorization: `Bearer ${process.env.CRON_SECRET}`, 'content-type': 'application/json' }, body: JSON.stringify({ briefId: briefId ?? null }), signal: AbortSignal.timeout(8000) }); status = String(res.status); }
    catch (e: any) { status = `error: ${String(e?.name ?? e?.message ?? e).slice(0, 80)}`; /* 다음 정기 실행이 다시 부름 */ }
    if (briefId) await db()`update mkt_briefs set result = result || ${db().json({ kickAt: new Date().toISOString(), kickStatus: status } as never)} where id = ${briefId}`.catch(() => {});
    return { via: 'render-route', status };
  }
  return renderNext(briefId);
}
export async function renderNext(briefId?: string | null) {
  if (briefId) return renderStep(briefId);
  const [x] = await db()<{ id: string }[]>`select id from mkt_briefs where status = 'generating' and result->>'pipeline' = 'v2' and result->>'stage' in ('qa', 'render')
    and coalesce((result->>'renderAt')::timestamptz, 'epoch') < now() - interval '6 minutes' order by coalesce((result->>'renderTries')::int, 0), created_at limit 1`;
  return x ? renderStep(x.id) : { idle: true };
}
export const RENDER_MAX_TRIES = 8; // 324차: 이만큼 시작해도 못 끝내면(함수가 중간에 끊기는 등) 사유를 적고 실패 처리
export const RENDER_STALE_HOURS = 2; // 324차: 만든 지 이만큼 지나도록 합성이 끝나지 않고 최근 30분 시작도 없으면 실패 처리(대기열·글의 '만드는 중'을 풀어 다시 의뢰할 수 있게)
/** 326차(로컬 11/02 ②: 같은 사진 5~6장 영상이 어떤 때는 27초, 어떤 때는 250초 초과 — 느린 4건은 모두 다른 1건과 같은 초에 시작): 한 함수 인스턴스 안에서 합성은 한 번에 하나.
 *  재현(이 저장소 시험 서버): 합성 1건 ffmpeg 최대 메모리 약 1.3GB(CPU 1개·4개 같음), 2건 동시면 합계 2.5~2.8GB — 운영 합성 함수(메모리 지정 없음) 안에 둘이 같이 안 들어가 서로 밀어내며 느려짐.
 *  정기 실행이 한꺼번에 띄운 2~4건이 같은 인스턴스로 오면 차례로 돌고, 남은 시간 안에 차례가 안 오면 시작 횟수를 되돌리고 다음 정기 실행에. 기록(renderLog): 인스턴스 표시(inst)·켜진 지 몇 초(up)·대기(wait)·단계별 시간(steps)·ffmpeg 속도(speed) */
export type RenderLogEntry = { at: string; ms?: number; error?: string; inst?: string; up?: number; busy?: boolean; wait?: number; steps?: Record<string, number>; speed?: number | null; skipped?: string };
const INSTANCE = randomUUID().slice(0, 8); const BOOT = Date.now();
const RENDER_HARD_MS = 275_000; // 합성 함수(300초) 안에서 ffmpeg 가 끝나야 하는 한계 — 뒤처리(자료실 저장·버전) 여유 포함
type Waiter = { res: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> };
let renderBusy = false; const renderQueue: Waiter[] = [];
function passRender() { const w = renderQueue.shift(); if (w) { clearTimeout(w.timer); w.res(true); } else renderBusy = false; }
async function acquireRender(waitMs: number): Promise<{ ok: boolean; busy: boolean; waited: number; release: () => void }> {
  const t = Date.now(); const busy = renderBusy;
  if (!busy) renderBusy = true;
  const ok = busy ? await new Promise<boolean>((res) => { const w = { res } as Waiter; w.timer = setTimeout(() => { const i = renderQueue.indexOf(w); if (i >= 0) { renderQueue.splice(i, 1); res(false); } }, Math.max(0, waitMs)); renderQueue.push(w); }) : true;
  let done = false;
  return { ok, busy, waited: busy ? Date.now() - t : 0, release: () => { if (done || !ok) return; done = true; passRender(); } };
}
/** 정기 실행: 검수·합성 기다리는 의뢰를 합성 함수로 — 324차(로컬 11/02 멈춘 의뢰 2건·30~60분 지연): 한 번에 4건, 시도 횟수 적은 것·먼저 만든 것 순(옛날에 멈춘 의뢰가 새 의뢰를 밀어내지 않게) */
export async function renderTick() {
  const sql = db();
  const stale = await sql<{ id: string }[]>`update mkt_briefs set status = 'failed', updated_at = now(),
      error = ${`합성이 ${RENDER_STALE_HOURS}시간 넘게 끝나지 않아 멈춤 처리(시작 `} || coalesce(result->>'renderTries', '0') || '번) — 다시 의뢰할 수 있습니다',
      result = (result - 'renderAt') || jsonb_build_object('stage', 'failed', 'errors', coalesce(result->'errors', '[]'::jsonb) || jsonb_build_array(${`합성이 ${RENDER_STALE_HOURS}시간 넘게 끝나지 않아 멈춤 처리`}::text))
    where status = 'generating' and result->>'pipeline' = 'v2' and result->>'stage' in ('qa', 'render')
      and created_at < now() - make_interval(hours => ${RENDER_STALE_HOURS}) and updated_at < now() - make_interval(hours => ${RENDER_STALE_HOURS})
      and coalesce((result->>'renderAt')::timestamptz, 'epoch') < now() - interval '30 minutes' returning id`;
  const rows = await sql<{ id: string }[]>`select id from mkt_briefs where status = 'generating' and result->>'pipeline' = 'v2' and result->>'stage' in ('qa', 'render')
    and coalesce((result->>'renderAt')::timestamptz, 'epoch') < now() - interval '6 minutes' order by coalesce((result->>'renderTries')::int, 0), created_at limit 4`;
  for (const r of rows) await kickRender(r.id);
  return { kicked: rows.length, stale: stale.length };
}

/** 자료실 파일 바이트(기밀 제외) — 브랜드 키트 로고·글꼴, #499-5 카드뉴스도 씀 */
export async function libBytes(tenant: string, id: string | null | undefined, mime: RegExp) {
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [f] = await db()<{ storage_key: string; mime_type: string; file_name: string; title: string; vision: unknown }[]>`select storage_key, mime_type, file_name, title, vision from library_files
    where id = ${id} and tenant = ${tenant} and deleted_at is null and upload_status = 'ready' and coalesce(security, 'internal') <> 'confidential'`;
  if (!f?.storage_key || !(mime.test(f.mime_type) || mime.test(f.file_name))) return null;
  const { getObject } = await import('./storage');
  const data = await getObject(f.storage_key);
  // 286차 #818 ④: 시안·카드·영상에 쓰는 사진은 얼굴 자리를 모자이크(AI 설명이 알려 준 자리만 — 원본 파일은 그대로)
  const P = /^image\//.test(f.mime_type) ? await import('./mktPhotos') : null;
  const faces = P ? P.facesToHide(f.vision) : [];
  return { data: faces.length ? await P!.mosaicFaces(data, faces).catch(() => data) : data, name: f.file_name, title: f.title || f.file_name };
}
/** 자료실 폴더 '영상 배경음'·'영상 화면 캡처'(하위 폴더 포함) 후보 */
export async function videoAssets(tenant: string, folder: '영상 배경음' | '영상 화면 캡처') {
  return db()<{ id: string; title: string; description: string | null; folder: string; tags: string[]; mime_type: string; file_name: string }[]>`select id, coalesce(nullif(title, ''), file_name) as title, description, folder, tags, mime_type, file_name
    from library_files where tenant = ${tenant} and deleted_at is null and upload_status = 'ready' and coalesce(security, 'internal') <> 'confidential'
      and ${folder === '영상 배경음' ? db()`mime_type like 'audio/%'` : db()`mime_type like 'image/%'`}
      and (folder = ${folder} or folder like ${folder + '/%'} or folder like ${'%/' + folder} or folder like ${'%/' + folder + '/%'}) order by created_at desc limit 30`;
}

/** 장면 대사 → 내레이션 mp3(같은 문장은 저장소에 두고 다시 씀 — 재시도 때 두 번 과금하지 않게) */
async function narrate(b: any, v: V2Variant, dir: string, notes: string[]) {
  const { ttsSettings, synthesize } = await import('./video/tts');
  const s = await ttsSettings();
  if (!s.ready) { notes.push(s.provider ? '내레이션 키·음성 확인 필요 — 자막만 넣었습니다' : '내레이션 키 필요(플랫폼 운영 › 영상 내레이션) — 자막만 넣었습니다'); return { list: v.scenes.map(() => null), chars: 0, provider: null as string | null }; }
  const { getObject, putObject } = await import('./storage'); const { mediaInfo } = await import('./video/ffmpeg');
  const list: ({ file: string; duration: number } | null)[] = []; let chars = 0;
  for (const sc of v.scenes) {
    if (!sc.line.trim()) { list.push(null); continue; }
    const key = `render/${b.tenant}/${b.id}/tts-${createHash('sha1').update(`${s.provider}|${s.voice}|${s.model}|${sc.line}`).digest('hex').slice(0, 16)}.mp3`;
    let data: Buffer | null = null;
    try { data = await getObject(key); } catch { data = null; }
    if (!data) {
      try { const r = await synthesize(sc.line); data = r.data; chars += r.chars; await putObject(key, data, 'audio/mpeg'); } catch (e: any) { notes.push(`장면 ${sc.k + 1} 내레이션 실패 — 자막만(${String(e?.message ?? e).slice(0, 120)})`); list.push(null); continue; }
    }
    const f = `n${v.n}-${sc.k}.mp3`; await writeFile(join(dir, f), data);
    list.push({ file: f, duration: (await mediaInfo(join(dir, f))).duration ?? 0 });
  }
  return { list, chars, provider: s.provider as string | null };
}
/** 배경음: 자료실 '영상 배경음' 폴더의 음원만(AI 가 고른 것 → 브랜드 이름이 든 폴더·태그 → 의뢰마다 돌려 가며) */
async function pickBgm(b: any, brandName: string | null, chosen: string | null | undefined, dir: string, notes: string[]) {
  const rows = await videoAssets(b.tenant, '영상 배경음');
  if (!rows.length) { notes.push("배경음 없음 — 자료실 '영상 배경음' 폴더에 음원을 넣으면 깔립니다"); return null; }
  const mine = brandName ? rows.filter((x) => x.folder.includes(brandName) || (x.tags ?? []).includes(brandName)) : [];
  const pool = mine.length ? mine : rows;
  const pick = rows.find((x) => x.id === chosen) ?? pool[parseInt(createHash('sha1').update(b.id).digest('hex').slice(0, 6), 16) % pool.length];
  const f = await libBytes(b.tenant, pick.id, /^audio\//);
  if (!f) return null;
  const file = `bgm.${(/\.(\w{2,4})$/.exec(f.name)?.[1] ?? 'mp3').toLowerCase()}`; await writeFile(join(dir, file), f.data);
  return { file, title: pick.title, id: pick.id };
}

/** 한 편 합성 → 자료실 저장 */
async function renderVariant(b: any, r: any, v: V2Variant, dir: string, o: { deadline: number; steps: Record<string, number> }) {
  let tm = Date.now(); const lap = (k: string) => { o.steps[k] = (o.steps[k] ?? 0) + (Date.now() - tm); tm = Date.now(); }; // 326차: 단계별 걸린 시간(prep 원본·글꼴·로고 준비, tts 내레이션·배경음, ffmpeg, save 자료실 저장)
  const sql = db(); const spec = KIND_SPEC[b.kind]; const p = b.prompt ?? {}; const notes: string[] = [];
  const { getObject } = await import('./storage'); const C = await import('./video/compose');
  // 같은 저장소 파일은 한 번만 내려받음(187차 ⑦ 한 편짜리 원본을 장면마다 나눠 씀)
  const got = new Map<string, string>();
  const fetchKey = async (key: string) => { let f = got.get(key); if (!f) { f = `k${v.n}-${got.size}.mp4`; await writeFile(join(dir, f), await getObject(key)); got.set(key, f); } return f; };
  /** 271차 #811 사진 장면: 어떤 형식이든(HEIC·PNG…) 돌림 바로잡고 2200px 안 JPEG 로 */
  const stillKey = async (key: string, f: string) => { const sharp = (await import('sharp')).default;
    await writeFile(join(dir, f), await sharp(await getObject(key), { failOn: 'none' }).rotate().resize({ width: 2200, height: 2200, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer()); return f; };
  if (v.source && !v.scenes.length) { // 187차 ⑦ 한 편짜리 원본 → 길이를 재서 장면으로(자막 한 줄씩)
    const { mediaInfo } = await import('./video/ffmpeg'); const { syllables } = await import('./mktQuality');
    const info = await mediaInfo(join(dir, await fetchKey(v.source.key)));
    if (!info.video || !info.duration) throw new Error('원본 영상의 길이를 읽지 못했습니다');
    v.aspect = aspectOf(info.width, info.height, spec.aspect);
    v.scenes = splitClip(info.duration, v.source.lines, syllables).map((s) => ({ ...s, visualEn: '', screen: null, status: 'completed' as const, tries: 0, key: v.source!.key }));
  }
  const aspect = v.aspect ?? spec.aspect; const d = dimOf(aspect);
  const [brand] = b.brand_id ? await sql<{ name: string; color: string; video: any; facts: any }[]>`select name, color, video, facts from mkt_brands where id = ${b.brand_id}` : [];
  const kit = brand?.video ?? {};
  // 대표 10/25 22:20 결정 15-15: 끝 화면 행동 권유는 홈페이지 주소 대신 브랜드 사실 카드의 대표 전화(영상에서 주소는 누를 수 없음). 전화가 없으면 주소 아닌 문구만
  const end = endCtaOf(String(kit.cta || p.endCard?.cta || ''), String(brand?.facts?.phone ?? ''));
  const endCta = end.cta; if (end.note) notes.push(end.note);
  const scenes: ComposeScene[] = []; let screens = 0;
  const cardColor = kit.endColor || brand?.color || '#0F766E';
  for (const s of v.scenes) {
    let file: string;
    if (s.mode === 'card') { file = `c${v.n}-${s.k}.png`; await writeFile(join(dir, file), await (await import('./video/slidePlan')).cardPng(d, cardColor, s.k)); } // 398차: 그래픽 카드(브랜드 색 도형, 글자는 자막 엔진)
    else file = s.still ? await stillKey(s.key!, `p${v.n}-${s.k}.jpg`) : await fetchKey(s.key!);
    let screenPng: string | null = null;
    if (s.screen?.mediaId) {
      const img = await libBytes(b.tenant, s.screen.mediaId, /^image\//);
      if (img) { screenPng = `dev${v.n}-${s.k}.png`; await writeFile(join(dir, screenPng), await C.deviceMock(img.data, s.screen.device, d)); screens++; } else notes.push(`장면 ${s.k + 1} 화면 캡처를 찾지 못해 합성하지 않았습니다`);
    }
    // #254('배경만 있는 빈 장면'): 화면 캡처를 못 찾은 그래픽 카드 장면은 바탕만 남지 않게 큰 글자 장면으로
    scenes.push({ file, seconds: s.seconds, line: s.line, screenPng, start: s.start ?? 0, mode: s.mode, big: (!!s.big || s.mode === 'card') && !screenPng });
  }
  await mkdir(join(dir, 'fonts'), { recursive: true }); let family = 'Noto Sans KR';
  const font = await libBytes(b.tenant, kit.fontFileId, /font|\.(otf|ttf)$/i);
  if (font) {
    try { const fk: any = (await import('@pdf-lib/fontkit')).default; const name = fk.create(font.data)?.familyName; if (!name) throw new Error('이름 없음'); family = String(name).replace(/,/g, ' '); await writeFile(join(dir, 'fonts', /\.ttf$/i.test(font.name) ? 'brand.ttf' : 'brand.otf'), font.data); }
    catch { notes.push('브랜드 글꼴 파일을 읽지 못해 기본 글꼴(Noto Sans KR)로 넣었습니다'); family = 'Noto Sans KR'; }
  }
  if (family === 'Noto Sans KR') await copyFile(join(process.cwd(), 'assets', 'fonts', 'NotoSansKR-Bold.otf'), join(dir, 'fonts', 'NotoSansKR-Bold.otf'));
  let logo: string | null = null;
  const lg = await libBytes(b.tenant, kit.logoFileId, /^image\//);
  if (lg) { logo = 'logo.png'; await writeFile(join(dir, logo), await C.logoPng(lg.data, d)); } else if (kit.logoFileId) notes.push('끝 화면 로고 파일을 찾지 못했습니다');
  lap('prep');
  const nar = await narrate(b, v, dir, notes);
  const bgm = await pickBgm(b, brand?.name ?? null, p.bgmId, dir, notes);
  lap('tts');
  const headline = kit.headline || p.endCard?.headline || brand?.name || '';
  const out = await C.composeVideo({ dir, aspect, scenes, narration: nar.list, bgm, font: { dir: 'fonts', family }, out: `out-${v.n}.mp4`, timeoutMs: Math.max(30_000, Math.min(250_000, o.deadline - Date.now())),
    end: { seconds: END_SEC, color: kit.endColor || brand?.color || '#111111', headline, cta: endCta, logoPng: logo } });
  lap('ffmpeg');
  // 209차 ⑦ 검수 기준 — 새로 만든 영상만(다시 합성은 예전 영상 그대로라 빼고)
  const checks = r.reuse ? null : videoChecks({ scenes: v.scenes, screens, subPct: out.subPct, end: { logo: !!logo, headline: !!String(headline).trim(), phone: PHONE.test(endCta) } });
  // 398차 #1024: 사진 영상(새 기준)은 렌더 뒤 자동 검사 — 자막 덮임 비율·자막 없는 구간·글자 크기·끝 카드 글자 크기·대본
  const slide = r.reuse?.slideshow && r.reuse?.gen ? (await import('./video/slidePlan')).slideChecks({ lines: v.scenes.map((x) => x.line), title: String(b.message ?? ''), cover: out.cover, maxGap: out.maxGap, subPct: out.subPct, endPct: out.endPct,
    photos: v.scenes.filter((x) => x.still && x.mode !== 'card').length, cards: v.scenes.filter((x) => x.mode === 'card' && !x.screen).length, screens }) : null;
  const data = await readFile(join(dir, out.file));
  const actor = await actorFor(b.created_by);
  const { saveGeneratedFile } = await import('./library');
  const reuse = r.reuse ?? null; // 187차 ⑦ 다시 합성 — 원본 영상·원장 줄을 meta 에(다시 합성 목록이 이 파일을 원본으로 다시 고르지 않게)
  const slides = !!reuse?.slideshow, screen = !!reuse?.screen; // 271차 #811 실제 사진 영상 · 273차 앱 화면 녹화 — 'AI 생성'·'다시 합성'이 아님
  const title = `${spec.label} 영상${b.quantity > 1 ? ` ${v.n + 1}` : ''} — ${String(b.message).slice(0, 30)}${slides ? (reuse?.gen ? ' (그래픽·사진)' : ' (실제 사진)') : screen ? ' (화면 녹화)' : reuse ? ' (다시 합성)' : ''}`;
  const f = await saveGeneratedFile(actor, { fileName: `${title.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 80)}.mp4`, mime: 'video/mp4', data, title, folder: '마케팅', tags: ['제작의뢰실', ...(slides ? [reuse?.gen ? '그래픽·사진' : '실제 사진', '합성'] : screen ? ['화면 녹화', '합성'] : ['AI 생성', '합성', ...(reuse ? ['다시 합성'] : [])])], source: 'ai', space: 'marketing',
    meta: { video: { pipeline: 'v2', scenes: v.scenes.length, duration: out.duration, narration: nar.provider, bgm: bgm?.title ?? null, font: family, ...(reuse ? { reuse: { ledger: reuse.ledger, from: v.origin ?? v.source?.fileId ?? null } } : {}) } } });
  lap('save');
  return { mediaId: f.id, duration: out.duration, notes: [...notes, ...out.notes], audio: { narration: nar.provider, chars: nar.chars, bgm: bgm?.title ?? null }, endCta, checks, slide, speed: out.speed };
}

const PHONE = /\d{2,4}-\d{3,4}|\d{8,11}/;
/** 209차 #666 ⑦ 하이링크 검수 기준(릴스·쇼츠 5컷판, docs/handoff/HILINK_VIDEO_REVIEW_2026-10-25.md §5 ⑦): 정면 컷 · 실제 화면 · 어두운 장면 · 자막 크기 · 끝 화면(로고·한 줄·전화).
 *  미달은 fails 에 — 승인함 '사람 검수 필요' 이유. 어두운 장면은 장면 검수 이유(다시 만든 뒤에도 어두우면)로 이미 올라가 fails 에는 안 넣음. 정면은 AI 가 본 장면이 있을 때만 셈 */
export type VideoChecks = { front: { n: number; need: number; known: boolean }; screens: { n: number; need: number }; dark: number; subPct: number | null; end: { logo: boolean; headline: boolean; phone: boolean }; fails: string[] };
export function videoChecks(o: { scenes: { qa?: SceneQa | null }[]; screens: number; subPct: number | null; end: { logo: boolean; headline: boolean; phone: boolean } }): VideoChecks {
  const known = o.scenes.some((s) => s.qa?.checked); const front = o.scenes.filter((s) => s.qa?.front).length; const need = o.scenes.length >= 4 ? 2 : 1;
  const dark = o.scenes.filter((s) => (s.qa?.issues ?? []).includes('어두운 화면')).length;
  const fails: string[] = [];
  if (known && front < need) fails.push(`주인공 정면 컷 ${front}/${need}(첫 장면·마지막 장면은 정면)`);
  if (o.screens < 1) fails.push("실제 화면 0곳 — 자료실 '영상 화면 캡처'를 한 장면 이상");
  if (o.subPct !== null && o.subPct < 5) fails.push(`자막 글자가 작음(짧은 변의 ${o.subPct}% — 장면 대사를 줄이면 커짐)`);
  const miss = [!o.end.logo && '로고', !o.end.headline && '한 줄', !o.end.phone && '전화번호'].filter(Boolean);
  if (miss.length) fails.push(`끝 화면에 ${miss.join('·')} 없음(브랜드 키트·사실 카드)`);
  return { front: { n: front, need, known }, screens: { n: o.screens, need: 1 }, dark, subPct: o.subPct, end: o.end, fails };
}

/** 검수·합성 한 걸음(합성 함수에서). 잠금(renderAt 6분)으로 동시에 둘이 돌지 않게, 시간이 모자라면 다음 호출이 남은 편을 이어받는다 */
export async function renderStep(briefId: string, budgetMs = Number(process.env.VIDEO_RENDER_BUDGET_MS ?? 230_000)): Promise<{ status: string; stage?: string; mediaIds?: string[]; errors?: string[]; deferred?: boolean }> {
  const t0 = Date.now(); const sql = db();
  const [b] = await sql<any[]>`update mkt_briefs set result = result || jsonb_build_object('renderAt', now(), 'renderTries', coalesce((result->>'renderTries')::int, 0) + 1) where id = ${briefId} and status = 'generating' and result->>'pipeline' = 'v2' and result->>'stage' in ('qa', 'render')
    and coalesce((result->>'renderAt')::timestamptz, 'epoch') < now() - interval '6 minutes' returning *`;
  if (!b) { const [x] = await sql<any[]>`select status, result from mkt_briefs where id = ${briefId}`; return { status: x?.status ?? 'missing', stage: x?.result?.stage, mediaIds: x?.result?.mediaIds }; }
  const r = b.result; const spec = KIND_SPEC[b.kind];
  // 324차: 시작 횟수(renderTries)·시작/오류 기록(renderLog, 최근 8번) — 몇 번 시작했는지·어디서 끊겼는지 의뢰 행만 봐도 보이게. 너무 많이 시작했으면 실패 처리
  const tries = Number(r.renderTries ?? 1); const log: RenderLogEntry[] = Array.isArray(r.renderLog) ? r.renderLog.slice(-7) : [];
  if (tries > RENDER_MAX_TRIES) {
    const last = [...log].reverse().find((x) => x.error)?.error ?? (r.variants as V2Variant[]).find((v) => v.renderError)?.renderError;
    const msg = `합성을 ${tries - 1}번 시작했지만 끝내지 못해 멈춤 처리${last ? ` — 마지막 오류: ${last}` : ''}`.slice(0, 500);
    await save(briefId, { ...r, stage: 'failed', renderAt: null, errors: [...(r.errors ?? []), msg].slice(-30) }, { status: 'failed', error: msg });
    return { status: 'failed', stage: 'failed', errors: [msg] };
  }
  const entry: RenderLogEntry = { at: new Date().toISOString(), inst: INSTANCE, up: Math.round((Date.now() - BOOT) / 1000) }; log.push(entry); r.renderLog = log;
  let lock: Awaited<ReturnType<typeof acquireRender>> | null = null;
  const dir = await mkdtemp(join(tmpdir(), 'mkt-v2-'));
  let finished = false;
  try {
    const { getObject } = await import('./storage');
    if (r.stage === 'qa') {
      const { qaScenes } = await import('./video/qa'); const errors: string[] = [...(r.errors ?? [])]; let again = 0;
      for (const v of r.variants as V2Variant[]) {
        if (v.error) continue;
        const todo = v.scenes.filter((s) => s.status === 'completed' && !s.qa);
        if (!todo.length) continue;
        const clips = [];
        for (const s of todo) { const file = `q${v.n}-${s.k}.mp4`; await writeFile(join(dir, file), await getObject(s.key!)); clips.push({ k: s.k, file, seconds: s.seconds, visual: s.visualEn }); }
        const res = await qaScenes(b.tenant, b.created_by, dir, clips);
        for (const s of todo) {
          s.qa = res.get(s.k) ?? { checked: false, ok: false, issues: ['검수 결과 없음'] };
          if (s.qa.checked && !s.qa.ok && (s.regens ?? 0) < QA_REGEN) {
            s.regens = (s.regens ?? 0) + 1; s.lastIssues = s.qa.issues; s.prevKey = s.key; s.key = null; s.qa = null;
            await submitScene(s, b.prompt ?? {}, spec.aspect, r.model, errors, (s.lastIssues ?? []).map((x) => FIX_EN[x] ?? x), r.cast);
            again++;
          }
        }
        r.errors = errors.slice(-30); await save(briefId, r);
      }
      if (again) { await save(briefId, { ...r, stage: 'clips', renderAt: null, pollAt: null }); finished = true; return { status: 'generating', stage: 'clips' }; }
      r.stage = 'render'; await save(briefId, r);
    }
    if ((r.variants as V2Variant[]).some((v) => !v.error && !v.mediaId)) {
      // 326차: 같은 인스턴스에서 합성은 하나씩 — 남은 시간(예산 - 120초) 안에 차례가 안 오면 시작 횟수를 되돌리고 다음 정기 실행에
      lock = await acquireRender(Math.max(0, t0 + budgetMs - 120_000 - Date.now()));
      entry.busy = lock.busy; if (lock.waited) entry.wait = lock.waited;
      if (!lock.ok) {
        entry.ms = Date.now() - t0; entry.skipped = '같은 함수에서 다른 합성이 진행 중이라 차례가 안 와 넘김 — 다음 정기 실행에서';
        await sql`update mkt_briefs set result = (result - 'renderAt') || jsonb_build_object('renderTries', greatest(coalesce((result->>'renderTries')::int, 1) - 1, 0), 'renderLog', ${sql.json(log as never)}) where id = ${briefId}`;
        finished = true; return { status: 'generating', stage: r.stage, deferred: true };
      }
    }
    const steps: Record<string, number> = {}; entry.steps = steps;
    for (const v of r.variants as V2Variant[]) {
      if (v.error || v.mediaId) continue;
      if (Date.now() - t0 > budgetMs - 90_000) break; // 남은 편은 다음 호출에서
      try { const o = await renderVariant(b, r, v, dir, { deadline: t0 + RENDER_HARD_MS, steps }); v.mediaId = o.mediaId; v.duration = o.duration; v.notes = o.notes; v.checks = o.checks; v.slide = o.slide; v.renderError = null; r.audio = o.audio; r.endCta = o.endCta; entry.speed = o.speed; }
      catch (e: any) {
        v.renderTries = (v.renderTries ?? 0) + 1; v.renderError = String(e?.message ?? e).slice(0, 300); if (v.renderTries >= 2) v.error = `합성 실패: ${v.renderError}`;
        // 326차(로컬 11/02 ③: 오류 기록에 mkt:render 가 없음): 편 단위 합성 실패도 오류 기록(error_logs)에 — 의뢰 행을 안 열어도 운영 화면에서 보이게
        await (await import('./log')).logError('mkt:render', e, { briefId, variant: v.n, tries: v.renderTries, start: tries, inst: INSTANCE, up: entry.up, busy: entry.busy ?? false, wait: entry.wait ?? 0, steps, ms: Date.now() - t0 }).catch(() => {});
      }
      await save(briefId, r);
    }
    if ((r.variants as V2Variant[]).every((v) => v.error || v.mediaId)) { finished = true; entry.ms = Date.now() - t0; return await finalize(b, r); }
    return { status: 'generating', stage: r.stage };
  } catch (e: any) {
    entry.error = String(e?.message ?? e).slice(0, 300); // 324차: 어디서 끊겼는지 — 예전엔 흔적 없이 renderAt 만 지워져 '한 번도 안 돈 것'처럼 보였음
    await save(briefId, { ...r, errors: [...(r.errors ?? []), `합성 ${tries}번째 시작 오류: ${entry.error}`].slice(-30) }).catch(() => {});
    throw e;
  } finally {
    lock?.release();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    if (!finished) { entry.ms = Date.now() - t0; await sql`update mkt_briefs set result = (result - 'renderAt') || ${sql.json({ renderLog: log } as never)} where id = ${briefId}`.catch(() => {}); }
  }
}

/** 마무리: 새 버전(영상 n편) → 승인 대기, 검수에서 걸린 장면은 '사람 검수 필요'로 콘텐츠 근거에 남김, 크레딧 원장(재생성 포함 실제 초) */
async function finalize(b: any, r: any) {
  const sql = db(); const p = b.prompt ?? {};
  const variants = r.variants as V2Variant[]; const mediaIds = variants.map((v) => v.mediaId).filter((x): x is string => !!x);
  if (!mediaIds.length) {
    const msg = variants.map((v) => v.error).filter(Boolean).join(' / ').slice(0, 500) || '합성 실패';
    await save(b.id, { ...r, stage: 'failed', renderAt: null, errors: [...(r.errors ?? []), msg].slice(-30) }, { status: 'failed', error: msg }); // 324차: 사유를 error 칸과 result.errors 양쪽에
    return { status: 'failed', stage: 'failed', errors: [msg] };
  }
  const review = variants.flatMap((v) => v.mediaId ? v.scenes.filter((s) => s.qa && !s.qa.ok).map((s) => `${variants.length > 1 ? `${v.n + 1}편 ` : ''}장면 ${s.k + 1}: ${(s.qa!.issues ?? []).join(', ') || '검수 못 함'}`) : []);
  const checkFails = variants.flatMap((v) => v.mediaId ? (v.checks?.fails ?? []).map((f) => `${variants.length > 1 ? `${v.n + 1}편 ` : ''}${f}`) : []); // 209차 ⑦
  const issues = [...review, ...checkFails];
  const notes = [...new Set([...(r.notes ?? []), ...variants.flatMap((v) => v.notes ?? [])])];
  const actor = await actorFor(b.created_by);
  const { addVersion } = await import('./marketing');
  const scenesN = variants[0]?.scenes.length ?? 0; const reuse = r.reuse ?? null;
  // 187차 ⑦ 다시 합성: 새로 만든 것 없음(생성 크레딧 0) — 들어간 것만 정직하게(자막 줄이 있을 때만 '자막', 전화가 들어갔을 때만 '끝 화면 전화')
  const reuseNote = () => { const subs = variants.some((v) => v.scenes.some((x) => x.line.trim())); const tel = /\d{2,4}-\d{3,4}|\d{8,11}/.test(String(r.endCta ?? ''));
    const sv = variants[0]?.slide;
    return `${reuse?.slideshow && sv ? `그래픽·사진 영상(장면 ${scenesN}개 — 그래픽 카드 ${sv.cards} · 화면 캡처 ${sv.screens} · 품질 통과 실사 ${sv.photos} · 생성 비용 0)` : reuse?.slideshow ? `실제 사진 ${scenesN}장으로 만든 영상(생성 비용 0)` : reuse?.screen ? '앱 화면 녹화로 만든 영상(생성 비용 0)' : '기존 영상 새 방식으로 다시 합성(생성 크레딧 0)'} · ${[subs ? '자막' : '', tel ? '끝 화면 전화' : '끝 화면', r.audio?.narration ? '내레이션' : '', r.audio?.bgm ? '배경음' : ''].filter(Boolean).join('·')}`; };
  // 398차 #1024(대표 11/13): 사진 영상이 렌더 뒤 검사(자막 덮임·글자 크기·끝 카드·대본)에 걸리면 승인함에 올리지 않음 — 파일은 자료실에 남고 의뢰는 '검사 미달'로 끝(글은 '영상 시안 제작 중' 그대로 → 정기 실행이 다시 시도)
  const slideFails = variants.flatMap((v) => v.mediaId ? (v.slide?.fails ?? []) : []);
  if (reuse?.slideshow && slideFails.length) {
    const msg = `영상 검사 미달 — ${[...new Set(slideFails)].join(' · ')}`.slice(0, 500);
    await save(b.id, { ...r, stage: 'failed', mediaIds, slideFails, notes, renderAt: null, errors: [...(r.errors ?? []), msg].slice(-30) }, { status: 'failed', error: msg });
    return { status: 'failed', stage: 'failed', mediaIds, errors: [msg] };
  }
  if (reuse?.auto) { // 271차 #811 자동 제작 원고의 실제 사진 영상 — 새 판 없이 그 판에 붙임(주 묶음 초안은 초안 그대로)
    const attached = await (await import('./mktSlideshow')).attachAuto(b, reuse, mediaIds, reuseNote());
    await save(b.id, { ...r, stage: 'done', mediaIds, review, checkFails, notes, renderAt: null, attached }, { status: 'review', error: null });
    return { status: 'review', stage: 'done', mediaIds };
  }
  // 323차(로컬 11/02 ①): 보류 글에 사진 영상·화면 영상을 다시 붙여도 보류 그대로(사람이 다시 의뢰한 것 = 상태를 바꾸는 요청이 아님)
  const ver = await addVersion(actor, b.content_id, { body: p.caption ?? b.message, mediaIds, note: reuse ? reuseNote() : `제작의뢰실 영상 ${mediaIds.length}편(장면 ${scenesN}개 합성 · ${r.model}) · ${issues.length ? `사람 검수 필요 ${issues.length}곳` : 'AI 검수 통과'}` }, { keepHold: !!reuse });
  await sql`update mkt_contents set rationale = coalesce(rationale, '{}'::jsonb) || ${sql.json({ qa: { needsHuman: issues.length > 0, issues: issues.slice(0, 12), notes: notes.slice(0, 8), checks: variants.find((v) => v.checks)?.checks ?? null, at: new Date().toISOString() } } as never)} where id = ${b.content_id}`;
  if (reuse) { // 보관(10/25 전면 정리)했던 글이면 보관 표시를 지움 — 새 버전이 승인함에 올라감. 크레딧 원장은 그대로(새로 생성한 것 없음)
    await sql`update mkt_contents set quality = (coalesce(quality, '{}'::jsonb) - 'archived_from' - 'archived_at' - 'archived_reason' - 'archived_by') || ${sql.json({ reused: { at: new Date().toISOString(), ledger: reuse.ledger, version: (ver as any)?.version ?? null } } as never)} where id = ${b.content_id}`;
    await save(b.id, { ...r, stage: 'done', mediaIds, review, checkFails, notes, renderAt: null }, { status: 'review', error: variants.some((v) => v.error) ? variants.map((v) => v.error).filter(Boolean).join(' / ').slice(0, 500) : null });
    return { status: 'review', stage: 'done', mediaIds };
  }
  const planned = variants.reduce((a, v) => a + v.scenes.reduce((x, s) => x + s.seconds, 0), 0);
  const used = variants.reduce((a, v) => a + v.scenes.reduce((x, s) => x + s.seconds * Math.max(1, s.generated ?? 1), 0), 0); // 실패·검수 거절(nsfw)은 과금 안 됨 → 완성된 클립만 셈
  const kfN = variants.reduce((a, v) => a + v.scenes.reduce((x, s) => x + (s.kf?.generated ?? 0), 0), 0); // 209차 ⑤ 출연진 맞춘 첫 사진(이미지 장당)
  const credits = Math.round((Number(b.est_credits) * (planned ? used / planned : 1) + kfN * (Number(r.cast?.imageCredits) || 0)) * 10) / 10;
  const [c] = await sql<{ title: string }[]>`select title from mkt_contents where id = ${b.content_id}`;
  await sql`insert into mkt_credit_ledger (tenant, content_id, version, kind, credits, note, created_by, title) values (${b.tenant}, ${b.content_id}, ${(ver as any)?.version ?? 2}, 'generate_video', ${credits},
    ${`제작의뢰실 영상 · ${r.model} · 생성 ${used}초${used > planned ? `(다시 만든 ${used - planned}초 포함)` : ''}${kfN ? ` · 출연진 첫 사진 ${kfN}장` : ''}`}, ${b.created_by}, ${c?.title ?? ''})`;
  await save(b.id, { ...r, stage: 'done', mediaIds, review, checkFails, notes, renderAt: null, usedSeconds: used }, { status: 'review', error: variants.some((v) => v.error) ? variants.map((v) => v.error).filter(Boolean).join(' / ').slice(0, 500) : null });
  return { status: 'review', stage: 'done', mediaIds };
}

/** 제작의뢰실 화면용 진행 요약 */
export function v2Progress(r: any) {
  if (r?.pipeline !== 'v2') return null;
  const vs: V2Variant[] = r.variants ?? []; const scenes = vs.flatMap((v) => v.scenes ?? []);
  const done = scenes.filter((s) => s.status === 'completed').length; const again = scenes.filter((s) => (s.regens ?? 0) > 0 && s.status !== 'completed').length;
  const kf = scenes.filter((s) => s.status === 'keyframe').length; // 209차 ⑤
  const reuse = !!r.reuse; // 187차 ⑦ 기존 영상 다시 합성(새로 만들지 않음)
  const label = ({ clips: `장면 만드는 중 ${done}/${scenes.length}${kf ? ` · 출연진 맞춘 첫 사진 ${kf}` : ''}${again ? ` · 검수에 걸려 다시 만드는 장면 ${again}` : ''}`, qa: 'AI 검수 중(외국어 글자·외국인·깨진 화면·밝기·정면)', render: reuse ? '기존 영상 다시 합성 중(자막·소리·끝 화면)' : '합성 중(이어 붙이기·자막·소리·끝 화면)', done: '완료', failed: '실패' } as Record<string, string>)[r.stage] ?? r.stage;
  return { stage: r.stage, label, done, total: scenes.length, review: r.review ?? [], checkFails: r.checkFails ?? [], notes: r.notes ?? [], audio: r.audio ?? null, reuse, cast: r.cast?.mode ?? null,
    tries: Number(r.renderTries ?? 0), kick: r.kickStatus ?? null, kickAt: r.kickAt ?? null, log: Array.isArray(r.renderLog) ? r.renderLog.slice(-3) : [], // 324차: 몇 번 시작했는지·직후 호출 결과·최근 시작 기록
    checks: vs.find((v) => v.checks)?.checks ?? null,
    variants: vs.map((v) => ({ n: v.n, mediaId: v.mediaId ?? null, duration: v.duration ?? null, error: v.error ?? null, renderError: v.renderError ?? null,
      scenes: v.scenes.map((s) => ({ k: s.k, seconds: Math.round(s.seconds * 10) / 10, line: s.line, status: s.status, screen: !!s.screen, regens: s.regens ?? 0, qa: s.qa ?? null, beat: s.beat ?? null, kf: s.kf ? s.kf.status : null, castOff: !!s.castOff })) })) };
}
