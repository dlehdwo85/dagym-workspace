'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AlarmClock, Vibrate, VibrateOff, X } from 'lucide-react';
import { api } from '@/components/client';
import { cx, toast } from '@/components/ui';
import { openedFromOutside, opensAlarm } from './alarmOpened';

/** 로컬 10/20(대표): 웹은 전체 화면 알람이 없어 — 알람처럼 울리는 알림(일정·마감)이 오면 화면 맨 위 고정 띠 + [해제][10분 뒤][열기]
 *  378차(대표 11/06): [열기] = 해제 + 그 화면으로(전에는 진동만 멈추고 띠가 남았다)
 *  대표 10/22: 소리 없이 진동만(휴대폰·지원 브라우저). 전에는 1.5초마다 삐-삐 소리를 냈다 */
export type AlarmItem = { id: string; type: string; title: string; body: string | null; link: string; entityType?: string | null; entityId?: string | null; actions: { id: string; label: string }[] };

const PATTERN = [400, 200, 400]; // 진동 0.4초 · 쉼 0.2초 · 진동 0.4초
const REPEAT_MS = 5000, MAX_REPEAT = 12; // 5초마다, 최대 1분 — 띠는 해제·10분 뒤 전까지 남는다

export function AlarmBar({ items, onChange }: { items: AlarmItem[]; onChange: (id: string) => void }) {
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const key = items.map((n) => n.id).join(',');
  // 진동: 새 알람이 뜨면 5초마다(최대 1분). 사용자가 끄거나 알람이 없어지면 멈춤. 진동을 지원하지 않는 기기(PC 브라우저·iOS)는 조용히 띠만
  useEffect(() => {
    if (!key || muted) return;
    const buzz = () => { try { navigator.vibrate?.(PATTERN); } catch { /* 진동 없음 */ } };
    buzz();
    let n = 1;
    const t = setInterval(() => { if (n++ >= MAX_REPEAT) { clearInterval(t); return; } buzz(); }, REPEAT_MS);
    return () => { clearInterval(t); try { navigator.vibrate?.(0); } catch { /* 없음 */ } };
  }, [key, muted]);
  // 띠가 비면(모두 해제·[열기]) 진동 끈 상태를 풀어, 다음에 오는 알람은 다시 진동한다
  useEffect(() => { if (!key) setMuted(false); }, [key]);
  const doing = useRef(new Set<string>());
  /** quiet: [열기]·밖에서 열고 들어옴 = 해제하되 토스트 없이(화면을 여는 중) */
  async function act(n: AlarmItem, action: 'dismiss' | 'snooze', quiet = false) {
    if (doing.current.has(n.id)) return;
    doing.current.add(n.id);
    setBusy(n.id + action);
    try {
      await api(`/api/notifications/${n.id}/action`, { body: { action } });
      // 대표 10/22: 앱 안 띠에서 처리해도 휴대폰 알림창에 고정(ongoing)으로 남아 있던 같은 알람을 지우고, 10분 뒤면 휴대폰에 다시 예약
      const { settleAlarmOnDevice } = await import('./native');
      await settleAlarmOnDevice({ notificationId: n.id, entityId: n.entityId ?? null, entityType: n.entityType ?? null, title: n.title, body: n.body ?? '', link: n.link }, action).catch(() => {});
      if (!quiet) toast.ok(action === 'snooze' ? '10분 뒤 다시 알립니다' : '알람을 해제했습니다');
    } catch (e: any) { if (!quiet) toast.error(e.message); }
    finally { doing.current.delete(n.id); setBusy(null); onChange(n.id); }
  }
  // 대표 12/24 '알람 전체 지우는 게 작동 안 함': 오른쪽 위 X 는 진동 끄기였다(띠는 그대로) → [모두 해제] = 띠의 알람을 한꺼번에 해제
  const [clearing, setClearing] = useState(false);
  async function dismissAll() {
    if (clearing) return;
    setClearing(true); setMuted(true); // 해제하는 동안 진동 멈춤 — 실패가 있으면 다시 켬
    const list = items.filter((n) => !doing.current.has(n.id));
    const res = await Promise.allSettled(list.map(async (n) => {
      doing.current.add(n.id);
      try {
        await api(`/api/notifications/${n.id}/action`, { body: { action: 'dismiss' } });
        const { settleAlarmOnDevice } = await import('./native');
        await settleAlarmOnDevice({ notificationId: n.id, entityId: n.entityId ?? null, entityType: n.entityType ?? null, title: n.title, body: n.body ?? '', link: n.link }, 'dismiss').catch(() => {});
        onChange(n.id);
      } finally { doing.current.delete(n.id); }
    }));
    const failed = res.filter((r) => r.status === 'rejected').length;
    if (failed) { toast.error(`알람 ${failed}건을 해제하지 못했습니다 — 다시 눌러 주세요`); setMuted(false); }
    else if (list.length) toast.ok(`알람 ${list.length}건을 해제했습니다`);
    setClearing(false);
  }
  // 378차(대표 11/06 '알람 울릴 때 열기 눌렀으면 알람 사라져야'): 휴대폰 알람·알림창의 [열기]로 그 업무·일정 화면을 열고 들어왔으면 이 띠의 같은 알람도 해제
  useEffect(() => {
    const check = () => { const o = openedFromOutside(); if (o) for (const n of items) if (opensAlarm(o.path, n)) void act(n, 'dismiss', true); };
    check();
    window.addEventListener('wos-opened', check);
    return () => window.removeEventListener('wos-opened', check);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!items.length) return null;
  // 대표 12/24 '겹쳐 있음': 띠가 z-[60] 이라 열린 창(Modal z-50)의 제목·닫기 줄을 덮었다 → 창보다 아래(z-40, 위 머리줄 z-30 보다는 위)
  return (
    <div className="sticky top-0 z-40 border-b-2 border-red-500 bg-red-50 px-3 py-2 text-sm shadow-sm sm:px-6" role="alert" aria-live="assertive" data-testid="alarm-bar">
      {/* 진동 끄기(띠는 남김)는 글자 단추로 따로 — 전에는 X 모양이라 '전체 지우기'로 오해 */}
      <div className="flex items-center justify-between gap-2 pb-1 text-xs font-semibold text-red-800" data-testid="alarm-head">
        <span>알람 {items.length}건</span>
        <span className="flex gap-1.5">
          <button type="button" onClick={() => setMuted(!muted)} aria-pressed={muted} className="inline-flex min-h-[32px] items-center gap-1 rounded-input px-2 text-xs font-medium text-red-700 active:bg-red-100" data-testid="alarm-mute">{muted ? <><Vibrate className="size-3.5" aria-hidden />진동 켜기</> : <><VibrateOff className="size-3.5" aria-hidden />진동 끄기</>}</button>
          {items.length > 1 && <button type="button" onClick={() => void dismissAll()} disabled={clearing} className="inline-flex min-h-[32px] items-center gap-1 rounded-input border border-red-300 bg-white px-2.5 text-xs font-semibold text-red-700 active:bg-red-100 disabled:opacity-60" data-testid="alarm-dismiss-all"><X className="size-3.5" aria-hidden />{clearing ? '해제하는 중…' : '모두 해제'}</button>}
        </span>
      </div>
      {items.map((n) => (
        <div key={n.id} className="flex flex-wrap items-center gap-2 py-1" data-testid="alarm-item">
          <AlarmClock className={cx('size-5 shrink-0 text-red-600', !muted && 'animate-pulse')} aria-hidden />
          <div className="min-w-0 flex-1"><b className="block truncate text-red-900">{n.title}</b>{n.body && <span className="block truncate text-xs text-red-800/80">{n.body}</span>}</div>
          <div className="flex shrink-0 gap-1.5">
            <button type="button" onClick={() => act(n, 'dismiss')} disabled={clearing || busy === n.id + 'dismiss'} className="min-h-[36px] rounded-input bg-red-600 px-3 text-sm font-semibold text-white active:bg-red-700" data-testid="alarm-dismiss">해제</button>
            <button type="button" onClick={() => act(n, 'snooze')} disabled={clearing || busy === n.id + 'snooze'} className="min-h-[36px] rounded-input border border-red-300 bg-white px-3 text-sm font-medium text-red-800" data-testid="alarm-snooze">10분 뒤</button>
            <Link href={n.link} onClick={() => { setMuted(true); void act(n, 'dismiss', true); }} className="inline-flex min-h-[36px] items-center rounded-input border border-red-300 bg-white px-3 text-sm font-medium text-red-800" data-testid="alarm-open">열기</Link>
          </div>
        </div>))}
    </div>
  );
}
