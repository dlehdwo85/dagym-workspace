# 워크인 ↔ 구글 캘린더 양방향 동기화 — 켜기 계획과 남은 개발 (2026-12-16, 로컬)

대표 요청(12/15): "구글 캘린더에 넣어도 워크인에 기록되게" → 양방향 동기화로 결정.

## 결론
새로 만들 필요가 거의 없다. 양방향 동기화는 이미 코드에 있고 **꺼져 있을 뿐**이다(운영 `/api/health` 의 `config.googleCalendar: false`).
켜는 데 필요한 것은 구글 콘솔 설정 + 운영 환경값 + 대표의 첫 연결이고, 코드 손질은 중복 표시 방지 1건이다.

## 이미 있는 것 (코드 확인, 2026-12-16)
| 요구사항 | 구현 위치 | 상태 |
|---|---|---|
| 사용자별 구글 연결 버튼 | `src/app/(app)/settings/google/page.tsx`, `/api/google/connect·callback` | 있음 (설정 > Google Calendar 연동) |
| 범위 `calendar.events` (+ `calendarlist.readonly`) | `src/lib/google/client.ts` SCOPES.both | 있음, `access_type=offline` |
| 구글 → 워크인 증분 동기화(syncToken, 410 이면 전체 재동기화) | `src/lib/google/sync.ts` pull | 있음 |
| 푸시 알림(events.watch, 7일, 만료 하루 전 갱신) | `ensureWatch`, `/api/google/webhook` | 있음 (APP_URL 이 https 일 때) |
| 보조 주기 동기화 | `syncAllDue` — 스케줄러가 10분마다 | 있음 (요구 15분보다 짧음) |
| 워크인 → 구글 생성·수정·삭제 | push (insert/patch/delete, `sendUpdates=none`) | 있음, 변경 직후 `syncCalendarSoon` 으로 즉시 반영 |
| 구글 일정에 워크인 id 저장 | `extendedProperties.private.workosId` | 있음 |
| 워크인 쪽 구글 id·etag 저장 | `google_event_map` (db/migrations/001, 003) | 있음 |
| 무한 반복·중복 방지 | etag 비교 + 버전 비교 + workosId 재연결 | 있음 |
| 충돌: 늦게 고친 쪽 우선 + 기록 | pull·push 의 conflict 처리, `sync_logs` | 있음 |
| 반복 일정·예외 회차·종일 일정 | pull/push 모두 처리 | 있음 |
| 3회 연속 실패 알림 | `syncLink` | 있음 |
| 시험 | `tests/api/scenarios.test.mjs` + `tests/fake-google.mjs` (가짜 구글 서버) | **구조 시험만** — 실제 구글 연동은 한 번도 확인 안 됨 |

연결 단위는 "구글 캘린더 1개 ↔ 워크인 캘린더 1개"이다. 대표는 구글 '기본' ↔ 워크인 '내 일정(개인 캘린더)'을 고르면 요구사항 1·2와 같다.

## 켜는 순서
1. **구글 클라우드 콘솔** (프로젝트 `workin-login`, 로그인용과 같은 프로젝트) — 설정 변경이라 대표 승인 뒤 로컬이 진행
   - Google Calendar API 사용 설정
   - OAuth 클라이언트(웹)의 승인된 리디렉션 주소에 `https://www.work-in.dev/api/google/callback` 추가
     (로그인용 클라이언트를 같이 쓰거나 캘린더용 클라이언트를 새로 만든다. 코드는 로그인용 `GOOGLE_LOGIN_CLIENT_ID` 와 별개로 `GOOGLE_CLIENT_ID` 를 읽는다)
   - 데이터 액세스(범위)에 `calendar.events`, `calendar.calendarlist.readonly` 추가
   - 대상: 앱이 '테스트' 상태면 대표 구글 계정을 테스트 사용자에 추가
2. **운영 환경값 (Vercel, 워크인 프로젝트)**
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — 비밀값이므로 **대표가 직접 붙여넣기**
   - `FEATURE_GOOGLE_SYNC=1` — 대표 승인 뒤 로컬
   - 재배포 → `/api/health` 의 `googleCalendar: true` 확인
3. **대표 첫 연결**: 설정 > Google Calendar 연동 → [연결] → 구글 동의 화면은 대표가 직접 누름 → 구글 '기본' ↔ '내 일정', 양방향
4. **운영 확인 (로컬)**: 구글에서 만들기·고치기·지우기 → 워크인 반영, 워크인에서 같은 3가지 → 구글 반영, 반복 일정 1건, 충돌 1건, 중복 없음. 확인 결과를 TEST_REPORT 에 '실제 연동 확인'으로 기록

## 구글 정책 (공식 문서 확인 2026-12-16)
- `calendar.events` 는 **민감 범위**(제한 범위 아님). 출처: developers.google.com/identity/protocols/oauth2/scopes
- 외부 앱이 **'테스트' 상태**면 기본 범위 외 권한의 리프레시 토큰이 **7일 뒤 만료** → 매주 다시 연결해야 함. 테스트 사용자만 쓸 수 있음
- **'운영' 상태 + 미인증**이면 연결 때 "확인되지 않은 앱" 경고가 뜨고 사용자 수 상한이 있음
- **민감 범위 인증**: 앱 홈페이지와 같은 도메인의 개인정보처리방침, 승인 도메인 소유 확인, 범위별 사용 이유, 동의·사용 과정 시연 영상. 심사 최대 약 10일(브랜드 심사는 별도 2~3 영업일). 출처: developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
- 푸시 알림 주소는 유효한 인증서의 https 필요 — 운영 주소는 해당. 출처: developers.google.com/workspace/calendar/api/guides/push
- 대표 혼자 쓰는 1단계는 '테스트' 상태로 충분(7일마다 재연결). 외부 고객사가 쓰려면 민감 범위 인증이 필요하다. 상용화 기준(신뢰 저하 단계 최소화)상 경고 화면을 그대로 두고 판매하지 않는다.

## [클라우드 요청] 코드 손질 1건 — ICS 구독과 중복 표시 방지
- 지금 대표 구글 캘린더에는 ICS 구독 캘린더('워크인 · 대표')가 있다. 양방향 동기화를 켜면 '내 일정'이 구글 기본 캘린더에도 생겨 **같은 일정이 두 번 보인다**.
- 요청: `src/app/api/ics/[token]/route.ts` 에서 그 사용자의 `google_calendar_links` 에 연결된 워크인 캘린더(`local_calendar_id`)의 일정은 빼고, 업무 마감·입찰 마감·다른 캘린더 일정만 내보낸다. 동기화 연결이 끊기면 자동으로 다시 포함.
- 화면: 설정의 '캘린더 구독 주소' 칸에 "구글 연동 중인 캘린더의 일정은 구독 주소에서 빠집니다" 한 줄.
- 시험: 연결 있음/없음 두 경우 ICS 응답 비교 API 시험 1개.
- 이 손질이 늦어도 켜기는 가능하다. 그동안은 구글에서 구독 캘린더 표시를 잠시 끄면 된다.

## 확인 못함
- 구글 콘솔의 현재 상태(Calendar API 사용 여부, 앱 게시 상태, 클라이언트 리디렉션 주소)는 운영 브라우저를 다른 대화가 쓰고 있어 아직 못 봤다. 1단계 진행 때 확인한다.
- 운영 Vercel 에 `GOOGLE_CLIENT_ID` 가 이미 있는지 모름(비밀값이라 값은 보지 않음). health 의 `googleCalendar: false` 는 스위치 또는 키가 없다는 뜻.
