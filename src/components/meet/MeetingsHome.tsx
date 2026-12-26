'use client';
// 12/04 대표 승인 — 화상회의 메뉴(/meetings). 한 화면에:
//  ① [바로 회의 시작](업무 탭 [회의] 단추와 같은 동작: 즉석 회의를 만들고 주소 복사·공유·들어가기)
//  ② 지금 진행 중인 회의 '참여' 띠  ③ 예정 회의(화상회의가 붙은 일정)  ④ 지난 회의(내가 참가했거나 만든 것 · 회의록이 있으면 링크)
// 목록은 서버가 '내가 볼 수 있는 것'만 준다(/api/meetings). 화상회의가 꺼진 회사는 이 화면·메뉴가 없다.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarClock, Copy, FileText, History, Loader2, Radio, Share2, Users, Video } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { call } from './api';
import { shareLink } from '@/components/native';
import { Button, Empty, ErrorBox, Modal, PageHeader, Skeleton, btnCls, cx, fmtDateTime, fmtMinutes, fmtTimeRange, toast } from '@/components/ui';
import { MinutesCard } from './MinutesCard';
import { MeetSwitch } from './MeetSwitch';
import type { MinutesInfo } from './minutesRec';

type Made = { id: string; code: string; url: string; title: string };
type Live = { id: string; path: string; title: string; kindLabel: string; inside: number; startedAt: string | null };
type Upcoming = { id: string; path: string; title: string; start: string; end: string; allDay: boolean; recurring: boolean; eventId: string; calendarName: string; people: number; mine: boolean; live: boolean };
type Past = { id: string; title: string; kindLabel: string; hidden: boolean; at: string; startedAt: string | null; endedAt: string | null; people: number; joined: boolean; myMinutes: number | null;
  open: boolean; path: string | null; eventId: string | null; roomId: string | null; minutes: boolean; meetingMinutes: boolean; summary: string | null;
  /** #217 기기 받아쓰기 글이 남았는데 회의록을 아직 안 만듦 */ minutesPending?: boolean };
type Overview = { live: Live[]; upcoming: Upcoming[]; past: Past[]; upcomingDays: number; minutesOn?: boolean; minutesQuota: { capMin: number; usedMin: number } | null };

const card = 'rounded-card border border-line bg-white shadow-card';
const chipBase = 'inline-flex max-w-full shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium';
const chip = `${chipBase} bg-slate-100 text-ink-2`;
const chipLive = `${chipBase} bg-emerald-100 text-emerald-800`;
/** 줄 오른쪽 묶음(칩·링크·단추) — 좁은 화면에서는 묶음째 다음 줄로 */
const rowActs = 'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5';
const rowLink = 'shrink-0 text-xs font-medium text-accent-600 hover:underline';

export function MeetingsHome() {
  const { data, error, loading, reload } = useApi<Overview>('/api/meetings');
  const [made, setMade] = useState<Made | null>(null);
  const [busy, setBusy] = useState(false);
  const [minutesOf, setMinutesOf] = useState<Past | null>(null); // #208 [회의록] 창
  // 진행 중 띠는 30초마다 새로(다른 사람이 회의를 시작하면 곧 보이게)
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, 30_000); return () => clearInterval(t); }, [reload]);

  async function start() {
    setBusy(true);
    try { setMade(await api<Made>('/api/meetings', { body: { kind: 'instant' } })); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function copy() {
    if (!made) return;
    try { await navigator.clipboard.writeText(made.url); toast.ok('회의 주소를 복사했습니다'); } catch { toast.error('복사하지 못했습니다 — 주소를 길게 눌러 복사해 주세요'); }
  }
  async function share() {
    if (!made) return;
    const d = { title: '화상회의', text: '화상회의에 들어오세요(설치 없이 주소만 누르면 됩니다)', url: made.url };
    try { if (!(await shareLink(d))) await copy(); } // 공유 창이 없는 브라우저(PC)는 복사로
    catch (e: any) { if (e?.name !== 'AbortError' && !/cancel/i.test(String(e?.message ?? ''))) await copy(); }
  }
  const madePath = made ? new URL(made.url, location.origin).pathname : '';

  return (
    <div className="mx-auto max-w-4xl space-y-4" data-testid="meetings-home">
      <MeetSwitch on="meetings" className="sm:max-w-xs" />{/* #207 메시지 탭 위 [메시지 | 화상회의] — 메시지 화면과 같은 전환 */}
      <PageHeader title="화상회의" icon={Video} sub="설치 없이 주소만 누르면 들어옵니다. 회사 밖 손님은 대기실에서 기다렸다가 허락하면 들어옵니다." />

      {/* ② 진행 중 — 맨 위 참여 띠 */}
      {!!data?.live.length && (
        <section className="space-y-2" aria-label="진행 중인 회의" data-testid="meetings-live">
          {data.live.map((m) => (
            <div key={m.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-emerald-200 bg-emerald-50 px-4 py-3" data-testid="meetings-live-row" data-title={m.title}>
              <Radio className="size-4 shrink-0 text-emerald-600" aria-hidden />
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate text-sm font-semibold text-ink" title={m.title}>{m.title}</p>
                <p className="text-xs text-ink-2">지금 진행 중 · {m.kindLabel} · {m.inside}명 참여 중</p>
              </div>
              <a href={m.path} className={btnCls('primary', 'sm', 'shrink-0')} data-testid="meetings-live-join"><Video />참여</a>
            </div>
          ))}
        </section>
      )}

      {/* ① 바로 시작 */}
      <section className={cx(card, 'p-4')} data-testid="meetings-start">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-56">
            <h2 className="text-sm font-semibold">바로 시작</h2>
            <p className="mt-0.5 text-xs text-ink-2">일정을 만들지 않고 지금 회의를 엽니다. 만든 주소를 함께할 사람에게 보내 주세요.</p>
          </div>
          <Button onClick={start} disabled={busy} className="shrink-0" data-testid="meetings-start-now">{busy ? <Loader2 className="animate-spin" /> : <Video />}{made ? '새 회의 만들기' : '바로 회의 시작'}</Button>
        </div>
        {made && (
          <div className="mt-3 space-y-2 border-t border-line pt-3" data-testid="meetings-made">
            <p className="text-xs text-ink-2">회의를 만들었습니다. 아래 주소를 보내 주세요.</p>
            <div className="flex min-w-0 items-center rounded-input border border-line bg-slate-50 px-2.5 py-2">
              <span className="min-w-0 flex-1 select-all break-all font-mono text-xs text-ink" data-break-ok data-testid="meetings-made-url">{made.url}</span>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={copy} data-testid="meetings-copy"><Copy />주소 복사</Button>
              <Button variant="secondary" size="sm" onClick={share} data-testid="meetings-share"><Share2 />공유</Button>
              <a href={madePath} className={btnCls('primary', 'sm')} data-testid="meetings-enter"><Video />회의 들어가기</a>
            </div>
          </div>
        )}
      </section>

      {error ? <ErrorBox error={error} retry={reload} /> : loading && !data ? <Skeleton rows={5} /> : data && (
        <>
          {/* ③ 예정 회의 */}
          <section className={cx(card, 'p-4')} data-testid="meetings-upcoming">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold"><CalendarClock className="size-4 shrink-0 text-ink-2" aria-hidden />예정 회의 <span className="font-normal tabular-nums text-ink-3">{data.upcoming.length}</span></h2>
            <p className="mt-0.5 text-xs text-ink-2">앞으로 {data.upcomingDays}일 안의 일정 가운데 화상회의가 붙은 것입니다.</p>
            {data.upcoming.length ? (
              <ul className="mt-2 divide-y divide-line">
                {data.upcoming.map((m) => (
                  <li key={`${m.eventId}-${m.start}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm" data-testid="meetings-upcoming-row" data-title={m.title}>
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="truncate font-medium text-ink" title={m.title}>{m.title}</p>
                      <p className="mt-0.5 text-xs text-ink-2">{fmtTimeRange(m.start, m.end, { allDay: m.allDay })}{m.calendarName ? ` · ${m.calendarName}` : ''}{m.people ? ` · 참석 ${m.people}명` : ''}{m.recurring ? ' · 반복' : ''}</p>
                    </div>
                    <div className={rowActs}>
                      {m.live && <span className={chipLive}><Radio className="size-3 shrink-0" aria-hidden />진행 중</span>}
                      <Link href={`/calendar?event=${m.eventId}`} className={rowLink}>일정 보기</Link>
                      <a href={m.path} className={btnCls(m.live ? 'primary' : 'secondary', 'sm', 'shrink-0')} data-testid="meetings-upcoming-enter"><Video />{m.live ? '참여' : '들어가기'}</a>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              /* 대표 12/27: 다른 화면으로 넘어가지 않게 — [캘린더로 가기] 대신 지금 화면 위 일정 빠른 만들기 창(AppShell 'wos-quick-create') */
              <div className="mt-3"><Empty title="예정된 화상회의가 없습니다" icon={CalendarClock} action={<button type="button" className={btnCls('secondary', 'sm')} data-testid="meetings-empty-create" onClick={() => window.dispatchEvent(new CustomEvent('wos-quick-create', { detail: { kind: 'event', meeting: true } }))}>회의 일정 만들기</button>}>여기서 만든 일정에는 워크인 화상회의 주소가 들어가고 이 목록에 모입니다.</Empty></div>
            )}
          </section>

          {/* ④ 지난 회의 */}
          <section className={cx(card, 'p-4')} data-testid="meetings-past">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold"><History className="size-4 shrink-0 text-ink-2" aria-hidden />지난 회의 <span className="font-normal tabular-nums text-ink-3">{data.past.length}</span></h2>
            <p className="mt-0.5 text-xs text-ink-2">내가 들어갔거나 내가 만든 회의입니다. 회의 기록은 끝난 뒤 90일 동안 남습니다.
              {(data.minutesOn || data.minutesQuota) && <> 회의 중 [회의록]으로 AI 회의록을 켜면 여기에 요약이 남습니다{data.minutesQuota && <> <span className="tabular-nums" data-testid="meetings-minutes-quota">(이번 달 녹음 {Math.ceil(data.minutesQuota.usedMin)}/{data.minutesQuota.capMin}분)</span></>}.</>}</p>
            {data.past.length ? (
              <ul className="mt-2 divide-y divide-line">
                {data.past.map((m) => (
                  <li key={m.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm" data-testid="meetings-past-row" data-title={m.title}>
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="truncate font-medium text-ink" title={m.title}>{m.title}</p>
                      <p className="mt-0.5 text-xs text-ink-2">{fmtDateTime(m.at)}{m.people ? ` · 참가 ${m.people}명` : ''}{m.myMinutes !== null ? ` · 내 참여 ${fmtMinutes(m.myMinutes)}` : ' · 참가하지 않음'}</p>
                      {m.summary && <p className="mt-0.5 truncate text-xs text-ink" title={m.summary} data-testid="meetings-past-summary"><FileText className="mr-1 inline size-3 align-[-1px] text-ink-3" aria-hidden />{m.summary}</p>}
                    </div>
                    <div className={rowActs}>
                      <span className={chip}><Users className="size-3 shrink-0" aria-hidden /><span className="min-w-0 truncate">{m.kindLabel}</span></span>
                      {m.minutesPending && <button type="button" className={cx(chipBase, 'bg-amber-100 text-amber-900 hover:bg-amber-200')} onClick={() => setMinutesOf(m)} data-testid="meetings-past-pending">회의록 만들기 대기</button>}
                      {m.meetingMinutes ? <button type="button" className={rowLink} onClick={() => setMinutesOf(m)} data-testid="meetings-past-minutes">회의록</button>
                        : m.minutes && m.eventId && <Link href={`/calendar?event=${m.eventId}`} className={rowLink} data-testid="meetings-past-minutes">회의록</Link>}
                      {(m.meetingMinutes || !m.minutes) && m.eventId && <Link href={`/calendar?event=${m.eventId}`} className={rowLink}>일정 보기</Link>}
                      {m.roomId && <Link href={`/messages?room=${m.roomId}`} className={rowLink}>대화방</Link>}
                      {m.open && m.path && <a href={m.path} className={btnCls('secondary', 'sm', 'shrink-0')}><Video />다시 들어가기</a>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-3"><Empty title="아직 지난 회의가 없습니다" icon={History}>회의에 들어갔다 나오면 여기에 날짜·참가 인원·내 참여 시간이 남습니다.</Empty></div>
            )}
          </section>
        </>
      )}
      {minutesOf && <PastMinutes m={minutesOf} onClose={() => setMinutesOf(null)} onChanged={reload} />}
    </div>
  );
}

/** #208 지난 회의 [회의록] — 이 회의에서 만든 AI 회의록(최근 것부터) · #217 회의록을 아직 안 만든 받아쓰기 글: [회의록 만들기]·[버리기] */
function PastMinutes({ m, onClose, onChanged }: { m: Past; onClose: () => void; onChanged: () => void }) {
  const { data, error, loading, reload } = useApi<MinutesInfo>(`/api/meetings/${m.id}/minutes`);
  const [busy, setBusy] = useState<'' | 'make' | 'drop'>('');
  const pend = data?.pending ?? null;
  async function act(kind: 'make' | 'drop') {
    if (kind === 'drop' && !confirm('받아 적은 글을 지울까요? 회의록을 만들지 않습니다.')) return;
    setBusy(kind);
    try {
      if (kind === 'make') await call(`/api/meetings/${m.id}/minutes/device`, { body: {} }); else await call(`/api/meetings/${m.id}/minutes/rec`, { method: 'DELETE' });
      toast.ok(kind === 'make' ? '회의록을 만들었습니다' : '받아 적은 글을 지웠습니다'); reload(); onChanged();
    } catch (e: any) { toast.error(e?.message || '하지 못했습니다'); } finally { setBusy(''); }
  }
  return (
    <Modal open onClose={onClose} title={`회의록 — ${m.title}`}>
      <div className="space-y-3" data-testid="meetings-minutes-modal">
        <p className="text-xs text-ink-2">{fmtDateTime(m.at)}{m.people ? ` · 참가 ${m.people}명` : ''} · 녹음 파일은 남기지 않습니다. 이 회의에 들어온 직원만 볼 수 있습니다.</p>
        {loading && <Skeleton className="h-24" />}
        {error && <ErrorBox error={error} />}
        {pend && <div className="space-y-2 rounded-input border border-amber-200 bg-amber-50 p-3 text-sm" data-testid="meetings-minutes-pending" data-lines={pend.lines}>
          <p className="text-ink">회의 중 받아 적은 글 <b className="tabular-nums">{pend.lines}줄</b>이 아직 회의록으로 만들어지지 않았습니다.</p>
          <p className="text-xs text-ink-2">회의가 끝날 때 켠 사람이 회의록을 만들지 못했습니다. 만들지 않으면 7일 뒤 지웁니다.</p>
          <div className="flex flex-wrap gap-2">
            {pend.canMake && <Button size="sm" disabled={!!busy} onClick={() => void act('make')} data-testid="meetings-minutes-pending-make">{busy === 'make' ? <Loader2 className="animate-spin" /> : <FileText />}회의록 만들기</Button>}
            {pend.canDrop && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void act('drop')} data-testid="meetings-minutes-pending-drop">버리기</Button>}
          </div>
        </div>}
        {data && !data.items.length && !pend && <p className="text-sm text-ink-2">아직 회의록이 없습니다.</p>}
        {data?.items.map((x, i) => <div key={x.id}>{i === 1 && <p className="mb-1.5 text-xs font-semibold text-ink-2">이전 회의록</p>}<MinutesCard meetingId={m.id} m={x} /></div>)}
      </div>
    </Modal>
  );
}
