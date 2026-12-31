'use client';
import { createContext, useContext, useMemo } from 'react';
import type { Role } from '@/lib/types';
import { DEFAULT_TERMS, type SalesTerms } from '@/lib/sales/terms';
import { TERMS_BASE, type Terms } from '@/lib/terms';

export interface Dir {
  brands: { id: string; name: string; color: string }[];
  orgUnits: { id: string; parent_id: string | null; brand_id: string | null; type: string; name: string; active: boolean }[];
  users: { id: string; name: string; title: string | null; role: Role; email: string; org_unit_ids: string[]; /** #101 심사용·체험 계정 → Guest 배지 */ is_demo?: boolean; /** #212 담당 현장(표시·담당 후보 정렬용) */ site_ids?: string[] }[];
  /** 대표 12/04 '현장 → 본사 업무 요청': 내 사람 목록 밖의 본사 사람 — 업무 담당자 고르기에만 쓴다(이름·직책·역할만) */
  askUsers?: { id: string; name: string; title: string | null; role: Role; site_ids?: string[] }[];
  /** #212 담당 현장 목록(지점 보고 현장 목록 · 숨김 빼고) — 현장 목록이 없는 회사는 빈 목록 */
  sites?: { id: string; name: string; short: string }[];
  /** 본사 사람 id(업무 줄 '본사 요청'·'본사에 요청' 표시) — 본사·현장 구분이 없는 회사는 빈 목록 */
  hqIds?: string[];
  isAdmin: boolean;
}
export type TaskPerson = Dir['users'][number] & { /** 본사 사람(업무 요청 전용) */ ask?: boolean };
export interface Sess {
  user: { id: string; name: string; email: string; role: Role; /** V10 플랫폼 운영자 */ platformAdmin?: boolean };
  dir: Dir;
  /** V28-3 지원 모드(플랫폼 운영자가 이 회사 대표 화면을 읽기 전용으로 보는 중) */
  support?: { adminId: string; adminName: string; until: string; tenantName: string } | null;
  /** 선택 기능 스위치 (핵심 기능은 항상 켜짐) */
  /** V13 메뉴 권한 (revenue·team_reports·library·assistant → none/view/edit/use) */
  menus?: Record<string, string>;
  /** 범용화 2단계: 이 회사의 용어(역할·조직 단위·일정 종류 이름) — 서버가 회사별로 골라 내려 줌 */
  terms?: Terms;
  tenant?: { /** #101 권한 배지: 영어(기본)·한글·끄기 */ roleBadge?: 'en' | 'ko' | 'off'; name: string; personal: boolean; internal: boolean; /** 405차 조직 모델: 지점(조직)을 여러 곳 쓰는 회사 — 다짐은 늘 참, 다른 회사는 회사 정보에서 켰을 때만 */ multiSite?: boolean; /** #626 캡처 차단(외부 고객사 기본 켬 · 우리 회사/체험/슈퍼관리자 끔) · 자동화 브라우저 차단 */ captureBlock?: boolean; captureAutomation?: boolean; /** 사선 물표시 — 체험 중인 회사는 false(대표 11/20) */ captureWatermark?: boolean; /** V21 문의(웹·전화) 받는 회사 */ inquiries?: boolean; /** 12/22 대표: 다른 사람에게 맡기는 업무는 검토 뒤 완료(회사 설정, 기본 켬) — 업무 만들 때 '검토 필수' 칩 기본값 */ taskReview?: boolean; onboarding: boolean; trial?: { trial: boolean; readOnly: boolean; daysLeft: number; /** #667 설계 파트너 기간 */ partner?: boolean } | null; /** V28 B2 미납 잠금 */ billingLock?: 'read_only' | 'suspended' | null; /** 359차 승인제 가입: 승인 대기·거절(승인된 회사는 null) */ signup?: { status: 'pending' | 'rejected'; reason: string | null } | null };
  /** V41 공간: 들어갈 수 있는 공간(업무는 늘) */
  spaces?: ('work' | 'sales' | 'marketing')[];
  /** #1139 회사가 켜지 않은 영업·마케팅 — 사이드바 자물쇠 + '상담 후 사용' */
  lockedSpaces?: ('sales' | 'marketing')[];
  /** #77 처음 사용 안내: 본 투어 · 자동으로 띄울지(시험 서버·지원 모드는 끔) */
  tours?: { seen: string[]; auto: boolean };
  features: { /** #1181 회사별 기능 켜기: 점검(끈 회사는 메뉴 없음) */ check?: boolean; /** #1096 지점 주간보고(다짐 전용) */ branchReport?: boolean; /** #1119 회사가 지점 보고를 씀(보고 이름 나눔) */ branchCompany?: boolean; /** #1119 지점 작성 담당(보고 처음 탭 = 고객사 보고) */ branchWriter?: boolean; googleSync: boolean; /** V9 AI 비서 (플랫폼 API 키가 있을 때만) */ ai: boolean; /** 대표 12/31 'AI 대화 기본 꺼짐': AI 비서와 글로 대화(메뉴·입력줄·업무 상세 AI 비서) — ai 가 켜져 있고 회사 스위치(ai_chat)도 켜진 회사만 */ aiChat?: boolean; /** V9 자료실 (체험 계정 제외) */ library: boolean; /** 영업 입찰·공고 사용(회사 선택) */ salesBids?: boolean; /** #408 회사 업종 템플릿 용어(영업 메뉴·칸 이름·예시) */ salesTerms?: SalesTerms; /** #611 허브 탭 = 회사가 켠 수집 DB 종류(null = 제한 없음) */ salesHubTabs?: string[] | null; /** ⑦ 사이드바 3구역(대표 승인 10/20 오후) — FEATURE_SIDEBAR3=0 이면 예전 사이드바 */ sidebar3?: boolean; /** 219차 워크인 화상회의(FEATURE_MEETINGS) — 일정 [워크인 화상회의]·회의 기록 */ meetings?: boolean; /** 198차 주소 분리(APP_HOST_SPLIT 켬)일 때 CRM 호스트 — 브라우저 알림 다시 켜기 안내 */ appHost?: string | null };
}
export const SessionCtx = createContext<Sess | null>(null);
export function useSession() {
  const s = useContext(SessionCtx);
  if (!s) throw new Error('no session');
  return s;
}
/** 업무 담당자 고르기용 사람 목록 = 내 사람 목록 + 본사 사람(ask). 다른 고르기(메시지·일정·협업자)는 dir.users 그대로 */
export function useTaskPeople(): TaskPerson[] {
  const { dir } = useSession();
  return useMemo(() => [...dir.users, ...(dir.askUsers ?? []).map((a) => ({ ...a, email: '', org_unit_ids: [] as string[], ask: true }))], [dir]);
}
/** 본사 사람 집합(업무 줄 요청 방향 표시) */
export function useHqSet(): Set<string> {
  const { dir } = useSession();
  return useMemo(() => new Set(dir.hqIds ?? []), [dir]);
}
/** #408 영업 용어(업종 템플릿) — 세션에 없으면 중립('일반') */
export function useSalesTerms(): SalesTerms {
  return useSession().features.salesTerms ?? DEFAULT_TERMS;
}
/** 405차 조직 모델: 지점(조직) 고르기·조직 구성을 보일 회사인가 — 세션에 값이 없으면(옛 화면) 보임 */
export function useMultiSite(): boolean {
  return useContext(SessionCtx)?.tenant?.multiSite ?? true;
}
/** 범용화 2단계: 회사별 용어 — 세션 밖(로그인 전 화면 등)에서는 기본 표현 */
export function useTerms(): Terms {
  return useContext(SessionCtx)?.terms ?? TERMS_BASE;
}
export const canManage = (role: Role) => role !== 'staff';
export const isAdminRole = (role: Role) => role === 'owner' || role === 'admin';
