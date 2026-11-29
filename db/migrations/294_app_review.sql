-- 로컬 37번 ④(대표 11/29 '워크인 검색 상위'): 앱 안 평점 요청(애플·구글 운영체제 별점 창)을 사람마다 언제·몇 개째 완료 때 물었는지 — 추가형.
-- 띄웠는지는 앱이 알 수 없으므로 '물어본 때'만 남기고, 120일 안에는 다시 묻지 않는다(애플 1년 3번 한도 안).
alter table user_settings add column if not exists review_asked_at timestamptz;
alter table user_settings add column if not exists review_milestone int;
