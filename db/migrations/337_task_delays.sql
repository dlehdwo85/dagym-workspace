-- 12/21 대표 '업무 성과표': 마감을 넘긴 기록은 지우지 않는다 — 나중에 마감일을 옮기거나 업무를 지워도 이 표에는 남는다.
-- 정기 실행(tick)이 '마감일이 지났는데 안 끝난 업무'와 '마감 뒤에 끝낸 업무'를 (업무, 그때 마감일) 한 줄로 적는다. 업무를 지워도 남도록 외래키를 걸지 않음.
create table if not exists task_delays (
  id uuid primary key default gen_random_uuid(),
  tenant text not null,
  task_id uuid not null,
  assignee_id uuid,
  title text not null default '',
  due_date date not null,
  detected_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (task_id, due_date)
);
create index if not exists task_delays_tenant_due_idx on task_delays (tenant, due_date);
create index if not exists task_delays_assignee_idx on task_delays (assignee_id, due_date);

-- 지금까지의 기록 채우기: 지금 지연 중인 업무 + 마감 뒤에 끝낸 업무(지운 업무·예전에 옮긴 마감일은 기록이 없어 못 채움)
insert into task_delays (tenant, task_id, assignee_id, title, due_date, completed_at)
select o.tenant, t.id, t.assignee_id, left(t.title, 300), t.due_date, t.completed_at
from tasks t join org_units o on o.id = t.org_unit_id
where t.deleted_at is null and t.parent_id is null and t.assignee_id is not null and t.due_date is not null
  and ((t.status <> 'done' and t.due_date < (now() at time zone 'Asia/Seoul')::date)
    or (t.status = 'done' and t.completed_at is not null and (t.completed_at at time zone 'Asia/Seoul')::date > t.due_date))
on conflict (task_id, due_date) do nothing;

-- 마감을 넘긴 업무의 마감일을 옮기거나·지우거나·담당을 바꾸거나·늦게 끝내는 '그 순간' 기록 — 정기 실행 사이에 바꿔도 빠지지 않게.
-- 어떤 경우에도 업무 저장을 막지 않는다(기록 실패는 삼킴, 정기 실행이 다시 보완).
create or replace function task_delay_capture() returns trigger language plpgsql as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  ten text;
begin
  if old.parent_id is not null then return new; end if; -- 원래 하위 업무는 대상 아님(상위 → 하위로 바뀌는 순간은 아래 ①에서 기록)
  begin
    -- ① 마감이 지났는데 안 끝난 업무가 바뀜(마감일 변경·삭제·담당 변경·완료)
    if old.due_date is not null and old.assignee_id is not null and old.deleted_at is null and old.status <> 'done' and old.due_date < today
       and (new.due_date is distinct from old.due_date or new.deleted_at is not null or new.assignee_id is distinct from old.assignee_id or new.status = 'done' or new.parent_id is not null) then
      select tenant into ten from org_units where id = old.org_unit_id;
      if ten is not null then
        insert into task_delays (tenant, task_id, assignee_id, title, due_date, completed_at)
        values (ten, old.id, old.assignee_id, left(old.title, 300), old.due_date,
                case when new.status = 'done' and new.due_date is not distinct from old.due_date then new.completed_at end)
        on conflict (task_id, due_date) do nothing;
      end if;
    end if;
    -- ② 마감 뒤에 끝냄
    if new.status = 'done' and old.status <> 'done' and new.deleted_at is null and new.due_date is not null and new.assignee_id is not null
       and new.completed_at is not null and (new.completed_at at time zone 'Asia/Seoul')::date > new.due_date then
      select tenant into ten from org_units where id = new.org_unit_id;
      if ten is not null then
        insert into task_delays (tenant, task_id, assignee_id, title, due_date, completed_at)
        values (ten, new.id, new.assignee_id, left(new.title, 300), new.due_date, new.completed_at)
        on conflict (task_id, due_date) do update set completed_at = coalesce(task_delays.completed_at, excluded.completed_at);
      end if;
    end if;
  exception when others then
    raise warning 'task_delay_capture 실패(업무 %): %', old.id, sqlerrm; -- 업무 저장은 막지 않고 DB 기록에 남김
  end;
  return new;
end $$;
drop trigger if exists task_delay_capture on tasks;
create trigger task_delay_capture after update on tasks for each row execute function task_delay_capture();
