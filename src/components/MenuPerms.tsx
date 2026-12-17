'use client';
import { useState } from 'react';
import { ChevronDown, ChevronRight, Lock, ShieldCheck } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { Button, ErrorBox, Skeleton, cx, inputCls, toast } from '@/components/ui';
import { type Role } from '@/lib/types';
import { useTerms } from '@/components/session';
import { BundlesSection, useBundlePreview, type Bundle, type Group, type TeamRow, type Template } from '@/components/admin/PermBundles';
import { RoleNamesSetting } from '@/components/admin/RoleNames';

type Level = { value: string; label: string };
type M = { teamGrants: { user_id: string; name: string; team_id: string; team_name: string }[]; menus: { key: string; label: string; levels: Level[]; defaults?: Record<string, string> }[]; roles: Role[]; matrix: Record<string, Record<string, string>>; overrides: { menu: string; user_id: string; level: string; name: string }[];
  groups: Group[]; bundles: Bundle[]; teams: TeamRow[]; templates: Template[] };

/** V13 2·4번 메뉴 권한 (대표만): 행 = 메뉴, 열 = 등급, 칸 = 단계. 아래에 사람별 예외 */
export function MenuPermsTab({ onOpenPerson }: { onOpenPerson: (id: string) => void }) {
  const T = useTerms(); // 범용화 2단계: 회사별 용어(다짐은 지금 표현 그대로)
  const { data, error, loading, reload } = useApi<M>('/api/admin/menu-perms');
  // #221(데스크톱 12/05 '바뀌는 사람 미리 보기에 표시'): 역할 기본 칸을 바꾸기 전에 그 역할을 쓰는 사람 중 실제로 바뀌는 사람(전 → 후)을 먼저 보여 줌
  const pv = useBundlePreview(reload, { url: '/api/admin/menu-perms', method: 'PUT' });
  const busy = pv.busy ? 'preview' : '';
  const put = (b: Record<string, unknown>, title: string) => pv.preview(title, b, '역할 기본을 바꿨습니다', '개인 지정이나 부서·팀 묶음으로 단계를 받는 사람은 바뀌지 않습니다.');
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading && !data) return <Skeleton rows={4} />;
  const d = data!;
  const label = (menu: string, lv: string) => d.menus.find((m) => m.key === menu)?.levels.find((l) => l.value === lv)?.label ?? lv;
  return (
    <div className="space-y-4" data-testid="menu-perms">
      <p className="flex items-start gap-1.5 text-sm text-ink-2" data-testid="bundles-guide"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-600" />
        <span>메뉴 권한은 <b>부서·팀에 권한 묶음</b>을 붙여 정하고, 사람마다 다른 것은 [사람] › 편집 › ⑤ 메뉴 권한에서 <b>예외</b>로 정합니다. 계산 순서: 개인 지정 → 속한 부서·팀 묶음(두 팀이면 높은 쪽) → 역할 기본. {T.role.owner}·{T.role.admin}는 묶음을 타지 않습니다. 꺼진 메뉴는 화면에서 사라지고 서버도 막습니다. 바꾼 내용은 감사 기록에 남습니다.</span></p>
      <PeoplePerms onOpenPerson={onOpenPerson} />
      <BundlesSection menus={d.menus} groups={d.groups} bundles={d.bundles} teams={d.teams} templates={d.templates} reload={reload} />
      <h2 className="text-sm font-semibold" data-testid="role-defaults-title">역할 기본 <span className="font-normal text-ink-3">— 묶음이 없는 부서·팀, 소속이 없는 사람, {T.role.owner}·{T.role.admin}가 씁니다</span></h2>
      <div className="overflow-x-auto rounded-card border border-line bg-white">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="border-b border-line bg-slate-50 text-left text-xs text-ink-2"><th className="p-2">메뉴</th>{d.roles.map((r) => <th key={r} className="p-2">{T.role[r]}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {d.groups.flatMap((g) => [{ g }, ...g.menus.map((k) => d.menus.find((m) => m.key === k)!).filter(Boolean)]).map((x) => 'g' in x ? (
              <tr key={`g-${x.g.key}`} data-testid="perm-group" data-group={x.g.key}><td colSpan={d.roles.length + 1} className="bg-slate-50 px-2 py-1 text-xs font-semibold text-ink-2">{x.g.label}{x.g.key !== 'library' && x.g.hint && <span className="ml-1.5 font-normal text-ink-3">— {x.g.hint}</span>}
                {x.g.key === 'library' && <span className="ml-1.5 font-normal text-ink-3" data-testid="perm-library-hint">— 보기 · 올리기(파일 올리기만) · 삭제(파일·빈 폴더 지우기) · 자료 정리는 따로(폴더 만들기·옮기기·이름 바꾸기·새 문서)</span>}</td></tr>
            ) : <Row key={x.key} m={x} d={d} busy={busy} put={put} />)}
          </tbody>
        </table>
      </div>
      {pv.node}
      <LibrarySecurity roles={d.roles} />
      <RoleNamesSetting />
      <PeopleExceptions d={d} label={label} onOpenPerson={onOpenPerson} />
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

/** 단계별 독립 스위치 — 저장은 기존 단계(편집을 켜면 조회도, 조회를 끄면 나머지도) · named = 서버가 준 단계 이름 그대로(자료실 보기/올리기/삭제) */
function Switches({ levels, value, onSet, label, disabled, named }: { levels: Level[]; value: string; onSet: (v: string) => void; label: string; disabled?: boolean; named?: boolean }) {
  const idx = levels.findIndex((l) => l.value === value);
  const steps = levels.slice(1);
  return (
    <div className="flex flex-wrap gap-1">
      {steps.map((l, j) => {
        const on = j + 1 <= idx;
        const name = steps.length === 1 ? '켬' : named ? l.label : SHORT[l.value] ?? l.label;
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
const SHORT: Record<string, string> = { view: '보기', edit: '쓰기', delete: '삭제', use: '켬' }; // #216 2단계: 안 보임/보기/쓰기 · #221 자료실은 보기/올리기/삭제(서버 이름 그대로)
/** #221 자료실 묶음 줄: 회사 설정이 추천 기본과 다르면 칸 아래에 [추천 ○○] — 누르면 바뀌는 사람 미리 보기 */
const RECOMMEND = new Set(['library', 'library_manage']);
function Row({ m, d, busy, put }: { m: M['menus'][number]; d: M; busy: string; put: (b: Record<string, unknown>, title: string) => void }) {
  const T = useTerms(); // 범용화 2단계: 회사별 용어(다짐은 지금 표현 그대로)
  const lib = m.key === 'library';
  const lv = (v: string) => m.levels.find((l) => l.value === v)?.label ?? v;
  const title = (r: Role, from: string, to: string) => `역할 기본 · ${T.role[r]} · ${m.label}: ${lv(from)} → ${lv(to)}`;
  return (
    <tr data-menu={m.key}>
      <td className="p-2 font-medium">
        <span className="inline-flex items-center gap-1">{m.key === 'confidential' && <Lock className="size-3.5 text-red-600" />}{m.label}</span>
      </td>
      {d.roles.map((r) => {
        const cur = d.matrix[m.key][r]; const rec = m.defaults?.[r];
        return (
          <td key={r} className="p-2" data-role={r} data-level={cur}>
            <Switches levels={m.levels} named={lib} value={cur} label={`${m.label} ${T.role[r]}`}
              disabled={r === 'owner' || !!busy} onSet={(v) => put({ menu: m.key, role: r, level: v }, title(r, cur, v))} />
            {r === 'owner' && <span className="text-[12px] text-ink-3">고정</span>}
            {r !== 'owner' && RECOMMEND.has(m.key) && rec && rec !== cur && (
              <button type="button" className="mt-0.5 block text-[12px] text-amber-800 underline" disabled={!!busy} onClick={() => put({ menu: m.key, role: r, level: rec }, title(r, cur, rec))}
                data-testid="perm-recommend" data-menu={m.key} data-role={r}>추천: {lv(rec)}</button>
            )}
          </td>
        );
      })}
    </tr>
  );
}
type Folder = { folder: string; n: number; security?: string };
/** #221(대표 12/05 '자료실 줄을 펼쳐야 기밀 권한이 보임'): 역할 기본 표 아래 '자료실 보안' 칸 — 펼치지 않아도 늘 보임 */
function LibrarySecurity({ roles }: { roles: Role[] }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="rounded-card border border-line bg-white p-3" data-testid="library-security">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1 text-left text-sm font-semibold" data-testid="library-security-toggle">
        {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}<Lock className="size-4 text-red-600" />자료실 보안 — 폴더별 보안 등급·권한
      </button>
      <p className="mt-1 text-xs text-ink-2">내부·기밀 자료를 누가 여는지는 위 표의 <b>자료실 › 내부 자료 열람·기밀 자료 열람</b> 줄(사람마다 다르면 [사람] › 편집 › ⑤)에서 정합니다. 여기서는 폴더마다 등급을 정합니다 — 기밀 폴더 안 자료는 기밀 열람 권한이 있는 사람과 올린 사람만 봅니다.</p>
      {open && <div className="mt-2"><LibraryFolders roles={roles} /></div>}
    </section>
  );
}
/** 폴더별 등급 + 등급(역할)별 폴더 권한 */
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
  const levels: Level[] = [{ value: 'none', label: '안 보임' }, { value: 'view', label: '보기' }, { value: 'edit', label: '올리기' }, { value: 'delete', label: '삭제' }];
  const others = roles.filter((r) => r !== 'owner');
  if (!folders.length) return <p className="text-xs text-ink-3">아직 폴더가 없습니다. 자료실에서 폴더를 만들면 여기서 폴더별 권한·등급을 정할 수 있습니다.</p>;
  return (
    <div className="space-y-1.5" data-testid="perm-folders">
      <p className="text-xs text-ink-3">폴더별: 보안 등급(하위 폴더·파일에 상속, 파일은 더 높게만) · 등급별 권한(비워 두면 위 자료실 설정을 따름, 더 넓힐 수는 없음)</p>
      {/* CI 12/10(390): 역할 열이 많으면 표가 칸 밖으로 넘침 → 표만 가로로 밀어 봄 */}
      <div className="-mx-1 overflow-x-auto px-1"><table className="w-full min-w-max text-xs">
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
                      {p ? <div className="flex items-center gap-1"><Switches levels={levels} named value={p.level} label={`${f.folder} ${T.role[r]}`} disabled={busy === `fp.${f.folder}.${r}`}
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
      </table></div>
    </div>
  );
}

type PP = { groups: (Group & { hint?: string })[]; menus: { key: string; label: string; levels: Level[] }[]; people: { id: string; name: string; role: Role; teams: string[]; levels: Record<string, string> }[] };
const RANKS: Record<string, number> = { none: 0, view: 1, use: 2, edit: 2, delete: 3 };
/**
 * 대표 12/17 "권한 종류가 많이 나뉘어 있음 — 최대한 합치고 알아보기 쉽게 이름과 매칭": 8개 묶음 × 권한마다 '누가 쓰기·보기를 갖고 있나'를 이름으로.
 * 계산은 서버와 같음(개인 지정 > 부서·팀 묶음 > 역할 기본, 대표는 전부). 이름을 누르면 그 사람 설정 ⑤(메뉴 권한)에서 고침
 */
function PeoplePerms({ onOpenPerson }: { onOpenPerson: (id: string) => void }) {
  const T = useTerms();
  const { data, error, reload } = useApi<PP>('/api/admin/menu-perms?view=people');
  const [open, setOpen] = useState<Record<string, boolean>>({ people: true });
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Skeleton rows={3} />;
  const total = data.people.length;
  const names = (ids: { id: string; name: string }[]) => ids.map((p, i) => <span key={p.id}>{i ? ', ' : ''}<button type="button" className="text-brand-700 hover:underline" onClick={() => onOpenPerson(p.id)} data-testid="pp-name">{p.name}</button></span>);
  return (
    <section className="rounded-card border border-line bg-white p-3" data-testid="people-perms">
      <h2 className="text-sm font-semibold">권한별로 누가 갖고 있나 <span className="font-normal text-ink-3">— 지금 활동 중인 {total}명 기준 · 이름을 누르면 그 사람 권한을 고칩니다</span></h2>
      <div className="mt-2 space-y-2">
        {data.groups.map((g) => {
          const rows = g.menus.map((k) => data.menus.find((m) => m.key === k)!).filter(Boolean);
          const has = (k: string) => data.people.filter((p) => (RANKS[p.levels[k]] ?? 0) > 0);
          const isOpen = !!open[g.key];
          return (
            <div key={g.key} className="rounded-input border border-line" data-testid="pp-group" data-group={g.key}>
              <button type="button" className="flex w-full items-center gap-2 px-2.5 py-2 text-left" onClick={() => setOpen((o) => ({ ...o, [g.key]: !isOpen }))} aria-expanded={isOpen}>
                {isOpen ? <ChevronDown className="size-4 text-ink-3" /> : <ChevronRight className="size-4 text-ink-3" />}
                <span className="font-semibold text-sm">{g.label}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{g.hint}</span>
                <span className="shrink-0 text-xs text-ink-3">권한 {rows.length}개</span>
              </button>
              {isOpen && <ul className="divide-y divide-line border-t border-line text-sm">{rows.map((m) => {
                const top = m.levels[m.levels.length - 1]?.value;
                const by = (v: string) => data.people.filter((p) => p.levels[m.key] === v);
                const some = has(m.key);
                return (
                  <li key={m.key} className="grid gap-1 px-2.5 py-1.5 sm:grid-cols-[minmax(0,15rem)_1fr]" data-testid="pp-menu" data-menu={m.key} data-n={some.length}>
                    <span className="inline-flex items-start gap-1 font-medium">{m.key === 'confidential' && <Lock className="mt-0.5 size-3.5 shrink-0 text-red-600" />}{m.label}</span>
                    <span className="min-w-0 break-keep text-ink-2">
                      {!some.length ? <span className="text-ink-3">아무도 없음({T.role.owner}만 늘 가짐)</span>
                        : some.length === total && some.every((p) => p.levels[m.key] === top) ? <span>모든 사람({total}명)</span>
                        : m.levels.slice(1).reverse().map((l) => { const ps = by(l.value); return ps.length ? <span key={l.value} className="mr-3 inline"><b className="font-medium text-ink">{m.levels.length > 2 ? (SHORT[l.value] && m.key !== 'library' ? SHORT[l.value] : l.label) : '켬'} {ps.length}명</b> {names(ps)}</span> : null; })}
                    </span>
                  </li>
                );
              })}</ul>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

