# 게시 채널 앱 심사 준비 (2026-12-13, 로컬)

대표 지시(12/13): 채널을 켜고 끌 수 있게 하고, 상업화 때 고객 회사가 직접 연동할 수 있게 준비. 앱 심사 준비 시작 승인.
비밀값(앱 시크릿·클라이언트 시크릿)은 이 문서와 저장소에 쓰지 않는다. 약관 동의·최종 제출·열쇠 값 붙여 넣기는 대표.

## 0. 한눈에

| 매체 | 지금 | 고객 회사가 연결하려면 | 막힌 곳 |
|---|---|---|---|
| 인스타·페이스북 | 우리 3·3 연결, 앱 개발 모드 | 비즈니스 인증 → 앱 심사(고급 액세스) → 라이브 | 대표 개발자 계정 '계정 확인 필요'로 잠김(12/13 확인). 앱은 부사장 계정 소유 |
| 스레드 | 연결 준비 안 됨(앱 값 없음) | 같은 Meta 앱에 스레드 이용 사례 추가 → 심사 | 위와 같음 |
| 유튜브 | 연결 준비 안 됨(앱 값 없음) | 구글 프로젝트에 유튜브 API 켜기 → 클라이언트 → 앱 인증 → 유튜브 API 감사 | API 켜기 = 유튜브 API 약관 동의(대표) |
| 구글 광고(고객 연결) | 클라이언트 있음, 인증 안 됨 | 앱 인증(adwords 범위) | 유튜브와 한 번에 제출 |
| 틱톡 | 게시 코드 없음 | 개발자 계정·앱·콘텐츠 게시 API 감사 | 코드부터(클라우드), 계정 만들기는 대표 |
| 카카오 채널·네이버 플레이스·블로그 | 도우미(사람이 올림) | 심사 없음 — 주소 입력 칸만(클라우드 요청함) | 없음 |

## 1. 구글 (유튜브 + 구글 광고) — 프로젝트 하나로

- 프로젝트: **WorkIn Login (workin-login)**. 이미 '워크인 웹 로그인'·'워크인 광고 연결' 클라이언트가 있다. 새 프로젝트를 만들지 않고 여기에 유튜브를 더해 인증을 한 번에 받는다.
  - 이유: 브랜딩(앱 이름 '워크인', 홈페이지·처리방침·약관 주소)이 이미 채워져 있고, 구글 광고 연결(adwords, 민감 범위)도 어차피 인증이 필요하다.
  - 로그인은 기본 범위만 쓰므로 유튜브 범위를 더해도 로그인 화면에는 영향이 없다.
- 12/13 상태(읽기만)
  - 게시 상태: 프로덕션, 사용자 유형 외부, 미인증 민감 범위 사용자 1/100.
  - 브랜딩: 이름·홈페이지·처리방침·약관 채움, 로고 없음, **브랜딩 미인증**.
  - 데이터 액세스: 기본 3개 + 민감 `adwords`(사용 이유 칸 비어 있음, 데모 영상 없음).
  - 승인된 도메인: `work-in.dev`, `dagym-workspace.vercel.app` → 인증 전에 vercel.app 쪽은 쓰는 클라이언트가 없으면 뺀다(소유 확인 불가).
  - YouTube Data API v3: **꺼짐**(켜면 유튜브 API 약관 동의로 간주 → 대표가 [사용]).
- 순서
  1. (대표) YouTube Data API v3 [사용] — 약관 동의.
  2. (로컬) 데이터 액세스에 `youtube.upload`·`youtube.readonly` 추가, 사용 이유 초안(아래 3절) 입력, 저장.
  3. (대표 화면에서 함께) 클라이언트 만들기 '워크인 유튜브 연결'(웹) — 리디렉션 `https://www.work-in.dev/api/marketing/publish/callback/youtube`. 만들 때 한 번만 보이는 시크릿을 대표가 Vercel `YT_CLIENT_ID`·`YT_CLIENT_SECRET` 에 바로 붙여 넣는다(로컬은 값을 보지 않음).
  4. (클라우드) 처리방침에 구글·유튜브 문단 추가(4절).
  5. (로컬) 대표 계정으로 [연결] → 비공개 시험 업로드 → 데모 영상 녹화(adwords + youtube 클라이언트 모두 나오게).
  6. (대표) 브랜딩 인증 → 데이터 액세스 인증 제출. 구글 안내상 민감 범위 검토는 보통 수 주.
  7. 유튜브 API 감사: 2020-07-28 이후 만든 미감사 프로젝트로 올린 영상은 **비공개로만** 올라간다(유튜브 정책). 공개 게시하려면 'YouTube API Services 감사·할당량 확장' 신청서를 따로 낸다 — 인증 뒤 로컬이 초안, 제출은 대표. (제출 직전 공식 문서로 다시 확인)

## 2. Meta (인스타·페이스북·스레드)

- 12/13 대표 개발자 계정(운영 브라우저)으로 developers.facebook.com 을 열면 **"계정 확인이 필요합니다 — 비정상적인 활동이 감지되었습니다"** 화면으로 막힌다. [계정 확인]은 대표 본인 확인이라 로컬이 누르지 않았다.
- 워크인 Meta 앱은 10/23 부사장 계정으로 운영(웹후크·리드 권한 추가 기록). 대표가 앱 관리자인지 확인 못함.
- 필요한 것(기존 `docs/research/META_APP_REVIEW_PLAN.md` 와 같음)
  1. 대표 개발자 계정 확인 완료 또는 부사장 계정으로 콘솔 접속.
  2. 앱 관리자에 대표 계정 추가(부사장 계정에서).
  3. 비즈니스 인증(하이링크 또는 다짐 사업자) — 고급 액세스 전제.
  4. 스레드 이용 사례 추가(threads_basic, threads_content_publish) → `THREADS_APP_ID`·`THREADS_APP_SECRET`.
  5. 권한별 사용 설명(계획서 4절)·시연 녹화(3절 R1·R5 먼저) → 앱 심사 제출 → 라이브 → Vercel `META_APP_LIVE_MODE=1`.
- 처음 제출 범위 추천: 게시(R1) + 리드(R5) + 광고 읽기(R4)만. 문의함(R2)·광고 만들기(R6)는 기능이 운영에서 확인된 뒤 2차.

## 3. 사용 이유 초안 (구글 데이터 액세스 칸, 영어 — 각 1,000자 이내)

**youtube.upload**
WorkIn is a B2B work-management service with a marketing workspace. A company administrator connects the company's own YouTube channel, and WorkIn uploads short videos that the company's staff created and explicitly approved inside WorkIn. Each upload happens only when a staff member presses "Publish" (or schedules an approved item). WorkIn never uploads to a channel the customer did not connect, and the connection can be removed at any time from Marketing › Connections, which deletes the stored token.

**youtube.readonly**
Used only to show which channel is connected (channel title and ID) and to confirm that an uploaded video exists and to record its link in the publishing history. WorkIn does not read subscribers, comments, watch history or any other channel data.

**adwords**
A company administrator connects the company's own Google Ads account so WorkIn can show campaign performance (impressions, clicks, cost, conversions) in the marketing report and keep a monthly spend cap. Any change (new campaign, budget, enabling) is created paused and applied only after a person approves it in WorkIn. WorkIn does not access accounts the customer did not connect.

## 4. 처리방침에 더할 것 (클라우드 요청)

- `/privacy` 에 'Google·YouTube 사용자 데이터' 문단: 받는 데이터(채널 이름·ID, 업로드한 영상 주소, 광고 성과), 목적, 보관·삭제(연결 끊기 시 토큰 삭제), Google API 서비스 사용자 데이터 정책(Limited Use) 준수 문장, YouTube 서비스 약관·Google 개인정보처리방침 링크.
- 12/13 확인: `/privacy` 에 '유튜브/YouTube' 낱말 없음.

## 5. 틱톡

- 게시 코드가 없다. 고객 연동 화면에 '준비 중'으로 두고, 유튜브·Meta 이후 클라우드가 코드를 만든 뒤 개발자 계정(대표)·앱 감사.
