// #230(데스크톱 12/05 — 현장 사진이 팀 폴더에 수십 장이라 한 장씩 [수정]으로 태그 넣기는 어려움): 자료실에서 고른 사진 여러 장에 '광고참고' 표시 넣기·빼기
// 권한은 태그 고치기와 같음(자료 정리 권한 없으면 처음부터 403) · 다른 회사 자료는 없는 것처럼 · 사진이 아닌 것·기밀·내 파일·'쓰지않음' 사진은 건너뜀
// 태그와 바꾼 때만 고침('정리 필요'·AI 정리 제안은 그대로) · 같은 표시 두 번 넣지 않음 · 빼기는 띄어 쓴 '광고 참고'도 뺌 · 감사 기록
// #231(데스크톱 12/05 권고): 넣을 때는 얼굴 · 동의 확인·기밀 후보·기밀 단어 사진도 건너뛰고 까닭(kind)을 돌려줌
// 사람 이름·회사 이름은 시험 자료의 지어낸 이름
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, ctx, sql, other; const F = {};
async function up(c, name, extra = {}) {
  const r = await c.ok('POST', '/api/library', { fileName: name, mimeType: 'text/plain', size: 4, folder: extra.folder ?? '', ...extra });
  await fetch(BASE + r.upload.url, { method: 'PUT', headers: r.upload.headers, body: Buffer.from('abcd') });
  await c.ok('POST', `/api/library/${r.id}/complete`);
  return r.id;
}
/** 올린 뒤 사진으로 바꿈(시험 서버는 진짜 사진을 읽지 않음) */
async function photo(c, name, extra = {}) {
  const id = await up(c, name, extra);
  await sql`update library_files set mime_type = ${extra.mime ?? 'image/jpeg'} where id = ${id}`;
  return id;
}
const tags = async (id) => (await sql`select tags from library_files where id = ${id}`)[0].tags;
const adRef = (c, ids, on) => c.req('POST', '/api/library/ad-ref', { ids, on });

before(async () => {
  await resetDb(); srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1' }); sql = testDb(); ctx = await bootstrap();
  await ctx.owner.ok('POST', '/api/library/folders', { path: '운영/현장 사진' });
  F.p1 = await photo(ctx.owner, '헬스장 전경.jpg', { folder: '운영/현장 사진' });
  F.p2 = await photo(ctx.owner, '헬스장 기구.png', { folder: '운영/현장 사진', mime: 'image/png' });
  F.gif = await photo(ctx.owner, '움짤.gif', { folder: '운영/현장 사진', mime: 'image/gif' });
  F.txt = await up(ctx.owner, '운영 지침.txt', { folder: '운영' });
  F.conf = await photo(ctx.owner, '계약 현장.jpg', { folder: '운영/현장 사진' });
  await sql`update library_files set security = 'confidential' where id = ${F.conf}`;
  F.mine = await photo(ctx.owner, '내 사진.jpg', { scope: 'mine' });
  F.skip = await photo(ctx.owner, '쓰지 않을 사진.jpg', { folder: '운영/현장 사진' });
  await sql`update library_files set tags = array_append(tags, '쓰지않음') where id = ${F.skip}`;
  // '정리 필요'·AI 제안이 남은 사진 — 표시만 넣어도 그대로여야
  await sql`update library_files set needs_review = true, organize_preview = ${sql.json({ folder: '운영/현장 사진/헬스장' })} where id = ${F.p1}`;
  // 다른 회사(가입) + 그 회사 사진
  const c = new Client('ceo@adref-230.test');
  const r = await c.ok('POST', '/api/auth/signup', { email: 'ceo@adref-230.test', password: 'signup-pass-1234', name: '새대표', mode: 'team', company: '다른회사', industry: '기타', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await c.ok('POST', '/api/auth/verify', { token: r.devLink.split('/').pop() });
  other = { c };
  other.p = await photo(c, '다른회사 로비.jpg');
});
after(async () => { srv?.proc.kill(); await sql?.end(); });

describe('#230 자료실 광고 참고 여러 장 표시', () => {
  test('대표: 사진 2장 표시 · 사진 아닌 것·gif·기밀·내 파일·쓰지않음은 건너뜀(까닭) · 정리 필요·AI 제안은 그대로 · 감사 기록', async () => {
    const r = await (await adRef(ctx.owner, [F.p1, F.p2, F.gif, F.txt, F.conf, F.mine, F.skip], true)).body;
    assert.equal(r.done, 2, JSON.stringify(r));
    const why = Object.fromEntries(r.skipped.map((s) => [s.id, s.reason]));
    assert.match(why[F.gif], /사진\(jpg·png·webp\)만/); assert.match(why[F.txt], /사진\(jpg·png·webp\)만/);
    assert.match(why[F.conf], /기밀/); assert.match(why[F.mine], /내 파일/); assert.match(why[F.skip], /쓰지않음/);
    const kind = Object.fromEntries(r.skipped.map((s) => [s.id, s.kind])); // #231 화면이 까닭별 장수를 세는 값
    assert.deepEqual([kind[F.gif], kind[F.txt], kind[F.conf], kind[F.mine], kind[F.skip]], ['type', 'type', 'conf', 'mine', 'skipmark']);
    assert.ok((await tags(F.p1)).includes('광고참고')); assert.ok((await tags(F.p2)).includes('광고참고'));
    for (const id of [F.gif, F.txt, F.conf, F.mine, F.skip]) assert.ok(!(await tags(id)).includes('광고참고'), `건너뛴 것은 그대로 ${id}`);
    const [p1] = await sql`select needs_review, organize_preview from library_files where id = ${F.p1}`;
    assert.equal(p1.needs_review, true, '정리 필요 표시는 그대로'); assert.ok(p1.organize_preview, 'AI 정리 제안도 그대로');
    const logs = await sql`select target_id, detail from audit_logs where action = 'library.adref_set' order by created_at`;
    assert.deepEqual(logs.map((l) => l.target_id).sort(), [F.p1, F.p2].sort()); assert.ok(logs.every((l) => l.detail.on === true));
  });

  test('다시 눌러도 표시는 한 번만 · 빼기는 띄어 쓴 \'광고 참고\'도 뺌 · 다른 태그는 그대로', async () => {
    const again = await (await adRef(ctx.owner, [F.p1], true)).body;
    assert.equal(again.done, 1);
    assert.equal((await tags(F.p1)).filter((t) => t === '광고참고').length, 1, '두 번 넣지 않음');
    assert.equal((await sql`select count(*)::int n from audit_logs where action = 'library.adref_set' and target_id = ${F.p1}`)[0].n, 1, '바뀐 것 없으면 기록 안 남김');
    await sql`update library_files set tags = array_cat(tags, array['광고 참고', '헬스장']) where id = ${F.p2}`;
    const off = await (await adRef(ctx.owner, [F.p1, F.p2], false)).body;
    assert.equal(off.done, 2, JSON.stringify(off));
    assert.ok(!(await tags(F.p1)).some((t) => t.replace(/\s+/g, '') === '광고참고'));
    const t2 = await tags(F.p2);
    assert.ok(!t2.some((t) => t.replace(/\s+/g, '') === '광고참고'), t2.join(',')); assert.ok(t2.includes('헬스장'), '다른 태그는 그대로');
  });

  test('직원(자료 정리 없음)은 처음부터 403 · 켜면 됨 · 볼 수 없는 부서·팀 사진은 건너뜀', async () => {
    const s = ctx.staffA.client;
    assert.equal((await adRef(s, [F.p1], true)).status, 403);
    assert.ok(!(await tags(F.p1)).includes('광고참고'));
    await ctx.owner.ok('PUT', '/api/admin/menu-perms', { menu: 'library_manage', userId: ctx.staffA.id, level: 'use' });
    const team = (await ctx.owner.ok('POST', '/api/teams', { name: '시험 현장부', kind: 'dept', members: [{ userId: ctx.ownerId, lead: true }] })).id;
    F.team = await photo(ctx.owner, '현장팀 사진.jpg', { scope: 'team', teamId: team });
    const r = await (await adRef(s, [F.p1, F.team], true)).body;
    assert.equal(r.done, 1, JSON.stringify(r)); assert.deepEqual(r.skipped.map((x) => x.id), [F.team]); assert.equal(r.skipped[0].kind, 'perm');
    assert.ok((await tags(F.p1)).includes('광고참고')); assert.ok(!(await tags(F.team)).includes('광고참고'), '그 팀 구성원이 아니면 못 함');
    // 대표는 팀 사진도 됨(부서·팀 현장 사진도 광고 참고 후보)
    assert.equal((await (await adRef(ctx.owner, [F.team], true)).body).done, 1);
    assert.ok((await tags(F.team)).includes('광고참고'));
  });

  test('다른 회사 사진은 없는 것처럼(건너뜀·그대로) · 다른 회사에서 우리 사진도 · 잘못된 값 400', async () => {
    const r = await (await adRef(ctx.owner, [other.p], true)).body;
    assert.equal(r.done, 0); assert.match(r.skipped[0].reason, /자료가 없습니다/); assert.equal(r.skipped[0].kind, 'perm');
    assert.ok(!(await tags(other.p)).includes('광고참고'));
    const back = await (await adRef(other.c, [F.p2], true)).body;
    assert.equal(back.done, 0); assert.match(back.skipped[0].reason, /자료가 없습니다/);
    assert.ok(!(await tags(F.p2)).includes('광고참고'));
    assert.equal((await adRef(ctx.owner, [], true)).status, 400, '빈 목록');
    assert.equal((await adRef(ctx.owner, ['abc'], true)).status, 400, '모양이 틀린 id');
    assert.equal((await ctx.owner.req('POST', '/api/library/ad-ref', { ids: [F.p1] })).status, 400, 'on 빠짐');
  });

  test('#231·#235 넣을 때: 얼굴·규칙 기밀 제안 미확인·기밀 단어(사진 속 글자) 사진은 건너뜀(까닭) · 옮기며 붙은 기밀 후보 표시만 있는 현장 사진은 넣음(대표 12/05 (가)) · 등급 확인하면 됨 · 한 장씩 [수정]과 빼기는 됨', async () => {
    const dir = { folder: '운영/현장 사진' };
    const [{ tenant }] = await sql`select tenant from library_files where id = ${F.p1}`;
    const [mv] = await sql`insert into library_folder_moves (tenant, created_by, folder, from_scope, to_scope) values (${tenant}, ${ctx.ownerId}, '운영', 'company', 'team') returning id`;
    const face = await photo(ctx.owner, '로비 안내 데스크.jpg', dir);
    await sql`update library_files set vision = ${sql.json({ kind: 'photo', faces: true, people: 1 })} where id = ${face}`;
    const cand = await photo(ctx.owner, '기구 배치.jpg', dir);
    await sql`update library_files set conf_candidate = ${mv.id} where id = ${cand}`;
    const sugg = await photo(ctx.owner, '락커 구역.jpg', dir);
    await sql`update library_files set security_suggested = 'confidential', security_confirmed = false where id = ${sugg}`;
    const word = await photo(ctx.owner, '골프 시뮬레이터 화면.jpg', dir);
    await sql`update library_files set security_suggested = null, vision = ${sql.json({ kind: 'photo', text: '관리자 비밀번호 0000', caption: '시뮬레이터 설정 화면' })} where id = ${word}`;
    const ok = await photo(ctx.owner, '스트레칭 구역.jpg', dir);
    // 옮기며 붙은 후보 표시 + 얼굴이 나온 사진은 얼굴 때문에 건너뜀(후보 표시를 풀어도 얼굴·단어 검사는 그대로)
    const candFace = await photo(ctx.owner, '기구 배치 2.jpg', dir);
    await sql`update library_files set conf_candidate = ${mv.id}, vision = ${sql.json({ kind: 'photo', faces: true, people: 1 })} where id = ${candFace}`;
    const r = await (await adRef(ctx.owner, [face, cand, sugg, word, ok, candFace], true)).body;
    assert.equal(r.done, 2, JSON.stringify(r));
    const k = Object.fromEntries(r.skipped.map((s) => [s.id, s]));
    assert.equal(k[face].kind, 'faces'); assert.match(k[face].reason, /얼굴이 나온 사진.*\[수정\]/);
    assert.equal(k[candFace].kind, 'faces');
    assert.ok(!k[cand], '옮기며 붙은 기밀 후보 표시만 있는 현장 사진은 넣음(#235 (가))');
    assert.equal(k[sugg].kind, 'cand'); assert.match(k[sugg].reason, /규칙이 '기밀'로 제안/);
    assert.equal(k[word].kind, 'word'); assert.match(k[word].reason, /기밀 단어/);
    for (const id of [face, sugg, word, candFace]) assert.ok(!(await tags(id)).includes('광고참고'), `건너뛴 사진은 그대로 ${id}`);
    assert.ok((await tags(ok)).includes('광고참고'));
    assert.ok((await tags(cand)).includes('광고참고'));
    assert.ok((await sql`select conf_candidate from library_files where id = ${cand}`)[0].conf_candidate, '후보 표시는 그대로 — 등급은 대표가 정함');
    // 대표가 등급을 확인하면(같은 등급 저장 = 확인) 됨
    await ctx.owner.ok('PATCH', `/api/library/${sugg}`, { security: 'internal' });
    const again = await (await adRef(ctx.owner, [sugg], true)).body;
    assert.equal(again.done, 1, JSON.stringify(again));
    // 얼굴 사진: 동의를 확인했다면 한 장씩 [수정]에서 넣음(막지 않음) · 여러 장 빼기는 언제나
    await ctx.owner.ok('PATCH', `/api/library/${face}`, { tags: ['광고참고'] });
    assert.ok((await tags(face)).includes('광고참고'));
    const off = await (await adRef(ctx.owner, [face, word], false)).body;
    assert.equal(off.done, 2, JSON.stringify(off));
    assert.ok(!(await tags(face)).includes('광고참고'));
  });

  test('목록에 표시가 보임(#광고참고)', async () => {
    const d = await ctx.owner.ok('GET', `/api/library?folder=${encodeURIComponent('운영/현장 사진')}`);
    const f = d.files.find((x) => x.id === F.p1);
    assert.ok(f?.tags.includes('광고참고'), JSON.stringify(f?.tags));
  });
});
