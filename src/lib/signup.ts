import { INDUSTRY_PRESETS } from './industries';
import { z } from 'zod';
import { db, type Sql } from './db';
import { HttpError, badRequest, notFound } from './errors';
import { hashPassword, newToken, sha256 } from './crypto';
import { audit } from './log';
import { appUrl, mailConfigured, mailDevMode, sendFramedMail } from './mail';
import { ensurePersonalCalendar } from './access';
import { contactPhone, signupApprovalOn } from './signupApproval';

/**
 * V15 공개 가입: 이메일+비밀번호 → 확인 메일 → 로그인. "개인으로 시작"(1인 공간) / "팀(회사)으로 시작".
 * 가입하면 새 회사(tenant)가 생기고 가입한 사람이 그 회사의 대표(owner). 다른 회사 데이터는 서버에서 전부 막힌다.
 * PUBLIC_SIGNUP=1 일 때만 열린다(회사 간 분리 시험 통과 후 운영에서 켬).
 */
export const signupEnabled = () => process.env.PUBLIC_SIGNUP === '1';
export const TERMS_VERSION = '2026-10-21';

export const signupInput = z.object({
  email: z.string().trim().toLowerCase().email('이메일 형식이 아닙니다').max(200),
  password: z.string().min(8, '비밀번호는 8자 이상').max(200),
  name: z.string().trim().min(1, '이름을 입력하세요').max(50),
  mode: z.enum(['personal', 'team']),
  company: z.string().trim().max(60).optional(),
  agree: z.object({ terms: z.literal(true, { errorMap: () => ({ message: '이용약관에 동의해 주세요' }) }), age14: z.literal(true, { errorMap: () => ({ message: '만 14세 이상만 가입할 수 있습니다' }) }), privacy: z.literal(true, { errorMap: () => ({ message: '개인정보 처리방침에 동의해 주세요' }) }), ai: z.literal(true, { errorMap: () => ({ message: 'AI 기능 이용에 동의해 주세요(필수 — 워크인의 핵심 기능입니다)' }) }) /* 대표 11/23 #1087 필수(가입은 웹에서만 — 두 앱 모두 /signup 은 로그인으로) */, marketing: z.boolean().default(false), ads: z.boolean().default(false), alimtalk: z.boolean().default(false) }),
  /** 304차 #871: 결제·약관 안내 카카오 알림톡 받을 휴대폰(선택 — alimtalk 동의할 때만 저장) */
  phone: z.string().trim().max(20).optional(),
  /** 359차 승인제 가입: 연락받을 전화(승인 안내 — 승인제가 켜져 있으면 필수) */
  contact: z.string().trim().max(20).optional(),
  /** 봇 방지: 사람에게 안 보이는 칸(채워져 있으면 봇) · 화면을 연 시각(너무 빨리 제출하면 봇) */
  website: z.string().max(200).optional(),
  openedAt: z.number().optional(),
  /** 대표 12/29 가입 화면 점검: 화면을 연 뒤 걸린 시간(밀리초) — 브라우저가 자기 시계끼리 뺀 값. 기기 시계가 서버보다 빠르면 openedAt 판정이 진짜 신청을 버렸다 */
  elapsedMs: z.number().optional(),
  /** #1176: 회사 메일 도메인 합류 안내를 본 뒤에도 '새 회사로 가입'을 고름 */
  newCompany: z.boolean().optional(),
  /** 유입 경로(첫 방문 UTM) — 마케팅 퍼널 집계용, 개인정보 아님 */
  utm: z.object({ source: z.string().max(80), medium: z.string().max(80), campaign: z.string().max(120), page: z.string().regex(/^[a-z0-9-]{1,40}$/), term: z.string().max(80), landing: z.string().max(500).regex(/^\//) }).partial().optional(), // 311차 #867 page = 처음 들어온 소개 페이지(home·landing slug)
  /** V29 가입 2단계: 인원 규모·업종(선택) */
  size: z.enum(['1', '2-10', '11-30', '31-100', '100+']).optional(),
  industry: z.string().trim().max(40).optional(),
  /** 대표 10/20: 추가 업종(여러 개) */
  industries: z.array(z.string().trim().max(40)).max(5).optional(),
});
export const SIZE_LABEL: Record<string, string> = { '1': '혼자', '2-10': '2~10명', '11-30': '11~30명', '31-100': '31~100명', '100+': '100명 넘게' };

type OwnerSpace = { email: string; name: string; mode: 'personal' | 'team'; company?: string; size?: string; industry?: string; industries?: string[]; utm?: Record<string, string | undefined>;
  agree: Record<string, boolean>; passwordHash: string | null; pending: boolean; ip: string | null; workEmail?: string | null; phone?: string | null;
  /** 359차 승인제 가입: 공개 가입이면 승인 대기로(체험은 승인할 때 시작). 플랫폼 [고객사 추가]는 없음 = 바로 승인 */
  approval?: { contact: string | null; via: import('./signupApproval').SignupVia } };
/** 새 회사(또는 개인 공간) + 대표 계정 + 기본 조직·달력·동의 기록 — 이메일 가입·소셜 가입 공통 */
export async function createOwnerSpace(tx: Sql, i: OwnerSpace) {
  const tenant = `t_${newToken(9).replace(/[^A-Za-z0-9]/g, '').toLowerCase().slice(0, 12)}`;
  const orgName = i.mode === 'personal' ? `${i.name}의 공간` : i.company!;
  const utm = i.utm && Object.values(i.utm).some(Boolean) ? i.utm : null;
  const inds = [...new Set([i.industry, ...(i.industries ?? [])].map((x) => (x ?? '').trim()).filter(Boolean))];
  const info = i.approval ? { company: i.mode === 'team' ? i.company ?? null : null, name: i.name, email: i.email, contact: i.approval.contact, size: i.size ?? null, industry: inds[0] ?? null, industries: inds.slice(1),
    mode: i.mode, utm, via: i.approval.via, at: new Date().toISOString() } : null;
  // 범용화 2단계(G-07): 새 회사의 권한 배지는 한글(그 회사 역할 이름) — 예전엔 첫 화면부터 영어 약어(Ops·Lead)가 붙었다. 이미 있는 회사는 그대로
  // #184(대표 12/04): 새 회사는 '직원은 자기 부서·팀 업무만 봄'이 기본(staff_own_only) — 이미 있는 회사는 칸 기본값(꺼짐)으로 지금 동작 그대로
  await tx`insert into tenants (id, name, kind, role_badge, created_ip, signup_utm, size_band, industry, industries, signup_status, signup_info, staff_own_only) values (${tenant}, ${orgName}, ${i.mode === 'personal' ? 'personal' : 'company'}, 'ko', ${i.ip},
    ${utm ? tx.json(utm as never) : null}, ${i.size ?? null}, ${inds[0] ?? null}, ${inds}, ${info ? 'pending' : 'approved'}, ${info ? tx.json(info as never) : null}, true)`;
  // 17차: 무료 요금제 대신 14일 무료 체험(비즈니스 기능 전부, 카드 없음) · 359차 승인 대기면 체험은 승인할 때 시작(끝나는 날 없음)
  await tx`insert into tenant_subscriptions (tenant, plan_code, status, trial_ends_at, period_end)
    values (${tenant}, 'trial', 'trial', ${info ? null : tx`now() + interval '14 days'`}, ${info ? null : tx`(now() + interval '14 days')::date`})`;
  const [u] = await tx<{ id: string }[]>`insert into users (email, name, role, status, password_hash, tenant, signup_pending, email_verified_at, work_email)
    values (${i.email}, ${i.name}, 'owner', 'active', ${i.passwordHash}, ${tenant}, ${i.pending}, ${i.pending ? null : new Date()}, ${i.workEmail ?? null}) returning id`;
  await tx`update tenants set owner_user_id = ${u.id} where id = ${tenant}`;
  if (i.agree.alimtalk && i.phone) await tx`update users set alimtalk_phone = ${i.phone}, alimtalk_ok = true, alimtalk_ok_at = now() where id = ${u.id}`; // 304차 #871
  const [o] = await tx<{ id: string }[]>`insert into org_units (type, name, sort, tenant) values ('hq', ${orgName}, 0, ${tenant}) returning id`;
  await tx`insert into memberships (user_id, org_unit_id) values (${u.id}, ${o.id})`;
  await tx`insert into calendars (type, org_unit_id, name, color, tenant) values ('org_unit', ${o.id}, ${orgName + ' 일정'}, '#475569', ${tenant})`;
  if (i.mode === 'team') await tx`insert into calendars (type, name, color, tenant) values ('company', ${i.company + ' 공용'}, '#0F766E', ${tenant})`;
  // 상용화: AI 비서는 빈 상태에서 이 회사 기준으로 — 회사 정보(상호) 1건 + 업종별 시작 템플릿(다른 회사 데이터는 복사하지 않음)
  if (i.mode === 'team') await tx`insert into company_profiles (tenant, key, name, is_default, updated_by) values (${tenant}, 'main', ${i.company!}, true, ${u.id}) on conflict do nothing`;
  // 406차 범용화 G-35: 시작 템플릿은 주 업종 + 추가 업종 모두(예전엔 주 업종 것만) — 같은 이름은 한 번만
  const starterSeen = new Set<string>();
  const starters = inds.flatMap((x) => INDUSTRY_PRESETS[x]?.starters ?? []).filter((s) => !starterSeen.has(s.name) && !!starterSeen.add(s.name));
  for (const s of starters) {
    await tx`insert into templates (name, description, payload, org_unit_id, created_by, personal, tenant)
      values (${s.name}, ${s.description}, ${tx.json({ title: s.name, checklist: s.checklist, ...(s.dueInDays !== undefined ? { dueInDays: s.dueInDays } : {}) } as never)}, null, ${u.id}, false, ${tenant})`;
  }
  // 점검 1단계: 공통 기본 템플릿 + 고른 업종의 점검 템플릿(없는 업종은 공통만) — 다른 회사 자료는 복사하지 않음
  { const C = await import('./check/install'); const T = await import('./check/templates'); await C.installCheckTemplates(tx, tenant, T.templatesForIndustries(inds), u.id); }
  await ensurePersonalCalendar(u.id, i.name, tx);
  for (const [kind, agreed] of Object.entries(i.agree)) await tx`insert into consents (user_id, kind, version, agreed) values (${u.id}, ${kind}, ${TERMS_VERSION}, ${agreed})`;
  if (i.agree.ai) await (await import('./ai/consent')).recordAiAgree(tx as never, u.id, 'signup', i.ip); // #1086: 가입 목록의 [선택] AI 줄 = AI 동의(지금 판) — 로그인 뒤 창이 다시 뜨지 않음
  await audit(tx, u.id, 'auth.signup', 'user', u.id, { mode: i.mode, tenant, social: !i.passwordHash }, i.ip);
  return u.id;
}

const LIMIT = { ipPerHour: Number(process.env.SIGNUP_IP_PER_HOUR ?? 10), ipSignupsPerDay: Number(process.env.SIGNUP_IP_PER_DAY ?? 3), totalPerDay: Number(process.env.SIGNUP_TOTAL_PER_DAY ?? 300) };
const GENERIC_OPEN = '확인 메일을 보냈습니다. 메일의 링크를 누르면 가입이 끝납니다(24시간 유효).';
// 360차(대표 #974 '이미 신청했는데 조건 붙은 말처럼 보임'): 접수가 먼저, 메일 확인은 승인 뒤 바로 로그인하기 위한 것(승인 메일에서도 확인됨)
const GENERIC_APPROVAL = '체험 신청을 받았습니다. 24시간 안에 연락드립니다. 보낸 메일의 [메일 주소 확인]을 눌러 두시면 승인 뒤 바로 로그인할 수 있어요.';
const genericMsg = () => (signupApprovalOn() ? GENERIC_APPROVAL : GENERIC_OPEN);

async function attempt(sql: Sql, ip: string | null, email: string, ok: boolean, reason: string | null) {
  await sql`insert into signup_attempts (ip, email, ok, reason) values (${ip}, ${email}, ${ok}, ${reason})`;
}

/** 메일 확인 링크(한 번 쓰면 끝). 359차 승인제: 승인 환영 메일의 [시작하기]도 이 링크(7일) — 신청 때 확인을 안 눌렀어도 승인 메일로 확인·로그인 */
export async function verificationLink(sql: Sql, userId: string, hours = 24) {
  const token = newToken();
  await sql`insert into email_verifications (token_hash, user_id, expires_at) values (${sha256(token)}, ${userId}, now() + make_interval(hours => ${hours}))`;
  return { token, url: `${appUrl()}/verify/${token}` };
}
async function issueVerification(sql: Sql, userId: string, email: string) {
  const approval = signupApprovalOn();
  const { token, url: link } = await verificationLink(sql, userId, approval ? 24 * 7 : 24);
  // 대표 11/19: 글자뿐인 메일은 네이버 메일 앱에서 주소가 안 눌림 → 틀(로고·제목·본문·[이메일 확인] 단추 + 주소 글자)로. 글자 판에도 주소가 그대로 들어간다
  const button = { label: '이메일 확인', url: link };
  const r = approval
    ? await sendFramedMail(email, '체험 신청을 받았습니다', ['워크인 14일 무료 체험 신청을 받았습니다. 24시간 안에 연락드립니다.', '승인되면 메일로 알려 드리고, 그때부터 14일 체험이 시작됩니다.', '',
      '아래 [이메일 확인]을 눌러 메일 주소를 확인해 두시면 승인 뒤 바로 로그인할 수 있어요(7일 유효 — 승인 메일에서도 확인할 수 있습니다).', '', '본인이 신청하지 않았다면 이 메일을 무시하세요.'], button, '[워크인] 체험 신청을 받았습니다 — 이메일 확인')
    : await sendFramedMail(email, '이메일 확인', ['워크인 가입을 마치려면 아래 [이메일 확인]을 눌러 주세요(24시간 유효).', '', '본인이 가입하지 않았다면 이 메일을 무시하세요.'], button);
  return r === 'dev' ? `/verify/${token}` : undefined;
}

export async function signup(i: z.infer<typeof signupInput>, ip: string | null) {
  if (!signupEnabled()) throw notFound();
  if (!mailConfigured() && !mailDevMode()) throw new HttpError(503, 'mail_not_configured', '지금은 가입을 받을 수 없습니다(메일 발송 준비 중). 잠시 후 다시 시도해 주세요.');
  const sql = db();
  // 봇: 조용히 성공처럼 응답(아무것도 만들지 않음)
  // 대표 12/29 가입 화면 점검: 걸린 시간(elapsedMs)이 오면 그것으로만 판정 — 없으면(예전 화면이 남아 있는 브라우저) 예전처럼 서버 시각 − openedAt
  const tooFast = typeof i.elapsedMs === 'number' ? i.elapsedMs < 2500 : !!i.openedAt && Date.now() - i.openedAt < 2500;
  if (i.website || tooFast) { await attempt(sql, ip, i.email, false, 'bot'); return { ok: true, message: genericMsg() }; }
  // #1176: 회사 초대 링크 합류 신청(reason 'join')은 따로 셈 — 같은 사무실에서 여럿이 신청해도 새 회사 가입 제한에 섞이지 않게
  const [{ h }] = await sql<{ h: number }[]>`select count(*)::int h from signup_attempts where ip is not distinct from ${ip} and created_at > now() - interval '1 hour' and reason is distinct from 'join'`;
  const [{ d }] = await sql<{ d: number }[]>`select count(*)::int d from signup_attempts where ip is not distinct from ${ip} and ok and created_at > now() - interval '1 day' and reason is distinct from 'join'`;
  const [{ t }] = await sql<{ t: number }[]>`select count(*)::int t from signup_attempts where ok and created_at > now() - interval '1 day' and reason is distinct from 'join'`;
  if (h >= LIMIT.ipPerHour || d >= LIMIT.ipSignupsPerDay || t >= LIMIT.totalPerDay) {
    await attempt(sql, ip, i.email, false, 'rate');
    throw new HttpError(429, 'too_many', '가입 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (i.mode === 'team' && !i.company) throw badRequest('회사(팀) 이름을 입력하세요');
  // #1176 회사 메일 도메인 합류: 그 도메인을 등록한 회사가 있으면 새 회사 대신 합류 신청을 권함(고르면 '새 회사로 가입'도 됨)
  if (!i.newCompany) { const dc = await (await import('./joinLinks')).domainCompany(i.email); if (dc) throw new HttpError(409, 'domain_join', `이 메일 도메인은 '${dc.name}' 회사가 워크인을 쓰고 있습니다 — 그 회사에 합류 신청을 보내거나 새 회사로 가입할 수 있습니다`, { company: dc.name }); }
  const approval = signupApprovalOn();
  const contact = contactPhone(i.contact); // 359차 승인제 가입: 승인 안내 연락처
  if (approval && !contact) throw badRequest('연락받을 전화번호를 적어 주세요 — 24시간 안에 연락드립니다');
  const [ex] = await sql<{ id: string; signup_pending: boolean }[]>`select id, signup_pending from users where lower(email) = ${i.email}`;
  if (ex) {
    // 이미 있는 이메일: 가입 대기 중이면 확인 메일만 다시, 아니면 같은 안내(가입 여부를 드러내지 않음)
    await attempt(sql, ip, i.email, false, 'exists');
    const devLink = ex.signup_pending ? await issueVerification(sql, ex.id, i.email) : undefined;
    return { ok: true, message: genericMsg(), ...(devLink ? { devLink } : {}) };
  }
  const hash = await hashPassword(i.password);
  const phone = i.agree.alimtalk ? await alimtalkPhone(i.phone) : null; // 304차 #871
  const userId = await sql.begin((tx) => createOwnerSpace(tx, { email: i.email, name: i.name, mode: i.mode, company: i.company, size: i.size, industry: i.industry, industries: i.industries, utm: i.utm, agree: i.agree, phone, passwordHash: hash, pending: true, ip, ...(approval ? { approval: { contact, via: 'email' as const } } : {}) }));
  await attempt(sql, ip, i.email, true, null);
  if (i.agree.marketing) await (await import('./marketingConsent')).noticeResult(userId, true).catch(() => false); // 360차(대표 #976) 정보통신망법 50조 ⑦: 광고성 정보 수신 동의 처리 결과 알림(바로)
  const { recordStep } = await import('./funnel');
  const [{ tenant }] = await sql<{ tenant: string }[]>`select tenant from users where id = ${userId}`;
  await recordStep('submitted', { tenant }, sql);
  const devLink = await issueVerification(sql, userId, i.email);
  // 360차(대표 #974): [체험 신청]을 누른 순간 접수 — 슈퍼관리자 알림·메일도 바로(메일 확인을 기다리지 않음, 회사당 한 번)
  if (approval) await (await import('./signupApproval')).notifyNewSignup(tenant).catch(async (e) => { await (await import('./log')).logError('signup_notify', e).catch(() => {}); });
  return { ok: true, message: genericMsg(), approval, ...(devLink ? { devLink } : {}) };
}

/** 확인 링크 → 가입 완료. 로그인 세션은 호출한 라우트에서 만든다 */
export async function verifyEmail(token: string) {
  const sql = db();
  return sql.begin(async (tx) => {
    const [v] = await tx<{ user_id: string; expires_at: Date; used_at: Date | null }[]>`select user_id, expires_at, used_at from email_verifications where token_hash = ${sha256(token)} for update`;
    if (!v || v.used_at || v.expires_at < new Date()) throw badRequest('링크가 만료되었거나 이미 사용되었습니다. 로그인 화면에서 확인 메일을 다시 받으세요.');
    await tx`update email_verifications set used_at = now() where token_hash = ${sha256(token)}`;
    const [u] = await tx<{ id: string; status: string }[]>`update users set signup_pending = false, email_verified_at = now() where id = ${v.user_id} returning id, status`;
    if (!u || u.status !== 'active') throw badRequest('사용할 수 없는 계정입니다');
    await audit(tx, u.id, 'auth.email_verified', 'user', u.id, {}, null);
    const [own] = await tx<{ id: string }[]>`select id from tenants where owner_user_id = ${u.id}`;
    if (own) await (await import('./funnel')).recordStep('verified', { tenant: own.id }, tx as unknown as Sql);
    return { id: u.id, tenant: own?.id ?? null };
  }).then(async ({ id, tenant }) => {
    // 359차 승인제 가입: 메일 확인이 끝난 신청 = 슈퍼관리자에게 알림(한 번) · 가입 완료 알림톡은 승인할 때(체험 종료일이 생긴 뒤)
    const gate = tenant ? await (await import('./signupApproval')).signupGate(tenant) : null;
    if (gate?.status === 'pending') await (await import('./signupApproval')).notifyNewSignup(tenant!).catch(async (e) => { await (await import('./log')).logError('signup_notify', e).catch(() => {}); });
    else await (await import('./alimtalk')).alimtalkSignup(id); // 304차 #871: 가입(약관 동의) 완료 알림톡 — 동의한 본인만
    return id;
  });
}
/** 304차 #871: 알림톡 동의했으면 휴대폰이 맞아야 함(국내 휴대폰) */
export async function alimtalkPhone(raw: string | undefined) {
  const p = (await import('./alimtalk')).normalizePhone(raw);
  if (!p) throw badRequest('알림톡을 받을 휴대폰 번호를 확인해 주세요 (예: 010-1234-5678)');
  return p;
}

/** 확인 메일 다시 받기 (가입 대기 중인 계정만, 응답은 항상 같음) */
export async function resendVerification(email: string, ip: string | null) {
  if (!signupEnabled()) throw notFound();
  const sql = db();
  const [{ h }] = await sql<{ h: number }[]>`select count(*)::int h from signup_attempts where ip is not distinct from ${ip} and created_at > now() - interval '1 hour'`;
  if (h >= LIMIT.ipPerHour) throw new HttpError(429, 'too_many', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.');
  await attempt(sql, ip, email, false, 'resend');
  const [u] = await sql<{ id: string }[]>`select id from users where lower(email) = ${email} and signup_pending and status = 'active'`;
  const devLink = u ? await issueVerification(sql, u.id, email) : undefined;
  return { ok: true, message: genericMsg(), ...(devLink ? { devLink } : {}) };
}
