'use client';
// #1135 메모 · 주요 메모(대표 11/23 · 설계 docs/research/SECURE_MEMO_DESIGN_2026-11-23.md)
// 메모마다 볼 사람(사람·부서·팀, 보기/고치기)을 정한다. #196 새 일반 메모는 쓴 사람의 주 소속 팀부터(나만 보기는 골라야) · 주요 메모는 나만 보기로 시작(대표 12/13). 주요 메모의 아이디·비밀번호·참고는 ●●●● 로 가려 두고,
// [보기]·[복사]는 본인 확인(10분) 뒤에만 서버에서 그 칸만 받아 30초 보여 주고 지운다. 복사한 값은 30초 뒤 클립보드를 비운다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArchiveRestore, Copy, Eye, EyeOff, ExternalLink, History, KeyRound, Lock, LockOpen, NotebookPen, Plus, Search, ShieldCheck, StickyNote, Trash2, Users, Wand } from 'lucide-react';
import { ApiError, api, useApi } from '@/components/client';
import { Button, Empty, ErrorBox, Field, Modal, PageHeader, Skeleton, askConfirm, cx, fmtDateTime, inputCls, toast } from '@/components/ui';

type Level = 'view' | 'edit';
type Kind = 'note' | 'secret';
type Row = { id: string; kind: Kind; title: string; preview: string | null; site_url: string | null; updated_at: string; deleted_at: string | null; creator_name: string | null; level: Level | null; share_users: number; share_units: number; share_teams?: number; deleted_by_name?: string | null; purge_at?: string };
type Access = { userId?: string | null; unitId?: string | null; teamId?: string | null; level: Level; name?: string; kind?: 'user' | 'unit' | 'team'; inactive?: boolean; onlyThis?: boolean };
// 대표 12/28 '본사만': 부서·팀 공유 범위 글자 — 기본은 아래 부서·팀까지, onlyThis 면 그 부서·팀 사람만
// 대표 12/28 '본사는 4명인데 7명': 조직(org_units — 본사·지점·현장, 데이터 범위)과 부서·팀(조직도)은 이름이 같아도 다른 것 → 조직은 '조직'으로 부르고 줄마다 인원 표시
//  대표 12/28 "본사가 본사 4명이고 본사+팀이 7명": 범위를 이름으로 — '본사만 · 4명' / '본사 + 아래 부서·팀 · 7명'
const below = (a: { unitId?: string | null }) => a.unitId ? '지점·현장' : '부서·팀';
const scopeName = (a: Access) => a.onlyThis ? `${a.name}만` : `${a.name} + 아래 ${below(a)}`;
const akey = (a: Access) => a.userId ? `u:${a.userId}` : a.teamId ? `t:${a.teamId}` : `o:${a.unitId}`;
const scopeText = (a: Access, by?: Record<string, number>) => a.kind === 'user' || a.userId ? '' : ` ${a.unitId ? '조직' : '부서·팀'} · ${scopeName(a)}${by && by[akey(a)] !== undefined ? ` ${by[akey(a)]}명` : ''}`;
type Detail = { memo: { id: string; kind: Kind; title: string; body: string | null; siteUrl: string | null; creatorName: string | null; createdAt: string; updatedAt: string; updaterName: string | null; level: Level; isCreator: boolean }; access: Access[]; unlockedUntil: string | null; audience?: number; audienceBy?: Record<string, number> };
type Status = { secretReady: boolean; unlockedUntil: string | null; method: 'totp' | 'password' | 'relogin'; unlockMinutes: number; superAdmin?: boolean };
type Group = { id: string; name: string; parent_id: string | null; only?: number; all?: number; sub?: boolean };
type People = { users: { id: string; name: string; email: string }[]; units: Group[]; teams?: Group[]; defaultTeamId?: string | null; defaultWide?: string | null; defaultUnitId?: string | null };
/** 서버로 보낼 볼 사람(이름·종류 빼고) */
const accessBody = (v: Access[]) => v.map((a) => ({ userId: a.userId ?? undefined, unitId: a.unitId ?? undefined, teamId: a.teamId ?? undefined, level: a.level, onlyThis: a.userId ? undefined : !!a.onlyThis }));
type Field3 = 'username' | 'password' | 'note';
const FIELD_LABEL: Record<Field3, string> = { username: '아이디', password: '비밀번호', note: '참고' };
const SHOW_MS = 30_000;

const shareText = (u: number, o: number) => (u + o === 0 ? '나만' : [u ? `${u}명` : '', o ? `부서·팀 ${o}곳` : ''].filter(Boolean).join(', '));
const openUrl = (s: string) => (/^https?:\/\//i.test(s) ? s : `https://${s}`);

/** 본인 확인 상태(남은 시간) — 화면 어디서든 같은 값 */
function useUnlock(initial: string | null | undefined) {
  const [until, setUntil] = useState<number | null>(null);
  const [, tick] = useState(0);
  useEffect(() => { if (initial !== undefined) setUntil(initial ? Date.parse(initial) : null); }, [initial]);
  useEffect(() => { if (!until) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [until]);
  const left = until ? Math.max(0, until - Date.now()) : 0;
  return { left, open: left > 0, set: (iso: string | null) => setUntil(iso ? Date.parse(iso) : null) };
}

export function MemosHome() {
  const [tab, setTab] = useState<'all' | Kind | 'trash' | 'manage'>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  // 대표 12/28 "계정별로·팀별로 메모": 만든 사람(계정)·공유된 부서·팀으로 거르기 — 거른 상태에서 새 메모를 쓰면 그 팀·사람이 볼 사람으로 들어감
  const [owner, setOwner] = useState('');
  const [team, setTeam] = useState('');
  const ppl = useApi<People>('/api/memos/people');
  useEffect(() => setPage(0), [tab, q, owner, team]);
  const qs = useMemo(() => { const p = new URLSearchParams(); if (tab === 'note' || tab === 'secret') p.set('kind', tab); if (tab === 'trash') p.set('deleted', '1'); if (tab === 'manage') p.set('manage', '1'); if (q.trim()) p.set('q', q.trim()); if (owner) p.set('owner', owner); if (team) p.set('team', team); if (page) p.set('page', String(page)); return p.toString(); }, [tab, q, page, owner, team]);
  const list = useApi<{ memos: Row[]; secretReady: boolean; more?: boolean }>(`/api/memos${qs ? `?${qs}` : ''}`, [qs]);
  const status = useApi<Status>('/api/memos/status');
  const unlock = useUnlock(status.data ? status.data.unlockedUntil : undefined);
  const [open, setOpen] = useState<string | null>(null);
  const [create, setCreate] = useState<Kind | null>(null);
  const [adminOpen, setAdminOpen] = useState<string | null>(null);
  const sup = !!status.data?.superAdmin;
  const [askUnlock, setAskUnlock] = useState<null | ((ok: boolean) => void)>(null);
  /** 잠겨 있으면 본인 확인 창을 띄우고, 확인되면 true */
  const ensureUnlocked = useCallback(() => new Promise<boolean>((res) => { if (unlock.open) return res(true); setAskUnlock(() => res); }), [unlock.open]);
  const ready = status.data?.secretReady ?? list.data?.secretReady ?? false;
  const rows = list.data?.memos ?? [];
  const tabs: [typeof tab, string][] = [['all', '전체'], ['note', '일반 메모'], ['secret', '주요 메모'], ['trash', '휴지통'], ...(sup ? [['manage', '전체 관리'] as [typeof tab, string]] : [])];
  const daysLeft = (iso?: string) => (iso ? Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 864e5)) : null);

  return (
    <div className="mx-auto max-w-3xl" data-testid="memos-page">
      <PageHeader title="메모" icon={NotebookPen} sub="메모마다 볼 사람을 정합니다. 새 메모는 내 소속 팀이 볼 수 있게 시작하고 [나만 보기]로 바꿀 수 있습니다. 관리자도 공유받지 않으면 보지 못하고, 슈퍼관리자만 모든 메모(주요 메모 포함)를 볼 수 있습니다. 지운 메모는 30일 동안 휴지통에 있고 슈퍼관리자가 되살릴 수 있습니다."
        actions={<>
          <Button variant="secondary" onClick={() => setCreate('note')} data-testid="memo-new-note"><Plus />일반 메모</Button>
          <Button onClick={() => setCreate('secret')} disabled={!ready} title={ready ? undefined : '주요 메모 암호화 키가 아직 설정되지 않았습니다'} data-testid="memo-new-secret"><KeyRound />주요 메모</Button>
        </>} />
      {tab === 'manage' && <p className="mb-3 rounded-card border border-line bg-slate-50 px-3 py-2 text-xs text-ink-2" data-testid="memo-manage-note"><ShieldCheck className="mr-1 inline size-3.5" />슈퍼관리자 전체 관리 — 회사의 모든 메모에서 볼 사람을 바꿀 수 있습니다. 슈퍼관리자는 나만 보는 메모·주요 메모까지 모든 메모를 볼 수 있습니다(아이디·비밀번호는 본인 확인 뒤, 열 때마다 기록). 바꾼 내용은 그 메모 기록에 남습니다.</p>}
      {!ready && status.data && <p className="mb-3 rounded-card border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="memo-vault-off">주요 메모(아이디·비밀번호)는 플랫폼 관리자가 암호화 키를 넣은 뒤 쓸 수 있습니다. 일반 메모는 지금 쓸 수 있습니다.</p>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="chip-row flex gap-1 overflow-x-auto rounded-input border border-line bg-white p-0.5 text-sm shadow-card" role="tablist" aria-label="메모 종류">
          {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`memo-tab-${k}`}
            className={cx('shrink-0 rounded-md px-2.5 py-1.5 font-medium', tab === k ? 'bg-brand-600 text-white shadow-card' : 'text-ink-2 hover:bg-slate-100')}>{l}</button>)}
        </div>
        <label className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·사이트 주소로 찾기" className={cx(inputCls, 'pl-8')} data-testid="memo-search" aria-label="메모 찾기" />
        </label>
        <select value={owner} onChange={(e) => setOwner(e.target.value)} className={cx(inputCls, 'w-auto max-w-[11rem]')} aria-label="계정별 보기" data-testid="memo-filter-owner">
          <option value="">계정별: 모든 계정</option>
          <option value="me">내가 만든 메모</option>
          {(ppl.data?.users ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}님이 만든 메모</option>)}
        </select>
        {(ppl.data?.teams?.length ?? 0) > 0 && <select value={team} onChange={(e) => setTeam(e.target.value)} className={cx(inputCls, 'w-auto max-w-[11rem]')} aria-label="팀별 보기" data-testid="memo-filter-team">
          <option value="">팀별: 모든 팀</option>
          {(ppl.data?.teams ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}{/팀$/.test(x.name) ? '' : ' 팀'} 메모</option>)}
        </select>}
        <UnlockBadge unlock={unlock} onLock={async () => { await api('/api/memos/unlock', { method: 'DELETE' }).catch(() => {}); unlock.set(null); }} />
      </div>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Skeleton rows={5} /> : rows.length === 0 ? (
        <Empty title={tab === 'trash' ? '휴지통이 비어 있습니다' : owner || team ? '고른 계정·팀의 메모가 없습니다' : tab === 'manage' ? '회사에 메모가 없습니다' : q ? '찾는 메모가 없습니다' : '아직 메모가 없습니다'} icon={NotebookPen}>
          {tab === 'trash' ? '지운 메모는 30일 동안 여기 있다가 완전히 지워집니다. 되살리기는 슈퍼관리자만 할 수 있습니다.' : '사이트 아이디·비밀번호는 [주요 메모]에, 나머지는 [일반 메모]에 적어 두세요.'}
        </Empty>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="memo-list">
          {rows.map((m) => (
            <li key={m.id}>
              <button onClick={() => (tab === 'trash' ? null : tab === 'manage' ? setAdminOpen(m.id) : setOpen(m.id))} className={cx('flex w-full items-start gap-3 px-3 py-2.5 text-left', tab !== 'trash' && 'hover:bg-slate-50')} data-testid="memo-row" data-kind={m.kind}>
                {m.kind === 'secret' ? <KeyRound className="mt-0.5 size-4 shrink-0 text-ink-3" aria-label="주요 메모" /> : <StickyNote className="mt-0.5 size-4 shrink-0 text-ink-3" aria-label="일반 메모" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink" data-testid="memo-row-title">{m.title}</span>
                  <span className="block truncate text-xs text-ink-3">{!m.level ? '내용은 볼 사람만' : m.kind === 'secret' ? (m.site_url || '사이트 주소 없음') : (m.preview || '내용 없음')}</span>
                  {(tab === 'manage' || tab === 'trash') && <span className="block truncate text-xs text-ink-3" data-testid="memo-row-owner">만든 사람 {m.creator_name ?? '-'}{tab === 'trash' ? ` · 지운 사람 ${m.deleted_by_name ?? '-'}${daysLeft(m.purge_at) !== null ? ` · ${daysLeft(m.purge_at)}일 뒤 완전히 지워짐` : ''}` : ''}</span>}
                </span>
                <span className="shrink-0 text-right text-xs text-ink-3">
                  <span className="flex items-center justify-end gap-1" data-testid="memo-row-share"><Users className="size-3.5" />{shareText(m.share_users, m.share_units + (m.share_teams ?? 0))}</span>
                  <span className="block">{fmtDateTime(m.deleted_at ?? m.updated_at)}{m.level === 'view' ? ' · 보기만' : !m.level ? ' · 볼 사람 아님' : ''}</span>
                </span>
              </button>
              {tab === 'trash' && <div className="-mt-1 flex justify-end gap-2 px-3 pb-2">{sup ? <>
                <Button size="sm" variant="secondary" data-testid="memo-trash-log" onClick={() => setAdminOpen(m.id)}><History />기록</Button>
                <Button size="sm" variant="secondary" data-testid="memo-restore" onClick={async () => {
                  if (!(await askConfirm(`'${m.title}' 메모를 되살릴까요? 지우기 전의 내용·볼 사람 그대로 돌아옵니다.`, { ok: '되살리기' }))) return;
                  try { await api(`/api/memos/${m.id}/restore`, { method: 'POST' }); toast.ok('되살렸습니다'); list.reload(); } catch (e) { toast.error((e as Error).message); }
                }}><ArchiveRestore />되살리기</Button></> : <span className="text-xs text-ink-3" data-testid="memo-restore-ask">되살리려면 슈퍼관리자에게 요청하세요</span>}</div>}
            </li>
          ))}
        </ul>
      )}
      {(page > 0 || list.data?.more) && <div className="mt-2 flex items-center justify-center gap-2 text-xs text-ink-3" data-testid="memo-pager">
        <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage((n) => Math.max(0, n - 1))}>이전 300건</Button>
        <span>{page * 300 + 1}~{page * 300 + rows.length}번째</span>
        <Button size="sm" variant="secondary" disabled={!list.data?.more} onClick={() => setPage((n) => n + 1)} data-testid="memo-next-page">다음 300건</Button>
      </div>}
      <p className="mt-3 text-xs text-ink-3">주요 메모의 아이디·비밀번호는 암호화해 저장하고, 볼 때마다 기록이 남습니다. AI·알림·메일·내보내기에는 들어가지 않습니다.</p>

      {adminOpen && <MemoAdmin id={adminOpen} deleted={tab === 'trash'} onClose={() => setAdminOpen(null)} onChanged={() => list.reload()} />}
      {open && <MemoDetail id={open} status={status.data} unlock={unlock} ensureUnlocked={ensureUnlocked} onClose={() => setOpen(null)} onChanged={() => list.reload()} />}
      {create && <MemoCreate kind={create} initial={create === 'note' ? (() => { const t = ppl.data?.teams?.find((x) => x.id === team); const p = ppl.data?.users.find((x) => x.id === owner); return t ? [{ teamId: t.id, level: 'view' as Level, name: t.name, kind: 'team' as const, onlyThis: true }] : p ? [{ userId: p.id, level: 'view' as Level, name: p.name, kind: 'user' as const }] : undefined; })() : undefined} onClose={() => setCreate(null)} onDone={(id) => { setCreate(null); list.reload(); setOpen(id); }} />}
      {askUnlock && <UnlockDialog status={status.data} onClose={(ok, until) => { if (ok) unlock.set(until ?? null); const r = askUnlock; setAskUnlock(null); r(ok); }} />}
    </div>
  );
}

function UnlockBadge({ unlock, onLock }: { unlock: ReturnType<typeof useUnlock>; onLock: () => void }) {
  if (!unlock.open) return null;
  const s = Math.ceil(unlock.left / 1000);
  return (
    <span className="inline-flex items-center gap-1.5 rounded-input border border-line bg-white px-2 py-1 text-xs text-ink-2" data-testid="memo-unlocked">
      <LockOpen className="size-3.5" />본인 확인됨 · {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')} 남음
      <button onClick={onLock} className="ml-1 rounded px-1 font-medium text-brand-700 hover:bg-slate-100" data-testid="memo-lock">잠그기</button>
    </span>
  );
}

function UnlockDialog({ status, onClose }: { status: Status | null; onClose: (ok: boolean, until?: string | null) => void }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const method = status?.method ?? 'password';
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api<{ unlockedUntil: string | null }>('/api/memos/unlock', { body: method === 'totp' ? { code: v } : method === 'password' ? { password: v } : {} });
      onClose(true, r.unlockedUntil);
    } catch (e) { setErr((e as Error).message); setV(''); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={() => onClose(false)} title="본인 확인">
      <div className="space-y-3" data-testid="memo-unlock">
        <p className="text-sm text-ink-2">주요 메모를 보거나 고치려면 본인 확인이 필요합니다. 확인하면 {status?.unlockMinutes ?? 10}분 동안 다시 묻지 않습니다.</p>
        {method === 'relogin' ? (
          <p className="rounded-input bg-slate-50 px-3 py-2 text-sm text-ink-2">소셜 계정(비밀번호 없음)은 로그아웃 후 다시 로그인하고 10분 안에 [확인]을 누르면 됩니다.</p>
        ) : (
          <Field label={method === 'totp' ? '2단계 인증 코드(OTP 앱 6자리)' : '내 워크인 비밀번호'}>
            <input autoFocus type={method === 'totp' ? 'text' : 'password'} inputMode={method === 'totp' ? 'numeric' : undefined} autoComplete={method === 'totp' ? 'one-time-code' : 'current-password'}
              value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && v) go(); }} className={inputCls} data-testid="memo-unlock-input" />
          </Field>
        )}
        {err && <p className="text-sm text-red-700" role="alert" data-testid="memo-unlock-error">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onClose(false)}>취소</Button>
          <Button onClick={go} disabled={busy || (method !== 'relogin' && !v)} data-testid="memo-unlock-go">확인</Button>
        </div>
      </div>
    </Modal>
  );
}

/** 칸 하나: ●●●● → [보기] 30초 / [복사] 뒤 30초에 클립보드 비우기 */
function SecretField({ memoId, field, ensureUnlocked, onUnlocked }: { memoId: string; field: Field3; ensureUnlocked: () => Promise<boolean>; onUnlocked: (iso: string | null) => void }) {
  const [shown, setShown] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const fetchValue = async (purpose: 'view' | 'copy'): Promise<string | null> => {
    for (let i = 0; i < 2; i++) {
      try {
        const r = await api<{ values: Record<Field3, string>; unlockedUntil: string }>(`/api/memos/${memoId}/reveal`, { body: { fields: [field], purpose } });
        onUnlocked(r.unlockedUntil);
        return r.values[field] ?? '';
      } catch (e) {
        if (e instanceof ApiError && e.code === 'memo_locked' && i === 0) { if (!(await ensureUnlocked())) return null; continue; }
        toast.error((e as Error).message); return null;
      }
    }
    return null;
  };
  const view = async () => {
    if (shown !== null) { setShown(null); return; }
    const v = await fetchValue('view'); if (v === null) return;
    setShown(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setShown(null), SHOW_MS);
  };
  const copy = async () => {
    const v = await fetchValue('copy'); if (v === null) return;
    try {
      await navigator.clipboard.writeText(v);
      toast.ok(`${FIELD_LABEL[field]}을(를) 복사했습니다 — 30초 뒤 클립보드를 비웁니다`);
      setTimeout(() => { navigator.clipboard.writeText('').catch(() => {}); }, SHOW_MS);
    } catch { toast.error('복사하지 못했습니다 — [보기]로 확인해 주세요'); }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 last:border-0" data-testid={`memo-secret-${field}`}>
      <span className="w-16 shrink-0 text-xs text-ink-3">{FIELD_LABEL[field]}</span>
      <span className={cx('min-w-[8rem] flex-1 break-all text-sm', shown === null ? 'tracking-widest text-ink-3' : 'font-mono text-ink')} data-testid={`memo-secret-${field}-value`}>
        {shown === null ? '●●●●●●' : shown || '(비어 있음)'}
      </span>
      <span className="flex shrink-0 gap-1">
        <Button size="sm" variant="secondary" onClick={view} data-testid={`memo-view-${field}`}>{shown === null ? <><Eye />보기</> : <><EyeOff />가리기</>}</Button>
        {field !== 'note' && <Button size="sm" variant="secondary" onClick={copy} data-testid={`memo-copy-${field}`}><Copy />복사</Button>}
      </span>
    </div>
  );
}

function MemoDetail({ id, status, unlock, ensureUnlocked, onClose, onChanged }: { id: string; status: Status | null; unlock: ReturnType<typeof useUnlock>; ensureUnlocked: () => Promise<boolean>; onClose: () => void; onChanged: () => void }) {
  const d = useApi<Detail>(`/api/memos/${id}`, [id]);
  const [edit, setEdit] = useState<null | { title: string; body: string; siteUrl: string; username?: string; password?: string; note?: string; secret: boolean }>(null);
  const [share, setShare] = useState<Access[] | null>(null);
  const [log, setLog] = useState(false);
  const [busy, setBusy] = useState(false);
  const m = d.data?.memo;
  const canEdit = m?.level === 'edit';
  // 대표 12/30: 슈퍼관리자는 '보기'로만 공유받은 메모도 여기서 바로 볼 사람을 바꾼다(전에는 [전체 관리] 탭에서만 — 서버는 12/28 부터 허용). 내용 고치기·지우기는 그대로 고치기 권한자만
  const bySuper = !!status?.superAdmin && !canEdit;
  const save = async () => {
    if (!edit || !m) return;
    setBusy(true);
    try {
      const body: Record<string, string> = { title: edit.title };
      if (m.kind === 'note') body.body = edit.body; else body.siteUrl = edit.siteUrl;
      if (edit.secret) { body.username = edit.username ?? ''; body.password = edit.password ?? ''; body.note = edit.note ?? ''; }
      await api(`/api/memos/${m.id}`, { method: 'PATCH', body });
      toast.ok('저장했습니다'); setEdit(null); d.reload(); onChanged();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'memo_locked') { if (await ensureUnlocked()) await save(); }
      else toast.error((e as Error).message);
    } finally { setBusy(false); }
  };
  /** 아이디·비밀번호 고치기: 본인 확인 → 지금 값을 받아 칸에 채움(값은 이 창 안에서만) */
  const editSecret = async () => {
    if (!m) return;
    if (!(await ensureUnlocked())) return;
    try {
      const r = await api<{ values: Record<Field3, string>; unlockedUntil: string }>(`/api/memos/${m.id}/reveal`, { body: { fields: ['username', 'password', 'note'], purpose: 'view' } });
      unlock.set(r.unlockedUntil);
      setEdit({ title: m.title, body: '', siteUrl: m.siteUrl ?? '', ...r.values, secret: true });
    } catch (e) { toast.error((e as Error).message); }
  };
  const remove = async () => {
    if (!m || !(await askConfirm(`'${m.title}' 메모를 휴지통으로 옮길까요? 30일 안에는 슈퍼관리자가 되살릴 수 있습니다.`, { danger: true, ok: '휴지통으로' }))) return;
    try { await api(`/api/memos/${m.id}`, { method: 'DELETE' }); toast.ok('휴지통으로 옮겼습니다'); onChanged(); onClose(); } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <Modal open onClose={onClose} title={m ? m.title : '메모'} wide>
      {d.error ? <ErrorBox error={d.error} retry={d.reload} /> : !m ? <Skeleton rows={4} /> : (
        <div className="space-y-4" data-testid="memo-detail" data-kind={m.kind}>
          <p className="text-xs text-ink-3">{m.kind === 'secret' ? '주요 메모' : '일반 메모'} · 만든 사람 {m.creatorName ?? '-'} · 마지막 수정 {fmtDateTime(m.updatedAt)}{m.updaterName ? ` (${m.updaterName})` : ''}{m.level === 'view' ? ' · 나는 보기만' : ''}</p>
          {edit ? (
            <div className="space-y-3" data-testid="memo-edit">
              <Field label="제목"><input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} className={inputCls} maxLength={120} data-testid="memo-edit-title" /></Field>
              {m.kind === 'note' ? (
                <Field label="내용"><textarea value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} rows={10} className={inputCls} data-testid="memo-edit-body" /></Field>
              ) : <>
                <Field label="사이트 주소"><input value={edit.siteUrl} onChange={(e) => setEdit({ ...edit, siteUrl: e.target.value })} className={inputCls} placeholder="예: https://example.com" data-testid="memo-edit-url" /></Field>
                {edit.secret && <SecretInputs v={edit} set={(p) => setEdit({ ...edit, ...p })} />}
              </>}
              <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setEdit(null)}>취소</Button><Button onClick={save} disabled={busy || !edit.title.trim()} data-testid="memo-edit-save">저장</Button></div>
            </div>
          ) : m.kind === 'note' ? (
            <div className="whitespace-pre-wrap break-words rounded-input border border-line bg-slate-50 px-3 py-2 text-sm text-ink" data-testid="memo-body">{m.body || '내용 없음'}</div>
          ) : (
            <div className="rounded-input border border-line px-3" data-testid="memo-secret">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2">
                <span className="w-16 shrink-0 text-xs text-ink-3">사이트</span>
                <span className="min-w-[8rem] flex-1 break-all text-sm" data-testid="memo-site">{m.siteUrl || '없음'}</span>
                {m.siteUrl && <a href={openUrl(m.siteUrl)} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1 rounded-input border border-line bg-white px-2.5 text-xs font-medium text-ink-2 hover:bg-slate-50" data-testid="memo-site-open"><ExternalLink className="size-3.5" />열기</a>}
              </div>
              {(['username', 'password', 'note'] as Field3[]).map((f) => <SecretField key={f} memoId={m.id} field={f} ensureUnlocked={ensureUnlocked} onUnlocked={unlock.set} />)}
            </div>
          )}
          {!edit && canEdit && <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setEdit({ title: m.title, body: m.body ?? '', siteUrl: m.siteUrl ?? '', secret: false })} data-testid="memo-edit-open">{m.kind === 'secret' ? '제목·주소 고치기' : '고치기'}</Button>
            {m.kind === 'secret' && <Button variant="secondary" size="sm" onClick={editSecret} disabled={!status?.secretReady} data-testid="memo-edit-secret"><Lock />아이디·비밀번호 고치기</Button>}
          </div>}

          <section>
            <div className="mb-1.5 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">볼 사람</h3>
              {(canEdit || bySuper) && share === null && <Button size="sm" variant="secondary" onClick={() => setShare(d.data!.access.map((a) => ({ userId: a.userId, unitId: a.unitId, teamId: a.teamId, level: a.level, name: a.name, kind: a.kind, onlyThis: a.onlyThis })))} data-testid="memo-share-open"><Users />바꾸기</Button>}
            </div>
            {bySuper && <p className="mb-2 rounded-input bg-slate-50 px-3 py-2 text-xs text-ink-2" data-testid="memo-share-super-note"><ShieldCheck className="mr-1 inline size-3.5" />슈퍼관리자는 이 메모의 볼 사람을 바꿀 수 있습니다. 바꾼 내용은 이 메모의 기록에 &lsquo;슈퍼관리자&rsquo;로 남습니다.</p>}
            {share !== null ? (
              <ShareEditor value={share} secret={m.kind === 'secret'} peopleAll={bySuper} memoId={m.id} onChange={setShare} onCancel={() => setShare(null)} onSave={async () => {
                try { await api(`/api/memos/${m.id}/access`, { method: 'PUT', body: { access: accessBody(share) } }); toast.ok('볼 사람을 바꿨습니다'); setShare(null); d.reload(); onChanged(); }
                catch (e) { toast.error((e as Error).message); }
              }} />
            ) : (
              <ul className="space-y-1 text-sm" data-testid="memo-access">
                <li className="flex items-center justify-between rounded-input bg-slate-50 px-2.5 py-1.5"><span>{m.creatorName ?? '만든 사람'} <span className="text-xs text-ink-3">만든 사람</span></span><span className="text-xs text-ink-2">고치기</span></li>
                {d.data!.access.map((a) => <li key={`${a.kind}:${a.userId ?? a.teamId ?? a.unitId}`} className="flex items-center justify-between rounded-input bg-slate-50 px-2.5 py-1.5" data-testid="memo-access-row">
                  <span>{a.name}{a.kind !== 'user' ? <span className="text-xs text-ink-3">{scopeText(a, d.data!.audienceBy)}</span> : null}{a.inactive ? <span className="text-xs text-ink-3"> · 사용 중지</span> : null}</span>
                  <span className="text-xs text-ink-2">{a.level === 'edit' ? '고치기' : '보기'}</span></li>)}
                {!d.data!.access.length && <li className="px-1 text-xs text-ink-3">만든 사람만 볼 수 있습니다.</li>}
                {d.data!.access.length > 0 && d.data!.audience !== undefined && <li className="px-1 text-xs text-ink-3" data-testid="memo-audience-now">만든 사람을 포함해 모두 {d.data!.audience + 1}명이 볼 수 있습니다.</li>}
              </ul>
            )}
          </section>

          {canEdit && <section>
            <button onClick={() => setLog((v) => !v)} className="flex items-center gap-1 text-sm font-semibold text-ink" data-testid="memo-log-toggle"><History className="size-4" />기록 {log ? '접기' : '보기'}</button>
            {log && <MemoLog id={m.id} />}
          </section>}

          {canEdit && !edit && <div className="flex justify-end border-t border-line pt-3"><Button variant="secondary" size="sm" onClick={remove} data-testid="memo-delete"><Trash2 />휴지통으로</Button></div>}
        </div>
      )}
    </Modal>
  );
}

/**
 * 대표 12/28 슈퍼관리자 [전체 관리]: 회사의 어느 메모든 볼 사람을 바꾸고 기록을 본다. 내용·아이디·비밀번호는 여기서 보이지 않음(볼 사람에 들어가야 열림).
 * 휴지통에서 열면(deleted) 볼 사람은 바꾸지 않고 기록만 — 누가 언제 지웠는지 확인용
 */
type AdminView = { memo: { id: string; kind: Kind; title: string; creatorName: string | null; updatedAt: string }; access: Access[]; audience?: number; audienceBy?: Record<string, number> };
function MemoAdmin({ id, deleted, onClose, onChanged }: { id: string; deleted?: boolean; onClose: () => void; onChanged: () => void }) {
  const d = useApi<AdminView>(deleted ? null : `/api/memos/${id}/admin`, [id, deleted]);
  const [share, setShare] = useState<Access[] | null>(null);
  const m = d.data?.memo;
  return (
    <Modal open onClose={onClose} title={deleted ? '지운 메모 기록' : m ? m.title : '메모 볼 사람'} wide>
      <div className="space-y-4" data-testid="memo-admin">
        {deleted ? <MemoLog id={id} /> : d.error ? <ErrorBox error={d.error} retry={d.reload} /> : !m ? <Skeleton rows={4} /> : <>
          <p className="text-xs text-ink-3">{m.kind === 'secret' ? '주요 메모' : '일반 메모'} · 만든 사람 {m.creatorName ?? '-'} · 마지막 수정 {fmtDateTime(m.updatedAt)}</p>
          <p className="rounded-input bg-slate-50 px-3 py-2 text-xs text-ink-2">슈퍼관리자는 이 메모를 볼 수 있고 볼 사람을 바꿀 수 있습니다(내용 고치기·지우기는 만든 사람 쪽). {m.kind === 'secret' ? '아이디·비밀번호는 메모를 열어 본인 확인 뒤 볼 수 있고 열 때마다 기록됩니다. ' : ''}볼 사람을 바꾼 기록은 이 메모 기록에 &lsquo;슈퍼관리자&rsquo;로 남습니다.</p>
          <section>
            <div className="mb-1.5 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">볼 사람</h3>
              {share === null && <Button size="sm" variant="secondary" onClick={() => setShare(d.data!.access.map((a) => ({ userId: a.userId, unitId: a.unitId, teamId: a.teamId, level: a.level, name: a.name, kind: a.kind, onlyThis: a.onlyThis })))} data-testid="memo-admin-share-open"><Users />바꾸기</Button>}
            </div>
            {share !== null ? (
              <ShareEditor value={share} secret={m.kind === 'secret'} peopleAll memoId={m.id} onChange={setShare} onCancel={() => setShare(null)} onSave={async () => {
                try { await api(`/api/memos/${m.id}/access`, { method: 'PUT', body: { access: accessBody(share) } }); toast.ok('볼 사람을 바꿨습니다'); setShare(null); d.reload(); onChanged(); }
                catch (e) { toast.error((e as Error).message); }
              }} />
            ) : (
              <ul className="space-y-1 text-sm" data-testid="memo-admin-access">
                <li className="flex items-center justify-between rounded-input bg-slate-50 px-2.5 py-1.5"><span>{m.creatorName ?? '만든 사람'} <span className="text-xs text-ink-3">만든 사람</span></span><span className="text-xs text-ink-2">고치기</span></li>
                {d.data!.access.map((a) => <li key={`${a.kind}:${a.userId ?? a.teamId ?? a.unitId}`} className="flex items-center justify-between rounded-input bg-slate-50 px-2.5 py-1.5">
                  <span>{a.name}{a.kind !== 'user' ? <span className="text-xs text-ink-3">{scopeText(a, d.data!.audienceBy)}</span> : null}{a.inactive ? <span className="text-xs text-ink-3"> · 사용 중지</span> : null}</span>
                  <span className="text-xs text-ink-2">{a.level === 'edit' ? '고치기' : '보기'}</span></li>)}
                {!d.data!.access.length && <li className="px-1 text-xs text-ink-3">만든 사람만 볼 수 있습니다.</li>}
                {d.data!.access.length > 0 && d.data!.audience !== undefined && <li className="px-1 text-xs text-ink-3">만든 사람을 포함해 모두 {d.data!.audience + 1}명이 볼 수 있습니다.</li>}
              </ul>
            )}
          </section>
          <section><h3 className="mb-1 flex items-center gap-1 text-sm font-semibold text-ink"><History className="size-4" />기록</h3><MemoLog id={m.id} /></section>
        </>}
      </div>
    </Modal>
  );
}

/** #1135 2단계 비밀번호 만들기: 브라우저 암호용 난수(crypto.getRandomValues)로 16자 — 헷갈리는 글자(0·O·l·1 등) 빼고, 대·소문자·숫자·기호 하나씩은 꼭 */
const PW_SETS = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*-_=+?'];
/** 0 ≤ x < n 고른 정수(치우침 없게 넘치는 값은 다시 뽑음) */
function randInt(n: number) { const buf = new Uint32Array(1); const lim = Math.floor(0x100000000 / n) * n; do { crypto.getRandomValues(buf); } while (buf[0] >= lim); return buf[0] % n; }
export function makePassword(len = 16) {
  const all = PW_SETS.join('');
  const chars = [...PW_SETS.map((set) => set[randInt(set.length)]), ...Array.from({ length: len - PW_SETS.length }, () => all[randInt(all.length)])];
  for (let i = chars.length - 1; i > 0; i--) { const k = randInt(i + 1); [chars[i], chars[k]] = [chars[k], chars[i]]; } // 섞기(종류별 첫 글자 자리가 고정되지 않게)
  return chars.join('');
}
function SecretInputs({ v, set }: { v: { username?: string; password?: string; note?: string }; set: (p: { username?: string; password?: string; note?: string }) => void }) {
  const [show, setShow] = useState(false);
  return <>
    <Field label="아이디"><input value={v.username ?? ''} onChange={(e) => set({ username: e.target.value })} className={inputCls} autoComplete="off" data-testid="memo-in-username" /></Field>
    <Field label="비밀번호">
      <div className="flex gap-2">
        <input type={show ? 'text' : 'password'} value={v.password ?? ''} onChange={(e) => set({ password: e.target.value })} className={inputCls} autoComplete="new-password" data-testid="memo-in-password" />
        <Button type="button" variant="secondary" onClick={() => setShow((s) => !s)} aria-label={show ? '비밀번호 가리기' : '비밀번호 보기'}>{show ? <EyeOff /> : <Eye />}</Button>
        <Button type="button" variant="secondary" onClick={() => { set({ password: makePassword() }); setShow(true); }} title="이 기기에서 무작위로 만듦(16자) — 사이트 비밀번호를 이것으로 바꾼 뒤 저장하세요" data-testid="memo-gen-password"><Wand />만들기</Button>
      </div>
    </Field>
    <Field label="참고(보안 질문·2단계 인증 안내 등)"><textarea value={v.note ?? ''} onChange={(e) => set({ note: e.target.value })} rows={3} className={inputCls} data-testid="memo-in-note" /></Field>
  </>;
}

/**
 * 볼 사람 고르기. #196(대표 12/04 밤): 새 메모(withDefault)는 쓴 사람의 주 소속 팀이 미리 들어감(없으면 부서·조직 단위) — [나만 보기]를 눌러야 나만.
 * 로컬 12/13: 주 소속이 회사 전체를 덮는 맨 위 단위(본사 아래 모든 팀)면 미리 넣지 않고 나만 보기로 시작(안내 한 줄).
 * 대표 12/13 "주요메모만 나만보기로 합니다": 주요 메모(secret)는 소속과 상관없이 미리 넣지 않음 — 일반 메모만 위 기본. 기존 메모 볼 사람은 그대로
 * 고르는 동안 '저장하면 n명이 볼 수 있음'(주요 메모는 눈에 띄게) — 막지 않고 알려만 준다. #193: 부서·팀(teams)도 고를 수 있음
 */
function ShareEditor({ value, onChange, onSave, onCancel, withDefault, secret, peopleAll, memoId }: { value: Access[]; onChange: (v: Access[]) => void; onSave?: () => void; onCancel?: () => void; withDefault?: boolean; secret?: boolean; peopleAll?: boolean; memoId?: string }) {
  const ppl = useApi<People>(peopleAll ? '/api/memos/people?all=1' : '/api/memos/people');
  const users = (ppl.data?.users ?? []).filter((x) => !value.some((a) => a.userId === x.id));
  const units = (ppl.data?.units ?? []).filter((x) => !value.some((a) => a.unitId === x.id));
  const groupOf = (a: Access) => a.teamId ? ppl.data?.teams?.find((x) => x.id === a.teamId) : ppl.data?.units.find((x) => x.id === a.unitId);
  const optText = (g: Group, sub: string) => g.all === undefined ? g.name : g.sub ? `${g.name} (${g.name}만 ${g.only}명 · 아래 ${sub} 포함 ${g.all}명)` : `${g.name} (${g.all}명)`;
  const setLevel = (i: number, level: Level) => onChange(value.map((a, j) => (j === i ? { ...a, level } : a)));
  // 대표 12/28 "본사면 본사, 팀이면 본사+팀 … 팀단위로 체크박스": 부서·팀을 조직도 모양 체크박스로 — 체크한 팀에 직접 속한 사람만 봄(본사+팀 = 본사·아래 팀 모두 체크)
  const tree = useMemo(() => {
    const all = ppl.data?.teams ?? [], ids = new Set(all.map((t) => t.id)), kids = new Map<string | null, Group[]>();
    for (const t of all) { const p = t.parent_id && ids.has(t.parent_id) ? t.parent_id : null; kids.set(p, [...(kids.get(p) ?? []), t]); }
    const out: { g: Group; depth: number; anc: string[] }[] = [];
    const walk = (p: string | null, depth: number, anc: string[]) => { for (const g of kids.get(p) ?? []) { out.push({ g, depth, anc }); if (depth < 12) walk(g.id, depth + 1, [...anc, g.id]); } };
    walk(null, 0, []);
    return out;
  }, [ppl.data]);
  const under = (id: string) => tree.filter((x) => x.anc.includes(id)).map((x) => x.g);
  // 팀별로 풀 때·'아래 팀 모두'를 누를 때 이미 있던 권한(특히 고치기)을 낮추지 않음 — 그 팀의 자기 줄·위 팀의 '아래 포함' 줄 중 높은 단계(GPT P1-1·2)
  const rank = (l: Level) => (l === 'edit' ? 2 : 1);
  const effLevel = (id: string, base: Level): Level => {
    const anc = tree.find((x) => x.g.id === id)?.anc ?? [];
    const ls = [base, ...value.filter((a) => a.teamId === id || (!a.onlyThis && a.teamId && anc.includes(a.teamId))).map((a) => a.level)];
    return ls.reduce((m, l) => (rank(l) > rank(m) ? l : m), base);
  };
  const expand = (set: Group[], base: Level) => {
    const ids = new Set(set.map((k) => k.id));
    const added = set.filter((k) => !value.some((a) => a.teamId === k.id)).length;
    if (value.length + added > 200) { toast.error(`볼 사람은 200줄까지 저장됩니다 — 이대로 풀면 ${value.length + added}줄이라 저장할 수 없습니다. 위 팀을 그대로 두거나 팀을 나눠 고르세요`); return; } // Codex P2: 서버 상한(200)
    onChange([...value.map((a) => a.teamId && ids.has(a.teamId) ? { ...a, onlyThis: true, level: effLevel(a.teamId, a.level) } : a),
      ...set.filter((k) => !value.some((a) => a.teamId === k.id)).map((k) => ({ teamId: k.id, level: effLevel(k.id, base), name: k.name, kind: 'team' as const, onlyThis: true }))]);
  };
  const seeded = useRef(false);
  useEffect(() => {
    if (!withDefault || secret || seeded.current || !ppl.data) return; // 대표 12/13 "주요메모만 나만보기로 합니다": 주요 메모는 소속과 상관없이 볼 사람 없이 시작
    seeded.current = true;
    if (value.length) return;
    const t = ppl.data.teams?.find((x) => x.id === ppl.data!.defaultTeamId), o = ppl.data.units.find((x) => x.id === ppl.data!.defaultUnitId);
    if (t) onChange([{ teamId: t.id, level: 'view', name: t.name, kind: 'team', onlyThis: true }]);
    else if (o) onChange([{ unitId: o.id, level: 'view', name: o.name, kind: 'unit' }]);
  }, [withDefault, secret, ppl.data, value.length, onChange]);
  const [aud, setAud] = useState<number | null>(null);
  const bodyKey = JSON.stringify(accessBody(value));
  useEffect(() => {
    if (!value.length) { setAud(0); return; }
    setAud(null); // 바꾸는 즉시 예전 숫자를 지움 — 계산이 끝나기 전 숫자를 보고 저장하지 않게(GPT MEMO-1)
    let live = true;
    const h = setTimeout(() => { api<{ audience: number }>('/api/memos/audience', { body: { access: JSON.parse(bodyKey), ...(memoId ? { memoId } : {}) } }).then((r) => { if (live) setAud(r.audience); }, () => { if (live) setAud(null); }); }, 250);
    return () => { live = false; clearTimeout(h); };
  }, [bodyKey, value.length, memoId]);
  return (
    <div className="space-y-2" data-testid="memo-share-editor">
      <ul className="space-y-1 text-sm">
        {value.map((a, i) => a.teamId && tree.some((x) => x.g.id === a.teamId) ? null : <li key={`${a.userId ?? a.teamId ?? a.unitId}`} className={cx('flex flex-wrap items-center gap-2 rounded-input px-2.5 py-1.5', a.unitId ? 'border border-amber-300 bg-amber-50' : 'bg-slate-50')} data-testid="memo-share-row">
          {a.unitId && <span className="order-last w-full text-xs font-medium text-amber-800" data-testid="memo-share-unit-warn">{(() => { const g = groupOf(a); return `이 조직 직원 ${g?.all !== undefined ? `${g.all}명 ` : ''}모두가 봅니다(체크한 부서·팀과 상관없이). 부서·팀만 보이게 하려면 '빼기'를 누르세요.`; })()}</span>}
          <span className="min-w-0 flex-1 truncate">{a.name ?? '-'}{a.unitId ? <span className="text-xs text-ink-3"> 조직</span> : a.teamId ? <span className="text-xs text-ink-3" {...(ppl.data ? { "data-testid": "memo-share-team-gone" } : {})}> {ppl.data ? "부서·팀(조직도에 없음 — 빼고 저장하세요)" : "부서·팀"}</span> : null}</span>
          {!a.userId && (() => { const g = groupOf(a); return g && !g.sub
            ? <span className="shrink-0 text-xs text-ink-2" data-testid="memo-share-scope-one">{a.name}{g.all !== undefined ? ` · ${g.all}명` : ''}</span>
            : <select value={a.onlyThis ? 'only' : 'all'} onChange={(e) => onChange(value.map((x, j) => j === i ? { ...x, onlyThis: e.target.value === 'only' } : x))} className="max-w-[15rem] rounded-input border border-line bg-white px-2 py-1 text-xs" aria-label={`${a.name} 범위`} data-testid="memo-share-scope">
              <option value="only">{a.name}만{g?.only !== undefined ? ` · ${g.only}명` : ''}</option>
              <option value="all">{a.name} + 아래 {below(a)}{g?.all !== undefined ? ` · ${g.all}명` : ''}</option>
            </select>; })()}
          <select value={a.level} onChange={(e) => setLevel(i, e.target.value as Level)} className="rounded-input border border-line bg-white px-2 py-1 text-xs" aria-label={`${a.name} 단계`} data-testid="memo-share-level">
            <option value="view">보기</option><option value="edit">고치기</option>
          </select>
          <button onClick={() => onChange(value.filter((_, j) => j !== i))} className="rounded px-1.5 text-xs text-ink-3 hover:bg-slate-200" aria-label={`${a.name} 빼기`} data-testid="memo-share-remove">빼기</button>
        </li>)}
        {!value.length && <li className="px-1 text-xs text-ink-3" data-testid="memo-share-only-me">나만 봅니다(슈퍼관리자는 모든 메모를 볼 수 있습니다).{withDefault && secret ? <span className="ml-1" data-testid="memo-share-secret-note">주요 메모는 나만 보기로 시작합니다 — 함께 볼 사람은 아래에서 고르세요.</span> : withDefault && ppl.data?.defaultWide ? <span className="ml-1" data-testid="memo-share-wide-note">기본 소속({ppl.data.defaultWide})이 회사 전체라 나만 보기로 시작합니다 — 볼 사람은 아래에서 고르세요.</span> : null}</li>}
      </ul>
      {tree.length > 0 && <div className="rounded-input border border-line p-2" data-testid="memo-share-teams">
        <p className="mb-1 text-xs text-ink-3">부서·팀 — 체크한 팀에 속한 사람만 봅니다. 본사와 아래 팀까지 함께 보게 하려면 모두 체크하세요.</p>
        <ul className="space-y-0.5 text-sm">
          {tree.map(({ g, depth, anc }) => {
            const i = value.findIndex((a) => a.teamId === g.id), row = i >= 0 ? value[i] : null;
            const cover = anc.map((id) => value.find((a) => a.teamId === id && !a.onlyThis)).find(Boolean);
            const kids = under(g.id);
            return <li key={g.id} className="flex items-center gap-2" style={{ paddingLeft: depth * 18 }} data-testid="memo-share-team">
              <label className="flex min-w-0 flex-1 items-center gap-2">
                <input type="checkbox" checked={!!row || !!cover} disabled={!!cover && !row} onChange={(e) => onChange(e.target.checked ? [...value, { teamId: g.id, level: 'view', name: g.name, kind: 'team', onlyThis: true }] : value.filter((a) => a.teamId !== g.id))} data-testid="memo-share-team-check" aria-label={g.name} />
                <span className={cx('truncate', row && 'font-medium')} data-testid={row ? 'memo-share-row' : undefined}>{g.name}</span>
                <span className="shrink-0 text-xs text-ink-3">{row && !row.onlyThis && g.sub ? `아래 팀 포함 ${g.all ?? ''}명` : g.only !== undefined ? `${g.only}명` : ''}{cover && !row ? ` · ${cover.name}에 포함` : ''}</span>
              </label>
              {row && !row.onlyThis && g.sub && <button onClick={() => expand([g, ...kids], row.level)} className="shrink-0 rounded px-1.5 text-xs text-brand-700 hover:bg-slate-100" data-testid="memo-share-team-split" title="예전 방식(아래 팀 포함)을 팀별 체크로 풀어 둡니다 — 보는 사람은 같습니다">팀별로 풀기</button>}
              {kids.length > 0 && !cover && <button onClick={() => expand([g, ...kids], row?.level ?? 'view')} className="shrink-0 rounded px-1.5 text-xs text-brand-700 hover:bg-slate-100" data-testid="memo-share-team-all">{g.name}+아래 팀 모두</button>}
              {row && <select value={row.level} onChange={(e) => setLevel(i, e.target.value as Level)} className="rounded-input border border-line bg-white px-2 py-0.5 text-xs" aria-label={`${g.name} 단계`} data-testid="memo-share-team-level"><option value="view">보기</option><option value="edit">고치기</option></select>}
            </li>;
          })}
        </ul>
      </div>}
      {value.length > 0 && aud === null && <p className="px-2.5 text-xs text-ink-3" data-testid="memo-audience-loading">볼 수 있는 인원을 세는 중…</p>}
      {value.length > 0 && aud !== null && <p className={cx('rounded-input px-2.5 py-1.5 text-xs', secret ? 'bg-amber-50 text-amber-900' : 'text-ink-3')} data-testid="memo-audience">
        저장하면 {memoId ? '만든 사람을' : '나를'} 포함해 모두 <b>{aud + 1}명</b>이 볼 수 있습니다{secret ? ' — 아이디·비밀번호도 이 사람들이 본인 확인 뒤 열 수 있고, 누가 열었는지 기록됩니다' : ''}. 슈퍼관리자는 이 숫자와 상관없이 볼 수 있습니다.</p>}
      <div className="flex flex-wrap gap-2">
        {value.length > 0 && <Button variant="secondary" size="sm" onClick={() => onChange([])} data-testid="memo-share-me"><Lock />나만 보기</Button>}
        <select value="" onChange={(e) => { const x = users.find((u) => u.id === e.target.value); if (x) onChange([...value, { userId: x.id, level: 'view', name: x.name, kind: 'user' }]); }} className={cx(inputCls, 'w-auto min-w-[10rem] flex-1')} aria-label="사람 추가" data-testid="memo-share-add-user">
          <option value="">+ 사람 추가</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
        </select>
      </div>
      {(ppl.data?.units.length ?? 0) > 0 && <details className="text-xs text-ink-3" data-testid="memo-share-units"><summary className="cursor-pointer">지점·현장(조직) 단위로 공유 — 보통은 위 부서·팀 체크로 충분합니다</summary>
        <select value="" onChange={(e) => { const x = units.find((u) => u.id === e.target.value); if (x) onChange([...value, { unitId: x.id, level: 'view', name: x.name, kind: 'unit' }]); }} className={cx(inputCls, 'mt-1 w-auto min-w-[10rem]')} aria-label="조직 추가" data-testid="memo-share-add-unit">
          <option value="">+ 조직 추가(본사·지점·현장)</option>
          {units.map((u) => <option key={u.id} value={u.id}>{optText(u, '지점·현장')}</option>)}
        </select>
      </details>}
      {onSave && <div className="flex justify-end gap-2"><Button variant="secondary" size="sm" onClick={onCancel}>취소</Button><Button size="sm" onClick={onSave} data-testid="memo-share-save">저장</Button></div>}
    </div>
  );
}

const LOG_LABEL: Record<string, string> = { 'memo.create': '만듦', 'memo.update': '고침', 'memo.share': '볼 사람 바꿈', 'memo.reveal': '열어 봄', 'memo.delete': '휴지통으로', 'memo.restore': '되살림' };
function MemoLog({ id }: { id: string }) {
  const l = useApi<{ log: { id: number; action: string; at: string; actor: string | null; fields: string[] | null; purpose: string | null; added: number; removed: number; bySuper?: boolean }[] }>(`/api/memos/${id}/log`, [id]);
  if (l.error) return <ErrorBox error={l.error} retry={l.reload} />;
  if (!l.data) return <Skeleton rows={3} />;
  return (
    <ul className="mt-1.5 max-h-60 space-y-0.5 overflow-y-auto text-xs" data-testid="memo-log">
      {l.data.log.map((r) => <li key={r.id} className="flex gap-2 border-b border-line py-1 last:border-0" data-testid="memo-log-row">
        <span className="w-28 shrink-0 tabular-nums text-ink-3">{fmtDateTime(r.at)}</span>
        <span className="text-ink">{r.actor ?? '-'}{r.bySuper ? ' (슈퍼관리자)' : ''} · {r.action === 'memo.reveal' ? `${(r.fields ?? []).map((f) => FIELD_LABEL[f as Field3] ?? f).join('·')} ${r.purpose === 'copy' ? '복사' : '보기'}` : (LOG_LABEL[r.action] ?? r.action)}{r.action === 'memo.update' && r.fields?.length ? ` (${r.fields.map((f) => FIELD_LABEL[f as Field3] ?? ({ title: '제목', body: '내용', siteUrl: '사이트 주소' } as Record<string, string>)[f] ?? f).join('·')})` : ''}{r.action === 'memo.share' ? ` (+${r.added} −${r.removed})` : ''}</span>
      </li>)}
      {!l.data.log.length && <li className="text-ink-3">기록이 없습니다.</li>}
    </ul>
  );
}

function MemoCreate({ kind, onClose, onDone, initial }: { kind: Kind; onClose: () => void; onDone: (id: string) => void; initial?: Access[] }) {
  const [f, setF] = useState({ title: '', body: '', siteUrl: '', username: '', password: '', note: '' });
  const [share, setShare] = useState<Access[]>(initial ?? []); // 계정별·팀별로 거른 상태면 그 팀·사람으로 시작(일반 메모만 — 주요 메모는 나만 보기로 시작)
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api<{ id: string }>('/api/memos', { body: { kind, title: f.title, ...(kind === 'note' ? { body: f.body } : { siteUrl: f.siteUrl, username: f.username, password: f.password, note: f.note }), access: accessBody(share) } });
      toast.ok('만들었습니다'); onDone(r.id);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={kind === 'secret' ? '새 주요 메모' : '새 일반 메모'} wide>
      <div className="space-y-3" data-testid="memo-create">
        <Field label="제목"><input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={inputCls} maxLength={120} placeholder={kind === 'secret' ? '예: 세금계산서 발행 사이트' : '예: 거래처 응대 메모'} data-testid="memo-in-title" /></Field>
        {kind === 'note' ? (
          <Field label="내용"><textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} rows={8} className={inputCls} data-testid="memo-in-body" /></Field>
        ) : <>
          <Field label="사이트 주소"><input value={f.siteUrl} onChange={(e) => setF({ ...f, siteUrl: e.target.value })} className={inputCls} placeholder="예: https://example.com" data-testid="memo-in-url" /></Field>
          <SecretInputs v={f} set={(p) => setF({ ...f, ...p })} />
          <p className="text-xs text-ink-3">아이디·비밀번호·참고는 암호화해 저장합니다. 볼 때는 본인 확인이 필요하고, 누가 언제 열었는지 기록됩니다.</p>
        </>}
        <section>
          <h3 className="mb-1.5 text-sm font-semibold text-ink">볼 사람</h3>
          <ShareEditor value={share} onChange={setShare} withDefault secret={kind === 'secret'} />
        </section>
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>취소</Button><Button onClick={go} disabled={busy || !f.title.trim()} data-testid="memo-create-go">만들기</Button></div>
      </div>
    </Modal>
  );
}
