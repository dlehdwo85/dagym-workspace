import { z } from 'zod';
import { db, type Sql } from './db';
import { badRequest, forbidden, notFound } from './errors';
import { audit } from './log';
import { tenantOf, type Role, type SessionUser } from './types';

/**
 * V13 2번 메뉴 권한: 메뉴 × 등급 스위치 + 사람별 예외 (대표만 바꿈). 서버가 모든 API 에서 403/404 로 강제한다.
 * 단계: none < view < edit (AI 비서는 none/use)
 */
export const MENUS = {
  // V14 7번: 관리 메뉴 전체 — 조회 / 조회·편집 (편집이면 조회 포함) × 등급 + 사람별 예외. 꺼지면 사이드바에서 숨기고 서버도 404/403
  team_reports: { label: '주간 보고(모아보기)', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  revenue: { label: '매출', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'none', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  admin_users: { label: '사용자 관리', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // 대표 12/17 '인사에 접근 가능한 권한을 부여하는 체계': 근로계약·전자계약(입사 서류)·인사 전용 계약·자료실 '인사' 폴더·전자계약 완료본.
  //   보기 = 열람 / 쓰기 = 전자계약 보내기·근로 계약 등록·인사 전용 켜고 끄기. 마이그레이션 332 가 기존 '사용자 관리' 설정을 복사해 시작(바뀐 사람 0)
  hr: { label: '인사(근로계약·전자계약·인사 폴더)', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  ops: { label: '조직·공휴일·결재선 설정', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // V36 3: 회사 정보·디자인을 운영 상태에서 분리(운영 상태는 기본 회사 전용이라 다른 회사는 못 들어가던 문제)
  company: { label: '회사 정보·디자인', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  usage: { label: '사용량·요금제', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // V13 4번: 자료실 3단계 — 보기 / 올리기 / 삭제 (폴더별 권한은 library_folder_perms, 상속)
  // #221(대표 12/05 '쓰기·관리 말고 올리기·삭제로 · 직원도 올릴 수는 있어야 함'): 올리기(edit) = 파일 올리기만 — 지우기·옮기기·폴더 만들기·이름 바꾸기·새 문서는 안 됨.
  //   삭제(delete) = 올리기 + 파일·빈 폴더 지우기. 저장 값(edit·delete)은 그대로 두고 이름만 바꿈
  library: { label: '자료실', levels: ['none', 'view', 'edit', 'delete'], defaults: { owner: 'delete', admin: 'delete', dept_lead: 'edit', site_manager: 'edit', staff: 'edit' } },
  // #221: 자료 정리 = 폴더 만들기·이름 바꾸기·옮기기(폴더·파일)·새 문서·자료 정보 고치기·AI 정리 확인 — 기본 대표·본사 관리자만(대표 '관리자급 이상, 그 권한은 별도로')
  library_manage: { label: '자료 정리(폴더 만들기·옮기기·이름 바꾸기·새 문서)', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // V14 15번 보안 등급: 내부 자료(기본 전 직원) · 기밀 자료(기본 대표만, 편집 = 등급 내리기·확인·열람 기록)
  library_internal: { label: '내부 자료 보기', levels: ['none', 'view'], defaults: { owner: 'view', admin: 'view', dept_lead: 'view', site_manager: 'view', staff: 'view' } },
  confidential: { label: '기밀 자료 열람', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'view', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  assistant: { label: 'AI 비서', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'use', site_manager: 'use', staff: 'use' } },
  // V14 6번: 회사 AI 사용 내역(누가·언제·무슨 질문·비용) 조회 / 편집(삭제·보관 기간·한도) — 기본 대표만
  ai_logs: { label: 'AI 사용 내역', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'none', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // V14 8번 팀 업무: 자기 팀(팀원은 이 단계, 팀장은 조회 이상이면 편집까지) / 다른 팀 업무
  team_tasks: { label: '우리 팀 업무', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'view', site_manager: 'view', staff: 'view' } },
  team_tasks_all: { label: '팀 업무 보기(다른 팀 전체)', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // V14 1번 담당자 재배정: 아무 업무나 / 요청자는 자기가 요청한 업무만 / 담당자 본인의 넘기기(요청자 승인)
  reassign: { label: '담당자 바꾸기(모든 업무)', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  reassign_requester: { label: '내가 요청한 업무의 담당자 바꾸기', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'use', site_manager: 'use', staff: 'use' } },
  reassign_handoff: { label: '맡은 업무를 다른 사람에게 넘기기(요청자 승인)', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'none', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // V21 메일·문자 보내기: 실제 발송([보내기])은 기본 대표만, 사용자 관리에서 사람별로 켬. 메일 계정·명함 설정은 대표·본사 관리자
  send_external: { label: '외부 발송(메일·문자 보내기)', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'none', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // V30 ③ 근태 관리(출퇴근표·현장·설정) — 조회 / 편집
  attendance_admin: { label: '출퇴근 관리(출퇴근표·현장)', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'view', site_manager: 'view', staff: 'none' } },
  // V30 ② 공지 쓰기(읽기는 대상 모두)
  notices: { label: '공지 쓰기', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'use', site_manager: 'use', staff: 'none' } },
  mail_settings: { label: '메일 계정·명함 설정', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // 점검(대표 11/19 개발 시작 · docs/check-feature-design.md 3-4): 가이드 편집 / 점검하기·보완 확인 / 리포트. 직원은 '직원 공유' 표시된 양호 기준만 따로 봄
  check_guide: { label: '점검 가이드', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'view', site_manager: 'view', staff: 'none' } },
  check_run: { label: '점검하기·보완 확인', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'use', site_manager: 'use', staff: 'none' } },
  check_report: { label: '점검 리포트', levels: ['none', 'view'], defaults: { owner: 'view', admin: 'view', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // 계약 관리 1단계(대표 11/19 · docs/contract-docs-design.md): 맺은 계약 보관·만료일 관리. 조회 = 목록·계약서 파일 열기 / 편집 = 등록·갱신·종료·파일 올리기. 금액·계약서가 보이므로 기본은 대표·본사 관리자만
  agreements: { label: '계약 관리(계약서 보관·만료 알림)', levels: ['none', 'view', 'edit'], defaults: { owner: 'edit', admin: 'edit', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  // #1135(대표 11/23): 메모·주요 메모 — 메뉴는 기본 모두 사용, 무엇을 보는지는 메모마다 정한 사람만(대표·관리자도 자동 열람 없음)
  memos: { label: '메모(주요 메모 포함)', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'use', site_manager: 'use', staff: 'use' } },
  // #216 2단계(데스크톱 12/05 질문 3 · 대표 '추천대로') 영업·마케팅 세부 줄 — 공간(영업·마케팅)을 쓰는 사람 중 누가 이 일을 하는지. 기본값 = 지금 동작(바뀐 사람 0)
  mkt_approve: { label: '마케팅: 게시물 승인·수정 요청', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  mkt_ads: { label: '마케팅: 광고 집행(세팅안 승인·켜기·끄기·예산)', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'none', site_manager: 'none', staff: 'none' } },
  sales_handoff: { label: '영업: 입찰·영업 넘기기', levels: ['none', 'use'], defaults: { owner: 'use', admin: 'use', dept_lead: 'use', site_manager: 'use', staff: 'use' } },
} as const;
export type MenuKey = keyof typeof MENUS;
/** #216 2단계(데스크톱 12/05): 단계 이름 = 안 보임 / 보기 / 쓰기 (켜고 끄는 메뉴는 켬·끔) · #221 자료실은 보기 / 올리기 / 삭제 */
export const LEVEL_LABEL: Record<string, string> = { none: '안 보임', view: '보기', edit: '쓰기', use: '켬', delete: '삭제' };
/** #221 자료실(메뉴·폴더 권한) 단계 이름 — 화면·안내 문구가 모두 이것을 씀 */
export const LIB_LEVEL_LABEL: Record<string, string> = { none: '안 보임', view: '보기', edit: '올리기', delete: '삭제' };
/** 메뉴별 단계 이름 (자료실은 보기/올리기/삭제, 켜고 끄는 메뉴는 켬/끔) */
export const levelLabel = (menu: string, lv: string) => {
  const lvls = (MENUS as Record<string, { levels: readonly string[] }>)[menu]?.levels;
  if (lvls && !lvls.includes('view')) return lv === 'none' ? '끔' : '켬'; // 켜고 끄는 메뉴(재배정·외부 발송·AI 비서·세부 줄 등)
  if (menu === 'library') return LIB_LEVEL_LABEL[lv] ?? lv;
  return LEVEL_LABEL[lv] ?? lv;
};
/** 권한 묶음 화면의 메뉴 묶음(관리 · 업무 · 영업·마케팅 세부) — 표 순서 */
// 대표 12/17 "권한 종류가 많이 나뉘어 있음 — 최대한 합치고 알아보기 쉽게": 30개 권한을 8개 묶음으로(묶음 key 는 시험·저장값과 맞춰 유지)
export const MENU_GROUPS: { key: string; label: string; hint: string; menus: MenuKey[] }[] = [
  { key: 'people', label: '사람·인사', hint: '직원 계정과 권한, 근로계약·입사 서류, 출퇴근', menus: ['admin_users', 'hr', 'attendance_admin'] },
  { key: 'work', label: '업무', hint: '팀 업무 보기, 담당자 바꾸기, 공지·메모', menus: ['team_tasks', 'team_tasks_all', 'reassign', 'reassign_requester', 'reassign_handoff', 'notices', 'memos'] },
  // #221(대표 12/05 '자료실 줄을 펼쳐야 기밀 권한이 보임'): 자료실·자료 정리·내부·기밀 열람을 한 묶음으로 — 펼치지 않아도 보임
  { key: 'library', label: '자료실', hint: '파일 보기·올리기·지우기, 자료 정리, 내부·기밀 자료', menus: ['library', 'library_manage', 'library_internal', 'confidential'] },
  { key: 'contracts', label: '계약·보고', hint: '계약 관리, 주간 보고 모아보기, 매출, AI 사용 내역', menus: ['agreements', 'team_reports', 'revenue', 'ai_logs'] },
  { key: 'comm', label: '메일·AI', hint: '회사 밖으로 메일·문자 보내기, 메일 계정, AI 비서', menus: ['send_external', 'mail_settings', 'assistant'] },
  { key: 'check', label: '점검', hint: '점검 가이드, 점검하기, 점검 리포트', menus: ['check_guide', 'check_run', 'check_report'] },
  { key: 'admin', label: '회사 설정', hint: '회사 정보·디자인, 사용량·요금제, 조직·공휴일·결재선', menus: ['company', 'usage', 'ops'] },
  { key: 'salesmkt', label: '영업·마케팅 세부', hint: '입찰 넘기기, 게시물 승인, 광고 집행', menus: ['sales_handoff', 'mkt_approve', 'mkt_ads'] },
];
export const RANK: Record<string, number> = { none: 0, view: 1, use: 1, edit: 2, delete: 3 };
const topLevel = (menu: MenuKey) => MENUS[menu].levels[MENUS[menu].levels.length - 1] as string;
 /** 개인 공간(1인)에서는 관리·회사 메뉴를 숨긴다 */
const PERSONAL_OFF = new Set<string>(['team_reports', 'revenue', 'admin_users', 'hr', 'ops', 'ai_logs', 'team_tasks', 'team_tasks_all', 'reassign_requester', 'reassign_handoff']);
const ROLES: Role[] = ['owner', 'admin', 'dept_lead', 'site_manager', 'staff'];

/** 회사 기능·체험·개인 공간 때문에 꺼진 메뉴인지(권한 표와 상관없이) — menuLevels 가 묶음 계산을 건너뛸 때 */
function gatedOff(u: SessionUser, menu: MenuKey) {
  return menu === 'revenue' || menu.startsWith('check_') || (!!u.personal && PERSONAL_OFF.has(menu));
}
export async function menuLevel(u: SessionUser, menu: MenuKey, sql: Sql = db()): Promise<string> {
  if (u.isDemo && menu === 'revenue') return 'none';
  // 범용화 S-02(대표 11/13 승인): 예전엔 'ops' 도 여기서 막아 다른 회사는 대표조차 조직 구성·공휴일·결재선·결재 양식·결재 설정을 열 수 없었다(대표 예외보다 먼저 막힘).
  // 이제 다른 회사의 'ops' = 자기 회사 설정(조직·공휴일·결재선). 서버 운영 화면(운영 상태·감사 기록)은 platformOpsLevel 로 따로 기본 회사 전용.
  if (menu === 'revenue' && !(await (await import('./features')).featureOn(tenantOf(u), 'revenue', sql))) return 'none'; // 현장 매출 = 회사별 기능(기본 회사만 켬, 운영자가 회사별로 켬)
  if (menu.startsWith('check_') && !(await (await import('./features')).featureOn(tenantOf(u), 'check', sql))) return 'none'; // #1181 회사별 기능 켜기: 점검을 끈 회사는 대표도 메뉴·API 모두 없음
  if (u.personal && PERSONAL_OFF.has(menu)) return 'none'; // 개인 공간: 관리 메뉴 숨김
  if (u.role === 'owner' && !u.isDemo) return topLevel(menu); // 대표 본인 권한은 끌 수 없다(잠김 방지)
  return resolveLevel(menu, await permCtx(u, sql)).level;
}

/**
 * #216 2단계 권한 계산 재료(한 번에 읽음): 개인 지정 · 역할 기본(회사 설정) · 속한 부서·팀(보관 안 한 것)의 권한 묶음.
 * 묶음 없는 팀 = 역할 기본. 대표·관리자는 묶음을 타지 않는다(teams 를 비움).
 */
export type PermCtx = { role: Role; lock: boolean; personal: Record<string, string>; roleSet: Record<string, string>; teams: { teamId: string; team: string; bundleId: string | null; bundle: string | null; levels: Record<string, string> | null }[] };
export async function permCtx(u: { id: string; role: Role; tenant?: string | null; isDemo?: boolean | null }, sql: Sql = db()): Promise<PermCtx> {
  const t = tenantOf(u);
  const [r] = await sql<{ personal: Record<string, string>; role_set: Record<string, string>; teams: PermCtx['teams'] }[]>`select
    (select coalesce(jsonb_object_agg(p.menu, p.level), '{}') from menu_user_perms p where p.user_id = ${u.id}) as personal,
    (select coalesce(jsonb_object_agg(rp.menu, rp.level), '{}') from menu_role_perms_t rp where rp.tenant = ${t} and rp.role = ${u.role}) as role_set,
    (select coalesce(jsonb_agg(jsonb_build_object('teamId', tb.id, 'team', tb.name, 'bundleId', b.id, 'bundle', b.name, 'levels', b.levels) order by tb.name), '[]')
       from team_members tm join teams tb on tb.id = tm.team_id and not tb.archived and tb.tenant = ${t}
       left join perm_bundles b on b.id = tb.bundle_id and not b.archived where tm.user_id = ${u.id}) as teams`;
  return { role: u.role, lock: u.role === 'owner' && !u.isDemo, personal: r?.personal ?? {}, roleSet: r?.role_set ?? {}, teams: u.role === 'owner' || u.role === 'admin' ? [] : (r?.teams ?? []) };
}
export type LevelSource = 'owner' | 'personal' | 'bundle' | 'role';
/** 메뉴 하나의 단계와 출처: 개인 지정 > 속한 팀 묶음 중 높은 쪽(묶음 없는 팀은 역할 기본) > 역할 기본 */
export function resolveLevel(menu: MenuKey, c: PermCtx): { level: string; source: LevelSource; via: { team: string; bundle: string }[]; roleLevel: string } {
  const lvls = MENUS[menu].levels as readonly string[];
  const roleLevel = (lvls.includes(c.roleSet[menu]) ? c.roleSet[menu] : null) ?? (MENUS[menu].defaults as Record<string, string>)[c.role] ?? 'none';
  if (c.lock) return { level: topLevel(menu), source: 'owner', via: [], roleLevel: topLevel(menu) }; // 대표 본인은 끌 수 없다(잠김 방지)
  const p = c.personal[menu];
  if (p && lvls.includes(p)) return { level: p, source: 'personal', via: [], roleLevel };
  if (!c.teams.length || !c.teams.some((x) => x.levels)) return { level: roleLevel, source: 'role', via: [], roleLevel };
  const cand = c.teams.map((x) => { const v = x.levels?.[menu]; return v && lvls.includes(v) ? { level: v, team: x.team, bundle: x.bundle! } : { level: roleLevel, team: x.team, bundle: null as string | null }; });
  const best = Math.max(...cand.map((x) => RANK[x.level] ?? 0));
  const top = cand.filter((x) => (RANK[x.level] ?? 0) === best);
  const level = top[0].level;
  // 같은 높이에 역할 기본(묶음 없는 팀·묶음에 없는 메뉴)이 있으면 '역할 기본', 아니면 그 묶음들
  return top.some((x) => !x.bundle) ? { level, source: 'role', via: [], roleLevel } : { level, source: 'bundle', via: top.map((x) => ({ team: x.team, bundle: x.bundle! })), roleLevel };
}
/**
 * #221(대표 12/05 '기밀 열람 가능/불가가 한눈에'): 여러 사람의 한 메뉴 단계를 한 번에 — 사람 목록용(사람마다 permCtx 를 따로 읽지 않게).
 * 계산은 resolveLevel 과 같음(개인 지정 > 속한 팀 묶음 중 높은 쪽 > 역할 기본, 대표는 늘 전부)
 */
export async function menuLevelOfMany(sql: Sql, people: { id: string; role: Role; tenant: string; is_demo?: boolean | null }[], menu: MenuKey): Promise<Record<string, string>> {
  if (!people.length) return {};
  const ids = people.map((p) => p.id); const tenants = [...new Set(people.map((p) => p.tenant))];
  const [personal, roles, teams] = await Promise.all([
    sql<{ user_id: string; level: string }[]>`select user_id, level from menu_user_perms where menu = ${menu} and user_id = any(${ids}::uuid[])`,
    sql<{ tenant: string; role: string; level: string }[]>`select tenant, role, level from menu_role_perms_t where menu = ${menu} and tenant = any(${tenants}::text[])`,
    sql<{ user_id: string; team_id: string; team: string; bundle_id: string | null; bundle: string | null; levels: Record<string, string> | null }[]>`select tm.user_id, tb.id as team_id, tb.name as team, b.id as bundle_id, b.name as bundle, b.levels
      from team_members tm join users x on x.id = tm.user_id join teams tb on tb.id = tm.team_id and not tb.archived and tb.tenant = x.tenant
      left join perm_bundles b on b.id = tb.bundle_id and not b.archived where tm.user_id = any(${ids}::uuid[])`,
  ]);
  const out: Record<string, string> = {};
  for (const p of people) {
    const lock = p.role === 'owner' && !p.is_demo;
    const mine = personal.find((x) => x.user_id === p.id);
    const ctx: PermCtx = { role: p.role, lock, personal: mine ? { [menu]: mine.level } : {}, roleSet: Object.fromEntries(roles.filter((r) => r.tenant === p.tenant && r.role === p.role).map((r) => [menu, r.level])),
      teams: p.role === 'owner' || p.role === 'admin' ? [] : teams.filter((t) => t.user_id === p.id).map((t) => ({ teamId: t.team_id, team: t.team, bundleId: t.bundle_id, bundle: t.bundle, levels: t.levels })) };
    out[p.id] = resolveLevel(menu, ctx).level;
  }
  return out;
}
export async function menuLevels(u: SessionUser) {
  const out: Record<string, string> = {};
  const ctx = u.role === 'owner' && !u.isDemo ? null : await permCtx(u);
  for (const m of Object.keys(MENUS) as MenuKey[]) out[m] = ctx && !gatedOff(u, m) ? resolveLevel(m, ctx).level : await menuLevel(u, m);
  out[PLATFORM_OPS] = tenantOf(u) === 'default' ? out.ops : 'none'; // 화면 입구·사이드바용 계산값(메뉴 권한 표에는 없음)
  out[AUDIT_COMPANY] = auditHidden(u) ? 'none' : out.ops; // 407차: 감사 기록 화면 입구 — 자기 회사 기록만 보는 화면
  out[AUDIT_SIDEBAR] = auditHidden(u) || tenantOf(u) === 'default' ? 'none' : out.ops; // 사이드바 줄: 기본 회사는 예전처럼 [운영 상태] 안에서 들어감(사이드바 그대로)
  return out;
}
/** 서버 운영 화면(운영 상태·감사 기록 — 모든 회사 기록이 섞여 있음)의 권한 키: 기본 회사의 '운영 상태' 권한, 다른 회사는 항상 없음 */
export const PLATFORM_OPS = 'ops_platform';
export async function platformOpsLevel(u: SessionUser, sql: Sql = db()) { return tenantOf(u) === 'default' ? menuLevel(u, 'ops', sql) : 'none'; }
/** 서버 운영 API 입구: 다른 회사는 있는 줄도 모르게 404, 기본 회사는 예전과 같은 '운영 상태' 권한 확인 */
export async function requirePlatformOps(u: SessionUser, need: 'view' | 'edit' = 'view', sql: Sql = db()) {
  if (tenantOf(u) !== 'default') throw notFound();
  return requireMenu(u, 'ops', need, sql);
}
/**
 * 407차 범용화(대표 11/14 '가안'): 감사 기록 화면은 회사마다 자기 회사 기록만 본다(audit_logs.tenant = 내 회사).
 * 권한은 예전과 같은 '운영 상태' 메뉴 권한. 심사용 체험 조직은 공용 계정이라 접속 주소가 서로 보이지 않게 예전처럼 화면이 없다.
 */
export const AUDIT_COMPANY = 'audit_company';
export const AUDIT_SIDEBAR = 'audit_sidebar';
// #1157(대표 11/24 '감사 기록은 고객이 볼 이유가 없다'): 고객 회사에는 감사 기록 화면·메뉴가 없음(기록은 계속 쌓이고, 플랫폼 운영자가 회사 상세에서 봄 · 큰 고객이 보안 감사로 요청하면 운영자가 내보내 줌).
// 우리 회사(default)는 예전처럼 [운영 상태] 안에서 들어감(다짐 설정 불변 원칙)
const auditHidden = (u: SessionUser) => !!u.isDemo || tenantOf(u) !== 'default';
export async function requireCompanyAudit(u: SessionUser, sql: Sql = db()) {
  if (auditHidden(u)) throw notFound();
  return requireMenu(u, 'ops', 'view', sql);
}
/** 여러 메뉴 중 하나라도 need 이상이면 통과 (예: 조직 목록은 사용자 관리·운영 상태 어느 쪽이든 조회) */
export async function requireAnyMenu(u: SessionUser, menus: MenuKey[], need: 'view' | 'edit' = 'view', sql: Sql = db()) {
  for (const m of menus) if (RANK[await menuLevel(u, m, sql)] >= RANK[need]) return;
  return requireMenu(u, menus[0], need, sql);
}
/** #216 2단계 세부 줄(켜고 끄는 메뉴)이 켜져 있는지 — 마케팅 승인·광고 집행·입찰 넘기기 */
export async function canUse(u: SessionUser, menu: MenuKey, sql: Sql = db()) { return (RANK[await menuLevel(u, menu, sql)] ?? 0) >= 1; }
/** 세부 줄이 꺼진 사람: 화면(공간)은 그대로 쓰되 그 일만 403 */
export async function requireUse(u: SessionUser, menu: MenuKey, sql: Sql = db()) {
  if (await canUse(u, menu, sql)) return;
  throw forbidden(`'${MENUS[menu].label}' 권한이 없습니다. ${await (await import('./termsServer')).ownerWord(u)}에게 요청하세요`);
}
/** need 보다 낮으면: 메뉴 자체가 안 보이는 사람은 404(있는 줄도 모르게), 보기만 되는 사람의 쓰기는 403 */
export async function requireMenu(u: SessionUser, menu: MenuKey, need: 'view' | 'edit' | 'use' | 'delete' = 'view', sql: Sql = db()) {
  const lv = await menuLevel(u, menu, sql);
  if (RANK[lv] >= RANK[need]) return lv;
  if (lv === 'none') throw notFound();
  throw forbidden(`${MENUS[menu].label} ${levelLabel(menu, need)} 권한이 없습니다. ${await (await import('./termsServer')).ownerWord(u)}에게 요청하세요`); // 범용화 2단계: 대표 이름은 회사별
}

// ---------------- 대표 전용 설정 ----------------
const requireOwner = (u: SessionUser) => { if (u.role !== 'owner' || u.isDemo) throw forbidden('대표만 메뉴 권한을 바꿀 수 있습니다'); };
export async function menuMatrix(u: SessionUser) {
  requireOwner(u);
  const sql = db();
  const [roles, users] = await Promise.all([
    sql<{ menu: string; role: string; level: string }[]>`select menu, role, level from menu_role_perms_t where tenant = ${tenantOf(u)}`,
    sql`select p.menu, p.user_id, p.level, u.name from menu_user_perms p join users u on u.id = p.user_id where u.tenant = ${tenantOf(u)} order by u.name`,
  ]);
  const matrix: Record<string, Record<string, string>> = {};
  for (const [m, def] of Object.entries(MENUS)) {
    matrix[m] = {};
    for (const r of ROLES) matrix[m][r] = r === 'owner' ? topLevel(m as MenuKey) : roles.find((x) => x.menu === m && x.role === r)?.level ?? (def.defaults as Record<string, string>)[r];
  }
  // 대표 10/20 4): 사람별 '지정 팀'(team_view_grants) — 다른 팀 전체가 꺼진 사람에게 특정 팀만 조회
  const grants = await sql<{ user_id: string; name: string; team_id: string; team_name: string }[]>`select g.user_id, u.name, g.team_id, t.name as team_name from team_view_grants g
    join users u on u.id = g.user_id join teams t on t.id = g.team_id where u.tenant = ${tenantOf(u)} and not t.archived order by u.name, t.name`;
  // #216 2단계: 권한 묶음 · 추천 틀 · 메뉴 묶음 · 부서·팀(묶음·사람 수)
  const [bundles, teams] = await Promise.all([
    sql<{ id: string; name: string; levels: Record<string, string>; template: string | null; updated_at: string }[]>`select id, name, levels, template, updated_at from perm_bundles where tenant = ${tenantOf(u)} and not archived order by created_at`,
    sql<{ id: string; name: string; path: string; bundle_id: string | null; members: number }[]>`with recursive tr as (
        select t.id, t.name::text as path from teams t where t.tenant = ${tenantOf(u)} and not t.archived and t.parent_id is null
        union all select c.id, tr.path || ' › ' || c.name from teams c join tr on c.parent_id = tr.id where not c.archived)
      select t.id, t.name, tr.path, t.bundle_id, (select count(*)::int from team_members m join users x on x.id = m.user_id and x.status = 'active' where m.team_id = t.id) as members
      from teams t join tr on tr.id = t.id order by tr.path`,
  ]);
  const roleSet = Object.fromEntries(ROLES.map((r) => [r, Object.fromEntries(Object.keys(MENUS).map((m) => [m, matrix[m][r]]))]));
  const off = await offMenus(tenantOf(u), sql);
  return { off, menus: Object.entries(MENUS).filter(([k]) => !off.includes(k as MenuKey)).map(([k, v]) => ({ key: k, label: v.label, levels: v.levels.map((l) => ({ value: l, label: levelLabel(k, l) })), defaults: v.defaults as Record<string, string> })),
    roles: ROLES, matrix, overrides: users, teamGrants: grants,
    groups: MENU_GROUPS.map((g) => ({ ...g, menus: g.menus.filter((m) => !off.includes(m)) })).filter((g) => g.menus.length), bundles, teams, templates: BUNDLE_TEMPLATES.map((x) => ({ key: x.key, name: x.name, role: x.role, hint: x.hint, levels: templateLevels(x, roleSet[x.role]) })) };
}
export const teamGrantInput = z.object({ userId: z.string().uuid(), teamIds: z.array(z.string().uuid()).max(100) });
/** 대표 10/20 4): 사람별 지정 팀 저장(목록 통째로 바꿈 — 빈 목록 = 지우기). 격리 팀원에게 줘도 자기 팀만 보임(access.ts) */
export async function setTeamGrants(u: SessionUser, i: z.infer<typeof teamGrantInput>, ip: string | null) {
  requireOwner(u);
  const sql = db();
  const [t] = await sql<{ role: string }[]>`select role from users where id = ${i.userId} and tenant = ${tenantOf(u)}`;
  if (!t) throw notFound();
  const ok = await sql<{ id: string }[]>`select id from teams where id = any(${i.teamIds}::uuid[]) and tenant = ${tenantOf(u)} and not archived`;
  if (ok.length !== new Set(i.teamIds).size) throw forbidden('없는 팀이 있습니다');
  await sql`delete from team_view_grants where user_id = ${i.userId} and not (team_id = any(${i.teamIds}::uuid[]))`;
  for (const id of ok) await sql`insert into team_view_grants (user_id, team_id, updated_by) values (${i.userId}, ${id.id}, ${u.id}) on conflict (user_id, team_id) do update set updated_by = excluded.updated_by, updated_at = now()`;
  await audit(sql, u.id, 'menu_perm.team_grants', 'user', i.userId, { teamIds: i.teamIds }, ip);
  return { ok: true };
}
export const menuPermInput = z.object({
  menu: z.enum(Object.keys(MENUS) as [MenuKey, ...MenuKey[]]),
  role: z.enum(['owner', 'admin', 'dept_lead', 'site_manager', 'staff']).optional(),
  userId: z.string().uuid().optional(),
  level: z.string().nullable(),
  /** #221: 역할 기본을 바꾸기 전에 '바뀌는 사람(전 → 후)'만 계산(바꾸지 않음) */
  dryRun: z.boolean().optional(),
});
export async function setMenuPerm(u: SessionUser, i: z.infer<typeof menuPermInput>, ip: string | null) {
  requireOwner(u);
  const sql = db();
  const levels = MENUS[i.menu].levels as readonly string[];
  if (i.level !== null && !levels.includes(i.level)) throw forbidden('없는 단계입니다');
  if (!!i.role === !!i.userId) throw forbidden('등급 또는 사람 중 하나를 고르세요');
  if (i.role) {
    if (i.role === 'owner') throw forbidden('대표 본인 권한은 끌 수 없습니다(잠김 방지)');
    // #221: 그 역할을 쓰는 사람 중 단계가 실제로 바뀌는 사람(개인 지정·묶음이 있으면 안 바뀜) — 미리 보기와 적용 결과에 같이
    const ids = (await sql<{ id: string }[]>`select id from users where tenant = ${tenantOf(u)} and role = ${i.role} and status in ('active', 'invited') and deleted_at is null`).map((r) => r.id);
    const changed = diffPeople(await peopleCtx(sql, tenantOf(u), ids), (c) => {
      const roleSet = { ...c.roleSet }; if (i.level === null) delete roleSet[i.menu]; else roleSet[i.menu] = i.level;
      return { ...c, roleSet };
    }).map((p) => ({ ...p, diffs: p.diffs.filter((d) => d.menu === i.menu) })).filter((p) => p.diffs.length);
    if (i.dryRun) return { ok: true, dryRun: true, changed };
    if (i.level === null) await sql`delete from menu_role_perms_t where tenant = ${tenantOf(u)} and menu = ${i.menu} and role = ${i.role}`;
    else await sql`insert into menu_role_perms_t (tenant, menu, role, level, updated_by) values (${tenantOf(u)}, ${i.menu}, ${i.role}, ${i.level}, ${u.id})
      on conflict (tenant, menu, role) do update set level = excluded.level, updated_by = excluded.updated_by, updated_at = now()`;
    await audit(sql, u.id, 'menu_perm.set', null, null, { menu: i.menu, role: i.role, level: i.level, changed: changed.length }, ip);
    return { ok: true, changed };
  } else {
    if (i.dryRun) throw badRequest('미리 보기는 역할 기본에만 씁니다');
    const [t] = await sql<{ role: string }[]>`select role from users where id = ${i.userId!} and tenant = ${tenantOf(u)}`;
    if (!t) throw notFound();
    if (t.role === 'owner') throw forbidden('대표 본인 권한은 끌 수 없습니다(잠김 방지)');
    if (i.level === null) await sql`delete from menu_user_perms where menu = ${i.menu} and user_id = ${i.userId!}`;
    else await sql`insert into menu_user_perms (menu, user_id, level, updated_by) values (${i.menu}, ${i.userId!}, ${i.level}, ${u.id})
      on conflict (menu, user_id) do update set level = excluded.level, updated_by = excluded.updated_by, updated_at = now()`;
  }
  await audit(sql, u.id, 'menu_perm.set', i.userId ? 'user' : null, i.userId ?? null, { menu: i.menu, role: i.role ?? null, level: i.level }, ip);
  return { ok: true };
}

// ---------------- #216 2단계 권한 묶음 (대표만) ----------------
/** 추천 틀 5개 — 지금 회사의 역할 기본(권한 표의 그 역할 칸)에서 시작해 조금만 바꾼다. 만든 뒤 칸마다 고칠 수 있다 */
export const BUNDLE_TEMPLATES = [
  { key: 'staff', name: '일반 직원', role: 'staff', hint: '역할 기본과 같게 시작' },
  { key: 'lead', name: '팀장', role: 'dept_lead', hint: '역할 기본 + 자기 팀 업무 쓰기', extra: { team_tasks: 'edit' } },
  { key: 'site', name: '현장 관리', role: 'site_manager', hint: '역할 기본(근태 보기·점검하기 등)' },
  { key: 'salesmkt', name: '영업·마케팅 담당', role: 'staff', hint: '역할 기본 + 외부 메일·문자 보내기', extra: { send_external: 'use' } },
  { key: 'viewer', name: '보기만', role: 'staff', hint: '보이는 메뉴는 보기만 — 쓰기·보내기·넘기기 없음', viewOnly: true },
] as const satisfies readonly { key: string; name: string; role: Role; hint: string; extra?: Record<string, string>; viewOnly?: boolean }[];
type Template = (typeof BUNDLE_TEMPLATES)[number];
const KEEP_USE = new Set(['assistant', 'memos']); // '보기만'에서도 켜 두는 것(AI 비서·내 메모)
function templateLevels(t: Template, base: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(MENUS)) {
    const lv = v.levels as readonly string[]; const b = base[k] ?? (v.defaults as Record<string, string>)[t.role];
    out[k] = 'viewOnly' in t && t.viewOnly ? (b === 'none' ? 'none' : lv.includes('view') ? 'view' : KEEP_USE.has(k) ? b : 'none') : b;
  }
  if ('extra' in t && t.extra) for (const [k, v] of Object.entries(t.extra)) out[k] = v;
  return out;
}
async function roleSetOf(sql: Sql, tenant: string, role: Role) {
  const rows = await sql<{ menu: string; level: string }[]>`select menu, level from menu_role_perms_t where tenant = ${tenant} and role = ${role}`;
  return Object.fromEntries(rows.map((r) => [r.menu, r.level]));
}
function cleanLevels(x: Record<string, string>) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(x)) {
    const m = (MENUS as Record<string, { levels: readonly string[]; label: string }>)[k];
    if (!m) throw badRequest('없는 메뉴가 있습니다');
    if (!m.levels.includes(v)) throw badRequest(`${m.label}: 없는 단계입니다`);
    out[k] = v;
  }
  return out;
}

/** 바뀌는 사람(전 → 후) — 대상 사람들의 계산 재료를 한 번에 읽고, 바꾼 뒤 재료로 다시 계산해 다른 메뉴만 */
type Diff = { userId: string; name: string; diffs: { menu: string; label: string; from: string; to: string; fromLabel: string; toLabel: string }[] };
async function peopleCtx(sql: Sql, tenant: string, userIds: string[]) {
  if (!userIds.length) return [];
  const users = await sql<{ id: string; name: string; role: Role }[]>`select id, name, role from users where id = any(${userIds}::uuid[]) and tenant = ${tenant} and status <> 'left' and deleted_at is null order by name`;
  return Promise.all(users.map(async (x) => ({ id: x.id, name: x.name, ctx: await permCtx({ id: x.id, role: x.role, tenant }, sql) })));
}
function diffPeople(people: { id: string; name: string; ctx: PermCtx }[], change: (c: PermCtx) => PermCtx): Diff[] {
  const out: Diff[] = [];
  for (const p of people) {
    const after = change(p.ctx);
    const diffs = (Object.keys(MENUS) as MenuKey[]).map((m) => ({ menu: m, label: MENUS[m].label, from: resolveLevel(m, p.ctx).level, to: resolveLevel(m, after).level })).filter((d) => d.from !== d.to);
    if (diffs.length) out.push({ userId: p.id, name: p.name, diffs: diffs.map((d) => ({ ...d, fromLabel: levelLabel(d.menu, d.from), toLabel: levelLabel(d.menu, d.to) })) });
  }
  return out;
}
const withTeams = (c: PermCtx, f: (t: PermCtx['teams'][number]) => PermCtx['teams'][number]): PermCtx => ({ ...c, teams: c.teams.map(f) });
async function membersOf(sql: Sql, teamIds: string[]) {
  if (!teamIds.length) return [];
  return (await sql<{ user_id: string }[]>`select distinct m.user_id from team_members m join users x on x.id = m.user_id and x.status = 'active' where m.team_id = any(${teamIds}::uuid[])`).map((r) => r.user_id);
}

export const bundleInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), name: z.string().trim().min(1).max(40).optional(), template: z.enum(BUNDLE_TEMPLATES.map((t) => t.key) as [Template['key'], ...Template['key'][]]).optional(), copyOf: z.string().uuid().optional() }),
  z.object({ action: z.literal('save'), id: z.string().uuid(), name: z.string().trim().min(1).max(40).optional(), levels: z.record(z.string(), z.string()).optional(), dryRun: z.boolean().optional() }),
  z.object({ action: z.literal('archive'), id: z.string().uuid(), dryRun: z.boolean().optional() }),
  z.object({ action: z.literal('attach'), teamId: z.string().uuid(), bundleId: z.string().uuid().nullable(), dryRun: z.boolean().optional() }),
]);
/** 권한 묶음 만들기·고치기·보관·부서·팀에 붙이기 — dryRun 이면 바꾸지 않고 '바뀌는 사람(전 → 후)'만 */
export async function bundleAction(u: SessionUser, i: z.infer<typeof bundleInput>, ip: string | null) {
  requireOwner(u);
  const sql = db(); const t = tenantOf(u);
  const bundleOf = async (id: string) => {
    const [b] = await sql<{ id: string; name: string; levels: Record<string, string> }[]>`select id, name, levels from perm_bundles where id = ${id} and tenant = ${t} and not archived`;
    if (!b) throw notFound('권한 묶음을 찾을 수 없습니다');
    return b;
  };
  const freeName = async (want: string) => {
    const taken = new Set((await sql<{ name: string }[]>`select name from perm_bundles where tenant = ${t} and not archived`).map((r) => r.name));
    if (!taken.has(want)) return want;
    for (let n = 2; n < 100; n++) if (!taken.has(`${want} ${n}`)) return `${want} ${n}`;
    throw badRequest('같은 이름의 묶음이 너무 많습니다');
  };
  const dupName = (e: any) => { if (e?.code === '23505') throw badRequest('같은 이름의 권한 묶음이 있습니다 — 다른 이름을 적어 주세요'); throw e; };

  if (i.action === 'create') {
    let levels: Record<string, string>; let name: string; let template: string | null = null;
    if (i.copyOf) { const b = await bundleOf(i.copyOf); levels = b.levels; name = i.name ?? `${b.name} 사본`; }
    else if (i.template) { const tp = BUNDLE_TEMPLATES.find((x) => x.key === i.template)!; levels = templateLevels(tp, await roleSetOf(sql, t, tp.role)); name = i.name ?? tp.name; template = tp.key; }
    else { levels = templateLevels(BUNDLE_TEMPLATES[0], await roleSetOf(sql, t, 'staff')); name = i.name ?? '새 권한 묶음'; }
    const [b] = await sql<{ id: string; name: string }[]>`insert into perm_bundles (tenant, name, levels, template, created_by, updated_by)
      values (${t}, ${await freeName(name)}, ${sql.json(levels as never)}, ${template}, ${u.id}, ${u.id}) returning id, name`.catch(dupName);
    await audit(sql, u.id, 'perm_bundle.create', 'perm_bundle', b.id, { name: b.name, template }, ip);
    return { ok: true, id: b.id, name: b.name };
  }
  if (i.action === 'save') {
    const b = await bundleOf(i.id);
    const levels = i.levels ? cleanLevels(i.levels) : b.levels;
    const teamIds = (await sql<{ id: string }[]>`select id from teams where bundle_id = ${b.id} and tenant = ${t} and not archived`).map((r) => r.id);
    const changed = i.levels ? diffPeople(await peopleCtx(sql, t, await membersOf(sql, teamIds)), (c) => withTeams(c, (x) => (x.bundleId === b.id ? { ...x, levels } : x))) : [];
    if (i.dryRun) return { ok: true, dryRun: true, changed, teams: teamIds.length };
    await sql`update perm_bundles set name = ${i.name ?? b.name}, levels = ${sql.json(levels as never)}, updated_by = ${u.id}, updated_at = now() where id = ${b.id}`.catch(dupName);
    await audit(sql, u.id, 'perm_bundle.save', 'perm_bundle', b.id, { name: i.name ?? b.name, levels: i.levels ? levels : undefined, changed: changed.length }, ip);
    return { ok: true, changed };
  }
  if (i.action === 'archive') {
    const b = await bundleOf(i.id);
    const teamIds = (await sql<{ id: string }[]>`select id from teams where bundle_id = ${b.id} and tenant = ${t}`).map((r) => r.id);
    const changed = diffPeople(await peopleCtx(sql, t, await membersOf(sql, teamIds)), (c) => withTeams(c, (x) => (x.bundleId === b.id ? { ...x, bundleId: null, bundle: null, levels: null } : x)));
    if (i.dryRun) return { ok: true, dryRun: true, changed, teams: teamIds.length };
    await sql.begin(async (tx) => {
      await tx`update teams set bundle_id = null where bundle_id = ${b.id}`;
      await tx`update perm_bundles set archived = true, updated_by = ${u.id}, updated_at = now() where id = ${b.id}`;
    });
    await audit(sql, u.id, 'perm_bundle.archive', 'perm_bundle', b.id, { name: b.name, teams: teamIds.length, changed: changed.length }, ip);
    return { ok: true, changed };
  }
  // attach: 부서·팀에 묶음 붙이기(null = 떼기 → 역할 기본)
  const [team] = await sql<{ id: string; name: string; bundle_id: string | null }[]>`select id, name, bundle_id from teams where id = ${i.teamId} and tenant = ${t} and not archived`;
  if (!team) throw notFound('부서·팀을 찾을 수 없습니다');
  const nb = i.bundleId ? await bundleOf(i.bundleId) : null;
  const changed = diffPeople(await peopleCtx(sql, t, await membersOf(sql, [team.id])),
    (c) => withTeams(c, (x) => (x.teamId === team.id ? { ...x, bundleId: nb?.id ?? null, bundle: nb?.name ?? null, levels: nb?.levels ?? null } : x)));
  if (i.dryRun) return { ok: true, dryRun: true, changed, team: team.name, bundle: nb?.name ?? null };
  await sql`update teams set bundle_id = ${nb?.id ?? null} where id = ${team.id}`;
  await audit(sql, u.id, 'perm_bundle.attach', 'team', team.id, { team: team.name, from: team.bundle_id, to: nb?.id ?? null, bundle: nb?.name ?? null, changed: changed.length }, ip);
  return { ok: true, changed, team: team.name, bundle: nb?.name ?? null };
}

/** 사람 설정 ⑤: 메뉴마다 지금 단계 · 어디서 받았는지(역할 기본 / ○○팀 묶음 / 개인 지정) · 개인 지정 값 */
/** 회사 기능을 꺼서 아무도 못 쓰는 권한(매출·점검) — 권한 화면에서 숨김 */
async function offMenus(tenant: string, sql: Sql) {
  const f = await import('./features');
  const [rev, chk] = await Promise.all([f.featureOn(tenant, 'revenue', sql), f.featureOn(tenant, 'check', sql)]);
  return (Object.keys(MENUS) as MenuKey[]).filter((m) => (m === 'revenue' && !rev) || (m.startsWith('check_') && !chk));
}
/**
 * 대표 12/17 "권한을 알아보기 쉽게 이름과 매칭": 사람마다 지금 받는 권한(개인 지정 > 부서·팀 묶음 > 역할 기본, 대표는 전부)을 한 표로.
 * 묶음(MENU_GROUPS)별로 화면이 요약하고, 줄을 누르면 사람 설정 ⑤에서 고침
 */
export async function menuPeople(u: SessionUser) {
  requireOwner(u);
  const sql = db(); const t = tenantOf(u);
  const ids = (await sql<{ id: string }[]>`select id from users where tenant = ${t} and status = 'active' and deleted_at is null and not coalesce(is_demo, false)`).map((r) => r.id);
  const off = await offMenus(t, sql);
  const people = await peopleCtx(sql, t, ids);
  const roles = new Map((await sql<{ id: string; role: Role }[]>`select id, role from users where id = any(${ids}::uuid[])`).map((r) => [r.id, r.role]));
  return {
    off, groups: MENU_GROUPS.map((g) => ({ ...g, menus: g.menus.filter((m) => !off.includes(m)) })).filter((g) => g.menus.length),
    menus: (Object.keys(MENUS) as MenuKey[]).filter((m) => !off.includes(m)).map((m) => ({ key: m, label: MENUS[m].label, levels: (MENUS[m].levels as readonly string[]).map((l) => ({ value: l, label: levelLabel(m, l) })) })),
    people: people.map((p) => ({ id: p.id, name: p.name, role: roles.get(p.id) ?? p.ctx.role, teams: p.ctx.teams.map((x) => x.team),
      levels: Object.fromEntries((Object.keys(MENUS) as MenuKey[]).filter((m) => !off.includes(m)).map((m) => [m, resolveLevel(m, p.ctx).level])) })),
  };
}
export async function personMenus(u: SessionUser, userId: string) {
  requireOwner(u);
  const sql = db(); const t = tenantOf(u);
  const [x] = await sql<{ id: string; name: string; role: Role }[]>`select id, name, role from users where id = ${userId} and tenant = ${t} and deleted_at is null`;
  if (!x) throw notFound();
  const c = await permCtx({ id: x.id, role: x.role, tenant: t }, sql);
  const rows = (Object.keys(MENUS) as MenuKey[]).map((m) => {
    const r = resolveLevel(m, c); const r0 = c.personal[m] ? resolveLevel(m, { ...c, personal: {} }) : r; // 개인 지정을 지우면 받을 단계
    return { key: m, label: MENUS[m].label, level: r.level, source: r.source, via: r.via, roleLevel: r.roleLevel, personal: c.personal[m] ?? null, inherited: r0.level, inheritedVia: r0.via,
      levels: (MENUS[m].levels as readonly string[]).map((l) => ({ value: l, label: levelLabel(m, l) })) };
  });
  // 데스크톱 12/05: 사람별 '지정 팀'(team_view_grants)도 사람 설정 ⑤에서 — 격리 팀원은 무엇을 골라도 자기 팀만
  const [g] = await sql<{ grants: string[]; isolated: boolean }[]>`select
    coalesce((select array_agg(tg.id::text order by tg.name) from team_view_grants vg join teams tg on tg.id = vg.team_id and tg.tenant = ${t} where vg.user_id = ${x.id}), '{}') as grants,
    exists (select 1 from teams ti join team_members mi on mi.team_id = ti.id where mi.user_id = ${x.id} and ti.isolated and not ti.archived and ti.tenant = ${t}) as isolated`;
  return { role: x.role, admin: x.role === 'owner' || x.role === 'admin', groups: MENU_GROUPS, menus: rows,
    teams: c.teams.map((y) => ({ id: y.teamId, name: y.team, bundle: y.bundle })), personal: Object.keys(c.personal).length,
    teamGrants: g?.grants ?? [], isolated: !!g?.isolated };
}
