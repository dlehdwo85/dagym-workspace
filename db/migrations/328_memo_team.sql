-- #193·#196(데스크톱 12/04 저녁 ⓐ · 대표 12/04 밤 확정): 메모 볼 사람에 '팀'(teams — 본사·사업부·부서·팀) 추가. 추가형.
-- 팀에 공유한 메모는 그 팀과 아래 팀 구성원 모두가 받는다(부서 공유와 같은 규칙). 기존 메모·볼 사람은 그대로.
alter table memo_access add column if not exists team_id uuid references teams(id) on delete cascade;
-- 대상은 사람·부서·팀 중 꼭 하나(예전 검사 '사람 아니면 부서'를 셋 중 하나로 넓힘 — 기존 줄은 모두 그대로 맞음)
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'memo_access'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%org_unit_id%' and conname <> 'memo_access_one_target' loop
    execute format('alter table memo_access drop constraint %I', c);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'memo_access_one_target') then
    alter table memo_access add constraint memo_access_one_target check (num_nonnulls(user_id, org_unit_id, team_id) = 1);
  end if;
end $$;
create unique index if not exists memo_access_team on memo_access (memo_id, team_id) where team_id is not null;
create index if not exists memo_access_by_team on memo_access (team_id) where team_id is not null;
