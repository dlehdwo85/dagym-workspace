-- #189 대표 12/04 확정: 주요 자료 보관함 — 이름 + 볼 사람 목록(한 명씩 초대·빼기, 역할·팀 무관) + 관리자(만든 사람).
-- 기본은 만든 사람만 봄. 대표·관리자도 자동 열람 없음(초대돼야 내용을 봄) — 대표·관리자에게는 '있다는 것'(이름·관리자·사람 수·열람 기록)만.
-- 보관함 안 파일은 library_files 가 아니라 **따로 둔 표**에 넣는다: 자료실 목록·검색·AI 비서·자동 분류·사진 후보·업무/메일 첨부 고르기·
-- 회사 전체 내보내기 등 library_files 를 읽는 모든 길에서 처음부터 안 보이게(읽는 길은 src/lib/vault.ts 한 곳뿐).
-- 추가형: 새 표 3개만 만든다. 이미 있는 표·자료는 건드리지 않는다.
create table if not exists library_vaults (
  id uuid primary key default gen_random_uuid(),
  tenant text not null,
  name text not null,
  created_by uuid not null references users(id),       -- 관리자(만든 사람). 관리자가 회사를 떠난 뒤에는 대표가 넘겨받을 수 있음(기록 남김)
  allow_download boolean not null default true,         -- 끄면 관리자가 아닌 사람은 미리보기만(내려받기 응답을 서버가 막음)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists library_vaults_tenant_idx on library_vaults (tenant) where deleted_at is null;

create table if not exists library_vault_members (
  vault_id uuid not null references library_vaults(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (vault_id, user_id)
);
create index if not exists library_vault_members_user_idx on library_vault_members (user_id);

create table if not exists library_vault_files (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references library_vaults(id) on delete cascade,
  tenant text not null,
  title text not null,
  file_name text not null,
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0,
  storage_key text,
  upload_status text not null default 'pending' check (upload_status in ('pending', 'ready')),
  text_content text,                                    -- 보관함 안 미리보기·검색용(자료실 검색·AI 는 이 표를 읽지 않음)
  text_error text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists library_vault_files_vault_idx on library_vault_files (vault_id) where deleted_at is null;
create index if not exists library_vault_files_tenant_idx on library_vault_files (tenant);
