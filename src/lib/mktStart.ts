import { z } from 'zod';
import { db } from './db';
import { isAdmin } from './access';
import { assertSpace } from './spaces';
import { badRequest, forbidden } from './errors';
import { tenantOf, type SessionUser } from './types';

/**
 * #264-2 M1(대표 12/09 "새 고객은 참고 업체·자료 종류·원하는 방향 3가지만 넣고 시작"): 마케팅 시작 화면 한 장.
 * 브랜드가 하나도 없는 회사에만 보임(다짐처럼 브랜드가 있는 회사는 그대로) — [시작] 한 번에
 *  ① 브랜드(회사 이름) ② 소개·말투·방향 저장 ③ (AI 가 켜져 있으면) 브랜드 키트 필수 칸·피드 틀을 AI 로 채움, 꺼져 있으면 기본 틀
 *  ④ 고른 자료 종류로 기본 게시 규칙(주 2회) ⑤ 이미 연결된 SNS 계정 중 브랜드 미지정 계정을 이 브랜드로.
 * 참고 업체 주소는 저장만(인스타는 자동 수집하지 않음 — 약관) · 캡처는 화면에서 레퍼런스 보드로 따로 올림.
 * 시안 실제 제작은 여기서 하지 않음 — 화면의 [첫 시안 만들기](기존 시안 세트, 크레딧 사용)로 사람이 누름.
 */
export const START_KINDS = { feed: '인스타 카드뉴스', reels: '릴스(짧은 영상)', blog: '블로그 글' } as const;
export const START_PURPOSES = { inquiry: '문의·예약 늘리기', awareness: '우리를 알리기', event: '행사·혜택 알리기' } as const;
export const START_TONES = { friendly: '친근하게', expert: '전문적으로', calm: '차분하게', lively: '활기차게' } as const;
const TONE_TEXT: Record<keyof typeof START_TONES, string> = {
  friendly: '친근한 존댓말, 짧은 문장', expert: '전문적이지만 쉬운 존댓말, 근거 위주', calm: '차분하고 담백한 존댓말', lively: '밝고 힘 있는 존댓말, 짧은 문장',
};
type Kind = keyof typeof START_KINDS;
/** 규칙: 첫 번째 고른 종류는 화·금 10시(주 2회), 나머지는 수·목 하나씩 */
const PLAN: Record<Kind, { channel: 'instagram' | 'blog'; kind: 'feed' | 'reels' | 'blog' }> = {
  feed: { channel: 'instagram', kind: 'feed' }, reels: { channel: 'instagram', kind: 'reels' }, blog: { channel: 'blog', kind: 'blog' },
};

const refUrl = z.string().trim().max(300).transform((s) => {
  const x = s.replace(/^@/, '');
  if (/^[A-Za-z0-9._]{1,30}$/.test(x)) return `https://www.instagram.com/${x}/`; // 인스타 계정 이름만 적은 경우
  return /^https?:\/\//i.test(x) ? x : `https://${x}`;
}).refine((s) => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.'); } catch { return false; } }, '주소 모양이 아닙니다(예: www.example.com 또는 인스타 계정 이름)');

export const startInput = z.object({
  refs: z.array(refUrl).max(3).default([]),
  kinds: z.array(z.enum(Object.keys(START_KINDS) as [Kind, ...Kind[]])).min(1, '만들 자료를 하나 이상 고르세요').max(3),
  purpose: z.enum(Object.keys(START_PURPOSES) as [keyof typeof START_PURPOSES, ...(keyof typeof START_PURPOSES)[]]),
  tone: z.enum(Object.keys(START_TONES) as [keyof typeof START_TONES, ...(keyof typeof START_TONES)[]]).default('friendly'),
  line: z.string().trim().min(4, '무엇을 하는 곳인지 한 줄 적어 주세요').max(200),
  brandName: z.string().trim().min(1).max(40).optional(),
});

/** 시작 뒤 '다음 할 일' 카드 — 새로 고침·다시 로그인해도 첫 시안이 만들어질 때까지 남김(#264-2 M1c, 데스크톱 12/09 ③) */
/** trial = D-56 14일 체험 중·요금제 미정이면 무료 시안 남은 수(아니면 없음) */
export type StartTrial = { total: number; used: number; left: number } | null;
export type StartNext = { brandId: string; brandName: string; ai: 'filled' | 'skipped'; rules: number; kinds: string[]; drafts: number; videoPaused: boolean; trial: StartTrial; failed?: { id: string; reason: string }[] };

/** 시작 화면을 보일지 — 관리자 · 마케팅 브랜드가 하나도 없음. 시작으로 만든 브랜드만 있고 아직 만든 시안이 없으면 next */
export async function startState(u: SessionUser): Promise<{ show: true; brandName: string; trial: StartTrial } | { show: false; next?: StartNext }> {
  if (!isAdmin(u)) return { show: false as const };
  const t = tenantOf(u); const sql = db();
  const [r] = await sql<{ n: number; name: string | null }[]>`select (select count(*)::int from mkt_brands where tenant = ${t}) as n, (select name from tenants where id = ${t}) as name`;
  const trial = async () => (await import('./mktAuto')).trialFreeOf(t).catch(() => null);
  if (r.n === 0) return { show: true as const, brandName: (r.name ?? '').slice(0, 40), trial: await trial() };
  if (r.n > 1) return { show: false as const };
  const [b] = await sql<{ id: string; name: string; start: { kinds?: string[]; ai?: string } | null; rules: number; drafts: number; made: number; vp: unknown }[]>`
    select b.id, b.name, b.voice->'start' as start,
      (select count(*)::int from mkt_rules where tenant = ${t} and brand_id = b.id) as rules,
      (select count(*)::int from mkt_contents where tenant = ${t} and brand_id = b.id and rule_id is null and status <> 'canceled') as drafts,
      (select count(*)::int from mkt_contents where tenant = ${t} and brand_id = b.id and status <> 'canceled' and (current_version > 0 or status <> 'draft')) as made,
      (select video_pause from mkt_settings where tenant = ${t}) as vp
    from mkt_brands b where b.tenant = ${t}`;
  if (!b?.start || b.made > 0) return { show: false as const };
  // 데스크톱 12/09 (가): 첫 시안이 제작 실패면 '만드는 중'이 아니라 실패 사유와 [다시 만들기]
  const failed = (await sql<{ id: string; reason: string | null }[]>`select id, quality->'failed'->>'reason' as reason from mkt_contents where tenant = ${t} and brand_id = ${b.id} and rule_id is null
    and status <> 'canceled' and produced_at is null and quality ? 'failed' order by created_at`).map((x) => ({ id: x.id, reason: (x.reason ?? '원고 형식 오류').slice(0, 160) }));
  return { show: false as const, next: { brandId: b.id, brandName: b.name, ai: b.start.ai === 'filled' ? 'filled' : 'skipped', rules: b.rules, kinds: b.start.kinds ?? [], drafts: b.drafts, videoPaused: b.vp !== false, trial: await trial(), failed } };
}

export async function startMarketing(u: SessionUser, i: z.infer<typeof startInput>) {
  await assertSpace(u, 'marketing');
  if (!isAdmin(u)) throw forbidden('마케팅 시작 설정은 관리자가 합니다');
  const sql = db(); const t = tenantOf(u);
  const st = await startState(u);
  if (!st.show) throw badRequest('이미 브랜드가 있습니다 — 자동 제작 › 브랜드에서 고쳐 주세요');
  const A = await import('./mktAuto');
  const name = i.brandName || st.brandName || '우리 회사';
  const { brand } = await A.createBrandWithKit(u, { name });
  const kinds = [...new Set(i.kinds)];
  const start = { refs: i.refs, kinds, purpose: i.purpose, tone: i.tone, line: i.line, at: new Date().toISOString(), by: u.id };
  // ② 소개(한 줄)·말투·방향 — 시작 입력은 voice.start 에 그대로 남김(나중에 '자세히'에서 고침)
  await A.saveBrandKit(u, brand.id, {
    intro: i.line, tone: TONE_TEXT[i.tone],
    voice: { offer: i.line, topics: START_PURPOSES[i.purpose], start } as never,
  } as never);
  // ③ AI 채우기(이미 있는 [AI로 채우기]와 같은 초안 — 빈 칸만) · 실패해도 시작은 끝냄
  let ai: 'filled' | 'skipped' = 'skipped'; let aiWhy: string | null = null;
  let feed: { style: string; templates: string[] } = { style: 'trust', templates: ['title', 'list', 'photo_fade', 'grid4'] };
  try {
    const { kitDraft } = await import('./mktKitDraft');
    const { draft: d } = await kitDraft(u, brand.id);
    if (d.feed.style) feed = { style: d.feed.style, templates: d.feed.templates };
    await A.saveBrandKit(u, brand.id, {
      ...(d.products ? { products: d.products } : {}),
      ...(d.bannedWords.length ? { bannedWords: d.bannedWords.slice(0, 50) } : {}),
      voice: { ...d.voice, offer: d.voice.offer || i.line, start } as never,
      ...(d.topics.length ? { topicPool: d.topics.slice(0, 40) } : {}),
      aiFill: ['products', 'voice', 'topicPool', 'feed'],
    } as never);
    ai = 'filled';
  } catch (e) { aiWhy = (e as Error).message?.slice(0, 120) ?? null; }
  await A.saveBrandKit(u, brand.id, { feed: { style: feed.style, templates: feed.templates } } as never);
  await sql`update mkt_brands set voice = jsonb_set(voice, '{start,ai}', ${sql.json(ai as never)}) where id = ${brand.id} and voice ? 'start'`.catch(() => {}); // 다음 할 일 카드가 새로 고침 뒤에도 같은 말을 하게
  // ④ 기본 게시 규칙 — 첫 종류 화·금, 나머지 수·목
  const hint = `${START_PURPOSES[i.purpose]} — ${i.line}`.slice(0, 300);
  const rules: string[] = [];
  for (const [n, k] of kinds.entries()) {
    const p = PLAN[k];
    const r = await A.createRule(u, { brandId: brand.id, channel: p.channel, kind: p.kind, weekdays: n === 0 ? [2, 5] : [n === 1 ? 3 : 4], postTime: '10:00', topicHint: hint, mode: 'content' } as never);
    rules.push(r.id);
  }
  // ⑤ 연결해 둔 계정 중 브랜드 미지정(공용 아님)이면 이 브랜드로
  const linked = await sql`update mkt_publish_accounts set brand_id = ${brand.id} where tenant = ${t} and brand_id is null and not coalesce(shared, false) returning id`;
  await (await import('./log')).audit(sql, u.id, 'mkt.start', 'mkt_brand', brand.id, { kinds, purpose: i.purpose, refs: i.refs.length, ai, rules: rules.length, linked: linked.length }).catch(() => {});
  return { brandId: brand.id, brandName: brand.name, ai, aiWhy, rules: rules.length, linked: linked.length, trial: await A.trialFreeOf(t).catch(() => null) };
}
