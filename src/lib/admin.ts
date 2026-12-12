import { z } from 'zod';
import { db, type Sql } from './db';
import { ensurePersonalCalendar, accessibleUnitIds, isAdmin, isUuid, teamScope } from './access';
import { revokeAllSessions } from './auth';
import { newToken, sha256, hashPassword } from './crypto';
import { badRequest, conflict, forbidden, notFound } from './errors';
import { audit } from './log';
import { tenantOf, ROLE_RANK, type Role, type SessionUser } from './types';
import { zUuid } from './api';
import { appUrl, sendFramedMail } from './mail';
import { APP_GET_URL } from './storeLinks';

export const inviteInput = z.object({
  email: z.string().trim().toLowerCase().email('이메일 형식이 아닙니다'),
  name: z.string().trim().min(1).max(50),
  role: z.enum(['owner', 'admin', 'dept_lead', 'site_manager', 'staff']),
  orgUnitIds: z.array(zUuid).max(20).default([]),
  title: z.string().max(50).optional(),
  /** 로컬 10/19: 초대하면서 부서·팀에 넣기 + 공간(비우면 그 부서·팀의 기본 공간) */
  teamIds: z.array(zUuid).max(10).default([]),
  /** 재정비(10/20): 주 소속(teamIds 중 하나, 비우면 첫 번째) */
  primaryTeamId: zUuid.nullable().optional(),
  spaces: z.array(z.enum(['work', 'sales', 'marketing'])).max(3).optional(),
  /** #199 ①: 책임자 역할(부서 책임자·현장 관리자)로 초대하면 주 소속 부서·팀의 장으로 — 기본 켬, 그 단위에 이미 장이 있으면 바꾸지 않음 */
  lead: z.boolean().optional(),
});

function assertCanGrant(actor: SessionUser, role: Role) {
  if (role === 'owner' && actor.role !== 'owner') throw forbidden('대표 권한은 대표만 부여할 수 있습니다');
  if (ROLE_RANK[role] > ROLE_RANK[actor.role]) throw forbidden('본인보다 높은 권한은 부여할 수 없습니다');
}

export type InviteMail = 'sent' | 'dev' | 'failed' | 'off' | 'skipped'; // skipped = 시험용 주소(.test 등)라 보내지 않음(#192)
/** 초대 메일 한 통(대표 11/20 #1083): 회사 이름 · 초대한 사람(직책) · [초대 수락] 단추 + 주소 글자 · 앱 받기 주소 · 만료일. 받는 사람에게 실제로 보이는 글은 여기 한곳 */
/** resent = 같은 사람에게 다시 보낸 초대(예전 링크는 취소됨) — 로컬 11/21: 지메일이 같은 제목을 한 대화로 묶어 위의 예전 메일 단추를 누르면 '취소된 초대'가 뜸 → 제목·첫 줄로 구분 */
export function inviteMailParts(i: { company: string; name: string; by: string; link: string; expires: Date; resent?: boolean }) {
  const when = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(i.expires);
  return {
    title: `${i.company} 워크인 초대`,
    subject: `[워크인] ${i.company}에서 초대했습니다${i.resent ? '(새 링크)' : ''}`,
    lines: [
      ...(i.resent ? ['이전에 받은 초대 메일의 링크는 쓸 수 없습니다. 이 메일의 [초대 수락]을 눌러 주세요.', ''] : []),
      `${i.name}님, ${i.by}님이 ${i.company} 워크인에 초대했습니다.`,
      '아래 [초대 수락]을 눌러 비밀번호를 정하면 바로 시작합니다.',
      `초대 링크는 ${when}까지, 한 번만 쓸 수 있습니다.`,
      '',
      '휴대폰 앱을 받아 이 이메일과 방금 정한 비밀번호로 로그인하면 알림을 받습니다.',
      '',
      '모르는 초대라면 이 메일을 무시해 주세요.',
    ],
    button: { label: '초대 수락', url: i.link },
    links: [{ label: '휴대폰 앱 받기', url: APP_GET_URL }],
  };
}
/** 초대 메일 보내기 + 결과를 초대 줄에 남김(267 마이그레이션 전이면 남기기만 건너뜀). 메일이 안 가도 초대는 그대로 — 관리자가 링크를 직접 전달 */
export async function sendInviteMail(actor: SessionUser, inv: { id: string; userId?: string; email: string; name: string; token: string; expires: Date; resent?: boolean }, sql: Sql = db()): Promise<{ mail: InviteMail; mailError?: string }> {
  const [me] = await sql<{ name: string; title: string | null; company: string | null }[]>`
    select u.name, coalesce(nullif(u.title_short, ''), nullif(u.title, '')) as title, (select nullif(t.name, '') from tenants t where t.id = ${tenantOf(actor)}) as company from users u where u.id = ${actor.id}`;
  const m = inviteMailParts({ company: me?.company ?? '우리 회사', name: inv.name, by: me ? (me.title ? `${me.name} ${me.title}` : me.name) : '관리자', link: `${appUrl()}/invite/${inv.token}`, expires: inv.expires, resent: inv.resent });
  let mail: InviteMail; let mailError: string | undefined;
  const Q = await import('./sendQuota'); // 상용화 B5: 회사별 하루 메일 상한 — 넘으면 메일 없이 링크만(관리자가 직접 전달)
  if (!(await Q.takeSendQuota(tenantOf(actor), 'mail', 1, sql))) { mail = 'failed'; mailError = Q.capMessage('mail'); }
  else try { mail = await sendFramedMail(inv.email, m.title, m.lines, m.button, m.subject, m.links); }
  catch (e) { mail = 'failed'; mailError = String((e as Error)?.message ?? e).slice(0, 200); }
  try { await sql`update invitations set mail_status = ${mail}, mail_at = now(), mail_error = ${mailError ?? null} where id = ${inv.id}`; } catch { /* 267 전: 칸이 없으면 기록만 건너뜀 */ }
  await audit(sql, actor.id, mail === 'failed' ? 'user.invite_mail_failed' : 'user.invite_mail', 'user', inv.userId ?? null, { invitationId: inv.id, mail }, null);
  return { mail, ...(mailError ? { mailError } : {}) };
}

/** opts.mail = false: 메일 없이 링크만(앱 심사용 계정 — 심사 담당자에게 메일이 가면 안 됨) */
export async function inviteUser(actor: SessionUser, i: z.infer<typeof inviteInput>, ip: string | null, opts: { mail?: boolean } = {}) {
  await (await import('./menuPerms')).requireMenu(actor, 'admin_users', 'edit');
  assertCanGrant(actor, i.role);
  const sql = db();
  // 재정비(10/20): 접근 가능한 조직(org_units)은 소속에서 자동 — 비우면 본사(hq). 고급 설정으로 직접 고를 수도 있음
  if (i.role !== 'owner' && i.role !== 'admin' && i.orgUnitIds.length === 0) {
    const [hq] = await sql<{ id: string }[]>`select id from org_units where tenant = ${tenantOf(actor)} and type = 'hq' and active and not is_demo order by sort limit 1`;
    if (!hq) throw badRequest('소속 조직을 1개 이상 선택하세요');
    i = { ...i, orgUnitIds: [hq.id] };
  }
  const existing = await sql<{ id: string; status: string }[]>`select id, status from users where lower(email) = ${i.email}`;
  if (existing[0] && existing[0].status === 'active') throw conflict('이미 활성 사용자입니다');
  const tn = tenantOf(actor);
  if (existing[0]) { const [et] = await sql<{ tenant: string }[]>`select tenant from users where id = ${existing[0].id}`; if (!homeTenants(actor).includes(et.tenant)) throw conflict('이미 다른 곳에서 쓰는 이메일입니다'); }
  // #215: 퇴사자 계정이 쥔 이메일은 새로 초대하지 않고 같은 계정을 되살린다 — 다른 회사 계정이면 바로 위에서 막힘(초대하면 수락 때 '비활성화된 계정'으로 막힘)
  if (existing[0]?.status === 'left') throw conflict('퇴사 처리된 계정의 이메일입니다 — 사용자·권한 › 퇴사자에서 [복직]·[다시 들이기]로 같은 계정을 되살려 주세요');
  const units = i.orgUnitIds.length ? await sql`select id from org_units where id = any(${i.orgUnitIds}::uuid[]) and tenant = any(${homeTenants(actor)})` : [];
  if (units.length !== i.orgUnitIds.length) throw badRequest('없는 조직이 포함되어 있습니다');
  // V10 요금제 사용자 수 (이미 초대 중인 사람을 다시 초대하는 건 셈하지 않음)
  if (existing[0]?.status !== 'invited') {
    const demoOnly = i.role !== 'owner' && i.role !== 'admin' && i.orgUnitIds.length > 0
      && (await sql`select 1 from org_units where id = any(${i.orgUnitIds}::uuid[]) and not is_demo`).length === 0;
    await (await import('./plans')).assertSeat(demoOnly ? 'demo' : tn, sql);
  }
  const token = newToken();
  let leadNote: { team: string; teamName: string; set: boolean; keptLead: string | null } | null = null; // #199 ①
  const r = await sql.begin(async (tx) => {
    let userId = existing[0]?.id;
    if (!userId) {
      const [u] = await tx<{ id: string }[]>`
        insert into users (email, name, role, status, title, tenant) values (${i.email}, ${i.name}, ${i.role}, 'invited', ${i.title ?? null}, ${tn}) returning id`;
      userId = u.id;
    } else {
      await tx`update users set name = ${i.name}, role = ${i.role}, title = ${i.title ?? null}, updated_at = now() where id = ${userId}`;
      // 11/21 [초대 취소]로 사용 중지된 사람(한 번도 가입하지 않음)을 다시 초대하면 '초대됨'으로 되돌림 — 아니면 수락 때 '비활성화된 계정'으로 막힘
      await tx`update users set status = 'invited' where id = ${userId} and status = 'disabled' and password_hash is null and last_login_at is null`;
    }
    await tx`update invitations set revoked_at = now() where user_id = ${userId} and accepted_at is null and revoked_at is null`;
    // 전에 이 사람에게 보낸 초대가 있으면(다시 보내기·[초대 취소] 뒤 다시 초대) '다시 보낸 메일' — 로컬 11/21: 취소 뒤 다시 초대한 메일이 첫 메일과 같은 제목이라 지메일에서 묻힘
    const [prior] = await tx<{ n: number }[]>`select count(*)::int as n from invitations where user_id = ${userId}`;
    const [inv] = await tx<{ id: string; expires_at: Date }[]>`
      insert into invitations (email, name, role, org_unit_ids, token_hash, invited_by, user_id, expires_at)
      values (${i.email}, ${i.name}, ${i.role}, ${i.orgUnitIds}, ${sha256(token)}, ${actor.id}, ${userId}, now() + interval '7 days')
      returning id, expires_at`;
    await tx`delete from memberships where user_id = ${userId}`;
    for (const o of i.orgUnitIds) await tx`insert into memberships (user_id, org_unit_id) values (${userId}, ${o})`;
    // 부서·팀 소속(팀원으로) + 팀 대화방
    const teamIds = i.teamIds ?? []; // 심사용 계정처럼 코드에서 바로 부르는 경우(zod 기본값 없음)
    if (teamIds.length) {
      const teams = await tx<{ id: string }[]>`select id from teams where id = any(${teamIds}::uuid[]) and tenant = ${tn} and not archived`;
      if (teams.length !== new Set(teamIds).size) throw badRequest('없는 부서·팀이 포함되어 있습니다');
      const r = await (await import('./teams')).setUserTeams(tx, tn, userId, teamIds, i.primaryTeamId ?? null); // 재정비: 주 소속 + 겸직, 팀 대화방
      if ((i.role === 'dept_lead' || i.role === 'site_manager') && i.lead !== false && r.primaryTeamId) {
        const [tm] = await tx<{ name: string }[]>`select name from teams where id = ${r.primaryTeamId}`;
        const teamName = tm?.name ?? '';
        const [busy] = await tx<{ name: string }[]>`select x.name from team_members m join users x on x.id = m.user_id and x.status in ('active', 'invited') where m.team_id = ${r.primaryTeamId} and m.is_lead and m.user_id <> ${userId} limit 1`;
        if (busy) leadNote = { team: r.primaryTeamId, teamName, set: false, keptLead: busy.name };
        else { await tx`update team_members set is_lead = true where team_id = ${r.primaryTeamId} and user_id = ${userId}`; leadNote = { team: r.primaryTeamId, teamName, set: true, keptLead: null }; }
      }
      await (await import('./deptGroup')).assertGroupMembers(tx, tn, { userId }); // #193 '부서는 묶음만': 묶음 부서에는 장만
    }
    // #216: 공간은 팀 기본을 따르고, 초대 때 직접 고른 것이 팀 기본과 다르면 개인 예외로(같으면 예외 없음). 고르지 않으면(다시 보내기 등) 그대로
    if (i.spaces) await (await import('./spaces')).setSpaceChoice(tx, tn, userId, { sales: i.spaces.includes('sales'), marketing: i.spaces.includes('marketing') }, actor.id);
    await syncDemoFlag(tx, [userId]);
    await audit(tx, actor.id, 'user.invite', 'user', userId, { email: i.email, role: i.role, orgUnitIds: i.orgUnitIds }, ip);
    return { invitationId: inv.id, userId, token, path: `/invite/${token}`, expires: inv.expires_at, resent: prior.n > 0, lead: leadNote };
  });
  // 대표 11/20 #1083: 이메일로 초대하면 초대 메일을 자동으로 보냄(트랜잭션 밖 — 메일이 늦거나 실패해도 초대는 만들어져 있음)
  const sent = opts.mail === false ? { mail: 'off' as const } : await sendInviteMail(actor, { id: r.invitationId, userId: r.userId, email: i.email, name: i.name, token: r.token, expires: r.expires, resent: r.resent }, sql);
  return { invitationId: r.invitationId, userId: r.userId, token: r.token, path: r.path, expiresAt: r.expires, lead: r.lead, ...sent };
}

export async function invitationInfo(token: string) {
  const [inv] = await db()`
    select i.email, i.name, i.role, i.expires_at, i.accepted_at, i.revoked_at, u.name as invited_by_name, u.tenant
    from invitations i join users u on u.id = i.invited_by where i.token_hash = ${sha256(token)}`;
  if (!inv) throw notFound('초대 링크가 올바르지 않습니다');
  if (inv.revoked_at) throw badRequest('취소된 초대입니다. 관리자에게 다시 요청하세요.');
  if (inv.accepted_at) throw badRequest('이미 사용된 초대입니다. 로그인해 주세요.');
  if (new Date(inv.expires_at) < new Date()) throw badRequest('만료된 초대입니다. 관리자에게 다시 요청하세요.');
  return inv;
}

/** ai = 초대 수락 화면의 AI 기능 이용 동의 한 줄(#1086 · 대표 11/23 #1087 웹·안드로이드는 필수 — 라우트가 확인) — 체크했으면 AI 동의(지금 판)로 저장 */
export async function acceptInvitation(token: string, password: string, ai = false) {
  if (password.length < 8) throw badRequest('비밀번호는 8자 이상이어야 합니다');
  const sql = db();
  return sql.begin(async (tx) => {
    const [inv] = await tx`select * from invitations where token_hash = ${sha256(token)} for update`;
    if (!inv || inv.revoked_at || inv.accepted_at || new Date(inv.expires_at) < new Date()) throw badRequest('사용할 수 없는 초대 링크입니다');
    const [u] = await tx<{ id: string; status: string; name: string; is_demo: boolean }[]>`select id, status, name, coalesce(is_demo, false) as is_demo from users where id = ${inv.user_id}`;
    if (!u || (u.status !== 'invited' && u.status !== 'active')) throw forbidden('비활성화된 계정입니다. 관리자에게 문의하세요.');
    await tx`update users set password_hash = ${await hashPassword(password)}, status = 'active', updated_at = now() where id = ${u.id}`;
    await tx`update invitations set accepted_at = now() where id = ${inv.id}`;
    await ensurePersonalCalendar(u.id, u.name, tx);
    await audit(tx, u.id, 'user.accept_invite', 'user', u.id, {});
    // #1087: 앱 심사용 계정(is_demo)은 대표가 웹에서 비밀번호를 정할 때 체크해도 동의로 남기지 않는다 — 아이폰 앱에서 심사 담당자가 동의 창을 처음부터 봄(review.ts 와 같은 뜻)
    if (ai && !u.is_demo) await (await import('./ai/consent')).recordAiAgree(tx as unknown as Sql, u.id, 'invite');
    return { userId: u.id };
  });
}

export const userPatch = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  title: z.string().max(50).nullable().optional(),
  titleShort: z.string().trim().max(12).nullable().optional(),
  role: z.enum(['owner', 'admin', 'dept_lead', 'site_manager', 'staff']).optional(),
  status: z.enum(['active', 'disabled', 'left']).optional(),
  orgUnitIds: z.array(zUuid).max(20).optional(),
  /** 재정비(10/20): 소속(주 소속 + 겸직) 바꾸기 */
  teamIds: z.array(zUuid).max(10).optional(),
  primaryTeamId: zUuid.nullable().optional(),
  /** #681: 이 사람이 장이던 곳에서 빠질 때 새 장(그 곳 구성원 중) — 고르지 않으면 '장 없음'으로 남고 응답 leadless 로 알려 준다 */
  newLeads: z.array(z.object({ teamId: zUuid, userId: zUuid })).max(10).optional(),
  /** #212 담당 현장(여러 곳) — 표시·담당 후보 정렬용, 보는 권한과는 따로 */
  siteIds: z.array(zUuid).max(30).optional(),
  /** #216 쓰는 공간 — true/false = 이 사람만 다르게(개인 예외), null = 팀 기본 따르기. 대표·관리자만 */
  spaces: z.object({ sales: z.boolean().nullable().optional(), marketing: z.boolean().nullable().optional() }).strict().optional(),
});

export async function updateUser(actor: SessionUser, id: string, p: z.infer<typeof userPatch>, ip: string | null) {
  await (await import('./menuPerms')).requireMenu(actor, 'admin_users', 'edit');
  const sql = db();
  await assertHomeUser(actor, id, sql);
  if (p.orgUnitIds?.length && (await sql`select id from org_units where id = any(${p.orgUnitIds}::uuid[]) and tenant = any(${homeTenants(actor)})`).length !== new Set(p.orgUnitIds).size) throw badRequest('없는 조직이 포함되어 있습니다');
  return sql.begin(async (tx) => {
    const [cur] = await tx<{ id: string; role: Role; status: string; email: string }[]>`select id, role, status, email from users where id = ${id} for update`;
    if (!cur) throw notFound('사용자가 없습니다');
    if (cur.role === 'owner' && actor.role !== 'owner') throw forbidden('대표 계정은 대표만 변경할 수 있습니다');
    if (p.role) assertCanGrant(actor, p.role);
    if (id === actor.id && (p.status && p.status !== 'active')) throw badRequest('본인 계정은 비활성화할 수 없습니다');
    if (id === actor.id && p.role && p.role !== actor.role) throw badRequest('본인 권한은 바꿀 수 없습니다');
    if (cur.role === 'owner' && (p.role && p.role !== 'owner' || p.status && p.status !== 'active')) {
      const owners = await tx`select 1 from users where role = 'owner' and status = 'active' and id <> ${id} and tenant = ${tenantOf(actor)}`;
      if (!owners.length) throw badRequest('마지막 대표 계정은 변경할 수 없습니다');
    }
    const set: Record<string, unknown> = {};
    if (p.name !== undefined) set.name = p.name;
    if (p.title !== undefined) set.title = p.title;
    if (p.titleShort !== undefined) set.title_short = p.titleShort || null;
    if (p.role !== undefined) set.role = p.role;
    if (p.status !== undefined) {
      if (p.status === 'active' && cur.status === 'invited') throw badRequest('초대 수락 전 사용자는 활성화할 수 없습니다');
      set.status = p.status;
    }
    if (Object.keys(set).length) {
      set.updated_at = new Date();
      await tx`update users set ${tx(set as never, ...(Object.keys(set) as never[]))} where id = ${id}`;
    }
    if (p.orgUnitIds) {
      await tx`delete from memberships where user_id = ${id}`;
      for (const o of new Set(p.orgUnitIds)) await tx`insert into memberships (user_id, org_unit_id) values (${id}, ${o})`;
    }
    // #681(로컬 10/26 15:33 본부장 사례): 소속에서 빠지면 그곳의 장이 비는데 알 길이 없었음 → 새 장을 같이 정하거나, 빈 곳을 돌려줘 화면이 알림
    const ledBefore = p.teamIds ? (await tx<{ team_id: string }[]>`select team_id from team_members where user_id = ${id} and is_lead`).map((r) => r.team_id) : [];
    const sp = await import('./spaces');
    if (p.teamIds) {
      const move = () => import('./teams').then((m) => m.setUserTeams(tx, tenantOf(actor), id, p.teamIds!, p.primaryTeamId ?? null));
      // #216 팀 기본 공간이 살아 있으므로 — 관리자가 아니면 소속을 바꿔도 공간은 그대로(개인 예외로 고정)
      if (isAdmin(actor)) await move(); else await sp.keepSpaces(tx, tenantOf(actor), [id], actor.id, move);
      await (await import('./deptGroup')).assertGroupMembers(tx, tenantOf(actor), { userId: id }); // #193 '부서는 묶음만': 묶음 부서에는 장만
    }
    if (p.spaces && Object.keys(p.spaces).length) {
      if (!isAdmin(actor)) throw forbidden('쓰는 공간은 대표·관리자만 바꿉니다');
      const [r] = await tx<{ role: string }[]>`select role from users where id = ${id}`;
      if (['owner', 'admin'].includes(r.role)) throw badRequest('관리자는 켠 공간을 모두 씁니다');
      const spaces = await sp.setSpaceChoice(tx, tenantOf(actor), id, p.spaces, actor.id);
      await audit(tx, actor.id, 'space.member', 'user', id, { spaces, choice: p.spaces }, ip);
    }
    if (p.siteIds) {
      const [t] = await tx<{ tenant: string; is_demo: boolean }[]>`select tenant, coalesce(is_demo, false) as is_demo from users where id = ${id}`;
      if (p.siteIds.length && (t.tenant !== tenantOf(actor) || t.is_demo)) throw badRequest('심사용 계정에는 담당 현장을 정하지 않습니다');
      await (await import('./sites')).setUserSites(tx, tenantOf(actor), id, p.siteIds);
    }
    for (const nl of p.newLeads ?? []) {
      const [tm] = await tx<{ id: string }[]>`select id from teams where id = ${nl.teamId} and tenant = ${tenantOf(actor)} and not archived`;
      const [nu] = await tx<{ id: string }[]>`select id from users where id = ${nl.userId} and tenant = ${tenantOf(actor)} and status = 'active'`;
      if (!tm || !nu) throw badRequest('새 장으로 정할 수 없는 사람·조직입니다');
      await tx`update team_members set is_lead = false where team_id = ${nl.teamId} and user_id <> ${nl.userId}`; // 단위마다 장 1명
      await tx`insert into team_members (team_id, user_id, is_lead) values (${nl.teamId}, ${nl.userId}, true) on conflict (team_id, user_id) do update set is_lead = true`;
      await tx`update team_members m set is_primary = true where m.team_id = ${nl.teamId} and m.user_id = ${nl.userId} and not exists (select 1 from team_members x where x.user_id = m.user_id and x.is_primary)`;
      await tx`insert into chat_members (room_id, user_id) select r.id, ${nl.userId} from chat_rooms r where r.team_id = ${nl.teamId} on conflict do nothing`;
    }
    const leadless = ledBefore.length ? await tx<{ id: string; name: string; kind: string }[]>`select t.id, t.name, t.kind from teams t where t.id = any(${ledBefore}::uuid[]) and not t.archived
      and not exists (select 1 from team_members m join users x on x.id = m.user_id and x.status = 'active' where m.team_id = t.id and m.is_lead) order by t.name` : [];
    if (p.orgUnitIds || p.role) await syncDemoFlag(tx, [id]);
    // 비활성·퇴사·권한 변경 시 기존 세션 즉시 차단
    if ((p.status && p.status !== 'active') || p.role || p.orgUnitIds) {
      if (p.status && p.status !== 'active') {
        await tx`update sessions set revoked_at = now() where user_id = ${id} and revoked_at is null`;
        await tx`update push_subscriptions set disabled_at = now() where user_id = ${id} and disabled_at is null`;
        await tx`update invitations set revoked_at = now() where user_id = ${id} and accepted_at is null and revoked_at is null`;
        await tx`update google_calendar_links set status = 'paused' where user_id = ${id}`;
      }
    }
    await audit(tx, actor.id, 'user.update', 'user', id, { before: { role: cur.role, status: cur.status }, change: p, ...(leadless.length ? { leadless: leadless.map((l) => l.name) } : {}) }, ip);
    return { ok: true, leadless };
  });
}

/**
 * 로컬 11/21: 사용자·권한의 [초대 취소] — 잘못 보낸 초대를 화면에서 거둔다. 아직 가입하지 않은(초대됨) 사람만.
 * 보낸 초대 링크를 모두 취소하고 사람은 사용 중지(목록에는 '초대 취소됨')로 둔다 — 지우지 않음(업무 담당 등 남은 기록 보존, 같은 이메일로 다시 초대 가능). 감사 기록 user.invite_cancel
 */
export async function cancelInvite(actor: SessionUser, userId: string, ip: string | null) {
  await (await import('./menuPerms')).requireMenu(actor, 'admin_users', 'edit');
  const sql = db();
  await assertHomeUser(actor, userId, sql);
  return sql.begin(async (tx) => {
    const [u] = await tx<{ status: string; email: string }[]>`select status, email from users where id = ${userId} for update`;
    if (!u || u.status !== 'invited') throw badRequest('초대 대기 중인 사람만 초대를 취소할 수 있습니다');
    const revoked = await tx`update invitations set revoked_at = now() where user_id = ${userId} and accepted_at is null and revoked_at is null returning id`;
    await tx`update users set status = 'disabled', updated_at = now() where id = ${userId}`;
    await audit(tx, actor.id, 'user.invite_cancel', 'user', userId, { email: u.email, revoked: revoked.length }, ip);
    return { ok: true, revoked: revoked.length };
  });
}

export async function createPasswordReset(actor: SessionUser, userId: string, ip: string | null) {
  await (await import('./menuPerms')).requireMenu(actor, 'admin_users', 'edit');
  const sql = db();
  await assertHomeUser(actor, userId, sql);
  const [u] = await sql<{ status: string; role: Role }[]>`select status, role from users where id = ${userId}`;
  if (!u || u.status !== 'active') throw badRequest('활성 사용자만 비밀번호를 재설정할 수 있습니다');
  if (u.role === 'owner' && actor.role !== 'owner') throw forbidden('대표 계정은 대표만 재설정할 수 있습니다');
  const token = newToken();
  await sql`insert into password_resets (token_hash, user_id, created_by, expires_at) values (${sha256(token)}, ${userId}, ${actor.id}, now() + interval '24 hours')`;
  await audit(sql, actor.id, 'user.password_reset_link', 'user', userId, {}, ip);
  return { path: `/reset/${token}` };
}

export async function usePasswordReset(token: string, password: string) {
  if (password.length < 8) throw badRequest('비밀번호는 8자 이상이어야 합니다');
  const sql = db();
  return sql.begin(async (tx) => {
    const [r] = await tx`select * from password_resets where token_hash = ${sha256(token)} for update`;
    if (!r || r.used_at || new Date(r.expires_at) < new Date()) throw badRequest('사용할 수 없는 링크입니다');
    await tx`update users set password_hash = ${await hashPassword(password)}, updated_at = now() where id = ${r.user_id} and status = 'active'`;
    await tx`update password_resets set used_at = now() where token_hash = ${r.token_hash}`;
    await tx`update sessions set revoked_at = now() where user_id = ${r.user_id} and revoked_at is null`;
    await audit(tx, r.user_id, 'user.password_reset', 'user', r.user_id, {});
    return { ok: true };
  });
}

export const orgUnitInput = z.object({
  name: z.string().trim().min(1).max(60),
  type: z.enum(['hq', 'department', 'branch', 'site']),
  parentId: zUuid.nullable().optional(),
  brandId: z.enum(['dagym', 'hilink', 'bodylab']).nullable().optional(),
  active: z.boolean().optional(),
  sort: z.number().int().optional(),
  /** 앱 심사용 격리 조직: 최상위만. 소속 직원은 이 조직 밖을 전혀 볼 수 없고, 대표·본사 화면에도 섞이지 않는다 */
  isDemo: z.boolean().optional(),
});

export async function createOrgUnit(actor: SessionUser, i: z.infer<typeof orgUnitInput>, ip: string | null) {
  await (await import('./menuPerms')).requireMenu(actor, 'ops', 'edit');
  const sql = db();
  if (i.isDemo && i.parentId) throw badRequest('앱 심사용 격리 조직은 최상위(상위 조직 없음)로만 만들 수 있습니다');
  if (i.isDemo && tenantOf(actor) !== 'default') throw badRequest('격리 조직은 만들 수 없습니다');
  if (i.parentId) await assertHomeUnit(actor, i.parentId, sql);
  const tn = i.isDemo ? 'demo' : tenantOf(actor);
  return sql.begin(async (tx) => {
    const [o] = await tx<{ id: string }[]>`
      insert into org_units (parent_id, brand_id, type, name, sort, is_demo, tenant) values (${i.parentId ?? null}, ${i.brandId ?? null}, ${i.type}, ${i.name}, ${i.sort ?? 0}, ${!!i.isDemo}, ${tn})
      returning id`;
    await tx`insert into calendars (type, org_unit_id, name, color, tenant) values ('org_unit', ${o.id}, ${i.name + ' 일정'},
      ${i.brandId === 'dagym' ? '#ea580c' : i.brandId === 'hilink' ? '#2563eb' : i.brandId === 'bodylab' ? '#16a34a' : '#475569'}, ${tenantOf(actor)})`; // 범용화 S-02: 다른 회사가 만든 조직의 캘린더가 'default' 로 들어가지 않게(기본 회사는 예전과 같은 값)
    await audit(tx, actor.id, 'org.create', 'org_unit', o.id, i, ip);
    return { id: o.id };
  });
}

export async function updateOrgUnit(actor: SessionUser, id: string, i: Partial<z.infer<typeof orgUnitInput>>, ip: string | null) {
  await (await import('./menuPerms')).requireMenu(actor, 'ops', 'edit');
  const sql = db();
  if (i.parentId === id) throw badRequest('자기 자신을 상위 조직으로 지정할 수 없습니다');
  await assertHomeUnit(actor, id, sql);
  if (i.parentId) await assertHomeUnit(actor, i.parentId, sql);
  if (i.isDemo !== undefined && tenantOf(actor) !== 'default') throw badRequest('격리 조직은 만들 수 없습니다');
  if (i.parentId) {
    const cyc = await sql`with recursive d as (select id from org_units where id = ${id} union select c.id from org_units c join d on c.parent_id = d.id)
      select 1 from d where id = ${i.parentId}`;
    if (cyc.length) throw badRequest('하위 조직 아래로 옮길 수 없습니다');
  }
  const set: Record<string, unknown> = {};
  if (i.name !== undefined) set.name = i.name;
  if (i.type !== undefined) set.type = i.type;
  if (i.parentId !== undefined) set.parent_id = i.parentId;
  if (i.brandId !== undefined) set.brand_id = i.brandId;
  if (i.active !== undefined) set.active = i.active;
  if (i.sort !== undefined) set.sort = i.sort;
  if (i.isDemo !== undefined) {
    const [cur] = await sql<{ parent_id: string | null }[]>`select parent_id from org_units where id = ${id}`;
    const parent = i.parentId !== undefined ? i.parentId : cur?.parent_id;
    if (i.isDemo && parent) throw badRequest('앱 심사용 격리 조직은 최상위(상위 조직 없음)로만 지정할 수 있습니다');
    if (i.isDemo) { const kids = await sql`select 1 from org_units where parent_id = ${id} limit 1`; if (kids.length) throw badRequest('하위 조직이 있는 조직은 격리 조직으로 바꿀 수 없습니다'); }
    set.is_demo = i.isDemo;
  }
  if (!Object.keys(set).length) return { ok: true };
  await sql.begin(async (tx) => {
    if (set.is_demo !== undefined) { await tx`update org_units set is_demo = ${set.is_demo as boolean}, tenant = ${set.is_demo ? 'demo' : 'default'} where id = ${id}`; delete set.is_demo; await syncDemoFlag(tx, (await tx<{ user_id: string }[]>`select user_id from memberships where org_unit_id = ${id}`).map((r) => r.user_id)); if (!Object.keys(set).length) { await audit(tx, actor.id, 'org.update', 'org_unit', id, i, ip); return; } }
    await tx`update org_units set ${tx(set as never, ...(Object.keys(set) as never[]))} where id = ${id}`;
    if (i.name) await tx`update calendars set name = ${i.name + ' 일정'} where org_unit_id = ${id}`;
    await audit(tx, actor.id, 'org.update', 'org_unit', id, i, ip);
  });
  return { ok: true };
}

/** 조직·사용자 디렉터리 (배정 후보). 관리자는 전체, 그 외는 접근 가능한 조직의 구성원 + 관리자 */
export async function directory(u: SessionUser, sql: Sql = db()) {
  const units = await accessibleUnitIds(u, sql);
  const sc = await teamScope(u, sql); // 로컬 10/19: 격리 팀 구성원에게 사람 = 같은 팀 + 대표·관리자 + 본인
  // P2 조직 개편(대표 10/26 '하위 → 상위 직원에게 업무 요청'): 격리 팀원도 위 단위(부서·사업부·본사)의 장에게는 업무를 요청할 수 있게 사람 목록에 —
  // 그 업무만 함께 보고(요청자·담당자), 위 단위의 다른 업무·사람은 그대로 안 보인다
  const upLeads = sc.isolated ? (await sql<{ id: string }[]>`with recursive up as (
      select t.parent_id as id from team_members m join teams t on t.id = m.team_id where m.user_id = ${u.id} and t.isolated and not t.archived and t.parent_id is not null
      union select p.parent_id from teams p join up on p.id = up.id where p.parent_id is not null and not p.archived
    ) select distinct lm.user_id as id from team_members lm join teams lt on lt.id = lm.team_id
      where lm.is_lead and not lt.archived and lt.tenant = ${tenantOf(u)} and lm.team_id in (select id from up)`).map((r) => r.id) : [];
  const orgUnits = await sql`select id, parent_id, brand_id, type, name, active, sort from org_units
    where id = any(${units ?? []}::uuid[]) order by sort, name`;
  const users = await sql`
    select u.id, u.name, u.title, u.title_short, u.role, u.email, u.is_demo,
      coalesce(array_agg(m.org_unit_id) filter (where m.org_unit_id is not null), '{}') as org_unit_ids
    from users u left join memberships m on m.user_id = u.id
    where u.status = 'active' and u.tenant = ${tenantOf(u)} and (u.role in ('owner','admin') or u.id = ${u.id} or u.id = any(${sc.mates}::uuid[]) or u.id = any(${upLeads}::uuid[])
      or exists (select 1 from memberships mm where mm.user_id = u.id and mm.org_unit_id = any(${units ?? []}::uuid[])))
    group by u.id order by u.name`;
  // 브랜드(다짐·하이링크·바디랩)는 기존 회사 전용 — 다른 회사에는 보이지 않게(AI·음성 단어에도 섞이지 않음)
  const brands = tenantOf(u) === 'default' ? await sql`select id, name, color from brands order by sort` : [];
  // #212 담당 현장: 현장 목록이 있는 회사만 — 사람마다 site_ids(표시·담당 후보 정렬용, 보는 범위는 그대로)
  const { tenantSites, userSiteIds } = await import('./sites');
  const sites = u.isDemo ? [] : await tenantSites(tenantOf(u), sql);
  const sm = sites.length ? await userSiteIds(tenantOf(u), sql) : new Map<string, string[]>();
  const hq = await hqPeople(u, users.map((x) => x.id as string), sql);
  return { brands, orgUnits, users: users.map((x) => ({ ...x, site_ids: sm.get(x.id as string) ?? [] })), ...hq,
    askUsers: hq.askUsers.map((x) => ({ ...x, site_ids: sm.get(x.id) ?? [] })), sites, accessibleUnitIds: units, isAdmin: isAdmin(u) };
}

/**
 * 대표 12/04 '현장 직원이 본사 직원에게 업무를 요청할 수 있게 — 단, 본사 직원의 업무는 볼 수 없음':
 *  - askUsers: 내 사람 목록(users)에 없는 본사 사람을 **업무 담당자 고르기 전용**으로 따로 내려 준다(이름·직책·역할만 — 메일·소속 없음).
 *    users 는 그대로라 메시지·일정·자료의 사람 고르기에는 섞이지 않고, 그 사람의 업무·업무량도 그대로 안 보인다(업무 보기 조건·/api/availability 는 건드리지 않음).
 *  - hqIds: 본사 사람 id(업무 줄의 '본사 요청'·'본사에 요청' 표시용) — 이름이 이미 보이는 사람들뿐이라 새로 드러나는 것은 없다.
 * 본사 사람 = ① 본사(kind='hq') 부서 구성원 ② 조직(지점)을 여러 곳 쓰는 회사의 본사 조직(type='hq') 구성원 ③ ①②가 있는 회사의 대표·관리자.
 * 조직이 하나뿐인 회사는 모두가 그 본사 조직 소속이라 ②를 쓰면 격리 팀에게 회사 전원이 보이므로 ①만 쓴다. 본사·현장 구분이 없는 회사는 둘 다 빈 목록.
 */
async function hqPeople(u: SessionUser, shown: string[], sql: Sql) {
  if (u.isDemo) return { hqIds: [] as string[], askUsers: [] as { id: string; name: string; title: string | null; role: string }[] };
  const t = tenantOf(u);
  const rows = await sql<{ id: string; name: string; title: string | null; role: string; member: boolean }[]>`
    with hq_team as (select hm.user_id from team_members hm join teams ht on ht.id = hm.team_id where ht.kind = 'hq' and not ht.archived and ht.tenant = ${t}),
      hq_unit as (select mh.user_id from memberships mh join org_units oh on oh.id = mh.org_unit_id
        where oh.type = 'hq' and oh.tenant = ${t} and oh.active and not oh.is_demo
          and (select count(*) from org_units o2 where o2.tenant = ${t} and o2.active and not o2.is_demo) > 1)
    select u.id, u.name, u.title, u.role, (u.id in (select user_id from hq_team) or u.id in (select user_id from hq_unit)) as member
    from users u where u.status = 'active' and u.tenant = ${t} and not u.is_demo
      and (u.id in (select user_id from hq_team) or u.id in (select user_id from hq_unit)
        or (u.role in ('owner', 'admin') and (exists (select 1 from hq_team) or exists (select 1 from hq_unit))))
    order by u.name`;
  const seen = new Set(shown);
  return { hqIds: rows.map((r) => r.id), askUsers: isAdmin(u) ? [] : rows.filter((r) => !seen.has(r.id)).map(({ id, name, title, role }) => ({ id, name, title, role })) };
}

/** 체험(격리) 계정 표시: 대표·본사 관리자가 아니고, 소속이 모두 격리 조직이면 is_demo — 화면·API 에서 그 조직 밖이 전혀 안 보인다 */
export async function syncDemoFlag(tx: Sql, userIds: string[]) {
  if (!userIds.length) return;
  await tx`update users u set is_demo = (u.role not in ('owner','admin')
      and exists (select 1 from memberships m join org_units o on o.id = m.org_unit_id where m.user_id = u.id and o.is_demo)
      and not exists (select 1 from memberships m join org_units o on o.id = m.org_unit_id where m.user_id = u.id and not o.is_demo))
    where u.id = any(${userIds}::uuid[])`;
  // V15: 체험 격리는 기본 회사 안에서만 — 표시가 바뀌면 회사(tenant)도 따라간다
  await tx`update users set tenant = case when is_demo then 'demo' else 'default' end where id = any(${userIds}::uuid[]) and tenant in ('default','demo')`;
}

/** 관리 화면에서 다룰 수 있는 회사: 기본 회사 관리자는 체험(격리) 조직까지 */
export const homeTenants = (u: SessionUser) => (tenantOf(u) === 'default' ? ['default', 'demo'] : [tenantOf(u)]);
export async function assertHomeUnit(u: SessionUser, unitId: string, sql: Sql = db()) {
  const [o] = await sql<{ tenant: string }[]>`select tenant from org_units where id = ${unitId}`;
  if (!o || !homeTenants(u).includes(o.tenant)) throw notFound('조직이 없습니다');
}
export async function assertHomeUser(u: SessionUser, userId: string, sql: Sql = db()) {
  if (!isUuid(userId)) throw notFound('사용자가 없습니다'); // 모양이 틀린 주소 값 → DB 형 변환 오류(500) 대신 404
  const [o] = await sql<{ tenant: string }[]>`select tenant from users where id = ${userId}`;
  if (!o || !homeTenants(u).includes(o.tenant)) throw notFound('사용자가 없습니다');
}
