-- #216(데스크톱 12/05 추천안 · 대표 '추천대로') 사용자 관리 한 곳에서 — 공간은 팀이 기본, 사람은 예외
--  · 지금까지: 사람마다 space_members.spaces 를 따로 저장(팀 기본 공간은 초대 때 제안만)
--  · 이제: 쓰는 공간 = 업무 + (개인 예외가 있으면 그 값, 없으면 속한 팀(보관 안 한 팀) 기본 공간의 합)
--  · 이전: 지금 사람별 공간이 팀 기본과 다른 사람만 개인 예외로 옮김 → 옮긴 뒤 모든 사람의 공간이 전과 같아야 함(바뀐 사람 0, 아래 검사)
-- 되돌릴 때: drop view space_members_eff; drop table space_exceptions; (space_members 는 그대로 남아 있음)
create table if not exists space_exceptions (
  user_id uuid not null references users(id) on delete cascade,
  tenant text not null references tenants(id) on delete cascade,
  space text not null check (space in ('sales', 'marketing')),
  enabled boolean not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (user_id, space)
);
create index if not exists space_exceptions_tenant_idx on space_exceptions(tenant);

insert into space_exceptions (user_id, tenant, space, enabled)
select u.id, u.tenant, s.space, coalesce(s.space = any(m.spaces), false)
from users u cross join (values ('sales'), ('marketing')) as s(space)
left join space_members m on m.user_id = u.id and m.tenant = u.tenant
where coalesce(s.space = any(m.spaces), false) is distinct from exists (
  select 1 from team_members tm join teams t on t.id = tm.team_id
  where tm.user_id = u.id and not t.archived and s.space = any(t.default_spaces))
on conflict (user_id, space) do nothing;

create or replace view space_members_eff as
select u.id as user_id, u.tenant,
  array['work']::text[] || array(
    select s.space from (values (1, 'sales'), (2, 'marketing')) as s(o, space)
    where coalesce(
      (select e.enabled from space_exceptions e where e.user_id = u.id and e.space = s.space),
      exists (select 1 from team_members tm join teams t on t.id = tm.team_id
              where tm.user_id = u.id and not t.archived and s.space = any(t.default_spaces)))
    order by s.o) as spaces
from users u;

-- 바뀐 사람 0 확인 — 다르면 배포를 멈춤(운영은 이전 판 그대로)
do $$
declare n int;
begin
  select count(*) into n from users u
    left join space_members m on m.user_id = u.id and m.tenant = u.tenant
    join space_members_eff e on e.user_id = u.id
  where coalesce('sales' = any(m.spaces), false) is distinct from ('sales' = any(e.spaces))
     or coalesce('marketing' = any(m.spaces), false) is distinct from ('marketing' = any(e.spaces));
  if n > 0 then raise exception '314 공간 이전 뒤 바뀐 사람 % 명', n; end if;
end $$;
