-- B1 2부 보완(데스크톱 12/09 ②): 한 공고 번호 안의 분류(여러 묶음 입찰)·재입찰이 서로 다른 개찰 결과라 따로 담음. 추가형(칸 2개만 더함).
-- 줄 구분은 bid_ord 에 붙여 씀(기본 분류·첫 입찰은 그대로 '000', 아니면 '000-분류-재입찰') — 이미 담긴 줄·고유 조건은 그대로.
alter table sales_bid_results add column if not exists bid_clsfc text;  -- 입찰분류번호(bidClsfcNo)
alter table sales_bid_results add column if not exists rbid_no text;    -- 재입찰번호(rbidNo)
