/**
 * #1178 레퍼런스 보드(대표 결정 D-25 · 11/29 추천안 — 설계 docs/research/REFERENCE_BOARD_DESIGN_2026-11-27.md).
 * 흐름: 올리기 → 스타일 카드(표준 모델 분석 1회) → 우리 자산으로 만들기(템플릿 합성) → 나란히 다듬기 → 베끼기 검사 → 승인함.
 * - 레퍼런스 그림은 자료실(마케팅 사진 후보)에 넣지 않고 따로 비공개 저장 — 분석 AI 에만 보내고 그림 생성 AI 에는 보내지 않음.
 * - 회사별 월 분석 상한: 베이직 10 · 스탠다드 30 · 프로 100(요금제 미정은 베이직과 같게) · 회사 월 AI 예산·AI 동의는 그대로(assertAiRequest).
 * - 90일 뒤 그림만 지우고 카드는 남김(정기 실행). 다른 회사 보드는 404. 올리기·분석·지우기·경고 넘기기는 감사 기록.
 * - 베끼기 검사(돈 안 듦): 그림 지문 아주 비슷함 · 문구 겹침 · 남의 상호 → 막힘 / 남의 주 색과 거의 같음 → 경고(관리자가 이유 적고 넘김).
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db, type Sql } from './db';
import { isAdmin } from './access';
import { badRequest, forbidden, HttpError, notFound } from './errors';
import { audit } from './log';
import { assertSpace } from './spaces';
import { tenantOf, type SessionUser } from './types';
import { zUuid } from './api';
import { FEED_TEMPLATES, TEMPLATE_IDS, type RefType } from './mktFeedTemplates';

export const REF_CAP: Record<string, number> = { basic: 10, standard: 30, pro: 100 };
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const LONG_EDGE = 1568; // 모델이 줄이지 않는 크기(토큰 어림 = 가로×세로/750)
const isId = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const clip = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export type StyleCard = {
  summary: string; layouts: string[]; textAmount: 'low' | 'mid' | 'high'; titleScale: 'small' | 'medium' | 'large'; mood: 'dark' | 'light' | 'vivid' | 'pastel';
  photoUse: 'full' | 'partial' | 'none'; photoSubject: string; decoration: string[]; tone: string; visibleText: string; brandNames: string[]; logo: boolean; faces: boolean;
  images: { hash: string; color: [number, number, number] | null }[]; model: string; at: string;
  /** #271 (라) 글씨(12/09 이후 분석부터) */ type?: RefType;
};

/** 스타일 카드 형식(구조화 출력) — 틀은 우리 틀 이름 중에서만 */
const STYLE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['summary', 'layouts', 'textAmount', 'titleScale', 'mood', 'photoUse', 'photoSubject', 'decoration', 'tone', 'visibleText', 'brandNames', 'logo', 'faces', 'typography'],
  properties: {
    summary: { type: 'string' }, layouts: { type: 'array', items: { type: 'string', enum: TEMPLATE_IDS } },
    textAmount: { type: 'string', enum: ['low', 'mid', 'high'] }, titleScale: { type: 'string', enum: ['small', 'medium', 'large'] },
    mood: { type: 'string', enum: ['dark', 'light', 'vivid', 'pastel'] }, photoUse: { type: 'string', enum: ['full', 'partial', 'none'] },
    photoSubject: { type: 'string' }, decoration: { type: 'array', items: { type: 'string' } }, tone: { type: 'string' },
    visibleText: { type: 'string' }, brandNames: { type: 'array', items: { type: 'string' } }, logo: { type: 'boolean' }, faces: { type: 'boolean' },
    typography: { type: 'object', additionalProperties: false, required: ['weight', 'ratio', 'tracking', 'align', 'accent'], properties: {
      weight: { type: 'string', enum: ['heavy', 'medium'] }, ratio: { type: 'string', enum: ['big', 'mid', 'small'] }, tracking: { type: 'string', enum: ['tight', 'normal', 'wide'] },
      align: { type: 'string', enum: ['left', 'center'] }, accent: { type: 'boolean' } } },
  },
};
const SYSTEM = `MKT_REFERENCE_STYLE
너는 SNS 피드 디자인에서 '구조와 분위기'만 읽는 분석가다. 문구·로고·브랜드 색은 베끼지 않는다 — 우리 회사가 자기 브랜드 색·사진·글로 새로 만들 때 참고할 구조만 뽑는다.
- summary: 이 레퍼런스의 구조를 한 줄(40자 안, 한국어).
- layouts: 아래 우리 틀 중 가장 가까운 것 1~2개(가까운 순):
${TEMPLATE_IDS.map((t) => `  ${t}: ${FEED_TEMPLATES[t].label} — ${FEED_TEMPLATES[t].desc}`).join('\n')}
- textAmount: 글자 양 · titleScale: 제목 글자 크기 · mood: 전체 분위기 · photoUse: 사진이 차지하는 정도 · photoSubject: 사진 속 대상(사람·공간·화면 등, 짧게)
- decoration: 꾸밈 요소(둥근 띠·밑줄·동그라미 강조 등, 없으면 빈 배열) · tone: 문구 말투(질문형·숫자 강조 등, 짧게)
- visibleText: 그림 속 글자를 그대로(300자 안 — 베끼기 검사에만 씀) · brandNames: 그림 속 상호·브랜드 이름 · logo: 로고가 보이는가 · faces: 사람 얼굴이 보이는가
- typography(제목 글씨): weight 제목 굵기(heavy 아주 굵게 / medium 보통) · ratio 제목이 본문보다 얼마나 큰가(big 3배 넘게 / mid 2~3배 / small 2배 안) · tracking 제목 자간(tight 좁게 / normal / wide 넓게) · align 제목 정렬(left 왼쪽 / center 가운데) · accent 제목 속 낱말 하나만 다른 색으로 강조했는가`;

/** 이번 달(서울) 분석 수와 상한 */
async function monthUsage(sql: Sql, tenant: string) {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from mkt_references where tenant = ${tenant}
    and analyzed_at >= (date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul')`;
  const M = await import('./mktAuto');
  const s = await M.settingsOf(tenant);
  const cap = REF_CAP[s.plan_code ?? ''] ?? REF_CAP.basic; // 요금제 미정 = 베이직과 같게
  return { used: n, cap, plan: s.plan_code ?? null };
}

const rowFor = async (sql: Sql, u: SessionUser, id: string) => {
  if (!isId(id)) throw notFound('레퍼런스를 찾을 수 없습니다');
  const [r] = await sql<any[]>`select * from mkt_references where id = ${id} and tenant = ${tenantOf(u)}`;
  if (!r) throw notFound('레퍼런스를 찾을 수 없습니다');
  return r;
};
/** #236 출처 주소 — http·https 주소만(그 밖 javascript: 등은 거절) */
export const okSourceUrl = (s: string) => { try { const x = new URL(s); return (x.protocol === 'https:' || x.protocol === 'http:') && !!x.hostname; } catch { return false; } };
const zSourceUrl = z.string().trim().max(500, '출처 주소는 500자까지입니다').refine((s) => !s || okSourceUrl(s), '출처 주소는 http:// 또는 https:// 로 시작하는 주소만 넣을 수 있습니다');
const zCompany = z.string().trim().max(80, '업체 이름은 80자까지입니다');
const canEditRef = (u: SessionUser, r: any) => r.created_by === u.id || isAdmin(u);
// #236 company·sourceUrl = 업체 이름·출처 주소(이 회사 마케팅 공간 사람만 봄 — 게시물·분석 AI 로 보내지 않음) · canEdit = 올린 사람·관리자만 고치기·지우기
const view = (r: any, u: SessionUser) => ({ id: r.id, brandId: r.brand_id, company: r.company ?? null, sourceUrl: r.source_url ?? null, sourceNote: r.source_note, status: r.status, error: r.error, style: r.style, analyzedAt: r.analyzed_at,
  createdBy: r.created_by, createdAt: r.created_at, expiresAt: r.expires_at, purged: !!r.purged_at, canEdit: canEditRef(u, r),
  images: r.purged_at ? [] : (r.image_keys as string[]).map((_k, n) => `/api/marketing/references/${r.id}/image/${n}`),
  costKrw: r.cost_usd == null ? null : Math.round(Number(r.cost_usd) * 1400) });

export async function referenceBoard(u: SessionUser) {
  await assertSpace(u, 'marketing');
  const sql = db(); const t = tenantOf(u);
  // #236: 브랜드별로 나눠 보므로 넉넉히(예전 60) — 그림은 화면에서 보일 때만 받음
  const rows = await sql<any[]>`select * from mkt_references where tenant = ${t} order by created_at desc limit 300`;
  const brands = await sql<{ id: string; name: string }[]>`select id, name from mkt_brands where tenant = ${t} order by created_at`;
  return { items: rows.map((r) => view(r, u)), month: await monthUsage(sql, t), brands, canOverride: isAdmin(u),
    templates: Object.fromEntries(TEMPLATE_IDS.map((id) => [id, FEED_TEMPLATES[id].label])) as Record<string, string> }; // 스타일 카드 '배치'를 우리 틀 이름(한글)으로
}

/** 그림 한 장 → 긴 변 1568 이하 JPEG(받은 그대로 저장하지 않음 — 위치 정보 등 메타데이터도 빠짐) */
async function normalizeImage(dataUrl: string): Promise<Buffer> {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw badRequest('그림은 JPG·PNG·WEBP 만 올릴 수 있습니다');
  const raw = Buffer.from(m[2], 'base64');
  if (raw.length > MAX_IMAGE_BYTES) throw badRequest('그림 한 장은 3MB 까지입니다');
  const sharp = (await import('sharp')).default;
  try {
    return await sharp(raw, { failOn: 'none', limitInputPixels: 60e6 }).rotate().resize(LONG_EDGE, LONG_EDGE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  } catch { throw badRequest('그림을 읽지 못했습니다'); }
}

export const referenceInput = z.object({
  brandId: zUuid.nullable().optional(),
  sourceNote: z.string().trim().max(200).optional(),
  company: zCompany.optional(), sourceUrl: zSourceUrl.optional(), // #236 업체 이름·출처 주소(데스크톱 수집 때도 함께 저장)
  confirm: z.literal(true, { errorMap: () => ({ message: "'참고용 · 게시하지 않음'에 체크해 주세요" }) }),
  images: z.array(z.string().max(5_000_000)).min(1, '그림을 1장 이상 올려 주세요').max(MAX_IMAGES, `그림은 ${MAX_IMAGES}장까지입니다`),
});
/** 올리기(마케팅 공간 누구나): 비공개 저장 mktref/{회사}/{id}/n.jpg · 90일 뒤 그림 삭제 */
export async function createReference(u: SessionUser, i: z.infer<typeof referenceInput>, ip: string | null) {
  await assertSpace(u, 'marketing');
  const sql = db(); const t = tenantOf(u);
  if (i.brandId) { const [b] = await sql`select 1 from mkt_brands where id = ${i.brandId} and tenant = ${t}`; if (!b) throw notFound('브랜드를 찾을 수 없습니다'); }
  const imgs = await Promise.all(i.images.map(normalizeImage));
  const id = randomUUID();
  const { putObject } = await import('./storage');
  const keys: string[] = [];
  for (const [n, data] of imgs.entries()) { const key = `mktref/${t}/${id}/${n}.jpg`; await putObject(key, data, 'image/jpeg'); keys.push(key); }
  await sql`insert into mkt_references (id, tenant, brand_id, image_keys, source_note, company, source_url, created_by)
    values (${id}, ${t}, ${i.brandId ?? null}, ${keys}, ${i.sourceNote || null}, ${i.company || null}, ${i.sourceUrl || null}, ${u.id})`;
  await audit(sql, u.id, 'mkt.reference_upload', 'mkt_reference', id, { images: keys.length }, ip);
  return { id };
}

/** 비공개 그림 보기(이 회사 마케팅 공간 사람만) */
export async function referenceImage(u: SessionUser, id: string, n: number) {
  await assertSpace(u, 'marketing');
  const r = await rowFor(db(), u, id);
  const key = (r.image_keys as string[])[n];
  if (r.purged_at || !key) throw notFound('90일이 지나 그림을 지웠습니다');
  return (await import('./storage')).getObject(key);
}

/** #236 고치기(올린 사람·관리자): 브랜드·업체 이름·출처 주소·출처 메모 — 빈 글자는 지움 */
export const referenceEditInput = z.object({
  brandId: zUuid.nullable().optional(), company: zCompany.nullable().optional(), sourceUrl: zSourceUrl.nullable().optional(), sourceNote: z.string().trim().max(200).nullable().optional(),
}).refine((x) => Object.values(x).some((v) => v !== undefined), '고칠 칸이 없습니다');
export async function updateReference(u: SessionUser, id: string, i: z.infer<typeof referenceEditInput>, ip: string | null) {
  await assertSpace(u, 'marketing');
  const sql = db(); const t = tenantOf(u);
  const r = await rowFor(sql, u, id);
  if (!canEditRef(u, r)) throw forbidden('올린 사람이나 관리자만 고칠 수 있습니다');
  if (i.brandId) { const [b] = await sql`select 1 from mkt_brands where id = ${i.brandId} and tenant = ${t}`; if (!b) throw notFound('브랜드를 찾을 수 없습니다'); }
  const set: Record<string, string | null> = {};
  if (i.brandId !== undefined) set.brand_id = i.brandId;
  if (i.company !== undefined) set.company = i.company || null;
  if (i.sourceUrl !== undefined) set.source_url = i.sourceUrl || null;
  if (i.sourceNote !== undefined) set.source_note = i.sourceNote || null;
  const [row] = await sql<any[]>`update mkt_references set ${sql(set as never)} where id = ${id} and tenant = ${t} returning *`;
  await audit(sql, u.id, 'mkt.reference_edit', 'mkt_reference', id, { fields: Object.keys(set) }, ip);
  return view(row, u);
}

/** #236 분석 AI 에는 출처 메모의 주소를 빼고 보냄(출처 주소는 이 회사 마케팅 공간 사람만 봄) */
const noteForAi = (n: string | null | undefined) => (n ?? '').replace(/https?:\/\/\S+/gi, '').replace(/\s{2,}/g, ' ').trim();

/** 그림 지문(dHash 64비트) + 주 색(평균) — 베끼기 검사용, AI 안 씀 */
export async function imagePrint(buf: Buffer): Promise<{ hash: string; color: [number, number, number] | null }> {
  const sharp = (await import('sharp')).default;
  const { data } = await sharp(buf, { failOn: 'none' }).rotate().resize(9, 8, { fit: 'fill' }).grayscale().raw().toBuffer({ resolveWithObject: true });
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += data[y * 9 + x] > data[y * 9 + x + 1] ? '1' : '0';
  const hash = BigInt(`0b${bits}`).toString(16).padStart(16, '0');
  const st = await (await import('./mktFeed')).imageStats(buf).catch(() => null);
  return { hash, color: st && !('error' in st) ? [st.r, st.g, st.b] : null };
}
const hamming = (a: string, b: string) => { let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`); let n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; };

/** [분석] — 스타일 카드(표준 모델 1회). 월 상한·회사 AI 예산·AI 동의 확인 */
export async function analyzeReference(u: SessionUser, id: string, ip: string | null) {
  await assertSpace(u, 'marketing');
  const sql = db(); const t = tenantOf(u);
  const r = await rowFor(sql, u, id);
  if (r.purged_at) throw badRequest('90일이 지나 그림을 지웠습니다 — 카드는 그대로 볼 수 있습니다');
  const mu = await monthUsage(sql, t);
  if (mu.used >= mu.cap) throw new HttpError(429, 'ref_cap', `이번 달 레퍼런스 분석 ${mu.cap}회를 모두 썼습니다 — 다음 달 1일에 다시 쓸 수 있습니다`);
  const P = await import('./ai/provider');
  if (!P.aiEnabled()) throw badRequest('AI 를 쓸 수 없는 상태입니다');
  await (await import('./plans')).assertAiRequest(u); // AI 동의 · 회사 월 AI 예산 · 요청 수
  const { getObject } = await import('./storage');
  const bufs = await Promise.all((r.image_keys as string[]).map((k) => getObject(k)));
  const prints = await Promise.all(bufs.map(imagePrint));
  const p = P.anthropicProvider({ tier: 'default' }); // 대표 11/29: 표준 모델
  let res: Awaited<ReturnType<typeof p.chat>>;
  try {
    res = await p.chat({ system: SYSTEM, tools: [], format: STYLE_SCHEMA, messages: [{ role: 'user', content: [
      ...bufs.map((b) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: b.toString('base64') } })),
      { type: 'text' as const, text: `레퍼런스 ${bufs.length}장${noteForAi(r.source_note) ? ` · 출처 메모: ${clip(noteForAi(r.source_note), 200)}` : ''}` }] }] });
  } catch (e: any) {
    await sql`update mkt_references set status = 'failed', error = ${clip(e?.message ?? e, 200)} where id = ${id}`;
    throw badRequest(`분석하지 못했습니다 — ${clip(e?.message ?? e, 120)}`);
  }
  const cost = P.costUsd(res.model ?? p.model, res.usage);
  await sql`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
    values (${t}, ${u.id}, ${randomUUID()}, ${p.name}, ${res.model ?? p.model}, ${res.usage.input_tokens}, ${res.usage.output_tokens}, ${res.usage.cache_read_input_tokens ?? 0}, ${res.usage.cache_creation_input_tokens ?? 0},
      ${cost}, 'marketing_reference')`;
  let j: any = null;
  try { j = JSON.parse((res.content as any[]).filter((b) => b.type === 'text').map((b) => b.text).join('')); } catch { /* 아래에서 실패로 */ }
  if (!j || typeof j !== 'object') {
    await sql`update mkt_references set status = 'failed', error = 'AI 답을 읽지 못했습니다', cost_usd = ${cost}, analyzed_at = now() where id = ${id}`;
    throw badRequest('AI 답을 읽지 못했습니다 — 다시 눌러 주세요');
  }
  const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
  const style: StyleCard = {
    summary: clip(j.summary, 60), layouts: (Array.isArray(j.layouts) ? j.layouts : []).filter((x: string) => (TEMPLATE_IDS as string[]).includes(x)).slice(0, 2),
    textAmount: pick(j.textAmount, ['low', 'mid', 'high'] as const, 'mid'), titleScale: pick(j.titleScale, ['small', 'medium', 'large'] as const, 'medium'),
    mood: pick(j.mood, ['dark', 'light', 'vivid', 'pastel'] as const, 'light'), photoUse: pick(j.photoUse, ['full', 'partial', 'none'] as const, 'partial'),
    photoSubject: clip(j.photoSubject, 40), decoration: (Array.isArray(j.decoration) ? j.decoration : []).map((x: unknown) => clip(x, 20)).filter(Boolean).slice(0, 5),
    tone: clip(j.tone, 40), visibleText: clip(j.visibleText, 400), brandNames: (Array.isArray(j.brandNames) ? j.brandNames : []).map((x: unknown) => clip(x, 30)).filter(Boolean).slice(0, 6),
    logo: j.logo === true, faces: j.faces === true, images: prints, model: String(res.model ?? p.model), at: new Date().toISOString(),
    ...(j.typography && typeof j.typography === 'object' ? { type: {
      weight: pick(j.typography.weight, ['heavy', 'medium'] as const, 'heavy'), ratio: pick(j.typography.ratio, ['big', 'mid', 'small'] as const, 'mid'),
      tracking: pick(j.typography.tracking, ['tight', 'normal', 'wide'] as const, 'tight'), align: pick(j.typography.align, ['left', 'center'] as const, 'left'), accent: j.typography.accent !== false } } : {}),
  };
  if (!style.layouts.length) style.layouts = [style.photoUse === 'none' ? 'title' : 'photo_fade'];
  await sql`update mkt_references set status = 'analyzed', error = null, style = ${sql.json(style as never)}, cost_usd = ${cost}, analyzed_at = now() where id = ${id}`;
  await audit(sql, u.id, 'mkt.reference_analyze', 'mkt_reference', id, { costUsd: cost }, ip);
  return { style, costKrw: Math.round(cost * P.usdKrw()), month: await monthUsage(sql, t) };
}

// ---------- 베끼기 검사 ----------
/**
 * #257(대표 12/08 '레퍼런스를 안 하는 건지?'): 이 브랜드의 분석 끝난 참고 게시물(최근 3건) → 생성 사진 지시문에 넣을 '느낌' 한 줄 + 쓴 참고 id(시안 기록 visual.refBoard).
 * 분위기·사진 대상·구도 요약만 — 참고 게시물의 그림은 생성 AI 로 보내지 않고(293), 남의 로고·글자·상호·사람·상품은 따르지 않게 지시문에 못 박음. 요약 속 남의 상호는 지움.
 */
export async function brandRefStyle(tenant: string, brandId: string | null | undefined): Promise<{ ids: string[]; line: string } | null> {
  if (!brandId) return null;
  const rows = await db()<{ id: string; style: StyleCard }[]>`select id, style from mkt_references
    where tenant = ${tenant} and brand_id = ${brandId} and status = 'analyzed' and style is not null order by coalesce(analyzed_at, created_at) desc limit 3`.catch(() => []);
  const MOOD: Record<string, string> = { dark: 'dark and moody', light: 'bright and airy', vivid: 'vivid and lively', pastel: 'soft pastel' };
  const parts: string[] = [];
  for (const r of rows) {
    const st = r.style; if (!st) continue;
    let sum = clip(st.summary, 160);
    for (const n of [...(st.brandNames ?? []), st.visibleText ?? ''].map((x) => String(x).trim()).filter((x) => x.length >= 2)) sum = sum.split(n).join('');
    const bits = [MOOD[st.mood] ? `${MOOD[st.mood]} feel` : '', st.photoSubject ? `subject (Korean): ${clip(st.photoSubject, 60)}` : '', sum ? `composition (Korean): ${sum}` : ''].filter(Boolean);
    if (bits.length) parts.push(bits.join('; '));
  }
  if (!parts.length) return null;
  return { ids: rows.map((r) => r.id), line: `Match the overall feel of this brand's chosen reference posts (feel, light and composition only — never copy their logos, text, shop names, people, products or exact photos): ${parts.map((x, k) => `(${k + 1}) ${x}`).join(' ')}`.slice(0, 450) };
}

/** #271 (라) 이 브랜드의 가장 최근 분석 레퍼런스 글씨(없으면 null — 기본 글씨) */
export async function brandRefType(tenant: string, brandId: string | null | undefined): Promise<RefType | null> {
  if (!brandId) return null;
  const [r] = await db()<{ style: StyleCard }[]>`select style from mkt_references where tenant = ${tenant} and brand_id = ${brandId} and status = 'analyzed' and style ? 'type'
    order by coalesce(analyzed_at, created_at) desc limit 1`.catch(() => []);
  return r?.style?.type ?? null;
}

export type Check = { kind: 'image' | 'text' | 'name' | 'color'; level: 'block' | 'warn' | 'ok'; text: string };
const plain = (s: string) => s.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
const grams = (s: string) => { const g = new Set<string>(); for (let i = 0; i + 3 <= s.length; i++) g.add(s.slice(i, i + 3)); return g; };
/** 가장 긴 같은 구간(띄어쓰기·문장부호 빼고) */
function longestCommon(a: string, b: string) {
  if (!a || !b) return 0;
  let best = 0; const prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) { let diag = 0; for (let j = 1; j <= b.length; j++) { const tmp = prev[j]; prev[j] = a[i - 1] === b[j - 1] ? diag + 1 : 0; if (prev[j] > best) best = prev[j]; diag = tmp; } }
  return best;
}
const hexRgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number];
const dist = (a: number[], b: number[]) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));

export async function copyChecks(style: StyleCard, png: Buffer, o: { title: string; body: string; ourBrand: string; kit: { bg: string; accent: string }; company?: string | null }): Promise<{ blocked: boolean; warned: boolean; items: Check[] }> {
  const items: Check[] = [];
  // ① 그림 지문(64칸 중 다른 칸이 10개 이하면 사실상 같은 구도·명암)
  const mine = await imagePrint(png);
  const near = Math.min(64, ...style.images.map((x) => hamming(mine.hash, x.hash)));
  items.push(near <= 10 ? { kind: 'image', level: 'block', text: `그림이 레퍼런스와 너무 비슷합니다(지문 차이 ${near}/64) — 틀이나 사진을 바꿔 주세요` }
    : { kind: 'image', level: 'ok', text: `그림 지문 차이 ${near}/64 — 다름` });
  // ② 문구 겹침(세 글자 묶음 겹침률 · 12자 이상 같은 구간)
  const ref = plain(style.visibleText); const ours = plain(`${o.title} ${o.body}`);
  if (ref.length >= 6 && ours.length >= 3) {
    const A = grams(ref), B = grams(ours); let both = 0; for (const g of A) if (B.has(g)) both++;
    const rate = A.size ? both / A.size : 0; const run = longestCommon(ref, ours);
    items.push(rate >= 0.35 || run >= 12 ? { kind: 'text', level: 'block', text: `레퍼런스 문구와 겹칩니다(겹침 ${Math.round(rate * 100)}% · 같은 구간 ${run}자) — 글을 우리 말로 다시 써 주세요` }
      : { kind: 'text', level: 'ok', text: `문구 겹침 ${Math.round(rate * 100)}% · 같은 구간 ${run}자 — 괜찮음` });
  } else items.push({ kind: 'text', level: 'ok', text: '레퍼런스에 비교할 글자가 거의 없음' });
  // ③ 남의 상호·브랜드 이름(우리 브랜드 이름은 빼고)
  const ourName = plain(o.ourBrand);
  const names = [...new Set([...style.brandNames, ...(o.company ? [o.company] : [])])].filter((n) => plain(n).length >= 2 && plain(n) !== ourName && !ourName.includes(plain(n))); // #236 적어 둔 업체 이름도
  const hit = names.filter((n) => ours.includes(plain(n)));
  items.push(hit.length ? { kind: 'name', level: 'block', text: `레퍼런스 속 상호가 우리 글에 있습니다: ${hit.join(', ')} — 빼 주세요` }
    : { kind: 'name', level: 'ok', text: names.length ? `레퍼런스 상호(${names.join(', ')})는 우리 글에 없음` : '레퍼런스 상호 없음' });
  // ④ 남의 주 색과 거의 같은 바탕(경고 — 관리자가 이유 적고 넘김)
  // 회색·흰색·검정(채도 낮음)은 브랜드 색이 아니므로 비교하지 않음 — 밝은 분위기로 옅게 만든 우리 바탕이 회색 레퍼런스와 '같은 색'으로 잡히던 오탐(시험에서 발견)
  const chroma = (c: number[]) => { const mx = Math.max(...c), mn = Math.min(...c); return mx ? (mx - mn) / mx : 0; };
  const refColors = style.images.map((x) => x.color).filter((c): c is [number, number, number] => !!c && chroma(c) >= 0.25);
  const close = refColors.length ? Math.min(...refColors.map((c) => Math.min(dist(c, hexRgb(o.kit.bg)), dist(c, hexRgb(o.kit.accent))))) : 999;
  items.push(close < 24 && (style.logo || style.brandNames.length > 0) ? { kind: 'color', level: 'warn', text: '바탕·포인트 색이 레퍼런스의 주 색과 거의 같습니다 — 우리 브랜드 색이 맞는지 확인해 주세요(관리자가 이유를 적고 넘길 수 있음)' }
    : { kind: 'color', level: 'ok', text: '색은 우리 브랜드 키트에서 가져옴' });
  return { blocked: items.some((x) => x.level === 'block'), warned: items.some((x) => x.level === 'warn'), items };
}

// ---------- 만들기 · 승인함 ----------
export const makeInput = z.object({
  title: z.string().trim().min(2, '제목을 적어 주세요').max(120), body: z.string().trim().max(3000).default(''),
  brandId: zUuid.nullable().optional(), template: z.enum(TEMPLATE_IDS).nullable().optional(), tone: z.enum(['dark', 'light']).nullable().optional(),
});
async function render(u: SessionUser, r: any, i: z.infer<typeof makeInput>) {
  if (r.status !== 'analyzed' || !r.style) throw badRequest('먼저 [분석]으로 스타일 카드를 만들어 주세요');
  const sql = db(); const t = tenantOf(u); const style = r.style as StyleCard;
  const brandId = i.brandId ?? r.brand_id ?? (await sql<{ id: string }[]>`select id from mkt_brands where tenant = ${t} order by created_at limit 1`)[0]?.id;
  if (!brandId) throw badRequest('브랜드 키트를 먼저 만들어 주세요(마케팅 › 자동 제작 › 브랜드 키트)');
  const [b] = await sql<{ name: string }[]>`select name from mkt_brands where id = ${brandId} and tenant = ${t}`;
  if (!b) throw notFound('브랜드를 찾을 수 없습니다');
  const tone = i.tone !== undefined ? i.tone : style.mood === 'dark' ? 'dark' : style.mood === 'light' || style.mood === 'pastel' ? 'light' : null;
  const V = await import('./mktAutoVisual');
  const out = await V.referenceRender(t, brandId, { templates: i.template ? [i.template] : style.layouts, title: i.title, body: i.body, tone, type: style.type ?? null });
  const checks = await copyChecks(style, out.png, { title: i.title, body: i.body, ourBrand: String(b.name).replace(/^\s*\[시험\]\s*/, ''), kit: out.kit, company: r.company });
  return { ...out, brandId, brand: b.name, tone, checks };
}

/** [이 스타일로 만들기] / 칩으로 다시 그리기 — 그림(미리보기)과 베끼기 검사만, 저장 없음 · AI 안 씀 */
export async function makeFromReference(u: SessionUser, id: string, i: z.infer<typeof makeInput>) {
  await assertSpace(u, 'marketing');
  const r = await rowFor(db(), u, id);
  const out = await render(u, r, i);
  const sharp = (await import('sharp')).default;
  const jpg = await sharp(out.png).resize(720).jpeg({ quality: 84 }).toBuffer();
  return { image: `data:image/jpeg;base64,${jpg.toString('base64')}`, template: out.template, wanted: out.wanted, label: FEED_TEMPLATES[out.template as keyof typeof FEED_TEMPLATES]?.label ?? out.template,
    tone: out.tone, brandId: out.brandId, photos: out.photoIds.length, checks: out.checks };
}

export const submitInput = makeInput.extend({ channel: z.enum(['instagram', 'facebook']).default('instagram'), reason: z.string().trim().max(300).optional() });
/** [승인함에 올리기] — 다시 그려 검사 → 막힘이면 409 · 경고는 관리자만 이유 적고 넘김 → 자료실 '마케팅/자동 시안'에 그림 저장 → 승인 대기 글 */
export async function submitFromReference(u: SessionUser, id: string, i: z.infer<typeof submitInput>, ip: string | null) {
  await assertSpace(u, 'marketing');
  const sql = db();
  const r = await rowFor(sql, u, id);
  const out = await render(u, r, i);
  if (out.checks.blocked) throw new HttpError(409, 'ref_blocked', `베끼기 검사에 걸렸습니다 — ${out.checks.items.filter((x) => x.level === 'block').map((x) => x.text).join(' / ')}`, out.checks);
  if (out.checks.warned) {
    if (!isAdmin(u)) throw new HttpError(409, 'ref_warn_admin', '색 경고가 있습니다 — 관리자가 이유를 적고 올릴 수 있습니다', out.checks);
    if (!i.reason || i.reason.length < 2) throw new HttpError(409, 'ref_warn_reason', '색 경고를 넘기는 이유를 적어 주세요', out.checks);
  }
  const sharp = (await import('sharp')).default;
  const jpg = await sharp(out.png).jpeg({ quality: 90 }).toBuffer();
  const safe = i.title.replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 50) || '레퍼런스 시안';
  const label = FEED_TEMPLATES[out.template as keyof typeof FEED_TEMPLATES]?.label ?? out.template;
  const { saveGeneratedFile } = await import('./library');
  const f = await saveGeneratedFile(u, { fileName: `${safe}_피드.jpg`, mime: 'image/jpeg', data: jpg, title: `${safe} — 레퍼런스 보드 시안`, folder: '마케팅/자동 시안', space: 'marketing',
    tags: ['자동 시안', '레퍼런스 보드', String(out.brand).replace(/^\s*\[시험\]\s*/, '')], description: `레퍼런스 보드(서버 그리기 · 틀: ${label} · 레퍼런스 그림은 쓰지 않음)` } as never);
  const { createContent } = await import('./marketing');
  const c = await createContent(u, { title: i.title, channel: i.channel, brandId: out.brandId, body: i.body, mediaIds: [f.id] } as never);
  const ref = { id: r.id, template: out.template, checks: out.checks.items, ...(out.checks.warned ? { overrideReason: i.reason, overrideBy: u.id } : {}) };
  await sql`update mkt_contents set quality = coalesce(quality, '{}'::jsonb) || ${sql.json({ reference: ref } as never)} where id = ${c.id}`;
  await audit(sql, u.id, 'mkt.reference_submit', 'mkt_content', c.id, { reference: r.id, template: out.template, ...(out.checks.warned ? { override: i.reason } : {}) }, ip);
  return { contentId: c.id, fileId: f.id };
}

/** 지우기(올린 사람·관리자): 그림과 카드 모두 */
export async function deleteReference(u: SessionUser, id: string, ip: string | null) {
  await assertSpace(u, 'marketing');
  const sql = db();
  const r = await rowFor(sql, u, id);
  if (r.created_by !== u.id && !isAdmin(u)) throw forbidden('올린 사람이나 관리자만 지울 수 있습니다');
  if ((r.image_keys as string[]).length) await (await import('./storage')).deleteKeys(r.image_keys);
  await sql`delete from mkt_references where id = ${id}`;
  await audit(sql, u.id, 'mkt.reference_delete', 'mkt_reference', id, {}, ip);
  return { ok: true };
}

/** 정기 실행: 90일 지난 레퍼런스 그림 삭제(카드는 남김) */
export async function referencePurgeJob(sql: Sql = db()) {
  const rows = await sql<{ id: string; image_keys: string[] }[]>`select id, image_keys from mkt_references where purged_at is null and expires_at < now() order by expires_at limit 100`;
  if (!rows.length) return { purged: 0 };
  const { deleteKeys } = await import('./storage');
  for (const r of rows) {
    if (r.image_keys.length) await deleteKeys(r.image_keys).catch(() => 0);
    await sql`update mkt_references set image_keys = '{}', purged_at = now() where id = ${r.id}`;
  }
  return { purged: rows.length };
}
