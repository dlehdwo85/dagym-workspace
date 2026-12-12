'use client';
// #193 앞부분(데스크톱 12/04 ⓐ): 회사 설정 '부서는 묶음만' — 사용자 관리 › 부서·팀 탭 아래 칸(대표·관리자).
// 켜기 전에 미리보기: 아래에 팀이 있는 부서(묶음 부서)에 직접 있는 장 아닌 사람·걸린 업무를 어느 팀으로 옮길지 고른 뒤 [옮기고 켜기].
import { useEffect, useState } from 'react';
import { Layers } from 'lucide-react';
import { api, useApi } from './client';
import { Button, Modal, Skeleton, cx, inputCls, toast } from './ui';

type Unit = { id: string; name: string; children: { id: string; name: string }[]; members: { userId: string; name: string; primary: boolean; suggestTeamId: string | null; alreadyInChild: boolean }[]; tasks: { open: number; done: number } };
type Preview = { on: boolean; units: Unit[] };

export function DeptGroupSetting({ onChanged }: { onChanged: () => void }) {
  const pv = useApi<Preview>('/api/teams/dept-group');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const on = !!pv.data?.on;
  async function off() {
    setBusy(true);
    try { await api('/api/teams/dept-group', { method: 'PUT', body: { on: false } }); toast.ok("'부서는 묶음만'을 껐습니다 — 부서에도 사람과 업무를 다시 둘 수 있습니다"); pv.reload(); onChanged(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <section className="rounded-card border border-line bg-white p-3 shadow-card" data-testid="dept-group-card">
      <div className="flex flex-wrap items-start gap-2">
        <Layers className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">부서는 묶음만 <span className={cx('ml-1 rounded px-1.5 py-0.5 text-[11px] font-medium', on ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-ink-2')} data-testid="dept-group-state">{on ? '켜짐' : '꺼짐'}</span></p>
          <p className="mt-0.5 text-xs text-ink-2">켜면 아래에 팀이 있는 부서는 팀을 묶는 데만 씁니다. 그 부서에는 부서장만 두고, 업무는 팀에 배정합니다. 업무의 부서·팀 고르기에서도 그 부서가 빠집니다. 아래에 팀이 없는 부서와 본사는 그대로입니다.</p>
        </div>
        {pv.data && (on
          ? <Button size="sm" variant="secondary" disabled={busy} onClick={off} data-testid="dept-group-off">끄기</Button>
          : <Button size="sm" onClick={() => { pv.reload(); setOpen(true); }} data-testid="dept-group-open">미리보고 켜기</Button>)}
      </div>
      {open && <PreviewModal onClose={() => setOpen(false)} onDone={() => { setOpen(false); pv.reload(); onChanged(); }} />}
    </section>
  );
}

function PreviewModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const pv = useApi<Preview>('/api/teams/dept-group');
  const [mv, setMv] = useState<Record<string, string>>({}); // `${부서}:${사람}` → 팀
  const [tk, setTk] = useState<Record<string, string>>({}); // 부서 → 팀
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!pv.data) return;
    setMv(Object.fromEntries(pv.data.units.flatMap((u) => u.members.map((m) => [`${u.id}:${m.userId}`, m.suggestTeamId ?? '']))));
    setTk(Object.fromEntries(pv.data.units.filter((u) => u.tasks.open + u.tasks.done > 0).map((u) => [u.id, u.children[0]?.id ?? ''])));
  }, [pv.data]);
  const units = pv.data?.units ?? [];
  const people = units.reduce((n, u) => n + u.members.length, 0);
  const tasks = units.reduce((n, u) => n + u.tasks.open + u.tasks.done, 0);
  async function apply() {
    setBusy(true);
    try {
      const memberMoves = units.flatMap((u) => u.members.map((m) => ({ fromTeamId: u.id, userId: m.userId, toTeamId: mv[`${u.id}:${m.userId}`] })));
      const taskMoves = units.filter((u) => tk[u.id]).map((u) => ({ fromTeamId: u.id, toTeamId: tk[u.id] }));
      const r = await api<{ moved: { members: number; tasks: number } }>('/api/teams/dept-group', { method: 'PUT', body: { on: true, memberMoves, taskMoves } });
      toast.ok(`'부서는 묶음만'을 켰습니다${r.moved.members || r.moved.tasks ? ` — 사람 ${r.moved.members}명·업무 ${r.moved.tasks}건을 팀으로 옮겼습니다` : ''}`);
      onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="부서는 묶음만 — 켜기 전 미리보기" wide>
      {!pv.data ? <Skeleton rows={5} /> : (
        <div className="space-y-3 text-sm" data-testid="dept-group-modal">
          {!units.length ? <p className="rounded-input bg-slate-50 p-3 text-ink-2" data-testid="dept-group-none">아래에 팀이 있는 부서가 아직 없습니다. 켜 두면 부서 아래에 팀을 만들 때부터 적용됩니다.</p> : (
            <p className="text-ink-2" data-testid="dept-group-summary">부서 {units.length}곳을 묶음으로 씁니다.{people || tasks ? ` 부서에 직접 있는 사람 ${people}명, 부서에 걸린 업무 ${tasks}건을 아래에서 고른 팀으로 옮깁니다.` : ' 옮길 사람·업무는 없습니다.'} 부서장은 그대로 남습니다.</p>
          )}
          {units.map((u) => (
            <section key={u.id} className="rounded-input border border-line p-3" data-testid="dept-group-unit" data-name={u.name}>
              <h3 className="font-semibold">{u.name} <span className="text-xs font-normal text-ink-3">아래 팀 {u.children.map((c) => c.name).join(' · ')}</span></h3>
              {!u.members.length && !(u.tasks.open + u.tasks.done) && <p className="mt-1 text-xs text-ink-3">옮길 것 없음</p>}
              {!!u.members.length && <ul className="mt-2 space-y-1.5">{u.members.map((m) => (
                <li key={m.userId} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">{m.name}{m.primary && <span className="ml-1 text-[11px] text-ink-3">주 소속</span>}{m.alreadyInChild && <span className="ml-1 text-[11px] text-ink-3">이미 아래 팀에도 있음</span>}</span>
                  <span className="text-xs text-ink-3" aria-hidden>→ 옮길 팀</span>
                  <select className={cx(inputCls, 'h-9 py-1 text-sm sm:!w-48')} value={mv[`${u.id}:${m.userId}`] ?? ''} onChange={(e) => setMv((x) => ({ ...x, [`${u.id}:${m.userId}`]: e.target.value }))} aria-label={`${m.name} 옮길 팀`} data-testid="dept-group-member-select" data-user={m.name}>
                    {u.children.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </li>))}</ul>}
              {u.tasks.open + u.tasks.done > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2">
                  <span className="min-w-0 flex-1">이 부서에 걸린 업무 {u.tasks.open + u.tasks.done}건{u.tasks.done ? `(끝난 것 ${u.tasks.done}건 포함)` : ''}</span>
                  <span className="text-xs text-ink-3" aria-hidden>→ 옮길 팀</span>
                  <select className={cx(inputCls, 'h-9 py-1 text-sm sm:!w-48')} value={tk[u.id] ?? ''} onChange={(e) => setTk((x) => ({ ...x, [u.id]: e.target.value }))} aria-label={`${u.name} 업무 옮길 팀`} data-testid="dept-group-task-select">
                    {u.children.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              )}
            </section>
          ))}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>닫기</Button>
            <Button disabled={busy} onClick={apply} data-testid="dept-group-apply">{people || tasks ? '옮기고 켜기' : '켜기'}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
