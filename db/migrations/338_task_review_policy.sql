-- 12/22 대표 "검토요청을 하고 검토를 해야만 업무가 완료되도록 · 마감 당일까지 확인을 안 하면 당사자가 완료할 수 있게 ·
--   담당자의 업무 지연율이 올라가면 안 되고 지시자는 완료 처리를 놓치면 안 된다"
-- ① 회사 설정: 다른 사람이 맡긴 업무는 검토 뒤 완료(기본 켬 — 지금 있는 회사·새 회사 모두). 끄면 예전처럼 업무별 '검토 필수'를 켠 것만.
alter table tenants add column if not exists task_review_required boolean not null default true;

-- ② 검토를 거쳐 끝난 업무의 '낸 날'(검토 요청한 날, 서울) — 지연 판단은 이 날로(요청자가 마감 뒤에 확인해도 담당자는 늦은 것이 아님).
--    검토 요청 → 완료(요청자 확인·결재 승인·마감 뒤 담당자 직접 완료) 때 채우고, 다시 열면 비운다.
alter table tasks add column if not exists review_submitted_on date;
update tasks set review_submitted_on = (review_requested_at at time zone 'Asia/Seoul')::date
where status = 'done' and review_submitted_on is null and approved_at is not null and review_requested_at is not null
  and completed_at is not null and review_requested_at <= completed_at;

-- ③ 지연 기록(337) 고침: 마감 안에 검토를 요청해 기다리는 업무는 지연이 아니고, 검토를 거쳐 끝난 업무는 '낸 날'로 판단한다.
create or replace function task_delay_capture() returns trigger language plpgsql as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  ten text;
  waiting boolean;
  fin date;
begin
  if old.parent_id is not null then return new; end if; -- 원래 하위 업무는 대상 아님(상위 → 하위로 바뀌는 순간은 아래 ①에서 기록)
  begin
    -- 검토 필수 업무를 마감 안에 검토 요청해 요청자 확인을 기다리는 중(검토 요청한 날 ≤ 마감일) — 필수가 아닌 업무는 담당자가 언제든 끝낼 수 있어 해당 없음
    waiting := old.status = 'review' and old.review_required and old.review_requested_at is not null
      and (old.review_requested_at at time zone 'Asia/Seoul')::date <= old.due_date;
    -- ① 마감이 지났는데 안 끝난 업무가 바뀜(마감일 변경·삭제·담당 변경·완료)
    if old.due_date is not null and old.assignee_id is not null and old.deleted_at is null and old.status <> 'done' and old.due_date < today
       and not waiting
       and (new.due_date is distinct from old.due_date or new.deleted_at is not null or new.assignee_id is distinct from old.assignee_id or new.status = 'done' or new.parent_id is not null) then
      select tenant into ten from org_units where id = old.org_unit_id;
      if ten is not null then
        insert into task_delays (tenant, task_id, assignee_id, title, due_date, completed_at)
        values (ten, old.id, old.assignee_id, left(old.title, 300), old.due_date,
                case when new.status = 'done' and new.due_date is not distinct from old.due_date then new.completed_at end)
        on conflict (task_id, due_date) do nothing;
      end if;
    end if;
    -- ② 마감 뒤에 끝냄(검토를 거친 업무는 검토 요청한 날 기준)
    fin := coalesce(new.review_submitted_on, (new.completed_at at time zone 'Asia/Seoul')::date);
    if new.status = 'done' and old.status <> 'done' and new.deleted_at is null and new.due_date is not null and new.assignee_id is not null
       and new.completed_at is not null and fin > new.due_date then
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

-- ④ '낸 날'은 완료 상태에서만 의미가 있다 — 어떤 길로 다시 열려도(업무 합치기 등 updateTask 밖) 비운다(남은 날짜로 진짜 지연이 가려지지 않게)
create or replace function task_review_submitted_clear() returns trigger language plpgsql as $$
begin
  if new.status <> 'done' and new.review_submitted_on is not null then new.review_submitted_on := null; end if;
  return new;
end $$;
drop trigger if exists task_review_submitted_clear on tasks;
create trigger task_review_submitted_clear before update on tasks for each row execute function task_review_submitted_clear();
