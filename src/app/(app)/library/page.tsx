'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MediaFull, MediaThumb } from '@/components/MediaView';
import { DebouncedInput } from '@/components/DebouncedInput';
import { useBackClose } from '@/components/backClose';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, BookmarkMinus, BookmarkPlus, Building2, Check, ChevronDown, ChevronRight, Download, ExternalLink, FilePenLine, FileSpreadsheet, FileText, Folder, FolderCheck, FolderInput, FolderPlus, FolderSymlink, FolderTree, FolderUp, Image as ImageIcon, LayoutGrid, Library, List, Loader2, Lock, MoreHorizontal, Pencil, Search, ShieldAlert, Trash2, Undo2, Upload, User, Users, X } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { useSession, useTerms } from '@/components/session';
import { DropZone, PICK_MAX, UploadProgress, droppedTree, fileHash, pickedTree, putFile, type PickedTree } from '@/components/upload';
import { type Role } from '@/lib/types';
import { Button, ErrorBox, Field, Modal, PageHeader, Skeleton, cx, fmtDateTime, inputCls, toast, AiMark, askConfirm } from '@/components/ui';
import { isNativeApp } from '@/components/native';
import { ItemShareSelect } from '@/components/ShareMode';
import { COMPANY_ROOT_NAME, programPicks, programSummary } from '@/lib/libraryKinds';
import { LockedVaultModal, NewVaultModal, VAULT_ID_RE, VaultNav, VaultView, useVaults, type LockedVault } from '@/components/LibraryVault';
import { Popover } from '@/components/TaskQuick';
import { LibFilterBar, LibSortHeader, NO_FILTER, SORT_OPTIONS, filterOn, filterQuery, fmtModified, kindLabel, parseSort, type LibFacets, type LibFilter, type Sort } from '@/components/libraryFilters';

type Sec = 'public' | 'internal' | 'confidential';
type MatchIn = 'title' | 'tag' | 'folder' | 'desc' | 'body';
const MATCH_LABEL: Record<MatchIn, string> = { title: '제목', tag: '태그', folder: '폴더', desc: '설명', body: '본문' };
/** #249 C 본문에만 검색어가 있는 자료 묶음 줄 */
function BodyBar({ n, open, toggle, li }: { n: number; open: boolean; toggle: () => void; li?: boolean }) {
  const btn = <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-1 px-3 py-2 text-left text-xs font-semibold text-ink-2 hover:bg-slate-50" data-testid="lib-body-group">
    {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}본문에서 찾은 자료 {n.toLocaleString('ko-KR')}건<span className="font-normal text-ink-3">· 제목·태그·폴더·설명에는 검색어가 없음</span></button>;
  return li ? <li className="bg-slate-50/60">{btn}</li> : <li className="col-span-full rounded-card border border-line bg-white">{btn}</li>;
}
/** #249 '왜 나왔는지' — 제목·태그·폴더·설명·본문 중 검색어가 있는 곳 */
function MatchNote({ m }: { m?: MatchIn[] | null }) {
  if (!m?.length) return null;
  return <span className="shrink-0 text-[12px] text-ink-3" data-testid="lib-match-in">{m.map((x) => MATCH_LABEL[x]).join('·')}에서 찾음</span>;
}
type F = { id: string; folder: string; title: string; file_name: string; mime_type: string; size_bytes: number; tags: string[]; description: string | null;
  created_at: string; updated_at: string; created_by: string; created_by_name: string; has_text: boolean; text_error: string | null; text_tried_at: string | null; snippet: string | null;
  /** #249 검색에서 찾은 곳(title·tag·folder·desc·body) · 본문 밖에서도 찾았는지 */ match_in?: MatchIn[] | null; rel_meta?: boolean;
  organized_by: 'ai' | 'rule' | null; ai_confidence: number | null; needs_review: boolean; can_undo: boolean; level: string; organize_status: string | null; organize_error: string | null;
  /** #166 옮기지 않은 AI 제안 폴더·확인 필요 이유 · 정리 전 폴더 */ suggest_folder?: string | null; suggest_confidence?: number | null; organize_note?: string | null; prev_folder?: string | null;
  security: Sec; security_suggested: Sec | null; security_confirmed: boolean; effective_security: Sec;
  vision?: { caption?: string; scene?: string; kind?: string; text?: string; promo?: boolean; faces?: boolean; people?: number; error?: string } | null; // #235 ⓒ 마케팅 사진 AI 설명 · #615 ④ faces = 얼굴 나온 실사(촬영 동의 확인)
  /** 292차 #804·#814 회사 전체 · 팀 · 내 파일 */ scope?: Scope; team_id?: string | null; team_name?: string | null; space?: string;
  /** #197 회사 공통 전체 → 본사로 옮긴 자료 중 아직 기밀로 정하지 않은 것(대표·관리자·기밀 편집 권한자에게만) */ conf_cand?: boolean };
type Scope = 'company' | 'team' | 'mine';
type AttachPlan = { inFolder: number; others: { folder: string; n: number }[]; othersTotal: number; total: number; move: { teamId: string; name: string; n: number }[]; moveTotal: number; stay: number; gone: number };
const isAttachFolder = (c: string) => c === '업무 첨부' || c.startsWith('업무 첨부/');
type Fo = { folder: string; n: number; security: Sec; level: string };
/** #179 조직 폴더(맨 위 뿌리): 회사 공통 · 볼 수 있는 부서·팀(depth = 들여쓰기) · 내 파일 — key = company | team:<id> | mine */
type Root = { key: string; kind: Scope; id?: string; name: string; unit?: string; parentKey: string | null; depth: number; path: string; n: number; write: boolean; shared?: boolean;
  /** #244 A: 보는 사람(본문 크기 한 줄) · 짧은 표시('전 직원이 봄'·부서 이름·'나만') · 아래 부서·팀도 보기 켬 · 위 부서 자료를 보기만 */ who?: string; tag?: string; downView?: boolean; viewOnly?: boolean };
const ROOT_RE = /^(company|mine|team:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const rootIcon = (kind?: Scope) => (kind === 'mine' ? User : kind === 'team' ? Users : Building2);
type Data = { files: F[]; /** #249 본문에만 검색어가 있는 자료 수 */ bodyOnly?: number; folders: Fo[]; review: number; level: string; aiOrganize: boolean; confEdit: boolean; /** #221 자료 정리(폴더 만들기·옮기기·이름 바꾸기·새 문서) */ manage?: boolean; spaces?: string[]; spaceCounts?: Record<string, number>; myTeams?: { id: string; name: string }[];
  roots?: Root[]; root?: string | null;
  /** 12/01 '500개 넘어도': 필터에 맞는 전체 수 · 필터 칸 개수 · 폴더가 너무 커서 최근 50,000개 안에서만 거름 */ total?: number; facets?: LibFacets; capped?: boolean;
  /** #197 이 부서·팀 뿌리의 '기밀 후보' 수(폴더별) */ cand?: { total: number; folders: { folder: string; n: number }[] } };
const PAGE = 200; // 한 번에 받는 자료 수 — [더 보기]로 200개씩
const RANK: Record<string, number> = { none: 0, view: 1, edit: 2, delete: 3 };
const SEC: Record<Sec, { label: string; cls: string }> = {
  public: { label: '일반', cls: 'bg-green-50 text-green-700' }, internal: { label: '내부', cls: 'bg-slate-100 text-ink-2' }, confidential: { label: '기밀', cls: 'bg-red-50 text-red-700' } };
const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`);
const isImg = (f: F) => /^image\/(png|jpe?g|gif|webp)$/.test(f.mime_type);
/** #230 광고 참고 후보가 되는 사진(서버 PHOTO_MIME 과 같음) — 회사 공통·부서·팀 자료만, 기밀 제외 */
const adRefOk = (f: F) => /^image\/(png|jpe?g|webp)$/.test(f.mime_type) && f.scope !== 'mine' && f.effective_security !== 'confidential';
const isAdRef = (f: F) => f.tags.some((t) => t.replace(/\s+/g, '') === '광고참고');
/** #231 광고 참고 여러 장 표시에서 건너뛴 까닭(서버 kind) → 알림의 짧은 이름 */
const ADREF_SKIP: Record<string, string> = { faces: '얼굴 · 동의 확인', cand: '기밀 제안 미확인', word: '기밀 단어', conf: '기밀', type: '사진 아님', mine: '내 파일', skipmark: '쓰지않음', perm: '권한 없음' };
const isVid = (f: F) => /^video\//.test(f.mime_type); // 대표 10/21 02:00: 영상은 미리보기(첫 프레임)·브라우저 재생
// 10/19 워크인 문서(공동 편집): 저장 파일 없이 Yjs 상태로 — 열면 편집 화면, 내려받기는 .docx 내보내기
const isDoc = (f: F) => f.mime_type === 'application/x-workin-doc';
const openHref = (f: F) => (isDoc(f) ? `/library/doc/${f.id}` : `/api/library/${f.id}/download${isImg(f) || isVid(f) ? '?inline=1' : ''}`);
const parentOf = (p: string) => p.split('/').slice(0, -1).join('/');
const nameOf = (p: string) => p.split('/').pop() || '최상위';
const DRAG = 'application/x-workin-files';
const pref = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const setPref = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} };
/** #244 A: '올라갈 곳'·줄 표시에 쓰는 짧은 '보는 사람' */
const whoOf = (r: { kind: Scope; name: string; parentKey: string | null; shared?: boolean; downView?: boolean } | undefined, key: string) =>
  !r ? (key === 'mine' ? '나만' : key === 'company' ? '전 직원' : '')
    : r.kind === 'mine' ? '나만' : r.kind === 'company' || r.shared ? '전 직원' : `${r.name}${r.parentKey ? '·위 부서' : ' 구성원'}·대표·관리자${r.downView ? '·아래 부서(보기만)' : ''}`;
/** #244 A 3번: 자료 줄의 보는 범위(회사 전체 · 부서 이름 · 나만) */
function ScopeChip({ f }: { f: { scope?: Scope; team_name?: string | null } }) {
  const s = f.scope ?? 'company';
  return <span className={cx('inline-flex max-w-[10rem] shrink-0 items-center truncate rounded px-1.5 text-[12px] font-semibold', s === 'team' ? 'bg-sky-50 text-sky-800' : s === 'mine' ? 'bg-slate-800 text-white' : 'bg-green-50 text-green-700')}
    title={s === 'team' ? `${f.team_name ?? '부서·팀'} 자료 — 그 구성원과 위 부서·대표·관리자가 봄` : s === 'mine' ? '내 파일 — 나만 봄' : (f as F & { task_id?: string | null }).task_id ? '업무 첨부 — 그 업무를 볼 수 있는 사람만 봄' : `${COMPANY_ROOT_NAME} — 전 직원이 봄`} data-testid={`scope-${s}`}>
    {s === 'team' ? (f.team_name ?? '부서·팀') : s === 'mine' ? '나만' : (f as F & { task_id?: string | null }).task_id ? '업무 볼 사람만' : '회사 전체'}</span>;
}

/** #197 '기밀 후보' — 회사 공통 전체를 본사로 옮기며 붙인 표시(등급은 그대로, 대표가 정함) */
function CandBadge() {
  return <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-red-50 px-1.5 text-[12px] font-semibold text-red-700" title="회사 전체에서 옮겨 온 자료 — 기밀로 정할지 대표가 고릅니다" data-testid="conf-cand"><Lock className="size-3" />기밀 후보</span>;
}
function SecBadge({ s, suggested }: { s: Sec; suggested?: boolean }) {
  return <span className={cx('inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 text-[12px] font-semibold', SEC[s].cls)} data-testid="sec-badge" data-sec={s}>
    {s === 'confidential' && <Lock className="size-3" />}{SEC[s].label}{suggested && ' 제안'}</span>;
}

/** V9 회사 자료실 → V14 18번 폴더 탐색기: PC 왼쪽 폴더 나무 + 오른쪽 내용(경로·목록/격자·정렬), 휴대폰은 폴더를 눌러 들어감. 내용 영역 전체가 끌어 놓기 영역 */
export default function LibraryPage() {
  const { user, features } = useSession();
  const admin = user.role === 'owner' || user.role === 'admin';
  const sp = useSearchParams();
  const [cur, setCur] = useState(sp.get('folder') ?? '');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [review, setReview] = useState(false);
  // 대표 지시(10/18): 공간별 자료실(저장소는 하나) — 사이드바에서 온 공간이 기본, [전체]로 모두
  const [libSpace, setLibSpace] = useState(['work', 'sales', 'marketing', 'all'].includes(sp.get('space') ?? '') ? sp.get('space')! : 'work');
  // #179(대표 12/04 확정 A '자료실은 폴더 자체로 구분 — 공통·부서·팀별로만 조회'): 맨 위 뿌리 = 조직 폴더(회사 공통 · 부서·팀 · 내 파일). 292차의 범위 탭(전체·회사 전체·우리 팀·내 파일)을 대신함
  // 주소 ?root= 로 열기 · ?file= 로 오면 서버가 그 자료가 있는 뿌리를 알려 줌(null = 아직 모름) · 그 밖에는 회사 공통부터. 영업·마케팅 공간은 회사 공통 하나
  const hi = sp.get('file');
  const rootsOn = libSpace === 'work' || libSpace === 'all';
  const [root, setRoot] = useState<string | null>(() => { const r = sp.get('root') ?? ({ company: 'company', mine: 'mine' } as Record<string, string>)[sp.get('scope') ?? ''] ?? ''; return ROOT_RE.test(r) ? r : sp.get('folder') !== null && !sp.get('file') ? 'company' : null; }); // #244 B 4번: 주소·기억이 없으면 서버가 고름(내 부서, 대표·관리자는 맨 위 부서) · 뿌리 없이 폴더만 짚은 예전 주소는 회사 전체 폴더
  const reqRoot = rootsOn ? root : 'company';
  // #189(대표 12/04 확정) 주요 자료 보관함: 조직 폴더 아래 '보관함' 묶음 — 주소 ?vault=<id>. 초대받은 사람만 내용을 봄(대표·관리자도 초대돼야 봄).
  // 마지막에 본 곳으로 기억하지 않는다(자료실을 열자마자 보관함 내용이 화면에 뜨지 않게)
  const [vault, setVault] = useState<string | null>(() => { const v = sp.get('vault') ?? ''; return VAULT_ID_RE.test(v) ? v : null; });
  const [vaultNew, setVaultNew] = useState(false);
  const [vaultLocked, setVaultLocked] = useState<LockedVault | null>(null);
  const vaults = useVaults(rootsOn);
  const vaultOn = rootsOn && !!vault;
  const vaultInfo = vaults.list.vaults.find((x) => x.id === vault);
  const [view, setView] = useState<'list' | 'grid'>('list');
  // 12/01 대표 '컴퓨터에서 정리하듯': 정렬 = 열(이름·수정한 날짜·유형·크기·올린 사람) + 방향, 필터 = 유형·수정한 날짜·올린 사람·크기·하위 폴더 포함
  const [sort, setSortState] = useState<Sort>({ key: 'name', dir: 'asc' });
  const setSort = (s: Sort) => { setSortState(s); setPref('wos_lib_sort', `${s.key}:${s.dir}`); };
  const [flt, setFlt] = useState<LibFilter>(NO_FILTER);
  // #249(데스크톱 12/08 15:20): 검색 중 기본은 '관련도'(qSort = null) — 검색 중에 열 머리·정렬을 고르면 그 정렬, 검색어를 지우면 원래 정렬(저장값)로
  const [qSort, setQSort] = useState<Sort | null>(null);
  const [bodyOpen, setBodyOpen] = useState(false);
  const [ready, setReady] = useState(false); // 저장된 정렬을 읽은 뒤에 한 번만 불러오기
  useEffect(() => {
    setView(pref('wos_lib_view', 'list') as 'list' | 'grid'); setSortState(parseSort(pref('wos_lib_sort', 'name')));
    // 대표 12/04: 자료실은 마지막에 본 조직 폴더에서 열림(주소로 폴더·자료·뿌리를 짚어 온 경우는 그 주소대로) — 없어졌거나 볼 수 없게 된 폴더면 아래 404 처리로 회사 공통
    if (!['root', 'scope', 'file', 'folder', 'vault'].some((k) => sp.get(k))) { const r = pref('wos_lib_root', ''); if (ROOT_RE.test(r)) setRoot(r); }
    setReady(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [recent, setRecent] = useState<Set<string>>(new Set()); // 방금 올린 파일은 AI 가 다른 폴더로 정리해도 이 화면에 남겨 "→ ○○로 정리됨 · 바꾸기"를 보여 준다
  // 12/01 대표 '500개 넘어도 되게': 서버가 지금 폴더(하위 포함이면 그 아래까지) 자료 전체에서 거르고 정렬해 200개씩 보냄 — [더 보기]로 이어 받기
  // #244 B 5번: 위 부서 사람이 부서·팀 뿌리에서 '아래 부서 자료 함께 보기'(검색 중에는 끔)
  const [withSub, setWithSub] = useState(false);
  const subOn = withSub && rootsOn && !!root?.startsWith('team:') && !query;
  const keyOf = (r: string | null) => JSON.stringify([libSpace, r, query, review, cur, subOn]);
  const baseKey = keyOf(reqRoot);
  useEffect(() => { if (!query) { setQSort(null); setBodyOpen(false); } }, [query]);
  const rel = !!query && !qSort;
  const listSort = query ? qSort : sort; // null = 관련도
  const listKey = JSON.stringify([baseKey, flt, sort, qSort]);
  const [more, setMore] = useState({ key: '', n: 1 });
  const pages = more.key === listKey ? more.n : 1; // 폴더·필터·정렬을 바꾸면 처음 200개부터
  // 검색은 볼 수 있는 뿌리 전체에서(all=1 — 줄에 어느 뿌리 자료인지 표시), 그 밖에는 지금 뿌리만
  const url = ready ? `/api/library?${new URLSearchParams({ limit: String(PAGE * pages), space: libSpace, roots: '1',
    ...(!reqRoot ? (hi ? { file: hi } : {}) : reqRoot.startsWith('team:') ? { scope: 'team', teamId: reqRoot.slice(5) } : { scope: reqRoot }),
    ...(query ? { q: query, ...(rootsOn ? { all: '1' } : {}) } : {}), ...(review ? { review: '1' } : {}), ...(subOn ? { sub: '1' } : {}), ...filterQuery(flt, listSort ?? sort), ...(rel ? { sort: 'rel' } : {}), ...(!query && !review ? { dir: cur } : {}), ...(recent.size ? { extra: [...recent].slice(-50).join(',') } : {}) })}` : null;
  const { data, error, loading, reload } = useApi<Data>(url);
  // 새 조건의 결과가 오기 전: 폴더가 바뀌었으면 빈 칸(이전 폴더 자료를 보이지 않게), 필터·정렬·더 보기만 바뀌었으면 흐리게
  const [shown, setShown] = useState({ url: '', base: '' });
  useEffect(() => { if (data && !loading && url) setShown({ url, base: baseKey }); }, [data, loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const stale = !!data && shown.url !== url;
  const staleBase = stale && shown.base !== baseKey;
  // #179: 서버가 알려 준 뿌리(?file= 로 온 자료가 있는 곳)를 받아 둠 — 같은 목록이라 깜박이지 않게 기준 키도 함께
  useEffect(() => { if (rootsOn && root === null && data?.root && shown.url === url) { setRoot(data.root); setShown((x) => ({ ...x, base: keyOf(data.root!) })); } }, [shown, root, data, url, rootsOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const hiSeen = useRef(hi);
  useEffect(() => { if (hi && hi !== hiSeen.current && !sp.get('root')) setRoot(null); hiSeen.current = hi; }, [hi]); // eslint-disable-line react-hooks/exhaustive-deps
  const roots = data?.roots ?? [];
  const curRoot = reqRoot ?? data?.root ?? 'company';
  const rootInfo = roots.find((r) => r.key === curRoot);
  // 대표 12/08(#251) "직원전체 파일은 비워둡니다 모든파일은 본사에만 보관합니다" — 업무 공간에 본사가 있으면 회사 전체에서는 올리기·새 문서·새 폴더를 숨기고 본사로 안내(영업·마케팅 공간 회사 공통은 그대로)
  const hqRoot = rootsOn ? roots.find((r) => r.kind === 'team' && r.unit === 'hq') : undefined;
  const hqOnly = !!hqRoot && curRoot === 'company' && !vaultOn;
  const rootName = rootInfo?.name ?? (curRoot === 'mine' ? '내 파일' : curRoot === 'company' ? COMPANY_ROOT_NAME : '부서·팀');
  const RootIcon = rootIcon(rootInfo?.kind ?? (curRoot === 'mine' ? 'mine' : curRoot === 'company' ? 'company' : 'team'));
  const pickRoot = (k: string) => {
    setVault(null);
    setRoot(k); setCur(''); setSel(new Set()); setReview(false); setQ(''); setQuery(''); setPref('wos_lib_root', k); setWithSub(false);
    try { history.replaceState(null, '', `/library?${new URLSearchParams({ ...(libSpace !== 'work' ? { space: libSpace } : {}), root: k })}`); } catch {}
  };
  // #244: 볼 수 없게 된 뿌리·보관함에서 나올 때 = 서버가 고른 기본(내 부서)으로
  const goHome = () => {
    setVault(null); setRoot(null); setCur(''); setSel(new Set()); setReview(false); setQ(''); setQuery(''); setPref('wos_lib_root', ''); setWithSub(false);
    try { history.replaceState(null, '', `/library${libSpace !== 'work' ? `?space=${libSpace}` : ''}`); } catch {}
  };
  const openVault = (id: string) => {
    setVault(id); setCur(''); setSel(new Set()); setReview(false); setQ(''); setQuery('');
    try { history.replaceState(null, '', `/library?${new URLSearchParams({ vault: id })}`); } catch {}
  };
  // 볼 수 없거나 없어진 부서·팀 뿌리(서버 404) → 기본(내 부서)으로
  useEffect(() => { if (error?.status === 404 && rootsOn && root?.startsWith('team:')) { toast.info('볼 수 없거나 없어진 부서·팀 자료실입니다 — 기본 자료실을 엽니다'); goHome(); } }, [error]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState('');
  const [edit, setEdit] = useState<F | null>(null);
  const [dlg, setDlg] = useState<null | { kind: 'new' | 'rename' | 'move' | 'doc'; value: string }>(null);
  const router = useRouter();
  const [permFolder, setPermFolder] = useState<string | null>(null);
  // #191 폴더 통째로 부서·팀으로 옮기기(대표·관리자) — 창 · 방금 옮긴 기록(되돌리기 띠) · #197 뿌리 전체(회사 공통 → 본사)·고른 자료(③)도 같은 창
  const [moveReq, setMoveReq] = useState<MoveReq | null>(null);
  const [lastMove, setLastMove] = useState<{ id: string; label: string; moved: number } | null>(null);
  const [preview, setPreview] = useState<any[] | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null); // #284 [폴더 올리기]
  const [treeResult, setTreeResult] = useState('');
  // #289 여러 개 올리는 중 [멈추기] — 지금 올리는 파일까지 마치고 멈춤
  const stopRef = useRef(false);
  const [running, setRunning] = useState<'' | 'on' | 'stopping'>('');
  const [native, setNative] = useState(true); // 앱(휴대폰)에서는 [폴더 올리기]를 숨김 — 첫 그림은 숨긴 채로
  useEffect(() => { setNative(isNativeApp()); }, []);
  // #615 ②(대표 10/25 '파일 상세에서 뒤로가기 단추가 없어 헤맴'): 사진·영상은 새 탭 대신 앱 안 보기창 — [← 목록]·뒤로가기로 닫히고, 목록의 폴더·스크롤·강조는 그대로
  const [viewer, setViewer] = useState<F | null>(null);
  useBackClose(!!viewer, () => setViewer(null), ['file', viewer?.id ?? '']);
  const scrolledTo = useRef<string | null>(null);
  useEffect(() => { if (!hi || !data || scrolledTo.current === hi) return; const el = document.querySelector(`[data-file="${hi}"]`); if (el) { scrolledTo.current = hi; el.scrollIntoView({ block: 'center' }); } }, [hi, data]);
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 100); return () => clearTimeout(t); }, [q]); // #293: 칸이 0.2초 묶어 보냄 → 합 0.3초 그대로
  useEffect(() => { setSel(new Set()); }, [cur, query, flt]); // 필터를 바꾸면 안 보이게 된 자료가 선택된 채 남지 않게
  useEffect(() => { if (review && data && !data.review) setReview(false); }, [review, data]); // 210차: 다 확인하면 '정리 필요' 보기에서 나옴
  const canUpload = RANK[data?.level ?? 'edit'] >= RANK.edit && (rootInfo ? rootInfo.write : true) && !hqOnly; // 부서·팀 뿌리는 그 구성원·대표·관리자만 올림(보기만 되는 뿌리는 단추를 숨김)

  // 폴더 나무: 보이는 폴더 + 그 상위 경로
  const folders = data && (!data.roots || (data.root ?? 'company') === curRoot) ? data.folders : []; // 뿌리를 바꾸는 동안 앞 뿌리의 폴더를 보이지 않게
  const allPaths = useMemo(() => {
    const s = new Set<string>();
    for (const f of folders) { const parts = f.folder.split('/').filter(Boolean); for (let i = 1; i <= parts.length; i++) s.add(parts.slice(0, i).join('/')); }
    return [...s].sort((a, b) => a.localeCompare(b, 'ko'));
  }, [folders]);
  const children = (p: string) => allPaths.filter((x) => parentOf(x) === p);
  const folderInfo = (p: string) => folders.find((f) => f.folder === p);
  const countUnder = (p: string) => folders.filter((f) => f.folder === p || f.folder.startsWith(p + '/')).reduce((a, f) => a + f.n, 0);
  const secOf = (p: string) => folderInfo(p)?.security ?? 'public';
  const candUnder = (p: string) => (data?.cand?.folders ?? []).filter((f) => f.folder === p || f.folder.startsWith(p + '/')).reduce((a, f) => a + f.n, 0);
  // 지금 폴더의 자료(하위 폴더 포함이면 그 아래까지) → 필터 → 정렬 = 서버가 해서 보낸 순서 그대로
  const files = staleBase ? [] : data?.files ?? [];
  // #249 C: 검색 '관련도' 순서에서 본문에만 검색어가 있는 자료는 아래 '본문에서 찾은 자료 N건'으로 묶음(접힘 기본 — 위에 자료가 없으면 펼침)
  const mainFiles = rel ? files.filter((f) => f.rel_meta !== false) : files;
  const bodyFiles = rel ? files.filter((f) => f.rel_meta === false) : [];
  const bodyShown = bodyOpen || !mainFiles.length;
  const bodyN = Math.max(data?.bodyOnly ?? 0, bodyFiles.length);
  const rowOf = (f: F) => <FileRow key={f.id} f={f} hi={hi === f.id} sel={sel.has(f.id)} onSel={() => toggle(f.id)} onDrag={dragFile(f)} user={user.id} admin={admin} manage={manage} canDelete={canDel(f)} confEdit={!!data?.confEdit} onView={isImg(f) || isVid(f) ? () => setViewer(f) : undefined}
                      showFolder={!!(query || review) || f.folder !== cur} showRoot={rootsOn} onEdit={() => setEdit({ ...f, tags: f.tags.join(', ') as never })} onRemove={() => remove([f.id])} onOrganize={(a) => organize(f, a)} onSec={(s) => patchSec(f, s)} onOpenFolder={() => { setQ(''); setCur(f.folder); }} onMoveOut={canMineMove && f.scope === 'mine' && f.created_by === user.id ? () => setMoveReq({ mode: 'ids', ids: [f.id], from: 'mine' }) : undefined} onCandClear={admin && f.team_id ? () => clearCand(f.team_id!, [f.id]) : undefined} onRetext={async () => { try { const r = await api<{ hasText: boolean; chars: number; error: string | null }>(`/api/library/${f.id}/retext`, { method: 'POST', body: {} }); toast[r.hasText ? 'ok' : 'error'](r.hasText ? `본문 ${r.chars.toLocaleString('ko-KR')}자 추출` : `추출 못 함 — ${r.error ?? '이유 모름'}`); reload(); } catch (e: any) { toast.error(e.message); } }} />;
  const cardOf = (f: F) => (
                      <li key={f.id} draggable={tidy} onDragStart={dragFile(f)} className={cx('group relative overflow-hidden rounded-card border bg-white shadow-card', sel.has(f.id) ? 'border-brand-600 ring-1 ring-brand-600' : 'border-line', hi === f.id && 'ring-2 ring-amber-400')}>
                        <input type="checkbox" checked={sel.has(f.id)} onChange={() => toggle(f.id)} className="absolute left-2 top-2 z-10" aria-label={`${f.title} 선택`} />
                        <a href={openHref(f)} target={isDoc(f) ? undefined : '_blank'} rel="noreferrer" className="flex aspect-[4/3] items-center justify-center bg-slate-50" onClick={(e) => { if (isImg(f) || isVid(f)) { e.preventDefault(); setViewer(f); } }} data-testid="library-grid-open">
                          {isImg(f) ? <img src={`/api/library/${f.id}/download?inline=1`} alt="" className="size-full object-contain" loading="lazy" /> : isVid(f) ? <MediaThumb src={`/api/library/${f.id}/download?inline=1`} mime={f.mime_type} className="size-full" /> : <FileIcon f={f} big />}
                        </a>
                        <div className="p-2"><div className="flex items-center gap-1 text-sm font-medium"><span className="min-w-0 flex-1 truncate">{f.title}</span>{rootsOn && <ScopeChip f={f} />}{f.conf_cand && <CandBadge />}{f.effective_security !== 'internal' && <SecBadge s={f.effective_security} />}</div>
                          {query && <div className="truncate"><MatchNote m={f.match_in} /></div>}
                          <div className="truncate text-[12px] text-ink-3">{kindLabel(f)} · {fmtSize(Number(f.size_bytes))} · {f.created_by_name}</div>
                          <div className="truncate text-[12px] tabular-nums text-ink-3" data-testid="lib-grid-date">{fmtModified(f.updated_at)}</div></div>
                      </li>
  );
  const sub = query || review ? [] : children(cur);
  const crumbs = cur ? cur.split('/').map((_, i, a) => a.slice(0, i + 1).join('/')) : [];

  // ---- 올리기 (현재 폴더 또는 놓은 폴더) ----
  const [prog, setProg] = useState<{ name: string; pct: number; error?: string; note?: string; onOpen?: () => void }[]>([]);
  // #179 올릴 곳 = 지금 보고 있는 뿌리·폴더(따로 고르지 않음) — 새 폴더·이름 바꾸기·새 문서도 지금 뿌리. 검색 결과(여러 뿌리가 섞임)에서 옮기면 자료마다 제 뿌리 안에서 폴더만 바뀜
  const destOf = (v: string) => (v.startsWith('team:') ? { scope: 'team' as const, teamId: v.slice(5) } : v === 'mine' ? { scope: 'mine' as const } : {});
  const scopeBody = rootsOn ? destOf(curRoot) : {};
  // #191·#197 다른 뿌리로 옮기기(폴더 통째로·회사 공통 전체·고른 자료) — 대표·관리자, 회사 공통·부서·팀 뿌리에서, 옮길 다른 뿌리가 있을 때
  const manage = !!data?.manage; // #221(대표 12/05): '올리기'는 파일 올리기만 — 폴더 만들기·옮기기·이름 바꾸기·새 문서·AI 정리 확인은 '자료 정리'
  const tidy = manage || (curRoot === 'mine' && !query); // 내 파일(나만 보는 곳)은 자기 정리
  const canDel = (f: F) => RANK[f.level] >= RANK.delete || (f.scope === 'mine' && f.created_by === user.id); // 지우기 = 삭제 단계(올리기로는 못 지움) · 내 파일은 자기 것
  const canRootMove = admin && manage && rootsOn && !vaultOn && !query && !review && (curRoot === 'company' || curRoot.startsWith('team:')) && roots.some((r) => r.kind !== 'mine' && r.key !== curRoot);
  // #287(대표 12/10 "내 파일에서 본사파일로 옮기려고 할 때 방법이 보이지 않습니다"): 내 파일 → 내가 올릴 수 있는 본사·부서·팀(누구나 자기 자료만)
  const mineTargets = roots.filter((r) => r.kind !== 'mine' && r.write && !r.viewOnly);
  const canMineMove = rootsOn && !vaultOn && !review && mineTargets.length > 0;
  /** 끌어 놓기: 자료를 왼쪽 '조직 폴더'의 다른 뿌리 위에 놓으면 옮기기 창(받는 곳을 미리 골라 둠) */
  const rootDrop = (r: Root) => {
    const ok = !query && r.key !== curRoot && (curRoot === 'mine' ? canMineMove && mineTargets.some((x) => x.key === r.key) : canRootMove && r.kind !== 'mine');
    return ok ? {
      onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); (e.currentTarget as HTMLElement).dataset.over = '1'; } },
      onDragLeave: (e: React.DragEvent) => { delete (e.currentTarget as HTMLElement).dataset.over; },
      onDrop: (e: React.DragEvent) => {
        delete (e.currentTarget as HTMLElement).dataset.over;
        const ids = e.dataTransfer.getData(DRAG); if (!ids) return;
        e.preventDefault(); setMoveReq({ mode: 'ids', ids: JSON.parse(ids), to: r.key, ...(curRoot === 'mine' ? { from: 'mine' } : {}) });
      },
    } : {};
  };
  // #244 C 8번: 대표·관리자가 부서·팀마다 '아래 부서·팀도 이 자료 보기'(기본 끔 · 보기만 · 기밀 제외 · 변경 기록)
  async function setDownView(r: Root, on: boolean) {
    if (!confirm(on ? `"${r.name}" 자료를 아래 부서·팀 사람도 보게 할까요?\n\n· 보기만 됩니다(고치기·지우기·옮기기 안 됨)\n· 기밀 등급 자료·기밀 폴더는 빠집니다\n· 내 파일·보관함·격리된 팀은 그대로입니다\n· 바꾼 기록이 남습니다` : `"${r.name}" 자료를 아래 부서·팀 사람이 더는 못 보게 할까요?`)) return;
    try { const x = await api<{ changed: boolean; lowerPeople: number }>('/api/library/down-view', { method: 'PUT', body: { teamId: r.id, on } });
      toast.ok(on ? `켰습니다 — 아래 부서·팀 ${x.lowerPeople}명이 보기만 할 수 있습니다` : '껐습니다'); reload(); } catch (e: any) { toast.error(e.message); }
  }
  // #244 D 12번: 회사 전체의 업무 첨부를 그 업무의 부서 폴더로 옮기는 안(숫자만 · 옮기기는 대표 결정 뒤)
  const plan = useApi<AttachPlan>(admin && rootsOn && curRoot === 'company' && !cur && !query && !review ? '/api/library/attach-plan' : null);
  const here = cur ? `${rootName} / ${cur}` : rootName;
  const whoShort = whoOf(rootInfo, curRoot);
  // #244 후속(데스크톱 12/08 가): '업무 첨부' 폴더 안 자료는 그 업무를 볼 수 있는 사람만 봄 — 폴더 카드·올라갈 곳 표시가 줄 표시와 어긋나지 않게
  const whoHere = whoShort && isAttachFolder(cur) ? `업무 볼 사람만(직접 올린 것은 ${whoShort})` : whoShort;
  // 자료 고치기 창에서 옮길 수 있는 부서·팀 = 내가 올릴 수 있는 뿌리(구성원 · 대표·관리자는 전부) — 영업·마케팅 공간처럼 뿌리 목록이 없으면 내 팀
  const moveTeams: { id: string; path: string }[] = roots.some((r) => r.kind === 'team') ? roots.filter((r) => r.kind === 'team' && r.write).map((r) => ({ id: r.id!, path: r.path })) : (data?.myTeams ?? []).map((t) => ({ id: t.id, path: t.name }));
  async function upload(list0: FileList | File[] | null, folder = cur) {
    if (!list0 || !list0.length || !canUpload) return; // 올릴 수 없는 곳(본사가 있는 회사 전체 등)은 끌어 놓기·붙여 넣기도 막음
    // #284: 빈 파일·폴더(브라우저가 크기 0 항목으로 넘김)는 서버의 알 수 없는 거절 대신 여기서 빼고 알림
    const all0 = Array.from(list0); const all = all0.filter((f) => f.size > 0);
    if (all.length < all0.length) toast.info(`빈 파일·폴더 ${all0.length - all.length}개는 뺐습니다 — 폴더째 올리려면 폴더를 끌어 놓거나 [폴더 올리기]를 쓰세요`);
    if (!all.length) return;
    const list = all.slice(0, PICK_MAX); // 379차 #1003: 한 번에 200개(메신저와 같게)
    if (all.length > list.length) toast.info(`한 번에 ${PICK_MAX}개까지 올립니다 — 나머지 ${all.length - list.length}개는 다시 골라 주세요`);
    await runUpload(list.map((file) => ({ file, folder })), folder);
  }
  /** #284 폴더째 올리기 — 놓은·연 폴더 아래에 고른 폴더 이름과 하위 구조를 그대로. 같은 파일은 묻지 않고 건너뜀, 끝에 한 줄 결과 */
  async function uploadTree(t0: Promise<PickedTree> | PickedTree, base = cur) {
    if (!canUpload) return;
    setBusy('폴더 읽는 중…');
    let t: PickedTree;
    try { t = await t0; } catch (e: any) { setBusy(''); toast.error(`폴더를 읽지 못했습니다 — ${e?.message ?? '이유 모름'}`); return; }
    setBusy(''); if (dirRef.current) dirRef.current.value = '';
    const items = t.files.map(({ file, dir }) => ({ file, folder: [base, dir].filter(Boolean).join('/') }));
    const tooLong = items.filter((x) => x.folder.length > 200);
    const ok = items.filter((x) => x.folder.length <= 200);
    const fails = [...t.failed, ...tooLong.map((x) => ({ name: `${x.folder}/${x.file.name}`, reason: '폴더 경로가 너무 김(200자)' }))];
    if (!ok.length) { toast.error(`올릴 파일이 없습니다${t.junk ? ` — 빈 파일·임시 파일 ${t.junk}개는 건너뜀` : ''}${fails.length ? ` · ${fails.length}개 실패(${fails[0].reason})` : ''}`); return; }
    const tops = [...new Set(t.files.map((x) => x.dir.split('/')[0]).filter(Boolean))];
    const dest = `${rootName}${base ? ` / ${base}` : ''}`;
    // #289(데스크톱 12/10): 프로그램 폴더가 섞여 로그 등 문서가 아닌 파일이 수백 개 딸려 옴 — 올리기 전에 묻고 기본은 빼기
    const pick = programPicks(ok.map((x) => ({ name: x.file.name, dir: x.folder }))); // #289-2: 프로그램 폴더 안 .xml·.wav 도
    const progs = pick.filter(Boolean);
    let left: { file: File; folder: string; program?: boolean }[] = ok;
    if (progs.length) {
      const sum = programSummary(progs);
      if (await askConfirm(`고른 폴더 안에 문서·사진·영상이 아닌 프로그램·시스템 파일이 ${progs.length.toLocaleString('ko-KR')}개 있습니다(${sum}).\n이 파일은 빼고 올릴까요?`, { title: '문서가 아닌 파일', ok: '빼고 올리기' })) left = ok.filter((_, i) => !pick[i]);
      else if (!(await askConfirm(`프로그램·시스템 파일 ${progs.length.toLocaleString('ko-KR')}개까지 모두 올릴까요? (이 파일들은 AI 정리를 하지 않습니다)`, { title: '모두 올리기', ok: '모두 올리기' }))) return;
      else left = ok.map((x, i) => (pick[i] ? { ...x, program: true } : x));
      if (!left.length) { toast.info(`올릴 문서가 없습니다 — 프로그램·시스템 파일 ${progs.length}개는 뺐습니다`); return; }
    }
    const progOut = ok.length - left.length;
    if (left.length > PICK_MAX && !(await askConfirm(`"${tops.join('", "') || '고른 폴더'}" 안 파일 ${left.length.toLocaleString('ko-KR')}개를 "${dest}" 아래에 폴더 구조 그대로 올립니다${t.junk ? `(빈 파일·임시 파일 ${t.junk}개는 건너뜀)` : ''}. 시간이 걸리니 끝날 때까지 이 화면을 닫지 마세요. 계속할까요?`, { title: '폴더째 올리기', ok: '올리기' }))) return;
    await runUpload(left, base, { tree: true, junk: t.junk, progOut, fails, open: tops.length === 1 ? [base, tops[0]].filter(Boolean).join('/') : base });
  }
  async function runUpload(list: { file: File; folder: string; program?: boolean }[], folder: string, tree?: { tree: true; junk: number; progOut?: number; fails: { name: string; reason: string }[]; open: string }) {
    setProg(list.map((x) => ({ name: tree ? `${x.folder}/${x.file.name}` : x.file.name, pct: 0 })));
    const upd = (i: number, patch: Partial<{ pct: number; error: string; note: string; onOpen: () => void }>) => setProg((x) => x.map((y, j) => (j === i ? { ...y, ...patch } : y)));
    let ok = 0, dup = 0, stopped = 0;
    stopRef.current = false; setRunning(list.length > 1 ? 'on' : '');
    const fails = [...(tree?.fails ?? [])];
    const went: Record<string, number> = {}; // V14 32-보정: 여러 개면 "5개 정리: 근로계약 3 · 업무 보고 2"
    for (const [n, { file, folder: to, program }] of list.entries()) {
      if (stopRef.current) { // #289 [멈추기]
        stopped = list.length - n;
        for (let k = n; k < list.length; k++) upd(k, { error: '멈춤(멈추기 누름)' });
        break;
      }
      setBusy(`${list.length > 1 ? `${n + 1}/${list.length} ` : ''}${file.name} 올리는 중…`);
      try {
        const meta = { fileName: file.name, mimeType: file.type || 'application/octet-stream', size: file.size, folder: to, contentHash: await fileHash(file), space: libSpace === 'all' ? 'work' : libSpace, ...scopeBody };
        let skipped = false;
        const r = await api('/api/library', { body: meta }).catch(async (e: any) => {
          if (e.code === 'duplicate' && tree) { skipped = true; return null; } // #284 폴더째: 같은 내용 파일은 묻지 않고 건너뜀
          if (e.code !== 'duplicate' || !confirm(`${e.message}\n그래도 한 번 더 올릴까요?`)) throw e;
          return api('/api/library', { body: { ...meta, allowDuplicate: true } });
        });
        if (skipped || !r) { dup++; upd(n, { pct: 100, note: '이미 있음 — 건너뜀' }); continue; }
        // 210차 #619: 영상은 장면 사진 2장(처음 쪽·가운데)으로 무엇을 찍었는지 보고 정리 — 올리는 동안 뽑음, 영상 자체는 AI 에 안 보냄
        const shots = /^video\//.test(file.type) ? import('@/components/videoDigest').then((m) => m.twoFrames(file)).catch(() => [] as string[]) : null;
        await putFile(r.upload, file, (pct) => upd(n, { pct }));
        setBusy(`${list.length > 1 ? `${n + 1}/${list.length} ` : ''}${file.name} AI 정리 중…`);
        const frames = (await shots) ?? [];
        const c = await api(`/api/library/${r.id}/complete`, { body: { ...(frames.length ? { frames } : {}), ...(program ? { program: true } : {}) } }); // #289-2 프로그램 폴더 안 .xml 등
        setRecent((s) => new Set(s).add(r.id));
        const dest = c.organized?.folder ?? to;
        const open = () => { setQ(''); setReview(false); setCur(dest); history.replaceState(null, '', `/library?folder=${encodeURIComponent(dest)}&file=${r.id}${curRoot !== 'company' ? `&root=${curRoot}` : ''}`); };
        if (c.organized?.by === 'ai' && c.organized?.note) { // #166: 확신 낮음·사진이 문서 폴더 등 — 옮기지 않았거나 확인 필요
          upd(n, { pct: 100, note: `${dest || '최상위'}에 둠 · 확인 필요 — ${c.organized.note}${c.organized.suggestFolder ? ` (AI 제안: ${c.organized.suggestFolder})` : ''}`, onOpen: open });
          if (list.length === 1) toast.info(`${file.name}: ${c.organized.note} — '정리 필요'에서 확인하세요`);
        } else if (c.organized?.by === 'ai' && !tree) {
          went[dest || '최상위'] = (went[dest || '최상위'] ?? 0) + 1;
          if (list.length === 1) toast.ok(`${file.name} → ${dest || '최상위'} 으로 정리했어요`, { label: '열기', run: open });
          upd(n, { pct: 100, note: `→ ${dest || '최상위'} 으로 정리했어요`, onOpen: open });
        } else {
          if (c.organized?.error && !tree) toast.error(`AI 정리 못 함 — ${c.organized.error} (파일명 규칙으로 정리)`);
          upd(n, { pct: 100, note: c.skipped ? `→ ${dest || '최상위'} · AI 정리 안 함(프로그램 파일)` : c.organized?.error ? undefined : `→ ${dest || '최상위'}` });
        }
        ok++;
      } catch (e: any) {
        upd(n, { error: e.message });
        if (!tree) { toast.error(`${file.name}: ${e.message}`); continue; }
        fails.push({ name: `${to}/${file.name}`, reason: e.message });
        if (e.status === 403 || e.status === 401) { // 권한 없음(회사 전체 뿌리 등) — 나머지도 같으니 멈춤
          for (let k = n + 1; k < list.length; k++) upd(k, { error: '멈춤' });
          fails.push(...list.slice(n + 1).map((x) => ({ name: `${x.folder}/${x.file.name}`, reason: '멈춤' })));
          break;
        }
      }
    }
    setBusy(''); setRunning(''); if (fileRef.current) fileRef.current.value = '';
    if (tree) {
      const reasons = [...new Set(fails.filter((f) => f.reason !== '멈춤').map((f) => f.reason))];
      const msg = [`${ok}개 올림`, dup && `${dup}개 이미 있음`, tree.junk && `${tree.junk}개 건너뜀(빈 파일·임시 파일)`, tree.progOut && `${tree.progOut}개 뺌(프로그램·시스템 파일)`, stopped && `${stopped}개 안 올림(멈춤)`, fails.length && `${fails.length}개 실패(${reasons.slice(0, 2).join(' · ') || '이유 모름'})`].filter(Boolean).join(' · ');
      const openIt = { label: '열기', run: () => { setQ(''); setReview(false); setCur(tree.open); } };
      if (fails.length) toast.error(msg); else toast.ok(msg, ok ? openIt : undefined);
      setTreeResult(msg);
      if (!fails.length) setTimeout(() => setProg([]), 8000);
      reload(); return;
    }
    if (stopped) toast.info(`멈췄습니다 — ${ok}개 올림 · ${stopped}개는 올리지 않음`);
    const kinds = Object.entries(went).sort((a, b) => b[1] - a[1]);
    if (list.length > 1 && kinds.length) toast.ok(`${ok}개 정리: ${kinds.slice(0, 4).map(([k, n]) => `${nameOf(k)} ${n}`).join(' · ')}`, { label: '열기', run: () => { setQ(''); setReview(false); setCur(kinds[0][0] === '최상위' ? '' : kinds[0][0]); } });
    else if (ok && list.length > 1) toast.ok(`${ok}개 올렸습니다${folder ? ` — ${folder}` : ''}`);
    if (ok === list.length) setTimeout(() => setProg([]), kinds.length ? 8000 : 1500); // 어디로 갔는지 읽을 시간
    reload();
  }
  // ---- 옮기기 (파일을 폴더 위에 끌어 놓기 / 여러 개 선택) ----
  async function move(ids: string[], folder: string) {
    try {
      const r = await api('/api/library/move', { body: { ids, folder, ...(query ? {} : scopeBody) } });
      toast.ok(`${r.moved}개를 "${folder || '최상위'}"로 옮겼습니다`);
      if (r.skipped.length) toast.error(`${r.skipped.length}개는 못 옮김: ${r.skipped[0].reason}`);
      setSel(new Set()); reload();
    } catch (e: any) { toast.error(e.message); }
  }
  const dropProps = (folder: string) => ({
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG) || e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); (e.currentTarget as HTMLElement).dataset.over = '1'; } },
    onDragLeave: (e: React.DragEvent) => { delete (e.currentTarget as HTMLElement).dataset.over; },
    onDrop: (e: React.DragEvent) => {
      delete (e.currentTarget as HTMLElement).dataset.over;
      const ids = e.dataTransfer.getData(DRAG);
      if (ids) { e.preventDefault(); e.stopPropagation(); if (tidy) move(JSON.parse(ids), folder); return; }
      if (e.dataTransfer.files?.length) {
        e.preventDefault(); e.stopPropagation();
        const tree = canUpload ? droppedTree(e.dataTransfer) : null; // #284 폴더를 놓으면 그 폴더 아래에 구조 그대로
        if (tree) uploadTree(tree, folder); else upload(e.dataTransfer.files, folder); // 폴더 위에 놓으면 그 폴더에 고정
      }
    },
  });
  const dragFile = (f: F) => (e: React.DragEvent) => {
    if (!tidy) { e.preventDefault(); return; }
    const ids = sel.has(f.id) ? [...sel] : [f.id];
    e.dataTransfer.setData(DRAG, JSON.stringify(ids)); e.dataTransfer.effectAllowed = 'move';
  };
  // ---- 폴더 만들기·이름 바꾸기·삭제 ----
  async function folderDialog(e: React.FormEvent) {
    e.preventDefault(); if (!dlg) return;
    const v = dlg.value.trim().replace(/^\/+|\/+$/g, '');
    try {
      if (dlg.kind === 'new') { const p = cur ? `${cur}/${v}` : v; await api('/api/library/folders', { body: { path: p, ...scopeBody } }); setCur(p); }
      if (dlg.kind === 'rename') { const to = parentOf(cur) ? `${parentOf(cur)}/${v}` : v; const r = await api('/api/library/folders', { method: 'PATCH', body: { from: cur, to, ...scopeBody } }); setCur(to); toast.ok(`이름을 바꿨습니다 (자료 ${r.moved}개)`); }
      if (dlg.kind === 'move') await move([...sel], v);
      if (dlg.kind === 'doc') { const r = await api('/api/library/docs', { body: { title: dlg.value.trim(), folder: cur, space: libSpace === 'all' ? 'work' : libSpace, ...scopeBody } }); setDlg(null); router.push(r.link); return; }
      setDlg(null); reload();
    } catch (er: any) { toast.error(er.message); }
  }
  async function undoFolderMove(id: string) {
    try {
      const r = await api<{ restored: number; skipped: number }>(`/api/library/folder-move/${id}/undo`, { body: {} });
      toast.ok(r.skipped ? `되돌렸습니다 — ${r.restored}개(그 뒤 다른 곳으로 옮긴 ${r.skipped}개는 그대로)` : `되돌렸습니다 — ${r.restored}개`);
      setLastMove((x) => (x?.id === id ? null : x)); reload();
    } catch (e: any) { toast.error(e.message); }
  }
  /** #197 '기밀 후보' 표시 지우기 — 이 부서·팀 전체 또는 자료 하나 */
  async function clearCand(team: string, ids?: string[]) {
    if (!ids && !confirm('이 부서·팀 자료의 \'기밀 후보\' 표시를 모두 지울까요? (등급은 그대로)')) return;
    try { const r = await api<{ cleared: number }>('/api/library/conf-candidates', { body: { team, ...(ids ? { ids } : {}) } }); toast.ok(`'기밀 후보' 표시를 지웠습니다 — ${r.cleared}개`); reload(); } catch (e: any) { toast.error(e.message); }
  }
  async function deleteFolder() {
    if (!confirm(`"${cur}" 폴더를 지울까요?`)) return;
    try { await api('/api/library/folders', { method: 'DELETE', body: { path: cur, ...scopeBody } }); setCur(parentOf(cur)); reload(); toast.ok('폴더를 지웠습니다'); }
    catch (e: any) {
      if (e.code !== 'not_empty') { toast.error(e.message); return; }
      // #289(데스크톱 12/10): 폴더째 올리기로 잘못 올라온 폴더 — 안 자료까지 한 번에 휴지통으로(지운 직후 [되돌리기])
      if (!(await askConfirm(`${e.message.replace(/\. 먼저 옮기거나 지우세요$/, '')}.\n하위 폴더까지 안 자료를 모두 지우고 폴더도 지울까요? 지운 직후에는 [되돌리기]로 되살릴 수 있습니다.`, { title: '폴더째 지우기', ok: '모두 지우기', danger: true }))) return;
      await trashFolder(cur);
    }
  }
  async function trashFolder(path: string) {
    const ids: string[] = []; let skipped = 0, reason = '', folderError = '';
    setBusy(`"${nameOf(path)}" 폴더 지우는 중…`);
    try {
      for (let round = 0; round < 40; round++) { // 한 번에 500개씩
        const r = await api<{ ok: boolean; ids?: string[]; skippedCount?: number; skipped?: { reason: string }[]; left?: number; trashed?: number; folderError?: string }>('/api/library/folders', { method: 'DELETE', body: { path, ...scopeBody, withFiles: true } });
        ids.push(...(r.ids ?? [])); skipped = r.skippedCount ?? 0; reason = r.skipped?.[0]?.reason ?? '';
        setBusy(`"${nameOf(path)}" 폴더 지우는 중… ${ids.length}개`);
        folderError = r.folderError ?? '';
        if (r.ok || !r.trashed || skipped || folderError) break;
      }
    } catch (e: any) { toast.error(e.message); }
    setBusy('');
    const undo = ids.length ? { label: '되돌리기', run: async () => {
      try { let n = 0; for (let k = 0; k < ids.length; k += 500) n += (await api<{ restored: number }>('/api/library/restore', { body: { ids: ids.slice(k, k + 500) } })).restored; toast.ok(`${n}개를 되살렸습니다`); reload(); } catch (e: any) { toast.error(e.message); }
    } } : undefined;
    if (skipped || folderError) toast.info(`${ids.length}개 지움 · ${skipped ? `${skipped}개는 못 지움(${reason})` : folderError} — 폴더는 남겨 두었습니다`, undo);
    else { toast.ok(`"${nameOf(path)}" 폴더와 자료 ${ids.length}개를 지웠습니다`, undo); setCur(parentOf(path)); }
    reload();
  }
  async function setFolderSec(security: string) {
    try { await api('/api/library/folder-security', { method: 'PUT', body: { folder: cur, security: security || null } }); reload(); toast.ok('폴더 등급을 바꿨습니다'); } catch (e: any) { toast.error(e.message); }
  }
  // ---- 파일 ----
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!edit) return;
    try {
      await api(`/api/library/${edit.id}`, { method: 'PATCH', body: { title: edit.title, folder: edit.folder, description: edit.description || null, security: edit.security,
        tags: String(edit.tags).split(/[,\s]+/).map((t) => t.replace(/^#/, '')).filter(Boolean), ...(edit.scope ? { scope: edit.scope, ...(edit.scope === 'team' && edit.team_id ? { teamId: edit.team_id } : {}) } : {}) } });
      setEdit(null); reload(); toast.ok('저장했습니다');
    } catch (e: any) { toast.error(e.message); }
  }
  async function patchSec(f: F, security: Sec) {
    try { await api(`/api/library/${f.id}`, { method: 'PATCH', body: { security } }); reload(); toast.ok(security === 'confidential' ? '기밀로 정했습니다' : '등급을 확인했습니다'); } catch (e: any) { toast.error(e.message); }
  }
  // #288(대표 12/10 '기존 파일명 그대로'): 고른 자료 제목을 파일 이름(확장자 뺌)으로
  const fileTitle = (n: string) => (n.replace(/\.[^.]+$/, '') || n).slice(0, 200);
  const titleChanged = (f: F) => (RANK[f.level] >= RANK.edit || (f.scope === 'mine' && f.created_by === user.id)) && f.title !== fileTitle(f.file_name);
  async function resetTitles(ids: string[]) {
    try { const r = await api<{ reset: number; same: number; denied: number }>('/api/library/reset-titles', { body: { ids } }); toast.ok(`제목 ${r.reset}개를 파일 이름으로 되돌렸습니다${r.denied ? ` · 권한 없어 ${r.denied}개 건너뜀` : ''}`); setSel(new Set()); reload(); }
    catch (e: any) { toast.error(e.message); }
  }
  async function remove(ids: string[]) {
    if (!confirm(ids.length > 1 ? `${ids.length}개 자료를 지울까요?` : '이 자료를 지울까요? (이미 업무에 첨부한 파일은 그대로 남습니다)')) return;
    let ok = 0;
    for (const id of ids) { try { await api(`/api/library/${id}`, { method: 'DELETE' }); ok++; } catch (e: any) { toast.error(e.message); } }
    if (ok) toast.ok(`${ok}개 지웠습니다`);
    setSel(new Set()); reload();
  }
  async function organize(f: F, action: 'undo' | 'redo' | 'accept') {
    try {
      const frames = action === 'redo' && isVid(f) ? await (await import('@/components/videoDigest')).twoFrames(`/api/library/${f.id}/download?inline=1`) : []; // 210차: 영상은 장면 사진 2장(못 읽으면 없이)
      await api(`/api/library/${f.id}/organize`, { body: { action, ...(frames.length ? { frames } : {}) } }); reload();
      toast.ok(action === 'undo' ? '정리 전으로 되돌렸습니다' : action === 'accept' ? `AI 제안대로 ${f.suggest_folder || '최상위'}(으)로 옮겼습니다` : '다시 정리했습니다');
    } catch (e: any) { toast.error(e.message); }
  }
  // #230(데스크톱 12/05): 고른 사진 여러 장에 '광고참고' 표시 넣기·빼기 — AI 생성 사진의 현장 참고로 먼저 쓰임
  /** #231 보완 2)(데스크톱 12/05): 고른 것 중 화면에서 먼저 거른 자료 — 사진 아님 · 내 파일·기밀(서버로 보내지 않음) */
  function adRefPre(list: F[]) {
    const nonPhoto = list.filter((f) => !/^image\/(png|jpe?g|webp)$/.test(f.mime_type)).length;
    return { nonPhoto, other: list.filter((f) => !adRefOk(f)).length - nonPhoto };
  }
  async function adRef(ids: string[], on: boolean, pre: { nonPhoto: number; other: number } = { nonPhoto: 0, other: 0 }) {
    const preNote = [pre.nonPhoto ? `사진이 아닌 자료 ${pre.nonPhoto}개는 건너뜀` : '', pre.other ? `내 파일·기밀 ${pre.other}개도 건너뜀` : ''].filter(Boolean).join(' · ');
    try {
      const r = await api<{ done: number; skipped: { id: string; kind?: string; reason: string }[] }>('/api/library/ad-ref', { body: { ids, on } });
      if (r.done) toast.ok(`${on ? `${r.done}장을 광고 참고로 표시했습니다` : `${r.done}장의 광고 참고 표시를 뺐습니다`}${preNote ? ` · ${preNote}` : ''}`);
      else if (preNote && !r.skipped.length) toast.error(preNote);
      if (r.skipped.length) { // #231 빠진 장수를 까닭별로 — 한 가지 까닭이면 그 안내도
        const by = new Map<string, number>();
        for (const s of r.skipped) { const k = ADREF_SKIP[s.kind ?? 'perm'] ?? '그 밖'; by.set(k, (by.get(k) ?? 0) + 1); }
        toast.error(`${r.skipped.length}장은 뺐습니다(${[...by].map(([k, n]) => `${k} ${n}장`).join(' · ')})${by.size === 1 ? `: ${r.skipped[0].reason}` : ''}${!r.done && preNote ? ` · ${preNote}` : ''}`);
      }
      setSel(new Set()); reload();
    } catch (e: any) { toast.error(e.message); }
  }
  // 210차 #619: '정리 필요' 묶어서 확인 — 폴더·태그가 맞으면 그대로 확인 표시(틀리면 [옮기기] → 회사 학습 예시로 남음)
  async function approve(ids: string[]) {
    let ok = 0;
    for (const id of ids) { try { await api(`/api/library/${id}`, { method: 'PATCH', body: {} }); ok++; } catch (e: any) { toast.error(e.message); } }
    if (ok) toast.ok(`${ok}개 정리를 확인했습니다`);
    setSel(new Set()); reload();
  }
  // ---- 관리자 전체 정리: 미리보기 → 고른 것만 적용 ----
  const [allBusy, setAllBusy] = useState('');
  async function previewAll() {
    const out: any[] = [];
    try {
      for (let i = 0; i < 5; i++) {
        setAllBusy(`미리보기 만드는 중… ${out.length}개`);
        const r = await api('/api/library/organize-all', { body: { preview: true } });
        out.push(...r.preview);
        if (r.preview.length < 10) break;
      }
      if (!out.length) toast.ok('정리할 파일이 없습니다'); else { setPreviewMode('all'); setPreview(out.map((p) => ({ ...p, on: true }))); }
    } catch (e: any) { toast.error(e.message); } finally { setAllBusy(''); }
  }
  async function applyPreview() {
    const reMode = previewMode === 'review';
    try {
      const r = await api('/api/library/organize-all', { body: { apply: preview!.filter((p) => p.on).map((p) => p.id), ...(reMode ? { confirmed: true } : {}) } });
      setPreview(null); reload();
      if (reMode && r.ids?.length) { setLastApplied(r.ids); toast.ok(`${r.applied}개 확인 · ${r.moved}개 옮겼습니다`, { label: '되돌리기', run: () => undoReclass(r.ids) }); }
      else toast.ok(`${r.applied}개 적용했습니다`);
    } catch (e: any) { toast.error(e.message); }
  }
  // ---- #166(대표 12/03 '자료실 전체 정리 검수'): 정리 필요 다시 분류 — 비용 먼저 → AI 제안(옮기지 않음) → 바꾸기 전 → 후 목록 → 고른 것만 → 한 번에 되돌리기 ----
  const [previewMode, setPreviewMode] = useState<'all' | 'review'>('all');
  const [reclass, setReclass] = useState<{ total: number; todo: number; ready: number; perUsd: number; maxUsd: number | null; samples: number; estUsd: number; perKrw: number; estKrw: number } | null>(null);
  const [reBusy, setReBusy] = useState('');
  const [lastApplied, setLastApplied] = useState<string[] | null>(null);
  async function reclassEstimate() {
    try { setReclass(await api('/api/library/organize-all', { body: { review: 'estimate' } })); } catch (e: any) { toast.error(e.message); }
  }
  async function reclassRun() {
    const todo = reclass?.todo ?? 0;
    try {
      let left = todo;
      for (let i = 0; i < 120 && left > 0; i++) {
        setReBusy(`AI 제안 만드는 중… ${todo - left}/${todo}`);
        const r = await api('/api/library/organize-all', { body: { review: 'run' } });
        left = r.left; if (!r.done) break;
      }
      setReBusy('목록 만드는 중…');
      const l = await api('/api/library/organize-all', { body: { review: 'list' } });
      setReclass(null);
      const moved = (p: any) => (p.folder ?? '') !== (p.from?.folder ?? '');
      const items = [...l.items].sort((a: any, b: any) => Number(moved(b)) - Number(moved(a)) || b.confidence - a.confidence);
      if (!items.length) toast.ok('다시 분류할 자료가 없습니다');
      else { setPreviewMode('review'); setPreview(items.map((p: any) => ({ ...p, on: moved(p) && p.confidence >= 0.6 && !p.error }))); }
      reload();
    } catch (e: any) { toast.error(e.message); } finally { setReBusy(''); }
  }
  async function undoReclass(ids: string[]) {
    try { const r = await api('/api/library/organize-all', { body: { undo: ids } }); toast.ok(`${r.undone}개를 다시 분류 전으로 되돌렸습니다`); setLastApplied(null); reload(); }
    catch (e: any) { toast.error(e.message); }
  }
  const curInfo = folderInfo(cur);
  const canEditFolder = cur && RANK[curInfo?.level ?? data?.level ?? 'none'] >= RANK.edit;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const Tree = ({ p, depth }: { p: string; depth: number }) => (
    <>
      {children(p).map((c) => (
        <li key={c}>
          <button role="treeitem" aria-selected={cur === c} onClick={() => setCur(c)} {...dropProps(c)} data-folder={c}
            className={cx('flex w-full items-center gap-1.5 rounded-input py-1.5 pr-2 text-left text-sm data-[over]:bg-accent-100 data-[over]:ring-2 data-[over]:ring-accent-500',
              cur === c ? 'bg-brand-50 font-semibold text-brand-700' : 'text-ink-2 hover:bg-slate-100')} style={{ paddingLeft: 8 + depth * 14 }}>
            <Folder className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{nameOf(c)}</span>
            {secOf(c) === 'confidential' && <Lock className="size-3 shrink-0 text-red-600" aria-label="기밀 폴더" />}
            <span className="text-[12px] text-ink-3">{countUnder(c)}</span>
          </button>
          {(cur === c || cur.startsWith(c + '/')) && children(c).length > 0 && <ul><Tree p={c} depth={depth + 1} /></ul>}
        </li>
      ))}
    </>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-3">
      <PageHeader title="자료실" icon={Library} sub={`폴더로 정리하고, 업무에 바로 첨부${features.aiChat ? '하고, AI 비서가 찾아 씁' : '합'}니다. 기밀 자료는 권한 있는 사람만 봅니다.`}
        actions={<>
          {data?.confEdit && <Button variant="ghost" onClick={() => setLogOpen(true)} data-testid="conf-log-open"><ShieldAlert />기밀 열람 기록</Button>}
          {canUpload && manage && !vaultOn && admin && <Button variant="secondary" onClick={previewAll} disabled={!!allBusy} data-testid="library-organize-all">{allBusy ? <><Loader2 className="animate-spin" />{allBusy}</> : <><FolderTree />전체 정리<AiMark /></>}</Button>}
          {canUpload && tidy && !vaultOn && <Button variant="secondary" onClick={() => setDlg({ kind: 'doc', value: '' })} data-testid="library-new-doc"><FilePenLine />새 문서</Button>}
          {canUpload && !vaultOn && <Button onClick={() => fileRef.current?.click()} disabled={!!busy} data-testid="library-upload">{busy ? <Loader2 className="animate-spin" /> : <Upload />}올리기</Button>}
          {canUpload && !vaultOn && !native && <Button variant="secondary" className="hidden md:inline-flex" onClick={() => dirRef.current?.click()} disabled={!!busy} data-testid="library-upload-dir"><FolderUp />폴더 올리기</Button>}
        </>} />
      {(data?.spaces?.length ?? 0) > 1 && (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="공간별 자료실" data-testid="library-spaces">
          {[...(data!.spaces as string[]), 'all'].map((k) => (
            <button key={k} role="tab" aria-selected={libSpace === k} onClick={() => { setLibSpace(k); setCur(''); }} data-testid={`library-space-${k}`}
              className={cx('rounded-full border px-3 py-1 text-xs font-medium', libSpace === k ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink-2 hover:bg-slate-50')}>
              {{ work: '업무', sales: '영업', marketing: '마케팅', all: '전체' }[k as 'work']}{k !== 'all' && data!.spaceCounts?.[k] ? ` ${data!.spaceCounts[k]}` : ''}
            </button>))}
        </div>
      )}
      {roots.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="library-root-bar">
          {/* 휴대폰: 맨 위에서 조직 폴더 고르기(PC 는 왼쪽 나무) */}
          {(roots.length > 1 || vaults.list.vaults.length + vaults.list.locked.length > 0) && (
            <select className={cx(inputCls, 'h-9 !w-auto max-w-full text-sm md:hidden')} value={vaultOn ? `vault:${vault}` : curRoot} aria-label="조직 폴더" data-testid="library-root-pick"
              onChange={(e) => { const k = e.target.value; if (k.startsWith('locked:')) { setVaultLocked(vaults.list.locked.find((x) => x.id === k.slice(7)) ?? null); return; } if (k.startsWith('vault:')) openVault(k.slice(6)); else pickRoot(k); }}>
              {roots.map((r) => <option key={r.key} value={r.key}>{'\u00A0\u00A0'.repeat(r.depth)}{r.name}{r.kind === 'company' ? ' · 전 직원이 봄' : r.viewOnly ? ' · 보기만' : ''}{r.n ? ` ${r.n}` : ''}</option>)}
              {/* #189 휴대폰: 보관함도 같은 고르기에서(PC 는 왼쪽 나무 아래 '보관함' 묶음) */}
              {vaults.list.vaults.length > 0 && <optgroup label="보관함">{vaults.list.vaults.map((x) => <option key={x.id} value={`vault:${x.id}`}>{x.name}{x.files ? ` ${x.files}` : ''}</option>)}</optgroup>}
              {vaultOn && !vaultInfo && <option value={`vault:${vault}`}>보관함</option>}
              {vaults.list.locked.length > 0 && <optgroup label="내용을 볼 수 없는 보관함">{vaults.list.locked.map((x) => <option key={x.id} value={`locked:${x.id}`}>{x.name} · 관리자 {x.manager_name} · {x.people}명</option>)}</optgroup>}
            </select>)}
          {rootsOn && vaults.list.canCreate && <button type="button" onClick={() => setVaultNew(true)} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-input border border-line bg-white px-2.5 text-xs font-medium text-ink-2 hover:bg-slate-50 md:hidden" data-testid="vault-new-phone"><Lock className="size-3.5 shrink-0" />새 보관함</button>}
          <p className="min-w-0 basis-full text-sm text-ink-2" data-testid="library-root-note">
            {vaultOn ? '보관함 — 초대받은 사람만 봅니다(대표·관리자도 초대되어야 내용을 봄). 자료실 검색·AI 비서에는 나오지 않습니다' : query ? '검색은 볼 수 있는 조직 폴더 전체에서 찾습니다 — 줄마다 어느 곳 자료인지 표시합니다'
              : <><b className="font-semibold text-ink">{rootName}</b> 자료 · 보는 사람: {rootInfo?.who ?? (curRoot === 'mine' ? '나만' : '전 직원')}{rootInfo?.viewOnly ? ' · 위 부서가 열어 둔 자료라 보기만 됩니다' : rootInfo && !rootInfo.write ? (rootInfo.kind === 'company' ? ' · 올리기는 대표·관리자만(새 자료는 본사·내 부서에)' : ' · 올리기는 이 부서·팀 구성원만') : ''}{subOn ? ' · 아래 부서·팀 자료 함께 보는 중' : ''}</>}
          </p>
          {/* #244 B 5번: 아래 부서가 있는 부서·팀 뿌리에서 함께 보기 · C 8번: 대표·관리자가 '아래 부서·팀도 이 자료 보기' 켜고 끄기(변경 기록 남음) */}
          {!vaultOn && !query && curRoot.startsWith('team:') && roots.some((r) => r.parentKey === curRoot) && (
            <label className="inline-flex shrink-0 items-center gap-1.5 text-xs text-ink-2" data-testid="library-with-sub">
              <input type="checkbox" checked={withSub} onChange={(e) => { setWithSub(e.target.checked); setCur(''); }} />아래 부서 자료 함께 보기</label>)}
          {!vaultOn && !query && admin && rootInfo?.kind === 'team' && !rootInfo.viewOnly && roots.some((r) => r.parentKey === curRoot) && (
            // #244 후속(데스크톱 12/08 다): 권한을 여는 설정 — 옆의 '함께 보기'(보기 거르기)와 헷갈리지 않게 체크칸 대신 테두리 있는 권한 버튼 + 확인 창
            <button type="button" onClick={() => setDownView(rootInfo, !rootInfo.downView)} aria-pressed={!!rootInfo.downView} data-on={rootInfo.downView ? '1' : '0'}
              className={cx('inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold', rootInfo.downView ? 'border-amber-400 bg-amber-50 text-amber-900' : 'border-slate-300 bg-white text-ink-2 hover:border-slate-400')}
              title="권한 설정(대표·관리자) — 켜면 아래 부서·팀 사람도 이 자료를 봅니다(보기만 · 기밀 등급 제외 · 내 파일·보관함 제외 · 격리된 팀 제외). 누르면 확인 창이 뜨고, 바꾼 기록이 남습니다" data-testid="library-down-view">
              <Lock className="size-3.5" />{rootInfo.downView ? '권한: 아래 부서·팀에 열림 · 닫기' : '권한: 아래 부서·팀에 열기'}</button>)}
          {/* 대표 12/04: 잘못 올리지 않게 '올라갈 곳'을 늘 보여 줌(올릴 수 있는 사람에게만) */}
          {vaultOn ? (vaultInfo?.manager && <span className="min-w-0 max-w-full truncate rounded-full bg-slate-100 px-2 py-0.5 text-xs text-ink-2" title={`보관함 ${vaultInfo.name}`} data-testid="library-dest">올라갈 곳: <b className="font-medium text-ink">보관함 {vaultInfo.name}</b></span>)
            : hqOnly && hqRoot?.write && !query ? <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-900" data-testid="library-hq-only">파일은 {hqRoot.name}에 올립니다<button type="button" className="hit font-semibold underline" onClick={() => pickRoot(hqRoot.key)} data-testid="library-hq-go">{hqRoot.name} 열기</button></span>
            : canUpload && !query && <span className="min-w-0 max-w-full truncate rounded-full bg-slate-100 px-2 py-0.5 text-xs text-ink-2" title={here} data-testid="library-dest">올라갈 곳: <b className="font-medium text-ink">{here}</b>{whoHere && <> · 보는 사람: {whoHere}</>}</span>}
        </div>
      )}
      <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} data-testid="library-file" />
      {/* #284 [폴더 올리기] — 하위 폴더까지 구조 그대로(컴퓨터 화면만) */}
      <input ref={dirRef} type="file" multiple className="hidden" {...{ webkitdirectory: '', directory: '' }} onChange={(e) => uploadTree(pickedTree(e.target.files))} data-testid="library-dir" />
      {treeResult && !busy && <p className="rounded-card border border-line bg-white px-3 py-2 text-sm text-ink-2 shadow-card" role="status" data-testid="library-tree-result">폴더 올리기 결과: <b className="font-medium text-ink">{treeResult}</b>
        <button type="button" className="ml-2 text-xs text-ink-3 underline" onClick={() => setTreeResult('')}>닫기</button></p>}
      <div className="flex gap-4">
        {/* PC 폴더 나무 */}
        <aside className="hidden w-60 shrink-0 space-y-2 md:block" aria-label="조직 폴더와 폴더">
          {/* #179 조직 폴더: 회사 공통 · 볼 수 있는 부서·팀(위 단위 아래로 들여쓰기) · 내 파일 */}
          {roots.length > 0 && (
            <nav aria-label="조직 폴더" className="rounded-card border border-line bg-white p-1.5 shadow-card" data-testid="library-roots">
              <p className="px-2 pb-1 pt-0.5 text-[12px] font-semibold text-ink-3">조직 폴더</p>
              <ul className="max-h-72 space-y-0.5 overflow-y-auto">
                {roots.map((r) => { const I = rootIcon(r.kind); const on = !vaultOn && curRoot === r.key; return (
                  <li key={r.key}><button type="button" onClick={() => pickRoot(r.key)} aria-current={on ? 'true' : undefined} data-root={r.key} data-depth={r.depth} title={r.path} {...rootDrop(r)}
                    className={cx('flex w-full items-center gap-1.5 rounded-input py-1.5 pr-2 text-left text-sm data-[over]:bg-accent-50 data-[over]:ring-1 data-[over]:ring-accent-500', on ? 'bg-ink font-semibold text-white' : 'text-ink-2 hover:bg-slate-100')} style={{ paddingLeft: 8 + Math.min(r.depth, 5) * 14 }}>
                    <I className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{r.name}</span>
                    {(r.kind === 'company' || r.viewOnly) && <span className={cx('shrink-0 rounded px-1 text-[12px] font-semibold', on ? 'bg-white/20 text-white' : r.viewOnly ? 'bg-amber-50 text-amber-800' : 'bg-green-50 text-green-700')} data-testid="root-tag">{r.viewOnly ? '보기만' : '전 직원이 봄'}</span>}
                    <span className={cx('shrink-0 text-[12px] tabular-nums', on ? 'text-white/80' : 'text-ink-3')}>{r.n}</span></button></li>); })}
              </ul>
              {/* #189 주요 자료 보관함 묶음 — 업무 공간 자료실에서만 */}
              {rootsOn && <VaultNav list={vaults.list} cur={vaultOn ? vault : null} onOpen={openVault} onNew={() => setVaultNew(true)} onLocked={setVaultLocked} />}
            </nav>)}
          {!vaultOn && <ul role="tree" className="space-y-0.5 rounded-card border border-line bg-white p-1.5 shadow-card" data-testid="library-tree">
            <li><button role="treeitem" aria-selected={cur === ''} onClick={() => setCur('')} {...dropProps('')} title={rootInfo?.path ?? rootName}
              className={cx('flex w-full items-center gap-1.5 rounded-input px-2 py-1.5 text-left text-sm data-[over]:bg-accent-100', cur === '' ? 'bg-brand-50 font-semibold text-brand-700' : 'text-ink-2 hover:bg-slate-100')}>
              <RootIcon className="size-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{rootName}</span></button></li>
            <Tree p="" depth={0} />
          </ul>}
        </aside>
        {vaultOn ? (
          <VaultView id={vault!} onChanged={vaults.reload}
            onGone={(why) => { if (why === 'missing') toast.info('볼 수 없거나 없어진 보관함입니다 — 기본 자료실을 엽니다'); vaults.reload(); goHome(); }} />
        ) : (
        <section className="min-w-0 flex-1 space-y-2">
          {/* 경로 · 검색 · 보기 */}
          <div className="flex flex-wrap items-center gap-2">
            <nav aria-label="경로" className="flex min-w-0 flex-1 items-center gap-0.5 text-sm" data-testid="library-path">
              <button onClick={() => setCur('')} className="hit max-w-[60%] shrink-0 truncate rounded px-1 font-medium text-ink-2 hover:bg-slate-100" {...dropProps('')} data-testid="library-path-root">{rootName}</button>
              {crumbs.map((c) => <span key={c} className="flex min-w-0 items-center gap-0.5"><ChevronRight className="size-3.5 shrink-0 text-ink-3" />
                <button onClick={() => setCur(c)} className={cx('hit truncate rounded px-1 hover:bg-slate-100', c === cur ? 'font-semibold text-ink' : 'text-ink-2')} {...dropProps(c)}>{nameOf(c)}</button></span>)}
              {cur && <SecBadge s={secOf(cur)} />}
            </nav>
            <label className="relative w-full sm:w-56">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
              <DebouncedInput className={cx(inputCls, 'h-9 pl-9')} placeholder="자료 검색" title="제목·태그·본문에서 찾습니다" value={q} onValue={setQ} aria-label="자료 검색" />
            </label>
            <select className={cx(inputCls, 'h-9 !w-auto')} value={listSort ? `${listSort.key}:${listSort.dir}` : 'rel'} onChange={(e) => (query ? setQSort(e.target.value === 'rel' ? null : parseSort(e.target.value)) : setSort(parseSort(e.target.value)))} aria-label="정렬" data-testid="lib-sort">
              {query && <option value="rel">관련도 (검색)</option>}
              {SORT_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
            </select>
            <div className="flex rounded-input border border-line" role="group" aria-label="보기">
              {([['list', List, '목록'], ['grid', LayoutGrid, '격자']] as const).map(([k, I, l]) => (
                <button key={k} onClick={() => { setView(k); setPref('wos_lib_view', k); }} aria-pressed={view === k} aria-label={`${l} 보기`}
                  className={cx('inline-flex size-9 items-center justify-center', view === k ? 'bg-slate-100 text-ink' : 'text-ink-3')}><I className="size-4" /></button>
              ))}
            </div>
          </div>
          {/* 12/01 필터 줄(유형·수정한 날짜·올린 사람·크기·하위 폴더 포함) */}
          {data && <LibFilterBar facets={data.facets ?? { kinds: {}, owners: [] }} f={flt} set={setFlt} inFolder={!query && !review} shown={data.total ?? files.length} />}
          {/* 현재 폴더 도구 */}
          <div className="flex flex-wrap items-center gap-1.5">
            {canUpload && tidy && <Button size="sm" variant="secondary" onClick={() => setDlg({ kind: 'new', value: '' })} data-testid="folder-new"><FolderPlus />새 폴더</Button>}
            {canEditFolder && tidy && <Button size="sm" variant="ghost" onClick={() => setDlg({ kind: 'rename', value: nameOf(cur) })} data-testid="folder-rename"><Pencil />이름 바꾸기</Button>}
            {canEditFolder && ((manage && RANK[curInfo?.level ?? 'none'] >= RANK.delete) || (curRoot === 'mine' && !query)) && <Button size="sm" variant="ghost" onClick={deleteFolder} data-testid="folder-delete"><Trash2 />폴더 지우기</Button>}
            {cur && user.role === 'owner' && <Button size="sm" variant="ghost" onClick={() => setPermFolder(cur)} data-testid="folder-perms-open"><Lock />폴더 권한</Button>}
            {cur && (canRootMove || (canMineMove && curRoot === 'mine' && !query)) && (
              <Button size="sm" variant="ghost" onClick={() => setMoveReq({ mode: 'folder', folder: cur, ...(curRoot === 'mine' ? { from: 'mine' } : {}) })} data-testid="folder-move-open"><FolderSymlink />{curRoot === 'mine' ? '본사·부서·팀으로 옮기기' : '부서·팀으로 옮기기'}</Button>
            )}
            {!cur && canRootMove && curRoot === 'company' && roots.some((r) => r.kind === 'team') && ( // #197 대표 12/04: 회사 공통 전체 → 본사(폴더 밖 낱개 자료 포함) 한 번에
              <Button size="sm" variant="ghost" onClick={() => setMoveReq({ mode: 'whole' })} data-testid="whole-move-open"><FolderSymlink />{COMPANY_ROOT_NAME} 전체 옮기기</Button>
            )}
            {cur && (admin || data?.confEdit) && (
              <select className={cx(inputCls, 'h-8 !w-auto text-xs')} value={folders.find((f) => f.folder === cur) ? (secOf(cur) === 'public' ? '' : secOf(cur)) : ''} onChange={(e) => setFolderSec(e.target.value)} aria-label="폴더 보안 등급">
                <option value="">등급: 상속·일반</option><option value="internal">등급: 내부</option><option value="confidential">등급: 기밀</option>
              </select>
            )}
            {!!data?.review && <button onClick={() => setReview(!review)} aria-pressed={review} data-testid="library-review"
              className={cx('hit ml-auto rounded-full border px-3 py-1 text-xs', review ? 'border-amber-500 bg-amber-50 font-semibold text-amber-800' : 'border-amber-200 text-amber-800')}>정리 필요 {data.review}</button>}
          </div>
          {review && files.length > 0 && ( // 210차 #619: AI 확신 70% 미만(library.ts REVIEW_BELOW)만 여기 — 묶어서 확인
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="library-review-bar">
              <span>AI 확신이 70% 아래이거나 사진·영상이 문서 폴더에 있는 등 사람 확인이 필요한 자료입니다(60% 아래는 옮기지 않고 제안만). 폴더가 맞으면 <b>[정리 맞음]</b>, 아니면 <b>[제안대로 옮기기]</b>·<b>[옮기기]</b> — 옮긴 것은 다음 정리에 배웁니다.</span>
              <button className="hit ml-auto font-semibold underline" onClick={() => setSel(new Set(files.map((f) => f.id)))} data-testid="library-review-all">보이는 {files.length}개 모두 선택</button>
              {admin && manage && <Button size="sm" variant="secondary" onClick={reclassEstimate} disabled={!!reBusy} data-testid="library-reclass">{reBusy ? <><Loader2 className="animate-spin" />{reBusy}</> : <><FolderTree />AI 로 다시 분류(미리보기)<AiMark /></>}</Button>}
            </div>
          )}
          {lastMove && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-line bg-white px-3 py-2 text-xs text-ink-2" data-testid="folder-move-done">
              <span>{lastMove.label}</span>
              <button className="hit ml-auto font-semibold text-ink underline" onClick={() => undoFolderMove(lastMove.id)} data-testid="folder-move-undo"><Undo2 className="mr-0.5 inline size-3.5 align-[-2px]" />되돌리기</button>
              <button className="hit" onClick={() => setLastMove(null)} aria-label="안내 닫기"><X className="size-3.5" /></button>
            </div>
          )}
          {!!plan.data?.total && (
            <div className="rounded-card border border-line bg-white px-3 py-2 text-xs text-ink-2" data-testid="attach-plan">
              <p><b className="text-ink">{COMPANY_ROOT_NAME}의 업무에서 온 자료 {plan.data.total.toLocaleString('ko-KR')}개</b>
                <span data-testid="attach-plan-split"> = «업무 첨부» 폴더 {plan.data.inFolder.toLocaleString('ko-KR')}{plan.data.othersTotal > 0 && ` + 다른 폴더로 옮겨진 것 ${plan.data.othersTotal.toLocaleString('ko-KR')}(${plan.data.others.slice(0, 3).map((o) => `${o.folder} ${o.n.toLocaleString('ko-KR')}`).join(' · ')}${plan.data.others.length > 3 ? ' 외' : ''})`}</span>
                {' '}— 옮기지 않고 그대로 둡니다. 각 자료는 그 업무를 볼 수 있는 사람에게만 보입니다(줄의 «업무 볼 사람만» 표시).
                {plan.data.move.length > 0 && ` 업무의 부서: ${plan.data.move.map((m) => `${m.name} ${m.n.toLocaleString('ko-KR')}`).join(' · ')}`}{plan.data.stay > 0 && ` · 부서 없는 업무 ${plan.data.stay.toLocaleString('ko-KR')}`}{plan.data.gone > 0 && ` · 지워진 업무 ${plan.data.gone.toLocaleString('ko-KR')}`}</p>
              <p className="mt-0.5 text-ink-3">새로 다는 업무 첨부는 그 업무의 부서 폴더로 올라갑니다.</p>
            </div>
          )}
          {!!data?.cand?.total && curRoot.startsWith('team:') && !query && ( // #197: 회사 공통에서 옮겨 온 자료 — 등급은 그대로, 대표가 하나씩 정함
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900" data-testid="conf-cand-bar" data-n={data.cand.total}>
              <span className="min-w-0"><Lock className="mr-0.5 inline size-3.5 align-[-2px]" />회사 전체에서 옮겨 온 자료 중 <b>기밀 후보 {data.cand.total}개</b> — 등급은 그대로입니다. 자료 줄의 [기밀로 정하기]나 등급 칸으로 정하세요.</span>
              {admin && <button className="hit ml-auto font-semibold underline" onClick={() => clearCand(curRoot.slice(5))} data-testid="conf-cand-clear">표시 모두 지우기</button>}
            </div>
          )}
          {lastApplied && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-line bg-white px-3 py-2 text-xs text-ink-2" data-testid="reclass-applied">
              <span>방금 다시 분류로 {lastApplied.length}개를 확인·정리했습니다.</span>
              <button className="hit ml-auto font-semibold text-ink underline" onClick={() => undoReclass(lastApplied)} data-testid="reclass-undo"><Undo2 className="mr-0.5 inline size-3.5 align-[-2px]" />한 번에 되돌리기</button>
              <button className="hit" onClick={() => setLastApplied(null)} aria-label="안내 닫기"><X className="size-3.5" /></button>
            </div>
          )}
          {sel.size > 0 && (
            <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-card border border-brand-200 bg-brand-50 px-3 py-2 text-sm shadow-card" data-testid="library-bulk">
              <b>{sel.size}개 선택</b>
              {review && manage && <Button size="sm" onClick={() => approve([...sel])} data-testid="library-bulk-approve"><Check />정리 맞음</Button>}
              {tidy && <Button size="sm" variant="secondary" onClick={() => setDlg({ kind: 'move', value: cur })} data-testid="library-bulk-move"><FolderInput />옮기기</Button>}
              {canRootMove && <Button size="sm" variant="secondary" onClick={() => setMoveReq({ mode: 'ids', ids: [...sel] })} data-testid="library-bulk-root-move"><FolderSymlink />다른 부서·팀으로</Button>}
              {canMineMove && curRoot === 'mine' && !query && <Button size="sm" variant="secondary" onClick={() => setMoveReq({ mode: 'ids', ids: [...sel], from: 'mine' })} data-testid="library-bulk-mine-move"><FolderSymlink />본사·부서·팀으로 옮기기</Button>}
              {files.some((f) => sel.has(f.id) && titleChanged(f)) && <Button size="sm" variant="secondary" title="AI 가 바꾼 제목을 올린 파일 이름(확장자 뺌)으로 되돌립니다" onClick={() => resetTitles(files.filter((f) => sel.has(f.id) && titleChanged(f)).map((f) => f.id))} data-testid="library-bulk-reset-title"><Undo2 />제목을 파일 이름으로</Button>}
              {manage && !!data?.spaces?.includes('marketing') && files.some((f) => sel.has(f.id) && adRefOk(f)) && <>
                <Button size="sm" variant="secondary" title="광고 시안 사진으로도 씁니다(대표가 시안에서 보고 고를 수 있음) · AI 로 광고 사진을 만들 때 '이런 곳이다'를 보여 줄 현장 사진으로도 먼저 씁니다. 얼굴이 나온 사진·규칙이 기밀로 제안한 자료·기밀 단어가 든 사진은 빼고 표시합니다" onClick={() => adRef(files.filter((f) => sel.has(f.id) && adRefOk(f)).map((f) => f.id), true, adRefPre(files.filter((f) => sel.has(f.id))))} data-testid="library-bulk-adref"><BookmarkPlus />광고 참고로 표시</Button>
                {files.some((f) => sel.has(f.id) && isAdRef(f)) && <Button size="sm" variant="secondary" onClick={() => adRef(files.filter((f) => sel.has(f.id) && isAdRef(f)).map((f) => f.id), false)} data-testid="library-bulk-adref-off"><BookmarkMinus />광고 참고 빼기</Button>}
              </>}
              {files.some((f) => sel.has(f.id) && canDel(f)) && <Button size="sm" variant="secondary" onClick={() => remove(files.filter((f) => sel.has(f.id) && canDel(f)).map((f) => f.id))} data-testid="library-bulk-delete"><Trash2 />지우기</Button>}
              {!tidy && <span className="text-xs text-ink-2" data-testid="library-bulk-nomanage">옮기기·정리는 &lsquo;자료 정리&rsquo; 권한이 있어야 합니다</span>}
              <button className="ml-auto inline-flex size-8 items-center justify-center rounded-input hover:bg-white" onClick={() => setSel(new Set())} aria-label="선택 해제"><X className="size-4" /></button>
            </div>
          )}
          <UploadProgress items={prog} />
          {busy && <div className="flex flex-wrap items-center gap-2"><p className="text-sm text-ink-2">{busy}</p>
            {running && <Button size="sm" variant="secondary" disabled={running === 'stopping'} onClick={() => { stopRef.current = true; setRunning('stopping'); }} data-testid="library-upload-stop"><X />{running === 'stopping' ? '멈추는 중(지금 파일까지)' : '멈추기'}</Button>}</div>}
          {/* 내용 영역 전체가 끌어 놓기 영역 — 안내 줄 상시 */}
          <DropZone onFiles={(f) => upload(f)} onTree={(t) => uploadTree(t)} disabled={!!busy || !canUpload} label={`놓으면 "${here}"에 올라갑니다`} testid="library-drop" className="min-h-[50vh] rounded-card">
            {canUpload && (
              <button type="button" onClick={() => fileRef.current?.click()} className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-card border border-dashed border-slate-300 bg-slate-50/60 px-3 py-2 text-xs text-ink-2 hover:border-accent-500" data-testid="library-drop-hint">
                <Upload className="size-3.5" /><span className="hidden sm:inline">파일을 이 영역 어디든 끌어다 놓으면 <b className="text-ink">&ldquo;{here}&rdquo;</b>에 올라갑니다{whoHere && <> · 보는 사람: {whoHere}</>} · 폴더 위에 놓으면 그 폴더로</span>
                <span className="sm:hidden">눌러서 <b className="text-ink">&ldquo;{cur ? nameOf(cur) : rootName}&rdquo;</b>에 올리기</span>
              </button>
            )}
            {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Skeleton rows={5} /> : (
              <div aria-busy={stale} data-testid="library-content" className={cx(stale && !staleBase && 'opacity-60 transition-opacity')}>
                {sub.length > 0 && (
                  <ul className={cx('mb-2 grid gap-2', view === 'grid' ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2')} data-testid="library-subfolders">
                    {sub.map((c) => { const cn = candUnder(c); return (
                      <li key={c} className="relative"><button onClick={() => setCur(c)} {...dropProps(c)} data-folder={c}
                        className={cx('flex w-full items-center gap-2 rounded-card border border-line bg-white px-3 py-2.5 text-left text-sm shadow-card hover:border-slate-400 data-[over]:border-accent-500 data-[over]:bg-accent-50', canRootMove && 'pr-10')}>
                        <Folder className="size-5 shrink-0 text-amber-500" /><span className="min-w-0 flex-1 truncate font-medium">{nameOf(c)}</span>
                        {secOf(c) === 'confidential' && <Lock className="size-3.5 shrink-0 text-red-600" />}
                        {rootsOn && rootInfo?.tag && (isAttachFolder(c)
                          ? <span className="max-w-[9rem] shrink-0 truncate rounded bg-slate-100 px-1.5 text-[12px] font-semibold text-ink-2" title={`보는 사람: 업무 첨부는 그 업무를 볼 수 있는 사람만 · 이 폴더에 직접 올린 것은 ${whoShort ?? rootInfo.tag}`} data-testid="folder-scope" data-attach="1">업무 볼 사람만</span>
                          : <span className="max-w-[7rem] shrink-0 truncate rounded bg-slate-100 px-1.5 text-[12px] font-semibold text-ink-2" title={`보는 사람: ${rootInfo.who ?? ''}`} data-testid="folder-scope">{rootInfo.tag}</span>)}
                        {cn > 0 && <span className="shrink-0 rounded bg-red-50 px-1.5 text-[12px] font-semibold text-red-700" title="회사 전체에서 옮겨 온 기밀 후보 자료 수" data-testid="conf-cand-folder">후보 {cn}</span>}
                        <span className="shrink-0 text-xs text-ink-3">{countUnder(c)}</span>
                      </button>
                      {(canRootMove || (canMineMove && curRoot === 'mine' && !query)) && <SubFolderMenu name={nameOf(c)} onMove={() => setMoveReq({ mode: 'folder', folder: c, ...(curRoot === 'mine' ? { from: 'mine' } : {}) })} />}</li>
                    ); })}
                  </ul>
                )}
                {staleBase ? <Skeleton rows={4} /> : !files.length && (!sub.length || filterOn(flt)) ? ( // 필터 결과가 없으면 하위 폴더가 있어도 '조건에 맞는 자료 없음 · 필터 지우기'
                  <div className="flex flex-col items-center justify-center gap-1 py-14 text-center text-sm text-ink-3" data-testid="library-empty">
                    <Library className="size-8" />{filterOn(flt) ? <>조건에 맞는 자료가 없습니다<button type="button" className="text-sm text-brand-700 underline" onClick={() => setFlt({ ...NO_FILTER, sub: flt.sub })} data-testid="lib-empty-clear">필터 지우기</button></> : query ? '찾는 자료가 없습니다' : cur || review ? '이 폴더는 비어 있습니다'
                      : <><span className="font-medium text-ink-2" data-testid="library-root-empty">{rootName}에 아직 자료가 없습니다</span><span className="text-xs">{canUpload ? '파일을 끌어다 놓거나 [올리기]로 첫 자료를 올려 보세요' : '볼 수 있는 자료가 올라오면 여기에 보입니다'}</span></>}
                  </div>
                ) : view === 'list' ? (
                  <div className="overflow-hidden rounded-card border border-line bg-white shadow-card" data-testid="library-list">
                  <LibSortHeader sort={listSort} onSort={query ? setQSort : setSort} allSel={files.length > 0 && files.every((f) => sel.has(f.id))} someSel={files.some((f) => sel.has(f.id))}
                    onSelAll={(on) => setSel(on ? new Set(files.map((f) => f.id)) : new Set())} />
                  <ul className="divide-y divide-line">
                    {mainFiles.map((f) => rowOf(f))}
                    {bodyFiles.length > 0 && <BodyBar n={bodyN} open={bodyShown} toggle={() => setBodyOpen((v) => !v)} li />}
                    {bodyShown && bodyFiles.map((f) => rowOf(f))}
                  </ul>
                  </div>
                ) : (
                  <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" data-testid="library-list">
                    {mainFiles.map((f) => cardOf(f))}
                    {bodyFiles.length > 0 && <BodyBar n={bodyN} open={bodyShown} toggle={() => setBodyOpen((v) => !v)} />}
                    {bodyShown && bodyFiles.map((f) => cardOf(f))}
                  </ul>
                )}
                {!staleBase && (data.total ?? 0) > files.length && (
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs text-ink-3" data-testid="lib-more-bar">
                    <span className="tabular-nums">{data.total!.toLocaleString('ko-KR')}개 중 {files.length.toLocaleString('ko-KR')}개</span>
                    <Button size="sm" variant="secondary" onClick={() => setMore({ key: listKey, n: pages + 1 })} disabled={stale} data-testid="lib-more">
                      {stale && <Loader2 className="animate-spin" />}{Math.min(PAGE, data.total! - files.length).toLocaleString('ko-KR')}개 더 보기</Button>
                  </div>
                )}
                {data.capped && <p className="mt-2 text-center text-xs text-ink-3" data-testid="lib-capped">자료가 아주 많아 최근 바뀐 50,000개 안에서 거르고 있습니다 — 하위 폴더를 끄거나 검색을 함께 쓰세요</p>}
              </div>
            )}
          </DropZone>
          {data && !data.aiOrganize && <p className="text-xs text-ink-3">올린 파일은 회사가 고친 정리 규칙(파일명)으로 자동 정리됩니다. 내장 AI 가 켜지면 내용까지 보고 정리합니다.</p>}
        </section>
        )}
      </div>
      {vaultNew && <NewVaultModal onClose={() => setVaultNew(false)} onMade={(id) => { setVaultNew(false); vaults.reload(); openVault(id); }} />}
      {vaultLocked && <LockedVaultModal v={vaultLocked} onClose={() => setVaultLocked(null)} onTaken={(id) => { setVaultLocked(null); vaults.reload(); openVault(id); }} />}

      <Modal open={!!dlg} onClose={() => setDlg(null)} title={dlg?.kind === 'new' ? `새 폴더 — ${here} 안에` : dlg?.kind === 'doc' ? `새 문서 — ${here} 안에` : dlg?.kind === 'rename' ? '폴더 이름 바꾸기' : `${sel.size}개 옮기기`}>
        {dlg && (
          <form onSubmit={folderDialog} className="space-y-3">
            {dlg.kind === 'move' ? (
              <Field label="옮길 폴더"><select className={inputCls} value={dlg.value} onChange={(e) => setDlg({ ...dlg, value: e.target.value })} aria-label="옮길 폴더">
                <option value="">{query ? '최상위' : `${rootName}(최상위)`}</option>{allPaths.map((p) => <option key={p} value={p}>{p}</option>)}</select></Field>
            ) : dlg.kind === 'doc' ? (
              <Field label="문서 제목" hint="여러 명이 동시에 고칠 수 있는 워크인 문서(워드 대체). 자료실 검색·AI 비서·Word 내보내기가 됩니다">
                <input className={inputCls} value={dlg.value} onChange={(e) => setDlg({ ...dlg, value: e.target.value })} autoFocus required maxLength={200} aria-label="문서 제목" /></Field>
            ) : (
              <Field label="폴더 이름" hint={dlg.kind === 'rename' ? '하위 폴더·자료·권한·등급이 함께 옮겨집니다' : '/ 로 하위 폴더까지 한 번에 (예: 브랜드/로고)'}>
                <input className={inputCls} value={dlg.value} onChange={(e) => setDlg({ ...dlg, value: e.target.value })} autoFocus required aria-label="폴더 이름" /></Field>
            )}
            <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setDlg(null)}>취소</Button><Button type="submit" data-testid="folder-save">확인</Button></div>
          </form>
        )}
      </Modal>
      {permFolder && <FolderPerms folder={permFolder} onClose={() => setPermFolder(null)} />}
      {moveReq && <FolderMove req={moveReq} from={moveReq.from ?? curRoot} fromName={moveReq.from === 'mine' ? '내 파일' : rootName} roots={moveReq.from === 'mine' ? mineTargets : roots} space={libSpace === 'all' ? 'work' : libSpace} onClose={() => setMoveReq(null)} onUndo={undoFolderMove}
        onDone={(r) => { setMoveReq(null); setLastMove(r); if (moveReq.mode === 'ids') { setSel(new Set()); reload(); } else if (moveReq.from === 'mine') { setCur(''); reload(); } else { pickRoot(r.toKey); setCur(moveReq.mode === 'folder' ? moveReq.folder! : ''); } }} />}
      <Modal open={!!viewer} onClose={() => setViewer(null)} title={viewer?.title ?? '자료'} wide>
        {viewer && (
          <div className="space-y-2" data-testid="library-viewer">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => setViewer(null)} data-testid="library-viewer-back"><ArrowLeft />목록</Button>
              <a href={`/api/library/${viewer.id}/download`} className="inline-flex h-8 items-center gap-1 rounded-input border border-line bg-white px-2.5 text-sm text-ink-2 hover:bg-slate-50"><Download className="size-4" />내려받기</a>
              <a href={openHref(viewer)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-input border border-line bg-white px-2.5 text-sm text-ink-2 hover:bg-slate-50"><ExternalLink className="size-4" />새 탭</a>
              <span className="ml-auto text-xs text-ink-3">{viewer.folder || '최상위'} · {fmtSize(Number(viewer.size_bytes))} · {viewer.created_by_name}</span>
            </div>
            {viewer.vision?.faces && <p className="rounded-input border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900" data-testid="library-viewer-faces">얼굴이 나온 실사 사진입니다 — 홍보 글·시안에 쓰려면 촬영·게시 동의를 받았는지 먼저 확인하세요.</p>}
            <MediaFull src={`/api/library/${viewer.id}/download?inline=1`} mime={viewer.mime_type} className="max-h-[70vh] w-full rounded-input bg-slate-50 object-contain" alt={viewer.title} />
            {viewer.vision?.caption && <p className="text-xs text-ink-2">AI 사진 설명: {viewer.vision.caption}</p>}
          </div>
        )}
      </Modal>
      <Modal open={!!edit} onClose={() => setEdit(null)} title="자료 고치기">
        {edit && (
          <form onSubmit={save} className="space-y-3">
            <Field label="제목"><input className={inputCls} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} required /></Field>
            <Field label="폴더" hint="/ 로 하위 폴더 (예: 브랜드/로고)"><input className={inputCls} value={edit.folder} onChange={(e) => setEdit({ ...edit, folder: e.target.value })} aria-label="폴더" /></Field>
            <Field label="태그" hint="쉼표로 구분"><input className={inputCls} value={edit.tags as never} onChange={(e) => setEdit({ ...edit, tags: e.target.value as never })} /></Field>
            <Field label="보안 등급" hint="폴더 등급보다 낮출 수는 없습니다. 기밀을 내리려면 기밀 편집 권한이 필요합니다">
              <select className={inputCls} value={edit.security} onChange={(e) => setEdit({ ...edit, security: e.target.value as Sec })} aria-label="보안 등급">
                <option value="public">일반 — 전 직원</option><option value="internal">내부 — 내부 자료 열람 권한</option><option value="confidential">기밀 — 기밀 열람 권한자만</option></select></Field>
            {(edit.space ?? 'work') === 'work' && !(edit as F & { task_id?: string | null }).task_id && (edit.created_by === user.id || admin) && (
              <Field label="보관 위치(옮기기)" hint={`${COMPANY_ROOT_NAME} = 전 직원 · 부서·팀 = 그 구성원과 위 부서·대표·관리자 · 내 파일 = 나만(올린 사람만 고를 수 있음)`}>
                <select className={inputCls} value={edit.scope === 'team' ? `team:${edit.team_id ?? ''}` : edit.scope ?? 'company'} aria-label="보관 위치(옮기기)" data-testid="library-edit-scope"
                  onChange={(e) => { const v = e.target.value; setEdit({ ...edit, scope: v.startsWith('team:') ? 'team' : (v as Scope), team_id: v.startsWith('team:') ? v.slice(5) : null }); }}>
                  <option value="company">{COMPANY_ROOT_NAME}</option>
                  {edit.scope === 'team' && edit.team_id && !moveTeams.some((t) => t.id === edit.team_id) && <option value={`team:${edit.team_id}`}>{edit.team_name ?? '부서·팀'}</option>}
                  {moveTeams.map((t) => <option key={t.id} value={`team:${t.id}`}>{t.path}</option>)}
                  {edit.created_by === user.id && <option value="mine">내 파일(나만)</option>}
                </select></Field>)}
            {/* #1129 '우리 팀' 자료 공개 범위: 회사 설정(공개 방식) 따름 / 회사 전체 / 이 팀만 — 저장된 팀 자료에서만, 바로 저장 */}
            {edit.scope === 'team' && (edit as F & { share?: 'team' | 'company' | null }).share !== undefined && (edit.created_by === user.id || admin) && (
              <Field label="공개 범위" hint="회사 공개 방식이 '회사 전체 공유'여도 '이 부서·팀만'이면 이 팀만 봅니다">
                <ItemShareSelect url={`/api/library/${edit.id}/share`} value={(edit as F & { share?: 'team' | 'company' | null }).share ?? null} testid="library-edit-share" /></Field>)}
            <Field label="설명"><textarea className={inputCls} value={edit.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setEdit(null)}>취소</Button><Button type="submit">저장</Button></div>
          </form>
        )}
      </Modal>
      <Modal open={!!reclass} onClose={() => setReclass(null)} title="AI 로 다시 분류 — 비용 먼저 확인">
        {reclass && (
          <div className="space-y-3 text-sm" data-testid="reclass-estimate">
            <p>‘정리 필요’ <b>{reclass.total}개</b> 중 AI 제안이 없는 <b>{reclass.todo}개</b>를 다시 봅니다(사진은 사진 자체와 AI 사진 설명까지).{reclass.ready > 0 && ` 제안이 이미 있는 ${reclass.ready}개는 다시 묻지 않고 목록에 넣습니다.`}</p>
            <p className="rounded-input bg-slate-50 px-3 py-2" data-testid="reclass-cost">건당 약 ${reclass.perUsd.toFixed(4)}(약 {reclass.perKrw.toLocaleString('ko-KR')}원) · {reclass.samples ? `최근 실제 기록 ${reclass.samples}건 평균` : '기록이 없어 예상값'} · <b>합계 약 ${reclass.estUsd < 0.1 ? reclass.estUsd.toFixed(4) : reclass.estUsd.toFixed(2)}(약 {reclass.estKrw.toLocaleString('ko-KR')}원)</b></p>
            <p className="text-ink-2">이 단계에서는 <b>아무 파일도 옮기지 않습니다.</b> 제안이 다 모이면 ‘바꾸기 전 → 후’ 목록을 보여 드리고, 고른 것만 옮깁니다. 옮긴 뒤에도 한 번에 되돌릴 수 있습니다.</p>
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setReclass(null)}>닫기</Button>
              <Button onClick={reclassRun} disabled={!!reBusy} data-testid="reclass-run">{reBusy ? <><Loader2 className="animate-spin" />{reBusy}</> : reclass.todo ? `제안 만들기 (약 ${reclass.estKrw.toLocaleString('ko-KR')}원)` : '목록 보기'}</Button></div>
          </div>
        )}
      </Modal>
      <Modal open={!!preview} onClose={() => setPreview(null)} title={previewMode === 'review' ? '다시 분류 미리보기 — 바꾸기 전 → 후' : '전체 정리 미리보기'} wide>
        {preview && (
          <div className="space-y-3" data-testid="organize-preview">
            <AutoTitleSwitch />
            <p className="text-sm text-ink-2">{previewMode === 'review'
              ? <>폴더가 바뀌고 AI 확신 60% 이상인 것만 미리 골라 두었습니다. 맞는 것만 남기고 [적용]을 누르세요 — 고른 것은 ‘정리 필요’에서 빠지고, 적용 뒤 <b>한 번에 되돌리기</b>로 되돌릴 수 있습니다.</>
              : 'AI 가 제안한 정리입니다. 적용할 것만 남기고 [적용]을 누르세요. 적용 전에는 아무것도 바뀌지 않습니다.'}</p>
            {previewMode === 'review' && <p className="text-xs text-ink-3" data-testid="reclass-summary">전체 {preview.length}개 · 폴더 바뀜 {preview.filter((p) => (p.folder ?? '') !== (p.from?.folder ?? '')).length}개 · 고름 {preview.filter((p) => p.on).length}개</p>}
            <ul className="max-h-[50vh] divide-y divide-line overflow-y-auto rounded-input border border-line text-sm">
              {preview.map((p, i) => (
                <li key={p.id} className="flex items-start gap-2 px-3 py-2" data-testid="organize-preview-row">
                  <input type="checkbox" className="mt-1" checked={p.on} onChange={(e) => setPreview(preview.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} aria-label={`${p.from?.title} 적용`} />
                  <div className="min-w-0 flex-1"><div className="truncate font-medium">{p.from?.title} → {p.title}</div>
                    <div className="text-xs text-ink-3">{p.from?.folder || '최상위'} → {(p.folder ?? '') === (p.from?.folder ?? '') ? <b className="text-ink">그대로</b> : <b className="text-ink">{p.folder || '최상위'}</b>} · {(p.tags ?? []).slice(0, 4).map((t: string) => '#' + t).join(' ')}
                      {previewMode === 'review' && <span className="ml-1 tabular-nums">· 확신 {Math.round((p.confidence ?? 0) * 100)}%</span>}
                      {p.suggestedSecurity === 'confidential' && <span className="ml-1 text-red-700"><Lock className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />기밀 제안</span>}{p.error && <span className="ml-1 text-amber-700">({p.error})</span>}
                      {p.note && <span className="ml-1 text-amber-800">({p.note})</span>}</div></div>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setPreview(null)}>닫기</Button><Button onClick={applyPreview} disabled={!preview.some((p) => p.on)} data-testid="organize-apply">적용 ({preview.filter((p) => p.on).length})</Button></div>
          </div>
        )}
      </Modal>
      {logOpen && <ConfLog onClose={() => setLogOpen(false)} />}
    </div>
  );
}

function FileIcon({ f, big }: { f: F; big?: boolean }) {
  const c = big ? 'size-8' : 'size-5';
  return isDoc(f) ? <FilePenLine className={cx(c, 'text-brand-600')} /> : /sheet|excel|csv/.test(f.mime_type + f.file_name) ? <FileSpreadsheet className={cx(c, 'text-green-600')} /> : /^image\//.test(f.mime_type) ? <ImageIcon className={cx(c, 'text-ink-3')} /> : <FileText className={cx(c, 'text-ink-3')} />;
}

function FileRow({ f, hi, sel, onSel, onDrag, user, admin, manage, canDelete, confEdit, showFolder, showRoot, onEdit, onRemove, onOrganize, onSec, onOpenFolder, onRetext, onView, onCandClear, onMoveOut }: {
  f: F; hi: boolean; sel: boolean; onSel: () => void; onDrag: (e: React.DragEvent) => void; user: string; admin: boolean; /** #221 자료 정리 권한 */ manage: boolean; /** #221 삭제 단계(또는 내 파일) */ canDelete: boolean; confEdit: boolean; showFolder: boolean; /** #244 A 3번: 줄마다 보는 범위(전사·부서 이름·나만) — 보관함처럼 뿌리가 없는 곳은 false */ showRoot?: boolean;
  onEdit: () => void; onRemove: () => void; onOrganize: (a: 'undo' | 'redo' | 'accept') => void; onSec: (s: Sec) => void; onOpenFolder: () => void; onRetext?: () => void; onView?: () => void; onCandClear?: () => void; /** #287 내 파일 → 본사·부서·팀 */ onMoveOut?: () => void }) {
  const view = onView ? (e: React.MouseEvent) => { e.preventDefault(); onView(); } : undefined; // #615 ②: 사진·영상은 앱 안 보기창(새 탭 X)
  const mine = f.created_by === user;
  const org = (mine || admin) && (manage || f.scope === 'mine'); // #221: 옮기기·정보 고치기·AI 정리 확인·되돌리기는 '자료 정리' 권한(내 파일은 자기 정리)
  const suggestConf = f.security_suggested === 'confidential' && f.effective_security !== 'confidential' && !f.security_confirmed;
  return (
    <li draggable={org} onDragStart={onDrag} className={cx('flex items-center gap-3 px-3 py-2.5', hi && 'bg-amber-50', sel && 'bg-brand-50/60')} data-file={f.id}>
      <input type="checkbox" checked={sel} onChange={onSel} aria-label={`${f.title} 선택`} />
      <a href={openHref(f)} target={isDoc(f) || onView ? undefined : '_blank'} rel="noreferrer" onClick={view} className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-input border border-line bg-slate-50" data-testid="library-row-open">
        {isImg(f) ? <img src={`/api/library/${f.id}/download?inline=1`} alt="" className="size-full object-contain" loading="lazy" /> : isVid(f) ? <MediaThumb src={`/api/library/${f.id}/download?inline=1`} mime={f.mime_type} className="size-full" /> : <FileIcon f={f} />}
      </a>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm font-medium">{isDoc(f) ? <a href={openHref(f)} className="min-w-0 truncate hover:underline" data-testid="doc-open">{f.title}</a> : onView ? <a href={openHref(f)} onClick={view} className="min-w-0 truncate hover:underline" data-testid="media-open">{f.title}</a> : <span className="min-w-0 truncate">{f.title}</span>}
          {f.vision?.faces && <span className="inline-flex shrink-0 items-center rounded bg-amber-100 px-1.5 text-[12px] font-semibold text-amber-800" title="얼굴이 나온 실사 — 홍보에 쓰려면 촬영·게시 동의를 받았는지 확인" data-testid="photo-faces">얼굴 · 동의 확인</span>}
          {f.conf_cand && <CandBadge />}
          {f.effective_security !== 'internal' && <SecBadge s={f.effective_security} />}
          {showRoot !== false && <ScopeChip f={f} />}
          {f.organized_by && <span className={cx('inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 text-[12px] font-semibold', f.needs_review ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-ink-2')}
            title={f.ai_confidence !== null ? `확신 ${Math.round(f.ai_confidence * 100)}%` : undefined} data-testid="ai-organized"><FolderCheck className="size-3" />{f.organized_by === 'ai' ? 'AI 정리됨' : '규칙 정리'}{f.needs_review && ' · 확인 필요'}</span>}
        </div>
        <div className="truncate text-xs text-ink-3">
          {showFolder && <button onClick={onOpenFolder} className="mr-1.5 hover:underline"><Folder className="mr-0.5 inline size-3" />{f.folder || '최상위'}</button>}
          {f.tags.map((t) => <span key={t} className="mr-1 text-brand-600">#{t}</span>)}
          <span className="xl:hidden">{fmtSize(Number(f.size_bytes))} · {f.created_by_name} · 수정 {fmtModified(f.updated_at).slice(0, 10)}</span>
        </div>
        {f.match_in && <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs"><MatchNote m={f.match_in} />{f.snippet && f.match_in.includes('body') && <span className="min-w-0 truncate text-ink-2" data-testid="lib-snippet">…{f.snippet}…</span>}</div>}
        {!f.match_in && f.snippet && <div className="mt-0.5 line-clamp-1 text-xs text-ink-2">…{f.snippet}…</div>}
        {f.vision?.caption && <div className="mt-0.5 truncate text-xs text-ink-2" title={f.vision.scene} data-testid="photo-vision">AI 사진 설명: {f.vision.caption}{f.vision.promo || (f.vision.kind && f.vision.kind !== 'photo') ? ' · 글자 든 그래픽(시안·블로그에 안 씀)' : f.vision.text === 'much' ? ' · 글자 많은 실사(블로그 본문에만 씀)' : f.vision.text === 'none' ? ' · 글자 없는 실사' : ''}</div>}
        {f.organize_status === 'pending' && <div className="mt-0.5 flex items-center gap-1 text-xs text-ink-2" data-testid="organize-pending"><Loader2 className="size-3 animate-spin" />AI 정리 중…</div>}
        {f.needs_review && (f.organize_note || (f.suggest_folder != null && f.suggest_folder !== f.folder)) && ( // #166: 옮기지 않은 이유·AI 제안
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-amber-800" data-testid="organize-suggest">
            {f.organize_note && <span className="min-w-0 truncate">{f.organize_note}</span>}
            {f.suggest_folder != null && f.suggest_folder !== f.folder && <>
              <span className="min-w-0 truncate">AI 제안 → {f.suggest_folder || '최상위'}</span>
              {org && <button className="shrink-0 font-semibold underline" onClick={() => onOrganize('accept')} data-testid="organize-accept">제안대로 옮기기</button>}
            </>}
          </div>
        )}
        {f.organize_status === 'done' && f.organized_by === 'ai' && !(f.needs_review && f.organize_note) && (
          <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-ink-2" data-testid="organize-done">
            <span className="truncate">AI 정리됨 → {f.folder || '최상위'}{f.tags.length > 0 && ` · ${f.tags.slice(0, 4).map((t) => '#' + t).join(' ')}`}</span>
            {org && <button className="shrink-0 font-semibold underline" onClick={onEdit}>바꾸기</button>}
          </div>
        )}
        {f.organize_status === 'failed' && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-amber-800" data-testid="organize-failed">
            <span className="min-w-0 truncate">AI 정리 못 함 — {f.organize_error ?? '이유 모름'}</span>
            {org && <button className="shrink-0 font-semibold underline" onClick={() => onOrganize('redo')} data-testid="organize-retry">다시 정리</button>}
          </div>
        )}
        {!f.has_text && f.text_error && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-amber-800" data-testid="text-failed" title={f.text_error}>
            <span className="min-w-0 truncate">본문 추출 못 함 — {f.text_error}</span>
            {(mine || admin) && onRetext && <button className="shrink-0 font-semibold underline" onClick={onRetext} data-testid="text-retry">다시 추출</button>}
          </div>
        )}
        {f.conf_cand && ( // #197: 회사 공통에서 옮겨 온 자료 — 대표가 하나씩 정함(등급은 옮기며 바꾸지 않음)
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-red-700" data-testid="conf-cand-row">
            <span>회사 전체에서 옮겨 온 자료 · 지금 {SEC[f.effective_security].label}</span>
            <button className="font-semibold underline" onClick={() => onSec('confidential')} data-testid="conf-cand-set">기밀로 정하기</button>
            {onCandClear && <button className="text-ink-3 underline" onClick={onCandClear} data-testid="conf-cand-no">후보 아님</button>}
          </div>
        )}
        {suggestConf && (
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-red-700" data-testid="sec-suggest"><Lock className="size-3" />AI·규칙이 기밀을 제안했습니다
            {confEdit ? <><button className="font-semibold underline" onClick={() => onSec('confidential')} data-testid="sec-confirm">기밀로 정하기</button><button className="text-ink-3 underline" onClick={() => onSec(f.security)}>지금 등급 유지</button></>
              : <span className="text-ink-3">(기밀 관리자 확인 대기 — 그때까지 내부)</span>}
          </div>
        )}
      </div>
      {/* 12/01 넓은 화면 열(1280px 이상, 올린 사람은 1440px 이상) — 머리(LibSortHeader)와 같은 폭 */}
      <span className="hidden w-32 shrink-0 text-xs tabular-nums text-ink-2 xl:block" data-testid="lib-col-date">{fmtModified(f.updated_at)}</span>
      <span className="hidden w-20 shrink-0 truncate text-xs text-ink-2 xl:block" data-testid="lib-col-type">{kindLabel(f)}</span>
      <span className="hidden w-16 shrink-0 text-right text-xs tabular-nums text-ink-2 xl:block" data-testid="lib-col-size">{fmtSize(Number(f.size_bytes))}</span>
      <span className="hidden w-20 shrink-0 truncate text-xs text-ink-2 min-[1440px]:block" data-testid="lib-col-owner">{f.created_by_name}</span>
      <div className="flex shrink-0 items-center justify-end xl:min-w-36">
      <a href={`/api/library/${f.id}/download`} className="inline-flex size-9 items-center justify-center rounded-input text-ink-2 hover:bg-slate-100" aria-label={`${f.title} 내려받기`}><Download className="size-4" /></a>
      {f.can_undo && org && <button onClick={() => onOrganize('undo')} className="hidden size-9 items-center justify-center rounded-input text-ink-2 hover:bg-slate-100 sm:inline-flex" aria-label={`${f.title} 정리 되돌리기`} title="AI 정리 되돌리기"><Undo2 className="size-4" /></button>}
      {onMoveOut && <button onClick={onMoveOut} className="inline-flex size-9 items-center justify-center rounded-input text-ink-2 hover:bg-slate-100" aria-label={`${f.title} 본사·부서·팀으로 옮기기`} title="본사·부서·팀으로 옮기기" data-testid="library-row-move-out"><FolderSymlink className="size-4" /></button>}
      {org && RANK[f.level] >= RANK.edit && <button onClick={onEdit} className="inline-flex size-9 items-center justify-center rounded-input text-ink-2 hover:bg-slate-100" aria-label={`${f.title} 고치기`}><Pencil className="size-4" /></button>}
      {canDelete && <button onClick={onRemove} className="hidden size-9 items-center justify-center rounded-input text-red-600 hover:bg-red-50 sm:inline-flex" aria-label={`${f.title} 지우기`} data-testid="library-row-delete"><Trash2 className="size-4" /></button>}
      </div>
    </li>
  );
}

/** 기밀 자료 열람·내려받기·AI 참조 기록 */
function ConfLog({ onClose }: { onClose: () => void }) {
  const { data } = useApi<{ logs: { id: number; action: string; detail: any; created_at: string; user_name: string }[] }>('/api/library/confidential-log');
  const L: Record<string, string> = { 'library.confidential_open': '열람', 'library.confidential_download': '내려받기', 'library.confidential_ai': 'AI 참조' };
  return (
    <Modal open onClose={onClose} title="기밀 자료 열람 기록" wide>
      <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto text-sm" data-testid="conf-log">
        {data?.logs.map((l) => <li key={l.id} className="flex gap-2 py-1.5"><span className="w-20 shrink-0 font-medium">{L[l.action] ?? l.action}</span><span className="min-w-0 flex-1 truncate">{l.detail?.title}</span>
          <span className="shrink-0 text-xs text-ink-3">{l.user_name} · {fmtDateTime(l.created_at)}</span></li>)}
        {data && !data.logs.length && <li className="py-3 text-ink-3">기록이 없습니다</li>}
      </ul>
    </Modal>
  );
}

/** V13 4번 폴더 권한 (대표만): 등급마다 이 폴더(와 하위 폴더)를 좁힌다. "상속" = 상위 폴더·메뉴 권한을 따름 */
function FolderPerms({ folder, onClose }: { folder: string; onClose: () => void }) {
  const T = useTerms(); // 범용화 2단계: 회사별 용어(다짐은 지금 표현 그대로)
  const { data, reload } = useApi<{ perms: { folder: string; role: string; level: string }[] }>('/api/library/folder-perms');
  const roles = ['admin', 'dept_lead', 'site_manager', 'staff'] as const;
  const inherited = (role: string) => { const parts = folder.split('/'); for (let n = parts.length - 1; n >= 1; n--) { const p = data?.perms.find((x) => x.role === role && x.folder === parts.slice(0, n).join('/')); if (p) return `${p.folder} 설정`; } return '메뉴 권한'; };
  async function set(role: string, level: string) {
    try { await api('/api/library/folder-perms', { method: 'PUT', body: { folder, role, level: level || null } }); reload(); toast.ok('바꿨습니다'); } catch (e: any) { toast.error(e.message); }
  }
  return (
    <Modal open onClose={onClose} title={`"${folder}" 폴더 권한`}>
      <div className="space-y-2" data-testid="folder-perms">
        <p className="text-xs text-ink-2">하위 폴더는 이 설정을 그대로 따릅니다. 메뉴 권한(사용자 관리 → 메뉴 권한)보다 넓힐 수는 없습니다. 대표는 항상 모든 폴더를 봅니다.</p>
        {roles.map((r) => (
          <label key={r} className="flex items-center justify-between gap-2 text-sm">{T.role[r as Role]}
            <select className={cx(inputCls, 'h-9 w-44')} value={data?.perms.find((x) => x.folder === folder && x.role === r)?.level ?? ''} onChange={(e) => set(r, e.target.value)} aria-label={`${T.role[r as Role]} 폴더 권한`}>
              <option value="">상속 ({inherited(r)})</option><option value="none">안 보임</option><option value="view">보기</option><option value="edit">올리기</option><option value="delete">삭제</option>
            </select>
          </label>
        ))}
        <div className="flex justify-end"><Button variant="secondary" onClick={onClose}>닫기</Button></div>
      </div>
    </Modal>
  );
}

/**
 * #191 폴더 통째로 부서·팀(또는 회사 공통)으로 옮기기 — 대표·관리자. 옮길 곳을 고르면 서버가 미리보기 숫자를 계산(아무것도 바꾸지 않음):
 * 옮길 자료 · 남는 자료 · 등급을 옮겨 적는 자료 · 지금 보는 사람 → 옮긴 뒤 보는 사람(새로 보게 되는·못 보게 되는 사람). [옮기기] 뒤 [되돌리기]
 * #194 하위 폴더별 자료 수 · 체크를 끄면 그 하위 폴더(또는 폴더 바로 안 자료)는 남김 · 하위 폴더 '…' 메뉴에서도 열림
 * #197 회사 공통 전체(폴더 밖 낱개 자료 포함) → 본사 한 번에 — 기본 옮길 곳 = 본사 단위 · 옮긴 뒤 '기밀 후보' 표시 · ③ 고른 자료만 다른 부서·팀으로
 */
type MoveReq = { mode: 'folder' | 'whole' | 'ids'; folder?: string; ids?: string[]; /** #287 'mine' = 내 파일에서 꺼냄 */ from?: string; /** 끌어 놓은 뿌리(받는 곳 미리 고름) */ to?: string };
type MovePreview = { mode: MoveReq['mode']; folder: string; from: { key: string; name: string }; to: { key: string; name: string; unit?: string | null }; files: number; subfolders: number; raised: number;
  keptTask: number; keptSpace: number; permRules: number; mergeInto: number; sample: string[]; people: { before: number; after: number; gain: number; lose: number; gainNames: string[]; loseNames: string[] } | null;
  parts: { path: string; name: string; files: number; out: boolean }[] | null; direct: number; excluded: number; cand: number };
type MoveLog = { id: string; folder: string; mode: MoveReq['mode']; cand: number; from_name: string; to_name: string; moved: number; created_at: string; undone_at: string | null; created_by_name: string | null };
function FolderMove({ req, from, fromName, roots, space = 'work', onClose, onDone, onUndo }: { req: MoveReq; from: string; fromName: string; roots: Root[]; space?: string; onClose: () => void;
  onDone: (r: { id: string; label: string; toKey: string; moved: number }) => void; onUndo: (id: string) => Promise<void> }) {
  const { mode } = req;
  const targets = roots.filter((r) => r.kind !== 'mine' && r.key !== from);
  const fromMine = from === 'mine';
  // #197 대표 12/04: 회사 공통 전체는 본사로 — 기본 옮길 곳 = 본사 단위(없으면 첫 부서·팀) · #287 내 파일도 본사 먼저 · 끌어 놓은 뿌리가 있으면 그곳
  const [to, setTo] = useState(() => (req.to && targets.some((r) => r.key === req.to) ? req.to : undefined) ?? (mode === 'whole' || fromMine ? targets.find((r) => r.unit === 'hq')?.key : undefined) ?? targets.find((r) => r.kind === 'team')?.key ?? targets[0]?.key ?? '');
  // #287 고른 자료를 받는 곳의 어느 폴더에 넣을지(기본 = 지금 폴더 경로 그대로)
  const KEEP = '\u0000keep';
  const [toFolder, setToFolder] = useState(KEEP);
  useEffect(() => { setToFolder(KEEP); }, [to]);
  const destUrl = mode === 'ids' && to ? `/api/library?${new URLSearchParams({ limit: '1', roots: '1', space, ...(to.startsWith('team:') ? { scope: 'team', teamId: to.slice(5) } : { scope: to }) })}` : null;
  const { data: dest } = useApi<{ folders: { folder: string; n: number }[] }>(destUrl);
  const destFolders = [...new Set((dest?.folders ?? []).flatMap((f) => { const ps = f.folder.split('/').filter(Boolean); return ps.map((_, i) => ps.slice(0, i + 1).join('/')); }))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const [ex, setEx] = useState<string[]>([]);
  const [skipDirect, setSkipDirect] = useState(false);
  const [pv, setPv] = useState<MovePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { data: logs, reload: reloadLogs } = useApi<{ moves: MoveLog[] }>('/api/library/folder-move');
  const body = { mode, from, to, ...(mode === 'folder' ? { folder: req.folder } : {}), ...(mode === 'ids' ? { ids: req.ids, ...(toFolder !== KEEP ? { toFolder } : {}) } : {}), ...(ex.length ? { exclude: ex } : {}), ...(skipDirect ? { skipDirect: true } : {}) };
  const key = JSON.stringify(body);
  useEffect(() => {
    if (!to) return;
    let off = false; setLoading(true); setErr('');
    const t = setTimeout(() => api<MovePreview>('/api/library/folder-move', { body: { ...body, preview: true } })
      .then((r) => { if (!off) setPv(r); }).catch((e) => { if (!off) setErr(e.message); }) /* 빼기 칸은 남겨 다시 켤 수 있게 */.finally(() => { if (!off) setLoading(false); }), 200);
    return () => { off = true; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const toName = targets.find((x) => x.key === to)?.name ?? '';
  const what = mode === 'whole' ? `${fromName} 전체` : mode === 'ids' ? `고른 자료 ${req.ids?.length ?? 0}개` : `"${req.folder}" 폴더`;
  async function apply() {
    setBusy(true);
    try {
      const r = await api<{ id: string; moved: number; skipped: number; cand: number }>('/api/library/folder-move', { body });
      const label = `${what}를 ${toName}(으)로 옮겼습니다 — 자료 ${r.moved}개${r.cand ? ` · 기밀 후보 표시 ${r.cand}개` : ''}.`;
      toast.ok(label);
      onDone({ id: r.id, label, toKey: to, moved: r.moved });
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  }
  const P = pv?.people;
  const toggle = (path: string) => setEx((x) => (x.includes(path) ? x.filter((y) => y !== path) : [...x, path]));
  const title = fromMine ? (mode === 'ids' ? `내 파일 ${req.ids?.length ?? 0}개를 본사·부서·팀으로` : `내 파일 "${req.folder}" 폴더를 본사·부서·팀으로`)
    : mode === 'whole' ? `${fromName} 전체 옮기기` : mode === 'ids' ? `고른 자료 ${req.ids?.length ?? 0}개 다른 부서·팀으로` : `"${req.folder}" 폴더 통째로 옮기기`;
  return (
    <Modal open onClose={onClose} title={title}>
      <div className="space-y-3 text-sm" data-testid="folder-move" data-mode={mode}>
        <p className="text-xs text-ink-2">{fromMine ? `내가 올린 자료를 고른 곳으로 옮깁니다. 옮긴 뒤에는 그곳을 볼 수 있는 사람이 함께 봅니다(보안 등급은 그대로). 받는 곳은 내가 올릴 수 있는 곳만 보입니다.${mode === 'folder' ? ' 하위 폴더·자료가 같은 이름 그대로 옮겨 갑니다.' : ''}`
          : mode === 'whole' ? `폴더 밖 낱개 자료까지 ${fromName}의 자료를 모두 옮깁니다. 폴더 이름·자료 등급은 그대로이고 누가 보는지만 바뀝니다. 남길 폴더가 있으면 아래에서 체크를 끄세요.`
          : mode === 'ids' ? '고른 자료만 지금 폴더 경로 그대로 옮깁니다. 누가 보는지만 바뀝니다.'
          : '하위 폴더·자료가 같은 이름 그대로 옮겨 가고, 누가 보는지만 바뀝니다. 남길 하위 폴더가 있으면 아래에서 체크를 끄세요.'} 옮기기 전에 아래 숫자를 확인하세요. 옮긴 뒤 [되돌리기]로 원래대로 돌릴 수 있습니다.</p>
        <Field label="옮길 곳">
          <select className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} aria-label="옮길 곳" data-testid="folder-move-to">
            {targets.map((r) => <option key={r.key} value={r.key}>{'  '.repeat(r.depth)}{r.name}{r.unit === 'hq' ? ' (본사)' : ''}</option>)}
          </select>
        </Field>
        {mode === 'ids' && (
          <Field label="넣을 폴더" hint="그대로 두면 지금 폴더 이름 그대로 옮겨 갑니다">
            <select className={inputCls} value={toFolder} onChange={(e) => setToFolder(e.target.value)} aria-label="넣을 폴더" data-testid="folder-move-to-folder">
              <option value={KEEP}>지금 폴더 그대로</option>
              <option value="">맨 위(폴더 없음)</option>
              {destFolders.map((p) => <option key={p} value={p}>{'\u00A0\u00A0'.repeat(p.split('/').length - 1)}{p.split('/').pop()}</option>)}
            </select>
          </Field>
        )}
        {err && <ErrorBox error={{ message: err }} />}
        {!pv && !err && <div className="flex items-center gap-2 text-xs text-ink-3"><Loader2 className="size-3.5 animate-spin" />미리보기 계산 중</div>}
        {pv && mode !== 'ids' && (!!pv.parts?.length || pv.direct > 0) && (
          <div className="rounded-card border border-line" data-testid="folder-move-parts">
            <div className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-xs">
              <p className="min-w-0 flex-1 font-semibold text-ink-2">옮길 것 — 체크를 끄면 그 폴더는 {fromName}에 남깁니다</p>
              <button type="button" className="hit shrink-0 text-ink-2 underline" data-testid="folder-move-parts-all"
                onClick={() => { const all = !ex.length && !skipDirect; setEx(all ? (pv.parts ?? []).map((x) => x.path) : []); setSkipDirect(all && pv.direct > 0); }}>{!ex.length && !skipDirect ? '모두 끄기' : '모두 켜기'}</button>
            </div>
            <ul className="max-h-44 divide-y divide-line overflow-y-auto">
              {pv.direct > 0 && (
                <li><label className="flex items-center gap-2 px-3 py-1.5 text-xs">
                  <input type="checkbox" checked={!skipDirect} onChange={() => setSkipDirect(!skipDirect)} data-testid="folder-move-direct" />
                  <FileText className="size-4 shrink-0 text-ink-3" /><span className="min-w-0 flex-1 truncate">{mode === 'whole' ? '폴더 밖 낱개 자료' : '이 폴더 바로 안 자료'}</span><span className="shrink-0 tabular-nums text-ink-3">{pv.direct}개</span>
                </label></li>
              )}
              {pv.parts?.map((x) => (
                <li key={x.path}><label className="flex items-center gap-2 px-3 py-1.5 text-xs">
                  <input type="checkbox" checked={!ex.includes(x.path)} onChange={() => toggle(x.path)} data-testid="folder-move-part" data-path={x.path} />
                  <Folder className="size-4 shrink-0 text-amber-500" /><span className="min-w-0 flex-1 truncate">{x.name}</span><span className="shrink-0 tabular-nums text-ink-3">{x.files}개</span>
                </label></li>
              ))}
            </ul>
          </div>
        )}
        {pv && !err && (
          <div className={cx('space-y-1.5 rounded-card border border-line bg-slate-50 p-3', loading && 'opacity-60')} data-testid="folder-move-preview" data-files={pv.files} data-gain={P?.gain ?? 0} data-lose={P?.lose ?? 0} data-cand={pv.cand} aria-busy={loading}>
            <p><b>{pv.from.name}</b> → <b>{pv.to.name}</b> · 자료 <b>{pv.files}개</b>{pv.subfolders ? ` · 하위 폴더 ${pv.subfolders}개` : ''}{pv.excluded ? ` · 남기는 자료 ${pv.excluded}개` : ''}</p>
            {P && <p data-testid="folder-move-people">보는 사람: 지금 <b>{P.before}명</b> → 옮긴 뒤 <b>{P.after}명</b></p>}
            {P && P.gain > 0 && <p className="text-amber-800" data-testid="folder-move-gain">새로 보게 되는 사람 {P.gain}명: {P.gainNames.join(', ')}{P.gain > P.gainNames.length ? ` 외 ${P.gain - P.gainNames.length}명` : ''}</p>}
            {P && P.lose > 0 && <p data-testid="folder-move-lose">못 보게 되는 사람 {P.lose}명: {P.loseNames.join(', ')}{P.lose > P.loseNames.length ? ` 외 ${P.lose - P.loseNames.length}명` : ''}</p>}
            {(pv.keptTask > 0 || pv.keptSpace > 0) && <p className="text-xs text-ink-2" data-testid="folder-move-kept">{[pv.keptTask ? `업무 첨부 ${pv.keptTask}개` : '', pv.keptSpace ? `영업·마케팅 자료 ${pv.keptSpace}개` : ''].filter(Boolean).join(' · ')}는 회사 전체에 그대로 둡니다(그 업무·공간을 보는 사람이 봄).</p>}
            {pv.raised > 0 && <p className="text-xs text-ink-2">회사 폴더 보안 등급(내부·기밀)이 걸린 자료 {pv.raised}개는 그 등급을 자료에 옮겨 적습니다 — 지금 보는 등급 그대로이고, 일괄로 올리는 것이 아닙니다.</p>}
            {pv.cand > 0 && <p className="text-xs text-red-800" data-testid="folder-move-cand">옮긴 뒤 {pv.to.name} 자료 {pv.cand}개에 &lsquo;기밀 후보&rsquo; 표시가 붙습니다. 등급은 바꾸지 않으니, 대표가 자료마다 기밀로 정하거나 표시를 지우세요.</p>}
            {pv.mergeInto > 0 && <p className="text-xs text-ink-2">{mode === 'whole' ? `${pv.to.name}에 이미 있는 자료 ${pv.mergeInto}개와 함께 놓입니다(같은 이름 폴더는 합쳐짐).` : `옮길 곳에 같은 이름 폴더가 있어 자료 ${pv.mergeInto}개와 합쳐집니다.`}</p>}
            {pv.permRules > 0 && <p className="text-xs text-ink-2">{pv.to.key === 'company' ? `회사 전체의 이 폴더에 걸린 역할별 폴더 권한 ${pv.permRules}개가 적용됩니다.` : `역할별 폴더 권한 ${pv.permRules}개는 부서·팀 자료에는 쓰이지 않습니다(그 부서·팀 구성원 기준).`}</p>}
            {pv.files === 0 && <p className="text-xs text-ink-2">{mode === 'whole' ? '옮길 자료가 없습니다(빈 폴더만 옮김).' : '자료 없이 빈 폴더만 옮깁니다.'}</p>}
          </div>
        )}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>취소</Button>
          <Button onClick={apply} disabled={!pv || !!err || busy || loading || (pv.files === 0 && pv.subfolders === 0)} data-testid="folder-move-apply">{busy ? <><Loader2 className="animate-spin" />옮기는 중</> : mode === 'whole' ? `${pv?.files ?? ''}개 옮기기` : '옮기기'}</Button></div>
        {!!logs?.moves.length && (
          <div className="border-t border-line pt-2" data-testid="folder-move-log">
            <p className="mb-1 text-xs font-semibold text-ink-2">최근 옮기기</p>
            <ul className="space-y-1">
              {logs.moves.slice(0, 5).map((m) => (
                <li key={m.id} className="flex items-center gap-2 text-xs text-ink-2">
                  <span className="min-w-0 flex-1 truncate">{m.mode === 'whole' ? `${m.from_name} 전체` : m.mode === 'ids' ? '고른 자료' : m.folder} · {m.from_name} → {m.to_name} · {m.moved}개 · {fmtDateTime(m.created_at)}</span>
                  {m.undone_at ? <span className="shrink-0 text-ink-3">되돌림</span>
                    : <button className="hit shrink-0 font-semibold text-ink underline" onClick={async () => { await onUndo(m.id); reloadLogs(); }} data-testid="folder-move-log-undo">되돌리기</button>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** #194 하위 폴더 카드의 '…' 메뉴 — 부서·팀으로 옮기기(대표·관리자) */
function SubFolderMenu({ name, onMove }: { name: string; onMove: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={ref} type="button" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} aria-label={`${name} 폴더 메뉴`} aria-haspopup="dialog" aria-expanded={open} data-testid="subfolder-menu"
        className="absolute right-1 top-1/2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-input text-ink-3 hover:bg-slate-100"><MoreHorizontal className="size-4" /></button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={ref} width={200} title={`${name} 폴더`}>
        <button type="button" onClick={() => { setOpen(false); onMove(); }} className="flex w-full items-center gap-2 rounded-input px-3 py-2.5 text-left text-sm hover:bg-slate-50" data-testid="subfolder-move">
          <FolderSymlink className="size-4 shrink-0" />부서·팀으로 옮기기</button>
      </Popover>
    </>
  );
}

/** #288(대표 12/10 '기존 파일명 그대로 정리되길 희망'): AI 정리 때 제목도 새로 짓는지 — 회사 설정, 기본 꺼짐(제목 = 올린 파일 이름) */
function AutoTitleSwitch() {
  const { data, reload } = useApi<{ on: boolean; canEdit: boolean }>('/api/library/auto-title');
  if (!data) return null;
  const flip = async (on: boolean) => { try { await api('/api/library/auto-title', { method: 'PUT', body: { on } }); reload(); toast.ok(on ? 'AI 가 제목도 새로 짓습니다' : '제목은 올린 파일 이름 그대로 둡니다'); } catch (e: any) { toast.error(e.message); } };
  return (
    <label className="flex items-start gap-2 rounded-card border border-line bg-slate-50 px-3 py-2 text-xs text-ink-2" data-testid="library-auto-title">
      <input type="checkbox" className="mt-0.5" checked={data.on} disabled={!data.canEdit} onChange={(e) => flip(e.target.checked)} aria-label="AI 정리 때 제목도 새로 짓기" />
      <span><b className="text-ink">AI 정리 때 제목도 새로 짓기</b> — 끄면(기본) 제목은 올린 파일 이름 그대로 두고, AI 가 지은 이름은 설명에만 넣어 검색에 걸리게 합니다.</span>
    </label>
  );
}
