// #166 대표 12/03 "러닝머신 청소 작업사진이 견적·제안서에 들어와 있다 — 자료실 전체 파일 정리 검수해서 다시 정리":
// ① 사진·영상은 문서 스캔·영수증·증빙이 아니면 문서 폴더(견적·제안서·재무·인사 등)로 옮기지 않음 ② AI 확신 0.6 미만은 옮기지 않고 제안만([제안대로 옮기기])
// ③ 카메라·메신저 이름(KakaoTalk_날짜)은 파일명 규칙 단서가 아님 ④ 다시 분류: 비용 먼저 → 제안만 → 바꾸기 전 → 후 → 고른 것만 → 한 번에 되돌리기
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { bootstrap, resetDb, startServer, testDb, BASE, FAKE, ensureTls } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';

let srv, fake, ctx, sql;
before(async () => { await resetDb(); await ensureTls(); fake = await startFakeGoogle(); srv = await startServer(); sql = testDb(); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); fake?.server.close(); await sql?.end(); });

const queue = (items) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true, anthropicQueue: items }) });
const say = (o) => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o) }], stop_reason: 'end_turn' });
const organized = (folder, confidence = 0.9, tags = ['시험'], title = '') => say({ folder, tags, title, summary: '시험 파일', confidence, security: 'internal' });
const lastReq = async () => (await (await fetch(FAKE + '/__state')).json()).anthropic.at(-1).body;
const PHOTO = { v: 1, caption: '직원이 러닝머신을 닦는 모습', scene: '헬스장', kind: 'photo', text: 'none' };
async function ins(name, mime, folder = '', vision = null, extra = {}) {
  const [f] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, tags, vision,
      organized_by, ai_confidence, needs_review, ai_prev)
    values ('default', 'work', ${folder}, ${name.replace(/\.[^.]+$/, '')}, ${name}, ${mime}, 1234, ${ctx.ownerId}, 'ready', 'upload', ${[]}, ${vision ? sql.json(vision) : null},
      ${extra.by ?? null}, ${extra.conf ?? null}, ${extra.review ?? false}, ${extra.prev ? sql.json(extra.prev) : null}) returning id`;
  return f.id;
}
async function up(name, mime, data, folder = '') {
  const init = await ctx.owner.ok('POST', '/api/library', { fileName: name, mimeType: mime, size: data.length, folder });
  await fetch(BASE + init.upload.url, { method: 'PUT', headers: init.upload.headers, body: data });
  return { id: init.id, done: await ctx.owner.ok('POST', `/api/library/${init.id}/complete`, {}) };
}
const redo = (id) => ctx.owner.ok('POST', `/api/library/${id}/organize`, { action: 'redo' });
const row = async (id) => (await sql`select folder, title, tags, needs_review, organized_by, ai_confidence, organize_preview, ai_prev from library_files where id = ${id}`)[0];
const listed = async (id) => (await ctx.owner.ok('GET', '/api/library?review=1')).files.find((x) => x.id === id);

describe('#166 자료실 AI 분류 — 문서 폴더 사진 금지·확신 낮으면 제안만·다시 분류 미리보기·한 번에 되돌리기', () => {
  test('사진·영상은 문서 폴더로 옮기지 않음(이유가 목록에 보임) · 문서를 찍은 사진·영수증은 옮김 · 정리 안내에 새 규칙', async () => {
    const p = await ins('KakaoTalk_20241014_101.jpg', 'image/jpeg', '', PHOTO);
    await queue([organized('영업/견적·제안서', 0.9)]);
    const r = await redo(p);
    assert.equal(r.folder, '', '그대로'); assert.equal(r.needsReview, true); assert.match(r.note, /문서 폴더로 옮기지 않음/);
    const f = await row(p); assert.equal(f.folder, ''); assert.equal(f.needs_review, true);
    assert.match((await listed(p)).organize_note, /문서 폴더로 옮기지 않음/, '정리 필요 목록에 이유');
    const sys = JSON.stringify((await lastReq()).system);
    assert.match(sys, /문서 폴더에는 문서를 찍은 사진\(스캔\)·영수증·증빙 사진만/); assert.match(sys, /카메라·메신저가 붙인 이름은 단서가 아닙니다/);
    // 영상·하위 폴더('운영/인사 서류'), 재무도 같음
    const v = await ins('KakaoTalk_20241014_102.mp4', 'video/mp4', '운영');
    await queue([organized('운영/인사 서류', 0.9)]);
    assert.equal((await redo(v)).folder, '운영');
    // 문서를 찍은 사진(AI 사진 설명 = 문서)·영수증 사진(파일명)은 문서 폴더로
    const d = await ins('KakaoTalk_20241014_103.jpg', 'image/jpeg', '', { v: 1, caption: '견적서 종이를 찍은 사진', kind: 'document', text: 'much' });
    await queue([organized('영업/견적·제안서', 0.9)]);
    assert.equal((await redo(d)).folder, '영업/견적·제안서');
    const rc = await ins('영수증_1203.jpg', 'image/jpeg');
    await queue([organized('재무/영수증', 0.9)]);
    assert.equal((await redo(rc)).folder, '재무/영수증');
    // 문서 파일(PDF)은 원래대로
    const pdf = await ins('견적서_A.pdf', 'application/pdf');
    await queue([organized('영업/견적·제안서', 0.9)]);
    const rp = await redo(pdf);
    assert.equal(rp.folder, '영업/견적·제안서'); assert.equal(rp.needsReview, false); assert.equal(rp.note, null);
  });

  test('확신 0.6 미만은 옮기지 않고 제안만 → [제안대로 옮기기](정리 필요 해제) → 되돌리기는 바로 전 상태로', async () => {
    const t = await ins('주간 메모.txt', 'text/plain');
    await queue([organized('운영/보고', 0.5, ['보고'], '주간 보고 메모')]);
    const r = await redo(t);
    assert.equal(r.held, true); assert.equal(r.folder, ''); assert.equal(r.suggestFolder, '운영/보고'); assert.match(r.note, /확신 50%/);
    let f = await row(t);
    assert.equal(f.folder, ''); assert.equal(f.title, '주간 메모', '제목도 그대로'); assert.ok(!f.tags.includes('보고'), 'AI 태그도 안 붙임');
    assert.equal(f.needs_review, true); assert.equal(f.organized_by, 'ai'); assert.equal(f.organize_preview.folder, '운영/보고');
    const l = await listed(t); assert.equal(l.suggest_folder, '운영/보고'); assert.match(l.organize_note, /확신 50%/);
    const other = await ctx.staffA.client.req('POST', `/api/library/${t}/organize`, { action: 'accept' });
    assert.ok([403, 404].includes(other.status), `남의 파일 ${other.status}`);
    const a = await ctx.owner.ok('POST', `/api/library/${t}/organize`, { action: 'accept' });
    assert.equal(a.folder, '운영/보고');
    f = await row(t);
    assert.equal(f.folder, '운영/보고'); assert.equal(f.title, '주간 메모', '#288 기본(자동 제목 짓기 꺼짐): 제안대로 옮겨도 제목은 파일 이름'); assert.equal(f.needs_review, false); assert.equal(f.organize_preview, null);
    await ctx.owner.ok('POST', `/api/library/${t}/organize`, { action: 'undo' });
    f = await row(t);
    assert.equal(f.folder, ''); assert.equal(f.title, '주간 메모'); assert.equal(f.needs_review, true, '바로 전(확인 필요) 상태'); assert.equal(f.organized_by, 'ai');
    assert.equal((await ctx.owner.req('POST', `/api/library/${t}/organize`, { action: 'accept' })).status, 400, '제안이 없으면 400');
    // 올릴 때도 같음
    await queue([organized('운영/보고', 0.45)]);
    const u = await up('회의 낙서.txt', 'text/plain', Buffer.from('메모'));
    assert.equal(u.done.organized.held, true); assert.equal((await row(u.id)).folder, '');
  });

  test('올릴 때 열린 폴더가 문서 폴더여도 사진이면 확인 필요 + AI 제안(현장 폴더)', async () => {
    const jpg = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#689' } }).jpeg().toBuffer();
    await queue([organized('운영/시설·이용 현황', 0.8, ['청소'])]);
    const r = await up('KakaoTalk_20241015_201.jpg', 'image/jpeg', jpg, '영업/견적·제안서');
    assert.equal(r.done.organized.folder, '영업/견적·제안서', '올린 사람이 정한 폴더는 그대로');
    assert.equal(r.done.organized.needsReview, true); assert.match(r.done.organized.note, /문서 폴더에 있음/);
    assert.equal(r.done.organized.suggestFolder, '운영/시설·이용 현황');
    const l = await listed(r.id); assert.equal(l.suggest_folder, '운영/시설·이용 현황');
    await ctx.owner.ok('POST', `/api/library/${r.id}/organize`, { action: 'accept' });
    assert.equal((await row(r.id)).folder, '운영/시설·이용 현황');
    // 문서 파일은 올린 폴더에 두고 확인 필요 아님(예전과 같음)
    await queue([organized('운영/메모', 0.9)]);
    const t = await up('견적_메모.txt', 'text/plain', Buffer.from('견적 메모'), '영업/견적·제안서');
    assert.equal(t.done.organized.folder, '영업/견적·제안서'); assert.equal(t.done.organized.needsReview, false);
  });

  test('파일명 규칙: KakaoTalk_날짜 같은 이름은 단서가 아님(AI 예시에서도 뺌) · 낱말 1개만 겹치면 제안만, 2개면 옮김', async () => {
    await sql`insert into library_rules (tenant, file_name, folder, tags) values ('default', 'KakaoTalk_20241014_123456.jpg', '영업/견적·제안서', ${['견적']}),
      ('default', '헬스장_시설_점검표.xlsx', '운영/점검', ${['점검']})`;
    await queue([say('JSON 아님')]);
    const k = await up('KakaoTalk_20241016_999.jpg', 'image/jpeg', Buffer.from('fake-jpg-1'));
    assert.equal(k.done.organized.by, 'rule'); assert.equal((await row(k.id)).folder, '', '메신저 이름만 같으면 따르지 않음');
    const info = (await lastReq()).messages[0].content.find((b) => b.type === 'text').text;
    assert.doesNotMatch(info, /KakaoTalk_20241014_123456/, 'AI 에 보내는 예시에서도 뺌'); assert.match(info, /헬스장_시설_점검표/);
    await queue([say('JSON 아님')]);
    const one = await up('시설_사진.txt', 'text/plain', Buffer.from('a'));
    assert.equal(one.done.organized.held, true); assert.equal(one.done.organized.suggestFolder, '운영/점검'); assert.equal((await row(one.id)).folder, '');
    await queue([say('JSON 아님')]);
    const two = await up('헬스장_시설_사진.txt', 'text/plain', Buffer.from('b'));
    assert.equal(two.done.organized.folder, '운영/점검');
  });

  test('다시 분류: 비용 먼저 → 제안만(옮기지 않음) → 바꾸기 전 → 후 → 고른 것만(정리 필요 해제·감사 기록) → 한 번에 되돌리기 · 직원 403', async () => {
    await sql`update library_files set needs_review = false`;
    // 예전(이번 고침 전)에 AI 가 확신 낮게 '견적·제안서'로 옮겨 둔 현장 사진 3장
    const prev = { folder: '', title: '사진', tags: [], description: null };
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push(await ins(`KakaoTalk_20241014_30${i}.jpg`, 'image/jpeg', '영업/견적·제안서', PHOTO, { by: 'ai', conf: 0.4, review: true, prev }));
    await sql`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cost_usd, purpose) values ('default', ${ctx.ownerId}, ${crypto.randomUUID()}, 'anthropic', 'claude-haiku-5-5', 4000, 150, 0.0005, 'library_organize')`;
    for (const body of [{ review: 'estimate' }, { review: 'run' }, { review: 'list' }, { apply: ids, confirmed: true }, { undo: ids }])
      assert.equal((await ctx.staffA.client.req('POST', '/api/library/organize-all', body)).status, 403, JSON.stringify(body));
    const est = await ctx.owner.ok('POST', '/api/library/organize-all', { review: 'estimate' });
    assert.equal(est.total, 3); assert.equal(est.todo, 3); assert.equal(est.ready, 0);
    const [{ avg }] = await sql`select avg(cost_usd)::float8 avg from (select cost_usd from ai_usage where tenant = 'default' and purpose = 'library_organize' order by created_at desc limit 300) x`;
    assert.ok(Math.abs(est.perUsd - avg) < 1e-9, '건당 = 최근 실제 기록 평균'); assert.ok(est.samples > 0);
    assert.equal(est.estUsd, Math.round(avg * 3 * 10000) / 10000); assert.ok(est.estKrw >= 1);
    // 제안만 — 파일은 그대로
    await queue([organized('운영/시설·이용 현황', 0.85, ['청소']), organized('운영/시설·이용 현황', 0.55), organized('영업/견적·제안서', 0.9)]);
    const run = await ctx.owner.ok('POST', '/api/library/organize-all', { review: 'run' });
    assert.equal(run.done, 3); assert.equal(run.left, 0);
    for (const id of ids) assert.equal((await row(id)).folder, '영업/견적·제안서', '미리보기 동안 안 옮김');
    const { items } = await ctx.owner.ok('POST', '/api/library/organize-all', { review: 'list' });
    assert.equal(items.length, 3); assert.ok(items.every((x) => x.from.folder === '영업/견적·제안서'));
    const good = items.find((x) => x.confidence === 0.85), low = items.find((x) => x.confidence === 0.55), same = items.find((x) => x.confidence === 0.9);
    assert.equal(good.folder, '운영/시설·이용 현황'); assert.equal(low.folder, '운영/시설·이용 현황');
    assert.equal(same.folder, '영업/견적·제안서', '옮길 곳도 문서 폴더면 그대로'); assert.match(same.note, /문서 폴더에 있음/);
    // 고른 것만 적용
    const ap = await ctx.owner.ok('POST', '/api/library/organize-all', { apply: [good.id], confirmed: true });
    assert.equal(ap.applied, 1); assert.equal(ap.moved, 1);
    let g = await row(good.id);
    assert.equal(g.folder, '운영/시설·이용 현황'); assert.equal(g.needs_review, false); assert.equal(g.organize_preview, null);
    assert.equal((await row(low.id)).folder, '영업/견적·제안서'); assert.equal((await row(low.id)).needs_review, true, '고르지 않은 것은 그대로');
    const [au] = await sql`select detail from audit_logs where action = 'library.reorganize_batch' order by id desc limit 1`;
    assert.deepEqual(au.detail.ids, [good.id]); assert.equal(au.detail.moved[0].from, '영업/견적·제안서');
    // 한 번에 되돌리기 → 다시 분류 바로 전(AI 정리됨·확인 필요) → 한 번 더 되돌리면 처음(정리 전)
    const un = await ctx.owner.ok('POST', '/api/library/organize-all', { undo: [good.id] });
    assert.equal(un.undone, 1);
    g = await row(good.id);
    assert.equal(g.folder, '영업/견적·제안서'); assert.equal(g.needs_review, true); assert.equal(g.organized_by, 'ai'); assert.equal(g.ai_confidence, 0.4);
    assert.ok((await sql`select 1 from audit_logs where action = 'library.reorganize_undo'`).length);
    await ctx.owner.ok('POST', `/api/library/${good.id}/organize`, { action: 'undo' });
    g = await row(good.id); assert.equal(g.folder, ''); assert.equal(g.organized_by, null);
  });
});
