'use client';
import { dtf } from '@/lib/dtf';
import { useInApp } from '@/components/inApp';
import { CompanyAiProfile } from '@/components/CompanyAiProfile';
import { useState } from 'react';
import { api, useApi } from '@/components/client';
import { Button, ErrorBox, Field, Skeleton, cx, fmtDateTime, inputCls, toast } from '@/components/ui';
import { CHANNELS } from './Marketing';
import { BrandVideoKit } from './BrandVideoKit';
import { BrandFeedKit, type Feed, type FeedCatalog } from './BrandFeedKit';
import { MediaPick } from './MediaPick';
import { Studio } from './Studio';
import { CarouselStudio } from './Carousel';
import { BrandVoice, type Voice } from './BrandVoice';
import { BrandFacts, type Facts } from './BrandFacts';
import { BrandExamples, type Example } from './BrandExamples';
import { BrandKitAi } from './BrandKitAi';
import { BrandMerge } from './BrandMerge';
import { MktPhotos } from './MktPhotos';
import { RefCheck } from './RefCheck';
import { MODE_HINT, ModeChip, ModeToggle, asMode, type Mode } from './ModeToggle';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';

const C = '#1F3A5F';
const KIND: Record<string, string> = { feed: '피드', blog: '블로그', reels: '릴스', shorts: '쇼츠', story: '스토리', video: '생성 영상', photo: '사진 게시물' }; // 요청 C §3-1: 피드 = 카드뉴스 3~5장 · 사진 1장짜리는 '사진 게시물'
const CROSS: Record<string, string> = { facebook: '페이스북', instagram: '인스타그램', threads: '스레드' };
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
/** 묶음 기본 시각(src/lib/mktAuto BUNDLE 과 같음) — 로컬 10/20 보완 ②: 브랜드별로 한 번에 바꿀 수 있음 */
const BUNDLE_TIMES: Record<string, string> = { feed: '10:00', shorts: '11:00', reels: '12:00', blog: '13:00', story: '18:00' };
const BUNDLE_KINDS = ['feed', 'shorts', 'reels', 'blog', 'story'];
const REQ: Record<string, string> = { image: '이미지', video: '영상', regen_image: '이미지 재생성', regen_video: '영상 재생성', topic: '주제 필요' };
type Production = { internal?: boolean; /** 상업화 마감 F4: 고객 회사 요금제 미정 */ undecided?: boolean; costCapKrw: number | null; monthGenKrw: number | null; monthGenKrwMin: number | null; planCode: string | null; planLabel: string | null; monthlyCredits: number | null; usedCredits: number; leftCredits: number | null; images: number | null; videos: number | null; videosLeft: number | null; regensLeft: number | null; weekly: { kind: string; label: string; limit: number; used: number }[]; over: boolean; shortfall: number; extraCreditKrw: number | null; overMessage: string | null };
type View = { full?: boolean; production?: Production | null; settings: any; rhythm?: { deadlineRule: string; next: { at: string; label: string } | null; waiting: number; dows: string[]; prepHours: number }; writeModel?: { tier: string; label: string; model?: string; perDraftKrw?: number; source: 'company' | 'plan' | 'base'; blog?: { label: string; model?: string; perDraftKrw?: number; upgraded: boolean; extraKrw?: number } }; limits: { monthlyCredits: number | null; weeklyCredits: number | null; videoMonthly: number | null; regenMonthly: number | null; aiMonthlyUsd: number | null };
  usage: { weekCredits: number; monthCredits: number; monthVideos: number; monthRegens: number; ai?: { usd: number; requests: number }; companyAiUsd?: number; companyAiLimitUsd?: number; companyAi?: { usedKrw: number; limitKrw: number | null; pct: number | null; resetLabel: string } }; plans: Record<string, { label: string; weekly: Record<string, number>; monthlyCredits: number; videoMonthly: number; regenMonthly: number; price: number | null }>;
  rules: any[]; requests: any[]; ledger: any[]; brands: { id: string; name: string; tone: string | null; intro: string | null; products: string | null; weekly_topic: string | null; banned_words: string[]; test_mode: boolean; voice?: Partial<Voice> | null; facts?: Facts | null; topic_pool?: string[] | null; examples?: Example[] | null; ad_priority?: number | null; ad_share?: number | null; ad_note?: string | null; color?: string | null; video?: Record<string, string | null> | null; feed?: Feed | null; stock?: { usable: number; unused: number } | null; draw?: { color: string | null; from: 'feed' | 'video' | 'brand' | 'company' | null } }[]; people: { id: string; name: string; role: string }[]; canEdit: boolean; feedCatalog?: FeedCatalog };
const lim = (used: number, max: number | null) => (max === null ? `${used} (한도 없음)` : `${used} / ${max}`);
/** 351차 #939 ③(대표 11/04): 크레딧·AI 는 숫자 대신 쓴 % */
const pc = (used: number, max: number | null) => (max === null ? '제한 없음' : max <= 0 ? '100%' : `${Math.round((used / max) * 100)}%`);

const AUTO_VIEWS = [['now', '현황'], ['rules', '게시 규칙'], ['brands', '브랜드 키트'], ['settings', '설정'], ['log', '기록'], ['all', '전체']] as const;
type AutoView = (typeof AUTO_VIEWS)[number][0];

/** V41 4-3 + V43: 자동 제작 — 요금제·한도·사용량, 일정·마감·알림, 브랜드 키트, 주간 규칙, 제작 요청 카드, 크레딧 원장 */
export function Automation() {
  const sp = useSearchParams(); const tabQ = sp.get('tab'); const tab = tabQ === 'studio' || tabQ === 'cards' ? tabQ : 'rules'; // 대표 10/20 19:00: '제작의뢰실' 탭 · #499-5 '카드뉴스' 탭
  const viewQ = sp.get('view'); const view: AutoView = AUTO_VIEWS.some(([k]) => k === viewQ) ? (viewQ as AutoView) : 'now'; const show = (k: AutoView) => view === 'all' || view === k; // 400차 #1025 보기(현황·게시 규칙·브랜드 키트·설정·기록·전체)
  const { data, error, reload } = useApi<View>('/api/marketing/auto');
  const inApp = useInApp(); // 스토어 심사: 앱 안에서는 요금제 링크 없음(요금제 고르기는 사용량·요금제 화면 — 대표 10/27 ⑤)
  const iosApp = inApp; // #839 아이폰 앱(App Store 3.1.1)·298차 #861 안드로이드 앱도: '요금제' 글자 없음
  const [rule, setRule] = useState({ brandId: '', channel: 'instagram', kind: 'feed', weekdays: [2, 4] as number[], postTime: '10:00', topicHint: '', mode: 'content' as Mode });
  // 로컬 10/20 보완: 묶음은 n일마다(+주말 건너뛰기) 또는 요일 지정(월·수·금), 종류별 시각 한 번에
  const [bundle, setBundle] = useState({ brandId: '', mode: 'interval' as 'interval' | 'weekdays', intervalDays: 3, skipWeekend: false /* 대표 15:40: 기본 끔 */, weekdays: [1, 3, 5] as number[], startDate: dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()), times: { ...BUNDLE_TIMES }, kinds: [...BUNDLE_KINDS] });
  async function addBundle(e: React.FormEvent) {
    e.preventDefault();
    try {
      const body = { ...(bundle.mode === 'weekdays' ? { brandId: bundle.brandId || null, weekdays: bundle.weekdays, times: bundle.times } : { brandId: bundle.brandId || null, intervalDays: bundle.intervalDays, startDate: bundle.startDate, skipWeekend: bundle.skipWeekend, times: bundle.times }), kinds: bundle.kinds };
      const r = await api<{ planned: number; ids: string[] }>('/api/marketing/auto/bundle', { body }); toast.ok(`묶음 규칙 ${r.ids.length}개를 추가했습니다. 앞으로 2주 칸 ${r.planned}개`); reload();
    } catch (er: any) { toast.error(er.message); }
  }
  const [done, setDone] = useState<Record<string, { credits: string; media: { id: string; title: string }[] }>>({});
  const [topics, setTopics] = useState<Record<string, string>>({});
  const [openBrief, setOpenBrief] = useState<Set<string>>(new Set()); // M3 글 줄이기: 펼친 제작 요청 의뢰 내용
  const [busy, setBusy] = useState(false);
  const [archived, setArchived] = useState<string | null>(null); // 전면 정리 결과 한 줄
  const [nb, setNb] = useState({ name: '', test: false });
  const [kitVer, setKitVer] = useState<Record<string, number>>({}); // 190차 [AI로 채우기] 저장 뒤 그 브랜드 칸들을 새 값으로 다시 그림(입력 칸은 처음 값만 읽음)
  async function addBrand() {
    const name = nb.name.trim(); if (!name) return;
    setBusy(true);
    try { const r = await api<{ brand: { name: string; test_mode: boolean } }>('/api/marketing/auto/brands', { body: { name, testMode: nb.test } }); setNb({ name: '', test: false }); toast.ok(`브랜드 '${r.brand.name}' 추가${r.brand.test_mode ? '(시험 모드)' : ''}`); reload(); }
    catch (er: any) { toast.error(`브랜드 추가 실패: ${er.message}`); } finally { setBusy(false); }
  }
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton rows={6} />;
  const s = data.settings; const ed = data.canEdit;
  const und = !!data.production?.undecided; const UND = iosApp ? '한도 미정' : '요금제 미정'; // 상업화 마감 F4(앱 안에서는 '요금제' 글자 없음)
  async function save(patch: Record<string, unknown>) { try { await api('/api/marketing/auto', { method: 'PUT', body: patch }); toast.ok('저장했습니다'); reload(); } catch (e: any) { toast.error(e.message); } }
  // 대표 10/25 22:20 전면 정리(로컬 요청 A): 미게시 글(초안·승인 대기·수정 요청·보류)을 한 번에 '취소'로 보관 — 먼저 건수를 보고(dryRun) 확인 → 실행 → [되돌리기]
  const ARCH_LABEL: Record<string, string> = { draft: '초안', pending: '승인 대기', changes: '수정 요청', hold: '보류', approved: '승인됨' };
  async function archiveAll() {
    setBusy(true);
    try {
      const dry = await api<any>('/api/marketing/contents/archive', { body: { dryRun: true } });
      const parts = Object.entries(dry.byStatus ?? {}).map(([k, n]) => `${ARCH_LABEL[k] ?? k} ${n}`).join(' · ');
      if (!dry.count) { toast.ok('보관할 미게시 글이 없습니다'); return; }
      if (!confirm(`${parts} = 총 ${dry.count}건을 '취소'로 보관합니다. 게시됨·승인됨은 그대로 두고, 원래 상태를 기록해 [되돌리기]로 복원할 수 있습니다. 계속할까요?`)) return;
      const r = await api<any>('/api/marketing/contents/archive', { body: {} });
      setArchived(`${new Date().toLocaleString('ko-KR')} 보관 ${r.count}건(${parts})`); toast.ok(`${r.count}건을 보관했습니다`); reload();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function unarchive() {
    if (!confirm('가장 최근에 보관한 묶음을 원래 상태(초안·승인 대기·수정 요청·보류)로 되돌릴까요?')) return;
    setBusy(true);
    try { const r = await api<any>('/api/marketing/contents/unarchive', { body: {} }); setArchived(`되돌림 ${r.count}건`); toast.ok(`${r.count}건을 되돌렸습니다`); reload(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function addRule(e: React.FormEvent) { e.preventDefault(); try { const r = await api<{ planned: number }>('/api/marketing/auto/rules', { body: { ...rule, brandId: rule.brandId || null, topicHint: rule.topicHint || undefined } }); toast.ok(`규칙 추가 — 앞으로 2주 ${r.planned}칸`); reload(); } catch (er: any) { toast.error(er.message); } }
  async function act(id: string, action: string) {
    const d = done[id];
    try { await api(`/api/marketing/auto/requests/${id}`, { method: 'PATCH', body: { action, ...(topics[id] ? { topic: topics[id] } : {}), ...(action === 'done' && d ? { credits: d.credits === '' ? undefined : Number(d.credits), mediaIds: d.media.map((m) => m.id) } : {}) } }); reload(); } catch (e: any) { toast.error(e.message); }
  }
  // 303차 #874(대표 11/01 '승인 대기 게시물 전부 없애고 다시 만들어서'): 기간(기본 오늘부터 7일) 자동 시안 → 휴지통 + 같은 자리 새 칸 → 지금 규칙으로 다시 제작
  async function remake() {
    const kst = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
    const from = prompt('다시 만들 기간 시작(YYYY-MM-DD)', kst(new Date())); if (!from) return;
    const to = prompt('다시 만들 기간 끝(YYYY-MM-DD)', kst(new Date(Date.now() + 7 * 864e5))); if (!to) return;
    setBusy(true);
    try {
      const pre = await api<{ count: number }>('/api/marketing/auto/remake', { body: { from, to, dryRun: true } });
      if (!pre.count) { toast.info('그 기간에 다시 만들 자동 시안이 없습니다'); return; }
      if (!confirm(`${from} ~ ${to} 자동 시안 ${pre.count}건(승인 대기·수정 요청·묶음 초안)을 휴지통으로 옮기고 같은 자리에 지금 규칙으로 다시 만듭니다. 게시됐거나 승인된 글·직접 만든 글은 그대로입니다. 계속할까요?`)) return;
      const r = await api<{ trashed: number; made: number }>('/api/marketing/auto/remake', { body: { from, to } });
      toast.ok(`휴지통 ${r.trashed}건 · 새 칸 ${r.made}건 — [지금 한 번 돌리기]나 정기 실행이 차례로 만듭니다`);
      reload();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function runNow() { setBusy(true); try { const r = await api<any>('/api/marketing/auto/run', { body: {} }); const bad = r.produced.filter((p: any) => p.error); const ask = r.produced.filter((p: any) => p.needsTopic).length;
    toast.ok(`칸 ${r.planned} · 제작 ${r.produced.length - bad.length - ask}${ask ? ` · 주제 필요 ${ask}` : ''}${r.left ? ` · 남은 ${r.left}건은 다음 실행에` : ''}${r.busy ? ' · 다른 제작이 진행 중이라 이번엔 건너뜀' : ''} · 알림 ${r.reminded} · 정리 ${r.expired}`); if (bad.length) toast.error(`제작 실패 ${bad.length}건: ${bad[0].error}`); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); } }
  const num = (v: string) => (v === '' ? null : Number(v));
  return (
    <div className="mx-auto max-w-5xl space-y-4" data-testid="mkt-automation">
      <div className="flex gap-1 border-b border-line" role="tablist">{([['rules', '자동 제작'], ['studio', '제작의뢰실'], ['cards', '카드뉴스']] as [string, string][]).map(([k, l]) => <Link key={k} href={k === 'rules' ? '/s/marketing/automation' : `/s/marketing/automation?tab=${k}`} role="tab" aria-selected={tab === k} className={cx('px-3 py-1.5 text-sm', tab === k ? 'border-b-2 font-semibold' : 'text-ink-2')} style={tab === k ? { borderColor: C, color: C } : undefined} data-testid={`auto-tab-${k}`}>{l}</Link>)}</div>
      {tab === 'cards' ? <><h1 className="text-xl font-bold" style={{ color: C }}>카드뉴스</h1><CarouselStudio /></> : tab === 'studio' ? <><h1 className="text-xl font-bold" style={{ color: C }}>제작의뢰실</h1><Studio /></> : <>
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-bold" style={{ color: C }}>자동 제작</h1>
        {ed && <Button size="sm" variant="secondary" className="ml-auto" onClick={remake} disabled={busy} data-testid="auto-remake" title="기간 안 승인 대기·수정 요청 자동 시안을 휴지통으로 옮기고 같은 자리에 지금 규칙으로 다시 만듭니다">시안 다시 만들기</Button>}
        {ed && <Button size="sm" variant="secondary" onClick={runNow} disabled={busy} data-testid="auto-run">{busy ? '도는 중…' : '지금 한 번 돌리기'}</Button>}</div>
      {/* 400차 #1025(노트북 11/13 '자동 제작 15,276px·24,369자'): 한 화면에 길게 쌓여 있던 것을 보기로 나눔 — 주소 ?view= , '전체'는 예전처럼 한 화면 */}
      <div className="chip-row -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="tablist" aria-label="자동 제작 보기" data-testid="auto-views">{AUTO_VIEWS.map(([k, l]) => (
        <Link key={k} href={k === 'now' ? '/s/marketing/automation' : `/s/marketing/automation?view=${k}`} role="tab" aria-selected={view === k} scroll={false} data-testid={`auto-view-${k}`}
          className={cx('shrink-0 rounded-full border px-3 py-1 text-sm', view === k ? 'border-transparent font-semibold text-white' : 'border-line bg-white text-ink-2 hover:bg-slate-50')} style={view === k ? { background: C } : undefined}>{l}</Link>))}</div>
      {show('settings') && <p className="text-xs text-ink-2" data-testid="auto-ai-note">AI 원고는 회사 월 AI 예산(이번 달 사용 {data.usage.companyAi ? (data.usage.companyAi.pct === null ? '제한 없음' : `${data.usage.companyAi.pct}%`) : `${data.usage.companyAiLimitUsd ? Math.round(((data.usage.companyAiUsd ?? 0) / data.usage.companyAiLimitUsd) * 100) : 0}%`})과 마케팅 AI 월 한도 중 먼저 닿는 쪽에서 멈추고(예산은 {data.usage.companyAi?.resetLabel ?? '다음 달 1일'}에 다시 채워짐), 받는 사람에게 하루 한 번 알립니다. 영상 제작은 마케팅 크레딧으로 따로 셉니다. 회사 전체 AI 사용은 <a className="underline" href="/admin/usage">관리 → {inApp ? '사용량' : '사용량·요금제'}</a>(기능별 “마케팅”).</p>}
      {show('settings') && data.writeModel && <p className="text-xs text-ink-2" data-testid="auto-write-model">글 모델: <b className="text-ink">{data.writeModel.label}</b>{data.writeModel.model ? ` (${data.writeModel.model})` : ''} — {data.writeModel.source === 'company' ? '운영사가 이 회사에 정한 값' : data.writeModel.source === 'plan' ? '마케팅 요금제 기본값' : '기본값'} · 원고·수정본에 쓰고, 품질 검사는 빠른 모델로 합니다.
        {data.writeModel.blog && <span className="block" data-testid="auto-write-model-blog">네이버 블로그(1,800~2,500자·사진 8~15장 형식): <b className="text-ink">{data.writeModel.blog.label}</b>{data.writeModel.blog.model ? ` (${data.writeModel.blog.model})` : ''}{data.writeModel.blog.upgraded ? ' — 블로그만 상위 모델' : ''}</span>}</p>}
      {/* 267차(대표 #795 '두서없이 올리지 말고 수정·보완할 시간까지 고려해서'): 승인 올리는 방식 안내 */}
      {show('rules') && <p className="text-xs text-ink-2" data-testid="auto-rhythm">{s.approval_mode === 'weekly'
        ? <>주 단위 묶음: 매주 <b className="text-ink">{data.rhythm?.dows[s.batch_dow]}요일 {s.batch_hour}:00</b>에 다음 주(월~일) 게시분을 <b className="text-ink">한 번에</b> 승인함에 올립니다(원고는 {data.rhythm?.prepHours ?? 4}시간 전부터 만들어 두고, 사이사이 한 건씩 올리지 않음).
          {data.rhythm?.next && <> 다음 묶음: <b className="text-ink" data-testid="auto-next-batch">{new Date(data.rhythm.next.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })}</b> ({data.rhythm.next.label}).</>}
          {!!data.rhythm?.waiting && <> 묶음으로 올릴 원고 {data.rhythm.waiting}건 준비됨.</>}</>
        : <>한 건씩: 주간 규칙대로 게시 {s.lead_days}일 전 {s.lead_hour}:00 에 AI 마케터가 원고를 쓰고 품질 검사를 통과하면 승인 대기에 올립니다.</>}
        {' '}승인 마감 = <b className="text-ink">{data.rhythm?.deadlineRule ?? `게시 당일 ${s.approval_hour}:00`}</b> · 수정 요청 → 최상 모델로 바로 수정본, 마감을 넘기면 그 글만 다음 빈 칸으로 미루고 알림{s.approval_mode === 'weekly' ? ' · 게시 3일 안 남았는데 승인 안 된 글은 한 번 알림' : ''}. 알림 = {s.approval_mode === 'weekly' ? '묶음 1건' : '제작 완료 즉시'} + 마감 {s.remind_hours}시간 전({s.quiet_start}~{s.quiet_end}시는 무알림 → 직전 저녁). 이미지·영상은 서버 시안·제작 요청 카드로.</p>}

      {show('now') && <section className="grid grid-cols-2 gap-3 sm:grid-cols-5 [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*:last-child:nth-child(odd)]:col-span-1">{([['이번 주 제작 사용', und ? UND : pc(data.usage.weekCredits, data.limits.weeklyCredits)], ['이번 달 제작 사용', und ? UND : pc(data.usage.monthCredits, data.limits.monthlyCredits)],
        ['이번 달 생성 영상', und ? `${data.usage.monthVideos} (${UND})` : lim(data.usage.monthVideos, data.limits.videoMonthly)], ['이번 달 재생성', und ? `${data.usage.monthRegens} (${UND})` : lim(data.usage.monthRegens, data.limits.regenMonthly)],
        data.usage.ai ? ['이번 달 마케팅 AI', pc(data.usage.ai.usd, data.limits.aiMonthlyUsd)] : ['이번 달 마케팅 AI', data.usage.companyAi ? (data.usage.companyAi.pct === null ? '제한 없음' : `${data.usage.companyAi.pct}%`) : '-']] as [string, string][]) /* #602 고객사: 회사 AI 예산 · 351차: % 만 */.map(([l, v]) => (
        <div key={l} className="rounded-card border border-line bg-white p-3 shadow-card" data-testid="auto-usage"><div className="text-xs text-ink-2">{l}</div><div className="mt-1 text-lg font-bold tabular-nums" style={{ color: C }}>{v}</div></div>))}</section>}

      {/* 대표 10/20 15:40 (#103): 이번 달 남은 제작 n건 + 초과 안내 */}
      {show('now') && data.production && (
        <section className={cx('rounded-card border p-3 shadow-card', data.production.over ? 'border-red-200 bg-red-50/40' : 'border-brand-200 bg-brand-50/30')} data-testid="auto-production">
          <div className="flex flex-wrap items-center gap-2 text-sm"><b>이번 달 남은 제작</b>
            {und ? <span className="text-ink-2" data-testid="auto-plan-undecided">{iosApp ? '사진·영상 생성은 회사 관리자에게 문의하세요 — 글은 회사 AI 예산 안에서 만듭니다' : '요금제 미정 — 글은 회사 AI 예산 안에서 만들고, 사진·영상 생성은 요금제를 정한 뒤에 합니다'}</span>
              : data.production.leftCredits === null ? <span className="text-ink-2">{iosApp ? '남은 제작 수는 회사 관리자에게 문의하세요' : '마케팅 제작 요금제를 고르면 남은 제작 수가 보입니다'}</span> : <span className="tabular-nums" data-testid="auto-production-left">남은 양 {(data.production.monthlyCredits ?? 0) > 0 ? Math.max(0, Math.round((data.production.leftCredits / (data.production.monthlyCredits ?? 1)) * 100)) : 0}% → 이미지 <b>{data.production.images}장</b> 또는 영상 <b>{data.production.videos}편</b>{data.production.videosLeft !== null && ` · 생성 영상 ${data.production.videosLeft}편`}{data.production.regensLeft !== null && ` · 재생성 ${data.production.regensLeft}회`}</span>}
            {/* 대표 10/27 ⑤: 요금제 고르기·한도는 사용량·요금제 화면 한곳에서 — 여기는 제작만 */}
            <span className="ml-auto text-xs text-ink-3">{!iosApp && (data.production.planLabel ? `${data.production.planLabel} 요금제` : und ? '요금제 미정' : '요금제 없음')}{ed && !inApp && <> · <Link href="/admin/usage#mkt-plan" className="font-semibold text-brand-700 underline" data-testid="auto-plan-link">요금제 보기·바꾸기</Link></>}</span></div>
          {data.production.weekly.length > 0 && <div className="mt-1 flex flex-wrap gap-1.5 text-xs" data-testid="auto-production-weekly">{data.production.weekly.map((w) => <span key={w.kind} className={cx('rounded-full border px-2 py-0.5', w.used >= w.limit ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-line bg-white')}>이번 주 {w.label} {w.used}/{w.limit}</span>)}</div>}
          {data.production.overMessage && <p className="mt-1 text-xs text-red-800" data-testid="auto-production-over">{inApp ? '이번 달 제작 크레딧을 모두 썼습니다 — 회사 관리자에게 문의하세요.' : data.production.overMessage}</p>}
          {/* 270차 #809(대표 '슈퍼관리자는 무한인데 AI 영상 월 2편?'): 우리 회사(내부)는 요금제 숫자 대신 월 실제 비용 한도(원)로 — 비우면 요금제 숫자 그대로 */}
          {data.production.internal && <CostCap prod={data.production} canEdit={ed} onSaved={reload} />}
        </section>)}
      {/* 12/03 대표 검수 "지나치기 쉽지 않게": 사진 보정 결과는 따로 선 카드(기본 펼침·원본 | 보정 비교 사진 크게) — 시험 칸은 그 안에 접어 둠 */}
      {show('now') && ed && data.production?.internal && <RetouchResults />}
      {/* 275차 #809(대표 10/29 '상용화 했을 때 기준으로 시험'): 우리 회사만 — 브랜드별 이번 달 원가·승인률 · 요금제 가격 대비 원가율 */}
      {show('log') && ed && data.production?.internal && !inApp && <TrialView />}{/* 298차 #861: 상용화 시험(요금제 가격·원가)은 앱에서 안 보임 */}
      {/* 295차 #835 레퍼런스 대조표(승인 대기·수정 요청 글 × 레퍼런스 기준) */}
      {show('now') && <RefCheck />}
      {show('settings') && ed && <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="auto-recipients">
        <h2 className="text-sm font-semibold">알림·승인 받는 사람</h2>
        <p className="mt-1 text-xs text-ink-2">고르지 않으면 관리자 전원에게 갑니다.</p>
        <div className="mt-2 flex flex-wrap gap-1.5">{data.people.map((p) => { const on = (s.notify_user_ids ?? []).includes(p.id); return (
          <button key={p.id} type="button" aria-pressed={on} data-testid="auto-recipient" onClick={() => save({ notifyUserIds: on ? (s.notify_user_ids ?? []).filter((x: string) => x !== p.id) : [...(s.notify_user_ids ?? []), p.id] })}
            className={cx('rounded-full border px-3 py-1 text-xs', on ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-line bg-white')}>{p.name}</button>); })}
          {!!s.notify_user_ids?.length && <Button size="sm" variant="secondary" onClick={() => save({ notifyUserIds: null })}>관리자 전원으로</Button>}</div>
      </section>}

      {show('settings') && ed && <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="auto-schedule">
        <h2 className="text-sm font-semibold">제작·마감·알림</h2>
        <div className="mt-2 grid gap-2 sm:grid-cols-4">
          {/* 267차(대표 #795): 승인 올리는 방식 — 주 단위 묶음(기본) / 게시 n일 전 한 건씩 */}
          <Field label="승인 올리는 방식"><select className={inputCls} value={s.approval_mode} onChange={(e) => save({ approvalMode: e.target.value })} data-testid="auto-approval-mode">
            <option value="weekly">주 단위 묶음(한 주 게시분을 한 번에)</option><option value="lead">게시 며칠 전 한 건씩</option></select></Field>
          {s.approval_mode === 'weekly' ? <>
            <Field label="묶음 올리는 요일"><select className={inputCls} value={s.batch_dow} onChange={(e) => save({ batchDow: Number(e.target.value) })} data-testid="auto-batch-dow">
              {(data.rhythm?.dows ?? ['일', '월', '화', '수', '목', '금', '토']).map((d, k) => <option key={k} value={k}>{d}요일</option>)}</select></Field>
            <Field label="묶음 올리는 시각(시)"><input key={`bh${s.batch_hour}`} className={inputCls} type="number" min={0} max={23} defaultValue={s.batch_hour} onBlur={(e) => save({ batchHour: Number(e.target.value) })} data-testid="auto-batch-hour" /></Field>
          </> : <>
            <Field label="제작: 게시 며칠 전"><input className={inputCls} type="number" min={0} max={14} defaultValue={s.lead_days} onBlur={(e) => save({ leadDays: Number(e.target.value) })} /></Field>
            <Field label="제작 시각(시)"><input className={inputCls} type="number" min={0} max={23} defaultValue={s.lead_hour} onBlur={(e) => save({ leadHour: Number(e.target.value) })} /></Field>
          </>}
          <Field label="승인 마감: 게시 며칠 전(0 = 당일)"><input key={`dd${s.deadline_days}`} className={inputCls} type="number" min={0} max={7} defaultValue={s.deadline_days} onBlur={(e) => save({ deadlineDays: Number(e.target.value) })} data-testid="auto-deadline-days" /></Field>
          <Field label="승인 마감 시각(시)"><input key={`ah${s.approval_hour}`} className={inputCls} type="number" min={0} max={23} defaultValue={s.approval_hour} onBlur={(e) => save({ approvalHour: Number(e.target.value) })} data-testid="auto-approval-hour" /></Field>
          <Field label="마감 몇 시간 전 알림"><input className={inputCls} type="number" min={0} max={72} defaultValue={s.remind_hours} onBlur={(e) => save({ remindHours: Number(e.target.value) })} /></Field>
          <Field label="무알림 시작(시)"><input className={inputCls} type="number" min={0} max={23} defaultValue={s.quiet_start} onBlur={(e) => save({ quietStart: Number(e.target.value) })} /></Field>
          <Field label="무알림 끝(시)"><input className={inputCls} type="number" min={0} max={23} defaultValue={s.quiet_end} onBlur={(e) => save({ quietEnd: Number(e.target.value) })} /></Field>
          {data.full !== false && <Field label="마케팅 AI 월 한도($, 비우면 요금제)"><input className={inputCls} type="number" min={0} step="0.5" defaultValue={s.ai_monthly_usd ?? ''} onBlur={(e) => save({ aiMonthlyUsd: e.target.value === '' ? null : Number(e.target.value) })} data-testid="auto-ai-limit" /></Field>}
          {/* 대표 10/25 22:20 결정 15-15: 'AI 도움을 받아 제작' 고지 문구는 더 붙이지 않음 — 입력 칸 뺌(예전 글의 줄은 다듬을 때 뗌) */}
          <div className="space-y-1 pt-5 text-xs">
            <label className="flex items-center gap-1.5 font-semibold text-red-700" title="정기 칸 만들기·자동 제작·밤사이 비서·주간 계획·운영 제안 카드를 모두 멈춥니다. 사람이 누르는 [지금 만들기]·[승인 요청]·수정 요청 반영은 그대로입니다. 다시 자동으로 돌리려면 끄세요."><input type="checkbox" checked={!!s.auto_pause} onChange={(e) => { if (!e.target.checked && !confirm('자동 생성을 다시 켤까요? 정기 칸·자동 제작·밤사이 비서가 다시 돌아갑니다.')) return; save({ autoPause: e.target.checked }); }} data-testid="auto-pause" />자동 생성 일시정지{s.auto_pause ? ' — 지금 멈춤' : ''}</label>
            <label className="flex items-center gap-1.5" title="사진에 사람이 나와도 됩니다. 켜면 ① 생성 사진에 실제 사람처럼 보이는 인물(실존 인물·유명인 닮지 않게)이 나올 수 있고 ② (우리 회사) 직원 얼굴이 보이는 실사는 모자이크 대신 '보정 대기'로 비워 두고 [보정본으로 다시 만들기]에서 다른 사람으로 바꾼 사본을 넣습니다. 지어낸 고객 후기·체험담 검사는 이 칸과 상관없이 항상 켜져 있습니다."><input type="checkbox" checked={s.allow_generated_people} onChange={(e) => save({ allowGeneratedPeople: e.target.checked })} data-testid="auto-allow-people" />사진에 사람 허용</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={s.allow_slideshow} onChange={(e) => save({ allowSlideshow: e.target.checked })} />슬라이드쇼 허용</label>
            <label className="flex items-center gap-1.5" title="정기·밤사이 자동 제작 시안을 승인함에 올리지 않고 초안으로 둡니다. 승인함 아래 '초안 보관'에서 [승인 요청]으로 올릴 수 있습니다."><input type="checkbox" checked={!!s.auto_hold} onChange={(e) => save({ autoHold: e.target.checked })} data-testid="auto-hold" />자동 시안은 승인함 대신 초안으로 보관</label>
            <label className="flex items-center gap-1.5" title="서버 시안에 쓸 실사가 모자라 브랜드 색으로 남은 칸(표지·카드뉴스 장·스토리 프레임)을 같은 브랜드 실사(얼굴이 보이지 않는 사진)를 참고해 실사풍 사진으로 생성해 채웁니다. 한 글에 2장까지, 이번 주·이번 달 크레딧 한도 안에서만. 생성 사진은 자료실 '마케팅/AI 생성(실사 참고)'에 남고 사진 기록에 'AI 생성'으로 보입니다."><input type="checkbox" checked={!!s.photo_gen} onChange={(e) => save({ photoGen: e.target.checked })} data-testid="auto-photo-gen" />사진이 모자라면 실사 참고로 생성(크레딧)</label>
            {data.full !== false && <label className="flex items-center gap-1.5" title="자동 제작 시안이 승인 대기에 오면 시안에 쓴 실사를 AI 로 보정한 사본(사람 지우기·프리미엄 리뉴얼, 구도 유지)으로 바꾼 수정본을 만듭니다. 사진 1장 약 $0.08~0.15, 이번 달 생성 비용 한도 안에서만. 원본 사진은 그대로. 기본 꺼짐."><input type="checkbox" checked={!!s.retouch_auto} onChange={(e) => save({ retouchAuto: e.target.checked })} data-testid="retouch-auto" />자동 시안 실사 AI 보정(생성 비용)</label>}
            <label className="flex items-center gap-1.5" title="켜 두면 릴스·쇼츠·생성 영상은 정기 칸을 만들지 않고 자동 제작도 하지 않습니다. 제작의뢰실에서 사람이 의뢰하는 영상은 그대로."><input type="checkbox" checked={s.video_pause !== false} onChange={(e) => save({ videoPause: e.target.checked })} data-testid="auto-video-pause" />릴스·쇼츠 영상은 자동으로 만들지 않음{s.video_pause !== false ? ' — 영상은 제작의뢰실에서 의뢰' : ''}</label>
            <label className="flex items-center gap-1.5" title="승인된 최신 버전이 예정 시각이 되면 연결된 계정(인스타·페북·스레드·유튜브)에 워크인 서버가 올립니다. 승인이 곧 게시 결정입니다."><input type="checkbox" checked={!!s.auto_publish} onChange={(e) => save({ autoPublish: e.target.checked })} data-testid="auto-publish" />승인되면 예정 시각에 자동 게시(연결 채널)</label>
          </div>
        </div>
      </section>}

      {show('settings') && ed && <section className="rounded-card border border-red-200 bg-white p-4 shadow-card" data-testid="auto-archive">
        <h2 className="text-sm font-semibold text-red-700">미게시 시안 한 번에 보관</h2>
        <p className="mt-1 text-xs text-ink-2">미게시 글(초안·승인 대기·수정 요청·보류)을 한 번에 취소 상태로 보관합니다. 게시됨·승인됨은 그대로. 원래 상태를 기록해 두어 [되돌리기]로 복원할 수 있습니다.</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="danger" onClick={archiveAll} disabled={busy} data-testid="auto-archive-run">미게시 글 전부 보관</Button>
          <Button size="sm" variant="secondary" onClick={unarchive} disabled={busy} data-testid="auto-archive-undo">되돌리기(가장 최근 묶음)</Button>
          {archived && <span className="text-xs text-ink-2" data-testid="auto-archive-result">{archived}</span>}
        </div>
      </section>}

      {show('rules') && <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="auto-rules">
        <h2 className="text-sm font-semibold">게시 규칙 <span className="font-normal text-ink-3">— 기본값: 브랜드마다 2~3일에 한 묶음(유튜브 쇼츠 1 · 인스타 릴스 1 · 블로그 1 · 인스타+페이스북 게시물 1 · 인스타+페이스북 스토리 1)</span></h2>
        <p className="mt-1 text-xs text-ink-2" data-testid="auto-rules-daycap">같은 브랜드·채널·형식(피드·릴스·블로그·스토리 따로)은 하루 2건까지 — 3시간 넘게 띄우고, 규칙이 겹쳐 넘치는 칸은 만들지 않습니다(먼저 만든 규칙 우선). 같은 날 같은 주제·같은 사진은 쓰지 않습니다.</p>
        {ed && <form onSubmit={addBundle} className="mt-2 flex flex-wrap items-center gap-2 rounded-input border border-brand-200 bg-brand-50/40 p-2 text-sm" data-testid="auto-bundle-form">
          <span className="text-xs font-medium text-brand-800">묶음 규칙 만들기</span>
          <select className={cx(inputCls, 'h-8 !w-auto')} value={bundle.brandId} onChange={(e) => setBundle({ ...bundle, brandId: e.target.value })} aria-label="묶음 브랜드"><option value="">브랜드 없음</option>{data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          <select className={cx(inputCls, 'h-8 !w-auto')} value={bundle.mode} onChange={(e) => setBundle({ ...bundle, mode: e.target.value as 'interval' | 'weekdays' })} aria-label="묶음 방식" data-testid="auto-bundle-mode"><option value="interval">n일마다</option><option value="weekdays">요일 지정</option></select>
          {bundle.mode === 'interval' ? <>
            <select className={cx(inputCls, 'h-8 !w-auto')} value={bundle.intervalDays} onChange={(e) => setBundle({ ...bundle, intervalDays: Number(e.target.value) })} aria-label="묶음 주기" data-testid="auto-bundle-interval"><option value={2}>2일마다</option><option value={3}>3일마다</option></select>
            <input type="date" className={cx(inputCls, 'h-8 !w-auto')} value={bundle.startDate} onChange={(e) => setBundle({ ...bundle, startDate: e.target.value })} aria-label="시작일" />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={bundle.skipWeekend} onChange={(e) => setBundle({ ...bundle, skipWeekend: e.target.checked })} data-testid="auto-bundle-skip-weekend" />주말 건너뛰기(다음 평일)</label>
          </> : <span className="flex flex-wrap items-center gap-1">{DOW.map((d, k) => <button key={d} type="button" onClick={() => setBundle({ ...bundle, weekdays: bundle.weekdays.includes(k) ? bundle.weekdays.filter((x) => x !== k) : [...bundle.weekdays, k].sort() })}
            className={cx('size-7 rounded-full border text-xs', bundle.weekdays.includes(k) ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white')} aria-pressed={bundle.weekdays.includes(k)} data-testid={`auto-bundle-dow-${k}`}>{d}</button>)}</span>}
          <span className="flex flex-wrap items-center gap-1 text-xs" data-testid="auto-bundle-times">{BUNDLE_KINDS.map((k) => <label key={k} className={cx('flex items-center gap-0.5', !bundle.kinds.includes(k) && 'opacity-50')}>
            {/* 270차 #808: 묶음에 넣을 종류 고르기(스토리 빼기 등) */}
            <input type="checkbox" checked={bundle.kinds.includes(k)} onChange={(e) => setBundle({ ...bundle, kinds: e.target.checked ? BUNDLE_KINDS.filter((x) => x === k || bundle.kinds.includes(x)) : bundle.kinds.filter((x) => x !== k) })} aria-label={`${KIND[k]} 넣기`} data-testid={`auto-bundle-kind-${k}`} />{KIND[k]}<input type="time" className={cx(inputCls, 'h-7 !w-auto px-1')} value={bundle.times[k]} onChange={(e) => setBundle({ ...bundle, times: { ...bundle.times, [k]: e.target.value } })} aria-label={`${KIND[k]} 시각`} data-testid={`auto-bundle-time-${k}`} /></label>)}</span>
          <Button type="submit" size="sm" disabled={!bundle.kinds.length} data-testid="auto-bundle-add">묶음 {bundle.kinds.length}개 추가</Button>
        </form>}
        {ed && bundleGroups(data.rules).map((g) => <BundleTimes key={g.key} bundleKey={g.key} brand={g.brand} rules={g.rules} onDone={reload} />)}
        <ul className="mt-2 divide-y divide-line text-sm">{data.rules.map((r) => (
          <li key={r.id} className={cx('flex flex-wrap items-center gap-2 py-2', !r.active && 'opacity-50')} data-testid="auto-rule">
            <span className="font-medium">{r.brand ?? '브랜드 없음'}</span><span className="text-xs text-ink-2">{CHANNELS[r.channel as keyof typeof CHANNELS]}{(r.cross_channels ?? []).length ? `+${(r.cross_channels as string[]).map((c) => CROSS[c] ?? c).join('·')}` : ''} · {KIND[r.kind]} · {r.interval_days ? `${r.interval_days}일마다(${r.anchor_date ?? ''}부터${r.skip_weekend ? '·주말 건너뜀' : ''})` : (r.weekdays as number[]).map((d) => DOW[d]).join('·')} {r.post_time}{r.topic_hint ? ` · ${r.topic_hint}` : ''}{r.bundle_key && <span className="ml-1 rounded-full bg-brand-50 px-1.5 text-[11px] text-brand-700">묶음</span>}</span>
            {!ed && <ModeChip mode={r.mode} />}
            {ed && <span className="ml-auto flex flex-wrap items-center gap-1.5"><ModeToggle value={asMode(r.mode)} testId="auto-rule-row-mode" onChange={async (m) => { try { await api(`/api/marketing/auto/rules/${r.id}`, { method: 'PATCH', body: { mode: m } }); toast.ok(m === 'ad' ? '광고형으로 — 아직 안 만든 칸도 광고형으로 만듭니다' : '콘텐츠형으로 — 아직 안 만든 칸도 콘텐츠형으로 만듭니다'); reload(); } catch (e: any) { toast.error(e.message); } }} />
              <Button size="sm" variant="secondary" onClick={async () => { await api(`/api/marketing/auto/rules/${r.id}`, { method: 'PATCH', body: { active: !r.active } }); reload(); }}>{r.active ? '멈춤' : '켜기'}</Button>
              <Button size="sm" variant="secondary" onClick={async () => { if (!confirm('규칙을 지울까요? 아직 제작 안 한 칸도 같이 지워집니다.')) return; await api(`/api/marketing/auto/rules/${r.id}`, { method: 'DELETE' }); reload(); }}>지우기</Button></span>}
          </li>))}{!data.rules.length && <li className="py-2 text-xs text-ink-3">규칙이 없습니다 — 예: 인스타그램 피드 화·목 10:00</li>}</ul>
        {ed && <form onSubmit={addRule} className="mt-3 grid gap-2 sm:grid-cols-6" data-testid="auto-rule-form">
          <select className={inputCls} value={rule.brandId} onChange={(e) => setRule({ ...rule, brandId: e.target.value })} aria-label="브랜드"><option value="">브랜드 없음</option>{data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          <select className={inputCls} value={rule.channel} onChange={(e) => setRule({ ...rule, channel: e.target.value })} aria-label="채널">{Object.entries(CHANNELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select className={inputCls} value={rule.kind} onChange={(e) => setRule({ ...rule, kind: e.target.value })} aria-label="종류" data-testid="auto-rule-kind">{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <span className="flex flex-wrap items-center gap-1">{DOW.map((d, k) => <button key={d} type="button" onClick={() => setRule({ ...rule, weekdays: rule.weekdays.includes(k) ? rule.weekdays.filter((x) => x !== k) : [...rule.weekdays, k] })}
            className={cx('size-7 rounded-full border text-xs', rule.weekdays.includes(k) ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white')} aria-pressed={rule.weekdays.includes(k)} aria-label={`${d}요일`}>{d}</button>)}</span>
          <input type="time" className={inputCls} value={rule.postTime} onChange={(e) => setRule({ ...rule, postTime: e.target.value })} aria-label="게시 시각" />
          <Button type="submit" disabled={!rule.weekdays.length} data-testid="auto-rule-add">규칙 추가</Button>
          <input className={cx(inputCls, 'sm:col-span-6')} value={rule.topicHint} onChange={(e) => setRule({ ...rule, topicHint: e.target.value })} placeholder="주제 힌트(선택) — 예: 신제품 소개, 고객 사례" aria-label="주제 힌트" />
          {/* #499-1 용도: 콘텐츠형(참여)·광고형(전환) — AI 가 쓰는 첫 줄·구성과 훅 채점이 다름 */}
          <span className="flex flex-wrap items-center gap-2 text-xs text-ink-2 sm:col-span-6"><span className="font-medium text-ink">용도</span><ModeToggle value={rule.mode} onChange={(m) => setRule({ ...rule, mode: m })} testId="auto-rule-mode" /><span className="text-ink-3">{MODE_HINT[rule.mode]}</span></span>
        </form>}
      </section>}

      {show('brands') && ed && <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="auto-brands">
        <h2 className="text-sm font-semibold">브랜드 키트</h2>
        {/* 로컬 10/19: 회사 정보(사업 소개·고객·말투·주의할 점)와 같은 칸 + 'AI 로 정리' — 한 번 정리하면 마케팅 원고·메일 시안·영업 제안서가 함께 씀 */}
        <details className="mt-2 rounded-input border border-line p-2" data-testid="brand-company-ai"><summary className="cursor-pointer text-xs font-medium">회사 소개·말투·주의할 점(모든 브랜드 공통) — AI 로 정리</summary><div className="mt-2"><CompanyAiProfile compact /></div></details>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input className={cx(inputCls, 'w-48')} value={nb.name} onChange={(e) => setNb({ ...nb, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addBrand(); } }} placeholder="새 브랜드 이름" maxLength={40} aria-label="새 브랜드 이름" data-testid="auto-brand-name" />
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={nb.test} onChange={(e) => setNb({ ...nb, test: e.target.checked })} />시험 모드로</label>
          <Button type="button" size="sm" onClick={addBrand} disabled={!nb.name.trim() || busy} data-testid="auto-brand-add">브랜드 추가</Button>
        </div>
        {!data.brands.length && <p className="mt-2 text-xs text-ink-3">브랜드가 없습니다 — 추가하면 말투·금지어·시험 모드를 정하고 주간 규칙에서 고를 수 있습니다.</p>}
        <ul className="mt-2 space-y-2">{data.brands.map((b) => (
          <li key={`${b.id}:${kitVer[b.id] ?? 0}`} className="grid gap-2 sm:grid-cols-[8rem_1fr_1fr_auto]"><span className="pt-2 text-sm font-medium"><span>{b.name}</span>{b.stock && <span className={cx('mt-0.5 block text-xs font-normal', b.stock.unused < 5 ? 'text-red-700' : 'text-ink-3')} data-testid="auto-brand-stock" title="이 브랜드 이름이 든 실사 중 무엇이 찍혔는지 알고 흔들리지 않은 사진 · 한 번 시안·게시에 쓴 사진은 다시 쓰지 않음">실사 {b.stock.usable}장 · 안 쓴 {b.stock.unused}장</span>}</span>
            <input className={inputCls} defaultValue={b.tone ?? ''} placeholder="말투(예: 친근·전문적)" onBlur={(e) => api(`/api/marketing/auto/brands/${b.id}`, { method: 'PATCH', body: { tone: e.target.value || null } }).then(reload)} aria-label={`${b.name} 말투`} />
            <input className={inputCls} defaultValue={b.banned_words.join(', ')} placeholder="금지어(쉼표)" onBlur={(e) => api(`/api/marketing/auto/brands/${b.id}`, { method: 'PATCH', body: { bannedWords: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) } }).then(reload)} aria-label={`${b.name} 금지어`} />
            <label className="flex items-center gap-1.5 text-xs" title="알림은 실행한 사람에게만, 승인함에 [시험] 표시, 게시 확인 안 됨"><input type="checkbox" checked={b.test_mode} onChange={(e) => api(`/api/marketing/auto/brands/${b.id}`, { method: 'PATCH', body: { testMode: e.target.checked } }).then(reload)} data-testid="auto-brand-test" />시험 모드</label>
            <BrandKitAi brand={b} catalog={data.feedCatalog} onSaved={async () => { await reload(); setKitVer((m) => ({ ...m, [b.id]: (m[b.id] ?? 0) + 1 })); }} />
            <div className="grid gap-2 sm:col-span-4 sm:grid-cols-3 sm:pl-[8.5rem]">
              <textarea className={cx(inputCls, 'min-h-16')} defaultValue={b.intro ?? ''} placeholder="브랜드 소개(무엇을 하는 곳인지)" maxLength={1000} onBlur={(e) => api(`/api/marketing/auto/brands/${b.id}`, { method: 'PATCH', body: { intro: e.target.value } }).then(reload)} aria-label={`${b.name} 소개`} data-testid="auto-brand-intro" />
              <textarea className={cx(inputCls, 'min-h-16')} defaultValue={b.products ?? ''} placeholder="주력 상품·서비스" maxLength={1000} onBlur={(e) => api(`/api/marketing/auto/brands/${b.id}`, { method: 'PATCH', body: { products: e.target.value } }).then(reload)} aria-label={`${b.name} 주력 상품`} />
              <textarea className={cx(inputCls, 'min-h-16')} defaultValue={b.weekly_topic ?? ''} placeholder="이번 주 주제(선택)" maxLength={300} onBlur={(e) => api(`/api/marketing/auto/brands/${b.id}`, { method: 'PATCH', body: { weeklyTopic: e.target.value } }).then(reload)} aria-label={`${b.name} 이번 주 주제`} />
            </div>
            {/* 대표 02:30 ③ 광고 예산 브랜드 축: 우선순위(1 = 최우선)·비중(%)·메모(바디랩 지역 한정 등). 비워 두면 이름 기본값(하이링크 40·워크인 35·바디랩 15·다짐 10, 그 외 균등) */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs sm:col-span-4 sm:pl-[8.5rem]" data-testid={`brand-ad-${b.name}`}><span className="text-ink-3">광고 예산</span>
              <input className={cx(inputCls, 'h-8 w-20 py-0 text-xs')} defaultValue={b.ad_priority ?? ''} placeholder="우선순위" inputMode="numeric" onBlur={(e) => api(`/api/marketing/auto/brands/${b.id}`, { method: 'PATCH', body: { adPriority: e.target.value ? Number(e.target.value) : null } }).then(reload)} aria-label={`${b.name} 광고 우선순위`} data-testid="brand-ad-priority" />
              <input className={cx(inputCls, 'h-8 w-20 py-0 text-xs')} defaultValue={b.ad_share ?? ''} placeholder="비중 %" inputMode="decimal" onBlur={(e) => api(`/api/marketing/auto/brands/${b.id}`, { method: 'PATCH', body: { adShare: e.target.value ? Number(e.target.value) : null } }).then(reload)} aria-label={`${b.name} 광고 비중`} data-testid="brand-ad-share" />
              <input className={cx(inputCls, 'h-8 min-w-48 flex-1 py-0 text-xs')} defaultValue={b.ad_note ?? ''} placeholder="메모(예: 지역 한정 천안 두정·성정)" maxLength={300} onBlur={(e) => api(`/api/marketing/auto/brands/${b.id}`, { method: 'PATCH', body: { adNote: e.target.value } }).then(reload)} aria-label={`${b.name} 광고 메모`} data-testid="brand-ad-note" /></div>
            {data.feedCatalog && <BrandFeedKit brand={b} catalog={data.feedCatalog} onSaved={reload} />}
            <BrandVideoKit brand={b} onSaved={reload} />
            <BrandFacts brand={b} onSaved={reload} />
            <BrandExamples brand={b} onSaved={reload} />
            <BrandVoice brand={b} onSaved={reload} />
            <BrandMerge brand={b} brands={data.brands} onDone={reload} /></li>))}</ul>
        <p className="mt-2 text-xs text-ink-3">원고 재료: 브랜드 소개·주력 상품·이번 주 주제(없으면 이번 달 소식 → 주제 풀) + 사실 카드 + 같은 형식 잘 된 예시 글 + 회사 AI 프로필 + 마케팅 자료실 사진의 AI 설명(아래 &lsquo;사진 AI 설명&rsquo;). 재료가 없으면 시안 대신 “주제 필요” 카드로 묻습니다. 말투 프로필은 모든 원고·자막이 읽고, 다 쓴 원고는 글 품질 엔진(훅 점수·사람다움 점수·채널 검사)을 거칩니다.</p>
      </section>}

      {show('brands') && ed && <MktPhotos />}

      {show('now') && <section id="requests" className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="auto-requests">
        <h2 className="text-sm font-semibold">제작 요청 카드</h2>
        <ul className="mt-2 space-y-2">{data.requests.map((q) => (
          <li key={q.id} className={cx('rounded-input border p-3 text-sm', q.status === 'needs_approval' ? 'border-amber-300 bg-amber-50' : 'border-line')} data-testid="auto-request">
            <div className="flex flex-wrap items-center gap-2"><b>{REQ[q.kind]}</b><span className="text-xs text-ink-2">{q.title} · {q.scheduled_at ? fmtDateTime(q.scheduled_at) : ''}{q.kind !== 'topic' && ` · 예상 ${q.est_credits}크레딧`}</span>
              {q.status === 'needs_approval' && <span className="text-xs font-semibold text-amber-800">{q.reason}</span>}</div>
            {q.brief_id && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] text-brand-800" data-testid="auto-req-brief">제작의뢰실</span>}
            {/* M3 글 줄이기: 의뢰 내용은 3줄까지 — [전체 보기]로 펼침(글자는 그대로 있어 복사·검색 가능) */}
            {q.brief && <><p className={cx('mt-1 whitespace-pre-wrap text-xs text-ink-2', !openBrief.has(q.id) && 'line-clamp-3')} data-testid="auto-req-brief-text">{openBrief.has(q.id) || q.brief.length <= 180 ? q.brief : `${q.brief.slice(0, 160)}…`}</p>{/* #275 데스크톱 12/09 재측정: 3줄 접기는 화면에서만 가려져 글자 수(13,645자)가 그대로 — 접힌 동안은 앞 160자만 그림 */}
              {q.brief.split('\n').length > 3 || q.brief.length > 180 ? <button type="button" className="text-[11px] text-brand-700 underline" onClick={() => setOpenBrief((x) => { const n = new Set(x); if (n.has(q.id)) n.delete(q.id); else n.add(q.id); return n; })} data-testid="auto-req-brief-more">{openBrief.has(q.id) ? '접기' : '전체 보기'}</button> : null}</>}
            {q.ref_ids?.length > 0 && <div className="mt-2" data-testid="auto-req-refs"><p className="text-xs font-medium text-ink-2">참고 사진 {q.ref_ids.length}장 — 영상 장면의 바탕으로 넘깁니다</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">{q.ref_ids.map((r: string) => (
                <li key={r}><a href={`/api/library/${r}/download?inline=1`} target="_blank" rel="noreferrer" className="block size-16 overflow-hidden rounded-input border border-line bg-canvas"><img src={`/api/library/${r}/download?inline=1`} alt="참고 사진" loading="lazy" className="size-full object-cover" /></a></li>))}</ul></div>}
            {q.content_id && q.kind !== 'topic' && <a href={`/s/marketing/approvals?c=${q.content_id}`} className="mt-1 inline-block text-xs text-brand-700 underline-offset-2 hover:underline" data-testid="auto-req-draft">원고 전체 보기</a>}
            <div className="mt-2 flex flex-wrap items-end gap-2">
              {q.kind === 'topic' ? (<>
                <input className={cx(inputCls, 'h-8 min-w-0 flex-1 py-1 text-xs')} value={topics[q.id] ?? ''} onChange={(e) => setTopics({ ...topics, [q.id]: e.target.value })} placeholder="이번 글 주제(예: 11월 신제품 출시 소식)" maxLength={300} aria-label="주제" data-testid="auto-topic" />
                <Button size="sm" onClick={() => act(q.id, 'done')} disabled={(topics[q.id] ?? '').trim().length < 2} data-testid="auto-topic-send">주제 보내기</Button></>)
              : q.status === 'needs_approval' ? (ed && <Button size="sm" onClick={() => act(q.id, 'approve')} data-testid="auto-req-approve">제작 승인</Button>) : (<>
                <MediaPick value={done[q.id]?.media ?? []} onChange={(m) => setDone({ ...done, [q.id]: { credits: done[q.id]?.credits ?? '', media: m } })} />
                <input className={cx(inputCls, 'h-8 w-28 py-1 text-xs')} type="number" placeholder={`사용 ${q.est_credits}`} value={done[q.id]?.credits ?? ''} onChange={(e) => setDone({ ...done, [q.id]: { media: done[q.id]?.media ?? [], credits: e.target.value } })} aria-label="실제 사용 크레딧" />
                <Button size="sm" onClick={() => act(q.id, 'done')} data-testid="auto-req-done">제작 완료</Button></>)}
              <Button size="sm" variant="secondary" onClick={() => act(q.id, 'cancel')}>{q.kind === 'topic' ? '이번 칸 건너뛰기' : '취소'}</Button>
            </div>
          </li>))}{!data.requests.length && <li className="text-xs text-ink-3">열린 제작 요청이 없습니다</li>}</ul>
      </section>}

      {show('log') && <section className="rounded-card border border-line bg-white p-4 shadow-card">
        <h2 className="text-sm font-semibold">크레딧 원장(최근 30건)</h2>
        <ul className="mt-2 divide-y divide-line text-xs">{data.ledger.map((l, k) => (
          <li key={k} className="flex gap-2 py-1"><span className="w-28 shrink-0 text-ink-3">{fmtDateTime(l.created_at)}</span><span className="flex-1 truncate">{l.title ?? '—'}{l.version ? ` v${l.version}` : ''} · {l.note}</span><span className="tabular-nums font-medium">{l.credits}</span></li>))}
          {!data.ledger.length && <li className="py-1 text-ink-3">기록 없음</li>}</ul>
      </section>}
      </>}
    </div>
  );
}

/** 로컬 10/20 보완 ②: 이미 만든 묶음(브랜드별)의 종류별 게시 시각·요일/주기·주말 건너뛰기를 한 번에 */
function bundleGroups(rules: any[]) {
  const m = new Map<string, { key: string; brand: string; rules: any[] }>();
  for (const r of rules) if (r.bundle_key) { const g = m.get(r.bundle_key) ?? { key: r.bundle_key, brand: r.brand ?? '브랜드 없음', rules: [] as any[] }; g.rules.push(r); m.set(r.bundle_key, g); }
  return [...m.values()];
}
function BundleTimes({ bundleKey, brand, rules, onDone }: { bundleKey: string; brand: string; rules: any[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const first = rules[0];
  const [times, setTimes] = useState<Record<string, string>>(Object.fromEntries(BUNDLE_KINDS.map((k) => [k, (rules.find((r) => r.kind === k)?.post_time ?? BUNDLE_TIMES[k]).slice(0, 5)])));
  const [mode, setMode] = useState<'interval' | 'weekdays'>(first.interval_days ? 'interval' : 'weekdays');
  const [weekdays, setWeekdays] = useState<number[]>(first.interval_days ? [1, 3, 5] : (first.weekdays as number[]));
  const [intervalDays, setIntervalDays] = useState<number>(first.interval_days ?? 3);
  const [skipWeekend, setSkipWeekend] = useState<boolean>(!!first.skip_weekend);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const body = mode === 'weekdays' ? { bundleKey, times, weekdays } : { bundleKey, times, intervalDays, skipWeekend, weekdays: [] };
      const r = await api<{ planned: number }>('/api/marketing/auto/bundle', { method: 'PATCH', body }); toast.ok(`${brand} 묶음을 바꿨습니다 — 앞으로 2주 칸 ${r.planned}개`); setOpen(false); onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="mt-2 rounded-input border border-line p-2 text-xs" data-testid="bundle-group" data-brand={brand}>
      <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-testid="bundle-group-toggle">
        <span className="rounded-full bg-brand-50 px-1.5 text-[11px] text-brand-700">묶음</span><b>{brand}</b>
        <span className="text-ink-2">{first.interval_days ? `${first.interval_days}일마다${first.skip_weekend ? '·주말 건너뜀' : ''}` : (first.weekdays as number[]).map((d) => DOW[d]).join('·')} · {BUNDLE_KINDS.map((k) => `${KIND[k]} ${(rules.find((r) => r.kind === k)?.post_time ?? '').slice(0, 5)}`).join(' · ')}</span>
        <span className="ml-auto text-brand-700">{open ? '닫기' : '시각·요일 한 번에 바꾸기'}</span>
      </button>
      {open && (
        <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="bundle-edit">
          <select className={cx(inputCls, 'h-7 !w-auto')} value={mode} onChange={(e) => setMode(e.target.value as 'interval' | 'weekdays')} aria-label="묶음 방식"><option value="interval">n일마다</option><option value="weekdays">요일 지정</option></select>
          {mode === 'interval' ? <>
            <select className={cx(inputCls, 'h-7 !w-auto')} value={intervalDays} onChange={(e) => setIntervalDays(Number(e.target.value))} aria-label="주기"><option value={2}>2일마다</option><option value={3}>3일마다</option></select>
            <label className="flex items-center gap-1"><input type="checkbox" checked={skipWeekend} onChange={(e) => setSkipWeekend(e.target.checked)} data-testid="bundle-skip-weekend" />주말 건너뛰기</label>
          </> : <span className="flex flex-wrap items-center gap-1">{DOW.map((d, k) => <button key={d} type="button" onClick={() => setWeekdays(weekdays.includes(k) ? weekdays.filter((x) => x !== k) : [...weekdays, k].sort())}
            className={cx('size-6 rounded-full border text-[11px]', weekdays.includes(k) ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white')} aria-pressed={weekdays.includes(k)} data-testid={`bundle-dow-${k}`}>{d}</button>)}</span>}
          {BUNDLE_KINDS.map((k) => <label key={k} className="flex items-center gap-0.5">{KIND[k]}<input type="time" className={cx(inputCls, 'h-7 !w-auto px-1')} value={times[k]} onChange={(e) => setTimes({ ...times, [k]: e.target.value })} aria-label={`${KIND[k]} 시각`} data-testid={`bundle-time-${k}`} /></label>)}
          <Button size="sm" onClick={save} disabled={busy} data-testid="bundle-save">저장(제작 전 칸도 옮김)</Button>
        </div>
      )}
    </div>
  );
}

/** 270차 #809 내부 회사 이미지·영상 생성 월 실제 비용 한도(원) — 정하면 요금제의 크레딧·영상 편수·재생성 횟수 대신 이 금액으로만 막음 */
type Trial = { month: string; bar: number; perCreditKrw: number; plan: { code: string; label: string; price: number | null } | null; otherTextKrw: number;
  brands: { id: string; name: string; test: boolean; produced: number; textKrw: number; credits: number; creditKrw: number; costKrw: number; approved: number; changes: number; decided: number; approvalRate: number | null }[];
  total: { produced: number; textKrw: number; creditKrw: number; costKrw: number; approved: number; changes: number; decided: number; approvalRate: number | null; ratio: number | null } };
function TrialView() {
  const { data } = useApi<Trial>('/api/marketing/auto/trial');
  if (!data) return null;
  const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
  const pct = (r: number | null) => (r === null ? '-' : `${Math.round(r * 100)}%`);
  const t = data.total; const price = data.plan?.price ?? null;
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="auto-trial">
      <h2 className="text-sm font-semibold">상용화 시험 · {Number(data.month.slice(5))}월</h2>
      <p className="mt-1 text-xs text-ink-2" data-testid="auto-trial-summary">
        {data.plan ? `${data.plan.label} 요금제` : '요금제 없음'}{price ? ` ${won(price)}` : ' · 가격 미정'} 기준 · 이번 달 원가 <b className="tabular-nums">{won(t.costKrw)}</b>
        {t.ratio !== null && <> · 원가율 <b className="tabular-nums" data-testid="auto-trial-ratio">{pct(t.ratio)}</b></>}
        {' '}· 승인률 <b className={cx('tabular-nums', t.approvalRate !== null && t.approvalRate < data.bar && 'text-red-700')} data-testid="auto-trial-rate">{pct(t.approvalRate)}</b>(문턱 {pct(data.bar)})
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[34rem] text-xs tabular-nums">
          <thead className="text-left text-ink-3"><tr><th className="py-1 font-medium">브랜드</th><th className="font-medium">만든 글</th><th className="font-medium">글 작성</th><th className="font-medium">이미지·영상 생성</th><th className="font-medium">원가</th><th className="font-medium">승인률</th><th className="font-medium">수정 요청</th></tr></thead>
          <tbody>
            {data.brands.map((b) => <tr key={b.id} className="border-t border-line" data-testid="auto-trial-row">
              <td className="py-1">{b.name}{b.test && <span className="ml-1 text-ink-3">(시험)</span>}</td><td>{b.produced}건</td><td>{won(b.textKrw)}</td><td>{b.credits}크레딧 · {won(b.creditKrw)}</td><td className="font-semibold">{won(b.costKrw)}</td>
              <td className={cx(b.approvalRate !== null && b.approvalRate < data.bar && 'text-red-700')}>{pct(b.approvalRate)}{b.decided ? ` (${b.approved}/${b.decided})` : ''}</td><td>{b.changes}건</td></tr>)}
            {data.otherTextKrw > 0 && <tr className="border-t border-line text-ink-2"><td className="py-1" colSpan={2}>브랜드 모름(예전 기록·키트 AI 등)</td><td>{won(data.otherTextKrw)}</td><td /><td>{won(data.otherTextKrw)}</td><td /><td /></tr>}
            <tr className="border-t-2 border-line font-semibold" data-testid="auto-trial-total"><td className="py-1">합계</td><td>{t.produced}건</td><td>{won(t.textKrw)}</td><td>{won(t.creditKrw)}</td><td>{won(t.costKrw)}</td><td>{pct(t.approvalRate)}{t.decided ? ` (${t.approved}/${t.decided})` : ''}</td><td>{t.changes}건</td></tr>
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[11px] text-ink-3">우리 회사 관리자만 봅니다. 생성 비용은 1크레딧 {won(data.perCreditKrw)}(높은 쪽)으로 셈합니다. 브랜드별 글 작성 비용은 10/30부터 쌓인 기록으로 나눕니다.</p>
    </section>
  );
}

/** 12/03 대표 검수(데스크톱 ①) "지나치기 쉽지 않게": 사진 보정 결과 — 승인함 [보정본으로 다시 만들기]·시험 칸에서 만든 원본 | 보정 비교 사진을 최근 순으로 크게 · 검사 결과 · 들어간 글 */
type RtItem = { compareId: string; at: string; resultId: string | null; srcTitle: string; method: string | null; swap: boolean; trial: boolean; staged: boolean;
  check: { ok: boolean; why: string } | null; content: { id: string; title: string; status: string } | null;
  removed: string[] | null; tone: string | null; owner: { ok: boolean; at: string } | null };
function RetouchResults() {
  const { data, reload } = useApi<{ items: RtItem[]; judged: number; differ: number }>('/api/marketing/retouch-results');
  // 12/03 03:50 데스크톱 3): 대표 눈 검수 — AI 검사가 지나치게 엄격한지 가리는 근거 · 쓸 만함 = 시안 사진 후보에 넣음, 안 됨 = 뺌(같은 단추를 다시 누르면 판단 지우기)
  const judge = async (id: string, ok: boolean | null) => { try { await api('/api/marketing/retouch-results', { body: { resultId: id, ok } }); reload(); } catch (e: any) { toast.error(e.message); } };
  const [all, setAll] = useState(false);
  const items = data?.items ?? []; const shown = all ? items : items.slice(0, 6);
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="retouch-results">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2 className="text-base font-semibold">사진 보정 결과</h2>
        <span className="text-xs text-ink-3">원본 | 보정 나란히 · 최근 순 · 검사에 걸린 사진은 시안에 넣지 않습니다(대표가 [쓸 만함]을 누르면 넣음)</span>
        {!!data?.judged && <span className="text-xs text-ink-2" data-testid="retouch-results-differ">대표 판단 {data.judged}장 중 AI 검사와 다른 판단 {data.differ}장</span>}
      </div>
      {!data ? <Skeleton className="mt-3 h-40" /> : !items.length ? <p className="mt-2 text-sm text-ink-3" data-testid="retouch-results-empty">아직 보정한 사진이 없습니다. 승인함 카드의 [보정본으로 다시 만들기]나 아래 시험 칸에서 만들면 여기에 원본과 나란히 보입니다.</p> : (
        <ul className="mt-3 grid gap-4 md:grid-cols-2">{shown.map((r) => (
          <li key={r.compareId} className="min-w-0" data-testid="retouch-result">
            <a href={`/api/library/${r.compareId}/download?inline=1`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-input border border-line bg-canvas" aria-label={`${r.srcTitle} 원본과 보정 비교 크게 보기`}>
              <img src={`/api/library/${r.compareId}/download?inline=1`} alt="" loading="lazy" className="block aspect-[2/1] h-auto w-full object-contain" />
            </a>
            <p className="mt-1.5 truncate text-sm font-medium">{r.srcTitle}</p>
            <p className="text-xs text-ink-2">{[r.method ?? '보정', r.swap ? '사람 바꾸기' : '', r.staged ? '연출 컷' : '', r.trial ? '시험 칸' : ''].filter(Boolean).join(' · ')} · {fmtDateTime(r.at)}</p>
            {r.check && <p className={cx('break-words text-xs', r.check.ok ? 'text-green-700' : 'text-red-700')} data-testid="retouch-result-check">{r.check.ok ? '검사 통과' : `검사 걸림(${r.owner?.ok ? '대표가 쓸 만함 — 시안 후보에 넣음' : '시안에 안 넣음'})`} · {r.check.why}</p>}
            {(r.removed || r.tone) && <p className="break-words text-xs text-ink-2" data-testid="retouch-result-tone">{[r.removed ? (r.removed.length ? `지운 것: ${r.removed.join('·')}` : '지울 물건 없음') : '', r.tone ? `색 보정: ${r.tone}` : ''].filter(Boolean).join(' · ')}</p>}
            {r.resultId && <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs" data-testid="retouch-result-owner">
              <span className="text-ink-3">대표 판단</span>
              <Button size="sm" variant={r.owner?.ok === true ? 'primary' : 'secondary'} aria-pressed={r.owner?.ok === true} onClick={() => judge(r.resultId!, r.owner?.ok === true ? null : true)} data-testid="retouch-owner-ok">쓸 만함</Button>
              <Button size="sm" variant={r.owner?.ok === false ? 'primary' : 'secondary'} aria-pressed={r.owner?.ok === false} onClick={() => judge(r.resultId!, r.owner?.ok === false ? null : false)} data-testid="retouch-owner-no">안 됨</Button>
            </div>}
            <div className="mt-1 flex min-w-0 flex-wrap gap-x-3 gap-y-0.5 text-xs">
              {r.content && <Link href={`/s/marketing/approvals?c=${r.content.id}`} className="min-w-0 break-words font-semibold text-brand-700 underline" data-testid="retouch-result-content">들어간 글: {r.content.title}</Link>}
              {r.resultId && <a href={`/api/library/${r.resultId}/download?inline=1`} target="_blank" rel="noreferrer" className="text-brand-700 underline">보정 사진만 크게</a>}
            </div>
          </li>))}</ul>)}
      {items.length > 6 && <button type="button" className="mt-3 text-sm font-semibold text-brand-700 underline" onClick={() => setAll(!all)} data-testid="retouch-results-more">{all ? '6장만 보기' : `${items.length}장 모두 보기`}</button>}
      <RetouchTrial />
    </section>
  );
}

/** 12/01 재변환 시험(관리자·우리 회사): 자료실 사진 → 방식·모델 → 보정 사진(원본 | 결과 나란히) → 그 사진으로 영상 — 누적 $3 넘으면 서버가 거절 */
type TrialRun = { id: string; kind: 'image' | 'video'; at: string; fileId: string; method?: string; model: string; estUsd: number; estFrom?: 'api' | 'fallback'; estRaw?: string; aspect?: string; status: 'generating' | 'done' | 'failed'; resultId?: string | null; compareId?: string | null; error?: string | null; check?: { ok: boolean; why: string };
  remove?: string[]; tone?: string; brands?: boolean; refundedUsd?: number; refundWhy?: string; retryOf?: string; retry?: { runId?: string; skipped?: string }; closeup?: boolean;
  step?: 'erase' | 'renew'; nextModel?: string; next?: { runId?: string; skipped?: string }; chainOf?: string; stagedWhy?: string };
function RetouchTrial() {
  const { data, reload } = useApi<{ capUsd: number; spentUsd: number; leftUsd: number; methods: { key: string; label: string }[]; models: { key: string; label: string }[]; runs: TrialRun[] }>('/api/marketing/retouch-trial');
  const [f, setF] = useState({ fileId: '', method: 'swap_people', model: 'alibaba/qwen-image-3/edit', aspect: 'auto' }); const [busy, setBusy] = useState(false);
  const [va, setVa] = useState('9:16'); // 12/02 영상 비율 — 영상 모델은 시작 사진 비율을 따르므로 서버가 이 비율로 가운데 잘라 보냄
  if (!data) return null;
  const run = async (b: Record<string, unknown>) => { setBusy(true); try { await api('/api/marketing/retouch-trial', { body: b }); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); reload(); } };
  const label = (k?: string) => data.methods.find((m) => m.key === k)?.label ?? '영상';
  const thumb = (id: string, video = false) => (video
    ? <video src={`/api/library/${id}/download?inline=1`} controls playsInline preload="metadata" className="h-32 w-24 rounded-input border border-line bg-canvas object-cover" />
    : <a href={`/api/library/${id}/download?inline=1`} target="_blank" rel="noreferrer"><img src={`/api/library/${id}/download?inline=1`} alt="" loading="lazy" className="h-32 w-24 rounded-input border border-line bg-canvas object-cover" /></a>);
  return (
    <details className="mt-3 rounded-input border border-line p-3 text-xs" data-testid="retouch-trial">
      <summary className="cursor-pointer text-sm font-medium">사진 보정 시험 칸(관리자) · 쓴 금액 ${data.spentUsd.toFixed(3)} / ${data.capUsd}</summary>
      <p className="mt-1 text-ink-3">&lsquo;현장 그대로 다듬기&rsquo;는 AI 가 이 사진에서 지울 물건(정수기·박스·전선·종이 안내문 등)을 골라 그것만 지운 뒤 서버 색 보정을 합니다(지울 것이 없으면 색 보정만, 0원). &lsquo;색 보정만&rsquo;은 편집 모델 없이 0원입니다.
        &lsquo;2단계&rsquo;는 지울 것을 Qwen 으로 먼저 지운 뒤 그 결과에 고른 모델로 광고 리뉴얼(강)을 합니다(두 단계 합계로 한도 확인, 검사에서 남은 글자·물건은 한 번 더 지움, 소화기를 지우면 연출 컷으로 기록).
        그 밖에 자료실 사진을 사람 바꾸기·사람 지우기·시설 채우기·프리미엄 리뉴얼·광고 사진으로 새로(현장 참고)로 고쳐 &lsquo;마케팅/AI 보정&rsquo;에 새 파일로 저장하고 원본 | 결과 비교 사진도 같이 둡니다(원본은 그대로). 실행 전 예상 금액을 읽어 누적 ${data.capUsd}를 넘으면 실행하지 않습니다.</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <input className={cx(inputCls, 'h-8 w-72 py-1 text-xs')} value={f.fileId} onChange={(e) => setF({ ...f, fileId: e.target.value.trim() })} placeholder="자료실 사진 id" aria-label="자료실 사진 id" data-testid="trial-file" />
        <select className={cx(inputCls, 'h-8 !w-auto py-1 text-xs')} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} aria-label="방식">{data.methods.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select>
        <select className={cx(inputCls, 'h-8 !w-auto py-1 text-xs')} value={f.model} disabled={f.method === 'tone'} onChange={(e) => setF({ ...f, model: e.target.value })} aria-label="모델">{data.models.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select>
        <select className={cx(inputCls, 'h-8 !w-auto py-1 text-xs')} value={f.aspect} onChange={(e) => setF({ ...f, aspect: e.target.value })} aria-label="비율">{['auto', '3:4', '9:16', '1:1', '4:3', '16:9'].map((a) => <option key={a} value={a}>{a === 'auto' ? '원본 비율' : a}</option>)}</select>
        <Button size="sm" disabled={busy || !/^[0-9a-f-]{36}$/i.test(f.fileId)} onClick={() => run({ action: 'image', ...f })} data-testid="trial-run">{busy ? '실행 중…' : '보정 실행'}</Button>
        <label className="ml-auto flex items-center gap-1 text-ink-3">영상 비율
          <select className={cx(inputCls, 'h-8 !w-auto py-1 text-xs')} value={va} onChange={(e) => setVa(e.target.value)} aria-label="영상 비율" data-testid="trial-video-aspect">
            <option value="9:16">9:16 세로(릴스·쇼츠, 가운데 자르기)</option><option value="1:1">1:1 정사각(가운데 자르기)</option><option value="16:9">16:9 가로(가운데 자르기)</option><option value="auto">원본 비율 그대로</option>
          </select></label>
      </div>
      <ul className="mt-3 space-y-2">{data.runs.map((r) => (
        <li key={r.id} className="flex flex-wrap items-start gap-2 border-t border-line pt-2" data-testid="trial-row">
          {thumb(r.fileId)}{r.resultId ? thumb(r.resultId, r.kind === 'video') : <span className="flex h-32 w-24 items-center justify-center rounded-input border border-dashed border-line text-ink-3">{r.status === 'failed' ? '실패' : '만드는 중'}</span>}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium">{r.retryOf ? '남은 글자·물건 다시 지우기 · ' : ''}{r.step === 'erase' ? '① 지우기 · ' : r.chainOf ? '② ' : ''}{label(r.method)} · {r.model === 'server' ? '서버' : r.model.split('/').slice(-2).join('/')}{r.aspect ? ` · ${r.aspect}` : ''} · 약 ${r.estUsd.toFixed(3)}{r.estFrom === 'fallback' ? '(예상 금액을 못 읽어 보수 단가)' : ''}</p>
            <p className="text-ink-3">{fmtDateTime(r.at)}{r.error ? ` · ${r.error}` : ''}</p>
            {!!r.refundedUsd && <p className="text-ink-2" data-testid="trial-refund">{r.refundWhy ?? '과금 없음 — 누적에서 뺌'}(${r.refundedUsd.toFixed(3)})</p>}
            {(r.remove || r.tone) && <p className="break-words text-ink-2" data-testid="trial-tone">{[r.remove ? (r.remove.length || r.brands ? `지운 것: ${[...r.remove, ...(r.brands ? ['기구·단말 상표·모델명 글자'] : [])].join('·')}` : r.method === 'clean_strong' ? '지울 물건 없음 — 광고 리뉴얼(강)만' : '지울 물건 없음 — 색 보정만(0원)') : '', r.tone ? `색 보정: ${r.tone}` : ''].filter(Boolean).join(' · ')}</p>}
            {r.retry && <p className="break-words text-ink-2" data-testid="trial-retry">{r.retry.runId ? '검사에서 글자·물건이 남아 그 자리만 한 번 더 지우는 중 — 위 새 줄' : r.retry.skipped}</p>}
            {r.next && <p className="break-words text-ink-2" data-testid="trial-next">{r.next.runId ? `① 끝 — 그 결과에 ② 광고 리뉴얼(강)${r.nextModel ? `(${r.nextModel.split('/').slice(-2).join('/')})` : ''}을 보냄 — 위 새 줄` : r.next.skipped}</p>}
            {r.stagedWhy && <p className="text-ink-2" data-testid="trial-staged">연출 컷 — {r.stagedWhy}</p>}
            {r.check && <p className={r.check.ok ? 'text-green-700' : 'text-red-700'} data-testid="trial-check">{`${r.method === 'ad_new' ? '새 사진' : r.method === 'swap_people' ? '사람 바꾸기' : '광고 품질'} 검사 ${r.check.ok ? '통과' : '걸림'}`} — {r.check.why}</p>}
            {r.estFrom === 'fallback' && r.estRaw && <p className="break-all text-ink-3" data-testid="trial-est-raw">예상 금액 응답: {r.estRaw}</p>}
            <div className="flex flex-wrap gap-1.5">
              {r.status === 'generating' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => run({ action: 'check', runId: r.id })}>다시 확인</Button>}
              {r.compareId && <a className="inline-flex h-8 items-center rounded-input border border-line px-2 text-ink-2 hover:bg-canvas" href={`/api/library/${r.compareId}/download?inline=1`} target="_blank" rel="noreferrer" data-testid="trial-compare">원본 | 결과 비교 사진</a>}
              {r.kind === 'image' && r.resultId && <Button size="sm" variant="secondary" disabled={busy} onClick={() => run({ action: 'video', fileId: r.resultId, seconds: 5, aspect: va })} data-testid="trial-video">이 사진으로 영상 5초({va === 'auto' ? '원본 비율' : va})</Button>}
            </div>
          </div>
        </li>))}{!data.runs.length && <li className="text-ink-3">아직 실행한 시험이 없습니다</li>}</ul>
    </details>
  );
}
function CostCap({ prod, canEdit, onSaved }: { prod: { costCapKrw: number | null; monthGenKrw: number | null; monthGenKrwMin: number | null }; canEdit: boolean; onSaved: () => void }) {
  const [v, setV] = useState(prod.costCapKrw === null ? '' : String(prod.costCapKrw));
  const won = (n: number | null) => (n === null ? '-' : `${n.toLocaleString('ko-KR')}원`);
  async function save() {
    const n = v.trim() === '' ? null : Number(v.replace(/[^\d]/g, ''));
    if (n !== null && !Number.isFinite(n)) return;
    try { await api('/api/marketing/auto', { method: 'PUT', body: { costCapKrw: n } }); toast.ok(n === null ? '비용 한도를 비웠습니다. 요금제 숫자로 막습니다' : `이미지·영상 생성 월 한도를 ${won(n)}으로 정했습니다`); onSaved(); } catch (e: any) { toast.error(e.message); }
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-input border border-blue-200 bg-blue-50/60 px-2 py-1.5 text-xs text-blue-900" data-testid="auto-cost-cap">
      <span>우리 회사(내부) · 이번 달 이미지·영상 생성 약 <b className="tabular-nums" data-testid="auto-cost-used">{won(prod.monthGenKrwMin)}~{won(prod.monthGenKrw)}</b>
        {prod.costCapKrw === null ? ' · 비용 한도 없음(요금제 숫자로 막는 중)' : <> / 한도 <b className="tabular-nums">{won(prod.costCapKrw)}</b>(요금제 숫자 대신)</>}</span>
      {canEdit && <span className="ml-auto flex items-center gap-1"><input className={cx(inputCls, 'h-7 !w-28 px-2 text-right')} inputMode="numeric" placeholder="비우면 요금제" value={v} onChange={(e) => setV(e.target.value)} aria-label="월 비용 한도(원)" data-testid="auto-cost-cap-input" />원
        <Button size="sm" variant="secondary" onClick={save} data-testid="auto-cost-cap-save">저장</Button></span>}
    </div>
  );
}
