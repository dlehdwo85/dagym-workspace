#!/usr/bin/env node
// #292(12/09 17:14~17:18 연결 몰림): postgres(postgres.js) 3.4.x 의 연결 재시도 버그를 설치·빌드 때 고친다. 같은 파일에 여러 번 돌려도 그대로.
//
// 버그: 질의 도중 연결이 끊기면(ECONNRESET 등) 그 연결이 '지금 질의'를 계속 쥐고 있다. 그 연결로 다시 맺을 때
// DB(풀러)가 시작 인사에 오류(08P01 server_login_retry)를 돌려주면 오류가 기다리는 질의에 전달되지 않고,
// 연결이 닫히면 곧바로(약 2ms 간격) 다시 맺기를 끝없이 되풀이한다 — 질의는 영영 답이 없고 풀러는 더 몰린다.
// (클라우드 재현: 1.5초 동안 852번 다시 맺음. 3.4.11 도 같은 코드, 4.x 는 전면 개편이라 올리지 않음)
//
// 고침 ①: 새로 맺을 때 쥐고 있던 질의·오류를 비운다 → 시작 오류가 기다리는 질의로 바로 전달(→ 우리 재시도·503 db_busy)
// 고침 ②: 시작 단계에서 오류 없이 닫혀 다시 맺을 때도 기본 대기(backoff: 15ms→45ms→…→최대 20초)를 둔다
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MARK = '/* wos-patch-292 */';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', 'postgres');
const files = ['src/connection.js', 'cjs/src/connection.js', 'cf/src/connection.js'];

const PATCHES = [
  {
    from: '  async function connect() {\n    terminated = false\n',
    to: `  async function connect() {\n    terminated = false\n    query = errorResponse = null ${MARK}\n`,
  },
  {
    from: '    if (initial)\n      return reconnect()\n',
    to: `    if (initial) { ${MARK}\n      closedTime = performance.now()\n      delay = (typeof backoff === 'function' ? backoff(++options.shared.retries) : backoff) * 1000\n      return reconnect()\n    }\n`,
  },
];

let version = '';
try { version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version ?? ''; } catch { /* 설치 안 됨 */ }
if (!version) { console.log('[patch-postgres] postgres 패키지 없음 — 건너뜀'); process.exit(0); }
if (!version.startsWith('3.4.')) { console.warn(`[patch-postgres] postgres ${version} — 3.4.x 가 아니라 고치지 않음(새 버전에서 버그가 고쳐졌는지 확인 필요)`); process.exit(0); }

let changed = 0, already = 0, missing = 0;
for (const rel of files) {
  const f = join(root, rel);
  if (!existsSync(f)) continue;
  let src = readFileSync(f, 'utf8');
  if (src.includes(MARK)) { already++; continue; }
  let ok = true;
  for (const p of PATCHES) {
    if (src.split(p.from).length !== 2) { ok = false; break; }
    src = src.replace(p.from, p.to);
  }
  if (!ok) { missing++; console.warn(`[patch-postgres] ${rel}: 고칠 자리를 못 찾음(postgres ${version}) — 그대로 둠`); continue; }
  writeFileSync(f, src);
  changed++;
}
console.log(`[patch-postgres] postgres ${version}: 고침 ${changed} · 이미 고침 ${already} · 못 찾음 ${missing}`);
