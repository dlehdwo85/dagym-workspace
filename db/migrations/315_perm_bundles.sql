-- #216 2단계(데스크톱 12/05 추천안 · 대표 '추천대로') 권한 묶음 — 메뉴 권한은 부서·팀에 묶음으로, 사람은 예외
--  · perm_bundles: 회사가 만든 권한 묶음(메뉴 → 단계). 묶음에 없는 메뉴는 역할 기본을 따름
--  · teams.bundle_id: 이 부서·팀 사람이 쓰는 묶음(비우면 역할 기본)
--  · 계산: 개인 지정 > 속한 부서·팀 묶음 중 높은 쪽(묶음 없는 팀·팀 없음 = 역할 기본) > 역할 기본. 대표·관리자는 묶음을 타지 않음
--  · 이전: 어느 팀에도 묶음을 붙이지 않음 → 바뀐 사람 0
-- 되돌릴 때: alter table teams drop column bundle_id; drop table perm_bundles;
create table if not exists perm_bundles (
  id uuid primary key default gen_random_uuid(),
  tenant text not null references tenants(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  levels jsonb not null default '{}'::jsonb,
  template text,
  archived boolean not null default false,
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists perm_bundles_name_uq on perm_bundles (tenant, name) where not archived;
alter table teams add column if not exists bundle_id uuid references perm_bundles(id) on delete set null;
create index if not exists teams_bundle_idx on teams (bundle_id) where bundle_id is not null;
