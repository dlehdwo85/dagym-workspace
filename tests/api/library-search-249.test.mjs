// #249(데스크톱 12/08 15:20 대표 "자료실에서 검색하면 연관되지 않은 게 나올 때가 많다"): 검색 순서 = 관련도
// · 제목·파일명 > 태그 > 폴더 > 설명 > 본문 · 본문에만 있는 자료는 맨 뒤(bodyOnly 수) · 줄마다 찾은 곳(match_in)
// · 자료실 화면(sort=rel)·고르기 창(sort 없음) 같은 순서 · 열 머리를 고르면(sort=name:asc) 그 정렬 · 권한 그대로
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql; const F = {};
before(async () => {
  await resetDb(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  const ins = async (k, { folder = '자료', title, name, tags = [], desc = null, text = null, ago, by = ctx.ownerId, scope = 'company' }) => {
    F[k] = (await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, tags, description, text_content, created_at, updated_at)
      values ('default', 'work', ${folder}, ${title}, ${name}, 'application/pdf', 1000, ${by}, 'ready', 'upload', ${scope}, ${tags}, ${desc}, ${text},
        now() - make_interval(days => ${ago}), now() - make_interval(days => ${ago})) returning id`)[0].id;
  };
  // 본문에만 '수영'이 든 자료가 이름(가나다)으로는 앞에, 수정일로도 최근 — 예전에는 제목 일치가 뒤로 밀림
  await ins('body1', { title: '가 월간 보고', name: '가월간.pdf', text: '이번 달 수영장 이용자가 늘었습니다', ago: 1 });
  await ins('body2', { title: '나 회의록', name: '나회의록.pdf', text: '수영 강사 채용 논의', ago: 2 });
  await ins('title', { title: '하 수영장 운영 계약서', name: '계약.pdf', ago: 30 });
  await ins('file', { title: '타 시설 목록', name: '수영장_시설.pdf', ago: 31 });
  await ins('tag', { title: '파 시설 사진', name: '사진.pdf', tags: ['수영'], ago: 20 });
  await ins('folder', { folder: '수영/점검', title: '다 점검표', name: '점검.pdf', ago: 10 });
  await ins('desc', { title: '라 공지', name: '공지.pdf', desc: '겨울 수영 강습 안내', ago: 5 });
  await ins('none', { title: '마 관련 없음', name: '없음.pdf', text: '헬스장 이야기', ago: 0 });
  await ins('mine', { title: '수영 대표만', name: '대표만.pdf', ago: 0, scope: 'mine' }); // 직원은 존재도 모름
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

const list = (c, qs) => c.ok('GET', `/api/library?space=work&${new URLSearchParams(qs)}`);
const order = (r) => r.files.map((f) => Object.keys(F).find((k) => F[k] === f.id));

test('자료실 화면(sort=rel): 제목·파일명 > 태그 > 폴더 > 설명 > 본문 · 본문만은 맨 뒤 · 찾은 곳 · bodyOnly', async () => {
  const r = await list(ctx.staffA.client, { q: '수영', sort: 'rel', roots: '1', all: '1' });
  assert.deepEqual(order(r), ['title', 'file', 'tag', 'folder', 'desc', 'body1', 'body2'], '같은 칸 안에서는 최근 수정 순');
  assert.equal(r.bodyOnly, 2);
  const by = Object.fromEntries(r.files.map((f) => [Object.keys(F).find((k) => F[k] === f.id), f]));
  assert.deepEqual(by.title.match_in, ['title']); assert.deepEqual(by.tag.match_in, ['tag']); assert.deepEqual(by.folder.match_in, ['folder']);
  assert.deepEqual(by.desc.match_in, ['desc']); assert.deepEqual(by.body1.match_in, ['body']);
  assert.equal(by.title.rel_meta, true); assert.equal(by.body1.rel_meta, false);
  assert.match(by.body1.snippet, /수영장 이용자/); assert.equal(by.title.snippet, null, '본문이 없으면 본문 줄도 없음');
  assert.equal(r.total, 7);
});

test('고르기 창(sort 없음: 업무 첨부·메일·공지·마케팅)도 같은 순서 · 여러 낱말은 모두 제목에 있는 것 먼저', async () => {
  const r = await list(ctx.staffA.client, { q: '수영', limit: '30' });
  assert.deepEqual(order(r), ['title', 'file', 'tag', 'folder', 'desc', 'body1', 'body2']);
  assert.equal(r.bodyOnly, undefined, '고르기 창에는 묶음 수를 보내지 않음');
  const two = await list(ctx.staffA.client, { q: '수영 계약서', limit: '30' });
  assert.deepEqual(order(two), ['title']);
});

test('검색 중에 열 머리(이름순)를 고르면 그 정렬 · 검색어가 없으면 전과 같음', async () => {
  const r = await list(ctx.staffA.client, { q: '수영', sort: 'name:asc', roots: '1', all: '1' });
  assert.deepEqual(order(r), ['body1', 'body2', 'folder', 'desc', 'file', 'tag', 'title'], '가나다순');
  assert.equal(r.bodyOnly, undefined);
  const plain = await list(ctx.staffA.client, { scope: 'company', dir: '자료', sort: 'name:asc' });
  assert.ok(plain.files.every((f) => !('match_in' in f)), '검색어 없으면 찾은 곳 칸 없음');
});

test('권한 그대로: 다른 사람의 내 파일은 검색에도 안 나옴 · 대표 본인은 보임', async () => {
  assert.ok(!order(await list(ctx.staffA.client, { q: '수영', sort: 'rel', roots: '1', all: '1' })).includes('mine'));
  const own = await list(ctx.owner, { q: '수영', sort: 'rel', roots: '1', all: '1' });
  assert.equal(order(own)[0], 'mine', '제목 일치 + 가장 최근');
});
