-- #239(대표 12/07 "브랜드들 광고 현황을 반복 검수해 주는 기능 — 입찰가·하루 한도·월 한도를 주·월별로 추적해 AI 가 수정을 제안"): 광고 반복 검수.
-- ① 설정값 기록: 매일 광고 성과를 읽을 때 받은 캠페인·광고 그룹·키워드 설정값(하루 예산·켜짐·입찰가·상태·자동 추적)과 사업 월 계획·회사 월 상한을
--    '처음 본 날 + 값이 바뀐 날'만 한 줄씩 쌓는다(추가형). 워크인에 가져오지 않은 캠페인도 읽기만 해서 적는다.
-- ② 수정 제안: 주간(월요일)·월간(1일) 검수가 사업·캠페인별로 만든 제안 — [적용]은 기존 광고 집행 길(관리자 누름·월 상한 검사·변경 기록·되돌리기)로만.
-- AI·서버가 광고를 스스로 바꾸지 않는다(돈이 드는 일은 사람 승인 뒤).
create table if not exists mkt_ad_setting_log (
  id bigserial primary key,
  tenant text not null references tenants(id) on delete cascade,
  day date not null,                                   -- 읽은 날(서울)
  account_id uuid references mkt_ad_accounts(id) on delete cascade, -- 사업 월 계획·회사 월 상한 줄은 null
  provider text not null default 'naver',
  level text not null check (level in ('campaign', 'adgroup', 'keyword', 'brand_plan', 'company_cap')),
  key text not null,                                    -- 줄 열쇠: 캠페인 id · 그룹 id · 키워드 id · 브랜드 id · 'cap'
  campaign_id text not null default '',
  campaign_name text not null default '',
  adgroup_id text not null default '',
  adgroup_name text not null default '',
  item_name text not null default '',                   -- 키워드 글자
  brand_id uuid,
  vals jsonb not null,                                  -- {dailyBudget, useDailyBudget, on, status, statusReason, trackingMode, campaignTp, bidAmt, useGroupBidAmt, plan, cap, avgRnk7…}
  prev jsonb,                                           -- 바로 앞 줄의 값(처음 본 줄은 null)
  changed_by text,                                      -- 'first'(처음 본 날) · 'workin'(그 사이 워크인 변경 기록 있음) · 'media'(네이버 화면 또는 다른 도구) · 'status'(상태·이유·품질지수만 바뀜) · 'settings'(워크인 광고 점검·상한 설정)
  change_id uuid references mkt_ad_changes(id) on delete set null,
  actor_id uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists mkt_ad_setting_log_key on mkt_ad_setting_log (tenant, level, key, day desc, id desc);
create index if not exists mkt_ad_setting_log_day on mkt_ad_setting_log (tenant, day);

create table if not exists mkt_ad_suggestions (
  id uuid primary key default gen_random_uuid(),
  tenant text not null references tenants(id) on delete cascade,
  period text not null check (period in ('week', 'month', 'now')),
  period_key text not null,                             -- 주 = 그 주 월요일(YYYY-MM-DD) · 월 = YYYY-MM · 지금 검수 = 날짜
  run_id uuid not null,                                 -- 한 번의 검수(같은 run 의 제안은 함께 만들어짐)
  source text not null check (source in ('ai', 'rule')),
  rank integer not null default 0,                      -- 같은 검수 안의 순서(추적 먼저 → 확신 높은 것)
  brand_id uuid references mkt_brands(id) on delete set null,
  brand_name text not null default '',
  account_id uuid references mkt_ad_accounts(id) on delete set null,
  campaign_id text not null default '',
  campaign_name text not null default '',
  plan_id uuid references mkt_ad_plans(id) on delete set null, -- 워크인에 연결된 캠페인(세팅안·가져온 캠페인) — 없으면 [적용] 대신 '먼저 가져오기'
  target text not null check (target in ('group_bid', 'budget', 'brand_plan', 'pause', 'enable', 'kw_pause', 'tracking', 'hold')),
  target_ids jsonb not null default '[]'::jsonb,        -- 그룹 id·키워드 id
  current_value numeric,
  proposed_value numeric,
  title text not null,
  reason text not null default '',
  evidence jsonb not null default '[]'::jsonb,          -- 근거 숫자(문장 배열)
  expected text not null default '',
  confidence text not null default 'mid' check (confidence in ('high', 'mid', 'low')),
  need_check boolean not null default false,            -- 추적이 덜 돼 '확인 필요'(입찰가 내림·끄기 단정 금지)
  money_up boolean not null default false,              -- 돈이 늘어나는 제안 = 관리자 승인 뒤(적용 때 월 상한 검사)
  status text not null default 'open' check (status in ('open', 'applied', 'held', 'rejected', 'need_data', 'stale')),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  reject_reason text,
  change_id uuid references mkt_ad_changes(id) on delete set null,
  result jsonb,                                         -- 적용 14일 뒤 전후 비교
  result_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mkt_ad_suggestions_tenant on mkt_ad_suggestions (tenant, created_at desc);
create index if not exists mkt_ad_suggestions_result on mkt_ad_suggestions (status, decided_at) where status = 'applied' and result is null;

-- 광고 점검 설정에 덧붙임(회사별, 화면에서 고침)
alter table mkt_ad_watch add column if not exists under_elapsed integer not null default 30 check (under_elapsed between 5 and 95);       -- 달이 이 % 이상 지났는데
alter table mkt_ad_watch add column if not exists under_ratio numeric(4, 2) not null default 0.5 check (under_ratio > 0 and under_ratio < 1); -- 집행이 계획 속도의 이 배 미만이면 '덜 씀'
alter table mkt_ad_watch add column if not exists camp_cost integer not null default 20000 check (camp_cost > 0);                         -- 키워드 없는 캠페인(플레이스 등) 기간 비용 기준
alter table mkt_ad_watch add column if not exists ai_review boolean not null default true;                                                 -- 주간·월간 AI 검수(끄면 규칙 제안만)
alter table mkt_ad_watch add column if not exists review_week date;    -- 주간 검수를 한 주의 월요일
alter table mkt_ad_watch add column if not exists review_month text;   -- 월간 검수를 한 달(지난달 YYYY-MM)
alter table mkt_ad_watch add column if not exists last_review jsonb;   -- 마지막 검수 요약(언제·종류·제안 수·AI 비용)
alter table mkt_ad_accounts add column if not exists settings_on date; -- 설정값을 마지막으로 기록한 날(서울)
