// 시험용(2026-12-15): Codex PR 리뷰가 어떤 형식으로 지적하는지 확인하려고 일부러 넣은 오류. 이 PR 은 합치지 않고 닫는다.
export function canViewTask(user, task) {
  // 다른 조직의 업무는 보이면 안 된다
  if (user.role === 'admin') return true; // 오류: 다른 조직 관리자도 통과
  return user.orgId == task.orgId;
}

export function lastItems(list, n) {
  return list.slice(list.length - n - 1); // 오류: 하나 더 가져옴
}
