import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowRight, Check } from 'lucide-react';
import { BizFooter } from '@/components/BizFooter';
import { LandingEvents } from '@/components/LandingEvents';
import { LandingHeader } from '@/components/LandingHeader';
import { BrowserFrame, PhoneFrame } from '@/components/landing/DeviceFrames';
import { conversionTags } from '@/lib/conversionTags';
import { LANDING_PAGES, SITE, WORK_PRICE, landingBySlug } from '@/lib/landingPages';

/**
 * #627(대표 10/25 20:05 ①, SEO_AUDIT 2-1 '핵심 키워드 5개 모두 해당 페이지 없음'): 검색어별 소개 페이지 — 중소기업 업무관리 · 전자결재 · 협업툴.
 * 글·FAQ 는 src/lib/landingPages.ts(실제 기능만). 309차: 한글은 낱말 단위 줄바꿈(break-keep, '블로/그'·'넘깁니/다' 쪼개짐) + 제목 줄 길이 고르게(text-balance). 홈과 같은 머리·하단, 가입 버튼 이벤트(data-track)는 LandingEvents 가 받는다.
 */
export const dynamic = 'force-dynamic'; // 하단 사업자 정보가 요청 때 운영 설정을 읽음(BizFooter connection())

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const p = landingBySlug((await params).slug);
  if (!p) return { title: '워크인' };
  const url = `${SITE}/landing/${p.slug}`;
  return {
    title: p.title, description: p.description, metadataBase: new URL(SITE), alternates: { canonical: `/landing/${p.slug}` }, robots: { index: true, follow: true },
    openGraph: { type: 'website', url, siteName: '워크인', title: p.title, description: p.description, locale: 'ko_KR', images: [{ url: '/landing/og.png', width: 1200, height: 630, alt: '워크인 — 업무·영업·마케팅 한 화면' }] },
    twitter: { card: 'summary_large_image', title: p.title, description: p.description, images: ['/landing/og.png'] },
  };
}

export default async function LandingPage({ params }: Params) {
  const p = landingBySlug((await params).slug);
  if (!p) notFound();
  const tags = await conversionTags().catch(() => null);
  const url = `${SITE}/landing/${p.slug}`;
  const ld = {
    '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebPage', name: p.title, url, description: p.description, inLanguage: 'ko', isPartOf: { '@type': 'WebSite', name: '워크인', url: SITE } },
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: '워크인', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name: p.keyword, item: url }] },
      { '@type': 'FAQPage', mainEntity: p.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    ],
  };
  const others = LANDING_PAGES.filter((x) => x.slug !== p.slug);
  return (
    <div className="min-h-screen bg-white text-ink" data-testid="landing-page">
      <LandingEvents ga4={tags?.ga4} ads={tags?.googleAds} naverWa={tags?.naverWa} page={p.slug} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <LandingHeader />
      {/* 대표 12/29 디자인 다시 만들기: 화면 그림은 창·휴대폰 틀 안에 온전히(예전엔 위쪽이 머리 구역 밑으로 들어가 잘려 보였음) — 홈과 같은 틀·같은 끝맺음 */}
      <section className="bg-brand-50">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:py-16 lg:grid-cols-12 lg:gap-8">
          <div className="lg:col-span-6">
            <p className="text-sm font-semibold text-brand-700">{p.keyword}</p>
            <h1 className="mt-2 text-balance text-[32px] font-extrabold leading-[1.22] tracking-tight sm:text-[40px]" data-testid="landing-h1">{p.h1}</h1>
            <p className="mt-4 text-base leading-7 text-ink-2 sm:text-[17px]">{p.intro}</p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link href="/signup" className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-input bg-brand-600 px-7 py-3 text-base font-semibold text-white hover:bg-brand-700" data-track={`start-${p.slug}`} data-testid="landing-page-start">14일 무료 체험 신청<ArrowRight className="size-4" aria-hidden /></Link>
              <Link href="/" className="inline-flex min-h-[52px] items-center justify-center rounded-input border border-brand-600/30 bg-white px-7 py-3 text-base font-semibold text-brand-800 hover:bg-brand-100">워크인 소개 보기</Link>
            </div>
            <p className="mt-4 text-sm text-ink-2">웹과 휴대폰 앱, 같은 계정으로 씁니다.</p>
          </div>
          <div className="lg:col-span-6">
            <BrowserFrame shot={p.image} eager className="hidden md:block" />
            <PhoneFrame shot={p.phone} eager className="mx-auto w-full max-w-[250px] md:hidden" />
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 py-16 sm:py-20">
        <div className="grid gap-10 md:grid-cols-3 md:gap-8" data-testid="landing-sections">
          {p.sections.map((s) => (
            <article key={s.title} className="min-w-0 border-t-2 border-brand-600 pt-5">
              <h2 className="text-xl font-bold tracking-tight">{s.title}</h2>
              <p className="mt-2 text-[15px] leading-6 text-ink-2">{s.body}</p>
              <ul className="mt-4 space-y-2 text-[15px] leading-6">{s.points.map((x) => <li key={x} className="flex gap-2"><Check className="mt-1 size-4 shrink-0 text-brand-600" aria-hidden /><span className="min-w-0">{x}</span></li>)}</ul>
            </article>
          ))}
        </div>
      </section>
      <section className="bg-slate-50 py-16 sm:py-20">
        <div className="mx-auto max-w-3xl px-4">
          <h2 className="text-[28px] font-bold leading-9 tracking-tight">자주 묻는 질문</h2>
          <dl className="mt-6 divide-y divide-line rounded-card border border-line bg-white" data-testid="landing-faq">{p.faq.map(([q, a]) => (
            <div key={q} className="p-5"><dt className="text-[17px] font-semibold">{q}</dt><dd className="mt-2 text-[15px] leading-6 text-ink-2">{a}</dd></div>
          ))}</dl>
        </div>
      </section>
      {/* 대표 12/29 가입 화면 점검: 끝맺음 글을 실제 가입·요금대로 — 이메일 또는 구글·카카오·네이버 계정 · 승인제(24시간 안 연락) · 공개된 업무 요금 · 영업·마케팅 공간은 상담 뒤('모든 기능'·'이메일만으로'·'요금은 문의'는 사실과 달랐음) */}
      <section className="bg-brand-800 text-white" data-testid="landing-page-final">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:py-20">
          <h2 className="text-[30px] font-extrabold leading-10 tracking-tight sm:text-[40px] sm:leading-[1.2]">14일 동안 먼저 써 보세요</h2>
          <p className="mt-3 max-w-xl text-[17px] leading-7 text-brand-100">이메일이나 구글·카카오·네이버 계정으로 신청하면 24시간 안에 연락드리고, 승인되면 그때부터 14일 동안 씁니다. 직원은 링크 하나로 초대합니다.</p>
          <p className="mt-2 max-w-xl text-sm leading-6 text-brand-100">체험 뒤에는 {WORK_PRICE}입니다. 영업·마케팅 공간은 상담 뒤에 엽니다.</p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link href="/signup" className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-input bg-white px-7 py-3 text-base font-semibold text-brand-800 hover:bg-brand-50" data-track={`start-${p.slug}-bottom`}>14일 무료 체험 신청<ArrowRight className="size-4" aria-hidden /></Link>
            <Link href="/#contact" className="inline-flex min-h-[52px] items-center justify-center rounded-input border border-white/40 px-7 py-3 text-base font-semibold text-white hover:bg-white/10">문의하기</Link>
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 py-10">
        <h2 className="text-sm font-semibold text-ink-2">다른 기능도 보기</h2>
        <nav aria-label="다른 기능 소개" className="mt-3 flex flex-wrap gap-2 text-sm" data-testid="landing-others">
          {others.map((o) => <Link key={o.slug} href={`/landing/${o.slug}`} className="inline-flex min-h-[40px] items-center rounded-full border border-line px-4 text-ink-2 hover:border-brand-600 hover:text-brand-700">{o.keyword}</Link>)}
          <Link href="/" className="inline-flex min-h-[40px] items-center rounded-full border border-line px-4 text-ink-2 hover:border-brand-600 hover:text-brand-700">워크인 전체 소개</Link>
        </nav>
      </section>
      <BizFooter />
    </div>
  );
}
