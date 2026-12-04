'use client';
import { useState } from 'react';
import { api, useApi } from '@/components/client';
import { Button, Skeleton, askConfirm, cx, inputCls, toast } from '@/components/ui';
import { SPACE_META } from '@/components/spaceMeta';
import { ruleSections, type AssigneeData } from '@/components/admin/AssigneeRules';

/**
 * #216(데스크톱 12/05 추천안 · 대표 '추천대로') 사람 설정 시트의 칸들 — ④ 쓰는 공간 · ⑥ 맡은 자동 업무.
 * 원칙: 공간은 부서·팀이 기본, 사람은 예외(출처 표시 '○○팀에서 받음 / 개인 지정'), 두 팀이면 합집합.
 */
export const EXTRA = ['sales', 'marketing'] as const;
export type Extra = (typeof EXTRA)[number];
export type SpaceChoice = Record<Extra, boolean | null>;
export const choiceOf = (ex: Record<string, boolean> | null | undefined): SpaceChoice => ({ sales: ex?.sales ?? null, marketing: ex?.marketing ?? null });
const names = (a: string[]) => (a.length > 2 ? `${a.slice(0, 2).join(', ')} 외 ${a.length - 2}곳` : a.join(', '));

/** ④ 쓰는 공간 — 회사가 켠 영업·마케팅마다 지금 상태 · 받은 곳 · [켜기/끄기] · [팀 기본으로] */
export function SpaceChoiceSection({ enabled, canEdit, adminTarget, teams, choice, onChange }: {
  enabled: string[]; canEdit: boolean; adminTarget: boolean;
  teams: { id: string; name: string; default_spaces?: string[] }[];
  choice: SpaceChoice; onChange: (c: SpaceChoice) => void;
}) {
  const on = EXTRA.filter((s) => enabled.includes(s));
  if (!on.length) return <p className="text-xs text-ink-3" data-testid="person-space-none">영업·마케팅 공간이 켜져 있지 않습니다 — [부서·팀] 탭 맨 위 &lsquo;회사 공간&rsquo;에서 켭니다. 업무 공간은 모두 씁니다.</p>;
  if (adminTarget) return <p className="text-xs text-ink-2" data-testid="person-space-admin">대표·관리자는 회사가 켠 공간({on.map((s) => SPACE_META[s].short).join('·')})을 모두 씁니다.</p>;
  return (
    <ul className="space-y-1.5" data-testid="person-spaces">
      {on.map((s) => {
        const from = teams.filter((t) => (t.default_spaces ?? []).includes(s)).map((t) => t.name);
        const team = from.length > 0; const mine = choice[s]; const eff = mine ?? team;
        const source = mine !== null ? 'personal' : team ? 'team' : 'none';
        const set = (v: boolean | null) => onChange({ ...choice, [s]: v === null || v === team ? null : v });
        return (
          <li key={s} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-input border border-line px-2.5 py-2 text-sm" data-testid={`person-space-${s}`} data-on={eff ? '1' : '0'} data-source={source}>
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: SPACE_META[s].color }} aria-hidden />
            <span className="font-medium">{SPACE_META[s].short}</span>
            <span className={cx('text-xs', eff ? 'text-emerald-700' : 'text-ink-3')}>{eff ? '씀' : '안 씀'}</span>
            <span className="order-last min-w-0 basis-full text-xs text-ink-2 sm:order-none sm:basis-auto" data-testid={`person-space-src-${s}`}>
              {source === 'personal' ? <><span className="rounded bg-amber-50 px-1 text-[11px] font-medium text-amber-800">개인 지정</span> 팀 기본은 {team ? `켬(${names(from)})` : '끔'}</>
                : source === 'team' ? <>{names(from)}에서 받음</> : '받는 부서·팀 없음'}
            </span>
            {canEdit && <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {mine !== null && <button type="button" className="text-xs text-ink-2 underline" onClick={() => set(null)} data-testid={`person-space-reset-${s}`}>팀 기본으로</button>}
              <button type="button" role="switch" aria-checked={eff} aria-label={`${SPACE_META[s].short} 공간 쓰기`} onClick={() => set(!eff)} data-testid={`person-space-toggle-${s}`}
                className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', eff ? 'bg-brand-600' : 'bg-slate-300')}>
                <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition-all', eff ? 'left-[22px]' : 'left-0.5')} />
              </button>
            </span>}
          </li>
        );
      })}
      <li className="text-[11px] text-ink-3">부서·팀을 바꾸면 그 팀의 기본 공간을 따라갑니다. 이 사람만 다르게 하려면 켜거나 끄세요(개인 지정). 바꾼 내용은 [저장]을 눌러야 반영됩니다.</li>
    </ul>
  );
}

/** ⑥ 맡은 자동 업무 — 담당자 지정 규칙 중 이 사람이 주·부 담당인 것 + 바로 맡기기(바로 저장) */
export function AutoAssignSection({ userId, name, active }: { userId: string; name: string; active: boolean }) {
  const { data, reload } = useApi<AssigneeData>('/api/admin/assignees');
  const [slot, setSlot] = useState(''); const [as, setAs] = useState<'primary' | 'backup'>('primary'); const [busy, setBusy] = useState(false);
  if (!data) return <Skeleton rows={2} />;
  const secs = ruleSections(data);
  const labelOf = (kind: string, ref: string) => `${data.labels[kind] ?? kind} · ${secs.find((x) => x.kind === kind)?.rows.find((r) => r.ref === ref)?.label ?? '삭제된 대상'}`;
  const mine = data.rules.filter((r) => r.primaryUserId === userId || r.backupUserId === userId);
  async function put(kind: string, ref: string, primaryUserId: string, backupUserId: string | null, note: string | null) {
    setBusy(true);
    try { await api('/api/admin/assignees', { method: 'PUT', body: { kind, ref, primaryUserId, backupUserId, note } }); reload(); return true; }
    catch (e: any) { toast.error(e.message); return false; } finally { setBusy(false); }
  }
  async function assign() {
    if (!slot) return toast.error('맡길 자리를 고르세요');
    const [kind, ref] = slot.split('|'); const cur = data!.rules.find((r) => r.kind === kind && r.ref === ref);
    if (as === 'primary') {
      if (await put(kind, ref, userId, cur?.backupUserId === userId ? null : cur?.backupUserId ?? null, cur?.note ?? null)) { toast.ok(`${name}님을 주 담당으로 정했습니다`); setSlot(''); }
    } else {
      if (!cur) return toast.error('주 담당이 먼저 있어야 부 담당을 정할 수 있습니다 — 주 담당으로 맡기거나 [자동 담당] 탭에서 정하세요');
      if (cur.primaryUserId === userId) return toast.error('이미 주 담당입니다');
      if (await put(kind, ref, cur.primaryUserId, userId, cur.note)) { toast.ok(`${name}님을 부 담당으로 정했습니다`); setSlot(''); }
    }
  }
  async function drop(r: AssigneeData['rules'][number]) {
    if (r.backupUserId === userId) { if (await put(r.kind, r.ref, r.primaryUserId, null, r.note)) toast.ok('부 담당에서 뺐습니다'); return; }
    if (r.backupUserId) {
      if (!(await askConfirm(`${labelOf(r.kind, r.ref)}\n\n${name}님을 빼면 부 담당 ${r.backupName}님이 주 담당이 됩니다.`, { title: '주 담당에서 빼기', ok: '빼기' }))) return;
      if (await put(r.kind, r.ref, r.backupUserId, null, r.note)) toast.ok('주 담당에서 뺐습니다');
      return;
    }
    if (!(await askConfirm(`${labelOf(r.kind, r.ref)}\n\n담당이 ${name}님 한 명뿐이라 규칙을 지웁니다. 자동 업무는 원래 기본값(관리자 등)으로 갑니다.`, { title: '규칙 지우기', ok: '지우기', danger: true }))) return;
    setBusy(true);
    try { await api(`/api/admin/assignees/${r.id}`, { method: 'DELETE' }); toast.ok('규칙을 지웠습니다'); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-2" data-testid="person-rules">
      {mine.length ? <ul className="divide-y divide-line rounded-input border border-line">{mine.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 py-1.5 text-sm" data-testid="person-rule" data-kind={r.kind} data-ref={r.ref}>
          <span className="min-w-0 flex-1 break-keep">{labelOf(r.kind, r.ref)}</span>
          <span className={cx('rounded px-1.5 text-[11px] font-medium', r.primaryUserId === userId ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-ink-2')} data-testid="person-rule-as">{r.primaryUserId === userId ? `주 담당${r.backupName ? ` · 부 ${r.backupName}` : ''}` : `부 담당 · 주 ${r.primaryName}`}</span>
          <button type="button" className="text-xs text-ink-2 underline disabled:opacity-50" disabled={busy} onClick={() => drop(r)} data-testid="person-rule-drop">빼기</button>
        </li>))}</ul>
        : <p className="text-xs text-ink-3" data-testid="person-rules-empty">맡은 자동 업무가 없습니다.</p>}
      {active ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <select className={cx(inputCls, 'h-9 min-w-0 flex-1 basis-56 py-0 text-xs')} value={slot} onChange={(e) => setSlot(e.target.value)} aria-label="맡길 자리" data-testid="person-rule-slot">
            <option value="">맡길 자리 고르기</option>
            {secs.filter((x) => x.rows.length).map((x) => <optgroup key={x.kind} label={data.labels[x.kind]}>{x.rows.map((r) => <option key={r.ref} value={`${x.kind}|${r.ref}`}>{r.label}</option>)}</optgroup>)}
          </select>
          <select className={cx(inputCls, 'h-9 w-auto py-0 text-xs')} value={as} onChange={(e) => setAs(e.target.value as 'primary' | 'backup')} aria-label="주·부 담당" data-testid="person-rule-as-pick"><option value="primary">주 담당</option><option value="backup">부 담당</option></select>
          <Button size="sm" onClick={assign} disabled={busy || !slot} data-testid="person-rule-add">맡기기</Button>
        </div>
      ) : <p className="text-xs text-ink-3">사용 중인 사람만 자동 업무를 맡을 수 있습니다.</p>}
      <p className="text-[11px] text-ink-3">여기서 바꾼 것은 바로 저장됩니다. 회사 전체 규칙은 [자동 담당] 탭에서 한눈에 봅니다. 주 담당이 연차·출장이면 부 담당에게 갑니다.</p>
    </div>
  );
}
