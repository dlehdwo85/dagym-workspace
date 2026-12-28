'use client';
import Link from 'next/link';
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import clsx from 'clsx';
import { Briefcase, Check, Megaphone, TrendingUp } from 'lucide-react';
import { SHOTS, type Shot } from '@/lib/landingShots';
import { BrowserFrame, PhoneFrame } from './DeviceFrames';

/**
 * 소개 사이트 '세 공간, 한 계정'(대표 12/29 디자인 다시 만들기).
 * 앱 왼쪽 위의 공간 전환 단추(업무·영업·마케팅)를 그대로 옮겨, 누르면 그 공간의 화면과 색으로 바뀐다.
 * 세 공간 글은 모두 서버 그림에 들어 있고(검색·시험), 고르지 않은 공간만 hidden 으로 접는다.
 * 색: 앱과 같은 공간 색(globals.css data-space) — 이 구역 안에서만 --brand-* 변수를 바꿔 쓴다.
 */
type SpaceKey = 'work' | 'sales' | 'marketing';
type Space = { key: SpaceKey; name: string; icon: typeof Briefcase; title: string; body: string; points: string[]; screen: Shot; phone: Shot; more: { href: string; label: string }; vars: CSSProperties };

const tone = (v50: string, v100: string, v600: string, v700: string, v800: string) => ({ '--brand-50': v50, '--brand-100': v100, '--brand-600': v600, '--brand-700': v700, '--brand-800': v800 }) as CSSProperties;

const SPACES: Space[] = [
  { key: 'work', name: '업무', icon: Briefcase, title: '업무·일정·메신저·결재를 한곳에서',
    body: '한 줄로 업무를 추가하고 담당·마감·검토까지 한 흐름으로 봅니다. 마감이 있는 업무는 캘린더에 그대로 보이고, 알림은 정한 시간에 옵니다.',
    points: ['담당자별 업무 목록, 체크리스트와 댓글', '업무 마감과 일정이 한 캘린더에(주·월 보기)', '메신저·공지·자료실, 휴가·지출 결재'],
    screen: SHOTS.tasks, phone: SHOTS.phoneCalendar, more: { href: '/landing/task-management', label: '업무관리 자세히' },
    vars: tone('240 253 250', '204 251 241', '15 118 110', '17 94 89', '19 78 74') },
  { key: 'sales', name: '영업', icon: TrendingUp, title: '입찰 공고와 거래처를 놓치지 않게',
    body: '관심 검색어에 맞는 공공 입찰 공고와 신규 거래처 후보를 자동으로 모읍니다. 상태를 바꾸면 담당자 업무가 생기고, 오늘 연락할 곳이 홈에 보입니다.',
    points: ['입찰 마감 하루 전에 준비 업무가 자동으로 생김', '거래처마다 상담 기록과 다음 연락일', '제안·계약 관리, 계약 만료와 재입찰 시기 알림'],
    screen: SHOTS.sales, phone: SHOTS.phoneSales, more: { href: '/landing/bid-collection', label: '입찰 정보 수집 자세히' },
    vars: tone('239 246 255', '219 234 254', '37 99 235', '29 78 216', '30 64 175') },
  { key: 'marketing', name: '마케팅', icon: Megaphone, title: '시안은 AI가, 승인은 사람이',
    body: '피드·블로그 원고를 AI가 묶음으로 만들고, 승인함에서 [승인]만 누릅니다. 사람 승인 없이 밖으로 나가는 것은 없습니다.',
    points: ['승인함에서 게시 화면 미리보기와 승인 마감', '브랜드별 게시 일정(주말 건너뛰기), 콘텐츠 캘린더', '네이버·구글 광고 성과와 월간 보고'],
    screen: SHOTS.marketing, phone: SHOTS.phoneMarketing, more: { href: '/landing/marketing-automation', label: '마케팅 자동화 자세히' },
    vars: tone('245 243 255', '237 233 254', '124 58 237', '109 40 217', '91 33 182') },
];

export function SpaceTabs() {
  const [cur, setCur] = useState<SpaceKey>('work');
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = SPACES.findIndex((s) => s.key === cur);
    const to = e.key === 'ArrowRight' ? (i + 1) % SPACES.length : e.key === 'ArrowLeft' ? (i + SPACES.length - 1) % SPACES.length : -1;
    if (to < 0) return;
    e.preventDefault();
    setCur(SPACES[to].key);
    tabs.current[SPACES[to].key]?.focus();
  };
  return (
    <div data-testid="landing-spaces">
      <div role="tablist" aria-label="공간 고르기" onKeyDown={onKey} className="inline-flex max-w-full gap-1 rounded-card bg-slate-100 p-1">
        {SPACES.map((s) => {
          const on = s.key === cur;
          return (
            <button key={s.key} ref={(el) => { tabs.current[s.key] = el; }} type="button" role="tab" id={`space-tab-${s.key}`} aria-selected={on} aria-controls={`space-panel-${s.key}`} tabIndex={on ? 0 : -1}
              onClick={() => setCur(s.key)} style={s.vars} data-testid={`landing-space-tab-${s.key}`}
              className={clsx('inline-flex min-h-[44px] min-w-0 items-center gap-1.5 rounded-input px-4 text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 sm:px-6',
                on ? 'bg-brand-600 text-white shadow-card' : 'text-ink-2 hover:bg-white hover:text-ink')}>
              <s.icon className="size-4 shrink-0" aria-hidden /><span className="truncate">{s.name}</span>
            </button>
          );
        })}
      </div>
      {SPACES.map((s) => (
        <article key={s.key} role="tabpanel" id={`space-panel-${s.key}`} aria-labelledby={`space-tab-${s.key}`} hidden={s.key !== cur} style={s.vars} data-testid={`landing-space-${s.key}`}
          className="mt-5 rounded-card bg-brand-50 p-5 sm:p-8 lg:p-10">
          <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-8">
            <div className="lg:col-span-4">
              <h3 className="text-2xl font-bold tracking-tight text-brand-800 sm:text-[28px] sm:leading-9">{s.title}</h3>
              <p className="mt-3 text-base leading-7 text-ink-2">{s.body}</p>
              <ul className="mt-5 space-y-2.5 text-[15px] leading-6">
                {s.points.map((x) => <li key={x} className="flex gap-2"><Check className="mt-1 size-4 shrink-0 text-brand-600" aria-hidden /><span className="min-w-0">{x}</span></li>)}
              </ul>
              <Link href={s.more.href} className="mt-6 inline-flex min-h-[44px] items-center font-semibold text-brand-700 underline decoration-brand-600/40 underline-offset-4 hover:decoration-brand-700">{s.more.label}</Link>
            </div>
            <div className="lg:col-span-8">
              {/* PC: 창 틀 · 휴대폰 폭: 휴대폰 틀(PC 화면을 줄여 보여 주지 않음) — 틀끼리 겹치지 않는다 */}
              <BrowserFrame shot={s.screen} className="hidden md:block" />
              <PhoneFrame shot={s.phone} className="mx-auto w-full max-w-[250px] md:hidden" />
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
