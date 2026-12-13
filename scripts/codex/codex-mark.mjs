#!/usr/bin/env node
// [대표 12/13] /codex:review 를 실제로 돌린 뒤에만 실행: 현재 HEAD 를 'GPT 검수 완료'로 기록한다.
// 12/14: 기록은 저장소 공통 폴더(.git)에 — 작업 폴더(worktree)에서 검수해도 본 저장소 관문이 같은 기록을 읽는다.
import { execSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
const sh = (c) => execSync(c, { encoding: 'utf8' }).trim();
const head = sh('git rev-parse HEAD');
const note = process.argv.slice(2).join(' ').replace(/\s+/g, ' ').trim() || '(요약 없음)';
appendFileSync(join(sh('git rev-parse --path-format=absolute --git-common-dir'), 'codex-review.log'), `${head} ${new Date().toISOString()} ${note}\n`);
console.log(`GPT 검수 기록 완료: ${head.slice(0, 7)} — ${note}`);
