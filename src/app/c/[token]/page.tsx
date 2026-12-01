import type { Metadata } from 'next';
import { Mail, MessageSquare, Phone, UserPlus } from 'lucide-react';
import { cardImageUrl, cardUrl, loadCard, type BizCard } from '@/lib/bizCard';

export const dynamic = 'force-dynamic';

async function get(token: string): Promise<BizCard | null> { try { return await loadCard(token); } catch { return null; } }

/** 문자앱 미리보기(og:image) = 명함 그림 — 받는 사람 문자앱이 주소 아래에 명함을 그림으로 보여 줌 */
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const c = await get(token);
  if (!c) return { title: '명함', robots: { index: false, follow: false } };
  const title = `${c.name}${c.title ? ` ${c.title}` : ''} · ${c.company}`;
  const description = [c.mobile && `휴대폰 ${c.mobile}`, c.email].filter(Boolean).join(' · ') || c.company;
  const image = { url: cardImageUrl(token), width: 1200, height: 630, alt: `${title} 명함` };
  return { title, description, robots: { index: false, follow: false }, openGraph: { title, description, url: cardUrl(token), type: 'profile', images: [image] }, twitter: { card: 'summary_large_image', title, description, images: [image.url] } };
}

const tel = (s: string) => s.replace(/[^0-9+]/g, '');

/** 12/01 문자 명함 — 로그인 없이 보는 명함 화면(전화·문자·메일·연락처 저장) */
export default async function CardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await get(token);
  if (!c) return <main className="mx-auto min-h-dvh max-w-md bg-white px-4 py-16"><p className="text-center text-sm text-ink-2" data-testid="card-gone">명함을 찾을 수 없습니다. 보낸 분께 다시 요청해 주세요.</p></main>;
  const web = c.website ? (/^https?:\/\//.test(c.website) ? c.website : `https://${c.website}`) : null;
  const color = c.color ?? '#1e3a8a';
  const rows: [string, string | null, string | null][] = [['휴대폰', c.mobile, c.mobile ? `tel:${tel(c.mobile)}` : null], ['대표번호', c.companyPhone, c.companyPhone ? `tel:${tel(c.companyPhone)}` : null],
    ['팩스', c.fax, null], ['이메일', c.email, c.email ? `mailto:${c.email}` : null], ['홈페이지', c.website, web], ['주소', c.address, null]];
  const btn = 'flex flex-1 flex-col items-center gap-1 rounded-input border border-line px-2 py-2.5 text-xs font-medium text-ink hover:bg-slate-50';
  return (
    <main className="mx-auto min-h-dvh max-w-md bg-white px-4 py-8" data-testid="card-page">
      <section className="overflow-hidden rounded-card border border-line" style={{ borderTop: `6px solid ${color}` }}>
        <div className="p-5">
          <h1 className="text-2xl font-bold text-ink" data-testid="card-name">{c.name}{c.title && <span className="ml-2 text-base font-normal text-ink-2">{c.title}</span>}</h1>
          <p className="mt-1 font-semibold" style={{ color }} data-testid="card-company">{c.company}</p>
        </div>
        <dl className="space-y-1.5 border-t border-line px-5 py-4 text-sm">
          {rows.filter(([, v]) => v).map(([k, v, href]) => (
            <div key={k} className="flex gap-3"><dt className="w-16 shrink-0 text-ink-3">{k}</dt><dd className="min-w-0 break-words text-ink">{href ? <a href={href} className="underline-offset-2 hover:underline">{v}</a> : v}</dd></div>
          ))}
        </dl>
        {c.intro && <p className="border-t border-line px-5 py-3 text-xs text-ink-2">{c.intro}</p>}
      </section>
      <div className="mt-4 flex gap-2" data-testid="card-actions">
        {c.mobile && <a href={`tel:${tel(c.mobile)}`} className={btn}><Phone className="size-4" />전화</a>}
        {c.mobile && <a href={`sms:${tel(c.mobile)}`} className={btn}><MessageSquare className="size-4" />문자</a>}
        {c.email && <a href={`mailto:${c.email}`} className={btn}><Mail className="size-4" />메일</a>}
        <a href={`/api/public/card/${token}/vcf`} className={btn} data-testid="card-vcf"><UserPlus className="size-4" />연락처 저장</a>
      </div>
      <p className="mt-10 text-center text-[11px] text-ink-3">워크인(업무·일정 관리 서비스)으로 보낸 명함입니다</p>
    </main>
  );
}
