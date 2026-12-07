'use client';
/**
 * #189 대표 12/04 확정 — 주요 자료 보관함 화면(자료실 조직 폴더 아래 '보관함' 묶음).
 *  · 보관함 = 이름 + 볼 사람 목록 + 관리자(만든 사람). 초대받은 사람만 내용을 봄(대표·관리자도 초대돼야 봄).
 *  · 대표·관리자에게는 '내용을 볼 수 없는 보관함' 줄(이름·관리자·사람 수)과 열람 기록(파일 이름 없이)만.
 *  · 목록에는 사진 미리보기를 그리지 않는다 — 열 때마다 열람 기록이 남으므로, 사람이 눌러서 열 때만 불러옴.
 */
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, EyeOff, FileSpreadsheet, FileText, FolderInput, History, Image as ImageIcon, Loader2, Lock, Pencil, Plus, Search, Trash2, Upload, UserPlus, Users, X } from 'lucide-react';
import { api, useApi } from './client';
import { useSession } from './session';
import { DropZone, PICK_MAX, UploadProgress, putFile } from './upload';
import { Button, ErrorBox, Field, Modal, Skeleton, askConfirm, cx, fmtDateTime, inputCls, toast } from './ui';
import { fmtModified, kindLabel } from '@/lib/libraryKinds';

export type VaultItem = { id: string; name: string; manager: boolean; manager_name: string; people: number; files: number; allow_download: boolean };
export type LockedVault = { id: string; name: string; manager_name: string; people: number; manager_gone: boolean; can_takeover: boolean };
export type VaultList = { vaults: VaultItem[]; locked: LockedVault[]; canCreate: boolean };
type VFile = { id: string; title: string; file_name: string; mime_type: string; size_bytes: number; created_at: string; updated_at: string; created_by_name: string | null; has_text: boolean };
type VMember = { id: string; name: string; title: string | null; status: string; manager: boolean };
type VDetail = { vault: { id: string; name: string; allow_download: boolean; manager: boolean; can_download: boolean }; files: VFile[]; members: VMember[] };
type LogRow = { id: string; action: string; label: string; at: string; user_name: string; file_title: string | null; target_name: string | null };

export const VAULT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`);
/** 창 안에 바로 띄울 수 있는 종류 — 서버(vault.ts INLINE_RE)와 같은 기준 */
const viewKind = (f: { mime_type: string }): 'image' | 'video' | 'pdf' | 'doc' =>
  /^image\/(png|jpe?g|gif|webp)$/.test(f.mime_type) ? 'image' : /^video\//.test(f.mime_type) ? 'video' : f.mime_type === 'application/pdf' ? 'pdf' : 'doc';
const fileUrl = (vaultId: string, fileId: string, inline = false) => `/api/library/vaults/${vaultId}/files/${fileId}/download${inline ? '?inline=1' : ''}`;

function KindIcon({ f }: { f: { mime_type: string; file_name: string } }) {
  return /sheet|excel|csv/.test(f.mime_type + f.file_name) ? <FileSpreadsheet className="size-5 text-green-600" /> : /^image\//.test(f.mime_type) ? <ImageIcon className="size-5 text-ink-3" /> : <FileText className="size-5 text-ink-3" />;
}

/** 자료실 화면이 쓰는 보관함 목록(업무 공간 자료실에서만 부름) */
export function useVaults(on: boolean) {
  const { data, reload } = useApi<VaultList>(on ? '/api/library/vaults' : null);
  return { list: data ?? { vaults: [], locked: [], canCreate: false }, loaded: !!data, reload };
}

/** PC 왼쪽 조직 폴더 나무 아래 '보관함' 묶음 — 내가 보는 보관함 + (대표·관리자) 내용을 볼 수 없는 보관함 줄 */
export function VaultNav({ list, cur, onOpen, onNew, onLocked }: { list: VaultList; cur: string | null; onOpen: (id: string) => void; onNew: () => void; onLocked: (v: LockedVault) => void }) {
  if (!list.canCreate && !list.vaults.length && !list.locked.length) return null;
  return (
    <div className="mt-1.5 border-t border-line pt-1.5" data-testid="vault-nav">
      <div className="flex items-center gap-1 px-2 pb-1">
        <p className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink-3">보관함</p>
        {list.canCreate && <button type="button" onClick={onNew} className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[11px] font-medium text-brand-700 hover:bg-slate-100" data-testid="vault-new"><Plus className="size-3 shrink-0" />새 보관함</button>}
      </div>
      <ul className="max-h-56 space-y-0.5 overflow-y-auto">
        {list.vaults.map((v) => { const on = cur === v.id; return (
          <li key={v.id}><button type="button" onClick={() => onOpen(v.id)} aria-current={on ? 'true' : undefined} data-vault={v.id} title={`${v.name} — 관리자 ${v.manager_name} · ${v.people}명이 봄`}
            className={cx('flex w-full items-center gap-1.5 rounded-input py-1.5 pl-2 pr-2 text-left text-sm', on ? 'bg-ink font-semibold text-white' : 'text-ink-2 hover:bg-slate-100')}>
            <Lock className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{v.name}</span><span className={cx('shrink-0 text-[11px] tabular-nums', on ? 'text-white/80' : 'text-ink-3')}>{v.files}</span></button></li>); })}
        {!list.vaults.length && list.canCreate && <li className="px-2 py-1 text-xs text-ink-3" data-testid="vault-nav-empty">초대받은 사람만 보는 자료를 따로 둡니다</li>}
      </ul>
      {list.locked.length > 0 && (
        <div className="mt-1.5 border-t border-line pt-1.5" data-testid="vault-locked">
          <p className="px-2 pb-1 text-[11px] font-semibold text-ink-3">내용을 볼 수 없는 보관함</p>
          <ul className="max-h-40 space-y-0.5 overflow-y-auto">
            {list.locked.map((v) => (
              <li key={v.id}><button type="button" onClick={() => onLocked(v)} data-vault-locked={v.id} className="flex w-full items-start gap-1.5 rounded-input px-2 py-1.5 text-left hover:bg-slate-100">
                <EyeOff className="mt-0.5 size-4 shrink-0 text-ink-3" />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm text-ink-2">{v.name}</span><span className="block truncate text-[11px] text-ink-3">관리자 {v.manager_name} · {v.people}명</span></span></button></li>))}
          </ul>
        </div>)}
    </div>
  );
}

export function NewVaultModal({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [name, setName] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!name.trim() || busy) return; setBusy(true);
    try { const r = await api<{ id: string }>('/api/library/vaults', { body: { name: name.trim() } }); toast.ok('보관함을 만들었습니다 — 지금은 나만 봅니다'); onMade(r.id); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="새 보관함">
      <form onSubmit={submit} className="space-y-3" data-testid="vault-new-form">
        <Field label="보관함 이름" hint="만든 사람이 관리자가 됩니다. 처음에는 나만 보고, [사람 관리]에서 볼 사람을 한 명씩 넣습니다.">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus required aria-label="보관함 이름" data-testid="vault-new-name" /></Field>
        <p className="rounded-input bg-slate-50 px-3 py-2 text-xs leading-relaxed text-ink-2">대표·관리자도 초대되어야 내용을 봅니다. 자료실 검색·AI 비서·업무와 메일의 첨부 고르기에는 나오지 않습니다. 대표·관리자에게는 보관함 이름·관리자·사람 수만 보입니다.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>취소</Button><Button type="submit" disabled={busy || !name.trim()} data-testid="vault-new-save">{busy && <Loader2 className="animate-spin" />}만들기</Button></div>
      </form>
    </Modal>
  );
}

function LogList({ vaultId }: { vaultId: string }) {
  const { data, error } = useApi<{ inside: boolean; rows: LogRow[] }>(`/api/library/vaults/${vaultId}/log`);
  if (error) return <p className="text-xs text-red-700">{error.message}</p>;
  if (!data) return <Skeleton rows={3} />;
  return (
    <div data-testid="vault-log">
      {!data.inside && <p className="mb-1 text-xs text-ink-3">볼 사람이 아니어서 파일 이름은 보이지 않습니다 — 누가·언제·무엇을 했는지만 보입니다.</p>}
      <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-input border border-line text-sm">
        {data.rows.map((l) => (
          <li key={l.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-2.5 py-1.5" data-log={l.action}>
            <span className="shrink-0 font-medium text-ink">{l.label}</span>
            <span className="min-w-0 flex-1 basis-24 truncate text-ink-2">{l.file_title ?? l.target_name ?? ''}</span>
            <span className="shrink-0 text-xs text-ink-3">{l.user_name} · {fmtDateTime(l.at)}</span>
          </li>))}
        {!data.rows.length && <li className="px-2.5 py-3 text-ink-3">기록이 없습니다</li>}
      </ul>
    </div>
  );
}

/** 대표·관리자: 내용을 볼 수 없는 보관함 — 이름·관리자·사람 수·열람 기록만(파일 이름 없음) */
export function LockedVaultModal({ v, onClose, onTaken }: { v: LockedVault; onClose: () => void; onTaken: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function take() {
    if (!(await askConfirm(`"${v.name}" 보관함의 관리자를 넘겨받을까요?\n관리자였던 ${v.manager_name} 님이 회사를 떠나 관리할 사람이 없는 보관함입니다. 넘겨받은 기록이 남습니다.`, { title: '관리자 넘겨받기', ok: '넘겨받기' }))) return;
    setBusy(true);
    try { await api(`/api/library/vaults/${v.id}/takeover`, { body: {} }); toast.ok('보관함 관리자를 넘겨받았습니다'); onTaken(v.id); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="내용을 볼 수 없는 보관함">
      <div className="space-y-3" data-testid="vault-locked-info">
        <dl className="grid grid-cols-[5rem_1fr] gap-x-2 gap-y-1.5 text-sm">
          <dt className="text-ink-3">이름</dt><dd className="min-w-0 break-words font-medium text-ink">{v.name}</dd>
          <dt className="text-ink-3">관리자</dt><dd className="min-w-0 text-ink">{v.manager_name}{v.manager_gone && <span className="ml-1.5 rounded bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800">회사를 떠남</span>}</dd>
          <dt className="text-ink-3">볼 사람</dt><dd className="text-ink">{v.people}명</dd>
        </dl>
        <p className="rounded-input bg-slate-50 px-3 py-2 text-xs leading-relaxed text-ink-2">이 보관함은 초대받은 사람만 내용을 봅니다. 대표·관리자도 관리자({v.manager_name})가 초대해야 파일을 볼 수 있습니다.</p>
        <div><p className="mb-1 text-xs font-medium text-ink-2">열람 기록</p><LogList vaultId={v.id} /></div>
        <div className="flex flex-wrap justify-end gap-2">
          {v.can_takeover && <Button variant="secondary" onClick={take} disabled={busy} data-testid="vault-takeover">{busy && <Loader2 className="animate-spin" />}관리자 넘겨받기</Button>}
          <Button variant="secondary" onClick={onClose}>닫기</Button>
        </div>
      </div>
    </Modal>
  );
}

/** 관리자 [사람 관리]: 볼 사람 한 명씩 넣고 빼기 · 내려받기 허용 · 이름 · 열람 기록 · 보관함 삭제 */
function PeopleModal({ d, onClose, onChanged, onDeleted }: { d: VDetail; onClose: () => void; onChanged: () => void; onDeleted: () => void }) {
  const { dir } = useSession();
  const v = d.vault;
  const [pick, setPick] = useState(''); const [busy, setBusy] = useState(''); const [name, setName] = useState(v.name); const [showLog, setShowLog] = useState(false);
  const inIds = new Set(d.members.map((m) => m.id));
  const cands = dir.users.filter((x) => !inIds.has(x.id));
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => { setBusy(key); try { await fn(); toast.ok(ok); onChanged(); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); } };
  const add = () => { if (!pick) return; const who = dir.users.find((x) => x.id === pick)?.name ?? '선택한 사람'; void run('add', async () => { await api(`/api/library/vaults/${v.id}/members`, { body: { userId: pick } }); setPick(''); }, `${who} 님을 볼 사람에 넣었습니다`); };
  const remove = (m: VMember) => run(`rm:${m.id}`, () => api(`/api/library/vaults/${v.id}/members/${m.id}`, { method: 'DELETE' }), `${m.name} 님을 뺐습니다 — 이제 이 보관함을 볼 수 없습니다`);
  const setDl = (allow: boolean) => run('dl', () => api(`/api/library/vaults/${v.id}`, { method: 'PATCH', body: { allowDownload: allow } }), allow ? '내려받기를 허용했습니다' : '내려받기를 막았습니다 — 관리자가 아닌 사람은 미리보기만 됩니다');
  const rename = (e: React.FormEvent) => { e.preventDefault(); if (!name.trim() || name.trim() === v.name) return; void run('name', () => api(`/api/library/vaults/${v.id}`, { method: 'PATCH', body: { name: name.trim() } }), '이름을 바꿨습니다'); };
  async function del() {
    if (!(await askConfirm(`"${v.name}" 보관함을 지울까요?\n안에 있는 파일 ${d.files.length}개도 함께 사라지고, 볼 사람 모두 더는 볼 수 없습니다.`, { title: '보관함 삭제', ok: '지우기', danger: true }))) return;
    setBusy('del');
    try { await api(`/api/library/vaults/${v.id}`, { method: 'DELETE' }); toast.ok('보관함을 지웠습니다'); onDeleted(); } catch (e: any) { toast.error(e.message); setBusy(''); }
  }
  return (
    <Modal open onClose={onClose} title={`사람 관리 — ${v.name}`}>
      <div className="space-y-4" data-testid="vault-people">
        <section className="space-y-1.5">
          <p className="text-xs font-medium text-ink-2">볼 사람 {d.members.length}명</p>
          <ul className="divide-y divide-line rounded-input border border-line" data-testid="vault-members">
            {d.members.map((m) => (
              <li key={m.id} className="flex items-center gap-2 px-2.5 py-1.5 text-sm" data-member={m.id}>
                <span className="min-w-0 flex-1 truncate">{m.name}{m.title ? <span className="text-ink-3"> · {m.title}</span> : null}</span>
                {m.status !== 'active' && <span className="shrink-0 rounded bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800">회사를 떠남</span>}
                {m.manager ? <span className="shrink-0 rounded bg-slate-100 px-1.5 text-[11px] font-semibold text-ink-2">관리자</span>
                  : <button type="button" onClick={() => remove(m)} disabled={!!busy} className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50" data-testid="vault-member-remove">빼기</button>}
              </li>))}
          </ul>
          <div className="flex items-center gap-2">
            <select className={cx(inputCls, 'h-9 min-w-0 flex-1')} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="넣을 사람" data-testid="vault-member-pick">
              <option value="">넣을 사람 고르기</option>
              {cands.map((x) => <option key={x.id} value={x.id}>{x.name}{x.title ? ` · ${x.title}` : ''}</option>)}
            </select>
            <Button size="sm" onClick={add} disabled={!pick || !!busy} className="shrink-0" data-testid="vault-member-add"><UserPlus />넣기</Button>
          </div>
          <p className="text-xs text-ink-3">역할·부서와 관계없이 한 명씩 넣습니다. 넣지 않은 사람은 대표·관리자도 내용을 볼 수 없습니다.</p>
        </section>
        <section className="flex items-center gap-3 rounded-input border border-line px-3 py-2">
          <div className="min-w-0 flex-1"><p className="text-sm font-medium text-ink">내려받기 허용</p><p className="text-xs text-ink-3">끄면 관리자가 아닌 사람은 미리보기만 할 수 있습니다(서버에서 내려받기를 막습니다).</p></div>
          <button type="button" role="switch" aria-checked={v.allow_download} aria-label={`내려받기 허용 ${v.allow_download ? '끄기' : '켜기'}`} disabled={!!busy} onClick={() => setDl(!v.allow_download)} data-testid="vault-download-toggle"
            className={cx('relative h-6 w-11 shrink-0 rounded-full transition-colors', v.allow_download ? 'bg-brand-600' : 'bg-slate-300')}>
            <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition-all', v.allow_download ? 'left-[22px]' : 'left-0.5')} /></button>
        </section>
        <form onSubmit={rename} className="flex items-end gap-2">
          <Field label="보관함 이름" className="min-w-0 flex-1"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required aria-label="보관함 이름" data-testid="vault-rename-input" /></Field>
          <Button type="submit" variant="secondary" disabled={!!busy || !name.trim() || name.trim() === v.name} className="shrink-0" data-testid="vault-rename-save">바꾸기</Button>
        </form>
        <section className="space-y-1.5">
          <button type="button" onClick={() => setShowLog(!showLog)} aria-expanded={showLog} className="inline-flex items-center gap-1 text-xs font-medium text-ink-2 hover:underline" data-testid="vault-log-open"><History className="size-3.5 shrink-0" />열람 기록 {showLog ? '접기' : '보기'}</button>
          {showLog && <LogList vaultId={v.id} />}
        </section>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <Button variant="ghost" onClick={del} disabled={!!busy} className="text-red-700" data-testid="vault-delete"><Trash2 />보관함 삭제</Button>
          <Button variant="secondary" onClick={onClose}>닫기</Button>
        </div>
      </div>
    </Modal>
  );
}

/** 파일 열기 창: 사진·영상·PDF 는 창 안에, 그 밖의 문서는 본문 앞부분(올릴 때 뽑아 둔 글자). 내려받기를 막은 보관함은 미리보기만 */
function FileViewer({ vaultId, f, canDownload, manager, onClose, onChanged }: { vaultId: string; f: VFile; canDownload: boolean; manager: boolean; onClose: () => void; onChanged: () => void }) {
  const kind = viewKind(f);
  const [text, setText] = useState<{ text: string | null; more: boolean; text_error: string | null } | null>(null); const [err, setErr] = useState('');
  const [title, setTitle] = useState<string | null>(null); const [busy, setBusy] = useState('');
  const android = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
  useEffect(() => { if (kind !== 'doc') return; let on = true; api<any>(`/api/library/vaults/${vaultId}/files/${f.id}/preview`).then((d) => { if (on) setText(d); }).catch((e) => { if (on) setErr(e.message); }); return () => { on = false; }; }, [vaultId, f.id, kind]);
  const url = fileUrl(vaultId, f.id, true);
  const run = async (key: string, fn: () => Promise<unknown>, ok: string, close = true) => { setBusy(key); try { await fn(); toast.ok(ok); onChanged(); if (close) onClose(); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); } };
  const rename = (e: React.FormEvent) => { e.preventDefault(); const t = (title ?? '').trim(); if (!t || t === f.title) { setTitle(null); return; } void run('name', () => api(`/api/library/vaults/${vaultId}/files/${f.id}`, { method: 'PATCH', body: { title: t } }), '이름을 바꿨습니다'); };
  async function out() {
    if (!(await askConfirm(`"${f.title}"을(를) 보관함에서 꺼내 자료실 '내 파일'로 옮길까요?\n옮긴 뒤에는 나만 보는 자료가 되고, 이 보관함의 볼 사람들은 더는 볼 수 없습니다.`, { title: '자료실로 꺼내기', ok: '꺼내기' }))) return;
    void run('out', () => api(`/api/library/vaults/${vaultId}/files/${f.id}/move-out`, { body: {} }), "자료실 '내 파일'로 꺼냈습니다");
  }
  async function del() {
    if (!(await askConfirm(`"${f.title}"을(를) 보관함에서 지울까요?`, { title: '파일 지우기', ok: '지우기', danger: true }))) return;
    void run('del', () => api(`/api/library/vaults/${vaultId}/files/${f.id}`, { method: 'DELETE' }), '지웠습니다');
  }
  return (
    <Modal open onClose={onClose} title={f.title} wide>
      <div className="space-y-2" data-testid="vault-viewer" data-kind={kind}>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="secondary" onClick={onClose} data-testid="vault-viewer-back"><ArrowLeft />목록</Button>
          {canDownload ? <a href={fileUrl(vaultId, f.id)} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-input border border-line bg-white px-2.5 text-sm text-ink-2 hover:bg-slate-50" data-testid="vault-viewer-download"><Download className="size-4 shrink-0" />내려받기</a>
            : <span className="inline-flex h-8 max-w-full items-center gap-1 rounded-input bg-amber-50 px-2.5 text-xs font-medium text-amber-900" data-testid="vault-preview-only"><Lock className="size-3.5 shrink-0" /><span className="min-w-0 truncate">미리보기만 — 내려받기를 막아 둔 보관함</span></span>}
          <span className="ml-auto min-w-0 truncate text-xs text-ink-3">{kindLabel(f)} · {fmtSize(Number(f.size_bytes))} · {f.created_by_name ?? ''}</span>
        </div>
        {kind === 'image' && <img src={url} alt={f.title} className="max-h-[70vh] w-full rounded-input bg-slate-50 object-contain" data-testid="vault-viewer-media" />}
        {kind === 'video' && <video src={url} controls playsInline preload="metadata" controlsList={canDownload ? undefined : 'nodownload'} className="max-h-[70vh] w-full rounded-input bg-black" data-testid="vault-viewer-media" />}
        {kind === 'pdf' && (android
          ? <p className="rounded-input bg-slate-50 px-3 py-6 text-center text-xs text-ink-3">안드로이드 앱에서는 PDF 를 창 안에 그릴 수 없습니다{canDownload ? ' — [내려받기]로 보세요' : ''}</p>
          : <iframe src={`${url}#toolbar=0&navpanes=0`} title={f.title} className="h-[70vh] w-full rounded-input border border-line bg-slate-50" data-testid="vault-viewer-media" />)}
        {kind === 'doc' && (
          <div className="rounded-input border border-line bg-slate-50 p-3" data-testid="vault-viewer-text">
            {err ? <p className="text-xs text-red-700">{err}</p> : !text ? <Skeleton rows={3} />
              : text.text ? <><p className="mb-1 text-[11px] font-medium text-ink-3">본문 앞부분</p><p className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{text.text}{text.more ? ' …' : ''}</p></>
              : <p className="text-xs text-ink-2">{text.text_error ?? '본문을 보여 줄 수 없는 파일입니다'}{canDownload ? ' — 내려받아 확인해 주세요' : ''}</p>}
          </div>)}
        {manager && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2" data-testid="vault-viewer-manage">
            {title === null
              ? <Button size="sm" variant="ghost" onClick={() => setTitle(f.title)} disabled={!!busy} data-testid="vault-file-rename"><Pencil />이름 바꾸기</Button>
              : <form onSubmit={rename} className="flex min-w-0 flex-1 basis-56 items-center gap-1.5"><input className={cx(inputCls, 'h-8 min-w-0 flex-1')} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus aria-label="파일 이름" data-testid="vault-file-rename-input" />
                  <Button size="sm" type="submit" disabled={!!busy} className="shrink-0">저장</Button><button type="button" onClick={() => setTitle(null)} className="inline-flex size-8 shrink-0 items-center justify-center rounded-input text-ink-3 hover:bg-slate-100" aria-label="이름 바꾸기 취소"><X className="size-4" /></button></form>}
            <Button size="sm" variant="ghost" onClick={out} disabled={!!busy} data-testid="vault-file-out">{busy === 'out' ? <Loader2 className="animate-spin" /> : <FolderInput />}자료실로 꺼내기</Button>
            <Button size="sm" variant="ghost" onClick={del} disabled={!!busy} className="text-red-700" data-testid="vault-file-delete"><Trash2 />지우기</Button>
          </div>)}
      </div>
    </Modal>
  );
}

/** 자료실에 있던 내 파일을 보관함으로 옮겨 넣기(관리자) — 내가 직접 올린 파일만. 옮기면 자료실에서는 사라짐 */
function MoveInModal({ vaultId, vaultName, onClose, onMoved }: { vaultId: string; vaultName: string; onClose: () => void; onMoved: () => void }) {
  const { user } = useSession();
  const [q, setQ] = useState(''); const [query, setQuery] = useState(''); const [busy, setBusy] = useState('');
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  // 찾는 말이 없으면 '내 파일', 있으면 볼 수 있는 조직 폴더 전체에서 — 그중 내가 올린 파일만 보여 줌(서버도 같은 규칙으로 막음)
  const { data, reload } = useApi<{ files: (VFile & { created_by: string; folder: string; scope?: string; team_name?: string | null })[] }>(
    `/api/library?${new URLSearchParams({ limit: '100', space: 'work', ...(query ? { q: query, roots: '1', all: '1' } : { scope: 'mine' }) })}`);
  const rows = (data?.files ?? []).filter((f) => f.created_by === user.id && f.mime_type !== 'application/x-workin-doc');
  async function move(f: VFile) {
    if (!(await askConfirm(`"${f.title}"을(를) 보관함 "${vaultName}"(으)로 옮길까요?\n자료실에서는 사라지고, 이 보관함의 볼 사람만 보게 됩니다.`, { title: '보관함으로 옮겨 넣기', ok: '옮기기' }))) return;
    setBusy(f.id);
    try { await api(`/api/library/vaults/${vaultId}/move-in`, { body: { fileId: f.id } }); toast.ok(`"${f.title}"을(를) 보관함으로 옮겼습니다`); reload(); onMoved(); } catch (e: any) { toast.error(e.message); } finally { setBusy(''); }
  }
  return (
    <Modal open onClose={onClose} title={`자료실에서 옮겨 넣기 — ${vaultName}`}>
      <div className="space-y-2" data-testid="vault-move-in">
        <label className="relative block">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <input className={cx(inputCls, 'h-9 pl-9')} placeholder="내가 올린 자료 찾기" value={q} onChange={(e) => setQ(e.target.value)} aria-label="옮길 자료 찾기" data-testid="vault-move-in-search" />
        </label>
        <p className="text-xs text-ink-3">{query ? '내가 올린 자료만 보입니다.' : "자료실 '내 파일'입니다. 다른 폴더에 올린 자료는 이름으로 찾으세요."} 업무 첨부·공지에 쓰인 자료와 50MB 넘는 자료는 옮길 수 없습니다.</p>
        {!data ? <Skeleton rows={3} /> : (
          <ul className="max-h-[50vh] divide-y divide-line overflow-y-auto rounded-input border border-line" data-testid="vault-move-in-list">
            {rows.map((f) => (
              <li key={f.id} className="flex items-center gap-2 px-2.5 py-1.5" data-move-file={f.id}>
                <div className="min-w-0 flex-1"><p className="truncate text-sm text-ink">{f.title}</p><p className="truncate text-xs text-ink-3">{f.scope === 'mine' ? '내 파일' : f.scope === 'team' ? f.team_name ?? '부서·팀' : '회사 전체'}{f.folder ? ` / ${f.folder}` : ''} · {fmtSize(Number(f.size_bytes))}</p></div>
                <Button size="sm" variant="secondary" onClick={() => move(f)} disabled={!!busy} className="shrink-0" data-testid="vault-move-in-go">{busy === f.id ? <Loader2 className="animate-spin" /> : <FolderInput />}옮기기</Button>
              </li>))}
            {!rows.length && <li className="px-2.5 py-4 text-center text-sm text-ink-3">{query ? '내가 올린 자료 가운데 찾는 것이 없습니다' : "'내 파일'에 자료가 없습니다"}</li>}
          </ul>)}
        <div className="flex justify-end"><Button variant="secondary" onClick={onClose}>닫기</Button></div>
      </div>
    </Modal>
  );
}

/** 보관함 안 — 파일 목록·올리기(관리자)·[사람 관리](관리자). 볼 사람이 아니면 서버가 404 → onGone */
export function VaultView({ id, onChanged, onGone }: { id: string; onChanged: () => void; onGone: (why: 'missing' | 'deleted') => void }) {
  const [q, setQ] = useState(''); const [query, setQuery] = useState('');
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { setQ(''); setQuery(''); }, [id]);
  const { data, error, reload } = useApi<VDetail>(`/api/library/vaults/${id}${query ? `?q=${encodeURIComponent(query)}` : ''}`);
  const [people, setPeople] = useState(false); const [moveIn, setMoveIn] = useState(false); const [view, setView] = useState<VFile | null>(null);
  const [busy, setBusy] = useState(''); const [prog, setProg] = useState<{ name: string; pct: number; error?: string; note?: string }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const gone = useRef(false);
  useEffect(() => { gone.current = false; }, [id]);
  useEffect(() => { if (error?.status === 404 && !gone.current) { gone.current = true; onGone('missing'); } }, [error]); // eslint-disable-line react-hooks/exhaustive-deps
  const ok = data?.vault.id === id ? data : null; // 다른 보관함으로 바꾸는 동안 앞 보관함의 파일을 보이지 않게
  const v = ok?.vault;
  const refresh = () => { reload(); onChanged(); };

  async function upload(list0: FileList | File[] | null) {
    if (!list0 || !list0.length || !v?.manager) return;
    const all = Array.from(list0); const list = all.slice(0, PICK_MAX);
    if (all.length > list.length) toast.info(`한 번에 ${PICK_MAX}개까지 올립니다 — 나머지 ${all.length - list.length}개는 다시 골라 주세요`);
    setProg(list.map((f) => ({ name: f.name, pct: 0 })));
    const upd = (i: number, patch: Partial<{ pct: number; error: string; note: string }>) => setProg((x) => x.map((y, j) => (j === i ? { ...y, ...patch } : y)));
    let done = 0;
    for (const [n, file] of list.entries()) {
      setBusy(`${list.length > 1 ? `${n + 1}/${list.length} ` : ''}${file.name} 올리는 중…`);
      try {
        const r = await api<{ id: string; upload: any }>(`/api/library/vaults/${id}/files`, { body: { fileName: file.name, mimeType: file.type || 'application/octet-stream', size: file.size } });
        const put = await putFile(r.upload, file, (pct) => upd(n, { pct }));
        await api(`/api/library/vaults/${id}/files/${r.id}/complete`, { body: put.uploadId ? { uploadId: put.uploadId } : {} });
        upd(n, { pct: 100, note: `→ 보관함 ${v.name}` }); done++;
      } catch (e: any) { upd(n, { error: e.message }); toast.error(`${file.name}: ${e.message}`); }
    }
    setBusy(''); if (fileRef.current) fileRef.current.value = '';
    if (done) toast.ok(`${done}개를 보관함 "${v.name}"에 올렸습니다`);
    if (done === list.length) setTimeout(() => setProg([]), 1500);
    refresh();
  }
  async function del(f: VFile) {
    if (!(await askConfirm(`"${f.title}"을(를) 보관함에서 지울까요?`, { title: '파일 지우기', ok: '지우기', danger: true }))) return;
    try { await api(`/api/library/vaults/${id}/files/${f.id}`, { method: 'DELETE' }); toast.ok('지웠습니다'); refresh(); } catch (e: any) { toast.error(e.message); }
  }

  if (error && error.status !== 404) return <section className="min-w-0 flex-1"><ErrorBox error={error} retry={reload} /></section>;
  if (!ok || !v) return <section className="min-w-0 flex-1" data-testid="vault-loading"><Skeleton rows={5} /></section>;
  const others = ok.members.length - 1;
  return (
    <section className="min-w-0 flex-1 space-y-2" data-testid="vault-view" data-vault-id={v.id}>
      <div className="rounded-card border border-line bg-white p-3 shadow-card">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-input bg-ink text-white"><Lock className="size-4" /></span>
          <div className="min-w-0 flex-1 basis-40">
            <h2 className="truncate text-base font-semibold text-ink" data-testid="vault-name">{v.name}</h2>
            <p className="truncate text-xs text-ink-3" data-testid="vault-meta">관리자 {ok.members.find((m) => m.manager)?.name ?? ''} · {others > 0 ? `볼 사람 ${ok.members.length}명` : '관리자만 봄'}{!v.allow_download && ' · 내려받기 막음'}</p>
          </div>
          {v.manager && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => setPeople(true)} data-testid="vault-people-open"><Users />사람 관리</Button>
              <Button size="sm" variant="secondary" onClick={() => setMoveIn(true)} data-testid="vault-move-in-open"><FolderInput />옮겨 넣기</Button>
              <Button size="sm" onClick={() => fileRef.current?.click()} disabled={!!busy} data-testid="vault-upload">{busy ? <Loader2 className="animate-spin" /> : <Upload />}올리기</Button>
            </div>)}
        </div>
      </div>
      <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} data-testid="vault-file-input" />
      <label className="relative block w-full sm:w-64">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
        <input className={cx(inputCls, 'h-9 pl-9')} placeholder="이 보관함에서 찾기" value={q} onChange={(e) => setQ(e.target.value)} aria-label="보관함 안에서 찾기" data-testid="vault-search" />
      </label>
      <UploadProgress items={prog} />
      {busy && <p className="text-sm text-ink-2">{busy}</p>}
      <DropZone onFiles={(f) => upload(f)} disabled={!!busy || !v.manager} label={`놓으면 보관함 "${v.name}"에 올라갑니다`} testid="vault-drop" className="min-h-[40vh] rounded-card">
        {v.manager && (
          <button type="button" onClick={() => fileRef.current?.click()} className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-card border border-dashed border-slate-300 bg-slate-50/60 px-3 py-2 text-xs text-ink-2 hover:border-accent-500" data-testid="vault-drop-hint">
            <Upload className="size-3.5 shrink-0" /><span className="min-w-0 truncate">파일을 끌어다 놓거나 눌러서 <b className="text-ink">보관함 {v.name}</b>에 올리기</span>
          </button>)}
        {!ok.files.length ? (
          <div className="flex flex-col items-center justify-center gap-1 py-14 text-center text-sm text-ink-3" data-testid="vault-empty">
            <Lock className="size-8" />
            <span className="font-medium text-ink-2">{query ? '찾는 자료가 없습니다' : '아직 자료가 없습니다'}</span>
            {!query && <span className="text-xs">{v.manager ? '올린 파일은 볼 사람으로 넣은 사람만 봅니다' : '관리자가 올리면 여기에 보입니다'}</span>}
          </div>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="vault-files">
            {ok.files.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-3 py-2.5" data-vault-file={f.id}>
                <span className="flex size-11 shrink-0 items-center justify-center rounded-input border border-line bg-slate-50"><KindIcon f={f} /></span>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => setView(f)} className="block max-w-full truncate text-left text-sm font-medium text-ink hover:underline" data-testid="vault-file-open">{f.title}</button>
                  <div className="truncate text-xs text-ink-3">{kindLabel(f)} · {fmtSize(Number(f.size_bytes))} · {f.created_by_name ?? ''} · {fmtModified(f.updated_at).slice(0, 10)}</div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {v.can_download && <a href={fileUrl(v.id, f.id)} aria-label={`${f.title} 내려받기`} title="내려받기" className="inline-flex size-8 items-center justify-center rounded-input text-ink-3 hover:bg-slate-100 hover:text-ink" data-testid="vault-file-download"><Download className="size-[18px]" /></a>}
                  {v.manager && <button type="button" onClick={() => del(f)} aria-label={`${f.title} 지우기`} title="지우기" className="inline-flex size-8 items-center justify-center rounded-input text-ink-3 hover:bg-slate-100 hover:text-red-700" data-testid="vault-file-remove"><Trash2 className="size-[18px]" /></button>}
                </div>
              </li>))}
          </ul>
        )}
      </DropZone>
      <p className="text-xs text-ink-3" data-testid="vault-foot">보관함의 자료는 자료실 검색·AI 비서·자동 분류·첨부 고르기에 나오지 않습니다. 누가 열고 내려받았는지는 열람 기록에 남습니다.</p>
      {people && <PeopleModal d={ok} onClose={() => setPeople(false)} onChanged={refresh} onDeleted={() => { setPeople(false); gone.current = true; onChanged(); onGone('deleted'); }} />}
      {moveIn && <MoveInModal vaultId={v.id} vaultName={v.name} onClose={() => setMoveIn(false)} onMoved={refresh} />}
      {view && <FileViewer vaultId={v.id} f={view} canDownload={v.can_download} manager={v.manager} onClose={() => setView(null)} onChanged={refresh} />}
    </section>
  );
}
