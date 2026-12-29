/** '내 일정' 기준 한 곳(대표 12/29 '스케줄을 볼 때 각 계정 내 일정을 기본으로') — 캘린더·업무 화면 옆 캘린더·홈·엑셀이 같이 쓴다. */
type Ev = { ownerId?: string | null; createdBy?: string | null; assignedBy?: unknown; attendees?: { user_id: string; response?: string | null }[] | null; forAll?: boolean };
/** 그 사람(들)의 일정: 그 사람 캘린더의 일정(주인) · 그 사람이 만든 일정(남에게 배정한 것은 받은 사람 일정 — 386차) · 그 사람이 참석자인 일정.
 *  skipDeclined: 불참으로 답한 참석은 빼기(할 일을 보는 홈·옆 캘린더). 캘린더 화면은 불참 일정도 보여 준다 */
export const isEventOf = (e: Ev, ids: string[], skipDeclined = false) =>
  (!!e.ownerId && ids.includes(e.ownerId)) || (!e.assignedBy && !!e.createdBy && ids.includes(e.createdBy)) || (e.attendees ?? []).some((a) => ids.includes(a.user_id) && !(skipDeclined && a.response === 'declined'));
/** '내 일정' = 내 것 + 모두의 일정(서버가 표시한 forAll: 회사·내 부서·팀·조직 공용 캘린더에 참석자 없이 올린 일정 — 전사 워크숍·휴무·팀 일정) */
export const isMyEvent = (e: Ev, myId: string, skipDeclined = false) => isEventOf(e, [myId], skipDeclined) || !!e.forAll;
