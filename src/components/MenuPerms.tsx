'use client';
import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight, Lock, ShieldCheck } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { Button, ErrorBox, Skeleton, cx, inputCls, toast } from '@/components/ui';
import { type Role } from '@/lib/types';
import { useTerms } from '@/components/session';
import { BundlesSection, type Bundle, type Group, type TeamRow, type Template } from '@/components/admin/PermBundles';
import { RoleNamesSetting } from '@/components/admin/RoleNames';

type Level = { value: string; label: string };
type M = { teamGrants: { user_id: string; name: string; team_id: string; team_name: string }[]; menus: { key: string; label: string; levels: Level[] }[]; roles: Role[]; matrix: Record<string, Record<string, string>>; overrides: { menu: string; user_id: string; level: string; name: string }[];
  groups: Group[]; bundles: Bundle[]; teams: TeamRow[]; templates: Template[] };

/** V13 2·4번 메뉴 권한 (대표만): 행 = 메뉴, 열 = 등급, 칸 = 단계. 아래에 사람별 예외 */
export function MenuPermsTab({ onOpenPerson }: { onOpenPerson: (id: string) => void }) {
  const T = useTerms(); // 범용화 2단계: 회사별 용어(다짐은 지금 표현 그대로)
  const { data, error, loading, reload } = useApi<M>('/api/admin/menu-perms');
  const [busy, setBusy] = useState('');
  const [libOpen, setLibOpen] = useState(false);
  async function put(b: Record<string, unknown>, key: string) {
    setBusy(key);
    try { await api('/api/admin/menu-perms', { method: 'PUT', body: b }); reload(); toast.ok('바꿨습니다'); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); }
  }
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading && !data) return <Skeleton rows={4} />;
  const d = data!;
  const label = (menu: string, lv: string) => d.menus.find((m) => m.key === menu)?.levels.find((l) => l.value === lv)?.label ?? lv;
  return (
    <div className="space-y-4" data-testid="menu-perms">
      <p className="flex items-start gap-1.5 text-sm text-ink-2" data-testid="bundles-guide"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-600" />
        <span>메뉴 권한은 <b>부서·팀에 권한 묶음</b>을 붙여 정하고, 사람마다 다른 것은 [사람] › 편집 › ⑤ 메뉴 권한에서 <b>예외</b>로 정합니다. 계산 순서: 개인 지정 → 속한 부서·팀 묶음(두 팀이면 높은 쪽) → 역할 기본. {T.role.owner}·{T.role.admin}는 묶음을 타지 않습니다. 꺼진 메뉴는 화면에서 사라지고 서버도 막습니다. 바꾼 내용은 감사 기록에 남습니다.</span></p>
      <BundlesSection menus={d.menus} groups={d.groups} bundles={d.bundles} teams={d.teams} templates={d.templates} reload={reload} />
      <h2 className="text-sm font-semibold" data-testid="role-defaults-title">역할 기본 <span className="font-normal text-ink-3">— 묶음이 없는 부서·팀, 소속이 없는 사람, {T.role.owner}·{T.role.admin}가 씁니다</span></h2>
      <div className="overflow-x-auto rounded-card border border-line bg-white">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="border-b border-line bg-slate-50 text-left text-xs text-ink-2"><th className="p-2">메뉴</th>{d.roles.map((r) => <th key={r} className="p-2">{T.role[r]}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {d.groups.flatMap((g) => [{ g }, ...g.menus.filter((k) => !NESTED.includes(k)).map((k) => d.menus.find((m) => m.key === k)!).filter(Boolean)]).map((x) => 'g' in x ? (
              <tr key={`g-${x.g.key}`} data-testid="perm-group" data-group={x.g.key}><td colSpan={d.roles.length + 1} className="bg-slate-50 px-2 py-1 text-xs font-semibold text-ink-2">{x.g.label}</td></tr>
            ) : ((m) => (
              <Fragment key={m.key}>
                <Row m={m} d={d} busy={busy} put={put} open={m.key === 'library' ? libOpen : undefined} onToggle={m.key === 'library' ? () => setLibOpen(!libOpen) : undefined} />
                {m.key === 'library' && libOpen && <>
                  {d.menus.filter((x) => NESTED.includes(x.key)).map((x) => <Row key={x.key} m={x} d={d} busy={busy} put={put} nested />)}
                  <tr><td colSpan={d.roles.length + 1} className="bg-slate-50/60 p-2"><LibraryFolders roles={d.roles} /></td></tr>
                </>}
              </Fragment>
            ))(x))}
          </tbody>
        </table>
      </div>
      <RoleNamesSetting />
      <PeopleExceptions d={d} label={label} onOpenPerson={onOpenPerson} />
      <p className="text-xs text-ink-3">자료실 행을 펼치면 보안 등급(내부·기밀)별 열람과 폴더별 권한·등급을 같은 화면에서 정합니다. 폴더 설정은 하위 폴더에 그대로 이어집니다.</p>
    </div>
  );
}

/** 데스크톱 12/05: 사람 예외는 사람 설정 ⑤ 한 곳에서 정함 — 여기는 누가 예외를 가졌는지 보기만, [사람 설정에서 고치기]로 그 사람 ⑤를 엶.
 *  (예전 '사람별 예외' 추가 칸·'팀 업무 보기 — 사람마다' 지정 팀은 사람 설정 ⑤로 옮김) */
function PeopleExceptions({ d, label, onOpenPerson }: { d: M; label: (menu: string, lv: string) => string; onOpenPerson: (id: string) => void }) {
  const people = new Map<string, { name: string; menus: string[]; teams: string[] }>();
  const get = (id: string, name: string) => { if (!people.has(id)) people.set(id, { name, menus: [], teams: [] }); return people.get(id)!; };
  for (const o of d.overrides) get(o.user_id, o.name).menus.push(`${d.menus.find((m) => m.key === o.menu)?.label ?? o.menu} → ${label(o.menu, o.level)}`);
  for (const g of d.teamGrants) get(g.user_id, g.name).teams.push(g.team_name);
  const rows = [...people.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name, 'ko'));
  return (
    <section className="rounded-card border border-line bg-white p-3" data-testid="menu-overrides-summary" data-n={rows.length}>
      <h2 className="text-sm font-semibold">사람별 예외 <span className="font-normal text-ink-3">— 정하고 고치는 곳은 [사람] › 편집 › ⑤ 메뉴 권한 한 곳입니다(묶음·역할 기본보다 먼저)</span></h2>
      <ul className="mt-2 divide-y divide-line text-sm" data-testid="menu-overrides">
        {rows.map(([id, p]) => (
          <li key={id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5" data-testid="menu-override-person" data-name={p.name}>
            <span className="min-w-0 flex-1 basis-60 break-keep"><b>{p.name}</b> <span className="text-ink-2">· {[...p.menus, ...(p.teams.length ? [`지정 팀 ${p.teams.join(' · ')}`] : [])].join(' · ')}</span></span>
            <Button size="sm" variant="secondary" onClick={() => onOpenPerson(id)} data-testid="menu-override-open">사람 설정에서 고치기</Button>
          </li>
        ))}
        {!rows.length && <li className="py-1.5 text-ink-3">예외 없음 — 모두 부서·팀 묶음이나 역할 기본을 씁니다</li>}
      </ul>
    </section>
  );
}

/** 자료실 아래에 펼쳐 보이는 행: 보안 등급별 열람 (V14 15·17번) */
const NESTED = ['library_internal', 'confidential'];
/** 단계별 독립 스위치 — 저장은 기존 단계(편집을 켜면 조회도, 조회를 끄면 나머지도) */
function Switches({ levels, value, onSet, label, disabled }: { levels: Level[]; value: string; onSet: (v: string) => void; label: string; disabled?: boolean }) {
  const idx = levels.findIndex((l) => l.value === value);
  const steps = levels.slice(1);
  return (
    <div className="flex flex-wrap gap-1">
      {steps.map((l, j) => {
        const on = j + 1 <= idx;
        const name = steps.length === 1 ? '켬' : SHORT[l.value] ?? l.label;
        return (
          <button key={l.value} type="button" role="switch" aria-checked={on} disabled={disabled} aria-label={`${label} ${name}`}
            onClick={() => onSet(on ? levels[j].value : l.value)}
            className={cx('hit inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:opacity-50',
              on ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink-3 hover:border-slate-400')}>
            <span className={cx('size-2 rounded-full', on ? 'bg-white' : 'bg-slate-300')} />{name}
          </button>
        );
      })}
    </div>
  );
}
const SHORT: Record<string, string> = { view: '보기', edit: '쓰기', delete: '관리', use: '켬' }; // #216 2단계: 안 보임/보기/쓰기/관리
function Row({ m, d, busy, put, nested, open, onToggle }: { m: M['menus'][number]; d: M; busy: string; put: (b: Record<string, unknown>, key: string) => void; nested?: boolean; open?: boolean; onToggle?: () => void }) {
  const T = useTerms(); // 범용화 2단계: 회사별 용어(다짐은 지금 표현 그대로)
  const levels = m.key === 'library' ? m.levels.map((l) => (l.value === 'edit' ? { ...l, label: '올리기·수정' } : l)) : m.levels;
  const lib = m.key === 'library';
  return (
    <tr data-menu={m.key} className={nested ? 'bg-slate-50/60' : ''}>
      <td className={cx('p-2 font-medium', nested && 'pl-7 text-ink-2')}>
        {onToggle ? <button type="button" onClick={onToggle} aria-expanded={open} className="inline-flex items-center gap-1 hover:underline" data-testid="perm-library-toggle">
          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}{m.label}</button>
          : <span className="inline-flex items-center gap-1">{m.key === 'confidential' && <Lock className="size-3.5 text-red-600" />}{m.label}</span>}
      </td>
      {d.roles.map((r) => (
        <td key={r} className="p-2">
          <Switches levels={lib ? levels.map((l) => ({ ...l, label: l.value === 'edit' ? '올리기·수정' : l.label })) : levels} value={d.matrix[m.key][r]} label={`${m.label} ${T.role[r]}`}
            disabled={r === 'owner' || busy === `${m.key}.${r}`} onSet={(v) => put({ menu: m.key, role: r, level: v }, `${m.key}.${r}`)} />
          {r === 'owner' && <span className="text-[10px] text-ink-3">고정</span>}
        </td>
      ))}
    </tr>
  );
}
type Folder = { folder: string; n: number; security?: string };
/** 자료실 행 펼침: 폴더별 등급 + 등급(역할)별 폴더 권한 */
function LibraryFolders({ roles }: { roles: Role[] }) {
  const T = useTerms(); // 범용화 2단계: 회사별 용어(다짐은 지금 표현 그대로)
  const lib = useApi<{ folders: Folder[] }>('/api/library');
  const fp = useApi<{ perms: { folder: string; role: string; level: string }[] }>('/api/library/folder-perms');
  const fs = useApi<{ folders: { folder: string; security: string }[] }>('/api/library/folder-security');
  const [busy, setBusy] = useState('');
  async function call(url: string, body: unknown, key: string) {
    setBusy(key);
    try { await api(url, { method: 'PUT', body }); fp.reload(); fs.reload(); lib.reload(); toast.ok('바꿨습니다'); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); }
  }
  const folders = (lib.data?.folders ?? []).filter((f) => f.folder);
  const levels: Level[] = [{ value: 'none', label: '끔' }, { value: 'view', label: '조회' }, { value: 'edit', label: '올리기·수정' }, { value: 'delete', label: '삭제' }];
  const others = roles.filter((r) => r !== 'owner');
  if (!folders.length) return <p className="text-xs text-ink-3">아직 폴더가 없습니다. 자료실에서 폴더를 만들면 여기서 폴더별 권한·등급을 정할 수 있습니다.</p>;
  return (
    <div className="space-y-1.5" data-testid="perm-folders">
      <p className="text-xs text-ink-3">폴더별: 보안 등급(하위 폴더·파일에 상속, 파일은 더 높게만) · 등급별 권한(비워 두면 위 자료실 설정을 따름, 더 넓힐 수는 없음)</p>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-ink-3"><th className="p-1.5">폴더</th><th className="p-1.5">보안 등급</th>{others.map((r) => <th key={r} className="p-1.5">{T.role[r]}</th>)}</tr></thead>
        <tbody className="divide-y divide-line">
          {folders.map((f) => {
            const sec = fs.data?.folders.find((x) => x.folder === f.folder)?.security ?? '';
            return (
              <tr key={f.folder} data-folder={f.folder}>
                <td className="p-1.5 font-medium">{f.folder}</td>
                <td className="p-1.5">
                  <select className={cx(inputCls, 'h-8 w-28 text-xs', sec === 'confidential' && 'text-red-700')} value={sec} disabled={busy === `sec.${f.folder}`} aria-label={`${f.folder} 보안 등급`}
                    onChange={(e) => call('/api/library/folder-security', { folder: f.folder, security: e.target.value || null }, `sec.${f.folder}`)}>
                    <option value="">상속(설정 없음)</option><option value="public">일반</option><option value="internal">내부</option><option value="confidential">기밀</option>
                  </select>
                </td>
                {others.map((r) => {
                  const p = fp.data?.perms.find((x) => x.folder === f.folder && x.role === r);
                  return (
                    <td key={r} className="p-1.5">
                      {p ? <div className="flex items-center gap-1"><Switches levels={levels} value={p.level} label={`${f.folder} ${T.role[r]}`} disabled={busy === `fp.${f.folder}.${r}`}
                        onSet={(v) => call('/api/library/folder-perms', { folder: f.folder, role: r, level: v }, `fp.${f.folder}.${r}`)} />
                        <button className="text-ink-3 underline" onClick={() => call('/api/library/folder-perms', { folder: f.folder, role: r, level: null }, `fp.${f.folder}.${r}`)}>기본</button></div>
                        : <button className="text-ink-3 underline" onClick={() => call('/api/library/folder-perms', { folder: f.folder, role: r, level: 'view' }, `fp.${f.folder}.${r}`)} aria-label={`${f.folder} ${T.role[r]} 따로 정하기`}>자료실 설정 따름 · 따로 정하기</button>}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
