'use client';
// 12/04 대표 승인 — 화상회의 사용량 표시.
//  · MeetingUsageCard: 사용량·요금제 화면 — 우리 회사 이번 달 화상회의 사용(사람·분)과 지난달 한 줄. 화상회의가 꺼진 회사에는 없음.
//  · PlatformMeetingUsage: 플랫폼 운영 — 전체 회사 합계 · 영상 서버 요금제 포함량 대비 %(포함량은 운영자가 넣는 값) · 회사별 표.
// 숫자는 참가 기록의 머문 시간 합(사람·분)이고 전송량은 추정값이다. 여기서 요금제를 결제하거나 바꾸지 않는다.
import { useEffect, useState } from 'react';
import { Video } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { useSession } from '@/components/session';
import { Button, Field, cx, fmtMinutes, inputCls, toast } from '@/components/ui';

type Company = { month: string; minutes: number; sessions: number; prevMonth: string; prevMinutes: number; liveNow: number; estGb: number };
const monthLabel = (m: string) => `${Number(m.slice(5, 7))}월`;
const n = (v: number) => v.toLocaleString('ko-KR');
/** 지난달과 견준 한 줄 */
function versus(cur: number, prev: number) {
  if (!prev) return cur ? '지난달에는 사용이 없었습니다' : '지난달에도 사용이 없었습니다';
  const d = cur - prev;
  if (d === 0) return `지난달과 같습니다(${n(prev)}분)`;
  return `지난달 ${n(prev)}분보다 ${n(Math.abs(d))}분 ${d > 0 ? '많습니다' : '적습니다'}`;
}

export function MeetingUsageCard() {
  const { features } = useSession();
  const { data } = useApi<Company>(features.meetings ? '/api/meetings/usage' : null);
  if (!features.meetings || !data) return null;
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="meeting-usage">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Video className="size-4 shrink-0 text-ink-2" aria-hidden />이번 달 화상회의 사용</h2>
      <p className="mt-1 text-lg font-bold tabular-nums" data-testid="meeting-usage-minutes">{n(data.minutes)}분 <span className="text-sm font-normal text-ink-3">· {fmtMinutes(data.minutes)} · 참가 {n(data.sessions)}회</span></p>
      <p className="mt-0.5 text-xs text-ink-2" data-testid="meeting-usage-prev">{versus(data.minutes, data.prevMinutes)}{data.liveNow ? ` · 지금 ${data.liveNow}명이 회의 중` : ''}</p>
      <p className="mt-2 text-[11px] leading-snug text-ink-3">회의에 들어온 사람마다 머문 시간을 더한 값입니다(사람·분). 3명이 20분 회의하면 60분입니다. 손님도 함께 셉니다.</p>
    </section>
  );
}

type Platform = { enabled: boolean; month: string; minutes: number; prevMonth: string; prevMinutes: number; estGb: number; included: { minutes: number; gb: number; custom: boolean }; pctMinutes: number; pctGb: number; pct: number;
  alertPct: number; mbPerMinute: number; alerted: { at: string; pct: number } | null; tenants: { tenant: string; name: string; minutes: number; prevMinutes: number; sessions: number }[] };
const tone = (p: number, alertAt: number) => (p >= 100 ? 'bg-red-500' : p >= alertAt ? 'bg-amber-500' : 'bg-brand-600');
const toneText = (p: number, alertAt: number) => (p >= 100 ? 'text-red-600' : p >= alertAt ? 'text-amber-700' : 'text-ink-2');

export function PlatformMeetingUsage() {
  const { data, reload } = useApi<Platform>('/api/platform/meetings');
  const [min, setMin] = useState(''); const [gb, setGb] = useState('');
  useEffect(() => { if (data) { setMin(String(data.included.minutes)); setGb(String(data.included.gb)); } }, [data]);
  if (!data || !data.enabled) return null;
  async function save() {
    const m = Number(min.replace(/[^\d]/g, '')), g = Number(gb.replace(/[^\d.]/g, ''));
    if (!Number.isFinite(m) || m < 1 || !Number.isFinite(g) || g <= 0) return toast.error('포함량은 0보다 큰 숫자로 적어 주세요');
    try { await api('/api/platform/meetings', { method: 'PUT', body: { minutes: m, gb: g } }); toast.ok('포함량을 바꿨습니다'); reload(); } catch (e: any) { toast.error(e.message); }
  }
  const bars: [string, string, number][] = [
    ['사용 시간', `${n(data.minutes)}분 / ${n(data.included.minutes)}분`, data.pctMinutes],
    ['전송량(추정)', `${data.estGb}GB / ${n(data.included.gb)}GB`, data.pctGb],
  ];
  return (
    <section id="meeting-usage" className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="platform-meeting-usage">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-bold">화상회의 사용량</h2>
        <span className={cx('text-sm font-semibold tabular-nums', toneText(data.pct, data.alertPct))} data-testid="platform-meeting-pct">포함량 대비 {data.pct}%</span>
      </div>
      <p className="mt-1 text-xs text-ink-2">{monthLabel(data.month)} 전체 회사 합계입니다(사람·분). 전송량은 실제 값이 아니라 사람·분 × {data.mbPerMinute}MB 로 어림한 값입니다. {data.alertPct}% 를 넘으면 운영자에게 한 달에 한 번 알립니다.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {bars.map(([label, value, p]) => (
          <div key={label} className="min-w-0">
            <div className="flex min-w-0 items-baseline justify-between gap-2 text-xs"><span className="shrink-0 font-semibold text-ink-2">{label}</span><span className="min-w-0 truncate tabular-nums text-ink">{value} · {p}%</span></div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className={cx('h-full rounded-full', tone(p, data.alertPct))} style={{ width: `${Math.min(100, Math.max(p, 1))}%` }} /></div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-ink-2" data-testid="platform-meeting-prev">{versus(data.minutes, data.prevMinutes)}{data.alerted ? ` · 이번 달 ${data.alertPct}% 알림 보냄(${data.alerted.pct}% 때)` : ''}</p>
      <div className="mt-3 flex min-w-0 flex-wrap items-end gap-2">
        <Field label="포함 시간(분)" className="w-36"><input className={inputCls} inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} aria-label="화상회의 포함 시간(분)" data-testid="platform-meeting-minutes" /></Field>
        <Field label="포함 전송량(GB)" className="w-36"><input className={inputCls} inputMode="decimal" value={gb} onChange={(e) => setGb(e.target.value)} aria-label="화상회의 포함 전송량(GB)" data-testid="platform-meeting-gb" /></Field>
        <Button onClick={save} data-testid="platform-meeting-save">저장</Button>
        <span className="min-w-0 basis-full text-[11px] text-ink-3">{data.included.custom ? '운영자가 넣은 값입니다.' : '기본값입니다(영상 서버 무료 요금제 포함량).'} 요금제를 바꾸면 여기 숫자도 맞춰 주세요. 이 화면에서 결제나 요금제 변경은 일어나지 않습니다.</span>
      </div>
      {data.tenants.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm" data-testid="platform-meeting-tenants">
            <thead><tr className="text-left text-xs text-ink-3"><th className="py-1 font-medium">회사</th><th className="text-right font-medium">이번 달(분)</th><th className="text-right font-medium">참가 횟수</th><th className="text-right font-medium">지난달(분)</th></tr></thead>
            <tbody>{data.tenants.map((t) => (
              <tr key={t.tenant} className="border-t border-line"><td className="max-w-[14rem] truncate py-1.5">{t.name}</td><td className="text-right tabular-nums">{n(t.minutes)}</td><td className="text-right tabular-nums">{n(t.sessions)}</td><td className="text-right tabular-nums text-ink-2">{n(t.prevMinutes)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="mt-3 text-sm text-ink-3">이번 달과 지난달에 화상회의를 쓴 회사가 아직 없습니다.</p>}
    </section>
  );
}
