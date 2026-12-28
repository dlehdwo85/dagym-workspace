/**
 * 소개 사이트 화면 그림 목록(대표 12/29 '화면이 그대로 노출되고 잘려 있음' → 다시 찍음).
 * 그림은 tests/e2e/landing-shots.mjs 가 가상 회사(하늘솔루션) 자료로 찍는다 — 2배 해상도 WebP, 알림 띠·안내 카드·떠 있는 단추 없이.
 * w·h 는 파일의 실제 크기(자리 잡기용). 다시 찍어 크기가 바뀌면 이 값도 같이 맞춘다(스크립트가 끝에 크기를 찍어 준다).
 */
export type Shot = { src: string; alt: string; w: number; h: number };

const pc = (name: string, w: number, h: number, alt: string): Shot => ({ src: `/landing/shot-${name}.webp`, alt, w, h });
const part = (name: string, alt: string): Shot => ({ src: `/landing/shot-${name}.webp`, alt, w: 1520, h: 1020 });
const partM = (name: string, alt: string): Shot => ({ src: `/landing/shot-${name}-m.webp`, alt, w: 780, h: 960 });
const phone = (name: string, alt: string): Shot => ({ src: `/landing/phone-${name}.webp`, alt, w: 780, h: 1600 });

export const SHOTS = {
  home: pc('home', 1680, 1192, '워크인 홈 — 오늘 처리할 것과 이번 주 일정·업무'),
  tasks: pc('tasks', 1880, 1242, '워크인 업무 — 담당자별 업무 목록과 마감'),
  calendar: pc('calendar', 1800, 1284, '워크인 캘린더 — 업무 마감과 일정이 한 달력에'),
  sales: pc('sales', 1720, 1238, '워크인 영업 — 거래처별 진행 단계와 다음 연락일'),
  marketing: pc('marketing', 1720, 1238, '워크인 마케팅 승인함 — 게시물 시안을 보고 승인'),
  library: part('library', '자료실 — 폴더별 회사 파일'),
  approvals: part('approvals', '결재 — 휴가·구매 결재 목록'),
  messages: part('messages', '메시지 — 팀 대화방'),
  check: part('check', '점검 — 항목별 양호 기준'),
  libraryM: partM('library', '자료실 — 휴대폰 화면'),
  approvalsM: partM('approvals', '결재 — 휴대폰 화면'),
  messagesM: partM('messages', '메시지 — 휴대폰 화면'),
  checkM: partM('check', '점검 — 휴대폰 화면'),
  phoneHome: phone('home', '휴대폰 앱 홈'),
  phoneTasks: phone('tasks', '휴대폰 앱 업무 목록'),
  phoneCalendar: phone('calendar', '휴대폰 앱 캘린더'),
  phoneMessages: phone('messages', '휴대폰 앱 메시지'),
  phoneApprovals: phone('approvals', '휴대폰 앱 결재'),
  phoneSales: phone('sales', '휴대폰 앱 영업 진행'),
  phoneMarketing: phone('marketing', '휴대폰 앱 마케팅 승인함'),
} satisfies Record<string, Shot>;
