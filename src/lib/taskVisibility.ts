type Viewer = { id: string; orgId: string | null; role: 'admin' | 'member' };
type TaskRow = { id: string; orgId: string | null; assigneeId: string | null };

// 업무 상세 API 에서 호출: 보이지 않으면 404 로 숨긴다
export function canViewTask(user: Viewer, task: TaskRow): boolean {
  if (user.role === 'admin') return true;
  return user.orgId == task.orgId || task.assigneeId === user.id;
}

// 홈 화면 '최근 업무' 카드
export function recentTasks<T>(list: T[], n: number): T[] {
  return list.slice(list.length - n - 1);
}
