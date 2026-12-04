import { db } from './db';
import { newToken, sha256 } from './crypto';
import { HttpError, badRequest, forbidden, notFound } from './errors';
import { audit } from './log';
import { appUrl } from './mail';
import { ensurePersonalCalendar, isUuid } from './access';
import { createSession } from './auth';
import type { SessionUser } from './types';

/**
 * #192 (대표 12/04 ⓑ) 검수용 시험 회사 직원으로 비밀번호 없이 들어가는 1회용 로그인 링크.
 * - 만들기: 플랫폼 운영자만(다른 사람·지원 모드 중에는 404). 대상은 '검수용 시험 회사'(tenants.is_test)의 사용 중·초대한 직원만 — 고객사 직원은 404.
 *   플랫폼 운영자 계정·본인에게는 만들지 않는다. 30분 · 한 번만. 토큰 원문은 저장하지 않고(sha256) 감사 기록에도 남기지 않는다.
 * - 쓰기: 링크 주소 뒤 # 조각의 토큰을 화면이 POST 로 보냄(주소창·서버 기록에 토큰이 남지 않게). 세션은 '로그인 유지 끔'(브라우저를 닫으면 끝, 서버 1일).
 *   그 세션은 test_link 표시 — 회사 내보내기·결제·회사/계정 삭제·로그인 수단 바꾸기는 denyTestLink 로 막는다.
 * 고객사 '대신 보기'는 여전히 없다(대표 10/20 — 지원 모드는 고객사 동의가 있을 때만, 읽기 전용). 이 링크는 운영사가 만든 시험 회사에만 열린다.
 */
const LINK_MINUTES = 30;

export async function createTestLoginLink(u: SessionUser, tenant: string, userId: string, ip: string | null) {
  if (!u.platformAdmin || u.support || u.testLink) throw notFound(); // 있는 줄도 모르게
  if (!isUuid(userId)) throw notFound();
  const sql = db();
  const [t] = await sql<{ id: string; name: string; status: string; platform_admin: boolean; is_test: boolean; tstatus: string }[]>`
    select u.id, u.name, u.status, coalesce(u.platform_admin, false) as platform_admin, coalesce(t.is_test, false) as is_test, t.status as tstatus
    from users u join tenants t on t.id = u.tenant where u.id = ${userId} and u.tenant = ${tenant} and u.deleted_at is null`;
  if (!t || !t.is_test || t.tstatus !== 'active') throw notFound('검수용 시험 회사의 직원이 아닙니다');
  if (t.id === u.id || t.platform_admin) throw forbidden('플랫폼 운영자 계정에는 로그인 링크를 만들 수 없습니다');
  if (t.status !== 'active' && t.status !== 'invited') throw badRequest('잠겼거나 퇴사한 계정입니다 — 먼저 잠금을 풀어 주세요');
  const token = newToken();
  const [r] = await sql.begin(async (tx) => {
    // 한 사람에게 살아 있는 링크는 하나만 — 예전에 만든 안 쓴 링크는 바로 끝냄
    await tx`update test_login_links set expires_at = now() where user_id = ${t.id} and used_at is null and expires_at > now()`;
    const rows = await tx<{ expires_at: Date }[]>`insert into test_login_links (id, tenant, user_id, created_by, expires_at)
      values (${sha256(token)}, ${tenant}, ${t.id}, ${u.id}, now() + ${LINK_MINUTES + ' minutes'}::interval) returning expires_at`;
    await audit(tx as never, u.id, 'platform.test_login_link', 'user', t.id, { tenant, minutes: LINK_MINUTES }, ip);
    return rows;
  });
  return { url: `${appUrl()}/test-login#${token}`, expiresAt: r.expires_at, name: t.name };
}

const GONE = '이 로그인 링크는 쓸 수 없습니다(이미 썼거나 30분이 지났습니다). 운영 화면에서 새 링크를 만드세요.';

/** 링크 쓰기 → 그 직원으로 로그인(세션 토큰). 초대만 받은 직원이면 사용 중으로 바꾼다(비밀번호는 정하지 않음) */
export async function consumeTestLoginLink(token: string, ip: string | null, ua: string | null) {
  const sql = db();
  // 무차별 대입 방지(토큰이 길어 사실상 맞힐 수 없지만 로그인과 같은 규칙): 같은 IP 15분 안 실패 20회
  const [f] = await sql<{ c: number }[]>`select count(*)::int c from audit_logs where action = 'auth.test_login_failed' and ip is not distinct from ${ip} and created_at > now() - interval '15 minutes'`;
  if (f.c >= 20) throw new HttpError(429, 'too_many', '시도가 너무 많습니다. 15분 뒤 다시 하세요.');
  const id = sha256(token);
  const out = await sql.begin(async (tx) => {
    const [l] = await tx<{ user_id: string; tenant: string; created_by: string | null }[]>`
      select user_id, tenant, created_by from test_login_links where id = ${id} and used_at is null and expires_at > now() for update`;
    if (!l) return null;
    await tx`update test_login_links set used_at = now(), used_ip = ${ip} where id = ${id}`; // 한 번 열면 끝(아래에서 거절돼도)
    const [t] = await tx<{ id: string; name: string; status: string; platform_admin: boolean; tenant: string; is_test: boolean; tstatus: string }[]>`
      select u.id, u.name, u.status, coalesce(u.platform_admin, false) as platform_admin, u.tenant, coalesce(t.is_test, false) as is_test, t.status as tstatus
      from users u join tenants t on t.id = u.tenant where u.id = ${l.user_id} and u.deleted_at is null`;
    // 만든 뒤 시험 회사 표시를 풀었거나·다른 회사로 옮겼거나·운영자가 됐거나·잠겼으면 쓰지 않음
    if (!t || t.tenant !== l.tenant || !t.is_test || t.tstatus !== 'active' || t.platform_admin || (t.status !== 'active' && t.status !== 'invited')) return { refused: true as const };
    if (t.status === 'invited') { // 초대 수락과 같은 정리(비밀번호 없이) — 열린 초대 링크는 수락한 것으로
      await tx`update users set status = 'active', updated_at = now() where id = ${t.id}`;
      await tx`update invitations set accepted_at = now() where user_id = ${t.id} and accepted_at is null and revoked_at is null`;
      await ensurePersonalCalendar(t.id, t.name, tx as never);
      await audit(tx as never, t.id, 'user.accept_invite', 'user', t.id, { via: 'test_link' }, ip);
    }
    await audit(tx as never, t.id, 'auth.test_login', 'user', t.id, { by: l.created_by, tenant: l.tenant }, ip);
    return { userId: t.id };
  });
  if (!out || 'refused' in out) {
    await audit(sql, null, 'auth.test_login_failed', null, null, { reason: out ? 'refused' : 'gone' }, ip);
    throw new HttpError(410, 'gone', GONE);
  }
  const s = await createSession(out.userId, 'web', ua, { ip, persistent: false });
  try { await sql`update sessions set test_link = true where id = ${sha256(s.token)}`; }
  catch (e) { await sql`update sessions set revoked_at = now() where id = ${sha256(s.token)}`; throw e; } // 표시를 못 달면 세션을 버림(막힌 기능이 열리지 않게)
  return s;
}
