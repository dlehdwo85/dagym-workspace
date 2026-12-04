-- #191 (12/04 데스크톱 요청, 대표 12/04 급한 묶음): 자료실 폴더를 통째로 부서·팀(또는 회사 공통)으로 옮기기 — 되돌리기용 기록 (추가형)
-- 옮긴 파일마다 옮기기 전 상태(범위·팀·등급)와 옮긴 뒤 상태를 남겨, [되돌리기]는 그 뒤 손대지 않은 파일만 원래대로 돌린다.
create table if not exists library_folder_moves (
  id uuid primary key default gen_random_uuid(),
  tenant text not null references tenants(id) on delete cascade,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  folder text not null,                  -- 옮긴 폴더 경로(하위 폴더 포함, 옮긴 뒤에도 같은 경로)
  from_scope text not null check (from_scope in ('company', 'team')),
  from_team_id uuid references teams(id) on delete set null,
  to_scope text not null check (to_scope in ('company', 'team')),
  to_team_id uuid references teams(id) on delete set null,
  items jsonb not null default '[]',     -- [{ id, security(옮기기 전), raised(옮기며 올린 등급 | null) }]
  folders jsonb not null default '{}',   -- { removed: [옮기기 전 빈 폴더 경로], added: [옮기며 새로 만든 빈 폴더 경로] }
  counts jsonb not null default '{}',    -- 미리보기 숫자(옮긴 수·남긴 수·새로 보는/못 보는 사람 수) — 기록 화면용
  undone_at timestamptz,
  undone_by uuid references users(id) on delete set null
);
create index if not exists library_folder_moves_tenant_idx on library_folder_moves (tenant, created_at desc);
