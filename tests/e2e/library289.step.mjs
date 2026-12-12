// #289 (데스크톱 12/10) 폴더째 올리기에 프로그램 폴더(로그 258건 등)가 딸려 옴 —
// (가) 올리기 전 "문서가 아닌 파일 n개 — 빼고 올릴까요?"(기본 = 빼기) · (라) 올리는 중 [멈추기] · (다) 폴더째 지우기 + [되돌리기]
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function library289({ owner, sql, BASE, FAKE, SHOTS }) {
  const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const stay = (delayMs) => ({ ...(delayMs ? { delayMs } : {}), content: [{ type: 'text', text: JSON.stringify({ folder: '', tags: ['시험'], title: '', summary: '시험', confidence: 0.95, security: 'internal' }) }], stop_reason: 'end_turn' });
  const root = path.join(tmpdir(), 'workos-test', 'e2e-289'); await rm(root, { recursive: true, force: true });
  const top = path.join(root, 'E2E-branch-289');
  await mkdir(path.join(top, 'USB', 'logs'), { recursive: true });
  await writeFile(path.join(top, 'E2E289 report.txt'), 'report 289');
  await writeFile(path.join(top, 'E2E289 memo.txt'), 'memo 289');
  for (const n of ['E2E289 a.log', 'E2E289 b.log', 'E2E289 c.log.1']) await writeFile(path.join(top, 'USB', 'logs', n), `log ${n}`);
  await writeFile(path.join(top, 'USB', 'E2E289 driver.pdb'), 'pdb');
  await writeFile(path.join(top, 'USB', 'E2E289 setup.ini'), 'ini');
  // #289-2: 로그 폴더 안 .xml 은 빼고, 문서 옆 .xml 은 올림
  await writeFile(path.join(top, 'USB', 'logs', 'E2E289 settings.xml'), '<a/>');
  await writeFile(path.join(top, 'E2E289 notes.xml'), '<n/>');

  await owner.setViewportSize({ width: 1366, height: 900 });
  // CI 12/12: 본사 단위가 있는 회사(전체 실행에서는 앞 단계가 본사를 만듦)에서도 '올라갈 곳: 회사 전체'면 회사 전체로 올라가야 함 — 여기서 본사를 갖춰 혼자 돌려도 같은 조건
  const [hq0] = await sql`select id from teams where tenant = 'default' and kind = 'hq' and not archived`;
  const hqMade = hq0 ? null : (await sql`insert into teams (tenant, name, kind) values ('default', 'E2E본사289', 'hq') returning id`)[0].id;
  try {
  await ctl({ anthropicReset: true, anthropicQueue: [stay(), stay(), stay()] });
  const hqId = hq0?.id ?? hqMade; const HQ = `team:${hqId}`;
  // 대표 12/08(#251) 모든 파일은 본사에만 — 회사 전체에서는 올리기·새 문서·폴더째 올리기 대신 '본사에 올립니다 → 본사 열기'
  await owner.goto(BASE + '/library?root=company');
  await owner.getByTestId('library-hq-only').waitFor();
  for (const t of ['library-upload', 'library-upload-dir', 'library-new-doc', 'library-dest']) assert.equal(await owner.getByTestId(t).count(), 0, `회사 전체에 ${t} 없음`);
  await owner.getByTestId('library-hq-go').click();
  await owner.waitForURL((u) => u.searchParams.get('root') === HQ);
  await owner.locator('[data-testid="library-list"], [data-testid="library-empty"]').first().waitFor();
  assert.match(await owner.getByTestId('library-dest').innerText(), /올라갈 곳/);
  await owner.getByTestId('library-upload-dir').waitFor();

  // (가) 빼고 올리기(기본)
  await owner.getByTestId('library-dir').setInputFiles(top);
  const msg = owner.getByTestId('confirm-message'); await msg.waitFor({ timeout: 30_000 });
  const m = await msg.innerText();
  assert.match(m, /프로그램·시스템 파일이 6개/, m);
  assert.match(m, /\.log 3/, m);
  assert.equal(await owner.getByTestId('confirm-ok').innerText(), '빼고 올리기');
  await owner.screenshot({ path: `${SHOTS}/289-program-confirm.png` });
  await owner.getByTestId('confirm-ok').click();
  const res = owner.getByTestId('library-tree-result'); await res.waitFor({ timeout: 90_000 });
  const txt = await res.innerText();
  assert.match(txt, /3개 올림/, txt); assert.match(txt, /6개 뺌\(프로그램·시스템 파일\)/, txt);
  const got = (await sql`select file_name from library_files where file_name like 'E2E289 %' and deleted_at is null order by 1`).map((r) => r.file_name);
  assert.deepEqual(got, ['E2E289 memo.txt', 'E2E289 notes.xml', 'E2E289 report.txt'], '문서만 올라감(문서 옆 .xml 포함)');
  assert.deepEqual((await sql`select distinct scope, team_id from library_files where file_name like 'E2E289 %' and deleted_at is null`).map((r) => [r.scope, r.team_id]), [['team', hqId]], '본사를 보고 올리면 본사');

  // 모두 올리기를 고르면 프로그램 파일도 올라가되 AI 정리 안 함(organize_status skipped)
  await owner.getByTestId('library-tree-result').locator('button').click();
  await sql`update library_files set deleted_at = now() where file_name like 'E2E289 %' and deleted_at is null`;
  await ctl({ anthropicReset: true, anthropicQueue: [stay(), stay(), stay()] });
  await owner.getByTestId('library-dir').setInputFiles(top);
  await owner.getByTestId('confirm-cancel').click();
  await owner.getByTestId('confirm-ok').waitFor(); assert.equal(await owner.getByTestId('confirm-ok').innerText(), '모두 올리기');
  await owner.getByTestId('confirm-ok').click();
  const res2 = owner.getByTestId('library-tree-result'); await res2.waitFor({ timeout: 90_000 });
  assert.match(await res2.innerText(), /9개 올림/);
  const st = Object.fromEntries((await sql`select file_name, organize_status from library_files where file_name like 'E2E289 %' and deleted_at is null`).map((r) => [r.file_name, r.organize_status]));
  for (const n of ['E2E289 a.log', 'E2E289 c.log.1', 'E2E289 driver.pdb', 'E2E289 setup.ini', 'E2E289 settings.xml']) assert.equal(st[n], 'skipped', n);
  assert.notEqual(st['E2E289 memo.txt'], 'skipped'); assert.notEqual(st['E2E289 notes.xml'], 'skipped');

  // (다) 폴더째 지우기: 'E2E-branch-289' 폴더 → 비어 있지 않음 → 모두 지우기 → [되돌리기]
  await owner.getByTestId('library-tree-result').locator('button').click();
  const base = (await sql`select folder from library_files where file_name = 'E2E289 memo.txt' and deleted_at is null`)[0].folder;
  await owner.goto(`${BASE}/library?root=${HQ}&folder=${encodeURIComponent(base)}`);
  owner.removeAllListeners('dialog'); // 앞 단계(#284)가 남긴 '닫기' 처리기를 걷어 냄
  const acceptOnce = (d) => d.accept(); // 첫 확인("폴더를 지울까요?")은 브라우저 confirm
  owner.once('dialog', acceptOnce);
  try { await owner.getByTestId('folder-delete').click(); } catch (e) { owner.off('dialog', acceptOnce); throw e; } // 못 쓰고 남으면 뒤 단계(211차) 창을 같이 받아 멈춤
  await owner.getByTestId('confirm-message').waitFor({ timeout: 15_000 });
  assert.match(await owner.getByTestId('confirm-message').innerText(), /자료가 9개 있습니다/);
  await owner.getByTestId('confirm-ok').click();
  await owner.getByText(/폴더와 자료 9개를 지웠습니다/).waitFor({ timeout: 30_000 });
  assert.equal((await sql`select count(*)::int n from library_files where file_name like 'E2E289 %' and deleted_at is null`)[0].n, 0);
  await owner.getByTestId('toast').filter({ hasText: '폴더와 자료 9개를 지웠습니다' }).getByRole('button', { name: '되돌리기' }).click();
  await owner.getByText(/9개를 되살렸습니다/).waitFor({ timeout: 30_000 });
  assert.equal((await sql`select count(*)::int n from library_files where file_name like 'E2E289 %' and deleted_at is null`)[0].n, 9);

  // (라) [멈추기]: 첫 파일 AI 정리를 늦게 → 그 사이 멈추기 → 나머지는 '멈춤'
  await sql`update library_files set deleted_at = now() where file_name like 'E2E289 %' and deleted_at is null`;
  const top2 = path.join(root, 'E2E-stop-289'); await mkdir(top2, { recursive: true });
  for (const n of ['1', '2', '3', '4']) await writeFile(path.join(top2, `E2E289 stop${n}.txt`), `stop ${n} 289`);
  await owner.goto(`${BASE}/library?root=${HQ}`);
  await owner.getByTestId('library-upload-dir').waitFor();
  await ctl({ anthropicReset: true, anthropicQueue: [stay(5000), stay(), stay(), stay()] });
  await owner.getByTestId('library-dir').setInputFiles(top2);
  const stop = owner.getByTestId('library-upload-stop'); await stop.waitFor({ timeout: 30_000 });
  await stop.click();
  const res3 = owner.getByTestId('library-tree-result'); await res3.waitFor({ timeout: 60_000 });
  const t3 = await res3.innerText();
  assert.match(t3, /1개 올림/, t3); assert.match(t3, /3개 안 올림\(멈춤\)/, t3);
  assert.equal((await sql`select count(*)::int n from library_files where file_name like 'E2E289 stop%' and deleted_at is null and upload_status = 'ready'`)[0].n, 1);
  await owner.screenshot({ path: `${SHOTS}/289-upload-stopped.png` });

  } finally {
    await sql`update library_files set deleted_at = now() where file_name like 'E2E289 %' and deleted_at is null`;
    if (hqMade) await sql`update teams set archived = true where id = ${hqMade}`;
    await ctl({ anthropicReset: true });
    await rm(root, { recursive: true, force: true });
  }
}
