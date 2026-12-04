-- #212 담당 현장(데스크톱 12/05 · 대표 확정): 사람마다 맡은 현장(여러 곳) — 표시·담당 후보 정렬용, 보는 권한과는 따로(권한은 지금처럼 부서·팀).
-- 현장 목록은 지점 보고의 현장 목록(branch_sites)을 그대로 쓴다(한 곳에서 관리). 추가형만 — 기존 표·값은 바꾸지 않음.
-- 되돌릴 때: drop table user_sites; alter table branch_sites drop column short_name;

-- 현장 줄임 이름(2곳 이상일 때 'A·B'로 보임). 비우면 화면이 이름에서 자동 제안(src/lib/siteLabel.ts)
alter table branch_sites add column if not exists short_name text;

create table if not exists user_sites (
  user_id uuid not null references users(id) on delete cascade,
  site_id uuid not null references branch_sites(id) on delete cascade,
  tenant text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, site_id)
);
create index if not exists user_sites_site on user_sites(site_id);
create index if not exists user_sites_tenant on user_sites(tenant);
