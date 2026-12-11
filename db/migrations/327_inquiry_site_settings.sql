-- #291(대표 12/11 "문의가 회사별로 들어오는 부서를 별도로 설정할 수 있어야"): 사이트(다짐·하이링크…)별 × 유형별 담당자·배정 팀.
-- 추가형 — 기존 inquiry_settings 는 그대로 '공통' 설정으로 남는다. 고르는 순서: [사이트+유형] → [공통+유형] → 본사 → 담당자 주 소속 → 대표 주 소속.
-- 빈 담당자 목록·빈 팀 = 공통 설정 따름. site 는 앱(src/lib/inquirySites.ts)에서 검사해 새 브랜드를 마이그레이션 없이 늘릴 수 있다.
create table if not exists inquiry_site_settings (
  tenant text not null default 'default',
  site text not null,
  inquiry_type text not null,
  assignee_ids uuid[] not null default '{}',
  team_id uuid references teams(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tenant, site, inquiry_type)
);
