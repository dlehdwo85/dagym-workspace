import Link from 'next/link';
import type { Metadata } from 'next';
import { LandingEvents } from '@/components/LandingEvents';
import { LandingAiLine } from '@/components/LandingAiLine';
import { LandingWorkPrice } from '@/components/LandingWorkPrice';
import { BizFooter } from '@/components/BizFooter';
import { LandingHeader } from '@/components/LandingHeader';
import { conversionTags } from '@/lib/conversionTags';
import { LISTED_LANDING_PAGES, SITE } from '@/lib/landingPages';
import { APP_GET_PATH, PLAY_URL } from '@/lib/storeLinks';
import { appStoreUrl } from '@/lib/appStore';
import { AppGetBar } from '@/components/AppGetBar';
import { SALE_LABEL, preparing } from '@/lib/spaceSale';
import { ArrowRight, BellRing, Briefcase, Check, ClipboardCheck, Download, FolderOpen, LayoutGrid, Mail, Megaphone, MessageSquare, MessageSquareText, Mic, Phone, Stamp, TrendingUp, Users } from 'lucide-react';

/**
 * 워크인 소개 사이트(대표 10/20 16:45): work-in.dev 루트(로그인 전) — 로그인하면 홈(middleware). 앱은 로그인 화면.
 * H1 "업무도, 영업도 한 화면에서"(#264 대표 12/09: 마케팅은 '판매 준비 중' — 원래 문구 "업무도, 영업도, 마케팅도 한 화면에서") · 14일 무료 체험(#466 대표 결정 10/23 — 5명 무료 폐지) · [14일 무료 체험 신청]/[앱 다운로드] · 세 공간 소개 · AI 비서 · 도입 3단계 · 요금(14일 체험) · 문의 · 푸터(개인정보·계정 삭제·운영사) · JSON-LD·OG · UTM·sign_up/CompleteRegistration/tel 이벤트 · 390px.
 */
// #627: 주소(호스트)는 src/lib/landingPages SITE 하나로(NEXT_PUBLIC_SITE_URL, 기본 www) — 도메인 방향(apex → www)은 Vercel 설정
// 대표 11/19: Google Play 는 출시됨 → 공개 주소를 코드 기본값으로(환경 변수로 바꿀 수 있음). App Store 는 아직 — 주소가 생기면 env 로
const PLAY = PLAY_URL; // 주소는 src/lib/storeLinks 한 곳(앱 받기 화면·휴대폰 띠와 같이 씀) · App Store 는 #1177 공개 조회
const CONTACT_MAIL = 'dagym-in@naver.com';
const TITLE = '워크인 — 중소기업 업무관리·전자결재·협업툴을 한 화면에서'; // #627: 검색어(업무관리·전자결재·협업툴)를 제목에, H1 은 대표 문구 그대로
const DESC = '업무·일정·메신저·전자결재와 영업까지 한 화면에서. 중소기업 업무관리·협업툴, 14일 무료 체험. 웹·휴대폰 앱.';
export const metadata: Metadata = {
  title: TITLE, description: DESC, metadataBase: new URL(SITE), alternates: { canonical: '/' }, robots: { index: true, follow: true },
  openGraph: { type: 'website', url: SITE, siteName: '워크인', title: TITLE, description: DESC, locale: 'ko_KR', images: [{ url: '/landing/og.png', width: 1200, height: 630, alt: '워크인 — 업무·영업·마케팅 한 화면' }] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESC, images: ['/landing/og.png'] },
};

const SPACES = [
  { key: 'work', name: '업무', color: '#0F766E', icon: Briefcase, img: '/landing/tasks.png', t: '업무·일정·메신저·결재', d: '한 줄로 업무를 추가하고 담당·마감·검토까지 한 흐름. 마감 업무가 캘린더에 그대로, 알림은 정확한 시간에.',
    f: ['담당자별 업무 목록 · 체크리스트 · 댓글', '캘린더 = 업무 + 일정(주·월, 휴대폰 스와이프)', '메신저 · 공지 · 자료실 · 휴가·지출 결재'] },
  { key: 'sales', name: '영업', color: '#2563EB', icon: TrendingUp, img: '/landing/sales.png', t: '리드·입찰·제안·계약', d: '관심 검색어에 맞는 공공 입찰 공고와 신규 거래처 후보를 자동으로 모으고, 상태를 바꾸면 담당자 업무가 저절로 생깁니다. 오늘 연락할 곳이 홈에 한눈에.', // 범용화 G-12(대표 11/14 승인): 아파트 업종 낱말(신규 단지·시설 DB) → 일반 표현
    f: ['오늘 할 일 7묶음 · 입찰 마감 D-1 자동 업무', '리드 13칸 · 상담 기록 · 타임라인 · CSV', '제안·계약·ROI · 계약만료·재입찰 역산'] },
  // #264(대표 12/09): 마케팅은 판매 준비 중 — 소개는 두되 '판매 준비 중' 표시(src/lib/spaceSale.ts 값을 'sale' 로 바꾸면 표시가 빠짐)
  { key: 'marketing', name: '마케팅', color: '#7C3AED', icon: Megaphone, img: '/landing/marketing.png', t: '시안 승인·자동 제작·광고', d: '피드·블로그·릴스 원고를 AI가 묶음으로 만들고, 대표는 승인함에서 [승인]만. 사람 승인 없이 밖으로 나가는 것은 없습니다. 지금은 판매를 준비하고 있습니다.',
    f: ['승인함 — 썸네일·게시 화면 미리보기·마감', '브랜드별 게시 묶음(주말 건너뛰기) · 콘텐츠 캘린더', '네이버·구글 광고 성과 · 월간 보고'] },
];
// 대표 11/19 "화상 기능이나 자료실 기능, AI 기능 등 각 주요 기능을 홍보 사이트와 네비게이션에 추가" — 문구는 docs/landing-store-copy-draft-1120.md(로컬 검수 11/20 통과).
// 화상회의는 지금 '우리 회사만' 켜져 있어 넣지 않았다(모든 회사에 켜기로 하면 한 칸 추가). 그림은 가상 회사(하늘솔루션) 자료로 찍은 실제 화면(tests/e2e/landing-shots.mjs).
const FEATURES: { key: string; icon: typeof Mic; name: string; t: string; d: string; img?: string; href?: string; go?: string }[] = [
  { key: 'library', icon: FolderOpen, name: '자료실', t: '회사 파일을 한곳에, 찾기 쉽게', d: '폴더마다 볼 수 있는 사람을 정하고, PDF·한글·엑셀은 본문까지 검색됩니다. 문서는 워크인 안에서 동료와 함께 씁니다.', img: '/landing/library.png' },
  { key: 'approvals', icon: Stamp, name: '결재', t: '휴가·지출을 양식대로', d: '회사 양식으로 올리면 결재선을 따라 차례로 승인됩니다. 승인된 휴가는 캘린더에 자동으로 들어갑니다.', img: '/landing/approvals.png' },
  { key: 'messages', icon: MessageSquare, name: '메시지', t: '업무 이야기는 업무 옆에서', d: '1:1·그룹 대화에 사진·파일을 함께 보내고, 업무 상세의 [대화]에서 그 업무 이야기를 바로 이어 갑니다.', img: '/landing/messages.png' },
  { key: 'check', icon: ClipboardCheck, name: '점검', t: '매장·시설 점검을 기준대로', d: '무엇을 보고 어떤 상태가 양호인지 사진과 함께 정해 두고, 돌면서 양호·보완 필요를 누릅니다. 보완 필요는 담당자 업무로 넘어가고 조치 뒤 확인합니다.', img: '/landing/check.png' },
  { key: 'ai', icon: MessageSquareText, name: 'AI 비서', t: '말하면 업무·일정이 됩니다', d: '"내일 3시 거래처 미팅 잡아 줘"처럼 말하거나 쓰면 등록해 주고, 메일·문자 초안도 써 줍니다. 등록하거나 보내기 전에는 꼭 확인을 받고, 사용에 동의한 사람만 씁니다.', href: '#ai', go: 'AI 비서 자세히' },
  { key: 'spaces', icon: LayoutGrid, name: '영업·마케팅 공간', t: '영업은 상담 후, 마케팅은 판매 준비 중', d: '영업(리드·입찰·계약)은 상담으로 회사에 맞게 설정한 뒤 열어 드립니다. 마케팅(콘텐츠 승인·광고 성과)은 판매를 준비하고 있습니다. 안 쓰는 회사는 업무 공간만 씁니다.', href: '#spaces', go: '세 공간 보기' },
];
const STEPS = [['체험 신청 1분', '이메일이나 구글·카카오·네이버 계정으로 신청하면 24시간 안에 연락드리고, 승인되면 14일 동안 체험합니다.'], ['직원 초대', '링크 하나로 초대. 부서·팀과 권한은 소속에서 자동.'], ['공간 열기', '영업은 필요할 때 상담 후 열어 드립니다. 안 쓰는 회사는 업무만.']];
const AI_DEMO = [['내일 3시 거래처 미팅 잡아 줘', '내일 15:00 “거래처 미팅” 일정을 만들고 30분 전 알림을 걸었습니다. 준비 업무도 하나 만들까요?'], ['이번 주 연락할 리드 알려 줘', '다음 연락일이 이번 주인 리드 4곳입니다 — 한빛상사(수), 새봄디자인(목)… 첫 연락 업무를 담당자에게 만들었습니다.'], ['10월 블로그 원고 초안 써 줘', '브랜드 키트의 말투로 원고 2편을 만들어 승인함에 올렸습니다. 표지·본문 사진을 붙이면 승인 요청됩니다.']];

export default async function Welcome() {
  const APPSTORE = await appStoreUrl(); // #1177
  const tags = await conversionTags().catch(() => null); // #627: 소개 화면 측정 ID(플랫폼 운영 저장값 > 빌드 값)
  const ld = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebSite', name: '워크인', url: SITE, inLanguage: 'ko' },
      // SEO_AUDIT 2-1: 주소·전화 없음 → 운영 설정 값이 있을 때만(값은 저장소에 쓰지 않음)
      { '@type': 'Organization', name: '워크인', url: SITE, logo: `${SITE}/icon-1024.png`, email: CONTACT_MAIL, ...(process.env.COMPANY_PHONE ? { telephone: process.env.COMPANY_PHONE } : {}), ...(process.env.COMPANY_ADDRESS ? { address: process.env.COMPANY_ADDRESS } : {}),
        contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: CONTACT_MAIL, availableLanguage: 'ko' } },
      { '@type': 'SoftwareApplication', name: '워크인', applicationCategory: 'BusinessApplication', operatingSystem: 'Web, Android, iOS', url: SITE, description: DESC,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW', name: '14일 무료 체험', description: '14일 무료 체험 — 체험 뒤 요금은 문의' }, featureList: '업무·일정·메신저·결재, 영업(리드·입찰·제안·계약), AI 비서' },
    ],
  };
  return (
    <div className="min-h-screen bg-white text-ink" data-testid="landing">
      <LandingEvents ga4={tags?.ga4} ads={tags?.googleAds} naverWa={tags?.naverWa} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <AppGetBar appstore={!!APPSTORE} />
      <LandingHeader home />
      {/* 대표 10/20 22:30 ③: 첫 화면 전체 폭 배경(실제 앱 화면 콜라주 + 어두운 오버레이 + 흰 글자, 휴대폰도 유지). 생성 인물 없음 */}
      <section className="relative overflow-hidden bg-slate-900 text-white" data-testid="landing-hero">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <img src="/landing/home.png" alt="" className="absolute left-1/2 top-0 w-[1100px] max-w-none -translate-x-1/2 rounded-xl opacity-40 sm:w-[1400px]" width={1280} height={960} />
          <img src="/landing/tasks.png" alt="" className="absolute -left-24 top-24 hidden w-[620px] -rotate-6 rounded-xl opacity-30 lg:block" width={1280} height={960} />
          <img src="/landing/marketing.png" alt="" className="absolute -right-24 top-32 hidden w-[620px] rotate-6 rounded-xl opacity-30 lg:block" width={1280} height={960} />
          <div className="absolute inset-0 bg-gradient-to-b from-slate-900/85 via-slate-900/75 to-slate-900/95" />
        </div>
        <div className="relative mx-auto max-w-6xl px-4 pb-12 pt-10 text-center sm:pb-16 sm:pt-20">
        <p className="text-sm font-semibold text-teal-300">14일 무료 체험</p>
        <h1 className="mt-2 text-3xl font-bold leading-tight tracking-tight sm:text-5xl" data-testid="landing-title">업무도, 영업도<br className="sm:hidden" /> 한 화면에서</h1>
        <p className="mx-auto mt-4 max-w-2xl text-base text-slate-200 sm:text-lg">직원은 업무와 일정을, 영업팀은 입찰 공고와 리드를 — 회사마다 여는 공간을 한 계정으로. AI 비서가 등록·요약·초안을 돕습니다. 마케팅 공간은 판매 준비 중입니다.</p>
        <div className="mt-7 flex flex-wrap justify-center gap-2">
          <Link href="/signup" className="inline-flex min-h-[48px] items-center gap-1.5 rounded-input bg-brand-600 px-6 py-3 text-base font-semibold text-white shadow-card hover:bg-brand-700" data-testid="landing-start" data-track="start">14일 무료 체험 신청<ArrowRight className="size-4" /></Link>
          <a href={APP_GET_PATH} className="inline-flex min-h-[48px] items-center gap-1.5 rounded-input border border-white/40 px-6 py-3 text-base font-semibold text-white hover:bg-white/10" data-testid="landing-app" data-track="app">앱 다운로드<Download className="size-4" /></a>
        </div>
        <p className="mt-3 text-xs text-slate-300">웹 · 휴대폰 앱 · 한국어</p>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 pb-8 pt-8">
        <figure className="mx-auto -mt-16 max-w-5xl overflow-hidden rounded-card border border-line bg-white shadow-card sm:-mt-20"><img src="/landing/home.png" alt="워크인 홈 — 이번 주 일정·업무·영업·마케팅 요약" className="w-full" width={1280} height={960} /></figure>
        <ul className="mx-auto mt-8 grid max-w-4xl gap-3 text-left sm:grid-cols-4">
          {([[Mic, '음성 등록', '“내일 3시 미팅” 한마디면 끝'], [BellRing, '정확한 알림', '앱·웹 푸시, 알람처럼 울리기'], [Users, '권한·부서', '부서 › 팀, 격리 팀, 결재선'], [MessageSquareText, 'AI 비서', '요약·초안·리드 제안']] as [typeof Mic, string, string][]).map(([I, t, d]) => (
            <li key={t} className="rounded-card border border-line p-3"><I className="size-5 text-brand-700" /><div className="mt-1.5 font-semibold">{t}</div><div className="text-sm text-ink-2">{d}</div></li>))}
        </ul>
        {/* #627: 검색어별 소개 페이지로 가는 안쪽 링크(SEO_AUDIT 2-1 '기능 페이지가 없어 깊이가 없음') */}
        <nav aria-label="기능별 소개" className="mx-auto mt-6 flex max-w-4xl flex-wrap justify-center gap-2 text-sm" data-testid="landing-feature-links">
          {LISTED_LANDING_PAGES.map((p) => <Link key={p.slug} href={`/landing/${p.slug}`} className="inline-flex items-center gap-1 rounded-full border border-line px-3 py-1.5 text-ink-2 hover:border-brand-600 hover:text-brand-700">{p.keyword}<ArrowRight className="size-3.5" /></Link>)}
        </nav>
      </section>
      {/* 자주 쓰는 기능 — 업무 공간에 처음부터 들어 있는 것 */}
      <section id="features" className="mx-auto max-w-6xl px-4 py-12" data-testid="landing-features">
        <h2 className="text-center text-2xl font-bold">자주 쓰는 기능</h2>
        <p className="mt-1 text-center text-sm text-ink-2">업무 공간에 처음부터 들어 있습니다. 따로 설치하거나 다른 서비스에 가입하지 않습니다.</p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">{FEATURES.map((f) => (
          <article key={f.key} className="flex flex-col overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid={`landing-feature-${f.key}`}>
            {f.img && <img src={f.img} alt={`${f.name} 화면`} loading="lazy" className="aspect-[16/9] w-full border-b border-line bg-slate-50 object-cover object-left-top" width={1040} height={585} />}
            <div className="flex flex-1 flex-col p-4">
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800"><f.icon className="size-3.5" />{f.name}</span>
              <h3 className="mt-2 text-lg font-bold">{f.t}</h3><p className="mt-1 text-sm text-ink-2">{f.d}</p>
              {f.href && <a href={f.href} className="mt-3 inline-flex w-fit items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">{f.go}<ArrowRight className="size-4" /></a>}
            </div>
          </article>))}</div>
        <p className="mt-6 text-center text-sm text-ink-2">14일 무료 체험으로 먼저 써 보세요. <Link href="/signup" className="font-semibold text-brand-700 underline" data-track="start-features">14일 무료 체험 신청</Link></p>
      </section>
      {/* 세 공간 */}
      <section id="spaces" className="bg-slate-50 py-12">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className="text-center text-2xl font-bold">세 공간, 한 계정</h2>
          <p className="mt-1 text-center text-sm text-ink-2">업무는 바로 쓰고, 영업은 상담 후 열면 사이드바와 휴대폰 탭이 그 공간 메뉴로 바뀝니다. 마케팅은 판매 준비 중입니다.</p>
          <div className="mt-8 space-y-8" data-testid="landing-spaces">{SPACES.map((s, i) => (
            <article key={s.key} className={'grid items-center gap-5 md:grid-cols-2 ' + (i % 2 ? 'md:[&>figure]:order-2' : '')} data-testid={`landing-space-${s.key}`}>
              <figure className="overflow-hidden rounded-card border border-line bg-white shadow-card"><img src={s.img} alt={`${s.name} 공간 화면`} loading="lazy" className="aspect-[4/3] w-full object-cover object-left-top" width={1280} height={960} /></figure>
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-white" style={{ background: s.color }}><s.icon className="size-3.5" />{s.name}</span>{preparing(s.key) && <span className="ml-2 inline-flex rounded-full border border-line px-2 py-0.5 text-xs font-semibold text-ink-2" data-testid={`landing-space-soon-${s.key}`}>{SALE_LABEL.preparing}</span>}
                <h3 className="mt-2 text-xl font-bold">{s.t}</h3><p className="mt-1 text-sm text-ink-2">{s.d}</p>
                <ul className="mt-3 space-y-1.5 text-sm">{s.f.map((x) => <li key={x} className="flex gap-1.5"><Check className="mt-0.5 size-4 shrink-0" style={{ color: s.color }} />{x}</li>)}</ul>
              </div>
            </article>))}</div>
        </div>
      </section>
      {/* AI 비서 */}
      <section id="ai" className="mx-auto max-w-6xl px-4 py-12" data-testid="landing-ai">
        <div className="grid items-center gap-6 md:grid-cols-2">
          <div><span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800"><MessageSquareText className="size-3.5" />AI 비서</span>
            <h2 className="mt-2 text-2xl font-bold">말하면 업무·일정이 되고, 물으면 회사 상황을 답합니다</h2>
            <p className="mt-2 text-sm text-ink-2">업무·일정·리드·시안을 읽고 만드는 회사 전용 비서. 문자·견적서·메일은 시안까지만 — 보내는 것은 사람이 누릅니다. 회사 자료는 AI 학습에 쓰이지 않고, 사용량은 회사·사람별로 한도를 둡니다.</p>
            <ul className="mt-3 space-y-1.5 text-sm">{['업무 등록·요약·체크리스트 · 회의 메모 → 후속 업무', '리드 다음 연락 제안 · 입찰 요약 · 제안서 초안', '밤사이 비서(승인된 범위만) → 아침 브리핑'].map((x) => <li key={x} className="flex gap-1.5"><Check className="mt-0.5 size-4 shrink-0 text-brand-700" />{x}</li>)}</ul></div>
          <div className="space-y-3 rounded-card border border-line bg-slate-50 p-4">{AI_DEMO.map(([q, a]) => (
            <div key={q} className="space-y-1.5"><p className="ml-auto w-fit max-w-[85%] rounded-card rounded-br-sm bg-brand-600 px-3 py-2 text-sm text-white">{q}</p><p className="w-fit max-w-[90%] rounded-card rounded-bl-sm border border-line bg-white px-3 py-2 text-sm">{a}</p></div>))}</div>
        </div>
      </section>
      {/* 도입 3단계 */}
      <section className="bg-slate-50 py-12">
        <div className="mx-auto max-w-6xl px-4"><h2 className="text-center text-2xl font-bold">도입 3단계</h2>
          <ol className="mt-6 grid gap-3 sm:grid-cols-3" data-testid="landing-steps">{STEPS.map(([t, d], i) => <li key={t} className="rounded-card border border-line bg-white p-4"><span className="flex size-8 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white">{i + 1}</span><div className="mt-2 font-semibold">{t}</div><div className="text-sm text-ink-2">{d}</div></li>)}</ol></div>
      </section>
      {/* 요금: 14일 무료 체험(#466 — 5명 무료 폐지, 카드 등록 문구는 대표 결정 전이라 넣지 않음) · 상용화 B3: 체험 뒤 업무 요금표만 공개(영업·마케팅은 상담 후 견적) */}
      <section id="pricing" className="mx-auto max-w-6xl px-4 py-12 text-center">
        <h2 className="text-2xl font-bold">요금</h2>
        <div className="mx-auto mt-6 max-w-md rounded-card border border-brand-600 p-6 ring-1 ring-brand-600" data-testid="pricing">
          <div className="text-sm font-semibold text-brand-700">14일 무료 체험</div><div className="mt-1 text-4xl font-bold">0원</div><div className="text-sm text-ink-3">14일 동안 모든 기능 · 체험이 끝나면 요금제를 고릅니다</div>
          <ul className="mt-4 space-y-1.5 text-left text-sm">{['업무·일정·캘린더·메신저·결재·자료실 전부', '영업 공간은 상담 후 사용 · 마케팅은 판매 준비 중', 'ai'].map((x) => <li key={x} className="flex gap-1.5"><Check className="mt-0.5 size-4 text-green-600" />{x === 'ai' ? <LandingAiLine /> : x}</li>)}</ul>
          <Link href="/signup" className="mt-5 inline-flex items-center gap-1.5 rounded-input bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-700" data-track="start-pricing">14일 무료 체험 신청<ArrowRight className="size-4" /></Link>
        </div>
        <LandingWorkPrice />
        <p className="mt-3 text-xs text-ink-3">영업은 상담 후 견적입니다. 마케팅은 판매 준비 중입니다. 더 큰 저장 공간·AI 한도도 아래로 문의해 주세요.</p>
      </section>
      {/* 앱 다운로드 */}
      <section id="app" className="bg-slate-50 py-12">
        <div className="mx-auto max-w-6xl px-4 text-center"><h2 className="text-2xl font-bold">앱으로도</h2><p className="mt-1 text-sm text-ink-2">푸시 알림·음성 등록·바탕화면 위젯은 앱에서. 계정은 웹과 같습니다.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2" data-testid="landing-stores">
            {PLAY ? <a href={PLAY} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[48px] items-center gap-2 rounded-input bg-ink px-5 py-3 font-semibold text-white" data-track="play">Google Play</a>
              : <span className="inline-flex min-h-[48px] items-center rounded-input border border-line px-5 py-3 text-sm text-ink-2">Google Play 심사 중</span>}
            {APPSTORE ? <a href={APPSTORE} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[48px] items-center gap-2 rounded-input bg-ink px-5 py-3 font-semibold text-white" data-track="appstore">App Store</a>
              : <span className="inline-flex min-h-[48px] items-center rounded-input border border-line px-5 py-3 text-sm text-ink-2" data-testid="appstore-soon">App Store 준비 중</span>}
          </div>
          <p className="mt-3 text-sm text-ink-2">직원에게는 이 주소 하나만 알려 주세요 — <a href={APP_GET_PATH} className="font-semibold text-brand-700 underline" data-testid="landing-app-page">{SITE.replace(/^https?:\/\//, '')}{APP_GET_PATH}</a> (PC 에서는 QR)</p></div>
      </section>
      {/* 문의 */}
      <section id="contact" className="mx-auto max-w-6xl px-4 py-12 text-center" data-testid="landing-contact">
        <h2 className="text-2xl font-bold">문의</h2><p className="mt-1 text-sm text-ink-2">도입 상담·요금·기능 요청은 메일로 보내 주세요. 영업일 하루 안에 답합니다.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <a href={`mailto:${CONTACT_MAIL}?subject=${encodeURIComponent('워크인 문의')}`} className="inline-flex min-h-[48px] items-center gap-2 rounded-input bg-brand-600 px-5 py-3 font-semibold text-white" data-track="mail"><Mail className="size-4" />{CONTACT_MAIL}</a>
          {process.env.COMPANY_PHONE && <a href={`tel:${process.env.COMPANY_PHONE.replace(/[^0-9+]/g, '')}`} className="inline-flex min-h-[48px] items-center gap-2 rounded-input border border-line px-5 py-3 font-semibold" data-track="tel" data-testid="landing-tel"><Phone className="size-4" />{process.env.COMPANY_PHONE}</a>}
        </div>
      </section>
      <BizFooter />
    </div>
  );
}
