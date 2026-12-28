import { z } from 'zod';
import { db, type Sql } from './db';
import { sha256 } from './crypto';
import { badRequest } from './errors';
import { audit, logError } from './log';
import { withLock, isBusy } from './later';
import { INQUIRY_TENANT, INQUIRY_TYPES, assertInquiryAdmin, registerMailInquiry, type InquiryType } from './inquiries';
import type { Site } from './inquirySites';
import type { SessionUser } from './types';

/**
 * 대표 12/28 "대부분 회사 네이버메일 계정으로 들어옴" → "네, 자동으로 만들어줘":
 * 회사 메일 계정(설정 → 메일, mail_accounts)의 받은편지함을 정기 실행(15분, 밤 30분)마다 IMAP 읽기 전용으로 열어 새 메일을 본다.
 *  1) 규칙으로 먼저 거름 — 광고·뉴스레터(수신거부 머리글)·자동 발송(noreply)·답장(Re: 이어진 메일)·워크인/홈페이지 연동이 보낸 알림
 *  2) 남은 메일만 AI 가 '새 고객 문의인가' 판단(연락처·메일 주소는 가린 뒤) → 문의면 '웹사이트 문의' 프로젝트에 [다짐 메일 문의] 업무(담당·체크리스트·알림·영업 리드는 기존 문의와 같음)
 *     확실하지 않으면 '문의인지 확인 필요'를 붙여 등록(놓치는 것보다 낫다), 문의가 아니면 제목·보낸 사람·내용을 남기지 않고 분류만 기록
 *  - 읽음 표시·삭제·이동을 하지 않는다(EXAMINE). 네이버는 해외 접속을 막을 수 있어 서울 지역(/api/mail/inquiry-import)에서만 접속한다
 *  - 다짐 회사(tenant 'default') 전용 — 관리 화면·API 는 다짐 슈퍼관리자에게만(다른 회사 404)
 */

const LOOKBACK_DAYS = 3; // 처음 켤 때(또는 다시 켤 때) 최근 3일 메일부터
const MAX_PER_RUN = 25;
const BUDGET_MS = 40_000;
/** 서울 주소 최대 60초 — AI 호출은 시작 뒤 48초 안에 끊고 남은 시간에 위치·실패·알림을 저장(Codex P1) */
const HARD_MS = 48_000;
const MAX_SOURCE = 400_000;
const IMAP_PRESETS: Record<string, { host: string; port: number }> = {
  naver: { host: 'imap.naver.com', port: 993 },
  naverworks: { host: 'imap.worksmobile.com', port: 993 },
  daum: { host: 'imap.daum.net', port: 993 },
  gmail: { host: 'imap.gmail.com', port: 993 },
  m365: { host: 'outlook.office365.com', port: 993 },
};

type State = { tenant: string; enabled: boolean; imap_host: string | null; imap_port: number | null; imap_secure: boolean; uid_validity: string | null; last_uid: string | null;
  fail_uid: string | null; fail_count: number; account_key: string | null; last_checked_at: string | null; last_ok_at: string | null; last_error: string | null; imported_count: number; enabled_at: string | null };
/** 켤 때의 메일 계정(메일 종류·받는 서버·로그인) — 바뀌면 자동으로 끄고 다시 확인받는다(GPT P1-6) */
const accountKey = (provider: string, host: string, username: string) => `${provider}|${host.toLowerCase()}|${username.toLowerCase()}`;
const loadState = async (sql: Sql, tenant: string) => (await sql<State[]>`select * from mail_inquiry_import where tenant = ${tenant}`)[0] ?? null;

// ---------------- 규칙 거르기 ----------------
type Mail = { from: string | null; fromName: string | null; subject: string; text: string; headers: Map<string, unknown>; inReplyTo: boolean };
const AUTO_LOCAL = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?|alerts?|newsletters?|news|marketing|promotions?|billing|receipts?|invoice|auto|system|admin-?noreply)([+._-]|$)/i;
/** 우리 쪽 시스템이 보낸 알림(홈페이지 문의는 이미 연동으로 들어옴) — 고객이 쓴 제목과 헷갈리지 않게 정확한 꼴만 */
const OWN_SUBJECT = /^\s*\[(워크인|WorkIn)\]|\[DAGYM 운영문의\]|\[HI-?LINK[^\]]*문의\]/i;
/** 급여·인사·신분증 같은 메일은 문의일 리 없고 외부로 보내면 안 됨 */
const SENSITIVE = /급여|연봉|월급|원천징수|주민등록|신분증|여권|가족관계|건강검진|진단서|인사\s*발령|징계|퇴직금|비밀번호\s*(재설정|변경)|인증번호|보안\s*코드/;
export function ruleSkip(m: Mail): string | null {
  if (!m.from) return '보낸 사람 없음';
  if (AUTO_LOCAL.test(m.from.split('@')[0])) return '자동 발송 메일';
  const h = (k: string) => String(m.headers.get(k) ?? '').toLowerCase();
  if (m.headers.has('list') || m.headers.has('list-unsubscribe') || m.headers.has('list-id')) return '광고·뉴스레터'; // mailparser 는 List-* 를 'list' 하나로 묶는다
  if (/bulk|list|junk/.test(h('precedence'))) return '광고·뉴스레터';
  const auto = h('auto-submitted'); if (auto && auto !== 'no') return '자동 발송 메일';
  if (m.headers.has('x-autoreply') || m.headers.has('x-autorespond')) return '자동 답장';
  if (OWN_SUBJECT.test(m.subject)) return '워크인·홈페이지 알림';
  if (SENSITIVE.test(m.subject) || SENSITIVE.test(m.text)) return '민감한 메일(판단 안 함)'; // 본문 전체 — 외부 AI 에 보내지 않고 업무에도 옮기지 않는다(GPT P0-2)
  if (m.inReplyTo || /^\s*(re|회신|답장)\s*[:：]/i.test(m.subject)) return '이어진 답장';
  return null;
}

/** 본문에서 전화번호 하나(문의자 연락처 칸) — AI 에 보내지 않고 여기서 */
export function firstPhone(text: string) {
  const m = /(?<!\d)(01[016789]|0(?:2|[3-6][1-5]|70))[-.\s)]{0,2}(\d{3,4})[-.\s]{0,2}(\d{4})(?!\d)/.exec(text);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** AI 로 보내기 전 가리기: 기존 maskPII(메일·주민번호·카드·전화·계좌) + 국제 전화(+82) + 보낸 사람 이름 + 직함·'담당자' 앞뒤 이름(GPT P0-2) */
export async function maskMail(text: string, fromName: string | null) {
  let t = text.replace(/\+?\s*82[\s.-]*\(?0?\)?[\s.-]*1[016789][\s.-]*\d{3,4}[\s.-]*\d{4}/g, '[전화]')
    .replace(/\+?\s*82[\s.-]*\(?0?\)?[\s.-]*(2|[3-6][1-5]|70)[\s.-]*\d{3,4}[\s.-]*\d{4}/g, '[전화]');
  for (const n of new Set([fromName, ...(fromName ?? '').split(/\s+/)].filter((x): x is string => !!x && x.length >= 2 && !/@/.test(x)))) t = t.split(n).join('[이름]');
  t = t.replace(/(담당자?|성명|이름|작성자|보낸\s*사람)(\s*[:：]?\s*)[가-힣]{2,4}/g, '$1$2[이름]')
    .replace(/(^|[\s,(/])[가-힣]{2,4}(\s*)(소장|과장|대리|부장|차장|팀장|실장|주임|사원|이사|상무|전무|본부장|대표|매니저)/gm, '$1[이름]$2$3')
    .replace(/(소장|과장|대리|부장|차장|팀장|실장|주임|사원|이사|상무|전무|본부장|대표|매니저)(\s+)[가-힣]{2,4}(?=[\s,.)/]|$)/gm, '$1$2[이름]');
  return (await import('./branchReport/mask')).maskPII(t).text;
}

// ---------------- AI 판단 ----------------
const CATS = ['새 문의', '광고·홍보', '청구·결제·세금계산서', '기존 거래 연락', '채용·지원', '공급업체 영업', '알림·안내', '스팸', '기타'] as const;
const SCHEMA = { type: 'object', additionalProperties: false, required: ['inquiry', 'sure', 'category', 'type', 'brand', 'organization', 'region'], properties: {
  inquiry: { type: 'boolean' }, sure: { type: 'boolean' }, category: { type: 'string', enum: CATS },
  type: { type: 'string', enum: INQUIRY_TYPES }, brand: { type: 'string', enum: ['dagym', 'hilink'] },
  organization: { type: ['string', 'null'] }, region: { type: ['string', 'null'] },
} };
const SYSTEM = `WORKIN_MAIL_INQUIRY: 너는 한국 회사의 대표 메일함에 온 메일 한 통이 '잠재 고객의 새 문의'인지 가려낸다.
회사: 주식회사 다짐(아파트·오피스텔 커뮤니티 시설 — 헬스장·골프연습장·수영장·독서실 등 — 위탁운영, 운영 진단·컨설팅, 향기 관리 '오드스테이'),
하이링크(다짐 지점: 아파트 통합 플랫폼·CCTV·주차관제·출입 시스템).
새 문의 = 관리사무소·입주자대표회의·시행사·시공사·기업·개인이 위탁운영·견적·제안서·서비스·도입·상담·현장 방문·입찰 참여를 처음 요청하거나 물어보는 메일.
문의 아님 = 광고·뉴스레터·청구서·세금계산서·결제·배송·채용 지원·공급업체가 자기 제품을 파는 영업·이미 거래 중인 업무 연락·내부 메일·각종 알림·스팸.
type: 위탁운영 / HILINK 플랫폼(플랫폼·CCTV·주차·출입) / 운영 진단·컨설팅 / 기타(향기 관리 등).
brand: 하이링크·플랫폼·CCTV·주차·출입 얘기면 hilink, 그 밖은 dagym.
organization: 문의한 단지·회사 이름(사람 이름은 넣지 말 것, 모르면 null). region: 시·군·구 수준 지역(모르면 null).
sure: 판단이 분명하면 true, 애매하면 false. JSON 으로만 답한다.`;

type Judge = { inquiry: boolean; sure: boolean; category: string; type: InquiryType; brand: Site; organization: string | null; region: string | null };
async function judge(sql: Sql, m: Mail, deadline: number): Promise<{ ok: Judge } | { unreadable: true } | { stop: string; service: true }> {
  const { anthropicProvider, aiEnabled, costUsd } = await import('./ai/provider');
  if (!aiEnabled()) return { stop: 'AI 가 설정돼 있지 않아 메일을 판단하지 못했습니다', service: true };
  const G = await import('./ai/guard');
  try {
    const [owner] = await sql<{ id: string; is_demo: boolean }[]>`select id, is_demo from users where tenant = ${INQUIRY_TENANT} and role = 'owner' and status = 'active' and not is_demo order by created_at limit 1`;
    if (!owner) return { stop: '받을 대표 계정이 없습니다', service: true };
    await (await import('./plans')).assertAiRequest({ id: owner.id, tenant: INQUIRY_TENANT, isDemo: false } as SessionUser, { auto: true });
    await G.assertAiCredit(sql);
  } catch (e) { return { stop: `AI 를 지금 쓸 수 없어 기다립니다 — ${(e as Error).message}`.slice(0, 300), service: true }; }
  const domain = m.from?.split('@')[1] ?? '';
  const body = await maskMail(`제목: ${m.subject}\n보낸 곳(메일 도메인): ${domain}\n\n${m.text.replace(/\n{3,}/g, '\n\n').slice(0, 3000)}`, m.fromName);
  const p = anthropicProvider({ tier: 'fast', maxTokens: 2000 });
  let r;
  const left = deadline - Date.now();
  if (left < 5_000) return { stop: '이번 실행 시간이 모자라 다음에 이어서 판단합니다', service: true };
  try { r = await p.chat({ system: SYSTEM, tools: [], format: SCHEMA, messages: [{ role: 'user', content: body }], signal: AbortSignal.timeout(Math.min(left, 30_000)) }); }
  catch (e) { const err = await G.onAiError(e, sql); return { stop: `AI 판단 실패 — ${(err as Error).message}`.slice(0, 300), service: true }; }
  await sql`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
    values (${INQUIRY_TENANT}, null, ${crypto.randomUUID()}, ${p.name}, ${r.model ?? p.model}, ${r.usage.input_tokens}, ${r.usage.output_tokens}, ${r.usage.cache_read_input_tokens ?? 0},
      ${r.usage.cache_creation_input_tokens ?? 0}, ${costUsd(r.model ?? p.model, r.usage)}, 'inquiry_mail_classify')`.catch(() => {});
  const { jsonOf } = await import('./sales/eligibilityAi');
  const j = jsonOf(r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')) as Partial<Judge> | null;
  if (!j || typeof j.inquiry !== 'boolean' || typeof j.sure !== 'boolean') return { unreadable: true }; // 확신 여부가 빠진 답은 다시(GPT 2차 P0-1)
  const str = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  return { ok: { inquiry: j.inquiry, sure: j.sure === true, category: CATS.includes(j.category as never) ? j.category! : '기타',
    type: INQUIRY_TYPES.includes(j.type as never) ? j.type! : '기타', brand: j.brand === 'hilink' ? 'hilink' : 'dagym', organization: str(j.organization, 120), region: str(j.region, 40) } };
}

// ---------------- 한 통 처리 ----------------
type Raw = { uid: number; source: Buffer; internalDate?: Date | string | null; size?: number | null };
type Ctx = { sql: Sql; tenant: string; uv: string; giveUp: boolean; deadline: number };
/** stop.service = AI 서비스·한도 문제(메일 탓 아님 — 실패 횟수에 안 셈, 복구되면 다시 판단) */
type One = { ok: 'created' | 'seen' | 'recorded' | 'unsure' } | { stop: string; service?: boolean };

async function record(c: Ctx, uid: number, x: { messageId: string | null; receivedAt: Date | null; decision: string; reason: string; subject?: string | null; inquiryId?: string | null; taskId?: string | null }) {
  await c.sql`insert into mail_inquiry_messages (tenant, uid_validity, uid, message_id, received_at, decision, reason, subject, inquiry_id, task_id)
    values (${c.tenant}, ${c.uv}, ${uid}, ${x.messageId}, ${x.receivedAt}, ${x.decision}, ${x.reason.slice(0, 100)}, ${x.subject ? x.subject.slice(0, 160) : null}, ${x.inquiryId ?? null}, ${x.taskId ?? null})
    on conflict do nothing`;
}

async function processOne(c: Ctx, raw: Raw): Promise<One> {
  const { simpleParser } = await import('mailparser');
  const p = await simpleParser(raw.source, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
  const messageId = p.messageId ? String(p.messageId).slice(0, 300) : null;
  if (messageId) {
    const [seen] = await c.sql`select 1 from mail_inquiry_messages where tenant = ${c.tenant} and message_id = ${messageId}`;
    if (seen) return { ok: 'seen' };
  }
  const fromV = (p.from?.value ?? [])[0];
  const receivedAt = (() => { for (const v of [raw.internalDate, p.date]) { const d = new Date((v ?? '') as never); if (v && !isNaN(+d)) return d; } return null; })(); // 메일함 도착 시각 먼저(보낸 쪽 날짜는 꾸밀 수 있음)
  const m: Mail = { from: fromV?.address ? fromV.address.toLowerCase().slice(0, 200) : null, fromName: fromV?.name ? fromV.name.replace(/["']/g, '').trim().slice(0, 60) || null : null,
    subject: String(p.subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), text: String(p.text ?? '').trim(), headers: p.headers as Map<string, unknown>,
    inReplyTo: !!p.inReplyTo };
  const base = { messageId, receivedAt };
  const skip = ruleSkip(m);
  if (skip) { await record(c, raw.uid, { ...base, decision: 'skipped', reason: skip }); return { ok: 'recorded' }; }

  // AI 가 계속 실패한 메일(3번째)은 업무로 만들지 않고 '판단 못 함'으로 넘긴다 — 관리 화면(슈퍼관리자)에만 제목, 메일함에서 직접 확인(GPT P0-1)
  if (c.giveUp) { await record(c, raw.uid, { ...base, decision: 'held', reason: 'AI 판단 못 함 — 메일함에서 직접 확인', subject: m.subject }); return { ok: 'unsure' }; }
  // 너무 큰 메일(첨부 등)은 앞부분만 받아 본문이 잘렸을 수 있음 → 판단하지 않고 '확인 필요'(Codex P2)
  if ((raw.size && raw.size > raw.source.length) || raw.source.length >= MAX_SOURCE) {
    await record(c, raw.uid, { ...base, decision: 'held', reason: '메일이 커서 일부만 읽음 — 메일함에서 직접 확인', subject: m.subject }); return { ok: 'unsure' };
  }
  const r = await judge(c.sql, m, c.deadline);
  if ('stop' in r) return r;
  if ('unreadable' in r) return { stop: 'AI 답을 읽지 못했습니다' };
  const j = r.ok;
  // 확실한 문의만 업무로. 애매하면(문의든 아니든) 업무를 만들지 않고 '확인 필요' 목록(슈퍼관리자)에 제목만 — 다른 회사 메일이 문의 담당자에게 퍼지지 않게(GPT P0-1·P1-4)
  if (!j.sure) { await record(c, raw.uid, { ...base, decision: 'unsure', reason: `문의인지 확인 필요(${j.category})`, subject: m.subject }); return { ok: 'unsure' }; }
  if (!j.inquiry) { await record(c, raw.uid, { ...base, decision: 'not_inquiry', reason: j.category }); return { ok: 'recorded' }; }

  // 직원이 이 메일을 보고 [전화·메일 문의 등록 → 메일로 받음]으로 이미 넣은 경우(같은 보낸 사람, 메일을 받은 뒤 등록, 7일 안) → 새로 만들지 않고 그 업무를 가리킴(GPT P1-5)
  const since = receivedAt && +receivedAt > Date.now() - 7 * 864e5 ? receivedAt : new Date(Date.now() - 7 * 864e5);
  const cands = await c.sql<{ id: string; task_id: string | null; message: string | null; organization: string | null }[]>`select id, task_id, payload->>'message' as message, organization from inquiries where tenant = ${INQUIRY_TENANT} and token_id is null
    and payload->>'channel' = 'email' and coalesce(payload->>'mail_source', '') <> 'mailbox' and lower(payload->>'email') = ${m.from}
    and created_at >= ${since} order by created_at desc limit 30`; // 같은 사람이 여러 통 보냈어도 모두 비교(Codex P2)
  const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, '').toLowerCase();
  const snippet = norm(m.text).slice(0, 40);
  // 같은 메일임이 본문으로 확인될 때만 중복. 단지·회사명만 같으면 다른 문의일 수 있으니 업무를 만들지 않고 '확인 필요'로 남긴다(GPT 3차 P1-5)
  const dup = snippet.length >= 15 ? cands.find((x) => norm(x.message).includes(snippet)) : undefined;
  if (!dup && j.organization && cands.some((x) => norm(x.organization) === norm(j.organization))) {
    await record(c, raw.uid, { ...base, decision: 'unsure', reason: '직원이 등록한 같은 곳의 문의가 있음 — 같은 문의인지 확인', subject: m.subject }); return { ok: 'unsure' };
  }
  if (dup) { await record(c, raw.uid, { ...base, decision: 'duplicate', reason: '직원이 이미 등록한 문의', subject: m.subject, inquiryId: dup.id, taskId: dup.task_id }); return { ok: 'recorded' }; }

  const kst = receivedAt ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }).format(receivedAt) : undefined;
  const out = await registerMailInquiry({ site: j.brand, type: j.type, i: {
    lead_id: `mailbox-${sha256(`${c.tenant}:${messageId ?? `${c.uv}:${raw.uid}`}`).slice(0, 40)}`, // 같은 메일은 한 번만(inquiries 유일)
    inquiry_type: j.type, organization: j.organization ?? undefined, region: j.region ?? undefined,
    name: m.fromName ?? undefined, email: m.from ?? undefined, phone: firstPhone(m.text) ?? undefined,
    message: `제목: ${m.subject || '(제목 없음)'}\n\n${m.text.slice(0, 4700) || '(본문 없음)'}`,
    submitted_at: (receivedAt ?? new Date()).toISOString(), mail_received_at: kst, mail_source: 'mailbox' } });
  const [inq] = await c.sql<{ id: string }[]>`select id from inquiries where tenant = ${INQUIRY_TENANT} and task_id = ${out.taskId}`;
  await record(c, raw.uid, { ...base, decision: 'inquiry', reason: '새 문의', subject: m.subject, inquiryId: inq?.id ?? null, taskId: out.taskId });
  return { ok: out.duplicate ? 'seen' : 'created' };
}

// ---------------- 한 번 실행(서울 지역) ----------------
export async function runMailInquiryImport(tenant = INQUIRY_TENANT) {
  const sql = db();
  const st0 = await loadState(sql, tenant);
  if (!st0?.enabled) return { off: true };
  const res = await withLock(`mail_inquiry:${tenant}`, () => runLocked(sql, tenant));
  return isBusy(res) ? { busy: true } : res;
}

async function runLocked(sql: Sql, tenant: string) {
  const t0 = Date.now();
  const st = (await loadState(sql, tenant))!;
  if (!st.enabled) return { off: true };
  // 멈추면 알림(대표 12/28 '막히면 알림'): 정상 → 오류로 바뀔 때 한 번 서버 오류 알림(슈퍼관리자)
  const alertOnce = async (msg: string) => { if (!st.last_error) await logError('mailInquiry', new Error(`회사 메일함 문의 가져오기 멈춤 — ${msg}`)); };
  const fail = async (msg: string) => {
    await alertOnce(msg);
    await sql`update mail_inquiry_import set last_checked_at = now(), last_error = ${msg.slice(0, 500)}, updated_at = now() where tenant = ${tenant}`;
    return { error: msg };
  };
  const cred = await (await import('./mailbox')).mailCredentials(tenant, sql).catch(() => null);
  if (!cred) return fail('회사 메일 계정이 연결돼 있지 않습니다 — [설정 → 메일]에서 먼저 연결하세요');
  // 회사 메일 계정을 바꾸면 자동으로 새 메일함을 읽지 않는다 — 끄고 위치를 지운 뒤 관리자가 확인하고 다시 켜게(GPT P1-6)
  const preset0 = IMAP_PRESETS[cred.provider];
  if (st.account_key && st.account_key !== accountKey(cred.provider, st.imap_host || preset0?.host || '', cred.username)) {
    const msg = '회사 메일 계정이 바뀌어 자동 가져오기를 껐습니다 — 새 메일함이 맞는지 확인한 뒤 다시 켜세요';
    await alertOnce(msg);
    await sql`update mail_inquiry_import set enabled = false, uid_validity = null, last_uid = null, fail_uid = null, fail_count = 0,
      last_checked_at = now(), last_error = ${msg}, updated_at = now() where tenant = ${tenant}`;
    return { error: msg };
  }
  const preset = IMAP_PRESETS[cred.provider];
  const host = st.imap_host || preset?.host;
  const port = st.imap_port || preset?.port || 993;
  if (!host) return fail(`${cred.providerLabel}의 받은 메일(IMAP) 주소를 알 수 없습니다`);

  const { ImapFlow } = await import('imapflow');
  const client = new ImapFlow({ host, port, secure: st.imap_secure, auth: { user: cred.username, pass: cred.password }, logger: false,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 40_000, disableAutoIdle: true, tls: { servername: host } });
  client.on('error', () => { /* 아래 catch 에서 처리 */ });
  let uv: string; let uids: number[]; let uidNext = 0; let raws: Raw[] = []; let fresh = false;
  try {
    await client.connect();
    const mb = await client.mailboxOpen('INBOX', { readOnly: true }); // 읽음 표시·삭제 안 함
    uv = String(mb.uidValidity); uidNext = Number(mb.uidNext ?? 0);
    fresh = !st.uid_validity || st.uid_validity !== uv;
    const last = fresh ? 0 : Number(st.last_uid ?? 0);
    const found = fresh ? await client.search({ since: new Date(Date.now() - LOOKBACK_DAYS * 864e5) }, { uid: true })
      : await client.search({ uid: `${last + 1}:*` }, { uid: true });
    uids = (found || []).map(Number).filter((u) => u > last).sort((a, b) => a - b).slice(0, MAX_PER_RUN);
    if (uids.length) raws = (await client.fetchAll(uids.join(','), { uid: true, source: { maxLength: MAX_SOURCE }, internalDate: true, size: true }, { uid: true }))
      .filter((x) => x.source).map((x) => ({ uid: Number(x.uid), source: x.source as Buffer, internalDate: x.internalDate as Date | null, size: x.size ?? null }));
  } catch (e) {
    const err = e as Error & { authenticationFailed?: boolean; responseText?: string };
    const msg = err.authenticationFailed ? '메일함 로그인 실패 — 네이버 메일 [환경설정 → POP3/IMAP 설정]에서 IMAP 사용을 켰는지, 앱 비밀번호가 바뀌지 않았는지 확인하세요'
      : `메일함 접속 실패 — ${String(err.responseText || err.message || e).slice(0, 200)}`;
    await client.logout().catch(() => client.close());
    return fail(msg);
  }
  await client.logout().catch(() => client.close());

  const byUid = new Map(raws.map((r) => [r.uid, r]));
  let done = uids.length ? uids[0] - 1 : fresh ? Math.max(0, uidNext - 1) : Number(st.last_uid ?? 0);
  let created = 0; let processed = 0; let unsure = 0; let stop: string | null = null;
  let failUid = fresh ? null : st.fail_uid ? Number(st.fail_uid) : null; let failCount = fresh ? 0 : st.fail_count;
  for (const uid of uids) {
    if (Date.now() - t0 > BUDGET_MS) break;
    const giveUp = failUid === uid && failCount >= 2;
    const raw = byUid.get(uid);
    let r: One;
    if (!raw) r = giveUp ? { ok: 'recorded' } : { stop: '메일 본문을 가져오지 못했습니다' }; // 본문이 안 오면 넘기지 않고 다음에 다시(3번째엔 넘김 — 지워진 메일)
    else {
      try { r = await processOne({ sql, tenant, uv, giveUp, deadline: t0 + HARD_MS }, raw); }
      catch (e) { await logError('mailInquiry:one', e, { uid }); r = { stop: `메일 처리 중 오류 — ${(e as Error).message}`.slice(0, 300) }; }
    }
    if ('stop' in r) {
      if (!r.service) { if (failUid === uid) failCount++; else { failUid = uid; failCount = 1; } }
      stop = r.stop; break;
    }
    processed++;
    if (r.ok === 'created') created++;
    if (r.ok === 'unsure') unsure++;
    if (failUid === uid) { failUid = null; failCount = 0; }
    done = uid;
  }
  if (stop) await alertOnce(stop);
  await sql`update mail_inquiry_import set uid_validity = ${uv}, last_uid = ${done}, fail_uid = ${failUid}, fail_count = ${failCount},
    last_checked_at = now(), last_ok_at = case when ${!stop} then now() else last_ok_at end, last_error = ${stop},
    imported_count = imported_count + ${created}, updated_at = now() where tenant = ${tenant}`;
  if (unsure) { // 확인 필요 메일은 업무를 만들지 않으니 관리 화면을 보는 사람(다짐 슈퍼관리자)에게 알림
    const ids = (await sql<{ id: string }[]>`select id from users where tenant = ${INQUIRY_TENANT} and platform_admin and status = 'active' and not is_demo`).map((x) => x.id);
    if (ids.length) await (await import('./notifications')).notify(sql, { userIds: ids, type: 'usage_alert', title: `회사 메일함에 문의인지 확인할 메일 ${unsure}통`,
      body: 'AI 가 문의인지 확실히 가리지 못해 업무로 만들지 않았습니다. 메일함에서 확인하고 문의면 [전화·메일 문의 등록]으로 넣어 주세요.', link: '/platform?tab=support',
      dedupeKey: `mail_inquiry_unsure:${uv}:${done}` }).catch(() => {});
  }
  return { checked: uids.length, processed, created, unsure, ...(stop ? { stop } : {}) };
}

/** 정기 실행 단계: 켜져 있으면 서울 지역 주소를 부른다. 운영(Vercel)에서 그 주소를 못 부르면 여기(싱가포르)서 접속하지 않는다 — 네이버 해외 로그인 차단·보안 경고 방지 */
export async function mailInquiryTick() {
  const [st] = await db()<{ enabled: boolean }[]>`select enabled from mail_inquiry_import where tenant = ${INQUIRY_TENANT}`;
  if (!st?.enabled) return { off: true };
  if (process.env.VERCEL) {
    if (!process.env.CRON_SECRET) return { error: 'CRON_SECRET 없음' };
    const { appUrl } = await import('./mail');
    const r = await fetch(`${appUrl()}/api/mail/inquiry-import`, { method: 'POST', headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, signal: AbortSignal.timeout(58_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`서울 지역 메일 문의 가져오기 실패 ${r.status} ${String(j?.error ?? '').slice(0, 200)}`);
    return { via: 'icn1', ...j };
  }
  return runMailInquiryImport();
}

// ---------------- 관리 화면 ----------------
export async function mailImportStatus(u: SessionUser) {
  assertInquiryAdmin(u);
  const sql = db();
  const [st, acct, recent, week, pending] = await Promise.all([
    loadState(sql, INQUIRY_TENANT),
    sql<{ provider: string; from_email: string }[]>`select provider, from_email from mail_accounts where tenant = ${INQUIRY_TENANT}`,
    sql`select m.created_at, m.received_at, m.decision, m.reason, m.subject, m.task_id, t.title as task_title from mail_inquiry_messages m left join tasks t on t.id = m.task_id
      where m.tenant = ${INQUIRY_TENANT} order by m.created_at desc, m.uid desc limit 15`,
    sql<{ decision: string; n: number }[]>`select decision, count(*)::int n from mail_inquiry_messages where tenant = ${INQUIRY_TENANT} and created_at > now() - interval '7 days' group by decision`,
    // 확인 필요·AI 판단 못 함은 최근 목록에서 밀려나지 않게 따로(14일, GPT 2차 P1-9)
    sql`select received_at, created_at, decision, reason, subject from mail_inquiry_messages where tenant = ${INQUIRY_TENANT} and decision in ('unsure', 'held')
      and created_at > now() - interval '14 days' order by created_at desc, uid desc limit 50`,
  ]);
  const { MAIL_PRESETS } = await import('./mailbox');
  const { aiEnabled } = await import('./ai/provider');
  const a = acct[0];
  return {
    enabled: !!st?.enabled, enabledAt: st?.enabled_at ?? null, lastCheckedAt: st?.last_checked_at ?? null, lastOkAt: st?.last_ok_at ?? null, lastError: st?.last_error ?? null,
    importedCount: st?.imported_count ?? 0, aiReady: aiEnabled(), lookbackDays: LOOKBACK_DAYS,
    account: a ? { fromEmail: a.from_email, providerLabel: (MAIL_PRESETS as Record<string, { label: string }>)[a.provider]?.label ?? a.provider, supported: !!(IMAP_PRESETS[a.provider] || st?.imap_host) } : null,
    week: Object.fromEntries(week.map((x) => [x.decision, x.n])), recent, pending,
  };
}

export const mailImportInput = z.object({ enabled: z.boolean() });
export async function setMailImport(u: SessionUser, i: z.infer<typeof mailImportInput>) {
  assertInquiryAdmin(u);
  const sql = db();
  if (i.enabled) {
    const [a] = await sql<{ provider: string }[]>`select provider from mail_accounts where tenant = ${INQUIRY_TENANT}`;
    const st = await loadState(sql, INQUIRY_TENANT);
    if (!a) throw badRequest('회사 메일 계정이 연결돼 있지 않습니다 — [설정 → 메일]에서 먼저 연결하세요');
    if (!IMAP_PRESETS[a.provider] && !st?.imap_host) throw badRequest('이 메일 종류는 받은 메일 자동 가져오기를 지원하지 않습니다');
    if (!(await import('./ai/provider')).aiEnabled()) throw badRequest('AI 가 설정돼 있지 않아 문의를 가려낼 수 없습니다');
  }
  // 다시 켤 때는 메일함 위치를 지우고 최근 3일부터 다시 본다(꺼 둔 동안 쌓인 메일을 한꺼번에 판단하지 않게 · 같은 메일은 두 번 등록되지 않음)
  const [acct] = await sql<{ username: string; provider: string }[]>`select username, provider from mail_accounts where tenant = ${INQUIRY_TENANT}`;
  const st0 = await loadState(sql, INQUIRY_TENANT);
  const key = acct ? accountKey(acct.provider, st0?.imap_host || IMAP_PRESETS[acct.provider]?.host || '', acct.username) : null;
  await sql`insert into mail_inquiry_import (tenant, enabled, enabled_at, updated_by, account_key) values (${INQUIRY_TENANT}, ${i.enabled}, ${i.enabled ? new Date() : null}, ${u.id}, ${key})
    on conflict (tenant) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now(),
      account_key = case when excluded.enabled then excluded.account_key else mail_inquiry_import.account_key end,
      enabled_at = case when excluded.enabled and not mail_inquiry_import.enabled then now() else mail_inquiry_import.enabled_at end,
      uid_validity = case when excluded.enabled and not mail_inquiry_import.enabled then null else mail_inquiry_import.uid_validity end,
      last_uid = case when excluded.enabled and not mail_inquiry_import.enabled then null else mail_inquiry_import.last_uid end,
      fail_uid = null, fail_count = 0,
      last_error = case when excluded.enabled then null else mail_inquiry_import.last_error end`;
  await audit(sql, u.id, i.enabled ? 'mail_inquiry_import.enabled' : 'mail_inquiry_import.disabled', 'tenant', INQUIRY_TENANT, {});
  return mailImportStatus(u);
}

/** 관리 화면 [지금 확인] — 정기 실행과 같은 길(서울 지역) */
export async function runMailImportNow(u: SessionUser) {
  assertInquiryAdmin(u);
  const r = await mailInquiryTick().catch((e) => ({ error: (e as Error).message }));
  return { result: r, status: await mailImportStatus(u) };
}
