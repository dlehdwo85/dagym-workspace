'use client';
import { dtf } from '@/lib/dtf';
import { RoleBadge } from '@/components/RoleBadge';
import { useEffect, useRef, useState } from 'react';
import { SpacesTab } from '@/components/SpacesTab';
import { AutoAssignSection, SpaceChoiceSection, choiceOf, EXTRA, type SpaceChoice } from '@/components/admin/PersonSheet';
import { SPACE_META } from '@/components/spaceMeta';
import { useRouter } from 'next/navigation';
import { api, useApi } from '@/components/client';
import { useMultiSite, useSession, useTerms } from '@/components/session';
import { Button, ErrorBox, Field, Loading, Modal, askConfirm, cx, fmtDateTime, inputCls, refreshBadges, toast } from '@/components/ui';
import { TeamPath, TeamPicker } from '@/components/TeamPicker';
import { type Role } from '@/lib/types';
import { ROLES, shownRoles } from '@/lib/terms';
import { MenuPermsTab } from '@/components/MenuPerms';
import { PersonMenusSection } from '@/components/admin/PermBundles';
import { APP_GET_URL, inviteGuideText } from '@/lib/storeLinks';
import { LeadChip, TeamsTab } from '@/components/Teams';
import { iGa, leadTitle } from '@/lib/orgKinds';
import { AlertTriangle, Lock, MoreHorizontal } from 'lucide-react';
import { Popover } from '@/components/TaskQuick';
import { OffboardModal } from '@/components/admin/Offboard';
import { DeleteUserModal } from '@/components/admin/DeleteUser';
import { AssigneeRulesTab } from '@/components/admin/AssigneeRules';
import { SendContractModal, type ContractPreset } from '@/components/admin/Contracts'; // #116 전자계약서(입사 서류 목록은 #216부터 /contracts › 직원 입사 서류)
import { JoinLinkPanel } from '@/components/admin/JoinLinkPanel';
import { SameNameWarn } from '@/components/admin/SameName';
import { nameKey } from '@/lib/sameName';
import { siteLabel } from '@/lib/siteLabel';
import { SitesSection } from '@/components/admin/Sites';
import { EmailTypoHint } from '@/components/EmailTypoHint';

const STATUS: Record<string, string> = { invited: '초대됨', active: '사용 중', disabled: '사용 중지', left: '퇴사' };
/** #213-3(대표 12/05): 사용자 표 — 768 이상은 표, 그보다 좁으면 같은 줄을 카드로(이름 한 줄 · 권한·상태·최근 로그인 한 줄 · 소속 한 줄, 단추는 오른쪽 위 ⋯) */
const TBL = 'block w-full text-sm md:table';
const THEAD = 'hidden bg-slate-50 text-left text-xs text-slate-500 md:table-header-group';
const TBODY = 'block divide-y md:table-row-group';
const TR = 'relative flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2.5 md:static md:table-row md:p-0';
const TD = 'min-w-0 md:table-cell md:p-2';
const ACT = 'absolute right-1 top-1.5 md:static md:table-cell md:whitespace-nowrap md:p-2 md:text-right';
/** 줄 단추: PC 는 그대로 나란히, 휴대폰은 ⋯ 를 누르면 아래에서 올라오는 목록(열 때만 그려서 단추가 두 벌 생기지 않음).
 *  목록은 단추 자기 동작이 끝난 뒤(바깥으로 올라온 클릭에서) 닫는다 — 먼저 닫으면 단추가 사라져 [편집] 창이 안 열림 */
function RowActions({ name, children }: { name: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (<>
    <span className="hidden md:inline">{children}</span>
    <button ref={ref} type="button" className="inline-flex size-9 items-center justify-center rounded-full text-ink-2 hover:bg-slate-100 md:hidden" onClick={() => setOpen(true)} aria-label={`${name} 관리`} aria-haspopup="dialog" aria-expanded={open} data-testid="user-actions"><MoreHorizontal className="size-5" /></button>
    <Popover open={open} onClose={() => setOpen(false)} anchor={ref} width={200} title={name}>
      <div className="flex flex-col items-stretch [&>button]:justify-start" onClick={(e) => { if ((e.target as HTMLElement).closest('button')) setOpen(false); }} data-testid="user-actions-menu">{children}</div>
    </Popover>
  </>);
}

function UnitChecks({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  // 관리자 화면: 앱 심사용 격리 조직도 포함한 전체 조직
  const all = useApi<{ units: any[] }>('/api/admin/org-units');
  return (
    <div className="max-h-48 space-y-1 overflow-y-auto rounded border p-2">
      {(all.data?.units ?? []).filter((o) => o.active).map((o) => (
        <label key={o.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))} />{o.name}
          {o.is_demo && <span className="rounded bg-amber-100 px-1 text-[11px] text-amber-800">앱 심사용 격리</span>}
        </label>
      ))}
    </div>
  );
}

/** #216(데스크톱 12/05 추천안 · 대표 '추천대로') 탭 6 → 4: [사람] · [부서·팀](맨 위 회사 공간) · [권한 묶음](대표, 2단계) · [자동 담당](회사 단위 규칙).
 *  [공간]은 부서·팀 탭(회사 공간 켜기)과 사람 설정 ④로, [전자계약서]는 /contracts › 직원 입사 서류로 옮김. 예전 주소(?tab=spaces·contracts)는 새 자리로 */
type Tab = 'users' | 'teams' | 'menus' | 'assignees';
export default function UsersPage() {
  const { user } = useSession();
  const router = useRouter();
  const [tab, setTabState] = useState<Tab>('users');
  // 탭을 주소(?tab=)에도 남김 → 팀 보드 등 하위 화면에서 뒤로 오면 그 탭이 다시 열림
  const setTab = (t: Tab) => { setTabState(t); try { const u = new URL(window.location.href); if (t === 'users') u.searchParams.delete('tab'); else u.searchParams.set('tab', t); window.history.replaceState(window.history.state, '', u.toString()); } catch {} };
  // 대기열 ①(10/19): 팀 보드 뒤로가기 등 ?tab=teams 로 오면 그 탭
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'contracts') { router.replace('/contracts?view=hr'); return; }
    if (t === 'spaces') { setTab('teams'); return; }
    if (t === 'teams' || t === 'menus' || t === 'assignees') setTabState(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [openPerson, setOpenPerson] = useState<string | null>(null); // 데스크톱 12/05: [권한 묶음] 탭 '사람별 예외' → 그 사람 설정 ⑤
  const isAdm = ['owner', 'admin'].includes(user.role);
  const tabs = [['users', '사람'], ['teams', '부서·팀'], ...(user.role === 'owner' ? [['menus', '권한 묶음']] : []), ...(isAdm ? [['assignees', '자동 담당']] : [])] as [Tab, string][];
  return (
    <div className="space-y-3">
      {/* #213-1(대표 12/05 '상단 글자가 잘림'): 휴대폰(768 미만)은 탭을 격자로 한눈에(4개면 2열, 3개 이하는 한 줄) · 글자 줄바꿈 금지 */}
      <div className={cx('gap-1.5 md:flex', tabs.length > 3 ? 'grid grid-cols-2' : 'flex')} role="tablist" aria-label="사용자 관리" data-testid="users-tabs">
        {tabs.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`tab-${k}`}
            className={cx('whitespace-nowrap rounded-full border px-2 py-1 text-sm md:px-3', tab === k ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-line bg-white text-ink-2')}>{l}</button>
        ))}
      </div>
      {tab === 'users' ? <Users onTab={setTab} openId={openPerson} onOpened={() => setOpenPerson(null)} /> : tab === 'teams' ? <>{isAdm && <SpacesTab />}<TeamsTab /><SitesSection /></> : tab === 'assignees' ? <AssigneeRulesTab /> : <MenuPermsTab onOpenPerson={(id) => { setOpenPerson(id); setTab('users'); }} />}
    </div>
  );
}

/** #216 사람 설정 칸 — 위 칩을 누르면 그 칸으로 */
const SECS = [['basic', '기본'], ['teams', '소속'], ['role', '역할'], ['spaces', '공간'], ['menus', '메뉴 권한'], ['auto', '자동 담당'], ['account', '계정']] as const;
function Sec({ id, n, title, hint, children }: { id: string; n: string; title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={`ps-${id}`} className="scroll-mt-16 space-y-2 border-t border-line pt-3 first:border-t-0 first:pt-0" data-testid={`person-sec-${id}`}>
      <h3 className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold"><span className="text-brand-700">{n}</span>{title}{hint && <span className="text-xs font-normal text-ink-3">{hint}</span>}</h3>
      {children}
    </section>
  );
}

function Users({ onTab, openId, onOpened }: { onTab: (t: Tab) => void; openId?: string | null; onOpened?: () => void }) {
  const T = useTerms(); // 범용화 2단계: 회사별 용어(다짐은 지금 표현 그대로)
  const { user, dir, menus, tenant, features } = useSession(); const multiSite = useMultiSite();
  const badgeKo = (tenant?.roleBadge ?? 'en') === 'ko'; // 데스크톱 12/05: 한글 배지면 배지 글자 = 권한 이름 → 권한 칸에 한 번만
  const canEdit = (menus?.admin_users ?? 'none') === 'edit'; // V14 7번: 조회만이면 읽기 전용
  const { data, error, loading, reload } = useApi<{ users: any[] }>('/api/admin/users');
  const [inv, setInv] = useState<any>(null);
  const [invKey, setInvKey] = useState(0); // 초대 창을 열 때마다 조직·팀 목록 새로 읽기(새로 만든 조직·팀이 바로 보이게)
  const teamsList = useApi<{ teams: any[] }>('/api/teams');
  const spaceInfo = useApi<{ spaces: string[] }>('/api/spaces');
  const [link, setLink] = useState('');
  const [mailRes, setMailRes] = useState<{ mail: string; to: string } | null>(null); // 대표 11/20 #1083: 방금 만든 초대의 메일 결과(보냄·못 보냄)
  const [edit, setEdit] = useState<any>(null);
  // #297 지점 보고 작성·검토 담당(읽기만 — 바꾸기는 [부서·팀 › 현장]) · 지점 보고를 쓰는 회사·관리자만
  const reportSites = useApi<{ sites: { id: string; name: string; hidden: boolean; writerUserId?: string | null; reviewerUserId?: string | null }[] }>(edit && features.branchReport && (user.role === 'owner' || user.role === 'admin') ? '/api/admin/sites' : null);
  // 데스크톱 12/05: [권한 묶음] 탭 '사람 설정에서 고치기' → 이 사람 설정을 열고 ⑤ 메뉴 권한으로
  useEffect(() => {
    if (!openId || !data) return;
    const u = data.users.find((x) => x.id === openId);
    onOpened?.();
    if (!u) return;
    setEdit({ ...u });
    setTimeout(() => document.getElementById('ps-menus')?.scrollIntoView({ block: 'start' }), 250); // openId 가 곧 비워지므로 정리 함수로 끊지 않음
  }, [openId, data]); // eslint-disable-line react-hooks/exhaustive-deps
  // #212 담당 현장 — 현장 목록(지점 보고의 목록)이 있는 회사만. 표시·담당 후보 정렬용이고 보는 권한과는 따로
  const sites = dir.sites ?? [];
  const siteRefs = (ids?: string[]) => (ids ?? []).map((id) => sites.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
  const [contract, setContract] = useState<ContractPreset | null>(null); // #116 전자계약서 보내기(초대 직후·줄 버튼)
  const [withContract, setWithContract] = useState(false);
  const [sameOk, setSameOk] = useState(false); // #211 ③-1 같은 이름 계정 확인
  const [review, setReview] = useState<{ email: string; name: string } | null>(null);
  const [reviewMsg, setReviewMsg] = useState('');
  // 로컬 검수 10/17: 심사용 체험 계정은 직원 목록에 섞지 않고 접어 둠
  const [showDemo, setShowDemo] = useState(false);
  // 대표 10/20 7): 퇴사 처리·인수인계·복직 + 목록 필터(사용 중 / 퇴사)
  const [off, setOff] = useState<{ id: string; mode: 'leave' | 'handover' } | null>(null);
  const [showLeft, setShowLeft] = useState(false); // #211 ② [재직 중 n] / [퇴사자 n] 나눠 보기
  const [del, setDel] = useState<string | null>(null); // #211 ① 계정 삭제 창
  // #215 한 번도 들어오지 않은 초대 계정(초대 중·초대 취소됨) — 재직 중 숫자에서 빼고 표 아래 '초대 중 · 초대 취소' 묶음으로
  const neverJoined = (u: any) => u.status === 'invited' || (u.status === 'disabled' && !u.has_password && !u.last_login_at);
  const leftN = data?.users.filter((u: any) => u.status === 'left' && (showDemo || !u.is_demo)).length ?? 0;
  const activeN = data?.users.filter((u: any) => u.status !== 'left' && !neverJoined(u) && (showDemo || !u.is_demo)).length ?? 0;
  const isAdminMe = user.role === 'owner' || user.role === 'admin';
  // #211 ① 계정 삭제 단추: 대표·관리자(편집 권한) · 본인·대표 계정·심사용 계정 빼고(남긴 자료 확인은 창에서)
  // #215(대표 12/05): 퇴사자 탭과 '초대 중 · 초대 취소' 묶음에만 — 재직 중인 사람은 먼저 퇴사 처리
  const canDel = (u: any) => canEdit && isAdminMe && u.id !== user.id && u.role !== 'owner' && !u.is_demo && (u.status === 'left' || neverJoined(u));
  const mmdd = (d: string) => d.slice(5, 10).replace('-', '/');
  const daysLeft = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${todayK}T00:00:00Z`)) / 864e5);
  const todayK = dtf('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  // #215: 기한(30일) 안 = [복직], 지난 뒤 = 대표·관리자만 [다시 들이기](같은 계정을 되살려 예전 기록을 이어 감). 부서·팀은 다시 넣어야 함
  async function rejoin(u: any, late = false) {
    const teams = (u.left_teams ?? []).map((t: any) => t.path).join(', ');
    const msg = late ? `${u.name}님을 다시 들일까요?\n\n복직 기한(퇴사일부터 30일)이 지났지만 같은 계정을 되살려 예전 업무·기록을 그대로 이어 갑니다. 새 초대는 필요 없습니다.` : `${u.name}님을 복직 처리할까요? (퇴사일부터 30일 안)`;
    if (!(await askConfirm(`${msg}${teams ? `\n\n퇴사 당시 소속: ${teams} — 부서·팀은 복직 뒤 [편집]에서 다시 넣어 주세요` : ''}`, { title: late ? '다시 들이기' : '복직 처리', ok: late ? '다시 들이기' : '복직' }))) return;
    try { await api(`/api/admin/users/${u.id}/rejoin`, { body: {} }); toast.ok(late ? '다시 들였습니다 — 부서·팀을 넣어 주세요' : '복직 처리했습니다'); reload(); } catch (e: any) { toast.error(e.message); }
  }
  const demoN = data?.users.filter((u: any) => u.is_demo).length ?? 0;
  const allUnits = useApi<{ units: any[] }>('/api/admin/org-units');
  const roles = ROLES.filter((r) => r !== 'owner' || user.role === 'owner');
  // #211 ③-1: 초대 창에 넣는 이름과 같은 이름의 계정(같은 이메일 = 다시 초대는 뺌, 심사용 체험 계정도 뺌)
  const sameInv: any[] = inv?.name?.trim() ? (data?.users ?? []).filter((u: any) => !u.is_demo && nameKey(u.name) === nameKey(inv.name) && u.email.toLowerCase() !== String(inv.email ?? '').trim().toLowerCase()) : [];

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    if (sameInv.length && !sameOk) { toast.error('같은 이름의 계정이 있습니다 — 다른 사람이면 \'다른 사람입니다\'를 확인하세요'); return; }
    try { const r = await api('/api/admin/users', { body: inv }); setMailRes({ mail: r.mail, to: inv.email });
      if (r.lead?.set) toast.ok(`${r.lead.teamName}의 장으로 지정했습니다`); else if (r.lead?.keptLead) toast.ok(`${r.lead.teamName}에는 이미 장(${r.lead.keptLead})이 있어 장은 그대로 두었습니다 — 바꾸려면 부서·팀 탭에서`); setLink(location.origin + r.path); const wc = withContract ? { userId: r.userId as string, name: inv.name as string, email: inv.email as string } : null; setInv(null); reload(); if (wc) setContract(wc); } catch (er: any) { toast.error(er.message); }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    // #681: 이 사람이 장이던 곳에서 빼면 새 장을 같이 정함(고르지 않으면 '장 없음'으로 남고 알림)
    const lostIds = new Set(lostLeads(edit).map((t: any) => t.id));
    const newLeads = Object.entries((edit.newLeads ?? {}) as Record<string, string>).filter(([tid, uid]) => uid && lostIds.has(tid)).map(([teamId, userId]) => ({ teamId, userId }));
    try {
      // #216 ④ 쓰는 공간: 바꾼 칸만(팀 기본 따르기 = null) · 관리자는 공간을 고르지 않음
      const sc: SpaceChoice | undefined = edit.spaceChoice; const sc0 = choiceOf(edit.space_ex);
      const spaces = sc && isAdminMe && !['owner', 'admin'].includes(edit.role) ? Object.fromEntries(EXTRA.filter((k) => sc[k] !== sc0[k]).map((k) => [k, sc[k]])) : {};
      const r = await api(`/api/admin/users/${edit.id}`, { method: 'PATCH', body: { name: edit.name, title: edit.title, titleShort: edit.title_short ?? null, role: edit.role, status: edit.status === 'invited' ? undefined : edit.status, orgUnitIds: edit.org_unit_ids , ...(edit.teamIds ? { teamIds: edit.teamIds, primaryTeamId: edit.primaryTeamId ?? null } : {}), ...(newLeads.length ? { newLeads } : {}), ...(sites.length && !edit.is_demo ? { siteIds: edit.siteIds ?? edit.site_ids ?? [] } : {}), ...(Object.keys(spaces).length ? { spaces } : {})} });
      const empty: { name: string; kind: string }[] = r?.leadless ?? [];
      if (empty.length) toast.info(`저장했습니다 — ${empty.map((t) => `${t.name}의 ${leadTitle(t.kind)}`).join(', ')}${iGa(leadTitle(empty[empty.length - 1].kind))} 비었습니다. 부서·팀 탭에서 정하세요`);
      else toast.ok('저장했습니다');
      setEdit(null); reload(); teamsList.reload(); refreshBadges();
    } catch (er: any) { toast.error(er.message); }
  }
  /** #681 편집 중 소속에서 빠지는데 이 사람이 장인 곳 */
  const lostLeads = (e: any) => { const ids: string[] = e.teamIds ?? (e.teams ?? []).map((t: any) => t.id); return (e.teams ?? []).filter((t: any) => t.lead && !ids.includes(t.id)); };
  async function reset(u: any) {
    try { const r = await api(`/api/admin/users/${u.id}/reset-password`, { body: {} }); setMailRes(null); setLink(location.origin + r.path); } catch (er: any) { toast.error(er.message); }
  }
  async function cancelInv(u: any) {
    if (!(await askConfirm(`${u.name}(${u.email}) 초대를 취소할까요?\n\n보낸 초대 링크는 더 쓸 수 없고, 목록에는 '초대 취소됨'으로 남습니다. 다시 초대하려면 [+ 직원 초대]에 같은 이메일을 넣으세요.`, { title: '초대 취소', ok: '초대 취소', danger: true }))) return;
    try { await api(`/api/admin/users/${u.id}/cancel-invite`, { body: {} }); toast.ok(`${u.name} 초대를 취소했습니다`); reload(); } catch (er: any) { toast.error(er.message); }
  }
  async function reinvite(u: any) {
    try { const r = await api('/api/admin/users', { body: { email: u.email, name: u.name, role: u.role, orgUnitIds: u.org_unit_ids, title: u.title ?? undefined } }); setMailRes({ mail: r.mail, to: u.email }); setLink(location.origin + r.path); reload(); } catch (er: any) { toast.error(er.message); }
  }
  const unitName = (id: string) => allUnits.data?.units.find((o) => o.id === id)?.name ?? dir.orgUnits.find((o) => o.id === id)?.name ?? '';
  async function setupReview(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api('/api/admin/review-account', { body: review });
      setReview(null); reload(); allUnits.reload();
      setReviewMsg(r.alreadyActive ? '이미 비밀번호를 정한 심사용 계정입니다. 예시 데이터만 새로 만들었습니다.' : '초대 링크에서 비밀번호를 직접 정하세요. 그 아이디·비밀번호를 TestFlight "베타 앱 심사 정보"에 입력합니다.');
      setMailRes(null); if (r.invitePath) setLink(location.origin + r.invitePath); else toast.ok('예시 데이터를 새로 만들었습니다');
    } catch (er: any) { toast.error(er.message); }
  }
  // #216 목록 공간 칸: 회사가 켠 영업·마케팅 중 이 사람이 쓰는 것 + 예외 수(공간 개인 지정 + 메뉴 권한 개인 예외)
  const onExtra = EXTRA.filter((k) => (spaceInfo.data?.spaces ?? []).includes(k));
  const isAdminRole = (r: string) => r === 'owner' || r === 'admin';
  const spaceEx = (u: any) => (isAdminRole(u.role) ? 0 : EXTRA.filter((k) => onExtra.includes(k) && typeof u.space_ex?.[k] === 'boolean').length);
  const exOf = (u: any) => spaceEx(u) + (u.menu_ex ?? 0);
  /** 사람 설정 ④: 고른 소속(편집 중이면 그 값)의 팀 기본 공간 — 팀 목록을 못 읽으면 서버가 준 '받은 곳' 이름으로 */
  const sheetTeams = (e: any): { id: string; name: string; default_spaces?: string[] }[] => {
    const ids: string[] = e.teamIds ?? (e.teams ?? []).map((t: any) => t.id);
    const all = teamsList.data?.teams;
    if (all) return ids.map((id) => all.find((t: any) => t.id === id)).filter(Boolean) as any[];
    return EXTRA.flatMap((k) => ((e.space_from?.[k] ?? []) as string[]).map((n) => ({ id: `${k}:${n}`, name: n, default_spaces: [k] })));
  };
  const inviteRows = data?.users.filter((u: any) => (showDemo || !u.is_demo) && u.status !== 'left' && neverJoined(u)) ?? [];
  const userRow = (u: any) => (
              <tr key={u.id} className={cx(TR, u.status !== 'active' && u.status !== 'invited' && 'text-slate-400')}>
                <td className={cx(TD, 'basis-full pr-10 md:pr-2')}><div className="font-medium">{u.name}{u.is_demo && <span className="ml-1.5 rounded bg-amber-100 px-1.5 text-[11px] font-medium text-amber-800">심사용</span>}{!u.has_password && u.social?.length > 0 && <span className="ml-1.5 rounded bg-sky-50 px-1.5 text-[11px] font-medium text-sky-800" title="아이폰 앱은 이메일·비밀번호로만 로그인합니다 — 아이폰을 쓰면 [재설정 링크]로 비밀번호를 만들게 해 주세요" data-testid="user-social-only">{u.social.map((p: string) => ({ kakao: '카카오', naver: '네이버', google: 'Google', apple: 'Apple' } as Record<string, string>)[p] ?? p).join('·')}만 · 비밀번호 없음</span>}</div><div className="break-all text-xs text-slate-500">{u.email}{u.title ? ` · ${u.title}` : ''}{u.title_short ? ` (${u.title_short})` : ''}</div>{siteRefs(u.site_ids).length > 0 && <div className="text-xs text-brand-700" title={siteRefs(u.site_ids).map((x) => x.name).join(', ')} data-testid="user-sites">담당 현장 · {siteLabel(siteRefs(u.site_ids))}</div>}</td>
                <td className={TD}><span className="flex items-center gap-1.5 whitespace-nowrap"><RoleBadge role={u.role} guest={u.is_demo} size="sm" />{(!badgeKo || u.is_demo) && <span className="text-xs text-ink-2" data-testid="user-role-name">{T.role[u.role as Role]}</span>}</span>
                  {u.confidential && <span className={cx('mt-0.5 inline-flex items-center gap-0.5 whitespace-nowrap rounded px-1 text-[11px] font-medium', u.confidential !== 'none' ? 'bg-red-50 text-red-800' : 'text-ink-3')} title="기밀 자료 열람 — 사람 설정 ⑤ 메뉴 권한에서 바꿉니다" data-testid="user-confidential" data-level={u.confidential}>{u.confidential !== 'none' && <Lock size={11} aria-hidden />}기밀 {u.confidential !== 'none' ? '가능' : '불가'}</span>}</td>
                <td className={cx(TD, 'text-xs')} data-testid="user-spaces"><span className="flex flex-wrap items-center gap-1">
                  {onExtra.length > 0 && isAdminRole(u.role) ? <span className="text-ink-3" title="대표·관리자는 회사가 켠 공간을 모두 씁니다">공간 모두</span>
                    : !onExtra.some((k) => (u.spaces ?? []).includes(k)) ? <span className="whitespace-nowrap text-ink-3" title={onExtra.length ? '영업·마케팅 공간은 쓰지 않습니다' : '회사가 켠 공간이 업무뿐입니다'} data-testid="user-space-work">업무만</span> /* 데스크톱 12/05: 빈칸이면 빠진 것처럼 보임 */
                    : onExtra.filter((k) => (u.spaces ?? []).includes(k)).map((k) => <span key={k} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-line px-1.5" title={typeof u.space_ex?.[k] === 'boolean' ? '개인 지정' : `${(u.space_from?.[k] ?? []).join(', ')}에서 받음`} data-testid="user-space" data-space={k}><span className="size-2 rounded-full" style={{ background: SPACE_META[k].color }} aria-hidden />{SPACE_META[k].short}</span>)}
                  {!isAdminRole(u.role) && [...new Set(((u.teams ?? []) as any[]).map((t) => t.bundle).filter(Boolean))].map((b) => <span key={b} className="whitespace-nowrap rounded bg-brand-50 px-1 text-[11px] font-medium text-brand-700" title="부서·팀 권한 묶음" data-testid="user-bundle">묶음 {b}</span>)}
                  {exOf(u) > 0 && <span className="whitespace-nowrap rounded bg-amber-50 px-1 text-[11px] font-medium text-amber-800" title={`공간 개인 지정 ${spaceEx(u)} · 메뉴 권한 개인 예외 ${u.menu_ex ?? 0}`} data-testid="user-exceptions" data-n={exOf(u)}>예외 {exOf(u)}</span>}
                </span></td>
                <td className={cx(TD, 'order-last basis-full text-xs md:order-none')}>{(u.teams ?? []).length ? (u.teams as any[]).map((t, i) => <span key={t.id} className="mr-1.5 inline-flex items-center gap-0.5"><TeamPath path={t.path} />{t.primary && (u.teams as any[]).length > 1 && <span className="rounded bg-brand-50 px-1 text-[10px] text-brand-700">주</span>}{t.lead && <LeadChip kind={t.kind} />}{i < (u.teams as any[]).length - 1 ? '' : ''}</span>) : <span className="text-ink-3">{u.org_unit_ids.map(unitName).join(', ') || '-'}</span>}</td>
                <td className={TD} data-testid="user-status">{u.status === 'left' && u.left_at ? `퇴사(${u.left_at.slice(5).replace('-', '/')})` : u.status === 'disabled' && !u.has_password && !u.last_login_at ? '초대 취소됨' : STATUS[u.status]}{u.status === 'invited' && u.invite_expires_at && <div className="text-xs text-slate-400">만료 {fmtDateTime(u.invite_expires_at)}</div>}{u.status === 'invited' && u.invite_mail?.status && u.invite_mail.status !== 'off' && <div className={cx('text-xs', u.invite_mail.status === 'failed' ? 'text-red-600' : 'text-slate-400')} data-testid="user-invite-mail">{u.invite_mail.status === 'failed' ? '초대 메일 못 보냄 — 링크를 직접 전달' : u.invite_mail.status === 'sent' ? `메일 보냄${u.invite_mail.at ? ` ${fmtDateTime(u.invite_mail.at)}` : ''}` : '메일 안 보냄(시험 환경)'}</div>}{u.status === 'left' && u.rejoin_until && u.rejoin_until >= todayK && <div className="text-xs text-slate-400">복직 가능 ~{u.rejoin_until.slice(5).replace('-', '/')}</div>}</td>
                <td className={cx(TD, 'whitespace-nowrap text-xs')}><span className="text-ink-3 md:hidden">최근 로그인 </span>{u.last_login_at ? fmtDateTime(u.last_login_at) : '-'}</td>
                <td className={ACT}>{canEdit && <RowActions name={u.name}>
                  <Button size="sm" variant="ghost" onClick={() => setEdit({ ...u })}>편집</Button>
                  {u.status !== 'left' && !u.is_demo && !(u.status === 'disabled' && !u.has_password && !u.last_login_at) /* 초대 취소됨에는 안 보임(로컬 11/21) */ && <Button size="sm" variant="ghost" onClick={() => setContract({ userId: u.id, name: u.name, email: u.email, phone: u.phone })} data-testid="user-contract">전자계약서</Button>}
                  {u.status === 'active' && <Button size="sm" variant="ghost" onClick={() => reset(u)}>비번 재설정 링크</Button>}
                  {u.status === 'invited' && <Button size="sm" variant="ghost" onClick={() => reinvite(u)} data-testid="user-reinvite" title="새 초대 링크를 만들어 메일로 다시 보냅니다(예전 링크는 더 이상 쓸 수 없음)">초대 메일 다시 보내기</Button>}
                  {u.status === 'invited' && <Button size="sm" variant="ghost" onClick={() => cancelInv(u)} data-testid="user-cancel-invite" title="보낸 초대 링크를 취소합니다(가입 전인 사람만)">초대 취소</Button>}
                  {u.status === 'active' && u.id !== user.id && <Button size="sm" variant="ghost" onClick={() => setOff({ id: u.id, mode: 'leave' })} data-testid="user-leave">퇴사 처리</Button>}
                  {canDel(u) && <Button size="sm" variant="ghost" className="text-red-700" onClick={() => setDel(u.id)} data-testid="user-delete-open" title="잘못 만든 계정 지우기(남긴 자료가 없을 때만 · 되돌릴 수 없음)">계정 삭제</Button>}
                </RowActions>}</td>
              </tr>);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">사용자·권한</h1>
        <span className="flex flex-wrap gap-2">
          {user.role === 'owner' && <Button variant="secondary" onClick={() => setReview({ email: '', name: '앱 심사 담당자' })} data-testid="review-account">심사용 체험 계정</Button>}
          {canEdit ? <Button onClick={() => { setInvKey((k) => k + 1); allUnits.reload(); teamsList.reload(); setInv({ email: '', name: '', role: 'staff', orgUnitIds: [], teamIds: [] }); setSameOk(false); }} data-testid="invite-open">+ 직원 초대</Button> : <span className="text-xs text-ink-3" data-testid="users-readonly">조회 권한 — 바꾸려면 {T.role.owner}에게 &ldquo;편집&rdquo;을 요청하세요</span>}
        </span>
      </div>
      <p className="text-xs text-ink-2" data-testid="users-guide">사람마다 <b>[편집]</b>에서 기본·소속·역할·쓰는 공간·메뉴 권한·맡은 자동 업무·계정을 한 번에 정합니다. 공간·권한은 <b>부서·팀이 기본</b>이고, 사람은 다르게 할 것(예외)만 둡니다.</p>
      <div className="flex flex-wrap items-center gap-3">
      <div className="inline-flex rounded-full border border-line bg-white p-0.5 text-xs" role="tablist" aria-label="재직 중·퇴사자" data-testid="users-view">
        <button type="button" role="tab" aria-selected={!showLeft} onClick={() => setShowLeft(false)} data-testid="active-toggle"
          className={cx('rounded-full px-3 py-1', !showLeft ? 'bg-brand-50 font-semibold text-brand-700' : 'text-ink-2')}>재직 중 {activeN}명</button>
        <button type="button" role="tab" aria-selected={showLeft} onClick={() => setShowLeft(true)} data-testid="left-toggle"
          className={cx('rounded-full px-3 py-1', showLeft ? 'bg-brand-50 font-semibold text-brand-700' : 'text-ink-2')}>퇴사자 {leftN}명</button>
      </div>
      {demoN > 0 && <button type="button" className="text-xs text-ink-2 underline" onClick={() => setShowDemo((x) => !x)} data-testid="demo-toggle">{showDemo ? '심사용 체험 계정 숨기기' : `심사용 체험 계정 ${demoN}개 보기`}</button>}
      </div>
      {(user.role === 'owner' || user.role === 'admin') && <JoinLinkPanel canEdit={canEdit} />}{/* #1176 회사 초대 링크 · 합류 신청 · 회사 메일 도메인 */}
      {error ? <ErrorBox error={error} retry={reload} /> : loading && !data ? <Loading /> : showLeft ? (
        /* #211 ② 퇴사자 탭 + #215(대표 12/05) 정리: 이름·직책 · 퇴사 당시 팀 · 퇴사일 · 복직 기한(지남) · 인수인계(받은 사람 · 아직 안 넘긴 자료) · 처리한 사람 · [인수인계][복직/다시 들이기][계정 삭제]
           퇴사자는 자동으로 지워지지 않는다 — 정보를 남겨 둘 수도, 남긴 자료를 다 넘긴 뒤 지울 수도 있다. 휴대폰은 카드 목록(TR) */
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className={TBL} data-testid="users" data-view="left">
            <thead className={THEAD}><tr><th className="p-2">이름</th><th className="p-2">퇴사 당시 팀</th><th className="p-2">퇴사일</th><th className="p-2">복직 기한</th><th className="p-2">인수인계</th><th className="p-2">처리한 사람</th><th className="p-2"></th></tr></thead>
            <tbody className={TBODY}>{data!.users.filter((u: any) => u.status === 'left' && (showDemo || !u.is_demo)).map((u) => {
              const canRejoin = !!u.rejoin_until && u.rejoin_until >= todayK;
              const items: { key: string; label: string; count: number }[] = u.left_items ?? [];
              const teams: { id: string; path: string }[] = u.left_teams ?? [];
              return (
                <tr key={u.id} className={TR}>
                  <td className={cx(TD, 'basis-full pr-10 md:pr-2')}><div className="font-medium">{u.name}</div>{u.title && <div className="text-xs text-ink-2" data-testid="user-left-title">{u.title}</div>}<div className="break-all text-xs text-slate-500">{u.email}</div></td>
                  <td className={cx(TD, 'basis-full text-xs md:basis-auto')} data-testid="user-left-teams"><span className="text-ink-3 md:hidden">퇴사 당시 팀 · </span>{teams.length ? teams.map((t, i) => <span key={t.id}>{i ? ', ' : ''}<TeamPath path={t.path} /></span>) : u.left_teams ? <span className="text-ink-3">소속 팀 없음</span> : <span className="text-ink-3" title="이 칸이 생기기(12/05) 전에 퇴사한 사람은 소속 팀 기록이 없습니다">기록 없음</span>}</td>
                  <td className={cx(TD, 'whitespace-nowrap')} data-testid="user-status" title={u.left_at ?? ''}>{u.left_at ? `퇴사(${mmdd(u.left_at)})` : '퇴사'}</td>
                  <td className={cx(TD, 'whitespace-nowrap text-xs')} data-testid="user-rejoin-until"><span className="text-ink-3 md:hidden">복직 기한 </span>{canRejoin ? `~${mmdd(u.rejoin_until)} (${daysLeft(u.rejoin_until)}일 남음)` : <span className="text-ink-3">{u.rejoin_until ? `${mmdd(u.rejoin_until)} 지남` : '지남'}</span>}</td>
                  <td className={cx(TD, 'text-xs')} data-testid="user-handover-to"><span className="text-ink-3 md:hidden">인수인계 · </span>{u.handover_name ?? (items.length ? <span className="text-ink-3">아직 안 함</span> : null)}
                    {items.length ? <span className={cx(u.handover_name ? 'text-ink-2' : 'font-medium text-amber-800')} data-testid="user-left-items" data-n={items.reduce((a, x) => a + x.count, 0)} title="아직 넘기지 않은 자료 — [인수인계]로 넘길 수 있습니다">{u.handover_name ? ' · 남은 ' : ' · '}{items.map((x) => `${x.label} ${x.count}`).join(' · ')}</span>
                      : !u.handover_name && <span className="text-ink-3" data-testid="user-left-items" data-n={0}>넘길 자료 없음</span>}</td>
                  <td className={cx(TD, 'text-xs')}><span className="text-ink-3 md:hidden">처리 · </span>{u.left_by_name ?? '-'}</td>
                  <td className={ACT}>{canEdit && <RowActions name={u.name}>
                    <Button size="sm" variant="ghost" onClick={() => setOff({ id: u.id, mode: 'handover' })} data-testid="user-handover">인수인계</Button>
                    {canRejoin && <Button size="sm" variant="ghost" onClick={() => rejoin(u)} data-testid="user-rejoin">복직</Button>}
                    {!canRejoin && isAdminMe && <Button size="sm" variant="ghost" onClick={() => rejoin(u, true)} data-testid="user-rejoin-late" title="복직 기한이 지났어도 같은 계정을 되살립니다(예전 업무·기록 그대로, 대표·관리자만)">다시 들이기</Button>}
                    {canDel(u) && <Button size="sm" variant="ghost" className="text-red-700" onClick={() => setDel(u.id)} data-testid="user-delete-open" title={items.length ? '남긴 자료를 [인수인계]로 다 넘긴 뒤 지울 수 있습니다' : '계정 지우기(되돌릴 수 없음) — 지우지 않고 퇴사자로 남겨 둘 수도 있습니다'}>계정 삭제</Button>}
                  </RowActions>}</td>
                </tr>);
            })}</tbody>
          </table>
          {leftN === 0 && <p className="p-4 text-center text-sm text-ink-3" data-testid="users-left-empty">퇴사 처리된 사람이 없습니다</p>}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-white">
          <table className={TBL} data-testid="users">
            <thead className={THEAD}><tr><th className="p-2">이름</th><th className="p-2">권한</th><th className="p-2" title="회사가 켠 영업·마케팅 공간 중 쓰는 것 · 부서·팀 기본과 다르게 정한 것(예외)">공간·예외</th><th className="p-2">소속</th><th className="p-2">상태</th><th className="p-2">최근 로그인</th><th className="p-2"></th></tr></thead>
            <tbody className={TBODY}>{data!.users.filter((u: any) => (showDemo || !u.is_demo) && u.status !== 'left' && !neverJoined(u)).map(userRow)}</tbody>
            {/* #215: 초대만 하고 아직 들어오지 않은 계정(초대 중·초대 취소됨)은 재직 중 숫자에서 빼고 따로 묶음 — 일한 적이 없으니 [계정 삭제]가 바로 됨 */}
            {inviteRows.length > 0 && <tbody className={TBODY} data-testid="users-invite-group">
              <tr className="block bg-slate-50 md:table-row"><td colSpan={7} className="block px-3 py-1.5 text-xs font-medium text-ink-2 md:table-cell md:px-2" data-testid="users-invite-head">초대 중 · 초대 취소 {inviteRows.length}명 <span className="font-normal text-ink-3">— 아직 들어오지 않은 계정</span></td></tr>
              {inviteRows.map(userRow)}
            </tbody>}
          </table>
        </div>
      )}
      <Modal open={!!inv} onClose={() => setInv(null)} title="직원 초대">
        {inv && <form onSubmit={invite} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="이름"><input className={inputCls} required value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} /></Field>
            <Field label="회사 이메일"><input type="email" className={inputCls} required value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} />
              <EmailTypoHint value={inv.email} onFix={(v) => setInv({ ...inv, email: v })} testid="invite-email-typo" /></Field>
            <Field label="권한"><select className={inputCls} value={inv.role} onChange={(e) => setInv({ ...inv, role: e.target.value })}>{shownRoles(T, roles, inv.role).map((r) => <option key={r} value={r}>{T.role[r]}</option>)}</select></Field>
            <Field label="직책 (선택)"><input className={inputCls} value={inv.title ?? ''} onChange={(e) => setInv({ ...inv, title: e.target.value })} /></Field>
          </div>
          <SameNameWarn list={sameInv} ok={sameOk} onOk={setSameOk} kind="invite" testid="invite-same" />
          {/* 대표 10/20 15:15 재정비: '소속' 하나(부서 › 팀 트리, 주 소속 + 겸직) — 접근 범위는 자동, 예전 '접근 가능한 조직' 체크는 고급 */}
          <fieldset data-testid="invite-teams"><legend className="mb-1 text-xs font-medium text-slate-600">소속</legend>
            <TeamPicker key={invKey} teamIds={inv.teamIds ?? []} primaryTeamId={inv.primaryTeamId ?? null}
              onChange={({ teamIds, primaryTeamId, teams }) => setInv({ ...inv, teamIds, primaryTeamId, spaces: teams.length ? [...new Set<string>(teams.flatMap((x) => x.default_spaces ?? ['work']))] : inv.spaces })} /></fieldset>
          {/* 405차 조직 모델: 지점을 하나만 쓰는 회사는 조직 고르기가 없다(서버가 그 회사의 조직에 넣음) */}
          <details className="text-xs" data-testid="invite-advanced" hidden={!multiSite}><summary className="cursor-pointer text-slate-600">고급 — 접근 가능한 조직(비우면 소속에서 자동)</summary>
            <div className="mt-1"><UnitChecks key={invKey} value={inv.orgUnitIds} onChange={(v) => setInv({ ...inv, orgUnitIds: v })} />
              <p className="mt-1 text-slate-500">직접 고르면 그 조직과 하위 조직의 업무·일정만 봅니다. 비우면 본사 기준으로 소속 부서·팀 규칙을 따릅니다.</p></div></details>
          <fieldset data-testid="invite-spaces"><legend className="mb-1 text-xs font-medium text-slate-600">공간 {inv.teamIds?.length ? <span className="font-normal text-ink-3">(고른 부서·팀의 기본 공간을 제안)</span> : null}</legend>
            <div className="flex gap-3 text-sm">{([['work', '업무'], ['sales', '영업'], ['marketing', '마케팅']] as const).filter(([k]) => k === 'work' || (spaceInfo.data?.spaces ?? []).includes(k)).map(([k, l]) => (
              <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={(inv.spaces ?? ['work']).includes(k)} onChange={(e) => { const cur = inv.spaces ?? ['work']; setInv({ ...inv, spaces: e.target.checked ? [...cur, k] : cur.filter((x: string) => x !== k) }); }} data-testid={`invite-space-${k}`} />{l}</label>))}</div></fieldset>
          <label className="flex items-center gap-2 text-sm" data-testid="invite-with-contract"><input type="checkbox" checked={withContract} onChange={(e) => setWithContract(e.target.checked)} />초대와 함께 전자계약서(근로계약서·비밀유지서약서) 보내기 — 링크를 만든 뒤 바로 보내기 창이 열립니다</label>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setInv(null)}>취소</Button><Button type="submit" disabled={sameInv.length > 0 && !sameOk} data-testid="invite-submit">초대 링크 만들기</Button></div>
        </form>}
      </Modal>
      <Modal open={!!review} onClose={() => setReview(null)} title="심사용 체험 계정">
        {review && <form onSubmit={setupReview} className="space-y-3">
          <p className="text-sm text-ink-2">App Store·Play 심사 담당자가 로그인해 볼 계정입니다. <b>격리된 “체험 조직(심사용)”</b>과 예시 업무·일정을 만들고, 이 이메일로 초대 링크를 만듭니다. 이 계정은 회사 업무·사람을 전혀 볼 수 없고, 대표 화면에도 체험 데이터가 섞이지 않습니다. 다시 누르면 예시 데이터를 새로 만듭니다.</p>
          <Field label="심사용 이메일 (회사 계정과 다른 주소)"><input type="email" required className={inputCls} value={review.email} onChange={(e) => setReview({ ...review, email: e.target.value })} placeholder="review@회사도메인" /></Field>
          <Field label="표시 이름"><input className={inputCls} value={review.name} onChange={(e) => setReview({ ...review, name: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setReview(null)}>취소</Button><Button type="submit">만들기</Button></div>
        </form>}
      </Modal>
      <Modal open={!!link} onClose={() => { setLink(''); setReviewMsg(''); setMailRes(null); }} title={mailRes?.mail === 'sent' ? '초대 메일을 보냈습니다' : '링크를 전달하세요'}>
        {reviewMsg && <p className="mb-2 rounded-input bg-amber-50 p-2 text-sm text-amber-900" data-testid="review-msg">{reviewMsg}</p>}
        {/* 대표 11/20 #1083: 이메일 초대는 메일이 자동으로 감 — 결과를 먼저 알리고, 링크는 카카오톡·문자로도 보낼 수 있게 그대로 둠 */}
        {mailRes && mailRes.mail !== 'off' && (mailRes.mail === 'sent'
          ? <p className="mb-2 rounded-input bg-brand-50 p-2 text-sm text-brand-800" data-testid="invite-mail-result" data-mail="sent"><b>{mailRes.to}</b> 로 초대 메일을 보냈습니다. 메일이 안 보인다고 하면 스팸함·지메일 &lsquo;업데이트&rsquo; 탭을 확인하게 하거나, 아래 링크를 카카오톡·문자로 보내 주세요.</p>
          : mailRes.mail === 'failed'
            ? <p className="mb-2 rounded-input bg-red-50 p-2 text-sm text-red-800" role="alert" data-testid="invite-mail-result" data-mail="failed">초대 메일을 보내지 못했습니다. 아래 링크를 카카오톡·문자로 직접 전달하세요.</p>
            : mailRes.mail === 'skipped'
              ? <p className="mb-2 rounded-input bg-slate-50 p-2 text-sm text-ink-2" data-testid="invite-mail-result" data-mail="skipped">시험용 주소(.test 등)라 메일은 보내지 않았습니다. 아래 링크를 전달하세요.</p>
              : <p className="mb-2 rounded-input bg-slate-50 p-2 text-sm text-ink-2" data-testid="invite-mail-result" data-mail="dev">메일 발송이 설정되지 않은 환경이라 메일은 보내지 않았습니다. 아래 링크를 전달하세요.</p>)}
        <p className="text-sm text-slate-600">{mailRes?.mail === 'sent' ? '같은 링크를 카카오톡·문자로 보내도 됩니다(본인에게만).' : '아래 링크를 카카오톡·문자·메일로 본인에게만 전달하세요.'} 링크는 1회용이며 초대 7일·재설정 24시간 후 만료됩니다.</p>
        <input readOnly className={cx(inputCls, 'mt-2 font-mono text-xs')} value={link} onFocus={(e) => e.target.select()} data-testid="invite-link" />
        <div className="mt-3 flex justify-end"><Button onClick={() => { navigator.clipboard?.writeText(link); toast.ok('복사했습니다'); }}>복사</Button></div>
        {/* 대표 11/20: 직원이 앱부터 받게 — 초대 링크와 앱 받기 주소를 한 번에 붙여 보낼 안내 글 */}
        {link.includes('/invite/') && !reviewMsg && (
          <div className="mt-3 rounded-input bg-slate-50 p-2.5 text-xs text-ink-2" data-testid="invite-app-guide">
            <p>직원이 휴대폰 앱부터 받게 하려면 앱 받기 주소도 함께 보내세요: <b className="font-mono text-ink">{APP_GET_URL.replace(/^https?:\/\//, '')}</b></p>
            <button type="button" className="mt-1.5 font-semibold text-brand-700 underline" onClick={() => { navigator.clipboard?.writeText(inviteGuideText(link, APP_GET_URL)); toast.ok('안내 문구를 복사했습니다'); }} data-testid="invite-guide-copy">초대 링크 + 앱 받기 안내 문구 복사</button>
          </div>
        )}
      </Modal>
      {del && <DeleteUserModal userId={del} onClose={() => setDel(null)} onDone={() => { setDel(null); reload(); }}
        onLeave={() => { const id = del; setDel(null); setOff({ id, mode: 'leave' }); }} onHandover={() => { const id = del; setDel(null); setOff({ id, mode: 'handover' }); }} />}
      {off && <OffboardModal userId={off.id} mode={off.mode} onClose={() => setOff(null)} onDone={() => { setOff(null); reload(); }} />}
      {contract && <SendContractModal preset={contract} onClose={() => setContract(null)} />}
      {/* #216(데스크톱 12/05 추천안) 사람 설정 — ①기본·담당 현장 ②소속 ③역할 ④쓰는 공간 ⑤메뉴 권한 ⑥맡은 자동 업무 ⑦계정. ①~④는 [저장], ⑥⑦ 단추는 바로 */}
      <Modal open={!!edit} onClose={() => setEdit(null)} title="사람 설정" wide>
        {edit && <form onSubmit={save} className="space-y-3" data-testid="person-sheet">
          <div className="flex flex-wrap items-baseline gap-x-2"><b className="text-base">{edit.name || '이름 없음'}</b><span className="break-all text-xs text-ink-3">{edit.email}</span></div>
          <div className="chip-row scrollbar-thin flex gap-1.5 overflow-x-auto" data-testid="person-nav">
            {SECS.filter(([k]) => (k !== 'menus' || user.role === 'owner') && (k !== 'auto' || isAdminMe)).map(([k, l]) => (
              <button key={k} type="button" className="rounded-full border border-line px-2.5 py-0.5 text-xs text-ink-2 hover:bg-slate-50" onClick={() => document.getElementById(`ps-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{l}</button>))}
          </div>
          <Sec id="basic" n="①" title="기본·담당 현장">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="이름"><input className={inputCls} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="직책"><input className={inputCls} value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
              <Field label="직책 약칭 (예: CEO·CPO, 아바타 옆에 표시 — 비우면 직책)"><input className={inputCls} maxLength={12} value={edit.title_short ?? ''} onChange={(e) => setEdit({ ...edit, title_short: e.target.value })} aria-label="직책 약칭" /></Field>
            </div>
            {sites.length > 0 && !edit.is_demo && (() => { const cur: string[] = edit.siteIds ?? edit.site_ids ?? []; return (
              <fieldset data-testid="edit-sites"><legend className="mb-1 text-xs font-medium text-slate-600">담당 현장 <span className="font-normal text-ink-3">(고르지 않아도 됩니다 · 이름 옆 표시와 담당자 고르기 순서에만 쓰고, 보는 권한은 소속 그대로)</span></legend>
                <div className="flex flex-wrap gap-1.5">{sites.map((x) => { const on = cur.includes(x.id); return (
                  <label key={x.id} className={cx('inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs', on ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line text-ink-2')} data-testid="edit-site" data-name={x.name}>
                    <input type="checkbox" className="sr-only" checked={on} onChange={() => setEdit({ ...edit, siteIds: on ? cur.filter((y) => y !== x.id) : sites.map((y) => y.id).filter((y) => y === x.id || cur.includes(y)) })} />{x.name}</label>); })}</div>
                {cur.length > 0 && <p className="mt-1 text-[11px] text-ink-3">이름 옆에는 &lsquo;{siteLabel(siteRefs(cur))}&rsquo;로 보입니다 — 현장 목록·줄임 이름은 [부서·팀] 탭 아래 &lsquo;현장&rsquo;에서 고칩니다</p>}
              </fieldset>); })()}
            {(() => { const rs = (reportSites.data?.sites ?? []).filter((x) => x.writerUserId === edit.id || x.reviewerUserId === edit.id); return rs.length > 0 && (
              <div className="rounded-input border border-line bg-slate-50 px-2.5 py-1.5 text-xs text-ink-2" data-testid="edit-report-sites">
                <b className="font-medium text-ink">지점 보고</b>{' '}
                {rs.filter((x) => x.writerUserId === edit.id).length > 0 && <span data-testid="edit-report-writer">작성 담당: {rs.filter((x) => x.writerUserId === edit.id).map((x) => x.name).join(', ')}</span>}
                {rs.some((x) => x.writerUserId === edit.id) && rs.some((x) => x.reviewerUserId === edit.id) && ' · '}
                {rs.filter((x) => x.reviewerUserId === edit.id).length > 0 && <span data-testid="edit-report-reviewer">검토 담당: {rs.filter((x) => x.reviewerUserId === edit.id).map((x) => x.name).join(', ')}</span>}
                <span className="text-ink-3"> — 바꾸기는 [부서·팀] 탭 아래 &lsquo;현장&rsquo;</span>
              </div>); })()}
          </Sec>
          <Sec id="teams" n="②" title="소속" hint="주 소속 + 겸직 · 부서·팀의 기본 공간을 따라갑니다">
            <fieldset data-testid="edit-teams"><legend className="sr-only">소속</legend>
              <TeamPicker testid="edit-team" teamIds={edit.teamIds ?? (edit.teams ?? []).map((t: any) => t.id)} primaryTeamId={edit.primaryTeamId ?? (edit.teams ?? []).find((t: any) => t.primary)?.id ?? null}
                onChange={({ teamIds, primaryTeamId }) => setEdit({ ...edit, teamIds, primaryTeamId })} /></fieldset>
            {lostLeads(edit).length > 0 && (
              <div className="space-y-1 rounded-input border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" data-testid="lead-loss">
                {lostLeads(edit).map((t: any) => {
                  const title = leadTitle(t.kind);
                  const cands = ((teamsList.data?.teams ?? []).find((x: any) => x.id === t.id)?.members ?? []).filter((m: any) => m.id !== edit.id);
                  return (
                    <div key={t.id} className="flex flex-wrap items-center gap-1.5">
                      <AlertTriangle className="size-3.5 shrink-0" /><span><b>{t.name}</b>의 {title}{iGa(title)} 비게 됩니다</span>
                      <select className="h-7 rounded border border-amber-300 bg-white px-1 text-xs" value={edit.newLeads?.[t.id] ?? ''} onChange={(e) => setEdit({ ...edit, newLeads: { ...(edit.newLeads ?? {}), [t.id]: e.target.value } })} aria-label={`${t.name} 새 ${title}`} data-testid="lead-loss-pick">
                        <option value="">{title} 없이 두기</option>
                        {cands.map((m: any) => <option key={m.id} value={m.id}>새 {title}: {m.name}</option>)}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </Sec>
          <Sec id="role" n="③" title="역할">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="권한"><select className={inputCls} value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>{shownRoles(T, roles, edit.role).map((r) => <option key={r} value={r}>{T.role[r]}</option>)}</select></Field>
            </div>
            <details className="text-xs" hidden={!multiSite}><summary className="cursor-pointer text-slate-600">고급 — 접근 가능한 조직</summary><div className="mt-1"><UnitChecks value={edit.org_unit_ids} onChange={(v) => setEdit({ ...edit, org_unit_ids: v })} /></div></details>
          </Sec>
          <Sec id="spaces" n="④" title="쓰는 공간" hint={isAdminMe ? '부서·팀 기본 + 이 사람만 예외' : '바꾸기는 대표·관리자'}>
            <SpaceChoiceSection enabled={isAdminMe ? onExtra : onExtra.filter((k) => (edit.spaces ?? []).includes(k))} canEdit={isAdminMe} adminTarget={isAdminRole(edit.role)}
              teams={sheetTeams(edit)} choice={edit.spaceChoice ?? choiceOf(edit.space_ex)} onChange={(c) => setEdit({ ...edit, spaceChoice: c })} />
          </Sec>
          {user.role === 'owner' && <Sec id="menus" n="⑤" title="메뉴 권한" hint="부서·팀 묶음 + 이 사람만 예외">
            {/* #216 2단계: 메뉴마다 지금 단계 · 받은 곳(역할 기본 / ○○팀 묶음 / 개인 지정) · 바로 예외 지정(바로 저장) */}
            <PersonMenusSection userId={edit.id} name={edit.name} canEdit={edit.role !== 'owner'} onChange={reload} />
            <button type="button" className="mt-1 text-xs text-ink-2 underline" onClick={() => { setEdit(null); onTab('menus'); }} data-testid="person-menus-open">권한 묶음 탭에서 보기</button>
          </Sec>}
          {isAdminMe && <Sec id="auto" n="⑥" title="맡은 자동 업무" hint="담당자 지정 규칙">
            <AutoAssignSection userId={edit.id} name={edit.name} active={edit.status === 'active'} />
          </Sec>}
          <Sec id="account" n="⑦" title="계정">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="상태"><select className={inputCls} value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })} disabled={edit.status === 'invited'}>
                {edit.status === 'invited' && <option value="invited">초대됨</option>}<option value="active">사용 중</option><option value="disabled">사용 중지</option><option value="left">퇴사</option></select></Field>
              <div className="text-xs" data-testid="person-login"><div className="mb-1 font-medium text-slate-600">로그인 방법</div>
                {[edit.has_password ? '이메일·비밀번호' : null, ...((edit.social ?? []) as string[]).map((p) => ({ kakao: '카카오', naver: '네이버', google: 'Google', apple: 'Apple' } as Record<string, string>)[p] ?? p)].filter(Boolean).join(' · ') || '아직 없음(초대 수락 전)'}
                {edit.last_login_at && <div className="text-ink-3">최근 로그인 {fmtDateTime(edit.last_login_at)}</div>}</div>
            </div>
            {canEdit && <div className="flex flex-wrap gap-1.5" data-testid="person-account-actions">
              {edit.status === 'active' && <Button type="button" size="sm" variant="secondary" onClick={() => { const u = edit; setEdit(null); reset(u); }} data-testid="person-reset">비번 재설정 링크</Button>}
              {edit.status === 'invited' && <Button type="button" size="sm" variant="secondary" onClick={() => { const u = edit; setEdit(null); reinvite(u); }} data-testid="person-reinvite">초대 메일 다시 보내기</Button>}
              {edit.status === 'invited' && <Button type="button" size="sm" variant="secondary" onClick={() => { const u = edit; setEdit(null); cancelInv(u); }} data-testid="person-cancel-invite">초대 취소</Button>}
              {edit.status !== 'left' && !edit.is_demo && !neverJoined(edit) && <Button type="button" size="sm" variant="secondary" onClick={() => { const u = edit; setEdit(null); setContract({ userId: u.id, name: u.name, email: u.email, phone: u.phone }); }} data-testid="person-contract">전자계약서 보내기</Button>}
              {edit.status === 'active' && edit.id !== user.id && <Button type="button" size="sm" variant="secondary" onClick={() => { const id = edit.id; setEdit(null); setOff({ id, mode: 'leave' }); }} data-testid="person-leave">퇴사 처리</Button>}
              {canDel(edit) && <Button type="button" size="sm" variant="secondary" className="text-red-700" onClick={() => { const id = edit.id; setEdit(null); setDel(id); }} data-testid="person-delete">계정 삭제</Button>}
            </div>}
            <UserContracts userId={edit.id} />
            <p className="text-xs text-slate-500">사용 중지·퇴사로 바꾸면 모든 기기에서 즉시 로그아웃되고 푸시·Google 동기화도 멈춥니다. 작성한 업무 기록은 남습니다.</p>
          </Sec>
          <div className="sticky bottom-0 -mx-5 flex justify-end gap-2 border-t border-line bg-white px-5 py-3"><Button type="button" variant="secondary" onClick={() => setEdit(null)}>취소</Button><Button type="submit" data-testid="person-save">저장</Button></div>
        </form>}
      </Modal>
    </div>
  );
}

/** #116 사용자 카드: 이 사람의 전자계약서(상태·완료 PDF) */
function UserContracts({ userId }: { userId: string }) {
  const d = useApi<{ contracts: any[] }>(`/api/contracts?userId=${userId}`);
  const ST: Record<string, string> = { draft: '임시', sent: '서명 대기', partially_signed: '일부 서명', completed: '완료', declined: '거절', cancelled: '취소', expired: '기한 지남' };
  if (!d.data?.contracts.length) return null;
  return (
    <div className="rounded-input border border-line bg-slate-50 p-2 text-xs" data-testid="user-contracts">
      <b className="font-semibold">전자계약서</b>
      <ul className="mt-1 space-y-0.5">{d.data.contracts.map((c) => <li key={c.id} className="flex items-center gap-2"><span className="font-mono text-[11px] text-ink-3">{c.doc_no}</span><span>{c.title}</span><span className="ml-auto text-ink-2">{ST[c.status] ?? c.status}</span>{c.file_id && <a href={`/api/library/${c.file_id}/download`} className="text-brand-700 underline">PDF</a>}</li>)}</ul>
    </div>
  );
}
