'use client';
import { createContext, useContext, useState } from 'react';

/** #220(대표 12/05 '본사에서 업무 추가하려는데 다른 팀원들도 전부 다 보임'): 업무 화면에서 고른 팀의 사람(직접 속한 사람, '아래 팀 포함'이면 하위 팀까지).
 *  담당자·함께 맡을 사람 고르기의 기본 명단 — [다른 팀 사람 보기]로 펼치면 전원(본사 → 다른 팀장에게 내리는 길은 그대로) */
export type TeamScope = { teamId: string; name: string; ids: Set<string> };
export const TeamPeopleCtx = createContext<TeamScope | null>(null);
/** 고른 팀이 있으면 그 팀 사람 + 이미 고른 사람만, wide 면 전원. others = 숨긴 사람 수(검색 중이면 검색에 맞는 숨긴 사람 수) */
export function useTeamScope<T extends { id: string }>(list: T[], keep: (string | null | undefined)[], match?: (p: T) => boolean, scope?: TeamScope | null) {
  const ctx = useContext(TeamPeopleCtx);
  const sc = scope === undefined ? ctx : scope;
  const [wide, setWide] = useState(false);
  const key = sc?.teamId ?? '';
  const [seen, setSeen] = useState(key);
  if (seen !== key) { setSeen(key); setWide(false); } // 다른 팀을 고르면 다시 그 팀 사람만
  if (!sc) return { list, others: 0, wide: false, setWide, scope: null };
  const k = new Set(keep.filter(Boolean) as string[]);
  const inTeam = (u: T) => sc.ids.has(u.id) || k.has(u.id);
  const hidden = list.filter((u) => !inTeam(u) && (!match || match(u))).length;
  return { list: wide ? list : list.filter(inTeam), others: wide ? 0 : hidden, wide, setWide, scope: sc };
}
/** [다른 팀 사람 보기 · n명] / [○○ 사람만] */
export function OthersBtn({ ts, q }: { ts: { others: number; wide: boolean; setWide: (v: boolean) => void; scope: TeamScope | null }; q?: string }) {
  if (!ts.scope || (!ts.wide && !ts.others)) return null;
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); ts.setWide(!ts.wide); }} data-testid="others-toggle" aria-expanded={ts.wide}
      className="inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-line px-2.5 text-xs text-ink-2 hover:bg-slate-50">
      {ts.wide ? `${ts.scope.name} 사람만 보기` : `다른 팀 사람 보기 · ${q ? '검색 ' : ''}${ts.others}명`}
    </button>
  );
}
