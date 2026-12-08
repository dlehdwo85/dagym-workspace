// #543 영업 공고 [원문] 404(로컬 10/24): 옛 나라장터 입찰공고 주소 → 새 형식(목록·상세·당일 메일 + 저장분 고치기 185 마이그레이션) (+#537 입찰 마감 임박 탭·영업기회 배지)
// · 바로 가는 주소가 없는 원천(온비드·국방 첫 화면 주소, 옛 사전규격 주소)은 [원문] 대신 '○○에서 공고번호 ○○ 검색' 안내 · 상세 주소가 있는 원천(K-apt)은 그대로
// 새 주소가 실제 나라장터에서 그 공고로 가는지는 로컬 확인(나라장터 로그인을 거침) — 이 시험은 주소 모양만
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const kst = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
const today = kst(new Date());
const plus = (n) => kst(new Date(Date.parse(`${today}T12:00:00+09:00`) + n * 864e5));
const at = (d, hm) => `${d}T${hm}:00+09:00`;
const ago = (h) => new Date(Date.now() - h * 36e5).toISOString();
const ID = (n) => `00000000-0000-4000-8000-000000543${String(n).padStart(3, '0')}`;
const OLD = 'https://www.g2b.go.kr:8081/ep/invitation/publish/bidInfoDtl.do?bidno=R26BK00543001&bidseq=000&releaseYn=Y';
const NEW = 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=R26BK00543001&bidPbancOrd=000';
let srv, sql, ctx;
const ins = (n, row) => sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('global', 'procurement_notices', ${ID(n)}, ${sql.json({ id: ID(n),
  notice_kind: 'new', current_status: '공고중', related: true, fit_business: '다짐', classification: '즉시 검토', posted_date: today, first_seen_at: ago(2), updated_at: ago(2),
  deadline_at: at(plus(6), '10:00'), ...row })}, 'workin')`;

before(async () => {
  await resetDb(); srv = await startServer({ MAIL_DEV: '1', SALES_COLLECT_TEST_BASE: 'http://127.0.0.1:9' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await sql`insert into sales_digests (tenant, day, items, counts, mailed, notified, created_at) values ('default', ${plus(-1)}, '[]', '{}', 1, 1, ${new Date(at(plus(-1), '08:00'))})`;
  await ins(1, { source_type: 'g2b_bid', source_external_id: 'R26BK00543001-000', source_url: OLD, title: '시험시 체육센터 헬스장 위탁운영 용역', issuer: '시험시' });
  await ins(2, { source_type: 'onbid_lease', source_external_id: '202610-36613-00', notice_no: '202610-36613-00', source_url: 'https://www.onbid.co.kr', title: '시험 스포츠센터 내 매점 사용허가', issuer: '시험구' });
  await ins(3, { source_type: 'd2b_bid', source_external_id: 'F-2026-D-77-1', source_url: 'https://www.d2b.go.kr', title: '부대 체력단련장 위탁 운영', issuer: '국군재정관리단' });
  await ins(4, { source_type: 'g2b_prespec', source_external_id: 'R26BD00543004', source_url: 'https://www.g2b.go.kr/ep/preparation/prestd/preStdDtl.do?preStdRegNo=R26BD00543004', title: '시험 커뮤니티센터 운영 위탁 사전규격', issuer: 'LH' });
  await ins(6, { source_type: 'onbid_lease', source_external_id: '917760', notice_no: '202612-44147-00', source_url: 'https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancsrch/PbancClgInqController/mvmnSrchPbancClg.do', onbid_ids: { pbctNo: '10127936' }, title: '시험2동 헬스장 사용·수익허가', issuer: '시험구' });
  await ins(5, { source_type: 'kapt_bid', source_external_id: 'K543-5', source_url: 'https://www.k-apt.go.kr/bid/bidDetail.do?bidNum=K543-5', title: '[시험] 단지 피트니스 위탁운영', issuer: '시험 단지' });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('목록: 옛 나라장터 주소 → 새 형식 · 온비드·국방·옛 사전규격 = 번호 검색 안내 · K-apt 상세 주소는 그대로', async () => {
  const items = (await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=all')).items;
  const by = (t) => { const x = items.find((i) => i.title === t); assert.ok(x, `${t} 없음: ${items.map((i) => i.title).join(' / ')}`); return x; };
  const g = by('시험시 체육센터 헬스장 위탁운영 용역');
  assert.deepEqual([g.url, g.search], [NEW, null]);
  // #261(로컬 12/09): 온비드 공고검색에는 공고번호 칸이 없음 → 상세 번호를 모르는 줄은 공고명 앞부분으로 검색 안내
  const ONBID_SEARCH = 'https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancsrch/PbancClgInqController/mvmnSrchPbancClg.do';
  assert.deepEqual(by('시험 스포츠센터 내 매점 사용허가').search, { site: '온비드 공고검색', home: ONBID_SEARCH, label: '공고명', no: '시험 스포츠센터 내', how: '공고명 칸에' });
  // #261: 온비드공고번호(숫자 ext)·공매번호(onbid_ids)가 있으면 공고 상세로 바로 — 검색 안내 없음
  const o = by('시험2동 헬스장 사용·수익허가');
  assert.deepEqual([o.url, o.search], ['https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do?onbidPbancNo=917760&pbctNo=10127936', null]);
  assert.deepEqual(by('부대 체력단련장 위탁 운영').search, { site: '국방전자조달', home: 'https://www.d2b.go.kr', label: '공고번호', no: '2026-D-77' }, '시설 F-·차수 -1 을 뗀 공고번호');
  assert.deepEqual(by('시험 커뮤니티센터 운영 위탁 사전규격').search, { site: '나라장터', home: 'https://www.g2b.go.kr', label: '사전규격 번호', no: 'R26BD00543004', how: '첫 화면 검색칸에서 [통합상세] 선택 → 사업번호 칸에' }, '#261 나라장터 첫 화면 [통합상세] → 사업번호');
  const k = by('[시험] 단지 피트니스 위탁운영');
  assert.deepEqual([k.url, k.search], ['https://www.k-apt.go.kr/bid/bidDetail.do?bidNum=K543-5', null]);
});

test('당일 메일: 나라장터 [원문] = 새 주소 · 온비드는 상세 주소 또는 "온비드 공고검색 → 공고명 칸에 …"', async () => {
  const html = (await ctx.owner.req('GET', '/api/sales/digest?preview=html')).body;
  assert.ok(html.includes(`href="${NEW.replace(/&/g, '&amp;')}"`), '새 형식 원문 주소');
  assert.ok(!html.includes('bidInfoDtl.do'), '옛 주소 없음');
  assert.match(html, /<a href="https:\/\/www\.onbid\.co\.kr\/op\/[^"]*mvmnSrchPbancClg\.do"[^>]*>온비드 공고검색<\/a> → 공고명 칸에 <b>시험 스포츠센터 내<\/b>/);
  assert.doesNotMatch(html, /href="https:\/\/www\.onbid\.co\.kr"[^>]*>원문</, '첫 화면 주소를 [원문]으로 걸지 않음');
  assert.ok(html.includes('PbancDtlInqController/mvmnPbancDtl.do?onbidPbancNo=917760&amp;pbctNo=10127936'), '#261 번호가 있는 온비드 줄은 [원문] = 공고 상세');
});

test('185 마이그레이션: 저장된 옛 나라장터 입찰공고 주소만 새 형식으로(차수 순서·포트 무관, 다른 주소는 그대로)', async () => {
  await ins(11, { source_type: 'g2b_bid', source_external_id: 'X-11', source_url: 'https://www.g2b.go.kr/ep/invitation/publish/bidInfoDtl.do?bidseq=01&bidno=20251012345', title: '마이그레이션 시험 1' });
  await ins(12, { source_type: 'onbid_lease', source_external_id: 'X-12', source_url: 'https://www.onbid.co.kr', title: '마이그레이션 시험 2' });
  await ins(13, { source_type: 'g2b_bid', source_external_id: 'X-13', source_url: NEW, title: '마이그레이션 시험 3' });
  await sql.unsafe(readFileSync(new URL('../../db/migrations/185_g2b_new_bid_url.sql', import.meta.url), 'utf8'));
  const u = Object.fromEntries((await sql`select src_id, row->>'source_url' as u from sales_src_rows where src_id in ${sql([ID(1), ID(11), ID(12), ID(13)])}`).map((r) => [r.src_id, r.u]));
  assert.deepEqual([u[ID(1)], u[ID(11)], u[ID(12)], u[ID(13)]], [NEW, 'https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=20251012345&bidPbancOrd=01', 'https://www.onbid.co.kr', NEW]);
});

test('#537 입찰 마감 임박(3일) 탭 · 앱 하단 영업기회 배지 = 오늘 새 공고(당일 다이제스트 수)', async () => {
  await ins(21, { source_type: 'g2b_bid', source_external_id: 'R26BK00543021-000', title: '시험 마감 임박 체육관 위탁', issuer: '시험군', deadline_at: at(plus(2), '10:00') });
  await ins(22, { source_type: 'g2b_bid', source_external_id: 'R26BK00543022-000', title: '시험 마감 지난 공고', issuer: '시험군', deadline_at: at(plus(-1), '10:00') });
  const soon = (await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=soon')).items.map((i) => i.title);
  assert.ok(soon.includes('시험 마감 임박 체육관 위탁'), soon.join(' / '));
  assert.ok(!soon.includes('시험시 체육센터 헬스장 위탁운영 용역'), '6일 뒤 마감은 빠짐');
  assert.ok(!soon.includes('시험 마감 지난 공고'), '마감 지난 공고는 빠짐');
  await sql`update notifications set read_at = now() where read_at is null and (space = 'sales' or link like '/s/sales/%')`; // #1171: 공간 숫자 = 영업 메뉴 숫자 합 — 앞 시험의 영업 알림은 읽은 것으로
  assert.deepEqual((await ctx.owner.ok('GET', '/api/spaces')).summary.sales, { text: '오늘 공고 없음', badge: 0, label: '영업 메뉴 숫자 합', href: '/s/sales/hub?tab=bids&bt=today' });
  await sql`insert into sales_digests (tenant, day, items, counts, mailed, notified) values ('default', ${today}, '[]', ${sql.json({ total: 3 })}, 1, 1)
    on conflict (tenant, day) do update set counts = excluded.counts`;
  assert.equal((await ctx.owner.ok('GET', '/api/spaces')).summary.sales.text, '오늘 공고 3건(모두 봄)', '아침 공고 알림이 없거나 읽었으면 안 본 숫자 0');
  await sql`insert into notifications (user_id, type, title, link, dedupe_key, space) values (${ctx.ownerId}, 'briefing', '오늘 새 공고 3건', '/s/sales/hub?tab=bids&bt=today', ${'salesdigest:default:' + today}, 'sales')`;
  assert.deepEqual((await ctx.owner.ok('GET', '/api/spaces')).summary.sales, { text: '영업 기회 허브 3(안 본 오늘 공고 3)', badge: 3, label: '영업 메뉴 숫자 합', href: '/s/sales/hub?tab=bids&bt=today' }); // 246차 #774 → #1171 허브 = 안 본 오늘 공고
});

test('#537 후속(로컬 10/24 12:20): 결과(낙찰·유찰)는 오늘 새 공고에서 빼고 아래 결과 묶음 · 홈 수도 빼고 · 당일 메일은 결과 구역(새 공고 수 밖)', async () => {
  await ins(31, { source_type: 'g2b_bid', source_external_id: 'R26BK00543031-000', title: '시험 과학기술원 헬스기구 구매', issuer: '시험 과학기술원', current_status: '낙찰', winner_name: '에스에이치홀딩스', winner_amount: 123000000, deadline_at: at(plus(-5), '10:00') });
  await ins(32, { source_type: 'kapt_bid', source_external_id: 'K543-32', title: '[시험] 수영장 위탁운영', issuer: '시험 단지', current_status: '유찰', deadline_at: at(plus(-2), '10:00') });
  const t = await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=today');
  const titles = t.items.map((i) => i.title);
  assert.ok(titles.includes('시험시 체육센터 헬스장 위탁운영 용역'), '진행 중 새 공고는 그대로');
  assert.ok(!titles.includes('시험 과학기술원 헬스기구 구매') && !titles.includes('[시험] 수영장 위탁운영'), `오늘 새 공고에서 결과 뺌: ${titles.join(' / ')}`);
  assert.deepEqual(t.results.map((i) => i.title).sort(), ['[시험] 수영장 위탁운영', '시험 과학기술원 헬스기구 구매'].sort(), '결과 묶음');
  assert.equal((await ctx.owner.ok('GET', '/api/sales/src?view=summary')).today.newNotices, t.items.length, '홈 오늘 새 공고 수 = 오늘 탭(결과 빼고)');
  assert.ok((await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=all')).items.some((i) => i.title === '시험 과학기술원 헬스기구 구매'), '관련 전체에는 그대로');
  const html = (await ctx.owner.req('GET', '/api/sales/digest?preview=html')).body;
  assert.match(html, /data-digest-section="result"[\s\S]*결과\(낙찰·유찰\)[\s\S]*낙찰 에스에이치홀딩스 · 낙찰금액 1\.2억/);
  assert.match(html, /결과\(낙찰·유찰\) 2/, '머리 요약에 결과 건수(새 공고 수와 따로)');
  const items = [...html.matchAll(/data-digest-item="(\w+)"[\s\S]*?<a href="[^"]*"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(items.filter(([, ti]) => /과학기술원|수영장 위탁운영/.test(ti)).map(([s]) => s), ['result', 'result'], '결과 줄은 결과 구역에만');
  const text = (await ctx.owner.req('GET', '/api/sales/digest?preview=text')).body;
  assert.match(text, /■ 결과\(낙찰·유찰\) \(2\)/);
  assert.doesNotMatch(text, /입찰마감[^\n]*D--/, '지난 마감에 D-day 없음');
});

test('#537 후속2(로컬 10/24 12:58): 오늘 새 공고에서 마감 지남·취소 빼기 · 온비드 매각 빼기 · 상태 마감임박(3일 안)은 진행 중(D-n 배지·마감 임박 탭·당일 메일 마감 임박)', async () => {
  const GOLF = '[시험] 오동골프클럽 부대시설(골프숍) 사용·수익허가';
  await ins(41, { source_type: 'onbid_lease', source_external_id: '905892', notice_no: '905892', source_url: 'https://www.onbid.co.kr', title: '[시험] 골프장 27홀 매각 수의계약 공고', issuer: '시험 레스포타운', bid_category: '매각', notice_type: '기타일반재산 매각', current_status: '마감', deadline_at: at(plus(-17), '17:00') });
  await ins(42, { source_type: 'onbid_lease', source_external_id: '909609', notice_no: '909609', source_url: 'https://www.onbid.co.kr', title: GOLF, issuer: '시험구', bid_category: '임대', notice_type: '공유재산 임대', current_status: '마감임박', deadline_at: at(plus(2), '16:00') });
  await ins(43, { source_type: 'g2b_bid', source_external_id: 'R26BK00543043-000', title: '[시험] 마감 지난 체육관 위탁운영', issuer: '시험시', deadline_at: at(plus(-3), '10:00') });
  await ins(44, { source_type: 'g2b_bid', source_external_id: 'R26BK00543044-000', title: '[시험] 취소된 헬스장 위탁운영', issuer: '시험시', current_status: '취소', notice_kind: 'cancel' });
  // 이미 받은(지난 메일 전) 마감임박 공고 — 당일 메일 '마감 임박' 구역 대상
  await ins(45, { source_type: 'g2b_bid', source_external_id: 'R26BK00543045-000', title: '[시험] 수영장 위탁운영 마감임박', issuer: '시험시', current_status: '마감임박', first_seen_at: ago(72), posted_date: plus(-3), deadline_at: at(plus(1), '18:00') });
  const t = await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=today');
  const titles = t.items.map((i) => i.title);
  assert.ok(titles.includes(GOLF), '마감임박(마감 10/26 같은 3일 안)은 오늘 새 공고에 그대로');
  for (const x of ['[시험] 골프장 27홀 매각 수의계약 공고', '[시험] 마감 지난 체육관 위탁운영', '[시험] 취소된 헬스장 위탁운영']) assert.ok(!titles.includes(x), `오늘 새 공고에서 뺌: ${x} / ${titles.join(' · ')}`);
  assert.equal((await ctx.owner.ok('GET', '/api/sales/src?view=summary')).today.newNotices, t.items.length, '홈 오늘 새 공고 수 = 오늘 탭');
  assert.ok((await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=soon')).items.some((i) => i.title === GOLF), '마감 임박 탭(예전에는 상태 마감임박을 닫힌 공고로 봐서 빠졌음)');
  assert.ok((await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=open')).items.some((i) => i.title === GOLF), '진행 중 탭');
  assert.ok(!(await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=all')).items.some((i) => i.title.includes('매각 수의계약')), '온비드 매각은 관련 목록에서도 뺌');
  const html = (await ctx.owner.req('GET', '/api/sales/digest?preview=html')).body;
  assert.doesNotMatch(html, /매각 수의계약/, '당일 메일에도 매각 없음');
  assert.match(html, /data-digest-section="soon"[\s\S]*수영장 위탁운영 마감임박/, '상태 마감임박 공고가 메일 마감 임박 구역에 나옴');
});
