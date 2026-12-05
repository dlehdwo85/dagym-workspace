import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from './db';
import { isAdmin } from './access';
import { assertSpace } from './spaces';
import { badRequest, forbidden, notFound } from './errors';
import { audit } from './log';
import { tenantOf, type SessionUser } from './types';
import type { CardPage } from './mktAutoVisual';
import { DEFAULT_EDIT_MODEL, EDIT_MODEL_IDS, ERASE_MODEL, isEditModel, type EditModel } from './mktEditModels';

/**
 * 12/02 대표(데스크톱 전달): "실사가 그대로 쓰였던데 좀 보정좀 해주고 광고에 쓸만할 정도로 리뉴얼해달라고 했습니다" — 시안에 넣은 실사를 재변환한 사본으로 바꿔 수정본을 만듦.
 *  · 손으로: 승인함 카드 [보정본으로 다시 만들기](관리자) — start = 시안의 실사(표지·카드뉴스 장·블로그 본문)마다 재변환 요청,
 *    check = 다 끝나면 같은 글·같은 틀로 사진만 바꿔 다시 그려 새 판(승인 대기). 정기 실행도 진행 중인 것을 확인함
 *  · 자동(F 정식): 회사 설정 retouch_auto — 기본 꺼짐(켜기는 대표 확인 뒤). 켜면 자동 제작 시안이 승인 대기에 오면 같은 길을 탐
 *  · 방식: 사람이 보이는 사진 = 사람 바꾸기(12/03 대표 — 기본, [사람 지우기]도 고를 수 있음), 그 밖 = 프리미엄 리뉴얼(조명·정돈·화질) — 모두 구도·고정물 유지 지시문(KEEP), 원본 비율에 가장 가까운 비율
 *  · 사람 바꾸기 결과는 AI 가 원본과 나란히 보고 검사(같은 얼굴·깨진 곳·AI 티) — 걸리면 시안에 넣지 않고 사유
 *  · 원본은 그대로. 결과는 자료실 '마케팅/AI 보정' 새 파일(source ai_retouch, meta.retouch.from = 원본) — 제목·태그·설명·AI 사진 설명을 원본에서 이어받아
 *    관련 사진만(D-29)·시설 이름 맞춤·얼굴 규칙이 그대로 돌고, 사람이 있던 사진은 결과를 AI 로 다시 봐서 얼굴이 남았으면 그 규칙(모자이크·뺌)대로
 *  · 비용: 실행 전 예상 금액(못 읽으면 보수 단가) 합계가 회사 월 생성 비용 한도(원) 안일 때만 — 우리 회사(내부)만(플랫폼 Higgsfield 잔액)
 */
const FOLDER = '마케팅/AI 보정';
const MAX_PHOTOS = 8;
/** 12/03 17:30 데스크톱 (가): 모델은 고를 수 있음(기본 = 브랜드 키트 '보정 모델', 비면 Qwen) */
const MODEL = DEFAULT_EDIT_MODEL;
type Method = 'swap_people' | 'remove_people' | 'premium' | 'premium_strong' | 'ad_new' | 'clean_strong';
type People = 'swap' | 'remove';
/** 12/03 #161: normal = 사람 바꾸기·프리미엄 리뉴얼 · strong = 광고 리뉴얼(강) · new = 광고 사진으로 새로(현장 참고), 검사에 걸리거나 실패하면 그 사진만 강하게 보정으로 대신 */
/** 12/03 #168 (나): clean_strong = 2단계 — ① 지울 것(제조사 상표 글자·바닥 소화기·신발장·안내문 등)을 ERASE_MODEL 로 먼저 지우고 ② 그 결과에 광고 리뉴얼(강)(고른 모델) · 검사에서 남은 글자·물건은 한 번 더(1회) */
type Strength = 'normal' | 'strong' | 'new' | 'clean_strong';
/** 사진을 실제 설치 현장·특정 단지 사례로 소개하는 글 — 새로 만든 사진(현장 그대로가 아님)과 같이 쓰지 않음(대표 12/03 주의) */
const SITE_CLAIM = /실제\s*(설치|시공|도입|운영)?\s*현장|설치\s*현장|시공\s*(사례|현장)|도입\s*사례|설치\s*사례|단지\s*사례|고객\s*사례|현장\s*사진|실제\s*모습/;
/** swap = 사람이 있는 사진을 다른 사람으로 바꿈(12/03 대표) · check = 사람 바꾸기 결과 검사(얼굴이 원본과 다른지·깨진 곳·AI 티) — ok 가 아니면 시안에 안 넣음 */
type Item = { src: string; where: string; method: Method; aspect: string; estUsd: number; estFrom: 'api' | 'fallback'; requestId?: string; statusUrl?: string | null;
  status: 'generating' | 'done' | 'failed'; resultId?: string | null; error?: string | null; pv?: number; compareId?: string | null; hold?: boolean; swap?: boolean; check?: { ok: boolean; why: string };
  /** 12/03 #161: new = 새로 만든 사진에 사람을 둠(사진에 사람 허용) · fellBack = 이 새 사진 대신 강하게 보정을 보냄 · fallback = 대신 보낸 강하게 보정 */ people?: boolean; fellBack?: boolean; fallback?: boolean;
  /** 12/03 #168: model = 지금 보낸 요청의 모델 · step erase = 2단계 ① 지우는 중(끝나면 ②를 보냄) · nextModel = ②(광고 리뉴얼(강)) 모델 · nextUsd = ② 예상 금액(보내기 전)
   *  removed = ①에서 지운 것 · stagedWhy = 연출 컷 까닭(소화기 지움) · retried = 남은 글자·물건 다시 지우기를 보냄(1회) · firstId = 다시 지우기 전 결과 · retryNote = 다시 지우기를 안 한 까닭 */
  model?: string; step?: 'erase' | 'renew' | 'retry'; nextModel?: string; nextUsd?: number; removed?: string[]; stagedWhy?: string; retried?: boolean; firstId?: string | null; retryNote?: string };
export type RetouchState = { v: 1; status: 'running' | 'done' | 'failed' | 'stale'; auto: boolean; at: string; by: string | null; fromVersion: number; model: string;
  items: Item[]; estUsd: number; version?: number; note?: string; doneAt?: string; strength?: Strength; people?: People; /** 시작할 때 방식을 바꾼 까닭(판 메모에) */ why?: string;
  /** 결과를 받는 중(이 시각까지 다른 [보정 확인]·정기 실행은 지금 상태만 돌려줌) */ busyUntil?: string };

type Row = { id: string; tenant: string; brand_id: string | null; title: string; channel: string; kind: string | null; created_by: string | null; is_test: boolean | null; current_version: number;
  status: string; quality: any; auto: boolean | null };
async function contentOf(tenant: string, id: string): Promise<Row | null> {
  const [c] = await db()<Row[]>`select id, tenant, brand_id, title, channel, kind, created_by, is_test, current_version, status, quality, auto from mkt_contents where id = ${id} and tenant = ${tenant}`;
  return c ?? null;
}
/** 12/03 03:20 데스크톱([보정 확인]이 30초를 넘음): 결과 받기는 한 곳만 — [보정 확인]과 정기 실행이 같은 사진을 두 번 받거나 강하게 보정을 두 번 보내지(돈) 않게 90초 맡아 둠 */
async function lease(id: string) {
  return (await db()`update mkt_contents set quality = jsonb_set(quality, '{retouch,busyUntil}', to_jsonb(${new Date(Date.now() + 90_000).toISOString()}::text))
    where id = ${id} and quality->'retouch'->>'status' = 'running' and coalesce((quality->'retouch'->>'busyUntil')::timestamptz, 'epoch'::timestamptz) < now() returning id`).length > 0;
}
async function saveState(id: string, st: RetouchState) {
  await db()`update mkt_contents set quality = jsonb_set(coalesce(quality, '{}'::jsonb), '{retouch}', ${db().json(st as never)}::jsonb) where id = ${id}`;
}

/** 시안에 실제로 쓴 실사 — 표지(4분할이면 여러 장) · 카드뉴스 장 · 블로그 본문. 모자이크 사본은 원본으로, 생성 사진·이미 보정한 사진·서버가 그린 카드는 뺌 */
/** strength: 이미 보정한 사진(ai_retouch)은 같은 방식이면 건너뛰고, 다른 강도(예: 기본으로 보정한 시안을 '강하게')면 원본에서 다시 — 12/02 로컬 c1d60e88 다시 만들기 */
export async function photosOf(c: Row, mediaIds: string[], strength: Strength = 'normal', people: People = 'swap', model?: string): Promise<{ src: string; where: string; vision: any }[]> {
  const q = c.quality ?? {}; const vis = q.visual ?? {};
  const want: { id: string; where: string }[] = [];
  const cover: string[] = Array.isArray(vis.photoIds) && vis.photoIds.length ? vis.photoIds.map(String) : vis.photoId ? [String(vis.photoId)] : [];
  cover.forEach((id, k) => want.push({ id, where: cover.length > 1 ? `표지 사진 ${k + 1}` : '표지' }));
  if (c.channel !== 'blog' && Array.isArray(q.pages)) (q.pages as CardPage[]).forEach((p, k) => { if (p?.photoId && !p.gen) want.push({ id: String(p.photoId), where: `${k + 2}장` }); });
  // 12/03 데스크톱 B②: 다른 업체 이름이 보여 시안에 안 넣고 비워 둔 자리(hold) — 그 원본을 보정(글자 지움)해서 그 자리에 넣음
  // 12/03 대표(사람 바꾸기): 직원 얼굴이 보여 비워 둔 자리(holdWhy 'face')도 같은 길 — 사람을 다른 사람으로 바꾼 보정본을 그 자리에
  const hw = (w?: string) => (w === 'face' ? '(얼굴)' : w === 'raw' ? '(원본)' : '(업체명)'); // raw = 12/03 #161 키트가 원본을 안 씀
  if (!cover.length && typeof vis.hold === 'string') want.push({ id: vis.hold, where: `표지${hw(vis.holdWhy)}` });
  if (c.channel !== 'blog' && Array.isArray(q.pages)) (q.pages as CardPage[]).forEach((p, k) => { if (!p?.photoId && typeof p?.hold === 'string') want.push({ id: p.hold, where: `${k + 2}장${hw(p.holdWhy)}` }); });
  if (c.channel === 'blog') mediaIds.slice(1).forEach((id, k) => want.push({ id: String(id), where: `본문 사진 ${k + 1}` }));
  if (!want.length) return [];
  const { PROMPT_V } = await import('./mktRetouch');
  const rows = await db()<{ id: string; mime_type: string; source: string | null; folder: string; meta: any; vision: any }[]>`select id::text, mime_type, source, folder, meta, vision from library_files
    where tenant = ${c.tenant} and id = any(${want.map((w) => w.id)}::uuid[])`;
  const by = new Map(rows.map((r) => [r.id, r]));
  const parentOf = (r: { source: string | null; meta: any }) => (r.source === 'mosaic' ? String(r.meta?.of ?? '') : r.source === 'ai_retouch' ? String(r.meta?.retouch?.from ?? '') : '');
  const origIds = rows.map(parentOf).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  const orig = origIds.length ? new Map((await db()<{ id: string; mime_type: string; source: string | null; folder: string; meta: any; vision: any }[]>`select id::text, mime_type, source, folder, meta, vision from library_files
    where tenant = ${c.tenant} and id = any(${origIds}::uuid[]) and deleted_at is null`).map((r) => [r.id, r])) : new Map();
  const out: { src: string; where: string; vision: any }[] = []; const seen = new Set<string>();
  for (const w of want) {
    let r = by.get(w.id);
    if (r?.source === 'mosaic') r = orig.get(String(r.meta?.of ?? ''));
    if (r?.source === 'ai_retouch') { // 이미 보정한 사진: 이번 방식과 같으면 건너뜀, 다르면 원본에서 다시
      const o = orig.get(String(r.meta?.retouch?.from ?? ''));
      const want0 = o ? (strength === 'strong' ? 'premium_strong' : strength === 'new' ? 'ad_new' : strength === 'clean_strong' ? 'clean_strong' : methodOf(o.vision, people)) : null; const swap0 = !!o && hasPeople(o.vision) && people === 'swap' && strength !== 'new';
      // 12/03: 다른 업체 이름 지우기 전(pv 1) 보정본·사람 처리(바꾸기/지우기)가 다른 보정본·검사에서 걸린 보정본은 원본에서 다시
      if (!o || (want0 === r.meta?.retouch?.method && !!r.meta?.retouch?.swap === swap0 && (!model || String(r.meta?.retouch?.model ?? MODEL) === model) && (r.meta?.retouch?.check !== 'fail' || r.meta?.ownerVerdict?.ok === true) && r.meta?.ownerVerdict?.ok !== false && (Number(r.meta?.retouch?.pv) || 1) >= PROMPT_V)) continue;
      r = o;
    }
    if (!r || !/^image\//.test(r.mime_type)) continue;
    if (r.source === 'ai_ref' || r.source === 'ai_retouch' || r.meta?.retouch || r.folder === '마케팅/자동 시안') continue; // 생성 사진·이미 보정한 사진·서버가 그린 카드
    if (seen.has(r.id)) continue;
    seen.add(r.id); out.push({ src: r.id, where: w.where, vision: r.vision });
    if (out.length >= MAX_PHOTOS) break;
  }
  return out;
}
/** 사람이 보이는 사진 = 사람 바꾸기(기본)·사람 지우기, 그 밖 = 프리미엄 리뉴얼 */
const hasPeople = (v: any) => !!v && !('error' in v) && ((Number(v.people) || 0) > 0 || v.faces === true);
export const methodOf = (v: any, people: People = 'swap'): Method => (hasPeople(v) ? (people === 'remove' ? 'remove_people' : 'swap_people') : 'premium');

/** 이번 달 생성 비용 한도 안인가 — 사유(막힘) 또는 null. 우리 회사(내부)는 월 비용 한도(원)가 있어야 함 */
async function capReason(tenant: string, usd: number): Promise<string | null> {
  const A = await import('./mktAuto'); const H = await import('./higgsfield');
  const s = await A.settingsOf(tenant);
  if (!s.internal) return '보정본 만들기는 아직 우리 회사만 씁니다(플랫폼 생성 잔액 사용)';
  if (!A.costMode(s)) return '마케팅 › 자동화 › 비용 한도(이번 달 사진·영상 생성 비용 한도, 원)를 먼저 정해 주세요';
  const [cc, hs] = await Promise.all([A.creditCost(), H.hfSettings()]);
  return A.genCapReason(tenant, (usd * hs.usdKrw) / cc.krwPerCreditMax);
}

/** strength(12/02 대표 승인): normal = 사람 바꾸기·프리미엄 리뉴얼 · strong = 모든 사진 '광고 리뉴얼(강)' + 서버 색 보정
 *  people(12/03 대표): 사람이 보이는 사진 — swap = 다른 사람으로 바꿈(기본) · remove = 지움 */
/** 12/03 #161: strength 'kit'(기본) = 브랜드 키트 '시안 사진 쓰는 방식'대로(새로 우선 → new · 원본 안 씀 → strong · 원본도 씀 → normal) */
/** 12/03 #168: strength clean_strong = 2단계(지운 뒤 광고 리뉴얼(강)) · model 'kit' = 브랜드 키트 '보정 모델'(비면 Qwen) */
export const retouchInput = z.object({ action: z.enum(['start', 'check']), strength: z.enum(['kit', 'normal', 'strong', 'new', 'clean_strong']).default('kit'), people: z.enum(['swap', 'remove']).default('swap'),
  model: z.enum(['kit', ...EDIT_MODEL_IDS]).default('kit') });
/** 승인함 카드 [보정본으로 다시 만들기] — 관리자만 */
export async function retouchAct(u: SessionUser, id: string, i: z.infer<typeof retouchInput>) {
  await assertSpace(u, 'marketing');
  if (!isAdmin(u)) throw forbidden('보정본 만들기는 관리자가 합니다');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('콘텐츠를 찾을 수 없습니다');
  return i.action === 'start' ? retouchStart(u, id, { strength: i.strength, people: i.people, model: i.model }) : retouchCheck(tenantOf(u), id, 12000);
}

export async function retouchStart(u: SessionUser, id: string, o: { auto?: boolean; strength?: Strength | 'kit'; people?: People; model?: EditModel | 'kit' } = {}) {
  const t0 = Date.now(); const people: People = o.people ?? 'swap';
  const sql = db(); const t = tenantOf(u);
  const c = await contentOf(t, id);
  if (!c) throw notFound('콘텐츠를 찾을 수 없습니다');
  const V = await import('./mktAutoVisual');
  if (!V.serverVisual(c)) throw badRequest('서버가 그리는 시안(피드·스토리·블로그)만 보정본을 만듭니다');
  if (['published', 'canceled', 'approved'].includes(c.status)) throw badRequest('게시했거나 승인·취소한 콘텐츠입니다 — 승인한 글은 [게시 전 수정 요청] 뒤에');
  const cur = c.quality?.retouch as RetouchState | undefined;
  if (cur?.status === 'running') return retouchCheck(t, id, 0);
  const [v] = await sql<{ body: string; media_ids: string[] }[]>`select body, media_ids from mkt_versions where content_id = ${id} and version = ${c.current_version}`;
  const vis = c.quality?.visual;
  if (!(v?.media_ids?.length && vis?.by === 'server' && String(v.media_ids[0]) === vis.fileId)) throw badRequest('서버가 그린 시안에만 보정본을 만듭니다(직접 붙인 시안은 사진을 바꿔 수정본으로)');
  // 12/03 #161 ③: 고르지 않으면(kit) 브랜드 키트대로 — new = 광고 사진으로 새로 먼저 · retouch = 강하게 · original = 기본
  const rule0 = await V.photoRule(t, c.brand_id);
  let strength: Strength = !o.strength || o.strength === 'kit' ? (rule0.use === 'new' ? 'new' : rule0.use === 'retouch' ? (rule0.twoStep ? 'clean_strong' : 'strong') : 'normal') : o.strength;
  const model: EditModel = o.model && o.model !== 'kit' ? o.model : isEditModel(rule0.model) ? rule0.model : MODEL; // 12/03 #168 (가)
  // 대표 12/03 주의: 새로 만든 사진을 '실제 설치 현장·○○단지 사례' 글과 같이 쓰지 않음 — 그런 글이면 새로 만들지 않고 강하게 보정(현장 그대로)
  let why: string | undefined;
  const claim = strength === 'new' ? `${v?.body ?? ''} ${Array.isArray(c.quality?.pages) ? (c.quality.pages as CardPage[]).map((p) => JSON.stringify(p)).join(' ') : ''}`.match(SITE_CLAIM) : null;
  if (claim) { strength = 'strong'; why = `글에 '${claim[0]}' 표현이 있어 새로 만든 사진 대신 강하게 보정(현장 그대로)`; }
  const photos = await photosOf(c, (v.media_ids ?? []).map(String), strength, people, model);
  if (!photos.length) throw badRequest('이 시안에는 보정할 실사가 없습니다(브랜드 색 바탕·생성 사진·이미 보정한 사진뿐)');
  const H = await import('./higgsfield'); const R = await import('./mktRetouch');
  const sharp = (await import('sharp')).default;
  const ours = rule0.ours?.length ? rule0.ours : await R.oursOf(t); // 12/03 B①③
  const allowPeople = !!(await (await import('./mktAuto')).settingsOf(t)).allow_generated_people; // 새로 만든 사진에 사람을 둘지(사진에 사람 허용)
  // ① 사진 올리기 + 예상 금액(돈 안 듦) → ② 합계가 한도 안이면 ③ 제출
  const prepared: { p: (typeof photos)[number]; method: Method; swap: boolean; people: boolean; aspect: string; body: Record<string, unknown>; estUsd: number; estFrom: 'api' | 'fallback';
    /** 2단계 ① 지우기 — 보낼 모델·몸체·지운 것·② 예상 금액 */ erase?: { body: Record<string, unknown>; aspect: string; removed: string[]; stagedWhy?: string; nextUsd: number } }[] = [];
  for (const p of photos) {
    const src = await R.libImage(u, p.src);
    const up = await H.hfUploadImage(src.data, src.mime);
    if (!up.ok) throw badRequest(up.error === 'not_configured' ? 'Higgsfield 연동이 꺼져 있습니다(플랫폼 운영 › 생성 연동)' : `사진 올리기 실패: ${up.error}`);
    const md = await sharp(src.data).metadata().catch(() => null);
    let w = md?.width ?? 3; let h = md?.height ?? 4; if ((md?.orientation ?? 1) >= 5) [w, h] = [h, w];
    const aspect = R.nearest(`${w}:${h}`, R.EDIT_MODELS[model].aspects);
    const method: Method = strength === 'strong' ? 'premium_strong' : strength === 'new' ? 'ad_new' : strength === 'clean_strong' ? 'clean_strong' : methodOf(p.vision, people);
    const swap = method !== 'ad_new' && hasPeople(p.vision) && people === 'swap';
    const withPeople = method === 'ad_new' && hasPeople(p.vision) && people === 'swap' && allowPeople;
    const body = R.editBody(model, R.promptFor(method, { swap, ours, people: withPeople }), up.url, aspect);
    const est = await H.hfEstimateUsd(model, body);
    if (!est.ok && !est.unreadable) throw badRequest(`예상 금액을 못 읽어 실행하지 않았습니다: ${est.error}`);
    const estUsd = est.ok ? est.usd : R.FALLBACK_USD.image;
    // 12/03 #168 2단계: AI 가 지울 것(물건·제조사 상표 글자)을 고르면 ① 지우기부터 — 못 고르거나(AI 꺼짐) 없으면 ②(광고 리뉴얼(강))만
    const cl = method === 'clean_strong' ? await R.clutterOf(t, u.id, src.data, ours) : null;
    if (cl?.ok && (cl.items.length || cl.brand)) {
      const a1 = R.nearest(`${w}:${h}`, R.EDIT_MODELS[ERASE_MODEL].aspects);
      const b1 = R.editBody(ERASE_MODEL, R.cleanPrompt(cl.items), up.url, a1);
      const e1 = await H.hfEstimateUsd(ERASE_MODEL, b1);
      if (!e1.ok && !e1.unreadable) throw badRequest(`예상 금액을 못 읽어 실행하지 않았습니다: ${e1.error}`);
      prepared.push({ p, method, swap, people: withPeople, aspect, body, estUsd: e1.ok ? e1.usd : R.FALLBACK_USD.image, estFrom: e1.ok ? 'api' : 'fallback',
        erase: { body: b1, aspect: a1, removed: [...cl.items.map((x) => x.ko), ...(cl.brand ? [R.BRAND_KO] : [])], stagedWhy: R.stagedWhyOf(cl.items), nextUsd: estUsd } });
    } else prepared.push({ p, method, swap, people: withPeople, aspect, body, estUsd, estFrom: est.ok ? 'api' : 'fallback' });
  }
  const total = prepared.reduce((a, x) => a + x.estUsd + (x.erase?.nextUsd ?? 0), 0); // 2단계는 ①+② 합계로 한도 확인
  const capWhy = await capReason(t, total);
  if (capWhy) throw badRequest(`보정본을 만들지 않았습니다 — ${capWhy}`);
  const [cc, hs] = await Promise.all([(await import('./mktAuto')).creditCost(), H.hfSettings()]);
  const items: Item[] = [];
  for (const x of prepared) {
    const m1: EditModel = x.erase ? ERASE_MODEL : model;
    const sub = await H.hfSubmitRaw(m1, x.erase ? x.erase.body : x.body, randomUUID());
    items.push({ src: x.p.src, where: x.p.where, method: x.method, aspect: x.erase ? x.erase.aspect : x.aspect, estUsd: x.estUsd, estFrom: x.estFrom, pv: R.PROMPT_V, model: m1,
      ...(x.method === 'clean_strong' ? { nextModel: model } : {}), ...(x.erase ? { step: 'erase' as const, nextUsd: x.erase.nextUsd, removed: x.erase.removed, ...(x.erase.stagedWhy ? { stagedWhy: x.erase.stagedWhy } : {}) } : {}), ...(/\((업체명|얼굴|원본)\)$/.test(x.p.where) ? { hold: true } : {}), ...(x.swap ? { swap: true } : {}), ...(x.people ? { people: true } : {}),
      ...(sub.ok ? { requestId: sub.requestId, statusUrl: sub.statusUrl ?? null, status: 'generating' as const } : { status: 'failed' as const, error: sub.error }) });
    // 이번 달 생성 비용(원장) — 요청을 보낸 것은 결과와 상관없이 셈(보수적으로, 재변환 시험 길과 같게)
    await sql`insert into mkt_credit_ledger (tenant, content_id, version, kind, credits, note, title)
      values (${t}, ${id}, ${c.current_version}, 'generate_image', ${Math.round(((x.estUsd * hs.usdKrw) / cc.krwPerCreditMax) * 100) / 100}, ${`보정본 재변환(${x.erase ? '2단계 ① 지우기' : `${R.METHODS[x.method].label}${x.swap && x.method !== 'swap_people' ? '·사람 바꾸기' : ''}`}) 약 $${x.estUsd.toFixed(3)}${x.estFrom === 'fallback' ? '(보수 단가)' : ''}`}, ${c.title})`;
  }
  const st: RetouchState = { v: 1, status: 'running', auto: !!o.auto, strength, people, ...(why ? { why } : {}), at: new Date().toISOString(), by: u.id, fromVersion: c.current_version, model, items, estUsd: Math.round(total * 1000) / 1000 };
  if (!items.some((x) => x.status === 'generating')) { st.status = 'failed'; st.note = `재변환 요청을 보내지 못했습니다: ${items[0]?.error ?? '이유 모름'}`; }
  await saveState(id, st);
  await audit(sql, u.id, 'mkt.retouch_content', 'mkt_content', id, { tenant: t, auto: !!o.auto, n: items.length, estUsd: st.estUsd, methods: items.map((x) => x.method), people, model, twoStep: items.filter((x) => x.step === 'erase').length }).catch(() => {});
  if (st.status === 'failed') throw badRequest(st.note!);
  return retouchCheck(t, id, o.auto ? 0 : 8000, t0); // 12/03 데스크톱: 첫 응답이 30초를 넘으면 요청이 끊김 — 접수 뒤 잠깐만 보고 나머지는 [보정 확인]·정기 실행
}

/** 진행 확인 — 끝난 사진은 자료실에 저장, 다 끝나면 수정본. waitMs 동안 기다리며 다시 봄 */
/** 12/03 03:20 데스크톱([보정 확인]이 30초를 넘을 때가 있음): 사진 한 장 받기(내려받기·AI 설명·검사·비교 사진)가 15~20초 — 한 번 부를 때 시간 예산 안에서만 받고 나머지는 다음 [보정 확인]·정기 실행이 이어서
 *  t0 = 요청이 시작된 때(보정 시작은 접수에 쓴 시간도 셈) */
export async function retouchCheck(tenant: string, id: string, waitMs = 0, t0 = Date.now()): Promise<{ retouch: RetouchState | null; version?: number }> {
  const H = await import('./higgsfield');
  const room = (ms: number) => Date.now() - t0 < ms;
  const until = t0 + Math.min(waitMs, 9000); let delay = 1500; let leased = false;
  const need = (x: Item) => x.method === 'ad_new' && !x.fellBack && (x.status === 'failed' || (x.status === 'done' && x.check?.ok === false));
  try {
  for (;;) {
    const c = await contentOf(tenant, id);
    if (!c) throw notFound('콘텐츠를 찾을 수 없습니다');
    const st = c.quality?.retouch as RetouchState | undefined;
    if (!st || st.status !== 'running') return { retouch: st ?? null, version: st?.version };
    if (!leased) { if (!(await lease(id))) return { retouch: st }; leased = true; continue; } // 다른 곳이 받는 중이면 지금 상태만
    const actor = await (await import('./mktAutoVisual')).actorOf(c);
    if (!actor) { st.status = 'failed'; st.note = '자료실에 저장할 사람이 없습니다(활성 계정 없음)'; await saveState(id, st); return { retouch: st }; }
    let changed = false; let did = 0;
    for (const it of st.items.filter((x) => x.status === 'generating')) {
      if (!room(did ? 5000 : 9000)) break; // 처음 9초 안에만 받기 시작, 두 장째는 5초 안일 때만(30초 안에 답)
      const s = await H.hfStatus(it.requestId!, it.statusUrl);
      if (!(s.ok && H.HF_TERMINAL.has(s.status))) continue;
      changed = true; did++;
      if (s.status === 'completed' && s.urls[0] && it.step === 'erase') { // 12/03 #168 2단계 ① 끝 → 그 결과에 ② 광고 리뉴얼(강)을 보냄(같은 줄이 계속 '보정 중')
        try { await renewStep(c, st, it, s.urls[0]); } catch (e: any) { it.status = 'failed'; it.error = `2단계 ② 못 보냄: ${String(e?.message ?? e).slice(0, 160)}`; }
      } else if (s.status === 'completed' && s.urls[0]) {
        try {
          const sv = await saveResult(actor, c, it, s.urls[0]); it.resultId = sv.id; it.compareId = sv.compareId; if (sv.check) it.check = sv.check; it.status = 'done';
          // 12/03 #168: 2단계 결과가 검사에서 걸렸고 남은 글자·물건이 보이면 그 자리만 한 번 더 지움(1회, 한도 안) — 다시 지운 결과로 검사를 다시 함
          if (it.method === 'clean_strong' && !it.retried && sv.left && it.check && !it.check.ok) {
            const rr = await retryStep(c, st, it, sv.left).catch((e: any) => String(e?.message ?? e).slice(0, 160));
            if (typeof rr === 'string') it.retryNote = `남은 것 다시 지우기 안 함: ${rr}`;
          }
        } catch (e: any) { it.status = 'failed'; it.error = String(e?.message ?? e).slice(0, 200); }
      } else { it.status = 'failed'; it.error = s.error ?? s.status; }
    }
    // 12/03 #161 ③(대표 '새로 → 강하게 보정 → 원본 절대 안 씀'): 새로 만든 사진이 실패하거나 검사에 걸리면 그 사진만 강하게 보정으로 한 번 더(한도 안에서)
    if (st.strength === 'new') {
      for (const it of st.items.filter(need)) {
        if (!room(16000)) break; // 대신 보낼 강하게 보정은 다음 [보정 확인]에서(30초 안에 답)
        it.fellBack = true; changed = true;
        const fb = await strongFallback(actor, c, st, it).catch((e: any) => String(e?.message ?? e).slice(0, 200));
        if (typeof fb === 'string') it.error = `${it.error ? `${it.error} · ` : ''}강하게 보정으로 대신 못 함: ${fb}`;
        else { st.items.push(fb); st.estUsd = Math.round((st.estUsd + fb.estUsd) * 1000) / 1000; }
      }
      if (st.items.some(need)) { if (changed) await saveState(id, st); return { retouch: st }; }
    }
    if (!st.items.some((x) => x.status === 'generating')) {
      if (!room(18000)) { if (changed) await saveState(id, st); return { retouch: st }; } // 시안에 넣고 다시 그리기는 다음 [보정 확인]에서
      await finish(c, st, actor); return { retouch: st, version: st.version };
    }
    if (changed) await saveState(id, st);
    if (Date.now() + delay > until) return { retouch: st };
    await new Promise((r) => setTimeout(r, delay)); delay = Math.min(5000, delay * 1.5);
  }
  } finally { if (leased) await db()`update mkt_contents set quality = quality #- '{retouch,busyUntil}' where id = ${id}`.catch(() => {}); }
}

/** 12/03 #161: 새로 만든 사진 대신 같은 원본을 '광고 리뉴얼(강)'으로 — 예상 금액이 이번 달 한도 안일 때만, 원장에 셈 */
async function strongFallback(actor: SessionUser, c: Row, st: RetouchState, it: Item): Promise<Item> {
  const H = await import('./higgsfield'); const R = await import('./mktRetouch'); const V = await import('./mktAutoVisual');
  const src = await R.libImage(actor, it.src);
  const up = await H.hfUploadImage(src.data, src.mime);
  if (!up.ok) throw new Error(`사진 올리기 실패: ${up.error}`);
  const rule = await V.photoRule(c.tenant, c.brand_id); const ours = rule.ours?.length ? rule.ours : await R.oursOf(c.tenant);
  const swap = hasPeople(src.vision) && st.people !== 'remove';
  const model: EditModel = isEditModel(st.model) ? st.model : MODEL;
  const body = R.editBody(model, R.promptFor('premium_strong', { swap, ours }), up.url, R.nearest(it.aspect, R.EDIT_MODELS[model].aspects));
  const est = await H.hfEstimateUsd(model, body);
  if (!est.ok && !est.unreadable) throw new Error(`예상 금액을 못 읽음: ${est.error}`);
  const estUsd = est.ok ? est.usd : R.FALLBACK_USD.image;
  const why = await capReason(c.tenant, estUsd);
  if (why) throw new Error(why);
  const sub = await H.hfSubmitRaw(model, body, randomUUID());
  const [cc, hs] = await Promise.all([(await import('./mktAuto')).creditCost(), H.hfSettings()]);
  await db()`insert into mkt_credit_ledger (tenant, content_id, version, kind, credits, note, title)
    values (${c.tenant}, ${c.id}, ${c.current_version}, 'generate_image', ${Math.round(((estUsd * hs.usdKrw) / cc.krwPerCreditMax) * 100) / 100}, ${`보정본 재변환(광고 리뉴얼(강) — 새로 만든 사진 대신${swap ? '·사람 바꾸기' : ''}) 약 $${estUsd.toFixed(3)}${est.ok ? '' : '(보수 단가)'}`}, ${c.title})`;
  return { src: it.src, where: it.where, method: 'premium_strong', aspect: String(body.aspect_ratio), estUsd, estFrom: est.ok ? 'api' : 'fallback', pv: R.PROMPT_V, fallback: true, model, ...(it.hold ? { hold: true } : {}), ...(swap ? { swap: true } : {}),
    ...(sub.ok ? { requestId: sub.requestId, statusUrl: sub.statusUrl ?? null, status: 'generating' as const } : { status: 'failed' as const, error: sub.error }) };
}

/** 결과 사진 저장 — 원본의 제목·태그·설명·AI 사진 설명을 이어받음(관련 사진 규칙이 그대로 돌게). 사람이 있던 사진은 결과를 AI 로 다시 봄(얼굴이 남았으면 그 규칙대로) */
async function saveResult(actor: SessionUser, c: Row, it: Item, url: string): Promise<{ id: string; compareId: string | null; check?: { ok: boolean; why: string }; left?: { raw: Buffer; texts: { en: string; ko: string }[]; items: { en: string; ko: string }[] } }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`결과 내려받기 실패 ${res.status}`);
  const raw = Buffer.from(await res.arrayBuffer());
  if (raw.length > 80 * 1024 * 1024) throw new Error('결과 파일이 너무 큽니다');
  const sql = db();
  const [o] = await sql<{ title: string; tags: string[]; description: string | null; vision: any }[]>`select coalesce(nullif(title, ''), file_name) as title, tags, description, vision from library_files where id = ${it.src} and tenant = ${c.tenant}`;
  const R = await import('./mktRetouch');
  const label = `${R.METHODS[it.method].label}${it.swap && it.method !== 'swap_people' ? '·사람 바꾸기' : ''}`;
  const fresh = it.method === 'ad_new'; // 12/03 #161 광고 사진으로 새로 — 현장 그대로가 아님(연출 컷)
  const staged = fresh || !!it.stagedWhy; // 12/03 #168 (다) 소화기를 지운 사진도 연출 컷(기록만, 막지 않음)
  const mLabel = (m?: string) => (isEditModel(m) ? R.EDIT_MODELS[m].label : m ?? '');
  const modelNote = it.method === 'clean_strong' && it.removed ? `① ${mLabel(ERASE_MODEL)} 지우기 · ② ${mLabel(it.nextModel)}` : mLabel(it.nextModel ?? it.model ?? MODEL);
  const base = String(o?.title ?? '사진').replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 60) || '사진';
  const data = it.method === 'premium_strong' || it.method === 'clean_strong' ? await R.gradeStrong(raw) : await (await import('sharp')).default(raw).rotate().jpeg({ quality: 92 }).toBuffer();
  const { saveGeneratedFile } = await import('./library');
  const f = await saveGeneratedFile(actor, { fileName: `${base} — ${label}.jpg`, mime: 'image/jpeg', data, title: `${base} — AI 보정`, folder: FOLDER,
    tags: [...new Set([...(o?.tags ?? []).filter((x) => x !== '자동 시안'), 'AI 보정', ...(staged ? ['연출 컷'] : []), ...(fresh ? ['광고용 새 사진'] : [])])], description: `${o?.description ? `${o.description} · ` : ''}AI 보정(${label}, ${modelNote}${it.removed?.length ? ` · 지운 것: ${it.removed.join('·')}` : ''}${it.retried ? ' · 남은 글자·물건 다시 지움' : ''}) — 원본 사진 보존${fresh ? ' · 현장 사진을 참고해 새로 만든 광고 사진(실제 설치 현장·사례로 소개하지 않음)' : ''}${it.stagedWhy ? ` · 연출 컷(${it.stagedWhy})` : ''}`,
    source: 'ai_retouch', space: 'marketing', meta: { retouch: { from: it.src, kind: 'image', method: it.method, model: it.nextModel ?? it.model ?? MODEL, estUsd: it.estUsd, contentId: c.id, at: new Date().toISOString(), pv: it.pv ?? 1, ...(it.swap ? { swap: true } : {}), ...(staged ? { staged: true } : {}),
      ...(it.stagedWhy ? { stagedWhy: it.stagedWhy } : {}), ...(it.removed ? { removed: it.removed } : {}), ...(it.retried ? { retried: true } : {}) } } });
  const ok = o?.vision && !('error' in o.vision);
  const P = await import('./mktPhotos'); const V = await import('./mktAutoVisual');
  const rule = await V.photoRule(c.tenant, c.brand_id); const ours = rule.ours?.length ? rule.ours : await R.oursOf(c.tenant);
  const branded = P.otherBrandsShown(o?.vision, ours).length > 0; // 12/03: 원본에 다른 업체 이름이 보였음 → 결과를 AI 로 다시 읽어 정말 지워졌는지
  // 이어받은 설명: 사람·얼굴 지움 + 보정 표시(pv) · 원본에서 읽은 업체 이름(brands)은 넘기지 않음(지우라고 했음 — 다시 읽으면 그 값으로)
  let copy: Record<string, unknown> | null = null;
  if (ok) { const x: Record<string, unknown> = { ...o.vision, people: 0, faces: false, faceBoxes: [], at: new Date().toISOString(), retouched: true, pv: it.pv ?? 1 }; delete x.brands;
    const pr = await P.photoPrint(data); delete x.w; delete x.h; delete x.ph; if (pr) Object.assign(x, pr); copy = x; } // #174: 크기·지문은 보정본 것으로(원본 것을 이어받지 않음)
  if (copy) await sql`update library_files set vision = ${sql.json(copy as never)} where id = ${f.id}`;
  const orig = await (await import('./mktVideo')).libBytes(c.tenant, it.src, /^image\//).catch(() => null);
  let check: { ok: boolean; why: string } | undefined;
  if (fresh) { // 12/03 #161: 새로 만든 사진은 장면이 달라 늘 AI 로 다시 봄(못 보면 이어받은 설명) → 원본과 나란히 새 사진 검사(같은 종류 시설·글자 없음·깨진 곳·AI 티·같은 얼굴)
    const nv = await P.describePhoto(c.tenant, f.id, actor.id).catch(() => null);
    if ((!nv || 'error' in nv) && copy) await sql`update library_files set vision = ${sql.json(copy as never)} where id = ${f.id}`;
    const ck = orig ? await R.newCheck(c.tenant, actor.id, orig.data, data) : { ok: false, at: new Date().toISOString(), why: '원본을 읽지 못해 검사 못 함' };
    check = { ok: ck.ok, why: ck.why };
    await sql`update library_files set meta = jsonb_set(meta, '{retouch,check}', ${sql.json((ck.ok ? 'pass' : 'fail') as never)}::jsonb) || jsonb_build_object('newCheck', ${sql.json(ck as never)}::jsonb) where id = ${f.id}`;
    if (ck.ok) await sql`update library_files set vision = case when jsonb_typeof(vision) = 'object' and not (vision ? 'error') then vision || ${sql.json({ faces: false, faceBoxes: [], swapped: true } as never)}::jsonb else vision end where id = ${f.id}`;
  } else if (!ok || hasPeople(o?.vision)) { // 사람이 있던 사진은 결과를 AI 로 다시 봄(지웠으면 정말 지워졌는지 · 바꿨으면 새 사람 설명) — 못 보면(AI 꺼짐) 이어받은 설명 그대로
    await P.describePhoto(c.tenant, f.id, actor.id).catch(() => null);
    if (it.swap) { // 12/03 대표(데스크톱 5): 사람 바꾸기 → 원본과 나란히 검사. 통과하면 '얼굴 = 바꾼 사람'(가릴 얼굴 없음)으로 표시, 걸리면 자료실에 남기되 시안·사진 고르기에서 뺌
      const ck = orig ? await R.swapCheck(c.tenant, actor.id, orig.data, data) : { ok: false, at: new Date().toISOString(), why: '원본을 읽지 못해 검사 못 함' };
      check = { ok: ck.ok, why: ck.why };
      await sql`update library_files set meta = jsonb_set(meta, '{retouch,check}', ${sql.json((ck.ok ? 'pass' : 'fail') as never)}::jsonb) || jsonb_build_object('swapCheck', ${sql.json(ck as never)}::jsonb) where id = ${f.id}`;
      if (ck.ok) await sql`update library_files set vision = case when jsonb_typeof(vision) = 'object' and not (vision ? 'error') then vision || ${sql.json({ faces: false, faceBoxes: [], swapped: true } as never)}::jsonb else vision end where id = ${f.id}`;
    }
  } else if (branded) { // 사람 없는 사진: 업체 이름만 다시 읽음 — AI 가 실패하면 이어받은 설명으로 되돌림
    const nv = await P.describePhoto(c.tenant, f.id, actor.id).catch(() => null);
    if (nv && 'error' in nv && copy) await sql`update library_files set vision = ${sql.json(copy as never)} where id = ${f.id}`;
  }
  // 12/03 대표 검수(데스크톱 ②): 사람 바꾸기·새로 만들기가 아닌 보정은 광고 품질 검사(빛번짐·싼 집기·다른 업체 이름·깨진 곳·AI 티) — 걸리면 시안에 안 넣음(AI 꺼짐 = 검사 안 함)
  let left: { raw: Buffer; texts: { en: string; ko: string }[]; items: { en: string; ko: string }[] } | undefined;
  if (!check && orig) {
    const ck = await R.lookCheck(c.tenant, actor.id, orig.data, data, ours);
    if (ck) {
      check = { ok: ck.ok, why: ck.why };
      if (!ck.error && (ck.logo || ck.texts?.length || ck.items?.length)) left = { raw, texts: ck.texts ?? [], items: ck.items ?? [] }; // 2단계 다시 지우기 재료(색 보정 전 결과)
      await sql`update library_files set meta = jsonb_set(meta, '{retouch,check}', ${sql.json((ck.ok ? 'pass' : 'fail') as never)}::jsonb) || jsonb_build_object('lookCheck', ${sql.json(ck as never)}::jsonb) where id = ${f.id}`;
    }
  }
  // 12/03 데스크톱 C6: 원본 | 보정 비교 한 장(0원) — 못 만들어도 보정 결과는 그대로
  let compareId: string | null = null;
  try {
    if (orig) {
      const cmp = await saveGeneratedFile(actor, { fileName: `${base} — 원본·보정 비교.jpg`, mime: 'image/jpeg', data: await R.compareSheet(orig.data, data, fresh ? '광고 사진으로 새로' : 'AI 보정'), title: `${base} — 원본·보정 비교`, folder: FOLDER,
        tags: ['AI 보정', '비교'], description: `원본 | AI 보정(${label}) 나란히 — 서버 그리기(0원)`, source: 'ai', space: 'marketing', meta: { retouchCompare: { from: it.src, result: f.id, contentId: c.id } } });
      compareId = cmp.id;
    }
  } catch { /* 비교 사진 실패는 무시 */ }
  return { id: f.id, compareId, ...(check ? { check } : {}), ...(left ? { left } : {}) };
}

/** 12/03 #168 2단계 ②: ① 지운 결과(내려받아 다시 올림)에 광고 리뉴얼(강) — 고른 모델·같은 비율, 사람 바꾸기는 그대로. 예상 금액이 이번 달 한도 안일 때만, 원장에 셈 */
async function renewStep(c: Row, st: RetouchState, it: Item, url: string) {
  const H = await import('./higgsfield'); const R = await import('./mktRetouch'); const V = await import('./mktAutoVisual');
  const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error(`① 결과 내려받기 실패 ${res.status}`);
  const raw = Buffer.from(await res.arrayBuffer());
  const up = await H.hfUploadImage(raw, 'image/jpeg');
  if (!up.ok) throw new Error(`사진 올리기 실패: ${up.error}`);
  const rule = await V.photoRule(c.tenant, c.brand_id); const ours = rule.ours?.length ? rule.ours : await R.oursOf(c.tenant);
  const model: EditModel = isEditModel(it.nextModel) ? it.nextModel : isEditModel(st.model) ? st.model : MODEL;
  const body = R.editBody(model, R.promptFor('clean_strong', { swap: !!it.swap, ours }), up.url, R.nearest(it.aspect, R.EDIT_MODELS[model].aspects));
  const est = await H.hfEstimateUsd(model, body);
  if (!est.ok && !est.unreadable) throw new Error(`예상 금액을 못 읽음: ${est.error}`);
  const estUsd = est.ok ? est.usd : R.FALLBACK_USD.image;
  const why = await capReason(c.tenant, estUsd);
  if (why) throw new Error(why);
  const sub = await H.hfSubmitRaw(model, body, randomUUID());
  await ledger(c, estUsd, `보정본 재변환(2단계 ② 광고 리뉴얼(강)${it.swap ? '·사람 바꾸기' : ''}) 약 $${estUsd.toFixed(3)}${est.ok ? '' : '(보수 단가)'}`);
  if (!sub.ok) throw new Error(sub.error);
  st.estUsd = Math.round((st.estUsd - (it.nextUsd ?? 0) + estUsd) * 1000) / 1000; it.estUsd = Math.round((it.estUsd + estUsd) * 1000) / 1000; delete it.nextUsd;
  it.step = 'renew'; it.model = model; it.aspect = String(body.aspect_ratio); it.requestId = sub.requestId; it.statusUrl = sub.statusUrl ?? null;
}

/** 12/03 #168: 2단계 결과에서 검사가 찾은 남은 글자·물건만 한 번 더 지움(① 지우기 모델, 색 보정 전 결과에서) — 그 결과로 다시 저장·검사(다시 지우기는 1회) */
async function retryStep(c: Row, st: RetouchState, it: Item, left: { raw: Buffer; texts: { en: string; ko: string }[]; items: { en: string; ko: string }[] }) {
  const H = await import('./higgsfield'); const R = await import('./mktRetouch');
  const list = [...left.texts.map((x) => ({ en: `the remaining lettering: ${x.en}`.slice(0, 160), ko: x.ko })), ...left.items];
  const up = await H.hfUploadImage(left.raw, 'image/jpeg');
  if (!up.ok) throw new Error(`사진 올리기 실패: ${up.error}`);
  const body = R.editBody(ERASE_MODEL, R.cleanPrompt(list), up.url, R.nearest(it.aspect, R.EDIT_MODELS[ERASE_MODEL].aspects));
  const est = await H.hfEstimateUsd(ERASE_MODEL, body);
  if (!est.ok && !est.unreadable) throw new Error(`예상 금액을 못 읽음: ${est.error}`);
  const estUsd = est.ok ? est.usd : R.FALLBACK_USD.image;
  const why = await capReason(c.tenant, estUsd);
  if (why) throw new Error(why);
  const sub = await H.hfSubmitRaw(ERASE_MODEL, body, randomUUID());
  await ledger(c, estUsd, `보정본 재변환(2단계 남은 글자·물건 다시 지우기) 약 $${estUsd.toFixed(3)}${est.ok ? '' : '(보수 단가)'}`);
  if (!sub.ok) throw new Error(sub.error);
  const staged = it.stagedWhy ?? R.stagedWhyOf(left.items);
  Object.assign(it, { retried: true, firstId: it.resultId ?? null, resultId: null, compareId: null, check: undefined, status: 'generating' as const, step: 'retry' as const, requestId: sub.requestId, statusUrl: sub.statusUrl ?? null,
    removed: [...(it.removed ?? []), ...[...left.texts, ...left.items].map((x) => x.ko)], ...(staged ? { stagedWhy: staged } : {}) });
  it.estUsd = Math.round((it.estUsd + estUsd) * 1000) / 1000; st.estUsd = Math.round((st.estUsd + estUsd) * 1000) / 1000;
}
/** 이번 달 생성 비용(원장) — 요청을 보낸 것은 결과와 상관없이 셈(보수적으로) */
async function ledger(c: Row, usd: number, note: string) {
  const H = await import('./higgsfield');
  const [cc, hs] = await Promise.all([(await import('./mktAuto')).creditCost(), H.hfSettings()]);
  await db()`insert into mkt_credit_ledger (tenant, content_id, version, kind, credits, note, title)
    values (${c.tenant}, ${c.id}, ${c.current_version}, 'generate_image', ${Math.round(((usd * hs.usdKrw) / cc.krwPerCreditMax) * 100) / 100}, ${note}, ${c.title})`;
}

/** 다 끝남 → 같은 글·같은 틀로 사진만 바꿔 다시 그려 새 판(승인 대기). 그사이 새 판이 생겼으면 붙이지 않음(보정 사진은 자료실에 남음) */
async function finish(c: Row, st: RetouchState, actor: SessionUser) {
  const sql = db(); const V = await import('./mktAutoVisual');
  // 12/03 대표(데스크톱 5): 사람 바꾸기 검사에서 걸린 사진은 넣지 않음 — 모두 걸리면 수정본(승인 대기)을 만들지 않고 사유
  const rejected = st.items.filter((x) => x.status === 'done' && x.check && !x.check.ok && !x.fellBack);
  const replaced = st.items.filter((x) => x.method === 'ad_new' && x.fellBack); // 12/03 #161: 새로 만든 사진이 실패·검사에 걸려 강하게 보정으로 대신 보낸 것
  const map = new Map(st.items.filter((x) => x.status === 'done' && x.resultId && x.check?.ok !== false).map((x) => [x.src, x.resultId as string]));
  const label = (x: Item) => `${x.method === 'ad_new' ? '광고 사진으로 새로' : x.method === 'swap_people' ? '사람 바꾸기' : x.method === 'remove_people' ? '사람 지우기' : x.method === 'premium_strong' ? '광고 리뉴얼(강)' : x.method === 'clean_strong' ? '2단계(지운 뒤 광고 리뉴얼(강))' : '프리미엄 리뉴얼'}${x.swap && x.method !== 'swap_people' ? '·사람 바꾸기' : ''}`;
  const ckName = (x: Item) => (x.method === 'ad_new' ? '새 사진' : x.swap ? '사람 바꾸기' : '광고 품질'); // 12/03: 광고 품질 = 빛번짐·싼 집기·다른 업체 이름 검사
  const rejNote = (rejected.length ? ` · ${rejected.length}장은 ${[...new Set(rejected.map(ckName))].join('·')} 검사에서 걸려 넣지 않음(${rejected.map((x) => `${x.where}: ${x.check!.why}`).join(' / ').slice(0, 300)})` : '')
    + (replaced.length ? ` · 새로 만든 사진 ${replaced.length}장은 ${replaced.map((x) => `${x.where}: ${x.check && !x.check.ok ? x.check.why : x.error ?? '실패'}`).join(' / ').slice(0, 300)} → 강하게 보정으로 대신` : '');
  st.doneAt = new Date().toISOString();
  if (!map.size) { st.status = 'failed'; st.note = rejected.length || replaced.length ? `보정본을 승인함에 올리지 않았습니다${rejNote} — 보정 사진은 자료실 '마케팅/AI 보정'에 남음(다시 누르면 새로 보정)` : `재변환이 모두 실패해 수정본을 만들지 않았습니다(${st.items[0]?.error ?? '이유 모름'})`; await saveState(c.id, st); return; }
  if (c.current_version !== st.fromVersion) { st.status = 'stale'; st.note = '그사이 새 판이 생겨 보정본을 붙이지 않았습니다 — 보정 사진은 자료실 \'마케팅/AI 보정\'에 있습니다(다시 누르면 새 판으로)'; await saveState(c.id, st); return; }
  const [v] = await sql<{ body: string; media_ids: string[] }[]>`select body, media_ids from mkt_versions where content_id = ${c.id} and version = ${c.current_version}`;
  const media = (v?.media_ids ?? []).map(String);
  const q = c.quality ?? {}; const vis = q.visual ?? {};
  // 블로그 본문 사진: 원본(또는 그 모자이크 사본)을 보정 사진으로
  // 12/03 데스크톱 질문 3(c1d60e88 표지 = 예전 보정본): 시안에 든 사진이 예전 보정본(ai_retouch)이면 원본에서 다시 보정하는데, 그 결과가 예전 보정본 자리에 들어가지 않던 것 —
  //  모자이크 사본(of)과 같이 보정본도 원본(retouch.from)으로 이어서 찾음(표지·장·보정 대기 자리·블로그 본문 모두)
  const refIds = [...new Set([...media.slice(1), ...(Array.isArray(vis.photoIds) ? vis.photoIds : []), vis.photoId, vis.hold,
    ...(Array.isArray(q.pages) ? (q.pages as CardPage[]).flatMap((p) => [p?.photoId, p?.hold]) : [])].filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))];
  const of = new Map((refIds.length ? await sql<{ id: string; of: string | null }[]>`select id::text, case when source = 'mosaic' then meta->>'of' else meta->'retouch'->>'from' end as of
    from library_files where id = any(${refIds}::uuid[]) and source in ('mosaic', 'ai_retouch')` : []).map((r) => [r.id, r.of]));
  const swap = (id: string) => map.get(id) ?? map.get(of.get(id) ?? '') ?? id;
  const held = (id: string) => map.get(id) ?? map.get(of.get(id) ?? '');
  // 12/03 #161 ③ '원본 절대 안 씀'(키트 retouch·new): 보정이 모두 실패·검사에 걸려 원본이 그대로 남는 자리는 원본을 빼고 보정 대기(holdWhy 'raw')로
  const rule0 = await V.photoRule(c.tenant, c.brand_id); const noRaw = !!rule0.use && rule0.use !== 'original';
  const failedSrc = new Set(noRaw ? st.items.filter((x) => !map.has(x.src)).map((x) => x.src) : []);
  let rawHeld = 0;
  const cover: string[] = Array.isArray(vis.photoIds) && vis.photoIds.length ? vis.photoIds.map(String) : vis.photoId ? [String(vis.photoId)] : [];
  let newCover = cover.map(swap);
  const coverRaw = newCover.filter((x) => failedSrc.has(x));
  if (coverRaw.length) { newCover = newCover.filter((x) => !failedSrc.has(x)); rawHeld += coverRaw.length; }
  // 12/03 데스크톱 B②: 다른 업체 이름 때문에 비워 둔 자리(hold)에 글자를 지운 보정본을 넣음 — 보정본을 다시 읽었는데도 다른 업체 이름이 보이면 넣지 않음
  const P = await import('./mktPhotos');
  const rule = await V.photoRule(c.tenant, c.brand_id); const ours = rule.ours?.length ? rule.ours : await (await import('./mktRetouch')).oursOf(c.tenant);
  const resIds = [...map.values()];
  const rv = new Map((await sql<{ id: string; vision: any }[]>`select id::text, vision from library_files where id = any(${resIds}::uuid[])`).map((r) => [r.id, r.vision]));
  const clean = (id: string) => P.otherBrandsShown(rv.get(id), ours).length === 0;
  let placed = 0; let dirty = 0; let placedFace = 0; let placedRaw = 0; // placedRaw = 12/03 #161 키트가 원본을 안 써 비워 둔 자리에 넣은 수 // placedFace = 직원 얼굴 때문에 비워 둔 자리에 사람 바꾼 사본을 넣은 수
  let coverHold: string | null = !cover.length && typeof vis.hold === 'string' ? vis.hold : !newCover.length && coverRaw.length ? coverRaw[0] : null;
  const hr = coverHold ? held(coverHold) : undefined;
  if (hr) { if (clean(hr)) { newCover = [hr]; if (vis.holdWhy === 'face') placedFace++; else if (vis.holdWhy === 'raw') placedRaw++; else placed++; coverHold = null; } else dirty++; }
  const coverHoldWhy = coverHold ? (coverRaw.includes(coverHold) ? 'raw' as const : vis.holdWhy === 'face' ? 'face' as const : vis.holdWhy === 'raw' ? 'raw' as const : null) : null;
  const blog = c.channel === 'blog';
  const content = { ...c, is_test: c.is_test ?? false };
  const bodyIds = blog ? media.slice(1).map(swap).filter((x) => { const raw = failedSrc.has(x); if (raw) rawHeld++; return !raw; }) : null;
  const d = await V.drawAutoVisual(content, v?.body ?? '', { actor, ...(newCover.length > 1 ? { photoIds: newCover } : { photoId: newCover[0] ?? null }), template: vis.template ?? null, ...(bodyIds ? { bodyIds } : {}) });
  let pages: CardPage[] | null = null; let tail: string[];
  if (blog) tail = bodyIds!;
  else if (Array.isArray(q.pages) && media.length > 1) {
    pages = (q.pages as CardPage[]).map((p) => {
      const x: CardPage = { ...p, ...(p.photoId ? { photoId: swap(String(p.photoId)) } : {}) };
      if (x.photoId && failedSrc.has(x.photoId)) { const { photoId: raw, scene: _s, fix: _f, ...rest } = x; rawHeld++; return { ...rest, hold: raw, holdWhy: 'raw' as const }; }
      const r = !x.photoId && typeof x.hold === 'string' ? held(x.hold) : undefined;
      if (r) { if (clean(r)) { if (x.holdWhy === 'face') placedFace++; else if (x.holdWhy === 'raw') placedRaw++; else placed++; x.photoId = r; delete x.hold; delete x.holdWhy; delete x.text; delete x.need; } else dirty++; }
      return x;
    });
    tail = (await V.drawPages(content, pages, { actor, keep: true })).filter(Boolean);
  } else tail = media.slice(1);
  const n = map.size; const kinds = [...new Set(st.items.filter((x) => x.status === 'done' && x.check?.ok !== false).map(label))].join('·');
  const swapped = st.items.filter((x) => x.status === 'done' && x.swap && x.check?.ok).length;
  const failed = st.items.filter((x) => x.status === 'failed').length;
  const fresh = st.items.filter((x) => x.status === 'done' && x.method === 'ad_new' && x.check?.ok).length;
  const stagedN = st.items.filter((x) => x.status === 'done' && x.check?.ok !== false && x.stagedWhy).length; // 12/03 #168 (다)
  const retriedN = st.items.filter((x) => x.status === 'done' && x.retried).length;
  const note = `보정본 — 실사 ${n}장 AI 보정(${kinds}${fresh ? ` · ${fresh}장은 현장 사진을 참고해 광고 사진으로 새로(같은 종류 시설·글자 없음 검사 통과)` : ''}${fresh < n ? ', 구도 유지' : ''} · 다른 업체 이름·로고 지움 · 약 $${st.estUsd.toFixed(2)})${st.why ? ` · ${st.why}` : ''}${swapped ? ` · 사람 ${swapped}장은 다른 사람으로 바꿈(원본과 다른 얼굴·깨진 곳 없음 검사 통과)` : ''}${placed ? ` · 다른 업체 이름을 지운 사본 ${placed}장을 비워 둔 자리에 넣음` : ''}${placedFace ? ` · 직원 얼굴을 다른 사람으로 바꾼 사본 ${placedFace}장을 비워 둔 자리(보정 대기)에 넣음` : ''}${placedRaw ? ` · 원본 대신 보정한 사본 ${placedRaw}장을 비워 둔 자리에 넣음` : ''}${rawHeld ? ` · ${rawHeld}장은 보정이 모두 안 돼 원본을 빼고 보정 대기로 둠(브랜드 키트: 원본 안 씀)` : ''}${stagedN ? ` · ${stagedN}장은 소화기를 지운 연출 컷(기록)` : ''}${retriedN ? ` · ${retriedN}장은 검사에서 남은 글자·물건을 한 번 더 지움` : ''}${rejNote}${dirty ? ` · ${dirty}장은 지운 뒤에도 다른 업체 이름이 보여 넣지 않음` : ''}${failed && !noRaw ? ` · ${failed}장은 보정 실패로 원본 그대로` : ''} · 원본 사진은 자료실에 그대로${st.auto ? ' · 자동' : ''}`;
  const r = await V.attachVisual(content, d.fileId, note, actor.id, d.photoId, true, tail, { template: d.template, photoIds: d.photoIds, pages, photoFix: d.photoFix, coverText: d.coverText, scene: d.scene, gen: d.gen, plain: d.plain, hold: coverHold ?? d.hold, holdWhy: coverHold ? coverHoldWhy : d.holdWhy, need: coverHold ? null : d.need, screenId: d.screenId, tail: true });
  if (!r) { st.status = 'stale'; st.note = '그사이 콘텐츠가 바뀌어 보정본을 붙이지 않았습니다 — 보정 사진은 자료실 \'마케팅/AI 보정\'에 있습니다'; await saveState(c.id, st); return; }
  st.status = 'done'; st.version = r.version; st.note = note;
  await saveState(c.id, st);
  await audit(sql, actor.id, 'mkt.retouch_content_done', 'mkt_content', c.id, { tenant: c.tenant, version: r.version, n, failed }).catch(() => {});
}

/** 정기 실행: ① 진행 중인 보정 확인(한 번에 4건) ② 회사 설정 retouch_auto 를 켠 회사는 승인 대기에 온 자동 제작 시안을 보정본으로(한 번에 2건, 자동 생성 일시정지면 안 함) */
export async function retouchTick(tenant: string, budgetMs = 20000): Promise<{ id: string; status?: string; error?: string }[]> {
  const sql = db(); const out: { id: string; status?: string; error?: string }[] = []; const t0 = Date.now();
  const running = await sql<{ id: string }[]>`select id from mkt_contents where tenant = ${tenant} and quality->'retouch'->>'status' = 'running' order by updated_at limit 4`;
  for (const r of running) {
    if (Date.now() - t0 > budgetMs) break;
    try { const x = await retouchCheck(tenant, r.id, 0); out.push({ id: r.id, status: x.retouch?.status }); } catch (e: any) { out.push({ id: r.id, error: String(e?.message ?? e).slice(0, 200) }); }
  }
  const s = await (await import('./mktAuto')).settingsOf(tenant);
  if (!s.retouch_auto || s.auto_pause || !s.internal) return out;
  const due = await sql<Row[]>`select id, tenant, brand_id, title, channel, kind, created_by, is_test, current_version, status, quality, auto from mkt_contents
    where tenant = ${tenant} and auto and not coalesce(is_test, false) and status = 'pending' and quality->'visual'->>'by' = 'server' and quality->'retouch' is null
      and channel in ('instagram', 'facebook', 'blog') and updated_at > now() - interval '7 days' order by updated_at limit 2`;
  const V = await import('./mktAutoVisual');
  for (const c of due) {
    if (Date.now() - t0 > budgetMs) break;
    const actor = await V.actorOf(c);
    if (!actor) continue;
    try { const x = await retouchStart(actor, c.id, { auto: true }); out.push({ id: c.id, status: x.retouch?.status }); }
    catch (e: any) { // 한도·실사 없음 등 — 같은 글을 다시 시도하지 않게 표시만 남김
      const msg = String(e?.message ?? e).slice(0, 200);
      await saveState(c.id, { v: 1, status: 'failed', auto: true, at: new Date().toISOString(), by: actor.id, fromVersion: c.current_version, model: MODEL, items: [], estUsd: 0, note: msg });
      out.push({ id: c.id, error: msg });
    }
  }
  return out;
}
