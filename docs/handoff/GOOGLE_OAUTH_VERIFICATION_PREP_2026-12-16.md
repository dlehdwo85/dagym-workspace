# 구글 '확인되지 않은 앱' 경고 없애기 — 인증 준비물 (2026-12-16, 로컬)

대표 요청(12/16): 구글 캘린더 연결 때 뜨는 "안전하지 않은 페이지로 이동(확인되지 않은 앱)" 경고가 안 뜨게.

## 결론
경고를 없애는 길은 구글 **민감 범위 인증** 하나뿐이다(코드로 숨길 수 없음). 준비물은 대부분 갖춰져 있고, 남은 것은
① 로고 올리기 + 브랜딩 인증 제출, ② 데이터 액세스에 캘린더 범위 추가 + 범위별 사용 이유, ③ 시연 영상(유튜브 일부 공개) 1개, ④ 인증 제출이다.
제출(①·④)은 외부 제출이라 대표 승인 뒤에 한다. 심사는 최대 약 10일, 브랜딩 심사는 별도 2~3 영업일(구글 문서 기준, 보장 아님).

## 지금 상태 (구글 콘솔 workin-login, 2026-12-16 확인)
| 항목 | 상태 |
|---|---|
| 앱 게시 상태 | 프로덕션·외부 (테스트 7일 만료 없음) |
| 브랜딩(앱 이름 '워크인', 홈페이지·개인정보·약관 주소 work-in.dev) | 입력돼 있음, **로고 없음·브랜딩 미인증**("브랜딩이 사용자에게 표시되고 있지 않습니다") |
| 승인된 도메인 | work-in.dev, dagym-workspace.vercel.app |
| work-in.dev 소유 확인(Search Console, 도메인 공급업체 방식) | **완료** |
| 개인정보처리방침 | work-in.dev/privacy 에 캘린더 사용 목적 + Google API 사용자 데이터 정책(Limited Use) 문장 **이미 있음** |
| 민감 범위 | `adwords`(마케팅 광고 성과 읽기, 같은 프로젝트) 1개 등록, 사용 이유 빈칸 |
| 캘린더 범위 | 데이터 액세스 목록에 **아직 없음**(앱은 연결 때 요청하므로 동작은 함) |

같은 구글 프로젝트의 모든 민감 범위가 함께 심사된다 → 캘린더와 구글 광고(adwords)를 한 번에 낸다.

## 범위별 사용 이유 (콘솔에 넣을 영어 문안)
**calendar.events**
> WorkIn is a work and schedule management service. When a user turns on Google Calendar sync in Settings > Google Calendar, WorkIn keeps one Google calendar the user picks and one WorkIn calendar in two-way sync: events created, edited or deleted in either place appear in the other. We need calendar.events to read the events of the chosen calendar and to create, update and delete the events that the user creates in WorkIn. Narrower scopes (calendar.events.readonly) cannot write back, so two-way sync would not be possible. Data is used only for this sync, is never sold or used for advertising, and the user can disconnect at any time.

**calendar.calendarlist.readonly**
> Used only to list the user's calendars so that the user can choose which Google calendar to link to WorkIn. We do not modify the calendar list.

**adwords**
> WorkIn's marketing module lets a company administrator connect the company's own Google Ads account to see campaign performance (impressions, clicks, cost, conversions) next to their other marketing channels inside WorkIn. We need the adwords scope because the Google Ads API has no narrower read-only scope. We only read reports and do not change campaigns or budgets without the administrator's explicit action in WorkIn.

(adwords 문장은 실제 코드 동작 확인 뒤 확정 — 지금 코드는 성과 읽기, `publishLive: false`)

## 시연 영상 대본 (약 3분, 유튜브 '일부 공개')
구글 요구: 동의 화면이 보이는 전체 흐름 + 주소창에 client_id 가 보일 것 + 범위를 실제로 어떻게 쓰는지. 화면 언어는 영어가 권장된다.
1. (0:00) 브라우저 주소창에 https://www.work-in.dev — 워크인 홈과 개인정보처리방침 링크 보여 주기
2. (0:15) 로그인 → 설정 > Google Calendar 연동 → [연결(양방향)] 누름
3. (0:30) 구글 동의 화면: **주소창을 확대해 client_id 가 보이게**, 앱 이름 '워크인'·요청 권한 2개(캘린더 일정 보기·수정, 캘린더 목록 보기) 보여 주고 [계속]
4. (1:00) 워크인으로 돌아와 연결할 구글 캘린더 고르기(목록 = calendarlist.readonly 사용 장면) → 워크인 '내 일정'과 양방향 연결
5. (1:20) 워크인에서 일정 만들기 → 구글 캘린더 새 탭에서 같은 일정이 생긴 것 보여 주기(calendar.events 쓰기)
6. (1:50) 구글 캘린더에서 그 일정 제목 고치기 → 워크인에 반영된 것 보여 주기(읽기) → 지우기
7. (2:20) 마케팅 > 광고 연결 > Google Ads 연결 → 동의 화면(adwords) → 성과 표 화면
8. (2:50) 설정에서 [연결 끊기] 보여 주며 끝
준비물: 대표 계정(또는 시험 계정)·화면 녹화(Windows Win+Shift+R 또는 Xbox Game Bar)·유튜브 '일부 공개' 업로드

## 남은 결정·확인
- 로고: `public/icon-512.png` 을 120×120 으로 줄여 올림. 올리면 브랜딩 심사가 시작된다(제출 = 대표 승인).
- `dagym-workspace.vercel.app` 승인 도메인: 소유 확인이 안 된 도메인이라 심사에서 지적될 수 있다. 그 주소로 로그인하는 사람이 없으면 빼는 것이 낫다(로그인 리디렉션 주소 영향 확인 뒤).
- 확인 못함: 심사관이 영어 화면을 꼭 요구하는지(문서는 '권장'), 실제 심사 기간.
