'use client';
// 계약 관리 1단계(대표 11/19 · docs/contract-docs-design.md): 맺은 계약서를 보관하고 만료일로 챙긴다. '전자계약'(서명 받는 도구)과는 따로.
// 목록(임박한 것부터) · 등록·고치기 · 갱신 등록(기간 이력) · 종료 · 계약서 파일(계약 관리 권한이 있는 사람만 열고, 열람은 감사 기록에 남음) · 회사 기본 알림 날짜 · 엑셀.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, BellRing, FolderCog, Download, FileSignature, FileText, FolderClock, History, Loader2, Paperclip, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { MultiUserSelect, UnitSelect, UserSelect } from '@/components/pickers';
import { useSession } from '@/components/session';
import { Button, Empty, ErrorBox, Field, Modal, PageHeader, Skeleton, askConfirm, cx, fmtDate, inputCls, toast } from '@/components/ui';
import { DropZone, putFile } from '@/components/upload';
import Link from 'next/link';
import { agreementLeftText } from '@/lib/agreementLabel';

type State = 'active' | 'soon' | 'notice_passed' | 'expired' | 'renew_check' | 'open_ended' | 'ended';
type Agr = { id: string; kind: string; kindLabel: string; contractId: string | null; hrOnly: boolean; title: string; counterparty: string; amount: number | null; ownerId: string | null; ownerName: string | null; orgUnitId: string | null; orgUnitName: string | null; tags: string[]; memo: string | null;
  startDate: string | null; endDate: string | null; autoRenew: boolean; noticeDays: number | null; alertDays: number[] | null; notifyUserIds: string[]; reviewTask: boolean; termNo: number; status: 'active' | 'ended';
  endedReason: string | null; files: number; state: State; stateLabel: string; basis: string | null; basisKind: 'notice' | 'end' | null; daysLeft: number | null };
type KindDef = { key: string; label: string; hint: string; builtin: boolean; locked: boolean; hidden: boolean; n: number };
type List = { kinds: Record<string, number>; kindDefs: KindDef[]; units: { id: string; name: string; n: number }[]; canEmployment: boolean; agreements: Agr[]; counts: { total: number; in30: number; in90: number; attention: number; ended: number }; tags: string[]; alertDays: number[]; today: string };
type Detail = { agreement: Agr; terms: { term_no: number; start_date: string | null; end_date: string | null; amount: string | null; memo: string | null; by_name: string | null }[];
  files: { id: string; term_no: number; file_name: string; size_bytes: number; created_at: string; by_name: string | null }[]; notifyUsers: { id: string; name: string }[] };

const won = (n: number | null) => (n === null ? '' : `${n.toLocaleString('ko-KR')}원`);
const TONE: Record<State, string> = { active: 'bg-slate-100 text-ink-2', soon: 'bg-amber-100 text-amber-800', notice_passed: 'bg-red-100 text-red-700', expired: 'bg-red-100 text-red-700', renew_check: 'bg-red-100 text-red-700', open_ended: 'bg-slate-100 text-ink-3', ended: 'bg-slate-100 text-ink-3' };
const leftText = agreementLeftText; // 남은 날 한 줄 — 홈 카드와 같은 글
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`);
const daysText = (d: number[]) => d.join('·');
/** 목록 오른쪽 만료일 — 2027.07.31 처럼 짧고 숫자 폭 고정 */
const fmtEnd = (d: string) => d.slice(0, 10).replace(/-/g, '.');
const END_TONE: Partial<Record<State, string>> = { renew_check: 'text-red-600', expired: 'text-red-600', notice_passed: 'text-red-600', soon: 'text-amber-700', ended: 'text-ink-3', open_ended: 'text-ink-3' };
const parseDays = (s: string) => [...new Set(s.split(/[^0-9]+/).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 365))].sort((a, b) => b - a).slice(0, 6);

export function AgreementsHome() {
  const sess = useSession(); const router = useRouter(); const sp = useSearchParams();
  const canEdit = (sess.menus?.agreements ?? 'none') === 'edit';
  const [q, setQ] = useState(''); const [tag, setTag] = useState('');
  // 대표 12/17: 계약 관리 = 종류·지점·부서별 장부 — 종류 탭 + 소속 고르기(주소에 남겨 공유·새로고침 유지)
  const [kind, setKindS] = useState(() => sp.get('kind') ?? ''); const [unit, setUnitS] = useState(() => sp.get('unit') ?? '');
  const keepUrl = (k: string, v: string) => { const p = new URLSearchParams(Array.from(sp.entries())); if (v) p.set(k, v); else p.delete(k); router.replace(`/agreements${p.toString() ? `?${p}` : ''}`, { scroll: false }); };
  const setKind = (v: string) => { setKindS(v); keepUrl('kind', v); }; const setUnit = (v: string) => { setUnitS(v); keepUrl('unit', v); }; const [state, setState] = useState(() => { const v = sp.get('state'); return v && ['open', 'attention', 'soon', 'todo', 'ended', 'all'].includes(v) ? v : 'open'; }); // 대표 12/17: 홈·사이드바에서 '챙길 것'·'만료 임박'으로 바로
  const qs = useMemo(() => { const p = new URLSearchParams(); if (q.trim()) p.set('q', q.trim()); if (tag) p.set('tag', tag); if (kind) p.set('kind', kind); if (unit) p.set('unit', unit); if (state === 'archived') p.set('archived', '1'); else if (state === 'todo') p.set('state', 'open'); else if (state && state !== 'all') p.set('state', state); return p.toString(); }, [q, tag, kind, unit, state]);
  const list = useApi<List>(`/api/agreements${qs ? `?${qs}` : ''}`, [qs]);
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<{ edit: Agr | null } | null>(null);
  const [settings, setSettings] = useState(false); const [kindsOpen, setKindsOpen] = useState(false);
  useEffect(() => { const id = sp.get('open'); if (id) setOpen(id); }, [sp]);
  const close = () => { setOpen(null); if (sp.get('open')) router.replace('/agreements'); };
  const c = list.data?.counts;
  const chips: [string, string, number | undefined][] = [['open', '진행 중', state === 'archived' ? undefined : c?.total], ...(state === 'todo' ? [['todo', '만료 챙기기', undefined] as [string, string, undefined]] : []), ['attention', '챙길 것', state === 'archived' ? undefined : c?.attention], ['soon', '만료 임박', undefined], ['ended', '종료', state === 'archived' ? undefined : c?.ended], ['all', '모두', undefined],
    ...(canEdit ? [['archived', '보관함', undefined] as [string, string, undefined]] : [])]; // D-05(대표 11/23): 보관(숨김)한 계약 — 되살리기 · 대표는 완전 삭제
  const rows = (list.data?.agreements ?? []).filter((a) => (state !== 'attention' || ['expired', 'renew_check', 'notice_passed'].includes(a.state)) && (state !== 'todo' || ['expired', 'renew_check', 'notice_passed', 'soon'].includes(a.state))); // todo = 홈 '계약 만료 챙기기'(챙길 것 + 임박)
  return (
    <div className="mx-auto max-w-5xl" data-testid="agreements-page">
      <PageHeader title="계약 관리" icon={FolderClock} sub={`맺은 계약을 종류·지점·부서별로 모아 보고 만료를 챙깁니다(만료 ${daysText(list.data?.alertDays ?? [90, 60, 30, 7])}일 전 알림). 전자계약에서 서명이 끝난 계약은 여기로 자동으로 들어옵니다.`}
        actions={<>
          {list.data?.canEmployment && <Link href="/contracts" className="inline-flex h-9 items-center gap-1.5 rounded-input border border-line bg-white px-3 text-sm font-medium text-ink-2 hover:bg-slate-50" data-testid="agr-to-econtract"><FileSignature className="size-4" />전자계약(서명 받기)</Link>}
          <a href="/api/agreements/export" download className="inline-flex h-9 items-center gap-1.5 rounded-input border border-line bg-white px-3 text-sm font-medium text-ink-2 hover:bg-slate-50" data-testid="agr-export"><Download className="size-4" />엑셀</a>
          {canEdit && <Button variant="secondary" onClick={() => setSettings(true)} data-testid="agr-settings"><BellRing />알림 날짜</Button>}
          {canEdit && <Button onClick={() => setForm({ edit: null })} data-testid="agr-add"><Plus />계약 등록</Button>}
        </>} />
      {c && <div className="mb-3 grid grid-cols-3 gap-2 text-sm" data-testid="agr-summary">
        <div className="rounded-card border border-line bg-white p-3 shadow-card"><p className="text-xs text-ink-2">30일 안 만료</p><p className={cx('mt-0.5 text-xl font-bold tabular-nums', c.in30 ? 'text-red-600' : 'text-ink')} data-testid="agr-in30">{c.in30}</p></div>
        <div className="rounded-card border border-line bg-white p-3 shadow-card"><p className="text-xs text-ink-2">90일 안 만료</p><p className="mt-0.5 text-xl font-bold tabular-nums" data-testid="agr-in90">{c.in90}</p></div>
        <div className="rounded-card border border-line bg-white p-3 shadow-card"><p className="text-xs text-ink-2">챙길 것 <span className="text-ink-3">(만료·연장 확인·통보 기한 지남)</span></p><p className={cx('mt-0.5 text-xl font-bold tabular-nums', c.attention ? 'text-red-600' : 'text-ink')} data-testid="agr-attention">{c.attention}</p></div>
      </div>}
      {list.data && <div className="mb-2 flex gap-1 overflow-x-auto border-b border-line text-sm" role="tablist" aria-label="계약 종류" data-testid="agr-kinds">
        {[['', '전체', Object.values(list.data.kinds).reduce((x, y) => x + y, 0)] as [string, string, number], ...list.data.kindDefs.map((k) => [k.key, k.label, k.n] as [string, string, number])].map(([k, l, n]) =>
          <button key={k || 'all'} role="tab" aria-selected={kind === k} onClick={() => setKind(k)} data-testid={`agr-kind-${k || 'all'}`}
            className={cx('-mb-px shrink-0 border-b-2 px-3 py-2 font-medium', kind === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-2 hover:text-ink')}>{l} <span className="tabular-nums text-ink-3">{n}</span></button>)}
        {/* 대표 12/17: 종류는 회사가 만들고·이름 바꾸고·순서 정리 */}
        {canEdit && <button type="button" onClick={() => setKindsOpen(true)} className="ml-auto inline-flex shrink-0 items-center gap-1 px-2 py-2 text-xs font-medium text-ink-2 hover:text-ink" data-testid="agr-kinds-edit"><FolderCog className="size-4" />종류 정리</button>}
      </div>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="chip-row flex gap-1 overflow-x-auto rounded-input border border-line bg-white p-0.5 text-sm shadow-card" role="tablist" aria-label="계약 상태">
          {chips.map(([k, l, n]) => <button key={k} role="tab" aria-selected={state === k} onClick={() => setState(k)} data-testid={`agr-state-${k}`}
            className={cx('shrink-0 rounded-md px-2.5 py-1.5 font-medium', state === k ? 'bg-brand-600 text-white shadow-card' : 'text-ink-2 hover:bg-slate-100')}>{l}{n !== undefined ? ` ${n}` : ''}</button>)}
        </div>
        <label className="relative min-w-[10rem] flex-1"><Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <input className={cx(inputCls, 'pl-8')} value={q} onChange={(e) => setQ(e.target.value)} placeholder="계약명·상대방·메모 찾기" aria-label="계약 찾기" data-testid="agr-search" /></label>
        {(list.data?.units.length ?? 0) > 1 || unit ? <div className="w-40 shrink-0"><select className={inputCls} value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="지점·부서" data-testid="agr-unit">
          <option value="">지점·부서 전체</option>{(list.data?.units ?? []).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.n})</option>)}</select></div> : null}
        {(list.data?.tags.length ?? 0) > 0 && <div className="w-36 shrink-0"><select className={inputCls} value={tag} onChange={(e) => setTag(e.target.value)} aria-label="꼬리표" data-testid="agr-tag"><option value="">꼬리표 전체</option>{list.data!.tags.map((t) => <option key={t} value={t}>{t}</option>)}</select></div>}
      </div>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Skeleton rows={5} /> : !rows.length ? (
        <Empty title={q || tag || kind || unit || state !== 'open' ? '맞는 계약이 없습니다' : '등록한 계약이 없습니다'} icon={FileText}
          action={canEdit && !q && !tag && !kind && !unit && state === 'open' ? <Button onClick={() => setForm({ edit: null })}><Plus />첫 계약 등록</Button> : undefined}>
          {q || tag || kind || unit || state !== 'open' ? '찾는 말·종류·소속·상태를 바꿔 보세요.' : '임대차·용역·렌탈·보험처럼 기한이 있는 계약을 등록해 두면 만료 전에 알려 드립니다.'}</Empty>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="agr-list">
          {rows.map((a) => state === 'archived' ? <ArchivedRow key={a.id} a={a} owner={sess.user.role === 'owner'} onDone={list.reload} /> : (
            <li key={a.id}><button type="button" className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50" onClick={() => setOpen(a.id)} data-testid="agr-row" data-state={a.state}>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">{!kind && <span className="rounded border border-line px-1.5 py-0.5 text-[11px] font-medium text-ink-2" data-testid="agr-row-kind">{a.kindLabel}</span>}{a.hrOnly && a.kind !== 'employment' && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-ink-2" data-testid="agr-row-hr">인사 전용</span>}<b className="truncate font-semibold text-ink">{a.title}</b>
                  {a.autoRenew && <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700">자동 연장</span>}
                  {a.tags.map((t) => <span key={t} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-ink-2">{t}</span>)}</span>
                <span className="mt-0.5 block truncate text-xs text-ink-2">{[a.counterparty, a.orgUnitName, a.ownerName ? `담당 ${a.ownerName}` : null, a.amount !== null ? won(a.amount) : null].filter(Boolean).join(' · ')}</span>
              </span>
              {a.files > 0 && <span className="hidden shrink-0 items-center gap-0.5 text-xs text-ink-3 sm:inline-flex"><Paperclip className="size-3.5" />{a.files}</span>}
              {/* 대표 12/17 '계약서 만료 날짜가 잘 안 보임': 만료일을 오른쪽에 크게 + 남은 날 칩(자동 연장 + 통보 기한이면 통보 마감일도) */}
              <span className="flex shrink-0 flex-col items-end gap-0.5 text-right" data-testid="agr-end">
                <span className={cx('text-[15px] font-bold leading-tight tabular-nums', END_TONE[a.state] ?? 'text-ink')}>{a.endDate ? fmtEnd(a.endDate) : '기한 없음'}</span>
                {a.endDate && a.basisKind === 'notice' && a.basis && <span className={cx('text-[13px] font-bold leading-tight tabular-nums', ['notice_passed', 'soon'].includes(a.state) ? 'text-amber-700' : 'text-ink-2')}>통보 마감 {fmtEnd(a.basis)}</span>}
                <span className={cx('rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums', TONE[a.state])} data-testid="agr-left">{leftText(a)}</span>
              </span>
            </button></li>
          ))}
        </ul>
      )}
      {open && <DetailModal id={open} canEdit={canEdit} onClose={close} onChanged={list.reload} onEdit={(a) => { setOpen(null); setForm({ edit: a }); }} />}
      {kindsOpen && list.data && <KindsModal kinds={list.data.kindDefs} canEmployment={list.data.canEmployment} onClose={() => setKindsOpen(false)} onSaved={() => { setKindsOpen(false); if (kind && !list.data?.kindDefs.some((k) => k.key === kind)) setKind(''); list.reload(); }} />}
      {form && <FormModal kinds={list.data?.kindDefs ?? []} edit={form.edit} companyDays={list.data?.alertDays ?? [90, 60, 30, 7]} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); list.reload(); setOpen(id); }} />}
      {settings && <SettingsModal onClose={() => setSettings(false)} onSaved={() => { setSettings(false); list.reload(); }} />}
    </div>
  );
}

/** D-05(대표 11/23 '추천대로'): 보관함 줄 — [되살리기] · 대표만 [완전 삭제](지운 내용은 휴지통 기록 30일) */
function ArchivedRow({ a, owner, onDone }: { a: Agr; owner: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); toast.ok(ok); onDone(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); } };
  return (
    <li className="flex items-center gap-3 px-3 py-2.5" data-testid="agr-archived-row">
      <span className="min-w-0 flex-1"><b className="block truncate font-semibold text-ink-2">{a.title}</b><span className="block truncate text-xs text-ink-3">{[a.counterparty, a.endDate ? `만료 ${fmtDate(a.endDate)}` : null].filter(Boolean).join(' · ')}</span></span>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => api(`/api/agreements/${a.id}/restore`, { method: 'POST' }), '되살렸습니다')} data-testid="agr-restore"><ArchiveRestore />되살리기</Button>
      {owner && <Button size="sm" variant="secondary" disabled={busy} className="text-red-700" data-testid="agr-purge" onClick={async () => {
        if (!(await askConfirm(`'${a.title}' 계약을 완전히 지울까요?\n\n기간 이력·계약서 파일 목록까지 지워져 되돌릴 수 없습니다(지운 내용은 30일 동안 휴지통 기록에 남습니다). 기록이 남습니다.`, { title: '계약 완전 삭제', ok: '완전 삭제', danger: true }))) return;
        await run(() => api(`/api/agreements/${a.id}?purge=1`, { method: 'DELETE' }), '완전히 지웠습니다');
      }}><Trash2 />완전 삭제</Button>}
    </li>
  );
}

function FormModal({ kinds, edit, companyDays, onClose, onSaved }: { kinds: KindDef[]; edit: Agr | null; companyDays: number[]; onClose: () => void; onSaved: (id: string) => void }) {
  const sess = useSession();
  const hrEdit = (sess.menus?.hr ?? 'none') === 'edit'; // 인사 전용 표시 켜고 끄기 = 인사 쓰기
  const [f, setF] = useState(() => ({
    kind: edit?.kind ?? 'other', hrOnly: edit?.hrOnly ?? false, title: edit?.title ?? '', counterparty: edit?.counterparty ?? '', tags: (edit?.tags ?? []).join(', '), startDate: edit?.startDate ?? '', endDate: edit?.endDate ?? '', autoRenew: edit?.autoRenew ?? false,
    noticeDays: edit?.noticeDays != null ? String(edit.noticeDays) : '', amount: edit?.amount != null ? String(edit.amount) : '', ownerId: edit ? edit.ownerId : sess.user.id, orgUnitId: edit?.orgUnitId ?? '',
    notifyUserIds: edit?.notifyUserIds ?? [sess.user.id], ownDays: !!edit?.alertDays, alertDays: daysText(edit?.alertDays ?? companyDays), reviewTask: edit?.reviewTask ?? true, memo: edit?.memo ?? '' }));
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const days = f.ownDays ? parseDays(f.alertDays) : null;
    if (f.ownDays && !days?.length) { toast.error('알림 날짜를 숫자로 적어 주세요(예: 90, 30, 7)'); return; }
    const body = { kind: f.kind, ...(hrEdit ? { hrOnly: f.hrOnly } : {}), title: f.title, counterparty: f.counterparty, tags: f.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean), startDate: f.startDate || null, endDate: f.endDate || null, autoRenew: f.autoRenew,
      noticeDays: f.autoRenew && f.noticeDays !== '' ? Number(f.noticeDays) : null, amount: f.amount.replace(/[^0-9]/g, '') === '' ? null : Number(f.amount.replace(/[^0-9]/g, '')), ownerId: f.ownerId, orgUnitId: f.orgUnitId || null,
      notifyUserIds: f.notifyUserIds, alertDays: days, reviewTask: f.reviewTask, memo: f.memo.trim() || null };
    setBusy(true);
    try { const r = edit ? await api<{ id: string }>(`/api/agreements/${edit.id}`, { method: 'PATCH', body }) : await api<{ id: string }>('/api/agreements', { body }); toast.ok(edit ? '고쳤습니다' : '계약을 등록했습니다'); onSaved(r.id); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={edit ? '계약 고치기' : '계약 등록'} wide>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={save} data-testid="agr-form">
        <Field label="계약 종류" hint={kinds.find((k) => k.key === f.kind)?.hint || undefined}><select className={inputCls} value={f.kind} onChange={(e) => set({ kind: e.target.value })} data-testid="agr-kind">
          {kinds.filter((k) => (!k.hidden || k.key === edit?.kind) && (edit?.kind === 'employment' && !hrEdit ? k.key === 'employment' : k.key !== 'employment' || hrEdit)).map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          {!kinds.some((k) => k.key === f.kind) && <option value={f.kind}>{edit?.kindLabel ?? '기타'}</option>}</select></Field>
        <Field label="소속(지점·부서)" hint="선택"><UnitSelect value={f.orgUnitId} onChange={(v) => set({ orgUnitId: v })} allowEmpty="소속 없음" /></Field>
        {hrEdit && f.kind !== 'employment' && <label className="sm:col-span-2 -mt-1 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={f.hrOnly} onChange={(e) => set({ hrOnly: e.target.checked })} data-testid="agr-hr-only" />
          <span><b className="font-medium">인사 권한자만 보기</b><span className="block text-xs text-ink-3">인사 권한이 있는 사람만 이 계약을 봅니다. 전자계약에서 온 계약은 처음에 켜져 있습니다 — 내용을 확인하고 풀어 주세요.</span></span></label>}
        <Field label="계약명" className="sm:col-span-2"><input className={inputCls} value={f.title} onChange={(e) => set({ title: e.target.value })} maxLength={120} required placeholder="예: 본사 사무실 임대차" data-testid="agr-title" /></Field>
        <Field label="상대방"><input className={inputCls} value={f.counterparty} onChange={(e) => set({ counterparty: e.target.value })} maxLength={120} placeholder="예: 한빛빌딩" data-testid="agr-counterparty" /></Field>
        <Field label="꼬리표" hint="더 나눠 볼 말을 쉼표로(예: 본사, 2차)"><input className={inputCls} value={f.tags} onChange={(e) => set({ tags: e.target.value })} placeholder="본사, 2차" data-testid="agr-tags" /></Field>
        <Field label="시작일"><input type="date" className={inputCls} value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} data-testid="agr-start" /></Field>
        <Field label="만료일" hint="비워 두면 기한 없는 계약(알림 없음)"><input type="date" className={inputCls} value={f.endDate} onChange={(e) => set({ endDate: e.target.value })} data-testid="agr-end" /></Field>
        <div className="sm:col-span-2 rounded-input border border-line p-3">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={f.autoRenew} onChange={(e) => set({ autoRenew: e.target.checked })} data-testid="agr-auto" />
            <span><b className="font-medium">자동 연장 계약</b><span className="mt-0.5 block text-xs text-ink-2">가만히 두면 연장되는 계약입니다. 기간은 저절로 늘리지 않고, 연장되면 [갱신 등록]으로 새 기간을 적습니다.</span></span></label>
          {f.autoRenew && <Field label="해지 통보 기한" hint="만료 며칠 전까지 알려야 하는지. 적어 두면 알림을 그 날짜 기준으로 당겨 보냅니다" className="mt-2">
            <span className="flex items-center gap-2 text-sm">만료 <input type="number" min={0} max={365} className={cx(inputCls, 'w-24')} value={f.noticeDays} onChange={(e) => set({ noticeDays: e.target.value })} data-testid="agr-notice" /> 일 전까지</span></Field>}
        </div>
        <Field label="금액(원)" hint="선택"><input inputMode="numeric" className={inputCls} value={f.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="예: 3300000" data-testid="agr-amount" /></Field>
        <Field label="담당자"><UserSelect value={f.ownerId} onChange={(v) => set({ ownerId: v })} ariaLabel="담당자" /></Field>
        <Field label="알림 받는 사람" hint="계약 관리 권한이 없는 사람은 계약명과 만료일만 알림으로 받습니다"><MultiUserSelect value={f.notifyUserIds} onChange={(v) => set({ notifyUserIds: v })} /></Field>
        <div className="sm:col-span-2 space-y-2">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.ownDays} onChange={(e) => set({ ownDays: e.target.checked })} data-testid="agr-own-days" />이 계약만 알림 날짜를 따로 정하기 <span className="text-xs text-ink-3">(회사 기본: {daysText(companyDays)}일 전)</span></label>
          {f.ownDays && <input className={inputCls} value={f.alertDays} onChange={(e) => set({ alertDays: e.target.value })} placeholder="90, 30, 7" aria-label="알림 날짜(일 전)" data-testid="agr-days" />}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.reviewTask} onChange={(e) => set({ reviewTask: e.target.checked })} data-testid="agr-review-task" />첫 알림 때 담당자에게 “계약 갱신 검토” 업무 만들기</label>
        </div>
        <Field label="메모" className="sm:col-span-2"><textarea className={cx(inputCls, 'min-h-[72px]')} value={f.memo} onChange={(e) => set({ memo: e.target.value })} maxLength={2000} placeholder="조건·특이 사항" data-testid="agr-memo" /></Field>
        <div className="sm:col-span-2 flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>취소</Button><Button type="submit" disabled={busy || !f.title.trim()} data-testid="agr-save">{busy && <Loader2 className="animate-spin" />}{edit ? '저장' : '등록'}</Button></div>
      </form>
    </Modal>
  );
}

function DetailModal({ id, canEdit, onClose, onChanged, onEdit }: { id: string; canEdit: boolean; onClose: () => void; onChanged: () => void; onEdit: (a: Agr) => void }) {
  const d = useApi<Detail>(`/api/agreements/${id}`, [id]);
  const [renew, setRenew] = useState(false); const [end, setEnd] = useState(false);
  const [up, setUp] = useState<{ name: string; pct: number } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const a = d.data?.agreement;
  const changed = () => { d.reload(); onChanged(); };
  async function upload(file: File | undefined) {
    if (!file) return;
    setUp({ name: file.name, pct: 0 });
    try {
      const r = await api<{ id: string; upload: any }>(`/api/agreements/${id}/files`, { body: { fileName: file.name, mimeType: file.type || undefined, size: file.size } });
      const done = await putFile(r.upload, file, (pct) => setUp({ name: file.name, pct }));
      await api(`/api/agreements/files/${r.id}`, { body: { uploadId: done.uploadId } });
      toast.ok('계약서 파일을 올렸습니다'); changed();
    } catch (e: any) { toast.error(e.message || '파일을 올리지 못했습니다'); } finally { setUp(null); if (fileRef.current) fileRef.current.value = ''; }
  }
  async function openFile(fid: string, inline: boolean) {
    try { const r = await api<{ url: string }>(`/api/agreements/files/${fid}${inline ? '?inline=1' : ''}`); window.open(r.url, '_blank', 'noopener'); } catch (e: any) { toast.error(e.message); }
  }
  async function removeFile(fid: string, name: string) {
    if (!confirm(`"${name}" 파일을 지울까요?`)) return;
    try { await api(`/api/agreements/files/${fid}`, { method: 'DELETE' }); changed(); } catch (e: any) { toast.error(e.message); }
  }
  const row = (k: string, v: React.ReactNode) => v ? <div className="flex gap-3 py-1.5 text-sm"><dt className="w-24 shrink-0 text-ink-2">{k}</dt><dd className="min-w-0 flex-1 break-words text-ink">{v}</dd></div> : null;
  return (
    <Modal open onClose={onClose} title={a?.title ?? '계약'} wide>
      {d.error ? <ErrorBox error={d.error} retry={d.reload} /> : !a ? <Skeleton rows={4} /> : (
        <div className="space-y-4" data-testid="agr-detail">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cx('rounded-full px-2.5 py-1 text-xs font-semibold', TONE[a.state])} data-testid="agr-detail-state">{a.stateLabel} · {leftText(a)}</span>
            {a.autoRenew && <span className="rounded bg-sky-50 px-1.5 py-0.5 text-xs font-medium text-sky-700">자동 연장{a.noticeDays ? ` · 만료 ${a.noticeDays}일 전까지 해지 통보` : ''}</span>}
            {a.termNo > 1 && <span className="text-xs text-ink-3">{a.termNo}번째 기간</span>}
            {canEdit && <span className="ml-auto flex flex-wrap gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => onEdit(a)} data-testid="agr-edit">고치기</Button>
              {a.status === 'active' && a.endDate && <Button size="sm" onClick={() => setRenew(true)} data-testid="agr-renew"><RefreshCw />갱신 등록</Button>}
              {a.status === 'active' && <Button size="sm" variant="secondary" onClick={() => setEnd(true)} data-testid="agr-end-open">종료</Button>}
              <Button size="sm" variant="ghost" data-testid="agr-archive" onClick={async () => { // D-05(대표 11/23): 보관 = 목록·알림에서 숨김(보관함에서 되살림)
                if (!(await askConfirm(`'${a.title}' 계약을 보관함으로 옮길까요?\n\n목록·만료 알림·홈 카드에서 빠지고, [보관함]에서 언제든 되살릴 수 있습니다.`, { title: '계약 보관', ok: '보관' }))) return;
                try { await api(`/api/agreements/${a.id}`, { method: 'DELETE' }); toast.ok('보관함으로 옮겼습니다'); onChanged(); onClose(); } catch (e: any) { toast.error(e.message); }
              }}><Archive />보관</Button>
            </span>}
          </div>
          <dl className="divide-y divide-line rounded-card border border-line px-3">
            {row('종류', <span data-testid="agr-detail-kind">{a.kindLabel}{(a.hrOnly || a.kind === 'employment') && ' · 인사 권한자만 봄'}{a.contractId && <> · <Link href="/contracts" className="text-brand-700 underline">전자계약으로 서명받은 계약</Link></>}</span>)}
            {row('상대방', a.counterparty)}
            {row('기간', a.startDate || a.endDate ? `${a.startDate ? fmtDate(a.startDate) : '시작일 없음'} ~ ${a.endDate ? fmtDate(a.endDate) : '기한 없음'}` : '기한 없음')}
            {row('금액', a.amount !== null ? won(a.amount) : null)}
            {row('담당자', a.ownerName)}
            {row('소속', a.orgUnitName)}
            {row('꼬리표', a.tags.length ? a.tags.join(', ') : null)}
            {row('알림', <span data-testid="agr-detail-notify">{a.endDate ? `${a.basisKind === 'notice' ? '해지 통보 마감일' : '만료일'} 기준 ${a.alertDays ? `${daysText(a.alertDays)}일 전(이 계약만)` : '회사 기본 날짜'} · ` : ''}받는 사람: {d.data!.notifyUsers.map((u) => u.name).join(', ') || '없음'}</span>)}
            {row('메모', a.memo ? <span className="whitespace-pre-wrap">{a.memo}</span> : null)}
            {a.status === 'ended' && row('종료 까닭', a.endedReason)}
          </dl>
          <DropZone onFile={(f) => void upload(f)} disabled={!canEdit || !!up} label="여기에 놓으면 계약서 파일로 올립니다" testid="agr-file-drop">
          <section>
            <div className="mb-1.5 flex items-center gap-2"><h3 className="text-sm font-semibold">계약서 파일</h3><span className="text-xs text-ink-3">계약 관리 권한이 있는 사람만 열 수 있고, 연 기록이 남습니다</span>
              {canEdit && <Button size="sm" variant="secondary" className="ml-auto" disabled={!!up} onClick={() => fileRef.current?.click()} data-testid="agr-file-add">{up ? <Loader2 className="animate-spin" /> : <Paperclip />}{up ? `${up.pct}%` : '파일 올리기'}</Button>}</div>
            <input ref={fileRef} type="file" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} data-testid="agr-file-input" />
            {d.data!.files.length ? <ul className="divide-y divide-line rounded-card border border-line" data-testid="agr-files">{d.data!.files.map((f) => (
              <li key={f.id} className="flex items-center gap-2 px-3 py-2 text-sm"><FileText className="size-4 shrink-0 text-ink-3" />
                <button type="button" className="min-w-0 flex-1 truncate text-left font-medium text-brand-700 hover:underline" onClick={() => void openFile(f.id, true)} data-testid="agr-file-open">{f.file_name}</button>
                <span className="hidden shrink-0 text-xs text-ink-3 sm:inline">{size(f.size_bytes)}{a.termNo > 1 ? ` · ${f.term_no}번째 기간` : ''}</span>
                <button type="button" className="shrink-0 rounded p-1 text-ink-3 hover:bg-slate-100" onClick={() => void openFile(f.id, false)} aria-label={`${f.file_name} 내려받기`}><Download className="size-4" /></button>
                {canEdit && <button type="button" className="shrink-0 rounded p-1 text-ink-3 hover:bg-slate-100" onClick={() => void removeFile(f.id, f.file_name)} aria-label={`${f.file_name} 지우기`} data-testid="agr-file-remove"><Trash2 className="size-4" /></button>}
              </li>))}</ul> : <p className="rounded-card border border-dashed border-line px-3 py-4 text-center text-xs text-ink-3">올린 파일이 없습니다{canEdit ? ' — 파일을 여기로 끌어다 놓거나 [파일 올리기]' : ''}</p>}
          </section>
          </DropZone>
          {d.data!.terms.length > 0 && <section data-testid="agr-terms">
            <h3 className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold"><History className="size-4" />지난 기간</h3>
            <ul className="divide-y divide-line rounded-card border border-line text-sm">{d.data!.terms.map((t) => (
              <li key={t.term_no} className="px-3 py-2"><span className="font-medium">{t.term_no}번째</span> · {t.start_date ? fmtDate(t.start_date) : '시작일 없음'} ~ {t.end_date ? fmtDate(t.end_date) : '—'}{t.amount ? ` · ${won(Number(t.amount))}` : ''}
                {(t.memo || t.by_name) && <span className="block text-xs text-ink-2">{[t.memo, t.by_name ? `${t.by_name} 갱신 등록` : null].filter(Boolean).join(' · ')}</span>}</li>))}</ul>
          </section>}
          {renew && <RenewModal a={a} onClose={() => setRenew(false)} onDone={() => { setRenew(false); changed(); }} />}
          {end && <EndModal a={a} onClose={() => setEnd(false)} onDone={() => { setEnd(false); changed(); }} />}
        </div>
      )}
    </Modal>
  );
}

function RenewModal({ a, onClose, onDone }: { a: Agr; onClose: () => void; onDone: () => void }) {
  const [endDate, setEndDate] = useState(''); const [amount, setAmount] = useState(a.amount !== null ? String(a.amount) : ''); const [memo, setMemo] = useState(''); const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { const n = amount.replace(/[^0-9]/g, ''); await api(`/api/agreements/${a.id}/renew`, { body: { endDate, amount: n === '' ? null : Number(n), memo: memo.trim() || undefined } }); toast.ok('갱신을 등록했습니다 — 새 만료일 기준으로 다시 알려 드립니다'); onDone(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="갱신 등록">
      <form className="space-y-3" onSubmit={save} data-testid="agr-renew-form">
        <p className="text-sm text-ink-2">지금 기간({a.endDate ? `~ ${fmtDate(a.endDate)}` : '기한 없음'})은 “지난 기간”으로 남고, 새 만료일로 이어 갑니다.</p>
        <Field label="새 만료일"><input type="date" className={inputCls} value={endDate} min={a.endDate ?? undefined} onChange={(e) => setEndDate(e.target.value)} required data-testid="agr-renew-end" /></Field>
        <Field label="금액(원)" hint="바뀌었으면 고쳐 적습니다"><input inputMode="numeric" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="agr-renew-amount" /></Field>
        <Field label="메모" hint="바뀐 조건(선택)"><input className={inputCls} value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={500} data-testid="agr-renew-memo" /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>취소</Button><Button type="submit" disabled={busy || !endDate} data-testid="agr-renew-save">갱신 등록</Button></div>
      </form>
    </Modal>
  );
}
function EndModal({ a, onClose, onDone }: { a: Agr; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await api(`/api/agreements/${a.id}/end`, { body: { reason } }); toast.ok('종료로 옮겼습니다 — 알림이 멈춥니다'); onDone(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="계약 종료">
      <form className="space-y-3" onSubmit={save} data-testid="agr-end-form">
        <p className="text-sm text-ink-2">“{a.title}”을 종료로 옮깁니다. 기록과 파일은 그대로 남고 알림만 멈춥니다.</p>
        <Field label="종료 까닭"><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required placeholder="예: 기간 만료 · 업체 변경" data-testid="agr-end-reason" /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>취소</Button><Button type="submit" variant="danger" disabled={busy || !reason.trim()} data-testid="agr-end-save">종료</Button></div>
      </form>
    </Modal>
  );
}
function SettingsModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const s = useApi<{ alertDays: number[]; defaults: number[] }>('/api/agreements/settings');
  const [v, setV] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const val = v ?? (s.data ? daysText(s.data.alertDays).replace(/·/g, ', ') : '');
  async function save(e: React.FormEvent) {
    e.preventDefault(); const days = parseDays(val);
    if (!days.length) { toast.error('숫자로 적어 주세요(예: 90, 60, 30, 7)'); return; }
    setBusy(true);
    try { await api('/api/agreements/settings', { method: 'PUT', body: { alertDays: days } }); toast.ok('회사 기본 알림 날짜를 바꿨습니다'); onSaved(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="알림 날짜">
      <form className="space-y-3" onSubmit={save} data-testid="agr-settings-form">
        <p className="text-sm text-ink-2">만료(자동 연장 계약은 해지 통보 마감일) 며칠 전에 알릴지 정합니다. 계약마다 따로 정한 것은 그 값을 따릅니다. 늦게 등록한 계약은 지난 단계를 몰아 보내지 않고 가장 가까운 단계 하나만 보냅니다.</p>
        <Field label="회사 기본(일 전)" hint={`쉼표로 나눠 최대 6개 · 처음 값 ${daysText(s.data?.defaults ?? [90, 60, 30, 7])}`}><input className={inputCls} value={val} onChange={(e) => setV(e.target.value)} placeholder="90, 60, 30, 7" data-testid="agr-settings-days" /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>취소</Button><Button type="submit" disabled={busy} data-testid="agr-settings-save">저장</Button></div>
      </form>
    </Modal>
  );
}

/** 대표 12/17 "계약 종류 칸을 사용자가 만들고 이름을 바꾸며 정리": 이름 고치기 · 순서 위아래 · 지우기(그 종류 계약은 '기타'로) · 새 종류 */
function KindsModal({ kinds, canEmployment, onClose, onSaved }: { kinds: KindDef[]; canEmployment: boolean; onClose: () => void; onSaved: () => void }) {
  // 인사 권한이 없으면 근로 종류는 목록에 오지 않음 → 저장 때 서버 목록의 근로를 그대로 붙여 보냄(지워지지 않게)
  const [rows, setRows] = useState(() => kinds.filter((k) => !k.hidden).map((k) => ({ key: k.key as string | null, label: k.label, locked: k.locked, n: k.n, id: k.key })));
  const [busy, setBusy] = useState(false);
  const removed = kinds.filter((k) => !k.hidden && !rows.some((r) => r.key === k.key));
  const move = (i: number, d: number) => setRows((r) => { const x = [...r]; const j = i + d; if (j < 0 || j >= x.length) return r; [x[i], x[j]] = [x[j], x[i]]; return x; });
  async function save() {
    const list = rows.map((r) => ({ key: r.key, label: r.label.trim() }));
    if (list.some((r) => !r.label)) { toast.error('종류 이름을 적어 주세요'); return; }
    const moving = removed.reduce((n, k) => n + k.n, 0);
    if (moving && !(await askConfirm(`지운 종류의 계약 ${moving}건은 '기타'로 옮깁니다. 저장할까요?`))) return;
    setBusy(true);
    try {
      const body = { kinds: canEmployment ? list : [...list, ...(await api<{ kinds: { key: string; label: string }[] }>('/api/agreements/kinds')).kinds.filter((k) => k.key === 'employment').map((k) => ({ key: k.key, label: k.label }))] };
      const r = await api<{ moved: number }>('/api/agreements/kinds', { method: 'PUT', body });
      toast.ok(r.moved ? `종류를 정리했습니다 — ${r.moved}건을 '기타'로 옮겼습니다` : '종류를 정리했습니다'); onSaved();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="계약 종류 정리">
      <p className="mb-2 text-xs text-ink-2">이름을 바꾸거나 순서를 옮기고, 필요 없는 종류는 지웁니다. 지운 종류의 계약은 &lsquo;기타&rsquo;로 옮겨집니다.{canEmployment && " '근로'는 인사 권한자만 보는 종류라 지울 수 없습니다."}</p>
      <ul className="space-y-1.5" data-testid="agr-kinds-list">
        {rows.map((r, i) => (
          <li key={r.id} className="flex items-center gap-1.5" data-testid="agr-kind-row" data-key={r.key ?? ''}>
            <input className={cx(inputCls, 'h-9 flex-1')} value={r.label} maxLength={20} onChange={(e) => setRows((x) => x.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} aria-label="종류 이름" data-testid="agr-kind-name" />
            <span className="w-10 shrink-0 text-right text-xs tabular-nums text-ink-3">{r.n}건</span>
            <button type="button" className="hit rounded p-1.5 text-ink-2 hover:bg-slate-100 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="위로"><ArrowUp className="size-4" /></button>
            <button type="button" className="hit rounded p-1.5 text-ink-2 hover:bg-slate-100 disabled:opacity-30" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="아래로"><ArrowDown className="size-4" /></button>
            <button type="button" className="hit rounded p-1.5 text-ink-2 hover:bg-red-50 hover:text-red-600 disabled:opacity-30" disabled={r.locked} title={r.locked ? '지울 수 없는 종류입니다' : '지우기'}
              onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label="지우기" data-testid="agr-kind-del"><Trash2 className="size-4" /></button>
          </li>
        ))}
      </ul>
      <Button variant="secondary" size="sm" className="mt-2" disabled={rows.length >= 30} onClick={() => setRows((x) => [...x, { key: null, label: '', locked: false, n: 0, id: `new-${Date.now()}` }])} data-testid="agr-kind-add"><Plus />종류 추가</Button>
      {removed.some((k) => k.n) && <p className="mt-2 text-xs text-amber-800">{removed.filter((k) => k.n).map((k) => `${k.label} ${k.n}건`).join(', ')} → &lsquo;기타&rsquo;로 옮겨집니다</p>}
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>닫기</Button><Button onClick={save} disabled={busy} data-testid="agr-kinds-save">{busy ? <Loader2 className="animate-spin" /> : null}저장</Button></div>
    </Modal>
  );
}
