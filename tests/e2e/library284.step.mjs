// #284 자료실 폴더째 올리기(데스크톱 12/10) — [폴더 올리기]로 고른 폴더를 하위 폴더까지 구조 그대로 · AI 는 폴더를 옮기지 않음
// · 빈 파일·Thumbs.db·~$ 임시 파일은 건너뜀 · 같은 내용 파일은 묻지 않고 건너뜀 · 끝에 한 줄 결과 · 휴대폰 폭에서는 단추 숨김
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function library284({ owner, sql, BASE, FAKE, SHOTS }) {
  const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const elsewhere = { content: [{ type: 'text', text: JSON.stringify({ folder: '엉뚱한/곳', tags: ['시험'], title: '', summary: '시험', confidence: 0.95, security: 'internal' }) }], stop_reason: 'end_turn' };
  const root = path.join(tmpdir(), 'workos-test', 'e2e-284'); await rm(root, { recursive: true, force: true });
  // Playwright 폴더 넣기는 한글 파일·폴더 이름을 0바이트로 읽거나 멈춤(시험 도구 한계) — 여기서는 영문 이름, 한글 폴더 이름은 아래 끌어 놓기에서 확인
  const top = path.join(root, 'E2E-folder-284');
  await mkdir(path.join(top, 'sub', 'deep'), { recursive: true });
  await writeFile(path.join(top, 'E2E284 a.txt'), 'a 284');
  await writeFile(path.join(top, 'sub', 'E2E284 b.txt'), 'b 284');
  await writeFile(path.join(top, 'sub', 'deep', 'E2E284 c.txt'), 'c 284');
  await writeFile(path.join(top, 'E2E284 same.txt'), '이미 있는 내용 284');
  await writeFile(path.join(top, 'Thumbs.db'), 'x');
  await writeFile(path.join(top, '~$E2E284 tmp.docx'), 'x');
  await writeFile(path.join(top, 'E2E284 empty.txt'), '');

  await owner.setViewportSize({ width: 1366, height: 900 });
  await ctl({ anthropicReset: true, anthropicQueue: [elsewhere, elsewhere, elsewhere, elsewhere] });
  const [hqR] = await sql`select id from teams where tenant = 'default' and kind = 'hq' and not archived limit 1`; // 대표 12/08(#251): 본사가 있으면 파일은 본사에(회사 전체엔 올리기 없음)
  await owner.goto(BASE + `/library?root=${hqR ? `team:${hqR.id}` : 'company'}`);
  await owner.locator('[data-testid="library-list"], [data-testid="library-empty"]').first().waitFor();
  // 같은 내용 파일을 먼저 낱개로(다른 이름) — 폴더 올리기 때 확인 창 없이 '이미 있음'으로 건너뛰어야 함
  await owner.getByTestId('library-file').setInputFiles([{ name: 'E2E284 먼저 올린 것.txt', mimeType: 'text/plain', buffer: Buffer.from('이미 있는 내용 284') }]);
  await owner.getByTestId('upload-note').first().waitFor({ timeout: 60_000 });
  let asked = false; owner.once('dialog', (d) => { asked = true; d.dismiss(); });

  await owner.getByTestId('library-upload-dir').waitFor();
  await owner.getByTestId('library-dir').setInputFiles(top);
  const res = owner.getByTestId('library-tree-result'); await res.waitFor({ timeout: 90_000 });
  const txt = await res.innerText();
  assert.match(txt, /3개 올림 · 1개 이미 있음 · 3개 건너뜀\(빈 파일·임시 파일\)/, txt);
  assert.ok(!/실패/.test(txt), txt);
  assert.equal(asked, false, '같은 파일 확인 창 없음');
  await owner.screenshot({ path: `${SHOTS}/284-library-folder-upload.png` });

  const rows = await sql`select file_name, folder from library_files where file_name like 'E2E284 %' and deleted_at is null and file_name <> 'E2E284 먼저 올린 것.txt' order by file_name`;
  const where = Object.fromEntries(rows.map((r) => [r.file_name, r.folder]));
  const base = where['E2E284 a.txt'];
  assert.ok(base && base.endsWith('E2E-folder-284'), `윗 폴더 이름 그대로: ${base}`);
  assert.deepEqual(where, { 'E2E284 a.txt': base, 'E2E284 b.txt': `${base}/sub`, 'E2E284 c.txt': `${base}/sub/deep` }, 'AI 가 다른 곳으로 옮기지 않음 · 건너뛸 파일은 없음');

  // 폴더 끌어 놓기 — 브라우저가 주는 폴더 항목(webkitGetAsEntry)을 흉내 내 놓기 칸에 놓음: 하위 폴더까지 · .DS_Store 건너뜀
  await owner.getByTestId('library-tree-result').locator('button').click();
  await ctl({ anthropicReset: true, anthropicQueue: [elsewhere, elsewhere] });
  await owner.getByTestId('library-drop').evaluate((el) => {
    const file = (name, text) => ({ isFile: true, isDirectory: false, name, file: (ok) => ok(new File([text], name, { type: 'text/plain' })) });
    const dir = (name, kids) => ({ isFile: false, isDirectory: true, name, createReader: () => { let done = false; return { readEntries: (ok) => { ok(done ? [] : kids); done = true; } }; } });
    const tree = dir('E2E끌기284', [file('E2E284 라.txt', '라 284'), file('.DS_Store', 'x'), dir('안', [file('E2E284 마.txt', '마 284')])]);
    const dt = { types: ['Files'], files: { length: 1, 0: new File([''], 'E2E끌기284') }, items: [{ kind: 'file', webkitGetAsEntry: () => tree, getAsFile: () => null }], dropEffect: 'copy' };
    for (const type of ['dragenter', 'dragover', 'drop']) {
      const ev = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'dataTransfer', { value: dt }); el.dispatchEvent(ev);
    }
  });
  const res2 = owner.getByTestId('library-tree-result'); await res2.waitFor({ timeout: 60_000 });
  assert.match(await res2.innerText(), /2개 올림 · 1개 건너뜀/);
  const drag = Object.fromEntries((await sql`select file_name, folder from library_files where file_name in ('E2E284 라.txt', 'E2E284 마.txt') and deleted_at is null`).map((r) => [r.file_name, r.folder]));
  const dbase = base.replace(/E2E-folder-284$/, 'E2E끌기284');
  assert.deepEqual(drag, { 'E2E284 라.txt': dbase, 'E2E284 마.txt': `${dbase}/안` }, '끌어 놓은 폴더도 구조 그대로');

  // 휴대폰 폭: [폴더 올리기] 숨김
  await owner.setViewportSize({ width: 390, height: 844 });
  assert.equal(await owner.getByTestId('library-upload-dir').isVisible(), false, '휴대폰 폭에서는 숨김');
  await owner.setViewportSize({ width: 1366, height: 900 });

  await sql`update library_files set deleted_at = now() where file_name like 'E2E284 %' and deleted_at is null`;
  await ctl({ anthropicReset: true });
  await rm(root, { recursive: true, force: true });
}
