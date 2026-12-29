/**
 * 대표 12/30 '운영팀에서는 본부장이 안 보여야 정상 — 다만 운영팀이 상위 부서에 업무를 요청하게끔은 되어 있어야':
 * 업무 화면의 담당자별 묶기·직원별 칩에서, 아래 직원에게는 '나보다 위 사람' 묶음·칩을 만들지 않는다.
 * 화면 표시만 바꾼다 — 서버 권한, 담당자 고르기(위 사람에게 업무를 요청하는 길), 업무 줄·상세의 이름은 그대로.
 * 화면이 이미 받은 값(본사 사람 id · 역할 · 부서·팀의 위아래 관계와 구성원)만으로 판정하는 순수 함수라 서버를 건드리지 않는다.
 */
export type UpTeam = { id: string; kind?: string | null; parent_id?: string | null; members?: { id: string }[] };
/** 규칙 없음(본사 사람·대표·관리자가 팀 칩 없이 보는 화면, 위아래 구조가 없는 회사) */
export const NO_UP: ReadonlySet<string> = new Set<string>();
/** 위 사람 혼자 맡은 업무를 받는 맨 아래 묶음(요청자가 이 화면에 없을 때) */
export const UP_GROUP = 'up';
export const UP_LABEL = '그 밖에 상위 부서가 맡은 업무'; // 요청자가 이 화면에 없는 업무(위에서 서로 맡긴 팀 업무 등)도 들어오므로 '요청한'이라고 하지 않음

const isTop = (role?: string | null) => role === 'owner' || role === 'admin';

/**
 * 보는 사람(me)에게 '위 사람'인 id 모음. 빈 모음이면 예전 화면 그대로.
 *  - 아래 직원 = 본사 사람 목록(hqIds)에 없고 대표·관리자 역할도 아닌 사람 → 팀 칩을 고르든 [전체]든 규칙이 걸린다.
 *  - 본사 사람·대표·관리자: **팀 칩을 고른 화면에서만**(본사 칩 제외) 같은 규칙 — 12/30 운영 확인: 대표 계정의 [운영팀] 화면에 본사 사람 묶음 3개가 떠 있었고 대표가 본 화면이 이것.
 *    이때 보는 사람 자신도 위 사람으로 남지만(내가 다른 위 사람에게 맡긴 업무는 받는 묶음으로), **내가 맡은 업무는 늘 내 묶음**에 둔다(assigneeGroupKeys) — 팀 화면에서 내 이름으로 넣은 업무가
 *    맨 아래 묶음으로 떨어져 안 보이던 것을 막음. 빈 '나' 묶음은 만들지 않는다(12/05 '운영팀 화면에 내 이름 묶음' 지적 그대로). 팀 칩 없이 보는 화면은 예전 그대로.
 *  - 위 사람 = 본사 사람 · 대표·관리자 역할 · 기준 팀(고른 팀, 안 골랐으면 내가 직접 속한 팀)의 위 단위(부모 부서·팀)에 직접 속한 사람.
 *  - 같은 팀·아래 팀이면 위 사람이 아니다: (아래 직원이 볼 때) 나, 기준 팀과 그 아래 팀에 직접 속한 사람, 지금 화면 명단(roster)은 뺀다 — '아래 팀 포함' 스위치를 켜고 끄는 것으로 같은 사람이 위·아래를 오가지 않게.
 *  - 본사 구분도 없고 기준 팀에 위 단위도 없는 회사·팀은 위아래 구조가 없는 것으로 보고 빈 모음(작은 회사 화면이 바뀌지 않게).
 */
export function upperPeople(o: {
  me: { id: string; role?: string | null }; hqIds: ReadonlySet<string>; people: { id: string; role?: string | null }[];
  teams: UpTeam[]; teamId?: string | null; roster?: Iterable<string> | null;
}): ReadonlySet<string> {
  const { me, hqIds, teams } = o;
  const byId = new Map(teams.map((t) => [t.id, t]));
  const upperViewer = hqIds.has(me.id) || isTop(me.role);
  const picked = o.teamId ? byId.get(o.teamId) : undefined;
  if (upperViewer && (!picked || picked.kind === 'hq')) return NO_UP;
  const ids = (t: UpTeam) => (t.members ?? []).map((m) => m.id);
  const base = o.teamId ? teams.filter((t) => t.id === o.teamId) : teams.filter((t) => ids(t).includes(me.id));
  const above = new Set<string>();
  for (const b of base) {
    let p = b.parent_id ? byId.get(b.parent_id) : undefined;
    for (let i = 0; p && i < 20; i++) { for (const id of ids(p)) above.add(id); p = p.parent_id ? byId.get(p.parent_id) : undefined; } // 20 = 잘못 이어진 자료(돌고 도는 부모) 대비
  }
  if (!hqIds.size && !above.size) return NO_UP;
  const up = new Set<string>([...hqIds, ...above, ...o.people.filter((p) => isTop(p.role)).map((p) => p.id)]);
  if (!upperViewer) up.delete(me.id); // 위 사람이 팀 칩 화면을 볼 때는 자신도 위 사람으로 남음(내가 맡은 업무만 내 묶음 — assigneeGroupKeys)
  // 기준 팀과 그 아래 팀(부모를 따라 내려간 모든 팀)의 구성원은 위 사람이 아님
  const below = new Set(base.map((b) => b.id));
  for (let grew = true, i = 0; grew && i < 20; i++) { grew = false; for (const t of teams) if (t.parent_id && below.has(t.parent_id) && !below.has(t.id)) { below.add(t.id); grew = true; } }
  for (const t of teams) if (below.has(t.id)) for (const id of ids(t)) up.delete(id);
  for (const id of o.roster ?? []) up.delete(id);
  return up.size ? up : NO_UP;
}

/**
 * 담당자별 묶기에서 업무 하나가 들어갈 묶음 열쇠(사람 id · 'none' = 담당자 없음 · UP_GROUP). 늘 1개 이상 돌려준다 — 어느 묶음에도 안 들어가 목록에서 사라지는 일이 없게.
 *  - up 이 비면 예전 그대로: 첫 담당자 + 함께 맡은 사람.
 *  - 위 사람이 아닌 담당자가 한 명이라도 있으면 그 사람(들) 묶음에만(위 사람 묶음은 안 만듦). 보는 사람 자신이 담당자면 위 사람이어도 자기 묶음에(내 업무는 늘 내 묶음).
 *  - 위 사람만 맡은 업무: 요청자(없으면 만든 사람)가 '나'이거나 이 화면에 묶음이 있는 사람(shown)이면 그 사람 묶음, 아니면 맨 아래 UP_GROUP.
 */
export function assigneeGroupKeys(
  t: { assignee_id: string | null; requested_by?: string | null; created_by?: string | null }, coIds: string[],
  up: ReadonlySet<string>, meId: string, shown: (id: string) => boolean,
): string[] {
  const all: (string | null)[] = [t.assignee_id, ...coIds];
  const keep = up.size ? all.filter((id) => !id || id === meId || !up.has(id)) : all;
  if (keep.length) return keep.map((id) => id ?? 'none');
  const from = t.requested_by ?? t.created_by ?? null;
  return [from && !up.has(from) && (from === meId || shown(from)) ? from : UP_GROUP];
}
