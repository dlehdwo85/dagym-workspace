import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { hmac } from './crypto';
import { db } from './db';
import { HttpError } from './errors';
import { INTRO_MAIL_COPY, INTRO_MAIL_KEEP_DAYS } from './introMailCopy';
import { SITE } from './landingPages';
import { appUrl, mailConfigured, mailDevMode, mailHtml, mailText, sendMail } from './mail';

/**
 * 대표 12/31 "메일로 그냥 워크인 안내와 가입 경로를 안내하고 가입하면 우리가 전화를 통해 가입할 수 있도록 돕도록 합니다":
 * 소개 화면 문의 구역에서 이메일을 남기고 동의한 사람에게 소개 메일을 1통만 보낸다(입찰 기능·그 요금은 쓰지 않음).
 * - 광고성 정보(정보통신망법 제50조): 받는 사람이 광고 수신에 따로 동의 · 제목 맨 앞 (광고) · 전송자 이름·전화·메일·주소 · 로그인 없이 한 번에 수신 거부 · 동의한 날과 사실을 메일에 적음(처리 결과 알림).
 * - 1통으로 끝나고 30일 뒤 주소를 지우므로 2년마다 다시 확인할 동의가 남지 않는다. 그 30일 동안은 같은 사람에게 다시 보내지 않고(남의 주소를 적는 장난), 수신 거부한 사람은 계속 막는다.
 * - 같은 사람인지·수신 거부 링크는 모두 addrKey 하나로: 링크가 저장된 줄에 기대지 않아 30일 뒤 줄이 지워진 다음에 눌러도 거부가 남는다.
 * - 전송자 정보나 메일 발송 설정이 비면 양식을 보이지 않고 받지도 않는다.
 */
const PER_IP_HOUR = 5; const PER_DAY = 200;
export const introMailInput = z.object({
  email: z.string().trim().toLowerCase().max(120).email('이메일 주소를 확인해 주세요'),
  privacy: z.literal(true, { errorMap: () => ({ message: '개인정보 수집·이용에 동의해 주세요' }) }),
  ad: z.literal(true, { errorMap: () => ({ message: '광고성 정보 수신에 동의해 주세요' }) }),
});

function sender() {
  const e = process.env;
  const s = { name: e.COMPANY_NAME, phone: e.COMPANY_PHONE, address: e.COMPANY_ADDRESS, email: e.SUPPORT_EMAIL || e.COMPANY_PRIVACY_EMAIL };
  return s.name && s.phone && s.address && s.email ? (s as { [K in keyof typeof s]: string }) : null;
}
/** 보낼 준비가 됐으면 전송자 이름(동의 문구에 씀), 아니면 null */
export const introMailSender = () => (mailConfigured() || mailDevMode() ? sender()?.name ?? null : null);

/** 받는 사람 하나에 값 하나 — 별칭(+뒤, 지메일의 점)은 같은 사람으로. 서버 비밀값을 써서 이메일 목록과 맞춰 볼 수 없게 */
export function addrKey(email: string) {
  const at = email.lastIndexOf('@'); let name = email.slice(0, at).split('+')[0]; let host = email.slice(at + 1);
  if (host === 'googlemail.com') host = 'gmail.com';
  if (host === 'gmail.com') name = name.replace(/\./g, '');
  return hmac(`intro_mail:${name}@${host}`);
}
/** 수신 거부 링크 값 = addrKey + 서명(다른 사람 것을 지어낼 수 없게) */
const unsubToken = (key: string) => `${key}.${hmac(`intro_mail_unsub:${key}`)}`;
function keyOf(token: string) {
  const [key, sig] = token.split('.'); if (!key || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(hmac(`intro_mail_unsub:${key}`));
  return a.length === b.length && timingSafeEqual(a, b) ? key : null;
}
const kday = (d: Date) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' }).format(d);
const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
/** 요금은 소개 화면·결제 화면과 같은 값(업무 요금표 첫 구간)에서 — 못 읽으면 숫자 없이 */
async function priceLine() {
  const { aiPlanMatrix, publicAiPlans } = await import('./aiLimits');
  const w = await aiPlanMatrix().then((m) => publicAiPlans(m).plans.find((p) => p.code === 'w_work')).catch(() => null);
  const b = w?.bands?.[0]; const per = w?.bands?.find((x) => x.perUserKrw); // 51인부터는 1인 금액 × 인원
  return `${b ? `유료 업무 요금제는 ${b.label} 월 ${won(b.krw)}부터이며 인원 구간별 정액${per ? `이고, ${per.label.replace('~', '')}부터는 1인당 월 ${won(per.perUserKrw!)}입니다` : '입니다'}(부가세 포함).` : '유료 업무 요금제는 인원에 따라 다릅니다.'} 영업·마케팅 공간은 따로 상담한 뒤에 엽니다.`;
}

export async function introMail(token: string, agreedAt: Date) {
  const s = sender(); if (!s) throw new HttpError(503, 'not_ready', '지금은 소개 메일을 보낼 수 없습니다');
  const title = '워크인 안내 — 회사 업무·일정·결재 도구, 승인 뒤 14일 무료 체험';
  const button = { label: '14일 무료 체험 신청', url: `${SITE}/signup?utm_source=intro_mail&utm_medium=email&utm_campaign=intro` };
  const lines = [
    `안녕하세요. 업무 도구 '워크인'을 운영하는 ${s.name}입니다.`, '',
    '워크인은 회사의 업무·일정·결재를 함께 관리하는 업무 도구입니다. 컴퓨터와 휴대폰에서 같은 계정으로 씁니다.', '',
    '무료 체험은 이렇게 신청합니다.',
    '1. 아래 [14일 무료 체험 신청]을 누르고 회사 이름과 연락받을 전화번호를 남깁니다.',
    '2. 24시간 안에 남겨 주신 번호로 연락드려, 가입과 처음 설정을 전화로 도와드립니다.',
    '3. 승인되면 14일 동안 업무 공간을 무료로 써 보실 수 있습니다. 체험을 신청할 때 카드 등록은 필요 없습니다.', '',
    await priceLine(), '',
    `${kday(agreedAt)} 워크인 소개 화면에서 신청하신 광고성 정보 수신 동의가 처리되어 이 메일을 한 번 보내 드립니다. 이메일 주소는 신청한 날부터 ${INTRO_MAIL_KEEP_DAYS}일 뒤, 수신을 거부하시면 바로 지웁니다.`,
    `전송자: ${s.name} | 전화: ${s.phone} | 이메일: ${s.email} | 주소: ${s.address}`,
    '수신을 원하지 않으시면 아래 “무료 수신 거부” 옆 주소를 눌러 주세요. To stop receiving promotional emails, click the Unsubscribe link below.',
  ];
  const links = [{ label: '무료 수신 거부(Unsubscribe)', url: `${appUrl()}/api/public/intro-mail/unsubscribe?t=${encodeURIComponent(token)}` }];
  return { subject: `(광고) ${title}`, text: mailText(title, lines, button, links), html: mailHtml(title, lines, button, links) };
}

/** 신청 → 바로 1통. 이미 신청했거나 거부한 주소면 보내지 않지만 답 내용은 같게 */
export async function requestIntroMail(i: z.infer<typeof introMailInput>, ip: string | null) {
  const from = introMailSender();
  if (!from) throw new HttpError(503, 'not_ready', '지금은 소개 메일을 보낼 수 없습니다. 메일이나 전화로 문의해 주세요.');
  const s = db(); const who = ip ?? '알 수 없음'; // 접속 주소가 없어도 한 시간 한도가 걸리게
  const key = addrKey(i.email);
  // 한도 검사와 저장을 한 번에(겹친 신청이 함께 통과하지 않게 차례로)
  const row = await s.begin(async (t) => {
    await t`select pg_advisory_xact_lock(hashtext('intro_mail'))`;
    const [{ mine, all }] = await t<{ mine: number; all: number }[]>`select coalesce(sum(tries) filter (where created_ip = ${who} and created_at > now() - interval '1 hour'), 0)::int mine,
      coalesce(sum(tries) filter (where created_at > now() - interval '1 day'), 0)::int "all" from intro_mail_requests`;
    if (mine >= PER_IP_HOUR || all >= PER_DAY) throw new HttpError(429, 'too_many', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.');
    // 보내기 전에 '보냄'부터 적음 — 보낸 뒤 저장이 실패하거나 도중에 끊겨도 두 통이 나가지 않게. 발송이 거절된 줄만 다시 신청 가능
    const [r] = await t<{ id: string; created_at: Date }[]>`insert into intro_mail_requests (addr_key, email, consent, created_ip, sent_at)
      values (${key}, ${i.email}, ${`${INTRO_MAIL_COPY.privacy}\n${INTRO_MAIL_COPY.ad(from)}`}, ${who}, now())
      on conflict (addr_key) do update set email = excluded.email, consent = excluded.consent, created_ip = excluded.created_ip, created_at = now(), sent_at = now(), failed_at = null, tries = intro_mail_requests.tries + 1
        where intro_mail_requests.unsubscribed_at is null and intro_mail_requests.failed_at is not null
      returning id, created_at`;
    return r;
  });
  if (!row) return { ok: true };
  const m = await introMail(unsubToken(key), row.created_at);
  try { await sendMail(i.email, m.subject, m.text, m.html); } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    // 발송 서비스가 거절한 것만 실패 — 응답이 늦거나 끊긴 것은 이미 나갔을 수 있어 보낸 것으로 봄(두 번 보내지 않게)
    if (why.startsWith('메일 발송 실패 (')) {
      await s`update intro_mail_requests set sent_at = null, failed_at = now() where id = ${row.id}`;
      console.error('[intro-mail]', why.slice(0, 200));
      throw new HttpError(502, 'mail_failed', '메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  }
  return { ok: true };
}

/** 수신 거부: 주소·접속 주소·동의 기록은 바로 지우고 addr_key 와 처리 시각만 남김. 30일이 지나 줄이 없어도 거부가 남게 새로 넣음 */
export async function unsubscribeIntroMail(token: string) {
  const key = keyOf(token); if (!key) return { ok: false, sender: null, day: null };
  const [r] = await db()<{ at: Date }[]>`insert into intro_mail_requests (addr_key, unsubscribed_at) values (${key}, now())
    on conflict (addr_key) do update set email = null, created_ip = null, consent = '', tries = 1, failed_at = null, unsubscribed_at = coalesce(intro_mail_requests.unsubscribed_at, now()) returning unsubscribed_at as at`;
  return { ok: true, sender: sender()?.name ?? '워크인', day: kday(r.at) };
}
/** 정기 실행: 신청한 지 30일 지난 줄을 지움(수신 거부한 줄은 주소가 이미 없고, 계속 막으려고 남김) */
export async function introMailCleanup() {
  const r = await db()`delete from intro_mail_requests where unsubscribed_at is null and created_at < now() - make_interval(days => ${INTRO_MAIL_KEEP_DAYS}) returning id`;
  return { deleted: r.length };
}
/** 플랫폼 운영 › 가입 흐름: 최근 30일 신청·발송·수신 거부·체험 가입(utm_source = intro_mail) */
export async function introMailStats() {
  const s = db();
  const [c] = await s<{ sent: number; unsubscribed: number }[]>`select count(*) filter (where sent_at is not null)::int sent, count(*) filter (where unsubscribed_at is not null)::int unsubscribed from intro_mail_requests where created_at > now() - make_interval(days => ${INTRO_MAIL_KEEP_DAYS})`;
  const [t] = await s<{ signups: number }[]>`select count(*)::int signups from tenants where kind = 'company' and signup_utm->>'source' = 'intro_mail' and created_at > now() - make_interval(days => ${INTRO_MAIL_KEEP_DAYS})`;
  return { days: INTRO_MAIL_KEEP_DAYS, ...c, signups: t.signups };
}
