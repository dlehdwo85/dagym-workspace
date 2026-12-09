import { z } from 'zod';
import { db, type Sql } from './db';
import { badRequest, conflict, forbidden, HttpError, notFound } from './errors';
import { audit } from './log';
import { isAdmin, ensurePersonalCalendar } from './access';
import { encrypt, decrypt, hashPassword, hmac, newToken, sha256 } from './crypto';
import { tenantOf, type SessionUser } from './types';
import { zUuid } from './api';
import { nameKey, sameNameUsers } from './sameName';

/**
 * #1176(대표 11/26 "요금제를 구매한 회사가 직원을 초대할지, 직원이 가입하게 할지"): 셋을 함께 — DB 288
 *  ① 관리자 이메일 초대(그대로 — admin.ts inviteUser)
 *  ② 회사 초대 링크: 관리자가 링크 하나를 만들어 단체방 등에 공유 → 직원이 링크로 가입 신청(이메일·소셜) → '승인 대기' → 관리자가 승인(부서·팀·역할 고름)하면 들어옴
 *     링크는 만료일·사용 횟수 상한·끄기·다시 만들기. 승인으로 인원이 요금 구간을 넘으면 승인 창에 '다음 구간 금액'(결제 연동 A4 규칙 그대로)
 *  ③ 회사 메일 도메인 합류(선택): 자체 도메인을 쓰는 회사만(관리자 본인 메일 도메인 · 공용 메일 도메인은 막음) — 그 도메인으로 가입하면 새 회사 대신 합류 신청. 관리자 승인은 유지
 *  하지 않음: 승인 없는 자유 가입(인원·보안 통제 불가). 앱 심사(iOS 3.1.1): 앱 안에서는 '초대 링크로 합류'만 — 회사 만들기·결제는 보이지 않음(가입 화면은 웹)
 */
export const PUBLIC_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'naver.com', 'daum.net', 'hanmail.net', 'kakao.com', 'nate.com', 'empas.com', 'hanmir.com', 'korea.com', 'dreamwiz.com', 'paran.com', 'chol.com', 'lycos.co.kr',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.co.kr', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'aol.com', 'gmx.com', 'zoho.com', 'yandex.com', 'mail.com']);
export const domainOf = (email: string) => email.trim().toLowerCase().split('@')[1] ?? '';

const appUrl = async () => (await import('./mail')).appUrl();
const linkUrl = async (token: string) => `${await appUrl()}/join/${token}`;

function requireJoinAdmin(u: SessionUser) {
  if (!isAdmin(u) || u.isDemo) throw forbidden('회사 대표·관리자만 쓸 수 있습니다');
  if (u.support) throw forbidden('지원(대신 보기) 중에는 바꿀 수 없습니다');
}

// ---------------- 관리자: 링크·신청·도메인 ----------------
export async function joinAdminView(u: SessionUser) {
  requireJoinAdmin(u);
  const sql = db(); const t = tenantOf(u);
  const [link] = await sql<{ id: string; token_enc: string | null; expires_at: Date | null; max_uses: number | null; uses: number; created_at: Date }[]>`
    select id, token_enc, expires_at, max_uses, uses, created_at from join_links where tenant = ${t} and disabled_at is null order by created_at desc limit 1`;
  const requests = await sql<{ id: string; email: string; name: string; via: string; verified: boolean; status: string; created_at: Date; decided_at: Date | null; by: string | null; reject_reason: string | null; same_name: number; not_me: boolean; dup_suspect: boolean }[]>`
    select r.id, r.email, r.name, r.via, (r.email_verified_at is not null) as verified, r.status, r.created_at, r.decided_at, d.name as by, r.reject_reason, r.not_me,
      -- #214 중복 신청으로 보임: 메일 확인 전 대기 신청인데, 같은 이름의 계정이 최근(신청 14일 전부터)에 만들어졌거나 같은 이름의 다른 신청이 있음
      --   (실제 사례: 카카오로 신청·승인된 직후 같은 사람이 이메일(오타)로 또 신청) — 신청자가 '다른 사람입니다'를 골랐으면 빼고 그 표시만
      (r.status = 'pending' and r.email_verified_at is null and not r.not_me and (
        exists (select 1 from users x where x.tenant = r.tenant and regexp_replace(lower(x.name), '\\s+', '', 'g') = regexp_replace(lower(r.name), '\\s+', '', 'g')
          and not coalesce(x.is_demo, false) and x.deleted_at is null and lower(x.email) <> lower(r.email) and x.created_at > r.created_at - interval '14 days')
        or exists (select 1 from join_requests y where y.tenant = r.tenant and y.id <> r.id and y.status in ('pending', 'approved') and lower(y.email) <> lower(r.email)
          and regexp_replace(lower(y.name), '\\s+', '', 'g') = regexp_replace(lower(r.name), '\\s+', '', 'g') and y.created_at > r.created_at - interval '14 days'))) as dup_suspect,
      -- #211 ③-1 같은 이름 계정 수(승인 대기만) — sameName.ts 와 같은 비교
      case when r.status = 'pending' then (select count(*)::int from users x where x.tenant = r.tenant and regexp_replace(lower(x.name), '\\s+', '', 'g') = regexp_replace(lower(r.name), '\\s+', '', 'g')
        and not coalesce(x.is_demo, false) and x.deleted_at is null and lower(x.email) <> lower(r.email)) else 0 end as same_name
    from join_requests r left join users d on d.id = r.decided_by
    where r.tenant = ${t} and (r.status = 'pending' or r.decided_at > now() - interval '30 days') order by (r.status = 'pending') desc, r.created_at desc limit 50`;
  const [tn] = await sql<{ join_domain: string | null }[]>`select join_domain from tenants where id = ${t}`;
  const myDomain = domainOf(u.email);
  let url: string | null = null;
  if (link?.token_enc) { try { url = await linkUrl(decrypt(link.token_enc)); } catch { url = null; } }
  const live = !!link && (!link.expires_at || link.expires_at > new Date()) && (link.max_uses == null || link.uses < link.max_uses);
  return {
    link: link ? { id: link.id, url, expiresAt: link.expires_at, maxUses: link.max_uses, uses: link.uses, createdAt: link.created_at, live } : null,
    requests,
    domain: { value: tn?.join_domain ?? null, mine: myDomain, canSet: !!myDomain && !PUBLIC_DOMAINS.has(myDomain), publicBlocked: PUBLIC_DOMAINS.has(myDomain) },
  };
}

export const linkInput = z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]).nullable().default(30), maxUses: z.number().int().min(1).max(1000).nullable().default(null) });
/** 새 링크(다시 만들기 = 예전 링크는 바로 끔) */
export async function createJoinLink(u: SessionUser, i: z.infer<typeof linkInput>, ip: string | null) {
  requireJoinAdmin(u);
  const sql = db(); const t = tenantOf(u);
  const token = newToken(18);
  const id = await sql.begin(async (tx) => {
    await tx`update join_links set disabled_at = now() where tenant = ${t} and disabled_at is null`;
    const [r] = await tx<{ id: string }[]>`insert into join_links (tenant, token_hash, token_enc, created_by, expires_at, max_uses)
      values (${t}, ${sha256(token)}, ${encrypt(token)}, ${u.id}, ${i.days ? tx`now() + make_interval(days => ${i.days})` : null}, ${i.maxUses}) returning id`;
    await audit(tx as unknown as Sql, u.id, 'join.link_create', 'join_link', r.id, { days: i.days, maxUses: i.maxUses }, ip);
    return r.id;
  });
  return { id, url: await linkUrl(token) };
}
export async function disableJoinLink(u: SessionUser, ip: string | null) {
  requireJoinAdmin(u);
  const sql = db();
  const r = await sql<{ id: string }[]>`update join_links set disabled_at = now() where tenant = ${tenantOf(u)} and disabled_at is null returning id`;
  for (const x of r) await audit(sql, u.id, 'join.link_disable', 'join_link', x.id, {}, ip);
  return { ok: true, disabled: r.length };
}

async function openRequest(sql: Sql, u: SessionUser, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const [r] = await sql<{ id: string; tenant: string; email: string; name: string; via: string; password_hash: string | null; provider: string | null; subject: string | null; secret: string | null;
    email_verified_at: Date | null; agree: Record<string, boolean> | null; status: string }[]>`select * from join_requests where id = ${id}`;
  if (!r || r.tenant !== tenantOf(u)) throw notFound();
  if (r.status !== 'pending') throw badRequest('이미 처리한 신청입니다');
  return r;
}
/** 승인 창: 승인하면 인원이 요금 구간을 넘는지(넘으면 다음 구간 금액) — A4 규칙(tenantBand) 그대로 */
export async function approvePreview(u: SessionUser, id: string) {
  requireJoinAdmin(u);
  const sql = db(); const r = await openRequest(sql, u, id);
  const { effectiveLimits } = await import('./plans');
  const { tenantBand, activePeople } = await import('./bands');
  const { limits } = await effectiveLimits(r.tenant, sql);
  const people = await activePeople(r.tenant, sql);
  const now = await tenantBand(r.tenant, limits, sql, people);
  const after = await tenantBand(r.tenant, limits, sql, people + 1);
  const seatLimit = limits.users ?? null;
  const sameName = await sameNameUsers(sql, r.tenant, r.name, r.email); // #211 ③-1
  return { people, now, after, bandChanges: !!now && !!after && (now.label !== after.label || now.krw !== after.krw), seatFull: seatLimit != null && people >= seatLimit, seatLimit, verified: !!r.email_verified_at, sameName };
}

export const approveInput = z.object({
  role: z.enum(['admin', 'dept_lead', 'site_manager', 'staff']).default('staff'),
  orgUnitIds: z.array(zUuid).max(20).default([]), teamIds: z.array(zUuid).max(10).default([]), primaryTeamId: zUuid.nullable().optional(),
  // 대표 11/29: 직책은 승인할 때 대표가 정함(관리 › 사용자 수정의 직책·직책 약칭과 같은 값) — 비우면 지금처럼 없음
  title: z.string().trim().max(50).optional(), titleShort: z.string().trim().max(12).optional(),
  sameNameOk: z.boolean().optional(), // #211 ③-1 같은 이름 계정이 있어도 '다른 사람'이라고 확인하고 승인
});
/** 승인 = 이메일 초대와 같은 길(inviteUser: 요금제 인원·부서·팀·공간 확인)로 계정을 만들고 바로 사용 중으로 — 이메일 신청은 그 비밀번호, 소셜 신청은 그 소셜 계정 연결 */
export async function approveJoin(u: SessionUser, id: string, i: z.infer<typeof approveInput>, ip: string | null) {
  requireJoinAdmin(u);
  const sql = db(); const r = await openRequest(sql, u, id);
  if (!r.email_verified_at) throw badRequest('신청한 분이 아직 메일 확인을 하지 않았습니다 — 메일의 확인 링크를 누른 뒤 승인할 수 있습니다');
  if ((await sql`select 1 from users where lower(email) = ${r.email.toLowerCase()} and status in ('active', 'disabled', 'left')`).length) throw conflict('이미 워크인 계정이 있는 이메일입니다 — 신청을 거절하고 그 계정으로 로그인하게 안내해 주세요');
  if (!i.sameNameOk) {
    const same = await sameNameUsers(sql, r.tenant, r.name, r.email);
    if (same.length) throw conflict(`같은 이름의 계정이 이미 있습니다(${same.map((x) => x.email).join(', ')}) — 같은 사람이면 승인하지 말고 그 계정을 쓰게 하고, 다른 사람이면 '다른 사람입니다'를 확인한 뒤 승인하세요`);
  }
  const { inviteUser } = await import('./admin');
  const inv = await inviteUser(u, { email: r.email, name: r.name, role: i.role, orgUnitIds: i.orgUnitIds, teamIds: i.teamIds, primaryTeamId: i.primaryTeamId ?? null, title: i.title || undefined }, ip, { mail: false });
  await sql.begin(async (tx) => {
    const [ok] = await tx<{ id: string }[]>`update join_requests set status = 'approved', decided_by = ${u.id}, decided_at = now(), user_id = ${inv.userId} where id = ${r.id} and status = 'pending' returning id`;
    if (!ok) throw badRequest('이미 처리한 신청입니다');
    await tx`update users set status = 'active', password_hash = coalesce(${r.password_hash}, password_hash), email_verified_at = coalesce(email_verified_at, now()), title_short = ${i.titleShort || null}, updated_at = now() where id = ${inv.userId}`;
    await tx`update invitations set accepted_at = now() where id = ${inv.invitationId}`;
    if (r.provider && r.subject) await tx`insert into user_identities (provider, subject, user_id, email, secret) values (${r.provider}, ${r.subject}, ${inv.userId}, ${r.email}, ${r.secret}) on conflict (provider, subject) do nothing`;
    const [nu] = await tx<{ name: string }[]>`select name from users where id = ${inv.userId}`;
    await ensurePersonalCalendar(inv.userId, nu.name, tx as unknown as Sql);
    const { TERMS_VERSION } = await import('./signup');
    for (const [kind, agreed] of Object.entries(r.agree ?? {})) if (kind !== 'ai') await tx`insert into consents (user_id, kind, version, agreed) values (${inv.userId}, ${kind}, ${TERMS_VERSION}, ${!!agreed})`;
    if (r.agree?.ai) await (await import('./ai/consent')).recordAiAgree(tx as unknown as Sql, inv.userId, 'invite');
    await audit(tx as unknown as Sql, u.id, 'join.approve', 'user', inv.userId, { request: r.id, via: r.via, role: i.role, ...(i.title ? { title: i.title } : {}) }, ip);
  });
  await mailUser(r.email, r.tenant, true, undefined, await noPasswordLink(sql, inv.userId)).catch(() => {});
  return { ok: true, userId: inv.userId };
}
/**
 * #211 ③-2(데스크톱 12/05 · 대표 확정): [이 계정에 이메일 바꿔 넣기] — 이미 있는 같은 이름 계정이 같은 사람일 때(예: 예전 메일로 잘못 초대),
 * 새 계정을 만들지 않고 그 계정의 로그인 이메일을 신청 이메일로 바꾼다. 업무·소속·권한은 그대로, 비밀번호는 신청할 때 정한 것(소셜 신청이면 그 소셜 연결).
 * 막는 것: 메일 확인 전 · 다른 회사·지운·심사용 계정 · 대표·관리자 계정(관리자 탈취 방지) · 퇴사·사용 중지 계정(먼저 [복직]·사용 중으로) · 이름이 다른 계정 · 신청 이메일을 다른 계정이 이미 씀.
 * 바꾼 계정은 로그인돼 있던 기기에서 모두 로그아웃되고, 예전 초대 링크는 못 쓴다. 감사 기록 join.merge(예전·새 이메일).
 */
export const mergeInput = z.object({ userId: zUuid });
export async function mergeJoin(u: SessionUser, id: string, i: z.infer<typeof mergeInput>, ip: string | null) {
  requireJoinAdmin(u);
  const sql = db(); const r = await openRequest(sql, u, id);
  if (!r.email_verified_at) throw badRequest('신청한 분이 아직 메일 확인을 하지 않았습니다 — 메일의 확인 링크를 누른 뒤 할 수 있습니다');
  const [t] = await sql<{ id: string; tenant: string; name: string; email: string; status: string; role: string; is_demo: boolean; deleted_at: Date | null }[]>`
    select id, tenant, name, email, status, role, coalesce(is_demo, false) as is_demo, deleted_at from users where id = ${i.userId}`;
  if (!t || t.tenant !== r.tenant || t.deleted_at || t.is_demo) throw notFound('계정이 없습니다');
  if (t.role === 'owner' || t.role === 'admin') throw forbidden('대표·관리자 계정의 이메일은 여기서 바꿀 수 없습니다 — 본인이 내 정보에서 바꾸게 하세요');
  if (t.status === 'left') throw badRequest('퇴사 처리된 계정입니다 — 먼저 사용자 목록에서 [복직]한 뒤 바꿔 넣으세요');
  if (t.status !== 'active' && t.status !== 'invited') throw badRequest('사용 중지된 계정입니다 — 먼저 사용자 편집에서 사용 중으로 바꾸세요');
  const { nameKey } = await import('./sameName');
  if (nameKey(t.name) !== nameKey(r.name)) throw badRequest('이름이 같은 계정에만 바꿔 넣을 수 있습니다');
  const newEmail = r.email.trim().toLowerCase();
  if ((await sql`select 1 from users where lower(email) = ${newEmail} and id <> ${t.id}`).length) throw conflict('이미 다른 계정이 쓰는 이메일입니다 — 신청을 거절하고 그 계정으로 로그인하게 안내해 주세요');
  await sql.begin(async (tx) => {
    const [ok] = await tx<{ id: string }[]>`update join_requests set status = 'approved', decided_by = ${u.id}, decided_at = now(), user_id = ${t.id}, password_hash = null, secret = null where id = ${r.id} and status = 'pending' returning id`;
    if (!ok) throw badRequest('이미 처리한 신청입니다');
    await tx`update users set email = ${newEmail}, email_verified_at = now(), password_hash = coalesce(${r.password_hash}, password_hash),
      status = 'active', updated_at = now() where id = ${t.id}`;
    await tx`update sessions set revoked_at = now() where user_id = ${t.id} and revoked_at is null`;
    await tx`update invitations set revoked_at = now() where user_id = ${t.id} and accepted_at is null and revoked_at is null`;
    if (r.provider && r.subject) await tx`insert into user_identities (provider, subject, user_id, email, secret) values (${r.provider}, ${r.subject}, ${t.id}, ${newEmail}, ${r.secret}) on conflict (provider, subject) do nothing`;
    if (t.status === 'invited') { // 초대만 받고 들어온 적 없는 계정: 신청 때 받은 동의를 남김(승인과 같게)
      await ensurePersonalCalendar(t.id, t.name, tx as unknown as Sql);
      const { TERMS_VERSION } = await import('./signup');
      for (const [kind, agreed] of Object.entries(r.agree ?? {})) if (kind !== 'ai') await tx`insert into consents (user_id, kind, version, agreed) values (${t.id}, ${kind}, ${TERMS_VERSION}, ${!!agreed})`;
      if (r.agree?.ai) await (await import('./ai/consent')).recordAiAgree(tx as unknown as Sql, t.id, 'invite');
    }
    await audit(tx as unknown as Sql, u.id, 'join.merge', 'user', t.id, { request: r.id, via: r.via, oldEmail: t.email, newEmail, wasStatus: t.status }, ip);
  });
  await mailUser(newEmail, r.tenant, true, undefined, await noPasswordLink(sql, t.id)).catch(() => {});
  return { ok: true, userId: t.id };
}
export const rejectInput = z.object({ reason: z.string().trim().max(200).optional() });
export async function rejectJoin(u: SessionUser, id: string, i: z.infer<typeof rejectInput>, ip: string | null) {
  requireJoinAdmin(u);
  const sql = db(); const r = await openRequest(sql, u, id);
  await sql`update join_requests set status = 'rejected', decided_by = ${u.id}, decided_at = now(), reject_reason = ${i.reason ?? null}, password_hash = null, secret = null where id = ${r.id}`;
  await audit(sql, u.id, 'join.reject', 'join_request', r.id, { via: r.via }, ip);
  if (r.email_verified_at) await mailUser(r.email, r.tenant, false, i.reason).catch(() => {});
  return { ok: true };
}
/** #266: 비밀번호 없이(소셜로) 들어온 계정 → 승인 메일에 [비밀번호 만들기] 링크(7일) — 아이폰 앱은 이메일 로그인만 */
async function noPasswordLink(sql: Sql, userId: string) {
  const [x] = await sql<{ none: boolean }[]>`select password_hash is null as none from users where id = ${userId}`;
  if (!x?.none) return undefined;
  if (await (await import('./iosLogin')).iosSocialShown()) return undefined; // #280 아이폰 앱도 소셜 로그인이 되면 링크 불필요
  return (await (await import('./passwordMail')).selfPasswordLink(sql, userId, 24 * 7)).url;
}
async function mailUser(email: string, tenant: string, ok: boolean, reason?: string, pwUrl?: string) {
  const [t] = await db()<{ name: string }[]>`select name from tenants where id = ${tenant}`;
  const { sendFramedMail } = await import('./mail');
  const base = await appUrl();
  if (ok) await sendFramedMail(email, `${t?.name ?? '회사'} 합류가 승인되었습니다`, ['관리자가 합류 신청을 승인했습니다.', '신청할 때 쓴 방법(이메일·비밀번호 또는 소셜 계정)으로 로그인하세요.', '카카오·네이버 같은 다른 로그인 방법은 로그인한 뒤 설정 › 로그인 연결에서 추가합니다(새로 가입하지 마세요).', '휴대폰 앱을 받아 같은 방법으로 로그인하면 알림을 받습니다.',
    ...(pwUrl ? ['', await (await import('./iosLogin')).iosPasswordLine('join')] : [])], // #268 스위치에 따라
    { label: '로그인', url: `${base}/login` }, undefined,
    [...(pwUrl ? [{ label: '비밀번호 만들기(아이폰 앱용)', url: pwUrl }] : []), { label: '휴대폰 앱 받기', url: (await import('./storeLinks')).APP_GET_URL }]); // 로컬 37번
  else await sendFramedMail(email, `${t?.name ?? '회사'} 합류 신청이 승인되지 않았습니다`, [reason ? `관리자 메모: ${reason}` : '관리자가 합류 신청을 승인하지 않았습니다.', '궁금한 점은 회사 관리자에게 문의하세요.']);
}

export const domainInput = z.object({ domain: z.string().trim().toLowerCase().max(100).nullable() });
/** 회사 메일 도메인 합류: 관리자 본인 메일 도메인만(그 도메인 메일을 실제로 쓰는 사람만 등록) · 공용 메일 도메인 막음 · 한 도메인은 한 회사만 */
export async function setJoinDomain(u: SessionUser, i: z.infer<typeof domainInput>, ip: string | null) {
  requireJoinAdmin(u);
  const sql = db(); const t = tenantOf(u);
  if (i.domain) {
    const mine = domainOf(u.email);
    if (PUBLIC_DOMAINS.has(i.domain)) throw badRequest('네이버·지메일 같은 공용 메일 도메인은 등록할 수 없습니다(누구나 쓰는 도메인이라 회사 직원을 가릴 수 없음)');
    if (i.domain !== mine) throw badRequest(`내 로그인 메일(${mine || '없음'})과 같은 도메인만 등록할 수 있습니다 — 그 도메인 메일을 실제로 쓰는지 확인하는 방법입니다`);
    const [other] = await sql<{ id: string }[]>`select id from tenants where lower(join_domain) = ${i.domain} and id <> ${t}`;
    if (other) throw conflict('이미 다른 회사가 등록한 도메인입니다 — 워크인 고객센터로 문의해 주세요');
  }
  await sql`update tenants set join_domain = ${i.domain} where id = ${t}`;
  await audit(sql, u.id, 'join.domain', 'tenant', t, { domain: i.domain }, ip);
  return { ok: true, domain: i.domain };
}

// ---------------- 공개: 링크로 가입 신청 · 메일 확인 · 도메인 합류 ----------------
async function linkByToken(sql: Sql, token: string) {
  if (!token || token.length > 100) return null;
  const [l] = await sql<{ id: string; tenant: string; expires_at: Date | null; max_uses: number | null; uses: number; disabled_at: Date | null; name: string; tstatus: string }[]>`
    select l.id, l.tenant, l.expires_at, l.max_uses, l.uses, l.disabled_at, t.name, t.status as tstatus from join_links l join tenants t on t.id = l.tenant where l.token_hash = ${sha256(token)}`;
  return l ?? null;
}
const linkProblem = (l: NonNullable<Awaited<ReturnType<typeof linkByToken>>> | null) => (!l ? '초대 링크가 올바르지 않습니다' : l.disabled_at ? '관리자가 끈 초대 링크입니다 — 새 링크를 받아 주세요'
  : l.tstatus !== 'active' ? '지금은 합류할 수 없는 회사입니다' : l.expires_at && l.expires_at < new Date() ? '기간이 지난 초대 링크입니다 — 새 링크를 받아 주세요'
  : l.max_uses != null && l.uses >= l.max_uses ? '이 초대 링크로 받을 수 있는 신청 수가 다 찼습니다 — 관리자에게 새 링크를 받아 주세요' : null);
/**
 * #214 같은 기기에서 다시 신청 막기: 신청을 마치면(이메일·소셜) 브라우저에 서명한 쿠키로 신청 번호를 남기고(최근 5건, 180일),
 * 같은 회사의 링크를 다시 열면 신청 칸 대신 '이미 신청했습니다(카카오로 · 승인 대기/승인됨) → [로그인]'. 거절된 신청이면 다시 신청할 수 있음.
 * 쿠키에는 신청 번호만(이름·메일 없음), 서명이 맞지 않으면 무시.
 */
export const JOIN_COOKIE = 'wi_join';
export function joinCookieIds(v?: string | null): string[] {
  if (!v || v.length > 400) return [];
  const [body, sig] = v.split('.');
  if (!body || !sig || hmac('join:' + body) !== sig) return [];
  return body.split('~').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 5);
}
export function joinCookie(prev: string | undefined, id: string) {
  const body = [id, ...joinCookieIds(prev).filter((x) => x !== id)].slice(0, 5).join('~');
  return { name: JOIN_COOKIE, value: `${body}.${hmac('join:' + body)}`, httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 180 };
}
const METHOD: Record<string, string> = { kakao: '카카오', naver: '네이버', google: 'Google', apple: 'Apple', link: '이메일', domain: '이메일' };
export async function joinInfo(token: string, mineIds: string[] = []) {
  const sql = db();
  const l = await linkByToken(sql, token);
  const problem = linkProblem(l);
  let mine: { method: string; status: 'pending' | 'approved'; verified: boolean; at: Date } | null = null;
  if (l && mineIds.length) {
    const [r] = await sql<{ via: string; status: string; verified: boolean; created_at: Date }[]>`select via, status, (email_verified_at is not null) as verified, created_at from join_requests
      where id = any(${mineIds}::uuid[]) and tenant = ${l.tenant} and status in ('pending', 'approved') order by created_at desc limit 1`;
    if (r) mine = { method: METHOD[r.via] ?? '이메일', status: r.status as 'pending' | 'approved', verified: r.verified, at: r.created_at };
  }
  return { ok: !problem, company: !l || problem === '초대 링크가 올바르지 않습니다' ? null : l.name, problem, mine };
}

/**
 * #214 한 사람 한 번만(대표 12/05 "계정은 sns 혹은 일반아이디 중 하나만"): 같은 회사에 같은 이름의 재직 계정·초대·대기 신청이 있으면
 * 신청하는 사람에게 '이미 ○○로 가입·신청돼 있음 — 그 방법으로 로그인'을 먼저 보여 주고, 같은 이름의 다른 사람일 때만 '저는 다른 사람입니다'를 고른 뒤 신청.
 * 메일 주소는 보여 주지 않음(방법·상태만). 같은 메일(=같은 사람의 같은 신청)은 여기서 보지 않음 — 그 길은 원래대로.
 */
async function sameNameHit(sql: Sql, tenant: string, name: string, email: string): Promise<{ method: string; state: 'joined' | 'invited' | 'pending' } | null> {
  const key = nameKey(name); const em = email.toLowerCase();
  if (!key) return null;
  const [u] = await sql<{ status: string; pw: boolean; providers: string[] | null }[]>`
    select u.status, (u.password_hash is not null) as pw, (select array_agg(distinct i.provider order by i.provider) from user_identities i where i.user_id = u.id) as providers
    from users u where u.tenant = ${tenant} and u.status in ('active', 'invited') and not coalesce(u.is_demo, false) and u.deleted_at is null
      and regexp_replace(lower(u.name), '\\s+', '', 'g') = ${key} and lower(u.email) <> ${em}
    order by (u.status = 'active') desc, u.created_at limit 1`;
  if (u) {
    if (u.status === 'invited') return { method: '관리자 초대 메일', state: 'invited' };
    const ms = [...(u.providers ?? []).map((p) => METHOD[p] ?? p), ...(u.pw ? ['이메일'] : [])];
    return { method: ms.join('·') || '이메일', state: 'joined' };
  }
  const [r] = await sql<{ via: string }[]>`select via from join_requests where tenant = ${tenant} and status = 'pending'
    and regexp_replace(lower(name), '\\s+', '', 'g') = ${key} and lower(email) <> ${em} order by created_at desc limit 1`;
  return r ? { method: METHOD[r.via] ?? '이메일', state: 'pending' } : null;
}
function sameNameError(h: { method: string; state: 'joined' | 'invited' | 'pending' }) {
  const head = h.state === 'joined' ? `같은 이름으로 이미 ${h.method}로 가입된 계정이 있습니다 — 본인이면 새로 신청하지 말고 그 방법으로 로그인하세요.`
    : h.state === 'invited' ? '같은 이름으로 관리자가 보낸 초대가 있습니다 — 본인이면 새로 신청하지 말고 초대 메일의 링크로 들어오세요.'
    : `같은 이름으로 이미 ${h.method}로 보낸 합류 신청이 승인을 기다리고 있습니다 — 본인이면 다시 신청하지 말고 승인을 기다려 주세요.`;
  return new HttpError(409, 'same_name', `${head} 같은 이름의 다른 사람이면 '저는 다른 사람입니다'를 고른 뒤 신청하세요.`, h);
}

const agreeSchema = z.object({ terms: z.literal(true, { errorMap: () => ({ message: '이용약관에 동의해 주세요' }) }), age14: z.literal(true, { errorMap: () => ({ message: '만 14세 이상만 가입할 수 있습니다' }) }),
  privacy: z.literal(true, { errorMap: () => ({ message: '개인정보 처리방침에 동의해 주세요' }) }), ai: z.literal(true, { errorMap: () => ({ message: 'AI 기능 이용에 동의해 주세요(필수 — 워크인의 핵심 기능입니다)' }) }) });
export const joinInput = z.object({
  email: z.string().trim().toLowerCase().email('이메일 형식이 아닙니다').max(200), name: z.string().trim().min(1, '이름을 입력하세요').max(50),
  password: z.string().min(8, '비밀번호는 8자 이상').max(200), agree: agreeSchema, website: z.string().max(200).optional(),
  notMe: z.boolean().optional(), // #214 같은 이름의 계정·신청이 있어도 '저는 다른 사람입니다'
});
async function rateLimit(sql: Sql, ip: string | null, email: string) {
  const [{ h }] = await sql<{ h: number }[]>`select count(*)::int h from signup_attempts where ip is not distinct from ${ip} and reason = 'join' and created_at > now() - interval '1 hour'`;
  // 한 사무실에서 여럿이 신청할 수 있어 새 회사 가입(시간당)보다 넉넉히 — 회사 가입 제한과 따로 셈
  // #214 고침: #1176 부터 throw 가 주석 줄 끝에 붙어 있어 제한이 걸리지 않았음(30번째부터 기록만 빠짐)
  if (h >= Number(process.env.JOIN_IP_PER_HOUR ?? 30)) throw new HttpError(429, 'too_many', '신청이 너무 많습니다. 잠시 후 다시 시도해 주세요.');
  await sql`insert into signup_attempts (ip, email, ok, reason) values (${ip}, ${email}, true, 'join')`;
}
/** 이메일 신청: 신청(승인 대기, 메일 확인 전) + 확인 메일. 이미 계정이 있거나 같은 회사에 대기 중이면 같은 안내(가입 여부를 드러내지 않음) */
async function createEmailRequest(sql: Sql, tenant: string, company: string, linkId: string | null, via: 'link' | 'domain', i: z.infer<typeof joinInput>, ip: string | null) {
  const msg = { ok: true, message: `${i.email} 로 확인 메일을 보냈습니다 — 메일의 [신청 확인]을 누르면 ${company} 관리자에게 합류 신청이 갑니다` };
  if (i.website) return msg; // 봇
  await rateLimit(sql, ip, i.email);
  if ((await sql`select 1 from users where lower(email) = ${i.email}`).length) return msg;
  if (!i.notMe) { const h = await sameNameHit(sql, tenant, i.name, i.email); if (h) throw sameNameError(h); } // #214
  const verify = newToken();
  const pw = await hashPassword(i.password);
  const made = await db().begin(async (tx: Sql) => {
    if (linkId) {
      const [l] = await tx<{ ok: boolean }[]>`update join_links set uses = uses + 1 where id = ${linkId} and disabled_at is null and (max_uses is null or uses < max_uses) and (expires_at is null or expires_at > now()) returning true as ok`;
      if (!l) throw badRequest('이 초대 링크로는 더 신청할 수 없습니다 — 관리자에게 새 링크를 받아 주세요');
    }
    const r = await tx<{ id: string }[]>`insert into join_requests (tenant, link_id, via, email, name, password_hash, verify_hash, agree, ip, not_me)
      values (${tenant}, ${linkId}, ${via}, ${i.email}, ${i.name}, ${pw}, ${sha256(verify)}, ${tx.json(i.agree as never)}, ${ip}, ${!!i.notMe})
      on conflict (tenant, lower(email)) where status = 'pending' do update set name = excluded.name, password_hash = excluded.password_hash, verify_hash = excluded.verify_hash, agree = excluded.agree, not_me = excluded.not_me
      returning id`;
    return r[0];
  });
  const { sendFramedMail } = await import('./mail');
  const sent = await sendFramedMail(i.email, `${company} 합류 신청 — 메일 확인`, [`${i.name}님, ${company}에 워크인 합류를 신청하셨습니다.`, '아래 [신청 확인]을 누르면 회사 관리자에게 신청이 가고, 관리자가 승인하면 로그인할 수 있습니다.', '직접 신청하지 않았다면 이 메일을 무시하세요.'],
    { label: '신청 확인', url: `${await appUrl()}/api/join/verify?t=${verify}` }).catch(() => 'failed' as const);
  return { ...msg, requestId: made.id, ...(sent === 'dev' ? { devVerify: `/api/join/verify?t=${verify}` } : {}) /* 메일 발송이 없는 개발·시험 환경만(가입 확인 메일과 같은 규칙) */ };
}
export async function requestJoin(token: string, i: z.infer<typeof joinInput>, ip: string | null) {
  const sql = db(); const l = await linkByToken(sql, token);
  const problem = linkProblem(l);
  if (problem || !l) throw badRequest(problem ?? '초대 링크가 올바르지 않습니다');
  return createEmailRequest(sql, l.tenant, l.name, l.id, 'link', i, ip);
}
/** 메일 확인 → 관리자에게 알림(대표·관리자) */
export async function verifyJoin(t: string) {
  const sql = db();
  if (!t || t.length > 100) throw badRequest('확인 링크가 올바르지 않습니다');
  const [r] = await sql<{ id: string; tenant: string; name: string; status: string; email_verified_at: Date | null }[]>`select id, tenant, name, status, email_verified_at from join_requests where verify_hash = ${sha256(t)}`;
  if (!r || r.status !== 'pending') throw badRequest('이미 처리했거나 올바르지 않은 확인 링크입니다');
  if (!r.email_verified_at) { await sql`update join_requests set email_verified_at = now() where id = ${r.id}`; await tellAdmins(sql, r.tenant, r.name, r.id); }
  const [t0] = await sql<{ name: string }[]>`select name from tenants where id = ${r.tenant}`;
  return { company: t0?.name ?? '' };
}
async function tellAdmins(sql: Sql, tenant: string, name: string, requestId: string) {
  const admins = (await sql<{ id: string }[]>`select id from users where tenant = ${tenant} and status = 'active' and role in ('owner', 'admin') and not coalesce(is_demo, false)`).map((x) => x.id);
  if (!admins.length) return;
  const { notify } = await import('./notifications');
  await notify(sql, { userIds: admins, type: 'join_request', title: `합류 신청: ${name}`, body: '초대 링크·회사 메일로 들어온 신청입니다 — 승인하면 계정이 만들어집니다', link: '/admin/users#join', dedupeKey: `join:${requestId}` }).catch(() => {});
}
/** 소셜로 신청(제공자가 확인한 메일) — oauth 콜백에서 */
export async function socialJoinRequest(token: string, s: { provider: string; subject: string; email: string; name: string | null; secret: string | null; notMe?: boolean }, ip: string | null) {
  const sql = db(); const l = await linkByToken(sql, token);
  const problem = linkProblem(l);
  if (problem || !l) throw badRequest(problem ?? '초대 링크가 올바르지 않습니다');
  if ((await sql`select 1 from users where lower(email) = ${s.email}`).length) throw badRequest('이미 같은 메일로 가입된 워크인 계정이 있습니다 — 새로 신청하지 말고 그 계정으로 로그인해 주세요'); // #214 주소창(오류 안내)에 메일을 싣지 않음
  await rateLimit(sql, ip, s.email);
  const nm = (s.name ?? s.email.split('@')[0]).slice(0, 50);
  if (!s.notMe) { const h = await sameNameHit(sql, l.tenant, nm, s.email); if (h) throw sameNameError(h); } // #214
  const id = await sql.begin(async (tx) => {
    const [u0] = await tx<{ ok: boolean }[]>`update join_links set uses = uses + 1 where id = ${l.id} and disabled_at is null and (max_uses is null or uses < max_uses) and (expires_at is null or expires_at > now()) returning true as ok`;
    if (!u0) throw badRequest('이 초대 링크로는 더 신청할 수 없습니다 — 관리자에게 새 링크를 받아 주세요');
    const [r] = await tx<{ id: string }[]>`insert into join_requests (tenant, link_id, via, email, name, provider, subject, secret, email_verified_at, agree, ip, not_me)
      values (${l.tenant}, ${l.id}, ${s.provider}, ${s.email}, ${nm}, ${s.provider}, ${s.subject}, ${s.secret}, now(), ${tx.json({ terms: true, age14: true, privacy: true, ai: true } as never)}, ${ip}, ${!!s.notMe})
      on conflict (tenant, lower(email)) where status = 'pending' do update set provider = excluded.provider, subject = excluded.subject, secret = excluded.secret, email_verified_at = now(), not_me = excluded.not_me
      returning id`;
    return r.id;
  });
  await tellAdmins(sql, l.tenant, s.name ?? s.email, id);
  return { company: l.name, requestId: id };
}

/** 가입 화면: 이 메일 도메인을 합류 도메인으로 등록한 회사(있으면 새 회사 대신 합류 신청을 권함) */
export async function domainCompany(email: string) {
  const d = domainOf(email);
  if (!d || PUBLIC_DOMAINS.has(d)) return null;
  const [t] = await db()<{ id: string; name: string }[]>`select id, name from tenants where lower(join_domain) = ${d} and status = 'active'`;
  return t ?? null;
}
export async function requestDomainJoin(i: z.infer<typeof joinInput>, ip: string | null) {
  const t = await domainCompany(i.email);
  if (!t) throw badRequest('이 메일 도메인으로 합류할 수 있는 회사가 없습니다');
  return createEmailRequest(db(), t.id, t.name, null, 'domain', i, ip);
}
