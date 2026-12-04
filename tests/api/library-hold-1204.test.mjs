// #176 데스크톱 12/04 feb5967 확인 결과: '두정점 아크로텔 자료'(경로에 브랜드 없음, 자료 대부분 바디랩) → '운영실 자료/바디랩'(0.75) 2건이 남음,
// '커뮤니티 위탁운영 현장설명회 조사 종합' → '영업/지원사업'(0.6) — 입찰 자료라 지원사업 아님
// ①-2 사람이 이름 붙인 브랜드 자료 묶음 폴더는 같은 브랜드 폴더로도 흩지 않음(그 안 하위 폴더·다른 브랜드가 잘못 들어온 자료는 됨) ⑦ 입찰 자료 → 지원사업 금지
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, FAKE, ensureTls } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, ctx, sql;
before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await sql`insert into mkt_brands (tenant, name) values ('default', '바디랩'), ('default', '하이링크')`;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const organized = (folder, confidence = 0.9) => say({ folder, tags: ['시험'], title: '', summary: '시험 파일', confidence, security: 'internal' });
const photo = (caption) => ({ v: 1, caption, scene: '실내', kind: 'photo', text: 'none' });
async function ins(name, mime, folder, o = {}) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision, needs_review, organize_preview)
    values ('default', 'work', ${folder}, ${name.replace(/\.[^.]+$/, '')}, ${name}, ${mime}, 1234, ${ctx.ownerId}, 'ready', 'upload', ${o.tags ?? []},
      ${o.vision ? sql.json(o.vision) : null}, ${o.review ?? false}, ${o.preview ? sql.json(o.preview) : null}) returning id`;
  return f.id;
}
const redo = (id) => ctx.owner.ok('POST', `/api/library/${id}/organize`, { action: 'redo' });
const folderOf = async (id) => (await sql`select folder from library_files where id = ${id}`)[0].folder;
const PACK = '두정점 아크로텔 자료';

describe('#176 브랜드 자료 묶음 폴더 · 입찰 자료', () => {
  test('경로에 브랜드가 없어도 자료 대부분이 바디랩인 폴더 = 바디랩 묶음 — 같은 브랜드 폴더로도 안 옮김 · 안쪽 하위 폴더·다른 브랜드 자료는 됨', async () => {
    for (const n of [1, 2, 3, 4]) await ins(`비포애프터_${n}.jpg`, 'image/jpeg', PACK, { tags: ['바디랩', '회원 후기'], vision: photo('운동 전후 비교') });
    await ins('메모.txt', 'text/plain', PACK);
    const x = await ins('비포애프터_5.jpg', 'image/jpeg', PACK, { tags: ['바디랩'], vision: photo('운동 전후 비교') });
    await queue([organized('운영실 자료/바디랩', 0.75)]);
    const r = await redo(x);
    assert.equal(r.folder, PACK, JSON.stringify(r)); assert.match(r.note ?? '', /바디랩 자료 묶음\('두정점 아크로텔 자료'\)은 그대로/);
    assert.equal(await folderOf(x), PACK);
    const inside = await ins('비포애프터_6.jpg', 'image/jpeg', PACK, { tags: ['바디랩'], vision: photo('운동 전후') });
    await queue([organized(`${PACK}/비포 애프터`, 0.9)]);
    assert.equal((await redo(inside)).folder, `${PACK}/비포 애프터`, '묶음 안 하위 폴더로는 됨');
    const stray = await ins('출입 단말.jpg', 'image/jpeg', PACK, { tags: ['하이링크'], vision: photo('하이링크 출입 단말') });
    await queue([organized('마케팅/하이링크/출입 실사', 0.9)]);
    assert.equal((await redo(stray)).folder, '마케팅/하이링크/출입 실사', '다른 브랜드 자료가 잘못 들어온 것은 옮김');
  });

  test('브랜드 이름이 든 사람 폴더(바디랩 두정점 후기)도 그대로 · 브랜드 이름 그 자체 폴더(바디랩)는 같은 브랜드 안 정리 됨', async () => {
    const a = await ins('후기_a.jpg', 'image/jpeg', '바디랩 두정점 후기', { vision: photo('운동 후기') });
    await queue([organized('마케팅/바디랩/회원 후기', 0.9)]);
    const r = await redo(a);
    assert.equal(r.folder, '바디랩 두정점 후기'); assert.match(r.note ?? '', /바디랩 자료 묶음\('바디랩 두정점 후기'\)/);
    const b = await ins('후기_b.jpg', 'image/jpeg', '바디랩', { vision: photo('운동 후기') });
    await queue([organized('마케팅/바디랩/회원 후기', 0.9)]);
    assert.equal((await redo(b)).folder, '마케팅/바디랩/회원 후기');
  });

  test('⑦ 입찰·현장설명회 자료 → 지원사업 금지(입찰 쪽은 됨) · 규칙 전에 만든 제안도 목록에서 그대로', async () => {
    const d = await ins('커뮤니티 위탁운영 현장설명회 조사 종합.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '양식');
    await queue([organized('영업/지원사업', 0.6)]);
    const r = await redo(d);
    assert.equal(r.folder, '양식'); assert.match(r.note ?? '', /입찰·현장설명 자료는 지원사업 폴더로 옮기지 않음/);
    await queue([organized('영업/입찰', 0.8)]);
    assert.equal((await redo(d)).folder, '영업/입찰');
    const k = await ins('K-Startup 예비창업 공고.pdf', 'application/pdf', '');
    await queue([organized('영업/지원사업', 0.8)]);
    assert.equal((await redo(k)).folder, '영업/지원사업', '지원사업 공고는 지원사업으로');
    // 규칙 전에 만든 제안(목록·적용) — AI 다시 안 돌림
    await sql`update library_files set needs_review = false`;
    const p = (folder, confidence = 0.75) => ({ by: 'ai', folder, tags: ['시험'], title: '', confidence, note: null, review: true });
    const old1 = await ins('비포애프터_7.jpg', 'image/jpeg', PACK, { tags: ['바디랩'], review: true, vision: photo('운동 전후'), preview: p('운영실 자료/바디랩') });
    const old2 = await ins('현설 조사표.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '양식', { review: true, preview: p('영업/지원사업', 0.6) });
    const { items } = await ctx.owner.ok('POST', '/api/library/organize-all', { review: 'list' });
    for (const id of [old1, old2]) { const it = items.find((x) => x.id === id); assert.equal(it.folder, it.from.folder, it.from.fileName); assert.ok(it.held, it.from.fileName); }
    const ap = await ctx.owner.ok('POST', '/api/library/organize-all', { apply: [old1, old2], confirmed: true });
    assert.equal(ap.moved, 0);
    assert.equal(await folderOf(old1), PACK); assert.equal(await folderOf(old2), '양식');
  });
});
