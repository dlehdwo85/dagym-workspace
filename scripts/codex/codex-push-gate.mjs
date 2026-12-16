#!/usr/bin/env node
// [대표 12/13] git push 전에 GPT(Codex) 검수 기록을 확인하는 Claude Code 훅(PreToolUse, Bash|PowerShell).
// - 검수 기록이 없으면 push 를 막고(종료 코드 2) 클로드에게 할 일을 알려 준다.
// - 통과: 클라우드 세션(Codex 없음) · Codex 미설치 PC · 문서(.md/.txt/docs/)만 바뀐 경우 · 올릴 코드 변경 없음 · SKIP_CODEX_GATE=1(대표 승인 시만)
// - 12/14 GPT 검수 2회 반영: 글·따옴표·주석 속 'git push' 오탐 제거, 명령 자리의 git 만 인식(따옴표·경로 붙은 git.exe 포함),
//   한 명령에 push 둘 이상·--all/--mirror/--tags·':' 는 막음, commit/switch 등과 push 한 줄 금지, cd/pushd/popd/-C 로 실제 폴더 확인,
//   'src:dst' 의 보내는 커밋 직접 확인, git 오류·시간 초과·origin/main 없음은 막음(통과 아님), 한글 파일 이름(-z), 검수 기록은 저장소 공통 폴더.
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, isAbsolute } from 'node:path';
import { homedir } from 'node:os';

const deadline = Date.now() + 24000; // 훅 제한 30초 안에 스스로 끝낸다
const block = (lines) => { process.stderr.write(lines.join('\n')); process.exit(2); };
let data = {};
try { data = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch {}
const raw = String(data?.tool_input?.command ?? '');

// 0) 길이를 그대로 둔 채 바꾼다(지운 글과 원문의 위치가 같아야 뒤에서 원문 값을 읽을 수 있다)
const blank = (t) => t.replace(/[^\n]/g, ' ');
const keepEnds = (t) => t[0] + blank(t.slice(1, -1)) + t[t.length - 1];
// 따옴표·경로가 붙은 git 실행 파일("C:\...\git.exe", 'git', /usr/bin/git)은 맨 git 으로 본다
const norm = raw
  .replace(/(['"])([^'"\n]*[\\/])?(git(?:\.exe|\.cmd)?)\1/gi, (a, q, pre, base) => ' '.repeat(a.length - base.length - 1) + base + ' ')
  .replace(/(^|[\s;&|({])([^\s;&|()'"]*[\\/])(git(?:\.exe|\.cmd)?)(?=\s)/gi, (a, lead, pre, base) => lead + ' '.repeat(pre.length) + base);
const stripped = norm
  .replace(/(<<-?\s*(['"]?)([A-Za-z_][\w-]*)\2[^\n]*\n)([\s\S]*?\n)([ \t]*\3[ \t]*)(?=\n|$)/g, (a, open, q, tag, body, close) => open + blank(body) + blank(close)) // heredoc 본문만
  .replace(/@'[\s\S]*?\n'@/g, blank).replace(/@"[\s\S]*?\n"@/g, blank)                      // PowerShell here-string
  .replace(/'[^'\n]*'/g, keepEnds).replace(/"(?:[^"\\\n]|\\.)*"/g, keepEnds)                // 따옴표 안 글자
  .replace(/(^|\s)#[^\n]*/g, (t, a) => a + blank(t.slice(a.length)));                        // 주석

// 1) 명령 자리에 있는 git 만 (echo git push 같은 인자는 제외)
const LEAD = String.raw`(?:^|[;&|({\n]|\$\()\s*(?:&\s*)?(?:(?:\w+=\S*|sudo|command|env|exec|time|nohup)\s+)*`;
const VAL = String.raw`(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|)]+)`;
const GITOPTS = String.raw`((?:\s+(?:-C\s*${VAL}|-c\s*${VAL}|--(?:git-dir|work-tree|namespace|exec-path|config-env)(?:=|\s+)${VAL}|--[\w-]+(?:=${VAL})?))*)`;
const GIT = LEAD + String.raw`git(?:\.exe|\.cmd)?` + GITOPTS + String.raw`\s+`;
const pushRe = new RegExp(GIT + String.raw`push\b([^;&|\n)}]*)`, 'gid');
const hits = [...stripped.matchAll(pushRe)];
if (hits.length === 0) process.exit(0);
if (process.env.CLAUDE_CODE_REMOTE === 'true' || process.env.SKIP_CODEX_GATE === '1') process.exit(0);
process.on('uncaughtException', (e) => block([`GPT 검수 관문 오류로 push 를 멈췄습니다: ${e?.message ?? e}`])); // 터지면 통과 아님
if (hits.length > 1) block(['GPT 검수 관문: 한 명령에 push 는 하나만. 나눠서 실행하세요.']);
const m = hits[0];

// 2) Codex 가 '없는' PC 만 통과(확인 자체가 실패하면 막는다)
const probe = process.platform === 'win32'
  ? spawnSync('where', ['codex'], { stdio: 'ignore', timeout: 5000 })
  : spawnSync('sh', ['-c', 'command -v codex'], { stdio: 'ignore', timeout: 5000 });
if (probe.error || probe.status === null) block(['GPT 검수 관문: Codex 설치 확인에 실패해 push 를 멈췄습니다. 대표에게 보고.']);
if (probe.status !== 0) process.exit(0);

// 3) 같은 명령에서 커밋·가지 이동 뒤 push 하면 검사한 커밋과 보내는 커밋이 달라짐 → 나눠서 실행
const before = stripped.slice(0, m.index + 1);
const MUT = String.raw`(commit|merge|pull|rebase|cherry-pick|am|revert|reset|switch|checkout|branch|update-ref|stash|tag|restore)\b`;
if (new RegExp(GIT + MUT, 'i').test(before)) {
  block(['GPT 검수 관문: 커밋·가지 이동과 push 를 한 명령에 묶지 마세요. 커밋 → 검수 기록 → push 를 따로 실행하세요.']);
}

// 4) push 가 실행될 폴더: cd·Set-Location·pushd·popd 를 순서대로 반영, 그다음 git -C
const toDir = (p, from) => {
  const w = process.platform === 'win32' ? p.replace(/^\/([a-z])(\/|$)/i, '$1:/') : p;
  return isAbsolute(w) ? w : resolve(from, w);
};
const unq = (t) => t.replace(/^(['"])([\s\S]*)\1$/, '$2');
let cwd = toDir(data.cwd || process.cwd(), process.cwd());
const stack = [];
const DIR = /(?:^|[;&|({\n]|\$\()\s*(cd|chdir|Set-Location|sl|pushd|Push-Location|popd|Pop-Location)\b(?:\s+(?:-(?:Literal)?Path\s+)?("[^"\n]*"|'[^'\n]*'|[^\s;&|)]+))?/gid;
for (const d of stripped.matchAll(DIR)) {
  if (d.index > m.index) break;
  const kw = d[1].toLowerCase();
  const arg = d.indices[2] ? unq(raw.slice(...d.indices[2])) : '';  // 값은 원문에서(따옴표 속 경로 포함)
  if (kw === 'popd' || kw === 'pop-location') { cwd = stack.pop() ?? cwd; continue; }
  if (kw === 'pushd' || kw === 'push-location') stack.push(cwd);
  cwd = arg ? toDir(arg, cwd) : (kw === 'cd' ? homedir() : cwd);
}
const optText = m.indices[1] ? raw.slice(...m.indices[1]) : '';
for (const c of optText.matchAll(new RegExp(String.raw`-C\s*(${VAL})`, 'g'))) cwd = toDir(unq(c[1]), cwd);

const git = (args) => {
  const left = deadline - Date.now();
  if (left < 500) block(['GPT 검수 관문: 확인 시간이 초과돼 push 를 멈췄습니다. 대표에게 보고.']);
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: Math.min(15000, left) });
  return r.status === 0 ? r.stdout : null;
};
const fail = (why) => block([`GPT 검수 관문: 확인을 못 해서 push 를 멈췄습니다 (${why}, 폴더 ${cwd}).`, 'git 상태를 고친 뒤 다시 push 하세요. 우회하지 말고 대표에게 보고.']);
const list = (out) => out.split('\0').filter(Boolean);

// 5) push 인자: 원문에서 따옴표를 살려 읽고 '#' 뒤(주석)는 버린다
const argText = m.indices[2] ? raw.slice(...m.indices[2]) : '';
const toks = [];
for (const t of argText.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
  if (t[3]?.startsWith('#')) break;
  toks.push(t[1] ?? t[2] ?? t[3]);
}
const pos = [];
let del = false;
for (let i = 0; i < toks.length; i++) {
  const t = toks[i];
  if (t === '--') { pos.push(...toks.slice(i + 1)); break; }
  if (t === '-d' || t === '--delete') del = true;
  else if (['--all', '--mirror', '--tags', '--branches'].includes(t)) block([`GPT 검수 관문: ${t} 처럼 여러 가지를 한 번에 보내는 push 는 막습니다. 가지 하나씩 보내세요.`]);
  else if (['-o', '--push-option', '--repo', '--receive-pack', '--exec'].includes(t)) i++;
  else if (!t.startsWith('-')) pos.push(t);
}
if (del) process.exit(0); // 원격 가지 지우기 — 코드 안 올라감
const specs = pos.slice(1);
if (specs.some((s) => s.replace(/^\+/, '') === ':')) block(["GPT 검수 관문: ':'(같은 이름 가지 모두 보내기) push 는 막습니다. 가지 하나씩 보내세요."]);
const srcs = specs.length ? specs.map((s) => s.replace(/^\+/, '').split(':')[0]).filter(Boolean) : ['HEAD'];
if (specs.length && srcs.length === 0) process.exit(0); // ':가지' 원격 지우기

const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
if (common === null) fail('git 저장소 아님');
if (git(['rev-parse', '--verify', '-q', 'origin/main']) === null) fail('origin/main 없음 — git fetch 먼저');
const shas = srcs.map((s) => {
  const sha = git(['rev-parse', '--verify', '-q', `${s}^{commit}`]);
  if (sha === null) fail(`보낼 커밋을 못 찾음: ${s}`);
  return sha.trim();
});

// [대표 12/17 "추천대로" — GPT 한도] PR 가지(claude/*)로 보내는 push 는 통과: 저장소에 Codex PR 판정(codex-gate)이 깔려 있으면
// 합치기 전에 GitHub Codex 가 검수하고 판정이 막으므로, 같은 코드를 이 PC 에서 한 번 더 검수하지 않는다. main 등 배포 가지는 예전처럼 검수 기록 필요
{
  // GPT 자동 검사 반영: ① 보내는 곳을 명령에 직접 적은 경우만(생략하면 push.default·추적 가지 설정에 따라 달라짐 → 예전처럼 검수)
  //   ② origin(GitHub) 의 main 이 'codex-gate' 통과를 합치기 필수 조건으로 걸어 둔 것을 GitHub 에서 확인될 때만(확인 실패 = 예전처럼 검수)
  // 'src:dst' 로 받는 곳을 직접 적은 경우만(':' 없이 가지 이름만 쓰면 remote.<이름>.push 설정이 받는 곳을 바꿀 수 있음)
  const dst = (s) => { const t = s.replace(/^\+/, ''); return t.includes(':') ? t.split(':')[1].replace(/^refs\/heads\//, '') : ''; };
  const dsts = specs.map(dst);
  if (pos[0] === 'origin' && dsts.length && dsts.every((d) => /^claude\/[\w./-]+$/.test(d))) {
    // 실제로 보내는 주소(push 주소, 여러 개면 예외 안 줌)로 저장소를 정함
    const urls = (git(['remote', 'get-url', '--push', '--all', 'origin']) ?? '').trim().split(/\r?\n/).filter(Boolean);
    const url = urls.length === 1 ? urls[0] : '';
    const m2 = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(url);
    const left = deadline - Date.now();
    if (m2 && left > 3000) {
      // 'codex-gate' 를 GitHub Actions(앱 15368 — 저장소의 codex-gate.yml 이 올리는 판정)가 올린 것만 필수로 인정하도록 묶여 있어야 함(같은 이름을 다른 주체가 올려도 통과 안 되게)
      const r = spawnSync('gh', ['api', `repos/${m2[1]}/${m2[2]}/branches/main/protection/required_status_checks`, '--jq', '.checks'], { cwd, encoding: 'utf8', timeout: Math.min(10000, left - 1000), shell: process.platform === 'win32' });
      let req = []; try { req = JSON.parse(r.stdout || '[]'); } catch {}
      if (r.status === 0 && Array.isArray(req) && req.some((c) => c?.context === 'codex-gate' && c?.app_id === 15368)) process.exit(0);
    }
  }
}
const isDoc = (f) => /\.(md|txt)$/i.test(f) || f.startsWith('docs/');
const logPath = join(common.trim(), 'codex-review.log');
const reviewed = [...new Set((existsSync(logPath) ? readFileSync(logPath, 'utf8') : '').split(/\r?\n/).map((l) => l.split(' ')[0]).filter((s) => /^[0-9a-f]{40}$/.test(s)))].slice(-20);

for (const sha of shas) {
  const base = git(['merge-base', sha, 'origin/main']);
  if (base === null) fail('origin/main 과 공통 조상 없음');
  const diff = git(['diff', '--name-only', '-z', '--no-renames', base.trim(), sha]);
  if (diff === null) fail('변경 파일 목록 실패');
  const code = list(diff).filter((f) => !isDoc(f));
  if (code.length === 0) continue;                 // 올릴 코드 없음·문서만
  if (reviewed.includes(sha)) continue;
  // 검수한 커밋 뒤에 문서만 더 바뀐 경우 통과 — origin/main 과 다른 파일 중 검수 뒤 바뀐 것만 본다
  const mainDiff = git(['diff', '--name-only', '-z', '--no-renames', 'origin/main', sha]);
  if (mainDiff === null) fail('origin/main 비교 실패');
  const vsMain = new Set(list(mainDiff));
  let ok = false;
  for (const r of [...reviewed].reverse()) {
    const left = deadline - Date.now();
    if (left < 500) fail('시간 초과');
    const anc = spawnSync('git', ['merge-base', '--is-ancestor', r, sha], { cwd, stdio: 'ignore', timeout: Math.min(10000, left) });
    if (anc.status !== 0) continue;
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
