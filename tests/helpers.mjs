import { spawn, execFileSync } from 'node:child_process';
import postgres from 'postgres';
import webpush from 'web-push';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// Windows·Linux 공통: 임시 폴더는 OS 기본값, Node·Next 는 경로 대신 실행 파일로 직접 호출
const TMP = path.join(tmpdir(), 'workos-test');
const NEXT_BIN = createRequire(import.meta.url).resolve('next/dist/bin/next');

export const PORT = Number(process.env.TEST_PORT ?? 3101);
export const BASE = `http://localhost:${PORT}`;
export const DB_URL = process.env.TEST_DATABASE_URL ?? 'postgres://workos:workos@localhost:5432/workos_test';
export const FAKE = 'http://localhost:3199';

export async function resetDb() {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  await sql.unsafe('drop schema public cascade; create schema public;');
  await sql.end();
  execFileSync(process.execPath, ['scripts/migrate.mjs'], { env: { ...process.env, DATABASE_URL: DB_URL }, stdio: 'pipe' });
}

export function testDb() {
  return postgres(DB_URL, { max: 2, onnotice: () => {}, types: { date: { to: 1082, from: [1082], serialize: (x) => x, parse: (x) => x } } });
}

export function serverEnv() {
  const vapid = webpush.generateVAPIDKeys();
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    DATABASE_URL: DB_URL,
    APP_URL: BASE,
    APP_SECRET: 'test-secret-test-secret-test-secret-123',
    MEMO_VAULT_KEY: 'dGVzdC1tZW1vLXZhdWx0LWtleS0zMi1ieXRlcy1vay0hIQ==', // #1135 시험용 주요 메모 키(32바이트) — 운영 키는 대표가 Vercel 에만
    AI_CONSENT_DEFAULT: 'agreed', // AI 동의(대표 11/19): 시험 서버는 '아직 정하지 않은 사람·회사'를 동의함·켜짐으로(기존 시험이 AI 를 그대로 씀) — 동의 시험(ai-consent)만 이 값을 끄고 돌림. 운영(Vercel)은 이 값을 듣지 않음
    SPACES_SELF_SERVE: '1', // #1139 시험 서버만: 예전 시험이 만든 고객 회사도 관리자가 영업·마케팅을 직접 켬(운영은 상담 후 운영자가 엶 — 잠금 시험 space-consult-1139 는 '0')
    REVENUE_AUTO: '0', // #161 자료실 매출 자료 자동 감지·읽기는 tests/api/revenue-auto.test.mjs 에서만 켬(다른 시험의 가짜 AI 응답 순서를 흔들지 않게)
    TOURS_AUTO: '0', // #77 처음 사용 안내는 시험 서버에서 자동으로 안 띄움(다른 화면 시험을 가리지 않게) — 투어 시험은 localStorage wos_tour_auto=1
    MAIL_RESERVED_SEND: '1', // #192 시험 서버만: 예약 주소(.test 등)도 가짜 Resend 로 보냄(시험 주소가 모두 .test) — 운영은 이 값 없이 보내지 않음. 거름 시험(test-login-1204)만 '0'
    SETUP_SECRET: 'setup-test',
    CRON_SECRET: 'cron-test-secret',
    GOOGLE_CLIENT_ID: 'fake-client',
    GOOGLE_CLIENT_SECRET: 'fake-secret',
    GOOGLE_API_BASE: `${FAKE}/calendar/v3`,
    GOOGLE_OAUTH_BASE: FAKE,
    GOOGLE_AUTH_URL: `${FAKE}/auth`,
    GOOGLE_WEBHOOK_URL: `${BASE}/api/google/webhook`,
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: 'mailto:test@example.com',
    FCM_API_BASE: FAKE,
    FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: 'fake-proj', client_email: 'svc@fake.iam', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: `${FAKE}/token` }),
    LOCAL_UPLOAD_DIR: path.join(TMP, 'uploads'),
    OPENAI_API_KEY: 'sk-fake-test',
    SALES_SRC_RETRY_WAIT_MS: '20,40', // 대표 12/31: 공공데이터 연결이 끊기면 2초·6초 쉬고 다시 부르는 것을 시험 서버에서는 짧게(운영은 이 값 없이 기본값)
    PIGGYBACK_TICK: '0', // 요청 편승 정기 실행은 tests/api/piggyback.test.mjs 에서만 켬 (다른 시험의 실행 횟수가 흔들리지 않게)
    QUIET_DEFAULT: 'off', // 로컬 10/20 조용한 시간 기본 22~07 — 시험은 밤에도 돌아 끔(기본값 자체는 notif-diet.test 에서 확인)
    SALES_FILE_HOSTS: '127.0.0.1,localhost', // S1-4 공고 첨부 중계 시험(가짜 파일 서버)
    DUE_DIGEST_HOUR: '0', // 기한 지남·오늘 마감 하루 1회 알림을 시험 시각과 무관하게
    CALENDAR_JOBS: 'off', // 168차: 월요일·25일·1~3일·금요일에 매인 정기 작업(src/lib/calendarGate.ts)은 시험 서버에서 안 돎 — 시험이 도는 날·시각에 따라 tick 안의 AI 호출·기록이 달라져 깨졌음. 그 작업들은 API 로 직접 시험
    SUPPORT_WEEKLY: 'off', // 지원사업 주간 묶음(월요일 08시 뒤 첫 tick)도 같은 이유 — tests/api/support.test.mjs 만 'any'
    SALES_RESEARCH_WEEKLY: 'off', // 212차 후속조사 주간 묶음(월요일 08시 뒤 첫 tick)도 같은 이유 — tests/api/sales-research-212.test.mjs 만 'any'
    SALES_PRESPEC_AI: 'off', // #233 사전규격 AI 관련 판단(정기 실행 안)은 시험 서버에서 끔 — 참가자격 읽기를 켠 시험(252·232)의 가짜 AI 답 순서가 흔들리지 않게. tests/api/sales-prespec-ai-233.test.mjs 만 켬
    SALES_ELIGIBILITY: 'off', // 252차 첨부 공고문 참가자격 읽기(정기 실행)는 시험 서버에서 끔 — 다른 시험의 공고 줄이 바깥 공고문 사이트로 나가지 않게. tests/api/sales-eligibility-252.test.mjs 만 켬
    SALES_KW_MONTHLY: 'off', // 224차 관심 검색어 월 추천(매달 1일 09시 뒤 첫 tick)도 같은 이유 — tests/api/sales-kw-457.test.mjs 만 'any'
    CAPTURE_BLOCK: 'noauto', // #626 캡처 차단: 시험 서버는 자동화 감지·봇 UA 로그인 거부만 끔(Playwright·node fetch 가 막히지 않게) — 워터마크·인쇄 차단·창 이탈 가림은 외부 고객사 계정에 그대로(E2E 확인)
    MKT_SCENES_TICK: '0', // 188차: 자료실 영상 장면 뽑기(ffmpeg)는 정기 실행에서 안 돎 — 다른 시험의 가짜 영상('fake-mp4')을 건드리지 않게. tests/api/mkt-photo-188.test.mjs 가 API 로 직접
    SIGNUP_APPROVAL: '0', // 359차 승인제 가입은 tests/api/signup-approval-359.test.mjs·E2E 가입 여정에서만 켬(다른 가입 시험은 예전처럼 바로 시작)
    PERF_PROBE: 'off', // #948 속도 정기 검침(자기 주소 7곳 호출)·주간 요약은 tests/api/perf-948.test.mjs 만 'any'
    PERF_WEEKLY: 'off',
    ADS_STATUS: 'off', // #242 ④ 네이버 캠페인 상태 오후·저녁 읽기(실제 시각에 따라 tick 이 가짜 네이버를 더 부르지 않게) — tests/api/ad-review-239.test.mjs 만 'any'
    AD_WATCH: 'off', // 363차 #981 서버 광고 점검(서울 9시 뒤·월요일) — tests/api/ad-watch-363.test.mjs 만 'any'
    MKT_PHOTO_AUDIT: 'off', // 329차: 글마다 AI 사진·글 대조는 시험 서버에서 끔(줄 세운 가짜 답·승인 대기 건수 시험이 안 흔들리게) — tests/api/mkt-photo-audit-329.test.mjs 만 'on'
    MKT_PHOTO_PICK: 'auto', // #223: 운영 기본은 '사람이 [광고에 씀]으로 고른 사진만' — 예전 사진 시험들(태그 없는 시험 사진)이 그대로 돌게 시험 서버는 예전 방식. tests/api/mkt-photo-pick-223.test.mjs 만 'approved'
    MKT_PREFLIGHT_RETRY: '0', // 172차: 올리기 전 검사에 걸리면 1번 다시 쓰는 것(mktAuto produceContent)은 시험 서버에서 끔 — 줄 세운 가짜 답이 한 건씩 맞아야 하므로. tests/api/mkt-preflight-retry.test.mjs 만 '1'
    OPENAI_BASE_URL: `${FAKE}/openai/v1`,
    ANTHROPIC_API_KEY: 'sk-ant-fake-test',
    ANTHROPIC_BASE_URL: FAKE,
    AI_MONTHLY_BUDGET_USD: '30',
  };
}

export const TLS_DIR = path.join(TMP, 'tls');
/** 가짜 웹 푸시용 자체 서명 인증서 (테스트 서버 프로세스만 신뢰) */
export async function ensureTls() {
  mkdirSync(TLS_DIR, { recursive: true });
  if (!existsSync(`${TLS_DIR}/cert.pem`)) {
    // openssl 없이(Windows 포함) 자체 서명 인증서 생성
    const { generate } = await import('selfsigned');
    const pems = await generate([{ name: 'commonName', value: 'localhost' }], { days: 30, keySize: 2048, extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }] }] });
    writeFileSync(`${TLS_DIR}/key.pem`, pems.private);
    writeFileSync(`${TLS_DIR}/cert.pem`, pems.cert);
  }
  const bundle = `${TLS_DIR}/bundle.pem`;
  writeFileSync(bundle, (process.env.NODE_EXTRA_CA_CERTS && existsSync(process.env.NODE_EXTRA_CA_CERTS) ? readFileSync(process.env.NODE_EXTRA_CA_CERTS, 'utf8') + '\n' : '') + readFileSync(`${TLS_DIR}/cert.pem`, 'utf8'));
  process.env.FAKE_TLS_KEY = `${TLS_DIR}/key.pem`;
  process.env.FAKE_TLS_CERT = `${TLS_DIR}/cert.pem`;
  return bundle;
}
export const FAKE_TLS = 'https://localhost:3200';

export async function startServer(extraEnv = {}) {
  // 325차(CI 1938·1939): 수집기 정기 실행(collectorsTick)은 가짜 원천(SALES_COLLECT_TEST_BASE)을 준 시험에서만 — 아니면 tick 이 실제 data.go.kr·문체부 파일을 받아
  // 시험 DB(operating_facility_prospects)를 채움(KST 07시대에 7시 수집기가 돌아 sales-research-212 '다음 주 묶음'이 실제 체육시설 포함 3곳). 시험이 SALES_COLLECTORS_TICK 을 직접 주면 그 값
  // 대표 11/27: 판정 규칙을 바꾼 뒤 한 번 도는 다시 판정(fitRulesRefit)은 기본으로 끔 — 정기 실행 순서 시험의 tick 을 가로채지 않게(그 시험만 SALES_FIT_RULES_TICK: 'on') · 공고문 본문 판정(bodyFitTick)도 기본으로 끔(정기 실행 시험의 '관련 아님' 줄을 올리지 않게)
  const env = { ...process.env, ...serverEnv(), ...(extraEnv.SALES_COLLECT_TEST_BASE ? {} : { SALES_COLLECTORS_TICK: 'off' }), SALES_FIT_RULES_TICK: 'off', SALES_BODY_FIT: 'off',
    APPSTORE_LOOKUP_URL: 'http://127.0.0.1:9/lookup', APPSTORE_WATCH: 'off', // #1177: 애플 공개 조회는 바로 실패하는 주소로(실제 애플에 안 물음) · 정기 실행 확인 끔(appstore-1177 만 켬)
    ...extraEnv, NODE_ENV: 'production', PORT: String(PORT), NODE_EXTRA_CA_CERTS: await ensureTls() };
  const proc = spawn(process.execPath, [NEXT_BIN, 'start', '-p', String(PORT)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return { proc, log: () => log }; } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  proc.kill();
  throw new Error('server did not start\n' + log);
}

/** 쿠키를 유지하는 간단한 HTTP 클라이언트 */
export class Client {
  constructor(name = '') { this.cookie = ''; this.name = name; }
  async req(method, path, body, headers = {}) {
    const h = { ...headers, origin: BASE };
    if (this.cookie) h.cookie = this.cookie;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const sc = res.headers.getSetCookie?.() ?? [];
    for (const c of sc) {
      const [kv] = c.split(';');
      if (kv.startsWith('wos_session=')) this.cookie = kv.endsWith('=') ? '' : kv;
    }
    const text = await res.text();
    let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  }
  get(p) { return this.req('GET', p); }
  post(p, b = {}, h) { return this.req('POST', p, b, h); }
  patch(p, b) { return this.req('PATCH', p, b); }
  del(p) { return this.req('DELETE', p); }
  async ok(method, path, body, headers) {
    const r = await this.req(method, path, body, headers);
    if (r.status >= 400) throw new Error(`${this.name} ${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
}

export async function tick() {
  const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } });
  return r.json();
}

/** 대표 + 조직 + 직원 기본 구성 */
export async function bootstrap() {
  const owner = new Client('owner');
  await owner.ok('POST', '/api/setup', { secret: 'setup-test', email: 'ceo@dagym.test', name: '김대표', password: 'owner-pass-1234' });
  // 12/22 대표 '검토해야만 완료'는 회사 설정(기본 켬) — 예전 시험은 꺼진 상태 그대로 두고, 새 시험(task-review-policy-1222)이 켜서 시험
  await owner.ok('PUT', '/api/org/task-review', { on: false });
  const hq = '00000000-0000-0000-0000-000000000001';
  const siteA = (await owner.ok('POST', '/api/admin/org-units', { name: '다짐 강남점', type: 'branch', parentId: hq, brandId: 'dagym' })).id;
  const siteB = (await owner.ok('POST', '/api/admin/org-units', { name: '하이링크 판교 위탁현장', type: 'site', parentId: hq, brandId: 'hilink' })).id;
  const users = {};
  for (const [key, name, role, unit] of [['staffA', '이직원', 'staff', siteA], ['staffB', '박직원', 'staff', siteB], ['managerA', '최매니저', 'site_manager', siteA]]) {
    const inv = await owner.ok('POST', '/api/admin/users', { email: `${key}@dagym.test`, name, role, orgUnitIds: [unit] });
    const c = new Client(key);
    const token = inv.path.split('/').pop();
    await c.ok('POST', `/api/invitations/${token}/accept`, { password: `${key}-pass-1234`, ai: true });
    const me = await c.ok('GET', '/api/auth/me');
    users[key] = { client: c, id: me.user.id, email: `${key}@dagym.test`, password: `${key}-pass-1234` };
  }
  const meOwner = await owner.ok('GET', '/api/auth/me');
  return { owner, ownerId: meOwner.user.id, hq, siteA, siteB, ...users };
}

export function seoulToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
}
export function addDays(d, n) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
