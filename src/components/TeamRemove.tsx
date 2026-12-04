'use client';
import { useState } from 'react';
import { Archive, AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { api, useApi } from './client';
import { Button, Field, Modal, Skeleton, cx, inputCls, toast } from './ui';
import { KIND_LABEL, eulReul, type OrgKind } from '@/lib/orgKinds';

/**
 * #175(대표 12/04 '부서·팀을 만들어 둔 걸 없애려는데 보관밖에 없음'): 삭제·합치기 창 + 보관한 부서·팀(되살리기·삭제).
 *  삭제 전에 걸려 있는 것을 보여 주고, 없으면 바로 삭제 · 있으면 옮길 부서·팀(합치기)을 고른 뒤 삭제 · 아래 단위가 있으면 먼저 처리 · 본사는 삭제 금지
 */
type Unit = { id: string; name: string; kind: OrgKind; archived?: boolean };
type Usage = { members: number; children: { id: string; name: string; archived: boolean }[]; tasks: number; collabTasks: number; files: number; folders: number; events: number; messages: number; grants: number; approvals: number };
const ROWS: [keyof Omit<Usage, 'children'>, string, string][] = [
  ['members', '구성원', '명'], ['tasks', '맡은 업무', '건'], ['collabTasks', '함께하는 업무', '건'], ['files', '자료', '개'], ['folders', '자료 폴더', '개'],
  ['events', '일정', '건'], ['grants', '이 부서·팀 업무 보기 권한', '명'], ['approvals', '결재선 지정', '개'], ['messages', '대화', '건'],
];

export function TeamDeleteModal({ unit, targets, onClose, onDone, onArchive }: {
  unit: Unit | null; targets: { id: string; name: string; path: string; kind: OrgKind }[]; onClose: () => void; onDone: () => void; onArchive?: () => void;
}) {
  const { data, loading, error } = useApi<{ usage: Usage }>(unit ? `/api/teams/${unit.id}/usage` : null, [unit?.id]);
  const [moveTo, setMoveTo] = useState('');
  const [dropMembers, setDropMembers] = useState(false);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => { setMoveTo(''); setDropMembers(false); setSure(false); onClose(); };
  const x = data?.usage;
  const label = unit ? KIND_LABEL[unit.kind] ?? '부서' : '';
  const other = x ? x.tasks + x.collabTasks + x.files + x.folders + x.events + x.grants + x.approvals : 0;
  const needTarget = !!x && (other > 0 || (x.members > 0 && !dropMembers));
  const blocked = !!x && x.children.length > 0;
  const ready = !!x && !blocked && sure && (!needTarget || !!moveTo);
  async function run() {
    if (!unit || !ready) return;
    setBusy(true);
    try {
      const r = await api<{ moveTo: string | null; keptRoom: string | null }>(`/api/teams/${unit.id}`, { method: 'DELETE', body: { moveTo: moveTo || null, dropMembers } });
      toast.ok(r.moveTo ? `'${unit.name}'${eulReul(unit.name)} '${r.moveTo}'에 합치고 삭제했습니다` : `'${unit.name}'${eulReul(unit.name)} 삭제했습니다`);
      close(); onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open={!!unit} onClose={close} title={unit ? `${label} 삭제 · 합치기 — ${unit.name}` : '삭제'}>
      {unit && (
        <div className="space-y-3 text-sm" data-testid="team-delete">
          {loading && !x ? <Skeleton rows={3} /> : error ? <p className="text-red-700">{error.message}</p> : x && <>
            {blocked ? (
              <p className="flex items-start gap-1.5 rounded-input border border-red-200 bg-red-50 px-3 py-2 text-red-800" data-testid="team-delete-children">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>아래 단위가 있어 삭제할 수 없습니다 — {x.children.map((c) => `${c.name}${c.archived ? '(보관 중)' : ''}`).join(', ')}. 먼저 [편집]에서 다른 위 단위로 옮기거나 삭제하세요.</span>
              </p>
            ) : ROWS.some(([k]) => (x[k] as number) > 0) ? (
              <div>
                <p className="mb-1 font-medium">걸려 있는 것</p>
                <ul className="grid gap-x-4 gap-y-0.5 rounded-input border border-line bg-slate-50 px-3 py-2 sm:grid-cols-2" data-testid="team-delete-usage">
                  {ROWS.filter(([k]) => (x[k] as number) > 0).map(([k, l, unitWord]) => <li key={k} className="flex justify-between gap-2" data-testid={`team-usage-${k}`}><span className="text-ink-2">{l}</span><b className="font-semibold tabular-nums">{(x[k] as number).toLocaleString()}{unitWord}</b></li>)}
                </ul>
                {x.messages > 0 && <p className="mt-1 text-xs text-ink-3">대화 기록은 지우지 않고 ‘{unit.name} (삭제된 부서·팀)’ 대화방으로 남깁니다.</p>}
              </div>
            ) : <p className="rounded-input bg-slate-50 px-3 py-2 text-ink-2" data-testid="team-delete-empty">연결된 구성원·업무·자료·일정·권한이 없습니다. 바로 삭제할 수 있습니다.</p>}
            {!blocked && (needTarget || other > 0 || x.members > 0) && (
              <Field label="옮길 곳(합칠 부서·팀) — 구성원·업무·자료·일정·권한을 여기로 옮깁니다">
                <select className={inputCls} value={moveTo} onChange={(e) => setMoveTo(e.target.value)} data-testid="team-delete-target" aria-label="옮길 부서·팀">
                  <option value="">{needTarget ? '고르세요' : '옮기지 않음'}</option>
                  {targets.filter((t) => t.id !== unit.id).map((t) => <option key={t.id} value={t.id}>{t.path} ({KIND_LABEL[t.kind] ?? '부서'})</option>)}
                </select>
              </Field>
            )}
            {!blocked && x.members > 0 && (
              <label className="flex items-start gap-2" data-testid="team-delete-drop">
                <input type="checkbox" className="mt-0.5" checked={dropMembers} onChange={(e) => setDropMembers(e.target.checked)} />
                <span>구성원은 옮기지 않고 이 {label}에서만 빼기<span className="block text-xs text-ink-3">다른 부서·팀 소속은 그대로입니다. 주 소속이 여기였던 사람은 남은 소속 중 하나가 주 소속이 됩니다.</span></span>
              </label>
            )}
            {!blocked && (
              <label className="flex items-start gap-2 text-red-800" data-testid="team-delete-sure">
                <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} />
                <span>삭제하면 되돌릴 수 없습니다. 이름·조직도 자리·대화방 연결이 사라집니다{moveTo ? '(옮긴 것은 고른 곳에 남습니다)' : ''}. 나중에 다시 쓸 수도 있으면 [보관]을 쓰세요.</span>
              </label>
            )}
          </>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={close}>취소</Button>
            {onArchive && !unit.archived && <Button type="button" variant="secondary" onClick={() => { close(); onArchive(); }} data-testid="team-delete-archive"><Archive />대신 보관</Button>}
            <Button type="button" variant="danger" disabled={!ready || busy} onClick={run} data-testid="team-delete-run"><Trash2 />{moveTo ? '합치고 삭제' : '삭제'}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

type Archived = { id: string; name: string; color: string; kind: OrgKind; parent_id: string | null; parent_name: string | null; parent_archived: boolean | null; members: number; tasks: number; archived_at: string | null };
/** 보관한 부서·팀 — 되살리기·삭제(예전에는 보관하면 어디에도 안 보였음) */
export function ArchivedTeams({ targets, canDelete, version, onChanged }: { targets: { id: string; name: string; path: string; kind: OrgKind }[]; canDelete: boolean; version: number; onChanged: () => void }) {
  const { data, reload } = useApi<{ teams: Archived[] }>('/api/teams/archived', [version]);
  const [del, setDel] = useState<Unit | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const list = data?.teams ?? [];
  if (!list.length) return null;
  async function restore(t: Archived) {
    setBusy(t.id);
    try { await api(`/api/teams/${t.id}`, { method: 'PATCH', body: { archived: false } }); toast.ok(`'${t.name}'${eulReul(t.name)} 되살렸습니다`); reload(); onChanged(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  }
  return (
    <details className="rounded-card border border-line bg-white p-3" data-testid="teams-archived">
      <summary className="cursor-pointer text-sm font-medium text-ink-2">보관한 부서·팀 {list.length}곳</summary>
      <p className="mt-1 text-xs text-ink-3">보관하면 조직도·고르기 목록에서만 빠지고 업무·자료는 그대로 남습니다. 되살리면 원래 자리로 돌아갑니다.</p>
      <ul className="mt-2 divide-y divide-line">
        {list.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-2 py-2 text-sm" data-testid="team-archived-row" data-name={t.name}>
            <span className="size-3 shrink-0 rounded-full" style={{ background: t.color }} />
            <span className="min-w-0 flex-1">
              <b className="font-semibold">{t.name}</b> <span className="text-xs text-ink-3">{KIND_LABEL[t.kind] ?? '부서'}{t.parent_name ? ` · ${t.parent_name} 아래${t.parent_archived ? '(보관 중)' : ''}` : ''} · 구성원 {t.members}명 · 업무 {t.tasks}건{t.archived_at ? ` · ${new Date(t.archived_at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })} 보관` : ''}</span>
            </span>
            <Button size="sm" variant="secondary" disabled={busy === t.id} onClick={() => restore(t)} data-testid="team-restore"><RotateCcw />되살리기</Button>
            {canDelete && t.kind !== 'hq' && <Button size="sm" variant="ghost" className={cx('text-red-700')} onClick={() => setDel({ id: t.id, name: t.name, kind: t.kind, archived: true })} data-testid="team-archived-delete"><Trash2 />삭제</Button>}
          </li>
        ))}
      </ul>
      <TeamDeleteModal unit={del} targets={targets} onClose={() => setDel(null)} onDone={() => { reload(); onChanged(); }} />
    </details>
  );
}
