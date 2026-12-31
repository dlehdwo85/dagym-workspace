import { db, type Sql } from './db';
import { notFound } from './errors';
import type { SessionUser } from './types';

/**
 * 마케팅 주간 퍼널(V28 마케팅 운영실 요청) — 숫자만, 개인정보 없음.
 * 가입 회사(회사형, 내부·데모 제외) → 팀 초대 완료(활성 2명 이상) → 실사용(가입 7일 안에 업무 5건 이상 또는 3일 이상 접속).
 * 주 = 서울 기준 월요일 시작. 출처 = 가입 때 남긴 utm_source(없으면 "direct").
 */
export async function funnelStats(weeks = 8) {
  const sql = db();
  const n = Math.min(Math.max(Math.floor(weeks) || 8, 1), 52);
  const rows = await sql<{ week: string; source: string; signups: number; invited: number; active: number; maturing: number }[]>`
    with t as (
      select t.id, t.created_at, coalesce(nullif(t.signup_utm->>'source', ''), 'direct') as source,
        to_char(date_trunc('week', t.created_at at time zone 'Asia/Seoul'), 'YYYY-MM-DD') as week
      from tenants t
      where t.kind = 'company' and t.id not in ('default', 'demo') and t.status <> 'deleted' and not t.is_test
        and t.created_at >= (date_trunc('week', now() at time zone 'Asia/Seoul') - ${`${n - 1} weeks`}::interval) at time zone 'Asia/Seoul'
    ), m as (
      select t.*,
        (select count(*) from users u where u.tenant = t.id and u.status = 'active' and not u.signup_pending) as users,
        (select count(*) from tasks k join users u on u.id = k.created_by where u.tenant = t.id and k.created_at < t.created_at + interval '7 days') as tasks7,
        (select count(distinct d.day) from user_active_days d where d.tenant = t.id and d.day < (t.created_at at time zone 'Asia/Seoul')::date + 7) as days7
      from t
    )
    select week, source, count(*)::int signups, count(*) filter (where users >= 2)::int invited,
      count(*) filter (where tasks7 >= 5 or days7 >= 3)::int active,
      count(*) filter (where created_at > now() - interval '7 days')::int maturing
    from m group by week, source order by week desc, signups desc`;
  const weeksOut = [...new Set(rows.map((r) => r.week))].map((week) => {
    const rs = rows.filter((r) => r.week === week);
    const sum = (k: 'signups' | 'invited' | 'active' | 'maturing') => rs.reduce((s, r) => s + r[k], 0);
    return { week, signups: sum('signups'), invited: sum('invited'), active: sum('active'), maturing: sum('maturing'),
      bySource: rs.map(({ source, signups, invited, active, maturing }) => ({ source, signups, invited, active, maturing })) };
  });
  const total = { signups: 0, invited: 0, active: 0 };
  for (const w of weeksOut) { total.signups += w.signups; total.invited += w.invited; total.active += w.active; }
  const bidAlerts = await (await import('./bidAlerts')).bidAlertStats(30).catch(() => null); // #949 입찰 공고 아침 메일 구독·열람·체험 전환
  const introMail = await (await import('./introMail')).introMailStats().catch(() => null); // 대표 12/31 소개 메일 1통
  return { generatedAt: new Date().toISOString(), steps: await stepStats(30), byPage: await pageStats(30), bidAlerts, introMail, weeks: n, definition: { invited: '활성 사용자 2명 이상', active: '가입 7일 안 업무 5건 이상 또는 3일 이상 접속', maturing: '가입 7일이 안 지나 실사용 판정 진행 중' }, total, byWeek: weeksOut };
}

export async function platformFunnel(u: SessionUser, weeks?: number) {
  if (!u.platformAdmin) throw notFound();
  return funnelStats(weeks);
}

/** 읽기 전용 토큰(FUNNEL_STATS_TOKEN) — 없으면 API 자체가 없음(404) */
export function funnelTokenOk(header: string | null) {
  const want = process.env.FUNNEL_STATS_TOKEN;
  if (!want || want.length < 16) return null;
  if (!header?.startsWith('Bearer ')) return false;
  const got = header.slice(7);
  if (got.length !== want.length) return false;
  let d = 0; for (let i = 0; i < got.length; i++) d |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return d === 0;
}

// ---------------- 로봇·배포 점검은 세지 않음 (대표 12/29 가입 화면 점검) ----------------
// 운영 30일 기록: 소개 화면 방문 855건 중 646건이 배포 개별 주소를 여는 자동 점검, 99건이 검색·AI 수집 로봇이었다
// → 사람 방문과 섞이지 않게 방문(landing-view)·가입 화면 단계(signup-step) 두 길이 같은 판별을 쓴다. 위장한 자동화는 못 잡는다.
/** 로봇·수집기·자동화 낱말. 'Yeti'·'Daum/' 은 낱말로만 — 다음 앱(DaumApps/) 같은 사람 브라우저는 그대로 셈 */
const BOT_UA = /bot|crawl|spider|slurp|scrap|\byeti\b|\bdaum\/|daumoa|headless|phantomjs|puppeteer|playwright|selenium|lighthouse|page ?speed|gtmetrix|pingdom|facebookexternalhit|meta-external|chatgpt-user|oai-search|claude-user|claude-web|anthropic-ai|perplexity-user|vercel-|preview|google-inspectiontool|googleother|mediapartners|apis-google|feedfetcher|ia_archiver/i;
/** 접속 프로그램 표시(User-Agent)가 사람 브라우저로 보이지 않으면 true — 비어 있거나, 브라우저 꼴(Mozilla/…)이 아니거나(curl·스크립트), 로봇 낱말이 있을 때 */
export function botUserAgent(ua: string | null | undefined) {
  const s = (ua ?? '').trim();
  if (!s || !/^(Mozilla|Opera)\/\d/i.test(s)) return true;
  return BOT_UA.test(s.replace(/cubot/gi, '')); // 'CUBOT' 은 휴대폰 상표 — bot 으로 잡지 않게
}
const hostOfUrl = (u: string | null | undefined) => { try { return u ? new URL(u).hostname.toLowerCase() : ''; } catch { return ''; } };
/**
 * 배포마다 생기는 개별 주소 꼴(이름-임의글자-계정.vercel.app) — 계정 이름을 박지 않고 꼴로 본다: 끝이 .vercel.app 이고 앞 이름에 하이픈이 2개 이상.
 * 운영 주소·기본 별칭(이름.vercel.app, 하이픈 1개 이하)·localhost·시험 서버는 해당 없음. 운영 주소로 정해 둔 곳(APP_URL·NEXT_PUBLIC_SITE_URL)이면 꼴이 같아도 셈
 */
export function deployOnlyHost(host: string | null | undefined) {
  const h = (host ?? '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  if (!/^[^.]*-[^.]*-[^.]*\.vercel\.app$/.test(h)) return false;
  return ![process.env.APP_URL, process.env.NEXT_PUBLIC_SITE_URL].some((u) => hostOfUrl(u) === h);
}
/** 방문·가입 화면 단계를 세지 않을 요청 — 로봇 표시이거나, 들어온 주소(Host·Origin·Referer)가 배포 개별 주소. 머리말은 handler 가 넘겨주는 req.headers 그대로 */
export function funnelSkip(h: { get(name: string): string | null }) {
  if (botUserAgent(h.get('user-agent'))) return true;
  return [h.get('x-forwarded-host'), h.get('host'), hostOfUrl(h.get('origin')), hostOfUrl(h.get('referer'))].some(deployOnlyHost);
}

// ---------------- V32 3 가입 단계별 이탈 ----------------
export const SIGNUP_STEPS = [['account_view', '① 계정 화면'], ['company_view', '② 회사 화면'], ['submitted', '가입 신청'], ['verified', '이메일 확인·회사 생성'], ['channels_done', '③ 연락 채널'], ['invite_done', '④ 동료 초대']] as const;
export type SignupStep = typeof SIGNUP_STEPS[number][0];
/** 같은 사람(브라우저 anon 또는 회사)의 같은 단계는 1번만 */
export async function recordStep(step: SignupStep, who: { anon?: string | null; tenant?: string | null }, sql: Sql = db()) {
  if (who.tenant && ['default', 'demo'].includes(who.tenant)) return;
  try {
    if (who.tenant) await sql`insert into signup_steps (tenant, step) values (${who.tenant}, ${step}) on conflict (tenant, step) where tenant is not null do nothing`;
    else if (who.anon) await sql`insert into signup_steps (anon, step) values (${who.anon}, ${step}) on conflict (anon, step) where anon is not null do nothing`;
  } catch { /* 기록 실패는 가입을 막지 않음 */ }
}
export async function stepStats(days = 30) {
  const rows = await db()<{ step: string; n: number }[]>`select s.step, count(*)::int n from signup_steps s left join tenants t on t.id = s.tenant
    where s.created_at > now() - make_interval(days => ${days}) and coalesce(t.is_test, false) = false group by s.step`;
  const n = (k: string) => rows.find((r) => r.step === k)?.n ?? 0;
  return SIGNUP_STEPS.map(([k, label], i) => {
    const prev = i ? n(SIGNUP_STEPS[i - 1][0]) : null;
    return { step: k, label, n: n(k), fromPrev: prev ? Math.round((n(k) / prev) * 100) : null };
  });
}

// ---------------- 311차 #867 소개 페이지별 방문 → 체험 가입 → 영업·마케팅 선택 ----------------
/** 셀 수 있는 소개 페이지 = 홈 + /landing/{slug} (목록에 없는 이름은 안 받음) */
export async function landingPageKeys(): Promise<string[]> {
  return ['home', 'bid-alerts', ...(await import('./landingPages')).LANDING_PAGES.map((p) => p.slug)]; // #949 입찰 공고 아침 메일 소개 페이지도 셈
}
/** 방문 1번 더하기(브라우저가 같은 페이지는 하루 1번만 보냄) — 숫자만, 개인정보 없음 */
export async function recordLandingView(page: string) {
  if (!(await landingPageKeys()).includes(page)) return false;
  await db()`insert into landing_views (day, page, n) values ((now() at time zone 'Asia/Seoul')::date, ${page}, 1)
    on conflict (day, page) do update set n = landing_views.n + 1`;
  return true;
}
/** 최근 days 일: 페이지별 방문 · 그 페이지로 처음 들어와 가입한 회사 · 그중 영업·마케팅 공간을 켠 회사(내부·데모·시험 제외). 첫 방문 페이지가 없는 가입은 '(모름)' */
export async function pageStats(days = 30) {
  const sql = db(); const keys = await landingPageKeys();
  const label = new Map<string, string>([['home', '홈(소개)'], ['bid-alerts', '입찰 공고 아침 메일(무료 구독)'], ...(await import('./landingPages')).LANDING_PAGES.map((p) => [p.slug, p.keyword] as [string, string])]);
  const views = await sql<{ page: string; n: number }[]>`select page, sum(n)::int n from landing_views where day > (now() at time zone 'Asia/Seoul')::date - ${days}::int group by page`;
  const sign = await sql<{ page: string | null; signups: number; sales: number; marketing: number }[]>`select nullif(t.signup_utm->>'page', '') as page, count(*)::int signups,
      count(*) filter (where 'sales' = any(coalesce(t.spaces, '{}')))::int sales, count(*) filter (where 'marketing' = any(coalesce(t.spaces, '{}')))::int marketing
    from tenants t where t.kind = 'company' and t.id not in ('default', 'demo') and t.status <> 'deleted' and not t.is_test and t.created_at > now() - make_interval(days => ${days})
    group by 1`;
  const row = (page: string) => {
    const s = sign.find((x) => x.page === page);
    return { page, label: label.get(page) ?? page, visits: views.find((v) => v.page === page)?.n ?? 0, signups: s?.signups ?? 0, sales: s?.sales ?? 0, marketing: s?.marketing ?? 0 };
  };
  const out = keys.map(row);
  const other = { page: '(모름)', label: '처음 들어온 페이지 모름', visits: 0, signups: 0, sales: 0, marketing: 0 };
  for (const x of sign.filter((y) => !y.page || !keys.includes(y.page))) { other.signups += x.signups; other.sales += x.sales; other.marketing += x.marketing; }
  return { days, rows: other.signups ? [...out, other] : out };
}
