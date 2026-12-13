#!/usr/bin/env node
// [대표 12/13] git push 전에 GPT(Codex) 검수 기록을 확인하는 Claude Code 훅(PreToolUse, Bash|PowerShell).
// - 검수 기록이 없으면 push 를 막고(종료 코드 2) 클로드에게 할 일을 알려 준다.
// - 통과: 클라우드 세션(Codex 없음) · Codex 미설치 PC · 문서(.md/.txt/docs/)만 바뀐 경우 · 올릴 코드 변경 없음 · SKIP_CODEX_GATE=1(대표 승인 시만)
// - 12/14 GPT 검수 반영: 글 속 'git push' 오탐 제거, cd/-C 로 다른 폴더(작업 폴더) push 확인, 'commit && push' 한 줄 금지,
//   'a:main' 처럼 보내는 커밋을 직접 확인, git 오류·origin/main 없음은 막음(통과 아님), 한글 파일 이름(-z), 검수 기록은 저장소 공통 폴더.
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, isAbsolute } from 'node:path';

const block = (lines) => { process.stderr.write(lines.join('\n')); process.exit(2); };
let data = {};
try { data = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch {}
const raw = String(data?.tool_input?.command ?? '');

// 1) 실제 실행되는 git push 만 찾기 — heredoc 본문·따옴표 안 글자·주석은 지운 뒤 본다
// 길이는 그대로 두고 공백으로 지운다(뒤에서 원문과 위치를 맞추기 위해)
const blank = (t) => t.replace(/[^\n]/g, ' ');
const keepEnds = (t) => t[0] + blank(t.slice(1, -1)) + t[t.length - 1];
const stripped = raw
  .replace(/<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, blank)   // bash heredoc
  .replace(/@'[\s\S]*?\n'@/g, blank).replace(/@"[\s\S]*?\n"@/g, blank)                      // PowerShell here-string
  .replace(/'[^'\n]*'/g, keepEnds).replace(/"(?:[^"\\\n]|\\.)*"/g, keepEnds)                // 따옴표 안 글자
  .replace(/(^|\s)#[^\n]*/g, (t, a) => a + blank(t.slice(a.length)));                        // 주석
const GIT = String.raw`(?:^|[\s;&|({])git(?:\.exe|\.cmd)?((?:\s+(?:-C\s+\S+|-c\s+\S+|--[\w-]+(?:=\S+)?))*)\s+`;
const pushRe = new RegExp(GIT + String.raw`push\b([^;&|\n]*)`, 'i');
const m = stripped.match(pushRe);
if (!m) process.exit(0);
if (process.env.CLAUDE_CODE_REMOTE === 'true' || process.env.SKIP_CODEX_GATE === '1') process.exit(0);
// push 로 보이는데 스크립트가 터지면 통과가 아니라 막는다
process.on('uncaughtException', (e) => block([`GPT 검수 관문 오류로 push 를 멈췄습니다: ${e?.message ?? e}`]));

// 2) Codex 가 '없는' PC 만 통과(설치돼 있는데 실행이 깨진 경우는 막는 쪽)
const hasCodex = process.platform === 'win32'
  ? spawnSync('where', ['codex'], { stdio: 'ignore', timeout: 5000 }).status === 0
  : spawnSync('sh', ['-c', 'command -v codex'], { stdio: 'ignore', timeout: 5000 }).status === 0;
if (!hasCodex) process.exit(0);

// 3) 같은 줄에서 커밋·병합 뒤 push 하면 검사 시점의 HEAD 와 보내는 커밋이 달라짐 → 나눠서 실행하게 한다
const before = stripped.slice(0, m.index);
if (new RegExp(GIT + String.raw`(commit|merge|pull|rebase|cherry-pick|am|revert|reset)\b`, 'i').test(before)) {
  block(['GPT 검수 관문: 커밋·병합과 push 를 한 줄에 묶지 마세요. 커밋 → 검수 기록 → push 를 따로 실행하세요.']);
}

// 4) push 가 실행될 폴더: 앞쪽 마지막 'cd 경로' → 'git -C 경로' 순으로 반영
// Git Bash 경로(/c/Users/...)는 Windows 경로(C:/Users/...)로 바꾼다
const toDir = (p, from) => {
  const w = process.platform === 'win32' ? p.replace(/^\/([a-z])(\/|$)/i, '$1:/') : p;
  return isAbsolute(w) ? w : resolve(from, w);
};
let cwd = toDir(data.cwd || process.cwd(), process.cwd());
const cds = [...raw.matchAll(/(?:^|[;&|\n]\s*)(?:cd|Set-Location|sl|pushd)\s+(?:-Path\s+)?("([^"]+)"|'([^']+)'|([^\s;&|]+))/gi)];
for (const c of cds) {
  if (c.index > m.index) break;                    // push 보다 뒤의 cd 는 무시(위치는 지운 글과 원문이 같음)
  if (stripped[c.index + c[0].search(/cd|Set-Location|sl|pushd/i)] === ' ') continue; // heredoc·따옴표·주석 안 글
  cwd = toDir(c[2] ?? c[3] ?? c[4] ?? '', cwd);
}
// -C 경로는 따옴표가 남아 있는 원문에서 같은 위치를 다시 읽는다
const rawHit = new RegExp(pushRe.source, 'iy');
rawHit.lastIndex = m.index;
const gitOpts = (rawHit.exec(raw) || m)[1] || '';
for (const c of gitOpts.matchAll(/-C\s+("[^"]+"|'[^']+'|\S+)/g)) cwd = toDir(c[1].replace(/^['"]|['"]$/g, ''), cwd);

const git = (args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15000 });
  return r.status === 0 ? r.stdout : null;
};
const fail = (why) => block([`GPT 검수 관문: 확인을 못 해서 push 를 멈췄습니다 (${why}, 폴더 ${cwd}).`, 'git 상태를 고친 뒤 다시 push 하세요. 우회하지 말고 대표에게 보고.']);
const list = (out) => out.split('\0').filter(Boolean);

const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
if (common === null) fail('git 저장소 아님');
if (git(['rev-parse', '--verify', '-q', 'origin/main']) === null) fail('origin/main 없음 — git fetch 먼저');

// 5) 보내는 커밋: 'src:dst' 의 src, 'branch' 하나, 없으면 HEAD
const words = (m[2] || '').trim().split(/\s+/).filter((w) => w && !w.startsWith('-'));
const specs = words.slice(1);
const srcs = specs.length ? specs.map((s) => s.replace(/^\+/, '').split(':')[0]).filter(Boolean) : ['HEAD'];
if (specs.length && srcs.length === 0) process.exit(0); // ':main' 같은 원격 지우기 — 코드 안 올라감
const shas = [];
for (const s of srcs) {
  const sha = git(['rev-parse', '--verify', '-q', `${s}^{commit}`]);
  if (sha === null) fail(`보낼 커밋을 못 찾음: ${s}`);
  shas.push(sha.trim());
}

const isDoc = (f) => /\.(md|txt)$/i.test(f) || f.startsWith('docs/');
const logPath = join(common.trim(), 'codex-review.log');
const reviewed = [...new Set((existsSync(logPath) ? readFileSync(logPath, 'utf8') : '').split(/\r?\n/).map((l) => l.split(' ')[0]).filter((s) => /^[0-9a-f]{40}$/.test(s)))].slice(-50);

for (const sha of shas) {
  const base = git(['merge-base', sha, 'origin/main']);
  if (base === null) fail('origin/main 과 공통 조상 없음');
  const diff = git(['diff', '--name-only', '-z', '--no-renames', base.trim(), sha]);
  if (diff === null) fail('변경 파일 목록 실패');
  const files = list(diff);
  const code = files.filter((f) => !isDoc(f));
  if (code.length === 0) continue;                 // 올릴 코드 없음·문서만
  if (reviewed.includes(sha)) continue;
  // 검수한 커밋 뒤에 문서만 더 바뀐 경우 통과 — origin/main 과 다른 파일 중 검수 뒤 바뀐 것만 본다
  const vsMain = new Set(list(git(['diff', '--name-only', '-z', '--no-renames', 'origin/main', sha]) ?? ''));
  let ok = false;
  for (const r of [...reviewed].reverse()) {
    if (spawnSync('git', ['merge-base', '--is-ancestor', r, sha], { cwd, stdio: 'ignore', timeout: 10000 }).status !== 0) continue;
    const since = git(['diff', '--name-only', '-z', '--no-renames', r, sha]);
    if (since !== null && list(since).filter((f) => vsMain.has(f)).every(isDoc)) ok = true;
    break;
  }
  if (ok) continue;
  block([
    `GPT(Codex) 검수 기록이 없어 push 를 멈췄습니다 (커밋 ${sha.slice(0, 7)}, 코드 파일 ${code.length}개).`,
    '1) /codex:review 실행 (결제·개인정보·권한·삭제 변경이면 /codex:adversarial-review)',
    '2) 지적 반영·커밋 (검수는 최대 2회, 반영 안 한 지적은 대표 보고)',
    '3) node scripts/codex/codex-mark.mjs "검수 요약 한 줄"  → 그다음 push 다시',
    'Codex 한도 초과·로그인 만료로 검수가 안 되면 멈추고 대표에게 보고한다(우회 금지).',
  ]);
}
process.exit(0);
