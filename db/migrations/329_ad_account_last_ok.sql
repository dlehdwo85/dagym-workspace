-- 로컬 12/13 메타 동기화 실패: 실패해도 last_sync_at(마지막 시도)이 바뀌어 화면이 '읽은 시각'을 최신처럼 보였음.
-- 마지막 성공 시각을 따로 둔다. 추가형 — 기존 값·동작은 그대로.
alter table mkt_ad_accounts add column if not exists last_ok_at timestamptz;
-- 지금 정상인 계정은 마지막 시도 = 마지막 성공
update mkt_ad_accounts set last_ok_at = last_sync_at where last_ok_at is null and status = 'active';
-- 지금 실패 중인 계정은 성과 줄이 마지막으로 갱신된 시각(성공한 읽기만 성과 줄을 씀)
update mkt_ad_accounts a set last_ok_at = s.at from (select account_id, max(updated_at) as at from mkt_ad_stats group by account_id) s
  where a.last_ok_at is null and a.status = 'error' and s.account_id = a.id;
