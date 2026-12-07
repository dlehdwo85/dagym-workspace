-- #239 보완(데스크톱 12/08 마): 사업 월 계획보다 하루 예산이 크게 큰 경우를 찾는 기준(회사별, 화면에서 고침).
-- 켜진 네이버 캠페인 하루 예산 합 × 그 달 날 수 가 사업 월 계획 × over_ratio 를 넘으면 검수 때 '하루 예산을 계획에 맞춰 내리거나 계획을 고치기' 제안.
-- 추가형(지우거나 바꾸는 칸 없음). 제안만 — 광고는 사람이 [적용]을 눌러야 바뀐다.
alter table mkt_ad_watch add column if not exists over_ratio numeric(4, 2) not null default 1.5 check (over_ratio >= 1 and over_ratio <= 10);
