// #232(데스크톱 12/05 — 대표 "의견마감 디데이는 뭐죠? 사전규격이라는 게 AI가 아직 판단하기 전이라는 건가요? 긁어올 때 애초에 바로 판단하면 되잖아요"):
// ① 사전규격을 모을 때 규격서(과업지시서·제안요청서)를 바로 받아 판단 재료를 공고 줄에 저장(pre_spec) — 수집기가 남은 시간 안에서 바로, 못 다 읽은 것은 정기 실행이 이어서
// ② 카드·띠·아침 메일 '사전규격 — 의견 받는 중' 줄에 한 줄 판단 — 어느 관심 사업 · 할 수 있는 일인지 · 걸릴 자격·면허 · 규격서 예산·기간, 무엇으로 판단했는지
// ③ '의견 마감' 옆에 뜻 한 줄 — '본공고 전에 규격서에 의견을 내는 기한(입찰 마감 아님)'
// ④ 분류 칸이 비어 온 공고(원래 영업관리에서 옮겨 온 사전규격 등)는 수집 규칙으로 채워 보여 줌(저장 안 함, clsAuto)
// ⑤ 비용: 규칙만 — AI(사진 읽기·항목 정리)를 부르지 않음
// (구조 시험 — 가짜 나라장터·가짜 첨부 서버. 실제 규격서(hwp·pdf) 읽기 결과는 운영에서 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { BASE, Client, bootstrap, resetDb, startServer, testDb, seoulToday, addDays } from '../helpers.mjs';

const PORT = 3292;
const today = seoulToday();
const d = (n) => addDays(today, n);
const at = (day, hm = '18:00') => `${day}T${hm}:00+09:00`;
const NOTE = '의견 마감 = 본공고 전에 규격서에 의견을 내는 기한(입찰 마감 아님)';
const SPEC = `과업지시서
1. 사업명: 시험시 국민체육센터 헬스장 위탁운영 용역
2. 사업 목적: 국민체육센터 체력단련실의 위탁 운영
3. 계약기간: 계약일로부터 24개월
4. 사업예산: 금 360,000,000원(부가세 포함)
5. 수행 인력
 가. 생활스포츠지도사 2급 이상 3명 이상 배치(자격 보유 인력)
 나. 최근 3년 이내 공공 체육시설 위탁운영 실적 1건 이상
6. 개인정보 보호 유의사항: 수행 인력은 개인정보 보호 서약서를 제출한다.`;
const FORM = '청렴서약서\n본인은 입찰에 참여하면서 다음 사항을 서약합니다.';
const files = {
  '/pre/spec-a.txt': ['과업지시서.txt', SPEC], '/pre/form-a.txt': ['청렴서약서.txt', FORM],
  '/pre/spec-c.txt': ['과업지시서.txt', SPEC.replace('시험시 국민체육센터 헬스장', '시험군 생활체육관 헬스장')],
  '/pre/spec-l.txt': ['제안요청서.txt', '제안요청서\n1. 사업명: 시험병원 보안관제 용역\n2. 계약기간: 12개월\n3. 정보보호 전문인력 2명 이상 배치'], // '통합보안'은 하이링크 관심 낱말이라 먼 일 예로 쓰지 않음
};
const dataGo = (items) => JSON.stringify({ response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE' }, body: { items, numOfRows: 100, pageNo: 1, totalCount: items.length } } });
let srv, ctx, sql, fake; const hits = [];
const put = (row) => sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('global', 'procurement_notices', ${row.id}, ${sql.json({ related: true, fit_business: '다짐', notice_kind: 'new', current_status: '진행중', first_seen_at: new Date().toISOString(), ...row })}, 'workin')`;
const pre = (id, o) => put({ id, source_type: 'g2b_prespec', source_external_id: `R26BD232${id}`, notice_type: '사전규격', posted_date: d(-2), first_seen_at: at(d(-2), '09:00'), ...o }); // 어제 이전에 모은 것 — 아침 메일 '의견 받는 중' 칸에 나오게(오늘 모은 것은 오늘 공고 칸)
const url = (p) => `http://127.0.0.1:${PORT}${p}`;
const rowOf = async (id) => (await sql`select row from sales_src_rows where tbl = 'procurement_notices' and src_id = ${id}`)[0]?.row;
const tick = async () => { const r = await fetch(`${BASE}/api/cron/tick?reason=test`, { method: 'POST', headers: { authorization: 'Bearer cron-test-secret' } }); assert.equal(r.status, 200); };
const bids = (q) => ctx.owner.ok('GET', `/api/sales/src?view=bids&${q}`);

before(async () => {
  fake = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'); for await (const _ of req) { /* 본문 버림 */ } hits.push(u.pathname);
    const f = files[decodeURIComponent(u.pathname)];
    if (f) { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f[0])}` }); return res.end(Buffer.from(f[1])); }
    // 가짜 나라장터 사전규격(용역 한 종류에만 한 건) — 첨부 = 서약서 먼저, 과업지시서 다음(이름 없이 주소만 오는 나라장터 꼴)
    if (u.pathname.startsWith('/g2b/ao/HrcspSsstndrdInfoService/')) {
      const items = u.pathname.endsWith('Servc') ? [{ bfSpecRgstNo: 'R26BD232COL', prdctClsfcNoNm: '시험군 생활체육관 헬스장 위탁운영 용역', orderInsttNm: '시험군', rcptDt: `${today} 09:00:00`, opninRgstClseDt: `${d(6)} 18:00:00`,
        ntceSpecDocUrl1: url('/pre/form-a.txt'), ntceSpecDocUrl2: url('/pre/spec-c.txt') }] : [];
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(dataGo(items));
    }
    if (u.pathname.startsWith('/g2b/')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(dataGo([])); }
    res.writeHead(404); res.end('nope');
  }).listen(PORT);
  await resetDb();
  srv = await startServer({ SALES_COLLECT_TEST_BASE: `http://localhost:${PORT}`, SALES_ELIGIBILITY: 'on', SALES_ELIGIBILITY_MAX: '10', DATA_GO_KR_SERVICE_KEY: 'test-key', MAIL_DEV: '1', PUBLIC_SIGNUP: '1' });
  sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

test('① 수집할 때 바로: 나라장터 사전규격을 모은 직후 규격서를 받아 판단 재료 저장 · 요약에 몇 건 읽었는지', async () => {
  const r = await ctx.owner.ok('POST', '/api/sales/collectors/g2b_prespec_awards/run', {});
  assert.ok(r.inserted >= 1, JSON.stringify(r));
  assert.match(r.summary, /규격서 바로 읽음 1건\(글 나옴 1\)/, r.summary);
  const [row] = await sql`select row from sales_src_rows where tbl = 'procurement_notices' and row->>'source_external_id' = 'R26BD232COL'`;
  const s = row.row.pre_spec;
  assert.ok(s, '수집 실행 안에서 pre_spec 저장');
  assert.equal(s.error, null);
  assert.deepEqual(s.files, ['청렴서약서.txt', '과업지시서.txt'], '받은 첨부 이름(서약서는 글만 보탬)');
  assert.equal(s.fit, '다짐'); assert.equal(s.direct, true, '규격서에 운영 위탁 말');
  assert.equal(s.budget, 360000000, '규격서 사업예산'); assert.equal(s.period, '계약 24개월');
  assert.ok(s.quals.some((q) => /생활스포츠지도사/.test(q)), JSON.stringify(s.quals));
  assert.ok(s.quals.some((q) => /실적/.test(q)), JSON.stringify(s.quals));
  assert.ok(!s.quals.some((q) => /개인정보|서약/.test(q)), '서약·유의사항 문장은 자격이 아님');
  assert.equal(s.qualFrom, 'sentences', '규격서엔 참가자격 절이 없어 자격 문장만 모음');
  assert.equal(row.row.eligibility?.vision, undefined, 'AI 사진 읽기 안 함');
});

test('② 정기 실행이 남은 사전규격을 이어 읽음 · 카드 한 줄 판단(관심 사업·할 수 있는 일·자격·규격서 예산·기간·근거) · 의견 마감 뜻 · 먼 일·첨부 없음', async () => {
  await pre('PA', { title: '시험시 국민체육센터 헬스장 위탁운영 용역', issuer: '시험시', deadline_at: at(d(7)), attachment_urls: [url('/pre/form-a.txt'), url('/pre/spec-a.txt')] });
  await pre('PB', { title: '시험구 체육센터 운영 위탁 용역', issuer: '시험구', deadline_at: at(d(8)), budget_amount: '420000000' }); // 첨부 없음
  await pre('PL', { title: '시험병원 보안관제 용역', issuer: '시험의료원', deadline_at: at(d(9)), attachment_urls: [url('/pre/spec-l.txt')] });
  await tick();
  const pa = (await rowOf('PA')).pre_spec, pb = (await rowOf('PB')).pre_spec, pl = (await rowOf('PL')).pre_spec;
  assert.ok(pa && !pa.error, JSON.stringify(pa)); assert.equal(pb?.error, '첨부 없음'); assert.ok(pl && !pl.error, JSON.stringify(pl));
  const r = await bids('tab=prespec');
  const by = Object.fromEntries(r.items.map((n) => [n.id, n]));
  const ja = by.PA.pre.judge;
  assert.equal(ja.can, 'yes'); assert.equal(ja.read, true);
  assert.match(ja.cardLine, /우리가 할 수 있는 일/); assert.match(ja.cardLine, /생활스포츠지도사/); assert.match(ja.cardLine, /규격서 예산 3\.6억 원/); assert.match(ja.cardLine, /계약 24개월/);
  assert.match(ja.basis, /^규격서 읽음\(청렴서약서\.txt 외 1\)$/);
  const jb = by.PB.pre.judge;
  assert.equal(jb.read, false); assert.equal(jb.basis, '규격서 첨부 없음 — 제목·분류로 판단');
  assert.equal(jb.budgetFrom, 'source'); assert.doesNotMatch(jb.cardLine, /예산/, '원천 배정예산은 카드에 따로 한 줄 — 판단 줄에 두 번 안 씀'); assert.match(jb.line, /배정예산 4\.2억 원/);
  assert.equal(by.PL.pre.judge.can, 'far'); assert.match(by.PL.pre.judge.cardLine, /먼 일\(관련 낮음\)/);
  // 띠(진행 중)에도 같은 판단
  const o = await bids('tab=open');
  assert.equal(o.prespecSoon.items.find((n) => n.id === 'PA')?.pre?.judge?.can, 'yes');
  assert.equal(o.items.find((n) => n.id === 'PA')?.pre?.judge?.can, 'yes', '진행 중 목록 카드에도');
});

test('② 회사 자격 표와 대조 — 모자라면 \'자격 모자람: …\'', async () => {
  await ctx.owner.ok('PUT', '/api/sales/digest/prefs', { quals: { sport1: 0, sport2: 1 } });
  const r = await bids('tab=prespec');
  const j = r.items.find((n) => n.id === 'PA').pre.judge;
  assert.equal(j.can, 'gap', JSON.stringify(j)); assert.match(j.canLabel, /^자격 모자람: .*생활스포츠지도사.*부족/);
  await ctx.owner.ok('PUT', '/api/sales/digest/prefs', { quals: { sport1: 1, sport2: 3 } });
  assert.equal((await bids('tab=prespec')).items.find((n) => n.id === 'PA').pre.judge.can, 'yes', '자격이 되면 할 수 있는 일');
});

test('③ 아침 메일 \'사전규격 — 의견 받는 중\' 줄에 판단 + 의견 마감 뜻(html·글자)', async () => {
  const html = (await ctx.owner.req('GET', '/api/sales/digest?preview=html')).body;
  assert.match(html, /data-digest-section="prespec"/);
  assert.ok(html.includes(NOTE), '의견 마감 뜻 한 줄');
  const rows = [...html.matchAll(/data-digest-prespec-row="1">.*?<\/div>/g)].map((m) => m[0]);
  const ra = rows.find((x) => x.includes('시험시 국민체육센터 헬스장 위탁운영 용역')); assert.ok(ra, rows.join('\n'));
  assert.match(ra, /우리가 할 수 있는 일/); assert.match(ra, /규격서 예산 3\.6억 원/); assert.match(ra, /규격서 읽음/);
  const rb = rows.find((x) => x.includes('시험구 체육센터 운영 위탁 용역')); assert.ok(rb);
  assert.match(rb, /배정예산 4\.2억/); assert.match(rb, /규격서 읽기 전 — 제목으로 판단/);
  const text = (await ctx.owner.req('GET', '/api/sales/digest?preview=text')).body;
  assert.ok(text.includes(`  ${NOTE}`), '글자 메일에도');
});

test('④ 분류 칸이 빈 관련 공고는 수집 규칙으로 채워 보여 줌(clsAuto) · 회사가 고른 분류·적힌 분류는 그대로', async () => {
  await pre('PE', { title: '시험동 체육센터 헬스장 위탁운영 용역', issuer: '시험동', deadline_at: at(d(5)) });
  await pre('PF', { title: '시험면 수영장 위탁운영 용역', issuer: '시험면', deadline_at: at(d(5)), classification: '중장기 영업리드' });
  const by = Object.fromEntries((await bids('tab=prespec')).items.map((n) => [n.id, n]));
  assert.equal(by.PE.classification, '즉시 검토'); assert.equal(by.PE.clsAuto, true);
  assert.equal(by.PF.classification, '중장기 영업리드'); assert.equal(by.PF.clsAuto, false);
  const [stored] = await sql`select row->>'classification' as c from sales_src_rows where src_id = 'PE'`;
  assert.equal(stored.c, null, '저장은 하지 않음');
});

test('⑤ 규격서를 못 받으면 까닭을 남기고 제목·분류로 판단 · AI(사진 읽기·항목 정리)는 부르지 않음', async () => {
  await pre('PS', { title: '시험리 체육시설 위탁운영 용역', issuer: '시험리', deadline_at: at(d(6)), attachment_urls: [url('/pre/none.pdf')] });
  await tick();
  const row = await rowOf('PS');
  assert.equal(row.pre_spec?.error, '못 받음', JSON.stringify(row.pre_spec));
  assert.equal(row.eligibility?.vision, undefined); assert.equal(row.eligibility?.ai, undefined, 'AI 항목 정리 안 함');
  const j = (await bids('tab=prespec')).items.find((n) => n.id === 'PS').pre.judge;
  assert.equal(j.basis, '규격서 못 받음 — 제목·분류로 판단'); assert.equal(j.can, 'yes', '제목으로 맞음(체육시설 위탁)');
});

test('다른 회사: 다짐 규칙으로 본 관심 사업·운영 위탁 말은 쓰지 않음(사전규격 카드 자체가 없음)', async () => {
  await sql`delete from signup_attempts`;
  const c = new Client('ceo@prespec-232.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@prespec-232.test', password: 'signup-pass-1234', name: '새대표', mode: 'team', company: '시험상회', industry: '외식·카페', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  await c.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await c.ok('PUT', '/api/sales/options', { bids: true });
  const o = await c.ok('GET', '/api/sales/src?view=bids&tab=open');
  assert.ok(!/우리가 할 수 있는 일|R26BD232/.test(JSON.stringify(o)), '다짐 공고·판단이 새지 않음');
});
