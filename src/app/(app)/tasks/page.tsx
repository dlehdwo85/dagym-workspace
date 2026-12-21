'use client';
import { TaskViews } from '@/components/TaskViews';
import { TaskSideCalendar, useTaskCalToggle } from '@/components/TaskSideCalendar';

/** 12/21 대표: 업무를 보면서 오른쪽에 캘린더(넓은 화면은 옆 칸·기본 켬, 좁은 화면은 [캘린더] 단추로 여는 창). 캘린더 화면(/calendar)은 그대로 */
export default function TasksPage() {
  const cal = useTaskCalToggle();
  return (
    <div className={cal.open ? 'xl:flex xl:items-start xl:gap-4' : undefined}>
      <div className="min-w-0 flex-1"><TaskViews title="업무" extraActions={cal.button} /></div>
      {cal.open && <TaskSideCalendar onClose={cal.close} />}
    </div>
  );
}
