-- 12/02 대표(데스크톱 전달) '실사를 보정·리뉴얼해서 시안에': 자동 제작 시안의 실사를 재변환 사본으로 바꾼 수정본을 만드는 회사 설정 — 기본 꺼짐(켜기는 대표 확인 뒤)
alter table mkt_settings add column if not exists retouch_auto boolean not null default false;
