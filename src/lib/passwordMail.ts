// #266(데스크톱 12/09 [로컬요청]): 카카오·네이버·구글로 가입한 직원은 비밀번호가 없어 아이폰 앱(이메일 로그인만)에 들어갈 수 없었음 →
// 스스로 [비밀번호 만들기·재설정 메일 받기]. 계정이 있든 없든 같은 답(계정 있음 여부를 알려 주지 않음), 메일·IP 횟수 제한, 감사 기록 auth.password_mail.
// 링크는 관리자가 만드는 재설정 링크와 같은 /reset/<토큰>(password_resets, 만든 사람 없음 = 본인 요청).
import { db, type Sql } from './db';
import { HttpError } from './errors';
import { newToken, sha256 } from './crypto';
import { audit } from './log';
import { appUrl, mailConfigured, mailDevMode, sendFramedMail } from './mail';

export const PASSWORD_MAIL_MSG = '메일을 보냈습니다. 받은편지함(없으면 스팸함)에서 [비밀번호 만들기]를 눌러 주세요. 링크는 24시간 동안 쓸 수 있습니다.';
const LIMIT = { emailPerHour: 3, ipPerHour: 10 };

/** 본인용 비밀번호 만들기 링크 — 예전에 본인이 받은 안 쓴 링크는 끔(마지막 메일의 링크만 유효) */
export async function selfPasswordLink(sql: Sql, userId: string, hours = 24) {
  await sql`update password_resets set expires_at = now() where user_id = ${userId} and created_by is null and used_at is null and expires_at > now()`;
  const token = newToken();
  await sql`insert into password_resets (token_hash, user_id, created_by, expires_at) values (${sha256(token)}, ${userId}, null, now() + make_interval(hours => ${hours}))`;
  return { token, url: `${appUrl()}/reset/${token}` };
}

export async function requestPasswordMail(email: string, ip: string | null, client: 'web' | 'android' | 'ios' = 'web') {
  if (!mailConfigured() && !mailDevMode()) throw new HttpError(503, 'mail_not_configured', '지금은 메일을 보낼 수 없습니다. 회사 관리자에게 재설정 링크를 요청하세요.');
  const sql = db();
  const [{ e, i }] = await sql<{ e: number; i: number }[]>`select
    count(*) filter (where detail->>'email' = ${email})::int e, count(*) filter (where ip is not distinct from ${ip})::int i
    from audit_logs where action = 'auth.password_mail' and created_at > now() - interval '1 hour'`;
  if (e >= LIMIT.emailPerHour || i >= LIMIT.ipPerHour) throw new HttpError(429, 'too_many', '요청이 너무 많습니다. 1시간 뒤 다시 시도해 주세요. 메일이 안 오면 스팸함을 확인해 주세요.');
  const [u] = await sql<{ id: string; has_pw: boolean; social: boolean }[]>`select u.id, u.password_hash is not null as has_pw,
    exists (select 1 from user_identities x where x.user_id = u.id) as social
    from users u join tenants t on t.id = u.tenant
    where lower(u.email) = ${email} and u.status = 'active' and not coalesce(u.signup_pending, false) and t.status = 'active' and u.deleted_at is null`;
  let devLink: string | undefined;
  if (u) {
    const { token, url } = await selfPasswordLink(sql, u.id);
    const r = await sendFramedMail(email, u.has_pw ? '비밀번호 재설정' : '비밀번호 만들기', [
      u.has_pw ? '아래 [비밀번호 만들기]를 눌러 새 비밀번호를 정하세요(24시간 유효).' : '아래 [비밀번호 만들기]를 눌러 비밀번호를 정하세요(24시간 유효).',
      ...(u.social ? ['카카오·네이버·구글로 가입하셨다면 지금까지 비밀번호가 없었습니다. 여기서 만들면 아이폰 앱에서 이 이메일과 비밀번호로 로그인할 수 있습니다(소셜 로그인도 그대로 됩니다).'] : []),
      '', '본인이 요청하지 않았다면 이 메일을 무시하세요. 비밀번호는 바뀌지 않습니다.'],
      { label: '비밀번호 만들기', url }, '[워크인] 비밀번호 만들기·재설정').catch(() => 'failed' as const);
    if (r === 'dev') devLink = `/reset/${token}`;
  }
  await audit(sql, u?.id ?? null, 'auth.password_mail', 'user', u?.id ?? null, { email, client, sent: !!u }, ip);
  return { ok: true, message: PASSWORD_MAIL_MSG, ...(devLink ? { devLink } : {}) };
}
