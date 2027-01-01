import Link from 'next/link';
import type { Metadata } from 'next';
import { LandingEvents } from '@/components/LandingEvents';
import { LandingAiLine } from '@/components/LandingAiLine';
import { LandingWorkPrice } from '@/components/LandingWorkPrice';
import { IntroMailForm } from '@/components/IntroMailForm';
import { introMailSender } from '@/lib/introMail';
import { BizFooter } from '@/components/BizFooter';
import { LandingHeader } from '@/components/LandingHeader';
import { conversionTags } from '@/lib/conversionTags';
import { LANDING_PAGES, SITE } from '@/lib/landingPages';
import { APP_GET_PATH, PLAY_URL } from '@/lib/storeLinks';
import { appStoreUrl } from '@/lib/appStore';
import { AppGetBar } from '@/components/AppGetBar';
import { BrowserFrame, PhoneFrame, ShotPanel } from '@/components/landing/DeviceFrames';
import { SpaceTabs } from '@/components/landing/SpaceTabs';
import { SHOTS, type Shot } from '@/lib/landingShots';
import { ArrowRight, BellRing, Check, ClipboardCheck, Download, FolderOpen, LayoutGrid, Mail, MessageSquare, MessageSquareText, Mic, Phone, Stamp, Users } from 'lucide-react';

/**
 * 워크인 소개 사이트(대표 10/20 16:45): work-in.dev 루트(로그인 전) — 로그인하면 홈(middleware). 앱은 로그인 화면.
 * 대표 12/29 '화면이 그대로 노출되고 잘려 있음 · 전체 디자인 디벨롭': 화면 그림은 창·휴대폰 틀 안에 온전히(src/components/landing), 첫 화면은 짙은 청록 단색 + 왼쪽 글·오른쪽 그림,
 *   세 공간은 앱의 공간 전환 단추 모양 탭, 끝맺음은 신청 띠(문의 포함). 시험이 보는 표시(data-testid·data-track·구역 id)는 그대로.
 * H1 "업무도, 영업도, 마케팅도 한 화면에서" · 14일 무료 체험(#466 대표 결정 10/23 — 5명 무료 폐지) · [14일 무료 체험 신청]/[앱 다운로드] · 세 공간 소개 · AI 비서 · 도입 3단계 · 요금(14일 체험) · 문의 · 푸터(개인정보·계정 삭제·운영사) · JSON-LD·OG · UTM·sign_up/CompleteRegistration/tel 이벤트 · 390px.
 */
// #627: 주소(호스트)는 src/lib/landingPages SITE 하나로(NEXT_PUBLIC_SITE_URL, 기본 www) — 도메인 방향(apex → www)은 Vercel 설정
// 대표 11/19: Google Play 는 출시됨 → 공개 주소를 코드 기본값으로(환경 변수로 바꿀 수 있음). App Store 는 아직 — 주소가 생기면 env 로
const PLAY = PLAY_URL; // 주소는 src/lib/storeLinks 한 곳(앱 받기 화면·휴대폰 띠와 같이 씀) · App Store 는 #1177 공개 조회
const CONTACT_MAIL = 'dagym-in@naver.com';
const TITLE = '워크인 — 중소기업 업무관리·전자결재·협업툴을 한 화면에서'; // #627: 검색어(업무관리·전자결재·협업툴)를 제목에, H1 은 대표 문구 그대로
const DESC = '업무·일정·메신저·전자결재와 영업·마케팅까지 한 화면에서. 중소기업 업무관리·협업툴, 14일 무료 체험. 웹·휴대폰 앱.';
export const metadata: Metadata = {
  title: TITLE, description: DESC, metadataBase: new URL(SITE), alternates: { canonical: '/' }, robots: { index: true, follow: true },
  openGraph: { type: 'website', url: SITE, siteName: '워크인', title: TITLE, description: DESC, locale: 'ko_KR', images: [{ url: '/landing/og.png', width: 1200, height: 630, alt: '워크인 — 업무·영업·마케팅 한 화면' }] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESC, images: ['/landing/og.png'] },
};

// 첫 화면 아래 한 줄 사실 — '음성 등록' 낱말은 시험(audit-1023)이 확인
// 대표 12/31 'AI 대화 기본 꺼짐': AI 비서와의 대화는 운영사가 켠 회사만 → 이 화면의 AI 문구는 처음부터 되는 것(음성 등록·글과 파일로 업무 채우기·메일과 문자 초안)만 말하고, 대화는 '상담 뒤에 켜 드립니다'
const FACTS: [typeof Mic, string, string][] = [
  [Mic, '음성 등록', '“금요일까지 견적 보내기” 말하면 업무로'],
  [BellRing, '정확한 알림', '앱과 웹에서 정한 시간에 울림'],
  [Users, '권한·부서', '부서와 팀에 맞춰 보는 범위 설정'],
  [MessageSquareText, 'AI 업무 채우기', '글과 파일을 읽고 마감·할 일 정리'],
];
// 대표 11/19 "화상 기능이나 자료실 기능, AI 기능 등 각 주요 기능을 홍보 사이트와 네비게이션에 추가" — 문구는 docs/landing-store-copy-draft-1120.md(로컬 검수 11/20 통과).
// 화상회의는 지금 '우리 회사만' 켜져 있어 넣지 않았다. 그림은 가상 회사(하늘솔루션) 자료로 찍은 실제 화면(tests/e2e/landing-shots.mjs).
const FEATURES: { key: string; icon: typeof Mic; name: string; t: string; d: string; shot?: Shot; small?: Shot; href?: string; go?: string }[] = [
  { key: 'library', icon: FolderOpen, name: '자료실', t: '회사 파일을 한곳에, 찾기 쉽게', d: '폴더마다 볼 수 있는 사람을 정하고, PDF·한글·엑셀은 본문까지 검색됩니다. 문서는 워크인 안에서 동료와 함께 씁니다.', shot: SHOTS.library, small: SHOTS.libraryM },
  { key: 'approvals', icon: Stamp, name: '결재', t: '휴가·지출을 양식대로', d: '회사 양식으로 올리면 결재선을 따라 차례로 승인됩니다. 승인된 휴가는 캘린더에 자동으로 들어갑니다.', shot: SHOTS.approvals, small: SHOTS.approvalsM },
  { key: 'messages', icon: MessageSquare, name: '메시지', t: '업무 이야기는 업무 옆에서', d: '1:1·그룹 대화에 사진·파일을 함께 보내고, 업무 상세의 [대화]에서 그 업무 이야기를 바로 이어 갑니다.', shot: SHOTS.messages, small: SHOTS.messagesM },
  { key: 'check', icon: ClipboardCheck, name: '점검', t: '매장·시설 점검을 기준대로', d: '무엇을 보고 어떤 상태가 양호인지 사진과 함께 정해 두고, 돌면서 양호·보완 필요를 누릅니다. 보완 필요는 담당자 업무로 넘어가고 조치 뒤 확인합니다.', shot: SHOTS.check, small: SHOTS.checkM },
  { key: 'ai', icon: MessageSquareText, name: 'AI 업무 채우기', t: '편하게 적으면 업무가 됩니다', d: '말하거나 적은 글, 올린 파일을 읽고 업무 이름·마감·할 일을 채우고, 업무 메일·문자 초안도 써 줍니다. 등록하거나 보내는 것은 사람이 누릅니다.', href: '#ai', go: 'AI 기능 자세히' },
  { key: 'spaces', icon: LayoutGrid, name: '영업·마케팅 공간', t: '상담 후 여는 공간', d: '영업과 마케팅은 상담으로 회사에 맞게 설정한 뒤 열어 드립니다. 안 쓰는 회사는 업무 공간만 씁니다.', href: '#spaces', go: '세 공간 보기' },
];
const STEPS = [['체험 신청 1분', '이메일이나 구글·카카오·네이버 계정으로 신청하면 24시간 안에 연락드리고, 승인되면 14일 동안 체험합니다.'], ['직원 초대', '링크 하나로 초대합니다. 부서·팀과 권한은 소속에 따라 자동으로 정해집니다.'], ['공간 넓히기', '영업·마케팅 공간은 필요할 때 상담을 신청하면 열어 드립니다. 안 쓰는 회사는 업무만 씁니다.']];
const AI_DEMO = [['금요일까지 거래처 견적 비교해서 정리', '업무 이름 “거래처 견적 비교 정리”, 마감 금요일로 칸을 채웠습니다. 확인하고 저장하면 등록됩니다.'], ['행사 준비 안내문.pdf 올리기', '파일을 읽고 업무 설명과 할 일 목록을 채웠습니다. 필요 없는 줄은 지우고 저장하세요.'], ['이 업무로 거래처에 보낼 메일 초안', '제목과 본문 초안을 썼습니다. 내용을 고친 뒤 [보내기]는 직접 누르세요.']];

// 단추 모양(소개 사이트 공통): 주 단추 · 어두운 바탕 위 주 단추 · 어두운 바탕 위 보조 단추
const BTN = 'inline-flex min-h-[52px] items-center justify-center gap-2 rounded-input px-7 py-3 text-base font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
const BTN_MAIN = BTN + ' bg-brand-600 text-white hover:bg-brand-700 focus-visible:outline-brand-600';
const BTN_ON_DARK = BTN + ' bg-white text-brand-800 hover:bg-brand-50 focus-visible:outline-white';
const BTN_GHOST_DARK = BTN + ' border border-white/40 text-white hover:bg-white/10 focus-visible:outline-white';
const H2 = 'text-[28px] font-bold leading-9 tracking-tight sm:text-4xl sm:leading-[1.2]';
const LEAD = 'mt-3 max-w-2xl text-base leading-7 text-ink-2 sm:text-[17px]';

export default async function Welcome() {
  const APPSTORE = await appStoreUrl(); // #1177
  const introSender = introMailSender();
  const tags = await conversionTags().catch(() => null); // #627: 소개 화면 측정 ID(플랫폼 운영 저장값 > 빌드 값)
  const ld = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebSite', name: '워크인', url: SITE, inLanguage: 'ko' },
      // SEO_AUDIT 2-1: 주소·전화 없음 → 운영 설정 값이 있을 때만(값은 저장소에 쓰지 않음)
      { '@type': 'Organization', name: '워크인', url: SITE, logo: `${SITE}/icon-1024.png`, email: CONTACT_MAIL, ...(process.env.COMPANY_PHONE ? { telephone: process.env.COMPANY_PHONE } : {}), ...(process.env.COMPANY_ADDRESS ? { address: process.env.COMPANY_ADDRESS } : {}),
        contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: CONTACT_MAIL, availableLanguage: 'ko' } },
      { '@type': 'SoftwareApplication', name: '워크인', applicationCategory: 'BusinessApplication', operatingSystem: 'Web, Android, iOS', url: SITE, description: DESC,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW', name: '14일 무료 체험', description: '14일 무료 체험 — 체험 뒤 업무 요금은 인원 구간별 정액(부가세 포함), 영업·마케팅은 상담 후 견적' }, featureList: '업무·일정·메신저·결재, 영업(리드·입찰·제안·계약), 마케팅(시안 승인·자동 제작·광고), 음성 등록·AI 업무 채우기' },
    ],
  };
  return (
    <div className="min-h-screen bg-white text-ink" data-testid="landing">
      <LandingEvents ga4={tags?.ga4} ads={tags?.googleAds} naverWa={tags?.naverWa} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <AppGetBar appstore={!!APPSTORE} />
      <LandingHeader home />

      {/* 첫 화면: 짙은 청록 단색(스토어 그림과 같은 바탕) — 왼쪽 글, 오른쪽에 틀에 넣은 화면. 그림은 구역 안에 온전히 들어간다 */}
      <section className="bg-brand-800 text-white" data-testid="landing-hero">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:py-16 lg:grid-cols-12 lg:gap-8 lg:py-20">
          <div className="lg:col-span-5">
            <h1 className="text-[length:clamp(26px,8.9vw,34px)] font-extrabold leading-[1.18] tracking-[-0.03em] sm:text-5xl sm:leading-[1.15] lg:text-[40px] xl:text-[46px]" data-testid="landing-title"><span className="whitespace-nowrap">업무도, 영업도, 마케팅도</span> <span className="whitespace-nowrap">한 화면에서</span></h1>
            <p className="mt-5 max-w-xl text-[17px] leading-7 text-brand-100 [text-wrap:pretty]">직원은 업무와 일정을, 영업팀은 리드와 입찰을, 마케팅은 시안 승인과 광고를 한 계정에서 봅니다. 회사에 필요한 공간만 켜서 씁니다.</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link href="/signup" className={BTN_ON_DARK} data-testid="landing-start" data-track="start">14일 무료 체험 신청<ArrowRight className="size-4" aria-hidden /></Link>
              <a href={APP_GET_PATH} className={BTN_GHOST_DARK} data-testid="landing-app" data-track="app">앱 다운로드<Download className="size-4" aria-hidden /></a>
            </div>
            <ul className="mt-6 flex flex-col gap-2 text-sm text-brand-100 sm:flex-row sm:flex-wrap sm:gap-x-6">
              {['신청 1분, 24시간 안에 연락', '웹과 휴대폰 앱, 같은 계정'].map((x) => <li key={x} className="flex items-center gap-1.5"><Check className="size-4 shrink-0 text-brand-300" aria-hidden />{x}</li>)}
            </ul>
          </div>
          <div className="lg:col-span-7">
            {/* PC: 창 틀 하나를 크게 · 휴대폰 폭: 휴대폰 틀만(PC 화면을 줄여 보여 주지 않음) — 틀끼리 겹치지 않는다 */}
            <BrowserFrame shot={SHOTS.home} eager className="hidden md:block" />
            <PhoneFrame shot={SHOTS.phoneTasks} eager className="mx-auto w-full max-w-[260px] md:hidden" />
          </div>
        </div>
      </section>

      {/* 한 줄 사실 */}
      <section className="border-b border-line">
        <ul className="mx-auto grid max-w-6xl grid-cols-2 gap-x-4 gap-y-6 px-4 py-8 lg:grid-cols-4 lg:divide-x lg:divide-line lg:gap-x-0">
          {FACTS.map(([I, t, d]) => (
            <li key={t} className="flex min-w-0 gap-3 lg:px-6 lg:first:pl-0 lg:last:pr-0"><I className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden /><div className="min-w-0"><div className="font-semibold">{t}</div><div className="mt-0.5 text-sm leading-5 text-ink-2">{d}</div></div></li>))}
        </ul>
      </section>

      {/* 세 공간 — 앱의 공간 전환 단추를 그대로 */}
      <section id="spaces" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:py-24">
        <h2 className={H2}>세 공간, 한 계정</h2>
        <p className={LEAD}>업무는 바로 쓰고, 영업과 마케팅은 상담 후 엽니다. 공간을 바꾸면 메뉴와 화면 색이 그 공간에 맞게 바뀝니다. 아래 단추를 눌러 보세요.</p>
        <div className="mt-8"><SpaceTabs /></div>
      </section>

      {/* 자주 쓰는 기능 — 업무 공간에 처음부터 들어 있는 것 */}
      <section id="features" className="scroll-mt-20 bg-slate-50 py-16 sm:py-24" data-testid="landing-features">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className={H2}>자주 쓰는 기능</h2>
          <p className={LEAD}>업무 공간에 처음부터 들어 있습니다. 따로 설치하거나 다른 서비스에 가입하지 않습니다.</p>
          <div className="mt-10 grid gap-x-8 gap-y-12 md:grid-cols-2">{FEATURES.filter((f) => f.shot).map((f) => (
            <article key={f.key} className="min-w-0" data-testid={`landing-feature-${f.key}`}>
              <div className="flex items-center gap-2 text-sm font-semibold text-brand-700"><f.icon className="size-4 shrink-0" aria-hidden />{f.name}</div>
              <h3 className="mt-1.5 text-2xl font-bold tracking-tight">{f.t}</h3>
              <p className="mt-2 text-[15px] leading-6 text-ink-2 md:min-h-[72px]">{f.d}</p>
              <ShotPanel shot={f.shot!} small={f.small} className="mt-5" />
            </article>))}</div>
          <div className="mt-12 grid gap-4 md:grid-cols-2">{FEATURES.filter((f) => !f.shot).map((f) => (
            <article key={f.key} className="flex min-w-0 gap-4 rounded-card border border-line bg-white p-5" data-testid={`landing-feature-${f.key}`}>
              <span className="flex size-10 shrink-0 items-center justify-center rounded-input bg-brand-50 text-brand-700"><f.icon className="size-5" aria-hidden /></span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-brand-700">{f.name}</div>
                <h3 className="mt-0.5 text-lg font-bold">{f.t}</h3>
                <p className="mt-1.5 text-[15px] leading-6 text-ink-2">{f.d}</p>
                {f.href && <a href={f.href} className="mt-3 inline-flex min-h-[36px] items-center font-semibold text-brand-700 underline decoration-brand-600/40 underline-offset-4 hover:decoration-brand-700">{f.go}</a>}
              </div>
            </article>))}</div>
          <div className="mt-12 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            <Link href="/signup" className={BTN_MAIN} data-track="start-features">14일 무료 체험 신청<ArrowRight className="size-4" aria-hidden /></Link>
            {/* 대표 12/29 가입 화면 점검: 승인제(신청 → 24시간 안 연락 → 승인되면 시작)라 '신청하면 바로'는 사실과 다름 — 업무 공간은 상담 없이 신청만으로, 라는 뜻은 그대로 */}
            <p className="text-[15px] text-ink-2">14일 무료 체험으로 먼저 써 보세요. 업무 공간은 상담 없이 신청만 하면 되고, 승인되면 바로 씁니다.</p>
          </div>
        </div>
      </section>

      {/* AI 기능 — 대표 12/31: 예시는 대화가 아니라 처음부터 되는 업무 채우기·초안 */}
      <section id="ai" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:py-24" data-testid="landing-ai">
        <div className="grid items-center gap-10 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <h2 className={H2}>말이나 파일로 업무 칸을 채웁니다</h2>
            <p className={LEAD}>편하게 적은 글과 올린 파일을 읽고 업무 이름·마감·할 일을 정리합니다. 메일·문자는 초안까지만 쓰고, 보내는 것은 사람이 누릅니다. 묻고 답하는 AI 대화는 상담 뒤에 켜 드립니다.</p>
            <ul className="mt-6 space-y-2.5 text-[15px] leading-6">{['음성으로 업무 등록, 글·파일로 업무 이름·마감·할 일 채우기', '업무 내용으로 메일·문자 초안 쓰기', '영업 공간(상담 후) — 입찰 공고문에서 참가자격 읽기', '마케팅 공간(상담 후) — 원고·시안 제작 후 승인함으로'].map((x) => <li key={x} className="flex gap-2"><Check className="mt-1 size-4 shrink-0 text-brand-600" aria-hidden /><span className="min-w-0">{x}</span></li>)}</ul>
            <p className="mt-6 border-l-2 border-brand-600 pl-4 text-[15px] leading-6 text-ink-2">회사 자료는 AI 학습에 쓰이지 않습니다. 사용량은 회사·사람별로 한도를 두고, 사용에 동의한 사람만 씁니다.</p>
          </div>
          <div className="lg:col-span-6">
            <div className="space-y-4 rounded-card bg-slate-50 p-5 ring-1 ring-line sm:p-7" aria-label="AI 업무 채우기 예시"><p className="text-sm font-semibold text-ink-2">업무 등록·초안 쓰기 예시</p>{AI_DEMO.map(([q, a]) => (
              <div key={q} className="space-y-2"><p className="ml-auto w-fit max-w-[85%] rounded-card rounded-br-sm bg-brand-600 px-4 py-2.5 text-[15px] leading-6 text-white">{q}</p><p className="w-fit max-w-[92%] rounded-card rounded-bl-sm border border-line bg-white px-4 py-2.5 text-[15px] leading-6">{a}</p></div>))}</div>
          </div>
        </div>
      </section>

      {/* 휴대폰 앱 */}
      <section id="app" className="scroll-mt-20 bg-brand-50 py-16 sm:py-24">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <h2 className={H2}>휴대폰에서도 같은 계정으로</h2>
            <p className={LEAD}>푸시 알림·음성 등록·바탕화면 위젯은 앱에서 씁니다. 계정과 자료는 웹과 같습니다.</p>
            <div className="mt-7 flex flex-wrap gap-2" data-testid="landing-stores">
              {PLAY ? <a href={PLAY} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[52px] items-center gap-2 rounded-input bg-ink px-6 py-3 font-semibold text-white hover:bg-slate-700" data-track="play">Google Play</a>
                : <span className="inline-flex min-h-[52px] items-center rounded-input border border-line bg-white px-6 py-3 text-sm text-ink-2">Google Play 준비 중</span>}
              {APPSTORE ? <a href={APPSTORE} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[52px] items-center gap-2 rounded-input bg-ink px-6 py-3 font-semibold text-white hover:bg-slate-700" data-track="appstore">App Store</a>
                : <span className="inline-flex min-h-[52px] items-center rounded-input border border-line bg-white px-6 py-3 text-sm text-ink-2" data-testid="appstore-soon">App Store 준비 중</span>}
            </div>
            <p className="mt-5 text-[15px] leading-6 text-ink-2">직원에게는 이 주소 하나만 알려 주세요. PC 에서 열면 QR 이 나옵니다.</p>
            <p className="mt-1"><a href={APP_GET_PATH} className="whitespace-nowrap text-lg font-semibold text-brand-700 underline decoration-brand-600/40 underline-offset-4" data-testid="landing-app-page">{SITE.replace(/^https?:\/\//, '')}{APP_GET_PATH}</a></p>
          </div>
          <div className="lg:col-span-7">
            {/* 휴대폰 폭: 2대를 온전히(옆으로 넘기다 잘려 보이지 않게) · 그 위: 3대 나란히 */}
            <div className="grid grid-cols-2 items-end gap-3 sm:gap-5 md:grid-cols-3 md:gap-6">
              {[SHOTS.phoneHome, SHOTS.phoneMessages, SHOTS.phoneApprovals].map((s, i) => <PhoneFrame key={s.src} shot={s} className={i === 1 ? 'md:mb-10' : i === 2 ? 'hidden md:block' : ''} />)}
            </div>
          </div>
        </div>
      </section>

      {/* 도입 3단계 */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:py-20">
        <h2 className={H2}>도입은 세 단계</h2>
        <ol className="mt-10 grid gap-8 md:grid-cols-3 md:gap-6" data-testid="landing-steps">{STEPS.map(([t, d], i) => (
          <li key={t} className="relative border-t-2 border-brand-600 pt-5">
            <span className="text-sm font-bold text-brand-700 tabular-nums">{i + 1}단계</span>
            <div className="mt-1 text-xl font-bold">{t}</div>
            <p className="mt-2 text-[15px] leading-6 text-ink-2">{d}</p>
          </li>))}</ol>
        <div className="mt-10"><Link href="/signup" className={BTN_MAIN} data-track="start-steps">14일 무료 체험 신청<ArrowRight className="size-4" aria-hidden /></Link></div>
      </section>

      {/* 요금: 14일 무료 체험(#466) · 체험 뒤 업무 요금표만 공개(영업·마케팅은 상담 후 견적) · 마케팅 체험 시안 한 줄(D-58) — 카드 안에는 요금제 이름을 쓰지 않는다 */}
      <section id="pricing" className="scroll-mt-20 bg-slate-50 py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className={H2}>요금</h2>
          <p className={LEAD}>14일 동안 써 본 뒤 정합니다. 체험 뒤 업무 요금은 인원 구간별로 한 가지입니다.</p>
          <div className="mt-10 grid items-start gap-6 lg:grid-cols-2">
            <div className="rounded-card border-2 border-brand-600 bg-white p-6 sm:p-8" data-testid="pricing">
              <div className="font-semibold text-brand-700">14일 무료 체험</div>
              <div className="mt-2 text-5xl font-extrabold tracking-tight tabular-nums">0원</div>
              <div className="mt-2 text-[15px] text-ink-2">14일 동안 업무 공간 무료 · 체험이 끝나면 요금제를 고릅니다</div>
              <ul className="mt-6 space-y-2.5 text-[15px] leading-6">{['업무·일정·캘린더·메신저·결재·자료실 전부', '영업·마케팅 공간은 상담 후 사용', '마케팅 — 14일 체험 중 시안 3건 무료 · 이후 요금은 상담 후 안내', 'ai'].map((x) => <li key={x} className="flex gap-2" data-testid={x.startsWith('마케팅 —') ? 'pricing-mkt-trial' : undefined}><Check className="mt-1 size-4 shrink-0 text-brand-600" aria-hidden /><span className="min-w-0">{x === 'ai' ? <LandingAiLine /> : x}</span></li>)}</ul>
              <Link href="/signup" className={BTN_MAIN + ' mt-7 w-full sm:w-auto'} data-track="start-pricing">14일 무료 체험 신청<ArrowRight className="size-4" aria-hidden /></Link>
            </div>
            <div>
              <LandingWorkPrice />
              <p className="mt-4 text-sm leading-6 text-ink-2">영업·마케팅은 상담 후 견적입니다. 더 큰 저장 공간·AI 한도도 아래로 문의해 주세요.</p>
            </div>
          </div>
        </div>
      </section>

      {/* 끝맺음: 신청 + 문의 */}
      <section id="contact" className="scroll-mt-20 bg-brand-800 text-white" data-testid="landing-contact">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:py-20 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <h2 className="text-[30px] font-extrabold leading-10 tracking-tight sm:text-[40px] sm:leading-[1.2]">14일 동안 먼저 써 보세요</h2>
            <p className="mt-3 max-w-xl text-[17px] leading-7 text-brand-100">신청하면 24시간 안에 연락드립니다. 직원 초대와 처음 설정은 함께 봐 드립니다.</p>
            <div className="mt-7"><Link href="/signup" className={BTN_ON_DARK} data-track="start-final">14일 무료 체험 신청<ArrowRight className="size-4" aria-hidden /></Link></div>
          </div>
          <div className="lg:col-span-5 lg:border-l lg:border-white/20 lg:pl-10">
            <h3 className="text-lg font-bold">문의</h3>
            <p className="mt-1.5 text-[15px] leading-6 text-brand-100">도입 상담·요금·기능 요청은 {process.env.COMPANY_PHONE ? '메일이나 전화로 주세요' : '메일로 보내 주세요'}. 영업일 하루 안에 답합니다.</p>
            <div className="mt-5 flex flex-col gap-2.5">
              {process.env.COMPANY_PHONE && <a href={`tel:${process.env.COMPANY_PHONE.replace(/[^0-9+]/g, '')}`} className={BTN_GHOST_DARK + ' w-full'} data-track="tel" data-testid="landing-tel"><Phone className="size-4 shrink-0" aria-hidden />{process.env.COMPANY_PHONE}</a>}
              <a href={`mailto:${CONTACT_MAIL}?subject=${encodeURIComponent('워크인 문의')}`} className={BTN_GHOST_DARK + ' w-full'} data-track="mail"><Mail className="size-4 shrink-0" aria-hidden /><span className="min-w-0 break-all" data-break-ok>{CONTACT_MAIL}</span></a>
            </div>
          </div>
          {/* 대표 12/31: 소개 메일 1통(동의한 사람만) — 전송자 정보·메일 발송 설정이 없으면 보이지 않음 */}
          {introSender && <div className="min-w-0 lg:col-span-12"><IntroMailForm sender={introSender} /></div>}
        </div>
      </section>

      {/* #627: 검색어별 소개 페이지로 가는 안쪽 링크(SEO_AUDIT 2-1) — 시험이 링크 5개를 센다 */}
      <section className="mx-auto max-w-6xl px-4 py-10">
        <h2 className="text-sm font-semibold text-ink-2">기능별로 더 보기</h2>
        <nav aria-label="기능별 소개" className="mt-3 flex flex-wrap gap-2 text-sm" data-testid="landing-feature-links">
          {LANDING_PAGES.map((p) => <Link key={p.slug} href={`/landing/${p.slug}`} className="inline-flex min-h-[40px] items-center rounded-full border border-line px-4 text-ink-2 hover:border-brand-600 hover:text-brand-700">{p.keyword}</Link>)}
        </nav>
      </section>
      <BizFooter />
    </div>
  );
}
