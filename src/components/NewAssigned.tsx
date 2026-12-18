'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { api, broadcastRefresh } from './client';
import { Button, Modal, btnCls, fmtDate, toast } from './ui';

/** 대표 12/18 "다른 사람이 나한테 업무 배정할 때 … 앱이나 웹 켰을 때 확실하게 알 수 있도록":
 *  남이 배정했는데 아직 확인 전인 업무가 있으면 ① 모든 화면 맨 위에 띠(확인할 때까지 남음) ② 새로 온 것이 있으면 앱·웹을 열 때 창.
 *  확인 = 업무를 열거나 [확인]. 창의 [나중에]는 이번 접속 동안만 창을 다시 띄우지 않음(띠는 남음). */
export type NewAssignedItem = { id: string; title: string; due_date: string | null; due_time: string | null; from_name: string | null; at: string };
const SEEN = 'wos_new_assigned_seen';
const seenIds = (): string[] => { try { return JSON.parse(sessionStorage.getItem(SEEN) ?? '[]'); } catch { return []; } };
const markSeen = (ids: string[]) => { try { sessionStorage.setItem(SEEN, JSON.stringify([...new Set([...seenIds(), ...ids])].slice(-200))); } catch { /* 저장 못 함 */ } };

export function NewAssigned({ data, blocked, onChange }: { data: { items: NewAssignedItem[]; count: number } | null; blocked?: boolean; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const items = data?.items ?? [], count = data?.count ?? 0;
  const key = items.map((t) => t.id).join(',');
  useEffect(() => { // 이번 접속에서 아직 보여 주지 않은 새 배정이 있으면 창
    if (blocked || !items.length) return;
    // 자동화 브라우저(화면 시험)에서는 창이 다른 시험의 클릭을 막지 않게 띠만 — 이 기능 시험은 wos_e2e_new_assigned 로 켬
    try { if (navigator.webdriver && !localStorage.getItem('wos_e2e_new_assigned')) return; } catch { /* 저장소 없음 */ }
    const seen = new Set(seenIds());
    if (items.some((t) => !seen.has(t.id))) setOpen(true);
  }, [key, blocked]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!count) return null;
  const close = () => { markSeen(items.map((t) => t.id)); setOpen(false); };
  const ack = async (ids: string[]) => {
    setBusy(ids.length > 1 ? 'all' : ids[0]);
    try {
      for (const id of ids) await api(`/api/tasks/${id}/ack`, { body: {} });
      toast.ok(ids.length > 1 ? `${ids.length}건 확인했습니다` : '확인했습니다');
      broadcastRefresh(); onChange();
      if (ids.length >= items.length) close();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };
  const due = (t: NewAssignedItem) => t.due_date ? `마감 ${fmtDate(t.due_date)}${t.due_time ? ` ${t.due_time}` : ''}` : '마감 없음';
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="new-assigned-bar"
        className="flex w-full items-center gap-2 bg-brand-600 px-3 py-2 text-left text-sm font-semibold text-white hover:bg-brand-700 sm:px-6">
        <ClipboardList className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">새로 배정된 업무 {count}건 — 아직 확인하지 않았습니다</span>
        <span className="shrink-0 rounded-full bg-white/20 px-2.5 py-0.5 text-xs">보기</span>
      </button>
      <Modal open={open} onClose={close} title={`새로 배정된 업무 ${count}건`}>
        <ul className="divide-y divide-line" data-testid="new-assigned-list">
          {items.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5" data-testid="new-assigned-item">
              <div className="min-w-0 flex-1 basis-48">
                <p className="break-keep font-semibold text-ink">{t.title}</p>
                <p className="text-xs text-ink-2">{t.from_name ? `${t.from_name}님이 배정` : '배정됨'} · {due(t)}</p>
              </div>
              <div className="flex shrink-0 gap-1.5">
                <Link href={`/tasks/${t.id}`} onClick={close} className={btnCls('secondary', 'sm')}>열기</Link>
                <Button size="sm" disabled={!!busy} onClick={() => ack([t.id])} data-testid="new-assigned-ack">확인</Button>
              </div>
            </li>
          ))}
        </ul>
        {count > items.length && <p className="mt-1 text-xs text-ink-2">나머지 {count - items.length}건은 <Link href="/tasks" onClick={close} className="underline">업무 화면</Link>에서 볼 수 있습니다</p>}
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>나중에</Button>
          <Button disabled={!!busy} onClick={() => ack(items.map((t) => t.id))} data-testid="new-assigned-ack-all">모두 확인</Button>
        </div>
      </Modal>
    </>
  );
}
