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
 *  · 영상: 보정 결과 1장을 시작 장면으로 Kling 3.0 Turbo 이미지→영상(image_url, 5초, 1080p — 화면 비율은 사진을 따름)
 *  · 안전장치: 실행 전 Higgsfield 예상 금액(/estimate)을 읽어 이 시험 길의 누적(실패·재시도 포함)이 $3 를 넘으면 거절
 */
export const TRIAL_CAP_USD = 3;
const KEY = 'mkt_retouch_trial';
const FOLDER = '마케팅/AI 보정';
export const METHODS = {
  remove_people: { label: '사람 지우기', prompt: 'Remove every person from this photo. Keep the room, equipment, furniture, lighting and camera angle exactly the same, and fill the removed areas naturally with the background.' },
  fill: { label: '시설 채우기', prompt: 'Keep this exact place, layout and camera angle. Make the space look fully equipped and well organized: add realistic equipment and furnishings that fit the room where it looks empty. Remove any people.' },
  premium: { label: '프리미엄 리뉴얼', prompt: 'Keep the same place, layout and camera angle. Upgrade it to premium advertising quality: bright balanced lighting, clean and tidy surfaces, sharp details, no noise or blur. Remove any people.' },
} as const;
const TAIL = 'Photorealistic photograph. No text, letters, numbers, logos or watermarks. Not an illustration or 3D render.';
export const EDIT_MODELS = {
  'alibaba/qwen-image-3/edit': { label: 'Qwen Image 3 Edit', aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] },
  'xai/grok-imagine-image-2.0': { label: 'Grok Image 2.0', aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] },
} as const;
export const VIDEO_MODEL = 'kling-video/v3.0-turbo/image-to-video';
type Run = { id: string; kind: 'image' | 'video'; at: string; by: string; fileId: string; method?: keyof typeof METHODS; model: string; aspect?: string; seconds?: number;
  estUsd: number; requestId?: string; statusUrl?: string; status: 'generating' | 'done' | 'failed'; resultId?: string | null; error?: string | null; prompt: string };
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
const nearest = (want: string, list: readonly string[]) => {
  const r = (a: string) => { const [w, h] = a.split(':').map(Number); return w / h; };
  return list.reduce((b, a) => (Math.abs(Math.log(r(a) / r(want))) < Math.abs(Math.log(r(b) / r(want))) ? a : b));
};
async function libImage(u: SessionUser, id: string) {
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
  z.object({ action: z.literal('image'), fileId: z.string().uuid(), method: z.enum(['remove_people', 'fill', 'premium']), model: z.enum(['alibaba/qwen-image-3/edit', 'xai/grok-imagine-image-2.0']), aspect: z.enum(['1:1', '3:4', '9:16', '4:3', '16:9']).default('3:4') }),
  z.object({ action: z.literal('video'), fileId: z.string().uuid(), seconds: z.number().int().min(3).max(10).default(5) }),
  z.object({ action: z.literal('check'), runId: z.string().uuid() }),
]);
export async function trialAct(u: SessionUser, i: z.infer<typeof trialInput>) {
  await guard(u);
  const H = await import('./higgsfield');
  if (i.action === 'check') return checkRun(u, i.runId);
  const s = await load();
  const src = await libImage(u, i.fileId);
  const up = await H.hfUploadImage(src.data, src.mime);
  if (!up.ok) throw badRequest(up.error === 'not_configured' ? 'Higgsfield 연동이 꺼져 있습니다(플랫폼 운영 › 생성 연동)' : `사진 올리기 실패: ${up.error}`);
  let path: string; let body: Record<string, unknown>; let prompt: string;
  if (i.action === 'image') {
    const m = EDIT_MODELS[i.model];
    prompt = `${METHODS[i.method].prompt}\n${TAIL}`;
    path = i.model;
    body = i.model === 'alibaba/qwen-image-3/edit'
      ? { prompt, image_urls: [up.url], aspect_ratio: nearest(i.aspect, m.aspects), resolution: '2k' }
      : { prompt, image_urls: [up.url], aspect_ratio: nearest(i.aspect, m.aspects), resolution: '2k', quality: 'medium' };
  } else {
    prompt = 'Slow cinematic camera push-in on this exact place, subtle natural light movement, calm and premium mood. No people appear. No text, letters or logos.';
    path = VIDEO_MODEL;
    body = { image_url: up.url, prompt, duration: i.seconds, resolution: '1080p' };
  }
  const est = await H.hfEstimateUsd(path, body);
  if (!est.ok) throw badRequest(`예상 금액을 못 읽어 실행하지 않았습니다: ${est.error}`);
  if (s.spentUsd + est.usd > TRIAL_CAP_USD + 1e-9) throw badRequest(`재변환 시험 누적 한도 $${TRIAL_CAP_USD} 를 넘습니다(지금 $${s.spentUsd.toFixed(3)} + 이번 약 $${est.usd.toFixed(3)})`);
  const id = randomUUID();
  const sub = await H.hfSubmitRaw(path, body, id);
  const run: Run = { id, kind: i.action, at: new Date().toISOString(), by: u.id, fileId: i.fileId, model: path, estUsd: est.usd, prompt,
    ...(i.action === 'image' ? { method: i.method, aspect: String(body.aspect_ratio) } : { seconds: i.seconds }),
    ...(sub.ok ? { requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'generating' as const } : { status: 'failed' as const, error: sub.error }) };
  // 실패해도 예상 금액은 누적에 넣음(요청이 실제로 접수됐는지 모를 수 있음 — 보수적으로)
  await save({ spentUsd: s.spentUsd + est.usd, runs: [...s.runs, run].slice(-100) }, u.id);
  await audit(db(), u.id, 'mkt.retouch_trial', 'library_file', i.fileId, { tenant: tenantOf(u), run: id, kind: i.action, method: run.method ?? null, model: path, estUsd: est.usd, ok: sub.ok }).catch(() => {});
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
  const data = await sharp(raw).rotate().jpeg({ quality: 92 }).toBuffer();
  const f = await saveGeneratedFile(u, { fileName: `${base} — ${label}.jpg`, mime: 'image/jpeg', data, title: `${base} — ${label}`, folder: FOLDER, tags,
    description: `재변환 시험(${label}${staged ? ' · 연출 컷' : ''}, ${EDIT_MODELS[run.model as keyof typeof EDIT_MODELS]?.label ?? run.model}) · 원본 사진 보존`, source: 'ai_ref', space: 'marketing', meta });
  return f.id;
}
