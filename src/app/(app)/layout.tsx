import { notFound, redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { Suspense } from 'react';
import { currentUser } from '@/lib/auth';
import { directory } from '@/lib/admin';
import { AppShell } from '@/components/AppShell';
import { LaunchIntro } from '@/components/LaunchIntro';
import { googleSyncEnabled } from '@/lib/google/client';
import { aiEnabled } from '@/lib/ai/provider';
import { menuLevels } from '@/lib/menuPerms';
import { db } from '@/lib/db';
import { tenantOf } from '@/lib/types';
import { capturePolicy } from '@/lib/capturePolicy';
import { hostSplit } from '@/lib/hostSplit';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) { // 302차 #862: 보던(누른) 주소로 로그인 뒤 돌아오게 — 결제 안내 메일 [결제하기] → 로그인 → 결제 화면
    const url = (await headers()).get('x-wos-url') ?? '';
    redirect(url.startsWith('/') && !url.startsWith('//') && url !== '/' ? `/login?next=${encodeURIComponent(url)}` : '/login');
  }
  // V41 공간: 들어갈 수 없는 공간 주소는 화면을 그리기 전에 404
  const spaces = await (await import('@/lib/spaces')).userSpaces(user);
  const sp = /^\/s\/([^/]+)/.exec((await headers()).get('x-wos-path') ?? '')?.[1];
  if (sp && (sp === 'work' || !(spaces as string[]).includes(sp))) notFound();
  const dir = await directory(user);
  const menus = await menuLevels(user); // V13 메뉴 권한
  const [t] = await db()<{ name: string; kind: string; owner_user_id: string | null; onboarded_at: Date | null; sales_template: string | null; sales_stages: unknown; industries: string[] | null; industry: string | null; role_badge: string | null; capture_block: boolean | null; multi_site: boolean | null; signup_status: string; signup_reason: string | null; task_review_required: boolean | null }[]>`select name, kind, owner_user_id, onboarded_at, sales_template, sales_stages, industries, industry, role_badge, capture_block, multi_site, signup_status, signup_reason, task_review_required from tenants where id = ${tenantOf(user)}`;
  // 359차 승인제 가입: 승인 대기·거절 회사는 안내 화면만(체험 띠·첫 로그인 안내 없음)
  const signup = !['default', 'demo'].includes(tenantOf(user)) && t && t.signup_status !== 'approved' ? { status: t.signup_status as 'pending' | 'rejected', reason: t.signup_reason } : null;
  // #408 업종 중립 문구: 영업 화면 용어는 회사 업종 템플릿(없으면 업종으로 추정) — 코드에 우리 회사 용어를 박지 않음
  const { salesTermsFor, tenantIndustries } = await import('@/lib/sales/terms');
  const { auto: _auto, ...salesTerms } = salesTermsFor(t?.sales_template, tenantIndustries(t), t?.sales_stages, tenantOf(user) === 'default'); // 207차: 단계 표시 이름·색·숨김도
  const trial = ['default', 'demo'].includes(tenantOf(user)) || signup ? null : await (await import('@/lib/plans')).trialInfo(tenantOf(user)).catch(() => null);
  const billingLock = user.support ? null : await (await import('@/lib/plans')).billingLock(tenantOf(user)).catch(() => null); // V28 B2 미납
  // #626 캡처 차단 정책(서버 판정 한 번): 외부 고객사 켬 · 우리 회사/체험/슈퍼관리자 끔 · 회사별 스위치
  const cap = capturePolicy({ tenant: tenantOf(user), override: t?.capture_block, email: user.email, platformAdmin: !!user.platformAdmin, trial: !!trial?.trial }); // 대표 11/20: 체험 중에는 물표시만 끔
  const session = {
    user: { id: user.id, name: user.name, email: user.email, role: user.role, platformAdmin: !!user.platformAdmin },
    support: user.support ?? null, // V28-3 지원 모드 빨간 띠
    dir: JSON.parse(JSON.stringify(dir)),
    features: { googleSync: googleSyncEnabled(), ai: aiEnabled() && menus.assistant === 'use', /* 로컬 10/20(심사): 체험 조직도 AI 비서 켬(한도는 review.ts) */ library: !user.isDemo && menus.library !== 'none',
      salesBids: (spaces as string[]).includes('sales') ? await (await import('@/lib/sales/options')).salesBidsOn(tenantOf(user)) : false,
      // #611(대표 10/25 ⑦): 허브 탭 = 회사가 켠 수집 DB 종류(데이터 설정에서 끈 종류의 탭은 숨김)
      salesHubTabs: (spaces as string[]).includes('sales') ? await (await import('@/lib/sales/hubTabs')).hubTabsOn(tenantOf(user), await (await import('@/lib/sales/options')).salesBidsOn(tenantOf(user))).catch(() => null) : null,
      salesTerms,
      sidebar3: process.env.FEATURE_SIDEBAR3 !== '0' /* ⑦ 사이드바 3구역 — 되돌리려면 FEATURE_SIDEBAR3=0 */,
      ...(await (async () => { // #1096 지점 주간보고 — 다짐 전용(BRANCH_REPORT_TENANTS 기본 다짐만) · #1119 보고 메뉴 하나(이름 나눔·처음 탭)
        const b = await (await import('@/lib/branchReport')).branchReportAccess(user).catch(() => ({ company: false, visible: false, writer: false }));
        return { branchReport: b.visible, branchCompany: b.company, branchWriter: b.writer };
      })()),
      check: await (await import('@/lib/features')).featureOn(tenantOf(user), 'check'), // #1181 회사별 기능 켜기(점검)
      // 대표 12/31 'AI 대화 기본 꺼짐': AI 비서 메뉴·대화 입구는 aiChat 으로 가림(회사 스위치 ai_chat). 위 ai 는 그대로 — 업무 등록 AI 채우기 등 다른 AI 기능이 봄
      aiChat: aiEnabled() && menus.assistant === 'use' && (await (await import('@/lib/features')).featureOn(tenantOf(user), 'ai_chat')),
      meetings: (await import('@/lib/meetings')).meetingsOn(tenantOf(user)), // 219차 워크인 화상회의(기본 꺼짐) · #946 MEETINGS_TENANTS 면 그 회사만
      appHost: (() => { const h = hostSplit(); return h.on ? h.app : null; })() /* 198차 결정 15-29 주소 분리(켰을 때만) */ },
    menus,
    terms: await (await import('@/lib/termsServer')).termsOfUser(user), // 범용화 2단계: 회사별 용어(다짐은 지금 표현 그대로)
    spaces, // V41 공간
    lockedSpaces: await (await import('@/lib/spaceConsult')).lockedSpaces(tenantOf(user)).catch(() => []), // #1139 회사가 켜지 않은 영업·마케팅 — 사이드바 자물쇠 + 상담 후 사용
    tours: { seen: await (await import('@/lib/tours')).seenTours(user.id).catch(() => []), auto: (await import('@/lib/tours')).toursAuto(user) }, // #77 처음 사용 안내
    // V15 공간(회사) 이름 · 개인 공간 · 첫 로그인 안내(가입한 공간 대표만)
    tenant: { roleBadge: (['en', 'ko', 'off'].includes(t?.role_badge ?? '') ? t!.role_badge : 'en') as 'en' | 'ko' | 'off', /* #101 권한 배지 */ name: t?.name ?? '워크인', personal: t?.kind === 'personal', internal: ['default', 'demo'].includes(tenantOf(user)), multiSite: (await import('@/lib/orgModel')).multiSiteOf(tenantOf(user), t?.multi_site) /* 405차 조직 모델: 다른 회사는 켰을 때만 지점 */, captureBlock: cap.block, captureWatermark: cap.watermark, taskReview: t?.task_review_required ?? true /* 12/22 다른 사람에게 맡기는 업무 '검토 필수' 기본값 */, captureAutomation: cap.automation, inquiries: tenantOf(user) === 'default' && !user.isDemo, onboarding: !!t && !signup && t.owner_user_id === user.id && !t.onboarded_at && !['default', 'demo'].includes(tenantOf(user)), signup,
      trial: trial ? { trial: trial.trial, readOnly: trial.readOnly, daysLeft: trial.daysLeft, partner: trial.partner } : null, billingLock: billingLock as 'read_only' | 'suspended' | null },
  };
  return <><LaunchIntro />{/* #443 실행 애니메이션(세션당 1번·동작 줄이기면 안 함) */}<AppShell session={session}><Suspense>{children}</Suspense></AppShell></>;
}
