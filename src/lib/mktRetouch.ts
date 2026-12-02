import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from './db';
import { isAdmin } from './access';
import { assertSpace } from './spaces';
import { badRequest, forbidden, notFound } from './errors';
import { audit } from './log';
import { tenantOf, type SessionUser } from './types';

/**
 * 12/01 대표 승인 '재변환 시험'(하이링크 실사 3장 + 영상 1편, 합계 $3 안 — 이미 충전된 Higgsfield API 잔액에서).
 * 관리자 전용 수동 길 — 회사 설정 재변환은 기본 꺼짐 그대로, 정기 실행·자동 제작은 이 길을 부르지 않음.
 *  · 사진: 자료실 사진 + 방식(사람 지우기·시설 채우기·프리미엄 리뉴얼) + 편집 모델(문서 확인: Qwen Image 3 Edit · Grok Image 2.0, 입력 칸 image_urls)
 *    → 결과를 자료실 '마케팅/AI 보정'에 새 파일(원본 id·방식·모델·지시문·예상 달러) — 원본은 그대로. 시설 채우기 = '연출 컷' 꼬리표(대표 12/01 05:20: 막지 않고 기록만)
 *  · 영상: 보정 결과 1장을 시작 장면으로 Kling 3.0 Turbo 이미지→영상(image_url, 5초, 1080p). 이 모델은 비율 칸이 없고(문서 확인 12/02) 결과가 시작 사진 비율을 따름
 *    (12/02 로컬: 3:4 사진 → 1244×1660 영상) → 고른 비율(기본 9:16 = 릴스·쇼츠)로 시작 사진을 가운데 자른 뒤 보냄, '원본 비율'이면 그대로
 *  · 안전장치: 실행 전 Higgsfield 예상 금액(/estimate)을 읽어 이 시험 길의 누적(실패·재시도 포함)이 $3 를 넘으면 거절
 */
export const TRIAL_CAP_USD = 3;
const KEY = 'mkt_retouch_trial';
const FOLDER = '마케팅/AI 보정';
export const METHODS = {
  remove_people: { label: '사람 지우기', prompt: 'Remove every person from this photo. Keep the room, equipment, furniture, lighting and camera angle exactly the same, and fill the removed areas naturally with the background.' },
  fill: { label: '시설 채우기', prompt: 'Keep this exact place. Make the space look fully equipped and well organized: add realistic movable equipment and furnishings only on empty floor areas where they fit. Do not add or change anything on the ceiling or walls. Remove any people.' },
  premium: { label: '프리미엄 리뉴얼', prompt: 'Keep the same place and design. Upgrade only the photo quality to premium advertising level: bright balanced lighting, clean and tidy surfaces, natural colors, sharp details, no noise or blur. Do not redesign the space. Remove any people.' },
  // 12/02 대표 승인 '광고 리뉴얼(강)': 프리미엄 리뉴얼 결과가 원본과 거의 같아(로컬 c1d60e88 판 3) 한 단계 강하게 — 구도·고정물 유지(KEEP)는 그대로, 결과에 서버 색 보정(gradeStrong)
  premium_strong: { label: '광고 리뉴얼(강)', prompt: 'Re-shoot this exact place as a premium advertising photograph by a professional interior photographer. Keep the exact camera position, framing, layout and every fixed object. Strongly improve: professional lighting with soft warm highlights and gentle shadows for depth, balanced exposure without blown highlights, rich but natural color grading, crisp detail, polished floors and metal surfaces with clean reflections. Remove clutter, loose cables, tape, stains and paper notices taped to surfaces; keep permanent signs and standing signboards where they are. No people.' },
} as const;
// 12/01 로컬 시험(가로 원본에 3:4 → 장면을 다시 짜서 입간판·유리문·게이트 배치가 달라짐): 구도·고정물 유지를 모든 방식에 세게
export const KEEP = 'Keep the exact camera position, angle, framing and composition of the original photo. Do not move, remove, replace or redesign walls, ceiling, floor, windows, glass doors, doors, gates, turnstiles, signs or standing signboards; every fixed object stays exactly where it is.';
// 12/03 데스크톱 B: '글자·로고 없음'이 '있던 간판·기기 글자도 지움'으로 읽혀 KEEP(간판 그대로)과 부딪힘 → 새로 넣지만 않게
export const TAIL = 'Photorealistic photograph. Do not add any new text, letters, numbers, logos or watermarks. Not an illustration or 3D render.';
/** 12/03 데스크톱 B①(대표 '다른 업체 이름이 보이지 않도록'): 보정 지시문(기본·강 모두)에 — 다른 회사 이름·제품·모델명 글자·로고는 지워 무지 화면·무지 표면으로,
 *  얼굴 인식 단말기 화면은 글자 없는 얼굴 인식 안내 화면으로. 우리 표기(이 회사 브랜드 이름·다른 표기)는 그대로. PROMPT_V = 이 지시문이 든 보정(예전 보정본은 원본에서 다시) */
export const PROMPT_V = 2;
export function eraseLine(ours: string[]) {
  const keep = [...new Set(ours.map((x) => x.trim()).filter((x) => [...x].length >= 2 && /^[\p{L}\p{N}\s\-.&·]+$/u.test(x)))].slice(0, 12);
  return 'Erase every third-party company name, product name, model name and logo printed on devices, terminal and kiosk bodies and screens, fitness equipment, machines, clothing and packaging; leave those areas as clean plain surfaces or blank screens in the same color and material.'
    + ' A face-recognition terminal or kiosk display shows a simple neutral face-scan guide screen (a plain face outline, no words).'
    + (keep.length ? ` Keep these own brand marks exactly as they are wherever they already appear: ${keep.join(', ')}.` : '');
}
/** 이 회사 모든 브랜드 이름·다른 표기(사진 속 '우리' 표기) */
export async function oursOf(tenant: string): Promise<string[]> {
  const [b] = await db()<{ id: string }[]>`select id from mkt_brands where tenant = ${tenant} order by created_at limit 1`;
  return b ? ((await (await import('./mktAutoVisual')).photoRule(tenant, b.id)).ours ?? []) : [];
}
/** 12/03 데스크톱 C6: 원본 | 보정 나란히 한 장(서버 그리기 0원) — 자료실 '마케팅/AI 보정'에 같이 둠 */
export async function compareSheet(before: Buffer, after: Buffer): Promise<Buffer> {
  const sharp = (await import('sharp')).default; const D = await import('./mktCarouselDraw');
  const box = 900, gap = 24, pad = 24, band = 96;
  const fitIn = (b: Buffer) => sharp(b).rotate().resize(box, box, { fit: 'inside' }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
  const [A, B] = await Promise.all([fitIn(before), fitIn(after)]);
  const W = pad * 2 + box * 2 + gap; const H = band + pad + Math.max(A.info.height, B.info.height);
  const f = await D.fonts(); const { ImageResponse } = await import('next/og');
  const lab = (t: string, left: number, bg: string) => D.h({ position: 'absolute', left, top: 22, height: 56, padding: '0 24px', borderRadius: 999, background: bg, color: '#FFFFFF', fontSize: 30, fontWeight: 700, alignItems: 'center' }, t);
  const el = D.h({ position: 'relative', width: W, height: band, fontFamily: 'Noto Sans KR' }, [lab('원본', pad, '#4B5563'), lab('AI 보정', pad + box + gap, '#111827')]);
  const top = Buffer.from(await new ImageResponse(el as never, { width: W, height: band, fonts: [{ name: 'Noto Sans KR', data: f.bold, weight: 700, style: 'normal' }] }).arrayBuffer());
  return sharp({ create: { width: W, height: H, channels: 3, background: '#FFFFFF' } }).composite([{ input: top, left: 0, top: 0 },
    { input: A.data, left: pad + Math.round((box - A.info.width) / 2), top: band }, { input: B.data, left: pad + box + gap + Math.round((box - B.info.width) / 2), top: band }]).jpeg({ quality: 88 }).toBuffer();
}
// 12/01 로컬(영상 예상 금액을 못 읽음): 공급자 응답을 못 읽을 때만 쓰는 보수 단가 — 실제 확인값(사진 $0.075~0.09 · Kling 3 Turbo 서버 표 $0.12/초)보다 높게 잡아 누적 $3 상한이 지켜지게
// 12/02 콘솔 실측(영상 5초 1080p 두 번 모두 $0.52 = 초당 $0.104) → 영상은 실측 × 1.2 = $0.125/초
export const FALLBACK_USD = { image: 0.15, videoPerSec: 0.125 } as const;
/** '광고 리뉴얼(강)' 결과에 서버 색 보정(0원): 대비 +6% · 채도 +10% · 밝기 +3% · 약한 선명 */
export async function gradeStrong(buf: Buffer): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  return sharp(buf).rotate().linear(1.06, -128 * 0.06).modulate({ brightness: 1.03, saturation: 1.1 }).sharpen({ sigma: 0.8 }).jpeg({ quality: 92 }).toBuffer();
}
export const EDIT_MODELS = {
  'alibaba/qwen-image-3/edit': { label: 'Qwen Image 3 Edit', aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] },
  'xai/grok-imagine-image-2.0': { label: 'Grok Image 2.0', aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] },
} as const;
export const VIDEO_MODEL = 'kling-video/v3.0-turbo/image-to-video';
type Run = { id: string; kind: 'image' | 'video'; at: string; by: string; fileId: string; method?: keyof typeof METHODS; model: string; aspect?: string; seconds?: number;
  estUsd: number; estFrom?: 'api' | 'fallback'; estRaw?: string; requestId?: string; statusUrl?: string; status: 'generating' | 'done' | 'failed'; resultId?: string | null; error?: string | null; prompt: string };
type State = { spentUsd: number; runs: Run[] };

async function load(): Promise<State> {
  const [r] = await db()<{ value: State }[]>`select value from app_settings where key = ${KEY}`;
  return { spentUsd: Number(r?.value?.spentUsd ?? 0), runs: Array.isArray(r?.value?.runs) ? r.value.runs : [] };
}
async function save(s: State, by: string | null) {
  await db()`insert into app_settings (key, value, updated_by) values (${KEY}, ${db().json(s as never)}, ${by}) on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
}
/** 우리 회사(내부) 관리자만 — 플랫폼 Higgsfield 잔액을 쓰므로 고객사는 안 됨 */
async function guard(u: SessionUser) {
  await assertSpace(u, 'marketing');
  if (!isAdmin(u)) throw forbidden('재변환 시험은 관리자만 할 수 있습니다');
  const s = await (await import('./mktAuto')).settingsOf(tenantOf(u));
  if (!s.internal) throw notFound();
}
export const nearest = (want: string, list: readonly string[]) => {
  const r = (a: string) => { const [w, h] = a.split(':').map(Number); return w / h; };
  return list.reduce((b, a) => (Math.abs(Math.log(r(a) / r(want))) < Math.abs(Math.log(r(b) / r(want))) ? a : b));
};
/** 사진을 비율(예 '9:16')에 맞게 가운데 자름 — 회전 정보 먼저 반영, 긴 변 2160px 까지(영상 1080p 에 충분) */
export async function cropTo(data: Buffer, aspect: string): Promise<{ data: Buffer; mime: string; width: number; height: number }> {
  const sharp = (await import('sharp')).default;
  const [aw, ah] = aspect.split(':').map(Number); const want = aw / ah;
  const oriented = await sharp(data).rotate().jpeg({ quality: 95 }).toBuffer();
  const md = await sharp(oriented).metadata();
  const w = md.width ?? 0; const h = md.height ?? 0;
  if (!w || !h) throw badRequest('사진 크기를 읽지 못했습니다');
  const cw = w / h > want ? Math.round(h * want) : w; const ch = w / h > want ? h : Math.round(w / want);
  const out = await sharp(oriented).extract({ left: Math.floor((w - cw) / 2), top: Math.floor((h - ch) / 2), width: cw, height: ch })
    .resize({ width: 2160, height: 2160, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true });
  return { data: out.data, mime: 'image/jpeg', width: out.info.width, height: out.info.height };
}
export async function libImage(u: SessionUser, id: string) {
  const { libBytes } = await import('./mktVideo');
  const [f] = await db()<{ id: string; title: string; mime_type: string; meta: any }[]>`select id, coalesce(nullif(title, ''), file_name) as title, mime_type, meta from library_files where id = ${id} and tenant = ${tenantOf(u)} and deleted_at is null`;
  if (!f) throw notFound('자료실 사진을 찾을 수 없습니다');
  if (!/^image\//.test(f.mime_type)) throw badRequest('사진 파일만 됩니다');
  const b = await libBytes(tenantOf(u), id, /^image\//);
  if (!b) throw badRequest('사진을 읽지 못했습니다');
  return { ...f, data: b.data as Buffer, mime: f.mime_type };
}

export async function trialView(u: SessionUser) {
  await guard(u);
  const s = await load();
  return { capUsd: TRIAL_CAP_USD, spentUsd: Math.round(s.spentUsd * 1000) / 1000, leftUsd: Math.max(0, Math.round((TRIAL_CAP_USD - s.spentUsd) * 1000) / 1000),
    methods: Object.entries(METHODS).map(([k, v]) => ({ key: k, label: v.label })), models: Object.entries(EDIT_MODELS).map(([k, v]) => ({ key: k, label: v.label })),
    runs: [...s.runs].reverse().slice(0, 30) };
}

export const trialInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('image'), fileId: z.string().uuid(), method: z.enum(['remove_people', 'fill', 'premium', 'premium_strong']), model: z.enum(['alibaba/qwen-image-3/edit', 'xai/grok-imagine-image-2.0']), aspect: z.enum(['auto', '1:1', '3:4', '9:16', '4:3', '16:9']).default('auto') }), // auto = 원본에 가장 가까운 비율(12/01 로컬 제안)
  z.object({ action: z.literal('video'), fileId: z.string().uuid(), seconds: z.number().int().min(3).max(10).default(5), aspect: z.enum(['9:16', 'auto', '1:1', '16:9']).default('9:16') }),
  z.object({ action: z.literal('check'), runId: z.string().uuid() }),
]);
export async function trialAct(u: SessionUser, i: z.infer<typeof trialInput>) {
  await guard(u);
  const H = await import('./higgsfield');
  if (i.action === 'check') return checkRun(u, i.runId);
  const s = await load();
  const src = await libImage(u, i.fileId);
  // 영상은 시작 사진 비율이 곧 영상 비율 — 고른 비율로 가운데 자른 사진을 보냄(자료실 원본은 그대로)
  const start = i.action === 'video' && i.aspect !== 'auto' ? await cropTo(src.data, i.aspect) : { data: src.data, mime: src.mime };
  const up = await H.hfUploadImage(start.data, start.mime);
  if (!up.ok) throw badRequest(up.error === 'not_configured' ? 'Higgsfield 연동이 꺼져 있습니다(플랫폼 운영 › 생성 연동)' : `사진 올리기 실패: ${up.error}`);
  let path: string; let body: Record<string, unknown>; let prompt: string;
  if (i.action === 'image') {
    const m = EDIT_MODELS[i.model];
    prompt = `${METHODS[i.method].prompt}\n${KEEP}\n${eraseLine(await oursOf(tenantOf(u)))}\n${TAIL}`;
    path = i.model;
    let want: string = i.aspect;
    if (i.aspect === 'auto') { // 원본 가로·세로(사진 회전 정보 반영)에 가장 가까운 비율
      const md = await (await import('sharp')).default(src.data).metadata().catch(() => null);
      let w = md?.width ?? 3; let h = md?.height ?? 4; if ((md?.orientation ?? 1) >= 5) [w, h] = [h, w];
      want = `${w}:${h}`;
    }
    body = i.model === 'alibaba/qwen-image-3/edit'
      ? { prompt, image_urls: [up.url], aspect_ratio: nearest(want, m.aspects), resolution: '2k' }
      : { prompt, image_urls: [up.url], aspect_ratio: nearest(want, m.aspects), resolution: '2k', quality: 'medium' };
  } else {
    prompt = 'Slow cinematic camera push-in on this exact place, subtle natural light movement, calm and premium mood. No people appear. No text, letters or logos.';
    path = VIDEO_MODEL;
    body = { image_url: up.url, prompt, duration: i.seconds, resolution: '1080p' };
  }
  const est = await H.hfEstimateUsd(path, body);
  // 12/01 로컬: 응답은 왔는데 금액을 못 읽으면(영상 모델) 보수 단가로 대신 셈 + 원문 앞부분을 기록(다음에 형식을 맞추게) · 연결·요청 오류면 그대로 거절
  if (!est.ok && !est.unreadable) throw badRequest(`예상 금액을 못 읽어 실행하지 않았습니다: ${est.error}`);
  const estUsd = est.ok ? est.usd : i.action === 'video' ? FALLBACK_USD.videoPerSec * i.seconds : FALLBACK_USD.image;
  const estMore = est.ok ? { estFrom: 'api' as const } : { estFrom: 'fallback' as const, estRaw: est.raw ?? '' };
  if (s.spentUsd + estUsd > TRIAL_CAP_USD + 1e-9) throw badRequest(`재변환 시험 누적 한도 $${TRIAL_CAP_USD} 를 넘습니다(지금 $${s.spentUsd.toFixed(3)} + 이번 약 $${estUsd.toFixed(3)}${est.ok ? '' : ' — 예상 금액을 못 읽어 보수 단가'})`);
  const id = randomUUID();
  const sub = await H.hfSubmitRaw(path, body, id);
  const run: Run = { id, kind: i.action, at: new Date().toISOString(), by: u.id, fileId: i.fileId, model: path, estUsd, ...estMore, prompt,
    ...(i.action === 'image' ? { method: i.method, aspect: String(body.aspect_ratio) } : { seconds: i.seconds, aspect: i.aspect === 'auto' ? '원본 비율' : `${i.aspect} 가운데 자르기` }),
    ...(sub.ok ? { requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'generating' as const } : { status: 'failed' as const, error: sub.error }) };
  // 실패해도 예상 금액은 누적에 넣음(요청이 실제로 접수됐는지 모를 수 있음 — 보수적으로)
  await save({ spentUsd: s.spentUsd + estUsd, runs: [...s.runs, run].slice(-100) }, u.id);
  await audit(db(), u.id, 'mkt.retouch_trial', 'library_file', i.fileId, { tenant: tenantOf(u), run: id, kind: i.action, method: run.method ?? null, model: path, estUsd, estFrom: estMore.estFrom, ok: sub.ok }).catch(() => {});
  if (!sub.ok) throw badRequest(`생성 요청 실패: ${sub.error}`);
  return checkRun(u, id, i.action === 'image' ? 40000 : 3000);
}

/** 상태 확인 → 완료면 결과를 자료실에 저장(원본은 그대로) */
async function checkRun(u: SessionUser, runId: string, waitMs = 0) {
  const H = await import('./higgsfield');
  const until = Date.now() + waitMs; let delay = 1500;
  for (;;) {
    const s = await load(); const run = s.runs.find((r) => r.id === runId);
    if (!run) throw notFound('시험 기록이 없습니다');
    if (run.status !== 'generating') return { run, ...(await trialView(u)) };
    const st = await H.hfStatus(run.requestId!, run.statusUrl);
    if (st.ok && H.HF_TERMINAL.has(st.status)) {
      if (st.status === 'completed' && st.urls[0]) {
        try { run.resultId = await saveResult(u, run, st.urls[0]); run.status = 'done'; }
        catch (e: any) { run.status = 'failed'; run.error = String(e?.message ?? e).slice(0, 200); }
      } else { run.status = 'failed'; run.error = st.error ?? st.status; }
      const fresh = await load();
      await save({ ...fresh, runs: fresh.runs.map((r) => (r.id === run.id ? run : r)) }, u.id);
      return { run, ...(await trialView(u)) };
    }
    if (Date.now() + delay > until) return { run, ...(await trialView(u)) };
    await new Promise((r) => setTimeout(r, delay)); delay = Math.min(5000, delay * 1.5);
  }
}

async function saveResult(u: SessionUser, run: Run, url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`결과 내려받기 실패 ${res.status}`);
  const raw = Buffer.from(await res.arrayBuffer());
  if (raw.length > 80 * 1024 * 1024) throw new Error('결과 파일이 너무 큽니다');
  const [src] = await db()<{ title: string }[]>`select coalesce(nullif(title, ''), file_name) as title from library_files where id = ${run.fileId}`;
  const base = String(src?.title ?? '사진').replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 50) || '사진';
  const { saveGeneratedFile } = await import('./library');
  const staged = run.method === 'fill';
  const label = run.kind === 'video' ? '영상' : METHODS[run.method!].label;
  const meta = { retouch: { from: run.fileId, kind: run.kind, method: run.method ?? null, model: run.model, estUsd: run.estUsd, runId: run.id, at: new Date().toISOString(), ...(staged ? { staged: true } : {}) } };
  const tags = ['AI 보정', ...(staged ? ['연출 컷'] : []), ...(run.kind === 'video' ? ['AI 영상'] : [])];
  if (run.kind === 'video') {
    const f = await saveGeneratedFile(u, { fileName: `${base} — AI 보정 영상.mp4`, mime: 'video/mp4', data: raw, title: `${base} — AI 보정 영상`, folder: FOLDER, tags, description: `재변환 시험(이미지→영상, ${run.model}) · 원본 사진 보존`, source: 'ai_ref', space: 'marketing', meta });
    return f.id;
  }
  const sharp = (await import('sharp')).default;
  const data = run.method === 'premium_strong' ? await gradeStrong(raw) : await sharp(raw).rotate().jpeg({ quality: 92 }).toBuffer();
  const f = await saveGeneratedFile(u, { fileName: `${base} — ${label}.jpg`, mime: 'image/jpeg', data, title: `${base} — ${label}`, folder: FOLDER, tags,
    description: `재변환 시험(${label}${staged ? ' · 연출 컷' : ''}, ${EDIT_MODELS[run.model as keyof typeof EDIT_MODELS]?.label ?? run.model}) · 원본 사진 보존`, source: 'ai_ref', space: 'marketing', meta });
  return f.id;
}
