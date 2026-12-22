# CLAUDE.md — COMPANY-WORK-OS (저장소 dlehdwo85/dagym-workspace)

2026-12-23 새로 정리 — 예전 내용은 이 파일의 git 기록에 있다.

- 세션 시작 시 **HANDOFF.md → NEXT_ACTION.md → WORK_STATUS.md → TEST_REPORT.md** 순서로 읽고 이어서 작업한다.
- 세션 종료 전에는 자기 담당 기록을 갱신하고 커밋·푸시한다.
- 커밋·PR 제목에는 기존 접두어 뒤에 `[W-001]` 같은 업무 번호를 붙일 수 있다. 번호는 대표 PC 로컬 세션만 만든다 — 번호를 지어내지 않는다.

## 브랜치와 올리는 방법
- `main` = 운영 배포 브랜치(Vercel Production, https://dagym-workspace.vercel.app).
- **코드 변경**: `main` 에 바로 푸시하지 않는다. `claude/<주제>` 브랜치 → `main` 대상 PR → `codex-gate` 초록 → 병합(`.claude/rules/codex-pr-gate.md`). 대표 승인을 기다리며 멈추지 않는다(2026-10-13 대표 지시 '작업이 끝나면 바로 반영'은 이 PR 흐름으로 지킨다).
- **문서(.md)만 바뀐 커밋**: `main` 에 바로 푸시해도 된다.
- 올리기 전에 `git fetch` → `origin/main` merge → 할 수 있는 시험(typecheck·build·API·E2E)을 돌린다. 문제가 생기면 운영 화면에서 확인한 뒤 후속 커밋으로 바로 고친다.
- 강제 푸시·rebase 금지, merge 로 합친다. 비밀값(.env*, google-services.json, keystore, .p8)은 커밋하지 않는다.

## 클라우드·로컬 동시 수정 방지 (HANDOFF.md 4번)
- 클라우드 세션: `claude/*` 브랜치에서 작업한다(예전 고정 작업 브랜치는 `claude/cool-pascal-h2e787`). 담당은 `src/ db/ tests/ scripts/ public/ .github/workflows/` 와 루트 문서.
- 로컬 Claude Code: `main` 기준으로 작업한다(필요하면 `local/*`). 코드는 `git push origin <src>:claude/<이름>` 으로 PR 가지에 올린다. 담당은 `docs/handoff/LOCAL_LOG.md`·`docs/handoff/*`, 필요 시 `mobile/android`·`mobile/ios` 네이티브 설정.
- 상대 영역은 직접 고치지 말고 LOCAL_LOG 의 "클라우드 요청"에 적는다.
- **클라우드 → 로컬 전달 (2026-10-15 대표 지시)**: 로컬 확인이 필요한 일(배포 확인·대표 작업·실기기 검증 등)이 생기면 묻지 않고 바로 로컬 대화에 전달한다 — `mcp__claude-code-remote__send_message`(session_id = `<로컬 세션 id>`).
  - 같은 내용을 `docs/handoff/LOCAL_LOG.md` "클라우드 → 로컬 요청" 칸에도 적는다.
  - 커밋 제목 앞에 [로컬요청]/[배포확인요청]을 붙인다(전달 실패 대비).
  - SendMessage(bridge:…)는 클라우드에서 거부되므로 쓰지 않는다.

## GPT(Codex) 교차 검수
- 로컬(대표 PC) 세션은 PC 공통 GPT(Codex) 검수 규칙을, 클라우드 세션은 `.claude/rules/codex-pr-gate.md` 를 따른다.
- 권한 검사 파일은 `src/lib/access.ts` 다. 이 파일·결제·개인정보를 바꾸면 검수에 '공격적으로 허점을 찾아라'를 붙인다.
- 반영하지 않은 지적은 LOCAL_LOG 에 적고 대표에게 한 줄로 보고한다.
- 문서만 바꾼 커밋은 검수를 건너뛰고 기록에 '검수 생략(문서만)'이라고 적는다.
- **이 저장소의 push 관문 (12/13 대표 승인)**: `.claude/settings.json` 훅(본체 `scripts/codex/codex-push-gate.mjs`)이 로컬 `git push` 때 GPT 검수 기록(`.git/codex-review.log`)을 확인하고, 없으면 push 를 막는다.
  - 검수를 실제로 돌린 뒤에만 `node scripts/codex/codex-mark.mjs "검수 요약 한 줄"` 로 기록한다. 검수 없이 기록만 남기는 것은 금지.
  - 통과: 문서만 바뀐 push · 클라우드 세션 · `codex-gate` 판정이 걸린 저장소로 보내는 `claude/*` PR 가지 push.
  - `scripts/codex/` 는 대표 PC 원본(`C:/dev/codex`)과 같게 맞추는 사본이다. 이 저장소에서 따로 고치지 않는다.

## 프로젝트 원칙
- 사내 **자체** 업무·일정 서비스. Asana·Google Calendar 는 참고 대상. 직원은 우리 계정만으로 모든 핵심 기능을 쓴다.
- Google Calendar 동기화는 선택 기능(기본 꺼짐, FEATURE_GOOGLE_SYNC=1). 핵심 기능이 이에 의존하면 안 된다.
- 구조: Next.js 15 `src/app`, 서버 로직 `src/lib`, 화면 `src/components`, SQL 마이그레이션 `db/migrations`(추가형만), 앱 `mobile/`(Capacitor 8)
- 명령: `npm run typecheck` · `npm run build` · `npm test`(API 통합) · `npm run test:e2e`(Chromium) — Windows 에서는 CI/WSL 로 시험
- 권한 검사는 서버(`src/lib/access.ts`)에서. 다른 조직 데이터는 404 로 숨긴다. 시간대 기본값 Asia/Seoul.
- 앱은 빌드 / 내부 테스트 / 제출 / 심사 통과 / 설치 가능을 구분해 기록한다. 가짜 서버로 통과한 시험을 실제 연동 완료로 보고하지 않는다.
- 비밀값·대표 개인정보는 저장소(공개)에 쓰지 않는다.
