// #261(워크인_집데스크톱 12/09 — 대표 "온비드 공고번호로 어떻게 검색하는지 모르겠다, 온비드 첫 화면만 보이고 공고가 안 보임"):
// ① 온비드 줄은 온비드공고번호(숫자)·공매번호가 있으면 [원문] = 공고 상세(GET 주소) · 모르면 '온비드 공고검색 → 공고명 칸에 (제목 앞부분)' 안내
// ② 온비드 API 에는 첨부 칸이 없음 → 상세 화면의 첨부 목록(fn_setPbancAttachFileList)을 읽어 줄에 저장 · 참가자격 읽기가 그 공고문을 읽음
// (구조 시험 — 가짜 온비드 화면·파일. 운영 서버에서 온비드가 열리는지·실제 공고문 읽기는 운영에서)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

const PORT = 3398;
const DOC = `입찰공고\n1. 사용·수익허가 대상: 시험2동 주민센터 헬스장\n2. 입찰방법: 일반경쟁 최고가\n3. 참가자격\n가. 공고일 현재 체육시설업 신고를 마친 개인 또는 법인\n나. 시험시에 주소를 둔 자\n4. 제출서류\n가. 입찰참가신청서`;
const DTL = '/onbid/op/cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do';
const FILE = '/onbid/op/cm/syc/filemng/filemngprcs/FileMngPrcsController/dnldFile.do';
const HASH = 'JDOHHEADKFEOFEFFGIALHDJECLIJPPIMGCKMIGJFBJCFILIHOJFCDGPOJNEFADLD';
const page = `<html><script>
  $(function () {
    fn_setPbancAttachFileList([
      {
        "atchFileLstNo": "17141636",
        "atchSn": "3",
        "hashCrpsNo": "${HASH}",
        "btbdAtchFileNm": "입찰공고문.txt",
        "docKindCd": "1999"
      },
      {
        "atchFileLstNo": "17141636",
        "atchSn": "4",
        "hashCrpsNo": "${HASH}",
        "btbdAtchFileNm": "사용수익허가 조건.txt",
        "docKindCd": "2000"
      }
    ]);
  });
  function fn_setPbancAttachFileList(fileList) { /* 화면 함수 */ }
</script></html>`;
let srv, ctx, sql, fake; const hits = [];
const ID = '00000000-0000-4000-8000-000000261001';
const ID2 = '00000000-0000-4000-8000-000000261002';
const put = (id, row) => sql`insert into sales_src_rows (scope, tbl, src_id, row, origin) values ('global', 'procurement_notices', ${id}, ${sql.json({ id, related: true, fit_business: '다짐', notice_kind: 'new', current_status: '진행중',
  classification: '즉시 검토', posted_date: new Date().toISOString().slice(0, 10), first_seen_at: new Date().toISOString(), updated_at: new Date().toISOString(), deadline_at: new Date(Date.now() + 7 * 864e5).toISOString(), ...row })}, 'test')`;
const rowOf = async (id) => (await sql`select row from sales_src_rows where tbl = 'procurement_notices' and src_id = ${id}`)[0].row;

before(async () => {
  fake = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); hits.push(u.pathname + u.search);
    if (u.pathname === DTL && u.searchParams.get('onbidPbancNo') === '917760' && u.searchParams.get('pbctNo') === '10127936') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(page); }
    if (u.pathname === DTL) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end('<html>공고 없음</html>'); }
    if (u.pathname === FILE && u.searchParams.get('hashCrpsNo') === HASH) {
      const sn = u.searchParams.get('atchSn');
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${sn === '3' ? 'notice.txt' : 'terms.txt'}"` });
      return res.end(sn === '3' ? DOC : '사용수익허가 조건\n1. 허가기간: 3년');
    }
    res.writeHead(404); res.end('nope');
  }).listen(PORT);
  await resetDb(); srv = await startServer({ SALES_COLLECT_TEST_BASE: `http://localhost:${PORT}`, SALES_FILE_HOSTS: 'localhost', SALES_ELIGIBILITY: 'on', SALES_ELIGIBILITY_MAX: '10' }); sql = testDb(); ctx = await bootstrap();
  await sql`insert into app_settings (key, value) values ('sales_migrate_applied', ${sql.json({ tenant: 'default', at: new Date().toISOString(), daily: true })})`;
  await ctx.owner.ok('PUT', '/api/admin/spaces', { space: 'sales', on: true });
  await sql`insert into sales_cutover (tenant, writes_open, ok) values ('default', true, true) on conflict (tenant) do update set writes_open = true, ok = true`;
  // 예전 수집 줄: 원천 번호(source_external_id) = 온비드공고번호, onbid_ids 에 공매번호 — 주소는 공고 검색 화면
  await put(ID, { source_type: 'onbid_lease', source_external_id: '917760', notice_no: '202612-44147-00', onbid_ids: { pbctNo: '10127936' },
    source_url: 'https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancsrch/PbancClgInqController/mvmnSrchPbancClg.do', title: '[시험시] 시험2동 주민센터 헬스장 사용·수익허가 입찰', issuer: '시험구' });
  // 원래 시스템에서 옮겨 온 줄: 첫 화면 주소·번호 모름
  await put(ID2, { source_type: 'onbid_lease', source_external_id: '202612-44147-00-10127936', source_url: 'https://www.onbid.co.kr/', title: '시험3동 체육관 헬스장 사용·수익허가', issuer: '시험구' });
});
after(async () => { srv?.proc.kill(); fake?.close(); await sql?.end(); });

test('① [원문] — 번호가 있으면 온비드 공고 상세 · 번호를 모르면 공고명 앞부분 검색 안내', async () => {
  const items = (await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=all')).items;
  const a = items.find((x) => String(x.id) === ID), b = items.find((x) => String(x.id) === ID2);
  assert.ok(a && b, items.map((x) => x.title).join(' / '));
  assert.deepEqual([a.url, a.search], ['https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do?onbidPbancNo=917760&pbctNo=10127936', null]);
  assert.deepEqual(b.search, { site: '온비드 공고검색', home: 'https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancsrch/PbancClgInqController/mvmnSrchPbancClg.do', label: '공고명', no: '시험3동 체육관 헬스장', how: '공고명 칸에' });
});

test('② 참가자격 읽기 — 온비드 상세 화면의 첨부 목록을 읽어 줄에 저장하고 공고문에서 참가자격 절을 찾음', async () => {
  const { eligibility: e } = await ctx.owner.ok('POST', '/api/sales/eligibility', { id: ID });
  assert.ok(hits.some((h) => h.startsWith(DTL) && h.includes('onbidPbancNo=917760')), hits.join('\n'));
  assert.match(e.text ?? '', /체육시설업 신고/, JSON.stringify(e));
  assert.equal(e.error, null);
  const r = await rowOf(ID);
  assert.deepEqual(r.attachment_urls.map((f) => f.name), ['입찰공고문.txt', '사용수익허가 조건.txt']);
  assert.match(r.attachment_urls[0].url, /dnldFile\.do\?atchFileLstNo=17141636&atchSn=3&hashCrpsNo=JDOH/);
  // 목록에도 첨부가 붙음(공고문 내려받기)
  const it = (await ctx.owner.ok('GET', '/api/sales/src?view=bids&tab=all')).items.find((x) => String(x.id) === ID);
  assert.ok(JSON.stringify(it).includes('17141636'), JSON.stringify(it).slice(0, 600));
});

test('② 번호를 모르는 줄은 온비드 화면을 읽지 않음(첫 화면 주소로 헛걸음 안 함)', async () => {
  const n = hits.length;
  const { eligibility: e } = await ctx.owner.ok('POST', '/api/sales/eligibility', { id: ID2 });
  assert.equal(hits.length, n, hits.slice(n).join('\n'));
  assert.equal(e.error, '첨부 공고문 없음');
});
