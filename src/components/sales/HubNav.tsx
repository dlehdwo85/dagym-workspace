'use client';
/** 대표 12/21 "지원사업 같은 탭 들어가면 지원사업 탭만 보임 — 넘어가는 게 자연스럽지 않음":
 *  영업기회 찾기 머리(제목·관심 조건 바꾸기·탭 줄)를 한곳에 두고, 영업기회 찾기(/s/sales/hub)와 지원사업(/s/sales/support) 화면이 같이 씀.
 *  같은 화면 안 탭은 단추(onTab), 다른 화면에서는 같은 탭을 링크로 — 어느 탭에 있든 위쪽 모양이 그대로라 옆 탭으로 넘어가는 느낌 */
import Link from 'next/link';
import { useSalesTerms, useSession } from '@/components/session';
import { PageHead, UTabs, type TabItem } from '@/components/sales/HubKit';
import { cx } from '@/components/ui';

/** 회사가 켠 수집 종류(#611)·입찰 사용 여부로 정한 영업기회 찾기 탭 */
export function useHubTabs() {
  const sess = useSession(); const T = useSalesTerms();
  const bidsOn = sess.features.salesBids !== false;
  const allowed: string[] | null = sess.features.salesHubTabs ?? null; // #611(대표 10/25 ⑦): 회사가 켠 수집 종류의 탭만
  const has = (k: string) => !allowed || allowed.includes(k);
  const keys = [...(bidsOn && has('bids') ? ['bids'] : []), ...(has('facilities') ? ['facilities'] : []), ...(has('buildings') ? ['buildings'] : []), ...(has('vendors') ? ['vendors'] : []), ...(allowed?.includes('partners') ? ['partners'] : []), ...(bidsOn && has('contracts') ? ['contracts'] : []), ...(has('prospects') ? ['prospects'] : []), ...(has('regions') ? ['regions'] : []), 'all'];
  const facKey = has('facilities') ? 'facilities' : has('buildings') ? 'buildings' : null; // '시설 정보' = 준공·입주 시설 + 건설 예정
  const tabItems: TabItem[] = [
    ...(keys.includes('bids') ? [{ key: 'bids', label: '입찰', testId: 'sales-hub-bids' }] : []),
    ...(facKey ? [{ key: facKey, label: T.infoTab, testId: 'sales-hub-fac' }] : []),
    ...(keys.includes('vendors') ? [{ key: 'vendors', label: T.vendorsTab, testId: 'sales-hub-vendors' }] : []),
    // 대표 12/26: 상업화 회사의 협력사 후보(업종별 협력사 공공데이터 — 외식·카페 → 식품 제조·가공 공장 등). 기본 회사는 위 협력사 등록 그대로
    ...(keys.includes('partners') ? [{ key: 'partners', label: '협력사 후보', testId: 'sales-hub-partners' }] : []),
    ...(keys.includes('contracts') ? [{ key: 'contracts', label: '재입찰 예정', testId: 'sales-hub-contracts' }] : []),
    { key: 'support', label: '지원사업', href: '/s/sales/support', testId: 'sales-hub-support' }, // #647: 수집 종류 설정과 무관하게 항상
  ];
  const more = [['all', '전체 검색'], ...(keys.includes('prospects') ? [['prospects', '공공데이터']] : []), ...(keys.includes('regions') ? [['regions', '지역별']] : [])] as [string, string][];
  return { keys, facKey, tabItems, more, T };
}

/** 영업기회 찾기 머리 — tab = 지금 탭('support' = 지원사업 화면). onTab 이 없으면(지원사업 화면) 다른 탭은 영업기회 찾기로 가는 링크 */
export function HubHead({ tab, onTab }: { tab: string; onTab?: (k: string) => void }) {
  const { tabItems, more } = useHubTabs();
  const hubHref = (k: string) => `/s/sales/hub?tab=${k}`;
  const items: TabItem[] = tabItems.map((t) => (t.key === 'support' ? (tab === 'support' ? { ...t, href: undefined } : t) : onTab ? t : { ...t, href: hubHref(t.key) }));
  const moreCls = (on: boolean) => cx('text-[13px]', on ? 'font-semibold text-ink underline underline-offset-4' : 'text-ink-3 hover:text-ink');
  return (<>
    <PageHead title="영업기회 찾기" sub="관심 사업에 맞는 입찰·시설·모집 공고를 한곳에서 봅니다" action={<Link href="/s/sales/sources" className="inline-flex h-9 shrink-0 items-center rounded-input border border-line bg-white px-3 text-[13px] font-medium text-ink hover:bg-slate-50" data-testid="hub-prefs">관심 조건 바꾸기</Link>} />
    <UTabs testId="sales-hub-tabs" items={items} value={tab} onChange={(k) => onTab?.(k)}
      tail={more.length ? <>{more.map(([k, l]) => onTab
        ? <button key={k} type="button" onClick={() => onTab(k)} aria-pressed={tab === k} className={moreCls(tab === k)} data-testid={`sales-hub-${k}`}>{l}</button>
        : <Link key={k} href={hubHref(k)} prefetch={false} className={moreCls(false)} data-testid={`sales-hub-${k}`}>{l}</Link>)}</> : null} />
  </>);
}
