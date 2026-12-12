// #246(데스크톱 12/08 대표 '하이링크는 정보통신공사업 면허 없음 → 면허 업체와 협업'): K-apt '커뮤니티 예약관리 시스템 용역'·'커뮤니티 운영관리 시스템'·
// '주민공동시설 출입' 공고를 하이링크로 잡는지 + 공고 줄에 '공사 없음(면허 조건 없음)' / '정보통신공사업 면허 필요'를 공고문 참가자격 절로 나눠 표시
// 구조 시험 — 실제 K-apt 공고문 판정은 운영에서 데스크톱 확인
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const P = await import('../../src/lib/sales/collectors/procurement.ts');
const plus = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() + n * 864e5));
const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
let srv, ctx, sql;
const put = async (ext, title, o = {}) => {
  const id = randomUUID();
  const row = { id, source_type: 'kapt_bid', source_external_id: ext, source_url: `https://www.k-apt.go.kr/bid/bidDetail.do?bidNum=${ext}`, title, issuer: '시험 단지', bid_category: '사업자 - 용역 - 기타',
    current_status: '진행중', notice_kind: 'new', posted_date: plus(-1), deadline_at: `${plus(6)}T17:00:00+09:00`, first_seen_at: ago(1), related: true, fit_business: '하이링크', matched_keywords: [], classification: '즉시 검토', ...o };
  await sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('global', 'procurement_notices', ${id}, ${sql.json(row)}, 'src')`; return id;
};
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('수집 판정: 커뮤니티 예약관리·운영관리 시스템·주민공동시설 출입 공고 = 하이링크(다짐 아님)', () => {
  for (const t of ['[경기] 커뮤니티 예약관리 시스템 용역', '[인천] 커뮤니티(주민공동시설) 예약관리 시스템 용역', '[서울] 커뮤니티 운영관리 시스템 구축', '[경기] 주민공동시설 출입 관리 시스템', '[서울] 주민공동시설 출입통제 시스템 설치공사']) {
    const f = P.matchFit(t);
    assert.equal(f.fit, '하이링크', `${t} — ${JSON.stringify(f)}`);
  }
});

test('면허 표시 규칙: 참가자격 절 · 업종 제한 칸 · 제목의 공사 · 못 읽은 공고는 표시 없음', () => {
  const H = { fit_business: '하이링크', title: '[경기] 커뮤니티 예약관리 시스템 용역', bid_category: '사업자 - 용역 - 기타' };
  assert.equal(P.licenseNeed({ ...H, eligibility: { text: '1. 참가자격\n가. 소프트웨어사업자로 신고한 업체\n나. 최근 3년 이내 공동주택 커뮤니티 예약 시스템 납품 실적 1건 이상' } }), P.NO_WORKS_NOTE);
  assert.equal(P.licenseNeed({ ...H, eligibility: { text: '참가자격: 정보통신공사업 면허를 보유한 업체로서 …' } }), P.ICT_LICENSE_NOTE);
  assert.equal(P.licenseNeed({ ...H, license_limit: '정보통신공사업(0036)' }), P.ICT_LICENSE_NOTE, '업종 제한 칸(API)만 있어도');
  assert.equal(P.licenseNeed({ ...H, eligibility: { text: '참가자격: 전기공사업 등록 업체' } }), '전기공사업 면허 필요');
  assert.equal(P.licenseNeed({ ...H, eligibility: { text: '「전기공사업법」에 따른 안전 기준을 지킬 것. 소프트웨어사업자.' } }), P.NO_WORKS_NOTE, "법 이름(○○공사업법)은 면허 조건 아님");
  assert.equal(P.licenseNeed({ ...H, title: '[서울] 주민공동시설 출입통제 시스템 설치공사', eligibility: { text: '참가자격: 소프트웨어사업자' } }), null, '제목에 공사가 있으면 공사 없음이라 하지 않음');
  assert.equal(P.licenseNeed({ ...H, eligibility: { text: '참가자격: 소프트웨어사업자' }, issuer: '한국토지주택공사' }), P.NO_WORKS_NOTE);
  assert.equal(P.licenseNeed({ ...H, title: '[경기] 한국토지주택공사 커뮤니티 예약관리 시스템 용역', eligibility: { text: '참가자격: 소프트웨어사업자' } }), P.NO_WORKS_NOTE, "기관 이름의 '공사'는 공사 아님");
  assert.equal(P.licenseNeed(H), null, '참가자격을 아직 못 읽었으면 표시 없음(추측 안 함)');
  assert.equal(P.licenseNeed({ ...H, fit_business: '다짐', eligibility: { text: '정보통신공사업' } }), null, '하이링크 공고만');
});

test('입찰 목록 줄에 license 칸', async () => {
  await put('X-246-A', '[경기] 커뮤니티 예약관리 시스템 용역', { eligibility: { text: '1. 참가자격\n가. 소프트웨어사업자로 신고한 업체' } });
  await put('X-246-B', '[인천] 주민공동시설 출입 관리 시스템 구축', { eligibility: { text: '참가자격: 정보통신공사업 면허를 보유한 업체' } });
  await put('X-246-C', '[서울] 커뮤니티 운영관리 시스템 구축');
  const items = (await ctx.owner.ok('GET', `/api/sales/src?view=bids&tab=all&q=${encodeURIComponent('시스템')}`)).items;
  const of = (re) => items.find((i) => re.test(i.title));
  assert.equal(of(/예약관리 시스템 용역/)?.license, '공사 없음(면허 조건 없음)', JSON.stringify(items.map((i) => [i.title, i.license])));
  assert.equal(of(/출입 관리 시스템/)?.license, '정보통신공사업 면허 필요');
  assert.equal(of(/운영관리 시스템/)?.license ?? null, null, '참가자격 못 읽음 → 표시 없음');
});
