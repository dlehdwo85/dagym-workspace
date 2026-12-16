# 구글 '확인되지 않은 앱' 경고 없애기 — 인증 준비물 (2026-12-16, 로컬)

대표 요청(12/16): 구글 캘린더 연결 때 뜨는 "안전하지 않은 페이지로 이동(확인되지 않은 앱)" 경고가 안 뜨게. 대표 12/16 "네, 진행" → 콘솔 입력·로고·대본은 로컬, 녹화와 최종 제출 승인은 대표.

## 결론
경고를 없애는 길은 구글 **민감 범위 인증** 하나뿐이다(코드로 숨길 수 없음).
- 끝난 것(12/16): 범위 등록 + 사용 이유(영어) 저장, 로고 저장, 도메인 소유 확인, 개인정보처리방침 Limited Use 문장.
- 끝난 것(12/16 추가): 구글 콘솔에서 `dagym-workspace.vercel.app` 제거(승인 도메인·로그인 돌아오는 주소). Vercel 넘기기는 하지 않음(아래).
- 남은 것: ① 시연 영상 녹화·유튜브 '일부 공개' → 콘솔 '데모 동영상' 칸 ② 인증 센터에서 브랜딩 + 데이터 액세스 인증 **제출 = 대표 승인 뒤**.
- 심사 기간: 최대 약 10일, 브랜딩은 별도 2~3 영업일(구글 문서, 보장 아님).

## 지금 상태 (구글 콘솔 workin-login, 2026-12-16 확인)
| 항목 | 상태 |
|---|---|
| 앱 게시 상태 | 프로덕션·외부 (테스트 7일 만료 없음) |
| 브랜딩(앱 이름 '워크인', 홈페이지·개인정보·약관 주소 work-in.dev) | 입력돼 있음, 로고 12/16 저장(앱 아이콘 120×120), **브랜딩 미인증**(제출 전이라 사용자에게 안 보임) |
| 승인된 도메인 | work-in.dev 만(소유 확인 완료, Search Console 도메인 공급업체 방식) — vercel.app 은 12/16 제거 |
| 개인정보처리방침 | work-in.dev/privacy 에 캘린더 사용 목적 + Google API 사용자 데이터 정책(Limited Use) 문장 있음 |
| 민감 범위 | `calendar.events`, `calendar.events.readonly`(가져오기 전용 연결), `adwords` — 등록·사용 이유 저장(872자) |
| 민감하지 않은 범위 | `calendar.calendarlist.readonly`, openid·email·profile |
| OAuth 클라이언트 | '워크인 웹 로그인'(로그인·캘린더 공용), '워크인 광고 연결'(구글 광고) — 돌아오는 주소 모두 www·app.work-in.dev |

같은 구글 프로젝트의 모든 민감 범위가 함께 심사된다 → 캘린더와 구글 광고(adwords)를 한 번에 낸다.

## 콘솔에 저장한 사용 이유 (그대로, 872자)
> calendar.events: WorkIn is a work/schedule service. In Settings > Google Calendar a user links one Google calendar (owned, or shared with them as writer) to a WorkIn calendar; events created, edited or deleted on either side are synced to the other. readonly cannot write back and events.owned excludes shared team calendars. calendar.events.readonly: for users who choose import-only.
> adwords: a company admin can connect Google Ads accounts they can access, to see performance (campaign/ad group/keyword/ad names, impressions, clicks, cost, conversions) next to other channels, refreshed periodically with an offline token. WorkIn only makes read-only calls (listAccessibleCustomers, googleAds:search) and never changes campaigns; the API has no narrower scope.
> Data is used only for these features, never sold or used for ad targeting, and users can disconnect anytime.

근거(코드 12/16): 양방향은 구글 캘린더 권한 owner·writer 만 허용(`src/app/api/google/links/route.ts`), 가져오기 전용은 `SCOPES.import`(`src/lib/google/client.ts`). 구글 광고는 `listAccessibleCustomers`·`googleAds:search` 읽기만, 연결 때 볼 수 있는 계정 최대 30개 자동 연결(`src/lib/marketingAds.ts`).

## 시연 영상 대본 (약 4분, 유튜브 '일부 공개')
구글 요구: 동의 화면이 보이는 전체 흐름, **동의 화면 언어 영어**(구글 계정 언어를 녹화 동안 English 로), 주소창의 client_id, 범위를 실제로 쓰는 장면. 클라이언트 2개(로그인·캘린더 / 광고) 모두 보여야 한다.
1. (0:00) 로그인 안 한 상태로 https://www.work-in.dev — 홈(서비스 설명·운영 주체)과 개인정보처리방침 링크
2. (0:20) 로그인 → 설정 > Google Calendar 연동 → [연결(양방향)]
3. (0:35) 구글 동의 화면: **주소창 확대해 client_id 보이게**, 앱 이름·요청 권한(이메일·캘린더 일정 보기·수정·캘린더 목록) → [Continue]
4. (1:05) 워크인으로 돌아와 구글 캘린더 고르기(목록 = calendarlist.readonly) → 워크인 캘린더와 양방향 연결
5. (1:25) 워크인에서 일정 만들기 → 구글 캘린더 새 탭에 생긴 것(calendar.events 쓰기)
6. (1:55) 구글에서 제목 고치기 → 워크인 반영(읽기) → 지우기
7. (2:25) 연결 방식 고르는 곳에서 '가져오기만'(calendar.events.readonly) 선택지가 있음을 보여 줌
8. (2:40) 마케팅 > 광고 연결 > Google Ads 연결 → 동의 화면(주소창 client_id, adwords) → 돌아와 연결된 광고 계정·성과 표
9. (3:30) 광고 연결 해제, 설정에서 캘린더 [연결 끊기] 보여 주며 끝

준비물·주의:
- 시연 전용 계정·데이터 권장: 대표 실계정이면 일정 제목·장소·광고 계정 번호·광고비가 영상에 나온다(유튜브 일부 공개라도 링크를 아는 사람은 봄).
- 광고 시연 조건: 워크인 회사 관리자, 볼 수 있는 Google Ads 계정, 성과 데이터, 개발자 토큰 접근 등급 확인.
- 녹화: Windows Win+Shift+R(캡처 도구) 또는 Xbox Game Bar.
- 심사 메일 받는 주소(사용자 지원 이메일·개발자 연락처) = 대표 메일, 회신 가능해야 함.

## 시연 영상 — 12/17 완성(로컬 원격 제작), 업로드·제출 대기
대표 12/16 "원격으로 해 달라" → 로컬이 대표 크롬에서 직접 진행해 찍고 편집. 파일은 PC 작업 폴더 `Claude-Operations/artifacts/google-verify/workin-google-oauth-demo-v2.mp4`(3분 3초, 1920×1080). 저장소에는 올리지 않음(대표 계정 화면 포함).
- 찍는 법: 크롬 창을 통째로 캡처(Windows PrintWindow)해 **진짜 주소창**을 넣고, 탭 줄·즐겨찾기 줄은 잘라냄. 계정 고르기 화면에는 client_id 가 보이는 주소창 부분을 크게 확대해 덧붙임.
- **처음 동의 화면**: 대표 승인('끊고 다시 찍기') 뒤 구글 계정 > 연결된 앱에서 work-in.dev 의 권한을 모두 지우고(구글 로그인 연결은 유지) 다시 연결함. 캘린더 동의에는 캘린더 권한 2개만, 광고 동의에는 adwords 1개만 나옴.
- 다시 연결 결과: 캘린더 12/17 01:36 auth/connect ok, 01:37 수동 동기화 ok. 구글 광고 계정 2개 01:48 연결·성과 읽기 ok.
- 구성: 제목 → 1부(홈·개인정보처리방침·캘린더 설정 실제 녹화 24초) → 캘린더 OAuth(주소창·경고·로그인·동의·연결됨·캘린더 목록) → 양방향 동기화(만들기·고치기·지우기, 12/16 화면) → 구글 광고 OAuth(주소창·경고·동의·연결됨·성과·캠페인) → 구글 계정 권한 화면 → 연결 끊기 2곳. 다른 매체 행은 흐리게.
- GPT(gpt-6.3-astra) 이미지 검수 2회. 1차 지적(진짜 주소창 없음·재동의 화면·캘린더 동의에 광고 섞임·글자 작음·반쯤 빈 장면)은 모두 고침. 2차 남은 것:
  - [높음] **광고 동의 화면이 한국어**: 광고 연결 중 패스키 인증을 거친 뒤 화면이 한국어로 돌아옴. 영어로 다시 찍으려면 권한을 한 번 더 끊어야 하는데, 이 동작이 자동 모드에서 막힘 → 대표 12/17 **"지금 영상 쓰기"** 로 결정. 심사에서 영어 화면을 다시 요구받으면, 구글 계정 언어를 영어로 바꾼 뒤 광고 부분만 다시 찍는다.
  - 안 고친 것(이유): 동기화 장면은 12/16 화면이라 조금 흐리고 주소창이 없음(다시 찍으려면 실제 일정을 또 만들고 지워야 함). 대표 메일·광고 계정 번호가 보임(개발자 본인 계정이고, 실제 계정이라는 증거). 콜백 주소 일부가 주소창에서 잘림(자막에 전체를 적음).
- 12/17 끝난 것: 유튜브 '일부 공개' 업로드(대표 '복사 허락' 뒤, 대표 채널, 3:03 재생 확인) → 콘솔 데이터 액세스 '데모 동영상' 칸에 저장(새로고침 뒤 값 유지 확인). 영상 주소는 대표 계정 화면이 담겨 있어 공개 저장소에 적지 않음(콘솔·유튜브 스튜디오에서 확인).
- **12/17 제출 완료**(대표 "제출 승인"): 브랜딩 자동 인증·게시 → "브랜딩이 인증되었으며 사용자에게 표시되고 있습니다". 데이터 액세스는 추가 정보(영어)·설문 4개(모두 아니요)를 로컬이 채우고, 마지막 확인 2개와 제출 단추는 대표가 직접 누름 → 인증 센터 "앱의 데이터 액세스를 검토하는 중입니다". 심사 연락은 대표 메일로 옴(최대 약 10일, 보장 아님). 영어 광고 동의 화면을 요구받으면 광고 부분만 다시 찍기.

## 남은 결정·확인
- `dagym-workspace.vercel.app` (대표 12/16 '넘기기' 승인 → 확인 뒤 계획 바꿈): 구글 로그인은 어느 주소에서 시작해도 www.work-in.dev 로 돌아옴(시작 주소 307 + redirect_uri=www 확인)이라 구글 콘솔에서만 뺌. 로그인 화면 정상 열림·캘린더 동기화 정상 확인. Vercel 에서 vercel.app 을 넘기지 않은 이유: 저장소 변수 APP_URL 이 vercel.app 이라 설치된 앱이 그 주소를 열 수 있음 → 넘기면 앱 사용자 모두 한 번 로그아웃(쿠키가 주소별), 외부 서비스 알림(웹후크)이 그 주소로 오면 조용히 끊길 수 있음. 앱 주소를 work-in.dev 로 바꾸는 것은 다음 앱 업데이트 때 따로.
- 개인정보처리방침 보강 후보(클라우드 요청감): 캘린더 연결 해제 뒤 가져온 일정·저장된 권한 처리, 구글 광고에서 읽는 항목(캠페인·광고그룹·키워드·광고 이름, 성과 수치).
- 확인 못함: 실제 심사 기간, 심사관이 광고 시연을 별도 영상으로 요구하는지.
