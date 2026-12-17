/**
 * 대표 12/16 확정 '마케팅 메뉴 17 → 7'(docs/handoff/CHAT_REQUEST_2026-12-16_SALES_MKT_PAGE_CLEANUP.md C절, GPT 안):
 * 홈 / 마케팅 계획 / 콘텐츠 제작 / 승인·요청 / 게시 일정 / 광고·성과 / 마케팅 설정(관리자만).
 * 묶인 화면은 주소를 그대로 두고(북마크·알림 링크가 깨지지 않게) 화면 위 탭으로 서로 오간다 — 왼쪽 메뉴·휴대폰 하단 탭·화면 위 탭이 이 표 하나를 같이 쓴다.
 */
export type MktTab = { href: string; label: string; admin?: boolean };
export type MktGroup = { key: string; label: string; tabs: MktTab[]; admin?: boolean };

export const MKT_GROUPS: MktGroup[] = [
  { key: 'plan', label: '마케팅 계획', tabs: [{ href: '/s/marketing/goals', label: '월 운영 목표' }, { href: '/s/marketing/ops', label: '운영 계획' }] },
  { key: 'make', label: '콘텐츠 제작', tabs: [{ href: '/s/marketing/automation', label: 'AI 콘텐츠 만들기' }, { href: '/s/marketing/automation?tab=studio', label: '제작 요청' }, { href: '/s/marketing/automation?tab=cards', label: '카드뉴스' }, { href: '/s/marketing/references', label: '레퍼런스 보드' }] },
  { key: 'approve', label: '승인·요청', tabs: [{ href: '/s/marketing/approvals', label: '승인할 콘텐츠' }, { href: '/s/marketing/materials', label: '제출할 자료' }] },
  { key: 'calendar', label: '게시 일정', tabs: [{ href: '/s/marketing/calendar', label: '게시 일정' }] },
  { key: 'ads', label: '광고·성과', tabs: [{ href: '/s/marketing/ad-ops', label: '광고 관리' }, { href: '/s/marketing/ads', label: '광고 성과' }, { href: '/s/marketing/sites', label: '사이트별 성과' }, { href: '/s/marketing/calls', label: '전화 문의' }, { href: '/s/marketing/report', label: '월간 보고', admin: true }] },
  { key: 'settings', label: '마케팅 설정', admin: true, tabs: [{ href: '/s/marketing/team', label: 'AI 마케팅팀' }, { href: '/s/marketing/connections', label: '연결 계정' }] },
];

const pathOf = (href: string) => href.split('?')[0];
/** 이 주소가 속한 묶음(마케팅 홈·이전 요청 기록 등 묶음 밖이면 null) */
export function mktGroupOf(path: string): MktGroup | null {
  return MKT_GROUPS.find((g) => g.tabs.some((t) => path === pathOf(t.href) || path.startsWith(`${pathOf(t.href)}/`))) ?? null;
}
/** 보는 사람에게 보이는 탭(관리자 전용 탭은 관리자만) */
/** 관리자 묶음(마케팅 설정)은 관리자에게만 — 직원이 주소로 들어와도 위쪽 탭을 그리지 않음 */
export const mktTabsFor = (g: MktGroup, admin: boolean) => (g.admin && !admin ? [] : g.tabs.filter((t) => admin || !t.admin));
/** 묶음 안 경로들(메뉴 강조·배지 계산용) */
export const mktGroupPaths = (g: MktGroup) => [...new Set(g.tabs.map((t) => pathOf(t.href)))];
