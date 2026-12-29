import { db } from './db';
import { audit } from './log';
import { assertSpace } from './spaces';
import { isAdmin } from './access';
import { badRequest, forbidden, notFound } from './errors';
import { tenantOf, type SessionUser } from './types';
import { PLAIN_ISSUE } from './mktMediaRules';
import { PHOTO_LINE, repeats } from './mktText';
import { brokenBody, countOf, ctaPoints, fixCount, onTopic, planCore, quotePlan, restoreList, tidyBody, wholeTitle } from './mktCardText';
import { brandAliases, contactLine, factsOf, otherBrandNames, otherBrands } from './mktQuality';
import { SMALL_LONG, WARN_LABEL, markedNoText, markedSkip, markedText, photoAction, photoFlags, photoLong as photoLongOf, photoWarn, visionBackdrop, visionGraphic, visionOk, visionText } from './mktPhotos';

/**
 * #516 자동 제작 시안 = 우리 서버가 그림(외부 유료 생성 없음, 크레딧 0) — 대표 10/24 "승인 대기 시안이 안 보임".
 * 자료실 마케팅 실사 사진(그 브랜드 것 먼저, 다른 브랜드 사진은 빼고, 최근 30일에 쓴 사진은 뒤로) 위에
 * 첫 문장(훅)·제목을 카드뉴스 표지 틀(#499-5)로 — 피드·페이스북 1080×1350(4:5), 스토리 1080×1920(9:16, 위·아래 안전 영역).
 * 사진이 없으면 브랜드 색 바탕. 브랜드 키트 로고·글꼴을 씀. Higgsfield AI 이미지는 승인함 [AI 이미지로 다시](크레딧)로만.
 * 영상(릴스·쇼츠·영상)·스레드(글만 가능)는 그리지 않는다. 블로그(로컬 10/24 (c))는 대표 이미지(1080×1080)를 그리고 본문 사진 1장(실사)을 붙인다.
 */
const VIDEO_KINDS = ['reels', 'shorts', 'video'];
export const serverVisual = (c: { channel: string; kind?: string | null }) => (c.channel === 'instagram' || c.channel === 'facebook' || c.channel === 'blog') && !VIDEO_KINDS.includes(c.kind ?? '');
/** 요청 C §3-1: 자동 제작 블로그 = 표지 1장 + 본문 사진 3장(marketing.ts BLOG_AUTO_RULE) — 실사가 모자라면 도표형 카드로 채움 */
export const BLOG_AUTO_MEDIA = 4;

export type Content = { id: string; tenant: string; brand_id: string | null; title: string; channel: string; kind: string | null; created_by: string | null; is_test?: boolean | null; current_version: number; card?: import('./mktFeedTemplates').FeedCard | null; auto?: boolean | null };

/** 세션 없이(정기 실행) 자료실에 저장할 때 쓰는 사람 — 만든 사람, 막혔으면 회사 대표 */
export async function actorOf(c: Pick<Content, 'tenant' | 'created_by'>): Promise<SessionUser | null> {
  const [r] = await db()<any[]>`select id, email, name, role, status, timezone, is_demo, platform_admin, tenant from users
    where tenant = ${c.tenant} and status = 'active' and (id = ${c.created_by ?? '00000000-0000-0000-0000-000000000000'} or role = 'owner') order by (id = ${c.created_by ?? '00000000-0000-0000-0000-000000000000'}) desc, created_at limit 1`;
  return r ? ({ id: r.id, email: r.email, name: r.name, role: r.role, status: r.status, timezone: r.timezone, sessionId: '', isDemo: r.is_demo, platformAdmin: r.platform_admin, tenant: r.tenant } as SessionUser) : null;
}

const words = (s: string) => new Set((s.match(/[\p{L}\p{N}]{2,}/gu) ?? []).map((w) => w.toLowerCase()));
/** 대표 12/01 D-29: 글·사진 설명 어디에나 나오는 흔한 말 — 이것만 겹치면 '관련 있음'으로 안 셈 */
const GENERIC_WORDS = new Set(['있습니다', '없습니다', '합니다', '입니다', '됩니다', '했습니다', '있다', '없다', '하다', '한다', '된다', '있는', '없는', '하는', '되는', '있어요', '없어요', '해요', '돼요', '있고', '하고', '있으며',
  '모습', '모습입니다', '모습이다', '사진', '사진입니다', '이미지', '장면', '사람', '사람들', '사람이', '사람은', '밝은', '어두운', '실내', '실외', '내부', '외부', '배경', '보이는', '보입니다', '놓인', '놓여', '있음', '없음',
  '함께', '그리고', '하지만', '그래서', '이렇게', '그렇게', '우리', '여러분', '지금', '오늘', '바로', '정말', '가장', '많은', '많이', '위해', '위한', '통해', '대한', '이런', '그런', '보세요', '같은', '같이', '모두', '다양한']);
/** #516 후속(로컬 10/24 07:35 '바탕 그림에 이미 글자가 있어 새 제목과 겹침'): 글자가 든 그래픽은 바탕 사진으로 안 씀 — 규칙만(비전 판정은 안 함)
 *  이름·태그에 썸네일(thumb·pin·cover)·표지·카드뉴스·배너·포스터·릴스/쇼츠·목업·캡처·시안 · 폴더 '마케팅/자동 시안'·'마케팅/카드뉴스' · 이름이 문장(?·!·'~요'·'~니다') */
const GRAPHIC = /thumb|썸네일|(^|[^a-z])pin([^a-z]|$)|(^|[^a-z])cover|표지|카드\s*뉴스|card\s*news|배너|banner|포스터|poster|shorts|reels|쇼츠|릴스|목업|mockup|캡처|screenshot|스크린샷|시안/i;
const GRAPHIC_FOLDER = /^마케팅\/(자동 시안|카드뉴스)/;
const SENTENCE = /[?？!！]|(니다|세요|나요|까요|어요|아요|해요|에요|예요|습니까)\s*\.?$/;
/** #235 ⓒ 사진 AI 설명(vision)이 있으면 그 판정도 — 이름 규칙·AI 판정 중 하나라도 그래픽이면 뺌. 사람이 단 태그 '글자없음'이 먼저
 *  (로컬 10/25 11:15: '글자있음'은 바탕에서만 빼는 표시라 여기서는 보지 않음 — 본문까지 빼는 것은 '쓰지않음', bodyOk) */
export function textGraphic(r: { title: string; file_name?: string | null; folder: string; tags?: string[] | null; vision?: unknown; source?: string | null }) {
  if (markedNoText(r.tags)) return false;
  if (r.source === 'video_frame') return visionOk(r.vision) && visionGraphic(r.vision); // 188차: 영상 장면 사진은 영상 이름·태그(릴스·쇼츠…)가 아니라 AI 설명으로만 판정
  const names = [r.title, r.file_name ?? ''].map((x) => x.replace(/\.[a-z0-9]{2,5}$/i, '').trim()).filter(Boolean);
  return GRAPHIC_FOLDER.test(r.folder ?? '') || names.some((x) => GRAPHIC.test(x) || SENTENCE.test(x)) || (r.tags ?? []).some((t) => GRAPHIC.test(t)) || (visionOk(r.vision) && visionGraphic(r.vision));
}
/** 블로그 본문·원고 사진 목록에 쓸 수 있는 사진 — 사람이 '쓰지 않음'으로 표시하지 않았고 글자 든 그래픽(홍보물·실사 아님·이름 규칙)이 아님 */
export const bodyOk = (r: Parameters<typeof textGraphic>[0]) => !markedSkip(r.tags) && !textGraphic(r);
/** 실사 원본 우선(로컬 요청: '실제 운영 현장 사진'·브랜드 사진 폴더) — 블로그 본문 사진 고르기에 씀 */
const REAL = /현장|실사|사진|photo/i;
/** #516 후속 2(로컬 10/24 08:15 '이름 규칙으로는 글자 그래픽이 안 걸러짐'): 시안 바탕은 브랜드 색이 기본 — 사진은 대표·로컬이 고른 것
 *  (자료실 '마케팅/시안 바탕…' 폴더 또는 태그 '글자없음') + #235 ⓒ(대표 #563) 사진 AI 설명이 '글자 없는 실사'로 본 사진(이름 규칙에도 안 걸리고 얼굴 알아볼 사람 없음). 태그 '글자있음'이면 뺌 */
export const BACKDROP_FOLDER = '마케팅/시안 바탕(글자 없는 사진)';
/** 269차 #807 ①(대표 10/29 '바탕 사진에 이미 글이 있으면 그 위에 글을 얹지 말 것'): 사진 AI 설명이 글자를 봤으면(적게라도)·홍보물·실사 아님 → '시안 바탕' 폴더에 있어도 바탕으로 안 씀.
 *  사람이 단 태그 '글자없음'만 그 판정보다 먼저(사람이 보고 고른 것) */
const visionSawText = (v: unknown) => visionOk(v) && (v.text !== 'none' || v.promo || v.kind !== 'photo');
export const backdropOk = (r: { title?: string; file_name?: string | null; folder: string; tags?: string[] | null; vision?: unknown; source?: string | null }) => !markedText(r.tags) && !markedSkip(r.tags)
  && (markedNoText(r.tags) || ((r.folder ?? '').startsWith('마케팅/시안 바탕') && !visionSawText(r.vision)) || (visionOk(r.vision) && visionBackdrop(r.vision) && !textGraphic({ title: r.title ?? '', file_name: r.file_name, folder: r.folder, tags: r.tags, vision: r.vision, source: r.source })));
/** 쓸 사진 고르기: 글자 든 그래픽은 빼고 · 같은 브랜드(제목·폴더·태그·설명에 이름) +6 · 실사(현장·사진) +2 · 제목(주제) 낱말 +2씩(6까지)·본문 낱말 +1씩(4까지) · 누운 사람·뒷모습·어두운 사진은 바탕에서 뺌(171차) · 다른 브랜드 이름 −10 · 최근 30일 다른 게시에 쓴 사진 −4 · exclude = 이 글에 이미 써 본 사진 */
async function pickPhoto(c: Content, brand: string, others: string[], text: string, exclude: Set<string> = new Set(), mode: 'cover' | 'body' = 'cover') {
  return (await rankPhotos(c, brand, others, text, exclude, mode))[0] ?? null;
}
type PoolRow = { id: string; title: string; file_name: string; description: string | null; folder: string; tags: string[]; vision: unknown; space: string; source: string | null; hash?: string | null;
  /** 288차: 영상 장면 사진의 원본 영상 이름·폴더·태그(장면 사진은 폴더가 '마케팅/영상 장면'이라 브랜드 폴더를 원본에서 봄) */ parent?: string | null;
  /** 12/03: 다른 업체 이름 지우기 전(pv 1) 보정본 — 원본의 지금 AI 설명(원본을 다시 읽어 다른 업체 이름이 나오면 이 보정본도 보정 대기) */ origVision?: unknown;
  /** #223: 사람이 광고에 쓰라고 고른 사진(태그 '광고사용' · 대표 [쓸 만함] · 고른 영상의 장면 · 고른 사진의 보정본 · 실사 참고 생성 사진) */ approved?: boolean;
  /** #223 B '한 영상에서 1장만': 같은 출처 묶음 — 영상 장면은 원본 영상 id, 보정본은 원본의(원본이 장면이면 그 영상), 그 밖은 자기 id */ grp?: string | null;
  /** #229 자료 범위(company·team) — 부서·팀 현장 사진은 '현장 참고'로만 읽음(lookPool) */ scope?: string };
/**
 * 288차 #814-2(대표 10/31 "브랜드 사진 폴더 밖 사진은 못 쓰게 · 워크인은 앱 화면 녹화·캡처만"): 브랜드 키트 '시안 사진'(video.photoSource)
 * · brand(기본) = 브랜드가 둘 이상인 회사는 이 브랜드 이름(다른 표기 포함)이 폴더·파일 이름·태그·설명·AI 설명(영상 장면은 원본 영상)에 든 사진만 — 이름 없는 사진·다른 브랜드 사진은 안 씀
 * · screen = 실사는 안 씀 — 표지·카드 장은 브랜드 색·휴대폰/노트북 틀, 블로그 본문은 이 브랜드 앱 화면 캡처(자료실 '영상 화면 캡처'·AI 가 화면으로 본 사진)
 * · any = 예전처럼 이름 없는 사진도 씀(다른 브랜드 이름이 든 사진은 그래도 크게 뒤로)
 */
export type PhotoSource = 'brand' | 'screen' | 'scenes' | 'any';
export const PHOTO_SOURCES: PhotoSource[] = ['brand', 'screen', 'scenes', 'any'];
/** 293차 #834(대표 10/31 '하이링크는 플랫폼인데 왜 현장사진이 — 들어가더라도 입장하는 장면이나 컴퓨터로 업무보는 장면 정도'): 'scenes' = 앱 화면 캡처 + 이 장면의 실사만
 *  — AI 사진 설명(한 줄·장면·태그·읽힌 글자)이 출입·입장·얼굴 인식 단말 또는 컴퓨터·휴대폰·태블릿으로 업무·앱을 쓰는 장면일 때 */
const ALLOWED_SCENE = /(출입|입장|들어가|들어서|게이트|출입문|개찰|얼굴\s*인식|안면\s*인식|키오스크|단말기|태블릿|컴퓨터|노트북|모니터|데스크톱|휴대폰|스마트폰|핸드폰|앱\s*화면|키보드|타이핑|업무를\s*보)/;
export const sceneOk = (r: { vision?: unknown }) => visionOk(r.vision) && ALLOWED_SCENE.test(visionText(r.vision));
/** ours = 이 회사 모든 브랜드 이름·다른 표기(사진 속 '우리' 표기) · hide = 12/03 브랜드 키트 '사진 속 다른 업체 이름·로고 안 보이게' */
export type PhotoRule = { own: string[]; src: PhotoSource; strict: boolean; ours?: string[]; hide?: boolean; use?: PhotoUse; /** 12/03 #168 키트 보정 모델·2단계 */ model?: string; twoStep?: boolean;
  /** #223 C(데스크톱 12/04 '광고에 쓸 사진은 사람이 고른 것만이 기본값'): approved = 사람이 고른 사진만(기본) · auto = 예전처럼 자료실 전체에서 AI 가 고름(브랜드 키트에서 고름) */ pick?: PhotoPick };
export type PhotoPick = 'approved' | 'auto';
/** 기본값 — 운영은 'approved'. 시험 서버만 MKT_PHOTO_PICK=auto(예전 사진 시험들이 그대로 돌게) */
export const defaultPick = (): PhotoPick => (process.env.MKT_PHOTO_PICK === 'auto' ? 'auto' : 'approved');
/** 12/03 #161 ③ 브랜드 키트 '시안 사진 쓰는 방식' — original = 원본도 씀(기본) · retouch = 원본 안 씀(강하게 보정) · new = 원본 안 씀(광고 사진으로 새로 → 강하게 보정) */
export type PhotoUse = 'original' | 'retouch' | 'new';
/** 12/03: 보정 대기 까닭 — face = 직원 얼굴(사람 바꾸기) · raw = 키트가 원본을 안 씀(새로 만들기·강하게 보정) · 없음 = 다른 업체 이름 */
export type HoldWhy = 'face' | 'raw';
/** #235 빈 칸 까닭 — gen = 글과 맞는 실사가 없어 생성 사진 자리(회사 설정 '사진 생성'을 켰을 때만) · capture = 글에 나온 기능의 앱·웹 화면 캡처가 자료실에 없음(생성하지 않음) */
export type NeedKind = 'gen' | 'capture';
export async function photoRule(tenant: string, brandId: string | null | undefined): Promise<PhotoRule> {
  if (!brandId) return { own: [], src: 'any', strict: false, pick: defaultPick() };
  const rows = await db()<{ id: string; name: string; facts: unknown; feed: unknown; video: any }[]>`select id, name, facts, feed, video from mkt_brands where tenant = ${tenant}`;
  const me = rows.find((r) => r.id === brandId);
  const src: PhotoSource = PHOTO_SOURCES.includes(me?.video?.photoSource) ? me!.video.photoSource : 'brand';
  const own = me ? brandAliases(me, { site: false }) : [];
  const ours = [...new Set(rows.flatMap((r) => brandAliases(r, { site: false })))];
  const fd = me?.feed as { hideBrands?: boolean; photoUse?: PhotoUse; retouchModel?: string; retouchTwoStep?: boolean; photoPick?: PhotoPick } | null;
  return { own, src, strict: rows.length >= 2 && src !== 'any' && own.length > 0, ours, hide: !!fd?.hideBrands, use: fd?.photoUse === 'new' || fd?.photoUse === 'retouch' ? fd.photoUse : 'original',
    pick: fd?.photoPick === 'auto' || fd?.photoPick === 'approved' ? fd.photoPick : defaultPick(),
    ...(fd?.retouchModel ? { model: fd.retouchModel } : {}), ...(fd?.retouchTwoStep ? { twoStep: true } : {}) };
}
/** 앱 화면 캡처 — 자료실 '영상 화면 캡처' 폴더(하위·상위 폴더 이름 포함) 또는 AI 가 화면 캡처로 본 사진 */
export const isCapture = (r: { folder?: string | null; vision?: unknown }) => /(^|\/)영상 화면 캡처(\/|$)/.test(r.folder ?? '') || (visionOk(r.vision) && r.vision.kind === 'screen');
/** 사진 쪽 글(이름·폴더·태그·설명·AI 설명·원본 영상)에 이름이 있는지 */
export const photoText = (r: { title: string; folder: string; tags?: string[] | null; description?: string | null; vision?: unknown; parent?: string | null }) =>
  `${r.title} ${r.folder} ${(r.tags ?? []).join(' ')} ${r.description ?? ''} ${visionText(r.vision)} ${r.parent ?? ''}`;
export const photoHas = (r: Parameters<typeof photoText>[0], name: string) => !!name && photoText(r).toLowerCase().includes(name.toLowerCase());
/** 323차: 시설 오판정에 쓰는 '강한' 글 — 이름·태그·한 줄 설명·폴더·원본 영상 이름(장면 설명은 뺌) */
export const photoStrongText = (r: Parameters<typeof photoText>[0]) => `${r.title} ${(r.tags ?? []).join(' ')} ${visionOk(r.vision) ? r.vision.caption : ''} ${r.folder} ${r.parent ?? ''}`;
/** 320차(로컬 11/01 ④: 하이링크 쇼츠 장면 1~4가 '카카오톡 이미지, 내용 확인 불가'로 설명된 파일): 무엇이 찍혔는지 모르는 사진 — 설명이 '내용 확인 불가·확인 필요'이거나,
 *  AI 설명 없이 자료실 설명이 파일 이름뿐인 사진. 사람이 바탕으로 고른 사진('시안 바탕' 폴더·'글자없음' 태그)은 그대로 씀 */
const UNKNOWN_RE = /내용\s*(을\s*)?(확인|파악|식별|판독)\s*(이\s*)?(불가|불능|어렵|어려|안\s*됨|할 수 없)|확인\s*필요|확인필요|식별\s*불가|판독\s*불가|알 수 없는 (이미지|사진|파일|장면)|무엇(이|인지)\s*(찍혔는지|보이는지)?\s*알 수 없|이미지(를)?\s*(불러올|볼|열)\s*수\s*없/;
const FILE_NAME_RE = /^(kakaotalk|img|image|photo|dsc|pxl|screenshot|스크린샷|카카오톡)[_\-\s]?[\w\-.]*$|\.(jpe?g|png|webp|heic|gif)$/i;
/** 12/01 데스크톱(바디랩 비포·애프터·교정 전후): 회원 신체 사진은 자동 시안·영상·참고 사진에 안 씀 — 이름·폴더·태그·설명·AI 설명에 이런 말이 있으면 */
export const BODY_PHOTO = /비포|애프터|\bbefore\b|\bafter\b|교정\s*(전|후)|체형\s*(변화|교정|비교)|전\s*[·/]?\s*후\s*(사진|비교)|바디\s*프로필|인바디/i;
export const bodyPhoto = (r: { title: string; folder?: string | null; tags?: string[] | null; description?: string | null; vision?: unknown }) =>
  BODY_PHOTO.test(`${r.title} ${r.folder ?? ''} ${(r.tags ?? []).join(' ')} ${r.description ?? ''} ${visionOk(r.vision) ? `${r.vision.caption} ${r.vision.scene}` : ''}`);
export const contentUnknown = (r: { title: string; file_name?: string | null; folder: string; tags?: string[] | null; description?: string | null; vision?: unknown }) => {
  if (markedNoText(r.tags) || (r.folder ?? '').startsWith('마케팅/시안 바탕')) return false;
  const v = visionOk(r.vision) ? r.vision : null;
  if (UNKNOWN_RE.test(`${r.description ?? ''} ${v ? `${v.caption} ${v.scene}` : ''}`)) return true;
  if (v) return false;
  const d = (r.description ?? '').trim();
  return !!d && (d === r.title || d === r.file_name || FILE_NAME_RE.test(d));
};
/** #223 C: 사람이 고른 사진(library_files 를 별칭 없이 읽는 쿼리 안에서) — 태그 '광고사용'·대표 [쓸 만함] · 영상 장면은 그 장면이나 원본 영상을 고른 것 ·
 *  보정본은 원본을 고른 것(원본이 장면이면 그 영상) · 실사 참고 생성 사진(그 글을 위해 만든 사진 — photo_gen 을 켠 회사만 생김) */
// #235(대표 12/05 저녁 '현장사진은 허용합니다 — 검수 때 시안에서 보고 문제 있으면 얘기'): 자료실 '광고참고' 표시 사진도 시안에 그대로 씀(예전엔 생성 참고로만)
const AD_TAGS = ['광고사용', '광고사용가능', '광고참고'];
const adTagged = (sql: ReturnType<typeof db>, alias: string) => sql`exists (select 1 from unnest(coalesce(${sql(alias)}.tags, '{}')) at where replace(at, ' ', '') = any(${AD_TAGS}::text[]))`;
const approvedSql = (sql: ReturnType<typeof db>) => sql`(coalesce(library_files.meta->'ownerVerdict'->>'ok', '') = 'true' or ${adTagged(sql, 'library_files')} or coalesce(library_files.source, '') = 'ai_ref'
  or (library_files.source = 'video_frame' and exists (select 1 from library_files apv where apv.id::text = library_files.meta->'video'->>'id' and apv.tenant = library_files.tenant and ${adTagged(sql, 'apv')}))
  or (library_files.source = 'ai_retouch' and exists (select 1 from library_files aov where aov.id::text = library_files.meta->'retouch'->>'from' and aov.tenant = library_files.tenant
    and (${adTagged(sql, 'aov')} or coalesce(aov.meta->'ownerVerdict'->>'ok', '') = 'true'
      or (aov.source = 'video_frame' and exists (select 1 from library_files apv2 where apv2.id::text = aov.meta->'video'->>'id' and apv2.tenant = aov.tenant and ${adTagged(sql, 'apv2')}))))))`;
/** #223 B: 같은 출처 묶음 — 영상 장면 = 원본 영상 · 보정본 = 원본(원본이 장면이면 그 영상) · 그 밖 = 없음(제 id) */
const grpSql = (sql: ReturnType<typeof db>) => sql`case when library_files.source = 'video_frame' then library_files.meta->'video'->>'id'
        when library_files.source = 'ai_retouch' then coalesce((select coalesce(ov.meta->'video'->>'id', ov.id::text) from library_files ov where ov.id::text = library_files.meta->'retouch'->>'from' and ov.tenant = library_files.tenant), library_files.meta->'retouch'->>'from') end`;
/** 188차: 사진 후보(자료실 전체 — mktPhotos.poolCond, 마케팅 공간 먼저·최근 순 400장) + 최근 30일 다른 글에 쓴 사진(표지·4분할·장 사진·붙은 미디어) — 한 글을 그리는 동안 한 번만 읽음 */
/** gen = 회사 설정 '사진이 모자라면 실사 참고로 생성'(282차 #818 ② — 켠 회사만 관련 없는 사진 대신 빈 칸 → 생성) */
export type Pool = { rows: PoolRow[]; used: Set<string>; gen?: boolean; rule?: PhotoRule; allowUsed?: boolean; faceSwap?: boolean }; // faceSwap = 12/03 '사진에 사람 허용' + 보정 가능 회사: 직원 얼굴 원본은 면 배치에서 보정 대기(사람 바꾸기) // allowUsed = 참고 사진처럼 쓴 사진도 되는 경우(대표 11/30 G)
/** #229 o.refs = 현장 참고 후보로 읽음 — 회사 공통 + 부서·팀 자료(격리·보관 팀 빼고 · 기밀 빼고). 시안에 그대로 쓰는 후보(photoPool)는 지금처럼 회사 공통만 */
async function loadPool(c: Pick<Content, 'tenant' | 'id' | 'brand_id'>, o: { refs?: boolean } = {}): Promise<Pool> {
  const sql = db(); const { poolCond } = await import('./mktPhotos');
  const rule = await photoRule(c.tenant, c.brand_id); const noRaw = !!rule.use && rule.use !== 'original'; // 12/03 #161 ③: 원본을 안 쓰는 키트 — 검사 통과 보정본이 있는 원본은 풀에서 빼고 보정본으로
  const rows = await sql<PoolRow[]>`select id, coalesce(nullif(title, ''), file_name) as title, file_name, description, folder, tags, vision, space, source, content_hash as hash,
      nullif(concat_ws(' ', case when source = 'video_frame' then (select concat_ws(' ', coalesce(nullif(pv.title, ''), pv.file_name), pv.folder, array_to_string(pv.tags, ' ')) from library_files pv where pv.id::text = library_files.meta->'video'->>'id' and pv.tenant = library_files.tenant) end,
        case when scope = 'team' then (select st.name from teams st where st.id = library_files.team_id) end), '') as parent,
      case when source = 'ai_retouch' and coalesce(meta->'retouch'->>'pv', '1') = '1' then (select ov.vision from library_files ov where ov.id::text = library_files.meta->'retouch'->>'from' and ov.tenant = library_files.tenant) end as "origVision",
      ${approvedSql(sql)} as approved, ${grpSql(sql)} as grp, scope
    from library_files where ${poolCond(sql, c.tenant, { team: true })}
      -- #235: 시안 후보(photoPool)는 회사 공통 + 부서·팀 자료 중 관리자가 '광고참고'로 표시한 사진(팀 이름도 브랜드 맞추기에) · 현장 참고 후보(refs)는 부서·팀 자료 모두
      and (${!!o.refs} or coalesce(library_files.scope, 'company') <> 'team' or exists (select 1 from unnest(coalesce(library_files.tags, '{}')) lt where replace(lt, ' ', '') = '광고참고'))
      and not coalesce(meta ? 'closeupBrand', false) -- 12/03 16:40 데스크톱 4): 제조사 글자가 가운데 큰 접사는 후보에서 뺌(넓은 장면 우선) — 사진 판정을 바꾸면 되돌림
      and coalesce(meta->'retouch'->>'step', '') <> 'erase' -- 12/03 #168: 2단계 보정의 ① 지우기(중간 결과)는 시안에 안 씀
      and (coalesce(meta->'ownerVerdict'->>'ok', '') = 'true' or not (coalesce(source, '') = 'ai_retouch' and meta->'retouch'->>'check' = 'fail'))
      and not ((vision->>'faces' = 'true' or ${noRaw}) and exists (select 1 from library_files rr where rr.tenant = library_files.tenant and rr.source = 'ai_retouch' and rr.meta->'retouch'->>'from' = library_files.id::text
        and rr.deleted_at is null and rr.upload_status = 'ready' and (coalesce(rr.meta->'retouch'->>'check', '') <> 'fail' or coalesce(rr.meta->'ownerVerdict'->>'ok', '') = 'true')
        and coalesce(rr.meta->'ownerVerdict'->>'ok', '') <> 'false' and coalesce(rr.vision->>'faces', '') <> 'true'))
    order by ${rule.pick === 'approved' ? sql`approved desc,` : sql``} (space = 'marketing') desc, created_at desc limit 400`; // #223: 사람이 고른 사진만 쓰는 브랜드는 고른 사진이 400장 상한에 잘리지 않게 먼저 // 12/03 대표(사람 바꾸기): 검사에서 걸린 보정본은 안 씀 · 직원 얼굴이 보이는 원본은 얼굴을 바꾸거나 지운 보정본이 있으면 그 보정본으로(원본 대신)
  const used = new Set((await sql<{ id: string }[]>`select distinct u.x as id from mkt_contents k join mkt_versions v on v.content_id = k.id and v.version = k.current_version
    cross join lateral unnest(coalesce(v.media_ids::text[], '{}') || array[k.quality->'visual'->>'photoId']
      || array(select jsonb_array_elements_text(case when jsonb_typeof(k.quality->'visual'->'photoIds') = 'array' then k.quality->'visual'->'photoIds' else '[]'::jsonb end))
      || array(select pg->>'photoId' from jsonb_array_elements(case when jsonb_typeof(k.quality->'pages') = 'array' then k.quality->'pages' else '[]'::jsonb end) pg)) as u(x)
    where k.tenant = ${c.tenant} and k.id <> ${c.id} and k.status <> 'canceled' and u.x is not null`).map((r) => r.id)); // 대표 11/30 G: 한 번 시안·게시에 쓴 실사는 다시 안 씀(예전 30일 안 −4점) — 휴지통·보관 글은 셈에서 뺌
  const [st] = await sql<{ photo_gen: boolean | null; auto_pause: boolean | null; allow_generated_people: boolean | null }[]>`select photo_gen, auto_pause, allow_generated_people from mkt_settings where tenant = ${c.tenant}`.catch(() => []);
  const A = await import('./mktAuto');
  return { rows, used, gen: (await import('./mktManual')).genAllowed(st), rule, faceSwap: !!st?.allow_generated_people && c.tenant === A.INTERNAL_TENANT };
}
export type VisualContent = Content;
/** #235 회사 설정 '사진이 모자라면 생성'이 켜져 있는지(생성 사진 자리를 만들지) — 기본 끔 */
async function genOn(tenant: string) {
  const [st] = await db()<{ photo_gen: boolean | null; auto_pause: boolean | null }[]>`select photo_gen, auto_pause from mkt_settings where tenant = ${tenant}`.catch(() => []);
  return (await import('./mktManual')).genAllowed(st);
}
/** 189차 실사 참고 생성의 참고 사진 후보 — 같은 브랜드 실사, 글과 맞는 순.
 *  #225(데스크톱 12/05 'c1d60e88 채우기가 「참고할 실사가 없습니다」 — 하이링크 폴더에 얼굴 없는 실사가 있는데'): 시안 바탕 규칙(키트 장면 규칙·원본 안 씀·사람이 고른 사진만·글자 없는 바탕)을
 *  거치지 않음 — 참고 사진은 시안에 그대로 나가지 않고 새 사진의 재료라서. 같은 브랜드(이름·폴더) + 얼굴 안 보임 + 홍보물·그래픽·화면 캡처 아님 + 실사 + 화질 괜찮음·흐리지 않음 +
 *  다른 업체 이름 안 보임 + 작업 기록·테이프 안내문 아님(사람이 고른 사진은 됨)이면 후보. 순서 = 글의 시설·낱말이 맞는 사진 → 사람이 고른 사진 → 사람 없는 사진 → 큰 원본 →
 *  참고로 덜 쓴 사진(같은 사진을 계속 참고하지 않게). 브랜드가 하나뿐인 회사(엄격 아님)는 이름이 없는 사진도 됨 · 다른 브랜드 이름이 든 사진은 안 씀 */
/** #227(데스크톱 12/05 '얼굴 출입 피드 표지·2장이 카페 키오스크 장면 — 참고 실사가 카페 폴더'): fit = 빈 칸 생성의 참고 사진 — 글(장 제목·요지 + 글 제목)과 맞는 사진만.
 *  글에 없는 다른 시설(카페·주차장 …)·다른 수업·다른 장면(출입·상담·청소)이 이름·폴더·태그·한 줄 설명에 있으면 빼고(예전엔 −4점),
 *  글의 시설·장면이 맞거나 글 낱말이 사진 설명에 하나라도 있어야 후보 — 없으면 빈 목록(글 내용으로만 생성) */
/** #263(데스크톱 12/09 모델 비교 — '밤 11시 상담·등록' 글에 운동실 실사·아이가 있는 실사가 참고로): strict = 편집·비교 생성의 참고 실사 — fit 에 더해
 *  글에 장면(출입·상담·청소)이 있으면 사진에도 그 장면이 있어야(시설만 맞으면 안 됨), 장면이 없고 시설이 있으면 시설이 맞아야, 사람(특히 아이)이 보이는 사진은 안 씀 */
export const CHILD_RE = /아이(?!디|콘|템|패드|폰|스|언)|어린이|아동|유아|키즈|초등학생|\b(child|children|kids?|toddlers?|baby|babies|boys?|girls?)\b/i;
export async function refPhotos(c: Content, text: string, pool?: Pool, o: { fit?: boolean; strict?: boolean } = {}): Promise<{ id: string; title: string; caption: string }[]> {
  const [b] = c.brand_id ? await db()<{ name: string }[]>`select name from mkt_brands where id = ${c.brand_id}` : [];
  const brand = (b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  const others = otherBrandNames(await otherBrands(c.tenant, c.brand_id, { site: false })).filter((n) => n !== brand);
  const p = pool ?? (await loadPool(c));
  const { blurryPhoto, smallPhoto, otherBrandsShown, photoWarn } = await import('./mktPhotos');
  const F = await import('./mktFacility');
  const own = p.rule?.own.length ? p.rule.own : brand ? [brand] : [];
  const ours = p.rule?.ours ?? own;
  const fac = F.facilitiesIn(c.title.replace(/^\s*\[시험\]\s*/, '')); const facAll = F.facilitiesIn(`${c.title} ${text}`);
  const cls = F.classesIn(`${c.title} ${text}`); const scn = F.scenesIn(text);
  const brandWords = words([brand, ...others].join(' '));
  const want = new Set([...words(text)].filter((w) => !brandWords.has(w) && !GENERIC_WORDS.has(w)));
  const uses = new Map((await db()<{ ref: string; n: number }[]>`select meta->'gen'->>'ref' as ref, count(*)::int as n from library_files
    where tenant = ${c.tenant} and source = 'ai_ref' and deleted_at is null and meta->'gen'->>'ref' is not null group by 1`.catch(() => [])).map((r) => [r.ref, r.n]));
  const out: { id: string; title: string; caption: string; score: number; k: number }[] = [];
  for (const [k, r] of p.rows.entries()) {
    if (r.source === 'ai_ref' || r.source === 'ai' || isCapture(r) || markedSkip(r.tags) || contentUnknown(r) || bodyPhoto(r) || !visionOk(r.vision) || refUnfit(r)) continue; // #281 ⓐ 자막 든 영상 장면·'확인필요'는 생성 참고·편집 원본으로 안 씀
    const v = r.vision as { kind?: string; faces?: boolean; promo?: boolean; quality?: string; people?: number; caption?: string };
    if (v.kind !== 'photo' || v.faces || v.promo || v.quality === 'poor' || blurryPhoto(r.vision)) continue;
    const mine = own.some((n) => photoHas(r, n));
    if (!mine && (p.rule?.strict || others.some((o) => photoHas(r, o)))) continue;
    if (otherBrandsShown(r.vision, ours).length) continue;
    const warn = photoWarn(r, ours);
    if (warn === 'screen' || (warn && !r.approved)) continue;
    let score = mine ? 4 : 0;
    if (r.approved) score += 3;
    if (fac.length) score += F.facilityMatch(photoText(r), fac) ? 4 : -2;
    const foreign = F.facilityForeign(photoStrongText(r), facAll);
    if (foreign) score -= 4;
    let hit = 0; for (const w of words(`${r.title} ${r.description ?? ''} ${(r.tags ?? []).join(' ')} ${visionText(r.vision)}`)) if (want.has(w)) hit++;
    score += Math.min(6, hit * 2);
    if (o.fit || o.strict) {
      const human = `${r.title} ${r.folder} ${(r.tags ?? []).join(' ')}`;
      if (foreign || F.groupForeign(F.CLASSES, photoStrongText(r), cls) || F.groupForeign(F.SCENES, human, scn)) continue;
      const sceneHit = scn.some((f) => f.re.test(photoText(r)));
      const folderHit = [...words(r.folder ?? '')].some((w) => w !== '마케팅' && want.has(w)); // 자료실 맨 위 '마케팅' 폴더 이름은 셈에서 뺌
      if (!hit && !folderHit && !sceneHit && !(facAll.length && F.facilityMatch(photoText(r), facAll))) continue;
      if (sceneHit) score += 4;
      if (o.strict) {
        if ((v.people ?? 0) > 0 || CHILD_RE.test(`${v.caption ?? ''} ${(v as { scene?: string }).scene ?? ''} ${human}`)) continue;
        if (scn.length ? !sceneHit : facAll.length && !F.facilityMatch(photoText(r), facAll)) continue;
      }
    }
    if ((v.people ?? 0) > 0) score -= 2;
    if (smallPhoto(r.vision)) score -= 2;
    if (r.source === 'video_frame') score -= 1;
    score -= Math.min(3, uses.get(r.id) ?? 0);
    out.push({ id: r.id, title: r.title, caption: String(v.caption ?? ''), score, k });
  }
  return out.sort((a, b) => b.score - a.score || a.k - b.k).map(({ id, title, caption }) => ({ id, title, caption }));
}
export const photoPool = (c: Pick<Content, 'tenant' | 'id' | 'brand_id'>) => loadPool(c);
/** #229 현장 참고 후보(회사 공통 + 부서·팀 현장 사진) — lookRefs 에 넘김 */
export const lookPool = (c: Pick<Content, 'tenant' | 'id' | 'brand_id'>) => loadPool(c, { refs: true });
/** #281(데스크톱 12/10 ed03ae42 ⓐ: 자막 든 영상 장면을 참고로 넘겨 생성 사진에 자막 상자가 그대로 따라 그려짐 — 13크레딧·붙은 사진 0장): 생성 참고 사진에서 뺌
 *  · 태그 '확인필요'(사람이 아직 안 본 사진) · 영상 장면(영상에서 뽑은 장면·'영상 장면' 폴더)인데 글자가 보이거나(자막·화면 글) 설명에 자막이 있는 것 */
const SUBTITLE_RE = /자막|subtitle/i;
export const refUnfit = (r: { source?: string | null; folder?: string | null; tags?: string[] | null; vision?: unknown }) => {
  if ((r.tags ?? []).some((t) => String(t).replace(/\s+/g, '') === '확인필요')) return true;
  const v = visionOk(r.vision) ? r.vision : null;
  const frame = r.source === 'video_frame' || /(^|\/)영상\s*장면/.test(r.folder ?? '');
  return frame && (!v || v.text !== 'none' || SUBTITLE_RE.test(`${v.caption} ${v.scene} ${v.seen ?? ''} ${v.tags.join(' ')}`));
};
export type LookRef = { id: string; title: string; caption: string; scene: string; team: boolean; faces: import('./mktPhotos').FaceBox[] };
/** 광고 참고에 써도 된다고 관리자가 표시한 사진(태그) — 시안에 그대로 쓰는 '광고사용'과 따로 */
export const LOOK_TAG = '광고참고';
/**
 * #229(데스크톱 12/05 ①③ — 로컬 글만 시험: 헬스장은 됨, 골프 로비 보통, 골프 타석은 실패 → 사진 자체를 참고로): 맞는 같은 브랜드 실사가 없어 글 내용으로 새로 그리는 칸에
 * '이런 곳이다'를 보여 줄 현장 사진. 글의 시설 종류(헬스장·골프연습장·독서실·로비 …)와 같은 사진만 — 이름·폴더·태그·AI 한 줄 설명·장면 설명에서.
 * 회사 공통 + 부서·팀 현장 사진(운영/시설·이용 현황 등). 생성 사진의 재료로만 쓰고 시안에 그대로 나가지 않음.
 * 얼굴이 보이는 사진은 얼굴 자리를 아는 것만(넘기기 전에 모자이크) · 화면 캡처·홍보물·흐린 사진·다른 업체 이름·작업 기록 안내문은 뺌.
 * 순서 = 관리자 '광고참고' 표시 → 사람이 고른 사진 → 같은 브랜드 → 사람 없음 → 큰 원본 → 참고로 덜 쓴 사진
 */
/** #263 o.scenes = 글의 장면(출입·상담·청소) — 있으면 사진에도 그 장면이 있어야 · o.noPeople = 사람(특히 아이)이 보이는 사진은 안 씀(편집·비교 생성) */
export async function lookRefs(c: Pick<Content, 'tenant' | 'id' | 'brand_id'>, look: { key: string; re: RegExp }, pool?: Pool, o: { scenes?: { re: RegExp }[]; noPeople?: boolean } = {}): Promise<LookRef[]> {
  const [b] = c.brand_id ? await db()<{ name: string }[]>`select name from mkt_brands where id = ${c.brand_id}` : [];
  const brand = (b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  const others = otherBrandNames(await otherBrands(c.tenant, c.brand_id, { site: false })).filter((n) => n !== brand);
  const p = pool ?? (await lookPool(c));
  const { blurryPhoto, smallPhoto, otherBrandsShown, photoWarn, facesToHide, groupShown } = await import('./mktPhotos');
  const own = p.rule?.own.length ? p.rule.own : brand ? [brand] : [];
  const ours = p.rule?.ours ?? own;
  const uses = new Map((await db()<{ id: string; n: number }[]>`select meta->'gen'->>'look' as id, count(*)::int as n from library_files
    where tenant = ${c.tenant} and source = 'ai_ref' and deleted_at is null and meta->'gen'->>'look' is not null group by 1`.catch(() => [])).map((r) => [r.id, r.n]));
  const out: (LookRef & { score: number; k: number })[] = [];
  for (const [k, r] of p.rows.entries()) {
    if (r.source === 'ai_ref' || r.source === 'ai' || isCapture(r) || markedSkip(r.tags) || contentUnknown(r) || bodyPhoto(r) || !visionOk(r.vision) || refUnfit(r)) continue;
    const v = r.vision as { kind?: string; faces?: boolean; promo?: boolean; quality?: string; people?: number; caption?: string; scene?: string };
    if (v.kind !== 'photo' || v.promo || v.quality === 'poor' || blurryPhoto(r.vision)) continue;
    const mine = own.some((n) => photoHas(r, n));
    if (!mine && others.some((o) => photoHas(r, o))) continue; // 다른 브랜드 현장 사진은 안 씀(이름 없는 부서·팀 사진은 됨)
    if (otherBrandsShown(r.vision, ours).length) continue;
    const warn = photoWarn(r, ours);
    if (warn === 'screen' || (warn && !r.approved)) continue;
    const lt = `${r.title} ${r.folder} ${(r.tags ?? []).join(' ')} ${r.description ?? ''} ${v.caption ?? ''} ${v.scene ?? ''}`;
    if (!look.re.test(lt)) continue;
    if (o.scenes?.length && !o.scenes.some((f) => f.re.test(lt))) continue;
    if (o.noPeople && ((v.people ?? 0) > 0 || v.faces || CHILD_RE.test(`${v.caption ?? ''} ${v.scene ?? ''}`))) continue;
    const faces = v.faces ? facesToHide(r.vision) : [];
    if (v.faces && !faces.length) continue; // 얼굴이 보이는데 자리를 모르면 가릴 수 없어 안 보냄
    let score = 0;
    if ((r.tags ?? []).some((t) => String(t).replace(/\s+/g, '') === LOOK_TAG)) score += 4; // #230: '광고 참고'처럼 띄어 써도 같음
    if (r.approved) score += 3;
    if (mine) score += 2;
    if (!(v.people ?? 0)) score += 2;
    if (faces.length) score -= 3; else if (groupShown({ people: v.people, caption: v.caption, scene: v.scene, tags: r.tags })) score -= 1;
    if (smallPhoto(r.vision)) score -= 2;
    if (r.space === 'marketing') score += 1;
    if (r.source === 'video_frame') score -= 1;
    score -= Math.min(3, uses.get(r.id) ?? 0);
    out.push({ id: r.id, title: r.title, caption: String(v.caption ?? ''), scene: String(v.scene ?? ''), team: r.scope === 'team', faces, score, k });
  }
  return out.sort((a, b) => b.score - a.score || a.k - b.k).map(({ score: _s, k: _k, ...x }) => x);
}
/**
 * 대표 11/30 C·G: 브랜드별 실사 재고 — usable = 이 브랜드 이름이 든(브랜드 하나뿐이면 이름 없는 사진도) 무엇이 찍혔는지 알고 흔들리지 않은 실사,
 * unused = 그중 아직 어느 시안·게시에도 안 쓴 것(쓴 사진은 다시 안 씀). 화면 숫자는 대략(장마다 시설·장면 규칙은 글에 따라 더 거름)
 */
export async function photoStock(tenant: string, brandId: string | null): Promise<{ usable: number; unused: number }> {
  const [b] = brandId ? await db()<{ name: string }[]>`select name from mkt_brands where id = ${brandId} and tenant = ${tenant}` : [];
  const brand = (b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  const p = await loadPool({ tenant, id: '00000000-0000-0000-0000-000000000000', brand_id: brandId });
  const own = p.rule?.own.length ? p.rule.own : brand ? [brand] : [];
  const others = otherBrandNames(await otherBrands(tenant, brandId, { site: false })).filter((n) => n !== brand);
  const { blurryPhoto } = await import('./mktPhotos');
  const ok = p.rows.filter((r) => (p.rule?.strict ? own.some((n) => photoHas(r, n)) : !others.some((o) => photoHas(r, o)) || own.some((n) => photoHas(r, n)))
    && r.source !== 'ai_ref' && !contentUnknown(r) && !bodyPhoto(r) && !blurryPhoto(r.vision) && (backdropOk(r) || bodyOk(r)));
  return { usable: ok.length, unused: ok.filter((r) => !p.used.has(r.id)).length };
}
export { PICK_WHY, pickSummary, pickWhyText, type PickWhy, type PickSum } from './mktPickWhy';
import { pickSummary, pickWhyText, type PickWhy, type PickSum } from './mktPickWhy';
/** 바탕(표지) 규칙에 걸린 까닭 */
const backdropWhy = (r: PoolRow): PickWhy => {
  if (markedSkip(r.tags)) return 'skip';
  if (markedText(r.tags)) return 'text';
  if (!visionOk(r.vision)) return 'unknown';
  const v = r.vision as { kind?: string; promo?: boolean; text?: string; faces?: boolean; quality?: string };
  if (v.kind !== 'photo' || v.promo || textGraphic(r)) return 'graphic';
  if (v.text !== 'none') return 'text';
  if (v.faces) return 'people';
  if (v.quality === 'poor') return 'blurry';
  return 'graphic';
};
/** #224 ②: 사진이 글과 겹치지 않는 사진 칸(면 배치 표지·장) — 사람이 고른 사진은 작은 글자(간판·로고)가 보여도 씀. 글자 많음·홍보물·그래픽·'쓰지 않음'은 그대로 뺌 */
const boxOk = (r: PoolRow) => bodyOk(r) && !markedSkip(r.tags) && (markedNoText(r.tags) || (visionOk(r.vision) && r.vision.kind === 'photo' && !r.vision.promo && r.vision.text !== 'much'));
/** #544 사진 순위(점수 높은 순, 같은 점수면 최근 사진) — 피드 틀의 사진 4분할은 앞의 4장 · pool = 미리 읽은 후보(장마다 다시 읽지 않게) */
/** holds = 12/03 면 배치: 다른 업체 이름이 보여 원본을 못 쓰는 사진도 hold 표시로 돌려줌(보정본으로 그 자리에 넣을 후보) — 기본은 빼고 돌려줌 */
/** o.why = #224 고른 사진마다 못 쓴 까닭(또는 ok)을 적을 곳 · o.box = 사진이 글과 겹치지 않는 사진 칸(면 배치) — 고른 사진은 작은 글자도 씀 */
async function rankPhotos(c: Content, brand: string, others: string[], text: string, exclude: Set<string> = new Set(), mode: 'cover' | 'body' = 'cover', pool?: Pool, facText?: string, holds = false, o: { why?: Map<string, PickWhy>; box?: boolean } = {}) {
  const { outsideOk, blurryPhoto, facesToHide, otherBrandsShown, smallPhoto, sameScene, photoLong, photoWarn, photoAction } = await import('./mktPhotos');
  // 320차(대표 11/01 23:3x — 다짐 「사우나랑 독서실도 맡길 수 있나요?」 표지·4분할이 헬스장·GX룸): 글 제목(표지는 표지 첫 줄까지)에 시설 이름이 있으면 그 시설 사진만
  const { facilitiesIn, facilityMatch, facilityForeign, CLASSES, SCENES, classesIn, scenesIn, groupForeign } = await import('./mktFacility');
  const fac = facilitiesIn(facText ?? c.title.replace(/^\s*\[시험\]\s*/, ''));
  const facAll = facilitiesIn(`${c.title} ${text} ${facText ?? ''}`); // 323차: 글(제목·본문) 어디에든 나온 시설 — 안 나온 시설 사진은 뺌
  const clsAll = classesIn(`${c.title} ${text} ${facText ?? ''}`); const scnAll = scenesIn(`${c.title} ${text} ${facText ?? ''}`); // 329차: 글(장)에 나온 수업·장면
  const { rows, used, gen, rule, faceSwap } = pool ?? (await loadPool(c));
  if (!rows.length) return [];
  const own = rule?.own.length ? rule.own : brand ? [brand] : []; // 288차: 이 브랜드 이름 + 다른 표기(DAGYM 등)
  const approvedOnly = (rule?.pick ?? defaultPick()) === 'approved' && !pool?.allowUsed; // #223 C: 사람이 고른 사진만(참고 사진·틀 미리보기는 예외)
  const drop = (r: PoolRow, k: PickWhy) => { if (o.why && r.approved) o.why.set(r.id, k); }; // #224: 고른 사진을 못 쓴 까닭
  // 171차(로컬 10/26 평가 ⓒ '다짐 스토리 표지 사진이 주제와 안 맞음'): 제목(주제) 낱말은 +2씩 6까지(앞부분이 같으면 — 러닝머신 ↔ 러닝머신으로), 본문 낱말은 +1씩 4까지
  //  → 같은 브랜드 사진끼리는 주제에 맞는 사진이 앞섬. 브랜드 이름 자체는 세지 않음(브랜드 점수와 겹침)
  const brandWords = words([brand, ...others].join(' '));
  const want = new Set([...words(text)].filter((w) => !brandWords.has(w)));
  const wantTitle = [...words(c.title.replace(/^\s*\[시험\]\s*/, ''))].filter((w) => !brandWords.has(w));
  const wantRel = [...want].filter((t) => !GENERIC_WORDS.has(t));
  const titleHit = (w: string) => wantTitle.some((t) => t === w || (t.length >= 2 && w.length >= 2 && (t.startsWith(w) || w.startsWith(t))));
  // #235 ⓒ 사진 AI 설명(한 줄·장면·태그·읽히는 글자)도 브랜드·낱말 맞추기에 — 낱말 점수는 제한(설명이 긴 사진이 브랜드 사진을 앞지르지 않게) · 흐린 사진 −3
  const has = photoHas;
  const mine = (r: (typeof rows)[number]) => own.some((n) => has(r, n));
  const out: { id: string; title: string; score: number; k: number; vision: unknown; description: string | null; hit: number; brand: boolean; scene: boolean; gen: boolean; hash: string | null; hold?: boolean; holdWhy?: HoldWhy; small?: number; twins?: string[]; approved: boolean; grp: string; act: string | null }[] = []; // #223 grp = 같은 영상(출처) 묶음 · act = 일하는 행동(청소·수리·점검) // gen = 189차 실사 참고 생성 사진(source ai_ref) · hit = 180차 제목·본문 낱말이 맞은 수(0 = 글과 관련 없음) · brand = 181차 이 브랜드 이름이 사진에 있음 · scene = 188차 영상 장면 사진
  // 317차(로컬 11/01 315차 확인: 다짐 표지 4분할 중 2칸이 같은 사진): 같은 그림을 두 번 올린 파일(내용 해시 같음)은 한 장으로 — 뺀 사진과 같은 그림도 뺌
  const goneHash = new Set(rows.filter((r) => r.hash && exclude.has(r.id)).map((r) => r.hash as string));
  // #174(데스크톱 12/03): 작은 원본(긴 변 1,600px 미만 — 카카오톡으로 줄여 받은 사진 등)마다 같은 장면의 큰 원본(같은 지문·같은 비율) —
  //  큰 원본이 후보에 있으면 작은 것은 안 씀(아래 끝에서) · 이미 뺐거나 다른 글에 쓴 큰 원본과 같은 장면이면 작은 것도 안 씀(같은 사진을 두 번 쓰지 않음)
  const bigs = rows.filter((r) => photoLong(r.vision) !== null && !smallPhoto(r.vision));
  const twinsOf = (r: PoolRow) => (smallPhoto(r.vision) ? bigs.filter((b) => b.id !== r.id && sameScene(r.vision, b.vision)).map((b) => b.id) : []);
  for (const [k, r] of rows.entries()) {
    if (exclude.has(r.id) || (r.hash && goneHash.has(r.hash))) { drop(r, 'tried'); continue; }
    const twins = twinsOf(r);
    if (twins.some((id) => exclude.has(id) || (used.has(id) && !pool?.allowUsed))) { drop(r, 'dup'); continue; } // #174: 뺐거나 쓴 큰 원본과 같은 장면
    if (used.has(r.id) && !pool?.allowUsed) { drop(r, 'used'); continue; } // 대표 11/30 G: 다른 글(시안·게시)에 쓴 실사는 다시 안 씀 — 모자라면 그 장을 빼고 '사진 모자람'으로 알림
    if (fac.length && !facilityMatch(photoText(r), fac)) { drop(r, 'facility'); continue; } // 320차: 제목의 시설이 아닌 사진은 안 씀(다른 시설 사진으로 채우지 않음)
    if (facilityForeign(photoStrongText(r), facAll)) { drop(r, 'facility'); continue; } // 323차: 글에 없는 다른 시설(카페·주차장·사우나…) 사진은 안 씀
    // 329차(대표 11/02 결정 2 '수업 이름·장면까지 장마다'): 장 글에 없는 다른 수업(요가 장에 스피닝)·다른 장면(상담 장에 청소) 사진은 안 씀 — 수업은 사진 쪽 강한 글, 장면은 이름·태그로만
    if (groupForeign(CLASSES, photoStrongText(r), clsAll)) { drop(r, 'facility'); continue; }
    if (groupForeign(SCENES, `${r.title} ${(r.tags ?? []).join(' ')}`, scnAll)) { drop(r, 'facility'); continue; }
    if (contentUnknown(r)) { drop(r, 'unknown'); continue; } // 320차 ④: 무엇이 찍혔는지 모르는 사진은 안 씀
    if (bodyPhoto(r)) { drop(r, 'body'); continue; } // 12/01: 회원 신체 사진(비포·애프터·교정 전후)은 안 씀
    // #223 F(데스크톱 12/04: 블로그 본문이 러닝머신 청소·노란/검정 테이프·다른 회사 광고 화면): 사람이 [광고에 씀]으로 고르지 않은 작업 기록·테이프·안내문·다른 회사 화면은 안 씀
    const appr = !!r.approved;
    if (!appr && photoWarn(r, rule?.ours ?? own)) continue;
    if (approvedOnly && !appr) continue; // #223 C: 기본은 사람이 고른 사진만(영상 장면도 고른 것만)
    // 바탕 = 고른 사진·AI 가 글자 없는 실사로 본 사진, 블로그 본문 = 글자 든 그래픽·'쓰지 않음'만 빼고 · 288차 '앱 화면 캡처만' 브랜드 = 바탕은 사진 없이, 본문은 화면 캡처만
    // #224 ②: 면 배치 사진 칸(글이 사진 위에 안 얹힘)은 사람이 고른 사진이면 작은 글자(간판·로고)가 보여도 씀
    const coverOk = (x: PoolRow) => backdropOk(x) || (!!o.box && appr && boxOk(x));
    if (rule?.src === 'screen' ? mode === 'cover' || !isCapture(r) || markedSkip(r.tags) : mode === 'cover' ? !coverOk(r) : !bodyOk(r)) {
      if (!(rule?.src === 'scenes' && mode === 'body' && isCapture(r) && !markedSkip(r.tags))) { drop(r, rule?.src === 'screen' ? 'screenOnly' : mode === 'cover' ? backdropWhy(r) : markedSkip(r.tags) ? 'skip' : 'graphic'); continue; } // 293차 앱 화면 + 허용 장면: 화면 캡처는 블로그 본문에
    }
    // 실사는 출입·업무 장면만 — #224 ①(데스크톱 12/05 '하이링크 키트 장면 규칙이 고른 실사를 막음'): 사람이 [광고에 씀]으로 고른 사진은 장면 규칙과 상관없이 씀
    if (rule?.src === 'scenes' && !isCapture(r) && !sceneOk(r) && !appr) continue;
    if (rule?.strict && !mine(r)) { drop(r, others.some((x) => has(r, x)) ? 'otherBrand' : 'brand'); continue; } // 288차: 브랜드가 둘 이상이면 이 브랜드 이름이 든 사진만
    if (r.space !== 'marketing' && !outsideOk(r.vision)) { drop(r, 'outside'); continue; } // 188차: 마케팅 공간 밖 사진은 AI 설명이 실사·홍보물 아님·얼굴 없음·화질 괜찮음일 때만
    const fl = photoFlags(r.vision); // 171차 ⓒ: 누운 사람·뒷모습·어두운 사진은 바탕(표지·장)에서 뺌, 블로그 본문에서는 뒤로
    if (mode === 'cover' && (fl.lying || fl.back || fl.dark)) { drop(r, 'pose'); continue; }
    let score = mine(r) ? 6 : 0;
    if (mode === 'body') score -= (fl.lying ? 4 : 0) + (fl.back ? 2 : 0) + (fl.dark ? 3 : 0);
    // 319차(로컬 11/01 318차 확인: 4분할 한 칸이 바닥이 대부분인 영상 장면): 바닥·벽·천장 같은 빈 면이 대부분인 사진은 뒤로 — 최근에 쓴 사진(−4)보다도 뒤(빼지는 않음 — 다른 사진이 없으면 씀)
    if (fl.plain) score -= mode === 'cover' ? 6 : 3;
    // 310차(로컬 11/01 ③: 다짐 사진 204장인데 블로그 본문 1장 — 얼굴 자리를 모르는 사진이 고른 뒤에 빠짐): 본문·영상은 고르기 전에 그런 사진을 빼고(가릴 수 없음),
    //  얼굴이 있는 사진(모자이크 사본으로 감)은 뒤로 → 얼굴 없는 시설·기구 사진이 먼저
    // 314차(로컬 11/01: 다짐 11/3 피드 표지 GX 수업 사진에 얼굴 그대로 — '시안 바탕' 폴더·'글자없음' 표시가 얼굴 검사를 건너뜀): 표지·장 바탕도 얼굴 자리를 모르면 안 씀(자리를 알면 그릴 때 모자이크)
    // 12/03 대표 "사람 나와도 됩니다 대신 우리 직원들 얼굴만 직접 나오지 않도록 … 다른 사람처럼": '사진에 사람 허용'을 켠 우리 회사의 면 배치는 얼굴이 보이는 원본을 모자이크하지 않고
    //  보정 대기(holdWhy 'face')로 — [보정본으로 다시 만들기]가 사람을 다른 사람으로 바꾼 사본을 그 자리에 넣음(얼굴 자리를 몰라도 됨)
    // #223 D(대표 '블로그에 사람 원본 그대로'): 사람이 고른 사진만 쓰는 브랜드는 사람이 나오는 원본(보정본·생성 사진·앱 화면이 아닌 것)을 그대로 안 씀 —
    //  면 배치는 사람 바꾸기 보정 대기로, 그 밖(블로그 본문·다른 틀)은 뺌(보정본이 있으면 그 보정본이 후보에 남음)
    const peopleRaw = approvedOnly && r.source !== 'ai_retouch' && r.source !== 'ai_ref' && !isCapture(r) && visionOk(r.vision) && ((r.vision as { faces?: boolean }).faces === true || r.vision.people > 0);
    const faceHold = holds && !!faceSwap && r.source !== 'ai_retouch' && visionOk(r.vision) && ((r.vision as { faces?: boolean }).faces === true || peopleRaw);
    if (peopleRaw && !faceHold) { drop(r, 'people'); continue; }
    if (!faceHold && visionOk(r.vision) && (r.vision as { faces?: boolean }).faces === true) { if (!facesToHide(r.vision).length) { drop(r, 'faces'); continue; } score -= 2; }
    // 315차(로컬 11/01 ②: 다짐 표지 대체 사진 — 사람 없는 시설·기구·입구 사진 먼저): 표지·장 바탕은 사람이 든 사진을 뒤로
    if (mode === 'cover' && visionOk(r.vision) && r.vision.people > 0) score -= 2;
    if (others.some((o) => has(r, o))) score -= 10;
    else if (REAL.test(`${r.title} ${r.folder} ${(r.tags ?? []).join(' ')}`) || (visionOk(r.vision) && r.vision.kind === 'photo')) score += 2;
    // D-29: 관련 여부(rel)는 '있습니다·모습·사람' 같은 흔한 말을 빼고 셈 · 본문 낱말은 조사가 붙어도(라운지가 ↔ 라운지) 관련 있음으로만(점수는 예전 그대로)
    let hitT = 0; let hitB = 0; let rel = 0; let loose = 0;
    for (const w of words(`${r.title} ${r.description ?? ''} ${(r.tags ?? []).join(' ')} ${visionText(r.vision)}`)) {
      if (brandWords.has(w)) continue; const g = GENERIC_WORDS.has(w);
      if (titleHit(w)) { hitT++; if (!g) rel++; } else if (want.has(w)) { hitB++; if (!g) rel++; } else if (!g && !loose && wantRel.some((t) => t.startsWith(w) || w.startsWith(t))) loose = 1;
    } // 188차: 사진 쪽 브랜드 이름도 안 셈('카드브랜드' 사진이 '카드 찍고…' 장과 앞글자로 맞던 것)
    score += Math.min(6, hitT * 2) + Math.min(4, hitB);
    // D-29: 낱말은 달라도 글에 나온 시설·수업·장면 묶음의 비슷한 말(사우나 ↔ 찜질방, 독서실 ↔ 스터디카페, 출입 ↔ 게이트)이 사진에 있으면 관련 있음으로 셈
    const syn = [...facAll, ...clsAll].some((f) => f.re.test(photoStrongText(r))) || scnAll.some((f) => f.re.test(`${r.title} ${(r.tags ?? []).join(' ')}`)) ? 1 : 0;
    if (blurryPhoto(r.vision)) { drop(r, 'blurry'); continue; } // 282차 #818(대표 "흔들리거나 초점이 안맞음에도 그대로"): 흔들림·초점 나감·화질 나쁨은 아예 안 씀(예전 −3점)
    if (mode === 'body' && visionOk(r.vision) && r.vision.text === 'much') score -= 2; // 로컬 10/25: 안내판 글자가 많은 실사는 본문에 쓰되 뒤로
    const small = smallPhoto(r.vision) ? photoLong(r.vision)! : 0;
    if (small) score -= mode === 'cover' ? 4 : 2; // #174: 작은 원본은 뒤로(표지·장 바탕은 크게 쓰여 더) — 빼지는 않음(다른 사진이 없으면 씀)
    if (r.source === 'ai_ref') score -= 3; // 189차: 실사 참고로 생성한 사진은 실사가 다 쓰였을 때만(같은 점수면 실사가 먼저)
    if (appr && !approvedOnly && r.source !== 'ai_ref') score += 3; // #223: 예전 방식(auto)이어도 사람이 고른 사진이 먼저
    // 12/03 대표 "다른 업체 이름이 보이지 않도록"(브랜드 키트 hideBrands): 다른 업체 이름·로고가 보이는 사진은 원본으로 안 씀 — 면 배치만 hold(보정본 후보)로 돌려줌
    const brandHold = !!rule?.hide && (otherBrandsShown(r.vision, rule.ours ?? own).length > 0 || otherBrandsShown(r.origVision, rule.ours ?? own).length > 0); // 12/03 데스크톱 질문 3: 예전 보정본은 원본 설명도 봄
    // 12/03 #161 ③(대표 '원본 절대 안 씀'): 키트가 retouch·new 면 원본 실사(보정본·생성 사진·앱 화면 캡처가 아닌 것)는 시안에 그대로 안 씀 — 면 배치는 보정 대기(holdWhy 'raw')로,
    //  [보정본으로 다시 만들기]가 광고 사진으로 새로(또는 강하게 보정)한 사본을 그 자리에. 다른 틀은 아예 안 씀
    const rawHold = !!rule?.use && rule.use !== 'original' && !['ai_retouch', 'ai_ref', 'ai'].includes(r.source ?? '') && !isCapture(r);
    const hold = brandHold || faceHold || rawHold;
    if (hold && !holds) { drop(r, 'hold'); continue; }
    if (score <= -5) drop(r, others.some((x) => has(r, x)) ? 'otherBrand' : 'low');
    if (score > -5) out.push({ id: r.id, title: r.title, score, k, vision: r.vision, description: r.description, hit: rel + syn || loose, brand: mine(r), scene: r.source === 'video_frame', gen: r.source === 'ai_ref', hash: r.hash ?? null, ...(hold ? { hold: true } : {}), ...(brandHold ? {} : faceHold ? { holdWhy: 'face' as const } : rawHold ? { holdWhy: 'raw' as const } : {}), ...(small ? { small } : {}), ...(twins.length ? { twins } : {}), approved: appr, grp: r.grp ?? r.id, act: photoAction(r) });
  }
  // 282차 #818 ②(대표 "사진이 문구와 전혀 관련이 없거나 … 실사를 바탕으로 다시 제작하거나 새로 만들어서"): 사진 생성을 켠 회사는 제목·본문 낱말이 사진 이름·설명·태그에
  //  하나도 안 맞는 사진(브랜드만 같음)은 안 씀 → 빈 칸은 실사 참고 생성이 채움. 끈 회사는 예전처럼(#685 '모든 장 실사' — 관련 높은 사진이 앞)
  const seenHash = new Set<string>(); // 317차: 같은 그림은 점수 높은 한 장만
  // 대표 12/01 D-29 '내용과 관련 없는 사진은 절대 사용 금지': 표지·블로그 본문·영상 장면 모두 글 낱말이 사진 이름·설명·태그·AI 설명에 하나라도 맞는 사진만(생성 사진은 그 글로 만든 것).
  //  생성·보정 사진도 같은 기준(그 글을 위해 만든 생성 사진은 고르지 않고 바로 붙음). 맞는 사진이 없으면 빈 칸 → 표지는 단색(수정 요청·자료 요청), 장·본문은 '사진 모자람'. 참고 사진·틀 미리보기(allowUsed)만 예외
  const fit = pool?.allowUsed ? out : out.filter((x) => x.hit > 0);
  const fitIds = new Set(fit.map((x) => x.id)); // #174: 같은 장면의 큰 원본이 후보에 있으면 작은 원본은 뺌
  const res = fit.filter((x) => !x.twins?.some((id) => fitIds.has(id))).sort((a, b) => b.score - a.score || a.k - b.k) // 같은 점수면 최근 사진(목록 순서)
    .filter((x) => !x.hash || (seenHash.has(x.hash) ? false : (seenHash.add(x.hash), true)));
  if (o.why) { // #224: 후보에 든 고른 사진은 ok, 관련 없음·같은 그림으로 빠진 것은 그 까닭
    const keep = new Set(res.map((x) => x.id)); const fitSet = new Set(fit.map((x) => x.id));
    for (const x of out) if (x.approved) o.why.set(x.id, keep.has(x.id) ? 'ok' : fitSet.has(x.id) ? 'dup' : 'topic');
  }
  return res;
}

const cutAt = (s: string, n: number) => { const a = [...s]; if (a.length <= n) return s; const t = a.slice(0, n).join(''); const k = t.lastIndexOf(' '); return `${(k > n * 0.6 ? t.slice(0, k) : t).trim()}…`; };
/** 그림 글자: 큰 글 = 본문 첫 문장(훅, 해시태그·이모지 줄 빼고), 길면 제목 / 작은 글 = 제목(큰 글과 다를 때) */
export function headlineOf(title: string, body: string, opts: { matchTitle?: boolean } = {}) {
  const clean = (s: string) => s.replace(/#[^\s#]+/g, '').replace(/\s+/g, ' ').trim();
  const t = clean(title.replace(/^\s*\[시험\]\s*/, ''));
  const first = clean(body.split('\n').map((l) => l.trim()).find((l) => clean(l).length >= 4 && !/^스티커 제안\s*[:：]/.test(l)) ?? ''); // 스토리 '스티커 제안:' 줄은 그림 글자로 안 씀
  // #274 ⑤(데스크톱 12/09: 표지 큰 글 '본사 점검은 얼마나 자주…' ↔ 제목 '네 가지 질문' 다른 이야기): 첫 줄이 제목과 겹치는 낱말이 없으면 제목을 큰 글로, 첫 줄은 작은 글로(AI 다시 쓰기 없이 0원)
  if (opts.matchTitle && t && first && [...t].length <= 44 && !onTopic(first, t)) {
    const [h1, rest] = splitNatural(t, 44); const sub = splitNatural(first, 40)[0];
    return { head: h1, sub: sub && !repeats(sub, h1) ? sub : rest ? splitNatural(rest, 40)[0] : '' };
  }
  const head = first && [...first].length <= 42 ? first : t || cutAt(first, 40);
  // #234-3(블로그 대표 이미지 제목이 '…'로 잘림): 길면 자연스러운 끊는 곳(' — '·': '·'? '·', ' 등)에서 나눠 앞은 큰 글, 뒤는 작은 글 — 끊을 곳이 없을 때만 '…'
  const [h1, rest] = splitNatural(head, 44);
  const sub0 = head === t || !t || repeats(head, t) ? rest : t; // #223 E: 작은 글(글 제목)이 큰 글을 되풀이하면 비움
  const sub = sub0 ? splitNatural(sub0, 40)[0] : '';
  return { head: h1, sub: sub && !repeats(sub, h1) ? sub : '' };
}
const SPLIT_AT = [' — ', ' – ', ' - ', ': ', ' | ', '? ', '! ', '. ', ', '];
/** n 글자 안에서 가장 뒤의 끊는 곳으로 나눔(앞 6글자 이상) — 물음표·느낌표·마침표는 앞에 남김 · 없으면 cutAt */
export function splitNatural(s: string, n: number): [string, string] {
  if ([...s].length <= n) return [s, ''];
  let at = -1; let sep = '';
  for (const x of SPLIT_AT) for (let i = s.indexOf(x); i >= 0; i = s.indexOf(x, i + 1)) { const len = [...s.slice(0, i)].length; if (len >= 6 && len <= n && i > at) { at = i; sep = x; } }
  if (at < 0) return [cutAt(s, n), ''];
  return [`${s.slice(0, at)}${/^[?!.]/.test(sep) ? sep.trim() : ''}`.trim(), s.slice(at + sep.length).trim()];
}

/** #235 ⓑ 블로그 본문 사진 후보(원고 AI 가 장면 순서로 골라 '[사진 P번호]' 줄로 넣음) — 본문 규칙(글자 든 그래픽·'쓰지 않음'·다른 브랜드 빼고, 이 브랜드·글과 맞는 사진 먼저) 순위 앞 n장.
 *  caption = 사진 AI 설명 한 줄(없으면 자료실 설명·이름) — 블로그 사진 아래 줄로도 씀 */
export type BlogPhoto = { id: string; title: string; caption: string; scene: string };
/** 286차 #818 ④(대표 "사람 얼굴은 되도록 모자이크 필요"): 블로그 본문은 원본 파일을 그대로 붙이므로 — AI 설명이 얼굴 자리를 알려 준 사진은
 *  얼굴을 모자이크한 사본(자료실 '마케팅/자동 시안', source mosaic, meta.of = 원본 · 같은 원본이면 다시 씀)을 붙임. 원본은 그대로, 사본은 사진 고르기·설명에서 빠짐 */
async function faceSafeIds(tenant: string, ids: string[], actor: SessionUser, dropped?: string[]): Promise<string[]> {
  if (!ids.length) return ids;
  const sql = db(); const P = await import('./mktPhotos');
  const rows = await sql<{ id: string; title: string; file_name: string; storage_key: string | null; vision: unknown }[]>`select id::text, coalesce(nullif(title, ''), file_name) as title, file_name, storage_key, vision
    from library_files where id = any(${ids}::uuid[]) and tenant = ${tenant}`;
  const out: string[] = [];
  for (const id of ids) {
    const r = rows.find((x) => x.id === id); const faces = r ? P.facesToHide(r.vision) : [];
    // 303차 #869(다짐 블로그 PT 장면·하이링크 안내 데스크 사진에 얼굴 그대로): 얼굴이 보인다는데 자리를 모르면 가릴 수 없으니 본문에서 뺌
    if (r && !faces.length && visionOk(r.vision) && (r.vision as { faces?: boolean }).faces === true) { dropped?.push(id); continue; }
    if (!r?.storage_key || !faces.length) { out.push(id); continue; }
    const [have] = await sql<{ id: string }[]>`select id::text from library_files where tenant = ${tenant} and source = 'mosaic' and meta->>'of' = ${id} and deleted_at is null and upload_status = 'ready' limit 1`;
    if (have) { out.push(have.id); continue; }
    try {
      const data = await P.mosaicFaces(await (await import('./storage')).getObject(r.storage_key), faces);
      const { saveGeneratedFile } = await import('./library');
      const f = await saveGeneratedFile(actor, { fileName: `${r.file_name.replace(/\.[a-z0-9]{2,5}$/i, '')}_얼굴가림.jpg`, mime: 'image/jpeg', data, title: `${r.title} — 얼굴 가림`, folder: '마케팅/자동 시안',
        tags: ['얼굴 가림', '자동 시안'], description: '얼굴 자리를 모자이크한 사본(원본은 그대로)', source: 'mosaic', space: 'marketing', meta: { of: id } } as never);
      out.push(f.id);
    } catch { dropped?.push(id); /* 303차 #869: 사본을 못 만들면 얼굴이 그대로인 원본 대신 뺌 */ }
  }
  return out;
}
const FACE_FIX = '얼굴 모자이크';
/** 314차: 바탕(표지·카드뉴스 장)으로 그리기 전 얼굴 처리 — 얼굴 없음 = 그대로 · 자리를 앎 = 모자이크한 바이트 · 자리를 모름 = null(안 씀) */
async function maskedBytes(tenant: string, id: string, data: Buffer): Promise<Buffer | null> {
  const [r] = await db()<{ vision: unknown }[]>`select vision from library_files where id = ${id} and tenant = ${tenant}`;
  if (!visionOk(r?.vision) || (r.vision as { faces?: boolean }).faces !== true) return data;
  const P = await import('./mktPhotos'); const boxes = P.facesToHide(r.vision);
  return boxes.length ? P.mosaicFaces(data, boxes).catch(() => null) : null;
}
/** 317차: 앞에서부터 n장 — 같은 그림(내용 해시)·같은 영상의 장면 사진은 한 장씩만 */
/** #223 B(데스크톱 12/04: 블로그 본문 11장 중 7장이 같은 러닝머신 청소 영상): 한 글 안에서 같은 영상(출처) 장면·같은 행동(청소·수리·점검) 사진은 1장만 — seen 을 넘기면 이어서 셈 */
export function oneEach<T extends { grp?: string; act?: string | null }>(list: T[], seen: { grp: Set<string>; act: Set<string> } = { grp: new Set(), act: new Set() }): T[] {
  return list.filter((x) => {
    if ((x.grp && seen.grp.has(x.grp)) || (x.act && seen.act.has(x.act))) return false;
    if (x.grp) seen.grp.add(x.grp); if (x.act) seen.act.add(x.act); return true;
  });
}
async function distinctPhotos<T extends { id: string; grp?: string; act?: string | null }>(list: T[], n: number): Promise<T[]> {
  const head = list.slice(0, 24);
  if (head.length <= 1) return head.slice(0, n);
  const meta = new Map((await db()<{ id: string; h: string | null; v: string | null }[]>`select id::text, content_hash as h, meta->'video'->>'id' as v from library_files where id = any(${head.map((x) => x.id)}::uuid[])`).map((r) => [r.id, r]));
  const seen = new Set<string>(); const out: T[] = [];
  for (const x of head) {
    const m = meta.get(x.id); const keys = [m?.h ? `h:${m.h}` : '', m?.v ? `v:${m.v}` : '', x.grp ? `v:${x.grp}` : '', x.act ? `a:${x.act}` : ''].filter(Boolean);
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k)); out.push(x);
    if (out.length >= n) break;
  }
  return out;
}
/** 315차: 얼굴이 보인다는데 자리를 모르는 사진(가릴 수 없음 — 바탕·본문·영상에 안 씀) */
async function unknownFaces(tenant: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { facesToHide } = await import('./mktPhotos');
  const rows = await db()<{ id: string; vision: unknown }[]>`select id::text, vision from library_files where tenant = ${tenant} and id = any(${ids}::uuid[])`;
  return new Set(rows.filter((r) => visionOk(r.vision) && (r.vision as { faces?: boolean }).faces === true && !facesToHide(r.vision).length).map((r) => r.id));
}
/** 310차(로컬 11/01 ①: 사진 영상 장면에 얼굴 그대로 — 하이링크 쇼츠·릴스 첫 장면 정면 얼굴, 다짐 GX 수업 여러 명): 영상 장면 사진도 블로그 본문과 같은 규칙 —
 *  얼굴 자리를 아는 사진은 모자이크 사본, 모르면(가릴 수 없음) 뺌. 저장할 사람이 없으면 얼굴 있는 사진은 뺌 */
export async function faceSafeFor(c: Pick<Content, 'tenant' | 'created_by'>, ids: string[], dropped?: string[]): Promise<string[]> {
  if (!ids.length) return ids;
  const actor = await actorOf(c);
  if (actor) return faceSafeIds(c.tenant, ids, actor, dropped); // 314차: dropped = 얼굴 때문에 뺀 사진(영상 사진 기록용)
  const ok = new Set((await db()<{ id: string }[]>`select id::text from library_files where tenant = ${c.tenant} and id = any(${ids}::uuid[]) and coalesce(vision->>'faces', 'false') <> 'true'`).map((r) => r.id));
  dropped?.push(...ids.filter((id) => !ok.has(id)));
  return ids.filter((id) => ok.has(id));
}
/** 321차(로컬 11/02 ①: 하이링크 영상 다시 의뢰 장면 기록에 '인포CRM사진'·'카페' 그대로): 사람이 고른 사진(사진 영상 의뢰·다시 의뢰)도 320차 규칙 —
 *  제목의 시설이 아닌 사진·무엇이 찍혔는지 모르는 사진은 뺌. 뺀 사진은 dropped 에(장면 기록 '영상에서 뺀 사진') */
export async function photoRuleIds(c: Pick<Content, 'tenant' | 'title'>, ids: string[], dropped?: string[], text = ''): Promise<string[]> {
  if (!ids.length) return ids;
  const F = await import('./mktFacility'); const fac = F.facilitiesIn(String(c.title ?? '').replace(/^\s*\[시험\]\s*/, ''));
  const facAll = F.facilitiesIn(`${c.title ?? ''} ${text}`); // 323차: 글에 없는 다른 시설 사진은 뺌
  const rows = await db()<{ id: string; title: string; file_name: string; folder: string; tags: string[]; description: string | null; vision: unknown; parent: string | null }[]>`select id::text, coalesce(nullif(title, ''), file_name) as title, file_name, folder, tags, description, vision,
    case when source = 'video_frame' then (select concat_ws(' ', coalesce(nullif(pv.title, ''), pv.file_name), pv.folder, array_to_string(pv.tags, ' ')) from library_files pv where pv.id::text = library_files.meta->'video'->>'id' and pv.tenant = library_files.tenant) end as parent
    from library_files where tenant = ${c.tenant} and id = any(${ids}::uuid[])`;
  const ok = new Set(rows.filter((r) => F.facilityMatch(photoText(r), fac) && !F.facilityForeign(photoStrongText(r), facAll) && !contentUnknown(r)).map((r) => r.id));
  dropped?.push(...ids.filter((id) => !ok.has(id)));
  return ids.filter((id) => ok.has(id));
}
export async function blogPhotoCandidates(c: Content, text: string, n = 20, o: { own?: boolean; near?: boolean } = {}): Promise<BlogPhoto[]> {
  const [b] = c.brand_id ? await db()<{ name: string }[]>`select name from mkt_brands where id = ${c.brand_id}` : [];
  const brand = (b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  const others = otherBrandNames(await otherBrands(c.tenant, c.brand_id, { site: false })).filter((x) => x !== brand);
  const one = (x: string) => x.replace(/\s+/g, ' ').trim();
  const near = o.near === false ? new Set<string>() : await nearUsed(c).catch(() => new Set<string>()); // 188차: 가까운 글(같은 브랜드 12개·다른 브랜드 앞뒤 2일)에 쓴 사진은 후보에서 뺌 · 310차 near:false = 사진 영상이 새 사진이 모자랄 때 다시 씀
  // 303차 #869(바디랩 브랜드 사진 0장인데 다른 현장 사진으로 영상): own = 이 브랜드 이름이 든 사진만(영상·사진 영상)
  //  브랜드가 둘 이상인 회사만(브랜드 하나면 이름 없는 사진도 그 브랜드 사진)
  const multi = o.own && !!brand ? (await db()<{ n: number }[]>`select count(*)::int n from mkt_brands where tenant = ${c.tenant}`)[0].n >= 2 : false;
  return oneEach((await rankPhotos(c, brand, others, text, near, 'body')).filter((r) => !multi || r.brand)).slice(0, n).map((r) => { // #223 B: 한 영상·한 행동에서 1장만 후보로
    const v = visionOk(r.vision) ? r.vision : null;
    return { id: r.id, title: r.title, caption: cutAt(one(v?.caption || r.description || r.title.replace(/\.[a-z0-9]{2,5}$/i, '')), 60), scene: v ? cutAt(one(v.scene.split(/(?<=[.!?])\s/)[0] ?? ''), 80) : '' };
  });
}

/** bodyIds = #235 ⓑ 블로그 원고가 고른 본문 사진(장면 순서) — 그대로 붙이고 표지 바탕으로는 다시 쓰지 않음 */
type DrawOpts = { actor?: SessionUser | null; exclude?: Set<string>; brandOnly?: boolean; photoId?: string | null; photoIds?: string[] | null; template?: string | null; notTemplate?: string | null; bodyIds?: string[] | null;
  /** #223 B: 표지가 피할 출처 묶음·행동 — 블로그 본문 사진과 같은 영상 장면·같은 행동(청소 등)은 표지로도 안 씀 */ avoid?: { grp: Set<string>; act: Set<string> } };
const avoidOk = (avoid: DrawOpts['avoid'], r: { grp: string; act: string | null }) => !avoid || (!avoid.grp.has(r.grp) && !(r.act && avoid.act.has(r.act)));
/** 한 장 그려 자료실(마케팅/자동 시안)에 저장 → 파일 id. 블로그는 대표 이미지(정사각) + 본문 사진(그림에 쓴 것과 다른 실사, 없으면 null)
 *  #544 브랜드 키트 '피드 틀'을 고른 브랜드는 그 틀을 돌려 씀(최근 3개와 같은 틀·사진 금지) — template = 그 틀 그대로(글만 고친 수정본), notTemplate = 다른 틀로 다시 그리기 */
export async function drawAutoVisual(c: Content, body: string, opts: DrawOpts = {}) {
  const sql = db();
  const given = c.channel === 'blog' && opts.bodyIds?.length ? opts.bodyIds : null;
  if (given) {
    const info = await originals(c.tenant, given); const avoid = { grp: new Set<string>(), act: new Set<string>() };
    for (const r of info.values()) { avoid.grp.add(r.grp); const a = photoAction(r); if (a) avoid.act.add(a); }
    opts = { ...opts, exclude: new Set([...(opts.exclude ?? []), ...given]), avoid };
  }
  const [b] = c.brand_id ? await sql<{ name: string; color: string | null; video: any; feed: any }[]>`select name, color, video, feed from mkt_brands where id = ${c.brand_id}` : [];
  const brand = (b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  const others = otherBrandNames(await otherBrands(c.tenant, c.brand_id, { site: false })).filter((n) => n !== brand); // 137차: 영문·다른 이름 포함
  const { head, sub } = headlineOf(c.title, body, { matchTitle: c.kind !== 'story' }); // #274 ⑤ 피드·블로그 표지
  const { libBytes } = await import('./mktVideo');
  const D = await import('./mktCarouselDraw'); const F = await import('./mktFeedTemplates');
  const [logo, font] = await Promise.all([libBytes(c.tenant, b?.video?.logoFileId, /^image\//).catch(() => null), libBytes(c.tenant, b?.video?.fontFileId, /font|\.(otf|ttf)$/i).catch(() => null)]);
  const fontData = font && /\.(otf|ttf)$/i.test(font.name) ? font.data : null;
  const story = c.kind === 'story'; const blog = c.channel === 'blog'; const H = story ? 1920 : blog ? 1080 : 1350;
  const kit = F.kitOf(b?.feed, await D.brandColorInfo(c.tenant, b), brand);
  // 188차(대표 #695 '겹치지 않게'): 같은 브랜드에서 게시 시각이 가까운 12개 글 + 다른 브랜드 앞뒤 2일 글에 쓴 사진은 표지·본문 사진으로 안 씀
  const near = await nearUsed(c);
  const { enhancePhoto, fixText } = await import('./mktPhotoFix');
  let png: Buffer; let photoId: string | null = null; let photo: { title: string } | null = null; let template: import('./mktFeedTemplates').TemplateId | null = null; let photoIds: string[] = [];
  let photoFix: string[] = []; let scene = false; let gen = false; // 188차 #621 시안 기록: 표지 사진에 한 보정 · 영상 장면 사진인지 · 189차 실사 참고 생성 사진인지
  let plain = false; // 295차 #835: 표지가 단색 바탕 + 글자뿐인지
  let tone: import('./mktFeedTemplates').Tone | null = null; let toneNo: number | null = null; // 로컬 12/13 ② 표지 밝기(같은 브랜드 다음 표지가 번갈아)
  let coverText: { head?: string; sub?: string; kicker?: string } = { head, sub }; // #223 E: 표지 글(검사에서 되풀이 확인)
  let hold: string | null = null; let holdWhy: HoldWhy | null = null; let need: NeedKind | null = null; let screenId: string | null = null; // #235 screenId = 표지에 넣은 화면 캡처 // 12/03: 면 배치 표지 — 보정 대기 원본(다른 업체 이름 · 얼굴) · 생성 사진 자리
  const pickWhy = new Map<string, PickWhy>(); let skipped: PickSum | null = null; // #224: 사람이 고른 사진을 표지에 못 쓴 까닭
  if (kit.templates.length) {
    const r = await drawTemplated(c, body, { kit, brand, others, head, sub, H, logo: logo?.data ?? null, font: fontData, opts, near });
    ({ png, template, photoIds, photoFix, scene, gen, plain, hold, holdWhy, need, coverText, skipped, screenId, tone, toneNo } = r); photoId = photoIds[0] ?? null; photo = r.photoTitle ? { title: r.photoTitle } : null;
  } else {
    // photoId = 그 바탕 사진 그대로(#545 글만 고친 수정본 — 같은 사진에 새 첫 줄, null = 브랜드 색 바탕)
    const coverPick = async (ex: Set<string>) => (await rankPhotos(c, brand, others, `${c.title} ${body}`, ex, 'cover', undefined, undefined, false, { why: pickWhy })).find((r) => { const ok = avoidOk(opts.avoid, r); if (!ok && r.approved) pickWhy.set(r.id, 'tried'); return ok; }) ?? null; // #223 B · #224 까닭
    let top = opts.photoId !== undefined || opts.brandOnly ? null : await coverPick(new Set([...(opts.exclude ?? []), ...near]));
    photoId = opts.photoId !== undefined ? opts.photoId : top?.id ?? null;
    let p = await libBytes(c.tenant, photoId, /^image\//).catch(() => null); let mosaic = false;
    // 314차: 표지 사진도 얼굴 규칙 — 자리를 알면 모자이크해서 그림, 모르면(예전에 고른 사진 포함) 다른 사진으로 한 번 다시 고름
    if (p && photoId) {
      const m = await maskedBytes(c.tenant, photoId, p.data);
      if (m) { mosaic = m !== p.data; p = { ...p, data: m }; }
      else {
        top = opts.brandOnly ? null : await coverPick(new Set([...(opts.exclude ?? []), ...near, photoId]));
        photoId = top?.id ?? null; p = photoId ? await libBytes(c.tenant, photoId, /^image\//).catch(() => null) : null;
        const m2 = p && photoId ? await maskedBytes(c.tenant, photoId, p.data) : null;
        if (p && m2) { mosaic = m2 !== p.data; p = { ...p, data: m2 }; } else { p = null; photoId = null; }
      }
    }
    photo = p;
    const fx = p ? await enhancePhoto(p.data, { w: 1080, h: H }) : null; // 188차: 중요 부분 기준 자르기 + 밝기·대비·확대(한 것만 기록)
    const src = !top && photoId ? await sourceOf(photoId) : null;
    photoFix = [...(fx?.fixes ?? []), ...(mosaic ? [FACE_FIX] : [])]; scene = top ? top.scene : src === 'video_frame'; gen = top ? top.gen : src === 'ai_ref'; // 피드 틀 전 브랜드(예전 방식)는 단색 표시 없이 예전처럼 — 빈 칸 채우기가 표지를 채움
    skipped = pickWhy.size ? pickSummary(pickWhy) : null;
    png = await D.drawSlide({ kind: 'cover', title: head, body: sub, rows: [], imagePlan: '', imageId: photoId }, 0, 1,
      { template: p ? 'box' : 'bold', color: kit.from ? kit.bg : null, brand, keyword: '', logo: logo?.data ?? null, font: fontData, height: H, titleFont: kit.titleFont }, fx?.data ?? null);
  }
  const jpg = await D.toJpeg(png);
  const actor = opts.actor ?? (await actorOf(c));
  if (!actor) throw badRequest('자료실에 저장할 사람이 없습니다(활성 계정 없음)');
  const { saveGeneratedFile } = await import('./library');
  const safe = c.title.replace(/^\s*\[시험\]\s*/, '').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 50) || '자동 시안';
  const label = template ? F.FEED_TEMPLATES[template].label : null;
  const f = await saveGeneratedFile(actor, { fileName: `${safe}_${story ? '스토리' : blog ? '블로그 표지' : '피드'}.jpg`, mime: 'image/jpeg', data: jpg, title: `${safe} — 자동 시안`, folder: '마케팅/자동 시안',
    tags: ['자동 시안', ...(brand ? [brand] : [])], description: `서버 그리기(크레딧 0)${label ? ` · 틀: ${label}` : ''} · ${photo ? `사진: ${photo.title}${scene ? '(영상 장면)' : ''}${gen ? '(AI 생성·실사 참고)' : ''}${photoFix.length ? `(보정: ${fixText(photoFix)})` : ''}` : '사진 없음 — 브랜드 색 바탕'}`, source: 'ai', space: 'marketing', meta: { contentId: c.id, photoId, kind: story ? 'story' : blog ? 'blog' : 'feed', ...(template ? { template } : {}), ...(photoFix.length ? { fix: photoFix } : {}) } });
  // 블로그 본문 사진: 원고가 고른 사진들(bodyIds) — 없으면 표지에 쓴 것과 다른 실사 1장(같은 규칙 — 글자 든 그래픽·다른 브랜드·가까운 글에 쓴 사진 빼고)
  const picked = given ?? (blog ? [(await pickPhoto(c, brand, others, `${c.title} ${body}`, new Set([...(opts.exclude ?? []), ...near, ...(photoId ? [photoId] : [])]), 'body'))?.id].filter((x): x is string => !!x) : []);
  const bodyIds = await faceSafeIds(c.tenant, picked, actor); // 286차 #818 ④: 얼굴 자리를 아는 본문 사진은 모자이크한 사본으로
  const [bp] = bodyIds.length ? await sql<{ title: string }[]>`select coalesce(nullif(title, ''), file_name) as title from library_files where id = ${bodyIds[0]}` : [];
  return { fileId: f.id, photoId, photoTitle: photo?.title ?? null, bodyId: bodyIds[0] ?? null, bodyIds, bodyTitle: bp ? `${bp.title}${bodyIds.length > 1 ? ` 외 ${bodyIds.length - 1}장` : ''}` : null, template, templateLabel: label, photoIds, photoFix, scene, gen, plain, hold, holdWhy, need, coverText, skipped, screenId, tone, toneNo };
}
/**
 * 188차 #621(대표 10/25 '시안 기록에 어떤 사진·왜·보정 내용'): 콘텐츠 상세의 '사진 기록' — 표지·카드뉴스 장·블로그 본문마다 쓴 사진(자료실 이름·폴더·공간)·고른 까닭·보정.
 * quality.visual(표지 photoId·photoIds·fix·scene·bodyIds) + quality.pages(장 photoId·rel·fix·scene)에서 만들고, 사진 이름은 자료실에서(지워진 사진도 이름은 보임). 서버가 그린 시안이 아니면 null
 */
export type PhotoRecordRow = { where: string; id: string | null; title: string | null; folder: string | null; space: string | null; scene: boolean; gen: boolean; why: string; fix: string[]; face?: 'masked' | 'dropped';
  /** #174: 작은 원본 — 긴 변(px, 1,600 미만일 때만) */ small?: number;
  /** #229 ③(데스크톱 12/05 — 대표가 '무엇을 보고 만들었는지'): 생성 사진이 보고 만든 사진 — edit = 실사를 고쳐 씀 · ref = 같은 브랜드 실사 참고 · look = 현장 사진 참고(부서·팀 자료 포함).
   *  hidden = 보는 사람이 열 수 없는 자료(부서·팀 자료 등) — id·이름을 빼고 '볼 권한 없음'만 */
  ref?: { id: string | null; title: string | null; kind: 'edit' | 'ref' | 'look'; team?: boolean; hidden?: boolean } };
/** #174: 작은 원본이면 긴 변(px) */
const smallOf = (v: unknown) => { const n = photoLongOf(v); return n !== null && n < SMALL_LONG ? { small: n } : {}; };
/** #229 viewer = 보는 사람 — 참고 사진 이름·링크는 그 사람이 열 수 있는 자료만(없으면 이름 없이 '볼 권한 없음') */
export async function photoRecord(tenant: string, q: any, contentId?: string, viewer?: SessionUser | null, version?: number): Promise<PhotoRecordRow[] | null> {
  const vis = q?.visual;
  const scenes = contentId ? await sceneRecord(tenant, contentId).catch(() => []) : [];
  if (!vis || vis.by !== 'server') return scenes.length ? scenes : null;
  const pages: CardPage[] = Array.isArray(q.pages) ? q.pages : [];
  const coverIds: string[] = Array.isArray(vis.photoIds) && vis.photoIds.length ? vis.photoIds : vis.photoId ? [vis.photoId] : [];
  const bodyIds: string[] = Array.isArray(vis.bodyIds) ? vis.bodyIds.map(String) : [];
  const bodyGen: Record<string, string | null> = vis.bodyGen && typeof vis.bodyGen === 'object' ? vis.bodyGen : {}; // #225 블로그 본문 생성 사진 → 참고 실사(없으면 null)
  const refs = [vis.ref, vis.hold, ...pages.map((p) => p.ref), ...pages.map((p) => p.hold), ...Object.values(bodyGen)].filter((x): x is string => typeof x === 'string'); // 189차 생성 사진의 참고 실사 · 12/03 보정 대기 원본
  const screens = [vis.screenId, ...pages.map((p) => p.screen)].filter((x): x is string => typeof x === 'string'); // #235 표지·장에 넣은 화면 캡처
  const ids = [...new Set([...coverIds, ...pages.map((p) => p.photoId).filter((x): x is string => !!x), ...bodyIds, ...refs, ...screens])].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  type Info = { id: string; title: string; folder: string; space: string; source: string | null; vision: unknown; edit: boolean; scope: string; look: string | null };
  const readInfo = async (xs: string[]) => (xs.length ? await db()<Info[]>`select id::text, coalesce(nullif(title, ''), file_name) as title, folder, space, source, vision,
    coalesce(meta->'gen'->>'edit', '') = 'true' as edit, scope, meta->'gen'->>'look' as look from library_files where id = any(${xs}::uuid[]) and tenant = ${tenant}` : []);
  const info = new Map((await readInfo(ids)).map((r) => [r.id, r]));
  // #229: 현장 사진 참고 생성 사진(meta.gen.look)의 참고 사진도 읽음
  const lookIds = [...new Set([...info.values()].map((f) => f.look).filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x) && !info.has(x)))];
  for (const r of await readInfo(lookIds)) info.set(r.id, r);
  // #229: 보는 사람이 열 수 없는 참고 사진(부서·팀 자료 등)은 이름·링크를 빼고 '볼 권한 없음' — 보는 사람을 모르면(정기 작업) 부서·팀 자료만 가림
  const seen = new Map<string, boolean>();
  if (viewer) { const L = await import('./library'); for (const id of new Set([...refs, ...lookIds].filter((x) => info.has(x)))) seen.set(id, await L.loadLibraryFile(viewer, id, 'meta').then(() => true, () => false)); }
  const canSee = (id: string) => seen.get(id) ?? info.get(id)?.scope !== 'team';
  const refName = (id: string, dflt: string) => (canSee(id) ? info.get(id)?.title || dflt : '부서·팀 자료(볼 권한 없음)');
  const refOf = (gid: string | null | undefined, ref?: string | null): PhotoRecordRow['ref'] => {
    const g = gid ? info.get(gid) : undefined; const id = ref ?? g?.look ?? null;
    if (!id || g?.source !== 'ai_ref') return undefined;
    const f = info.get(id); const ok = canSee(id); const kind = ref ? (g?.edit ? 'edit' : 'ref') : 'look';
    return { id: ok ? id : null, title: ok ? f?.title ?? null : null, kind, ...(f?.scope === 'team' ? { team: true } : {}), ...(ok ? {} : { hidden: true }) };
  };
  const row = (where: string, id: string | null, why: string, fix: string[] = [], scene = false, ref?: string | null): PhotoRecordRow => {
    const f = id ? info.get(id) : undefined; const rf = refOf(id, ref);
    return { where, id, title: f?.title ?? null, folder: f?.folder ?? null, space: f?.space ?? null, scene: scene || f?.source === 'video_frame', gen: f?.source === 'ai_ref', why, fix, ...smallOf(f?.vision), ...(rf ? { ref: rf } : {}) };
  };
  // #225 · #227 편집 모델로 만든 사진(meta.gen.edit)은 '글과 맞는 실사를 고쳐 씀' · #229 현장 사진 참고(meta.gen.look)
  const genWhy = (ref?: string | null, id?: string | null) => { const look = id ? info.get(id)?.look : null;
    return !ref ? (look ? `맞는 실사가 없어 현장 사진을 참고해 새로 그림 — 참고 현장 사진: ${refName(look, '현장 사진')}` : '맞는 실사가 없어 생성 — 글과 맞는 같은 브랜드 실사가 없어 글 내용으로 실사풍')
      : id && info.get(id)?.edit ? `글과 맞는 실사를 고쳐 씀(실사 편집) — 원본: ${refName(ref, '같은 브랜드 사진')}` : `실사가 모자라 생성 — 참고 실사: ${refName(ref, '같은 브랜드 사진')}`; };
  const out: PhotoRecordRow[] = [];
  const HOLD_WHY = (id: string, why?: string | null) => why === 'face' ? `직원 얼굴이 보여 원본은 안 씀(${info.get(id)?.title ?? '원본 사진'}) — [보정본으로 다시 만들기](사람 바꾸기)로 다른 사람으로 바꾼 사본을 이 자리에`
    : why === 'raw' ? `브랜드 키트가 원본을 안 씀(${info.get(id)?.title ?? '원본 사진'}) — [보정본으로 다시 만들기]로 광고 사진으로 새로 만들거나 강하게 보정한 사본을 이 자리에`
    : `다른 업체 이름이 보여 원본은 안 씀(${info.get(id)?.title ?? '원본 사진'}) — [보정본으로 다시 만들기]로 그 글자를 지운 사본을 이 자리에`;
  const NEED_WHY = '글과 맞는 실사 없음 — 생성 사진 자리(회사 설정 \'사진 생성\'이 켜져 있으면 글과 맞는 같은 브랜드 실사를 고쳐 채움 · 맞는 실사가 없으면 글 내용으로 새로 그림) · 이 장면 사진을 자료실에 올려도 됨'; // #227 // #225: D-27 은 12/03 승인으로 닫힘
  const SHOT_WHY = '글에 나온 기능의 앱·웹 화면 캡처(휴대폰·노트북 틀) — 자료실 «영상 화면 캡처»에서 글 낱말이 맞는 화면'; // #235
  const CAPTURE_WHY = '이 기능 화면 캡처 필요 — 글에 나온 기능 화면이 자료실 «영상 화면 캡처»에 없어 비워 둠(사진을 생성하지 않음). 그 화면을 올리고 [다시 그리기]';
  const CARD_WHY = '그 장 글과 맞는 사진이 없어 브랜드 색 글 카드(사진 칸 없음)';
  if (typeof vis.screenId === 'string') out.push(row('표지 화면', vis.screenId, SHOT_WHY));
  else if (!coverIds.length) out.push(row('표지', null, typeof vis.hold === 'string' ? HOLD_WHY(vis.hold, vis.holdWhy) : vis.need === 'gen' ? NEED_WHY : vis.need === 'capture' ? CAPTURE_WHY : vis.template ? '사진 없는 틀(브랜드 색)' : '맞는 바탕 사진이 없어 브랜드 색 바탕'));
  coverIds.forEach((id, k) => out.push(row(coverIds.length > 1 ? `표지 사진 ${k + 1}` : '표지', id, k === 0 && vis.gen ? genWhy(vis.ref, id) : info.get(id)?.source === 'ai_ref' ? '실사가 다 쓰여 전에 생성한 사진(실사 참고)' : '표지 바탕(글자 없는 실사 · 제목 낱말·브랜드가 맞는 사진부터)', k === 0 ? (vis.fix ?? []) : [], k === 0 && !!vis.scene, k === 0 && vis.gen ? vis.ref : null)));
  pages.forEach((p, k) => out.push(!p.photoId && p.screen ? row(`${k + 2}장`, p.screen, SHOT_WHY) : p.photoId ? row(`${k + 2}장`, p.photoId, p.gen ? genWhy(p.ref, p.photoId) : info.get(p.photoId)?.source === 'ai_ref' ? '실사가 다 쓰여 전에 생성한 사진(실사 참고)' : p.rel === 'weak' ? '관련 약함 — 글과 낱말이 맞는 사진이 없어 브랜드 사진으로 채움' : '그 장 글과 낱말이 맞는 사진', p.fix ?? [], !!p.scene, p.gen ? p.ref : null)
    : row(`${k + 2}장`, null, p.hold ? HOLD_WHY(p.hold, p.holdWhy) : p.need === 'gen' ? NEED_WHY : p.need === 'capture' ? CAPTURE_WHY : p.card ? CARD_WHY : p.text ? '그 장 글과 맞는 사진이 없어 사진 칸 없이 글·구조 장(면 배치)' : p.back ? '행동 장 — 이 글 사진을 흐리고 어둡게 깐 바탕(얼굴·글자 안 보임, 글자 읽히게)' : p.ctaCard ? '행동 장 — 사진 없이 브랜드 문의 카드(포인트 색 면 + 문의 단추)' : p.role === 'cta' ? '행동 장 — 글자만(연락처·저장 권유)' : '쓸 실사가 남지 않아 브랜드 색 바탕')));
  bodyIds.forEach((id, k) => { const f = info.get(id); if (f && f.source !== 'ai') out.push(row(`본문 사진 ${k + 1}`, id, id in bodyGen ? genWhy(bodyGen[id], id) : f.source === 'ai_ref' ? '실사가 다 쓰여 전에 생성한 사진(실사 참고)' : '블로그 본문 — 원고가 장면 순서로 고른 실사', [], false, id in bodyGen ? bodyGen[id] : null)); });
  // 329차: AI 사진·글 대조 결과를 칸마다 '까닭' 뒤에 — 맞음/무난함/안 맞음(근거)
  const audit = q?.photoAudit; const VL: Record<string, string> = { ok: '맞음', weak: '무난함', mismatch: '안 맞음' };
  // #257(데스크톱 12/08: c1d60e88 새 판(v12)인데 대조가 예전 'weak' 7개 그대로): 대조 결과가 지금 판 것이 아니면 칸에 붙이지 않음(정기 실행이 새 판을 다시 대조)
  if (audit && Array.isArray(audit.rows) && (version == null || audit.version == null || Number(audit.version) === version)) { const by = new Map((audit.rows as { where: string; verdict: string; why?: string }[]).map((x) => [x.where, x])); for (const r of out) { const a = by.get(r.where); if (a) r.why = `${r.why} · AI 대조: ${VL[a.verdict] ?? a.verdict}${a.why ? `(${a.why})` : ''}`; } }
  for (const r of out) if (r.fix.includes(FACE_FIX)) r.face = 'masked';
  return [...out, ...scenes];
}
/**
 * 314차(로컬 11/01 ②: '사진 영상 판 장면 사진 id·이름과 얼굴 처리(가림/뺌)를 남겨 주세요 — 영상 디코딩 없이 사진만 열어 ①얼굴 ④같은 날 첫 장면 확인'):
 * 이 글의 마지막 사진 영상 의뢰(reuse.photos 순서 = 장면 순서)에서 장면마다 쓴 사진 + 얼굴 때문에 뺀 사진(reuse.faceDropped)
 */
async function sceneRecord(tenant: string, contentId: string): Promise<PhotoRecordRow[]> {
  const sql = db();
  const [b] = await sql<{ reuse: { photos?: unknown; faceDropped?: unknown } | null }[]>`select result->'reuse' as reuse from mkt_briefs
    where tenant = ${tenant} and content_id = ${contentId} and result->'reuse'->>'slideshow' = 'true' order by created_at desc limit 1`;
  const ok = (v: unknown) => (Array.isArray(v) ? v : []).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  const used = ok(b?.reuse?.photos); const gone = ok(b?.reuse?.faceDropped);
  if (!used.length && !gone.length) return [];
  type F = { id: string; title: string; folder: string; space: string; source: string | null; of: string | null; vision: unknown };
  const look = async (ids: string[]) => new Map((ids.length ? await sql<F[]>`select id::text, coalesce(nullif(title, ''), file_name) as title, folder, space, source, meta->>'of' as of, vision
    from library_files where id = any(${ids}::uuid[]) and tenant = ${tenant}` : []).map((r) => [r.id, r]));
  const info = await look([...used, ...gone]);
  const origs = await look([...new Set([...info.values()].map((f) => f.of).filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x)))]);
  const base = (where: string, id: string, why: string, face?: 'masked' | 'dropped'): PhotoRecordRow => {
    const f = info.get(id);
    return { where, id, title: f?.title ?? null, folder: f?.folder ?? null, space: f?.space ?? null, scene: f?.source === 'video_frame', gen: f?.source === 'ai_ref', why, fix: face === 'masked' ? [FACE_FIX] : [], ...(face ? { face } : {}), ...smallOf(f?.vision) };
  };
  const out = used.map((id, k) => {
    const f = info.get(id); const first = k === 0 ? '첫 장면 · ' : '';
    if (f?.source === 'mosaic') return base(`영상 장면 ${k + 1}`, id, `${first}얼굴 가린 사본으로 넣음(원본: ${(f.of && origs.get(f.of)?.title) || '지워진 사진'})`, 'masked');
    const v = f?.vision as { faces?: boolean } | undefined;
    return base(`영상 장면 ${k + 1}`, id, `${first}${!visionOk(f?.vision) ? '실사 — 사진 AI 설명 전이라 얼굴 여부 확인 못함' : v?.faces ? '실사 — 얼굴 있음(가린 사본 없이 들어감, 확인 필요)' : '실사 — 얼굴 없음'}`);
  });
  for (const id of gone) out.push(base('영상에서 뺀 사진', id, '고른 사진이지만 얼굴 자리를 모르거나(가릴 수 없음) 제목의 시설이 아니거나 글에 없는 다른 시설·내용을 모르는 사진이라 영상에서 뺌', 'dropped')); // 321·323차: 얼굴 말고도 시설·내용 규칙으로 뺀 사진이 여기 옴 · 자동으로 고를 땐 후보에서 애초에 빠져 기록 없음
  return out;
}
/** 사진 한 장의 출처(영상 장면 사진인지) */
async function sourceOf(id: string) {
  const [r] = await db()<{ source: string | null }[]>`select source from library_files where id = ${id}`;
  return r?.source ?? null;
}
/** 188차 #621 시안 기록: quality.visual 에 덧붙일 표지 사진 보정·영상 장면 표시 */
/** 12/03: 판 메모 — 면 배치 표지에 사진을 못 넣은 까닭 */
/** #224: 표지에 사진이 없을 때 — 사람이 고른 사진을 못 쓴 까닭 한 줄 */
export const skippedNote = (d: { photoId?: string | null; skipped?: PickSum | null }) => (!d.photoId && d.skipped && Object.keys(d.skipped.why).length ? ` · 광고에 쓸 사진(사람이 고름) ${d.skipped.n}장을 표지에 못 씀: ${pickWhyText(d.skipped)}` : '');
export const coverNote = (d: { hold?: string | null; holdWhy?: HoldWhy | null; need?: NeedKind | null; photoId?: string | null; skipped?: PickSum | null; screenId?: string | null }) => skippedNote(d) + (d.hold ? (d.holdWhy === 'face' ? ' · 표지 사진: 직원 얼굴이 보여 원본은 안 씀(보정본으로 다시 만들기에서 다른 사람으로 바꾼 사본을 넣음)' : d.holdWhy === 'raw' ? ' · 표지 사진: 브랜드 키트가 원본을 안 씀(보정본으로 다시 만들기에서 새로 만들거나 강하게 보정한 사본을 넣음)' : ' · 표지 사진: 다른 업체 이름이 보여 원본은 안 씀(보정본으로 다시 만들기에서 지운 사본을 넣음)') : d.need === 'gen' ? ' · 표지 사진: 글과 맞는 실사 없음(생성 사진 자리)' : d.need === 'capture' ? ' · 표지: 이 기능 화면 캡처 필요(생성하지 않음 — 자료실 «영상 화면 캡처»에 올려 주세요)' : d.screenId ? ' · 표지: 글에 나온 기능 화면 캡처' : '');
export const coverMark = (d: { tone?: string | null; toneNo?: number | null; photoFix?: string[]; scene?: boolean; gen?: boolean; plain?: boolean; hold?: string | null; holdWhy?: HoldWhy | null; need?: NeedKind | null; coverText?: { head?: string; sub?: string; kicker?: string }; skipped?: PickSum | null; screenId?: string | null }) => ({ ...(d.tone ? { tone: d.tone } : {}), ...(d.tone && typeof d.toneNo === 'number' ? { toneNo: d.toneNo } : {}), ...(d.screenId ? { screenId: d.screenId } : {}), ...(d.skipped?.n ? { skipped: d.skipped } : {}), ...(d.coverText?.head ? { coverText: d.coverText } : {}), ...(d.hold && d.holdWhy ? { holdWhy: d.holdWhy } : {}), ...(d.photoFix?.length ? { fix: d.photoFix } : {}), ...(d.scene ? { scene: true } : {}), ...(d.gen ? { gen: true } : {}), ...(d.plain ? { plain: true } : {}), ...(d.hold ? { hold: d.hold, ...(d.holdWhy ? { holdWhy: d.holdWhy } : {}) } : {}), ...(d.need ? { need: d.need } : {}) }); // 12/03: hold = 다른 업체 이름이 보여 보정 대기인 원본 · need 'gen' = 글과 맞는 실사가 없어 생성 사진 자리
/**
 * 295차 #835(대표 10/31 '배경 단색에 글자 하나 툭 놓고 단조롭다 — 레퍼런스대로'): 인스타·페이스북 피드·스토리 표지가 단색 바탕 + 글자뿐이면 승인함에 올리지 않음(수정 요청 + 이 줄).
 * 같은 브랜드 실사를 참고해 표지 사진을 생성(회사 설정 photo_gen — 정기 실행)하면 그 줄을 지우고 승인 대기로. 블로그 대표 이미지는 본문 사진 규칙(3장)으로 따로 봄
 */
export { PLAIN_ISSUE };
export const plainCoverOf = (c: { channel: string; kind?: string | null }) => c.channel !== 'blog' && (c.kind === 'feed' || c.kind === 'story');
/** 표지 단색 여부에 맞춰 검사 줄·통과·상태를 다시 맞춤(그 밖 검사 줄은 그대로) — 단색이 풀리고 남은 검사 줄이 없으면 수정 요청 → 승인 대기 */
export function plainStatus(c: { channel: string; kind?: string | null }, q: { passed?: boolean; issues?: string[] }, plain: boolean, status: string) {
  const rest = (q.issues ?? []).filter((x) => x !== PLAIN_ISSUE);
  const on = plain && plainCoverOf(c);
  const issues = on ? [...rest, PLAIN_ISSUE] : rest;
  const passed = on ? false : q.passed === false && (q.issues ?? []).includes(PLAIN_ISSUE) && !rest.length ? true : q.passed !== false;
  const next = on && status === 'pending' ? 'changes' : !on && status === 'changes' && passed ? 'pending' : status;
  return { issues, passed, status: next };
}
/**
 * #223 F(데스크톱 12/04 — 대표 '검수를 안 한 것 같다'): 승인 대기에 올리기 전 사진 검사. 걸리면 승인 대기 대신 수정 요청(검사 줄 하나 — '사진 검사: …').
 *  ① 작업 기록(청소·수리·점검)·테이프·종이 안내문·다른 회사 화면(사람이 [광고에 씀]으로 고른 사진은 통과) ② 사람이 고른 사진만 쓰는 브랜드(기본)에서 고르지 않은 사진
 *  ③ 사람이 나오는 원본(보정 전) ④ 같은 영상 장면·같은 사진 반복 ⑤ 같은 행동(청소 등) 장면 2장 이상 ⑥ 피드·스토리: 사진 틀인데 사진 없이 글자만 · 사진 칸이 빈 장(생성·보정 대기)
 *  ⑦ 표지 작은 글이 큰 제목을 되풀이. 서버가 그린 시안만 봄(사람이 붙인 시안은 사람이 본 것)
 */
export const GATE_PREFIX = '사진 검사: ';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type OrigRow = { id: string; source: string | null; title: string; folder: string | null; tags: string[] | null; vision: unknown; approved: boolean; grp: string };
/** 칸에 붙은 사진 id(얼굴 가린 사본이면 원본) → 원본 사진 정보 */
async function originals(tenant: string, ids: string[]): Promise<Map<string, OrigRow>> {
  const ok = [...new Set(ids.filter((x) => UUID.test(x)))];
  if (!ok.length) return new Map();
  const sql = db();
  const m = await sql<{ id: string; source: string | null; of: string | null }[]>`select id::text, source, meta->>'of' as of from library_files where tenant = ${tenant} and id = any(${ok}::uuid[])`;
  const to = new Map(m.map((r) => [r.id, r.source === 'mosaic' && r.of && UUID.test(r.of) ? r.of : r.id]));
  const rows = await sql<OrigRow[]>`select id::text, source, coalesce(nullif(title, ''), file_name) as title, folder, tags, vision, ${approvedSql(sql)} as approved, coalesce(${grpSql(sql)}, id::text) as grp
    from library_files where tenant = ${tenant} and id = any(${[...new Set(to.values())]}::uuid[])`;
  const by = new Map(rows.map((r) => [r.id, r]));
  return new Map([...to].flatMap(([id, o]) => { const r = by.get(o); return r ? [[id, r] as const] : []; }));
}
/** 사람이 나오는 원본 — 보정본·생성 사진·그린 그림·앱 화면이 아닌 실사에 얼굴이나 사람이 보임 */
const peopleOriginal = (r: { source?: string | null; folder?: string | null; vision?: unknown }) => !['ai_retouch', 'ai_ref', 'ai'].includes(r.source ?? '') && !isCapture(r) && visionOk(r.vision)
  && ((r.vision as { faces?: boolean }).faces === true || r.vision.people > 0);
/** 사진 한 장의 문제(없으면 null) — 사람이 고르지 않은 작업 기록·테이프·다른 회사 화면 · 고른 사진만 쓰는 브랜드의 고르지 않은 사진·사람이 나오는 원본 */
function photoProblem(r: OrigRow, rule: PhotoRule): string | null {
  if (r.source === 'ai') return null; // 서버가 그린 도표형 카드
  const w = r.approved ? null : photoWarn(r, rule.ours ?? rule.own);
  if (w) return WARN_LABEL[w];
  if (isCapture(r)) return null; // #235: 우리 앱·웹 화면 캡처는 사람이 고르지 않아도 씀(다른 회사 화면은 위에서 걸림)
  if (rule.pick !== 'approved') return null;
  if (!r.approved) return '사람이 [광고에 씀]으로 고르지 않은 사진';
  if (peopleOriginal(r)) return '사람이 나오는 원본(사람 바꾸기 보정 전)';
  return null;
}
export async function photoGate(c: { tenant: string; brand_id?: string | null; channel: string; kind?: string | null }, media: string[], visual: any, pages: CardPage[] | null | undefined): Promise<string | null> {
  if (!visual || visual.by !== 'server') return null;
  const blog = c.channel === 'blog';
  const cover: string[] = (Array.isArray(visual.photoIds) && visual.photoIds.length ? visual.photoIds : visual.photoId ? [visual.photoId] : []).map(String);
  const tail: string[] = blog ? media.slice(1).map(String) : (pages ?? []).map((p) => p.photoId).filter((x): x is string => !!x);
  const slots = [...cover, ...tail];
  const bad: string[] = [];
  if (!blog && visual.template) {
    const F = await import('./mktFeedTemplates');
    const need = (F.FEED_TEMPLATES as Record<string, { need: string | null }>)[visual.template]?.need ?? null;
    // 사진 틀(사진·4분할·면 배치)인데 사진이 하나도 없을 때만 — 브랜드가 고른 글자·도표 틀(제목형·목록·가격 등)은 원래 사진 없음
    if (!slots.length && ['photo', 'photos4'].includes(need ?? '')) bad.push('사진 틀인데 사진 없이 글자만 있는 카드뿐');
    // 단색 표지(295차 #835)는 이미 '표지 사진 필요'로 수정 요청에 남고 빈 칸 채우기를 기다림 — 같은 사유를 두 번 쓰지 않음
    const blank = visual.plain && plainCoverOf({ channel: c.channel, kind: c.kind ?? null }) ? 0 : (pages ?? []).filter((p) => !p.photoId && (p.need === 'gen' || !!p.hold)).length + (!cover.length && (visual.need === 'gen' || typeof visual.hold === 'string') ? 1 : 0);
    if (blank) bad.push(`사진 칸이 빈 장 ${blank}장(생성·보정 대기)`);
  }
  // #235(대표 12/05 저녁 '워크인 = 글에 나온 기능 화면 — 없으면 생성하지 말고 비워 두고 알려 달라'): 화면 캡처가 필요한 칸
  const caps = blog ? 0 : (pages ?? []).filter((p) => !p.photoId && !p.screen && p.need === 'capture').length + (visual.need === 'capture' && !visual.screenId ? 1 : 0);
  if (caps) bad.push(`이 기능 화면 캡처 필요 ${caps}장(생성하지 않음)`);
  const ct = visual.coverText as { head?: string; sub?: string; kicker?: string } | undefined;
  if (ct?.head && ((ct.sub && repeats(ct.sub, ct.head)) || (ct.kicker && repeats(ct.kicker, ct.head)))) bad.push('표지 작은 글이 큰 제목을 되풀이');
  if (slots.length) {
    const [info, rule] = await Promise.all([originals(c.tenant, slots), photoRule(c.tenant, c.brand_id)]);
    const probs = new Map<string, number>(); const grp = new Map<string, number>(); const act = new Map<string, number>();
    const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
    for (const id of slots) {
      const r = info.get(id); if (!r || r.source === 'ai') continue;
      const p = photoProblem(r, rule); if (p) add(probs, p);
      add(grp, r.grp); const a = photoAction(r); if (a) add(act, a);
    }
    for (const [p, n] of probs) bad.push(`${p} ${n}장`);
    const sameGrp = [...grp.values()].filter((n) => n > 1).reduce((a, n) => a + n, 0);
    if (sameGrp) bad.push(`같은 영상 장면·같은 사진 ${sameGrp}장`);
    for (const [a, n] of act) if (n > 1) bad.push(`같은 행동(${a}) 장면 ${n}장`);
  }
  return bad.length ? `${GATE_PREFIX}${bad.join(' · ')} — ${bad.length === 1 && caps ? '자료실 «영상 화면 캡처»에 그 기능 화면을 올린 뒤 [다시 그리기]로 채웁니다' : '사람이 [광고에 씀]으로 고른 사진(또는 보정본)으로 바꾼 뒤 승인함에 올립니다'}` : null;
}
/** 검사 결과로 검사 줄·통과·상태를 다시 맞춤 — 걸리면 승인 대기 → 수정 요청, 검사 줄만 남아 있다 풀리면 수정 요청 → 승인 대기(plainStatus 와 같은 꼴) */
export function withGate(q: { passed?: boolean; issues?: string[] }, gate: string | null, status: string) {
  const had = (q.issues ?? []).some((x) => x.startsWith(GATE_PREFIX));
  const rest = (q.issues ?? []).filter((x) => !x.startsWith(GATE_PREFIX));
  const passed = gate ? false : had && !rest.length ? true : q.passed !== false;
  const next = gate && status === 'pending' ? 'changes' : !gate && had && status === 'changes' && passed ? 'pending' : status;
  return { issues: gate ? [...rest, gate] : rest, passed, status: next };
}
/**
 * #223 A(데스크톱 12/04: 사진을 지적한 수정본도 블로그 본문 11장이 그대로 — bodyKeep): 사진 지적 수정 = 블로그 본문 사진을 단락마다 다시 고름.
 *  지적한 번호('사진 2'·'2번 사진')의 사진, 번호가 없으면 예전 본문 사진 모두 + 그와 같은 영상 장면 + 검사(photoProblem)에 걸리는 사진 + 같은 영상·같은 행동 두 번째부터를 뺌.
 *  뺀 자리의 '[사진 n]' 줄은 그 앞 단락 글로 새로 고르고(한 영상·한 행동에서 1장) 설명 줄을 새 사진의 AI 설명으로 — 맞는 사진이 없으면 그 줄을 지움
 */
export async function repickBlogBody(c: Content, body: string, oldIds: string[], comment: string, exclude: Set<string> = new Set()): Promise<{ body: string; ids: string[]; changed: number }> {
  const nums = new Set<number>();
  for (const m of comment.matchAll(/사진\s*(\d{1,2})(?!\d|\s*장)|(\d{1,2})\s*번\s*(?:째\s*)?사진/g)) nums.add(Number(m[1] ?? m[2]));
  const [info, rule] = await Promise.all([originals(c.tenant, oldIds), photoRule(c.tenant, c.brand_id)]);
  const pointed = new Set(nums.size ? oldIds.filter((_, k) => nums.has(k + 1)) : oldIds);
  const badGrp = new Set([...pointed].map((id) => info.get(id)?.grp).filter((x): x is string => !!x));
  const seen = { grp: new Set<string>(), act: new Set<string>() };
  const keepOk = (id: string) => {
    const r = info.get(id); if (!r || pointed.has(id) || badGrp.has(r.grp) || photoProblem(r, rule)) return false;
    const a = photoAction(r); if (seen.grp.has(r.grp) || (a && seen.act.has(a))) return false;
    seen.grp.add(r.grp); if (a) seen.act.add(a); return true;
  };
  const [b] = c.brand_id ? await db()<{ name: string }[]>`select name from mkt_brands where id = ${c.brand_id}` : [];
  const brand = (b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  const others = otherBrandNames(await otherBrands(c.tenant, c.brand_id, { site: false })).filter((x) => x !== brand);
  const used = new Set([...exclude, ...oldIds, ...(await nearUsed(c).catch(() => new Set<string>()))]);
  const pool = await loadPool(c);
  const lines = body.split('\n'); const out: string[] = []; const ids: string[] = []; let changed = 0;
  const kept = new Map<number, string>(); // 먼저 남길 사진을 정해 seen 을 채움(새로 고를 사진이 남길 사진과 같은 영상·행동이 안 되게)
  lines.forEach((l, k) => { const m = l.trim().match(PHOTO_LINE); const id = m && !m[1] ? oldIds[Number(m[2]) - 1] : undefined; if (id && keepOk(id)) kept.set(k, id); });
  const one = (x: string) => x.replace(/\s+/g, ' ').trim();
  for (let k = 0; k < lines.length; k++) {
    const m = lines[k].trim().match(PHOTO_LINE);
    if (!m) { out.push(lines[k]); continue; }
    const keep = kept.get(k);
    if (keep && !ids.includes(keep)) { ids.push(keep); out.push(`[사진 ${ids.length}] ${m[3]}`.trim()); continue; }
    changed++;
    const before: string[] = []; // 그 사진 앞 단락(소제목까지, 사진 줄 빼고 6줄)
    for (let j = k - 1; j >= 0 && before.length < 6; j--) { const t = lines[j].trim(); if (!t || PHOTO_LINE.test(t)) { if (before.length && !t) break; continue; } before.unshift(t); if (/^■/.test(t)) break; }
    const ranked = await rankPhotos(c, brand, others, before.join(' ') || body, used, 'body', pool);
    const pick = ranked.find((r) => !badGrp.has(r.grp) && !seen.grp.has(r.grp) && !(r.act && seen.act.has(r.act)));
    if (!pick) continue; // 맞는 사진이 없으면 그 줄을 지움
    ids.push(pick.id); used.add(pick.id); seen.grp.add(pick.grp); if (pick.act) seen.act.add(pick.act);
    const v = visionOk(pick.vision) ? pick.vision : null;
    out.push(`[사진 ${ids.length}] ${cutAt(one(v?.caption || pick.description || pick.title.replace(/\.[a-z0-9]{2,5}$/i, '')), 60)}`.trim());
  }
  return { body: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), ids, changed };
}

/**
 * 요청 C §3-1(대표 10/25 22:20 #644, 결정 15-11): 피드 = 카드뉴스 3~5장(표지 → 문제 → 해결 → 근거 → 행동) · 스토리 = 3~5프레임(질문 → 답 → 행동).
 * 표지 뒤 장은 원고 AI 의 slides/frames 로, 없으면(예전 글·형식 깨짐) 본문 줄로 만든다. 모두 서버가 브랜드 색 바탕(행동 장은 검정)으로 그림 — 크레딧 0
 */
export type CardPage = { role: 'problem' | 'solution' | 'proof' | 'cta' | 'frame'; title: string; body: string; photoId?: string | null; rel?: 'weak'; pool?: number; fix?: string[]; scene?: boolean; gen?: boolean; ref?: string | null; back?: string | null; /** #259 사진 없는 행동 장을 브랜드 문의 카드로 그림 */ ctaCard?: boolean; /** #276 글 카드·문의 카드를 그린 글 규칙 판(다시 그리기는 이 판보다 옛 장만 다시 그림) */ tr?: number; /** 로컬 12/14 2차: 화면 캡처 장을 그린 규칙 판(SHOT_RULES — 상태 표시줄 가림) */ sr?: number;
  /** 12/03 면 배치: hold = 글과 맞지만 다른 업체 이름이 보여 원본을 안 쓴 사진(보정본으로 이 자리에) · need 'gen' = 상황 장인데 맞는 실사가 없음(생성 사진 자리, 표시만) · text = 일부러 글·구조 장(사진 생성으로 채우지 않음) */
  hold?: string | null; holdWhy?: HoldWhy; need?: NeedKind; text?: boolean;
  /** #235 screen = 그 장에 넣은 앱·웹 화면 캡처(자료실 id) · shot = 캡처 모양(tall 휴대폰 · wide 노트북) · card = 맞는 사진이 없어 브랜드 색 글 카드(예전엔 장을 뺌) */
  screen?: string | null; shot?: 'tall' | 'wide'; card?: boolean;
  /** #280 ③(데스크톱 12/10) 원고 AI 가 장마다 쓴 '사진 장면 한 줄'(장소·사물·누가 무엇을 하는지) — 빈 칸 생성 사진의 '보여 줄 장면'·검사 기준 */
  see?: string }; // holdWhy 'face' = 12/03 직원 얼굴이 보여 보정 대기(사람 바꾸기) · 없으면 다른 업체 이름 // back = 310차 행동 장에 흐리게 깐 사진 · photoId = 171차 그 장에 깐 실사(없으면 색 바탕) · rel 'weak' = 180차 글과 낱말이 안 맞는 사진(관련 약함) · pool = 고를 때 쓸 수 있던 실사 후보 수 · fix = 188차 보정(밝기·대비·확대·선명) · scene = 188차 영상 장면 사진
/** 표지 포함 장 수 */
export const PAGES_MIN = 3, PAGES_MAX = 5;
const PAGE_ROLES = ['problem', 'solution', 'proof', 'cta'];
const oneLine = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const HASHTAG_LINE = /^(?:#[^\s#]+\s*)+$/;
/** 원고 AI 가 준 slides(피드: role·title·body) / frames(스토리: title·body) → 장 목록. 표지(cover) 역할은 뺌(표지는 첫 줄·제목으로 따로 그림) · 제목 24자 · 본문 3줄×36자 */
/** M2(데스크톱 12/09 라5: '…'로 잘린 제목이 그림에 그대로): 장 제목이 길면 자르지 않고 낱말 경계에서 나눠 남은 말은 본문 첫 줄로 — '…' 없음 */
export function splitHead(s: string, n: number): [string, string] {
  const t = s.replace(/\s+/g, ' ').trim(); if ([...t].length <= n) return [t, ''];
  const [a, b] = splitNatural(t, n); if (!a.endsWith('…')) return [a, b];
  const head = [...t].slice(0, n + 1).join(''); const k = head.lastIndexOf(' ');
  if (k >= n * 0.4) return [t.slice(0, k).trim(), t.slice(k + 1).trim()];
  return [[...t].slice(0, n).join(''), [...t].slice(n).join('').trim()];
}
/** 같은 말인지(앞 12글자·포함) — 잘린 글('…')도 같은 줄로 봄 */
const norm = (s: string) => s.replace(/…$/, '').replace(/[\s.,!?·~]/g, '');
export const sameLine = (a: string, b: string) => { const x = norm(a), y = norm(b); if (!x || !y) return false; const n = Math.min(12, x.length, y.length); return x === y || (n >= 6 && x.slice(0, n) === y.slice(0, n)) || (Math.min(x.length, y.length) >= 6 && (x.includes(y) || y.includes(x))); };
/** #280 ③ 사진 장면 한 줄 — 한 줄·120자 안 · 글자가 없으면 버림 */
export const seeOf = (x: unknown) => { const t = oneLine(x).slice(0, 120); return /[가-힣A-Za-z]{2}/.test(t) ? t : ''; };
/** #280 ③ 표지 장면 한 줄 — 피드 slides 의 cover · 스토리는 첫 프레임 */
export function coverSeeOf(raw: unknown, story: boolean): string {
  if (!Array.isArray(raw)) return '';
  const o = (story ? raw[0] : raw.find((x) => x && typeof x === 'object' && oneLine((x as Record<string, unknown>).role).toLowerCase() === 'cover')) as Record<string, unknown> | undefined;
  return o && typeof o === 'object' ? seeOf(o.see) : '';
}
export function pagesFrom(raw: unknown, story: boolean): CardPage[] {
  if (!Array.isArray(raw)) return [];
  const out: CardPage[] = [];
  for (const [k, x] of raw.entries()) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const r = oneLine(o.role).toLowerCase();
    if (r === 'cover' || (story && k === 0 && raw.length >= 2)) continue; // 피드는 role cover · 스토리는 첫 프레임이 표지(본문 첫 줄로 따로 그림)
    const lines = String(o.body ?? '').split('\n').map((l) => l.trim()).filter(Boolean).reduce<string[]>((a, l) => { if (a.length && /^(?:\d{1,2}[.)]|[①-⑳]|[-•·▪])$/.test(a[a.length - 1])) a[a.length - 1] = `${a[a.length - 1]} ${l}`; else a.push(l); return a; }, []); // 데스크톱 12/09: '1.' 한 줄 + 내용 줄은 한 줄로
    let t0 = oneLine(o.title).replace(/…$/, '').trim(); if (!/[가-힣A-Za-z]/.test(t0)) t0 = ''; // M2 라3: 숫자·기호만 있는 제목('01')은 제목이 아님
    const [title, more] = splitHead(t0 || lines.shift() || '', 24);
    if (!title) continue;
    // #280(데스크톱 12/10 #279: 질문 넷에 답 셋) 짧은 목록 줄(28자 안)이 넷이면 넷 모두 — 그 밖엔 3줄
    const all = [more, ...lines].filter(Boolean);
    const body = all.slice(0, all.length >= 4 && all.slice(0, 4).every((l) => [...l].length <= 28) ? 4 : 3).map((l) => cutAt(l, 36));
    if (out.some((p) => sameLine(p.title, title) && (!body.length || sameLine(p.body, body.join(' '))))) continue; // 앞 장과 같은 말 되풀이는 뺌
    // 데스크톱 12/09 #267: 번호·기호만 남았거나 글자가 몇 자 안 되는 장('1.'·'2. 시설')은 따로 그리지 않고 앞 장 본문 끝에 붙임 — 제목만 있는 짧은 문제 제기 장('주차 자리 찾기 어렵죠')은 그대로
    const words = `${title} ${body.join(' ')}`.replace(/(?:^|\s)(?:\d{1,2}[.)]|[①-⑳]|[-•·▪])(?=\s|$)/g, ' ').replace(/[^가-힣A-Za-z0-9]/g, '');
    const prev = out[out.length - 1];
    if (!story && words.length < 6 && r !== 'cta' && prev) { if (prev.body.split('\n').length < 3) prev.body = [prev.body, cutAt([title, ...body].join(' '), 36)].filter(Boolean).join('\n'); continue; }
    const see = seeOf(o.see);
    out.push({ role: story ? 'frame' : PAGE_ROLES.includes(r) ? (r as CardPage['role']) : 'solution', title, body: body.join('\n'), ...(see ? { see } : {}) });
    if (out.length >= PAGES_MAX - 1) break;
  }
  return out;
}
/**
 * 로컬 12/14 라(다짐 3장 = 표지 → 질문 → 저장, 본문 핵심 '본사 매주 점검·5개 부서·8단계'가 한 장도 안 그려짐): 본문에서 아직 안 쓴 사실 줄(질문·행동 권유·연락처·해시태그 빼고, 숫자가 든 줄 먼저)로 내용 장 1장 — 없으면 null
 * 12/14 2차(1cd10c3b: 2장이 solution 역할이라 '질문·행동 장뿐' 조건에 안 걸림): 안쪽 장이 질문·행동 장뿐이거나, 본문의 숫자·개수가 든 사실 줄이 어느 장에도 안 쓰였으면
 */
export function contentPageOf(pages: CardPage[], body: string, contact = ''): CardPage | null {
  const used = pages.flatMap((p) => [p.title, ...String(p.body ?? '').split('\n')]).filter(Boolean);
  const all = used.join(' ');
  const lines = body.split('\n').map((l) => l.trim()).filter((l) => l && !HASHTAG_LINE.test(l) && !/^스티커 제안\s*[:：]/.test(l) && !(contact && l.includes(contact))).map((l) => l.replace(/#[^\s#]+/g, '').trim()).filter(Boolean);
  lines.shift(); // 첫 줄(훅) = 표지
  const cands = lines.filter((l) => !/[?？]\s*$/.test(l) && !PHONE_IN.test(l) && !/(저장|팔로우|댓글|링크|프로필|DM|문의|상담)/.test(l) && l.replace(/[^가-힣A-Za-z0-9]/g, '').length >= 8);
  const isUsed = (l: string) => used.some((u) => sameLine(u, l));
  const facts = cands.filter((l) => !isUsed(l));
  const counted = (l: string) => /\d|[한두세네다섯]\s*(?:가지|단계|곳|개)/.test(l);
  // 숫자 낱말(5개·8단계·매주 …)이 이미 어느 장에 있으면 그 사실은 쓰인 것으로 봄(AI 가 장 글로 고쳐 쓴 경우)
  const shown = (l: string) => (l.match(/\d+\s*[가-힣]{0,2}/g) ?? []).some((t) => all.replace(/\s+/g, '').includes(t.replace(/\s+/g, '')));
  const missed = facts.filter((l) => counted(l) && !shown(l));
  const factPages = pages.some((p) => p.role === 'solution' || p.role === 'proof');
  if (factPages && (!missed.length || cands.some((l) => counted(l) && (isUsed(l) || shown(l))))) return null; // 숫자 든 사실이 한 장에라도 있으면 그대로
  const pool = factPages ? [...missed, ...facts.filter((l) => !counted(l))] : facts;
  if (!pool.length) return null;
  const ranked = [...pool.filter(counted), ...pool.filter((l) => !counted(l))];
  const [title, more] = splitHead(ranked[0], 24);
  return { role: 'solution', title, body: [more, ...ranked.slice(1, 3)].filter(Boolean).slice(0, 3).map((l) => cutAt(l, 36)).join('\n') };
}
const PHONE_IN = /(?:0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}|1[5-9]\d{2}[-.\s]?\d{4})/;
/** 내용 장을 넣을 자리: 행동 장 앞(장 수 자리가 없으면 질문 장이 둘 이상일 때 마지막 질문 장을 바꿈) — 못 넣으면 그대로 */
export function withContent(kind: string | null | undefined, ps: CardPage[], body: string, contact = ''): CardPage[] {
  if (kind === 'story' || !ps.length) return ps;
  const pg = contentPageOf(ps, body, contact); if (!pg) return ps;
  const out = [...ps]; const at = out.findIndex((p) => p.role === 'cta');
  if (out.length < PAGES_MAX - 1) { out.splice(at < 0 ? out.length : at, 0, pg); return out; }
  const q = out.map((p) => p.role).lastIndexOf('problem'); if (q < 0 || out.filter((p) => p.role === 'problem').length < 2) return ps;
  out[q] = pg; return out;
}
/** 그릴 장(표지 제외): AI 장이 있으면 그것(행동 장은 맨 뒤) · 표지 포함 3장이 안 되면 본문 줄 → 행동 장(연락처) 순서로 채움 */
export function pagesOf(kind: string | null | undefined, pages: CardPage[] | null | undefined, body: string, contact = '', core: string[] = []): CardPage[] {
  const story = kind === 'story';
  // M3 라4: 글 핵심(card.points)이 어느 장에도 없으면 핵심 장을 넣음 · 긴 글은 장을 하나 더(행동 장 앞) — 피드만
  const plan = (ps: CardPage[]): CardPage[] => (story || !core.length ? ps : planCore<CardPage>(ps, { core, bodyLines: body.split('\n').filter((l) => l.trim()).length, max: PAGES_MAX - 1,
    make: (t, b) => { const [title, more] = splitHead(t, 24); return { role: 'solution' as const, title, body: [more, ...b.split('\n')].filter(Boolean).slice(0, 3).map((l) => cutAt(l, 36)).join('\n') }; } }).pages);
  // 로컬 12/14 라: 본문 핵심이 어느 장에도 없으면 내용 장 1장을 행동 장 앞에(자리가 없으면 마지막 질문 장을 내용 장으로)
  const content = (ps: CardPage[]): CardPage[] => withContent(kind, ps, body, contact);
  const given = (pages ?? []).slice(0, PAGES_MAX - 1);
  const cta = given.filter((p) => p.role === 'cta').slice(0, 1); const rest = given.filter((p) => p.role !== 'cta');
  if (rest.length + cta.length >= PAGES_MIN - 1) return plan(content([...rest, ...cta]));
  const used = given.flatMap((p) => [p.title, ...p.body.split('\n')]).filter(Boolean); // M2 라3: 잘린 글('…')도 같은 줄로 보고 다시 쓰지 않음
  const lines = body.split('\n').map((l) => l.trim()).filter((l) => l && !HASHTAG_LINE.test(l) && !/^스티커 제안\s*[:：]/.test(l) && !(contact && l.includes(contact)) && !used.some((u) => sameLine(u, l))).map((l) => l.replace(/#[^\s#]+/g, '').trim()).filter(Boolean);
  if (!story) lines.shift(); // 피드는 첫 줄(훅)이 표지
  const fill: CardPage[] = [];
  for (let k = 0; k < lines.length && rest.length + fill.length + cta.length < PAGES_MIN - 1; k += 2) { const [t, more] = splitHead(lines[k], 24); fill.push({ role: story ? 'frame' : 'solution', title: t, body: [more, lines[k + 1] ?? ''].filter(Boolean).map((l) => cutAt(l, 36)).join('\n') }); }
  const out = [...rest, ...fill, ...cta];
  if (out.length < PAGES_MIN - 1 && !cta.length) out.push({ role: 'cta', title: story ? '더 알고 싶다면' : '궁금한 점은 편하게 물어보세요', body: contact || '프로필 링크에서 자세히 볼 수 있습니다' });
  // M2 라3(피드 3번째 장이 2번째 장의 잘린 문장을 '01' 카드로 되풀이): 남은 말이 없으면 같은 말을 되풀이하는 빈 장을 채우지 않음 — 장 수가 모자라면 수정 요청으로(장 수 규칙)
  return plan(content(out));
}
/** 브랜드 사실 카드의 연락처 줄(행동 장에 씀) */
async function contactOf(c: Pick<Content, 'brand_id'>) {
  const [b] = c.brand_id ? await db()<{ facts: unknown }[]>`select facts from mkt_brands where id = ${c.brand_id}` : [];
  return contactLine(factsOf(b?.facts));
}
async function brandDraw(c: Content) {
  const [b] = c.brand_id ? await db()<{ name: string; color: string | null; video: any; feed: any }[]>`select name, color, video, feed from mkt_brands where id = ${c.brand_id}` : [];
  const brand = (b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  const { libBytes } = await import('./mktVideo');
  const D = await import('./mktCarouselDraw'); const F = await import('./mktFeedTemplates');
  const [logo, font] = await Promise.all([libBytes(c.tenant, b?.video?.logoFileId, /^image\//).catch(() => null), libBytes(c.tenant, b?.video?.fontFileId, /font|\.(otf|ttf)$/i).catch(() => null)]);
  const kit = F.kitOf(b?.feed, await D.brandColorInfo(c.tenant, b), brand);
  return { brand, logo: logo?.data ?? null, font: font && /\.(otf|ttf)$/i.test(font.name) ? font.data : null, color: kit.from ? kit.bg : null, D, kit, F };
}
const safeTitle = (c: Pick<Content, 'title'>) => c.title.replace(/^\s*\[시험\]\s*/, '').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 50) || '자동 시안';
/** 171차(로컬 10/26 평가 ⓑ '본문 장이 전부 브랜드색 단색+글자'): 실사를 깔 장 — 172차 절반까지 →
 *  188차(대표 #695 '되도록 모든 화면에 실사'): 행동 장(카드뉴스 cta·스토리 마지막 행동 프레임 — 글자만 장)을 뺀 모든 장. 사진이 모자라면 있는 만큼(나머지는 색 바탕) */
/** 310차 보완(로컬 11/01 운영: [다시 그리기]는 표지만 새로 그려 행동 장 '저장해 두세요'가 검정 단색 그대로): 사진 없는 행동 장(카드뉴스 cta·스토리 마지막 프레임)만
 *  같은 글·같은 사진으로 다시 그려 흐린 사진 바탕을 깖(AI 비용 0). 흐릴 사진이 하나도 없으면(표지·장 모두 사진 없음) 그대로 — 그런 글은 장 수 규칙으로 이미 보류 */
/** #276 글 카드 글 규칙 판 — 글 카드·문의 카드 글 규칙(fixCount·quotePlan·ctaBodyParts 등)을 바꾸면 올림 → [다시 그리기]가 옛 장만 다시 그림 */
/** 로컬 12/14 2차(하이링크 c1d60e88 [다시 그리기]에 2·3·4장 그림이 예전 그대로 — 캡처 상태 표시줄 'SKT 4:51'이 남음): 화면 캡처 장 그리기 규칙 판 — 올리면 [다시 그리기]가 옛 판 캡처 장도 다시 그림 · 1 = 상태 표시줄 가림 */
export const SHOT_RULES = 1;
export const TEXT_RULES = 285; // 285(로컬 12/14 B — 대표 GPT 시안 선택): 글 카드·문의 카드 = 굵은 제목(900)·핵심 낱말 포인트 색·진행 막대·포인트 색 끝 장과 흰 문의 단추 · 284(로컬 12/14 다·나): 문의 카드 소제목의 전화번호는 아래 띠로·흐린 사진 바탕 없음 · 283(로컬 12/13 4차): 이어지는 말로 끝난 줄에 마침표 안 붙임 · 282(#245 로컬 12/13): 잘린 장 제목 되살리기·행동 장 요점 칸 되풀이 없음 · 281: 답 목록 순서대로 찾기·잘린 답은 온전한 문장 · 277: 줄어든 목록 되살리기·짧은 본문 크게 · 278: 개수 없는 답 목록도 글 전체 개수만큼 · 279: 번호 없는 문장 줄 답도
export async function redrawActionPages(c: Content & { quality?: any }, pages: CardPage[], tail: string[], actor?: SessionUser | null): Promise<{ tail: string[]; pages: CardPage[]; n: number; cards?: number; texts?: number; shots?: number }> {
  const none = { tail, pages, n: 0 };
  if (!pages.length || pages.length !== tail.length) return none;
  const story = c.kind === 'story';
  // #276(데스크톱 12/10 ed03ae42: [다시 그리기]에 3장 '네 가지'↔3칸·4장 한 문단·5장 '다짐' 한 낱말 그대로): 사진·캡처 없는 글 카드 장(글·구조 장·문의 카드)도 지금 글 규칙으로 다시 그림(같은 글·0원)
  const textCard = (p: CardPage) => !p.photoId && !p.screen && (!!p.card || !!p.ctaCard || p.need === 'gen' || p.need === 'capture') && p.tr !== TEXT_RULES; // 이미 지금 규칙으로 그린 장은 그대로
  // #245(로컬 12/13 v8: 키트 틀 [다른 틀로 다시 그리기]가 표지만 다시 그려 2장 화면 캡처 장의 잘린 제목 '…결재는 종이로…'가 그대로): 제목이 '…'로 잘린 장은 사진·캡처 장도 다시 그림(drawPages 가 게시 글로 되살림)
  // 마케팅 운영 12/13 2차 ④: 본문에 번호만 남은 줄('1.')·'…'로 잘린 줄이 있는 장도(옛 규칙으로 저장된 장 글) — drawPages 가 지금 규칙으로 고쳐 그림
  const cutTitle = (p: CardPage) => /…\s*$/.test(p.title ?? '') || brokenBody(p.body);
  const oldShot = (p: CardPage) => !p.photoId && !!p.screen && p.sr !== SHOT_RULES; // 로컬 12/14 2차: 옛 판 캡처 장(상태 표시줄 그대로)
  const idx = pages.map((p, k) => (textCard(p) || cutTitle(p) || oldShot(p) || (!p.photoId && !p.ctaCard && (p.role === 'cta' || (story && k === pages.length - 1)))) ? k : -1).filter((k) => k >= 0);
  // #259(데스크톱 12/08 워크인 a1e08f1c: 흐릴 사진이 없는 화면 브랜드는 검정 행동 장 그대로): 사진이 하나도 없어도 cta 장은 브랜드 문의 카드로 다시 그림
  if (!idx.length || !(pages.some((p) => p.photoId) || c.quality?.visual?.photoId || idx.some((k) => pages[k].role === 'cta' || textCard(pages[k]) || cutTitle(pages[k]) || oldShot(pages[k])))) return none;
  const copy: CardPage[] = pages.map((p) => ({ ...p }));
  const ids = await drawPages(c, copy, { actor, keep: true, only: new Set(idx) });
  const done = idx.filter((k) => (copy[k].ctaCard || textCard(pages[k]) || (cutTitle(pages[k]) && !cutTitle(copy[k])) || (oldShot(pages[k]) && copy[k].sr === SHOT_RULES)) && ids[k]);
  const fresh = idx.filter((k) => ids[k] && !done.includes(k)); // 다시 그렸지만 여전히 단색이면 그 파일은 지움(예전 파일 그대로)
  if (fresh.length) { const sql = db(); await sql`update library_files set deleted_at = now() where id in ${sql(fresh.map((k) => ids[k]))} and tenant = ${c.tenant}`.catch(() => {}); }
  if (!done.length) return none;
  return { tail: tail.map((id, k) => (done.includes(k) ? ids[k] : id)), pages: copy.map((p, k) => (done.includes(k) ? p : pages[k])), n: done.length, cards: done.filter((k) => copy[k].ctaCard).length, texts: done.filter((k) => (textCard(pages[k]) || cutTitle(pages[k])) && !oldShot(pages[k]) && pages[k].role !== 'cta').length, shots: done.filter((k) => oldShot(pages[k]) && pages[k].role !== 'cta').length };
}
/** 303차 #869: drawPages 가 사진이 없어 뺀 장 수(그 pages 배열 기준) — 판 메모에 '사진 없는 장 n장 뺌' */
const droppedPages = new WeakMap<CardPage[], number>();
export const droppedOf = (pages: CardPage[] | null | undefined) => (pages ? droppedPages.get(pages) ?? 0 : 0);
/** 대표 11/30 B: 뺀 장의 글(어떤 장면 사진이 모자랐는지) — 시안 '사진 모자람' 줄·자료 요청에 */
const droppedTitles = new WeakMap<CardPage[], string[]>();
export const PHOTO_SHORT = '사진 모자람 — ';
/** 장 수가 모자란 시안에 남기는 줄: 뺀 장 글 + 이 브랜드의 아직 안 쓴 실사 수 → 무엇을 올리면 되는지 */
export function photoShortIssue(pages: CardPage[] | null | undefined, story: boolean, unused?: number | null): string | null {
  const t = pages ? droppedTitles.get(pages) ?? [] : [];
  if (!t.length) return null;
  return `${PHOTO_SHORT}${story ? '프레임' : '카드'} 글과 맞는 이 브랜드 실사가 없어 ${t.length}장을 뺐습니다: ${t.map((x) => `「${cutAt(x, 20)}」`).join('·')}${typeof unused === 'number' ? ` · 아직 안 쓴 실사 ${unused}장` : ''} — 이 장면 사진을 자료실에 올리면 다시 채웁니다`;
}
export function photoSlots(pages: CardPage[], story = false): number[] {
  // 181차(로컬 10/26 14:00 ⓐ): 스토리 마지막 프레임은 행동 프레임(원고 규칙 = 문의·저장·프로필) — 카드뉴스 cta 장처럼 사진을 안 깖
  return pages.map((p, k) => (p.role === 'cta' || (story && k === pages.length - 1) ? -1 : k)).filter((k) => k >= 0);
}
/** 장 노트 — 실사를 깐 장 수 · 180차(로컬 10/26 13:25 ①): 고를 때 쓸 수 있던 후보 수(표지·가까운 글 사진 제외 뒤)와 글과 낱말이 안 맞는 '관련 약함' 장 수도 — 실사가 적은 게 사진 풀 부족인지 바로 보이게 */
export const photoNote = (pages: CardPage[] | null | undefined) => {
  const ps = pages ?? []; const k = ps.filter((p) => p.photoId && !p.gen).length; const weak = ps.filter((p) => p.photoId && !p.gen && p.rel === 'weak').length;
  const gens = ps.filter((p) => p.photoId && p.gen).length; // 189차: 실사 참고로 생성한 사진 장은 실사와 따로 셈
  const pools = ps.map((p) => p.pool).filter((n): n is number => typeof n === 'number');
  // 188차: 영상 장면 사진·보정(밝기·대비·확대) 장 수도 — 0 이면 안 붙임
  const scenes = ps.filter((p) => p.photoId && p.scene).length; const fixed = ps.filter((p) => p.photoId && p.fix?.length).length;
  const dropped = droppedOf(ps);
  const holds = ps.filter((p) => !p.photoId && p.hold && !p.holdWhy).length; const faceHolds = ps.filter((p) => !p.photoId && p.hold && p.holdWhy === 'face').length; const rawHolds = ps.filter((p) => !p.photoId && p.hold && p.holdWhy === 'raw').length; const needs = ps.filter((p) => !p.photoId && p.need === 'gen').length; const texts = ps.filter((p) => !p.photoId && !p.screen && p.text && p.need !== 'capture').length; // 12/03 면 배치
  const shots = ps.filter((p) => !p.photoId && p.screen).length; const caps = ps.filter((p) => !p.photoId && !p.screen && p.need === 'capture').length; const cards = ps.filter((p) => !p.photoId && !p.screen && p.card).length; // #235
  if (!k && !gens && !pools.length && !dropped && !holds && !faceHolds && !rawHolds && !needs && !texts && !shots && !caps && !cards) return '';
  return `(실사 ${k}장${gens ? ` · 생성 ${gens}장` : ''}${dropped ? ` · 사진 없는 장 ${dropped}장 뺌` : ''}${holds ? ` · 보정 대기 ${holds}장(다른 업체 이름)` : ''}${faceHolds ? ` · 보정 대기 ${faceHolds}장(직원 얼굴 → 사람 바꾸기)` : ''}${rawHolds ? ` · 보정 대기 ${rawHolds}장(원본 안 씀 → 새로 만들기·강하게 보정)` : ''}${needs ? ` · 생성 사진 자리 ${needs}장` : ''}${shots ? ` · 화면 캡처 ${shots}장` : ''}${caps ? ` · 화면 캡처 필요 ${caps}장` : ''}${cards ? ` · 글 카드 ${cards}장` : ''}${texts ? ` · 글·구조 장 ${texts}장` : ''}${pools.length ? ` · 후보 ${Math.max(...pools)}장` : ''}${weak ? ` · 관련 약함 ${weak}장` : ''}${scenes ? ` · 영상 장면 ${scenes}장` : ''}${fixed ? ` · 보정 ${fixed}장` : ''})`;
};
/** 표지 뒤 장들을 그려 자료실(마케팅/자동 시안)에 저장 → 파일 id(표지 다음 순서). 피드 1080×1350 · 스토리 1080×1920(위·아래 안전 영역 — 아래 답장 칸은 비움)
 *  171차 ⓑ: photoSlots 장에는 그 장 글과 맞는 실사(바탕 규칙 — 글자 없는 실사, 누운 사람·뒷모습·어두움 제외)를 깔고 글은 흰색(아래 그늘)·제목은 브랜드 색 상자.
 *  표지 사진(opts.exclude)·같은 브랜드 가까운 글(nearPosts)의 표지·장 사진은 안 씀. 쓴 사진은 page.photoId 에 적어 quality.pages 로 저장됨(다음 글에서 빼는 데 씀) */
export async function drawPages(c: Content, pages: CardPage[], opts: { actor?: SessionUser | null; exclude?: Set<string>; keep?: boolean; refill?: boolean; only?: Set<number> } = {}): Promise<string[]> {
  if (!pages.length) return [];
  const { brand, logo, font, color, D, kit, F } = await brandDraw(c);
  // 12/02 대표 '둘 다 진행': 브랜드 키트에서 '면 배치형(12/01 시안)'을 고른 브랜드의 피드는 2장부터도 면 배치(흐린 사진 바탕 없음) — 사진 칸은 앞 2장까지, 나머지는 글·구조 장
  const panel = c.kind !== 'story' && kit.templates.includes('panel');
  const story = c.kind === 'story'; const H = story ? 1920 : 1350;
  const actor = opts.actor ?? (await actorOf(c));
  if (!actor) throw badRequest('자료실에 저장할 사람이 없습니다(활성 계정 없음)');
  const { saveGeneratedFile } = await import('./library'); const { libBytes } = await import('./mktVideo');
  // #277(데스크톱 12/10 ed03ae42: 3장 '세 가지'+3칸인데 게시 글·표지·요약 상자는 넷): 장 목록이 제목 개수보다 적으면 게시 글의 그 목록으로 되살리고, 못 찾으면 제목 숫자를 칸 수로(요약 상자도 같은 제목을 씀)
  // #278(데스크톱 4판: 4장 '○○은 이렇게 답합니다' 답 3개 — 질문 넷): 제목에 개수가 없는 목록 장도 글 전체 개수(표지·다른 장 제목)만큼 게시 글의 같은 목록으로 되살림(못 찾으면 그대로)
  // #245(로컬 12/12 워크인 v7: 2장 제목 '업무는 메신저로 받고, 결재는 종이로…'가 저장된 장 글부터 잘려 있어 장·행동 장 칸 모두 잘린 채): 끝이 '…'인 장 제목은
  //  게시 글에서 그 줄을 찾아 온 문장으로(40자 안 — 그리기가 두 줄로 나눔) · 못 찾으면 '…'를 떼고 마지막 쉼표 앞까지
  if (pages.some((p) => /…\s*$/.test(p.title))) {
    const [v] = await db()<{ body: string }[]>`select body from mkt_versions where content_id = ${c.id} order by version desc limit 1`;
    for (const p of pages) if (/…\s*$/.test(p.title)) p.title = wholeTitle(p.title, v?.body ?? '');
  }
  // 마케팅 운영 12/13 2차 ④(다짐 체크리스트 장 '1.'·'2.'만 · 2장 '자주…'): 번호만 남은 줄은 내용 줄과 한 줄로(목록이 통째로 빠졌으면 게시 글의 번호 목록), 잘린 줄은 온 문장으로
  if (pages.some((p, k) => (!opts.only || opts.only.has(k)) && brokenBody(p.body))) {
    const [v] = await db()<{ body: string }[]>`select body from mkt_versions where content_id = ${c.id} order by version desc limit 1`;
    for (const [k, p] of pages.entries()) if ((!opts.only || opts.only.has(k)) && brokenBody(p.body)) p.body = tidyBody(p.body, v?.body ?? '', pages.filter((q) => q !== p).flatMap((q) => [q.title, ...String(q.body ?? '').split('\n')]));
  }
  const want = Math.max(countOf(String(c.title ?? '')), ...pages.map((p) => countOf(p.title)));
  const counted = pages.filter((p, k) => (!opts.only || opts.only.has(k)) && (countOf(p.title) >= 2 || (want >= 2 && quotePlan(p.body, 9).list)));
  if (counted.length) {
    const [v] = await db()<{ body: string }[]>`select body from mkt_versions where content_id = ${c.id} order by version desc limit 1`;
    for (const p of counted) {
      if (countOf(p.title) < 2) { const r = restoreList(p.title, p.body, v?.body ?? '', want); if (r) p.body = r; continue; }
      const r = restoreList(p.title, p.body, v?.body ?? ''); if (r) p.body = r; else { const q = quotePlan(p.body, 9); if (q.list && q.items.length >= 2 && countOf(p.title) > q.items.length) p.title = fixCount(p.title, q.items.length); }
    }
  }
  for (const [k, p] of pages.entries()) { if (opts.only && !opts.only.has(k)) continue; delete p.fix; if (!opts.keep && !opts.refill) { delete p.photoId; delete p.rel; delete p.pool; delete p.scene; delete p.gen; delete p.ref; delete p.hold; delete p.holdWhy; delete p.need; delete p.text; delete p.screen; delete p.shot; delete p.card; } } // 다시 그릴 때 예전 장의 사진 표시는 지우고 새로 고름 — keep(189차 생성 사진 채우기)은 장마다 정해 둔 사진 그대로
  // 287차 refill = 사진이 남은 장은 그대로 두고 사진을 뺀 장(흔들린 사진)만 새로 고름 — 남은 장 사진은 다시 안 씀
  const slots = photoSlots(pages, c.kind === 'story').filter((k) => !opts.refill || (!pages[k].photoId && !pages[k].screen)); // #235 화면 캡처 장도 남은 장 // 면 배치: 모든 장을 견줘 글과 맞는 장 2곳까지(12/03 — 예전엔 앞 2장)
  const { enhancePhoto, fixText } = await import('./mktPhotoFix');
  if (slots.length && !opts.keep) {
    const others = otherBrandNames(await otherBrands(c.tenant, c.brand_id, { site: false })).filter((n) => n !== brand);
    const exclude = new Set([...(opts.exclude ?? []), ...(await nearUsed(c)), ...(opts.refill ? pages.map((p) => p.photoId).filter((x): x is string => !!x) : [])]); // 188차: 같은 브랜드 가까운 12개 글 + 다른 브랜드 앞뒤 2일 글의 사진 빼기
    const cand = await loadPool(c);
    // 로컬 12/14 2차(하이링크 d828031c 표지·본문 3장 모두 생성 사진): 생성 사진(실사 참고 생성)은 한 글에 1장까지 — 표지가 생성 사진이면 장에는 안 씀(맞는 실사가 없으면 글 카드)
    const exIds = [...(opts.exclude ?? [])].filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    let genLeft = exIds.length && (await db()<{ n: number }[]>`select count(*)::int as n from library_files where tenant = ${c.tenant} and id = any(${exIds}::uuid[]) and source = 'ai_ref'`.catch(() => [{ n: 0 }]))[0]?.n ? 0 : 1;
    genLeft -= pages.filter((p, k) => p.gen && opts.refill && !slots.includes(k)).length;
    // #235(대표 12/05 저녁 '워크인은 앱·웹 화면을 최대한'): 기능 장은 그 기능 화면 캡처 먼저 — 화면 브랜드(워크인)는 모든 장, 장면 브랜드(하이링크)는 앱·웹 이야기 장만.
    //  캡처는 그 장 글과 낱말이 맞는 것만(표지·다른 장에 쓴 캡처 빼고) · 화면 브랜드에서 기능 장인데 맞는 캡처가 없으면 '이 기능 화면 캡처 필요'(생성·실사 안 씀 → 수정 요청 + 자료 요청)
    const rule = cand.rule ?? await photoRule(c.tenant, c.brand_id);
    const screenBrand = rule.src === 'screen';
    const sRows = screenBrand || rule.src === 'scenes' ? await shotRows(c.tenant) : [];
    const shotUsed = new Set([...(opts.exclude ?? []), ...pages.map((p) => p.screen).filter((x): x is string => !!x)]);
    const capLost: string[] = [];
    for (const k of slots) {
      const txt = `${pages[k].title} ${pages[k].body}`;
      if (!screenBrand && !appScene(txt)) continue;
      const [m] = sRows.length ? await matchShots(c.tenant, sRows, { brand, others, rule, text: txt, exclude: shotUsed, n: 1 }) : [];
      if (m) { pages[k].screen = m.id; pages[k].shot = m.wide ? 'wide' : 'tall'; shotUsed.add(m.id); } else if (screenBrand && appScene(txt)) { pages[k].need = 'capture'; capLost.push(pages[k].title); }
    }
    if (capLost.length) await (await import('./mktMaterials')).needMaterial(c as never, `이 기능 화면 캡처 필요 — ${story ? '스토리 프레임' : '카드뉴스 장'} 글에 나온 기능 화면이 자료실 «영상 화면 캡처»에 없습니다(사진을 생성하지 않음): ${capLost.map((x) => `「${cutAt(x, 20)}」`).join('·')}`).catch(() => null);
    const open = slots.filter((k) => !pages[k].screen && pages[k].need !== 'capture'); // 아래 실사 고르기는 남은 장만
    // 180차(로컬 10/26 13:25 ①: 하이링크 스토리 5번째 장에 글('흐름은 프로필에서')과 관련 없는 GX룸 사진 · 다짐 피드 실사 1장이 사진 풀 부족 탓인지 노트로는 알 수 없음):
    //  장마다 후보 순위를 먼저 매기고 ① 글과 낱말이 맞는 사진(hit>0)이 있는 장부터 — 가장 잘 맞는 장이 먼저 가져감(순서대로 집으면 앞 장이 뒤 장의 '얼굴 등록' 사진을 가져감)
    //  ② 남은 장은 브랜드 실사 아무거나 깔되 rel 'weak'(관련 약함) 표시 · pool = 고를 때 쓸 수 있던 후보 수(표지·가까운 글 사진 제외 뒤) → 노트 '후보 m장'. 쓸 사진이 더 없으면 나머지 장은 색 바탕
    //  181차(로컬 10/26 14:00 ⓑ: 브랜드 이름 없는 GX룸 사진이 다짐 피드·하이링크 스토리 양쪽에 쓰임): ②(아무거나)는 이 브랜드 이름이 있는 사진만 — 브랜드 미지정 사진은 글과 낱말이 맞을 때(①)만 쓰고, 후보 수도 그 둘만 셈
    const ranked = new Map<number, Awaited<ReturnType<typeof rankPhotos>>>();
    // 12/03 대표 "내용과 맞는 사진과 함께": 면 배치는 그 장 글(제목·본문)만으로 맞춤 — 글 제목을 섞으면 모든 장이 같은 사진(제목 낱말)과 맞아 버림
    for (const k of open) ranked.set(k, await rankPhotos({ ...c, title: pages[k].title }, brand, others, panel ? `${pages[k].title} ${pages[k].body}` : `${pages[k].title} ${pages[k].body} ${c.title}`, exclude, 'cover', cand, c.title.replace(/^\s*\[시험\]\s*/, ''), panel));
    // #223 B: 표지·다른 장과 같은 영상(출처)·같은 행동(청소 등) 사진은 안 씀 — 표지 사진(opts.exclude)의 묶음부터 셈
    const seen = { grp: new Set<string>(), act: new Set<string>() };
    { const { photoAction } = await import('./mktPhotos'); for (const r of cand.rows) if (opts.exclude?.has(r.id)) { seen.grp.add(r.grp ?? r.id); const a = photoAction(r); if (a) seen.act.add(a); } }
    const fresh = (r: { grp: string; act: string | null }) => !seen.grp.has(r.grp) && !(r.act && seen.act.has(r.act));
    const mark = (r: { grp: string; act: string | null }) => { seen.grp.add(r.grp); if (r.act) seen.act.add(r.act); };
    const usable = (r: { id: string; hit: number; brand: boolean; grp: string; act: string | null; gen?: boolean }, fit: boolean) => !exclude.has(r.id) && fresh(r) && (!r.gen || genLeft > 0) && (fit ? r.hit > 0 : r.brand);
    const pool = Math.max(0, ...[...ranked.values()].map((r) => r.filter((x) => x.brand || x.hit > 0).length));
    for (const k of open) pages[k].pool = pool;
    const best = (k: number) => ranked.get(k)?.find((r) => usable(r, true))?.hit ?? 0;
    const take = (k: number, fit: boolean) => {
      const top = ranked.get(k)?.find((r) => usable(r, fit));
      if (!top) return;
      pages[k].photoId = top.id; if (!fit) pages[k].rel = 'weak'; if (top.scene) pages[k].scene = true; if (top.gen) { pages[k].gen = true; genLeft--; } exclude.add(top.id); mark(top);
    };
    if (panel) { // 가장 잘 맞는 장부터 2곳 — 원본을 쓸 수 있는 사진 먼저, 없으면 다른 업체 이름이 보이는 사진을 보정 대기(hold)로
      let n = screenBrand ? 0 : slots.filter((k) => pages[k].screen).length; // #235 장면 브랜드는 화면 캡처 장도 사진 칸 2장에 셈(화면 브랜드는 캡처를 다 보여 줌)
      for (const k of [...open].sort((a, b) => best(b) - best(a) || a - b)) {
        if (n >= 2) break;
        const list = (ranked.get(k) ?? []).filter((r) => r.hit > 0 && !exclude.has(r.id) && fresh(r) && (!r.gen || genLeft > 0));
        const top = list.find((r) => !r.hold) ?? list.find((r) => r.hold);
        if (!top) continue;
        if (top.hold) { pages[k].hold = top.id; if (top.holdWhy) pages[k].holdWhy = top.holdWhy; } else { pages[k].photoId = top.id; if (top.scene) pages[k].scene = true; if (top.gen) { pages[k].gen = true; genLeft--; } }
        exclude.add(top.id); mark(top); n++;
      }
      // 12/03 데스크톱(대표 D-27 승인 '맞는 실사가 없는 장은 생성 사진으로'): 사진 칸은 2장까지 — 남은 칸은 상황 장(problem) 먼저, 그다음 앞 장부터 생성 사진 자리(need) · 나머지는 글·구조 장
      //  #235(대표 12/05 '생성은 맨 마지막, 기본 끔 — 켜더라도 한 시안에 1장 먼저'): 생성 자리는 회사 설정 '사진 생성'을 켰을 때만 1곳 · 화면 브랜드는 생성 안 함
      const rest = open.filter((k) => !pages[k].photoId && !pages[k].hold);
      const genAt = new Set([...rest.filter((k) => pages[k].role === 'problem'), ...rest.filter((k) => pages[k].role !== 'problem' && pages[k].role !== 'cta')].slice(0, cand.gen && !screenBrand && genLeft > 0 ? Math.min(1, Math.max(0, 2 - n)) : 0));
      for (const k of rest) { if (genAt.has(k)) pages[k].need = 'gen'; else pages[k].text = true; }
    } else for (const k of [...open].sort((a, b) => best(b) - best(a) || a - b)) if (best(k) > 0) take(k, true);
    // 320차 ⑤(대표 10/31 #818 '문구와 관련 없는 사진' 다시 지적 — 11/01 23:3x): 글과 낱말이 맞는 사진이 없는 장을 브랜드 실사 아무거나로 채우지 않음('관련 약함' 없앰)
    //  → 아래 303차 규칙대로 그 장을 빼고 자료 요청(남은 장이 모자라면 장 수 규칙으로 보류). 회사 설정 plain_fill(예전 방식)만 예전처럼 채움
    const fillWeak = (await (await import('./mktAuto')).settingsOf(c.tenant)).plain_fill;
    if (fillWeak && !panel) for (const k of open) if (!pages[k].photoId) take(k, false);
    // 303차 #869(대표가 '단색 배경 글자 장'을 콕 집어 반려): 사진을 못 찾은 장은 단색 바탕으로 채우지 않고 뺌 + 이 브랜드에 자료 요청 카드 —
    //  회사 설정 plain_fill(예전 방식)이거나 '실사 참고 생성'(photo_gen, 빈 장을 생성 사진으로 채움)을 켜고 생성이 준비된 회사는 그대로 둠 · 남은 장이 표지+행동 장뿐이면 장 수 규칙(3장)으로 수정 요청(보류)
    const A = await import('./mktAuto'); const st = await A.settingsOf(c.tenant);
    const empty = open.filter((k) => !pages[k].photoId);
    // 305차(로컬 11/01 #874 실행 결과: photo_gen 켜짐인데 생성 모델이 준비 안 돼 빈 장이 단색으로 남음): 생성이 실제로 될 때만 빈 장을 남겨 생성 사진을 기다림
    const genOk = empty.length && (await import('./mktManual')).genAllowed(st) && !st.plain_fill ? // 대표 11/30 A: 사람이 누른 제작은 일시정지여도
      (await (await import('./mktPhotoGen')).regenInfo().catch(() => ({ ready: false }))).ready : false;
    if (empty.length && !st.plain_fill && !panel) { // 면 배치: 사진을 못 찾은 장은 글·구조 장으로 그대로(단색 바탕에 글자 하나가 아님)
      // #235(대표 12/05 저녁 — 레퍼런스 보드: 바디랩·다짐 비교 업체는 브랜드 색 면 + 굵은 글): 맞는 실사가 없는 장은 빼지 않고 브랜드 색 '글 카드'(면 배치 말풍선 장 모양, 키트 색)로 그림 —
      //  생성을 켜고 준비된 회사는 1장만 생성 자리(나머지는 글 카드) · 화면 브랜드는 생성 안 함 · 그 장면 실사 자료 요청은 그대로
      const genK = genOk && !screenBrand && genLeft > 0 ? empty.find((k) => pages[k].role === 'problem') ?? empty[0] : -1;
      for (const k of empty) { if (k === genK) pages[k].need = 'gen'; else pages[k].card = true; }
      const lost = empty.filter((k) => k !== genK).map((k) => pages[k].title).filter(Boolean);
      if (lost.length && !screenBrand) await (await import('./mktMaterials')).needMaterial(c as never, `${story ? '스토리 프레임' : '카드뉴스 장'}에 깔 이 브랜드 실사가 모자라 그 장을 글 카드로 그렸습니다 — 필요한 장면: ${lost.map((x) => `「${cutAt(x, 20)}」`).join('·')}`).catch(() => null);
    }
  }
  const safe = safeTitle(c); const n = pages.length + 1; const ids: string[] = [];
  const pc = (await db()<{ card: { left?: string; right?: string; points?: string[]; keyword?: string } | null }[]>`select quality->'card' as card from mkt_contents where id = ${c.id}`)[0]?.card ?? null; // 면 배치 비교·요점 칸 · 그 밖은 행동 장 요점 칸(ctaPoints)
  let compared = false; const pad2 = (x: number) => String(x).padStart(2, '0');
  // 310차(로컬 11/01 ②: 행동 장 '저장해 두세요'가 검정 단색 + 글자 — 대표가 반려한 '배경 단색에 글자 하나 툭'과 같음): 사진을 안 까는 장(행동 장·스토리 마지막 프레임)은
  //  이 글의 다른 장 사진(없으면 표지 사진)을 강하게 흐리고 어둡게 깔아 줌 — 얼굴·글자는 알아볼 수 없고 위 글자는 흰색
  // 로컬 12/14 나(a2e5e0b 다시 그리기: 끝 장이 어둡게 흐린 사진 + 글자 — 화질이 낮고 무엇을 찍었는지 모름, 사진 기록 '사진 없음'인데 흐린 헬스장 사진): 흐린 사진 바탕을 깔지 않음 —
  //  사진 없는 행동 장(카드뉴스 cta·스토리 마지막 프레임)은 브랜드 키트 문의 카드(밝은 판)로
  const actionAt = (p: CardPage, k: number) => !p.photoId && (p.role === 'cta' || (story && k === pages.length - 1));
  for (const [k, p] of pages.entries()) {
    if (opts.only && !opts.only.has(k)) { ids.push(''); continue; } // 310차 보완: 고른 장만 다시 그림(나머지 자리는 빈 칸 — 부르는 쪽이 예전 파일 그대로)
    const photo0 = p.photoId ? await libBytes(c.tenant, p.photoId, /^image\//).catch(() => null) : null;
    const pm = photo0 && p.photoId ? await maskedBytes(c.tenant, p.photoId, photo0.data) : null; // 314차: 장 바탕도 얼굴 규칙(자리를 알면 모자이크, 모르면 색 바탕)
    const photo = photo0 && pm ? { ...photo0, data: pm } : null;
    if (p.photoId && !photo) { delete p.photoId; delete p.rel; delete p.scene; delete p.gen; delete p.ref; } // 파일을 못 읽으면 색 바탕
    const fx = photo ? await enhancePhoto(photo.data, panel ? undefined : { w: 1080, h: H }) : null; // 188차: 중요 부분 기준 자르기 + 밝기·대비·확대(한 것만 p.fix) · 면 배치는 사진 칸이 가로라 색만(자르기는 칸이)
    const fixes = [...(fx?.fixes ?? []), ...(photo && pm !== photo0?.data ? [FACE_FIX] : [])]; // 314차: 얼굴을 가렸으면 사진 기록 '보정'에 남김
    if (fixes.length) p.fix = fixes;
    delete p.back;
    // #235 화면 캡처 장: 면 배치 = 사진 칸에 기기 틀째 · 그 밖 = 휴대폰(세로)·노트북(가로) 틀(키트 색) — 캡처를 못 읽으면 글 카드
    const shotBuf = !photo && p.screen ? (await libBytes(c.tenant, p.screen, /^image\//).catch(() => null))?.data ?? null : null;
    if (p.screen && !shotBuf) { delete p.screen; delete p.shot; if (!panel && p.role !== 'cta') p.card = true; }
    const asCard = !panel && !photo && !shotBuf && !actionAt(p, k) && p.role !== 'cta' && (!!p.card || p.need === 'gen' || p.need === 'capture'); // #235 글 카드(빈 장을 빼지 않음)
    let png: Buffer; let ctaCard = false; delete p.ctaCard;
    if (!panel && shotBuf) {
      const wide = p.shot === 'wide';
      const ik = F.altKit(kit, k); // M3 라7: 표지와 번갈아 다른 면 색 · 연락처 띠는 안쪽 장에서 뺌
      png = await F.renderFeed({ t: wide ? 'laptop' : 'phone', kit: ik, brand, H, h: F.hintsOf({ head: p.title, sub: p.body, title: '', body: '', card: null, kit: ik }), photo: null, photos: [], screen: wide ? null : shotBuf, screenWide: wide ? shotBuf : null, logo, font, set: F.EVENT_SETS[F.hash(c.id) % F.EVENT_SETS.length] });
    } else if (asCard) {
      png = await F.renderPanelPage({ kind: 'quote', tone: k % 2 ? 'dark' : 'light', page: `${pad2(k + 2)} / ${pad2(n)}`, title: p.title, body: p.body, photo: null, points: [], em: pc?.keyword ?? null }, { kit, brand, font, H });
    } else if (panel) { // 장 모양: 마지막 행동 장 = 문의 띠 · 사진 = 사진 칸 · 비교 칸(left·right)이 있으면 한 번 비교 장 · 그 밖 = 말풍선 장. 밝은 면·진한 면 번갈아
      const kind = p.role === 'cta' ? 'cta' : photo || shotBuf ? 'photo' : !compared && p.role !== 'problem' && pc?.left && pc?.right ? 'compare' : 'quote'; // 비교 장은 문제 장이 아닌 해결·사례 장에서 한 번
      if (kind === 'compare') compared = true;
      delete p.back;
      png = await F.renderPanelPage({ kind, tone: kind === 'compare' ? 'dark' : kind === 'cta' ? 'light' : k % 2 ? 'dark' : 'light', page: `${pad2(k + 2)} / ${pad2(n)}`, title: p.title, body: p.body, em: pc?.keyword ?? null,
        photo: photo ? fx?.data ?? photo.data : null, screen: shotBuf, left: pc?.left, right: pc?.right, points: kind === 'cta' && pages.filter((q) => q.role !== 'cta').length < 2 ? ctaPoints([], pc?.points ?? [], pages.filter((q, j) => j !== k && q.title).map((q) => q.title)) : pc?.points ?? [] }, { kit, brand, font, H });
    } else if (actionAt(p, k) && !photo) {
      // #257(데스크톱 12/08: 피드 끝 장이 검정 바탕 + 작은 글자뿐 — 대표 '글자뿐 금지'): 깔 사진이 하나도 없는 행동 장은 단색 검정 대신 브랜드 키트 문의 장(포인트 색 큰 제목 + 앞 장 요점 3칸 + 문의 띠)
      const pts = ctaPoints(pages.filter((q, j) => j !== k && q.role !== 'cta' && q.title).map((q) => q.title), pc?.points ?? []);
      png = await F.renderPanelPage({ kind: 'cta', tone: 'light', page: `${pad2(k + 2)} / ${pad2(n)}`, title: p.title, body: p.body, photo: null, points: pts }, { kit, brand, font, H }); ctaCard = true;
    } else png = await D.drawSlide({ kind: p.role === 'cta' ? 'cta' : 'body', title: p.title, body: p.body, rows: [], imagePlan: '', imageId: p.photoId ?? null }, k + 1, n, { template: 'bold', color, brand, keyword: '', logo, font, height: H, titleFont: kit.titleFont }, fx?.data ?? null);
    const f = await saveGeneratedFile(actor, { fileName: `${safe}_${story ? '스토리' : '피드'} ${k + 2}of${n}.jpg`, mime: 'image/jpeg', data: await D.toJpeg(png), title: `${safe} — ${story ? '프레임' : '카드'} ${k + 2}/${n}`, folder: '마케팅/자동 시안',
      tags: ['자동 시안', ...(brand ? [brand] : [])], description: `서버 그리기(크레딧 0) · ${story ? '스토리 프레임' : '카드뉴스'} ${k + 2}/${n}${p.role === 'cta' ? ' · 행동 장' : ''}${shotBuf ? ' · 화면 캡처' : ''}${asCard ? ' · 글 카드' : ''}${ctaCard ? ' · 브랜드 문의 카드' : ''}${photo ? ` · 사진: ${photo.title}${p.scene ? '(영상 장면)' : ''}${p.gen ? '(AI 생성·실사 참고)' : ''}${p.fix?.length ? `(보정: ${fixText(p.fix)})` : ''}` : ''}`, source: 'ai', space: 'marketing', meta: { contentId: c.id, page: k + 2, of: n, role: p.role, kind: story ? 'story' : 'feed', photoId: p.photoId ?? null, ...(shotBuf ? { screenId: p.screen } : {}), ...(p.fix?.length ? { fix: p.fix } : {}) } });
    if (ctaCard) p.ctaCard = true;
    if (ctaCard || asCard) p.tr = TEXT_RULES; else delete p.tr;
    if (shotBuf) p.sr = SHOT_RULES; else delete p.sr;
    ids.push(f.id);
  }
  return ids;
}
/** 요청 C §3-1 블로그: 본문 실사가 3장이 안 되면 모자란 만큼 브랜드 색 '도표형 카드'(소제목 + 첫 문장 → 인용구 → 문장, 1080×1080)로 채움 */
export async function drawInfoCards(c: Content, body: string, need: number, opts: { actor?: SessionUser | null } = {}): Promise<string[]> {
  if (need <= 0) return [];
  const T = await import('./mktText');
  const blocks: { title: string; body: string }[] = []; let cur: { title: string; body: string } | null = null;
  const lines = body.split('\n').map((l) => l.trim()).filter((l) => l && !T.PHOTO_LINE.test(l));
  for (const l of lines) {
    if (T.HEAD_LINE.test(l)) { cur = { title: cutAt(l.replace(/^(?:■|##|\[소제목\])\s*/, '').trim(), 24), body: '' }; if (cur.title) blocks.push(cur); continue; }
    if (cur && !cur.body && !T.QUOTE_LINE.test(l)) cur.body = cutAt(l, 60);
  }
  if (blocks.length < need) blocks.push(...lines.filter((l) => T.QUOTE_LINE.test(l)).map((l) => ({ title: cutAt(l.replace(/^[“"「『]|[”"」』]$/g, ''), 30), body: '' })));
  if (blocks.length < need) blocks.push(...lines.filter((l) => !T.HEAD_LINE.test(l) && !T.QUOTE_LINE.test(l) && [...l].length >= 8).map((l) => ({ title: cutAt(l, 30), body: '' })));
  const pick = blocks.slice(0, need);
  while (pick.length < need) pick.push({ title: cutAt(c.title.replace(/^\s*\[시험\]\s*/, ''), 24), body: '' });
  const { brand, logo, font, color, D, kit } = await brandDraw(c);
  const actor = opts.actor ?? (await actorOf(c));
  if (!actor) throw badRequest('자료실에 저장할 사람이 없습니다(활성 계정 없음)');
  const { saveGeneratedFile } = await import('./library');
  const safe = safeTitle(c); const ids: string[] = [];
  for (const [k, p] of pick.entries()) {
    const png = await D.drawSlide({ kind: 'body', title: p.title, body: p.body, rows: [], imagePlan: '', imageId: null }, 0, 1, { template: 'bold', color, brand, keyword: '', logo, font, height: 1080, titleFont: kit.titleFont }, null);
    const f = await saveGeneratedFile(actor, { fileName: `${safe}_블로그 카드 ${k + 1}.jpg`, mime: 'image/jpeg', data: await D.toJpeg(png), title: `${safe} — 본문 카드 ${k + 1}`, folder: '마케팅/자동 시안',
      tags: ['자동 시안', ...(brand ? [brand] : [])], description: '서버 그리기(크레딧 0) · 블로그 본문 도표형 카드(실사가 모자라 채움)', source: 'ai', space: 'marketing', meta: { contentId: c.id, kind: 'blog_card', page: k + 1 } });
    ids.push(f.id);
  }
  return ids;
}
/** 표지 뒤에 붙일 장(자동 제작 글만): 피드·스토리 = 카드뉴스 장(원고의 pages, 없으면 본문으로) · 블로그 = 실사가 3장이 안 되면 도표형 카드 — 사람이 쓴 글은 그대로 */
async function pagesAfterCover(c: Content & { quality?: any }, body: string, have: number, opts: { actor?: SessionUser | null; exclude?: Set<string> } = {}): Promise<{ ids: string[]; note: string; pages: CardPage[] | null }> {
  if (!c.auto) return { ids: [], note: '', pages: null };
  if (c.kind === 'feed' || c.kind === 'story') { const pages = pagesOf(c.kind, c.quality?.pages ?? null, body, await contactOf(c), c.quality?.card?.points ?? []); const ids = await drawPages(c, pages, opts); return { ids, note: ` · ${c.kind === 'story' ? '프레임' : '카드'} ${ids.length + 1}장${photoNote(pages)}`, pages }; }
  if (c.channel === 'blog' && have < BLOG_AUTO_MEDIA && !(await (await import('./mktAuto')).settingsOf(c.tenant)).plain_fill) { await (await import('./mktMaterials')).needMaterial(c as never, '블로그 본문에 쓸 이 브랜드 실사가 모자랍니다(도표형 카드로 채우지 않음)').catch(() => null); return { ids: [], note: ' · 본문 실사가 모자라 자료 요청', pages: null }; } // 303차 #869: 도표형 카드로 채우지 않음
  if (c.channel === 'blog' && have < BLOG_AUTO_MEDIA) { const ids = await drawInfoCards(c, body, BLOG_AUTO_MEDIA - have, opts); return { ids, note: ids.length ? ` · 도표형 카드 ${ids.length}장` : '', pages: null }; }
  return { ids: [], note: '', pages: null };
}

/** #544 같은 브랜드에서 게시 시각이 가까운 5개 글의 틀(t)·사진(ps = 표지 photoId·photoIds + 171차 장 사진 pages[].photoId) — 연속 같은 표지·같은 사진 금지에 씀 */
/** 로컬 12/14 2차: 같은 브랜드·같은 종류(피드·스토리) 글 중 이 글보다 먼저 게시되는 글 수(취소·지운 글 빼고) — 표지 밝은 판·진한 판 번갈아에 씀 */
async function toneIndex(c: Content): Promise<number> {
  if (!c.brand_id) return 0;
  const sql = db();
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from mkt_contents o, (select coalesce(scheduled_at, created_at) as at from mkt_contents where id = ${c.id}) me
    where o.tenant = ${c.tenant} and o.brand_id = ${c.brand_id} and o.kind = ${c.kind ?? 'feed'} and o.id <> ${c.id} and o.status <> 'canceled' and o.deleted_at is null
      and (coalesce(o.scheduled_at, o.created_at) < me.at or (coalesce(o.scheduled_at, o.created_at) = me.at and o.id < ${c.id}))`.catch(() => [{ n: 0 }]);
  return r?.n ?? 0;
}
async function nearPosts(c: Content): Promise<{ t: string | null; tone: string | null; ps: string[] }[]> {
  if (!c.brand_id) return [];
  const sql = db();
  const [me] = await sql<{ at: Date }[]>`select coalesce(scheduled_at, created_at, now()) as at from mkt_contents where id = ${c.id}`;
  const at = me?.at ?? new Date();
  const rows = await sql<{ t: string | null; tone: string | null; p: string | null; ps: string[] | null; pp: string[] | null }[]>`select quality->'visual'->>'template' as t, quality->'visual'->>'tone' as tone, quality->'visual'->>'photoId' as p,
      array(select jsonb_array_elements_text(case when jsonb_typeof(quality->'visual'->'photoIds') = 'array' then quality->'visual'->'photoIds' else '[]'::jsonb end)) as ps,
      array(select x->>'photoId' from jsonb_array_elements(case when jsonb_typeof(quality->'pages') = 'array' then quality->'pages' else '[]'::jsonb end) x where x->>'photoId' is not null) as pp
    from mkt_contents where tenant = ${c.tenant} and brand_id = ${c.brand_id} and id <> ${c.id} and status <> 'canceled' and quality->'visual'->>'by' = 'server'
    order by abs(extract(epoch from (coalesce(scheduled_at, created_at) - ${at}::timestamptz))) limit 5`;
  return rows.map((r) => ({ t: r.t, tone: r.tone, ps: [r.p, ...(r.ps ?? []), ...(r.pp ?? [])].filter((x): x is string => !!x) }));
}
/**
 * 188차(대표 #695 '겹치지 않게'): 이 글과 겹치면 안 되는 사진 — 같은 브랜드에서 게시 시각이 가까운 12개 글 + 다른 브랜드 글 중 게시 시각이 앞뒤 2일 안인 글이 쓴 사진
 * (표지·4분할·카드뉴스 장 사진 + 붙은 미디어 = 블로그 본문 사진·사람이 붙인 사진). 취소·휴지통 글은 뺌. 12개는 시안·사진이 붙은 글만 셈(빈 정기 칸·릴스 대기 글이 자리를 차지하지 않게), 브랜드 없는 글끼리도 한 묶음. 예전엔 같은 브랜드 서버 시안 5개 글만 봄(nearPosts — 틀 돌리기에는 그대로 씀)
 */
export async function nearUsed(c: Pick<Content, 'id' | 'tenant' | 'brand_id'>): Promise<Set<string>> {
  const sql = db();
  const [me] = await sql<{ at: Date }[]>`select coalesce(scheduled_at, created_at, now()) as at from mkt_contents where id = ${c.id}`;
  const at = me?.at ?? new Date();
  const rows = await sql<{ ids: string[] | null }[]>`select array(select u.x from unnest(coalesce(v.media_ids::text[], '{}') || array[k.quality->'visual'->>'photoId']
        || array(select jsonb_array_elements_text(case when jsonb_typeof(k.quality->'visual'->'photoIds') = 'array' then k.quality->'visual'->'photoIds' else '[]'::jsonb end))
        || array(select pg->>'photoId' from jsonb_array_elements(case when jsonb_typeof(k.quality->'pages') = 'array' then k.quality->'pages' else '[]'::jsonb end) pg)
        || array(select jsonb_array_elements_text(case when jsonb_typeof(b.result->'reuse'->'photos') = 'array' then b.result->'reuse'->'photos' else '[]'::jsonb end) from mkt_briefs b where b.content_id = k.id)) as u(x) where u.x is not null) as ids
    from mkt_contents k left join mkt_versions v on v.content_id = k.id and v.version = k.current_version
    where k.id in ((select m.id from mkt_contents m join mkt_versions mv on mv.content_id = m.id and mv.version = m.current_version
        where m.tenant = ${c.tenant} and m.brand_id is not distinct from ${c.brand_id} and m.id <> ${c.id} and m.status <> 'canceled'
          and (cardinality(mv.media_ids) > 0 or exists (select 1 from mkt_briefs b where b.content_id = m.id))
        order by abs(extract(epoch from (coalesce(m.scheduled_at, m.created_at) - ${at}::timestamptz))) limit 12)
      union (select id from mkt_contents where tenant = ${c.tenant} and id <> ${c.id} and status <> 'canceled' and brand_id is distinct from ${c.brand_id}
        and abs(extract(epoch from (coalesce(scheduled_at, created_at) - ${at}::timestamptz))) <= 172800))`;
  // 310차(로컬 11/01 ③: 다짐 11/3 쇼츠·릴스 첫 장면이 같은 사진): 사진 영상 장면(의뢰 reuse.photos)도 '쓴 사진' — 아직 영상 파일이 없는 글도 셈 ·
  //  얼굴 가린 사본을 쓴 글이면 그 원본도 쓴 것으로(사본·원본이 번갈아 다시 나오지 않게)
  const ids = new Set(rows.flatMap((r) => r.ids ?? []).filter((x) => /^[0-9a-f-]{36}$/i.test(x)));
  if (ids.size) for (const r of await sql<{ of: string }[]>`select meta->>'of' as of from library_files where tenant = ${c.tenant} and source = 'mosaic' and id = any(${[...ids]}::uuid[]) and meta ? 'of'`) ids.add(r.of);
  return ids;
}
/**
 * #235(대표 12/05 저녁 '시안은 앱에서 얼굴등록이면 앱화면 보여주거나 하면 되는데 다 문구랑 맞지도 않고' · '워크인은 우리 앱이나 웹 화면을 최대한'):
 * 화면 캡처는 글(표지 글·장 글)과 낱말이 맞는 것만 — 예전처럼 최근 캡처 아무거나 넣지 않음. 장면 브랜드(하이링크)는 글이 앱·웹 기능 이야기일 때 캡처 먼저, 기기(단말기·게이트) 이야기면 실사 먼저
 */
const APP_RE = /(앱|어플|애플리케이션|화면|알림|푸시|예약|모바일|등록|신청|조회|웹|홈페이지|대시보드|관리자\s*페이지|캘린더|달력|일정\s*(관리|공유|등록|확인)|체크리스트|점검표|결재|전자\s*계약|서명|메신저|대화방|화상\s*회의|회의록|자료실|업무\s*(목록|등록|배정|요청|관리|보드))/g;
const DEVICE_RE = /(단말기|게이트|출입문|출입|입장|키오스크|인식기|리더기|얼굴\s*인식|설치|장비|기기)/g;
export const appScene = (s: string) => { const a = (s.match(APP_RE) ?? []).length; const d = (s.match(DEVICE_RE) ?? []).length; return a > 0 && a >= d; };
/** #245 (다) 캡처·글에 나오는 앱 기능 — 캡처의 기능이 글에 없으면 다른 기능 화면(뒤로) */
const SHOT_FEATURES: [string, RegExp][] = [['meet', /화상\s*회의|영상\s*회의|화상\s*통화|회의/], ['approval', /결재|품의/], ['booking', /예약/], ['access', /출입|얼굴\s*(인식|등록)/],
  ['calendar', /캘린더|달력|일정/], ['chat', /메신저|대화방|채팅/], ['board', /업무\s*보드|칸반|보드/], ['library', /자료실/], ['check', /체크리스트|점검/],
  ['contract', /전자\s*계약|서명/], ['attendance', /근태|출퇴근|출근|퇴근/], ['payroll', /급여|월급/], ['minutes', /회의록/]];
export const shotFeatures = (s: string) => SHOT_FEATURES.filter(([, re]) => re.test(s)).map(([k]) => k);
/** 화면 캡처끼리는 다 나오는 말 — 이것만 겹치면 맞음으로 안 셈 */
const SHOT_GENERIC = new Set(['화면', '화면입니다', '캡처', '스크린샷', 'screenshot', 'screen', '영상', '앱', '어플', '모바일', '휴대폰', '스마트폰', '노트북', 'pc', '웹', '페이지', '이미지', '버튼', '메뉴', '목록', '표시', '표시된', '보여주는', '보여줍니다', '나타난', '인터페이스', 'ui', 'app']);
type ShotRow = { id: string; title: string; description: string | null; folder: string; tags: string[]; vision: unknown };
type ShotHit = Shot & { hit: number; wide: boolean };
/** 이 회사 화면 캡처(자료실 '영상 화면 캡처' 폴더 또는 AI 가 화면으로 본 사진) — 사진 후보와 같은 규칙(기밀·격리 팀·AI 그림 빼고)·'쓰지않음' 빼고 */
export const demoShot = (r: { folder?: string | null; tags?: string[] | null }) => /(^|\/)영상 화면 캡처(\/|$)/.test(r.folder ?? '') || (r.tags ?? []).some((t) => /^(시연|데모|demo)(용)?$/i.test(String(t).trim()));
async function shotRows(tenant: string): Promise<ShotRow[]> {
  const sql = db(); const { poolCond } = await import('./mktPhotos');
  const rows = await sql<ShotRow[]>`select id::text, coalesce(nullif(title, ''), file_name) as title, description, folder, tags, vision from library_files
    where ${poolCond(sql, tenant)} and (library_files.folder ~ '(^|/)영상 화면 캡처(/|$)' or library_files.vision->>'kind' = 'screen') order by created_at desc limit 300`;
  // M2(데스크톱 12/09 가3: 시안 휴대폰 화면에 실제 결재 제목·금액): 시안에 까는 화면은 시연용만 — 자료실 «영상 화면 캡처» 폴더(마케팅용으로 올린 것) 또는 '시연' 꼬리표.
  //  AI 가 화면으로만 본 일반 자료(실제 업무 화면일 수 있음)는 쓰지 않음
  return rows.filter((r) => !markedSkip(r.tags) && demoShot(r));
}
/** 글(text)과 낱말이 하나라도 맞는 캡처를 맞는 수 순으로 n장 — 이 브랜드 것만(브랜드가 둘 이상이면 이름이 든 것만, 다른 브랜드 이름이 든 것·다른 회사 화면은 뺌) · 세로/가로는 파일을 열어 봄 */
async function matchShots(tenant: string, rows: ShotRow[], o: { brand: string; others: string[]; rule: PhotoRule; text: string; body?: string; exclude?: Set<string>; n?: number }): Promise<ShotHit[]> {
  const own = o.rule.own.length ? o.rule.own : o.brand ? [o.brand] : [];
  const brandWords = words([o.brand, ...o.others, ...own].join(' '));
  const keep = (w: string) => !brandWords.has(w) && !GENERIC_WORDS.has(w) && !SHOT_GENERIC.has(w);
  const want = [...words(o.text)].filter(keep);
  const wantSet = new Set(want); const more = o.body ? [...words(o.body)].filter((w) => keep(w) && !wantSet.has(w)) : [];
  if (!want.length && !more.length) return [];
  const near = (a: string, b: string) => a === b || (a.length >= 2 && b.length >= 2 && (a.startsWith(b) || b.startsWith(a)));
  const told = shotFeatures(`${o.text} ${o.body ?? ''}`);
  const scored: { r: ShotRow; hit: number; score: number; k: number }[] = [];
  rows.forEach((r, k) => {
    if (o.exclude?.has(r.id)) return;
    if (o.others.some((x) => photoHas(r, x))) return;
    if (o.rule.strict && !own.some((x) => photoHas(r, x))) return;
    if (photoWarn(r, o.rule.ours ?? own)) return; // 다른 회사 화면 등
    const txt = `${r.title} ${r.folder} ${(r.tags ?? []).join(' ')} ${r.description ?? ''} ${visionText(r.vision)}`;
    const ws = [...words(txt)].filter(keep);
    const hit = want.filter((t) => ws.some((w) => near(t, w))).length;
    // #245 (다)(데스크톱 12/08 워크인 '오늘 켜 둔 프로그램, 몇 개였나요?' 표지에 화상회의 화면): 표지 글(2점) + 본문 낱말(1점)로 고르고,
    //  캡처에 보이는 기능(화상 회의·결재·예약 …)이 글 어디에도 없으면 -3 — 글과 같은 기능 화면이 먼저, 다른 기능 화면은 낱말 하나 겹친 정도로는 안 씀
    const bodyHit = more.filter((t) => ws.some((w) => near(t, w))).length;
    const feats = shotFeatures(txt); const off = feats.length > 0 && !feats.some((f) => told.includes(f));
    const score = hit * 2 + Math.min(bodyHit, 4) - (off ? 3 : 0);
    if ((hit || bodyHit >= 2) && score > 0) scored.push({ r, hit: hit + bodyHit, score, k });
  });
  scored.sort((a, b) => b.score - a.score || a.k - b.k);
  const { libBytes } = await import('./mktVideo'); const sharp = (await import('sharp')).default;
  const out: ShotHit[] = [];
  for (const x of scored) {
    if (out.length >= (o.n ?? 3)) break;
    const f = await libBytes(tenant, x.r.id, /^image\//).catch(() => null); if (!f) continue;
    const m = await sharp(f.data).metadata().catch(() => null); const [w, hh] = (m?.orientation ?? 1) >= 5 ? [m?.height ?? 0, m?.width ?? 0] : [m?.width ?? 0, m?.height ?? 0];
    if (!w || !hh) continue;
    out.push({ id: x.r.id, title: x.r.title, data: f.data, hit: x.hit, wide: w / hh >= 1.2 });
  }
  return out;
}
/** #260(데스크톱 12/09 ④ '워크인은 본문도 화면 캡처로'): 블로그 본문 자리(topics — 소제목 단락)마다 그 단락과 낱말이 맞는 화면 캡처 1장 → 남은 자리는 글 전체(text)와 맞는 캡처.
 *  낱말이 하나도 안 맞으면 넣지 않음(D-29 '내용과 관련 없는 사진은 절대 사용 금지' — 예전처럼 최근 캡처 아무거나 안 씀) · 생성 없음(0크레딧) */
export async function blogShots(c: Content, topics: string[], o: { exclude?: Set<string>; text?: string } = {}): Promise<{ id: string; title: string }[]> {
  if (!topics.length) return [];
  const [b] = c.brand_id ? await db()<{ name: string }[]>`select name from mkt_brands where id = ${c.brand_id}` : [];
  const brand = (b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
  const others = otherBrandNames(await otherBrands(c.tenant, c.brand_id, { site: false })).filter((n) => n !== brand);
  const rule = await photoRule(c.tenant, c.brand_id);
  const rows = await shotRows(c.tenant); if (!rows.length) return [];
  const used = new Set(o.exclude ?? []); const out: { id: string; title: string }[] = [];
  for (const t of topics) {
    const [m] = await matchShots(c.tenant, rows, { brand, others, rule, text: t, exclude: used, n: 1 });
    if (m) { out.push({ id: m.id, title: m.title }); used.add(m.id); }
  }
  if (out.length < topics.length && o.text) for (const m of await matchShots(c.tenant, rows, { brand, others, rule, text: o.text, exclude: used, n: topics.length - out.length })) { out.push({ id: m.id, title: m.title }); used.add(m.id); }
  return out;
}
/** #235(대표 12/05 '레퍼런스 보드에 레퍼런스할 업체들 정보 … 참고'): 이 브랜드 분석된 참고 게시물이 가까웠던 우리 틀(많이 나온 순) — 표지 틀 고를 때 같은 쓴 횟수면 먼저 */
export async function refLayouts(tenant: string, brandId: string | null | undefined): Promise<string[]> {
  if (!brandId) return [];
  const rows = await db()<{ t: string; n: number }[]>`select t, count(*)::int as n from mkt_references r cross join lateral jsonb_array_elements_text(case when jsonb_typeof(r.style->'layouts') = 'array' then r.style->'layouts' else '[]'::jsonb end) as t
    where r.tenant = ${tenant} and r.brand_id = ${brandId} and r.status = 'analyzed' and r.purged_at is null group by t order by n desc limit 4`.catch(() => []);
  return rows.map((r) => r.t);
}
/** #262(대표 10/25 ④ 노트북 목업 틀): 자료실 '영상 화면 캡처'를 읽어 세로(휴대폰 틀)·가로(노트북 틀) 캡처로 나눔 — 다른 브랜드 이름이 든 캡처는 빼고 이 브랜드 이름이 든 것 먼저, 최근 8장까지(가로·세로는 파일을 열어야 앎) */
type Shot = { id: string; title: string; data: Buffer };
async function screenShots(tenant: string, brand: string, others: string[], rule?: PhotoRule): Promise<{ any: Shot[]; tall: Shot[]; wide: Shot[] }> {
  const { libBytes, videoAssets } = await import('./mktVideo');
  const has = (r: { title: string; folder: string; tags?: string[] | null; description?: string | null }, n: string) => !!n && `${r.title} ${r.folder} ${(r.tags ?? []).join(' ')} ${r.description ?? ''}`.toLowerCase().includes(n.toLowerCase());
  const mine = (r: Parameters<typeof has>[0]) => (rule?.own.length ? rule.own : [brand]).some((n) => has(r, n));
  const rows = (await videoAssets(tenant, '영상 화면 캡처')).filter((r) => !others.some((o) => has(r, o)) && (!rule?.strict || mine(r))).sort((x, y) => Number(mine(y)) - Number(mine(x))).slice(0, 8); // 288차: 브랜드가 둘 이상이면 이 브랜드 이름이 든 캡처만
  const sharp = (await import('sharp')).default;
  const out = { any: [] as Shot[], tall: [] as Shot[], wide: [] as Shot[] };
  for (const r of rows) {
    const f = await libBytes(tenant, r.id, /^image\//).catch(() => null); if (!f) continue;
    const m = await sharp(f.data).metadata().catch(() => null); const [w, hh] = (m?.orientation ?? 1) >= 5 ? [m?.height ?? 0, m?.width ?? 0] : [m?.width ?? 0, m?.height ?? 0];
    const sh: Shot = { id: r.id, title: r.title, data: f.data };
    out.any.push(sh); if (w && hh && w / hh >= 1.2) out.wide.push(sh); else if (w && hh && w / hh <= 0.8) out.tall.push(sh);
  }
  return out;
}
/** #544 피드 틀로 그리기: 같은 브랜드에서 게시 시각이 가까운 5개 글의 틀·사진은 빼고(요청 C §3-2 연속 같은 표지 금지) → 칸(AI card·글)·사진·화면 캡처로 쓸 수 있는 틀 중 덜 쓴 것 */
async function drawTemplated(c: Content, body: string, a: { kit: import('./mktFeedTemplates').Kit; brand: string; others: string[]; head: string; sub: string; H: number; logo: Buffer | null; font: Buffer | null; opts: DrawOpts; near: Set<string> }) {
  const sql = db(); const F = await import('./mktFeedTemplates'); const { libBytes } = await import('./mktVideo');
  const [me] = await sql<{ card: any; tone: string | null }[]>`select quality->'card' as card, quality->'visual'->>'tone' as tone from mkt_contents where id = ${c.id}`;
  const near = await nearPosts(c);
  const usage = Object.fromEntries((c.brand_id ? await sql<{ t: string; n: number }[]>`select t, count(*)::int as n from (select quality->'visual'->>'template' as t from mkt_contents
    where tenant = ${c.tenant} and brand_id = ${c.brand_id} and id <> ${c.id} and quality->'visual'->>'template' is not null order by coalesce(scheduled_at, created_at) desc limit 15) x group by t` : []).map((r) => [r.t, r.n]));
  // 사진: 가까운 3개 글에 쓴 사진·이 글에 써 본 사진은 빼고(글만 고친 수정본은 쓰던 사진 그대로)
  const keep = a.opts.photoIds?.length ? a.opts.photoIds : a.opts.photoId ? [a.opts.photoId] : null;
  // 320차: 표지는 글 제목 + 표지 첫 줄(큰 글)의 시설 이름 — 그 시설 사진만(rankPhotos)
  const facText = `${c.title.replace(/^\s*\[시험\]\s*/, '')} ${a.head}`;
  const FAC = await import('./mktFacility'); const fac = FAC.facilitiesIn(facText);
  const exclude = new Set([...(a.opts.exclude ?? []), ...near.flatMap((r) => r.ps), ...a.near]); // 188차: 가까운 글(같은 브랜드 12개·다른 브랜드 앞뒤 2일) 사진도
  // 12/03 대표 '내용과 맞는 사진': 면 배치 표지는 표지 글(큰 제목·작은 글)과 낱말이 맞는 사진만 — 글 전체(본문)로 고르면 아무 사진이나 맞음.
  //  맞는 사진이 다른 업체 이름이 보이는 원본뿐이면 그 사진은 쓰지 않고 hold(보정본으로 다시 만들기에서 지운 사본을 이 자리에), 아무것도 없으면 사진 칸 없는 표지 + need 'gen'(생성 사진 자리)
  const panelKit = c.kind !== 'story' && a.kit.templates.includes('panel');
  // #235(대표 12/05 저녁 — 빈 칸 채우는 순서): 화면 브랜드(워크인) = 표지 글에 나온 기능의 앱·웹 화면 캡처만(없으면 '이 기능 화면 캡처 필요' — 생성·실사 안 씀) ·
  //  장면 브랜드(하이링크) = 표지 글이 앱·웹 기능 이야기면 캡처 먼저, 없으면 실사 · 캡처는 표지 글과 낱말이 맞는 것만(최근 캡처 아무거나 안 씀)
  const rule = await photoRule(c.tenant, c.brand_id);
  const coverTxt = `${c.title.replace(/^\s*\[시험\]\s*/, '')} ${a.head} ${a.sub}`;
  const screenBrand = rule.src === 'screen';
  const appCover = screenBrand || (rule.src === 'scenes' && appScene(coverTxt));
  const sRows = appCover || rule.src === 'scenes' || a.kit.templates.includes('phone') || a.kit.templates.includes('laptop') ? await shotRows(c.tenant) : []; // 로컬 12/14 2차: 장면 브랜드는 캡처를 늘 견줘 봄(생성 사진보다 먼저)
  const matched = sRows.length ? await matchShots(c.tenant, sRows, { brand: a.brand, others: a.others, rule, text: coverTxt, body, exclude: a.opts.exclude, n: 3 }) : [];
  let forceShot = appCover && matched.length > 0 && !keep?.length; // 글만 고친 수정본(쓰던 사진 그대로)은 예외
  const held = { id: null as string | null, why: null as HoldWhy | null };
  const why = new Map<string, PickWhy>(); // #224 ①②: 사람이 고른 사진을 표지에 못 쓴 까닭(시안 기록·수정 검사에)
  const tried = (r: { id: string; approved: boolean; grp: string; act: string | null }) => { const ok = avoidOk(a.opts.avoid, r); if (!ok && r.approved) why.set(r.id, 'tried'); return ok; };
  const coverRank = async (ex: Set<string>) => {
    if (!panelKit) return (await rankPhotos(c, a.brand, a.others, `${c.title} ${body}`, ex, 'cover', undefined, facText, false, { why })).filter(tried); // #223 B
    const fit = (await rankPhotos({ ...c, title: a.head || c.title }, a.brand, a.others, `${a.head} ${a.sub}`, ex, 'cover', undefined, facText, true, { why, box: true })).filter((r) => r.hit > 0 && tried(r));
    for (const r of fit) if (r.hold && r.approved) why.set(r.id, 'hold');
    const ok = fit.filter((r) => !r.hold);
    if (!ok.length && fit[0]?.hold) { held.id = fit[0].id; held.why = fit[0].holdWhy ?? null; }
    return ok;
  };
  let ranked: { id: string; title: string; scene?: boolean; gen?: boolean }[] = keep ? (await sql<{ id: string; title: string; scene: boolean; gen: boolean }[]>`select id::text, coalesce(nullif(title, ''), file_name) as title, coalesce(source, '') = 'video_frame' as scene, coalesce(source, '') = 'ai_ref' as gen from library_files where id = any(${keep}::uuid[]) and tenant = ${c.tenant} and deleted_at is null`)
      .sort((x, y) => keep.indexOf(x.id) - keep.indexOf(y.id))
    : a.opts.photoId === null || forceShot || screenBrand ? [] : await coverRank(exclude); // #235 캡처를 쓰는 표지·화면 브랜드는 실사를 안 고름
  if (keep && ranked.length) { // 315차: 쓰던 사진이 얼굴 자리를 모르는 사진이면(314차 전 표지) 빼고, 다 빠지면 새로 고름(단색 틀로 가지 않게)
    const bad = await unknownFaces(c.tenant, ranked.map((r) => r.id));
    ranked = ranked.filter((r) => !bad.has(r.id));
    if (!ranked.length && a.opts.photoId !== null) ranked = await coverRank(new Set([...exclude, ...bad]));
  }
  if (keep && ranked.length && fac.length) { // 320차: 글만 고친 수정본도 쓰던 사진이 제목의 시설 사진이 아니면 빼고 새로 고름(없으면 보류 + 자료 요청)
    const rows = await sql<{ id: string; title: string; folder: string; tags: string[]; description: string | null; vision: unknown; parent: string | null }[]>`select id::text, coalesce(nullif(title, ''), file_name) as title, folder, tags, description, vision,
      case when source = 'video_frame' then (select concat_ws(' ', coalesce(nullif(pv.title, ''), pv.file_name), pv.folder, array_to_string(pv.tags, ' ')) from library_files pv where pv.id::text = library_files.meta->'video'->>'id' and pv.tenant = library_files.tenant) end as parent
      from library_files where tenant = ${c.tenant} and id = any(${ranked.map((r) => r.id)}::uuid[])`;
    const ok = new Set(rows.filter((r) => FAC.facilityMatch(photoText(r), fac)).map((r) => r.id));
    ranked = ranked.filter((r) => ok.has(r.id));
    if (!ranked.length && a.opts.photoId !== null) ranked = await coverRank(new Set([...exclude, ...rows.map((r) => r.id)]));
  }
  // 로컬 12/14 2차(하이링크 c1d60e88 [다시 그리기] 표지가 휴대폰 화면형 → AI 생성 사진, d828031c 표지·장 모두 생성 사진 — 대표 방침: 앱·웹 화면 → 현장 사진 → 글자 카드 → 생성 사진):
  //  표지 후보에 실사가 없고 생성 사진뿐인데 글과 맞는 화면 캡처가 있으면 캡처 표지(휴대폰·노트북 틀)로
  if (!forceShot && !keep?.length && matched.length > 0 && !ranked.some((r) => !r.gen)) { forceShot = true; ranked = []; }
  // #262(대표 10/25 ④ 노트북 목업 틀): 화면 캡처를 세로(휴대폰 틀)·가로(노트북 틀)로 나눔 — #235: 표지 글과 낱말이 맞는 캡처만
  const shots = { any: matched as Shot[], tall: matched.filter((x) => !x.wide) as Shot[], wide: matched.filter((x) => x.wide) as Shot[] };
  const hints = F.hintsOf({ head: a.head, sub: a.sub, title: c.title, body, card: c.card ?? me?.card ?? null, kit: a.kit });
  // 317차(로컬 11/01: 다짐 표지 4분할 중 2칸이 같은 사진): 4분할은 같은 그림(내용 해시)·같은 영상에서 뽑은 장면은 한 장씩만
  const four = await distinctPhotos(ranked, 4);
  const elig = (t: import('./mktFeedTemplates').TemplateId) => (t === 'panel' && panelKit) || F.eligible(t, hints, { photo: ranked.length > 0, photos: four.length, screen: shots.any.length > 0, screenWide: shots.wide.length > 0 }); // 12/03: 면 배치는 사진이 없으면 사진 칸 없는 표지(글·구조)
  const pool = a.kit.templates.filter(elig);
  // 295차 #835(대표 '배경 단색에 글자 하나 툭'): 표지는 사진·화면·도표 틀 먼저 — 키트 틀로 안 되면 공통 사진·화면·목록 틀(키트 색), 그래도 없을 때만 단색 틀(plain 표시 → 승인함 대신 수정 요청 + 실사 참고 생성)
  let rich = pool.filter((t) => !F.plainCover(t, hints));
  // 315차(로컬 11/01 ②: 다짐 피드 표지가 남색 바탕 + 번호 목록 글자 — 대표가 반려한 꼴): 사진 틀이 든 키트는 사진이 있으면 사진·화면·도표 틀 먼저(글자뿐인 목록형은 뒤로)
  const needOf = (t: import('./mktFeedTemplates').TemplateId) => F.FEED_TEMPLATES[t].need as string | null;
  const wantsPhoto = a.kit.templates.some((t) => ['photo', 'photos4'].includes(needOf(t) ?? ''));
  const richer = rich.filter((t) => ['photo', 'photos4', 'screen', 'screen_wide', 'prices', 'compare'].includes(needOf(t) ?? ''));
  if (wantsPhoto && richer.length) rich = richer;
  const bias = await refLayouts(c.tenant, c.brand_id); // #235 레퍼런스 보드에서 이 브랜드 참고 게시물이 가까웠던 틀 먼저(같은 쓴 횟수일 때)
  // 마케팅 운영 12/13 2차 ②(레퍼런스 보드 분석이 표지에 안 쓰임 — 하이링크·워크인 = 큰 실제 앱 화면, 다짐 = 실제 시설 사진 전면 + 2줄 제목, 바디랩 = 강한 단색 + 큰 숫자):
  //  이 브랜드 레퍼런스가 가까웠던 틀 중 지금 쓸 수 있는 것(사진·화면이 있어야 하는 틀은 그 소재가 있을 때만 · 글자뿐 틀 제외 · [다른 틀로] 뺀 틀 제외)이 있으면 그 틀들 안에서 고름 — 키트에 없어도(키트 색)
  const refPool = (bias.filter((t) => t in F.FEED_TEMPLATES) as import('./mktFeedTemplates').TemplateId[])
    .filter((t) => t !== 'panel' && t !== a.opts.notTemplate && F.eligible(t, hints, { photo: ranked.length > 0, photos: four.length, screen: shots.any.length > 0, screenWide: shots.wide.length > 0 }) && !F.plainCover(t, hints));
  if (refPool.length) rich = refPool;
  if (!rich.length) rich = F.COVER_FALLBACK.filter(elig);
  // 로컬 12/13 ② 밝은 판: 같은 브랜드 가장 가까운 글 표지가 진한 판이면 이번엔 밝은 판(번갈아 — 진한 판 3번 연속 없게) · 글만 고친 수정본은 쓰던 밝기 그대로
  // 로컬 12/14 2차(다짐 2건을 다시 그렸더니 둘 다 밝은 판 — 가까운 글이 대부분 밝기 기록 없는 예전 진한 판이라 새로 그린 글이 모두 밝은 판이 됨):
  //  같은 브랜드 같은 종류 글을 게시 순서로 세어 짝수 번째 = 키트 그대로, 홀수 번째 = 뒤집은 판(진한 키트 → 밝은 판, 밝은 키트 → 진한 판) — 이웃한 두 글은 늘 다름 · 글만 고친 수정본은 쓰던 밝기 그대로
  const natural: 'light' | 'dark' = F.isDark(a.kit.bg) ? 'dark' : 'light';
  const toneNo = await toneIndex(c);
  const flip = a.opts.template && (me?.tone === 'light' || me?.tone === 'dark') ? me.tone !== natural : toneNo % 2 === 1;
  const light = flip && natural === 'dark'; const deep = flip && natural === 'light';
  const lightable = (ts: import('./mktFeedTemplates').TemplateId[]) => { const ok = light ? ts.filter((t) => !F.DARK_ONLY.includes(t)) : ts; return ok.length ? ok : ts; }; // 밝은 판 차례면 늘 진한 틀(한마디형)은 뒤로
  rich = lightable(rich);
  const cho = { near: near.map((r) => r.t), usage, seed: `${c.id}:${c.current_version}`, prefer: a.opts.template, avoid: a.opts.notTemplate, bias };
  // #235: 캡처를 쓰는 표지는 면 배치 키트면 면 배치(사진 칸에 기기 틀째 — 브랜드 디자인 그대로), 아니면 휴대폰·노트북 틀(키트에 없어도 키트 색으로)
  const shotPool = [...(shots.tall.length ? ['phone' as const] : []), ...(shots.wide.length ? ['laptop' as const] : [])];
  const template = (forceShot ? (panelKit ? 'panel' : F.chooseTemplate(shotPool, cho)) : null) ?? F.chooseTemplate(rich.length ? rich : lightable(pool.filter((t) => !F.NOT_COVER.includes(t))), cho) ?? 'title'; // 쓸 수 있는 틀이 없으면 제목형(키트 색) · 로컬 12/13 ③ 번호 목록형은 표지로 안 씀
  const need = F.FEED_TEMPLATES[template].need as string | null;
  const pick = need === 'photo' ? ranked.slice(0, 1) : need === 'photos4' ? four : [];
  // 188차: 사진 틀은 칸(1080×H) 크기로 중요 부분 기준 자르기 + 보정, 4분할은 색만 보정(칸이 작아 자르기는 틀이 함)
  const { enhancePhoto } = await import('./mktPhotoFix');
  const files = (await Promise.all(pick.map(async (p) => {
    const raw0 = await libBytes(c.tenant, p.id, /^image\//).catch(() => null);
    const masked = raw0 ? await maskedBytes(c.tenant, p.id, raw0.data) : null; // 314차: 틀 사진도 얼굴 규칙(모르면 빈 칸)
    const raw = raw0 && masked ? { ...raw0, data: masked } : null;
    const fx = raw ? await enhancePhoto(raw.data, need === 'photo' && template !== 'panel' ? { w: 1080, h: a.H } : undefined) : null; // 면 배치 표지는 사진 칸이 가로라 색만
    return { p, f: raw && fx ? { ...raw, data: fx.data } : null, fixes: [...(fx?.fixes ?? []), ...(raw && masked !== raw0?.data ? [FACE_FIX] : [])] };
  }))).filter((x) => x.f);
  const panelShot = template === 'panel' && forceShot ? matched[0] : null; // #235 면 배치 표지 사진 칸에 넣을 캡처
  const screen = need === 'screen' ? shots.tall[0] ?? shots.any[0] ?? null : panelShot && !panelShot.wide ? panelShot : null; // 휴대폰 틀은 세로 캡처 먼저
  const screenWide = need === 'screen_wide' ? shots.wide[0] ?? null : panelShot?.wide ? panelShot : null;
  const usedShot = screen ?? screenWide;
  const screen2 = need === 'screen' && screen ? shots.tall.find((x) => x.id !== screen.id) ?? null : null; // 로컬 12/13 ④ 세로 캡처 2장 이상 = 겹친 두 대
  const tone = F.coverTone(template, a.kit, light, deep);
  // #235: 화면 브랜드인데 표지 글과 맞는 캡처가 없음 → '이 기능 화면 캡처 필요'(생성하지 않음 — 단색 표지 검사 대신 사진 검사 줄로 수정 요청 + 자료 요청)
  const capNeed = screenBrand && !usedShot && !keep?.length;
  if (capNeed) await (await import('./mktMaterials')).needMaterial(c, `이 기능 화면 캡처 필요 — 표지 글 「${cutAt(coverTxt.trim(), 30)}」에 나온 기능 화면이 자료실 «영상 화면 캡처»에 없습니다(사진을 생성하지 않음)`).catch(() => null);
  const gen = panelKit ? await genOn(c.tenant) : false; // #235: 생성 사진 자리는 회사 설정 '사진 생성'을 켰을 때만(기본 끔 — 끄면 사진 칸 없는 면 배치 표지)
  const set = F.EVENT_SETS[F.hash(c.id) % F.EVENT_SETS.length];
  // 315차: 사진 틀 키트인데 사진·화면·도표 없이 글자뿐인 표지(사진이 없어 목록형·제목형으로 감) = 단색 표지로 봄 → 승인함 대신 수정 요청 + 자료 요청
  const noPhotoPanel = template === 'panel' && !files.length && !panelShot; // 12/03: 사진 칸 없는 면 배치 표지 = 단색 표지가 아님(제목·작은 글·요점 칸) — 생성 사진 자리로 표시
  const textOnly = wantsPhoto && !files.length && !screen && !screenWide && !['prices', 'compare'].includes(need ?? '') && !noPhotoPanel && !capNeed;
  const png = await F.renderFeed({ t: template, kit: a.kit, brand: a.brand, H: a.H, h: hints, photo: files[0]?.f?.data ?? null, photos: files.map((x) => ({ data: x.f!.data, label: F.labelOf(x.p.title) })), screen: screen?.data ?? null, screenWide: screenWide?.data ?? null, logo: a.logo, font: a.font, set,
    cover: true, light, deep, screen2: screen2?.data ?? null, type: await (await import('./mktReference')).brandRefType(c.tenant, c.brand_id).catch(() => null) }); // #271 (라) 이 브랜드 레퍼런스 글씨
  return { png, template, tone, toneNo, photoIds: files.map((x) => x.p.id), photoTitle: files[0]?.p.title ?? null, photoFix: [...new Set(files.flatMap((x) => x.fixes))], scene: files.some((x) => !!x.p.scene), gen: files.some((x) => !!x.p.gen), coverText: { head: hints.head, sub: hints.sub, ...(hints.kicker && hints.kicker !== a.kit.kicker ? { kicker: hints.kicker } : {}) }, plain: !capNeed && (F.plainCover(template, hints) || textOnly), hold: noPhotoPanel ? held.id : null, holdWhy: noPhotoPanel && held.id ? held.why : null,
    need: capNeed ? 'capture' as const : noPhotoPanel && !held.id && gen && !screenBrand ? 'gen' as const : null, screenId: usedShot?.id ?? null, skipped: why.size ? pickSummary(why) : null }; // #224 skipped = 고른 사진 못 쓴 까닭 · 320차: 제목 시설 사진이 없으면 textOnly → 보류 + 그 시설 자료 요청(needMaterial 이 제목을 봄)
}

/**
 * #544(대표 10/24 '브랜드별 레퍼런스 업체와 비교해 개선한 뒤 승인 다시'): 브랜드 키트 '피드 틀'을 하나 이상 고르기 전에는
 * 정기·밤사이 자동 제작 시안을 승인함에 올리지 않고 초안으로 보관한다. 사람이 직접 누른 제작([지금 만들기]·[다시 만들기])과 [승인 요청]은 예외.
 */
export const templateReady = (brand: { feed?: { templates?: unknown } | null } | null | undefined) => Array.isArray(brand?.feed?.templates) && brand.feed.templates.length > 0;
export const HOLD_NOTE = '브랜드 템플릿 준비 전 — 자동 시안은 승인함에 올리지 않고 초안으로 보관합니다(대표 10/24)';
/** 시안이 없어서 단 문제 줄(#516) — 시안을 붙이면 지운다 */
export const VISUAL_ISSUE = /^(시안 이미지 없음|영상 시안 제작 중)/;
/** 시안 붙여 새 버전(같은 글). 시안이 없어서만 막혀 있던 글(수정 요청 상태)은 승인 대기로, 열린 이미지 제작 요청은 '서버 그리기로 대체'
 *  replace = 서버가 그린 시안만 붙어 있을 때 새로 그린 것으로 바꿈(다시 그리기). rv 2 = 글자 든 그래픽을 빼는 규칙으로 그림 · tried = 이 글에 써 본 바탕 사진 */
/** 287차: tail = 다시 그리기에서도 뒤쪽(블로그 본문 사진·장)을 extra 로 바꿈 · keep = 표지는 그대로(표지 기록 유지, 뒤쪽만 바꾼 새 버전) · body = 바뀐 원고('[사진 n]' 줄) */
export async function attachVisual(c: Content, fileId: string, note: string, actorId: string | null, photoId: string | null = null, replace = false, extra: string[] = [], more: { template?: string | null; tone?: string | null; toneNo?: number | null; photoIds?: string[]; pages?: CardPage[] | null; photoFix?: string[]; scene?: boolean; gen?: boolean; plain?: boolean; hold?: string | null; holdWhy?: HoldWhy | null; need?: NeedKind | null; screenId?: string | null; tail?: boolean; keep?: boolean; /** #250 서버가 그리지 않은 표지도 바꿈 */ force?: boolean; body?: string; coverText?: { head?: string; sub?: string; kicker?: string }; skipped?: PickSum | null; /** 정기 '시안 다시 그리기'가 붙임 — 다시 그린 횟수를 세어 끝을 냄 */ auto?: boolean } = {}) {
  const sql = db(); const M = await import('./marketing');
  return sql.begin(async (tx) => {
    const [cur] = await tx<any[]>`select id, current_version, status, quality from mkt_contents where id = ${c.id} for update`;
    if (!cur || cur.current_version !== c.current_version || ['published', 'canceled', 'approved'].includes(cur.status)) return null; // 그사이 바뀐 콘텐츠는 건너뜀
    const [prev] = await tx<{ body: string; media_ids: string[] }[]>`select body, media_ids from mkt_versions where content_id = ${c.id} and version = ${cur.current_version}`;
    const q = cur.quality ?? {};
    if (replace ? !(prev?.media_ids?.length && ((q.visual?.by === 'server' && String(prev.media_ids[0]) === q.visual.fileId) || more.force)) : prev?.media_ids?.length) return null;
    const v = cur.current_version + 1;
    const tried = [...new Set([...(replace ? ((q.visual?.tried ?? []) as string[]) : []), ...(replace && q.visual?.photoId ? [q.visual.photoId as string] : []), ...(photoId ? [photoId] : [])])].slice(-20);
    const prevTail = (prev?.media_ids ?? []).slice(1).map(String);
    const media = [fileId, ...(replace && prevTail.length && !more.tail ? prevTail : extra)]; // 다시 그리기: 블로그 본문 사진·카드뉴스 장은 그대로 — 표지 1장뿐이던 예전 글은 요청 C 장(extra)을 함께 붙임
    // 요청 C §3-3: 사진 수 규칙(피드 3~5장·스토리 3~5프레임·블로그 표지+3장)에 못 미치면 승인함에 못 올림 — 채워지면 그 줄을 지움
    const rule = M.mediaRule(c.channel, c.kind, media.length, !!c.auto);
    // 295차 #835: 표지가 단색 바탕 + 글자뿐(피드·스토리)이면 승인함에 못 올림 — 표지를 그대로 둔 새 버전(keep)은 예전 표시 그대로
    const plainBlock = (more.keep ? !!q.visual?.plain : !!more.plain) && plainCoverOf(c);
    const kept: Record<string, unknown> = { ...(q.visual ?? {}) }; delete kept.bodyIds;
    const visual: Record<string, unknown> = more.keep ? { ...kept, at: new Date().toISOString(), rv: 5, ...(media.length > 1 ? { bodyIds: media.slice(1) } : {}) }
      : { by: 'server', fileId, at: new Date().toISOString(), photoId, rv: 3, tried, ...(media.length > 1 ? { bodyIds: media.slice(1) } : {}), ...(more.template ? { template: more.template } : {}), ...((more.photoIds?.length ?? 0) > 1 ? { photoIds: more.photoIds } : {}), ...coverMark(more) };
    // 12/30(하이링크 04e8e706: 뒤쪽 사진만 바꾼 판이 매번 rv 5 로 남아 12/19 부터 하루 100번쯤 다시 그림): 정기 다시 그리기는 뒤쪽만 바꿨으면 그 판에서 검사 끝(rv 8),
    //  표지를 바꿨으면 한 번만 더 보고 끝 — 그래도 안 맞는 사진은 사람이 봄(승인함·수정 요청)
    if (more.auto) { const n = Number(q.visual?.redrawn ?? 0) + 1; visual.redrawn = n; if (more.keep || n >= REDRAW_MAX) visual.rv = 8; } else delete visual.redrawn;
    // #223 F: 승인 대기 전 사진 검사 — 걸리면 수정 요청, 검사 줄만 있다 풀리면 승인 대기
    const gate = await photoGate(c, media, visual, more.pages?.length ? more.pages : Array.isArray(q.pages) ? q.pages : null).catch(() => null);
    const issues = [...((q.issues ?? []) as string[]).filter((x) => !VISUAL_ISSUE.test(x) && !M.MEDIA_RULES.includes(x) && x !== PLAIN_ISSUE && !x.startsWith(PHOTO_SHORT) && !x.startsWith(GATE_PREFIX)), ...(rule ? [rule] : []), ...(plainBlock ? [PLAIN_ISSUE] : []), ...(gate ? [gate] : [])];
    const onlyVisual = q.passed === false && (q.issues ?? []).length > 0 && !issues.length;
    const status = (rule || plainBlock || gate) && ['pending', 'changes'].includes(cur.status) ? 'changes' : cur.status === 'changes' && onlyVisual ? 'pending' : cur.status;
    const quality = { ...q, issues, ...(onlyVisual ? { passed: true } : rule || plainBlock || gate ? { passed: false } : {}), ...(q.report ? { report: { ...q.report, v } } : {}), ...(more.pages?.length ? { pages: more.pages } : {}), visual };
    await tx`insert into mkt_versions (content_id, version, body, media_ids, note, created_by) values (${c.id}, ${v}, ${more.body ?? prev?.body ?? ''}, ${media}, ${note}, ${actorId})`;
    await tx`update mkt_contents set current_version = ${v}, status = ${status}, quality = ${tx.json(quality as never)}, reminded_at = null, updated_at = now() where id = ${c.id}`;
    await tx`update mkt_production_requests set status = 'canceled', reason = '서버 그리기로 시안을 붙임', decided_at = now() where content_id = ${c.id} and kind = 'image' and status in ('open', 'needs_approval')`;
    await tx`insert into mkt_credit_ledger (tenant, content_id, version, kind, credits, note, title) values (${c.tenant}, ${c.id}, ${v}, 'generate_image', 0, ${replace ? '시안 서버 다시 그리기 — 크레딧 0' : '시안 서버 그리기 — 크레딧 0'}, ${c.title})`;
    return { version: v, status: status as string };
  });
}

/** 정기 실행: 자동 제작분 중 시안 없이 승인 대기인 것에 시안을 그려 붙이고 재승인 요청(사람이 수정 요청한 것은 건드리지 않음)
 *  정기 실행 한 번(60초)에 다른 일도 있으므로 한 번에 4건·20초까지 — 남은 것은 다음 실행(15분)에 */
export async function fillMissingVisuals(tenant: string, limit = 4, budgetMs = 20000) {
  const sql = db(); const t0 = Date.now();
  const rows = await sql<(Content & { status: string; quality: any })[]>`select c.id, c.tenant, c.brand_id, c.title, c.channel, c.kind, c.created_by, c.is_test, c.current_version, c.status, c.quality, c.auto from mkt_contents c
    join mkt_versions v on v.content_id = c.id and v.version = c.current_version
    where c.tenant = ${tenant} and c.auto and c.status in ('pending', 'changes') and cardinality(v.media_ids) = 0 and c.channel in ('instagram', 'facebook', 'blog')
      and coalesce(c.kind, '') not in ('reels', 'shorts', 'video') and (c.scheduled_at is null or c.scheduled_at > now() - interval '1 day')
      and not exists (select 1 from mkt_decisions d where d.content_id = c.id and d.version = c.current_version and d.decision in ('changes', 'hold'))
    order by c.scheduled_at nulls last limit ${limit}`;
  const out: { id: string; version?: number; error?: string }[] = [];
  const M = await import('./mktAuto');
  for (const c of rows) {
    if (Date.now() - t0 > budgetMs) break;
    try {
      const [v] = await sql<{ body: string }[]>`select body from mkt_versions where content_id = ${c.id} and version = ${c.current_version}`;
      const d = await drawAutoVisual(c, v?.body ?? '', { bodyIds: c.quality?.bodyPlan ?? null }); // #235 ⓑ 원고가 고른 블로그 사진(그릴 때 실패해 못 붙였던 것)
      const after = await pagesAfterCover(c, v?.body ?? '', 1 + d.bodyIds.length, { exclude: new Set([...(d.photoId ? [d.photoId] : []), ...d.photoIds, ...(d.hold ? [d.hold] : []), ...(d.screenId ? [d.screenId] : [])]) }); // 요청 C: 카드뉴스 장·스토리 프레임·블로그 도표형 카드
      const r = await attachVisual(c, d.fileId, `시안 자동 그리기(서버·크레딧 0)${d.templateLabel ? ` — 틀: ${d.templateLabel}` : ''}${d.photoTitle ? ` — 사진: ${d.photoTitle}` : ' — 브랜드 색 바탕'}${d.bodyTitle ? ` · 본문 사진: ${d.bodyTitle}` : c.channel === 'blog' && !after.ids.length ? ' · 본문 사진 없음(실사를 붙여 주세요)' : ''}${after.note}${coverNote(d)}`, c.created_by, d.photoId, false, [...d.bodyIds, ...after.ids], { template: d.template, tone: d.tone, toneNo: d.toneNo, photoIds: d.photoIds, pages: after.pages, photoFix: d.photoFix, coverText: d.coverText, scene: d.scene, gen: d.gen, plain: d.plain, hold: d.hold, holdWhy: d.holdWhy, need: d.need, screenId: d.screenId, skipped: d.skipped });
      if (!r) continue;
      out.push({ id: c.id, version: r.version });
      if (r.status === 'pending') await M.mktNotify(sql, c, null, { approval: true, type: 'review_requested', title: `시안을 붙여 다시 올렸습니다(v${r.version}): ${c.title}`, body: '시안 없이 올라갔던 자동 제작 글에 서버가 그린 이미지를 붙였습니다 — 승인해 주세요',
        link: `/s/marketing/approvals?c=${c.id}`, entityType: 'mkt_content', entityId: c.id, dedupeKey: `mktvis:${c.id}:${r.version}` });
    } catch (e: any) { out.push({ id: c.id, error: String(e?.message ?? e).slice(0, 200) }); }
  }
  return out;
}

/** #516 후속(로컬 10/24 07:35 — 6건이 예전 그래픽 위에 그려져 글자가 겹침): 새 규칙(rv 2) 전에 그린 승인 전 서버 시안을 한 번씩 점검.
 *  쓴 바탕 사진이 글자 든 그래픽이면 새 규칙으로 다시 그려 새 버전(무료)·승인자 알림, 실사였으면 그대로 두고 표시만. 사람이 수정 요청·보류한 버전은 건드리지 않음 */
/**
 * 287차 #818(대표 "승인 대기 게시물들의 사진이 … 흔들리거나 초점이 안맞음에도 그대로"): 사진 중 흔들림·초점 나감인 것(넘겨준 id 그대로 돌려줌).
 * 얼굴 가림 사본은 원본 설명으로 봄 · 서버가 그린 그림(source ai — 도표형 카드 등)은 안 봄 · 선명도를 아직 안 잰 사진은 여기서 재서 원본 설명에 남김
 * (예전엔 정기 실행 mktSharp 를 기다렸음 — 마케팅 사진 범위 밖 사진은 영영 안 재질 수 있어 그 자리에서 잼, AI 호출 없음)
 */
/** 바꿀 까닭 — blur 흔들림·초점 · brand 브랜드 규칙 밖 · dup 같은 글 안 중복·가까운 글과 겹침 · topic 그 자리 글과 낱말이 하나도 안 맞음(289차 수정 요청 '문구와 사진 불일치') */
type Reason = 'blur' | 'brand' | 'dup' | 'topic';
type Bad = Map<string, Reason>;
/** 289차: 사진 쪽 글(이름·설명·태그·AI 설명·원본 영상)과 그 자리 글이 낱말 하나라도 맞는지 — 앞부분이 같으면 맞음('러닝머신이' ↔ '러닝머신'), 브랜드 이름은 안 셈 */
function topicHit(photo: string, text: string, skip: Set<string>) {
  const want = [...words(text)].filter((w) => !skip.has(w));
  return [...words(photo)].some((w) => !skip.has(w) && want.some((t) => t === w || (t.length >= 2 && w.length >= 2 && (t.startsWith(w) || w.startsWith(t)))));
}
/** 288차 #814-2(로컬 14:30: 워크인 블로그 본문에 다짐 현장 사진 — 온도조절기·조명 스위치): 흔들림에 더해 브랜드 키트 '시안 사진' 규칙 밖 사진(브랜드 이름 없는 사진·'앱 화면 캡처만'인데 실사)도 'brand' 로 */
async function badPhotosOf(tenant: string, ids: (string | null | undefined)[], rule: PhotoRule, o: { topic?: Map<string, string> } = {}): Promise<Bad> {
  const want = [...new Set(ids.filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x)))];
  if (!want.length) return new Map();
  const sql = db(); const P = await import('./mktPhotos');
  const rows = await sql<{ id: string; vid: string; key: string | null; vision: any; title: string; folder: string; tags: string[] | null; description: string | null; parent: string | null }[]>`select f.id::text, coalesce(o.id, f.id)::text as vid,
      coalesce(o.storage_key, f.storage_key) as key, coalesce(o.vision, f.vision) as vision, coalesce(nullif(coalesce(o.title, f.title), ''), coalesce(o.file_name, f.file_name)) as title,
      coalesce(o.folder, f.folder) as folder, coalesce(o.tags, f.tags) as tags, coalesce(o.description, f.description) as description,
      case when coalesce(o.source, f.source) = 'video_frame' then (select concat_ws(' ', coalesce(nullif(pv.title, ''), pv.file_name), pv.folder, array_to_string(pv.tags, ' ')) from library_files pv
        where pv.id::text = coalesce(o.meta, f.meta)->'video'->>'id' and pv.tenant = f.tenant) end as parent
    from library_files f left join library_files o on f.source = 'mosaic' and o.tenant = f.tenant and o.id::text = f.meta->>'of'
    where f.tenant = ${tenant} and f.id = any(${want}::uuid[]) and f.source is distinct from 'ai'`;
  const out: Bad = new Map();
  for (const r of rows) {
    if (rule.src === 'screen' ? !isCapture(r) : (rule.strict && !rule.own.some((n) => photoHas(r, n))) || (rule.src === 'scenes' && !isCapture(r) && !sceneOk(r) && !P.markedAd(r.tags))) { out.set(r.id, 'brand'); continue; } // #224 ①: 고른 사진은 '장면만' 예외
    let v = r.vision;
    if (visionOk(v) && typeof v.sharp !== 'number' && r.key) {
      let st: { max: number; med: number } | null = null;
      try { st = await P.sharpnessStats(await (await import('./storage')).getObject(r.key)); } catch { st = null; }
      const add = { sharp: st?.max ?? -1, sharpMed: st?.med ?? -1 };
      await sql`update library_files set vision = vision || ${sql.json(add as never)}::jsonb where id = ${r.vid}`;
      v = { ...v, ...add };
    }
    if (P.blurryPhoto(v)) out.set(r.id, 'blur');
    else if (o.topic?.has(r.id) && !topicHit(`${r.title} ${r.description ?? ''} ${(r.tags ?? []).join(' ')} ${visionText(v)} ${r.parent ?? ''}`, o.topic.get(r.id)!, words(rule.own.join(' ')))) out.set(r.id, 'topic');
  }
  return out;
}
/**
 * 287차: 뒤쪽 사진 중 흔들린 것만 바꿈(글 내용은 그대로) — null = 바꿀 것 없음
 * · 블로그 본문: 그 '[사진 n]' 줄 앞뒤 글과 맞는 다른 실사(얼굴 가림 사본 규칙 그대로)로 바꾸고 줄 설명도 새 사진 설명으로. 맞는 사진이 없으면 그 줄·사진을 빼고 번호를 당김(자동 글은 도표형 카드로 채움)
 * · 카드뉴스 장·스토리 프레임: 흔들린 장만 사진을 다시 고르고(남은 장 사진은 그대로) 장을 새로 그림. 장 수가 다르면(사람이 바꾼 장) 손대지 않음
 */
export type TailFix = { ids: string[]; body?: string; pages: CardPage[] | null; why: Partial<Record<Reason, number>> };
const tally = (rs: (Reason | undefined)[]) => rs.reduce<Partial<Record<Reason, number>>>((a, r) => (r ? { ...a, [r]: (a[r] ?? 0) + 1 } : a), {});
/** 바꾼 까닭 한 줄 — '흔들린·초점 나간 본문 사진 1장 · 브랜드 밖 본문 사진 2장' */
export const tailWhy = (why: Partial<Record<Reason, number>>, where: string) => [why.blur ? `흔들린·초점 나간 ${where} 사진 ${why.blur}장` : '', why.brand ? `브랜드 밖 ${where} 사진 ${why.brand}장` : '',
  why.dup ? `겹치는 ${where} 사진 ${why.dup}장` : '', why.topic ? `글과 안 맞는 ${where} 사진 ${why.topic}장` : ''].filter(Boolean).join(' · ');
async function freshTail(c: Content & { quality?: any }, v: { body: string; media_ids: string[] }, bad: Bad, exclude: Set<string>): Promise<TailFix | null> {
  const tail = (v.media_ids ?? []).slice(1).map(String);
  if (c.channel === 'blog') {
    if (!tail.some((id) => bad.has(id))) return null;
    const sql = db(); const { PHOTO_LINE } = await import('./mktText');
    const [b] = c.brand_id ? await sql<{ name: string }[]>`select name from mkt_brands where id = ${c.brand_id}` : [];
    const brand = (b?.name ?? '').replace(/^\s*\[시험\]\s*/, '').trim();
    const others = otherBrandNames(await otherBrands(c.tenant, c.brand_id, { site: false })).filter((x) => x !== brand);
    const orig = (await sql<{ of: string }[]>`select meta->>'of' as of from library_files where id = any(${tail}::uuid[]) and source = 'mosaic'`).map((r) => r.of);
    const used = new Set([...exclude, ...tail, ...orig, ...(await nearUsed(c).catch(() => new Set<string>()))]);
    const lines = v.body.split('\n');
    const lineOf = (n: number) => lines.findIndex((l) => { const m = l.trim().match(PHOTO_LINE); return !!m && !m[1] && Number(m[2]) === n; });
    const actor = await actorOf(c);
    const ids: string[] = []; const drop = new Set<number>();
    for (const [k, id] of tail.entries()) {
      if (!bad.has(id)) { ids.push(id); continue; }
      const li = lineOf(k + 1); // 본문 사진 k번째 = '[사진 k+1]' 줄(원고가 고른 순서) — 줄이 없던 예전 글은 글 전체로 고름
      const around = li >= 0 ? lines.slice(Math.max(0, li - 3), li + 4).join(' ') : v.body;
      const top = actor ? (await rankPhotos(c, brand, others, `${c.title} ${around}`, used, 'body'))[0] : undefined;
      if (!top || !actor) { if (li >= 0) drop.add(li); continue; }
      used.add(top.id);
      ids.push((await faceSafeIds(c.tenant, [top.id], actor))[0]);
      if (li >= 0) lines[li] = `[사진 ${k + 1}] ${cutAt((visionOk(top.vision) ? top.vision.caption : '') || top.description || top.title.replace(/\.[a-z0-9]{2,5}$/i, ''), 60).replace(/\s+/g, ' ')}`.trim();
    }
    let no = 0;
    const body = lines.flatMap((l, i) => {
      if (drop.has(i)) return [];
      if (!drop.size) return [l];
      const m = l.trim().match(PHOTO_LINE); return m && !m[1] ? [`[사진 ${++no}] ${m[3] ?? ''}`.trim()] : [l];
    }).join('\n').replace(/\n{3,}/g, '\n\n');
    const fill = ids.length < tail.length ? await pagesAfterCover(c, body, 1 + ids.length, { exclude: used }) : { ids: [] as string[] };
    return { ids: [...ids, ...fill.ids], body: body === v.body ? undefined : body, pages: null, why: tally(tail.map((id) => bad.get(id))) };
  }
  if (c.kind !== 'feed' && c.kind !== 'story') return null;
  const pages: CardPage[] = Array.isArray(c.quality?.pages) ? structuredClone(c.quality.pages) : [];
  const hit = pages.filter((p) => p.photoId && bad.has(p.photoId));
  if (!hit.length || tail.length !== pages.length) return null;
  const why = tally(hit.map((p) => bad.get(p.photoId!)));
  for (const p of hit) { delete p.photoId; delete p.rel; delete p.scene; delete p.gen; delete p.ref; }
  const ids = await drawPages(c, pages, { exclude, refill: true });
  return { ids, pages, why };
}
/** 사진 자리마다 그 자리 글 — 블로그 본문 사진 k번째 = '[사진 k+1]' 줄 앞뒤 3줄(줄이 없으면 제목+글), 카드 장 = 그 장 제목·글 */
async function slotTexts(c: Content & { quality?: any }, body: string, tail: string[], pages: CardPage[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  if (c.channel === 'blog') {
    const { PHOTO_LINE } = await import('./mktText'); const lines = body.split('\n');
    tail.forEach((id, k) => { const li = lines.findIndex((l) => { const x = l.trim().match(PHOTO_LINE); return !!x && !x[1] && Number(x[2]) === k + 1; }); m.set(id, li >= 0 ? lines.slice(Math.max(0, li - 3), li + 4).join(' ') : `${c.title} ${body}`); });
  } else for (const p of pages) if (p.photoId) m.set(p.photoId, `${p.title} ${p.body}`);
  return m;
}
/**
 * 289차 #814-2(대표 수정 요청 '다른 브랜드 사진·흔들림·중복·문구와 사진 불일치'): 수정본에서 뒤쪽 사진(블로그 본문·카드 장)도 같이 바꿈 —
 * 흔들림·브랜드 규칙 밖·같은 글 안 중복·가까운 글과 겹침, topic 이면 그 자리 글과 낱말이 안 맞는 사진까지. exclude = 표지에 쓴 사진. null = 바꿀 것 없음
 */
export async function fixTail(c: Content & { quality?: any }, v: { body: string; media_ids: string[] }, exclude: Set<string>, o: { topic?: boolean } = {}): Promise<TailFix | null> {
  const rule = await photoRule(c.tenant, c.brand_id);
  const pages: CardPage[] = Array.isArray(c.quality?.pages) ? c.quality.pages : [];
  const tail = (v.media_ids ?? []).slice(1).map(String);
  const ids = c.channel === 'blog' ? tail : pages.map((p) => p.photoId ?? null);
  const bad = await badPhotosOf(c.tenant, ids, rule, o.topic ? { topic: await slotTexts(c, v.body, tail, pages) } : {});
  const near = await nearUsed(c).catch(() => new Set<string>()); const seen = new Set(exclude);
  const real = new Set((await db()<{ id: string }[]>`select id::text from library_files where id = any(${ids.filter((x): x is string => !!x)}::uuid[]) and source is distinct from 'ai'`).map((r) => r.id)); // 서버가 그린 도표형 카드는 겹침을 안 셈
  for (const id of ids) { if (!id || bad.has(id) || !real.has(id)) continue; if (seen.has(id) || near.has(id)) bad.set(id, 'dup'); else seen.add(id); }
  return bad.size ? freshTail(c, v, bad, exclude) : null;
}
export type PhotoAudit = { total: number; blur: number; brand: number; dup: number; topic: number; faces: number; plain: boolean };
/** 289차 수정본 확인용 — 이 버전에 쓴 사진(표지·4분할 칸·블로그 본문·카드 장)을 흔들림·브랜드 밖·겹침·글과 안 맞음·얼굴 위치 모름(못 가림)·표지 사진 없음으로 셈(AI 호출 없음) */
export async function photoAudit(c: Content & { quality?: any }, media: string[], visual: any, pages: CardPage[] | null, body: string): Promise<PhotoAudit> {
  const rule = await photoRule(c.tenant, c.brand_id);
  const cover = [...new Set([visual?.photoId, ...(Array.isArray(visual?.photoIds) ? visual.photoIds : [])].filter((x): x is string => typeof x === 'string'))];
  const tail = media.slice(1).map(String); const ps = pages ?? [];
  const slots = c.channel === 'blog' ? tail : ps.map((p) => p.photoId).filter((x): x is string => !!x);
  const topic = await slotTexts(c, body, tail, ps); for (const id of cover) topic.set(id, `${c.title} ${body.slice(0, 400)}`);
  const all = [...cover, ...slots];
  const sql = db();
  const real = await sql<{ id: string; noboxes: boolean }[]>`select f.id::text, (coalesce(o.vision, f.vision)->>'faces' = 'true' and not (coalesce(o.vision, f.vision) ? 'faceBoxes') and f.source is distinct from 'mosaic') as noboxes
    from library_files f left join library_files o on f.source = 'mosaic' and o.tenant = f.tenant and o.id::text = f.meta->>'of' where f.tenant = ${c.tenant} and f.id = any(${all}::uuid[]) and f.source is distinct from 'ai'`;
  const ok = new Set(real.map((r) => r.id)); const list = all.filter((x) => ok.has(x));
  const bad = await badPhotosOf(c.tenant, list, rule, { topic });
  const near = await nearUsed(c).catch(() => new Set<string>()); const seen = new Set<string>(); let dup = 0;
  for (const id of list) { if (seen.has(id) || near.has(id)) dup++; seen.add(id); }
  const n = (r: Reason) => [...bad.values()].filter((x) => x === r).length;
  const template = typeof visual?.template === 'string' ? visual.template : '';
  return { total: new Set(list).size, blur: n('blur'), brand: n('brand'), dup, topic: n('topic'), faces: real.filter((r) => r.noboxes).length, plain: !cover.length && !['phone', 'laptop'].includes(template) };
}

/** 정기 실행이 한 시안을 스스로 다시 그리는 최대 횟수 */
const REDRAW_MAX = 2;
export async function redrawTextVisuals(tenant: string, limit = 8, budgetMs = 15000) {
  const sql = db(); const t0 = Date.now();
  // rv 8 = 295차 단색 표지까지 검사를 끝낸 표시(7 = 288차 브랜드 사진 규칙, 6 = 287차 뒤쪽 사진 흔들림, 5 = 286차 표지만)
  const rows = await sql<(Content & { status: string; quality: any })[]>`select c.id, c.tenant, c.brand_id, c.title, c.channel, c.kind, c.created_by, c.is_test, c.current_version, c.status, c.quality, c.auto from mkt_contents c
    join mkt_versions v on v.content_id = c.id and v.version = c.current_version
    where c.tenant = ${tenant} and c.status in ('pending', 'changes') and c.quality->'visual'->>'by' = 'server' and coalesce(c.quality->'visual'->>'rv', '1')::int < 8
      and cardinality(v.media_ids) >= 1 and v.media_ids[1]::text = c.quality->'visual'->>'fileId'
      and (c.scheduled_at is null or c.scheduled_at > now() - interval '1 day')
      and not exists (select 1 from mkt_decisions d where d.content_id = c.id and d.version = c.current_version and d.decision in ('changes', 'hold'))
    order by c.scheduled_at nulls last limit ${limit}`;
  const out: { id: string; version?: number; kept?: boolean; error?: string }[] = [];
  const M = await import('./mktAuto');
  for (const c of rows) {
    if (Date.now() - t0 > budgetMs) break;
    try {
      const vis = c.quality.visual;
      const [f] = vis.photoId !== undefined ? [{ photo: (vis.photoId as string | null) }] : await sql<{ photo: string | null }[]>`select meta->>'photoId' as photo from library_files where id = ${vis.fileId}`;
      const photoId = f?.photo ?? null;
      const [p] = photoId ? await sql<{ title: string; file_name: string; folder: string; tags: string[]; vision: unknown }[]>`select coalesce(nullif(title, ''), file_name) as title, file_name, folder, tags, vision from library_files where id = ${photoId}` : [];
      // 282차 #818 ⑤: 바탕 사진(4분할 틀이면 네 칸 모두)이 흔들림·초점 나감이면 승인 대기 시안도 한 번 다시 그림(서버·크레딧 0)
      // 288차: 브랜드 키트 '시안 사진' 규칙 밖 바탕 사진(브랜드 이름 없음·'앱 화면 캡처만'인데 실사)도 다시 그림
      const quad = Array.isArray(vis.photoIds) ? (vis.photoIds as string[]).filter((x) => x !== photoId) : [];
      const rule = await photoRule(c.tenant, c.brand_id);
      const coverBad = [...(await badPhotosOf(c.tenant, [p ? photoId : null, ...quad], rule)).values()];
      const blur = coverBad.includes('blur'); const offBrand = coverBad.includes('brand');
      // 295차 #835: 예전 규칙으로 그린 단색 바탕 + 글자 표지(피드·스토리)도 한 번 다시 그림 — 사진·화면·도표 틀이 되면 그것으로, 안 되면 '단색' 표시(수정 요청 + 실사 참고 생성 대상)
      const F = await import('./mktFeedTemplates');
      const [bk] = c.brand_id ? await sql<{ feed: any }[]>`select feed from mkt_brands where id = ${c.brand_id}` : [];
      const plainOld = plainCoverOf(c) && templateReady(bk) && !vis.plain && (vis.template ? F.plainCover(vis.template, { period: c.quality?.card?.period ?? '' }) : !photoId && !quad.length);
      const [v] = await sql<{ body: string; media_ids: string[] }[]>`select body, media_ids from mkt_versions where content_id = ${c.id} and version = ${c.current_version}`;
      const tried = (vis.tried ?? []) as string[];
      const d = (!p || backdropOk(p)) && !coverBad.length && !plainOld ? null : await drawAutoVisual(c, v?.body ?? '', { exclude: new Set([...(photoId ? [photoId] : []), ...quad, ...tried]) });
      // 287차: 뒤쪽 사진(블로그 본문 사진·카드뉴스 장 사진) — 표지에 새로 쓴 사진은 장에 다시 안 씀
      const bad = v ? await badPhotosOf(c.tenant, c.channel === 'blog' ? (v.media_ids ?? []).slice(1).map(String) : ((c.quality.pages ?? []) as CardPage[]).map((x) => x.photoId), rule) : new Map() as Bad;
      const tail = bad.size && v ? await freshTail(c, v, bad, new Set([...(photoId ? [photoId] : []), ...quad, ...(d?.photoId ? [d.photoId] : []), ...(d?.photoIds ?? [])])) : null;
      if (!d && !tail) { // 브랜드 색 바탕·고른 사진·뒤쪽 사진 모두 괜찮음 → 표시만
        await sql`update mkt_contents set quality = jsonb_set(quality, '{visual}', (quality->'visual') || ${sql.json({ rv: 8, ...(photoId ? { photoId } : {}) } as never)}::jsonb) where id = ${c.id}`;
        if (Number(vis.rv ?? 1) < 3) out.push({ id: c.id, kept: true }); // 흔들림·브랜드·단색 검사만 더한 것(3~7 → 8)은 따로 알리지 않음
        continue;
      }
      const where = c.channel === 'blog' ? '본문' : c.kind === 'story' ? '프레임' : '카드';
      const shook = tail ? ` · ${tailWhy(tail.why, where)} 바꿈` : '';
      let r: Awaited<ReturnType<typeof attachVisual>>;
      if (!d) r = await attachVisual(c, vis.fileId, `시안 사진 바꾸기(서버·크레딧 0) — 표지는 그대로${shook}`, c.created_by, photoId, true, tail!.ids, { pages: tail!.pages, tail: true, keep: true, auto: true, body: tail!.body });
      else {
        const after = tail ? { ids: tail.ids, note: shook, pages: tail.pages } : (v?.media_ids?.length ?? 0) <= 1 ? await pagesAfterCover(c, v?.body ?? '', 1, { exclude: new Set([...(d.photoId ? [d.photoId] : []), ...d.photoIds, ...(d.hold ? [d.hold] : []), ...(d.screenId ? [d.screenId] : [])]) }) : { ids: [] as string[], note: '', pages: null }; // 요청 C: 표지 1장뿐이던 예전 글은 장도 함께
        const q = { ...c.quality, visual: { ...vis, photoId } };
        await sql`update mkt_contents set quality = ${sql.json(q as never)} where id = ${c.id} and current_version = ${c.current_version}`;
        r = await attachVisual(c, d.fileId, `시안 다시 그리기(${blur ? '흔들린·초점 나간 바탕 사진 바꿈 · ' : ''}${offBrand ? '브랜드 밖 바탕 사진 바꿈 · ' : ''}${plainOld ? '단색 바탕 + 글자 표지 바꿈 · ' : ''}바탕 = 브랜드 색 또는 고른 사진·서버·크레딧 0)${d.templateLabel ? ` — 틀: ${d.templateLabel}` : ''}${d.photoTitle ? ` — 사진: ${d.photoTitle}` : ' — 브랜드 색 바탕'}${after.note}${coverNote(d)}`, c.created_by, d.photoId, true, after.ids, { template: d.template, tone: d.tone, toneNo: d.toneNo, photoIds: d.photoIds, pages: after.pages, photoFix: d.photoFix, coverText: d.coverText, scene: d.scene, gen: d.gen, plain: d.plain, hold: d.hold, holdWhy: d.holdWhy, need: d.need, screenId: d.screenId, skipped: d.skipped, tail: !!tail, auto: true, body: tail?.body });
      }
      if (!r) continue;
      out.push({ id: c.id, version: r.version });
      if (d?.plain && plainCoverOf(c)) await (await import('./mktMaterials')).needMaterial(c).catch(() => null); // 296차 #836: 다시 그려도 단색 → 자료 요청
      // 로컬 08:15 (d): 다시 그린 알림은 같은 글에 한 번만
      if (r.status === 'pending') await M.mktNotify(sql, c, null, { approval: true, type: 'review_requested', title: `시안을 다시 그렸습니다(v${r.version}): ${c.title}`,
        body: plainOld && !blur && !offBrand && !tail ? '단색 바탕에 글자만 있던 표지를 사진·화면·도표가 든 표지로 새로 그렸습니다 — 승인해 주세요' : blur || offBrand || tail ? `${blur || offBrand ? '바탕' : where} 사진이 ${(blur || tail?.why.blur) && (offBrand || tail?.why.brand) ? '흔들렸거나 이 브랜드 사진이 아니어서' : blur || tail?.why.blur ? '흔들렸거나 초점이 맞지 않아' : '이 브랜드 사진이 아니어서'} 다른 사진(또는 브랜드 색 바탕)으로 바꿨습니다 — 승인해 주세요` : '바탕 그림의 글자와 겹치던 시안을 브랜드 색 바탕(또는 고른 사진)으로 새로 그렸습니다 — 승인해 주세요',
        link: `/s/marketing/approvals?c=${c.id}`, entityType: 'mkt_content', entityId: c.id, dedupeKey: `mktvisr:${c.id}` });
    } catch (e: any) { out.push({ id: c.id, error: String(e?.message ?? e).slice(0, 200) }); }
  }
  return out;
}

/**
 * 296차 #836: 자료 요청으로 사진·화면이 오면 그 브랜드의 단색 표지 글(승인 대기·수정 요청, 서버 시안)을 다시 그림 — 표지만 새로(뒤쪽 장은 그대로),
 * 단색이 풀리면 사유 줄을 지우고 승인 대기 + 알림. 그래도 단색이면 붙이지 않음(되풀이 없음)
 */
export async function redrawPlainForBrand(tenant: string, brandId: string, limit = 6) {
  const sql = db();
  const rows = await sql<(Content & { status: string; quality: any })[]>`select c.id, c.tenant, c.brand_id, c.title, c.channel, c.kind, c.created_by, c.is_test, c.current_version, c.status, c.quality, c.auto from mkt_contents c
    join mkt_versions v on v.content_id = c.id and v.version = c.current_version
    where c.tenant = ${tenant} and c.brand_id = ${brandId} and c.status in ('pending', 'changes') and c.quality->'visual'->>'by' = 'server' and c.quality->'visual'->>'plain' = 'true'
      and cardinality(v.media_ids) >= 1 and v.media_ids[1]::text = c.quality->'visual'->>'fileId'
    order by c.scheduled_at nulls last limit ${limit}`;
  const out: { id: string; version?: number; status?: string; still?: boolean; error?: string }[] = [];
  const M = await import('./mktAuto');
  for (const c of rows) {
    try {
      const [v] = await sql<{ body: string }[]>`select body from mkt_versions where content_id = ${c.id} and version = ${c.current_version}`;
      const d = await drawAutoVisual(c, v?.body ?? '', { exclude: new Set((c.quality.visual.tried ?? []) as string[]) });
      if (d.plain) { out.push({ id: c.id, still: true }); continue; }
      const r = await attachVisual(c, d.fileId, `받은 자료로 표지 다시 그리기(서버·크레딧 0)${d.templateLabel ? ` — 틀: ${d.templateLabel}` : ''}${d.photoTitle ? ` · 사진: ${d.photoTitle}` : ''}`, c.created_by, d.photoId, true, [],
        { template: d.template, tone: d.tone, toneNo: d.toneNo, photoIds: d.photoIds, photoFix: d.photoFix, coverText: d.coverText, scene: d.scene, gen: d.gen, plain: d.plain, hold: d.hold, holdWhy: d.holdWhy, need: d.need, screenId: d.screenId, skipped: d.skipped });
      if (!r) continue;
      out.push({ id: c.id, version: r.version, status: r.status });
      if (r.status === 'pending') await M.mktNotify(sql, c, null, { approval: true, type: 'review_requested', title: `받은 자료로 표지를 다시 그렸습니다(v${r.version}): ${c.title}`,
        body: '자료 요청으로 받은 사진·화면으로 단색 바탕 표지를 바꿨습니다 — 승인해 주세요', link: `/s/marketing/approvals?c=${c.id}`, entityType: 'mkt_content', entityId: c.id, dedupeKey: `mktmatr:${c.id}:${r.version}` });
    } catch (e: any) { out.push({ id: c.id, error: String(e?.message ?? e).slice(0, 200) }); }
  }
  return out;
}

/** #1178 레퍼런스 보드 [이 스타일로 만들기]: 레퍼런스에서 뽑은 '틀·분위기'만 받아 **우리** 브랜드 키트(색·글꼴·로고)와 **우리** 자료실 사진으로 한 장 —
 *  레퍼런스 그림 자체는 쓰지 않음(생성 AI 로도 안 보냄). 틀이 이 글·자료로 안 되면(사진 없음·핵심 3개 미만 등) 가까운 틀로 바꿈. 저장·자료실 기록 없음(그림만 돌려줌) */
export async function referenceRender(tenant: string, brandId: string, o: { templates: string[]; title: string; body: string; tone?: 'dark' | 'light' | null; type?: import('./mktFeedTemplates').RefType | null }) {
  const sql = db(); const F = await import('./mktFeedTemplates'); const D = await import('./mktCarouselDraw'); const { libBytes } = await import('./mktVideo');
  const [b] = await sql<any[]>`select id, name, color, video, feed, intro from mkt_brands where id = ${brandId} and tenant = ${tenant}`;
  if (!b) throw notFound('브랜드를 찾을 수 없습니다');
  const brand = String(b.name).replace(/^\s*\[시험\]\s*/, '').trim();
  const others = otherBrandNames(await otherBrands(tenant, brandId, { site: false })).filter((n) => n !== brand);
  let kit = F.kitOf(b.feed, await D.brandColorInfo(tenant, b), brand);
  if (o.tone) { // 분위기(어둡게·밝게)만 맞추고 색은 우리 브랜드 색에서 — 글자 색은 바탕에 맞춰 다시
    const bg = F.mix(kit.bg, o.tone === 'dark' ? '#000000' : '#FFFFFF', o.tone === 'dark' ? 0.35 : 0.6);
    const dk = D.lum(bg) < 0.45;
    kit = { ...kit, bg, bg2: F.mix(bg, dk ? '#FFFFFF' : '#000000', dk ? 0.12 : 0.16), accent: F.ink(kit.accent, bg), text: dk ? '#FFFFFF' : '#111827' };
  }
  const { head, sub } = headlineOf(o.title, o.body);
  const h = F.hintsOf({ head, sub, title: o.title, body: o.body, card: null, kit });
  const fake = { id: '00000000-0000-0000-0000-000000000000', tenant, brand_id: brandId, title: o.title, channel: 'instagram', kind: 'feed', created_by: null, current_version: 0 };
  const ranked = await distinctPhotos(await rankPhotos(fake as never, brand, others, `${o.title} ${o.body}`), 4);
  const files = (await Promise.all(ranked.map(async (p) => {
    const raw = await libBytes(tenant, p.id, /^image\//).catch(() => null);
    const masked = raw ? await maskedBytes(tenant, p.id, raw.data) : null;
    return { p, f: raw && masked ? { ...raw, data: masked } : null };
  }))).filter((x) => x.f);
  const shots = await screenShots(tenant, brand, others, await photoRule(tenant, brandId)); const screen = shots.tall[0] ?? shots.any[0] ?? null; const screenWide = shots.wide[0] ?? null;
  const assets = { photo: files.length > 0, photos: files.length, screen: !!screen, screenWide: !!screenWide };
  const ok = (t: string): t is import('./mktFeedTemplates').TemplateId => (F.TEMPLATE_IDS as string[]).includes(t) && F.eligible(t as never, h, assets);
  const chain = [...o.templates, ...(assets.photo ? ['photo_fade', 'photo_dim'] : []), 'title'];
  const tp = chain.find(ok) ?? 'title';
  const [lg, ft] = await Promise.all([libBytes(tenant, b.video?.logoFileId, /^image\//).catch(() => null), libBytes(tenant, b.video?.fontFileId, /font|\.(otf|ttf)$/i).catch(() => null)]);
  const png = await F.renderFeed({ t: tp, kit, brand, H: 1350, h, photo: files[0]?.f?.data ?? null, photos: files.map((x) => ({ data: x.f!.data, label: F.labelOf(x.p.title) })),
    screen: screen?.data ?? null, screenWide: screenWide?.data ?? null, logo: lg?.data ?? null, font: ft && /\.(otf|ttf)$/i.test(ft.name) ? ft.data : null, type: o.type ?? null, cover: true });
  return { png, template: tp, wanted: o.templates[0] ?? null, photoIds: files.map((x) => x.p.id), kit: { bg: kit.bg, accent: kit.accent, brandColor: b.color ?? null } };
}

/** #544 브랜드 키트 [피드 틀 미리보기]: 저장 전 값(feed)으로 틀마다 한 장씩 — 이 브랜드의 최근 글(없으면 소개)로 그림. 사진·화면이 없으면 회색 자리(안내 줄 같이)
 *  관리자만(키트를 고칠 수 있는 사람) · 저장·자료실 기록 없음 */
export async function feedPreview(u: SessionUser, id: string, i: { feed?: import('./mktFeedTemplates').FeedStored; all?: boolean }) {
  await assertSpace(u, 'marketing');
  if (!isAdmin(u)) throw forbidden('브랜드 키트는 관리자만 고칠 수 있습니다');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('브랜드를 찾을 수 없습니다');
  const sql = db(); const t = tenantOf(u); const F = await import('./mktFeedTemplates'); const D = await import('./mktCarouselDraw'); const { libBytes } = await import('./mktVideo');
  const [b] = await sql<any[]>`select id, name, color, video, feed, intro from mkt_brands where id = ${id} and tenant = ${t}`;
  if (!b) throw notFound('브랜드를 찾을 수 없습니다');
  const feed = i.feed ? F.normalizeFeed(i.feed) : b.feed;
  const brand = String(b.name).replace(/^\s*\[시험\]\s*/, '').trim();
  const others = otherBrandNames(await otherBrands(t, id, { site: false })).filter((n) => n !== brand);
  const color = await D.brandColorInfo(t, { ...b, feed });
  const kit = F.kitOf(feed, color, brand);
  const [last] = await sql<{ title: string; body: string; card: any }[]>`select c.title, v.body, c.quality->'card' as card from mkt_contents c join mkt_versions v on v.content_id = c.id and v.version = c.current_version
    where c.tenant = ${t} and c.brand_id = ${id} and c.channel in ('instagram', 'facebook') and c.status <> 'canceled' and length(v.body) > 10 order by c.updated_at desc limit 1`;
  const title = (last?.title ?? `${brand} 이번 주 소식`).replace(/^\s*\[시험\]\s*/, ''); const body = last?.body ?? String(b.intro || `${brand}의 이번 주 소식을 알려 드립니다`);
  const { head, sub } = headlineOf(title, body);
  const real = F.hintsOf({ head, sub, title, body, card: last?.card, kit });
  const h = { ...real, points: real.points.length >= 3 ? real.points : ['핵심 내용 하나', '핵심 내용 둘', '핵심 내용 셋'], left: real.left || '예전 방식', right: real.right || '새 방식',
    prices: real.prices.length >= 2 ? real.prices : [{ label: '1개월', value: '금액' }, { label: '3개월', value: '금액' }, { label: '6개월', value: '금액' }] };
  const fake = { id: '00000000-0000-0000-0000-000000000000', tenant: t, brand_id: id, title, channel: 'instagram', kind: 'feed', created_by: null, current_version: 0 };
  // 318차(로컬 11/01 '4칸 틀만 지정해서 그려 볼 시험 경로'): 미리보기도 실제 표지와 같은 규칙 — 같은 그림·같은 영상 장면은 한 장씩(317차), 얼굴은 가린 사본·자리 모르면 뺌(314차)
  const ranked = await distinctPhotos(await rankPhotos(fake, brand, others, `${title} ${body}`, new Set(), 'cover', { ...(await loadPool(fake)), allowUsed: true }), 4); // 미리보기는 쓴 사진도(대표 11/30 G 는 실제 시안만)
  const files = (await Promise.all(ranked.map(async (p) => {
    const raw = await libBytes(t, p.id, /^image\//).catch(() => null);
    const masked = raw ? await maskedBytes(t, p.id, raw.data) : null;
    return { p, f: raw && masked ? { ...raw, data: masked } : null };
  }))).filter((x) => x.f);
  const shots = await screenShots(t, brand, others, await photoRule(t, id)); const screen = shots.tall[0] ?? shots.any[0] ?? null; const screenWide = shots.wide[0] ?? null; // #262 세로 = 휴대폰 틀 · 가로 = 노트북 틀
  const sharp = (await import('sharp')).default;
  const gray = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#9CA3AF' } }).jpeg().toBuffer(); // 사진·화면 자리(예시)
  const grayWide = await sharp({ create: { width: 1366, height: 854, channels: 3, background: '#9CA3AF' } }).jpeg().toBuffer(); // #262 노트북 화면 자리(예시)
  const photos = files.length >= 4 ? files.map((x) => ({ data: x.f!.data, label: F.labelOf(x.p.title) })) : [...files.map((x) => ({ data: x.f!.data, label: F.labelOf(x.p.title) })), ...Array.from({ length: 4 - files.length }, () => ({ data: gray, label: '사진 자리' }))];
  const [lg, ft] = await Promise.all([libBytes(t, b.video?.logoFileId, /^image\//).catch(() => null), libBytes(t, b.video?.fontFileId, /font|\.(otf|ttf)$/i).catch(() => null)]);
  const list = i.all || !kit.templates.length ? F.TEMPLATE_IDS : kit.templates;
  const images = [];
  for (const [k, tp] of list.entries()) {
    const need = F.FEED_TEMPLATES[tp].need as string | null;
    const note = need === 'photo' && !files.length ? "회색 = 사진 자리 — 사진 AI 설명에서 이 브랜드의 글자 없는 실사를 [광고에 씀]으로 고르면 이 틀을 씁니다"
      : need === 'photos4' && files.length < 4 ? `사진 ${files.length}장 — 시안 바탕 사진이 4장 이상일 때 이 틀을 씁니다` : need === 'screen' && !screen ? "회색 = 화면 자리 — 자료실 '영상 화면 캡처' 폴더에 화면 캡처를 올리면 이 틀을 씁니다" : need === 'screen_wide' && !screenWide ? "회색 = 화면 자리 — 자료실 '영상 화면 캡처' 폴더에 PC(가로) 화면 캡처를 올리면 이 틀을 씁니다"
        : need === 'points' && real.points.length < 3 ? '예시 글 — 글에 핵심이 3개 이상일 때 이 틀을 씁니다' : need === 'compare' && !(real.left && real.right) ? '예시 글 — 글이 두 가지를 견줄 때 이 틀을 씁니다'
          : need === 'prices' && real.prices.length < 2 ? '예시 금액 — 브랜드 키트 재료(주력 상품)에 금액이 2개 이상 있을 때 이 틀을 씁니다' : null;
    const png = await F.renderFeed({ t: tp, kit, brand, H: 1350, h, photo: photos[0].data, photos, screen: screen?.data ?? gray, screenWide: screenWide?.data ?? grayWide, logo: lg?.data ?? null, font: ft && /\.(otf|ttf)$/i.test(ft.name) ? ft.data : null, set: F.EVENT_SETS[k % F.EVENT_SETS.length], cover: !F.NOT_COVER.includes(tp) });
    const jpg = await sharp(png).resize(540).jpeg({ quality: 82 }).toBuffer();
    images.push({ template: tp, label: F.FEED_TEMPLATES[tp].label, desc: F.FEED_TEMPLATES[tp].desc, note, src: `data:image/jpeg;base64,${jpg.toString('base64')}` });
  }
  return { color, sample: { title, fromContent: !!last, photoIds: files.map((x) => x.p.id) }, images };
}

/** 승인함 [지금 만들기]: 마케팅 공간 사람 — 그 자리에서 그려 붙이고 재승인 대기
 *  redraw = [다시 그리기(무료)]: 서버가 그린 시안만 붙어 있을 때 이 글에 써 본 사진을 빼고 다시 그려 새 버전(쓸 사진이 없으면 브랜드 색 바탕) */
export async function makeVisualNow(u: SessionUser, id: string, opts: { redraw?: boolean; force?: boolean } = {}) {
  const M = await import('./mktManual'); // 대표 11/30 A: 사람이 누른 다시 그리기 — 일시정지여도 사진 생성 설정대로
  const r = await M.manualRun(() => makeVisualOnce(u, id, opts));
  // #259(데스크톱 12/08: [다시 그리기] 3건 뒤 크레딧 +13 = 사진 2장 — 응답은 '크레딧 0'): 다시 그리기(무료)는 생성을 시작하지 않음.
  //  생성 자리는 [지금 만들기]·[빈 칸 채우기]·정기 실행(사진 생성 켬 + 자동 일시정지 아님)에서만 채움
  if (!opts.redraw) await M.manualRun(async () => (await import('./mktPhotoGen')).fillAfterManual(id)).catch(() => null);
  if (r && 'version' in r && r.version) await reauditDrawn(id, r.version).catch(() => null);
  return r;
}
/** #245(로컬 12/12: [다른 틀로 다시 그리기] 뒤 v7 승인 카드에 'AI 대조 통과'가 사라짐): 새로 그린 판은 AI 사진·글 대조를 바로 다시 —
 *  '대조 중' 표시(그동안 [승인] 없음) → 끝나면 '대조 통과' 또는 수정 요청. 예전에는 정기 실행(15~30분)이 돌 때까지 아무 표시가 없었음.
 *  대조 끔·시험 글·회사 자동 AI 꺼짐이면 하지 않음(정기 실행과 같은 조건) */
async function reauditDrawn(id: string, version: number) {
  const PA = await import('./mktPhotoAudit');
  if (!PA.auditOn()) return;
  const sql = db();
  const [c] = await sql<{ tenant: string; is_test: boolean; current_version: number }[]>`select tenant, is_test, current_version from mkt_contents where id = ${id} and deleted_at is null`;
  if (!c || c.is_test || c.current_version !== version) return;
  if (!(await (await import('./ai/consent')).companyAiAuto(c.tenant, sql).catch(() => false))) return;
  await sql`update mkt_contents set quality = coalesce(quality, '{}'::jsonb) || ${sql.json({ photoAudit: { v: 1, at: new Date().toISOString(), version, pending: true } } as never)} where id = ${id} and current_version = ${version}`;
  const run = async () => { await PA.auditContent(id).catch(() => null); };
  try { (await import('next/server')).after(run); } catch { void run(); }
}
async function makeVisualOnce(u: SessionUser, id: string, opts: { redraw?: boolean; force?: boolean }) {
  await assertSpace(u, 'marketing');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('콘텐츠를 찾을 수 없습니다');
  const sql = db();
  const [c] = await sql<(Content & { status: string; quality: any })[]>`select id, tenant, brand_id, title, channel, kind, created_by, is_test, current_version, status, quality, auto from mkt_contents where id = ${id} and tenant = ${tenantOf(u)}`;
  if (!c) throw notFound('콘텐츠를 찾을 수 없습니다');
  if (!serverVisual(c)) throw badRequest(c.channel === 'threads' ? '스레드는 글만으로 올릴 수 있습니다' : c.channel === 'other' ? '기타(광고 문구 등)는 글만으로 승인할 수 있습니다 — 그림이 필요하면 상세에서 사진을 붙여 주세요' : '영상 시안은 서버가 그리지 않습니다 — 제작 요청 카드(제작의뢰실)로 만들어 주세요');
  if (['published', 'canceled'].includes(c.status)) throw badRequest('게시했거나 취소한 콘텐츠입니다');
  const [v] = await sql<{ body: string; media_ids: string[] }[]>`select body, media_ids from mkt_versions where content_id = ${id} and version = ${c.current_version}`;
  const vis = c.quality?.visual;
  if (opts.redraw) {
    if (c.status === 'approved') throw badRequest('승인한 콘텐츠입니다 — [게시 전 수정 요청]으로 고쳐 주세요');
    // #250(데스크톱 12/08 15:50 '수정 요청 시안 24건에 [다시 그리기]가 없음'): 서버가 그리지 않은 표지(AI 생성·직접 붙인 것)도
    //   force 면 자료실 사진으로 새 표지를 그려 새 판으로(지금 판은 이전 판으로 남음) — 승인한 글은 그대로 막음
    if (!(v?.media_ids?.length && vis?.by === 'server' && String(v.media_ids[0]) === vis.fileId) && !opts.force) throw badRequest('서버가 그린 시안만 다시 그릴 수 있습니다 — 직접 붙인 시안은 수정본으로 바꾸거나 [자료실 사진으로 새로 그리기]를 눌러 주세요');
  } else if (v?.media_ids?.length) throw badRequest('이미 시안이 있습니다');
  let exclude = new Set<string>();
  if (opts.redraw && vis?.fileId) { // 이 글에 써 본 바탕 사진은 빼고(예전 그림은 자료실 meta 에 사진 id)
    const [f] = vis?.photoId ? [{ photo: vis.photoId as string }] : await sql<{ photo: string | null }[]>`select meta->>'photoId' as photo from library_files where id = ${vis.fileId}`;
    exclude = new Set([...((vis.tried ?? []) as string[]), ...(f?.photo ? [f.photo] : [])]);
    if (f?.photo && !vis.photoId) await sql`update mkt_contents set quality = jsonb_set(quality, '{visual}', (quality->'visual') || ${sql.json({ photoId: f.photo } as never)}::jsonb) where id = ${id}`;
  }
  // 로컬 08:15 (c): [브랜드 색으로 다시 그리기] · #544 피드 틀이 있는 브랜드는 [다른 틀로 다시 그리기](지금 틀은 빼고)
  // #235 ⓑ 블로그: 다시 그리기는 붙어 있는 본문 사진을 표지 바탕으로 다시 쓰지 않음 · 처음 그리기는 원고가 고른 사진(bodyPlan)을 붙임
  const bodyIds = opts.redraw ? (v?.media_ids ?? []).slice(1).map(String) : (c.quality?.bodyPlan ?? null);
  const d = await drawAutoVisual(c, v?.body ?? '', { actor: u, exclude, brandOnly: !!opts.redraw, notTemplate: opts.redraw ? vis?.template ?? null : null, bodyIds });
  // 요청 C: 처음 그릴 때 카드뉴스 장·도표형 카드도 함께 · 다시 그리기는 표지만(장은 그대로) — 표지 1장뿐이던 예전 글은 다시 그릴 때 장도 붙임
  const coverIds = new Set([...(d.photoId ? [d.photoId] : []), ...d.photoIds, ...(d.hold ? [d.hold] : []), ...(d.screenId ? [d.screenId] : [])]); // 188차: 장에 표지 사진을 다시 쓰지 않게
  // 12/03 데스크톱(대표 "글은 그대로 두고"): 면 배치형 브랜드는 [다시 그리기]가 장까지 새 규칙(장마다 그 장 글과 맞는 사진 · 다른 업체 이름이 보이는 원본은 보정 대기 · 맞는 사진 없는 장은 생성 사진 자리/글·구조 장)으로 — 원고·장 글은 그대로
  // #276(데스크톱 12/10 ed03ae42: 다시 그리기에 표지·⑤만 바뀌고 3·4·5장은 그대로): 다시 그리기는 표지를 다른 틀로 고르므로 d.template 대신 브랜드 키트가 면 배치형인지로 봄
  const panelKit = opts.redraw && c.kind !== 'story' && (d.template === 'panel' || (await brandDraw(c)).kit.templates.includes('panel'));
  const full = panelKit && Array.isArray(c.quality?.pages) && (c.quality.pages as CardPage[]).length > 0 && (v?.media_ids?.length ?? 0) > 1
    ? await (async () => { let pages = JSON.parse(JSON.stringify(c.quality.pages)) as CardPage[];
      // #245 (가)(데스크톱 12/08 워크인 피드 v2: 면 배치형 [다른 틀로 다시 그리기]가 옛 장 1장만 다시 그려 카드 2장 그대로): 장이 모자라면 처음 제작과 같은 규칙(본문 줄·핵심·행동 장)으로 채워 3~5장
      if (c.kind === 'feed' && pages.length < PAGES_MIN - 1) pages = pagesOf(c.kind, pages, v?.body ?? '', await contactOf(c), c.quality?.card?.points ?? []);
      else if (c.kind === 'feed') pages = withContent(c.kind, pages, v?.body ?? '', await contactOf(c)); // 로컬 12/14 2차 라: 면 배치도 본문 핵심 내용 장
      const ids = await drawPages(c, pages, { actor: u, exclude: coverIds }); return { ids, note: ` · 장 ${ids.length}장도 다시 그림(글 그대로 · 장마다 그 장 글과 맞는 사진) ${photoNote(pages)}`.trimEnd(), pages }; })()
    : null;
  // #257(대표 12/08 '시안 열어 보면 2장밖에 없거나 관련 없는 사진'): 예전 규칙(303차 — 맞는 사진이 없는 장을 뺌)으로 2장이 된 피드나 '관련 약함' 사진이 깔린 피드는
  //  [다시 그리기]가 표지만이 아니라 장도 지금 규칙으로 다시 그림 — 장 3~5장(글 그대로, 모자라면 본문 줄·행동 장으로 채움), 맞는 실사가 없는 장은 브랜드 색 글 카드(생성을 켰으면 1장 생성 자리)
  const oldPages = Array.isArray(c.quality?.pages) ? (c.quality.pages as CardPage[]) : [];
  const thin = !full && opts.redraw && c.kind === 'feed' && d.template !== 'panel' && (v?.media_ids?.length ?? 0) > 1
    && ((v?.media_ids?.length ?? 0) < PAGES_MIN || oldPages.some((p) => p.rel === 'weak') || withContent(c.kind, oldPages, v?.body ?? '', await contactOf(c)) !== oldPages || (d.gen && oldPages.some((p) => p.gen)) || oldPages.filter((p) => p.gen).length > 1); // 로컬 12/14 라: 본문 핵심이 어느 장에도 없으면 내용 장을 넣어 다시 · 2차: 생성 사진이 표지·장에 두 장 이상이면 장도 다시(한 글 1장)
  const rebuilt = thin ? await (async () => {
    const pages = oldPages.map(({ role, title, body }) => ({ role, title, body })) as CardPage[];
    const a = await pagesAfterCover({ ...c, quality: { ...(c.quality ?? {}), pages } }, v?.body ?? '', 1, { actor: u, exclude: coverIds });
    return a.ids.length ? { ...a, note: ` · 장이 모자라거나 글과 약하게 맞는 사진이 있어 장도 다시 그림${a.note}` } : null;
  })() : null;
  const after = full ?? rebuilt ?? (opts.redraw && (v?.media_ids?.length ?? 0) > 1 ? { ids: [] as string[], note: '', pages: null } : await pagesAfterCover(c, v?.body ?? '', opts.redraw ? 1 : 1 + d.bodyIds.length, { actor: u, exclude: coverIds }));
  // 310차 보완 → 로컬 12/14 나: 다시 그리기도 행동 장(사진 없는 마지막 장, 예전 흐린 사진 바탕 장 포함)은 브랜드 문의 카드로 — 나머지 장은 그대로
  const act = !full && !rebuilt && opts.redraw && (v?.media_ids?.length ?? 0) > 1 && Array.isArray(c.quality?.pages) ? await redrawActionPages(c, c.quality.pages as CardPage[], (v?.media_ids ?? []).slice(1).map(String), u).catch(() => null) : null;
  if (act?.n) { const t = act.texts ?? 0; const sh = act.shots ?? 0; const a = act.n - t - sh; // #276 글 카드 장은 따로 셈 · 로컬 12/14 2차 캡처 장도
    if (t) after.note += ` · 글 카드 장 ${t}장 지금 규칙으로 다시 그림(글 그대로)`;
    if (sh) after.note += ` · 화면 캡처 장 ${sh}장 다시 그림(상태 표시줄 가림)`;
    if (a) after.note += ` · 행동 장 ${a}장 다시 그림(브랜드 문의 카드${act.cards ? ` ${act.cards}장` : ''})`; } // 로컬 12/14 나: 흐린 사진 바탕 없음
  // 321차(로컬 11/02 ①: 보류 글을 [다시 그리기] 하니 글자뿐 '번호 목록형' v7 — 대표 화면에 단색 표지가 또 보임): 다시 그리기에서 쓸 사진이 없어 글자뿐 표지가 되면
  //  새 버전을 붙이지 않고 지금 표지·상태 그대로(그린 파일은 지움) + 자료 요청 — 예전 표지 일괄 다시 그리기(redrawPlainForBrand)와 같은 규칙
  // #257(데스크톱 12/08 b46e6add·1cd10c3b: 표지에 쓸 사진이 없어 '건너뜀' → 장 다시 그리기까지 통째로 빠져 2장 그대로): 장을 다시 그린 피드(rebuilt)는
  //  글자뿐 표지여도 새 판으로 붙임 — 표지는 단색 표지 사유로 수정 요청에 남고(visual.plain → [지금 만들기]가 표지를 생성 1장 자리로), 장은 3~5장
  // #274 (e)(데스크톱 12/09: [다시 그리기]는 사진이 없으면 거절하는데 처음 제작은 글자뿐 표지를 올림 — 기준이 다름): 거절은 사진 표지를 글자뿐 표지로 '내리는' 때만.
  //  지금 판도 이미 글자뿐 표지(단색 표지 사유가 걸린 판)면 새 판으로 붙임 — 처음 제작과 같이 수정 요청·자료 요청에 남음(아래 315차 줄)
  const wasPlain = ((c.quality?.issues ?? []) as string[]).includes(PLAIN_ISSUE);
  if (opts.redraw && d.plain && plainCoverOf(c) && !rebuilt && !wasPlain) {
    await sql`update library_files set deleted_at = now() where id = ${d.fileId} and tenant = ${c.tenant}`.catch(() => {});
    const material = await (await import('./mktMaterials')).needMaterial(c).catch(() => null);
    // 로컬 12/13(다짐 체크리스트 65114d02: 표지에 쓸 사진이 없어 '건너뜀' → 글 장 고치기(빈 '1.'·'2.')까지 통째로 빠짐): 글 장을 다시 그렸으면
    //  표지는 지금 그대로(keep) 두고 장만 바꾼 새 판으로 붙임 — 글자뿐 표지를 새로 올리지 않는 규칙은 그대로
    // 고칠 글 장이 있을 때만(그 밖엔 예전처럼 건너뜀): 글이 깨진 장 · 로컬 12/13 3차(다짐 65114d02: 장 글은 깨끗한데 v1 그림에 빈 '1.'·'2.' 칸 —
    //  옛 그리기 규칙이 남긴 그림)처럼 옛 글 규칙(tr)으로 그린 글 카드 장
    const broken = oldPages.some((p) => /…\s*$/.test(p.title ?? '') || brokenBody(p.body)
      || (p.role !== 'cta' && !p.photoId && !p.screen && (!!p.card || p.need === 'gen' || p.need === 'capture') && p.tr !== TEXT_RULES));
    const tail = act?.n ? act.tail : full?.ids.length ? full.ids : null;
    if (broken && tail?.length && v?.media_ids?.length) {
      const k = await attachVisual(c, String(v.media_ids[0]), `시안 다시 그리기(서버·크레딧 0) — ${u.name} · 표지는 그대로(쓸 사진 없음)${after.note}`, u.id, null, true, tail, { keep: true, tail: true, pages: act?.n ? act.pages : full!.pages });
      if (k) {
        await audit(sql, u.id, 'mkt.visual_redraw', 'mkt_content', id, { version: k.version, skipped: 'cover' }).catch(() => {});
        return { version: k.version, status: k.status, coverKept: true as const, message: `쓸 수 있는 사진이 없어 표지는 그대로 두고, 글 장만 지금 규칙으로 다시 그렸습니다(v${k.version}) — 표지 사진은 자료 요청을 기다립니다` };
      }
    }
    await audit(sql, u.id, 'mkt.visual_redraw', 'mkt_content', id, { skipped: 'plain' }).catch(() => {});
    return { skipped: true as const, reason: 'plain' as const, message: '쓸 수 있는 사진이 없어 표지를 다시 그리지 않았습니다(글자뿐 표지는 올리지 않음) — 지금 시안 그대로 두고 자료 요청을 기다립니다', material };
  }
  const r = await attachVisual(c, d.fileId, `${opts.force ? '자료실 사진으로 새로 그리기' : opts.redraw ? '시안 다시 그리기' : '시안 그리기'}(서버·크레딧 0) — ${u.name}${d.templateLabel ? ` · 틀: ${d.templateLabel}` : ''}${d.photoTitle ? ` · 사진: ${d.photoTitle}` : ' · 브랜드 색 바탕'}${d.bodyTitle && !opts.redraw ? ` · 본문 사진: ${d.bodyTitle}` : ''}${after.note}${coverNote(d)}`, u.id, d.photoId, !!opts.redraw, opts.redraw ? (act?.n ? act.tail : after.ids) : [...d.bodyIds, ...after.ids], { template: d.template, tone: d.tone, toneNo: d.toneNo, photoIds: d.photoIds, pages: act?.n ? act.pages : after.pages, photoFix: d.photoFix, coverText: d.coverText, scene: d.scene, gen: d.gen, plain: d.plain, hold: d.hold, holdWhy: d.holdWhy, need: d.need, screenId: d.screenId, skipped: d.skipped, ...(act?.n || full || rebuilt ? { tail: true } : {}), ...(opts.force ? { force: true } : {}) });
  if (!r) throw badRequest('그사이 콘텐츠가 바뀌었습니다 — 새로 고쳐 다시');
  await audit(sql, u.id, opts.redraw ? 'mkt.visual_redraw' : 'mkt.visual_now', 'mkt_content', id, { version: r.version, photoId: d.photoId, ...(opts.force ? { force: true } : {}) }).catch(() => {});
  if (d.plain && plainCoverOf(c)) await (await import('./mktMaterials')).needMaterial(c).catch(() => null); // 315차: 다시 그려도 단색 표지 → 승인함 대신 수정 요청 + 자료 요청
  return { version: r.version, status: r.status, fileId: d.fileId, photo: d.photoTitle, template: d.templateLabel };
}
