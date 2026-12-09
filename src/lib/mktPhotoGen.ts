import { createHash, randomUUID } from 'node:crypto';
import { db } from './db';
import { audit } from './log';
import { isAdmin } from './access';
import { assertSpace } from './spaces';
import { badRequest, forbidden, notFound } from './errors';
import { visionOk } from './mktPhotos';
import { finishLine, lookIn, ownFinishes, peopleWords, placeLine } from './mktFacilityLook';
import { tenantOf, type SessionUser } from './types';
import { seesInternals } from './customerScope';
import type { CardPage, VisualContent } from './mktAutoVisual';
import { EDIT_MODELS, EDIT_MODEL_IDS, editBody, type EditModel } from './mktEditModels';

/**
 * 189차(대표 #685 "모든 장 실사 — 모자라면 실사를 참고해 실사풍으로 생성(크레딧 한도)" · #621 "품질 검수 → 보정/AI 재생성"):
 *  ① 빈 칸 채우기: 서버가 그린 피드·스토리 시안에서 실사가 모자라 브랜드 색으로 남은 칸(표지 — 피드 틀이 없는 브랜드만 · 카드뉴스 장 · 스토리 프레임, 행동 장 빼고)을
 *     같은 브랜드 실사(AI 설명상 실사·홍보물 아님·얼굴 안 보임·화질 괜찮음)를 참고 사진으로 실사풍 생성 → 그 칸만 그 사진으로 다시 그려 새 버전.
 *     회사 설정 photo_gen(기본 꺼짐, 자동 생성 일시정지 중엔 안 함)이면 정기 실행이, 아니면 관리자가 상세 '사진 기록'의 [빈 칸 생성으로 채우기]로.
 *     한 글 2장까지 · 이번 주·이번 달 크레딧 한도 안(진행 중인 생성도 셈) · 시험 글·게시 2시간 안 글 제외.
 *  ② 다시 만들기(#621): 관리자가 사진 AI 설명 목록에서 [AI로 다시 만들기] — 그 사진(얼굴 안 보이는 것만)을 참고로 깨끗한 실사풍 한 장.
 *  생성 사진 = 자료실 '마케팅/AI 생성(실사 참고)'(source ai_ref · 태그 AI 생성·실사 참고·글자없음 · meta.gen 참고 사진) — 사진 고르기에서 실사보다 뒤(−3),
 *  사진 기록·노트에 '생성'으로 따로 보임. 비동기: 제출(요청 id) → 정기 실행이 상태 확인 → 완료분 저장·원장 → 다 끝나면 붙임. 실패·검수 걸림은 과금 없음.
 *  외부 연결은 플랫폼 운영 › 생성 연동(키·켜기·모델 표의 '참고 사진 칸')에서만 — 고객 화면에는 서비스 이름·모델·원인을 내보내지 않는다(#602).
 */
export const FILL_MAX = 4; // 296차: 2 → 4 — 사진 장이 절반이 될 때까지만(레퍼런스 '사진 장 절반 이상', 크레딧 한도 안)
export const GEN_FOLDER = '마케팅/AI 생성(실사 참고)';
const TIMEOUT_MIN = 30;
const TERMINAL = new Set(['completed', 'failed', 'nsfw', 'canceled', 'timeout']);
export const NOT_READY = '사진 생성이 아직 준비되지 않았습니다(운영사 설정)';
const LIMIT = '이번 주(또는 이번 달) 크레딧 한도라 생성하지 않았습니다';
const NO_TEXT_MODEL = '글과 맞는 실사가 없는 칸을 새로 그릴 모델이 아직 준비되지 않았습니다(운영사 설정)';
/** #227 정정(대표 12/05): 검사(글자·얼굴·말이 안 되는 물체·앞에 끼어든 것·AI 티·장면)에 걸린 사진 표시 —
 *  #235 부터 끝까지 걸린 사진은 붙이지 않음(칸은 비워 둠). 예전에 이 표시로 붙은 칸을 읽을 때만 씀 */
export const REDO_MARK = '다시 만들기 필요';
// #235(대표 12/05 저녁 — 43번 생성·279.5 크레딧에 17칸 중 6칸 통과): 다시 만들기는 1번까지 · 장면이 글과 다르면 다시 만들지 않음 · 끝까지 걸린 사진은 붙이지 않고 칸을 비워 둠
const MAX_RETRY = 1;
export const SCREEN_NO_GEN = '화면 캡처 필요 — 이 브랜드는 앱·웹 화면 캡처만 써서 사진을 생성하지 않습니다';
async function limitReason(tenant: string, contentId?: string) { const M = await import('./mktAuto'); return M.planUndecided(await M.settingsOf(tenant)) ? M.undecidedWhy(tenant, contentId) : LIMIT; } // D-56: 체험 무료를 다 썼으면 그 말
type Slot = 'cover' | number;
/** ref = 참고 실사 id — #225: 같은 브랜드 실사가 하나도 없으면 비움(글 내용으로만 실사풍 생성) */
/** #227 topic = 보여 줄 장면(장 제목·요지) · tries = 검사에 걸려 다시 만든 횟수(MAX_RETRY 번까지) · rejected = 검사에 걸린 생성 사진(자료실에 '쓰지않음'으로 남음) · at = 이 요청을 보낸 때
 *  model·per = 이 칸을 만든 모델·장당 크레딧(실사 편집 = 참고 사진 모델, 글로 새로 = Ideogram) · flag = 예전(#227)에 마지막까지 검사에 걸려 '다시 만들기 필요'로 붙인 까닭(#235 부터는 붙이지 않음) */
export type FillJob = { slot: Slot; requestId: string; statusUrl: string; status: string; ref?: string | null; fileId?: string; error?: string; topic?: string; tries?: number; rejected?: string[]; check?: string; at?: string;
  model?: string; per?: number; flag?: string; own?: string[]; // own = #227 회사 자체 실사 설명(다시 만들 때도 같은 기준)
  /** #229 look = 맞는 실사가 없어 글로 새로 그린 칸이 '이런 곳'으로 참고한 현장 사진 id(부서·팀 자료 포함) · lookTeam = 부서·팀 자료 · lookMask = 얼굴을 모자이크해 넘김 · lookErr = 참고 사진을 못 넘겨 글로만 그린 까닭 */
  look?: string | null; lookTeam?: boolean; lookMask?: boolean; lookErr?: string;
  /** #260 gm = 고른 편집 모델로 '그 브랜드 실제 시설 사진(ref 또는 look)을 참고 이미지로 넣어 글 장면을 새로' 만든 칸 */
  gm?: boolean;
  /** #280 fallback = 새로 그리기 모델(Ideogram)이 실패해 편집 모델(현장 참고 사진)로 다시 보낸 기록 — from 모델·실패 까닭·때 */
  fallback?: { from: string; why: string; at: string } };
/** #227 edit = 실사를 고쳐 쓰는 편집 모델로 만든 판 */
export type Fill = { v: number; checked?: number; status: 'generating' | 'done' | 'skipped' | 'failed' | 'stale' | 'none'; reason?: string; model?: string; per?: number; credits?: number; jobs?: FillJob[]; at: string; by: 'auto' | 'manual'; error?: string;
  edit?: boolean; /** #257 지시문에 느낌을 넣은 레퍼런스 보드 게시물 id */ refBoard?: string[]; /** #260 고른 생성 모델(브랜드 키트 '빈 칸 생성 모델' 또는 이번 요청) */ gm?: string };
type Row = VisualContent & { status: string; quality: any; scheduled_at: Date | null };
const COLS = 'c.id, c.tenant, c.brand_id, c.title, c.channel, c.kind, c.created_by, c.is_test, c.current_version, c.status, c.quality, c.scheduled_at, c.auto';

/** 같은 입력이면 같은 키(다시 보내도 두 번 과금되지 않게) — UUID 모양 */
const uuidOf = (s: string) => { const h = createHash('sha1').update(s).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`; };

/** 빈 사진 칸: 피드·스토리 = 표지(틀 없이 그렸고 사진 없음 — 브랜드에 피드 틀이 없을 때만) + 행동 장·스토리 마지막 프레임을 뺀 장 중 사진 없는 장
 *  #225(데스크톱 12/05 '블로그는 빈 칸이 0이라 생성이 안 됨'): 블로그 = 사진 없는 대표 이미지(표지) + 본문 사진이 3장이 될 때까지(번호 = 본문 사진 자리, real = 지금 실사·생성 사진 수 —
 *  도표형 카드는 셈에서 뺌, blogReal 로 셈) */
export function emptySlots(c: { kind: string | null; channel: string }, q: any, templates: boolean, real = 0): Slot[] {
  const out: Slot[] = []; const vis = q?.visual;
  if (c.channel === 'blog') {
    if (vis?.by !== 'server') return [];
    if (!vis.hold && !vis.photoId && !(Array.isArray(vis.photoIds) && vis.photoIds.length)) out.push('cover');
    for (let k = Math.max(0, real); k < BLOG_BODY; k++) out.push(k);
    return out;
  }
  if (c.kind !== 'feed' && c.kind !== 'story') return [];
  // 295차 #835: 단색 바탕 + 글자 표지(visual.plain)도 표지 칸 — 피드 틀이 있는 브랜드여도
  // 12/03 면 배치: 사진 없는 표지는 글과 맞는 실사가 없을 때만(vis.need) — 다른 업체 이름 때문에 보정 대기(hold)인 칸·일부러 글·구조 장(text)은 생성으로 채우지 않음
  if (vis?.by === 'server' && !vis.hold && (vis.plain || vis.need === 'gen' || (!templates && !vis.template && !vis.photoId && !(Array.isArray(vis.photoIds) && vis.photoIds.length)))) out.push('cover');
  const pages: CardPage[] = Array.isArray(q?.pages) ? q.pages : []; const story = c.kind === 'story';
  pages.forEach((p, k) => { if (p.role !== 'cta' && !(story && k === pages.length - 1) && !p.photoId && !p.hold && !p.text && !p.screen && p.need !== 'capture') out.push(k); }); // #235 화면 캡처 장·'캡처 필요' 장은 생성으로 채우지 않음
  return out;
}
/** #225 블로그 본문 사진 자리 수(대표 이미지 빼고 — BLOG_AUTO_MEDIA 4 = 표지 + 본문 3) */
const BLOG_BODY = 3;
/** #225 블로그 본문 사진 중 실사·생성 사진(도표형 카드·자동 시안 = source 'ai' 는 빼고) — 순서 그대로 */
async function blogReal(c: { id: string; tenant: string; current_version?: number | null }): Promise<string[]> {
  const sql = db();
  const [v] = await sql<{ media_ids: string[] }[]>`select v.media_ids from mkt_versions v join mkt_contents k on k.id = v.content_id
    where v.content_id = ${c.id} and v.version = ${c.current_version ?? sql`k.current_version`}`;
  const all = (v?.media_ids ?? []).slice(1).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (!all.length) return [];
  const ok = new Set((await sql<{ id: string }[]>`select id::text from library_files where tenant = ${c.tenant} and id = any(${all}::uuid[]) and coalesce(source, '') <> 'ai'`).map((r) => r.id));
  return all.filter((x) => ok.has(x));
}
/** 빈 칸(블로그는 본문 실사 수를 읽어서) */
async function slotsOf(c: { id: string; tenant: string; kind: string | null; channel: string; current_version?: number | null }, q: any, templates: boolean) {
  return emptySlots(c, q, templates, c.channel === 'blog' && q?.visual?.by === 'server' ? (await blogReal(c)).length : 0);
}
/** #225 블로그 본문 사진 자리 k 의 주제 — 소제목 단락(소제목 + 첫 문장) 순서대로, 모자라면 제목 */
function blogTopic(title: string, body: string, k: number) {
  const T = { head: /^(?:■|##|\[소제목\])/, photo: /^\[\s*사진\s*P?\s*\d{1,2}\s*\]/i };
  const blocks: string[] = []; let cur: { h: string; b: string } | null = null;
  for (const raw of body.split('\n')) {
    const l = raw.trim(); if (!l || T.photo.test(l)) continue;
    if (T.head.test(l)) { if (cur) blocks.push(`${cur.h} — ${cur.b}`); cur = { h: l.replace(/^(?:■|##|\[소제목\])\s*/, ''), b: '' }; continue; }
    if (cur && !cur.b) cur.b = l;
  }
  if (cur) blocks.push(`${cur.h} — ${cur.b}`);
  return blocks[k] ?? `${title} — ${body.split('\n').map((x) => x.trim()).filter((x) => x && !T.photo.test(x))[k + 1] ?? ''}`;
}

async function ready() {
  const H = await import('./higgsfield');
  const hf = await H.hfSettings(); const m = H.refModel(hf.models);
  if (!hf.enabled || !m?.ref) return null;
  const edit = H.isEditModel(m.id);
  // #227 정정: 글과 맞는 실사가 없는 칸은 Ideogram 4 로 새로(모델 표에 켜져 있을 때 — 데스크톱 12/05 운영 비교에서 가장 사진 같음) · 없으면 참고 사진 모델이 편집 모델이 아닐 때 그 모델로 글만으로
  const t = H.textModel(hf.models) ?? (edit ? null : m);
  return { H, hf, m: m as typeof m & { ref: string }, edit, t };
}

/** 사진 AI 설명 화면 [AI로 다시 만들기]: 준비됨(운영사 설정) · 장당 크레딧(고객사에도 크레딧은 보임 — 모델 이름은 안 보냄) */
export async function regenInfo() { const r = await ready(); return { ready: !!r, credits: r ? Number(r.m.credits) || 0 : null }; }

/** #602 자료실 파일 상세(meta)에서 생성 요청 주소·모델·오류 원문은 고객사에 빼고 상태만 */
export function customerMeta(m: any) {
  if (!m || typeof m !== 'object') return m;
  const out = { ...m };
  if (out.regen && typeof out.regen === 'object') out.regen = { status: out.regen.status ?? null, fileId: out.regen.fileId ?? null, at: out.regen.at ?? null };
  if (out.gen && typeof out.gen === 'object') { const { model: _m, ...g } = out.gen; out.gen = g; }
  return out;
}

/** 진행 중인 생성 장 수(빈 칸 채우기 + 다시 만들기) — 한도 계산에 미리 셈 */
async function inflight(tenant: string) {
  const [r] = await db()<{ n: number }[]>`select ((select coalesce(sum((select count(*) from jsonb_array_elements(case when jsonb_typeof(c.quality->'fill'->'jobs') = 'array' then c.quality->'fill'->'jobs' else '[]'::jsonb end) j
        where coalesce(j->>'status', '') not in ('completed', 'failed', 'nsfw', 'canceled', 'timeout'))), 0) from mkt_contents c where c.tenant = ${tenant} and c.quality->'fill'->>'status' = 'generating')
      + (select count(*) from library_files where tenant = ${tenant} and meta->'regen'->>'status' = 'generating')
      + (select coalesce(sum((select count(*) from jsonb_array_elements(case when jsonb_typeof(c.quality->'genCompare'->'jobs') = 'array' then c.quality->'genCompare'->'jobs' else '[]'::jsonb end) j
        where coalesce(j->>'status', '') not in ('completed', 'failed', 'nsfw', 'canceled', 'timeout'))), 0) from mkt_contents c where c.tenant = ${tenant} and c.quality->'genCompare'->>'status' = 'generating'))::int as n`; // #260 모델 비교 진행 중도
  return Number(r?.n ?? 0);
}
/** 크레딧 한도(이번 주·이번 달, 비우면 요금제) 안에서 만들 수 있는 장 수 — 장당 원가가 0이면 한도와 상관없음 */
export async function budgetFor(tenant: string, per: number, want: number, contentId?: string): Promise<number> {
  if (want <= 0) return 0;
  if (!(per > 0)) return want;
  const M = await import('./mktAuto');
  if (M.planUndecided(await M.settingsOf(tenant))) { // 상업화 마감 F4: 요금제 미정 고객 회사는 생성하지 않음
    // D-56(대표 12/09): 단 14일 체험 중이면 시안 3건까지 무료 — 한 건당 TRIAL_CONTENT_CREDITS 안에서(진행 중인 생성도 셈)
    const room = await M.trialFreeClaim(tenant, contentId);
    if (room === null) return 0;
    return Math.max(0, Math.min(want, Math.floor((room - (await inflight(tenant)) * per) / per + 1e-9)));
  }
  const lim = M.limitsOf(await M.settingsOf(tenant)); const use = await M.usageOf(tenant); const busy = (await inflight(tenant)) * per;
  const fit = (limit: number | null, used: number) => (limit === null ? want : Math.floor((limit - used - busy) / per + 1e-9));
  const s = await M.settingsOf(tenant);
  if (M.costMode(s)) { // 270차 #809 내부 회사: 월 실제 비용 한도(원) 안에서
    const g = await M.monthGenKrw(tenant); const each = per * g.perCreditMax;
    return Math.max(0, Math.min(want, Math.floor(((s.cost_cap_krw ?? 0) - g.krw - busy * g.perCreditMax) / each + 1e-9)));
  }
  return Math.max(0, Math.min(want, fit(lim.weeklyCredits, use.weekCredits), fit(lim.monthlyCredits, use.monthCredits)));
}

/** 참고 사진을 바깥 생성 서비스에 올림(우리 자료실 주소는 로그인이 필요해서) — 1536px 안 JPEG 로
 *  #229 mask = 얼굴 자리 — 넘기기 전에 모자이크(직원 얼굴이 바깥 서비스·결과에 나가지 않게) */
async function refUrl(H: typeof import('./higgsfield'), tenant: string, refId: string, cache: Map<string, string>, mask: import('./mktPhotos').FaceBox[] = []) {
  const key = mask.length ? `${refId}:m` : refId;
  const hit = cache.get(key); if (hit) return hit;
  const { libBytes } = await import('./mktVideo');
  const f = await libBytes(tenant, refId, /^image\//);
  if (!f) throw new Error('참고 사진을 읽지 못했습니다');
  const sharp = (await import('sharp')).default;
  const src = mask.length ? await (await import('./mktPhotos')).mosaicFaces(f.data, mask) : f.data;
  const jpg = await sharp(src).rotate().resize({ width: 1536, height: 1536, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  const up = await H.hfUploadImage(jpg, 'image/jpeg');
  if (!up.ok) throw new Error(up.error);
  cache.set(key, up.url); return up.url;
}
/** #229 제작의뢰실 참고 사진도 같은 길(얼굴 가림·1536px JPEG)로 */
export const uploadRef = refUrl;
/** #229 현장 참고 사진 설명 — 사람이 든 한 줄 설명은 빼고 마감·기구 문장만(지시문이 사람을 그리지 않게) */
const lookCaption = (lk: { caption: string; scene: string }) => (peopleWords(lk.caption) ? finishLine(lk.scene) : lk.caption);
/** #229 현장 사진 참고 세기(Ideogram image_weight 1~100 — '입력 사진을 얼마나 지킬지'): 생김새만 따르고 구도는 새로 — 낮은 편 */
export const LOOK_WEIGHT = 35;

/** 생성 지시문 — 참고 실사와 같은 곳·재질·빛, 새 구도 · 글자·로고 없음 · 사람은 회사 설정(사진에 사람 허용)에 따라
 *  12/03 #158 ③: 허용이면 창구 응대 같은 장면에 사람이 나와도 됨 — 실제 사진처럼(매끈한 AI 피부·어색한 손 없이), 실존 인물·유명인 닮지 않게
 *  #227(데스크톱 12/05 검수 a~c): 장 제목·요지를 '보여 줄 장면'으로 맨 앞에 · 참고 실사는 재질·빛만(다른 종류의 곳이면 장면을 따름) ·
 *  간판·벽·종이·화면에 글자·숫자·QR·로고·깨진 글자 모양 없음, 화면은 꺼져 있거나 한 가지 색 · 다시 만들 때는 앞 결과가 걸린 까닭을 덧붙임 */
const ATTEMPT = (n?: number) => ((n ?? 1) >= 2 ? 'Third' : 'Second');
/** #260 C 시설 낱말을 못 찾았을 때의 장소 줄 — 집(거실·침실)이 아니라 운영 시설 */
const NO_HOME = 'Place: an indoor facility or office in South Korea that fits the scene (for example a community center, fitness center, front desk or management office) — never a private home, living room or bedroom.';
/** #229 mode 'look' = 맞는 실사가 없는 칸을 글 내용으로 새로 그리되 같은 시설 종류의 현장 사진을 '이런 곳'으로 함께 넘김 · masked = 참고 사진 얼굴을 모자이크함 */
/** #263 ② 글에 밤·저녁·새벽 시간이 있으면 밤 사진(창밖 어둡게·실내등) */
export const NIGHT_RE = /밤|야간|저녁|새벽|심야|퇴근\s?(후|길)|늦은\s?시간|(오후|저녁|밤)\s?([7-9]|1[0-2])\s?시/;
export function genPrompt(o: { topic: string; refCaption: string; people: boolean; mode: 'fill' | 'regen' | 'text' | 'edit' | 'look' | 'scene'; post?: string; retry?: string; tries?: number; own?: string[]; masked?: boolean; /** #257 이 브랜드 레퍼런스 보드 느낌(brandRefStyle) */ style?: string;
  /** #260 C 브랜드 소개·상품 — 장면·제목에 시설 낱말이 없으면 여기서 장소 종류를 찾음(다짐 '점검 맡김' 장면이 빈 거실로 나옴) */ place?: string[] }) {
  // #227(데스크톱 12/05 운영 시험 — 대표 '실제 사진처럼'): 편집 모델은 새 구도로 그리지 않고 같은 사진에서 고칠 것만(빈 칸 채우기·다시 만들기 모두) — '새 구도'·'깨끗하고 밝고 선명하게' 문구 없음
  if (o.mode === 'edit') {
    const ed = ['Edit the reference photo and keep it the same real photo: the same place, camera position, angle, framing, objects, materials, colors and light. Change only these:',
      '- Fix darkness, blur and noise, like a well-exposed photo from a good phone camera.',
      '- Remove all text, letters, numbers, notices, posters, stickers, logos, brand names, QR codes and barcodes from walls, doors, glass, papers, signs, machines and screens, leaving those surfaces plain. Screens are turned off or show one plain color.',
      '- Remove people (adults and children). Where a person cannot be removed cleanly, keep only their back or hands — never a visible face.',
      '- Do not add any new object, person, sign, plant or decoration, and do not move anything.',
      '- Do not make it overly smooth, glossy, perfect or render-like: keep the natural texture, small imperfections and ordinary look of a real phone photo.'];
    // #263 ② 시간대 — 글이 밤이면 창밖을 어둡게·실내등만
    if (NIGHT_RE.test(`${o.topic} ${o.post ?? ''}`)) ed.splice(ed.length - 2, 0, '- It is night: make the view outside the windows dark and light the room only with its own ceiling lights.');
    if (o.retry) ed.push(`${ATTEMPT(o.tries)} attempt — the previous result was rejected because (Korean): ${o.retry}. Fix that completely and keep everything else the same.`);
    return ed.join('\n').slice(0, 1800);
  }
  // #227 정정 2(데스크톱 12/05 4차 시험 — 대표 '시설 사진이 낙후돼 보인다'): 기본 문체 = 깨끗하고 잘 관리된, 몇 년 된 실제 시설을 영업시간에 휴대폰으로 찍은 사진.
  //  낡음·때·잡동사니 말 없음, '신축 고급·spotless' 도 없음(조감도처럼 나옴) — 실제감은 빛(창 살짝 과다 노출·섞인 조명·바닥 반사)과 시설별 실제 마감·기구(mktFacilityLook)로.
  //  사진 속 소품에 브랜드 색을 넣지 않음(같은 색 소품 반복은 AI 티) — 브랜드 색은 카드 글자·면에서
  const pl0 = o.mode === 'regen' ? { line: '', look: null } : placeLine([o.topic, o.post ?? '', o.refCaption, ...(o.place ?? [])], o.own);
  // #260 C(데스크톱 12/09 '점검·맡김 장면 아닌 빈 거실'): 장면·제목·브랜드 소개 어디에도 시설 낱말이 없으면 집 안이 나오지 않게 장소 종류를 못박음
  const pl = o.mode !== 'regen' && !pl0.line ? { ...pl0, line: NO_HOME } : pl0;
  const lines = [o.mode === 'regen'
    ? 'Recreate the reference photo as a clean, well-lit, sharp photorealistic photograph of the same place and scene: keep the layout, objects, materials and color mood, and fix darkness, blur and noise.'
    : o.mode === 'text' // 글과 맞는 같은 브랜드 실사가 없을 때 — 글 내용만으로, 영업시간에 휴대폰으로 찍은 실제 시설 사진처럼
    ? 'Photo taken on a phone during opening hours at a real place in South Korea that fits the scene below — a modern, clean, well-kept place built a few years ago, photographed as it is. Not a stock photo, not an advertisement, not an interior design visualization.'
    : o.mode === 'scene' // #260(대표 12/09 '레퍼런스를 넣어 새로 — 실사랑 거리가 너무 멂'): 그 브랜드 실제 시설 사진을 참고 이미지로 — 같은 시설 안에서 글 장면을 새 구도로
    ? `Create a new photo taken inside the same real facility as the reference photo — a real phone photo of this brand's own place. Keep its real floor, walls, ceiling, lighting, equipment, materials and colors, and show the scene below in that space from a natural new eye-level angle, like an ordinary phone photo taken during opening hours in South Korea, clean and well kept. Not a stock photo, not an advertisement, not a render. Do not copy the reference's exact composition, people, papers, signs or screens.${o.masked ? ' Pixelated blocks in the reference only hide faces — never draw pixelated blocks.' : ''}`
    : o.mode === 'look' // #229 같은 시설 종류의 현장 사진을 '이런 곳'으로 — 바닥·천장·벽·조명·기구는 따르고 구도·사람·종이·간판·화면은 따르지 않음
    ? `Photo taken on a phone during opening hours at a real place in South Korea that fits the scene below — clean and well kept, photographed as it is. Not a stock photo, not an advertisement, not an interior design visualization. The reference photo is a real photo of this kind of place: follow its floor, ceiling, walls, lighting and equipment, but show the scene below from a new ordinary eye-level angle — do not copy its exact composition, people, papers, signs or screens.${o.masked ? ' Pixelated blocks in the reference only hide faces — never draw pixelated blocks.' : ''}`
    : 'Photo taken on a phone during opening hours at a real place in South Korea — clean and well kept, photographed as it is. Not a stock photo, not an advertisement. Use the reference photo only for the interior materials, equipment and light of the place, from a new ordinary eye-level angle. The place and what happens in it must follow the scene below — if the reference shows a different kind of place (for example a cafe counter when the scene is a gym entrance), do not copy that place.'];
  // #227 정정 2 순서: 장면·다시 만드는 까닭·참고 사진 설명·사람·글자 금지를 앞에(지시문 끝이 잘려도 남게) → 시설 마감·기구 → 촬영·빛 → 깨끗함·소품
  const people = o.people && !pl.look?.noPeople // #227 얼굴 없음(회사 설정 '사진에 사람 허용'과 따로 — 허용이어도 뒷모습·멀리) · 사우나·키즈룸·수영장은 사람 없음
    ? 'People only when the scene needs them, seen directly from behind or far away (only the back of the head) — never a visible face. Ordinary clothes and hair, not models, not airbrushed.'
    : 'No people.';
  const noText = `No text, letters, numbers, QR codes, barcodes, logos, brand names, watermarks, frames or collage anywhere — not even garbled letter-like shapes. Signs, posters, papers, labels and stickers are blank or absent. Every screen (kiosk, monitor, phone, TV) is off or one plain color with no interface. ${o.mode === 'regen' ? 'Natural light, realistic textures, n' : 'Not overly smooth or glossy, n'}ot an illustration, not a 3D render.`;
  const retry = o.retry ? `${ATTEMPT(o.tries)} attempt — the previous result was rejected because (Korean): ${o.retry}. Avoid that completely.` : '';
  const ref = o.refCaption ? `Reference photo (Korean description${o.mode === 'fill' ? ', for materials and light only' : o.mode === 'look' ? ', for the look of the place only' : o.mode === 'scene' ? ', the facility to stay in' : ''}): ${o.refCaption}` : '';
  if (o.mode === 'regen') {
    lines.push(people, noText);
    if (o.topic) lines.push(`Card topic (Korean): ${o.topic}`);
    lines.push(...[ref, retry].filter(Boolean));
  } else {
    const post = (o.post ?? '').trim();
    const scene = isSceneLine(o.topic) ? o.topic.slice(SCENE_MARK.length) : '';
    // #280 ③: 원고 AI 가 장마다 쓴 사진 장면 한 줄(장소·사물·누가 무엇을)이 있으면 그것을 그대로 — 제목·요지보다 구체적
    if (scene) lines.push(`Scene to show (Korean — one concrete photo scene written for this card page: the place, the objects in it and who is doing what; show every object and action it names, nothing unrelated): ${scene}`);
    else if (o.topic) lines.push(`Scene to show (Korean — card page title and gist; depict exactly this, nothing unrelated): ${o.topic}`);
    if (post && !o.topic.includes(post)) lines.push(`Post title (Korean, context only): ${post}`);
    // #263 ②(데스크톱 12/09 모델 비교 — 참고 실사 속 아이·'CCTV 녹화중' 안내문이 결과에 그대로): 참고 사진은 장소만 — 사람·안내문·글자는 따라 그리지 않음
    const keepPlace = o.mode === 'scene' || o.mode === 'look' ? 'From the reference photo keep only the place itself. Leave out every person in it (adults and children), and every notice, sign, sticker, paper, poster and printed word on its walls, doors and glass — do not copy them into the new photo.' : '';
    // #263 ② 시간대: 글에 밤·저녁·새벽이 있으면 창밖은 어둡고 실내등만(예전엔 늘 낮 햇빛 — '밤 11시 상담' 글이 낮 사진)
    const night = NIGHT_RE.test(`${o.topic} ${post}`);
    if (night) lines[0] = lines[0].replace(/during opening hours/g, 'at night while it is still open');
    lines.push(...[retry, ref, keepPlace, people, noText, o.style ?? '', pl.line].filter(Boolean),
      night ? 'Camera: 24mm lens, eye-level, handheld, level horizon. It is night: the windows are dark outside and the room is lit only by its own warm-neutral and cool white ceiling LED lights, neutral colors, no brand color accents, no color grading, no daylight, slight reflections on the floor, everything in focus — no shallow depth of field, no studio or cinematic lighting.'
      : 'Camera: 24mm lens, eye-level, handheld, level horizon. Daylight from windows mixed with cool white ceiling LED lights, neutral colors, no brand color accents, no color grading, windows slightly overexposed, slight reflections on the floor, everything in focus — no shallow depth of field, no studio or cinematic lighting.',
      'Clean and well kept but real: not old, worn, dirty or cluttered, and not a showroom or architectural visualization. A few ordinary props in neutral colors, never several items of one accent color. Nothing and nobody in the foreground (no hands, arms or objects poking in). Everything physically plausible for this kind of place — nothing melted, duplicated or floating.');
  }
  return lines.join('\n').slice(0, 2600); // #227 정정 2: 보통 1,600~2,000자 · #257 레퍼런스 느낌 한 줄(450자까지) 더함
}

/** 생성 결과 → 자료실(마케팅/AI 생성(실사 참고)) JPEG — 깨진 파일은 여기서 걸림 */
async function saveGen(actor: SessionUser, url: string, o: { title: string; tags: string[]; meta: Record<string, unknown>; description: string; aspect?: string; folder?: string }) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`결과 내려받기 실패 ${res.status}`);
  const raw = Buffer.from(await res.arrayBuffer());
  if (raw.length > 30 * 1024 * 1024) throw new Error('결과 파일이 너무 큽니다');
  const sharp = (await import('sharp')).default;
  // #227 모델에 없는 비율(피드 4:5 → 편집 모델은 가장 가까운 7:9)로 받은 결과는 칸 비율로 가운데를 잘라 저장
  const { data: rot, info } = await sharp(raw).rotate().toBuffer({ resolveWithObject: true });
  let img = sharp(rot);
  const [aw, ah] = (o.aspect ?? '').split(':').map(Number); const want = aw > 0 && ah > 0 ? aw / ah : 0; const have = info.width / info.height;
  if (want && Math.abs(Math.log(have / want)) > 0.01) {
    const w = have > want ? Math.round(info.height * want) : info.width; const h = have > want ? info.height : Math.round(info.width / want);
    img = img.extract({ left: Math.floor((info.width - w) / 2), top: Math.floor((info.height - h) / 2), width: w, height: h });
  }
  const data = await img.jpeg({ quality: 90 }).toBuffer();
  const { saveGeneratedFile } = await import('./library');
  const safe = o.title.replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 70) || 'AI 생성 사진';
  const f = await saveGeneratedFile(actor, { fileName: `${safe}.jpg`, mime: 'image/jpeg', data, title: o.title, folder: o.folder ?? GEN_FOLDER, tags: o.tags, description: o.description, source: 'ai_ref', space: 'marketing', meta: o.meta });
  return { id: f.id, data };
}

/** #227(데스크톱 12/05 검수 a~c · 정정 3) 'AI 티 자동 검사'): 빈 칸 생성 사진 검사 — 글자·QR·로고·깨진 글자 모양, 장 장면과 같은 종류의 곳·일인지, 보이는 얼굴,
 *  말이 안 되는 물체·구조, 앞쪽에 끼어든 손·물체, 지나치게 매끈한 면·색 보정(AI 티), 낡고 지저분함, 3D 조감도 같음, 같은 색 소품 반복. AI 비서가 꺼졌거나 검사 자체가 실패하면 null(예전처럼 붙임 — 생성 비용은 이미 들었음) */
const FILL_CHECK_SYSTEM = `MKT_FILL_CHECK
너는 광고 사진 검수자다. AI 가 만든 사진 한 장과, 그 사진이 보여 줘야 할 장면(한국어)을 받는다. 사람이 휴대폰으로 찍은 실제 사진처럼 보여야 통과다.
text: 사진 어디에든 읽히는 글자·숫자·회사 이름·로고·QR 코드·바코드가 있거나, 간판·벽·종이·화면·기기에 글자처럼 보이는 깨진 문자나 글자 모양 무늬가 있으면 true. 화면이 꺼져 있거나 한 가지 색이면 false.
scene: 사진이 장면 설명과 같은 종류의 곳·일을 알아볼 수 있게 보여 주면 true, 다른 종류의 곳이나 일(예: 헬스장 출입 장면인데 카페 계산대·주문 키오스크)이면 false. 장면 설명이 비어 있으면 true.
  장면 설명이 '장면 한 줄:'로 시작하면 더 엄격하게 본다 — 그 줄에 적힌 사물과 행동(누가 무엇을 하는지)이 사진에 알아볼 수 있게 있어야 true. 같은 종류의 곳이라도 적힌 사물이 없거나 행동이 안 보이면 false(예: '러닝머신 앞에서 직원이 회원에게 속도 버튼을 알려 줌'인데 빈 러닝머신만 있음). 사진에 사람을 넣지 않기로 한 경우에도 그 행동에 쓰는 사물·자리는 보여야 한다.
face: 사람 얼굴(앞모습·옆모습)이 알아볼 수 있게 보이면 true. 뒷모습·아주 멀리 작은 사람만 있거나 사람이 없으면 false.
odd: 말이 안 되는 물체·구조가 있으면 true — 녹아내리거나 겹친 물체, 공중에 뜬 물건, 이어지지 않는 벽·천장·바닥, 게이트·문 뒤가 엉뚱한 곳, 깨진 천장 타일 무늬, 손가락·다리 수가 이상한 사람.
front: 화면 앞쪽(가장자리 포함)에 손·팔·물체가 끼어들어 장면을 가리면 true.
fake: 실제 사진이 아니라 AI 그림처럼 보이면 true — 지나치게 매끈하거나 광택 나는 면, 영화·광고 같은 색 보정(청록·주황 색감), 일러스트 느낌, 얕은 심도로 뭉갠 배경.
old: 시설이 낡고 지저분해 보이면 true — 얼룩·때 묻은 바닥, 벗겨진 칠·찢긴 매트, 늘어진 전선·잡동사니, 오래된 관공서·창고 같은 분위기. 광고에 못 쓰는 사진. 깨끗하고 잘 관리된 몇 년 된 시설이면 false.
cgi: 3D 조감도·인테리어 시안처럼 보이면 true — 모든 것이 갓 지은 듯 완벽하고 반듯함, 쓰는 흔적이 전혀 없음, 지나치게 고르게 밝은 빛, 렌더 같은 재질.
accent: 같은 색(청록 등) 소품이 여러 개 반복되거나 브랜드 색을 억지로 넣은 듯한 소품(목도리·가방·수건·화분 등이 모두 같은 색)이 있으면 true.
why 는 한국어 60자 안, 근거만.`;
const FILL_CHECK_FORMAT = { type: 'object', additionalProperties: false, required: ['text', 'scene', 'face', 'odd', 'front', 'fake', 'old', 'cgi', 'accent', 'why'],
  properties: { text: { type: 'boolean' }, scene: { type: 'boolean' }, face: { type: 'boolean' }, odd: { type: 'boolean' }, front: { type: 'boolean' }, fake: { type: 'boolean' },
    old: { type: 'boolean' }, cgi: { type: 'boolean' }, accent: { type: 'boolean' }, why: { type: 'string' } } };
/** #227 face = 얼굴이 알아볼 수 있게 보임(생성 사진에는 얼굴 없음 — 회사 설정과 따로) · odd = 말이 안 되는 물체·구조 · front = 앞쪽에 끼어든 손·물체 · fake = AI 티(매끈·색 보정)
 *  정정 2(데스크톱 12/05): old = 낡고 지저분해 보임 · cgi = 3D 조감도 같음 · accent = 같은 색 소품 반복 */
export type FillCheck = { ok: boolean; text: boolean; scene: boolean; face: boolean; odd?: boolean; front?: boolean; fake?: boolean; old?: boolean; cgi?: boolean; accent?: boolean; why: string; at: string };
export async function fillCheck(tenant: string, actorId: string | null, data: Buffer, topic: string): Promise<FillCheck | null> {
  const P = await import('./ai/provider');
  if (!P.aiEnabled()) return null;
  try {
    const sharp = (await import('sharp')).default;
    const img = await sharp(data).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
    const p = P.anthropicProvider({ maxTokens: 300 });
    const r = await p.chat({ system: FILL_CHECK_SYSTEM, tools: [], format: FILL_CHECK_FORMAT, messages: [{ role: 'user', content: [{ type: 'text', text: `보여 줘야 할 장면: ${topic || '(없음)'}` },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img.toString('base64') } }] as never }] });
    await db()`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
      values (${tenant}, ${actorId}, ${randomUUID()}, ${p.name}, ${r.model ?? p.model}, ${r.usage.input_tokens}, ${r.usage.output_tokens}, ${r.usage.cache_read_input_tokens ?? 0}, ${r.usage.cache_creation_input_tokens ?? 0},
        ${P.costUsd(r.model ?? p.model, r.usage)}, 'marketing_fill_check')`.catch(() => {});
    const j = JSON.parse((r.content as any[]).filter((x) => x.type === 'text').map((x) => x.text).join('')) as Record<'text' | 'scene' | 'face' | 'odd' | 'front' | 'fake' | 'old' | 'cgi' | 'accent' | 'why', unknown>;
    if (typeof j.text !== 'boolean' || typeof j.scene !== 'boolean') return null;
    const face = j.face === true; const odd = j.odd === true; const front = j.front === true; const fake = j.fake === true;
    const old = j.old === true; const cgi = j.cgi === true; const accent = j.accent === true;
    const note = String(j.why ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const why = [j.text ? '글자·QR·로고 모양이 보임' : '', face ? '얼굴이 보임' : '', odd ? '말이 안 되는 물체·구조' : '', front ? '앞쪽에 손·물체가 끼어듦' : '', fake ? 'AI 티(매끈함·색 보정)' : '',
      old ? '낡고 지저분해 보임' : '', cgi ? '3D 조감도 같음' : '', accent ? '같은 색 소품 반복' : '', !j.scene ? (isSceneLine(topic) ? '장면 한 줄의 사물·행동이 안 보임' : '장면이 글과 다름') : ''].filter(Boolean).join('·');
    return { ok: !j.text && j.scene && !face && !odd && !front && !fake && !old && !cgi && !accent, text: j.text, scene: j.scene, face, odd, front, fake, old, cgi, accent,
      why: why ? `${why}${note ? ` — ${note}` : ''}` : note, at: new Date().toISOString() };
  } catch { return null; }
}

const saveFill = async (id: string, f: Fill, v?: number) => {
  const sql = db();
  await sql`update mkt_contents set quality = jsonb_set(coalesce(quality, '{}'::jsonb), '{fill}', ${sql.json(f as never)}::jsonb) where id = ${id} ${v === undefined ? sql`` : sql`and current_version = ${v}`}`;
  return f;
};

/** 칸 비율 — 스토리 세로 · 피드 4:5 · #225 블로그 대표 이미지 정사각·본문 가로 */
const aspectOf = (c: { kind: string | null; channel: string }, slot: Slot) => (c.kind === 'story' ? '9:16' : c.channel !== 'blog' ? '4:5' : slot === 'cover' ? '1:1' : '4:3');
/** #227 negative_prompt 를 받는 모델에만 들어감(hfBody) — 글자·QR·로고 */
const NEGATIVE = 'text, letters, words, numbers, korean characters, garbled text, signage text, QR code, barcode, logo, watermark, user interface on screen, visible face, cgi, 3d render, architectural visualization, glossy, studio lighting, cinematic lighting, shallow depth of field, bokeh, color grading, teal accents, old, worn, dirty, cluttered';

/** #227 정정 2 ④: 글 내용으로 새로 그리는 칸 — 회사 자체 실사 중 같은 시설 사진의 AI 설명(최대 2줄)을 마감·기구 기준으로(사전보다 먼저)
 *  #229 ④(데스크톱 12/05): 부서·팀 현장 사진까지(lookPool) · 장면 설명의 바닥·천장·조명·기구 문장도 · 현장 참고로 고른 사진이 있으면 그 사진 설명 먼저 */
const ownOf = (rows: { vision: unknown }[], texts: string[], look?: { caption: string; scene: string } | null) => {
  const f = lookIn(texts); if (!f) return [];
  const items = rows.filter((x) => visionOk(x.vision) && (x.vision as { kind?: string }).kind !== 'screen').map((x) => { const v = x.vision as { caption: string; scene?: string }; return { caption: v.caption, scene: v.scene ?? '' }; });
  return ownFinishes(f, [...(look ? [{ ...look, sure: true }] : []), ...items]);
};

/** #260 편집 모델 칸 비율 — 모델에 없는 비율은 가장 가까운 값으로 받고 저장할 때 칸 비율로 자름(saveGen) */
const nearestAspect = (want: string, list: readonly string[]) => { const r = (a: string) => { const [w, h] = a.split(':').map(Number); return w > 0 && h > 0 ? w / h : 1; };
  return list.includes(want) ? want : list.reduce((b, a) => (Math.abs(Math.log(r(a) / r(want))) < Math.abs(Math.log(r(b) / r(want))) ? a : b)); };
/** #260 예상 금액을 못 읽을 때 장당 달러(재변환 시험과 같은 보수적 값) */
const EDIT_FALLBACK_USD = 0.15;
type Ready = NonNullable<Awaited<ReturnType<typeof ready>>>;
/** #260 편집 모델 장당 크레딧 — 운영자 모델 표에 그 모델 크레딧이 있으면 그것, 없으면 예상 달러(과금 없음) × 환율 ÷ 1크레딧 최고 단가(원) — 월 비용 한도(원) 셈과 같은 단위 */
async function editPer(r: Ready, model: EditModel): Promise<number> {
  const row = r.hf.models.find((m) => m.id === model && Number(m.credits) > 0); if (row) return Number(row.credits);
  const est = await r.H.hfEstimateUsd(model, editBody(model, 'estimate', 'https://example.com/ref.jpg', '1:1')).catch(() => null);
  const usd = est && est.ok ? est.usd : EDIT_FALLBACK_USD;
  const cc = await (await import('./mktAuto')).creditCost();
  return Math.max(0.1, Math.ceil(((usd * (r.hf.usdKrw || 1400)) / (cc.krwPerCreditMax || 70)) * 10) / 10);
}
export const asGenModel = (x: unknown): EditModel | null => (typeof x === 'string' && (EDIT_MODEL_IDS as readonly string[]).includes(x) ? (x as EditModel) : null);
/** #280 ③ 장면 한 줄로 만든 장면 표시 — genPrompt·fillCheck 가 '사물·행동까지' 기준으로 봄 */
export const SCENE_MARK = '장면 한 줄: ';
export const isSceneLine = (t: string | null | undefined) => !!t && t.startsWith(SCENE_MARK);
/** #260 칸 하나의 장면(장 제목·요지 · 블로그 본문 자리는 소제목 단락 · 표지는 글 제목 + 첫 줄)
 *  #280 ③(데스크톱 12/10): 원고 AI 가 쓴 '사진 장면 한 줄'(장 see · 표지 quality.coverSee)이 있으면 그것을 장면으로 */
function slotTopic(c: { channel: string }, slot: Slot, title: string, body: string, pages: CardPage[], coverSee?: unknown) {
  const page = slot === 'cover' || c.channel === 'blog' ? null : pages[slot];
  const see = c.channel === 'blog' ? '' : slot === 'cover' ? (typeof coverSee === 'string' ? coverSee : '') : page?.see ?? '';
  if (see.trim()) return `${SCENE_MARK}${see}`.replace(/\s+/g, ' ').trim().slice(0, 200);
  const first = body.split('\n').find((x) => x.trim()) ?? '';
  return (page ? `${page.title} — ${page.body}` : c.channel === 'blog' && slot !== 'cover' ? blogTopic(title, body, slot) : `${title} — ${first}`).replace(/\s+/g, ' ').trim().slice(0, 200);
}
/** #260 C 브랜드 소개·상품(장소 종류를 못 찾을 때 씀) */
async function placeOf(brandId: string | null) {
  if (!brandId) return [];
  const [b] = await db()<{ intro: string | null; products: string | null }[]>`select intro, products from mkt_brands where id = ${brandId}`;
  return [b?.intro, b?.products].filter((x): x is string => !!x && !!x.trim()).map((x) => x.slice(0, 300));
}

/** 빈 칸 채우기 시작 — 생성 준비 안 됨·한도는 기록하지 않고 돌려줌(다음 정기 실행이 다시 봄), 빈 칸 없음·참고 실사 없음·요청 실패는 이 버전에 기록
 *  #260 o.model = 이번에 쓸 편집 모델(비면 브랜드 키트 '빈 칸 생성 모델') · o.all = 한 시안에 1장 먼저 규칙 없이 빈 칸 모두(4장까지) */
export async function startFill(c: Row, by: 'auto' | 'manual', o: { model?: EditModel | null; all?: boolean } = {}): Promise<Fill> {
  const sql = db(); const at = new Date().toISOString(); const v = c.current_version; const q = c.quality ?? {};
  const [b] = c.brand_id ? await sql<{ feed: any }[]>`select feed from mkt_brands where id = ${c.brand_id}` : [];
  const V = await import('./mktAutoVisual');
  const blog = c.channel === 'blog';
  const slots = await slotsOf(c, q, V.templateReady(b));
  if (!slots.length) return saveFill(c.id, { v, status: 'none', at, by }, v);
  if ((await V.photoRule(c.tenant, c.brand_id)).src === 'screen') return saveFill(c.id, { v, status: 'none', reason: SCREEN_NO_GEN, at, by }, v); // #235 화면 브랜드(워크인)는 생성 안 함
  // 296차(로컬 10/31 레퍼런스 대조표 '피드 사진 장 절반 이상' 8/8 미통과): 사진·화면이 든 장이 전체의 절반이 될 만큼만 — 단색 표지는 사진이 있어도 1장 채움
  //  #227 (d) 'c1d60e88 피드 2장은 여전히 사진 없음'은 이 규칙이 아니라 면 배치(사진 칸 2장까지, 나머지는 글·구조 장 p.text — emptySlots 에서 빠짐) 때문
  const pg: CardPage[] = Array.isArray(q.pages) ? q.pages : [];
  const vis = q.visual ?? {};
  const coverHas = !vis.plain && (!!vis.photoId || (Array.isArray(vis.photoIds) && vis.photoIds.length > 0) || ['phone', 'laptop'].includes(String(vis.template ?? '')));
  const total = 1 + pg.length; const have = (coverHas ? 1 : 0) + pg.filter((p) => !!p.photoId).length;
  const need = blog ? slots.length : Math.max(Math.ceil(total / 2) - have, slots.includes('cover') ? 1 : 0); // #225 블로그는 빈 칸 모두(표지 + 본문 3장까지)
  const r = await ready();
  if (!r) return { v, status: 'skipped', reason: NOT_READY, at, by };
  // 이미 절반 — 앞 판의 '채움 완료' 기록(장 수·크레딧)은 그대로 두고 이 판을 확인했다는 표시(checked)만
  if (need <= 0) return saveFill(c.id, q.fill?.status === 'done' ? { ...q.fill, checked: v } : { v, status: 'none', at, by }, v);
  // #260(대표 12/09 '레퍼런스를 넣어 새로'): 고른 편집 모델 — 모든 칸을 '그 브랜드 실제 시설 사진을 참고 이미지로 넣어 글 장면을 새로'
  const gm = o.model ?? asGenModel(b?.feed?.genModel);
  const gper = gm ? await editPer(r, gm) : 0;
  const per = gm ? Math.max(gper, Number(r.t?.credits) || 0) : Math.max(Number(r.m.credits) || 0, Number(r.t?.credits) || 0); // 한도 셈은 비싼 모델 값으로(칸마다 편집·새로 그리기가 섞임)
  const [ver] = await sql<{ body: string }[]>`select body from mkt_versions where content_id = ${c.id} and version = ${v}`;
  const pages: CardPage[] = Array.isArray(q.pages) ? q.pages : [];
  const pool = await V.photoPool(c);
  const s = await (await import('./mktAuto')).settingsOf(c.tenant);
  const title = c.title.replace(/^\s*\[시험\]\s*/, '');
  const place = await placeOf(c.brand_id);
  const rstyle = await (await import('./mktReference')).brandRefStyle(c.tenant, c.brand_id).catch(() => null); // #257 레퍼런스 보드 느낌(편집 모드는 같은 사진이라 안 씀)
  // #227(데스크톱 12/05 — 대표 '생성 인물도 시설도 AI 티가 너무 난다, 실제 사진처럼'): 칸마다 글(장 제목·요지 + 글 제목)과 맞는 같은 브랜드 실사를 먼저 찾음(다른 시설·장면 사진은 뺌)
  //  · 편집 모델은 그 실사를 고쳐 씀(같은 장소·구도) — 이 시안에 이미 쓴 사진·다른 칸에 쓴 실사는 다시 안 씀(같은 그림 두 장 방지)
  //  · #227 정정(대표 12/05 '실사가 없으면 반드시 새로 만든다 — 단 AI 느낌 없이'): 맞는 실사가 없는 칸은 Ideogram 4 로 글 내용만으로 새로 그림(만들지 않고 끝내지 않음) — 정정 2: 영업시간에 찍은 깨끗한 실제 시설 사진 문체 + 시설별 실제 마감·기구(회사 실사 설명 먼저)
  //  · #235(#234-4 같은 그림 두 장): 두 번째 누름(한 시안에 1장 먼저 → 나머지)도 이 시안의 생성 사진이 참고한 실사는 다시 참고하지 않음
  const inDraft = new Set<string>([...pages.map((p) => p.photoId), vis.photoId, ...(Array.isArray(vis.photoIds) ? vis.photoIds : []), ...(blog ? await blogReal(c) : []),
    ...pages.map((p) => (p.gen ? p.ref : null)), vis.gen ? vis.ref : null, ...(vis.bodyGen && typeof vis.bodyGen === 'object' ? Object.entries(vis.bodyGen as Record<string, unknown>).filter(([k]) => Array.isArray(vis.bodyIds) && vis.bodyIds.map(String).includes(k)).map(([, x]) => x) : [])].filter((x): x is string => typeof x === 'string'));
  // #235(대표 12/05 '켜더라도 한 시안에 1장 먼저'): 정기 실행은 1장 · 사람이 누른 채우기도 이 시안에 생성 사진이 아직 없으면 1장(대표가 보고 괜찮으면 다시 눌러 나머지) · #260 all = 대표가 보고 '전부' 고른 뒤
  const genHas = pg.some((p) => p.photoId && p.gen) || !!vis.gen || (!!vis.bodyGen && typeof vis.bodyGen === 'object' && Object.keys(vis.bodyGen).length > 0);
  const want = Math.min(FILL_MAX, slots.length, need, by === 'auto' || (!genHas && !o.all) ? 1 : FILL_MAX);
  const cand: { slot: Slot; topic: string; ref: { id: string; caption: string } | null; look?: import('./mktAutoVisual').LookRef | null; gm?: boolean }[] = [];
  // #229(데스크톱 12/05 ①③): 맞는 실사가 없는 칸은 같은 시설 종류(헬스장·골프연습장·독서실·로비 …)의 현장 사진(부서·팀 자료 포함)을 '이런 곳'으로 함께 넘김 — 새로 그릴 모델에 참고 사진 칸이 있을 때만
  //  #260: 고른 편집 모델은 참고 사진이 꼭 있어야 해서 늘 찾음 · 장면·제목에 시설 낱말이 없으면 브랜드 소개·상품에서
  const lookOk = !!gm || !!(r.t && r.H.lookField(r.t.id));
  let lpool: Awaited<ReturnType<typeof V.lookPool>> | null = null; const looksBy = new Map<string, import('./mktAutoVisual').LookRef[]>();
  const lookFor = async (topic: string) => {
    const L = lookOk ? lookIn([topic, title, ...place]) : null; if (!L) return null;
    lpool ??= await V.lookPool(c);
    const scn = gm ? (await import('./mktFacility')).scenesIn(`${topic} ${title}`) : []; const lk = `${L.key}:${scn.map((f) => f.key).join(',')}`;
    let ls = looksBy.get(lk); if (!ls) { ls = await V.lookRefs(c, L, lpool, gm ? { scenes: scn, noPeople: true } : {}); looksBy.set(lk, ls); }
    return ls.find((x) => !cand.some((p) => p.look?.id === x.id)) ?? ls[0] ?? null; // 한 글 안에서는 돌려 씀
  };
  for (const slot of slots) {
    if (cand.filter((p) => p.ref || p.slot === 'cover').length >= want) break; // 실사 칸만으로 다 찼으면 더 볼 필요 없음
    const topic = slotTopic(c, slot, title, String(ver?.body ?? ''), pages, q.coverSee);
    const refs = (await V.refPhotos(c, `${topic} ${c.title}`, pool, { fit: true, strict: !!gm })).filter((x) => !(r.edit || gm) || !inDraft.has(x.id));
    // 한 글 안에서는 참고 실사를 돌려 씀(장마다 다른 그림) — 편집 모델은 같은 실사를 두 칸에 쓰지 않음
    const ref = refs.find((x) => !cand.some((p) => p.ref?.id === x.id)) ?? (r.edit || gm ? null : refs[0] ?? null);
    let look = ref ? null : await lookFor(topic).catch(() => null);
    // #263: 편집 모델(gm)은 장면·장소가 맞고 사람이 없는 사진만 — 예전 '이 브랜드 실사 중 가장 가까운 것'은 없앰(운동실 실사로 상담 장면을 그림). 없으면 이 칸은 비움
    if (gm && (ref || look)) { cand.push({ slot, topic, ref, look, gm: true }); continue; }
    if (!ref && !r.t) continue; // 글로 새로 그릴 모델이 없음(운영사 설정)
    cand.push({ slot, topic, ref: gm ? null : ref, look: gm ? null : look });
  }
  // #227 상업화(자체 사진 우선): 표지(단색이면 꼭 채움) → 글과 맞는 실사가 있는 칸 → 글 내용으로 새로 그리는 칸 순으로 고르고, 칸 순서대로 요청
  const plan = [...cand.filter((p) => p.slot === 'cover'), ...cand.filter((p) => p.slot !== 'cover' && (p.ref || p.gm)), ...cand.filter((p) => p.slot !== 'cover' && !p.ref && !p.gm)].slice(0, want)
    .sort((x, y) => slots.indexOf(x.slot) - slots.indexOf(y.slot));
  if (!plan.length) return saveFill(c.id, { v, status: 'failed', reason: NO_TEXT_MODEL, at, by, model: r.m.id, edit: r.edit }, v);
  const n = await budgetFor(c.tenant, per, plan.length, c.id);
  if (!n) { const why = await limitReason(c.tenant, c.id); const M = await import('./mktAuto'); if (M.costMode(await M.settingsOf(c.tenant))) await M.genCapNotify(c.tenant, why); return { v, status: 'skipped', reason: why, at, by, per }; } // 대표 12/01 I: 한도에 닿으면 알림
  const cache = new Map<string, string>(); const jobs: FillJob[] = []; const errors: string[] = [];
  for (const p of plan.slice(0, n)) {
    try {
      if (p.gm && gm) { // #260 고른 편집 모델 — 참고 사진(맞는 실사 또는 같은 시설 사진, 얼굴은 모자이크)을 넣어 글 장면을 새로
        const src = p.ref ? { id: p.ref.id, caption: p.ref.caption, faces: [] as import('./mktPhotos').FaceBox[] } : { id: p.look!.id, caption: lookCaption(p.look!), faces: p.look!.faces };
        const url = await refUrl(r.H, c.tenant, src.id, cache, src.faces);
        const own = ownOf((lpool as Awaited<ReturnType<typeof V.lookPool>> | null)?.rows ?? pool.rows, [p.topic, title, ...place], p.look ?? null);
        const prompt = genPrompt({ topic: p.topic, post: title, refCaption: src.caption, people: !!s.allow_generated_people, mode: 'scene', own, masked: !!src.faces.length, style: rstyle?.line, place });
        const sub = await r.H.hfSubmitRaw(gm, editBody(gm, prompt, url, nearestAspect(aspectOf(c, p.slot), EDIT_MODELS[gm].aspects)), uuidOf(`fill:${c.id}:v${v}:${p.slot}:${gm}`));
        if (sub.ok) jobs.push({ slot: p.slot, requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'queued', ref: p.ref?.id ?? null, topic: p.topic, at, model: gm, per: gper, gm: true, ...(own.length ? { own } : {}),
          ...(p.look ? { look: p.look.id, ...(p.look.team ? { lookTeam: true } : {}), ...(p.look.faces.length ? { lookMask: true } : {}) } : {}) });
        else errors.push(sub.error);
        continue;
      }
      const mdl = p.ref ? r.m : r.t!;
      let look = p.ref ? null : p.look ?? null; let lookErr: string | undefined;
      let url = p.ref ? await refUrl(r.H, c.tenant, p.ref.id, cache) : null;
      if (look) { try { url = await refUrl(r.H, c.tenant, look.id, cache, look.faces); } catch (e: any) { lookErr = String(e?.message ?? e).slice(0, 120); look = null; } }
      // 다시 만들 때 참고 실사를 빼고 글로 그릴 수도 있어 칸마다 둠 · #229 부서·팀 현장 사진 설명까지(바닥·천장·조명·기구)
      const own = ownOf((lpool as Awaited<ReturnType<typeof V.lookPool>> | null)?.rows ?? pool.rows, [p.topic, title, ...place], look);
      const send = (lk: typeof look, key: string) => r.H.hfSubmit({ kind: 'image', model: mdl.id, negative: NEGATIVE, aspect: aspectOf(c, p.slot), idempotencyKey: uuidOf(key),
        prompt: genPrompt({ topic: p.topic, post: title, refCaption: p.ref?.caption ?? (lk ? lookCaption(lk) : ''), people: !!s.allow_generated_people, mode: p.ref ? (r.edit ? 'edit' : 'fill') : lk ? 'look' : 'text', own, masked: !!lk?.faces.length, style: rstyle?.line, place }),
        ...(p.ref && url ? { ref: { field: r.m.ref, url } } : lk && url ? { ref: { field: r.H.lookField(mdl.id)!, url, weight: LOOK_WEIGHT } } : {}) });
      let sub = await send(look, `fill:${c.id}:v${v}:${p.slot}`);
      if (!sub.ok && look) { lookErr = sub.error.slice(0, 120); look = null; sub = await send(null, `fill:${c.id}:v${v}:${p.slot}:t`); } // #229 참고 사진을 받지 않으면 글로만
      if (sub.ok) jobs.push({ slot: p.slot, requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'queued', ref: p.ref?.id ?? null, topic: p.topic, at, model: mdl.id, per: Number(mdl.credits) || 0, ...(own.length ? { own } : {}),
        ...(look ? { look: look.id, ...(look.team ? { lookTeam: true } : {}), ...(look.faces.length ? { lookMask: true } : {}) } : {}), ...(lookErr ? { lookErr } : {}) });
      else errors.push(sub.error);
    } catch (e: any) { errors.push(String(e?.message ?? e).slice(0, 200)); }
  }
  const error = errors.length ? errors.join(' / ').slice(0, 300) : undefined;
  const more = { edit: gm ? false : r.edit, ...(gm ? { gm } : {}) };
  if (!jobs.length) return saveFill(c.id, { v, status: 'failed', reason: '사진 생성 요청이 실패했습니다 — 잠시 뒤 다시 눌러 주세요', error, at, by, per, model: gm ?? r.m.id, ...more }, v);
  return saveFill(c.id, { v, status: 'generating', jobs, at, by, per, model: gm ?? r.m.id, ...more, ...(error ? { error } : {}), ...(rstyle?.ids.length ? { refBoard: rstyle.ids } : {}) }, v);
}

/** 생성된 사진으로 그 칸만 다시 그려 새 버전 — 그사이 버전·상태가 바뀌었으면 붙이지 않음(사진은 자료실에 남음) */
async function applyFill(c: Row, f: Fill, actor: SessionUser): Promise<Fill> {
  const sql = db(); const V = await import('./mktAutoVisual');
  const stale = (reason: string): Fill => ({ ...f, status: 'stale', reason });
  const [cur] = await sql<any[]>`select current_version, status, quality from mkt_contents where id = ${c.id}`;
  if (!cur || cur.current_version !== f.v || !['pending', 'changes'].includes(cur.status)) return stale('그사이 글이 바뀌어 생성 사진을 붙이지 않았습니다(자료실에는 남아 있습니다)');
  const [ver] = await sql<{ body: string; media_ids: string[] }[]>`select body, media_ids from mkt_versions where content_id = ${c.id} and version = ${f.v}`;
  const q = cur.quality ?? {}; const pages: CardPage[] = Array.isArray(q.pages) ? JSON.parse(JSON.stringify(q.pages)) : [];
  let media = (ver?.media_ids ?? []).map(String);
  const got = (f.jobs ?? []).filter((j) => j.fileId);
  const blog = c.channel === 'blog';
  const pageJobs = blog ? [] : got.filter((j) => j.slot !== 'cover' && pages[j.slot as number]); const coverJob = got.find((j) => j.slot === 'cover');
  const bodyJobs = blog ? got.filter((j) => j.slot !== 'cover').sort((a, b) => (a.slot as number) - (b.slot as number)) : []; // #225 블로그 본문 사진 자리
  if (pageJobs.length && media.length !== 1 + pages.length) return stale('장 수가 달라 생성 사진을 붙이지 못했습니다(자료실에는 남아 있습니다)');
  for (const j of pageJobs) { const p = pages[j.slot as number]; p.photoId = j.fileId!; p.gen = true; p.ref = j.ref ?? undefined; delete p.rel; delete p.need; delete p.text; delete p.card; }
  const c2 = { ...c, current_version: f.v };
  if (pageJobs.length) media = [media[0], ...(await V.drawPages(c2, pages, { keep: true, actor }))];
  let visual = { ...(q.visual ?? {}) };
  // #225 블로그 본문: 지금 실사·생성 사진 + 새로 만든 사진(자리 순서) — 남는 자리는 예전 도표형 카드로(3장까지)
  let blogBody: string[] | null = null;
  if (blog) {
    const real = await blogReal(c2); const made = bodyJobs.map((j) => j.fileId!);
    const cards = media.slice(1).filter((x) => !real.includes(x));
    blogBody = [...real, ...made]; blogBody = [...blogBody, ...cards.slice(0, Math.max(0, BLOG_BODY - blogBody.length))];
    if (bodyJobs.length) visual.bodyGen = { ...((visual.bodyGen ?? {}) as Record<string, string | null>), ...Object.fromEntries(bodyJobs.map((j) => [j.fileId!, j.ref ?? null])) };
    media = [media[0], ...blogBody];
  }
  if (coverJob) {
    const d = await V.drawAutoVisual(c2, ver?.body ?? '', { photoId: coverJob.fileId!, actor, template: (visual.template as string | undefined) ?? null, ...(blogBody?.length ? { bodyIds: blogBody } : {}) });
    media[0] = d.fileId;
    if (blog && d.bodyIds.length) media = [d.fileId, ...d.bodyIds];
    delete visual.need; delete visual.hold; // 12/03 면 배치: 생성 사진 자리를 채움
    visual = { ...visual, fileId: d.fileId, photoId: coverJob.fileId, gen: true, ref: coverJob.ref ?? null, ...(d.photoFix?.length ? { fix: d.photoFix } : {}), tried: [...new Set([...((visual.tried ?? []) as string[]), coverJob.fileId!])].slice(-20) };
    if (d.template) visual.template = d.template;
    if (d.plain) visual.plain = true; else delete visual.plain;
    if (d.coverText?.head) visual.coverText = d.coverText; else delete visual.coverText;
  }
  if (media.length > 1) visual.bodyIds = media.slice(1);
  if (f.refBoard?.length) visual.refBoard = f.refBoard; // #257 어떤 참고 게시물 느낌으로 만들었는지 시안 기록에
  // 295차 #835: 단색 표지 때문에만 수정 요청에 있던 글은 표지 사진이 붙으면 승인 대기로 · #223 F: 사진 검사도 다시(빈 칸이 채워지면 풀림, 다른 문제가 남으면 수정 요청)
  // #257(데스크톱 12/08: 블로그 4장인데 '표지 1 + 본문 3장' 줄이 남아 '사진 필요'): 채운 뒤 사진 수 규칙을 다시 셈 — 예전엔 단색 표지·사진 검사 줄만 다시 봐서
  //  만들 때 붙은 장 수 줄(BLOG_AUTO_RULE·PHOTO_SHORT)이 남아 수정 요청에 머묾 · attachVisual 과 같은 규칙
  const MK = await import('./marketing');
  const rule = MK.mediaRule(c.channel, c.kind, media.length, !!c.auto);
  const hadRule = ((q.issues ?? []) as string[]).some((x) => MK.MEDIA_RULES.includes(x) || x.startsWith(V.PHOTO_SHORT));
  const rest0 = ((q.issues ?? []) as string[]).filter((x) => !MK.MEDIA_RULES.includes(x) && !x.startsWith(V.PHOTO_SHORT));
  const q0 = { ...q, issues: rule ? [...rest0, rule] : rest0, passed: rule ? false : hadRule && !rest0.length ? true : q.passed };
  const st0 = rule && cur.status === 'pending' ? 'changes' : !rule && hadRule && cur.status === 'changes' && q0.passed !== false ? 'pending' : cur.status;
  const p0 = V.plainStatus(c, q0, !!visual.plain, st0);
  const ps = V.withGate(p0, await V.photoGate(c, media, visual, pages.length ? pages : null).catch(() => null), p0.status);
  const redo = (f.jobs ?? []).reduce((n, j) => n + (j.rejected?.length ?? 0), 0); // #227 검사에 걸려 다시 만든 장(크레딧은 들었음)
  const spent = (f.jobs ?? []).reduce((n, j) => n + (j.per ?? f.per ?? 0) * ((j.fileId ? 1 : 0) + (j.rejected?.length ?? 0)), 0); // #227 칸마다 모델(장당 크레딧)이 다를 수 있음
  const done: Fill = { ...f, status: 'done', credits: Math.round(spent * 10) / 10 };
  const noRef = got.filter((j) => !j.ref).length; const withRef = got.length - noRef; const flagged = got.filter((j) => j.flag).length;
  const lookN = got.filter((j) => !j.ref && j.look && !j.gm).length; // #229 그중 현장 사진을 참고한 장
  const sceneN = got.filter((j) => j.gm).length; // #260 실제 시설 사진 참고 새 장면
  const v = f.v + 1;
  const ok = await sql.begin(async (tx) => {
    const [x] = await tx<{ current_version: number }[]>`select current_version from mkt_contents where id = ${c.id} for update`;
    if (!x || x.current_version !== f.v) return false;
    await tx`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, ${v}, ${ver?.body ?? ''}, ${media},
      ${`${sceneN ? `실제 시설 사진을 참고해 글 장면을 새로 만든 사진 ${sceneN}장${got.length > sceneN ? ` · 글 내용으로 ${got.length - sceneN}장` : ''}으로 빈 사진 칸을 채웠습니다(서버 그리기)` : noRef ? `사진 생성 ${got.length}장(글과 맞는 같은 브랜드 실사가 없어 글 내용으로 ${noRef}장${lookN ? `(그중 현장 사진 참고 ${lookN}장)` : ''}${withRef ? ` · ${f.edit ? '실사 편집' : '실사 참고'} ${withRef}장` : ''})` : `${f.edit ? '실사 편집' : '실사 참고 생성'} ${got.length}장`}으로 빈 사진 칸을 채웠습니다(서버 그리기)${bodyJobs.length ? ` · 블로그 본문 사진 ${bodyJobs.length}장` : ''}${pageJobs.length ? ` ${V.photoNote(pages)}` : ''}${redo ? ` · 글자·얼굴·장면·AI 티 검사에 걸려 다시 만든 사진 ${redo}장(걸린 사진은 자료실에 '쓰지않음'으로 남김)` : ''}${flagged ? ` · ${REDO_MARK} ${flagged}장(다시 만들어도 검사에 걸림)` : ''}`}, ${actor.id})`;
    const quality = { ...q, ...(pageJobs.length ? { pages } : {}), visual, fill: done, issues: ps.issues, passed: ps.passed, ...(q.report ? { report: { ...q.report, v } } : {}) };
    await tx`update mkt_contents set current_version = ${v}, status = ${ps.status}, quality = ${tx.json(quality as never)}, reminded_at = null, updated_at = now() where id = ${c.id}`;
    return true;
  });
  if (ok && ps.status === 'pending' && cur.status === 'changes') {
    const M = await import('./mktAuto');
    await M.mktNotify(sql, c, null, { approval: true, type: 'review_requested', title: `표지 사진을 채웠습니다(v${v}): ${c.title}`, body: `단색 바탕 표지를 같은 브랜드 실사${f.edit ? '를 다듬은' : '를 참고해 만든'} 사진 표지로 바꿨습니다 — 승인해 주세요`,
      link: `/s/marketing/approvals?c=${c.id}`, entityType: 'mkt_content', entityId: c.id, dedupeKey: `mktfill:${c.id}:${v}` }).catch(() => {});
  }
  return ok ? done : stale('그사이 글이 바뀌어 생성 사진을 붙이지 않았습니다(자료실에는 남아 있습니다)');
}

/** #227 검사에 걸린 칸을 다시 요청(최대 MAX_RETRY번) — 앞 결과가 걸린 까닭을 지시문에 덧붙임(편집 모델은 같은 실사를 다시 고침).
 *  #235: 장면이 글과 다른 칸은 부르지 않음(pollFill 이 다시 만들지 않고 끝냄). 한도·준비 안 됨이면 까닭(문자열) */
async function retryJob(c: Row, f: Fill, j: FillJob, ck: FillCheck): Promise<true | string> {
  const r = await ready();
  if (!r) return NOT_READY;
  if (j.gm) { // #260 고른 편집 모델 칸 — 같은 참고 사진으로, 걸린 까닭을 덧붙여 다시
    const gm = asGenModel(j.model); const src = j.ref ?? j.look ?? null;
    if (!gm || !src) return '다시 만들 모델·참고 사진을 찾지 못했습니다';
    const per = j.per ?? (await editPer(r, gm));
    if (!(await budgetFor(c.tenant, per, 1, c.id))) return limitReason(c.tenant, c.id);
    try {
      const [lf] = await db()<{ vision: any }[]>`select vision from library_files where id = ${src} and tenant = ${c.tenant} and deleted_at is null`;
      if (!lf) return '참고 사진이 지워져 다시 만들지 않음';
      const { facesToHide } = await import('./mktPhotos');
      const mask = lf.vision?.faces ? facesToHide(lf.vision) : [];
      if (lf.vision?.faces && !mask.length) return '참고 사진 얼굴 자리를 몰라 다시 만들지 않음';
      const cap = j.ref ? String(lf.vision?.caption ?? '') : lookCaption({ caption: String(lf.vision?.caption ?? ''), scene: String(lf.vision?.scene ?? '') });
      const url = await refUrl(r.H, c.tenant, src, new Map(), mask);
      const s = await (await import('./mktAuto')).settingsOf(c.tenant);
      const prompt = genPrompt({ topic: j.topic ?? '', post: c.title.replace(/^\s*\[시험\]\s*/, ''), refCaption: cap, people: !!s.allow_generated_people, mode: 'scene', retry: ck.why, tries: (j.tries ?? 0) + 1, own: j.own, masked: !!mask.length,
        style: (await (await import('./mktReference')).brandRefStyle(c.tenant, c.brand_id).catch(() => null))?.line, place: await placeOf(c.brand_id) });
      const sub = await r.H.hfSubmitRaw(gm, editBody(gm, prompt, url, nearestAspect(aspectOf(c, j.slot), EDIT_MODELS[gm].aspects)), uuidOf(`fill:${c.id}:v${f.v}:${j.slot}:${gm}:r${(j.tries ?? 0) + 1}`));
      if (!sub.ok) return sub.error.slice(0, 120);
      Object.assign(j, { requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'queued', tries: (j.tries ?? 0) + 1, at: new Date().toISOString(), per });
      delete j.error;
      return true;
    } catch (e: any) { return String(e?.message ?? e).slice(0, 120); }
  }
  let ref = j.ref ?? null; if (!ck.scene && ref && r.t) ref = null;
  if (!ref && !r.t) return NO_TEXT_MODEL;
  // #229 현장 참고 사진: 장면이 글과 달랐거나, 얼굴을 가려 넘겼는데 얼굴이 나왔으면 다시 만들 때는 참고 사진 없이 글로만
  let look = !ref && r.t && r.H.lookField(r.t.id) ? j.look ?? null : null; if (look && (!ck.scene || (ck.face && j.lookMask))) look = null;
  const mdl = ref ? r.m : r.t!; const per = Number(mdl.credits) || 0;
  if (!(await budgetFor(c.tenant, per, 1, c.id))) return limitReason(c.tenant, c.id);
  try {
    const s = await (await import('./mktAuto')).settingsOf(c.tenant);
    const [rf] = ref ? await db()<{ caption: string }[]>`select coalesce(vision->>'caption', '') as caption from library_files where id = ${ref}` : [];
    const [lf] = look ? await db()<{ vision: any }[]>`select vision from library_files where id = ${look} and tenant = ${c.tenant} and deleted_at is null` : [];
    const { facesToHide } = await import('./mktPhotos');
    const mask = lf?.vision?.faces ? facesToHide(lf.vision) : [];
    if (look && (!lf || (lf.vision?.faces && !mask.length))) look = null; // 지워졌거나 얼굴 자리를 모르게 됐으면 글로만
    const url = ref ? await refUrl(r.H, c.tenant, ref, new Map()) : look ? await refUrl(r.H, c.tenant, look, new Map(), mask) : null;
    const lk = look && lf ? { caption: String(lf.vision?.caption ?? ''), scene: String(lf.vision?.scene ?? '') } : null;
    const sub = await r.H.hfSubmit({ kind: 'image', model: mdl.id, negative: NEGATIVE, aspect: aspectOf(c, j.slot), idempotencyKey: uuidOf(`fill:${c.id}:v${f.v}:${j.slot}:r${(j.tries ?? 0) + 1}`),
      prompt: genPrompt({ topic: j.topic ?? '', post: c.title.replace(/^\s*\[시험\]\s*/, ''), refCaption: rf?.caption ?? (lk ? lookCaption(lk) : ''), people: !!s.allow_generated_people, mode: ref ? (r.edit ? 'edit' : 'fill') : lk ? 'look' : 'text', retry: ck.why, tries: (j.tries ?? 0) + 1, own: j.own, masked: !!mask.length, style: ref && r.edit ? undefined : (await (await import('./mktReference')).brandRefStyle(c.tenant, c.brand_id).catch(() => null))?.line, place: await placeOf(c.brand_id) }),
      ...(ref && url ? { ref: { field: r.m.ref, url } } : lk && url ? { ref: { field: r.H.lookField(mdl.id)!, url, weight: LOOK_WEIGHT } } : {}) });
    if (!sub.ok) return sub.error.slice(0, 120);
    Object.assign(j, { requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'queued', ref, look: lk ? look : null, lookMask: !!(lk && mask.length), tries: (j.tries ?? 0) + 1, at: new Date().toISOString(), model: mdl.id, per });
    if (!lk) delete j.lookTeam;
    delete j.error;
    return true;
  } catch (e: any) { return String(e?.message ?? e).slice(0, 120); }
}

/** #280(데스크톱 12/10 — 기본 새로 그리기 모델 Ideogram 이 'Generation failed'): 그 칸을 편집 모델(브랜드 키트 '빈 칸 생성 모델', 없으면 기본 편집 모델)로
 *  현장 참고 사진(이 칸이 쓰던 참고 사진 → 없으면 같은 시설 종류 현장 사진, 사람 없는 것)을 넣어 한 번 다시 보냄. 실패 까닭은 j.fallback 에 남김(운영 화면 '자세히') */
async function fallbackJob(c: Row, f: Fill, j: FillJob, why: string): Promise<true | string> {
  const r = await ready();
  if (!r) return NOT_READY;
  const sql = db(); const V = await import('./mktAutoVisual');
  const [b] = c.brand_id ? await sql<{ feed: any }[]>`select feed from mkt_brands where id = ${c.brand_id}` : [];
  const { DEFAULT_EDIT_MODEL } = await import('./mktEditModels');
  const gm = asGenModel(b?.feed?.genModel) ?? DEFAULT_EDIT_MODEL;
  const title = c.title.replace(/^\s*\[시험\]\s*/, ''); const place = await placeOf(c.brand_id);
  const { facesToHide } = await import('./mktPhotos');
  let src: { id: string; caption: string; mask: import('./mktPhotos').FaceBox[]; team: boolean } | null = null;
  if (j.look) {
    const [lf] = await sql<{ vision: any; source: string | null; folder: string | null; tags: string[] | null }[]>`select vision, source, folder, tags from library_files where id = ${j.look} and tenant = ${c.tenant} and deleted_at is null`;
    const mask = lf?.vision?.faces ? facesToHide(lf.vision) : [];
    if (lf && !V.refUnfit(lf) && !(lf.vision?.faces && !mask.length)) src = { id: j.look, caption: lookCaption({ caption: String(lf.vision?.caption ?? ''), scene: String(lf.vision?.scene ?? '') }), mask, team: !!j.lookTeam };
  }
  if (!src) {
    const L = lookIn([j.topic ?? '', title, ...place]);
    if (L) {
      const scn = (await import('./mktFacility')).scenesIn(`${j.topic ?? ''} ${title}`);
      const ls = await V.lookRefs(c, L, await V.lookPool(c), { scenes: scn, noPeople: true });
      const lk = ls[0];
      if (lk) src = { id: lk.id, caption: lookCaption(lk), mask: lk.faces, team: lk.team };
    }
  }
  if (!src) return '참고할 현장 사진(같은 시설 종류·사람 없음)이 없어 편집 모델로 넘기지 못함';
  const per = await editPer(r, gm);
  if (!(await budgetFor(c.tenant, per, 1, c.id))) return limitReason(c.tenant, c.id);
  try {
    const url = await refUrl(r.H, c.tenant, src.id, new Map(), src.mask);
    const s = await (await import('./mktAuto')).settingsOf(c.tenant);
    const prompt = genPrompt({ topic: j.topic ?? '', post: title, refCaption: src.caption, people: !!s.allow_generated_people, mode: 'scene', own: j.own, masked: !!src.mask.length,
      style: (await (await import('./mktReference')).brandRefStyle(c.tenant, c.brand_id).catch(() => null))?.line, place });
    const sub = await r.H.hfSubmitRaw(gm, editBody(gm, prompt, url, nearestAspect(aspectOf(c, j.slot), EDIT_MODELS[gm].aspects)), uuidOf(`fill:${c.id}:v${f.v}:${j.slot}:${gm}:fb`));
    if (!sub.ok) return sub.error.slice(0, 120);
    const now = new Date().toISOString();
    Object.assign(j, { fallback: { from: j.model ?? 'ideogram', why: why.slice(0, 160), at: now }, requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'queued', gm: true, model: gm, per,
      ref: null, look: src.id, lookTeam: src.team, lookMask: !!src.mask.length, at: now });
    delete j.error; delete j.lookErr;
    return true;
  } catch (e: any) { return String(e?.message ?? e).slice(0, 120); }
}

/** 진행 중인 빈 칸 채우기 확인 — 완료분 저장·원장, 다 끝나면 붙임 */
async function pollFill(c: Row): Promise<Fill> {
  const sql = db(); const f: Fill = JSON.parse(JSON.stringify(c.quality.fill));
  const H = await import('./higgsfield'); const V = await import('./mktAutoVisual');
  const [b] = c.brand_id ? await sql<{ name: string }[]>`select name from mkt_brands where id = ${c.brand_id}` : [];
  const brand = String(b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  let actor: SessionUser | null = null;
  for (const j of f.jobs ?? []) {
    if (TERMINAL.has(j.status)) continue;
    const old = Date.now() - new Date(j.at ?? f.at).getTime() > TIMEOUT_MIN * 60000; // #227 다시 만든 요청은 그 요청을 보낸 때부터
    const st = await H.hfStatus(j.requestId, j.statusUrl);
    if (!st.ok) { if (!st.retry || old) { j.status = st.retry ? 'timeout' : 'failed'; j.error = st.error; } continue; }
    if (st.status === 'completed') {
      try {
        if (!st.urls[0]) throw new Error('완료됐지만 결과 주소가 없음');
        actor ??= await V.actorOf(c);
        if (!actor) throw new Error('저장할 계정이 없습니다');
        const [rf] = j.ref ? await sql<{ title: string }[]>`select coalesce(nullif(title, ''), file_name) as title from library_files where id = ${j.ref}` : [];
        // #229 현장 사진 참고 — 부서·팀 자료는 이름을 생성 사진 설명에 쓰지 않음(마케팅 자료실은 그 팀 밖 사람도 봄) · 사진 기록은 볼 권한에 따라 이름을 보여 줌
        const lookOn = !j.ref && !!j.look;
        const [lf] = lookOn ? await sql<{ title: string }[]>`select coalesce(nullif(title, ''), file_name) as title from library_files where id = ${j.look!}` : [];
        const where = j.slot === 'cover' ? '표지' : c.channel === 'blog' ? `본문 사진 ${(j.slot as number) + 1}` : `${(j.slot as number) + 2}장`;
        const edit = !!(f.edit && j.ref && !j.gm); // #227 실사를 고쳐 쓴 사진
        const scene = !!j.gm; // #260 그 브랜드 실제 시설 사진을 참고 이미지로 넣어 글 장면을 새로
        const desc = scene ? `실제 시설 사진 참고 새 장면 — 참고: ${j.ref ? rf?.title ?? '같은 브랜드 실사' : j.lookTeam ? '부서·팀 자료 현장 사진' : lf?.title ?? '같은 브랜드 실사'}${j.lookMask ? '(얼굴 가려 넘김)' : ''}`
          : edit ? `실사 편집 — 원본: ${rf?.title ?? '같은 브랜드 실사'}` : j.ref ? `실사 참고 생성 — 참고: ${rf?.title ?? '같은 브랜드 실사'}`
          : lookOn ? `현장 사진 참고 생성 — 글과 맞는 같은 브랜드 실사가 없어 글 내용으로, 참고: ${j.lookTeam ? '부서·팀 자료 현장 사진' : lf?.title ?? '현장 사진'}${j.lookMask ? '(얼굴 가려 넘김)' : ''}`
          : '실사풍 생성 — 글과 맞는 같은 브랜드 실사가 없어 글 내용으로'; // #225 · #227
        const model = j.model ?? f.model ?? null; const per = j.per ?? f.per ?? 0;
        const g = await saveGen(actor, st.urls[0], { title: `${brand ? `${brand} ` : ''}${c.title.replace(/^\s*\[시험\]\s*/, '').slice(0, 30)} ${where} — AI ${edit ? '편집(실사)' : scene ? '생성(실제 시설 참고 새 장면)' : `생성(${j.ref ? '실사 참고' : lookOn ? '현장 참고' : '글 내용'})`}`,
          tags: ['AI 생성', ...(edit ? ['실사 편집'] : []), j.ref || scene ? '실사 참고' : '글로 생성', ...(scene ? ['새 장면'] : []), ...(lookOn ? ['현장 참고'] : []), '글자없음', ...(brand ? [brand] : [])], description: desc, aspect: aspectOf(c, j.slot),
          meta: { gen: { kind: 'fill', ref: j.ref, contentId: c.id, slot: j.slot, model, ...(edit ? { edit: true } : {}), ...(scene ? { scene: true } : {}), ...(j.tries ? { tries: j.tries } : {}),
            ...(lookOn ? { look: j.look, ...(j.lookTeam ? { lookTeam: true } : {}), ...(j.lookMask ? { lookMask: true } : {}) } : {}) } } });
        const [led] = await sql<{ id: string }[]>`insert into mkt_credit_ledger (tenant, content_id, version, kind, credits, note, created_by, title) values (${c.tenant}, ${c.id}, ${f.v}, 'generate_image', ${per},
          ${`${scene ? '실제 시설 사진 참고 새 장면' : edit ? '실사 편집' : j.ref ? '실사 참고 생성' : lookOn ? '현장 사진 참고 생성' : '실사풍 생성'}(${where})${j.tries ? ' — 다시 만듦' : ''}`}, ${actor.id}, ${c.title}) returning id`;
        // #227(대표 12/05 정정): 붙이기 전 자동 검사 — 글자·QR·로고 모양, 얼굴, 말이 안 되는 물체·구조, 앞쪽에 낀 손·물체, AI 티(매끈함·색 보정), 장면 다름
        //  #235: 걸리면 MAX_RETRY(1)번만 다시 만들고(걸린 사진은 자료실에 '쓰지않음'), 장면이 글과 다르면 다시 만들지 않음 ·
        //  끝까지 걸리면 붙이지 않고 칸을 비워 둠(작업 상태 failed · 까닭은 error)
        const ck = await fillCheck(c.tenant, actor.id, g.data, j.topic ?? '');
        if (ck) await sql`update library_files set meta = jsonb_set(coalesce(meta, '{}'::jsonb), '{gen,check}', ${sql.json(ck as never)}::jsonb) where id = ${g.id}`;
        if (ck && !ck.ok) {
          // #235(#234-1·6): 장면이 글과 다르면 다시 만들지 않음(같은 글로 또 다른 장면 — 크레딧만 듦) · 다시 만들기는 1번까지 · 끝까지 걸린 사진은 붙이지 않고 칸을 비워 둠(자료실에 '쓰지않음')
          const again = !ck.scene ? '장면이 글과 달라 다시 만들지 않음' : (j.tries ?? 0) < MAX_RETRY ? await retryJob(c, f, j, ck) : `다시 만들기는 ${MAX_RETRY}번까지`;
          await sql`update library_files set tags = array_append(array_remove(coalesce(tags, '{}'), '글자없음'), '쓰지않음'), description = ${`${desc} · 검사에 걸려 쓰지 않음: ${ck.why}`.slice(0, 300)} where id = ${g.id}`;
          // #281(데스크톱 12/10 ⓑ 버린 사진에도 크레딧이 듦): 원장 줄에 '검사에 걸려 버림'을 붙여 원장에서도 구분
          if (led) await sql`update mkt_credit_ledger set note = left(note || ' — 검사에 걸려 버림', 300) where id = ${led.id}`;
          j.rejected = [...(j.rejected ?? []), g.id]; j.check = ck.why;
          if (again !== true) { j.status = 'failed'; j.error = `검사에 걸려 붙이지 않음(칸은 비워 둠) — ${ck.why} · ${again}`.slice(0, 200); }
          continue;
        }
        j.fileId = g.id; j.status = 'completed'; if (ck?.ok) delete j.flag;
      } catch (e: any) { j.status = 'failed'; j.error = String(e?.message ?? e).slice(0, 200); }
    } else if (H.HF_TERMINAL.has(st.status)) {
      const why = st.error ?? `생성 ${st.status}`;
      // #280 새로 그리기 모델(Ideogram)이 실패 → 편집 모델 + 현장 참고 사진으로 한 번 다시(과금 없는 실패라 크레딧은 그대로)
      if (st.status === 'failed' && !j.gm && !j.fallback && j.model === H.TEXT_PHOTO_MODEL) {
        const fb = await fallbackJob(c, f, j, why).catch((e: any) => String(e?.message ?? e).slice(0, 120));
        if (fb === true) continue;
        j.fallback = { from: j.model, why: `${why.slice(0, 120)} · 편집 모델로 넘기지 못함: ${fb}`.slice(0, 200), at: new Date().toISOString() };
      }
      j.status = st.status; j.error = why;
    }
    else if (old) { j.status = 'timeout'; j.error = `${TIMEOUT_MIN}분 안에 끝나지 않음`; }
    else j.status = st.status;
  }
  if (!(f.jobs ?? []).every((j) => TERMINAL.has(j.status))) return saveFill(c.id, f);
  const rejected = (f.jobs ?? []).reduce((n, j) => n + (j.rejected?.length ?? 0), 0);
  const spent = (f.jobs ?? []).reduce((n, j) => n + (j.per ?? f.per ?? 0) * ((j.fileId ? 1 : 0) + (j.rejected?.length ?? 0)), 0);
  if (!(f.jobs ?? []).some((j) => j.fileId)) return saveFill(c.id, { ...f, status: 'failed', ...(spent ? { credits: Math.round(spent * 10) / 10 } : {}),
    reason: rejected ? `만든 사진 ${rejected}장이 검사에 걸려 붙이지 않았습니다(칸은 비워 둠) — 자료실 «${GEN_FOLDER}»에 '쓰지않음'으로 남아 있습니다` : '사진을 만들지 못했습니다 — 잠시 뒤 다시 눌러 주세요',
    error: (f.jobs ?? []).map((j) => j.error).filter(Boolean).join(' / ').slice(0, 300) });
  actor ??= await V.actorOf(c);
  if (!actor) return saveFill(c.id, { ...f, status: 'failed', reason: '저장할 계정이 없습니다' });
  const out = await applyFill(c, f, actor);
  return out.status === 'done' ? out : saveFill(c.id, out);
}

/** #260 ① 모델 비교(데스크톱 12/09 '같은 지시문으로 2~3개 모델 1장씩 나란히'): 한 칸(기본 첫 빈 칸)·같은 장면·같은 참고 사진으로 모델마다 1장 — 시안에는 붙이지 않고
 *  자료실 «마케팅/AI 생성 비교»에 '쓰지않음'으로(사진 고르기에 안 들어감) · 결과는 quality.genCompare(상세 창에 나란히) · 한도·원장은 빈 칸 채우기와 같음 */
export const CMP_FOLDER = '마케팅/AI 생성 비교';
export const CMP_MAX = 3;
type CmpJob = { model: string; requestId: string; statusUrl: string; status: string; per: number; fileId?: string; error?: string; check?: string; ok?: boolean; at?: string };
export type GenCompare = { v: number; slot: Slot; topic: string; ref: string | null; refKind: 'real' | 'look' | null; at: string; by: string; status: 'generating' | 'done' | 'failed'; jobs: CmpJob[]; credits?: number; reason?: string };
const saveCmp = (id: string, g: GenCompare) => db()`update mkt_contents set quality = jsonb_set(coalesce(quality, '{}'::jsonb), '{genCompare}', ${db().json(g as never)}::jsonb), updated_at = now() where id = ${id}`;
const slotName = (c: { channel: string }, x: Slot) => (x === 'cover' ? '표지' : c.channel === 'blog' ? `본문 사진 ${x + 1}` : `${x + 2}장`);
const CMP_DEFAULT: EditModel[] = ['bytedance/seedream/v5.0/pro/edit', 'kling-image/v4.0/edit'];

async function startCompare(u: SessionUser, c: Row, o: { models?: unknown; slot?: unknown }): Promise<GenCompare> {
  const r = await ready(); if (!r) throw badRequest(NOT_READY);
  const sql = db(); const V = await import('./mktAutoVisual'); const q = c.quality ?? {};
  if ((await V.photoRule(c.tenant, c.brand_id)).src === 'screen') throw badRequest(SCREEN_NO_GEN);
  const [b] = c.brand_id ? await sql<{ feed: any }[]>`select feed from mkt_brands where id = ${c.brand_id}` : [];
  const pages: CardPage[] = Array.isArray(q.pages) ? q.pages : [];
  const slots = await slotsOf(c, q, V.templateReady(b));
  const okSlot = (x: unknown): x is Slot => x === 'cover' || (typeof x === 'number' && Number.isInteger(x) && x >= 0 && (c.channel === 'blog' ? x < BLOG_BODY : x < pages.length));
  const slot: Slot = okSlot(o.slot) ? o.slot : slots[0] ?? 'cover';
  // 모델: 운영자 모델 표의 '글로 새로 그리는' 모델(지금 기본) + 실사 편집 모델 2개 — 최대 3개
  const allowed = new Set<string>([...(r.t ? [r.t.id] : []), ...EDIT_MODEL_IDS]);
  const asked = Array.isArray(o.models) ? [...new Set(o.models.filter((x): x is string => typeof x === 'string'))] : null;
  if (asked && asked.some((x) => !allowed.has(x))) throw badRequest('비교할 수 없는 모델이 있습니다');
  const models = (asked?.length ? asked : [...(r.t ? [r.t.id] : []), ...CMP_DEFAULT]).slice(0, CMP_MAX);
  const [ver] = await sql<{ body: string }[]>`select body from mkt_versions where content_id = ${c.id} and version = ${c.current_version}`;
  const title = c.title.replace(/^\s*\[시험\]\s*/, '');
  const topic = slotTopic(c, slot, title, String(ver?.body ?? ''), pages, q.coverSee);
  const place = await placeOf(c.brand_id);
  // 참고 사진 하나를 모든 모델에 같이: 글과 맞는 같은 브랜드 실사 → 같은 시설 종류 현장 사진
  //  #263(데스크톱 12/09 '밤 11시 상담·등록 글에 운동실 실사·아이가 든 실사'): 글 장면(상담·출입·청소)과 장소 종류가 맞고 사람이 없는 사진만 — 예전 '가장 가까운 아무 실사'는 없앰, 없으면 생성하지 않음
  const pool = await V.photoPool(c);
  const scn = (await import('./mktFacility')).scenesIn(`${topic} ${title}`);
  const fit = (await V.refPhotos(c, `${topic} ${c.title}`, pool, { fit: true, strict: true }))[0];
  let src: { id: string; caption: string; faces: import('./mktPhotos').FaceBox[]; kind: 'real' | 'look' } | null = fit ? { id: fit.id, caption: fit.caption, faces: [], kind: 'real' } : null;
  if (!src) { const L = lookIn([topic, title, ...place]); if (L) { const lk = (await V.lookRefs(c, L, await V.lookPool(c), { scenes: scn, noPeople: true }))[0]; if (lk) src = { id: lk.id, caption: lookCaption(lk), faces: lk.faces, kind: 'look' }; } }
  if (!src) throw badRequest(`맞는 실사 없음 — 이 칸 장면(${topic.slice(0, 40)}${scn.length ? ` · ${scn.map((f) => f.label).join('·')} 장면` : ''})과 장소 종류가 맞고 사람이 없는 실사가 없어 비교하지 않았습니다. 자료실에 그 장면 사진을 올려 주세요`);
  const perOf = async (m: string) => { const e = asGenModel(m); return e ? editPer(r, e) : Number(r.t?.credits) || 0; };
  const pers = await Promise.all(models.map(perOf));
  const n = await budgetFor(c.tenant, Math.max(...pers), models.length);
  if (!n) throw badRequest(await limitReason(c.tenant));
  const s = await (await import('./mktAuto')).settingsOf(c.tenant);
  const rstyle = await (await import('./mktReference')).brandRefStyle(c.tenant, c.brand_id).catch(() => null);
  const own = ownOf(pool.rows, [topic, title, ...place], null);
  const at = new Date().toISOString(); const cache = new Map<string, string>(); const jobs: CmpJob[] = []; const errors: string[] = [];
  const url = src ? await refUrl(r.H, c.tenant, src.id, cache, src.faces) : null;
  for (const [k, m] of models.slice(0, n).entries()) {
    try {
      const e = asGenModel(m); const key = uuidOf(`cmp:${c.id}:v${c.current_version}:${slot}:${m}:${at}`);
      const sub = e
        ? await r.H.hfSubmitRaw(e, editBody(e, genPrompt({ topic, post: title, refCaption: src!.caption, people: !!s.allow_generated_people, mode: 'scene', own, masked: !!src!.faces.length, style: rstyle?.line, place }), url!, nearestAspect(aspectOf(c, slot), EDIT_MODELS[e].aspects)), key)
        : await r.H.hfSubmit({ kind: 'image', model: m, negative: NEGATIVE, aspect: aspectOf(c, slot), idempotencyKey: key,
          prompt: genPrompt({ topic, post: title, refCaption: src?.caption ?? '', people: !!s.allow_generated_people, mode: src && url && r.H.lookField(m) ? 'look' : 'text', own, masked: !!src?.faces.length, style: rstyle?.line, place }),
          ...(src && url && r.H.lookField(m) ? { ref: { field: r.H.lookField(m)!, url, weight: LOOK_WEIGHT } } : {}) });
      if (sub.ok) jobs.push({ model: m, requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'queued', per: pers[k], at });
      else errors.push(sub.error.slice(0, 120));
    } catch (err: any) { errors.push(String(err?.message ?? err).slice(0, 120)); }
  }
  const g: GenCompare = { v: c.current_version, slot, topic, ref: src?.id ?? null, refKind: src?.kind ?? null, at, by: u.id, status: jobs.length ? 'generating' : 'failed', jobs,
    ...(jobs.length ? {} : { reason: `요청이 실패했습니다 — ${errors.join(' / ').slice(0, 200)}` }) };
  await saveCmp(c.id, g);
  await audit(sql, u.id, 'mkt.photo_compare', 'mkt_content', c.id, { slot, models: jobs.map((j) => j.model), ref: g.ref }).catch(() => {});
  return g;
}

async function pollCompare(c: Row): Promise<GenCompare | null> {
  const cur = c.quality?.genCompare as GenCompare | undefined; if (!cur || cur.status !== 'generating') return cur ?? null;
  const g: GenCompare = JSON.parse(JSON.stringify(cur)); const sql = db();
  const H = await import('./higgsfield'); const V = await import('./mktAutoVisual');
  const [b] = c.brand_id ? await sql<{ name: string }[]>`select name from mkt_brands where id = ${c.brand_id}` : [];
  const brand = String(b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  const where = slotName(c, g.slot); let actor: SessionUser | null = null;
  for (const [k, j] of g.jobs.entries()) {
    if (TERMINAL.has(j.status)) continue;
    const old = Date.now() - new Date(j.at ?? g.at).getTime() > TIMEOUT_MIN * 60000;
    const st = await H.hfStatus(j.requestId, j.statusUrl);
    if (!st.ok) { if (!st.retry || old) { j.status = st.retry ? 'timeout' : 'failed'; j.error = st.error; } continue; }
    if (st.status === 'completed') {
      try {
        if (!st.urls[0]) throw new Error('완료됐지만 결과 주소가 없음');
        actor ??= await V.actorOf(c); if (!actor) throw new Error('저장할 계정이 없습니다');
        const f = await saveGen(actor, st.urls[0], { title: `${brand ? `${brand} ` : ''}${c.title.replace(/^\s*\[시험\]\s*/, '').slice(0, 30)} ${where} — 비교 후보 ${k + 1}`, folder: CMP_FOLDER,
          tags: ['AI 생성', '모델 비교', '쓰지않음', ...(brand ? [brand] : [])], description: `사진 모델 비교 후보 ${k + 1} — 같은 장면·같은 참고 사진(시안에는 붙이지 않음)`, aspect: aspectOf(c, g.slot),
          meta: { gen: { kind: 'compare', model: j.model, contentId: c.id, slot: g.slot, ref: g.ref } } });
        await sql`insert into mkt_credit_ledger (tenant, content_id, version, kind, credits, note, created_by, title) values (${c.tenant}, ${c.id}, ${g.v}, 'generate_image', ${j.per}, ${`사진 모델 비교 생성(${where})`}, ${actor.id}, ${c.title})`;
        const ck = await fillCheck(c.tenant, actor.id, f.data, g.topic);
        if (ck) { await sql`update library_files set meta = jsonb_set(coalesce(meta, '{}'::jsonb), '{gen,check}', ${sql.json(ck as never)}::jsonb) where id = ${f.id}`; j.ok = ck.ok; j.check = ck.ok ? '검사 통과' : ck.why.slice(0, 160); }
        j.fileId = f.id; j.status = 'completed';
      } catch (e: any) { j.status = 'failed'; j.error = String(e?.message ?? e).slice(0, 200); }
    } else if (H.HF_TERMINAL.has(st.status)) { j.status = st.status; j.error = st.error ?? `생성 ${st.status}`; }
    else if (old) { j.status = 'timeout'; j.error = `${TIMEOUT_MIN}분 안에 끝나지 않음`; }
    else j.status = st.status;
  }
  if (g.jobs.every((j) => TERMINAL.has(j.status))) {
    g.status = g.jobs.some((j) => j.fileId) ? 'done' : 'failed';
    g.credits = Math.round(g.jobs.reduce((n, j) => n + (j.fileId ? j.per : 0), 0) * 10) / 10;
    if (g.status === 'failed') g.reason = '비교 사진을 만들지 못했습니다 — 잠시 뒤 다시 눌러 주세요';
  }
  await saveCmp(c.id, g);
  return g;
}

/** #260 ③④(데스크톱 12/09 '본문 사진 전부 새로 생성 — 예전 사진은 쓰지않음으로' · '워크인은 본문도 화면 캡처로'): 이 시안에 붙은 AI 사진(빈 칸 생성·예전 생성·AI 보정·제작의뢰실)을
 *  모두 시안에서 빼고 자료실에 '쓰지않음' → 새 버전(글은 그대로, 표지였으면 표지만 다시 그림). 화면 브랜드(워크인) 블로그는 빈 본문 자리를 글과 낱말이 맞는 화면 캡처로(생성 없음)
 *  뺄 것도 넣을 것도 없으면 새 버전을 만들지 않음 */
async function renewFill(u: SessionUser, c: Row): Promise<{ removed: number; shots: number; screen: boolean }> {
  const sql = db(); const V = await import('./mktAutoVisual');
  const q = c.quality ?? {}; const vis = q.visual ?? {};
  const [ver] = await sql<{ body: string; media_ids: string[] }[]>`select body, media_ids from mkt_versions where content_id = ${c.id} and version = ${c.current_version}`;
  const media = (ver?.media_ids ?? []).map(String);
  if (!media.length || media[0] !== vis.fileId) throw badRequest('서버가 그린 시안만 다시 채울 수 있습니다');
  const screen = (await V.photoRule(c.tenant, c.brand_id)).src === 'screen';
  const blog = c.channel === 'blog';
  const pages: CardPage[] = Array.isArray(q.pages) ? JSON.parse(JSON.stringify(q.pages)) : [];
  const coverIds: string[] = [vis.photoId, ...(Array.isArray(vis.photoIds) ? vis.photoIds : [])].filter((x): x is string => typeof x === 'string');
  const cand = [...new Set([...pages.map((p) => p.photoId), ...coverIds, ...media.slice(1), ...Object.keys(vis.bodyGen ?? {})].filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))];
  const info = cand.length ? await sql<{ id: string; source: string | null; ai: boolean }[]>`select id::text, source, (source in ('ai_ref', 'ai_retouch') or coalesce(tags, '{}') && array['AI 생성', 'AI 보정', '제작의뢰실']::text[]) as ai
    from library_files where tenant = ${c.tenant} and id = any(${cand}::uuid[])` : [];
  const ai = new Set(info.filter((r) => r.ai && r.source !== 'ai').map((r) => r.id)); // source 'ai' = 서버가 그린 시안·도표형 카드(생성 사진 아님)
  const card = new Set(info.filter((r) => r.source === 'ai').map((r) => r.id));
  const only = new Set<number>();
  pages.forEach((p, k) => { if (p.photoId && ai.has(p.photoId)) { delete p.photoId; delete p.gen; delete p.ref; delete p.rel; delete p.fix; delete p.scene; p.need = screen ? 'capture' : 'gen'; only.add(k); } });
  if (only.size && media.length !== 1 + pages.length) throw badRequest('장 수가 맞지 않아 다시 채우지 못했습니다 — [다시 그리기]로 시안을 새로 그려 주세요');
  let tail = media.slice(1);
  if (blog) tail = tail.filter((x) => !ai.has(x));
  let shots: { id: string; title: string }[] = [];
  if (blog && screen) { // 워크인 블로그: 빈 본문 자리 = 소제목 단락과 맞는 화면 캡처(없으면 비워 둠 — 아무 캡처나 안 넣음)
    const real = tail.filter((x) => !card.has(x)); const title = c.title.replace(/^\s*\[시험\]\s*/, '');
    const topics = Array.from({ length: Math.max(0, BLOG_BODY - real.length) }, (_, k) => blogTopic(title, String(ver?.body ?? ''), real.length + k));
    shots = await V.blogShots(c, topics, { exclude: new Set([...cand, ...tail]), text: `${title} ${String(ver?.body ?? '').slice(0, 800)}` });
    tail = [...real, ...shots.map((x) => x.id), ...tail.filter((x) => card.has(x))];
  }
  if (!ai.size && !shots.length) return { removed: 0, shots: 0, screen };
  if (ai.size) await sql`update library_files set tags = array_append(array_remove(coalesce(tags, '{}'), '쓰지않음'), '쓰지않음'),
    description = left(concat_ws(' · ', nullif(description, ''), '사진 전부 새로 만들며 시안에서 뺌'), 300) where tenant = ${c.tenant} and id = any(${[...ai]}::uuid[])`;
  if (only.size) { const ids = await V.drawPages(c, pages, { keep: true, actor: u, only }); tail = tail.map((x, k) => (blog ? x : ids[k] || x)); }
  const coverGen = coverIds.some((x) => ai.has(x));
  let fileId = media[0]; let photoId: string | null = vis.photoId ?? null;
  let more: NonNullable<Parameters<typeof V.attachVisual>[7]> = { keep: true };
  let plain = false;
  if (coverGen) {
    const d = await V.drawAutoVisual(c, ver?.body ?? '', { actor: u, template: (vis.template as string | undefined) ?? null, exclude: new Set([...ai, ...pages.map((p) => p.photoId).filter((x): x is string => !!x)]), ...(blog && tail.length ? { bodyIds: tail } : {}) });
    fileId = d.fileId; photoId = d.photoId; plain = d.plain;
    if (blog && d.bodyIds.length) tail = d.bodyIds;
    more = { template: d.template, photoIds: d.photoIds, photoFix: d.photoFix, coverText: d.coverText, scene: d.scene, gen: d.gen, plain: d.plain, hold: d.hold, holdWhy: d.holdWhy, need: d.need, screenId: d.screenId, skipped: d.skipped };
  }
  const note = `사진 전부 새로 — ${u.name} · AI 사진 ${ai.size}장을 시안에서 뺌(자료실에 '쓰지않음'으로 남김)${coverGen ? ' · 표지 다시 그림' : ''}${only.size ? ` · 장 ${only.size}장 비움` : ''}${shots.length ? ` · 화면 캡처 ${shots.length}장으로 본문 채움(글과 낱말이 맞는 것만·크레딧 0)` : blog && screen ? ' · 글과 맞는 화면 캡처가 없어 본문 자리는 비워 둠' : ''}`;
  const r = await V.attachVisual(c, fileId, note, u.id, photoId, true, tail, { ...more, tail: true, ...(only.size ? { pages } : {}) });
  if (!r) throw badRequest('그사이 콘텐츠가 바뀌었습니다 — 새로 고쳐 다시');
  if (more.keep && vis.bodyGen && typeof vis.bodyGen === 'object')
    await sql`update mkt_contents set quality = jsonb_set(quality, '{visual,bodyGen}', ${sql.json(Object.fromEntries(Object.entries(vis.bodyGen).filter(([k]) => !ai.has(k))) as never)}::jsonb) where id = ${c.id}`;
  if (plain && V.plainCoverOf(c)) await (await import('./mktMaterials')).needMaterial(c).catch(() => null);
  await audit(sql, u.id, 'mkt.photo_fill_renew', 'mkt_content', c.id, { removed: [...ai], shots: shots.map((x) => x.id), version: r.version }).catch(() => {});
  return { removed: ai.size, shots: shots.length, screen };
}

/** #621 [AI로 다시 만들기]: 관리자 · 자료실 사진 후보 안의 사진 · AI 설명이 있고 얼굴이 안 보이는 사진만(바깥 서비스로 보내므로) · 한도 안 */
export async function startRegen(u: SessionUser, fileId: string) {
  await assertSpace(u, 'marketing');
  if (!isAdmin(u)) throw forbidden('AI로 다시 만들기는 관리자만 할 수 있습니다');
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) throw notFound('사진을 찾을 수 없습니다');
  const sql = db(); const t = tenantOf(u); const { poolCond } = await import('./mktPhotos');
  const [f] = await sql<any[]>`select id, title, file_name, vision, meta, source from library_files where id = ${fileId} and ${poolCond(sql, t)}`;
  if (!f) throw notFound('사진을 찾을 수 없습니다');
  if (f.source === 'ai_ref') throw badRequest('생성한 사진은 다시 만들지 않습니다');
  if (!visionOk(f.vision)) throw badRequest('AI 설명이 끝난 사진만 다시 만들 수 있습니다');
  if ((f.vision as { faces?: boolean }).faces) throw badRequest('얼굴이 보이는 사진은 바깥으로 보내지 않아 다시 만들 수 없습니다');
  if (f.meta?.regen?.status === 'generating') throw badRequest('이미 다시 만드는 중입니다');
  const r = await ready();
  if (!r) throw badRequest(NOT_READY);
  const per = Number(r.m.credits) || 0;
  if (!(await budgetFor(t, per, 1))) throw badRequest(await limitReason(t));
  const { libBytes } = await import('./mktVideo');
  const raw = await libBytes(t, f.id, /^image\//);
  if (!raw) throw badRequest('사진 파일을 읽지 못했습니다');
  const meta = await (await import('sharp')).default(raw.data).metadata().catch(() => null);
  const [w, h] = (meta?.orientation ?? 1) >= 5 ? [meta?.height ?? 1, meta?.width ?? 1] : [meta?.width ?? 1, meta?.height ?? 1];
  const ratio = (a: string) => { const [x, y] = a.split(':').map(Number); return x / y; };
  const aspect = ['1:1', '4:5', '3:4', '2:3', '9:16', '5:4', '4:3', '3:2', '16:9'].reduce((best, a) => (Math.abs(Math.log(ratio(a) / (w / h))) < Math.abs(Math.log(ratio(best) / (w / h))) ? a : best), '1:1');
  const s = await (await import('./mktAuto')).settingsOf(t);
  let sub: Awaited<ReturnType<typeof r.H.hfSubmit>>;
  try {
    const url = await refUrl(r.H, t, f.id, new Map());
    // #227 편집 모델은 '새로 깨끗하게'가 아니라 같은 사진에서 고칠 것만
    sub = await r.H.hfSubmit({ kind: 'image', model: r.m.id, prompt: genPrompt({ topic: '', refCaption: (f.vision as { caption: string }).caption, people: !!s.allow_generated_people, mode: r.edit ? 'edit' : 'regen' }), negative: NEGATIVE, aspect,
      idempotencyKey: uuidOf(`regen:${f.id}:${Date.now()}`), ref: { field: r.m.ref, url } });
  } catch (e: any) { sub = { ok: false, error: String(e?.message ?? e).slice(0, 200) }; }
  if (!sub.ok) {
    await sql`update library_files set meta = coalesce(meta, '{}'::jsonb) || ${sql.json({ regen: { status: 'failed', error: sub.error.slice(0, 300), at: new Date().toISOString() } } as never)} where id = ${f.id}`;
    throw badRequest('사진 생성 요청이 실패했습니다 — 잠시 뒤 다시 눌러 주세요');
  }
  await sql`update library_files set meta = coalesce(meta, '{}'::jsonb) || ${sql.json({ regen: { status: 'generating', requestId: sub.requestId, statusUrl: sub.statusUrl, model: r.m.id, per, aspect, ...(r.edit ? { edit: true } : {}), at: new Date().toISOString(), by: u.id } } as never)} where id = ${f.id}`;
  await audit(sql, u.id, 'mkt.photo_regen', 'library_file', f.id, {}).catch(() => {});
  return { status: 'generating' as const };
}

/** 진행 중인 다시 만들기 확인 — 완료면 새 사진(ai_ref, meta.gen.ref = 원본) 저장·원장, 원본 meta.regen = done(새 사진 id) */
async function pollRegen(f: { id: string; tenant: string; title: string; tags: string[] | null; meta: any }) {
  const sql = db(); const H = await import('./higgsfield'); const g = f.meta.regen;
  const old = Date.now() - new Date(g.at).getTime() > TIMEOUT_MIN * 60000;
  const set = (regen: Record<string, unknown>) => sql`update library_files set meta = coalesce(meta, '{}'::jsonb) || ${sql.json({ regen } as never)} where id = ${f.id}`;
  const st = await H.hfStatus(g.requestId, g.statusUrl);
  if (!st.ok) { if (!st.retry || old) await set({ ...g, status: 'failed', error: st.error }); return; }
  if (st.status === 'completed') {
    try {
      if (!st.urls[0]) throw new Error('완료됐지만 결과 주소가 없음');
      const actor = await (await import('./mktStudio')).actorFor(g.by);
      const keep = (f.tags ?? []).filter((x) => !['쓰지않음', '글자있음'].includes(x));
      const { id } = await saveGen(actor, st.urls[0], { title: `${String(f.title).replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 60)} — AI로 다시 만든 사진`, tags: [...new Set([...keep, 'AI 생성', ...(g.edit ? ['실사 편집'] : []), '실사 참고', '글자없음'])],
        description: `AI로 다시 만든 사진 — 원본: ${f.title}`, aspect: typeof g.aspect === 'string' ? g.aspect : undefined, meta: { gen: { kind: 'regen', ref: f.id, model: g.model ?? null, ...(g.edit ? { edit: true } : {}) } } });
      await sql`insert into mkt_credit_ledger (tenant, content_id, version, kind, credits, note, created_by, title) values (${f.tenant}, null, null, 'generate_image', ${g.per ?? 0}, ${'AI로 다시 만들기(사진)'}, ${actor.id}, ${f.title})`;
      await set({ status: 'done', fileId: id, at: new Date().toISOString(), by: g.by });
    } catch (e: any) { await set({ ...g, status: 'failed', error: String(e?.message ?? e).slice(0, 200) }); }
  } else if (H.HF_TERMINAL.has(st.status)) await set({ ...g, status: 'failed', error: st.error ?? `생성 ${st.status}` });
  else if (old) await set({ ...g, status: 'failed', error: `${TIMEOUT_MIN}분 안에 끝나지 않음` });
}

/** 정기 실행: ① 진행 중 확인(빈 칸 채우기·다시 만들기) ② 회사 설정 photo_gen(일시정지 아님)인 회사의 빈 칸 있는 승인 대기·수정 요청 시안에 채우기 시작 */
export async function photoFillTick(o: { tenant?: string; limit?: number; budgetMs?: number } = {}) {
  const sql = db(); const t0 = Date.now(); const budget = o.budgetMs ?? 60000; const L = await import('./later');
  const tf = o.tenant ? sql`and c.tenant = ${o.tenant}` : sql``;
  const gen = await sql<Row[]>`select ${sql.unsafe(COLS)} from mkt_contents c where c.quality->'fill'->>'status' = 'generating' ${tf} order by c.updated_at limit 10`;
  let polled = 0;
  for (const c of gen) { if (Date.now() - t0 > budget) break; await L.withLock(`mktFill:${c.id}`, () => pollFill(c)); polled++; }
  const cmps = await sql<Row[]>`select ${sql.unsafe(COLS)} from mkt_contents c where c.quality->'genCompare'->>'status' = 'generating' ${tf} order by c.updated_at limit 5`; // #260 모델 비교
  for (const c of cmps) { if (Date.now() - t0 > budget) break; await L.withLock(`mktCmp:${c.id}`, () => pollCompare(c)); }
  const regens = await sql<any[]>`select id, tenant, coalesce(nullif(title, ''), file_name) as title, tags, meta from library_files where meta->'regen'->>'status' = 'generating' ${o.tenant ? sql`and tenant = ${o.tenant}` : sql``} order by created_at limit 5`;
  for (const f of regens) { if (Date.now() - t0 > budget) break; await L.withLock(`mktRegen:${f.id}`, () => pollRegen(f)); }
  let started = 0; const skipped: Record<string, number> = {};
  if (await ready()) {
    const cand = await sql<Row[]>`select ${sql.unsafe(COLS)} from mkt_contents c join mkt_settings s on s.tenant = c.tenant and s.photo_gen and not coalesce(s.auto_pause, false)
      where c.tenant in (${(await import('./ai/consent')).autoAiTenants(sql)}) and c.status in ('pending', 'changes') and not coalesce(c.is_test, false) and (c.kind in ('feed', 'story') or c.channel = 'blog') and c.quality->'visual'->>'by' = 'server'
        and c.quality->'fill' is null -- #235(대표 12/05 '생성은 맨 마지막, 켜더라도 한 시안에 1장 먼저'): 정기 실행은 시안마다 한 번(1장)만 — 더 채우기는 대표가 결과를 보고 [빈 칸 생성으로 채우기]
        and (c.scheduled_at is null or c.scheduled_at > now() + interval '2 hours' or c.scheduled_at < now()) ${tf} -- 297차: 게시 예정이 지난 승인 대기 글도(승인 전이라 바로 게시되지 않음) — 막는 건 게시 직전 2시간만
      order by c.scheduled_at nulls last limit ${o.limit ?? 3}`;
    for (const c of cand) {
      if (Date.now() - t0 > budget) break;
      const f = await L.withLock(`mktFill:${c.id}`, () => startFill(c, 'auto'));
      if ('status' in f && f.status === 'generating') started++;
      // 296차(로컬 10/31 18:10 '채우기가 한 장도 안 돎'): 한도·준비 안 됨처럼 기록하지 않는 건너뜀도 정기 실행 결과(job_runs)에 까닭별로 남김
      else if ('status' in f && f.status) { const k = `${f.status}${f.reason ? `: ${f.reason}` : ''}`; skipped[k] = (skipped[k] ?? 0) + 1; }
    }
  } else skipped['준비 안 됨(생성 연동 꺼짐·참고 사진 모델 없음)'] = 1;
  // 297차(로컬 10/31 18:25 '크레딧 여유인데 0장'): 대기 글(피드·스토리)이 왜 후보가 아닌지 — 채우기 기록 상태·이 판 여부·회사 설정·게시 직전별 수
  const pool = await sql<{ k: string; n: number }[]>`select concat_ws(' · ', case when not coalesce(s.photo_gen, false) then '회사 설정 꺼짐' when coalesce(s.auto_pause, false) then '자동 제작 멈춤' end,
      case when c.quality->'visual'->>'by' is distinct from 'server' then '사람이 붙인 시안' end,
      case when c.scheduled_at between now() and now() + interval '2 hours' then '게시 2시간 안' end,
      coalesce(c.quality->'fill'->>'status', '기록 없음') || case when c.quality->'fill' is null then '' when coalesce((c.quality->'fill'->>'checked')::int, (c.quality->'fill'->>'v')::int, 0) >= c.current_version then '(이 판)' else '(앞 판)' end,
      case when c.quality->'visual'->>'plain' = 'true' then '단색 표지' end) as k, count(*)::int as n
    from mkt_contents c left join mkt_settings s on s.tenant = c.tenant
    where c.status in ('pending', 'changes') and not coalesce(c.is_test, false) and (c.kind in ('feed', 'story') or c.channel = 'blog') ${tf}
    group by 1 order by 2 desc limit 12`.catch(() => []);
  return { polled, regens: regens.length, started, ...(Object.keys(skipped).length ? { skipped } : {}), ...(pool.length ? { pool: Object.fromEntries(pool.map((r) => [r.k, r.n])) } : {}) };
}

/** 상세 화면용(고객사에도 보임 — 서비스 이름·모델·원인 문장은 빼고 상태·까닭·장 수만) */
export async function fillView(u: SessionUser, c: { id: string; tenant: string; kind: string | null; channel: string; brand_id: string | null; status: string; quality: any; current_version?: number | null }) {
  const f: Fill | undefined = c.quality?.fill;
  const [b] = c.brand_id ? await db()<{ feed: any }[]>`select feed from mkt_brands where id = ${c.brand_id}` : [];
  const empty = c.quality?.visual?.by === 'server' ? (await slotsOf(c, c.quality, (await import('./mktAutoVisual')).templateReady(b))).length : 0;
  const busy = f?.status === 'generating';
  const vis = c.quality?.visual ?? {}; const pages: CardPage[] = Array.isArray(c.quality?.pages) ? c.quality.pages : [];
  const bodyGen = vis.bodyGen && typeof vis.bodyGen === 'object' ? Object.keys(vis.bodyGen).filter((k) => Array.isArray(vis.bodyIds) && vis.bodyIds.map(String).includes(k)).length : 0;
  const gens = (vis.by === 'server' && vis.gen && vis.photoId ? 1 : 0) + pages.filter((p) => p.gen && p.photoId).length + bodyGen; // #227 지금 시안에 붙은 생성 사진 수
  const where = (x: Slot) => slotName(c, x);
  // #260 ③④ 지금 시안에 붙은 AI 사진 전부(빈 칸 생성 표시가 없는 예전 생성·AI 보정·제작의뢰실 사진까지) — [사진 전부 새로]
  const V = await import('./mktAutoVisual');
  const screen = vis.by === 'server' ? (await V.photoRule(c.tenant, c.brand_id)).src === 'screen' : false;
  const [mv] = vis.by === 'server' ? await db()<{ media_ids: string[] }[]>`select media_ids from mkt_versions where content_id = ${c.id} and version = ${c.current_version ?? 0}` : [];
  const inDraft = [...new Set([...(mv?.media_ids ?? []).slice(1).map(String), ...pages.map((p) => p.photoId), vis.photoId, ...(Array.isArray(vis.photoIds) ? vis.photoIds : [])].filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))];
  const [aiRow] = inDraft.length ? await db()<{ n: number }[]>`select count(*)::int as n from library_files where tenant = ${c.tenant} and id = any(${inDraft}::uuid[]) and coalesce(source, '') <> 'ai'
    and (source in ('ai_ref', 'ai_retouch') or coalesce(tags, '{}') && array['AI 생성', 'AI 보정', '제작의뢰실']::text[])` : [];
  const ai = Number(aiRow?.n ?? 0);
  const g = c.quality?.genCompare as GenCompare | undefined; const internals = seesInternals(u);
  const open = vis.by === 'server' && ['pending', 'changes'].includes(c.status);
  // #281 ⓑ 검사에 걸려 버린 생성 사진 수·그 크레딧(크레딧은 들었음)
  const rejected = (f?.jobs ?? []).reduce((n, j) => n + (j.rejected?.length ?? 0), 0);
  const rejectedCredits = Math.round((f?.jobs ?? []).reduce((n, j) => n + (j.per ?? f?.per ?? 0) * (j.rejected?.length ?? 0), 0) * 10) / 10;
  return { status: f?.status ?? null, reason: f?.reason ?? null, total: f?.jobs?.length ?? 0, made: (f?.jobs ?? []).filter((j) => j.fileId).length, credits: f?.credits ?? null, by: f?.by ?? null, rejected, rejectedCredits,
    empty, canStart: isAdmin(u) && !busy && empty > 0 && ['pending', 'changes'].includes(c.status),
    // #227 예전에 '다시 만들기 필요'로 붙은 칸(#235 부터는 새로 생기지 않음) · [생성 사진 빼고 다시 채우기]
    edit: f ? !!f.edit : !!(await ready())?.edit, flagged: (f?.jobs ?? []).filter((j) => j.flag && j.fileId).map((j) => ({ where: where(j.slot), why: j.flag! })), gens,
    canRedo: isAdmin(u) && !busy && gens > 0 && vis.by === 'server' && ['pending', 'changes'].includes(c.status),
    ai, screen, canRenew: isAdmin(u) && !busy && open && (ai > 0 || (screen && c.channel === 'blog' && empty > 0)),
    canCompare: isAdmin(u) && open && !screen && g?.status !== 'generating' && !!(await ready()),
    compare: g ? { status: g.status, where: where(g.slot), topic: g.topic, credits: g.credits ?? null, reason: g.reason ?? null, refKind: g.refKind, ref: g.ref ?? null, /* #263 ④ 어떤 참고 실사를 썼는지 */
      items: g.jobs.map((j, k) => ({ label: internals ? (EDIT_MODELS[j.model as EditModel]?.label ?? j.model) : `후보 ${k + 1}`, status: j.status, fileId: j.fileId ?? null, check: j.check ?? null, ok: j.ok ?? null })) } : null,
    // #602 모델·요청 오류 원문은 슈퍼관리자·우리 회사만
    ...(internals && b?.feed?.genModel ? { genModel: EDIT_MODELS[b.feed.genModel as EditModel]?.label ?? null } : {}),
    ...(internals && f ? { detail: { model: [...new Set((f.jobs ?? []).map((j) => j.model).filter(Boolean))].join(' · ') || (f.model ?? null), /* #234-2 칸마다 실제로 쓴 모델 */ error: f.error ?? null, jobs: (f.jobs ?? []).map((j) => ({ slot: j.slot, where: where(j.slot), status: j.status, model: j.model ?? null, error: j.error ?? null, fallback: j.fallback ?? null })) } } : {}) };
}

/**
 * 대표 11/30 A: 사람이 누른 제작(다시 만들기·시안 세트·지금 만들기) 직후 — 회사 설정 photo_gen 이 켜져 있으면 자동 제작 일시정지여도
 * 이 글의 빈 장 채우기를 바로 시작(정기 실행은 일시정지 회사를 보지 않음). 한도·참고 실사 규칙은 그대로, 시험 브랜드는 비용이 들어 빼고
 */
export async function fillAfterManual(id: string): Promise<Fill | { busy: true } | null> {
  const sql = db();
  // D-56: 회사 설정 photo_gen 이 꺼져 있어도 14일 체험 중 무료 시안(3건)이 남았거나 이미 무료 시안인 글은 채움
  const [c] = await sql<(Row & { photo_gen: boolean | null })[]>`select ${sql.unsafe(COLS)}, s.photo_gen from mkt_contents c left join mkt_settings s on s.tenant = c.tenant
    where c.id = ${id} and c.status in ('pending', 'changes') and not coalesce(c.is_test, false) and (c.kind in ('feed', 'story') or c.channel = 'blog')
      and c.quality->'visual'->>'by' = 'server' and coalesce(c.quality->'fill'->>'status', '') <> 'generating'`;
  if (!c) return null;
  if (!c.photo_gen && !(await (await import('./mktAuto')).trialFreeMayFill(c.tenant, c.id))) return null;
  if (!(await ready())) return null;
  return (await import('./later')).withLock(`mktFill:${c.id}`, () => startFill({ ...c, quality: { ...(c.quality ?? {}), fill: undefined } }, 'manual'));
}

/** #227(데스크톱 12/05 '이미 만든 11장(Ideogram)은 시안에서 빼고 새 방식으로 다시 채우기'): 이 시안에 붙은 빈 칸 생성 사진을 자료실에 '쓰지않음'으로 표시(다시 안 고름)하고
 *  시안에서 뺀 새 버전(그 장·본문 자리는 비우고, 표지였으면 표지만 다시 그림 — 글은 그대로) → 새 방식(글과 맞는 실사 편집, 없으면 글 내용으로 영업시간에 찍은 깨끗한 실제 시설 사진처럼 새로 그림)으로 채우기 시작 */
async function redoFill(u: SessionUser, c: Row): Promise<number> {
  const sql = db(); const V = await import('./mktAutoVisual');
  const q = c.quality ?? {}; const vis = q.visual ?? {};
  const [ver] = await sql<{ body: string; media_ids: string[] }[]>`select body, media_ids from mkt_versions where content_id = ${c.id} and version = ${c.current_version}`;
  const media = (ver?.media_ids ?? []).map(String);
  if (!media.length || media[0] !== vis.fileId) throw badRequest('서버가 그린 시안만 다시 채울 수 있습니다');
  const pages: CardPage[] = Array.isArray(q.pages) ? JSON.parse(JSON.stringify(q.pages)) : [];
  const coverIds: string[] = [vis.photoId, ...(Array.isArray(vis.photoIds) ? vis.photoIds : [])].filter((x): x is string => typeof x === 'string');
  const cand = [...new Set([...pages.map((p) => p.photoId), ...coverIds, ...media.slice(1), ...Object.keys(vis.bodyGen ?? {})].filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))];
  const gen = new Set(cand.length ? (await sql<{ id: string }[]>`select id::text from library_files where tenant = ${c.tenant} and id = any(${cand}::uuid[]) and source = 'ai_ref'
    and coalesce(meta->'gen'->>'kind', 'fill') = 'fill'`).map((r) => r.id) : []);
  if (!gen.size) throw badRequest('이 시안에는 뺄 생성 사진이 없습니다');
  const blog = c.channel === 'blog';
  const only = new Set<number>();
  pages.forEach((p, k) => { if (p.photoId && gen.has(p.photoId)) { delete p.photoId; delete p.gen; delete p.ref; delete p.rel; delete p.fix; delete p.scene; p.need = 'gen'; only.add(k); } });
  if (only.size && media.length !== 1 + pages.length) throw badRequest('장 수가 맞지 않아 다시 채우지 못했습니다 — [다시 그리기]로 시안을 새로 그려 주세요');
  await sql`update library_files set tags = array_append(array_remove(coalesce(tags, '{}'), '쓰지않음'), '쓰지않음'),
    description = left(concat_ws(' · ', nullif(description, ''), '새 방식으로 다시 채우며 시안에서 뺌'), 300) where tenant = ${c.tenant} and id = any(${[...gen]}::uuid[])`;
  let tail = media.slice(1);
  if (only.size) { const ids = await V.drawPages(c, pages, { keep: true, actor: u, only }); tail = tail.map((x, k) => ids[k] || x); }
  if (blog) tail = tail.filter((x) => !gen.has(x));
  const coverGen = coverIds.some((x) => gen.has(x));
  let fileId = media[0]; let photoId: string | null = vis.photoId ?? null;
  let more: NonNullable<Parameters<typeof V.attachVisual>[7]> = { keep: true };
  let plain = false;
  if (coverGen) { // 표지만 다시 그림 — 뺀 생성 사진·장에 쓴 사진은 빼고 고름(맞는 실사가 없으면 생성 사진 자리·단색 → 빈 칸)
    const d = await V.drawAutoVisual(c, ver?.body ?? '', { actor: u, template: (vis.template as string | undefined) ?? null, exclude: new Set([...gen, ...pages.map((p) => p.photoId).filter((x): x is string => !!x)]), ...(blog && tail.length ? { bodyIds: tail } : {}) });
    fileId = d.fileId; photoId = d.photoId; plain = d.plain;
    if (blog && d.bodyIds.length) tail = d.bodyIds;
    more = { template: d.template, photoIds: d.photoIds, photoFix: d.photoFix, coverText: d.coverText, scene: d.scene, gen: d.gen, plain: d.plain, hold: d.hold, holdWhy: d.holdWhy, need: d.need, screenId: d.screenId, skipped: d.skipped };
  }
  const note = `생성 사진 빼고 다시 채우기 — ${u.name} · 예전 방식 생성 사진 ${gen.size}장을 시안에서 뺌(자료실에 '쓰지않음'으로 남김)${coverGen ? ' · 표지 다시 그림' : ''}${only.size ? ` · 장 ${only.size}장 비움` : ''}`;
  const r = await V.attachVisual(c, fileId, note, u.id, photoId, true, tail, { ...more, tail: true, ...(only.size ? { pages } : {}) });
  if (!r) throw badRequest('그사이 콘텐츠가 바뀌었습니다 — 새로 고쳐 다시');
  if (more.keep && vis.bodyGen && typeof vis.bodyGen === 'object') // 블로그 본문 생성 사진 표시도 뺌
    await sql`update mkt_contents set quality = jsonb_set(quality, '{visual,bodyGen}', ${sql.json(Object.fromEntries(Object.entries(vis.bodyGen).filter(([k]) => !gen.has(k))) as never)}::jsonb) where id = ${c.id}`;
  if (plain && V.plainCoverOf(c)) await (await import('./mktMaterials')).needMaterial(c).catch(() => null);
  await audit(sql, u.id, 'mkt.photo_fill_redo', 'mkt_content', c.id, { removed: [...gen], version: r.version }).catch(() => {});
  return gen.size;
}

/** 관리자 [빈 칸 생성으로 채우기]·[다시 확인] — 회사 설정과 상관없이 이 글만(한도는 그대로) · #227 [생성 사진 빼고 다시 채우기](redo) */
export type FillOpts = { model?: unknown; all?: unknown; models?: unknown; slot?: unknown };
export async function fillAction(u: SessionUser, id: string, action: 'start' | 'check' | 'redo' | 'renew' | 'compare', o: FillOpts = {}) {
  await assertSpace(u, 'marketing');
  if (!isAdmin(u)) throw forbidden('빈 칸 생성은 관리자만 할 수 있습니다');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('콘텐츠를 찾을 수 없습니다');
  const sql = db(); const L = await import('./later');
  const [c] = await sql<Row[]>`select ${sql.unsafe(COLS)} from mkt_contents c where c.id = ${id} and c.tenant = ${tenantOf(u)}`;
  if (!c) throw notFound('콘텐츠를 찾을 수 없습니다');
  let removed: number | null = null; let skip: string | null = null; let shots: number | null = null;
  if (o.model != null && o.model !== '' && !asGenModel(o.model)) throw badRequest('쓸 수 없는 생성 모델입니다');
  const model = asGenModel(o.model); const all = o.all === true;
  const open = () => {
    if (!['pending', 'changes'].includes(c.status)) throw badRequest('승인 대기·수정 요청 글만 채울 수 있습니다');
    if (c.quality?.visual?.by !== 'server') throw badRequest('서버가 그린 시안만 채울 수 있습니다');
  };
  if (action === 'check') {
    if (c.quality?.fill?.status === 'generating') await L.withLock(`mktFill:${c.id}`, () => pollFill(c));
    if (c.quality?.genCompare?.status === 'generating') { const [x] = await sql<Row[]>`select ${sql.unsafe(COLS)} from mkt_contents c where c.id = ${id}`; await L.withLock(`mktCmp:${c.id}`, () => pollCompare(x)); }
  } else if (action === 'compare') { // #260 ① 같은 지시문·같은 참고 사진으로 모델마다 1장(시안에는 안 붙임)
    open();
    if (c.quality?.genCompare?.status === 'generating') throw badRequest('이미 비교 사진을 만드는 중입니다');
    const out = await L.withLock(`mktCmp:${c.id}`, () => startCompare(u, c, { models: o.models, slot: o.slot }));
    if ('busy' in out) throw badRequest('이미 비교 사진을 만드는 중입니다');
    if (out.status === 'failed') throw badRequest(out.reason ?? '비교 사진 요청이 실패했습니다');
  } else if (action === 'renew') { // #260 ③④ 사진 전부 새로(예전 AI 사진은 '쓰지않음') — 워크인 블로그는 화면 캡처로
    open();
    if (c.quality?.fill?.status === 'generating') throw badRequest('이미 생성 중입니다');
    const out = await L.withLock(`mktFill:${c.id}`, async () => {
      const r = await renewFill(u, c);
      if (r.screen) return { n: r.removed, shots: r.shots, skip: null };
      const [x] = await sql<Row[]>`select ${sql.unsafe(COLS)} from mkt_contents c where c.id = ${id}`;
      const f = await startFill({ ...x, quality: { ...(x.quality ?? {}), fill: undefined } }, 'manual', { model, all });
      if (f.status === 'generating') await audit(sql, u.id, 'mkt.photo_fill', 'mkt_content', c.id, { slots: (f.jobs ?? []).map((j) => j.slot), renew: true, ...(model ? { model } : {}) }).catch(() => {});
      if (f.status === 'skipped') await sql`update mkt_contents set quality = quality - 'fill' where id = ${c.id}`;
      return { n: r.removed, shots: r.shots, skip: f.status === 'generating' ? null : f.reason ?? (f.status === 'none' ? '채울 빈 칸이 없습니다' : null) };
    });
    if ('busy' in out) throw badRequest('이미 생성 중입니다');
    removed = out.n; shots = out.shots; skip = out.skip;
  }
  else if (action === 'redo') {
    if (!['pending', 'changes'].includes(c.status)) throw badRequest('승인 대기·수정 요청 글만 다시 채울 수 있습니다');
    if (c.quality?.visual?.by !== 'server') throw badRequest('서버가 그린 시안만 다시 채울 수 있습니다');
    if (c.quality?.fill?.status === 'generating') throw badRequest('이미 생성 중입니다');
    const out = await L.withLock(`mktFill:${c.id}`, async () => {
      const n = await redoFill(u, c);
      const [x] = await sql<Row[]>`select ${sql.unsafe(COLS)} from mkt_contents c where c.id = ${id}`;
      const f = await startFill({ ...x, quality: { ...(x.quality ?? {}), fill: undefined } }, 'manual', { model, all });
      if (f.status === 'generating') await audit(sql, u.id, 'mkt.photo_fill', 'mkt_content', c.id, { slots: (f.jobs ?? []).map((j) => j.slot), redo: true }).catch(() => {});
      // 준비 안 됨·한도는 기록되지 않음 — 예전 '채움 완료' 기록을 지워 정기 실행이 다시 보게 하고 까닭은 화면에
      if (f.status === 'skipped') await sql`update mkt_contents set quality = quality - 'fill' where id = ${c.id}`;
      return { n, skip: f.status === 'skipped' ? f.reason ?? null : null };
    });
    if ('busy' in out) throw badRequest('이미 생성 중입니다');
    removed = out.n; skip = out.skip;
  } else {
    if (!['pending', 'changes'].includes(c.status)) throw badRequest('승인 대기·수정 요청 글만 채울 수 있습니다');
    if (c.quality?.visual?.by !== 'server') throw badRequest('서버가 그린 시안만 채울 수 있습니다');
    if (c.quality?.fill?.status === 'generating') throw badRequest('이미 생성 중입니다');
    const r = await L.withLock(`mktFill:${c.id}`, () => startFill({ ...c, quality: { ...(c.quality ?? {}), fill: undefined } }, 'manual', { model, all }));
    if ('busy' in r) throw badRequest('이미 생성 중입니다');
    if (r.status === 'skipped' && r.reason) throw badRequest(r.reason);
    if (r.status === 'generating') await audit(sql, u.id, 'mkt.photo_fill', 'mkt_content', c.id, { slots: (r.jobs ?? []).map((j) => j.slot) }).catch(() => {});
  }
  const [n] = await sql<Row[]>`select ${sql.unsafe(COLS)} from mkt_contents c where c.id = ${id}`;
  return { ...(await fillView(u, n)), ...(removed !== null ? { removed, ...(shots ? { shots } : {}), ...(skip ? { skip } : {}) } : {}) };
}
