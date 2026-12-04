/**
 * V36 3 관리 화면 ↔ 메뉴 권한 한 곳에서 — 사이드바 "관리" 묶음·관리 화면 입구 확인·권한 없을 때 안내가 모두 이 표를 쓴다.
 * 새 관리 화면을 만들면 여기에 한 줄(주소·이름·메뉴 키)만 넣으면 사이드바·접근 확인에 같이 들어가고,
 * 메뉴 키가 menuPerms.MENUS 에 있어야 하므로 대표의 메뉴 권한 표에도 자동으로 나온다(시험이 둘의 짝을 확인).
 * (서버·화면 양쪽에서 쓰므로 서버 전용 모듈을 가져오지 않는다)
 */
/** #429 parent = 경로(이전 화면이 없을 때 돌아갈 곳), selfBack = 화면이 직접 '← 이전 화면'·경로를 그린다(결재 설정 탭) */
/** gate = 화면 입구·사이드바에서 menu 대신 볼 권한 키(메뉴 권한 표에는 없는 계산값) — 'ops_platform' = 기본 회사 전용 서버 운영 화면(범용화 S-02) */
/** sideGate = 사이드바 줄만 따로 볼 권한 키(없으면 gate·menu) — 감사 기록: 기본 회사는 [운영 상태] 안에서 들어가고(사이드바 그대로), 다른 회사는 운영 상태 화면이 없어 사이드바에 줄을 둔다(407차) */
export type AdminPage = { href: string; label: string; menu: string; gate?: string; sideGate?: string; sidebar?: boolean; parent?: { label: string; href: string }; selfBack?: boolean };
const APPROVALS = { label: '결재', href: '/approvals' };
export const ADMIN_PAGES: AdminPage[] = [
  { href: '/reports', label: '주간 보고', menu: 'team_reports', sidebar: true },
  { href: '/revenue', label: '매출', menu: 'revenue', sidebar: true },
  { href: '/admin/users', label: '사용자 관리', menu: 'admin_users', sidebar: true },
  { href: '/contracts', label: '전자계약', menu: 'admin_users', sidebar: true }, // 2차(글로싸인 레퍼런스): 올린 계약서에 칸 놓아 보내기·상태 바구니
  { href: '/agreements', label: '계약 관리', menu: 'agreements', sidebar: true }, // 계약 관리 1단계: 맺은 계약 보관·만료 알림(전자계약 = 서명 받는 도구와 따로)
  { href: '/admin/ops', label: '운영 상태', menu: 'ops', gate: 'ops_platform', sidebar: true },
  { href: '/admin/org', label: '조직 구성', menu: 'ops' },
  { href: '/admin/audit', label: '감사 기록', menu: 'ops', gate: 'audit_company', sideGate: 'audit_sidebar', sidebar: true },
  { href: '/admin/holidays', label: '공휴일', menu: 'ops' },
  { href: '/admin/approvals', label: '결재선', menu: 'ops', parent: APPROVALS, selfBack: true },
  { href: '/admin/company', label: '회사 정보·디자인', menu: 'company', sidebar: true },
  { href: '/admin/mail', label: '메일 계정·명함', menu: 'mail_settings', sidebar: true },
  { href: '/admin/usage', label: '사용량·요금제', menu: 'usage', sidebar: true },
  { href: '/admin/ai-logs', label: 'AI 사용 내역', menu: 'ai_logs', sidebar: true },
  { href: '/admin/attendance', label: '근태(출퇴근)', menu: 'attendance_admin', sidebar: true }, // V30 ③
  { href: '/admin/approval-forms', label: '결재 양식', menu: 'ops', parent: APPROVALS, selfBack: true }, // V30 ④
  { href: '/admin/approval-settings', label: '결재 설정', menu: 'ops', sidebar: true, parent: APPROVALS, selfBack: true }, // #429 결재선·양식·팀별 배정 한 화면
];
/** 주소에 해당하는 관리 화면(가장 긴 앞부분 일치) */
export function adminPageFor(path: string): AdminPage | null {
  let best: AdminPage | null = null;
  for (const p of ADMIN_PAGES) if ((path === p.href || path.startsWith(p.href + '/')) && (!best || p.href.length > best.href.length)) best = p;
  return best;
}
export const ADMIN_MENU_KEYS = [...new Set(ADMIN_PAGES.map((p) => p.menu))];
/**
 * #185(대표 12/04 메뉴 대/소분류): 관리 메뉴 소분류 — 사이드바 '관리'와 휴대폰 더보기가 같은 이름·순서를 쓴다.
 * 사이드바에 나오는 관리 화면(sidebar: true)은 모두 여기 한 묶음에 들어 있어야 한다(시험이 확인). 빠진 화면은 화면에서 맨 끝 묶음으로 보낸다.
 */
export const ADMIN_GROUPS: { key: string; label: string; hrefs: string[] }[] = [
  { key: 'people', label: '사람·조직', hrefs: ['/admin/users', '/admin/attendance', '/admin/approval-settings'] },
  { key: 'money', label: '계약·매출', hrefs: ['/contracts', '/agreements', '/revenue', '/reports'] },
  { key: 'company', label: '회사 설정', hrefs: ['/admin/company', '/admin/mail', '/admin/usage', '/admin/ai-logs', '/admin/ops', '/admin/audit'] },
];
/** 관리 메뉴 줄을 소분류로 나눈다(줄이 없는 묶음은 빼고, 어느 묶음에도 없는 줄은 맨 끝 묶음에) */
export function groupAdmin<T extends { href: string }>(items: T[]): { key: string; label: string; items: T[] }[] {
  const out = ADMIN_GROUPS.map((g) => ({ key: g.key, label: g.label, items: g.hrefs.map((h) => items.find((n) => n.href === h)).filter((n): n is T => !!n) }));
  const used = new Set(out.flatMap((g) => g.items.map((n) => n.href)));
  out[out.length - 1].items.push(...items.filter((n) => !used.has(n.href)));
  return out.filter((g) => g.items.length > 0);
}
