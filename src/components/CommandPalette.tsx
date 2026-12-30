'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSheetBack } from './backClose';
import { api } from './client';
import { StatusBadge, cx, fmtDate, fmtDateTime } from './ui';

type Item = { key: string; label: string; sub?: string; href?: string; run?: () => void; group: string; badge?: React.ReactNode };
/** 대표 12/30: 검색 창의 '입찰 공고' 묶음 한 줄 — GET /api/search/bids 가 영업 › 입찰 목록 기준 그대로 돌려줌 */
type Bid = { id: string; title: string; agency: string | null; deadline: string | null; status: string | null };

/** B-4 빠른 검색·명령 (Ctrl+K / ⌘K). 결과는 서버가 권한 범위로 거른다
 *  withBids = 영업 공간에 들어갈 수 있고 회사가 입찰·공고를 쓰는 사람 — 그 사람에게만 입찰 공고도 찾고 안내 글자에 입찰을 적음(대표 12/30, 그 밖의 사람에게는 입찰이라는 말이 안 보임) */
export function CommandPalette({ open, onClose, onQuickAdd, withBids = false }: { open: boolean; onClose: () => void; onQuickAdd: () => void; withBids?: boolean }) {
  const router = useRouter();
  useSheetBack(open, onClose); // 로컬 11/27 33번(대표 "뒤로가기를 누르면 홈으로"): 앱 뒤로 버튼 = 이 창만 닫기(빠른 검색)
  const [q, setQ] = useState('');
  const [res, setRes] = useState<any>(null);
  const [sel, setSel] = useState(0);
  // 대표 12/30(메일에 온 공고 이름을 검색창에 넣으니 0건): 입찰 공고는 기존 검색과 따로 부름 — q = 그 결과를 받은 검색어(지금 검색어와 다르면 안 그림)
  const [bids, setBids] = useState<{ q: string; items: Bid[]; failed?: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open) { setQ(''); setRes(null); setBids(null); setSel(0); setTimeout(() => input.current?.focus(), 10); } }, [open]);
  useEffect(() => {
    if (!open || !q.trim()) { setRes(null); return; }
    const t = setTimeout(() => api(`/api/search?q=${encodeURIComponent(q.trim())}`).then(setRes).catch(() => setRes(null)), 180);
    return () => clearTimeout(t);
  }, [q, open]);
  // 입찰 목록 읽기는 무거움 — 영업 공간에서 입찰을 쓰는 사람만, 2자 이상일 때만, 글자를 멈춘 뒤 0.4초에 한 번. 업무·일정 결과(위 0.18초)는 기다리지 않고 먼저 뜸.
  // 글자를 더 치면 앞 요청은 끊고(signal), 그래도 늦게 온 응답은 버림(dead) — 지금 검색어의 결과만 남김
  useEffect(() => {
    const term = q.trim();
    if (!open || !withBids || term.length < 2) { setBids(null); return; }
    let dead = false; const ac = new AbortController();
    const t = setTimeout(() => api<Bid[]>(`/api/search/bids?q=${encodeURIComponent(term)}`, { signal: ac.signal })
      .then((r) => { if (!dead) setBids({ q: term, items: Array.isArray(r) ? r : [] }); }).catch(() => { if (!dead) setBids({ q: term, items: [], failed: true }); }), 400); // 실패는 '없음'과 구분해 알림(0건으로 보이면 누락처럼 읽힘)
    return () => { dead = true; clearTimeout(t); ac.abort(); };
  }, [q, open, withBids]);
  // 이미 영업 › 입찰 화면이면 보던 탭·검색어·거르기는 그대로 두고 주소의 공고만 바꿈(그대로 밀면 거르기가 기본으로 돌아가며 방금 연 상세가 닫혔다 — 재검수 12/30)
  const bidHref = (id: string) => {
    if (typeof window !== 'undefined' && window.location.pathname === '/s/sales/hub') { const p = new URLSearchParams(window.location.search); if (p.get('tab') === 'bids') { p.set('id', id); return `/s/sales/hub?${p.toString()}`; } }
    return `/s/sales/hub?tab=bids&id=${encodeURIComponent(id)}`;
  };
  const bidTerm = withBids && q.trim().length >= 2 ? q.trim() : null; // 입찰도 찾는 검색어(없으면 null)
  const bidList = bidTerm && bids?.q === bidTerm ? bids.items : null; // 지금 검색어의 입찰 결과(아직 안 왔으면 null)
  const bidFailed = !!bidTerm && bids?.q === bidTerm && !!bids.failed; // 입찰 공고를 불러오지 못함

  const items = useMemo<Item[]>(() => {
    const commands: Item[] = [
      { key: 'c-new', label: '업무 만들기', group: '명령', run: onQuickAdd },
      { key: 'c-today', label: '캘린더 — 오늘로 이동', group: '명령', href: '/calendar' },
      { key: 'c-my', label: '내 업무 보기', group: '명령', href: '/tasks?view=my' },
      { key: 'c-overdue', label: '지연 업무 보기', group: '명령', href: '/tasks?view=overdue' },
      { key: 'c-review', label: '검토 대기 보기', group: '명령', href: '/tasks?view=review' },
      { key: 'c-noti', label: '알림 열기', group: '명령', href: '/notifications' },
    ];
    const term = q.trim().toLowerCase();
    const cmd = commands.filter((c) => !term || c.label.toLowerCase().includes(term));
    // 입찰 공고 묶음은 맨 아래 — 늦게 도착해도 위 줄들이 밀리지 않아 고른 줄(↑↓)이 그대로. 누르면 영업 › 입찰 상세(영업 통합 찾기와 같은 주소)
    const bidItems: Item[] = (bidList ?? []).map((b) => ({ key: 'b' + b.id, label: b.title, sub: [b.agency, b.deadline ? '마감 ' + fmtDate(b.deadline) : null, b.status].filter(Boolean).join(' · '), href: bidHref(b.id), group: '입찰 공고' }));
    if (!res) return [...cmd, ...bidItems];
    return [
      ...res.tasks.map((t: any) => ({ key: 't' + t.id, label: t.title, sub: `${t.org_unit_name}${t.due_date ? ' · 마감 ' + fmtDate(t.due_date) : ''}`, href: `/tasks/${t.id}`, group: '업무', badge: <StatusBadge status={t.status} /> })),
      ...res.projects.map((p: any) => ({ key: 'p' + p.id, label: p.name, href: `/projects/${p.id}`, group: '프로젝트' })),
      ...res.events.map((e: any) => ({ key: 'e' + e.id, label: e.title, sub: fmtDateTime(e.start_at), href: `/calendar?event=${e.id}`, group: '일정' })),
      ...res.people.map((u: any) => ({ key: 'u' + u.id, label: u.name, sub: u.title ?? '', href: `/tasks?assigneeId=${u.id}`, group: '사람 (담당 업무 보기)' })),
      ...cmd,
      ...bidItems,
    ];
  }, [res, q, onQuickAdd, bidList]);

  function go(it: Item) {
    onClose();
    if (it.run) it.run(); else if (it.href) router.push(it.href);
  }
  if (!open) return null;
  let lastGroup = '';
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-black/40 p-4 pt-[10vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label="빠른 검색" className="w-full max-w-xl overflow-hidden rounded-xl bg-white shadow-pop">
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder={withBids ? '업무·프로젝트·일정·사람·입찰 공고 검색 또는 명령' : '업무·프로젝트·일정·사람 검색 또는 명령'}
          className="w-full border-b px-4 py-3 text-base outline-none" aria-label="빠른 검색어" data-testid="palette-input"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
            if (e.key === 'Enter' && items[sel]) { e.preventDefault(); go(items[sel]); }
            if (e.key === 'Escape') onClose();
          }} />
        <ul className="max-h-[60vh] overflow-y-auto py-1" data-testid="palette-results">
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? (lastGroup = it.group) : null;
            return (
              <li key={it.key}>
                {head && <div className="px-4 pb-1 pt-2 text-[12px] font-semibold text-slate-500">{head}</div>}
                <button onMouseEnter={() => setSel(i)} onClick={() => go(it)} className={cx('flex w-full items-center gap-2 px-4 py-2 text-left text-sm', i === sel && 'bg-brand-50')}>
                  <span className="min-w-0 flex-1"><span className="block truncate">{it.label}</span>{it.sub && <span className="block truncate text-xs text-slate-500">{it.sub}</span>}</span>
                  {it.badge}
                </button>
              </li>
            );
          })}
          {/* 대표 12/30: 입찰 공고를 찾는 동안에는 '결과 없음'을 먼저 띄우지 않음(0건으로 보여 누락처럼 읽힘) — 입찰을 쓰는 사람에게만 보이는 줄 */}
          {res && !res.tasks.length && !res.projects.length && !res.events.length && !res.people.length && (bidTerm && !bidList
            ? <li className="px-4 py-3 text-sm text-slate-500" data-testid="palette-bids-wait">입찰 공고를 찾는 중…</li>
            : !bidList?.length && !bidFailed && <li className="px-4 py-3 text-sm text-slate-500">검색 결과가 없습니다 (볼 수 있는 범위 안에서만 찾습니다{bidTerm ? ' · 입찰 공고는 영업 입찰 목록에 있는 것만' : ''})</li>)}
          {bidFailed && <li className="px-4 py-3 text-sm text-amber-800" data-testid="palette-bids-fail">입찰 공고를 불러오지 못했습니다 — 잠시 뒤 다시 찾아 주세요</li>}
        </ul>
        <div className="border-t px-4 py-1.5 text-[12px] text-slate-500">↑↓ 이동 · Enter 열기 · Esc 닫기</div>
      </div>
    </div>
  );
}
