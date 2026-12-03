// #173 데스크톱 12/03 19:20 — 자료실 다시 분류 검토의 '보류 권고 ①~⑥'을 규칙으로:
// ① 브랜드 묶음(폴더 경로·태그에 브랜드) 자료는 그 브랜드 밖·다른 브랜드 폴더로 흩지 않음 ② 사람이 나눈 날짜·'상단 고정' 묶음 폴더는 그대로
// ③ 브랜드 단서 없이 브랜드 폴더로는 확신 75% 이상일 때만 ④ 영상 원본 → '영상 장면' 폴더 금지 ⑤ 업무 첨부는 그대로 ⑥ 견적·산출·제안 → 재무 금지
// 제안 만들 때 + 규칙 전에 만든 제안(목록·적용 때, AI 를 다시 돌리지 않고)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, resetDb, startServer, testDb, FAKE, ensureTls } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, ctx, sql;
before(async () => {
  await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap();
  await sql`insert into mkt_brands (tenant, name) values ('default', '바디랩'), ('default', '하이링크'), ('default', '다짐')`;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const say = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }], stop_reason: 'end_turn' });
const organized = (folder, confidence = 0.9) => say({ folder, tags: ['시험'], title: '', summary: '시험 파일', confidence, security: 'internal' });
const lastReq = async () => (await (await fetch(FAKE + '/__state')).json()).anthropic.at(-1).body;
const photo = (caption) => ({ v: 1, caption, scene: '실내', kind: 'photo', text: 'none' });
async function ins(name, mime, folder, o = {}) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision, needs_review, organize_preview)
    values ('default', 'work', ${folder}, ${name.replace(/\.[^.]+$/, '')}, ${name}, ${mime}, 1234, ${ctx.ownerId}, 'ready', ${o.source ?? 'upload'}, ${o.tags ?? []},
      ${o.vision ? sql.json(o.vision) : null}, ${o.review ?? false}, ${o.preview ? sql.json(o.preview) : null}) returning id`;
  return f.id;
}
const redo = (id) => ctx.owner.ok('POST', `/api/library/${id}/organize`, { action: 'redo' });
const folderOf = async (id) => (await sql`select folder from library_files where id = ${id}`)[0].folder;
async function held(name, mime, from, to, conf, o, re) {
  const id = await ins(name, mime, from, o);
  await queue([organized(to, conf)]);
  const r = await redo(id);
  assert.equal(r.folder, from, `${name}: 그대로`); assert.match(r.note ?? '', re, name); assert.equal(r.needsReview, true);
  assert.equal(await folderOf(id), from);
  return id;
}
async function moves(name, mime, from, to, conf, o = {}) {
  const id = await ins(name, mime, from, o);
  await queue([organized(to, conf)]);
  const r = await redo(id);
  assert.equal(r.folder, to, `${name}: 옮김`); assert.equal(await folderOf(id), to);
}

describe('#173 자료실 다시 분류 — 보류 권고 ①~⑥ 규칙', () => {
  test('제안 만들 때: ①~⑥ 은 그대로 두고 이유 · 그 밖은 예전처럼 옮김 · AI 안내에도 규칙', async () => {
    // ① 브랜드 묶음 폴더 → 다른 브랜드·브랜드 없는 폴더로 흩지 않음 / 브랜드 태그 자료 → 다른 브랜드 폴더 금지
    await held('후기_01.jpg', 'image/jpeg', '마케팅/바디랩/두정점 아크로텔 자료', '마케팅/다짐/회원 후기', 0.9, { vision: photo('운동 전후 비교 사진') }, /바디랩 묶음은 다른 곳으로 흩지 않음/);
    await held('후기_02.jpg', 'image/jpeg', '마케팅/바디랩/두정점 아크로텔 자료', '운영/시설', 0.9, { vision: photo('운동 기구') }, /바디랩 묶음/);
    await held('후기_03.jpg', 'image/jpeg', '두정점 아크로텔 자료', '마케팅/다짐/회원 후기', 0.9, { tags: ['바디랩', '후기'], vision: photo('운동 전후') }, /바디랩 자료라 다른 브랜드 폴더로 옮기지 않음/);
    await moves('후기_04.jpg', 'image/jpeg', '마케팅/바디랩/두정점 아크로텔 자료', '마케팅/바디랩/회원 후기', 0.9, { vision: photo('운동 전후') }); // 같은 브랜드 안은 됨
    // ② 날짜·'상단 고정' 묶음 폴더 → 윗폴더로 합치지 않음(그 안의 하위 폴더로는 됨)
    await held('행사_01.jpg', 'image/jpeg', '마케팅/하이링크/2026-10-22', '마케팅/하이링크', 0.9, { vision: photo('하이링크 키오스크 행사') }, /사람이 나눈 날짜·묶음 폴더는 그대로/);
    await held('공지.png', 'image/png', '마케팅/상단 고정', '마케팅/공지', 0.9, { vision: photo('공지 그림') }, /날짜·묶음 폴더/);
    await held('메모.txt', 'text/plain', '운영/2026년 10월', '운영/보고', 0.9, {}, /날짜·묶음 폴더/);
    await moves('행사_02.jpg', 'image/jpeg', '마케팅/하이링크/2026-10-22', '마케팅/하이링크/2026-10-22/무대', 0.9, { vision: photo('하이링크 무대') });
    // ③ 브랜드 단서 없이 브랜드 폴더로는 확신 75% 이상만 · 단서가 있으면 됨
    await held('사우나_입장안내.jpg', 'image/jpeg', '마케팅/이벤트', '마케팅/하이링크/출입 실사', 0.6, { vision: photo('사우나 입구 안내판') }, /하이링크 단서가 없고 확신 60%/);
    await moves('사우나_2.jpg', 'image/jpeg', '마케팅/이벤트', '마케팅/하이링크/출입 실사', 0.85, { vision: photo('사우나 입구') });
    await moves('입구.jpg', 'image/jpeg', '마케팅/이벤트', '마케팅/하이링크/출입 실사', 0.6, { vision: photo('하이링크 출입 단말이 있는 주출입구') });
    // ④ 영상 원본 → '영상 장면' 금지 (장면 사진은 됨)
    await held('행사 영상.mp4', 'video/mp4', '마케팅/영상 원본', '마케팅/영상 장면', 0.9, {}, /영상 장면 폴더에는 영상에서 뽑은 장면 사진만/);
    await moves('행사 영상_장면1.jpg', 'image/jpeg', '', '마케팅/영상 장면', 0.9, { source: 'video_frame', vision: photo('무대') });
    // ⑤ 업무 첨부는 그대로
    await held('점검표.pdf', 'application/pdf', '업무 첨부/2026-12', '운영/점검', 0.95, { source: 'task_attach' }, /업무에 붙은 파일은 그대로/);
    // ⑥ 견적·산출·제안 → 재무 금지 (견적·제안서 쪽은 됨)
    await held('산출내역서_A단지.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '', '재무/매출', 0.9, {}, /견적·산출·제안 자료는 재무 폴더로 옮기지 않음/);
    await moves('산출내역서_B단지.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '', '영업/견적·제안서', 0.9);
    await moves('관리비 정산.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '', '재무/관리비', 0.9); // 견적·제안이 아니면 재무로 됨
    const sys = JSON.stringify((await lastReq()).system);
    assert.match(sys, /사람이 나눈 날짜 폴더/); assert.match(sys, /영상 원본은 '영상 장면' 폴더/); assert.match(sys, /견적·산출내역서·제안 자료는 재무가 아니라/);
  });

  test('규칙 전에 만든 제안: 목록에서 그대로(이유) · 골라 적용해도 안 옮김 — AI 다시 안 돌림', async () => {
    await sql`update library_files set needs_review = false`;
    const p = (folder, confidence = 0.9) => ({ by: 'ai', folder, tags: ['시험'], title: '', confidence, note: null, review: true });
    const a = await ins('후기_11.jpg', 'image/jpeg', '마케팅/바디랩/두정점 아크로텔 자료', { review: true, vision: photo('운동'), preview: p('마케팅/다짐/회원 후기') });
    const b = await ins('행사_11.jpg', 'image/jpeg', '마케팅/하이링크/2026-10-22', { review: true, vision: photo('행사'), preview: p('마케팅/하이링크') });
    const c = await ins('사우나_11.jpg', 'image/jpeg', '마케팅/이벤트', { review: true, vision: photo('사우나 입구'), preview: p('마케팅/하이링크/출입 실사', 0.6) });
    const d = await ins('영상_11.mp4', 'video/mp4', '마케팅/영상 원본', { review: true, preview: p('마케팅/영상 장면') });
    const e = await ins('보고서.pdf', 'application/pdf', '업무 첨부/2026-12', { review: true, source: 'task_attach', preview: p('운영/보고') });
    const f = await ins('산출내역서_C.xlsx', 'application/vnd.ms-excel', '', { review: true, preview: p('재무/매출') });
    const g = await ins('청소 사진.jpg', 'image/jpeg', '마케팅/이벤트', { review: true, vision: photo('러닝머신 청소'), preview: p('운영/시설·이용 현황', 0.85) });
    const before = (await (await fetch(FAKE + '/__state')).json()).anthropic.length;
    const { items } = await ctx.owner.ok('POST', '/api/library/organize-all', { review: 'list' });
    assert.equal((await (await fetch(FAKE + '/__state')).json()).anthropic.length, before, '목록은 AI 를 부르지 않음');
    const by = (id) => items.find((x) => x.id === id);
    for (const [id, re] of [[a, /바디랩 묶음/], [b, /날짜·묶음/], [c, /단서가 없고/], [d, /영상 장면/], [e, /업무에 붙은/], [f, /재무 폴더로 옮기지 않음/]]) {
      const it = by(id);
      assert.equal(it.folder, it.from.folder, `${it.from.fileName}: 목록에서 그대로`); assert.match(it.note, re); assert.match(it.held, re);
    }
    assert.equal(by(g).folder, '운영/시설·이용 현황'); assert.equal(by(g).held, null, '맞는 제안은 그대로 옮김 제안');
    // 화면이 실수로 골라 보내도(예전 화면) 서버에서 안 옮김 · 맞는 것은 옮김
    const ap = await ctx.owner.ok('POST', '/api/library/organize-all', { apply: [a, b, c, d, e, f, g], confirmed: true });
    assert.equal(ap.applied, 7); assert.equal(ap.moved, 1);
    assert.equal(await folderOf(a), '마케팅/바디랩/두정점 아크로텔 자료'); assert.equal(await folderOf(b), '마케팅/하이링크/2026-10-22');
    assert.equal(await folderOf(c), '마케팅/이벤트'); assert.equal(await folderOf(d), '마케팅/영상 원본'); assert.equal(await folderOf(e), '업무 첨부/2026-12');
    assert.equal(await folderOf(f), ''); assert.equal(await folderOf(g), '운영/시설·이용 현황');
    const [au] = await sql`select detail from audit_logs where action = 'library.reorganize_batch' order by id desc limit 1`;
    assert.equal(au.detail.moved.length, 1); assert.equal(au.detail.moved[0].id, g);
  });
});
