import { db } from './db';
import { decrypt, encrypt } from './crypto';

/**
 * Higgsfield 생성 연동(대표 10/20 19:00 제작의뢰실 3): 키는 플랫폼 운영(/platform)에서 대표가 넣고 암호화해 app_settings 에 보관, 모델 표(이미지·영상, 크레딧)는 운영자가 숫자만 바꿈.
 * 로컬 10/22 실제 API 대조(docs.higgsfield.ai): 주소 https://api.higgsfield.ai, 인증 `Authorization: Key 키ID:시크릿`, 모델마다 경로(= 모델 id),
 * 비동기 — 제출하면 {status:'queued', request_id, status_url} → status_url 폴링 → completed 에서 images[].url / video.url. 실패·nsfw 는 과금 안 됨.
 */
/** 로컬 10/20 22:30 ⑤: 구독 크레딧은 API 에 못 씀(console.higgsfield.ai 별도 선불, 달러 종량제) → 모델마다 usd(이미지 장당 / 영상 초당)도 두고 표시 단위를 고름 */
/** ref = 189차 '참고 사진 칸' — 참고 사진(public_url)을 넣는 입력 칸 이름(예 image_url, 배열이면 image_urls[]). 비우면 그 모델은 참고 생성에 안 씀(운영자가 모델 문서를 보고 적음).
 *  209차: 영상 모델이면 이미지→영상의 '시작 사진 칸'(출연진 고정 — 장면 첫 사진으로 영상을 만듦) */
export type HfModel = { id: string; kind: 'image' | 'video'; name: string; credits: number; usd?: number | null; enabled: boolean; note?: string; ref?: string | null };
export const REF_FIELD = /^[a-z_][a-z0-9_]*(\[\])?$/i;
export type HfPricing = 'credits' | 'usd';
export type HfKeyIssue = 'missing_secret' | null;
export type HfSettings = { enabled: boolean; hasKey: boolean; keyIssue: HfKeyIssue; keyIdHint: string | null; base: string; models: HfModel[]; pricing: HfPricing; usdKrw: number; updatedAt: string | null; lastTest: { ok: boolean; message: string; at: string } | null };
export const HF_BASE = 'https://api.higgsfield.ai';
/** 모델 id = Higgsfield 엔드포인트 경로(문서의 Endpoint ID). 단가는 콘솔 모델 페이지 가격으로 운영자가 고친다 */
export const DEFAULT_MODELS: HfModel[] = [
  { id: 'higgsfield-ai/soul/v2/standard', kind: 'image', name: 'SOUL V2(실사·사람)', credits: 6.5, usd: 0.01, enabled: true, note: '실사 기본 · 1080p · 10/22 실측 $0.01/장' },
  { id: 'ideogram/v4.0', kind: 'image', name: 'Ideogram 4(글자 들어간 시안)', credits: 6.5, usd: 0.006, enabled: true, note: '포스터·글자 렌더' },
  { id: 'recraft/v4.1/text-to-image', kind: 'image', name: 'Recraft 4.1(일러스트·아이콘)', credits: 4, usd: 0.003, enabled: true },
  { id: 'kling-video/v3.0-turbo/text-to-video', kind: 'video', name: 'Kling 3 Turbo(3~15초)', credits: 80, usd: 0.12, enabled: true, note: '릴스·쇼츠 기본 · 초당 · 10/23 기본 $0.12/초(15초 ≈ $1.8)' },
  { id: 'bytedance/seedance-2.5/text-to-video', kind: 'video', name: 'Seedance 2.5(4~30초·소리)', credits: 40, usd: 0.07, enabled: false, note: '초당' },
];
/** 10/20 판(실제 API 확인 전)에 쓰던 이름 → 실제 경로. 저장된 모델 표·의뢰 프롬프트에 남은 옛 이름을 읽을 때 바꾼다 */
const LEGACY: Record<string, string> = { gpt_image: 'higgsfield-ai/soul/v2/standard', recraft: 'recraft/v4.1/text-to-image', kling: 'kling-video/v3.0-turbo/text-to-video', seedance: 'bytedance/seedance-2.5/text-to-video' };
export const modelId = (id?: string | null) => (id ? LEGACY[id] ?? id : id ?? null);
function normalizeModels(list: HfModel[]): HfModel[] {
  const seen = new Set<string>(); const out: HfModel[] = [];
  for (const m of list) { const id = modelId(m.id)!; if (seen.has(id)) continue; seen.add(id); const d = DEFAULT_MODELS.find((x) => x.id === id);
    const ref = m.ref && REF_FIELD.test(m.ref.trim()) ? m.ref.trim() : null; // 189차 참고 사진 칸(이미지) · 209차 시작 사진 칸(영상)
    out.push(id === m.id ? { ...m, ref } : { ...m, id, name: d?.name ?? m.name, note: d?.note ?? m.note, ref }); }
  return out;
}
/** 엔드포인트별 입력 규칙(문서 입력 스키마) — 화면 비율은 가장 가까운 허용값으로, 길이는 허용 범위로 맞춘다. 표에 없는 경로는 prompt·aspect_ratio(+duration)만 보냄 */
const SOUL_AR = ['9:16', '16:9', '4:3', '3:4', '1:1', '2:3', '3:2'];
/** edit = 참고 사진을 고쳐 쓰는 편집 모델(#227 — 새로 그리지 않고 같은 사진에서 어둠·흐림·글자·사람만 고침) */
/** #229 look = 현장 사진을 '어떻게 생긴 곳인지' 참고로 받는 칸(모델 문서 입력 스키마 — 운영자 모델 표의 참고 사진 칸과 따로) · weight = 참고 세기 칸(1~100) · maxPrompt = 지시문 최대 글자 */
const ENDPOINTS: Record<string, { aspects?: string[]; dur?: [number, number]; durs?: number[]; negative?: boolean; noAspect?: boolean; extra?: Record<string, unknown>; edit?: boolean; look?: string; weight?: string; maxPrompt?: number }> = {
  'higgsfield-ai/soul/v2/standard': { aspects: SOUL_AR, extra: { resolution: '1080p', batch_size: 1 } },
  'higgsfield-ai/soul/standard': { aspects: SOUL_AR, extra: { resolution: '1080p', batch_size: 1 } },
  // #229(데스크톱 12/05 — 대표 '현장 사진들이 있지 않은가? 레퍼런스하라니까'): 모델 페이지 입력 스키마(12/05 확인) — prompt 최대 2048자 · image_url(참고 사진) · image_weight 1~100('입력 사진을 얼마나 지킬지')
  'ideogram/v4.0': { aspects: ['1:1', '1:2', '2:1', '2:3', '3:2', '4:5', '5:4', '9:16', '16:9', '5:8', '8:5', '3:4', '4:3'], look: 'image_url', weight: 'image_weight', maxPrompt: 2048 },
  'recraft/v4.1/text-to-image': { aspects: ['1:1', '2:1', '1:2', '3:2', '2:3', '4:3', '3:4', '5:4', '4:5', '16:9', '9:16'], extra: { output_format: 'png' } },
  // #227(데스크톱 12/05 운영 시험 — 대표 '생성 인물도 시설도 AI 티가 너무 난다, 실제 사진처럼'): 실사 편집 · 4:5 가 없어 가장 가까운 7:9 로 받고 저장할 때 4:5 로 자름(saveGen)
  'alibaba/qwen-image-3/edit': { aspects: ['1:1', '3:4', '4:3', '7:9', '9:7', '9:16', '16:9', '21:9'], extra: { resolution: '2k' }, negative: true, edit: true },
  'kling-video/v3.0-turbo/text-to-video': { aspects: ['16:9', '9:16', '1:1'], dur: [3, 15], extra: { resolution: '1080p' } },
  'kling-video/v3.0/std/text-to-video': { aspects: ['16:9', '9:16', '1:1'], dur: [3, 15], extra: { sound: 'off' } }, // #454 소리는 합성 단계(내레이션·배경음)에서
  'kling-video/v3.0/pro/text-to-video': { aspects: ['16:9', '9:16', '1:1'], dur: [3, 15], extra: { sound: 'off' } },
  'kling-video/v2.5-turbo/pro/text-to-video': { noAspect: true, durs: [5, 10], negative: true },
  'bytedance/seedance-2.5/text-to-video': { aspects: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'], dur: [4, 30], extra: { resolution: '1080p' } },
};
const ratio = (a: string) => { const [w, h] = a.split(':').map(Number); return w > 0 && h > 0 ? w / h : 1; };
export type HfRef = { field: string; url: string; /** #229 참고 세기(1~100) — 모델에 세기 칸이 있을 때만 */ weight?: number };
export function hfBody(model: string, opt: { kind: 'image' | 'video'; prompt: string; negative?: string; aspect: string; seconds?: number; ref?: HfRef }) {
  const e = ENDPOINTS[model] ?? {};
  const body: Record<string, unknown> = { prompt: e.maxPrompt ? opt.prompt.slice(0, e.maxPrompt) : opt.prompt, ...e.extra }; // #229 Ideogram 은 2048자 넘으면 거절
  if (!e.noAspect) body.aspect_ratio = e.aspects && !e.aspects.includes(opt.aspect) ? e.aspects.reduce((b, a) => (Math.abs(Math.log(ratio(a) / ratio(opt.aspect))) < Math.abs(Math.log(ratio(b) / ratio(opt.aspect))) ? a : b)) : opt.aspect;
  if (opt.kind === 'video') {
    const s = Math.round(opt.seconds ?? 15);
    body.duration = e.durs ? e.durs.reduce((b, d) => (Math.abs(d - s) < Math.abs(b - s) ? d : b)) : e.dur ? Math.min(e.dur[1], Math.max(e.dur[0], s)) : s;
  }
  if (e.negative && opt.negative) body.negative_prompt = opt.negative;
  if (opt.ref && REF_FIELD.test(opt.ref.field)) { const list = opt.ref.field.endsWith('[]'); body[opt.ref.field.replace(/\[\]$/, '')] = list ? [opt.ref.url] : opt.ref.url; } // 189차 참고 사진
  if (opt.ref && e.weight && typeof opt.ref.weight === 'number' && Number.isFinite(opt.ref.weight)) body[e.weight] = Math.min(100, Math.max(1, Math.round(opt.ref.weight))); // #229
  return body;
}
/** #229 현장 사진을 참고로 받는 칸(모델 문서 기준 — 없으면 null) · 세기 칸이 있는지 */
export const lookField = (id?: string | null) => ENDPOINTS[modelId(id) ?? '']?.look ?? null;
export const hasWeight = (id?: string | null) => !!ENDPOINTS[modelId(id) ?? '']?.weight;
/** #229 이 모델에 참고 사진을 넣을 칸 — 모델 문서의 칸(Ideogram image_url) 먼저, 없으면 운영자 모델 표의 '참고 사진 칸' */
export const refFieldOf = (m: Pick<HfModel, 'id' | 'ref'> | null | undefined) => (!m ? null : lookField(m.id) ?? (m.ref && REF_FIELD.test(m.ref) ? m.ref : null));
/** #227 참고 사진을 고쳐 쓰는 편집 모델인지(새 구도로 그리지 않음 — 참고 사진이 꼭 있어야 함) */
export const isEditModel = (id?: string | null) => !!ENDPOINTS[modelId(id) ?? '']?.edit;
/** #227 정정(대표 12/05 '실사가 없으면 반드시 새로 만든다 — AI 느낌 없이, 차라리 Ideogram 으로'): 글과 맞는 실사가 없는 칸을 글만으로 새로 그리는 모델 = Ideogram 4(모델 표에 켜져 있을 때) */
export const TEXT_PHOTO_MODEL = 'ideogram/v4.0';
export const textModel = (models: HfModel[]) => models.find((m) => m.enabled && m.kind === 'image' && m.id === TEXT_PHOTO_MODEL) ?? null;
/** 189차: 참고 사진을 받는 이미지 모델(모델 표의 '참고 사진 칸'이 있는 첫 모델) */
export const refModel = (models: HfModel[]) => models.find((m) => m.enabled && m.kind === 'image' && !!m.ref && REF_FIELD.test(m.ref)) ?? null;
/** 209차: 영상 모델 고르기 — withRef = 시작 사진 칸이 있는 이미지→영상 모델(출연진 고정), 아니면 글로만 만드는 모델. want 가 맞으면 그것 */
export const videoModelFor = (models: HfModel[], withRef: boolean, want?: string | null) => { const id = modelId(want); const ok = (m: HfModel) => m.enabled && m.kind === 'video' && (!!m.ref && REF_FIELD.test(m.ref)) === withRef;
  return models.find((m) => ok(m) && m.id === id) ?? models.find(ok) ?? null; };

const KEY = 'higgsfield';
export async function hfSettings(): Promise<HfSettings & { apiKey?: string }> {
  const [r] = await db()<{ value: any }[]>`select value from app_settings where key = ${KEY}`;
  const v = r?.value ?? {};
  let apiKey: string | undefined;
  if (v.keyEnc) { try { apiKey = decrypt(v.keyEnc); } catch { apiKey = undefined; } }
  if (!apiKey && process.env.HIGGSFIELD_API_KEY) apiKey = process.env.HIGGSFIELD_API_KEY;
  const models = normalizeModels(Array.isArray(v.models) && v.models.length ? v.models : DEFAULT_MODELS);
  const keyIssue: HfKeyIssue = apiKey && !/^[^:\s]+:[^:\s]+$/.test(apiKey) ? 'missing_secret' : null;
  const keyIdHint = apiKey ? `${apiKey.split(':')[0].slice(0, 4)}…` : null; // 키 ID 앞 4자만(시크릿은 절대 안 보임) — 어떤 키가 들어갔는지 대표가 콘솔과 맞춰 보게
  const stored = v.base && !/platform\.higgsfield\.ai/.test(v.base) ? v.base : null; // 10/20 판 기본값(platform.…)은 버림
  return { enabled: !!v.enabled && !!apiKey && !keyIssue, hasKey: !!apiKey, keyIssue, keyIdHint, base: stored || process.env.HIGGSFIELD_API_BASE || HF_BASE, models, pricing: v.pricing === 'usd' ? 'usd' : 'credits',
    usdKrw: Number(v.usdKrw) || Number(process.env.USD_KRW) || 1400, updatedAt: v.updatedAt ?? null, lastTest: v.lastTest ?? null, apiKey };
}
export async function saveHfSettings(i: { apiKey?: string | null; keyId?: string | null; keySecret?: string | null; enabled?: boolean; base?: string | null; models?: HfModel[]; pricing?: HfPricing; usdKrw?: number }, actorId: string) {
  const [r] = await db()<{ value: any }[]>`select value from app_settings where key = ${KEY}`;
  const v = { ...(r?.value ?? {}) };
  // 키 ID·시크릿 두 칸(또는 'ID:시크릿' 한 칸) — 둘 다 오면 합쳐 'ID:시크릿' 으로 암호화 보관
  const key = i.keyId?.trim() && i.keySecret?.trim() ? `${i.keyId.trim()}:${i.keySecret.trim()}` : i.apiKey === undefined ? undefined : i.apiKey?.trim() ?? null;
  if (key !== undefined) { if (key) v.keyEnc = encrypt(key); else delete v.keyEnc; delete v.lastTest; }
  if (i.enabled !== undefined) v.enabled = i.enabled;
  if (i.base !== undefined) v.base = i.base || null;
  if (i.models) v.models = normalizeModels(i.models);
  if (i.pricing) v.pricing = i.pricing;
  if (i.usdKrw) v.usdKrw = i.usdKrw;
  v.updatedAt = new Date().toISOString(); v.updatedBy = actorId;
  await db()`insert into app_settings (key, value) values (${KEY}, ${db().json(v)}) on conflict (key) do update set value = excluded.value`;
  return hfSettings();
}
export const modelFor = (models: HfModel[], kind: 'image' | 'video', id?: string | null) => { const want = modelId(id);
  return models.find((m) => m.enabled && m.kind === kind && (!want || m.id === want)) ?? models.find((m) => m.enabled && m.kind === kind) ?? null; };

/** 응답 오류를 화면에 그대로 보일 한 줄로(대표가 원인을 바로 알게) */
const STATUS_KO: Record<number, string> = { 400: '요청 거절(입력값·동시 실행 한도)', 401: '인증 실패 — 키 ID·시크릿을 확인하세요', 403: '잔액 부족 — console.higgsfield.ai 에서 충전', 404: '모델 경로가 없거나 이 계정에서 쓸 수 없음', 422: '입력값 검사 실패', 423: '모델 일시 차단', 429: '요청이 너무 많음', 503: '모델 꺼짐·준비 안 됨' };
function errText(status: number, j: any) {
  const d = j?.detail; const msg = typeof d === 'string' ? d : Array.isArray(d) ? d.map((x: any) => `${(x?.loc ?? []).slice(1).join('.')} ${x?.msg ?? ''}`.trim()).join('; ') : j?.message ?? j?.error ?? '';
  return `HTTP ${status} ${STATUS_KO[status] ?? (status >= 500 ? 'Higgsfield 서버 오류' : '')}${msg ? ` · ${String(msg).slice(0, 200)}` : ''}`.trim();
}
async function creds(): Promise<{ s: HfSettings; err: string | null; auth: string; base: string }> {
  const s = await hfSettings(); const base = s.base.replace(/\/$/, '');
  if (!s.apiKey) return { s, err: 'not_configured', auth: '', base };
  if (s.keyIssue) return { s, err: '키 형식 오류 — 키 ID 와 시크릿이 모두 필요합니다(ID:시크릿)', auth: '', base };
  return { s, err: null, auth: `Key ${s.apiKey}`, base };
}
/** status_url 은 응답 값을 쓰되 같은 API 주소일 때만(키가 다른 곳으로 새지 않게) — 아니면 request_id 로 만든다 */
function statusUrlFor(base: string, requestId: string, given?: string | null) {
  try { if (given && new URL(given).origin === new URL(base).origin) return given; } catch { /* 아래 */ }
  return `${base}/requests/${encodeURIComponent(requestId)}/status`;
}

export type HfSubmit = { ok: true; requestId: string; statusUrl: string } | { ok: false; error: string; /** 12/03 #167: 응답을 받은 거절(HTTP 상태) — 없으면 연결·시간 초과(접수됐는지 모름) */ http?: number };
/** 생성 제출(과금 시작) — 연동이 켜져 있을 때만. 결과는 hfStatus 로 받는다 */
export async function hfSubmit(opt: { kind: 'image' | 'video'; model: string; prompt: string; negative?: string; aspect: string; seconds?: number; idempotencyKey: string; ref?: HfRef }): Promise<HfSubmit> {
  const c = await creds();
  if (c.err) return { ok: false, error: c.err };
  if (!c.s.enabled) return { ok: false, error: 'not_configured' };
  const model = modelId(opt.model)!;
  if (!/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/i.test(model)) return { ok: false, error: `모델 경로 형식이 아닙니다: ${model}` };
  try {
    const res = await fetch(`${c.base}/${model}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: c.auth, 'idempotency-key': opt.idempotencyKey },
      body: JSON.stringify(hfBody(model, opt)), signal: AbortSignal.timeout(60000) });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: errText(res.status, j), http: res.status };
    if (!j?.request_id) return { ok: false, error: `응답에 request_id 가 없습니다(${String(j?.status ?? '')})` };
    return { ok: true, requestId: String(j.request_id), statusUrl: statusUrlFor(c.base, String(j.request_id), j.status_url) };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e).slice(0, 200) }; }
}

/** 12/01 재변환 시험: 모델 표 밖 경로(예: alibaba/qwen-image-3/edit)에 본문 그대로 제출 · 예상 달러(POST /estimate/<경로>, 과금 없음) */
const pathOk = (p: string) => /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/i.test(p);
/** 12/01 로컬(영상 모델 예상 금액을 못 읽음): 응답 모양이 문서 예시({"usd":"0.094"})와 달라도 읽음 — 숫자·'$0.60' 글자·이름에 usd 가 든 칸(세 단계 안쪽까지).
 *  초당·단가 칸(per·rate·unit)은 빼고, 여러 개면 가장 큰 값(보수적) · 못 읽으면 null */
export function usdFromEstimate(v: unknown): number | null {
  const num = (x: unknown): number | null => {
    if (typeof x === 'number') return Number.isFinite(x) && x >= 0 ? x : null;
    if (typeof x === 'string') { const m = x.replace(/,/g, '').match(/^\s*\$?\s*(\d+(?:\.\d+)?)\s*(usd)?\s*$/i); return m ? Number(m[1]) : null; }
    return null;
  };
  const top = num(v); if (top !== null) return top;
  const found: number[] = [];
  const walk = (o: unknown, depth: number) => {
    if (!o || typeof o !== 'object' || depth > 3) return;
    for (const [k, x] of Object.entries(o as Record<string, unknown>)) {
      if (/usd/i.test(k) && !/per|rate|unit/i.test(k)) { const n = num(x); if (n !== null) found.push(n); else walk(x, depth + 1); }
      else if (x && typeof x === 'object') walk(x, depth + 1);
    }
  };
  walk(v, 0);
  return found.length ? Math.max(...found) : null;
}
export async function hfEstimateUsd(path: string, body: Record<string, unknown>): Promise<{ ok: true; usd: number } | { ok: false; error: string; unreadable?: boolean; raw?: string }> {
  const c = await creds();
  if (c.err) return { ok: false, error: c.err };
  if (!c.s.enabled) return { ok: false, error: 'not_configured' };
  if (!pathOk(path)) return { ok: false, error: `모델 경로 형식이 아닙니다: ${path}` };
  try {
    const res = await fetch(`${c.base}/estimate/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: c.auth }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    const text = await res.text().catch(() => '');
    let j: unknown = {}; try { j = JSON.parse(text); } catch { j = text; }
    if (!res.ok) return { ok: false, error: errText(res.status, j as any) };
    const usd = usdFromEstimate(j);
    return usd !== null ? { ok: true, usd } : { ok: false, error: '예상 금액을 읽지 못했습니다', unreadable: true, raw: text.replace(/\s+/g, ' ').slice(0, 300) };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e).slice(0, 200) }; }
}
export async function hfSubmitRaw(path: string, body: Record<string, unknown>, idempotencyKey: string): Promise<HfSubmit> {
  const c = await creds();
  if (c.err) return { ok: false, error: c.err };
  if (!c.s.enabled) return { ok: false, error: 'not_configured' };
  if (!pathOk(path)) return { ok: false, error: `모델 경로 형식이 아닙니다: ${path}` };
  try {
    const res = await fetch(`${c.base}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: c.auth, 'idempotency-key': idempotencyKey }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: errText(res.status, j), http: res.status };
    if (!j?.request_id) return { ok: false, error: `응답에 request_id 가 없습니다(${String(j?.status ?? '')})` };
    return { ok: true, requestId: String(j.request_id), statusUrl: statusUrlFor(c.base, String(j.request_id), j.status_url) };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e).slice(0, 200) }; }
}

/** 189차 참고 사진 올리기(docs.higgsfield.ai 파일 올리기): POST /files/generate-upload-url {content_type} → upload_url 에 PUT(받은 upload_headers 그대로, 키는 안 보냄) → public_url 을 모델 입력에.
 *  우리 자료실 주소는 로그인이 필요해 바깥에서 못 읽으므로 이 길로만 넘긴다. 올리기는 과금 없음 */
export async function hfUploadImage(data: Buffer, mime: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const c = await creds();
  if (c.err) return { ok: false, error: c.err };
  if (!c.s.enabled) return { ok: false, error: 'not_configured' };
  try {
    const res = await fetch(`${c.base}/files/generate-upload-url`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: c.auth }, body: JSON.stringify({ content_type: mime }), signal: AbortSignal.timeout(30000) });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: errText(res.status, j) };
    if (typeof j?.upload_url !== 'string' || typeof j?.public_url !== 'string' || !/^https?:\/\//.test(j.upload_url) || !/^https?:\/\//.test(j.public_url)) return { ok: false, error: '응답에 올리기 주소가 없습니다' };
    const given = j.upload_headers && typeof j.upload_headers === 'object' ? Object.fromEntries(Object.entries(j.upload_headers).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {};
    const headers = Object.keys(given).some((k) => k.toLowerCase() === 'content-type') ? given : { ...given, 'Content-Type': mime };
    const put = await fetch(j.upload_url, { method: 'PUT', headers, body: new Uint8Array(data), signal: AbortSignal.timeout(60000) });
    if (!put.ok) return { ok: false, error: `참고 사진 올리기 실패 HTTP ${put.status}` };
    return { ok: true, url: j.public_url };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e).slice(0, 200) }; }
}

export type HfState = 'queued' | 'in_progress' | 'completed' | 'failed' | 'nsfw' | 'canceled';
export type HfStatus = { ok: true; status: HfState; urls: string[]; error?: string } | { ok: false; error: string; retry: boolean };
export const HF_TERMINAL = new Set<HfState>(['completed', 'failed', 'nsfw', 'canceled']);
export async function hfStatus(requestId: string, statusUrl?: string | null): Promise<HfStatus> {
  const c = await creds();
  if (c.err) return { ok: false, error: c.err, retry: false };
  try {
    const res = await fetch(statusUrlFor(c.base, requestId, statusUrl), { headers: { accept: 'application/json', authorization: c.auth }, signal: AbortSignal.timeout(30000) });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: errText(res.status, j), retry: res.status >= 500 || res.status === 429 };
    const urls = [...(Array.isArray(j.images) ? j.images.map((x: any) => x?.url) : []), j.video?.url, j.image?.url].filter((x): x is string => typeof x === 'string' && /^https?:\/\//.test(x));
    return { ok: true, status: j.status as HfState, urls, error: j.status === 'nsfw' ? '콘텐츠 검수에 걸림(과금 없음)' : j.error ? String(j.error).slice(0, 200) : undefined };
  } catch (e: any) { return { ok: false, error: String(e?.message ?? e).slice(0, 200), retry: true }; }
}

/** [연결 시험] — 돈이 들지 않는 호출: 없는 요청 id 의 상태 조회. 404 = 키 맞음(그런 요청 없음), 401 = 키 틀림. 결과는 설정에 남겨 화면에 보임 */
export async function hfTest(actorId: string) {
  const c = await creds();
  let out: { ok: boolean; message: string };
  if (c.err === 'not_configured') out = { ok: false, message: '키가 없습니다 — 키 ID·시크릿을 넣고 저장하세요' };
  else if (c.err) out = { ok: false, message: c.err };
  else {
    try {
      const res = await fetch(`${c.base}/requests/00000000-0000-4000-8000-000000000000/status`, { headers: { accept: 'application/json', authorization: c.auth }, signal: AbortSignal.timeout(15000) });
      const j: any = await res.json().catch(() => ({}));
      out = res.status === 404 || res.ok ? { ok: true, message: `연결됨 — 키가 맞습니다(${c.base.replace(/^https?:\/\//, '')})` } : { ok: false, message: errText(res.status, j) };
    } catch (e: any) { out = { ok: false, message: `연결 실패 — ${String(e?.message ?? e).slice(0, 160)}` }; }
  }
  const [r] = await db()<{ value: any }[]>`select value from app_settings where key = ${KEY}`;
  const v = { ...(r?.value ?? {}), lastTest: { ...out, at: new Date().toISOString(), by: actorId } };
  await db()`insert into app_settings (key, value) values (${KEY}, ${db().json(v)}) on conflict (key) do update set value = excluded.value`;
  return out;
}

/** 예상 비용 표시: 크레딧 또는 달러(이미지 장당, 영상 초당 × 초) + 원 환산 */
export function hfEstimate(m: HfModel | null, quantity: number, seconds: number, s: Pick<HfSettings, 'pricing' | 'usdKrw'>) {
  const credits = (m?.credits ?? (m?.kind === 'video' ? 80 : 6.5)) * quantity;
  const usd = m?.usd != null ? Math.round(m.usd * (m.kind === 'video' ? seconds : 1) * quantity * 1000) / 1000 : null;
  const label = s.pricing === 'usd' && usd != null ? `약 $${usd} (≈${Math.round(usd * s.usdKrw).toLocaleString('ko-KR')}원)` : `${credits}크레딧`;
  return { credits, usd, label };
}
