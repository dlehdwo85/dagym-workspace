-- 대표 11/30 D: 실제 영상 생성 요청(승인 대기) 카드에 참고 사진(자료실 id) — 승인 화면에 대본과 함께 보임
alter table mkt_production_requests add column if not exists ref_ids uuid[] not null default '{}';
-- 대표 11/30 E: 운영실 이전 요청 기록 한 번에 닫기(보관) — 기록은 지우지 않고 닫은 때·사람만 남김
alter table mkt_ops_requests add column if not exists archived_at timestamptz;
alter table mkt_ops_requests add column if not exists archived_by uuid references users(id) on delete set null;
