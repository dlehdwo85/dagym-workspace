// 12/01 대표 "자료실 500개 넘어도 되게": 목록 화면(sort 를 넘김)은 서버가 지금 폴더 자료 전체에서 필터·정렬하고 limit 개만 보냄
// · total(필터에 맞는 전체 수)·facets(필터 칸 개수, 필터 적용 전) · 이름은 숫자 크기대로 · 하위 폴더 포함 · 방금 올린 파일(extra) · 권한은 전과 같음
// · sort 를 안 넘기는 예전 호출(첨부 고르기·검색 창)은 그대로(최대 500, total 없음)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql; const F = {};
const MB = 1048576;
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  const ins = (folder, title, name, mime, size, by, scope, agoSec) => sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, created_at, updated_at)
    values ('default', 'work', ${folder}, ${title}, ${name}, ${mime}, ${size}, ${by}, 'ready', 'upload', ${scope}, now() - make_interval(secs => ${agoSec}), now() - make_interval(secs => ${agoSec})) returning id`;
  // '대량' 폴더 650개(대표): 5번째마다 PDF, 나머지 엑셀 · 7번은 200MB · 1~10번은 방금(오늘), 나머지는 i일 전
  await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, created_at, updated_at)
    select 'default', 'work', '대량', '문서 ' || i, '문서' || i || case when i % 5 = 0 then '.pdf' else '.xlsx' end,
      case when i % 5 = 0 then 'application/pdf' else 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' end,
      case when i = 7 then 200 * ${MB}::bigint else 1000 + i end, ${ctx.ownerId}, 'ready', 'upload', 'company',
      now() - case when i <= 10 then make_interval(secs => i) else make_interval(days => i) end,
      now() - case when i <= 10 then make_interval(secs => i) else make_interval(days => i) end
    from generate_series(1, 650) i`;
  for (const n of [1, 2]) await ins('대량', `직원 자료 ${n}`, `직원${n}.hwp`, 'application/x-hwp', 5000, ctx.staffA.id, 'company', 400 * 86400);
  F.mine = (await ins('대량', '하 대표만', '대표만.txt', 'text/plain', 10, ctx.ownerId, 'mine', 100))[0].id; // 내 파일 — 직원은 존재도 모름
  for (const n of [1, 2, 3]) await ins('대량/하위', `하위 도면 ${n}`, `도면${n}.dwg`, 'application/octet-stream', 9000, ctx.ownerId, 'company', 50);
  F.other = (await ins('다른', '방금 올린 것', '방금.pdf', 'application/pdf', 300, ctx.ownerId, 'company', 1))[0].id;
  F.otherMine = (await ins('다른', '대표만 다른 폴더', '대표만2.pdf', 'application/pdf', 300, ctx.ownerId, 'mine', 1))[0].id;
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const list = (c, qs) => c.ok('GET', `/api/library?space=work&${new URLSearchParams(qs)}`);

test('650개 폴더: 200개씩 · total 전체 · 이름은 숫자 크기대로(문서 2 < 문서 10) · 더 보기(limit 400)는 이어지는 순서', async () => {
  const r = await list(ctx.owner, { dir: '대량', sort: 'name:asc', limit: '200' });
  assert.equal(r.files.length, 200);
  assert.equal(r.total, 653, '대표 650 + 직원 2 + 내 파일 1');
  assert.deepEqual(r.files.slice(0, 3).map((f) => f.title), ['문서 1', '문서 2', '문서 3']);
  assert.equal(r.files[9].title, '문서 10');
  assert.equal(r.capped, false);
  const r2 = await list(ctx.owner, { dir: '대량', sort: 'name:asc', limit: '400' });
  assert.equal(r2.files.length, 400);
  assert.deepEqual(r2.files.slice(0, 200).map((f) => f.id), r.files.map((f) => f.id), '앞 200개는 같은 순서');
  assert.equal(r2.files[200].title, '문서 201');
  // 끝까지: 653개 모두, 마지막은 '하 대표만'(ㅎ)
  const all = await list(ctx.owner, { dir: '대량', sort: 'name:asc', limit: '1000' });
  assert.equal(all.files.length, 653);
  assert.equal(all.files.at(-1).title, '하 대표만');
  assert.ok(all.files.every((f) => f.folder === '대량'), '하위 폴더는 빼고');
  // 전체 칸(태그·등급·권한 단계)이 그대로 실림
  assert.ok('effective_security' in r.files[0] && 'level' in r.files[0] && 'tags' in r.files[0] && r.files[0].created_by_name);
});

test('필터: 유형·수정한 날짜·크기·올린 사람 — 폴더 전체(500개 넘는 것 포함)에서 · facets 는 필터 전 개수', async () => {
  const pdf = await list(ctx.owner, { dir: '대량', sort: 'name:asc', kinds: 'pdf' });
  assert.equal(pdf.total, 130, '650 중 5번째마다');
  assert.ok(pdf.files.every((f) => f.mime_type === 'application/pdf'));
  assert.equal(pdf.facets.kinds.pdf, 130); assert.equal(pdf.facets.kinds.sheet, 520); assert.equal(pdf.facets.kinds.hwp, 2); assert.equal(pdf.facets.kinds.text, 1);
  const staffName = (await sql`select name from users where id = ${ctx.staffA.id}`)[0].name;
  assert.deepEqual(pdf.facets.owners.find((o) => o.id === ctx.staffA.id), { id: ctx.staffA.id, name: staffName, n: 2 });
  assert.equal((await list(ctx.owner, { dir: '대량', sort: 'name:asc', kinds: 'pdf,hwp' })).total, 132);
  const today = await list(ctx.owner, { dir: '대량', sort: 'updated:desc', date: 'today' });
  assert.equal(today.total, 11, '방금 10개 + 100초 전 내 파일');
  assert.equal(today.files[0].title, '문서 1', '최근 순');
  const kstDay = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(ms));
  const old = await list(ctx.owner, { dir: '대량', sort: 'updated:asc', date: 'custom', from: '2000-01-01', to: kstDay(Date.now() - 600 * 86400e3) });
  assert.equal(old.total, 51, '600일 넘은 문서 600~650');
  assert.deepEqual(old.files.slice(0, 3).map((f) => f.title), ['문서 650', '문서 649', '문서 648'], '오래된 순');
  const xl = await list(ctx.owner, { dir: '대량', sort: 'name:asc', size: 'xl' });
  assert.deepEqual(xl.files.map((f) => f.title), ['문서 7']);
  const big = await list(ctx.owner, { dir: '대량', sort: 'size:desc', limit: '3' });
  assert.equal(big.files[0].title, '문서 7');
  const staff = await list(ctx.owner, { dir: '대량', sort: 'name:asc', owners: ctx.staffA.id });
  assert.deepEqual(staff.files.map((f) => f.title), ['직원 자료 1', '직원 자료 2']);
  assert.equal((await list(ctx.owner, { dir: '대량', sort: 'name:asc', kinds: 'video' })).total, 0);
  // 모르는 값은 버림(전체로)
  assert.equal((await list(ctx.owner, { dir: '대량', sort: 'nope', kinds: 'zzz', size: 'huge', owners: 'x', date: 'bad' })).total, 653);
});

test('하위 폴더 포함 · 최상위 하위 포함 = 공간 전체 · 방금 올린 파일(extra)은 다른 폴더여도 · 권한은 전과 같음', async () => {
  assert.equal((await list(ctx.owner, { dir: '대량', sort: 'name:asc', sub: '1' })).total, 656);
  assert.equal((await list(ctx.owner, { dir: '대량/하위', sort: 'name:asc' })).total, 3);
  assert.equal((await list(ctx.owner, { dir: '', sort: 'name:asc' })).total, 0, '최상위에는 자료 없음');
  assert.equal((await list(ctx.owner, { dir: '', sort: 'name:asc', sub: '1' })).total, 658);
  const ex = await list(ctx.owner, { dir: '대량', sort: 'name:asc', extra: F.other, kinds: 'pdf' });
  assert.equal(ex.total, 131); assert.ok(ex.files.some((f) => f.id === F.other));
  // 직원: 대표의 '내 파일'은 목록·개수·extra 어디에도 없음
  const st = await list(ctx.staffA.client, { dir: '대량', sort: 'name:asc', extra: `${F.otherMine},${F.mine}`, limit: '1000' });
  assert.equal(st.total, 652);
  assert.ok(!st.files.some((f) => f.id === F.mine || f.id === F.otherMine));
  assert.equal(st.facets.kinds.text, undefined, '직원은 대표 내 파일(텍스트)을 개수로도 모름');
  // 검색은 폴더를 거르지 않음(전과 같음) + 정렬은 고른 대로
  const s = await list(ctx.owner, { q: '도면', dir: '대량', sort: 'name:desc' });
  assert.deepEqual(s.files.map((f) => f.title), ['하위 도면 3', '하위 도면 2', '하위 도면 1']);
});

test('예전 호출(sort 없음)은 그대로: 최근 바뀐 순 최대 500 · total 없음', async () => {
  const r = await list(ctx.owner, { limit: '5000' });
  assert.equal(r.files.length, 500);
  assert.equal(r.total, undefined);
  assert.equal(r.files.find((f) => f.folder === '대량').title, '문서 1', '최근 바뀐 순');
});
