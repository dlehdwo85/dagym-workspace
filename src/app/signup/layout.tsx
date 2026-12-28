import type { Metadata } from 'next';
import { BizFooter } from '@/components/BizFooter';
import { SITE } from '@/lib/landingPages';

// #627(SEO_AUDIT 2-1): 가입 화면 고유 제목·설명 + 링크 공유 미리보기(OG). 색인은 하지 않는다(루트 noindex 그대로)
const TITLE = '워크인 — 14일 무료 체험 신청';
const DESC = '이메일이나 구글·카카오·네이버 계정으로 체험을 신청하면 24시간 안에 연락드립니다. 승인되면 14일 동안 업무·일정·메신저·전자결재를 써 봅니다. 영업·마케팅 공간은 상담 뒤에 엽니다.';
export const metadata: Metadata = {
  title: TITLE, description: DESC, metadataBase: new URL(SITE), alternates: { canonical: '/signup' },
  openGraph: { type: 'website', url: `${SITE}/signup`, siteName: '워크인', title: TITLE, description: DESC, locale: 'ko_KR', images: [{ url: '/landing/og.png', width: 1200, height: 630, alt: '워크인 — 업무·영업·마케팅 한 화면' }] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESC, images: ['/landing/og.png'] },
};

/** 공개 화면 하단 사업자 정보(서버에서 운영 설정 값으로) */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}<BizFooter /></>;
}
