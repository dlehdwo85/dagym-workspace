-- #192 (대표 12/04 ⓑ): 검수용 시험 회사(tenants.is_test) 직원으로 비밀번호 없이 들어가는 1회용 로그인 링크 (추가형)
-- 플랫폼 운영자가 시험 회사 상세에서 직원별로 만든다. 30분 · 한 번만. 토큰은 sha256 만 저장(원문은 만든 사람 화면에만 한 번 보임).
-- 이 링크로 만든 세션은 sessions.test_link = true — 회사 내보내기·결제·회사/계정 삭제·로그인 수단 바꾸기는 막힌다.
-- 되돌릴 때: drop table test_login_links; alter table sessions drop column test_link;
create table if not exists test_login_links (
  id text primary key,                   -- sha256(토큰)
  tenant text not null references tenants(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_ip text
);
create index if not exists test_login_links_tenant_idx on test_login_links (tenant, created_at desc);

alter table sessions add column if not exists test_link boolean not null default false;
