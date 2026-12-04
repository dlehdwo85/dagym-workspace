'use client';
// #211 ③-1(데스크톱 12/05 · 대표 확정): 같은 이름 두 계정 경고 — 합류 승인 창·직원 초대 창에서 같이 쓴다.
// 같은 사람이면 새 계정을 만들지 않게 먼저 보여 주고, 다른 사람(동명이인)이면 확인 체크 뒤에만 승인·초대.
import { AlertTriangle } from 'lucide-react';
import { fmtDateTime } from '@/components/ui';

export type SameNameUser = { id: string; name: string; email: string; status: string; title?: string | null; leftAt?: string | null; left_at?: string | null; lastLoginAt?: string | null; last_login_at?: string | null };
const ST: Record<string, string> = { invited: '초대됨', active: '사용 중', disabled: '사용 중지', left: '퇴사' };
const stLabel = (u: SameNameUser) => { const left = u.leftAt ?? u.left_at; return u.status === 'left' && left ? `퇴사(${left.slice(5, 10).replace('-', '/')})` : ST[u.status] ?? u.status; };

export function SameNameWarn({ list, ok, onOk, kind, testid = 'same-name' }: { list: SameNameUser[]; ok: boolean; onOk: (v: boolean) => void; kind: 'join' | 'invite'; testid?: string }) {
  if (!list.length) return null;
  const last = (u: SameNameUser) => u.lastLoginAt ?? u.last_login_at;
  return (
    <div className="space-y-1.5 rounded-input border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900" role="alert" data-testid={testid}>
      <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-3.5 shrink-0" aria-hidden />같은 이름의 계정이 이미 {list.length}개 있습니다</p>
      <ul className="space-y-0.5">{list.map((u) => (
        <li key={u.id} className="min-w-0 break-all" data-testid={`${testid}-row`}><b>{u.name}</b> · {u.email}{u.title ? ` · ${u.title}` : ''} · {stLabel(u)} · 최근 로그인 {last(u) ? fmtDateTime(last(u)!) : '없음'}</li>))}</ul>
      <p>{kind === 'join'
        ? '같은 사람이면 승인하지 마세요 — 신청을 거절하고 이미 있는 계정으로 로그인하게 안내하세요(퇴사 처리된 계정이면 사용자 목록에서 [복직]).'
        : '같은 사람이면 새로 초대하지 마세요 — 이미 있는 계정을 쓰게 하세요(퇴사 처리된 계정이면 사용자 목록에서 [복직], 초대됨이면 [초대 메일 다시 보내기]).'}</p>
      <label className="flex items-center gap-1.5 font-medium"><input type="checkbox" checked={ok} onChange={(e) => onOk(e.target.checked)} data-testid={`${testid}-ok`} />다른 사람입니다(동명이인) — 새 계정으로 {kind === 'join' ? '승인' : '초대'}</label>
    </div>
  );
}
