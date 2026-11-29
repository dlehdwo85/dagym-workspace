-- #1178 레퍼런스 보드(대표 결정 D-25 · 11/29 추천안: 표준 모델 · 월 분석 베이직 10·스탠다드 30·프로 100 · 90일 뒤 그림 삭제 · 남의 브랜드색은 경고만).
-- 레퍼런스 그림은 자료실(마케팅 사진 후보)에 넣지 않고 따로 비공개 저장(image_keys) — 생성 AI 로 보내지 않음, 분석 AI 에만.
-- style = 스타일 카드(구조·분위기 + 서버가 잰 그림 지문·주 색) · 90일 뒤 그림만 지우고 카드는 남김(purged_at)
create table if not exists mkt_references (
  id uuid primary key default gen_random_uuid(),
  tenant text not null references tenants(id) on delete cascade,
  brand_id uuid references mkt_brands(id) on delete set null,
  image_keys text[] not null default '{}',
  source_note text,
  style jsonb,
  status text not null default 'new' check (status in ('new', 'analyzed', 'failed')),
  error text,
  cost_usd numeric(10, 5),
  analyzed_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days',
  purged_at timestamptz
);
create index if not exists mkt_references_tenant on mkt_references (tenant, created_at desc);
create index if not exists mkt_references_expire on mkt_references (expires_at) where purged_at is null;
