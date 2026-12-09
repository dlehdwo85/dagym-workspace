export type Role = 'owner' | 'admin' | 'dept_lead' | 'site_manager' | 'staff';
export const ROLE_RANK: Record<Role, number> = { owner: 5, admin: 4, dept_lead: 3, site_manager: 2, staff: 1 };
export const ROLE_LABEL: Record<Role, string> = {
  owner: '대표', admin: '본사 관리자', dept_lead: '부서 책임자', site_manager: '현장 관리자', staff: '직원',
};
export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'on_hold' | 'done';
export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: '진행 전', in_progress: '진행 중', review: '검토 요청', on_hold: '보류', done: '완료',
};
export const STATUSES: TaskStatus[] = ['todo', 'in_progress', 'review', 'on_hold', 'done'];
export type Priority = 'low' | 'normal' | 'high' | 'urgent';
export const PRIORITY_LABEL: Record<Priority, string> = { low: '낮음', normal: '보통', high: '높음', urgent: '긴급' };
/** 화면에서 숨기는 브랜드 (WORKIN_V2: BODY LAB 은 DB 값만 보존, 선택지·문구에서 제외) */
export const HIDDEN_BRANDS = ['bodylab'];
export const SERVICE_NAME = '워크인';
export const UNIT_TYPE_LABEL = { hq: '본사', department: '부서', branch: '지점', site: '위탁운영 현장' } as const;
export const EVENT_KIND_LABEL = { normal: '일정', vacation: '연차', half_day: '반차', outside: '외근', business_trip: '출장', task_block: '업무 시간' } as const;
/** V8 6번: 부재(본사 모두에게 보임, 업무 배정 경고) */
export const ABSENCE_KINDS = ['vacation', 'half_day', 'outside', 'business_trip'] as const;

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: string;
  timezone: string;
  sessionId: string;
  /** 앱 심사용 체험 계정: 데모 조직 밖은 하나도 보이지 않고 설정·초대·첨부 등은 막힌다 */
  isDemo?: boolean;
  /** V10 플랫폼 운영자(워크인 운영사): 모든 회사 사용량·요금제 */
  platformAdmin?: boolean;
  /** V15 회사(tenant) — 'default'(다짐·하이링크) · 'demo'(체험) · 't_…'(공개 가입) */
  tenant?: string;
  /** V28-3 지원 모드: 플랫폼 운영자가 고객사 대표 화면을 읽기 전용으로 보는 중 */
  support?: { adminId: string; adminName: string; until: string; tenantName: string };
  /** V15 개인 공간(1인 회사)이면 관리 메뉴를 숨긴다 */
  personal?: boolean;
  /** #192 검수용 시험 회사 1회용 로그인 링크로 들어온 세션 — 내보내기·결제·삭제·로그인 수단 바꾸기는 막힘(access.denyTestLink) */
  testLink?: boolean;
}
/** V15: 이 사용자의 회사. 예전 코드(isDemo)와 호환 */
export const tenantOf = (u: { tenant?: string | null; isDemo?: boolean | null }) => u.tenant ?? (u.isDemo ? 'demo' : 'default');

export const NOTIFICATION_TYPES = {
  task_assigned: '업무 배정',
  mention: '멘션',
  due_soon: '마감 임박',
  overdue: '기한 초과(첫날 1번)',
  review_requested: '검토 요청',
  review_result: '검토 결과',
  event_changed: '일정 변경',
  recurring_created: '반복 업무 생성',
  comment: '업무 댓글·답글',
  task_file: '업무 새 첨부(같은 업무의 다른 담당·같이 받은 업무 — 안 읽은 동안은 1건으로 묶음)',
  sync_error: '동기화 오류',
  event_reminder: '일정 시작 전',
  weekly_report: '주간 보고',
  task_done_for_requester: '요청한 업무 완료·보류',
  task_closed: '내 몫이 남은 업무를 요청자·관리자가 완료 처리(남은 담당자에게)',
  briefing: '아침 브리핑(오늘의 일정·일정)',
  usage_alert: '사용량 한도(저장공간·AI·사용자) 80%·100%',
  chat: '메신저 새 메시지',
  month_close: '월 마감 기록(지난달 완료·이월·지연)',
  mail_status: '메일 발송 실패',
  sms_due: '예약 문자 보낼 시간(휴대폰 문자앱에서 보내기)',
  mail_sent: '내가 보낸 결과(예약 메일 발송·고객 자료 열람) — 기본 푸시 끔',
  account_request: '직원 계정 삭제 요청',
  library_organized: '자료실 자동 정리 결과(올린 파일이 간 폴더)',
  announcement: '공지(새 공지·다시 알림)',
  digest: '영업·마케팅 묶음 알림(담당 아닌 것 1시간마다 1건 · 담당 미지정 하루 1건)',
  server_error: '서버 오류(플랫폼 운영자만)',
  revenue: '매출 자료 숫자 확인·분석 완료(매출 권한자만)',
  lead_ad: '리드 광고 새 신청(5분 안에 연락)·연락 전 재알림(영업)',
  support_deadline: '지원사업 신청 마감 7일·3일 전(관심·신청 준비 중인 공고 담당)',
  bid_update: '입찰 업무 변경(공고 취소·개찰 결과 — 입찰 담당·넘긴 사람)',
  support_weekly: '지원사업 주간 묶음(월요일 아침 — 이번 주 맞는 공고·AI 자동 판단, 관리자·관심/준비 담당)',
  sales_collector_alert: '영업 DB 수집 누락 위험(원천이 24시간 넘게 성공 없음·2회 연속 실패 — 영업 관리자·플랫폼 운영자, 하루 한 번)',
  check_followup: '점검 보완(담당자가 조치를 끝내 확인이 필요할 때 · 보완 확인 결과 · 외부 연락 회신 기한이 지났을 때)',
  sales_research_weekly: '영업 후속조사 주간 묶음(월요일 아침 — 이번 주 조사할 준공·입주 시설, 담당)',
  sales_kw_suggest: '관심 검색어 추천(매달 1일 — 지난 30일 놓친 공고 후보, 관리자)',
  meeting_lobby: '화상회의 대기실(손님·직원이 들어오길 기다림 — 주최자·공동 주최자)',
  meeting_start: '화상회의 시작(내가 참석자인 일정의 회의·내가 있는 대화방의 통화가 시작됐을 때)',
  perf_alert: '속도 기준 초과(핵심 API 1.5초·화면 3초를 연속으로 넘음 — 플랫폼 운영자만) · 주간 속도 요약',
  branch_report: '지점 주간보고(금요일 11시 작성 차례 알림)',
  agreement_expiry: '계약 만료 알림(계약 관리에서 알림 받는 사람으로 정해졌을 때 — 만료·해지 통보 기한 90·60·30·7일 전)',
  signup_request: '새 체험 신청(승인제 가입 — 승인·거절할 새 회사, 플랫폼 운영자만)',
  company_export: '회사 전체 내보내기 준비됨·실패(요청한 대표·관리자 — 7일 동안 내려받기)',
  join_request: '회사 합류 신청(초대 링크·회사 메일 도메인 — 대표·관리자가 승인)',
  datago_expiry: '공공데이터 활용기간 끝나기 90·30·7일 전·끝남 · 호출이 기간 만료·권한 오류로 실패(플랫폼 운영자만)',
} as const;
export type NotificationType = keyof typeof NOTIFICATION_TYPES;
