[워크인 마케팅 관리 → 클로드 개발환경 개선] GPT(Codex) 교차 검수 — 12/13~14 실제 시험 결과 정리

## 1. 지금 설치된 것 (dagym-workspace 저장소, main)
- `.claude/settings.json` PreToolUse 훅(Bash|PowerShell) → `scripts/codex/codex-push-gate.mjs`
  - 로컬 `git push` 때 보낼 커밋에 GPT 검수 기록이 없으면 종료 코드 2로 막음
  - 기록: `node scripts/codex/codex-mark.mjs "요약"` → `.git/codex-review.log`(작업 폴더 여러 개가 함께 쓰는 git 공통 폴더)
  - 통과: 클라우드 세션·Codex 미설치·문서만 바뀜·검수된 커밋 위에 문서만 더함
  - 확인 못 하면(git 오류·비교 실패·24초 초과) 막는 쪽
- CLAUDE.md 'GPT(Codex) 교차 검수' 절에 push 관문 한 줄
- 커밋: 설치 5451cd78 → 1차 수정 04eee3cb → 2차 수정 64041e02(검수 기록) → 통과 push 93150665

## 2. 실제로 막히는지
- 막힘 확인(Bash·PowerShell 둘 다). 메시지 원문 첫 줄: "GPT(Codex) 검수 기록이 없어 push 를 멈췄습니다 (HEAD 5451cd7, 코드 파일 5개)." — 이어서 /codex:review → 지적 반영 → codex-mark → push 다시, 한도 초과·로그인 만료면 대표 보고(우회 금지)
- 기록 뒤 push 통과, 문서만 바꾼 push 통과(0bae1556·6cd4ef2e·696ebbff)

## 3. GPT 검수 2회(최대치) — 지적 24건
- 전부 반영 19 · 일부 반영 4 · 반영 안 함 1, 로컬 시험 39가지 명령 39/39
- 1차 11건: 다른 작업 폴더(cd·git -C) 오판, commit&&push 한 줄·src:dst 로 다른 커밋이 나감, git 오류 때 통과, 대문자 GIT, 상대 경로, 글 속 "git push" 오탐, 고장 난 Codex 를 미설치로 통과, 한글 파일 이름·이름 바꾸기, 시간 제한 없음, 파일 수 오표기
- 2차 13건: push 두 번, 따옴표·붙여 쓴 -C/-c, --all/--mirror/--tags/':', switch·checkout 뒤 push, 비교 실패 때 통과, 따옴표·경로 git.exe, echo git push 오탐, -o 값·따옴표 refspec, 24초 마감, --delete, 탐지 오류
- 일부 반영 4: ① 설정 파일 push 규칙(remote.origin.push·push.default=matching) 안 봄 ② ( ) 부분 셸 안 cd 안 따라감 ③ 펼쳐지는 heredoc 본문 속 명령 치환 안 봄 ④ git pre-push 훅으로 바꾸라는 지적 — Claude 훅 설계 유지(사람 손 push 는 안 막으려고), 'onFailure: block' 도 안 씀(스크립트가 없으면 모든 셸이 막힘)
- 반영 안 함 1: 셸 명령마다 node 시작 약 0.2초 — 받아들임
- 2차 수정은 GPT 재검수 안 함(2회 한도)

## 4. Windows 에서 걸린 것 (개발환경 개선 대상)
1. `/codex:review`·`/codex:rescue`(플러그인 동반 실행)가 안 돎 — 안쪽 보호 구역이 `git diff` 를 막음. 대신 `codex exec --skip-git-repo-check --ephemeral -s read-only -C . -o 결과.txt - < 프롬프트.txt` 에 파일 전문을 넣어 실제 검수
2. `codex exec -s workspace-write` 도 Windows 에서 파일 쓰기 실패 → 결과를 답 안에 받아 Claude 가 나눠 저장해야 함
3. 훅 셸은 Git Bash — `$CLAUDE_PROJECT_DIR` 는 됨, `/c/Users/...` 경로는 `C:/` 로 바꿔야 함
4. 첫 판은 heredoc 글 속 "git push" 를 오탐해 파일 쓰기 명령까지 막음(고침)
5. PowerShell `if ($?) { git push … }` 의 `}` 를 가지 이름으로 읽음(고침)
6. **남은 오탐 1건(미수정):** `git push origin HEAD:main 2>&1` 처럼 출력 돌리기를 붙이면 `2>` 를 보낼 커밋 이름으로 읽어 막음. 막는 쪽이라 위험은 없음. 고치려면 인자 끝 글자에 `>`·`<` 추가 + GPT 검수 1회 필요
7. 훅은 새 세션 없이 바로 걸림

## 5. 디자인 검수(참고)
- 같은 날 디자인 A/B(지금 워크인 vs GPT HTML)도 Codex 한도로 만들었음 — 비용 0원, 대표 선택 A 2 : B 1(docs/handoff/ab-2026-12-13/answer.md)
- 디자인 결과물 GPT 검수는 `codex exec -i 그림.png` 로 됨(이미지 직접 보여 주기)

상세 기록: dagym-workspace `docs/handoff/MARKETING_OPS_LOG.md` 「2026-12-13 CHAT_REQUEST_B 결과」
