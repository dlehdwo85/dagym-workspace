#!/usr/bin/env node
// [대표 12/13] git push 전에 GPT(Codex) 검수 기록을 확인하는 Claude Code 훅(PreToolUse).
// - 검수 기록이 없으면 push 를 막고(종료 코드 2) 클로드에게 할 일을 알려 준다.
// - 통과: 클라우드 세션(Codex 없음) · Codex 미설치 PC · 문서(.md/.txt/docs/)만 바뀐 경우 · 올릴 코드 변경 없음 · SKIP_CODEX_GATE=1(대표 승인 시만)
import { execSync, spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

let data = {};
try { data = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch {}
const cmd = String(data?.tool_input?.command ?? '');
if (!/\bgit\b[^\n]*\bpush\b/.test(cmd)) process.exit(0);
if (process.env.CLAUDE_CODE_REMOTE === 'true' || process.env.SKIP_CODEX_GATE === '1') process.exit(0);

const sh = (c) => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
if (spawnSync('codex', ['--version'], { shell: true, stdio: 'ignore' }).status !== 0) process.exit(0);

const gitDir = sh('git rev-parse --absolute-git-dir');
const head = sh('git rev-parse HEAD');
if (!gitDir || !head) process.exit(0);
const base = sh('git merge-base HEAD origin/main');
const files = base ? sh(`git diff --name-only ${base} HEAD`).split(/\r?\n/).filter(Boolean) : [];
const docsOnly = files.every((f) => /\.(md|txt)$/i.test(f) || f.startsWith('docs/'));
if (files.length === 0 || docsOnly) process.exit(0);

const logPath = join(gitDir, 'codex-review.log');
const reviewed = existsSync(logPath) ? readFileSync(logPath, 'utf8').split(/\r?\n/).map((l) => l.split(' ')[0]) : [];
if (reviewed.includes(head)) process.exit(0);
// 검수한 커밋 뒤에 문서(.md/.txt/docs/)만 더 바뀐 경우는 통과 — origin/main 과 다른 파일 중 검수 뒤 바뀐 것만 본다
const isDoc = (f) => /\.(md|txt)$/i.test(f) || f.startsWith('docs/');
const vsMain = new Set(sh('git diff --name-only origin/main HEAD').split(/\r?\n/).filter(Boolean));
for (const sha of [...reviewed].reverse()) {
  if (!/^[0-9a-f]{40}$/.test(sha)) continue;
  if (spawnSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { stdio: 'ignore' }).status !== 0) continue;
  const since = sh(`git diff --name-only ${sha} HEAD`).split(/\r?\n/).filter((f) => f && vsMain.has(f));
  if (since.every(isDoc)) process.exit(0);
  break;
}

process.stderr.write([
  `GPT(Codex) 검수 기록이 없어 push 를 멈췄습니다 (HEAD ${head.slice(0, 7)}, 코드 파일 ${files.length}개).`,
  '1) /codex:review 실행 (결제·개인정보·권한·삭제 변경이면 /codex:adversarial-review)',
  '2) 지적 반영·커밋 (검수는 최대 2회, 반영 안 한 지적은 대표 보고)',
  '3) node scripts/codex/codex-mark.mjs "검수 요약 한 줄"  → 그다음 push 다시',
  'Codex 한도 초과·로그인 만료로 검수가 안 되면 멈추고 대표에게 보고한다(우회 금지).',
].join('\n'));
process.exit(2);
