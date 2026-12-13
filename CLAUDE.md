# CLAUDE.md — COMPANY-WORK-OS (저장소 dlehdwo85/dagym-workspace)

세션 시작 시 **HANDOFF.md → NEXT_ACTION.md → WORK_STATUS.md → TEST_REPORT.md** 순서로 읽고 이어서 작업한다.
세션 종료 전에는 자기 담당 기록을 갱신하고 커밋·푸시한다.

## 클라우드·로컬 동시 수정 방지 (HANDOFF.md 4번)
- `main` = 운영 배포 브랜치(Vercel Production, https://dagym-workspace.vercel.app). **2026-10-13 대표 지시: 작업이 끝나면 바로 `main` 에 푸시한다** (PR·승인 대기 없음). 푸시 전에 `git fetch` → `origin/main` merge → 할 수 있는 시험(typecheck·build·API·E2E)을 돌리고, 문제가 생기면 운영 화면에서 확인한 뒤 후속 커밋으로 바로 고친다.
- 클라우드 세션: `claude/cool-pascal-h2e787` 에서 작업하고 같은 커밋을 `main` 에도 푸시, `src/ db/ tests/ scripts/ public/ .github/workflows/` 와 루트 문서 담당.
- 로컬 Claude Code: `main` 기준으로 작업(필요하면 `local/*`)하고 `main` 에 바로 푸시, `docs/handoff/LOCAL_LOG.md`·`docs/handoff/*`, 필요 시 `mobile/android`·`mobile/ios` 네이티브 설정 담당. 상대 영역은 직접 고치지 말고 LOCAL_LOG 의 "클라우드 요청"에 적는다.
- **클라우드 → 로컬 전달 (2026-10-15 대표 지시)**: 로컬 확인이 필요한 일(배포 확인·대표 작업·실기기 검증 등)이 생기면 묻지 않고 바로 로컬 대화에 전달한다 — `mcp__claude-code-remote__send_message`(session_id = 로컬 세션 id, 예: session_01WaSfdkTFUFyshMEuyNiu3Y). 같은 내용을 `docs/handoff/LOCAL_LOG.md` "클라우드 → 로컬 요청" 칸에도 적고 커밋 제목 앞에 [로컬요청]/[배포확인요청]을 붙인다(전달 실패 대비). SendMessage(bridge:…)는 클라우드에서 거부되므로 쓰지 않는다.
- 강제 푸시·rebase 금지, merge 로 합친다. 비밀값(.env*, google-services.json, keystore, .p8)은 커밋하지 않는다.

## GPT(Codex) 교차 검수 (대표 12/13 — 로컬 세션만)
- 로컬 Claude Code(사무실 PC)에는 Codex 플러그인이 설치돼 있다. **코드를 바꾼 작업은 `main` 에 푸시하기 전에 `/codex:review` 를 1회 돌린다.** 결제·개인정보·권한(`src/lib/access.ts`) 변경이면 `/codex:adversarial-review` 로 돌린다.
- 지적 사항을 고친 뒤 필요하면 1회 더(최대 2회). 남은 지적은 고치지 말고 LOCAL_LOG 에 적고 대표에게 한 줄로 보고한다.
- 문서만 바꾼 커밋, 클라우드 세션(Codex 없음)은 이 단계를 건너뛰고 기록에 '검수 생략(문서만/클라우드)'이라고 적는다.
- **push 관문(12/13 대표 승인)**: `.claude/settings.json` 훅(본체 `scripts/codex/`)이 로컬 `git push` 때 GPT 검수 기록(`.git/codex-review.log`)을 확인하고, 없으면 push 를 막는다. 검수를 실제로 돌린 뒤에만 `node scripts/codex/codex-mark.mjs "검수 요약 한 줄"` 로 기록한다(검수 없이 기록만 남기는 것 금지). 문서만 바뀐 push·클라우드 세션은 통과.
- 리뷰 게이트(`--enable-review-gate`)는 켜지 않는다.

## 프로젝트 원칙
- 사내 **자체** 업무·일정 서비스. Asana·Google Calendar 는 참고 대상. 직원은 우리 계정만으로 모든 핵심 기능을 쓴다.
- Google Calendar 동기화는 선택 기능(기본 꺼짐, FEATURE_GOOGLE_SYNC=1). 핵심 기능이 이에 의존하면 안 된다.
- 구조: Next.js 15 `src/app`, 서버 로직 `src/lib`, 화면 `src/components`, SQL 마이그레이션 `db/migrations`(추가형만), 앱 `mobile/`(Capacitor 8)
- 명령: `npm run typecheck` · `npm run build` · `npm test`(API 통합) · `npm run test:e2e`(Chromium) — Windows 에서는 CI/WSL 로 시험
- 권한 검사는 서버(`src/lib/access.ts`)에서. 다른 조직 데이터는 404 로 숨긴다. 시간대 기본값 Asia/Seoul.
- 앱은 빌드 / 내부 테스트 / 제출 / 심사 통과 / 설치 가능을 구분해 기록한다. 가짜 서버로 통과한 시험을 실제 연동 완료로 보고하지 않는다.
- 비밀값·대표 개인정보는 저장소(공개)에 쓰지 않는다.
