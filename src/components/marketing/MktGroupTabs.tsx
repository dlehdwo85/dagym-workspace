'use client';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useSession, isAdminRole } from '@/components/session';
import { cx } from '@/components/ui';
import { mktGroupOf, mktTabsFor, type MktTab } from './mktGroups';

const C = 'rgb(var(--brand-600))'; // 공간 색(대표 12/18 '배경과 버튼색 통일')
/** 자동 제작 화면의 옛 탭 testid(auto-tab-rules·studio·cards)를 그대로 — 시험·안내 문서가 이 이름을 씀 */
const legacyId = (href: string) => { const [p, q] = href.split('?'); if (p !== '/s/marketing/automation') return null; return `auto-tab-${new URLSearchParams(q ?? '').get('tab') ?? 'rules'}`; };

/**
 * 마케팅 메뉴 묶음(대표 12/16 확정, 17 → 7)의 화면 위 탭 — 같은 묶음 화면끼리 오간다. 탭이 하나뿐인 묶음(게시 일정)·묶음 밖 화면(홈)은 그리지 않음.
 * 같은 주소에 ?tab= 으로 나뉜 탭(AI 콘텐츠 만들기·제작 요청·카드뉴스)은 tab 값으로 고른다.
 */
export function MktGroupTabs() {
  const path = usePathname(); const sp = useSearchParams(); const s = useSession();
  const g = path.startsWith('/s/marketing/') ? mktGroupOf(path) : null;
  if (!g) return null;
  const tabs = mktTabsFor(g, isAdminRole(s.user.role));
  if (tabs.length < 2) return null;
  const tabQ = sp.get('tab');
  const on = (t: MktTab) => {
    const [p, q] = t.href.split('?');
    if (!(path === p || path.startsWith(`${p}/`))) return false;
    const want = new URLSearchParams(q ?? '').get('tab');
    if (want) return tabQ === want;
    // 같은 주소에 ?tab= 탭이 따로 있으면 그 tab 값이 아닐 때만 기본 탭
    const siblings = tabs.filter((o) => o !== t && o.href.startsWith(`${p}?`)).map((o) => new URLSearchParams(o.href.split('?')[1]).get('tab'));
    return !tabQ || !siblings.includes(tabQ);
  };
  return (
    <nav className="-mx-1 mb-4 overflow-x-auto px-1" aria-label={`${g.label} 화면`} data-testid="mkt-group-tabs" data-group={g.key}>
      <div className="flex min-w-max gap-1 border-b border-line" role="tablist">
        {tabs.map((t) => { const a = on(t); return (
          <Link key={t.href} href={t.href} role="tab" aria-selected={a} aria-current={a ? 'page' : undefined}
            className={cx('whitespace-nowrap px-3 py-2 text-sm', a ? 'border-b-2 font-semibold' : 'text-ink-2 hover:text-ink')} style={a ? { borderColor: C, color: C } : undefined}
            data-testid={legacyId(t.href) ?? 'mkt-group-tab'}>{t.label}</Link>); })}
      </div>
    </nav>
  );
}
