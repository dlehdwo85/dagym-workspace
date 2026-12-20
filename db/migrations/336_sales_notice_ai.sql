-- 대표 12/21 "상업화했을 때도 이런 일이 발생되지 않도록 공고를 확인하고 가져올 수 있도록": 본공고 AI 관련 확인 결과(회사별)
-- 규칙(기본 회사 matchFit · 다른 회사 검색어)이 관련으로 본 열린 입찰 공고를 그 회사의 관심 사업·프로필로 AI 가 한 번 더 확인한 결과.
-- related = false 면 그 회사의 입찰 목록·아침 메일에서 뺀다(진행 기록이 걸린 공고는 그대로 보임). 공용 공고 줄(sales_src_rows)은 건드리지 않음.
-- sig = 공고 글 + 회사 기준 지문(바뀌면 다시 확인)
create table if not exists sales_notice_ai (
  tenant text not null references tenants(id) on delete cascade,
  notice_id text not null,
  sig text not null,
  related boolean,
  biz text,
  reason text,
  model text,
  usd numeric(12, 6),
  tries int not null default 0,
  skip text,
  error text,
  at timestamptz not null default now(),
  primary key (tenant, notice_id)
);
create index if not exists sales_notice_ai_unrelated on sales_notice_ai (tenant) where related = false;
