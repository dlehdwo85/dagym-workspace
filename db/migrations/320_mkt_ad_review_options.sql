-- #242(데스크톱 12/08): 광고 반복 검수 보완. 추가형(지우거나 바꾸는 칸 없음).
-- 1) options: 한 카드에서 고르는 제안 — 하루 한도에 자주 닿는 캠페인은 '예산 올림 / 입찰가 내림 / (계획보다 크면) 예산 내림·월 계획 올림' 중 사람이 하나를 골라 [적용].
--    고르지 않으면 [보류]('그대로'). 제안만 — 광고는 사람이 [적용]을 눌러야 바뀐다.
-- 2) status_read_at: 네이버 캠페인 상태(예산 소진 등)를 오후·저녁에 한 번씩 더 읽은 시각(새벽 성과 읽기 때는 늘 '정상'으로 보이므로).
alter table mkt_ad_suggestions add column if not exists options jsonb;
alter table mkt_ad_accounts add column if not exists status_read_at timestamptz;
