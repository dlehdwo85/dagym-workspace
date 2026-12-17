// 대표 12/17 "인사에 접근 가능한 권한을 부여할 수 있는 체계": 메뉴 권한 '인사'(hr) — 사용자 관리와 분리
// ① 기본: 대표·관리자만 · 직원은 전자계약·근로 계약·인사 자료 모두 없음 ② 사람에게 '인사 보기'를 주면 전자계약 목록·근로 계약·자료실 '인사' 폴더가 보임(사용자 관리 권한 없이)
// ③ 인사 보기만으로는 '인사 권한자만 보기'를 못 바꿈(쓰기 필요)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, bootstrap, resetDb, startServer, testDb } from '../helpers.mjs';

let srv, sql, ctx;
before(async () => { await resetDb(); sql = testDb(); srv = await startServer({}); ctx = await bootstrap(); });
after(async () => { srv?.proc.kill(); await sql?.end(); });

test('인사 권한: 사용자 관리와 따로 주고, 전자계약·근로 계약·인사 자료에 함께 적용', async () => {
  const [{ tenant }] = await sql`select tenant from users where id = ${ctx.ownerId}`;
  const emp = (await ctx.owner.ok('POST', '/api/agreements', { kind: 'employment', title: '[인사] 근로계약 시험', endDate: '2099-01-01' })).id;
  const [lf] = await sql`insert into library_files (tenant, scope, space, folder, title, file_name, mime_type, size_bytes, storage_key, upload_status, security, created_by)
    values (${tenant}, 'company', 'work', '인사/평가', '[인사] 평가표 시험', '평가표.pdf', 'application/pdf', 10, ${'lib/' + tenant + '/hr-test/평가표.pdf'}, 'ready', 'internal', ${ctx.ownerId}) returning id`;
  const [cf] = await sql`insert into library_files (tenant, scope, space, folder, title, file_name, mime_type, size_bytes, storage_key, upload_status, security, source, created_by)
    values (${tenant}, 'company', 'work', '계약', '[인사] 전자계약 완료본 시험', '완료본.pdf', 'application/pdf', 10, ${'lib/' + tenant + '/hr-test/완료본.pdf'}, 'ready', 'internal', 'contract', ${ctx.ownerId}) returning id`;
  const libIds = async (c) => (await c.ok('GET', '/api/library?all=1&q=' + encodeURIComponent('[인사]'))).files.map((x) => x.id);

  // ① 기본: 직원은 없음
  assert.ok([403, 404].includes((await ctx.staffA.client.req('GET', '/api/contracts')).status), '직원은 전자계약 없음');
  assert.equal((await ctx.staffA.client.req('GET', `/api/library/${lf.id}`)).status, 404, '인사 폴더 자료 숨김');
  assert.equal((await ctx.staffA.client.req('GET', `/api/library/${cf.id}`)).status, 404, '전자계약 완료본 숨김');
  const before1 = await libIds(ctx.staffA.client);
  assert.ok(!before1.includes(lf.id) && !before1.includes(cf.id), '목록·검색에도 없음');
  assert.ok((await libIds(ctx.owner)).includes(lf.id), '대표는 봄');

  // ② 인사 보기만 줌(사용자 관리·계약 관리는 따로)
  await sql`insert into menu_user_perms (menu, user_id, level) values ('hr', ${ctx.staffA.id}, 'view')`;
  assert.equal((await ctx.staffA.client.req('GET', '/api/contracts')).status, 200, '인사 보기 = 전자계약 목록');
  assert.ok([403, 404].includes((await ctx.staffA.client.req('GET', '/api/admin/users')).status), '사용자 관리는 그대로 없음');
  assert.equal((await ctx.staffA.client.req('GET', `/api/library/${lf.id}`)).status, 200);
  const after1 = await libIds(ctx.staffA.client);
  assert.ok(after1.includes(lf.id) && after1.includes(cf.id), '인사 자료가 목록에 보임');
  await sql`insert into menu_user_perms (menu, user_id, level) values ('agreements', ${ctx.staffA.id}, 'edit')`;
  const l = await ctx.staffA.client.ok('GET', '/api/agreements');
  assert.ok(l.canEmployment && l.agreements.some((x) => x.id === emp), '근로 계약도 보임');

  // 인사 보기만: 근로 계약을 만들거나 근로에서 빼지 못함(보호가 생기거나 풀리는 일 = 인사 쓰기) · 근로 계약의 다른 칸은 고칠 수 있음
  assert.equal((await ctx.staffA.client.req('POST', '/api/agreements', { kind: 'employment', title: '[인사] 보기만 근로' })).status, 403);
  assert.equal((await ctx.staffA.client.req('PATCH', `/api/agreements/${emp}`, { kind: 'other' })).status, 403, '근로 → 기타로 보호 풀기 막음');
  await ctx.staffA.client.ok('PATCH', `/api/agreements/${emp}`, { kind: 'employment', memo: '보기만 메모' });
  // 인사 자료를 인사 권한 없는 사람이 낀 업무에 붙이지 못함
  const tk = await ctx.owner.ok('POST', '/api/tasks', { title: '[인사] 첨부 시험', assigneeId: ctx.staffB.id, orgUnitId: ctx.hq, approvalRequired: false });
  const taskId = tk.id ?? tk.task?.id;
  assert.equal((await ctx.owner.req('POST', `/api/library/${lf.id}/attach`, { taskId })).status, 403, '인사 권한 없는 담당자 업무에는 못 붙임');
  // 공동 담당자(인사 권한 없음)가 있는 업무에도 못 붙임 · 인사 권한자만 있는 업무에 붙인 첨부도 권한 없는 사람은 못 엶
  const tk2 = await ctx.owner.ok('POST', '/api/tasks', { title: '[인사] 첨부 시험2', assigneeId: ctx.ownerId, orgUnitId: ctx.hq, approvalRequired: false });
  const t2 = tk2.id ?? tk2.task?.id;
  const att = await ctx.owner.ok('POST', `/api/library/${lf.id}/attach`, { taskId: t2 });
  const attId = att.id ?? att.attachment?.id;
  if (attId) assert.notEqual((await ctx.staffB.client.req('GET', `/api/attachments/${attId}/download?json=1`)).status, 200, '인사 권한 없는 사람은 인사 첨부를 못 내려받음');
  // ③ 인사 보기만으로는 인사 전용 표시를 못 바꿈(무시) · 쓰기면 바꿈
  const plain = (await ctx.owner.ok('POST', '/api/agreements', { kind: 'lease', title: '[인사] 임대차 시험' })).id;
  await ctx.staffA.client.ok('PATCH', `/api/agreements/${plain}`, { hrOnly: true });
  assert.equal((await sql`select hr_only from agreements where id = ${plain}`)[0].hr_only, false, '보기만: 무시');
  await sql`update menu_user_perms set level = 'edit' where menu = 'hr' and user_id = ${ctx.staffA.id}`;
  await ctx.staffA.client.ok('PATCH', `/api/agreements/${plain}`, { hrOnly: true });
  assert.equal((await sql`select hr_only from agreements where id = ${plain}`)[0].hr_only, true, '쓰기: 바꿈');
  // 다른 직원(인사 없음)에게는 인사 전용이 된 계약이 사라짐
  await sql`insert into menu_user_perms (menu, user_id, level) values ('agreements', ${ctx.staffB.id}, 'view')`;
  assert.ok(!(await ctx.staffB.client.ok('GET', '/api/agreements')).agreements.some((x) => x.id === plain || x.id === emp));
});

test('대표 12/17 권한 화면: 8개 묶음 · 권한별로 누가 갖고 있나(이름) · 대표만', async () => {
  const m = await ctx.owner.ok('GET', '/api/admin/menu-perms');
  const keys = m.groups.flatMap((g) => g.menus);
  assert.equal(new Set(keys).size, keys.length, '한 권한은 한 묶음에만');
  assert.ok(m.groups.find((g) => g.key === 'people').menus.includes('hr'), "'인사'는 사람·인사 묶음");
  assert.ok(m.groups.every((g) => g.hint), '묶음마다 쉬운 설명');
  const pp = await ctx.owner.ok('GET', '/api/admin/menu-perms?view=people');
  const me = pp.people.find((p) => p.id === ctx.ownerId);
  assert.equal(me.levels.hr, 'edit', '대표는 늘 전부');
  const a = pp.people.find((p) => p.id === ctx.staffA.id);
  assert.ok(a && a.levels.hr !== undefined);
  assert.notEqual((await ctx.staffA.client.req('GET', '/api/admin/menu-perms?view=people')).status, 200, '대표만');
});

test("고른 자료 옮기기(folder-move ids): '인사' 폴더에서 꺼내려면 인사 쓰기 필요 — 관리자라도 인사 보기만이면 막힘", async () => {
  const [lf] = await sql`select id from library_files where title = '[인사] 평가표 시험'`;
  const inv = await ctx.owner.ok('POST', '/api/admin/users', { email: 'hradm@dagym.test', name: '인사보기관리', role: 'admin', orgUnitIds: [ctx.hq] });
  const A = new Client('hradm');
  await A.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: 'hradm-pass-1234', ai: true });
  const me = await A.ok('GET', '/api/auth/me');
  await sql`insert into menu_user_perms (menu, user_id, level) values ('hr', ${me.user.id}, 'view') on conflict do nothing`;
  await sql`update menu_user_perms set level = 'view' where menu = 'hr' and user_id = ${me.user.id}`;
  const t = await ctx.owner.ok('POST', '/api/teams', { name: '인사시험팀', kind: 'dept', members: [] });
  const res = await A.req('POST', '/api/library/folder-move', { mode: 'ids', from: 'company', to: `team:${t.id}`, ids: [lf.id], toFolder: '일반' });
  assert.equal(res.status, 403, '인사 보기만인 관리자는 인사 자료를 인사 밖으로 못 옮김');
  assert.equal((await sql`select folder from library_files where id = ${lf.id}`)[0].folder, '인사/평가');
  // AI 정리 되돌리기·제안대로 옮기기도 같은 규칙
  await sql`update library_files set ai_prev = ${sql.json({ folder: '일반', title: '[인사] 평가표 시험', tags: [] })}, organize_preview = ${sql.json({ folder: '일반', title: '[인사] 평가표 시험', tags: [], confidence: 0.9 })} where id = ${lf.id}`;
  assert.equal((await A.req('POST', `/api/library/${lf.id}/organize`, { action: 'undo' })).status, 403, '되돌리기로 인사 밖으로 못 꺼냄');
  assert.equal((await A.req('POST', `/api/library/${lf.id}/organize`, { action: 'accept' })).status, 403, '제안대로 옮기기로도 못 꺼냄');
  assert.equal((await sql`select folder from library_files where id = ${lf.id}`)[0].folder, '인사/평가');
});

test('인사 자료를 붙인 첨부를 고쳐 저장한 뒤(새 판)에도 인사 권한 없는 사람은 못 엶', async () => {
  const [lf] = await sql`select storage_key from library_files where title = '[인사] 평가표 시험'`;
  const tk = await ctx.owner.ok('POST', '/api/tasks', { title: '[인사] 새 판 시험', assigneeId: ctx.staffB.id, orgUnitId: ctx.hq, approvalRequired: false });
  const taskId = tk.id ?? tk.task?.id;
  const [a] = await sql`insert into attachments (task_id, kind, file_name, mime_type, size_bytes, upload_status, storage_key, created_by)
    values (${taskId}, 'file', '평가표.pdf', 'application/pdf', 10, 'ready', ${'att/2026-12/hr-ver/평가표.pdf'}, ${ctx.ownerId}) returning id`;
  await sql`insert into attachment_versions (attachment_id, version, storage_key, file_name, mime_type, size_bytes, kind, created_by) values (${a.id}, 1, ${lf.storage_key}, '평가표.pdf', 'application/pdf', 10, 'original', ${ctx.ownerId})`;
  assert.equal((await ctx.staffB.client.req('GET', `/api/attachments/${a.id}/download?json=1`)).status, 404, '원본 판이 인사 자료면 막힘');
  // PDF 로 바꾼 첨부(pdf_of)도 · 공유 링크 만들기도 같은 기준
  const [pdf] = await sql`insert into attachments (task_id, kind, file_name, mime_type, size_bytes, upload_status, storage_key, created_by, pdf_of)
    values (${taskId}, 'file', '평가표.pdf', 'application/pdf', 10, 'ready', ${'att/2026-12/hr-ver/평가표-변환.pdf'}, ${ctx.ownerId}, ${a.id}) returning id`;
  assert.equal((await ctx.staffB.client.req('GET', `/api/attachments/${pdf.id}/download?json=1`)).status, 404, 'PDF 로 바꾼 것도 막힘');
  assert.notEqual((await ctx.staffB.client.req('POST', '/api/mail/share', { taskId, attachmentIds: [a.id] })).status, 200, '공유 링크도 못 만듦');
  // Codex PR 리뷰 12/17: 원본 인사 자료를 지워도(휴지통) 남은 사본은 그대로 막힘
  await sql`update library_files set deleted_at = now() where title = '[인사] 평가표 시험'`;
  assert.equal((await ctx.staffB.client.req('GET', `/api/attachments/${pdf.id}/download?json=1`)).status, 404, '원본을 지워도 막힘');
  await sql`update library_files set deleted_at = null where title = '[인사] 평가표 시험'`;
  // Codex PR 리뷰 12/17: 인사 첨부를 '열어서 편집'으로 바꾼 워크인 문서도 공유받았어도 인사 권한이 있어야
  const [src] = await sql`select tenant from library_files where title = '[인사] 평가표 시험'`;
  const [doc] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, source, upload_status, security, task_id)
    values (${src.tenant}, 'work', '업무 첨부/2026-12', '평가표', '평가표.wdoc', 'application/x-workin-doc', 0, ${ctx.ownerId}, 'doc', 'ready', 'internal', ${taskId}) returning id`;
  await sql`insert into lib_docs (library_file_id, tenant, snapshot) values (${doc.id}, ${src.tenant}, ${Buffer.from([0, 0])})`;
  await sql`insert into lib_doc_shares (doc_id, user_id, role) values (${doc.id}, ${ctx.staffB.id}, 'edit')`;
  await sql`update attachments set doc_id = ${doc.id} where id = ${a.id}`;
  assert.equal((await ctx.staffB.client.req('GET', `/api/library/docs/${doc.id}`)).status, 404, '편집 문서로 바꾼 것도 막힘');
  assert.equal((await ctx.owner.req('GET', `/api/library/docs/${doc.id}`)).status, 200, '인사 권한 있는 대표는 열림');
  // Codex PR 리뷰 12/17: 자료실 검색(본문 미리보기)에서도 숨김
  await sql`update library_files set text_content = '평가 등급 비밀문장 시험' where id = ${doc.id}`;
  const found = async (c) => (await c.ok('GET', '/api/library?all=1&q=' + encodeURIComponent('비밀문장'))).files.some((x) => x.id === doc.id);
  assert.equal(await found(ctx.staffB.client), false, '인사 권한 없으면 검색에도 안 나옴');
  assert.equal(await found(ctx.owner), true, '인사 권한 있는 대표는 검색됨');
  // Codex PR 리뷰 12/17: PDF 로 바꾼 인사 첨부를 자료실에 등록한 사본(source task_attach)도 인사 권한자만
  const [reg] = await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, storage_key, created_by, source, upload_status, security, task_id)
    values (${src.tenant}, 'work', '업무 첨부/2026-12', '평가표 변환본', '평가표.pdf', 'application/pdf', 10, ${'att/2026-12/hr-ver/평가표-변환.pdf'}, ${ctx.ownerId}, 'task_attach', 'ready', 'internal', ${taskId}) returning id`;
  assert.equal((await ctx.staffB.client.req('GET', `/api/library/${reg.id}`)).status, 404, '등록 사본도 막힘');
  assert.equal((await ctx.owner.req('GET', `/api/library/${reg.id}`)).status, 200, '인사 권한 있는 대표는 열림');
  // Codex PR 리뷰 12/17: 그 등록 사본을 다른 업무에 다시 붙인 첨부도 막힘(같은 파일을 따라 원본 확인 — DB 함수 334)
  const [re] = await sql`insert into attachments (task_id, kind, file_name, mime_type, size_bytes, upload_status, storage_key, created_by, source)
    values (${taskId}, 'file', '평가표.pdf', 'application/pdf', 10, 'ready', ${'att/2026-12/hr-ver/평가표-변환.pdf'}, ${ctx.ownerId}, 'library') returning id`;
  assert.equal((await ctx.staffB.client.req('GET', `/api/attachments/${re.id}/download?json=1`)).status, 404, '다시 붙인 사본도 막힘');
  // 인사 권한 없는 사람이 있는 업무에는 그 등록 사본을 붙일 수 없음
  assert.equal((await ctx.owner.req('POST', `/api/library/${reg.id}/attach`, { taskId })).status, 403, '인사 권한 없는 담당자가 있으면 못 붙임');
});
