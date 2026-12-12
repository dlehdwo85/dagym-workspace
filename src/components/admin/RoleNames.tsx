'use client';
import { useState } from 'react';
import { api, useApi } from '@/components/client';
import { Button, cx, inputCls, toast } from '@/components/ui';

/** 역할 이름(회사 정보·사용자 관리 › 권한 묶음 두 곳에서 같은 칸) — #216 2단계: 권한 묶음 탭에서도 고침 */
const ROLE_KEYS = ['owner', 'admin', 'dept_lead', 'site_manager', 'staff'] as const;
export function RoleNamesSetting() {
  const st = useApi<{ terms: { role: Record<string, string> }; custom: { role?: Record<string, string>; hide?: string[] }; defaults: Record<string, string>; fixed: boolean; max: number; hideable?: string[] }>('/api/org/terms');
  const [f, setF] = useState<Record<string, string> | null>(null); const [busy, setBusy] = useState(false);
  const [hide, setHide] = useState<string[] | null>(null); // #190 쓰지 않는 역할 단계
  if (!st.data || st.data.fixed) return null;
  const d = st.data; const cur = f ?? Object.fromEntries(ROLE_KEYS.map((r) => [r, d.custom.role?.[r] ?? '']));
  const hid = hide ?? d.custom.hide ?? [];
  const save = async () => {
    setBusy(true);
    try { await api('/api/org/terms', { method: 'PUT', body: { role: Object.fromEntries(ROLE_KEYS.map((r) => [r, cur[r].trim() || null])), hide: hid } }); setF(null); setHide(null); st.reload(); toast.ok('역할 이름을 저장했습니다 — 화면을 새로 고치면 적용됩니다'); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="role-names-setting">
      <h2 className="text-sm font-semibold">역할 이름</h2>
      <p className="mb-2 text-xs text-ink-3">우리 회사에서 부르는 이름으로 바꿉니다. 권한은 그대로이고 화면·안내 문구의 이름만 바뀝니다. 비우면 기본 이름을 씁니다.</p>
      <div className="grid gap-2 sm:grid-cols-5">
        {ROLE_KEYS.map((r) => <label key={r} className="text-xs text-ink-2">기본 이름 · {d.defaults[r]}
          <input className={cx(inputCls, 'mt-0.5', hid.includes(r) && 'opacity-60')} value={cur[r]} maxLength={d.max} placeholder={d.defaults[r]} onChange={(e) => setF({ ...cur, [r]: e.target.value })} aria-label={`${d.defaults[r]} 역할 이름`} data-testid={`role-name-${r}`} />
          {(d.hideable ?? []).includes(r) && <span className="mt-1 flex items-center gap-1"><input type="checkbox" checked={hid.includes(r)} onChange={(e) => setHide(e.target.checked ? [...hid, r] : hid.filter((x) => x !== r))} data-testid={`role-hide-${r}`} />안 씀</span>}</label>)}
      </div>
      {(d.hideable ?? []).length > 0 && <p className="mt-1.5 text-xs text-ink-3">&lsquo;안 씀&rsquo;으로 둔 단계는 사람 초대·합류 승인·결재 단계에서 고를 수 없습니다. 지금 그 역할인 사람은 그대로입니다.</p>}
      <div className="mt-2 flex justify-end"><Button size="sm" onClick={save} disabled={busy || (!f && !hide)} data-testid="role-names-save">저장</Button></div>
    </section>
  );
}

