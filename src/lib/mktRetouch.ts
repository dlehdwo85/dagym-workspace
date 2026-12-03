import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from './db';
import { isAdmin } from './access';
import { assertSpace } from './spaces';
import { badRequest, forbidden, notFound } from './errors';
import { audit } from './log';
import { tenantOf, type SessionUser } from './types';
import { EDIT_MODELS, EDIT_MODEL_IDS, ERASE_MODEL, editBody, isEditModel, type EditModel } from './mktEditModels';
export { EDIT_MODELS, ERASE_MODEL, editBody };

/**
 * 12/01 대표 승인 '재변환 시험'(하이링크 실사 3장 + 영상 1편, 합계 $3 안 — 이미 충전된 Higgsfield API 잔액에서).
 * 관리자 전용 수동 길 — 회사 설정 재변환은 기본 꺼짐 그대로, 정기 실행·자동 제작은 이 길을 부르지 않음.
 *  · 사진: 자료실 사진 + 방식(사람 지우기·시설 채우기·프리미엄 리뉴얼) + 편집 모델(문서 확인: Qwen Image 3 Edit · Grok Image 2.0, 입력 칸 image_urls)
 *    → 결과를 자료실 '마케팅/AI 보정'에 새 파일(원본 id·방식·모델·지시문·예상 달러) — 원본은 그대로. 시설 채우기 = '연출 컷' 꼬리표(대표 12/01 05:20: 막지 않고 기록만)
 *  · 영상: 보정 결과 1장을 시작 장면으로 Kling 3.0 Turbo 이미지→영상(image_url, 5초, 1080p). 이 모델은 비율 칸이 없고(문서 확인 12/02) 결과가 시작 사진 비율을 따름
 *    (12/02 로컬: 3:4 사진 → 1244×1660 영상) → 고른 비율(기본 9:16 = 릴스·쇼츠)로 시작 사진을 가운데 자른 뒤 보냄, '원본 비율'이면 그대로
 *  · 안전장치: 실행 전 Higgsfield 예상 금액(/estimate)을 읽어 이 시험 길의 누적(실패·재시도 포함)이 $3 를 넘으면 거절
 */
export const TRIAL_CAP_USD = 5; // 12/03 대표 승인(데스크톱 03:50 전달): 비교 시험 목적으로 $3 → $5
const KEY = 'mkt_retouch_trial';
const FOLDER = '마케팅/AI 보정';
/** 12/03 대표 "사람 나와도 됩니다 대신 우리 직원들 얼굴만 직접 나오지 않도록 실물사진을 리뉴얼 해서 다른 사람처럼 대신 ai 인물이 아닌 실제 인물처럼":
 *  사람은 지우지 않고 알아볼 수 없는 다른 한국인으로 — 자세·몸 위치·크기·동작·옷 종류는 그대로, 실제 카메라로 찍은 사람처럼(매끈한 AI 피부·어색한 손 금지), 실존 인물·유명인 닮게 금지 */
export const SWAP = 'Replace every person in this photo with a different ordinary Korean adult who cannot be recognized as the original person: a clearly different face, face shape and hairstyle. Keep each person\'s pose, body position, size, gesture, action and type of clothing exactly as they are. The new people must look like real people photographed with a camera in this same light: natural skin texture, natural hair, correct hands with five natural fingers, consistent shadows. Not airbrushed, no glossy AI skin, not a fashion model, and not resembling any real or famous person.';
/** 12/03 대표 검수(데스크톱 전달) "사진들이 빛번짐있거나 정수기가 고급스럽지 못하거나 … 광고로 사용하기에 괜찮은 수준으로 리뉴얼되려면 고급스럽거나 디자인도 훌륭할 수 있도록":
 *  GLARE = 빛번짐·렌즈 플레어·천장등 하이라이트 날림·광각 왜곡 정리 · CHEAP = 저가·생활 집기는 지우거나(공간에 꼭 필요한 것은) 상표 없는 고급 디자인 제품으로
 *  STYLE = 고급 인테리어 광고 사진 수준(새로 만들 때만 — 강하게 보정은 구도·고정물 유지라 마감·조명·질감만)
 *  12/03 03:20 데스크톱 실제 결과(3판): '정수기·소화기·박스…'를 낱말로 적자 원본에 없던 흰 정수기가 그려짐(편집 모델이 금지 낱말을 그림) · 바닥 반사·매끈한 질감이 CG 같음
 *   → 4판: 없앨 물건 이름을 적지 않고 바라는 모습만(깨끗하고 비어 있는 바닥·벽, 시설 장비 말고는 물건 없음) · 빛도 '없다' 대신 '부드럽고 고른 빛' · 실제 카메라 사진 질감(무광 바닥, 은은한 반사) */
export const GLARE = 'Soft, even, diffused light across the whole frame; bright areas keep their detail and ceiling lights look like small, clean light sources; vertical lines are straight and upright.';
export const CHEAP = 'Floors, walls and counters are clean, clear and uncluttered: only the facility\'s own equipment and built-in furniture are in the frame.';
export const STYLE = 'A refined, modern interior with quality materials and finishes (wood, stone, brushed metal, glass), warm indirect lighting and a clean, well-balanced composition with open space; at most one or two plants.';
/** 실제 사진 질감 — CG·렌더 티(번들거리는 바닥·지나친 반사·플라스틱 질감)가 나지 않게 */
export const REAL = 'It looks like a true-to-life photograph taken on location with a full-frame camera and a 35mm lens: real material textures with subtle natural wear, matte floors with only faint soft reflections, natural light falloff and believable proportions.';
export const METHODS = {
  swap_people: { label: '사람 바꾸기', prompt: `${SWAP} Keep the room, equipment, furniture, lighting and camera angle exactly the same.` },
  remove_people: { label: '사람 지우기', prompt: 'Remove every person from this photo. Keep the room, equipment, furniture, lighting and camera angle exactly the same, and fill the removed areas naturally with the background.' },
  fill: { label: '시설 채우기', prompt: `Keep this exact place. Make the space look fully equipped and well organized: add realistic premium equipment and furnishings that belong to this type of facility only on empty floor areas where they fit. Do not add or change anything on the ceiling or walls. ${GLARE} Remove any people.` },
  premium: { label: '프리미엄 리뉴얼', prompt: `Keep the same place and design. Upgrade only the photo quality to premium advertising level: bright balanced lighting, clean and tidy surfaces, natural colors, sharp details, no noise or blur. ${GLARE} ${REAL} Do not redesign the space. Remove any people.` },
  // 12/02 대표 승인 '광고 리뉴얼(강)': 프리미엄 리뉴얼 결과가 원본과 거의 같아(로컬 c1d60e88 판 3) 한 단계 강하게 — 구도·고정물 유지(KEEP)는 그대로, 결과에 서버 색 보정(gradeStrong)
  // 12/03 대표 "현장 인테리어를 그대로 쓰기보단 현장사진을 실사에 가까운 사진으로 리뉴얼하는건 어떨지 광고에 더 적합하게": 원본은 '참고'만 —
  //  같은 종류의 시설·핵심 기기(게이트·얼굴 인식 단말·헬스 기구 등)와 그 기본 모양은 지키고, 배치·조명·각도·마감은 광고에 맞게 새로(구도 유지 KEEP 대신 NEW_KEEP)
  ad_new: { label: '광고 사진으로 새로(현장 참고)', prompt: `Use this photo only as a reference for what kind of place this is and which core equipment it has. Create a brand-new premium advertising photograph of the same type of facility, shot by a professional commercial photographer for a Korean brand campaign. You may change the layout, background, interior finish, lighting and camera angle to make the most attractive, modern, clean and well-organized shot. ${STYLE} ${CHEAP} ${GLARE} ${REAL}` },
  // 12/03 03:50 데스크톱 방향 재검토: '통째로 새로'는 Qwen·Grok 모두 CG 티(6/6) — 실사 느낌은 원본 질감에서 나옴 → 원본은 그대로 두고 부분만 손질
  //  clean = 사진마다 AI 가 지울 물건(정수기·박스·전선·종이 안내문·다른 업체 스티커 등)을 위치와 함께 뽑음 → 편집 모델에 '이것들만 지우고 나머지는 그대로' → 서버 색 보정(toneFix, 0원)
  //          지울 물건이 없으면 편집 모델을 부르지 않고 색 보정만(0원) · tone = 서버 색 보정만(0원, 비교 기준)
  clean: { label: '현장 그대로 다듬기(지울 것만 지우기 + 색 보정)', prompt: 'Remove only the listed movable clutter objects and keep everything else in the real photograph exactly the same.' },
  tone: { label: '색 보정만(서버, 0원)', prompt: '' },
  premium_strong: { label: '광고 리뉴얼(강)', prompt: `Re-shoot this exact place as a premium advertising photograph by a professional interior photographer. Keep the exact camera position, framing, layout and every fixed object. Strongly improve: professional lighting with soft warm highlights and gentle shadows for depth, balanced exposure without blown highlights, rich but natural color grading, crisp detail, clean floors and metal surfaces. Tidy the scene: loose movable items that are not part of the facility's equipment or fixed furniture are taken away, and surfaces are clean; keep permanent signs and standing signboards where they are. ${CHEAP} ${GLARE} ${REAL} Make materials, finishes and lighting look like a high-end interior advertising photograph. No people.` },
  // 12/03 17:30 데스크톱 (나) 대표 "리뉴얼 수준이 약간 현장 보존율이 높은데 다른 시도는 안 해보나요": 2단계 — ① '현장 그대로 다듬기'의 지울 것(제조사 상표 글자·바닥 소화기·신발장·안내문 등)을
  //  ERASE_MODEL(Qwen)로 먼저 지우고 ② 그 결과에 광고 리뉴얼(강)(고른 모델, 기본 Grok). 검사에서 남은 글자·물건이 나오면 그것만 한 번 더 지움(1회, 한도 안)
  //  (다) 소화기를 지우면 '연출 컷'으로 기록(막지 않음 — 대표 12/01). 지울 것이 없으면 ②만
  clean_strong: { label: '2단계 — 지운 뒤 광고 리뉴얼(강)', prompt: '' },
} as const;
export type Method = keyof typeof METHODS;
/** 방식 지시문 — swap = 사람이 있는 사진을 '사람 바꾸기'로(강하게 = 광고 리뉴얼(강)의 'No people.' 자리에 사람 바꾸기) */
export const promptOf = (method: Method, swap = false) => (swap && method !== 'swap_people' ? METHODS[method].prompt.replace(/(No people\.|Remove any people\.)/, SWAP) : METHODS[method].prompt);
// 12/01 로컬 시험(가로 원본에 3:4 → 장면을 다시 짜서 입간판·유리문·게이트 배치가 달라짐): 구도·고정물 유지를 모든 방식에 세게
export const KEEP = 'Keep the exact camera position, angle, framing and composition of the original photo. Do not move, remove, replace or redesign walls, ceiling, floor, windows, glass doors, doors, gates, turnstiles, signs or standing signboards; every fixed object stays exactly where it is.';
/** 12/03 대표(광고 사진으로 새로): 구도는 바뀌어도 되지만 '무엇을 하는 곳·어떤 기기인지'는 같게 — 종류와 핵심 모양 유지, 실사 수준 */
export const NEW_KEEP = 'Keep the same type of facility and the same kinds of core equipment with their basic shape, size and function clearly recognizable (for example the same kind of entrance gate, face-recognition terminal, kiosk or fitness machine). Realistic materials, reflections, shadows and proportions, natural colors, sharp focus — it must look like a real photograph taken with a professional camera, not a 3D render or CG.';
/** 새로 만든 사진엔 글자를 아예 두지 않음(새 장면이라 '있던 우리 표기 그대로'를 지킬 수 없음 — 깨진 글자·다른 업체 이름이 생기지 않게) */
export const NEW_TEXT = 'Show no readable text, letters, numbers, company names, product or model names, logos or signage anywhere — on devices, screens, walls, floors, clothing or packaging. Every device, terminal and kiosk screen is switched off and shows a plain dark screen.';
/** 새로 만든 사진의 사람: 바꾸기(사진에 사람 허용·사람 바꾸기) = 참고 사진 속 사람이 아닌 실제 같은 사람 · 그 밖 = 사람 없음 */
export const NEW_PEOPLE = 'People may appear only where they make the scene natural; they must be ordinary Korean adults who are clearly not the people in the reference photo, looking like real people photographed with a camera (natural skin texture, correct hands with five natural fingers), not airbrushed, not a fashion model, and not resembling any real or famous person.';
/** 보정 지시문 한 벌 — ad_new 는 NEW_KEEP·NEW_TEXT(구도 유지·우리 표기 유지 없음), 그 밖은 방식 + KEEP + 업체 이름 지우기 */
export function promptFor(method: Method, o: { swap?: boolean; ours: string[]; people?: boolean }) {
  if (method === 'clean_strong') return renewPrompt(o);
  if (method === 'ad_new') return `${METHODS.ad_new.prompt}\n${NEW_KEEP}\n${o.people ? NEW_PEOPLE : 'No people.'}\n${NEW_TEXT}\n${TAIL}`;
  return `${promptOf(method, !!o.swap)}\n${KEEP}\n${eraseLine()}\n${TAIL}`;
}
/** 2단계 ②: 1단계에서 지운 자리는 빈 그대로(새 물건·글자를 그려 넣지 않음) — 광고 리뉴얼(강) 지시문 + 이 한 줄 */
export const EMPTY_KEEP = 'Floor, wall and glass areas that are empty in this photo stay empty: do not add any new objects, devices, signs or lettering there.';
export function renewPrompt(o: { swap?: boolean; ours: string[] }) { return `${promptOf('premium_strong', !!o.swap)}\n${KEEP}\n${eraseLine()}\n${EMPTY_KEEP}\n${TAIL}`; }
/** 12/03 데스크톱 (다): 소화기는 법정 비치물 — 지운 사진은 '연출 컷'으로 기록만(막지 않음, 대표 12/01) */
const EXTINGUISHER = /extinguisher|소화기/i;
export const stagedWhyOf = (items: { en: string; ko: string }[]) => (items.some((x) => EXTINGUISHER.test(`${x.en} ${x.ko}`)) ? '소화기를 지운 연출 컷(실제 현장엔 비치)' : undefined);
// 12/03 데스크톱 B: '글자·로고 없음'이 '있던 간판·기기 글자도 지움'으로 읽혀 KEEP(간판 그대로)과 부딪힘 → 새로 넣지만 않게
// 12/03 18:40 데스크톱(대표 "다짐이라고 벽에다가 갑자기… 저런건 하지 맙시다" — Grok 결과 기둥에 원본에 없던 브랜드 현수막): 지시문에 브랜드 이름을 일절 적지 않고(우리 것 포함),
//  원본에 없던 글자·로고·현수막·포스터·깃발·간판·벽 그래픽을 새로 만들지 않게. 우리 이름(허용 목록)은 '지울 것 고르기'·결과 검사에서만 씀
export const TAIL = 'Photorealistic photograph. Do not add any new text, letters, numbers, logos, watermarks, banners, posters, flags, signboards or wall graphics that are not in the original photo — not even a brand name. Not an illustration or 3D render.';
/** 12/03 데스크톱 B①(대표 '다른 업체 이름이 보이지 않도록'): 보정 지시문(기본·강 모두)에 — 다른 회사 이름·제품·모델명 글자·로고는 지워 무지 화면·무지 표면으로,
 *  얼굴 인식 단말기 화면은 글자 없는 얼굴 인식 안내 화면으로. 우리 표기(이 회사 브랜드 이름·다른 표기)는 그대로. PROMPT_V = 이 지시문이 든 보정(예전 보정본은 원본에서 다시) */
export const PROMPT_V = 5; // 3 = 12/03 대표 검수(빛번짐·저가 집기·고급 광고 사진) · 4 = 12/03 03:20 금지 낱말 대신 바라는 모습·화면 꺼짐·실제 사진 질감 · 5 = 12/03 18:40 지시문에서 브랜드 이름 뺌·새 글자·현수막 금지 — 그 전 보정본은 [보정본으로 다시 만들기]에서 원본부터 다시
/** 기기·기구에 인쇄된 회사 이름·상표·모델명만 지움 — 이름을 적지 않음(적은 이름을 모델이 그려 넣음). 벽 간판·안내판은 KEEP 으로 그대로 */
export function eraseLine() {
  return 'Erase every manufacturer or third-party company name, product name, model name and logo printed on devices, terminal and kiosk bodies and screens, fitness equipment, machines, clothing and packaging; leave those areas as clean plain surfaces in the same color and material.'
    + ' Every device, terminal and kiosk screen is switched off and shows a plain dark screen. Fixed wall signs and signboards that are already in the photo stay as they are.';
}
/** 12/03 대표(데스크톱 5): 사람 바꾸기 결과 검사 — 원본·보정본 두 장을 AI 가 보고 ① 원본과 같은 얼굴이 남았는지 ② 손가락·얼굴·팔다리 깨진 곳 ③ AI 티(매끈한 피부·인형 얼굴).
 *  하나라도 걸리면(또는 검사를 못 하면) 그 사진은 시안에 넣지 않음 — 사유는 판 메모·보정 상태에 */
const CHECK_SYSTEM = `MKT_SWAP_CHECK
너는 광고 사진 검수자다. 첫째 사진은 원본, 둘째 사진은 원본 속 사람을 다른 사람으로 바꾼 AI 보정본이다.
same: 보정본의 사람 가운데 원본 속 사람과 같은 사람으로 알아볼 수 있는 얼굴이 하나라도 있으면 true(얼굴 생김새·머리 모양이 거의 같음). 모두 다른 사람이거나 얼굴이 안 보이면 false.
broken: 보정본에 손가락 수·모양이 이상한 손, 일그러진 얼굴·눈, 녹아내리거나 붙은 팔다리·몸, 사람과 기구가 섞인 곳이 있으면 true.
fake: 보정본 인물이 매끈한 AI 피부·인형 같은 얼굴처럼 실제 사진이 아닌 티가 나면 true.
glare: 보정본에 조명·창 빛번짐, 렌즈 플레어, 하얗게 날아간 천장등 하이라이트가 눈에 띄게 남아 있으면 true.
cheap: 보정본에 싸 보이는 생활 집기(플라스틱 정수기·물통, 박스, 늘어진 전선, 청소도구, 쓰레기통, 바닥에 놓인 소화기, 붙인 종이 안내문)가 눈에 띄게 보이면 true.
why 는 한국어 60자 안, 근거만.`;
const CHECK_FORMAT = { type: 'object', additionalProperties: false, required: ['same', 'broken', 'fake', 'glare', 'cheap', 'why'], properties: { same: { type: 'boolean' }, broken: { type: 'boolean' }, fake: { type: 'boolean' }, glare: { type: 'boolean' }, cheap: { type: 'boolean' }, why: { type: 'string' } } };
export type SwapCheck = { ok: boolean; at: string; why: string; same?: boolean; broken?: boolean; fake?: boolean; glare?: boolean; cheap?: boolean; error?: string };
export async function swapCheck(tenant: string, actorId: string | null, before: Buffer, after: Buffer): Promise<SwapCheck> {
  const P = await import('./ai/provider'); const at = new Date().toISOString();
  if (!P.aiEnabled()) return { ok: false, at, why: 'AI 비서가 꺼져 얼굴 비교 검사를 못 해 넣지 않음', error: 'ai_off' };
  const sharp = (await import('sharp')).default;
  const small = (b: Buffer) => sharp(b).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  const img = (b: Buffer) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: b.toString('base64') } });
  let a: Buffer; let b: Buffer;
  try { [a, b] = await Promise.all([small(before), small(after)]); } catch (e: any) { return { ok: false, at, why: `사진을 읽지 못해 검사 못 함: ${String(e?.message ?? e).slice(0, 80)}`, error: 'read' }; }
  const p = P.anthropicProvider({ maxTokens: 400 });
  let r: Awaited<ReturnType<typeof p.chat>>;
  try {
    r = await p.chat({ system: CHECK_SYSTEM, tools: [], format: CHECK_FORMAT, messages: [{ role: 'user', content: [{ type: 'text', text: '1) 원본' }, img(a), { type: 'text', text: '2) 사람 바꾸기 보정본' }, img(b)] as never }] });
  } catch (e: any) { return { ok: false, at, why: `얼굴 비교 검사 실패: ${String(e?.message ?? e).slice(0, 100)}`, error: 'ai_error' }; }
  await db()`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
    values (${tenant}, ${actorId}, ${randomUUID()}, ${p.name}, ${r.model ?? p.model}, ${r.usage.input_tokens}, ${r.usage.output_tokens}, ${r.usage.cache_read_input_tokens ?? 0}, ${r.usage.cache_creation_input_tokens ?? 0},
      ${P.costUsd(r.model ?? p.model, r.usage)}, 'marketing_retouch_check')`.catch(() => {});
  let j: { same?: unknown; broken?: unknown; fake?: unknown; glare?: unknown; cheap?: unknown; why?: unknown };
  try { j = JSON.parse((r.content as any[]).filter((x) => x.type === 'text').map((x) => x.text).join('')); } catch { return { ok: false, at, why: '검사 답을 읽지 못해 넣지 않음', error: 'parse' }; }
  const same = j.same === true; const broken = j.broken === true; const fake = j.fake === true; const glare = j.glare === true; const cheap = j.cheap === true; const note = String(j.why ?? '').slice(0, 80);
  const ok = j.same === false && j.broken === false && j.fake === false && !glare && !cheap;
  const why = ok ? `다른 사람·깨진 곳·빛번짐·싼 집기 없음${note ? ` — ${note}` : ''}` : `${[same ? '원본과 같은 얼굴' : '', broken ? '손·얼굴 등 깨진 곳' : '', fake ? 'AI 티(매끈한 피부 등)' : '', glare ? '빛번짐 남음' : '', cheap ? '싸 보이는 집기 남음' : ''].filter(Boolean).join('·') || '판정 빠짐'}${note ? ` — ${note}` : ''}`;
  return { ok, at, why, same, broken, fake, glare, cheap };
}
/** 12/03 대표 검수(빛번짐·저가 집기): 보정·새 사진 검사에 함께 보는 두 칸 */
const LOOK_RULES = `glare: 둘째 사진에 조명·창 빛번짐, 렌즈 플레어, 하얗게 날아간 천장등 하이라이트가 눈에 띄게 남아 있으면 true.
cheap: 둘째 사진에 싸 보이는 생활 집기(플라스틱 정수기·물통, 박스, 늘어진 전선, 청소도구, 쓰레기통, 바닥에 놓인 소화기, 옮길 수 있는 신발장, 붙인 종이 안내문)가 눈에 띄게 보이면 true.`;
/** 12/03 대표(광고 사진으로 새로) 결과 검사 — 참고 원본·새 사진 두 장을 AI 가 보고 ① 같은 종류 시설·기기인지 ② 글자·로고(깨진 글자 포함) ③ 깨진 곳 ④ AI·CG 티 ⑤ 원본 속 사람 얼굴이 그대로인지.
 *  하나라도 걸리면(또는 검사를 못 하면) 시안에 넣지 않음 — 키트가 '새로 우선'이면 강하게 보정으로 대신 */
const NEW_CHECK_SYSTEM = `MKT_NEW_CHECK
너는 광고 사진 검수자다. 첫째 사진은 현장 원본(참고용), 둘째 사진은 그 현장을 참고해 AI 가 새로 만든 광고 사진이다. 배치·각도·인테리어가 달라진 것은 정상이다.
kind: 둘째 사진이 첫째와 같은 종류의 시설과 핵심 기기(예: 출입 게이트·얼굴 인식 단말·키오스크·헬스 기구)를 알아볼 수 있게 보여 주면 true, 다른 종류의 곳·기기로 바뀌었으면 false.
text: 둘째 사진에 읽히는 글자·숫자·회사 이름·로고·간판이 있거나 글자처럼 보이는 깨진 문자가 있으면 true.
broken: 휘거나 녹은 기기·가구, 어긋난 직선, 이상한 손가락·얼굴·몸이 있으면 true.
fake: 플라스틱 같은 질감, 비현실적인 조명, 3D 렌더·CG 처럼 실제 사진이 아닌 티가 나면 true.
same: 첫째 사진 속 사람과 같은 사람으로 알아볼 수 있는 얼굴이 둘째에 있으면 true(사람이 없으면 false).
${LOOK_RULES}
why 는 한국어 60자 안, 근거만.`;
const NEW_FORMAT = { type: 'object', additionalProperties: false, required: ['kind', 'text', 'broken', 'fake', 'same', 'glare', 'cheap', 'why'], properties: { kind: { type: 'boolean' }, text: { type: 'boolean' }, broken: { type: 'boolean' }, fake: { type: 'boolean' }, same: { type: 'boolean' }, glare: { type: 'boolean' }, cheap: { type: 'boolean' }, why: { type: 'string' } } };
export type NewCheck = SwapCheck & { kind?: boolean; text?: boolean; glare?: boolean; cheap?: boolean; logo?: boolean; /** 12/03 #172: 원본에 없던 글자·현수막 생김 · 원본보다 흐림 · 선명도(결과/원본) */ added?: boolean; blur?: boolean; sharp?: number; /** 12/03 #167: 남은 글자(위치) — 현장 그대로 다듬기 한 번 더 지우기 */ texts?: Clutter[]; /** 12/03 #168: 남은 지울 물건(바닥 소화기·신발장·박스 등) */ items?: Clutter[] };
export async function newCheck(tenant: string, actorId: string | null, before: Buffer, after: Buffer): Promise<NewCheck> {
  const P = await import('./ai/provider'); const at = new Date().toISOString();
  if (!P.aiEnabled()) return { ok: false, at, why: 'AI 비서가 꺼져 새 사진 검사를 못 해 넣지 않음', error: 'ai_off' };
  const sharp = (await import('sharp')).default;
  const small = (b: Buffer) => sharp(b).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  const img = (b: Buffer) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: b.toString('base64') } });
  let a: Buffer; let b: Buffer;
  try { [a, b] = await Promise.all([small(before), small(after)]); } catch (e: any) { return { ok: false, at, why: `사진을 읽지 못해 검사 못 함: ${String(e?.message ?? e).slice(0, 80)}`, error: 'read' }; }
  const p = P.anthropicProvider({ maxTokens: 400 });
  let r: Awaited<ReturnType<typeof p.chat>>;
  try {
    r = await p.chat({ system: NEW_CHECK_SYSTEM, tools: [], format: NEW_FORMAT, messages: [{ role: 'user', content: [{ type: 'text', text: '1) 현장 원본(참고)' }, img(a), { type: 'text', text: '2) 새로 만든 광고 사진' }, img(b)] as never }] });
  } catch (e: any) { return { ok: false, at, why: `새 사진 검사 실패: ${String(e?.message ?? e).slice(0, 100)}`, error: 'ai_error' }; }
  await db()`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
    values (${tenant}, ${actorId}, ${randomUUID()}, ${p.name}, ${r.model ?? p.model}, ${r.usage.input_tokens}, ${r.usage.output_tokens}, ${r.usage.cache_read_input_tokens ?? 0}, ${r.usage.cache_creation_input_tokens ?? 0},
      ${P.costUsd(r.model ?? p.model, r.usage)}, 'marketing_retouch_check')`.catch(() => {});
  let j: { kind?: unknown; text?: unknown; broken?: unknown; fake?: unknown; same?: unknown; glare?: unknown; cheap?: unknown; why?: unknown };
  try { j = JSON.parse((r.content as any[]).filter((x) => x.type === 'text').map((x) => x.text).join('')); } catch { return { ok: false, at, why: '검사 답을 읽지 못해 넣지 않음', error: 'parse' }; }
  const kind = j.kind === true; const text = j.text === true; const broken = j.broken === true; const fake = j.fake === true; const same = j.same === true; const glare = j.glare === true; const cheap = j.cheap === true; const note = String(j.why ?? '').slice(0, 80);
  const ok = j.kind === true && j.text === false && j.broken === false && j.fake === false && j.same === false && !glare && !cheap;
  const why = ok ? `같은 종류 시설·글자 없음·깨진 곳 없음·빛번짐·싼 집기 없음${note ? ` — ${note}` : ''}`
    : `${[j.kind === false ? '다른 종류의 곳·기기로 바뀜' : '', text ? '글자·로고(깨진 글자 포함)' : '', broken ? '깨진 곳' : '', fake ? 'AI·CG 티' : '', same ? '원본과 같은 얼굴' : '', glare ? '빛번짐 남음' : '', cheap ? '싸 보이는 집기 남음' : ''].filter(Boolean).join('·') || '판정 빠짐'}${note ? ` — ${note}` : ''}`;
  return { ok, at, why, kind, text, broken, fake, same, glare, cheap };
}
/** 12/03 대표 검수(데스크톱 ②): 사람 바꾸기·새로 만들기가 아닌 보정(프리미엄·광고 리뉴얼(강)·시설 채우기·사람 지우기) 결과 검사 —
 *  빛번짐 남음 · 싸 보이는 집기 남음 · 다른 업체 이름·로고 글자 남음 · 깨진 곳 · AI 티. 걸리면 시안에 안 넣음. AI 비서가 꺼져 있으면 검사하지 않음(null — 예전처럼 넣음) */
const LOOK_SYSTEM = `MKT_LOOK_CHECK
너는 광고 사진 검수자다. 첫째 사진은 원본, 둘째 사진은 같은 곳을 광고용으로 보정한 사진이다. 광고에 그대로 쓸 수 있는 고급스러운 사진인지 본다.
${LOOK_RULES}
logo: 둘째 사진에 다른 회사 이름·제품명·로고 글자가 읽히게 남아 있으면 true(원본에 이미 있던 ${'${OURS}'} 표기만 예외).
added: 원본에 없던 글자·로고·현수막·배너·포스터·깃발·간판·벽 그래픽·장식물이 둘째 사진에 새로 생겼으면 true — ${'${OURS}'} 이름이라도 원본에 없던 것이면 true.
blur: 둘째 사진이 원본보다 눈에 띄게 흐리거나 뿌옇다면(기구·물체 윤곽과 가장자리, 바닥·벽 결이 뭉개짐, 안개 낀 듯 대비가 낮음) true.
broken: 휘거나 녹은 기기·가구, 어긋난 직선, 뭉개진 글자, 이상한 손·얼굴이 있으면 true.
fake: 플라스틱 같은 질감, 비현실적인 조명, 3D 렌더·CG 처럼 실제 사진이 아닌 티가 나면 true.
texts: 둘째 사진에 아직 남았거나 새로 생긴 글자(원본에 있던 ${'${OURS}'} 표기는 빼고 — 기구·기기·단말 몸체의 상표·모델명, 종이 안내문·스티커·배너 글자, 뭉개진 글자, 원본에 없던 글자는 ${'${OURS}'} 라도 넣음)마다 en(영어로 그 글자가 있는 물건과 사진 속 위치, 예: "the brand lettering on the treadmill console at the left") · ko(한국어 20자 안). 확실히 보이는 것만, 큰 것부터 최대 6개. 없으면 빈 배열.
items: 둘째 사진에 아직 남은, 광고에 거슬리는 옮길 수 있는 물건(바닥에 놓인 소화기, 옮길 수 있는 신발장·신발 선반, 박스, 늘어진 전선, 플라스틱 정수기·물통, 청소도구, 쓰레기통 — 시설 기구·붙박이 가구·원본에 있던 고정 간판·사람은 빼고)과 원본에 없는데 새로 생긴 현수막·배너·포스터·깃발·장식물마다 en(영어로 물건과 사진 속 위치) · ko(한국어 20자 안). 확실히 보이는 것만, 큰 것부터 최대 6개. 없으면 빈 배열.
why 는 한국어 60자 안, 근거만.`;
const LOOK_FORMAT = { type: 'object', additionalProperties: false, required: ['glare', 'cheap', 'logo', 'added', 'blur', 'broken', 'fake', 'texts', 'items', 'why'], properties: { glare: { type: 'boolean' }, cheap: { type: 'boolean' }, logo: { type: 'boolean' }, added: { type: 'boolean' }, blur: { type: 'boolean' }, broken: { type: 'boolean' }, fake: { type: 'boolean' },
  texts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['en', 'ko'], properties: { en: { type: 'string' }, ko: { type: 'string' } } } },
  items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['en', 'ko'], properties: { en: { type: 'string' }, ko: { type: 'string' } } } }, why: { type: 'string' } } };
export async function lookCheck(tenant: string, actorId: string | null, before: Buffer, after: Buffer, ours: string[]): Promise<NewCheck | null> {
  const P = await import('./ai/provider'); const at = new Date().toISOString();
  if (!P.aiEnabled()) return null;
  const sharp = (await import('sharp')).default;
  const small = (b: Buffer) => sharp(b).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  const img = (b: Buffer) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: b.toString('base64') } });
  let a: Buffer; let b: Buffer;
  try { [a, b] = await Promise.all([small(before), small(after)]); } catch (e: any) { return { ok: false, at, why: `사진을 읽지 못해 검사 못 함: ${String(e?.message ?? e).slice(0, 80)}`, error: 'read' }; }
  const own = ours.filter((x) => [...x.trim()].length >= 2).slice(0, 8).map((x) => `'${x.trim()}'`).join('·') || '이 회사 브랜드';
  const p = P.anthropicProvider({ maxTokens: 400 });
  let r: Awaited<ReturnType<typeof p.chat>>;
  try {
    r = await p.chat({ system: LOOK_SYSTEM.split('${OURS}').join(own), tools: [], format: LOOK_FORMAT, messages: [{ role: 'user', content: [{ type: 'text', text: '1) 원본' }, img(a), { type: 'text', text: '2) 광고용 보정 사진' }, img(b)] as never }] });
  } catch (e: any) { return { ok: false, at, why: `광고 품질 검사 실패: ${String(e?.message ?? e).slice(0, 100)}`, error: 'ai_error' }; }
  await db()`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
    values (${tenant}, ${actorId}, ${randomUUID()}, ${p.name}, ${r.model ?? p.model}, ${r.usage.input_tokens}, ${r.usage.output_tokens}, ${r.usage.cache_read_input_tokens ?? 0}, ${r.usage.cache_creation_input_tokens ?? 0},
      ${P.costUsd(r.model ?? p.model, r.usage)}, 'marketing_retouch_check')`.catch(() => {});
  let j: { glare?: unknown; cheap?: unknown; logo?: unknown; added?: unknown; blur?: unknown; broken?: unknown; fake?: unknown; texts?: unknown; items?: unknown; why?: unknown };
  try { j = JSON.parse((r.content as any[]).filter((x) => x.type === 'text').map((x) => x.text).join('')); } catch { return { ok: false, at, why: '검사 답을 읽지 못해 넣지 않음', error: 'parse' }; }
  const glare = j.glare === true; const cheap = j.cheap === true; const logo = j.logo === true; const broken = j.broken === true; const fake = j.fake === true; const note = String(j.why ?? '').slice(0, 80);
  const texts = cleanItems(j.texts); const items = cleanItems(j.items);
  const added = j.added === true; const sharp1 = await sharpRatio(a, b).catch(() => null);
  const soft = sharp1 != null && sharp1 < SOFT_MIN; const blur = j.blur === true || soft;
  const ok = !glare && !cheap && !logo && !added && !blur && !broken && !fake;
  const sh = sharp1 != null ? ` · 선명도 원본의 ${Math.round(sharp1 * 100)}%` : '';
  const why = ok ? `빛번짐·싼 집기·다른 업체 이름·새 글자 없음${note ? ` — ${note}` : ''}${sh}`
    : `${[glare ? '빛번짐 남음' : '', cheap ? '싸 보이는 집기 남음' : '', logo ? '다른 업체 이름·로고 남음' : '', added ? '원본에 없던 글자·현수막 생김' : '', blur ? '원본보다 흐림' : '', broken ? '깨진 곳' : '', fake ? 'AI·CG 티' : ''].filter(Boolean).join('·')}${note ? ` — ${note}` : ''}${sh}`;
  return { ok, at, why, glare, cheap, logo, added, blur, ...(sharp1 != null ? { sharp: Math.round(sharp1 * 100) / 100 } : {}), broken, fake, ...(texts.length ? { texts } : {}), ...(items.length ? { items } : {}) };
}
/** 12/03 18:40 데스크톱 3)(결과가 원본보다 뿌옇고 가장자리 기구가 흐림): 0원 선명도 비교 — 두 장을 같은 크기(긴 변 1024)·흑백으로 줄여 윤곽 세기(라플라시안 표준편차)를 잼.
 *  원본이 너무 밋밋하면(윤곽 세기 8 미만) 재지 않음(null). 결과/원본 비율이 SOFT_MIN 미만이면 '원본보다 흐림'으로 걸림 — 실제 사진으로 기준을 맞춰야 함(데스크톱 확인) */
export const SOFT_MIN = 0.5;
export async function sharpRatio(before: Buffer, after: Buffer): Promise<number | null> {
  const sharp = (await import('sharp')).default;
  const edge = async (buf: Buffer) => {
    const { data, info } = await sharp(buf).rotate().resize(1024, 1024, { fit: 'inside' }).greyscale().raw().toBuffer({ resolveWithObject: true });
    const w = info.width, h = info.height, c = info.channels; let s = 0, s2 = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = (y * w + x) * c; const v = data[i - c] + data[i + c] + data[i - w * c] + data[i + w * c] - 4 * data[i]; s += v; s2 += v * v; n++; }
    return n ? Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)) : 0;
  };
  const [e0, e1] = await Promise.all([edge(before), edge(after)]);
  return e0 < 8 ? null : e1 / e0;
}
/** 지시문에 그대로 들어가므로 영어 한 줄(인쇄 가능한 글자)·120자 안만 */
const cleanItems = (x: unknown): Clutter[] => (Array.isArray(x) ? x : []).map((y: any) => ({ en: String(y?.en ?? '').replace(/\s+/g, ' ').trim().slice(0, 120), ko: String(y?.ko ?? '').replace(/\s+/g, ' ').trim().slice(0, 20) }))
  .filter((y: Clutter) => y.en.length >= 3 && /^[\x20-\x7E]+$/.test(y.en) && !!y.ko).slice(0, 6);
/** 12/03 03:50 데스크톱 (가): 이 사진에서 지울 '옮길 수 있는 물건'만 위치와 함께 — 고정 기기·붙박이 가구·간판·우리 표기는 지우지 않음 */
const CLUTTER_SYSTEM = `MKT_CLUTTER
너는 광고 사진 정리 담당이다. 이 현장 사진을 광고에 그대로 쓰되, 광고에 거슬리는 옮길 수 있는 물건만 지우려 한다. 지울 것을 사진 속 위치와 함께 고른다.
지울 것: 플라스틱 정수기·물통·종이컵, 박스·포장재, 늘어진 전선·멀티탭, 청소도구·걸레·양동이, 쓰레기통, 바닥에 놓인 소화기, 옮길 수 있는 신발장·신발 선반, 유리·벽·기기에 붙인 종이 안내문·테이프·스티커, 다른 회사 이름·로고가 적힌 스티커·포스터·배너, 의자·바닥에 놓인 개인 물건(가방·옷·물병).
지우지 말 것: 이 시설의 기구·기기(출입 게이트·얼굴 인식 단말·키오스크·헬스 기구·락커), 붙박이 가구, 벽·바닥·천장·창·문·조명, 고정된 간판·안내판, \${OURS} 표기, 사람(따로 처리).
items: 지울 물건마다 en(영어로 물건 이름과 사진 속 위치, 예: "the white water dispenser at the right edge of the room") · ko(한국어 20자 안, 예: "오른쪽 흰 정수기"). 확실히 보이는 것만, 큰 것부터 최대 6개. 없으면 빈 배열.
brand: 기구·기기·출입 게이트·단말·키오스크 몸체나 화면에 \${OURS} 가 아닌 제조사 상표·모델명·로고 글자가 보이면 true.
closeup: 기기 한 대(단말·키오스크·기구)를 가까이에서 찍어 사진 대부분을 차지하고, 그 몸체·화면 가운데에 제조사 상표·모델명 글자가 크게 보이면 true. 시설 전체·여러 기구가 보이는 넓은 장면이면 false.`;
const CLUTTER_FORMAT = { type: 'object', additionalProperties: false, required: ['items', 'brand', 'closeup'], properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['en', 'ko'], properties: { en: { type: 'string' }, ko: { type: 'string' } } } },
  brand: { type: 'boolean' }, closeup: { type: 'boolean' } } };
export type Clutter = { en: string; ko: string };
export async function clutterOf(tenant: string, actorId: string | null, photo: Buffer, ours: string[]): Promise<{ ok: true; items: Clutter[]; brand: boolean; closeup: boolean } | { ok: false; why: string }> {
  const P = await import('./ai/provider');
  if (!P.aiEnabled()) return { ok: false, why: 'AI 비서가 꺼져 지울 물건을 못 찾음' };
  const sharp = (await import('sharp')).default;
  let a: Buffer;
  try { a = await sharp(photo).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer(); } catch (e: any) { return { ok: false, why: `사진을 읽지 못함: ${String(e?.message ?? e).slice(0, 80)}` }; }
  const own = ours.filter((x) => [...x.trim()].length >= 2).slice(0, 8).map((x) => `'${x.trim()}'`).join('·') || '이 회사 브랜드';
  const p = P.anthropicProvider({ maxTokens: 500 });
  let r: Awaited<ReturnType<typeof p.chat>>;
  try {
    r = await p.chat({ system: CLUTTER_SYSTEM.split('${OURS}').join(own), tools: [], format: CLUTTER_FORMAT, messages: [{ role: 'user', content: [{ type: 'text', text: '현장 사진' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: a.toString('base64') } }] as never }] });
  } catch (e: any) { return { ok: false, why: `지울 물건 찾기 실패: ${String(e?.message ?? e).slice(0, 100)}` }; }
  await db()`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
    values (${tenant}, ${actorId}, ${randomUUID()}, ${p.name}, ${r.model ?? p.model}, ${r.usage.input_tokens}, ${r.usage.output_tokens}, ${r.usage.cache_read_input_tokens ?? 0}, ${r.usage.cache_creation_input_tokens ?? 0},
      ${P.costUsd(r.model ?? p.model, r.usage)}, 'marketing_retouch_check')`.catch(() => {});
  let j: { items?: unknown; brand?: unknown; closeup?: unknown };
  try { j = JSON.parse((r.content as any[]).filter((x) => x.type === 'text').map((x) => x.text).join('')); } catch { return { ok: false, why: '지울 물건 답을 읽지 못함' }; }
  return { ok: true, items: cleanItems(j.items), brand: j.brand === true, closeup: j.closeup === true };
}
/** clean 지시문 — 고른 물건만 지우고(주변 바닥·벽·면으로 자연스럽게 메움) 나머지는 원본 그대로, 다시 그리거나 다듬지 않음
 *  12/03 16:40 데스크톱 2)(MATRIX·'UBio-X Face' 글자가 남음): 기구·단말에 인쇄된 제조사 상표·모델명 글자는 늘 지움(같은 재질의 민무늬 면) · 단말 화면은 꺼진 검은 화면 · 우리 표기는 그대로 */
export const BRAND_KO = '기구·단말 상표·모델명 글자';
export function cleanPrompt(remove: Clutter[]) {
  return `Edit this real photograph minimally. ${remove.length ? `Remove only the following, nothing else: ${remove.map((x, k) => `(${k + 1}) ${x.en}`).join('; ')}. `
    + 'Fill each removed area with the floor, wall, glass or surface directly around it, continuing its texture, pattern, color, lighting, shadows and perspective, so it looks as if those things were never there. ' : ''}`
    + `${remove.length ? 'Also erase' : 'Erase only'} every manufacturer brand name, model name, logo and printed lettering on the fitness equipment, machines, gates, terminals and kiosks, leaving a plain clean surface of the same material and color in its place; every terminal and kiosk screen is switched off and plain black.`
    + ' Everything else stays exactly as in the original photo: the same camera angle, framing, lighting, colors, materials, textures, reflections, equipment, furniture and fixed signs. '
    + `Do not add anything. Do not restyle, relight, retouch, sharpen or smooth the image; it must remain the same real photograph.\n${TAIL}`;
}
/** 12/03 16:40 데스크톱(Seedream 'temporarily unavailable' 실패인데 예상 금액이 누적에 남음): 과금이 없었던 실패 — 누적에서 뺌.
 *  응답을 받은 거절(HTTP 4xx)·모델 미제공·콘텐츠 검수·취소만. 연결 끊김·시간 초과·그 밖의 생성 실패는 접수됐는지 몰라 그대로 셈(보수적으로) */
const UNAVAIL = /unavailable|not available|no longer (available|supported)|temporarily|deprecated|사용할 수 없|제공(하지|되지) 않/i;
export function notCharged(error: string | null | undefined, http?: number): string | null {
  const e = String(error ?? ''); const code = http ?? Number(/^HTTP (\d{3})/.exec(e)?.[1] ?? 0);
  if (UNAVAIL.test(e)) return '모델 미제공 — 과금 없음, 누적에서 뺌';
  if (code >= 400 && code < 500) return `요청 거절(HTTP ${code}) — 과금 없음, 누적에서 뺌`;
  if (/과금 없음|^nsfw$/i.test(e)) return '콘텐츠 검수에 걸림 — 과금 없음, 누적에서 뺌';
  if (/^cancel(l)?ed$/i.test(e)) return '취소됨 — 과금 없음, 누적에서 뺌';
  return null;
}
/** 12/03 03:50 데스크톱 (나) 서버 색 보정(0원): 중간 밝기 색 평균으로 화이트밸런스(±6%) · 중간 밝기를 알맞게(감마 0.82~1.15) · 검은 점 조금 내려 깊이 ·
 *  밝은 곳(상위 22%)을 부드럽게 눌러 빛번짐·날아간 천장등을 덜 거슬리게 · 채도 +4%. 하얗게 날아간 부분의 결은 되살리지 못함 · 수평·왜곡 보정은 안 함 */
export async function toneFix(buf: Buffer): Promise<{ data: Buffer; note: string }> {
  const sharp = (await import('sharp')).default;
  const { data, info } = await sharp(buf).rotate().resize(3200, 3200, { fit: 'inside', withoutEnlargement: true }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const ch = info.channels; const n = info.width * info.height;
  const hist = new Uint32Array(256); let sr = 0, sg = 0, sb = 0, m = 0;
  for (let i = 0; i < n * ch; i += ch) {
    const r = data[i], g = data[i + 1], b = data[i + 2]; const y = (r * 54 + g * 183 + b * 19) >> 8; hist[y]++;
    if (y > 40 && y < 220) { sr += r; sg += g; sb += b; m++; }
  }
  const pct = (q: number) => { let acc = 0; const t = n * q; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= t) return v; } return 255; };
  const p01 = pct(0.01), p50 = pct(0.5);
  const avg = m ? (sr + sg + sb) / (3 * m) : 0;
  const gain = (sum: number) => (m && sum ? Math.min(1.06, Math.max(0.94, avg / (sum / m))) : 1);
  const gains = [gain(sr), gain(sg), gain(sb)];
  const mid = Math.min(250, Math.max(5, p50));
  const gamma = Math.min(1.15, Math.max(0.82, Math.log(118 / 255) / Math.log(mid / 255)));
  const black = Math.min(16, Math.max(0, p01 - 6)) / 255; const k = 0.78; const soft = 0.18;
  const luts = gains.map((gn) => {
    const t = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      let x = Math.min(1, (v / 255) * gn);
      x = Math.max(0, (x - black) / (1 - black));
      x = Math.pow(x, gamma);
      if (x > k) x = k + (x - k) * (1 - soft * (x - k) / (1 - k));
      t[v] = Math.round(Math.min(1, Math.max(0, x)) * 255);
    }
    return t;
  });
  const out = Buffer.allocUnsafe(n * 3);
  for (let i = 0, o = 0; i < n * ch; i += ch, o += 3) { out[o] = luts[0][data[i]]; out[o + 1] = luts[1][data[i + 1]]; out[o + 2] = luts[2][data[i + 2]]; }
  const jpg = await sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).modulate({ saturation: 1.04 }).jpeg({ quality: 93 }).toBuffer();
  const pctTxt = (x: number) => `${x >= 1 ? '+' : ''}${Math.round((x - 1) * 100)}%`;
  const bright = Math.pow(mid / 255, gamma) * 255 / mid;
  const note = [`밝기 ${pctTxt(bright)}`, `색 R${pctTxt(gains[0])}·G${pctTxt(gains[1])}·B${pctTxt(gains[2])}`, '밝은 곳 눌러 빛번짐 줄임', ...(black > 0 ? ['검은 점 조금 내림'] : [])].join(' · ');
  return { data: jpg, note };
}
/** 사진에 사람이 보이는지(AI 설명: 사람 수 또는 얼굴) */
export const hasPeople = (v: any) => !!v && !('error' in v) && ((Number(v.people) || 0) > 0 || v.faces === true);
/** 이 회사 모든 브랜드 이름·다른 표기(사진 속 '우리' 표기) */
export async function oursOf(tenant: string): Promise<string[]> {
  const [b] = await db()<{ id: string }[]>`select id from mkt_brands where tenant = ${tenant} order by created_at limit 1`;
  return b ? ((await (await import('./mktAutoVisual')).photoRule(tenant, b.id)).ours ?? []) : [];
}
/** 12/03 데스크톱 C6: 원본 | 보정 나란히 한 장(서버 그리기 0원) — 자료실 '마케팅/AI 보정'에 같이 둠 */
export async function compareSheet(before: Buffer, after: Buffer, right = 'AI 보정'): Promise<Buffer> {
  const sharp = (await import('sharp')).default; const D = await import('./mktCarouselDraw');
  const box = 900, gap = 24, pad = 24, band = 96;
  const fitIn = (b: Buffer) => sharp(b).rotate().resize(box, box, { fit: 'inside' }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
  const [A, B] = await Promise.all([fitIn(before), fitIn(after)]);
  const W = pad * 2 + box * 2 + gap; const H = band + pad + Math.max(A.info.height, B.info.height);
  const f = await D.fonts(); const { ImageResponse } = await import('next/og');
  const lab = (t: string, left: number, bg: string) => D.h({ position: 'absolute', left, top: 22, height: 56, padding: '0 24px', borderRadius: 999, background: bg, color: '#FFFFFF', fontSize: 30, fontWeight: 700, alignItems: 'center' }, t);
  const el = D.h({ position: 'relative', width: W, height: band, fontFamily: 'Noto Sans KR' }, [lab('원본', pad, '#4B5563'), lab(right, pad + box + gap, '#111827')]);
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
// EDIT_MODELS·editBody 는 mktEditModels.ts(화면과 같이 씀)
export const VIDEO_MODEL = 'kling-video/v3.0-turbo/image-to-video';
type Run = { id: string; kind: 'image' | 'video'; at: string; by: string; fileId: string; method?: keyof typeof METHODS; check?: SwapCheck; compareId?: string | null; model: string; aspect?: string; seconds?: number;
  estUsd: number; estFrom?: 'api' | 'fallback'; estRaw?: string; requestId?: string; statusUrl?: string; status: 'generating' | 'done' | 'failed'; resultId?: string | null; error?: string | null; prompt: string;
  /** 12/03 clean: 지운 물건(한국어) · 색 보정 메모 */ remove?: string[]; tone?: string;
  /** 12/03 16:40 데스크톱: 상표 글자도 지움 · 과금 없던 실패(누적에서 뺀 금액·까닭) · 남은 글자 다시 지우기(retryOf = 첫 실행 · retry = 다시 지운 실행 또는 안 한 까닭) · 가운데 큰 제조사 글자 접사 */
  brands?: boolean; refundedUsd?: number; refundWhy?: string; retryOf?: string; retry?: { runId?: string; skipped?: string }; closeup?: boolean;
  /** 12/03 #168 2단계: step erase = ① 지우기(Qwen) · renew = ② 광고 리뉴얼(강) · nextModel = ②에 쓸 모델 · next = ②를 보낸 실행 또는 안 한 까닭 · chainOf = ①의 실행 · stagedWhy = 연출 컷 까닭(소화기 지움) */
  step?: 'erase' | 'renew'; nextModel?: string; next?: { runId?: string; skipped?: string }; chainOf?: string; stagedWhy?: string };
type State = { spentUsd: number; runs: Run[] };

/** 과금 없던 실패를 누적에서 뺌(예전 기록 포함 — 한 번만) */
function settle(s: State): boolean {
  let changed = false;
  for (const r of s.runs) {
    if (r.status !== 'failed' || r.refundedUsd || !(r.estUsd > 0)) continue;
    const why = notCharged(r.error); if (!why) continue;
    r.refundedUsd = r.estUsd; r.refundWhy = why; s.spentUsd = Math.max(0, Math.round((s.spentUsd - r.estUsd) * 1e6) / 1e6); changed = true;
  }
  return changed;
}
async function load(): Promise<State> {
  const [r] = await db()<{ value: State }[]>`select value from app_settings where key = ${KEY}`;
  const s = { spentUsd: Number(r?.value?.spentUsd ?? 0), runs: Array.isArray(r?.value?.runs) ? r.value.runs : [] };
  if (settle(s)) await save(s, null);
  return s;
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
  const [f] = await db()<{ id: string; title: string; mime_type: string; meta: any; vision: any }[]>`select id, coalesce(nullif(title, ''), file_name) as title, mime_type, meta, vision from library_files where id = ${id} and tenant = ${tenantOf(u)} and deleted_at is null`;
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

/** 12/03 대표 검수(데스크톱 ①) "지나치기 쉽지 않게": 사진 보정 결과 — 원본 | 보정 비교 사진(시안 [보정본으로 다시 만들기]·시험 칸 모두) 최근 순 30장 · 검사 결과 · 들어간 글
 *  우리 회사(내부) 관리자만(보정은 플랫폼 Higgsfield 잔액을 씀 — 고객사는 404) */
export async function retouchResults(u: SessionUser) {
  await guard(u);
  const sql = db(); const t = tenantOf(u);
  const rows = await sql<{ id: string; at: Date; rc: any; result_id: string | null; result_title: string | null; retouch: any; ck: any; tags: string[] | null; owner: any; src_title: string | null; content_id: string | null; content_title: string | null; content_status: string | null }[]>`
    select c.id::text, c.created_at as at, c.meta->'retouchCompare' as rc, r.id::text as result_id, coalesce(nullif(r.title, ''), r.file_name) as result_title, r.meta->'retouch' as retouch,
      coalesce(r.meta->'newCheck', r.meta->'swapCheck', r.meta->'lookCheck', r.meta->'trialCheck') as ck, r.tags, r.meta->'ownerVerdict' as owner,
      coalesce(nullif(o.title, ''), o.file_name) as src_title, mc.id::text as content_id, mc.title as content_title, mc.status as content_status
    from library_files c
    left join library_files r on r.id::text = c.meta->'retouchCompare'->>'result' and r.tenant = c.tenant
    left join library_files o on o.id::text = c.meta->'retouchCompare'->>'from' and o.tenant = c.tenant
    left join mkt_contents mc on mc.id::text = coalesce(c.meta->'retouchCompare'->>'contentId', r.meta->'retouch'->>'contentId') and mc.tenant = c.tenant
    where c.tenant = ${t} and c.deleted_at is null and c.meta ? 'retouchCompare' and (r.id is null or r.deleted_at is null)
    order by c.created_at desc limit 30`;
  const items = rows.map((r) => ({ compareId: r.id, at: new Date(r.at).toISOString(), resultId: r.result_id, srcTitle: r.src_title ?? '사진',
    method: r.retouch?.method && r.retouch.method in METHODS ? METHODS[r.retouch.method as Method].label : r.retouch?.method ?? null, swap: !!r.retouch?.swap, trial: !!r.rc?.runId,
    check: r.ck && typeof r.ck.ok === 'boolean' ? { ok: !!r.ck.ok, why: String(r.ck.why ?? '') } : null, staged: !!r.retouch?.staged,
    removed: Array.isArray(r.retouch?.removed) ? r.retouch.removed.map(String) : null, tone: r.retouch?.tone ? String(r.retouch.tone) : null,
    owner: r.owner && typeof r.owner.ok === 'boolean' ? { ok: !!r.owner.ok, at: String(r.owner.at ?? '') } : null,
    content: r.content_id ? { id: r.content_id, title: r.content_title ?? '', status: r.content_status ?? '' } : null }));
  // 12/03 03:50 데스크톱 3): AI 검사와 대표 판단이 다른 장 수 — 검사 기준을 고칠 근거
  const judged = items.filter((x) => x.check && x.owner);
  return { items, judged: judged.length, differ: judged.filter((x) => x.check!.ok !== x.owner!.ok).length };
}
/** 12/03 03:50 데스크톱 3): '사진 보정 결과' 카드에서 대표가 [쓸 만함]/[안 됨] — 쓸 만함 = 검사에 걸렸거나 시험 칸 결과여도 시안 사진 후보에 넣음 · 안 됨 = 검사 통과여도 뺌 · null = 판단 지우기 */
export const verdictInput = z.object({ resultId: z.string().uuid(), ok: z.boolean().nullable() });
export async function retouchVerdict(u: SessionUser, i: z.infer<typeof verdictInput>) {
  await guard(u);
  const sql = db();
  const [f] = i.ok === null
    ? await sql<{ id: string }[]>`update library_files set meta = meta - 'ownerVerdict' where id = ${i.resultId} and tenant = ${tenantOf(u)} and deleted_at is null and meta ? 'retouch' returning id`
    : await sql<{ id: string }[]>`update library_files set meta = meta || jsonb_build_object('ownerVerdict', ${sql.json({ ok: i.ok, by: u.id, at: new Date().toISOString() } as never)}::jsonb)
        where id = ${i.resultId} and tenant = ${tenantOf(u)} and deleted_at is null and meta ? 'retouch' returning id`;
  if (!f) throw notFound('보정 사진을 찾을 수 없습니다');
  await audit(sql, u.id, 'mkt.retouch_verdict', 'library_file', i.resultId, { tenant: tenantOf(u), ok: i.ok }).catch(() => {});
  return retouchResults(u);
}

export const trialInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('image'), fileId: z.string().uuid(), method: z.enum(['swap_people', 'remove_people', 'fill', 'premium', 'premium_strong', 'ad_new', 'clean', 'tone', 'clean_strong']), model: z.enum(EDIT_MODEL_IDS), aspect: z.enum(['auto', '1:1', '3:4', '9:16', '4:3', '16:9']).default('auto') }), // auto = 원본에 가장 가까운 비율(12/01 로컬 제안)
  z.object({ action: z.literal('video'), fileId: z.string().uuid(), seconds: z.number().int().min(3).max(10).default(5), aspect: z.enum(['9:16', 'auto', '1:1', '16:9']).default('9:16') }),
  z.object({ action: z.literal('check'), runId: z.string().uuid() }),
]);
export async function trialAct(u: SessionUser, i: z.infer<typeof trialInput>) {
  await guard(u);
  const H = await import('./higgsfield');
  if (i.action === 'check') return checkRun(u, i.runId);
  const s = await load();
  const src = await libImage(u, i.fileId);
  const ours = i.action === 'image' ? await oursOf(tenantOf(u)) : [];
  let remove: Clutter[] = []; let brandText = false;
  if (i.action === 'image' && (i.method === 'clean' || i.method === 'clean_strong')) {
    const cl = await clutterOf(tenantOf(u), u.id, src.data, ours);
    if (!cl.ok) throw badRequest(`지울 물건을 찾지 못해 실행하지 않았습니다: ${cl.why}`);
    if (cl.closeup) { // 12/03 16:40 데스크톱 4): 제조사 글자가 가운데 큰 접사 = 시안 사진 후보에서 뺌(넓은 장면 우선) · 편집 안 함(0원)
      await db()`update library_files set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('closeupBrand', ${db().json({ at: new Date().toISOString(), by: u.id } as never)}::jsonb) where id = ${i.fileId}`;
      const run: Run = { id: randomUUID(), kind: 'image', at: new Date().toISOString(), by: u.id, fileId: i.fileId, method: i.method, model: 'server', estUsd: 0, prompt: '', aspect: '원본 비율', status: 'failed', closeup: true,
        error: '제조사 글자가 가운데 크게 보이는 접사 — 편집하지 않고(0원) 시안 사진 후보에서 뺌. 게이트·로비·헬스장처럼 넓은 장면을 쓰세요' };
      const fresh = await load();
      await save({ ...fresh, runs: [...fresh.runs, run].slice(-100) }, u.id);
      await audit(db(), u.id, 'mkt.retouch_trial', 'library_file', i.fileId, { tenant: tenantOf(u), run: run.id, kind: 'image', method: i.method, model: 'server', estUsd: 0, ok: false, closeup: true }).catch(() => {});
      return { run, ...(await trialView(u)) };
    }
    remove = [...cl.items, ...(hasPeople(src.vision) ? [{ en: 'every person in the photo', ko: '사람' }] : [])];
    brandText = cl.brand;
  }
  if (i.action === 'image' && (i.method === 'tone' || (i.method === 'clean' && !remove.length && !brandText))) { // 편집 모델 없이 서버 색 보정만(0원) — 지울 물건도 상표 글자도 없을 때
    const run: Run = { id: randomUUID(), kind: 'image', at: new Date().toISOString(), by: u.id, fileId: i.fileId, method: i.method, model: 'server', estUsd: 0, prompt: '', aspect: '원본 비율',
      status: 'generating', ...(i.method === 'clean' ? { remove: [] } : {}) };
    try { await finishRun(u, run, src.data); } catch (e: any) { run.status = 'failed'; run.error = String(e?.message ?? e).slice(0, 200); }
    const fresh = await load();
    await save({ ...fresh, runs: [...fresh.runs, run].slice(-100) }, u.id);
    await audit(db(), u.id, 'mkt.retouch_trial', 'library_file', i.fileId, { tenant: tenantOf(u), run: run.id, kind: 'image', method: i.method, model: 'server', estUsd: 0, ok: run.status === 'done' }).catch(() => {});
    return { run, ...(await trialView(u)) };
  }
  // 영상은 시작 사진 비율이 곧 영상 비율 — 고른 비율로 가운데 자른 사진을 보냄(자료실 원본은 그대로)
  const start = i.action === 'video' && i.aspect !== 'auto' ? await cropTo(src.data, i.aspect) : { data: src.data, mime: src.mime };
  const up = await H.hfUploadImage(start.data, start.mime);
  if (!up.ok) throw badRequest(up.error === 'not_configured' ? 'Higgsfield 연동이 꺼져 있습니다(플랫폼 운영 › 생성 연동)' : `사진 올리기 실패: ${up.error}`);
  let path: string; let body: Record<string, unknown>; let prompt: string;
  // 12/03 #168 2단계: 지울 것(물건·상표 글자)이 있으면 ① 지우기(ERASE_MODEL)부터 — 없으면 ② 광고 리뉴얼(강)만 · nextUsd = ②의 예상 금액(두 단계 합계가 한도 안일 때만 시작)
  const twoStep = i.action === 'image' && i.method === 'clean_strong' && (remove.length > 0 || brandText); let nextUsd = 0;
  if (i.action === 'image') {
    const model: EditModel = twoStep ? ERASE_MODEL : i.model; const m = EDIT_MODELS[model];
    // 12/03 광고 사진으로 새로: 원본에 사람이 있고 '사진에 사람 허용'이면 다른 사람으로, 아니면 사람 없이
    const allow = i.method === 'ad_new' && hasPeople(src.vision) && !!(await (await import('./mktAuto')).settingsOf(tenantOf(u))).allow_generated_people;
    prompt = i.method === 'clean' || twoStep ? cleanPrompt(remove) : promptFor(i.method, { ours, people: allow });
    path = model;
    let want: string = i.aspect;
    if (i.aspect === 'auto') { // 원본 가로·세로(사진 회전 정보 반영)에 가장 가까운 비율
      const md = await (await import('sharp')).default(src.data).metadata().catch(() => null);
      let w = md?.width ?? 3; let h = md?.height ?? 4; if ((md?.orientation ?? 1) >= 5) [w, h] = [h, w];
      want = `${w}:${h}`;
    }
    body = editBody(model, prompt, up.url, nearest(want, m.aspects));
    if (twoStep) {
      const e2 = await H.hfEstimateUsd(i.model, editBody(i.model, renewPrompt({ ours }), up.url, nearest(want, EDIT_MODELS[i.model].aspects)));
      if (!e2.ok && !e2.unreadable) throw badRequest(`2단계(광고 리뉴얼(강)) 예상 금액을 못 읽어 실행하지 않았습니다: ${e2.error}`);
      nextUsd = e2.ok ? e2.usd : FALLBACK_USD.image;
    }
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
  if (s.spentUsd + estUsd + nextUsd > TRIAL_CAP_USD + 1e-9) throw badRequest(`재변환 시험 누적 한도 $${TRIAL_CAP_USD} 를 넘습니다(지금 $${s.spentUsd.toFixed(3)} + 이번 약 $${(estUsd + nextUsd).toFixed(3)}${nextUsd ? ` — 2단계 합계: ① $${estUsd.toFixed(3)} + ② $${nextUsd.toFixed(3)}` : ''}${est.ok ? '' : ' — 예상 금액을 못 읽어 보수 단가'})`);
  const id = randomUUID();
  const sub = await H.hfSubmitRaw(path, body, id);
  // 12/03 16:40 데스크톱: 응답을 받은 거절·모델 미제공은 과금이 없어 누적에 안 넣음 — 연결 끊김·시간 초과는 접수됐는지 몰라 예상 금액을 넣음(보수적으로)
  const free = sub.ok ? null : notCharged(sub.error, sub.http);
  const run: Run = { id, kind: i.action, at: new Date().toISOString(), by: u.id, fileId: i.fileId, model: path, estUsd, ...estMore, prompt,
    ...(i.action === 'image' ? { method: i.method, aspect: String(body.aspect_ratio), ...(i.method === 'clean' || twoStep ? { remove: remove.map((x) => x.ko), brands: true } : {}),
      ...(twoStep ? { step: 'erase' as const, nextModel: i.model } : i.method === 'clean_strong' ? { step: 'renew' as const, remove: [] } : {}),
      ...((i.method === 'clean' || twoStep) && stagedWhyOf(remove) ? { stagedWhy: stagedWhyOf(remove) } : {}) } : { seconds: i.seconds, aspect: i.aspect === 'auto' ? '원본 비율' : `${i.aspect} 가운데 자르기` }),
    ...(sub.ok ? { requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'generating' as const } : { status: 'failed' as const, error: sub.error }), ...(free ? { refundedUsd: estUsd, refundWhy: free } : {}) };
  await save({ spentUsd: s.spentUsd + (free ? 0 : estUsd), runs: [...s.runs, run].slice(-100) }, u.id);
  await audit(db(), u.id, 'mkt.retouch_trial', 'library_file', i.fileId, { tenant: tenantOf(u), run: id, kind: i.action, method: run.method ?? null, model: path, estUsd, estFrom: estMore.estFrom, ok: sub.ok, ...(free ? { refunded: true } : {}) }).catch(() => {});
  if (!sub.ok) throw badRequest(`생성 요청 실패: ${sub.error}`);
  return checkRun(u, id, i.action === 'image' ? 15000 : 3000); // 12/03 데스크톱: 첫 응답이 30초를 넘으면 요청이 끊김 — 15초만 기다리고 나머지는 [다시 확인]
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
        try {
          const res = await fetch(st.urls[0], { signal: AbortSignal.timeout(90000) });
          if (!res.ok) throw new Error(`결과 내려받기 실패 ${res.status}`);
          await finishRun(u, run, Buffer.from(await res.arrayBuffer()));
        } catch (e: any) { if ((run.status as Run['status']) !== 'done') run.status = 'failed'; run.error = String(e?.message ?? e).slice(0, 200); }
      } else { run.status = 'failed'; run.error = st.error ?? st.status; }
      const fresh = await load();
      await save({ ...fresh, runs: fresh.runs.map((r) => (r.id === run.id ? run : r)) }, u.id);
      return { run, ...(await trialView(u)) };
    }
    if (Date.now() + delay > until) return { run, ...(await trialView(u)) };
    await new Promise((r) => setTimeout(r, delay)); delay = Math.min(5000, delay * 1.5);
  }
}

/** 결과 바이트 → 자료실 저장 → (사진) 원본과 나란히 검사 + 비교 사진 한 장 */
async function finishRun(u: SessionUser, run: Run, raw: Buffer) {
  run.resultId = await saveResult(u, run, raw); run.status = 'done';
  if (run.kind !== 'image') return;
  if (run.step === 'erase') { // 12/03 #168 2단계 ① 끝 → 그 결과(자료실 '중간 단계')에 ② 광고 리뉴얼(강)을 보냄 — 검사·비교 사진은 ②에서
    try { run.next = await renewNext(u, run, raw); } catch (e: any) { run.next = { skipped: `2단계 못 보냄: ${String(e?.message ?? e).slice(0, 120)}` }; }
    return;
  }
  const { libBytes } = await import('./mktVideo');
  const [a, b] = await Promise.all([libBytes(tenantOf(u), run.fileId, /^image\//), libBytes(tenantOf(u), run.resultId, /^image\//)]);
  // 12/03: 결과는 원본과 나란히 검사(시험 길은 표시만) — 사람 바꾸기·광고 사진으로 새로는 각자 검사, 그 밖(현장 그대로 다듬기·색 보정만 포함)은 광고 품질
  const ck = !(a && b) ? { ok: false, at: new Date().toISOString(), why: '사진을 읽지 못해 검사 못 함', error: 'read' }
    : run.method === 'ad_new' ? await newCheck(tenantOf(u), u.id, a.data, b.data) : run.method === 'swap_people' ? await swapCheck(tenantOf(u), u.id, a.data, b.data)
    : await lookCheck(tenantOf(u), u.id, a.data, b.data, await oursOf(tenantOf(u)));
  if (ck) {
    run.check = ck;
    await db()`update library_files set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('trialCheck', ${db().json({ ok: ck.ok, why: ck.why, ...((ck as NewCheck).added ? { added: true } : {}), ...((ck as NewCheck).blur ? { blur: true } : {}), ...((ck as NewCheck).sharp != null ? { sharp: (ck as NewCheck).sharp } : {}) } as never)}::jsonb) where id = ${run.resultId}`.catch(() => {});
  }
  // 12/03 16:40 데스크톱 3): 현장 그대로 다듬기 뒤 검사에서 글자가 남으면 그 자리만 한 번 더 지움(최대 1회, 시험 한도 안) — 첫 결과(색 보정 전)에서
  const lk = ck as NewCheck | null;
  // 12/03 #168: 2단계도 같게 — 남은 글자와 남은 지울 물건(바닥 소화기·신발장 등)을 그 자리만 한 번 더(① 지우기 모델로)
  if ((run.method === 'clean' || run.method === 'clean_strong') && run.model !== 'server' && !run.retryOf && lk && !lk.error && (lk.logo || (lk.texts?.length ?? 0) > 0 || (lk.items?.length ?? 0) > 0)) {
    try { run.retry = await retryErase(u, run, raw, lk.texts ?? [], lk.items ?? []); } catch (e: any) { run.retry = { skipped: `다시 지우기 못 함: ${String(e?.message ?? e).slice(0, 120)}` }; }
  }
  try { // 12/03 #161 ④: 원본 | 결과 나란히 한 장(0원) — 대표에게 보낼 비교 사진
    const { saveGeneratedFile } = await import('./library'); const lab = METHODS[run.method!].label;
    if (a && b) run.compareId = (await saveGeneratedFile(u, { fileName: `재변환 시험 — 원본·${lab} 비교.jpg`, mime: 'image/jpeg', data: await compareSheet(a.data, b.data, run.method === 'clean' ? '지울 것만 지우기 + 색 보정' : run.method === 'tone' ? '색 보정만' : lab), title: `재변환 시험 — 원본·${lab} 비교`,
      folder: FOLDER, tags: ['AI 보정', '비교'], description: `원본 | ${lab} 나란히 — 서버 그리기(0원)`, source: 'ai', space: 'marketing', meta: { retouchCompare: { from: run.fileId, result: run.resultId, runId: run.id } } })).id;
  } catch { /* 비교 사진 실패는 무시 */ }
}

/** 12/03 #168 2단계 ②: ① 지운 결과(색 보정 전)에 광고 리뉴얼(강) — 고른 모델(nextModel), 같은 비율. 새 실행 줄(chainOf)로 남고 검사·비교 사진은 원본 기준. 한도를 넘으면 보내지 않음 */
async function renewNext(u: SessionUser, run: Run, data: Buffer): Promise<{ runId?: string; skipped?: string }> {
  const H = await import('./higgsfield');
  const model: EditModel = isEditModel(run.nextModel) ? run.nextModel : isEditModel(run.model) ? run.model : ERASE_MODEL;
  const prompt = renewPrompt({ ours: await oursOf(tenantOf(u)) });
  const up = await H.hfUploadImage(data, 'image/jpeg');
  if (!up.ok) return { skipped: `2단계 못 보냄(사진 올리기 실패: ${up.error})` };
  const aspect = run.aspect && EDIT_MODELS[model].aspects.includes(run.aspect as never) ? run.aspect : nearest(/^\d+:\d+$/.test(run.aspect ?? '') ? run.aspect! : '3:4', EDIT_MODELS[model].aspects);
  const body = editBody(model, prompt, up.url, aspect);
  const est = await H.hfEstimateUsd(model, body);
  if (!est.ok && !est.unreadable) return { skipped: `2단계 안 함(예상 금액을 못 읽음: ${est.error})` };
  const estUsd = est.ok ? est.usd : FALLBACK_USD.image;
  const s = await load();
  if (s.spentUsd + estUsd > TRIAL_CAP_USD + 1e-9) return { skipped: `2단계 안 함 — 누적 한도 $${TRIAL_CAP_USD}(지금 $${s.spentUsd.toFixed(3)} + 약 $${estUsd.toFixed(3)})` };
  const id = randomUUID();
  const sub = await H.hfSubmitRaw(model, body, id);
  const free = sub.ok ? null : notCharged(sub.error, sub.http);
  const r2: Run = { id, kind: 'image', at: new Date().toISOString(), by: u.id, fileId: run.fileId, method: 'clean_strong', step: 'renew', chainOf: run.id, model, estUsd, ...(est.ok ? { estFrom: 'api' as const } : { estFrom: 'fallback' as const, estRaw: est.raw ?? '' }),
    prompt, aspect: String(body.aspect_ratio), remove: run.remove ?? [], ...(run.brands ? { brands: true } : {}), ...(run.stagedWhy ? { stagedWhy: run.stagedWhy } : {}),
    ...(sub.ok ? { requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'generating' as const } : { status: 'failed' as const, error: sub.error }), ...(free ? { refundedUsd: estUsd, refundWhy: free } : {}) };
  await save({ spentUsd: s.spentUsd + (free ? 0 : estUsd), runs: [...s.runs, r2].slice(-100) }, u.id);
  await audit(db(), u.id, 'mkt.retouch_trial', 'library_file', run.fileId, { tenant: tenantOf(u), run: id, kind: 'image', method: 'clean_strong', step: 'renew', model, estUsd, chainOf: run.id, ok: sub.ok }).catch(() => {});
  return sub.ok ? { runId: id } : { skipped: `2단계 요청 실패: ${sub.error}` };
}

/** 남은 글자 자리만 한 번 더 지우기 — 같은 모델·같은 비율, 입력 = 첫 결과(색 보정 전). 새 실행 줄(retryOf)로 남고 결과·검사·비교 사진은 원본 기준 */
async function retryErase(u: SessionUser, run: Run, data: Buffer, texts: Clutter[], things: Clutter[] = []): Promise<{ runId?: string; skipped?: string }> {
  const H = await import('./higgsfield');
  const model: string = run.method === 'clean_strong' ? ERASE_MODEL : run.model; // 2단계는 다시 지우기도 ① 지우기 모델로
  if (!isEditModel(model)) return { skipped: '편집 모델이 아님' };
  const items = [...texts.map((x) => ({ en: `the remaining lettering: ${x.en}`.slice(0, 160), ko: x.ko })), ...things]; const left = [...texts, ...things];
  const prompt = cleanPrompt(items);
  const up = await H.hfUploadImage(data, 'image/jpeg');
  if (!up.ok) return { skipped: `다시 지우기 못 함(사진 올리기 실패: ${up.error})` };
  const body = editBody(model, prompt, up.url, run.aspect && EDIT_MODELS[model].aspects.includes(run.aspect as never) ? run.aspect : nearest('3:4', EDIT_MODELS[model].aspects));
  const est = await H.hfEstimateUsd(model, body);
  if (!est.ok && !est.unreadable) return { skipped: `다시 지우기 안 함(예상 금액을 못 읽음: ${est.error})` };
  const estUsd = est.ok ? est.usd : FALLBACK_USD.image;
  const s = await load();
  if (s.spentUsd + estUsd > TRIAL_CAP_USD + 1e-9) return { skipped: `다시 지우기 안 함 — 누적 한도 $${TRIAL_CAP_USD}(지금 $${s.spentUsd.toFixed(3)} + 약 $${estUsd.toFixed(3)})` };
  const id = randomUUID();
  const sub = await H.hfSubmitRaw(model, body, id);
  const free = sub.ok ? null : notCharged(sub.error, sub.http);
  const staged = run.stagedWhy ?? stagedWhyOf(things);
  const r2: Run = { id, kind: 'image', at: new Date().toISOString(), by: u.id, fileId: run.fileId, method: run.method, ...(run.step ? { step: run.step } : {}), ...(staged ? { stagedWhy: staged } : {}), model, estUsd, ...(est.ok ? { estFrom: 'api' as const } : { estFrom: 'fallback' as const, estRaw: est.raw ?? '' }),
    prompt, aspect: String(body.aspect_ratio), remove: left.map((x) => x.ko), brands: true, retryOf: run.id,
    ...(sub.ok ? { requestId: sub.requestId, statusUrl: sub.statusUrl, status: 'generating' as const } : { status: 'failed' as const, error: sub.error }), ...(free ? { refundedUsd: estUsd, refundWhy: free } : {}) };
  await save({ spentUsd: s.spentUsd + (free ? 0 : estUsd), runs: [...s.runs, r2].slice(-100) }, u.id);
  await audit(db(), u.id, 'mkt.retouch_trial', 'library_file', run.fileId, { tenant: tenantOf(u), run: id, kind: 'image', method: run.method, model, estUsd, retryOf: run.id, ok: sub.ok }).catch(() => {});
  return sub.ok ? { runId: id } : { skipped: `다시 지우기 요청 실패: ${sub.error}` };
}

async function saveResult(u: SessionUser, run: Run, raw: Buffer): Promise<string> {
  if (raw.length > 80 * 1024 * 1024) throw new Error('결과 파일이 너무 큽니다');
  const [src] = await db()<{ title: string }[]>`select coalesce(nullif(title, ''), file_name) as title from library_files where id = ${run.fileId}`;
  const base = String(src?.title ?? '사진').replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 50) || '사진';
  const { saveGeneratedFile } = await import('./library');
  const staged = run.method === 'fill' || run.method === 'ad_new' || !!run.stagedWhy; // 12/03: 광고 사진으로 새로 = 실제 현장 그대로가 아님(연출 컷 — 글에서 '실제 설치 현장'처럼 쓰지 않음) · #168 (다) 소화기를 지운 사진도(기록만)
  const label = run.kind === 'video' ? '영상' : run.step === 'erase' ? '2단계 중 ① 지우기(중간)' : METHODS[run.method!].label;
  // 12/03 현장 그대로 다듬기·색 보정만: 결과(또는 원본)에 서버 색 보정 — 메모는 실행 기록·자료실 meta 에
  const toned = run.method === 'clean' || run.method === 'tone' ? await toneFix(raw) : null;
  if (toned) run.tone = toned.note;
  const meta = { retouch: { from: run.fileId, kind: run.kind, method: run.method ?? null, model: run.model, estUsd: run.estUsd, runId: run.id, at: new Date().toISOString(), ...(staged ? { staged: true } : {}),
    ...(run.remove ? { removed: run.remove } : {}), ...(toned ? { tone: toned.note } : {}), ...(run.step ? { step: run.step } : {}), ...(run.chainOf ? { chainOf: run.chainOf } : {}), ...(run.stagedWhy ? { stagedWhy: run.stagedWhy } : {}) } };
  const tags = run.method === 'tone' ? ['보정', '색 보정'] : ['AI 보정', ...(staged ? ['연출 컷'] : []), ...(run.method === 'ad_new' ? ['광고용 새 사진'] : []), ...(run.method === 'clean' ? ['현장 그대로'] : []), ...(run.step === 'erase' ? ['중간 단계'] : []), ...(run.kind === 'video' ? ['AI 영상'] : [])];
  if (run.kind === 'video') {
    const f = await saveGeneratedFile(u, { fileName: `${base} — AI 보정 영상.mp4`, mime: 'video/mp4', data: raw, title: `${base} — AI 보정 영상`, folder: FOLDER, tags, description: `재변환 시험(이미지→영상, ${run.model}) · 원본 사진 보존`, source: 'ai_ref', space: 'marketing', meta });
    return f.id;
  }
  const sharp = (await import('sharp')).default;
  const data = toned ? toned.data : run.method === 'premium_strong' || (run.method === 'clean_strong' && run.step !== 'erase') ? await gradeStrong(raw) : await sharp(raw).rotate().jpeg({ quality: 92 }).toBuffer();
  const f = await saveGeneratedFile(u, { fileName: `${base} — ${label}.jpg`, mime: 'image/jpeg', data, title: `${base} — ${label}`, folder: FOLDER, tags,
    description: `재변환 시험(${label}${staged ? ` · 연출 컷${run.stagedWhy ? `(${run.stagedWhy})` : ''}` : ''}, ${run.model === 'server' ? '서버 색 보정 0원' : EDIT_MODELS[run.model as keyof typeof EDIT_MODELS]?.label ?? run.model}${run.remove?.length || run.brands ? ` · 지운 것: ${[...(run.remove ?? []), ...(run.brands ? [BRAND_KO] : [])].join('·')}` : ''}${run.retryOf ? ' · 남은 글자·물건 다시 지움' : ''}${run.chainOf ? ' · 2단계 ② — ① 지운 결과에서' : ''}) · 원본 사진 보존`, source: 'ai_ref', space: 'marketing', meta });
  return f.id;
}
