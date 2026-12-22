'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarClock, CircleCheck, ClipboardList, MessageSquare, Stamp } from 'lucide-react';
import { api, broadcastRefresh } from './client';
import { Button, Modal, btnCls, fmtDate, toast } from './ui';

/** 대표 12/18 "다른 사람이 나한테 업무 배정할 때 … 앱이나 웹 켰을 때 확실하게 알 수 있도록":
 *  남이 배정했는데 아직 확인 전인 업무가 있으면 ① 모든 화면 맨 위에 띠(확인할 때까지 남음) ② 새로 온 것이 있으면 앱·웹을 열 때 창.
 *  확인 = 업무를 열거나 [확인]. 창의 [나중에]는 이번 접속 동안만 창을 다시 띄우지 않음(띠는 남음).
 *  대표 12/22 "댓글이나 검토 요청, 마감기한 연장 요청도 잘 보이게": 같은 띠·창에 아직 확인 전인 댓글·검토(결재) 요청·마감 연장 알림도(taskInbox.ts).
 *  창이 저절로 뜨는 때: 앱·웹을 처음 열 때(새로 온 것이 있으면) · 쓰는 도중에는 새 배정·검토 요청이 올 때만(댓글·마감 연장은 띠 숫자만 바뀜 — 작업을 끊지 않게). */
export type NewAssignedItem = { id: string; title: string; due_date: string | null; due_time: string | null; from_name: string | null; at: string };
export type TaskInboxKind = 'comment' | 'review' | 'extension' | 'done';
export type TaskInboxItem = { id: string; kind: TaskInboxKind; label: string; task_id: string; task_title: string; body: string | null; from_name: string | null; link: string; at: string; can_approve: boolean };
export type TaskInbox = { items: TaskInboxItem[]; count: number; counts: Record<TaskInboxKind, number> };

const SEEN = 'wos_new_assigned_seen';
const seenIds = (): string[] => { try { return JSON.parse(sessionStorage.getItem(SEEN) ?? '[]'); } catch { return []; } };
/** [나중에]·닫을 때 본 것 가운데 가장 늦은 시각 — 싣지 못했던 옛 줄이 나중에 목록 안으로 들어와도 '새것'으로 창을 띄우지 않게 */
const SEEN_AT = 'wos_new_assigned_seen_at';
const seenAt = () => { try { return sessionStorage.getItem(SEEN_AT) ?? ''; } catch { return ''; } };
const markSeenAt = (iso: string) => { try { if (iso > seenAt()) sessionStorage.setItem(SEEN_AT, iso); } catch { /* 저장 못 함 */ } };
const markSeen = (ids: string[]) => { try { sessionStorage.setItem(SEEN, JSON.stringify([...new Set([...seenIds(), ...ids])].slice(-300))); } catch { /* 저장 못 함 */ } };
const nKey = (id: string) => `n:${id}`; // 알림(댓글·검토·연장)은 업무 id 와 겹치지 않게 앞에 n:
/** 숨김·창 본 기록 열쇠는 배정 시각·알림 시각까지(GPT 검사 P1: 같은 접속 중 같은 업무를 다시 배정받거나 같은 알림 줄에 새 댓글이 붙으면 다시 보이게) */
const aKey = (t: NewAssignedItem) => `${t.id}@${t.at}`;
const iKey = (n: TaskInboxItem) => `${nKey(n.id)}@${n.at}`;

/** 창 안 묶음 순서·이름(띠에 쓰는 짧은 이름 포함) */
const KINDS: { kind: TaskInboxKind; title: string; short: string; icon: ReactNode }[] = [
  { kind: 'review', title: '검토·결재 요청', short: '검토 요청', icon: <Stamp className="size-4 text-amber-600" aria-hidden /> },
  { kind: 'comment', title: '새 댓글', short: '댓글', icon: <MessageSquare className="size-4 text-brand-600" aria-hidden /> },
  { kind: 'extension', title: '마감 연장', short: '마감 연장', icon: <CalendarClock className="size-4 text-rose-600" aria-hidden /> },
  // 12/22 대표 '지시자는 완료 처리를 놓치면 안 됨': 검토를 기다리던 업무를 담당자가 직접 끝낸 것(마감까지 검토가 없어서 포함) — 열어 보고 필요하면 [다시 열기]
  { kind: 'done', title: '검토 없이 끝난 업무', short: '완료 보고', icon: <CircleCheck className="size-4 text-green-600" aria-hidden /> },
];

export function NewAssigned({ data, inbox, ready = true, blocked, onChange }: { data: { items: NewAssignedItem[]; count: number } | null; inbox?: TaskInbox | null; ready?: boolean /* 이 화면 자동 읽음이 끝났나(막 연 업무의 알림이 창에 떴다 사라지지 않게) */; blocked?: boolean; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set()); // 방금 처리한 줄은 다음 폴링 전에도 바로 뺌
  const first = useRef(true); // 이번 접속(페이지 열기)의 첫 자료인가
  const items = (data?.items ?? []).filter((t) => !gone.has(aKey(t)));
  const notes = (inbox?.items ?? []).filter((n) => !gone.has(iKey(n)));
  const count = Math.max(0, (data?.count ?? 0) - (data?.items ?? []).filter((t) => gone.has(aKey(t))).length);
  const goneN = (inbox?.items ?? []).filter((n) => gone.has(iKey(n)));
  const counts: Record<TaskInboxKind, number> = { comment: 0, review: 0, extension: 0, done: 0 };
  for (const k of KINDS) counts[k.kind] = Math.max(0, (inbox?.counts?.[k.kind] ?? 0) - goneN.filter((n) => n.kind === k.kind).length);
  const inboxCount = counts.comment + counts.review + counts.extension + counts.done;
  const total = count + inboxCount;
  const loaded = data !== null || !!inbox;
  const key = [...(data?.items ?? []).map(aKey), ...(inbox?.items ?? []).map(iKey)].join(',');
  useEffect(() => {
    if (!loaded || !ready) return;
    const wasFirst = first.current; first.current = false;
    if (blocked) return;
    // 자동화 브라우저(화면 시험)에서는 창이 다른 시험의 클릭을 막지 않게 띠만 — 이 기능 시험은 wos_e2e_new_assigned 로 켬
    try { if (navigator.webdriver && !localStorage.getItem('wos_e2e_new_assigned')) return; } catch { /* 저장소 없음 */ }
    const seen = new Set(seenIds()), since = seenAt();
    const fresh = (k: string, at: string) => !seen.has(k) && at > since;
    const freshAssigned = (data?.items ?? []).some((t) => fresh(aKey(t), t.at));
    const freshReview = (inbox?.items ?? []).some((n) => n.kind === 'review' && fresh(iKey(n), n.at));
    const freshOther = (inbox?.items ?? []).some((n) => n.kind !== 'review' && fresh(iKey(n), n.at));
    if (freshAssigned || freshReview || (wasFirst && freshOther)) setOpen(true);
  }, [key, blocked, loaded, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!total && open) setOpen(false); }, [total, open]); // 다른 곳에서 다 처리돼 비면 창 상태도 닫음(나중에 댓글 하나로 저절로 다시 뜨지 않게)
  if (!total) return null;
  const close = () => { markSeen([...items.map(aKey), ...notes.map(iKey)]); markSeenAt([...items.map((t) => t.at), ...notes.map((n) => n.at)].sort().pop() ?? ''); setOpen(false); };
  const hide = (keys: string[]) => setGone((g) => new Set([...g, ...keys]));
  const after = (left: number) => { broadcastRefresh(); onChange(); if (left <= 0) close(); };
  const ack = async (ids: string[]) => {
    setBusy(ids.length > 1 ? 'all' : ids[0]);
    try {
      for (const id of ids) await api(`/api/tasks/${id}/ack`, { body: {} });
      toast.ok(ids.length > 1 ? `${ids.length}건 확인했습니다` : '확인했습니다');
      hide(items.filter((t) => ids.includes(t.id)).map(aKey)); after(items.length + notes.length - ids.length);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };
  const read = async (ns: TaskInboxItem[], quiet = false) => {
    if (!ns.length) return;
    if (!quiet) setBusy(ns.length > 1 ? 'all' : nKey(ns[0].id));
    try {
      await api('/api/notifications/read', { body: { ids: ns.map((n) => n.id) } });
      if (!quiet) toast.ok(ns.length > 1 ? `${ns.length}건 확인했습니다` : '확인했습니다');
      hide(ns.map(iKey)); after(items.length + notes.length - ns.length);
    } catch (e) { if (!quiet) toast.error((e as Error).message); } finally { if (!quiet) setBusy(null); }
  };
  const approve = async (n: TaskInboxItem) => {
    setBusy(nKey(n.id));
    try {
      await api(`/api/notifications/${n.id}/action`, { body: { action: 'approve', only: true } });
      toast.ok('승인했습니다'); hide([iKey(n)]); after(items.length + notes.length - 1);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };
  // 다 싣지 못한 나머지(종류별 10건 넘는 것)는 [보이는 n건 확인]으로 표시해 눌러도 그것만 처리됨을 밝힘(GPT 검사 P1) — 나머지는 알림·업무 화면에서
  const ackAll = async () => {
    setBusy('all');
    try {
      for (const t of items) await api(`/api/tasks/${t.id}/ack`, { body: {} });
      if (notes.length) await api('/api/notifications/read', { body: { ids: notes.map((n) => n.id) } });
      toast.ok(`${items.length + notes.length}건 확인했습니다`);
      hide([...items.map(aKey), ...notes.map(iKey)]); after(0);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };
  const due = (t: NewAssignedItem) => t.due_date ? `마감 ${fmtDate(t.due_date)}${t.due_time ? ` ${t.due_time}` : ''}` : '마감 없음';
  const parts = [count ? `새 배정 ${count}` : '', ...KINDS.map((k) => counts[k.kind] ? `${k.short} ${counts[k.kind]}` : '')].filter(Boolean);
  const barText = !inboxCount ? `새로 배정된 업무 ${count}건 — 아직 확인하지 않았습니다` : `확인할 업무 알림 ${total}건 — ${parts.join(' · ')}`;
  const shown = items.length + notes.length;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="new-assigned-bar"
        className="flex w-full items-center gap-2 bg-brand-600 px-3 py-2 text-left text-sm font-semibold text-white hover:bg-brand-700 sm:px-6">
        <ClipboardList className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{barText}</span>
        <span className="shrink-0 rounded-full bg-white/20 px-2.5 py-0.5 text-xs">보기</span>
      </button>
      <Modal open={open} onClose={close} title={inboxCount ? `확인할 업무 알림 ${total}건` : `새로 배정된 업무 ${count}건`}>
        {items.length > 0 && (
          <section>
            {inboxCount > 0 && <Head icon={<ClipboardList className="size-4 text-brand-600" aria-hidden />} title="새로 배정된 업무" n={count} />}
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
          </section>
        )}
        {KINDS.map((k) => {
          const list = notes.filter((n) => n.kind === k.kind);
          if (!list.length) return null;
          return (
            <section key={k.kind} className="mt-3 first:mt-0" data-testid={`task-inbox-${k.kind}`}>
              <Head icon={k.icon} title={k.title} n={counts[k.kind]} />
              <ul className="divide-y divide-line">
                {list.map((n) => (
                  <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5" data-testid="task-inbox-item">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="break-keep font-semibold text-ink">
                        <span className="mr-1.5 inline-block rounded bg-canvas px-1.5 py-0.5 align-middle text-[11px] font-medium text-ink-2">{n.label}</span>
                        {n.task_title}
                      </p>
                      {n.body && <p className="line-clamp-2 break-keep text-xs text-ink-2">{n.body}</p>}
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <Link href={n.link} onClick={() => { close(); void read([n], true); }} className={btnCls('secondary', 'sm')}>열기</Link>
                      {n.can_approve && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => approve(n)} data-testid="task-inbox-approve">승인</Button>}
                      <Button size="sm" disabled={!!busy} onClick={() => read([n])} data-testid="task-inbox-ack">확인</Button>
                    </div>
                  </li>
                ))}
              </ul>
              {counts[k.kind] > list.length && <p className="mt-1 text-xs text-ink-2">나머지 {counts[k.kind] - list.length}건은 <Link href="/notifications" onClick={close} className="underline">알림 화면</Link>에서 볼 수 있습니다</p>}
            </section>
          );
        })}
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>나중에</Button>
          <Button disabled={!!busy} onClick={() => (inboxCount ? ackAll() : ack(items.map((t) => t.id)))} data-testid="new-assigned-ack-all">{shown < total ? `보이는 ${shown}건 확인` : shown > 1 ? '모두 확인' : '확인'}</Button>
        </div>
      </Modal>
    </>
  );
}

function Head({ icon, title, n }: { icon: ReactNode; title: string; n: number }) {
  return <h3 className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold text-ink-2">{icon}{title} {n}건</h3>;
}
