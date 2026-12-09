// #179 대표 12/04 확정 A '자료실은 폴더 자체로 구분 — 공통·부서·팀별로만 조회':
// ① PC 왼쪽 맨 위 '조직 폴더' 나무(#244: 부서 아래 팀 들여쓰기 · 회사 전체 · 내 파일) — 범위 탭·'올릴 곳' 고르기는 없어짐 ② 뿌리를 고르면 그 뿌리 자료·폴더만
// ③ 올리기·새 폴더 = 지금 보고 있는 뿌리 ④ 검색은 볼 수 있는 뿌리 전체(줄에 어느 부서·팀 자료인지) ⑤ 빈 뿌리 화면
// ⑥ 휴대폰은 맨 위 고르기 — 볼 수 없는 부서는 목록에 없고, 주소로 열어도 기본 자료실로 ⑦ 1366·390 글자·칸 겹침 0
import assert from 'node:assert/strict';
import { findOverlaps, overlapText } from './overlap.mjs';

export async function libraryRoots({ owner, staff, ctx, sql, BASE, SHOTS, FAKE }) {
  const mk = async (b) => (await ctx.owner.ok('POST', '/api/teams', { members: [], ...b })).id;
  const dept = await mk({ name: 'E2E자료운영부', kind: 'dept' });
  const team = await mk({ name: 'E2E자료1팀', kind: 'team', parentId: dept, isolated: false, members: [{ userId: ctx.staffA.id, lead: true }] });
  const sales = await mk({ name: 'E2E자료영업부', kind: 'dept', members: [{ userId: ctx.staffB.id, lead: true }] });
  const ins = (title, by, scope, teamId, folder = '') => sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, team_id)
    values ('default', 'work', ${folder}, ${title}, ${title + '.txt'}, 'text/plain', 1200, ${by}, 'ready', 'upload', ${scope}, ${teamId}) returning id`;
  const row = (p, title) => p.locator('li[data-file]').filter({ hasText: title });
  let atask = null;
  const fresh = (p) => p.locator('[data-testid="library-content"][aria-busy="false"]').waitFor({ timeout: 20_000 });
  try {
    await ins('E2E뿌리 회사 안내', ctx.ownerId, 'company', null);
    await ins('E2E뿌리 팀 안내', ctx.staffA.id, 'team', team);
    await ins('E2E뿌리 팀 점검표', ctx.staffA.id, 'team', team, '점검');
    await ins('E2E뿌리 영업 단가', ctx.staffB.id, 'team', sales);
    // #244 후속(데스크톱 12/08 가·나): 회사 전체의 업무 첨부 하나(예전 방식) — '업무 첨부' 폴더 카드·안의 보는 사람 표시
    atask = (await ctx.owner.ok('POST', '/api/tasks', { title: 'E2E뿌리 첨부 업무', assigneeId: ctx.ownerId, approvalRequired: false })).id;
    await sql`insert into library_files (tenant, space, folder, title, file_name, mime_type, size_bytes, created_by, upload_status, source, scope, task_id)
      values ('default', 'work', '업무 첨부/E2E뿌리', 'E2E뿌리 업무 사진', 'E2E뿌리 업무 사진.txt', 'text/plain', 1200, ${ctx.ownerId}, 'ready', 'task_attach', 'company', ${atask})`;
    await fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ anthropicReset: true }) }); // 남은 가짜 AI 응답이 올린 파일을 옮기지 않게

    // ① PC: 조직 폴더 나무 — #244 부서 나무가 맨 위(부서 아래 팀은 들여쓰기) · 그 아래 '회사 전체 · 전 직원이 봄' · 맨 아래 내 파일 · 범위 탭·올릴 곳 고르기는 없음
    // #244 B 4번: 주소·기억이 없으면 기본은 내 부서(대표·관리자는 맨 위 부서) — '' = 기억 없음(시험 틀의 '회사 전체' 기본값도 끔)
    await owner.setViewportSize({ width: 1366, height: 900 });
    await owner.evaluate(() => { try { localStorage.setItem('wos_lib_view', 'list'); localStorage.setItem('wos_lib_root', ''); } catch { /* */ } }).catch(() => {});
    await owner.goto(`${BASE}/library`);
    const roots = owner.getByTestId('library-roots'); await roots.waitFor({ timeout: 20_000 });
    const rootBtn = (k) => roots.locator(`[data-root="${k}"]`);
    const home = roots.locator('[data-root^="team:"][aria-current="true"]'); await home.waitFor({ timeout: 20_000 });
    assert.equal(await home.getAttribute('data-depth'), '0', '대표의 기본 = 맨 위 부서');
    await owner.goto(`${BASE}/library?root=company`);
    await rootBtn('company').and(owner.locator('[aria-current="true"]')).waitFor({ timeout: 20_000 });
    assert.equal((await rootBtn('company').innerText()).replace(/\s+/g, ' ').replace(/ \d+$/, ''), '회사 전체 전 직원이 봄');
    assert.equal(await owner.getByTestId('share-mode-open').count(), 0, '#244 A 2번: 공개 방식 단추는 사용자 관리 › 부서·팀으로');
    assert.equal(await rootBtn(`team:${dept}`).getAttribute('data-depth'), '0');
    assert.equal(await rootBtn(`team:${team}`).getAttribute('data-depth'), '1', '부서 아래 팀은 한 칸 들여쓰기');
    assert.equal(await rootBtn(`team:${team}`).getAttribute('title'), 'E2E자료운영부 › E2E자료1팀');
    await rootBtn('mine').waitFor();
    const order = await roots.locator('[data-root]').evaluateAll((els) => els.map((e) => e.getAttribute('data-root')));
    assert.ok(order[0].startsWith('team:')); assert.equal(order.at(-2), 'company', '회사 전체는 부서 목록 맨 아래'); assert.equal(order.at(-1), 'mine', '내 파일이 맨 아래');
    assert.equal(order.indexOf(`team:${team}`), order.indexOf(`team:${dept}`) + 1, '팀은 제 부서 바로 아래');
    assert.equal(await owner.getByTestId('library-scopes').count(), 0, '범위 탭 없음');
    assert.equal(await owner.getByTestId('library-upload-to').count(), 0, '올릴 곳 고르기 없음');
    await fresh(owner);
    await row(owner, 'E2E뿌리 회사 안내').waitFor();
    assert.equal(await row(owner, 'E2E뿌리 팀 안내').count(), 0, '회사 전체에는 팀 자료가 섞이지 않음');
    assert.match(await owner.getByTestId('library-root-note').innerText(), /회사 전체 자료 · 보는 사람: 전 직원/);
    await row(owner, 'E2E뿌리 회사 안내').getByTestId('scope-company').getByText('회사 전체').waitFor(); // #244 A 3번: 줄마다 보는 범위

    // ② 팀 뿌리: 그 팀 자료·폴더만 · 경로 맨 앞 = 뿌리 이름
    await rootBtn(`team:${team}`).click();
    await rootBtn(`team:${team}`).and(owner.locator('[aria-current="true"]')).waitFor();
    await row(owner, 'E2E뿌리 팀 안내').waitFor();
    await fresh(owner);
    assert.equal(await row(owner, 'E2E뿌리 회사 안내').count(), 0);
    assert.equal(await row(owner, 'E2E뿌리 영업 단가').count(), 0);
    assert.equal((await owner.getByTestId('library-path-root').innerText()).trim(), 'E2E자료1팀');
    await owner.getByTestId('library-subfolders').getByText('점검').waitFor();
    await owner.getByTestId('library-tree').getByRole('treeitem', { name: /점검/ }).waitFor();
    assert.match(await owner.getByTestId('library-root-note').innerText(), /E2E자료1팀 자료 · 보는 사람: E2E자료1팀 구성원, 위 부서\(E2E자료운영부\) 구성원, 대표·관리자/);
    assert.match(owner.url(), new RegExp(`root=team(%3A|:)${team}`), '주소에 뿌리가 남음');

    // 대표 12/04: '올라갈 곳'이 늘 보임 · 자료실을 다시 열면 마지막에 본 조직 폴더에서 열림(주소로 짚어 온 경우는 그 주소대로)
    assert.equal((await owner.getByTestId('library-dest').innerText()).replace(/\s+/g, ' ').trim(), '올라갈 곳: E2E자료1팀 · 보는 사람: E2E자료1팀·위 부서·대표·관리자');
    await owner.goto(`${BASE}/library`);
    await rootBtn(`team:${team}`).and(owner.locator('[aria-current="true"]')).waitFor({ timeout: 20_000 });
    await row(owner, 'E2E뿌리 팀 안내').waitFor();
    assert.equal(await owner.evaluate(() => localStorage.getItem('wos_lib_root')), `team:${team}`);
    await owner.goto(`${BASE}/library?root=company`);
    await rootBtn('company').and(owner.locator('[aria-current="true"]')).waitFor({ timeout: 20_000 });
    assert.equal((await owner.getByTestId('library-dest').innerText()).replace(/\s+/g, ' ').trim(), '올라갈 곳: 회사 전체 · 보는 사람: 전 직원');
    // #244 후속 (나) 위 카드 숫자 = '업무 첨부' 폴더 + 다른 폴더로 옮겨진 것 · (가) '업무 첨부' 폴더 카드·안은 '업무 볼 사람만'
    assert.match(await owner.getByTestId('attach-plan-split').innerText(), /«업무 첨부» 폴더 \d+/);
    const attachCard = owner.getByTestId('library-subfolders').locator('[data-folder="업무 첨부"]');
    assert.equal((await attachCard.getByTestId('folder-scope').innerText()).trim(), '업무 볼 사람만');
    assert.equal(await attachCard.getByTestId('folder-scope').getAttribute('data-attach'), '1');
    await attachCard.click();
    await owner.getByTestId('library-dest').getByText('업무 볼 사람만(직접 올린 것은 전 직원)').waitFor();
    await owner.getByTestId('library-path-root').click();
    await owner.getByTestId('attach-plan').waitFor();
    await rootBtn(`team:${team}`).click();
    await row(owner, 'E2E뿌리 팀 안내').waitFor();

    // ③ 올리기·새 폴더 = 지금 보고 있는 뿌리
    await owner.waitForLoadState('networkidle').catch(() => {});
    const file = [{ name: 'E2E뿌리 올린 자료.txt', mimeType: 'text/plain', buffer: Buffer.from('뿌리에 올린 자료') }];
    await owner.getByTestId('library-file').setInputFiles(file);
    if (!(await row(owner, 'E2E뿌리 올린 자료').first().waitFor({ timeout: 10_000 }).then(() => true).catch(() => false))) await owner.getByTestId('library-file').setInputFiles(file);
    await row(owner, 'E2E뿌리 올린 자료').first().waitFor();
    const [up] = await sql`select scope, team_id from library_files where title = 'E2E뿌리 올린 자료' and deleted_at is null order by created_at desc limit 1`;
    assert.deepEqual([up.scope, up.team_id], ['team', team], '올린 곳 = 보고 있던 팀 뿌리');
    await owner.getByTestId('folder-new').click();
    await owner.getByText('새 폴더 — E2E자료1팀 안에').waitFor();
    await owner.getByLabel('폴더 이름').fill('E2E뿌리회의록');
    await owner.getByTestId('folder-save').click();
    await owner.getByTestId('library-path').getByText('E2E뿌리회의록').waitFor();
    assert.equal((await sql`select count(*)::int n from library_scope_folders where scope = 'team' and team_id = ${team} and path = 'E2E뿌리회의록'`)[0].n, 1, '새 폴더도 그 뿌리에');
    assert.equal((await sql`select count(*)::int n from library_folders where tenant = 'default' and path = 'E2E뿌리회의록'`)[0].n, 0, '회사 공통 폴더에는 안 생김');
    await owner.getByTestId('library-path-root').click();
    await row(owner, 'E2E뿌리 팀 안내').waitFor();
    await fresh(owner);
    const ov = await findOverlaps(owner); assert.equal(ov.issues.length, 0, overlapText(ov));
    await owner.screenshot({ path: `${SHOTS}/179-library-roots.png` });

    // ④ 검색은 볼 수 있는 뿌리 전체 — 줄에 어느 부서·팀 자료인지
    await owner.getByLabel('자료 검색').fill('E2E뿌리');
    await row(owner, 'E2E뿌리 회사 안내').waitFor();
    await row(owner, 'E2E뿌리 영업 단가').getByTestId('scope-team').getByText('E2E자료영업부').waitFor();
    assert.equal(await row(owner, 'E2E뿌리 회사 안내').getByTestId('scope-team').count(), 0);
    assert.match(await owner.getByTestId('library-root-note').innerText(), /검색은 볼 수 있는 조직 폴더 전체에서 찾습니다/);
    const ovs = await findOverlaps(owner); assert.equal(ovs.issues.length, 0, overlapText(ovs));
    await owner.getByLabel('자료 검색').fill('');
    await row(owner, 'E2E뿌리 회사 안내').waitFor({ state: 'detached' });
    await row(owner, 'E2E뿌리 팀 안내').waitFor();
    await row(owner, 'E2E뿌리 팀 안내').getByTestId('scope-team').getByText('E2E자료1팀').waitFor(); // #244 A 3번: 뿌리 안에서도 줄마다 보는 범위

    // ⑤ 빈 뿌리
    await rootBtn(`team:${dept}`).click();
    const empty = owner.getByTestId('library-root-empty'); await empty.waitFor();
    assert.equal((await empty.innerText()).trim(), 'E2E자료운영부에 아직 자료가 없습니다');
    const ove = await findOverlaps(owner); assert.equal(ove.issues.length, 0, overlapText(ove));

    // #244 B 5번 '아래 부서 자료 함께 보기' · C 8번 '아래 부서·팀도 이 자료 보기'(대표·관리자 · 확인 창 · 변경 기록)
    await owner.getByTestId('library-with-sub').locator('input').check();
    await row(owner, 'E2E뿌리 팀 안내').getByTestId('scope-team').getByText('E2E자료1팀').waitFor();
    assert.equal(await row(owner, 'E2E뿌리 영업 단가').count(), 0, '옆 부서는 안 섞임');
    assert.match(await owner.getByTestId('library-root-note').innerText(), /아래 부서·팀 자료 함께 보는 중/);
    // #244 후속 (다): 권한 버튼은 체크칸이 아님(옆 '함께 보기'와 구분) · 누르면 확인 창
    const dv = owner.getByTestId('library-down-view');
    assert.equal(await dv.locator('input').count(), 0, '권한 설정은 체크칸이 아닌 버튼');
    assert.equal(await dv.getAttribute('aria-pressed'), 'false'); assert.match(await dv.innerText(), /권한: 아래 부서·팀에 열기/);
    owner.once('dialog', (d) => d.dismiss()); await dv.click(); // 확인 창에서 취소하면 그대로
    await owner.waitForTimeout(300);
    assert.equal((await sql`select library_down_view from teams where id = ${dept}`)[0].library_down_view, false, '취소하면 안 바뀜');
    owner.once('dialog', (d) => d.accept()); await dv.click();
    await owner.getByText(/켰습니다 — 아래 부서·팀 \d+명이 보기만/).first().waitFor();
    assert.equal((await sql`select library_down_view from teams where id = ${dept}`)[0].library_down_view, true);
    await owner.waitForFunction(() => /아래 부서·팀\(보기만, 기밀 제외\)/.test(document.querySelector('[data-testid="library-root-note"]')?.textContent ?? ''));
    const ovd = await findOverlaps(owner); assert.equal(ovd.issues.length, 0, overlapText(ovd));
    assert.equal(await dv.getAttribute('aria-pressed'), 'true'); assert.match(await dv.innerText(), /권한: 아래 부서·팀에 열림 · 닫기/);
    await owner.screenshot({ path: `${SHOTS}/244-library-dept-1366.png` });
    owner.once('dialog', (d) => d.accept()); await dv.click();
    await owner.getByText('껐습니다').first().waitFor();
    assert.equal((await sql`select library_down_view from teams where id = ${dept}`)[0].library_down_view, false);
    assert.equal((await sql`select count(*)::int n from audit_logs where action = 'library.down_view' and target_id = ${dept}`)[0].n, 2, '켜고 끈 기록');
    await owner.getByTestId('library-with-sub').locator('input').uncheck();

    // ⑥ 휴대폰(직원): 맨 위 고르기 — 볼 수 없는 부서는 목록에 없음
    await staff.goto(`${BASE}/library`);
    const pick = staff.getByTestId('library-root-pick'); await pick.waitFor({ timeout: 20_000 });
    assert.equal(await staff.getByTestId('library-roots').isVisible(), false, '휴대폰에서는 왼쪽 나무 대신 고르기');
    const opts = await pick.locator('option').evaluateAll((els) => els.map((e) => e.value));
    assert.equal(opts.at(-2), 'company'); assert.equal(opts.at(-1), 'mine');
    assert.ok(opts.includes(`team:${team}`), '자기 팀');
    assert.ok(!opts.includes(`team:${sales}`), '다른 부서는 없음'); assert.ok(!opts.includes(`team:${dept}`), '자료를 볼 수 없는 위 부서도 없음');
    await pick.selectOption(`team:${team}`);
    await row(staff, 'E2E뿌리 팀 안내').waitFor();
    assert.equal((await staff.getByTestId('library-path-root').innerText()).trim(), 'E2E자료1팀');
    await fresh(staff);
    const ov2 = await findOverlaps(staff); assert.equal(ov2.issues.length, 0, overlapText(ov2));
    assert.ok(await staff.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390 가로 넘침 없음');
    await staff.screenshot({ path: `${SHOTS}/179-library-roots-390.png` });
    // #221(대표 12/05): 직원(올리기) — 팀·회사 자료실에는 [새 폴더]·[새 문서]·폴더 이름 바꾸기 없음 · 내 파일에서는 [새 폴더](자기 정리)
    assert.equal(await staff.getByTestId('folder-new').count(), 0, '#221 올리기만 = 새 폴더 없음');
    assert.equal(await staff.getByTestId('library-new-doc').count(), 0, '#221 올리기만 = 새 문서 없음');
    assert.equal(await staff.getByTestId('folder-rename').count(), 0);
    await pick.selectOption('mine');
    await staff.getByTestId('folder-new').waitFor({ timeout: 15_000 });
    // 볼 수 없는 부서 뿌리를 주소로 열면 — 서버 404, 화면은 기본 자료실(#244: 내 부서)로
    assert.equal((await ctx.staffA.client.req('GET', `/api/library?roots=1&scope=team&teamId=${sales}`)).status, 404);
    await staff.goto(`${BASE}/library?root=team:${sales}`);
    await staff.getByText('볼 수 없거나 없어진 부서·팀 자료실입니다').first().waitFor();
    await staff.waitForFunction(() => /^team:/.test(document.querySelector('[data-testid="library-root-pick"]')?.value ?? ''));
    assert.notEqual(await pick.inputValue(), `team:${sales}`);
    assert.equal(await row(staff, 'E2E뿌리 영업 단가').count(), 0);
  } finally {
    // 뒤 단계에 남지 않게: 기억한 조직 폴더·자료·폴더·부서·팀 정리
    for (const pg of [owner, staff]) await pg.evaluate(() => { try { localStorage.removeItem('wos_lib_root'); } catch { /* */ } }).catch(() => {});
    await sql`update library_files set deleted_at = now() where tenant = 'default' and title like 'E2E뿌리%' and deleted_at is null`;
    await sql`delete from library_scope_folders where team_id = any(${[dept, team, sales]}::uuid[])`;
    if (atask) await ctx.owner.req('DELETE', `/api/tasks/${atask}`);
    for (const id of [team, dept, sales]) await ctx.owner.req('DELETE', `/api/teams/${id}`, { dropMembers: true });
  }
}
