import Link from 'next/link';
import { AuthCard } from '@/components/AuthCard';

const LABEL: Record<string, string> = { kakao: '카카오', naver: '네이버', google: 'Google', apple: 'Apple' };

/** #1176 합류 신청 뒤 안내(메일 확인 · 소셜 신청 · 오류) · #214 다른 로그인 방법은 가입 뒤 '로그인 연결'에서(새로 신청하지 않음) */
export default async function JoinSent({ searchParams }: { searchParams: Promise<{ verified?: string; via?: string; c?: string; error?: string }> }) {
  const q = await searchParams;
  const company = String(q.c ?? '').slice(0, 60);
  const via = LABEL[String(q.via ?? '')];
  return (
    <AuthCard member title={q.error ? '확인하지 못했습니다' : '합류 신청을 보냈습니다'}>
      <div className="space-y-3 text-sm" data-testid="join-sent">
        {q.error ? <p className="text-red-700" role="alert">{String(q.error).slice(0, 200)}</p>
          : q.verified ? <p>메일 확인이 끝났습니다. {company ? <b>{company}</b> : '회사'} 관리자에게 합류 신청이 갔습니다 — 승인되면 메일로 알려 드리고, 그때부터 로그인할 수 있습니다.</p>
          : <p>{via ? `${via}로 ` : ''}합류 신청을 보냈습니다. 회사 관리자가 승인하면 메일로 알려 드리고, 신청한 {via ?? '소셜'} 계정으로 로그인할 수 있습니다.</p>}
        {!q.error && <p className="text-xs text-ink-3" data-testid="join-sent-link-note">신청은 한 번이면 됩니다 — 다른 방법(이메일·다른 소셜)으로 다시 신청하지 마세요. 다른 로그인 방법은 승인 뒤 로그인해서 설정 › 로그인 연결에서 추가합니다.</p>}
        <Link href="/login" className="inline-block font-medium text-brand-700 underline">로그인 화면으로</Link>
      </div>
    </AuthCard>
  );
}
