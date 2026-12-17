'use client';
import { Fragment, useState, type ReactNode } from 'react';
import { Copy, Layers, Lock, Pencil, Trash2, X } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { Button, Modal, Skeleton, cx, inputCls, toast } from '@/components/ui';
import { useTerms } from '@/components/session';
import { type Role } from '@/lib/types';

/**
 * #216 2단계(데스크톱 12/05 추천안 · 대표 '추천대로') 권한 묶음 — 메뉴 권한은 부서·팀에 묶음으로, 사람은 예외.
 * 계산: 개인 지정 > 속한 부서·팀 묶음 중 높은 쪽(묶음 없는 팀·팀 없음 = 역할 기본) > 역할 기본. 대표·관리자는 묶음을 타지 않음.
 * 묶음을 고치거나 팀에 붙이기 전에 '바뀌는 사람 n명(전 → 후)'을 먼저 보여 준다.
 */
type Level = { value: string; label: string };
export type MenuDef = { key: string; label: string; levels: Level[] };
export type Group = { key: string; label: string; hint?: string; menus: string[] };
export type Bundle = { id: string; name: string; levels: Record<string, string>; template: string | null; updated_at: string };
export type TeamRow = { id: string; name: string; path: string; bundle_id: string | null; members: number };
export type Template = { key: string; name: string; role: Role; hint: string; levels: Record<string, string> };
type Changed = { userId: string; name: string; diffs: { menu: string; label: string; from: string; to: string; fromLabel: string; toLabel: string }[] }[];
type Body = Record<string, unknown>;
const URL = '/api/admin/menu-perms/bundles';

/** 미리보기(dryRun) → '바뀌는 사람 n명(전 → 후)' 창 → [적용] · #221 역할 기본도 같은 창(url·method 를 바꿔서) */
export function useBundlePreview(onDone: () => void, opt: { url?: string; method?: string } = {}) {
  const url = opt.url ?? URL; const method = opt.method;
  const [p, setP] = useState<{ title: string; body: Body; changed: Changed; ok: string; note?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function preview(title: string, body: Body, ok: string, note?: string) {
    setBusy(true);
    try { const r = await api<{ changed: Changed }>(url, { method, body: { ...body, dryRun: true } }); setP({ title, body, changed: r.changed, ok, note }); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  async function apply() {
    if (!p) return; setBusy(true);
    try { const r = await api<{ changed: Changed }>(url, { method, body: p.body }); toast.ok(`${p.ok} — 바뀐 사람 ${r.changed.length}명`); setP(null); onDone(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  const node = (
    <Modal open={!!p} onClose={() => setP(null)} title={p?.title ?? ''}>
      {p && <div className="space-y-3 text-sm" data-testid="bundle-preview" data-n={p.changed.length}>
        {p.note && <p className="text-xs text-ink-2">{p.note}</p>}
        <p className="font-medium" data-testid="bundle-preview-count">바뀌는 사람 {p.changed.length}명</p>
        {p.changed.length ? <ul className="max-h-[50vh] space-y-2 overflow-y-auto" data-testid="bundle-preview-list">{p.changed.map((c) => (
          <li key={c.userId} className="rounded-input border border-line px-2.5 py-1.5" data-testid="bundle-preview-person">
            <b className="text-sm">{c.name}</b>
            <ul className="mt-0.5 space-y-0.5 text-xs text-ink-2">{c.diffs.map((x) => <li key={x.menu} className="break-keep">{x.label}: <span className="text-ink-3">{x.fromLabel}</span> → <b className={x.to === 'none' ? 'text-red-700' : 'text-emerald-800'}>{x.toLabel}</b></li>)}</ul>
          </li>))}</ul>
          : <p className="text-xs text-ink-3">메뉴 권한이 바뀌는 사람이 없습니다.</p>}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setP(null)}>취소</Button><Button onClick={apply} disabled={busy} data-testid="bundle-preview-apply">적용</Button></div>
      </div>}
    </Modal>
  );
  return { preview, node, busy };
}

const RANK: Record<string, number> = { none: 0, view: 1, use: 1, edit: 2, delete: 3 };
const tone = (lv: string) => (lv === 'none' ? 'text-ink-3' : RANK[lv] >= 2 ? 'text-brand-700 font-medium' : 'text-ink-1');

/** 메뉴 묶음별 표 — 칸마다 단계 고르기(안 보임/보기/쓰기/관리, 켬/끔) */
function LevelsEditor({ menus, groups, value, onChange, testid }: { menus: MenuDef[]; groups: Group[]; value: Record<string, string>; onChange: (v: Record<string, string>) => void; testid: string }) {
  return (
    <div className="space-y-2" data-testid={testid}>
      {groups.map((g) => (
        <fieldset key={g.key} className="rounded-input border border-line" data-group={g.key}>
          <legend className="ml-2 px-1 text-xs font-semibold text-ink-2">{g.label}{g.hint && <span className="ml-1 font-normal text-ink-3">— {g.hint}</span>}</legend>
          <ul className="divide-y divide-line">{g.menus.map((k) => { const m = menus.find((x) => x.key === k); if (!m) return null; return (
            <li key={k} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5 text-sm" data-menu={k}>
              <span className="min-w-0 flex-1 basis-48 break-keep">{m.label}</span>
              <select className={cx(inputCls, 'h-8 w-auto py-0 text-xs')} value={value[k] ?? m.levels[0].value} onChange={(e) => onChange({ ...value, [k]: e.target.value })} aria-label={`${m.label} 단계`} data-testid={`bundle-level-${k}`}>
                {m.levels.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
              </select>
            </li>); })}</ul>
        </fieldset>
      ))}
    </div>
  );
}

/** [권한 묶음] 탭 맨 위 — 회사 권한 묶음 목록 · 추천 틀로 만들기 · 고치기 · 부서·팀에 붙이기/떼기 · 보관 */
export function BundlesSection({ menus, groups, bundles, teams, templates, reload }: { menus: MenuDef[]; groups: Group[]; bundles: Bundle[]; teams: TeamRow[]; templates: Template[]; reload: () => void }) {
  const T = useTerms();
  const pv = useBundlePreview(reload);
  const [tpl, setTpl] = useState(templates[0]?.key ?? 'staff'); const [busy, setBusy] = useState('');
  const [edit, setEdit] = useState<{ id: string; name: string; levels: Record<string, string> } | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  const label = (k: string, lv: string) => menus.find((m) => m.key === k)?.levels.find((l) => l.value === lv)?.label ?? lv;
  async function create(body: Body) {
    setBusy('create');
    try { const r = await api<{ id: string; name: string }>(URL, { body: { action: 'create', ...body } }); toast.ok(`'${r.name}' 묶음을 만들었습니다 — 부서·팀에 붙여야 적용됩니다`); reload(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(''); }
  }
  async function rename(b: Bundle) {
    const v = window.prompt('묶음 이름', b.name); if (v === null || !v.trim() || v.trim() === b.name) return;
    setBusy(b.id);
    try { await api(URL, { body: { action: 'save', id: b.id, name: v.trim() } }); toast.ok('이름을 바꿨습니다'); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); }
  }
  const usedBy = (id: string) => teams.filter((t) => t.bundle_id === id);
  const diffN = (b: Bundle, tp?: Template) => (tp ? Object.keys(b.levels).filter((k) => b.levels[k] !== tp.levels[k]).length : 0);
  return (
    <section className="space-y-3 rounded-card border border-line bg-white p-3" data-testid="bundles">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Layers className="size-4 text-brand-600" aria-hidden />회사 권한 묶음</h2>
        <span className="text-xs text-ink-3">부서·팀에 붙이면 그 팀 사람({T.role.dept_lead}·{T.role.site_manager}·{T.role.staff})의 메뉴 권한이 됩니다</span>
      </div>
      {bundles.length ? <ul className="divide-y divide-line rounded-input border border-line" data-testid="bundle-list">{bundles.map((b) => {
        const used = usedBy(b.id); const tp = templates.find((x) => x.key === b.template); const n = diffN(b, tp);
        const on = Object.entries(b.levels).filter(([, v]) => v !== 'none').length;
        return (
          <li key={b.id} className="space-y-1.5 px-2.5 py-2" data-testid="bundle-row" data-name={b.name}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <b className="min-w-0 break-keep text-sm" data-testid="bundle-name">{b.name}</b>
              <span className="text-[12px] text-ink-3">{tp ? `추천 틀 '${tp.name}'${n ? `에서 ${n}칸 바꿈` : ' 그대로'}` : '직접 만듦'} · 켠 메뉴 {on}개</span>
              <span className="ml-auto flex shrink-0 items-center gap-1">
                <Button size="sm" variant="secondary" onClick={() => setEdit({ id: b.id, name: b.name, levels: { ...b.levels } })} data-testid="bundle-edit"><Pencil className="size-3.5" aria-hidden />고치기</Button>
                <button type="button" className="hit inline-flex size-8 items-center justify-center rounded-input text-ink-2 hover:bg-slate-100" onClick={() => rename(b)} disabled={busy === b.id} aria-label={`${b.name} 이름 바꾸기`} data-testid="bundle-rename"><span className="text-xs">이름</span></button>
                <button type="button" className="hit inline-flex size-8 items-center justify-center rounded-input text-ink-2 hover:bg-slate-100" onClick={() => create({ copyOf: b.id })} disabled={busy === 'create'} aria-label={`${b.name} 복사`} data-testid="bundle-copy"><Copy className="size-4" /></button>
                <button type="button" className="hit inline-flex size-8 items-center justify-center rounded-input text-red-600 hover:bg-red-50" onClick={() => pv.preview(`'${b.name}' 묶음 보관`, { action: 'archive', id: b.id }, '묶음을 보관했습니다', used.length ? `붙어 있는 부서·팀 ${used.length}곳에서 떼고, 그 팀 사람은 역할 기본으로 돌아갑니다.` : '붙어 있는 부서·팀이 없습니다.')} aria-label={`${b.name} 보관`} data-testid="bundle-archive"><Trash2 className="size-4" /></button>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="bundle-teams">
              <span className="text-ink-3">쓰는 부서·팀</span>
              {used.length ? used.map((t) => (
                <span key={t.id} className="inline-flex items-center gap-1 rounded-full border border-line bg-slate-50 py-0.5 pl-2 pr-1" data-testid="bundle-team" data-team={t.name}>
                  <span className="break-keep">{t.path}</span><span className="text-ink-3">{t.members}명</span>
                  <button type="button" className="inline-flex size-5 items-center justify-center rounded-full hover:bg-slate-200" aria-label={`${t.name}에서 떼기`} data-testid="bundle-detach"
                    onClick={() => pv.preview(`${t.name}에서 '${b.name}' 떼기`, { action: 'attach', teamId: t.id, bundleId: null }, '묶음을 뗐습니다', '이 팀 사람은 역할 기본(다른 팀 묶음이 있으면 그중 높은 쪽)으로 돌아갑니다.')}><X className="size-3" /></button>
                </span>)) : <span className="text-ink-3">없음</span>}
              <select className={cx(inputCls, 'h-8 w-auto min-w-0 max-w-full py-0 text-xs')} value={pick[b.id] ?? ''} aria-label={`${b.name} 붙일 부서·팀`} data-testid="bundle-attach-team"
                onChange={(e) => setPick({ ...pick, [b.id]: e.target.value })}>
                <option value="">부서·팀에 붙이기…</option>
                {teams.filter((t) => t.bundle_id !== b.id).map((t) => <option key={t.id} value={t.id}>{t.path}{t.bundle_id ? ` (지금: ${bundles.find((x) => x.id === t.bundle_id)?.name ?? '다른 묶음'})` : ''}</option>)}
              </select>
              {pick[b.id] && <Button size="sm" disabled={pv.busy} data-testid="bundle-attach"
                onClick={() => { const t = teams.find((x) => x.id === pick[b.id])!; pv.preview(`${t.name}에 '${b.name}' 붙이기`, { action: 'attach', teamId: t.id, bundleId: b.id }, `${t.name}에 붙였습니다`, `${t.name} 사람 ${t.members}명 중 대표·관리자는 묶음을 타지 않습니다. 두 팀 이상이면 높은 쪽, 개인 지정이 있으면 개인 지정이 먼저입니다.`); setPick({ ...pick, [b.id]: '' }); }}>미리 보기</Button>}
            </div>
          </li>);
      })}</ul> : <p className="text-xs text-ink-3" data-testid="bundle-empty">아직 묶음이 없습니다 — 지금은 모두 아래 &lsquo;역할 기본&rsquo;을 따릅니다. 추천 틀로 만들어 부서·팀에 붙이세요.</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        <select className={cx(inputCls, 'h-9 w-auto min-w-0 max-w-full py-0 text-xs')} value={tpl} onChange={(e) => setTpl(e.target.value)} aria-label="추천 틀" data-testid="bundle-template">
          {templates.map((x) => <option key={x.key} value={x.key}>{x.name} — {x.hint}</option>)}
        </select>
        <Button size="sm" onClick={() => create({ template: tpl })} disabled={busy === 'create'} data-testid="bundle-create">추천 틀로 새 묶음</Button>
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit ? `'${edit.name}' 묶음 고치기` : ''} wide>
        {edit && <div className="space-y-3">
          <p className="text-xs text-ink-2">메뉴마다 이 묶음을 받은 사람의 단계를 고릅니다. 개인 지정이 있는 사람은 개인 지정이 먼저입니다. [미리 보기]에서 바뀌는 사람을 확인한 뒤 적용합니다.</p>
          <LevelsEditor menus={menus} groups={groups} value={edit.levels} onChange={(levels) => setEdit({ ...edit, levels })} testid="bundle-editor" />
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setEdit(null)}>취소</Button>
            <Button disabled={pv.busy} data-testid="bundle-save" onClick={() => { const e = edit; setEdit(null); pv.preview(`'${e.name}' 묶음 저장`, { action: 'save', id: e.id, levels: e.levels }, '묶음을 저장했습니다', usedBy(e.id).length ? `이 묶음을 쓰는 부서·팀 ${usedBy(e.id).length}곳의 사람에게 바로 적용됩니다.` : '아직 붙은 부서·팀이 없어 바뀌는 사람이 없습니다.'); }}>미리 보기</Button></div>
        </div>}
      </Modal>
      {pv.node}
      <details className="text-xs text-ink-2"><summary className="cursor-pointer text-ink-3">추천 틀 5개 내용 보기</summary>
        <div className="mt-1 overflow-x-auto"><table className="w-full min-w-[560px] text-xs" data-testid="bundle-templates">
          <thead><tr className="border-b border-line text-left text-ink-3"><th className="p-1">메뉴</th>{templates.map((x) => <th key={x.key} className="p-1">{x.name}</th>)}</tr></thead>
          <tbody>{groups.map((g) => <Fragment key={g.key}>
            <tr><td colSpan={templates.length + 1} className="bg-slate-50 p-1 font-semibold text-ink-2">{g.label}</td></tr>
            {g.menus.map((k) => <tr key={k} className="border-b border-line/60"><td className="p-1">{menus.find((m) => m.key === k)?.label}</td>{templates.map((x) => <td key={x.key} className={cx('p-1', tone(x.levels[k]))}>{label(k, x.levels[k])}</td>)}</tr>)}
          </Fragment>)}</tbody>
        </table></div>
      </details>
    </section>
  );
}

/** 부서·팀 고치기 창 — 이 팀 권한 묶음(대표만 바꿈, 바꾸기 전 미리 보기) */
export function TeamBundlePick({ teamId, owner }: { teamId: string; owner: boolean }) {
  const st = useApi<{ bundles: Bundle[]; teams: TeamRow[] }>(owner ? '/api/admin/menu-perms' : null);
  const pv = useBundlePreview(() => st.reload());
  const [v, setV] = useState<string | null>(null);
  if (!owner) return null;
  if (!st.data) return <Skeleton rows={1} />;
  const team = st.data.teams.find((t) => t.id === teamId); if (!team) return null;
  const cur = v ?? team.bundle_id ?? '';
  const name = (id: string | null) => st.data!.bundles.find((b) => b.id === id)?.name ?? '역할 기본';
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="team-bundle">
      <select className={cx(inputCls, 'h-9 w-auto min-w-0 max-w-full py-0 text-sm')} value={cur} onChange={(e) => setV(e.target.value)} aria-label="이 팀 권한 묶음" data-testid="team-bundle-pick">
        <option value="">역할 기본(묶음 없음)</option>
        {st.data.bundles.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
      {cur !== (team.bundle_id ?? '') && <Button type="button" size="sm" disabled={pv.busy} data-testid="team-bundle-preview"
        onClick={() => pv.preview(`${team.name}: ${name(team.bundle_id)} → ${name(cur || null)}`, { action: 'attach', teamId, bundleId: cur || null }, '권한 묶음을 바꿨습니다')}>미리 보기·적용</Button>}
      <span className="text-[12px] text-ink-3">묶음은 [사용자 관리 › 권한 묶음]에서 만들고 고칩니다.</span>
      {pv.node}
    </div>
  );
}

type PersonMenus = { role: Role; admin: boolean; groups: Group[]; teams: { id: string; name: string; bundle: string | null }[]; personal: number; teamGrants: string[]; isolated: boolean;
  menus: { key: string; label: string; level: string; source: 'owner' | 'personal' | 'bundle' | 'role'; via: { team: string; bundle: string }[]; roleLevel: string; personal: string | null; inherited: string; inheritedVia: { team: string; bundle: string }[]; levels: Level[] }[] };
/** 사람 설정 ⑤ 메뉴 권한 — 메뉴마다 지금 단계 · 받은 곳(역할 기본 / ○○팀 묶음 / 개인 지정) · 여기서 바로 예외 */
export function PersonMenusSection({ userId, name, canEdit, onChange }: { userId: string; name: string; canEdit: boolean; onChange?: () => void }) {
  const T = useTerms();
  const st = useApi<PersonMenus>(`/api/admin/menu-perms?user=${userId}`, [userId]);
  const [busy, setBusy] = useState(''); const [all, setAll] = useState(false);
  if (st.error) return <p className="text-xs text-red-700">{st.error.message}</p>;
  if (!st.data) return <Skeleton rows={3} />;
  const d = st.data;
  async function put(menu: string, level: string | null) {
    setBusy(menu);
    try { await api('/api/admin/menu-perms', { method: 'PUT', body: { menu, userId, level } }); st.reload(); onChange?.(); toast.ok(level === null ? `${name}님 예외를 지웠습니다` : `${name}님 예외로 정했습니다`); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(''); }
  }
  const src = (m: PersonMenus['menus'][number]): ReactNode => m.source === 'owner' ? <span className="text-ink-3">{T.role.owner} — 늘 전부</span>
    : m.source === 'personal' ? <><span className="rounded bg-amber-50 px-1 text-[12px] font-medium text-amber-800">개인 지정</span> <span className="text-ink-3">{m.inheritedVia.length ? `${m.inheritedVia.map((v) => v.team).join(', ')} 묶음은` : '역할 기본은'} {m.levels.find((l) => l.value === m.inherited)?.label ?? m.inherited}</span></>
    : m.source === 'bundle' ? <span>{m.via.map((v) => `${v.team} 묶음 '${v.bundle}'`).join(', ')}에서 받음</span>
    : <span className="text-ink-3">역할 기본({T.role[d.role]})</span>;
  const groups = d.groups.map((g) => ({ ...g, rows: g.menus.map((k) => d.menus.find((m) => m.key === k)!).filter(Boolean).filter((m) => all || m.level !== 'none' || m.source === 'personal' || g.key === 'salesmkt' || g.key === 'library' || (m.key === 'team_tasks_all' && !d.admin)) })); // 팀 업무 보기는 지정 팀 칸이 있어 늘 보임 · #221 자료실(기밀 열람 포함)도 늘 보임
  const hidden = d.menus.length - groups.reduce((n, g) => n + g.rows.length, 0);
  const conf = d.menus.find((m) => m.key === 'confidential'); // #221(대표 12/05): 기밀 열람 가능/불가를 맨 위에 한눈에
  return (
    <div className="space-y-2" data-testid="person-menus" data-personal={d.personal}>
      {conf && <p className={cx('inline-flex items-center gap-1.5 rounded-input border px-2.5 py-1 text-xs font-medium', conf.level !== 'none' ? 'border-red-200 bg-red-50 text-red-800' : 'border-line bg-canvas text-ink-2')} data-testid="person-confidential" data-level={conf.level}>
        <Lock size={13} aria-hidden />기밀 자료 열람: {conf.level !== 'none' ? '가능' : '불가'}{conf.level === 'edit' && ' (기밀 지정까지)'}</p>}
      <p className="text-xs text-ink-2" data-testid="person-menus-teams">
        {d.admin ? `${T.role[d.role]}는 부서·팀 권한 묶음을 타지 않고 역할 기본을 씁니다.`
          : d.teams.length ? <>소속: {d.teams.map((t) => <span key={t.id} className="mr-1.5">{t.name}{t.bundle ? <> · 묶음 <b>{t.bundle}</b></> : ' · 묶음 없음(역할 기본)'}</span>)}{d.teams.length > 1 && ' — 두 팀 이상이면 높은 쪽'}</> : '소속 부서·팀이 없어 역할 기본을 씁니다.'}
      </p>
      {groups.filter((g) => g.rows.length).map((g) => (
        <fieldset key={g.key} className="rounded-input border border-line" data-group={g.key}>
          <legend className="ml-2 px-1 text-xs font-semibold text-ink-2">{g.label}{g.hint && <span className="ml-1 font-normal text-ink-3">— {g.hint}</span>}</legend>
          <ul className="divide-y divide-line">{g.rows.map((m) => (
            <li key={m.key} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 py-1.5 text-sm" data-testid="person-menu" data-menu={m.key} data-level={m.level} data-source={m.source}>
              <span className="min-w-0 flex-1 basis-40 break-keep">{m.label}</span>
              {canEdit && m.source !== 'owner' ? (
                <select className={cx(inputCls, 'h-8 w-auto py-0 text-xs', m.source === 'personal' && 'border-amber-400')} value={m.level} disabled={busy === m.key} aria-label={`${m.label} 단계`} data-testid={`person-menu-pick-${m.key}`}
                  onChange={(e) => put(m.key, e.target.value)}>
                  {m.levels.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              ) : <b className={cx('text-xs', tone(m.level))}>{m.levels.find((l) => l.value === m.level)?.label ?? m.level}</b>}
              <span className="order-last basis-full text-xs text-ink-2" data-testid={`person-menu-src-${m.key}`}>{src(m)}
                {canEdit && m.source === 'personal' && <> · <button type="button" className="underline" disabled={busy === m.key} onClick={() => put(m.key, null)} data-testid={`person-menu-reset-${m.key}`}>예외 지우기</button></>}</span>
              {m.key === 'team_tasks_all' && !d.admin && <TeamGrantPick userId={userId} name={name} level={m.level} granted={d.teamGrants} own={d.teams.map((t) => t.id)} isolated={d.isolated} canEdit={canEdit} reload={() => { st.reload(); onChange?.(); }} />}
            </li>))}</ul>
        </fieldset>
      ))}
      {hidden > 0 && <button type="button" className="text-xs text-ink-2 underline" onClick={() => setAll(!all)} data-testid="person-menus-all">{all ? '켠 메뉴만 보기' : `안 보이는 메뉴 ${hidden}개도 보기`}</button>}
      <p className="text-[12px] text-ink-3">단계를 고르면 바로 저장되고 &lsquo;개인 지정&rsquo;이 됩니다(이 사람만 다르게). 팀 전체를 바꾸려면 [권한 묶음] 탭에서 묶음을 고치세요.</p>
    </div>
  );
}

/** 데스크톱 12/05: 사람 예외는 사람 설정 ⑤ 한 곳에서 — 예전 [권한 묶음] 탭 '팀 업무 보기 — 사람마다'의 지정 팀을 여기로.
 *  '팀 업무 보기(다른 팀 전체)'가 안 보임이면 다른 팀 중 고른 팀 업무만 봄(업무 화면 '팀별' 칩). 격리 팀원은 무엇을 골라도 자기 팀만 */
function TeamGrantPick({ userId, name, level, granted, own, isolated, canEdit, reload }: { userId: string; name: string; level: string; granted: string[]; own: string[]; isolated: boolean; canEdit: boolean; reload: () => void }) {
  const teams = useApi<{ teams: { id: string; name: string; parent_path?: string | null }[] }>('/api/teams');
  const [busy, setBusy] = useState(false);
  const picked = new Set(granted);
  if (level !== 'none') return granted.length ? <p className="order-last basis-full text-xs text-ink-3" data-testid="person-team-grants" data-n={granted.length}>지정 팀 {granted.length}개 — 지금은 다른 팀 전체를 봐서 쓰지 않습니다</p> : null;
  const list = (teams.data?.teams ?? []).filter((t) => !own.includes(t.id) || picked.has(t.id));
  async function toggle(id: string) {
    const next = new Set(picked); if (next.has(id)) next.delete(id); else next.add(id);
    setBusy(true);
    try { await api('/api/admin/menu-perms', { body: { userId, teamIds: [...next] } }); reload(); toast.ok(`${name}님 지정 팀을 바꿨습니다`); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  const label = (t: { name: string; parent_path?: string | null }) => `${t.parent_path ? `${t.parent_path} › ` : ''}${t.name}`;
  return (
    <div className="order-last basis-full pt-1" data-testid="person-team-grants" data-n={granted.length}>
      <p className="text-xs text-ink-2">지정 팀만 보기 <span className="text-ink-3">— 다른 팀 중 고른 팀 업무만 봅니다(업무 화면 ‘팀별’ 칩){isolated && ' · 격리 팀이라 무엇을 골라도 자기 팀만'}</span></p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {canEdit ? list.map((t) => (
          <label key={t.id} className={cx('inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs', picked.has(t.id) ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line')} data-testid="person-team-grant" data-team={t.name} data-on={picked.has(t.id) ? 1 : 0}>
            <input type="checkbox" className="sr-only" checked={picked.has(t.id)} disabled={busy} onChange={() => toggle(t.id)} />{label(t)}</label>))
          : <span className="text-xs">{list.filter((t) => picked.has(t.id)).map(label).join(' · ') || '없음(자기 팀만)'}</span>}
        {canEdit && teams.data && !list.length && <span className="text-xs text-ink-3">다른 부서·팀이 없습니다</span>}
      </div>
    </div>
  );
}
