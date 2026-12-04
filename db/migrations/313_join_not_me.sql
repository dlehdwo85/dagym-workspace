-- #214(데스크톱 12/05 · 대표 "계정은 sns 혹은 일반아이디 중 하나만") 합류 신청: 같은 회사에 같은 이름의 계정·신청이 있는데도
-- 신청한 사람이 '저는 다른 사람입니다'를 고르고 보낸 신청 — 관리자 승인 목록에 표시
-- 되돌릴 때: alter table join_requests drop column not_me;
alter table join_requests add column if not exists not_me boolean not null default false;
