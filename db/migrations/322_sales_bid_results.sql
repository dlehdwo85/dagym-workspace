-- B1(MKT_START_BIDPRICE_DESIGN 2절) 낙찰 결과 표: 나라장터 개찰 결과를 공고 한 건당 한 줄 + 예비가격 15줄 + 업체별 투찰 줄로 따로 담음. 추가형(새 표만, 기존 표·칸은 그대로).
-- 모든 회사가 함께 쓰는 공공 자료(sales_src_rows 처럼 회사 칸 없음). 업체 이름·대표자·사업자번호·연락처는 담지 않음 — 비슷한 과거 공고의 투찰률 분포 계산(B2·B3)에만 씀.
-- 금액은 용역 단가 계약에서 소수점이 와서 numeric. 사정률 = 예정가격 ÷ 기초금액 × 100, 투찰률 = 투찰금액 ÷ 예정가격 × 100.
create table if not exists sales_bid_results (
  id bigserial primary key,
  source text not null default 'g2b',
  bid_no text not null,
  bid_ord text not null default '000',
  cat text,                  -- 용역·물품·공사
  title text,
  agency text,               -- 공고 기관
  demand_agency text,        -- 수요 기관
  opened_at timestamptz,     -- 개찰 일시
  award_method text,         -- 낙찰 방법(적격심사·최저가·협상 등) — 목록에 없으면 빈 칸, B2 에서 채움
  region text,
  bidders int,               -- 참가 업체 수
  estimated_amount numeric,  -- 추정가격
  base_amount numeric,       -- 기초금액
  planned_price numeric,     -- 예정가격
  assessed_rate numeric,     -- 사정률(%)
  lower_rate numeric,        -- 낙찰하한율(%)
  winner_amount numeric,     -- 1순위 투찰금액
  winner_rate numeric,       -- 1순위 투찰률(%)
  detail_state text,         -- done(상세 받음) · one(참가 1곳 — 상세 안 받음) · wait(아직) · empty(빈 답) · error
  fetched_at timestamptz not null default now(),
  unique (source, bid_no, bid_ord)
);
create index if not exists sales_bid_results_cat_opened on sales_bid_results (cat, opened_at);
create table if not exists sales_bid_result_prices (
  result_id bigint not null references sales_bid_results(id) on delete cascade,
  seq int not null,          -- 예비가격 번호 1~15
  amount numeric,            -- 그 번호의 예비가격
  drawn int,                 -- 뽑힌 횟수
  primary key (result_id, seq)
);
create table if not exists sales_bid_result_bids (
  result_id bigint not null references sales_bid_results(id) on delete cascade,
  n int not null,            -- 받은 차례(순위가 빈 줄도 담으려고 따로 둠)
  rank int,                  -- 개찰 순위
  amount numeric,            -- 투찰금액
  rate numeric,              -- 투찰률(%)
  draw_no1 text,             -- 업체가 고른 추첨 번호 2개
  draw_no2 text,
  note text,                 -- 비고(적격·부적격·무효 등)
  primary key (result_id, n)
);
